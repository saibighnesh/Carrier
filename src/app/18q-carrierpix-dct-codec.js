/* ---------- CarrierPix (CPX) — our own DCT image codec, rANS-backed ---------- */
// A from-scratch lossy photo codec in the JPEG family, but with our own entropy stage: RGB -> YCbCr -> 8x8
// DCT-II -> perceptual quantization (scaled JPEG Annex-K tables) -> zigzag run-length tokens -> rANS (18d)
// instead of Huffman. Honest scope: on photographs this is near-baseline-JPEG and will usually lose to WebP;
// it exists so the send path can try it and keep whichever output is smaller (best-of-both), never regressing.
// Pure JS, no canvas needed to decode, self-contained apart from reusing ransEncode/ransDecode.

const CPX_MAGIC = [0x43, 0x50, 0x58, 0x31];   // "CPX1"
const CPX_BLOCK = 8;

const CPX_ZIGZAG = [
  0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14,
  21, 28, 35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53,
  60, 61, 54, 47, 55, 62, 63];

const CPX_QUANT_LUMA = [16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57,
  69, 56, 14, 17, 22, 29, 51, 87, 80, 62, 18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113, 92,
  49, 64, 78, 87, 103, 121, 120, 101, 72, 92, 95, 98, 112, 100, 103, 99];
const CPX_QUANT_CHROMA = [17, 18, 24, 47, 99, 99, 99, 99, 18, 21, 26, 66, 99, 99, 99, 99, 24, 26, 56, 99, 99,
  99, 99, 99, 47, 66, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99,
  99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99];

// Precomputed 8-point DCT-II cosine basis: CPX_COS[k][x] = C(k) * cos((2x+1) k pi / 16), C(0)=1/sqrt(2) else 1.
const CPX_COS = (() => {
  const m = [];
  for (let k = 0; k < CPX_BLOCK; k++) {
    const row = [], c = k === 0 ? Math.SQRT1_2 : 1;
    for (let x = 0; x < CPX_BLOCK; x++) row.push(c * Math.cos(((2 * x + 1) * k * Math.PI) / 16));
    m.push(row);
  }
  return m;
})();

// Quality 1..100 -> quantization scale (standard JPEG mapping), applied to a base table (min step 1).
function cpxScaleTable(base, quality) {
  const q = Math.max(1, Math.min(100, quality | 0));
  const s = q < 50 ? Math.floor(5000 / q) : 200 - 2 * q;
  return base.map(v => Math.max(1, Math.floor((v * s + 50) / 100)));
}

// Forward/inverse 8x8 DCT on a 64-length block (separable: columns then rows).
function cpxFDCT(block) {
  const tmp = new Float64Array(64), out = new Float64Array(64);
  for (let y = 0; y < 8; y++) for (let u = 0; u < 8; u++) { let s = 0; for (let x = 0; x < 8; x++) s += block[y * 8 + x] * CPX_COS[u][x]; tmp[y * 8 + u] = s * 0.5; }
  for (let u = 0; u < 8; u++) for (let v = 0; v < 8; v++) { let s = 0; for (let y = 0; y < 8; y++) s += tmp[y * 8 + u] * CPX_COS[v][y]; out[v * 8 + u] = s * 0.5; }
  return out;
}
function cpxIDCT(coeff) {
  const tmp = new Float64Array(64), out = new Float64Array(64);
  for (let v = 0; v < 8; v++) for (let x = 0; x < 8; x++) { let s = 0; for (let u = 0; u < 8; u++) s += coeff[v * 8 + u] * CPX_COS[u][x]; tmp[v * 8 + x] = s * 0.5; }
  for (let x = 0; x < 8; x++) for (let y = 0; y < 8; y++) { let s = 0; for (let v = 0; v < 8; v++) s += tmp[v * 8 + x] * CPX_COS[v][y]; out[y * 8 + x] = s * 0.5; }
  return out;
}

// Signed LEB128 for one coefficient value (little-endian, 7 bits/byte).
function cpxWriteSLEB(arr, value) {
  let more = true;
  while (more) {
    let b = value & 0x7f; value >>= 7;
    if ((value === 0 && !(b & 0x40)) || (value === -1 && (b & 0x40))) more = false; else b |= 0x80;
    arr.push(b);
  }
}
function cpxReadSLEB(bytes, pos) {
  let result = 0, shift = 0, b;
  do { b = bytes[pos.i++]; result |= (b & 0x7f) << shift; shift += 7; } while (b & 0x80);
  if (shift < 32 && (b & 0x40)) result |= (~0 << shift);
  return result;
}

// Encode one component plane (Float64 pixel values, already level-shifted range ~[-128,127]) to tokens.
// Per 8x8 block: quantize, zigzag, then records [runOfZeros][signed-LEB value] (value!=0), prefixed by the
// record count as a byte; a record with value 0 is a pure zero-run filler (used when a run exceeds 255).
function cpxEncodePlane(plane, pw, ph, qtable, tokens) {
  const block = new Float64Array(64);
  let prevDC = 0;   // DC differential coding: adjacent blocks' DC terms are correlated, so code the delta
  for (let by = 0; by < ph; by += 8) for (let bx = 0; bx < pw; bx += 8) {
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) block[y * 8 + x] = plane[(by + y) * pw + (bx + x)];
    const c = cpxFDCT(block);
    const q = new Int32Array(64);
    for (let i = 0; i < 64; i++) q[i] = Math.round(c[i] / qtable[i]);
    const zz = new Int32Array(64);
    for (let i = 0; i < 64; i++) zz[i] = q[CPX_ZIGZAG[i]];
    const dc = zz[0]; zz[0] = dc - prevDC; prevDC = dc;   // store DC as difference from the previous block
    let last = 63; while (last >= 0 && zz[last] === 0) last--;
    const recs = [];
    let run = 0;
    for (let i = 0; i <= last; i++) {
      if (zz[i] === 0) { run++; continue; }
      while (run > 255) { recs.push({ run: 255, val: 0 }); run -= 255; }
      recs.push({ run, val: zz[i] }); run = 0;
    }
    tokens.push(recs.length & 0xff);
    for (const r of recs) { tokens.push(r.run); cpxWriteSLEB(tokens, r.val); }
  }
}

// Decode one component plane back to Float64 pixel values (level-shifted).
function cpxDecodePlane(bytes, pos, pw, ph, qtable) {
  const plane = new Float64Array(pw * ph);
  const coeff = new Float64Array(64);
  let prevDC = 0;
  for (let by = 0; by < ph; by += 8) for (let bx = 0; bx < pw; bx += 8) {
    const zz = new Int32Array(64);
    const nrec = bytes[pos.i++];
    let idx = 0;
    for (let r = 0; r < nrec; r++) { const run = bytes[pos.i++]; const val = cpxReadSLEB(bytes, pos); idx += run; if (val !== 0) zz[idx++] = val; }
    zz[0] += prevDC; prevDC = zz[0];   // undo DC differential coding
    for (let i = 0; i < 64; i++) coeff[CPX_ZIGZAG[i]] = zz[i] * qtable[i];
    const spatial = cpxIDCT(coeff);
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) plane[(by + y) * pw + (bx + x)] = spatial[y * 8 + x];
  }
  return plane;
}

// Plane dimensions (padded to multiples of 8) for a given image size, luma full-res and chroma half-res.
const cpxLumaDims = (w, h) => [Math.ceil(w / 8) * 8, Math.ceil(h / 8) * 8];
const cpxChromaDims = (w, h) => [Math.ceil(Math.ceil(w / 2) / 8) * 8, Math.ceil(Math.ceil(h / 2) / 8) * 8];

const cpxLuma = (r, g, b) => 0.299 * r + 0.587 * g + 0.114 * b;
const cpxCb = (r, g, b) => -0.168736 * r - 0.331264 * g + 0.5 * b;
const cpxCr = (r, g, b) => 0.5 * r - 0.418688 * g - 0.081312 * b;

// Encode RGBA bytes (width*height*4) to a CPX byte stream. Lossy, quality 1..100, 4:2:0 chroma subsampling.
function cpxEncode(rgba, width, height, quality = 85) {
  const [pw, ph] = cpxLumaDims(width, height), [cpw, cph] = cpxChromaDims(width, height);
  const Y = new Float64Array(pw * ph);
  for (let y = 0; y < ph; y++) for (let x = 0; x < pw; x++) {
    const sx = Math.min(x, width - 1), sy = Math.min(y, height - 1), o = (sy * width + sx) * 4;   // edge-replicate pad
    Y[y * pw + x] = cpxLuma(rgba[o], rgba[o + 1], rgba[o + 2]) - 128;
  }
  const Cb = new Float64Array(cpw * cph), Cr = new Float64Array(cpw * cph);
  for (let cy = 0; cy < cph; cy++) for (let cx = 0; cx < cpw; cx++) {   // 4:2:0 — average each 2x2 source block
    let sb = 0, sr = 0;
    for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
      const sx = Math.min(2 * cx + dx, width - 1), sy = Math.min(2 * cy + dy, height - 1), o = (sy * width + sx) * 4;
      sb += cpxCb(rgba[o], rgba[o + 1], rgba[o + 2]); sr += cpxCr(rgba[o], rgba[o + 1], rgba[o + 2]);
    }
    Cb[cy * cpw + cx] = sb / 4; Cr[cy * cpw + cx] = sr / 4;
  }
  const ql = cpxScaleTable(CPX_QUANT_LUMA, quality), qc = cpxScaleTable(CPX_QUANT_CHROMA, quality);
  const tokens = [];
  cpxEncodePlane(Y, pw, ph, ql, tokens);
  cpxEncodePlane(Cb, cpw, cph, qc, tokens);
  cpxEncodePlane(Cr, cpw, cph, qc, tokens);
  const body = ransEncode(Uint8Array.from(tokens));
  const head = [...CPX_MAGIC, width & 0xff, (width >> 8) & 0xff, height & 0xff, (height >> 8) & 0xff, quality & 0xff];
  const out = new Uint8Array(head.length + body.length);
  out.set(head, 0); out.set(body, head.length);
  return out;
}

// Decode a CPX stream back to RGBA bytes. Returns { rgba, width, height }.
function cpxDecode(stream) {
  for (let i = 0; i < 4; i++) if (stream[i] !== CPX_MAGIC[i]) throw new Error("cpx: bad magic");
  const width = stream[4] | (stream[5] << 8), height = stream[6] | (stream[7] << 8), quality = stream[8];
  const tokens = ransDecode(stream.subarray(9));
  const [pw, ph] = cpxLumaDims(width, height), [cpw, cph] = cpxChromaDims(width, height);
  const ql = cpxScaleTable(CPX_QUANT_LUMA, quality), qc = cpxScaleTable(CPX_QUANT_CHROMA, quality);
  const pos = { i: 0 };
  const Y = cpxDecodePlane(tokens, pos, pw, ph, ql);
  const Cb = cpxDecodePlane(tokens, pos, cpw, cph, qc);
  const Cr = cpxDecodePlane(tokens, pos, cpw, cph, qc);
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const o = (y * width + x) * 4, yy = Y[y * pw + x] + 128;
    const ci = (y >> 1) * cpw + (x >> 1), cb = Cb[ci], cr = Cr[ci];   // nearest-neighbour chroma upsample
    rgba[o] = yy + 1.402 * cr;
    rgba[o + 1] = yy - 0.344136 * cb - 0.714136 * cr;
    rgba[o + 2] = yy + 1.772 * cb;
    rgba[o + 3] = 255;
  }
  return { rgba, width, height };
}

const cpxParams = () => ({ magic: "CPX1", block: 8, subsampling: "4:2:0", entropy: "rANS", dcDifferential: true, lossy: true });

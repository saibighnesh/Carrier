/* ---------- CarrierPix-Lossless (CPXL) — our own LOSSLESS codec for screenshots/diagrams ---------- */
// The codec that can actually beat WebP, because it targets what WebP's lossy mode handles worst and what a
// huge share of chat images are: screenshots, UI, diagrams, line art, flat colour. Truly lossless (bit-exact).
// Two modes picked automatically:
//   PALETTE   (<=256 distinct colours): one index byte per pixel + a colour table.
//   TRUECOLOR (more): the four RGBA channels kept as separate planes.
// Either way each plane is run through the MED predictor (the JPEG-LS / LOCO-I median edge detector), which
// makes flat and gradient regions predict to their neighbours so the residual is almost all zeros, then the
// residuals are entropy-coded with our rANS (18d). Self-contained apart from reusing ransEncode/ransDecode;
// not wired into the send path.

const CPXL_MAGIC = [0x43, 0x50, 0x4c, 0x31];   // "CPL1"
const CPXL_PALETTE = 0, CPXL_TRUECOLOR = 1;
// Decode is run on attacker-controlled received bytes, so the header must be bounded before any allocation
// or a tiny payload claiming huge dimensions / residual length is a decompression bomb. Carrier only ever
// sends images scaled to <=1280 per side (the max-size ladder), so this ceiling is generous headroom, and
// the pixel cap bounds the worst-case RGBA buffer regardless of the per-side values.
const CPXL_MAX_DIM = 2048, CPXL_MAX_PIXELS = 2048 * 2048;
// Entropy stage: the residual is coded either by rANS alone or by an LZ77 pass THEN rANS, whichever is
// smaller (best-of within CPXL, so never worse than plain rANS). The LZ pass adds a dictionary — repeated
// rows/patterns a screenshot or text image is full of, which order-0 rANS alone cannot exploit — closing the
// gap to WebP-lossless on busy flat content. The LZ-used choice rides bit 1 of the mode byte (bit 0 is
// palette/truecolor), so a pre-LZ CPL1 payload (mode 0/1, bit 1 clear) still decodes as plain rANS.
const CPXL_LZ_FLAG = 2, CPXL_LZ_MIN = 4, CPXL_LZ_WINDOW = 32768, CPXL_LZ_PROBES = 32;

// MED predictor: from left (a), up (b) and up-left (c), predict the current sample. Residuals are taken mod
// 256 so the inverse is exact. Edge samples treat missing neighbours as 0 (same on both sides).
function cpxlMed(a, b, c) {
  const mx = a > b ? a : b, mn = a < b ? a : b;
  if (c >= mx) return mn;
  if (c <= mn) return mx;
  return a + b - c;
}
function cpxlFilterPlane(plane, w, h) {
  const res = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    const a = x > 0 ? plane[i - 1] : 0, b = y > 0 ? plane[i - w] : 0, c = (x > 0 && y > 0) ? plane[i - w - 1] : 0;
    res[i] = (plane[i] - cpxlMed(a, b, c)) & 0xff;
  }
  return res;
}
function cpxlUnfilterPlane(res, w, h) {
  const plane = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    const a = x > 0 ? plane[i - 1] : 0, b = y > 0 ? plane[i - w] : 0, c = (x > 0 && y > 0) ? plane[i - w - 1] : 0;
    plane[i] = (res[i] + cpxlMed(a, b, c)) & 0xff;
  }
  return plane;
}

// LZ77 over a byte stream (hash-chain match finder, 32 KB window). Output is a token stream: a literal-run
// command (0x00, varint count, the bytes) or a match command (0x01, varint length-CPXL_LZ_MIN, varint
// distance). Lossless; the following rANS pass then entropy-codes these tokens.
function cpxlLzEncode(data) {
  const n = data.length, out = [];
  const head = new Int32Array(65536).fill(-1), prev = new Int32Array(n).fill(-1);
  const hash = i => (Math.imul(data[i] | (data[i + 1] << 8) | (data[i + 2] << 16) | (data[i + 3] << 24), 2654435761) >>> 16) & 0xffff;
  const pushVarint = v => { v >>>= 0; while (v >= 0x80) { out.push((v & 0x7f) | 0x80); v >>>= 7; } out.push(v); };
  let litStart = 0, i = 0;
  const flush = end => { if (end > litStart) { out.push(0); pushVarint(end - litStart); while (litStart < end) out.push(data[litStart++]); } };
  while (i + CPXL_LZ_MIN <= n) {
    const h = hash(i);
    let cand = head[h], bestLen = 0, bestDist = 0, probes = CPXL_LZ_PROBES;
    while (cand >= 0 && probes-- > 0 && i - cand <= CPXL_LZ_WINDOW) {
      const maxL = n - i; let l = 0;
      while (l < maxL && data[cand + l] === data[i + l]) l++;
      if (l > bestLen) { bestLen = l; bestDist = i - cand; if (l >= maxL) break; }
      cand = prev[cand];
    }
    if (bestLen >= CPXL_LZ_MIN) {
      flush(i);
      out.push(1); pushVarint(bestLen - CPXL_LZ_MIN); pushVarint(bestDist);
      const end = i + bestLen;
      while (i < end) { if (i + CPXL_LZ_MIN <= n) { const hh = hash(i); prev[i] = head[hh]; head[hh] = i; } i++; }
      litStart = i;
    } else { prev[i] = head[h]; head[h] = i; i++; }
  }
  flush(n);
  return Uint8Array.from(out);
}
// Inverse LZ77. Writes into a fixed outLen buffer with strict bounds (distance and length validated) so a
// crafted token stream can never over-allocate or read out of range — part of the decode's bomb guard.
function cpxlLzDecode(tokens, outLen) {
  const out = new Uint8Array(outLen); let o = 0, i = 0;
  const readVarint = () => { let v = 0, s = 0, b; do { b = tokens[i++]; v |= (b & 0x7f) << s; s += 7; } while (b & 0x80); return v >>> 0; };
  while (i < tokens.length) {
    const flag = tokens[i++];
    if (flag === 0) { let run = readVarint(); if (o + run > outLen) throw new Error("cpxl: LZ literal overflow"); while (run-- > 0) out[o++] = tokens[i++]; }
    else if (flag === 1) { const len = readVarint() + CPXL_LZ_MIN, dist = readVarint(); if (dist < 1 || dist > o || o + len > outLen) throw new Error("cpxl: bad LZ match"); for (let k = 0; k < len; k++) { out[o] = out[o - dist]; o++; } }
    else throw new Error("cpxl: bad LZ token");
  }
  if (o !== outLen) throw new Error("cpxl: LZ length mismatch");
  return out;
}

// Collect distinct RGBA colours, giving up (returns null) once there are more than 256 — the cutoff for
// palette mode. Keys are 32-bit packed colours.
function cpxlPalette(rgba, w, h) {
  const seen = new Map();   // packed colour -> index, in first-seen order
  for (let p = 0; p < w * h; p++) {
    const o = p * 4, key = (rgba[o] << 24 | rgba[o + 1] << 16 | rgba[o + 2] << 8 | rgba[o + 3]) >>> 0;
    if (!seen.has(key)) { if (seen.size === 256) return null; seen.set(key, seen.size); }
  }
  return seen;
}

// Fast guard for the send pipeline: true iff the image fits palette mode (<=256 colours) — the case where
// CPXL reliably beats WebP. The colour scan early-exits at 257, so a photo costs one cheap O(pixels) pass and
// is never run through the expensive truecolor path.
const cpxlCanPalette = (rgba, w, h) => cpxlPalette(rgba, w, h) !== null;

// Should the pipeline bother attempting lossless CPXL on this image? A palette image (<=256 colours) always
// should. Past that cutoff, a screenshot / UI / text / diagram still compresses well under MED+LZ even with
// thousands of anti-aliased colours — and would otherwise always fall back to WebP. Distinguish it from a
// photograph cheaply: sample pixels and measure the fraction identical to their LEFT neighbour. Flat fills,
// gutters and repeated glyph rows push that fraction high; a photograph's noise keeps it near zero. Sampling
// caps the cost at ~O(1) so a photo pays a tiny fixed scan and skips the expensive truecolor encode.
const CPXL_FLAT_MIN = 0.20;        // min left-neighbour-equal fraction (of sampled pixels) to try truecolor CPXL
const CPXL_FLAT_SAMPLES = 20000;   // cap on sampled pixels for the flatness probe
function cpxlWorthTrying(rgba, w, h) {
  if (cpxlCanPalette(rgba, w, h)) return true;
  const n = w * h;
  if (n <= 1) return false;
  const stride = Math.max(1, (n / CPXL_FLAT_SAMPLES) | 0);
  let seen = 0, flat = 0;
  for (let p = 1; p < n; p += stride) {
    if (p % w === 0) continue;     // leftmost column has no left neighbour
    const o = p * 4, l = (p - 1) * 4;
    seen++;
    if (rgba[o] === rgba[l] && rgba[o + 1] === rgba[l + 1] && rgba[o + 2] === rgba[l + 2] && rgba[o + 3] === rgba[l + 3]) flat++;
  }
  return seen > 0 && flat / seen >= CPXL_FLAT_MIN;
}

function cpxlU16(arr, v) { arr.push(v & 0xff, (v >> 8) & 0xff); }

// Encode RGBA bytes to a CPXL stream. Lossless. Picks palette mode when the image has <=256 distinct colours,
// and picks the smaller of plain-rANS vs LZ-then-rANS for the residual (recorded in the mode byte's LZ bit).
function cpxlEncode(rgba, width, height) {
  // Mirror the decoder's dimension bound on the encode side (defense in depth): never emit a stream our own
  // decoder would reject as a decompression bomb. Dimensions above CPXL_MAX_DIM are the caller's cue to use a
  // different codec — compressOnce catches this throw and falls back to WebP, which has no such limit.
  if (width < 1 || height < 1 || width > CPXL_MAX_DIM || height > CPXL_MAX_DIM || width * height > CPXL_MAX_PIXELS) throw new Error("cpxl: dimensions out of range for encode");
  const n = width * height;
  const pal = cpxlPalette(rgba, width, height);
  let residual, baseMode;
  const palBytes = [];
  if (pal) {
    baseMode = CPXL_PALETTE;
    palBytes.push(pal.size - 1);   // 0..255 means 1..256 colours
    for (const key of pal.keys()) palBytes.push((key >>> 24) & 0xff, (key >>> 16) & 0xff, (key >>> 8) & 0xff, key & 0xff);
    const idx = new Uint8Array(n);
    for (let p = 0; p < n; p++) { const o = p * 4; idx[p] = pal.get((rgba[o] << 24 | rgba[o + 1] << 16 | rgba[o + 2] << 8 | rgba[o + 3]) >>> 0); }
    residual = cpxlFilterPlane(idx, width, height);
  } else {
    baseMode = CPXL_TRUECOLOR;
    const all = new Uint8Array(n * 4);
    for (let ch = 0; ch < 4; ch++) {   // de-interleave into four planes, filter each, concatenate
      const plane = new Uint8Array(n);
      for (let p = 0; p < n; p++) plane[p] = rgba[p * 4 + ch];
      all.set(cpxlFilterPlane(plane, width, height), ch * n);
    }
    residual = all;
  }
  const plain = ransEncode(residual);
  const lz = ransEncode(cpxlLzEncode(residual));
  const useLZ = lz.length < plain.length;
  const body = useLZ ? lz : plain;
  const head = [...CPXL_MAGIC]; cpxlU16(head, width); cpxlU16(head, height);
  head.push(baseMode | (useLZ ? CPXL_LZ_FLAG : 0), ...palBytes);
  const out = new Uint8Array(head.length + body.length);
  out.set(head, 0); out.set(body, head.length);
  return out;
}

// Cheap O(1) header peek: validate a CPXL stream's fixed header (magic, dimensions, mode) and return its
// geometry without decoding the body. Applies exactly the decoder's bomb-guard bounds, so it rejects a
// truncated, mismatched or oversized header up front. A container probe or a gallery that only needs the size
// can call this and skip the full rANS/LZ decode and the image allocation.
function cpxlDims(stream) {
  if (stream.length < 9) throw new Error("cpxl: truncated header");
  for (let i = 0; i < 4; i++) if (stream[i] !== CPXL_MAGIC[i]) throw new Error("cpxl: bad magic");
  const width = stream[4] | (stream[5] << 8), height = stream[6] | (stream[7] << 8), modeByte = stream[8];
  // bound the header BEFORE any caller allocates: reject zero/oversized dimensions and unknown modes
  if (width < 1 || height < 1 || width > CPXL_MAX_DIM || height > CPXL_MAX_DIM) throw new Error("cpxl: bad dimensions");
  if (width * height > CPXL_MAX_PIXELS) throw new Error("cpxl: image too large");
  if ((modeByte & ~(1 | CPXL_LZ_FLAG)) !== 0) throw new Error("cpxl: unknown mode");
  return { width, height, mode: modeByte & 1, useLZ: !!(modeByte & CPXL_LZ_FLAG) };
}

// Decode a CPXL stream back to exact RGBA bytes. Returns { rgba, width, height }.
function cpxlDecode(stream) {
  const { width, height, mode, useLZ } = cpxlDims(stream);
  const n = width * height, expected = mode === CPXL_PALETTE ? n : n * 4;
  const rgba = new Uint8ClampedArray(n * 4);
  // Recover the residual plane(s) from the body, bounding every allocation. Without LZ the rANS output must
  // be EXACTLY `expected` bytes. With LZ it decodes to a token stream first, so cap that at 2*expected+64
  // (LZ tokens can't sanely exceed the residual plus per-run overhead) to stop a rANS bomb, then cpxlLzDecode
  // expands into a fixed `expected` buffer with its own strict bounds.
  const readResidual = body => {
    if (!useLZ) {
      if (ransDecodedLength(body) !== expected) throw new Error("cpxl: residual length mismatch");
      return ransDecode(body);
    }
    if (ransDecodedLength(body) > 2 * expected + 64) throw new Error("cpxl: LZ token stream too large");
    return cpxlLzDecode(ransDecode(body), expected);
  };
  if (mode === CPXL_PALETTE) {
    if (stream.length < 10) throw new Error("cpxl: truncated palette header");
    const count = stream[9] + 1;
    if (stream.length < 10 + count * 4) throw new Error("cpxl: truncated palette");
    const palette = new Uint8Array(count * 4);
    palette.set(stream.subarray(10, 10 + count * 4));
    const idx = cpxlUnfilterPlane(readResidual(stream.subarray(10 + count * 4)), width, height);
    for (let p = 0; p < n; p++) { const c = idx[p] * 4, o = p * 4; rgba[o] = palette[c]; rgba[o + 1] = palette[c + 1]; rgba[o + 2] = palette[c + 2]; rgba[o + 3] = palette[c + 3]; }
  } else {
    const all = readResidual(stream.subarray(9));
    for (let ch = 0; ch < 4; ch++) {
      const plane = cpxlUnfilterPlane(all.subarray(ch * n, ch * n + n), width, height);
      for (let p = 0; p < n; p++) rgba[p * 4 + ch] = plane[p];
    }
  }
  return { rgba, width, height };
}

const cpxlParams = () => ({ magic: "CPL1", lossless: true, predictor: "MED", entropy: "rANS+LZ", paletteCutoff: 256, maxDim: CPXL_MAX_DIM, maxPixels: CPXL_MAX_PIXELS });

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

function cpxlU16(arr, v) { arr.push(v & 0xff, (v >> 8) & 0xff); }

// Encode RGBA bytes to a CPXL stream. Lossless. Picks palette mode when the image has <=256 distinct colours.
function cpxlEncode(rgba, width, height) {
  const n = width * height;
  const head = [...CPXL_MAGIC]; cpxlU16(head, width); cpxlU16(head, height);
  const pal = cpxlPalette(rgba, width, height);
  let residual;
  if (pal) {
    head.push(CPXL_PALETTE, pal.size - 1);   // 0..255 means 1..256 colours
    for (const key of pal.keys()) head.push((key >>> 24) & 0xff, (key >>> 16) & 0xff, (key >>> 8) & 0xff, key & 0xff);
    const idx = new Uint8Array(n);
    for (let p = 0; p < n; p++) { const o = p * 4; idx[p] = pal.get((rgba[o] << 24 | rgba[o + 1] << 16 | rgba[o + 2] << 8 | rgba[o + 3]) >>> 0); }
    residual = cpxlFilterPlane(idx, width, height);
  } else {
    head.push(CPXL_TRUECOLOR);
    const all = new Uint8Array(n * 4);
    for (let ch = 0; ch < 4; ch++) {   // de-interleave into four planes, filter each, concatenate
      const plane = new Uint8Array(n);
      for (let p = 0; p < n; p++) plane[p] = rgba[p * 4 + ch];
      all.set(cpxlFilterPlane(plane, width, height), ch * n);
    }
    residual = all;
  }
  const body = ransEncode(residual);
  const out = new Uint8Array(head.length + body.length);
  out.set(head, 0); out.set(body, head.length);
  return out;
}

// Decode a CPXL stream back to exact RGBA bytes. Returns { rgba, width, height }.
function cpxlDecode(stream) {
  if (stream.length < 9) throw new Error("cpxl: truncated header");
  for (let i = 0; i < 4; i++) if (stream[i] !== CPXL_MAGIC[i]) throw new Error("cpxl: bad magic");
  const width = stream[4] | (stream[5] << 8), height = stream[6] | (stream[7] << 8), mode = stream[8];
  // bound the header BEFORE allocating anything: reject zero/oversized dimensions and unknown modes
  if (width < 1 || height < 1 || width > CPXL_MAX_DIM || height > CPXL_MAX_DIM) throw new Error("cpxl: bad dimensions");
  if (width * height > CPXL_MAX_PIXELS) throw new Error("cpxl: image too large");
  if (mode !== CPXL_PALETTE && mode !== CPXL_TRUECOLOR) throw new Error("cpxl: unknown mode");
  const n = width * height;
  const rgba = new Uint8ClampedArray(n * 4);
  if (mode === CPXL_PALETTE) {
    if (stream.length < 10) throw new Error("cpxl: truncated palette header");
    const count = stream[9] + 1;
    if (stream.length < 10 + count * 4) throw new Error("cpxl: truncated palette");
    const palette = new Uint8Array(count * 4);
    palette.set(stream.subarray(10, 10 + count * 4));
    const body = stream.subarray(10 + count * 4);
    // the residual must decode to EXACTLY one index per pixel — this bounds the rANS allocation to the
    // validated dimensions and rejects a stream whose stored length doesn't match (negative/inflated claims)
    if (ransDecodedLength(body) !== n) throw new Error("cpxl: residual length mismatch");
    const residual = ransDecode(body);
    const idx = cpxlUnfilterPlane(residual, width, height);
    for (let p = 0; p < n; p++) { const c = idx[p] * 4, o = p * 4; rgba[o] = palette[c]; rgba[o + 1] = palette[c + 1]; rgba[o + 2] = palette[c + 2]; rgba[o + 3] = palette[c + 3]; }
  } else {
    const body = stream.subarray(9);
    if (ransDecodedLength(body) !== n * 4) throw new Error("cpxl: residual length mismatch");   // exactly four planes
    const all = ransDecode(body);
    for (let ch = 0; ch < 4; ch++) {
      const plane = cpxlUnfilterPlane(all.subarray(ch * n, ch * n + n), width, height);
      for (let p = 0; p < n; p++) rgba[p * 4 + ch] = plane[p];
    }
  }
  return { rgba, width, height };
}

const cpxlParams = () => ({ magic: "CPL1", lossless: true, predictor: "MED", entropy: "rANS", paletteCutoff: 256 });

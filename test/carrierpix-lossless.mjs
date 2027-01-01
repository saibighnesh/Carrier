// CarrierPix-Lossless: bit-exact round-trip in both modes, correct mode selection, strong ratio on flat content.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
const html = readFileSync(fileURLToPath(new URL("../index.html", import.meta.url)), "utf8");
const slice = (a, b) => { const i = html.indexOf(a), j = html.indexOf(b); if (i < 0 || j < 0) throw new Error("marker " + (i < 0 ? a : b)); return html.slice(i, j); };
const src = slice("/* ---------- rANS entropy coder", "/* ---------- Reed-Muller")
  + slice("/* ---------- CarrierPix-Lossless (CPXL)", "/* ---------- SEND ui ---------- */")
  + "\nglobalThis.__L = { cpxlEncode, cpxlDecode, cpxlDims, cpxlParams, CPXL_MAGIC, cpxlWorthTrying, cpxlCanPalette };";
new Function(src)();
const { cpxlEncode, cpxlDecode, cpxlDims, cpxlParams, CPXL_MAGIC, cpxlWorthTrying, cpxlCanPalette } = globalThis.__L;

let pass = 0;
const t = (n, f) => { f(); console.log("  ok  " + n); pass++; };
const exact = (a, b) => { if (a.length !== b.length) return false; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false; return true; };
const rng = (seed) => () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
const modeOf = s => s[8] & 1;   // base mode (palette/truecolor); bit 1 is the LZ flag

// a few-colour "screenshot": flat background, bars, a boxed region — the codec's target domain
function screenshot(w, h) {
  const rgba = new Uint8ClampedArray(w * h * 4);
  const cols = [[20, 24, 32], [230, 232, 238], [60, 130, 240], [240, 80, 70]];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let c = 0;
    if (y % 16 < 2) c = 1;                                  // horizontal rules
    if (x > w * 0.1 && x < w * 0.4 && y > h * 0.2 && y < h * 0.5) c = 2;   // a panel
    if (x > w * 0.5 && x < w * 0.9 && y > h * 0.6 && y < h * 0.8) c = 3;   // a button
    const o = (y * w + x) * 4; rgba[o] = cols[c][0]; rgba[o + 1] = cols[c][1]; rgba[o + 2] = cols[c][2]; rgba[o + 3] = 255;
  }
  return rgba;
}
// a full-colour photo-like image (forces truecolor mode)
function photo(w, h, seed) {
  const rnd = rng(seed); const rgba = new Uint8ClampedArray(w * h * 4);
  for (let p = 0; p < w * h; p++) { const o = p * 4; rgba[o] = rnd() * 256; rgba[o + 1] = rnd() * 256; rgba[o + 2] = rnd() * 256; rgba[o + 3] = 255; }
  return rgba;
}

t("bit-exact round-trip on a few-colour screenshot (palette mode)", () => {
  const w = 128, h = 96, img = screenshot(w, h);
  const enc = cpxlEncode(img, w, h);
  assert.equal(modeOf(enc), 0, "should pick PALETTE mode");
  const dec = cpxlDecode(enc);
  assert.equal(dec.width, w); assert.equal(dec.height, h);
  assert.ok(exact(dec.rgba, img), "decoded pixels must be identical");
});

t("bit-exact round-trip on a many-colour photo (truecolor mode)", () => {
  const w = 64, h = 64, img = photo(w, h, 0xC0DEC);
  const enc = cpxlEncode(img, w, h);
  assert.equal(modeOf(enc), 1, "should pick TRUECOLOR mode");
  assert.ok(exact(cpxlDecode(enc).rgba, img), "decoded pixels must be identical");
});

t("bit-exact for edge shapes: 1x1, single row, single column, single colour", () => {
  for (const [w, h] of [[1, 1], [37, 1], [1, 41], [50, 50]]) {
    const img = new Uint8ClampedArray(w * h * 4);
    for (let p = 0; p < w * h; p++) { const o = p * 4; img[o] = 77; img[o + 1] = 88; img[o + 2] = 99; img[o + 3] = 255; }
    assert.ok(exact(cpxlDecode(cpxlEncode(img, w, h)).rgba, img), `flat ${w}x${h}`);
  }
});

t("bit-exact at exactly 256 colours (palette boundary) and 257 (truecolor)", () => {
  const w = 64, h = 16;
  // distinct colours across two bytes so none collide under a single-byte wrap (v=256 must differ from v=0)
  const mk = colours => { const img = new Uint8ClampedArray(w * h * 4); for (let p = 0; p < w * h; p++) { const v = p % colours, o = p * 4; img[o] = v & 0xff; img[o + 1] = (v >> 8) & 0xff; img[o + 2] = 130; img[o + 3] = 255; } return img; };
  const e256 = cpxlEncode(mk(256), w, h); assert.equal(modeOf(e256), 0, "256 colours = palette");
  assert.ok(exact(cpxlDecode(e256).rgba, mk(256)));
  const e257 = cpxlEncode(mk(257), w, h); assert.equal(modeOf(e257), 1, "257 colours = truecolor");
  assert.ok(exact(cpxlDecode(e257).rgba, mk(257)));
});

t("rejects malicious headers before allocating (decompression-bomb guard)", () => {
  // a tiny payload claiming huge dimensions must be rejected, not allocated
  const bomb = Uint8Array.from([...CPXL_MAGIC, 0xff, 0xff, 0xff, 0xff, 0, 0, 1, 1, 1, 1]);   // 65535x65535
  assert.throws(() => cpxlDecode(bomb), /dimensions|too large/);
  // zero dimension
  assert.throws(() => cpxlDecode(Uint8Array.from([...CPXL_MAGIC, 0, 0, 10, 0, 0])), /dimensions/);
  // unknown mode
  assert.throws(() => cpxlDecode(Uint8Array.from([...CPXL_MAGIC, 8, 0, 8, 0, 9])), /unknown mode/);
  // truncated header
  assert.throws(() => cpxlDecode(Uint8Array.from([...CPXL_MAGIC, 8, 0])), /truncated/);
  // valid dimensions but residual length lies (claims fewer indices than width*height)
  const real = cpxlEncode((() => { const a = new Uint8ClampedArray(64 * 64 * 4); for (let p = 0; p < 64 * 64; p++) { a[p*4]=p&63; a[p*4+3]=255; } return a; })(), 64, 64);
  const tampered = Uint8Array.from(real); tampered[4] = 32;   // claim width 32 but residual is for 64x64
  assert.throws(() => cpxlDecode(tampered));   // rejected (length mismatch, or LZ bounds if the LZ path was chosen)
});

t("cpxlWorthTrying: palette yes, flat >256-colour screenshot yes, photographic noise no", () => {
  const w = 128, h = 128;
  // (1) palette image (<=256 colours) always worth trying
  const pal = new Uint8ClampedArray(w * h * 4);
  for (let p = 0; p < w * h; p++) { const o = p * 4, v = (p >> 5) & 3; pal[o] = v * 60; pal[o + 1] = v * 60; pal[o + 2] = v * 60; pal[o + 3] = 255; }
  assert.ok(cpxlCanPalette(pal, w, h) && cpxlWorthTrying(pal, w, h), "palette image");
  // (2) screenshot-like: a flat background with >256 distinct anti-aliased colours in small text regions
  const shot = new Uint8ClampedArray(w * h * 4);
  for (let p = 0; p < w * h; p++) { const o = p * 4; shot[o] = 240; shot[o + 1] = 242; shot[o + 2] = 246; shot[o + 3] = 255; }
  let cnum = 0;
  for (let y = 10; y < 40; y++) for (let x = 10; x < 118; x++) if ((x + y) % 3 === 0) { const o = (y * w + x) * 4, u = cnum++ & 0xff; shot[o] = u; shot[o + 1] = (u * 7) & 0xff; shot[o + 2] = (u * 13) & 0xff; }
  assert.ok(!cpxlCanPalette(shot, w, h), "screenshot exceeds palette cutoff");
  assert.ok(cpxlWorthTrying(shot, w, h), "flat screenshot still worth trying truecolor CPXL");
  // (3) photographic noise: every pixel differs from its neighbour -> not worth trying
  const photo = new Uint8ClampedArray(w * h * 4); let s = 12345;
  for (let p = 0; p < w * h * 4; p++) { s = (s * 1103515245 + 12345) & 0x7fffffff; photo[p] = (p % 4 === 3) ? 255 : (s >> 7) & 0xff; }
  assert.ok(!cpxlWorthTrying(photo, w, h), "photographic noise should fall back to WebP");
});

t("LZ stage is chosen for repetitive content and round-trips", () => {
  // a tall image of identical rows: MED residuals repeat, so LZ should beat plain rANS and get selected
  const w = 128, h = 128, img = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const o = (y * w + x) * 4, v = (x >> 3) & 1 ? 0 : 1;   // vertical stripes, same every row (2 colours)
    img[o] = v ? 240 : 20; img[o + 1] = v ? 240 : 30; img[o + 2] = v ? 240 : 40; img[o + 3] = 255;
  }
  const enc = cpxlEncode(img, w, h);
  assert.ok(enc[8] & 2, "LZ bit should be set in the mode byte for this repetitive image");
  assert.ok(exact(cpxlDecode(enc).rgba, img), "LZ path must round-trip bit-exact");
});

t("compresses flat/low-colour content to a small fraction of raw RGBA", () => {
  const w = 256, h = 256, img = screenshot(w, h);
  const enc = cpxlEncode(img, w, h);
  assert.ok(enc.length < w * h * 4 * 0.05, `screenshot ${enc.length}B should be < 5% of raw ${w * h * 4}B`);
  assert.deepEqual(cpxlParams(), { magic: "CPL1", lossless: true, predictor: "MED", entropy: "rANS+LZ", paletteCutoff: 256, maxDim: 2048, maxPixels: 2048 * 2048 });
});

t("cpxlDims peeks geometry without decoding and matches the decoder", () => {
  for (const [w, h] of [[64, 48], [1, 1], [256, 200]]) {
    const img = new Uint8ClampedArray(w * h * 4);
    for (let p = 0; p < w * h; p++) { const o = p * 4, v = (p % 5) === 0 ? 200 : 40; img[o] = v; img[o + 1] = v; img[o + 2] = v; img[o + 3] = 255; }
    const enc = cpxlEncode(img, w, h);
    const d = cpxlDims(enc);
    assert.equal(d.width, w); assert.equal(d.height, h);
    assert.equal(d.mode, enc[8] & 1); assert.equal(d.useLZ, !!(enc[8] & 2));
    const dec = cpxlDecode(enc);
    assert.equal(d.width, dec.width); assert.equal(d.height, dec.height);
  }
  // header bomb guard: same rejections as the decoder, but without touching the body
  assert.throws(() => cpxlDims(new Uint8Array(4)), /truncated header/);
  const enc = cpxlEncode(new Uint8ClampedArray(4), 1, 1);
  const badMagic = Uint8Array.from(enc); badMagic[0] ^= 0xff; assert.throws(() => cpxlDims(badMagic), /bad magic/);
  const badMode = Uint8Array.from(enc); badMode[8] = 0x80; assert.throws(() => cpxlDims(badMode), /unknown mode/);
  const badDim = Uint8Array.from(enc); badDim[4] = 0; badDim[5] = 0; assert.throws(() => cpxlDims(badDim), /bad dimensions/);
});

console.log(`\n${pass} passed`);

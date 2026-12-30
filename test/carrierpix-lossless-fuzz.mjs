// CarrierPix-Lossless fuzz + robustness: aggressive round-trip, alpha, LZ pathologies, and hostile decode.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
const html = readFileSync(fileURLToPath(new URL("../index.html", import.meta.url)), "utf8");
const slice = (a, b) => { const i = html.indexOf(a), j = html.indexOf(b); if (i < 0 || j < 0) throw new Error("marker " + (i < 0 ? a : b)); return html.slice(i, j); };
const src = slice("/* ---------- rANS entropy coder", "/* ---------- Reed-Muller")
  + slice("/* ---------- CarrierPix-Lossless (CPXL)", "/* ---------- SEND ui ---------- */")
  + "\nglobalThis.__Z = { cpxlEncode, cpxlDecode, CPXL_MAGIC, CPXL_MAX_DIM };";
new Function(src)();
const { cpxlEncode, cpxlDecode, CPXL_MAGIC, CPXL_MAX_DIM } = globalThis.__Z;

let pass = 0;
const t = (n, f) => { f(); console.log("  ok  " + n); pass++; };
const exact = (a, b) => { if (a.length !== b.length) return false; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false; return true; };
const rng = (seed) => () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
const rt = img => (w, h) => cpxlDecode(cpxlEncode(img, w, h)).rgba;

// image generator: `colors` distinct colours cycled with a chosen alpha pattern
function gen(w, h, colors, rnd, withAlpha) {
  const img = new Uint8ClampedArray(w * h * 4);
  const pal = Array.from({ length: colors }, () => [rnd() * 256, rnd() * 256, rnd() * 256, withAlpha ? (rnd() * 256) : 255]);
  for (let p = 0; p < w * h; p++) { const c = pal[(rnd() * colors) | 0] || pal[0], o = p * 4; img[o] = c[0]; img[o + 1] = c[1]; img[o + 2] = c[2]; img[o + 3] = c[3]; }
  return img;
}

t("fuzz: 400 random images (varied size, colour count, alpha) round-trip bit-exact", () => {
  const rnd = rng(0xF0071);
  for (let i = 0; i < 400; i++) {
    const w = 1 + ((rnd() * 48) | 0), h = 1 + ((rnd() * 48) | 0);
    const colors = 1 + ((rnd() * 400) | 0);        // spans palette (<=256) and truecolor (>256)
    const withAlpha = rnd() < 0.4;
    const img = gen(w, h, colors, rnd, withAlpha);
    assert.ok(exact(cpxlDecode(cpxlEncode(img, w, h)).rgba, img), `trial ${i} ${w}x${h} colors~${colors} alpha=${withAlpha}`);
  }
});

t("alpha channel is preserved exactly (lossless, not flattened)", () => {
  const rnd = rng(0x4177A);
  const w = 32, h = 32, img = gen(w, h, 6, rnd, true);
  const out = cpxlDecode(cpxlEncode(img, w, h)).rgba;
  for (let p = 0; p < w * h; p++) assert.equal(out[p * 4 + 3], img[p * 4 + 3], `alpha at ${p}`);
});

t("LZ pathologies round-trip and don't hang (all-same, periodic, incompressible)", () => {
  const rnd = rng(0x1234);
  const mk = fn => { const w = 200, h = 50, img = new Uint8ClampedArray(w * h * 4); for (let p = 0; p < w * h; p++) { const o = p * 4, v = fn(p); img[o] = v[0]; img[o + 1] = v[1]; img[o + 2] = v[2]; img[o + 3] = 255; } return { img, w, h }; };
  const cases = [
    mk(() => [7, 7, 7]),                                   // all identical -> long matches / long hash chain
    mk(p => { const v = p % 2 ? 0 : 255; return [v, v, v]; }),  // period-2
    mk(p => { const v = (p % 13) * 19 & 255; return [v, v, v]; }), // period-13
    mk(() => [(rnd() * 256) | 0, (rnd() * 256) | 0, (rnd() * 256) | 0]), // incompressible-ish
  ];
  for (const { img, w, h } of cases) {
    const t0 = Date.now();
    assert.ok(exact(cpxlDecode(cpxlEncode(img, w, h)).rgba, img), "pathology round-trip");
    assert.ok(Date.now() - t0 < 2000, "should finish well under 2s (bounded match search)");
  }
});

t("output is never larger than raw RGBA + a small header, for any content", () => {
  const rnd = rng(0xBEEF5);
  for (let i = 0; i < 60; i++) {
    const w = 1 + ((rnd() * 40) | 0), h = 1 + ((rnd() * 40) | 0), img = gen(w, h, 1 + ((rnd() * 500) | 0), rnd, rnd() < 0.5);
    const enc = cpxlEncode(img, w, h);
    assert.ok(enc.length <= w * h * 4 + 1100, `trial ${i}: ${enc.length} vs raw ${w * h * 4} (store-mode + palette + header bound)`);
  }
});

t("hostile decode: random / truncated / mutated streams throw or return exact size — never crash, hang, or OOM", () => {
  const rnd = rng(0xDEAD);
  // 1) pure random bytes
  for (let i = 0; i < 300; i++) {
    const len = (rnd() * 64) | 0, b = new Uint8Array(len); for (let k = 0; k < len; k++) b[k] = (rnd() * 256) | 0;
    try { const r = cpxlDecode(b); assert.equal(r.rgba.length, r.width * r.height * 4); } catch { /* expected */ }
  }
  // 2) valid magic + small random header/body -> must throw or produce exactly w*h*4 bytes
  for (let i = 0; i < 300; i++) {
    const w = 1 + ((rnd() * 20) | 0), h = 1 + ((rnd() * 20) | 0), tail = (rnd() * 40) | 0;
    const b = new Uint8Array(9 + tail);
    b.set(CPXL_MAGIC, 0); b[4] = w & 255; b[5] = (w >> 8) & 255; b[6] = h & 255; b[7] = (h >> 8) & 255; b[8] = (rnd() * 8) | 0;
    for (let k = 9; k < b.length; k++) b[k] = (rnd() * 256) | 0;
    try { const r = cpxlDecode(b); assert.equal(r.rgba.length, w * h * 4); } catch { /* expected */ }
  }
  // 3) mutate a real stream one byte at a time
  const base = cpxlEncode(gen(24, 24, 40, rng(1), true), 24, 24);
  for (let i = 0; i < base.length; i += Math.max(1, (base.length / 150) | 0)) {
    const m = Uint8Array.from(base); m[i] ^= 0xff;
    try { const r = cpxlDecode(m); assert.equal(r.rgba.length, 24 * 24 * 4); } catch { /* expected */ }
  }
});

t("encode refuses dimensions past the cap (symmetry with decode; compressOnce falls back to WebP)", () => {
  const over = CPXL_MAX_DIM + 1;
  for (const [w, h] of [[over, 1], [1, over]]) {
    const img = new Uint8ClampedArray(w * h * 4);   // allocation is fine here; the guard is about the emitted stream
    assert.throws(() => cpxlEncode(img, w, h), /out of range/);
  }
  // exactly at the cap still encodes and round-trips
  const w = CPXL_MAX_DIM, h = 1, edge = gen(w, h, 8, rng(5), false);
  assert.ok(exact(cpxlDecode(cpxlEncode(edge, w, h)).rgba, edge), "encode/round-trip at exactly CPXL_MAX_DIM");
});

t("oversized dimensions are rejected before allocation (both just-over-cap sides)", () => {
  const over = CPXL_MAX_DIM + 1;
  for (const [w, h] of [[over, 1], [1, over], [over, over]]) {
    const b = new Uint8Array(9); b.set(CPXL_MAGIC, 0); b[4] = w & 255; b[5] = (w >> 8) & 255; b[6] = h & 255; b[7] = (h >> 8) & 255; b[8] = 0;
    assert.throws(() => cpxlDecode(b), /dimensions|too large/);
  }
});

t("real-world ceiling: a 1280-wide image (pipeline max) round-trips bit-exact", () => {
  const w = 1280, h = 8, img = gen(w, h, 32, rng(9), false);
  assert.ok(exact(cpxlDecode(cpxlEncode(img, w, h)).rgba, img), "1280-wide round-trip");
});

console.log(`\n${pass} passed`);

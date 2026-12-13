// Perceptual DCT hash, proven from the shipped source. Checks: a fingerprint is 64 bits, identical images
// hash identically (distance 0), the hash is invariant to a uniform BRIGHTNESS shift and a uniform CONTRAST
// scale (the properties that make it "perceptual"), and genuinely different images are far apart.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
const html = readFileSync(fileURLToPath(new URL("../index.html", import.meta.url)), "utf8");
const slice = (a, b) => { const i = html.indexOf(a), j = html.indexOf(b); if (i < 0 || j < 0) throw new Error("marker " + (i < 0 ? a : b)); return html.slice(i, j); };

const src = slice("/* ---------- perceptual hash (DCT pHash)", "/* ---------- SEND ui ---------- */")
  + "\nglobalThis.__PH = { phash, phashHamming, dct1d, PHASH_DIM };";
new Function(src)();
const { phash, phashHamming, PHASH_DIM: N } = globalThis.__PH;

let pass = 0;
const t = (n, f) => { f(); console.log("  ok  " + n); pass++; };
const mat = f => Array.from({ length: N }, (_, y) => Array.from({ length: N }, (_, x) => f(x, y)));
// Build an "image" with genuine low-frequency structure by summing the first 8x8 DCT-II basis functions
// with pseudo-random amplitudes — this directly populates the 8x8 coefficient block pHash looks at, so the
// coefficients are distinct and well clear of their median (as in a real photo), not float noise around 0
// like a flat gradient. Deterministic per seed.
function richImage(seed){
  let s = seed >>> 0;
  const rnd = () => { s = (Math.imul(s, 1103515245) + 12345) >>> 0; return (s >>> 8) / 0x1000000 - 0.5; };
  const amp = Array.from({ length: 64 }, rnd);
  return mat((x, y) => {
    let val = 128, i = 0;
    for (let u = 0; u < 8; u++) for (let v = 0; v < 8; v++) val += 50 * amp[i++] * Math.cos(Math.PI / N * (x + 0.5) * u) * Math.cos(Math.PI / N * (y + 0.5) * v);
    return val;
  });
}
const imgA = richImage(1), imgB = richImage(2), imgC = richImage(3);

t("a fingerprint is exactly 8 bytes (64 bits)", () => {
  assert.equal(phash(imgA).length, 8);
});

t("identical images hash identically; hamming is symmetric and self-zero", () => {
  assert.equal(phashHamming(phash(imgA), phash(imgA)), 0);
  assert.equal(phashHamming(phash(imgA), phash(imgB)), phashHamming(phash(imgB), phash(imgA)));
});

t("invariant to a uniform brightness shift (only the DC term moves)", () => {
  const base = phash(imgA);
  const brighter = phash(imgA.map(r => r.map(v => v + 40)));
  assert.equal(phashHamming(base, brighter), 0, "a flat brightness change only moves the DC term");
});

t("invariant to a uniform contrast scale (every AC coeff keeps its side of the median)", () => {
  const base = phash(imgA);
  const scaled = phash(imgA.map(r => r.map(v => (v - 128) * 0.6 + 128)));
  assert.equal(phashHamming(base, scaled), 0, "scaling every coefficient preserves its order vs the median");
});

t("genuinely different images are far apart", () => {
  const a = phash(imgA), b = phash(imgB), c = phash(imgC);
  assert.ok(phashHamming(a, b) >= 10, `A vs B should differ a lot, got ${phashHamming(a, b)}`);
  assert.ok(phashHamming(a, c) >= 10, `A vs C should differ a lot, got ${phashHamming(a, c)}`);
});

console.log(`\n${pass} passed`);

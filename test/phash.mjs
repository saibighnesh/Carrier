// Perceptual DCT hash, proven from the shipped source. Checks: a fingerprint is 64 bits, identical images
// hash identically (distance 0), the hash is invariant to a uniform BRIGHTNESS shift and a uniform CONTRAST
// scale (the properties that make it "perceptual"), and genuinely different images are far apart.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
const html = readFileSync(fileURLToPath(new URL("../index.html", import.meta.url)), "utf8");
const slice = (a, b) => { const i = html.indexOf(a), j = html.indexOf(b); if (i < 0 || j < 0) throw new Error("marker " + (i < 0 ? a : b)); return html.slice(i, j); };

const src = "const HEX_RADIX = 16, HEX_PER_BYTE = 2;\n"   // named in the app earlier; stubbed for the sliced eval
  + slice("/* ---------- perceptual hash (DCT pHash)", "/* ---------- SEND ui ---------- */")
  + "\nglobalThis.__PH = { phash, phashHamming, dct1d, PHASH_DIM, phashHex, phashGroupHex, phashParseHex, phashVerdict, phashSimilarity, PHASH_BITS, phashParams };";
new Function(src)();
const { phash, phashHamming, PHASH_DIM: N, phashHex, phashGroupHex, phashParseHex, phashVerdict, phashSimilarity, PHASH_BITS, phashParams } = globalThis.__PH;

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

// --- badge presentation helpers (wired into the receive flow) ---

t("phashHex is 16 lowercase hex chars and round-trips through phashParseHex", () => {
  const h = phash(imgA);
  const hex = phashHex(h);
  assert.equal(hex.length, 16);
  assert.match(hex, /^[0-9a-f]{16}$/);
  const back = phashParseHex(hex);
  assert.ok(back && phashHamming(h, back) === 0, "parse(hex(h)) should equal h");
});

t("phashGroupHex groups into 4-char blocks; parse ignores spacing and case", () => {
  assert.equal(phashGroupHex("a3f29c01b7d45e88"), "a3f2 9c01 b7d4 5e88");
  const h = phash(imgB), hex = phashHex(h);
  const messy = phashGroupHex(hex).toUpperCase() + "  ";
  assert.ok(phashHamming(phashParseHex(messy), h) === 0, "spaced/uppercase input should parse identically");
});

t("phashParseHex rejects anything that isn't exactly 16 nibbles", () => {
  assert.equal(phashParseHex(""), null);
  assert.equal(phashParseHex("abc"), null);
  assert.equal(phashParseHex("a".repeat(17)), null);
  assert.equal(phashParseHex("g".repeat(16)), null, "non-hex chars are stripped, leaving too few");
});

t("phashVerdict classifies distance as identical / similar / different, and never claims verification", () => {
  assert.equal(phashVerdict(0).kind, "identical");
  assert.equal(phashVerdict(1).kind, "similar");
  assert.equal(phashVerdict(10).kind, "similar");
  assert.equal(phashVerdict(11).kind, "different");
  assert.equal(phashVerdict(64).kind, "different");
  // honesty guard: a perceptual hash must never OVERSTATE assurance (no "verified"/"tamper-proof"/etc.)
  for (const d of [0, 5, 64]) {
    const text = phashVerdict(d).text.toLowerCase();
    assert.doesNotMatch(text, /\bverified\b|tamper-proof|\bauthenticated\b|\bguaranteed\b/,
      `verdict text must not overstate assurance, got "${phashVerdict(d).text}"`);
  }
  assert.match(phashVerdict(0).text, /not cryptographic proof/, "the identical case must disclaim proof");
});

t("phashSimilarity: 1 for identical, 0 for fully opposite, 1-dist/bits in between", () => {
  assert.equal(PHASH_BITS, 64);
  const a = Uint8Array.from([0, 0, 0, 0, 0, 0, 0, 0]);
  const opp = Uint8Array.from([255, 255, 255, 255, 255, 255, 255, 255]);
  assert.equal(phashSimilarity(a, a), 1, "identical -> 1");
  assert.equal(phashSimilarity(a, opp), 0, "all bits differ -> 0");
  const half = Uint8Array.from([0xff, 0xff, 0xff, 0xff, 0, 0, 0, 0]);   // 32 of 64 bits differ
  assert.equal(phashSimilarity(a, half), 0.5, "half differ -> 0.5");
  assert.equal(phashSimilarity(a, half), 1 - phashHamming(a, half) / PHASH_BITS, "matches 1-dist/bits");
});

t("phashParams reports the grid, hash width and thresholds", () => {
  assert.deepEqual(phashParams(), { dim: 32, lowBlock: 8, bits: 64, sameMax: 0, closeMax: 10 });
});

console.log(`\n${pass} passed`);

// Shamir secret sharing over GF(256), proven from the shipped source. Checks the field tables, exact
// reconstruction from ANY k of n shares (the whole point), the threshold property (k-1 shares reveal
// nothing — reconstructing from too few yields the wrong bytes), and the input guards.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
const html = readFileSync(fileURLToPath(new URL("../index.html", import.meta.url)), "utf8");
const slice = (a, b) => { const i = html.indexOf(a), j = html.indexOf(b); if (i < 0 || j < 0) throw new Error("marker " + (i < 0 ? a : b)); return html.slice(i, j); };

const src = slice("/* ---------- Shamir secret sharing over GF(256)", "/* ---------- SEND ui ---------- */")
  + "\nglobalThis.__SS = { shamirSplit, shamirCombine, gf256Mul, gf256Div, GF256_EXP, GF256_LOG, shamirParams, shamirIsValidConfig, shamirCanReconstruct };";
new Function(src)();
const { shamirSplit, shamirCombine, gf256Mul, gf256Div, GF256_EXP, GF256_LOG, shamirParams, shamirIsValidConfig, shamirCanReconstruct } = globalThis.__SS;

let pass = 0;
const t = (n, f) => { f(); console.log("  ok  " + n); pass++; };
const eq = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
const bytesOf = (len, seed) => { const o = new Uint8Array(len); let s = seed >>> 0; for (let i = 0; i < len; i++) { s = (Math.imul(s, 1103515245) + 12345) >>> 0; o[i] = s & 0xff; } return o; };
// deterministic byte RNG so the test is reproducible
const mkRng = seed => { let s = seed >>> 0; return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return (s >>> 24) & 0xff; }; };
// all k-subsets of indices 0..n-1
function* subsets(n, k, start = 0, acc = []) { if (acc.length === k) { yield acc.slice(); return; } for (let i = start; i < n; i++) { acc.push(i); yield* subsets(n, k, i + 1, acc); acc.pop(); } }

t("GF(256) tables are inverse, and mul/div round-trip", () => {
  for (let v = 1; v < 256; v++) assert.equal(GF256_EXP[GF256_LOG[v]], v, `exp/log not inverse at ${v}`);
  for (let a = 1; a < 256; a += 7) for (let b = 1; b < 256; b += 11) assert.equal(gf256Div(gf256Mul(a, b), b), a, `(a*b)/b != a at ${a},${b}`);
});

t("ANY k of n shares reconstruct the secret exactly (k=3, n=5)", () => {
  const secret = bytesOf(200, 42);
  const shares = shamirSplit(secret, 5, 3, mkRng(1));
  for (const combo of subsets(5, 3)) {
    const got = shamirCombine(combo.map(i => shares[i]));
    assert.ok(eq(got, secret), `subset ${combo} failed`);
  }
});

t("works across several (k,n) settings and sizes", () => {
  for (const [n, k, len] of [[3, 2, 1], [6, 4, 777], [10, 1, 50], [255, 2, 32]]) {
    const secret = bytesOf(len, n * 100 + k);
    const shares = shamirSplit(secret, n, k, mkRng(n + k));
    // reconstruct from the LAST k shares
    const got = shamirCombine(shares.slice(n - k));
    assert.ok(eq(got, secret), `failed at n=${n} k=${k} len=${len}`);
  }
});

t("k-1 shares reveal nothing (reconstruction from too few is wrong)", () => {
  const secret = bytesOf(64, 7);
  const shares = shamirSplit(secret, 5, 3, mkRng(9));
  // interpolate from only 2 shares — the result must differ from the secret (threshold property)
  const got = shamirCombine(shares.slice(0, 2));
  assert.ok(!eq(got, secret), "2 of 3 shares must NOT reconstruct the secret");
});

t("rejects bad parameters and duplicate x", () => {
  assert.throws(() => shamirSplit(bytesOf(4, 1), 3, 4, mkRng(1)), /k <= n/);   // k > n
  assert.throws(() => shamirSplit(bytesOf(4, 1), 300, 2, mkRng(1)), /n <= 255/);
  const shares = shamirSplit(bytesOf(4, 1), 3, 2, mkRng(1));
  assert.throws(() => shamirCombine([shares[0], shares[0]]), /distinct x/);
});

t("shamirParams reports the scheme's field, ceiling, degree and secrecy threshold", () => {
  for (const [n, k] of [[3, 2], [5, 3], [255, 1], [10, 10]]) {
    assert.deepEqual(shamirParams(n, k), { n, k, field: 256, maxShares: 255, polyDegree: k - 1, secrecyThreshold: k - 1 }, `n=${n} k=${k}`);
  }
});

t("config + reconstruction guards", () => {
  assert.ok(shamirIsValidConfig(5, 3) && shamirIsValidConfig(255, 1) && shamirIsValidConfig(2, 2));
  assert.ok(!shamirIsValidConfig(3, 0) && !shamirIsValidConfig(2, 3) && !shamirIsValidConfig(256, 2) && !shamirIsValidConfig(5, 2.5));
  assert.ok(shamirCanReconstruct(3, 3) && shamirCanReconstruct(4, 3) && !shamirCanReconstruct(2, 3));
});

console.log(`\n${pass} passed`);

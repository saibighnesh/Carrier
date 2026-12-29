// Number-Theoretic Transform: inverse undoes forward, and NTT convolution equals the naive convolution exactly.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
const html = readFileSync(fileURLToPath(new URL("../index.html", import.meta.url)), "utf8");
const slice = (a, b) => { const i = html.indexOf(a), j = html.indexOf(b); if (i < 0 || j < 0) throw new Error("marker " + (i < 0 ? a : b)); return html.slice(i, j); };
const src = slice("/* ---------- Number-Theoretic Transform", "/* ---------- SEND ui ---------- */")
  + "\nglobalThis.__T = { nttForward, nttInverse, nttConvolve, nttPow, nttParams };";
new Function(src)();
const { nttForward, nttInverse, nttConvolve, nttPow, nttParams } = globalThis.__T;

let pass = 0;
const t = (n, f) => { f(); console.log("  ok  " + n); pass++; };
const rng = (seed) => () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
const MOD = 65537;
const naiveConv = (p, q) => { const o = new Array(p.length + q.length - 1).fill(0); for (let i = 0; i < p.length; i++) for (let j = 0; j < q.length; j++) o[i + j] = (o[i + j] + p[i] * q[j]) % MOD; return o; };

t("3 is a primitive root: its order is exactly 65536", () => {
  assert.equal(nttPow(3, 65536), 1, "3^(p-1) = 1");
  assert.equal(nttPow(3, 32768), MOD - 1, "3^((p-1)/2) = -1, so order is not a proper divisor");
});

t("inverse transform exactly undoes the forward transform", () => {
  const rnd = rng(0x17711);
  for (const n of [1, 2, 4, 8, 16, 256, 1024]) {
    const a = Array.from({ length: n }, () => Math.floor(rnd() * MOD));
    const round = Array.from(nttInverse(nttForward(a)));
    assert.deepEqual(round, a, `round-trip n=${n}`);
  }
});

t("NTT convolution equals naive convolution, exactly, over many random inputs", () => {
  const rnd = rng(0xBEEF);
  for (let trial = 0; trial < 200; trial++) {
    const la = 1 + Math.floor(rnd() * 40), lb = 1 + Math.floor(rnd() * 40);
    const p = Array.from({ length: la }, () => Math.floor(rnd() * 256));
    const q = Array.from({ length: lb }, () => Math.floor(rnd() * 256));
    assert.deepEqual(nttConvolve(p, q), naiveConv(p, q), `trial ${trial} (${la}x${lb})`);
  }
});

t("convolution is the identity against the unit polynomial [1]", () => {
  const p = [5, 0, 65536, 123, 9];
  assert.deepEqual(nttConvolve(p, [1]), p);
  assert.deepEqual(nttParams(), { mod: 65537, root: 3, maxLength: 65536, exact: true });
});

console.log(`\n${pass} passed`);

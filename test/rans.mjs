// Static byte-wise rANS entropy coder, proven from the shipped source. Checks exact round-trip on random,
// structured and edge-case inputs, that the self-describing header lets ransDecode stand alone, and that a
// skewed source is compressed to close to its Shannon entropy (and always below the 8 bits/symbol floor of
// the raw bytes).
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
const html = readFileSync(fileURLToPath(new URL("../index.html", import.meta.url)), "utf8");
const slice = (a, b) => { const i = html.indexOf(a), j = html.indexOf(b); if (i < 0 || j < 0) throw new Error("marker " + (i < 0 ? a : b)); return html.slice(i, j); };

const src = slice("/* ---------- rANS entropy coder (static, byte-wise)", "/* ---------- SEND ui ---------- */")
  + "\nglobalThis.__RANS = { ransEncode, ransDecode, ransEntropy, ransNormalize, ransCumulative, RANS_M };";
new Function(src)();
const { ransEncode, ransDecode, ransEntropy, ransNormalize, RANS_M } = globalThis.__RANS;

let pass = 0;
const t = (n, f) => { f(); console.log("  ok  " + n); pass++; };
let seed = 0x1234abcd >>> 0;
const rnd = () => { seed ^= seed << 13; seed >>>= 0; seed ^= seed >> 17; seed ^= seed << 5; seed >>>= 0; return seed / 0x100000000; };
const eq = (a, b, m) => assert.ok(a.length === b.length && a.every((v, i) => v === b[i]), m);

t("round-trips random, structured and skewed byte arrays exactly", () => {
  for (let trial = 0; trial < 400; trial++) {
    const len = Math.floor(rnd() * 600);
    const b = new Uint8Array(len), mode = trial % 3;
    for (let i = 0; i < len; i++)
      b[i] = mode === 0 ? Math.floor(rnd() * 256)                      // uniform
        : mode === 1 ? (rnd() < 0.9 ? 65 : Math.floor(rnd() * 256))    // heavily skewed
          : (i % 7);                                                   // periodic
    eq(ransDecode(ransEncode(b)), b, `trial ${trial} len ${len}`);
  }
});

t("round-trips empty, single-byte and single-symbol inputs", () => {
  for (const b of [new Uint8Array(0), Uint8Array.of(0), Uint8Array.of(255), Uint8Array.of(7, 7, 7, 7, 7, 7)])
    eq(ransDecode(ransEncode(b)), b, "edge len " + b.length);
});

t("normalized frequencies always sum to exactly RANS_M and keep present symbols nonzero", () => {
  for (let trial = 0; trial < 50; trial++) {
    const counts = new Int32Array(256), present = new Set();
    const n = 1 + Math.floor(rnd() * 20);
    for (let i = 0; i < n; i++) { const s = Math.floor(rnd() * 256); counts[s] += 1 + Math.floor(rnd() * 1000); present.add(s); }
    const f = ransNormalize(counts);
    assert.equal(f.reduce((a, b) => a + b, 0), RANS_M, "sum == RANS_M");
    for (const s of present) assert.ok(f[s] > 0, `present symbol ${s} stays nonzero`);
  }
});

t("Shannon entropy is 0 for a constant source and ~8 for a uniform one", () => {
  const constant = new Uint8Array(1000).fill(42);
  assert.equal(ransEntropy(constant), 0, "constant source has zero entropy");
  const uni = new Uint8Array(256 * 50); for (let i = 0; i < uni.length; i++) uni[i] = i % 256;
  assert.ok(Math.abs(ransEntropy(uni) - 8) < 1e-9, "uniform over 256 symbols is 8 bits");
});

t("compresses a skewed source to near its entropy, always below 8 bits/symbol", () => {
  const N = 40000, b = new Uint8Array(N);
  for (let i = 0; i < N; i++) b[i] = rnd() < 0.9 ? 0 : rnd() < 0.7 ? 1 : 2;   // 3 symbols, very skewed
  const enc = ransEncode(b), H = ransEntropy(b), bitsPerSym = enc.length * 8 / N;
  assert.ok(bitsPerSym < 8, `must beat the raw 8 bits/symbol, got ${bitsPerSym.toFixed(3)}`);
  assert.ok(bitsPerSym < H + 0.1, `should land within 0.1 bit of entropy H=${H.toFixed(3)}, got ${bitsPerSym.toFixed(3)}`);
  eq(ransDecode(enc), b, "skewed source still round-trips");
});

console.log(`\n${pass} passed`);

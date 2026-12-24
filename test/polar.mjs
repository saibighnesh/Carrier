// Polar code with successive-cancellation decoding, proven from the shipped source. Checks the (8,4) Arikan
// construction: the frozen set has the right size, the transform is linear, noiseless SC decode is exact, SC
// corrects every single-bit error, and on a BSC it drives the block-error rate far below uncoded transmission.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
const html = readFileSync(fileURLToPath(new URL("../index.html", import.meta.url)), "utf8");
const slice = (a, b) => { const i = html.indexOf(a), j = html.indexOf(b); if (i < 0 || j < 0) throw new Error("marker " + (i < 0 ? a : b)); return html.slice(i, j); };

const src = slice("/* ---------- polar code + successive-cancellation decoder", "/* ---------- SEND ui ---------- */")
  + "\nglobalThis.__POL = { POL_RELIABILITY_8, polFrozenMask, polEncode, polEncodeInfo, polSCDecode, polExtractInfo, polBscLLR, polReliabilityBEC, polFrozenMaskBEC, polParams, polRate, polIsFrozen, polInfoCount };";
new Function(src)();
const P = globalThis.__POL;

let pass = 0;
const t = (n, f) => { f(); console.log("  ok  " + n); pass++; };
const N = 8, K = 4;
const frozen = P.polFrozenMask(N, K, P.POL_RELIABILITY_8);
const msgOf = v => Array.from({ length: K }, (_, i) => (v >> i) & 1);

t("frozen mask frees exactly K of the N most-reliable positions", () => {
  assert.equal(frozen.length, N, "mask length");
  assert.equal(frozen.filter(f => !f).length, K, "K information positions");
  for (const i of [3, 5, 6, 7]) assert.equal(frozen[i], false, `position ${i} is information`);
  for (const i of [0, 1, 2, 4]) assert.equal(frozen[i], true, `position ${i} is frozen`);
});

t("polar transform is linear", () => {
  for (let a = 0; a < (1 << N); a += 17) for (let b = 0; b < (1 << N); b += 29) {
    const ua = Array.from({ length: N }, (_, i) => (a >> i) & 1);
    const ub = Array.from({ length: N }, (_, i) => (b >> i) & 1);
    const xa = P.polEncode(ua), xb = P.polEncode(ub);
    const xx = P.polEncode(ua.map((x, i) => x ^ ub[i]));
    assert.ok(xx.every((x, i) => x === (xa[i] ^ xb[i])), "enc(a^b)=enc(a)^enc(b)");
  }
});

t("noiseless SC decode recovers every message exactly", () => {
  for (let v = 0; v < (1 << K); v++) {
    const msg = msgOf(v), cw = P.polEncodeInfo(msg, frozen);
    const dec = P.polSCDecode(P.polBscLLR(cw, 1e-3), frozen);
    assert.deepEqual(P.polExtractInfo(dec.u, frozen), msg, `noiseless msg ${v}`);
    assert.ok(dec.x.every((b, i) => b === cw[i]), "re-encoded codeword matches");
  }
});

t("SC corrects every single-bit error (exhaustive over messages x positions)", () => {
  for (let v = 0; v < (1 << K); v++) {
    const msg = msgOf(v), cw = P.polEncodeInfo(msg, frozen);
    for (let e = 0; e < N; e++) {
      const r = cw.slice(); r[e] ^= 1;
      const dec = P.polSCDecode(P.polBscLLR(r, 0.05), frozen);
      assert.deepEqual(P.polExtractInfo(dec.u, frozen), msg, `msg ${v}, error at ${e}`);
    }
  }
});

t("on a BSC the coded block-error rate is far below uncoded", () => {
  let seed = 20260215 >>> 0;
  const rnd = () => { seed ^= seed << 13; seed >>>= 0; seed ^= seed >> 17; seed ^= seed << 5; seed >>>= 0; return seed / 0x100000000; };
  const p = 0.03, trials = 30000;
  let coded = 0;
  for (let i = 0; i < trials; i++) {
    const msg = msgOf(Math.floor(rnd() * (1 << K)));
    const cw = P.polEncodeInfo(msg, frozen);
    const r = cw.map(b => rnd() < p ? b ^ 1 : b);
    const dec = P.polSCDecode(P.polBscLLR(r, p), frozen);
    if (P.polExtractInfo(dec.u, frozen).some((b, j) => b !== msg[j])) coded++;
  }
  const codedRate = coded / trials;
  const uncodedK = 1 - Math.pow(1 - p, K);     // prob a raw K-bit message takes >=1 flip
  assert.ok(codedRate < uncodedK / 3, `coded ${codedRate.toFixed(5)} should beat uncoded ${uncodedK.toFixed(5)} by 3x+`);
});

t("polReliabilityBEC reproduces the hand-tabulated (8,4) information set and permutes 0..N-1", () => {
  for (const N of [2, 4, 8, 16, 32]) {
    const order = P.polReliabilityBEC(N);
    assert.equal(order.length, N, `length ${N}`);
    assert.deepEqual([...order].sort((a, b) => a - b), [...Array(N).keys()], `permutation of 0..${N - 1}`);
  }
  const computed = P.polFrozenMask(8, 4, P.polReliabilityBEC(8));
  assert.deepEqual(computed, frozen, "computed (8,4) mask matches POL_RELIABILITY_8");
  assert.deepEqual(P.polFrozenMaskBEC(8, 4), frozen, "polFrozenMaskBEC convenience matches");
});

t("a BEC-designed (16,8) polar code decodes noiselessly and beats uncoded on a BSC", () => {
  const N = 16, Kc = 8, fz = P.polFrozenMaskBEC(N, Kc);
  assert.equal(fz.filter(f => !f).length, Kc, "K information positions");
  let seed = 424242 >>> 0;
  const rnd = () => { seed ^= seed << 13; seed >>>= 0; seed ^= seed >> 17; seed ^= seed << 5; seed >>>= 0; return seed / 0x100000000; };
  const mk = () => Array.from({ length: Kc }, () => rnd() < 0.5 ? 1 : 0);
  for (let i = 0; i < 2000; i++) {   // noiseless must be exact
    const m = mk(), cw = P.polEncodeInfo(m, fz), d = P.polSCDecode(P.polBscLLR(cw, 1e-3), fz);
    assert.deepEqual(P.polExtractInfo(d.u, fz), m, "noiseless (16,8)");
  }
  const p = 0.03, trials = 30000; let coded = 0;
  for (let i = 0; i < trials; i++) {
    const m = mk(), cw = P.polEncodeInfo(m, fz), r = cw.map(b => rnd() < p ? b ^ 1 : b);
    const d = P.polSCDecode(P.polBscLLR(r, p), fz);
    if (P.polExtractInfo(d.u, fz).some((b, j) => b !== m[j])) coded++;
  }
  const uncoded = 1 - Math.pow(1 - p, Kc);
  assert.ok(coded / trials < uncoded, `(16,8) coded ${(coded / trials).toFixed(4)} should beat uncoded ${uncoded.toFixed(4)}`);
});

t("polParams and polRate report N, K, rate and frozen count", () => {
  for (const [Np, Kp] of [[8, 4], [16, 8], [32, 12], [8, 1]]) {
    assert.equal(P.polRate(Np, Kp), Kp / Np, `rate ${Np},${Kp}`);
    assert.deepEqual(P.polParams(Np, Kp), { N: Np, K: Kp, rate: Kp / Np, frozen: Np - Kp }, `params ${Np},${Kp}`);
  }
  // consistency with the (8,4) construction used above
  const p = P.polParams(N, K);
  assert.equal(p.frozen, frozen.filter(f => f).length, "frozen count matches the (8,4) mask");
});

t("polIsFrozen / polInfoCount read the frozen mask", () => {
  const N = 8, K = 4, fz = P.polFrozenMaskBEC(N, K);
  assert.equal(P.polInfoCount(fz), K, "info channels == K");
  let frozenSeen = 0; for (let i = 0; i < N; i++) if (P.polIsFrozen(fz, i)) frozenSeen++;
  assert.equal(frozenSeen, N - K, "frozen channels == N-K");
});

console.log(`\n${pass} passed`);

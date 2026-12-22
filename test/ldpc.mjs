// LDPC: systematic encode is a valid codeword; erasure peeling (sound always, recovers all single erasures
// and no-stopping-set patterns); bit-flipping corrects single bit errors.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
const html = readFileSync(fileURLToPath(new URL("../index.html", import.meta.url)), "utf8");
const slice = (a, b) => { const i = html.indexOf(a), j = html.indexOf(b); if (i < 0 || j < 0) throw new Error("marker " + (i < 0 ? a : b)); return html.slice(i, j); };
const src = slice("/* ---------- LDPC codes (low-density", "/* ---------- SEND ui ---------- */")
  + "\nglobalThis.__L = { ldpcCode, ldpcEncode, ldpcDecodeErasure, ldpcDecodeBitFlip, ldpcParams, ldpcSyndrome, ldpcIsCodeword };";
new Function(src)();
const { ldpcCode, ldpcEncode, ldpcDecodeErasure, ldpcDecodeBitFlip, ldpcParams, ldpcSyndrome, ldpcIsCodeword } = globalThis.__L;

let pass = 0;
const t = (n, f) => { f(); console.log("  ok  " + n); pass++; };
const eq = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
const rng = (seed) => () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
const distinct = (count, range, rnd) => { const s = new Set(); count = Math.min(count, range); while (s.size < count) s.add(Math.floor(rnd() * range)); return [...s]; };

t("params + encode: parity makes every codeword satisfy H", () => {
  const p = ldpcParams(16, 8, 3);
  assert.equal(p.n, 16); assert.equal(p.k, 8); assert.equal(p.m, 8); assert.equal(p.rate, 0.5);
  const code = ldpcCode(16, 8, 3);
  const rnd = rng(0xC0DE);
  for (let i = 0; i < 50; i++) {
    const u = Array.from({ length: 8 }, () => rnd() < 0.5 ? 0 : 1);
    const c = ldpcEncode(u, code);
    assert.equal(c.length, 16);
    assert.ok(ldpcSyndrome(c, code).every(x => x === 0), "encoded word is a codeword");
    assert.ok(eq(c.slice(0, 8), u), "systematic: message is the prefix");
  }
});

t("erasure peeling recovers EVERY single erasure exactly", () => {
  const code = ldpcCode(24, 12, 3); const rnd = rng(0x5ea5);
  for (let trial = 0; trial < 30; trial++) {
    const u = Array.from({ length: 12 }, () => rnd() < 0.5 ? 0 : 1);
    const c = ldpcEncode(u, code);
    for (let e = 0; e < 24; e++) {
      const recv = c.slice(); recv[e] = 0;   // clobber the erased bit
      const r = ldpcDecodeErasure(recv, [e], code);
      assert.ok(r.ok && eq(r.bits, c), `single erasure at ${e}`);
      assert.deepEqual(r.stuck, [], "ok decode leaves nothing stuck");
    }
  }
});

t("erasure peeling is SOUND: whenever it says ok, the bits are the true codeword", () => {
  const code = ldpcCode(32, 16, 3); const rnd = rng(0x11AA);
  let okCount = 0;
  for (let trial = 0; trial < 300; trial++) {
    const u = Array.from({ length: 16 }, () => rnd() < 0.5 ? 0 : 1);
    const c = ldpcEncode(u, code);
    const erased = distinct(1 + Math.floor(rnd() * 6), 32, rnd);
    const recv = c.slice(); for (const e of erased) recv[e] = rnd() < 0.5 ? 0 : 1;   // arbitrary junk at erasures
    const r = ldpcDecodeErasure(recv, erased, code);
    if (r.ok) { assert.ok(eq(r.bits, c), `ok result must equal the true codeword (erased ${erased})`); okCount++; }
    else { assert.ok(r.stuck.length > 0 && r.stuck.every(p => erased.includes(p)), "stuck is a non-empty subset of the erased set"); }
  }
  assert.ok(okCount > 0, "some erasure patterns should be recoverable");
});

t("stuck reports a genuine stopping set: every touching check has >=2 stuck neighbours", () => {
  const code = ldpcCode(40, 20, 3); const rnd = rng(0x570c);
  for (let trial = 0; trial < 200; trial++) {
    const u = Array.from({ length: 20 }, () => rnd() < 0.5 ? 0 : 1);
    const c = ldpcEncode(u, code);
    const erased = distinct(2 + Math.floor(rnd() * 8), 40, rnd);
    const recv = c.slice(); for (const e of erased) recv[e] = rnd() < 0.5 ? 0 : 1;
    const r = ldpcDecodeErasure(recv, erased, code);
    if (!r.ok) {
      const stuckSet = new Set(r.stuck);
      for (const nb of code.checks) {
        const inStuck = nb.filter(j => stuckSet.has(j));
        if (inStuck.length >= 1) assert.ok(inStuck.length >= 2, "a check touching the stopping set must have >=2 stuck bits");
      }
    }
  }
});

t("bit-flipping corrects a single bit error and reaches a valid codeword", () => {
  const code = ldpcCode(31, 15, 4); const rnd = rng(0xB17F);
  let fixed = 0, trials = 0;
  for (let trial = 0; trial < 40; trial++) {
    const u = Array.from({ length: 15 }, () => rnd() < 0.5 ? 0 : 1);
    const c = ldpcEncode(u, code);
    for (let e = 0; e < 31; e++) {
      const recv = c.slice(); recv[e] ^= 1;
      const r = ldpcDecodeBitFlip(recv, code);
      trials++;
      assert.ok(r.ok, `single error at ${e} must converge to a codeword`);
      if (eq(r.bits, c)) { assert.equal(r.flips, 1, "fixing a single error means exactly one net flip"); fixed++; }
    }
  }
  assert.ok(fixed / trials > 0.95, `single-error correction rate ${fixed}/${trials} should exceed 95%`);
});

t("bit-flipping on a clean word is a no-op", () => {
  const code = ldpcCode(20, 10, 3); const rnd = rng(0x9);
  const u = Array.from({ length: 10 }, () => rnd() < 0.5 ? 0 : 1);
  const c = ldpcEncode(u, code);
  const r = ldpcDecodeBitFlip(c, code);
  assert.ok(r.ok && r.iters === 0 && eq(r.bits, c), "clean codeword unchanged");
  assert.equal(r.flips, 0, "a clean word needs no flips");
});

t("ldpcParams.edges equals the real edge count, including wc > m", () => {
  const edgesOf = code => code.checks.reduce((a, nb) => a + nb.length, 0);
  for (const [n, k, wc] of [[24, 12, 3], [31, 15, 4], [20, 10, 2], [12, 8, 9]]) {   // last: wc > m=4
    const code = ldpcCode(n, k, wc);
    assert.equal(ldpcParams(n, k, wc).edges, edgesOf(code), `edges n=${n} k=${k} wc=${wc}`);
  }
});

t("ldpcIsCodeword: true for encoded words, false after a single flip", () => {
  const code = ldpcCode(24, 12, 3); const rnd = rng(0xC0DEC0DE);
  for (let i = 0; i < 40; i++) {
    const u = Array.from({ length: 12 }, () => rnd() < 0.5 ? 0 : 1);
    const c = ldpcEncode(u, code);
    assert.ok(ldpcIsCodeword(c, code), "encoded word is a codeword");
    const bad = c.slice(); bad[Math.floor(rnd() * 24)] ^= 1;
    assert.ok(!ldpcIsCodeword(bad, code), "a single flip breaks at least one check");
  }
});

console.log(`\n${pass} passed`);

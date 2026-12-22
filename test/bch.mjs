// Binary BCH: guaranteed t-error correction via syndromes + Berlekamp-Massey + Chien search.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
const html = readFileSync(fileURLToPath(new URL("../index.html", import.meta.url)), "utf8");
const slice = (a, b) => { const i = html.indexOf(a), j = html.indexOf(b); if (i < 0 || j < 0) throw new Error("marker " + (i < 0 ? a : b)); return html.slice(i, j); };
const src = slice("/* ---------- BCH codes (binary", "/* ---------- SEND ui ---------- */")
  + "\nglobalThis.__B = { bchField, bchGenerator, bchGenDeg, bchEncode, bchDecode, bchParams, bchCapacity, bchCanCorrect, bchIsCodeword };";
new Function(src)();
const { bchField, bchGenerator, bchGenDeg, bchEncode, bchDecode, bchParams, bchCapacity, bchCanCorrect, bchIsCodeword } = globalThis.__B;

let pass = 0;
const t = (n, f) => { f(); console.log("  ok  " + n); pass++; };
const eq = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
const rng = (seed) => () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
const distinct = (count, range, rnd) => { const s = new Set(); count = Math.min(count, range); while (s.size < count) s.add(Math.floor(rnd() * range)); return [...s]; };

t("params: BCH(15,7,2) d=5 and BCH(31,16,3) d=7", () => {
  assert.deepEqual(bchParams(4, 2), { m: 4, n: 15, k: 7, t: 2, dmin: 5, genDeg: 8, rate: 7 / 15 });
  const p = bchParams(5, 3);
  assert.equal(p.n, 31); assert.equal(p.k, 16); assert.equal(p.dmin, 7); assert.equal(p.genDeg, 15);
});

t("BCH(15,7,2): clean round-trip for every 7-bit message", () => {
  const F = bchField(4);
  for (let v = 0; v < 128; v++) {
    const msg = Array.from({ length: 7 }, (_, i) => (v >> i) & 1);
    const code = bchEncode(msg, F, 2);
    assert.equal(code.length, 15);
    const r = bchDecode(code, F, 2);
    assert.ok(r.ok && !r.corrected && eq(r.msg, msg), `clean v=${v}`);
  }
});

t("BCH(15,7,2): EXHAUSTIVE single and double errors all corrected", () => {
  const F = bchField(4);
  const rnd = rng(0xBC4);
  for (let trial = 0; trial < 8; trial++) {
    const msg = Array.from({ length: 7 }, () => rnd() < 0.5 ? 0 : 1);
    const code = bchEncode(msg, F, 2);
    for (let a = 0; a < 15; a++) {
      const bad = code.slice(); bad[a] ^= 1;
      const r = bchDecode(bad, F, 2);
      assert.ok(r.ok && r.corrected && eq(r.msg, msg) && eq(r.errors, [a]), `single ${a}`);
    }
    for (let a = 0; a < 15; a++) for (let b = a + 1; b < 15; b++) {
      const bad = code.slice(); bad[a] ^= 1; bad[b] ^= 1;
      const r = bchDecode(bad, F, 2);
      assert.ok(r.ok && r.corrected && eq(r.msg, msg) && eq(r.errors, [a, b]), `double ${a},${b}`);
    }
  }
});

t("BCH(31,16,3): random messages, up to 3 errors always corrected", () => {
  const F = bchField(5); const rnd = rng(0x31A3);
  for (let trial = 0; trial < 120; trial++) {
    const msg = Array.from({ length: 16 }, () => rnd() < 0.5 ? 0 : 1);
    const code = bchEncode(msg, F, 3);
    const ne = Math.floor(rnd() * 4);   // 0..3
    const errs = distinct(ne, 31, rnd);
    const bad = code.slice(); for (const e of errs) bad[e] ^= 1;
    const r = bchDecode(bad, F, 3);
    assert.ok(r.ok && eq(r.msg, msg), `t<=3 trial ${trial}: ${ne} errors at ${errs}`);
    assert.ok(eq(r.errors, errs.sort((x, y) => x - y)), `located errors ${errs}`);
  }
});

t("BCH(63,...,5) m=6: higher field, up to 5 errors corrected", () => {
  const F = bchField(6); const rnd = rng(0x63EE);
  for (let trial = 0; trial < 40; trial++) {
    const { k } = bchParams(6, 5);
    const msg = Array.from({ length: k }, () => rnd() < 0.5 ? 0 : 1);
    const code = bchEncode(msg, F, 5);
    const errs = distinct(Math.floor(rnd() * 6), 63, rnd);
    const bad = code.slice(); for (const e of errs) bad[e] ^= 1;
    const r = bchDecode(bad, F, 5);
    assert.ok(r.ok && eq(r.msg, msg), `m=6 trial ${trial}: ${errs.length} errors`);
  }
});

t("over-capacity never throws and never silently returns a wrong 'corrected'", () => {
  const F = bchField(4); const rnd = rng(0xBAD);
  for (let trial = 0; trial < 200; trial++) {
    const msg = Array.from({ length: 7 }, () => rnd() < 0.5 ? 0 : 1);
    const code = bchEncode(msg, F, 2);
    const errs = distinct(3 + Math.floor(rnd() * 3), 15, rnd);   // 3..5 errors, beyond t=2
    const bad = code.slice(); for (const e of errs) bad[e] ^= 1;
    const r = bchDecode(bad, F, 2);
    assert.equal(typeof r.ok, "boolean");
    if (r.corrected) { const re = bchDecode(r.code, F, 2); assert.ok(re.ok && !re.corrected, "a 'corrected' result must be a valid codeword"); }
  }
});

t("bchGenDeg equals the full generator's degree, without building it", () => {
  for (const [m, t] of [[4, 2], [5, 3], [6, 5], [7, 4]]) {
    const F = bchField(m);
    assert.equal(bchGenDeg(F, t), bchGenerator(F, t).genDeg, `m=${m} t=${t}`);
  }
});

t("bchIsCodeword: true for encoded words, false after any error", () => {
  const F = bchField(4); const rnd = rng(0x1500);
  for (let i = 0; i < 40; i++) {
    const msg = Array.from({ length: 7 }, () => rnd() < 0.5 ? 0 : 1);
    const c = bchEncode(msg, F, 2);
    assert.ok(bchIsCodeword(c, F, 2), "encoded word is a codeword");
    const bad = c.slice(); bad[Math.floor(rnd() * 15)] ^= 1;
    assert.ok(!bchIsCodeword(bad, F, 2), "a single error is detected");
  }
});

t("capacity predicates match the guaranteed t-error ceiling", () => {
  for (const t of [1, 2, 3, 5]) {
    assert.equal(bchCapacity(t), t);
    assert.ok(bchCanCorrect(t, 0) && bchCanCorrect(t, t));
    assert.ok(!bchCanCorrect(t, t + 1) && !bchCanCorrect(t, -1));
  }
});

console.log(`\n${pass} passed`);

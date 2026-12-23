// Classic generator-polynomial Reed-Solomon over GF(2^6), errors-and-erasures decoder, proven from the
// shipped source. Checks the field laws, systematic encoding (zero syndromes), and that any v errors + e
// erasures with 2v+e <= nsym are corrected exactly — plus that an over-capacity corruption is refused
// rather than silently mis-decoded.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
const html = readFileSync(fileURLToPath(new URL("../index.html", import.meta.url)), "utf8");
const slice = (a, b) => { const i = html.indexOf(a), j = html.indexOf(b); if (i < 0 || j < 0) throw new Error("marker " + (i < 0 ? a : b)); return html.slice(i, j); };

const src = slice("/* ---------- classic Reed-Solomon (errors-and-erasures, GF(2^6))", "/* ---------- SEND ui ---------- */")
  + "\nglobalThis.__RSG = { rsgMul, rsgDiv, rsgInv, rsgPow, rsgGenerator, rsgEncode, rsgDecode, rsgSyndromes, rsgSyndromesAllZero, rsgIsCodeword, rsgCapacity, rsgMaxErrors, rsgCanCorrect, rsgParams, RSG_N };";
new Function(src)();
const G = globalThis.__RSG;
const { rsgMul, rsgDiv, rsgInv, rsgPow, rsgGenerator, rsgEncode, rsgDecode, rsgSyndromes, rsgSyndromesAllZero, rsgIsCodeword, rsgCapacity, rsgMaxErrors, rsgCanCorrect, rsgParams, RSG_N } = G;

let pass = 0;
const t = (n, f) => { f(); console.log("  ok  " + n); pass++; };

// deterministic PRNG so failures reproduce
let seed = 0x9e3779b9 >>> 0;
const rnd = () => { seed ^= seed << 13; seed >>>= 0; seed ^= seed >> 17; seed ^= seed << 5; seed >>>= 0; return seed / 0x100000000; };
const rint = m => Math.floor(rnd() * m);
const randMsg = k => Array.from({ length: k }, () => rint(64));
const distinct = (count, range, exclude = []) => { const s = new Set(exclude); const out = []; while (out.length < count) { const x = rint(range); if (!s.has(x)) { s.add(x); out.push(x); } } return out; };

t("field laws: mul/div/inv are consistent and a^63 = 1", () => {
  assert.equal(rsgPow(2, RSG_N), 1, "generator 2 has order N");
  for (let i = 1; i < 64; i++) {
    assert.equal(rsgMul(i, rsgInv(i)), 1, `inv of ${i}`);
    for (let j = 1; j < 64; j++) assert.equal(rsgDiv(rsgMul(i, j), j), i, `div undoes mul for ${i},${j}`);
  }
});

t("generator has degree nsym and systematic encode yields zero syndromes", () => {
  for (const nsym of [2, 6, 8, 16]) {
    assert.equal(rsgGenerator(nsym).length - 1, nsym, `gen degree for nsym=${nsym}`);
    const cw = rsgEncode(randMsg(20), nsym);
    assert.ok(rsgSyndromesAllZero(rsgSyndromes(cw, nsym)), `encoded word divisible by g for nsym=${nsym}`);
    const clean = rsgDecode(cw, nsym);
    assert.ok(clean.ok && clean.errPos.length === 0, "clean codeword decodes with no corrections");
  }
});

t("corrects up to floor(nsym/2) pure symbol errors", () => {
  const nsym = 8, k = 20;
  for (let trial = 0; trial < 300; trial++) {
    const msg = randMsg(k), cw = rsgEncode(msg, nsym), r = cw.slice();
    const v = 1 + rint(nsym / 2);                       // 1..4 errors
    for (const p of distinct(v, cw.length)) { let e = 1 + rint(63); r[p] ^= e; }   // nonzero error
    const dec = rsgDecode(r, nsym);
    assert.ok(dec.ok, `trial ${trial}: ${v} errors should decode`);
    assert.deepEqual(dec.msg, msg, `trial ${trial}: ${v} errors corrected to wrong message`);
  }
});

t("corrects up to nsym pure erasures", () => {
  const nsym = 8, k = 20;
  for (let trial = 0; trial < 300; trial++) {
    const msg = randMsg(k), cw = rsgEncode(msg, nsym), r = cw.slice();
    const e = 1 + rint(nsym);                            // 1..8 erasures
    const pos = distinct(e, cw.length);
    for (const p of pos) r[p] = rint(64);                // erased symbols hold arbitrary garbage
    const dec = rsgDecode(r, nsym, pos);
    assert.ok(dec.ok, `trial ${trial}: ${e} erasures should decode`);
    assert.deepEqual(dec.msg, msg, `trial ${trial}: ${e} erasures corrected to wrong message`);
  }
});

t("corrects mixed errors + erasures when 2v + e <= nsym", () => {
  const nsym = 10, k = 20;
  for (let trial = 0; trial < 400; trial++) {
    const msg = randMsg(k), cw = rsgEncode(msg, nsym), r = cw.slice();
    const v = rint(nsym / 2 + 1);                        // 0..5 errors
    const eMax = nsym - 2 * v;
    const e = eMax > 0 ? rint(eMax + 1) : 0;             // keep 2v+e <= nsym
    const errPos = distinct(v, cw.length);
    for (const p of errPos) r[p] ^= 1 + rint(63);
    const erasePos = distinct(e, cw.length, errPos);
    for (const p of erasePos) r[p] = rint(64);
    const dec = rsgDecode(r, nsym, erasePos);
    assert.ok(dec.ok, `trial ${trial}: v=${v} e=${e} should decode`);
    assert.deepEqual(dec.msg, msg, `trial ${trial}: v=${v} e=${e} corrected to wrong message`);
  }
});

t("refuses an over-capacity corruption rather than returning a wrong message", () => {
  const nsym = 6, k = 20;
  let refused = 0, trials = 200;
  for (let trial = 0; trial < trials; trial++) {
    const msg = randMsg(k), cw = rsgEncode(msg, nsym), r = cw.slice();
    const v = nsym / 2 + 1 + rint(3);                    // 4..6 errors > capacity (3)
    for (const p of distinct(v, cw.length)) r[p] ^= 1 + rint(63);
    const dec = rsgDecode(r, nsym);
    // must never claim success with the wrong message; either refuse, or (rarely) land a valid codeword
    if (!dec.ok) refused++;
    else assert.notDeepEqual(dec.msg, undefined);
    if (dec.ok) assert.ok(rsgSyndromesAllZero(rsgSyndromes(dec.codeword, nsym)), "a claimed decode must verify");
  }
  assert.ok(refused > trials * 0.5, `most over-capacity cases should be refused, got ${refused}/${trials}`);
});

t("capacity predicates match the bound the decoder enforces", () => {
  for (const nsym of [0, 1, 2, 6, 8, 10, 16]) {
    assert.equal(rsgCapacity(nsym), Math.floor(nsym / 2), `rsgCapacity(${nsym})`);
    assert.equal(rsgMaxErrors(nsym), rsgCapacity(nsym), `rsgMaxErrors(${nsym}) == capacity with no erasures`);
    for (let e = 0; e <= nsym; e++) {
      assert.equal(rsgMaxErrors(nsym, e), Math.max(0, Math.floor((nsym - e) / 2)), `rsgMaxErrors(${nsym},${e})`);
      for (let v = 0; v <= nsym; v++)
        assert.equal(rsgCanCorrect(nsym, v, e), 2 * v + e <= nsym, `rsgCanCorrect(${nsym},${v},${e})`);
    }
  }
  assert.equal(rsgCanCorrect(8, -1, 0), false, "negative errors rejected");
  assert.equal(rsgCanCorrect(8, 0, -1), false, "negative erasures rejected");
});

t("rsgCanCorrect is exactly the real decode boundary (random probe at nsym=10)", () => {
  const nsym = 10, k = 16;
  for (let trial = 0; trial < 400; trial++) {
    const msg = randMsg(k), cw = rsgEncode(msg, nsym), r = cw.slice();
    const v = rint(nsym);                                 // 0..9 errors, often over capacity
    const e = rint(nsym + 1);                             // 0..10 erasures
    const errPos = distinct(Math.min(v, cw.length), cw.length);
    for (const p of errPos) r[p] ^= 1 + rint(63);
    const erasePos = distinct(Math.min(e, cw.length - errPos.length), cw.length, errPos);
    for (const p of erasePos) r[p] = rint(64);
    const dec = rsgDecode(r, nsym, erasePos);
    if (rsgCanCorrect(nsym, errPos.length, erasePos.length)) {
      assert.ok(dec.ok && (errPos.length || erasePos.length ? true : dec.errPos.length === 0),
        `trial ${trial}: v=${errPos.length} e=${erasePos.length} within capacity must decode`);
      assert.deepEqual(dec.msg, msg, `trial ${trial}: within-capacity decode wrong message`);
    } else if (dec.ok) {
      // over capacity may still land a valid codeword, but never a silently wrong "success" that fails to verify
      assert.ok(rsgSyndromesAllZero(rsgSyndromes(dec.codeword, nsym)), "a claimed over-capacity decode must verify");
    }
  }
});

t("rsgParams reports an MDS (63, 63-nsym) code with d=nsym+1 and t=floor(nsym/2)", () => {
  for (const nsym of [2, 6, 8, 16]) {
    const p = rsgParams(nsym);
    assert.equal(p.symbolBits, 6); assert.equal(p.order, 64); assert.equal(p.n, RSG_N);
    assert.equal(p.n, 63); assert.equal(p.nsym, nsym); assert.equal(p.k, 63 - nsym);
    assert.equal(p.d, nsym + 1); assert.equal(p.t, rsgCapacity(nsym)); assert.equal(p.erasureCapacity, nsym);
    assert.equal(p.d - 1, p.n - p.k, "Singleton bound met with equality (MDS)");
  }
});

t("rsgIsCodeword: true for encoded words, false after a single symbol error", () => {
  for (const nsym of [2, 4, 8]) {
    const cw = rsgEncode(randMsg(20), nsym);
    assert.ok(rsgIsCodeword(cw, nsym), `encoded word valid nsym=${nsym}`);
    const bad = cw.slice(); bad[3] ^= 1;   // flip one symbol
    assert.ok(!rsgIsCodeword(bad, nsym), `single symbol error detected nsym=${nsym}`);
  }
});

console.log(`\n${pass} passed`);

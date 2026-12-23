// Binary Golay [23,12,7] perfect code, proven from the shipped source. Checks: the coset table is complete
// (perfect-code property — all 2^11 syndromes covered by weight-<=3 leaders), every message encode/decodes
// cleanly, and ANY pattern of 1, 2 or 3 flipped bits is corrected back to the exact message.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
const html = readFileSync(fileURLToPath(new URL("../index.html", import.meta.url)), "utf8");
const slice = (a, b) => { const i = html.indexOf(a), j = html.indexOf(b); if (i < 0 || j < 0) throw new Error("marker " + (i < 0 ? a : b)); return html.slice(i, j); };

const src = slice("/* ---------- binary Golay [23,12,7] perfect code", "/* ---------- SEND ui ---------- */")
  + "\nglobalThis.__GY = { golayEncode, golayDecode, golaySyndrome, golayWeight, GOLAY_COSET, GOLAY_N, golayParams, golayCanCorrect, golayExtCanDetect, golayIsCodeword };";
new Function(src)();
const { golayEncode, golayDecode, golaySyndrome, golayWeight, GOLAY_COSET, GOLAY_N, golayParams, golayCanCorrect, golayExtCanDetect, golayIsCodeword } = globalThis.__GY;

let pass = 0;
const t = (n, f) => { f(); console.log("  ok  " + n); pass++; };

t("the coset table is complete and all leaders have weight <= 3 (perfect code)", () => {
  assert.equal(GOLAY_COSET.length, 1 << 11, "one entry per 11-bit syndrome");
  for (let s = 0; s < GOLAY_COSET.length; s++) {
    assert.notEqual(GOLAY_COSET[s], -1, `syndrome ${s} has no coset leader — code would not be perfect`);
    assert.ok(golayWeight(GOLAY_COSET[s]) <= 3, `leader for syndrome ${s} exceeds weight 3`);
    assert.equal(golaySyndrome(GOLAY_COSET[s]), s, `leader for ${s} has the wrong syndrome`);
  }
});

t("every 12-bit message encodes to a syndrome-0 codeword and decodes back cleanly", () => {
  for (let m = 0; m < 4096; m++) {
    const cw = golayEncode(m);
    assert.equal(golaySyndrome(cw), 0, `codeword for ${m} is not valid`);
    const dec = golayDecode(cw);
    assert.equal(dec.msg, m, `clean decode changed message ${m}`);
    assert.equal(dec.errors, 0, `clean decode reported ${dec.errors} errors for ${m}`);
  }
});

t("corrects every single-bit error", () => {
  for (const m of [0, 1, 0xABC, 0xFFF, 0x555, 0xAAA]) {
    const cw = golayEncode(m);
    for (let bit = 0; bit < GOLAY_N; bit++) {
      const dec = golayDecode(cw ^ (1 << bit));
      assert.equal(dec.msg, m, `single-bit error at ${bit} not corrected for ${m}`);
      assert.equal(dec.errors, 1);
    }
  }
});

t("corrects a sampling of double- and triple-bit errors exactly", () => {
  const m = 0xC3A, cw = golayEncode(m);
  let doubles = 0, triples = 0;
  for (let a = 0; a < GOLAY_N; a++) for (let b = a + 1; b < GOLAY_N; b++) {
    const dec = golayDecode(cw ^ (1 << a) ^ (1 << b));
    assert.equal(dec.msg, m, `double error (${a},${b}) not corrected`);
    assert.equal(dec.errors, 2);
    doubles++;
    if (b === a + 1) {           // one representative triple per a, to keep this quick but broad
      const c = (b + 1) % GOLAY_N;
      if (c !== a && c !== b) {
        const d = golayDecode(cw ^ (1 << a) ^ (1 << b) ^ (1 << c));
        assert.equal(d.msg, m, `triple error (${a},${b},${c}) not corrected`);
        assert.equal(d.errors, 3);
        triples++;
      }
    }
  }
  assert.ok(doubles === (GOLAY_N * (GOLAY_N - 1)) / 2 && triples > 0, "coverage sanity");
});

t("golayParams reports [23,12,7] and extended [24,12,8]", () => {
  const p = golayParams();
  assert.equal(p.n, 23); assert.equal(p.k, 12); assert.equal(p.d, 7); assert.equal(p.t, 3);
  assert.equal(p.n, GOLAY_N, "n matches GOLAY_N");
  assert.deepEqual(p.extended, { n: 24, k: 12, d: 8, t: 3, detects: 4 });
});

t("capacity predicates: Golay corrects 3, extended detects 4", () => {
  assert.ok(golayCanCorrect(0) && golayCanCorrect(3) && !golayCanCorrect(4) && !golayCanCorrect(-1));
  assert.ok(golayExtCanDetect(4) && !golayExtCanDetect(5) && golayExtCanDetect(3));
});

t("golayIsCodeword: true for encoded words, false after a single flip", () => {
  for (let msg = 0; msg < 4096; msg += 37) {
    const cw = golayEncode(msg);
    assert.ok(golayIsCodeword(cw), `encoded msg ${msg} valid`);
    assert.ok(!golayIsCodeword(cw ^ 1), `single flip of msg ${msg} invalid`);
  }
});

console.log(`\n${pass} passed`);

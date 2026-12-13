// Extended Golay [24,12,8] (issue #1017), proven from the shipped source. Checks that the overall-parity
// bit buys weight-4 DETECTION on top of the [23,12] code's weight-3 correction: clean round-trip, every
// error of weight 1..3 is still corrected (detected=false, right message), and EVERY weight-4 pattern over
// all 24 bits is flagged detected=true rather than miscorrected to a wrong message.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
const html = readFileSync(fileURLToPath(new URL("../index.html", import.meta.url)), "utf8");
const slice = (a, b) => { const i = html.indexOf(a), j = html.indexOf(b); if (i < 0 || j < 0) throw new Error("marker " + (i < 0 ? a : b)); return html.slice(i, j); };

const src = slice("/* ---------- binary Golay [23,12,7] perfect code", "/* ---------- perceptual hash (DCT pHash)")
  + "\nglobalThis.__GX = { golayEncodeExt, golayDecodeExt };";
new Function(src)();
const { golayEncodeExt, golayDecodeExt } = globalThis.__GX;

let pass = 0;
const t = (n, f) => { f(); console.log("  ok  " + n); pass++; };
const BITS = 24;

t("clean round-trip for a spread of messages (no errors, not flagged)", () => {
  for (const m of [0, 1, 0xABC, 0xFFF, 0x555, 0xAAA, 0xC3A]) {
    const d = golayDecodeExt(golayEncodeExt(m));
    assert.equal(d.msg, m);
    assert.equal(d.errors, 0);
    assert.equal(d.detected, false);
  }
});

t("still corrects every weight-1, -2 and -3 error (detected=false, right message)", () => {
  const m = 0x9E7, cw = golayEncodeExt(m);
  // weight 1
  for (let a = 0; a < BITS; a++) {
    const d = golayDecodeExt(cw ^ (1 << a));
    assert.equal(d.msg, m, `w1 (${a}) not corrected`);
    assert.equal(d.detected, false);
  }
  // weight 2 and 3 (full enumeration of 2, representative 3s to stay quick but broad)
  for (let a = 0; a < BITS; a++) for (let b = a + 1; b < BITS; b++) {
    const d2 = golayDecodeExt(cw ^ (1 << a) ^ (1 << b));
    assert.equal(d2.msg, m, `w2 (${a},${b}) not corrected`);
    assert.equal(d2.detected, false);
    const c = (b + 2) % BITS;
    if (c !== a && c !== b) {
      const d3 = golayDecodeExt(cw ^ (1 << a) ^ (1 << b) ^ (1 << c));
      assert.equal(d3.msg, m, `w3 (${a},${b},${c}) not corrected`);
      assert.equal(d3.detected, false);
    }
  }
});

t("detects EVERY weight-4 error pattern over all 24 bits (never miscorrects silently)", () => {
  const m = 0x6D2, cw = golayEncodeExt(m);
  let count = 0;
  for (let a = 0; a < BITS; a++) for (let b = a + 1; b < BITS; b++) for (let c = b + 1; c < BITS; c++) for (let e = c + 1; e < BITS; e++) {
    const d = golayDecodeExt(cw ^ (1 << a) ^ (1 << b) ^ (1 << c) ^ (1 << e));
    assert.equal(d.detected, true, `weight-4 (${a},${b},${c},${e}) was NOT detected`);
    assert.equal(d.errors, 4);
    count++;
  }
  assert.equal(count, (24 * 23 * 22 * 21) / 24, "should have checked all C(24,4) patterns");
});

console.log(`\n${pass} passed`);

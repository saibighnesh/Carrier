// Rate-1/2, K=3 convolutional code (generators 7,5 octal) with a Viterbi decoder, proven from the shipped
// source. Checks the encoder's rate, clean round-trips, exact correction of isolated bit errors (with the
// surviving path metric equal to the number of flips), and exhaustive single-error correction over all short
// messages.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
const html = readFileSync(fileURLToPath(new URL("../index.html", import.meta.url)), "utf8");
const slice = (a, b) => { const i = html.indexOf(a), j = html.indexOf(b); if (i < 0 || j < 0) throw new Error("marker " + (i < 0 ? a : b)); return html.slice(i, j); };

const src = slice("/* ---------- convolutional code + Viterbi decoder", "/* ---------- SEND ui ---------- */")
  + "\nglobalThis.__CV = { convEncode, convDecode, convEncodedLength, CONV_K, CONV_RATE, convParams, convCapacity, convCanCorrect, convIsCodeword, CONV_FREE_DIST };";
new Function(src)();
const { convEncode, convDecode, convEncodedLength, CONV_K, CONV_RATE, convParams, convCapacity, convCanCorrect, convIsCodeword, CONV_FREE_DIST } = globalThis.__CV;

let pass = 0;
const t = (n, f) => { f(); console.log("  ok  " + n); pass++; };

let seed = 0x1234567 >>> 0;
const rnd = () => { seed ^= seed << 13; seed >>>= 0; seed ^= seed >> 17; seed ^= seed << 5; seed >>>= 0; return seed / 0x100000000; };
const randBits = n => Array.from({ length: n }, () => (rnd() < 0.5 ? 0 : 1));

t("encoder emits CONV_RATE bits per input + flush, and decode inverts it cleanly", () => {
  for (const n of [1, 8, 32, 100]) {
    const bits = randBits(n), coded = convEncode(bits);
    assert.equal(coded.length, convEncodedLength(n), `encoded length for n=${n}`);
    assert.equal(coded.length, (n + CONV_K - 1) * CONV_RATE);
    const dec = convDecode(coded, n);
    assert.deepEqual(dec.bits, bits, `clean round-trip for n=${n}`);
    assert.equal(dec.metric, 0, "no errors => zero path metric");
  }
});

t("corrects isolated single-bit errors; path metric counts the flips", () => {
  const n = 40;
  for (let trial = 0; trial < 200; trial++) {
    const bits = randBits(n), coded = convEncode(bits);
    const pos = Math.floor(rnd() * coded.length);
    const r = coded.slice(); r[pos] ^= 1;
    const dec = convDecode(r, n);
    assert.deepEqual(dec.bits, bits, `single error at ${pos} not corrected (trial ${trial})`);
    assert.equal(dec.metric, 1, "one flip => metric 1");
  }
});

t("corrects well-separated double-bit errors", () => {
  const n = 60;
  for (let trial = 0; trial < 200; trial++) {
    const bits = randBits(n), coded = convEncode(bits), r = coded.slice();
    const a = Math.floor(rnd() * (coded.length / 2));
    const b = coded.length / 2 + Math.floor(rnd() * (coded.length / 2));   // far apart => both correctable
    r[a] ^= 1; r[b | 0] ^= 1;
    const dec = convDecode(r, n);
    assert.deepEqual(dec.bits, bits, `separated double error (${a},${b | 0}) not corrected (trial ${trial})`);
    assert.equal(dec.metric, 2, "two flips => metric 2");
  }
});

t("exhaustive: every single coded-bit error is corrected for all 6-bit messages", () => {
  const n = 6;
  for (let m = 0; m < (1 << n); m++) {
    const bits = Array.from({ length: n }, (_, i) => (m >> i) & 1), coded = convEncode(bits);
    for (let pos = 0; pos < coded.length; pos++) {
      const r = coded.slice(); r[pos] ^= 1;
      const dec = convDecode(r, n);
      assert.deepEqual(dec.bits, bits, `msg ${m}, error at ${pos} not corrected`);
    }
  }
});

t("convParams reports the (7,5) K=3 rate-1/2 code with free distance 5", () => {
  const p = convParams();
  assert.equal(p.K, 3); assert.equal(p.rate, "1/2"); assert.equal(p.states, 4);
  assert.deepEqual(p.generatorsOctal, ["7", "5"]);
  assert.equal(p.freeDistance, CONV_FREE_DIST); assert.equal(CONV_FREE_DIST, 5);
  assert.equal(p.t, convCapacity()); assert.equal(convCapacity(), 2);
});

t("corrects EVERY error pattern of weight <= t (=2) over all 6-bit messages, backing dfree=5", () => {
  const nInfo = 6;
  const combos = (n, k) => { const r = []; const go = (s, c) => { if (c.length === k) { r.push(c.slice()); return; } for (let i = s; i < n; i++) { c.push(i); go(i + 1, c); c.pop(); } }; go(0, []); return r; };
  let checked = 0;
  for (let v = 0; v < (1 << nInfo); v++) {
    const msg = Array.from({ length: nInfo }, (_, i) => (v >> i) & 1), cw = convEncode(msg);
    for (let w = 0; w <= convCapacity(); w++) for (const pat of combos(cw.length, w)) {
      const r = cw.slice(); for (const p of pat) r[p] ^= 1;
      assert.deepEqual(convDecode(r, nInfo).bits, msg, `msg ${v} weight-${w} [${pat}]`);
      checked++;
    }
  }
  assert.ok(checked > 8000, `exhaustive weight<=2 count ${checked}`);
});

t("convCanCorrect matches convCapacity", () => {
  const cap = convCapacity();
  assert.ok(convCanCorrect(0) && convCanCorrect(cap) && !convCanCorrect(cap + 1) && !convCanCorrect(-1));
});

t("convIsCodeword: true for clean encoder output, false after a flip", () => {
  let seed = 0xC04F; const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  for (let trial = 0; trial < 20; trial++) {
    const info = Array.from({ length: 12 }, () => rnd() < 0.5 ? 0 : 1);
    const coded = convEncode(info);
    assert.ok(convIsCodeword(coded, 12), "clean encoder output is a codeword");
    const bad = coded.slice(); bad[trial % coded.length] ^= 1;
    assert.ok(!convIsCodeword(bad, 12), "a single flip is not a clean codeword");
  }
});

console.log(`\n${pass} passed`);

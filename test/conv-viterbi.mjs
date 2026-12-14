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
  + "\nglobalThis.__CV = { convEncode, convDecode, convEncodedLength, CONV_K, CONV_RATE };";
new Function(src)();
const { convEncode, convDecode, convEncodedLength, CONV_K, CONV_RATE } = globalThis.__CV;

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

console.log(`\n${pass} passed`);

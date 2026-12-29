// Fibonacci (Zeckendorf) coding: round-trips integer lists; codewords are self-delimiting and self-synchronizing.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
const html = readFileSync(fileURLToPath(new URL("../index.html", import.meta.url)), "utf8");
const slice = (a, b) => { const i = html.indexOf(a), j = html.indexOf(b); if (i < 0 || j < 0) throw new Error("marker " + (i < 0 ? a : b)); return html.slice(i, j); };
const src = slice("/* ---------- Fibonacci (Zeckendorf) coding", "/* ---------- SEND ui ---------- */")
  + "\nglobalThis.__F = { fibEncode, fibDecode, fibZeckendorf, fibParams };";
new Function(src)();
const { fibEncode, fibDecode, fibZeckendorf, fibParams } = globalThis.__F;

let pass = 0;
const t = (n, f) => { f(); console.log("  ok  " + n); pass++; };
const rng = (seed) => () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;

t("Zeckendorf representations never place two chosen Fibonaccis consecutively", () => {
  for (let n = 1; n <= 2000; n++) {
    const bits = fibZeckendorf(n);
    for (let i = 1; i < bits.length; i++) assert.ok(!(bits[i] && bits[i - 1]), `n=${n} has adjacent 1s`);
  }
});

t("round-trips every single integer 1..5000", () => {
  for (let n = 1; n <= 5000; n++) assert.deepEqual(fibDecode(fibEncode([n]), 1), [n], `n=${n}`);
});

t("round-trips random integer lists", () => {
  const rnd = rng(0xF1B0);
  for (let trial = 0; trial < 200; trial++) {
    const len = 1 + Math.floor(rnd() * 30);
    const nums = Array.from({ length: len }, () => 1 + Math.floor(rnd() * 1e6));
    assert.deepEqual(fibDecode(fibEncode(nums), nums.length), nums, `trial ${trial}`);
  }
});

t("self-synchronizing: decoding past a corrupted prefix still recovers the tail", () => {
  const nums = [7, 42, 1000, 3, 99, 250, 5];
  const packed = fibEncode(nums);
  const corrupt = Uint8Array.from(packed); corrupt[0] ^= 0b10100000;   // flip bits in the first codeword
  const decoded = fibDecode(corrupt, nums.length + 2);
  // the final original integers must still appear in order somewhere in the decode (resync after the damage)
  const tail = nums.slice(-3);
  const s = decoded.join(","), sub = tail.join(",");
  assert.ok(s.includes(sub), `tail ${sub} should survive in ${s}`);
});

t("params + a known value: 10 = 2 + 8 (Zeckendorf)", () => {
  // f = [1,2,3,5,8,13...]; 10 = 8 + 2 -> bits set at indices 1 and 4
  assert.deepEqual(fibZeckendorf(10), [0, 1, 0, 0, 1]);
  assert.deepEqual(fibParams(), { selfDelimiting: true, selfSynchronizing: true, minValue: 1 });
});

console.log(`\n${pass} passed`);

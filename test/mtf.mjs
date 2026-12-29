// Move-to-Front: reversible, length-preserving, and turns runs into zeros.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
const html = readFileSync(fileURLToPath(new URL("../index.html", import.meta.url)), "utf8");
const slice = (a, b) => { const i = html.indexOf(a), j = html.indexOf(b); if (i < 0 || j < 0) throw new Error("marker " + (i < 0 ? a : b)); return html.slice(i, j); };
const src = slice("/* ---------- Move-to-Front transform", "/* ---------- SEND ui ---------- */")
  + "\nglobalThis.__MTF = { mtfEncode, mtfDecode, mtfParams };";
new Function(src)();
const { mtfEncode, mtfDecode, mtfParams } = globalThis.__MTF;

let pass = 0;
const t = (n, f) => { f(); console.log("  ok  " + n); pass++; };
const eq = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
const rng = (seed) => () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;

t("round-trips random data of every length 0..256", () => {
  const rnd = rng(0x111F);
  for (let n = 0; n <= 256; n++) {
    const bytes = Uint8Array.from({ length: n }, () => Math.floor(rnd() * 256));
    assert.ok(eq(mtfDecode(mtfEncode(bytes)), bytes), `n=${n}`);
  }
});

t("a run of one byte becomes [idx, 0, 0, ...]", () => {
  const bytes = Uint8Array.from({ length: 10 }, () => 7);
  const enc = mtfEncode(bytes);
  assert.equal(enc[0], 7, "first occurrence is its list index");
  for (let i = 1; i < enc.length; i++) assert.equal(enc[i], 0, "each repeat is 0");
  assert.ok(eq(mtfDecode(enc), bytes));
});

t("length-preserving + params", () => {
  const bytes = new TextEncoder().encode("the quick brown fox");
  assert.equal(mtfEncode(bytes).length, bytes.length);
  assert.deepEqual(mtfParams(), { alphabet: 256, reversible: true, lengthPreserving: true });
});

console.log(`\n${pass} passed`);

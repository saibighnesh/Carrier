// Zero-width steganography, proven from the shipped source. Checks: bytes round-trip through the invisible
// stream, the visible cover text is unchanged by hiding (and recoverable by stripping), decoding ignores
// any visible characters interleaved with the symbols, and empty/edge inputs behave.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
const html = readFileSync(fileURLToPath(new URL("../index.html", import.meta.url)), "utf8");
const slice = (a, b) => { const i = html.indexOf(a), j = html.indexOf(b); if (i < 0 || j < 0) throw new Error("marker " + (i < 0 ? a : b)); return html.slice(i, j); };

const src = slice("/* ---------- zero-width steganography", "/* ---------- progressive preview container")
  + "\nglobalThis.__ZW = { zwEncode, zwDecode, zwHide, zwReveal, zwStrip, ZW_ALPHABET };";
new Function(src)();
const { zwEncode, zwDecode, zwHide, zwReveal, zwStrip, ZW_ALPHABET } = globalThis.__ZW;

let pass = 0;
const t = (n, f) => { f(); console.log("  ok  " + n); pass++; };
const eq = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
const bytesOf = (len, seed) => { const o = new Uint8Array(len); let s = seed >>> 0; for (let i = 0; i < len; i++) { s = (Math.imul(s, 1103515245) + 12345) >>> 0; o[i] = s & 0xff; } return o; };

t("bytes round-trip through encode/decode, across sizes and all byte values", () => {
  for (const len of [0, 1, 2, 255, 1000]) {
    const b = len === 255 ? Uint8Array.from({ length: 256 }, (_, i) => i) : bytesOf(len, len + 1);
    assert.ok(eq(zwDecode(zwEncode(b)), b), `mismatch at len=${b.length}`);
  }
});

t("the encoded stream is entirely invisible (only zero-width symbols)", () => {
  const s = zwEncode(bytesOf(64, 3));
  assert.equal(s.length, 64 * 4, "4 zero-width chars per byte");
  for (const ch of s) assert.ok(ZW_ALPHABET.includes(ch), "every char must be a zero-width symbol");
});

t("hiding leaves the visible cover text unchanged", () => {
  const cover = "Meet me at the usual spot at nine.";
  const hidden = zwHide(cover, bytesOf(20, 9));
  assert.equal(zwStrip(hidden), cover, "stripping the symbols must return the original cover exactly");
  assert.ok(eq(zwReveal(hidden), bytesOf(20, 9)), "the payload must survive hiding in cover text");
});

t("decoding ignores visible characters interleaved with the symbols", () => {
  const b = bytesOf(16, 5);
  // scatter the symbols through a sentence, character by character
  const stream = zwEncode(b);
  const words = "the quick brown fox jumps over the lazy dog".split("");
  let mixed = "", wi = 0;
  for (const sym of stream) { mixed += (words[wi % words.length] || "") + sym; wi++; }
  assert.ok(eq(zwReveal(mixed), b), "visible text between symbols must be ignored");
});

t("empty cover yields a pure zero-width string that still decodes", () => {
  const b = bytesOf(8, 2);
  const hidden = zwHide("", b);
  assert.equal(zwStrip(hidden), "", "no visible cover");
  assert.ok(eq(zwReveal(hidden), b));
});

console.log(`\n${pass} passed`);

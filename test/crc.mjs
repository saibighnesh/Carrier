// CRC-32 (IEEE 802.3): known vectors + the crc32Hex formatting helper.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
const html = readFileSync(fileURLToPath(new URL("../index.html", import.meta.url)), "utf8");
const slice = (a, b) => { const i = html.indexOf(a), j = html.indexOf(b); if (i < 0 || j < 0) throw new Error("marker " + (i < 0 ? a : b)); return html.slice(i, j); };
const src = "const BITS_PER_BYTE = 8; const HEX_RADIX = 16;\n"   // from the preamble fragment, needed by the CRC code
  + slice("/* ---------- CRC-32 (IEEE 802.3)", "/* ---------- Reed-Solomon erasure")
  + "\nglobalThis.__C = { crc32, crc32Hex };";
new Function(src)();
const { crc32, crc32Hex } = globalThis.__C;

let pass = 0;
const t = (n, f) => { f(); console.log("  ok  " + n); pass++; };
const enc = s => new TextEncoder().encode(s);

t("known CRC-32 vectors", () => {
  assert.equal(crc32(enc("")) >>> 0, 0x00000000);
  assert.equal(crc32(enc("123456789")) >>> 0, 0xCBF43926);   // the standard check value
  assert.equal(crc32(enc("The quick brown fox jumps over the lazy dog")) >>> 0, 0x414FA339);
});

t("crc32Hex is fixed 8-char lowercase hex matching crc32", () => {
  for (const s of ["", "123456789", "a", "hello world", "The quick brown fox jumps over the lazy dog"]) {
    const h = crc32Hex(enc(s));
    assert.equal(h.length, 8, `8 chars for ${JSON.stringify(s)}`);
    assert.ok(/^[0-9a-f]{8}$/.test(h), "lowercase hex");
    assert.equal(h, (crc32(enc(s)) >>> 0).toString(16).padStart(8, "0"), "matches crc32");
  }
  assert.equal(crc32Hex(enc("123456789")), "cbf43926");
  assert.equal(crc32Hex(enc("")), "00000000", "leading zeros preserved");
});

console.log(`\n${pass} passed`);

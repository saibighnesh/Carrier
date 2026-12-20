// Full pipeline for RS-BM chunk armor: pack -> chunkify(armor on) -> CORRUPT characters inside data parts
// -> reassemble (which error-corrects them) -> unpack, and the image comes back byte-for-byte. This is the
// capability erasure recovery never had: repairing a part that arrived mangled, not just a missing one.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
const html = readFileSync(fileURLToPath(new URL("../index.html", import.meta.url)), "utf8");
const slice = (a, b) => { const i = html.indexOf(a), j = html.indexOf(b); if (i < 0 || j < 0) throw new Error("marker " + (i < 0 ? a : b)); return html.slice(i, j); };
const src = [
  "const __st = new Map(); const lsGet = k => __st.has(k) ? __st.get(k) : null; const lsSet = (k,v) => __st.set(k,String(v)); const lsRemove = k => __st.delete(k);",
  "let msgLimit = 60000; let recoveryLevel = 'off'; let textCodec = 'b64';",
  "const SID_LEN = 6;", "const HEX_PER_BYTE = 2; const DECIMAL_RADIX = 10; const HEX_RADIX = 16;",
  "const chunkPrefixLen = total => 4 + SID_LEN + 3 + 2 * String(total).length;",
  "const maxChunkIndexFor = (total, recoveryOn) => recoveryOn ? total * 2 : total;",
  "const MAGIC = [0x50,0x58,0x54,0x31];",
  slice("/* ---------- byte <-> base64 ---------- */", "/* ---------- CRC-32"),
  slice("/* ---------- CRC-32", "/* ---------- Reed-Solomon"),
  slice("/* ---------- Reed-Solomon", "/* ---------- container (mime"),
  slice("/* ---------- classic Reed-Solomon (errors-and-erasures, GF(2^6))", "/* ---------- SEND ui ---------- */"),
  slice("/* ---------- container (mime", "/* ---------- compression ---------- */"),
  "globalThis.__e = { pack, unpack, chunkify, reassemble, setArmor, armorConfig, setLimit:v=>{msgLimit=v} };",
].join("\n");
new Function(src)();
const { pack, unpack, chunkify, reassemble, setArmor, armorConfig, setLimit } = globalThis.__e;

let pass = 0; const t = async (n, f) => { await f(); console.log("  ok  " + n); pass++; };
const img = Uint8Array.from({ length: 2600 }, (_, i) => (i * 37 + 11) & 0xff);
const idxOf = c => +c.match(/^PXT\/[0-9a-f]+\/(\d+)\//)[1];
const totalOf = c => +c.match(/^PXT\/[0-9a-f]+\/\d+\/(\d+)\//)[1];
const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
// flip the first `n` payload characters of a chunk to a DIFFERENT Base64 symbol (keeps the prefix intact)
const corrupt = (chunk, n) => {
  const m = chunk.match(/^(PXT\/[0-9a-f]+\/\d+\/\d+\/)(.*)$/s);
  const pre = m[1]; let data = m[2].split("");
  for (let i = 0; i < n && i < data.length; i++) { if (data[i] === "=") continue; const cur = B64.indexOf(data[i]); data[i] = B64[(cur + 1) % 64]; }
  return pre + data.join("");
};

await t("armor is emitted and corrects a single corrupted data part", async () => {
  setArmor(true); setLimit(500);
  const b64 = await pack(img, "image/webp", "");
  const cs = await chunkify(b64);
  const total = totalOf(cs.find(c => idxOf(c) <= 1000));
  assert.ok(cs.some(c => idxOf(c) >= 1000000), "armor parity parts present");
  assert.ok(total >= 2 && total <= 59, `single-block total ${total}`);
  // corrupt several characters inside data part #2
  const corrupted = cs.map(c => idxOf(c) === 2 ? corrupt(c, 8) : c);
  const r = reassemble(corrupted.join("\n\n"));
  assert.equal(r.have, total, "all data parts present (corruption is not loss)");
  assert.equal(r.missing.length, 0, "nothing reported missing");
  assert.ok(r.armorRepaired >= 1, `armor should repair the mangled part, got ${r.armorRepaired}`);
  const out = await unpack(r.s, "");
  assert.deepEqual(Uint8Array.from(out.img), img, "recovered image must match byte-for-byte");
});

await t("corrects TWO corrupted data parts (at capacity)", async () => {
  setArmor(true); setLimit(500);
  const b64 = await pack(img, "image/webp", "");
  const cs = await chunkify(b64);
  const total = totalOf(cs.find(c => idxOf(c) <= 1000));
  assert.ok(total >= 3, `need >=3 data parts, got ${total}`);
  const corrupted = cs.map(c => (idxOf(c) === 1 || idxOf(c) === 3) ? corrupt(c, 6) : c);
  const r = reassemble(corrupted.join("\n\n"));
  assert.equal(r.missing.length, 0, "nothing missing");
  assert.ok(r.armorRepaired >= 2, `expected 2 parts repaired, got ${r.armorRepaired}`);
  assert.deepEqual(Uint8Array.from((await unpack(r.s, "")).img), img, "image matches after 2 repairs");
});

await t("no corruption is a clean no-op; image reveals normally", async () => {
  setArmor(true); setLimit(500);
  const b64 = await pack(img, "image/webp", "");
  const cs = await chunkify(b64);
  const r = reassemble(cs.join("\n\n"));
  assert.equal(r.armorRepaired, 0, "nothing to repair");
  assert.equal(r.armorHave, 4, "all 4 armor parts arrived and are reported even when unused");
  assert.deepEqual(Uint8Array.from((await unpack(r.s, "")).img), img, "clean image reveals");
});

await t("backward-compatible: a receiver that ignores armor parts still reveals a clean send", async () => {
  setArmor(true); setLimit(500);
  const b64 = await pack(img, "image/webp", "");
  const cs = await chunkify(b64);
  const dataOnly = cs.filter(c => idxOf(c) <= 1000);   // pre-armor build keeps only indices in [1,total]
  const r = reassemble(dataOnly.join("\n\n"));
  assert.equal(r.missing.length, 0, "data-only parts reveal");
  assert.equal(r.armorHave, 0, "no armor parts seen when they were dropped");
  assert.deepEqual(Uint8Array.from((await unpack(r.s, "")).img), img, "image matches from data parts alone");
});

await t("armor off by default: no armor parts emitted", async () => {
  setArmor(false); setLimit(500);
  const cs = await chunkify(await pack(img, "image/webp", ""));
  assert.ok(!cs.some(c => idxOf(c) >= 1000000), "no armor parts when disabled");
  setArmor(false);
});

await t("armorConfig reports the live wiring and tracks the enabled flag", async () => {
  setArmor(false);
  let c = armorConfig();
  assert.deepEqual(c, { enabled: false, nsym: 4, capacity: 2, maxData: 59, parityBase: 1000000 }, "defaults");
  setArmor(true);
  assert.equal(armorConfig().enabled, true, "enabled tracks setArmor(true)");
  setArmor(false);
  assert.equal(armorConfig().enabled, false, "enabled tracks setArmor(false)");
});

console.log(`\n${pass} passed`);

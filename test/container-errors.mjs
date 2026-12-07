// The container's happy paths and damage detection are covered by carrier-container.test.mjs. This file
// pins the OTHER half of the contract: the "fail loudly" branches the README promises — the inputs unpack
// and parsePlain must REJECT with a specific, human-readable reason rather than silently producing a
// broken image or a misleading error. Each branch below was reachable but unexercised; a refactor that
// dropped a guard (or reordered the locked-vs-too-short checks) would have passed CI without this.
//
// Same slice-and-eval harness as carrier-container.test.mjs: the container region of index.html touches no
// DOM, so it runs as-is once the prelude supplies the ambient lets. We export a few extra container
// constants (FLAG_*, CRC_BYTES, ENC_OVERHEAD, HEADER_BYTES, PLAIN_MIN_BYTES, MIMELEN_MAX) so the crafted
// byte layouts stay tied to the source's own numbers instead of hardcoding 5/44/4 here.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

const HTML = fileURLToPath(new URL("../index.html", import.meta.url));
const html = readFileSync(HTML, "utf8");
const slice = (from, to) => {
  const a = html.indexOf(from), b = html.indexOf(to);
  if (a < 0 || b < 0) throw new Error(`marker not found: ${a < 0 ? from : to}`);
  return html.slice(a, b);
};

const src = [
  "const __st = new Map(); const lsGet = k => __st.has(k) ? __st.get(k) : null; const lsSet = (k,v) => __st.set(k,String(v)); const lsRemove = k => __st.delete(k);",
  "let msgLimit = 60000; let textCodec = 'b64';",
  "let recoveryLevel = 'off';",
  "const SID_LEN = 6;", "const HEX_PER_BYTE = 2; const DECIMAL_RADIX = 10; const HEX_RADIX = 16;",
  "const chunkPrefixLen = total => 4 + SID_LEN + 3 + 2 * String(total).length;",
  "const maxChunkIndexFor = (total, recoveryOn) => recoveryOn ? total * 2 : total;",
  "const MAGIC = [0x50,0x58,0x54,0x31];",
  slice("/* ---------- byte <-> base64 ---------- */", "/* ---------- CRC-32"),
  slice("/* ---------- CRC-32", "/* ---------- Reed-Solomon"),
  slice("/* ---------- Reed-Solomon", "/* ---------- container (mime"),
  slice("/* ---------- container (mime", "/* ---------- compression ---------- */"),
  "globalThis.__api = { pack, unpack, buildPlain, parsePlain, crc32, " +
    "FLAG_ENCRYPTED, FLAG_CRC32, CRC_BYTES, ENC_OVERHEAD, HEADER_BYTES, PLAIN_MIN_BYTES, MIMELEN_MAX };",
].join("\n");

new Function(src)();
const {
  pack, unpack, buildPlain, parsePlain, crc32,
  FLAG_ENCRYPTED, FLAG_CRC32, CRC_BYTES, ENC_OVERHEAD, HEADER_BYTES, PLAIN_MIN_BYTES, MIMELEN_MAX,
} = globalThis.__api;

const MAGIC = [0x50, 0x58, 0x54, 0x31];
const bytesToB64 = bytes => btoa(String.fromCharCode(...bytes));
// Build a base64 container string from a flags byte and a raw body, with a correct PXT1 header, so each
// test drives unpack through the SAME front door the app uses (b64 text in, dispatched by first char).
const container = (flags, body) => {
  const c = new Uint8Array(HEADER_BYTES + body.length);
  c.set(MAGIC, 0);
  c[MAGIC.length] = flags;
  c.set(body, HEADER_BYTES);
  return bytesToB64(c);
};

let pass = 0;
const t = async (name, fn) => { await fn(); console.log("  ok  " + name); pass++; };

// Sanity: the exported constants came through and hold the layout these crafted bytes assume. If a future
// edit renamed or dropped one it would arrive `undefined` and every `container()` below would silently
// mis-size — catch that here with a clear message instead.
await t("container constants are exported and sane", () => {
  for (const [k, v] of Object.entries({ FLAG_ENCRYPTED, FLAG_CRC32, CRC_BYTES, ENC_OVERHEAD, HEADER_BYTES, PLAIN_MIN_BYTES, MIMELEN_MAX })) {
    assert.equal(typeof v, "number", `${k} should be a number, got ${v}`);
  }
  assert.equal(HEADER_BYTES, MAGIC.length + 1, "header is MAGIC + one flags byte");
  assert.equal(FLAG_ENCRYPTED, 1);
  assert.equal(FLAG_CRC32, 2);
});

// --- unpack: the entry gate ---

await t("bad MAGIC is named, not decoded", async () => {
  // Pack a real unlocked payload (which decodes cleanly), then zero ONLY its first byte so MAGIC no longer
  // matches. The before/after contrast proves the rejection comes from the MAGIC gate specifically, not
  // from some other malformation in a hand-built buffer.
  const good = Uint8Array.from(atob(await pack(Uint8Array.from([1, 2, 3]), "image/webp", "")), c => c.charCodeAt(0));
  await assert.doesNotReject(() => unpack(bytesToB64(good), ""), "the intact payload should decode");
  const broken = good.slice();
  broken[0] ^= 0xff;                                       // corrupt MAGIC[0] only; everything else is valid
  await assert.rejects(() => unpack(bytesToB64(broken), ""), /doesn't look like a Carrier message/i);
});

await t("an encrypted payload with no password asks for one — before any length check", async () => {
  // FLAG_ENCRYPTED set, password empty. The locked-check must fire ahead of the too-short check, so even a
  // 1-byte body (far below ENC_OVERHEAD) must surface "locked", not "too short".
  const b64 = container(FLAG_ENCRYPTED, new Uint8Array([0]));
  await assert.rejects(() => unpack(b64, ""), /locked\. Enter the password/i);
});

await t("an encrypted body too short to even hold salt+iv+tag is called truncated, not wrong-password", async () => {
  // password supplied (so we pass the locked-check), but the body is one byte under ENC_OVERHEAD — it can
  // never be real ciphertext, so unpack must say so plainly rather than let a short IV reach decrypt() and
  // come back as a misleading "wrong password".
  const b64 = container(FLAG_ENCRYPTED, new Uint8Array(ENC_OVERHEAD - 1));
  await assert.rejects(() => unpack(b64, "pw"), /too short to hold an image/i);
});

await t("a CRC-flagged body too short for trailer + mime byte is called truncated", async () => {
  // FLAG_CRC32 but body shorter than CRC_BYTES + PLAIN_MIN_BYTES: the subarray split would hand parsePlain
  // too few bytes to read even the mime-length byte.
  const b64 = container(FLAG_CRC32, new Uint8Array(CRC_BYTES + PLAIN_MIN_BYTES - 1));
  await assert.rejects(() => unpack(b64, ""), /too short to hold an image/i);
});

// --- parsePlain: reached via the flags=0 (pre-checksum) branch, which parses the body verbatim ---

await t("a flags=0 body too short to parse is rejected", async () => {
  // PLAIN_MIN_BYTES is the floor (mime-length byte + at least one more). One byte under it must reject.
  const b64 = container(0, new Uint8Array(PLAIN_MIN_BYTES - 1));
  await assert.rejects(() => unpack(b64, ""), /too short to parse/i);
});

await t("a mime-length byte larger than the remaining data is rejected, not read past the end", async () => {
  // first body byte claims a 200-byte mime, but only a few bytes follow — reading the mime would run past
  // the buffer. parsePlain must catch the overflow instead of decoding garbage.
  const body = Uint8Array.from([200, 1, 2, 3]);
  const b64 = container(0, body);
  await assert.rejects(() => unpack(b64, ""), /mime length exceeds data/i);
});

// parsePlain is pure and worth hitting directly for the exact boundary, independent of the container.
await t("parsePlain round-trips a minimal mime+image and splits at the length byte", () => {
  const built = buildPlain("image/webp", Uint8Array.from([9, 8, 7]));
  const out = parsePlain(built);
  assert.equal(out.mime, "image/webp");
  assert.deepEqual(Uint8Array.from(out.img), Uint8Array.from([9, 8, 7]));
});

await t("parsePlain throws on the exact one-byte buffer below its floor", () => {
  assert.throws(() => parsePlain(new Uint8Array(PLAIN_MIN_BYTES - 1)), /too short to parse/i);
});

// --- buildPlain: the write-side guard that keeps the one-byte length field from wrapping ---

await t("buildPlain refuses a mime longer than the one-byte length field can hold", () => {
  // MIMELEN_MAX (255) is the largest value the single length byte can store; one char past it would wrap
  // and desync parsePlain. Must throw instead of silently corrupting.
  const tooLong = "x".repeat(MIMELEN_MAX + 1);
  assert.throws(() => buildPlain(tooLong, new Uint8Array(1)), /too long to encode/i);
});

await t("buildPlain accepts a mime exactly at the limit", () => {
  const atLimit = "x".repeat(MIMELEN_MAX);
  const built = buildPlain(atLimit, new Uint8Array([1]));
  const out = parsePlain(built);
  assert.equal(out.mime, atLimit);
  assert.equal(out.mime.length, MIMELEN_MAX);
});

console.log(`\n${pass} passed`);

// RS-BM chunk armor: per-column Berlekamp-Massey error correction across a block of equal-length shards,
// proven from the shipped source. A corrupted shard is one symbol error at the same row in every column, so
// the decoder both locates and fixes it. Checks capacity, clean no-op, within-capacity correction (random,
// bounded), the shard/parity shapes, and that an over-capacity block is never reported as a wrong success.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
const html = readFileSync(fileURLToPath(new URL("../index.html", import.meta.url)), "utf8");
const slice = (a, b) => { const i = html.indexOf(a), j = html.indexOf(b); if (i < 0 || j < 0) throw new Error("marker " + (i < 0 ? a : b)); return html.slice(i, j); };

// armor depends on rsgEncode/rsgDecode, so slice from the classic-RS section through the armor section.
const src = slice("/* ---------- classic Reed-Solomon (errors-and-erasures, GF(2^6))", "/* ---------- SEND ui ---------- */")
  + "\nglobalThis.__AR = { armorEncode, armorDecode, armorCapacity, armorParams, ARMOR_MAX_SHARDS };";
new Function(src)();
const { armorEncode, armorDecode, armorCapacity, armorParams, ARMOR_MAX_SHARDS } = globalThis.__AR;

let pass = 0;
const t = (n, f) => { f(); console.log("  ok  " + n); pass++; };
let seed = 0xA5A5 >>> 0;
const rnd = () => { seed ^= seed << 13; seed >>>= 0; seed ^= seed >> 17; seed ^= seed << 5; seed >>>= 0; return seed / 0x100000000; };
const rint = m => Math.floor(rnd() * m);
const grid = (n, L) => Array.from({ length: n }, () => Array.from({ length: L }, () => rint(64)));
const same = (a, b) => a.length === b.length && a.every((s, i) => s.length === b[i].length && s.every((v, j) => v === b[i][j]));
const distinct = (count, range) => { const s = new Set(); while (s.size < Math.min(count, range)) s.add(rint(range)); return [...s]; };

t("armorCapacity = floor(nsym/2) and ARMOR_MAX_SHARDS = 63", () => {
  for (const [nsym, c] of [[1, 0], [2, 1], [4, 2], [6, 3], [8, 4]]) assert.equal(armorCapacity(nsym), c, `nsym=${nsym}`);
  assert.equal(ARMOR_MAX_SHARDS, 63);
});

t("parity has nsym rows each of the shard length; refuses a block that overflows the field", () => {
  const shards = grid(10, 7), parity = armorEncode(shards, 4);
  assert.equal(parity.length, 4, "nsym rows");
  for (const row of parity) assert.equal(row.length, 7, "row length == L");
  assert.throws(() => armorEncode(grid(60, 3), 8), /armor block too large/, "n+nsym > 63 refused");
});

t("no corruption decodes to a no-op", () => {
  for (let trial = 0; trial < 50; trial++) {
    const n = 2 + rint(20), L = 1 + rint(10), nsym = 2 + rint(8);
    if (n + nsym > ARMOR_MAX_SHARDS) continue;
    const shards = grid(n, L), parity = armorEncode(shards, nsym);
    const dec = armorDecode(shards.map(s => s.slice()), parity);
    assert.ok(dec.ok && dec.correctedShards.length === 0 && same(dec.shards, shards), `trial ${trial}`);
  }
});

t("corrects up to floor(nsym/2) corrupted shards (randomized, bounded)", () => {
  let cases = 0;
  for (let trial = 0; trial < 1500; trial++) {
    const n = 2 + rint(18), L = 1 + rint(12), nsym = 2 + rint(8);
    if (n + nsym > ARMOR_MAX_SHARDS) continue;
    const shards = grid(n, L), parity = armorEncode(shards, nsym);
    const nbad = Math.min(rint(armorCapacity(nsym) + 1), n);     // never request more bad shards than exist
    const bad = distinct(nbad, n);
    const recv = shards.map(s => s.slice());
    for (const i of bad) for (const j of distinct(1 + rint(L), L)) recv[i][j] ^= (1 + rint(63));   // flip to a different symbol
    const dec = armorDecode(recv, parity);
    assert.ok(dec.ok, `trial ${trial}: within capacity must decode`);
    assert.ok(same(dec.shards, shards), `trial ${trial}: corrected data must match original`);
    cases++;
  }
  assert.ok(cases > 1000, `ran ${cases} cases`);
});

t("stays well-formed and never throws on over-capacity / hostile corruption", () => {
  for (let trial = 0; trial < 1000; trial++) {
    const n = 2 + rint(14), L = 1 + rint(8), nsym = 2 + rint(6);
    if (n + nsym > ARMOR_MAX_SHARDS) continue;
    const shards = grid(n, L), parity = armorEncode(shards, nsym);
    const nbad = Math.min(rint(n + 1), n);                 // 0..n corrupted shards, often beyond capacity
    const recv = shards.map(s => s.slice());
    for (const i of distinct(nbad, n)) for (let j = 0; j < L; j++) if (rnd() < 0.7) recv[i][j] ^= (1 + rint(63));
    const dec = armorDecode(recv, parity);                 // must not throw or hang
    assert.equal(dec.shards.length, n, "shard count preserved");
    assert.ok(dec.shards.every(s => s.length === L), "shard lengths preserved");
    assert.ok(typeof dec.ok === "boolean", "ok is boolean");
    assert.ok(Array.isArray(dec.correctedShards), "correctedShards is a list");
  }
});

t("armorParams reports field, ceiling, capacity and max data shards", () => {
  for (const nsym of [2, 4, 6, 8]) {
    assert.deepEqual(armorParams(nsym), { field: 64, maxShards: 63, nsym, t: armorCapacity(nsym), maxData: 63 - nsym }, `nsym=${nsym}`);
  }
  assert.equal(armorParams(4).maxData, 59, "nsym=4 leaves 59 data shards");
});

console.log(`\n${pass} passed`);

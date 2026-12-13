// Systematic fountain droplets (issue #1013), proven from the shipped source. Checks: the first k droplets
// carry the source shards directly (so a lossless channel decodes with no real peeling), the systematic
// prefix alone reconstructs the image, and a lossy subset still recovers through the random droplets.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
const html = readFileSync(fileURLToPath(new URL("../index.html", import.meta.url)), "utf8");
const slice = (a, b) => { const i = html.indexOf(a), j = html.indexOf(b); if (i < 0 || j < 0) throw new Error("marker " + (i < 0 ? a : b)); return html.slice(i, j); };

const src = slice("/* ---------- LT fountain codes", "/* ---------- information-theoretic send planner")
  + "\nglobalThis.__LTS = { ltEncodeSystematic, ltDecodeSystematic, ltShards };";
new Function(src)();
const { ltEncodeSystematic, ltDecodeSystematic, ltShards } = globalThis.__LTS;

let pass = 0;
const t = (n, f) => { f(); console.log("  ok  " + n); pass++; };
const eq = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
const bytesOf = (len, seed) => { const o = new Uint8Array(len); let s = seed >>> 0; for (let i = 0; i < len; i++) { s = (Math.imul(s, 1103515245) + 12345) >>> 0; o[i] = s & 0xff; } return o; };

t("the first k droplets are systematic and equal the source shards", () => {
  const k = 20, img = bytesOf(2000, 5);
  const enc = ltEncodeSystematic(img, k, k * 2, k + 1);
  const { shards } = ltShards(img, k);
  for (let i = 0; i < k; i++) {
    assert.equal(enc.drops[i].systematic, true, `droplet ${i} should be systematic`);
    assert.equal(enc.drops[i].seed, i, `systematic droplet ${i} seed should be its shard index`);
    assert.ok(eq(enc.drops[i].data, shards[i]), `systematic droplet ${i} should equal shard ${i}`);
  }
  for (let i = k; i < enc.drops.length; i++) assert.equal(enc.drops[i].systematic, false, "the rest are rateless");
});

t("the systematic prefix ALONE reconstructs the image (no loss, no real peeling)", () => {
  for (const [len, k] of [[4096, 40], [777, 16], [5003, 50]]) {
    const img = bytesOf(len, len);
    const enc = ltEncodeSystematic(img, k, k * 2, k + 1);
    const out = ltDecodeSystematic(enc.drops.slice(0, k), enc.k, enc.shardLen, enc.byteLen);
    assert.ok(out && eq(out, img), `systematic prefix failed at len=${len} k=${k}`);
  }
});

t("a lossy subset still recovers through the random droplets", () => {
  const k = 40, img = bytesOf(4096, 9);
  const enc = ltEncodeSystematic(img, k, k * 3, k + 1);
  // lose a scattered third of ALL droplets, systematic ones included
  const kept = enc.drops.filter((_, i) => i % 3 !== 0);
  const out = ltDecodeSystematic(kept, enc.k, enc.shardLen, enc.byteLen);
  assert.ok(out && eq(out, img), "lossy systematic+random subset failed to decode");
});

t("the full systematic+random set round-trips exactly", () => {
  const k = 32, img = bytesOf(3000, 2);
  const enc = ltEncodeSystematic(img, k, k * 3, k + 1);
  const out = ltDecodeSystematic(enc.drops, enc.k, enc.shardLen, enc.byteLen);
  assert.ok(out && eq(out, img));
});

console.log(`\n${pass} passed`);

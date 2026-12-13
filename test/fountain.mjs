// LT fountain codes, proven from the shipped source. Slices the fountain section out of index.html and
// evals it, then checks the three claims that matter: (1) droplets decode back to the exact original bytes,
// (2) recovery works from ANY sufficiently large SUBSET of droplets (the rateless erasure property — the
// whole point), and (3) too few droplets fail gracefully (null, not garbage). Everything is seeded, so the
// run is deterministic: it passes or fails the same way every time.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
const html = readFileSync(fileURLToPath(new URL("../index.html", import.meta.url)), "utf8");
const slice = (a, b) => { const i = html.indexOf(a), j = html.indexOf(b); if (i < 0 || j < 0) throw new Error("marker " + (i < 0 ? a : b)); return html.slice(i, j); };

const src = slice("/* ---------- LT fountain codes", "/* ---------- SEND ui ---------- */")
  + "\nglobalThis.__LT = { ltEncode, ltDecode, ltNeighbours, ltSolitonCdf, ltShards };";
new Function(src)();
const { ltEncode, ltDecode, ltNeighbours, ltSolitonCdf } = globalThis.__LT;

let pass = 0;
const t = (n, f) => { f(); console.log("  ok  " + n); pass++; };
const eq = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
// deterministic pseudo-random bytes
const bytesOf = (len, seed) => { const o = new Uint8Array(len); let s = seed >>> 0; for (let i = 0; i < len; i++) { s = (Math.imul(s, 1103515245) + 12345) >>> 0; o[i] = s & 0xff; } return o; };

t("round-trips the exact bytes from the full droplet set, across k and sizes", () => {
  for (const [len, k] of [[1000, 20], [4096, 40], [777, 16], [5003, 50]]) {
    const img = bytesOf(len, len + k);
    const enc = ltEncode(img, k, Math.ceil(k * 2.2), 1);
    const out = ltDecode(enc.drops, enc.k, enc.shardLen, enc.byteLen);
    assert.ok(out, `decode returned null at k=${k}`);
    assert.ok(eq(out, img), `mismatch at len=${len} k=${k}`);
  }
});

t("recovers from an INTERIOR-loss subset of droplets (rateless erasure property)", () => {
  // mint 3k droplets, then drop every third one — a scattered loss pattern, not a prefix or a tail.
  const k = 40, img = bytesOf(4096, 99);
  const enc = ltEncode(img, k, k * 3, 1);
  const kept = enc.drops.filter((_, i) => i % 3 !== 0);
  const out = ltDecode(kept, enc.k, enc.shardLen, enc.byteLen);
  assert.ok(out, "could not decode from the interior-loss subset");
  assert.ok(eq(out, img), "subset decode produced wrong bytes");
});

t("decodes when the FIRST droplets are lost, not just the last", () => {
  const k = 32, img = bytesOf(3000, 7);
  const enc = ltEncode(img, k, k * 3, 1);
  const kept = enc.drops.slice(enc.drops.length - Math.ceil(k * 1.8));   // the earliest droplets never arrived
  const out = ltDecode(kept, enc.k, enc.shardLen, enc.byteLen);
  assert.ok(out && eq(out, img), "tail-only subset failed to decode");
});

t("fails gracefully (null) when there are far too few droplets", () => {
  const k = 40, img = bytesOf(4096, 3);
  const enc = ltEncode(img, k, k * 3, 1);
  const out = ltDecode(enc.drops.slice(0, Math.floor(k * 0.4)), enc.k, enc.shardLen, enc.byteLen);
  assert.equal(out, null, "too-few droplets should decode to null, not garbage");
});

t("encoder and decoder derive identical neighbour sets from a seed", () => {
  const cdf = ltSolitonCdf(30);
  for (const seed of [1, 2, 7, 12345, 0xffffffff]) {
    assert.deepEqual(ltNeighbours(seed, 30, cdf), ltNeighbours(seed, 30, cdf), `seed ${seed} not reproducible`);
  }
});

console.log(`\n${pass} passed`);

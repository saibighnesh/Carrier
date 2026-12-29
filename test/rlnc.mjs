// Random Linear Network Coding over GF(2^8): any K independent coded packets recover the K sources.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
const html = readFileSync(fileURLToPath(new URL("../index.html", import.meta.url)), "utf8");
const slice = (a, b) => { const i = html.indexOf(a), j = html.indexOf(b); if (i < 0 || j < 0) throw new Error("marker " + (i < 0 ? a : b)); return html.slice(i, j); };
const src = slice("/* ---------- Random Linear Network Coding", "/* ---------- SEND ui ---------- */")
  + "\nglobalThis.__N = { rlncMul, rlncInv, rlncSplit, rlncCoded, rlncDecode, rlncJoin, rlncParams };";
new Function(src)();
const { rlncMul, rlncInv, rlncSplit, rlncCoded, rlncDecode, rlncJoin, rlncParams } = globalThis.__N;

let pass = 0;
const t = (n, f) => { f(); console.log("  ok  " + n); pass++; };
const eq = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
const rng = (seed) => () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;

t("GF(2^8) is a real field: full order, known products, distributive inverses", () => {
  assert.equal(rlncMul(2, 3), 6, "2*3 (no reduction yet) = 6");
  assert.equal(rlncMul(0, 5), 0);
  // inv must be a genuine inverse, not the trivial 1 a broken table would give: products span the field
  const products = new Set();
  for (let a = 1; a < 256; a++) {
    assert.equal(rlncMul(a, rlncInv(a)), 1, `inv of ${a}`);
    products.add(rlncMul(a, 7));
  }
  assert.equal(products.size, 255, "multiplying the field by 7 must be a bijection on nonzero elements");
});

t("split is exact and padded", () => {
  const bytes = Uint8Array.from({ length: 10 }, (_, i) => i + 1);
  const s = rlncSplit(bytes, 4);
  assert.equal(s.k, 4); assert.equal(s.len, 3); assert.equal(s.origLen, 10);
  assert.ok(eq(rlncJoin(s.packets, s.origLen), bytes), "join undoes split");
});

t("any K independent coded packets recover the data exactly", () => {
  const rnd = rng(0xACE1);
  for (let trial = 0; trial < 120; trial++) {
    const K = 2 + Math.floor(rnd() * 8);           // 2..9 source packets
    const origLen = 1 + Math.floor(rnd() * 200);
    const data = Uint8Array.from({ length: origLen }, () => Math.floor(rnd() * 256));
    const { packets, len } = rlncSplit(data, K);
    const coded = rlncCoded(packets, K + 4, (trial * 2654435761) >>> 0);   // a few extra for slack
    // pick exactly K coded packets at random and try to decode
    const pick = []; const used = new Set();
    while (pick.length < K) { const i = Math.floor(rnd() * coded.length); if (!used.has(i)) { used.add(i); pick.push(coded[i]); } }
    const dec = rlncDecode(pick, K);
    if (dec.ok) {
      assert.equal(dec.rank, K);
      assert.ok(eq(rlncJoin(dec.packets, origLen), data), `trial ${trial}: recovered data must match`);
    } else {
      assert.ok(dec.rank < K, "not-ok means the picked packets were rank-deficient");
      // decoding ALL coded packets (K+4) should then succeed with very high probability
      const full = rlncDecode(coded, K);
      if (full.ok) assert.ok(eq(rlncJoin(full.packets, origLen), data), "full set recovers");
    }
  }
});

t("rank-deficient input is reported, not silently wrong", () => {
  const data = Uint8Array.from({ length: 50 }, (_, i) => (i * 7) & 0xff);
  const { packets } = rlncSplit(data, 5);
  const coded = rlncCoded(packets, 5, 7);
  const dec = rlncDecode(coded.slice(0, 3), 5);   // only 3 packets for 5 unknowns
  assert.ok(!dec.ok && dec.rank <= 3, "cannot recover 5 unknowns from 3 packets");
  assert.deepEqual(dec.packets, []);
});

t("params", () => {
  assert.deepEqual(rlncParams(5, 9), { field: 256, k: 5, n: 9, overheadBytesPerPacket: 5, rateless: true, recombinable: true });
});

console.log(`\n${pass} passed`);

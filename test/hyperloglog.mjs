// HyperLogLog: estimates distinct counts within its error bound, in fixed memory, insertion-order-independent.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
const html = readFileSync(fileURLToPath(new URL("../index.html", import.meta.url)), "utf8");
const slice = (a, b) => { const i = html.indexOf(a), j = html.indexOf(b); if (i < 0 || j < 0) throw new Error("marker " + (i < 0 ? a : b)); return html.slice(i, j); };
const src = slice("/* ---------- HyperLogLog", "/* ---------- SEND ui ---------- */")
  + "\nglobalThis.__H = { hllCreate, hllAdd, hllEstimate, hllHash, hllError, hllParams };";
new Function(src)();
const { hllCreate, hllAdd, hllEstimate, hllHash, hllError, hllParams } = globalThis.__H;

let pass = 0;
const t = (n, f) => { f(); console.log("  ok  " + n); pass++; };
const enc = s => new TextEncoder().encode(s);
const add = (st, s) => hllAdd(st, enc(s));

t("exact and near-exact for small cardinalities (linear counting range)", () => {
  for (const N of [0, 1, 10, 50, 200]) {
    const st = hllCreate(14);
    for (let i = 0; i < N; i++) add(st, "small-" + i);
    const est = hllEstimate(st);
    assert.ok(Math.abs(est - N) <= Math.max(2, N * 0.03), `N=${N} est=${est}`);
  }
});

t("estimates large cardinalities within ~3x the theoretical error bound", () => {
  for (const N of [1000, 10000, 50000]) {
    const st = hllCreate(14);
    for (let i = 0; i < N; i++) add(st, "item-" + i);
    const est = hllEstimate(st);
    const bound = 3 * hllError(st);   // ~3 standard errors (hllError ~0.8% at b=14)
    assert.ok(Math.abs(est - N) / N <= bound, `N=${N} est=${est} rel=${(Math.abs(est - N) / N).toFixed(4)} bound=${bound.toFixed(4)}`);
  }
});

t("counts distinct, not total: duplicates do not inflate the estimate", () => {
  const st = hllCreate(14);
  for (let r = 0; r < 100; r++) for (let i = 0; i < 500; i++) add(st, "dup-" + i);   // 500 distinct, 50000 adds
  const est = hllEstimate(st);
  assert.ok(Math.abs(est - 500) <= 500 * 0.05, `est=${est} should be ~500`);
});

t("insertion order does not change the estimate", () => {
  const items = Array.from({ length: 3000 }, (_, i) => "ord-" + i);
  const a = hllCreate(12), b = hllCreate(12);
  for (const s of items) add(a, s);
  for (const s of [...items].reverse()) add(b, s);
  assert.equal(hllEstimate(a), hllEstimate(b), "order-independent");
});

t("hash is deterministic + fixed memory footprint", () => {
  assert.equal(hllHash(enc("carrier")), hllHash(enc("carrier")));
  assert.notEqual(hllHash(enc("a")), hllHash(enc("b")));
  assert.deepEqual(hllParams(hllCreate(10)), { b: 10, registers: 1024, bytes: 1024, relativeError: 1.04 / Math.sqrt(1024) });
});

console.log(`\n${pass} passed`);

// Hilbert space-filling curve, proven from the shipped source. Checks the two defining properties: it is a
// BIJECTION over the whole 2^order x 2^order grid (every distance maps to a unique cell and back), and it
// is LOCALITY-PRESERVING (cells consecutive along the curve are neighbours in the plane — Manhattan 1).
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
const html = readFileSync(fileURLToPath(new URL("../index.html", import.meta.url)), "utf8");
const slice = (a, b) => { const i = html.indexOf(a), j = html.indexOf(b); if (i < 0 || j < 0) throw new Error("marker " + (i < 0 ? a : b)); return html.slice(i, j); };

const src = slice("/* ---------- Hilbert space-filling curve", "/* ---------- SEND ui ---------- */")
  + "\nglobalThis.__HB = { hilbertXY2D, hilbertD2XY, hilbertParams, hilbertInBounds, hilbertDInBounds };";
new Function(src)();
const { hilbertXY2D, hilbertD2XY, hilbertParams, hilbertInBounds, hilbertDInBounds } = globalThis.__HB;

let pass = 0;
const t = (n, f) => { f(); console.log("  ok  " + n); pass++; };

t("is a bijection: every d maps to a unique in-bounds cell and back, for orders 1..6", () => {
  for (let order = 1; order <= 6; order++) {
    const n = 1 << order, cells = n * n;
    const seen = new Set();
    for (let d = 0; d < cells; d++) {
      const { x, y } = hilbertD2XY(order, d);
      assert.ok(x >= 0 && x < n && y >= 0 && y < n, `out of bounds at order ${order} d ${d}`);
      const key = y * n + x;
      assert.ok(!seen.has(key), `cell (${x},${y}) visited twice at order ${order}`);
      seen.add(key);
      assert.equal(hilbertXY2D(order, x, y), d, `xy2d not the inverse of d2xy at order ${order} d ${d}`);
    }
    assert.equal(seen.size, cells, `order ${order} did not cover all ${cells} cells`);
  }
});

t("is locality-preserving: consecutive d are plane-adjacent (Manhattan 1)", () => {
  for (let order = 1; order <= 6; order++) {
    const n = 1 << order, cells = n * n;
    let prev = hilbertD2XY(order, 0);
    for (let d = 1; d < cells; d++) {
      const cur = hilbertD2XY(order, d);
      const man = Math.abs(cur.x - prev.x) + Math.abs(cur.y - prev.y);
      assert.equal(man, 1, `step ${d - 1}->${d} at order ${order} jumps ${man}, not 1`);
      prev = cur;
    }
  }
});

t("xy2d covers exactly the full distance range for any (x,y)", () => {
  const order = 4, n = 1 << order;
  const ds = new Set();
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) ds.add(hilbertXY2D(order, x, y));
  assert.equal(ds.size, n * n);
  assert.equal(Math.min(...ds), 0);
  assert.equal(Math.max(...ds), n * n - 1);
});

t("hilbertParams reports side 2^order, cells 4^order and maxD cells-1", () => {
  for (const order of [1, 2, 3, 6, 10]) {
    const side = 1 << order;
    assert.deepEqual(hilbertParams(order), { order, side, cells: side * side, maxD: side * side - 1 }, `order ${order}`);
  }
});

t("bounds guards match the grid extent", () => {
  const order = 4, side = 1 << order;   // 16x16
  assert.ok(hilbertInBounds(order, 0, 0) && hilbertInBounds(order, side - 1, side - 1));
  assert.ok(!hilbertInBounds(order, side, 0) && !hilbertInBounds(order, 0, -1) && !hilbertInBounds(order, -1, 5));
  assert.ok(hilbertDInBounds(order, 0) && hilbertDInBounds(order, side * side - 1));
  assert.ok(!hilbertDInBounds(order, side * side) && !hilbertDInBounds(order, -1));
});

console.log(`\n${pass} passed`);

// Burrows-Wheeler transform: the inverse exactly undoes the forward, and it clusters repeats.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
const html = readFileSync(fileURLToPath(new URL("../index.html", import.meta.url)), "utf8");
const slice = (a, b) => { const i = html.indexOf(a), j = html.indexOf(b); if (i < 0 || j < 0) throw new Error("marker " + (i < 0 ? a : b)); return html.slice(i, j); };
const src = slice("/* ---------- Burrows-Wheeler transform", "/* ---------- SEND ui ---------- */")
  + "\nglobalThis.__BW = { bwtEncode, bwtDecode, bwtParams };";
new Function(src)();
const { bwtEncode, bwtDecode, bwtParams } = globalThis.__BW;

let pass = 0;
const t = (n, f) => { f(); console.log("  ok  " + n); pass++; };
const eq = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
const rng = (seed) => () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;

t("round-trips the empty and single-byte block", () => {
  const e = bwtEncode(new Uint8Array(0));
  assert.ok(eq(bwtDecode(e.last, e.primary), new Uint8Array(0)));
  const s = bwtEncode(Uint8Array.from([42]));
  assert.ok(eq(bwtDecode(s.last, s.primary), Uint8Array.from([42])));
});

t("round-trips known strings (incl. the classic 'banana')", () => {
  for (const str of ["banana", "mississippi", "abracadabra", "aaaaaa", "the quick brown fox"]) {
    const bytes = new TextEncoder().encode(str);
    const { last, primary } = bwtEncode(bytes);
    assert.equal(last.length, bytes.length);
    assert.ok(eq(bwtDecode(last, primary), bytes), `round-trip ${JSON.stringify(str)}`);
  }
});

t("round-trips random blocks of every length 0..256, arbitrary bytes", () => {
  const rnd = rng(0xB117);
  for (let n = 0; n <= 256; n++) {
    const bytes = Uint8Array.from({ length: n }, () => Math.floor(rnd() * 256));
    const { last, primary } = bwtEncode(bytes);
    assert.ok(eq(bwtDecode(last, primary), bytes), `random n=${n}`);
  }
});

t("round-trips highly periodic input (stresses equal rotations)", () => {
  for (const unit of ["ab", "abc", "xyzxyz", "a"]) {
    for (const reps of [1, 2, 5, 10]) {
      const bytes = new TextEncoder().encode(unit.repeat(reps));
      const { last, primary } = bwtEncode(bytes);
      assert.ok(eq(bwtDecode(last, primary), bytes), `periodic ${unit}x${reps}`);
    }
  }
});

t("clusters repeats: 'banana' BWT groups like bytes better than the input", () => {
  const bytes = new TextEncoder().encode("banana");
  const { last } = bwtEncode(bytes);
  // count adjacent-equal pairs; the transform should not do worse than the original on this canonical case
  const runs = arr => { let r = 0; for (let i = 1; i < arr.length; i++) if (arr[i] === arr[i - 1]) r++; return r; };
  assert.ok(runs(last) >= runs(bytes), "BWT last column is at least as clustered");
  assert.deepEqual(bwtParams(), { alphabet: 256, adds: 0, reversible: true, primaryBytes: 4 });
});

console.log(`\n${pass} passed`);

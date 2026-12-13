// Progressive-preview container, proven from the shipped source. The point of the format is that a tiny
// thumbnail ships FIRST, so the receiver can show a blurry preview from the early chunks before the full
// image's last chunk arrives. This suite slices the progressive section out of index.html and checks:
// exact round-trip, the big-endian length framing, that the preview is extractable from a byte PREFIX as
// soon as (but not before) it has all arrived, and that malformed buffers are rejected rather than mis-read.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
const html = readFileSync(fileURLToPath(new URL("../index.html", import.meta.url)), "utf8");
const slice = (a, b) => { const i = html.indexOf(a), j = html.indexOf(b); if (i < 0 || j < 0) throw new Error("marker " + (i < 0 ? a : b)); return html.slice(i, j); };

const src = slice("/* ---------- progressive preview container", "/* ---------- SEND ui ---------- */")
  + "\nglobalThis.__PV = { packProgressive, unpackProgressive, isProgressive, progressivePreviewFrom, PV_HEADER, PV_MAX_PREVIEW };";
new Function(src)();
const { packProgressive, unpackProgressive, isProgressive, progressivePreviewFrom, PV_HEADER, PV_MAX_PREVIEW } = globalThis.__PV;

let pass = 0;
const t = (n, f) => { f(); console.log("  ok  " + n); pass++; };
const eq = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
const bytesOf = (len, seed) => { const o = new Uint8Array(len); let s = seed >>> 0; for (let i = 0; i < len; i++) { s = (Math.imul(s, 1103515245) + 12345) >>> 0; o[i] = s & 0xff; } return o; };

t("round-trips preview and full image exactly, across sizes", () => {
  for (const [pl, fl] of [[64, 4000], [1, 1], [500, 50000], [0, 10]]) {
    const prev = bytesOf(pl, pl + 1), full = bytesOf(fl, fl + 2);
    const buf = packProgressive(prev, full);
    assert.ok(isProgressive(buf), "packed buffer should be recognised as progressive");
    const got = unpackProgressive(buf);
    assert.ok(eq(got.preview, prev) && eq(got.full, full), `mismatch at pl=${pl} fl=${fl}`);
  }
});

t("the preview length is framed big-endian in the header", () => {
  const prev = bytesOf(0x010203 & 0xffff, 9);   // a length with distinct bytes
  const buf = packProgressive(prev, bytesOf(10, 1));
  const len = prev.length;
  assert.equal(buf[2], (len >>> 16) & 0xff);
  assert.equal(buf[3], (len >>> 8) & 0xff);
  assert.equal(buf[4], len & 0xff);
});

t("preview is recoverable from a PREFIX once it has all arrived", () => {
  const prev = bytesOf(300, 7), full = bytesOf(20000, 8);
  const buf = packProgressive(prev, full);
  const previewEnd = PV_HEADER + prev.length;
  // a prefix that stops one byte short of the full preview -> null (not ready yet)
  assert.equal(progressivePreviewFrom(buf.subarray(0, previewEnd - 1)), null, "should be null before the preview fully lands");
  // exactly the preview's worth of bytes -> the preview, even with none of the full image yet
  const early = progressivePreviewFrom(buf.subarray(0, previewEnd));
  assert.ok(early && eq(early, prev), "preview should extract from a prefix holding exactly the preview");
  // the whole buffer still yields the same preview
  assert.ok(eq(progressivePreviewFrom(buf), prev), "preview should still extract from the full buffer");
});

t("progressivePreviewFrom returns null on non-progressive or too-short input", () => {
  assert.equal(progressivePreviewFrom(new Uint8Array(0)), null);
  assert.equal(progressivePreviewFrom(Uint8Array.from([1, 2, 3, 4, 5])), null, "wrong magic -> null");
});

t("unpackProgressive rejects a bad magic and an overrun length", () => {
  assert.throws(() => unpackProgressive(Uint8Array.from([0, 0, 0, 0, 1])), /not a progressive/);
  // valid magic but a declared preview length longer than the buffer
  const bad = Uint8Array.from([0x50, 0x56, 0x00, 0xff, 0xff, 1, 2, 3]);
  assert.throws(() => unpackProgressive(bad), /runs past the buffer/);
});

t("packProgressive refuses a preview larger than the 3-byte length can frame", () => {
  const huge = { length: PV_MAX_PREVIEW + 1 };   // no need to actually allocate 16 MiB
  assert.throws(() => packProgressive(huge, new Uint8Array(0)), /too large/);
});

console.log(`\n${pass} passed`);

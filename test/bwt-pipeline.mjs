// The payoff: BWT -> MTF -> rANS round-trips AND compresses structured data better than rANS alone.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
const html = readFileSync(fileURLToPath(new URL("../index.html", import.meta.url)), "utf8");
const slice = (a, b) => { const i = html.indexOf(a), j = html.indexOf(b); if (i < 0 || j < 0) throw new Error("marker " + (i < 0 ? a : b)); return html.slice(i, j); };
const src = slice("/* ---------- rANS entropy coder", "/* ---------- Reed-Muller")
  + slice("/* ---------- Burrows-Wheeler transform", "/* ---------- Move-to-Front transform")
  + slice("/* ---------- Move-to-Front transform", "/* ---------- SEND ui ---------- */")
  + "\nglobalThis.__P = { ransEncode, ransDecode, bwtEncode, bwtDecode, mtfEncode, mtfDecode };";
new Function(src)();
const { ransEncode, ransDecode, bwtEncode, bwtDecode, mtfEncode, mtfDecode } = globalThis.__P;

let pass = 0;
const t = (n, f) => { f(); console.log("  ok  " + n); pass++; };
const eq = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);

// full forward pipeline: BWT (prepend 4-byte primary) -> MTF -> rANS
const fwd = bytes => {
  const { last, primary } = bwtEncode(bytes);
  const withHdr = new Uint8Array(4 + last.length);
  withHdr[0] = primary >>> 24; withHdr[1] = (primary >>> 16) & 255; withHdr[2] = (primary >>> 8) & 255; withHdr[3] = primary & 255;
  withHdr.set(last, 4);
  return ransEncode(mtfEncode(withHdr));
};
const inv = stream => {
  const withHdr = mtfDecode(ransDecode(stream));
  const primary = (withHdr[0] << 24) | (withHdr[1] << 16) | (withHdr[2] << 8) | withHdr[3];
  return bwtDecode(withHdr.subarray(4), primary >>> 0);
};

t("the full pipeline round-trips", () => {
  for (const str of ["banana", "mississippi river", "", "x", "the the the the the quick brown fox fox fox"]) {
    const bytes = new TextEncoder().encode(str);
    assert.ok(eq(inv(fwd(bytes)), bytes), `round-trip ${JSON.stringify(str)}`);
  }
});

t("BWT+MTF+rANS beats rANS alone on structured, repetitive text", () => {
  const bytes = new TextEncoder().encode("the quick brown fox. ".repeat(60));
  const plain = ransEncode(bytes).length;
  const piped = fwd(bytes).length;
  assert.ok(eq(inv(fwd(bytes)), bytes), "still round-trips");
  assert.ok(piped < plain, `pipeline ${piped} should beat plain rANS ${plain}`);
});

console.log(`\n${pass} passed`);

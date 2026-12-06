// imageSubtypeLabel(m) turns an image MIME type into the uppercase subtype shown in the size stats
// ("image/jpeg" -> "JPEG"): strip the "image/" prefix, drop any "+suffix" or ";param", uppercase. Pure and
// dependency-free, used by refresh() (encoder format) and the dropped-file handler. Only a markup source
// guard pins it today; this exercises its BEHAVIOUR, including the falsy-input and suffix-stripping edges
// the two call sites rely on.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
const HTML = fileURLToPath(new URL("../index.html", import.meta.url));
const html = readFileSync(HTML, "utf8");
// match the whole one-line definition (greedy to the terminating ;) — the body contains a ; inside the
// /[+;]/ split regex, so a [^;] slice would truncate it mid-literal.
const defs = [...html.matchAll(/const imageSubtypeLabel\s*=\s*[A-Za-z0-9_$]+\s*=>[^\n]+;/g)];
assert.equal(defs.length, 1, "expected exactly one imageSubtypeLabel helper in index.html");
new Function(defs[0][0] + "\nglobalThis.__ISL = { imageSubtypeLabel };")();
const { imageSubtypeLabel } = globalThis.__ISL;
assert.equal(typeof imageSubtypeLabel, "function", "the extracted imageSubtypeLabel should be callable");

let pass = 0;
const t = (n, f) => { f(); console.log("  ok  " + n); pass++; };

t("the two encoder outputs map to their labels", () => {
  assert.equal(imageSubtypeLabel("image/webp"), "WEBP");
  assert.equal(imageSubtypeLabel("image/jpeg"), "JPEG");
});

t("other accepted raster types too", () => {
  assert.equal(imageSubtypeLabel("image/png"), "PNG");
  assert.equal(imageSubtypeLabel("image/gif"), "GIF");
  assert.equal(imageSubtypeLabel("image/avif"), "AVIF");
});

t("a falsy MIME yields an empty label — the reason the call sites need no ternary", () => {
  assert.equal(imageSubtypeLabel(""), "");
  assert.equal(imageSubtypeLabel(null), "");
  assert.equal(imageSubtypeLabel(undefined), "");
});

t("a structured-syntax suffix is dropped — \"image/svg+xml\" -> \"SVG\"", () => {
  assert.equal(imageSubtypeLabel("image/svg+xml"), "SVG");
});

t("a parameter is dropped — \"image/jpeg;charset=binary\" -> \"JPEG\"", () => {
  assert.equal(imageSubtypeLabel("image/jpeg;charset=binary"), "JPEG");
});

t("a bare \"image/\" with no subtype yields an empty label, not a crash", () => {
  // degenerate but not impossible input; the split path must survive it and produce "" like the falsy case
  assert.equal(imageSubtypeLabel("image/"), "");
});

t("only the lowercase \"image/\" prefix is stripped — the type is case-sensitive by spec", () => {
  // MIME types are lowercase in practice (file.type / Blob.type are normalized), so the /^image\// strip
  // is deliberately case-sensitive; document that an upshouted prefix is NOT stripped.
  assert.equal(imageSubtypeLabel("IMAGE/PNG"), "IMAGE/PNG");
});

console.log(`\n${pass} passed`);

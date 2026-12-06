// plural(n) is the English count-suffix helper behind every "N message(s)/part(s)" string in the UI and
// the saved-file header: "" for exactly one, "s" for anything else. Pure and dependency-free. Only the
// markup guard pins its SOURCE today; this exercises its BEHAVIOUR, so a change from `n !== 1` to `n > 1`
// (which differs at 0 and at negatives) is caught rather than silently shipping "0 part" / "-1 part".
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
const HTML = fileURLToPath(new URL("../index.html", import.meta.url));
const html = readFileSync(HTML, "utf8");
const defs = [...html.matchAll(/const plural\s*=\s*\([^)]*\)\s*=>[^;]+;|const plural\s*=\s*[A-Za-z0-9_$]+\s*=>[^;]+;/g)];
assert.equal(defs.length, 1, "expected exactly one plural helper definition in index.html");
const src = defs[0][0] + "\nglobalThis.__P = { plural };";
new Function(src)();
const { plural } = globalThis.__P;
assert.equal(typeof plural, "function", "the extracted plural should be a callable function");

let pass = 0;
const t = (n, f) => { f(); console.log("  ok  " + n); pass++; };

t("exactly one is singular — no suffix", () => {
  assert.equal(plural(1), "");
});

t("zero is plural — English says \"0 messages\", not \"0 message\"", () => {
  assert.equal(plural(0), "s");
});

t("two and more are plural", () => {
  assert.equal(plural(2), "s");
  assert.equal(plural(3), "s");
  assert.equal(plural(100), "s");
});

t("a negative count is plural too (never reached in practice, but defined behaviour)", () => {
  assert.equal(plural(-1), "s");
});

t("ONLY one is singular — this is the property that distinguishes n!==1 from n>1", () => {
  // if the helper were ever rewritten as `n > 1 ? \"s\" : \"\"`, zero would wrongly become singular; assert
  // the exact boundary so that regression can't pass.
  assert.equal(plural(0), "s");
  assert.equal(plural(1), "");
  assert.equal(plural(2), "s");
});

console.log(`\n${pass} passed`);

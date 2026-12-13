// Guards the ALLOWED_IMG reveal allowlist (issue #1009). On reveal, the payload's MIME is
// attacker-controlled: it comes straight from the decoded message. index.html only builds a blob for a
// type in ALLOWED_IMG, so a payload claiming text/html or image/svg+xml is rejected instead of opened in
// a tab, where it would run script in the page's origin. This is a core XSS defense and nothing else
// asserts it. This suite reads index.html as text (no DOM): a widened set or a dropped check fails here.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
const html = readFileSync(fileURLToPath(new URL("../index.html", import.meta.url)), "utf8");

let pass = 0;
const t = (n, f) => { f(); console.log("  ok  " + n); pass++; };

// Pull the ALLOWED_IMG set literal out of the source and parse its quoted members.
const members = (() => {
  const m = /const ALLOWED_IMG\s*=\s*new Set\(\[([^\]]*)\]\)/.exec(html);
  assert.ok(m, "expected `const ALLOWED_IMG = new Set([...])` in index.html");
  return [...m[1].matchAll(/"([^"]+)"/g)].map(x => x[1]);
})();

t("ALLOWED_IMG is non-empty and every member is an image/* type", () => {
  assert.ok(members.length > 0, "ALLOWED_IMG should list at least one type");
  for (const type of members) {
    assert.match(type, /^image\//, `every allowed type must be image/*, got "${type}"`);
  }
});

t("ALLOWED_IMG excludes the script-capable types (XSS)", () => {
  for (const banned of ["text/html", "image/svg+xml", "application/xhtml+xml", "image/svg"]) {
    assert.ok(!members.includes(banned), `${banned} must never be allowed — it can execute script`);
  }
  // belt-and-braces: no member mentions svg at all, regardless of exact spelling
  for (const type of members) {
    assert.doesNotMatch(type, /svg|html|xml/i, `"${type}" looks document-like — the allowlist must stay raster-only`);
  }
});

t("ALLOWED_IMG is exactly the known raster set", () => {
  const expected = new Set(["image/webp", "image/jpeg", "image/png", "image/gif", "image/avif"]);
  assert.deepEqual(new Set(members), expected,
    "if this set changed on purpose, update this test — but confirm the new type can't execute script");
});

t("the reveal path rejects a claimed type that isn't in ALLOWED_IMG", () => {
  assert.match(html, /if\(!ALLOWED_IMG\.has\(claimed\)\)\s*throw/,
    "reveal must throw before building a blob when the claimed MIME is not allowlisted");
});

t("the blob is built from the validated type, not an unchecked one", () => {
  // resolvedMime is derived from `claimed`, which the line above has already gated through ALLOWED_IMG.
  assert.match(html, /const resolvedMime\s*=\s*claimed;/, "the blob's mime must come from the validated `claimed`");
  assert.match(html, /new Blob\(\[img\],\s*\{type:\s*resolvedMime\}\)/, "reveal blob should use resolvedMime");
});

console.log(`\n${pass} passed`);

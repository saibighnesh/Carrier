// Guards the build itself — build.mjs assembles the shipped index.html from src/app/*.js, so a bug there
// (wrong concat order, a mishandled marker) would silently corrupt the artifact every other suite trusts.
// This suite asserts the build's invariants directly against the source files, then runs the real
// `build.mjs --check` end-to-end.
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";

const root = fileURLToPath(new URL("..", import.meta.url)) + "/";
const MARK = "__CARRIER_APP_JS__";
const template = readFileSync(root + "src/index.template.html", "utf8");
const appDir = root + "src/app/";
const fragments = readdirSync(appDir).filter(f => f.endsWith(".js"));
const committed = readFileSync(root + "index.html", "utf8");

let pass = 0;
const t = (n, f) => { f(); console.log("  ok  " + n); pass++; };

t("template contains exactly one app-js marker", () => {
  assert.equal(template.split(MARK).length - 1, 1, `expected one ${MARK} in the template`);
});

t("no fragment contains the marker (guards against double substitution)", () => {
  for (const f of fragments) assert.ok(!readFileSync(appDir + f, "utf8").includes(MARK), `${f} must not contain ${MARK}`);
});

t("every fragment is named <digits><optional-letters>-<slug>.js (sortable, prefixed)", () => {
  assert.ok(fragments.length >= 20, `expected the split source, found ${fragments.length} fragments`);
  for (const f of fragments) assert.match(f, /^\d+[a-z]*-[a-z0-9-]+\.js$/, `fragment name ${f} is not a sortable prefixed slug`);
});

t("filename sort order is deterministic and byte-for-byte reproduces the committed index.html", () => {
  // Replicate build.mjs in memory: concatenate fragments in filename-sorted order, inline into the template.
  const sorted = fragments.slice().sort();
  const appJs = sorted.map(f => readFileSync(appDir + f, "utf8")).join("");
  const assembled = template.replace(MARK, () => appJs);
  assert.equal(assembled, committed, "assembled output differs from the committed index.html — run `npm run build`");
});

t("concatenation order follows the numeric prefix (preamble first, UI/theme last)", () => {
  const sorted = fragments.slice().sort();
  assert.equal(sorted[0], "00-preamble.js", "the preamble must sort first");
  // prefixes, compared numerically on their leading digits, must be non-decreasing across the sorted list
  const num = f => parseInt(f, 10);
  for (let i = 1; i < sorted.length; i++) assert.ok(num(sorted[i]) >= num(sorted[i - 1]), `order breaks at ${sorted[i]}`);
});

t("`node build.mjs --check` passes against the committed tree", () => {
  // exits 0 only when index.html is in sync with src/ — the same guard CI runs.
  execFileSync(process.execPath, [root + "build.mjs", "--check"], { cwd: root, encoding: "utf8" });
});

console.log(`\n${pass} passed`);

// Carrier build — assembles the shipped single-file app from src/ into index.html.
//
// A zero-dependency assembler, deliberately. The app's JavaScript lives as ordered fragment files under
// src/app/ (one per /* ---------- section ---------- */ of the original monolith); build.mjs concatenates
// them IN FILENAME ORDER, inlines the result into src/index.template.html at the __CARRIER_APP_JS__
// marker, and writes index.html verbatim — no bundling, no transform, no minify. Concatenation (not an ES
// module bundler) is the right fit: Carrier's code is one shared top-level scope whose functions call each
// other freely, so splitting into fragments gives navigable source while the built output stays byte-for-
// byte what it was — the eval-based test suites that slice index.html by section markers keep passing, and
// there are no runtime dependencies. The fragment files are plain numbered slices; keep their 00..NN order.
//
// Usage:
//   node build.mjs          assemble and write index.html
//   node build.mjs --check  assemble in memory and fail if it differs from the committed index.html
//     (CI/guard: proves index.html was not hand-edited out of step with src/)
import { readFileSync, writeFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL(".", import.meta.url));
const MARK = "__CARRIER_APP_JS__";

const template = readFileSync(root + "src/index.template.html", "utf8");

// Concatenate src/app/*.js in filename order (zero-padded numeric prefixes = section order).
const appDir = root + "src/app/";
const fragments = readdirSync(appDir).filter(f => f.endsWith(".js")).sort();
if (!fragments.length) throw new Error("no fragment files in src/app/");
const appJs = fragments.map(f => readFileSync(appDir + f, "utf8")).join("");

const marks = template.split(MARK).length - 1;
if (marks !== 1) throw new Error(`template must contain exactly one ${MARK}, found ${marks}`);

// String replace, not RegExp: appJs may contain $ sequences that a replacement string would mangle.
const out = template.replace(MARK, () => appJs);

const target = root + "index.html";
if (process.argv.includes("--check")) {
  const current = readFileSync(target, "utf8");
  if (current !== out) {
    console.error("index.html is out of sync with src/. Run `npm run build` and commit the result.");
    process.exit(1);
  }
  console.log("index.html is in sync with src/.");
} else {
  writeFileSync(target, out);
  console.log(`built index.html (${Buffer.byteLength(out)} bytes)`);
}

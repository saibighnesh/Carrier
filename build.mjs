// Carrier build — assembles the shipped single-file app from src/ into index.html.
//
// Phase 1 of the build pipeline: a zero-dependency assembler, deliberately. It inlines src/app.js into
// src/index.template.html at the __CARRIER_APP_JS__ marker and writes index.html verbatim — no bundling,
// no transform, no minify yet — so the committed artifact stays byte-for-byte what it was before the
// split, and the eval-based test suites (which slice index.html by section markers) keep passing. Later
// phases introduce esbuild to bundle real ES modules and minify; the shipped artifact stays one
// self-contained, offline, file://-runnable index.html with zero RUNTIME dependencies.
//
// Usage:
//   node build.mjs          assemble and write index.html
//   node build.mjs --check  assemble in memory and fail if it differs from the committed index.html
//     (CI/guard: proves index.html was not hand-edited out of step with src/)
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL(".", import.meta.url));
const MARK = "__CARRIER_APP_JS__";

const template = readFileSync(root + "src/index.template.html", "utf8");
const appJs = readFileSync(root + "src/app.js", "utf8");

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

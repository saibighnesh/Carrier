// fileStem(name) builds the stem of a saved .txt's file name from the source image's name. It must keep
// names in any script, combining marks included (the ASCII-only \w it replaced turned "写真.png" into "_"), stay safe for every file
// system, honour the FILENAME_STEM_MAX cap without splitting a character, and fall back to FALLBACK_STEM.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

const html = readFileSync(fileURLToPath(new URL("../index.html", import.meta.url)), "utf8");
const consts = /const FILENAME_STEM_MAX\s*=\s*\d+,\s*FALLBACK_STEM\s*=\s*"[^"]*";/.exec(html);
assert.ok(consts, "expected FILENAME_STEM_MAX / FALLBACK_STEM in index.html");
const start = html.indexOf("const STEM_UNSAFE_RE");
assert.ok(start > 0 && html.indexOf("const fileStem = name =>") > start, "expected STEM_UNSAFE_RE then fileStem in index.html");
const body = html.slice(start, html.indexOf("\n};", start) + 3);
new Function(consts[0] + "\n" + body + "\nglobalThis.__FS = { fileStem, FILENAME_STEM_MAX, FALLBACK_STEM };")();
const { fileStem, FILENAME_STEM_MAX, FALLBACK_STEM } = globalThis.__FS;

let pass = 0;
const t = (n, f) => { f(); console.log("  ok  " + n); pass++; };

t("plain ASCII names keep their stem, extension dropped", () => {
  assert.equal(fileStem("holiday.png"), "holiday");
  assert.equal(fileStem("img_2024-01.v2.jpg"), "img_2024-01.v2");
});

t("names in other scripts survive instead of collapsing to _", () => {
  assert.equal(fileStem("写真.png"), "写真");
  assert.equal(fileStem("Фото отпуск.jpg"), "Фото_отпуск");
  assert.equal(fileStem("café menu.png"), "café_menu");
});

t("combining marks stay attached to their letters", () => {
  assert.equal(fileStem("हिन्दी.png"), "हिन्दी");            // Devanagari vowel signs and virama are \p{M}
  assert.equal(fileStem("cafe\u0301.png"), "cafe\u0301");   // decomposed é, as macOS file names store it
});

t("no \\p{…} regex LITERAL anywhere: an old engine rejects it at parse time and loses the whole script", () => {
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]).join("\n");
  assert.doesNotMatch(scripts, /\/[^/\n]*\\p\{[^/\n]*\/[a-z]*u/, "build property-escape patterns with new RegExp inside a try");
});

t("file-system-unsafe characters become a single _", () => {
  assert.equal(fileStem('a/b\\c:d*e?f"g<h>i|j.png'), "a_b_c_d_e_f_g_h_i_j");
  assert.equal(fileStem("two   spaces.png"), "two_spaces");
});

t("no leading dot or edge underscores (no hidden or ragged names)", () => {
  assert.equal(fileStem(".hidden.png"), "hidden");
  assert.equal(fileStem("  padded  .png"), "padded");
});

t("empty, missing, or all-symbol names fall back", () => {
  for (const n of [undefined, null, "", ".png", "???.png", "🙂🙂.png"]) assert.equal(fileStem(n), FALLBACK_STEM, String(n));
});

t("the cap counts characters and never splits one, nor ends on _", () => {
  const long = "写".repeat(FILENAME_STEM_MAX + 10) + ".png";
  assert.equal(Array.from(fileStem(long)).length, FILENAME_STEM_MAX);
  const edge = "a".repeat(FILENAME_STEM_MAX - 1) + " tail.png";   // the cap would land on the "_"
  assert.equal(fileStem(edge), "a".repeat(FILENAME_STEM_MAX - 1));
});

console.log(`\n${pass} passed`);

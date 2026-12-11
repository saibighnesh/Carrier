// loadTextFile's gate on what counts as a text file. A real Carrier .txt can arrive with File.type
// "application/octet-stream" (some Android pickers, attachment downloads, Windows type associations), so
// the check must accept a text/* type OR a .txt name — and still reject things that are clearly neither.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

const html = readFileSync(fileURLToPath(new URL("../index.html", import.meta.url)), "utf8");
const m = /const looksText = ([^;]+);/.exec(html);
assert.ok(m, "expected a looksText expression in loadTextFile");
const looksText = new Function("file", `return ${m[1]};`);

let pass = 0;
const t = (n, f) => { f(); console.log("  ok  " + n); pass++; };

t("a .txt reported with a non-text type is accepted", () => {
  assert.equal(looksText({ name: "backup.txt", type: "application/octet-stream" }), true);
  assert.equal(looksText({ name: "BACKUP.TXT", type: "application/x-download" }), true);
});

t("a text/* type is accepted whatever the name", () => {
  assert.equal(looksText({ name: "notes", type: "text/plain" }), true);
  assert.equal(looksText({ name: "", type: "text/plain" }), true);
});

t("a .txt with no type is accepted", () => {
  assert.equal(looksText({ name: "carrier-3msg.txt", type: "" }), true);
});

t("neither a text type nor a .txt name is rejected", () => {
  assert.equal(looksText({ name: "photo.png", type: "image/png" }), false);
  assert.equal(looksText({ name: "data.bin", type: "application/octet-stream" }), false);
  assert.equal(looksText({ name: "", type: "" }), false);
  assert.equal(looksText({ name: "notes.txt.exe", type: "" }), false);
});

console.log(`\n${pass} passed`);

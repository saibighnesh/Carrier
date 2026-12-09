// The Send drop zone's drag highlight (.over). Needs a DOM to run, so the wiring is pinned off the source:
// a dragleave whose relatedTarget is still inside the zone (the pointer moved onto its own <strong>/<kbd>/
// <small> text) must not clear the highlight, or it flickers off until the next dragover re-adds it.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

const html = readFileSync(fileURLToPath(new URL("../index.html", import.meta.url)), "utf8");

let pass = 0;
const t = (n, f) => { f(); console.log("  ok  " + n); pass++; };

t("dragleave into one of the zone's own children keeps the highlight", () => {
  assert.match(html,
    /if\(ev === "dragleave" && e\.relatedTarget && drop\.contains\(e\.relatedTarget\)\) return;\s*drop\.classList\.remove\("over"\);/,
    "a dragleave whose relatedTarget is inside #drop should return before removing .over");
});

t("the drop zone still has text children (the case the guard exists for)", () => {
  const zone = html.match(/<div class="drop" id="drop"[^>]*>([\s\S]*?)<\/div>/);
  assert.ok(zone, "expected the #drop element");
  assert.match(zone[1], /<strong>/, "#drop should contain a <strong> child");
});

console.log(`\n${pass} passed`);

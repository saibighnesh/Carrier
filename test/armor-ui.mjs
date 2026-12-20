// Static wiring guard: the receive UI must surface a corrupted-part repair (r.armorRepaired) to the user,
// the same way it already surfaces a rebuilt-from-parity repair (r.repaired). This checks the wiring exists
// in the shipped source without standing up a DOM — updateProgress is monolithic and DOM-bound, so the
// behavioural proof lives in test/armor-e2e.mjs (which asserts armorRepaired is actually produced), and
// this keeps the status-line message from silently disappearing.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
const html = readFileSync(fileURLToPath(new URL("../index.html", import.meta.url)), "utf8");
const slice = (a, b) => { const i = html.indexOf(a), j = html.indexOf(b); if (i < 0 || j < 0) throw new Error("marker " + (i < 0 ? a : b)); return html.slice(i, j); };

const recvUi = slice("/* ---------- RECEIVE ui ---------- */", "/* ---------- received-image perceptual fingerprint");

let pass = 0;
const t = (n, f) => { f(); console.log("  ok  " + n); pass++; };

t("receive UI reads r.armorRepaired", () => {
  assert.ok(/r\.armorRepaired/.test(recvUi), "updateProgress must branch on r.armorRepaired");
});

t("it tells the user corrupted parts were fixed", () => {
  assert.ok(/corrupted part/i.test(recvUi) && /error correction/i.test(recvUi),
    "a corrupted-part repair must produce a visible message");
});

t("it reports armor parts that arrived unused (r.armorHave)", () => {
  assert.ok(/r\.armorHave/.test(recvUi), "updateProgress must branch on r.armorHave");
  assert.ok(/no corruption to fix/i.test(recvUi), "an unused-armor send must get a visible note");
});

t("the message is styled as success, like the rebuilt-parts message", () => {
  // both the erasure-repair and the armor-repair notes use the --ok (success) colour
  const okUses = (recvUi.match(/var\(--ok\)/g) || []).length;
  assert.ok(okUses >= 2, `expected the armor note to also use var(--ok), found ${okUses} uses`);
});

console.log(`\n${pass} passed`);

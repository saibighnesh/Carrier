// Guards that the Ctrl/Cmd+Enter keyboard shortcuts ignore OS key auto-repeat (issues #1001/#1003 for
// the reveal side, #1008 for the send side). Holding the combo should perform the action ONCE, not on
// every repeated keydown — otherwise Send races through Copy-next / spams the clipboard, and Receive
// re-fires doReveal() while a reveal is already running. This suite reads index.html as text (no DOM)
// and asserts the guard is present on BOTH sides so neither can silently lose it again.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
const html = readFileSync(fileURLToPath(new URL("../index.html", import.meta.url)), "utf8");

let pass = 0;
const t = (n, f) => { f(); console.log("  ok  " + n); pass++; };

t("the send-side Ctrl/Cmd+Enter handler early-returns on e.repeat", () => {
  // Isolate the send handler: the combo check, then the body up to btn.click().
  const m = /if\(e\.key !== "Enter" \|\| !\(e\.ctrlKey \|\| e\.metaKey\)\) return;([\s\S]*?)btn\.click\(\);/.exec(html);
  assert.ok(m, "expected the send-side Ctrl/Cmd+Enter copy handler");
  assert.match(m[1], /if\(e\.repeat\)\s*return;/, "send handler must ignore auto-repeat (if(e.repeat) return;)");
});

t("both reveal-side Ctrl/Cmd+Enter / Enter handlers guard doReveal() behind !e.repeat", () => {
  // #rpass Enter, and the global Ctrl/Cmd+Enter while the receive panel is visible — both call doReveal.
  const guarded = html.match(/if\(!e\.repeat\)\s*doReveal\(\)/g) || [];
  assert.ok(guarded.length >= 2, `expected both reveal shortcuts to gate doReveal() on !e.repeat, found ${guarded.length}`);
});

console.log(`\n${pass} passed`);

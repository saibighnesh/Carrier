// Turns the accessibility audit into an executable guard. Carrier's colours live as CSS custom properties
// on two token blocks — the dark defaults on :root and the light overrides on :root[data-theme="light"].
// This parses BOTH straight out of index.html, computes the WCAG 2.x relative-luminance contrast ratio for
// every pairing the UI actually renders as text (or as a selection highlight), and asserts each clears
// AA (4.5:1). A future retune that drops a token below AA — in either theme — fails here instead of
// shipping an unreadable control.
//
// Not a DOM test: the tokens are plain hex literals in the source, so no browser or var() resolution is
// needed. The pairings mirror how the stylesheet binds the tokens (e.g. .btn.amber sets both color and,
// on hover, background:var(--send-dim); ::selection paints --bg text on a --send background).
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

const HTML = fileURLToPath(new URL("../index.html", import.meta.url));
const html = readFileSync(HTML, "utf8");

// --- WCAG 2.x relative luminance + contrast ratio (the 0.03928 break matches the published formula) ---
const toRGB = h => {
  h = h.replace("#", "");
  if (h.length === 3) h = [...h].map(c => c + c).join("");
  return [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16));
};
const channel = c => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const luminance = ([r, g, b]) => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
const contrast = (a, b) => {
  const la = luminance(toRGB(a)), lb = luminance(toRGB(b));
  const hi = Math.max(la, lb), lo = Math.min(la, lb);
  return (hi + 0.05) / (lo + 0.05);
};

// --- pull each theme's token map out of its CSS block ---
const parseTokens = (block, label) => {
  const map = {};
  for (const m of block.matchAll(/--([\w-]+):\s*(#[0-9a-fA-F]{3,8})\b/g)) map[m[1]] = m[2];
  assert.ok(Object.keys(map).length >= 10, `${label}: expected the full token set, found ${Object.keys(map).length}`);
  return map;
};
// Pick the bare :root{} block that actually carries the palette (the one defining --bg) rather than the
// first :root{} the file happens to contain — so adding or reordering an unrelated :root rule can't make
// this silently parse the wrong block.
const darkBody = [...html.matchAll(/:root\s*\{([^}]*)\}/g)].map(m => m[1]).find(b => /--bg:/.test(b));
assert.ok(darkBody, "could not find the :root dark token block (the one defining --bg)");
const lightBlock = html.match(/:root\[data-theme="light"\]\s*\{([^}]*)\}/);
assert.ok(lightBlock, "could not find the :root[data-theme=\"light\"] token block");
const themes = { dark: parseTokens(darkBody, "dark"), light: parseTokens(lightBlock[1], "light") };

const AA = 4.5;   // WCAG AA for normal-size text
// [foreground token, background token] pairs that render as text or as a legibility-critical highlight.
const TEXT = ["ink", "muted", "faint", "send", "recv", "danger", "ok"];
const pairs = [];
for (const fg of TEXT) for (const bg of ["bg", "panel"]) pairs.push([fg, bg]);
pairs.push(["send", "send-dim"]);   // .btn.amber / .preset[aria-pressed] — accent text on its dim wash
pairs.push(["recv", "recv-dim"]);   // .btn.teal / mode tab — same, teal
pairs.push(["bg", "send"]);         // ::selection — page bg as text over a --send highlight
pairs.push(["bg", "recv"]);         // .recv ::selection — over a --recv highlight

let pass = 0;
const t = (n, f) => { f(); console.log("  ok  " + n); pass++; };

for (const [theme, tok] of Object.entries(themes)) {
  t(`${theme}: every token referenced by a contrast pair is defined`, () => {
    for (const [fg, bg] of pairs) {
      assert.ok(tok[fg], `${theme} theme is missing --${fg}`);
      assert.ok(tok[bg], `${theme} theme is missing --${bg}`);
    }
  });

  t(`${theme}: every text / selection pairing clears WCAG AA (${AA}:1)`, () => {
    const failures = [];
    for (const [fg, bg] of pairs) {
      const r = contrast(tok[fg], tok[bg]);
      if (r < AA) failures.push(`--${fg} on --${bg}: ${r.toFixed(2)}:1`);
    }
    assert.equal(failures.length, 0, `${theme} theme below AA:\n    ${failures.join("\n    ")}`);
  });
}

// A sanity check on the maths itself, independent of the palette, so a broken luminance formula can't let
// the assertions above pass vacuously. Black on white is the canonical 21:1; identical colours are 1:1.
t("the contrast formula hits its known reference values", () => {
  assert.ok(Math.abs(contrast("#000000", "#ffffff") - 21) < 0.05, "black/white should be ~21:1");
  assert.equal(contrast("#777777", "#777777"), 1, "a colour against itself is 1:1");
});

console.log(`\n${pass} passed`);

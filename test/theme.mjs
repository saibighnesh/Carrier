// Covers the light/dark theme feature on two fronts:
//   1. BEHAVIOUR of resolveTheme() — the one rule deciding which theme shows (stored choice vs OS vs the
//      dark fallback). It is pure, so it is eval-sliced out of index.html and exercised directly.
//   2. STRUCTURE of the wiring that behaviour depends on but that can't run without a DOM — the pre-paint
//      <head> script keying off the same storage name, the attribute-scoped light token block, the
//      accessible toggle button, and the theme-scoped (not bare :root) high-contrast override.
// The colour VALUES themselves are proven ≥ WCAG AA separately by test/contrast.mjs.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

const HTML = fileURLToPath(new URL("../index.html", import.meta.url));
const html = readFileSync(HTML, "utf8");

const defs = [...html.matchAll(/const resolveTheme\s*=\s*\([^)]*\)\s*=>[^\n]+;/g)];
assert.equal(defs.length, 1, "expected exactly one resolveTheme definition in index.html");
new Function(defs[0][0] + "\nglobalThis.__T = { resolveTheme };")();
const { resolveTheme } = globalThis.__T;
assert.equal(typeof resolveTheme, "function", "the extracted resolveTheme should be callable");

let pass = 0;
const t = (n, f) => { f(); console.log("  ok  " + n); pass++; };

// --- resolveTheme behaviour ---

t("an explicit stored choice wins over the OS preference", () => {
  assert.equal(resolveTheme("light", false), "light");   // stored light beats an OS that prefers dark
  assert.equal(resolveTheme("dark", true), "dark");       // stored dark beats an OS that prefers light
});

t("with no stored choice, the OS preference decides", () => {
  assert.equal(resolveTheme(null, true), "light");
  assert.equal(resolveTheme(null, false), "dark");
});

t("an unrecognised or empty stored value falls back to the OS, never shows as a theme", () => {
  assert.equal(resolveTheme("sepia", true), "light");
  assert.equal(resolveTheme("", false), "dark");
  assert.equal(resolveTheme(undefined, false), "dark");
});

t("dark is the fallback when the OS states no preference (osPrefersLight false)", () => {
  // Carrier shipped dark-only; dark is the safe default so existing visitors see no change.
  assert.equal(resolveTheme(null, false), "dark");
});

// --- structural wiring (needs no DOM, read off the source text) ---

t("LS_THEME names the storage key once, and the head script keys off that same name", () => {
  assert.match(html, /LS_THEME\s*=\s*"carrier_theme"/, "LS_THEME should be the carrier_theme key");
  // the pre-paint <head> script can't import the const, so it mirrors the literal — pin that they agree
  assert.match(html, /localStorage\.getItem\("carrier_theme"\)/, "head script should read the carrier_theme key");
  assert.match(html, /setAttribute\("data-theme"/, "head script should stamp data-theme before first paint");
});

t("the light theme is one attribute-scoped token block declaring color-scheme:light", () => {
  const m = html.match(/:root\[data-theme="light"\]\{[^}]*\}/);
  assert.ok(m, "expected a :root[data-theme=\"light\"] block");
  assert.match(m[0], /color-scheme:\s*light/, "light block should set color-scheme:light");
  for (const tok of ["--bg", "--panel", "--ink", "--muted", "--faint", "--send", "--send-dim", "--recv", "--recv-dim", "--danger", "--ok"]) {
    assert.ok(m[0].includes(tok + ":"), `light block should define ${tok}`);
  }
});

t("the toggle button is present and accessibly labelled", () => {
  assert.match(html, /id="themeToggle"[^>]*class="theme-toggle"/, "toggle should carry the theme-toggle class");
  assert.match(html, /id="themeToggle"[^>]*aria-label="Switch to light theme"/, "toggle needs an action label");
  assert.match(html, /class="theme-ico" aria-hidden="true"/, "the glyph span must be hidden from the a11y tree");
});

t("the high-contrast override is theme-scoped, not a bare :root (which would hit light too)", () => {
  assert.doesNotMatch(html, /prefers-contrast:\s*more\)\s*\{\s*:root\s*\{/, "the old bare :root high-contrast form must be gone");
  assert.match(html, /:root:not\(\[data-theme="light"\]\)\{--line:#4a5f80/, "dark high-contrast should be scoped away from light");
  assert.match(html, /:root\[data-theme="light"\]\{--line:#9fb0c8/, "light should have its own high-contrast values");
});

t("a theme change in another tab is followed via the storage event, re-resolved through resolveTheme", () => {
  assert.match(html, /addEventListener\("storage",\s*e\s*=>\s*\{\s*if\(e\.key === LS_THEME \|\| e\.key === null\) applyTheme\(resolveTheme\(lsGet\(LS_THEME\)/,
    "a storage listener keyed on LS_THEME (or a clear(), key null) should re-apply the resolved theme");
});

t("the live OS-change listener re-resolves through resolveTheme, not a bare stored-value check", () => {
  assert.doesNotMatch(html, /if\(!lsGet\(LS_THEME\)\) applyTheme/, "a bare truthiness check lets an invalid stored value freeze the theme");
  assert.match(html, /applyTheme\(resolveTheme\(lsGet\(LS_THEME\), e\.matches\)\)/, "OS changes should apply resolveTheme(stored, e.matches)");
});

t("the OS-change listener feature-detects addEventListener and falls back to legacy addListener", () => {
  assert.doesNotMatch(html, /matchMedia\([^)]*\)\.addEventListener\(/, "an unguarded MediaQueryList.addEventListener throws on Safari < 14");
  assert.match(html, /if\(osLight\.addEventListener\) osLight\.addEventListener\("change", onOsTheme\);\s*else if\(osLight\.addListener\) osLight\.addListener\(onOsTheme\);/,
    "expected a guarded addEventListener with an addListener fallback");
});

t("the head script sets the light theme-color before first paint, matching the light --bg", () => {
  const bg = html.match(/:root\[data-theme="light"\]\{[^}]*--bg:(#[0-9a-f]{6})/i);
  assert.ok(bg, "expected a light --bg token");
  const head = html.match(/<script>\s*\/\* Set the theme before first paint[\s\S]*?<\/script>/);
  assert.ok(head, "expected the pre-paint head script");
  assert.match(head[0], /meta\[name="theme-color"\]/, "head script should update the theme-color meta");
  assert.ok(head[0].includes(`"${bg[1]}"`), `head script's light theme-color should equal the light --bg ${bg[1]}`);
});

console.log(`\n${pass} passed`);

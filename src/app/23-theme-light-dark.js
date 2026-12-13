/* ---------- theme (light / dark) ---------- */
// Decide which theme to show: an explicit stored choice ("light"/"dark") wins; with no stored choice,
// follow the OS, defaulting to dark — Carrier shipped dark-only, so dark is the safe fallback when the OS
// states no preference. The early <head> script mirrors this rule to beat the first paint; here it is the
// one testable source of it (test/theme.mjs).
const resolveTheme = (stored, osPrefersLight) => (stored === "light" || stored === "dark") ? stored : (osPrefersLight ? "light" : "dark");
const themeToggle = $("#themeToggle");
const themeColorMeta = document.querySelector('meta[name="theme-color"]');
const colorSchemeMeta = document.querySelector('meta[name="color-scheme"]');
function applyTheme(theme){
  const t = theme === "light" ? "light" : "dark";
  const root = document.documentElement;
  root.setAttribute("data-theme", t);
  root.style.colorScheme = t;
  // keep the browser-chrome hints on the active surface colour — read --bg back so the metas can't drift
  // from the token value if it's ever retuned
  const bg = getComputedStyle(root).getPropertyValue("--bg").trim();
  if(themeColorMeta && bg) themeColorMeta.setAttribute("content", bg);
  if(colorSchemeMeta) colorSchemeMeta.setAttribute("content", t);
  // the control offers the OTHER theme: the icon shows that destination, the label names the action
  const next = t === "light" ? "dark" : "light";
  themeToggle.setAttribute("aria-label", `Switch to ${next} theme`);
  themeToggle.title = `Switch to ${next} theme`;
  themeToggle.querySelector(".theme-ico").textContent = next === "light" ? "☀︎" : "☾︎";
}
// sync the button + metas to whatever the head script already stamped (a stored choice is authoritative)
applyTheme(resolveTheme(lsGet(LS_THEME), window.matchMedia && matchMedia("(prefers-color-scheme: light)").matches));
themeToggle.addEventListener("click", ()=>{
  const now = document.documentElement.getAttribute("data-theme") === "light" ? "light" : "dark";
  const next = now === "light" ? "dark" : "light";
  lsSet(LS_THEME, next);   // an explicit click is a durable choice that then overrides the OS preference
  applyTheme(next);
});
// follow live OS theme changes; resolveTheme keeps an explicit stored choice in charge
if(window.matchMedia){
  const osLight = matchMedia("(prefers-color-scheme: light)");
  // same rule as first paint: an unrecognised stored value is no choice at all, so it mustn't block this
  const onOsTheme = e => applyTheme(resolveTheme(lsGet(LS_THEME), e.matches));
  // Safari < 14 only has the legacy addListener; calling a missing addEventListener would throw and abort
  // everything after this point (tab restore, footer year/version)
  if(osLight.addEventListener) osLight.addEventListener("change", onOsTheme);
  else if(osLight.addListener) osLight.addListener(onOsTheme);
}

// keep every open Carrier tab on the same theme: a toggle in one tab writes LS_THEME, which fires a
// "storage" event in the others (never in the writer itself) — re-resolve from the new value there
// (e.key is null when another tab ran localStorage.clear() — the stored choice is gone, so re-resolve too)
window.addEventListener("storage", e=>{
  if(e.key === LS_THEME || e.key === null) applyTheme(resolveTheme(lsGet(LS_THEME), window.matchMedia && matchMedia("(prefers-color-scheme: light)").matches));
});

/* restore the last-used mode (synthetic click → isTrusted false, so it won't steal focus or scroll) */
if(lsGet(LS_MODE) === "recv") $("#tab-recv").click();

/* footer copyright year: COPYRIGHT_SINCE is the static floor; bump it if the clock is later, never
   below (a wrong-in-the-past clock shouldn't roll the notice back). Set here instead of via document.write
   — that API blocks the parser and is a no-op or throws in some contexts. */
$("#year").textContent = Math.max(COPYRIGHT_SINCE, new Date().getFullYear());
const verEl = $("#appVersion");
verEl.textContent = `v${APP_VERSION}`;
verEl.setAttribute("aria-label", `Wire format version v${APP_VERSION}`);

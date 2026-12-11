// Guards the "fully offline — no network calls at all" promise (issue #1005). The CSP meta declares the
// policy; this suite asserts the markup and JS actually honour it, so the two can't drift. A future edit
// that adds a remote <script src>, a stylesheet link, an @import url(http...), or a fetch()/XHR/WebSocket
// call would make the single file reach the network — and without this, the suite would stay green.
// Navigational <a href> links and metadata URLs (rel=canonical, og:url) are allowed: they are not loads.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
const html = readFileSync(fileURLToPath(new URL("../index.html", import.meta.url)), "utf8");

let pass = 0;
const t = (n, f) => { f(); console.log("  ok  " + n); pass++; };

t("no remote <script src>", () => {
  assert.doesNotMatch(html, /<script\b[^>]*\bsrc\s*=/i, "all script must stay inline — no external script file");
});

t("no <link rel=\"stylesheet\"> (styles stay inline)", () => {
  assert.doesNotMatch(html, /<link\b[^>]*rel\s*=\s*["']?stylesheet/i, "no external stylesheet — CSS is inline");
});

t("no remote <img>/<source>/<video>/<iframe>/<object> resource", () => {
  const re = /<(?:img|image|source|video|audio|iframe|object|embed|track)\b[^>]*\b(?:src|srcset|data)\s*=\s*["']?https?:/gi;
  const m = html.match(re);
  assert.equal(m, null, `no element may load a remote resource, found: ${m && m.join(", ")}`);
});

t("no @import of a remote stylesheet", () => {
  assert.doesNotMatch(html, /@import\s+(?:url\()?\s*["']?https?:/i, "no @import may pull a remote stylesheet");
});

t("no CSS url() points at a remote origin", () => {
  assert.doesNotMatch(html, /url\(\s*["']?https?:/i, "every CSS url() must be inline (data:) or local, never remote");
});

t("no network-fetching JS APIs", () => {
  // Deliberately broad: any of these in a single-file offline app is a regression, not a feature.
  const banned = [
    [/\bfetch\s*\(/, "fetch()"],
    [/\bXMLHttpRequest\b/, "XMLHttpRequest"],
    [/\bnavigator\.sendBeacon\b/, "navigator.sendBeacon"],
    [/\bnew\s+WebSocket\b/, "WebSocket"],
    [/\bnew\s+EventSource\b/, "EventSource"],
    [/\bimportScripts\s*\(/, "importScripts()"],
    [/\bnavigator\.geolocation\b/, "geolocation"],
  ];
  for (const [re, name] of banned) {
    assert.doesNotMatch(html, re, `${name} would reach the network / a sensor — the app must stay offline`);
  }
});

console.log(`\n${pass} passed`);

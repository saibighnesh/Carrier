// Guards the Content-Security-Policy meta in index.html (issue #1004). The CSP is a core security
// promise of Carrier — it is what keeps a single pasted HTML file from reaching the network or running
// remote code. Nothing else in the suite asserts it, so a future edit could silently weaken or drop it.
// This suite reads index.html as text (no DOM) and asserts the policy still locks the page down.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
const html = readFileSync(fileURLToPath(new URL("../index.html", import.meta.url)), "utf8");

let pass = 0;
const t = (n, f) => { f(); console.log("  ok  " + n); pass++; };

// Isolate the CSP meta so later text in the file can't satisfy the assertions by accident.
const csp = (() => {
  const m = /<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]*)"\s*>/i.exec(html);
  assert.ok(m, "expected a <meta http-equiv=\"Content-Security-Policy\"> in <head>");
  return m[1];
})();

// Parse "directive value; directive value" into a map so we assert on directives, not substrings.
const directives = Object.fromEntries(
  csp.split(";").map(s => s.trim()).filter(Boolean).map(d => {
    const [name, ...vals] = d.split(/\s+/);
    return [name.toLowerCase(), vals.join(" ")];
  })
);

t("default-src is 'none' — nothing loads unless a later directive allows it", () => {
  assert.equal(directives["default-src"], "'none'", "default-src must stay 'none'");
});

t("connect-src is 'none' — the page can make no network requests (fully offline)", () => {
  assert.equal(directives["connect-src"], "'none'", "connect-src must stay 'none'");
});

t("base-uri is 'none' — no <base> can repoint relative URLs", () => {
  assert.equal(directives["base-uri"], "'none'", "base-uri must stay 'none'");
});

t("form-action is 'none' — no form can submit anywhere", () => {
  assert.equal(directives["form-action"], "'none'", "form-action must stay 'none'");
});

t("no directive admits a remote (http/https) origin", () => {
  for (const [name, val] of Object.entries(directives)) {
    assert.doesNotMatch(val, /https?:/i, `${name} must not allow a remote origin, got "${val}"`);
  }
});

t("script-src and style-src stay inline-only (no remote code)", () => {
  // The app is one file; inline is required, but neither may reach out to a host.
  for (const name of ["script-src", "style-src"]) {
    assert.ok(name in directives, `${name} should be declared`);
    assert.doesNotMatch(directives[name], /https?:|\*/i, `${name} must not allow a remote/wildcard source`);
  }
});

console.log(`\n${pass} passed`);

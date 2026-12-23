// Hamming + extended-Hamming (SECDED): exhaustive single-error correction and double-error detection.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
const html = readFileSync(fileURLToPath(new URL("../index.html", import.meta.url)), "utf8");
const slice = (a, b) => { const i = html.indexOf(a), j = html.indexOf(b); if (i < 0 || j < 0) throw new Error("marker " + (i < 0 ? a : b)); return html.slice(i, j); };
const src = slice("/* ---------- Hamming SEC-DED", "/* ---------- SEND ui ---------- */")
  + "\nglobalThis.__H = { hammingEncode, hammingDecode, secdedEncode, secdedDecode, hammingParams, hammingCanCorrect, secdedCanCorrect, secdedCanDetect, hammingIsCodeword, secdedIsCodeword };";
new Function(src)();
const { hammingEncode, hammingDecode, secdedEncode, secdedDecode, hammingParams, hammingCanCorrect, secdedCanCorrect, secdedCanDetect, hammingIsCodeword, secdedIsCodeword } = globalThis.__H;

let pass = 0;
const t = (n, f) => { f(); console.log("  ok  " + n); pass++; };
const eq = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
const msgs = (k) => { const out = []; for (let v = 0; v < (1 << k); v++) { const bits = []; for (let i = 0; i < k; i++) bits.push((v >> i) & 1); out.push(bits); } return out; };

t("params: Hamming(7,4) d=3 corrects 1; extended (8,4) d=4 detects 2", () => {
  const p = hammingParams(3);
  assert.equal(p.n, 7); assert.equal(p.k, 4); assert.equal(p.dmin, 3); assert.equal(p.correct, 1);
  assert.equal(p.extended.n, 8); assert.equal(p.extended.dmin, 4); assert.equal(p.extended.detect, 2);
});

t("Hamming(7,4): every message, every single-bit error, corrects to the original", () => {
  for (const msg of msgs(4)) {
    const code = hammingEncode(msg, 3);
    assert.ok(eq(hammingDecode(code, 3).data, msg), "clean decode");
    for (let e = 0; e < 7; e++) {
      const bad = code.slice(); bad[e] ^= 1;
      const r = hammingDecode(bad, 3);
      assert.ok(r.corrected && eq(r.data, msg), `single error at ${e}`);
    }
  }
});

t("SECDED(8,4): every single-bit error corrected, every double-bit error DETECTED", () => {
  for (const msg of msgs(4)) {
    const code = secdedEncode(msg, 3);   // length 8
    assert.ok(eq(secdedDecode(code, 3).data, msg) && secdedDecode(code, 3).status === "clean");
    for (let a = 0; a < 8; a++) {
      const bad = code.slice(); bad[a] ^= 1;
      const r = secdedDecode(bad, 3);
      assert.ok(r.ok && r.corrected && eq(r.data, msg), `single error at ${a}`);
    }
    for (let a = 0; a < 8; a++) for (let b = a + 1; b < 8; b++) {
      const bad = code.slice(); bad[a] ^= 1; bad[b] ^= 1;
      const r = secdedDecode(bad, 3);
      assert.ok(!r.ok && r.status === "double", `double error ${a},${b} must be flagged uncorrectable`);
    }
  }
});

t("Hamming(15,11) m=4: random messages, every single-bit error corrects", () => {
  let seed = 0x1234abcd; const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  for (let trial = 0; trial < 60; trial++) {
    const msg = Array.from({ length: 11 }, () => rnd() < 0.5 ? 0 : 1);
    const code = hammingEncode(msg, 4);
    assert.equal(code.length, 15);
    for (let e = 0; e < 15; e++) {
      const bad = code.slice(); bad[e] ^= 1;
      assert.ok(eq(hammingDecode(bad, 4).data, msg), `m=4 single error at ${e}`);
    }
  }
});

t("SECDED(16,11): random messages, single corrected and double detected", () => {
  let seed = 0x55aa33; const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  for (let trial = 0; trial < 40; trial++) {
    const msg = Array.from({ length: 11 }, () => rnd() < 0.5 ? 0 : 1);
    const code = secdedEncode(msg, 4);   // length 16
    for (let e = 0; e < 16; e++) {
      const bad = code.slice(); bad[e] ^= 1;
      const r = secdedDecode(bad, 4);
      assert.ok(r.ok && eq(r.data, msg), `single at ${e}`);
    }
    // a handful of double errors must be flagged, never silently miscorrected
    for (let d = 0; d < 20; d++) {
      let a = Math.floor(rnd() * 16), b = Math.floor(rnd() * 16); if (a === b) b = (b + 1) % 16;
      const bad = code.slice(); bad[a] ^= 1; bad[b] ^= 1;
      assert.ok(!secdedDecode(bad, 4).ok, `double ${a},${b} flagged`);
    }
  }
});

t("capacity predicates: SEC corrects 1, SECDED corrects 1 / detects 2", () => {
  assert.ok(hammingCanCorrect(0) && hammingCanCorrect(1) && !hammingCanCorrect(2) && !hammingCanCorrect(-1));
  assert.ok(secdedCanCorrect(1) && !secdedCanCorrect(2));
  assert.ok(secdedCanDetect(2) && !secdedCanDetect(3) && secdedCanDetect(1));
});

t("IsCodeword: true for encoded words, false after a single flip", () => {
  for (const msg of msgs(4)) {
    const code = hammingEncode(msg, 3);
    assert.ok(hammingIsCodeword(code, 3), "encoded Hamming word valid");
    for (let e = 0; e < 7; e++) { const bad = code.slice(); bad[e] ^= 1; assert.ok(!hammingIsCodeword(bad, 3), `flip ${e} invalid`); }
    const ext = secdedEncode(msg, 3);
    assert.ok(secdedIsCodeword(ext, 3), "encoded SECDED word valid");
    for (let e = 0; e < 8; e++) { const bad = ext.slice(); bad[e] ^= 1; assert.ok(!secdedIsCodeword(bad, 3), `ext flip ${e} invalid`); }
  }
  assert.ok(!hammingIsCodeword([0, 0], 3), "wrong length is not a codeword");
});

console.log(`\n${pass} passed`);

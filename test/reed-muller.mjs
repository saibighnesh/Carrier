// First-order Reed-Muller code RM(1,m) with fast-Hadamard (maximum-likelihood) decoding, proven from the
// shipped source. The headline check is exhaustive: for m=4 ([16,5,8], correcting up to 3 errors) EVERY
// message and EVERY error pattern of weight 0..3 decodes back to the original — 32 messages x 697 patterns.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
const html = readFileSync(fileURLToPath(new URL("../index.html", import.meta.url)), "utf8");
const slice = (a, b) => { const i = html.indexOf(a), j = html.indexOf(b); if (i < 0 || j < 0) throw new Error("marker " + (i < 0 ? a : b)); return html.slice(i, j); };

const src = slice("/* ---------- Reed-Muller RM(1,m) + fast Hadamard decoder", "/* ---------- SEND ui ---------- */")
  + "\nglobalThis.__RM = { rmEncode, rmDecode, rmFWHT, rmCapacity, rmParams, rmDecodeErrors, rmCanCorrect, rmIsCodeword };";
new Function(src)();
const { rmEncode, rmDecode, rmFWHT, rmCapacity, rmParams, rmDecodeErrors, rmCanCorrect, rmIsCodeword } = globalThis.__RM;

let pass = 0;
const t = (n, f) => { f(); console.log("  ok  " + n); pass++; };
const combos = (n, k) => { const res = []; const go = (start, cur) => { if (cur.length === k) { res.push(cur.slice()); return; } for (let i = start; i < n; i++) { cur.push(i); go(i + 1, cur); cur.pop(); } }; go(0, []); return res; };

t("rmCapacity matches 2^(m-2) - 1", () => {
  for (const [m, c] of [[2, 0], [3, 1], [4, 3], [5, 7], [6, 15]]) assert.equal(rmCapacity(m), c, `m=${m}`);
});

t("encode produces a length-2^m word and the code is linear", () => {
  const m = 4, N = 1 << m, K = m + 1;
  for (let a = 0; a < (1 << K); a++) for (let b = 0; b < (1 << K); b++) {
    const ma = Array.from({ length: K }, (_, i) => (a >> i) & 1);
    const mb = Array.from({ length: K }, (_, i) => (b >> i) & 1);
    const ca = rmEncode(ma, m), cb = rmEncode(mb, m);
    assert.equal(ca.length, N, "codeword length");
    const cx = rmEncode(ma.map((x, i) => x ^ mb[i]), m);
    assert.ok(cx.every((v, i) => v === (ca[i] ^ cb[i])), "linear: enc(a^b) == enc(a)^enc(b)");
  }
});

t("fast Hadamard transform applied twice scales by N", () => {
  const N = 16, a = Array.from({ length: N }, (_, i) => ((i * 37) % 11) - 5);
  const orig = a.slice();
  rmFWHT(a); rmFWHT(a);
  assert.ok(a.every((v, i) => v === N * orig[i]), "H^2 = N*I");
});

t("noiseless decode is exact for every message", () => {
  const m = 4, K = m + 1;
  for (let v = 0; v < (1 << K); v++) {
    const msg = Array.from({ length: K }, (_, i) => (v >> i) & 1);
    const dec = rmDecode(rmEncode(msg, m), m);
    assert.ok(dec.every((b, i) => b === msg[i]), `noiseless msg ${v}`);
  }
});

t("corrects EVERY error pattern of weight <= 3 for m=4 (exhaustive)", () => {
  const m = 4, N = 1 << m, K = m + 1;
  let checked = 0;
  for (let v = 0; v < (1 << K); v++) {
    const msg = Array.from({ length: K }, (_, i) => (v >> i) & 1);
    const cw = rmEncode(msg, m);
    for (let w = 0; w <= 3; w++) for (const pat of combos(N, w)) {
      const r = cw.slice(); for (const p of pat) r[p] ^= 1;
      const dec = rmDecode(r, m);
      assert.ok(dec.every((b, i) => b === msg[i]), `msg ${v} weight-${w} pattern [${pat}]`);
      checked++;
    }
  }
  assert.equal(checked, (1 << K) * (1 + N + (N * (N - 1)) / 2 + (N * (N - 1) * (N - 2)) / 6), "exhaustive count");
});

t("rmParams reports [n, k, d, t] = [2^m, m+1, 2^(m-1), capacity]", () => {
  for (const m of [2, 3, 4, 5]) {
    const p = rmParams(m);
    assert.deepEqual(p, { n: 1 << m, k: m + 1, d: 1 << (m - 1), t: rmCapacity(m) }, `m=${m}`);
  }
});

t("rmDecodeErrors reports the exact number of corrected bits for weight <= t", () => {
  const m = 4, N = 1 << m, K = m + 1, tMax = rmCapacity(m);
  const combos = (n, k) => { const res = []; const go = (s, c) => { if (c.length === k) { res.push(c.slice()); return; } for (let i = s; i < n; i++) { c.push(i); go(i + 1, c); c.pop(); } }; go(0, []); return res; };
  for (let v = 0; v < (1 << K); v += 3) {
    const msg = Array.from({ length: K }, (_, i) => (v >> i) & 1), cw = rmEncode(msg, m);
    for (let w = 0; w <= tMax; w++) for (const pat of combos(N, w)) {
      const r = cw.slice(); for (const p of pat) r[p] ^= 1;
      const got = rmDecodeErrors(r, m);
      assert.ok(got.msg.every((b, i) => b === msg[i]), `msg ${v} w=${w}`);
      assert.equal(got.errors, w, `reported corrections for weight ${w}`);
    }
  }
});

t("rmCanCorrect matches rmCapacity; rmIsCodeword true for encoded, false after a flip", () => {
  for (const m of [3, 4, 5]) {
    const cap = rmCapacity(m);
    assert.ok(rmCanCorrect(m, 0) && rmCanCorrect(m, cap) && !rmCanCorrect(m, cap + 1) && !rmCanCorrect(m, -1));
    for (let msg = 0; msg < (1 << (m + 1)); msg += 3) {
      const bits = []; for (let i = 0; i <= m; i++) bits.push((msg >> i) & 1);
      const cw = rmEncode(bits, m);
      assert.ok(rmIsCodeword(cw, m), `encoded valid m=${m} msg=${msg}`);
      const bad = cw.slice(); bad[0] ^= 1;
      assert.ok(!rmIsCodeword(bad, m), `single flip invalid m=${m} msg=${msg}`);
    }
  }
});

console.log(`\n${pass} passed`);

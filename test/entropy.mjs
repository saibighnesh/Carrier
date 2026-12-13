// Information-theoretic send planner, proven from the shipped source. Slices the Beta-Binomial tail math
// (lgamma/lbeta/betaBinomTail — the planner reuses it) and the entropy-planner section, evals both, and
// checks: entropy matches hand-computable cases, the planner's three views are internally consistent, and
// the fountain mint count rises monotonically with channel loss (more loss -> mint more droplets).
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
const html = readFileSync(fileURLToPath(new URL("../index.html", import.meta.url)), "utf8");
const slice = (a, b) => { const i = html.indexOf(a), j = html.indexOf(b); if (i < 0 || j < 0) throw new Error("marker " + (i < 0 ? a : b)); return html.slice(i, j); };

const src = [
  "const PERCENT_SCALE = 100;",   // the app defines this earlier in the file; the planner uses it for the pct fields
  // only the pure tail math is needed (lgamma..binomTail), not the storage/loss-history half of the section
  slice("/* ---------- reliability mathematics", "// Observed loss history as a Beta posterior"),
  slice("/* ---------- information-theoretic send planner", "/* ---------- SEND ui ---------- */"),
  "globalThis.__EP = { shannonEntropy, payloadInfo, meanLoss, fountainDropletsNeeded, planTransmission, betaBinomTail };",
].join("\n");
new Function(src)();
const { shannonEntropy, payloadInfo, meanLoss, fountainDropletsNeeded, planTransmission } = globalThis.__EP;

let pass = 0;
const t = (n, f) => { f(); console.log("  ok  " + n); pass++; };
const close = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;

t("entropy is 0 for a constant stream and empty input", () => {
  assert.equal(shannonEntropy(new Uint8Array(0)), 0);
  assert.equal(shannonEntropy(new Uint8Array(1000).fill(7)), 0);
});

t("entropy is exactly 1 bit/byte for two equally-likely symbols", () => {
  const b = new Uint8Array(1000);
  for (let i = 0; i < b.length; i++) b[i] = i % 2;          // half 0, half 1
  assert.ok(close(shannonEntropy(b), 1));
});

t("entropy is exactly 8 bits/byte for a uniform byte distribution", () => {
  const b = new Uint8Array(256 * 4);
  for (let i = 0; i < b.length; i++) b[i] = i & 0xff;        // every byte value equally often
  assert.ok(close(shannonEntropy(b), 8));
});

t("payloadInfo reports the entropy floor and headroom consistently", () => {
  const b = new Uint8Array(2000);
  for (let i = 0; i < b.length; i++) b[i] = i % 4;           // 2 bits/byte
  const info = payloadInfo(b);
  assert.ok(close(info.entropyBitsPerByte, 2));
  assert.equal(info.floorBytes, Math.ceil(2 * 2000 / 8));    // 500 bytes ideal
  assert.ok(close(info.headroomPct, (1 - 2 / 8) * 100));     // 75% headroom
});

t("a high-entropy (incompressible) payload shows ~no headroom", () => {
  const b = new Uint8Array(4096);
  let s = 123; for (let i = 0; i < b.length; i++) { s = (Math.imul(s, 1103515245) + 12345) >>> 0; b[i] = s & 0xff; }
  assert.ok(payloadInfo(b).headroomPct < 2, "random bytes should look incompressible");
});

t("mean loss is the Beta posterior expectation a/(a+b)", () => {
  assert.ok(close(meanLoss({ a: 1, b: 49 }), 0.02));
  assert.ok(close(meanLoss({ a: 10, b: 10 }), 0.5));
});

t("fountain mint count covers the decode overhead even on a lossless channel", () => {
  const n = 40;
  const plan = fountainDropletsNeeded(n, { a: 1e-9, b: 1e9 }, 0.99);  // ~zero loss
  assert.ok(plan.decodeNeeds >= n, "decode needs at least n droplets");
  assert.ok(plan.mint >= plan.decodeNeeds, "must mint at least what the decoder needs");
  assert.ok(plan.met, "a near-lossless channel should meet the target");
});

t("lossier channel => mint strictly more droplets (monotonic)", () => {
  const n = 40;
  const low = fountainDropletsNeeded(n, { a: 1, b: 199 }, 0.99).mint;   // 0.5% loss
  const mid = fountainDropletsNeeded(n, { a: 10, b: 90 }, 0.99).mint;   // 10% loss
  const hi  = fountainDropletsNeeded(n, { a: 30, b: 70 }, 0.99).mint;   // 30% loss
  assert.ok(low < mid && mid < hi, `mint counts should rise with loss, got ${low} < ${mid} < ${hi}`);
});

t("planTransmission joins content, channel and coding coherently", () => {
  const b = new Uint8Array(9000);
  let s = 5; for (let i = 0; i < b.length; i++) { s = (Math.imul(s, 1103515245) + 12345) >>> 0; b[i] = s & 0xff; }
  const plan = planTransmission(b, 2000, { a: 10, b: 90 }, 0.99);       // 2000 bytes/chunk, 10% loss
  assert.equal(plan.dataParts, Math.ceil(9000 / 2000));                 // 5 parts
  assert.ok(close(plan.meanLossPct, 10));
  assert.ok(close(plan.expectedDelivered, plan.dataParts * 0.9));
  assert.ok(plan.fountain.mint >= plan.dataParts);
  assert.ok(plan.overheadPct > 0, "any real send carries some coding+loss overhead");
});

console.log(`\n${pass} passed`);

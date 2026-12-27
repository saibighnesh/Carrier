// Gilbert-Elliott bursty-channel model, proven from the shipped source. Checks the stationary distribution
// and loss rate against their closed forms, that the simulator's empirical rate matches, that geEstimate
// recovers the generating (p, r) from a long simulated trace, that burst length averages 1/r, and — the
// reason the model exists — that a bursty channel has far higher per-block loss variance than an IID channel
// of the SAME mean.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
const html = readFileSync(fileURLToPath(new URL("../index.html", import.meta.url)), "utf8");
const slice = (a, b) => { const i = html.indexOf(a), j = html.indexOf(b); if (i < 0 || j < 0) throw new Error("marker " + (i < 0 ? a : b)); return html.slice(i, j); };

const src = slice("/* ---------- Gilbert-Elliott bursty-channel model", "/* ---------- SEND ui ---------- */")
  + "\nglobalThis.__GE = { geSteadyState, geLossRate, geBurstMean, geSimulate, geEstimate, geBlockLossStats, geCorrelation, geIsMemoryless, geParams, geIsValidParams };";
new Function(src)();
const { geSteadyState, geLossRate, geBurstMean, geSimulate, geEstimate, geBlockLossStats, geCorrelation, geIsMemoryless, geParams, geIsValidParams } = globalThis.__GE;

let pass = 0;
const t = (n, f) => { f(); console.log("  ok  " + n); pass++; };
const close = (a, b, tol, m) => assert.ok(Math.abs(a - b) <= tol, `${m}: ${a} vs ${b} (tol ${tol})`);

t("steady state sums to 1 and matches r/(p+r), p/(p+r)", () => {
  for (const [p, r] of [[0.01, 0.2], [0.05, 0.05], [0.1, 0.5]]) {
    const s = geSteadyState(p, r);
    close(s.good + s.bad, 1, 1e-12, "sums to 1");
    close(s.good, r / (p + r), 1e-12, "good");
    close(s.bad, p / (p + r), 1e-12, "bad");
  }
});

t("simple-Gilbert loss rate equals the Bad-state probability", () => {
  for (const [p, r] of [[0.02, 0.3], [0.1, 0.1]]) close(geLossRate(p, r), p / (p + r), 1e-12, "lossRate = pi_bad");
});

t("simulated loss rate matches the model's loss rate", () => {
  const p = 0.03, r = 0.25, seq = geSimulate(p, r, 200000, { seed: 42 });
  let lost = 0; for (const x of seq) lost += x;
  close(lost / seq.length, geLossRate(p, r), 0.01, "empirical vs model loss rate");
});

t("geEstimate recovers the generating (p, r) from a long trace", () => {
  const p = 0.04, r = 0.2, seq = geSimulate(p, r, 300000, { seed: 7 });
  const est = geEstimate(seq);
  close(est.p, p, 0.01, "p recovered");
  close(est.r, r, 0.02, "r recovered");
  close(est.burstMean, geBurstMean(r), 0.5, "burst mean ~ 1/r");
});

t("mean burst length of losses is about 1/r", () => {
  const p = 0.02, r = 0.1, seq = geSimulate(p, r, 300000, { seed: 99 });
  const runs = []; let run = 0;
  for (const x of seq) { if (x === 1) run++; else if (run) { runs.push(run); run = 0; } }
  if (run) runs.push(run);
  const meanRun = runs.reduce((a, b) => a + b, 0) / runs.length;
  close(meanRun, geBurstMean(r), 1.0, "empirical mean burst ~ 1/r");
});

t("bursty channel has much higher per-block loss variance than an equal-mean IID channel", () => {
  const p = 0.01, r = 0.1, block = 32;        // long bursts: mean burst = 10
  const ge = geBlockLossStats(p, r, block, { trials: 8000, seed: 3 });
  const q = ge.mean / block;                   // equal-mean IID channel: Binomial(block, q)
  const iidVar = block * q * (1 - q);
  assert.ok(ge.variance > iidVar * 2, `GE variance ${ge.variance.toFixed(3)} should dwarf IID ${iidVar.toFixed(3)}`);
});

t("geCorrelation is the closed-form lambda = 1 - p - r, and flags memorylessness at p + r = 1", () => {
  for (const [p, r] of [[0.01, 0.1], [0.05, 0.05], [0.3, 0.7], [0.5, 0.5], [0.2, 0.9]]) {
    close(geCorrelation(p, r), 1 - p - r, 1e-12, `lambda(${p},${r})`);
    assert.equal(geIsMemoryless(p, r), Math.abs((p + r) - 1) < 1e-12, `memoryless flag (${p},${r})`);
  }
});

t("memoryless channel (p + r = 1) matches its equal-mean IID binomial variance", () => {
  const p = 0.3, r = 0.7, block = 32;          // lambda = 0: no memory
  assert.ok(geIsMemoryless(p, r), "p+r=1 is memoryless");
  const ge = geBlockLossStats(p, r, block, { trials: 20000, seed: 11 });
  const q = ge.mean / block;
  const iidVar = block * q * (1 - q);
  close(ge.variance, iidVar, iidVar * 0.1, "memoryless block variance ~ binomial");
});

t("higher lambda means a wider gap over the equal-mean IID variance", () => {
  const block = 32, ratio = pr => {
    const ge = geBlockLossStats(pr[0], pr[1], block, { trials: 12000, seed: 5 });
    const q = ge.mean / block;
    return ge.variance / (block * q * (1 - q));   // GE variance relative to equal-mean binomial
  };
  const sticky = ratio([0.01, 0.1]);             // lambda = 0.89
  const mild   = ratio([0.1, 0.5]);              // lambda = 0.40
  assert.ok(geCorrelation(0.01, 0.1) > geCorrelation(0.1, 0.5), "sticky has the larger lambda");
  assert.ok(sticky > mild, `stickier channel should have the wider variance gap: ${sticky.toFixed(2)} vs ${mild.toFixed(2)}`);
  assert.ok(mild >= 1 - 0.1, `mild gap should be at least ~binomial: ${mild.toFixed(2)}`);
});

t("geParams consolidates the closed-form reads", () => {
  const p = 0.05, r = 0.3;
  const g = geParams(p, r);
  assert.deepEqual(g.steadyState, geSteadyState(p, r));
  assert.equal(g.lossRate, geLossRate(p, r));
  assert.equal(g.burstMean, geBurstMean(r));
  assert.equal(g.correlation, geCorrelation(p, r));
  assert.equal(g.memoryless, geIsMemoryless(p, r));
  assert.equal(geParams(0.5, 0.5).memoryless, true, "p+r=1 is memoryless");
});

t("geIsValidParams accepts probabilities in [0,1], rejects out-of-range/non-numbers", () => {
  assert.ok(geIsValidParams(0, 0) && geIsValidParams(0.05, 0.3) && geIsValidParams(1, 1) && geIsValidParams(0.1, 0.2, 0.3, 0.9));
  assert.ok(!geIsValidParams(-0.1, 0.5) && !geIsValidParams(0.5, 1.2) && !geIsValidParams(0.5, 0.5, 0, 2) && !geIsValidParams("x", 0.5));
});

console.log(`\n${pass} passed`);

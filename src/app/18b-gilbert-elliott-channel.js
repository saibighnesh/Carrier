/* ---------- Gilbert-Elliott bursty-channel model ---------- */
// Carrier's redundancy planner (reliability math, above) models loss as IID: every chunk drops with the
// same independent probability (a Beta-Binomial posterior over that one rate). Real text transports don't
// behave that way — SMS gateways, flaky in-flight Wi-Fi and chat apps that choke on long messages drop
// chunks in RUNS. A burst of five lost-in-a-row is common; five losses scattered independently is not.
//
// The Gilbert-Elliott model is the classic two-state Markov capture of exactly that. A Good state and a Bad
// state; p = P(Good->Bad), r = P(Bad->Good). Each state has its own loss probability: k in Good, h in Bad,
// with k < h. The "simple Gilbert" special case (k = 0, h = 1) makes the Bad state a pure outage, so losses
// arrive as bursts whose mean length is 1/r. The whole point for a parity planner: a bursty channel and an
// IID channel can share the SAME average loss rate while the bursty one loses far more chunks per block in
// its bad moments — so parity must be sized for that tail, not the mean. geBlockLossStats makes the gap
// measurable (variance >> the binomial variance of the equal-mean IID channel).
//
// Self-contained and side-effect free: its own PRNG (geRng, not crypto), unique ge* names, no top-level
// work. Nothing here is wired into the live planner yet — it is the measurement tool that justifies doing
// so, and is proven in isolation by test/ge-channel.mjs.
const GE_DEF_K = 0, GE_DEF_H = 1;   // simple Gilbert: Good never loses, Bad always loses (pure bursts)

// Stationary distribution of the two-state chain. good = r/(p+r), bad = p/(p+r).
function geSteadyState(p, r) { const d = p + r; return d === 0 ? { good: 1, bad: 0 } : { good: r / d, bad: p / d }; }
// Long-run loss rate = pi_good*k + pi_bad*h. For simple Gilbert this is just pi_bad.
function geLossRate(p, r, k = GE_DEF_K, h = GE_DEF_H) { const s = geSteadyState(p, r); return s.good * k + s.bad * h; }
const geBurstMean = r => r <= 0 ? Infinity : 1 / r;   // expected consecutive steps spent in the Bad state
const geGoodMean = p => p <= 0 ? Infinity : 1 / p;    // expected consecutive steps in the Good state

// Lag-1 autocorrelation of the state process = the chain's second eigenvalue, lambda = 1 - p - r. This is the
// one honest scalar for "how far from IID is this channel", known in closed form without any simulation:
//   lambda = 0  -> memoryless (p + r = 1): next state is independent of the current one, losses are IID
//                  Bernoulli, and the bursty/IID gap that motivates this whole module vanishes.
//   lambda -> 1 -> sticky states: long bursts AND long clear runs; the block-loss variance dwarfs binomial.
//   lambda < 0  -> anti-correlated (states tend to alternate); rarer, but the formula still holds.
// geBlockLossStats only *demonstrates* the gap this coefficient predicts.
const geCorrelation = (p, r) => 1 - p - r;
const geIsMemoryless = (p, r) => geCorrelation(p, r) === 0;

// Valid parameters: p,r (per-step transition chances) and k,h (loss probabilities) must all lie in [0,1].
// A guard a caller can run before trusting the closed-form stats.
const geIsValidParams = (p, r, k = GE_DEF_K, h = GE_DEF_H) =>
  [p, r, k, h].every(v => typeof v === "number" && v >= 0 && v <= 1);

// One consolidated read of the channel's closed-form properties, matching the *Params convention across the
// modules: the stationary distribution, long-run loss rate, mean burst / clear-run lengths, the lag-1
// correlation and whether the channel is effectively memoryless.
function geParams(p, r, k = GE_DEF_K, h = GE_DEF_H) {
  return {
    p, r, k, h,
    steadyState: geSteadyState(p, r),
    lossRate: geLossRate(p, r, k, h),
    burstMean: geBurstMean(r),
    goodMean: geGoodMean(p),
    correlation: geCorrelation(p, r),
    memoryless: geIsMemoryless(p, r),
  };
}

// mulberry32 PRNG, local to the module, for reproducible simulation in tests. NOT cryptographic.
function geRng(seed) {
  let a = seed >>> 0;
  return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// Simulate n channel steps from the stationary start. Returns Uint8Array, 1 = lost, 0 = delivered.
function geSimulate(p, r, n, { k = GE_DEF_K, h = GE_DEF_H, seed = 1 } = {}) {
  const rng = geRng(seed), out = new Uint8Array(n);
  let bad = rng() < geSteadyState(p, r).bad;
  for (let i = 0; i < n; i++) {
    out[i] = (rng() < (bad ? h : k)) ? 1 : 0;
    bad = bad ? !(rng() < r) : (rng() < p);   // transition after emitting this step's loss outcome
  }
  return out;
}

// Estimate (p, r) from an observed loss sequence under the simple-Gilbert assumption that a lost chunk means
// the Bad state: p ~ fraction of Good steps that jump to Bad, r ~ fraction of Bad steps that return to Good.
function geEstimate(seq) {
  let g2b = 0, gTot = 0, b2g = 0, bTot = 0;
  for (let i = 1; i < seq.length; i++) {
    if (seq[i - 1] === 0) { gTot++; if (seq[i] === 1) g2b++; }
    else { bTot++; if (seq[i] === 0) b2g++; }
  }
  const p = gTot ? g2b / gTot : 0, r = bTot ? b2g / bTot : 1;
  return { p, r, lossRate: geLossRate(p, r), burstMean: geBurstMean(r) };
}

// Mean and variance of the number of losses in a block of `block` chunks. Monte Carlo (a closed form exists;
// this keeps the module small and lets the test check the simulator against the steady-state mean too).
function geBlockLossStats(p, r, block, opts = {}) {
  const trials = opts.trials || 4000, k = opts.k ?? GE_DEF_K, h = opts.h ?? GE_DEF_H;
  const rng = geRng(opts.seed || 7);
  let bad = rng() < geSteadyState(p, r).bad, sum = 0, sum2 = 0;
  for (let t = 0; t < trials; t++) {
    let lost = 0;
    for (let i = 0; i < block; i++) { if (rng() < (bad ? h : k)) lost++; bad = bad ? !(rng() < r) : (rng() < p); }
    sum += lost; sum2 += lost * lost;
  }
  const mean = sum / trials;
  return { mean, variance: sum2 / trials - mean * mean };
}

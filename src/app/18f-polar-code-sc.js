/* ---------- polar code + successive-cancellation decoder ---------- */
// Polar codes (Erdal Arikan, 2009) are the first codes PROVEN to achieve the Shannon capacity of a symmetric
// channel with a low-complexity decoder, and the youngest code family in wide use — they carry the control
// channels of 5G New Radio. The idea is channel polarization: the length-N transform turns N identical
// mediocre bit-channels into N channels that are each either almost perfect or almost useless. Put the
// message on the good ones ("information" bits), fix the useless ones to 0 ("frozen" bits), and as N grows
// the fraction of good channels tends to the capacity.
//
// The matching decoder is successive cancellation (SC): walk the recursive butterfly as a depth-first tree,
// estimating each bit from the channel evidence and every earlier decision. The two combining rules are the
// check-node box-plus f(a,b) and the variable-node g(a,b,u) from belief propagation; this uses the exact
// box-plus 2*atanh(tanh(a/2)tanh(b/2)). Frozen bits are known to be 0, which steers the decode.
//
// Self-contained and side-effect free (unique pol* names, its own recursion, no top-level work). A (8,4)
// instance with the Arikan reliability ordering is proven in test/polar.mjs: noiseless decode is exact,
// the transform is linear, and SC cuts the block-error rate far below uncoded transmission on a BSC. Not
// wired into the wire path; it is the capacity-achieving primitive the repo did not have.

// Bit-channel reliability order for N=8 (Arikan), least reliable first. The K most reliable indices are the
// information positions; the rest are frozen to 0.
const POL_RELIABILITY_8 = [0, 1, 2, 4, 3, 5, 6, 7];

// Build a frozen mask (true = frozen/0) of length N for K information bits, from a reliability order.
function polFrozenMask(N, K, order) {
  const mask = new Array(N).fill(true);
  for (let i = order.length - K; i < order.length; i++) mask[order[i]] = false;   // free the K most reliable
  return mask;
}

// Reliability order for ANY block length N = 2^n, computed by Bhattacharyya-parameter tracking on a binary
// erasure channel (Arikan's original design-channel method). Each polarization step splits a channel of
// parameter z into a worse one (2z - z^2, taken as the upper index) and a better one (z^2, the lower index),
// matching this file's non-bit-reversed encoder. Returns indices least reliable (largest z) first, so the K
// most reliable are the last K — exactly what polFrozenMask consumes. This generalizes the hand-tabulated
// POL_RELIABILITY_8 (whose K=4 information set it reproduces) to N = 2, 4, 8, 16, 32, ...
function polReliabilityBEC(N, erasure = 0.5) {
  let z = [erasure];
  while (z.length < N) {
    const half = z.length, next = new Array(half * 2);
    for (let j = 0; j < half; j++) { const zz = z[j]; next[j] = 2 * zz - zz * zz; next[half + j] = zz * zz; }
    z = next;
  }
  return Array.from({ length: N }, (_, i) => i).sort((a, b) => z[b] - z[a]);
}
// Convenience: frozen mask for an (N, K) BEC-designed polar code.
function polFrozenMaskBEC(N, K, erasure = 0.5) { return polFrozenMask(N, K, polReliabilityBEC(N, erasure)); }

// Code rate and parameter introspection for an (N, K) polar code.
const polRate = (N, K) => K / N;
function polParams(N, K) { return { N, K, rate: polRate(N, K), frozen: N - K }; }
// Convenience reads of a frozen mask (frozen[i] truthy = bit i is frozen to 0, not an info bit): whether a
// given channel index is frozen, and how many info (non-frozen) channels the mask carries.
const polIsFrozen = (frozen, i) => !!frozen[i];
const polInfoCount = frozen => frozen.reduce((a, f) => a + (f ? 0 : 1), 0);

// Recursive polar transform: encode(u) = [encode(uUpper) XOR encode(uLower), encode(uLower)]. This is
// Arikan's G = F^{(x)n} without bit-reversal, written to match the SC decoder's combine exactly.
function polEncode(u) {
  const n = u.length;
  if (n === 1) return [u[0] & 1];
  const half = n >> 1;
  const cL = polEncode(u.slice(0, half)), cR = polEncode(u.slice(half));
  const x = new Array(n);
  for (let j = 0; j < half; j++) { x[j] = cL[j] ^ cR[j]; x[half + j] = cR[j]; }
  return x;
}

// Place K message bits onto the information positions of a length-N input vector (frozen positions stay 0).
function polPackInfo(msgBits, frozen) {
  const u = new Array(frozen.length).fill(0);
  let k = 0;
  for (let i = 0; i < frozen.length; i++) if (!frozen[i]) u[i] = msgBits[k++] & 1;
  return u;
}
// Encode K message bits straight to a codeword.
function polEncodeInfo(msgBits, frozen) { return polEncode(polPackInfo(msgBits, frozen)); }

const polBoxPlus = (a, b) => {   // exact check-node update in the log-domain
  const ta = Math.tanh(a / 2), tb = Math.tanh(b / 2), t = Math.max(-0.999999999999, Math.min(0.999999999999, ta * tb));
  return 2 * Math.atanh(t);
};

// Successive-cancellation decode. llr: channel log-likelihood ratios (ln P(0)/P(1)) per received bit. Returns
// { u, x }: the estimated input vector u and its re-encoded codeword x.
function polSCDecode(llr, frozen) {
  const n = llr.length;
  if (n === 1) {
    const u = frozen[0] ? 0 : (llr[0] >= 0 ? 0 : 1);
    return { u: [u], x: [u] };
  }
  const half = n >> 1;
  const llrL = new Array(half);
  for (let j = 0; j < half; j++) llrL[j] = polBoxPlus(llr[j], llr[j + half]);
  const left = polSCDecode(llrL, frozen.slice(0, half));
  const llrR = new Array(half);
  for (let j = 0; j < half; j++) llrR[j] = llr[j + half] + (1 - 2 * left.x[j]) * llr[j];
  const right = polSCDecode(llrR, frozen.slice(half));
  const x = new Array(n), u = left.u.concat(right.u);
  for (let j = 0; j < half; j++) { x[j] = left.x[j] ^ right.x[j]; x[half + j] = right.x[j]; }
  return { u, x };
}

// Pull the K message bits back out of a decoded input vector.
function polExtractInfo(u, frozen) {
  const msg = []; for (let i = 0; i < frozen.length; i++) if (!frozen[i]) msg.push(u[i]);
  return msg;
}

// Channel LLRs for a hard-decision BSC with crossover p: a received 0 is evidence for 0 (positive LLR).
function polBscLLR(recv, p) {
  const m = Math.log((1 - p) / p);
  return Array.from(recv, y => (y & 1) ? -m : m);
}

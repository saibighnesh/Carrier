/* ---------- LDPC codes (low-density parity-check, message-passing decoders) ---------- */
// The codes that carry 5G, Wi-Fi 6 and deep-space telemetry, in a text carrier. An LDPC code is defined by
// a sparse parity-check matrix H (each row a check, each 1 a wire from a check to a bit). Decoding is belief
// propagation on that bipartite graph: two variants here, both exact in what they claim —
//   * erasure peeling (binary erasure channel): repeatedly find a check with exactly one erased neighbour and
//     solve it from the rest. Deterministic; recovers iff the erased set holds no "stopping set".
//   * bit-flipping (binary symmetric channel): flip the bit sitting in the most unsatisfied checks, iterate.
// H is built in systematic form [B | I] so encoding is a sparse mat-vec and H is full rank by construction.
// Self-contained (its own deterministic PRNG), depends on no other fragment, not wired into the send path.

// deterministic LDPC code: n bits, k message bits, column weight wc in the B block. H = [B | I_{n-k}].
function ldpcCode(n, k, wc = 3, seed = 0x1d9c) {
  const m = n - k;
  if (m <= 0 || k <= 0) throw new Error(`ldpc: need 0<k<n, got n=${n},k=${k}`);
  let s = seed >>> 0;
  const rnd = () => (s = (s * 1664525 + 1013904223) >>> 0) / 0x100000000;
  const B = Array.from({ length: m }, () => new Array(k).fill(0));
  for (let col = 0; col < k; col++) {                 // give every message bit exactly wc checks
    const rows = new Set();
    while (rows.size < Math.min(wc, m)) rows.add(Math.floor(rnd() * m));
    for (const r of rows) B[r][col] = 1;
  }
  // H rows as full-length bit arrays: [ B row | identity row ]
  const H = B.map((brow, i) => { const row = brow.slice(); for (let j = 0; j < m; j++) row.push(i === j ? 1 : 0); return row; });
  // adjacency: for each check, the bit positions it touches
  const checks = H.map(row => { const idx = []; for (let j = 0; j < n; j++) if (row[j]) idx.push(j); return idx; });
  return { n, k, m, wc, H, B, checks };
}

// systematic encode: codeword = [ message | parity ], parity_i = XOR_j B[i][j] & message[j]  (over GF(2)).
function ldpcEncode(msgBits, code) {
  const { k, m, B } = code;
  if (msgBits.length !== k) throw new Error(`ldpc(${code.n},${k}): need ${k} message bits, got ${msgBits.length}`);
  const c = msgBits.map(b => b & 1);
  for (let i = 0; i < m; i++) { let p = 0; for (let j = 0; j < k; j++) p ^= (B[i][j] & c[j]); c.push(p); }
  return c;
}

const ldpcSyndrome = (bits, code) => code.checks.map(nb => nb.reduce((a, j) => a ^ bits[j], 0));
// true iff `bits` satisfies every parity check (a valid codeword) — the all-zero-syndrome predicate.
const ldpcIsCodeword = (bits, code) => code.checks.every(nb => (nb.reduce((a, j) => a ^ bits[j], 0)) === 0);

// Binary erasure channel: `bits` holds 0/1 for known positions (any value at erased ones); `erased` is a Set
// of erased indices. Peel: a check with exactly one erased neighbour fixes that bit from the parity. Returns
// { bits, ok, resolved } — ok iff all erasures were resolved (no stopping set remained).
function ldpcDecodeErasure(bits, erased, code) {
  const out = bits.slice();
  const er = new Set(erased);
  let progress = true;
  while (progress && er.size) {
    progress = false;
    for (const nb of code.checks) {
      const unknown = nb.filter(j => er.has(j));
      if (unknown.length === 1) {
        const j = unknown[0];
        out[j] = nb.reduce((a, p) => p === j ? a : a ^ out[p], 0);   // parity is even, so the missing bit = XOR of the rest
        er.delete(j); progress = true;
      }
    }
  }
  // `stuck` is the set still erased when peeling stalls — a stopping set (a subset of bits in which every
  // touching check has >=2 erased neighbours, so none can be solved). Empty exactly when ok.
  return { bits: out, ok: er.size === 0, resolved: erased.length - er.size, stuck: [...er].sort((a, b) => a - b) };
}

// Binary symmetric channel: hard-decision bit-flipping. Flip the bit in the most unsatisfied checks, repeat
// until the syndrome is zero or maxIter is hit. Returns { bits, ok, iters } — ok iff a codeword was reached.
function ldpcDecodeBitFlip(received, code, maxIter = 50) {
  const { n } = code;
  const out = received.map(b => b & 1);
  const deg = new Array(n).fill(0);
  code.checks.forEach(nb => { for (const j of nb) deg[j]++; });   // bit degree, for the weighted flip rule
  const flipCount = () => { let f = 0; for (let j = 0; j < n; j++) if (out[j] !== (received[j] & 1)) f++; return f; };
  for (let iter = 0; iter < maxIter; iter++) {
    const syn = ldpcSyndrome(out, code);
    if (syn.every(x => x === 0)) return { bits: out, ok: true, iters: iter, flips: flipCount() };
    const unsat = new Array(n).fill(0);
    code.checks.forEach((nb, ci) => { if (syn[ci]) for (const j of nb) unsat[j]++; });
    // flip the bit with the greatest FRACTION of its checks unsatisfied — a degree-1 parity bit whose one
    // check fails scores 1.0 and beats a message bit that shares only that single failing check, so a
    // lone parity error is corrected instead of tying with its neighbours (the plain-count flaw).
    let best = -1, bestR = 0;
    for (let j = 0; j < n; j++) { if (!deg[j] || !unsat[j]) continue; const r = unsat[j] / deg[j]; if (r > bestR) { bestR = r; best = j; } }
    if (best < 0) break;
    out[best] ^= 1;
  }
  const syn = ldpcSyndrome(out, code);
  // flips = bit positions that differ from the received word (how far the decoder moved), for diagnostics
  return { bits: out, ok: syn.every(x => x === 0), iters: maxIter, flips: flipCount() };
}

function ldpcParams(n, k, wc = 3) {
  const m = n - k;
  // each message column carries min(wc,m) edges (ldpcCode caps the column weight at m), plus one edge per
  // identity row; the previous k*wc overcounted when wc > m.
  const colW = Math.min(wc, m);
  return { n, k, m, wc, rate: k / n, checkDensity: colW / n, edges: k * colW + m };
}

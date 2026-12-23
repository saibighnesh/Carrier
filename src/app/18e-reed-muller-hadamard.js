/* ---------- Reed-Muller RM(1,m) + fast Hadamard decoder ---------- */
// Carrier's decoders so far are all algebraic: syndromes, locator polynomials, Gaussian elimination. The
// first-order Reed-Muller code decodes a completely different way — by a TRANSFORM. RM(1,m) is the
// [2^m, m+1, 2^(m-1)] code: m+1 message bits spread across N = 2^m positions, correcting up to 2^(m-2)-1
// errors. It flew on Mariner 9 to send the first close-up photographs of Mars (RM(1,5), a [32,6,16] code),
// decoded in real time by a hardware "Green Machine" — a fast Hadamard transform.
//
// The trick: a codeword is the sign pattern of a Walsh function, so the received word's Hadamard spectrum
// spikes at the transmitted message. Map received bits y to +/-1, run the fast Hadamard transform (the same
// butterfly as an FFT, O(N log N)), and the single largest-magnitude coefficient names the message: its
// index gives the m linear bits, its sign gives the constant bit. Maximum-likelihood decoding, no algebra.
//
// Self-contained and side-effect free (unique rm* names, no top-level work). A [16,5] instance (m=4) is
// proven in test/reed-muller.mjs to correct EVERY error pattern of weight <= 3, exhaustively. Not wired into
// the wire path; it is the transform-decoding primitive the repo was missing.

// Encode m+1 message bits [a0, a1, ..., am] into a length-2^m codeword. codeword[v] = a0 XOR sum_i a_i*bit_i(v).
function rmEncode(msg, m) {
  const N = 1 << m, cw = new Uint8Array(N);
  for (let v = 0; v < N; v++) {
    let b = msg[0] & 1;
    for (let i = 1; i <= m; i++) if (msg[i] & 1) b ^= (v >> (i - 1)) & 1;
    cw[v] = b;
  }
  return cw;
}

// In-place fast Walsh-Hadamard transform (natural order) on a Float64/number array of length 2^m.
function rmFWHT(a) {
  const N = a.length;
  for (let len = 1; len < N; len <<= 1)
    for (let i = 0; i < N; i += len << 1)
      for (let j = i; j < i + len; j++) {
        const u = a[j], v = a[j + len];
        a[j] = u + v; a[j + len] = u - v;
      }
  return a;
}

// Maximum-likelihood decode of a received length-2^m word (0/1). Returns the recovered [a0..am] message bits.
function rmDecode(recv, m) {
  const N = 1 << m, t = new Array(N);
  for (let v = 0; v < N; v++) t[v] = 1 - 2 * (recv[v] & 1);   // 0 -> +1, 1 -> -1
  rmFWHT(t);
  let best = 0, bestAbs = -1;
  for (let j = 0; j < N; j++) { const av = Math.abs(t[j]); if (av > bestAbs) { bestAbs = av; best = j; } }
  const msg = new Uint8Array(m + 1);
  for (let i = 1; i <= m; i++) msg[i] = (best >> (i - 1)) & 1;
  msg[0] = t[best] < 0 ? 1 : 0;      // positive correlation => constant bit 0; negative => 1
  return msg;
}

// Error-correcting capability of RM(1,m): floor((2^(m-1) - 1) / 2) = 2^(m-2) - 1 for m >= 2.
const rmCapacity = m => (1 << (m - 1)) - 1 >> 1;
// Code parameters [n, k, d] of RM(1,m): length 2^m, k = m+1 message bits, minimum distance 2^(m-1).
const rmParams = m => ({ n: 1 << m, k: m + 1, d: 1 << (m - 1), t: rmCapacity(m) });

// Decode and report how many bit errors were corrected = Hamming distance between the received word and the
// re-encoded maximum-likelihood codeword. Returns { msg, errors }. A count > rmCapacity(m) means the result
// is a nearest-codeword guess beyond the guaranteed-correct radius (the transform always returns some answer).
function rmDecodeErrors(recv, m) {
  const msg = rmDecode(recv, m), cw = rmEncode(msg, m);
  let errors = 0; for (let v = 0; v < cw.length; v++) if ((recv[v] & 1) !== cw[v]) errors++;
  return { msg, errors };
}

// Capacity predicate (matching the rsg*/bch*/hamming*/golay* families): RM(1,m) corrects up to rmCapacity(m)
// = floor((2^(m-1)-1)/2) bit errors. And the IsCodeword predicate: a word is a valid RM(1,m) codeword iff
// decoding and re-encoding reproduces it exactly (zero corrected errors).
const rmCanCorrect = (m, nerr) => nerr >= 0 && nerr <= rmCapacity(m);
const rmIsCodeword = (recv, m) => recv.length === (1 << m) && rmDecodeErrors(recv, m).errors === 0;

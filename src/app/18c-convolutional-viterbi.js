/* ---------- convolutional code + Viterbi decoder ---------- */
// Every error-correcting code in Carrier so far is a BLOCK code — Reed-Solomon, Golay — which protects a
// fixed-size chunk. A convolutional code is the other great family: the encoder is a sliding shift register,
// each input bit smeared across several output bits, and the decoder is the Viterbi algorithm — maximum-
// likelihood sequence estimation by dynamic programming over a trellis. It is the decoder behind deep-space
// telemetry, dial-up modems and GSM, and nothing like it existed here.
//
// This is the textbook rate-1/2, constraint-length-3 code with generator polynomials (7, 5) octal — the one
// in every coding-theory course. Two output bits per input bit; 2^(K-1) = 4 trellis states. The stream is
// zero-terminated (K-1 flush bits) so the trellis starts and ends in state 0, which lets the decoder trace
// back from a known end state. Viterbi finds the single most-likely transmitted bit sequence given the
// (possibly corrupted) received bits, and its surviving path metric is exactly the number of bit errors it
// had to correct.
//
// Self-contained and side-effect free: unique conv*/vit* names, its own trellis built in one IIFE from the
// generators, no top-level work beyond that table. Proven in isolation by test/conv-viterbi.mjs.
const CONV_K = 3;                          // constraint length (register width)
const CONV_G = [0b111, 0b101];             // generator polynomials: 7 and 5 octal, rate 1/2
const CONV_RATE = CONV_G.length;           // output bits per input bit
const CONV_STATES = 1 << (CONV_K - 1);     // 4
const convParity = x => { x ^= x >> 4; x ^= x >> 2; x ^= x >> 1; return x & 1; };

// Trellis: for each (state, input) give the next state and the CONV_RATE output bits. State holds the K-1
// history bits; the generator window is [input, history] (input as the most-significant bit).
const CONV_TRELLIS = (() => {
  const nextState = [], output = [];
  for (let s = 0; s < CONV_STATES; s++) {
    nextState.push([]); output.push([]);
    for (let u = 0; u < 2; u++) {
      const window = (u << (CONV_K - 1)) | s;
      nextState[s][u] = window >> 1;                       // shift: input enters, oldest history bit drops
      output[s][u] = CONV_G.map(g => convParity(window & g));
    }
  }
  return { nextState, output };
})();

// Encode a 0/1 array. Zero-terminated: append K-1 flush bits so the register returns to state 0.
function convEncode(bits) {
  let s = 0; const out = [];
  const step = u => { for (const o of CONV_TRELLIS.output[s][u]) out.push(o); s = CONV_TRELLIS.nextState[s][u]; };
  for (const b of bits) step(b & 1);
  for (let i = 0; i < CONV_K - 1; i++) step(0);
  return out;
}

const convEncodedLength = nInfo => (nInfo + CONV_K - 1) * CONV_RATE;

// Viterbi decode. coded: 0/1 array (hard decisions). nInfo: number of information bits sent. Returns
// { bits, metric } where bits is the recovered nInfo-bit message and metric is the ML path's total Hamming
// distance to the received stream (= number of bit errors corrected on the surviving path).
function convDecode(coded, nInfo) {
  const steps = nInfo + CONV_K - 1;
  if (coded.length !== steps * CONV_RATE) throw new Error(`coded length ${coded.length} != ${steps * CONV_RATE}`);
  const INF = Infinity;
  let pm = new Array(CONV_STATES).fill(INF); pm[0] = 0;    // encoder starts in state 0
  const back = [];                                         // back[t][state] = { prev, u }
  for (let t = 0; t < steps; t++) {
    const rx = coded.slice(t * CONV_RATE, t * CONV_RATE + CONV_RATE);
    const npm = new Array(CONV_STATES).fill(INF), choice = new Array(CONV_STATES).fill(null);
    for (let s = 0; s < CONV_STATES; s++) {
      if (pm[s] === INF) continue;
      for (let u = 0; u < 2; u++) {
        const ns = CONV_TRELLIS.nextState[s][u], exp = CONV_TRELLIS.output[s][u];
        let branch = 0; for (let i = 0; i < CONV_RATE; i++) branch += exp[i] ^ rx[i];   // Hamming metric
        const cand = pm[s] + branch;
        if (cand < npm[ns]) { npm[ns] = cand; choice[ns] = { prev: s, u }; }
      }
    }
    pm = npm; back.push(choice);
  }
  // terminated code => the surviving path must end in state 0
  let state = 0;
  const usEnd = [];
  for (let t = steps - 1; t >= 0; t--) { const c = back[t][state]; usEnd.push(c.u); state = c.prev; }
  usEnd.reverse();
  return { bits: usEnd.slice(0, nInfo), metric: pm[0] };
}

// Free distance of this (7,5) K=3 code = 5 (the standard, well-known value for these generators). Because
// Viterbi is maximum-likelihood, the code corrects any error pattern of weight up to t = floor((dfree-1)/2)
// = 2 anywhere in the terminated stream. test/conv-viterbi.mjs backs this empirically (exhaustive weight-2).
const CONV_FREE_DIST = 5;
const convCapacity = () => (CONV_FREE_DIST - 1) >> 1;
// Capacity predicate (matching the other codes): the free distance guarantees correcting up to
// floor((dfree-1)/2) errors within a span — unlike a block code this is a per-window, not whole-stream,
// guarantee, hence the name. true iff nerr is within that count.
const convCanCorrect = nerr => nerr >= 0 && nerr <= convCapacity();
// true iff `coded` is a clean encoder output for nInfo information bits — the Viterbi ML path matches it
// with zero Hamming distance (metric 0). Completes the IsCodeword family for the convolutional code.
const convIsCodeword = (coded, nInfo) => coded.length === (nInfo + CONV_K - 1) * CONV_RATE && convDecode(coded, nInfo).metric === 0;

// Code-parameter introspection, so a caller can read the rate, generators and guaranteed correction power
// without re-deriving them from the trellis.
function convParams() {
  return {
    K: CONV_K,
    rate: "1/" + CONV_RATE,
    states: CONV_STATES,
    generatorsOctal: CONV_G.map(g => g.toString(8)),
    freeDistance: CONV_FREE_DIST,
    t: convCapacity(),
  };
}

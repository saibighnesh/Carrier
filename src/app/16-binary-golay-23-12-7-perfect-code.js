/* ---------- binary Golay [23,12,7] perfect code ---------- */
// Carrier's CRC-32 DETECTS a mangled part; it can't fix one. Reed-Solomon and the fountain code repair
// whole MISSING parts (erasures) but not a part that arrived with a few characters flipped. This is the
// third kind of protection — forward error CORRECTION of bit errors inside a word — via the binary Golay
// code, one of the only "perfect" codes that exist: its [23,12] codewords pack 2^12 messages so that the
// 2^11 syndromes map one-to-one onto exactly the error patterns of weight <= 3, leaving no slack at all.
// Every received 23-bit word is therefore within distance 3 of exactly one codeword, so any <= 3 flipped
// bits are corrected with certainty. Pure bit arithmetic, additive.
const GOLAY_GEN = 0xC75;                 // generator poly x^11+x^10+x^6+x^5+x^4+x^2+1 (deg 11, 12 bits)
const GOLAY_N = 23, GOLAY_R = 11, GOLAY_MSG_MASK = 0xFFF, GOLAY_SYN_MASK = (1 << GOLAY_R) - 1;
const golayWeight = x => { let c = 0; x >>>= 0; while(x){ c += x & 1; x >>>= 1; } return c; };
// remainder of a 23-bit word modulo the generator polynomial, over GF(2) — the 11-bit syndrome.
function golaySyndrome(word){
  let r = word & 0x7FFFFF;
  for(let i = GOLAY_N - 1; i >= GOLAY_R; i--) if(r & (1 << i)) r ^= GOLAY_GEN << (i - GOLAY_R);
  return r & GOLAY_SYN_MASK;
}
// systematic encode: a 12-bit message becomes [ message(12) | parity(11) ], a valid codeword (syndrome 0).
function golayEncode(msg){
  const data = (msg & GOLAY_MSG_MASK) << GOLAY_R;
  return data | golaySyndrome(data);
}
// Complete coset-leader table: every one of the 2^11 syndromes maps to its unique weight-<=3 error pattern.
// Because the code is perfect, enumerating all patterns of weight 0..3 fills the table exactly once each.
const GOLAY_COSET = (function(){
  const tbl = new Int32Array(1 << GOLAY_R).fill(-1);
  const add = e => { const s = golaySyndrome(e); if(tbl[s] === -1) tbl[s] = e; };
  add(0);
  for(let a = 0; a < GOLAY_N; a++){
    add(1 << a);
    for(let b = a + 1; b < GOLAY_N; b++){
      add((1 << a) | (1 << b));
      for(let c = b + 1; c < GOLAY_N; c++) add((1 << a) | (1 << b) | (1 << c));
    }
  }
  return tbl;
})();
// Decode a (possibly corrupted) 23-bit word: correct up to 3 bit errors and return the message + how many
// bits were fixed. Always succeeds for <= 3 errors (perfect code); more than 3 may alias to a wrong word.
function golayDecode(word){
  const corrected = (word & 0x7FFFFF) ^ GOLAY_COSET[golaySyndrome(word)];
  return { codeword: corrected, msg: (corrected >>> GOLAY_R) & GOLAY_MSG_MASK, errors: golayWeight((word & 0x7FFFFF) ^ corrected) };
}
// Extended Golay [24,12,8] (issue #1017). The perfect [23,12] code has covering radius 3, so a weight-4
// error aliases to a wrong codeword and is silently miscorrected. Appending one overall-parity bit raises
// the minimum distance to 8: still corrects <= 3 errors, but now DETECTS a weight-4 pattern instead of
// miscorrecting it. Layout is [ 23-bit Golay codeword | overall even-parity bit (LSB) ].
function golayEncodeExt(msg){
  const cw = golayEncode(msg);
  return (cw << 1) | (golayWeight(cw) & 1);        // even overall parity in bit 0
}
// Decode 24 bits. The received overall parity equals the TOTAL error weight mod 2, which disambiguates
// whether the 23-bit decoder's claimed error count is the whole story: if their parities disagree, one
// extra bit (the parity bit) was flipped. total <= 3 is corrected; total == 4 is flagged uncorrectable.
function golayDecodeExt(word){
  const r23 = (word >>> 1) & 0x7FFFFF;
  const totalParity = golayWeight(word & 0xFFFFFF) & 1;   // parity over all 24 received bits
  const dec = golayDecode(r23);
  const total = dec.errors + (((dec.errors & 1) !== totalParity) ? 1 : 0);
  return { msg: dec.msg, errors: total, detected: total > 3 };
}
// Code-parameter introspection for both the perfect [23,12,7] code and its extended [24,12,8] form, so a
// caller can read lengths, dimension, distance and correction power without re-deriving them.
function golayParams() {
  return {
    n: GOLAY_N, k: 12, d: 7, t: 3,
    extended: { n: GOLAY_N + 1, k: 12, d: 8, t: 3, detects: 4 },
  };
}

// Capacity predicates, matching the rsg*/bch*/hamming* families. Both the perfect [23,12,7] code and the
// extended [24,12,8] code correct any pattern of weight <= 3; the extended code additionally detects 4.
const golayCanCorrect = nerr => nerr >= 0 && nerr <= 3;
const golayExtCanDetect = nerr => nerr >= 0 && nerr <= 4;
// true iff the low 23 bits form a valid Golay codeword (zero syndrome) — the IsCodeword predicate for this
// code, matching hammingIsCodeword / bchIsCodeword / ldpcIsCodeword.
const golayIsCodeword = word => golaySyndrome(word & 0x7FFFFF) === 0;


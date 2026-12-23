/* ---------- Hamming SEC-DED (single-error-correct, double-error-detect) ---------- */
// The workhorse of ECC memory, in a text carrier. A Hamming(n=2^m-1, k=n-m) code places m parity bits at
// the power-of-two positions; each checks the data bits whose 1-based position has that parity's weight, so
// the syndrome (XOR of the set bit positions) names the single flipped bit outright — no search. Adding one
// overall-parity bit (the "extended" code, SECDED) lifts the minimum distance 3 -> 4: it still corrects any
// single error AND now flags any double error as uncorrectable instead of silently miscorrecting it.
// Self-contained: operates on plain 0/1 bit arrays, depends on nothing in other fragments. Not wired into
// the send path — this is a correctness core other code can build on (see hammingParams for the geometry).

// --- plain Hamming(2^m-1, 2^m-1-m), m>=2: corrects any single bit error ---
function hammingEncode(dataBits, m) {
  const n = (1 << m) - 1, k = n - m;
  if (dataBits.length !== k) throw new Error(`hamming(${n},${k}): need ${k} data bits, got ${dataBits.length}`);
  const code = new Array(n + 1).fill(0);   // code[1..n]; code[0] unused here (used by the extended code)
  // scatter data into the non-power-of-two positions, in order
  let di = 0;
  for (let pos = 1; pos <= n; pos++) if (pos & (pos - 1)) code[pos] = dataBits[di++] & 1;
  // each parity bit at position 2^i = XOR of every data position whose index has bit i set
  for (let i = 0; i < m; i++) {
    const p = 1 << i;
    let x = 0;
    for (let pos = 1; pos <= n; pos++) if ((pos & (pos - 1)) && (pos & p)) x ^= code[pos];
    code[p] = x;
  }
  return code.slice(1);   // 1-based -> 0-based array of length n
}

// syndrome = XOR of the 1-based positions of all set bits; 0 means no detectable single error, else it is
// exactly the position to flip. Returns the corrected data bits and whether a correction was applied.
function hammingDecode(codeBits, m) {
  const n = (1 << m) - 1;
  if (codeBits.length !== n) throw new Error(`hamming(${n}): need ${n} code bits, got ${codeBits.length}`);
  const c = [0, ...codeBits.map(b => b & 1)];   // to 1-based
  let syn = 0;
  for (let pos = 1; pos <= n; pos++) if (c[pos]) syn ^= pos;
  let corrected = false;
  if (syn >= 1 && syn <= n) { c[syn] ^= 1; corrected = true; }
  const data = [];
  for (let pos = 1; pos <= n; pos++) if (pos & (pos - 1)) data.push(c[pos]);
  return { data, corrected, syndrome: syn };
}

// --- extended Hamming (SECDED): one overall-parity bit, stored at the front (index 0) ---
function secdedEncode(dataBits, m) {
  const body = hammingEncode(dataBits, m);           // length n = 2^m-1
  const overall = body.reduce((a, b) => a ^ b, 0);   // even parity over the whole Hamming word
  return [overall, ...body];                          // length n+1
}

// Four cases from (inner syndrome, overall parity): clean / single-error-correct / parity-bit error /
// double-error-detect. `ok` is false only for the detected-but-uncorrectable double error.
function secdedDecode(codeBits, m) {
  const n = (1 << m) - 1;
  if (codeBits.length !== n + 1) throw new Error(`secded(${n + 1}): need ${n + 1} bits, got ${codeBits.length}`);
  const overall = codeBits[0] & 1;
  const body = codeBits.slice(1).map(b => b & 1);
  let syn = 0;
  for (let pos = 1; pos <= n; pos++) if (body[pos - 1]) syn ^= pos;
  const parityNow = (overall ^ body.reduce((a, b) => a ^ b, 0)) & 1;   // overall-parity check across all n+1 bits
  const data = (c => { const d = []; for (let pos = 1; pos <= n; pos++) if (pos & (pos - 1)) d.push(c[pos - 1]); return d; });
  if (syn === 0 && parityNow === 0) return { data: data(body), status: "clean", corrected: false, ok: true };
  if (parityNow === 1) {                        // odd overall parity => an odd number of errors: treat as single
    if (syn >= 1 && syn <= n) body[syn - 1] ^= 1;   // flip the inner bit the syndrome names (syn===0 => the overall bit erred; body already right)
    return { data: data(body), status: "corrected", corrected: true, ok: true };
  }
  // even overall parity but non-zero syndrome => an even number of errors (>=2): detectable, not correctable
  return { data: data(body), status: "double", corrected: false, ok: false };
}

// Codeword-validity predicates, completing the IsCodeword family (bchIsCodeword / ldpcIsCodeword). A plain
// Hamming word is valid when its syndrome (XOR of set-bit positions) is zero; the extended word additionally
// needs even overall parity across all n+1 bits.
function hammingIsCodeword(codeBits, m) {
  const n = (1 << m) - 1;
  if (codeBits.length !== n) return false;
  let syn = 0;
  for (let pos = 1; pos <= n; pos++) if (codeBits[pos - 1]) syn ^= pos;
  return syn === 0;
}
function secdedIsCodeword(codeBits, m) {
  const n = (1 << m) - 1;
  if (codeBits.length !== n + 1) return false;
  const body = codeBits.slice(1);
  if (!hammingIsCodeword(body, m)) return false;
  return (codeBits[0] ^ body.reduce((a, b) => a ^ b, 0)) === 0;   // overall parity even
}

// Capacity predicates, matching the rsg*/bch* families. Plain Hamming is single-error-correcting; the
// extended (SECDED) code corrects one and detects two. These answer "is a weight-`nerr` pattern handled?"
const hammingCanCorrect = nerr => nerr >= 0 && nerr <= 1;
const secdedCanCorrect = nerr => nerr >= 0 && nerr <= 1;
const secdedCanDetect = nerr => nerr >= 0 && nerr <= 2;

// Geometry of the code, for callers/tests: block lengths, dimension, minimum distances and the guarantees.
function hammingParams(m) {
  const n = (1 << m) - 1, k = n - m;
  return { m, n, k, dmin: 3, correct: 1, detect: 1, rate: k / n,
           extended: { n: n + 1, k, dmin: 4, correct: 1, detect: 2, rate: k / (n + 1) } };
}

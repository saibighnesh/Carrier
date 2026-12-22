/* ---------- BCH codes (binary, GF(2^m), Berlekamp-Massey + Chien) ---------- */
// Binary BCH generalises Hamming to many errors: a primitive BCH(n=2^m-1, k, t) corrects any t bit errors,
// guaranteed, with designed distance 2t+1. The generator is the product of (x+α^e) over the cyclotomic
// closure of the roots α^1..α^(2t); because those exponents are closed under doubling, the product lands
// back in GF(2) and the code is binary. Decoding is the classic chain: syndromes S_j=r(α^j), Berlekamp-
// Massey for the error-locator σ, Chien search for its roots (the error positions), and — being binary —
// every error value is 1, so Forney reduces to a flip. Self-contained: builds its own GF(2^m) tables and
// depends on no other fragment. A correctness core, not wired into the send path.

// primitive polynomials (as bit masks incl. the leading term) for m = 3..8
const BCH_PRIM = { 3: 0b1011, 4: 0b10011, 5: 0b100101, 6: 0b1000011, 7: 0b10001001, 8: 0b100011101 };

function bchField(m) {
  const prim = BCH_PRIM[m];
  if (!prim) throw new Error(`BCH: no primitive polynomial for m=${m}`);
  const n = (1 << m) - 1;
  const exp = new Array(2 * n), log = new Array(n + 1);
  let x = 1;
  for (let i = 0; i < n; i++) { exp[i] = x; log[x] = i; x <<= 1; if (x & (1 << m)) x ^= prim; }
  for (let i = 0; i < n; i++) exp[n + i] = exp[i];   // wrap, so exp[i] is safe for i in [0, 2n)
  const mul = (a, b) => (a === 0 || b === 0) ? 0 : exp[(log[a] + log[b]) % n];
  const inv = a => exp[(n - log[a]) % n];
  return { m, n, exp, log, mul, inv };
}

// Build the generator polynomial for designed distance 2t+1, as a GF(2) bit array (LSB = constant term).
// Returns { gen: number[0/1], genDeg, k }. genDeg = n-k is the cyclotomic closure size of {1..2t}.
// The designed roots α^1..α^(2t), closed under doubling (conjugates): this set's size is exactly n-k, so
// genDeg and k are known without multiplying out the generator polynomial.
function bchRoots(F, t) {
  const n = F.n, roots = new Set();
  for (let j = 1; j <= 2 * t; j++) { let e = j % n; while (!roots.has(e)) { roots.add(e); e = (e * 2) % n; } }
  return roots;
}
const bchGenDeg = (F, t) => bchRoots(F, t).size;   // n-k, the generator degree / parity length

function bchGenerator(F, t) {
  const n = F.n;
  const roots = bchRoots(F, t);
  // g(x) = product over e in roots of (x + α^e), computed over GF(2^m)
  let g = [1];   // coefficients as GF elements, g[i] = coeff of x^i
  for (const e of roots) {
    const a = F.exp[e];
    const ng = new Array(g.length + 1).fill(0);
    for (let i = 0; i < g.length; i++) { ng[i + 1] ^= g[i]; ng[i] ^= F.mul(g[i], a); }
    g = ng;
  }
  const gen = g.map(c => { if (c !== 0 && c !== 1) throw new Error("BCH generator not binary"); return c & 1; });
  return { gen, genDeg: gen.length - 1, k: n - (gen.length - 1) };
}

// Systematic encode: codeword[i] is the coeff of x^i, length n. c = m·x^r + (m·x^r mod g) over GF(2).
function bchEncode(msgBits, F, t) {
  const { gen, genDeg, k } = bchGenerator(F, t);
  if (msgBits.length !== k) throw new Error(`BCH(${F.n},${k}): need ${k} message bits, got ${msgBits.length}`);
  const n = F.n, c = new Array(n).fill(0);
  for (let i = 0; i < k; i++) c[genDeg + i] = msgBits[i] & 1;   // message in the high positions
  // remainder of c by g over GF(2), long division from the top
  const rem = c.slice();
  for (let i = n - 1; i >= genDeg; i--) {
    if (rem[i]) for (let j = 0; j <= genDeg; j++) rem[i - genDeg + j] ^= gen[j];
  }
  for (let i = 0; i < genDeg; i++) c[i] = rem[i];   // parity in the low positions
  return c;
}

function bchSyndromes(codeBits, F, t) {
  const n = F.n, S = new Array(2 * t);
  let any = false;
  for (let j = 1; j <= 2 * t; j++) {
    let s = 0;
    for (let i = 0; i < n; i++) if (codeBits[i]) s ^= F.exp[(j * i) % n];
    S[j - 1] = s; if (s) any = true;
  }
  return { S, any };
}

// Berlekamp-Massey over GF(2^m): returns the error-locator polynomial σ (GF elements, σ[0]=1).
function bchBerlekampMassey(S, F) {
  let sigma = [1], B = [1], L = 0, m = 1, b = 1;
  for (let nn = 0; nn < S.length; nn++) {
    let delta = S[nn];
    for (let i = 1; i <= L; i++) delta ^= F.mul(sigma[i] || 0, S[nn - i]);
    if (delta === 0) { m++; }
    else if (2 * L <= nn) {
      const T = sigma.slice();
      const coef = F.mul(delta, F.inv(b));
      const shifted = new Array(m).fill(0).concat(B.map(x => F.mul(coef, x)));
      const len = Math.max(sigma.length, shifted.length);
      sigma = Array.from({ length: len }, (_, i) => (sigma[i] || 0) ^ (shifted[i] || 0));
      L = nn + 1 - L; B = T; b = delta; m = 1;
    } else {
      const coef = F.mul(delta, F.inv(b));
      const shifted = new Array(m).fill(0).concat(B.map(x => F.mul(coef, x)));
      const len = Math.max(sigma.length, shifted.length);
      sigma = Array.from({ length: len }, (_, i) => (sigma[i] || 0) ^ (shifted[i] || 0));
      m++;
    }
  }
  return { sigma, L };
}

// Chien search: positions i in [0,n) where σ(α^-i) = 0 are the error locations.
function bchChien(sigma, F) {
  const n = F.n, pos = [];
  for (let i = 0; i < n; i++) {
    let sum = 0;
    for (let d = 0; d < sigma.length; d++) if (sigma[d]) sum ^= F.exp[(F.log[sigma[d]] + (d * (n - i)) % n) % n];
    if (sum === 0) pos.push(i);
  }
  return pos;
}

// Decode: correct up to t bit errors. Returns { code, msg, corrected, errors, ok }. ok=false when the error
// pattern is beyond t (locator degree and root count disagree, or a root falls outside the block).
function bchDecode(codeBits, F, t) {
  // genDeg/k from the closure size — no need to multiply out the generator polynomial on every decode
  const n = F.n, genDeg = bchGenDeg(F, t), k = n - genDeg;
  const out = codeBits.slice();
  const { S, any } = bchSyndromes(out, F, t);
  const msgOf = c => c.slice(genDeg, genDeg + k);
  if (!any) return { code: out, msg: msgOf(out), corrected: false, errors: [], ok: true };
  const { sigma, L } = bchBerlekampMassey(S, F);
  const pos = bchChien(sigma, F);
  if (pos.length !== L || L === 0) return { code: out, msg: msgOf(out), corrected: false, errors: [], ok: false };
  for (const p of pos) out[p] ^= 1;
  // verify: a true <=t error pattern now has all-zero syndromes
  if (bchSyndromes(out, F, t).any) return { code: codeBits.slice(), msg: msgOf(codeBits), corrected: false, errors: [], ok: false };
  return { code: out, msg: msgOf(out), corrected: true, errors: pos.sort((a, b) => a - b), ok: true };
}

function bchParams(m, t) {
  const F = bchField(m), { k, genDeg } = bchGenerator(F, t);
  return { m, n: F.n, k, t, dmin: 2 * t + 1, genDeg, rate: k / F.n };
}

// Capacity predicates, matching the classic-RS family (rsgCapacity / rsgCanCorrect). A binary BCH designed
// for t corrects any error pattern of weight <= t, guaranteed. bchCapacity is that t; bchCanCorrect answers
// whether a given error weight is within it.
const bchCapacity = t => t;
const bchCanCorrect = (t, errors) => errors >= 0 && errors <= t;
// true iff codeBits is a valid codeword: every designed syndrome S_1..S_2t is zero. Short-circuits on the
// first non-zero. Parallels ldpcIsCodeword.
function bchIsCodeword(codeBits, F, t) {
  const n = F.n;
  for (let j = 1; j <= 2 * t; j++) {
    let s = 0;
    for (let i = 0; i < n; i++) if (codeBits[i]) s ^= F.exp[(j * i) % n];
    if (s) return false;
  }
  return true;
}

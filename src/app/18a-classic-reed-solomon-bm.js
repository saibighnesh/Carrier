/* ---------- classic Reed-Solomon (errors-and-erasures, GF(2^6)) ---------- */
// The repo's other Reed-Solomon (above) is a Cauchy MDS *erasure* code: it rebuilds parts the receiver
// already knows are MISSING. It cannot touch a part that arrived CORRUPTED — a chunk whose characters were
// silently mangled in transit (a chat that "helpfully" rewrites a run of symbols, a copy-paste that drops a
// character and shifts the rest). Detecting and fixing those needs a classic generator-polynomial
// Reed-Solomon with a syndrome decoder, which is a different machine entirely, so it lives here as its own
// self-contained codec rather than bolted onto the Cauchy path (whose tests must stay exactly as they are).
//
// This is textbook RS over GF(2^6): the same 64-element field as the Base64 wire (so a symbol is one Base64
// character), primitive polynomial x^6 + x + 1, generator a = 2, first consecutive root a^0. With `nsym`
// parity symbols it corrects any v symbol errors and e erasures with 2v + e <= nsym, and detects more. The
// decoder is the standard pipeline — syndromes, Forney-modified syndromes for erasures, Berlekamp-Massey
// for the error locator, Chien search for the roots, Forney's algorithm for the magnitudes.
//
// Self-contained on purpose: its own field tables (RSG_*), no reference to the Cauchy code's globals, no
// top-level work beyond building the tables. Nothing here runs until called.
const RSG_POLY = 0x43, RSG_ORDER = 64, RSG_N = RSG_ORDER - 1;   // GF(2^6): x^6 + x + 1
const RSG_EXP = new Uint8Array(2 * RSG_ORDER), RSG_LOG = new Uint8Array(RSG_ORDER);
(() => { let x = 1;
  for (let i = 0; i < RSG_N; i++) { RSG_EXP[i] = x; RSG_LOG[x] = i; x <<= 1; if (x & RSG_ORDER) x ^= RSG_POLY; }
  for (let i = RSG_N; i < 2 * RSG_ORDER; i++) RSG_EXP[i] = RSG_EXP[i - RSG_N];   // doubled so a+b never overflows the index
})();
const rsgMul = (a, b) => (a === 0 || b === 0) ? 0 : RSG_EXP[RSG_LOG[a] + RSG_LOG[b]];
const rsgDiv = (a, b) => { if (b === 0) throw new Error("GF divide by zero"); return a === 0 ? 0 : RSG_EXP[(RSG_LOG[a] + RSG_N - RSG_LOG[b]) % RSG_N]; };
const rsgPow = (a, n) => { const m = ((n % RSG_N) + RSG_N) % RSG_N; return a === 0 ? 0 : RSG_EXP[(RSG_LOG[a] * m) % RSG_N]; };
const rsgInv = a => RSG_EXP[(RSG_N - RSG_LOG[a]) % RSG_N];

// --- polynomials are plain arrays, most-significant coefficient first ---
function rsgPolyMul(p, q) {
  const r = new Array(p.length + q.length - 1).fill(0);
  for (let i = 0; i < p.length; i++) if (p[i]) for (let j = 0; j < q.length; j++) r[i + j] ^= rsgMul(p[i], q[j]);
  return r;
}
const rsgPolyEval = (p, x) => { let y = 0; for (let i = 0; i < p.length; i++) y = rsgMul(y, x) ^ p[i]; return y; };   // Horner
const rsgPolyScale = (p, s) => p.map(c => rsgMul(c, s));
function rsgPolyAdd(p, q) {   // XOR add, aligned on the least-significant end
  const r = new Array(Math.max(p.length, q.length)).fill(0);
  for (let i = 0; i < p.length; i++) r[i + r.length - p.length] = p[i];
  for (let i = 0; i < q.length; i++) r[i + r.length - q.length] ^= q[i];
  return r;
}

// generator g(x) = prod_{i=0}^{nsym-1} (x - a^i)
function rsgGenerator(nsym) {
  let g = [1];
  for (let i = 0; i < nsym; i++) g = rsgPolyMul(g, [1, rsgPow(2, i)]);
  return g;
}

// Systematic encode: append nsym parity symbols so the whole codeword is divisible by g(x).
function rsgEncode(msg, nsym) {
  if (msg.length + nsym > RSG_N) throw new Error(`message too long: ${msg.length}+${nsym} > ${RSG_N}`);
  const gen = rsgGenerator(nsym);
  const out = Array.from(msg).concat(new Array(nsym).fill(0));
  // polynomial long division, keeping only the remainder (the parity)
  for (let i = 0; i < msg.length; i++) {
    const coef = out[i];
    if (coef !== 0) for (let j = 1; j < gen.length; j++) out[i + j] ^= rsgMul(gen[j], coef);
  }
  const parity = out.slice(msg.length);
  return Array.from(msg).concat(parity);
}

const rsgSyndromes = (r, nsym) => { const s = new Array(nsym); for (let i = 0; i < nsym; i++) s[i] = rsgPolyEval(r, rsgPow(2, i)); return s; };
const rsgSyndromesAllZero = s => s.every(v => v === 0);
// true iff `r` is a valid codeword for `nsym` parity symbols (all syndromes zero), completing the
// IsCodeword family (hamming/bch/ldpc/golay) for the symbol-level RS code.
const rsgIsCodeword = (r, nsym) => rsgSyndromesAllZero(rsgSyndromes(r, nsym));

// erasure/errata locator from known positions, given as a^coef (coef = N-1-index ... caller supplies a^coef).
function rsgErrataLocator(coefPositions) {
  let e = [1];
  for (const p of coefPositions) e = rsgPolyMul(e, rsgPolyAdd([1], [rsgPow(2, p), 0]));
  return e;
}

// Forney syndromes: fold the known erasures out of the syndromes so Berlekamp-Massey only hunts for the
// unknown-location errors.
function rsgForneySyndromes(synd, erasePos, n) {
  const erasePow = erasePos.map(p => n - 1 - p);
  let fsynd = synd.slice();
  for (const p of erasePow) {
    const x = rsgPow(2, p);
    for (let i = 0; i < fsynd.length - 1; i++) fsynd[i] = rsgMul(fsynd[i], x) ^ fsynd[i + 1];
  }
  return fsynd;
}

// Berlekamp-Massey: find the error locator polynomial from the (Forney) syndromes.
function rsgErrorLocator(synd, nsym, eraseCount = 0) {
  let errLoc = [1], oldLoc = [1];
  // errLoc grows by at most one per step, so its degree never exceeds i: the synd[i - j] index below stays
  // in range without the leading-zero syndrome padding some references carry.
  for (let i = 0; i < nsym - eraseCount; i++) {
    let delta = synd[i];
    for (let j = 1; j < errLoc.length; j++) delta ^= rsgMul(errLoc[errLoc.length - 1 - j], synd[i - j]);
    oldLoc = oldLoc.concat([0]);
    if (delta !== 0) {
      if (oldLoc.length > errLoc.length) {
        let newLoc = rsgPolyScale(oldLoc, delta);
        oldLoc = rsgPolyScale(errLoc, rsgInv(delta));
        errLoc = newLoc;
      }
      errLoc = rsgPolyAdd(errLoc, rsgPolyScale(oldLoc, delta));
    }
  }
  while (errLoc.length && errLoc[0] === 0) errLoc.shift();
  const errs = errLoc.length - 1;
  if ((errs - eraseCount) * 2 + eraseCount > nsym) return null;   // too many errors to locate
  return errLoc;
}

// Chien search: the error positions are the codeword indices whose a^(N-1-index) is a root of the locator.
function rsgFindErrors(errLoc, n) {
  const errs = errLoc.length - 1, pos = [];
  for (let i = 0; i < n; i++) if (rsgPolyEval(errLoc, rsgPow(2, i)) === 0) pos.push(n - 1 - i);
  return pos.length === errs ? pos : null;   // couldn't find as many roots as the locator's degree -> fail
}

// Forney's algorithm: solve for the error magnitudes and XOR them back into the received word.
function rsgCorrectErrata(r, synd, errPos) {
  const coefPos = errPos.map(p => r.length - 1 - p);
  const errLoc = rsgErrataLocator(coefPos);                  // errata locator Lambda, most-significant-first
  // error evaluator Omega(x) = (Lambda(x) * S(x)) mod x^nsym. S(x) most-significant-first is synd reversed;
  // "mod x^nsym" = keep the low nsym coefficients, which are the LAST nsym entries of the MSB-first product.
  const revSynd = synd.slice().reverse();
  const prod = rsgPolyMul(revSynd, errLoc);
  const errEval = prod.slice(Math.max(0, prod.length - synd.length));
  const Xs = coefPos.map(p => rsgPow(2, p));
  const out = r.slice();
  for (let i = 0; i < Xs.length; i++) {
    const Xi = Xs[i], XiInv = rsgInv(Xi);
    // Forney (fcr = 0): magnitude = Omega(Xi^-1) / Lambda'(Xi^-1). The standard identity
    // Lambda'(Xi^-1) = Xi * prod_{j!=i}(1 - Xi^-1 Xj) makes the Xi factors cancel the X^(1-fcr) numerator
    // term, so the magnitude is simply Omega(Xi^-1) divided by that product.
    let denom = 1;
    for (let j = 0; j < Xs.length; j++) if (j !== i) denom = rsgMul(denom, 1 ^ rsgMul(XiInv, Xs[j]));
    const mag = rsgDiv(rsgPolyEval(errEval, XiInv), denom);
    out[errPos[i]] ^= mag;
  }
  return out;
}

// --- capacity predicates: a caller (e.g. a parity planner) can size nsym up front instead of re-deriving
// the bound by hand. With nsym parity symbols the code corrects v errors and e erasures iff 2v + e <= nsym.
// rsgCapacity is the pure-error ceiling floor(nsym/2); rsgMaxErrors is the errors still correctable once
// `erasures` positions are already known bad; rsgCanCorrect answers the full mixed question.
const rsgCapacity = nsym => nsym >> 1;
const rsgMaxErrors = (nsym, erasures = 0) => Math.max(0, Math.floor((nsym - erasures) / 2));
const rsgCanCorrect = (nsym, errors, erasures = 0) =>
  errors >= 0 && erasures >= 0 && 2 * errors + erasures <= nsym;

// Code-parameter introspection for an (n = RSG_N, k = RSG_N - nsym) shortened RS code over GF(2^6): symbol
// width, field size, block/message lengths, minimum distance (nsym + 1, MDS), and correction power.
function rsgParams(nsym) {
  return {
    symbolBits: 6, order: RSG_ORDER, n: RSG_N, nsym,
    k: RSG_N - nsym,
    d: nsym + 1,                 // MDS: minimum distance = nsym + 1
    t: rsgCapacity(nsym),        // pure-error correction capability
    erasureCapacity: nsym,       // erasures correctable with no errors
  };
}

// Full errors-and-erasures decode. r: codeword symbols (array). nsym: parity count. erasePos: known-bad
// indices (optional). Returns { msg, codeword, errPos, ok } or { ok:false } when it can't be solved/verified.
function rsgDecode(r, nsym, erasePos = []) {
  r = Array.from(r);
  if (r.length > RSG_N) return { ok: false };
  for (const p of erasePos) if (p < 0 || p >= r.length) return { ok: false };
  const work = r.slice();
  for (const p of erasePos) work[p] = 0;   // blank erasures so they don't bias the syndromes with stale symbols

  let synd = rsgSyndromes(work, nsym);
  if (rsgSyndromesAllZero(synd)) {   // nothing wrong (beyond blanked erasures that were already 0-consistent)
    const msg0 = work.slice(0, work.length - nsym);
    return { ok: true, msg: msg0, codeword: work, errPos: [] };
  }
  const fsynd = rsgForneySyndromes(synd, erasePos, r.length);
  const errLoc = rsgErrorLocator(fsynd, nsym, erasePos.length);
  if (!errLoc) return { ok: false };
  const errPos = rsgFindErrors(errLoc.slice().reverse(), r.length);
  if (!errPos) return { ok: false };

  const allPos = erasePos.concat(errPos.filter(p => !erasePos.includes(p)));
  if (!rsgCanCorrect(nsym, allPos.length - erasePos.length, erasePos.length)) return { ok: false };
  const corrected = rsgCorrectErrata(work, synd, allPos);
  // verify: a real correction leaves zero syndromes
  if (!rsgSyndromesAllZero(rsgSyndromes(corrected, nsym))) return { ok: false };
  return { ok: true, msg: corrected.slice(0, corrected.length - nsym), codeword: corrected, errPos: allPos.slice().sort((a, b) => a - b) };
}

/* ---------- Shamir secret sharing over GF(256) ---------- */
// Encryption answers "who holds the password?". This answers a different question: split the payload into
// n shares so that ANY k of them rebuild it exactly and any k-1 reveal NOTHING — information-theoretically,
// not merely "computationally hard". Hand three friends a share each, keep none yourself, and any two can
// recover the image while any one learns zero. The maths is Shamir's 1979 scheme: treat each secret byte as
// the constant term of a random degree-(k-1) polynomial over the finite field GF(2^8), hand out its value
// at x=1..n, and recover the constant by Lagrange interpolation back to x=0. Pure field arithmetic, additive.

// GF(2^8) with the AES reduction polynomial 0x11b, generator 3. exp/log tables make multiply/divide O(1).
const GF256_EXP = new Uint8Array(512), GF256_LOG = new Uint8Array(256);
(function(){
  const xtime = v => ((v << 1) ^ ((v & 0x80) ? 0x1b : 0)) & 0xff;
  let x = 1;
  for(let i = 0; i < 255; i++){ GF256_EXP[i] = x; GF256_LOG[x] = i; x ^= xtime(x); }   // x *= 3
  for(let i = 255; i < 512; i++) GF256_EXP[i] = GF256_EXP[i - 255];                     // wrap, so a+b never overflows
})();
const gf256Mul = (a, b) => (a && b) ? GF256_EXP[GF256_LOG[a] + GF256_LOG[b]] : 0;
function gf256Div(a, b){ if(!b) throw new Error("GF(256) divide by zero"); return a ? GF256_EXP[(GF256_LOG[a] - GF256_LOG[b] + 255) % 255] : 0; }
// Evaluate a polynomial (coeffs[0] = constant term) at x, by Horner's method over GF(256).
function gf256EvalPoly(coeffs, x){ let y = 0; for(let i = coeffs.length - 1; i >= 0; i--) y = gf256Mul(y, x) ^ coeffs[i]; return y; }

const shamirByteRng = () => {
  const a = new Uint8Array(1);
  if(globalThis.crypto && crypto.getRandomValues) crypto.getRandomValues(a); else a[0] = Math.floor(Math.random() * 256);
  return a[0];
};
// Split `secret` into n shares, any k of which reconstruct it. Each share is { x, data } with a distinct
// non-zero x in 1..n. rng() yields a random byte (injectable so a test is deterministic).
function shamirSplit(secret, n, k, rng = shamirByteRng){
  if(!(k >= 1 && k <= n && n <= 255)) throw new Error("need 1 <= k <= n <= 255");
  const shares = [];
  for(let x = 1; x <= n; x++) shares.push({ x, data: new Uint8Array(secret.length) });
  const coeffs = new Uint8Array(k);
  for(let b = 0; b < secret.length; b++){
    coeffs[0] = secret[b];
    for(let i = 1; i < k; i++) coeffs[i] = rng() & 0xff;     // fresh random polynomial per byte
    for(const s of shares) s.data[b] = gf256EvalPoly(coeffs, s.x);
  }
  return shares;
}
// Recover the secret from >= k shares, by Lagrange interpolation at x=0: secret = Σ_i y_i · Π_{j≠i} x_j/(x_i⊕x_j).
// (In GF(2^n), subtraction is XOR and negation is identity, so 0 - x_j == x_j and x_i - x_j == x_i ⊕ x_j.)
function shamirCombine(shares){
  if(!shares.length) throw new Error("no shares");
  const xs = shares.map(s => s.x);
  if(new Set(xs).size !== xs.length) throw new Error("shares must have distinct x");
  const len = shares[0].data.length;
  const out = new Uint8Array(len);
  for(let b = 0; b < len; b++){
    let secret = 0;
    for(let i = 0; i < shares.length; i++){
      let num = 1, den = 1;
      for(let j = 0; j < shares.length; j++){ if(i === j) continue; num = gf256Mul(num, xs[j]); den = gf256Mul(den, xs[i] ^ xs[j]); }
      secret ^= gf256Mul(shares[i].data[b], gf256Div(num, den));
    }
    out[b] = secret;
  }
  return out;
}

// Parameter introspection for an (n, k) threshold scheme over GF(256): field size, the share ceiling, the
// random polynomial's degree (k-1), and the secrecy threshold — the most shares that still reveal nothing.
function shamirParams(n, k) {
  return { n, k, field: 256, maxShares: 255, polyDegree: k - 1, secrecyThreshold: k - 1 };
}

// Configuration + reconstruction guards, so a caller can validate before splitting or combining. A valid
// (n,k) needs 1 <= k <= n <= 255 (GF(256) has 255 non-zero evaluation points). Reconstruction needs at
// least k shares — fewer reveal nothing about the secret (that is the whole point of the threshold).
const shamirIsValidConfig = (n, k) => Number.isInteger(n) && Number.isInteger(k) && k >= 1 && k <= n && n <= 255;
const shamirCanReconstruct = (nShares, k) => nShares >= k;


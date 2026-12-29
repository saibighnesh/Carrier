/* ---------- Number-Theoretic Transform (NTT) — exact FFT over a prime field ---------- */
// An FFT done in modular arithmetic instead of complex floats: no rounding, exact integer convolution. It is
// the transform modern lattice cryptography (Kyber/Dilithium) uses to multiply polynomials fast. Here it does
// O(n log n) exact convolution of small-integer sequences. Field is the Fermat prime 65537 (= 2^16 + 1), whose
// multiplicative group has order 2^16 so transforms up to length 65536 exist; 3 is a primitive root. Every
// product stays < 65537^2 < 2^53, so plain doubles are exact — no BigInt. Self-contained; not wired into send.

const NTT_MOD = 65537, NTT_ROOT = 3;

const nttPow = (b, e) => { let r = 1; b %= NTT_MOD; while (e > 0) { if (e & 1) r = (r * b) % NTT_MOD; b = (b * b) % NTT_MOD; e >>>= 1; } return r; };
const nttInv = a => nttPow(((a % NTT_MOD) + NTT_MOD) % NTT_MOD, NTT_MOD - 2);   // Fermat inverse

// In-place iterative Cooley-Tukey over Z_65537. n must be a power of two dividing 2^16. invert runs the inverse
// transform (conjugate root + scale by n^-1). Mutates and returns a.
function nttTransform(a, invert) {
  const n = a.length;
  if (n & (n - 1)) throw new Error("ntt: length must be a power of two");
  for (let i = 1, j = 0; i < n; i++) {   // bit-reversal permutation
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { const t = a[i]; a[i] = a[j]; a[j] = t; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    let w = nttPow(NTT_ROOT, (NTT_MOD - 1) / len);
    if (invert) w = nttInv(w);
    for (let i = 0; i < n; i += len) {
      let wn = 1;
      for (let k = 0; k < len >> 1; k++) {
        const u = a[i + k], v = (a[i + k + (len >> 1)] * wn) % NTT_MOD;
        a[i + k] = (u + v) % NTT_MOD;
        a[i + k + (len >> 1)] = (u - v + NTT_MOD) % NTT_MOD;
        wn = (wn * w) % NTT_MOD;
      }
    }
  }
  if (invert) { const ninv = nttInv(n); for (let i = 0; i < n; i++) a[i] = (a[i] * ninv) % NTT_MOD; }
  return a;
}

const nttForward = a => nttTransform(Int32Array.from(a, x => ((x % NTT_MOD) + NTT_MOD) % NTT_MOD), false);
const nttInverse = a => nttTransform(Int32Array.from(a), true);

// Exact linear convolution (polynomial product) of two small-integer sequences via NTT. Result length
// p.length + q.length - 1; every output coefficient is correct modulo 65537 (and exact when it fits the field).
function nttConvolve(p, q) {
  const out = p.length + q.length - 1;
  let n = 1; while (n < out) n <<= 1;
  const fa = new Int32Array(n), fb = new Int32Array(n);
  for (let i = 0; i < p.length; i++) fa[i] = ((p[i] % NTT_MOD) + NTT_MOD) % NTT_MOD;
  for (let i = 0; i < q.length; i++) fb[i] = ((q[i] % NTT_MOD) + NTT_MOD) % NTT_MOD;
  nttTransform(fa, false); nttTransform(fb, false);
  for (let i = 0; i < n; i++) fa[i] = (fa[i] * fb[i]) % NTT_MOD;
  nttTransform(fa, true);
  return Array.from(fa.subarray(0, out));
}

const nttParams = () => ({ mod: NTT_MOD, root: NTT_ROOT, maxLength: 65536, exact: true });

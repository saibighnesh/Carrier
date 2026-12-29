/* ---------- HyperLogLog — probabilistic distinct-count in tiny fixed memory ---------- */
// Counts how many DISTINCT items a stream held, using a fixed array of m = 2^b small registers instead of
// storing the items. Each item is hashed; the first b bits pick a register, and the register keeps the largest
// "position of the leftmost 1-bit" seen in the rest of the hash. Rare long runs of leading zeros are a proxy
// for how many distinct values were hashed, and a harmonic mean across registers (with a bias constant) turns
// that into an estimate with ~1.04/sqrt(m) relative error — e.g. ~0.8% at b=14 in ~16 KB. A deterministic
// avalanche hash makes it reproducible. Self-contained; operates on byte arrays; not wired into the send path.

const HLL_HASH_BITS = 32;

// 32-bit avalanche hash (FNV-1a seed + MurmurHash3 finalizer) — strong bit mixing so leading-zero runs are
// well-distributed, which is what HyperLogLog's accuracy depends on.
function hllHash(bytes) {
  let h = 0x811c9dc5 >>> 0;
  for (let i = 0; i < bytes.length; i++) { h = (h ^ bytes[i]) >>> 0; h = Math.imul(h, 0x01000193) >>> 0; }
  h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b) >>> 0;
  h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35) >>> 0;
  h ^= h >>> 16;
  return h >>> 0;
}

// A new sketch with 2^b registers (b in 4..16). Bigger b -> more memory, less error.
function hllCreate(b = 14) {
  if (b < 4 || b > 16) throw new Error("hll: b must be in 4..16");
  return { b, m: 1 << b, reg: new Uint8Array(1 << b) };
}

function hllAdd(state, bytes) {
  const h = hllHash(bytes);
  const idx = h >>> (HLL_HASH_BITS - state.b);              // top b bits select the register
  const rem = (h << state.b) >>> 0;                         // remaining bits, left-aligned
  const rho = rem === 0 ? (HLL_HASH_BITS - state.b + 1) : (Math.clz32(rem) + 1);   // leftmost-1 position
  if (rho > state.reg[idx]) state.reg[idx] = rho;
  return state;
}

// Bias constant alpha_m (Flajolet et al.).
function hllAlpha(m) {
  if (m === 16) return 0.673;
  if (m === 32) return 0.697;
  if (m === 64) return 0.709;
  return 0.7213 / (1 + 1.079 / m);
}

// Estimate the distinct count, with the standard small-range (linear-counting) correction when the raw
// estimate is small and some registers are still empty.
function hllEstimate(state) {
  const m = state.m;
  let sum = 0, zeros = 0;
  for (let i = 0; i < m; i++) { sum += 2 ** (-state.reg[i]); if (state.reg[i] === 0) zeros++; }
  const raw = hllAlpha(m) * m * m / sum;
  if (raw <= 2.5 * m && zeros > 0) return Math.round(m * Math.log(m / zeros));   // linear counting
  return Math.round(raw);
}

const hllError = state => 1.04 / Math.sqrt(state.m);
const hllParams = state => ({ b: state.b, registers: state.m, bytes: state.m, relativeError: hllError(state) });

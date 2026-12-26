/* ---------- perceptual hash (DCT pHash) ---------- */
// The CRC and GCM tag verify the BYTES are exact. This verifies the PICTURE is the right one — a 64-bit
// perceptual fingerprint that is nearly invariant to the things lossy re-encoding changes (overall
// brightness, uniform contrast, small quality shifts) but moves sharply when the actual image content
// differs. It is the classic DCT pHash: take a 32x32 grayscale, run a 2-D discrete cosine transform, keep
// the top-left 8x8 low-frequency block, threshold each coefficient against the block's median (excluding
// the DC term, which is just brightness), and pack the 64 above/below bits. Similarity is then the Hamming
// distance between two fingerprints. Pure numeric transform over a matrix, additive — the grayscale matrix
// is produced from the canvas by the UI; everything here is DOM-free and exact.
const PHASH_DIM = 32, PHASH_LOW = 8;
// 1-D DCT-II of a numeric vector.
function dct1d(vec){
  const N = vec.length, out = new Float64Array(N);
  for(let k = 0; k < N; k++){
    let s = 0;
    for(let n = 0; n < N; n++) s += vec[n] * Math.cos(Math.PI / N * (n + 0.5) * k);
    out[k] = s;
  }
  return out;
}
// Separable 2-D DCT-II: transform every row, then every column.
function dct2d(matrix){
  const N = matrix.length;
  const rows = matrix.map(r => dct1d(Array.from(r)));
  const out = Array.from({ length: N }, () => new Float64Array(N));
  const col = new Float64Array(N);
  for(let c = 0; c < N; c++){
    for(let r = 0; r < N; r++) col[r] = rows[r][c];
    const dc = dct1d(col);
    for(let r = 0; r < N; r++) out[r][c] = dc[r];
  }
  return out;
}
// 64-bit perceptual hash of a PHASH_DIM x PHASH_DIM numeric (grayscale) matrix, as a Uint8Array(8).
function phash(matrix){
  const D = dct2d(matrix);
  const vals = [];
  for(let y = 0; y < PHASH_LOW; y++) for(let x = 0; x < PHASH_LOW; x++) vals.push(D[y][x]);
  const sorted = vals.slice(1).sort((a, b) => a - b);          // drop the DC term before taking the median
  const med = sorted[sorted.length >> 1];
  const out = new Uint8Array(8);
  for(let i = 1; i < 64; i++) if(vals[i] > med) out[i >> 3] |= 1 << (7 - (i & 7));   // bit 0 (DC) stays 0 by convention
  return out;
}
// Perceptual distance: number of differing bits (0 = identical fingerprint, 64 = maximally different).
const phashHamming = (a, b) => { let d = 0; for(let i = 0; i < a.length; i++){ let x = a[i] ^ b[i]; while(x){ d += x & 1; x >>= 1; } } return d; };
// Normalized similarity in [0,1]: 1 - distance/bits. 1 = identical fingerprint, 0 = every bit differs.
const PHASH_BITS = PHASH_LOW * PHASH_LOW;   // 64 low-frequency DCT bits
const phashSimilarity = (a, b) => 1 - phashHamming(a, b) / PHASH_BITS;

// Presentation helpers for the receive-side fingerprint badge (kept pure so they're testable; the DOM
// glue that feeds them a canvas lives in the receive UI). A fingerprint prints as 16 hex characters.
const phashHex = bytes => Array.from(bytes, b => b.toString(HEX_RADIX).padStart(HEX_PER_BYTE, "0")).join("");
const phashGroupHex = hex => hex.replace(/(.{4})/g, "$1 ").trim();          // "a3f2 9c01 b7d4 5e88"
// Parse a user-entered fingerprint (any spacing/case, hex only) back to 8 bytes, or null if it isn't 16 nibbles.
function phashParseHex(s){
  const h = (String(s).match(/[0-9a-fA-F]/g) || []).join("").toLowerCase();
  if(h.length !== 16) return null;
  const b = new Uint8Array(8);
  for(let i = 0; i < 8; i++) b[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16);
  return b;
}
// Turn a 0..64 perceptual distance into the badge verdict. IMPORTANT: a perceptual hash is a SIMILARITY
// hint, not a cryptographic integrity check — it is not collision-resistant, so even a 0 distance is not
// proof the image is untampered (two different pictures can share a fingerprint). So nothing here is shown
// as "verified": an identical fingerprint is reported neutrally, and ANY nonzero distance is a caution, not
// a success. For tamper-proof verification, an encrypted send is authenticated (GCM); otherwise compare a
// value you trust out of band.
const PHASH_SAME_MAX = 0, PHASH_CLOSE_MAX = 10;
function phashVerdict(dist){
  if(dist <= PHASH_SAME_MAX) return { kind: "identical", text: "identical perceptual fingerprint — a similarity hint, not cryptographic proof" };
  if(dist <= PHASH_CLOSE_MAX) return { kind: "similar", text: `similar but NOT identical (${dist}/64 bits differ) — a perceptual hint, not a tamper check` };
  return { kind: "different", text: `different picture (${dist}/64 bits differ)` };
}

// Parameter introspection: the DCT grid, the low-frequency block kept, the resulting hash width, and the
// verdict thresholds. Matches the *Params convention across the codec modules.
const phashParams = () => ({ dim: PHASH_DIM, lowBlock: PHASH_LOW, bits: PHASH_BITS, sameMax: PHASH_SAME_MAX, closeMax: PHASH_CLOSE_MAX });


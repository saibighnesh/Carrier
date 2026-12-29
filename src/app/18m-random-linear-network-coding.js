/* ---------- Random Linear Network Coding (RLNC) over GF(2^8) ---------- */
// A different coding paradigm from every fixed/erasure code here: instead of structured parity, each coded
// packet is a RANDOM linear combination of the K source packets over GF(2^8), carrying its own coefficient
// vector. A receiver needs ANY K linearly-independent coded packets — from any mix of senders/paths — and
// recovers the sources by Gaussian elimination of the KxK coefficient matrix. Rateless and recombinable
// (coded packets can themselves be recombined), which is what makes it "network" coding. Self-contained
// GF(2^8) tables built with the RS/QR primitive polynomial 0x11D, under which the generator 2 has full order
// 255 (2 is NOT primitive under the AES polynomial 0x11B — its order there is only 51). Not wired into send.

const RLNC_EXP = new Uint8Array(512), RLNC_LOG = new Uint8Array(256);
(() => { let x = 1; for (let i = 0; i < 255; i++) { RLNC_EXP[i] = x; RLNC_LOG[x] = i; x <<= 1; if (x & 0x100) x ^= 0x11D; } for (let i = 255; i < 512; i++) RLNC_EXP[i] = RLNC_EXP[i - 255]; })();
const rlncMul = (a, b) => (a === 0 || b === 0) ? 0 : RLNC_EXP[RLNC_LOG[a] + RLNC_LOG[b]];
const rlncInv = a => RLNC_EXP[255 - RLNC_LOG[a]];

// Split a byte array into K equal-length source packets (zero-padded), returning { packets, k, len, origLen }.
function rlncSplit(bytes, k) {
  if (k <= 0) throw new Error("rlnc: k must be >= 1");
  const len = Math.ceil(bytes.length / k) || 1;
  const packets = Array.from({ length: k }, (_, i) => { const p = new Uint8Array(len); p.set(bytes.subarray(i * len, i * len + len)); return p; });
  return { packets, k, len, origLen: bytes.length };
}

// Deterministic PRNG so a seed reproduces the same coded stream (for tests); real use would seed from crypto.
function rlncCoded(packets, n, seed = 1) {
  const k = packets.length, len = packets[0].length;
  let s = seed >>> 0;
  const rnd = () => (s = (s * 1664525 + 1013904223) >>> 0) >>> 24;   // a byte
  const out = [];
  for (let c = 0; c < n; c++) {
    const coeffs = new Uint8Array(k);
    let allZero = true;
    for (let i = 0; i < k; i++) { coeffs[i] = rnd(); if (coeffs[i]) allZero = false; }
    if (allZero) coeffs[rnd() % k] = 1;   // never emit a useless all-zero combination
    const data = new Uint8Array(len);
    for (let i = 0; i < k; i++) if (coeffs[i]) for (let j = 0; j < len; j++) data[j] ^= rlncMul(coeffs[i], packets[i][j]);
    out.push({ coeffs, data });
  }
  return out;
}

// Gaussian elimination over GF(2^8) on the coded packets' coefficient matrix, augmented with their payloads.
// Returns { ok, rank, packets }. ok iff rank === k (enough independent packets to recover every source).
function rlncDecode(coded, k) {
  if (coded.length === 0) return { ok: k === 0, rank: 0, packets: [] };
  const len = coded[0].data.length;
  const A = coded.map(c => Uint8Array.from(c.coeffs));   // rows of coefficients
  const B = coded.map(c => Uint8Array.from(c.data));     // augmented payloads
  let rank = 0;
  for (let col = 0; col < k && rank < coded.length; col++) {
    let piv = -1;
    for (let r = rank; r < A.length; r++) if (A[r][col]) { piv = r; break; }
    if (piv < 0) continue;
    [A[rank], A[piv]] = [A[piv], A[rank]]; [B[rank], B[piv]] = [B[piv], B[rank]];
    const inv = rlncInv(A[rank][col]);
    for (let j = 0; j < k; j++) A[rank][j] = rlncMul(A[rank][j], inv);
    for (let j = 0; j < len; j++) B[rank][j] = rlncMul(B[rank][j], inv);
    for (let r = 0; r < A.length; r++) {
      if (r === rank || !A[r][col]) continue;
      const f = A[r][col];
      for (let j = 0; j < k; j++) A[r][j] ^= rlncMul(f, A[rank][j]);
      for (let j = 0; j < len; j++) B[r][j] ^= rlncMul(f, B[rank][j]);
    }
    rank++;
  }
  if (rank < k) return { ok: false, rank, packets: [] };
  // rows are now in reduced form; row r (r<k) is the unit vector e_r, so B[r] is source packet r
  return { ok: true, rank, packets: B.slice(0, k).map(p => Uint8Array.from(p)) };
}

// Convenience: reassemble decoded packets back into the original byte array (trimming the pad).
function rlncJoin(packets, origLen) {
  const len = packets.length ? packets[0].length : 0;
  const out = new Uint8Array(packets.length * len);
  packets.forEach((p, i) => out.set(p, i * len));
  return out.subarray(0, origLen);
}

const rlncParams = (k, n) => ({ field: 256, k, n, overheadBytesPerPacket: k, rateless: true, recombinable: true });

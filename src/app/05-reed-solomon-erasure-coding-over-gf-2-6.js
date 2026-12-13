/* ---------- Reed-Solomon erasure coding over GF(2^6) ---------- */
// Cooperative yielding for the RS encode hot loop, used below and by the GF(2^14) factory further down.
// rsEncode over a full-size block (WhatsApp's 60,000-char limit, k=32 for Strong recovery) is on the order
// of tens of millions of field multiplications — enough to freeze the tab for a visible, unresponsive
// stretch with recovery on. The alternative, moving this to a Web Worker, was considered and rejected for
// this round: it would need chunkify's entire call chain to grow the same kind of staleness guard
// `refresh()` already carries after other awaits, AND it would move the heaviest kernel outside what
// `node test/run.mjs` can exercise — Node's worker_threads is a different API from the browser's Worker,
// so the offloaded path could only be verified by browser automation, never by the committed suite. That
// is a real loss of verifiability, not a detail. Yielding keeps the exact same code, on the same thread,
// provably correct by the same tests — it only changes when control is handed back to the browser, never
// what is computed.
// Checked on elapsed wall time, not a fixed iteration count: a slow device and a fast one should both get
// ~8ms (roughly half a 60fps frame) of uninterrupted work before yielding, not the same number of loop
// iterations at very different real durations.
let yieldDeadline = 0;
async function yieldToMain(){
  if(performance.now() < yieldDeadline) return;
  await new Promise(r => setTimeout(r, 0));
  yieldDeadline = performance.now() + 8;
}

// A lost part currently costs a round trip: the receiver names what's missing and the sender re-sends it.
// Over a lossy pipe (SMS, a chat that drops long messages) that round trip is the slowest part of the job.
// These parity parts let the receiver rebuild the missing ones locally, with no reply to the sender.
//
// The field is GF(2^6), not the usual GF(2^8), and that choice is the whole trick: 64 field elements map
// exactly onto the 64 Base64 characters, so a parity symbol IS a Base64 character. Parity parts ride in
// the ordinary chunk format at ordinary chunk size — no second encoding, no size penalty over the data
// parts. GF(2^8) would have forced parity through Base64 again at +33%.
//
// Parity indices run PAST <total>, and reassemble() has always dropped indices outside [1,total]. So a
// Carrier build that predates this ignores parity parts completely and just sees the send it understands.
const RS_HALF  = 32;   // Cauchy bases: parity rows below, data columns above. Caps n and k at 32 each.
const RS_BLOCK = 32;   // data parts per coding block — loss is bursty, so keep recovery local
// smallest group Reed-Solomon can protect or repair: with one part there is nothing to rebuild from if it
// is lost. The parity generators, the layout planner and the repairers all gate on this same minimum.
const RS_MIN_PARTS = 2;
// per-parity-part header field widths (Base64 chars): block + row + core-length. RS_META is their sum,
// so the slice offsets below and this total can't drift apart.
const RS_HDR_BLK = 1, RS_HDR_ROW = 1, RS_HDR_LEN = 4;
const RS_META  = RS_HDR_BLK + RS_HDR_ROW + RS_HDR_LEN;   // 6
// parity chunk indices run past <total>: the first is total + PARITY_INDEX_OFFSET, then +1 per row. The
// receiver keeps them only because they are > total (see reassembleParse), so this offset just has to be
// >= 1; naming it keeps the two encoders (Base64 and Compact) emitting the same numbering.
const PARITY_INDEX_OFFSET = 1;
const B64A = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const B64_PAD = "=";   // Base64 padding character — not one of the 64 alphabet symbols; stripped for RS, restored on repair
const B64_ALPHABET_SIZE = B64A.length;     // 64 symbols (= 2^B64_BITS) — the radix dec64 accumulates in
const ASCII_CODE_COUNT = 128;              // B64V has one slot per 7-bit code; dec64 guards to this before indexing
const B64V = (()=>{ const v = new Int8Array(ASCII_CODE_COUNT).fill(-1); for(let i=0;i<B64_ALPHABET_SIZE;i++) v[B64A.charCodeAt(i)] = i; return v; })();

// exp/log tables for GF(2^6) under x^6 + x + 1 (GF6_POLY); 2 is primitive, so it walks all 63 non-zero
// elements. Named symmetrically to the GF(2^14) field below (GF14_POLY/ORDER/N) so the two can't drift:
// order is the Base64 alphabet size (2^B64_BITS), the wire width that makes a parity symbol one Base64 char.
const GF6_POLY = 0x43;
const GF6_ORDER = B64_ALPHABET_SIZE, GF6_N = GF6_ORDER - 1;   // field order = the Base64 alphabet size: a parity symbol is one Base64 char
const GF_EXP = new Uint8Array(2 * GF6_N), GF_LOG = new Uint8Array(GF6_ORDER);
(()=>{ let x = 1;
  for(let i=0;i<GF6_N;i++){ GF_EXP[i] = x; GF_LOG[x] = i; x <<= 1; if(x & GF6_ORDER) x ^= GF6_POLY; }
  for(let i=GF6_N;i<2*GF6_N;i++) GF_EXP[i] = GF_EXP[i-GF6_N];
})();
const gfMul = (a,b) => (a === 0 || b === 0) ? 0 : GF_EXP[GF_LOG[a] + GF_LOG[b]];
const gfInv = a => GF_EXP[(GF6_N - GF_LOG[a]) % GF6_N];

// Cauchy matrix A[i][j] = 1/(x_i ^ y_j). Every square submatrix of a Cauchy matrix is invertible, which is
// exactly what erasure decoding needs: ANY k surviving parts decode, not some privileged subset.
// The bases are FIXED (x_i = i, y_j = RS_HALF + j) rather than derived from k or n. Deriving y from k was
// a real bug in the prototype: a decoder only sees the parity parts that SURVIVED, so it cannot know how
// many the sender made — a k-dependent matrix would decode against a different matrix than encoded.
function rsMatrix(rows, n){
  const A = [];
  for(let i=0;i<rows;i++){
    const r = new Uint8Array(n);
    for(let j=0;j<n;j++) r[j] = gfInv(i ^ (RS_HALF + j));
    A.push(r);
  }
  return A;
}
const b64ToSyms = (str, len) => { const out = new Uint8Array(len); for(let i=0;i<str.length && i<len;i++){ const v = B64V[str.charCodeAt(i)]; out[i] = v < 0 ? 0 : v; } return out; };
const symsToB64 = syms => { let s = ""; for(let i=0;i<syms.length;i++) s += B64A[syms[i]]; return s; };

// parity row i = sum over data j of A[i][j] * shard_j, symbol by symbol. Yields between shards (the `j`
// loop) rather than inside the innermost `b` loop: a single shard contribution is a bounded, small unit of
// work (at most one message's worth of characters) well under the yield budget, so checking any finer
// would only add per-iteration overhead without changing how often an actual yield fires.
async function rsEncode(shards, k){
  const n = shards.length, len = shards[0].length, A = rsMatrix(k, n), out = [];
  for(let i=0;i<k;i++){
    const p = new Uint8Array(len);
    for(let j=0;j<n;j++){
      const a = A[i][j], s = shards[j];
      if(a !== 0) for(let b=0;b<len;b++) p[b] ^= gfMul(a, s[b]);
      await yieldToMain();
    }
    out.push(p);
  }
  return out;
}
// Rebuild the missing shards. present: Map(dataIndex -> syms). parity: Map(row -> syms).
// Returns a Map of recovered index -> syms, or null when there isn't enough redundancy to solve.
function rsDecode(n, len, present, parity){
  const missing = [];
  for(let i=0;i<n;i++) if(!present.has(i)) missing.push(i);
  if(!missing.length) return new Map();
  const rows = [...parity.keys()].sort((a,b)=>a-b).slice(0, missing.length);
  if(rows.length < missing.length) return null;   // fewer parity parts than holes — nothing to be done
  const A = rsMatrix(Math.max(...rows) + 1, n);

  // syndrome_r = parity_r XOR (contribution of every PRESENT shard) = contribution of the MISSING ones
  const S = rows.map(r => {
    const s = Uint8Array.from(parity.get(r));
    for(const [j, shard] of present){
      const a = A[r][j];
      if(a === 0) continue;
      for(let b=0;b<len;b++) s[b] ^= gfMul(a, shard[b]);
    }
    return s;
  });
  // Gauss-Jordan on the t x t system, carrying every symbol column through together
  const t = missing.length;
  const B = rows.map(r => Uint8Array.from(missing.map(j => A[r][j])));
  for(let c=0;c<t;c++){
    let piv = -1;
    for(let r=c;r<t;r++) if(B[r][c] !== 0){ piv = r; break; }
    if(piv < 0) return null;   // Cauchy guarantees this can't happen; refuse rather than emit garbage
    if(piv !== c){ const tb = B[c]; B[c] = B[piv]; B[piv] = tb; const ts = S[c]; S[c] = S[piv]; S[piv] = ts; }
    const inv = gfInv(B[c][c]);
    for(let j=0;j<t;j++) B[c][j] = gfMul(B[c][j], inv);
    for(let b=0;b<len;b++) S[c][b] = gfMul(S[c][b], inv);
    for(let r=0;r<t;r++){
      if(r === c || B[r][c] === 0) continue;
      const f = B[r][c];
      for(let j=0;j<t;j++) B[r][j] ^= gfMul(f, B[c][j]);
      for(let b=0;b<len;b++) S[r][b] ^= gfMul(f, S[c][b]);
    }
  }
  const out = new Map();
  missing.forEach((j, r) => out.set(j, S[r]));
  return out;
}

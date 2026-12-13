/* ---------- GF(2^14) recovery for Compact sends ---------- */
// Recovery originally worked only under Base64, because GF(2^6) is sized so a parity symbol IS a Base64
// character — the trick that makes it free. A Compact character carries 14 bits, so the same trick needs
// GF(2^14): a parity symbol becomes a dense character, no re-encoding, same "no inflation" property at the
// wider alphabet. Shipping that (rather than leaving Compact and recovery mutually exclusive) is the
// difference between a real feature and a footnote saying it doesn't exist yet.
//
// The GF(2^6) tables above are UNCHANGED — this is a second, independent field, not a refactor of the
// live Base64 recovery path. Reusing rsMatrix/rsEncode/rsDecode's *shape* for it (rather than copy-pasting
// ~55 lines a second time) is done via a small factory, gfField(), so the two fields can never drift the
// way #196/#214/#221 drifted: the Cauchy construction, the Gauss-Jordan solve, and the "refuse rather than
// guess" posture are written once and used by both.
//
// 0x4443 is a VERIFIED primitive polynomial for GF(2^14), not a remembered one: searched and checked by
// test/field14.mjs — full closure (all 16,383 non-zero elements reached, 0 holes), 500k+ sampled
// round-trip (a*b/b=a) and distributivity (a*(b^c)=(a*b)^(a*c)) checks, 0 failures. Primitivity is the
// property everything downstream rests on; a wrong polynomial would decode garbage only on the specific
// loss patterns that hit the missing elements, which no small hand-check would catch.
const GF14_POLY = 0x4443;
const GF14_ORDER = 1 << DENSE2_BITS, GF14_N = GF14_ORDER - 1;   // tied to DENSE2_BITS, not a second "14"
const GF14_EXP = new Uint16Array(2 * GF14_N), GF14_LOG = new Int32Array(GF14_ORDER).fill(-1);
(()=>{ let x = 1;
  for(let i=0;i<GF14_N;i++){ GF14_EXP[i] = x; GF14_LOG[x] = i; x <<= 1; if(x & GF14_ORDER) x ^= GF14_POLY; }
  for(let i=GF14_N;i<2*GF14_N;i++) GF14_EXP[i] = GF14_EXP[i-GF14_N];
})();
const gf14Mul = (a,b) => (a === 0 || b === 0) ? 0 : GF14_EXP[GF14_LOG[a] + GF14_LOG[b]];
const gf14Inv = a => GF14_EXP[(GF14_N - GF14_LOG[a]) % GF14_N];

// Factory producing a matrix/encode/decode triple for one field, given its multiply/invert and the same
// Cauchy y-offset both fields use (RS_HALF — block size stays 32 regardless of field, so the bound that
// keeps `i ^ (half+j)` a valid nonzero element holds identically for either order). Symbols are stored in
// Uint16Array throughout: 14-bit values need it, and 6-bit values fit inside it without any behaviour
// change, so the SAME factory instance shape serves both without a second code path per width.
function gfField(mul, inv, half){
  function matrix(rows, n){
    const A = [];
    for(let i=0;i<rows;i++){
      const r = new Uint16Array(n);
      for(let j=0;j<n;j++) r[j] = inv(i ^ (half + j));
      A.push(r);
    }
    return A;
  }
  // Async and yielding for the same reason rsEncode is: a dense block under Strong recovery is the same
  // order of magnitude of field multiplications as the GF(2^6) case, just over 14-bit symbols instead of
  // 6-bit. decode() stays synchronous — it runs on receive, in scope reassembled from a paste, and this
  // round's yielding work is scoped to the send path (see the rsEncode comment for why offloading to a
  // Worker was rejected rather than merely deferred).
  async function encode(shards, k){
    const n = shards.length, len = shards[0].length, A = matrix(k, n), out = [];
    for(let i=0;i<k;i++){
      const p = new Uint16Array(len);
      for(let j=0;j<n;j++){
        const a = A[i][j], s = shards[j];
        if(a !== 0) for(let b=0;b<len;b++) p[b] ^= mul(a, s[b]);
        await yieldToMain();
      }
      out.push(p);
    }
    return out;
  }
  function decode(n, len, present, parity){
    const missing = [];
    for(let i=0;i<n;i++) if(!present.has(i)) missing.push(i);
    if(!missing.length) return new Map();
    const rows = [...parity.keys()].sort((a,b)=>a-b).slice(0, missing.length);
    if(rows.length < missing.length) return null;
    const A = matrix(Math.max(...rows) + 1, n);
    const S = rows.map(r => {
      const s = Uint16Array.from(parity.get(r));
      for(const [j, shard] of present){
        const a = A[r][j];
        if(a === 0) continue;
        for(let b=0;b<len;b++) s[b] ^= mul(a, shard[b]);
      }
      return s;
    });
    const t = missing.length;
    const B = rows.map(r => Uint16Array.from(missing.map(j => A[r][j])));
    for(let c=0;c<t;c++){
      let piv = -1;
      for(let r=c;r<t;r++) if(B[r][c] !== 0){ piv = r; break; }
      if(piv < 0) return null;   // Cauchy guarantees this can't happen; refuse rather than emit garbage
      if(piv !== c){ const tb = B[c]; B[c] = B[piv]; B[piv] = tb; const ts = S[c]; S[c] = S[piv]; S[piv] = ts; }
      const ivv = inv(B[c][c]);
      for(let j=0;j<t;j++) B[c][j] = mul(B[c][j], ivv);
      for(let b=0;b<len;b++) S[c][b] = mul(S[c][b], ivv);
      for(let r=0;r<t;r++){
        if(r === c || B[r][c] === 0) continue;
        const f = B[r][c];
        for(let j=0;j<t;j++) B[r][j] ^= mul(f, B[c][j]);
        for(let b=0;b<len;b++) S[r][b] ^= mul(f, S[c][b]);
      }
    }
    const out = new Map();
    missing.forEach((j, r) => out.set(j, S[r]));
    return out;
  }
  return { matrix, encode, decode };
}
const RS14 = gfField(gf14Mul, gf14Inv, RS_HALF);

// A dense character IS a 14-bit RS symbol (value = code - DENSE_BASE), so parity output maps straight back
// to characters — the same no-re-encoding property Base64 parity has, at the wider alphabet.
const denseToSyms = (str, len) => { const out = new Uint16Array(len); for(let i=0;i<str.length && i<len;i++){ const v = str.charCodeAt(i) - DENSE_BASE; out[i] = (v >= 0 && v < GF14_ORDER) ? v : 0; } return out; };
const symsToDense = syms => { let s = ""; for(let i=0;i<syms.length;i++) s += String.fromCharCode(DENSE_BASE + syms[i]); return s; };

// Per-parity-part header for a Compact send: block(1) + row(1) + core length(2), all dense characters. Two
// characters at 14 bits each address up to 2^28 — far beyond anything this app produces — against Base64
// metadata's four characters at 6 bits (2^24); dense needs fewer header characters because its symbols
// already carry more.
const RS14_HDR_LEN = 2;   // dense core-length field width; block + row are one wire char each, as in Base64
const RS14_META = RS_HDR_BLK + RS_HDR_ROW + RS14_HDR_LEN;   // 4
function enc14(v, width){
  if(v < 0 || v >= Math.pow(GF14_ORDER, width)) return null;
  let s = "";
  for(let i=width-1;i>=0;i--) s += String.fromCharCode(DENSE_BASE + ((v >>> (DENSE2_BITS*i)) & DENSE2_MASK));
  return s;
}
// Bounded before the lookup, the same discipline dec64 needed fixing to have (a char code outside the
// dense range must reject immediately, never fall through into a NaN that survives a `< 0` guard).
function dec14(str){
  let v = 0;
  for(let i=0;i<str.length;i++){
    const d = str.charCodeAt(i) - DENSE_BASE;
    if(d < 0 || d > DENSE2_MASK) return -1;
    v = v * GF14_ORDER + d;
  }
  return v;
}
// How many blocks a parity header can address, per codec: Base64's block index is one 6-bit character
// (0..63); dense's is one 14-bit character (0..16383). Reusing the Base64 constant for dense would have
// under-planned every large Compact send — exactly the #206-class defect where the planner models a
// narrower encoder than the one that actually ships. In practice 16,384 blocks x 32 parts is far beyond
// any image this app produces, so this mostly documents the true ceiling rather than ever being hit.
const RS_BLOCK_CEILING = { b64: B64_ALPHABET_SIZE, dense: GF14_ORDER };

// how many parity parts per block at each redundancy setting — always at least one, or the setting is a lie
// "auto" is not a fraction — it is solved per send by planParity, so it carries a null here and every
// caller routes through rsParityCount rather than reading the table directly.
const RS_LEVELS = { off: 0, auto: null, light: 0.1, strong: 0.25 };
const rsParityCount = (n, level, plan) => {
  if(level === "auto") return Math.max(0, Math.min(RS_HALF, (plan || lastPlan || {k:0}).k));
  const frac = RS_LEVELS[level] || 0;
  return frac ? Math.max(1, Math.min(RS_HALF, Math.ceil(n * frac))) : 0;
};
// the plan behind the current packing, so the panel can show its reasoning and chunkify can act on it
let lastPlan = null;
const RS_TARGET = 0.99;   // the delivery probability Auto aims for


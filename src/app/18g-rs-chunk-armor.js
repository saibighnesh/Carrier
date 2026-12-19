/* ---------- RS-BM chunk armor (corrupted-part repair) ---------- */
// Carrier's erasure recovery (above) rebuilds MISSING parts — holes the receiver already knows about. It
// cannot touch a part that ARRIVED but was mangled in transit: a chat that silently rewrites a run of
// characters, a copy-paste that flips a few. Those are symbol ERRORS at unknown positions, which need an
// errors-decoder, not an erasure-decoder. This is the bridge from the classic Berlekamp-Massey RS (rsg*,
// above) to the live chunk set.
//
// Layout: treat the `n` equal-length data shards of a block as rows and run a classic RS codeword DOWN each
// column — message = the n data symbols at that column, followed by `nsym` parity symbols. A single corrupted
// shard shows up as ONE symbol error at the same row index in every column, so decoding each column with the
// Berlekamp-Massey decoder both LOCATES the bad shard (no checksum needed) and fixes it. The block corrects
// up to floor(nsym/2) corrupted shards, exactly the per-column error capacity.
//
// Symbol-level and self-contained: inputs/outputs are arrays of GF(2^6) symbols (0..63); the wire layer does
// the Base64<->symbol mapping. Depends only on rsgEncode/rsgDecode. Pure, additive, nothing wired here.
// n + nsym must fit the column codeword in GF(2^6): RSG_N = 63. Kept as a literal (not a reference to RSG_N)
// so this fragment has no top-level dependency on the classic-RS section — a neighbor test that slices this
// fragment without that section still evaluates it harmlessly; the rsg* calls below run only when invoked.
const ARMOR_MAX_SHARDS = 63;

// Encode `nsym` parity shards (each length L) protecting `shards` (n arrays of length L, symbols 0..63).
function armorEncode(shards, nsym) {
  const n = shards.length;
  if (n === 0 || nsym <= 0) return [];
  if (n + nsym > ARMOR_MAX_SHARDS) throw new Error(`armor block too large: ${n}+${nsym} > ${ARMOR_MAX_SHARDS}`);
  const L = shards[0].length;
  const parity = Array.from({ length: nsym }, () => new Array(L).fill(0));
  const col = new Array(n);
  for (let j = 0; j < L; j++) {
    for (let i = 0; i < n; i++) col[i] = shards[i][j] & 0x3f;
    const cw = rsgEncode(col, nsym);           // systematic: [msg(n) | parity(nsym)]
    for (let r = 0; r < nsym; r++) parity[r][j] = cw[n + r];
  }
  return parity;
}

// Correct errors in `shards` (all present, possibly corrupted) using `parity`. Returns
// { shards, correctedShards, ok }: shards is the corrected copy, correctedShards is a sorted list of the row
// indices that were repaired, ok is false if any column could not be decoded (corruption beyond capacity).
function armorDecode(shards, parity) {
  const n = shards.length, nsym = parity.length;
  if (n === 0 || nsym === 0) return { shards: shards.map(s => Array.from(s)), correctedShards: [], ok: true };
  const L = shards[0].length;
  const out = shards.map(s => Array.from(s, v => v & 0x3f));
  const bad = new Set();
  const cw = new Array(n + nsym);
  for (let j = 0; j < L; j++) {
    for (let i = 0; i < n; i++) cw[i] = out[i][j];
    for (let r = 0; r < nsym; r++) cw[n + r] = parity[r][j] & 0x3f;
    const dec = rsgDecode(cw, nsym);
    if (!dec.ok) return { shards: out, correctedShards: [...bad].sort((a, b) => a - b), ok: false };
    for (let i = 0; i < n; i++) if (out[i][j] !== dec.msg[i]) { out[i][j] = dec.msg[i]; bad.add(i); }
  }
  return { shards: out, correctedShards: [...bad].sort((a, b) => a - b), ok: true };
}

// Errors correctable per block with `nsym` parity shards = floor(nsym/2) corrupted shards.
const armorCapacity = nsym => nsym >> 1;

// Parameter introspection for a block armored with `nsym` parity shards: GF(2^6) field, the shard ceiling,
// the corrupted-shard correction power, and the most data shards that still fit one column codeword.
function armorParams(nsym) {
  return { field: 64, maxShards: ARMOR_MAX_SHARDS, nsym, t: armorCapacity(nsym), maxData: ARMOR_MAX_SHARDS - nsym };
}

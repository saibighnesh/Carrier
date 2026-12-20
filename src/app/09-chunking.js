/* ---------- chunking ---------- */
// RS-BM chunk armor (corrupted-part repair), opt-in and OFF by default. Data chunks are unchanged plain PXT
// parts; armor adds extra parity parts in a HIGH index band (total + ARMOR_PARITY_BASE + row) that a
// pre-armor build drops exactly like erasure parity, so a send degrades cleanly. v1 is a single block over
// the whole payload (<= ARMOR_MAX_DATA data parts) and Base64 only; it corrects up to floor(ARMOR_NSYM/2)
// corrupted parts via per-column armorDecode (above). Decode is always on when armor parts are present;
// encode is gated by armorEnabled.
let armorEnabled = false;
const setArmor = on => { armorEnabled = !!on; };
// Live wiring config for the deployed armor (distinct from armorParams, which is the codec math): whether
// it is on, how many parity parts a send emits, how many corrupted parts that corrects, the data-part
// ceiling, and the index band parity parts ride in. For a UI toggle/status line and tests.
const armorConfig = () => ({ enabled: armorEnabled, nsym: ARMOR_NSYM, capacity: ARMOR_NSYM >> 1, maxData: ARMOR_MAX_DATA, parityBase: ARMOR_PARITY_BASE });
const ARMOR_NSYM = 4;                                 // 4 parity parts -> corrects up to 2 corrupted parts
const ARMOR_PARITY_BASE = 1000000;                    // armor index band, far above any erasure-parity index
const ARMOR_META = 5;                                 // row(1) + coreLen(4) == RS_HDR_ROW + RS_HDR_LEN; single block, no block byte
const ARMOR_RESERVE = 12;                             // per-part headroom when armor is on: armor meta + its longer index prefix
const ARMOR_MAX_DATA = 59;                            // == ARMOR_MAX_SHARDS(63) - ARMOR_NSYM(4): data parts fitting one GF(2^6) column
// NOTE: literals, not references to constants in other fragments (RS_HDR_*, ARMOR_MAX_SHARDS), so a test that
// slices the chunking section without those fragments still evaluates it — the rsg*/armor* calls below run
// only when armor is actually invoked.

async function chunkify(b64, level = recoveryLevel){
  const sid = Array.from(crypto.getRandomValues(new Uint8Array(SID_LEN/HEX_PER_BYTE)), b => b.toString(HEX_RADIX).padStart(HEX_PER_BYTE,'0')).join('');
  const dense = textCodec === "dense";
  // the prefix length grows with the digit-count of index and total, so a chunk sized against a fixed
  // reserve can exceed msgLimit once the part count gets long — and a transport may split or truncate
  // that, silently losing data. Size `per` from chunkPrefixLen(), iterating until total stops growing.
  // parity parts carry a metadata header's worth of extra characters, so when recovery is on every part —
  // data included, since shards must be equal length — is sized that much shorter. That is the cost of
  // the feature and it is why it is off by default. The header width differs by codec (RS_META vs
  // RS14_META) because the two alphabets carry a different number of header fields per character.
  const recoveryOn = level !== "off" && RS_LEVELS.hasOwnProperty(level);
  const armorOn = armorEnabled && !dense;   // v1 armor is Base64-only; see armorChunksB64
  const hdr = (recoveryOn ? (dense ? RS14_META : RS_META) : 0) + (armorOn ? ARMOR_RESERVE : 0);
  let per = Math.max(1, msgLimit - chunkPrefixLen(maxChunkIndexFor(1, recoveryOn)) - hdr), total = Math.max(1, Math.ceil(b64.length / per));
  for(let k=0;k<4;k++){
    const p = Math.max(1, msgLimit - chunkPrefixLen(maxChunkIndexFor(total, recoveryOn)) - hdr);
    const t = Math.max(1, Math.ceil(b64.length / p));
    if(p === per && t === total) break;
    per = p; total = t;
  }
  // Auto is solved here, against the part count this packing actually produced — planning from a
  // guessed count would size the parity for a send that isn't the one going out. The block-addressing
  // ceiling passed in is per-codec: Base64's block index is one 6-bit character, dense's one 14-bit —
  // reusing Base64's narrower ceiling for dense would under-plan large Compact sends.
  lastPlan = (level === "auto") ? planParity(total, RS_TARGET, undefined, dense ? RS_BLOCK_CEILING.dense : RS_BLOCK_CEILING.b64) : null;
  // A distinct prefix for dense sends. The old data charset is [A-Za-z0-9+/=], so a build predating this
  // cannot match a dense chunk at all — it reports "no Carrier message found", which is a clean refusal
  // rather than a corrupt image. Sharing the prefix would have invited exactly that corruption.
  // PXD for v2. A pre-v2 build's regex matches PXT|PXC literally, so a v2 send produces ZERO matches —
  // "no Carrier message found", the clean refusal — rather than a partial match of the narrower v1
  // character class, which would have surfaced as a bogus "damaged" error.
  const tag = dense ? "PXD" : "PXT";
  const out = [];
  for(let i=0;i<total;i++)
    out.push(`${tag}/${sid}/${i+1}/${total}/` + b64.slice(i*per,(i+1)*per));
  // Parity chunks MUST carry the same tag as the data chunks: reassemble decides the whole session's
  // encoding from group[0]'s tag, and a paste can arrive in any order — if data were PXD and parity PXT,
  // a parity part landing first would misdetect the entire send as Base64.
  out.push(...(dense ? await parityChunksDense(b64, sid, total, per, level, tag) : await parityChunksB64(b64, sid, total, per, level, tag)));
  if(armorOn) out.push(...armorChunksB64(b64, sid, total, per, tag));
  return out;
}
// Build the RS-BM armor parity parts (corrupted-part repair). Single block over the whole payload, Base64
// only. Parity parts sit in the ARMOR_PARITY_BASE index band so a pre-armor receiver drops them. Payload:
// row(1) + coreLength(4) + parity shard. A hard fit guard drops ALL armor rather than emit a part that
// exceeds msgLimit, so the feature can never make a send undeliverable.
function armorChunksB64(b64, sid, total, per, tag){
  if(!armorEnabled || total < RS_MIN_PARTS || total > ARMOR_MAX_DATA) return [];
  const core = b64.replace(/=+$/, "");
  const lenChars = enc64(core.length, RS_HDR_LEN);
  if(lenChars === null) return [];
  const shards = [];
  for(let i=0;i<total;i++) shards.push(b64ToSyms(core.slice(i*per, (i+1)*per), per));
  let parity;
  try { parity = armorEncode(shards, ARMOR_NSYM); } catch { return []; }
  const out = [];
  for(let r=0;r<parity.length;r++){
    const chunk = `${tag}/${sid}/${total + ARMOR_PARITY_BASE + r}/${total}/` + B64A[r] + lenChars + symsToB64(parity[r]);
    if(chunk.length > msgLimit) return [];   // never ship a part the transport would split — drop armor instead
    out.push(chunk);
  }
  return out;
}
// Fix corrupted (not missing) data parts from the armor parity, once every data part is present. Mirrors
// rsRepairB64's padding bookkeeping, but calls the ERRORS decoder (armorDecode) instead of the erasure one:
// it needs no knowledge of WHICH part is bad — per-column Berlekamp-Massey locates and repairs it. Returns
// the number of parts repaired; every step is guarded so a malformed or hostile parity part changes nothing.
function armorRepairB64(map, total, armorRaw){
  if(total < RS_MIN_PARTS || total > ARMOR_MAX_DATA) return 0;
  let coreLen = -1, per = -1;
  const rows = new Map();
  for(const raw of armorRaw){
    if(raw.length <= ARMOR_META) continue;
    const row = dec64(raw.slice(0, RS_HDR_ROW)), len = dec64(raw.slice(RS_HDR_ROW, ARMOR_META));
    if(row < 0 || len < 0 || row >= ARMOR_NSYM) continue;
    if(coreLen < 0){ coreLen = len; per = raw.length - ARMOR_META; }
    else if(coreLen !== len || per !== raw.length - ARMOR_META) return 0;   // parts from two packings mixed
    rows.set(row, b64ToSyms(raw.slice(ARMOR_META), per));
  }
  if(per <= 0 || coreLen <= 0 || rows.size < ARMOR_NSYM) return 0;   // need the full parity set for the block
  const paddedLen = coreLen + ((B64_CYCLE_CHARS - coreLen % B64_CYCLE_CHARS) % B64_CYCLE_CHARS);
  if(Math.ceil(paddedLen / per) !== total) return 0;
  const shards = [];
  for(let i=0;i<total;i++){
    const payload = map.get(i + 1);
    if(payload === undefined) return 0;   // errors need every column complete; missing parts are the erasure path's job
    shards.push(b64ToSyms(payload.replace(/=+$/, ""), per));
  }
  const parity = [];
  for(let r=0;r<ARMOR_NSYM;r++) parity.push(rows.get(r));
  let dec;
  try { dec = armorDecode(shards, parity); } catch { return 0; }
  if(!dec.ok || dec.correctedShards.length === 0) return 0;
  let repaired = 0;
  for(const i of dec.correctedShards){
    const idx = i + 1, startCh = i * per;
    let text = symsToB64(dec.shards[i]).slice(0, Math.max(0, Math.min(per, coreLen - startCh)));
    const padHere = Math.max(0, Math.min(startCh + per, paddedLen) - Math.max(startCh, coreLen));
    text += B64_PAD.repeat(padHere);
    map.set(idx, text);
    repaired++;
  }
  return repaired;
}
// Build the parity parts for a payload. They are ordinary chunks whose index runs PAST <total>, which
// reassemble() has always discarded — so a Carrier build predating this ignores them and sees only the
// send it understands.
//   payload: block(1) + row(1) + coreLength(4) + shard, all Base64 characters
// The receiver reads `per` back as (payload length - RS_META), so it doesn't need to be transmitted.
// Async because rsEncode is: see its comment for why this yields rather than moving to a Worker.
async function parityChunksB64(b64, sid, total, per, level, tag){
  const k = rsParityCount(Math.min(total, RS_BLOCK), level, lastPlan);
  if(!k || total < RS_MIN_PARTS) return [];   // one part can't lose one part and still have anything to rebuild from
  // Coding runs over the payload with Base64 padding removed: '=' is not one of the 64 field elements.
  // Shard boundaries still line up with chunk boundaries because the stripped core is a PREFIX of b64.
  const core = b64.replace(/=+$/, "");
  const lenChars = enc64(core.length, RS_HDR_LEN);
  if(lenChars === null) return [];   // beyond what 4 Base64 chars can address — skip parity, never mis-state it
  const out = [];
  let seq = 0;
  for(let start=0; start<total; start+=RS_BLOCK){
    const n = Math.min(RS_BLOCK, total - start);
    if(n < RS_MIN_PARTS) break;   // a trailing single-part block has nothing to protect
    // Decide the ceiling BEFORE building shards and encoding. The block index depends only on `start`,
    // so nothing about this test needs the encode to have run — and it used to sit just after it, which
    // meant the first out-of-range block paid for a full 32x32 Cauchy encode (tens of millions of GF(2^6)
    // multiplications, plus the yields they cost) purely to throw the rows away. Reachable on any send
    // long enough to cross 64 blocks, i.e. a large image at a tight per-message limit like SMS.
    const blk = start / RS_BLOCK;
    if(blk >= RS_BLOCK_CEILING.b64) break;   // block index must fit one Base64 character
    const shards = [];
    for(let i=0;i<n;i++) shards.push(b64ToSyms(core.slice((start+i)*per, (start+i+1)*per), per));
    const rows = await rsEncode(shards, rsParityCount(n, level, lastPlan));
    rows.forEach((row, j)=>{
      out.push(`${tag}/${sid}/${total + PARITY_INDEX_OFFSET + seq}/${total}/` + B64A[blk] + B64A[j] + lenChars + symsToB64(row));
      seq++;
    });
  }
  return out;
}
// The Compact equivalent of parityChunksB64, over GF(2^14) instead of GF(2^6). Structurally identical —
// same block loop, same "refuse rather than mis-state" posture — but genuinely simpler in one respect:
// dense text has no Base64-style '=' padding to strip, so there is no padding-boundary bookkeeping at all.
async function parityChunksDense(text, sid, total, per, level, tag){
  const k = rsParityCount(Math.min(total, RS_BLOCK), level, lastPlan);
  if(!k || total < RS_MIN_PARTS) return [];
  const lenChars = enc14(text.length, RS14_HDR_LEN);
  if(lenChars === null) return [];   // beyond what 2 dense characters can address — skip parity, never mis-state it
  const out = [];
  let seq = 0;
  for(let start=0; start<total; start+=RS_BLOCK){
    const n = Math.min(RS_BLOCK, total - start);
    if(n < RS_MIN_PARTS) break;
    // ceiling first, for the same reason as the Base64 path above: the block index is a function of
    // `start` alone, so encoding a block only to discard it is pure waste
    const blk = start / RS_BLOCK;
    if(blk >= RS_BLOCK_CEILING.dense) break;   // block index must fit one dense character (16,384 of them)
    const shards = [];
    for(let i=0;i<n;i++) shards.push(denseToSyms(text.slice((start+i)*per, (start+i+1)*per), per));
    const rows = await RS14.encode(shards, rsParityCount(n, level, lastPlan));
    rows.forEach((row, j)=>{
      out.push(`${tag}/${sid}/${total + PARITY_INDEX_OFFSET + seq}/${total}/` + enc14(blk, RS_HDR_BLK) + enc14(j, RS_HDR_ROW) + lenChars + symsToDense(row));
      seq++;
    });
  }
  return out;
}
// little metadata helper: a non-negative integer as `width` Base64 characters, big-endian. Returns null
// rather than silently wrapping when the value doesn't fit — a wrapped length would corrupt a recovery.
function enc64(v, width){
  if(v < 0 || v >= Math.pow(B64_ALPHABET_SIZE, width)) return null;
  let s = "";
  // big-endian digits in radix B64_ALPHABET_SIZE: the shift width is log2 of the alphabet size and the mask
  // is the alphabet size minus one, so both come from the one radix constant rather than a bare 6 and 63.
  // Kept as a bitwise shift (not division) to preserve enc64's documented ToInt32 edge behaviour.
  for(let i=width-1;i>=0;i--) s += B64A[(v >> (Math.log2(B64_ALPHABET_SIZE)*i)) & (B64_ALPHABET_SIZE - 1)];
  return s;
}
// B64V has 128 entries; indexing it with a char code >= 128 yields undefined, and `undefined < 0` is
// FALSE — so a CJK character walked straight past the guard and turned v into NaN, which then slipped
// every `< 0` check downstream in rsRepair. A consistency check happened to catch it later; that was
// luck, not design. Bound the index before the lookup.
const dec64 = str => { let v = 0; for(let i=0;i<str.length;i++){ const cc = str.charCodeAt(i); const d = cc < ASCII_CODE_COUNT ? B64V[cc] : -1; if(d < 0) return -1; v = v * B64_ALPHABET_SIZE + d; } return v; };
// reassemble() is called far more often than the text changes: a paste runs updateProgress() and
// maybeAutoReveal(), which runs doReveal(), which re-reassembles after its await to detect the inbox
// changing mid-derive — four full regex scans, match-array allocations, and payload concatenations over
// the same unchanged input, on a box that accepts up to 8 MB. Memoize on the exact string. The post-await
// staleness check keeps working: an inbox that actually changed misses the cache and re-parses, which is
// precisely the case it guards against. No caller mutates the returned object.
let reassembleIn = null, reassembleOut = null;
function reassemble(text){
  if(text === reassembleIn) return reassembleOut;
  reassembleOut = reassembleParse(text);
  reassembleIn = text;
  return reassembleOut;
}
function reassembleParse(text){
  // the data group stops (negative lookahead) before the next "PXT/<sid>/<n>/<total>/" prefix, so a
  // greedy match can't swallow the following chunk when a transport strips the separators between them
  // Both encodings in one pass. The data class carries the Base64 set and the dense block; they are
  // disjoint, so a chunk cannot be read as the wrong kind, and the lookahead stops a greedy match from
  // swallowing the next chunk whichever prefix it uses.
  // capture-group positions in the chunk regex below: 1=tag, 2=sid, 3=index, 4=total, 5=data.
  const RE_TAG = 1, RE_SID = 2, RE_INDEX = 3, RE_TOTAL = 4, RE_DATA = 5;
  const re = /(PXT|PXC|PXD)\/([0-9a-f]+)\/(\d+)\/(\d+)\/((?:(?!PX[TCD]\/[0-9a-f]+\/\d+\/\d+\/)[A-Za-z0-9+/=\u4E00-\u8DFF])+)/g;
  const parts = [...text.matchAll(re)];
  if(!parts.length) return null;
  // group parts by session id in ONE pass. The old code ran `parts.filter(p=>p[1]===s)` once PER distinct
  // session (and again for the winner), i.e. O(sessions × parts). A large paste / an 8 MB .txt of many
  // DISTINCT session ids makes sessions ≈ parts ≈ 500k → ~2.5e11 comparisons on the main thread, freezing
  // the tab. Building the groups once is O(N) regardless of how many distinct sessions appear.
  const bySid = new Map();
  for(const p of parts){ const g = bySid.get(p[RE_SID]); if(g) g.push(p); else bySid.set(p[RE_SID], [p]); }
  const sessions = [...bySid.keys()];
  // prefer the session that is actually complete (or, failing that, has the most parts present) over
  // whichever id merely appears first — a stray leftover chunk from an earlier image must not block a
  // freshly pasted complete one. Ties keep first-seen order (strict >), matching the old behavior.
  // rank boost that dominates any possible part count, so a complete session always outranks an incomplete
  // one regardless of how many parts each has; the present-count then breaks ties among same-completeness.
  const SESSION_COMPLETE_RANK = 1e9;
  let sid = sessions[0], bestScore = -1;
  for(const [s, g] of bySid){
    const t = parseInt(g[0][RE_TOTAL], DECIMAL_RADIX);
    if(!t) continue;
    const present = new Set(g.map(p => parseInt(p[RE_INDEX], DECIMAL_RADIX)).filter(i => i >= 1 && i <= t)).size;
    const score = (present >= t ? SESSION_COMPLETE_RANK : 0) + present;   // a complete session outranks any incomplete one
    if(score > bestScore){ bestScore = score; sid = s; }
  }
  const group = bySid.get(sid);
  // the prefix that matched decides the encoding — the two alphabets are disjoint, so this is a fact
  // rather than an inference, and every size figure downstream depends on getting it right
  const denseBits = group[0][RE_TAG] === "PXD" ? DENSE2_BITS : group[0][RE_TAG] === "PXC" ? DENSE_BITS : 0;
  const isDense = denseBits > 0;
  const total = parseInt(group[0][RE_TOTAL], DECIMAL_RADIX);
  if(!total) return null;
  const map = new Map();
  // only keep chunks whose index is within [1,total] — a stray 0 or beyond-total index must not
  // inflate the "have" count or produce a "Got N of N, still need part N" contradiction
  const parityRaw = [], armorRaw = [];
  for(const p of group){
    const i = parseInt(p[RE_INDEX], DECIMAL_RADIX);
    if(i >= 1 && i <= total) map.set(i, p[RE_DATA]);
    else if(i >= total + ARMOR_PARITY_BASE) armorRaw.push(p[RE_DATA]);   // RS-BM armor parts, high index band
    else if(i > total) parityRaw.push(p[RE_DATA]);   // erasure parity — ignored entirely by pre-recovery builds
  }
  // Rebuild whatever is missing before anything downstream looks at the result, so the progress line, the
  // Reveal button and doReveal all see one consistent picture: a recovered send is simply a complete one.
  let repaired = 0;
  if(map.size < total && parityRaw.length) repaired = rsRepair(map, total, parityRaw, isDense);
  // Corrupted-part repair runs once every data part is present (errors, not erasures): the armor decoder
  // fixes parts that arrived mangled. Best-effort and guarded — it can only correct the map in place.
  let armorRepaired = 0;
  if(map.size === total && armorRaw.length && !isDense){ try { armorRepaired = armorRepairB64(map, total, armorRaw); } catch { armorRepaired = 0; } }
  const parityHave = parityRaw.length, armorHave = armorRaw.length;
  // concatenate the present parts in index order (absent indices are simply skipped). NEVER iterate
  // 1..total: <total> comes straight from the pasted text, so a corrupt/oversized value like 999999999
  // would spin a billion-iteration loop and push a billion entries into `missing` — freezing / OOMing the
  // tab on a single keystroke (updateProgress runs on every input). The scoring loop above is already
  // bounded to present indices; this makes reassembly consistent with it.
  const have = map.size;
  let s = "";
  for(const k of [...map.keys()].sort((a,b)=>a-b)) s += map.get(k);
  // list only the first N missing indices for display; stop early so a huge <total> can't blow up here
  // either. The loop is bounded by (max present index)+N — and present indices are limited by how many
  // chunks were actually pasted, so it can never run away regardless of what <total> claims.
  const MISSING_SHOWN = 50;
  const missing = [];
  let missingTrunc = false;
  if(have < total){
    for(let i=1;i<=total;i++){
      if(map.has(i)) continue;
      if(missing.length < MISSING_SHOWN) missing.push(i);
      else { missingTrunc = true; break; }
    }
  }
  return { s, sid, total, have, missing, missingTrunc, repaired, armorRepaired, parityHave, armorHave, dense: isDense, denseBits, hadParity: parityHave > 0,
           multiSession: sessions.length > 1 ? sessions.length : 0 };
}
// Fill holes in `map` (1-based part index -> payload text) from the parity parts. Mutates map; returns how
// many parts were rebuilt. Every step is guarded: recovery is a best-effort bonus, and a malformed or
// hostile parity part must leave the user exactly where they were, never worse.
// Dispatches on the encoding reassembleParse already determined from the chunk tag — a fact read off the
// text, not a guess — to the matching field/alphabet implementation.
function rsRepair(map, total, parityRaw, isDense){
  return isDense ? rsRepairDense(map, total, parityRaw) : rsRepairB64(map, total, parityRaw);
}
function rsRepairB64(map, total, parityRaw){
  const byBlock = new Map();
  let coreLen = -1, per = -1;
  for(const raw of parityRaw){
    if(raw.length <= RS_META) continue;
    const blk = dec64(raw.slice(0, RS_HDR_BLK)), row = dec64(raw.slice(RS_HDR_BLK, RS_HDR_BLK + RS_HDR_ROW)), len = dec64(raw.slice(RS_HDR_BLK + RS_HDR_ROW, RS_META));
    if(blk < 0 || row < 0 || len < 0 || row >= RS_HALF) continue;
    // every parity part of a send states the same core length and shard size; a disagreement means parts
    // from two different packings are mixed in the box, and guessing between them would corrupt the image
    if(coreLen < 0){ coreLen = len; per = raw.length - RS_META; }
    else if(coreLen !== len || per !== raw.length - RS_META) return 0;
    let m = byBlock.get(blk);
    if(!m){ m = new Map(); byBlock.set(blk, m); }
    m.set(row, b64ToSyms(raw.slice(RS_META), per));
  }
  if(per <= 0 || coreLen <= 0) return 0;
  // The stated length must reproduce the sender's part count, or this parity belongs to another payload.
  // Compare against the PADDED length, not the core: the sender chunked b64 including its '=' padding, so
  // when that padding straddles a boundary the final part can be padding alone — ceil(core/per) is then
  // one short of total and this guard would silently switch recovery off for a perfectly good send.
  const paddedLen = coreLen + ((B64_CYCLE_CHARS - coreLen % B64_CYCLE_CHARS) % B64_CYCLE_CHARS);
  if(Math.ceil(paddedLen / per) !== total) return 0;
  let repaired = 0;
  for(const [blk, parity] of byBlock){
    const start = blk * RS_BLOCK;
    const n = Math.min(RS_BLOCK, total - start);
    if(n < RS_MIN_PARTS || start < 0 || start >= total) continue;
    const present = new Map();
    let holes = 0;
    for(let i=0;i<n;i++){
      const payload = map.get(start + i + 1);
      if(payload === undefined){ holes++; continue; }
      // strip Base64 padding: '=' has no field element. Only the final part can carry it.
      present.set(i, b64ToSyms(payload.replace(/=+$/, ""), per));
    }
    if(!holes) continue;
    let out = null;
    try { out = rsDecode(n, per, present, parity); } catch { out = null; }
    if(!out) continue;   // not enough parity for this block — leave its holes for the user to chase
    for(const [i, syms] of out){
      const idx = start + i + 1;
      const startCh = (idx - 1) * per;
      // a rebuilt shard is always `per` symbols; trim the last part back to the true payload length and
      // restore the Base64 padding, which is derived from that length rather than transmitted
      // A rebuilt shard is always `per` symbols; cut it back to however much real payload this part covers.
      let text = symsToB64(syms).slice(0, Math.max(0, Math.min(per, coreLen - startCh)));
      // Then restore whatever Base64 padding falls inside THIS part's span. The padding is not simply
      // "on the last part": the sender chunked core+padding, so at some payload sizes the '=' characters
      // straddle a boundary — one on the second-to-last part, one on the last. Treating it as last-part-
      // only produced a payload one character too long, which decoded to a corrupt image.
      const padHere = Math.max(0, Math.min(startCh + per, paddedLen) - Math.max(startCh, coreLen));
      text += B64_PAD.repeat(padHere);
      map.set(idx, text);
      repaired++;
    }
  }
  return repaired;
}
// The Compact equivalent of rsRepairB64, over GF(2^14). Same block-by-block structure and the same
// "refuse rather than guess" posture at every step, but genuinely simpler in one respect: dense text has
// no Base64-style '=' padding, so there is no padding-boundary bookkeeping at all — coreLen IS the payload
// length, and a rebuilt shard needs only a straight trim, never a restored suffix.
function rsRepairDense(map, total, parityRaw){
  const byBlock = new Map();
  let coreLen = -1, per = -1;
  for(const raw of parityRaw){
    if(raw.length <= RS14_META) continue;
    const blk = dec14(raw.slice(0, RS_HDR_BLK)), row = dec14(raw.slice(RS_HDR_BLK, RS_HDR_BLK + RS_HDR_ROW)), len = dec14(raw.slice(RS_HDR_BLK + RS_HDR_ROW, RS14_META));
    if(blk < 0 || row < 0 || len < 0 || row >= RS_HALF) continue;
    // every parity part of a send states the same core length and shard size; a disagreement means parts
    // from two different packings are mixed in the box, and guessing between them would corrupt the image
    if(coreLen < 0){ coreLen = len; per = raw.length - RS14_META; }
    else if(coreLen !== len || per !== raw.length - RS14_META) return 0;
    let m = byBlock.get(blk);
    if(!m){ m = new Map(); byBlock.set(blk, m); }
    m.set(row, denseToSyms(raw.slice(RS14_META), per));
  }
  if(per <= 0 || coreLen <= 0) return 0;
  // The stated length must reproduce the sender's part count, or this parity belongs to another payload.
  // No padding correction needed — dense text has none, unlike the Base64 path this mirrors.
  if(Math.ceil(coreLen / per) !== total) return 0;
  let repaired = 0;
  for(const [blk, parity] of byBlock){
    const start = blk * RS_BLOCK;
    const n = Math.min(RS_BLOCK, total - start);
    if(n < RS_MIN_PARTS || start < 0 || start >= total) continue;
    const present = new Map();
    let holes = 0;
    for(let i=0;i<n;i++){
      const payload = map.get(start + i + 1);
      if(payload === undefined){ holes++; continue; }
      present.set(i, denseToSyms(payload, per));
    }
    if(!holes) continue;
    let out = null;
    try { out = RS14.decode(n, per, present, parity); } catch { out = null; }
    if(!out) continue;   // not enough parity for this block — leave its holes for the user to chase
    for(const [i, syms] of out){
      const idx = start + i + 1;
      const startCh = (idx - 1) * per;
      // a rebuilt shard is always `per` symbols; trim it back to however much real payload this part covers
      const text = symsToDense(syms).slice(0, Math.max(0, Math.min(per, coreLen - startCh)));
      map.set(idx, text);
      repaired++;
    }
  }
  return repaired;
}


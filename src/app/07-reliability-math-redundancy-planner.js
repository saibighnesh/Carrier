/* ---------- reliability mathematics for the redundancy planner ---------- */
// "Light or Strong?" has a real answer, and it is computable. What the user actually wants is: how much
// parity makes it overwhelmingly likely the image arrives complete, given how lossy this pipe is?
//
// Model. A send is n data parts plus k parity, so n+k parts go out and the receiver needs any n of them.
// If each part is lost independently with probability p, the number lost is Binomial(n+k, p) and the send
// survives when at most k are lost. But p is NOT known — it is estimated from a handful of past sends —
// so treating a noisy estimate as exact would systematically under-provision. Instead p carries a Beta
// posterior and the reliability is the POSTERIOR PREDICTIVE, integrating over everything p might be:
//
//   P(lose i of m) = integral over p of C(m,i) p^i (1-p)^(m-i) * Beta(p; a, b) dp
//                  = C(m,i) * B(a+i, b+m-i) / B(a,b)          <- Beta-Binomial, closed form
//
// That closed form is why this is cheap enough to run on every keystroke. With little evidence the
// posterior is wide, the predictive has fat tails, and the planner asks for more parity on its own —
// which is the correct response to uncertainty rather than a fudge factor bolted on afterwards.

// Lanczos approximation to log-gamma (g=7, n=9). Accurate to ~15 significant figures over the range used
// here, and it keeps every factorial in log space: C(60000, 30000) overflows a double, its log does not.
const LANCZOS = [
  676.5203681218851, -1259.1392167224028, 771.32342877765313,
  -176.61502916214059, 12.507343278686905, -0.13857109526572012,
  9.9843695780195716e-6, 1.5056327351493116e-7
];
function lgamma(z){
  if(z < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * z)) - lgamma(1 - z);   // reflection
  z -= 1;
  let x = 0.99999999999980993;
  for(let i=0;i<LANCZOS.length;i++) x += LANCZOS[i] / (z + i + 1);
  const t = z + LANCZOS.length - 0.5;
  return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(x);
}
const logChoose = (n, k) => (k < 0 || k > n) ? -Infinity : lgamma(n + 1) - lgamma(k + 1) - lgamma(n - k + 1);
const lbeta = (x, y) => lgamma(x) + lgamma(y) - lgamma(x + y);

// P(at most k of m parts lost), with the loss rate marginalised over Beta(a,b).
// Summed smallest-term-first and in log space, so a tail of very small probabilities doesn't lose
// precision to the leading term.
function betaBinomTail(m, k, a, b){
  if(k >= m) return 1;
  if(k < 0) return 0;
  const denom = lbeta(a, b), terms = [];
  for(let i=0;i<=k;i++) terms.push(logChoose(m, i) + lbeta(a + i, b + m - i) - denom);
  terms.sort((x, y) => x - y);
  let s = 0;
  for(const t of terms) s += Math.exp(t);
  return Math.min(1, s);
}
// the same tail with p known exactly — used to show the user a plain "at this loss rate" figure
function binomTail(m, k, p){
  if(k >= m) return 1;
  if(k < 0) return 0;
  if(p <= 0) return 1;
  if(p >= 1) return 0;   // k < m already returned above (first line), so a certain loss on every part always fails
  const lp = Math.log(p), lq = Math.log1p(-p), terms = [];
  for(let i=0;i<=k;i++) terms.push(logChoose(m, i) + i * lp + (m - i) * lq);
  terms.sort((x, y) => x - y);
  let s = 0;
  for(const t of terms) s += Math.exp(t);
  return Math.min(1, s);
}

// Observed loss history as a Beta posterior. Conjugate updating: Beta(a,b) + L losses in N parts becomes
// Beta(a+L, b+N-L). The prior is deliberately informative — 2% loss carrying the weight of 50 parts — so
// a first send with no history plans against something sane instead of the 50% a uniform prior implies.
const LOSS_PRIOR_A = 1, LOSS_PRIOR_B = 49;
// loss-history aging: once the observation count passes LOSS_HISTORY_CAP, divide both counts by
// LOSS_HISTORY_AGE_DIVISOR so a transport that used to be bad but is now fine can be believed again,
// instead of an un-aged counter holding a grudge forever.
const LOSS_HISTORY_CAP = 4000, LOSS_HISTORY_AGE_DIVISOR = 2;
// a stored observation count above this is implausible (aging caps real counts far below it), so treat it
// as corrupt/tampered storage and reset rather than trust it.
const LOSS_COUNT_SANITY_MAX = 1e9;
// The loss rate is a property of the TRANSPORT, and the app already knows which one is selected. A
// 60k-character WhatsApp message either arrives or doesn't; 160-character SMS parts drop individually and
// often. Blending them gives an estimate wrong for both — SMS evidence over-provisions WhatsApp, and the
// WhatsApp-dominated rate under-provisions SMS badly. Everything else here is already per-app (msgLimit,
// the meter, the .txt name, the tab title); this was the one per-transport property kept globally.
// storage key for loss history. LOSS_KEY_LEGACY is the pre-per-app key (now also the per-app key's prefix);
// the migration below reads and clears it, and the live key appends the chat-app limit.
const LOSS_KEY_LEGACY = "carrier_loss";
const lossKey = () => `${LOSS_KEY_LEGACY}_${msgLimit}`;
// One-time migration of pre-per-app evidence, attributed to the app currently selected rather than
// discarded: a user with real history shouldn't lose it, and their last-used app is the best guess.
// Deliberately lazy rather than an IIFE at load. Running it at load means merely *loading* this section
// touches storage and depends on msgLimit and the ls* wrappers already existing — a load-order coupling
// that broke four test harnesses the moment this section moved. Doing it on first read has no ordering
// requirement at all.
let lossMigrated = false;
function migrateLoss(){
  if(lossMigrated) return;
  lossMigrated = true;
  const legacy = lsGet(LOSS_KEY_LEGACY);
  if(legacy !== null && lsGet(lossKey()) === null){ lsSet(lossKey(), legacy); lsRemove(LOSS_KEY_LEGACY); }
}
function lossPosterior(){
  migrateLoss();
  const rec = lsGet(lossKey());
  let lost = 0, seen = 0;
  if(rec){
    const m = /^(\d+),(\d+)$/.exec(rec);
    if(m){ lost = +m[1]; seen = +m[2]; }
    if(lost > seen || seen > LOSS_COUNT_SANITY_MAX){ lost = 0; seen = 0; lsRemove(lossKey()); }   // corrupt/tampered
  }
  return { a: LOSS_PRIOR_A + lost, b: LOSS_PRIOR_B + (seen - lost), lost, seen };
}
// Observations already folded into the posterior, keyed by app + session id + part count. Without the
// dedup, every press of Reveal counted the SAME send again: three clicks on one 11-part send with 2 losses
// stored 2,11 then 4,22 then 6,33. That doesn't surface as a visible error, it surfaces as a plausible one
// — the estimated loss rate is permanently too high and Auto quietly over-buys parity on every later send.
// The app is part of the key (not just sid+total) because #lossReset only clears the CURRENT app's stored
// posterior — without app-scoping here, a reset-then-re-reveal of a send already counted for this app would
// stay permanently excluded (the key never leaves the Set), while clearing the whole Set on reset would
// instead let an unrelated, still-valid app's already-counted send double-count if revisited later. Scoping
// the key lets #lossReset remove exactly the entries that belong to the app it's actually resetting.
// In-memory only: a reload followed by re-pasting the same message will count it again, which is far rarer
// than a second click and not worth persisting a growing set of keys to prevent.
const countedSends = new Set();
// Fold one send into the loss model, at most once per app. `unarrived` is the count of parts that never
// showed up and are not coming without a resend — zero on the success path, the outstanding count on the
// failure one.
function observeSend(r, unarrived){
  if(!r || !r.total || !r.sid) return;
  // only sends that carried recovery are evidence: without parity the receiver chases parts by hand and
  // reveals at zero missing, which would teach the model this pipe never loses anything
  if(!r.hadParity) return;
  const key = `${msgLimit}:${r.sid}:${r.total}`;
  if(countedSends.has(key)) return;
  countedSends.add(key);
  recordLoss(Math.min(r.total, (r.repaired || 0) + Math.max(0, unarrived)), r.total);
}
// Record an observation. Ages the history by halving once it gets long, so a pipe that used to be bad but
// is now fine can actually be believed again — an un-aged counter would hold a grudge forever.
function recordLoss(lost, seen){
  if(!(seen > 0) || lost < 0 || lost > seen) return;
  migrateLoss();
  const p = lossPosterior();
  let L = p.lost + lost, N = p.seen + seen;
  while(N > LOSS_HISTORY_CAP){ L = Math.round(L / LOSS_HISTORY_AGE_DIVISOR); N = Math.round(N / LOSS_HISTORY_AGE_DIVISOR); }
  lsSet(lossKey(), `${L},${N}`);
}

// The block layout the encoder will ACTUALLY produce. The planner has to model the send that ships, not an
// idealised one, so every block chunkify() will emit as data must appear here — coded or not. Two cases
// decline to code a block: fewer than two parts in it (nothing to rebuild from — chunkify never emits parity
// for that trailing remainder either), and blocks past what the one-character block index in the parity
// header can address. Only the first case ends the layout early (it's always the last, trailing block); the
// second must NOT stop enumeration — parityChunks() stops emitting parity chunks past the ceiling (nothing
// left to compute), but the data chunks for every later block still ship, bare. Breaking here too used to
// make the layout — and so the survival probability and "N parts left uncoded" count derived from it — quietly
// drop every block past the ceiling instead of counting them as uncoded, overstating reliability on any send
// long enough to cross it.
// `ceiling` is how many blocks the parity header can address, and it differs by codec — Base64's block
// index is one 6-bit character (RS_BLOCK_CEILING.b64 = 64), dense's is one 14-bit character
// (RS_BLOCK_CEILING.dense = 16384). Defaults to the Base64 value so every pre-existing caller (and the
// whole layout test suite) keeps behaving exactly as before without being touched.
function rsBlockLayout(total, kFor, ceiling = RS_BLOCK_CEILING.b64){
  const out = [];
  for(let start=0; start<total; start+=RS_BLOCK){
    const n = Math.min(RS_BLOCK, total - start);
    if(n < RS_MIN_PARTS){ out.push({ n, k: 0 }); break; }              // always the trailing block — nothing follows it
    const coded = (start / RS_BLOCK) < ceiling;
    out.push({ n, k: coded ? Math.max(0, Math.min(RS_HALF, kFor(n))) : 0 });
  }
  return out;
}
// Whole-image survival: every block must survive, so it is the product over the real layout — not one
// block's probability raised to the block count. Blocks differ in size (a 45-part send is 32 then 13) and
// an uncoded block survives only if every one of its parts arrives.
function imageProb(layout, a, b){
  let p = 1;
  for(const blk of layout) p *= betaBinomTail(blk.n + blk.k, blk.k, a, b);
  return p;
}
const uncodedParts = layout => layout.reduce((n, blk) => n + (blk.k ? 0 : blk.n), 0);

// Smallest k such that the whole image arrives with probability >= target, measured against the layout
// that will really be emitted. Reports how many parts ended up with no protection, so a caller can say so
// rather than presenting an unreachable target as if parity were the answer.
// Cost ceiling. Optimising reliability without bounding cost spends everything it has: at 30% measured
// loss a 24-part send solves to k=23, i.e. 47 messages to paste for one image, reported as a success. That
// is arithmetically right and practically absurd — past this point the useful advice is a smaller image or
// the .txt as a file, not more insurance. The fixed levels were capped at 25% by construction; Auto
// removed that ceiling for a reliability target and nothing replaced it.
const RS_COST_CAP = 0.5;   // parity per block may not exceed half the block's data parts
function planParity(total, target, post, ceiling = RS_BLOCK_CEILING.b64){
  const { a, b } = post || lossPosterior();
  const hard = Math.min(RS_HALF, Math.max(1, Math.min(RS_BLOCK, total)));
  const kMax = Math.max(1, Math.min(hard, Math.ceil(Math.min(RS_BLOCK, total) * RS_COST_CAP)));
  // Blocks past the ceiling are always uncoded (k=0) regardless of which k this search is trying — their
  // probability contribution and part count don't change between iterations, so compute that tail once
  // instead of re-walking it inside the k loop. Keeps this O(kMax * ceiling) instead of O(kMax * total/RS_BLOCK)
  // once a send runs past the ceiling (reachable on a tight per-message limit like SMS on a large image).
  const codedTotal = Math.min(total, ceiling * RS_BLOCK);
  const tail = codedTotal < total ? rsBlockLayout(total - codedTotal, () => 0, 0) : [];
  const tailProb = tail.length ? imageProb(tail, a, b) : 1;
  const tailUncoded = uncodedParts(tail);
  let best = null;
  for(let k=0;k<=kMax;k++){
    const codedLayout = rsBlockLayout(codedTotal, () => k, ceiling);
    const p = imageProb(codedLayout, a, b) * tailProb;
    if(!best || p > best.imageProb) best = { k, imageProb: p, codedLayout };
    if(p >= target){
      const layout = codedLayout.concat(tail);
      return { k, imageProb: p, layout, blocks: layout.length, uncoded: uncodedParts(codedLayout) + tailUncoded, met: true, capped: false };
    }
  }
  // target unreachable within the cost ceiling — stop at the ceiling and report what was achieved
  const layout = best.codedLayout.concat(tail);
  return { k: best.k, imageProb: best.imageProb, layout, blocks: layout.length, uncoded: uncodedParts(best.codedLayout) + tailUncoded, met: false, capped: kMax < hard };
}


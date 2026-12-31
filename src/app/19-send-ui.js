/* ---------- SEND ui ---------- */
const prefersReducedMotion = ()=>window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const scrollBehavior = ()=>prefersReducedMotion() ? "auto" : "smooth";
// every scroll-into-view in the app wants the same thing: the nearest edge, animated unless the user
// asked for reduced motion. Name it once so the seven call sites can't drift in behavior or block value.
const scrollIntoViewNearest = el => el.scrollIntoView({behavior:scrollBehavior(), block:"nearest"});
let lastChunks = [], thumbUrl = null, refreshing = false, pendingRefresh = false, copyAllBusy = false, lastTxtUrl = null;
let lastPreviewBytes = null, lastPreviewMime = "image/webp";   // latest compressed bytes, for the full-size zoom tab
const copyAllLabel = () => lastChunks.length === 1 ? "Copy message" : "Copy all messages";
// which parts have already gone out — copied to the clipboard, or written into a saved .txt. Keyed by the chunk TEXT, not its index: any
// control or password change re-packs into different strings, so a mark can never bleed onto a payload
// it wasn't made against, while an identical re-render (mode switch, bfcache restore, a no-op refresh)
// keeps the user's place in a long send. Pruned to the live chunk list on every render.
const sentChunks = new Set();
// set when a re-pack discarded marks the user had earned — see renderChunks()
let staleSend = false;
// last pack() result and the inputs that produced it, so a no-op refresh doesn't mint a new session id
let packKey = null, packB64 = null;
// last compressOnce() result — the canvas encode is the most expensive step in refresh() and its inputs
// change far less often than refresh() runs
let imgKey = null, imgCache = null, imgMimeCache = "image/webp";
// which imgKey the CURRENT thumbUrl actually depicts — distinct from imgKey itself because minting a new
// thumbUrl is skipped while Send is hidden (no point rebuilding a preview no one can see), so thumbKey can
// lag imgKey even right after a cache miss. Whenever they differ AND Send is visible, the preview is stale
// and gets rebuilt from imgCache — on the miss that caused it, or on a later cache HIT that arrives after
// Send becomes visible again, which would otherwise never re-mint at all.
let thumbKey = null;

// EVERY input pack() consumes must be listed here, and every additional input chunkify() consumes must be
// listed below. Omitting one does not fail loudly — it silently serves a cached payload while the panel
// reports a change that never happened, so the control appears to work and produces nothing. That has
// happened twice: #196 left out msgLimit and the Chat app dropdown became inert (six SMS-sized chunks
// sitting under "Fits in a single WhatsApp message"), and #214 left out textCodec and the Compact control
// became inert the same way. Neither is visible in the diff that causes it, because the defect is a line
// NOT written, and no test catches it because both halves are individually correct.
// These two functions exist so that adding a setting means adding it to a list that is obviously for that
// purpose, rather than remembering to edit a template literal elsewhere in the file.
const packInputs = (maxDim, quality, password) =>
  [loadToken, maxDim, quality, password, textCodec, cpxlOn, qualityMode].join("|");
const chunkInputs = packKeyStr =>
  [packKeyStr, msgLimit, recoveryLevel].join("|");
// chunking is keyed separately: it depends on msgLimit, which pack() never sees
let chunkKey = null;
const nextUnsentIndex = () => lastChunks.findIndex(c => !sentChunks.has(c));
// compose the Send-mode tab title. Pasting a long payload means living in the chat app, not here, so the
// tab strip is the only place a user can see how far along the send is without switching back. Called
// from refresh() (payload changed) and paintSent() (a part was sent), so the count never goes stale.
function updateSendTitle(){
  if(!srcImage || sendHidden()) return;
  const fname = srcImage._name || "";
  const total = lastChunks.length;
  if(!fname || !total) return;
  let sent = 0;
  for(const c of lastChunks) if(sentChunks.has(c)) sent++;
  const msgLabel = total === 1 ? "1 msg"
    : sent === 0     ? `${total} msgs`
    : sent  <  total ? `${sent}/${total} sent`
    :                  `all ${total} sent ✓`;
  // when it splits into multiple parts, name the target app so a user juggling several Carrier tabs can
  // tell which chat each one is being sized for
  const appTag = total > 1 ? ` · ${activeAppName("this app")}` : "";
  const lockPrefix = $("#pass").value ? "🔒 " : "";   // mark a locked send in the tab title
  document.title = `${lockPrefix}${fname} · ${msgLabel}${appTag} — Carrier`;
}
// repaint the copied marks on the cards, the "copy next" button, and the summary line. Cheap enough to
// call on every mark — it only touches the ≤CHUNK_RENDER_CAP cards actually in the DOM.
function paintSent(){
  const total = lastChunks.length;
  const multi = total > 1;   // a single-message payload has nothing to keep track of
  let sent = 0;
  if(multi) for(const c of lastChunks) if(sentChunks.has(c)) sent++;
  const next = multi ? nextUnsentIndex() : -1;
  const prog = $("#sendProg"), nextBtn = $("#copyNext"), resetBtn = $("#resetSent");
  if(multi){
    if(next >= 0){
      // end any "Copied N ✓" flash before relabelling. flashButton captures the resting label when the
      // flash starts and restores it on expiry, so a second Copy-next within the 1.2 s window would put
      // the PREVIOUS part number back on a button that has already advanced.
      cancelFlash(nextBtn);
      nextBtn.textContent = `Copy message ${next+1}`;
      nextBtn.setAttribute("aria-label", `Copy message ${next+1} of ${total} — the next one not yet copied`);
      nextBtn.title = `Copies message ${next+1} of ${total} and marks it off`;
    }
    // "That's all of them" rather than a bare state line: on the final part paintSent() hides the button
    // the click was on, so flashButton writes its "Copied 15 ✓" into a node that is already display:none
    // and the one action that completes the send is the only one that appears to do nothing. The ordering
    // can't be reversed — flashButton captures the resting label, and relabelling across a live flash is
    // the stale-label bug from #174 — so the acknowledgement belongs here, in the live region that is
    // already announcing the count.
    prog.textContent = sent >= total
      ? `That's all ${total} parts sent. ✓ Nothing left to copy.`
      : `Sent ${sent} of ${total} parts — next up: part ${next+1}.`;
    prog.className = sent >= total ? "note ok" : "note";   // set BEFORE the hidden toggle — className assignment wipes it
  }
  // the chord falls through to Copy all for a single message, so the hint must not promise a "next" one
  $("#sendKbdHint").innerHTML = multi
    ? "<kbd>Ctrl/Cmd</kbd>+<kbd>Enter</kbd> copies the next message"
    : "<kbd>Ctrl/Cmd</kbd>+<kbd>Enter</kbd> copies the message";
  nextBtn.classList.toggle("hidden", !multi || next < 0);
  // only worth offering part-way through: at 0 sent it duplicates Copy all, at fully sent there is nothing left
  const restBtn = $("#copyRest");
  restBtn.classList.toggle("hidden", !multi || sent === 0 || next < 0);
  if(multi && sent > 0 && next >= 0){
    const left = total - sent;
    restBtn.textContent = `Copy remaining ${left}`;
    restBtn.setAttribute("aria-label", `Copy the ${left} message${plural(left)} not yet sent, as one block`);
  }
  resetBtn.classList.toggle("hidden", !multi || sent === 0);
  // the stale warning outranks the progress line: it is about the parts already gone, not the ones left
  if(staleSend){
    prog.className = "note err";
    prog.textContent = "These are new messages — the image or its settings changed, so anything you already sent belongs to the old version and the recipient can't combine the two. Send again from part 1.";
  }
  prog.classList.toggle("hidden", !staleSend && (!multi || sent === 0));
  $("#chunks").querySelectorAll(".chunk").forEach(el=>{
    const i = +el.querySelector(".data").dataset.i;
    const isSent = multi && sentChunks.has(lastChunks[i]);
    el.classList.toggle("sent", isSent);
    // plain text inside the listitem, so the state reaches a screen reader without a live region
    el.querySelector(".sentmark").textContent = isSent ? "✓ sent" : "";
  });
  updateSendTitle();   // keep the tab-strip count in step with the marks
}
// record that a chunk made it to the clipboard. Takes the chunk TEXT itself, not an index into
// lastChunks — every caller that copies asynchronously must snapshot what it actually sent before its
// own await, since a debounced refresh() can reassign lastChunks to a new array (new session id) while
// that await is outstanding. Re-deriving the chunk from a post-await index would mark whatever the NEW
// array holds at that position — a payload that was never actually copied — instead of the one that was.
// The membership check below covers the copy itself resolving AFTER such a repack: without it, an
// orphaned chunk from the old payload would still clear staleSend, silently hiding the "these are new
// messages, resend from part 1" warning renderChunks() may have just raised for the payload actually on
// screen — the exact failure this whole function exists to prevent, just reachable one step further out.
// Never marks on a failed copy — a mark the user didn't earn would make them skip a part and ship an
// unassemblable message.
// Batch form, for #copyAll/#copyRest: one Set build + one paintSent() for the whole batch, not one per
// chunk — looping markSent() over a large batch would redo the O(n) liveness scan and the O(n) paintSent()
// once per chunk, needlessly O(n²) for a large multi-part send (SMS-limit sends run into the thousands).
function markSentBatch(chunks){
  const live = new Set(lastChunks);
  const toMark = chunks.filter(c => c != null && !sentChunks.has(c) && live.has(c));
  if(!toMark.length) return;
  for(const c of toMark) sentChunks.add(c);
  staleSend = false;   // the user has started sending THIS payload — the warning has done its job
  paintSent();
}
// Single-chunk form, for #copyNext/.copyone/the copy-event listener. Plain .includes() rather than routing
// through markSentBatch: both are an O(n) scan either way for one chunk, but a fresh `new Set(lastChunks)`
// on every per-click copy has real allocation cost a batch call doesn't, for no benefit at n=1.
function markSent(c){
  if(c == null || sentChunks.has(c) || !lastChunks.includes(c)) return;
  sentChunks.add(c);
  staleSend = false;
  paintSent();
}
async function refresh(){
  // Send-panel visibility is as much a precondition as srcImage — mirrors the check updateSendTitle()
  // already makes for the same reason. A caller that doesn't go through the debounce (autoFit's direct
  // `await refresh()`) or a re-arm from the pendingRefresh path below can land here after the user has
  // switched to Receive; bailing immediately skips the whole compress/pack/chunk pass in that case. The
  // caches below (imgKey/packKey/chunkKey) are deliberately NOT re-gated on this after their own awaits —
  // only !srcImage (Start over) invalidates them — so a mode switch mid-pass still gets to keep whatever
  // it already computed; only the DOM-writing tail (guarded separately, below) is skipped.
  if(!srcImage || sendHidden()) return;
  // Captured now, re-checked after every await below via isStale() (see its comment for why the token
  // matters, not just !srcImage). Without this, a slow pass for the old image (a big photo with Strong
  // recovery yields cooperatively for seconds) could finish AFTER the new image's own refresh() was
  // already blocked behind `refreshing` and queued via pendingRefresh — writing the OLD
  // image's thumbnail, chunks, and stats under the NEW image's already-displayed filename, momentarily
  // making the copyable chunk text belong to the wrong image, until the queued pass self-corrects.
  const myToken = loadToken;
  // one check shared by every post-await recheck below, so a future added step can't copy just the
  // `!srcImage` half and silently reintroduce the stale-pass bug this token exists to catch.
  const stale = () => isStale(myToken);
  if(refreshing){ pendingRefresh = true; return; }
  refreshing = true;
  try {
  let q = +$("#quality").value, d = +$("#maxdim").value;
  // "Original quality" mode overrides both controls: encode at native resolution (longest side, capped at
  // ORIG_MAX_DIM so CPXL can still handle it) and at ORIG_QUALITY. drawScaled only ever shrinks, so passing a
  // dimension >= the source keeps it 1:1; compressOnce's existing best-of then returns bit-exact CPXL on flat
  // content and visually-lossless WebP on photos. Keyed below via qualityMode so toggling re-encodes.
  if(qualityMode === "original"){
    const native = Math.max(srcImage.naturalWidth || 0, srcImage.naturalHeight || 0);
    d = native > 0 ? Math.min(ORIG_MAX_DIM, native) : ORIG_MAX_DIM;
    q = ORIG_QUALITY;
  }
  // The compression cache sits ABOVE compressOnce for the same reason the pack cache exists below it:
  // refresh() fires on password keystrokes, chat-app changes, Compact and Recovery toggles — none of
  // which move a pixel — and each was re-running the full canvas resize + WebP encode anyway. On a large
  // photo that is the single most expensive step in the pass, spent producing a byte-identical result.
  // Keyed on exactly what compressOnce consumes: the source image (loadToken) and the two encode settings.
  const imgKeyNow = `${loadToken}|${d}|${q}|${cpxlOn}|${qualityMode}`;
  let img;
  if(imgKey === imgKeyNow && imgCache !== null){
    img = imgCache;
    srcMime = imgMimeCache;   // encodeCanvas sets this global as a side effect; restore it on a cache hit
  } else {
    img = await compressOnce(d, q);
    if(stale()) return;   // Start over — or Start over followed by a new load — ran during compression — abandon this stale pass
    imgKey = imgKeyNow; imgCache = img; imgMimeCache = srcMime;
  }
  // the preview only changes when the pixels do — rebuild it when thumbKey has fallen behind imgKey (a
  // fresh miss above, or a hit that arrived after being skipped earlier while hidden), and only if there's
  // a panel to show it in — no point minting a blob no one can see, or writing into a hidden #thumb.
  if(thumbKey !== imgKey && sendVisible()){
    if(thumbUrl) URL.revokeObjectURL(thumbUrl);
    // a CPXL payload is our internal codec, not something the browser can render — decode it to a PNG for
    // the preview (and for the click-to-zoom, which mints its own URL from lastPreviewBytes)
    let pvBytes = img, pvMime = srcMime;
    if(srcMime === CPXL_MIME){ const disp = await cpxlToDisplay(img); if(stale()) return; pvBytes = disp.bytes; pvMime = disp.mime; }
    const blob = new Blob([pvBytes], {type:pvMime});
    thumbUrl = URL.createObjectURL(blob);
    lastPreviewBytes = pvBytes; lastPreviewMime = pvMime;   // keep the bytes so a zoom can mint its own URL
    $("#thumb").src = thumbUrl;
    thumbKey = imgKey;
  }
  // pack with current password to get true size — use the raw value (no trim): a password is an
  // exact secret, and trimming let an all-whitespace entry collapse to "" and ship UNENCRYPTED.
  // pwValue() (see PW_MAX's comment) applies the same cap key derivation must never exceed.
  const pw = pwValue("pass");
  // Reuse the previous pack when nothing that feeds it changed. refresh() runs on a mode switch and on a
  // bfcache restore, not only on a real edit, and every pack re-chunks under a NEW session id — with a
  // password it also re-encrypts under a new IV, so even the bytes differ. Without this cache, tabbing to
  // Receive and back silently invalidated every part already pasted into the chat, and (since #180) put a
  // "settings changed" warning on screen when the user had changed nothing.
  // Keyed on everything pack() consumes: the source (loadToken changes on a new file or Start over), the
  // two encode settings that determine the bytes, and the password.
  // textCodec belongs here because pack() consumes it. Leaving it out made the Compact control inert —
  // the cache served the previous Base64 payload and the panel reported a change that hadn't happened.
  // Exactly the defect #196 fixed for the Chat app dropdown, reintroduced by adding a setting without
  // adding it to the key. Anything pack() reads has to be in this string.
  const packKeyNow = packInputs(d, q, pw);
  let b64;
  if(packKey === packKeyNow && packB64 !== null){
    b64 = packB64;
  } else {
    b64 = await pack(img, srcMime, pw);
    if(stale()) return;   // Start over — or Start over followed by a new load — ran during packing — don't repopulate the cleared UI, or a stale one, with this pass's result.
    // NOT gated on Send-panel visibility, unlike the guards around it: this only caches packKey/packB64
    // (no DOM write happens here), and pack() is the one step expensive enough to matter — a password
    // means a fresh 250k-round PBKDF2 derivation. Discarding this cache because the user switched to
    // Receive mid-pack would force redoing that derivation on the very next switch back to Send, for no
    // benefit (there's nothing to protect here that the tail guard below doesn't already cover).
    packKey = packKeyNow; packB64 = b64;
  }
  // Chunking depends on msgLimit; packing does not. Keeping chunkify() inside the cache-miss branch made
  // the Chat app dropdown inert — changing it moves msgLimit but nothing in the pack key, so the cache hit
  // and lastChunks kept the previous app's split. The fit note reads msgLimit directly and did update, so
  // the panel contradicted itself: "Fits in a single WhatsApp message ✓" above six 160-char SMS chunks.
  // A real limit change SHOULD mint a new session id — the boundaries differ, so parts already sent can't
  // be reused — and #180's warning then correctly says the send has to restart.
  const chunkKeyNow = chunkInputs(packKeyNow);
  if(chunkKey !== chunkKeyNow){
    // chunkify yields cooperatively when recovery is on (see yieldToMain) rather than blocking the tab for
    // the full encode — which means Start Over can now run to completion WHILE this await is outstanding,
    // same class of guard as the pack() await just above.
    lastChunks = await chunkify(b64);
    if(stale()) return;   // Start over — or Start over followed by a new load — ran during chunking —
    // abandon this stale pass. Not gated on Send visibility either, same reasoning as the pack() cache
    // just above — this only caches chunkKey/lastChunks.
    chunkKey = chunkKeyNow;
  }
  // Everything from here down writes into #send's DOM (stats, meter, notes, #lockPanel/#outPanel,
  // updateSendTitle) — unlike the caching above, none of it is worth doing if the user has since switched
  // to Receive (mirrors the precondition updateSendTitle() itself already checks). The entry guard at the
  // top of this function catches most cases; this covers the one it can't — a mode switch landing while
  // this call was already past it, mid-compress/pack/chunk.
  if(sendHidden()) return;
  // stats
  const origBytes = srcImage._bytes || 0;
  // re-encoding an already-optimized small source to WebP can end up larger — don't print a
  // ">100% of original" under a stat labelled "Compressed"; say so honestly instead
  let pctOrig = "";
  if(origBytes){
    const smaller = img.length < origBytes;   // compare actual bytes, not the rounded percentage below —
    // a 0.3% shrink (e.g. 997 of 1000 bytes) rounds to 100%, and `pct < 100` alone called that "no smaller
    // than original" while claiming the opposite of what actually happened
    const pct = Math.min(COMPRESS_PCT_DISPLAY_CAP, Math.round(img.length / origBytes * PERCENT_SCALE));   // capped just under full (if
    // tiny) reduction never displays as "100% of original" — a contradiction of the "smaller" label itself
    pctOrig = smaller ? ` · ${pct}% of original` : " · no smaller than original";
  }
  // scope translate=no to the numbers/units only, so page-translation can still render the prose
  // ("% of original", "chars") while never rewriting the digits, KB/MB, or the × separator
  const outFmt = imageSubtypeLabel(srcMime);   // WEBP or JPEG — the encoder's chosen format
  // In Original mode the pixels are kept at native resolution, so the fidelity of the decoded image is worth
  // stating: a CPXL payload is bit-exact (lossless), anything else is WebP at ORIG_QUALITY — visually lossless
  // but not pixel-identical. Suppressed in Fit mode, where the image was downscaled and "bit-exact" would mislead.
  const fidelity = qualityMode === "original" ? (srcMime === CPXL_MIME ? " · bit-exact" : " · visually lossless") : "";
  $("#sizeOut").innerHTML = `${noTranslate(fmtKB(img.length))} <small>${outFmt ? `${noTranslate(outFmt)} · ` : ""}${noTranslate(`${img._w}×${img._h}`)}${fidelity}${pctOrig}</small>`;
  // With Compact on, show what it saved against the Base64 the user would otherwise be pasting. The
  // character count alone is only meaningful next to the number it replaced — "6,352 chars" means
  // nothing on its own, "half of 12,704" is the entire point of the setting.
  // derive the container size back out of the dense text rather than re-guessing it from the parts. The
  // char-count-only inverse is genuinely ambiguous (see D2_PAY above — r=2,3 collide and r=4,5 collide), so
  // guessing from ceil(8n/14) alone silently recovers the wrong n for 4 of every 7 byte lengths. The header
  // symbol resolves that exactly (it carries n mod 7), and dense2ByteLength() already does — reuse it.
  // That helper is the O(1) half of dense2ToBytes(): only the size is wanted here, so decoding the whole
  // container on every debounced refresh just to read .length off it was the entire cost for nothing.
  const b64Equiv = textCodec === "dense" ? b64CharCount(dense2ByteLength(b64)) : 0;
  // state the real fraction, not a slogan: v2 is 6/14 = 43% of Base64, and "half" would overstate it
  const savedTag = (b64Equiv > b64.length)
    ? ` <small>chars · ${Math.round(b64.length / b64Equiv * PERCENT_SCALE)}% of ${b64Equiv.toLocaleString()} as Base64</small>`
    : " <small>chars</small>";
  $("#charOut").innerHTML = `${noTranslate(b64.length.toLocaleString())}${savedTag}`;
  // name the encoding actually in use. This said "once Base64-encoded" unconditionally, which is simply
  // untrue for a Compact send — and it is the one tooltip a user checks when working out why the
  // character count halved, so a wrong answer there undermines the feature it is describing.
  $("#charOut").title = textCodec === "dense"
    ? `≈ ${fmtKB(b64.length * UTF8_BYTES_PER_DENSE_CHAR)} of text once Compact-encoded (each character is 3 bytes of UTF-8)`
    : `≈ ${fmtKB(b64.length)} of text once Base64-encoded`;
  $("#msgOut").textContent = lastChunks.length;
  const dataCount = chunkDataCount(), parityCount = lastChunks.length - dataCount;
  const appName = activeAppName("chat");
  // the headline number is everything the user has to paste; the breakdown says how much of it is the
  // image and how much is insurance, which is the figure they need to judge the recovery setting
  $("#msgOut").title = parityCount > 0
    ? `${lastChunks.length} ${appName} messages to send — ${dataCount} carrying the image, ${parityCount} recovery`
    : `${lastChunks.length} ${appName} message${plural(lastChunks.length)} to send`;
  $("#encTag").textContent = pw ? " · 🔒 encrypted" : "";   // tell the user the copied text is locked
  // meter (fill of one message) — divide by the real data capacity (limit minus the chunk prefix),
  // not the raw limit, so at small app limits the % doesn't read "under" while already spilling to 2 parts
  const ratio = Math.min(1, b64.length / Math.max(1, msgLimit - chunkPrefixLen(lastChunks.length)));
  const meter = $("#meter"), fill = $("#meterFill");
  const pct = (ratio*PERCENT_SCALE).toFixed(PCT_DECIMALS_WHOLE);
  fill.style.width = pct + "%";
  $("#meterTrack").setAttribute("aria-valuenow", pct);
  // when the payload spills past one message the fill pins at 100%, which alone tells a screen-reader
  // user nothing about how far over — append the actual part count so the announcement is meaningful
  $("#meterTrack").setAttribute("aria-valuetext",
    lastChunks.length > 1 ? `Over the single-message limit — ${lastChunks.length} parts` : `${pct}% of single-message limit`);
  meter.classList.toggle("over", lastChunks.length > 1);
  meter.classList.toggle("near", lastChunks.length === 1 && ratio > METER_NEAR_RATIO);   // amber warning as a single message fills up, before it splits
  const note = $("#fitNote");
  const app = activeAppName("this app");
  $("#meterTrack").title = `How full one ${app} message is — over 100% splits into multiple parts`;   // name the app the limit is for
  $("#meterTrack").setAttribute("aria-label", `${app} message size`);   // name the app for screen readers too, not just the tooltip
  if(lastChunks.length === 1){
    note.className = "note ok";
    note.textContent = `Fits in a single ${app} message. ✓`;
  } else {
    note.className = "note warn";
    // below MIN_FITTABLE_BYTES "lower quality to fit" is impossible advice (e.g. SMS); see its definition.
    const canFitOne = targetBytes() >= MIN_FITTABLE_BYTES;
    note.textContent = canFitOne
      ? `Sending as ${lastChunks.length} parts — lower quality or size to fit in one message.`
      : `Sending as ${lastChunks.length} parts — ${app}'s per-message limit is too small to fit an image in one message.`;
  }
  // WebP keeps an alpha channel; the JPEG fallback cannot. On a browser without WebP encoding, a
  // transparent PNG or GIF is silently flattened onto black — the sender sees their own thumbnail with
  // the same flattening and has no reason to suspect the format, only that "it looks wrong now". Say it.
  const flattened = srcMime === "image/jpeg" && srcImage._alpha === true;
  const alphaNote = $("#alphaNote");
  alphaNote.classList.toggle("hidden", !flattened);
  alphaNote.textContent = flattened
    ? "This image has transparent areas, and your browser can only encode JPEG here — the transparency is filled in rather than kept. The recipient sees what the preview shows."
    : "";
  setOutputStale(false);   // this pass produced the chunks below — they match what's on screen again
  showCompact();
  showPlan();
  showLossHistory();
  renderChunks();
  $("#lockPanel").classList.remove("hidden");
  $("#outPanel").classList.remove("hidden");
  // NOTE: don't scroll/focus #outPanel here. #outPanel only first appears via handleFile's initial
  // refresh, and handleFile already scrolls+focuses #tunePanel right after — so focusing #outPanel here
  // fought that, producing a double smooth-scroll and a focus that jumped #outPanel → #tunePanel.
  updateSendTitle();
  } catch(err) {
    // debounced callers (queueRefresh → setTimeout) don't await refresh(), so without this catch a
    // compress/encode/pack rejection became a silent unhandled rejection — the stats just froze.
    if(!stale()){   // still ignore failures from a pass abandoned by Start over — or by Start over followed by a new load, which changes srcImage back to truthy but not back to what THIS pass was for
      const note = $("#fitNote");
      note.className = "note err";
      note.textContent = "Couldn't compress that image: " + (err instanceof Error ? err.message : String(err));
      // the stats, meter, count and chunk cards below all still describe the LAST SUCCESSFUL pass, so the
      // panel now shows a red error above a complete, copyable payload built at settings the user is no
      // longer looking at. Don't tear the chunks down — the user may be part-way through sending them —
      // but stop presenting them as current.
      setOutputStale(true);
    }
  } finally {
    refreshing = false;
    if(pendingRefresh){ pendingRefresh = false; queueRefresh(); }
  }
}
// mark the output panel as describing an older compression than the controls show. Visual dimming plus a
// stated reason — dimming alone would read as "disabled", which these messages are not: they are valid,
// copyable, and still the user's best payload until a re-encode succeeds.
function setOutputStale(stale){
  $("#outPanel").classList.toggle("stale", stale);
  const n = $("#staleNote");
  n.classList.toggle("hidden", !stale);
  n.textContent = stale
    ? "These messages are from the last compression that worked — not the settings above. Change a setting to try again."
    : "";
}
// Explain the redundancy in the terms the user is actually trading in: how many extra messages, and how
// likely the image is to arrive whole. A parity count with no stated reason is a number to be ignored.
function showPlan(){
  const el = $("#planNote");
  const total = lastChunks.length;
  const level = recoveryLevel;
  // No recovery means there is no plan to report. Showing one anyway printed the NO-protection figure
  // under a heading that has meant "what your recovery bought you" since #201 — a true number in a place
  // that made it mean the opposite.
  if(!total || level === "off"){ el.classList.add("hidden"); el.textContent = ""; return; }
  // the DATA part count comes from the chunk header, not from #msgOut — that stat counts every message
  // the user has to send, parity included, which is the right thing to show there and the wrong input here.
  // chunkDataCount() is the one place that derivation lives — this used to re-run the same regex inline,
  // and its own fallback (bare `total`) wasn't even the same computation as chunkDataCount()'s clamped one
  // (Math.min(+m[1], lastChunks.length)), coincidentally equal today only because total already equals
  // lastChunks.length here. Exactly the class of drift-between-duplicates bug #196/#214/#221 were.
  const dataParts = chunkDataCount();
  const extra = total - dataParts;
  // the addressable-block ceiling differs by codec — see RS_BLOCK_CEILING
  const ceiling = textCodec === "dense" ? RS_BLOCK_CEILING.dense : RS_BLOCK_CEILING.b64;
  const post = lossPosterior();
  const pct = n => (n * PERCENT_SCALE).toFixed(n > PCT_FINE_THRESHOLD ? PCT_DECIMALS_FINE : PCT_DECIMALS_COARSE);
  // Quote the rate the planner is ACTUALLY using — the posterior mean — not the raw observed fraction.
  // Those differ, and by a lot early on: 4 losses in 26 parts is 15.4% raw but 6.6% posterior, because the
  // prior still carries weight. Stating the raw figure while computing from the posterior would let the
  // user redo the arithmetic and get a different answer, with no way to tell which number was wrong.
  // The raw counts are shown alongside so the estimate is auditable rather than merely asserted.
  const est = post.a / (post.a + post.b);
  const basis = post.seen > 0
    ? `an estimated ${pct(est)}% loss rate (${post.lost} of ${post.seen} part${plural(post.seen)} lost so far)`
    : `an assumed ${pct(LOSS_PRIOR_A / (LOSS_PRIOR_A + LOSS_PRIOR_B))}% loss rate — this device hasn't received a send yet`;
  if(level === "auto"){
    const plan = lastPlan || planParity(dataParts, RS_TARGET, post, ceiling);
    const bare = plan.uncoded || 0;
    el.className = plan.met ? "note ok" : "note warn";
    el.textContent = plan.met
      ? `Auto chose ${plan.k} recovery part${plural(plan.k)} per block (+${extra} message${plural(extra)}): about ${pct(plan.imageProb)}% chance this arrives complete, at ${basis}.`
      : `Recovery is capped at +${extra} message${plural(extra)} and reaches about ${pct(plan.imageProb)}%, at ${basis}.`
        + (bare ? ` ${bare} part${plural(bare)} can't be covered by recovery at all — lower the max size, or pick an app with a bigger per-message limit.`
                : " Insuring past this point costs more messages than the image itself — a smaller image, or sending the .txt as a file, beats buying more recovery.");
  } else {
    // a fixed level gets the same honest number, over the same real layout — its k varies with block size
    const layout = rsBlockLayout(dataParts, n => rsParityCount(n, level), ceiling);
    const prob = imageProb(layout, post.a, post.b);
    const bare = uncodedParts(layout);
    el.className = prob >= RS_TARGET ? "note ok" : "note warn";
    el.textContent = `${extra} recovery message${plural(extra)}: about ${pct(prob)}% chance this arrives complete, at ${basis}.`
      + (bare ? ` ${bare} part${plural(bare)} can't be covered by recovery.` : "")
      + (prob < RS_TARGET ? ` Auto would pick a level that clears ${Math.round(RS_TARGET * PERCENT_SCALE)}% where it can.` : "");
  }
  el.classList.remove("hidden");
}
// How many of lastChunks are data parts. Read from the <total> field of the first chunk rather than
// recomputed from the settings: the header is what the receiver will act on, so it is the authority.
function chunkDataCount(){
  if(!lastChunks.length) return 0;
  const m = /^PX[TCD]\/[0-9a-f]+\/\d+\/(\d+)\//.exec(lastChunks[0]);   // PXT, PXC or PXD — all carry <total>
  return m ? Math.min(+m[1], lastChunks.length) : lastChunks.length;
}
// The measured loss history drives every Auto decision, and it was invisible and unresettable — a run of
// bad luck, or a transport that has since improved, left an estimate the user could neither see nor
// correct. Shown per chat app, because that is how it is now stored.
function showLossHistory(){
  const post = lossPosterior();
  const el = $("#lossNote"), txt = $("#lossText");
  if(!post.seen){ el.classList.add("hidden"); txt.textContent = ""; return; }
  const rate = (post.a / (post.a + post.b) * PERCENT_SCALE).toFixed(PCT_DECIMALS_COARSE);
  txt.textContent = `${activeAppName("This app")}: ${post.lost} of ${post.seen} parts lost so far, so recovery plans for about ${rate}%.`;
  el.classList.remove("hidden");
}
$("#lossReset").addEventListener("click", ()=>{
  lsRemove(lossKey());
  // also forget which sends this app's posterior has already counted — otherwise a send observed before
  // the reset (e.g. Reveal clicked once already) can never be folded back into the fresh posterior if the
  // user reveals or copies-missing-parts on that same send again, silently defeating "plan from the
  // default assumption again". Scoped to this app's prefix only — a different app's already-counted send
  // must stay excluded from ITS still-valid posterior, or revisiting it later would double-count it.
  const prefix = `${msgLimit}:`;
  for(const key of countedSends) if(key.startsWith(prefix)) countedSends.delete(key);
  showLossHistory();
  if(srcImage) queueRefresh();   // the plan changes, so re-pack and re-price it
  $("#recovery").focus();        // this button hides itself — don't drop focus to <body>
});
// Compact encoding is a genuine trade, not a free win, and its direction depends on how the chosen app
// counts a message. Say which side of that line the user is on rather than leaving them to find out.
function showCompact(){
  const el = $("#compactNote");
  const app = activeAppName("this app");
  // Recovery now works under Compact too (GF(2^14): a parity symbol IS a dense character, the same trick
  // GF(2^6) does for Base64), so the control is never disabled here any more. It briefly was, before that
  // field existed — leaving that comment as the reason a future edit shouldn't reintroduce the disable.
  $("#recovery").title = RECOVERY_TITLE;
  if(textCodec !== "dense"){
    // only advertise it where it would actually pay — never beside SMS, where it is a loss
    if(msgLimit >= 2000 && lastChunks.length > 1){
      el.className = "note";
      el.textContent = `Compact would cut these ${lastChunks.length} messages by more than half — both sides need a Carrier that understands it.`;
      el.classList.remove("hidden");
    } else { el.classList.add("hidden"); el.textContent = ""; }
    return;
  }
  if(msgLimit <= SMS_LIMIT){
    // SMS counts septets, not characters: one non-Latin character forces UCS-2 and 70 per segment
    el.className = "note err";
    el.textContent = `Compact makes ${app} worse, not better — a non-Latin character drops SMS from 160 characters per segment to 70. Turn it off for ${app}.`;
  } else {
    el.className = "note ok";
    el.textContent = "Compact is on: 14 bits per character instead of 6 — 2.3x the density, under half the text. The recipient needs a Carrier that understands it.";
  }
  el.classList.remove("hidden");
}
// build one chunk card element for message i (data lazily set as textContent, not innerHTML)
// Single source of truth for what card i shows, consumed by both makeChunkCard (builds a new DOM node)
// and updateChunkCard (patches an existing one in place, below). Two independent renderers computing the
// same fields would be exactly the drift this project has been bitten by three times already (#196, #214,
// #221) — one function decides WHAT a card shows, the other two only decide HOW to paint it.
// A recovery part is not message 27 of 30 — it is recovery part 1 of 4, and the difference matters when
// the send goes wrong: these are the ones the recipient can manage without, and the ones worth resending
// last. Presenting them as ordinary messages hid that entirely.
// dataParts is optional — a caller mid-loop over the SAME lastChunks (renderChunks, for up to
// CHUNK_RENDER_CAP cards per render) passes it once, computed by chunkDataCount() a single time, instead
// of every card re-running that regex exec for a value that can't change mid-loop. Omit it (a lone test
// call, say) and this falls back to computing it itself, so the signature stays backward compatible.
function chunkCardContent(c, i, dataParts = chunkDataCount()){
  const total = lastChunks.length, isParity = i >= dataParts;
  return {
    isParity,
    pillLabel: isParity
      ? `RECOVERY ${i - dataParts + 1} / ${total - dataParts}`
      : (dataParts === 1 ? "SINGLE MESSAGE" : `MESSAGE ${i+1} / ${dataParts}`),
    pillTitle: isParity
      ? `Recovery part ${i - dataParts + 1} of ${total - dataParts} — lets the recipient rebuild a message that goes missing`
      : `Part ${i+1} of ${dataParts}`,
    chars: `${c.length.toLocaleString()} chars`,
    // A recovery part gets its own "RECOVERY n / m" pill above precisely so it isn't mistaken for an
    // ordinary message — these three fields used to say "message" unconditionally regardless of isParity,
    // so a screen-reader user pressing this same card's Copy button heard "Copy message 28 of 30" for a
    // part that's actually recovery part 3 of 5, losing the exact distinction the pill exists to convey.
    copyAriaLabel: isParity
      ? `Copy recovery part ${i - dataParts + 1} of ${total - dataParts}`
      : `Copy message ${i+1} of ${total}`,
    copyTitle: isParity
      ? `Copies recovery part ${i - dataParts + 1} of ${total - dataParts} to the clipboard`
      : `Copies message ${i+1} of ${total} to the clipboard`,
    dataAriaLabel: isParity
      ? `Recovery part ${i - dataParts + 1} of ${total - dataParts} content — use Copy button to copy`
      : `Message ${i+1} of ${total} content — use Copy button to copy`,
    preview: truncPreview(c),
  };
}
function makeChunkCard(c, i, dataParts){
  const el = document.createElement("div");
  el.className = "chunk";
  el.setAttribute("role","listitem");
  const d = chunkCardContent(c, i, dataParts);
  el.innerHTML =
    `<div class="head"><span class="pill${d.isParity ? " pill--recovery" : ""}" title="${d.pillTitle}">${d.pillLabel}</span>
     <span class="sentmark"></span>
     <span class="chunk-chars" style="font-family:var(--mono);font-size:10px;color:var(--faint);margin-right:auto;padding-left:10px">${d.chars}</span>
     <button type="button" class="copyone" data-i="${i}" aria-controls="sendProg" aria-label="${d.copyAriaLabel}" data-orig-label="${d.copyAriaLabel}" title="${d.copyTitle}">Copy</button></div>
     <div class="data" data-i="${i}" tabindex="0" role="group" translate="no" aria-label="${d.dataAriaLabel}"></div>`;
  el.querySelector(".data").textContent = d.preview;
  return el;
}
// Patch an EXISTING card in place instead of rebuilding it — the common case during a quality/size drag,
// where content changes every debounced tick (a new pack mints a new session id every time) but the
// SHOWN CARD COUNT usually doesn't. The old code called box.innerHTML="" and re-parsed up to 200 HTML
// strings on every 180ms tick regardless of whether the count changed; this only writes textContent and
// attributes on nodes that already exist, which is where the real cost of the old path was. Reads from
// the exact same chunkCardContent() makeChunkCard uses, so the two paths can never disagree about what a
// card should show for the same (c, i) — only how the DOM gets there differs.
function updateChunkCard(el, c, i, dataParts){
  const d = chunkCardContent(c, i, dataParts);
  const pill = el.querySelector(".pill");
  pill.textContent = d.pillLabel;
  pill.title = d.pillTitle;
  pill.className = "pill" + (d.isParity ? " pill--recovery" : "");
  el.querySelector(".chunk-chars").textContent = d.chars;
  const btn = el.querySelector(".copyone");
  btn.dataset.i = String(i);
  btn.dataset.origLabel = d.copyAriaLabel;
  btn.title = d.copyTitle;   // a hover tooltip, never shown mid-flash — safe to always refresh, unlike aria-label below
  // don't stomp an in-flight "Copied"/"Copy failed" flash — only refresh the resting label when at rest
  if(btn.textContent === "Copy") btn.setAttribute("aria-label", d.copyAriaLabel);
  const dataEl = el.querySelector(".data");
  dataEl.dataset.i = String(i);
  dataEl.setAttribute("aria-label", d.dataAriaLabel);
  dataEl.textContent = d.preview;
}
// Shared across renders (not recreated per renderChunks call) so an in-flight "Copied ✓" flash on a card
// that gets reused via updateChunkCard isn't orphaned by a fresh, empty WeakMap replacing the one its
// timer was registered against.
const copyoneTimers = new WeakMap();
function renderChunks(){
  const box = $("#chunks");
  // drop marks whose chunk text is no longer in the payload — a re-pack at a new quality/password
  // produces entirely different strings, so this clears the whole set in exactly the cases it should
  let dropped = 0;
  if(sentChunks.size){
    const live = new Set(lastChunks);
    for(const c of sentChunks) if(!live.has(c)){ sentChunks.delete(c); dropped++; }
  }
  // Dropping marks means this payload is not the one those parts came from: chunkify() mints a new
  // session id on every pack, so anything already pasted into the chat belongs to a session the receiver
  // will treat as a DIFFERENT image. The tracker resetting reads as "the tracker reset", not as "the four
  // messages you already sent are now dead" — and the sender's next move is to carry on from part 5 and
  // ship an unassemblable set. Say it plainly, and only when marks were actually discarded.
  staleSend = dropped > 0;
  if(!copyAllBusy){
    $("#copyAll").textContent = copyAllLabel();   // don't clobber active copy feedback
    // keep the tooltip honest: a single-message payload isn't "all chunks separated by a blank line"
    $("#copyAll").title = lastChunks.length === 1
      ? "Copies the message — paste it into your chat"
      : `Copies all ${lastChunks.length} messages separated by a blank line — paste the whole block into your chat`;
  }
  cancelFlash($("#saveTxt"));   // these chunks are freshly (re)built — a prior "Saved ✓" no longer applies
  // reflect the real count in the Save tooltip (mirrors the Copy-all tooltip) instead of a static "all messages"
  $("#saveTxt").title = lastChunks.length === 1
    ? "Downloads the message as a .txt file — send it as an attachment or keep it as a backup"
    : `Downloads all ${lastChunks.length} messages as a .txt file — send it as an attachment or keep it as a backup`;
  // reassure the user the copied/saved text is locked when a password is set
  const encNote = $("#pass").value ? " These messages are encrypted." : "";
  if(!copyAllBusy) $("#copyAll").title += encNote;
  $("#saveTxt").title += encNote;
  // render at most CHUNK_RENDER_CAP cards: a small chat-app limit (e.g. SMS) can split a photo into
  // thousands of parts, and rebuilding every card on each debounced refresh would freeze the page.
  // The full set is still in lastChunks, so Copy-all and Save-as-.txt always emit every part.
  const shown = Math.min(lastChunks.length, CHUNK_RENDER_CAP);
  // report the count that's actually IN the list, not the full total — otherwise a screen reader hears
  // "3,214 chunks" over a list that exposes only 200 listitems
  box.setAttribute("aria-label", lastChunks.length > CHUNK_RENDER_CAP
    ? `${lastChunks.length} message chunks — showing the first ${CHUNK_RENDER_CAP}`
    : `${lastChunks.length} message chunk${plural(lastChunks.length)}`);
  // Patch in place when the card COUNT hasn't changed since the last render — the common case while
  // dragging quality/size, where content changes every debounced tick (a new pack mints a new session id
  // every time) but how many parts are shown usually doesn't. Any count change (first render, growing,
  // shrinking, or crossing the CHUNK_RENDER_CAP boundary) falls back to a full rebuild, which stays
  // correct for every case update-in-place doesn't try to handle.
  // computed once per render pass, not once per card: it's a regex exec against lastChunks[0], which
  // can't change between cards in the same pass, so re-deriving it up to CHUNK_RENDER_CAP (200) times per
  // debounced render (every quality/size/password/recovery-level tick) was pure repeated work for a
  // constant. Threaded through to chunkCardContent() via makeChunkCard/updateChunkCard.
  const dataParts = chunkDataCount();
  if(box.children.length === shown){
    for(let i=0;i<shown;i++) updateChunkCard(box.children[i], lastChunks[i], i, dataParts);
  } else {
    box.innerHTML = "";
    for(let i=0;i<shown;i++) box.appendChild(makeChunkCard(lastChunks[i], i, dataParts));
  }
  // the "+N more" note lives OUTSIDE #chunks: a <p role="note"> is an illegal direct child of a role="list"
  const moreEl = $("#chunksMore");
  if(lastChunks.length > CHUNK_RENDER_CAP){
    const rest = lastChunks.length - CHUNK_RENDER_CAP;
    moreEl.textContent = `+${rest.toLocaleString()} more message${plural(rest)} not shown — use “Copy all messages” or “Save as .txt” to get every part.`;
    moreEl.classList.remove("hidden");
  } else {
    moreEl.textContent = ""; moreEl.classList.add("hidden");
  }
  paintSent();   // cards are current (built or patched) — re-apply whichever marks survived the prune above
  box.querySelectorAll(".copyone").forEach(b=>{
    b.onclick = async ()=>{
      const origLabel = b.dataset.origLabel;
      clearTimeout(copyoneTimers.get(b));
      const text = lastChunks[+b.dataset.i];
      try{
        await writeToClipboard(text);
        b.textContent = "Copied"; b.setAttribute("aria-label","Copied");
        markSent(text);
      }catch{
        b.textContent = "Failed"; b.setAttribute("aria-label","Copy failed");
      }
      copyoneTimers.set(b, setTimeout(()=>{ b.textContent="Copy"; b.setAttribute("aria-label",origLabel); },COPY_ONE_REVERT_MS));
    };
  });
}

// The print stylesheet un-clamps .data and hides the controls, i.e. it exists to put the chunks on paper —
// but .data holds a 280-char PREVIEW, so every printed part stopped at "…" and the printout couldn't be
// decoded, with nothing on the page admitting it. Swap the full text in for the print, then put the
// previews back. Bounded by CHUNK_RENDER_CAP: at most 200 cards exist, and #chunksMore already tells a
// reader on paper how many parts aren't shown at all.
function setChunkText(full){
  $("#chunks").querySelectorAll(".data").forEach(d=>{
    const c = lastChunks[+d.dataset.i];
    if(c == null) return;
    d.textContent = full ? c : (truncPreview(c));
  });
}
window.addEventListener("beforeprint", ()=>setChunkText(true));
window.addEventListener("afterprint", ()=>setChunkText(false));
// Safari fires no beforeprint/afterprint; matchMedia("print") is its equivalent hook
if(window.matchMedia){
  const mq = window.matchMedia("print");
  const onPrint = e => setChunkText(e.matches);
  if(mq.addEventListener) mq.addEventListener("change", onPrint);
  else if(mq.addListener) mq.addListener(onPrint);   // Safari < 14
}

// the .data box only shows a truncated preview (…) for performance, but it's user-select:all/cursor:copy,
// which invites a manual Ctrl-C. Intercept that copy and substitute the FULL chunk so a hand-copied card
// is never the unusable 280-char fragment the receiver can't decode.
$("#chunks").addEventListener("copy", e=>{
  const d = e.target.closest && e.target.closest(".data");
  if(!d) return;
  const i = +d.dataset.i;
  if(Number.isInteger(i) && lastChunks[i] != null && e.clipboardData){
    const text = lastChunks[i];
    e.clipboardData.setData("text/plain", text);
    e.preventDefault();
    markSent(text);   // a hand-copied card counts the same as one copied by its button
  }
});

let debounce;
function queueRefresh(){ clearTimeout(debounce); debounce = setTimeout(refresh, TUNE_DEBOUNCE_MS); }
// wait for an in-flight refresh() to land. Polls with setTimeout, NOT requestAnimationFrame: browsers
// stop firing rAF entirely in a hidden or backgrounded tab, so a user who started Auto-fit and switched
// away came back to a button frozen on "Fitting…" — and, because the Esc handler keys on that button's
// aria-busy to avoid wiping the session mid-fit, to a Send panel Esc couldn't reset either. setTimeout
// keeps firing when hidden (throttled to ~1 s). Bounded, so a wedged refresh reports an error instead of
// hanging forever. Resolves true when idle, false on timeout.
function waitForIdle(timeoutMs = WAIT_IDLE_TIMEOUT_MS, stepMs = WAIT_IDLE_STEP_MS){
  return new Promise(resolve=>{
    if(!refreshing) return resolve(true);
    const started = Date.now();
    const tick = ()=>{
      if(!refreshing) return resolve(true);
      if(Date.now() - started > timeoutMs) return resolve(false);
      setTimeout(tick, stepMs);
    };
    setTimeout(tick, stepMs);
  });
}

const autofitOrigHtml = $("#autofit").innerHTML;

// light the preset whose quality + size both match the current settings (none, if the user is off-grid)
function syncPresets(){
  const q = +$("#quality").value, d = +$("#maxdim").value;
  document.querySelectorAll(".preset").forEach(b=>{
    b.setAttribute("aria-pressed", (+b.dataset.q === q && +b.dataset.d === d) ? "true" : "false");
  });
}
// set the quality slider value, its ARIA value text, and the visible % readout together
function setQuality(q){
  const qEl = $("#quality");
  qEl.value = q; qEl.setAttribute("aria-valuetext", q + "%"); $("#qval").textContent = q + "%";
  syncPresets();
}

(()=>{
  const qEl = $("#quality");
  let q = lsGet(LS_QUALITY);
  const d = lsGet(LS_MAXDIM);
  // validate the stored quality the same way maxdim is validated below: an out-of-range or
  // non-numeric value (corrupt/tampered/cross-version) would otherwise show in the %readout and
  // aria-valuetext while the range input silently clamps to a different number — a desync.
  if(q !== null){
    const n = parseInt(q, DECIMAL_RADIX);
    if(Number.isInteger(n) && n >= +qEl.min && n <= +qEl.max) q = String(n);
    else { lsRemove(LS_QUALITY); q = null; }
  }
  setQuality(q || qEl.value);   // sync aria-valuetext + %readout on load, even at the default (no stored value)
  if(d && [...$("#maxdim").options].some(o => o.value === d)) $("#maxdim").value = d;
  else if(d) lsRemove(LS_MAXDIM);
  syncPresets();   // restored quality + maxdim are both set now — light the matching preset, if any
  // restore the chosen chat app; only accept a value that maps to a known limit
  const ml = lsGet(LS_MSGLIMIT);
  if(ml && MSG_LIMITS[ml]){ msgLimit = +ml; $("#chatLimit").value = ml; }
  else if(ml) lsRemove(LS_MSGLIMIT);
  const tc = lsGet(LS_CODEC);
  if(tc === "dense" || tc === "b64"){ textCodec = tc; $("#compact").value = tc; }
  else if(tc) lsRemove(LS_CODEC);
  const sh = lsGet(LS_SHRINK);
  if(sh === "on" || sh === "off"){ cpxlOn = sh === "on"; $("#shrink").value = sh; }
  else if(sh) lsRemove(LS_SHRINK);
  const qm = lsGet(LS_QMODE);
  if(qm === "fit" || qm === "original"){ qualityMode = qm; $("#qmode").value = qm; }
  else if(qm) lsRemove(LS_QMODE);
  syncQMode();
  // Remember whether the user keeps Advanced options open, like the other tune settings.
  if(lsGet(LS_ADV) === "1"){ $(".controls").classList.add("show-adv"); $("#advToggle").setAttribute("aria-expanded", "true"); }
  const rv = lsGet(LS_RECOVERY);
  if(rv && Object.prototype.hasOwnProperty.call(RS_LEVELS, rv)){ recoveryLevel = rv; $("#recovery").value = rv; }
  else if(rv) lsRemove(LS_RECOVERY);
})();

// `input` fires continuously while a range is dragged — once per pixel on a mouse, at sample rate on a
// touchscreen — and lsSet is a synchronous, disk-backed, main-thread write. One slow drag across 20–92
// was several hundred writes of a value the user was still choosing; only the last one is ever read, and
// only on the next page load. Coalesce to a trailing write, the same treatment queueRefresh already gives
// the recompression on this exact path. Flushed on pagehide so a tab closed mid-drag still persists.
let persistTimer, pendingPersist = null;
function queuePersist(k, v){
  pendingPersist = pendingPersist || {};
  pendingPersist[k] = v;
  clearTimeout(persistTimer);
  persistTimer = setTimeout(flushPersist, PERSIST_DEBOUNCE_MS);
}
function flushPersist(){
  clearTimeout(persistTimer);
  if(!pendingPersist) return;
  for(const k in pendingPersist) lsSet(k, pendingPersist[k]);
  pendingPersist = null;
}
$("#quality").addEventListener("input", e=>{ const v = e.target.value; setQuality(v); queuePersist(LS_QUALITY, v); queueRefresh(); });
$("#maxdim").addEventListener("change", e=>{ queuePersist(LS_MAXDIM, e.target.value); syncPresets(); queueRefresh(); });
// Original mode overrides quality + max dimension, so disable those controls (and the one-tap presets and
// Auto-fit that only move them) while it is active — leaving them live would invite the user to drag a slider
// that does nothing. Fit mode re-enables them.
function syncQMode(){
  const orig = qualityMode === "original";
  ["#quality", "#maxdim", "#autofit"].forEach(sel => { const el = $(sel); if(el) el.disabled = orig; });
  document.querySelectorAll(".preset").forEach(b => { b.disabled = orig; });
}
$("#qmode").addEventListener("change", e=>{ qualityMode = e.target.value; queuePersist(LS_QMODE, e.target.value); syncQMode(); queueRefresh(); });
// switching chat app changes the per-message char budget → re-chunk and redraw the meter/stats
const CUSTOM_LIMIT_MIN = 20, CUSTOM_LIMIT_MAX = 200000;
// Custom is deliberately session-only — not persisted. Restoring it on load would mean either trusting
// an arbitrary localStorage number forever (no MSG_LIMITS entry to validate it against, unlike every
// preset) or building a second validated-restore path just for this one option. Every appName/appTag call
// site already falls back safely for an msgLimit with no MSG_LIMITS entry (that's what makes this whole
// feature low-risk to add), so forgetting it on reload costs the user re-typing a number, not correctness.
// Pure: given the raw text from the custom-limit field, decides whether it's empty (nothing typed —
// not yet an error), a valid whole number in range, or invalid. String(n) !== raw is doing real work,
// not belt-and-suspenders: parseInt alone would accept "12.5" (-> 12) and "1e3" (-> 1) as if they were
// clean integers. Kept DOM-free so it's testable the same way targetBytes/dec64/chunkCardContent are.
const customLimitErrorText = () => `Enter a whole number between ${CUSTOM_LIMIT_MIN} and ${CUSTOM_LIMIT_MAX.toLocaleString()}.`;
function parseCustomLimit(raw){
  raw = raw.trim();
  if(raw === "") return {empty:true};
  const n = parseInt(raw, DECIMAL_RADIX);
  if(!Number.isInteger(n) || String(n) !== raw || n < CUSTOM_LIMIT_MIN || n > CUSTOM_LIMIT_MAX){
    return {empty:false, ok:false, error:customLimitErrorText()};
  }
  return {empty:false, ok:true, value:n};
}
function applyCustomLimit(){
  const field = $("#chatLimitCustom"), err = $("#chatLimitCustomErr");
  // type="number"'s .value reads back as "" whenever the typed text fails the field's number grammar
  // (e.g. "1e", a bare "-", "20-") — the browser calls this badInput, not "empty". Checked here, ahead of
  // parseCustomLimit, because from .value alone that state is indistinguishable from nothing typed yet, and
  // was silently swallowed as "not an error" — msgLimit stayed at its previous value with zero feedback,
  // even though the field visibly still shows whatever garbled text the user typed.
  if(field.validity.badInput){ err.textContent = customLimitErrorText(); err.classList.remove("hidden"); field.setAttribute("aria-invalid", "true"); return; }
  const result = parseCustomLimit(field.value);
  if(result.empty){ err.classList.add("hidden"); field.removeAttribute("aria-invalid"); return; }
  if(!result.ok){ err.textContent = result.error; err.classList.remove("hidden"); field.setAttribute("aria-invalid", "true"); return; }
  err.classList.add("hidden");
  field.removeAttribute("aria-invalid");
  msgLimit = result.value;
  queueRefresh();
}
$("#chatLimit").addEventListener("change", e=>{
  const custom = e.target.value === "custom";
  $("#chatLimitCustomRow").classList.toggle("hidden", !custom);
  if(custom){ $("#chatLimitCustom").focus(); applyCustomLimit(); return; }
  clearTimeout(customLimitDebounce);   // switching away from Custom must cancel any pending validation —
  // otherwise a badInput field's stale timer fires after this row is hidden and unconditionally re-shows
  // the error, since applyCustomLimit's badInput check runs before the (now-moot) parseCustomLimit call
  $("#chatLimitCustomErr").classList.add("hidden");
  $("#chatLimitCustom").removeAttribute("aria-invalid");
  msgLimit = +e.target.value; queuePersist(LS_MSGLIMIT, e.target.value); queueRefresh();
});
let customLimitDebounce;
$("#chatLimitCustom").addEventListener("input", ()=>{
  clearTimeout(customLimitDebounce);
  customLimitDebounce = setTimeout(applyCustomLimit, TUNE_DEBOUNCE_MS);   // same debounce as every other tune control
});
// changing redundancy re-chunks (and resizes every part), so it goes through the same debounce
$("#recovery").addEventListener("change", e=>{ recoveryLevel = e.target.value; queuePersist(LS_RECOVERY, e.target.value); queueRefresh(); });
$("#compact").addEventListener("change", e=>{ textCodec = e.target.value; queuePersist(LS_CODEC, e.target.value); queueRefresh(); });
$("#shrink").addEventListener("change", e=>{ cpxlOn = e.target.value === "on"; queuePersist(LS_SHRINK, e.target.value); queueRefresh(); });
// drop the cached derived key the instant the password changes — don't retain the previous secret's key
// in the heap until Start over, and don't let a future cache-keying refactor risk encrypting under a
// stale key. getKeyMaterial re-derives on the next pack; correctness no longer rests only on its equality check.
$("#pass").addEventListener("input", ()=>{ keyCache = null; });
$("#pass").addEventListener("input", queueRefresh);
// advisory passphrase-strength meter: scores length + character variety, purely a nudge (never blocks)
const PW_LABELS = ["", "Weak", "Fair", "Good", "Strong"];
// character-count thresholds the meter rewards: one length point per threshold reached (8, 12, 16 chars)
const PW_LEN_TIERS = [8, 12, 16];
// variety bonus kicks in at this many of the four character classes {lower, upper, digit, symbol}
const PW_VARIETY_MIN = 3;
function pwScore(v){
  if(!v) return 0;
  const len = PW_LEN_TIERS.reduce((a, t) => a + (v.length >= t ? 1 : 0), 0);
  const variety = (/[a-z]/.test(v)?1:0) + (/[A-Z]/.test(v)?1:0) + (/\d/.test(v)?1:0) + (/[^A-Za-z0-9]/.test(v)?1:0);
  const s = len + (variety >= PW_VARIETY_MIN ? 1 : 0);      // 0 .. PW_LEN_TIERS.length + 1 (the top rung = last PW_LABELS index)
  return Math.max(1, Math.min(PW_LABELS.length - 1, s));   // clamp to the last PW_LABELS index; any non-empty password is at least Weak
}
let lastPwScore = -1;
const PW_MAX = 128;   // the maxlength on both password fields — effectively part of the wire format
// both fields carry maxlength="128" in the static markup (so the cap holds before JS runs); mirror PW_MAX
// onto them at startup so the live cap follows this constant, not a hand-kept copy in two <input> tags.
$("#pass").maxLength = $("#rpass").maxLength = PW_MAX;
// the size meter's progressbar maxes out at a full single message = PERCENT_SCALE percent. The static
// markup carries aria-valuemax="100" so assistive tech reads it before JS runs; mirror PERCENT_SCALE on
// at startup so the live ceiling follows the constant rather than a hand-kept copy in the attribute.
$("#meterTrack").setAttribute("aria-valuemax", PERCENT_SCALE);
// maxlength truncates in silence. A pasted 200-character diceware passphrase becomes its first 128 with
// no message and no visual cue in a field showing dots, so the user records and shares a secret that is
// not the one that encrypted the payload. It still round-trips inside Carrier — the receive field
// truncates identically — which is exactly what makes it hard to notice.
// The limit itself must NOT be raised: a sender on a newer build encrypting with the full string while a
// receiver on an older build truncates would fail decryption for two people who typed the same
// passphrase. So say it instead. 128 characters is far past diminishing returns for PBKDF2 input; this
// is about the user knowing what their secret actually is.
// The truncation itself is enforced explicitly (every site that feeds a password field into key
// derivation or its own strength display goes through this), not merely assumed from maxlength — a
// password manager that autofills by assigning .value directly bypasses the browser's native typing/paste
// truncation entirely, which would otherwise let the FULL untruncated string reach key derivation while
// pwTruncNote (below) keeps insisting only 128 are used. One helper so a future call site can't read the
// field directly and forget the slice.
const pwValue = id => $("#"+id).value.slice(0, PW_MAX);
function pwTruncNote(id, noteId){
  const inp = $("#"+id), n = $("#"+noteId);
  if(inp.value.length >= PW_MAX){
    n.classList.remove("hidden");
    // worded to be true whether the user typed exactly PW_MAX or pasted more and lost the rest: maxlength
    // drops the excess before it ever reaches value, so from here the two are indistinguishable, and
    // asserting "your passphrase was cut" to someone who typed exactly 128 would be a lie.
    n.textContent = `This field holds ${PW_MAX} characters, and it's full. If you pasted a longer passphrase, only these first ${PW_MAX} are in use — and only they will open the message.`;
  } else {
    n.classList.add("hidden"); n.textContent = "";
  }
}
$("#pass").addEventListener("input", ()=>pwTruncNote("pass", "passTrunc"));
$("#rpass").addEventListener("input", ()=>pwTruncNote("rpass", "rpassTrunc"));
function updatePwStrength(){
  // sliced to PW_MAX for the same reason pack()'s own read is (see PW_MAX's comment): scoring characters
  // past the point key derivation actually uses would show a strength the real key doesn't have — an
  // autofilled 200-character passphrase reading "Strong" while only its first 128 characters are live
  const v = pwValue("pass");
  const meter = $("#pwMeter"), label = $("#pwStrength");
  if(!v){ meter.className = "pwmeter hidden"; label.classList.add("hidden"); lastPwScore = 0; return; }
  const s = pwScore(v);
  meter.className = `pwmeter s${s}`;   // #pwMeter is aria-hidden — cheap to restyle every keystroke
  if(s === lastPwScore) return;        // band unchanged: don't touch the aria-live label, or every
  lastPwScore = s;                     // keystroke at the same level re-announces "Passphrase strength: …"
  label.classList.remove("hidden");
  label.textContent = `Passphrase strength: ${PW_LABELS[s]}`;
  label.style.color = s <= 1 ? "var(--danger)" : s >= 4 ? "var(--ok)" : "var(--send)";
}
$("#pass").addEventListener("input", updatePwStrength);
// crypto.subtle is undefined in a non-secure context — Carrier over plain http:// on a LAN, the same
// context that takes out the clipboard. The password field stayed inviting, and typing in it threw a
// TypeError inside pack() that surfaced through refresh()'s catch as "Couldn't compress that image:
// Cannot read properties of undefined (reading 'importKey')". Compression was fine; encryption was
// impossible; nothing in that message said so, and it reads as "this photo is broken".
// Disable both fields rather than leave a control that can only fail, and say why. Unencrypted send and
// receive are untouched and keep working.
if(!(window.crypto && crypto.subtle)){
  const why = "Password locking needs a secure page — open this file directly, or serve it over https://. Sending and receiving without a password still work.";
  [["pass","passHint"], ["rpass", null]].forEach(([id, hintId])=>{
    const inp = $("#"+id);
    inp.disabled = true;
    inp.placeholder = "Password unavailable on this page";
    const tog = document.querySelector(`.pwtoggle[data-target="${id}"]`);
    if(tog) tog.disabled = true;
    if(hintId){ const h = $("#"+hintId); h.className = "note err"; h.textContent = why; }
  });
  // the receive side has no standing hint element, so put it where a locked message would send the user
  const rn = $("#rNote"); rn.className = "note err"; rn.textContent = why;
}
// one-tap quality presets: set quality + max size together, persist, and recompress
function applyPreset(q, d){
  setQuality(q);
  if([...$("#maxdim").options].some(o => o.value === String(d))) $("#maxdim").value = String(d);
  // through the same queue as the slider, not a direct lsSet: a write still pending from a drag would
  // otherwise land after this one and clobber the preset the user just chose
  queuePersist(LS_QUALITY, String(q));
  queuePersist(LS_MAXDIM, String(d));
  syncPresets();   // re-run now that maxdim is set too, so setQuality's earlier pass (old dim) is corrected
  queueRefresh();
}
document.querySelectorAll(".preset").forEach(b=>{
  b.addEventListener("click", ()=>{ if(srcImage) applyPreset(+b.dataset.q, +b.dataset.d); });
});
// the controls autoFit overwrites when it lands — disabled while it searches so a mid-fit change isn't
// silently discarded. #autofit itself is handled separately (it also swaps its label and aria-busy).
// #compact is here for a different reason: autoFit doesn't write it, but budget() (below) reads
// textCodec live on every one of the up to 42 encode iterations, and Compact's 14 bits/char vs Base64's 6
// swings the byte budget ~2.3x — unlike the password field, which IS deliberately left live because it
// only ever adds a fixed per-payload overhead, not a different meaning for "budget" mid-search. Toggling
// Compact mid-fit would validate later iterations against a budget inconsistent with earlier ones in the
// same run, the exact silent-inconsistency class this freeze exists to prevent.
// NOT #startOver: autoFit checks srcImage between every encode and abandons cleanly when it goes null,
// so Start over is the working cancel for a long fit (42 encodes on a big image is several seconds).
// Disabling it would take away the only way out.
const TUNE_CONTROLS = ["#quality", "#maxdim", "#chatLimit", "#chatLimitCustom", "#compact"];
function setTuneDisabled(off){
  TUNE_CONTROLS.forEach(sel => { $(sel).disabled = off; });
  document.querySelectorAll(".preset").forEach(b => { b.disabled = off; });
}
$("#autofit").addEventListener("click", async ()=>{
  if(!srcImage) return;
  // See isStale()'s comment for why this needs the token, not just !srcImage.
  const myToken = loadToken;
  const stale = () => isStale(myToken) || sendHidden();
  const btn = $("#autofit");
  btn.disabled = true;
  btn.textContent = "Fitting…";
  btn.setAttribute("aria-busy","true");
  const fitNote = $("#fitNote");
  // freeze the tuning controls for the duration. autoFit ends by writing its own quality/max-size and
  // clearing the pending debounce, so a change made mid-fit was silently thrown away — the user watched
  // the slider they had just moved snap to a different number with no explanation. Disabling says so.
  // The password field stays live on purpose: autoFit reads it inside its budget on every iteration
  // precisely so a password typed mid-fit is accounted for.
  setTuneDisabled(true);
  try{
    const best = await autoFit((d, i, total) => { btn.textContent = `Fitting… ${d}px (${i}/${total})`; });
    // Start over, or a mode switch to Receive, during the fit — mode tabs stay clickable throughout (only
    // TUNE_CONTROLS/.preset are frozen above), so this is reachable. Bail before mutating anything below:
    // writing #maxdim/quality and persisting them would silently change the user's Send settings behind
    // their back while they're looking at Receive and never asked for it.
    if(!best || stale()) return;
    const hitFallback = best.fallback === true;   // real success at {25,256} no longer masquerades as the fallback
    clearTimeout(debounce);
    if(!await waitForIdle()) throw new Error("Timed out waiting for the current compression to finish.");
    if(stale()) return;   // re-check: waitForIdle() is itself an await gap the user could switch away (or load a different image) during
    clearTimeout(debounce);
    $("#maxdim").value = String(best.d);
    setQuality(best.q);
    if(!hitFallback){   // persist a working fit — including a legitimate one that landed on the minimum rung
      queuePersist(LS_QUALITY, String(best.q));
      queuePersist(LS_MAXDIM, String(best.d));
    }
    await refresh();
    if(stale()) return;   // re-check: refresh() is itself an await gap — it bails internally on its own staleness,
    // but this handler still needs to skip writing fitNote for an image that's no longer the one showing
    // named once here, not per-branch, so the fallback and success messages below can't drift apart on
    // whether they mention the app at all — matching refresh()'s own "Fits in a single WhatsApp message. ✓"
    const app = activeAppName("this app");
    if(hitFallback){
      fitNote.className = "note warn";
      fitNote.textContent = `Image too large to fit in a single ${app} message at any quality. Using minimum settings — recipient may see visible compression.`;
    } else {
      // the meter/stats update visually either way, but a screen-reader user hears nothing once aria-busy
      // clears unless something is actually said here — fitNote is role="status", an implicit live region,
      // so this is the one announcement a non-sighted user gets that the fit succeeded and what it landed on.
      const n = lastChunks.length;
      fitNote.className = "note ok";
      fitNote.textContent = `Fit at ${best.d}px, quality ${best.q} — ${n===1 ? `now fits in a single ${app} message.` : `now ${n} ${app} messages.`}`;
    }
  } catch(err) {
    fitNote.className = "note err";
    fitNote.textContent = "Auto-fit failed: " + (err instanceof Error ? err.message : String(err));
  } finally {
    setTuneDisabled(false);
    btn.disabled = false;
    btn.innerHTML = autofitOrigHtml;
    btn.removeAttribute("aria-busy");
    // disabling the button dropped keyboard focus to <body> for the duration of the fit; return it to the
    // button now — but only if focus is still adrift (don't yank it back if the user moved on meanwhile)
    if(document.activeElement === document.body) btn.focus();
  }
});
let copyAllTimer;
$("#copyAll").addEventListener("click", async ()=>{
  if(!lastChunks.length) return;   // nothing packed yet — same guard saveTxt uses
  const b = $("#copyAll");
  clearTimeout(copyAllTimer);
  copyAllBusy = true;   // suppress renderChunks() label overwrite during the feedback window
  const restore = ()=>{ copyAllBusy = false; b.textContent = copyAllLabel(); b.removeAttribute("aria-label"); };
  // snapshot now, not after the await: a debounced refresh() reassigns lastChunks to a new array (new
  // session id) on every repack, and the clipboard text has to be what was true when the click happened.
  // markSentBatch (below) separately re-checks each of these against the LIVE lastChunks before marking
  // any of them or touching staleSend, in case a repack lands while writeToClipboard is in flight — the
  // text sent is still this snapshot regardless, but crediting it as "sent" only makes sense if it's still
  // the payload actually on screen.
  const chunks = lastChunks;
  try{
    await writeToClipboard(chunks.join("\n\n"));
    markSentBatch(chunks);   // the whole payload is on the clipboard — mark whichever of it is still live
    b.textContent = chunks.length === 1 ? "Copied ✓" : "Copied all ✓";
    b.setAttribute("aria-label", chunks.length === 1 ? "Copied the message" : `Copied all ${chunks.length} messages`);
    copyAllTimer = setTimeout(restore, COPY_ALL_REVERT_MS);
  }catch{
    b.textContent = COPY_FAIL; b.setAttribute("aria-label",COPY_FAIL_ARIA);
    copyAllTimer = setTimeout(restore, COPY_ALL_REVERT_MS);
  }
});
// Copy-next: the practical way to send a multi-part payload. Pasting a 12-part image into a chat means
// twelve alternating copy/paste trips, and the only thing tracking which part you're on is your memory —
// one skipped or repeated part and the receiver just sees "still need part 7". This copies the lowest
// part not yet copied, marks it, and scrolls its card into view so the next tap is already in place.
$("#copyNext").addEventListener("click", async ()=>{
  const i = nextUnsentIndex();
  if(i < 0) return;
  const btn = $("#copyNext");
  const text = lastChunks[i];
  const chunksNow = lastChunks;   // snapshot for the post-await staleness check below — same reason as markSent's fix
  try{
    await writeToClipboard(text);
    markSent(text);   // repaints, and advances the button to the following part — no-ops if a repack made `text` orphaned
    // i and chunksNow.length describe the payload that was actually copied, so the flash text stays true
    // regardless of what lastChunks points to now. The DOM scroll target is different: it queries the
    // LIVE #chunks, which a mid-await repack may have rebuilt for a different payload — card i there would
    // belong to that new payload, not the one just copied, so only scroll if nothing has changed underneath.
    if(lastChunks === chunksNow){
      // only the first CHUNK_RENDER_CAP parts have a card; beyond that there's nothing to scroll to
      const card = $("#chunks").querySelector(`.data[data-i="${i}"]`);
      if(card) scrollIntoViewNearest(card.closest(".chunk"));
    }
    flashButton(btn, `Copied ${i+1} ✓`, `Copied message ${i+1} of ${chunksNow.length}`, COPY_ONE_REVERT_MS);
  }catch{
    flashButton(btn, COPY_FAIL, COPY_FAIL_ARIA, COPY_ONE_REVERT_MS);
  }
});
// Ctrl/Cmd+Enter in Send copies the next part — the mirror of the same chord revealing in Receive. A
// multi-part send is a tight copy-here / paste-there loop, and reaching for the mouse on every lap is
// most of the friction. Deliberately does NOT wrap around once everything is sent: the button is hidden
// then, and silently re-copying part 1 would undo the user's place.
document.addEventListener("keydown", e=>{
  if(e.key !== "Enter" || !(e.ctrlKey || e.metaKey)) return;
  // ignore OS key auto-repeat: holding the combo would otherwise fire Copy-next on every repeat,
  // racing through the parts and spamming clipboard writes — the same guard the reveal shortcut uses
  if(e.repeat) return;
  if(sendHidden() || !lastChunks.length) return;
  // a single-message payload has no "next" — Copy all is the same action, and it gives real feedback
  const btn = lastChunks.length === 1 ? $("#copyAll") : $("#copyNext");
  if(btn.classList.contains("hidden")) return;
  e.preventDefault();
  btn.click();
});
// Copy-next is for working through a chat one paste at a time; this is for the other half of the job —
// you sent three parts before losing the thread, and now want the rest in a single paste without
// re-sending what already landed. Skips the sent ones rather than restarting from part 1.
$("#copyRest").addEventListener("click", async ()=>{
  const rest = lastChunks.filter(c => !sentChunks.has(c));
  if(!rest.length) return;
  const btn = $("#copyRest");
  try{
    await writeToClipboard(rest.join("\n\n"));
    markSentBatch(rest);   // hides this button if every part is still live and now sent
    flashButton(btn, `Copied ${rest.length} ✓`, `Copied the ${rest.length} remaining message${plural(rest.length)}`);
  }catch{
    flashButton(btn, COPY_FAIL, COPY_FAIL_ARIA);
  }
});
$("#resetSent").addEventListener("click", ()=>{
  sentChunks.clear();
  staleSend = false;   // an explicit reset is the user acknowledging the restart
  paintSent();
  $("#copyNext").focus();   // the reset button hides itself — don't drop focus to <body>
});
// Every copy path assumed navigator.clipboard.writeText exists. In a non-secure context — Carrier served
// over plain http:// on a LAN, a normal way to use a single offline file — navigator.clipboard is
// undefined, so all six copy buttons failed with a bare "Failed" and no hint that the messages are right
// there, selectable, with .data set to user-select:all.
// Fall back to the legacy execCommand path, which still works in an insecure context, so the buttons keep
// working wherever they can. writeToClipboard rejects only when BOTH routes are unavailable, leaving the
// existing catch blocks as the last resort.
const canCopy = () => !!(navigator.clipboard && navigator.clipboard.writeText) || document.queryCommandSupported?.("copy");
async function writeToClipboard(text){
  if(navigator.clipboard && navigator.clipboard.writeText){
    try{ return await navigator.clipboard.writeText(text); }
    // the API existing doesn't mean it works — a permissions-policy block, a document that briefly lost
    // focus, or a user gesture requirement not met can all reject here. Fall through to execCommand rather
    // than propagating, or the fallback below is only ever reached when the API is absent entirely — never
    // when it's present but broken, which is exactly the case this file's own comment above promises covers.
    catch{}
  }
  // off-screen textarea + execCommand: deprecated, but the only write path an insecure context has
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.setAttribute("readonly", "");
  ta.setAttribute("aria-hidden", "true");
  ta.style.cssText = "position:fixed;top:-9999px;left:-9999px;opacity:0";
  document.body.appendChild(ta);
  const prev = document.activeElement;
  ta.select();
  ta.setSelectionRange(0, text.length);   // iOS Safari ignores select() on a readonly field; this doesn't
  let ok = false;
  try { ok = document.execCommand("copy"); } catch { ok = false; }
  document.body.removeChild(ta);
  if(prev && prev.focus) prev.focus();   // execCommand needs a selection, so it moves focus — put it back
  if(!ok) throw new Error("Clipboard unavailable");
}
// say it once, where the output lives, rather than leaving six buttons to fail one at a time. The buttons
// stay: they're the whole point of step 4, and hiding them would leave the step looking broken.
if(!canCopy()){
  const n = $("#copyNote");
  n.classList.remove("hidden");
  n.textContent = "Copying isn't available here — this page needs to be opened over https:// or from a file. You can still select a message below and copy it by hand, or use Save as .txt.";
}
// trigger a browser download for an object URL (does not revoke — caller owns the URL lifecycle)
function downloadURL(url, filename){
  const a = document.createElement("a");
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); document.body.removeChild(a);
}
// briefly show a status message on a button, then restore its resting label + aria-label
const flashState = new WeakMap();
function flashButton(btn, msg, ariaMsg, ms=2000){
  let st = flashState.get(btn);
  if(st) clearTimeout(st.timer);                       // mid-flash: keep the captured resting label, just reschedule
  else { st = { text: btn.textContent, aria: btn.getAttribute("aria-label") }; flashState.set(btn, st); }
  btn.textContent = msg;
  if(ariaMsg != null) btn.setAttribute("aria-label", ariaMsg);
  st.timer = setTimeout(()=>{
    btn.textContent = st.text;
    if(st.aria == null) btn.removeAttribute("aria-label"); else btn.setAttribute("aria-label", st.aria);
    flashState.delete(btn);
  }, ms);
}
// immediately end a flash (if any) and restore the resting label — used when a button's context changes under it
function cancelFlash(btn){
  const st = flashState.get(btn);
  if(!st) return;
  clearTimeout(st.timer);
  btn.textContent = st.text;
  if(st.aria == null) btn.removeAttribute("aria-label"); else btn.setAttribute("aria-label", st.aria);
  flashState.delete(btn);
}
// cap on the source-image filename stem reused in the saved .txt name — keeps the download name tidy and
// bounded no matter how long the original image's name was. FALLBACK_STEM is the stem used when there is
// no usable source name, and again when sanitising leaves it empty — one default for both paths.
const FILENAME_STEM_MAX = 40, FALLBACK_STEM = "carrier";
// turn the source image's name into a safe stem for the saved .txt name. Letters, marks and digits from ANY
// script survive (\p{L}\p{M}\p{N}, not ASCII-only \w, which turned "写真.png" into "_"); runs of anything else
// become one "_", edge "_"/"." are trimmed so no hidden or ragged name is produced, and an empty result
// falls back to FALLBACK_STEM. Array.from slices by code point, so the cap never splits a surrogate pair.
// \p{M} keeps combining marks (Devanagari vowel signs, a decomposed "é") attached to their letters.
// Built with new RegExp, not a literal: an engine without property escapes (Firefox < 78) would reject a
// literal at PARSE time and lose the whole script — this way it just keeps the old ASCII-only naming.
const STEM_UNSAFE_RE = (() => { try { return new RegExp("[^\\p{L}\\p{M}\\p{N}_.-]+", "gu"); } catch { return /[^\w.-]+/g; } })();
const fileStem = name => {
  const trim = t => t.replace(/^[_.]+|[_.]+$/g, "");
  const s = trim(String(name || "").replace(/\.[^.]+$/, "").replace(STEM_UNSAFE_RE, "_"));
  return trim(Array.from(s).slice(0, FILENAME_STEM_MAX).join("")) || FALLBACK_STEM;   // re-trim: the cap can end on "_"
};
// random hex suffix on a saved filename, to avoid clobbering another save made within the same second.
// Always exactly SAVE_SUFFIX_HEX_CHARS hex digits: a Math.random() hex string is short for values like 0.5
// ("0.8"), so draw bytes from crypto, as the session id does, and zero-pad each one instead.
const SAVE_SUFFIX_HEX_CHARS = 4;
const saveSuffix = () => Array.from(crypto.getRandomValues(new Uint8Array(SAVE_SUFFIX_HEX_CHARS / HEX_PER_BYTE)),
  b => b.toString(HEX_RADIX).padStart(HEX_PER_BYTE, "0")).join("");
$("#saveTxt").addEventListener("click", ()=>{
  if(!lastChunks.length) return;
  // prepend a human-readable header so a saved backup is self-documenting. The Receive parser only
  // matches "PXT/…" chunks (reassemble's regex), so this comment line is ignored on load — safe to include.
  const appName = activeAppName("your chat app");
  const n = lastChunks.length;
  const savedOn = localDate();   // YYYY-MM-DD in the user's own timezone — a backup should record when it was made
  // record the recovery split in the backup. A saved .txt is read months later, often by someone deciding
  // whether a short paste is complete — "24 image + 5 recovery" answers that where a bare total can't.
  const dataN = chunkDataCount(), parityN = n - dataN;
  const recoveryNote = parityN > 0 ? ` ${dataN} carry the image and ${parityN} are recovery parts, so up to ${parityN} missing message${plural(parityN)} per block can be rebuilt.` : "";
  // A Compact backup is unreadable to a Carrier that predates the encoding, and the failure it produces
  // is "no Carrier message found" — which reads as a corrupt file rather than a version mismatch. Say so
  // in the file itself, since that is the only place a reader six months from now will look.
  const compactNote = textCodec === "dense"
    ? " These use Carrier's Compact encoding, so they need a version of Carrier that understands it — an older one will report finding no message at all."
    : "";
  // stamp the version in the same header, not just the footer — this file may get forwarded or opened
  // months later on a different machine, far from whatever tab it was saved from.
  const header = `# Carrier v${APP_VERSION} — ${n} message${plural(n)} for ${appName}, saved ${savedOn}.${recoveryNote}${compactNote} Paste every line below into Carrier's Receive tab (order doesn't matter) to rebuild the image.\n\n`;
  const blob = new Blob([header + lastChunks.join("\n\n")], {type:"text/plain"});
  // reclaim the *previous* save's URL now rather than on a fixed timer: a timer set too short frees the
  // blob before a lingering "Always ask where to save" dialog reads it, producing a 0-byte/truncated
  // file. Keeping the URL alive until the next save (or pagehide) can't truncate and leaks at most one.
  if(lastTxtUrl) URL.revokeObjectURL(lastTxtUrl);
  const url = URL.createObjectURL(blob);
  lastTxtUrl = url;
  const base = fileStem(srcImage && srcImage._name);
  const app = activeAppName("").toLowerCase().replace(/[^a-z0-9]+/g, "");   // record which app's per-message limit these chunks fit
  const appTag = app ? `-${app}` : "";
  // record the encoding in the name too. The header already explains it, but a folder listing doesn't
  // show headers — and a Compact backup is the one that will fail confusingly on an older Carrier, so it
  // is worth being able to spot it without opening the file.
  const codecTag = textCodec === "dense" ? "-compact" : "";
  downloadURL(url, `${base}-carrier${appTag}${codecTag}-${lastChunks.length}msg-${savedOn.replace(/-/g, "")}.txt`);   // YYYYMMDD in the name too
  // the .txt holds every part verbatim, so saving it delivers the whole payload exactly as Copy all
  // does — just down a different pipe. Leaving the tracker at "0 of 7" after a save would have the
  // checklist contradict what the user just did, and Copy next would offer part 1 again.
  for(const c of lastChunks) sentChunks.add(c);
  staleSend = false;
  paintSent();
  flashButton($("#saveTxt"), "Saved ✓", `Saved ${lastChunks.length} message${plural(lastChunks.length)} as a text file`);
});

/* file input */
const drop = $("#drop"), fileInput = $("#file");
// capture the drop zone's default copy from the rendered HTML so Start over restores it without a second hardcoded source
const DROP_STRONG_DEFAULT = drop.querySelector("strong").textContent;
const DROP_SMALL_DEFAULT = drop.querySelector("small").textContent;
const DROP_TITLE_DEFAULT = drop.title;   // restored on Start over; swapped to "replace" wording once an image is loaded
const DROP_LABEL_DEFAULT = drop.getAttribute("aria-label");   // resting "Choose an image"; swapped to "Replace image" once loaded
drop.addEventListener("click", ()=>fileInput.click());
drop.addEventListener("keydown", e=>{ if(e.key==="Enter"||e.key===" "){e.preventDefault();fileInput.click();} });
["dragover","dragenter"].forEach(ev=>drop.addEventListener(ev,e=>{e.preventDefault();drop.classList.add("over");}));
["dragleave","drop","dragend"].forEach(ev=>drop.addEventListener(ev,e=>{
  e.preventDefault();
  // moving onto the zone's own text (<strong>/<kbd>/<small>) fires dragleave on the zone too — still
  // inside it, so keep the highlight rather than flicker it off until the next dragover
  if(ev === "dragleave" && e.relatedTarget && drop.contains(e.relatedTarget)) return;
  drop.classList.remove("over");
}));
drop.addEventListener("drop", async e=>{
  const files = e.dataTransfer.files, f = files[0];
  if(!f) return;
  await handleFile(f);
  // one image per send: say which one was used rather than silently dropping the rest. Shown after the
  // load, since handleFile clears the drop note first; skipped if this file didn't become the loaded image.
  if(files.length > 1 && srcImage && srcImage._name === (f.name || "pasted image") && srcImage._bytes === f.size)
    showDropErr(`Carrier sends one image at a time — using “${srcImage._name}”, the first of the ${files.length} you dropped.`);
});
fileInput.addEventListener("change", e=>{ const f=e.target.files[0]; if(f) handleFile(f); else clearDropErr(); });
// Explicit "Choose image" button inside the drop zone — the obvious click target. stopPropagation so the
// drop zone's own click handler doesn't also fire and open the file dialog a second time.
$("#pick").addEventListener("click", e=>{ e.stopPropagation(); fileInput.click(); });
// Advanced-options disclosure: the quality slider, max size, Compact, Shrink and Recovery rows stay hidden
// (class `adv`, hidden by `.controls:not(.show-adv) .adv`) until the user opens this, keeping the default
// post-load view to just the preview, Quality mode, Chat app and the one-tap presets/Auto-fit.
$("#advToggle").addEventListener("click", ()=>{
  const open = $(".controls").classList.toggle("show-adv");
  $("#advToggle").setAttribute("aria-expanded", open ? "true" : "false");
  queuePersist(LS_ADV, open ? "1" : "0");
});
// paste an image directly (Ctrl/Cmd+V) while in Send mode
document.addEventListener("paste", e=>{
  if(sendHidden()) return;      // only in Send mode
  // don't hijack paste while the user is typing into a field (e.g. password)
  const ae = document.activeElement;
  if(ae && (ae.tagName === "INPUT" || ae.tagName === "TEXTAREA" || ae.isContentEditable)) return;
  if(handling) return;                                     // a load is already in flight — don't cancel the paste or drop it silently
  const items = e.clipboardData && e.clipboardData.items;
  if(!items) return;
  for(const it of items){
    if(it.kind === "file" && it.type.startsWith(IMAGE_MIME_PREFIX)){
      const f = it.getAsFile();
      if(f){ e.preventDefault(); handleFile(f); return; }
    }
  }
});
let dropErrTimer;
function showDropErr(msg){ const e=$("#dropErr"); e.classList.remove("hidden"); e.textContent=msg; scrollIntoViewNearest(e); clearTimeout(dropErrTimer); dropErrTimer=setTimeout(clearDropErr, DROP_ERR_DISMISS_MS); }
function clearDropErr(){ clearTimeout(dropErrTimer); const e=$("#dropErr"); e.classList.add("hidden"); e.textContent=""; if(!srcImage) drop.setAttribute("aria-label",DROP_LABEL_DEFAULT); }
async function handleFile(file){
  if(handling) return;
  handling = true;
  clearDropErr();
  // clear the picker value BEFORE the reject-return, so re-picking the SAME rejected file still fires
  // `change` (an unchanged value emits no event) and gives feedback instead of silently doing nothing
  fileInput.value = "";
  // File.type is a best-effort guess and is routinely "" — files dragged from some file managers and
  // archive tools, files on filesystems the browser can't map an extension for, some Android pickers.
  // Rejecting those said "Please choose an image file" about a file that IS one, with no way for the user
  // to find out otherwise. Mirror loadTextFile: trust the type when the OS gives one, fall back to the
  // extension when it doesn't. This is a UX gate, not a security boundary — the file only ever reaches a
  // canvas via loadImage, and a RECEIVED payload's mime is still checked against ALLOWED_IMG before any
  // blob is built. A file that genuinely isn't an image now fails at loadImage with the accurate
  // "Couldn't decode that image" instead of a wrong error up front.
  const looksImage = file.type ? file.type.startsWith(IMAGE_MIME_PREFIX) : IMAGE_EXT_RE.test(file.name || "");
  if(!looksImage){ showDropErr("Please choose an image file."); handling = false; return; }
  drop.querySelector("strong").textContent = "Reading…";   // decoding a big photo isn't instant — show progress
  const myToken = ++loadToken;   // bumped by resetSend too, so a Start-over mid-decode abandons this load
  try{
    const img = await loadImage(file);
    // Start over (or a newer load) ran during decode — don't resurrect this image, and free the object
    // URL it is holding, since nothing else will ever own it
    if(myToken !== loadToken){ URL.revokeObjectURL(img._objUrl); return; }
    if(srcImage && srcImage._objUrl) URL.revokeObjectURL(srcImage._objUrl);   // replacing: release the outgoing file
    srcImage = img;
    // a pasted/dragged image can arrive with an empty File.name (notably from non-Chromium browsers);
    // fall back to a placeholder so the bold prompt isn't blanked and the tab title isn't " — Carrier"
    const name = file.name || "pasted image";
    srcImage._name = name;
    srcImage._bytes = file.size;   // remember the original size to show the compression ratio in stats
    srcImage._alpha = detectAlpha(img);   // drives the transparency-flattening warning if WebP isn't available
    const sizeStr = fmtKB(file.size);
    drop.setAttribute("aria-label","Replace image");
    drop.title = "Drop or click to choose a different image, or paste with Ctrl/Cmd+V";   // match the "Replace image" state
    $("#tunePanel").classList.remove("hidden");
    drop.querySelector("strong").textContent = name;
    drop.querySelector("small").textContent = `${sizeStr} · ${srcImage.naturalWidth}×${srcImage.naturalHeight}`;
    const previewDesc = `Compressed preview of ${name}`;
    $("#thumb").alt = previewDesc;
    // a role=button element's aria-label WINS over alt, so fold the alt's description INTO the label —
    // otherwise a screen reader hears only "open full size, button" and loses the image description
    $("#thumb").setAttribute("aria-label", `${previewDesc}${FULLSIZE_HINT}`);
    const fmt = imageSubtypeLabel(file.type);   // "image/jpeg" → "JPEG"; "" for a typeless file (helper handles falsy)
    $("#origOut").innerHTML = sizeStr + ` <small>${fmt ? fmt + " · " : ""}${srcImage.naturalWidth}×${srcImage.naturalHeight}</small>`;
    $("#origOut").title = `${file.size.toLocaleString()} bytes${fmt ? " · " + fmt : ""} · ${srcImage.naturalWidth}×${srcImage.naturalHeight}`;   // exact size on hover
    document.title = `${name} — Carrier`;
    await refresh();
    scrollIntoViewNearest($("#tunePanel"));
    $("#tunePanel").focus();
  }catch(err){
    if(myToken !== loadToken) return;   // abandoned during decode — don't surface an error for a file the user dropped
    // a FAILED replace must not blank only the bold prompt while #small, the tooltip, aria-label, and the
    // still-open panels all keep showing the previous (still-loaded) image — restore the bold to that image's
    // name so the drop zone stays self-consistent; fall back to the empty-state prompt only if nothing is loaded
    drop.querySelector("strong").textContent = (srcImage && srcImage._name) ? srcImage._name : DROP_STRONG_DEFAULT;
    showDropErr(err instanceof Error ? err.message : String(err));
  }
  finally{ handling = false; }
}
// clear the loaded image and return Send to step 1
function resetSend(){
  clearTimeout(debounce);
  loadToken++;   // invalidate any in-flight handleFile decode so it can't repopulate the panels after this reset
  if(thumbUrl){ URL.revokeObjectURL(thumbUrl); thumbUrl = null; }
  if(srcImage && srcImage._objUrl) URL.revokeObjectURL(srcImage._objUrl);   // free the source file's object URL
  lastPreviewBytes = null; keyCache = null;   // drop the cached derived key when the image is cleared
  srcImage = null; lastChunks = [];
  sentChunks.clear(); staleSend = false; paintSent();   // the checklist belongs to the payload being cleared
  packKey = null; packB64 = null; chunkKey = null;
  imgKey = null; imgCache = null; thumbKey = null;
  $("#chunks").innerHTML = "";
  ["tunePanel","lockPanel","outPanel"].forEach(id => $("#"+id).classList.add("hidden"));
  $("#pass").value = ""; maskPassword("pass"); updatePwStrength(); pwTruncNote("pass", "passTrunc");
  ["origOut","sizeOut","charOut","msgOut"].forEach(id => $("#"+id).textContent = "—");
  $("#meterFill").style.width = "0%";
  $("#meterTrack").setAttribute("aria-valuenow","0"); $("#meterTrack").removeAttribute("aria-valuetext");
  $("#meter").classList.remove("over","near");
  $("#fitNote").className = "note"; $("#fitNote").textContent = "";
  $("#alphaNote").classList.add("hidden"); $("#alphaNote").textContent = "";
  $("#planNote").classList.add("hidden"); $("#planNote").textContent = "";
  $("#compactNote").classList.add("hidden"); $("#compactNote").textContent = "";
  setOutputStale(false);
  $("#thumb").removeAttribute("src"); $("#thumb").alt = THUMB_ALT;
  $("#thumb").setAttribute("aria-label", THUMB_LABEL);   // restore the resting label
  drop.setAttribute("aria-label",DROP_LABEL_DEFAULT);
  drop.title = DROP_TITLE_DEFAULT;
  drop.querySelector("strong").textContent = DROP_STRONG_DEFAULT;
  drop.querySelector("small").textContent = DROP_SMALL_DEFAULT;
  clearDropErr();
  document.title = SEND_TITLE;
  scrollIntoViewNearest(drop);
  drop.focus();
}
$("#startOver").addEventListener("click", resetSend);
// Esc in Send starts over (parity with Esc-clears in Receive) — but never while typing in a field
document.addEventListener("keydown", e=>{
  // ignore Esc while Auto-fit runs: the button self-disables (focus falls to <body>), so the BUTTON guard
  // below no longer suppresses Esc — without this, an Esc mid-fit would wipe the whole session
  if(e.key !== "Escape" || sendHidden() || !srcImage || $("#autofit").getAttribute("aria-busy") === "true") return;
  const ae = document.activeElement;
  // never hijack Esc from a control that has its own Escape meaning — a SELECT (close the dropdown) or
  // a BUTTON, as well as text fields; otherwise the dropdown-dismiss reflex would wipe the whole session
  if(ae && (ae.tagName === "INPUT" || ae.tagName === "TEXTAREA" || ae.tagName === "SELECT" || ae.tagName === "BUTTON" || ae.isContentEditable)) return;
  resetSend();
});


/* ---------- received-image perceptual fingerprint (badge) ---------- */
// Wires the pHash codec into the receive flow. After an image reveals, draw it small, hash it, and show a
// short perceptual fingerprint the receiver can match against the sender's (obtained out of band). There is
// NO wire-format change: the fingerprint is computed from the received pixels, never carried in the payload
// (a payload-borne hash would travel with the bytes and so could never disagree — useless, like the CRC).
let rFpBytes = null;   // the current received image's fingerprint, for the compare box
function imageGray32(imgEl){
  const D = PHASH_DIM;
  const cv = document.createElement("canvas"); cv.width = cv.height = D;
  const cx = cv.getContext("2d", { willReadFrequently: true });
  if(!cx) throw new Error("2D canvas unavailable");
  cx.drawImage(imgEl, 0, 0, D, D);                      // scale the received image down to 32x32
  const px = cx.getImageData(0, 0, D, D).data;
  const m = [];
  for(let y = 0; y < D; y++){ const row = []; for(let x = 0; x < D; x++){ const i = (y * D + x) * 4; row.push(0.299 * px[i] + 0.587 * px[i+1] + 0.114 * px[i+2]); } m.push(row); }
  return m;
}
function showFingerprint(imgEl){
  try{
    rFpBytes = phash(imageGray32(imgEl));
    const hex = phashHex(rFpBytes);
    const el = $("#rFpHash"); el.textContent = phashGroupHex(hex); el.dataset.hex = hex;
    $("#rFp").classList.remove("hidden");
    compareFingerprint();                               // re-evaluate if the sender's value was already typed
  }catch(e){ hideFingerprint(); }                       // canvas/getImageData blocked — badge is non-critical
}
function hideFingerprint(){
  rFpBytes = null;
  const fp = $("#rFp"); if(!fp) return;
  fp.classList.add("hidden");
  $("#rFpExpect").value = "";
  const res = $("#rFpResult"); res.textContent = ""; res.className = "fp-result";
}
function compareFingerprint(){
  const res = $("#rFpResult");
  const typed = $("#rFpExpect").value.trim();
  if(!rFpBytes || !typed){ res.textContent = ""; res.className = "fp-result"; return; }
  const want = phashParseHex(typed);
  if(!want){ res.textContent = "Enter the sender's 16-character fingerprint."; res.className = "fp-result"; return; }
  const v = phashVerdict(phashHamming(rFpBytes, want));
  // no success/"verified" styling for a perceptual hash: identical is neutral, any difference is a caution.
  const mark = { identical: "= ", similar: "≈ ", different: "✗ " }[v.kind];
  const cls = { identical: "", similar: "warn", different: "bad" }[v.kind];
  res.textContent = mark + v.text + ".";
  res.className = "fp-result" + (cls ? " " + cls : "");
}
$("#rFpExpect").addEventListener("input", compareFingerprint);
$("#rFpCopy").addEventListener("click", async ()=>{
  const hex = $("#rFpHash").dataset.hex || "";
  if(!hex) return;
  const btn = $("#rFpCopy");
  try{ await writeToClipboard(hex); flashButton(btn, "Copied ✓", "Fingerprint copied", COPY_ONE_REVERT_MS); }
  catch{ flashButton(btn, "Copy failed", "Copy to clipboard failed", COPY_ONE_REVERT_MS); }
});

$("#pasteInbox").addEventListener("click", async ()=>{
  try{
    const text = (await navigator.clipboard.readText()).trim();
    if(text.length > TXT_MAX){
      flashButton($("#pasteInbox"), "Too big", `Clipboard holds more than ${TXT_MAX / BYTES_PER_MB} MB — too big to be a Carrier message`);
      $("#rNote").className = "note err";
      $("#rNote").textContent = `That clipboard content is too big to be a Carrier message (over ${TXT_MAX / BYTES_PER_MB} MB). Nothing was pasted.`;
      return;
    }
    if(!text){
      flashButton($("#pasteInbox"), "Clipboard empty", "Clipboard is empty");
    } else {
      $("#inbox").value = text;
      clearTimeout(progDebounce); updateProgress();
      clearReveal();   // a fresh paste supersedes any prior reveal outcome (ok or err)
      flashButton($("#pasteInbox"), "Pasted ✓", "Pasted from clipboard");
      maybeAutoReveal();   // complete + unlocked → show it without a second click
    }
  }catch{
    flashButton($("#pasteInbox"), "Clipboard blocked", "Clipboard access denied — paste manually");
  }
});
// hide the Paste button where the Clipboard read API is unavailable (e.g. file:// in Firefox/Safari) — manual paste into the textarea still works
if(!(navigator.clipboard && navigator.clipboard.readText)) $("#pasteInbox").classList.add("hidden");
// A receiver missing parts has to tell the sender WHICH ones, and the list is right there on screen but
// only as prose they'd have to retype — easy to get wrong at "still need parts 3, 9, 17, 22". This hands
// them a ready-to-send line. Uses the same truncation the progress note does, and says so, so a request
// built from a truncated list can't read as the complete set.
let missingSnapshot = null;
$("#copyMissing").addEventListener("click", async ()=>{
  if(!missingSnapshot || !missingSnapshot.missing.length) return;
  const { missing, total, missingTrunc } = missingSnapshot;
  // Name what recovery already fixed. Without it the sender sees a shorter list than the receiver's own
  // count implies and can reasonably conclude parts are being asked for twice — or resend parts that were
  // already rebuilt, which is the round trip this whole feature exists to avoid.
  const already = missingSnapshot.repaired
    ? ` (${missingSnapshot.repaired} other${plural(missingSnapshot.repaired)} were already rebuilt from the recovery parts, so I don't need ${missingSnapshot.repaired!==1?"those":"that one"}.)`
    : "";
  const msg = missingTrunc
    ? `Carrier: I'm missing more than ${missing.length} of the ${total} parts — starting with ${formatParts(missing)}. Easiest is to send the whole set again.${already}`
    : `Carrier: I'm still missing part${missing.length>1?"s":""} ${formatParts(missing)} of ${total}. Could you resend ${missing.length>1?"those":"that one"}?${already}`;
  try{
    await writeToClipboard(msg);
    // Loss was previously recorded only in doReveal, which runs only when the payload is COMPLETE — so the
    // worst outcomes were the only ones never counted. That is survivorship bias, and it biases the rate
    // downward, making Auto under-provision, which makes more sends unrecoverable, which keeps them out of
    // the evidence. Copying a missing-parts request is the one reachable signal that a send has settled and
    // failed: the user is going back to the sender about it. Counts once, like the success path.
    observeSend(missingSnapshot, missing.length);
    flashButton($("#copyMissing"), "Copied ✓", "Copied the list of missing parts");
  }catch{
    flashButton($("#copyMissing"), COPY_FAIL, COPY_FAIL_ARIA);
  }
});
$("#clearInbox").addEventListener("click", resetReceive);

// load a saved Carrier .txt file into the inbox (via button or drag-drop onto the textarea)
const txtFile = $("#txtFile");
let txtLoadToken = 0;   // bumped per call so a slower, older read can't clobber a newer one's result on landing
function loadTextFile(file){
  if(!file) return;
  const myToken = ++txtLoadToken;
  const rn = $("#rNote");
  // accept a text/* type OR a .txt name: some Android pickers, attachment downloads and Windows setups
  // report a real .txt as application/octet-stream. A file with neither (no text/* type, no .txt name) is
  // still refused, which is what tells a stray image or binary apart from a Carrier backup.
  // A UX gate, not a security check — the content is still parsed as Carrier text and capped by TXT_MAX.
  const looksText = (file.type || "").startsWith("text/") || /\.txt$/i.test(file.name || "");
  if(!looksText){
    rn.className = "note err"; rn.textContent = "That's not a text file — load the .txt you saved from Carrier.";
    return;
  }
  // gate on decoded characters, not encoded bytes: Compact text is CJK, 3 UTF-8 bytes per character, so a
  // byte-size check here (unlike everywhere else TXT_MAX is enforced, which counts .length) would reject a
  // valid Compact save under the character cap. A generous byte ceiling still guards against reading a
  // pathological file into memory before that real check runs.
  if(file.size > TXT_MAX * 4){
    rn.className = "note err"; rn.textContent = `That file is too big to be a Carrier message (over ${TXT_MAX * 4 / BYTES_PER_MB} MB).`;
    return;
  }
  const reader = new FileReader();
  reader.onload = ()=>{
    if(myToken !== txtLoadToken) return;   // a newer load started after this one — don't clobber it with a stale result
    const text = String(reader.result || "").trim();
    if(text.length > TXT_MAX){
      rn.className = "note err"; rn.textContent = `That file is too big to be a Carrier message (over ${TXT_MAX / BYTES_PER_MB} MB).`;
      return;
    }
    $("#inbox").value = text;
    clearTimeout(progDebounce); updateProgress();
    clearReveal();
    rn.className = "note ok"; rn.textContent = file.name ? `Loaded ${file.name}.` : "Loaded the text file.";   // some drag sources give no name
    maybeAutoReveal();   // complete + unlocked → reveal straight from the loaded file
  };
  reader.onerror = ()=>{ if(myToken === txtLoadToken){ rn.className = "note err"; rn.textContent = "Couldn't read that file."; } };
  reader.readAsText(file);
}
$("#loadTxt").addEventListener("click", ()=>txtFile.click());
txtFile.addEventListener("change", e=>{ const f = e.target.files[0]; txtFile.value = ""; if(f) loadTextFile(f); });
$("#inbox").addEventListener("drop", e=>{
  const f = e.dataTransfer && e.dataTransfer.files[0];
  if(f){ e.preventDefault(); loadTextFile(f); }
});
// #drop and #inbox are the only two elements that know what to do with a dropped file — everywhere else
// on the page has no listener at all, so a file released a few pixels outside either target (a common
// miss — #drop especially isn't large) falls through to the browser's default action: navigating the tab
// straight to the file, discarding this session's loaded image, typed password, and any receive-side
// paste. This only stops that navigation — it does NOT surface an error the way showDropErr() does for
// #drop itself: this fallback fires regardless of Send/Receive mode, and #dropErr lives inside the Send
// panel, so writing to it from here could land in a hidden panel depending on which mode is active. A
// silently-absorbed near-miss is still a large improvement over losing the whole session with no warning
// at all, just not a fully-explained one — a real gap, left as one rather than bolted on half right.
// dragover/dragenter bubble, so this single document-level listener also covers #inbox's own dragover — a
// separate #inbox-scoped copy of the identical check would just run twice on every dragover over it, for
// no behavioral difference. Gated on Files, not unconditional: a plain text drag (e.g. between two fields)
// should keep working, not get silently eaten page-wide. Imperfect on browsers where `types` is empty
// during dragover for BOTH file and text drags (a known gap, not something this heuristic can resolve) —
// in that case a text drag is prevented too, same limitation this code already accepted when it was
// scoped to #inbox alone, just wider now that it covers the page. `.types` is used directly (no spread
// into a new array) since dragover/dragenter fire repeatedly through a whole drag gesture, page-wide now
// instead of only over #inbox — allocating a throwaway copy on every one of those was needless.
["dragover","dragenter","drop"].forEach(ev=>document.addEventListener(ev, e=>{
  const types = e.dataTransfer && e.dataTransfer.types;
  if(!types || !types.length || types.includes("Files")) e.preventDefault();
}));

// The exact text of the re-entrant guard's transient note, below — checked before clearing it on
// abandonment so that clear can't also wipe an unrelated, more recent message (a file drop, a clipboard
// error) that happened to land in #rNote during the same await for a completely different reason.
const REVEAL_BUSY_NOTE = "Still revealing the previous message — wait a moment and try again.";
async function doReveal(){
  if(revealing){
    // the button itself is disabled while revealing (see below and updateProgress()), but both keyboard
    // shortcuts — Enter in #rpass and Ctrl/Cmd+Enter anywhere in Receive — call doReveal() directly rather
    // than #reveal.click(), specifically so they still surface doReveal()'s own diagnostics (missing parts,
    // no message found) instead of just silently doing nothing when the button would be disabled for THOSE
    // reasons. That same directness meant a re-entrant call while a previous reveal is still running fell
    // through this guard with total silence — say so instead.
    const note = $("#rNote"); note.className = "note warn"; note.textContent = REVEAL_BUSY_NOTE;
    return;
  }
  revealing = true;
  let abandoned = false;   // set if we bail after the await because the inbox changed under us
  let snapshot;   // hoisted so the catch block can re-check it against a post-await inbox, same as the success path
  const revBtn = $("#reveal");
  // updateProgress() owns #reveal's disabled/title (it already reads `revealing`) — call it now rather
  // than leaving the button in its previous state until the next unrelated inbox edit happens to trigger
  // it. This was three straight commits patching gaps in the same guard (title clobber, keyboard silent
  // no-op, stuck note) because a reveal with no inbox activity during it — the common case, password
  // already typed, just waiting on PBKDF2 — left updateProgress() uncalled for the whole ~1-2s duration.
  // Routing through the one function that already computes disabled+title together, instead of setting
  // disabled here and title elsewhere, is what closes that gap for good instead of patching it again.
  updateProgress();
  revBtn.textContent = "Revealing…"; revBtn.setAttribute("aria-busy","true");
  const note = $("#rNote"); note.className = "note"; note.textContent = "";
  try{
    const r = reassemble($("#inbox").value);
    if(!r){ note.className="note err"; note.textContent="No Carrier message found in the box above."; return; }
    if(r.missing.length){ note.className="note err";
      note.textContent = `Missing ${missingList(r)} — paste the remaining message(s) first.`; return; }
    snapshot = r.s;   // the exact payload we're about to decrypt
    let { mime, img, verified } = await unpack(r.s, pwValue("rpass"));   // raw value (no trim) — must match the sender's exactly, whitespace included
    // CPXL is our own lossless codec, not a browser-native image — decode it back to a PNG here, before the
    // usual ALLOWED_IMG / blob / display path, so everything downstream (allowlist, blob, caption, save,
    // fingerprint) is unchanged and only ever sees a native raster type.
    if(mime === CPXL_MIME){ const disp = await cpxlToDisplay(img); img = disp.bytes; mime = disp.mime; }
    // a locked reveal awaits 250k-round PBKDF2 (~1-2 s on a phone). If the user edited the inbox or left
    // Receive mode during that window, this result now describes a stale message — showing it would put a
    // different image on screen than the "Ready to reveal" progress line (and, mid mode-switch, leak a live
    // blob + wrong title into Send). Re-reassemble and bail if the winning payload changed or we left Receive.
    // Guard the re-scan the same way updateProgress/maybeAutoReveal guard theirs: a huge paste landed during
    // the await can't be the snapshot we decrypted, so skip the expensive regex scan and just treat it as stale.
    const inboxNow = $("#inbox").value;
    const now = inboxNow.length > TXT_MAX ? null : reassemble(inboxNow);
    if(!now || now.s !== snapshot || !recvVisible()){
      // Clear the note ONLY if it's still showing OUR re-entrant guard's own text — a re-entrant call
      // (revealing was already true) may have written REVEAL_BUSY_NOTE into it while THIS call was still
      // awaiting, and that claim is now false since this call is about to end. But #rNote isn't ours alone:
      // loadTextFile()/#pasteInbox can legitimately write their own confirmation or error into it during
      // the same window, and clearing unconditionally would silently erase THAT message instead — worse
      // than leaving a moot one behind. Only touch it if nothing more recent has already taken it over.
      if(note.textContent === REVEAL_BUSY_NOTE){ note.className = "note"; note.textContent = ""; }
      abandoned = true; return;
    }
    const claimed = mime || "image/webp";
    // the mime is attacker-controlled (it comes straight from the decoded payload). Never build a blob
    // the browser would render as a document — text/html or image/svg+xml opened in a new tab (the
    // click-to-zoom) or embedded would execute script in this page's origin. Allowlist raster images.
    if(!ALLOWED_IMG.has(claimed)) throw new Error("Unsupported image type in the message — it may be corrupted or not a Carrier image.");
    const resolvedMime = claimed;
    const blob = new Blob([img], {type: resolvedMime});
    const url = URL.createObjectURL(blob);
    if(recovered) URL.revokeObjectURL(recovered.url);   // only now the new blob is validated + built — a rejected reveal above must not have revoked the still-displayed old image
    const rimg = $("#rimg");
    // unencrypted payloads have no GCM integrity tag: corrupt bytes can still decode from Base64 and
    // keep the MAGIC header, so parsePlain "succeeds" but the image won't render. Catch that decode
    // failure and report it instead of leaving a broken-image icon under a green "Received. ✓".
    rimg.onerror = ()=>{
      if(!recovered || recovered.url !== url) return;   // a newer reveal already replaced this image — ignore the stale error
      URL.revokeObjectURL(recovered.url); recovered = null;
      resetReceivedImage();
      hideResult();
      note.className = "note err";
      note.textContent = "The data decoded, but it isn't a valid image — the message is likely corrupted or was altered in transit.";
      document.title = RECV_TITLE;
    };
    // use `now` (the re-validated reassembly), not the pre-await `r`: the winning payload is identical
    // (now.s === snapshot) but the session SET may have changed during the await, so r.multiSession /
    // r.total could be stale — a stray chunk added or removed mid-derive would mislabel the result.
    const parts = `${now.total} part${plural(now.total)}`;   // provenance: how many chunks rebuilt this image
    const lockTag = (headerFlags(now.s) & FLAG_ENCRYPTED) ? " · 🔒 encrypted" : "";   // note the message travelled encrypted
    // an unlocked message that passed its CRC-32 is worth saying so: it's the difference between "this
    // rendered" and "these are byte-for-byte the sender's pixels". Encrypted messages already imply it
    // via the lock tag (GCM authenticates), so don't print both.
    const intactTag = (verified && !lockTag) ? " · ✓ intact" : "";
    // once the blob decodes, fold in the pixel dimensions so the receive caption matches the
    // send-side "Compressed W×H" stat — the size/type is shown immediately, dimensions land on load
    rimg.onload = ()=>{
      if(!recovered || recovered.url !== url) return;   // a newer reveal already replaced this image
      if(!rimg.naturalWidth || !rimg.naturalHeight) return;
      const dims = `${rimg.naturalWidth}×${rimg.naturalHeight}`;
      rimg.alt = `Received image (${fmtKB(img.length)}, ${resolvedMime}, ${dims}, ${parts}${lockTag ? ", encrypted" : ""})`;
      rimg.setAttribute("aria-label", `Received image, ${fmtKB(img.length)}, ${resolvedMime}, ${dims}, ${parts}${lockTag ? ", encrypted" : ""}${FULLSIZE_HINT}`);
      $("#rCaption").textContent = `${fmtKB(img.length)} · ${resolvedMime} · ${dims} · ${parts}${lockTag}${intactTag}`;
      $("#result").setAttribute("aria-label", `Received image · ${fmtKB(img.length)} · ${resolvedMime} · ${dims} · ${parts}${lockTag}${intactTag}`);
      showFingerprint(rimg);   // perceptual fingerprint of the received pixels, for out-of-band comparison
    };
    rimg.src = url;
    rimg.alt = `Received image (${fmtKB(img.length)}, ${resolvedMime})`;
    rimg.setAttribute("aria-label", `Received image, ${fmtKB(img.length)}, ${resolvedMime}${FULLSIZE_HINT}`);   // dims fold in on load
    $("#rCaption").textContent = `${fmtKB(img.length)} · ${resolvedMime} · ${parts}${lockTag}${intactTag}`;   // visible size/type/parts under the image
    const ext = { "image/jpeg":"jpg", "image/png":"png", "image/gif":"gif", "image/avif":"avif", "image/webp":"webp" }[resolvedMime] || "webp";
    recovered = { url, mime: resolvedMime, ext, bytes: img };   // keep bytes so the zoom can mint its own URL
    $("#save").title = `Save this ${fmtKB(img.length)} ${resolvedMime} image to your device`;
    $("#save").setAttribute("aria-label", `Download the received image as a .${ext} file`);   // name the actual file type for screen readers
    $("#result").setAttribute("aria-label", `Received image · ${fmtKB(img.length)} · ${resolvedMime} · ${parts}${lockTag}${intactTag}`);   // dims fold in on load
    $("#result").classList.remove("hidden");
    $("#result").removeAttribute("aria-hidden");
    scrollIntoViewNearest($("#result"));
    // manual Reveal (unlike maybeAutoReveal, which bails on multiSession) will happily reveal whatever
    // reassemble picked — and "most complete" can be a stale leftover, not the image the user is
    // assembling. Don't claim a plain "Received ✓" in that case; say the box held several images and this
    // was the most complete, so a wrong pick isn't silent.
    // Close the loop: a successful reveal is the one moment we know both how many parts were sent and how
    // many failed to arrive, so it is the only honest place to learn the loss rate from. Recorded once per
    // reveal, and only for a send that carried recovery — without parity a user chases missing parts by
    // hand and reveals at zero, which would teach the model that this pipe never loses anything.
    observeSend(now, 0);
    if(now.multiSession){
      note.className="note warn";
      note.textContent = `Showed the most complete of ${now.multiSession} images in the box. If this isn't the one you meant, Clear and paste just that image.`;
    } else {
      note.className="note ok"; note.textContent="Received. ✓";
    }
    document.title = `${lockTag ? "🔒 " : ""}✓ Image received (${fmtKB(img.length)}) — Carrier`;
    // move focus to Download as a convenience — but only if focus is still idle (on <body>) or on the
    // Reveal button that triggered a manual reveal. Don't rip the caret out of the inbox/password: on the
    // auto-reveal path the user is mid-type in #inbox, and this 400ms steal would land on Download instead.
    setTimeout(()=>{
      const ae = document.activeElement;
      if(recvVisible() && (ae === document.body || ae === revBtn)) $("#save").focus();
    }, 400);
  }catch(err){
    // every throw above (wrong password, disallowed mime, unpack/decode error) fires BEFORE the old
    // recovered image is revoked/replaced (line ~1153), so it's still valid and on-screen. Do NOT call
    // clearReveal here — that would tear down a good image on a bad guess (e.g. a wrong second password).
    // Just report the error; recovered is untouched, so nothing dangles at a dead URL either.
    // unpack()'s own await (PBKDF2, ~1-2s) can reject after the inbox already changed underneath it — the
    // success path re-reassembles and bails for exactly this reason, so a rejection deserves the same check
    // rather than describing an error about content that's no longer in the box. Same TXT_MAX guard as the
    // success path: don't run the regex scan over a huge paste that landed during the await.
    const inboxNow = $("#inbox").value;
    const overLen = inboxNow.length > TXT_MAX;
    const now = (snapshot !== undefined && !overLen) ? reassemble(inboxNow) : null;
    if(snapshot !== undefined && (overLen || !now || now.s !== snapshot || !recvVisible())){
      // same reasoning as the success path's abandonment branch: only clear #rNote if it's still showing
      // OUR re-entrant guard's own text — don't wipe a more recent, unrelated message that arrived during
      // the same await.
      if(note.textContent === REVEAL_BUSY_NOTE){ note.className = "note"; note.textContent = ""; }
      abandoned = true;
    } else {
      note.className="note err"; note.textContent = err instanceof Error ? err.message : String(err);
    }
  }
  finally {
    revealing = false; revBtn.textContent = REVEAL_LABEL; revBtn.removeAttribute("aria-busy");
    // updateProgress() disables #reveal while revealing is true (see there for why) — re-run it now that
    // it's false, so whatever is CURRENTLY in the box (which may be a different, still-locked message than
    // the one just finished) is re-evaluated and becomes clickable immediately, instead of staying disabled
    // until the next unrelated inbox edit happens to trigger it.
    updateProgress();
    // if this reveal was abandoned because the inbox changed mid-derive, the message that superseded it
    // may itself be complete + unlocked — its own maybeAutoReveal was dropped by the `revealing` guard and
    // nothing else re-fires it. Retry now that we're idle. (A successful/failed reveal doesn't retry, so a
    // complete unlocked image can't loop: the retry only reveals it once, and its finally won't re-arm.)
    if(abandoned) maybeAutoReveal();
  }
}
$("#reveal").addEventListener("click", doReveal);
// click the revealed image to open it full size in a new tab (the on-page view is capped at 80vh)
// open a zoomable image in a new tab, reachable by both mouse and keyboard (Enter/Space) since these
// are role=button; a plain <img> click handler alone is unreachable for keyboard/AT users (WCAG 2.1.1)
function bindZoom(imgId, getUrl, noteId){
  const el = $("#"+imgId);
  const open = ()=>{
    const u = getUrl();
    if(!u) return;
    // window.open returns null when the popup is blocked. Unchecked, the button looked interactive,
    // announced itself as a button, and did nothing at all — so the user pressed it again and concluded
    // the image was broken. It also stranded the blob just minted for the tab, holding it the full 60 s.
    const w = window.open(u, "_blank", "noopener");
    if(w) return;
    URL.revokeObjectURL(u);   // no tab took ownership — reclaim it now rather than on the timer
    const n = $("#"+noteId);
    n.className = "note err";
    n.textContent = "Your browser blocked the new tab. Allow pop-ups for this page to view the image full size — or use Download / Save as .txt instead.";
  };
  el.addEventListener("click", open);
  el.addEventListener("keydown", e=>{ if(e.key === "Enter" || e.key === " "){ e.preventDefault(); open(); } });
}
// the received image's #rimg.src (== recovered.url) is revoked on every teardown — a fresh paste, a
// keystroke that clears an "ok" reveal, mode switch, or a later reveal — which would blank a tab opened
// from it. Mint a fresh, independently-owned URL for the zoom (same treatment #thumb got) so the open
// tab survives; reclaim it after a minute.
bindZoom("rimg", ()=>{
  if(!recovered) return null;
  const u = URL.createObjectURL(new Blob([recovered.bytes], {type:recovered.mime}));
  setTimeout(()=>URL.revokeObjectURL(u), ZOOM_URL_REVOKE_MS);
  return u;
}, "rNote");
// click the compressed preview to inspect it full size — the thumbnail is only 160px
// the thumbnail's own blob URL (#thumb.src) is revoked on the next refresh, which would blank a tab
// opened from it — so mint a fresh, independently-owned URL for the zoom and reclaim it after a minute
bindZoom("thumb", ()=>{
  if(!lastPreviewBytes) return null;
  const u = URL.createObjectURL(new Blob([lastPreviewBytes], {type:lastPreviewMime}));
  setTimeout(()=>URL.revokeObjectURL(u), ZOOM_URL_REVOKE_MS);
  return u;
}, "fitNote");
$("#save").addEventListener("click", ()=>{
  if(!recovered) return;
  const ts = localStamp();   // local YYYY-MM-DD-HH-MM-SS, so the saved image sorts by the user's own clock
  const rand = saveSuffix();   // avoid overwriting a prior save made within the same second
  const rimg = $("#rimg");
  const dims = (rimg.naturalWidth && rimg.naturalHeight) ? `-${rimg.naturalWidth}x${rimg.naturalHeight}` : "";   // record the pixel size in the filename
  downloadURL(recovered.url, `carrier-image-${ts}-${rand}${dims}.${recovered.ext}`);   // don't revoke — #rimg still uses this URL
  flashButton($("#save"), "Saved ✓", "Image saved to your device");
});

// Receiving a second image meant scrolling back past the whole result to find Clear in the panel above —
// on a phone that is the full height of the revealed image. The next action belongs next to the last one.
$("#recvAnother").addEventListener("click", ()=>{
  resetReceive();   // same teardown as Clear: drops the image, empties the box and password, focuses #inbox
  scrollIntoViewNearest($("#inbox"));
});
$("#rpass").addEventListener("input", ()=>{ const n=$("#rNote"); if(n.classList.contains("err")){ n.className="note"; n.textContent=""; } });
// call doReveal() directly (not #reveal.click()) so the shortcut still surfaces "Missing part N" /
// "No Carrier message found" in #rNote even while the Reveal button is disabled for an incomplete box.
// A held key auto-repeats: those repeats land mid-reveal (PBKDF2 is slow on purpose) and each one tripped
// doReveal's re-entrancy guard into a false "Still revealing… try again" note — so only a fresh press counts.
// preventDefault still runs on a repeat, so a held Enter can't type newlines or submit anything instead.
$("#rpass").addEventListener("keydown", e=>{ if(e.key==="Enter"){ e.preventDefault(); if(!e.repeat) doReveal(); } });
document.addEventListener("keydown", e=>{ if(e.key==="Enter"&&(e.ctrlKey||e.metaKey)&&recvVisible()){ e.preventDefault(); if(!e.repeat) doReveal(); } });
// Esc clears Receive from anywhere in the panel, matching Send, where Esc starts over from anywhere.
// It used to be bound to #inbox alone, so pressing it with focus on Reveal, the password, or a button did
// nothing — the hint line promises "Esc clears the box" without saying "only while typing in it".
document.addEventListener("keydown", e=>{
  if(e.key !== "Escape" || !recvVisible()) return;
  // never hijack Esc from a control that has its own Escape meaning, and not mid-reveal, where the panel
  // is about to be repopulated. INPUT is excluded for the same reason Send excludes it: Esc is the reflex
  // for dismissing a password manager's autofill dropdown, and in #rpass that reflex would wipe a large
  // paste along with the password. TEXTAREA is deliberately NOT excluded — Esc in the box is the original
  // behaviour and the one the hint line advertises.
  const ae = document.activeElement;
  if(revealing || (ae && (ae.tagName === "INPUT" || ae.tagName === "SELECT"))) return;
  resetReceive();
});

/* show/hide password toggles — reveal the passphrase to check for typos before sending/revealing */
document.querySelectorAll(".pwtoggle").forEach(btn=>{
  const inp = $("#"+btn.dataset.target);
  btn.addEventListener("click", ()=>{
    const show = inp.type === "password";
    inp.type = show ? "text" : "password";
    btn.textContent = show ? PW_HIDE : PW_SHOW;
    btn.setAttribute("aria-pressed", String(show));
    btn.setAttribute("aria-label", show ? PW_HIDE_LABEL : PW_SHOW_LABEL);
    inp.focus();
  });
});
// re-mask a revealed field when its panel is reset, so a cleared field never sits in plaintext state
function maskPassword(id){
  const inp = $("#"+id), btn = document.querySelector(`.pwtoggle[data-target="${id}"]`);
  inp.type = "password";
  if(btn){ btn.textContent = PW_SHOW; btn.setAttribute("aria-pressed","false"); btn.setAttribute("aria-label",PW_SHOW_LABEL); }
}

window.addEventListener("pagehide", ()=>{
  flushPersist();   // a tab closed mid-drag still keeps the setting the user landed on
  // srcImage._objUrl is deliberately NOT revoked here: pagehide also fires when the page goes into the
  // bfcache, and the pageshow handler recompresses from srcImage on restore. The real unload reclaims it.
  if(thumbUrl) URL.revokeObjectURL(thumbUrl);
  if(recovered) URL.revokeObjectURL(recovered.url);
  if(lastTxtUrl) URL.revokeObjectURL(lastTxtUrl);
});
// bfcache restore: scripts don't re-run but pagehide already revoked the blob URLs above, so #thumb
// and #rimg point at freed objects and render broken. Rebuild the send preview and drop the stale
// received image so the user gets a working page instead of broken-image icons.
window.addEventListener("pageshow", e=>{
  if(!e.persisted) return;   // a normal (non-bfcache) load already built everything fresh
  thumbUrl = null; thumbKey = null;   // the blob is already freed but imgCache isn't — without resetting
  // thumbKey too, a same-imgKey refresh() would see it as "still in sync" and never rebuild #thumb.src
  // a field left in "Show" (type=text) when the page was frozen restores in plaintext — re-mask both, so
  // Back-navigation can't leave a passphrase exposed on screen (every other secret-hiding transition re-masks)
  maskPassword("pass"); maskPassword("rpass");
  if(srcImage) queueRefresh();   // recompress → sets a new #thumb src
  if(recovered){
    // tear down the revealed image fully via clearReveal so the result, its caption, the Save-button
    // resting title/aria-label, the note, and the title are all cleaned up in one place
    clearReveal();
  }
});


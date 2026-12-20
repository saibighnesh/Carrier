/* ---------- RECEIVE ui ---------- */
function updateProgress(){
  const raw = $("#inbox").value;
  // refuse before reassemble() touches it: a regex scan plus a match array per candidate chunk over tens
  // of MB is seconds of frozen main thread, and every later edit is a fresh cache miss and another pass.
  // Refusing rather than truncating is deliberate — a truncated payload looks exactly like a legitimately
  // incomplete send, so the user would chase missing parts that were never missing.
  if(raw.length > TXT_MAX){
    const p = $("#prog");
    p.className = "progress warn";
    p.textContent = `That's over ${TXT_MAX / BYTES_PER_MB} MB of text — too big to be a Carrier message. Clear the box and paste just the Carrier parts.`;
    $("#reveal").disabled = true;
    // don't leave the previous state's hint on a now-disabled button — but if a reveal is actually still
    // running, say THAT rather than a generic "paste a complete message" that has nothing to do with why
    // it's disabled right now (matches the messaging every other disabled/title site in this function uses)
    $("#reveal").title = revealing ? REVEAL_BUSY_TITLE : REVEAL_EMPTY_TITLE;
    $("#copyMissing").classList.add("hidden");
    missingSnapshot = null;
    // this box is no longer being parsed as any particular part count, so the tab strip's "N/M parts"
    // counter from an earlier, smaller paste is now describing text that isn't there any more — same
    // guard every other title write below already uses (don't stomp a post-reveal "✓ Image received").
    if(!recovered && recvVisible()) document.title = RECV_TITLE;
    return;
  }
  const r = reassemble(raw);
  const p = $("#prog");
  p.textContent = ""; p.className = "progress";
  const ready = !!(r && r.missing.length === 0);
  if(!ready) lockedPrompted = false;   // re-arm: an incomplete box that completes again is a fresh prompt
  missingSnapshot = (r && r.missing.length) ? r : null;
  const cm = $("#copyMissing");
  cm.classList.toggle("hidden", !missingSnapshot);
  if(missingSnapshot){
    // say how many before the click, not after: "ask for 2" and "ask for 140" are different decisions —
    // at 140 the sensible move is usually to ask for the whole set again rather than a list
    const n = missingSnapshot.total - missingSnapshot.have;
    cm.textContent = `Copy what's missing (${n})`;
    cm.setAttribute("aria-label", `Copy a message naming the ${n} part${plural(n)} still missing`);
  }
  // Also disabled while a previous reveal is still in flight (revealing) — without this, editing the box
  // to a different complete message while a locked reveal awaits its ~1-2s PBKDF2 re-enabled the button
  // (this function only ever checked `ready`), but clicking it silently no-op'd against the `revealing`
  // guard in doReveal() itself: nothing here reflected that the button's own "Revealing…" label was still
  // describing a DIFFERENT, earlier message. maybeAutoReveal()'s retry on abandonment only covers unlocked
  // messages, so a second locked message could sit there looking clickable and doing nothing.
  $("#reveal").disabled = !ready || revealing;
  // explain the disabled state on hover instead of a dead greyed-out button with a stale tooltip
  $("#reveal").title = revealing
    ? REVEAL_BUSY_TITLE
    : ready
    ? REVEAL_TITLE
    : REVEAL_EMPTY_TITLE;
  if(!r){
    // an empty box is just the resting state, but text that parses to NO chunks used to leave the
    // progress line blank — the user saw their paste land and then absolutely nothing happen, with only
    // a disabled Reveal button to explain it. Say what's wrong while the text is still on screen.
    if(!recovered && recvVisible()) document.title = RECV_TITLE;
    if($("#inbox").value.trim()) {
      p.className = "progress warn";
      p.textContent = "No Carrier messages found in that text — each part starts with “PXT/” (or “PXD/” for a Compact send). Paste the messages exactly as you received them.";
    }
    return;
  }
  const b = t => Object.assign(document.createElement("b"), {textContent: String(t)});
  if(r.missing.length===0){
    p.className = "progress ok";
    // ~size of the assembled payload: Base64 decodes to ¾ its length (a rough figure — a couple bytes
    // of padding — but enough to tell the user how big the incoming image is before they reveal it)
    const approx = fmtKB(payloadBytes(r));
    p.append("Got all ", b(r.total), ` part${plural(r.total)} (~${approx}). Ready to reveal.`);
    // say it plainly when the set was only complete BECAUSE of the recovery parts — the user is about to
    // reveal an image assembled from data that never arrived, and that is worth knowing rather than hiding
    if(r.repaired){
      const rb = Object.assign(document.createElement("span"), {
        textContent: ` Rebuilt ${r.repaired} missing part${r.repaired>1?"s":""} from the recovery data — no need to ask for a resend.`
      });
      rb.style.color = "var(--ok)";
      p.appendChild(rb);
    } else if(r.parityHave){
      // recovery arrived and wasn't needed. Say so rather than leaving it invisible: the sender paid for
      // those messages, and knowing they went unused is what tells them the setting can come down.
      p.append(` Includes ${r.parityHave} recovery part${plural(r.parityHave)}, not needed this time.`);
    }
    // a part arrived MANGLED (not missing) and the error-correction fixed it in place — worth saying,
    // because the image is whole despite characters having been corrupted somewhere in transit
    if(r.armorRepaired){
      const fx = Object.assign(document.createElement("span"), {
        textContent: ` Fixed ${r.armorRepaired} corrupted part${plural(r.armorRepaired)} with error correction — the image is intact.`
      });
      fx.style.color = "var(--ok)";
      p.appendChild(fx);
    } else if(r.armorHave){
      // armor arrived and nothing needed fixing. Same reasoning as the unused-recovery note: the sender
      // paid for those extra messages, so saying they went unused is what tells them armor can come off.
      p.append(` Includes ${r.armorHave} error-correction part${plural(r.armorHave)}, no corruption to fix this time.`);
    }
    // peek the header without decrypting: a locked message won't auto-reveal, so tell the user a
    // password is needed rather than leaving them to guess why nothing appeared
    if(headerFlags(r.s) & FLAG_ENCRYPTED){
      p.append(" 🔒 Locked — enter the password below, then Reveal.");
      // don't clobber the "reveal already in progress" title set above — this refines the hint for a
      // locked message, but that's moot (and misleading, on a button that's currently disabled) while a
      // previous reveal is still running
      if(!revealing) $("#reveal").title = "Enter the password, then decrypt & reveal (Ctrl/Cmd+Enter)";   // refine the button hint for a locked message
      // an unlocked message reveals itself; a locked one stops dead until the password is typed, and the
      // field is below the fold on a phone. Put the caret there — but only on the transition into
      // "complete and locked", so it can't re-steal focus on every later keystroke, and only from an
      // idle focus or the box the user just finished pasting into. Never from a field they're typing in.
      // not while the box holds several sessions: "complete" then means a stale leftover won the pick while
      // the user is very likely still pasting the image they actually want — the exact moment not to grab
      // the caret out of the box. maybeAutoReveal declines on multiSession for the same reason.
      if(!lockedPrompted && !r.multiSession){
        lockedPrompted = true;
        const ae = document.activeElement;
        if(ae === document.body || ae === $("#inbox") || ae === $("#pasteInbox") || ae === $("#loadTxt")){
          $("#rpass").focus();
          scrollIntoViewNearest($("#rpass"));
        }
      }
    } else lockedPrompted = false;
  } else {
    const pct = Math.round(r.have / r.total * PERCENT_SCALE);   // how far along the reassembly is, by part count
    // project the finished size from what has landed. A receiver watching a long send has no idea whether
    // they are waiting on 40 KB or 4 MB, and the size only appeared once the set was already complete —
    // by which point it answers nothing. Base64 decodes to 3/4 its length, and the parts are near-uniform,
    // so have/total scales the assembled bytes to a usable estimate.
    // r.have can be 0 with r.total > 0 — every pasted chunk was a parity part (index > total, so never
    // entered `map`) and rsRepair couldn't rebuild anything from them alone. payloadBytes(r) is then 0 and
    // total/have is Infinity, so the size projection below would be 0 * Infinity = NaN ("~NaN MB in all")
    // without this guard.
    const approxFull = r.have ? fmtKB(Math.floor(payloadBytes(r) * (r.total / r.have))) : null;
    const sizeNote = approxFull ? `, ~${approxFull} in all` : "";
    p.append("Got ", b(r.have), " of ", b(r.total), ` parts (${pct}%${sizeNote}) — still need ${missingList(r)}.`);
    // recovery ran and helped but couldn't close the gap: don't let the count imply those parts arrived
    if(r.repaired) p.append(` (${r.repaired} already rebuilt from recovery data.)`);
  }
  // mirror of the send side: assembling a long payload means hopping between the chat and this tab, and
  // the tab strip is the only place the count is visible without switching back. Never overwrite the
  // post-reveal "✓ Image received" title — that outranks a parts count for a payload already decoded.
  if(!recovered && recvVisible()) document.title = r.missing.length === 0
    ? `✓ all ${r.total} parts — Carrier`
    : `${r.have}/${r.total} parts — Carrier`;
  if(r.multiSession){
    const warn = Object.assign(document.createElement("span"), {textContent: ` (${r.multiSession} different images detected — using the most complete one)`});
    warn.style.color = "var(--danger)";
    p.appendChild(warn);
  }
}
// How many bytes the assembled text represents. 3/4 is BASE64's ratio — 4 characters carry 3 bytes —
// and Compact carries 12 bits per character, so the two differ by a factor of 4. Hardcoding the Base64
// figure made every dense payload report half its real size, in the direction that costs a receiver on a
// metered connection, and left the pre-reveal estimate contradicting the caption that followed it.
// The dense form is exact rather than a second approximation: the encoder emits one header symbol plus
// ceil(BITS_PER_BYTE*n/12), so this inverts precisely what it produced.
function payloadBytes(r){
  return r.dense
    ? Math.floor(Math.max(0, r.s.length - DENSE_HDR_CHARS) * (r.denseBits || DENSE_BITS) / BITS_PER_BYTE)
    : Math.floor(r.s.length * B64_CYCLE_BYTES / B64_CYCLE_CHARS);
}
// peek the header flags byte without decrypting: null = not a valid Carrier header, else the flags byte
// Collapse consecutive indices into ranges: [6,7,8,…,19] renders as "6-19", not fourteen numbers.
// A gap-heavy set is what the list format is good at; a long unbroken run is what it is terrible at, and
// a run is the common case — you paste the first few parts of a long send and everything after is missing.
// Runs of three or more collapse; a pair stays "6, 7", which is shorter than "6-7" is clearer.
function formatParts(nums){
  const out = [];
  for(let i = 0; i < nums.length; ){
    let j = i;
    while(j + 1 < nums.length && nums[j + 1] === nums[j] + 1) j++;
    if(j - i >= 2){ out.push(`${nums[i]}\u2013${nums[j]}`); i = j + 1; }
    else out.push(String(nums[i++]));
  }
  return out.join(", ");
}
// the shared "part(s) <list>[, …]" phrase both the progress line and the reveal note build from a
// reassembly result: pluralize "part", list the missing indices, and append an ellipsis when truncated.
function missingList(r){
  return `part${r.missing.length > 1 ? "s" : ""} ${formatParts(r.missing)}${r.missingTrunc ? ", …" : ""}`;
}
function headerFlags(s){
  try{
    // Decode with whichever codec the text is in. This assumed Base64 unconditionally, so every Compact
    // payload threw inside atob and came back null — and all three callers silently took the wrong branch:
    // no "🔒 Locked" hint, no auto-reveal, and an encrypted message captioned "✓ intact" (the label meant
    // for UNENCRYPTED payloads that passed their CRC). The alphabets are disjoint, so the first character
    // settles it, exactly as unpack() already decides. The HEADER_BYTES (MAGIC + flags) required take 4
    // characters at v1's 12 bits each, 3 at v2's 14, or 8 for Base64's 6.
    const dv = denseVersionOf(s);
    const h = dv ? densePrefixBytes(s, HEADER_BYTES, dv === DENSE_VER_V2 ? DENSE2_BITS : DENSE_BITS) : b64ToBytes(s.slice(0, HEADER_SNIFF_B64_CHARS));
    if(!h || h.length < HEADER_BYTES || !MAGIC.every((m,i)=>h[i]===m)) return null;
    return h[MAGIC.length];   // flags byte sits right after MAGIC — the offset pack() writes it at
  }catch{ return null; }
}
// after a bulk insert (paste/load/drop), reveal automatically when the message is complete AND unlocked;
// a locked message (flags bit 0 set) still needs its password and an explicit Reveal
function maybeAutoReveal(){
  if(revealing) return;
  if($("#inbox").value.length > TXT_MAX) return;   // updateProgress has already refused it — don't scan it here either
  const r = reassemble($("#inbox").value);
  if(!r || r.missing.length) return;
  // never auto-reveal when the box holds more than one session: "most complete" could silently pick a
  // stray leftover chunk over a freshly-pasted (momentarily incomplete) image. Ambiguity → user decides.
  if(r.multiSession) return;
  const flags = headerFlags(r.s);
  if(flags === null || (flags & FLAG_ENCRYPTED)) return;
  doReveal();
}
let progDebounce;
// supersede ANY prior reveal when the box is edited — keying on an "ok" note missed the warn (multiSession)
// and err (wrong-password, which deliberately keeps the old image) states, leaving a stale image still wired
// to Save while progress reported a different, newly-assembled message as ready
$("#inbox").addEventListener("input", ()=>{ clearTimeout(progDebounce); progDebounce=setTimeout(updateProgress,INBOX_DEBOUNCE_MS); if(recovered) clearReveal(); });
$("#inbox").addEventListener("blur", ()=>{ const v=$("#inbox").value; const t=v.trim(); if(t!==v){$("#inbox").value=t; clearTimeout(progDebounce); updateProgress();} });
// manual Ctrl/Cmd+V into the box: after the paste settles, refresh progress and auto-reveal if complete+unlocked
$("#inbox").addEventListener("paste", ()=>{ setTimeout(()=>{ clearTimeout(progDebounce); updateProgress(); maybeAutoReveal(); }, 0); });

// the biggest thing that can plausibly be a Carrier message. Applied to text however it arrives — a
// loaded .txt, the clipboard button, or a manual paste — not just where the size was cheapest to check.
const TXT_MAX = 8 * BYTES_PER_MB;
let recovered = null, revealing = false;
let lockedPrompted = false;   // have we already sent the caret to the password for THIS completed message?
const SAVE_TITLE_DEFAULT = $("#save").title;   // restored on clear; made specific (size · type) once an image is revealed
// tear down any revealed image and clear the reveal note (does NOT touch the inbox/password)
function clearReveal(){
  $("#rNote").className="note"; $("#rNote").textContent="";
  $("#save").title = SAVE_TITLE_DEFAULT; $("#save").removeAttribute("aria-label");   // revert to the button's text label
  if(recovered){ URL.revokeObjectURL(recovered.url); recovered = null; }
  hideResult();
  resetReceivedImage();
  hideFingerprint();   // drop the perceptual-fingerprint badge and any typed comparison
  if(recvVisible()) document.title = RECV_TITLE;   // drop the "✓ received" title once the image is torn down
}
// full reset of the receive panel: drop any revealed image, empty the inbox + password, hide the result
function resetReceive(){
  clearReveal();
  lockedPrompted = false;
  clearTimeout(progDebounce);
  reassembleIn = reassembleOut = null;   // don't keep a multi-MB paste (and its payload) referenced after a Clear
  $("#inbox").value=""; updateProgress();
  $("#rpass").value=""; maskPassword("rpass"); pwTruncNote("rpass", "rpassTrunc");
  $("#inbox").focus();
}


/* ---------- mode toggle ---------- */
const modeBtns = [...document.querySelectorAll(".modes button")];
modeBtns.forEach((btn, idx)=>{
  btn.setAttribute("tabindex", btn.getAttribute("aria-selected")==="true" ? "0" : "-1");
  btn.addEventListener("click", (e)=>{
    const m = btn.dataset.m;
    lsSet(LS_MODE, m);
    // a slider/password edit made just before this click can leave a refresh() queued under the mode we're
    // now leaving. refresh() itself now bails on Send-panel visibility too (not just !srcImage), so an
    // uncancelled timer landing after this switch is harmless — but it's still a whole compress/pack/chunk
    // pass for nothing. Clear it here to skip that work entirely; the re-queue further down (when entering
    // Send with an image loaded) still covers a real pending edit.
    clearTimeout(debounce);
    // re-mask any revealed password when leaving a mode — a plaintext secret must not persist on
    // screen across a Send↔Receive switch (the reveal is scoped to the field you're actively using)
    maskPassword("pass"); maskPassword("rpass");
    modeBtns.forEach(b=>{ b.setAttribute("aria-selected", b===btn); b.setAttribute("tabindex", b===btn ? "0" : "-1"); });
    if(m === "recv" && thumbUrl){ URL.revokeObjectURL(thumbUrl); thumbUrl = null; thumbKey = null; }   // thumbKey too — imgKey may be unchanged next visit, and thumbUrl no longer matches it
    // leaving Receive: tear the revealed image down fully via clearReveal so the result, its caption,
    // AND the "Received ✓" note all go — the note lives outside #result and otherwise stayed visible
    if(m === "send" && srcImage) queueRefresh();
    $("#send").classList.toggle("hidden", m!=="send");
    $("#recv").classList.toggle("hidden", m!=="recv");
    // clearReveal only AFTER #recv is hidden: its title-setter keys on #recv visibility, so calling it
    // while #recv was still visible stamped "receive images" onto a switch that goes INTO Send
    if(m === "send"){ clearReveal(); clearDropErr(); }
    // move focus into the paste box only for a real POINTER click (e.detail > 0). Keyboard activation of
    // the tab (Enter/Space → click with detail 0) and arrow-key roving (synthetic, isTrusted false) must
    // keep focus ON the tab, per the ARIA tabs pattern — otherwise focus silently skips into the panel.
    if(m === "recv") setTimeout(()=>{ if(recvVisible() && e.isTrusted && e.detail > 0) $("#inbox").focus(); }, TAB_FOCUS_DELAY_MS);
    // set the resting title, then let updateProgress — which owns the "3/7 parts" title — recompute it.
    // Without this the count vanished on every mode switch and only came back on the next inbox edit,
    // leaving the tab contradicting a #prog that still read "Got 5 of 19 parts". Switching modes
    // mid-assembly is ordinary, and the tab strip is exactly where that count is meant to be readable.
    // Memoised on the inbox string (#172), so re-running it here costs nothing.
    if(m === "recv"){ document.title = RECV_TITLE; updateProgress(); }
    // set a correct Send title immediately (refresh() refines it with the message count ~180ms later).
    // Unconditional — not gated on !srcImage — so it always overrides any prior receive-mode title.
    else document.title = (srcImage && srcImage._name) ? `${srcImage._name} — Carrier` : SEND_TITLE;
  });
  btn.addEventListener("keydown", e=>{
    let target = null;
    if(e.key==="ArrowRight") target = modeBtns[(idx+1)%modeBtns.length];
    else if(e.key==="ArrowLeft") target = modeBtns[(idx-1+modeBtns.length)%modeBtns.length];
    if(target){ e.preventDefault(); target.click(); target.focus(); }
  });
});


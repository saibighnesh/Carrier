
"use strict";
// Bump on any change to the wire format (chunk header, container layout, dense encoding) — this is the
// one thing that lets two people stuck on "recovery isn't working" or "it says no message found" tell
// whether they're just running different Carrier builds.
const APP_VERSION = "1.0";
// static floor for the footer copyright year — bump this one constant, never the clock (see the
// footer-year logic at the end of the script). Single source so the JS floor can't drift from intent.
const COPYRIGHT_SINCE = 2026;
// the Send/default document title lives once in the <title> element; capture it at load so the reset
// paths below don't hardcode a second copy that silently drifts from the markup.
const SEND_TITLE = document.title;
// the Receive-mode resting title is set from several code paths (mode switch, teardown, progress);
// name it once so they can't drift apart.
const RECV_TITLE = "Carrier — receive images";
// the clipboard-denied copy feedback (button label + its aria-label) is shown from every copy path;
// name it once so the four call sites can't drift apart.
const COPY_FAIL = "Copy failed", COPY_FAIL_ARIA = "Copy failed — clipboard access denied";
// the received image's resting aria-label lives in the #rimg markup and is restored from three teardown
// paths; capture it once at load so the markup stays the single source.
const RIMG_LABEL = document.getElementById("rimg").getAttribute("aria-label");
// the resting #result region label and #rimg alt ("Received image") each live once in the markup and are
// restored on teardown; capture them from the markup so the reset paths don't hardcode a second copy.
const RESULT_LABEL = document.getElementById("result").getAttribute("aria-label");
const RIMG_ALT = document.getElementById("rimg").getAttribute("alt");
// the compressed preview's resting alt and aria-label live once in the #thumb markup and are restored
// when the image is cleared; capture them from the markup so the reset path keeps no second copy.
const THUMB_ALT = document.getElementById("thumb").getAttribute("alt");
const THUMB_LABEL = document.getElementById("thumb").getAttribute("aria-label");
// the Reveal button's resting label lives in the markup; capture it so the post-reveal reset (which
// swaps in "Revealing…" while busy) restores the exact markup text rather than a hardcoded copy.
const REVEAL_LABEL = document.getElementById("reveal").textContent;
// the Reveal button's resting title (shown when a complete message is ready) lives in the markup;
// capture it so updateProgress() restates the ready-state tooltip from the markup, not a second copy.
const REVEAL_TITLE = document.getElementById("reveal").getAttribute("title");
// the Reveal button's two disabled-state tooltips are each set from more than one place in
// updateProgress(); name them once so every site hovers the same reason (see the comment there).
const REVEAL_BUSY_TITLE = "A reveal is already in progress — wait for it to finish";
const REVEAL_EMPTY_TITLE = "Paste a complete Carrier message first";
// the "activate to open full size" hint is appended to the dynamic aria-labels of both the compressed
// preview and the revealed image; name it once so the three call sites can't word it three ways.
const FULLSIZE_HINT = " — activate to open full size in a new tab";
// wrap a value so page-translation leaves it alone — used to scope translate="no" to the numbers and
// units in the live stats (digits, KB/MB, the × separator) while the surrounding prose stays translatable.
const noTranslate = s => `<span translate="no">${s}</span>`;
// the Recovery control's resting title lives in the #recovery markup; showLossHistory() re-asserts it
// (it used to toggle the control disabled), so capture it once rather than retype the sentence.
const RECOVERY_TITLE = document.getElementById("recovery").getAttribute("title");
// the show/hide password toggle's label pair is spelled by both the click handler and maskPassword()'s
// reset; name it once so the toggled and reset states can't word the same button two ways.
const PW_SHOW = "Show", PW_HIDE = "Hide";
const PW_SHOW_LABEL = "Show password", PW_HIDE_LABEL = "Hide password";
// localStorage keys for the remembered UI preferences. Each was read and written as a bare string at
// several sites; a single typo would silently split a read from its write — a setting that looks saved
// but loads the default next visit. Name them once so the read and the write can't disagree.
const LS_QUALITY = "carrier_quality", LS_MAXDIM = "carrier_maxdim", LS_MSGLIMIT = "carrier_msglimit",
      LS_CODEC = "carrier_codec", LS_RECOVERY = "carrier_recovery", LS_MODE = "carrier_mode",
      LS_THEME = "carrier_theme";
// the delay (ms) every tune control debounces its refresh by — the main slider/dropdown queue and the
// custom-limit field must stay in step, so name it once rather than repeat the literal 180.
const TUNE_DEBOUNCE_MS = 180;
// how long (ms) the Copy-all button holds its "Copied ✓" / failure feedback before reverting to its
// resting label — set from both the success and the error path, so name it once.
const COPY_ALL_REVERT_MS = 2000;
// the same, shorter, for a single-chunk Copy button — one timer reverts the label after either outcome.
const COPY_ONE_REVERT_MS = 1200;
// how long (ms) a zoom-to-full-size blob URL lives before it's reclaimed — used by both the received
// image and the compressed-preview zoom, so name it once rather than repeat the literal 60000 twice.
const ZOOM_URL_REVOKE_MS = 60000;
// the delay (ms) the inbox coalesces rapid typing by before re-parsing — the paste path parses
// immediately instead (see the "paste" listener), so this only smooths the input/keystroke case.
const INBOX_DEBOUNCE_MS = 80;
// how long (ms) a drop-zone error stays up before it auto-dismisses, so a stale error doesn't sit forever.
const DROP_ERR_DISMISS_MS = 7000;
// the delay (ms) tune-control persistence coalesces writes by before flushing to localStorage.
const PERSIST_DEBOUNCE_MS = 250;
// the delay (ms) before moving focus into the inbox after a pointer-click into Receive — lets the panel
// unhide and lay out first. The fired callback re-reads recvVisible(), so a flip back to Send within the
// delay cancels the focus; isTrusted/detail are captured-event properties, re-read only for convenience.
const TAB_FOCUS_DELAY_MS = 50;
// how long (ms) waitForIdle waits for an in-flight refresh() before giving up, and how often it
// re-checks — the idle bound and poll cadence, named so they read as deliberate values (see waitForIdle).
const WAIT_IDLE_TIMEOUT_MS = 30000, WAIT_IDLE_STEP_MS = 50;
// is the Receive tab the one currently showing? Many title/focus/keyboard paths gate on this; name the
// check so they read as intent ("receive is visible") rather than the inverted class test spelled out.
const recvVisible = () => !$("#recv").classList.contains("hidden");
// hide the revealed-image region, mark it aria-hidden, and restore its resting aria-label together —
// three teardown paths need this, and doing one without the other leaves stale or inconsistent state.
const hideResult = () => { $("#result").classList.add("hidden"); $("#result").setAttribute("aria-hidden","true"); $("#result").setAttribute("aria-label",RESULT_LABEL); };
// return the received-image element to its resting state: drop the src, restore the markup alt and
// aria-label, and clear the caption. All three teardown paths share this; keep them identical.
const resetReceivedImage = () => { const rimg = $("#rimg"); rimg.removeAttribute("src"); rimg.alt = RIMG_ALT; rimg.setAttribute("aria-label",RIMG_LABEL); $("#rCaption").textContent = ""; };
const DEFAULT_MSG_LIMIT = 60000;  // WhatsApp — the startup chat-app limit, and MSG_LIMITS' WhatsApp key
const SMS_LIMIT = 160;  // SMS per-message limit — MSG_LIMITS' SMS key, and the ceiling below which Compact is a loss (UCS-2 halves it)
let msgLimit = DEFAULT_MSG_LIMIT;  // chars per message for the chosen chat app (user-selectable)
let recoveryLevel = "off";        // Reed-Solomon redundancy: off | light | strong (see rsParityCount)
let textCodec = "b64";            // wire text encoding: b64 (universal) | dense (14 bits/char on the wire, opt-in)
const MSG_LIMITS = { [DEFAULT_MSG_LIMIT]:"WhatsApp", 4096:"Telegram", 4000:"Slack", 2000:"Discord", [SMS_LIMIT]:"SMS" };
const HEX_RADIX = 16;     // base for rendering bytes as hex (toString(HEX_RADIX))
const DECIMAL_RADIX = 10; // base for parsing the decimal index/total/limit fields off the wire and the UI
const HEX_PER_BYTE = 2;   // two hex digits encode one byte
const SID_LEN = 6;   // chunkify's session id: 3 random bytes rendered as hex (SID_LEN / HEX_PER_BYTE bytes)
// exact length of a chunk's "PXT/<sid>/<index>/<total>/" prefix. index ≤ total, so both numbers fit in
// total's digit-count. Three call sites used to hardcode 24 for this: too generous at one message (the
// real prefix is 15, so the fit budget was 9 chars tighter than needed) and too small once a tiny
// per-message limit pushes the part count to six digits (prefix 25) — where the meter then read "under
// the limit" for a payload that had already spilled into another part.
// the prefix's fixed parts, named rather than left as the bare literals 4 and 3:
const WIRE_TAG_LEN = 3;        // "PXT" / "PXD" / "PXC" — every wire tag is 3 characters
const CHUNK_SEPARATORS = 4;    // the four "/" in TAG/<sid>/<index>/<total>/
const CHUNK_NUM_FIELDS = 2;    // <index> and <total>, both counted at total's digit width (index ≤ total)
const chunkPrefixLen = total => WIRE_TAG_LEN + CHUNK_SEPARATORS + SID_LEN + CHUNK_NUM_FIELDS * String(total).length;
// chunkPrefixLen()'s "index ≤ total" assumption holds for data chunks (index runs 1..total) but not for
// parity chunks, whose index runs total+1..total+parityCount — past total, and so sometimes one digit
// wider than it. Doubling total is a safe upper bound on the widest index chunkPrefixLen needs to reserve
// room for: "auto" applies ONE global k to every block regardless of that block's own size (rsParityCount's
// "auto" branch reads only plan.k, never n), so RS_COST_CAP's 50% doesn't hold per block the way it looks
// like it should — a lone small trailing block can carry the same k as a full 32-part block. Verified
// empirically (stress-tested across >90k (limit, length, level, codec) combinations, plus by hand for the
// worst realistic case — a 2-part trailing block, ~94% parity/total ratio, still under the CHUNK_INDEX_RESERVE× this reserves)
// that total*CHUNK_INDEX_RESERVE holds under the CURRENT constants (RS_BLOCK=RS_HALF=32, RS_COST_CAP=0.5). It is NOT
// structurally tied to them, though — if any of the three ever change, re-verify this bound before trusting
// it; it isn't guaranteed to still hold. Without it, a send whose part count lands just under a power-of-ten
// (e.g. total=9 with parity pushing indices into double digits) emitted parity chunks one character over
// msgLimit — exactly what a fixed-reserve prefix was replaced to prevent for data chunks.
// factor the parity-reserve widens the index space by when recovery is on (see the bound discussion above).
const CHUNK_INDEX_RESERVE = 2;
const maxChunkIndexFor = (total, recoveryOn) => recoveryOn ? total * CHUNK_INDEX_RESERVE : total;
// bits one Base64 wire character carries (2^6 alphabet) — the counterpart to DENSE_BITS / DENSE2_BITS,
// named so the Base64 branch below isn't the only codec width left as a bare literal.
const B64_BITS = 6;
// bytes that fit one message = (chars available) x (bits each char carries) / BITS_PER_BYTE, times a margin.
// This hardcoded Base64's ratio (B64_BITS/BITS_PER_BYTE x WIRE_FILL_RATIO) even after Compact shipped 14-bit
// characters — so "Auto-fit to 1 message" under Compact aimed at a budget 2.33x smaller than the real one
// and crushed image quality to hit it. The bits-per-char must come from the codec that carries the text.
const textBitsPerChar = () => textCodec === "dense" ? DENSE2_BITS : B64_BITS;
// headroom on the one-message byte budget, so a chunk sized at the budget doesn't tip just over msgLimit
// once the transport counts it slightly differently. Named so the 4%-off margin isn't a lone literal.
const WIRE_FILL_RATIO = 0.96;
const targetBytes = () => Math.floor((msgLimit - chunkPrefixLen(1)) * (textBitsPerChar() / BITS_PER_BYTE) * WIRE_FILL_RATIO);
// a coarse floor (~) on the raw one-message byte budget below which no real WebP thumbnail fits — it's
// compared against targetBytes() directly, before the envelope overhead budget() subtracts, so it's an
// approximation, not an exact cutoff. Below it, "lower quality to fit" is impossible advice (e.g. SMS).
const MIN_FITTABLE_BYTES = 1200;
const CHUNK_RENDER_CAP = 200;     // cap DOM cards — tiny per-app limits (SMS) can produce thousands of chunks
const CHUNK_PREVIEW = 280;        // chars of a chunk shown on a card; the full text is swapped in for printing
const PREVIEW_ELLIPSIS = " …";    // appended when a chunk card shows a truncated preview
// a chunk string cut to CHUNK_PREVIEW chars with PREVIEW_ELLIPSIS appended, or whole if already short.
const truncPreview = c => c.length > CHUNK_PREVIEW ? c.slice(0, CHUNK_PREVIEW) + PREVIEW_ELLIPSIS : c;
// only these raster image types may be turned into a blob and opened — never text/html or svg (XSS)
const ALLOWED_IMG = new Set(["image/webp","image/jpeg","image/png","image/gif","image/avif"]);
const IMAGE_MIME_PREFIX = "image/";   // MIME type prefix that marks a droppable/pasteable image
// uppercase subtype label from an image MIME ("image/jpeg" -> "JPEG"), dropping any "+xml"/";param" suffix.
const imageSubtypeLabel = m => (m || "").replace(/^image\//, "").split(/[+;]/)[0].toUpperCase();
// filename fallback when a dropped/pasted file has no MIME type — the raster extensions a browser can decode
const IMAGE_EXT_RE = /\.(jpe?g|png|webp|gif|avif|bmp|heic|heif)$/i;
// "PXT1" — Carrier payload signature (PXT + format version 1). Encode the string to its bytes rather than
// hand-maintain the hex, so the array can't disagree with the name it is documented as.
const MAGIC = [...new TextEncoder().encode("PXT1")]; // [0x50,0x58,0x54,0x31]

const $ = s => document.querySelector(s);
// whether the Send panel is the one currently on screen — checked at every point a Send-only async
// pass (refresh, autoFit) needs to decide whether writing into it is still worth doing. One shared
// definition so a future change to how modes are represented can't miss one of the several call sites.
const sendHidden = () => $("#send").classList.contains("hidden");
const sendVisible = () => !sendHidden();
// The Chat app select can show "Custom…" while msgLimit still holds whatever preset number was active
// before switching — applyCustomLimit only updates msgLimit once a valid number is typed, so an empty or
// invalid custom field leaves the OLD limit in force. Every one of the 8 call sites below used to look
// msgLimit up in MSG_LIMITS regardless, so the UI could say "Custom…" while every message on screen kept
// naming the previous preset app. Checking the select's own value first is the single source of truth for
// "is custom currently selected," independent of what msgLimit numerically still is.
const activeAppName = fallback => $("#chatLimit").value === "custom" ? fallback : (MSG_LIMITS[String(msgLimit)] || fallback);
// safe localStorage: merely *accessing* localStorage throws SecurityError when storage is disabled,
// cookies are blocked, or the page is opened from file:// on some browsers — and setItem throws on
// quota-0 (Safari Private Browsing). Unwrapped, that killed the rest of this <script> at load. These
// wrappers degrade to in-memory defaults instead of taking the whole app down.
const lsGet = k => { try { return localStorage.getItem(k); } catch { return null; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch {} };
const lsRemove = k => { try { localStorage.removeItem(k); } catch {} };
// byte-size units for human-readable sizes and the oversized-input limits. Named once so fmtKB's
// thresholds and every "over N MB" message divide by the same values rather than repeating 1048576.
const PERCENT_SCALE = 100;   // fraction -> percentage: every "× 100" that turns a 0..1 ratio into a percent
// cap the "% of original" stat one below 100: a genuine but tiny reduction (e.g. 997 of 1000 bytes) rounds
// to 100 and would contradict the "smaller" label, so clamp it to this and never display a flat 100%.
const COMPRESS_PCT_DISPLAY_CAP = PERCENT_SCALE - 1;
// a survival probability at or above this (99.9%) is shown with a second decimal, so 99.9% and 99.99%
// don't both round to a flat "100%" in the recovery note; below it one decimal is enough.
const PCT_FINE_THRESHOLD = 0.999;
// decimal places for a percentage readout: coarse (one) is the default, fine (two) for near-certain
// survival odds past PCT_FINE_THRESHOLD so 99.9% and 99.99% don't both collapse to the same printed value.
const PCT_DECIMALS_WHOLE = 0, PCT_DECIMALS_COARSE = 1, PCT_DECIMALS_FINE = 2;
// fill fraction at which a single-message meter turns amber — a heads-up that the payload is close to
// splitting into a second part before it actually does.
const METER_NEAR_RATIO = 0.9;
const BYTES_PER_KB = 1024, BYTES_PER_MB = BYTES_PER_KB * BYTES_PER_KB;
const KB_WHOLE_FROM = 100;   // in KB: at/above 100 KB, drop the decimal — three digits of KB don't need a tenth
const KB_DECIMALS_TENTH = 1, KB_DECIMALS_WHOLE = 0;   // size readout decimals: one tenth below KB_WHOLE_FROM (and for MB), whole above
const fmtKB = b => b < BYTES_PER_KB ? b + " B" : b < BYTES_PER_MB ? (b/BYTES_PER_KB).toFixed(b < KB_WHOLE_FROM*BYTES_PER_KB ? KB_DECIMALS_TENTH : KB_DECIMALS_WHOLE) + " KB" : (b/BYTES_PER_MB).toFixed(KB_DECIMALS_TENTH) + " MB";
// stamp saved files with the LOCAL calendar date/time, never toISOString(). ISO renders the moment in
// UTC, so a user behind UTC saving in the evening got tomorrow's date in both the .txt header ("saved
// 2026-08-10" on the 9th) and the filename — and a user ahead of UTC saving after midnight got
// yesterday's. A backup is read by a human in their own timezone; stamp it in theirs.
const TIME_FIELD_DIGITS = 2;   // month, day, hour, minute, second each render as two digits in a timestamp
const pad2 = n => String(n).padStart(TIME_FIELD_DIGITS, "0");
// English plural suffix for a count: "" for exactly one, "s" otherwise. Replaces the `n!==1?"s":""`
// ternary repeated across every "N message(s)/part(s)" string in the UI and the saved-file header.
const plural = n => n !== 1 ? "s" : "";
const localDate = (d = new Date()) => `${d.getFullYear()}-${pad2(d.getMonth()+1)}-${pad2(d.getDate())}`;
const localStamp = (d = new Date()) => `${localDate(d)}-${pad2(d.getHours())}-${pad2(d.getMinutes())}-${pad2(d.getSeconds())}`;

/* ---------- byte <-> base64 ---------- */
// how many code units we hand String.fromCharCode in one call — spreading a whole big array (or applying
// it) overflows the engine's argument-count limit, so every fromCharCode-over-a-large-array site slices
// into blocks of this size. One name for the one limit, shared by the Base64 and Compact encoders.
const FROMCHARCODE_MAX_ARGS = 0x8000;
function bytesToB64(bytes){
  let bin = "";
  for(let i=0;i<bytes.length;i+=FROMCHARCODE_MAX_ARGS)
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i+FROMCHARCODE_MAX_ARGS));
  return btoa(bin);
}
function b64ToBytes(b64){
  return Uint8Array.from(atob(b64), c => c.charCodeAt(0));
}

/* ---------- dense text encoding: 12 bits per character ---------- */
// Carrier's cost is CHARACTERS — every chat limit is counted in them — and Base64 spends a character on
// only 6 bits. That is a 33% tax on every image, paid in the one currency the app is short of.
//
// The ceiling for any ASCII scheme is low: Base85 buys 6.8%, basE91 8.5%, the whole printable ASCII range
// 9.5%. None of that changes a message count. The lever is the alphabet size, because density is
// log2(N) bits per character, and N is only bounded by what survives a chat client.
//
// 4096 symbols gives exactly 12 bits each — double Base64 — and being a power of two makes it pure bit
// packing rather than big-integer base conversion across the whole payload. The arithmetic lands evenly:
//
//     Base64 :  3 bytes -> 4 characters
//     dense  :  3 bytes -> 2 characters      (exactly half)
//
// The symbols are CJK Unified Ideographs U+4E00..U+5DFF. That block is chosen for what it CANNOT do:
// no case, no combining marks, no canonical or compatibility decomposition (so no normalisation can
// rewrite or merge two symbols), no whitespace, no markdown-active punctuation, one UTF-16 code unit
// each, and disjoint from Base64 so the two encodings can never be confused for one another.
//
// THE COST, stated plainly: a CJK character is 3 UTF-8 bytes against Base64's 1. Where a limit is counted
// in characters this halves the message count; where it is counted in BYTES it is 1.5x worse. And any
// non-Latin character drops SMS from GSM-7 (160 per segment) to UCS-2 (70). Hence opt-in, and steered by
// the chat app rather than left as a trap.
const DENSE_BASE = 0x4E00;   // first symbol
const UTF8_BYTES_PER_DENSE_CHAR = 3;   // every symbol is a CJK ideograph (U+4E00..), which is 3 UTF-8 bytes
const DENSE_BITS = 12;
const DENSE_MASK = (1 << DENSE_BITS) - 1;    // 0xFFF — tied to DENSE_BITS so the two can't drift
const BITS_PER_BYTE = 8;                      // one byte = 8 bits; used by the codecs and the CRC trailer
const BYTE_MASK = (1 << BITS_PER_BYTE) - 1;   // 0xFF — isolates one output byte from the bit accumulator
// lcm(DENSE_BITS, 8) = 24 bits, so v1 repeats every 3 bytes <-> 2 characters (the v2 cycle's counterpart).
const DENSE_CYCLE_BYTES = 3, DENSE_CYCLE_CHARS = 2;
const DENSE_HDR = 0;   // v1 header offset base (DENSE2_HDR's counterpart): remainders occupy DENSE_BASE+0..2
const DENSE_HDR_CHARS = 1;   // both dense codecs prepend exactly one leading header symbol

// Bytes -> dense text. The leading symbol carries byteLength mod DENSE_CYCLE_BYTES, which is the one bit of information
// the character count cannot supply on its own: n and n+1 bytes can both round up to the same number of
// characters, so without it the decoder could not tell a 2-byte tail from a 3-byte one.
function bytesToDense(bytes){
  const out = [String.fromCharCode(DENSE_BASE + DENSE_HDR + (bytes.length % DENSE_CYCLE_BYTES))];
  let acc = 0, nbits = 0;
  for(let i=0;i<bytes.length;i++){
    acc = (acc << BITS_PER_BYTE) | bytes[i];   // at most BITS_PER_BYTE + (DENSE_BITS - 1) = 19 bits live, well inside a safe integer
    nbits += BITS_PER_BYTE;
    while(nbits >= DENSE_BITS){
      nbits -= DENSE_BITS;
      out.push(String.fromCharCode(DENSE_BASE + ((acc >> nbits) & DENSE_MASK)));
    }
  }
  if(nbits) out.push(String.fromCharCode(DENSE_BASE + ((acc << (DENSE_BITS - nbits)) & DENSE_MASK)));
  return out.join("");
}
// Dense text -> bytes. Validates every symbol: a payload that reached here through a client that rewrote
// even one character must fail loudly rather than decode into plausible rubbish.
function denseToBytes(text){
  if(!text.length) throw new Error("Empty message.");
  const r = text.charCodeAt(0) - DENSE_BASE - DENSE_HDR;
  if(r < 0 || r >= DENSE_CYCLE_BYTES) throw new Error("This message's header is damaged.");
  const c = text.length - DENSE_HDR_CHARS;
  // invert the encoder: it emits ceil(DENSE_CYCLE_CHARS*n/DENSE_CYCLE_BYTES) symbols, so the count plus the remainder pins n exactly
  const n = r === 0 ? (c / DENSE_CYCLE_CHARS) * DENSE_CYCLE_BYTES
          : r === 1 ? ((c - 1) / DENSE_CYCLE_CHARS) * DENSE_CYCLE_BYTES + 1
          :           (c / DENSE_CYCLE_CHARS) * DENSE_CYCLE_BYTES - 1;
  if(!Number.isInteger(n) || n < 0) throw new Error("This message is truncated — some characters are missing.");
  const out = new Uint8Array(n);
  let acc = 0, nbits = 0, o = 0;
  for(let i=DENSE_HDR_CHARS;i<text.length;i++){
    const v = text.charCodeAt(i) - DENSE_BASE;
    if(v < 0 || v > DENSE_MASK) throw new Error("This message contains characters that aren't part of it — the chat app may have altered the text.");
    acc = (acc << DENSE_BITS) | v;
    nbits += DENSE_BITS;
    while(nbits >= BITS_PER_BYTE && o < n){
      nbits -= BITS_PER_BYTE;
      out[o++] = (acc >> nbits) & BYTE_MASK;
    }
  }
  if(o !== n) throw new Error("This message is truncated — some characters are missing.");
  return out;
}
// Decode just the first `want` bytes of a dense payload, ignoring the length header. denseToBytes derives
// the byte count from the TOTAL character count, so handing it a short prefix makes it compute a length
// for a payload that isn't there — and for two of the three possible remainders that isn't even an
// integer, so it throws. Peeking at a header needs to read symbols, not infer a size.
function densePrefixBytes(text, want, bits = DENSE_BITS){
  const mask = (1 << bits) - 1;
  const out = new Uint8Array(want);
  let acc = 0, nbits = 0, o = 0;
  for(let i=DENSE_HDR_CHARS;i<text.length && o<want;i++){          // skip the one-char header
    const v = text.charCodeAt(i) - DENSE_BASE;
    if(v < 0 || v > mask) return null;
    acc = (acc << bits) | v;
    nbits += bits;
    while(nbits >= BITS_PER_BYTE && o < want){ nbits -= BITS_PER_BYTE; out[o++] = (acc >> nbits) & BYTE_MASK; }
  }
  return o < want ? null : out;
}
/* ---------- dense v2: 14 bits per character ---------- */
// The v1 alphabet stopped at 4,096 symbols because 12 divides into bytes neatly. But the density law is
// bits/char = log2(N), and the audited-safe CJK block holds 20,992 single-code-unit symbols — so 12 bits
// leaves real distance on the table. The true ceiling, base-20992 conversion at 14.358 bits/char, needs
// big-integer division across the whole payload: O(n^2) naive, O(n log^2 n) divide-and-conquer, and all
// of it resident. 2^14 = 16,384 symbols reaches 97.5% of that ceiling and stays a streaming bit
// rotation: O(n) time, O(1) auxiliary space, every intermediate inside a 32-bit integer (at most
// 14+7 = 21 live bits). The remaining 2.49% is not worth a complexity class.
//
// The cycle arithmetic: lcm(14,8) = 56 bits, so 7 bytes <-> 4 characters exactly.
//   chars(n) = 1 + ceil(4n/7)
// The ceil hides an ambiguity the header must resolve: for n = 7k+r, the payload occupies
// 4k + [0,1,2,2,3,3,4][r] characters — r=2,3 collide, r=4,5 collide — so the character count alone
// cannot recover n. One leading symbol carries n mod 7, and k follows exactly.
//
// The header symbol lives at offsets 3..9 from U+4E00, DISJOINT from v1's 0..2: the first character of a
// payload states its own version, so decode dispatch is a fact read off the text, never a guess. v1
// decoding is kept forever — saved .txt files and in-flight sends must stay readable.
const DENSE2_BITS = 14;
const DENSE2_MASK = (1 << DENSE2_BITS) - 1;      // 0x3FFF — tied to DENSE2_BITS so the two can't drift
const DENSE2_HDR  = 3;           // header offset base: the next DENSE2_CYCLE_BYTES symbols encode n mod DENSE2_CYCLE_BYTES
// lcm(DENSE2_BITS, 8) = 56 bits, so the codec repeats every 7 bytes <-> 4 characters exactly. The whole
// cycle arithmetic (header remainder, payload-char count, byte-length recovery) keys off this one pair.
const DENSE2_CYCLE_BYTES = 7, DENSE2_CYCLE_CHARS = 4;
const D2_PAY = Array.from({length:DENSE2_CYCLE_BYTES}, (_,r)=>Math.ceil(DENSE2_CYCLE_CHARS*r/DENSE2_CYCLE_BYTES));   // [0,1,2,2,3,3,4] — payload chars per remainder

function bytesToDense2(bytes){
  const n = bytes.length;
  const chars = DENSE_HDR_CHARS + Math.ceil(n * BITS_PER_BYTE / DENSE2_BITS);
  const out = new Uint16Array(chars);                 // exact-size, filled once — no string growth
  out[0] = DENSE_BASE + DENSE2_HDR + (n % DENSE2_CYCLE_BYTES);
  let acc = 0, nbits = 0, o = 1;
  for(let i=0;i<n;i++){
    acc = ((acc << BITS_PER_BYTE) | bytes[i]) >>> 0;  // <= 21 live bits, safely inside int32
    nbits += BITS_PER_BYTE;
    if(nbits >= DENSE2_BITS){
      nbits -= DENSE2_BITS;
      out[o++] = DENSE_BASE + ((acc >>> nbits) & DENSE2_MASK);
    }
  }
  if(nbits) out[o++] = DENSE_BASE + ((acc << (DENSE2_BITS - nbits)) & DENSE2_MASK);
  // build the string in FROMCHARCODE_MAX_ARGS-sized slices (see the constant) — subarray clamps the final
  // slice to the array's length, so no explicit end-of-range guard is needed, same as bytesToB64.
  let str = "";
  for(let i=0;i<chars;i+=FROMCHARCODE_MAX_ARGS) str += String.fromCharCode(...out.subarray(i, i+FROMCHARCODE_MAX_ARGS));
  return str;
}
// How many bytes a v2 payload holds, without decoding it. This is the whole of the cycle arithmetic
// described above: the header symbol carries n mod 7, the remaining character count carries 4k, and the
// two together pin n exactly — so the answer is O(1) and needs no buffer.
// Split out rather than left inline in dense2ToBytes() because a caller that wants only the SIZE (the
// stats line, which prices Compact against the Base64 it replaced) was decoding the entire container to
// read `.length` off it: a full Uint8Array allocation and the whole 14-bit unpacking loop, on every
// debounced refresh — every slider tick and password keystroke — for a number already known before the
// first byte is written. dense2ToBytes() calls this rather than repeating the derivation, so the two can
// never disagree about what a given text decodes to, and a length this refuses is a text the decoder
// refuses too.
function dense2ByteLength(text){
  if(!text.length) throw new Error("Empty message.");
  const r = text.charCodeAt(0) - DENSE_BASE - DENSE2_HDR;
  if(r < 0 || r >= DENSE2_CYCLE_BYTES) throw new Error("This message's header is damaged.");
  const c = text.length - DENSE_HDR_CHARS;
  const k4 = c - D2_PAY[r];                           // 4k, per the cycle arithmetic above
  if(k4 < 0 || k4 % DENSE2_CYCLE_CHARS !== 0) throw new Error("This message is truncated — some characters are missing.");
  return (k4 / DENSE2_CYCLE_CHARS) * DENSE2_CYCLE_BYTES + r;
}
function dense2ToBytes(text){
  const n = dense2ByteLength(text);
  const out = new Uint8Array(n);
  let acc = 0, nbits = 0, o = 0;
  for(let i=DENSE_HDR_CHARS;i<text.length;i++){
    const v = text.charCodeAt(i) - DENSE_BASE;
    if(v < 0 || v > DENSE2_MASK) throw new Error("This message contains characters that aren't part of it — the chat app may have altered the text.");
    acc = ((acc << DENSE2_BITS) | v) >>> 0;
    nbits += DENSE2_BITS;
    while(nbits >= BITS_PER_BYTE && o < n){ nbits -= BITS_PER_BYTE; out[o++] = (acc >>> nbits) & BYTE_MASK; }
  }
  if(o !== n) throw new Error("This message is truncated — some characters are missing.");
  return out;
}
// dense codec version tags returned by denseVersionOf: v1 (PXC, 12-bit), v2 (PXD, 14-bit), or none (Base64).
const DENSE_VER_NONE = 0, DENSE_VER_V1 = 1, DENSE_VER_V2 = 2;
// first-character version dispatch — the offsets are disjoint by construction, so this is exact
const denseVersionOf = t => {
  if(!t.length) return DENSE_VER_NONE;
  const off = t.charCodeAt(0) - DENSE_BASE;
  return (off >= DENSE_HDR && off < DENSE_HDR + DENSE_CYCLE_BYTES) ? DENSE_VER_V1 : (off >= DENSE2_HDR && off < DENSE2_HDR + DENSE2_CYCLE_BYTES) ? DENSE_VER_V2 : DENSE_VER_NONE;
};
const dense2CharCount = byteLen => DENSE_HDR_CHARS + Math.ceil(byteLen * BITS_PER_BYTE / DENSE2_BITS);
// how many characters `bytes` will occupy in each encoding — used to price the choice for the user
const denseCharCount = byteLen => DENSE_HDR_CHARS + Math.ceil(byteLen * BITS_PER_BYTE / DENSE_BITS);
// Base64 packs 3 bytes into 4 characters (lcm(6,8)=24 bits), the counterpart to the dense codecs' cycles.
const B64_CYCLE_BYTES = 3, B64_CYCLE_CHARS = 4;
const b64CharCount = byteLen => Math.ceil(byteLen / B64_CYCLE_BYTES) * B64_CYCLE_CHARS;

/* ---------- CRC-32 (IEEE 802.3) ---------- */
// table built once at load; the classic byte-at-a-time loop clears a few MB in single-digit milliseconds,
// so adding it to every pack/unpack costs nothing the user can perceive
const CRC_TABLE_SIZE = 1 << BITS_PER_BYTE;   // one precomputed entry per possible byte value (2^8 = 0..255)
const CRC32_INIT = 0xFFFFFFFF;   // CRC-32/IEEE all-ones register; the same value XORs the result out
const CRC32_POLY = 0xEDB88320;   // CRC-32/IEEE generator polynomial, bit-reversed for the LSB-first table build
const CRC32_TABLE = (()=>{
  const t = new Uint32Array(CRC_TABLE_SIZE);
  for(let n=0;n<CRC_TABLE_SIZE;n++){
    let c = n;
    for(let k=0;k<BITS_PER_BYTE;k++) c = (c & 1) ? (CRC32_POLY ^ (c >>> 1)) : (c >>> 1);
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(bytes){
  let c = CRC32_INIT;
  for(let i=0;i<bytes.length;i++) c = CRC32_TABLE[(c ^ bytes[i]) & (CRC_TABLE_SIZE - 1)] ^ (c >>> BITS_PER_BYTE);
  return (c ^ CRC32_INIT) >>> 0;
}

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

/* ---------- container (mime + image, optional encryption) ---------- */
const FLAG_ENCRYPTED = 1;   // body is salt+iv+AES-256-GCM ciphertext
const FLAG_CRC32     = 2;   // body carries a big-endian CRC-32 trailer (CRC_BYTES) over everything before it
// width of the CRC-32 damage-detection trailer appended to an unlocked body. pack allocates and writes it,
// unpack splits it back off — name it once so the trailer length can't disagree between the two sides.
const CRC_BYTES = 4;
// encrypted-body field sizes (bytes). The layout is salt | iv | ciphertext(+GCM tag), and pack writes
// these offsets while unpack reads them back — name the sizes once so the two sides can't disagree, and
// so the "too short to be real ciphertext" floor (salt+iv+tag) stays in step with them.
// GCM_TAG_BYTES must match the authentication tag Web Crypto appends to the ciphertext: encrypt() passes
// no tagLength, so it uses the AES-GCM default of 128 bits = 16 bytes. It is used only in the short-body
// floor (the tag rides inside ct.length), so pin it to that default here rather than leave it implicit.
// Name the 128-bit default and divide by BITS_PER_BYTE so the byte count can't drift from the bit length
// the comment explains.
const GCM_TAG_BITS = 128;
const SALT_BYTES = 16, IV_BYTES = 12, GCM_TAG_BYTES = GCM_TAG_BITS / BITS_PER_BYTE;
// bytes an encrypted body carries on top of the ciphertext: salt + iv + GCM tag. Also the smallest a
// valid encrypted body can be (empty ciphertext). unpack's floor check and autoFit's budget both read it,
// so the overhead can't drift from the three field sizes above.
const ENC_OVERHEAD = SALT_BYTES + IV_BYTES + GCM_TAG_BYTES;
// the container header is MAGIC (4 bytes) followed by one flags byte; the body starts right after it.
// pack writes the header and unpack skips past it, so derive both from MAGIC.length rather than hardcoding
// the "5" (header length) and "4" (flags offset) at each end. FLAGS_BYTES names the one-byte flags field.
const FLAGS_BYTES = 1;
const HEADER_BYTES = MAGIC.length + FLAGS_BYTES;
// how many Base64 characters headerFlags decodes to recover HEADER_BYTES bytes when sniffing a payload.
// Rounded up to a whole 4-char Base64 group (8 chars = 6 bytes >= HEADER_BYTES), so the header always
// lands fully inside the decoded prefix regardless of Base64's 4-char -> 3-byte quantum.
const HEADER_SNIFF_B64_CHARS = 8;
// mime-length prefix: exactly one byte (written and read as out[0] / bytes[0]), so the value it can hold
// caps at one byte's worth. MIMELEN_FIELD names that one-byte offset the image bytes start after;
// MIMELEN_MAX is the guard the single length byte imposes. buildPlain and parsePlain read the framing off
// both, so the offset and the guard can't drift.
const MIMELEN_FIELD = 1;                 // width of the length prefix, in bytes — fixed by the byte read/write
const MIMELEN_MAX = BYTE_MASK;   // 255 — the largest value the one-byte length field can hold, i.e. a full byte
// the shortest buffer parsePlain can read: the mime-length byte plus at least one more byte. unpack's
// CRC branch adds this to CRC_BYTES to size its own floor, so the two can't drift.
const PLAIN_MIN_BYTES = MIMELEN_FIELD + 1;
function buildPlain(mime, img){
  const m = new TextEncoder().encode(mime);
  // the mime length is stored in MIMELEN_FIELD byte(s); a mime > MIMELEN_MAX bytes would wrap and desync
  // parsePlain, silently corrupting the payload. Today mime is always a short encoder type (≤10 B), so
  // this only fires if a future change routes some other string here — fail loudly instead of corrupting.
  if(m.length > MIMELEN_MAX) throw new Error("MIME type too long to encode.");
  const out = new Uint8Array(MIMELEN_FIELD + m.length + img.length);
  out[0] = m.length; out.set(m, MIMELEN_FIELD); out.set(img, MIMELEN_FIELD + m.length);
  return out;
}
function parsePlain(bytes){
  if(bytes.length < PLAIN_MIN_BYTES) throw new Error("Payload too short to parse");
  const mlen = bytes[0];
  if(MIMELEN_FIELD + mlen > bytes.length) throw new Error("Payload truncated: mime length exceeds data");
  const mime = new TextDecoder().decode(bytes.subarray(MIMELEN_FIELD, MIMELEN_FIELD + mlen));
  return { mime, img: bytes.subarray(MIMELEN_FIELD + mlen) };
}
// PBKDF2 work factor, deliberately high to slow passphrase brute-force (the cost is detailed at
// deriveKey's callers). Both sides must use the same count or they derive different keys, so name it once.
const PBKDF2_ITERATIONS = 250000;
const AES_KEY_BITS = 256;   // AES-256-GCM key length (the "256" in the name)
async function deriveKey(password, salt){
  const base = await crypto.subtle.importKey("raw",
    new TextEncoder().encode(password), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name:"PBKDF2", salt, iterations:PBKDF2_ITERATIONS, hash:"SHA-256" },
    base, { name:"AES-GCM", length:AES_KEY_BITS }, false, ["encrypt","decrypt"]);
}
// PBKDF2 at 250k rounds costs hundreds of ms (1-2 s on a slow phone). refresh() re-packs on every
// debounced control change, so with a password set, dragging the quality slider re-derived the key every
// ~180 ms and the whole panel stalled a full derivation behind the controls. Cache the derivation per
// password (with its salt); a fresh random IV is still generated for every encryption (GCM's real
// requirement), so ciphertexts stay unique. Reusing one session-random salt across re-encodes of the same
// password is fine — the key is identical for that password regardless, and the salt still blocks
// precomputation. Cleared on Start over and whenever the password changes.
let keyCache = null;   // { password, salt, key }
async function getKeyMaterial(password){
  if(keyCache && keyCache.password === password) return keyCache;
  const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
  const key  = await deriveKey(password, salt);
  keyCache = { password, salt, key };
  return keyCache;
}
async function pack(img, mime, password){
  const plain = buildPlain(mime, img);
  let flags = 0, body;
  if(password){
    flags = FLAG_ENCRYPTED;
    const { salt, key } = await getKeyMaterial(password);
    const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));   // unique per encryption — never cached
    const ct = new Uint8Array(await crypto.subtle.encrypt({name:"AES-GCM",iv}, key, plain));
    body = new Uint8Array(SALT_BYTES + IV_BYTES + ct.length);
    body.set(salt,0); body.set(iv,SALT_BYTES); body.set(ct,SALT_BYTES + IV_BYTES);
  } else {
    // An unlocked payload has no GCM tag, so nothing catches a chunk that arrived mangled: the Base64
    // still decodes, MAGIC still matches, parsePlain still "succeeds", and the receiver is left with a
    // broken-image icon and no idea whether the sender, the chat app, or a bad copy/paste was at fault.
    // Append a CRC-32 so damage is detected and named. APPENDED (not prepended) and flagged in bit 1 on
    // purpose: a Carrier build predating this flag sees flags & 1 == 0, parses the mime exactly as before,
    // and hands the decoder four extra trailing bytes — which both WebP (RIFF is length-delimited) and
    // JPEG (data ends at the EOI marker) ignore. Old receivers keep rendering these messages.
    flags = FLAG_CRC32;
    const crc = crc32(plain);
    body = new Uint8Array(plain.length + CRC_BYTES);
    body.set(plain, 0);
    // big-endian: most-significant byte first, CRC_BYTES bytes wide
    for(let i=0;i<CRC_BYTES;i++) body[plain.length + i] = (crc >>> ((CRC_BYTES - 1 - i) * BITS_PER_BYTE)) & BYTE_MASK;
  }
  const c = new Uint8Array(HEADER_BYTES + body.length);
  c.set(MAGIC,0); c[MAGIC.length] = flags; c.set(body,HEADER_BYTES);
  // the container bytes are identical either way — only the text they are carried in differs
  return textCodec === "dense" ? bytesToDense2(c) : bytesToB64(c);   // v2 on the wire; v1 decode kept below
}
async function unpack(text, password){
  // dispatch on the text itself rather than on a setting: the receiver has no idea what the sender chose,
  // and the two alphabets are disjoint, so the first character settles it unambiguously
  const t = text.trim();
  // the first character states the version — v1 headers sit at offsets 0..2, v2 at 3..9, by construction
  const dv = denseVersionOf(t);
  let c;
  try { c = dv === DENSE_VER_V2 ? dense2ToBytes(t) : dv === DENSE_VER_V1 ? denseToBytes(t) : b64ToBytes(t); }
  catch(e) { throw new Error(dv ? (e instanceof Error ? e.message : String(e)) : "That text isn't valid — a chunk may be missing or mistyped."); }
  for(let i=0;i<MAGIC.length;i++) if(c[i]!==MAGIC[i]) throw new Error("This doesn't look like a Carrier message.");
  const flags = c[MAGIC.length], body = c.subarray(HEADER_BYTES);
  let plain, verified = false;   // verified = the bytes were checked against an integrity value, not just parsed
  if(flags & FLAG_ENCRYPTED){
    if(!password) throw new Error("This message is locked. Enter the password.");
    // SALT_BYTES + IV_BYTES + GCM_TAG_BYTES is the floor for any valid ciphertext; a body shorter than
    // that can only be a truncated send (a missing/mangled part), never a real payload — say so plainly
    // instead of letting a short IV reach crypto.subtle.decrypt() and surface as a misleading "wrong
    // password" below.
    if(body.length < ENC_OVERHEAD) throw new Error("This message is too short to hold an image — a part is probably missing.");
    const salt = body.subarray(0,SALT_BYTES), iv = body.subarray(SALT_BYTES, SALT_BYTES + IV_BYTES), ct = body.subarray(SALT_BYTES + IV_BYTES);
    const key = await deriveKey(password, salt);
    try { plain = new Uint8Array(await crypto.subtle.decrypt({name:"AES-GCM",iv}, key, ct)); }
    catch { throw new Error("Wrong password — or the text was altered in transit."); }
    verified = true;   // GCM's authentication tag already proves the ciphertext arrived intact
  } else if(flags & FLAG_CRC32){
    // CRC_BYTES for the trailer + PLAIN_MIN_BYTES for parsePlain's own floor: below this the subarray
    // split would hand parsePlain too few bytes to read even the mime-length byte.
    if(body.length < CRC_BYTES + PLAIN_MIN_BYTES) throw new Error("This message is too short to hold an image — a part is probably missing.");
    const data = body.subarray(0, body.length - CRC_BYTES);
    const t = body.subarray(body.length - CRC_BYTES);
    let want = 0;
    for(let i=0;i<CRC_BYTES;i++) want = (want << BITS_PER_BYTE) | t[i];   // big-endian, matches the pack side
    want >>>= 0;   // one unsigned coercion; intermediate int32 sign bits are harmless for the bitwise rebuild
    if(crc32(data) !== want) throw new Error("This message is damaged — some characters were changed or lost on the way. Ask the sender to resend it.");
    plain = data; verified = true;
  } else plain = body;   // a pre-checksum sender: nothing to verify against, parse as before
  return Object.assign(parsePlain(plain), { verified });
}

/* ---------- chunking ---------- */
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
  const hdr = recoveryOn ? (dense ? RS14_META : RS_META) : 0;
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
  return out;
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
  const parityRaw = [];
  for(const p of group){
    const i = parseInt(p[RE_INDEX], DECIMAL_RADIX);
    if(i >= 1 && i <= total) map.set(i, p[RE_DATA]);
    else if(i > total) parityRaw.push(p[RE_DATA]);   // parity part — ignored entirely by pre-recovery builds
  }
  // Rebuild whatever is missing before anything downstream looks at the result, so the progress line, the
  // Reveal button and doReveal all see one consistent picture: a recovered send is simply a complete one.
  let repaired = 0;
  if(map.size < total && parityRaw.length) repaired = rsRepair(map, total, parityRaw, isDense);
  const parityHave = parityRaw.length;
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
  return { s, sid, total, have, missing, missingTrunc, repaired, parityHave, dense: isDense, denseBits, hadParity: parityHave > 0,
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

/* ---------- compression ---------- */
// the two mime types the canvas encoder produces — webp first, jpeg as the universal fallback. Named once
// so the request type, the accepted-blob check, and srcMime can't disagree.
const WEBP_MIME = "image/webp", JPEG_MIME = "image/jpeg";
let srcImage = null, srcMime = WEBP_MIME, handling = false, loadToken = 0;
// Shared by every stale-pass guard below (refresh, autoFit, the autofit click handler): a Start-over
// followed immediately by loading a DIFFERENT image bumps loadToken and reassigns srcImage, so `!srcImage`
// alone can't tell "abandoned, nothing loaded" from "abandoned, something else now loaded" — only the
// token distinguishes them. One definition means a future guard can't drift by copying just half of it.
const isStale = myToken => !srcImage || loadToken !== myToken;
function loadImage(file){
  return new Promise((res,rej)=>{
    // hand the file straight to the decoder. readAsDataURL Base64-encoded the whole photo into a JS
    // string first: for an 8 MB JPEG that's the 8 MB file, a ~10.7 MB Base64 string (~21 MB resident as
    // UTF-16), and the browser decoding that Base64 back to the same bytes — all on the main thread
    // before onload fires. An object URL costs none of it, and first paint lands sooner.
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.decoding = "async";   // don't block the main thread decoding the source before onload fires
    // keep the URL alive for as long as the image is loaded, rather than revoking here: a bfcache
    // restore re-runs nothing but may need the src again, and the callers already have clear ownership
    // points (replace, Start over) to free it at.
    img.onload = ()=>{ img._objUrl = url; res(img); };
    img.onerror = ()=>{ URL.revokeObjectURL(url); rej(new Error("Couldn't decode that image — try JPG, PNG, WebP, or GIF (AVIF requires a modern browser).")); };
    img.src = url;
  });
}
function drawScaled(img, maxDim){
  let w = img.naturalWidth, h = img.naturalHeight;
  const s = Math.min(1, maxDim / Math.max(w,h));
  w = Math.max(1,Math.round(w*s)); h = Math.max(1,Math.round(h*s));
  const cv = document.createElement("canvas");
  cv.width = w; cv.height = h;
  const ctx = cv.getContext("2d");
  ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = "high";   // better downscale — fewer aliasing artifacts at low max-size
  ctx.drawImage(img,0,0,w,h);
  cv._w = w; cv._h = h;
  return cv;
}
function encodeCanvas(cv, q){
  return new Promise((res,rej)=>{
    // a UA that can't ENCODE webp doesn't return null — per spec it substitutes image/png and returns
    // a non-null blob. Keying the fallback on null therefore mislabelled that PNG as webp and, since PNG
    // is lossless, made the quality slider and autoFit search no-ops. Accept the webp branch only when
    // the blob is actually webp; otherwise fall back to JPEG and trust the blob's real type.
    cv.toBlob(b=>{
      if(b && b.type === WEBP_MIME){ srcMime = WEBP_MIME; res(b); }
      else cv.toBlob(b2=>{
        if(b2){ srcMime = b2.type || JPEG_MIME; res(b2); }
        else rej(new Error("Couldn't encode image — canvas may be tainted or the browser blocked encoding."));
      }, JPEG_MIME, q);
    }, WEBP_MIME, q);
  });
}
// Does the source carry any non-opaque pixel? Sampled once per loaded image on a small scratch canvas:
// a full-resolution getImageData on a 12 MP photo is tens of megabytes and this only needs a yes/no.
// Downscaling averages alpha, so a lone transparent pixel in a huge image can be missed — that is the
// right way to be wrong here, since the warning it drives is advisory and a false alarm is worse than a
// miss. Blob-URL images are same-origin, so the canvas is never tainted and getImageData can't throw.
// detectAlpha downscales into an ALPHA_SAMPLE_DIM-square sample before reading pixels — small enough that
// the sample + getImageData stays well under a millisecond, even on a huge source.
const ALPHA_SAMPLE_DIM = 128;
function detectAlpha(img){
  try{
    const w = Math.max(1, Math.min(ALPHA_SAMPLE_DIM, img.naturalWidth)), h = Math.max(1, Math.min(ALPHA_SAMPLE_DIM, img.naturalHeight));
    const cv = document.createElement("canvas");
    cv.width = w; cv.height = h;
    const ctx = cv.getContext("2d");   // one read, not many — willReadFrequently would force a slower software canvas for nothing
    ctx.drawImage(img, 0, 0, w, h);
    const d = ctx.getImageData(0, 0, w, h).data;
    for(let i = 3; i < d.length; i += 4) if(d[i] < 255) return true;
    return false;
  }catch{ return false; }   // never let a probe for an advisory warning break the load
}
const QUALITY_SCALE = 100;   // quality is a 0..100 percentage (the slider picks 20..92 of it); canvas wants the 0..1 fraction
async function compressOnce(maxDim, quality){
  const cv = drawScaled(srcImage, maxDim);
  const blob = await encodeCanvas(cv, quality/QUALITY_SCALE);
  return Object.assign(new Uint8Array(await blob.arrayBuffer()), {_w: cv._w, _h: cv._h});
}
// binary-search iterations per dimension rung — used as both the loop bound and the progress total, so
// name it once rather than let the two 7s drift apart.
const AUTOFIT_Q_STEPS = 7;
// quality search bounds for the fit (0–1 WebP scale). The floor is deliberately above the slider's own
// minimum — autofit won't chase a fit by driving quality all the way down.
const AUTOFIT_Q_MIN = 0.25, AUTOFIT_Q_MAX = 0.92;
// the max-dimension rungs autofit steps down, largest first — same set the #maxdim select offers. The
// last rung is also the fallback dimension when nothing fits at any larger size.
const DIM_LADDER = [1280,1024,768,512,384,256];
// the packed-container overhead autofit must budget for, named from the container field sizes rather than
// re-spelled as literals here: HEADER_BYTES (MAGIC+flags) + MIMELEN_FIELD + an upper estimate of the mime
// string, plus the body trailer — the full salt+iv+GCM-tag when encrypting (ENC_OVERHEAD, defined with the
// container constants), or the CRC-32 when unlocked. MIME_LEN_EST is a conservative ceiling on the short
// encoder mime — the longer of the two the encoder ever emits (WEBP_MIME / JPEG_MIME, both "image/..." = 10),
// taken from the strings themselves so the estimate can't drift from the mime actually packed.
const MIME_LEN_EST = Math.max(WEBP_MIME.length, JPEG_MIME.length);
// onProgress(d, i, total), called before each candidate encode — reports which dimension rung is being
// tried and where the binary search is within it (i/total, 1-based). Deliberately NOT wired to aria-live:
// up to 42 calls in a few seconds would be exactly the overlapping-announcement noise #232 just fixed for
// the stats region. This is a sighted-progress affordance on the button's own text; aria-busy already
// tells a screen reader user the button is working, which is the right amount of information there.
async function autoFit(onProgress){
  const dims = DIM_LADDER;
  // See isStale()'s comment for why this needs the token, not just !srcImage.
  const myToken = loadToken;
  const stale = () => isStale(myToken);
  // the packed payload is bigger than the raw image blob: the container header + mime prefix, plus (with a
  // password) ENC_OVERHEAD = salt+iv+GCM tag, or the CRC-32 trailer when unlocked. Comparing the raw blob
  // to targetBytes() ignored all of it, so "Auto-fit to 1 message" could still split into 2 parts (mostly
  // with a password, on small-limit apps). Subtract the overhead from the budget so the fit accounts for
  // what actually ships. read the password INSIDE the budget, not once up front: the field isn't disabled
  // during the multi-encode fit, so a password typed/cleared mid-fit would otherwise leave the overhead
  // off by ENC_OVERHEAD - CRC_BYTES versus what refresh() actually packs, quietly missing the one-msg goal.
  const budget = () => targetBytes() - (HEADER_BYTES + MIMELEN_FIELD + MIME_LEN_EST + ($("#pass").value ? ENC_OVERHEAD : CRC_BYTES));   // pw adds salt+iv+tag, unlocked adds the CRC-32 trailer
  for(const d of dims){
    if(stale()) return null;   // Start over — or Start over followed by a new load — ran mid-fit — abandon (don't deref null, and don't measure against an image this fit was never for)
    const cv = drawScaled(srcImage, d);
    let lo = AUTOFIT_Q_MIN, hi = AUTOFIT_Q_MAX, pick = null;
    for(let i=0;i<AUTOFIT_Q_STEPS;i++){
      const q = (lo+hi)/2;
      if(onProgress) onProgress(d, i+1, AUTOFIT_Q_STEPS);
      const blob = await encodeCanvas(cv, q);
      if(stale()) return null;   // abandoned during the encode await
      // FLOOR, not round: the search parks q right at the budget edge, so rounding UP would make refresh
      // re-encode at a higher quality than we measured to fit — pushing the payload past the budget and
      // back into 2 messages. Flooring guarantees the integer quality is ≤ the fractional q that fit.
      if(blob.size <= budget()){ pick = {q:Math.floor(q*QUALITY_SCALE), d}; lo = q; }
      else hi = q;
    }
    if(pick) return pick;
  }
  return { q:Math.round(AUTOFIT_Q_MIN*QUALITY_SCALE), d:DIM_LADDER[DIM_LADDER.length-1], fallback:true };   // nothing fit at any rung — fall back to the search floor and smallest rung; flag it so a genuine floor fit isn't mistaken for this
}

/* ---------- LT fountain codes (rateless erasure recovery) ---------- */
// Reed-Solomon (above) is a FIXED-RATE block code: the sender decides k parity parts up front, and the
// receiver needs any n of the n+k. Fountain codes are RATELESS — the sender can mint an unbounded stream
// of "droplets" from k source shards, and the receiver recovers all k from ANY set of slightly more than
// k droplets, no matter which ones arrived. That is exactly the shape of a lossy paste channel where you
// can always send one more message but can't predict which drop. This is the Luby-Transform (LT) code:
// each droplet is the XOR of a pseudo-random subset of shards whose size is drawn from the robust soliton
// distribution; the decoder peels the graph (belief propagation), repeatedly solving any degree-1 droplet
// and substituting it back. Pure XOR over equal-length byte shards — no Galois field needed. All additive:
// nothing here touches the shipped RS wire format.

// mulberry32: a small, well-distributed 32-bit PRNG. The point is DETERMINISM — encoder and decoder derive
// the identical neighbour set for a droplet from its 32-bit seed alone, so a droplet need only carry its
// seed and its XORed bytes, never the list of shards that went into it.
function ltPrng(seed){
  let s = seed >>> 0;
  return function(){
    s = (s + 0x6D2B79F5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
// Robust soliton distribution over degrees 1..k (Luby 2002). rho is the ideal soliton; tau adds the spike
// near k/R that guarantees enough degree-1 droplets to start and sustain the peeling ripple. c and delta
// are the standard tuning knobs (failure bound delta, ripple constant c).
const LT_C = 0.03, LT_DELTA = 0.5;
function ltSolitonCdf(k, c = LT_C, delta = LT_DELTA){
  const rho = new Array(k + 1).fill(0);
  rho[1] = 1 / k;
  for(let d = 2; d <= k; d++) rho[d] = 1 / (d * (d - 1));
  const R = c * Math.log(k / delta) * Math.sqrt(k);
  const tau = new Array(k + 1).fill(0);
  const kR = Math.max(1, Math.round(k / R));
  for(let d = 1; d < kR; d++) tau[d] = R / (d * k);
  if(kR <= k) tau[kR] += R * Math.log(R / delta) / k;
  let Z = 0;
  for(let d = 1; d <= k; d++) Z += rho[d] + tau[d];
  const cdf = new Array(k + 1).fill(0);
  let acc = 0;
  for(let d = 1; d <= k; d++){ acc += (rho[d] + tau[d]) / Z; cdf[d] = acc; }
  cdf[k] = 1;   // guard against float drift leaving the last rung just under 1
  return cdf;
}
const ltSampleDegree = (cdf, r) => { for(let d = 1; d < cdf.length; d++) if(r <= cdf[d]) return d; return cdf.length - 1; };
// The neighbour set of a droplet: a degree sampled from the soliton CDF, then that many DISTINCT shard
// indices, all drawn from one PRNG stream seeded by the droplet's seed. Identical on both sides.
function ltNeighbours(seed, k, cdf){
  const rnd = ltPrng(seed);
  const deg = Math.min(k, ltSampleDegree(cdf, rnd()));
  const set = new Set();
  while(set.size < deg) set.add(Math.floor(rnd() * k));
  return [...set];
}
// Split bytes into k equal shards (last zero-padded). byteLen is kept so the decoder can trim the padding.
function ltShards(bytes, k){
  const shardLen = Math.max(1, Math.ceil(bytes.length / k));
  const shards = [];
  for(let i = 0; i < k; i++){
    const s = new Uint8Array(shardLen);
    s.set(bytes.subarray(i * shardLen, Math.min(bytes.length, (i + 1) * shardLen)));
    shards.push(s);
  }
  return { shards, shardLen };
}
// Mint `count` droplets, seeds firstSeed..firstSeed+count-1. Each is {seed, data:Uint8Array(shardLen)}.
function ltEncode(bytes, k, count, firstSeed = 1){
  const cdf = ltSolitonCdf(k);
  const { shards, shardLen } = ltShards(bytes, k);
  const drops = [];
  for(let i = 0; i < count; i++){
    const seed = (firstSeed + i) >>> 0;
    const data = new Uint8Array(shardLen);
    for(const idx of ltNeighbours(seed, k, cdf)) for(let j = 0; j < shardLen; j++) data[j] ^= shards[idx][j];
    drops.push({ seed, data });
  }
  return { drops, shardLen, k, byteLen: bytes.length };
}
// The belief-propagation ripple, shared by the rateless and systematic decoders. `work` is a list of
// { nb:Set(shard indices), data:Uint8Array } — each caller builds nb however it resolves a droplet's
// neighbours. Repeatedly solve any degree-1 droplet and substitute it out of the rest; returns the
// original bytes once all k shards are solved, or null if the droplets given don't span them.
function ltPeel(work, k, shardLen, byteLen){
  const sol = new Array(k).fill(null);
  let solved = 0, progress = true;
  while(progress && solved < k){
    progress = false;
    for(const w of work){
      if(w.nb.size !== 1) continue;
      const idx = [...w.nb][0];
      w.nb.clear();                 // consume this droplet
      if(sol[idx] !== null) continue;
      sol[idx] = w.data; solved++; progress = true;
      for(const w2 of work){        // substitute the newly solved shard out of every droplet that used it
        if(w2.nb.has(idx)){
          for(let j = 0; j < shardLen; j++) w2.data[j] ^= sol[idx][j];
          w2.nb.delete(idx);
        }
      }
    }
  }
  if(solved < k) return null;       // under-determined — need more droplets
  const out = new Uint8Array(k * shardLen);
  for(let i = 0; i < k; i++) out.set(sol[i], i * shardLen);
  return out.subarray(0, byteLen);
}
// Peeling decoder for the rateless droplets ltEncode mints.
function ltDecode(drops, k, shardLen, byteLen){
  const cdf = ltSolitonCdf(k);
  const work = drops.map(d => ({ nb: new Set(ltNeighbours(d.seed, k, cdf)), data: Uint8Array.from(d.data) }));
  return ltPeel(work, k, shardLen, byteLen);
}

// Systematic variant (issue #1013). The first k droplets each carry ONE source shard directly (a degree-1
// droplet with seed = its shard index), so a clean or low-loss channel often hands the receiver the shards
// outright — no peeling needed. Random droplets follow, with seeds past the systematic range, and repair
// whatever was lost exactly as the rateless code does. Best of both: trivial on a good pipe, still rateless
// on a bad one.
function ltEncodeSystematic(bytes, k, count, firstSeed = k + 1){
  const cdf = ltSolitonCdf(k);
  const { shards, shardLen } = ltShards(bytes, k);
  const drops = [];
  for(let i = 0; i < k && drops.length < count; i++) drops.push({ seed: i, systematic: true, data: Uint8Array.from(shards[i]) });
  for(let i = 0; drops.length < count; i++){
    const seed = (firstSeed + i) >>> 0;
    const data = new Uint8Array(shardLen);
    for(const idx of ltNeighbours(seed, k, cdf)) for(let j = 0; j < shardLen; j++) data[j] ^= shards[idx][j];
    drops.push({ seed, systematic: false, data });
  }
  return { drops, shardLen, k, byteLen: bytes.length };
}
// Decode a mix of systematic (degree-1, neighbour = its own seed) and rateless droplets.
function ltDecodeSystematic(drops, k, shardLen, byteLen){
  const cdf = ltSolitonCdf(k);
  const work = drops.map(d => ({
    nb: new Set(d.systematic ? [d.seed] : ltNeighbours(d.seed, k, cdf)),
    data: Uint8Array.from(d.data)
  }));
  return ltPeel(work, k, shardLen, byteLen);
}

/* ---------- information-theoretic send planner ---------- */
// Three views of one send, each grounded in a law rather than a guess:
//   content  — Shannon entropy: how many bits the payload actually carries, and how close it already is to
//              the incompressible floor (a WebP/JPEG is near 8 bits/byte — that's WHY a generic packer
//              can't shrink it, and why Carrier resizes/re-encodes instead);
//   channel  — the mean loss rate, read straight off the Beta posterior the redundancy planner already
//              maintains per transport (no new state, no new assumption);
//   coding   — with the rateless fountain code above, delivery is "any n of the droplets you mint arrive",
//              so the right question is the smallest number to MINT so at least n land at the target
//              reliability — solved with the very same Beta-Binomial tail the RS planner uses.
// All pure and additive; it reports numbers, it doesn't change the wire.

// Shannon entropy of the bytes in bits/byte (0..8), from the byte histogram: H = -Σ p·log2 p.
function shannonEntropy(bytes){
  if(!bytes.length) return 0;
  const freq = new Uint32Array(256);
  for(let i = 0; i < bytes.length; i++) freq[bytes[i]]++;
  let h = 0;
  for(let s = 0; s < 256; s++){ if(!freq[s]) continue; const p = freq[s] / bytes.length; h -= p * Math.log2(p); }
  return h;
}
// Content view: total information content and how much headroom (if any) a perfect compressor would have
// left. headroomPct near 0 means "already incompressible — stop packing, shrink the image instead".
function payloadInfo(bytes){
  const h = shannonEntropy(bytes);
  const infoBits = h * bytes.length;
  return {
    bytes: bytes.length,
    entropyBitsPerByte: h,
    infoBits,
    floorBytes: Math.ceil(infoBits / 8),                 // an ideal compressor's lower bound
    headroomPct: bytes.length ? Math.max(0, (1 - h / 8) * PERCENT_SCALE) : 0
  };
}
// Channel view: mean loss rate of this transport, as the Beta posterior's expectation a/(a+b).
const meanLoss = post => { const { a, b } = post; return a / (a + b); };
// Coding view (fountain-aware): a real LT decode needs ~LT_OVERHEAD·n droplets even with zero loss, so the
// receiver must COLLECT that many; to make that many ARRIVE through a lossy pipe at the target reliability,
// find the smallest mint count m with P(at least `need` of m arrive) = P(at most m-need lost) >= target.
const LT_PLAN_OVERHEAD = 1.35;
function fountainDropletsNeeded(n, post, target = 0.99, maxExtra = 100000){
  const need = Math.ceil(n * LT_PLAN_OVERHEAD);
  const { a, b } = post;
  for(let m = need; m <= need + maxExtra; m++){
    if(betaBinomTail(m, m - need, a, b) >= target) return { mint: m, decodeNeeds: need, target, met: true };
  }
  return { mint: need + maxExtra, decodeNeeds: need, target, met: false };
}
// One plan object joining all three views, ready for the UI to render.
function planTransmission(bytes, bytesPerChunk, post, target = 0.99){
  const n = Math.max(1, Math.ceil(bytes.length / bytesPerChunk));
  const loss = meanLoss(post);
  const fountain = fountainDropletsNeeded(n, post, target);
  return {
    info: payloadInfo(bytes),
    dataParts: n,
    meanLossPct: loss * PERCENT_SCALE,
    expectedDelivered: n * (1 - loss),
    fountain,
    overheadPct: (fountain.mint / n - 1) * PERCENT_SCALE
  };
}

/* ---------- zero-width steganography (experimental) ---------- */
// Carrier text announces itself (PXT/… chunks). This hides a payload INVISIBLY inside ordinary prose: each
// byte becomes four zero-width characters (2 bits each) drawn from a 4-symbol alphabet the eye can't see,
// spliced into visible cover text. The cover reads as a normal sentence; the data rides along unseen.
// EXPERIMENTAL on purpose — many chats normalize or strip zero-width characters, so this is best-effort,
// never a delivery guarantee. Pure string <-> bytes; additive; nothing here touches the wire format.
const ZW_ALPHABET = ["​", "‌", "‍", "⁠"];   // ZWSP, ZWNJ, ZWJ, WORD-JOINER
const ZW_INDEX = new Map(ZW_ALPHABET.map((c, i) => [c, i]));
const ZW_BITS = 2, ZW_PER_BYTE = 8 / ZW_BITS;                  // 4 zero-width chars per byte
// bytes -> a pure zero-width string (two bits per symbol, most-significant pair first).
function zwEncode(bytes){
  let out = "";
  for(let i = 0; i < bytes.length; i++){
    const b = bytes[i];
    for(let shift = 8 - ZW_BITS; shift >= 0; shift -= ZW_BITS) out += ZW_ALPHABET[(b >> shift) & 0b11];
  }
  return out;
}
// a string -> bytes, reading only the zero-width symbols and ignoring every visible character.
function zwDecode(str){
  const syms = [];
  for(const ch of str){ const v = ZW_INDEX.get(ch); if(v !== undefined) syms.push(v); }
  const n = Math.floor(syms.length / ZW_PER_BYTE);
  const out = new Uint8Array(n);
  for(let i = 0; i < n; i++){
    let b = 0;
    for(let j = 0; j < ZW_PER_BYTE; j++) b = (b << ZW_BITS) | syms[i * ZW_PER_BYTE + j];
    out[i] = b;
  }
  return out;
}
// Splice the hidden stream into cover text, after the first visible character so it survives a leading
// trim; the cover reads unchanged. Empty cover is allowed (the result is then pure zero-width).
function zwHide(cover, bytes){
  const hidden = zwEncode(bytes);
  if(!cover.length) return hidden;
  const first = [...cover][0];
  return first + hidden + cover.slice(first.length);
}
// Recover the hidden bytes from text that zwHide produced (or any text carrying the symbols).
const zwReveal = text => zwDecode(text);
// Strip the zero-width symbols back out to recover the visible cover text alone.
function zwStrip(text){
  let out = "";
  for(const ch of text) if(!ZW_INDEX.has(ch)) out += ch;
  return out;
}

/* ---------- progressive preview container ---------- */
// Ordinary image formats are decode-all-or-nothing over a chat: until the LAST chunk lands you have nothing
// to look at. Progressive transmission flips that — send a tiny low-resolution thumbnail FIRST, inline
// ahead of the full image, so the moment chunk 1 arrives the receiver can show a blurry preview and sharpen
// it to the real image once the rest lands. This is the container that makes the preview self-describing:
//   [ PV_MAGIC(2) | previewLen(3, big-endian) | preview bytes | full-resolution bytes ]
// The 3-byte length addresses previews up to 16 MiB (they're a few KB), and crucially it lets the receiver
// decide, from a byte PREFIX alone, whether enough has arrived to render the preview yet — without the rest.
// Pure byte surgery; additive; the thumbnail itself is produced on the canvas by the send UI.
const PV_MAGIC = [0x50, 0x56];            // "PV"
const PV_LEN_BYTES = 3;                    // big-endian preview length, up to 2^24-1 bytes
const PV_HEADER = PV_MAGIC.length + PV_LEN_BYTES;
const PV_MAX_PREVIEW = (1 << (8 * PV_LEN_BYTES)) - 1;

function isProgressive(bytes){
  return bytes.length >= PV_HEADER && bytes[0] === PV_MAGIC[0] && bytes[1] === PV_MAGIC[1];
}
function pvReadLen(bytes){
  let n = 0;
  for(let i = 0; i < PV_LEN_BYTES; i++) n = (n << 8) | bytes[PV_MAGIC.length + i];
  return n >>> 0;
}
// Wrap a preview + full image into one progressive buffer.
function packProgressive(preview, full){
  if(preview.length > PV_MAX_PREVIEW) throw new Error("preview too large for the progressive container");
  const out = new Uint8Array(PV_HEADER + preview.length + full.length);
  out[0] = PV_MAGIC[0]; out[1] = PV_MAGIC[1];
  for(let i = 0; i < PV_LEN_BYTES; i++) out[PV_MAGIC.length + i] = (preview.length >>> (8 * (PV_LEN_BYTES - 1 - i))) & 0xff;
  out.set(preview, PV_HEADER);
  out.set(full, PV_HEADER + preview.length);
  return out;
}
// Split a complete progressive buffer back into { preview, full }. Throws on a malformed/short header.
function unpackProgressive(bytes){
  if(!isProgressive(bytes)) throw new Error("not a progressive container");
  const len = pvReadLen(bytes);
  if(PV_HEADER + len > bytes.length) throw new Error("progressive preview length runs past the buffer");
  return { preview: bytes.subarray(PV_HEADER, PV_HEADER + len), full: bytes.subarray(PV_HEADER + len) };
}
// The progressive payoff: given only a PREFIX of the bytes (the early chunks), return the preview as soon
// as all of it has arrived, else null — so the receive side can paint the thumbnail before the full image's
// final chunk lands. Returns null (not an error) while the prefix is still too short to hold the whole preview.
function progressivePreviewFrom(prefix){
  if(prefix.length < PV_HEADER || !isProgressive(prefix)) return null;
  const len = pvReadLen(prefix);
  if(len > PV_MAX_PREVIEW) return null;
  return prefix.length >= PV_HEADER + len ? prefix.subarray(PV_HEADER, PV_HEADER + len) : null;
}

/* ---------- Shamir secret sharing over GF(256) ---------- */
// Encryption answers "who holds the password?". This answers a different question: split the payload into
// n shares so that ANY k of them rebuild it exactly and any k-1 reveal NOTHING — information-theoretically,
// not merely "computationally hard". Hand three friends a share each, keep none yourself, and any two can
// recover the image while any one learns zero. The maths is Shamir's 1979 scheme: treat each secret byte as
// the constant term of a random degree-(k-1) polynomial over the finite field GF(2^8), hand out its value
// at x=1..n, and recover the constant by Lagrange interpolation back to x=0. Pure field arithmetic, additive.

// GF(2^8) with the AES reduction polynomial 0x11b, generator 3. exp/log tables make multiply/divide O(1).
const GF256_EXP = new Uint8Array(512), GF256_LOG = new Uint8Array(256);
(function(){
  const xtime = v => ((v << 1) ^ ((v & 0x80) ? 0x1b : 0)) & 0xff;
  let x = 1;
  for(let i = 0; i < 255; i++){ GF256_EXP[i] = x; GF256_LOG[x] = i; x ^= xtime(x); }   // x *= 3
  for(let i = 255; i < 512; i++) GF256_EXP[i] = GF256_EXP[i - 255];                     // wrap, so a+b never overflows
})();
const gf256Mul = (a, b) => (a && b) ? GF256_EXP[GF256_LOG[a] + GF256_LOG[b]] : 0;
function gf256Div(a, b){ if(!b) throw new Error("GF(256) divide by zero"); return a ? GF256_EXP[(GF256_LOG[a] - GF256_LOG[b] + 255) % 255] : 0; }
// Evaluate a polynomial (coeffs[0] = constant term) at x, by Horner's method over GF(256).
function gf256EvalPoly(coeffs, x){ let y = 0; for(let i = coeffs.length - 1; i >= 0; i--) y = gf256Mul(y, x) ^ coeffs[i]; return y; }

const shamirByteRng = () => {
  const a = new Uint8Array(1);
  if(globalThis.crypto && crypto.getRandomValues) crypto.getRandomValues(a); else a[0] = Math.floor(Math.random() * 256);
  return a[0];
};
// Split `secret` into n shares, any k of which reconstruct it. Each share is { x, data } with a distinct
// non-zero x in 1..n. rng() yields a random byte (injectable so a test is deterministic).
function shamirSplit(secret, n, k, rng = shamirByteRng){
  if(!(k >= 1 && k <= n && n <= 255)) throw new Error("need 1 <= k <= n <= 255");
  const shares = [];
  for(let x = 1; x <= n; x++) shares.push({ x, data: new Uint8Array(secret.length) });
  const coeffs = new Uint8Array(k);
  for(let b = 0; b < secret.length; b++){
    coeffs[0] = secret[b];
    for(let i = 1; i < k; i++) coeffs[i] = rng() & 0xff;     // fresh random polynomial per byte
    for(const s of shares) s.data[b] = gf256EvalPoly(coeffs, s.x);
  }
  return shares;
}
// Recover the secret from >= k shares, by Lagrange interpolation at x=0: secret = Σ_i y_i · Π_{j≠i} x_j/(x_i⊕x_j).
// (In GF(2^n), subtraction is XOR and negation is identity, so 0 - x_j == x_j and x_i - x_j == x_i ⊕ x_j.)
function shamirCombine(shares){
  if(!shares.length) throw new Error("no shares");
  const xs = shares.map(s => s.x);
  if(new Set(xs).size !== xs.length) throw new Error("shares must have distinct x");
  const len = shares[0].data.length;
  const out = new Uint8Array(len);
  for(let b = 0; b < len; b++){
    let secret = 0;
    for(let i = 0; i < shares.length; i++){
      let num = 1, den = 1;
      for(let j = 0; j < shares.length; j++){ if(i === j) continue; num = gf256Mul(num, xs[j]); den = gf256Mul(den, xs[i] ^ xs[j]); }
      secret ^= gf256Mul(shares[i].data[b], gf256Div(num, den));
    }
    out[b] = secret;
  }
  return out;
}

/* ---------- binary Golay [23,12,7] perfect code ---------- */
// Carrier's CRC-32 DETECTS a mangled part; it can't fix one. Reed-Solomon and the fountain code repair
// whole MISSING parts (erasures) but not a part that arrived with a few characters flipped. This is the
// third kind of protection — forward error CORRECTION of bit errors inside a word — via the binary Golay
// code, one of the only "perfect" codes that exist: its [23,12] codewords pack 2^12 messages so that the
// 2^11 syndromes map one-to-one onto exactly the error patterns of weight <= 3, leaving no slack at all.
// Every received 23-bit word is therefore within distance 3 of exactly one codeword, so any <= 3 flipped
// bits are corrected with certainty. Pure bit arithmetic, additive.
const GOLAY_GEN = 0xC75;                 // generator poly x^11+x^10+x^6+x^5+x^4+x^2+1 (deg 11, 12 bits)
const GOLAY_N = 23, GOLAY_R = 11, GOLAY_MSG_MASK = 0xFFF, GOLAY_SYN_MASK = (1 << GOLAY_R) - 1;
const golayWeight = x => { let c = 0; x >>>= 0; while(x){ c += x & 1; x >>>= 1; } return c; };
// remainder of a 23-bit word modulo the generator polynomial, over GF(2) — the 11-bit syndrome.
function golaySyndrome(word){
  let r = word & 0x7FFFFF;
  for(let i = GOLAY_N - 1; i >= GOLAY_R; i--) if(r & (1 << i)) r ^= GOLAY_GEN << (i - GOLAY_R);
  return r & GOLAY_SYN_MASK;
}
// systematic encode: a 12-bit message becomes [ message(12) | parity(11) ], a valid codeword (syndrome 0).
function golayEncode(msg){
  const data = (msg & GOLAY_MSG_MASK) << GOLAY_R;
  return data | golaySyndrome(data);
}
// Complete coset-leader table: every one of the 2^11 syndromes maps to its unique weight-<=3 error pattern.
// Because the code is perfect, enumerating all patterns of weight 0..3 fills the table exactly once each.
const GOLAY_COSET = (function(){
  const tbl = new Int32Array(1 << GOLAY_R).fill(-1);
  const add = e => { const s = golaySyndrome(e); if(tbl[s] === -1) tbl[s] = e; };
  add(0);
  for(let a = 0; a < GOLAY_N; a++){
    add(1 << a);
    for(let b = a + 1; b < GOLAY_N; b++){
      add((1 << a) | (1 << b));
      for(let c = b + 1; c < GOLAY_N; c++) add((1 << a) | (1 << b) | (1 << c));
    }
  }
  return tbl;
})();
// Decode a (possibly corrupted) 23-bit word: correct up to 3 bit errors and return the message + how many
// bits were fixed. Always succeeds for <= 3 errors (perfect code); more than 3 may alias to a wrong word.
function golayDecode(word){
  const corrected = (word & 0x7FFFFF) ^ GOLAY_COSET[golaySyndrome(word)];
  return { codeword: corrected, msg: (corrected >>> GOLAY_R) & GOLAY_MSG_MASK, errors: golayWeight((word & 0x7FFFFF) ^ corrected) };
}
// Extended Golay [24,12,8] (issue #1017). The perfect [23,12] code has covering radius 3, so a weight-4
// error aliases to a wrong codeword and is silently miscorrected. Appending one overall-parity bit raises
// the minimum distance to 8: still corrects <= 3 errors, but now DETECTS a weight-4 pattern instead of
// miscorrecting it. Layout is [ 23-bit Golay codeword | overall even-parity bit (LSB) ].
function golayEncodeExt(msg){
  const cw = golayEncode(msg);
  return (cw << 1) | (golayWeight(cw) & 1);        // even overall parity in bit 0
}
// Decode 24 bits. The received overall parity equals the TOTAL error weight mod 2, which disambiguates
// whether the 23-bit decoder's claimed error count is the whole story: if their parities disagree, one
// extra bit (the parity bit) was flipped. total <= 3 is corrected; total == 4 is flagged uncorrectable.
function golayDecodeExt(word){
  const r23 = (word >>> 1) & 0x7FFFFF;
  const totalParity = golayWeight(word & 0xFFFFFF) & 1;   // parity over all 24 received bits
  const dec = golayDecode(r23);
  const total = dec.errors + (((dec.errors & 1) !== totalParity) ? 1 : 0);
  return { msg: dec.msg, errors: total, detected: total > 3 };
}

/* ---------- perceptual hash (DCT pHash) ---------- */
// The CRC and GCM tag verify the BYTES are exact. This verifies the PICTURE is the right one — a 64-bit
// perceptual fingerprint that is nearly invariant to the things lossy re-encoding changes (overall
// brightness, uniform contrast, small quality shifts) but moves sharply when the actual image content
// differs. It is the classic DCT pHash: take a 32x32 grayscale, run a 2-D discrete cosine transform, keep
// the top-left 8x8 low-frequency block, threshold each coefficient against the block's median (excluding
// the DC term, which is just brightness), and pack the 64 above/below bits. Similarity is then the Hamming
// distance between two fingerprints. Pure numeric transform over a matrix, additive — the grayscale matrix
// is produced from the canvas by the UI; everything here is DOM-free and exact.
const PHASH_DIM = 32, PHASH_LOW = 8;
// 1-D DCT-II of a numeric vector.
function dct1d(vec){
  const N = vec.length, out = new Float64Array(N);
  for(let k = 0; k < N; k++){
    let s = 0;
    for(let n = 0; n < N; n++) s += vec[n] * Math.cos(Math.PI / N * (n + 0.5) * k);
    out[k] = s;
  }
  return out;
}
// Separable 2-D DCT-II: transform every row, then every column.
function dct2d(matrix){
  const N = matrix.length;
  const rows = matrix.map(r => dct1d(Array.from(r)));
  const out = Array.from({ length: N }, () => new Float64Array(N));
  const col = new Float64Array(N);
  for(let c = 0; c < N; c++){
    for(let r = 0; r < N; r++) col[r] = rows[r][c];
    const dc = dct1d(col);
    for(let r = 0; r < N; r++) out[r][c] = dc[r];
  }
  return out;
}
// 64-bit perceptual hash of a PHASH_DIM x PHASH_DIM numeric (grayscale) matrix, as a Uint8Array(8).
function phash(matrix){
  const D = dct2d(matrix);
  const vals = [];
  for(let y = 0; y < PHASH_LOW; y++) for(let x = 0; x < PHASH_LOW; x++) vals.push(D[y][x]);
  const sorted = vals.slice(1).sort((a, b) => a - b);          // drop the DC term before taking the median
  const med = sorted[sorted.length >> 1];
  const out = new Uint8Array(8);
  for(let i = 1; i < 64; i++) if(vals[i] > med) out[i >> 3] |= 1 << (7 - (i & 7));   // bit 0 (DC) stays 0 by convention
  return out;
}
// Perceptual distance: number of differing bits (0 = identical fingerprint, 64 = maximally different).
const phashHamming = (a, b) => { let d = 0; for(let i = 0; i < a.length; i++){ let x = a[i] ^ b[i]; while(x){ d += x & 1; x >>= 1; } } return d; };

// Presentation helpers for the receive-side fingerprint badge (kept pure so they're testable; the DOM
// glue that feeds them a canvas lives in the receive UI). A fingerprint prints as 16 hex characters.
const phashHex = bytes => Array.from(bytes, b => b.toString(HEX_RADIX).padStart(HEX_PER_BYTE, "0")).join("");
const phashGroupHex = hex => hex.replace(/(.{4})/g, "$1 ").trim();          // "a3f2 9c01 b7d4 5e88"
// Parse a user-entered fingerprint (any spacing/case, hex only) back to 8 bytes, or null if it isn't 16 nibbles.
function phashParseHex(s){
  const h = (String(s).match(/[0-9a-fA-F]/g) || []).join("").toLowerCase();
  if(h.length !== 16) return null;
  const b = new Uint8Array(8);
  for(let i = 0; i < 8; i++) b[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16);
  return b;
}
// Turn a 0..64 perceptual distance into the badge verdict. IMPORTANT: a perceptual hash is a SIMILARITY
// hint, not a cryptographic integrity check — it is not collision-resistant, so even a 0 distance is not
// proof the image is untampered (two different pictures can share a fingerprint). So nothing here is shown
// as "verified": an identical fingerprint is reported neutrally, and ANY nonzero distance is a caution, not
// a success. For tamper-proof verification, an encrypted send is authenticated (GCM); otherwise compare a
// value you trust out of band.
const PHASH_SAME_MAX = 0, PHASH_CLOSE_MAX = 10;
function phashVerdict(dist){
  if(dist <= PHASH_SAME_MAX) return { kind: "identical", text: "identical perceptual fingerprint — a similarity hint, not cryptographic proof" };
  if(dist <= PHASH_CLOSE_MAX) return { kind: "similar", text: `similar but NOT identical (${dist}/64 bits differ) — a perceptual hint, not a tamper check` };
  return { kind: "different", text: `different picture (${dist}/64 bits differ)` };
}

/* ---------- Hilbert space-filling curve ---------- */
// A Hilbert curve threads every cell of a 2^order x 2^order grid in an order where steps ADJACENT along
// the curve are ADJACENT in the plane — a linearization of 2D space that preserves locality far better than
// row-major scanning. That's the useful property for walking an image in a cluster-preserving order (ahead
// of compression, or to order a progressive thumbnail so early bytes cover the whole frame coarsely rather
// than just the top rows). Canonical bit-twiddling algorithm; a pure bijection, additive.
function hilbertRot(n, p, rx, ry){
  if(ry === 0){
    if(rx === 1){ p.x = n - 1 - p.x; p.y = n - 1 - p.y; }
    const t = p.x; p.x = p.y; p.y = t;   // reflect the quadrant
  }
}
// (x,y) -> distance d along the curve.
function hilbertXY2D(order, x, y){
  const n = 1 << order;
  const p = { x, y };
  let d = 0;
  for(let s = n >> 1; s > 0; s >>= 1){
    const rx = (p.x & s) > 0 ? 1 : 0;
    const ry = (p.y & s) > 0 ? 1 : 0;
    d += s * s * ((3 * rx) ^ ry);
    hilbertRot(n, p, rx, ry);
  }
  return d;
}
// distance d -> (x,y).
function hilbertD2XY(order, d){
  const n = 1 << order;
  const p = { x: 0, y: 0 };
  let t = d;
  for(let s = 1; s < n; s <<= 1){
    const rx = 1 & (t >> 1);
    const ry = 1 & (t ^ rx);
    hilbertRot(s, p, rx, ry);
    p.x += s * rx;
    p.y += s * ry;
    t >>= 2;
  }
  return { x: p.x, y: p.y };
}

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
  [loadToken, maxDim, quality, password, textCodec].join("|");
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
  const q = +$("#quality").value, d = +$("#maxdim").value;
  // The compression cache sits ABOVE compressOnce for the same reason the pack cache exists below it:
  // refresh() fires on password keystrokes, chat-app changes, Compact and Recovery toggles — none of
  // which move a pixel — and each was re-running the full canvas resize + WebP encode anyway. On a large
  // photo that is the single most expensive step in the pass, spent producing a byte-identical result.
  // Keyed on exactly what compressOnce consumes: the source image (loadToken) and the two encode settings.
  const imgKeyNow = `${loadToken}|${d}|${q}`;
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
    const blob = new Blob([img], {type:srcMime});
    thumbUrl = URL.createObjectURL(blob);
    lastPreviewBytes = img; lastPreviewMime = srcMime;   // keep the bytes so a zoom can mint its own URL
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
  $("#sizeOut").innerHTML = `${noTranslate(fmtKB(img.length))} <small>${outFmt ? `${noTranslate(outFmt)} · ` : ""}${noTranslate(`${img._w}×${img._h}`)}${pctOrig}</small>`;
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
    const { mime, img, verified } = await unpack(r.s, pwValue("rpass"));   // raw value (no trim) — must match the sender's exactly, whitespace included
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

/* ---------- theme (light / dark) ---------- */
// Decide which theme to show: an explicit stored choice ("light"/"dark") wins; with no stored choice,
// follow the OS, defaulting to dark — Carrier shipped dark-only, so dark is the safe fallback when the OS
// states no preference. The early <head> script mirrors this rule to beat the first paint; here it is the
// one testable source of it (test/theme.mjs).
const resolveTheme = (stored, osPrefersLight) => (stored === "light" || stored === "dark") ? stored : (osPrefersLight ? "light" : "dark");
const themeToggle = $("#themeToggle");
const themeColorMeta = document.querySelector('meta[name="theme-color"]');
const colorSchemeMeta = document.querySelector('meta[name="color-scheme"]');
function applyTheme(theme){
  const t = theme === "light" ? "light" : "dark";
  const root = document.documentElement;
  root.setAttribute("data-theme", t);
  root.style.colorScheme = t;
  // keep the browser-chrome hints on the active surface colour — read --bg back so the metas can't drift
  // from the token value if it's ever retuned
  const bg = getComputedStyle(root).getPropertyValue("--bg").trim();
  if(themeColorMeta && bg) themeColorMeta.setAttribute("content", bg);
  if(colorSchemeMeta) colorSchemeMeta.setAttribute("content", t);
  // the control offers the OTHER theme: the icon shows that destination, the label names the action
  const next = t === "light" ? "dark" : "light";
  themeToggle.setAttribute("aria-label", `Switch to ${next} theme`);
  themeToggle.title = `Switch to ${next} theme`;
  themeToggle.querySelector(".theme-ico").textContent = next === "light" ? "☀︎" : "☾︎";
}
// sync the button + metas to whatever the head script already stamped (a stored choice is authoritative)
applyTheme(resolveTheme(lsGet(LS_THEME), window.matchMedia && matchMedia("(prefers-color-scheme: light)").matches));
themeToggle.addEventListener("click", ()=>{
  const now = document.documentElement.getAttribute("data-theme") === "light" ? "light" : "dark";
  const next = now === "light" ? "dark" : "light";
  lsSet(LS_THEME, next);   // an explicit click is a durable choice that then overrides the OS preference
  applyTheme(next);
});
// follow live OS theme changes; resolveTheme keeps an explicit stored choice in charge
if(window.matchMedia){
  const osLight = matchMedia("(prefers-color-scheme: light)");
  // same rule as first paint: an unrecognised stored value is no choice at all, so it mustn't block this
  const onOsTheme = e => applyTheme(resolveTheme(lsGet(LS_THEME), e.matches));
  // Safari < 14 only has the legacy addListener; calling a missing addEventListener would throw and abort
  // everything after this point (tab restore, footer year/version)
  if(osLight.addEventListener) osLight.addEventListener("change", onOsTheme);
  else if(osLight.addListener) osLight.addListener(onOsTheme);
}

// keep every open Carrier tab on the same theme: a toggle in one tab writes LS_THEME, which fires a
// "storage" event in the others (never in the writer itself) — re-resolve from the new value there
// (e.key is null when another tab ran localStorage.clear() — the stored choice is gone, so re-resolve too)
window.addEventListener("storage", e=>{
  if(e.key === LS_THEME || e.key === null) applyTheme(resolveTheme(lsGet(LS_THEME), window.matchMedia && matchMedia("(prefers-color-scheme: light)").matches));
});

/* restore the last-used mode (synthetic click → isTrusted false, so it won't steal focus or scroll) */
if(lsGet(LS_MODE) === "recv") $("#tab-recv").click();

/* footer copyright year: COPYRIGHT_SINCE is the static floor; bump it if the clock is later, never
   below (a wrong-in-the-past clock shouldn't roll the notice back). Set here instead of via document.write
   — that API blocks the parser and is a no-op or throws in some contexts. */
$("#year").textContent = Math.max(COPYRIGHT_SINCE, new Date().getFullYear());
const verEl = $("#appVersion");
verEl.textContent = `v${APP_VERSION}`;
verEl.setAttribute("aria-label", `Wire format version v${APP_VERSION}`);

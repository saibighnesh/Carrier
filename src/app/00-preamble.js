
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
      LS_THEME = "carrier_theme", LS_SHRINK = "carrier_shrink", LS_QMODE = "carrier_qmode",
      LS_ADV = "carrier_adv";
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
let cpxlOn = true;                // Shrink: try our lossless CPXL codec and keep it when it beats WebP; off = WebP only (max compatibility)
// Quality mode. "fit" (default) is the existing behaviour: downscale to the chosen max dimension and encode
// lossy to keep the message count low. "original" keeps the image at its native resolution (capped only at
// ORIG_MAX_DIM, a sanity bound well above a phone screenshot's long edge) and asks for maximum fidelity — the
// normal best-of then yields BIT-EXACT output on flat/low-colour content that fits CPXL's own CPXL_MAX_DIM
// bound (CPXL wins and is lossless), and VISUALLY-lossless output otherwise (WebP at ORIG_QUALITY, which has
// no such dimension limit — a large photo, or a flat image past CPXL's bound, lands here). The flatness probe
// that already gates CPXL doubles as the "is lossless affordable here?" decision, so no extra budget logic is
// needed. Trade-off: at full resolution a photo can be many messages — surfaced honestly in the size readout.
let qualityMode = "fit";
const ORIG_QUALITY = 92;          // WebP quality (of 100) used in "original" mode — visually lossless on photos
const ORIG_MAX_DIM = 4096;        // native-resolution sanity cap in "original" mode (CPXL still limited to its own CPXL_MAX_DIM)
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


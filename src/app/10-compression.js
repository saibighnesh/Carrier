/* ---------- compression ---------- */
// the two mime types the canvas encoder produces — webp first, jpeg as the universal fallback. Named once
// so the request type, the accepted-blob check, and srcMime can't disagree.
const WEBP_MIME = "image/webp", JPEG_MIME = "image/jpeg";
// our own lossless codec's payload mime (10 bytes, same length as WEBP_MIME so the autofit budget's
// MIME_LEN_EST still holds). Carrier-internal, never a browser-native type: the send pipeline may pick it
// when CPXL beats WebP on a low-colour image, and the receiver decodes it back to a PNG before display, so
// it deliberately is NOT in ALLOWED_IMG (that guard only ever sees the decoded PNG).
const CPXL_MIME = "image/cpxl";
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
  const blob = await encodeCanvas(cv, quality/QUALITY_SCALE);   // sets srcMime to the WebP/JPEG it produced
  const webp = Object.assign(new Uint8Array(await blob.arrayBuffer()), {_w: cv._w, _h: cv._h});
  // Best-of-both: on a screenshot / UI / diagram / line art — low-colour OR merely flat-and-repetitive — our
  // own lossless CPXL often beats WebP outright, and being lossless is also higher quality. cpxlWorthTrying is
  // a cheap O(1)-ish probe: palette images always qualify, and past the 256-colour cutoff a flatness sample
  // admits text/UI with thousands of anti-aliased colours while rejecting photographs, so a photo pays one
  // cheap pass and never routes through the expensive truecolor encode. When CPXL comes out smaller it becomes
  // the wire payload and srcMime flips to CPXL_MIME; the receiver decodes it back to a PNG before display.
  // getImageData can throw on a tainted canvas — fall back to WebP silently if so.
  try {
    const rgba = cv.getContext("2d").getImageData(0, 0, cv._w, cv._h).data;
    if(cpxlOn && cpxlWorthTrying(rgba, cv._w, cv._h)){
      const cpxl = cpxlEncode(rgba, cv._w, cv._h);
      if(cpxl.length < webp.length){ srcMime = CPXL_MIME; return Object.assign(cpxl, {_w: cv._w, _h: cv._h}); }
    }
  } catch {}
  return webp;
}
// Decode a CPXL wire payload back to a browser-renderable PNG (bytes + mime). Used by both the send-side
// preview and the receive-side reveal so our internal codec is turned into a native image at exactly one
// place on each path. Browser-only (needs a canvas); never reached by the Node test harness.
async function cpxlToDisplay(bytes){
  const { rgba, width, height } = cpxlDecode(bytes);
  const cv = document.createElement("canvas"); cv.width = width; cv.height = height;
  cv.getContext("2d").putImageData(new ImageData(rgba, width, height), 0, 0);
  const png = await new Promise(r => cv.toBlob(r, "image/png"));
  return { bytes: new Uint8Array(await png.arrayBuffer()), mime: "image/png" };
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


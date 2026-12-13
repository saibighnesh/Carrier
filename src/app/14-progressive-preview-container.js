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


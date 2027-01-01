/* ---------- CarrierPix Vault (CPV) — archive container for a photo store ---------- */
// The first layer of a photo-vault feature: a self-describing binary container that stores ONE image as small
// as possible and restores it to the exact original. It is deliberately storage-agnostic — it turns an image
// into a blob of bytes and back, nothing more — so the same format works whether the blob later lives in
// IndexedDB, a downloaded file, or somewhere remote. No UI, no persistence, no network here.
//
// Layout:
//   "CPV1" (4)  magic
//   flags  (1)  bit0 = a CRC-32 trailer is present (always set today)
//   codec  (1)  which image codec the payload uses: CPV_CODEC_CPXL (lossless). A value is reserved for a
//               future visually-lossless path (WebP) so photos can be stored smaller without a format break.
//   payload(n)  the codec's own stream (CPXL carries its own dimensions, mode and data)
//   CRC-32 (4)  big-endian, over every byte before it — detects a corrupted archive on restore
//
// Today the only codec is CPXL, so a vault archive is strictly LOSSLESS: cpvDecode returns the original pixels
// bit-for-bit. CPXL wins hugely on screenshots/diagrams and matches PNG-class size on photographs (lossless is
// information-bound — no codec shrinks a photo much while staying bit-exact). The reserved codec slot is where
// the auto "exact when small, else visually-lossless" behaviour will plug in once the vault can call WebP.
const CPV_MAGIC = [0x43, 0x50, 0x56, 0x31];   // "CPV1"
const CPV_FLAG_CRC = 1;                        // bit0: CRC-32 trailer present
const CPV_CODEC_CPXL = 0;                      // lossless
const CPV_CODEC_WEBP = 1;                       // reserved: a future visually-lossless (WebP) payload, not yet emitted
const CPV_HEADER_LEN = 6;                      // magic(4) + flags(1) + codec(1)
const CPV_CRC_LEN = 4;
const CPV_CODEC_NAMES = { [CPV_CODEC_CPXL]: "CPXL", [CPV_CODEC_WEBP]: "WebP" };   // readable labels for a listing / debug view

function cpvU32BE(arr, v) { arr.push((v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff); }

// Shared header read for every CPV entry point: checks minimum length, magic and the flags byte (rejecting bits
// we don't define), then returns the parsed flags/codec. Keeps cpvDecode, cpvInfo and cpvVerify in lockstep so a
// future format tweak can't validate one path and miss another. It does NOT check the CRC trailer — that needs
// the whole buffer and each caller decides whether to.
function cpvReadHeader(bytes) {
  if (bytes.length < CPV_HEADER_LEN + CPV_CRC_LEN + 1) throw new Error("cpv: archive too short");
  for (let i = 0; i < CPV_MAGIC.length; i++) if (bytes[i] !== CPV_MAGIC[i]) throw new Error("cpv: not a CPV archive");
  const flags = bytes[4], codec = bytes[5];
  if ((flags & ~CPV_FLAG_CRC) !== 0) throw new Error("cpv: unknown flags");
  return { flags, codec };
}

// Encode raw RGBA to a CPV archive (lossless). Throws for dimensions past CPXL's own bound — the caller's cue
// that this image needs the (future) visually-lossless codec instead; mirrors cpxlEncode's guard.
function cpvEncode(rgba, width, height) {
  // Fail with a clear message on a buffer that doesn't match the stated dimensions, rather than silently
  // encoding a malformed archive (CPXL would read past the array or pack the wrong pixels otherwise).
  if (!rgba || rgba.length !== width * height * 4) throw new Error("cpv: rgba length does not match width*height*4");
  const payload = cpxlEncode(rgba, width, height);
  const body = [...CPV_MAGIC, CPV_FLAG_CRC, CPV_CODEC_CPXL];
  for (let i = 0; i < payload.length; i++) body.push(payload[i]);
  cpvU32BE(body, crc32(Uint8Array.from(body)));
  return Uint8Array.from(body);
}

// Decode a CPV archive back to the exact image. Validates the header before allocating anything and verifies
// the CRC before trusting the payload, so a truncated or corrupted archive fails loudly instead of returning
// garbage. The inner cpxlDecode keeps its own decompression-bomb guard (dimension and length bounds).
function cpvDecode(bytes) {
  const { flags, codec } = cpvReadHeader(bytes);
  if ((flags & CPV_FLAG_CRC) === 0) throw new Error("cpv: missing integrity trailer");
  const crcAt = bytes.length - CPV_CRC_LEN;
  const want = ((bytes[crcAt] << 24) | (bytes[crcAt + 1] << 16) | (bytes[crcAt + 2] << 8) | bytes[crcAt + 3]) >>> 0;
  if (crc32(bytes.subarray(0, crcAt)) !== want) throw new Error("cpv: integrity check failed (corrupted archive)");
  const payload = bytes.subarray(CPV_HEADER_LEN, crcAt);
  if (codec !== CPV_CODEC_CPXL) throw new Error("cpv: unknown codec");
  const { rgba, width, height } = cpxlDecode(payload);
  return { rgba, width, height, verified: true, codec, lossless: true };
}

// Cheap header peek for a vault listing: read an archive's metadata (codec, lossless flag, payload/total size,
// and the image dimensions) without decoding the image or walking the CRC. Validates only the fixed headers, so
// it is O(1) regardless of archive size — a gallery can show size, type and WxH for hundreds of entries without
// paying a decode each. Dimensions come from a cheap peek into the codec's payload header (cpxlDims for CPXL);
// they are null for a codec with no such peek, or if that inner header is malformed.
function cpvInfo(bytes) {
  const { flags, codec } = cpvReadHeader(bytes);
  let width = null, height = null, pixels = null;
  if (codec === CPV_CODEC_CPXL) {
    try {
      const d = cpxlDims(bytes.subarray(CPV_HEADER_LEN, bytes.length - CPV_CRC_LEN));
      width = d.width; height = d.height; pixels = d.width * d.height;
    } catch { /* leave dimensions null on a malformed payload header; container metadata is still valid */ }
  }
  return {
    codec,
    codecName: CPV_CODEC_NAMES[codec] || "unknown",
    lossless: codec === CPV_CODEC_CPXL,
    hasCrc: (flags & CPV_FLAG_CRC) !== 0,
    width,
    height,
    pixels,
    payloadBytes: bytes.length - CPV_HEADER_LEN - CPV_CRC_LEN,
    totalBytes: bytes.length,
  };
}

// Cheap integrity check for a vault scan: is this a well-formed CPV archive whose CRC still matches? Validates
// header + CRC only — no cpxlDecode, no image allocation — and returns a plain boolean, never throwing, so a
// gallery can sweep hundreds of stored archives for corruption without paying a decode (or a try/catch) each.
// A true result means the bytes are intact and self-consistent; call cpvDecode to actually read the pixels.
function cpvVerify(bytes) {
  let flags;
  try { ({ flags } = cpvReadHeader(bytes)); } catch { return false; }
  if ((flags & CPV_FLAG_CRC) === 0) return false;
  const crcAt = bytes.length - CPV_CRC_LEN;
  const want = ((bytes[crcAt] << 24) | (bytes[crcAt + 1] << 16) | (bytes[crcAt + 2] << 8) | bytes[crcAt + 3]) >>> 0;
  return crc32(bytes.subarray(0, crcAt)) === want;
}

const cpvParams = () => ({ magic: "CPV1", codecs: { CPXL: CPV_CODEC_CPXL, WebP: CPV_CODEC_WEBP }, integrity: "CRC-32", lossless: true });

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
// Human-readable decode of a flags byte: which protections the payload carries. headerFlags returns this
// byte; flagsDescribe turns it into named booleans for diagnostics and UI.
const flagsDescribe = flags => ({ encrypted: !!(flags & FLAG_ENCRYPTED), crc32: !!(flags & FLAG_CRC32) });
// Byte-level MAGIC check: true iff a decoded buffer begins with the "PXT1" container header. unpack does this
// before parsing; hasMagic exposes it as a guard so a caller can test a buffer without the throw.
const hasMagic = bytes => bytes.length >= MAGIC.length && MAGIC.every((b, i) => bytes[i] === b);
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


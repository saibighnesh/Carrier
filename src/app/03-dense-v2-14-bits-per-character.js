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

// Non-throwing guard: true iff `text` is a well-formed Compact-v2 payload (valid header and a length the
// decoder would accept). The inverse of dense2ByteLength's throws, so a caller can test before decoding.
const dense2IsValid = text => { try { return dense2ByteLength(text) >= 0; } catch { return false; } };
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


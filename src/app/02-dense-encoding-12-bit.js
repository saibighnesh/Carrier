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
// O(1) byte count of a dense-v1 payload from its length + header remainder, without decoding it — the
// decoder's own inverse, factored out so the two can never disagree (mirrors dense2ByteLength for v2).
function denseByteLength(text){
  if(!text.length) throw new Error("Empty message.");
  const r = text.charCodeAt(0) - DENSE_BASE - DENSE_HDR;
  if(r < 0 || r >= DENSE_CYCLE_BYTES) throw new Error("This message's header is damaged.");
  const c = text.length - DENSE_HDR_CHARS;
  // invert the encoder: it emits ceil(DENSE_CYCLE_CHARS*n/DENSE_CYCLE_BYTES) symbols, so the count plus the remainder pins n exactly
  const n = r === 0 ? (c / DENSE_CYCLE_CHARS) * DENSE_CYCLE_BYTES
          : r === 1 ? ((c - 1) / DENSE_CYCLE_CHARS) * DENSE_CYCLE_BYTES + 1
          :           (c / DENSE_CYCLE_CHARS) * DENSE_CYCLE_BYTES - 1;
  if(!Number.isInteger(n) || n < 0) throw new Error("This message is truncated — some characters are missing.");
  return n;
}
// Non-throwing guard: true iff `text` is a well-formed Compact-v1 payload (valid header + a length the
// decoder accepts). Mirrors dense2IsValid for v2.
const denseIsValid = text => { try { return denseByteLength(text) >= 0; } catch { return false; } };
function denseToBytes(text){
  const n = denseByteLength(text);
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

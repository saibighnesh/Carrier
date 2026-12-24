/* ---------- rANS entropy coder (static, byte-wise) ---------- */
// Every codec in Carrier so far either packs bits at a FIXED rate (Base64 = 6/char, Compact = 14/char) or
// adds redundancy (RS, Golay, fountain). None of them COMPRESS: a payload whose bytes are far from uniform
// still costs 8 bits a byte on the wire. Entropy coding is the missing third pillar — spend bits in
// proportion to how surprising each symbol is, approaching the Shannon limit H = -sum p*log2(p) bits/symbol.
//
// This is rANS (range Asymmetric Numeral Systems, Jarek Duda 2009) — the modern entropy coder behind zstd,
// LZFSE and JPEG XL. One integer `state` holds the whole message; encoding a symbol folds it into the state
// in proportion to the symbol's frequency, decoding peels it back out, exactly, in reverse. It matches
// arithmetic coding's compression at a fraction of the arithmetic, which is why it displaced it everywhere.
//
// Static, byte-renormalized, LIFO: a first pass counts byte frequencies, normalizes them to a power-of-two
// total (RANS_M), serializes that model into a self-describing header, then encodes the bytes in REVERSE so
// the decoder reads them forward. All arithmetic is kept below 2^53 and uses * and Math.floor, never 32-bit
// bitwise, so the state never wraps. Pure and side-effect free (unique rans* names); nothing is wired into
// the wire path — it is the compression primitive a future packer could run before chunking.
const RANS_SCALE_BITS = 12, RANS_M = 1 << RANS_SCALE_BITS;   // frequency total (4096)
const RANS_L = 1 << 23;                                      // lower bound of the normalized state interval
const RANS_B = 256;                                          // renormalization radix (one byte at a time)
const RANS_MODE_STORE = 0, RANS_MODE_CODED = 1;              // leading mode byte: raw passthrough vs rANS stream

// Scale raw symbol counts to sum exactly to RANS_M, giving every symbol that actually occurs at least 1.
function ransNormalize(counts) {
  const total = counts.reduce((a, b) => a + b, 0);
  if (total === 0) return new Int32Array(256);
  const freqs = new Int32Array(256);
  let used = 0;
  for (let s = 0; s < 256; s++) {
    if (!counts[s]) continue;
    let f = Math.floor(counts[s] * RANS_M / total);
    if (f === 0) f = 1;                       // a present symbol must stay representable
    freqs[s] = f; used += f;
  }
  // repair the rounding drift so the frequencies sum to exactly RANS_M, adjusting the most frequent symbol
  let drift = RANS_M - used;
  if (drift !== 0) {
    let big = 0; for (let s = 1; s < 256; s++) if (freqs[s] > freqs[big]) big = s;
    freqs[big] += drift;
    if (freqs[big] <= 0) {                    // pathological: spread the deficit across any headroom
      freqs[big] -= drift;
      for (let s = 0; s < 256 && drift < 0; s++) while (freqs[s] > 1 && drift < 0) { freqs[s]--; drift++; }
      for (let s = 0; s < 256 && drift > 0; s++) if (freqs[s] > 0) { freqs[s] += drift; drift = 0; }
    }
  }
  return freqs;
}

// Cumulative frequencies: cum[s] = sum of freqs below s. cum[256] === RANS_M.
function ransCumulative(freqs) {
  const cum = new Int32Array(257);
  for (let s = 0; s < 256; s++) cum[s + 1] = cum[s] + freqs[s];
  return cum;
}

// Encode bytes -> self-describing Uint8Array. Leading mode byte (RANS_MODE_*): STORE means the raw bytes
// follow unchanged, CODED means a rANS stream follows. Coded header: original length (4B, big-endian), symbol
// count (1B as count-1), then (symbol, freq-1 as 2B) pairs; body: the rANS byte stream, MSB state byte last.
function ransEncode(bytes) {
  bytes = bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes);
  const counts = new Int32Array(256);
  for (let i = 0; i < bytes.length; i++) counts[bytes[i]]++;
  const freqs = ransNormalize(counts), cum = ransCumulative(freqs);

  const syms = []; for (let s = 0; s < 256; s++) if (freqs[s]) syms.push(s);
  const header = [];
  header.push((bytes.length >>> 24) & 255, (bytes.length >>> 16) & 255, (bytes.length >>> 8) & 255, bytes.length & 255);
  header.push(syms.length === 0 ? 0 : syms.length - 1);
  for (const s of syms) { const f = freqs[s] - 1; header.push(s, (f >> 8) & 255, f & 255); }

  const out = [];                          // rANS emits bytes least-significant first, in reverse symbol order
  let x = RANS_L;
  for (let i = bytes.length - 1; i >= 0; i--) {
    const s = bytes[i], f = freqs[s], start = cum[s];
    const xMax = Math.floor(RANS_L / RANS_M) * RANS_B * f;   // renormalize while the state would overflow its slot
    while (x >= xMax) { out.push(x % RANS_B); x = Math.floor(x / RANS_B); }
    x = Math.floor(x / f) * RANS_M + (x % f) + start;
  }
  out.push(x & 255, (Math.floor(x / 256)) & 255, (Math.floor(x / 65536)) & 255, (Math.floor(x / 16777216)) & 255);
  out.reverse();                           // so the decoder consumes the final state first, then bytes forward
  const coded = header.concat(out);
  // Incompressible or tiny input: the frequency header can outweigh any saving, so fall back to a raw store
  // guarded by RANS_MODE_STORE. This bounds the worst case to the original size + 1 byte.
  if (coded.length >= bytes.length) {
    const store = new Uint8Array(bytes.length + 1);
    store[0] = RANS_MODE_STORE; store.set(bytes, 1);
    return store;
  }
  return Uint8Array.from([RANS_MODE_CODED].concat(coded));
}

// Decode a stream produced by ransEncode back to the exact original bytes.
function ransDecode(full) {
  if (full[0] === RANS_MODE_STORE) return full.slice(1);   // raw passthrough
  const stream = full.subarray(1);                         // drop the mode byte; rANS body follows
  let p = 0;
  const len = (stream[0] << 24) | (stream[1] << 16) | (stream[2] << 8) | stream[3]; p = 4;
  if (len === 0) return new Uint8Array(0);
  const nSyms = stream[p++] + 1;
  const freqs = new Int32Array(256);
  for (let i = 0; i < nSyms; i++) { const s = stream[p++]; const f = ((stream[p++] << 8) | stream[p++]) + 1; freqs[s] = f; }
  const cum = ransCumulative(freqs);
  const slot = new Uint8Array(RANS_M);     // reverse map: cumulative-frequency bucket -> symbol
  for (let s = 0; s < 256; s++) for (let i = cum[s]; i < cum[s + 1]; i++) slot[i] = s;

  let x = (stream[p] * 16777216) + (stream[p + 1] * 65536) + (stream[p + 2] * 256) + stream[p + 3]; p += 4;
  const out = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    const cf = x % RANS_M, s = slot[cf];
    out[i] = s;
    x = freqs[s] * Math.floor(x / RANS_M) + cf - cum[s];
    while (x < RANS_L && p < stream.length) x = x * RANS_B + stream[p++];   // renormalize by pulling bytes back in
  }
  return out;
}

// UTF-8 convenience: compress a string directly and recover it, via the platform TextEncoder/TextDecoder
// (built-ins, no network). ransEncodeText(str) -> encoded bytes; ransDecodeText(stream) -> the original
// string. Lets a caller feed text straight in without hand-rolling the UTF-8 step.
function ransEncodeText(str) { return ransEncode(new TextEncoder().encode(str)); }
function ransDecodeText(stream) { return new TextDecoder().decode(ransDecode(stream)); }

// O(1) read of the original (decoded) byte length from an encoded stream, without decoding it — the inverse
// of the length written into the header. STORE mode carries the bytes raw after the mode flag; CODED mode
// stores the length big-endian right after the flag. Mirrors dense2ByteLength for the dense codec.
function ransDecodedLength(full) {
  if (full[0] === RANS_MODE_STORE) return full.length - 1;
  return (full[1] << 24) | (full[2] << 16) | (full[3] << 8) | full[4];
}

// One-shot size report for a byte array, so a caller (e.g. a packer deciding whether to compress before
// chunking) can weigh the cost without encoding and measuring by hand. Returns the raw length, the encoded
// output length (including the 1-byte mode flag), which mode was chosen, the achieved ratio output/raw, and
// the source entropy. ratio >= 1 (via store mode) means the data is effectively incompressible.
function ransSizes(bytes) {
  bytes = bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes);
  const enc = ransEncode(bytes), mode = enc[0];
  return {
    raw: bytes.length,
    output: enc.length,
    mode,
    stored: mode === RANS_MODE_STORE,
    ratio: bytes.length ? enc.length / bytes.length : 1,
    entropy: ransEntropy(bytes),
  };
}

// true iff rANS actually shrinks the input — the encoder falls back to store mode when coding wouldn't
// help (tiny or already-dense data), so this answers "did entropy coding win?" rather than assuming it did.
const ransSaves = bytes => { const s = ransSizes(bytes); return s.output < s.raw; };

// Shannon entropy of a byte array in bits/symbol — the floor rANS is chasing. Handy for tests and sizing.
function ransEntropy(bytes) {
  if (!bytes.length) return 0;
  const counts = new Int32Array(256);
  for (let i = 0; i < bytes.length; i++) counts[bytes[i]]++;
  let h = 0;
  for (let s = 0; s < 256; s++) if (counts[s]) { const pr = counts[s] / bytes.length; h -= pr * Math.log2(pr); }
  return h;
}

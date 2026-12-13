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


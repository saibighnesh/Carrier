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
// Fixed 8-char lowercase hex of the CRC-32, for display and comparison. Uses HEX_RADIX (the shared base-16
// render radix), never a bare 16, per the SSOT hex-rendering rule.
const crc32Hex = bytes => crc32(bytes).toString(HEX_RADIX).padStart(CRC32_HEX_CHARS, "0");
const CRC32_HEX_CHARS = 8;   // 32 bits / 4 bits per hex digit


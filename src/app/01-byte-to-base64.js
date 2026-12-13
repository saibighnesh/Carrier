/* ---------- byte <-> base64 ---------- */
// how many code units we hand String.fromCharCode in one call — spreading a whole big array (or applying
// it) overflows the engine's argument-count limit, so every fromCharCode-over-a-large-array site slices
// into blocks of this size. One name for the one limit, shared by the Base64 and Compact encoders.
const FROMCHARCODE_MAX_ARGS = 0x8000;
function bytesToB64(bytes){
  let bin = "";
  for(let i=0;i<bytes.length;i+=FROMCHARCODE_MAX_ARGS)
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i+FROMCHARCODE_MAX_ARGS));
  return btoa(bin);
}
function b64ToBytes(b64){
  return Uint8Array.from(atob(b64), c => c.charCodeAt(0));
}


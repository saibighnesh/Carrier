/* ---------- Move-to-Front transform (the step after BWT) ---------- */
// Keeps a running list of the 256 byte values. Each input byte is replaced by its CURRENT index in the list,
// then moved to the front. After a BWT (18k) clusters repeats, MTF turns each run into a low index (0 for an
// immediate repeat), producing a small, heavily skewed alphabet an entropy coder (rANS, 18d) compresses far
// better. Reversible and length-preserving; self-contained; not wired into the send path.

function mtfEncode(bytes) {
  const list = Array.from({ length: 256 }, (_, i) => i);
  const out = new Uint8Array(bytes.length);
  for (let k = 0; k < bytes.length; k++) {
    const b = bytes[k];
    let i = list.indexOf(b);
    out[k] = i;
    list.splice(i, 1); list.unshift(b);   // move to front
  }
  return out;
}

function mtfDecode(indices) {
  const list = Array.from({ length: 256 }, (_, i) => i);
  const out = new Uint8Array(indices.length);
  for (let k = 0; k < indices.length; k++) {
    const i = indices[k];
    const b = list[i];
    out[k] = b;
    list.splice(i, 1); list.unshift(b);
  }
  return out;
}

function mtfParams() { return { alphabet: 256, reversible: true, lengthPreserving: true }; }

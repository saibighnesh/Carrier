/* ---------- Burrows-Wheeler transform (block-sorting, the heart of bzip2) ---------- */
// A reversible permutation that clusters repeats so a following entropy coder (rANS, 18d) does better. It
// sorts all N rotations of the block and emits the last column plus the row index of the original rotation;
// the inverse rebuilds the block from that column alone via the LF-mapping, the classic BWT magic — no data
// is added, only reordered. Self-contained; operates on plain byte arrays; not wired into the send path.

// Forward: returns { last: Uint8Array(N), primary } where last is the BWT last column and primary is the row
// of the sorted-rotations matrix that is the original block. O(N^2 log N) comparator — fine for block sizes.
function bwtEncode(bytes) {
  const n = bytes.length;
  if (n === 0) return { last: new Uint8Array(0), primary: 0 };
  const rot = Array.from({ length: n }, (_, i) => i);
  rot.sort((a, b) => {
    for (let i = 0; i < n; i++) {
      const ca = bytes[(a + i) % n], cb = bytes[(b + i) % n];
      if (ca !== cb) return ca - cb;
    }
    return a - b;   // stable tie-break so equal rotations (periodic input) keep a defined order
  });
  const last = new Uint8Array(n);
  let primary = 0;
  for (let k = 0; k < n; k++) {
    const s = rot[k];
    last[k] = bytes[(s + n - 1) % n];   // last char of the rotation starting at s
    if (s === 0) primary = k;
  }
  return { last, primary };
}

// Inverse: rebuild the block from the last column + primary via the LF-mapping. T[i] sends row i to the row
// whose first column holds last[i]; following it from `primary` walks the original order out.
function bwtDecode(last, primary) {
  const n = last.length;
  if (n === 0) return new Uint8Array(0);
  const count = new Array(256).fill(0);
  for (let i = 0; i < n; i++) count[last[i]]++;
  const base = new Array(256);
  for (let c = 0, sum = 0; c < 256; c++) { base[c] = sum; sum += count[c]; }
  const occ = new Array(256).fill(0), T = new Array(n);
  for (let i = 0; i < n; i++) { const c = last[i]; T[i] = base[c] + occ[c]; occ[c]++; }
  const out = new Uint8Array(n);
  // following the LF-mapping from the primary row reads the block out in reverse, so fill back to front
  let p = primary;
  for (let i = n - 1; i >= 0; i--) { out[i] = last[p]; p = T[p]; }
  return out;
}

function bwtParams() { return { alphabet: 256, adds: 0, reversible: true, primaryBytes: 4 }; }

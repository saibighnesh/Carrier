/* ---------- Fibonacci (Zeckendorf) coding — a self-synchronizing universal integer code ---------- */
// By Zeckendorf's theorem every positive integer is a unique sum of NON-consecutive Fibonacci numbers
// (1,2,3,5,8,13,...). Write those choices low-to-high as bits and append a terminating 1: because no two
// chosen Fibonaccis are consecutive, a "11" never appears INSIDE a codeword, so the appended 1 makes every
// codeword end in exactly one "11" — a prefix-free, self-delimiting code whose length grows only
// logarithmically. Robust too: a single bit flip corrupts at most the two codewords around it, not the rest
// of the stream (self-synchronizing). Encodes a list of positive ints to packed bytes. Not wired into send.

const FIB_BITS_PER_BYTE = 8;

// Fibonacci numbers 1,2,3,5,8,... up to and including the largest one that is <= n (so the top slot is always
// used — no trailing zeros, which is what lets the appended terminator land right after the highest set bit).
function fibsLE(n) {
  const f = [1, 2];
  while (f[f.length - 1] <= n) f.push(f[f.length - 1] + f[f.length - 2]);
  f.pop();   // the last pushed element overshot n
  return f;
}

// Zeckendorf bit pattern (LSB = smallest Fibonacci) for one positive integer, without the terminator.
function fibZeckendorf(n) {
  if (!Number.isInteger(n) || n < 1) throw new Error("fibonacci coding needs positive integers");
  const f = fibsLE(n);
  const bits = new Array(f.length).fill(0);
  let rem = n;
  for (let i = f.length - 1; i >= 0; i--) if (f[i] <= rem) { bits[i] = 1; rem -= f[i]; }
  return bits;   // index i corresponds to Fibonacci f[i]
}

// Encode a list of positive integers to a bit-packed Uint8Array (MSB-first within each byte).
function fibEncode(nums) {
  const bitstream = [];
  for (const n of nums) { const b = fibZeckendorf(n); for (const x of b) bitstream.push(x); bitstream.push(1); }  // append terminator 1 -> ends in "11"
  const out = new Uint8Array(Math.ceil(bitstream.length / FIB_BITS_PER_BYTE));
  for (let i = 0; i < bitstream.length; i++) if (bitstream[i]) out[i >> 3] |= 1 << (7 - (i & 7));
  return out;
}

// Decode `count` integers from packed bytes: read bits, and whenever two consecutive 1s appear, the first is
// the last Zeckendorf bit and the second is the terminator, so emit that integer and restart.
function fibDecode(bytes, count) {
  const fib = (() => { const f = [1, 2]; while (f.length < 48) f.push(f[f.length - 1] + f[f.length - 2]); return f; })();
  const out = [];
  let value = 0, idx = 0, prev = 0;
  for (let i = 0; i < bytes.length * FIB_BITS_PER_BYTE && out.length < count; i++) {
    const bit = (bytes[i >> 3] >> (7 - (i & 7))) & 1;
    if (bit && prev) { out.push(value); value = 0; idx = 0; prev = 0; continue; }  // "11" terminator
    if (bit) value += fib[idx];
    prev = bit; idx++;
  }
  return out;
}

const fibParams = () => ({ selfDelimiting: true, selfSynchronizing: true, minValue: 1 });

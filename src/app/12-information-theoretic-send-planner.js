/* ---------- information-theoretic send planner ---------- */
// Three views of one send, each grounded in a law rather than a guess:
//   content  — Shannon entropy: how many bits the payload actually carries, and how close it already is to
//              the incompressible floor (a WebP/JPEG is near 8 bits/byte — that's WHY a generic packer
//              can't shrink it, and why Carrier resizes/re-encodes instead);
//   channel  — the mean loss rate, read straight off the Beta posterior the redundancy planner already
//              maintains per transport (no new state, no new assumption);
//   coding   — with the rateless fountain code above, delivery is "any n of the droplets you mint arrive",
//              so the right question is the smallest number to MINT so at least n land at the target
//              reliability — solved with the very same Beta-Binomial tail the RS planner uses.
// All pure and additive; it reports numbers, it doesn't change the wire.

// Shannon entropy of the bytes in bits/byte (0..8), from the byte histogram: H = -Σ p·log2 p.
function shannonEntropy(bytes){
  if(!bytes.length) return 0;
  const freq = new Uint32Array(256);
  for(let i = 0; i < bytes.length; i++) freq[bytes[i]]++;
  let h = 0;
  for(let s = 0; s < 256; s++){ if(!freq[s]) continue; const p = freq[s] / bytes.length; h -= p * Math.log2(p); }
  return h;
}
// Content view: total information content and how much headroom (if any) a perfect compressor would have
// left. headroomPct near 0 means "already incompressible — stop packing, shrink the image instead".
function payloadInfo(bytes){
  const h = shannonEntropy(bytes);
  const infoBits = h * bytes.length;
  return {
    bytes: bytes.length,
    entropyBitsPerByte: h,
    infoBits,
    floorBytes: Math.ceil(infoBits / 8),                 // an ideal compressor's lower bound
    headroomPct: bytes.length ? Math.max(0, (1 - h / 8) * PERCENT_SCALE) : 0
  };
}
// Channel view: mean loss rate of this transport, as the Beta posterior's expectation a/(a+b).
const meanLoss = post => { const { a, b } = post; return a / (a + b); };
// Coding view (fountain-aware): a real LT decode needs ~LT_OVERHEAD·n droplets even with zero loss, so the
// receiver must COLLECT that many; to make that many ARRIVE through a lossy pipe at the target reliability,
// find the smallest mint count m with P(at least `need` of m arrive) = P(at most m-need lost) >= target.
const LT_PLAN_OVERHEAD = 1.35;
function fountainDropletsNeeded(n, post, target = 0.99, maxExtra = 100000){
  const need = Math.ceil(n * LT_PLAN_OVERHEAD);
  const { a, b } = post;
  for(let m = need; m <= need + maxExtra; m++){
    if(betaBinomTail(m, m - need, a, b) >= target) return { mint: m, decodeNeeds: need, target, met: true };
  }
  return { mint: need + maxExtra, decodeNeeds: need, target, met: false };
}
// One plan object joining all three views, ready for the UI to render.
function planTransmission(bytes, bytesPerChunk, post, target = 0.99){
  const n = Math.max(1, Math.ceil(bytes.length / bytesPerChunk));
  const loss = meanLoss(post);
  const fountain = fountainDropletsNeeded(n, post, target);
  return {
    info: payloadInfo(bytes),
    dataParts: n,
    meanLossPct: loss * PERCENT_SCALE,
    expectedDelivered: n * (1 - loss),
    fountain,
    overheadPct: (fountain.mint / n - 1) * PERCENT_SCALE
  };
}


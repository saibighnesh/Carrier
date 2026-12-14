/* ---------- LT fountain codes (rateless erasure recovery) ---------- */
// Reed-Solomon (above) is a FIXED-RATE block code: the sender decides k parity parts up front, and the
// receiver needs any n of the n+k. Fountain codes are RATELESS — the sender can mint an unbounded stream
// of "droplets" from k source shards, and the receiver recovers all k from ANY set of slightly more than
// k droplets, no matter which ones arrived. That is exactly the shape of a lossy paste channel where you
// can always send one more message but can't predict which drop. This is the Luby-Transform (LT) code:
// each droplet is the XOR of a pseudo-random subset of shards whose size is drawn from the robust soliton
// distribution; the decoder peels the graph (belief propagation), repeatedly solving any degree-1 droplet
// and substituting it back. Pure XOR over equal-length byte shards — no Galois field needed. All additive:
// nothing here touches the shipped RS wire format.

// mulberry32: a small, well-distributed 32-bit PRNG. The point is DETERMINISM — encoder and decoder derive
// the identical neighbour set for a droplet from its 32-bit seed alone, so a droplet need only carry its
// seed and its XORed bytes, never the list of shards that went into it.
function ltPrng(seed){
  let s = seed >>> 0;
  return function(){
    s = (s + 0x6D2B79F5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
// Robust soliton distribution over degrees 1..k (Luby 2002). rho is the ideal soliton; tau adds the spike
// near k/R that guarantees enough degree-1 droplets to start and sustain the peeling ripple. c and delta
// are the standard tuning knobs (failure bound delta, ripple constant c).
const LT_C = 0.03, LT_DELTA = 0.5;
function ltSolitonCdf(k, c = LT_C, delta = LT_DELTA){
  const rho = new Array(k + 1).fill(0);
  rho[1] = 1 / k;
  for(let d = 2; d <= k; d++) rho[d] = 1 / (d * (d - 1));
  const R = c * Math.log(k / delta) * Math.sqrt(k);
  const tau = new Array(k + 1).fill(0);
  const kR = Math.max(1, Math.round(k / R));
  for(let d = 1; d < kR; d++) tau[d] = R / (d * k);
  if(kR <= k) tau[kR] += R * Math.log(R / delta) / k;
  let Z = 0;
  for(let d = 1; d <= k; d++) Z += rho[d] + tau[d];
  const cdf = new Array(k + 1).fill(0);
  let acc = 0;
  for(let d = 1; d <= k; d++){ acc += (rho[d] + tau[d]) / Z; cdf[d] = acc; }
  cdf[k] = 1;   // guard against float drift leaving the last rung just under 1
  return cdf;
}
const ltSampleDegree = (cdf, r) => { for(let d = 1; d < cdf.length; d++) if(r <= cdf[d]) return d; return cdf.length - 1; };
// The neighbour set of a droplet: a degree sampled from the soliton CDF, then that many DISTINCT shard
// indices, all drawn from one PRNG stream seeded by the droplet's seed. Identical on both sides.
function ltNeighbours(seed, k, cdf){
  const rnd = ltPrng(seed);
  const deg = Math.min(k, ltSampleDegree(cdf, rnd()));
  const set = new Set();
  while(set.size < deg) set.add(Math.floor(rnd() * k));
  return [...set];
}
// Split bytes into k equal shards (last zero-padded). byteLen is kept so the decoder can trim the padding.
function ltShards(bytes, k){
  const shardLen = Math.max(1, Math.ceil(bytes.length / k));
  const shards = [];
  for(let i = 0; i < k; i++){
    const s = new Uint8Array(shardLen);
    s.set(bytes.subarray(i * shardLen, Math.min(bytes.length, (i + 1) * shardLen)));
    shards.push(s);
  }
  return { shards, shardLen };
}
// Mint `count` droplets, seeds firstSeed..firstSeed+count-1. Each is {seed, data:Uint8Array(shardLen)}.
function ltEncode(bytes, k, count, firstSeed = 1){
  const cdf = ltSolitonCdf(k);
  const { shards, shardLen } = ltShards(bytes, k);
  const drops = [];
  for(let i = 0; i < count; i++){
    const seed = (firstSeed + i) >>> 0;
    const data = new Uint8Array(shardLen);
    for(const idx of ltNeighbours(seed, k, cdf)) for(let j = 0; j < shardLen; j++) data[j] ^= shards[idx][j];
    drops.push({ seed, data });
  }
  return { drops, shardLen, k, byteLen: bytes.length };
}
// The belief-propagation ripple, shared by the rateless and systematic decoders. `work` is a list of
// { nb:Set(shard indices), data:Uint8Array } — each caller builds nb however it resolves a droplet's
// neighbours. Repeatedly solve any degree-1 droplet and substitute it out of the rest; returns the
// original bytes once all k shards are solved, or null if the droplets given don't span them.
function ltPeel(work, k, shardLen, byteLen){
  const sol = new Array(k).fill(null);
  let solved = 0, progress = true;
  while(progress && solved < k){
    progress = false;
    for(const w of work){
      if(w.nb.size !== 1) continue;
      const idx = [...w.nb][0];
      w.nb.clear();                 // consume this droplet
      if(sol[idx] !== null) continue;
      sol[idx] = w.data; solved++; progress = true;
      for(const w2 of work){        // substitute the newly solved shard out of every droplet that used it
        if(w2.nb.has(idx)){
          for(let j = 0; j < shardLen; j++) w2.data[j] ^= sol[idx][j];
          w2.nb.delete(idx);
        }
      }
    }
  }
  if(solved < k) return null;       // under-determined — need more droplets
  const out = new Uint8Array(k * shardLen);
  for(let i = 0; i < k; i++) out.set(sol[i], i * shardLen);
  return out.subarray(0, byteLen);
}
// Peeling decoder for the rateless droplets ltEncode mints.
function ltDecode(drops, k, shardLen, byteLen){
  const cdf = ltSolitonCdf(k);
  const work = drops.map(d => ({ nb: new Set(ltNeighbours(d.seed, k, cdf)), data: Uint8Array.from(d.data) }));
  return ltPeel(work, k, shardLen, byteLen);
}

// Systematic variant (issue #1013). The first k droplets each carry ONE source shard directly (a degree-1
// droplet with seed = its shard index), so a clean or low-loss channel often hands the receiver the shards
// outright — no peeling needed. Random droplets follow, with seeds past the systematic range, and repair
// whatever was lost exactly as the rateless code does. Best of both: trivial on a good pipe, still rateless
// on a bad one.
function ltEncodeSystematic(bytes, k, count, firstSeed = k + 1){
  const cdf = ltSolitonCdf(k);
  const { shards, shardLen } = ltShards(bytes, k);
  const drops = [];
  for(let i = 0; i < k && drops.length < count; i++) drops.push({ seed: i, systematic: true, data: Uint8Array.from(shards[i]) });
  for(let i = 0; drops.length < count; i++){
    const seed = (firstSeed + i) >>> 0;
    const data = new Uint8Array(shardLen);
    for(const idx of ltNeighbours(seed, k, cdf)) for(let j = 0; j < shardLen; j++) data[j] ^= shards[idx][j];
    drops.push({ seed, systematic: false, data });
  }
  return { drops, shardLen, k, byteLen: bytes.length };
}
// Decode a mix of systematic (degree-1, neighbour = its own seed) and rateless droplets.
function ltDecodeSystematic(drops, k, shardLen, byteLen){
  const cdf = ltSolitonCdf(k);
  const work = drops.map(d => ({
    nb: new Set(d.systematic ? [d.seed] : ltNeighbours(d.seed, k, cdf)),
    data: Uint8Array.from(d.data)
  }));
  return ltPeel(work, k, shardLen, byteLen);
}


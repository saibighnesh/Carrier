// CarrierPix: lossy round-trip within a PSNR floor, dims exact, compresses vs raw, quality controls size/fidelity.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
const html = readFileSync(fileURLToPath(new URL("../index.html", import.meta.url)), "utf8");
const slice = (a, b) => { const i = html.indexOf(a), j = html.indexOf(b); if (i < 0 || j < 0) throw new Error("marker " + (i < 0 ? a : b)); return html.slice(i, j); };
const src = slice("/* ---------- rANS entropy coder", "/* ---------- Reed-Muller")
  + slice("/* ---------- CarrierPix (CPX)", "/* ---------- SEND ui ---------- */")
  + "\nglobalThis.__C = { cpxEncode, cpxDecode, cpxParams, cpxFDCT, cpxIDCT };";
new Function(src)();
const { cpxEncode, cpxDecode, cpxParams, cpxFDCT, cpxIDCT } = globalThis.__C;

let pass = 0;
const t = (n, f) => { f(); console.log("  ok  " + n); pass++; };

// deterministic photo-like test image: smooth gradients + low-frequency sinusoids (the codec's actual domain).
// Sharp-edged synthetic shapes would ring heavily under any DCT codec (JPEG included); photos are smooth.
function makeImage(w, h) {
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const o = (y * w + x) * 4;
    rgba[o] = 128 + 100 * Math.sin((x / w) * 2.0) + 20 * Math.sin(y / 11);
    rgba[o + 1] = (y / h) * 200 + 30 * Math.cos((x + y) / 23);
    rgba[o + 2] = 128 + 90 * Math.cos((y / h) * 2.5) + 15 * Math.sin(x / 13);
    rgba[o + 3] = 255;
  }
  return rgba;
}
const psnr = (a, b, w, h) => {
  let se = 0;
  for (let i = 0; i < w * h; i++) for (let c = 0; c < 3; c++) { const d = a[i * 4 + c] - b[i * 4 + c]; se += d * d; }
  const mse = se / (w * h * 3);
  return mse === 0 ? Infinity : 10 * Math.log10(255 * 255 / mse);
};

t("8x8 DCT is its own inverse (orthonormal), to floating-point precision", () => {
  const blk = new Float64Array(64).map((_, i) => ((i * 37) % 256) - 128);
  const round = cpxIDCT(cpxFDCT(blk));
  for (let i = 0; i < 64; i++) assert.ok(Math.abs(round[i] - blk[i]) < 1e-6, `coeff ${i} off by ${Math.abs(round[i] - blk[i])}`);
});

t("round-trips dimensions exactly for non-multiple-of-8 sizes", () => {
  for (const [w, h] of [[8, 8], [17, 13], [100, 61], [64, 64]]) {
    const dec = cpxDecode(cpxEncode(makeImage(w, h), w, h, 85));
    assert.equal(dec.width, w); assert.equal(dec.height, h);
    assert.equal(dec.rgba.length, w * h * 4);
  }
});

t("lossy fidelity: PSNR >= 30 dB at quality 90, and it is genuinely lossy (finite PSNR)", () => {
  const w = 96, h = 96, img = makeImage(w, h);
  const dec = cpxDecode(cpxEncode(img, w, h, 90));
  const p = psnr(img, dec.rgba, w, h);
  assert.ok(p >= 30, `PSNR ${p.toFixed(2)} dB should clear 30 at q90`);
  assert.ok(Number.isFinite(p), "a lossy codec should not be bit-exact");
});

t("compresses well below raw RGBA", () => {
  const w = 128, h = 128, img = makeImage(w, h);
  const enc = cpxEncode(img, w, h, 85);
  assert.ok(enc.length < w * h * 4 * 0.5, `encoded ${enc.length} should be < half of raw ${w * h * 4}`);
});

t("higher quality => larger stream and higher fidelity", () => {
  const w = 96, h = 96, img = makeImage(w, h);
  const lo = cpxEncode(img, w, h, 30), hi = cpxEncode(img, w, h, 95);
  assert.ok(hi.length > lo.length, `q95 (${hi.length}) should exceed q30 (${lo.length})`);
  assert.ok(psnr(img, cpxDecode(hi).rgba, w, h) > psnr(img, cpxDecode(lo).rgba, w, h), "q95 fidelity > q30");
  assert.deepEqual(cpxParams(), { magic: "CPX1", block: 8, subsampling: "4:2:0", entropy: "rANS", dcDifferential: true, lossy: true });
});

console.log(`\n${pass} passed`);

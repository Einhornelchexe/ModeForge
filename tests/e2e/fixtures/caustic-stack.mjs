// Page synthesis of the caustic campaign stacks used by the analyzer E2E suite
// and by the coupling-gate measurement (scripts/measure-recovery-coupling-null.ts).
//
// Plain ESM with node builtins only and no side effects on import: nothing is
// written, nothing is generated until a function is called. The fixture
// generator (generate-fixtures.mjs) writes these pages into TIFF files; the
// measurement script feeds the very same pages to the product path in memory.
// Both take their pixel values from `toUint16Count`, so the value in the file
// and the value in the measurement are one number by construction.

export const CAUSTIC_STACK_WIDTH = 256;
export const CAUSTIC_STACK_HEIGHT = 256;

// The C1 stack (six distinct exposures per plane, a flat pedestal and a seeded
// read noise). The fixture adds its file name and its documented noise seed.
export const CAUSTIC_C1_SYNTHESIS = Object.freeze({
  repeats: 6,
  pedestalCounts: 100,
  noiseSigmaCounts: 4,
});

// The value a uint16 sample takes: rounded to the nearest count and clamped to
// the container range. This is the exact expression the TIFF writer applies.
export function toUint16Count(value) {
  return Math.max(0, Math.min(65535, Math.round(value)));
}

export function gaussianCounts(x, y, cx, cy, sigmaX, sigmaY, amplitude, background) {
  const dx = (x - cx) / sigmaX;
  const dy = (y - cy) / sigmaY;
  return background + amplitude * Math.exp(-0.5 * (dx * dx + dy * dy));
}

// Power controls of the coupling gate (I-69, Sol 6.1) inject a known cross
// moment through the pixels: the round beam becomes an elliptical one whose
// axes are rotated by the correlation `rho` of the two profile coordinates. The
// profile is exp(-(u^2 - 2 rho u w + w^2) / (2 (1 - rho^2))) with
// u = (x - cx) / s and w = (y - cy) / s. The stack does not use it for rho = 0,
// where the pages stay bit-identical to `gaussianCounts`. `exp` is injectable
// so a caller can pass a deterministic exponential.
export function correlatedGaussianCounts(x, y, cx, cy, s, rho, amplitude, background, exp = Math.exp) {
  const u = (x - cx) / s;
  const w = (y - cy) / s;
  return background + amplitude * exp(-(u * u - 2 * rho * u * w + w * w) / (2 * (1 - rho * rho)));
}

// mulberry32 (the generator packages/core names mulberry32-v1): a uniform
// double in [0, 1) from a 32-bit state, integer arithmetic only.
export function mulberry32(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Zero-mean, unit-variance read noise as the Irwin-Hall sum of twelve
// uniforms. Only additions of exactly representable doubles: no logarithm or
// cosine whose last bit could differ between platforms, so the fixture is
// byte-identical wherever it is generated.
export function irwinHallNormal(uniform) {
  return () => {
    let sum = 0;
    for (let k = 0; k < 12; k += 1) sum += uniform();
    return sum - 6;
  };
}

// 12 z groups x `repeats` pages of a genuine Gaussian caustic (see the long
// comment above writeCausticCampaignStack in generate-fixtures.mjs for the
// physical choices). Returns the z list in millimetres (ascending) and the
// pages in writing order: z-major, repeat-minor. With every option at its
// default the pages carry no noise and no pedestal.
//
// One noise stream serves the whole stack, consumed page by page and pixel by
// pixel in writing order, so the stack is a function of the seed alone.
export function synthesizeCausticStack({
  repeats = 3,
  pedestalCounts = 0,
  noiseSigmaCounts = 0,
  noiseSeed = 0,
  // Frame size. The 256 x 256 default is the fixture; a smaller frame exists
  // only for tests of the measurement tooling and scales the beam with it.
  width = CAUSTIC_STACK_WIDTH,
  height = CAUSTIC_STACK_HEIGHT,
  // Power control of the coupling gate: correlation of the beam profile. The
  // noise stream does not depend on it, so campaigns of one seed are paired
  // across rho. Zero keeps the round beam and the pages bit-identical.
  rho = 0,
  exp = Math.exp,
} = {}) {
  if (!(Math.abs(rho) < 1)) throw new RangeError("rho must satisfy |rho| < 1");
  const cx = (width - 1) / 2;
  const cy = (height - 1) / 2;
  const sigma0Px = (8 * width) / CAUSTIC_STACK_WIDTH;
  const zWaistMm = 0;
  const zRMm = 6;
  const nearMultipliers = [0.2, 0.5, 0.8];
  const farMultipliers = [2.0, 2.1, 2.2];
  const sideMultipliers = [...nearMultipliers, ...farMultipliers];
  const zMm = [...sideMultipliers.map((m) => -m), ...sideMultipliers]
    .map((m) => zWaistMm + m * zRMm)
    .sort((a, b) => a - b);
  const nextNoise = noiseSigmaCounts > 0 ? irwinHallNormal(mulberry32(noiseSeed)) : null;
  const pages = [];
  for (let zIndex = 0; zIndex < zMm.length; zIndex += 1) {
    const sigma = sigma0Px * Math.sqrt(1 + ((zMm[zIndex] - zWaistMm) / zRMm) ** 2);
    for (let t = 0; t < repeats; t += 1) {
      const jitter = 1 + 0.001 * t;
      if (nextNoise === null) {
        pages.push({
          zIndex,
          t,
          pixelAt: (x, y) => gaussianCounts(x, y, cx, cy, sigma * jitter, sigma * jitter, 55000, 0),
        });
        continue;
      }
      const noise = new Float64Array(width * height);
      for (let i = 0; i < noise.length; i += 1) noise[i] = noiseSigmaCounts * nextNoise();
      pages.push({
        zIndex,
        t,
        pixelAt:
          rho === 0
            ? (x, y) =>
                gaussianCounts(x, y, cx, cy, sigma * jitter, sigma * jitter, 55000, pedestalCounts) + noise[y * width + x]
            : (x, y) =>
                correlatedGaussianCounts(x, y, cx, cy, sigma * jitter, rho, 55000, pedestalCounts, exp) +
                noise[y * width + x],
      });
    }
  }
  return { width, height, zMm, repeats, pages };
}

// The uint16 samples of one page, row-major: exactly the values the TIFF
// writer stores, so a decoder reads them back unchanged.
export function pageToUint16(page, width = CAUSTIC_STACK_WIDTH, height = CAUSTIC_STACK_HEIGHT) {
  const out = new Uint16Array(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) out[y * width + x] = toUint16Count(page.pixelAt(x, y));
  }
  return out;
}

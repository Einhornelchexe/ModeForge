import assert from "node:assert/strict";
import test from "node:test";
import { buildCausticFrameObservation } from "../../packages/image/src/caustic.ts";
import { createNoisePairStream, nearestRankQuantile } from "../../packages/image/src/frame-null.ts";
import { refitBackgroundOnField } from "../../packages/image/src/background.ts";
import { causticFarRingGeometry, ringSignalCounts } from "../../packages/image/src/caustic-sweep.ts";
import { CAUSTIC_MC_SEED, CAUSTIC_MC_SEED_STRIDE, CAUSTIC_ROI_NULL_SEED_OFFSET } from "../../packages/image/src/thresholds.ts";

const width = 160;
const rect = { x0: 0, y0: 0, width: 32, height: 32 };
const roi = { x0: 64, y0: 64, width: 32, height: 32 };
const kept = new Set([0, 15, 31].flatMap((y) => [0, 15, 31].map((x) => y * width + x)));
const calibration = { pixelPitchUmX: 3.45, pixelPitchUmY: 3.45 };
const mapping = { swapXY: false, flipX: false, flipY: false, offsetXmm: 0, offsetYmm: 0, confirmed: true } as const;
const radiometry = {
  status: "linear",
  channel: "gray",
  bitDepth: 32,
  iccPresent: false,
  cameraLutKnown: true,
  detectorLinearityConfirmed: true,
  flatFieldStatus: "verified-negligible",
  source: "user",
} as const;

function makePixels(): Float32Array {
  const pixels = new Float32Array(width * width);
  const stream = createNoisePairStream(76543);
  const pair: [number, number] = [0, 0];
  for (let i = 0; i < pixels.length; i += 2) {
    stream.pair(pair);
    for (let j = 0; j < 2; j++) {
      const p = i + j;
      const x = p % width;
      const y = Math.floor(p / width);
      pixels[p] = 100 + 5000 * Math.exp(-((x - 79.5) ** 2 + (y - 79.5) ** 2) / 32) + 10 * pair[j];
    }
  }
  return pixels;
}

function observation(pixels: Float32Array, realizations?: number) {
  return buildCausticFrameObservation({
    decoded: { pixels, width, height: width, dtype: "float32" },
    frameId: "finite-ref-mask",
    zMm: 0,
    calibration,
    mapping,
    radiometry,
    background: { method: "rect-median", rects: [rect] },
    roi,
    ...(realizations === undefined ? {} : { nullModelOptions: { realizations } }),
  });
}

test("finite background reference pixels are preserved in the far-ring null", () => {
  const pixels = makePixels();
  for (let y = 0; y < 32; y++) {
    for (let x = 0; x < 32; x++) {
      if (!kept.has(y * width + x)) pixels[y * width + x] = NaN;
    }
  }
  const o = observation(pixels);
  assert.equal(o.noise.available, true);
  assert.ok(Math.abs(o.noise.sigmaBCounts - 8.968241427612304) <= 1e-12);
  assert.ok(Math.abs(o.signal.sumCounts - 504680.5241394043) <= 1e-8);

  const far = causticFarRingGeometry(roi, width, width);
  assert.ok(far !== null);
  const pair: [number, number] = [0, 0];
  const sums: number[] = [];
  for (let r = 0; r < 64; r++) {
    const stream = createNoisePairStream(
      (CAUSTIC_MC_SEED + CAUSTIC_ROI_NULL_SEED_OFFSET + Math.imul(r, CAUSTIC_MC_SEED_STRIDE)) >>> 0,
    );
    const field = new Float64Array(pixels.length);
    for (let i = 0; i < field.length; i += 2) {
      stream.pair(pair);
      field[i] = o.noise.sigmaBCounts * pair[0];
      field[i + 1] = o.noise.sigmaBCounts * pair[1];
    }
    for (let y = 0; y < 32; y++) {
      for (let x = 0; x < 32; x++) {
        if (!kept.has(y * width + x)) field[y * width + x] = NaN;
      }
    }
    const fit = refitBackgroundOnField(field, width, width, { method: "rect-median", rects: [rect] }, "float32");
    if (!fit.ok) assert.fail(`direct refit failed: ${fit.reason}`);
    sums.push(ringSignalCounts({ values: fit.corrected, width }, far!));
  }
  sums.sort((a, b) => a - b);
  const q = nearestRankQuantile(sums, 0.99);
  assert.ok(Math.abs(o.sweep.ringFarNullQ99Counts - 40199.286841725836) <= 1e-8);
  assert.ok(Math.abs(o.sweep.ringFarNullQ99Counts - q) <= 1e-8);
  assert.ok(Math.abs(o.sweep.ringFarNullQ99Counts - 6956.377393983917) > 1000);
  assert.ok(Math.abs(o.sweep.ringSensitivityFar! - 0.07965293867892924) <= 1e-12);
});

test("NaNs outside a fully finite background reference do not change its noise scale", () => {
  const finite = makePixels();
  const masked = finite.slice();
  const far = causticFarRingGeometry(roi, width, width);
  assert.ok(far !== null);
  for (let y = far!.outer.y0; y < far!.outer.y0 + far!.outer.height; y++) {
    for (let x = far!.outer.x0; x < far!.outer.x0 + far!.outer.width; x++) {
      const inInner = x >= far!.inner.x0 && x < far!.inner.x0 + far!.inner.width &&
        y >= far!.inner.y0 && y < far!.inner.y0 + far!.inner.height;
      const inReference = x >= rect.x0 && x < rect.x0 + rect.width &&
        y >= rect.y0 && y < rect.y0 + rect.height;
      if (!inInner && !inReference) masked[y * width + x] = NaN;
    }
  }
  assert.ok(masked.some(Number.isNaN));
  const finiteObservation = observation(finite, 2);
  const maskedObservation = observation(masked, 2);
  assert.equal(maskedObservation.noise.sigmaBCounts, finiteObservation.noise.sigmaBCounts);
});

test("an entirely non-finite frame is blocked instead of throwing", () => {
  const pixels = new Float32Array(width * width).fill(NaN);
  assert.equal(observation(pixels, 2).planeStatus, "blocked");
});

test("an undersized finite reference makes the frame noise model unavailable", () => {
  const pixels = makePixels();
  for (let y = 0; y < 32; y++) {
    for (let x = 0; x < 32; x++) {
      if (!kept.has(y * width + x)) pixels[y * width + x] = NaN;
    }
  }
  pixels[31 * width + 31] = NaN;
  const o = observation(pixels);
  // Eight finite reference pixels already degrade the observation's own
  // background fit, so the actually applied method "none" is handed on (as
  // specified for a degraded observation); the noise model is honestly
  // unavailable instead of pretending a measured rect-median.
  const background = (o as unknown as { background: { method: string; requestedMethod: string; degraded: boolean } }).background;
  assert.equal(background.requestedMethod, "rect-median");
  assert.equal(background.method, "none");
  assert.equal(background.degraded, true);
  assert.equal(o.noise.available, false);
  assert.ok(o.planeReasons.includes("noise-model-unavailable"));
  assert.notEqual(o.planeStatus, "usable");
});

import assert from "node:assert/strict";
import test from "node:test";

import { mulberry32, uniformOpen01 } from "../../packages/core/src/prng.ts";
import type { LabAxisMapping, RadiometryDescriptor } from "../../packages/caustic/src/contracts.ts";
import { estimateBackgroundNoise, type BackgroundRect } from "../../packages/image/src/background.ts";
import { buildCausticFrameObservation } from "../../packages/image/src/caustic.ts";
import { coverageSigmaOf, suggestCausticRoi } from "../../packages/image/src/caustic-roi.ts";
import type { ImageCalibration } from "../../packages/image/src/contracts.ts";
import { runRoiNullModel } from "../../packages/image/src/frame-null.ts";
import {
  CAUSTIC_ROI_COVERAGE_SIGMA,
  CAUSTIC_ROI_K,
  CAUSTIC_ROI_MIN_PIXELS,
  SUGGESTED_ROI_PADDING_PX,
} from "../../packages/image/src/thresholds.ts";

// Pack-1-Plan v6 section 3.1, oracles O-3.1a..f.
//
// The mandatory scenes of the plan, each built with the deterministic
// mulberry32 + Box-Muller generator of the repo's verification fixtures.
// Everything here goes through suggestCausticRoi; roi.ts (suggestRoi) is a
// separate, untouched path and is never called.

const MAPPING: LabAxisMapping = {
  swapXY: false,
  flipX: false,
  flipY: true,
  offsetXmm: 0,
  offsetYmm: 0,
  confirmed: true,
};

const RADIOMETRY: RadiometryDescriptor = {
  status: "linear",
  channel: "gray",
  bitDepth: 32,
  iccPresent: false,
  cameraLutKnown: true,
  detectorLinearityConfirmed: true,
  flatFieldStatus: "verified-negligible",
  source: "user",
};

const CALIBRATION: ImageCalibration = { pixelPitchUmX: 3.45, pixelPitchUmY: 3.45 };

function gaussStream(seed: number): () => number {
  const next = mulberry32(seed);
  let spare: number | null = null;
  return () => {
    if (spare !== null) {
      const value = spare;
      spare = null;
      return value;
    }
    const u1 = 1 - uniformOpen01(next);
    const u2 = uniformOpen01(next);
    const radius = Math.sqrt(-2 * Math.log(u1));
    const angle = 2 * Math.PI * u2;
    spare = radius * Math.sin(angle);
    return radius * Math.cos(angle);
  };
}

type Frame = { values: Float32Array; width: number; height: number };

function buildFrame(
  width: number,
  height: number,
  sigmaB: number,
  seed: number,
  model: (x: number, y: number) => number,
): Frame {
  const gauss = sigmaB > 0 ? gaussStream(seed) : () => 0;
  const values = new Float32Array(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) values[y * width + x] = model(x, y) + sigmaB * gauss();
  }
  return { values, width, height };
}

const lobe = (cx: number, cy: number, sigma: number, amplitude: number) =>
  (x: number, y: number): number =>
    amplitude * Math.exp(-((x - cx) ** 2 + (y - cy) ** 2) / (2 * sigma * sigma));

/** The documented rim reference of a full frame, as the caustic entry uses it. */
function rimRects(width: number, height: number): BackgroundRect[] {
  const thickness = Math.max(1, Math.round(0.05 * Math.min(width, height)));
  return [
    { x0: 0, y0: 0, width, height: thickness },
    { x0: 0, y0: height - thickness, width, height: thickness },
    { x0: 0, y0: thickness, width: thickness, height: height - 2 * thickness },
    { x0: width - thickness, y0: thickness, width: thickness, height: height - 2 * thickness },
  ];
}

function measureNoise(frame: Frame): { sigmaCounts: number; scaleSource: "mad" | "iqr" | "floor" | "zero" } {
  const estimate = estimateBackgroundNoise(
    { pixels: frame.values as unknown as number[], width: frame.width, height: frame.height, dtype: "float32" },
    rimRects(frame.width, frame.height),
  );
  return { sigmaCounts: estimate.sigmaCounts, scaleSource: estimate.scaleSource };
}

function suggest(frame: Frame) {
  const noise = measureNoise(frame);
  return suggestCausticRoi(
    { values: frame.values as unknown as Float64Array, width: frame.width, height: frame.height },
    noise.sigmaCounts,
    noise.scaleSource,
    { mapping: MAPPING },
  );
}

const rectContains = (rect: BackgroundRect, x: number, y: number): boolean =>
  x >= rect.x0 && x < rect.x0 + rect.width && y >= rect.y0 && y < rect.y0 + rect.height;

test("O-3.1a a two-lobe beam 8 sigma apart puts BOTH lobes in the union", () => {
  // 8 sigma separation, equal amplitude, SNR 50. The frame is wide enough for
  // the padded box to stay unclamped, so the coverage claim is about the
  // suggestion and not about the sensor edge.
  const sigma = 8;
  const amplitude = 1000;
  const sigmaB = amplitude / 50;
  const separation = 8 * sigma;
  const leftX = 200 - separation / 2;
  const rightX = 200 + separation / 2;
  const frame = buildFrame(400, 200, sigmaB, 1111, (x, y) => lobe(leftX, 100, sigma, amplitude)(x, y) + lobe(rightX, 100, sigma, amplitude)(x, y));

  const suggestion = suggest(frame);
  assert.notEqual(suggestion, null);
  const result = suggestion as NonNullable<typeof suggestion>;
  // At least one significant component per lobe. It can be more than two: with
  // the family-wise threshold at zero (see the null test below) a noise-notched
  // crest splits into neighbouring components, and the UNION is what the ROI is
  // built from, not the component count.
  assert.ok(result.components.significantCount >= 2, `components ${result.components.significantCount}`);
  assert.equal(result.roi.unionComponentCount, result.components.significantCount);
  assert.equal(result.roi.source, "suggested-union");
  // Both lobe centres inside the box, with room around them.
  assert.equal(rectContains(result.roi.rect, leftX, 100), true);
  assert.equal(rectContains(result.roi.rect, rightX, 100), true);
  assert.equal(result.roi.clampedX, false);
  assert.equal(result.roi.clampedY, false);
  // The box reaches 4 sigma of the UNION's own moments, which are far wider
  // than a single lobe's: the union sigma is sqrt(sigma^2 + (separation/2)^2).
  assert.ok(result.roi.coverageSigmaX >= CAUSTIC_ROI_COVERAGE_SIGMA - 1e-9, `coverage ${result.roi.coverageSigmaX}`);
  assert.ok(result.roi.coverageSigmaY >= CAUSTIC_ROI_COVERAGE_SIGMA - 1e-9, `coverage ${result.roi.coverageSigmaY}`);
  const unionSigma = Math.sqrt(sigma * sigma + (separation / 2) ** 2);
  assert.ok(result.roi.rect.width >= 2 * CAUSTIC_ROI_COVERAGE_SIGMA * unionSigma * 0.9, `width ${result.roi.rect.width}`);
});

test("O-3.1b a ring enters the union whole, with no gap", () => {
  const radius = 20;
  const amplitude = 1000;
  const sigmaB = amplitude / 50;
  const frame = buildFrame(160, 160, sigmaB, 2222, (x, y) => {
    const r = Math.hypot(x - 79.5, y - 79.5);
    return Math.abs(r - radius) <= 2 ? amplitude : 0;
  });

  const suggestion = suggest(frame);
  assert.notEqual(suggestion, null);
  const result = suggestion as NonNullable<typeof suggestion>;
  // An annulus is ONE 4-connected component; the union is the ring itself.
  assert.equal(result.components.significantCount, 1);
  // The union bounding box spans the whole ring diameter, not a segment of it.
  assert.ok(result.components.unionRect.width >= 2 * radius, `union width ${result.components.unionRect.width}`);
  assert.ok(result.components.unionRect.height >= 2 * radius, `union height ${result.components.unionRect.height}`);
  // Every quadrant of the ring is inside the padded box.
  for (const angle of [0, Math.PI / 2, Math.PI, (3 * Math.PI) / 2, Math.PI / 4]) {
    const x = Math.round(79.5 + radius * Math.cos(angle));
    const y = Math.round(79.5 + radius * Math.sin(angle));
    assert.equal(rectContains(result.roi.rect, x, y), true, `ring point at ${angle}`);
  }
  assert.ok(result.roi.coverageSigmaX >= CAUSTIC_ROI_COVERAGE_SIGMA - 1e-9);
});

test("O-3.1c a 5 percent side lobe at 6 sigma is captured at SNR 50 and may be missed at SNR 20", () => {
  const sigma = 8;
  const amplitude = 1000;
  const lobeX = 120 + 6 * sigma;
  const scene = (sigmaB: number, seed: number): Frame =>
    buildFrame(240, 200, sigmaB, seed, (x, y) => lobe(120, 100, sigma, amplitude)(x, y) + lobe(lobeX, 100, sigma, 0.05 * amplitude)(x, y));

  const atSnr50 = suggest(scene(amplitude / 50, 3333));
  assert.notEqual(atSnr50, null);
  const good = atSnr50 as NonNullable<typeof atSnr50>;
  // The side lobe's own peak sits at 2.5 sigma_B, just under the k = 3 mask
  // threshold, so what enters the mask is its noise-lifted crest. That is
  // enough: the union grows to cover the lobe centre.
  assert.ok(good.components.significantCount >= 2, `components ${good.components.significantCount}`);
  assert.equal(rectContains(good.roi.rect, lobeX, 100), true);

  const atSnr20 = suggest(scene(amplitude / 20, 3333));
  assert.notEqual(atSnr20, null);
  const marginal = atSnr20 as NonNullable<typeof atSnr20>;
  // The plan allows the lobe to be missing here, and it is: at SNR 20 the
  // lobe peak is one sigma_B and never reaches the mask.
  assert.equal(rectContains(marginal.roi.rect, lobeX, 100), false);
  assert.equal(marginal.components.significantCount, 1);

  // The plan requires the sweep to answer `review` for the missed lobe. Ring A
  // alone could not: it reaches only 4.8 sigma of a 4 sigma box, while the lobe
  // sits at 6 sigma - outside both sweep windows. Ring B (I-06) reaches 2.5x
  // the ROI and does see it; measured 22 366 counts against a 15 621 count
  // family-wise threshold.
  const observation = buildCausticFrameObservation({
    decoded: { pixels: scene(amplitude / 20, 3333).values, width: 240, height: 200, dtype: "float32" },
    frameId: "side-lobe-snr20",
    zMm: 0,
    calibration: CALIBRATION,
    mapping: MAPPING,
    radiometry: RADIOMETRY,
    background: { method: "none" },
    roi: "auto",
  });
  assert.equal(rectContains(observation.roi.rect, lobeX, 100), false);
  assert.ok(observation.sweep.reasons.includes("outer-signal-far"), observation.sweep.reasons.join(","));
  assert.equal(observation.sweep.outerExcess, true);
  assert.equal(observation.sweep.status, "review");
  // Ring A stays silent on it, which is exactly why the second ring exists.
  assert.equal(observation.sweep.reasons.includes("outer-signal-near"), false);
});

test("O-3.1d a single hot pixel at 50 sigma_B never enters the union", () => {
  const sigma = 8;
  const amplitude = 1000;
  const sigmaB = amplitude / 50;
  const frame = buildFrame(200, 200, sigmaB, 4444, (x, y) => {
    const beam = lobe(99.5, 99.5, sigma, amplitude)(x, y);
    return x === 30 && y === 30 ? beam + 50 * sigmaB : beam;
  });

  const suggestion = suggest(frame);
  assert.notEqual(suggestion, null);
  const result = suggestion as NonNullable<typeof suggestion>;
  // The hot pixel is a one-pixel component; the minimum size drops it before
  // the significance test ever sees it.
  assert.equal(result.components.significantCount, 1);
  assert.ok(result.components.droppedSmallCount >= 1);
  assert.equal(result.components.list.every((component) => component.pixelCount >= CAUSTIC_ROI_MIN_PIXELS), true);
  assert.equal(rectContains(result.roi.rect, 30, 30), false);
  // The kept component is the beam, not the spike.
  assert.equal(rectContains(result.roi.rect, 99, 99), true);
});

test("O-3.1e a pure noise frame yields no suggestion, and the frame is never usable", () => {
  const frame = buildFrame(200, 200, 20, 5555, () => 0);
  assert.equal(suggest(frame), null);

  const observation = buildCausticFrameObservation({
    decoded: { pixels: frame.values, width: frame.width, height: frame.height, dtype: "float32" },
    frameId: "pure-noise",
    zMm: 0,
    calibration: CALIBRATION,
    mapping: MAPPING,
    radiometry: RADIOMETRY,
    background: { method: "none" },
    roi: "auto",
  });
  // The fallback is the full frame and it is named as such.
  assert.equal(observation.roi.source, "full-frame");
  assert.ok(observation.planeReasons.includes("roi-auto-fallback"));
  // The plan caps a missing suggestion at `review`. This frame lands lower -
  // `blocked` - because pure noise has no covariance at all
  // (background_dominated), which is an independent and stricter axis. Stated
  // here so the difference is a recorded decision, not a surprise.
  assert.equal(observation.planeStatus, "blocked");
  assert.ok(observation.planeReasons.includes("background-dominated"));
  assert.notEqual(observation.planeStatus, "usable");
});

test("O-3.1f a beam against the sensor edge reports the clamp and is not usable", () => {
  const sigma = 10;
  const amplitude = 1000;
  const frame = buildFrame(200, 200, amplitude / 50, 6666, lobe(12, 99.5, sigma, amplitude));

  const suggestion = suggest(frame);
  assert.notEqual(suggestion, null);
  const result = suggestion as NonNullable<typeof suggestion>;
  assert.equal(result.roi.clampedX, true);
  assert.equal(result.roi.rect.x0, 0);

  const observation = buildCausticFrameObservation({
    decoded: { pixels: frame.values, width: frame.width, height: frame.height, dtype: "float32" },
    frameId: "edge-lobe",
    zMm: 0,
    calibration: CALIBRATION,
    mapping: MAPPING,
    radiometry: RADIOMETRY,
    background: { method: "none" },
    roi: "auto",
  });
  assert.equal(observation.roi.clampedX, true);
  assert.ok(observation.planeReasons.includes("roi-clamped"));
  assert.notEqual(observation.planeStatus, "usable");
});

test("the union path refuses to propose without a measured noise scale", () => {
  const frame = buildFrame(120, 120, 20, 7777, lobe(59.5, 59.5, 8, 1000));
  for (const scaleSource of ["floor", "zero"] as const) {
    assert.equal(
      suggestCausticRoi({ values: frame.values as unknown as Float64Array, width: frame.width, height: frame.height }, 20, scaleSource, {
        mapping: MAPPING,
      }),
      null,
    );
  }
  // And a zero sigma is not a threshold either.
  assert.equal(
    suggestCausticRoi({ values: frame.values as unknown as Float64Array, width: frame.width, height: frame.height }, 0, "mad", {
      mapping: MAPPING,
    }),
    null,
  );
});

test("F-2 the family-wise component threshold is analytic at the shipped setting and drawn below it", () => {
  // At k >= 3 with a 4-pixel minimum the drawn threshold is measurably ZERO on
  // every frame size: pure N(0, sigma_B^2) noise puts four pixels above
  // 3 sigma_B into one 4-connected component of order 1e-6 times per megapixel
  // frame, so no component survives the size filter in any of the 64 null
  // frames. It is therefore set analytically and the 64 full-resolution frames
  // are not drawn at all (measured 16.9 s saved on a 2048^2 frame). The size
  // filter is what does the family-wise work.
  const nullModel = runRoiNullModel({
    width: 200,
    height: 200,
    sigmaBCounts: 20,
    scaleSource: "mad",
    components: true,
  });
  assert.equal(nullModel.available, true);
  assert.equal(nullModel.componentNullSkipped, true);
  assert.equal(nullModel.componentTauCounts, 0);
  assert.equal(nullModel.realizations, 0);
  assert.equal(CAUSTIC_ROI_K, 3);
  assert.equal(CAUSTIC_ROI_MIN_PIXELS, 4);

  // Below the shipped setting the threshold is genuinely non-zero and the
  // drawn path runs unchanged - the standing witness that the machinery works
  // rather than being inert by construction.
  const relaxed = runRoiNullModel({
    width: 200,
    height: 200,
    sigmaBCounts: 20,
    scaleSource: "mad",
    components: true,
    k: 1,
    minPixels: 4,
  });
  assert.equal(relaxed.componentNullSkipped, false);
  assert.equal(relaxed.realizations, 64);
  assert.ok((relaxed.componentTauCounts as number) > 0, `relaxed tau ${relaxed.componentTauCounts}`);
  // A smaller minimum size also keeps the drawn path.
  const smallComponents = runRoiNullModel({
    width: 200,
    height: 200,
    sigmaBCounts: 20,
    scaleSource: "mad",
    components: true,
    k: 3,
    minPixels: 1,
  });
  assert.equal(smallComponents.componentNullSkipped, false);
  assert.ok((smallComponents.componentTauCounts as number) > 0, `tau ${smallComponents.componentTauCounts}`);

  // A precomputed threshold is honoured instead of re-running the null, and a
  // threshold above every component signal means no proposal at all.
  const frame = buildFrame(160, 160, 20, 8888, lobe(79.5, 79.5, 8, 1000));
  const noise = measureNoise(frame);
  assert.equal(
    suggestCausticRoi({ values: frame.values as unknown as Float64Array, width: frame.width, height: frame.height }, noise.sigmaCounts, noise.scaleSource, {
      mapping: MAPPING,
      tauSignalCounts: Number.MAX_VALUE,
    }),
    null,
  );
});

test("coverage is reported per LABORATORY axis and follows the mapping", () => {
  const rect: BackgroundRect = { x0: 0, y0: 0, width: 80, height: 40 };
  const straight = coverageSigmaOf(rect, 10, 2, MAPPING);
  assert.ok(Math.abs(straight.coverageSigmaX - 4) < 1e-12, `${straight.coverageSigmaX}`);
  assert.ok(Math.abs(straight.coverageSigmaY - 10) < 1e-12, `${straight.coverageSigmaY}`);
  // With a swap the laboratory X coverage is measured on the image ROWS and the
  // laboratory Y coverage on the image columns - the two numbers exchange.
  const swapped = coverageSigmaOf(rect, 10, 2, { ...MAPPING, swapXY: true });
  assert.ok(Math.abs(swapped.coverageSigmaX - 10) < 1e-12, `${swapped.coverageSigmaX}`);
  assert.ok(Math.abs(swapped.coverageSigmaY - 4) < 1e-12, `${swapped.coverageSigmaY}`);
  // An unmeasurable sigma leaves the coverage undeterminable, never a default.
  assert.equal(Number.isNaN(coverageSigmaOf(rect, null, 5, MAPPING).coverageSigmaX), true);
});

test("the minimum padding of the union box is the documented border", () => {
  // A tiny compact source: the union box is the component plus the base border
  // on every side, before the coverage loop asks for more.
  const amplitude = 1000;
  const sigmaB = amplitude / 50;
  const frame = buildFrame(120, 120, sigmaB, 9999, lobe(59.5, 59.5, 1.5, amplitude));
  const suggestion = suggest(frame);
  assert.notEqual(suggestion, null);
  const result = suggestion as NonNullable<typeof suggestion>;
  assert.ok(
    result.roi.rect.width >= result.components.unionRect.width + 2 * SUGGESTED_ROI_PADDING_PX,
    `width ${result.roi.rect.width} vs union ${result.components.unionRect.width}`,
  );
});

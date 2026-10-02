import assert from "node:assert/strict";
import test from "node:test";

import type { LabAxisMapping } from "../../packages/caustic/src/contracts.ts";
import { buildCausticFrameObservation } from "../../packages/image/src/caustic.ts";
import { buildFrameNullModel, createNoisePairStream } from "../../packages/image/src/frame-null.ts";
import type { ImageCalibration } from "../../packages/image/src/contracts.ts";

const mapping: LabAxisMapping = {
  swapXY: false,
  flipX: false,
  flipY: false,
  offsetXmm: 0,
  offsetYmm: 0,
  confirmed: true,
};
const calibration: ImageCalibration = { pixelPitchUmX: 3.45, pixelPitchUmY: 3.45 };
const radiometry = {
  status: "linear" as const,
  channel: "gray" as const,
  bitDepth: 32,
  iccPresent: false,
  cameraLutKnown: true,
  detectorLinearityConfirmed: true,
  flatFieldStatus: "verified-negligible" as const,
  source: "user" as const,
};

function counterexampleObservation(
  amplitude: number,
  options: { width?: number; sigmaPx?: number; nanAtRoiCorner?: boolean } = {},
) {
  const width = options.width ?? 160;
  const sigmaPx = options.sigmaPx ?? 8;
  const centre = (width - 1) / 2;
  const roiSize = 6 * sigmaPx;
  const roi = {
    x0: Math.round(centre - roiSize / 2),
    y0: Math.round(centre - roiSize / 2),
    width: roiSize,
    height: roiSize,
  };
  const pixels = new Float32Array(width * width);
  const stream = createNoisePairStream(90210);
  const pair: [number, number] = [0, 0];
  for (let i = 0; i < pixels.length; i += 2) {
    stream.pair(pair);
    for (let j = 0; j < 2; j += 1) {
      const p = i + j;
      const x = p % width;
      const y = Math.floor(p / width);
      pixels[p] = amplitude * Math.exp(-((x - centre) ** 2 + (y - centre) ** 2) / (2 * sigmaPx * sigmaPx)) + 20 * pair[j];
    }
  }
  if (options.nanAtRoiCorner) pixels[roi.y0 * width + roi.x0] = Number.NaN;
  return buildCausticFrameObservation({
    decoded: { pixels, width, height: width, dtype: "float32" },
    frameId: String(amplitude),
    zMm: 0,
    calibration,
    mapping,
    radiometry,
    background: { method: "none" },
    roi,
  });
}

test("paired near-ring null includes the clean-profile model error for high-signal counterexamples", () => {
  const cases = [
    { amplitude: 1e5, residualZ: 1.520999, nullQ95Z: 2.067554 },
    { amplitude: 1e7, residualZ: 1.342591, nullQ95Z: 1.384538 },
  ];
  for (const expected of cases) {
    const observation = counterexampleObservation(expected.amplitude);
    assert.ok(Number.isFinite(observation.sweep.nearWidthResidualZ));
    assert.ok(Number.isFinite(observation.sweep.nearWidthNullQ95Z));
    assert.ok(Math.abs(observation.sweep.nearWidthResidualZ! - expected.residualZ) <= 1e-5);
    assert.ok(Math.abs(observation.sweep.nearWidthNullQ95Z! - expected.nullQ95Z) <= 1e-5);
    assert.equal(observation.planeReasons.includes("outer-signal-near"), false);
  }
});

function syntheticFrame() {
  const width = 96;
  const values = new Float64Array(width * width);
  for (let y = 0; y < width; y += 1) {
    for (let x = 0; x < width; x += 1) {
      values[y * width + x] = 1000 * Math.exp(-((x - 47.5) ** 2 + (y - 47.5) ** 2) / 128);
    }
  }
  return { values, width, height: width };
}

function nullRequest(background?: { applied: { method: "none" } | { method: "rect-median"; rects: { x0: number; y0: number; width: number; height: number }[] }; dtype: "float32"; referencePixels?: ArrayLike<number> }) {
  const corrected = syntheticFrame();
  return {
    corrected,
    baseRect: { x0: 24, y0: 24, width: 48, height: 48 },
    expansions: [{ label: "outer", sizeFactor: 1.5, rect: { x0: 12, y0: 12, width: 72, height: 72 } }],
    sigmaBCounts: 20,
    scaleSource: "mad" as const,
    calibration,
    mapping,
    sigmaMinPx: 8,
    ...(background !== undefined ? { background: { ...background, referencePixels: corrected.values } } : {}),
  };
}

test("paired branch does not alter other frame-null results with no background or rect-median refit", () => {
  const backgrounds = [
    undefined,
    {
      applied: {
        method: "rect-median" as const,
        rects: [{ x0: 0, y0: 0, width: 96, height: 96 }],
      },
      dtype: "float32" as const,
    },
  ];
  for (const background of backgrounds) {
    const request = nullRequest(background);
    const withoutPair = buildFrameNullModel(request);
    const withPair = buildFrameNullModel({ ...request, pairedWindow: { x0: 16, y0: 16, width: 64, height: 64 } });
    const { pairedNearRing: _pairedNearRing, ...otherResults } = withPair;
    assert.deepEqual(otherResults, withoutPair);
  }
});

test("a valid clean-profile frame yields a finite available paired null", () => {
  const request = nullRequest();
  const result = buildFrameNullModel({ ...request, pairedWindow: { x0: 16, y0: 16, width: 64, height: 64 } });
  assert.equal(result.available, true);
  assert.equal(result.pairedNearRing?.available, true);
  assert.ok(Number.isFinite(result.pairedNearRing?.scaleMm2X));
  assert.ok(Number.isFinite(result.pairedNearRing?.scaleMm2Y));
  assert.ok(Number.isFinite(result.pairedNearRing?.zQ95));
});

test("a single NaN in the ROI does not make the paired near-ring null unavailable", () => {
  const observation = counterexampleObservation(1e7, { nanAtRoiCorner: true });
  assert.ok(Number.isFinite(observation.sweep.nearWidthResidualZ));
  assert.ok(Number.isFinite(observation.sweep.nearWidthNullQ95Z));
  assert.equal(observation.planeReasons.includes("ring-gate-unavailable"), false);
  assert.equal(observation.planeReasons.includes("outer-signal-near"), false);
});

test("a single NaN in the ROI keeps the decimated paired near-ring null available", () => {
  const observation = counterexampleObservation(1e5, { width: 320, sigmaPx: 24, nanAtRoiCorner: true });
  assert.ok(observation.noise.decimationFactor! > 1);
  assert.ok(Number.isFinite(observation.sweep.nearWidthResidualZ));
  assert.ok(Number.isFinite(observation.sweep.nearWidthNullQ95Z));
  assert.equal(observation.planeReasons.includes("ring-gate-unavailable"), false);
});

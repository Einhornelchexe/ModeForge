import assert from "node:assert/strict";
import test from "node:test";

import type { LabAxisMapping } from "../../packages/caustic/src/contracts.ts";
import type { BackgroundRect } from "../../packages/image/src/background.ts";
import { expectedProfileWidthChange as sweepPrediction } from "../../packages/image/src/caustic-sweep.ts";
import {
  cleanProfileModel,
  expectedProfileWidthChange as frameNullPrediction,
  sampleCleanProfile,
} from "../../packages/image/src/frame-null.ts";
import type { ImageCalibration } from "../../packages/image/src/contracts.ts";
import { computeRectMoments } from "../../packages/image/src/moments.ts";

function gaussianFrame(
  width: number,
  height: number,
  centreX: number,
  centreY: number,
  covXx: number,
  covYy: number,
  covXy: number,
): Float64Array {
  const determinant = covXx * covYy - covXy * covXy;
  const values = new Float64Array(width * height);
  for (let y = 0; y < height; y += 1) {
    const dy = y - centreY;
    for (let x = 0; x < width; x += 1) {
      const dx = x - centreX;
      const quadratic = (dx * dx * covYy - 2 * dx * dy * covXy + dy * dy * covXx) / determinant;
      values[y * width + x] = Math.exp(-0.5 * quadratic);
    }
  }
  return values;
}

function centredRect(centre: number, size: number): number {
  return Math.round(centre - (size - 1) / 2);
}

const mapping: LabAxisMapping = {
  swapXY: true,
  flipX: false,
  flipY: true,
  offsetXmm: 0,
  offsetYmm: 0,
  confirmed: true,
};

const scenarios = [
  { centreX: 47.5, centreY: 47.5, xx: 36, yy: 36, xy: 0, sizeX: 36, sizeY: 36, outerX: 60, outerY: 60 },
  { centreX: 43.25, centreY: 51.75, xx: 81, yy: 36, xy: 18, sizeX: 54, sizeY: 36, outerX: 72, outerY: 56 },
  { centreX: 51.2, centreY: 43.7, xx: 49, yy: 100, xy: -14, sizeX: 42, sizeY: 60, outerX: 56, outerY: 80 },
];

test("frame-null clean-profile prediction is bit-identical to the sweep prediction", () => {
  for (const scenario of scenarios) {
    const width = 96;
    const height = 96;
    const { centreX, centreY, xx, yy, xy, sizeX, sizeY, outerX, outerY } = scenario;
    const corrected = {
      values: gaussianFrame(width, height, centreX, centreY, xx, yy, xy),
      width,
      height,
    };
    const baseRect: BackgroundRect = {
      x0: centredRect(centreX, sizeX),
      y0: centredRect(centreY, sizeY),
      width: sizeX,
      height: sizeY,
    };
    const outerRect: BackgroundRect = {
      x0: centredRect(centreX, outerX),
      y0: centredRect(centreY, outerY),
      width: outerX,
      height: outerY,
    };
    const baseMoments = computeRectMoments(corrected, baseRect);
    assert.equal(baseMoments.valid, true);
    const calibration: ImageCalibration = { pixelPitchUmX: 3.45, pixelPitchUmY: 5.2 };
    const input = { baseMoments, baseRect, outerRect, calibration, mapping };

    assert.deepEqual(frameNullPrediction(input), sweepPrediction(input));

    const model = cleanProfileModel(baseMoments, baseRect);
    assert.notEqual(model, null);
    const localBase: BackgroundRect = { x0: 0, y0: 0, width: baseRect.width, height: baseRect.height };
    const sampledMoments = computeRectMoments(
      sampleCleanProfile(baseRect, model!),
      localBase,
    );
    assert.equal(sampledMoments.valid, true);
    const covarianceScale = Math.max(
      Math.abs(baseMoments.covXxPx2!),
      Math.abs(baseMoments.covYyPx2!),
      1e-30,
    );
    for (const [measured, predicted] of [
      [baseMoments.covXxPx2, sampledMoments.covXxPx2],
      [baseMoments.covYyPx2, sampledMoments.covYyPx2],
      [baseMoments.covXyPx2, sampledMoments.covXyPx2],
    ]) {
      assert.notEqual(measured, null);
      assert.notEqual(predicted, null);
      // Sanity only: three fixed-point steps undo the base-window truncation to
      // well below the percent level, not to machine precision.
      assert.ok(Math.abs(measured! - predicted!) / covarianceScale < 1e-4);
    }
  }
});

test("clean-profile helpers return null for invalid moments and an uncontained base window", () => {
  const invalid = computeRectMoments(
    { values: new Float64Array(16), width: 4, height: 4 },
    { x0: 0, y0: 0, width: 4, height: 4 },
  );
  const baseRect: BackgroundRect = { x0: 20, y0: 20, width: 20, height: 20 };
  const outerRect: BackgroundRect = { x0: 0, y0: 0, width: 96, height: 96 };
  const calibration: ImageCalibration = { pixelPitchUmX: 3.45, pixelPitchUmY: 5.2 };
  assert.equal(cleanProfileModel(invalid, baseRect), null);
  assert.equal(
    frameNullPrediction({ baseMoments: invalid, baseRect, outerRect, calibration, mapping }),
    null,
  );
  assert.equal(
    sweepPrediction({ baseMoments: invalid, baseRect, outerRect, calibration, mapping }),
    null,
  );

  const corrected = { values: gaussianFrame(96, 96, 47.5, 47.5, 36, 36, 0), width: 96, height: 96 };
  const validMoments = computeRectMoments(corrected, baseRect);
  const tooSmallOuter: BackgroundRect = { x0: 30, y0: 30, width: 24, height: 24 };
  assert.notEqual(cleanProfileModel(validMoments, baseRect), null);
  const outsideInput = { baseMoments: validMoments, baseRect, outerRect: tooSmallOuter, calibration, mapping };
  assert.equal(frameNullPrediction(outsideInput), null);
  assert.equal(sweepPrediction(outsideInput), null);
});

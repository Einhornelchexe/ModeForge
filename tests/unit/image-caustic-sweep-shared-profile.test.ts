import assert from "node:assert/strict";
import test from "node:test";

import type { LabAxisMapping } from "../../packages/caustic/src/contracts.ts";
import type { BackgroundRect } from "../../packages/image/src/background.ts";
import { expectedProfileWidthChange as sweepPrediction } from "../../packages/image/src/caustic-sweep.ts";
import { expectedProfileWidthChange as frameNullPrediction } from "../../packages/image/src/frame-null.ts";
import type { ImageCalibration } from "../../packages/image/src/contracts.ts";
import { computeRectMoments } from "../../packages/image/src/moments.ts";

function gaussianFrame(width: number, height: number, centre: number, sigma: number): Float64Array {
  const values = new Float64Array(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const dx = x - centre;
      const dy = y - centre;
      values[y * width + x] = Math.exp(-(dx * dx + dy * dy) / (2 * sigma * sigma));
    }
  }
  return values;
}

test("sweep re-exports the shared profile prediction and predicts finite Gaussian width changes", () => {
  assert.equal(sweepPrediction, frameNullPrediction);

  const width = 96;
  const corrected = { values: gaussianFrame(width, width, 47.5, 7), width, height: width };
  const baseRect: BackgroundRect = { x0: 28, y0: 28, width: 40, height: 40 };
  const outerRect: BackgroundRect = { x0: 24, y0: 24, width: 48, height: 48 };
  const baseMoments = computeRectMoments(corrected, baseRect);
  assert.equal(baseMoments.valid, true);

  const mapping: LabAxisMapping = {
    swapXY: false,
    flipX: false,
    flipY: false,
    offsetXmm: 0,
    offsetYmm: 0,
    confirmed: true,
  };
  const calibration: ImageCalibration = { pixelPitchUmX: 3.45, pixelPitchUmY: 3.45 };
  const prediction = sweepPrediction({ baseMoments, baseRect, outerRect, calibration, mapping });
  assert.notEqual(prediction, null);
  assert.ok(Number.isFinite(prediction!.dxMm2));
  assert.ok(Number.isFinite(prediction!.dyMm2));
});

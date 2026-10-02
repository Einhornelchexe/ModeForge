import assert from "node:assert/strict";
import test from "node:test";

import type { LabAxisMapping } from "../../packages/caustic/src/contracts.ts";
import type { BackgroundRect } from "../../packages/image/src/background.ts";
import {
  buildFrameNullModel,
  runRoiNullModel,
  type NullModelBackground,
} from "../../packages/image/src/frame-null.ts";
import type { ImageCalibration } from "../../packages/image/src/contracts.ts";

const width = 48;
const height = 48;
const referenceRect: BackgroundRect = { x0: 0, y0: 0, width: 4, height: 4 };
const fullRect: BackgroundRect = { x0: 0, y0: 0, width, height };
const calibration: ImageCalibration = { pixelPitchUmX: 1, pixelPitchUmY: 1 };
const mapping: LabAxisMapping = {
  swapXY: false,
  flipX: false,
  flipY: false,
  offsetXmm: 0,
  offsetYmm: 0,
  confirmed: true,
};
const frame = Float64Array.from({ length: width * height }, (_, index) => {
  const x = index % width;
  const y = Math.floor(index / width);
  const dx = x - (width - 1) / 2;
  const dy = y - (height - 1) / 2;
  return 100 * Math.exp(-(dx * dx + dy * dy) / (2 * 7 * 7));
});
const finiteReference = Float64Array.from(frame);

function referenceWithFiniteCount(count: number): Float64Array {
  const pixels = Float64Array.from(frame);
  for (let y = referenceRect.y0; y < referenceRect.y0 + referenceRect.height; y += 1) {
    for (let x = referenceRect.x0; x < referenceRect.x0 + referenceRect.width; x += 1) {
      pixels[y * width + x] = Number.NaN;
    }
  }
  const sampleOffsets = [
    [0, 0],
    [3, 0],
    [0, 3],
    [3, 3],
    [1, 0],
    [2, 0],
    [0, 1],
    [3, 2],
    [2, 3],
  ];
  const referenceIndices = sampleOffsets.map(
    ([x, y]) => (referenceRect.y0 + y) * width + referenceRect.x0 + x,
  );
  for (const index of referenceIndices.slice(0, count)) pixels[index] = frame[index];
  return pixels;
}

function background(method: "rect-median" | "robust-plane", referencePixels?: ArrayLike<number>): NullModelBackground {
  return {
    applied: { method, rects: [referenceRect] },
    dtype: "float32",
    ...(referencePixels === undefined ? {} : { referencePixels }),
  };
}

function frameNull(method: "rect-median" | "robust-plane", referencePixels?: ArrayLike<number>) {
  return buildFrameNullModel({
    corrected: { values: frame, width, height },
    baseRect: fullRect,
    sigmaBCounts: 1,
    scaleSource: "mad",
    calibration,
    mapping,
    sigmaMinPx: 7,
    background: background(method, referencePixels),
    realizations: 4,
    seed: 0x12345678,
  });
}

function roiNull(method: "rect-median" | "robust-plane", referencePixels?: ArrayLike<number>) {
  return runRoiNullModel({
    width,
    height,
    sigmaBCounts: 1,
    scaleSource: "mad",
    components: false,
    ring: {
      outer: fullRect,
      inner: { x0: 8, y0: 8, width: 32, height: 32 },
    },
    background: background(method, referencePixels),
    realizations: 4,
    seed: 0x12345678,
  });
}

for (const method of ["rect-median", "robust-plane"] as const) {
  test(`${method}: fully finite observation reference pixels preserve both null outputs`, () => {
    assert.deepEqual(frameNull(method, finiteReference), frameNull(method));
    assert.deepEqual(roiNull(method, finiteReference), roiNull(method));
  });

  test(`${method}: finite reference sample count controls null availability`, () => {
    const eight = referenceWithFiniteCount(8);
    const nine = referenceWithFiniteCount(9);

    const frameEight = frameNull(method, eight);
    assert.equal(frameEight.available, false);
    assert.ok(frameEight.reasons.includes("noise-model-insufficient-reference-samples"));
    const roiEight = roiNull(method, eight);
    assert.equal(roiEight.available, false);
    assert.equal(roiEight.unavailableReason, "insufficient-reference-samples");

    // Nine finite samples pass the plan. A robust plane refitted on nine
    // pure-noise samples can still lose draws (noise-model-realizations-low),
    // which is an honest unavailability, not a reference-count refusal.
    const frameNine = frameNull(method, nine);
    assert.ok(!frameNine.reasons.includes("noise-model-insufficient-reference-samples"));
    if (method === "rect-median") assert.equal(frameNine.available, true);
    assert.equal(roiNull(method, nine).available, true);
  });

  test(`${method}: masked reference pixels change results deterministically`, () => {
    const masked = referenceWithFiniteCount(9);
    const withoutMaskFrame = frameNull(method);
    const withMaskFrame = frameNull(method, masked);
    assert.notDeepEqual(withMaskFrame, withoutMaskFrame);
    assert.deepEqual(frameNull(method, masked), withMaskFrame);

    const withoutMaskRoi = roiNull(method);
    const withMaskRoi = roiNull(method, masked);
    assert.notDeepEqual(withMaskRoi, withoutMaskRoi);
    assert.deepEqual(roiNull(method, masked), withMaskRoi);
  });
}

test("robust-plane: nine finite reference pixels in one row are singular", () => {
  const oneRow = Float64Array.from(frame);
  for (let y = referenceRect.y0; y < referenceRect.y0 + referenceRect.height; y += 1) {
    for (let x = referenceRect.x0; x < referenceRect.x0 + referenceRect.width; x += 1) {
      oneRow[y * width + x] = Number.NaN;
    }
  }
  for (let x = 0; x < 9; x += 1) oneRow[x] = frame[x];

  const frameResult = frameNull("robust-plane", oneRow);
  assert.equal(frameResult.available, false);
  assert.ok(frameResult.reasons.includes("noise-model-reference-singular"));

  const roiResult = roiNull("robust-plane", oneRow);
  assert.equal(roiResult.available, false);
  assert.equal(roiResult.unavailableReason, "reference-singular");
});

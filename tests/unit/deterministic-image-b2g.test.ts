import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { scanSource } from "../../scripts/check-deterministic-math.mjs";
import { dmath } from "../../packages/core/src/index.ts";
import {
  applyBackground,
  autoBackgroundCornerRects,
  backgroundPlaneScaleCorrection,
  backgroundRectsCoverSamePixels,
  estimateBackgroundNoise,
  type BackgroundImage,
  type BackgroundRect,
} from "../../packages/image/src/background.ts";
import { SUGGESTED_ROI_MIN_PEAK_RATIO } from "../../packages/image/src/thresholds.ts";

const B2G_TRACK_FILES = [
  "packages/image/src/background.ts",
  "packages/image/src/thresholds.ts",
];

const FORBIDDEN_HIT_KINDS = new Set([
  "native-call",
  "power-operator",
  "alias",
  "destructure",
  "computed-access",
]);

test("track B2g structural determinism: no forbidden native math or alias patterns in product files", () => {
  for (const relativePath of B2G_TRACK_FILES) {
    const fullPath = resolve(relativePath);
    const content = readFileSync(fullPath, "utf8");
    const hits = scanSource(content, relativePath);
    const violations = hits.filter((h) => FORBIDDEN_HIT_KINDS.has(h.kind));
    assert.deepEqual(
      violations,
      [],
      `expected 0 forbidden determinism hits in ${relativePath}, but found ${violations.length}`,
    );
  }
});

test("track B2g power-of-two stages and approximations: core dmath helpers at boundaries", () => {
  const eps = 1e-15;

  // Verify that B2g does not use floorLog2 or ceilLog2 in production code,
  // but boundary behavior of the core power-of-two functions conforms to Stage 5d requirements.
  for (let k = -10; k <= 10; k += 1) {
    const val = 2 ** k;
    assert.equal(dmath.floorLog2(val), k, `floorLog2(2^${k}) must equal ${k}`);
    assert.equal(dmath.ceilLog2(val), k, `ceilLog2(2^${k}) must equal ${k}`);
    assert.equal(dmath.pow2(k), val, `pow2(${k}) must equal 2^${k}`);

    if (k > -10) {
      assert.equal(dmath.floorLog2(val - eps * val), k - 1, `floorLog2 just below 2^${k} must equal ${k - 1}`);
      assert.equal(dmath.ceilLog2(val - eps * val), k, `ceilLog2 just below 2^${k} must equal ${k}`);
    }
    assert.equal(dmath.floorLog2(val + eps * val), k, `floorLog2 just above 2^${k} must equal ${k}`);
    assert.equal(dmath.ceilLog2(val + eps * val), k + 1, `ceilLog2 just above 2^${k} must equal ${k + 1}`);
  }

  // Edge cases
  assert.equal(dmath.floorLog2(0), -Infinity, "floorLog2(0) must be -Infinity");
  assert.equal(dmath.ceilLog2(0), -Infinity, "ceilLog2(0) must be -Infinity");
  assert.equal(Number.isNaN(dmath.floorLog2(-1)), true, "floorLog2(-1) must be NaN");
  assert.equal(Number.isNaN(dmath.ceilLog2(-1)), true, "ceilLog2(-1) must be NaN");
  assert.equal(dmath.pow2(0), 1, "pow2(0) must equal 1");

  // Constant verification in thresholds.ts
  assert.equal(typeof SUGGESTED_ROI_MIN_PEAK_RATIO, "number", "SUGGESTED_ROI_MIN_PEAK_RATIO must be a number");
  assert.ok(Number.isFinite(SUGGESTED_ROI_MIN_PEAK_RATIO), "SUGGESTED_ROI_MIN_PEAK_RATIO must be finite");
  const expectedSqrtE = dmath.sqrt(Math.E);
  assert.equal(
    SUGGESTED_ROI_MIN_PEAK_RATIO,
    expectedSqrtE,
    "SUGGESTED_ROI_MIN_PEAK_RATIO must equal dmath.sqrt(Math.E)",
  );

  const f64Actual = new Float64Array([SUGGESTED_ROI_MIN_PEAK_RATIO]);
  const u64Actual = new BigUint64Array(f64Actual.buffer);
  const f64Expected = new Float64Array([expectedSqrtE]);
  const u64Expected = new BigUint64Array(f64Expected.buffer);
  assert.equal(
    u64Actual[0],
    u64Expected[0],
    "SUGGESTED_ROI_MIN_PEAK_RATIO must match binary64 representation of dmath.sqrt(Math.E)",
  );
});

test("real execution of converted public functions across fixtures produces complete, finite results without exception", () => {
  const width = 64;
  const height = 48;

  // 1. autoBackgroundCornerRects
  const cornerRects = autoBackgroundCornerRects(width, height);
  assert.equal(cornerRects.length, 4, "autoBackgroundCornerRects must return 4 corner rectangles");
  for (const r of cornerRects) {
    assert.ok(r.x0 >= 0 && r.y0 >= 0, "rect coordinates must be non-negative");
    assert.ok(r.width > 0 && r.height > 0, "rect dimensions must be strictly positive");
    assert.ok(r.x0 + r.width <= width, "rect must fit inside image width");
    assert.ok(r.y0 + r.height <= height, "rect must fit inside image height");
  }

  // 2. backgroundPlaneScaleCorrection
  const correction10 = backgroundPlaneScaleCorrection(10);
  const correction100 = backgroundPlaneScaleCorrection(100);
  assert.ok(Number.isFinite(correction10) && correction10 > 1, "correction for N=10 must be finite and > 1");
  assert.ok(Number.isFinite(correction100) && correction100 > 1, "correction for N=100 must be finite and > 1");
  assert.ok(correction10 > correction100, "deflation correction must decrease toward 1 as sample size grows");

  // 3. backgroundRectsCoverSamePixels
  assert.equal(
    backgroundRectsCoverSamePixels(cornerRects, cornerRects),
    true,
    "same rects must cover same pixels",
  );
  assert.equal(
    backgroundRectsCoverSamePixels(cornerRects, [{ x0: 0, y0: 0, width: 2, height: 2 }]),
    false,
    "different rects must not cover same pixels",
  );

  // Synthesize test image with a linear gradient ramp and Gaussian noise
  const pixels = new Float32Array(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      // Linear plane: b0 = 100, bx = 0.5, by = -0.3
      const planeVal = 100 + 0.5 * x - 0.3 * y;
      // Deterministic periodic perturbation
      const noise = ((x * 17 + y * 31) % 19) - 9;
      pixels[y * width + x] = planeVal + noise;
    }
  }

  const image: BackgroundImage = {
    pixels,
    width,
    height,
    dtype: "float32",
  };

  // 4. estimateBackgroundNoise (exercises populationStats and robust statistics)
  const noiseEst = estimateBackgroundNoise(image, cornerRects);
  assert.ok(Number.isFinite(noiseEst.sigmaCounts), "sigmaCounts must be finite");
  assert.ok(noiseEst.sigmaCounts > 0, "sigmaCounts must be positive");
  assert.ok(Number.isFinite(noiseEst.madCounts), "madCounts must be finite");
  assert.ok(Number.isFinite(noiseEst.iqrCounts), "iqrCounts must be finite");
  assert.ok(Number.isFinite(noiseEst.meanCounts), "meanCounts must be finite");
  assert.ok(Number.isFinite(noiseEst.medianCounts), "medianCounts must be finite");
  assert.ok(noiseEst.sampleCount > 0, "sampleCount must be positive");
  assert.ok(
    ["mad", "iqr", "robust-span-floor", "zero-sample-floor"].includes(noiseEst.scaleSource),
    `scaleSource must be valid, got ${noiseEst.scaleSource}`,
  );

  // 5. applyBackground with method "none"
  const resNone = applyBackground(image, { method: "none" });
  assert.equal(resNone.method, "none", "method must be none");
  assert.equal(resNone.offsetCounts, undefined, "offsetCounts must be undefined for method none");
  assert.equal(resNone.plane, undefined, "plane must be undefined for method none");
  assert.equal(resNone.corrected.length, width * height, "corrected length must match pixel count");
  assert.ok(Number.isFinite(resNone.corrected[0]!), "corrected pixels must be finite");

  // 6. applyBackground with method "manual-offset"
  const resManual = applyBackground(image, { method: "manual-offset", offsetCounts: 50 });
  assert.equal(resManual.method, "manual-offset", "method must be manual-offset");
  assert.equal(resManual.offsetCounts, 50, "offsetCounts must equal manual offset");
  assert.equal(resManual.corrected[0], pixels[0]! - 50, "corrected value must subtract manual offset");

  // 7. applyBackground with method "rect-median" (exercises computeReferenceTrend and dmath.sqrt uncertaintyCounts)
  const resMedian = applyBackground(image, { method: "rect-median", rects: cornerRects });
  assert.equal(resMedian.method, "rect-median", "method must be rect-median");
  assert.ok(Number.isFinite(resMedian.offsetCounts!), "offsetCounts must be finite");
  assert.ok(resMedian.referenceTrend !== undefined, "referenceTrend must be computed for rect-median");
  assert.equal(resMedian.referenceTrend.rectCount, 4, "referenceTrend must report 4 rects");
  assert.ok(Number.isFinite(resMedian.referenceTrend.trendCounts), "trendCounts must be finite");
  assert.ok(Number.isFinite(resMedian.referenceTrend.uncertaintyCounts), "uncertaintyCounts must be finite");
  assert.ok(resMedian.referenceTrend.uncertaintyCounts > 0, "uncertaintyCounts must be strictly positive");
  assert.ok(Number.isFinite(resMedian.referenceTrend.withinScatterCounts), "withinScatterCounts must be finite");
  assert.equal(typeof resMedian.referenceTrend.detected, "boolean", "detected must be a boolean");

  // 8. applyBackground with method "robust-plane"
  const resPlane = applyBackground(image, { method: "robust-plane", rects: cornerRects });
  assert.equal(resPlane.method, "robust-plane", "method must be robust-plane");
  assert.ok(resPlane.plane !== undefined, "plane parameters must be present");
  assert.ok(Number.isFinite(resPlane.plane.b0Counts), "b0Counts must be finite");
  assert.ok(Number.isFinite(resPlane.plane.bxCountsPerPx), "bxCountsPerPx must be finite");
  assert.ok(Number.isFinite(resPlane.plane.byCountsPerPx), "byCountsPerPx must be finite");
  assert.equal(typeof resPlane.plane.converged, "boolean", "converged must be a boolean");

  // 9. applyBackground with method "dark-frame"
  const darkPixels = new Float32Array(width * height).fill(10);
  const resDark = applyBackground(image, {
    method: "dark-frame",
    darkPixels,
    darkWidth: width,
    darkHeight: height,
    darkDtype: "float32",
  });
  assert.equal(resDark.method, "dark-frame", "method must be dark-frame");
  assert.equal(resDark.corrected[0], pixels[0]! - 10, "corrected value must subtract dark frame");
});

test("sincos contract and verification: no trig in B2g files and dmath sincos bit-identity against separate sin/cos", () => {
  // Confirm that track B2g product files contain 0 trigonometric operations
  for (const relativePath of B2G_TRACK_FILES) {
    const fullPath = resolve(relativePath);
    const content = readFileSync(fullPath, "utf8");
    const trigMatch = content.match(/\b(sin|cos|tan|sincos)\b/);
    assert.equal(
      trigMatch,
      null,
      `expected no trigonometric references in ${relativePath}, but found: ${trigMatch?.[0]}`,
    );
  }

  // Contract verification: verify that dmath.sincos matches separate dmath.sin and dmath.cos bit-identically
  const scratch = new Float64Array(2);
  const u64Scratch = new BigUint64Array(scratch.buffer);
  const ref = new Float64Array(2);
  const u64Ref = new BigUint64Array(ref.buffer);

  const sampleAngles = [
    0,
    Math.PI / 6,
    Math.PI / 4,
    Math.PI / 3,
    Math.PI / 2,
    Math.PI,
    1.23456789,
    -2.3456789,
    100.0,
    -1000.5,
    1e-7,
    -1e-7,
    Math.PI * 1e5,
  ];

  for (const angle of sampleAngles) {
    dmath.sincos(angle, scratch);
    ref[0] = dmath.sin(angle);
    ref[1] = dmath.cos(angle);

    assert.equal(
      u64Scratch[0],
      u64Ref[0],
      `sincos sin(angle=${angle}) bit representation must match dmath.sin`,
    );
    assert.equal(
      u64Scratch[1],
      u64Ref[1],
      `sincos cos(angle=${angle}) bit representation must match dmath.cos`,
    );
  }
});

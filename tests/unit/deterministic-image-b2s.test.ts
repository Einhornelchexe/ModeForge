import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { scanSource } from "../../scripts/check-deterministic-math.mjs";
import { dmath } from "../../packages/core/src/index.ts";
import type { BackgroundRect } from "../../packages/image/src/background.ts";
import { computeImageDiagnostics } from "../../packages/image/src/diagnostics.ts";
import {
  computeEllipseMoments,
  computeRectMoments,
  computeSubpixelPeak,
  peakCentroidDistancePx,
} from "../../packages/image/src/moments.ts";

const B2_CALC_FILES = [
  { relativePath: "packages/image/src/diagnostics.ts", url: "../../packages/image/src/diagnostics.ts" },
  { relativePath: "packages/image/src/moments.ts", url: "../../packages/image/src/moments.ts" },
];

const FORBIDDEN_HIT_KINDS = new Set([
  "native-call",
  "power-operator",
  "alias",
  "destructure",
  "computed-access",
]);

// Deterministic inline LCG for reproducible noise fixtures.
function makeLcg(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

// Unit-variance noise from a uniform [0,1) draw: (u - 0.5) * sqrt(12).
function unitGaussian(next: () => number): number {
  return (next() - 0.5) * Math.sqrt(12);
}

test("track B2 structural determinism: no forbidden native math or alias patterns in diagnostics.ts and moments.ts", () => {
  for (const file of B2_CALC_FILES) {
    const content = readFileSync(new URL(file.url, import.meta.url), "utf8");
    const hits = scanSource(content, file.relativePath);
    const violations = hits.filter((hit) => FORBIDDEN_HIT_KINDS.has(hit.kind));
    assert.deepEqual(
      violations,
      [],
      `expected 0 forbidden determinism hits in ${file.relativePath}, but found ${violations.length}`,
    );
  }
});

test("converted diagnostics path: a real run over a small noisy gaussian frame returns complete finite statistics and is repeatable", () => {
  const width = 64;
  const height = 64;
  const amplitude = 1000;
  const sigma = 6;
  const centre = 31.5;
  const base = 10;
  const noiseSigma = 5;
  const next = makeLcg(20260927);
  const pixels: number[] = [];
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const dx = x - centre;
      const dy = y - centre;
      const shape = amplitude * Math.exp(-(dx * dx + dy * dy) / (2 * sigma * sigma));
      pixels.push(base + shape + noiseSigma * unitGaussian(next));
    }
  }

  const d = computeImageDiagnostics({ pixels, width, height, dtype: "float32" });
  assert.equal(d.pixelCount, width * height, "pixelCount must match the frame size");
  assert.equal(d.finiteCount, width * height, "every synthetic pixel must be finite");
  assert.equal(d.nonFiniteCount, 0, "no non-finite pixel may be present");
  for (const [label, value] of [
    ["minValue", d.minValue],
    ["maxValue", d.maxValue],
    ["dynamicRange", d.dynamicRange],
    ["medianValue", d.medianValue],
    ["madSigmaValue", d.madSigmaValue],
    ["rimMeanValue", d.rimMeanValue],
    ["rimMaxValue", d.rimMaxValue],
  ] as Array<[string, number]>) {
    assert.ok(Number.isFinite(value), `${label} must be finite but got ${value}`);
  }
  assert.ok(d.maxValue > d.minValue, "a gaussian frame must have positive dynamic range");
  assert.ok(d.madSigmaValue > 0, "noisy frame robust sigma must be positive");
  const histogramSum = d.histogram.counts.reduce((sum, count) => sum + count, 0);
  assert.equal(histogramSum, d.finiteCount, "histogram counts must cover every finite pixel exactly once");

  const repeated = computeImageDiagnostics({ pixels, width, height, dtype: "float32" });
  assert.deepStrictEqual(repeated, d, "diagnostics must be deterministic across repeated runs");
});

test("converted moments path: real rect and ellipse runs over a rotated gaussian return complete finite moments and are repeatable", () => {
  const width = 96;
  const height = 96;
  const centerX = 47.3;
  const centerY = 44.8;
  const sigmaX = 6;
  const sigmaY = 3.5;
  const theta = 0.6;
  const pixels: number[] = new Array(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const dx = x - centerX;
      const dy = y - centerY;
      const u = dx * Math.cos(theta) + dy * Math.sin(theta);
      const v = -dx * Math.sin(theta) + dy * Math.cos(theta);
      const exponent = (u * u) / (2 * sigmaX * sigmaX) + (v * v) / (2 * sigmaY * sigmaY);
      pixels[x + y * width] = Math.exp(-exponent);
    }
  }

  const rect: BackgroundRect = { x0: 0, y0: 0, width, height };
  const rectMoments = computeRectMoments({ values: pixels, width, height }, rect);
  assert.equal(rectMoments.valid, true, "clean rotated gaussian must yield valid rect moments");
  assert.equal(rectMoments.invalidReason, null, "valid moments must not carry an invalid reason");
  for (const [label, value] of [
    ["centroidXPx", rectMoments.centroidXPx],
    ["centroidYPx", rectMoments.centroidYPx],
    ["sigmaMajorPx", rectMoments.sigmaMajorPx],
    ["sigmaMinorPx", rectMoments.sigmaMinorPx],
    ["thetaRad", rectMoments.thetaRad],
    ["orientationContrastQ", rectMoments.orientationContrastQ],
  ] as Array<[string, number | null]>) {
    assert.ok(value !== null, `${label} must not be null`);
    assert.ok(Number.isFinite(value), `${label} must be finite but got ${value}`);
  }
  assert.ok(rectMoments.sigmaMajorPx! > 0, "major sigma must be positive");
  assert.ok(rectMoments.sigmaMinorPx! > 0, "minor sigma must be positive");
  assert.ok(rectMoments.thetaRad! >= 0 && rectMoments.thetaRad! < Math.PI, "theta must stay inside [0, pi)");

  const ellipseMoments = computeEllipseMoments(
    { values: pixels, width, height },
    { centerXPx: centerX, centerYPx: centerY, semiMajorPx: 100, semiMinorPx: 100, thetaRad: theta },
  );
  assert.equal(ellipseMoments.valid, true, "ellipse aperture must cover the full gaussian and stay valid");
  assert.equal(ellipseMoments.invalidReason, null, "valid ellipse moments must not carry an invalid reason");
  assert.ok(Number.isFinite(ellipseMoments.centroidXPx), "ellipse centroid must be finite");
  assert.ok(Number.isFinite(ellipseMoments.sigmaMajorPx), "ellipse major sigma must be finite");
  assert.ok(Number.isFinite(ellipseMoments.sigmaMinorPx), "ellipse minor sigma must be finite");

  const repeated = computeRectMoments({ values: pixels, width, height }, rect);
  assert.deepStrictEqual(repeated, rectMoments, "rect moments must be deterministic across repeated runs");
  const repeatedEllipse = computeEllipseMoments(
    { values: pixels, width, height },
    { centerXPx: centerX, centerYPx: centerY, semiMajorPx: 100, semiMinorPx: 100, thetaRad: theta },
  );
  assert.deepStrictEqual(repeatedEllipse, ellipseMoments, "ellipse moments must be deterministic across repeated runs");
});

test("converted moments path: subpixel peak and peak-centroid distance produce exact finite outputs", () => {
  const values = new Float64Array([
    0, 1, 0,
    1, 4, 3,
    0, 3, 0,
  ]);
  const peak = computeSubpixelPeak({ values, width: 3, height: 3 }, 1, 1);
  assert.deepStrictEqual(
    peak,
    { peak: { xPx: 1.25, yPx: 1.25 }, suppressedReason: null },
    "subpixel peak must recover the exact 3-point parabola vertex",
  );
  assert.equal(peakCentroidDistancePx({ xPx: 0, yPx: 0 }, { xPx: 3, yPx: 4 }), 5, "3-4-5 distance must be exact");
});

test("sincos aperture: shared argument reduction is bit-identical with separate sin and cos on a fixed sample", () => {
  const angles = [0, 0.5, 1.0, Math.PI / 2, Math.PI, 2.718281828459045, -3.75, 20260928];
  const scratch = new Float64Array(2);
  for (const angle of angles) {
    dmath.sincos(angle, scratch);
    assert.equal(
      scratch[0],
      dmath.sin(angle),
      `sincos sine member must equal dmath.sin at angle ${angle}`,
    );
    assert.equal(
      scratch[1],
      dmath.cos(angle),
      `sincos cosine member must equal dmath.cos at angle ${angle}`,
    );
  }
});

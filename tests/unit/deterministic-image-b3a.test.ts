import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { scanSource } from "../../scripts/check-deterministic-math.mjs";
import { dmath } from "../../packages/core/src/index.ts";
import {
  alphaMcDecimationFactor,
  assessAperture,
  type ApertureAssessment,
} from "../../packages/image/src/aperture.ts";
import { fitGauss2d, type FitResult, type Gauss2dFitParams } from "../../packages/image/src/fit.ts";

const B3A_TRACK_FILES = ["packages/image/src/aperture.ts"];

const FORBIDDEN_HIT_KINDS = new Set([
  "native-call",
  "power-operator",
  "alias",
  "destructure",
  "computed-access",
]);

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test("track B3a structural determinism: no forbidden native math or alias patterns in product files", () => {
  for (const relativePath of B3A_TRACK_FILES) {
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

test("power-of-two helpers at boundaries: alphaMcDecimationFactor directly below, on, and above thresholds", () => {
  const relEps = 1e-12;

  // Below and at target sigma (ALPHA_MC_TARGET_DEC_SIGMA_PX = 10 px)
  assert.equal(alphaMcDecimationFactor(0, 0), 1, "zero sigma must yield decimation 1");
  assert.equal(alphaMcDecimationFactor(5, 5), 1, "sigma 5 px must yield decimation 1");
  assert.equal(alphaMcDecimationFactor(10 * (1 - relEps), 10), 1, "sigma just below target must yield decimation 1");
  assert.equal(alphaMcDecimationFactor(10, 10), 1, "sigma exactly at target must yield decimation 1");
  assert.equal(alphaMcDecimationFactor(10 * (1 + relEps), 10), 2, "sigma just above target must yield decimation 2");

  // Boundary to factor 4 at sigmaMajorPx = 20 (ratio 20 / 10 = 2)
  assert.equal(alphaMcDecimationFactor(20 * (1 - relEps), 20), 2, "sigma just below ratio 2 must yield decimation 2");
  assert.equal(alphaMcDecimationFactor(20, 20), 2, "sigma at ratio 2 must yield decimation 2");
  assert.equal(alphaMcDecimationFactor(20 * (1 + relEps), 20), 4, "sigma just above ratio 2 must yield decimation 4");

  // Boundary to factor 8 at sigmaMajorPx = 40 (ratio 40 / 10 = 4)
  assert.equal(alphaMcDecimationFactor(40 * (1 - relEps), 40), 4, "sigma just below ratio 4 must yield decimation 4");
  assert.equal(alphaMcDecimationFactor(40, 40), 4, "sigma at ratio 4 must yield decimation 4");
  assert.equal(alphaMcDecimationFactor(40 * (1 + relEps), 40), 8, "sigma just above ratio 4 must yield decimation 8");

  // Boundary to factor 16 at sigmaMajorPx = 80 (ratio 80 / 10 = 8)
  assert.equal(alphaMcDecimationFactor(80 * (1 - relEps), 80), 8, "sigma just below ratio 8 must yield decimation 8");
  assert.equal(alphaMcDecimationFactor(80, 80), 8, "sigma at ratio 8 must yield decimation 8");
  assert.equal(alphaMcDecimationFactor(80 * (1 + relEps), 80), 16, "sigma just above ratio 8 must yield decimation 16");

  // Boundary to factor 32 at sigmaMajorPx = 160 (ratio 160 / 10 = 16)
  assert.equal(alphaMcDecimationFactor(160 * (1 - relEps), 160), 16, "sigma just below ratio 16 must yield decimation 16");
  assert.equal(alphaMcDecimationFactor(160, 160), 16, "sigma at ratio 16 must yield decimation 16");
  assert.equal(alphaMcDecimationFactor(160 * (1 + relEps), 160), 32, "sigma just above ratio 16 must yield decimation 32");

  // Minor-axis guard (ALPHA_MC_MIN_DEC_SIGMA_PX = 1.5 px):
  // At sigmaMajorPx = 40, unconstrained b is 4.
  // Minor sigma / 4 must stay >= 1.5 (i.e. minor sigma >= 6.0).
  assert.equal(alphaMcDecimationFactor(40, 6.0), 4, "minor sigma at guard must keep decimation 4");
  assert.equal(
    alphaMcDecimationFactor(40, 6.0 * (1 - relEps)),
    2,
    "minor sigma just below guard must halve decimation to 2",
  );
  assert.equal(alphaMcDecimationFactor(40, 3.0), 2, "minor sigma at second guard must keep decimation 2");
  assert.equal(
    alphaMcDecimationFactor(40, 3.0 * (1 - relEps)),
    1,
    "minor sigma just below second guard must halve decimation to 1",
  );
});

test("power-of-two helpers at boundaries: core dmath floorLog2, ceilLog2, and pow2", () => {
  const eps = 1e-15;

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

  assert.equal(dmath.floorLog2(0), -Infinity, "floorLog2(0) must be -Infinity");
  assert.equal(dmath.ceilLog2(0), -Infinity, "ceilLog2(0) must be -Infinity");
  assert.equal(Number.isNaN(dmath.floorLog2(-1)), true, "floorLog2(-1) must be NaN");
  assert.equal(Number.isNaN(dmath.ceilLog2(-1)), true, "ceilLog2(-1) must be NaN");
  assert.equal(dmath.pow2(0), 1, "pow2(0) must equal 1");
  assert.equal(dmath.pow2(12), 4096, "pow2(12) must equal 4096");
});

test("real execution: assessAperture produces complete, finite results without exception on synthetic fixtures", () => {
  const width = 128;
  const height = 128;
  const cx = 63.5;
  const cy = 63.5;
  const s1 = 8.0;
  const s2 = 6.0;
  const theta = 0.35;
  const amplitude = 4000;
  const bg = 50;
  const sigmaB = 4;

  const cos = dmath.cos(theta);
  const sin = dmath.sin(theta);
  const rand = mulberry32(20260928);

  const pixels = new Float64Array(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const dx = x - cx;
      const dy = y - cy;
      const u = dx * cos + dy * sin;
      const v = -dx * sin + dy * cos;
      const uTerm = (u * u) / (2 * s1 * s1);
      const vTerm = (v * v) / (2 * s2 * s2);
      // Small pseudo-noise
      const noise = (rand() - 0.5) * sigmaB * Math.SQRT2;
      pixels[y * width + x] = bg + amplitude * dmath.exp(-(uTerm + vTerm)) + noise;
    }
  }

  const roi = { x0: 10, y0: 10, width: 108, height: 108 };
  const corrected = { values: pixels, width, height };

  const fitResult: FitResult<Gauss2dFitParams> = {
    status: "converged",
    converged: true,
    params: {
      amplitudeCounts: amplitude,
      centerXPx: cx,
      centerYPx: cy,
      sigmaMajorPx: s1,
      sigmaMinorPx: s2,
      thetaRad: theta,
      backgroundCounts: bg,
      backgroundSlopeXCountsPerPx: 0,
      backgroundSlopeYCountsPerPx: 0,
    },
    iterations: 15,
    costInitial: 1000,
    costFinal: 10,
    residualRmsCounts: sigmaB,
    residualMaxAbsCounts: sigmaB * 2,
    decimated: false,
    decimationFactor: 1,
    startSource: "moments",
  };

  const assessment: ApertureAssessment = assessAperture(corrected, roi, fitResult, sigmaB);

  // Validate clean release
  assert.equal(assessment.suppressionReason, null, "clean beam must have no suppression reason");
  assert.ok(assessment.moments !== null, "stage-B moments must be computed");
  assert.equal(assessment.moments!.valid, true, "stage-B moments must be valid");
  assert.ok(Number.isFinite(assessment.moments!.d4SigmaMajorPx), "major width must be finite");
  assert.ok(Number.isFinite(assessment.moments!.d4SigmaMinorPx), "minor width must be finite");
  assert.ok(assessment.moments!.d4SigmaMajorPx! > 0, "major width must be positive");
  assert.ok(assessment.moments!.d4SigmaMinorPx! > 0, "minor width must be positive");

  // Validate gates
  assert.equal(assessment.gates.fitConverged, true, "fitConverged must be true");
  assert.equal(assessment.gates.amplitudePositive, true, "amplitudePositive must be true");
  assert.equal(assessment.gates.residual.high, false, "residual must not be high");
  assert.ok(Number.isFinite(assessment.gates.residual.rmsCounts), "residual RMS must be finite");
  assert.equal(assessment.gates.clipping.checkEllipseInside, true, "check ellipse must be inside ROI");
  assert.equal(assessment.gates.alphaConsistency.inconsistent, false, "alpha must be consistent");
  assert.equal(assessment.gates.multiPeak.detected, false, "no multi-peak must be detected");
  assert.equal(assessment.coverage.high, false, "coverage must not be high");

  // Validate diagnostics
  assert.ok(Number.isFinite(assessment.absorbedPower.roiPixelCount), "absorbedPower roiPixelCount must be finite");
  assert.ok(Number.isFinite(assessment.peakToBackgroundNoise!), "peakToBackgroundNoise must be finite");
  assert.equal(assessment.alphaUsed, 4, "default alpha must be 4");

  // Validate suppressed case: beam whose check ellipse clips the ROI
  const edgePixels = new Float64Array(width * height);
  const edgeCx = 25;
  const edgeCy = 25;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const dx = x - edgeCx;
      const dy = y - edgeCy;
      const u = dx * cos + dy * sin;
      const v = -dx * sin + dy * cos;
      const uTerm = (u * u) / (2 * s1 * s1);
      const vTerm = (v * v) / (2 * s2 * s2);
      edgePixels[y * width + x] = bg + amplitude * dmath.exp(-(uTerm + vTerm));
    }
  }
  const edgeFit: FitResult<Gauss2dFitParams> = {
    ...fitResult,
    params: {
      ...fitResult.params!,
      centerXPx: edgeCx,
      centerYPx: edgeCy,
    },
    residualRmsCounts: 0,
  };
  const edgeCorrected = { values: edgePixels, width, height };
  const clippedAssessment = assessAperture(edgeCorrected, roi, edgeFit, sigmaB);
  assert.equal(clippedAssessment.gates.clipping.checkEllipseInside, false, "check ellipse must be clipped");
  assert.equal(clippedAssessment.suppressionReason, "aperture_clipped", "clipped beam must be suppressed by clipping");
  assert.equal(clippedAssessment.moments, null, "suppressed beam must have null moments");

  // Validate non-finite mask coverage handling
  const maskedPixels = new Float64Array(pixels);
  maskedPixels[Math.round(cy) * width + Math.round(cx)] = Number.NaN;
  const maskedCorrected = { values: maskedPixels, width, height };
  const maskedAssessment = assessAperture(maskedCorrected, roi, fitResult, sigmaB);
  assert.ok(Number.isFinite(maskedAssessment.coverage.finitePixelCount), "finitePixelCount must be finite");
  assert.ok(Number.isFinite(maskedAssessment.coverage.finiteFraction!), "finiteFraction must be finite");
});

test("sincos determinism: shared argument reduction matches separate dmath.sin and dmath.cos bit-identically", () => {
  const scratch = new Float64Array(2);
  const u64Scratch = new BigUint64Array(scratch.buffer);

  const refArray = new Float64Array(2);
  const u64Ref = new BigUint64Array(refArray.buffer);

  // Exact angles
  const sampleAngles = [
    0,
    -0,
    Math.PI / 6,
    Math.PI / 4,
    Math.PI / 3,
    Math.PI / 2,
    Math.PI,
    (3 * Math.PI) / 2,
    2 * Math.PI,
    -Math.PI / 6,
    -Math.PI / 4,
    -Math.PI / 2,
    -Math.PI,
    -2 * Math.PI,
    1e-15,
    -1e-15,
    1e-8,
    -1e-8,
    0.1,
    0.5,
    1.0,
    1.5,
    2.0,
    3.0,
    10.0,
    100.0,
    1000.0,
    1e5,
    -1e5,
    1e10,
    -1e10,
  ];

  for (const angle of sampleAngles) {
    dmath.sincos(angle, scratch);
    const refSin = dmath.sin(angle);
    const refCos = dmath.cos(angle);
    refArray[0] = refSin;
    refArray[1] = refCos;

    assert.equal(
      u64Scratch[0],
      u64Ref[0],
      `sincos sin bit mismatch at angle ${angle}: got ${scratch[0]} vs ${refSin}`,
    );
    assert.equal(
      u64Scratch[1],
      u64Ref[1],
      `sincos cos bit mismatch at angle ${angle}: got ${scratch[1]} vs ${refCos}`,
    );
    assert.equal(Object.is(scratch[0], refSin), true, `Object.is mismatch for sin at angle ${angle}`);
    assert.equal(Object.is(scratch[1], refCos), true, `Object.is mismatch for cos at angle ${angle}`);
  }

  // PRNG sample across multiple angle regimes
  const rand = mulberry32(0x5eedc0de);
  let deviations = 0;
  const count = 20_000;

  for (let i = 0; i < count; i += 1) {
    // Generate angles across [-10 * PI, 10 * PI]
    const angle = (rand() - 0.5) * 20 * Math.PI;
    dmath.sincos(angle, scratch);
    const refSin = dmath.sin(angle);
    const refCos = dmath.cos(angle);
    refArray[0] = refSin;
    refArray[1] = refCos;

    if (
      u64Scratch[0] !== u64Ref[0] ||
      u64Scratch[1] !== u64Ref[1] ||
      !Object.is(scratch[0], refSin) ||
      !Object.is(scratch[1], refCos)
    ) {
      deviations += 1;
    }
  }

  assert.equal(
    deviations,
    0,
    `expected 0 deviations between sincos and separate sin/cos across ${count} random angles, got ${deviations}`,
  );
});

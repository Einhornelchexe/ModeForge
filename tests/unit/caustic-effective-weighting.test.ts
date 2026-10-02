import assert from "node:assert/strict";
import test from "node:test";
import { umToMm } from "../../packages/core/src/index.ts";
import type {
  CampaignCalibration,
  CausticCampaignFit,
  CausticCampaignInput,
  CausticPlaneGroup,
  MeasuredSourceEnsemble,
} from "../../packages/caustic/src/contracts.ts";
import { MEASURED_SOURCE_ENSEMBLE_GENERATION_RECIPE_V2 } from "../../packages/caustic/src/contracts.ts";
import {
  createCalibrationSampler,
  createDrawStream,
  isCalibrationDrawUsable,
} from "../../packages/caustic/src/calibration.ts";
import { fitAggregatedCampaign, fitCausticCampaign, orderPlaneGroups } from "../../packages/caustic/src/fit.ts";
import {
  decodeEnsembleTuples,
  ensembleCalibrationDigestOf,
  ensembleDigestOf,
  generateMeasuredSourceEnsemble,
} from "../../packages/caustic/src/ensemble.ts";
import { planeGroupFingerprint } from "../../packages/caustic/src/fingerprint.ts";
import { fitQuadratic } from "../../packages/caustic/src/scaling.ts";

// ---------------------------------------------------------------------------
// Helpers for synthetic caustic plane groups
// ---------------------------------------------------------------------------

function buildSyntheticGroup(params: {
  groupId: string;
  zMm: number;
  sxMm2: number;
  syMm2: number;
  varianceXmm4: number;
  varianceYmm4: number;
  frameCount?: number;
  varianceSourceX?: "repeat-bootstrap" | "frame-null";
  varianceSourceY?: "repeat-bootstrap" | "frame-null";
}): CausticPlaneGroup {
  const frames = params.frameCount ?? 6;
  const group: CausticPlaneGroup = {
    schemaVersion: "1",
    groupId: params.groupId,
    zMm: params.zMm,
    frameCount: frames,
    includedFrameIds: Array.from({ length: frames }, (_unused, index) => `${params.groupId}-f${index}`),
    excludedFrames: [],
    weights: Array.from({ length: frames }, () => 1 / frames),
    intrinsic: { covMm2: [params.sxMm2 / 4, params.syMm2 / 4, 0], centroidMm: [0, 0] },
    jitter: {
      qRawMm2: [0, 0, 0],
      qNoiseMm2: null,
      qSampleMm2: null,
      nuW: frames > 1 ? 1 - 1 / frames : 0,
      psd: null,
      detection: null,
      nullDraws: 0,
      seed: 0,
    },
    delivered: { sample: null, population: null },
    s: {
      x: {
        valueMm2: params.sxMm2,
        varianceMm4: params.varianceXmm4,
        varianceSource: params.varianceSourceX ?? "repeat-bootstrap",
        sSource: "intrinsic",
      },
      y: {
        valueMm2: params.syMm2,
        varianceMm4: params.varianceYmm4,
        varianceSource: params.varianceSourceY ?? "repeat-bootstrap",
        sSource: "intrinsic",
      },
    },
    planeStatus: "usable",
    planeReasons: [],
    fingerprint: "",
    warnings: [],
  };
  return { ...group, fingerprint: planeGroupFingerprint(group) };
}

// ---------------------------------------------------------------------------
// F-T1: M-02 Calibration draw positivity gate
// ---------------------------------------------------------------------------

test("F-T1.1: negative wavelength draw is rejected without M^2 boundary clamping", () => {
  // Calibration: nominal wavelength 1 um, normal sigma = 10 um, seed = 2.
  const calibration: CampaignCalibration = {
    pitchX: { kind: "fixed" },
    pitchY: { kind: "fixed" },
    wavelength: { kind: "normal", sigma: 10 },
    zOrigin: { kind: "fixed" },
    zScale: { kind: "fixed" },
    prng: { name: "mulberry32-v1", seed: 2 },
  };

  const sampler = createCalibrationSampler(calibration, {
    wavelengthUm: 1.0,
    pitchUmX: 5.5,
    pitchUmY: 5.5,
  });
  const stream = createDrawStream(2);
  const draw0 = sampler.draw(stream);

  // Exact PRNG draw at seed 2: -2.5683334453135043 um.
  const expectedWavelengthUm = -2.5683334453135043;
  assert.ok(
    Math.abs(draw0.wavelengthUm - expectedWavelengthUm) <= 1e-12,
    `draw 0 wavelength must be ${expectedWavelengthUm}, got ${draw0.wavelengthUm}`,
  );
  assert.equal(isCalibrationDrawUsable(draw0), false);

  // Run ensemble with 1 draw.
  const zPositions = [10, 20, 30, 40, 50, 60];
  const groups = zPositions.map((z, i) =>
    buildSyntheticGroup({
      groupId: `g${i}`,
      zMm: z,
      sxMm2: 0.04 + 0.001 * z * z,
      syMm2: 0.04 + 0.001 * z * z,
      varianceXmm4: 1e-6,
      varianceYmm4: 1e-6,
    }),
  );

  const fit = fitAggregatedCampaign({
    groups,
    wavelengthUm: 1.0,
    zRefMm: 0,
    source: "intrinsic",
    fitWeighting: "ols",
    calibration,
  });

  const ensemble = generateMeasuredSourceEnsemble({
    fit,
    groups,
    calibration,
    draws: 1,
  });

  // Without M-02, this draw would have been clamped to M^2 = 1 (validCount = 1, boundaryCountX = 1, boundaryCountY = 1, flags = 3).
  // With M-02, non-positive calibration makes the draw invalid.
  assert.equal(ensemble.validCount, 0, "draw 0 must be invalid");
  assert.equal(ensemble.invalidCount, 1, "invalidCount must be 1");
  assert.equal(ensemble.boundaryCountX, 0, "boundaryCountX must be 0 (no clamp to M^2 = 1)");
  assert.equal(ensemble.boundaryCountY, 0, "boundaryCountY must be 0 (no clamp to M^2 = 1)");
  assert.equal(ensemble.tuples.count, 0, "no valid tuple may be written");
});

test("F-T1.2: non-positive pitch and zScale draws are rejected as invalid", () => {
  const zPositions = [10, 20, 30, 40, 50, 60];
  const groups = zPositions.map((z, i) =>
    buildSyntheticGroup({
      groupId: `g${i}`,
      zMm: z,
      sxMm2: 0.04 + 0.001 * z * z,
      syMm2: 0.04 + 0.001 * z * z,
      varianceXmm4: 1e-6,
      varianceYmm4: 1e-6,
    }),
  );

  // Check pitchX non-positive: pitchScaleX <= 0
  const invalidPitchXDraw = {
    pitchScaleX: -0.1,
    pitchScaleY: 1.0,
    wavelengthUm: 1.064,
    zScale: 1.0,
    zOffsetMm: 0,
  };
  assert.equal(isCalibrationDrawUsable(invalidPitchXDraw), false);

  // Check pitchY non-positive: pitchScaleY <= 0
  const invalidPitchYDraw = {
    pitchScaleX: 1.0,
    pitchScaleY: 0.0,
    wavelengthUm: 1.064,
    zScale: 1.0,
    zOffsetMm: 0,
  };
  assert.equal(isCalibrationDrawUsable(invalidPitchYDraw), false);

  // Check zScale non-positive: zScale <= 0
  const invalidZScaleDraw = {
    pitchScaleX: 1.0,
    pitchScaleY: 1.0,
    wavelengthUm: 1.064,
    zScale: -0.5,
    zOffsetMm: 0,
  };
  assert.equal(isCalibrationDrawUsable(invalidZScaleDraw), false);

  // Verify non-finite values are also unusable
  assert.equal(
    isCalibrationDrawUsable({
      pitchScaleX: 1.0,
      pitchScaleY: 1.0,
      wavelengthUm: Number.NaN,
      zScale: 1.0,
      zOffsetMm: 0,
    }),
    false,
  );
});

test("F-T1.3: random stream consumption is fully completed for invalid draws without sequence shifting", () => {
  const calibration: CampaignCalibration = {
    pitchX: { kind: "fixed" },
    pitchY: { kind: "fixed" },
    wavelength: { kind: "normal", sigma: 10 },
    zOrigin: { kind: "fixed" },
    zScale: { kind: "fixed" },
    prng: { name: "mulberry32-v1", seed: 2 },
  };

  const zPositions = [10, 20, 30, 40, 50, 60];
  const groups = zPositions.map((z, i) =>
    buildSyntheticGroup({
      groupId: `g${i}`,
      zMm: z,
      sxMm2: 0.04 + 0.001 * z * z,
      syMm2: 0.04 + 0.001 * z * z,
      varianceXmm4: 1e-6,
      varianceYmm4: 1e-6,
    }),
  );

  const fit = fitAggregatedCampaign({
    groups,
    wavelengthUm: 1.0,
    zRefMm: 0,
    source: "intrinsic",
    fitWeighting: "ols",
    calibration,
  });

  // Run ensemble with 5 draws. Draws 0, 1, 2, 3 have negative wavelengths.
  // Draw 4 has positive wavelength 9.14201999464231 um.
  const ensemble = generateMeasuredSourceEnsemble({
    fit,
    groups,
    calibration,
    draws: 5,
  });

  assert.equal(ensemble.validCount, 1, "exactly draw 4 should be valid");
  assert.equal(ensemble.invalidCount, 4, "draws 0..3 should be invalid");
  const tuples = decodeEnsembleTuples(ensemble);
  assert.equal(tuples.count, 1);

  // Wavelength of the only surviving tuple (draw 4) must be positive.
  assert.ok(tuples.wavelengthUm![0] > 0, "surviving tuple must have positive wavelength");
  assert.ok(
    Math.abs(tuples.wavelengthUm![0] - 9.14201999464231) <= 1e-12,
    `draw 4 wavelength must match control stream 9.14201999464231, got ${tuples.wavelengthUm![0]}`,
  );

  // Control: manual simulation consuming the exact stream sequence (1 normal for wavelength,
  // then 2 normals per group for group scatter).
  const controlStream = createDrawStream(2);
  const sampler = createCalibrationSampler(calibration, {
    wavelengthUm: 1.0,
    pitchUmX: 5.5,
    pitchUmY: 5.5,
  });

  for (let d = 0; d < 4; d += 1) {
    sampler.draw(controlStream);
    for (let g = 0; g < groups.length; g += 1) {
      controlStream.normal();
      controlStream.normal();
    }
  }

  // Draw 4 in control stream:
  const controlDraw4 = sampler.draw(controlStream);
  assert.ok(
    Math.abs(controlDraw4.wavelengthUm - 9.14201999464231) <= 1e-12,
    "control stream must align exactly with draw 4",
  );
  assert.equal(tuples.wavelengthUm![0], controlDraw4.wavelengthUm);
});

// ---------------------------------------------------------------------------
// F-T2: M-04 OLS vs WLS oracle verification and ensemble median tracking
// ---------------------------------------------------------------------------

test("F-T2.1: nominal fit with 5 frames per group falls back to OLS even when WLS is requested", () => {
  // Plan §11 F-T2 specification:
  // z = [-180, -120, -60, 60, 120, 180] mm, lambda = 1.064 um, w0 = 0.2 mm, M2 = 1.3
  // a = (1.3 * 0.001064 / (pi * 0.2))^2
  // e = [0.03, -0.005, 0.003, -0.003, 0.005, -0.005] mm^2
  // s = 0.04 + a * z^2 + e
  // variances = [1e-10, 1e-5, 1e-5, 1e-5, 1e-5, 1e-5] mm^4
  // frameCount = 5 (< 6 frames, so nominal MUST choose OLS)
  const zValues = [-180, -120, -60, 60, 120, 180];
  const lambdaMm = 1.064 * 1e-3;
  const w0Nominal = 0.2;
  const m2Nominal = 1.3;
  const aNominal = Math.pow((m2Nominal * lambdaMm) / (Math.PI * w0Nominal), 2);
  const eValues = [0.03, -0.005, 0.003, -0.003, 0.005, -0.005];
  const sValues = zValues.map((z, i) => 0.04 + aNominal * z * z + eValues[i]);
  const variances = [1e-10, 1e-5, 1e-5, 1e-5, 1e-5, 1e-5];

  const groups = zValues.map((z, i) =>
    buildSyntheticGroup({
      groupId: `g${i}`,
      zMm: z,
      sxMm2: sValues[i],
      syMm2: sValues[i],
      varianceXmm4: variances[i],
      varianceYmm4: variances[i],
      frameCount: 5,
    }),
  );

  const calibration: CampaignCalibration = {
    pitchX: { kind: "fixed" },
    pitchY: { kind: "fixed" },
    wavelength: { kind: "fixed" },
    zOrigin: { kind: "fixed" },
    zScale: { kind: "fixed" },
    prng: { name: "mulberry32-v1", seed: 42 },
  };

  const fit = fitAggregatedCampaign({
    groups,
    wavelengthUm: 1.064,
    zRefMm: 0,
    source: "intrinsic",
    fitWeighting: "wls",
    calibration,
  });

  // Since frameCount is 5 (< 6), wlsEligible is false. The fit must fall back to OLS.
  assert.deepEqual(fit.fitWeightingUsed, { x: "ols", y: "ols" });

  // 70-digit decimal arithmetic oracle values from plan:
  // OLS w0 = 0.1905002725419545621 mm
  // WLS w0 = 0.1858413265067534196 mm
  const expectedOlsW0 = 0.1905002725419545621;
  const expectedWlsW0 = 0.1858413265067534196;
  const expectedDiff = 0.00465894603520114;

  const actualOlsW0 = fit.x.w0Mm;
  assert.ok(
    Math.abs(actualOlsW0 - expectedOlsW0) <= 1e-10 + 1e-8 * expectedOlsW0,
    `actual OLS w0 ${actualOlsW0} must match oracle ${expectedOlsW0}`,
  );

  // Compute explicit WLS fit to confirm distinct split
  const wlsFit = fitQuadratic(
    zValues,
    sValues,
    variances.map((v) => 1 / v),
  );
  const actualWlsW0 = Math.sqrt(wlsFit.c - (wlsFit.b * wlsFit.b) / (4 * wlsFit.a));
  assert.ok(
    Math.abs(actualWlsW0 - expectedWlsW0) <= 1e-10 + 1e-8 * expectedWlsW0,
    `actual WLS w0 ${actualWlsW0} must match oracle ${expectedWlsW0}`,
  );

  const split = Math.abs(actualOlsW0 - actualWlsW0);
  assert.ok(
    Math.abs(split - expectedDiff) <= 1e-10,
    `split ${split} must match expected diff ${expectedDiff}`,
  );
  assert.ok(split > 0.004, `split ${split} must exceed 0.004 mm`);

  // Warning was pushed
  assert.ok(
    fit.warnings.some(
      (w) => w.code === "CAUSTIC_FIT_CONDITION" && w.message.includes("fell back to OLS"),
    ),
  );
});

test("F-T2.2: ensemble median respects fitWeightingUsed and tracks OLS instead of requested WLS", () => {
  const zValues = [-180, -120, -60, 60, 120, 180];
  const lambdaMm = 1.064 * 1e-3;
  const w0Nominal = 0.2;
  const m2Nominal = 1.3;
  const aNominal = Math.pow((m2Nominal * lambdaMm) / (Math.PI * w0Nominal), 2);
  const eValues = [0.03, -0.005, 0.003, -0.003, 0.005, -0.005];
  const sValues = zValues.map((z, i) => 0.04 + aNominal * z * z + eValues[i]);
  // Scale variances by 1e-12 as specified in plan: draw scatter is negligible, weights relative ratio is identical
  const scaledVariances = [1e-10, 1e-5, 1e-5, 1e-5, 1e-5, 1e-5].map((v) => v * 1e-12);

  const groups = zValues.map((z, i) =>
    buildSyntheticGroup({
      groupId: `g${i}`,
      zMm: z,
      sxMm2: sValues[i],
      syMm2: sValues[i],
      varianceXmm4: scaledVariances[i],
      varianceYmm4: scaledVariances[i],
      frameCount: 5,
    }),
  );

  const calibration: CampaignCalibration = {
    pitchX: { kind: "fixed" },
    pitchY: { kind: "fixed" },
    wavelength: { kind: "fixed" },
    zOrigin: { kind: "fixed" },
    zScale: { kind: "fixed" },
    prng: { name: "mulberry32-v1", seed: 100 },
  };

  const fit = fitAggregatedCampaign({
    groups,
    wavelengthUm: 1.064,
    zRefMm: 0,
    source: "intrinsic",
    fitWeighting: "wls",
    calibration,
  });

  assert.deepEqual(fit.fitWeightingUsed, { x: "ols", y: "ols" });

  const ensemble = generateMeasuredSourceEnsemble({
    fit,
    groups,
    calibration,
    draws: 256,
  });

  const tuples = decodeEnsembleTuples(ensemble);
  const sortedW0x = Array.from(tuples.w0xMm).sort((a, b) => a - b);
  const medianW0x = sortedW0x[Math.floor(sortedW0x.length / 2)];

  const expectedOlsW0 = 0.1905002725419545621;
  const expectedWlsW0 = 0.1858413265067534196;

  // OLS median must match within atol 1e-7 mm
  assert.ok(
    Math.abs(medianW0x - expectedOlsW0) <= 1e-7,
    `ensemble median ${medianW0x} must match OLS oracle ${expectedOlsW0} within 1e-7 mm`,
  );

  // Must differ from WLS by more than 0.004 mm
  const wlsDeviation = Math.abs(medianW0x - expectedWlsW0);
  assert.ok(
    wlsDeviation > 0.004,
    `ensemble median must differ from WLS by > 0.004 mm, got deviation ${wlsDeviation}`,
  );
});

// ---------------------------------------------------------------------------
// F-T3: Asymmetric weighting and order invariance
// ---------------------------------------------------------------------------

test("F-T3.1: asymmetric variance yields fitWeightingUsed = { x: wls, y: ols } and consistent null model", () => {
  const zPositions = [-60, -30, -10, 10, 30, 60];
  // 6 frames per group. Only Y receives unusable variance (0).
  const groups = zPositions.map((z, i) =>
    buildSyntheticGroup({
      groupId: `g${i}`,
      zMm: z,
      sxMm2: 0.04 + 0.001 * z * z,
      syMm2: 0.04 + 0.001 * z * z,
      varianceXmm4: 1e-6,
      varianceYmm4: 0.0, // unusable variance on Y!
      frameCount: 6,
      varianceSourceX: "repeat-bootstrap",
      varianceSourceY: "repeat-bootstrap",
    }),
  );

  const calibration: CampaignCalibration = {
    pitchX: { kind: "fixed" },
    pitchY: { kind: "fixed" },
    wavelength: { kind: "fixed" },
    zOrigin: { kind: "fixed" },
    zScale: { kind: "fixed" },
    prng: { name: "mulberry32-v1", seed: 7 },
  };

  const fit = fitAggregatedCampaign({
    groups,
    wavelengthUm: 1.064,
    zRefMm: 0,
    source: "intrinsic",
    fitWeighting: "wls",
    calibration,
  });

  // Effective weighting MUST be { x: "wls", y: "ols" }
  assert.deepEqual(fit.fitWeightingUsed, { x: "wls", y: "ols" });

  // Null model: X evaluated lack of fit with weights
  assert.notEqual(fit.x.lackOfFit, null);
  assert.equal(fit.x.gates.lofOk, true);

  // Y had unusable variance, so lack-of-fit gate is unavailable
  assert.equal(fit.y.lackOfFit, null);
  assert.equal(fit.y.gates.lofOk, null);
  assert.ok(fit.y.reasons.includes("lack-of-fit-unavailable"));
});

test("F-T3.2: ensemble uses asymmetric weighting and preserves digest invariance under group reversal", () => {
  const zPositions = [-60, -30, -10, 10, 30, 60];
  const groups = zPositions.map((z, i) =>
    buildSyntheticGroup({
      groupId: `g${i}`,
      zMm: z,
      sxMm2: 0.04 + 0.001 * z * z,
      syMm2: 0.04 + 0.001 * z * z,
      varianceXmm4: 1e-6,
      varianceYmm4: 0.0, // unusable variance on Y
      frameCount: 6,
    }),
  );

  const calibration: CampaignCalibration = {
    pitchX: { kind: "fixed" },
    pitchY: { kind: "fixed" },
    wavelength: { kind: "fixed" },
    zOrigin: { kind: "fixed" },
    zScale: { kind: "fixed" },
    prng: { name: "mulberry32-v1", seed: 7 },
  };

  const fit = fitAggregatedCampaign({
    groups,
    wavelengthUm: 1.064,
    zRefMm: 0,
    source: "intrinsic",
    fitWeighting: "wls",
    calibration,
  });

  // Generate ensemble with standard order
  const ensemble1 = generateMeasuredSourceEnsemble({
    fit,
    groups,
    calibration,
    draws: 64,
  });

  // Because Y refitted with OLS (from fitWeightingUsed.y = "ols"), it did NOT fail on varianceY = 0!
  // If Y had been forced to WLS, all draws would have failed on zero variance!
  assert.equal(ensemble1.validCount, 64, "all draws must be valid under asymmetric weighting");
  assert.equal(ensemble1.invalidCount, 0);

  // Generate ensemble with reversed group input order
  const reversedGroups = groups.slice().reverse();
  const ensemble2 = generateMeasuredSourceEnsemble({
    fit,
    groups: reversedGroups,
    calibration,
    draws: 64,
  });

  // Digests MUST be bit-identical due to canonical sorting
  assert.equal(ensemble1.digest, ensemble2.digest, "digest must be identical regardless of input order");
  assert.equal(
    ensemble1.calibrationDigest,
    ensemble2.calibrationDigest,
    "calibrationDigest must be identical regardless of input order",
  );
});

test("F-T3.3: generationRecipe is attached to newly generated ensembles while preserving column digests", () => {
  const zPositions = [-60, -30, 0, 30, 60];
  const groups = zPositions.map((z, i) =>
    buildSyntheticGroup({
      groupId: `g${i}`,
      zMm: z,
      sxMm2: 0.04 + 0.001 * z * z,
      syMm2: 0.04 + 0.001 * z * z,
      varianceXmm4: 1e-6,
      varianceYmm4: 1e-6,
    }),
  );

  const calibration: CampaignCalibration = {
    pitchX: { kind: "fixed" },
    pitchY: { kind: "fixed" },
    wavelength: { kind: "fixed" },
    zOrigin: { kind: "fixed" },
    zScale: { kind: "fixed" },
    prng: { name: "mulberry32-v1", seed: 99 },
  };

  const fit = fitAggregatedCampaign({
    groups,
    wavelengthUm: 1.064,
    zRefMm: 0,
    source: "intrinsic",
    fitWeighting: "ols",
    calibration,
  });

  const ensemble = generateMeasuredSourceEnsemble({
    fit,
    groups,
    calibration,
    draws: 32,
  });

  // Must carry the exact generationRecipe literal
  assert.equal(ensemble.generationRecipe, MEASURED_SOURCE_ENSEMBLE_GENERATION_RECIPE_V2);
  assert.equal(ensemble.generationRecipe, "positive-calibration-effective-weighting-v2");

  // Recomputing digest from columns matches stored digest
  assert.equal(ensembleDigestOf(ensemble), ensemble.digest);
  assert.equal(ensembleCalibrationDigestOf(ensemble), ensemble.calibrationDigest);

  // Legacy compatibility: an ensemble without generationRecipe decodes properly
  const { generationRecipe: _unused, ...legacyEnsemble } = ensemble;
  const decoded = decodeEnsembleTuples(legacyEnsemble as MeasuredSourceEnsemble);
  assert.equal(decoded.count, ensemble.validCount);
});

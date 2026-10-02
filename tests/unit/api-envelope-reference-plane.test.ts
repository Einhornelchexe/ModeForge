import assert from "node:assert/strict";
import test from "node:test";
import type {
  BeamInput,
  BeamlineComponent,
  CausticCampaignInput,
  CausticFrameObservation,
  CausticGroupInput,
  MeasuredSourceEnsemble,
} from "../../packages/api/src/index.ts";
import type {
  CausticProvenanceV2Measured,
  CausticProvenanceV2Recovered,
} from "../../packages/core/src/index.ts";
import {
  DUPLICATE_GROUP_KEY,
  runHeadlessJob,
  validateCausticCampaignInput,
  validateMeasuredEnvelopePropagationInput,
} from "../../packages/api/src/index.ts";
import {
  bytesToBase64,
  ensembleCalibrationDigestOf,
  ensembleDigestOf,
} from "../../packages/caustic/src/ensemble.ts";
import { observationFingerprint } from "../../packages/caustic/src/fingerprint.ts";

/**
 * Analytical Rayleigh formula evaluation tolerance.
 * Double-precision evaluation of paraxial Gaussian beam expansion:
 * w(z) = w0 * sqrt(1 + (z / zR)^2).
 */
const ANALYTICAL_RADIUS_TOLERANCE_MM = 1e-6;

/**
 * Numeric identity tolerance.
 * Verifies that two distinct configuration paths evaluating the exact same
 * coordinate system yield bit-level identical or floating-point identical results.
 */
const NUMERIC_IDENTITY_TOLERANCE_MM = 1e-12;

function encodeColumn(values: readonly number[]): string {
  const bytes = new Uint8Array(values.length * 8);
  const view = new DataView(bytes.buffer);
  values.forEach((value, index) => view.setFloat64(index * 8, value, true));
  return bytesToBase64(bytes);
}

function buildTestEnsemble(
  nDraws = 2048,
  w0Mm = 0.2,
  z0Mm = 50,
  m2 = 1,
  wavelengthUm = 1.064,
): MeasuredSourceEnsemble {
  const values = new Array(nDraws).fill(w0Mm);
  const zValues = new Array(nDraws).fill(z0Mm);
  const m2Values = new Array(nDraws).fill(m2);
  const lambdaValues = new Array(nDraws).fill(wavelengthUm);
  const zScaleValues = new Array(nDraws).fill(1);
  const zOffsetValues = new Array(nDraws).fill(0);
  const flags = new Uint8Array(nDraws);

  const dummyInterval = (val: number) => ({
    q16: val,
    q84: val,
    q025: val,
    q975: val,
    oneSided: false,
    rankError: 0,
  });

  const ensemble: MeasuredSourceEnsemble = {
    schemaVersion: "2",
    nDraws,
    validCount: nDraws,
    boundaryCountX: 0,
    boundaryCountY: 0,
    invalidCount: 0,
    tuples: {
      encoding: "f64le-base64",
      count: nDraws,
      w0xMm: encodeColumn(values),
      w0yMm: encodeColumn(values),
      z0xMm: encodeColumn(zValues),
      z0yMm: encodeColumn(zValues),
      m2x: encodeColumn(m2Values),
      m2y: encodeColumn(m2Values),
      wavelengthUm: encodeColumn(lambdaValues),
      zScale: encodeColumn(zScaleValues),
      zOffsetMm: encodeColumn(zOffsetValues),
      flags: bytesToBase64(flags),
    },
    intervals: {
      w0x: dummyInterval(w0Mm),
      w0y: dummyInterval(w0Mm),
      z0x: dummyInterval(z0Mm),
      z0y: dummyInterval(z0Mm),
      m2x: dummyInterval(m2),
      m2y: dummyInterval(m2),
    },
    uncertaintyStatus: "complete",
    reasons: [],
    sources: { quantified: ["wavelength", "zScale"], unquantified: [] },
    prng: { name: "mulberry32-v1", seed: 1 },
    digest: "",
  };
  ensemble.digest = ensembleDigestOf(ensemble);
  ensemble.calibrationDigest = ensembleCalibrationDigestOf(ensemble);
  return ensemble;
}

function createTestObservation(zMm: number, frameId: string): CausticFrameObservation {
  const obs: CausticFrameObservation = {
    schemaVersion: "1",
    frameId,
    zMm,
    widthPx: 512,
    heightPx: 512,
    dtype: "uint16",
    calibration: { pixelPitchUmX: 3.45, pixelPitchUmY: 3.45 },
    mapping: { swapXY: false, flipX: false, flipY: true, offsetXmm: 0, offsetYmm: 0, confirmed: true },
    radiometry: {
      status: "linear",
      channel: "gray",
      bitDepth: 16,
      iccPresent: false,
      cameraLutKnown: true,
      detectorLinearityConfirmed: true,
      flatFieldStatus: "verified-negligible",
      source: "user",
    },
    background: { method: "corner-median", degraded: false },
    roi: {
      rect: { x0: 0, y0: 0, width: 512, height: 512 },
      source: "suggested-union",
      coverageSigmaX: 5,
      coverageSigmaY: 5,
      clampedX: false,
      clampedY: false,
      unionComponentCount: 1,
    },
    lab: {
      frame: "beamline-xy",
      centroidXmm: 0,
      centroidYmm: 0,
      covXxMm2: 0.04,
      covYyMm2: 0.04,
      covXyMm2: 0,
    },
    widths: {
      wxMm: 0.4,
      wyMm: 0.4,
      sxMm2: 0.16,
      syMm2: 0.16,
      d4SigmaXmm: 0.8,
      d4SigmaYmm: 0.8,
    },
    signal: { sumCounts: 1e6, absSumCounts: 1e6, negativeFraction: 0, finiteFraction: 1 },
    noise: {
      sigmaBCounts: 4,
      scaleSource: "mad",
      available: true,
      mcRealizations: 64,
      decimationFactor: 1,
      centroidErrorCovMm2: [0, 0, 0],
      covBiasMm2: [0, 0, 0],
      widthScatterPercentX: 0.5,
      widthScatterPercentY: 0.5,
      sVarianceMm4X: 1e-4,
      sVarianceMm4Y: 1e-4,
      seed: 0x1234,
      prng: "mulberry32-v1",
    },
    sweep: {
      status: "usable",
      reasons: [],
      hadUnclampedExpansion: true,
      convergenceX: [],
      convergenceY: [],
      ringSignalCounts: 0,
      ringNullQ99Counts: 1,
      ringFarSignalCounts: 0,
      ringFarNullQ99Counts: 1,
      ringFarClamped: false,
      outerExcess: false,
      variants: [],
    },
    resolution: { sigmaPxX: 12, sigmaPxY: 12, sigmaMinorPx: 12 },
    truncation: { boundPercentX: -0.1, boundPercentY: -0.1 },
    diagnostics: {
      saturated: false,
      clipped: false,
      edgeTouch: false,
      nonFiniteFraction: 0,
      beamInBackgroundReference: false,
      hotPixelCount: 0,
      multiPeak: false,
    },
    planeStatus: "usable",
    planeReasons: [],
    fingerprint: "",
    warnings: [],
  };
  return { ...obs, fingerprint: observationFingerprint(obs) };
}

function createTestGroup(zMm: number, groupId: string): CausticGroupInput {
  return {
    groupId,
    zMm,
    weighting: "equal",
    frames: [createTestObservation(zMm, `f-${groupId}`)],
  };
}

function createTestCampaign(groups: CausticGroupInput[]): CausticCampaignInput {
  return {
    schemaVersion: "1",
    wavelengthUm: 1.064,
    zRefMm: 50,
    source: "intrinsic",
    fitWeighting: "ols",
    calibration: {
      pitchX: { kind: "fixed" },
      pitchY: { kind: "fixed" },
      wavelength: { kind: "fixed" },
      zOrigin: { kind: "fixed" },
      zScale: { kind: "fixed" },
      prng: { name: "mulberry32-v1", seed: 42 },
    },
    groups,
  };
}

// ---------------------------------------------------------------------------
// MEDIUM 6: reference plane contract for measured-envelope-propagation
// ---------------------------------------------------------------------------

test("MEDIUM 6: moment beam without provenance rejects when zRefMm is missing and computes through when zRefMm is provided", () => {
  const ensemble = buildTestEnsemble(2048, 0.2, 50, 1, 1.064);
  const beamWithoutProvenance: BeamInput = {
    kind: "moment",
    wavelengthUm: 1.064,
    d4SigmaDiameterXmm: 0.4,
    d4SigmaDiameterYmm: 0.4,
    waistPositionXmm: 0,
    waistPositionYmm: 0,
    m2x: 1,
    m2y: 1,
  };
  const components: BeamlineComponent[] = [
    { id: "free-space-drift", kind: "free-space", lengthMm: 100 },
  ];

  // 1a. Reviewer finding: moment beam without provenance and without zRefMm
  // must NOT pass validator and fail in runner. The validator rejects immediately.
  const invalidJobInput = {
    beam: beamWithoutProvenance,
    components,
    ensemble,
  };
  const validationWithoutZRef = validateMeasuredEnvelopePropagationInput(invalidJobInput);
  assert.equal(validationWithoutZRef.ok, false, "validator must reject measured propagation without reference plane");
  assert.ok(
    validationWithoutZRef.errors.some((err) => err.includes("reference plane")),
    `validator error must name reference plane requirement: ${validationWithoutZRef.errors.join("; ")}`,
  );

  const headlessResultWithoutZRef = runHeadlessJob({
    kind: "measured-envelope-propagation",
    input: invalidJobInput,
  });
  assert.equal(headlessResultWithoutZRef.ok, false, "headless runner must reject before propagation starts");
  assert.ok(
    headlessResultWithoutZRef.errors.some((err) => err.includes("reference plane")),
    `runner error must report missing reference plane: ${headlessResultWithoutZRef.errors.join("; ")}`,
  );

  // 1b. When explicit zRefMm is provided in job input, the contract is fulfilled:
  // validator accepts and runner computes through to a valid envelope.
  const validJobInput = {
    beam: beamWithoutProvenance,
    components,
    ensemble,
    zRefMm: 50,
  };
  const validationWithZRef = validateMeasuredEnvelopePropagationInput(validJobInput);
  assert.equal(validationWithZRef.ok, true, "validator must accept measured propagation when zRefMm is provided");
  assert.equal(validationWithZRef.errors.length, 0, "errors must be empty when zRefMm is provided");

  const headlessResultWithZRef = runHeadlessJob({
    kind: "measured-envelope-propagation",
    input: validJobInput,
  });
  assert.equal(headlessResultWithZRef.ok, true, "runner must succeed when zRefMm is provided");
  if (!headlessResultWithZRef.ok || headlessResultWithZRef.value.kind !== "measured-envelope-propagation") {
    throw new Error("expected measured-envelope-propagation result");
  }

  // Analytical check: waist w0 = 0.2 mm at z = 0, lambda = 1.064 um, M2 = 1.
  // Rayleigh length zR = pi * w0^2 / lambda = pi * 0.04 / 0.001064 = 118.104975 mm.
  // At z = 100 mm: w(100) = w0 * sqrt(1 + (100 / zR)^2) = 0.2621762143 mm.
  const zRMm = (Math.PI * 0.2 * 0.2) / 0.001064;
  const expectedRadiusMm = 0.2 * Math.sqrt(1 + Math.pow(100 / zRMm, 2));

  const exitRadiusMm = headlessResultWithZRef.value.result.nominal.envelope.radiusXmm.at(-1) ?? Number.NaN;
  assert.ok(
    Math.abs(exitRadiusMm - expectedRadiusMm) < ANALYTICAL_RADIUS_TOLERANCE_MM,
    `nominal exit radius ${exitRadiusMm} must match analytical expectation ${expectedRadiusMm}`,
  );

  const bandExitRadiusMm = headlessResultWithZRef.value.result.bands?.x.q025.at(-1) ?? Number.NaN;
  assert.ok(
    Math.abs(bandExitRadiusMm - expectedRadiusMm) < ANALYTICAL_RADIUS_TOLERANCE_MM,
    `band q025 exit radius ${bandExitRadiusMm} must match analytical expectation ${expectedRadiusMm}`,
  );
});

// ---------------------------------------------------------------------------
// MEDIUM 6 Counter-checks: provenance-backed measured source & recovered source
// ---------------------------------------------------------------------------

test("MEDIUM 6 counter-checks: measured beam with provenance and recovered beam with forced zero propagate accurately", () => {
  const ensemble = buildTestEnsemble(2048, 0.2, 50, 1, 1.064);
  const components: BeamlineComponent[] = [
    { id: "free-space-drift", kind: "free-space", lengthMm: 100 },
  ];

  const zRMm = (Math.PI * 0.2 * 0.2) / 0.001064;
  const expectedRadiusMm = 0.2 * Math.sqrt(1 + Math.pow(100 / zRMm, 2));

  // Counter-check A: Measured beam with provenance carrying finite zRefMm.
  // Omitting zRefMm in job input must succeed because provenance provides it.
  const measuredProvenance: CausticProvenanceV2Measured = {
    schemaVersion: "2",
    plane: "measured",
    campaignFingerprint: "campaign-fp-1",
    fitFingerprint: "fit-fp-1",
    ensembleDigest: ensemble.digest,
    ensembleCalibrationDigest: ensemble.calibrationDigest,
    zRefMm: 50,
    source: "intrinsic",
    fitStatusX: "ready",
    fitStatusY: "ready",
    uncertaintyStatus: "complete",
    m2CanonicalizedX: false,
    m2CanonicalizedY: false,
    createdAt: "2026-09-23T10:00:00.000Z",
  };
  const measuredBeam: BeamInput = {
    kind: "moment",
    wavelengthUm: 1.064,
    d4SigmaDiameterXmm: 0.4,
    d4SigmaDiameterYmm: 0.4,
    waistPositionXmm: 0,
    waistPositionYmm: 0,
    m2x: 1,
    m2y: 1,
    provenance: measuredProvenance,
  };

  const measuredJobInput = {
    beam: measuredBeam,
    components,
    ensemble,
  };
  const measuredValidation = validateMeasuredEnvelopePropagationInput(measuredJobInput);
  assert.equal(measuredValidation.ok, true, "measured beam with provenance must validate without job zRefMm");

  const measuredRun = runHeadlessJob({
    kind: "measured-envelope-propagation",
    input: measuredJobInput,
  });
  assert.equal(measuredRun.ok, true, "measured beam with provenance must run without job zRefMm");
  if (!measuredRun.ok || measuredRun.value.kind !== "measured-envelope-propagation") {
    throw new Error("expected measured-envelope-propagation result");
  }

  const measuredExitRadiusMm = measuredRun.value.result.nominal.envelope.radiusXmm.at(-1) ?? Number.NaN;
  assert.ok(
    Math.abs(measuredExitRadiusMm - expectedRadiusMm) < ANALYTICAL_RADIUS_TOLERANCE_MM,
    `measured beam exit radius ${measuredExitRadiusMm} must match analytical expectation ${expectedRadiusMm}`,
  );

  // Directly verify numeric equivalence with explicit job zRefMm:
  const measuredWithJobZRef = runHeadlessJob({
    kind: "measured-envelope-propagation",
    input: { ...measuredJobInput, zRefMm: 50 },
  });
  if (!measuredWithJobZRef.ok || measuredWithJobZRef.value.kind !== "measured-envelope-propagation") {
    throw new Error("expected measured-envelope-propagation result");
  }
  const explicitExitRadiusMm = measuredWithJobZRef.value.result.nominal.envelope.radiusXmm.at(-1) ?? Number.NaN;
  assert.ok(
    Math.abs(measuredExitRadiusMm - explicitExitRadiusMm) < NUMERIC_IDENTITY_TOLERANCE_MM,
    `provenance zRefMm and explicit job zRefMm must evaluate to identical radius within double precision: ${measuredExitRadiusMm} vs ${explicitExitRadiusMm}`,
  );

  // Counter-check B: Recovered source with forced zRefMm = 0.
  const recoveredProvenance: CausticProvenanceV2Recovered = {
    schemaVersion: "2",
    plane: "recovered",
    campaignFingerprint: "campaign-fp-1",
    fitFingerprint: "fit-fp-1",
    ensembleDigest: ensemble.digest,
    ensembleCalibrationDigest: ensemble.calibrationDigest ?? "",
    zRefMm: 0,
    trainFingerprint: "train-fp-1",
    recoveryDigest: "recovery-digest-test-1",
    source: "intrinsic",
    fitStatusX: "ready",
    fitStatusY: "ready",
    uncertaintyStatus: "complete",
    m2CanonicalizedX: false,
    m2CanonicalizedY: false,
    createdAt: "2026-09-23T10:00:00.000Z",
  };
  const recoveredBeam: BeamInput = {
    kind: "moment",
    wavelengthUm: 1.064,
    d4SigmaDiameterXmm: 0.4,
    d4SigmaDiameterYmm: 0.4,
    waistPositionXmm: 0,
    waistPositionYmm: 0,
    m2x: 1,
    m2y: 1,
    provenance: recoveredProvenance,
  };

  // Narrow provenance union to verify recoveryDigest field access under strict typing:
  if (recoveredBeam.provenance?.schemaVersion === "2" && recoveredBeam.provenance.plane === "recovered") {
    assert.equal(recoveredBeam.provenance.recoveryDigest, "recovery-digest-test-1", "recovered provenance must preserve recoveryDigest");
    assert.equal(recoveredBeam.provenance.zRefMm, 0, "recovered provenance must have forced zRefMm = 0");
  }

  const recoveredJobInput = {
    beam: recoveredBeam,
    components,
    ensemble,
  };
  const recoveredValidation = validateMeasuredEnvelopePropagationInput(recoveredJobInput);
  assert.equal(recoveredValidation.ok, true, "recovered source must validate with forced zero reference plane");

  const recoveredRun = runHeadlessJob({
    kind: "measured-envelope-propagation",
    input: recoveredJobInput,
  });
  assert.equal(recoveredRun.ok, true, "recovered source must run successfully");
  if (!recoveredRun.ok || recoveredRun.value.kind !== "measured-envelope-propagation") {
    throw new Error("expected measured-envelope-propagation result");
  }

  const recoveredExitRadiusMm = recoveredRun.value.result.nominal.envelope.radiusXmm.at(-1) ?? Number.NaN;
  assert.ok(
    Math.abs(recoveredExitRadiusMm - expectedRadiusMm) < ANALYTICAL_RADIUS_TOLERANCE_MM,
    `recovered beam exit radius ${recoveredExitRadiusMm} must match analytical expectation ${expectedRadiusMm}`,
  );

  // Counter-check C: Recovered source must reject any non-zero zRefMm passed in job input.
  const invalidRecoveredInput = {
    ...recoveredJobInput,
    zRefMm: 50,
  };
  const invalidRecoveredValidation = validateMeasuredEnvelopePropagationInput(invalidRecoveredInput);
  assert.equal(invalidRecoveredValidation.ok, false, "recovered beam with non-zero zRefMm must be rejected");
  assert.ok(
    invalidRecoveredValidation.errors.some((err) => err.includes("zRefMm must be 0 or omitted for recovered source")),
    `validator must reject non-zero zRefMm on recovered source: ${invalidRecoveredValidation.errors.join("; ")}`,
  );
});

// ---------------------------------------------------------------------------
// MEDIUM 7: duplicate group key rejection in caustic campaign validator
// ---------------------------------------------------------------------------

test("MEDIUM 7: campaign input with duplicate canonical group keys (zMm, groupId) is rejected by validator, distinct keys pass", () => {
  // Campaign with duplicate canonical keys: two groups at z = 25 mm with the same groupId "g-duplicate".
  const duplicateGroupCampaign = createTestCampaign([
    createTestGroup(10, "g-1"),
    createTestGroup(25, "g-duplicate"),
    createTestGroup(25, "g-duplicate"),
    createTestGroup(40, "g-2"),
  ]);

  const duplicateValidation = validateCausticCampaignInput(duplicateGroupCampaign);
  assert.equal(duplicateValidation.ok, false, "validator must reject campaign containing duplicate (zMm, groupId)");
  assert.ok(
    duplicateValidation.errors.some(
      (err) => err.includes(DUPLICATE_GROUP_KEY) && err.includes("z = 25 mm, g-duplicate"),
    ),
    `validator must name duplicate canonical key: ${duplicateValidation.errors.join("; ")}`,
  );

  const duplicateJobResult = runHeadlessJob({
    kind: "caustic-fit",
    input: duplicateGroupCampaign,
  });
  assert.equal(duplicateJobResult.ok, false, "caustic-fit headless job must reject before computation");
  assert.ok(
    duplicateJobResult.errors.some(
      (err) => err.includes(DUPLICATE_GROUP_KEY) && err.includes("z = 25 mm, g-duplicate"),
    ),
    `headless job must return validator duplicate-group-key error: ${duplicateJobResult.errors.join("; ")}`,
  );

  // When group IDs are distinct at the same or different z planes, the campaign passes validation.
  const distinctGroupCampaign = createTestCampaign([
    createTestGroup(10, "g-1"),
    createTestGroup(25, "g-duplicate-a"),
    createTestGroup(25, "g-duplicate-b"),
    createTestGroup(40, "g-2"),
  ]);

  const distinctValidation = validateCausticCampaignInput(distinctGroupCampaign);
  assert.equal(distinctValidation.ok, true, "validator must accept campaign with distinct group IDs");
  assert.equal(distinctValidation.errors.length, 0, "distinct group validation must have zero errors");
});

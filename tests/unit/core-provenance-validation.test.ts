import assert from "node:assert/strict";
import test from "node:test";
import { validateBeamInput } from "../../packages/core/src/index.ts";

const validProvenance = {
  schemaVersion: "1" as const,
  campaignFingerprint: "campaign",
  fitFingerprint: "fit",
  zRefMm: 0,
  source: "intrinsic" as const,
  fitStatusX: "ready" as const,
  fitStatusY: "review" as const,
  uncertaintyStatus: "review" as const,
  m2CanonicalizedX: false,
  m2CanonicalizedY: true,
  createdAt: "2026-09-05T00:00:00.000Z",
};

test("O-7.1: moment beam with provenance requires Y fields", () => {
  const missingY = validateBeamInput({
    kind: "moment",
    wavelengthUm: 1.064,
    d4SigmaDiameterXmm: 2.0,
    waistPositionXmm: 10,
    m2x: 1.2,
    provenance: validProvenance,
  });
  assert.equal(missingY.ok, false);
  if (!missingY.ok) {
    assert.match(missingY.errors.join("\n"), /d4SigmaDiameterYmm is required when provenance is present/);
    assert.match(missingY.errors.join("\n"), /waistPositionYmm is required when provenance is present/);
    assert.match(missingY.errors.join("\n"), /m2y is required when provenance is present/);
  }
});

test("O-7.1: moment beam without provenance keeps legacy optional Y fields", () => {
  const legacy = validateBeamInput({
    kind: "moment",
    wavelengthUm: 1.064,
    d4SigmaDiameterXmm: 2.0,
    waistPositionXmm: 10,
    m2x: 1.2,
  });
  assert.equal(legacy.ok, true);
});

test("O-7.1: provenance fields are validated when present", () => {
  const invalidVersion = validateBeamInput({
    kind: "moment",
    wavelengthUm: 1.064,
    d4SigmaDiameterXmm: 2.0,
    d4SigmaDiameterYmm: 2.1,
    waistPositionXmm: 10,
    waistPositionYmm: 11,
    m2x: 1.2,
    m2y: 1.3,
    provenance: { ...validProvenance, schemaVersion: "3" as never },
  });
  assert.equal(invalidVersion.ok, false);
  if (!invalidVersion.ok) {
    assert.match(invalidVersion.errors.join("\n"), /provenance\.schemaVersion must be "1" or "2"/);
  }

  const missingPlaneV2 = validateBeamInput({
    kind: "moment",
    wavelengthUm: 1.064,
    d4SigmaDiameterXmm: 2.0,
    d4SigmaDiameterYmm: 2.1,
    waistPositionXmm: 10,
    waistPositionYmm: 11,
    m2x: 1.2,
    m2y: 1.3,
    provenance: { ...validProvenance, schemaVersion: "2" as never },
  });
  assert.equal(missingPlaneV2.ok, false);
  if (!missingPlaneV2.ok) {
    assert.match(missingPlaneV2.errors.join("\n"), /provenance\.plane must be "measured" or "recovered"/);
  }
});

test("P2 / R-13: schemaVersion 2 provenance validates measured and recovered planes", () => {
  const validMeasuredV2 = validateBeamInput({
    kind: "moment",
    wavelengthUm: 1.064,
    d4SigmaDiameterXmm: 2.0,
    d4SigmaDiameterYmm: 2.1,
    waistPositionXmm: 10,
    waistPositionYmm: 11,
    m2x: 1.2,
    m2y: 1.3,
    provenance: {
      ...validProvenance,
      schemaVersion: "2",
      plane: "measured",
      ensembleDigest: "ens-digest",
      ensembleCalibrationDigest: "cal-digest",
    },
  });
  assert.equal(validMeasuredV2.ok, true);

  const invalidMeasuredV2WithTrain = validateBeamInput({
    kind: "moment",
    wavelengthUm: 1.064,
    d4SigmaDiameterXmm: 2.0,
    d4SigmaDiameterYmm: 2.1,
    waistPositionXmm: 10,
    waistPositionYmm: 11,
    m2x: 1.2,
    m2y: 1.3,
    provenance: {
      ...validProvenance,
      schemaVersion: "2",
      plane: "measured",
      trainFingerprint: "train-sha" as never,
    },
  });
  assert.equal(invalidMeasuredV2WithTrain.ok, false);
  if (!invalidMeasuredV2WithTrain.ok) {
    assert.match(invalidMeasuredV2WithTrain.errors.join("\n"), /provenance\.trainFingerprint is forbidden for measured plane/);
  }

  const validRecoveredV2 = validateBeamInput({
    kind: "moment",
    wavelengthUm: 1.064,
    d4SigmaDiameterXmm: 2.0,
    d4SigmaDiameterYmm: 2.1,
    waistPositionXmm: 10,
    waistPositionYmm: 11,
    m2x: 1.2,
    m2y: 1.3,
    provenance: {
      ...validProvenance,
      schemaVersion: "2",
      plane: "recovered",
      zRefMm: 0,
      trainFingerprint: "train-fp",
      recoveryDigest: "recovery-dg",
      ensembleDigest: "ens-dg",
      ensembleCalibrationDigest: "cal-dg",
    },
  });
  assert.equal(validRecoveredV2.ok, true);

  const invalidRecoveredNonZeroZRef = validateBeamInput({
    kind: "moment",
    wavelengthUm: 1.064,
    d4SigmaDiameterXmm: 2.0,
    d4SigmaDiameterYmm: 2.1,
    waistPositionXmm: 10,
    waistPositionYmm: 11,
    m2x: 1.2,
    m2y: 1.3,
    provenance: {
      ...validProvenance,
      schemaVersion: "2",
      plane: "recovered",
      zRefMm: 15 as never,
      trainFingerprint: "train-fp",
      recoveryDigest: "recovery-dg",
      ensembleDigest: "ens-dg",
      ensembleCalibrationDigest: "cal-dg",
    },
  });
  assert.equal(invalidRecoveredNonZeroZRef.ok, false);
  if (!invalidRecoveredNonZeroZRef.ok) {
    assert.match(invalidRecoveredNonZeroZRef.errors.join("\n"), /provenance\.zRefMm must be 0 for recovered plane/);
  }

  const invalidRecoveredMissingTrain = validateBeamInput({
    kind: "moment",
    wavelengthUm: 1.064,
    d4SigmaDiameterXmm: 2.0,
    d4SigmaDiameterYmm: 2.1,
    waistPositionXmm: 10,
    waistPositionYmm: 11,
    m2x: 1.2,
    m2y: 1.3,
    provenance: {
      ...validProvenance,
      schemaVersion: "2",
      plane: "recovered",
      zRefMm: 0,
      recoveryDigest: "recovery-dg",
      ensembleDigest: "ens-dg",
      ensembleCalibrationDigest: "cal-dg",
    } as never,
  });
  assert.equal(invalidRecoveredMissingTrain.ok, false);
  if (!invalidRecoveredMissingTrain.ok) {
    assert.match(invalidRecoveredMissingTrain.errors.join("\n"), /provenance\.trainFingerprint must be a non-empty string/);
  }
});


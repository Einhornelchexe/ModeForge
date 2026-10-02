import assert from "node:assert/strict";
import test from "node:test";
import type { BeamInput } from "../../packages/core/src/index.ts";
import { simulateBeamline } from "../../packages/optics/src/index.ts";
import { assessRecoveryAperture } from "../../packages/caustic/src/recovery-aperture.ts";
import { measurementTrainFingerprint, type MeasurementTrain, type MeasurementTrainOptic } from "../../packages/caustic/src/train.ts";

const beam: BeamInput = {
  kind: "moment",
  wavelengthUm: 1.064,
  d4SigmaDiameterXmm: 4,
  d4SigmaDiameterYmm: 4,
  waistPositionXmm: 0,
  waistPositionYmm: 0,
  m2x: 1,
  m2y: 1,
};

function makeTrain(sourceToEntryMm: number): MeasurementTrain {
  const train: MeasurementTrain = {
    schemaVersion: "1",
    wavelengthUm: 1.064,
    campaignZRefMm: 0,
    optic: { kind: "thin-lens", focalLengthMm: 200, apertureRadiusMm: 2.5 },
    sourceToEntryMm,
    entryZmm: sourceToEntryMm,
    uncertainty: {
      sourceToEntry: { kind: "fixed" },
      entryZ: { kind: "fixed" },
      focalLength: { kind: "fixed" },
    },
    fingerprint: "",
  };
  return { ...train, fingerprint: measurementTrainFingerprint(train) };
}

test("H-03 source-plane covariance proves clipping at the closed-form eigenradius", () => {
  const result = assessRecoveryAperture({
    source: beam,
    train: makeTrain(0),
    spatialCrossMoments: { covXyMm2: 0.9 },
  });
  const expectedMargin = 2.5 / (2 * Math.sqrt(1.9));
  assert.equal(result.status, "clipped", "the source-plane principal axis clips the aperture");
  assert.equal(result.sourceAllowed, false, "a proven clip must block source adoption");
  assert.ok(result.minMarginModel !== null && Math.abs(result.minMarginModel - 1.25) < 1e-12, "model margin remains the coordinate-axis margin");
  assert.ok(result.minMarginModel !== null && expectedMargin < result.minMarginModel, "the eigenmargin is smaller than the model margin");
});

test("H-03 unknown cross moment is risk rather than a proven clip", () => {
  const result = assessRecoveryAperture({ source: beam, train: makeTrain(0), spatialCrossMoments: null });
  assert.equal(result.status, "risk", "unknown orientation cannot prove clipping");
  assert.equal(result.sourceAllowed, false, "unresolved clipping still blocks adoption");
});

test("H-03 source covariance is not transported to a downstream plane", () => {
  const withCovariance = assessRecoveryAperture({
    source: beam,
    train: makeTrain(50),
    spatialCrossMoments: { covXyMm2: 0.9 },
  });
  const withoutCovariance = assessRecoveryAperture({ source: beam, train: makeTrain(50), spatialCrossMoments: null });
  assert.notEqual(withCovariance.status, "clipped", "source-plane covariance cannot prove downstream clipping");
  assert.deepEqual(withCovariance, withoutCovariance, "downstream decisions use the same trace bound without covariance");
});

test("two-axis moment beams use the conservative lower margin for aperture status", () => {
  const statusAt = (factor: number): string => {
    const result = simulateBeamline({
      version: "0.1",
      beam,
      components: [{ id: "stop", kind: "aperture", apertureRadiusMm: factor * 2 }],
    });
    return (result.aperturePlanes ?? [])[0].status;
  };
  assert.equal(statusAt(1.2), "risk", "a lower bound below one is unresolved, not a clearance");
  // marginModel 1.8 would read clear on the larger axis; marginLower 1.8 / sqrt(2) = 1.27 keeps it at risk
  assert.equal(statusAt(1.8), "risk", "a two-axis moment beam is never clear below marginLower 1.5");
  assert.equal(statusAt(2.2), "clear", "a lower bound above 1.5 permits clear status");
});

test("axis-aligned round and elliptical design beams retain O-8.1 boundaries", () => {
  const statusAt = (factor: number, design: "gaussian" | "elliptical-gaussian"): string => {
    const beamInput: BeamInput = design === "gaussian"
      ? { kind: "gaussian", wavelengthUm: 1.064, waistRadiusMm: 1, waistPositionMm: 0 }
      : { kind: "elliptical-gaussian", wavelengthUm: 1.064, waistRadiusXmm: 1, waistRadiusYmm: 0.8, waistPositionXmm: 0, waistPositionYmm: 0 };
    const apertureRadiusMm = design === "gaussian" ? factor : factor;
    const result = simulateBeamline({
      version: "0.1",
      beam: beamInput,
      components: [{ id: "stop", kind: "aperture", apertureRadiusMm }],
    });
    return (result.aperturePlanes ?? [])[0].status;
  };
  for (const design of ["gaussian", "elliptical-gaussian"] as const) {
    assert.equal(statusAt(0.9, design), "clipped", `${design} at factor 0.9`);
    assert.equal(statusAt(1.2, design), "risk", `${design} at factor 1.2`);
    assert.equal(statusAt(1.49, design), "risk", `${design} at factor 1.49`);
    assert.equal(statusAt(2, design), "clear", `${design} at factor 2`);
  }
});

test("single-axis moment beams retain O-8.1 boundaries", () => {
  const statusAt = (factor: number): string => {
    const oneAxisMoment: BeamInput = {
      kind: "moment",
      wavelengthUm: 1.064,
      d4SigmaDiameterXmm: 2,
      waistPositionXmm: 0,
      m2x: 1,
    };
    const result = simulateBeamline({
      version: "0.1",
      beam: oneAxisMoment,
      components: [{ id: "stop", kind: "aperture", apertureRadiusMm: factor }],
    });
    return (result.aperturePlanes ?? [])[0].status;
  };
  assert.equal(statusAt(0.9), "clipped");
  assert.equal(statusAt(1.2), "risk");
  assert.equal(statusAt(1.49), "risk");
  assert.equal(statusAt(2), "clear");
});

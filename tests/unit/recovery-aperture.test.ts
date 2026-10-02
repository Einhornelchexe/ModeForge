import assert from "node:assert/strict";
import test from "node:test";
import type { BeamInput } from "../../packages/core/src/index.ts";
import { assessRecoveryAperture } from "../../packages/caustic/src/recovery-aperture.ts";
import {
  measurementTrainFingerprint,
  type MeasurementTrain,
  type MeasurementTrainOptic,
} from "../../packages/caustic/src/train.ts";
import { RECOVERY_REASON_APERTURE_COUPLING_UNRESOLVED } from "../../packages/caustic/src/recovery-contracts.ts";

// Lane H, H-03 (Plan/MESSSTRECKE_RUECKRECHNUNG_PLAN v2.md, "Stufe 2"):
// the mount check in front of a source release.
//
// The clearance reading that the beamline carries, `marginModel`, divides the
// clear radius by the LARGER of the two coordinate-axis radii, max(wx, wy).
// For a rotated elliptical beam that number is not a clearance at all: the beam
// reaches furthest along its principal axis, and that radius is larger than
// either coordinate radius. This file pins the case where the two readings
// disagree about whether the beam gets through, and it is written so that a
// return to the larger-axis reading makes it fail rather than pass.

// ---------------------------------------------------------------------------
// The one beam this file argues about
// ---------------------------------------------------------------------------

// Second-moment matrix at the mount, in mm^2:
//
//   C = [[1, 0.9], [0.9, 1]]
//
// Round in the coordinate axes, strongly elongated along its principal axis.
const COV_XX_MM2 = 1;
const COV_XY_MM2 = 0.9;

// Beam radii are second-moment radii, w = 2 * sqrt(C). The coordinate radius is
// therefore 2 mm on both axes; the source waist sits in the mount plane, so the
// radius read there is the waist radius itself.
const AXIS_RADIUS_MM = 2 * Math.sqrt(COV_XX_MM2);

// For [[1, rho], [rho, 1]] the eigenvalues are 1 +/- rho in closed form, so the
// principal-axis radius is 2 * sqrt(1 + rho) - computed here independently of
// the eigen solver the implementation uses.
const PRINCIPAL_RADIUS_MM = 2 * Math.sqrt(COV_XX_MM2 + COV_XY_MM2);

// The clear radius of the mount.
const MOUNT_RADIUS_MM = 2.5;

// The two readings the plan puts side by side.
const NAIVE_MARGIN = 1.25; // 2.5 / 2.0   -> looks like reserve
const TRUE_MARGIN = 0.9068453126375147; // 2.5 / 2.756809750418044 -> cut
// The orientation-free lower bound, r / sqrt(wx^2 + wy^2) = 2.5 / sqrt(8).
const RESERVE_LOWER = 0.8838834764831843;

const sourceBeam: BeamInput = {
  kind: "moment",
  wavelengthUm: 1.064,
  d4SigmaDiameterXmm: 2 * AXIS_RADIUS_MM,
  d4SigmaDiameterYmm: 2 * AXIS_RADIUS_MM,
  waistPositionXmm: 0,
  waistPositionYmm: 0,
  m2x: 1,
  m2y: 1,
};

function stamp(train: MeasurementTrain): MeasurementTrain {
  return { ...train, fingerprint: measurementTrainFingerprint(train) };
}

function trainWith(optic: MeasurementTrainOptic): MeasurementTrain {
  return stamp({
    schemaVersion: "1",
    wavelengthUm: 1.064,
    campaignZRefMm: 0,
    optic,
    // The waist sits in the mount plane, so the radius evaluated there is the
    // waist radius and the pinned numbers stay exact.
    sourceToEntryMm: 0,
    entryZmm: 0,
    uncertainty: {
      sourceToEntry: { kind: "fixed" },
      entryZ: { kind: "fixed" },
      focalLength: { kind: "fixed" },
    },
    fingerprint: "",
  });
}

function thinLensTrain(apertureRadiusMm: number): MeasurementTrain {
  return trainWith({ kind: "thin-lens", focalLengthMm: 200, apertureRadiusMm });
}

function relative(actual: number, expected: number): number {
  return Math.abs((actual - expected) / expected);
}

// ---------------------------------------------------------------------------
// The case the barrier exists for
// ---------------------------------------------------------------------------

test("H-03: a rotated beam that the larger axis radius clears is cut by its principal axis", () => {
  // The three numbers of the audit reproduction, each checked against the
  // closed form rather than against the implementation.
  assert.ok(
    relative(PRINCIPAL_RADIUS_MM, 2.756809750418044) < 1e-12,
    "principal-axis radius must be 2.756809750418044 mm",
  );
  assert.ok(PRINCIPAL_RADIUS_MM > AXIS_RADIUS_MM, "the principal axis reaches beyond both coordinate axes");
  assert.equal(MOUNT_RADIUS_MM / AXIS_RADIUS_MM, NAIVE_MARGIN);
  assert.ok(relative(MOUNT_RADIUS_MM / PRINCIPAL_RADIUS_MM, TRUE_MARGIN) < 1e-12);
  // The larger-axis reading claims a quarter of reserve; the beam in truth
  // misses the clear radius by about nine percent.
  assert.ok(NAIVE_MARGIN > 1 && TRUE_MARGIN < 1);

  const result = assessRecoveryAperture({
    source: sourceBeam,
    train: thinLensTrain(MOUNT_RADIUS_MM),
    spatialCrossMoments: { covXyMm2: COV_XY_MM2 },
  });

  // This is the assertion that fails the moment anyone decides max(wx, wy) is
  // good enough: on that reading the verdict is `risk`, not `clipped`.
  assert.equal(result.status, "clipped");
  assert.equal(result.sourceAllowed, false);
  assert.deepEqual(result.reasons, ["aperture-clipped"]);

  // The misleading number is still reported, so the surface can show both.
  assert.equal(result.minMarginModel, NAIVE_MARGIN);
  assert.equal(result.minMarginLower, RESERVE_LOWER);
  assert.ok(result.bindingPlane, "the binding plane must be named");
  assert.equal(result.bindingPlane.marginModel, NAIVE_MARGIN);
  assert.equal(result.bindingPlane.plane, "entry");
});

test("H-03: the cut verdict turns over at the principal-axis radius, not at the larger axis radius", () => {
  // Every clear radius in this band leaves the larger-axis reading above one -
  // it sees reserve everywhere - while the beam is provably cut throughout.
  for (const mountRadiusMm of [2.05, 2.2, 2.4, 2.5, 2.6, 2.7, 2.75]) {
    const result = assessRecoveryAperture({
      source: sourceBeam,
      train: thinLensTrain(mountRadiusMm),
      spatialCrossMoments: { covXyMm2: COV_XY_MM2 },
    });
    assert.ok(
      result.minMarginModel !== null && result.minMarginModel > 1,
      `the larger-axis reading clears the beam at r = ${mountRadiusMm} mm`,
    );
    assert.equal(result.status, "clipped", `r = ${mountRadiusMm} mm must be reported as cut`);
    assert.equal(result.sourceAllowed, false);
  }

  // Immediately below the principal-axis radius the cut is proven.
  const below = assessRecoveryAperture({
    source: sourceBeam,
    train: thinLensTrain(PRINCIPAL_RADIUS_MM * (1 - 1e-9)),
    spatialCrossMoments: { covXyMm2: COV_XY_MM2 },
  });
  assert.equal(below.status, "clipped");

  // Immediately above it, it is not. It does not become a clearance either:
  // the orientation-free reserve is still under one, so the source stays shut.
  const above = assessRecoveryAperture({
    source: sourceBeam,
    train: thinLensTrain(PRINCIPAL_RADIUS_MM * (1 + 1e-9)),
    spatialCrossMoments: { covXyMm2: COV_XY_MM2 },
  });
  assert.notEqual(above.status, "clipped");
  assert.equal(above.status, "risk");
  assert.equal(above.sourceAllowed, false);
});

// ---------------------------------------------------------------------------
// A possible cut is not a proven cut
// ---------------------------------------------------------------------------

test("H-03: without cross moments the same mount yields an unresolved risk, never a proven cut", () => {
  const result = assessRecoveryAperture({
    source: sourceBeam,
    train: thinLensTrain(MOUNT_RADIUS_MM),
    spatialCrossMoments: null,
  });

  // The orientation of the beam is unknown, so nothing is proven. The verdict
  // stays `risk` - reporting `clipped` here would claim knowledge the input
  // does not carry - and the source is still withheld.
  assert.equal(result.status, "risk");
  assert.equal(result.sourceAllowed, false);
  assert.ok(result.reasons.includes(RECOVERY_REASON_APERTURE_COUPLING_UNRESOLVED));
  assert.ok(result.reasons.includes("aperture-risk"));
  assert.ok(!result.reasons.includes("aperture-clipped"));

  // 2.5 / sqrt(8): the reserve that holds for every orientation.
  assert.equal(result.minMarginLower, RESERVE_LOWER);
  assert.equal(result.minMarginLower, MOUNT_RADIUS_MM / Math.sqrt(2 * AXIS_RADIUS_MM ** 2));
  assert.ok(result.minMarginLower < 1, "a reserve below one cannot rule out a cut");
  assert.equal(result.minMarginModel, NAIVE_MARGIN);
});

test("H-03: the orientation-free reserve is what opens the mount, at exactly one", () => {
  // sqrt(wx^2 + wy^2) = sqrt(8) mm: at this clear radius the reserve is exactly
  // one and no orientation of the beam can be cut.
  const exact = Math.sqrt(2 * AXIS_RADIUS_MM ** 2);
  const atOne = assessRecoveryAperture({
    source: sourceBeam,
    train: thinLensTrain(exact),
    spatialCrossMoments: null,
  });
  assert.equal(atOne.minMarginLower, 1);
  assert.equal(atOne.status, "risk");
  assert.equal(atOne.sourceAllowed, true);

  // A hair under it, nothing can be ruled out and the source stays shut.
  const underOne = assessRecoveryAperture({
    source: sourceBeam,
    train: thinLensTrain(exact * (1 - 1e-9)),
    spatialCrossMoments: null,
  });
  assert.ok(underOne.minMarginLower !== null && underOne.minMarginLower < 1);
  assert.equal(underOne.sourceAllowed, false);
  assert.ok(underOne.reasons.includes(RECOVERY_REASON_APERTURE_COUPLING_UNRESOLVED));
});

test("H-03: a mount wide enough for every orientation clears the beam, with or without cross moments", () => {
  const wide = 6;
  const withCross = assessRecoveryAperture({
    source: sourceBeam,
    train: thinLensTrain(wide),
    spatialCrossMoments: { covXyMm2: COV_XY_MM2 },
  });
  const withoutCross = assessRecoveryAperture({
    source: sourceBeam,
    train: thinLensTrain(wide),
    spatialCrossMoments: null,
  });

  assert.equal(withCross.status, "clear");
  assert.equal(withCross.sourceAllowed, true);
  assert.deepEqual(withCross.reasons, []);
  // Once the reserve carries every orientation, knowing the cross moment
  // changes nothing: the control case of the coupling campaign.
  assert.deepEqual(withoutCross, withCross);
  assert.ok(withCross.minMarginLower !== null && withCross.minMarginLower >= 1.5);
});

test("H-03: a reserve between one and one and a half is releasable but stays flagged", () => {
  const result = assessRecoveryAperture({
    source: sourceBeam,
    train: thinLensTrain(3.2),
    spatialCrossMoments: { covXyMm2: COV_XY_MM2 },
  });
  assert.equal(result.status, "risk");
  assert.equal(result.sourceAllowed, true);
  assert.deepEqual(result.reasons, ["aperture-risk"]);
  assert.ok(result.minMarginLower !== null && result.minMarginLower >= 1 && result.minMarginLower < 1.5);
});

// ---------------------------------------------------------------------------
// Mounts that cannot be judged
// ---------------------------------------------------------------------------

test("H-03: an undeclared mount is not a clearance, and an optic that cannot be walked is refused", () => {
  const undeclared = assessRecoveryAperture({
    source: sourceBeam,
    train: trainWith({ kind: "thin-lens", focalLengthMm: 200 }),
    spatialCrossMoments: { covXyMm2: COV_XY_MM2 },
  });
  // Nothing was declared, so nothing is checked - and nothing is claimed
  // either: both readings stay absent instead of reporting a reserve.
  assert.equal(undeclared.status, "not-declared");
  assert.equal(undeclared.minMarginModel, null);
  assert.equal(undeclared.minMarginLower, null);
  assert.equal(undeclared.bindingPlane, null);
  assert.deepEqual(undeclared.reasons, ["not-declared"]);

  const cylindrical = assessRecoveryAperture({
    source: sourceBeam,
    train: trainWith({
      kind: "cylindrical-lens",
      focalLengthMm: 200,
      axis: "x",
      apertureRadiusMm: MOUNT_RADIUS_MM,
    }),
    spatialCrossMoments: { covXyMm2: COV_XY_MM2 },
  });
  assert.equal(cylindrical.status, "unavailable");
  assert.equal(cylindrical.sourceAllowed, false);
  assert.deepEqual(cylindrical.reasons, ["unavailable"]);
  assert.equal(cylindrical.minMarginModel, null);
});

test("H-03: the same verdict holds at a surface inside a stack, and the binding surface is named", () => {
  const stack = trainWith({
    kind: "surface-stack",
    name: "probe-stack",
    surfaces: [
      {
        radiusMm: 100,
        thicknessAfterMm: 5,
        refractiveIndexAfter: 1.5,
        apertureRadiusMm: MOUNT_RADIUS_MM,
        materialAfter: "GLASS",
      },
      { radiusMm: -100, thicknessAfterMm: 0, refractiveIndexAfter: 1, apertureRadiusMm: MOUNT_RADIUS_MM },
    ],
  });

  const result = assessRecoveryAperture({
    source: sourceBeam,
    train: stack,
    spatialCrossMoments: { covXyMm2: COV_XY_MM2 },
  });
  assert.equal(result.status, "clipped");
  assert.equal(result.sourceAllowed, false);
  assert.equal(result.minMarginModel, NAIVE_MARGIN);
  assert.ok(result.bindingPlane, "the binding surface must be named");
  assert.equal(result.bindingPlane.plane, "surface");
  assert.equal(result.bindingPlane.surfaceIndex, 0);

  const unresolved = assessRecoveryAperture({
    source: sourceBeam,
    train: stack,
    spatialCrossMoments: null,
  });
  assert.equal(unresolved.status, "risk");
  assert.equal(unresolved.sourceAllowed, false);
  assert.ok(unresolved.reasons.includes(RECOVERY_REASON_APERTURE_COUPLING_UNRESOLVED));
});

// ---------------------------------------------------------------------------
// Purity
// ---------------------------------------------------------------------------

test("H-03: the mount check is a pure function - no mutation, and repeated calls agree", () => {
  const train = thinLensTrain(MOUNT_RADIUS_MM);
  const cross = { covXyMm2: COV_XY_MM2 };
  const beamBefore = JSON.stringify(sourceBeam);
  const trainBefore = JSON.stringify(train);
  const crossBefore = JSON.stringify(cross);

  const first = assessRecoveryAperture({ source: sourceBeam, train, spatialCrossMoments: cross });
  const second = assessRecoveryAperture({ source: sourceBeam, train, spatialCrossMoments: cross });

  assert.deepEqual(first, second);
  assert.equal(JSON.stringify(sourceBeam), beamBefore, "the source beam must not be touched");
  assert.equal(JSON.stringify(train), trainBefore, "the measurement train must not be touched");
  assert.equal(JSON.stringify(cross), crossBefore, "the cross moments must not be touched");
});

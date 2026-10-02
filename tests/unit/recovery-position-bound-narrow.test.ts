import assert from "node:assert/strict";
import test from "node:test";
import type { CausticCampaignFit } from "../../packages/caustic/src/contracts.ts";
import {
  CONDITIONING_TARGET_WAIST_SPREAD,
  calculateSymmetricPositionBound,
  deembedCampaignFit,
} from "../../packages/caustic/src/deembed.ts";
import {
  measurementTrainFingerprint,
  type MeasurementTrain,
} from "../../packages/caustic/src/train.ts";

// ---------------------------------------------------------------------------
// The verdict of the position bound: honesty instead of a finer grid.
//
// The search samples the back-calculated waist along the entry position. A
// crossing that the search finds is a fact; the ABSENCE of a crossing is not.
// A peak narrower than the sampling distance hides between two grid points, no
// matter how fine a fixed grid is, so `insensitive` is a claim about the whole
// response and needs a certificate that bounds it over the entire scanned
// reach. Without such a certificate the honest verdict is `undetermined`.
//
// These tests pin that distinction, the reproduced counter-example, the
// certified flat case, the refusal of a certificate that certifies nothing,
// and the two production numbers that must not move.
// ---------------------------------------------------------------------------

/** Scan limit of the production search, in mm: a position tolerance beyond ten
 *  metres says nothing about a measurement train, so the search stops there
 *  instead of scanning forever. */
const SCAN_LIMIT_MM = 10000;

test("a peak narrower than the sampling distance is never called insensitive", () => {
  const peakCenterMm = 0.0153;
  const peakWidthMm = 1e-5;
  const peakHeight = 0.02;
  const response = (deltaMm: number): number =>
    1 + peakHeight * Math.exp(-(((deltaMm - peakCenterMm) / peakWidthMm) ** 2));

  const result = calculateSymmetricPositionBound(1, response);

  // First crossing of the one percent threshold:
  // 1 + 0.02 * exp(-((d - a) / w)^2) = 1.01  with a = 0.0153 mm, w = 1e-5 mm
  // gives d = a - w * sqrt(ln 2) = 0.015291674453888422 mm.
  const crossingMm = peakCenterMm - peakWidthMm * Math.sqrt(Math.LN2);

  assert.notEqual(
    result.reason,
    "insensitive",
    "a grid that never lands on the peak cannot certify that the response is flat",
  );
  if (result.bound === null) {
    assert.equal(
      result.reason,
      "undetermined",
      "without a bracketed crossing the honest verdict is undetermined",
    );
    return;
  }
  assert.ok(
    result.bound < crossingMm,
    `bound ${result.bound} mm must stay strictly below the true crossing ${crossingMm} mm`,
  );
});

test("the production pins for f = 25 mm and f = 100 mm stay in place", () => {
  // Production benchmark train: a 1 mm source waist 250 mm in front of a 25 mm
  // thin lens; the fit describes the image waist 25.01603730582531 mm behind the
  // entry plane with an image waist radius of 0.00844256565145702 mm.
  const fitZRefMm = 25.01603730582531;
  const imageWaistMm = 0.00844256565145702;
  const lambdaUm = 1.064;
  const zRMm = (Math.PI * imageWaistMm * imageWaistMm) / (lambdaUm * 1e-3);
  const thetaRad = (lambdaUm * 1e-3) / (Math.PI * imageWaistMm);

  const fit: CausticCampaignFit = {
    schemaVersion: "1",
    x: {
      axis: "x",
      w0Mm: imageWaistMm,
      z0Mm: fitZRefMm,
      zRMm,
      thetaRad,
      m2: 1,
      m2CanonicalizedNominal: false,
      scaling: { zcMm: 0, zsMm: 1 },
      kappaR: 1,
      rank: 3,
      lackOfFit: null,
      gates: {
        nGroups: 12,
        nNear: 6,
        nFar: 6,
        nBefore: 6,
        nAfter: 6,
        rankOk: true,
        conditionOk: true,
        physicalOk: true,
        lofOk: null,
        planesOk: true,
      },
      fitStatus: "ready",
      reasons: [],
      a: thetaRad * thetaRad,
      b: 0,
      c: imageWaistMm * imageWaistMm,
    },
    y: {
      axis: "y",
      w0Mm: imageWaistMm,
      z0Mm: fitZRefMm,
      zRMm,
      thetaRad,
      m2: 1,
      m2CanonicalizedNominal: false,
      scaling: { zcMm: 0, zsMm: 1 },
      kappaR: 1,
      rank: 3,
      lackOfFit: null,
      gates: {
        nGroups: 12,
        nNear: 6,
        nFar: 6,
        nBefore: 6,
        nAfter: 6,
        rankOk: true,
        conditionOk: true,
        physicalOk: true,
        lofOk: null,
        planesOk: true,
      },
      fitStatus: "ready",
      reasons: [],
      a: thetaRad * thetaRad,
      b: 0,
      c: imageWaistMm * imageWaistMm,
    },
    xyDiagnostic: null,
    sigmaAtRef: {
      x: [(imageWaistMm * imageWaistMm) / 4, (thetaRad * thetaRad) / 4, 0],
      y: [(imageWaistMm * imageWaistMm) / 4, (thetaRad * thetaRad) / 4, 0],
    },
    includedGroupIds: [],
    excludedGroups: [],
    campaignPlaneStatus: "usable",
    source: "intrinsic",
    wavelengthUm: lambdaUm,
    zRefMm: fitZRefMm,
    campaignFingerprint: "pinned-campaign",
    fingerprint: "pinned-fit",
    warnings: [],
  };

  const train: MeasurementTrain = {
    schemaVersion: "1",
    wavelengthUm: lambdaUm,
    campaignZRefMm: fitZRefMm,
    optic: { kind: "thin-lens", focalLengthMm: 25 },
    sourceToEntryMm: 250,
    entryZmm: 0,
    uncertainty: {
      sourceToEntry: { kind: "fixed" },
      entryZ: { kind: "fixed" },
      focalLength: { kind: "fixed" },
    },
    fingerprint: "",
  };
  train.fingerprint = measurementTrainFingerprint(train);

  const recovery = deembedCampaignFit(fit, train);
  if (!recovery.ok) {
    assert.fail(
      `the pinned measurement train must be back-calculated: ${recovery.errors.join("; ")}`,
    );
  }

  // The f = 25 mm bound is the production pin. It stays bit-exact because the
  // search that brackets it is untouched: only the verdict for a search that
  // found NO crossing moved, and this configuration does produce a crossing.
  assert.equal(
    recovery.value.conditioning.neededEntryZMm,
    0.018046436356703666,
    "the f = 25 mm position bound is a production pin and must stay bit-exact",
  );

  const advice100 = recovery.value.conditioning.x.advice.find(
    (entry) => entry.focalLengthMm === 100,
  );
  if (advice100 === undefined) {
    assert.fail("the advice for the longer focal length must be reported");
  }

  // Named tolerance for the advice pin: the value comes out of sixty bisection
  // steps of a replaced root finder, so the campaign pins the root and not its
  // last bit. 2e-6 mm is a micrometre scale - seven orders above the observed
  // float-to-float scatter (1.4e-14 mm) and far below the displayed precision.
  const ADVICE_PIN_TOLERANCE_MM = 2e-6;
  assert.ok(
    advice100.neededEntryZMm !== null &&
      Math.abs(advice100.neededEntryZMm - 0.34000046194282874) <= ADVICE_PIN_TOLERANCE_MM,
    `the advice bound ${advice100.neededEntryZMm} mm must match the pinned 0.34000046194282874 mm within ${ADVICE_PIN_TOLERANCE_MM} mm`,
  );
});

test("a certified flat response keeps the verdict insensitive while the same response stays undetermined without a certificate", () => {
  const relativeSlopePerMm = 1e-8;
  const response = (deltaMm: number): number => 1 + relativeSlopePerMm * deltaMm;

  const certified = calculateSymmetricPositionBound(1, response, CONDITIONING_TARGET_WAIST_SPREAD, {
    reachMm: SCAN_LIMIT_MM,
    maxRelativeSlopePerMm: relativeSlopePerMm,
  });
  assert.equal(certified.bound, null, "a flat response has no crossing inside the scanned reach");
  assert.equal(
    certified.reason,
    "insensitive",
    "a certificate bounding the deviation over the whole scanned reach proves insensitivity",
  );

  const uncertified = calculateSymmetricPositionBound(1, response, CONDITIONING_TARGET_WAIST_SPREAD);
  assert.equal(uncertified.bound, null);
  assert.equal(
    uncertified.reason,
    "undetermined",
    "the same response without a certificate is a guess and must not be called insensitive",
  );
});

test("a certificate that does not cover the scanned reach or does not bound the deviation is refused", () => {
  const relativeSlopePerMm = 1e-8;
  const response = (deltaMm: number): number => 1 + relativeSlopePerMm * deltaMm;

  const shortReach = calculateSymmetricPositionBound(1, response, CONDITIONING_TARGET_WAIST_SPREAD, {
    reachMm: SCAN_LIMIT_MM / 10,
    maxRelativeSlopePerMm: relativeSlopePerMm,
  });
  assert.equal(shortReach.bound, null);
  assert.equal(
    shortReach.reason,
    "undetermined",
    "a certificate that stops short of the scanned reach leaves the rest of the reach undecided",
  );

  // 1e-3 per mm over ten metres permits a deviation of a thousand percent, so
  // it bounds nothing that matters and cannot serve as a proof of flatness.
  const looseBound = calculateSymmetricPositionBound(1, response, CONDITIONING_TARGET_WAIST_SPREAD, {
    reachMm: SCAN_LIMIT_MM,
    maxRelativeSlopePerMm: 1e-3,
  });
  assert.equal(looseBound.bound, null);
  assert.equal(
    looseBound.reason,
    "undetermined",
    "a certificate whose product exceeds the target spread is no flatness proof",
  );
});

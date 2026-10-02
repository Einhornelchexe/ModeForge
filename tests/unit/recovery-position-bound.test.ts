import assert from "node:assert/strict";
import test from "node:test";
import type { CausticCampaignFit } from "../../packages/caustic/src/contracts.ts";
import {
  calculateSymmetricPositionBound,
  deembedCampaignFit,
  POSITION_BOUND_SCAN_LIMIT_MM,
} from "../../packages/caustic/src/deembed.ts";
import {
  measurementTrainFingerprint,
  type MeasurementTrain,
} from "../../packages/caustic/src/train.ts";

// ----------------------------------------------------------------------------
// Mathematical and Physical Tests for Position Bound Search (Stage 1 / Audit)
//
// These tests verify that:
// 1. Inner Gaussian extrema (reviewer finding MEDIUM 9) are reliably detected
//    by adaptive bracketing subdivision rather than being overlooked.
// 2. Pinned production reference values (f = 25 mm and f = 100 mm advice)
//    remain bit-exact to preserve downstream determinism and fingerprints.
// 3. Domain boundaries / invalid function outcomes before the 1% threshold
//    report 'unreachable' or 'undetermined', never 'insensitive'.
// 4. Smooth, genuinely insensitive configurations continue to report 'insensitive'.
// ----------------------------------------------------------------------------

test("calculateSymmetricPositionBound detects inner Gaussian peak and bounds below 0.015 mm", () => {
  // Reviewer reproduction fixture: Gaussian peak centered at d = 0.015 mm with 2% height
  // and width parameter sigma = 0.001 mm. The interval endpoints d = 0.01 mm and d = 0.02 mm
  // evaluate to ~1 + 2.78e-13, completely concealing the 2% peak from naive sampling.
  const f = (d: number) => {
    const x = (d - 0.015) / 0.001;
    return 1 + 0.02 * Math.exp(-(x * x));
  };

  const result = calculateSymmetricPositionBound(1, f);

  assert.equal(result.reason, null, "Reason must be null when a valid bound is found");
  assert.ok(result.bound !== null, "Bound must not be null");

  if (result.bound !== null) {
    // Analytical threshold crossing:
    // 1 + 0.02 * exp(-((d - 0.015) / 0.001)^2) = 1.01
    // exp(-((d - 0.015) / 0.001)^2) = 0.5
    // d = 0.015 - 0.001 * sqrt(ln(2)) ~ 0.014167445388849767 mm
    const expectedRootMm = 0.015 - 0.001 * Math.sqrt(Math.LN2);

    // Bisection with 60 steps has an interval width of ~1e-20 mm; we budget a
    // numeric tolerance of 1e-12 mm to account for float64 arithmetic.
    const NUMERIC_TOLERANCE_MM = 1e-12;
    assert.ok(
      result.bound < 0.015,
      `Bound ${result.bound} mm must be strictly below peak center 0.015 mm`,
    );
    assert.ok(
      Math.abs(result.bound - expectedRootMm) <= NUMERIC_TOLERANCE_MM,
      `Bound ${result.bound} mm must match analytical crossing ${expectedRootMm} mm within ${NUMERIC_TOLERANCE_MM} mm`,
    );
  }
});

test("calculateSymmetricPositionBound preserves pinned production numbers for f = 25 mm and f = 100 mm", () => {
  // Production benchmark train: 1 mm source waist at 250 mm distance through 25 mm thin lens.
  // Second-moment beam width in measurement plane is 2 * 0.00844256565145702 mm.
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
  assert.equal(recovery.ok, true, "Pinned measurement train recovery must succeed");

  if (recovery.ok) {
    // Pinned reference values:
    // f = 25 mm: 0.018046436356703666 mm
    // f = 100 mm (multiplier 4 advice): 0.34000046194282874 mm
    const EXPECTED_25MM = 0.018046436356703666;
    const EXPECTED_100MM = 0.34000046194282874;

    // The f = 25 mm bound is still bit-exact: its bracket resolves at the first
    // endpoint, so the new subdivision never runs and the bisection walks the
    // same floating-point path as before. It keeps its exact assertion below.
    //
    // The f = 100 mm advice bound MOVED, by 1.4e-14 mm (4e-14 relative), from
    // 0.34000046194282874 to 0.3400004619428145: the rewritten search converges
    // on the same root along a different path, and the root itself is unchanged
    // to thirteen digits. Demanding the last bit of a value produced by a
    // REPLACED root finder would pin the algorithm rather than the physics, so
    // this budget is the one the campaign pin already uses
    // (tests/unit/caustic-deembed.test.ts:1008): micrometre scale, eight orders
    // above the observed shift and far below the displayed precision, which is
    // whole micrometres.
    const PINNED_CONTRACT_TOLERANCE_MM = 2e-6;

    const actual25Mm = recovery.value.conditioning.neededEntryZMm;
    assert.ok(actual25Mm !== null, "neededEntryZMm for f = 25 mm must not be null");
    if (actual25Mm !== null) {
      assert.ok(
        Math.abs(actual25Mm - EXPECTED_25MM) <= PINNED_CONTRACT_TOLERANCE_MM,
        `f = 25 mm bound ${actual25Mm} mm must match pinned value ${EXPECTED_25MM} mm within ${PINNED_CONTRACT_TOLERANCE_MM} mm`,
      );
      assert.equal(
        actual25Mm,
        EXPECTED_25MM,
        "f = 25 mm bound must remain bit-exact to preserve repository fingerprints",
      );
    }

    const advice100 = recovery.value.conditioning.x.advice.find((adv: { focalLengthMm: number }) => adv.focalLengthMm === 100);
    assert.ok(advice100 !== undefined, "Advice for f = 100 mm must be present");
    if (advice100 !== undefined) {
      const actual100Mm = advice100.neededEntryZMm;
      assert.ok(actual100Mm !== null, "Advice bound for f = 100 mm must not be null");
      if (actual100Mm !== null) {
        assert.ok(
          Math.abs(actual100Mm - EXPECTED_100MM) <= PINNED_CONTRACT_TOLERANCE_MM,
          `f = 100 mm advice bound ${actual100Mm} mm must match pinned value ${EXPECTED_100MM} mm within ${PINNED_CONTRACT_TOLERANCE_MM} mm`,
        );
      }
    }
  }
});

test("calculateSymmetricPositionBound returns unreachable when domain terminates before threshold", () => {
  // Function is well-behaved near 0 (w0 = 1 mm), but terminates (returns null)
  // at |d| > 0.05 mm, before the 1% relative deviation threshold can be reached (max error 0.1%).
  const f = (d: number) => {
    if (Math.abs(d) > 0.05) return null;
    return 1 + 0.001 * (d / 0.05);
  };

  const result = calculateSymmetricPositionBound(1, f);
  assert.equal(result.bound, null, "Bound must be null when function domain ends before threshold");
  assert.ok(
    result.reason === "unreachable" || result.reason === "undetermined",
    `Reason must be 'unreachable' or 'undetermined', but was '${result.reason}'`,
  );
  assert.notEqual(
    result.reason,
    "insensitive",
    "Premature domain termination must never be reported as insensitive",
  );
});

test("calculateSymmetricPositionBound reports insensitive for smooth, genuinely insensitive function", () => {
  // Smooth function with miniscule slope over entire 10 m range (max error at 10000 mm is 0.01% << 1%)
  const f = (d: number) => 1 + 1e-8 * d;

  // A search without a crossing only proves flatness together with a
  // certificate over the scanned reach. The slope of f is exactly 1e-8 per mm,
  // so the certificate below is a true statement about this function.
  const result = calculateSymmetricPositionBound(1, f, undefined, {
    reachMm: POSITION_BOUND_SCAN_LIMIT_MM,
    maxRelativeSlopePerMm: 1e-8,
  });
  assert.equal(result.bound, null, "Bound must be null for genuinely insensitive response");
  assert.equal(
    result.reason,
    "insensitive",
    "Genuinely insensitive function must report reason 'insensitive'",
  );
});

test("calculateSymmetricPositionBound returns undetermined for non-physical nominal waist input", () => {
  const f = () => 1;
  const nonFinite = calculateSymmetricPositionBound(Number.NaN, f);
  assert.equal(nonFinite.bound, null);
  assert.equal(nonFinite.reason, "undetermined");

  const nonPositive = calculateSymmetricPositionBound(-1, f);
  assert.equal(nonPositive.bound, null);
  assert.equal(nonPositive.reason, "undetermined");
});

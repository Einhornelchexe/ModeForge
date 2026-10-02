import assert from "node:assert/strict";
import test from "node:test";
import { umToMm } from "../../packages/core/src/index.ts";
import type {
  CampaignCalibration,
  CausticCampaignInput,
  CausticFrameObservation,
  CausticGroupInput,
  CausticPlaneGroup,
} from "../../packages/caustic/src/contracts.ts";
import { observationFingerprint } from "../../packages/caustic/src/fingerprint.ts";
import {
  SOURCE_PRODUCT_UNAVAILABLE,
  fitAggregatedCampaign,
  fitCausticCampaign,
  orderPlaneGroups,
} from "../../packages/caustic/src/fit.ts";
import { aggregateCausticPlaneGroup } from "../../packages/caustic/src/group.ts";
import { fitQuadratic } from "../../packages/caustic/src/scaling.ts";

// ---------------------------------------------------------------------------
// HIGH of the Sol review (2026-09-23): the source-product precondition held for
// DELIVERED requests only.
//
// `fitAggregatedCampaign` skipped the check whenever the fit declared
// `source: "intrinsic"`, so groups whose s block was aggregated from the
// DELIVERED product could be handed to an intrinsic fit and came back `ready`:
// both axes consumed delivered second moments while the cross-moment diagnostic
// consumed the intrinsic ones. One campaign, two products, and a label that
// claimed the honest one.
//
// The tests below pin the named refusal in that direction (1), the unchanged
// numbers of an honest intrinsic fit (2) and the MATERIAL width difference
// between the two products (3).
// ---------------------------------------------------------------------------

const WAVELENGTH_UM = 1.064;
const LAMBDA_MM = umToMm(WAVELENGTH_UM);
/** Reference caustic: waist radius, beam-quality factor and waist position. */
const TRUTH = { w0Mm: 0.2, m2: 1.3, z0Mm: 50 };
const THETA_RAD = (TRUTH.m2 * LAMBDA_MM) / (Math.PI * TRUTH.w0Mm);
const A_MM = THETA_RAD * THETA_RAD;
const B_MM = -2 * A_MM * TRUTH.z0Mm;
const C_MM2 = TRUTH.w0Mm * TRUTH.w0Mm + A_MM * TRUTH.z0Mm * TRUTH.z0Mm;
const Z_R_MM = TRUTH.w0Mm / THETA_RAD;

function sAt(zMm: number): number {
  return A_MM * zMm * zMm + B_MM * zMm + C_MM2;
}

/** Twelve planes on the reference design: +-0.2/0.6/1.0/2.0/2.5/3.0 Rayleigh lengths. */
const REFERENCE_Z_MM: number[] = [0.2, 0.6, 1.0, 2.0, 2.5, 3.0].flatMap((factor) => [
  TRUTH.z0Mm - factor * Z_R_MM,
  TRUTH.z0Mm + factor * Z_R_MM,
]);

const CALIBRATION: CampaignCalibration = {
  pitchX: { kind: "fixed" },
  pitchY: { kind: "fixed" },
  wavelength: { kind: "fixed" },
  zOrigin: { kind: "fixed" },
  zScale: { kind: "fixed" },
  prng: { name: "mulberry32-v1", seed: 4711 },
};

/** Deterministic zero-mean frame pattern: relative scatter of s plus centroid wander. */
const FRAME_FACTORS = [-1, -0.6, -0.2, 0.2, 0.6, 1];
const RELATIVE_S_SCATTER = 0.006;
/**
 * Centroid wander of the frame pattern in mm. Chosen so that the projected
 * jitter of a group is detected and the delivered product is an estimate rather
 * than an upper bound. The per-frame centroid error is deliberately zero, as in
 * the other product fixtures: a positive error covariance makes the PSD gate
 * compare the negative eigenvalue of this almost rank-1 pattern against the
 * noise projection of the null and refuses the product some of the time, which
 * is not what these tests are about.
 */
const CENTROID_WANDER_MM = 0.07;
const CENTROID_ERROR_MM2 = 0;

/**
 * Tolerance of the intrinsic waist radius. The bound is NUMERICAL and not
 * physical: the frame pattern moves s by 0.6 %, which moves the fitted waist by
 * far below a nanometre on this fixture, whereas the product switch the tests
 * hunt moves it by 0.0217 mm - more than four orders of magnitude above this
 * bound. Anything loose enough to hide the switch would defeat the control.
 */
const INTRINSIC_W0_TOLERANCE_MM = 1e-6;
/**
 * Material width difference between the two products. The delivered centroid
 * wander adds 2.2867e-3 mm^2 to every group moment, which moves the waist
 * radius by 0.0217 mm - twice this bound and roughly 2 % of the D4-sigma width
 * of the fixture. A difference below 0.01 mm would be a digest difference and
 * not a physical one.
 */
const MATERIAL_WIDTH_GAP_MM = 0.01;
/**
 * Material difference of the second moments themselves. The delivered product
 * adds 4 * 2.2867e-3 mm^2 = 9.1e-3 mm^2 to s; the bound is less than half of
 * that, so rounding noise cannot reach it.
 */
const MATERIAL_S_GAP_MM2 = 4e-3;

function makeFrame(spec: {
  frameId: string;
  zMm: number;
  covXxMm2: number;
  covYyMm2: number;
  covXyMm2: number;
  centroidXmm: number;
  centroidYmm: number;
}): CausticFrameObservation {
  const sx = 4 * spec.covXxMm2;
  const sy = 4 * spec.covYyMm2;
  const observation: CausticFrameObservation = {
    schemaVersion: "1",
    frameId: spec.frameId,
    zMm: spec.zMm,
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
      // Energy weights - and with them every delivered product - exist only for
      // a frame that declares BOTH scales (packages/caustic/src/group.ts).
      exposureScale: 1,
      gainScale: 1,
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
      centroidXmm: spec.centroidXmm,
      centroidYmm: spec.centroidYmm,
      covXxMm2: spec.covXxMm2,
      covYyMm2: spec.covYyMm2,
      covXyMm2: spec.covXyMm2,
    },
    widths: {
      wxMm: Math.sqrt(sx),
      wyMm: Math.sqrt(sy),
      sxMm2: sx,
      syMm2: sy,
      d4SigmaXmm: 2 * Math.sqrt(sx),
      d4SigmaYmm: 2 * Math.sqrt(sy),
    },
    signal: { sumCounts: 1e6, absSumCounts: 1e6, negativeFraction: 0, finiteFraction: 1 },
    noise: {
      sigmaBCounts: 4,
      scaleSource: "mad",
      available: true,
      mcRealizations: 64,
      decimationFactor: 1,
      centroidErrorCovMm2: [CENTROID_ERROR_MM2, CENTROID_ERROR_MM2, 0],
      covBiasMm2: [0, 0, 0],
      widthScatterPercentX: 100 * RELATIVE_S_SCATTER,
      widthScatterPercentY: 100 * RELATIVE_S_SCATTER,
      sVarianceMm4X: (RELATIVE_S_SCATTER * sx) ** 2,
      sVarianceMm4Y: (RELATIVE_S_SCATTER * sy) ** 2,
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
    truncation: { boundPercentX: -0.107, boundPercentY: -0.107 },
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
  return { ...observation, fingerprint: observationFingerprint(observation) };
}

function makeGroup(zMm: number, index: number): CausticGroupInput {
  const sx = sAt(zMm);
  const frames = FRAME_FACTORS.map((factor, frameIndex) =>
    makeFrame({
      frameId: `g${index}-f${frameIndex}`,
      zMm,
      covXxMm2: (sx * (1 + RELATIVE_S_SCATTER * factor)) / 4,
      covYyMm2: (sx * (1 + RELATIVE_S_SCATTER * factor)) / 4,
      covXyMm2: 0,
      centroidXmm: factor * CENTROID_WANDER_MM,
      centroidYmm: factor * CENTROID_WANDER_MM,
    }),
  );
  return {
    groupId: `g${String(index).padStart(2, "0")}`,
    zMm,
    frames,
    weighting: "signal",
  };
}

function buildCampaign(source: CausticCampaignInput["source"]): CausticCampaignInput {
  return {
    schemaVersion: "1",
    wavelengthUm: WAVELENGTH_UM,
    zRefMm: 0,
    source,
    fitWeighting: "ols",
    calibration: CALIBRATION,
    groups: REFERENCE_Z_MM.map((zMm, index) => makeGroup(zMm, index)),
  };
}

/**
 * The aggregation `fitCausticCampaign` runs internally: canonical group order
 * first, then the seed of that canonical position.
 */
function aggregateCampaignSource(campaign: CausticCampaignInput): CausticPlaneGroup[] {
  const seed = campaign.calibration.prng.seed >>> 0;
  return orderPlaneGroups(campaign.groups).map((group, index) =>
    aggregateCausticPlaneGroup(group, { seed: (seed ^ index) >>> 0, source: campaign.source }),
  );
}

/** The two-stage route over already aggregated groups. */
function fitAggregated(
  groups: readonly CausticPlaneGroup[],
  source: CausticCampaignInput["source"],
) {
  return fitAggregatedCampaign({
    groups,
    wavelengthUm: WAVELENGTH_UM,
    zRefMm: 0,
    source,
    fitWeighting: "ols",
    calibration: CALIBRATION,
  });
}

// ---------------------------------------------------------------------------
// 1. The core: an intrinsic label over delivered aggregates is refused by name
// ---------------------------------------------------------------------------

test("an intrinsic fit over delivered groups is refused by name instead of fitted", () => {
  const campaign = buildCampaign("delivered-sample");
  const groups = aggregateCampaignSource(campaign);
  for (const group of groups) {
    assert.equal(group.s.x.sSource, "delivered-sample", `group ${group.groupId} on x`);
    assert.equal(group.s.y.sSource, "delivered-sample", `group ${group.groupId} on y`);
  }

  // The reviewer's repro: delivered aggregates, an intrinsic label.
  const mislabelled = fitAggregated(groups, "intrinsic");
  assert.equal(mislabelled.source, "intrinsic");
  assert.equal(
    mislabelled.x.fitStatus,
    "blocked",
    `x reasons: ${mislabelled.x.reasons.join(", ")}`,
  );
  assert.equal(
    mislabelled.y.fitStatus,
    "blocked",
    `y reasons: ${mislabelled.y.reasons.join(", ")}`,
  );
  assert.ok(
    mislabelled.x.reasons.includes(SOURCE_PRODUCT_UNAVAILABLE),
    `x reasons: ${mislabelled.x.reasons.join(", ")}`,
  );
  assert.ok(
    mislabelled.y.reasons.includes(SOURCE_PRODUCT_UNAVAILABLE),
    `y reasons: ${mislabelled.y.reasons.join(", ")}`,
  );
  // The refusal is complete: no second moments, no derived width, no diagnostic
  // from the OTHER product, and no group quietly dropped to make the rest fit.
  assert.ok(Number.isNaN(mislabelled.x.a));
  assert.ok(Number.isNaN(mislabelled.x.b));
  assert.ok(Number.isNaN(mislabelled.x.w0Mm));
  assert.equal(mislabelled.xyDiagnostic, null);
  assert.equal(mislabelled.includedGroupIds.length, REFERENCE_Z_MM.length);
  assert.ok(
    mislabelled.warnings.some((entry) => entry.code === "CAUSTIC_SOURCE_PRODUCT_UNAVAILABLE"),
  );

  // The same groups under their OWN label fit, so the refusal above is the
  // label and not the fixture.
  const honest = fitAggregated(groups, "delivered-sample");
  assert.notEqual(honest.x.fitStatus, "blocked", `delivered control: ${honest.x.reasons.join(", ")}`);

  // The check is per INCLUDED GROUP: one intrinsically aggregated group among
  // eleven delivered ones is enough for the same named refusal.
  const seed = CALIBRATION.prng.seed >>> 0;
  const mixed = orderPlaneGroups(campaign.groups).map((group, index) =>
    aggregateCausticPlaneGroup(group, {
      seed: (seed ^ index) >>> 0,
      source: index === 4 ? "intrinsic" : "delivered-sample",
    }),
  );
  assert.equal(mixed[0].s.x.sSource, "delivered-sample");
  assert.equal(mixed[4].s.x.sSource, "intrinsic");
  const mixedFit = fitAggregated(mixed, "intrinsic");
  assert.equal(
    mixedFit.x.fitStatus,
    "blocked",
    `mixed x reasons: ${mixedFit.x.reasons.join(", ")}`,
  );
  assert.ok(
    mixedFit.x.reasons.includes(SOURCE_PRODUCT_UNAVAILABLE),
    `mixed x reasons: ${mixedFit.x.reasons.join(", ")}`,
  );
  assert.equal(mixedFit.xyDiagnostic, null);
});

// ---------------------------------------------------------------------------
// 2. The control: an honest intrinsic fit keeps today's numbers
// ---------------------------------------------------------------------------

test("an honest intrinsic request over intrinsic groups keeps today's numbers", () => {
  const campaign = buildCampaign("intrinsic");
  const groups = aggregateCampaignSource(campaign);
  for (const group of groups) {
    assert.equal(group.s.x.sSource, "intrinsic", `group ${group.groupId} on x`);
    assert.equal(group.s.y.sSource, "intrinsic", `group ${group.groupId} on y`);
  }

  const intrinsic = fitAggregated(groups, "intrinsic");
  assert.equal(intrinsic.x.fitStatus, "ready", `x reasons: ${intrinsic.x.reasons.join(", ")}`);
  assert.equal(intrinsic.y.fitStatus, "ready", `y reasons: ${intrinsic.y.reasons.join(", ")}`);
  assert.equal(
    intrinsic.x.reasons.includes(SOURCE_PRODUCT_UNAVAILABLE),
    false,
    `x reasons: ${intrinsic.x.reasons.join(", ")}`,
  );

  // The parameters stay a pure function of the intrinsic second moments: the
  // unweighted quadratic through the group values reproduces them bit for bit,
  // so the widened precondition added no arithmetic to an honest fit.
  const recomputed = fitQuadratic(
    groups.map((group) => group.zMm),
    groups.map((group) => group.s.x.valueMm2),
    null,
  );
  assert.equal(intrinsic.x.a, recomputed.a);
  assert.equal(intrinsic.x.b, recomputed.b);
  assert.equal(intrinsic.x.c, recomputed.c);
  // Today's value, pinned: the fit lands on the design waist radius of the
  // reference caustic, not on the delivered one (0.22169 mm).
  assert.ok(
    Math.abs(intrinsic.x.w0Mm - TRUTH.w0Mm) < INTRINSIC_W0_TOLERANCE_MM,
    `the intrinsic waist radius ${intrinsic.x.w0Mm} mm left the design value ${TRUTH.w0Mm} mm by more than ${INTRINSIC_W0_TOLERANCE_MM} mm`,
  );

  // The contract entry over the same raw campaign is the SAME campaign: the
  // canonical order and the seed recipe above are the ones the entry uses, so
  // the widths and the fingerprints have to agree.
  const direct = fitCausticCampaign(campaign);
  assert.equal(direct.x.w0Mm, intrinsic.x.w0Mm);
  assert.equal(direct.fingerprint, intrinsic.fingerprint);
});

// ---------------------------------------------------------------------------
// 3. The two products differ in a WIDTH, not only in a digest
// ---------------------------------------------------------------------------

test("the delivered and intrinsic products differ by a material width", () => {
  const intrinsicCampaign = buildCampaign("intrinsic");
  const deliveredCampaign = buildCampaign("delivered-sample");
  const intrinsic = fitCausticCampaign(intrinsicCampaign);
  const delivered = fitCausticCampaign(deliveredCampaign);

  assert.equal(delivered.x.fitStatus, "ready", `delivered: ${delivered.x.reasons.join(", ")}`);
  assert.equal(intrinsic.x.fitStatus, "ready", `intrinsic: ${intrinsic.x.reasons.join(", ")}`);
  const gapX = delivered.x.w0Mm - intrinsic.x.w0Mm;
  const gapY = delivered.y.w0Mm - intrinsic.y.w0Mm;
  assert.ok(gapX > MATERIAL_WIDTH_GAP_MM, `the delivered waist radius on x only moved by ${gapX} mm`);
  assert.ok(gapY > MATERIAL_WIDTH_GAP_MM, `the delivered waist radius on y only moved by ${gapY} mm`);

  // The gap has to come from the group second moments themselves: the very same
  // frames, aggregated twice, differ only in the requested product.
  const deliveredGroups = aggregateCampaignSource(deliveredCampaign);
  const intrinsicGroups = aggregateCampaignSource(intrinsicCampaign);
  assert.equal(deliveredGroups.length, intrinsicGroups.length);
  for (let index = 0; index < deliveredGroups.length; index += 1) {
    const deliveredGroup = deliveredGroups[index];
    const intrinsicGroup = intrinsicGroups[index];
    assert.equal(deliveredGroup.groupId, intrinsicGroup.groupId);
    assert.equal(deliveredGroup.s.x.sSource, "delivered-sample");
    assert.equal(intrinsicGroup.s.x.sSource, "intrinsic");
    const sGap = deliveredGroup.s.x.valueMm2 - intrinsicGroup.s.x.valueMm2;
    assert.ok(
      sGap > MATERIAL_S_GAP_MM2,
      `group ${deliveredGroup.groupId}: second-moment gap ${sGap} mm^2`,
    );
  }
});

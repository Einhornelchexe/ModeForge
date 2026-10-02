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
  DUPLICATE_GROUP_KEY,
  SOURCE_PRODUCT_UNAVAILABLE,
  fitAggregatedCampaign,
  fitCausticCampaign,
  orderPlaneGroups,
} from "../../packages/caustic/src/fit.ts";
import { aggregateCausticPlaneGroup } from "../../packages/caustic/src/group.ts";
import { fitQuadratic } from "../../packages/caustic/src/scaling.ts";

// ---------------------------------------------------------------------------
// HIGH 1 of the Sol review (2026-09-22): the campaign source is a PRECONDITION
// of a labelled fit, never a preference.
//
// `aggregateCausticPlaneGroup` reports an unavailable delivered product honestly
// (`sSource` stays `intrinsic`, the reason `delivered-unavailable` travels on
// the group), but the fit never read that field: a campaign that asked for
// `delivered-sample` and fell back to intrinsic moments in one or all groups
// still produced a `ready` fit whose `source` claimed `delivered-sample` - the
// label of the fit lied about its own provenance.
//
// The tests below pin the named refusal of such a fit, the product binding of
// the C_xy diagnostic, the genuine difference between the two products in a
// WIDTH (not in a hash) and the named refusal of two groups that share the
// canonical key (zMm, groupId).
// ---------------------------------------------------------------------------

const WAVELENGTH_UM = 1.064;
const LAMBDA_MM = umToMm(WAVELENGTH_UM);
/** Reference caustic of the fit tests (Plan v6 §11 O-5.1). */
const TRUTH = { w0Mm: 0.2, m2: 1.3, z0Mm: 50 };
const THETA_RAD = (TRUTH.m2 * LAMBDA_MM) / (Math.PI * TRUTH.w0Mm);
const A_MM = THETA_RAD * THETA_RAD;
const B_MM = -2 * A_MM * TRUTH.z0Mm;
const C_MM2 = TRUTH.w0Mm * TRUTH.w0Mm + A_MM * TRUTH.z0Mm * TRUTH.z0Mm;
const Z_R_MM = TRUTH.w0Mm / THETA_RAD;

function sAt(zMm: number): number {
  return A_MM * zMm * zMm + B_MM * zMm + C_MM2;
}

/** Twelve planes on the reference design: +-0.2/0.6/1.0/2.0/2.5/3.0 z_R around z0. */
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
 * Centroid wander of the frame pattern, in mm. Chosen so that the projected
 * jitter of a group is DETECTED (the delivered product is an estimate and not an
 * upper bound) and moves the waist by more than 0.01 mm - the material effect
 * the review asks for, expressed in a width and not in a hash.
 *
 * `CENTROID_ERROR_MM2` is deliberately zero, exactly as in the I-T6 fixture of
 * `tests/unit/recovery-selection.test.ts`. With a positive per-frame centroid
 * error covariance the PSD gate compares the negative eigenvalue left by the
 * almost rank-1 centroid pattern against the noise projection of the null and
 * refuses the product about a quarter of the time; the delivered-products path
 * itself is not what these tests are about.
 */
const CENTROID_WANDER_MM = 0.07;
const CENTROID_ERROR_MM2 = 0;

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

type GroupPlan = {
  /** `signal` opens the delivered products, `equal` closes them (§4.4). */
  weighting?: CausticGroupInput["weighting"];
  /** Centroid wander amplitude of the frame pattern in mm. */
  wanderMm?: number;
  /** Frames per group; 1 is the K = 1 path, which never delivers (§4.4). */
  frames?: number;
  /** Laboratory cross moment per frame, in mm^2. */
  covXyMm2?: number;
  /** Multiplies the caustic second moment of this group (duplicate-key probe). */
  sScale?: number;
  /** Overrides the group id (duplicate-key probe). */
  groupId?: string;
};

function makeGroup(zMm: number, index: number, plan: GroupPlan = {}): CausticGroupInput {
  const sx = (plan.sScale ?? 1) * sAt(zMm);
  const sy = sx;
  const wander = plan.wanderMm ?? CENTROID_WANDER_MM;
  const factors = FRAME_FACTORS.slice(0, plan.frames ?? FRAME_FACTORS.length);
  const frames = factors.map((factor, frameIndex) =>
    makeFrame({
      frameId: `g${index}-f${frameIndex}`,
      zMm,
      covXxMm2: (sx * (1 + RELATIVE_S_SCATTER * factor)) / 4,
      covYyMm2: (sy * (1 + RELATIVE_S_SCATTER * factor)) / 4,
      covXyMm2: plan.covXyMm2 ?? 0,
      centroidXmm: factor * wander,
      centroidYmm: factor * wander,
    }),
  );
  return {
    groupId: plan.groupId ?? `g${String(index).padStart(2, "0")}`,
    zMm,
    frames,
    weighting: plan.weighting ?? "signal",
  };
}

function buildCampaign(
  source: CausticCampaignInput["source"],
  options: { zValues?: readonly number[]; plan?: (index: number) => GroupPlan } = {},
): CausticCampaignInput {
  const zValues = options.zValues ?? REFERENCE_Z_MM;
  return {
    schemaVersion: "1",
    wavelengthUm: WAVELENGTH_UM,
    zRefMm: 0,
    source,
    fitWeighting: "ols",
    calibration: CALIBRATION,
    groups: zValues.map((zMm, index) => makeGroup(zMm, index, options.plan?.(index) ?? {})),
  };
}

/**
 * The aggregation `fitCausticCampaign` runs internally, exposed so the tests can
 * look at the group bodies the fit consumed: canonical order first, then the
 * seed of that canonical position, exactly as the package entry does it.
 */
function aggregateCampaignSource(campaign: CausticCampaignInput): CausticPlaneGroup[] {
  const seed = campaign.calibration.prng.seed >>> 0;
  return orderPlaneGroups(campaign.groups).map((group, index) =>
    aggregateCausticPlaneGroup(group, { seed: (seed ^ index) >>> 0, source: campaign.source }),
  );
}

/** Frame values of the s block the fit consumes, per group, in canonical order. */
function sValuesOf(groups: readonly CausticPlaneGroup[]): number[] {
  return groups.map((group) => group.s.x.valueMm2);
}

// ---------------------------------------------------------------------------
// 1. The core: a requested product that is missing somewhere is refused by name
// ---------------------------------------------------------------------------

test("HIGH 1: a delivered request without a delivered estimate in every group is blocked by name", () => {
  // Case A - one of twelve groups carries no energy weights, so it has no
  // delivered product at all and honestly reports the fallback.
  const weightFallback = buildCampaign("delivered-sample", {
    plan: (index) => (index === 5 ? { weighting: "equal" } : {}),
  });
  const fallbackFit = fitCausticCampaign(weightFallback);
  assert.equal(fallbackFit.source, "delivered-sample");
  assert.equal(
    fallbackFit.x.fitStatus,
    "blocked",
    `x reasons: ${fallbackFit.x.reasons.join(", ")}`,
  );
  assert.equal(
    fallbackFit.y.fitStatus,
    "blocked",
    `y reasons: ${fallbackFit.y.reasons.join(", ")}`,
  );
  assert.ok(
    fallbackFit.x.reasons.includes(SOURCE_PRODUCT_UNAVAILABLE),
    `x reasons: ${fallbackFit.x.reasons.join(", ")}`,
  );
  assert.ok(
    fallbackFit.y.reasons.includes(SOURCE_PRODUCT_UNAVAILABLE),
    `y reasons: ${fallbackFit.y.reasons.join(", ")}`,
  );
  // The refusal is complete: no second moments, no derived width, no diagnostic
  // from another product, and no group silently dropped to make the rest fit.
  assert.ok(Number.isNaN(fallbackFit.x.w0Mm));
  assert.ok(Number.isNaN(fallbackFit.x.m2));
  assert.equal(fallbackFit.xyDiagnostic, null);
  assert.equal(fallbackFit.includedGroupIds.length, 12);
  assert.ok(
    fallbackFit.warnings.some((entry) => entry.code === "CAUSTIC_SOURCE_PRODUCT_UNAVAILABLE"),
  );

  // The group layer already knew, and the fit now agrees with it instead of
  // overwriting the label.
  const groups = aggregateCampaignSource(weightFallback);
  const fellBack = groups.filter((group) => group.s.x.sSource === "intrinsic");
  assert.equal(fellBack.length, 1);
  assert.equal(fellBack[0].groupId, "g05");
  assert.ok(fellBack[0].planeReasons.includes("delivered-unavailable"));

  // Case B - a single-frame group never delivers anything at all (§4.4).
  const singleFrame = buildCampaign("delivered-sample", {
    plan: (index) => (index === 7 ? { frames: 1 } : {}),
  });
  const singleFrameFit = fitCausticCampaign(singleFrame);
  assert.equal(singleFrameFit.x.fitStatus, "blocked");
  assert.ok(singleFrameFit.x.reasons.includes(SOURCE_PRODUCT_UNAVAILABLE));
  assert.ok(Number.isNaN(singleFrameFit.x.w0Mm));

  // The same campaign WITHOUT the fallback is accepted, so the reason above is
  // the missing product and not the fixture.
  const control = fitCausticCampaign(buildCampaign("delivered-sample"));
  assert.notEqual(control.x.fitStatus, "blocked", `x reasons: ${control.x.reasons.join(", ")}`);
  assert.equal(control.x.reasons.includes(SOURCE_PRODUCT_UNAVAILABLE), false);
});

// ---------------------------------------------------------------------------
// 2. The counter-test: a complete product keeps today's numbers
// ---------------------------------------------------------------------------

test("HIGH 1: a campaign whose groups all carry the product keeps its numbers", () => {
  const campaign = buildCampaign("delivered-sample");
  const fit = fitCausticCampaign(campaign);
  assert.equal(fit.x.fitStatus, "ready", `x reasons: ${fit.x.reasons.join(", ")}`);
  assert.equal(fit.y.fitStatus, "ready", `y reasons: ${fit.y.reasons.join(", ")}`);
  assert.equal(fit.source, "delivered-sample");
  assert.equal(fit.x.reasons.includes(SOURCE_PRODUCT_UNAVAILABLE), false);

  const groups = aggregateCampaignSource(campaign);
  for (const group of groups) {
    assert.equal(group.s.x.sSource, "delivered-sample", `group ${group.groupId} on x`);
    assert.equal(group.s.y.sSource, "delivered-sample", `group ${group.groupId} on y`);
  }

  // The axis parameters are a pure function of the DELIVERED second moments:
  // recomputing the unweighted quadratic from the group values alone has to
  // reproduce them bit for bit. The precondition therefore added no arithmetic
  // to a fit that honours its label.
  const recomputed = fitQuadratic(
    groups.map((group) => group.zMm),
    sValuesOf(groups),
    null,
  );
  assert.equal(fit.x.a, recomputed.a);
  assert.equal(fit.x.b, recomputed.b);
  assert.equal(fit.x.c, recomputed.c);
  assert.equal(
    fit.x.w0Mm,
    Math.sqrt(recomputed.c - (recomputed.b * recomputed.b) / (4 * recomputed.a)),
  );

  // The delivered second moment of a group is the intrinsic one plus the
  // projected jitter 2.2867e-3 mm^2 on both axes, i.e. 4 * 2.2867e-3 mm^2 on s,
  // so the waist sits at sqrt(0.04 + 0.0091467) mm = 0.22169 mm on this fixture.
  assert.ok(
    Math.abs(fit.x.w0Mm - 0.22169) < 1e-3,
    `delivered waist ${fit.x.w0Mm} mm does not reproduce the fixture value 0.22169 mm`,
  );

  // The contract entry and the two-stage route aggregate and fit the same
  // campaign, fingerprint included.
  const twoStage = fitAggregatedCampaign({
    groups,
    wavelengthUm: campaign.wavelengthUm,
    zRefMm: campaign.zRefMm,
    source: campaign.source,
    fitWeighting: campaign.fitWeighting,
    calibration: campaign.calibration,
  });
  assert.equal(fit.fingerprint, twoStage.fingerprint);
});

// ---------------------------------------------------------------------------
// 3. The two products differ in a WIDTH, not only in a digest
// ---------------------------------------------------------------------------

test("HIGH 1: intrinsic and delivered moments differ by more than 0.01 mm in the waist", () => {
  const deliveredCampaign = buildCampaign("delivered-sample");
  const intrinsicCampaign = buildCampaign("intrinsic");
  const delivered = fitCausticCampaign(deliveredCampaign);
  const intrinsic = fitCausticCampaign(intrinsicCampaign);

  assert.equal(delivered.x.fitStatus, "ready", `delivered: ${delivered.x.reasons.join(", ")}`);
  assert.equal(intrinsic.x.fitStatus, "ready", `intrinsic: ${intrinsic.x.reasons.join(", ")}`);
  const gapX = delivered.x.w0Mm - intrinsic.x.w0Mm;
  const gapY = delivered.y.w0Mm - intrinsic.y.w0Mm;
  assert.ok(gapX > 0.01, `the delivered waist on x only moved by ${gapX} mm`);
  assert.ok(gapY > 0.01, `the delivered waist on y only moved by ${gapY} mm`);

  // The width gap has to come from the group second moments themselves: the very
  // same frames are aggregated twice, only the requested product differs.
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
    assert.ok(sGap > 4e-3, `group ${deliveredGroup.groupId}: second-moment gap ${sGap} mm^2`);
  }
});

// ---------------------------------------------------------------------------
// 4. The C_xy diagnostic belongs to the same product as the two axes (§5.5)
// ---------------------------------------------------------------------------

test("§5.5: the C_xy diagnostic is taken from the requested product, not from intrinsic", () => {
  // The cross moment grows linearly away from the waist, so the diagnostic is
  // not a constant that any product reproduces by accident.
  const plan = (index: number): GroupPlan => ({
    covXyMm2: 1e-4 * (REFERENCE_Z_MM[index] - TRUTH.z0Mm),
  });
  const deliveredCampaign = buildCampaign("delivered-sample", { plan });
  const intrinsicCampaign = buildCampaign("intrinsic", { plan });
  const delivered = fitCausticCampaign(deliveredCampaign);
  const intrinsic = fitCausticCampaign(intrinsicCampaign);

  assert.notEqual(delivered.x.fitStatus, "blocked", `delivered: ${delivered.x.reasons.join(", ")}`);
  assert.notEqual(intrinsic.x.fitStatus, "blocked");
  const deliveredDiagnostic = delivered.xyDiagnostic;
  const intrinsicDiagnostic = intrinsic.xyDiagnostic;
  assert.notEqual(deliveredDiagnostic, null);
  assert.notEqual(intrinsicDiagnostic, null);
  if (deliveredDiagnostic === null || intrinsicDiagnostic === null) return;

  // The delivered diagnostic has to be the quadratic through the DELIVERED
  // cross moments; the intrinsic cross moments are a different series.
  const groups = aggregateCampaignSource(deliveredCampaign);
  const cross: number[] = [];
  for (const group of groups) {
    const product = group.delivered.sample;
    assert.equal(product?.kind, "estimate", `group ${group.groupId}`);
    if (product === null || product.kind !== "estimate") return;
    cross.push(product.covMm2[2]);
  }
  const recomputed = fitQuadratic(
    groups.map((group) => group.zMm),
    cross,
    null,
  );
  assert.equal(deliveredDiagnostic.a, recomputed.a);
  assert.equal(deliveredDiagnostic.b, recomputed.b);
  assert.equal(deliveredDiagnostic.c, recomputed.c);
  assert.ok(
    Math.abs(deliveredDiagnostic.c - intrinsicDiagnostic.c) > 1e-4,
    `delivered ${deliveredDiagnostic.c} against intrinsic ${intrinsicDiagnostic.c}`,
  );
});

// ---------------------------------------------------------------------------
// 5. Two groups on the same canonical key are refused by name
// ---------------------------------------------------------------------------

test("HIGH 1: two groups on the same canonical key (zMm, groupId) are blocked by name", () => {
  const base = buildCampaign("intrinsic");
  const original = base.groups[3];
  // Same zMm, same groupId, different second moments: `orderPlaneGroups` cannot
  // separate the two, so their canonical positions - and with them the seeds of
  // the aggregation - follow the input order and the SAME campaign fits twice.
  const clone = makeGroup(original.zMm, 3, { groupId: original.groupId, sScale: 1.05 });
  const ordered = (first: readonly CausticGroupInput[], second: readonly CausticGroupInput[]) => ({
    ...base,
    groups: [...base.groups.slice(0, 3), ...first, ...second, ...base.groups.slice(4)],
  });
  const forward = fitCausticCampaign(ordered([original], [clone]));
  const backward = fitCausticCampaign(ordered([clone], [original]));

  for (const [label, fit] of [
    ["forward", forward],
    ["backward", backward],
  ] as const) {
    assert.equal(fit.x.fitStatus, "blocked", `${label} x: ${fit.x.reasons.join(", ")}`);
    assert.equal(fit.y.fitStatus, "blocked", `${label} y: ${fit.y.reasons.join(", ")}`);
    assert.ok(
      fit.x.reasons.includes(DUPLICATE_GROUP_KEY),
      `${label} x reasons: ${fit.x.reasons.join(", ")}`,
    );
    assert.ok(
      fit.y.reasons.includes(DUPLICATE_GROUP_KEY),
      `${label} y reasons: ${fit.y.reasons.join(", ")}`,
    );
    assert.ok(Number.isNaN(fit.x.a));
    assert.ok(fit.warnings.some((entry) => entry.code === "CAUSTIC_DUPLICATE_GROUP_KEY"));
  }

  // The refusal is the same answer in both input orders: the fit does not
  // pretend that one of the two orders was the canonical one.
  assert.deepEqual(forward.x.reasons, backward.x.reasons);
  assert.deepEqual(forward.y.reasons, backward.y.reasons);
  assert.equal(forward.includedGroupIds.length, 13);

  // Control: with distinct group ids the same campaign is not blocked at all.
  const control = fitCausticCampaign(base);
  assert.notEqual(control.x.fitStatus, "blocked", `control x: ${control.x.reasons.join(", ")}`);
  assert.equal(control.x.reasons.includes(DUPLICATE_GROUP_KEY), false);
});

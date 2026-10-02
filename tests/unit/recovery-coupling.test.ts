import assert from "node:assert/strict";
import test from "node:test";
import type {
  CampaignCalibration,
  CausticCampaignFit,
  CausticFrameObservation,
  CausticGroupInput,
  CausticPlaneGroup,
} from "../../packages/caustic/src/contracts.ts";
import { observationFingerprint } from "../../packages/caustic/src/fingerprint.ts";
import { aggregateCausticPlaneGroup } from "../../packages/caustic/src/group.ts";
import { fitAggregatedCampaign } from "../../packages/caustic/src/fit.ts";
import {
  assessRecoveryAxisModel,
  computeEvidenceDigest,
} from "../../packages/caustic/src/recovery-coupling.ts";
import {
  RECOVERY_EVIDENCE_SCHEMA_VERSION,
  RECOVERY_REASON_COUPLED_SOURCE_UNSUPPORTED,
  RECOVERY_REASON_COUPLING_EVIDENCE_UNAVAILABLE,
  RECOVERY_REASON_COUPLING_VARIANCE_UNAVAILABLE,
  type SourceRecoveryModelEvidence,
} from "../../packages/caustic/src/recovery-contracts.ts";
import { recoveryEvidenceSample } from "./recovery-evidence-fixture.ts";

// Lane H, H-03 (Plan/MESSSTRECKE_RUECKRECHNUNG_PLAN v2.md, "Stufe 2"):
// the release barrier in front of an axis-wise back calculation. The gate
// decides whether an uncoupled per-axis source model may be claimed for this
// beam at all. It re-evaluates the cross moment C_xy(z) from the archived
// repeats of the SELECTED source product; the diagnostic quadratic the
// campaign fit carries along is never the verdict, it only has to agree with
// the archive before the evidence counts as evidence about THIS fit.

const referenceCalibration: CampaignCalibration = {
  pitchX: { kind: "fixed" },
  pitchY: { kind: "fixed" },
  wavelength: { kind: "fixed" },
  zOrigin: { kind: "fixed" },
  zScale: { kind: "fixed" },
  prng: { name: "mulberry32-v1", seed: 0x4321 },
};

const WAVELENGTH_UM = 1.064;

// ---------------------------------------------------------------------------
// Helpers: synthetic observations and campaigns
// ---------------------------------------------------------------------------

function makeFrame(spec: {
  frameId: string;
  zMm: number;
  covXxMm2: number;
  covYyMm2: number;
  covXyMm2: number;
  centroidXmm?: number;
  centroidYmm?: number;
  noiseAvailable?: boolean;
  covBiasMm2?: [number, number, number];
  exposureScale?: number;
  gainScale?: number;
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
      // Energy weights - and with them any delivered product - exist only for a
      // frame that declares both scales (packages/caustic/src/group.ts).
      exposureScale: spec.exposureScale,
      gainScale: spec.gainScale,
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
      centroidXmm: spec.centroidXmm ?? 0,
      centroidYmm: spec.centroidYmm ?? 0,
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
      available: spec.noiseAvailable ?? true,
      mcRealizations: 64,
      decimationFactor: 1,
      centroidErrorCovMm2: [0, 0, 0],
      covBiasMm2: spec.covBiasMm2 ?? [0, 0, 0],
      widthScatterPercentX: 0.6,
      widthScatterPercentY: 0.6,
      sVarianceMm4X: (0.012 * sx) ** 2,
      sVarianceMm4Y: (0.012 * sy) ** 2,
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
  observation.fingerprint = observationFingerprint(observation);
  return observation;
}

function evidenceOf(
  source: SourceRecoveryModelEvidence["source"],
  groups: CausticGroupInput[],
  nominalGroups: CausticPlaneGroup[],
): SourceRecoveryModelEvidence {
  // The bodies of this file are about the campaigns THIS file builds: their
  // nominal groups were aggregated free of any calibration and their fits were
  // taken under `referenceCalibration` above, so the evidence about them has to
  // state exactly that calibration. Without it the gate cannot restate the
  // campaign identity of any fit and refuses the body by name
  // (`calibration-missing`), which would make every verdict below a statement
  // about a missing field instead of a statement about the beam.
  const evidence: SourceRecoveryModelEvidence = {
    schemaVersion: RECOVERY_EVIDENCE_SCHEMA_VERSION,
    source,
    groups,
    nominalGroups,
    aggregationOptions: { source, calibration: referenceCalibration },
    evidenceDigest: "",
  };
  evidence.evidenceDigest = computeEvidenceDigest(evidence);
  return evidence;
}

function fitOf(
  nominalGroups: CausticPlaneGroup[],
  source: SourceRecoveryModelEvidence["source"] = "intrinsic",
): CausticCampaignFit {
  return fitAggregatedCampaign({
    groups: nominalGroups,
    wavelengthUm: WAVELENGTH_UM,
    zRefMm: 0,
    source,
    fitWeighting: "ols",
    calibration: referenceCalibration,
  });
}

// ---------------------------------------------------------------------------
// H-T1: a physically fitted campaign, blocked by the cross moment alone
// ---------------------------------------------------------------------------

// Rayleigh length 1000 mm and a 2 mm waist radius: the axis fit reports a beam
// quality factor of about 11.8 on both axes, well clear of the unphysical
// boundary, so a blocked fit can never pretend to be the coupling block.
const RAYLEIGH_MM = 1000;
// Ten planes: four within one Rayleigh length, four beyond two, five on either
// side of the waist - the design the fit needs before it reports `ready`.
const T1_PLANES_MM = [-2400, -2000, -1600, -800, -400, 400, 800, 1600, 2000, 2400];
// Deterministic, zero-sum repeat scatter (no random stream anywhere in this
// lane). Its only job is to give every plane group a positive repeat variance;
// without one the fit cannot evaluate its lack-of-fit gate at all.
const T1_REPEAT_SCATTER = [-0.012, 0.012, -0.008, 0.008, -0.004, 0.004];
// Stage I-69: the coupling gate standardises by the resampling spread of each
// coefficient; a campaign whose cross moments carry no repeat scatter at all
// has no noise scale and reads undetermined. A small zero-sum scatter gives the
// control its noise scale without moving its mean.
const T1_XY_SCATTER = [-0.003, 0.003, -0.002, 0.002, -0.001, 0.001];

/**
 * A free-space caustic whose second-moment matrix is
 * `(1 + (z/zR)^2) * [[1, rho], [rho, 1]]` in mm^2: both axes widen identically,
 * so every axis-only view of this beam is blind to `rho`.
 */
function couplingCampaign(rho: number, tag: string, xyScatter: readonly number[] | null = T1_XY_SCATTER): {
  groups: CausticGroupInput[];
  nominalGroups: CausticPlaneGroup[];
} {
  const groups: CausticGroupInput[] = T1_PLANES_MM.map((zMm, planeIndex) => {
    const expansion = 1 + (zMm / RAYLEIGH_MM) ** 2;
    const frames = T1_REPEAT_SCATTER.map((scatter, repeatIndex) => {
      const scaled = expansion * (1 + scatter);
      return makeFrame({
        frameId: `${tag}-${planeIndex}-${repeatIndex}`,
        zMm,
        covXxMm2: scaled,
        covYyMm2: scaled,
        covXyMm2: rho * scaled + (xyScatter?.[repeatIndex] ?? 0),
      });
    });
    return { groupId: `${tag}-${planeIndex}`, zMm, frames, weighting: "equal" };
  });
  const nominalGroups = groups.map((group) =>
    aggregateCausticPlaneGroup(group, { source: "intrinsic" }),
  );
  return { groups, nominalGroups };
}

test("H-T1: a rotated caustic C(z) = (1 + (z/zR)^2) * [[1, 0.9], [0.9, 1]] is refused although every fit gate passes", () => {
  const coupled = couplingCampaign(0.9, "coupled");
  const fitCoupled = fitOf(coupled.nominalGroups);

  // The fit itself is healthy: no other fit or physics failure can mask the
  // block the coupling gate is asked to produce.
  assert.equal(fitCoupled.x.fitStatus, "ready");
  assert.equal(fitCoupled.y.fitStatus, "ready");
  assert.deepEqual(fitCoupled.x.reasons, []);
  assert.deepEqual(fitCoupled.y.reasons, []);
  assert.equal(fitCoupled.campaignPlaneStatus, "usable");
  assert.ok(fitCoupled.x.m2 > 1, "beam quality factor on x must exceed 1");
  assert.ok(fitCoupled.y.m2 > 1, "beam quality factor on y must exceed 1");
  assert.ok(Math.abs(fitCoupled.x.w0Mm - 2) < 1e-6, "waist radius on x must be 2 mm");
  assert.ok(Math.abs(fitCoupled.y.w0Mm - 2) < 1e-6, "waist radius on y must be 2 mm");
  assert.ok(Math.abs(fitCoupled.x.zRMm - RAYLEIGH_MM) < 1e-6);

  const evidenceCoupled = evidenceOf("intrinsic", coupled.groups, coupled.nominalGroups);
  const resultCoupled = assessRecoveryAxisModel({
    fit: fitCoupled,
    evidence: evidenceCoupled,
    axesDeclared: "lab-decoupled",
  });

  // An explicit declaration of the uncoupled model cannot overrule the evidence.
  assert.equal(resultCoupled.status, "coupled");
  assert.ok(resultCoupled.reasons.includes(RECOVERY_REASON_COUPLED_SOURCE_UNSUPPORTED));
  assert.ok(resultCoupled.reasons.includes("significant-cross-moments"));
  assert.equal(resultCoupled.evidenceDigest, evidenceCoupled.evidenceDigest);

  // Control: the same design without a cross moment must pass, otherwise the
  // block above would only prove that the gate refuses everything.
  const clean = couplingCampaign(0, "clean");
  const fitClean = fitOf(clean.nominalGroups);
  assert.equal(fitClean.x.fitStatus, "ready");
  assert.equal(fitClean.y.fitStatus, "ready");

  const resultClean = assessRecoveryAxisModel({
    fit: fitClean,
    evidence: evidenceOf("intrinsic", clean.groups, clean.nominalGroups),
    axesDeclared: "lab-decoupled",
  });
  assert.equal(resultClean.status, "compatible-assumption");
  assert.deepEqual(resultClean.reasons, []);

  // Both campaigns carry identical diagonal moments: an axis-only reading
  // cannot tell them apart at any plane.
  for (let index = 0; index < T1_PLANES_MM.length; index += 1) {
    assert.ok(
      Math.abs(coupled.nominalGroups[index].s.x.valueMm2 - clean.nominalGroups[index].s.x.valueMm2) < 1e-12,
    );
    assert.ok(
      Math.abs(coupled.nominalGroups[index].s.y.valueMm2 - clean.nominalGroups[index].s.y.valueMm2) < 1e-12,
    );
  }
});

test("H-T1: the gate is a pure function of its input - no mutation, and repeated calls agree", () => {
  const coupled = couplingCampaign(0.9, "pure");
  const fit = fitOf(coupled.nominalGroups);
  const evidence = evidenceOf("intrinsic", coupled.groups, coupled.nominalGroups);

  const fitBefore = JSON.stringify(fit);
  const evidenceBefore = JSON.stringify(evidence);

  const first = assessRecoveryAxisModel({ fit, evidence, axesDeclared: "lab-decoupled" });
  const second = assessRecoveryAxisModel({ fit, evidence, axesDeclared: "lab-decoupled" });

  assert.deepEqual(first, second);
  assert.equal(JSON.stringify(fit), fitBefore, "the campaign fit must not be touched");
  assert.equal(JSON.stringify(evidence), evidenceBefore, "the archived evidence must not be touched");
});

// ---------------------------------------------------------------------------
// H-T2: the selected source product decides, not the intrinsic diagnostic
// ---------------------------------------------------------------------------

// Six repeats whose centroid wanders along the diagonal. Frames are round with a
// small zero-sum cross-moment scatter; the wander alone couples the delivered
// product. The pattern sums to zero and its mean square yields 0.9 mm^2.
const T2_WANDER = [-3, -2, -1, 1, 2, 3];
// Stage I-69: repeat scatter gives the coupling gate a noise scale while
// preserving the intrinsic mean.
const T2_XY_SCATTER = [-0.003, 0.003, -0.002, 0.002, -0.001, 0.001];
const T2_WANDER_MEAN_SQUARE =
  T2_WANDER.reduce((sum, value) => sum + value * value, 0) / T2_WANDER.length;
/** The cross moment the wander hands the delivered product, at every plane. */
const T2_DELIVERED_CROSS_MOMENT_MM2 = 0.9;
const T2_WANDER_SCALE_MM = Math.sqrt(T2_DELIVERED_CROSS_MOMENT_MM2 / T2_WANDER_MEAN_SQUARE);
// Stage I-69 (Sol 6.1): the gate requires at least six plane groups.
const T2_PLANES_MM = [-500, -300, -100, 100, 300, 500];

/**
 * Agreement a cross moment of this campaign has to reach, in mm^2.
 *
 * Every cross moment here is a mean over six centroid products of order 1 mm^2
 * followed by a least-squares quadratic over five planes - a few dozen double
 * precision operations, so at most some 1e-15 mm^2 of rounding. The budget
 * leaves three decades above that and still sits nearly twelve decades below
 * the 0.9 mm^2 the claim is about, so nothing it accepts can be rounding noise
 * and nothing it rejects can be a physical effect.
 */
const T2_CROSS_MOMENT_TOLERANCE_MM2 = 1e-12;

/** C_xy(z) of a diagnostic quadratic, in mm^2. */
function crossMomentAt(curve: { a: number; b: number; c: number }, zMm: number): number {
  return (curve.a * zMm + curve.b) * zMm + curve.c;
}

function wanderingCampaign(): CausticGroupInput[] {
  return T2_PLANES_MM.map((zMm, planeIndex) => ({
    groupId: `wander-${planeIndex}`,
    zMm,
    frames: T2_WANDER.map((step, repeatIndex) =>
      makeFrame({
        frameId: `wander-${planeIndex}-${repeatIndex}`,
        zMm,
        covXxMm2: 0.1,
        covYyMm2: 0.1,
        covXyMm2: T2_XY_SCATTER[repeatIndex],
        centroidXmm: T2_WANDER_SCALE_MM * step,
        centroidYmm: T2_WANDER_SCALE_MM * step,
        exposureScale: 1,
        gainScale: 1,
      }),
    ),
    // A delivered product exists only under energy weighting.
    weighting: "signal",
  }));
}

test("I-69: a campaign without any repeat scatter in its cross moments has no noise scale and reads undetermined", () => {
  const clean = couplingCampaign(0, "no-xy-scatter", null);
  const fit = fitOf(clean.nominalGroups);
  const evidence = evidenceOf("intrinsic", clean.groups, clean.nominalGroups);
  const result = assessRecoveryAxisModel({ fit, evidence, axesDeclared: "lab-decoupled" });
  assert.equal(result.status, "undetermined");
  assert.ok(result.reasons.includes(RECOVERY_REASON_COUPLING_VARIANCE_UNAVAILABLE));
  assert.ok(result.reasons.includes(RECOVERY_REASON_COUPLING_EVIDENCE_UNAVAILABLE));
  assert.equal(result.evidenceDigest, evidence.evidenceDigest);
});

test("I-69: a weak but real cross moment is coupled, its sign flipped too", () => {
  for (const rho of [0.02, -0.02]) {
    const campaign = couplingCampaign(rho, `weak-${rho}`);
    const fit = fitOf(campaign.nominalGroups);
    const evidence = evidenceOf("intrinsic", campaign.groups, campaign.nominalGroups);
    const result = assessRecoveryAxisModel({ fit, evidence, axesDeclared: "lab-decoupled" });
    assert.equal(result.status, "coupled", `rho=${rho}: ${result.status}`);
  }
});

test("H-T2: the same repeats are compatible under the intrinsic product; the delivered product is not calibrated and stays undetermined", () => {
  const groups = wanderingCampaign();
  const nominalIntrinsic = groups.map((group) =>
    aggregateCausticPlaneGroup(group, { source: "intrinsic" }),
  );
  const nominalDelivered = groups.map((group) =>
    aggregateCausticPlaneGroup(group, { source: "delivered-sample" }),
  );

  // The two products of one and the same plane group.
  const intrinsic = nominalIntrinsic[0].intrinsic.covMm2;
  const delivered = nominalDelivered[0].delivered.sample;
  assert.ok(delivered, "the delivered sample product must exist");
  assert.equal(delivered.kind, "estimate", "an upper bound is not an estimate and must not feed the gate");
  assert.ok(Math.abs(intrinsic[2]) < 1e-15, "the intrinsic cross moment is zero");
  assert.ok(
    Math.abs(delivered.covMm2[2] - T2_DELIVERED_CROSS_MOMENT_MM2) <= T2_CROSS_MOMENT_TOLERANCE_MM2,
    `the delivered cross moment is ${T2_DELIVERED_CROSS_MOMENT_MM2} mm^2, got ${delivered.covMm2[2]} mm^2`,
  );
  // Equal diagonals inside each product: an axis-only view of either product
  // sees a round beam and cannot distinguish them.
  assert.ok(Math.abs(intrinsic[0] - intrinsic[1]) < 1e-15);
  assert.ok(Math.abs(delivered.covMm2[0] - delivered.covMm2[1]) < 1e-15);
  assert.equal(nominalDelivered[0].s.x.sSource, "delivered-sample");
  assert.equal(nominalDelivered[0].s.y.sSource, "delivered-sample");

  // Each branch is judged against the fit of ITS OWN product. One fit cannot
  // serve both: the gate holds the evidence against the fit it is asked to
  // clear, so intrinsic evidence laid before a delivered fit is evidence about
  // a different quantity and is refused before a single draw is taken.
  const fitIntrinsic = fitOf(nominalIntrinsic, "intrinsic");
  const fitDelivered = fitOf(nominalDelivered, "delivered-sample");

  // The diagnostic quadratic the campaign fit carries is read from the SAME
  // product as the axes (§5.5), so it states what that product really carries:
  // a vanishing cross moment under the intrinsic product and 0.9 mm^2 under
  // the delivered one. That is exactly what makes the gate untrickable. Back
  // when the curve was always intrinsic, a delivered campaign could hold up a
  // clean diagnostic for a rotated product and a gate reading it would have
  // waved the coupled case through; now the curve moves with the product, so
  // the block below cannot be argued away with the fit's own diagnostic.
  const intrinsicCurve = fitIntrinsic.xyDiagnostic;
  const deliveredCurve = fitDelivered.xyDiagnostic;
  assert.ok(intrinsicCurve, "the intrinsic fit has to carry its diagnostic quadratic");
  assert.ok(deliveredCurve, "the delivered fit has to carry its diagnostic quadratic");
  for (const zMm of T2_PLANES_MM) {
    const intrinsicCxy = crossMomentAt(intrinsicCurve, zMm);
    const deliveredCxy = crossMomentAt(deliveredCurve, zMm);
    assert.ok(
      Math.abs(intrinsicCxy) <= T2_CROSS_MOMENT_TOLERANCE_MM2,
      `the intrinsic diagnostic must vanish at z = ${zMm} mm, got ${intrinsicCxy} mm^2`,
    );
    assert.ok(
      Math.abs(deliveredCxy - T2_DELIVERED_CROSS_MOMENT_MM2) <= T2_CROSS_MOMENT_TOLERANCE_MM2,
      `the delivered diagnostic must report ${T2_DELIVERED_CROSS_MOMENT_MM2} mm^2 at z = ${zMm} mm, got ${deliveredCxy} mm^2`,
    );
  }

  const resultIntrinsic = assessRecoveryAxisModel({
    fit: fitIntrinsic,
    evidence: evidenceOf("intrinsic", groups, nominalIntrinsic),
    axesDeclared: "lab-decoupled",
  });
  assert.equal(resultIntrinsic.status, "compatible-assumption");
  assert.deepEqual(resultIntrinsic.reasons, []);

  const resultDelivered = assessRecoveryAxisModel({
    fit: fitDelivered,
    evidence: evidenceOf("delivered-sample", groups, nominalDelivered),
    axesDeclared: "lab-decoupled",
  });
  // Stage I-69 (Sol 6.1): the delivered product is not calibrated for the gate yet.
  assert.equal(resultDelivered.status, "undetermined");
  assert.deepEqual(resultDelivered.reasons, [RECOVERY_REASON_COUPLING_EVIDENCE_UNAVAILABLE]);
});

test("H-T2: a delivered request the groups cannot back stays undetermined", () => {
  const groups = wanderingCampaign();
  // Aggregated under the intrinsic product, so the groups carry `sSource`
  // `intrinsic` - the requested delivered product was never the one that fed
  // the second moments.
  const nominalIntrinsic = groups.map((group) =>
    aggregateCausticPlaneGroup(group, { source: "intrinsic" }),
  );

  const result = assessRecoveryAxisModel({
    fit: fitOf(nominalIntrinsic),
    evidence: evidenceOf("delivered-sample", groups, nominalIntrinsic),
    axesDeclared: "lab-decoupled",
  });
  assert.equal(result.status, "undetermined");
  assert.ok(result.reasons.includes("unresolved-source-product"));
  assert.ok(result.reasons.includes(RECOVERY_REASON_COUPLING_EVIDENCE_UNAVAILABLE));
});

// ---------------------------------------------------------------------------
// H-T3: canonical order, repeat threshold, declared model, noisy repeats
// ---------------------------------------------------------------------------

const T3_PLANES_MM = [-200, 0, 200];
// Stage I-69 (Sol 6.1): the gate requires at least six plane groups.
const T3_NOISY_PLANES_MM = [-500, -300, -100, 100, 300, 500];

function quietCampaign(
  crossPerRepeat: readonly number[],
  tag: string,
  planesMm: readonly number[] = T3_PLANES_MM,
): CausticGroupInput[] {
  return planesMm.map((zMm, planeIndex) => ({
    groupId: `${tag}-${planeIndex}`,
    zMm,
    frames: crossPerRepeat.map((covXyMm2, repeatIndex) =>
      makeFrame({
        frameId: `${tag}-${planeIndex}-${repeatIndex}`,
        zMm,
        covXxMm2: 1,
        covYyMm2: 1,
        covXyMm2,
      }),
    ),
    weighting: "equal",
  }));
}

test("H-T3: permuting the canonical order leaves the evidence digest and the verdict untouched", () => {
  const groups = quietCampaign([0, 0, 0, 0, 0, 0], "order");
  const nominalGroups = groups.map((group) =>
    aggregateCausticPlaneGroup(group, { source: "intrinsic" }),
  );
  const fit = fitOf(nominalGroups);

  const evidenceA = evidenceOf("intrinsic", groups, nominalGroups);

  // Plane groups in a different order, and the repeats inside one group
  // reversed: neither is a different measurement.
  const permutedGroups = [
    { ...groups[2], frames: [...groups[2].frames].reverse() },
    groups[0],
    groups[1],
  ];
  const permutedNominals = [nominalGroups[2], nominalGroups[0], nominalGroups[1]];
  const evidenceB = evidenceOf("intrinsic", permutedGroups, permutedNominals);

  assert.equal(
    evidenceA.evidenceDigest,
    evidenceB.evidenceDigest,
    "permuting groups or repeats must yield an identical evidence digest",
  );

  const resultA = assessRecoveryAxisModel({ fit, evidence: evidenceA, axesDeclared: "lab-decoupled" });
  const resultB = assessRecoveryAxisModel({ fit, evidence: evidenceB, axesDeclared: "lab-decoupled" });
  assert.equal(resultA.evidenceDigest, resultB.evidenceDigest);
  assert.equal(resultA.status, resultB.status);
  assert.deepEqual(resultA.reasons, resultB.reasons);
});

test("H-T3: fewer than six usable repeats in one plane group leave the model undetermined", () => {
  const groups = quietCampaign([0, 0, 0, 0, 0, 0], "short");
  const nominalGroups = groups.map((group) =>
    aggregateCausticPlaneGroup(group, { source: "intrinsic" }),
  );
  const fit = fitOf(nominalGroups);

  const short = groups.map((group, index) =>
    index === 0 ? { ...group, frames: group.frames.slice(0, 5) } : group,
  );

  const result = assessRecoveryAxisModel({
    fit,
    evidence: evidenceOf("intrinsic", short, nominalGroups),
    axesDeclared: "lab-decoupled",
  });
  assert.equal(result.status, "undetermined");
  assert.ok(result.reasons.includes("insufficient-repeats"));
  assert.ok(result.reasons.includes(RECOVERY_REASON_COUPLING_EVIDENCE_UNAVAILABLE));
});

test("H-T3: null compatibility alone proves nothing - without a declared uncoupled model it stays undetermined", () => {
  // The evidence here is a body the application really produced: the shipped
  // example campaign, twelve planes with six distinct exposures each, its
  // aggregates rebuilt from its own frames. Invented evidence cannot carry this
  // test - the gate re-aggregates the frames and refuses a body that does not
  // reproduce its nominal groups, so a fabricated one would return
  // `undetermined` for the wrong reason and the counter-check below would prove
  // nothing.
  const { campaign, evidence } = recoveryEvidenceSample();

  const declared = assessRecoveryAxisModel({ fit: campaign, evidence, axesDeclared: "lab-decoupled" });
  assert.equal(
    declared.status,
    "compatible-assumption",
    "the real archive has to be released under the declared uncoupled model",
  );

  const undeclared = assessRecoveryAxisModel({ fit: campaign, evidence, axesDeclared: "unconfirmed" });
  assert.equal(undeclared.status, "undetermined");
  assert.ok(undeclared.reasons.includes(RECOVERY_REASON_COUPLING_EVIDENCE_UNAVAILABLE));
});

test("H-T3: noisy repeats drawn jointly stay compatible only while the bands cover zero", () => {
  // Cross moments that scatter around zero from repeat to repeat. The repeats
  // are resampled jointly, so the draw bands widen instead of claiming a
  // precision the repeats do not carry - the verdict is `compatible-assumption`,
  // the conditional outcome, never an unconditional clearance.
  const noisy = quietCampaign([0.05, -0.05, 0.03, -0.03, 0.01, -0.01], "noisy", T3_NOISY_PLANES_MM);
  const noisyNominals = noisy.map((group) =>
    aggregateCausticPlaneGroup(group, { source: "intrinsic" }),
  );

  const result = assessRecoveryAxisModel({
    fit: fitOf(noisyNominals),
    evidence: evidenceOf("intrinsic", noisy, noisyNominals),
    axesDeclared: "lab-decoupled",
  });
  assert.equal(result.status, "compatible-assumption");
  assert.deepEqual(result.reasons, []);

  // The same scatter lifted by a common 0.9 mm^2 offset: the bands move off
  // zero and the gate blocks.
  const shifted = quietCampaign([0.95, 0.85, 0.93, 0.87, 0.91, 0.89], "shifted", T3_NOISY_PLANES_MM);
  const shiftedNominals = shifted.map((group) =>
    aggregateCausticPlaneGroup(group, { source: "intrinsic" }),
  );
  const blocked = assessRecoveryAxisModel({
    fit: fitOf(shiftedNominals),
    evidence: evidenceOf("intrinsic", shifted, shiftedNominals),
    axesDeclared: "lab-decoupled",
  });
  assert.equal(blocked.status, "coupled");
  assert.ok(blocked.reasons.includes("significant-cross-moments"));
});

test("H-T3: fewer than three plane groups cannot carry the quadratic and stay undetermined", () => {
  const groups: CausticGroupInput[] = [
    {
      groupId: "grp-1",
      zMm: -100,
      frames: Array.from({ length: 6 }, (_, index) =>
        makeFrame({ frameId: `f1-${index}`, zMm: -100, covXxMm2: 1, covYyMm2: 1, covXyMm2: 0 }),
      ),
      weighting: "equal",
    },
    {
      groupId: "grp-2",
      zMm: 100,
      frames: Array.from({ length: 6 }, (_, index) =>
        makeFrame({ frameId: `f2-${index}`, zMm: 100, covXxMm2: 1, covYyMm2: 1, covXyMm2: 0 }),
      ),
      weighting: "equal",
    },
  ];
  const nominalGroups = groups.map((group) =>
    aggregateCausticPlaneGroup(group, { source: "intrinsic" }),
  );

  const result = assessRecoveryAxisModel({
    fit: fitOf(nominalGroups),
    evidence: evidenceOf("intrinsic", groups, nominalGroups),
    axesDeclared: "lab-decoupled",
  });
  assert.equal(result.status, "undetermined");
  assert.ok(result.reasons.includes("rank-deficient"));
  assert.ok(result.reasons.includes(RECOVERY_REASON_COUPLING_EVIDENCE_UNAVAILABLE));
});

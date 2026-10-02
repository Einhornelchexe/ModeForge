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
  bindRecoveryEvidenceToFit,
  canonicalRecoveryEvidenceDigest,
  computeEvidenceDigest,
} from "../../packages/caustic/src/recovery-coupling.ts";
import {
  RECOVERY_EVIDENCE_SCHEMA_VERSION,
  RECOVERY_REASON_COUPLED_SOURCE_UNSUPPORTED,
  RECOVERY_REASON_COUPLING_EVIDENCE_UNAVAILABLE,
  type SourceRecoveryModelEvidence,
} from "../../packages/caustic/src/recovery-contracts.ts";

// H-02: the coupling gate decides whether an axis-wise back calculation may
// claim an uncoupled source for THE BEAM A CAMPAIGN FIT DESCRIBES. Until the
// evidence is held against that fit, the verdict is a statement about a pile of
// observations and about nothing else - and a pile of clean observations was
// enough to release a rotated beam. The tests below are about that binding and
// about the evidence that carries no usable plane at all; the statistics of the
// gate itself (draws, bands, the conditional reading of a null compatibility)
// are the subject of `recovery-coupling.test.ts` and stay untouched here.

const referenceCalibration: CampaignCalibration = {
  pitchX: { kind: "fixed" },
  pitchY: { kind: "fixed" },
  wavelength: { kind: "fixed" },
  zOrigin: { kind: "fixed" },
  zScale: { kind: "fixed" },
  prng: { name: "mulberry32-v1", seed: 0x4321 },
};

const WAVELENGTH_UM = 1.064;

/**
 * Agreement two aggregates of one and the same diagonal expansion have to
 * reach, in mm^2.
 *
 * A double carries about 2e-15 mm^2 of round-off on a second moment of order
 * 10 mm^2, so this budget sits three orders above the arithmetic noise of the
 * aggregation - and ten orders below the cross moment the rotated campaign
 * carries. It can only fail on a real difference of the diagonals.
 */
const DIAGONAL_AGREEMENT_MM2 = 1e-12;

/**
 * Agreement a cross-moment curve has to reach with the model it was built
 * from, in mm^2.
 *
 * The archived cross moments ARE a quadratic in z, so the fitted coefficients
 * return the model up to the conditioning of the scaled design matrix over a
 * span of 4800 mm. The budget is far above that and eight orders below the
 * 0.9 mm^2 the rotated campaign states at its waist.
 */
const CURVE_AGREEMENT_MM2 = 1e-9;

function makeFrame(spec: {
  frameId: string;
  zMm: number;
  covXxMm2: number;
  covYyMm2: number;
  covXyMm2: number;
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
      centroidErrorCovMm2: [0, 0, 0],
      covBiasMm2: [0, 0, 0],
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

// Rayleigh length 1000 mm, waist radius 2 mm: ten planes on both sides of the
// waist, four inside one Rayleigh length and four beyond two, so the axis fit
// reports `ready` and no other gate can stand in for the coupling verdict.
const RAYLEIGH_MM = 1000;
const PLANES_MM = [-2400, -2000, -1600, -800, -400, 400, 800, 1600, 2000, 2400];
// Deterministic, zero-sum repeat scatter: it gives every plane group a positive
// repeat variance without putting a random stream into this lane.
const REPEAT_SCATTER = [-0.012, 0.012, -0.008, 0.008, -0.004, 0.004];
// Stage I-69: the coupling gate standardises by the resampling spread of each
// coefficient; a campaign whose cross moments carry no repeat scatter at all
// has no noise scale and reads undetermined. A small zero-sum scatter gives the
// control its noise scale without moving its mean.
const XY_SCATTER = [-0.003, 0.003, -0.002, 0.002, -0.001, 0.001];

/**
 * A free-space caustic with the second-moment matrix
 * `(1 + (z/zR)^2) * [[1, rho], [rho, 1]]` in mm^2.
 *
 * Both axes widen identically, so an axis-only reading is blind to `rho`, and
 * the plane groups of two campaigns that differ only in `rho` carry the same
 * ids at the same positions: renaming is not a way past the binding.
 */
function couplingCampaign(rho: number, tag: string): {
  groups: CausticGroupInput[];
  nominalGroups: CausticPlaneGroup[];
} {
  const groups: CausticGroupInput[] = PLANES_MM.map((zMm, planeIndex) => {
    const expansion = 1 + (zMm / RAYLEIGH_MM) ** 2;
    const frames = REPEAT_SCATTER.map((scatter, repeatIndex) => {
      const scaled = expansion * (1 + scatter);
      return makeFrame({
        frameId: `${tag}-${planeIndex}-${repeatIndex}`,
        zMm,
        covXxMm2: scaled,
        covYyMm2: scaled,
        covXyMm2: rho * scaled + XY_SCATTER[repeatIndex],
      });
    });
    return { groupId: `${tag}-${planeIndex}`, zMm, frames, weighting: "equal" };
  });
  const nominalGroups = groups.map((group) =>
    aggregateCausticPlaneGroup(group, { source: "intrinsic" }),
  );
  return { groups, nominalGroups };
}

function evidenceOf(
  groups: CausticGroupInput[],
  nominalGroups: CausticPlaneGroup[],
): SourceRecoveryModelEvidence {
  const evidence: SourceRecoveryModelEvidence = {
    schemaVersion: RECOVERY_EVIDENCE_SCHEMA_VERSION,
    source: "intrinsic",
    groups,
    nominalGroups,
    // The campaign of this fixture was fitted under `referenceCalibration`, so
    // the calibration is the one thing a body MUST state to be readable as the
    // evidence OF that fit (Stage 5, M1).
    aggregationOptions: { source: "intrinsic", calibration: referenceCalibration },
    evidenceDigest: "",
  };
  evidence.evidenceDigest = canonicalRecoveryEvidenceDigest(evidence);
  return evidence;
}

function fitOf(nominalGroups: CausticPlaneGroup[]): CausticCampaignFit {
  return fitAggregatedCampaign({
    groups: nominalGroups,
    wavelengthUm: WAVELENGTH_UM,
    zRefMm: 0,
    source: "intrinsic",
    fitWeighting: "ols",
    calibration: referenceCalibration,
  });
}

// ---------------------------------------------------------------------------
// The binding: whose beam is this verdict about?
// ---------------------------------------------------------------------------

test("clean evidence from another measurement never clears a rotated campaign", () => {
  // Two campaigns with identical diagonals; one is rotated by rho = 0.9, the
  // other carries no cross moment at all. The second one uses the ids and the
  // plane positions of the first, so the only thing that can tell them apart is
  // what they measured.
  const rotated = couplingCampaign(0.9, "case");
  const straight = couplingCampaign(0, "case");
  const elsewhere = couplingCampaign(0, "other");

  const rotatedFit = fitOf(rotated.nominalGroups);
  const straightFit = fitOf(straight.nominalGroups);
  assert.equal(rotatedFit.x.fitStatus, "ready", "the rotated campaign has to pass every axis gate");
  assert.equal(rotatedFit.y.fitStatus, "ready", "the rotated campaign has to pass every axis gate");

  // An axis-only view cannot distinguish the two campaigns at any plane.
  for (let index = 0; index < PLANES_MM.length; index += 1) {
    assert.ok(
      Math.abs(rotated.nominalGroups[index].s.x.valueMm2 - straight.nominalGroups[index].s.x.valueMm2) <
        DIAGONAL_AGREEMENT_MM2,
      `the two campaigns must share the x aggregate at plane ${index}`,
    );
    assert.ok(
      Math.abs(rotated.nominalGroups[index].s.y.valueMm2 - straight.nominalGroups[index].s.y.valueMm2) <
        DIAGONAL_AGREEMENT_MM2,
      `the two campaigns must share the y aggregate at plane ${index}`,
    );
  }

  // The cross moment is where they differ, and by how much: 0.9 mm^2 at the
  // waist against nothing at all.
  const rotatedCurve = rotatedFit.xyDiagnostic;
  const straightCurve = straightFit.xyDiagnostic;
  assert.ok(rotatedCurve, "the rotated fit has to carry its cross-moment curve");
  assert.ok(straightCurve, "the straight fit has to carry its cross-moment curve");
  assert.ok(
    Math.abs(rotatedCurve.c - 0.9) <= CURVE_AGREEMENT_MM2,
    `the rotated campaign states 0.9 mm^2 at the waist, not ${rotatedCurve.c}`,
  );
  assert.ok(
    Math.abs(straightCurve.c) <= CURVE_AGREEMENT_MM2,
    `the straight campaign states no cross moment at the waist, not ${straightCurve.c}`,
  );

  // The clean evidence is genuinely a clearance - for its OWN fit. Without
  // this the refusals below would prove nothing but a gate that refuses
  // everything.
  const straightEvidence = evidenceOf(straight.groups, straight.nominalGroups);
  const ownVerdict = assessRecoveryAxisModel({
    fit: straightFit,
    evidence: straightEvidence,
    axesDeclared: "lab-decoupled",
  });
  assert.equal(ownVerdict.status, "compatible-assumption");

  // The case the review named: the same clean body, handed in to certify the
  // rotated fit. Under different group ids the fit never included these planes.
  const foreignEvidence = evidenceOf(elsewhere.groups, elsewhere.nominalGroups);
  const foreignVerdict = assessRecoveryAxisModel({
    fit: rotatedFit,
    evidence: foreignEvidence,
    axesDeclared: "lab-decoupled",
  });
  assert.notEqual(
    foreignVerdict.status,
    "compatible-assumption",
    "evidence of another campaign must not release a rotated beam",
  );
  assert.equal(foreignVerdict.status, "undetermined");
  assert.deepEqual(foreignVerdict.reasons, [RECOVERY_REASON_COUPLING_EVIDENCE_UNAVAILABLE]);
  assert.equal(
    foreignVerdict.evidenceDigest,
    foreignEvidence.evidenceDigest,
    "a refusal still reports the digest of the body it refused",
  );
  const foreignBinding = bindRecoveryEvidenceToFit({ fit: rotatedFit, evidence: foreignEvidence });
  assert.ok(!foreignBinding.bound, "the foreign body must not bind to this fit");
  assert.equal(foreignBinding.cause, "included-groups-mismatch");

  // The harder form: the ids, the plane positions and the diagonals all match
  // the rotated campaign, only the cross moments are the clean ones. Renaming
  // is not a way past the gate.
  const disguisedEvidence = evidenceOf(straight.groups, straight.nominalGroups);
  const disguisedVerdict = assessRecoveryAxisModel({
    fit: rotatedFit,
    evidence: disguisedEvidence,
    axesDeclared: "lab-decoupled",
  });
  assert.notEqual(
    disguisedVerdict.status,
    "compatible-assumption",
    "matching group ids must not make a foreign body the evidence of this fit",
  );
  assert.equal(disguisedVerdict.status, "undetermined");
  assert.deepEqual(disguisedVerdict.reasons, [RECOVERY_REASON_COUPLING_EVIDENCE_UNAVAILABLE]);
  const disguisedBinding = bindRecoveryEvidenceToFit({ fit: rotatedFit, evidence: disguisedEvidence });
  assert.ok(!disguisedBinding.bound, "the disguised body must not bind to this fit");
  assert.equal(disguisedBinding.cause, "cross-moment-curve-mismatch");
});

test("evidence that belongs to its fit keeps the verdict the gate gives today", () => {
  // Measured against the gate BEFORE the binding existed, so a change of these
  // three lines means the gate became stricter about something other than the
  // question of whose beam is under judgement.
  const rotated = couplingCampaign(0.9, "case");
  const straight = couplingCampaign(0, "case");

  const rotatedVerdict = assessRecoveryAxisModel({
    fit: fitOf(rotated.nominalGroups),
    evidence: evidenceOf(rotated.groups, rotated.nominalGroups),
    axesDeclared: "lab-decoupled",
  });
  assert.equal(rotatedVerdict.status, "coupled");
  assert.deepEqual(rotatedVerdict.reasons, [
    RECOVERY_REASON_COUPLED_SOURCE_UNSUPPORTED,
    "significant-cross-moments",
  ]);

  const straightFit = fitOf(straight.nominalGroups);
  const straightEvidence = evidenceOf(straight.groups, straight.nominalGroups);

  const declaredVerdict = assessRecoveryAxisModel({
    fit: straightFit,
    evidence: straightEvidence,
    axesDeclared: "lab-decoupled",
  });
  assert.equal(declaredVerdict.status, "compatible-assumption");
  assert.deepEqual(declaredVerdict.reasons, []);

  // The conditional reading is untouched: a null compatibility without the
  // declared uncoupled model stays undetermined.
  const undeclaredVerdict = assessRecoveryAxisModel({
    fit: straightFit,
    evidence: straightEvidence,
    axesDeclared: "unconfirmed",
  });
  assert.equal(undeclaredVerdict.status, "undetermined");
  assert.deepEqual(undeclaredVerdict.reasons, [RECOVERY_REASON_COUPLING_EVIDENCE_UNAVAILABLE]);
});

// ---------------------------------------------------------------------------
// Blocked planes
// ---------------------------------------------------------------------------

test("evidence whose plane groups are all blocked stays undetermined", () => {
  const straight = couplingCampaign(0, "blocked");
  const straightFit = fitOf(straight.nominalGroups);

  // Every plane declared unusable. Their cross moments still read as zero - and
  // that is exactly the clearance that must not be invented out of material
  // which was declared unfit to carry a verdict. The rule that answers here is
  // the local one; the binding refuses the same body a second time, because a
  // body with no readable plane cannot be the evidence of a fit that included
  // ten of them.
  const blockedNominals = straight.nominalGroups.map((group) => ({
    ...group,
    planeStatus: "blocked" as const,
  }));
  const blockedEvidence = evidenceOf(straight.groups, blockedNominals);
  const blockedVerdict = assessRecoveryAxisModel({
    fit: straightFit,
    evidence: blockedEvidence,
    axesDeclared: "lab-decoupled",
  });
  assert.notEqual(
    blockedVerdict.status,
    "compatible-assumption",
    "blocked planes must never add up to a clearance",
  );
  assert.equal(blockedVerdict.status, "undetermined");
  assert.deepEqual(blockedVerdict.reasons, [RECOVERY_REASON_COUPLING_EVIDENCE_UNAVAILABLE]);

  // The counter-check: one blocked plane among usable ones is a campaign that
  // the fit excludes from its included groups, and the remaining nine planes
  // still carry the verdict. The rule refuses unusable evidence, not evidence
  // that happens to name an unusable plane.
  const partialNominals = straight.nominalGroups.map((group, index) =>
    index === 3 ? { ...group, planeStatus: "blocked" as const } : group,
  );
  const partialFit = fitOf(partialNominals);
  assert.equal(partialFit.includedGroupIds.length, PLANES_MM.length - 1);
  const partialVerdict = assessRecoveryAxisModel({
    fit: partialFit,
    evidence: evidenceOf(straight.groups, partialNominals),
    axesDeclared: "lab-decoupled",
  });
  assert.equal(partialVerdict.status, "compatible-assumption");
  assert.deepEqual(partialVerdict.reasons, []);
});

// ---------------------------------------------------------------------------
// One canonical digest (M-08)
// ---------------------------------------------------------------------------

test("the canonical evidence digest is one value across two different orderings", () => {
  const campaign = couplingCampaign(0, "order");

  const straightEvidence = evidenceOf(campaign.groups, campaign.nominalGroups);

  // A second ordering that really is a different array: the plane groups are
  // rotated by one position and the repeats inside the first group are
  // reversed. Neither is a different measurement.
  const rotatedGroups = [
    { ...campaign.groups[0], frames: [...campaign.groups[0].frames].reverse() },
    ...campaign.groups.slice(1),
  ];
  const permutedGroups = [...rotatedGroups.slice(1), rotatedGroups[0]];
  const permutedNominals = [...campaign.nominalGroups.slice(1), campaign.nominalGroups[0]];

  assert.notDeepEqual(
    permutedGroups.map((group) => group.groupId),
    campaign.groups.map((group) => group.groupId),
    "the second ordering has to differ, otherwise the test compares one array with itself",
  );
  assert.notDeepEqual(
    permutedGroups[permutedGroups.length - 1].frames.map((frame) => frame.frameId),
    campaign.groups[0].frames.map((frame) => frame.frameId),
    "the repeats of the moved group have to be in a different order",
  );

  const permutedEvidence = evidenceOf(permutedGroups, permutedNominals);
  assert.equal(
    permutedEvidence.evidenceDigest,
    straightEvidence.evidenceDigest,
    "a permuted evidence body is the same measurement and must hash to the same value",
  );

  // The retained name is the same recipe, not a second one.
  assert.equal(computeEvidenceDigest(straightEvidence), straightEvidence.evidenceDigest);
  assert.equal(computeEvidenceDigest(permutedEvidence), straightEvidence.evidenceDigest);

  // And the ordering does not move the verdict either.
  const fit = fitOf(campaign.nominalGroups);
  const straightVerdict = assessRecoveryAxisModel({
    fit,
    evidence: straightEvidence,
    axesDeclared: "lab-decoupled",
  });
  const permutedVerdict = assessRecoveryAxisModel({
    fit,
    evidence: permutedEvidence,
    axesDeclared: "lab-decoupled",
  });
  assert.equal(straightVerdict.status, "compatible-assumption");
  assert.deepEqual(permutedVerdict, straightVerdict);
});

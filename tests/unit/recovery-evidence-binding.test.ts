import assert from "node:assert/strict";
import test from "node:test";
import type {
  CampaignCalibration,
  CausticCampaignFit,
  CausticFrameObservation,
  CausticGroupInput,
  CausticPlaneGroup,
  MeasuredSourceEnsemble,
} from "../../packages/caustic/src/contracts.ts";
import {
  bytesToBase64,
  ensembleCalibrationDigestOf,
  ensembleDigestOf,
} from "../../packages/caustic/src/ensemble.ts";
import { observationFingerprint } from "../../packages/caustic/src/fingerprint.ts";
import { fitAggregatedCampaign } from "../../packages/caustic/src/fit.ts";
import { aggregateCausticPlaneGroup } from "../../packages/caustic/src/group.ts";
import {
  assessRecoveryAxisModel,
  bindRecoveryEvidenceToFit,
  canonicalRecoveryEvidenceDigest,
} from "../../packages/caustic/src/recovery-coupling.ts";
import { validateSourceRecovery } from "../../packages/caustic/src/recovery-project.ts";
import {
  RECOVERY_EVIDENCE_SCHEMA_VERSION,
  RECOVERY_PROJECT_SCHEMA_VERSION,
  RECOVERY_REASON_COUPLED_SOURCE_UNSUPPORTED,
  RECOVERY_REASON_COUPLING_EVIDENCE_UNAVAILABLE,
  RECOVERY_SAMPLING_SCHEMA_VERSION,
  type SourceRecoveryModelEvidence,
} from "../../packages/caustic/src/recovery-contracts.ts";
import {
  measurementTrainFingerprint,
  type MeasurementTrain,
} from "../../packages/caustic/src/train.ts";

// ---------------------------------------------------------------------------
// The coupling gate decides whether a beam may be adopted as an UNCOUPLED
// source, i.e. whether the axis-wise back calculation in front of it describes
// anything real. Two ways past that gate are the subject here.
//
// 1. The gate reads two bodies: the nominal plane groups, which carry the
//    moments the fit consumed, and the raw frames, which the draws resample.
//    Nothing held them together, so a rotated campaign could be cleared by
//    laying clean frames beside its nominal groups.
// 2. The repeat threshold counted array entries. Six copies of one exposure
//    therefore passed as six repeats and handed the draws a scatter of exactly
//    zero - the quantity the verdict is taken from.
// ---------------------------------------------------------------------------

const referenceCalibration: CampaignCalibration = {
  pitchX: { kind: "fixed" },
  pitchY: { kind: "fixed" },
  wavelength: { kind: "fixed" },
  zOrigin: { kind: "fixed" },
  zScale: { kind: "fixed" },
  prng: { name: "mulberry32-v1", seed: 0x4321 },
};

const WAVELENGTH_UM = 1.064;

/** Rayleigh length of the synthetic caustic, in mm. */
const RAYLEIGH_MM = 1000;

/**
 * Ten planes: four inside one Rayleigh length, four beyond two, five on either
 * side of the waist - the design a campaign fit needs before it reports
 * `ready`, so no verdict below can be an artefact of a blocked fit.
 */
const PLANES_MM = [-2400, -2000, -1600, -800, -400, 400, 800, 1600, 2000, 2400];

/**
 * Deterministic, zero-sum repeat scatter. Six DIFFERENT exposures per plane:
 * the draws need a spread to widen their bands, and a fixture without one
 * would prove the opposite of what these tests are about.
 */
const REPEAT_SCATTER = [-0.012, 0.012, -0.008, 0.008, -0.004, 0.004];
// Stage I-69: the coupling gate standardises by the resampling spread of each
// coefficient; a campaign whose cross moments carry no repeat scatter at all
// has no noise scale and reads undetermined. A small zero-sum scatter gives the
// control its noise scale without moving its mean.
const XY_SCATTER = [-0.003, 0.003, -0.002, 0.002, -0.001, 0.001];

/**
 * Agreement a cross moment has to reach with the value it is claimed to be,
 * in mm^2.
 *
 * Every cross moment here is a mean over six moments of order 10 mm^2 followed
 * by a least-squares quadratic over ten planes - a few hundred double precision
 * operations, so at most some 1e-14 mm^2 of round-off. The budget sits five
 * decades above that arithmetic noise and nine decades below the 0.9 mm^2 the
 * rotated campaign carries, so nothing it accepts can be rounding and nothing
 * it rejects can be a physical effect.
 */
const CROSS_MOMENT_AGREEMENT_MM2 = 1e-9;

// ---------------------------------------------------------------------------
// Synthetic observations
// ---------------------------------------------------------------------------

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

type Campaign = { groups: CausticGroupInput[]; nominalGroups: CausticPlaneGroup[] };

/**
 * A free-space caustic whose second-moment matrix is
 * `(1 + (z/zR)^2) * [[1, rho], [rho, 1]]` in mm^2. Both axes widen identically,
 * so an axis-only view of this beam is blind to `rho` and only the cross moment
 * can tell a rotated campaign from a straight one.
 */
function couplingCampaign(rho: number, tag: string): Campaign {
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
  return { groups, nominalGroups: groups.map((group) => aggregateCausticPlaneGroup(group, { source: "intrinsic" })) };
}

/**
 * The same ten planes, but every plane holds ONE exposure copied `count` times
 * under different names. The copies carry no scatter at all.
 */
function copiedExposureCampaign(tag: string, count: number): Campaign {
  const groups: CausticGroupInput[] = PLANES_MM.map((zMm, planeIndex) => {
    const expansion = 1 + (zMm / RAYLEIGH_MM) ** 2;
    const frames = Array.from({ length: count }, (_, repeatIndex) =>
      makeFrame({
        frameId: `${tag}-${planeIndex}-${repeatIndex}`,
        zMm,
        covXxMm2: expansion,
        covYyMm2: expansion,
        covXyMm2: 0,
      }),
    );
    return { groupId: `${tag}-${planeIndex}`, zMm, frames, weighting: "equal" };
  });
  return { groups, nominalGroups: groups.map((group) => aggregateCausticPlaneGroup(group, { source: "intrinsic" })) };
}

function evidenceOf(
  groups: CausticGroupInput[],
  nominalGroups: CausticPlaneGroup[],
  declared: Record<string, unknown> = {},
): SourceRecoveryModelEvidence {
  const evidence: SourceRecoveryModelEvidence = {
    schemaVersion: RECOVERY_EVIDENCE_SCHEMA_VERSION,
    source: "intrinsic",
    groups,
    nominalGroups,
    // The calibration is MANDATORY in the body (Stage 5, M1): it is what the
    // gate hashes into the campaign identity of the evidence, and a body that
    // cannot state it is refused by name instead of being handed a guess.
    aggregationOptions: { source: "intrinsic", calibration: referenceCalibration, ...declared },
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

/** C_xy(z) of a diagnostic quadratic, in mm^2. */
function crossMomentAt(curve: { a: number; b: number; c: number }, zMm: number): number {
  return (curve.a * zMm + curve.b) * zMm + curve.c;
}

// ---------------------------------------------------------------------------
// 1. Clean frames beside rotated nominal groups
// ---------------------------------------------------------------------------

test("clean raw frames laid beside rotated nominal groups no longer clear the rotated beam", () => {
  const rotated = couplingCampaign(0.9, "case");
  const clean = couplingCampaign(0, "case");
  const fit = fitOf(rotated.nominalGroups);

  // The premise: a healthy fit, so nothing below can be an artefact of a
  // blocked axis, and a cross moment that is unmistakably there.
  assert.equal(fit.x.fitStatus, "ready");
  assert.equal(fit.y.fitStatus, "ready");
  const statedCurve = fit.xyDiagnostic;
  assert.ok(statedCurve !== null, "the rotated fit has to carry its cross-moment curve");
  assert.ok(
    Math.abs(statedCurve.c - 0.9) <= CROSS_MOMENT_AGREEMENT_MM2,
    `the rotated campaign states 0.9 mm^2 at the waist, got ${statedCurve.c} mm^2`,
  );

  // The body that used to release it: the raw frames of the CLEAN campaign,
  // carrying the group ids, the plane positions and even the frame identities
  // of the rotated one, and declaring its fingerprints outright.
  for (let index = 0; index < PLANES_MM.length; index += 1) {
    assert.equal(clean.groups[index].groupId, rotated.groups[index].groupId);
    assert.equal(clean.groups[index].zMm, rotated.groups[index].zMm);
    assert.deepEqual(
      clean.groups[index].frames.map((frame) => frame.frameId),
      rotated.groups[index].frames.map((frame) => frame.frameId),
    );
  }
  const cleanFit = fitOf(clean.nominalGroups);
  const cleanCurve = cleanFit.xyDiagnostic;
  assert.ok(cleanCurve !== null, "the clean campaign has to carry a cross-moment curve of its own");
  for (const zMm of PLANES_MM) {
    assert.ok(
      Math.abs(crossMomentAt(cleanCurve, zMm)) <= CROSS_MOMENT_AGREEMENT_MM2,
      `the substituted frames carry no cross moment at z = ${zMm} mm`,
    );
  }

  const substituted = evidenceOf(clean.groups, rotated.nominalGroups, {
    campaignFingerprint: fit.campaignFingerprint,
    fitFingerprint: fit.fingerprint,
  });

  const binding = bindRecoveryEvidenceToFit({ fit, evidence: substituted });
  assert.ok(!binding.bound, "frames that do not produce these nominal groups must not bind to this fit");
  assert.equal(binding.cause, "frames-do-not-aggregate");

  const verdict = assessRecoveryAxisModel({ fit, evidence: substituted, axesDeclared: "lab-decoupled" });
  assert.notEqual(
    verdict.status,
    "compatible-assumption",
    "a rotated beam must not be released by frames that were merely laid next to it",
  );
  assert.equal(verdict.status, "undetermined");
  assert.deepEqual(verdict.reasons, [RECOVERY_REASON_COUPLING_EVIDENCE_UNAVAILABLE]);
  assert.equal(
    verdict.evidenceDigest,
    substituted.evidenceDigest,
    "a refusal still reports the digest of the body it refused",
  );
});

// ---------------------------------------------------------------------------
// 2. The counter-check: the gate as a whole did not become stricter
// ---------------------------------------------------------------------------

test("frames that really aggregate to their nominal groups keep the verdict the gate gave before", () => {
  const rotated = couplingCampaign(0.9, "own");
  const clean = couplingCampaign(0, "own");

  // Both verdicts are the ones this gate produced before the frames were bound
  // to their nominal groups; a move here would mean the barrier was raised
  // against something other than a substituted frame body.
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

  const cleanFit = fitOf(clean.nominalGroups);
  const cleanEvidence = evidenceOf(clean.groups, clean.nominalGroups);
  const cleanVerdict = assessRecoveryAxisModel({
    fit: cleanFit,
    evidence: cleanEvidence,
    axesDeclared: "lab-decoupled",
  });
  assert.equal(cleanVerdict.status, "compatible-assumption");
  assert.deepEqual(cleanVerdict.reasons, []);
  assert.ok(
    bindRecoveryEvidenceToFit({ fit: cleanFit, evidence: cleanEvidence }).bound,
    "an honest pair has to bind",
  );

  // The order of the repeats inside a group is not information - the evidence
  // digest sorts them - so a body that arrives sorted must bind exactly as the
  // one that arrives in the order it was measured.
  const reorderedGroups = clean.groups.map((group) => ({
    ...group,
    frames: [...group.frames].reverse(),
  }));
  const reorderedEvidence = evidenceOf(reorderedGroups, clean.nominalGroups);
  assert.ok(
    bindRecoveryEvidenceToFit({ fit: cleanFit, evidence: reorderedEvidence }).bound,
    "permuting the repeats inside a group is not a different measurement",
  );
  const reorderedVerdict = assessRecoveryAxisModel({
    fit: cleanFit,
    evidence: reorderedEvidence,
    axesDeclared: "lab-decoupled",
  });
  assert.deepEqual(reorderedVerdict, cleanVerdict);

  // And the conditional reading is untouched: a null compatibility without the
  // declared uncoupled model is still no clearance.
  const undeclared = assessRecoveryAxisModel({
    fit: cleanFit,
    evidence: cleanEvidence,
    axesDeclared: "unconfirmed",
  });
  assert.equal(undeclared.status, "undetermined");
  assert.deepEqual(undeclared.reasons, [RECOVERY_REASON_COUPLING_EVIDENCE_UNAVAILABLE]);
});

// ---------------------------------------------------------------------------
// 3. Persistence: a stored verdict is worth what it reproduces
// ---------------------------------------------------------------------------

/** A readable version-2 source ensemble; its numbers are irrelevant here. */
function syntheticEnsemble(): MeasuredSourceEnsemble {
  const count = 4;
  const column = (value: number): string => {
    const values = new Float64Array(count).fill(value);
    const bytes = new Uint8Array(values.length * 8);
    const view = new DataView(bytes.buffer);
    for (let index = 0; index < values.length; index += 1) view.setFloat64(index * 8, values[index], true);
    return bytesToBase64(bytes);
  };
  const ensemble: MeasuredSourceEnsemble = {
    schemaVersion: "2",
    nDraws: count,
    validCount: count,
    boundaryCountX: 0,
    boundaryCountY: 0,
    invalidCount: 0,
    tuples: {
      encoding: "f64le-base64",
      count,
      w0xMm: column(2),
      w0yMm: column(2),
      z0xMm: column(0),
      z0yMm: column(0),
      m2x: column(1),
      m2y: column(1),
      wavelengthUm: column(WAVELENGTH_UM),
      zScale: column(1),
      zOffsetMm: column(0),
      flags: bytesToBase64(new Uint8Array(count)),
    },
    intervals: {} as never,
    uncertaintyStatus: "complete",
    reasons: [],
    sources: { quantified: ["geometry"], unquantified: [] },
    prng: { name: "mulberry32-v1", seed: 42 },
    digest: "",
    calibrationDigest: "",
  };
  ensemble.digest = ensembleDigestOf(ensemble);
  ensemble.calibrationDigest = ensembleCalibrationDigestOf(ensemble);
  return ensemble;
}

function syntheticTrain(): MeasurementTrain {
  const body = {
    schemaVersion: "1",
    wavelengthUm: WAVELENGTH_UM,
    campaignZRefMm: 0,
    sourceToEntryMm: 100,
    entryZmm: 0,
    optic: { kind: "thin-lens", focalLengthMm: 50, apertureRadiusMm: 25 },
    uncertainty: {
      sourceToEntry: { kind: "fixed" },
      entryZ: { kind: "fixed" },
      focalLength: { kind: "fixed" },
    },
    fingerprint: "",
  } as unknown as MeasurementTrain;
  return { ...body, fingerprint: measurementTrainFingerprint(body) };
}

function storedSection(fit: CausticCampaignFit, evidence: SourceRecoveryModelEvidence, ensemble: MeasuredSourceEnsemble): unknown {
  return {
    schemaVersion: RECOVERY_PROJECT_SCHEMA_VERSION,
    train: syntheticTrain(),
    inputIdentity: {
      campaignFingerprint: fit.campaignFingerprint,
      fitFingerprint: fit.fingerprint,
      measuredEnsembleDigest: ensemble.digest,
      measuredCalibrationDigest: ensemble.calibrationDigest ?? null,
      measuredGenerationRecipe: null,
    },
    model: {
      axes: "lab-decoupled",
      // The stamped clearance. Whether it is one is exactly the question.
      status: "compatible-assumption",
      reasons: [],
      evidence,
      evidenceDigest: evidence.evidenceDigest,
    },
    sampling: {
      schemaVersion: RECOVERY_SAMPLING_SCHEMA_VERSION,
      geometryDependence: "independent",
      measurementIndependenceConfirmed: true,
    },
    recovered: null,
  };
}

test("a stored clearance that does not reproduce is no longer accepted on validation", () => {
  const ensemble = syntheticEnsemble();

  // The control first: a section whose evidence really does clear its own fit
  // has to keep validating, otherwise the refusal below proves nothing.
  const clean = couplingCampaign(0, "stored");
  const cleanFit = fitOf(clean.nominalGroups);
  const honest = validateSourceRecovery(
    storedSection(cleanFit, evidenceOf(clean.groups, clean.nominalGroups), ensemble),
    { schemaVersion: "1", ensemble, campaign: cleanFit },
  );
  assert.ok(honest.ok, honest.ok ? "" : `the honest section has to validate: ${honest.errors.join("; ")}`);

  // The same section over a ROTATED campaign, with the clean frames laid beside
  // its nominal groups and `compatible-assumption` written into the record.
  // Every digest in this file reproduces; the verdict does not.
  const rotated = couplingCampaign(0.9, "stored");
  const rotatedFit = fitOf(rotated.nominalGroups);
  const forged = validateSourceRecovery(
    storedSection(rotatedFit, evidenceOf(clean.groups, rotated.nominalGroups), ensemble),
    { schemaVersion: "1", ensemble, campaign: rotatedFit },
  );
  assert.ok(!forged.ok, "a stamped clearance that does not reproduce must not validate");
  assert.ok(
    forged.errors.some((error) => error.includes("does not reproduce from the archived evidence")),
    `the refusal has to name the unreproducible verdict, got: ${forged.errors.join("; ")}`,
  );
});

// ---------------------------------------------------------------------------
// 4. Six copies of one exposure are not six repeats
// ---------------------------------------------------------------------------

test("copies of one exposure are not repeats, while six different exposures still are", () => {
  const copies = copiedExposureCampaign("copy", 6);

  // The premise of the old defect: six array entries per plane, six different
  // names, one single observation behind them.
  for (const group of copies.groups) {
    assert.equal(group.frames.length, 6);
    assert.equal(new Set(group.frames.map((frame) => frame.frameId)).size, 6);
    assert.equal(
      new Set(group.frames.map((frame) => frame.lab.covXxMm2)).size,
      1,
      "the fixture has to be one exposure copied, not six exposures",
    );
  }

  const copiesFit = fitOf(copies.nominalGroups);
  const copiesEvidence = evidenceOf(copies.groups, copies.nominalGroups);
  const copiesVerdict = assessRecoveryAxisModel({
    fit: copiesFit,
    evidence: copiesEvidence,
    axesDeclared: "lab-decoupled",
  });
  assert.notEqual(
    copiesVerdict.status,
    "compatible-assumption",
    "one exposure filed six times must not certify an uncoupled source",
  );
  assert.equal(copiesVerdict.status, "undetermined");
  assert.ok(
    copiesVerdict.reasons.includes("insufficient-repeats"),
    `the refusal has to name the missing repeats, got: ${copiesVerdict.reasons.join(", ")}`,
  );

  // The counter-check: the identical design with six DIFFERENT exposures per
  // plane still passes, so the threshold refuses copies rather than repeats.
  const distinct = couplingCampaign(0, "distinct");
  const distinctVerdict = assessRecoveryAxisModel({
    fit: fitOf(distinct.nominalGroups),
    evidence: evidenceOf(distinct.groups, distinct.nominalGroups),
    axesDeclared: "lab-decoupled",
  });
  assert.equal(distinctVerdict.status, "compatible-assumption");
  assert.deepEqual(distinctVerdict.reasons, []);
});

// ---------------------------------------------------------------------------
// 5. The canonical digest
// ---------------------------------------------------------------------------

test("one frame identity twice is refused, and a permuted body of different frames keeps its digest", () => {
  const campaign = couplingCampaign(0, "digest");

  // Two entries under one identity: `frameId` is the whole sort key of the
  // canonical body, so the pair may be written either way round and the same
  // measurement would carry two digests. The body has no digest and is refused.
  const doubled = campaign.groups.map((group, index) =>
    index === 0
      ? {
          ...group,
          frames: [
            ...group.frames,
            makeFrame({
              frameId: group.frames[0].frameId,
              zMm: group.zMm,
              covXxMm2: group.frames[0].lab.covXxMm2,
              covYyMm2: group.frames[0].lab.covYyMm2,
              covXyMm2: 1e-4,
            }),
          ],
        }
      : group,
  );
  const doubledEvidence: SourceRecoveryModelEvidence = {
    schemaVersion: RECOVERY_EVIDENCE_SCHEMA_VERSION,
    source: "intrinsic",
    groups: doubled,
    nominalGroups: campaign.nominalGroups,
    aggregationOptions: { source: "intrinsic", calibration: referenceCalibration },
    evidenceDigest: "",
  };
  assert.throws(
    () => canonicalRecoveryEvidenceDigest(doubledEvidence),
    /carries the frame identity .* twice/,
    "a repeated frame identity has to be refused rather than hashed",
  );

  // The gate answers the same body with a refusal instead of a verdict.
  const doubledVerdict = assessRecoveryAxisModel({
    fit: fitOf(campaign.nominalGroups),
    evidence: doubledEvidence,
    axesDeclared: "lab-decoupled",
  });
  assert.equal(doubledVerdict.status, "undetermined");
  assert.equal(doubledVerdict.evidenceDigest, "", "a body without a canonical form has no digest to report");

  // Permuting a body of DIFFERENT frames is not a different measurement: the
  // plane groups are rotated by one position and the repeats of the moved group
  // are reversed, and the digest has to be the same value.
  const straight = evidenceOf(campaign.groups, campaign.nominalGroups);
  const rotatedGroups = [
    { ...campaign.groups[0], frames: [...campaign.groups[0].frames].reverse() },
    ...campaign.groups.slice(1),
  ];
  const permutedGroups = [...rotatedGroups.slice(1), rotatedGroups[0]];
  const permutedNominals = [...campaign.nominalGroups.slice(1), campaign.nominalGroups[0]];
  assert.notDeepEqual(
    permutedGroups.map((group) => group.groupId),
    campaign.groups.map((group) => group.groupId),
    "the second ordering has to differ, otherwise this compares one array with itself",
  );
  assert.notDeepEqual(
    permutedGroups[permutedGroups.length - 1].frames.map((frame) => frame.frameId),
    campaign.groups[0].frames.map((frame) => frame.frameId),
    "the repeats of the moved group have to be in a different order",
  );
  const permuted = evidenceOf(permutedGroups, permutedNominals);
  assert.equal(
    permuted.evidenceDigest,
    straight.evidenceDigest,
    "a permuted body of different frames is the same measurement and keeps its digest",
  );
});

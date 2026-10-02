import assert from "node:assert/strict";
import test from "node:test";
import type {
  CampaignCalibration,
  CausticFrameObservation,
  CausticGroupInput,
  CausticPlaneGroup,
} from "../../packages/caustic/src/contracts.ts";
import { fitAggregatedCampaign } from "../../packages/caustic/src/fit.ts";
import {
  campaignFingerprintFromGroups,
  observationFingerprint,
} from "../../packages/caustic/src/fingerprint.ts";
import { aggregateCausticPlaneGroup } from "../../packages/caustic/src/group.ts";
import {
  assessRecoveryAxisModel,
  bindRecoveryEvidenceToFit,
  canonicalRecoveryEvidenceDigest,
} from "../../packages/caustic/src/recovery-coupling.ts";
import {
  RECOVERY_REASON_COUPLING_EVIDENCE_UNAVAILABLE,
  type SourceRecoveryModelEvidence,
} from "../../packages/caustic/src/recovery-contracts.ts";
import {
  ARCHIVE_CALIBRATION,
  evidenceFor,
  recoveryEvidenceSample,
} from "./recovery-evidence-fixture.ts";

// ---------------------------------------------------------------------------
// M1: the campaign identity of the evidence
//
// The coupling gate reads an evidence body and decides whether the beam a
// campaign fit describes may be adopted as an UNCOUPLED source. Two of the
// three bodies in that question were already held together - the frames have to
// reproduce the nominal groups, and the cross-moment curve has to be the one of
// the fit. The nominal groups themselves were not: a plane whose exposures are
// simply wider, honestly re-aggregated under the archived seed and stamped with
// the archived identities, was still read as the evidence of the fit it no
// longer describes.
//
// These tests are about that last binding. They use the shipped example archive
// through the fixture, so every number is one that was really measured; every
// verdict comes from the production functions, and the one thing the tests do
// is move the archive in a single, named way.
// ---------------------------------------------------------------------------

/** Widening of the second-moment widths in the five-percent probe. */
const WIDTH_INFLATION = 1.05;

/**
 * Widening of the diagonal second moments in the inflation probe.
 *
 * A billionfold is the number the review used: it leaves the CROSS moments of
 * the evidence untouched and only blows up the scale the rounding budgets of
 * the gate are measured against, which is exactly the lever a body needs to
 * earn a clearance out of numbers the fit never saw.
 */
const DIAGONAL_INFLATION = 1e9;

/**
 * Correlation of the coupled control fit: every exposure of the archive keeps
 * its diagonals and states a cross moment of half of them.
 *
 * Half of a realistic diagonal is a beam rotated far enough that no unbiased
 * reading of its caustic may call the axes decoupled, and far enough that the
 * cross-moment curve of the fit is unmistakably not the clean archive's.
 */
const RHO = 0.5;

/**
 * Relative agreement a re-aggregated coupled plane has to keep with
 * C_xy = rho * C_xx.
 *
 * The coupling signal is half of the diagonal; the budget is a tenth of that,
 * which still sits three decades above the transverse pointing jitter the
 * aggregation adds to a second moment of this beam. It can therefore only fail
 * on a plane that is not the coupled one.
 */
const COUPLING_AGREEMENT_RELATIVE = 0.05;

/**
 * One observation with both diagonal second moments widened by `factor`.
 *
 * Everything a reader could derive from those widths moves with them: the
 * width states are the square roots of the widened variances, the declared
 * repeat scatter is a width squared again, and the observation fingerprint is
 * recomputed. The record is therefore an honest claim about a wider beam rather
 * than a number its own fields contradict.
 */
function withInflatedDiagonals(
  frame: CausticFrameObservation,
  factor: number,
): CausticFrameObservation {
  const covXxMm2 = frame.lab.covXxMm2 * factor;
  const covYyMm2 = frame.lab.covYyMm2 * factor;
  const sxMm2 = 4 * covXxMm2;
  const syMm2 = 4 * covYyMm2;
  const inflated: CausticFrameObservation = {
    ...frame,
    lab: { ...frame.lab, covXxMm2, covYyMm2 },
    widths: {
      ...frame.widths,
      sxMm2,
      syMm2,
      wxMm: Math.sqrt(sxMm2),
      wyMm: Math.sqrt(syMm2),
      d4SigmaXmm: 2 * Math.sqrt(sxMm2),
      d4SigmaYmm: 2 * Math.sqrt(syMm2),
    },
    noise: {
      ...frame.noise,
      sVarianceMm4X: (0.012 * sxMm2) ** 2,
      sVarianceMm4Y: (0.012 * syMm2) ** 2,
    },
    fingerprint: "",
  };
  inflated.fingerprint = observationFingerprint(inflated);
  return inflated;
}

/**
 * The plane group these frames really aggregate to, under the seed and the null
 * draw count the archived aggregate recorded in its own body.
 *
 * This is the same recomputation the binding performs, so the result is the
 * nominal group OF these frames - which is the point: the probe does not put an
 * inconsistent pair in front of the gate, it puts a consistent pair of another
 * beam there.
 */
function reaggregate(
  group: CausticGroupInput,
  frames: readonly CausticFrameObservation[],
  nominal: CausticPlaneGroup,
  source: SourceRecoveryModelEvidence["source"],
): CausticPlaneGroup {
  return aggregateCausticPlaneGroup(
    { ...group, frames: [...frames] },
    {
      seed: nominal.jitter?.seed ?? 0,
      ...(nominal.jitter !== undefined && nominal.jitter.nullDraws > 0
        ? { nullDraws: nominal.jitter.nullDraws }
        : {}),
      source,
    },
  );
}

// ---------------------------------------------------------------------------
// 1. The five-percent probe
// ---------------------------------------------------------------------------

test("a five percent wider plane under intact stamps no longer binds to the archived fit", () => {
  const { campaign, frameGroups, nominalGroups } = recoveryEvidenceSample();

  // The smallest form of the gap: ONE plane whose exposures are five percent
  // wider. The observation fingerprints are formed honestly, the group is
  // aggregated again under the archived seed, and the body keeps declaring the
  // archived campaign and fit identities - every check that existed reads green.
  const targetIndex = 0;
  const targetGroup = frameGroups[targetIndex] as CausticGroupInput;
  const targetNominal = nominalGroups[targetIndex] as CausticPlaneGroup;
  const inflatedFrames = targetGroup.frames.map((frame) =>
    withInflatedDiagonals(frame, WIDTH_INFLATION),
  );
  const groups = frameGroups.map((group, index) =>
    index === targetIndex ? { ...group, frames: inflatedFrames } : group,
  );
  const nominals = nominalGroups.map((group, index) =>
    index === targetIndex ? reaggregate(targetGroup, inflatedFrames, targetNominal, campaign.source) : group,
  );

  // The identity of that plane moves, so the probe really is another beam and
  // not a rename.
  assert.notEqual(
    (nominals[targetIndex] as CausticPlaneGroup).fingerprint,
    targetNominal.fingerprint,
    "the widened plane has to carry another group fingerprint, otherwise this probe proves nothing",
  );
  const restated = campaignFingerprintFromGroups({
    groups: nominals,
    calibration: ARCHIVE_CALIBRATION,
    source: campaign.source,
    wavelengthUm: campaign.wavelengthUm,
    zRefMm: campaign.zRefMm,
  });
  assert.notEqual(
    restated,
    campaign.campaignFingerprint,
    "one widened plane is another campaign, not the archived one",
  );

  const evidence = evidenceFor(groups, nominals, {
    source: campaign.source,
    campaignFingerprint: campaign.campaignFingerprint,
    fitFingerprint: campaign.fingerprint,
  });

  const binding = bindRecoveryEvidenceToFit({ fit: campaign, evidence });
  assert.equal(
    binding.bound ? null : binding.cause,
    "campaign-fingerprint-mismatch",
    "the widened plane has to be refused as a campaign identity, not waved through",
  );

  const verdict = assessRecoveryAxisModel({
    fit: campaign,
    evidence,
    axesDeclared: "lab-decoupled",
  });
  assert.notEqual(
    verdict.status,
    "compatible-assumption",
    "a widened plane must not release the archived beam as an uncoupled source",
  );
  assert.equal(verdict.status, "undetermined");
  assert.deepEqual(verdict.reasons, [RECOVERY_REASON_COUPLING_EVIDENCE_UNAVAILABLE]);
  assert.equal(
    verdict.evidenceDigest,
    evidence.evidenceDigest,
    "a refusal still reports the digest of the body it refused",
  );
});

// ---------------------------------------------------------------------------
// 2. The inflation probe against an honestly fitted coupled campaign
// ---------------------------------------------------------------------------

test("an honestly fitted coupled campaign is not released by clean frames whose diagonals were inflated", () => {
  const { campaign, frameGroups, nominalGroups } = recoveryEvidenceSample();

  // The premise: a coupled campaign, fitted by the production fit over the
  // archive's own exposures, every one of them stating a cross moment of half
  // its diagonal. Groups and campaign fingerprint are re-derived the same way
  // the generator derives them, so the fit is a real fit and not a stamp.
  const coupledGroups = frameGroups.map((group) => ({
    ...group,
    frames: group.frames.map((frame) => ({
      ...frame,
      lab: { ...frame.lab, covXyMm2: RHO * frame.lab.covXxMm2 },
    })),
  }));
  const coupledNominals = coupledGroups.map((group, index) =>
    reaggregate(group, group.frames, nominalGroups[index] as CausticPlaneGroup, campaign.source),
  );
  const coupledFit = fitAggregatedCampaign({
    groups: coupledNominals,
    wavelengthUm: campaign.wavelengthUm,
    zRefMm: campaign.zRefMm,
    source: campaign.source,
    fitWeighting: "ols",
    calibration: ARCHIVE_CALIBRATION,
  });

  // The coupled campaign passes every axis gate, so nothing below can be an
  // artefact of a blocked axis; it is coupled in its numbers and not only in
  // its name, which the per-plane re-aggregation is checked for.
  assert.equal(coupledFit.x.fitStatus, "ready");
  assert.equal(coupledFit.y.fitStatus, "ready");
  assert.ok(
    coupledFit.xyDiagnostic !== null,
    "the coupled campaign has to carry a cross-moment curve of its own",
  );
  for (const nominal of coupledNominals) {
    const intrinsic = nominal.intrinsic;
    assert.ok(intrinsic !== undefined, `plane ${nominal.groupId} carries no intrinsic moments`);
    if (intrinsic === undefined) continue;
    const diagonalMm2 = Math.abs(intrinsic.covMm2[0]);
    assert.ok(
      Math.abs(intrinsic.covMm2[2] - RHO * intrinsic.covMm2[0]) <=
        COUPLING_AGREEMENT_RELATIVE * diagonalMm2,
      `plane ${nominal.groupId} has to state C_xy = ${RHO} * C_xx, got ${intrinsic.covMm2[2]} against ${intrinsic.covMm2[0]} mm^2`,
    );
  }

  // The attack body: the archive's own frames with both diagonals inflated, the
  // cross moments left at the clean values, everything re-aggregated honestly
  // under the archived seeds. The frames and the nominal groups belong together
  // - so the only thing wrong with this body is which campaign it describes.
  const inflatedGroups = frameGroups.map((group) => ({
    ...group,
    frames: group.frames.map((frame) => withInflatedDiagonals(frame, DIAGONAL_INFLATION)),
  }));
  const inflatedNominals = inflatedGroups.map((group, index) =>
    reaggregate(group, group.frames, nominalGroups[index] as CausticPlaneGroup, campaign.source),
  );
  const evidence = evidenceFor(inflatedGroups, inflatedNominals, { source: campaign.source });

  const binding = bindRecoveryEvidenceToFit({ fit: coupledFit, evidence });
  assert.equal(
    binding.bound ? null : binding.cause,
    "campaign-fingerprint-mismatch",
    "an inflated body has to be refused as another campaign, whatever budget its own moments grant",
  );

  const verdict = assessRecoveryAxisModel({
    fit: coupledFit,
    evidence,
    axesDeclared: "lab-decoupled",
  });
  assert.notEqual(
    verdict.status,
    "compatible-assumption",
    "inflated diagonals must not clear a coupled campaign",
  );
  assert.equal(verdict.status, "undetermined");
});

// ---------------------------------------------------------------------------
// 3. A body that cannot state its calibration
// ---------------------------------------------------------------------------

test("a body without a calibration is refused by name, and a foreign calibration by its campaign", () => {
  const { campaign, frameGroups, nominalGroups } = recoveryEvidenceSample();
  const honest = evidenceFor(frameGroups, nominalGroups, {
    source: campaign.source,
    campaignFingerprint: campaign.campaignFingerprint,
    fitFingerprint: campaign.fingerprint,
  });

  // The calibration is taken out of an otherwise intact body. The gate could
  // guess one - it knows the seeds of the null draws from the group bodies and
  // the pixel pitch from the frames - and a guessed calibration would bind the
  // body to whatever campaign the guess happens to name. It refuses instead.
  const options: Record<string, unknown> = { ...honest.aggregationOptions };
  delete options.calibration;
  const withoutCalibration: SourceRecoveryModelEvidence = {
    ...honest,
    aggregationOptions: options as SourceRecoveryModelEvidence["aggregationOptions"],
    evidenceDigest: "",
  };
  withoutCalibration.evidenceDigest = canonicalRecoveryEvidenceDigest(withoutCalibration);

  const missing = bindRecoveryEvidenceToFit({ fit: campaign, evidence: withoutCalibration });
  assert.equal(
    missing.bound ? null : missing.cause,
    "calibration-missing",
    "a body that cannot state the calibration it was aggregated under has to be named as such",
  );
  const missingVerdict = assessRecoveryAxisModel({
    fit: campaign,
    evidence: withoutCalibration,
    axesDeclared: "lab-decoupled",
  });
  assert.notEqual(missingVerdict.status, "compatible-assumption");
  assert.equal(missingVerdict.status, "undetermined");

  // A calibration of the same SHAPE with another seed: a campaign drawn by
  // another generator stream, and therefore another campaign identity.
  const foreignCalibration: CampaignCalibration = {
    ...ARCHIVE_CALIBRATION,
    prng: { name: "mulberry32-v1", seed: 2 },
  };
  const foreign = evidenceFor(frameGroups, nominalGroups, {
    source: campaign.source,
    campaignFingerprint: campaign.campaignFingerprint,
    fitFingerprint: campaign.fingerprint,
    calibration: foreignCalibration,
  });
  assert.notEqual(
    foreign.evidenceDigest,
    honest.evidenceDigest,
    "the calibration is part of the evidence body and has to move its digest",
  );
  const foreignBinding = bindRecoveryEvidenceToFit({ fit: campaign, evidence: foreign });
  assert.equal(
    foreignBinding.bound ? null : foreignBinding.cause,
    "campaign-fingerprint-mismatch",
    "another calibration names another campaign",
  );
  const foreignVerdict = assessRecoveryAxisModel({
    fit: campaign,
    evidence: foreign,
    axesDeclared: "lab-decoupled",
  });
  assert.notEqual(foreignVerdict.status, "compatible-assumption");
  assert.equal(foreignVerdict.status, "undetermined");
});

// ---------------------------------------------------------------------------
// 4. The positive control
// ---------------------------------------------------------------------------

test("the untouched archive binds and keeps the verdict the gate gave before", () => {
  const { campaign, evidence, nominalGroups } = recoveryEvidenceSample();

  // The calibration the fixture records really is the one the archive was
  // generated with: restated from the archived plane groups, it hashes to the
  // archived campaign identity. Without this line every refusal above could be
  // the refusal of a body that simply cannot bind to anything.
  const restated = campaignFingerprintFromGroups({
    groups: nominalGroups,
    calibration: ARCHIVE_CALIBRATION,
    source: campaign.source,
    wavelengthUm: campaign.wavelengthUm,
    zRefMm: campaign.zRefMm,
  });
  assert.equal(
    restated,
    campaign.campaignFingerprint,
    "the recorded calibration has to reproduce the archived campaign identity",
  );

  assert.ok(
    bindRecoveryEvidenceToFit({ fit: campaign, evidence }).bound,
    "the untouched archive has to bind to its own fit",
  );

  const verdict = assessRecoveryAxisModel({
    fit: campaign,
    evidence,
    axesDeclared: "lab-decoupled",
  });
  assert.equal(verdict.status, "compatible-assumption");
  assert.deepEqual(verdict.reasons, []);

  // The conditional reading is untouched: a null compatibility without the
  // declared uncoupled model is still no clearance.
  const undeclared = assessRecoveryAxisModel({
    fit: campaign,
    evidence,
    axesDeclared: "unconfirmed",
  });
  assert.equal(undeclared.status, "undetermined");
  assert.deepEqual(undeclared.reasons, [RECOVERY_REASON_COUPLING_EVIDENCE_UNAVAILABLE]);
});

import assert from "node:assert/strict";
import test from "node:test";
import type {
  CausticFrameObservation,
  CausticGroupInput,
  CausticPlaneGroup,
} from "../../packages/caustic/src/contracts.ts";
import {
  CAMPAIGN_FINGERPRINT_MISMATCH,
  GROUP_FINGERPRINT_MISMATCH,
  fitAggregatedCampaign,
} from "../../packages/caustic/src/fit.ts";
import { observationFingerprint, planeGroupFingerprint } from "../../packages/caustic/src/fingerprint.ts";
import { aggregateCausticPlaneGroup } from "../../packages/caustic/src/group.ts";
import {
  assessRecoveryAxisModel,
  bindRecoveryEvidenceToFit,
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
// The campaign identity of a fit is the fit's own computation
//
// Review Sol 6 (2026-09-25), part A, HIGH: `fitAggregatedCampaign` adopted a
// caller-supplied campaign fingerprint without looking at it, and an evidence
// body does not have to declare the fit fingerprint. One frame of the archive
// made five percent wider, honestly re-aggregated and refitted, carried the
// ARCHIVED campaign identity once the caller handed it in - and the unchanged
// archive, with its optional fit fingerprint removed, was bound to that fit and
// cleared it. The tests below rebuild that counter-probe and the two further
// routes to the same result: a stale group fingerprint, which the campaign
// identity hashes, and a nominal body that disagrees with its own label, which
// the gate reads while the identity hashes only the label.
//
// Every number comes from the shipped example archive (through the fixture);
// the tests move it in one named way each and ask the production functions.
// ---------------------------------------------------------------------------

/** Widening of the second moments of ONE frame in the review's counter-probe. */
const FRAME_WIDENING = 1.05;

/**
 * Widening of the nominal diagonals that are left under their old label.
 *
 * The coupling gate measures its rounding budget as 64 * EPSILON times the
 * second-moment scale of the nominal groups. At 1e14 that budget exceeds the
 * coupling signal of the control campaign below (a cross moment of half the
 * diagonal), so a body that could inflate the scale without moving its label
 * would clear the coupled campaign. It is the smallest power of ten that did so
 * on the parent commit.
 */
const UNSTAMPED_DIAGONAL_INFLATION = 1e14;

/** Cross moment of the coupled control campaign, as a fraction of C_xx. */
const RHO = 0.5;

/** One observation with both diagonal second moments widened by `factor`, re-stamped honestly. */
function withWidenedDiagonals(frame: CausticFrameObservation, factor: number): CausticFrameObservation {
  const covXxMm2 = frame.lab.covXxMm2 * factor;
  const covYyMm2 = frame.lab.covYyMm2 * factor;
  const sxMm2 = 4 * covXxMm2;
  const syMm2 = 4 * covYyMm2;
  const widened: CausticFrameObservation = {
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
    fingerprint: "",
  };
  widened.fingerprint = observationFingerprint(widened);
  return widened;
}

/** The plane group these frames aggregate to, under the seed the archived group recorded. */
function reaggregate(
  group: CausticGroupInput,
  nominal: CausticPlaneGroup,
  source: SourceRecoveryModelEvidence["source"],
): CausticPlaneGroup {
  return aggregateCausticPlaneGroup(
    { ...group, frames: [...group.frames] },
    {
      seed: nominal.jitter?.seed ?? 0,
      ...(nominal.jitter !== undefined && nominal.jitter.nullDraws > 0
        ? { nullDraws: nominal.jitter.nullDraws }
        : {}),
      source,
    },
  );
}

/** The archive with the first frame of the first plane widened, re-aggregated honestly. */
function changedCampaign(): {
  frameGroups: CausticGroupInput[];
  nominalGroups: CausticPlaneGroup[];
} {
  const { campaign, frameGroups, nominalGroups } = recoveryEvidenceSample();
  const changedFrames = frameGroups.map((group, index) =>
    index === 0
      ? {
          ...group,
          frames: group.frames.map((frame, frameIndex) =>
            frameIndex === 0 ? withWidenedDiagonals(frame, FRAME_WIDENING) : frame,
          ),
        }
      : group,
  );
  const changedNominals = changedFrames.map((group, index) =>
    index === 0
      ? reaggregate(group, nominalGroups[index] as CausticPlaneGroup, campaign.source)
      : (nominalGroups[index] as CausticPlaneGroup),
  );
  return { frameGroups: changedFrames, nominalGroups: changedNominals };
}

/** The fit arguments the archive was generated with (scripts/regenerate-measured-examples.mjs). */
function archiveFitArguments(): {
  wavelengthUm: number;
  zRefMm: number;
  source: SourceRecoveryModelEvidence["source"];
  fitWeighting: "ols";
  calibration: typeof ARCHIVE_CALIBRATION;
} {
  const { campaign } = recoveryEvidenceSample();
  return {
    wavelengthUm: campaign.wavelengthUm,
    zRefMm: campaign.zRefMm,
    source: campaign.source,
    fitWeighting: "ols",
    calibration: ARCHIVE_CALIBRATION,
  };
}

/** The unchanged archive as evidence that declares the campaign identity but no fit identity. */
function archiveWithoutFitFingerprint(): SourceRecoveryModelEvidence {
  const { campaign, frameGroups, nominalGroups } = recoveryEvidenceSample();
  return evidenceFor(frameGroups, nominalGroups, {
    source: campaign.source,
    campaignFingerprint: campaign.campaignFingerprint,
  });
}

// ---------------------------------------------------------------------------
// 1. The review's counter-probe
// ---------------------------------------------------------------------------

test("the review counter-probe: a refit of a changed frame cannot adopt the archived campaign identity", () => {
  const { campaign } = recoveryEvidenceSample();
  const changed = changedCampaign();
  const args = archiveFitArguments();

  // The premise: the changed plane is another group, and the honest refit is
  // another campaign and another fit.
  assert.notEqual(
    (changed.nominalGroups[0] as CausticPlaneGroup).fingerprint,
    (recoveryEvidenceSample().nominalGroups[0] as CausticPlaneGroup).fingerprint,
    "one widened frame has to move the fingerprint of its plane, otherwise this probe proves nothing",
  );
  const honestRefit = fitAggregatedCampaign({ ...args, groups: changed.nominalGroups });
  assert.notEqual(honestRefit.campaignFingerprint, campaign.campaignFingerprint, "the refit is another campaign");
  assert.notEqual(honestRefit.fingerprint, campaign.fingerprint, "the refit is another fit");

  // The counter-probe: the archived campaign identity handed to the refit.
  const forged = fitAggregatedCampaign({
    ...args,
    groups: changed.nominalGroups,
    campaignFingerprint: campaign.campaignFingerprint,
  });
  for (const axis of [forged.x, forged.y]) {
    assert.equal(axis.fitStatus, "blocked", `axis ${axis.axis} has to be blocked`);
    assert.ok(
      axis.reasons.includes(CAMPAIGN_FINGERPRINT_MISMATCH),
      `axis ${axis.axis} has to name the refused identity, got [${axis.reasons.join(", ")}]`,
    );
    assert.ok(Number.isNaN(axis.a), `axis ${axis.axis} of a refused fit reports no coefficients`);
  }
  assert.equal(forged.xyDiagnostic, null, "a refused fit carries no cross-moment curve");
  assert.equal(
    forged.campaignFingerprint,
    honestRefit.campaignFingerprint,
    "the refused fit reports the identity it computed, never the one it was handed",
  );

  // The archive, unchanged but for its optional fit fingerprint, no longer
  // binds, and the verdict is no clearance.
  const evidence = archiveWithoutFitFingerprint();
  assert.equal(
    "fitFingerprint" in evidence.aggregationOptions,
    false,
    "the counter-probe body declares no fit fingerprint",
  );
  const binding = bindRecoveryEvidenceToFit({ fit: forged, evidence });
  assert.equal(
    binding.bound ? null : binding.cause,
    "campaign-fingerprint-mismatch",
    "the archive declares the archived campaign, and the fit is not that campaign",
  );
  const verdict = assessRecoveryAxisModel({ fit: forged, evidence, axesDeclared: "lab-decoupled" });
  assert.equal(verdict.status, "undetermined");
  assert.deepEqual(verdict.reasons, [RECOVERY_REASON_COUPLING_EVIDENCE_UNAVAILABLE]);

  // Without the handed-in identity the honest refit is refused as well: its
  // own identity is not the one the archive restates.
  const honestBinding = bindRecoveryEvidenceToFit({ fit: honestRefit, evidence });
  assert.equal(honestBinding.bound ? null : honestBinding.cause, "campaign-fingerprint-mismatch");
  assert.notEqual(
    assessRecoveryAxisModel({ fit: honestRefit, evidence, axesDeclared: "lab-decoupled" }).status,
    "compatible-assumption",
  );
});

test("a stated campaign identity that agrees with the recomputation changes nothing", () => {
  const { campaign, nominalGroups } = recoveryEvidenceSample();
  const args = archiveFitArguments();

  const unstated = fitAggregatedCampaign({ ...args, groups: nominalGroups });
  const stated = fitAggregatedCampaign({
    ...args,
    groups: nominalGroups,
    campaignFingerprint: campaign.campaignFingerprint,
  });
  assert.equal(stated.x.fitStatus, "ready");
  assert.equal(stated.y.fitStatus, "ready");
  assert.equal(stated.fingerprint, unstated.fingerprint, "an agreeing statement must not move the fit fingerprint");
  assert.equal(stated.campaignFingerprint, unstated.campaignFingerprint);
  // The recomputation over the group bodies is the identity the archive was
  // generated with, bit for bit.
  assert.equal(unstated.campaignFingerprint, campaign.campaignFingerprint);
  assert.equal(unstated.fingerprint, campaign.fingerprint);

  const verdict = assessRecoveryAxisModel({
    fit: stated,
    evidence: archiveWithoutFitFingerprint(),
    axesDeclared: "lab-decoupled",
  });
  assert.equal(verdict.status, "compatible-assumption");
});

// ---------------------------------------------------------------------------
// 2. The same route through a stale group fingerprint
// ---------------------------------------------------------------------------

test("changed group bodies under their old fingerprints cannot reproduce the archived campaign identity", () => {
  const { campaign, nominalGroups } = recoveryEvidenceSample();
  const changed = changedCampaign();

  // Every group keeps the fingerprint the archive recorded for it, so a
  // campaign identity hashed from the labels would be the archived one.
  const relabelled = changed.nominalGroups.map((group, index) => ({
    ...group,
    fingerprint: (nominalGroups[index] as CausticPlaneGroup).fingerprint,
  }));
  assert.notEqual(
    planeGroupFingerprint(relabelled[0] as CausticPlaneGroup),
    (relabelled[0] as CausticPlaneGroup).fingerprint,
    "the first group has to state a fingerprint its body does not have",
  );

  const fit = fitAggregatedCampaign({ ...archiveFitArguments(), groups: relabelled });
  for (const axis of [fit.x, fit.y]) {
    assert.equal(axis.fitStatus, "blocked", `axis ${axis.axis} has to be blocked`);
    assert.ok(
      axis.reasons.includes(GROUP_FINGERPRINT_MISMATCH),
      `axis ${axis.axis} has to name the stale group, got [${axis.reasons.join(", ")}]`,
    );
  }
  assert.notEqual(
    fit.campaignFingerprint,
    campaign.campaignFingerprint,
    "the identity is hashed from the bodies the fit consumed, not from their labels",
  );

  const evidence = archiveWithoutFitFingerprint();
  const binding = bindRecoveryEvidenceToFit({ fit, evidence });
  assert.equal(binding.bound, false, "stale labels must not bind the archive to changed moments");
  assert.notEqual(
    assessRecoveryAxisModel({ fit, evidence, axesDeclared: "lab-decoupled" }).status,
    "compatible-assumption",
  );
});

// ---------------------------------------------------------------------------
// 3. A nominal body that disagrees with its own label
// ---------------------------------------------------------------------------

test("nominal diagonals inflated under an untouched label do not clear a coupled campaign", () => {
  const { campaign, frameGroups, nominalGroups } = recoveryEvidenceSample();

  // An honestly fitted coupled campaign over the archive's own exposures.
  const coupledGroups = frameGroups.map((group) => ({
    ...group,
    frames: group.frames.map((frame) => ({
      ...frame,
      lab: { ...frame.lab, covXyMm2: RHO * frame.lab.covXxMm2 },
    })),
  }));
  const coupledNominals = coupledGroups.map((group, index) =>
    reaggregate(group, nominalGroups[index] as CausticPlaneGroup, campaign.source),
  );
  const coupledFit = fitAggregatedCampaign({ ...archiveFitArguments(), groups: coupledNominals });
  assert.equal(coupledFit.x.fitStatus, "ready");
  assert.equal(coupledFit.y.fitStatus, "ready");

  // Its own evidence judges it coupled: the control that the campaign is one.
  const stamps = {
    source: campaign.source,
    campaignFingerprint: coupledFit.campaignFingerprint,
    fitFingerprint: coupledFit.fingerprint,
  };
  const own = evidenceFor(coupledGroups, coupledNominals, stamps);
  assert.ok(bindRecoveryEvidenceToFit({ fit: coupledFit, evidence: own }).bound);
  assert.equal(assessRecoveryAxisModel({ fit: coupledFit, evidence: own, axesDeclared: "lab-decoupled" }).status, "coupled");

  // The attack body: the same frames, the same labels, the same declared
  // identities - only the nominal diagonals are inflated and NOT re-stamped.
  const inflatedNominals = coupledNominals.map((group) => ({
    ...group,
    s: {
      x: { ...group.s.x, valueMm2: group.s.x.valueMm2 * UNSTAMPED_DIAGONAL_INFLATION },
      y: { ...group.s.y, valueMm2: group.s.y.valueMm2 * UNSTAMPED_DIAGONAL_INFLATION },
    },
  }));
  const evidence = evidenceFor(coupledGroups, inflatedNominals, stamps);
  const binding = bindRecoveryEvidenceToFit({ fit: coupledFit, evidence });
  assert.equal(
    binding.bound ? null : binding.cause,
    "frames-do-not-aggregate",
    "a nominal body that is not what its frames aggregate to has to be refused, whatever its label says",
  );
  const verdict = assessRecoveryAxisModel({ fit: coupledFit, evidence, axesDeclared: "lab-decoupled" });
  assert.notEqual(verdict.status, "compatible-assumption", "an inflated body must not clear a coupled campaign");
  assert.equal(verdict.status, "undetermined");
});

// ---------------------------------------------------------------------------
// 4. The nominal groups are exactly the groups of the fit
// ---------------------------------------------------------------------------

test("a blocked nominal group the fit never saw is refused by name", () => {
  const { campaign, frameGroups, nominalGroups, evidence } = recoveryEvidenceSample();

  // The positive control: the unchanged example archive binds and clears.
  assert.ok(bindRecoveryEvidenceToFit({ fit: campaign, evidence }).bound, "the unchanged archive has to bind");
  assert.equal(
    assessRecoveryAxisModel({ fit: campaign, evidence, axesDeclared: "lab-decoupled" }).status,
    "compatible-assumption",
  );

  const foreign: CausticPlaneGroup = {
    ...(nominalGroups[0] as CausticPlaneGroup),
    groupId: "foreign-blocked-plane",
    planeStatus: "blocked",
  };
  const withForeign = evidenceFor(frameGroups, [...nominalGroups, foreign], {
    source: campaign.source,
    campaignFingerprint: campaign.campaignFingerprint,
    fitFingerprint: campaign.fingerprint,
  });
  const binding = bindRecoveryEvidenceToFit({ fit: campaign, evidence: withForeign });
  assert.equal(
    binding.bound ? null : binding.cause,
    "excluded-groups-mismatch",
    "a plane the fit neither included nor excluded is not a plane of this campaign",
  );
  const verdict = assessRecoveryAxisModel({ fit: campaign, evidence: withForeign, axesDeclared: "lab-decoupled" });
  assert.equal(verdict.status, "undetermined");
  assert.deepEqual(verdict.reasons, [RECOVERY_REASON_COUPLING_EVIDENCE_UNAVAILABLE]);
});

test("the blocked nominal groups have to be exactly the groups the fit excluded", () => {
  const { campaign, frameGroups, nominalGroups } = recoveryEvidenceSample();

  // A campaign with one blocked plane: the fit excludes it by name and keeps
  // the campaign identity of the usable planes.
  const blockedBody: CausticPlaneGroup = {
    ...(nominalGroups[0] as CausticPlaneGroup),
    groupId: "blocked-plane",
    planeStatus: "blocked",
    planeReasons: ["no-eligible-frame"],
    fingerprint: "",
  };
  const blocked = { ...blockedBody, fingerprint: planeGroupFingerprint(blockedBody) };
  const fit = fitAggregatedCampaign({ ...archiveFitArguments(), groups: [...nominalGroups, blocked] });
  assert.deepEqual(
    fit.excludedGroups.map((entry) => entry.groupId),
    ["blocked-plane"],
    "the fit has to exclude the blocked plane",
  );
  assert.equal(fit.campaignFingerprint, campaign.campaignFingerprint);

  const stamps = { source: campaign.source, campaignFingerprint: fit.campaignFingerprint, fitFingerprint: fit.fingerprint };
  const complete = evidenceFor(frameGroups, [...nominalGroups, blocked], stamps);
  assert.ok(bindRecoveryEvidenceToFit({ fit, evidence: complete }).bound, "included plus excluded groups bind");

  const withoutExcluded = evidenceFor(frameGroups, nominalGroups, stamps);
  const binding = bindRecoveryEvidenceToFit({ fit, evidence: withoutExcluded });
  assert.equal(
    binding.bound ? null : binding.cause,
    "excluded-groups-mismatch",
    "a body that leaves out a group the fit excluded is not the record of this campaign",
  );
});

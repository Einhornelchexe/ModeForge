import { readFileSync } from "node:fs";
import type {
  CampaignCalibration,
  CausticCampaignFit,
  CausticGroupInput,
  CausticFrameObservation,
  CausticPlaneGroup,
  MeasuredSourceEnsemble,
} from "../../packages/caustic/src/contracts.ts";
import { campaignFingerprintFromGroups } from "../../packages/caustic/src/fingerprint.ts";
import { canonicalRecoveryEvidenceDigest } from "../../packages/caustic/src/recovery-coupling.ts";
import {
  RECOVERY_EVIDENCE_SCHEMA_VERSION,
  type SourceRecoveryModelEvidence,
} from "../../packages/caustic/src/recovery-contracts.ts";

// ============================================================================
// A REAL evidence body for the coupling gate.
//
// The gate in packages/caustic/src/recovery-coupling.ts does not only read an
// evidence body, it re-derives it: the raw frames of every plane group are
// aggregated again under the declared source product and have to reproduce the
// nominal group the fit consumed, fingerprint included, and the nominal groups
// have to restate the campaign identity of the fit they certify. Six
// bit-identical copies under six names, or an empty `nominalGroups` array,
// therefore certify nothing at all - and a test that needs a body the gate
// RELEASES has to take it from an archive that was really measured.
//
// examples/measured-source.modeforge.json is that archive: twelve planes, six
// distinct exposures each, aggregated and fitted. It is read at runtime and
// never pasted into a test.
//
// Every number this module hands out comes from that file. The helpers at the
// bottom only MOVE the archived parts - copy, relabel, drop, mis-name, point at
// another identity - so a test can ask what the gate does with a body that is
// wrong in exactly one way.
// ============================================================================

/** The shipped example archive, resolved relative to this file. */
const EXAMPLE_URL = new URL("../../examples/measured-source.modeforge.json", import.meta.url);

/** The measured source block of a project file: campaign fit plus ensemble. */
export type ArchivedMeasuredSource = {
  schemaVersion: string;
  campaign: CausticCampaignFit;
  ensemble: MeasuredSourceEnsemble;
};

/** The campaign as the file stores it: the fit plus the frames it aggregated. */
type ArchivedCampaign = CausticCampaignFit & {
  source: SourceRecoveryModelEvidence["source"];
  groups: CausticPlaneGroup[];
  frameGroups: CausticGroupInput[];
};

type ExampleProject = {
  measuredSource: {
    schemaVersion: string;
    campaign: ArchivedCampaign;
    ensemble: MeasuredSourceEnsemble;
  };
};

export type RecoveryEvidenceSample = {
  /** The whole `measuredSource` block, for validators that read it. */
  measuredSource: ArchivedMeasuredSource;
  /** The archived campaign fit: the body the gate holds the evidence against. */
  campaign: CausticCampaignFit;
  /** The measured source ensemble of the same campaign. */
  ensemble: MeasuredSourceEnsemble;
  /** The raw frames of every included plane, exactly as they were measured. */
  frameGroups: CausticGroupInput[];
  /** The plane aggregates the fit consumed. */
  nominalGroups: CausticPlaneGroup[];
  /** An evidence body that binds to `campaign`, digest included. */
  evidence: SourceRecoveryModelEvidence;
};

// ---------------------------------------------------------------------------
// The calibration the archive was generated with
// ---------------------------------------------------------------------------

/**
 * Seed of the calibration PRNG of the shipped example.
 *
 * `scripts/regenerate-measured-examples.mjs` draws the archive with
 * `fixedCalibration(CALIBRATION_SEED)`, and the campaign fingerprint of the
 * archive is a hash over exactly that object. The number is repeated here
 * because the script writes files and must not be imported into a test run.
 */
export const ARCHIVE_CALIBRATION_SEED = 1;

/**
 * The campaign calibration of the shipped example: every family fixed, one
 * pinned PRNG seed - the recipe the generator ran with.
 *
 * The archive stores the pixel pitch of every frame but NOT the calibration the
 * campaign was fitted under, so a reader that needs the campaign identity has
 * to be given this object; the coupling gate refuses evidence that cannot state
 * it rather than guessing one (Plan Stufe 5 v2, 5b M1). The fixture is the one
 * place allowed to use the recorded generator recipe, and `requireArchived-
 * CampaignIdentity` below is what keeps this copy honest: if the example is
 * ever regenerated under another calibration, the fixture throws instead of
 * handing the gate a calibration for a campaign nobody measured.
 */
export const ARCHIVE_CALIBRATION: CampaignCalibration = {
  pitchX: { kind: "fixed" },
  pitchY: { kind: "fixed" },
  wavelength: { kind: "fixed" },
  zOrigin: { kind: "fixed" },
  zScale: { kind: "fixed" },
  prng: { name: "mulberry32-v1", seed: ARCHIVE_CALIBRATION_SEED },
};

let cached: RecoveryEvidenceSample | null = null;

/**
 * The example campaign as evidence the gate releases, read once per process.
 *
 * The frame arrays are the parsed file's own arrays: a test that wants to edit
 * a frame clones the part it owns first. Nothing is computed here - the fit,
 * the aggregates and the exposures are the archived ones, so a body built from
 * them is the archive and not a statement about it.
 */
export function recoveryEvidenceSample(): RecoveryEvidenceSample {
  if (cached !== null) return cached;
  const project = JSON.parse(readFileSync(EXAMPLE_URL, "utf8")) as ExampleProject;
  const { measuredSource } = project;
  const archive = measuredSource.campaign;
  const { frameGroups, groups: nominalGroups } = archive;

  // The campaign identity is restated here, before a single test runs, because
  // every body below is built on the claim that this calibration is the one the
  // archive was fitted with. A calibration that reproduces another identity
  // would make each of those tests a statement about a campaign that does not
  // exist - so the fixture fails loudly rather than quietly.
  const restated = campaignFingerprintFromGroups({
    groups: nominalGroups,
    calibration: ARCHIVE_CALIBRATION,
    source: archive.source,
    wavelengthUm: archive.wavelengthUm,
    zRefMm: archive.zRefMm,
  });
  if (restated !== archive.campaignFingerprint) {
    throw new Error(
      `the recorded calibration (seed ${ARCHIVE_CALIBRATION.prng.seed}) does not reproduce the archived campaign identity: ` +
        `${restated} instead of ${archive.campaignFingerprint}`,
    );
  }

  // The body declares the product and the two identities the fit carries. The
  // gate holds the frames against exactly these: the product decides which
  // moments are re-derived, and a declared identity that names another campaign
  // is refused before a single draw is taken.
  const evidence = evidenceFor(frameGroups, nominalGroups, {
    source: archive.source,
    campaignFingerprint: archive.campaignFingerprint,
    fitFingerprint: archive.fingerprint,
  });
  cached = {
    measuredSource,
    campaign: archive,
    ensemble: measuredSource.ensemble,
    frameGroups,
    nominalGroups,
    evidence,
  };
  return cached;
}

/** Which campaign and which fit an evidence body claims to be about. */
export type EvidenceStamp = {
  /** The product whose moments the body carries; defaults to `intrinsic`. */
  source?: SourceRecoveryModelEvidence["source"];
  /** The campaign identity the body declares, if it declares one at all. */
  campaignFingerprint?: string;
  /** The fit identity the body declares, if it declares one at all. */
  fitFingerprint?: string;
  /** The calibration the body states; defaults to the archived one. */
  calibration?: CampaignCalibration;
};

/**
 * An evidence body over these frames and nominal groups, canonically digested.
 *
 * The plane groups are shallow-copied, so the body can be handed on without the
 * fixture's arrays following a later edit. A stamp that names ANOTHER campaign
 * or fit is how the "wrong fingerprint" variant is written; an omitted stamp
 * field is omitted from the body as well, which is the honest shape of an
 * archive that never declared one. The calibration is always stated, because a
 * body without one cannot restate the campaign identity of any fit.
 */
export function evidenceFor(
  frameGroups: readonly CausticGroupInput[],
  nominalGroups: readonly CausticPlaneGroup[],
  stamp: EvidenceStamp = {},
): SourceRecoveryModelEvidence {
  const source = stamp.source ?? "intrinsic";
  const evidence: SourceRecoveryModelEvidence = {
    schemaVersion: RECOVERY_EVIDENCE_SCHEMA_VERSION,
    source,
    groups: frameGroups.map((group) => ({ ...group })),
    nominalGroups: nominalGroups.map((group) => ({ ...group })),
    aggregationOptions: {
      source,
      calibration: stamp.calibration ?? ARCHIVE_CALIBRATION,
      ...(stamp.campaignFingerprint === undefined
        ? {}
        : { campaignFingerprint: stamp.campaignFingerprint }),
      ...(stamp.fitFingerprint === undefined ? {} : { fitFingerprint: stamp.fitFingerprint }),
    },
    evidenceDigest: "",
  };
  evidence.evidenceDigest = canonicalRecoveryEvidenceDigest(evidence);
  return evidence;
}

/**
 * Every plane filled with `copies` copies of its FIRST exposure.
 *
 * The observation behind the copies is one and the same, so the repeat count
 * the verdict is taken from collapses to a single exposure - the defect the
 * distinct-observation rule exists to catch. The identities are fresh, so a
 * threshold that counted NAMES would still see a full set of repeats.
 */
export function withCopiedFrames(
  frameGroups: readonly CausticGroupInput[],
  copies = 6,
): CausticGroupInput[] {
  return frameGroups.map((group) => {
    const observation = group.frames[0] as CausticFrameObservation | undefined;
    if (observation === undefined) {
      throw new Error(`plane group ${group.groupId} carries no frame to copy`);
    }
    return {
      ...group,
      frames: Array.from({ length: copies }, (_, index) => ({
        ...observation,
        frameId: `${group.groupId}-copy-${index}`,
      })),
    };
  });
}

/**
 * Real frames of one plane filed under the nominal group of the next one.
 *
 * Nothing is invented: every observation is one the archive recorded, only at a
 * different axial position, and the identities are the ones the nominal group
 * claims. The ids line up and the numbers do not, which is exactly the
 * substitution the binding step has to notice.
 */
export function withForeignFrames(
  frameGroups: readonly CausticGroupInput[],
  nominalGroups: readonly CausticPlaneGroup[],
): CausticGroupInput[] {
  if (frameGroups.length < 2) {
    throw new Error("moving frames between planes needs at least two plane groups");
  }
  return frameGroups.map((group, index) => {
    const donor = frameGroups[(index + 1) % frameGroups.length] as
      | CausticGroupInput
      | undefined;
    if (donor === undefined) {
      throw new Error(`no frame donor for plane group ${group.groupId}`);
    }
    const nominal = nominalGroups[index] as CausticPlaneGroup | undefined;
    const claimed = nominal === undefined ? [] : nominal.includedFrameIds;
    return {
      ...group,
      frames: donor.frames.map((frame, frameIndex) => ({
        ...frame,
        frameId: (claimed[frameIndex] as string | undefined) ?? `${group.groupId}-foreign-${frameIndex}`,
      })),
    };
  });
}

/**
 * The archived identities, one hex digit away.
 *
 * A body that declares a campaign or a fit it does not belong to is refused
 * before any draw is taken. The digit is flipped rather than invented so that
 * nothing but the identity differs from the archive.
 */
export function withForeignFingerprints(
  frameGroups: readonly CausticGroupInput[],
  nominalGroups: readonly CausticPlaneGroup[],
): SourceRecoveryModelEvidence {
  const { campaign } = recoveryEvidenceSample();
  const elsewhere = (hex: string): string => `${hex.startsWith("0") ? "1" : "0"}${hex.slice(1)}`;
  return evidenceFor(frameGroups, nominalGroups, {
    source: campaign.source as SourceRecoveryModelEvidence["source"],
    campaignFingerprint: elsewhere(campaign.campaignFingerprint),
    fitFingerprint: elsewhere(campaign.fingerprint),
  });
}

/** The archive without one plane - its frames and its nominal group alike. */
export function withoutPlane(
  frameGroups: readonly CausticGroupInput[],
  nominalGroups: readonly CausticPlaneGroup[],
  groupId: string,
): { frameGroups: CausticGroupInput[]; nominalGroups: CausticPlaneGroup[] } {
  return {
    frameGroups: frameGroups.filter((group) => group.groupId !== groupId),
    nominalGroups: nominalGroups.filter((group) => group.groupId !== groupId),
  };
}

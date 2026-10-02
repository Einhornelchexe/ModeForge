import type {
  CausticCampaignFit,
  MeasuredSourceEnsemble,
} from "../../packages/caustic/src/contracts.ts";
import { deembedCampaignFit } from "../../packages/caustic/src/deembed.ts";
import {
  ensembleCalibrationDigestOf,
  ensembleDigestOf,
  generateMeasuredSourceEnsemble,
} from "../../packages/caustic/src/ensemble.ts";
import { fitAggregatedCampaign } from "../../packages/caustic/src/fit.ts";
import { createRecoveredMomentBeam } from "../../packages/caustic/src/recovered-source.ts";
import { assessRecoveryAperture } from "../../packages/caustic/src/recovery-aperture.ts";
import {
  RECOVERY_CALCULATION_VERSION,
  type MeasurementTrainRecovery,
  type MomentBeam,
  type RecoverSourceEnsembleResult,
  type RecoveryAxisDeclaration,
  type RecoveryUncertainty,
  type SourceRecoveryInputIdentity,
  type SourceRecoveryModel,
  type SourceRecoveryProjectSection,
  type SourceRecoverySampling,
  type StoredRecovery,
  type StoredRecoveryCalculated,
} from "../../packages/caustic/src/recovery-contracts.ts";
import { assessRecoveryAxisModel } from "../../packages/caustic/src/recovery-coupling.ts";
import { recoverSourceEnsemble } from "../../packages/caustic/src/recovery-ensemble.ts";
import { recoveryDigestOf } from "../../packages/caustic/src/recovery-project.ts";
import { measurementTrainFingerprint, type MeasurementTrain } from "../../packages/caustic/src/train.ts";
import {
  ARCHIVE_CALIBRATION,
  recoveryEvidenceSample,
  type ArchivedMeasuredSource,
} from "./recovery-evidence-fixture.ts";

// ============================================================================
// A REAL, recalculable source-recovery record: measurement archive plus the
// `sourceRecovery` section, both produced by the package's own runs.
//
// The validator no longer believes a stored outcome; it recalculates it from
// the archived inputs and compares every member. A hand-written record - a
// 2 mm width, four invented draws, bands that are `{}` - can therefore not be
// a valid one any more, and a test that needs a record the validator ACCEPTS
// has to take it from the runs the production path performs:
//
//   fit            the example campaign, re-fitted here from its archived plane
//                  groups under the recorded calibration; the re-fit has to
//                  reproduce the archived stamp or the fixture throws
//   ensemble       `generateMeasuredSourceEnsemble` over the same fit, groups
//                  and calibration - with a small draw count by default, so the
//                  recalculation stays fast; `"archived"` uses the example's own
//                  2048-draw ensemble
//   nominal        `deembedCampaignFit(fit, train)`, as the head job calls it
//   model          `assessRecoveryAxisModel` over the archived evidence
//   uncertainty    `recoverSourceEnsemble` with the production gates
//   beam           `createRecoveredMomentBeam`, only where it releases a source
//
// Nothing is computed twice in a different way and no inversion formula is
// written here: every number comes out of the package. Every call hands out a
// deep copy, so a test may edit what it receives.
// ============================================================================

/** Default draw count of the small measured ensemble the fixture archives. */
export const SECTION_FIXTURE_DRAWS = 256;

/** Creation time of every fixture beam; metadata, outside every digest. */
export const SECTION_FIXTURE_CREATED_AT = "2026-09-25T12:00:00.000Z";

/**
 * The reference measurement train of the plan: L = 100 mm, entryZ = 0 mm, a
 * thin lens of f = 50 mm with a 25 mm clear radius, every uncertainty fixed.
 */
export function referenceTrainBody(fit: CausticCampaignFit): Omit<MeasurementTrain, "fingerprint"> {
  return {
    schemaVersion: "1",
    wavelengthUm: fit.wavelengthUm,
    campaignZRefMm: fit.zRefMm,
    sourceToEntryMm: 100,
    entryZmm: 0,
    optic: { kind: "thin-lens", focalLengthMm: 50, apertureRadiusMm: 25 },
    uncertainty: {
      sourceToEntry: { kind: "fixed" },
      entryZ: { kind: "fixed" },
      focalLength: { kind: "fixed" },
    },
  } as Omit<MeasurementTrain, "fingerprint">;
}

/** A train body with its fingerprint stamped by the package recipe. */
export function stampedTrain(body: Omit<MeasurementTrain, "fingerprint">): MeasurementTrain {
  const train = { ...body, fingerprint: "" } as MeasurementTrain;
  train.fingerprint = measurementTrainFingerprint(train);
  return train;
}

export const REFERENCE_SAMPLING: SourceRecoverySampling = {
  schemaVersion: "1",
  geometryDependence: "independent",
  measurementIndependenceConfirmed: true,
};

export type RecoverySectionOptions = {
  /** Draws of the archived measured ensemble; `"archived"` keeps the example's own. */
  draws?: number | "archived";
  /** Train body to recover through; defaults to `referenceTrainBody`. */
  train?: Omit<MeasurementTrain, "fingerprint">;
  sampling?: SourceRecoverySampling;
  /** Axes declaration of the section's model; defaults to `lab-decoupled`. */
  axes?: RecoveryAxisDeclaration;
};

export type RecoverySectionSample = {
  /** The measurement archive the section is anchored to. */
  measuredSource: ArchivedMeasuredSource;
  /** The archived campaign fit (enriched, as a file stores it). */
  fit: CausticCampaignFit;
  train: MeasurementTrain;
  sampling: SourceRecoverySampling;
  model: SourceRecoveryModel;
  inputIdentity: SourceRecoveryInputIdentity;
  /** `deembedCampaignFit(fit, train)`; `null` where the nominal step refuses. */
  nominal: MeasurementTrainRecovery | null;
  /** The ensemble run with the production gates. */
  run: RecoverSourceEnsembleResult;
  /** The stored outcome before the factory ran (L5: `beam: null`). */
  recoveredWithoutBeam: StoredRecovery;
  /** The section before the factory ran. */
  sectionWithoutBeam: SourceRecoveryProjectSection;
  /** The factory's beam where it released one, otherwise `null`. */
  beam: MomentBeam | null;
  /** Factory refusal reasons where it did not release one. */
  factoryReasons: string[];
  /** The complete section: the stored beam is the factory's beam. */
  section: SourceRecoveryProjectSection;
};

const cache = new Map<string, RecoverySectionSample>();

let verifiedFit = false;

/**
 * The archived fit, re-fitted from its archived plane groups. Done once per
 * process: the stamp the re-fit produces is the one the archive carries, or
 * every record below would be anchored to a fit nobody computed.
 */
function requireReproducedFit(): void {
  if (verifiedFit) return;
  const { campaign, nominalGroups } = recoveryEvidenceSample();
  const refit = fitAggregatedCampaign({
    groups: nominalGroups,
    wavelengthUm: campaign.wavelengthUm,
    zRefMm: campaign.zRefMm,
    source: campaign.source,
    fitWeighting: "ols",
    calibration: ARCHIVE_CALIBRATION,
  });
  if (refit.fingerprint !== campaign.fingerprint) {
    throw new Error(
      `the archived fit does not re-fit to its own stamp: ${refit.fingerprint} instead of ${campaign.fingerprint}`,
    );
  }
  verifiedFit = true;
}

function measuredEnsembleFor(draws: number | "archived"): MeasuredSourceEnsemble {
  const { campaign, nominalGroups, ensemble } = recoveryEvidenceSample();
  if (draws === "archived") return ensemble;
  return generateMeasuredSourceEnsemble({
    fit: campaign,
    groups: nominalGroups,
    calibration: ARCHIVE_CALIBRATION,
    draws,
  });
}

function build(options: RecoverySectionOptions): RecoverySectionSample {
  requireReproducedFit();
  const evidenceSample = recoveryEvidenceSample();
  const fit = evidenceSample.campaign;
  const ensemble = measuredEnsembleFor(options.draws ?? SECTION_FIXTURE_DRAWS);
  const measuredSource: ArchivedMeasuredSource = {
    schemaVersion: "1",
    campaign: fit,
    ensemble,
  };
  const train = stampedTrain(options.train ?? referenceTrainBody(fit));
  const sampling = options.sampling ?? REFERENCE_SAMPLING;
  const axes = options.axes ?? "lab-decoupled";

  const evidence = evidenceSample.evidence;
  const verdict = assessRecoveryAxisModel({ fit, evidence, axesDeclared: axes });
  const model: SourceRecoveryModel = {
    axes,
    status: verdict.status,
    reasons: [...verdict.reasons],
    evidence,
    evidenceDigest: verdict.evidenceDigest,
  };

  const inputIdentity: SourceRecoveryInputIdentity = {
    campaignFingerprint: fit.campaignFingerprint,
    fitFingerprint: fit.fingerprint,
    measuredEnsembleDigest: ensemble.digest,
    measuredCalibrationDigest: ensemble.calibrationDigest ?? null,
    measuredGenerationRecipe: ensemble.generationRecipe ?? null,
  };

  // The head job's order: the nominal back-calculation first, then the
  // ensemble run with both lane-H gates.
  const nominalResult = deembedCampaignFit(fit, train);
  const nominal = nominalResult.ok ? nominalResult.value : null;
  const run = recoverSourceEnsemble(
    { fit, train, ensemble, modelEvidence: evidence, sampling, axesDeclared: axes },
    { assessAxisModel: assessRecoveryAxisModel, assessAperture: assessRecoveryAperture },
  );

  let recoveredWithoutBeam: StoredRecovery;
  let beam: MomentBeam | null = null;
  let factoryReasons: string[] = [];
  if (nominal === null) {
    // The nominal step itself refuses: a refused record with the run's reasons.
    const reasons = run.status === "refused" ? [...run.reasons] : [];
    recoveredWithoutBeam = {
      status: "refused",
      calculationVersion: RECOVERY_CALCULATION_VERSION,
      recoveryDigest: recoveryDigestOf({
        calculationVersion: RECOVERY_CALCULATION_VERSION,
        status: "refused",
        inputIdentity,
        trainFingerprint: train.fingerprint,
        evidenceDigest: model.evidenceDigest,
        sampling,
        reasons,
      }),
      reasons,
      inputIdentity: { ...inputIdentity },
      beam: null,
    };
  } else {
    // A nominal diagnosis keeps its numbers; `uncertainty` is the run's own,
    // or null where the ensemble run refused.
    const uncertainty: RecoveryUncertainty | null = run.status === "calculated" ? run.uncertainty : null;
    const calculated: StoredRecoveryCalculated = {
      status: "calculated",
      calculationVersion: RECOVERY_CALCULATION_VERSION,
      recoveryDigest: recoveryDigestOf({
        calculationVersion: RECOVERY_CALCULATION_VERSION,
        status: "calculated",
        inputIdentity,
        trainFingerprint: train.fingerprint,
        evidenceDigest: model.evidenceDigest,
        sampling,
        tupleIndices: uncertainty === null ? [] : [...uncertainty.tupleIndices],
        momentDigest: uncertainty === null ? null : uncertainty.ensemble.digest,
        calibrationDigest: uncertainty === null ? null : (uncertainty.ensemble.calibrationDigest ?? null),
        conditioning: uncertainty === null ? nominal.conditioning : uncertainty.conditioning,
      }),
      nominal,
      uncertainty,
      beam: null,
    };
    recoveredWithoutBeam = calculated;
    // Stage 5b factory input: the archive and the complete section, beam null (L5).
    const built = createRecoveredMomentBeam({
      measuredSource,
      section: { schemaVersion: "1", train, inputIdentity, model, sampling, recovered: calculated },
      options: { createdAt: SECTION_FIXTURE_CREATED_AT },
    });
    if (built.ok) beam = built.beam;
    else factoryReasons = [...built.reasons];
  }

  const sectionWithoutBeam: SourceRecoveryProjectSection = {
    schemaVersion: "1",
    train,
    inputIdentity,
    model,
    sampling,
    recovered: recoveredWithoutBeam,
  };
  const section: SourceRecoveryProjectSection = {
    ...sectionWithoutBeam,
    recovered: { ...recoveredWithoutBeam, beam } as StoredRecovery,
  };
  return {
    measuredSource,
    fit,
    train,
    sampling,
    model,
    inputIdentity,
    nominal,
    run,
    recoveredWithoutBeam,
    sectionWithoutBeam,
    beam,
    factoryReasons,
    section,
  };
}

/**
 * A fresh deep copy of the real record for these options. The runs happen once
 * per process and option set; the copy is the test's to edit.
 */
export function recoverySectionSample(options: RecoverySectionOptions = {}): RecoverySectionSample {
  const key = JSON.stringify(options);
  let sample = cache.get(key);
  if (sample === undefined) {
    sample = build(options);
    cache.set(key, sample);
  }
  return structuredClone(sample);
}

// ---------------------------------------------------------------------------
// Re-stamping. A test that edits a record and wants to show that ONLY the
// recalculation catches the edit re-stamps every digest a forger can re-stamp
// - with the package recipes, never with a copy of them.
// ---------------------------------------------------------------------------

/** Re-forms both column digests of an ensemble after its columns were edited. */
export function restampEnsemble(ensemble: MeasuredSourceEnsemble): void {
  ensemble.digest = ensembleDigestOf(ensemble);
  ensemble.calibrationDigest = ensembleCalibrationDigestOf(ensemble);
}

/**
 * Re-forms the recovery digest of a section from its current body, and copies
 * it and the recovered column digests into the stored beam's provenance.
 */
export function restampRecovery(section: SourceRecoveryProjectSection): void {
  const recovered = section.recovered;
  if (recovered === null) return;
  if (recovered.status === "refused") {
    recovered.recoveryDigest = recoveryDigestOf({
      calculationVersion: recovered.calculationVersion,
      status: "refused",
      inputIdentity: section.inputIdentity,
      trainFingerprint: section.train.fingerprint,
      evidenceDigest: section.model.evidenceDigest,
      sampling: section.sampling,
      reasons: recovered.reasons,
    });
    return;
  }
  const uncertainty = recovered.uncertainty;
  recovered.recoveryDigest = recoveryDigestOf({
    calculationVersion: recovered.calculationVersion,
    status: "calculated",
    inputIdentity: section.inputIdentity,
    trainFingerprint: section.train.fingerprint,
    evidenceDigest: section.model.evidenceDigest,
    sampling: section.sampling,
    tupleIndices: uncertainty === null ? [] : [...uncertainty.tupleIndices],
    momentDigest: uncertainty === null ? null : uncertainty.ensemble.digest,
    calibrationDigest: uncertainty === null ? null : (uncertainty.ensemble.calibrationDigest ?? null),
    conditioning: uncertainty === null ? recovered.nominal.conditioning : uncertainty.conditioning,
  });
  const provenance = recovered.beam?.provenance;
  if (provenance !== undefined && provenance.schemaVersion === "2" && provenance.plane === "recovered") {
    provenance.recoveryDigest = recovered.recoveryDigest;
    if (uncertainty !== null) {
      provenance.ensembleDigest = uncertainty.ensemble.digest;
      provenance.ensembleCalibrationDigest = uncertainty.ensemble.calibrationDigest ?? "";
    }
  }
}

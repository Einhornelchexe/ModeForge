import { dmath } from '../../core/src/index.ts';
import {
  RECOVERY_PROJECT_SCHEMA_VERSION,
  RECOVERY_SAMPLING_SCHEMA_VERSION,
  type RecoveryAxisDeclaration,
  type SourceRecoveryProjectSection,
  type SourceRecoverySampling,
} from './recovery-contracts.ts';
import type { MeasuredSourceProjectSection } from './project.ts';
import type { MeasurementTrain } from './train.ts';
import { measurementTrainFingerprint } from './train.ts';
import { validateSourceRecovery } from './recovery-project.ts';
import {
  buildRecoveryModelEvidence,
  recoveryRepeatReport,
  type BuildRecoveryModelEvidenceInput,
  type RecoveryRepeatReport,
} from './recovery-evidence.ts';
import { assessRecoveryAxisModel } from './recovery-coupling.ts';

export type RecoveryContractMode = 'prefer-archive' | 'replace-explicitly';
export type FreshRecoveryDeclarations = {
  axesDeclared: RecoveryAxisDeclaration;
  geometryDependence: 'independent' | 'unspecified';
  measurementIndependenceConfirmed: boolean;
};
export type PrepareRecoveryContractInput = {
  measuredSource: MeasuredSourceProjectSection;
  train: MeasurementTrain;
  archivedSection?: unknown;
  fresh?: { evidence: BuildRecoveryModelEvidenceInput; declarations: FreshRecoveryDeclarations };
  mode: RecoveryContractMode;
};

export const RECOVERY_CONTRACT_ARCHIVE_FOREIGN = 'contract-archive-foreign' as const;
export const RECOVERY_CONTRACT_ARCHIVE_DAMAGED = 'contract-archive-damaged' as const;
export const RECOVERY_CONTRACT_TRAIN_CHANGED = 'contract-train-changed' as const;
export const RECOVERY_CONTRACT_FRESH_MISSING = 'contract-fresh-missing' as const;
export const RECOVERY_CONTRACT_EVIDENCE_INVALID = 'contract-evidence-invalid' as const;
export const RECOVERY_CONTRACT_FRESH_INVALID = 'contract-fresh-invalid' as const;

export type RecoveryContractPreparationReason =
  | typeof RECOVERY_CONTRACT_ARCHIVE_FOREIGN
  | typeof RECOVERY_CONTRACT_ARCHIVE_DAMAGED
  | typeof RECOVERY_CONTRACT_TRAIN_CHANGED
  | typeof RECOVERY_CONTRACT_FRESH_MISSING
  | typeof RECOVERY_CONTRACT_EVIDENCE_INVALID
  | typeof RECOVERY_CONTRACT_FRESH_INVALID;

export type PreparedRecoveryContract = {
  origin: 'archive' | 'fresh';
  archive: 'none' | 'reused' | 'foreign' | 'replaced';
  section: SourceRecoveryProjectSection;
  repeats: RecoveryRepeatReport[];
};
export type PrepareRecoveryContractResult =
  | ({ ok: true } & PreparedRecoveryContract)
  | { ok: false; reasons: RecoveryContractPreparationReason[]; errors: string[] };

function isDeterministicSqrtError(error: unknown): error is dmath.DeterministicSqrtError {
  return (
    error instanceof dmath.DeterministicSqrtError ||
    (typeof error === 'object' &&
      error !== null &&
      (error as { code?: unknown }).code === dmath.DETERMINISTIC_SQRT_SEED_OUT_OF_RANGE)
  );
}

type RecordValue = Record<string, unknown>;
function isRecord(value: unknown): value is RecordValue {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Only a different campaign or fit makes an archive foreign; other mismatches belong to this campaign. */
function archiveIsForeign(archivedSection: unknown, measuredSource: MeasuredSourceProjectSection): boolean {
  if (!isRecord(archivedSection)) return false;
  const identity = archivedSection.inputIdentity;
  const campaign = measuredSource.campaign;
  if (!isRecord(identity)) return false;
  return (
    (typeof identity.campaignFingerprint === 'string' && identity.campaignFingerprint !== campaign.campaignFingerprint) ||
    (typeof identity.fitFingerprint === 'string' && identity.fitFingerprint !== campaign.fingerprint)
  );
}

export function prepareRecoveryContract(input: PrepareRecoveryContractInput): PrepareRecoveryContractResult {
  const hasArchive = input.archivedSection !== null && input.archivedSection !== undefined;
  let archive: PreparedRecoveryContract['archive'] = 'none';

  if (input.mode === 'prefer-archive' && hasArchive) {
    const foreign = archiveIsForeign(input.archivedSection, input.measuredSource);
    if (foreign) {
      archive = 'foreign';
      if (!input.fresh) return { ok: false, reasons: [RECOVERY_CONTRACT_ARCHIVE_FOREIGN], errors: [] };
    } else {
      const validated = validateSourceRecovery(input.archivedSection, input.measuredSource);
      if (!validated.ok) {
        return { ok: false, reasons: [RECOVERY_CONTRACT_ARCHIVE_DAMAGED], errors: validated.errors };
      }
      let recomputedTrainFingerprint: string;
      try {
        recomputedTrainFingerprint = measurementTrainFingerprint(input.train);
      } catch (error) {
        if (isDeterministicSqrtError(error)) throw error;
        return { ok: false, reasons: [RECOVERY_CONTRACT_TRAIN_CHANGED], errors: [] };
      }
      if (
        validated.value.train.fingerprint !== recomputedTrainFingerprint ||
        input.train.fingerprint !== recomputedTrainFingerprint
      ) {
        return { ok: false, reasons: [RECOVERY_CONTRACT_TRAIN_CHANGED], errors: [] };
      }
      return {
        ok: true,
        origin: 'archive',
        archive: 'reused',
        section: validated.value,
        repeats: recoveryRepeatReport(
          validated.value.model.evidence,
          input.measuredSource.campaign.includedGroupIds,
        ),
      };
    }
  }

  if (!input.fresh) return { ok: false, reasons: [RECOVERY_CONTRACT_FRESH_MISSING], errors: [] };
  const fresh = input.fresh;
  const built = buildRecoveryModelEvidence(fresh.evidence);
  if (!built.ok) {
    return {
      ok: false,
      reasons: [RECOVERY_CONTRACT_EVIDENCE_INVALID],
      errors: built.errors.map((error) => `${error.code} at ${error.path}`),
    };
  }

  const campaign = input.measuredSource.campaign;
  const ensemble = input.measuredSource.ensemble;
  const evidence = built.evidence;
  const verdict = assessRecoveryAxisModel({
    fit: fresh.evidence.fit,
    evidence,
    axesDeclared: fresh.declarations.axesDeclared,
  });
  const sampling: SourceRecoverySampling = {
    schemaVersion: RECOVERY_SAMPLING_SCHEMA_VERSION,
    geometryDependence: fresh.declarations.geometryDependence,
    measurementIndependenceConfirmed: fresh.declarations.measurementIndependenceConfirmed,
  };
  const section: SourceRecoveryProjectSection = {
    schemaVersion: RECOVERY_PROJECT_SCHEMA_VERSION,
    train: input.train,
    inputIdentity: {
      campaignFingerprint: campaign.campaignFingerprint,
      fitFingerprint: campaign.fingerprint,
      measuredEnsembleDigest: ensemble.digest,
      measuredCalibrationDigest: ensemble.calibrationDigest ?? null,
      measuredGenerationRecipe: ensemble.generationRecipe ?? null,
    },
    model: {
      axes: fresh.declarations.axesDeclared,
      status: verdict.status,
      reasons: [...verdict.reasons],
      evidence,
      evidenceDigest: verdict.evidenceDigest,
    },
    sampling,
    recovered: null,
  };
  const checked = validateSourceRecovery(section, input.measuredSource);
  if (!checked.ok) {
    return { ok: false, reasons: [RECOVERY_CONTRACT_FRESH_INVALID], errors: checked.errors };
  }

  return {
    ok: true,
    origin: 'fresh',
    archive: archive === 'foreign' ? 'foreign' : input.mode === 'replace-explicitly' && hasArchive ? 'replaced' : 'none',
    section: checked.value,
    repeats: built.repeats,
  };
}

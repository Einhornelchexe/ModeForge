import { validateBeamInput } from '../../core/src/index.ts';
import type { BeamInput } from '../../core/src/index.ts';
import type { CausticCampaignFit } from './contracts.ts';
import { outerSurvivorEdges } from './recovery-conditioning.ts';
import { sourceRecoveryCheckReasons, verifySourceRecovery } from './recovery-project.ts';
import {
  RECOVERED_BEAM_NOT_BOUND,
  RECOVERY_CONTEXT_MISSING,
  RECOVERY_RECALCULATION_REQUIRED,
  RECOVERY_RECORD_INVALID,
  RECOVERY_REPLAY_ENSEMBLE_MISMATCH,
  RECOVERY_REPLAY_FIT_MISMATCH,
  RECOVERY_REPLAY_MODEL_MISMATCH,
  RECOVERY_REPLAY_NOMINAL_MISMATCH,
  RECOVERY_REPLAY_OUTCOME_MISMATCH,
  RECOVERY_REPLAY_RELEASE_MISMATCH,
  type CausticProvenanceV2Recovered,
  type CreateRecoveredMomentBeamInput,
  type CreateRecoveredMomentBeamResult,
  type MomentBeam,
  type RecoveryCheckReason,
  type RecoveryEligibilityReason,
} from './recovery-contracts.ts';

// ----------------------------------------------------------------------------
// Recovered Moment Source Factory (Stage 2 / Lane P, stage 5b)
//
// Plan reference: Plan/MESSSTRECKE_RUECKRECHNUNG_PLAN v2.md, Section "Stufe 2",
// and Plan/MESSSTRECKE_RUECKRECHNUNG_STUFE5 v4.md, "5b - Factory und Eingaenge".
//
// Builds a moment beam carrying schemaVersion "2" recovered provenance out of a
// section the validator recalculated.
//
// The input is the whole context and nothing else: the measurement archive and
// the complete section, with `recovered.beam: null` before the factory ran
// (L5). The factory believes neither. It hands both to the validator - the
// same check every reader runs, memo included - and builds only from what that
// check proved:
//
// - the numbers are COPIED from the nominal beam the RECALCULATION produced,
//   not from the stored copy of it; the factory runs no arithmetic of its own;
// - the release is the recalculated one, never a stored claim;
// - every provenance field is read off a checked body: the identity, the
//   evidence product, the archived fit (whose stamp the validator reproduced)
//   and the recalculated ensemble. Power and creation time are the only two a
//   caller may hand over, because neither is part of the calculation.
//
// No recursion: the factory calls the validator, the validator never calls the
// factory. A section that does not pass is refused with the finding's own key -
// a fit stamp that does not reproduce is `fit-unconfirmed`, a model verdict
// that does not reproduce `model-unconfirmed` - and the validator's findings
// travel along as detail.
// ----------------------------------------------------------------------------

/** The moment branch of the core beam union; the recalculated nominal beam is the wider union. */
type MomentBeamShape = Extract<BeamInput, { kind: 'moment' }>;

/**
 * Input of the factory: the frozen `CreateRecoveredMomentBeamInput`, named here
 * for the callers that import it from this module.
 */
export type RecoveredMomentBeamInput = CreateRecoveredMomentBeamInput;

/** The factory's key for each validator key: what the finding means for a source. */
const FACTORY_REASON_OF: Record<RecoveryCheckReason, RecoveryEligibilityReason> = {
  [RECOVERY_RECALCULATION_REQUIRED]: 'recovery-recalculation-required',
  [RECOVERY_REPLAY_FIT_MISMATCH]: 'fit-unconfirmed',
  [RECOVERY_REPLAY_MODEL_MISMATCH]: 'model-unconfirmed',
  [RECOVERY_REPLAY_NOMINAL_MISMATCH]: 'nominal-recovery-mismatch',
  [RECOVERY_REPLAY_ENSEMBLE_MISMATCH]: 'ensemble-recovery-mismatch',
  [RECOVERY_REPLAY_OUTCOME_MISMATCH]: 'outcome-recovery-mismatch',
  [RECOVERY_REPLAY_RELEASE_MISMATCH]: 'release-recovery-mismatch',
  [RECOVERY_CONTEXT_MISSING]: 'recovery-context-missing',
  [RECOVERY_RECORD_INVALID]: 'recovery-record-invalid',
  [RECOVERED_BEAM_NOT_BOUND]: 'recovery-record-invalid',
};

function pushOnce(reasons: RecoveryEligibilityReason[], reason: RecoveryEligibilityReason): void {
  if (!reasons.includes(reason)) reasons.push(reason);
}

/**
 * True when a stored uncertainty's own draw counts put its outer band edges
 * outside the surviving draws - the kernel's rank rule on the same integers
 * (`samplingErrors.nDraws`, `samplingErrors.validCount`). Counts that are not
 * consistent integers name no such cause.
 */
function storedOuterEdgesUnidentified(uncertainty: unknown): boolean {
  const counts = (uncertainty as { samplingErrors?: { nDraws?: unknown; validCount?: unknown } } | null | undefined)
    ?.samplingErrors;
  const nDraws = counts?.nDraws;
  const validCount = counts?.validCount;
  if (typeof nDraws !== 'number' || typeof validCount !== 'number') return false;
  if (!Number.isSafeInteger(nDraws) || !Number.isSafeInteger(validCount) || nDraws <= 0 || validCount < 0 || validCount > nDraws) {
    return false;
  }
  return !outerSurvivorEdges(nDraws, nDraws - validCount).identified;
}

/** The four provenance flags that belong to the archived fit, not to a caller. */
function fitOwnedProvenance(fit: CausticCampaignFit): {
  fitStatusX: 'ready' | 'review';
  fitStatusY: 'ready' | 'review';
  m2CanonicalizedX: boolean;
  m2CanonicalizedY: boolean;
} {
  return {
    fitStatusX: fit.x?.fitStatus === 'ready' ? 'ready' : 'review',
    fitStatusY: fit.y?.fitStatus === 'ready' ? 'ready' : 'review',
    m2CanonicalizedX: fit.x?.m2CanonicalizedNominal === true,
    m2CanonicalizedY: fit.y?.m2CanonicalizedNominal === true,
  };
}

/**
 * Creates a recovered moment beam from a section the validator recalculated.
 *
 * Refuses - with structured reasons, never with a partial beam - when
 * - the archive or the section is missing (`recovery-context-missing`),
 * - the section does not pass the validator: another calculation version
 *   (`recovery-recalculation-required`), a fit that does not reproduce its
 *   stamp (`fit-unconfirmed`), a model verdict that does not reproduce
 *   (`model-unconfirmed`), a nominal outcome, an ensemble, an outcome kind or
 *   a stored release that does not reproduce (`nominal-recovery-mismatch`,
 *   `ensemble-recovery-mismatch`, `outcome-recovery-mismatch`,
 *   `release-recovery-mismatch`), or anything else the validator refuses
 *   (`recovery-record-invalid`),
 * - the section carries no calculated outcome (`recovery-not-calculated`, or
 *   the stored refusal's own reasons),
 * - the recalculated release withholds the source (its own reasons), or the
 *   checked record names a cause: clipped optic, blocked conditioning, a
 *   missing or blocked ensemble, a coupling model that is not the declared
 *   uncoupled one.
 */
export function createRecoveredMomentBeam(input: RecoveredMomentBeamInput): CreateRecoveredMomentBeamResult {
  if (
    input === null ||
    typeof input !== 'object' ||
    input.measuredSource === undefined ||
    input.measuredSource === null ||
    input.section === undefined ||
    input.section === null
  ) {
    return {
      ok: false,
      reasons: ['recovery-context-missing'],
      errors: [
        `${RECOVERY_CONTEXT_MISSING}: the factory needs the measurement archive and the complete sourceRecovery section`,
      ],
    };
  }
  const options = input.options ?? {};

  // 0. The one check: the validator, with its memo. Nothing below reads a part
  //    of the section or the archive this call did not prove.
  const verified = verifySourceRecovery(input.section, input.measuredSource);
  if (!verified.ok) {
    const reasons: RecoveryEligibilityReason[] = [];
    for (const key of sourceRecoveryCheckReasons(verified.errors)) pushOnce(reasons, FACTORY_REASON_OF[key]);
    return { ok: false, reasons, errors: [...verified.errors] };
  }
  const { section, archive } = verified;
  const calculated = section.recovered;

  // 1. Without a calculated outcome there is nothing to build from. A refused
  //    outcome answers with its own - recalculated - reasons.
  if (calculated === null) {
    return { ok: false, reasons: ['recovery-not-calculated'] };
  }
  if (calculated.status !== 'calculated') {
    return {
      ok: false,
      reasons: calculated.reasons.length > 0 ? [...calculated.reasons] : ['conditioning-blocked'],
    };
  }

  const reasons: RecoveryEligibilityReason[] = [];

  // 2. Aperture: a clipped optic cannot produce a lossless source.
  if (calculated.nominal.aperture?.status === 'clipped') {
    pushOnce(reasons, 'aperture-clipped');
  }

  // 3. Conditioning. Only a blocked STAGE carries `conditioning-blocked`. A bare
  //    `adoptableAsSource === false` withholds the source all the same; it
  //    names only what the record itself proves: outer band edges the
  //    surviving draws do not reach, or draws the measurement optic clipped.
  //    The recalculated release below names the rest.
  const uncertainty = calculated.uncertainty;
  let withheldByConditioning = false;
  const conditioningVerdict = (conditioning: { stage?: string; adoptableAsSource?: boolean } | undefined): void => {
    if (conditioning?.stage === 'blocked-as-source') {
      pushOnce(reasons, 'conditioning-blocked');
    } else if (conditioning?.adoptableAsSource === false) {
      withheldByConditioning = true;
      if (storedOuterEdgesUnidentified(uncertainty)) pushOnce(reasons, 'conditioning-edges-unidentified');
      if ((uncertainty?.rejectionsByReason?.['aperture-clipped'] ?? 0) > 0) pushOnce(reasons, 'aperture-clipped');
    }
  };
  conditioningVerdict(calculated.nominal.conditioning);

  // 4. Ensemble: an active recovered source requires a verified, unblocked
  //    ensemble with its drawn calibration.
  if (uncertainty === null) {
    pushOnce(reasons, 'ensemble-unverified');
  } else {
    const ensemble = uncertainty.ensemble;
    if (ensemble.uncertaintyStatus === 'blocked') pushOnce(reasons, 'ensemble-unverified');
    if (typeof ensemble.calibrationDigest !== 'string' || ensemble.calibrationDigest.length === 0) {
      pushOnce(reasons, 'ensemble-unverified');
    }
    conditioningVerdict(uncertainty.conditioning);
  }

  // 5. Coupling model: without a declared, evidence-backed uncoupled-axes model
  //    there is no source - an unclarified coupling is a refusal, not a default.
  //    The verdict itself was recalculated by the validator.
  const model = section.model;
  if (model.status === 'coupled') pushOnce(reasons, 'coupled-source-unsupported');
  if (model.status === 'undetermined') pushOnce(reasons, 'coupling-evidence-unavailable');
  if (model.status !== 'compatible-assumption' || model.axes !== 'lab-decoupled') {
    pushOnce(reasons, 'model-unconfirmed');
  }

  // 6. The recalculated release under the section's declared axes.
  const release = verified.eligibility;
  if (release === null || !release.allowed) {
    for (const reason of release?.reasons ?? []) pushOnce(reasons, reason);
  }

  // 7. The recalculated nominal outcome must carry a moment beam.
  const recalculated = verified.nominalBeam;
  const nominalBeam: MomentBeamShape | null =
    recalculated !== null && recalculated.kind === 'moment' ? recalculated : null;
  if (nominalBeam === null) pushOnce(reasons, 'invalid-beam');

  const released = release !== null && release.allowed;
  if (reasons.length > 0 || withheldByConditioning || !released || nominalBeam === null || uncertainty === null) {
    // A release that withholds the source without a nameable cause is refused
    // with the causes it has - possibly none - never with an invented one.
    return { ok: false, reasons: reasons.length > 0 || withheldByConditioning || !released ? reasons : ['invalid-beam'] };
  }

  const ensemble = uncertainty.ensemble;
  // Every flag below comes from a body the validator checked: the identity,
  // the product of the re-digested evidence, the four fit verdicts of a fit
  // that reproduced its own stamp and is the fit the identity names.
  const fitOwned = fitOwnedProvenance(archive.campaign);
  const provenance: CausticProvenanceV2Recovered = {
    schemaVersion: '2',
    plane: 'recovered',
    campaignFingerprint: section.inputIdentity.campaignFingerprint,
    fitFingerprint: section.inputIdentity.fitFingerprint,
    ensembleDigest: ensemble.digest,
    ensembleCalibrationDigest: ensemble.calibrationDigest as string,
    zRefMm: 0,
    trainFingerprint: calculated.nominal.trainFingerprint,
    recoveryDigest: calculated.recoveryDigest,
    source: model.evidence.source,
    fitStatusX: fitOwned.fitStatusX,
    fitStatusY: fitOwned.fitStatusY,
    uncertaintyStatus: ensemble.uncertaintyStatus === 'complete' ? 'complete' : 'review',
    m2CanonicalizedX: fitOwned.m2CanonicalizedX,
    m2CanonicalizedY: fitOwned.m2CanonicalizedY,
    createdAt: options.createdAt ?? new Date().toISOString(),
  };

  const powerW = options.powerW !== undefined ? options.powerW : nominalBeam.powerW;

  const beam: MomentBeam = {
    kind: 'moment',
    wavelengthUm: nominalBeam.wavelengthUm,
    d4SigmaDiameterXmm: nominalBeam.d4SigmaDiameterXmm,
    d4SigmaDiameterYmm: nominalBeam.d4SigmaDiameterYmm,
    waistPositionXmm: nominalBeam.waistPositionXmm,
    waistPositionYmm: nominalBeam.waistPositionYmm,
    m2x: nominalBeam.m2x,
    m2y: nominalBeam.m2y,
    ...(powerW !== undefined ? { powerW } : {}),
    provenance,
  };

  const validation = validateBeamInput(beam as BeamInput);
  if (!validation.ok) {
    return { ok: false, reasons: ['invalid-beam'] };
  }

  return { ok: true, beam };
}

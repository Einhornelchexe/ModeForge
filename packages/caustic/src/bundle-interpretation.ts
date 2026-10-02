import type { ModeForgeProject, SimulationWarning, ValidationResult } from '../../core/src/index.ts';
import type { CausticCampaignFit, MeasuredSourceEnsemble } from './contracts.ts';
import type {
  BundleInterpretationMode,
  InterpretCausticBundleInput,
  InterpretCausticBundleResult,
  MomentBeam,
  ProjectParserFn,
  RecoverSourceEnsembleEligibility,
  RecoveryCheckReason,
  SourceRecoveryProjectSection,
} from './recovery-contracts.ts';
import {
  CAUSTIC_SOURCE_AT_MEASUREMENT_PLANE,
  CAUSTIC_TRAIN_APERTURE_RISK,
  CAUSTIC_TRAIN_CONDITIONING,
  CAUSTIC_TRAIN_CONDITIONING_PROBE,
  CAUSTIC_TRAIN_SOURCE_REFUSED,
  RECOVERED_BEAM_NOT_BOUND,
  RECOVERY_CONTEXT_MISSING,
  RECOVERY_REASON_COUPLED_SOURCE_UNSUPPORTED,
  RECOVERY_REASON_COUPLING_EVIDENCE_UNAVAILABLE,
  RECOVERY_RECALCULATION_REQUIRED,
} from './recovery-contracts.ts';
import { TRAIN_BUNDLE_PATH, verifyTrainBundleEquivalence } from './recovery-bundle.ts';
import { outerSurvivorEdges } from './recovery-conditioning.ts';
import {
  checkRecoveredBeamBinding,
  sourceRecoveryCheckReasons,
  validateSourceRecovery,
} from './recovery-project.ts';
import { isConditioningSourceRefusal } from './recovery-warnings.ts';
import { createMeasuredMomentBeam } from './source.ts';
import { type MeasurementTrain, validateMeasurementTrain } from './train.ts';

// ============================================================================
// Caustic Bundle Interpretation (Stage 4 - Lane B)
//
// Plan reference: Plan/MESSSTRECKE_RUECKRECHNUNG_PLAN v2.md, Section "Stufe 4",
// "Gespeicherte Datei im Strahlengang laden — zwingendes Endprodukt" and
// package boundaries table entry `interpretCausticBundle`.
//
// Interprets an opened bundle ZIP archive in either 'beamline-source' mode
// (loading a back-calculated source into an existing beamline) or 'caustic-tab'
// mode (restoring campaign, groups, fit, ensemble, and train).
//
// Rule R-04 is strictly enforced: an uncertified or conditioning-blocked
// recovery is NEVER activated as a source. It produces a confirmation-required
// measured-plane offer ('measured-offer') with plane warnings, preventing silent
// substitution. An H-03 model block refuses source adoption altogether.
//
// Three rules keep "an honest no instead of a quiet workaround" true HERE, at
// the one place a saved file turns back into a live source:
//
// 1. A measurement archive that is present but cannot be handed off is named
//    and refused. It is never replaced by whatever beam the project happens to
//    carry: that beam may be a different laser at a different wavelength, and
//    calling it "the source at the measurement plane" would be a lie the
//    confirmation dialog cannot correct.
// 2. Activating a stored recovery runs the SAME check an already-active
//    recovered beam goes through on import. This file is an activation path,
//    so the stored beam is bound three-place - `checkRecoveredBeamBinding(beam,
//    section, measuredSource)`, which recalculates the section through the
//    validator - before anything of the record is read, and a record without
//    a stored beam is validated all the same. A section that was inert inside
//    the file must not become live unchecked, whatever parser was injected.
// 3. Both modes refuse atomically. A member that is present but broken, and
//    two copies of the measurement train that contradict each other, are
//    findings in the campaign mode exactly as they are in the source mode.
//
// The refusal CODE names one cause only. `CAUSTIC_TRAIN_SOURCE_REFUSED` means
// "the conditioning assessment does not release the source" - never "some
// adoption was blocked". A model rejection, an uncertified record and a pure
// release verdict therefore keep their own reason keys and carry no
// conditioning code at all.
// ============================================================================

const textDecoder = new TextDecoder();

/**
 * The file carries a measurement archive that cannot be handed off as a source
 * (a blocked axis fit, a blocked uncertainty ensemble, an unusable record).
 */
const REASON_MEASUREMENT_ARCHIVE_REFUSED = 'measurement-archive-refused';

/** The file carries no beam that could be offered at the measurement plane. */
const REASON_MEASURED_BEAM_UNAVAILABLE = 'measured-beam-unavailable';

/** The stored recovery record does not pass the project validator. */
const REASON_RECOVERY_RECORD_INVALID = 'recovery-record-invalid';

/** The stored recovered beam is not the one the stored recovery produced. */
const REASON_RECOVERED_BEAM_NOT_BOUND = 'recovered-beam-not-bound';

/**
 * The stored recovery withholds the source but its record names no reason
 * (review Sol 6, 2026-09-25). The refusal stands; what it may not do is borrow
 * `conditioning-blocked`, a cause only a blocked conditioning stage
 * substantiates. A record without a reason is reported as exactly that.
 */
const REASON_RECOVERY_REASON_UNSTATED = 'recovery-reason-unstated';

/**
 * The one general refusal text of `CAUSTIC_TRAIN_SOURCE_REFUSED`. It names the
 * conditioning assessment, because that is the only cause the code is raised
 * for, and it repeats the English copy of `recovery-warnings.ts` on purpose:
 * bundle interpretation renders English without a language channel.
 */
const SOURCE_REFUSED_MESSAGE_EN =
  'The recovered beam cannot be adopted as a source because the conditioning assessment does not release it. The measured M² value remains available.';

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * The machine-readable lead of a project parser's refusal - the SAME keys the
 * interpretation's own check puts in front (`storedRecoveryRefusal`), so a
 * caller sees one answer whichever parser was injected.
 *
 * The API parser labels what its source check found: `recovered beam binding: `
 * for a beam that is not the checked record's own (`recovered-beam-not-bound`);
 * `sourceRecovery: ` or `measuredSource: ` for a finding of the section
 * validator, read by its replay key where it starts with one and as
 * `recovery-record-invalid` otherwise; `recovery-context-missing: ` for a
 * missing archive or section. A finding without such a label - the project's
 * own structure, say - is no recovery finding and contributes no key: nothing
 * is guessed, and a parser refusal that names none keeps its findings only.
 */
function parserRecoveryLead(errors: readonly string[]): string[] {
  const keys: RecoveryCheckReason[] = [];
  const push = (key: RecoveryCheckReason): void => {
    if (!keys.includes(key)) keys.push(key);
  };
  const sectionFindings: string[] = [];
  for (const error of errors) {
    if (error.startsWith('recovered beam binding: ')) {
      push(RECOVERED_BEAM_NOT_BOUND);
      continue;
    }
    const unlabelled = error.startsWith('sourceRecovery: ') ? error.slice('sourceRecovery: '.length) : error;
    if (unlabelled.startsWith(`${RECOVERY_CONTEXT_MISSING}: `)) {
      push(RECOVERY_CONTEXT_MISSING);
    } else if (error.startsWith('sourceRecovery: ') || error.startsWith('measuredSource: ')) {
      sectionFindings.push(unlabelled);
    }
  }
  for (const key of sourceRecoveryCheckReasons(sectionFindings)) push(key);
  return keys.length === 0 ? [] : recoveryRefusalLead(keys);
}

type StoredRecoveryCheck =
  | {
      ok: true;
      section: SourceRecoveryProjectSection;
      eligibility: RecoverSourceEnsembleEligibility | null;
      /** True when a stored source beam was bound three-place in this check. */
      beamBound: boolean;
    }
  | { ok: false; reasons: string[] };

/**
 * The refusal of a record that did not pass: its machine-readable keys first,
 * then the findings as detail. A record of another calculation version is not
 * called invalid (M2) - it leads with `recovery-recalculation-required` - and a
 * beam that is not the checked record's own leads with its own key; every other
 * finding keeps the long-standing `recovery-record-invalid` in front of the
 * specific replay keys.
 */
function storedRecoveryRefusal(keys: readonly RecoveryCheckReason[], errors: readonly string[]): string[] {
  return [...recoveryRefusalLead(keys), ...errors];
}

/** The keys in front of a refusal (see `storedRecoveryRefusal`); shared by both parser paths. */
function recoveryRefusalLead(keys: readonly RecoveryCheckReason[]): string[] {
  return keys.includes(RECOVERY_RECALCULATION_REQUIRED) ||
    keys.includes(RECOVERED_BEAM_NOT_BOUND) ||
    keys.includes(RECOVERY_CONTEXT_MISSING)
    ? [...keys]
    : [REASON_RECOVERY_RECORD_INVALID, ...keys.filter((key) => key !== REASON_RECOVERY_RECORD_INVALID)];
}

/**
 * The one check of a stored recovery record (stage 5b).
 *
 * With a stored source beam it is the three-place binding of that beam -
 * `checkRecoveredBeamBinding(beam, section, measuredSource)` - which runs the
 * validator itself; without one it is `validateSourceRecovery`. Either way the
 * section is recalculated through the validator's content memo, exactly once,
 * and what comes back is the checked section and the RECALCULATED release.
 */
function checkStoredRecovery(section: unknown, measuredSource: unknown): StoredRecoveryCheck {
  if (measuredSource === undefined || measuredSource === null) {
    // A record without the archive it is anchored to cannot be recalculated;
    // that is named, not reported as a broken archive.
    return {
      ok: false,
      reasons: [
        RECOVERY_CONTEXT_MISSING,
        `${RECOVERY_CONTEXT_MISSING}: the file carries a recovery record but not the measurement archive it is anchored to`,
      ],
    };
  }
  const recovered = isRecord(section) && isRecord(section.recovered) ? section.recovered : null;
  const storedBeam =
    recovered !== null && recovered.status === 'calculated' && isRecord(recovered.beam) ? recovered.beam : null;
  if (storedBeam !== null) {
    const bound = checkRecoveredBeamBinding(storedBeam, section, measuredSource);
    if (!bound.ok) return { ok: false, reasons: storedRecoveryRefusal(bound.reasons, bound.errors) };
    return { ok: true, section: bound.section, eligibility: bound.eligibility, beamBound: true };
  }
  const validated = validateSourceRecovery(section, measuredSource);
  if (!validated.ok) {
    return { ok: false, reasons: storedRecoveryRefusal(sourceRecoveryCheckReasons(validated.errors), validated.errors) };
  }
  return { ok: true, section: validated.value, eligibility: validated.eligibility ?? null, beamBound: false };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Invoke the injected project parser safely, supporting functions that take
 * raw JSON string (such as parseProjectJson) or pre-parsed objects.
 */
function invokeProjectParser(
  parseProject: ProjectParserFn,
  text: string,
  json: unknown,
): ValidationResult<ModeForgeProject> {
  try {
    const fromText = parseProject(text);
    if (fromText && typeof fromText === 'object' && 'ok' in fromText && fromText.ok) {
      return fromText;
    }
    // If fromText returned errors, check whether the parser expected an object.
    const fromJson = parseProject(json);
    if (fromJson && typeof fromJson === 'object' && 'ok' in fromJson && fromJson.ok) {
      return fromJson;
    }
    return fromText && typeof fromText === 'object' && 'ok' in fromText ? fromText : fromJson;
  } catch {
    return parseProject(json);
  }
}

function createWarning(
  code: string,
  message: string,
  severity: 'info' | 'warning' | 'error' = 'warning',
): SimulationWarning {
  return {
    severity,
    code: code as unknown as import('../../core/src/index.ts').SimulationWarningCode,
    message,
  };
}

/** The beam at the measurement reference plane, or a named refusal. */
type MeasuredBeamOutcome =
  | { ok: true; beam: MomentBeam }
  | { ok: false; reasons: string[] };

/**
 * The saved optical power.
 *
 * Power is not part of the caustic fit - it is stated by the operator and
 * stored on the beam - so rebuilding the beam from the archive drops it unless
 * it is carried over by hand. A source that arrives at 0 W where 7.25 W were
 * saved is a silently different beam for every intensity the beamline reports.
 */
function storedPowerW(project: ModeForgeProject): number | undefined {
  const power = (project.beam as { powerW?: unknown } | undefined)?.powerW;
  return typeof power === 'number' && Number.isFinite(power) ? power : undefined;
}

/**
 * Rebuild the moment beam defined at the measurement reference plane.
 *
 * The archive decides. Where `measuredSource` carries a campaign, the factory's
 * verdict on it is FINAL: a blocked axis fit or a blocked uncertainty ensemble
 * is a refusal by name, never a reason to reach for `project.beam` instead.
 * That fallback used to hand the operator an unrelated beam - a different
 * wavelength, a different waist - under the label "source at the measurement
 * plane", which is the one claim this offer exists to make truthfully.
 *
 * Only a file WITHOUT an archive is read from its own beam, which is then the
 * saved beam itself and not a substitute for anything.
 */
function extractMeasuredBeam(project: ModeForgeProject): MeasuredBeamOutcome {
  const powerW = storedPowerW(project);

  if (
    isRecord(project.measuredSource) &&
    isRecord((project.measuredSource as { campaign?: unknown }).campaign)
  ) {
    const campaignFit = (project.measuredSource as { campaign: CausticCampaignFit }).campaign;
    const ensemble = (project.measuredSource as { ensemble?: MeasuredSourceEnsemble }).ensemble;
    try {
      return {
        ok: true,
        beam: createMeasuredMomentBeam(campaignFit, {
          ensemble,
          ...(powerW !== undefined ? { powerW } : {}),
        }) as MomentBeam,
      };
    } catch (error) {
      return {
        ok: false,
        reasons: [REASON_MEASUREMENT_ARCHIVE_REFUSED, `measuredSource.campaign: ${describeError(error)}`],
      };
    }
  }

  if (project.beam && project.beam.kind === 'moment') {
    const existing = project.beam as MomentBeam;
    return {
      ok: true,
      beam: {
        ...existing,
        waistPositionXmm: existing.waistPositionXmm,
        waistPositionYmm: existing.waistPositionYmm,
        provenance: existing.provenance
          ? ({
              ...existing.provenance,
              schemaVersion: '1',
              zRefMm: (existing.provenance as { zRefMm?: number }).zRefMm ?? 0,
            } as any)
          : undefined,
      },
    };
  }

  if (project.beam && project.beam.kind === 'elliptical-gaussian') {
    const eg = project.beam;
    return {
      ok: true,
      beam: {
        kind: 'moment',
        wavelengthUm: eg.wavelengthUm,
        d4SigmaDiameterXmm: 2 * eg.waistRadiusXmm,
        d4SigmaDiameterYmm: 2 * eg.waistRadiusYmm,
        waistPositionXmm: eg.waistPositionXmm,
        waistPositionYmm: eg.waistPositionYmm,
        m2x: eg.m2x ?? 1,
        m2y: eg.m2y ?? 1,
        powerW: eg.powerW,
      },
    };
  }

  if (project.beam && project.beam.kind === 'gaussian') {
    const g = project.beam;
    return {
      ok: true,
      beam: {
        kind: 'moment',
        wavelengthUm: g.wavelengthUm,
        d4SigmaDiameterXmm: 2 * g.waistRadiusMm,
        d4SigmaDiameterYmm: 2 * g.waistRadiusMm,
        waistPositionXmm: g.waistPositionMm,
        waistPositionYmm: g.waistPositionMm,
        m2x: g.m2 ?? 1,
        m2y: g.m2 ?? 1,
        powerW: g.powerW,
      },
    };
  }

  // Every beam kind of the contract is handled above, so this is a file with
  // no usable beam at all. Inventing a round 1 mm beam for it published a
  // number nobody measured.
  return { ok: false, reasons: [REASON_MEASURED_BEAM_UNAVAILABLE] };
}

/**
 * Interpret an opened caustic bundle.
 *
 * Enforces:
 * - Declared binary attachments are not parsed as JSON.
 * - Known required JSON payloads must parse and validate; a member that is
 *   present but broken is refused, in either mode.
 * - train.json and project.sourceRecovery.train must be semantically
 *   equivalent, in either mode.
 * - beamline-source returns no beamline field.
 * - R-04: condition block yields measured-offer, never source-ready.
 * - H-03: model coupling block refuses source adoption.
 * - A recovery record is recalculated before any of its statements is read,
 *   and only becomes active after the three-place `checkRecoveredBeamBinding`
 *   has bound its stored beam.
 * - A present measurement archive that the source factory refuses is refused
 *   by name; no other beam stands in for it.
 * - `CAUSTIC_TRAIN_SOURCE_REFUSED` is raised only for a substantiated
 *   conditioning block, and travels with its own `reasons` list.
 */
export function interpretCausticBundle(
  input: InterpretCausticBundleInput,
): InterpretCausticBundleResult {
  if (!isRecord(input.opened)) {
    return { status: 'refused', reasons: ['bundle input must be an object'], warnings: [] };
  }
  const opened = input.opened as { manifest?: unknown; files?: unknown };
  if (!isRecord(opened.manifest) || !(opened.files instanceof Map)) {
    return { status: 'refused', reasons: ['bundle is missing a valid manifest or files map'], warnings: [] };
  }
  const files = opened.files as Map<string, Uint8Array>;

  if (input.mode === 'beamline-source') {
    return interpretForBeamlineSource(files, input.parseProject);
  }
  if (input.mode === 'caustic-tab') {
    return interpretForCausticTab(files, input.parseProject);
  }

  return { status: 'refused', reasons: [`unknown bundle interpretation mode: ${input.mode}`], warnings: [] };
}

/**
 * True when a stored recovery's own draw counts put its outer band edges
 * outside the surviving draws - the kernel's rank rule on the same integers
 * (`samplingErrors.nDraws`, `samplingErrors.validCount`). A record whose counts
 * are not stated as consistent integers names no such cause.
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

function interpretForBeamlineSource(
  files: Map<string, Uint8Array>,
  parseProject: ProjectParserFn,
): InterpretCausticBundleResult {
  const projectBytes = files.get('project.json');
  if (!projectBytes) {
    return { status: 'refused', reasons: ['bundle is missing project.json'], warnings: [] };
  }

  const projectText = textDecoder.decode(projectBytes);
  let projectJson: unknown;
  try {
    projectJson = JSON.parse(projectText);
  } catch {
    return { status: 'refused', reasons: ['bundle project.json is not valid JSON'], warnings: [] };
  }

  const projectValidation = invokeProjectParser(parseProject, projectText, projectJson);
  if (!projectValidation.ok) {
    // A parser that checks the recovery record (the API's does, stage 5b) names
    // its replay findings by key inside its messages; the keys lead, so a caller
    // can render them - a record of another calculation version as exactly that.
    return {
      status: 'refused',
      reasons: [...parserRecoveryLead(projectValidation.errors), ...projectValidation.errors],
      warnings: [],
    };
  }
  const project = projectValidation.value as ModeForgeProject & {
    sourceRecovery?: SourceRecoveryProjectSection;
  };

  const trainBytes = files.get(TRAIN_BUNDLE_PATH);
  let bundleTrain: MeasurementTrain | null = null;

  if (trainBytes) {
    const trainText = textDecoder.decode(trainBytes);
    let trainJson: unknown;
    try {
      trainJson = JSON.parse(trainText);
    } catch {
      return { status: 'refused', reasons: ['bundle train.json is not valid JSON'], warnings: [] };
    }
    const trainValidation = validateMeasurementTrain(trainJson);
    if (!trainValidation.ok) {
      return { status: 'refused', reasons: trainValidation.errors, warnings: [] };
    }
    bundleTrain = trainValidation.value;
  }

  // Compare train presence and consistency
  if (bundleTrain && !project.sourceRecovery) {
    return {
      status: 'refused',
      reasons: ['train.json is present in bundle but project.json is missing sourceRecovery section'],
      warnings: [],
    };
  }
  if (!bundleTrain && project.sourceRecovery) {
    return {
      status: 'refused',
      reasons: ['project carries sourceRecovery but bundle is missing train.json'],
      warnings: [],
    };
  }

  // Case: Legacy bundle with no train and no recovery
  if (!bundleTrain && !project.sourceRecovery) {
    const measured = extractMeasuredBeam(project);
    if (!measured.ok) {
      return { status: 'refused', reasons: measured.reasons, warnings: [] };
    }
    return {
      status: 'measured-offer',
      beam: measured.beam,
      measuredSource: project.measuredSource ?? null,
      warnings: [
        createWarning(
          CAUSTIC_SOURCE_AT_MEASUREMENT_PLANE,
          'This beam is defined at the measurement plane. It has not been back-calculated through the measurement optic.',
          'warning',
        ),
      ],
      reasons: ['missing-train'],
    };
  }

  // Both train.json and project.sourceRecovery exist: verify strict equivalence
  const equivalence = verifyTrainBundleEquivalence(bundleTrain!, project.sourceRecovery!.train);
  if (!equivalence.ok) {
    return {
      status: 'refused',
      reasons: equivalence.reasons,
      warnings: [],
    };
  }

  // Stage 5b: this is the activation path, also for a record that was inert in
  // the file - a measured beam active, the recovery carried along - and that no
  // project parser has to have looked at. So the record is checked, which now
  // means RECALCULATED, before a single statement of it is read: its model
  // verdict, its conditioning and its release below come from the checked
  // record and the recalculated release, never from what the file claims.
  // One check per record (no second validation hidden behind the binding):
  // with a stored source beam it is the three-place binding of that beam, which
  // runs the validator itself; without one it is the validator.
  const checked = checkStoredRecovery(project.sourceRecovery, project.measuredSource);
  if (!checked.ok) {
    return { status: 'refused', reasons: checked.reasons, warnings: [] };
  }
  const recoverySection = checked.section;
  const recalculatedRelease = checked.eligibility;

  // Evaluate H-03 axis model gating
  const model = recoverySection.model;
  if (model) {
    const isCoupled =
      model.status === 'coupled' ||
      model.status === 'undetermined' ||
      (Array.isArray(model.reasons) &&
        (model.reasons.includes(RECOVERY_REASON_COUPLED_SOURCE_UNSUPPORTED) ||
          model.reasons.includes(RECOVERY_REASON_COUPLING_EVIDENCE_UNAVAILABLE)));

    if (isCoupled) {
      const reasons =
        Array.isArray(model.reasons) && model.reasons.length > 0
          ? model.reasons
          : [RECOVERY_REASON_COUPLED_SOURCE_UNSUPPORTED];
      // A model rejection is not a conditioning block: the conditioning
      // assessment never released anything here, so the conditioning refusal
      // code would name a cause that does not exist. The refusal reaches the
      // caller as the reason keys above and carries no recovery warning.
      return {
        status: 'refused',
        reasons,
        warnings: [],
      };
    }
  }

  // Evaluate recovery calculation outcome and condition gate (R-04)
  const recovered = recoverySection.recovered;
  let conditionBlocked = false;
  let nominalOnly = false;
  let edgesUnidentified = false;
  const refusalReasons: string[] = [];

  if (recovered === null) {
    conditionBlocked = true;
    refusalReasons.push('recovery-not-calculated');
  } else if (recovered.status === 'refused') {
    conditionBlocked = true;
    refusalReasons.push(...recovered.reasons);
  } else {
    // status: 'calculated'
    if (recovered.uncertainty === null) {
      nominalOnly = true;
      refusalReasons.push('nominal-only');
    }
    if (recovered.beam === null) {
      conditionBlocked = true;
      refusalReasons.push('beam-unavailable');
    }
    // Only a blocked STAGE is a conditioning block and carries that key. A bare
    // `adoptableAsSource === false` is a verdict that also carries refusals the
    // conditioning never made (an outer gate, a clipping draw): it keeps the
    // source inactive and names no cause of its own. The one further
    // conditioning refusal - outer band edges the surviving draws do not reach
    // - is read off the record's own integer draw counts with the kernel's rank
    // rule and named by its own key.
    const stageBlocked =
      recovered.nominal?.conditioning?.stage === 'blocked-as-source' ||
      recovered.uncertainty?.conditioning?.stage === 'blocked-as-source';
    const notAdoptable =
      recovered.nominal?.conditioning?.adoptableAsSource === false ||
      recovered.uncertainty?.conditioning?.adoptableAsSource === false;
    if (stageBlocked) {
      conditionBlocked = true;
      refusalReasons.push('conditioning-blocked');
    } else if (notAdoptable) {
      conditionBlocked = true;
      if (storedOuterEdgesUnidentified(recovered.uncertainty)) {
        edgesUnidentified = true;
        refusalReasons.push('conditioning-edges-unidentified');
      }
    }
    // The release is the one the validator RECALCULATED (stage 5b); a record
    // carries no release of its own that could be believed.
    if (recalculatedRelease !== null && !recalculatedRelease.allowed) {
      conditionBlocked = true;
      // A verdict without reasons names none here; the fallback below reports
      // a record that states no reason at all as exactly that.
      for (const reason of recalculatedRelease.reasons) {
        if (!refusalReasons.includes(reason)) refusalReasons.push(reason);
      }
    }
  }
  // Every reason above is read off the record. A record that withholds the
  // source and states none keeps the refusal and is named for what it is,
  // never for a conditioning block nobody established.
  const statedRefusalReasons =
    refusalReasons.length > 0 ? refusalReasons : [REASON_RECOVERY_REASON_UNSTATED];

  // The refusal CODE means one thing: the conditioning assessment does not
  // release the source. A substantiated block is a blocked stage or a named
  // conditioning reason in the release verdict; the bare verdicts
  // (`adoptableAsSource === false`, `eligibility.allowed === false`) also carry
  // model rejections, missing declarations and the like, and those keep their
  // own reason keys without borrowing this code.
  const eligibilityReasons =
    recalculatedRelease !== null && !recalculatedRelease.allowed ? recalculatedRelease.reasons : [];
  const conditioningRecord = recovered as
    | {
        nominal?: { conditioning?: { stage?: string } };
        uncertainty?: { conditioning?: { stage?: string } };
      }
    | null;
  const conditioningBlocked =
    recovered !== null && recovered.status !== 'refused'
      ? conditioningRecord?.nominal?.conditioning?.stage === 'blocked-as-source' ||
        conditioningRecord?.uncertainty?.conditioning?.stage === 'blocked-as-source' ||
        edgesUnidentified ||
        isConditioningSourceRefusal(eligibilityReasons)
      : recovered === null
        ? false
        : isConditioningSourceRefusal(recovered.reasons);

  if (conditionBlocked || nominalOnly) {
    // R-04: NEVER activate recovered beam on condition block or nominal-only.
    // Offer measured-plane beam with explicit confirmation requirement and plane warning.
    const sourceRefusedWarnings: SimulationWarning[] = conditioningBlocked
      ? [createWarning(CAUSTIC_TRAIN_SOURCE_REFUSED, SOURCE_REFUSED_MESSAGE_EN, 'error')]
      : [];
    const measured = extractMeasuredBeam(project);
    if (!measured.ok) {
      // Both facts are true and both are stated: the back-calculation is
      // blocked AND the measurement plane has nothing to fall back on.
      return {
        status: 'refused',
        reasons: [...statedRefusalReasons, ...measured.reasons],
        warnings: sourceRefusedWarnings,
      };
    }
    return {
      status: 'measured-offer',
      beam: measured.beam,
      measuredSource: project.measuredSource ?? null,
      warnings: [
        ...sourceRefusedWarnings,
        createWarning(
          CAUSTIC_SOURCE_AT_MEASUREMENT_PLANE,
          'This beam is defined at the measurement plane. It has not been back-calculated through the measurement optic.',
          'warning',
        ),
      ],
      reasons: statedRefusalReasons,
    };
  }

  // Certified recovery: prepare source-ready outcome without beamline field
  const calc = recovered as {
    nominal?: { conditioning?: { stage?: string; probeUsed?: boolean; probeMm?: number }; aperture?: { status?: string } };
    uncertainty?: { conditioning?: { stage?: string; probeUsed?: boolean; probeMm?: number } };
    beam: MomentBeam;
  };

  // This is the line that makes the record live, and the beam it activates is
  // the stored one. That beam was bound at the top - three-place, against the
  // section and the measurement archive, the section recalculated in the same
  // call - before anything of the record was read. A stored beam that reached
  // this line without that binding would be a source nobody checked, so it is
  // refused by name rather than activated (it cannot happen: a stored beam
  // always takes the binding path).
  if (!checked.beamBound) {
    return {
      status: 'refused',
      reasons: [REASON_RECOVERED_BEAM_NOT_BOUND],
      warnings: [],
    };
  }

  const warnings: SimulationWarning[] = [];
  const conditioningStage = calc.uncertainty?.conditioning?.stage ?? calc.nominal?.conditioning?.stage;
  if (conditioningStage === 'warning') {
    warnings.push(
      createWarning(
        CAUSTIC_TRAIN_CONDITIONING,
        'The stated measurement-train uncertainty makes the recovered waist uncertain. Check the reported bounds before adopting the source.',
        'warning',
      ),
    );
  }

  if (calc.nominal?.aperture?.status === 'risk') {
    warnings.push(
      createWarning(
        CAUSTIC_TRAIN_APERTURE_RISK,
        'The measurement optic has insufficient aperture reserve. Clipping cannot be ruled out; the recovery assumes an uncut beam.',
        'warning',
      ),
    );
  }

  const probeUsed = calc.uncertainty?.conditioning?.probeUsed ?? calc.nominal?.conditioning?.probeUsed;
  if (probeUsed) {
    const probeMm = calc.uncertainty?.conditioning?.probeMm ?? calc.nominal?.conditioning?.probeMm ?? 0.1;
    warnings.push(
      createWarning(
        CAUSTIC_TRAIN_CONDITIONING_PROBE,
        `The image-side position uncertainty is unknown. The displayed result uses a ±${probeMm} mm sensitivity probe, not a measured uncertainty.`,
        'warning',
      ),
    );
  }

  return {
    status: 'source-ready',
    beam: calc.beam,
    measuredSource: project.measuredSource ?? null,
    sourceRecovery: recoverySection,
    warnings,
  };
}

function interpretForCausticTab(
  files: Map<string, Uint8Array>,
  parseProject: ProjectParserFn,
): InterpretCausticBundleResult {
  const fitBytes = files.get('fit.json');
  if (!fitBytes) {
    return { status: 'refused', reasons: ['bundle is missing fit.json'], warnings: [] };
  }

  let campaignFit: CausticCampaignFit;
  try {
    campaignFit = JSON.parse(textDecoder.decode(fitBytes)) as CausticCampaignFit;
  } catch {
    return { status: 'refused', reasons: ['bundle fit.json is not valid JSON'], warnings: [] };
  }

  // A member that is PRESENT but broken is a finding, not an absence. Dropping
  // it and restoring the campaign anyway showed the operator a narrower result
  // than the file contains - no uncertainty bands, no measurement train - with
  // nothing on screen saying so. The file is only ever absent or intact.
  let ensemble: MeasuredSourceEnsemble | undefined;
  const ensembleBytes = files.get('ensemble.json');
  if (ensembleBytes) {
    try {
      ensemble = JSON.parse(textDecoder.decode(ensembleBytes)) as MeasuredSourceEnsemble;
    } catch {
      return { status: 'refused', reasons: ['bundle ensemble.json is not valid JSON'], warnings: [] };
    }
  }

  let train: MeasurementTrain | undefined;
  const trainBytes = files.get(TRAIN_BUNDLE_PATH);
  if (trainBytes) {
    let trainJson: unknown;
    try {
      trainJson = JSON.parse(textDecoder.decode(trainBytes));
    } catch {
      return { status: 'refused', reasons: ['bundle train.json is not valid JSON'], warnings: [] };
    }
    const trainValidation = validateMeasurementTrain(trainJson);
    if (!trainValidation.ok) {
      return { status: 'refused', reasons: trainValidation.errors, warnings: [] };
    }
    train = trainValidation.value;
  }

  let project: ModeForgeProject | undefined;
  const warnings: SimulationWarning[] = [];
  const projectBytes = files.get('project.json');
  if (projectBytes) {
    const projectText = textDecoder.decode(projectBytes);
    let projectJson: unknown;
    try {
      projectJson = JSON.parse(projectText);
      const projectValidation = invokeProjectParser(parseProject, projectText, projectJson);
      if (projectValidation.ok) {
        project = projectValidation.value;
      } else {
        warnings.push(
          ...projectValidation.errors.map((err) =>
            createWarning('CAUSTIC_PROJECT_INVALID', err, 'warning'),
          ),
        );
      }
    } catch {
      warnings.push(
        createWarning('CAUSTIC_PROJECT_INVALID', 'bundle project.json is not valid JSON', 'warning'),
      );
    }
  }

  // The two copies of the measurement train have to be one train, in this mode
  // as much as in the source mode. Handing back a project stating one focal
  // length and a train stating another left the operator to discover the
  // contradiction - or not - after the campaign was already on screen.
  const projectTrain = (project as { sourceRecovery?: SourceRecoveryProjectSection } | undefined)?.sourceRecovery
    ?.train;
  if (train && projectTrain) {
    const equivalence = verifyTrainBundleEquivalence(train, projectTrain);
    if (!equivalence.ok) {
      return { status: 'refused', reasons: equivalence.reasons, warnings: [] };
    }
  }

  return {
    status: 'campaign',
    campaignFit,
    ...(ensemble ? { ensemble } : {}),
    ...(project ? { project } : {}),
    ...(train ? { train } : {}),
    warnings,
  };
}

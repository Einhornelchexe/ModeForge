import {
  dmath,
  fingerprintOf,
  sha256Hex,
  validateBeamInput,
  type BeamInput,
} from '../../core/src/index.ts';

function isDeterministicSqrtError(error: unknown): error is dmath.DeterministicSqrtError {
  return (
    error instanceof dmath.DeterministicSqrtError ||
    (typeof error === 'object' &&
      error !== null &&
      (error as { code?: unknown }).code === dmath.DETERMINISTIC_SQRT_SEED_OUT_OF_RANGE)
  );
}
import type { CausticCampaignFit, MeasuredSourceEnsemble } from './contracts.ts';
import { deembedCampaignFit } from './deembed.ts';
import {
  decodeEnsembleTuples,
  ensembleCalibrationDigestOf,
  ensembleDigestOf,
} from './ensemble.ts';
import { campaignFitFingerprint } from './fingerprint.ts';
import { validateMeasuredSource, type MeasuredSourceProjectSection } from './project.ts';
import { assessRecoveryAperture } from './recovery-aperture.ts';
import {
  assessRecoveryAxisModel,
  canonicalRecoveryEvidenceBody,
  canonicalRecoveryEvidenceDigest,
} from './recovery-coupling.ts';
import { recoverSourceEnsemble } from './recovery-ensemble.ts';
import {
  measurementTrainFingerprint,
  validateMeasurementTrain,
  type MeasurementTrain,
} from './train.ts';
import {
  RECOVERED_BEAM_NOT_BOUND,
  RECOVERY_CALCULATION_VERSION,
  RECOVERY_CONTEXT_MISSING,
  RECOVERY_EVIDENCE_SCHEMA_VERSION,
  RECOVERY_PROJECT_SCHEMA_VERSION,
  RECOVERY_RECALCULATION_REQUIRED,
  RECOVERY_RECORD_INVALID,
  RECOVERY_REPLAY_REASONS,
  RECOVERY_REPLAY_ATOL,
  RECOVERY_REPLAY_ENSEMBLE_MISMATCH,
  RECOVERY_REPLAY_FIT_MISMATCH,
  RECOVERY_REPLAY_MODEL_MISMATCH,
  RECOVERY_REPLAY_NOMINAL_MISMATCH,
  RECOVERY_REPLAY_OUTCOME_MISMATCH,
  RECOVERY_REPLAY_RELEASE_MISMATCH,
  RECOVERY_REPLAY_RTOL,
  RECOVERY_SAMPLING_SCHEMA_VERSION,
  TRAIN_DRAW_SEED,
  type AssessRecoveryAxisModelInput,
  type AssessRecoveryAxisModelResult,
  type MeasurementTrainRecovery,
  type RecoverSourceEnsembleEligibility,
  type RecoverSourceEnsembleResult,
  type RecoveryCheckReason,
  type RecoveryConditioning,
  type RecoveryEligibilityReason,
  type RecoveryRefusalReason,
  type RecoveryUncertainty,
  type SourceRecoveryInputIdentity,
  type SourceRecoveryModel,
  type SourceRecoveryModelEvidence,
  type SourceRecoveryProjectSection,
  type SourceRecoverySampling,
  type StoredRecovery,
  type ValidateSourceRecoveryResult,
} from './recovery-contracts.ts';

// ----------------------------------------------------------------------------
// Source Recovery Project Section & Digest Validator (Stage 2 / Lane P,
// recalculation binding of stage 5b)
//
// Plan reference: Plan/MESSSTRECKE_RUECKRECHNUNG_PLAN v2.md, Section "Stufe 2",
// "### Pruefung und Herkunftsbindung" (Plan lines 134-142), and
// Plan/MESSSTRECKE_RUECKRECHNUNG_STUFE5 v4.md, "5b - Bindung durch Nachrechnen".
//
// Validates `project.sourceRecovery` and guarantees:
// 1. Structural correctness of all unions, mandatory numbers, and versions.
// 2. Train fingerprint recomputation and UTF-8 prescription SHA validation.
// 3. Measurement archive consistency (recomputing moment & calibration digests,
//    the fit stamp over its stamped body, the generation recipe).
// 4. Ensemble column decoding, value ranges, and tuple index verification.
// 5. Canonical JSON digest recomputation over the recovery recipe body.
// 6. Multi-frame evidence digest verification for model gate auditability.
// 7. Recalculation: the axis-model verdict, the nominal back-calculation and
//    the ensemble run are recomputed from the archived inputs and every stored
//    number, flag, reason and band is held against the result. A stored
//    outcome of another calculation version is not compared at all; it is
//    answered with `recovery-recalculation-required`.
// ----------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

const CONDITIONING_WARNING_MAX = 0.2;

/** The five identity fields that bind a recovery to one unchanged archive. */
const INPUT_IDENTITY_FIELDS = [
  'campaignFingerprint',
  'fitFingerprint',
  'measuredEnsembleDigest',
  'measuredCalibrationDigest',
  'measuredGenerationRecipe',
] as const;

/**
 * Exact field-by-field comparison of two input identities.
 *
 * The digest recipe hashes the SECTION identity. A stored outcome that carries
 * its own, differing copy would therefore keep a matching digest while pointing
 * at another archive, so the two copies are compared directly.
 */
function sameInputIdentity(a: Record<string, unknown>, b: Record<string, unknown>): boolean {
  return INPUT_IDENTITY_FIELDS.every((field) => a[field] === b[field]);
}

// ----------------------------------------------------------------------------
// Beam Binding
//
// The recovery digest hashes the RECIPE - identity, train, evidence, sampling,
// draws, column digests, conditioning. It does not hash a single width. A beam
// whose numbers were edited therefore kept every digest it carried and went on
// claiming to be the result of a calculation it no longer is. The numbers have
// to be held against each other explicitly, and that is what the three checks
// below do: the stored beam against the nominal one it was copied from, and -
// through `checkRecoveredBeamBinding` - the beam a project actually delivers
// against both of them.
// ----------------------------------------------------------------------------

/**
 * The numbers that ARE the back-calculation.
 *
 * Power is absent on purpose: it is an operator input the factory passes
 * through and no back-calculation produces it. The creation time is absent for
 * the same kind of reason - it is metadata, deliberately outside the recovery
 * digest, so that one calculation adopted twice stays one calculation.
 */
const RECOVERED_BEAM_PHYSICS_FIELDS = [
  'wavelengthUm',
  'd4SigmaDiameterXmm',
  'd4SigmaDiameterYmm',
  'waistPositionXmm',
  'waistPositionYmm',
  'm2x',
  'm2y',
] as const;

/**
 * The provenance fields that must travel unchanged with the beam.
 *
 * `createdAt` is left out: it is metadata and may legitimately differ between
 * two writes of the same calculation. Everything else names the archive, the
 * train or the calculation, and a difference there is a different source.
 */
const RECOVERED_BEAM_PROVENANCE_FIELDS = [
  'schemaVersion',
  'plane',
  'campaignFingerprint',
  'fitFingerprint',
  'ensembleDigest',
  'ensembleCalibrationDigest',
  'zRefMm',
  'trainFingerprint',
  'recoveryDigest',
  'source',
  'fitStatusX',
  'fitStatusY',
  'uncertaintyStatus',
  'm2CanonicalizedX',
  'm2CanonicalizedY',
] as const;

/**
 * Tolerance of the beam binding: none, and that is the argued choice.
 *
 * Along the whole path from the calculation to the reopened file there is no
 * arithmetic on these doubles. The factory COPIES them out of `nominal.beam`,
 * and `JSON.stringify`/`JSON.parse` round-trips a double bit-exactly. So no
 * last place can move by itself: any difference at all is an edit, and a
 * tolerance would buy nothing but room to hide one inside.
 *
 * `Object.is` rather than `===` so that two NaN would compare equal instead of
 * silently passing the check that is supposed to catch them - a NaN width is
 * refused by `validateBeamInput`, not smuggled through here.
 */
function sameBeamNumber(a: unknown, b: unknown): boolean {
  return Object.is(a ?? null, b ?? null);
}

/**
 * Field-by-field comparison of two moment beams' physical numbers.
 *
 * `label` names what was checked and `reference` what it was checked against,
 * so a refusal states which number moved rather than that "something" did.
 */
function compareBeamPhysics(
  beam: Record<string, unknown>,
  reference: Record<string, unknown>,
  label: string,
  referenceLabel: string,
  errors: string[],
): void {
  for (const field of RECOVERED_BEAM_PHYSICS_FIELDS) {
    if (!sameBeamNumber(beam[field], reference[field])) {
      errors.push(`${label}.${field} does not match ${referenceLabel}.${field}`);
    }
  }
}

/**
 * Physics numbers must be finite BEFORE canonicalization (Plan, step 1): the
 * canonicalizer encodes NaN as a token, so a corrupt value would otherwise hash
 * cleanly. A blocked diagnosis states `null`, never NaN.
 */
function checkConditioningNumbers(
  conditioning: unknown,
  label: string,
  errors: string[],
): void {
  if (!isRecord(conditioning)) return;
  const finiteFields = ['waistSpread', 'positionSpreadMm', 'targetWaistSpread', 'probeMm', 'm2Spread'];
  for (const field of finiteFields) {
    if (!isFiniteNumber(conditioning[field])) {
      errors.push(`${label}.${field} must be a finite number`);
    }
  }
  if (conditioning.neededEntryZMm !== null && !isFiniteNumber(conditioning.neededEntryZMm)) {
    errors.push(`${label}.neededEntryZMm must be null or a finite number`);
  }
  const thresholds = conditioning.thresholds;
  if (!isRecord(thresholds) || !isFiniteNumber(thresholds.footnoteMax) || !isFiniteNumber(thresholds.warningMax)) {
    errors.push(`${label}.thresholds must carry finite footnoteMax and warningMax`);
  }
}

// ----------------------------------------------------------------------------
// Evidence Digest Computation
// ----------------------------------------------------------------------------

/**
 * The body the evidence digest is formed over.
 *
 * Used to be built here, with the arrays left in the order they arrived. The
 * coupling gate sorted them, so the same evidence handed over permuted was one
 * body for the gate and a different one for this validator and the source
 * factory - one archive with two identities, and nothing to say which was
 * meant. The body is therefore asked for, not rebuilt: there is one recipe.
 */
export function recoveryEvidenceDigestBody(evidence: SourceRecoveryModelEvidence): unknown {
  return canonicalRecoveryEvidenceBody(evidence);
}

/** Digest over that one body; the same value the coupling gate forms. */
export function recoveryEvidenceDigestOf(evidence: SourceRecoveryModelEvidence): string {
  return canonicalRecoveryEvidenceDigest(evidence);
}

// ----------------------------------------------------------------------------
// Recovery Digest Computation
// ----------------------------------------------------------------------------

/**
 * Input of the recovery digest recipe.
 *
 * `calculationVersion` is a plain string: the recipe hashes whatever version a
 * record states, so a record of an older version keeps the digest it was
 * written with. Writers state `RECOVERY_CALCULATION_VERSION`.
 */
export type RecoveryDigestCalculationInput =
  | {
      calculationVersion: string;
      status: 'refused';
      inputIdentity: SourceRecoveryInputIdentity;
      trainFingerprint: string;
      evidenceDigest: string;
      sampling: SourceRecoverySampling;
      reasons: RecoveryRefusalReason[];
    }
  | {
      calculationVersion: string;
      status: 'calculated';
      inputIdentity: SourceRecoveryInputIdentity;
      trainFingerprint: string;
      evidenceDigest: string;
      sampling: SourceRecoverySampling;
      drawSeed?: number;
      tupleIndices?: number[];
      momentDigest: string | null;
      calibrationDigest: string | null;
      conditioning: RecoveryConditioning;
      reasons?: string[];
    };

export function recoveryDigestBody(params: RecoveryDigestCalculationInput): unknown {
  if (params.status === 'refused') {
    return {
      calculationVersion: params.calculationVersion,
      status: 'refused',
      inputIdentity: params.inputIdentity,
      trainFingerprint: params.trainFingerprint,
      evidenceDigest: params.evidenceDigest,
      sampling: {
        schemaVersion: params.sampling.schemaVersion,
        geometryDependence: params.sampling.geometryDependence,
        covarianceMm2: params.sampling.covarianceMm2 ?? null,
        measurementIndependenceConfirmed: params.sampling.measurementIndependenceConfirmed,
      },
      reasons: params.reasons,
    };
  }

  return {
    calculationVersion: params.calculationVersion,
    status: 'calculated',
    inputIdentity: params.inputIdentity,
    trainFingerprint: params.trainFingerprint,
    evidenceDigest: params.evidenceDigest,
    sampling: {
      schemaVersion: params.sampling.schemaVersion,
      geometryDependence: params.sampling.geometryDependence,
      covarianceMm2: params.sampling.covarianceMm2 ?? null,
      measurementIndependenceConfirmed: params.sampling.measurementIndependenceConfirmed,
    },
    drawSeed: params.drawSeed ?? TRAIN_DRAW_SEED,
    tupleIndices: params.tupleIndices ?? [],
    momentDigest: params.momentDigest,
    calibrationDigest: params.calibrationDigest,
    conditioning: params.conditioning,
    reasons: params.reasons ?? [],
  };
}

export function recoveryDigestOf(params: RecoveryDigestCalculationInput): string {
  return fingerprintOf(recoveryDigestBody(params));
}

// ----------------------------------------------------------------------------
// Replay Comparison
//
// A stored outcome is worth exactly what it reproduces. Its digests hash the
// recipe - never a width, a band or a flag - so a record whose numbers were
// changed and whose digests were re-stamped stayed whole under every check
// that only looked at the record. The validator therefore recalculates the
// outcome from the archived inputs and compares the stored bodies with the
// result, member by member.
// ----------------------------------------------------------------------------

/** How many differing members a single finding names before it stops listing. */
const REPLAY_DIFFERENCE_LIMIT = 6;

/**
 * Two numbers agree when both are finite and lie within the replay tolerances,
 * which are zero: `|stored - recalculated| <= 0` holds exactly for equal
 * doubles and therefore treats `-0` and `0` as one number - the one difference
 * a JSON round trip erases by itself. `Object.is` would call them different;
 * NaN and the infinities never agree with anything.
 */
function replayNumbersAgree(stored: number, recalculated: number): boolean {
  if (!Number.isFinite(stored) || !Number.isFinite(recalculated)) return false;
  return Math.abs(stored - recalculated) <= RECOVERY_REPLAY_ATOL + RECOVERY_REPLAY_RTOL * Math.abs(recalculated);
}

function describeReplayValue(value: unknown): string {
  if (value === undefined) return 'absent';
  if (value === null) return 'null';
  if (typeof value === 'number') return Object.is(value, -0) ? '0' : String(value);
  if (typeof value === 'string') return JSON.stringify(value.length > 64 ? `${value.slice(0, 64)}...` : value);
  if (Array.isArray(value)) return `an array of ${value.length}`;
  if (typeof value === 'object') return 'an object';
  return String(value);
}

/**
 * Members of `stored` that are not what the recalculation produced.
 *
 * JSON semantics throughout, because a stored record is what JSON can carry: a
 * member whose value is `undefined` counts as absent, an `undefined` array
 * entry as `null`. Everything else has to match exactly - the same members,
 * the same array lengths and order, the same strings and booleans, and numbers
 * under `replayNumbersAgree`. A member only one side carries is a difference;
 * an added field is as much a different record as a changed one.
 */
function collectReplayDifferences(stored: unknown, recalculated: unknown, path: string, out: string[]): void {
  if (out.length >= REPLAY_DIFFERENCE_LIMIT) return;
  if (typeof stored === 'number' && typeof recalculated === 'number') {
    if (!replayNumbersAgree(stored, recalculated)) {
      out.push(`${path} (stored ${describeReplayValue(stored)}, recalculated ${describeReplayValue(recalculated)})`);
    }
    return;
  }
  const storedIsObject = typeof stored === 'object' && stored !== null;
  const recalculatedIsObject = typeof recalculated === 'object' && recalculated !== null;
  if (!storedIsObject || !recalculatedIsObject) {
    if (stored !== recalculated) {
      out.push(`${path} (stored ${describeReplayValue(stored)}, recalculated ${describeReplayValue(recalculated)})`);
    }
    return;
  }
  if (Array.isArray(stored) !== Array.isArray(recalculated)) {
    out.push(`${path} (stored ${describeReplayValue(stored)}, recalculated ${describeReplayValue(recalculated)})`);
    return;
  }
  if (Array.isArray(stored)) {
    const other = recalculated as unknown[];
    if (stored.length !== other.length) {
      out.push(`${path}.length (stored ${stored.length}, recalculated ${other.length})`);
    }
    const shared = Math.min(stored.length, other.length);
    for (let index = 0; index < shared && out.length < REPLAY_DIFFERENCE_LIMIT; index += 1) {
      const left = stored[index] === undefined ? null : stored[index];
      const right = other[index] === undefined ? null : other[index];
      collectReplayDifferences(left, right, `${path}[${index}]`, out);
    }
    return;
  }
  const left = stored as Record<string, unknown>;
  const right = recalculated as Record<string, unknown>;
  const keys = new Set<string>();
  for (const key of Object.keys(left)) if (left[key] !== undefined) keys.add(key);
  for (const key of Object.keys(right)) if (right[key] !== undefined) keys.add(key);
  for (const key of [...keys].sort()) {
    if (out.length >= REPLAY_DIFFERENCE_LIMIT) return;
    collectReplayDifferences(left[key], right[key], `${path}.${key}`, out);
  }
}

function sameStringList(a: readonly unknown[], b: readonly unknown[]): boolean {
  return a.length === b.length && a.every((entry, index) => entry === b[index]);
}

// ----------------------------------------------------------------------------
// Replay Instrumentation
//
// The expensive runs are counted where they are started, not where the memo
// answers: a memo that handed out an answer it should not have would still
// show up here as a run that did not happen. Package-private; the tests read
// it to prove that an unchanged clone costs no recalculation and a changed
// input always does.
// ----------------------------------------------------------------------------

type ReplayRunCounts = {
  /** `assessRecoveryAxisModel` runs started by the validator, the ensemble kernel's included. */
  modelRuns: number;
  /** `recoverSourceEnsemble` runs started by the validator. */
  ensembleRuns: number;
  /** Stand-alone `deembedCampaignFit` runs (the kernel's own one is inside `ensembleRuns`). */
  nominalRuns: number;
  /** Validations whose content recalculation was served by the memo. */
  memoHits: number;
};

const replayRuns: ReplayRunCounts = { modelRuns: 0, ensembleRuns: 0, nominalRuns: 0, memoHits: 0 };

function countedAxisModelGate(input: AssessRecoveryAxisModelInput): AssessRecoveryAxisModelResult {
  replayRuns.modelRuns += 1;
  return assessRecoveryAxisModel(input);
}

// ----------------------------------------------------------------------------
// Content Memo
//
// The recalculation costs a coupling gate and an ensemble run. The same
// content is validated again and again - a JSON clone of the project and two
// identity checks per edit - so a successful recalculation is remembered, per
// JavaScript runtime and module instance, for exactly the content it proved:
//
// - The key is SHA-256 over the complete canonical JSON of
//   `{measuredSource, section}`: object keys sorted, array order kept,
//   `undefined` members dropped as JSON drops them. Unlike `canonicalJson`,
//   which removes every member named `fingerprint` or `override`, NOTHING is
//   left out: those members are content like any other.
// - A non-finite number, or anything JSON cannot carry, forms no key; such a
//   content is validated in full every time and never remembered.
// - The key is formed anew on every call. Object identity, provenance labels,
//   stored releases and claimed digests buy nothing.
// - A hit replaces only the recalculation of that content. Structure, digests,
//   identity and calculation version are checked on every call.
// - Only successful validations are stored, as frozen copies of what the
//   recalculation produced; no caller object is kept.
// - At most four entries and 16 MiB (key basis plus stored result) - both
//   bounds hold. A content that alone exceeds the byte bound is validated but
//   not stored.
// ----------------------------------------------------------------------------

const MEMO_MAX_ENTRIES = 4;
const MEMO_MAX_BYTES = 16 * 1024 * 1024;

type MemoOutcome = {
  eligibility: RecoverSourceEnsembleEligibility | null;
  /**
   * The nominal beam the recalculation produced - not the stored copy - for
   * the factory, which builds from nothing else. `null` where there is no
   * calculated outcome.
   */
  nominalBeam: BeamInput | null;
};

type MemoEntry = {
  bytes: number;
  outcome: Readonly<MemoOutcome>;
};

const memo = new Map<string, MemoEntry>();
let memoBytes = 0;

const memoEncoder = new TextEncoder();

/** Thrown while forming a key for content that has none. */
class MemoKeyRefusal extends Error {}

/**
 * The canonical JSON the key is formed over: object keys sorted by code unit,
 * array order kept, `undefined` members dropped as JSON drops them, numbers in
 * JSON's shortest round-trip form (`-0` as `0`). Built by string concatenation,
 * which the engine keeps as a rope until the encoder flattens it once; the
 * text is exactly the one the earlier part list joined into.
 */
function memoJson(value: unknown): string {
  if (value === null) return 'null';
  switch (typeof value) {
    case 'number':
      if (!Number.isFinite(value)) throw new MemoKeyRefusal('a non-finite number has no canonical form');
      // JSON.stringify writes -0 as "0" and the shortest round-trip decimal.
      return JSON.stringify(value);
    case 'string':
      return JSON.stringify(value);
    case 'boolean':
      return value ? 'true' : 'false';
    case 'object': {
      if (Array.isArray(value)) {
        let out = '[';
        for (let index = 0; index < value.length; index += 1) {
          if (index > 0) out += ',';
          const entry: unknown = value[index];
          out += entry === undefined ? 'null' : memoJson(entry);
        }
        return `${out}]`;
      }
      const prototype = Object.getPrototypeOf(value);
      if (prototype !== Object.prototype && prototype !== null) {
        throw new MemoKeyRefusal('only plain objects have a canonical form');
      }
      const record = value as Record<string, unknown>;
      const keys = Object.keys(record).sort();
      let out = '{';
      let first = true;
      for (const key of keys) {
        const member = record[key];
        if (member === undefined) continue;
        if (!first) out += ',';
        first = false;
        out += `${JSON.stringify(key)}:${memoJson(member)}`;
      }
      return `${out}}`;
    }
    default:
      throw new MemoKeyRefusal(`a ${typeof value} has no canonical form`);
  }
}

type MemoKey = { key: string; basisBytes: number };

function memoKeyOf(measuredSource: unknown, section: unknown): MemoKey | null {
  try {
    const basis = memoEncoder.encode(memoJson({ measuredSource, section }));
    return { key: sha256Hex(basis), basisBytes: basis.length };
  } catch (error) {
    if (isDeterministicSqrtError(error)) throw error;
    // No key for this content (non-finite number, non-JSON value, or a cycle):
    // it is validated in full and never remembered.
    return null;
  }
}

function freezeDeep<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    for (const member of Object.values(value as Record<string, unknown>)) freezeDeep(member);
    Object.freeze(value);
  }
  return value;
}

function copyEligibility(
  eligibility: RecoverSourceEnsembleEligibility | null,
): RecoverSourceEnsembleEligibility | null {
  return eligibility === null ? null : { allowed: eligibility.allowed, reasons: [...eligibility.reasons] };
}

/** A fresh, unfrozen copy of a recalculated beam; `structuredClone` keeps every bit, `-0` included. */
function copyBeam(beam: BeamInput | null): BeamInput | null {
  return beam === null ? null : structuredClone(beam);
}

function memoLookup(key: string): Readonly<MemoOutcome> | null {
  const entry = memo.get(key);
  if (entry === undefined) return null;
  // Least recently used order: a hit moves the entry to the young end.
  memo.delete(key);
  memo.set(key, entry);
  return entry.outcome;
}

function memoStore(key: MemoKey, outcome: MemoOutcome): void {
  const frozen = freezeDeep({
    eligibility: copyEligibility(outcome.eligibility),
    nominalBeam: copyBeam(outcome.nominalBeam),
  });
  const bytes = key.basisBytes + memoEncoder.encode(JSON.stringify(frozen)).length;
  // Oversized content has been validated in full; it is simply not kept.
  if (bytes > MEMO_MAX_BYTES) return;
  const previous = memo.get(key.key);
  if (previous !== undefined) {
    memo.delete(key.key);
    memoBytes -= previous.bytes;
  }
  memo.set(key.key, { bytes, outcome: frozen });
  memoBytes += bytes;
  while (memo.size > MEMO_MAX_ENTRIES || memoBytes > MEMO_MAX_BYTES) {
    const oldest = memo.keys().next();
    if (oldest.done) break;
    const evicted = memo.get(oldest.value);
    memo.delete(oldest.value);
    if (evicted !== undefined) memoBytes -= evicted.bytes;
  }
}

/**
 * Package-private view of the replay counters and the memo occupancy.
 *
 * Deliberately not part of the package surface (`index.ts`); it exists so the
 * acceptance tests can prove the runs that did and did not happen.
 */
export function sourceRecoveryReplayCounts(): Readonly<
  ReplayRunCounts & { memoEntries: number; memoBytes: number }
> {
  return { ...replayRuns, memoEntries: memo.size, memoBytes };
}

/** Package-private: empties the content memo (the counters keep counting). */
export function clearSourceRecoveryMemo(): void {
  memo.clear();
  memoBytes = 0;
}

/** Package-private: the memo key the validator forms for this content, or null. */
export function sourceRecoveryMemoKey(measuredSource: unknown, section: unknown): string | null {
  return memoKeyOf(measuredSource, section)?.key ?? null;
}

/**
 * Decodes the stored recovered columns, checks their physical ranges and
 * re-forms both column digests. The digests are handed back as the record
 * states them once they could be re-formed, whether or not they agreed (a
 * disagreement is already an error), and stay `null` where the columns could
 * not be read.
 */
function checkRecoveredColumns(
  ens: RecoveryUncertainty['ensemble'],
  errors: string[],
): { momentDigest: string | null; calibrationDigest: string | null } {
  let momentDigest: string | null = null;
  let calibrationDigest: string | null = null;
  try {
    const decoded = decodeEnsembleTuples(ens);
    // Verify positive physical bounds
    for (let i = 0; i < decoded.count; i += 1) {
      if (!(decoded.w0xMm[i] > 0) || !Number.isFinite(decoded.w0xMm[i])) {
        errors.push(`uncertainty.ensemble w0xMm[${i}] must be a positive finite number`);
        break;
      }
      if (!(decoded.w0yMm[i] > 0) || !Number.isFinite(decoded.w0yMm[i])) {
        errors.push(`uncertainty.ensemble w0yMm[${i}] must be a positive finite number`);
        break;
      }
      if (decoded.m2x[i] < 1 || !Number.isFinite(decoded.m2x[i])) {
        errors.push(`uncertainty.ensemble m2x[${i}] must be >= 1`);
        break;
      }
      if (decoded.m2y[i] < 1 || !Number.isFinite(decoded.m2y[i])) {
        errors.push(`uncertainty.ensemble m2y[${i}] must be >= 1`);
        break;
      }
      if (decoded.wavelengthUm && (!(decoded.wavelengthUm[i] > 0) || !Number.isFinite(decoded.wavelengthUm[i]))) {
        errors.push(`uncertainty.ensemble wavelengthUm[${i}] must be positive finite number`);
        break;
      }
    }

    const recomputedMomentDigest = ensembleDigestOf(ens);
    if (recomputedMomentDigest !== ens.digest) {
      errors.push('uncertainty.ensemble.digest mismatch');
    }
    momentDigest = ens.digest;

    const recomputedCalDigest = ensembleCalibrationDigestOf(ens);
    if (recomputedCalDigest !== ens.calibrationDigest) {
      errors.push('uncertainty.ensemble.calibrationDigest mismatch');
    }
    calibrationDigest = ens.calibrationDigest!;
  } catch (error) {
    if (isDeterministicSqrtError(error)) throw error;
    errors.push(`uncertainty.ensemble decode or digest failed: ${error instanceof Error ? error.message : String(error)}`);
  }
  return { momentDigest, calibrationDigest };
}

// ----------------------------------------------------------------------------
// Replay
// ----------------------------------------------------------------------------

type ReplayInputs = {
  fit: CausticCampaignFit;
  train: MeasurementTrain;
  ensemble: MeasuredSourceEnsemble;
  model: SourceRecoveryModel;
  sampling: SourceRecoverySampling;
  recovered: StoredRecovery | null;
};

/**
 * The release under the section's OWN axes declaration.
 *
 * The ensemble run now receives the axes declared by this section (5c). This
 * helper remains an idempotent safeguard, holding the release against the
 * verdict for the declared axes. Its bands are the production bands and stay
 * compared as they are.
 */
function releaseUnderDeclaredAxes(
  kernel: RecoverSourceEnsembleEligibility,
  verdict: AssessRecoveryAxisModelResult,
): RecoverSourceEnsembleEligibility {
  if (verdict.status === 'compatible-assumption') {
    return { allowed: kernel.allowed, reasons: [...kernel.reasons] };
  }
  const withheld: RecoveryEligibilityReason =
    verdict.status === 'coupled' ? 'coupled-source-unsupported' : 'model-unconfirmed';
  const reasons = kernel.reasons.filter((reason) => reason !== 'model-review');
  if (!reasons.includes(withheld)) reasons.push(withheld);
  return { allowed: false, reasons };
}

/**
 * Recalculates the stored content from the archived inputs and names every
 * part that does not reproduce. Returns the recalculated release - `null`
 * where there is no stored outcome (`recovered: null` asks for no invented
 * run) - and the recalculated nominal beam of a calculated outcome.
 */
function replaySourceRecovery(inputs: ReplayInputs, errors: string[]): MemoOutcome {
  const { fit, train, ensemble, model, sampling, recovered } = inputs;
  const evidence = model.evidence;

  // 1. The axis-model verdict, bound to the section's own declaration and run
  //    for EVERY stored status: a stored `coupled` or `undetermined` withholds
  //    the source, but a verdict that does not reproduce is a record that says
  //    something the archive does not.
  const verdict = countedAxisModelGate({ fit, evidence, axesDeclared: model.axes });
  if (verdict.status !== model.status || !sameStringList(verdict.reasons, model.reasons)) {
    errors.push(
      `${RECOVERY_REPLAY_MODEL_MISMATCH}: sourceRecovery.model does not reproduce from the archived evidence ` +
        `(stored ${model.status} [${model.reasons.join(', ')}], recalculated ${verdict.status} [${verdict.reasons.join(', ')}])`,
    );
  }
  if (verdict.evidenceDigest !== model.evidenceDigest) {
    errors.push(`${RECOVERY_REPLAY_MODEL_MISMATCH}: sourceRecovery.model.evidenceDigest is not the digest the gate forms`);
  }

  if (recovered === null) return { eligibility: null, nominalBeam: null };

  // 2. The ensemble run with the production gates. The kernel asks the model
  //    gate for the section's declared axes, so the verdict of step 1 IS that
  //    answer and is handed over instead of being computed twice.
  const gates = {
    assessAxisModel: (input: AssessRecoveryAxisModelInput): AssessRecoveryAxisModelResult =>
      input.fit === fit && input.evidence === evidence && input.axesDeclared === model.axes
        ? verdict
        : countedAxisModelGate(input),
    assessAperture: assessRecoveryAperture,
  };
  let run: RecoverSourceEnsembleResult;
  try {
    replayRuns.ensembleRuns += 1;
    run = recoverSourceEnsemble({ fit, train, ensemble, modelEvidence: evidence, sampling, axesDeclared: model.axes }, gates);
  } catch (error) {
    if (isDeterministicSqrtError(error)) throw error;
    errors.push(
      `${RECOVERY_REPLAY_OUTCOME_MISMATCH}: the recalculation from the archived inputs failed: ${error instanceof Error ? error.message : String(error)}`,
    );
    return { eligibility: { allowed: false, reasons: [] }, nominalBeam: null };
  }

  // 3a. A stored refusal has to be the refusal the recalculation arrives at.
  if (recovered.status === 'refused') {
    if (run.status !== 'refused') {
      errors.push(
        `${RECOVERY_REPLAY_OUTCOME_MISMATCH}: sourceRecovery.recovered is stored as refused, but the recalculation from the archived inputs calculates an outcome`,
      );
      return { eligibility: { allowed: false, reasons: [...run.eligibility.reasons] }, nominalBeam: null };
    }
    if (!sameStringList(recovered.reasons, run.reasons)) {
      errors.push(
        `${RECOVERY_REPLAY_OUTCOME_MISMATCH}: sourceRecovery.recovered.reasons do not reproduce ` +
          `(stored [${recovered.reasons.join(', ')}], recalculated [${run.reasons.join(', ')}])`,
      );
    }
    return { eligibility: { allowed: false, reasons: [...run.reasons] }, nominalBeam: null };
  }

  // 3b. A calculated outcome: the nominal body through `deembedCampaignFit`
  //     only - the kernel's own call when it calculated, a stand-alone one
  //     when it refused after the nominal step.
  let nominal: MeasurementTrainRecovery | null = null;
  if (run.status === 'calculated') {
    nominal = run.nominal;
  } else {
    replayRuns.nominalRuns += 1;
    const nominalRun = deembedCampaignFit(fit, train);
    if (nominalRun.ok) {
      nominal = nominalRun.value;
    } else {
      errors.push(
        `${RECOVERY_REPLAY_OUTCOME_MISMATCH}: sourceRecovery.recovered is stored as calculated, but the nominal back-calculation refuses (${nominalRun.reasons.join(', ')})`,
      );
    }
  }
  if (nominal !== null) {
    const differences: string[] = [];
    collectReplayDifferences(recovered.nominal, nominal, 'sourceRecovery.recovered.nominal', differences);
    for (const difference of differences) {
      errors.push(`${RECOVERY_REPLAY_NOMINAL_MISMATCH}: ${difference} does not reproduce`);
    }
  }

  // 3c. The uncertainty. A nominally successful diagnosis may keep its numbers
  //     with `uncertainty: null` only where the ensemble run refuses; a stored
  //     uncertainty has to be the recalculated one in every member - columns,
  //     calibration columns, flags, tuple indices, losses, the three band
  //     products, method, conditioning and the counts behind the release.
  let eligibility: RecoverSourceEnsembleEligibility;
  if (recovered.uncertainty === null) {
    if (run.status === 'calculated') {
      errors.push(
        `${RECOVERY_REPLAY_ENSEMBLE_MISMATCH}: sourceRecovery.recovered.uncertainty is null, but the ensemble run over the archived inputs calculates one`,
      );
      eligibility = { allowed: false, reasons: [...run.eligibility.reasons] };
    } else {
      eligibility = { allowed: false, reasons: [...run.reasons] };
    }
  } else if (run.status !== 'calculated' || run.uncertainty === null) {
    const stated = run.status === 'refused' ? run.reasons.join(', ') : 'no uncertainty';
    errors.push(
      `${RECOVERY_REPLAY_ENSEMBLE_MISMATCH}: sourceRecovery.recovered.uncertainty is stored, but the ensemble run over the archived inputs refuses (${stated})`,
    );
    eligibility = { allowed: false, reasons: run.status === 'refused' ? [...run.reasons] : [] };
  } else {
    const differences: string[] = [];
    collectReplayDifferences(recovered.uncertainty, run.uncertainty, 'sourceRecovery.recovered.uncertainty', differences);
    for (const difference of differences) {
      errors.push(`${RECOVERY_REPLAY_ENSEMBLE_MISMATCH}: ${difference} does not reproduce`);
    }
    eligibility = releaseUnderDeclaredAxes(run.eligibility, verdict);
  }

  // 4. A stored source beam needs the recalculated release, not the stored one.
  if (recovered.beam !== null && !eligibility.allowed) {
    errors.push(
      `${RECOVERY_REPLAY_RELEASE_MISMATCH}: sourceRecovery.recovered.beam is stored, but the recalculated release does not allow a source (${eligibility.reasons.join(', ')})`,
    );
  }
  return { eligibility, nominalBeam: nominal === null ? null : copyBeam(nominal.beam) };
}

// ----------------------------------------------------------------------------
// Full Validator
// ----------------------------------------------------------------------------

/**
 * What one run of the validator proved, for the package's own callers - the
 * factory and the beam binding - so that neither repeats the check nor reads
 * anything the check did not cover.
 *
 * `section` and `archive` are the caller's own objects, checked; `eligibility`
 * and `nominalBeam` are fresh copies of what the RECALCULATION produced, never
 * read off the record. None of it is a transferable proof: the next reader
 * runs the validator again. Package-private; the surface is
 * `validateSourceRecovery`.
 */
export type SourceRecoveryVerification =
  | {
      ok: true;
      section: SourceRecoveryProjectSection;
      archive: MeasuredSourceProjectSection;
      eligibility: RecoverSourceEnsembleEligibility | null;
      nominalBeam: BeamInput | null;
    }
  | { ok: false; errors: string[] };

export function validateSourceRecovery(
  value: unknown,
  measuredSource: unknown,
): ValidateSourceRecoveryResult {
  const verified = verifySourceRecovery(value, measuredSource);
  if (!verified.ok) return { ok: false, errors: verified.errors };
  return { ok: true, value: verified.section, errors: [], eligibility: verified.eligibility };
}

/**
 * The validator itself (see `SourceRecoveryVerification`). Package-private:
 * `createRecoveredMomentBeam` and `checkRecoveredBeamBinding` call it instead
 * of `validateSourceRecovery` so that one check hands them everything it
 * proved - the archive it read and the recalculated nominal beam included.
 */
export function verifySourceRecovery(value: unknown, measuredSource: unknown): SourceRecoveryVerification {
  const errors: string[] = [];

  // The memo key is formed anew from the complete content on every call,
  // before anything in it is believed. A hit means this exact content - byte
  // for byte of its canonical JSON, `fingerprint` and `override` members
  // included - already passed every check below. It therefore stands for the
  // CONTENT computations only: the recalculation of step 8 and the digests
  // re-formed over content that the key has just hashed in full. Structure,
  // identity, calculation version and the copies held against each other are
  // checked on every call.
  const memoKey = memoKeyOf(measuredSource, value);
  const remembered = memoKey === null ? null : memoLookup(memoKey.key);
  const contentProven = remembered !== null;

  // Step 1: Validate the measured source archive against which this section is anchored
  const measuredReport = validateMeasuredSource(measuredSource);
  if (!measuredReport.ok) {
    return {
      ok: false,
      errors: measuredReport.errors.map((error) => `measuredSource: ${error}`),
    };
  }
  const archive = measuredReport.value;

  // Step 1b: The archived fit has to reproduce its own stamp over its stamped
  // body. Its fit status, its canonicalization flags and its axes are what the
  // recalculation below starts from, and a verdict edited behind an old stamp
  // would otherwise be recalculated faithfully - from a fit nobody computed.
  let fitStamp: string | null = null;
  try {
    fitStamp = campaignFitFingerprint(archive.campaign);
  } catch (error) {
    if (isDeterministicSqrtError(error)) throw error;
    fitStamp = null;
  }
  if (fitStamp === null || fitStamp !== archive.campaign.fingerprint) {
    errors.push(
      `${RECOVERY_REPLAY_FIT_MISMATCH}: measuredSource.campaign does not reproduce its fingerprint from its stamped body`,
    );
  }

  // Step 2: Validate root structure of sourceRecovery section
  if (!isRecord(value)) {
    return { ok: false, errors: [...errors, 'sourceRecovery must be an object'] };
  }

  if (value.schemaVersion !== RECOVERY_PROJECT_SCHEMA_VERSION) {
    errors.push(`sourceRecovery.schemaVersion must be "${RECOVERY_PROJECT_SCHEMA_VERSION}"`);
  }

  // Step 3: Validate MeasurementTrain
  if (!isRecord(value.train)) {
    errors.push('sourceRecovery.train must be an object');
  } else {
    const trainValidation = validateMeasurementTrain(value.train as MeasurementTrain);
    if (!trainValidation.ok) {
      errors.push(...trainValidation.errors.map((error) => `sourceRecovery.train: ${error}`));
    }

    // Prescription SHA verification over UTF-8 text (Plan line 137)
    const optic = (value.train as Record<string, unknown>).optic;
    if (isRecord(optic) && optic.prescription !== undefined) {
      if (isRecord(optic.prescription)) {
        const pres = optic.prescription as { text?: unknown; sha256?: unknown };
        if (typeof pres.text === 'string' && typeof pres.sha256 === 'string') {
          const expectedSha = sha256Hex(new TextEncoder().encode(pres.text));
          if (expectedSha !== pres.sha256) {
            errors.push('sourceRecovery.train.optic.prescription.sha256 does not match UTF-8 text');
          }
        }
      }
    }

    // Train physical consistency against campaign fit
    if (value.train.wavelengthUm !== archive.campaign.wavelengthUm) {
      errors.push('sourceRecovery.train.wavelengthUm must match campaign wavelengthUm');
    }
    if (value.train.campaignZRefMm !== archive.campaign.zRefMm) {
      errors.push('sourceRecovery.train.campaignZRefMm must match campaign zRefMm');
    }
  }

  let trainFingerprint = '';
  if (isRecord(value.train)) {
    try {
      trainFingerprint = measurementTrainFingerprint(value.train as MeasurementTrain);
    } catch (error) {
      if (isDeterministicSqrtError(error)) throw error;
      errors.push(`sourceRecovery.train fingerprint calculation failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  // Step 4: Validate InputIdentity linkage to archive
  if (!isRecord(value.inputIdentity)) {
    errors.push('sourceRecovery.inputIdentity must be an object');
  } else {
    const inputIdentity = value.inputIdentity as Record<string, unknown>;
    if (inputIdentity.campaignFingerprint !== archive.campaign.campaignFingerprint) {
      errors.push('sourceRecovery.inputIdentity.campaignFingerprint mismatch');
    }
    if (inputIdentity.fitFingerprint !== archive.campaign.fingerprint) {
      errors.push('sourceRecovery.inputIdentity.fitFingerprint mismatch');
    }
    if (inputIdentity.measuredEnsembleDigest !== archive.ensemble.digest) {
      errors.push('sourceRecovery.inputIdentity.measuredEnsembleDigest mismatch');
    }
    const expectedCalDigest = archive.ensemble.calibrationDigest ?? null;
    if (inputIdentity.measuredCalibrationDigest !== expectedCalDigest) {
      errors.push('sourceRecovery.inputIdentity.measuredCalibrationDigest mismatch');
    }
    if (
      inputIdentity.measuredGenerationRecipe !== null &&
      !isNonEmptyString(inputIdentity.measuredGenerationRecipe)
    ) {
      errors.push('sourceRecovery.inputIdentity.measuredGenerationRecipe must be a non-empty string or null');
    } else if (inputIdentity.measuredGenerationRecipe !== (archive.ensemble.generationRecipe ?? null)) {
      // The recipe is part of the identity like the four digests: it decides
      // whether the ensemble run may release a source at all, so a record that
      // names another recipe describes another run.
      errors.push('sourceRecovery.inputIdentity.measuredGenerationRecipe mismatch');
    }
  }

  // Step 5: Validate Model & Multi-Frame Evidence
  let evidenceDigest = '';
  if (!isRecord(value.model)) {
    errors.push('sourceRecovery.model must be an object');
  } else {
    const model = value.model as Record<string, unknown>;
    if (model.axes !== 'lab-decoupled' && model.axes !== 'unconfirmed') {
      errors.push('sourceRecovery.model.axes must be "lab-decoupled" or "unconfirmed"');
    }
    if (
      model.status !== 'compatible-assumption' &&
      model.status !== 'coupled' &&
      model.status !== 'undetermined'
    ) {
      errors.push('sourceRecovery.model.status must be "compatible-assumption", "coupled", or "undetermined"');
    }
    if (!Array.isArray(model.reasons)) {
      errors.push('sourceRecovery.model.reasons must be an array');
    }

    if (!isRecord(model.evidence)) {
      errors.push('sourceRecovery.model.evidence must be an object');
    } else {
      const evidence = model.evidence as SourceRecoveryModelEvidence;
      if (evidence.schemaVersion !== RECOVERY_EVIDENCE_SCHEMA_VERSION) {
        errors.push(`sourceRecovery.model.evidence.schemaVersion must be "${RECOVERY_EVIDENCE_SCHEMA_VERSION}"`);
      }
      if (evidence.source !== archive.campaign.source) {
        errors.push('sourceRecovery.model.evidence.source must match campaign source');
      }
      if (!Array.isArray(evidence.groups)) {
        errors.push('sourceRecovery.model.evidence.groups must be an array');
      } else {
        // The evidence must describe the groups the archived fit actually
        // included - no more, no less. Without this the digest would only
        // prove internal consistency, and evidence from another campaign
        // would pass while claiming to back THIS recovery.
        const evidenceIds = evidence.groups.map((group) => (isRecord(group) ? group.groupId : undefined));
        if (evidenceIds.some((id) => !isNonEmptyString(id))) {
          errors.push('sourceRecovery.model.evidence.groups[].groupId must be a non-empty string');
        } else {
          const ids = evidenceIds as string[];
          if (new Set(ids).size !== ids.length) {
            errors.push('sourceRecovery.model.evidence.groups carries duplicate groupIds');
          }
          const included = Array.isArray(archive.campaign.includedGroupIds)
            ? archive.campaign.includedGroupIds
            : [];
          const includedSet = new Set(included);
          const evidenceSet = new Set(ids);
          const missing = included.filter((id) => !evidenceSet.has(id));
          const extra = ids.filter((id) => !includedSet.has(id));
          if (missing.length > 0) {
            errors.push(`sourceRecovery.model.evidence.groups is missing included campaign groups: ${missing.join(', ')}`);
          }
          if (extra.length > 0) {
            errors.push(`sourceRecovery.model.evidence.groups carries groups the fit did not include: ${extra.join(', ')}`);
          }
        }
      }
      if (!Array.isArray(evidence.nominalGroups)) {
        errors.push('sourceRecovery.model.evidence.nominalGroups must be an array');
      }
      if (!isRecord(evidence.aggregationOptions)) {
        errors.push('sourceRecovery.model.evidence.aggregationOptions must be an object');
      }

      if (contentProven) {
        // A content hit: this evidence body reproduced its digest under a key
        // that hashed the body itself; the stored stamp is that digest.
        evidenceDigest = evidence.evidenceDigest;
      } else {
        try {
          const computedEvidenceDigest = recoveryEvidenceDigestOf(evidence);
          evidenceDigest = computedEvidenceDigest;
          if (evidence.evidenceDigest !== computedEvidenceDigest) {
            errors.push('sourceRecovery.model.evidence.evidenceDigest mismatch');
          }
          if (model.evidenceDigest !== computedEvidenceDigest) {
            errors.push('sourceRecovery.model.evidenceDigest mismatch');
          }
        } catch (error) {
          if (isDeterministicSqrtError(error)) throw error;
          errors.push(`sourceRecovery.model.evidenceDigest calculation failed: ${error instanceof Error ? error.message : String(error)}`);
        }
      }

      // The verdict itself - status, reasons and the digest the gate forms - is
      // recalculated in step 8 for EVERY stored status, bound to this section's
      // own axes declaration. It used to be re-run only for the releasing
      // `compatible-assumption`; a stored `coupled` or `undetermined` that the
      // archive does not support is a record stating something untrue as well.
    }
  }

  // Step 6: Validate Sampling Specification
  if (!isRecord(value.sampling)) {
    errors.push('sourceRecovery.sampling must be an object');
  } else {
    const sampling = value.sampling as Record<string, unknown>;
    if (sampling.schemaVersion !== RECOVERY_SAMPLING_SCHEMA_VERSION) {
      errors.push(`sourceRecovery.sampling.schemaVersion must be "${RECOVERY_SAMPLING_SCHEMA_VERSION}"`);
    }
    if (
      sampling.geometryDependence !== 'independent' &&
      sampling.geometryDependence !== 'joint-normal' &&
      sampling.geometryDependence !== 'unspecified'
    ) {
      errors.push('sourceRecovery.sampling.geometryDependence must be "independent", "joint-normal", or "unspecified"');
    }
    if (typeof sampling.measurementIndependenceConfirmed !== 'boolean') {
      errors.push('sourceRecovery.sampling.measurementIndependenceConfirmed must be a boolean');
    }
    if (sampling.geometryDependence === 'joint-normal') {
      const cov = sampling.covarianceMm2;
      if (!Array.isArray(cov) || cov.length !== 3 || !cov.every((row) => Array.isArray(row) && row.length === 3)) {
        errors.push('sourceRecovery.sampling.covarianceMm2 must be a 3x3 matrix for joint-normal sampling');
      } else {
        for (let r = 0; r < 3; r += 1) {
          for (let c = 0; c < 3; c += 1) {
            if (!isFiniteNumber(cov[r][c])) {
              errors.push(`sourceRecovery.sampling.covarianceMm2[${r}][${c}] must be a finite number`);
            }
          }
        }
      }
    }
  }

  // Step 7: Validate Recovered Output (null or StoredRecovery)
  if (value.recovered === undefined) {
    errors.push('sourceRecovery.recovered must be present (null or StoredRecovery)');
  } else if (value.recovered !== null) {
    if (!isRecord(value.recovered)) {
      errors.push('sourceRecovery.recovered must be an object or null');
    } else {
      const recovered = value.recovered as Record<string, unknown>;
      if (recovered.status !== 'refused' && recovered.status !== 'calculated') {
        errors.push('sourceRecovery.recovered.status must be "refused" or "calculated"');
      }

      if (recovered.calculationVersion !== RECOVERY_CALCULATION_VERSION) {
        // M2: another calculation version is answered BEFORE any comparison of
        // its numbers, digests or reasons. Its content is not accused of
        // anything - this build simply does not calculate what it states - so
        // the one finding is that it has to be recalculated from its archived
        // inputs. No recalculation happens here and nothing is re-stamped.
        const stated =
          typeof recovered.calculationVersion === 'string'
            ? `calculation version "${recovered.calculationVersion}"`
            : 'no calculation version';
        errors.push(
          `${RECOVERY_RECALCULATION_REQUIRED}: sourceRecovery.recovered states ${stated}; this build calculates version "${RECOVERY_CALCULATION_VERSION}", so the recovery has to be recalculated from its archived inputs`,
        );
      } else if (recovered.status === 'refused') {
        // Refused branch validation
        if (recovered.beam !== null) {
          errors.push('sourceRecovery.recovered.beam must be null when status is refused');
        }
        if (!Array.isArray(recovered.reasons) || recovered.reasons.length === 0) {
          errors.push('sourceRecovery.recovered.reasons must be a non-empty array when status is refused');
        }
        // The refused branch carries its own identity copy. It is hashed
        // through the SECTION identity, so a stale copy would survive a
        // re-stamped digest unless it is compared field by field.
        if (!isRecord(recovered.inputIdentity)) {
          errors.push('sourceRecovery.recovered.inputIdentity must be an object when status is refused');
        } else if (
          isRecord(value.inputIdentity) &&
          !sameInputIdentity(recovered.inputIdentity, value.inputIdentity)
        ) {
          errors.push('sourceRecovery.recovered.inputIdentity does not match sourceRecovery.inputIdentity');
        }

        // A content hit re-forms no digest over content the key has hashed.
        if (errors.length === 0 && !contentProven) {
          const expectedDigest = recoveryDigestOf({
            calculationVersion: RECOVERY_CALCULATION_VERSION,
            status: 'refused',
            inputIdentity: value.inputIdentity as SourceRecoveryInputIdentity,
            trainFingerprint,
            evidenceDigest,
            sampling: value.sampling as SourceRecoverySampling,
            reasons: recovered.reasons as RecoveryRefusalReason[],
          });
          if (recovered.recoveryDigest !== expectedDigest) {
            errors.push('sourceRecovery.recovered.recoveryDigest mismatch');
          }
        }
      } else if (recovered.status === 'calculated') {
        // Calculated branch validation
        if (!isRecord(recovered.nominal)) {
          errors.push('sourceRecovery.recovered.nominal must be an object');
        } else {
          const nominal = recovered.nominal as MeasurementTrainRecovery;
          if (nominal.trainFingerprint !== trainFingerprint) {
            errors.push('sourceRecovery.recovered.nominal.trainFingerprint mismatch');
          }
          if (!isRecord(nominal.beam)) {
            errors.push('sourceRecovery.recovered.nominal.beam must be an object');
          } else {
            const nominalBeamValidation = validateBeamInput(nominal.beam as any);
            if (!nominalBeamValidation.ok) {
              errors.push(...nominalBeamValidation.errors.map((error) => `nominal.beam: ${error}`));
            }
          }

          checkConditioningNumbers(
            nominal.conditioning,
            'sourceRecovery.recovered.nominal.conditioning',
            errors,
          );

          // Conditioning consistency check: adoptableAsSource must never be true when blocked
          if (isRecord(nominal.conditioning)) {
            if (
              nominal.conditioning.stage === 'blocked-as-source' &&
              nominal.conditioning.adoptableAsSource === true
            ) {
              errors.push('nominal conditioning stage is blocked-as-source but adoptableAsSource is true');
            }
            if (
              nominal.conditioning.waistSpread > CONDITIONING_WARNING_MAX &&
              nominal.conditioning.adoptableAsSource === true
            ) {
              errors.push('nominal waistSpread exceeds threshold but adoptableAsSource is true');
            }
          }
          if (nominal.aperture?.status === 'clipped' && nominal.conditioning?.adoptableAsSource === true) {
            errors.push('nominal aperture is clipped but adoptableAsSource is true');
          }
        }

        let momentDigest: string | null = null;
        let calibrationDigest: string | null = null;
        let tupleIndices: number[] = [];

        if (recovered.uncertainty !== null && recovered.uncertainty !== undefined) {
          if (!isRecord(recovered.uncertainty)) {
            errors.push('sourceRecovery.recovered.uncertainty must be an object or null');
          } else {
            const uncertainty = recovered.uncertainty as RecoveryUncertainty;
            if (uncertainty.coordinateFrame !== 'source') {
              errors.push('sourceRecovery.recovered.uncertainty.coordinateFrame must be "source"');
            }

            if (!isRecord(uncertainty.ensemble)) {
              errors.push('sourceRecovery.recovered.uncertainty.ensemble must be an object');
            } else {
              const ens = uncertainty.ensemble;
              if (ens.schemaVersion !== '2') {
                errors.push('uncertainty.ensemble.schemaVersion must be "2"');
              }
              if (ens.nDraws !== ens.validCount + ens.invalidCount) {
                errors.push('uncertainty.ensemble.nDraws must equal validCount + invalidCount');
              }
              if (!isRecord(ens.tuples)) {
                errors.push('uncertainty.ensemble.tuples must be an object');
              } else {
                if (ens.tuples.count !== ens.validCount) {
                  errors.push('uncertainty.ensemble.tuples.count must equal validCount');
                }
                if (contentProven) {
                  // A content hit: these columns decoded, stayed in range and
                  // reproduced both digests under a key over the columns
                  // themselves. The stored digests are those digests.
                  momentDigest = ens.digest;
                  calibrationDigest = ens.calibrationDigest ?? null;
                } else {
                  const checked = checkRecoveredColumns(ens, errors);
                  momentDigest = checked.momentDigest;
                  calibrationDigest = checked.calibrationDigest;
                }
              }
            }

            if (!Array.isArray(uncertainty.tupleIndices)) {
              errors.push('uncertainty.tupleIndices must be an array');
            } else {
              tupleIndices = uncertainty.tupleIndices;
              if (
                isRecord(uncertainty.ensemble) &&
                typeof uncertainty.ensemble.validCount === 'number' &&
                tupleIndices.length !== uncertainty.ensemble.validCount
              ) {
                errors.push('uncertainty.tupleIndices length must match ensemble.validCount');
              }
              for (let i = 1; i < tupleIndices.length; i += 1) {
                if (tupleIndices[i] <= tupleIndices[i - 1]) {
                  errors.push('uncertainty.tupleIndices must be strictly ascending unique indices');
                  break;
                }
              }
            }

            checkConditioningNumbers(
              uncertainty.conditioning,
              'sourceRecovery.recovered.uncertainty.conditioning',
              errors,
            );

            if (isRecord(uncertainty.conditioning)) {
              if (
                uncertainty.conditioning.stage === 'blocked-as-source' &&
                uncertainty.conditioning.adoptableAsSource === true
              ) {
                errors.push('uncertainty conditioning stage is blocked-as-source but adoptableAsSource is true');
              }
              if (
                uncertainty.conditioning.waistSpread > CONDITIONING_WARNING_MAX &&
                uncertainty.conditioning.adoptableAsSource === true
              ) {
                errors.push('uncertainty waistSpread exceeds threshold but adoptableAsSource is true');
              }
            }
          }
        }

        // Gate: verify whether beam may be non-null
        const nominal = recovered.nominal as MeasurementTrainRecovery | undefined;
        const uncertainty = recovered.uncertainty as RecoveryUncertainty | null | undefined;
        const model = value.model as SourceRecoveryModel | undefined;

        // Mirrors `createRecoveredMomentBeam`: a stored beam may only be
        // present where the factory would have been allowed to build one.
        const isAdoptable =
          nominal?.conditioning?.adoptableAsSource === true &&
          nominal.aperture?.status !== 'clipped' &&
          model?.status === 'compatible-assumption' &&
          model.axes === 'lab-decoupled' &&
          uncertainty !== null &&
          uncertainty !== undefined &&
          uncertainty.conditioning?.adoptableAsSource === true &&
          uncertainty.ensemble?.uncertaintyStatus !== 'blocked';

        if (!isAdoptable && recovered.beam !== null) {
          errors.push('sourceRecovery.recovered.beam must be null when recovery is not adoptable as source');
        }

        if (recovered.beam !== null && isRecord(recovered.beam)) {
          const beamValidation = validateBeamInput(recovered.beam as any);
          if (!beamValidation.ok) {
            errors.push(...beamValidation.errors.map((error) => `recovered.beam: ${error}`));
          }
          const prov = (recovered.beam as Record<string, unknown>).provenance as Record<string, unknown> | undefined;
          if (!prov || prov.schemaVersion !== '2' || prov.plane !== 'recovered') {
            errors.push('recovered.beam provenance must carry schemaVersion "2" and plane "recovered"');
          } else {
            if (prov.trainFingerprint !== trainFingerprint) {
              errors.push('recovered.beam.provenance.trainFingerprint mismatch');
            }
            if (prov.recoveryDigest !== recovered.recoveryDigest) {
              errors.push('recovered.beam.provenance.recoveryDigest mismatch');
            }
            if (prov.ensembleDigest !== momentDigest) {
              errors.push('recovered.beam.provenance.ensembleDigest mismatch');
            }
            if (prov.ensembleCalibrationDigest !== calibrationDigest) {
              errors.push('recovered.beam.provenance.ensembleCalibrationDigest mismatch');
            }
            if (prov.zRefMm !== 0) {
              errors.push('recovered.beam.provenance.zRefMm must be 0');
            }
            // Every remaining provenance field is one the factory derives from
            // a body checked here - the identity, the evidence product, the
            // archived fit (whose stamp step 1b reproduced) and the stored
            // ensemble (whose recalculation step 8 compares). A stored beam
            // that states anything else states a descent it does not have.
            const identity = isRecord(value.inputIdentity) ? value.inputIdentity : {};
            if (prov.campaignFingerprint !== identity.campaignFingerprint) {
              errors.push('recovered.beam.provenance.campaignFingerprint mismatch');
            }
            if (prov.fitFingerprint !== identity.fitFingerprint) {
              errors.push('recovered.beam.provenance.fitFingerprint mismatch');
            }
            const evidenceSource = isRecord(value.model) && isRecord(value.model.evidence)
              ? value.model.evidence.source
              : undefined;
            if (prov.source !== evidenceSource) {
              errors.push('recovered.beam.provenance.source does not match the evidence product');
            }
            const fit = archive.campaign;
            const derivedFlags: Record<string, unknown> = {
              fitStatusX: fit.x?.fitStatus === 'ready' ? 'ready' : 'review',
              fitStatusY: fit.y?.fitStatus === 'ready' ? 'ready' : 'review',
              m2CanonicalizedX: fit.x?.m2CanonicalizedNominal === true,
              m2CanonicalizedY: fit.y?.m2CanonicalizedNominal === true,
            };
            for (const [field, expected] of Object.entries(derivedFlags)) {
              if (prov[field] !== expected) {
                errors.push(`recovered.beam.provenance.${field} does not match the archived fit`);
              }
            }
            const storedUncertainty = recovered.uncertainty as RecoveryUncertainty | null | undefined;
            const expectedUncertaintyStatus =
              storedUncertainty?.ensemble?.uncertaintyStatus === 'complete' ? 'complete' : 'review';
            if (prov.uncertaintyStatus !== expectedUncertaintyStatus) {
              errors.push('recovered.beam.provenance.uncertaintyStatus does not match the stored ensemble');
            }
          }

          // The stored beam is a COPY of the nominal one; the factory runs no
          // arithmetic of its own. Without this comparison the copy could carry
          // any widths at all and every digest would still reproduce, because
          // none of them hashes a beam number.
          const nominalBeam: unknown = nominal?.beam;
          if ((recovered.beam as Record<string, unknown>).kind !== 'moment') {
            errors.push('sourceRecovery.recovered.beam must be a moment beam');
          } else if (!isRecord(nominalBeam)) {
            errors.push('sourceRecovery.recovered.beam has no nominal beam to be bound to');
          } else if (nominalBeam.kind !== 'moment') {
            errors.push('sourceRecovery.recovered.nominal.beam must be a moment beam when a source beam is stored');
          } else {
            compareBeamPhysics(
              recovered.beam as Record<string, unknown>,
              nominalBeam,
              'sourceRecovery.recovered.beam',
              'sourceRecovery.recovered.nominal.beam',
              errors,
            );
          }
        }

        // Recompute recoveryDigest for calculated status (not on a content hit:
        // the key hashed the very body this digest would be formed over).
        if (errors.length === 0 && nominal && !contentProven) {
          const expectedDigest = recoveryDigestOf({
            calculationVersion: RECOVERY_CALCULATION_VERSION,
            status: 'calculated',
            inputIdentity: value.inputIdentity as SourceRecoveryInputIdentity,
            trainFingerprint,
            evidenceDigest,
            sampling: value.sampling as SourceRecoverySampling,
            tupleIndices,
            momentDigest,
            calibrationDigest,
            conditioning: uncertainty ? uncertainty.conditioning : nominal.conditioning,
          });
          if (recovered.recoveryDigest !== expectedDigest) {
            errors.push('sourceRecovery.recovered.recoveryDigest mismatch');
          }
        }
      }
    }
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  // Step 8: Recalculation. Everything above held the record against itself
  // and against the archive's identities; here it is held against what the
  // archived inputs actually produce. A memo hit stands for this step and the
  // digests re-formed over the same content above, nothing else: the content
  // its key was formed over is byte for byte the one that already reproduced.
  const section = value as SourceRecoveryProjectSection;
  let outcome: Readonly<MemoOutcome>;
  if (remembered !== null) {
    replayRuns.memoHits += 1;
    outcome = remembered;
  } else {
    outcome = replaySourceRecovery(
      {
        fit: archive.campaign,
        train: section.train,
        ensemble: archive.ensemble,
        model: section.model,
        sampling: section.sampling,
        recovered: section.recovered,
      },
      errors,
    );
    if (errors.length > 0) {
      return { ok: false, errors };
    }
    if (memoKey !== null) memoStore(memoKey, outcome);
  }

  return {
    ok: true,
    section,
    archive,
    eligibility: copyEligibility(outcome.eligibility),
    nominalBeam: copyBeam(outcome.nominalBeam),
  };
}

/**
 * The machine-readable reasons behind a list of validator findings.
 *
 * Every replay finding starts with its key and ": " (`RECOVERY_REPLAY_REASONS`);
 * a finding without such a prefix - structure, identity, a digest - is
 * `recovery-record-invalid`. Each key appears once. A calculation-version
 * finding comes first: the validator compares no number of such a record
 * (M2), so it carries no replay accusation, and whatever else is listed is a
 * finding about structure or identity that holds independently of it.
 */
export function sourceRecoveryCheckReasons(errors: readonly string[]): RecoveryCheckReason[] {
  const reasons: RecoveryCheckReason[] = [];
  for (const error of errors) {
    const key: RecoveryCheckReason =
      RECOVERY_REPLAY_REASONS.find((candidate) => error.startsWith(`${candidate}: `)) ?? RECOVERY_RECORD_INVALID;
    if (!reasons.includes(key)) reasons.push(key);
  }
  return reasons.sort(
    (left, right) => Number(right === RECOVERY_RECALCULATION_REQUIRED) - Number(left === RECOVERY_RECALCULATION_REQUIRED),
  );
}

// ----------------------------------------------------------------------------
// Active Beam Binding
// ----------------------------------------------------------------------------

/**
 * Outcome of the binding.
 *
 * Bound: the section the validator checked in the same call and the release it
 * recalculated, so a caller reads the checked record instead of checking it a
 * second time. Neither is a transferable proof - the next reader binds again.
 * Not bound: the findings, and their machine-readable reasons.
 */
export type RecoveredBeamBindingResult =
  | {
      ok: true;
      errors: [];
      section: SourceRecoveryProjectSection;
      eligibility: RecoverSourceEnsembleEligibility | null;
    }
  | { ok: false; errors: string[]; reasons: RecoveryCheckReason[] };

function bindingRefusal(reason: RecoveryCheckReason, errors: string[]): RecoveredBeamBindingResult {
  return { ok: false, errors, reasons: [reason] };
}

/**
 * Is THIS beam the one the stored recovery produced - by recalculation?
 *
 * `validateSourceRecovery` holds a SECTION against the measurement archive and
 * recalculates it. The beam a project actually delivers lives outside that
 * section, and the provenance it carries proves only that a recipe with that
 * digest exists, never that these widths came out of it. So the binding is
 * three-place: the delivered beam, the section and the measurement archive.
 *
 * - Missing context is a named refusal (`recovery-context-missing`), never a
 *   binding against whatever part happens to be there.
 * - The section is checked by the validator - through its content memo, so an
 *   unchanged content costs no second recalculation, and nothing else of the
 *   check is repeated here.
 * - Three copies of the same numbers are then held against each other: the
 *   delivered beam, the stored beam and the nominal beam the RECALCULATION
 *   produced (not the stored copy of it). Three copies edited together agree
 *   with each other and with nothing else; the recalculated one they cannot
 *   reach.
 * - The provenance of the delivered beam has to be the stored beam's, and its
 *   references have to name the section itself.
 *
 * Power is not compared: an operator may re-state it without touching the
 * back-calculation. `createdAt` is not compared either, for the same reason it
 * stays out of the recovery digest - it is metadata, not the calculation.
 */
export function checkRecoveredBeamBinding(
  beam: unknown,
  section: unknown,
  measuredSource: unknown,
): RecoveredBeamBindingResult {
  const errors: string[] = [];

  if (beam === undefined || beam === null || section === undefined || section === null) {
    return bindingRefusal(RECOVERY_CONTEXT_MISSING, [
      `${RECOVERY_CONTEXT_MISSING}: the binding needs the beam, the sourceRecovery section and the measurement archive`,
    ]);
  }
  if (measuredSource === undefined || measuredSource === null) {
    return bindingRefusal(RECOVERY_CONTEXT_MISSING, [
      `${RECOVERY_CONTEXT_MISSING}: the binding needs the measurement archive the section is anchored to; without it the section cannot be recalculated`,
    ]);
  }
  if (!isRecord(beam)) {
    return bindingRefusal(RECOVERED_BEAM_NOT_BOUND, ['beam must be an object']);
  }
  if (beam.kind !== 'moment') {
    return bindingRefusal(RECOVERED_BEAM_NOT_BOUND, ['a beam bound to a recovery must be a moment beam']);
  }
  const provenance = beam.provenance;
  if (!isRecord(provenance) || provenance.schemaVersion !== '2' || provenance.plane !== 'recovered') {
    return bindingRefusal(RECOVERED_BEAM_NOT_BOUND, [
      'beam.provenance must carry schemaVersion "2" and plane "recovered" to be bound to a recovery',
    ]);
  }

  // The one check of the section, through the validator and its memo.
  const verified = verifySourceRecovery(section, measuredSource);
  if (!verified.ok) {
    return { ok: false, errors: verified.errors, reasons: sourceRecoveryCheckReasons(verified.errors) };
  }
  const checked = verified.section;
  const recovered = checked.recovered;
  if (recovered === null || recovered.status !== 'calculated') {
    return bindingRefusal(RECOVERED_BEAM_NOT_BOUND, [
      'sourceRecovery.recovered carries no calculated outcome for this beam',
    ]);
  }
  const stored = recovered.beam as unknown;
  if (!isRecord(stored)) {
    return bindingRefusal(RECOVERED_BEAM_NOT_BOUND, [
      'sourceRecovery.recovered.beam is null: the recovery adopted no source beam',
    ]);
  }
  const recalculated = verified.nominalBeam as unknown;
  if (!isRecord(recalculated) || recalculated.kind !== 'moment') {
    return bindingRefusal(RECOVERED_BEAM_NOT_BOUND, [
      'the recalculated nominal beam is not a moment beam: the beam cannot be bound to a calculation',
    ]);
  }

  compareBeamPhysics(beam, stored, 'beam', 'sourceRecovery.recovered.beam', errors);
  compareBeamPhysics(beam, recalculated, 'beam', 'the recalculated nominal beam', errors);

  const storedProvenance = stored.provenance;
  if (!isRecord(storedProvenance)) {
    errors.push('sourceRecovery.recovered.beam.provenance is missing');
  } else {
    for (const field of RECOVERED_BEAM_PROVENANCE_FIELDS) {
      if (provenance[field] !== storedProvenance[field]) {
        errors.push(`beam.provenance.${field} does not match sourceRecovery.recovered.beam.provenance.${field}`);
      }
    }
  }

  // The stamped references are held against the section itself as well: a
  // beam and a stored beam that were swapped together would otherwise agree
  // with each other and with nothing else.
  if (provenance.recoveryDigest !== recovered.recoveryDigest) {
    errors.push('beam.provenance.recoveryDigest does not match sourceRecovery.recovered.recoveryDigest');
  }
  if (provenance.trainFingerprint !== recovered.nominal.trainFingerprint) {
    errors.push('beam.provenance.trainFingerprint does not match sourceRecovery.recovered.nominal.trainFingerprint');
  }
  if (provenance.campaignFingerprint !== checked.inputIdentity.campaignFingerprint) {
    errors.push('beam.provenance.campaignFingerprint does not match sourceRecovery.inputIdentity.campaignFingerprint');
  }
  if (provenance.fitFingerprint !== checked.inputIdentity.fitFingerprint) {
    errors.push('beam.provenance.fitFingerprint does not match sourceRecovery.inputIdentity.fitFingerprint');
  }

  if (errors.length > 0) return bindingRefusal(RECOVERED_BEAM_NOT_BOUND, errors);
  return { ok: true, errors: [], section: checked, eligibility: verified.eligibility };
}

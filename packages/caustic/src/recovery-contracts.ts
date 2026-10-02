import type {
  BeamInput,
  CausticProvenance,
  ModeForgeProject,
  SimulationWarning,
  SimulationWarningCode,
  ValidationResult,
} from '../../core/src/index.ts';
import type {
  CausticCampaignFit,
  CausticCampaignInput,
  CausticFrameObservation,
  CausticGroupInput,
  CausticPlaneGroup,
  CampaignCalibration,
  MeasuredSourceEnsemble,
  UncertaintyDistribution,
} from './contracts.ts';
import type {
  MeasurementTrain,
  MeasurementTrainDerived,
  MeasurementTrainOptic,
  TrainFocalProbe,
} from './train.ts';
import type {
  MeasurementTrainRecovery,
  MeasurementTrainRecoveryResult,
  RecoveryConditioning,
  RecoveryConditioningAxis,
  RecoveryConditioningStage,
  RecoveryContribution,
  TrainApertureCheck,
  TrainFocalAdvice,
  TrainRejectionReason,
} from './deembed.ts';

// ============================================================================
// Measurement Train Source Recovery Contracts (Stage 2 - P0)
//
// Plan reference: Plan/MESSSTRECKE_RUECKRECHNUNG_PLAN v2.md, Section "Stufe 2".
//
// This module provides the frozen contract interfaces against which lanes
// P, H, F, U, B, and O build concurrently.
//
// Pure contracts and constants only: no calculation logic or runtime validators.
// All lengths are strictly in millimeters (mm). Beam width quantities are
// expressed exclusively via second-moment width (D4sigma) and beam quality factor M2.
// Standard designations are strictly omitted across all identifiers and comments.
// Determinism is contract: all digest and seed fields document their exact scope.
// ============================================================================

// ----------------------------------------------------------------------------
// Constants: Schema & Calculation Versions
// ----------------------------------------------------------------------------

/** Schema version for the project section `project.sourceRecovery` ("1"). */
export const RECOVERY_PROJECT_SCHEMA_VERSION = '1' as const;

/** Schema version for model evidence records (`evidence.schemaVersion`) ("1"). */
export const RECOVERY_EVIDENCE_SCHEMA_VERSION = '1' as const;

/** Schema version for sampling specifications (`sampling.schemaVersion`) ("1"). */
export const RECOVERY_SAMPLING_SCHEMA_VERSION = '1' as const;

/**
 * Calculation version tag for stored recovery outcomes (`recovered.calculationVersion`) ("5").
 *
 * Every change of a core output for the same inputs raises it: numbers, flags,
 * statuses, domain reasons, bands, the draw recipe and the release decision.
 * Localized rendering and additional transport metadata do not. "3" caught up
 * with a246958, which already changed `neededEntryZReason` for a position search
 * without a crossing (`insensitive` became `undetermined`) while the tag stayed
 * at "2". "4" introduces deterministic core math and recipe v2 (Stage 5d).
 * "5" hands the declared source axes to the axis-model gate instead of a fixed
 * lab-decoupled declaration and bounds the aperture clearance of a beam with
 * unknown cross moment conservatively (stage 5c, H-03).
 * A stored outcome of any other version is not compared number by
 * number: it is answered with `RECOVERY_RECALCULATION_REQUIRED`.
 */
export const RECOVERY_CALCULATION_VERSION = '5' as const;

/** Provenance version tag for recovered beams (`provenance.schemaVersion`) ("2"). */
export const RECOVERY_PROVENANCE_SCHEMA_VERSION = '2' as const;

// ----------------------------------------------------------------------------
// Constants: PRNG Seeds
//
// These seed constants guarantee deterministic reproducibility across headless,
// worker, and UI environments. They are contract-level commitments.
// ----------------------------------------------------------------------------

/**
 * Seed for the single stateful mulberry32-v1 PRNG stream generating measurement train
 * geometry draws (length L, entryZ position, focal length f).
 *
 * It is initialized strictly once before the draw loop (R-11, R-12) and never derived
 * from the train fingerprint.
 */
export const TRAIN_DRAW_SEED = 0x4d545231;

/**
 * Seed for the 2048 evidence draws evaluating lab-frame axis coupling compatibility
 * in `assessRecoveryAxisModel` (H-03).
 */
export const RECOVERY_AXIS_MODEL_SEED = 0x4d544132;

/**
 * Generation recipe tag for newly created measured source ensembles.
 * Indicates positive calibration bounds and effective per-axis weighting (M-02, M-04).
 */
export {
  MEASURED_GENERATION_RECIPE_V1,
  MEASURED_GENERATION_RECIPE_V2,
  MEASURED_SOURCE_ENSEMBLE_GENERATION_RECIPE_V1,
  MEASURED_SOURCE_ENSEMBLE_GENERATION_RECIPE_V2,
} from './contracts.ts';

// ----------------------------------------------------------------------------
// Constants: Structured Rejection & Disqualification Reason Keys
//
// Structured string keys for program control; never rely on English free text.
// ----------------------------------------------------------------------------

/** Cross-moment evidence is statistically incompatible with uncoupled orthogonal axes. */
export const RECOVERY_REASON_COUPLED_SOURCE_UNSUPPORTED = 'coupled-source-unsupported' as const;

/** Insufficient multi-frame repeat observations to evaluate cross-moment coupling. */
export const RECOVERY_REASON_COUPLING_EVIDENCE_UNAVAILABLE = 'coupling-evidence-unavailable' as const;

/** The plane values carry no usable variance, so the joint coupling test has no scale (I-69). */
export const RECOVERY_REASON_COUPLING_VARIANCE_UNAVAILABLE = 'coupling-variance-unavailable' as const;

/** Dependence between geometry uncertainties is unspecified; prevents source adoption. */
export const RECOVERY_REASON_GEOMETRY_DEPENDENCE_UNKNOWN = 'geometry-dependence-unknown' as const;

/** Required geometry uncertainty distribution is unknown; sensitivity probe cannot certify source. */
export const RECOVERY_REASON_GEOMETRY_UNCERTAINTY_UNKNOWN = 'geometry-uncertainty-unknown' as const;

/** Stored measured ensemble lacks verified generation recipe; requires regeneration before recovery. */
export const RECOVERY_REASON_MEASUREMENT_GENERATION_UNVERIFIED = 'measurement-generation-unverified' as const;

/** Stored measured ensemble was generated with an older recipe; requires regeneration from original observations. */
export const RECOVERY_REASON_MEASUREMENT_GENERATION_RECALCULATION_REQUIRED =
  'measurement-generation-recalculation-required' as const;

/** Aperture reserve is insufficient to rule out clipping for rotated/elliptical beams. */
export const RECOVERY_REASON_APERTURE_COUPLING_UNRESOLVED = 'aperture-coupling-unresolved' as const;

/** Explanatory outcome reasons for entryZ position bound interval search (§2.3 / Plan line 231). */
export const POSITION_BOUND_INSENSITIVE = 'insensitive' as const;
export const POSITION_BOUND_UNREACHABLE = 'unreachable' as const;
export const POSITION_BOUND_UNDETERMINED = 'undetermined' as const;

/** Unquantified model tags (§2.2 / Plan lines 202, 301). */
export const RECOVERY_UNQUANTIFIED_TRAIN_STACK_MODEL = 'train-stack-model' as const;
export const RECOVERY_UNQUANTIFIED_UPSTREAM_BACKGROUND_MODEL = 'upstream-background-model' as const;

// ----------------------------------------------------------------------------
// Constants: Replay (Stage 5b - binding by recalculation)
//
// `validateSourceRecovery` does not believe a stored outcome, it recalculates
// it from the archived inputs and holds the stored body against the result.
// Its `errors` stay strings; every replay finding starts with one of the keys
// below followed by ": ", so a caller can tell them apart by prefix.
// ----------------------------------------------------------------------------

/**
 * The stored outcome carries another calculation version. It is not compared
 * number by number and it is not accused of tampering: it has to be
 * recalculated from its archived inputs.
 */
export const RECOVERY_RECALCULATION_REQUIRED = 'recovery-recalculation-required' as const;

/** The archived campaign fit does not reproduce its own stamp (`campaignFitFingerprint`). */
export const RECOVERY_REPLAY_FIT_MISMATCH = 'fit-fingerprint-mismatch' as const;

/** The stored nominal outcome is not what `deembedCampaignFit(fit, train)` returns. */
export const RECOVERY_REPLAY_NOMINAL_MISMATCH = 'nominal-recovery-mismatch' as const;

/** The stored axis-model verdict (status, reasons, evidence digest) does not reproduce. */
export const RECOVERY_REPLAY_MODEL_MISMATCH = 'model-recovery-mismatch' as const;

/** The stored uncertainty is not what `recoverSourceEnsemble` returns for the archived inputs. */
export const RECOVERY_REPLAY_ENSEMBLE_MISMATCH = 'ensemble-recovery-mismatch' as const;

/** The stored outcome kind or its refusal reasons do not reproduce. */
export const RECOVERY_REPLAY_OUTCOME_MISMATCH = 'outcome-recovery-mismatch' as const;

/** A stored source beam whose recalculated release does not allow one. */
export const RECOVERY_REPLAY_RELEASE_MISMATCH = 'release-recovery-mismatch' as const;

export type RecoveryReplayReason =
  | typeof RECOVERY_RECALCULATION_REQUIRED
  | typeof RECOVERY_REPLAY_FIT_MISMATCH
  | typeof RECOVERY_REPLAY_NOMINAL_MISMATCH
  | typeof RECOVERY_REPLAY_MODEL_MISMATCH
  | typeof RECOVERY_REPLAY_ENSEMBLE_MISMATCH
  | typeof RECOVERY_REPLAY_OUTCOME_MISMATCH
  | typeof RECOVERY_REPLAY_RELEASE_MISMATCH;

/** Every replay key, in the order a caller reading `errors` by prefix should try them. */
export const RECOVERY_REPLAY_REASONS: readonly RecoveryReplayReason[] = [
  RECOVERY_RECALCULATION_REQUIRED,
  RECOVERY_REPLAY_FIT_MISMATCH,
  RECOVERY_REPLAY_NOMINAL_MISMATCH,
  RECOVERY_REPLAY_MODEL_MISMATCH,
  RECOVERY_REPLAY_ENSEMBLE_MISMATCH,
  RECOVERY_REPLAY_OUTCOME_MISMATCH,
  RECOVERY_REPLAY_RELEASE_MISMATCH,
];

// ----------------------------------------------------------------------------
// Constants: Check reasons of the integration (Stage 5b)
//
// The factory and the beam binding reach the section only through the
// validator, and they have to be able to say why they did not, in keys a
// caller can act on rather than in prose.
// ----------------------------------------------------------------------------

/**
 * A check that needs the whole context - measurement archive, section and,
 * for the binding, the beam - was handed less. Nothing is assumed in place of
 * the missing part.
 */
export const RECOVERY_CONTEXT_MISSING = 'recovery-context-missing' as const;

/**
 * The section does not pass the validator for a cause that is no replay
 * finding: structure, identity against the archive, a digest that does not
 * reproduce.
 */
export const RECOVERY_RECORD_INVALID = 'recovery-record-invalid' as const;

/** The beam a project delivers is not the one its checked section produced. */
export const RECOVERED_BEAM_NOT_BOUND = 'recovered-beam-not-bound' as const;

/** Machine-readable reasons of a refused validation, factory run or beam binding. */
export type RecoveryCheckReason =
  | RecoveryReplayReason
  | typeof RECOVERY_CONTEXT_MISSING
  | typeof RECOVERY_RECORD_INVALID
  | typeof RECOVERED_BEAM_NOT_BOUND;

/**
 * Tolerances of the replay comparison: none. Numbers must be finite and equal
 * with the canonical `-0 = 0` - the one difference a JSON round trip itself
 * erases - and never through `Object.is`. The domain budgets for covariance,
 * cross moments and null compatibility are separate and are not binding
 * tolerances.
 */
export const RECOVERY_REPLAY_ATOL = 0;
export const RECOVERY_REPLAY_RTOL = 0;

// ----------------------------------------------------------------------------
// Constants: Warning Codes (Stage 4 / Lane O)
// ----------------------------------------------------------------------------

export const CAUSTIC_TRAIN_CONDITIONING = 'CAUSTIC_TRAIN_CONDITIONING' as const;
export const CAUSTIC_TRAIN_SOURCE_REFUSED = 'CAUSTIC_TRAIN_SOURCE_REFUSED' as const;
export const CAUSTIC_TRAIN_APERTURE_RISK = 'CAUSTIC_TRAIN_APERTURE_RISK' as const;
export const CAUSTIC_TRAIN_APERTURE_CLIPPED = 'CAUSTIC_TRAIN_APERTURE_CLIPPED' as const;
export const CAUSTIC_TRAIN_CONDITIONING_PROBE = 'CAUSTIC_TRAIN_CONDITIONING_PROBE' as const;
export const CAUSTIC_SOURCE_AT_MEASUREMENT_PLANE = 'CAUSTIC_SOURCE_AT_MEASUREMENT_PLANE' as const;
export const CAUSTIC_TRAIN_LONGER_FOCAL_LENGTH = 'CAUSTIC_TRAIN_LONGER_FOCAL_LENGTH' as const;

// ----------------------------------------------------------------------------
// Union Types: Warning & Reason Keys
// ----------------------------------------------------------------------------

export type RecoveryWarningCode =
  | typeof CAUSTIC_TRAIN_CONDITIONING
  | typeof CAUSTIC_TRAIN_SOURCE_REFUSED
  | typeof CAUSTIC_TRAIN_APERTURE_RISK
  | typeof CAUSTIC_TRAIN_APERTURE_CLIPPED
  | typeof CAUSTIC_TRAIN_CONDITIONING_PROBE
  | typeof CAUSTIC_SOURCE_AT_MEASUREMENT_PLANE
  | typeof CAUSTIC_TRAIN_LONGER_FOCAL_LENGTH;

export type RecoveryReasonCode =
  | typeof RECOVERY_REASON_COUPLED_SOURCE_UNSUPPORTED
  | typeof RECOVERY_REASON_COUPLING_EVIDENCE_UNAVAILABLE
  | typeof RECOVERY_REASON_GEOMETRY_DEPENDENCE_UNKNOWN
  | typeof RECOVERY_REASON_GEOMETRY_UNCERTAINTY_UNKNOWN
  | typeof RECOVERY_REASON_MEASUREMENT_GENERATION_UNVERIFIED
  | typeof RECOVERY_REASON_MEASUREMENT_GENERATION_RECALCULATION_REQUIRED
  | typeof RECOVERY_REASON_APERTURE_COUPLING_UNRESOLVED;

export type RecoveryModelStatus = 'compatible-assumption' | 'coupled' | 'undetermined';

export type RecoveryAxisDeclaration = 'lab-decoupled' | 'unconfirmed';

export type RecoverySamplingDependence = 'independent' | 'joint-normal' | 'unspecified';

export type RecoveryApertureStatus = 'clear' | 'risk' | 'clipped' | 'not-declared' | 'unavailable';

export type PositionBoundReason =
  | typeof POSITION_BOUND_INSENSITIVE
  | typeof POSITION_BOUND_UNREACHABLE
  | typeof POSITION_BOUND_UNDETERMINED;

export type RecoveryUnquantifiedTag =
  | typeof RECOVERY_UNQUANTIFIED_TRAIN_STACK_MODEL
  | typeof RECOVERY_UNQUANTIFIED_UPSTREAM_BACKGROUND_MODEL;

export type BundleInterpretationStatus = 'source-ready' | 'measured-offer' | 'campaign' | 'refused';

export type BundleInterpretationMode = 'beamline-source' | 'caustic-tab';

export type RecoveryModelReason =
  | typeof RECOVERY_REASON_COUPLED_SOURCE_UNSUPPORTED
  | typeof RECOVERY_REASON_COUPLING_EVIDENCE_UNAVAILABLE
  | typeof RECOVERY_REASON_COUPLING_VARIANCE_UNAVAILABLE
  | 'insufficient-repeats'
  | 'rank-deficient'
  | 'unresolved-source-product'
  | 'significant-cross-moments';

export type RecoveryApertureReason =
  | typeof RECOVERY_REASON_APERTURE_COUPLING_UNRESOLVED
  | 'aperture-clipped'
  | 'aperture-risk'
  | 'not-declared'
  | 'unavailable';

export type RecoveryRefusalReason =
  | TrainRejectionReason
  | RecoveryReasonCode
  | RecoveryModelReason
  | RecoveryApertureReason
  | 'conditioning-blocked'
  | 'model-unconfirmed'
  | 'ensemble-unverified'
  | 'rejection-rate-excessive';

export type RecoveryEligibilityReason =
  | RecoveryRefusalReason
  // The conditioning withholds the source because the survivors do not reach
  // the stabilized outer band ranks, while the stage itself does not block.
  | 'conditioning-edges-unidentified'
  | 'conditioning-review'
  | 'model-review'
  | 'aperture-review'
  // The factory reads the fit-owned provenance off the archived fit and re-runs
  // the axis-model gate against it. A fit that is missing, does not reproduce
  // its own stamp or is not the one the input identity names proves neither,
  // so the source is refused instead of published with substitute flags.
  | 'fit-unconfirmed'
  // Stage 5b: the factory checks the complete section through the validator.
  // A section that does not reproduce is refused with the finding's own key
  // (a fit stamp that does not reproduce is `fit-unconfirmed`, a model verdict
  // that does not reproduce `model-unconfirmed`), never with a guessed cause.
  | 'recovery-recalculation-required'
  | 'nominal-recovery-mismatch'
  | 'ensemble-recovery-mismatch'
  | 'outcome-recovery-mismatch'
  | 'release-recovery-mismatch'
  | 'recovery-record-invalid'
  | 'recovery-context-missing'
  // A section that notes a train but carries no calculated outcome.
  | 'recovery-not-calculated';

// ----------------------------------------------------------------------------
// Provenance Version 2 & Moment Beam Types
//
// packages/core/src/contracts.ts defines CausticProvenance with schemaVersion: "1".
// Lane P will subsequently expand CausticProvenance in packages/core into a
// discriminated union over schemaVersion "1" and "2".
// Until that core update lands, these types define the target contract here.
// ----------------------------------------------------------------------------

/** Legacy provenance record from direct measurement campaigns (schemaVersion "1"). */
export type CausticProvenanceV1 = CausticProvenance;

/**
 * Provenance version 2 for a beam retained at the measurement reference plane.
 * Train and recovery references are forbidden to prevent ambiguous attribution.
 */
export type CausticProvenanceV2Measured = {
  schemaVersion: '2';
  plane: 'measured';
  campaignFingerprint: string;
  fitFingerprint: string;
  ensembleDigest?: string;
  ensembleCalibrationDigest?: string;
  zRefMm: number;
  source: 'intrinsic' | 'delivered-sample' | 'delivered-population';
  fitStatusX: 'ready' | 'review';
  fitStatusY: 'ready' | 'review';
  uncertaintyStatus: 'complete' | 'review';
  m2CanonicalizedX: boolean;
  m2CanonicalizedY: boolean;
  createdAt: string;
  trainFingerprint?: never;
  recoveryDigest?: never;
};

/**
 * Provenance version 2 for a back-calculated source beam.
 *
 * Mandatory references:
 * - `trainFingerprint`: canonical fingerprint of the measurement train.
 * - `recoveryDigest`: digest of the complete recovery calculation body.
 * - `ensembleDigest`: digest of the recovered source ensemble moment columns.
 * - `ensembleCalibrationDigest`: digest of the source ensemble calibration columns.
 * - `zRefMm`: strictly 0 mm because the source plane defines coordinate origin z = 0.
 */
export type CausticProvenanceV2Recovered = {
  schemaVersion: '2';
  plane: 'recovered';
  campaignFingerprint: string;
  fitFingerprint: string;
  ensembleDigest: string;
  ensembleCalibrationDigest: string;
  zRefMm: 0;
  trainFingerprint: string;
  recoveryDigest: string;
  source: 'intrinsic' | 'delivered-sample' | 'delivered-population';
  fitStatusX: 'ready' | 'review';
  fitStatusY: 'ready' | 'review';
  uncertaintyStatus: 'complete' | 'review';
  m2CanonicalizedX: boolean;
  m2CanonicalizedY: boolean;
  createdAt: string;
};

/** Discriminated union of version-2 provenance records. */
export type CausticProvenanceV2 =
  | CausticProvenanceV2Measured
  | CausticProvenanceV2Recovered;

/**
 * Extended provenance union covering legacy version 1 and new version 2.
 * Target contract for packages/core/src/contracts.ts.
 */
export type CausticProvenanceExtended =
  | CausticProvenanceV1
  | CausticProvenanceV2;

/**
 * Moment beam input with extended provenance capability.
 * Enables recovered source beams with schemaVersion "2" provenance while
 * remaining structurally compatible with BeamInput.
 */
export type MomentBeam = Omit<
  Extract<BeamInput, { kind: 'moment' }>,
  'provenance'
> & {
  provenance?: CausticProvenanceExtended;
};

/** Specialized moment beam carrying verified recovered version-2 provenance. */
export type RecoveredMomentBeam = Omit<
  Extract<BeamInput, { kind: 'moment' }>,
  'provenance'
> & {
  provenance: CausticProvenanceV2Recovered;
};

// ----------------------------------------------------------------------------
// Input Identity
// ----------------------------------------------------------------------------

/**
 * Unchanged input identity linking the recovery back to the immutable measurement archive.
 *
 * - `campaignFingerprint`: SHA-256 over canonical campaign input.
 * - `fitFingerprint`: SHA-256 over canonical campaign fit.
 * - `measuredEnsembleDigest`: SHA-256 over the six moment columns and flags.
 * - `measuredCalibrationDigest`: SHA-256 over calibration columns; strictly null for legacy v1 ensembles.
 * - `measuredGenerationRecipe`: recipe tag; null if generation recipe was unverified.
 */
export type SourceRecoveryInputIdentity = {
  campaignFingerprint: string;
  fitFingerprint: string;
  measuredEnsembleDigest: string;
  measuredCalibrationDigest: string | null;
  measuredGenerationRecipe: string | null;
};

export type RecoveryInputIdentity = SourceRecoveryInputIdentity;

// ----------------------------------------------------------------------------
// Model & Evidence (Lane H)
// ----------------------------------------------------------------------------

/**
 * Aggregation options archived with the evidence to allow exact re-evaluation.
 *
 * `calibration` is MANDATORY: it is the full calibration of the campaign fit
 * order the evidence belongs to, and it is what the coupling gate hashes into
 * `campaignFingerprintFromGroups` to decide whether these nominal groups are
 * the ones THAT fit consumed. Without it a body cannot state which campaign it
 * came from, and the gate refuses it by name (`calibration-missing`) rather
 * than guessing a calibration from ensemble draws, per-frame pixel pitches or
 * defaults - a guess would bind the body to a campaign nobody measured.
 *
 * The per-plane seeds are deliberately NOT repeated here: they are part of the
 * fingerprint-covered group body (`jitter.seed`, `jitter.nullDraws`), so a
 * second copy could disagree with the one the aggregation really used.
 */
export type SourceRecoveryAggregationOptions = {
  calibration: CampaignCalibration;
  nullDraws?: number;
  seed?: number;
  source?: CausticCampaignInput['source'];
  [key: string]: unknown;
};

/**
 * Raw observation and group evidence supporting the model declaration.
 *
 * Preserves raw observations (without image pixel payloads) and nominal plane groups
 * so that second-moment matrices (Cxx, Cyy, Cxy), centroid jitter, and weightings
 * can be verified without access to an open campaign file.
 *
 * `evidenceDigest`: SHA-256 over canonical JSON of this complete evidence structure.
 */
export type SourceRecoveryModelEvidence = {
  schemaVersion: typeof RECOVERY_EVIDENCE_SCHEMA_VERSION;
  source: CausticCampaignInput['source'];
  groups: CausticGroupInput[];
  nominalGroups: CausticPlaneGroup[];
  aggregationOptions: SourceRecoveryAggregationOptions;
  evidenceDigest: string;
};

export type RecoveryModelEvidence = SourceRecoveryModelEvidence;

/**
 * Source recovery model declaration and coupling check outcome.
 *
 * Represents an explicit declared assumption (`axes`) verified against multi-frame evidence (`status`).
 * Never claims an identified complete 4x4 beam matrix when only orthogonal laboratory axes are verified.
 */
export type SourceRecoveryModel = {
  axes: RecoveryAxisDeclaration;
  status: RecoveryModelStatus;
  reasons: RecoveryModelReason[];
  evidence: SourceRecoveryModelEvidence;
  evidenceDigest: string;
};

export type RecoveryModel = SourceRecoveryModel;

// ----------------------------------------------------------------------------
// Sampling Specification (Lane U)
// ----------------------------------------------------------------------------

/**
 * Geometry error sampling configuration for Monte Carlo back-calculation.
 *
 * - `independent`: geometry errors (L, entryZ, focal length) are mutually independent.
 * - `joint-normal`: 3x3 covariance matrix given in the strict order [L, entryZ, f], in mm^2.
 *   In surface-stack optics where focal length is not a free variable, row 2 and column 2
 *   must be strictly zero. Diagonal elements must match individual sigma^2 within rtol 1e-12.
 * - `unspecified`: dependence is not stated; allows diagnostic runs but prevents source adoption.
 *
 * `measurementIndependenceConfirmed`: explicit declaration that geometry variations
 * are independent from campaign measurement errors.
 */
export type SourceRecoverySampling = {
  schemaVersion: typeof RECOVERY_SAMPLING_SCHEMA_VERSION;
  geometryDependence: RecoverySamplingDependence;
  covarianceMm2?: [[number, number, number], [number, number, number], [number, number, number]] | number[][];
  measurementIndependenceConfirmed: boolean;
};

export type RecoverySampling = SourceRecoverySampling;

// ----------------------------------------------------------------------------
// Uncertainty & Bands (Lane U)
// ----------------------------------------------------------------------------

export type RecoveryIntervalKey = 'w0x' | 'w0y' | 'z0x' | 'z0y' | 'm2x' | 'm2y';

/**
 * Quantile summary for a single recovered physical quantity.
 *
 * All lengths in millimeters (mm).
 * `spreadRelative`: max(|q025 - wNom|, |q975 - wNom|) / wNom (dimensionless).
 * `spreadAbsoluteMm`: max(|q025 - zNom|, |q975 - zNom|) in mm.
 */
export type RecoveryQuantityInterval = {
  nominal: number;
  q16: number;
  q84: number;
  q025: number;
  q975: number;
  spreadRelative?: number;
  spreadAbsoluteMm?: number;
  rankError?: number;
};

/** Complete set of marginal quantile intervals across both laboratory axes. */
export type RecoveryBandsProduct = Record<RecoveryIntervalKey, RecoveryQuantityInterval>;

export type RecoverySamplingErrors = {
  nDraws: number;
  validCount: number;
  invalidCount: number;
  rankErrorShiftStandardDeviations: number;
  [key: string]: unknown;
};

/**
 * Complete uncertainty container for the back-calculated source ensemble.
 *
 * Wraps the source ensemble (schemaVersion "2", output zScale=1, zOffsetMm=0, zRefMm=0)
 * in source coordinates, tracking retained tuple indices, rejection counts,
 * separated diagnostic bands, and stabilized rank intervals.
 */
export type RecoveryUncertainty = {
  coordinateFrame: 'source';
  ensemble: MeasuredSourceEnsemble;
  tupleIndices: number[];
  rejectionsByReason: Record<string, number>;
  measurementBands: RecoveryBandsProduct;
  trainBands: RecoveryBandsProduct;
  combinedBands: RecoveryBandsProduct;
  conditioning: RecoveryConditioning;
  method: string;
  samplingErrors: RecoverySamplingErrors;
};

// ----------------------------------------------------------------------------
// Stored Recovery (Discriminated Union)
// ----------------------------------------------------------------------------

/**
 * Outcome when back-calculation was refused due to physical or conditioning barriers
 * (e.g. aperture clipping, excessive waist uncertainty, unconfirmed coupling).
 *
 * Does not invent nominal beam values that were rejected. `beam: null` guarantees
 * that an uncertified source cannot be mistakenly adopted into the beamline.
 */
export type StoredRecoveryRefused = {
  status: 'refused';
  /**
   * The version the outcome was calculated under. A writer states
   * `RECOVERY_CALCULATION_VERSION`; a reader has to be able to hold any other
   * value as well, because a stored record is a claim that the validator
   * answers with `RECOVERY_RECALCULATION_REQUIRED` - it cannot be ruled out by
   * a type.
   */
  calculationVersion: string;
  recoveryDigest: string;
  reasons: RecoveryRefusalReason[];
  inputIdentity: SourceRecoveryInputIdentity;
  beam: null;
};

/**
 * Outcome when nominal back-calculation succeeded.
 *
 * `nominal`: nominal diagnosis values, retained even when adoption is withheld.
 * `uncertainty`: full ensemble uncertainty evaluation, or null if only nominal run occurred.
 * `beam`: source beam ready for beamline adoption, or null if adoption criteria are not met.
 */
export type StoredRecoveryCalculated = {
  status: 'calculated';
  /** See `StoredRecoveryRefused.calculationVersion`. */
  calculationVersion: string;
  recoveryDigest: string;
  nominal: MeasurementTrainRecovery;
  uncertainty: RecoveryUncertainty | null;
  beam: MomentBeam | null;
};

/**
 * Stored recovery outcome: discriminated union over `status: "refused" | "calculated"`.
 *
 * `recoveryDigest`: SHA-256 over canonical JSON of the recovery recipe body:
 * calculationVersion, status, inputIdentity, trainFingerprint, evidenceDigest,
 * sampling, draw sequence seeds, column digests, conditioning, and refusal/eligibility reasons.
 */
export type StoredRecovery = StoredRecoveryRefused | StoredRecoveryCalculated;

// ----------------------------------------------------------------------------
// Project Section: `project.sourceRecovery`
// ----------------------------------------------------------------------------

/**
 * Dedicated project section storing measurement train configuration and recovery results.
 *
 * `recovered: null` indicates that a measurement train has been noted but not yet calculated.
 */
export type SourceRecoveryProjectSection = {
  schemaVersion: typeof RECOVERY_PROJECT_SCHEMA_VERSION;
  train: MeasurementTrain;
  inputIdentity: SourceRecoveryInputIdentity;
  model: SourceRecoveryModel;
  sampling: SourceRecoverySampling;
  recovered: null | StoredRecovery;
};

// ============================================================================
// Frozen Package Boundaries (Signature Types)
//
// Defined strictly as input/output types and function signatures.
// Implementations are provided exclusively by their respective owning lanes.
// ============================================================================

// ----------------------------------------------------------------------------
// 1. Lane H: `assessRecoveryAxisModel`
// ----------------------------------------------------------------------------

export type AssessRecoveryAxisModelInput = {
  fit: CausticCampaignFit;
  evidence: SourceRecoveryModelEvidence;
  axesDeclared: RecoveryAxisDeclaration;
};

export type AssessRecoveryAxisModelResult = {
  status: RecoveryModelStatus;
  reasons: RecoveryModelReason[];
  evidenceDigest: string;
};

export type AssessRecoveryAxisModelFn = (
  input: AssessRecoveryAxisModelInput,
) => AssessRecoveryAxisModelResult;

// ----------------------------------------------------------------------------
// 2. Lane H: `assessRecoveryAperture`
// ----------------------------------------------------------------------------

export type AssessRecoveryApertureInput = {
  source: BeamInput | MomentBeam;
  train: MeasurementTrain;
  spatialCrossMoments?: { covXyMm2?: number; [key: string]: unknown } | null;
};

export type AssessRecoveryApertureResult = {
  status: RecoveryApertureStatus;
  minMarginModel: number | null;
  minMarginLower: number | null;
  sourceAllowed: boolean;
  reasons: RecoveryApertureReason[];
  bindingPlane: {
    componentId: string;
    surfaceIndex: number;
    plane: 'entry' | 'surface' | 'exit';
    marginModel: number;
  } | null;
};

export type AssessRecoveryApertureFn = (
  input: AssessRecoveryApertureInput,
) => AssessRecoveryApertureResult;

// ----------------------------------------------------------------------------
// 3. Lane U: `recoverSourceEnsemble`
// ----------------------------------------------------------------------------

export type RecoverSourceEnsembleInput = {
  fit: CausticCampaignFit;
  train: MeasurementTrain;
  ensemble: MeasuredSourceEnsemble;
  modelEvidence: SourceRecoveryModelEvidence;
  sampling: SourceRecoverySampling;
  /** The declaration reaches the axis-model gate unchanged; missing means 'unconfirmed'. */
  axesDeclared?: RecoveryAxisDeclaration;
};

export type RecoverSourceEnsembleEligibility = {
  allowed: boolean;
  reasons: RecoveryEligibilityReason[];
};

export type RecoverSourceEnsembleResult =
  | {
      status: 'refused';
      reasons: RecoveryRefusalReason[];
    }
  | {
      status: 'calculated';
      nominal: MeasurementTrainRecovery;
      uncertainty: RecoveryUncertainty | null;
      eligibility: RecoverSourceEnsembleEligibility;
    };

export type RecoverSourceEnsembleFn = (
  input: RecoverSourceEnsembleInput,
) => RecoverSourceEnsembleResult;

// ----------------------------------------------------------------------------
// 4. Lane P: `createRecoveredMomentBeam`
// ----------------------------------------------------------------------------

/** The two values a caller may hand the factory: metadata, outside every digest. */
export type CreateRecoveredMomentBeamOptions = {
  powerW?: number;
  createdAt?: string;
};

/**
 * Input of the factory (stage 5b, frozen before the integration).
 *
 * The factory is handed the whole context and nothing else: the measurement
 * archive and the complete section - with `recovered.beam: null` before the
 * factory ran (L5). Both are `unknown` on purpose: the factory believes neither
 * and reaches them only through `validateSourceRecovery`. A missing one is
 * refused by name (`recovery-context-missing`).
 */
export type CreateRecoveredMomentBeamInput = {
  measuredSource: unknown;
  section: unknown;
  options?: CreateRecoveredMomentBeamOptions;
};

export type CreateRecoveredMomentBeamResult =
  | {
      ok: true;
      beam: MomentBeam;
    }
  | {
      ok: false;
      reasons: RecoveryEligibilityReason[];
      /** The validator's own findings where the section did not pass it; detail, not a second key. */
      errors?: string[];
    };

export type CreateRecoveredMomentBeamFn = (
  input: CreateRecoveredMomentBeamInput,
) => CreateRecoveredMomentBeamResult;

// ----------------------------------------------------------------------------
// 5. Lane P: `validateSourceRecovery`
// ----------------------------------------------------------------------------

export type ValidateSourceRecoveryInput = {
  section: unknown;
  measuredSource: unknown;
};

/**
 * Outcome of the section validator.
 *
 * A success may carry the release the validator RECALCULATED from the archived
 * inputs: `null` where there is no stored outcome to recalculate
 * (`recovered: null`), otherwise the verdict of the replay. It is computed, never
 * read off the file, and it is not a transferable proof of trust - the next
 * reader validates again.
 */
export type ValidateSourceRecoveryResult =
  | (Extract<ValidationResult<SourceRecoveryProjectSection>, { ok: true }> & {
      eligibility?: RecoverSourceEnsembleEligibility | null;
    })
  | Extract<ValidationResult<SourceRecoveryProjectSection>, { ok: false }>;

export type ValidateSourceRecoveryFn = (
  value: unknown,
  measuredSource: unknown,
) => ValidateSourceRecoveryResult;

// ----------------------------------------------------------------------------
// 6. Lane I: `selectActiveSourceEnsemble`
// ----------------------------------------------------------------------------

export type SelectActiveSourceEnsembleInput = {
  project: ModeForgeProject | unknown;
};

export type ActiveSourceEnsembleSelection = {
  plane: 'measured' | 'recovered';
  ensemble: MeasuredSourceEnsemble;
  momentDigest: string;
  calibrationDigest: string | null;
  recoveryDigest: string | null;
  zRefMm: number;
};

export type SelectActiveSourceEnsembleResult = ActiveSourceEnsembleSelection | null;

export type SelectActiveSourceEnsembleFn = (
  project: ModeForgeProject | unknown,
) => SelectActiveSourceEnsembleResult;

// ----------------------------------------------------------------------------
// 7. Lane B: `interpretCausticBundle`
// ----------------------------------------------------------------------------

export type ProjectParserFn = (json: unknown) => ValidationResult<ModeForgeProject>;

export type InterpretCausticBundleInput = {
  opened: unknown;
  mode: BundleInterpretationMode;
  parseProject: ProjectParserFn;
};

export type InterpretCausticBundleResult =
  | {
      status: 'source-ready';
      beam: MomentBeam;
      measuredSource: unknown;
      sourceRecovery: SourceRecoveryProjectSection;
      warnings: SimulationWarning[];
    }
  | {
      status: 'measured-offer';
      beam: MomentBeam;
      measuredSource: unknown;
      warnings: SimulationWarning[];
      reasons: string[];
    }
  | {
      status: 'campaign';
      campaignFit: CausticCampaignFit;
      ensemble?: MeasuredSourceEnsemble;
      project?: ModeForgeProject;
      train?: MeasurementTrain;
      warnings: SimulationWarning[];
    }
  | {
      status: 'refused';
      reasons: string[];
      warnings: SimulationWarning[];
    };

export type InterpretCausticBundleFn = (
  input: InterpretCausticBundleInput,
) => InterpretCausticBundleResult;

// ----------------------------------------------------------------------------
// 8. Lane O: `recoveryWarnings`
// ----------------------------------------------------------------------------

export type RecoveryFocalAdviceValues = {
  currentFocalMm: number;
  suggestedFocalMm: number;
  currentToleranceUm: number;
  suggestedToleranceUm: number;
};

export type RecoveryWarningsInput = {
  recoveryResult?: RecoverSourceEnsembleResult | MeasurementTrainRecoveryResult | null;
  activePlane?: 'measured' | 'recovered';
  conditioning?: RecoveryConditioning | null;
  aperture?: TrainApertureCheck | AssessRecoveryApertureResult | null;
  probeMm?: number;
  focalAdvice?: RecoveryFocalAdviceValues | null;
};

/**
 * Recovery warning item providing numeric/structural detail fields alongside
 * standard simulation warning properties.
 */
export type RecoverySimulationWarning = Omit<SimulationWarning, 'code'> & {
  code: RecoveryWarningCode | SimulationWarningCode;
  detail?: string;
  suggestedFocalMm?: number;
  currentFocalMm?: number;
  suggestedToleranceUm?: number;
  currentToleranceUm?: number;
  probeMm?: number;
};

export type RecoveryWarningsResult = SimulationWarning[];

export type RecoveryWarningsFn = (
  input: RecoveryWarningsInput,
) => RecoveryWarningsResult;


// ---------------------------------------------------------------------------
// Re-exports of the stage-one surface this contract builds on.
//
// The contract is meant to be the ONE import point for every lane that builds
// against it. Without these, a lane reaching for `RecoveryConditioning` gets
// "declares it locally, but it is not exported" and has to know that the type
// really lives in `deembed.ts` - knowledge the contract exists to hide.
// ---------------------------------------------------------------------------

export type {
  MeasurementTrain,
  MeasurementTrainDerived,
  MeasurementTrainOptic,
  TrainFocalProbe,
} from './train.ts';

export type {
  MeasurementTrainRecovery,
  MeasurementTrainRecoveryResult,
  RecoveryConditioning,
  RecoveryConditioningAxis,
  RecoveryConditioningStage,
  RecoveryContribution,
  TrainApertureCheck,
  TrainFocalAdvice,
  TrainRejectionReason,
} from './deembed.ts';

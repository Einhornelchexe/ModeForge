export type * from "./contracts.ts";

// Stage 1A-A — caustic physics (Pack-1-Plan v6 §5, §7.4).
export {
  campaignFitFingerprint,
  campaignFingerprintFromGroups,
  campaignInputFingerprint,
  canonicalJson,
  fingerprintHex,
  fingerprintOf,
  observationFingerprint,
  planeGroupFingerprint,
} from "./fingerprint.ts";
export {
  KAPPA_R_BLOCKED,
  KAPPA_R_REVIEW,
  buildScaling,
  fitQuadratic,
  pivotedHouseholderQr,
  quadraticDesignMatrix,
} from "./scaling.ts";
export type { QrFactorization, QuadraticFit, QuadraticScaling } from "./scaling.ts";
export {
  CAUSTIC_GATE_LEVEL,
  CAUSTIC_NULL_DRAWS,
  bootstrapAggregateVariance,
  lackOfFit,
  lackOfFitForAxis,
  lackOfFitStatistic,
  normalStream,
  orderStatisticQuantile,
} from "./lof.ts";
export type { LackOfFitInput, LackOfFitResult } from "./lof.ts";
export {
  DELIVERED_POPULATION_COMPLETE_MIN_FRAMES,
  POPULATION_MIN_FRAMES,
  POPULATION_MIN_NU_W,
  addSym2,
  aggregateCausticPlaneGroup,
  choleskySym2,
  computeNuW,
  eigenvaluesSym2,
  energyWeights,
  frameWeights,
  jitterNullQuantiles,
  jitterQuantities,
  normalizeWeights,
  psdProjectSym2,
  scaleSym2,
  smallestEigenvalue,
  upperConfidenceJitterScale,
  UPPER_BOUND_CONFIDENCE,
  UPPER_BOUND_MAX_BISECTIONS,
  UPPER_BOUND_TOLERANCE,
  weightedBootstrapAggregateVariance,
} from "./group.ts";
export type {
  AggregateOptions,
  JitterNullQuantiles,
  JitterQuantities,
  Sym2,
  UpperBoundResult,
} from "./group.ts";
export {
  M2_BOUNDARY_TOLERANCE,
  MIN_GROUPS_FOR_FIT,
  READY_MIN_FAR,
  READY_MIN_GROUPS,
  READY_MIN_NEAR,
  READY_MIN_PER_SIDE,
  WLS_MIN_FRAMES,
  fitAggregatedCampaign,
  fitCausticCampaign,
  campaignFingerprintFromInput,
} from "./fit.ts";
export {
  applyOverride,
  campaignPlaneStatus,
  capFitStatus,
  effectivePlaneStatus,
  minFitStatus,
  minPlaneStatus,
} from "./observation.ts";
export type { FitStatus, PlaneStatus } from "./observation.ts";
export { collectUnquantifiedSources, createMeasuredMomentBeam, detachProvenanceIfChanged } from "./source.ts";
export type { CreateMeasuredMomentBeamOptions } from "./source.ts";
export { validateMeasuredSource } from "./project.ts";
export type { MeasuredSourceProjectSection } from "./project.ts";

// Stage 1B-A — repeats, uncertainty ensemble and envelope propagation
// (Pack-1-Plan v6 §6, §8.3).
export {
  CALIBRATION_PARAMETERS,
  COVARIANCE_PSD_TOLERANCE,
  psdSquareRootFactor,
  symmetricEigen,
  createCalibrationSampler,
  createDrawStream,
  drawDistribution,
  isInactive,
} from "./calibration.ts";
export type {
  SymmetricEigen,
  CalibrationDraw,
  CalibrationNominal,
  CalibrationParameter,
  CalibrationSampler,
  DrawStream,
} from "./calibration.ts";
export {
  BLOCKED_VALID_FRACTION,
  BOUNDARY_ONE_SIDED_FRACTION,
  BOUNDARY_REVIEW_FRACTION,
  COMPLETE_MIN_VALID_FRACTION,
  ENSEMBLE_DRAWS,
  bytesToBase64,
  classifyEnsembleStatus,
  decodeEnsembleTuples,
  ensembleCalibrationDigestOf,
  ensembleDigestOf,
  generateMeasuredSourceEnsemble,
} from "./ensemble.ts";
export type {
  DecodedEnsembleTuples,
  EnsembleStatusInput,
  GenerateMeasuredSourceEnsembleInput,
} from "./ensemble.ts";
export {
  CLIPPING_RISK_LIMIT,
  DEFAULT_Z_SEGMENTS,
  MARGIN_CLIPPED,
  MIN_SURVIVORS,
  beamlineLengthMm,
  decideClipping,
  segmentComponents,
  simulateMeasuredBeamEnsemble,
} from "./envelope.ts";
export type {
  ClippedPlaneCount,
  ClippingDecision,
  MeasuredEnvelopeBand,
  MeasuredEnvelopeResult,
  MeasuredEnvelopeSource,
  SimulateMeasuredBeamEnsembleInput,
} from "./envelope.ts";

// Stage 1C-A — OME/bundle engine (Pack-1-Plan v6 §9.1, §9.3).
export {
  BUNDLE_BLOB_FALLBACK_BYTES_DEFAULT,
  BUNDLE_MANIFEST_VERSION,
  BUNDLE_MAX_COMPRESSION_RATIO_DEFAULT,
  BUNDLE_MAX_ENTRIES_DEFAULT,
  BUNDLE_MAX_EXPANSION_BYTES_DEFAULT,
  BUNDLE_MAX_METADATA_BYTES_DEFAULT,
  BUNDLE_MAX_SOURCE_BYTES_DEFAULT,
  METADATA_ROLES,
  resolveBundleLimits,
} from "./manifest.ts";
export type {
  CausticBundleFileEntry,
  CausticBundleLimits,
  CausticBundleManifest,
  CausticBundleRole,
} from "./manifest.ts";
export {
  BundleError,
  buildRawZipEntry,
  bundleBytesAsArrayBuffer,
  crc32,
  hashSourceIncremental,
  readCausticBundle,
  saveCausticBundle,
  writeCausticBundle,
} from "./bundle.ts";
export type {
  BundleErrorCode,
  BundleFileInput,
  BundleReadResult,
  BundleSaveHook,
  BundleWriteResult,
} from "./bundle.ts";

// Messstrecke (measurement train), Stufe 1 — the back-calculation of the
// caustic through the measurement optics
// (Plan/MESSSTRECKE_RUECKRECHNUNG_PLAN v1, Stufe 1). Additive only: no
// existing fingerprint, digest or pinned value is touched. The threshold
// constants carry their own TRAIN_ prefix so no name in this index is
// exported twice (CLIPPING_RISK_LIMIT and MARGIN_CLIPPED above belong to the
// envelope module and stay authoritative for it).
export {
  TRAIN_ADVICE_FOCAL_MULTIPLIERS,
  TRAIN_PROBE_ENTRY_Z_MM,
  TRAIN_SCHEMA_VERSION,
  measurementTrainDerived,
  measurementTrainFingerprint,
  measurementTrainFingerprintBody,
  measurementTrainOpticCard,
  measurementTrainOpticMatrix,
  measurementTrainStackOptic,
  measurementTrainThicknessMm,
  trainFocalProbe,
  trainUncertaintyHalfWidthMm,
  validateMeasurementTrain,
} from "./train.ts";
export type {
  MeasurementTrain,
  MeasurementTrainDerived,
  MeasurementTrainOptic,
  MeasurementTrainPrescription,
  MeasurementTrainSurface,
  MeasurementTrainUncertainty,
  TrainFocalProbe,
} from "./train.ts";
export {
  CONDITIONING_FOOTNOTE_MAX,
  CONDITIONING_TARGET_WAIST_SPREAD,
  CONDITIONING_WARNING_MAX,
  SENSITIVITY_RELATIVE_STEP,
  TRAIN_MARGIN_CLIPPED,
  TRAIN_MARGIN_RISK,
  checkTrainAgainstFit,
  classifyRecoveryStage,
  deembedCampaignFit,
} from "./deembed.ts";
export type {
  MeasurementTrainAxisRecovery,
  MeasurementTrainRecovery,
  MeasurementTrainRecoveryResult,
  RecoveryConditioning,
  RecoveryConditioningAxis,
  RecoveryConditioningStage,
  RecoveryContribution,
  TrainApertureCheck,
  TrainFocalAdvice,
  TrainRejectionReason,
  TrainUncertaintySourceName,
} from "./deembed.ts";

// ----------------------------------------------------------------------------
// Messstrecke Stufe 2/3/4 — attribution, coupling, aperture and warnings
// (Plan/MESSSTRECKE_RUECKRECHNUNG_PLAN v2.md, Stufen 2 bis 4).
//
// These modules were built by the parallel lanes but were only reachable by
// file path. The integration lane (I) is the only owner of this barrel, so the
// new surface is opened here instead of letting callers reach into the package.
//
// Name collisions were not silently resolved: `recovery-contracts.ts` and
// `recovery-warnings.ts` both declare `RecoveryWarningCode` and
// `RecoveryWarningsInput`, and they mean different things (the contract union
// against the renderer's warning-code list, the contract-shaped result request
// against the renderer's input). The renderer keeps the plain names — it is the
// newer, narrower reading — and the contract-side names are exported under an
// explicit `RecoveryContract*` alias so neither definition disappears.
// ----------------------------------------------------------------------------

export {
  MEASURED_GENERATION_RECIPE_V1,
  MEASURED_GENERATION_RECIPE_V2,
  MEASURED_SOURCE_ENSEMBLE_GENERATION_RECIPE_V1,
  MEASURED_SOURCE_ENSEMBLE_GENERATION_RECIPE_V2,
  POSITION_BOUND_INSENSITIVE,
  POSITION_BOUND_UNDETERMINED,
  POSITION_BOUND_UNREACHABLE,
  RECOVERY_AXIS_MODEL_SEED,
  RECOVERY_CALCULATION_VERSION,
  RECOVERY_EVIDENCE_SCHEMA_VERSION,
  RECOVERY_PROJECT_SCHEMA_VERSION,
  RECOVERY_REASON_APERTURE_COUPLING_UNRESOLVED,
  RECOVERY_REASON_COUPLED_SOURCE_UNSUPPORTED,
  RECOVERY_REASON_COUPLING_EVIDENCE_UNAVAILABLE,
  RECOVERY_REASON_COUPLING_VARIANCE_UNAVAILABLE,
  RECOVERY_REASON_GEOMETRY_DEPENDENCE_UNKNOWN,
  RECOVERY_REASON_GEOMETRY_UNCERTAINTY_UNKNOWN,
  RECOVERY_REASON_MEASUREMENT_GENERATION_RECALCULATION_REQUIRED,
  RECOVERY_REASON_MEASUREMENT_GENERATION_UNVERIFIED,
  RECOVERY_SAMPLING_SCHEMA_VERSION,
  RECOVERY_UNQUANTIFIED_TRAIN_STACK_MODEL,
  RECOVERY_UNQUANTIFIED_UPSTREAM_BACKGROUND_MODEL,
  TRAIN_DRAW_SEED,
  // Stage 5b: the machine-readable reasons of the recalculating check. Every
  // replay finding in `errors` starts with one of the replay keys and ": ".
  RECOVERED_BEAM_NOT_BOUND,
  RECOVERY_CONTEXT_MISSING,
  RECOVERY_RECALCULATION_REQUIRED,
  RECOVERY_RECORD_INVALID,
  RECOVERY_REPLAY_ENSEMBLE_MISMATCH,
  RECOVERY_REPLAY_FIT_MISMATCH,
  RECOVERY_REPLAY_MODEL_MISMATCH,
  RECOVERY_REPLAY_NOMINAL_MISMATCH,
  RECOVERY_REPLAY_OUTCOME_MISMATCH,
  RECOVERY_REPLAY_REASONS,
  RECOVERY_REPLAY_RELEASE_MISMATCH,
} from "./recovery-contracts.ts";
export type {
  ActiveSourceEnsembleSelection,
  AssessRecoveryApertureFn,
  AssessRecoveryApertureInput,
  AssessRecoveryApertureResult,
  AssessRecoveryAxisModelFn,
  AssessRecoveryAxisModelInput,
  AssessRecoveryAxisModelResult,
  BundleInterpretationMode,
  BundleInterpretationStatus,
  CausticProvenanceExtended,
  CausticProvenanceV1,
  CausticProvenanceV2,
  CausticProvenanceV2Measured,
  CausticProvenanceV2Recovered,
  CreateRecoveredMomentBeamFn,
  CreateRecoveredMomentBeamInput,
  CreateRecoveredMomentBeamOptions,
  CreateRecoveredMomentBeamResult,
  InterpretCausticBundleFn,
  InterpretCausticBundleInput,
  InterpretCausticBundleResult,
  MomentBeam,
  PositionBoundReason,
  ProjectParserFn,
  RecoverSourceEnsembleEligibility,
  RecoverSourceEnsembleFn,
  RecoverSourceEnsembleInput,
  RecoverSourceEnsembleResult,
  RecoveredMomentBeam,
  RecoveryApertureReason,
  RecoveryApertureStatus,
  RecoveryAxisDeclaration,
  RecoveryBandsProduct,
  RecoveryCheckReason,
  RecoveryEligibilityReason,
  RecoveryFocalAdviceValues,
  RecoveryInputIdentity,
  RecoveryIntervalKey,
  RecoveryModel,
  RecoveryModelEvidence,
  RecoveryModelReason,
  RecoveryModelStatus,
  RecoveryQuantityInterval,
  RecoveryReasonCode,
  RecoveryRefusalReason,
  RecoveryReplayReason,
  RecoverySampling,
  RecoverySamplingDependence,
  RecoverySamplingErrors,
  RecoveryUncertainty,
  RecoveryUnquantifiedTag,
  RecoveryWarningCode as RecoveryContractWarningCode,
  RecoveryWarningsFn,
  RecoveryWarningsInput as RecoveryContractWarningsInput,
  RecoveryWarningsResult,
  RecoverySimulationWarning,
  SelectActiveSourceEnsembleFn,
  SelectActiveSourceEnsembleInput,
  SelectActiveSourceEnsembleResult,
  SourceRecoveryAggregationOptions,
  SourceRecoveryInputIdentity,
  SourceRecoveryModel,
  SourceRecoveryModelEvidence,
  SourceRecoveryProjectSection,
  SourceRecoverySampling,
  StoredRecovery,
  StoredRecoveryCalculated,
  StoredRecoveryRefused,
  ValidateSourceRecoveryFn,
  ValidateSourceRecoveryInput,
  ValidateSourceRecoveryResult,
} from "./recovery-contracts.ts";

export {
  recoveryDigestBody,
  recoveryDigestOf,
  recoveryEvidenceDigestBody,
  recoveryEvidenceDigestOf,
  sourceRecoveryCheckReasons,
  validateSourceRecovery,
} from "./recovery-project.ts";
export type { RecoveryDigestCalculationInput } from "./recovery-project.ts";

// Stage 5b: the factory takes `{measuredSource, section, options?}` and reaches
// both only through the validator.
export { createRecoveredMomentBeam } from "./recovered-source.ts";
export type { RecoveredMomentBeamInput } from "./recovered-source.ts";

export { assessRecoveryAxisModel, computeEvidenceDigest } from "./recovery-coupling.ts";
export { assessRecoveryAperture } from "./recovery-aperture.ts";
export {
  prepareRecoveryContract,
  RECOVERY_CONTRACT_ARCHIVE_FOREIGN,
  RECOVERY_CONTRACT_ARCHIVE_DAMAGED,
  RECOVERY_CONTRACT_TRAIN_CHANGED,
  RECOVERY_CONTRACT_FRESH_MISSING,
  RECOVERY_CONTRACT_EVIDENCE_INVALID,
  RECOVERY_CONTRACT_FRESH_INVALID,
} from "./recovery-contract-preparation.ts";
export type {
  RecoveryContractMode,
  FreshRecoveryDeclarations,
  PrepareRecoveryContractInput,
  PreparedRecoveryContract,
  PrepareRecoveryContractResult,
  RecoveryContractPreparationReason,
} from "./recovery-contract-preparation.ts";
export {
  buildRecoveryModelEvidence,
  reconstructPreservedFitOrder,
  recoveryRepeatReport,
} from "./recovery-evidence.ts";
export type {
  BuildRecoveryModelEvidenceInput,
  BuildRecoveryModelEvidenceResult,
  PreservedFitOrder,
  ReconstructPreservedFitOrderInput,
  ReconstructPreservedFitOrderResult,
  RecoveryEvidenceBuildError,
  RecoveryEvidenceBuildErrorCode,
  RecoveryRepeatReport,
} from "./recovery-evidence.ts";

export {
  RECOVERY_REASON_TEXTS_DE,
  RECOVERY_REASON_TEXTS_EN,
  RECOVERY_WARNING_CODES,
  RECOVERY_WARNING_DESCRIPTIONS_DE,
  RECOVERY_WARNING_DESCRIPTIONS_EN,
  recoveryWarnings,
  renderRecoveryReason,
  renderRecoveryWarningMessage,
} from "./recovery-warnings.ts";
export type {
  RecoveryWarningCode,
  RecoveryWarningFocalAdviceParams,
  RecoveryWarningParamMap,
  RecoveryWarningProbeParams,
  RecoveryWarningsInput,
} from "./recovery-warnings.ts";

export {
  TRAIN_BUNDLE_PATH,
  TRAIN_BUNDLE_ROLE,
  createTrainBundleEntry,
  validateTrainPrescription,
  verifyTrainBundleEquivalence,
} from "./recovery-bundle.ts";
export { interpretCausticBundle } from "./bundle-interpretation.ts";

// Stage 3 (lane U). The recovery ensemble and its conditioning are package
// physics; the API reaches them through this barrel, never by file path.
export {
  GEOMETRY_PARAMETER_ORDER,
  RECOVERY_COVARIANCE_TOLERANCE,
  RECOVERY_METHOD_INDEPENDENCE_ASSUMED_V1,
  RECOVERY_METHOD_INDEPENDENCE_ASSUMED_V2,
  RECOVERY_METHOD_NONLINEAR_V1,
  RECOVERY_METHOD_NONLINEAR_V2,
  buildGeometrySpec,
  drawGeometry,
  lowerCholeskyFactor,
  mapTupleToSource,
  recoverSourceEnsemble,
  recoverSourceEnsembleFn,
} from "./recovery-ensemble.ts";

export {
  RECOVERY_RANK_ERROR_SHIFT_SIGMA,
  buildEnsembleConditioning,
  buildRecoveryBandsProduct,
  computeStabilizedQuantityInterval,
  stageMax,
} from "./recovery-conditioning.ts";

// Review follow-up (findings HIGH 1, HIGH 2, HIGH 4). The beam binding is what
// ties a shipped beam to the recovery it claims to come from, so every caller
// that reads a project has to be able to reach it; the canonical evidence
// digest is the ONE recipe the gate, the factory and the validator share.
// Stage 5b: the binding is three-place - `(beam, section, measuredSource)` - and
// checks the section through the validator in the same call.
export { checkRecoveredBeamBinding } from "./recovery-project.ts";
export type { RecoveredBeamBindingResult } from "./recovery-project.ts";
export { canonicalRecoveryEvidenceBody, canonicalRecoveryEvidenceDigest } from "./recovery-coupling.ts";
export { DUPLICATE_GROUP_KEY, SOURCE_PRODUCT_UNAVAILABLE } from "./fit.ts";

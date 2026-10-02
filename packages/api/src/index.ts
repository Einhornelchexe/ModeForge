import {
  parseProjectJson as parseProjectJsonCore,
  warning,
  validateBeamInput,
  validateComponent,
  type BeamInput,
  type BeamlineInput,
  type BeamlineComponent,
  type BeamlineResult,
  type BeamWidthBasis,
  type ModeForgeProject,
  type SimulationWarning,
  type ValidationResult,
} from "../../core/src/index.ts";
import {
  fitGaussianBeamFromRadii,
  oneOverE2RadiusToFwhmDiameterMm,
  type BeamFitResult,
  type BeamWidthMeasurement,
} from "../../beams/src/index.ts";
import { parseAgfCatalog, parseZmxSequential, type AgfParseResult, type CatalogImportResult } from "../../catalog/src/index.ts";
import { type MaterialModel } from "../../materials/src/index.ts";
import {
  applyCircularAperture,
  applySphericalSurfacePhase,
  applyThinLensPhase,
  createGaussianField,
  createGaussianFieldAtPlane,
  createModeFieldAtPlane,
  fieldIntensity,
  fieldMomentRadii,
  fieldPower,
  fieldSamplingWarnings,
  propagateAngularSpectrum,
  propagateFresnel,
  surfacePhaseSamplingWarnings,
  type ScalarField,
  type TransverseMode,
} from "../../field/src/index.ts";
import {
  gaussianRadiusAtZ,
  inverseComplex,
  paraxialCard,
  qAtZ,
  radiusFromQ,
  simulateBeamline,
  stackOpticFromComponent,
  thickSphericalLensStack,
  type Complex,
  type ParaxialCard,
} from "../../optics/src/index.ts";
import { optimizeTwoLensTelescope, type TwoLensOptimizationInput, type TwoLensOptimizationResult } from "../../optimizer/src/index.ts";
import { analyzeImage, type ImageAnalysisInput, type ImageAnalysisResult } from "../../image/src/analyze.ts";
import { decodeImageFile, type DecodedImage } from "../../image/src/index.ts";
import {
  aggregateCausticPlaneGroup,
  campaignFingerprintFromInput,
  checkRecoveredBeamBinding,
  checkTrainAgainstFit,
  deembedCampaignFit,
  ENSEMBLE_DRAWS,
  fitAggregatedCampaign,
  generateMeasuredSourceEnsemble,
  interpretCausticBundle,
  measurementTrainDerived,
  measurementTrainFingerprint,
  RECOVERED_BEAM_NOT_BOUND,
  RECOVERY_CONTEXT_MISSING,
  recoveryWarnings,
  simulateMeasuredBeamEnsemble,
  validateMeasuredSource,
  validateMeasurementTrain,
  validateSourceRecovery,
} from "../../caustic/src/index.ts";
import type {
  CausticCampaignFit,
  CausticCampaignInput,
  CausticFrameObservation,
  CausticGroupInput,
  CausticPlaneGroup,
  CampaignCalibration,
  MeasuredSourceEnsemble,
} from "../../caustic/src/contracts.ts";
import type { MeasurementTrain, MeasurementTrainRecoveryResult } from "../../caustic/src/index.ts";
import type { MeasuredEnvelopeResult } from "../../caustic/src/envelope.ts";
import type { MeasuredSourceProjectSection } from "../../caustic/src/project.ts";
import { DUPLICATE_GROUP_KEY, orderPlaneGroups } from "../../caustic/src/fit.ts";
// Stage 3 (I3a). The recovery engine, its coupling gate and its aperture gate
// are package physics; this module only orchestrates them. They are imported by
// file path because the package barrel (`packages/caustic/src/index.ts`) is
// owned by another lane and does not re-export the `recoverSourceEnsemble`
// VALUE yet - see the report. Types come from the barrel as usual.
import { recoverSourceEnsemble } from "../../caustic/src/recovery-ensemble.ts";
import { assessRecoveryAxisModel } from "../../caustic/src/recovery-coupling.ts";
import { assessRecoveryAperture } from "../../caustic/src/recovery-aperture.ts";
import type {
  ActiveSourceEnsembleSelection,
  RecoveryConditioning,
  RecoveryFocalAdviceValues,
  RecoveryModelEvidence,
  RecoverySampling,
  RecoveryAxisDeclaration,
  RecoveryUncertainty,
} from "../../caustic/src/index.ts";
import type { MeasurementTrainRecovery } from "../../caustic/src/index.ts";
import {
  buildCausticFrameObservation,
  evaluateCausticSweep,
  suggestCausticRoi,
} from "../../image/src/index.ts";
import type { CausticObservationInput } from "../../image/src/caustic.ts";

// UI-facing surface: apps/web imports exclusively from this module (enforced by
// scripts/check-scope.mjs), so every contract type and display helper the
// workbench needs is re-exported here instead of being imported from the
// physics packages directly.
export { canonicalJson, PROJECT_JSON_MAX_BYTES, relativeError, serializeProject } from "../../core/src/index.ts";
export { detachProvenanceOnDigestMismatch } from "../../core/src/index.ts";
export type {
  AperturePlaneResult,
  BeamInput,
  BeamlineComponent,
  BeamlineInput,
  BeamlineResult,
  BeamWidthBasis,
  ComponentResult,
  ModeForgeProject,
  PulseInput,
  PulseResult,
  SimulationWarning,
  SimulationWarningCode,
  ValidationResult,
  WaistResult,
} from "../../core/src/index.ts";
export {
  hermiteGaussianM2,
  laguerreGaussianM2,
  oneOverE2RadiusToFwhmDiameterMm,
  parseBeamWidthMeasurementsCsv,
} from "../../beams/src/index.ts";
export type { BeamFitResult, BeamWidthMeasurement } from "../../beams/src/index.ts";
export { BUILTIN_MATERIALS, refractiveIndex } from "../../materials/src/index.ts";
export type { MaterialModel } from "../../materials/src/index.ts";
export { divergenceHalfAngleRad, gaussianRadiusAtZ, paraxialCard, thickSphericalLensStack } from "../../optics/src/index.ts";
export type { OpticalSurface, ParaxialCard, SurfaceStackOptic } from "../../optics/src/index.ts";
export type { LensCandidate, TwoLensOptimizationInput, TwoLensOptimizationResult, TwoLensSolution } from "../../optimizer/src/index.ts";
export type { AgfParseResult, CatalogImportResult } from "../../catalog/src/index.ts";
export type { TransverseMode } from "../../field/src/index.ts";
export { analyzeImage } from "../../image/src/analyze.ts";
// S21 stage A: ImageBackgroundInput / ImageRoiInput are the two widened input
// members (each now also accepts an "auto" sentinel). They are named here so a
// UI can type its own control state against them; no new function is added -
// the automatic methods are selected through analyzeImage's existing input.
export type {
  ImageAnalysisInput,
  ImageAnalysisResult,
  ImageBackgroundInput,
  ImageRoiInput,
} from "../../image/src/analyze.ts";
export { decodeImageFile } from "../../image/src/index.ts";
export type { DecodedImage, ImageCalibration } from "../../image/src/index.ts";
// Display-only re-export: the caustic viewer render op subtracts the same
// background the observation uses. No new physics, no contract change.
export { applyBackground, autoBackgroundCornerRects, estimateBackgroundNoise } from "../../image/src/index.ts";
export type {
  BackgroundConfig,
  BackgroundImage,
  BackgroundNoiseEstimate,
  BackgroundRect,
  BackgroundResult,
} from "../../image/src/index.ts";
export { OME_XML_MAX_BYTES_DEFAULT, preflightImageFile, readOmeXml } from "../../image/src/index.ts";
export type {
  ImagePreflightPage,
  ImagePreflightResult,
  OmeFrameMapping,
  OmeMapping,
} from "../../image/src/index.ts";
export {
  aggregateCausticPlaneGroup,
  applyOverride,
  BUNDLE_BLOB_FALLBACK_BYTES_DEFAULT,
  BUNDLE_MANIFEST_VERSION,
  BundleError,
  bundleBytesAsArrayBuffer,
  campaignFitFingerprint,
  campaignFingerprintFromInput,
  campaignInputFingerprint,
  campaignPlaneStatus,
  checkTrainAgainstFit,
  classifyRecoveryStage,
  collectUnquantifiedSources,
  CONDITIONING_FOOTNOTE_MAX,
  CONDITIONING_WARNING_MAX,
  createMeasuredMomentBeam,
  decodeEnsembleTuples,
  deembedCampaignFit,
  detachProvenanceIfChanged,
  DUPLICATE_GROUP_KEY,
  effectivePlaneStatus,
  ENSEMBLE_DRAWS,
  fitAggregatedCampaign,
  fitCausticCampaign,
  generateMeasuredSourceEnsemble,
  measurementTrainDerived,
  measurementTrainFingerprint,
  measurementTrainOpticCard,
  readCausticBundle,
  saveCausticBundle,
  simulateMeasuredBeamEnsemble,
  TRAIN_PROBE_ENTRY_Z_MM,
  validateMeasuredSource,
  validateMeasurementTrain,
  writeCausticBundle,
} from "../../caustic/src/index.ts";
export type { DecodedEnsembleTuples } from "../../caustic/src/index.ts";
export type {
  CausticAxisFit,
  CausticCampaignFit,
  CausticCampaignInput,
  CausticFrameObservation,
  CausticGroupInput,
  CausticPlaneGroup,
  CausticOverride,
  CausticSweepReport,
  CampaignCalibration,
  FrameNoiseModel,
  LabAxisMapping,
  MeasuredSourceEnsemble,
  MeasuredSourceEnsembleGenerationRecipe,
  RadiometryDescriptor,
} from "../../caustic/src/contracts.ts";
export type { MeasuredEnvelopeResult } from "../../caustic/src/envelope.ts";
export type { MeasuredSourceProjectSection } from "../../caustic/src/project.ts";
export type {
  BundleFileInput,
  BundleReadResult,
  BundleSaveHook,
  BundleWriteResult,
  CausticBundleManifest,
  CausticBundleRole,
} from "../../caustic/src/index.ts";
// Messstrecke (measurement train), Stufe 1 — plan/MESSSTRECKE_RUECKRECHNUNG_PLAN v1.
// The UI lane gets the train contract, the back-calculation and the named
// conditioning constants through this module only (scripts/check-scope.mjs).
export type {
  MeasurementTrain,
  MeasurementTrainAxisRecovery,
  MeasurementTrainDerived,
  MeasurementTrainOptic,
  MeasurementTrainPrescription,
  MeasurementTrainRecovery,
  MeasurementTrainRecoveryResult,
  MeasurementTrainSurface,
  MeasurementTrainUncertainty,
  RecoveryConditioning,
  RecoveryConditioningAxis,
  RecoveryConditioningStage,
  RecoveryContribution,
  TrainApertureCheck,
  TrainFocalAdvice,
  TrainFocalProbe,
  TrainRejectionReason,
  TrainUncertaintySourceName,
} from "../../caustic/src/index.ts";
// Stage 4 (lane I4). The bundle interpretation, the standalone train copy and
// the seven recovery warning codes are package artifacts; the interface reaches
// them through this module only (scripts/check-scope.mjs). They are re-exported
// instead of re-implemented: a second physical interpretation in the interface
// is forbidden, and `recoveryWarnings` is the ONE place the codes are named. The
// renderers are re-exported too because the interface has to show the EN/DE
// texts, and it may not reach into packages/caustic for them.
export {
  RECOVERY_WARNING_CODES,
  TRAIN_BUNDLE_PATH,
  TRAIN_BUNDLE_ROLE,
  createTrainBundleEntry,
  interpretCausticBundle,
  recoveryWarnings,
  renderRecoveryReason,
  renderRecoveryWarningMessage,
  validateTrainPrescription,
  verifyTrainBundleEquivalence,
} from "../../caustic/src/index.ts";

// Stage 4 follow-up. Without these the interface cannot BUILD a checkable
// recovery record of its own - it could only read one that already came from a
// file - so the in-tab adoption had no released path at all. They are physics
// and validation, re-exported rather than reimplemented.
export {
  checkRecoveredBeamBinding,
  createRecoveredMomentBeam,
  recoveryDigestOf,
  recoveryEvidenceDigestOf,
  validateSourceRecovery,
} from "../../caustic/src/index.ts";
export type { RecoveredBeamBindingResult } from "../../caustic/src/index.ts";

// Stage 5c: the fresh path C1. The interface prepares the ONE contract that
// diagnosis and adoption share through the package (archive precedence,
// declarations, evidence from the preserved fit order) and names every refusal
// by its key; it builds and counts nothing itself.
export {
  RECOVERY_CONTRACT_ARCHIVE_DAMAGED,
  RECOVERY_CONTRACT_ARCHIVE_FOREIGN,
  RECOVERY_CONTRACT_EVIDENCE_INVALID,
  RECOVERY_CONTRACT_FRESH_INVALID,
  RECOVERY_CONTRACT_FRESH_MISSING,
  RECOVERY_CONTRACT_TRAIN_CHANGED,
  buildRecoveryModelEvidence,
  prepareRecoveryContract,
  reconstructPreservedFitOrder,
  recoveryRepeatReport,
} from "../../caustic/src/index.ts";
export type {
  BuildRecoveryModelEvidenceInput,
  BuildRecoveryModelEvidenceResult,
  FreshRecoveryDeclarations,
  PrepareRecoveryContractInput,
  PrepareRecoveryContractResult,
  PreparedRecoveryContract,
  PreservedFitOrder,
  ReconstructPreservedFitOrderInput,
  ReconstructPreservedFitOrderResult,
  RecoveryContractMode,
  RecoveryContractPreparationReason,
  RecoveryEvidenceBuildError,
  RecoveryEvidenceBuildErrorCode,
  RecoveryRepeatReport,
} from "../../caustic/src/index.ts";

// Stage 5b (frozen before the integration). The factory takes
// `{measuredSource, section, options?: {powerW, createdAt}}`, the binding
// `(beam, section, measuredSource)`; both reach the section only through the
// validator, which RECALCULATES it. A record is written under the exported
// calculation version - never a literal - and every refusal names its reason in
// a machine-readable key: a replay finding starts its message with one of the
// replay keys and ": ", and `sourceRecoveryCheckReasons` reads them off.
export {
  MEASURED_GENERATION_RECIPE_V1,
  MEASURED_GENERATION_RECIPE_V2,
  MEASURED_SOURCE_ENSEMBLE_GENERATION_RECIPE_V1,
  MEASURED_SOURCE_ENSEMBLE_GENERATION_RECIPE_V2,
  RECOVERED_BEAM_NOT_BOUND,
  RECOVERY_CALCULATION_VERSION,
  RECOVERY_CONTEXT_MISSING,
  RECOVERY_PROJECT_SCHEMA_VERSION,
  RECOVERY_RECALCULATION_REQUIRED,
  RECOVERY_RECORD_INVALID,
  RECOVERY_REPLAY_ENSEMBLE_MISMATCH,
  RECOVERY_REPLAY_FIT_MISMATCH,
  RECOVERY_REPLAY_MODEL_MISMATCH,
  RECOVERY_REPLAY_NOMINAL_MISMATCH,
  RECOVERY_REPLAY_OUTCOME_MISMATCH,
  RECOVERY_REPLAY_REASONS,
  RECOVERY_REPLAY_RELEASE_MISMATCH,
  sourceRecoveryCheckReasons,
} from "../../caustic/src/index.ts";
export type {
  CreateRecoveredMomentBeamInput,
  CreateRecoveredMomentBeamOptions,
  CreateRecoveredMomentBeamResult,
  RecoverSourceEnsembleEligibility,
  RecoveredMomentBeamInput,
  RecoveryCheckReason,
  RecoveryEligibilityReason,
  RecoveryReplayReason,
  SourceRecoveryInputIdentity,
  SourceRecoveryModel,
  SourceRecoveryModelEvidence,
  SourceRecoveryProjectSection,
  SourceRecoverySampling,
  StoredRecovery,
  StoredRecoveryCalculated,
  StoredRecoveryRefused,
} from "../../caustic/src/index.ts";
export type {
  BundleInterpretationMode,
  BundleInterpretationStatus,
  InterpretCausticBundleInput,
  InterpretCausticBundleResult,
  RecoverySimulationWarning,
  RecoveryWarningCode,
  RecoveryWarningsInput as RecoveryWarningInput,
  RecoveryWarningsResult,
} from "../../caustic/src/index.ts";
export {
  buildCausticFrameObservation,
  containerRadiometryDescriptor,
  evaluateCausticSweep,
  resolveRadiometryDescriptor,
  scanPngColorChunks,
  suggestCausticRoi,
} from "../../image/src/index.ts";
export type { PngColorChunks, RadiometryResolution, RadiometryUserStatement } from "../../image/src/index.ts";
export type { CausticObservationInput } from "../../image/src/caustic.ts";

// Paraxial card of a surface-stack beamline component (S15) — UI-facing
// helper so the workbench never builds optic internals itself.
export function surfaceStackComponentCard(component: Extract<BeamlineComponent, { kind: "surface-stack" }>) {
  return paraxialCard(stackOpticFromComponent(component));
}

// Inverse of beamWidthToOneOverE2RadiusMm: converts a 1/e^2 radius from the
// core result into the user-selected display basis. Display conversion only.
export function oneOverE2RadiusToBasisValueMm(radiusMm: number, basis: BeamWidthBasis): number {
  if (basis === "fwhm_diameter") return oneOverE2RadiusToFwhmDiameterMm(radiusMm);
  if (basis === "d4sigma_diameter") return radiusMm * 2;
  if (basis === "rms_radius") return radiusMm / 2;
  return radiusMm;
}

/**
 * N-02 (Plan v2, "N-02 im neuen Quellenweg"): what a displayed width basis
 * MEANS for a given beam.
 *
 * The numeric conversion in `oneOverE2RadiusToBasisValueMm` is deliberate and
 * untouched - this answers a different question. A beam that is declared by its
 * second moments ("moment") carries moments, not a profile: an FWHM computed
 * from its D4sigma is the FWHM that beam would have under the Gaussian
 * assumption, and the interface has to label it gaussian-equivalent instead of
 * presenting it as a measured profile width. A beam that declares a Gaussian
 * profile keeps its exact FWHM; D4sigma and the RMS radius are second-moment
 * quantities in every case and stay exact.
 */
export type BeamWidthBasisMeaning = "exact" | "gaussian-equivalent";

export function beamWidthBasisMeaning(basis: BeamWidthBasis, beam?: BeamInput): BeamWidthBasisMeaning {
  if (basis !== "fwhm_diameter") return "exact";
  if (beam !== undefined && beam.kind === "moment") return "gaussian-equivalent";
  return "exact";
}

/**
 * The seven recovery warning codes on their way OUT of the API (stage 4, lane
 * I4; Plan v2, "Warncodes mit Texten").
 *
 * Stage 1's nominal core keeps its structurally empty warning list - it is the
 * back-calculation, not the release decision. A caller receives the codes HERE,
 * as structured `code` values, so the interface renders EN/DE text and never
 * parses English prose. Nothing numeric is invented.
 *
 * Two findings had to reach this function to make that true in the productive
 * path (review 2026-09-23, findings A and B):
 *
 * - The focal-length advice (Plan v2:233) is a package calculation. Assembling
 *   it in the interface meant the dispatcher could never carry the code at all.
 *   It is derived HERE from the result's own binding axis and card, and it
 *   travels as the four numbers beside the text.
 * - The release decision lives in `eligibility`, not only in the conditioning:
 *   a fresh tab run is adoptable by conditioning and still not releasable.
 *
 * The refusal code names ONE cause (decision 2026-09-24,
 * agents/review/SOL6_ENTSCHEIDUNG_RANG_WARNVERTRAG_2026-09-24.md, decision 2):
 * `CAUSTIC_TRAIN_SOURCE_REFUSED` appears only for a block by the conditioning
 * assessment - a blocked stage or a conditioning reason in
 * `eligibility.reasons`, which is forwarded for exactly that purpose. A pure
 * release refusal (sampling, model, missing ensemble) reaches the caller as
 * `eligibility.allowed === false` with its own reason keys, and a result
 * without a nominal statement (`ok === false`) invents no conditioning at all.
 * No eighth code is invented.
 */
export function measurementTrainRecoveryWarnings(
  result: MeasurementTrainRecoverJobResult,
  options: { plane?: "measured" | "recovered"; focalAdvice?: RecoveryFocalAdviceValues | null } = {},
): SimulationWarning[] {
  const plane = options.plane ?? "recovered";
  if (!result.ok) {
    // No nominal statement exists, so no conditioning was assessed and none is
    // invented here. The one refusal that HAS a number behind it is the
    // aperture finding: the kernel hands the binding plane's model margin over
    // with the refusal, so the code arrives with its evidence instead of
    // asserting the clipping - and without a conditioning block beside it.
    // Every other refusal (`matrix-singular` and the rest) travels through
    // `result.reasons` and `result.errors` and carries no recovery warning.
    const aperture = result.aperture;
    if (result.reasons.includes("aperture-clipped") && aperture !== undefined && aperture.status === "clipped") {
      return recoveryWarnings({
        plane,
        apertureStatus: "clipped",
        minMarginModel: aperture.minMarginModel,
      });
    }
    return [];
  }
  const recovery = result.value;
  // The uncertainty's own conditioning is the final verdict; the nominal one
  // only covers a result without an ensemble assessment.
  const conditioning = result.uncertainty?.conditioning ?? recovery.conditioning;
  // A source is adoptable only when BOTH gates say so: the conditioning and
  // the release decision. The combined verdict still gates the focal-length
  // advice; it no longer raises the refusal code, because it also carries
  // refusals that are not the conditioning's. The release verdict's reason
  // keys go along, so a conditioning reason there (for example
  // `rejection-rate-excessive`) raises the code even when the stage does not.
  const adoptableAsSource = conditioning.adoptableAsSource && result.eligibility.allowed;
  return recoveryWarnings({
    plane,
    conditioningStage: conditioning.stage,
    adoptableAsSource,
    conditioningReasons: result.eligibility.reasons,
    apertureStatus: recovery.aperture.status,
    minMarginModel: recovery.aperture.minMarginModel,
    probeUsed: conditioning.probeUsed,
    probeMm: conditioning.probeMm,
    focalAdvice: options.focalAdvice ?? deriveFocalAdvice(recovery, conditioning),
  });
}

/**
 * The actionable line's numbers for the binding axis (Plan v2:233).
 *
 * The package already computed both halves - the image-side position bound of
 * the current setup and the bound the proposed longer focal length would need -
 * so this only pairs them with the focal lengths they describe. `null` means
 * the bound is not determined (insensitive, unreachable or an unquantified
 * source): no advice number is guessed, and the factory states honestly that
 * the required position bound could not be determined.
 *
 * The advice is only derived for a warning or blocked conditioning stage. A
 * footnote stage does not propose another measurement - also when the source is
 * refused for another reason, where the factory itself would still emit the
 * advice (known difference, stage-4 wave review LOW-5).
 */
function deriveFocalAdvice(
  recovery: MeasurementTrainRecovery,
  conditioning: RecoveryConditioning,
): RecoveryFocalAdviceValues | null {
  if (conditioning.stage === "footnote") return null;
  const binding = conditioning.bindingAxis === "y" ? conditioning.y : conditioning.x;
  // A result without an axis block carries no advice to pair; no number is guessed.
  const advice = binding?.advice?.[0];
  if (advice === undefined) return null;
  const currentFocalMm = recovery.derived.card.effectiveFocalLengthMm;
  if (currentFocalMm === undefined) return null;
  const currentBoundMm = binding.neededEntryZMm;
  const suggestedBoundMm = advice.neededEntryZMm;
  if (currentBoundMm === null || suggestedBoundMm === null) return null;
  return {
    currentFocalMm,
    suggestedFocalMm: advice.focalLengthMm,
    currentToleranceUm: currentBoundMm * 1000,
    suggestedToleranceUm: suggestedBoundMm * 1000,
  };
}

export type HeadlessRunResult = {
  version: "0.1";
  beamline: BeamlineResult;
  warnings: SimulationWarning[];
};

/**
 * Result of `measurement-train-validate` (Messstrecke stage 1): fingerprint,
 * paraxial card and the derived geometry of a train, plus the consistency
 * errors against a campaign fit (lambda, z_ref, aperture, afocal). The errors
 * are typed reasons at the caller, not warnings - stage 1 introduces no new
 * warning code.
 */
export type MeasurementTrainValidationResult = {
  fingerprint: string;
  card?: ParaxialCard;
  derived: {
    exitZmm: number;
    imageGapMm: number;
    backFocalDistanceMm: number | null;
  };
  errors: string[];
};

// Progress reporting for the CPU-heavy field jobs: done/total propagation
// segments (each segment is one DFT round trip). The callback is optional,
// synchronous and never serialized — callers running the job in a Web Worker
// wire it to postMessage themselves.
export type FieldProgress = { done: number; total: number };
export type FieldProgressCallback = (progress: FieldProgress) => void;

export type FieldFresnelJobInput = {
  field?: ScalarField;
  gaussian?: {
    nx: number;
    ny: number;
    dxMm: number;
    dyMm: number;
    wavelengthUm: number;
    waistRadiusMm: number;
  };
  distanceMm: number;
  method?: "fresnel" | "angular-spectrum";
  apertureRadiusMm?: number;
  samplingBeamRadiusMm?: number;
  onProgress?: FieldProgressCallback;
  // S17: true transverse mode instead of the fundamental. Second-moment semantics: the
  // waist is the mode's MEASURED second-moment waist.
  mode?: TransverseMode;
};

export type FieldFresnelJobResult = {
  inputPower: number;
  outputPower: number;
  momentRadiusXmm: number;
  momentRadiusYmm: number;
  inputImage: FieldImageGrid;
  outputImage: FieldImageGrid;
  warnings: SimulationWarning[];
};

export type FieldGridInput = {
  nx: number;
  ny: number;
  dxMm: number;
  dyMm: number;
};

export type FieldImageGrid = FieldGridInput & {
  values: number[];
  max: number;
};

export type FieldPlaneSummary = {
  zMm: number;
  label: string;
  componentId?: string;
  power: number;
  radiusXmm: number;
  radiusYmm: number;
};

export type FieldBeamlineJobInput = {
  beamline: BeamlineInput;
  grid: FieldGridInput;
  method?: "fresnel" | "angular-spectrum";
  includePlanes?: boolean;
  samplingBeamRadiusMm?: number;
  // S13 part B: physical z positions (mm) at which the propagated field is
  // read out with |E|^2 image and second moments. Positions inside free-space,
  // slab or thick-lens spans split the propagation; positions past the last
  // component continue in free space. Results are sorted by z; a probe exactly
  // at a zero-length element (lens, aperture) samples AFTER that element.
  probesZmm?: number[];
  onProgress?: FieldProgressCallback;
  // S14 option 1: how curved elements imprint their phase. "ideal" (default)
  // keeps the paraxial EFL phase mask; "real-sag" applies the exact spherical
  // sag of each thick-lens surface (thin-element approximation) so sag-driven
  // spherical aberration becomes visible. TEA limitation (documented in
  // docs/theory/field_mode.md): incidence-angle aberration contributions are
  // not modeled, so orientation asymmetry vanishes as thickness -> 0.
  surfacePhase?: "ideal" | "real-sag";
  // S17: render the source as a true HG/LG mode field. Second-moment semantics: the
  // beam waist is the mode's MEASURED second-moment waist (the embedded
  // Gaussian is smaller by sqrt(M2) per axis); set the beam M2 to the mode M2
  // for a consistent fast-mode cross-check.
  sourceMode?: TransverseMode;
};

export type FieldBeamlineProbeResult = FieldPlaneSummary & { image: FieldImageGrid };

export type FieldBeamlineJobResult = {
  analytical: BeamlineResult;
  finalPlane: FieldPlaneSummary;
  planes: FieldPlaneSummary[];
  probes: FieldBeamlineProbeResult[];
  image: FieldImageGrid;
  warnings: SimulationWarning[];
};

export type HeadlessJobInput =
  | { kind: "modeforge-project"; project: ModeForgeProject }
  | { kind: "two-lens-optimizer"; input: TwoLensOptimizationInput }
  | { kind: "zmx-import"; text: string; wavelengthUm?: number; materials?: MaterialModel[] }
  | { kind: "agf-import"; text: string }
  | { kind: "measured-beam-fit"; wavelengthUm: number; measurements: BeamWidthMeasurement[] }
  | { kind: "field-fresnel"; input: FieldFresnelJobInput }
  | { kind: "field-beamline"; input: FieldBeamlineJobInput }
  | { kind: "image-analysis"; input: ImageAnalysisInput }
  | { kind: "caustic-fit"; input: CausticCampaignInput }
  | {
      kind: "measured-envelope-propagation";
      input: {
        beam: BeamInput;
        components: BeamlineComponent[];
        zStepMm?: number;
        ensemble: MeasuredSourceEnsemble;
        zRefMm?: number;
      };
    }
  // Messstrecke stage 1. `train` is deliberately `unknown` in the validate job
  // so the validator itself can speak about a malformed artefact.
  | { kind: "measurement-train-validate"; input: { train: unknown; fit: CausticCampaignFit } }
  // Messstrecke stage 3 (I3a): the recover request grows ADDITIVELY. Without
  // `ensemble` it stays the nominal diagnosis; with it the full assessment runs.
  | { kind: "measurement-train-recover"; input: MeasurementTrainRecoverJobInput };

/** Maximum injectable ensemble draw count for headless jobs (default pinned at ENSEMBLE_DRAWS). */
export const MAX_ENSEMBLE_DRAWS = 8192;

export type CausticFitJobResult = CausticCampaignFit & {
  groups: CausticPlaneGroup[];
  ensemble?: MeasuredSourceEnsemble;
};

export type HeadlessJobResult =
  | { version: "0.1"; kind: "modeforge-project"; result: HeadlessRunResult; warnings: SimulationWarning[] }
  | { version: "0.1"; kind: "two-lens-optimizer"; result: TwoLensOptimizationResult; warnings: SimulationWarning[] }
  | { version: "0.1"; kind: "zmx-import"; result: CatalogImportResult<unknown>; warnings: SimulationWarning[] }
  | { version: "0.1"; kind: "agf-import"; result: AgfParseResult; warnings: SimulationWarning[] }
  | { version: "0.1"; kind: "measured-beam-fit"; result: BeamFitResult; warnings: SimulationWarning[] }
  | { version: "0.1"; kind: "field-fresnel"; result: FieldFresnelJobResult; warnings: SimulationWarning[] }
  | { version: "0.1"; kind: "field-beamline"; result: FieldBeamlineJobResult; warnings: SimulationWarning[] }
  | { version: "0.1"; kind: "image-analysis"; result: ImageAnalysisResult; warnings: SimulationWarning[] }
  | { version: "0.1"; kind: "caustic-fit"; result: CausticFitJobResult; warnings: SimulationWarning[] }
  | { version: "0.1"; kind: "measured-envelope-propagation"; result: MeasuredEnvelopeResult; warnings: SimulationWarning[] }
  | { version: "0.1"; kind: "measurement-train-validate"; result: MeasurementTrainValidationResult; warnings: SimulationWarning[] }
  | { version: "0.1"; kind: "measurement-train-recover"; result: MeasurementTrainRecoverJobResult; warnings: SimulationWarning[] };

/**
 * The outer answer of a headless job. It is `ValidationResult<HeadlessJobResult>`
 * widened ADDITIVELY by one optional field: a failed `measurement-train-recover`
 * job names the structured reason keys of its refusal beside its errors
 * (decision 2026-09-24, decision 2), so a caller never has to parse prose to
 * learn why. Every other job fails exactly as before, without `reasons`; both
 * types are assignable to each other.
 */
export type HeadlessJobOutcome =
  | { ok: true; value: HeadlessJobResult; errors: [] }
  | { ok: false; errors: string[]; reasons?: string[] };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function validateUncertaintyDistribution(value: unknown, label: string, errors: string[]): void {
  if (typeof value !== "object" || value === null) {
    errors.push(`${label} must be an object`);
    return;
  }
  const kind = (value as { kind?: unknown }).kind;
  if (kind !== "fixed" && kind !== "normal" && kind !== "rectangular" && kind !== "triangular" && kind !== "lognormal" && kind !== "unknown") {
    errors.push(`${label}.kind is invalid`);
  }
}

function validateCampaignCalibration(value: unknown, errors: string[]): value is CampaignCalibration {
  if (typeof value !== "object" || value === null) {
    errors.push("calibration must be an object");
    return false;
  }
  const calibration = value as Record<string, unknown>;
  validateUncertaintyDistribution(calibration.pitchX, "calibration.pitchX", errors);
  validateUncertaintyDistribution(calibration.pitchY, "calibration.pitchY", errors);
  validateUncertaintyDistribution(calibration.wavelength, "calibration.wavelength", errors);
  validateUncertaintyDistribution(calibration.zOrigin, "calibration.zOrigin", errors);
  validateUncertaintyDistribution(calibration.zScale, "calibration.zScale", errors);
  const prng = calibration.prng;
  if (typeof prng !== "object" || prng === null) errors.push("calibration.prng must be an object");
  else {
    if ((prng as { name?: unknown }).name !== "mulberry32-v1") errors.push("calibration.prng.name must be mulberry32-v1");
    if (!Number.isInteger((prng as { seed?: unknown }).seed)) errors.push("calibration.prng.seed must be an integer");
  }
  return errors.length === 0;
}

function validateCausticFrameObservation(value: unknown, label: string, errors: string[]): value is CausticFrameObservation {
  if (typeof value !== "object" || value === null) {
    errors.push(`${label} must be an object`);
    return false;
  }
  const frame = value as Record<string, unknown>;
  if (!isNonEmptyString(frame.frameId)) errors.push(`${label}.frameId is required`);
  if (!isFiniteNumber(frame.zMm)) errors.push(`${label}.zMm must be a finite number`);
  if (!isNonEmptyString(frame.fingerprint)) errors.push(`${label}.fingerprint is required`);
  if (frame.schemaVersion !== "1") errors.push(`${label}.schemaVersion must be "1"`);
  if (frame.planeStatus !== "usable" && frame.planeStatus !== "review" && frame.planeStatus !== "blocked") {
    errors.push(`${label}.planeStatus is invalid`);
  }
  const lab = frame.lab;
  if (typeof lab !== "object" || lab === null) errors.push(`${label}.lab must be an object`);
  const widths = frame.widths;
  if (typeof widths !== "object" || widths === null) errors.push(`${label}.widths must be an object`);
  const noise = frame.noise;
  if (typeof noise !== "object" || noise === null) errors.push(`${label}.noise must be an object`);
  else if (!Number.isInteger((noise as { mcRealizations?: unknown }).mcRealizations)) {
    errors.push(`${label}.noise.mcRealizations must be an integer`);
  }
  const sweep = frame.sweep;
  if (typeof sweep !== "object" || sweep === null) errors.push(`${label}.sweep must be an object`);
  else {
    for (const key of ["ringFarSignalCounts", "ringFarNullQ99Counts", "ringFarClamped"] as const) {
      if (!Object.hasOwn(sweep as object, key)) errors.push(`${label}.sweep.${key} is required`);
    }
  }
  return errors.length === 0;
}

function validateCausticGroupInput(value: unknown, label: string, errors: string[]): value is CausticGroupInput {
  if (typeof value !== "object" || value === null) {
    errors.push(`${label} must be an object`);
    return false;
  }
  const group = value as Record<string, unknown>;
  if (!isNonEmptyString(group.groupId)) errors.push(`${label}.groupId is required`);
  if (!isFiniteNumber(group.zMm)) errors.push(`${label}.zMm must be a finite number`);
  if (group.weighting !== "equal" && group.weighting !== "signal") errors.push(`${label}.weighting is invalid`);
  if (!Array.isArray(group.frames) || group.frames.length === 0) errors.push(`${label}.frames must be a non-empty array`);
  else {
    // A repeat is an exposure, and an exposure is named once. Two entries under
    // one identity are one image filed twice: everything downstream counts the
    // array - the repeat threshold of the coupling gate among it - so the
    // duplicate would buy a repeat that was never taken.
    const frameIds = new Set<string>();
    group.frames.forEach((frame, index) => {
      validateCausticFrameObservation(frame, `${label}.frames[${index}]`, errors);
      const frameId = isRecord(frame) ? frame.frameId : undefined;
      if (!isNonEmptyString(frameId)) return;
      if (frameIds.has(frameId)) {
        errors.push(`${label}.frames[${index}].frameId "${frameId}" repeats an identity already in this group`);
        return;
      }
      frameIds.add(frameId);
    });
  }
  return errors.length === 0;
}

/** True when a beam claims the recovered plane of a version-2 provenance. */
function claimsRecoveredPlane(beam: unknown): boolean {
  if (!isRecord(beam) || beam.kind !== "moment") return false;
  const provenance = beam.provenance;
  return isRecord(provenance) && provenance.schemaVersion === "2" && provenance.plane === "recovered";
}

/**
 * The source part of a project, checked the one way every entry point shares
 * (stage 5b): the JSON parser, the object runner, the JSON runner and the
 * headless dispatchers for `modeforge-project`. Empty when it passes.
 *
 * - A present measurement archive has to pass its own validator.
 * - EVERY present `sourceRecovery` is checked - recalculated - against the
 *   archive it is anchored to, also when another source is active. An inert
 *   record is a record a later click activates, and a file that carries one
 *   nobody checked is not a checked file.
 * - A beam that claims the recovered plane is bound three-place - beam, section,
 *   archive - and that binding IS the section's check: the validator runs once
 *   inside it (through its content memo), never a second time next to it.
 *
 * The messages keep the prefixes callers read: `sourceRecovery: ` for a
 * section that does not pass, `recovered beam binding: ` for a beam that is not
 * the checked section's own; a finding about the archive itself keeps its own
 * `measuredSource: `. A replay finding keeps its own key right after the
 * prefix. The archive is validated once: where a section is present, the
 * section validator's first step is exactly that validation.
 */
function projectSourceErrors(project: {
  beam: unknown;
  measuredSource?: unknown;
  sourceRecovery?: unknown;
}): string[] {
  const labelled = (label: string, errors: readonly string[]): string[] =>
    errors.map((error) => (error.startsWith("measuredSource: ") ? error : `${label}: ${error}`));
  if (claimsRecoveredPlane(project.beam)) {
    if (project.measuredSource === undefined) {
      return [`${RECOVERY_CONTEXT_MISSING}: measuredSource is required for a beam with recovered provenance`];
    }
    if (project.sourceRecovery === undefined) {
      return [`${RECOVERY_CONTEXT_MISSING}: sourceRecovery is required for a beam with recovered provenance`];
    }
    // The validator holds the SECTION against the archive; the beam this file
    // delivers sits outside that section and no digest in the record hashes a
    // beam number. The binding reads both, and a failed one is an error with a
    // named reason, never a provenance quietly dropped on the way in.
    const bound = checkRecoveredBeamBinding(project.beam, project.sourceRecovery, project.measuredSource);
    if (bound.ok) return [];
    return labelled(bound.reasons.includes(RECOVERED_BEAM_NOT_BOUND) ? "recovered beam binding" : "sourceRecovery", bound.errors);
  }
  if (project.sourceRecovery !== undefined) {
    if (project.measuredSource === undefined) {
      return [`sourceRecovery: ${RECOVERY_CONTEXT_MISSING}: the measurement archive it is anchored to (measuredSource) is missing`];
    }
    const section = validateSourceRecovery(project.sourceRecovery, project.measuredSource);
    return section.ok ? [] : labelled("sourceRecovery", section.errors);
  }
  if (project.measuredSource !== undefined) {
    const measured = validateMeasuredSource(project.measuredSource);
    if (!measured.ok) return measured.errors;
  }
  return [];
}

/**
 * Project JSON parse with measured-source structural validation (§7.3).
 *
 * Stage 2 (Lane I, Plan R-09) and stage 5b: the source part is checked HERE,
 * before any caller may read a source out of the project - every present
 * recovery section recalculated against its archive, an active recovered beam
 * bound to it (`projectSourceErrors`). A failure is an import error, never a
 * silent loss of provenance followed by treating the numbers as a free source.
 */
export function parseProjectJson(json: string): ValidationResult<ModeForgeProject> {
  const parsed = parseProjectJsonCore(json);
  if (!parsed.ok) return parsed;
  const errors = projectSourceErrors(parsed.value);
  if (errors.length > 0) return { ok: false, errors };
  return parsed;
}

/**
 * Identity of a handoff the user interface may treat as a NEW, coupled source
 * (Stage 2, Plan R-01 / lane I2a).
 *
 * The fit fingerprint alone is too narrow: two different back-calculations of
 * the same campaign share it, so the second one used to look like "nothing
 * new" and silently stayed on the old coupling. The identity therefore names
 * every artefact the source actually depends on: provenance version and plane,
 * campaign, fit, measurement-train fingerprint, recovery digest and both
 * ensemble digests (moment columns and drawn calibration columns).
 */
export type CausticHandoffIdentity = {
  provenanceVersion: "1" | "2";
  plane: "measured" | "recovered";
  campaignFingerprint: string;
  fitFingerprint: string;
  trainFingerprint: string | null;
  recoveryDigest: string | null;
  ensembleDigest: string | null;
  ensembleCalibrationDigest: string | null;
};

/**
 * Handoff identity of a project, or null when the project carries no handoff a
 * caller may believe.
 *
 * A version-2 `plane: "recovered"` claim is only answered with an identity
 * after the three-place `checkRecoveredBeamBinding` has recalculated the entire
 * section against the archived measurement source AND bound the very beam that
 * sits on the project to it. A statement made by the interface is worth nothing on
 * its own: an invalid, stale or foreign section yields null, so the caller
 * falls back to its plain parameter comparison instead of promoting an
 * unverified claim to a new handoff.
 */
export function causticHandoffIdentity(project: ModeForgeProject): CausticHandoffIdentity | null {
  const beam = project.beam;
  if (beam.kind !== "moment") return null;
  const provenance = beam.provenance as unknown as Record<string, unknown> | undefined;
  if (provenance === undefined) return null;

  const version = provenance.schemaVersion;
  if (version !== "1" && version !== "2") return null;

  const campaignFingerprint = provenance.campaignFingerprint;
  const fitFingerprint = provenance.fitFingerprint;
  if (!isNonEmptyString(campaignFingerprint) || !isNonEmptyString(fitFingerprint)) return null;

  const ensembleDigest = isNonEmptyString(provenance.ensembleDigest) ? provenance.ensembleDigest : null;
  const ensembleCalibrationDigest = isNonEmptyString(provenance.ensembleCalibrationDigest)
    ? provenance.ensembleCalibrationDigest
    : null;

  if (version === "1") {
    return {
      provenanceVersion: "1",
      plane: "measured",
      campaignFingerprint,
      fitFingerprint,
      trainFingerprint: null,
      recoveryDigest: null,
      ensembleDigest,
      ensembleCalibrationDigest,
    };
  }

  const plane = provenance.plane;
  if (plane === "measured") {
    return {
      provenanceVersion: "2",
      plane: "measured",
      campaignFingerprint,
      fitFingerprint,
      trainFingerprint: null,
      recoveryDigest: null,
      ensembleDigest,
      ensembleCalibrationDigest,
    };
  }
  if (plane !== "recovered") return null;

  const trainFingerprint = provenance.trainFingerprint;
  const recoveryDigest = provenance.recoveryDigest;
  if (!isNonEmptyString(trainFingerprint) || !isNonEmptyString(recoveryDigest)) return null;

  // An active recovered source is only real together with its verified section.
  // `parseProjectJson` refuses the same combination at the door; this second
  // reading also covers in-memory projects that never travelled through JSON.
  //
  // Stage 5b: one three-place binding - beam, section, archive - that checks
  // (recalculates) the section through the validator's content memo and holds
  // the beam against the stored and the recalculated nominal beam and the
  // section's own references. Nothing is validated a second time next to it:
  // the web state asks twice per edit, on a JSON clone, and each ask costs one
  // memo hit. An unbound pair yields NO coupled identity, and the caller falls
  // back to its plain parameter comparison.
  const sectionValue = project.sourceRecovery;
  const measuredSource = project.measuredSource;
  if (sectionValue === undefined || measuredSource === undefined) return null;
  const bound = checkRecoveredBeamBinding(beam, sectionValue, measuredSource);
  if (!bound.ok) return null;
  const recovered = bound.section.recovered;
  if (recovered === null || recovered.status !== "calculated") return null;

  // The section must still name THIS beam (the binding holds the same
  // references; stated here once more because the identity is built from them).
  if (bound.section.inputIdentity.campaignFingerprint !== campaignFingerprint) return null;
  if (bound.section.inputIdentity.fitFingerprint !== fitFingerprint) return null;
  if (recovered.nominal.trainFingerprint !== trainFingerprint) return null;
  if (recovered.recoveryDigest !== recoveryDigest) return null;

  const recoveredEnsemble = recovered.uncertainty?.ensemble;
  return {
    provenanceVersion: "2",
    plane: "recovered",
    campaignFingerprint,
    fitFingerprint,
    trainFingerprint,
    recoveryDigest,
    ensembleDigest: isNonEmptyString(recoveredEnsemble?.digest) ? recoveredEnsemble.digest : ensembleDigest,
    ensembleCalibrationDigest: isNonEmptyString(recoveredEnsemble?.calibrationDigest)
      ? recoveredEnsemble.calibrationDigest
      : ensembleCalibrationDigest,
  };
}

/**
 * True when `next` names a handoff other than `previous`.
 *
 * A missing side counts as a change: a handoff that appears or disappears is
 * not the same coupling. Two nulls - two plain parameter edits - are not a
 * change, so the caller keeps its ordinary detach path for those.
 */
export function causticHandoffIdentityChanged(
  previous: CausticHandoffIdentity | null,
  next: CausticHandoffIdentity | null,
): boolean {
  if (previous === null || next === null) return previous !== next;
  return (
    previous.provenanceVersion !== next.provenanceVersion ||
    previous.plane !== next.plane ||
    previous.campaignFingerprint !== next.campaignFingerprint ||
    previous.fitFingerprint !== next.fitFingerprint ||
    previous.trainFingerprint !== next.trainFingerprint ||
    previous.recoveryDigest !== next.recoveryDigest ||
    previous.ensembleDigest !== next.ensembleDigest ||
    previous.ensembleCalibrationDigest !== next.ensembleCalibrationDigest
  );
}

// ---------------------------------------------------------------------------
// Messstrecke Stufe 3 - I3a: the ONE query for the active source of a project.
//
// (Plan/MESSSTRECKE_RUECKRECHNUNG_PLAN v2.md, "Stufe 3", section "API und
// Auswahl der aktiven Huelle".) The interface must not decide for itself which
// ensemble belongs to a beam: the measured plane reads the archived measurement
// ensemble, the recovered plane reads the VALIDATED recovery section, and a
// recovered claim whose section does not verify yields `null` instead of a
// silently substituted measurement.
// ---------------------------------------------------------------------------

/**
 * The active source of a project, or null when it carries no believable one.
 *
 * `recoveryDigest: null` means the measured plane, and it is the only branch
 * with that value: a recovered answer always names the recovery calculation it
 * came out of, so a caller can key a cache on it. An automatic substitute is
 * deliberate behaviour of neither branch - a recovered claim without a verified
 * section returns null, never the measurement ensemble.
 */
export type ActiveSourceSelection = ActiveSourceEnsembleSelection;

export function selectActiveSourceEnsemble(project: ModeForgeProject): ActiveSourceSelection | null {
  const beam = project.beam;
  if (beam.kind !== "moment") return null;
  const provenance = beam.provenance as unknown as Record<string, unknown> | undefined;

  if (provenance !== undefined && provenance.schemaVersion === "2" && provenance.plane === "recovered") {
    const sectionValue = project.sourceRecovery;
    const measuredValue = project.measuredSource;
    if (sectionValue === undefined || measuredValue === undefined) return null;
    // Stage 5b: the same three-place binding as the handoff identity - the
    // section recalculated through the validator's memo in the same call, the
    // beam held against it. A section can be whole and still describe a
    // different beam than the one the project carries. An unbound claim is
    // answered like every other unverifiable one in this branch - with null,
    // never with the measurement ensemble, which would propagate the measured
    // plane under a recovered beam's numbers without anybody being told.
    const bound = checkRecoveredBeamBinding(beam, sectionValue, measuredValue);
    if (!bound.ok) return null;
    const recovered = bound.section.recovered;
    if (recovered === null || recovered.status !== "calculated") return null;
    const uncertainty = recovered.uncertainty;
    // `uncertainty: null` is a nominal-only result: there are no recovered
    // columns to propagate, and the measurement ensemble is NOT their stand-in.
    if (uncertainty === null) return null;
    return {
      plane: "recovered",
      ensemble: uncertainty.ensemble,
      momentDigest: uncertainty.ensemble.digest,
      calibrationDigest: uncertainty.ensemble.calibrationDigest ?? null,
      recoveryDigest: recovered.recoveryDigest,
      // The source plane defines the coordinate origin; the wrapper's own
      // `coordinateFrame: "source"` is the second, structural statement of it.
      zRefMm: 0,
    };
  }

  const measuredValue = project.measuredSource;
  if (measuredValue === undefined) return null;
  const measured = validateMeasuredSource(measuredValue);
  if (!measured.ok) return null;
  const ensemble = measured.value.ensemble;
  // The reference plane of a measured source is a property of the handoff, not
  // of the archive: the provenance carries the one the fit was taken against.
  const provenanceZRef = provenance?.zRefMm;
  return {
    plane: "measured",
    ensemble,
    momentDigest: ensemble.digest,
    calibrationDigest: ensemble.calibrationDigest ?? null,
    recoveryDigest: null,
    zRefMm: isFiniteNumber(provenanceZRef) ? provenanceZRef : measured.value.campaign.zRefMm,
  };
}

/**
 * Hard coupling check in front of a propagation run (I3a).
 *
 * A beam that claims the recovered plane is only propagated together with the
 * ensemble its own recovery section names. The envelope module already refuses
 * a digest MISMATCH; this check additionally refuses a recovered claim that
 * arrives without a recovery digest at all, i.e. a coupling that cannot be
 * verified. An unverifiable claim is a refusal, not a warning.
 */
export function assertRecoveredSourceCoupling(beam: BeamInput, ensemble: MeasuredSourceEnsemble): void {
  const provenance = (beam as { provenance?: Record<string, unknown> }).provenance;
  if (provenance === undefined) return;
  if (provenance.schemaVersion !== "2" || provenance.plane !== "recovered") return;
  if (!isNonEmptyString(provenance.recoveryDigest)) {
    throw new RangeError(
      "a recovered source beam carries no recovery digest: the coupling to its recovery section cannot be checked",
    );
  }
  if (provenance.ensembleDigest !== undefined && provenance.ensembleDigest !== ensemble.digest) {
    throw new RangeError(
      `recovered source coupling refused: the beam names ensemble ${String(provenance.ensembleDigest)} but the propagation runs ${ensemble.digest}`,
    );
  }
}

/**
 * Structural validation of an ensemble handed to a headless job (H-01).
 *
 * The tuple layout is versioned WITH the ensemble: "1" is the six moment
 * columns, "2" additionally carries the drawn calibration columns
 * (`wavelengthUm`, `zScale`, `zOffsetMm`) and their `calibrationDigest`. Both
 * versions are readable — a stored "1" ensemble is not corrupt, the
 * propagation refuses it with its own message — but a declared version has to
 * match the columns it names: a "2" without its calibration columns (or
 * without the digest) is malformed, and a "1" that carries the new columns
 * would let a sender pass a new file off as an old one. Same coupling as
 * `validateMeasuredSource` in packages/caustic/src/project.ts.
 */
function validateMeasuredSourceEnsembleInput(value: unknown, label: string, errors: string[]): value is MeasuredSourceEnsemble {
  if (typeof value !== "object" || value === null) {
    errors.push(`${label} must be an object`);
    return false;
  }
  const ensemble = value as Record<string, unknown>;
  if (ensemble.schemaVersion !== "1" && ensemble.schemaVersion !== "2") {
    errors.push(`${label}.schemaVersion must be "1" or "2"`);
  }
  if (!Number.isInteger(ensemble.nDraws) || (ensemble.nDraws as number) <= 0) errors.push(`${label}.nDraws must be a positive integer`);
  if (!Number.isInteger(ensemble.validCount) || (ensemble.validCount as number) < 0) errors.push(`${label}.validCount must be a non-negative integer`);
  if (typeof ensemble.digest !== "string" || ensemble.digest.length === 0) errors.push(`${label}.digest is required`);
  // The tuple block carries the moment columns in BOTH versions; the drawn
  // calibration columns are the version-2 addition and are all-or-nothing.
  const momentColumns = ["w0xMm", "w0yMm", "z0xMm", "z0yMm", "m2x", "m2y"] as const;
  const calibrationColumns = ["wavelengthUm", "zScale", "zOffsetMm"] as const;
  const tuples = ensemble.tuples;
  let tuplesVersion: "1" | "2" | null = null;
  if (typeof tuples !== "object" || tuples === null) {
    errors.push(`${label}.tuples must be an object`);
  } else {
    const columns = tuples as Record<string, unknown>;
    if (columns.encoding !== "f64le-base64") errors.push(`${label}.tuples.encoding must be f64le-base64`);
    if (!Number.isInteger(columns.count) || (columns.count as number) < 0) {
      errors.push(`${label}.tuples.count must be a non-negative integer`);
    }
    for (const column of momentColumns) {
      if (!isNonEmptyString(columns[column])) errors.push(`${label}.tuples.${column} is required`);
    }
    if (!isNonEmptyString(columns.flags)) errors.push(`${label}.tuples.flags is required`);
    const carried = calibrationColumns.filter((column) => columns[column] !== undefined);
    if (carried.length !== 0 && carried.length !== calibrationColumns.length) {
      errors.push(`${label}.tuples carries only some drawn-calibration columns (${carried.join(", ")}): they are written together`);
    }
    tuplesVersion = carried.length === calibrationColumns.length ? "2" : "1";
  }
  if (
    (ensemble.schemaVersion === "1" || ensemble.schemaVersion === "2") &&
    tuplesVersion !== null &&
    ensemble.schemaVersion !== tuplesVersion
  ) {
    errors.push(
      `${label}.schemaVersion is "${String(ensemble.schemaVersion)}" but the tuple block carries the layout of version "${tuplesVersion}"`,
    );
  }
  if (ensemble.schemaVersion === "2" && ensemble.calibrationDigest === undefined) {
    errors.push(`${label}.calibrationDigest is required for a version-2 ensemble`);
  }
  if (ensemble.calibrationDigest !== undefined && !isNonEmptyString(ensemble.calibrationDigest)) {
    errors.push(`${label}.calibrationDigest must be a string`);
  }
  if (
    ensemble.uncertaintyStatus !== "complete" &&
    ensemble.uncertaintyStatus !== "review" &&
    ensemble.uncertaintyStatus !== "blocked"
  ) {
    errors.push(`${label}.uncertaintyStatus is invalid`);
  }
  return errors.length === 0;
}

/** Full input validation for measured-envelope-propagation (Plan v6 §7.4). */
export function validateMeasuredEnvelopePropagationInput(input: {
  beam: BeamInput;
  components: BeamlineComponent[];
  zStepMm?: number;
  ensemble: MeasuredSourceEnsemble;
  zRefMm?: number;
}): ValidationResult<{
  beam: BeamInput;
  components: BeamlineComponent[];
  zStepMm?: number;
  ensemble: MeasuredSourceEnsemble;
  zRefMm?: number;
}> {
  const errors: string[] = [];
  if (typeof input !== "object" || input === null) return { ok: false, errors: ["measured envelope input must be an object"] };
  const beam = validateBeamInput(input.beam);
  if (!beam.ok) errors.push(...beam.errors);
  else if (beam.value.kind !== "moment") errors.push("beam must be kind moment for measured envelope propagation");
  if (!Array.isArray(input.components) || input.components.length === 0) errors.push("components must be a non-empty array");
  else {
    for (const component of input.components) {
      const result = validateComponent(component);
      if (!result.ok) errors.push(...result.errors);
    }
  }
  if (input.zStepMm !== undefined && !(isFiniteNumber(input.zStepMm) && input.zStepMm > 0)) {
    errors.push("zStepMm must be a positive finite number when present");
  }
  if (input.zRefMm !== undefined && !isFiniteNumber(input.zRefMm)) {
    errors.push("zRefMm must be a finite number when present");
  }
  // I3a: the coupling of a recovered source is a PRECONDITION of the job, so a
  // beam whose claim cannot be verified fails here instead of being propagated
  // into a geometry it never had.
  try {
    assertRecoveredSourceCoupling(input.beam, input.ensemble);
  } catch (error) {
    errors.push(error instanceof Error ? error.message : String(error));
  }
  validateMeasuredSourceEnsembleInput(input.ensemble, "ensemble", errors);

  const provenance = (input.beam as { provenance?: Record<string, unknown> } | undefined)?.provenance;
  const isRecovered = provenance?.plane === "recovered";
  if (isRecovered) {
    if (input.zRefMm !== undefined && input.zRefMm !== 0) {
      errors.push("zRefMm must be 0 or omitted for recovered source");
    }
  } else {
    const hasJobZRef = isFiniteNumber(input.zRefMm);
    const hasProvenanceZRef = isFiniteNumber(provenance?.zRefMm);
    if (!hasJobZRef && !hasProvenanceZRef) {
      errors.push(
        "measured envelope propagation requires a reference plane: provide zRefMm in job input or beam provenance with finite zRefMm",
      );
    }
  }

  return errors.length === 0 ? { ok: true, value: input, errors: [] } : { ok: false, errors };
}

/** Full input validation for the caustic-fit job (Plan v6 §7.4). runHeadlessJobJson only checks `kind`. */
export function validateCausticCampaignInput(input: CausticCampaignInput): ValidationResult<CausticCampaignInput> {
  const errors: string[] = [];
  if (typeof input !== "object" || input === null) return { ok: false, errors: ["caustic campaign input must be an object"] };
  if (input.schemaVersion !== "1") errors.push('schemaVersion must be "1"');
  if (!(isFiniteNumber(input.wavelengthUm) && input.wavelengthUm > 0)) errors.push("wavelengthUm must be a positive finite number");
  if (!isFiniteNumber(input.zRefMm)) errors.push("zRefMm must be a finite number");
  if (input.source !== "intrinsic" && input.source !== "delivered-sample" && input.source !== "delivered-population") {
    errors.push("source is invalid");
  }
  if (input.fitWeighting !== "ols" && input.fitWeighting !== "wls") errors.push("fitWeighting must be ols or wls");
  if (input.ensembleDraws !== undefined) {
    if (!Number.isInteger(input.ensembleDraws) || input.ensembleDraws <= 0) {
      errors.push("ensembleDraws must be a positive integer");
    } else if (input.ensembleDraws > MAX_ENSEMBLE_DRAWS) {
      errors.push(`ensembleDraws must be at most ${MAX_ENSEMBLE_DRAWS}`);
    }
  }
  validateCampaignCalibration(input.calibration, errors);
  if (!Array.isArray(input.groups) || input.groups.length === 0) errors.push("groups must be a non-empty array");
  else {
    input.groups.forEach((group, index) => validateCausticGroupInput(group, `groups[${index}]`, errors));
    const seen = new Set<string>();
    const duplicateKeys: string[] = [];
    for (const group of input.groups) {
      if (typeof group === "object" && group !== null) {
        const { zMm, groupId } = group as { zMm?: unknown; groupId?: unknown };
        if (isFiniteNumber(zMm) && isNonEmptyString(groupId)) {
          const key = `z = ${zMm} mm, ${groupId}`;
          if (seen.has(key)) {
            if (!duplicateKeys.includes(key)) duplicateKeys.push(key);
          } else {
            seen.add(key);
          }
        }
      }
    }
    if (duplicateKeys.length > 0) {
      errors.push(`${DUPLICATE_GROUP_KEY}: duplicate canonical group key (zMm, groupId): ${duplicateKeys.join("; ")}`);
    }
  }
  return errors.length === 0 ? { ok: true, value: input, errors: [] } : { ok: false, errors };
}

function runCausticFitJob(input: CausticCampaignInput): CausticFitJobResult {
  const validation = validateCausticCampaignInput(input);
  if (!validation.ok) throw new RangeError(validation.errors.join("; "));
  const seed = input.calibration.prng.seed >>> 0;
  // M-05 follow-up: the per-group seed is derived from the CANONICAL group
  // position, not from the position the caller happened to hand in. The seed
  // lands in the group body (`jitter.seed`) and therefore in the group
  // fingerprint, so seeding the raw input order made the campaign fingerprint
  // order dependent again. Same canonicalization as fitCausticCampaign.
  //
  // E-06: the aggregation has to SEE the campaign source product, exactly as
  // `fitCausticCampaign` passes it (`packages/caustic/src/fit.ts`). Without it
  // this job aggregated intrinsically while its groups and its fit claimed to
  // carry the delivered moments - a fit was labelled by a product it never
  // used. Intrinsic input is unchanged by this: the default IS intrinsic.
  const groups = orderPlaneGroups(input.groups).map((group, index) =>
    aggregateCausticPlaneGroup(group, { seed: (seed ^ index) >>> 0, source: input.source }),
  );
  const fit = fitAggregatedCampaign({
    groups,
    wavelengthUm: input.wavelengthUm,
    zRefMm: input.zRefMm,
    source: input.source,
    fitWeighting: input.fitWeighting,
    calibration: input.calibration,
  });
  const draws = input.ensembleDraws ?? ENSEMBLE_DRAWS;
  const ensemble =
    input.ensembleDraws === undefined
      ? undefined
      : generateMeasuredSourceEnsemble({
          fit,
          groups,
          calibration: input.calibration,
          // M-04: the ensemble and its null model follow the weighting that was
          // ACTUALLY used, never the requested one - weighted least squares can
          // fall back (per axis, `fit.fitWeightingUsed`). The per-axis record on
          // the fit is authoritative inside the ensemble module; this single
          // argument only covers a fit without one and is therefore the honest
          // summary of the actual pair, not `input.fitWeighting`. A split pair
          // cannot be expressed in one mode, so it conservatively names `ols`
          // and leaves the per-axis record to decide.
          // An archived fit may predate the record; the ensemble module falls
          // back to the requested mode in exactly that case, so mirror it here
          // instead of inventing a second rule.
          fitWeighting:
            fit.fitWeightingUsed === undefined
              ? input.fitWeighting
              : fit.fitWeightingUsed.x === fit.fitWeightingUsed.y
                ? fit.fitWeightingUsed.x
                : "ols",
          draws,
        });
  return { ...fit, groups, ensemble };
}

/**
 * measurement-train-validate (Messstrecke stage 1, headless): structural
 * validation of the train, its fingerprint, the paraxial card and the derived
 * geometry, plus the consistency errors against the campaign fit. A malformed
 * train fails the job; a train that merely disagrees with the fit comes back
 * with `errors` filled in.
 */
export function runMeasurementTrainValidateJob(input: { train: unknown; fit: CausticCampaignFit }): MeasurementTrainValidationResult {
  const validation = validateMeasurementTrain(input.train);
  if (!validation.ok) throw new RangeError(validation.errors.join("; "));
  const consistency = checkTrainAgainstFit(input.fit, validation.value);
  const derived = measurementTrainDerived(validation.value);
  return {
    fingerprint: measurementTrainFingerprint(validation.value),
    card: derived.card,
    derived: {
      exitZmm: derived.exitZmm,
      imageGapMm: derived.imageGapMm,
      backFocalDistanceMm: derived.backFocalLengthMm ?? null,
    },
    errors: consistency.errors,
  };
}

/**
 * measurement-train-recover (Messstrecke stage 3, I3a, headless).
 *
 * `ensemble` is the additive widening of the stage-1 request:
 *
 * - WITHOUT it the job stays the nominal diagnosis. That is not a failure, but
 *   it is not a releasable source either, and `eligibility.allowed === false`
 *   says so with the structured reason `ensemble-not-supplied`.
 * - WITH it - and with the `sampling` declaration plus the `modelEvidence` the
 *   assessment is conditioned on - the full non-linear mapping runs and the
 *   result carries the nominal values, the uncertainty bands and the final
 *   release decision.
 *
 * The OUTER job success (`ok`) and the INNER physical refusal
 * (`eligibility.allowed`) stay distinguishable: a refused source is a result
 * with its reasons, not a job that failed, and the nominal diagnosis stays
 * readable next to it. Nothing here is physics: the mapping, the gates and the
 * bands come from the package.
 */
export type MeasurementTrainRecoverJobInput = {
  fit: CausticCampaignFit;
  train: MeasurementTrain;
  /** Stored measurement archive (schema version "2" with its drawn calibration). */
  ensemble?: MeasuredSourceEnsemble;
  /** Archived, re-checkable model evidence of the axis-coupling verdict. */
  modelEvidence?: RecoveryModelEvidence;
  /** Declared sampling contract; `unspecified` produces a diagnosis only. */
  sampling?: RecoverySampling;
  /** Declared source axes; missing means unconfirmed and never releases a source. */
  axesDeclared?: RecoveryAxisDeclaration;
};

export type MeasurementTrainRecoverJobEligibility = {
  /** Final release decision of the physical assessment. */
  allowed: boolean;
  /** Structured reasons - refusal and review reasons in one list. */
  reasons: string[];
};

export type MeasurementTrainRecoverJobResult = MeasurementTrainRecoveryResult & {
  /**
   * Full ensemble uncertainty. `null` means "no ensemble assessed" (missing
   * archive, missing declaration or a refusal before bands existed) - never
   * "zero spread".
   */
  uncertainty: RecoveryUncertainty | null;
  /** Final release decision; `allowed:false` is a physical refusal. */
  eligibility: MeasurementTrainRecoverJobEligibility;
};

export function runMeasurementTrainRecoverJob(
  input: MeasurementTrainRecoverJobInput,
): MeasurementTrainRecoverJobResult {
  const nominal = deembedCampaignFit(input.fit, input.train);

  if (input.ensemble === undefined) {
    // Diagnosis only. The nominal numbers stay visible; what is missing is the
    // uncertainty evaluation, and a missing one is never a source.
    return {
      ...nominal,
      uncertainty: null,
      eligibility: { allowed: false, reasons: ["ensemble-not-supplied"] },
    };
  }
  if (input.sampling === undefined || input.modelEvidence === undefined) {
    // A full assessment without its declaration is not a full assessment: the
    // returned bands would have no stated scope.
    return {
      ...nominal,
      uncertainty: null,
      eligibility: { allowed: false, reasons: ["sampling-declaration-missing"] },
    };
  }

  const recovery = recoverSourceEnsemble(
    {
      fit: input.fit,
      train: input.train,
      ensemble: input.ensemble,
      modelEvidence: input.modelEvidence,
      sampling: input.sampling,
      axesDeclared: input.axesDeclared,
    },
    // Lane H owns both gates. Handing them over is the whole point of the
    // orchestration layer: without them the model would stay unconfirmed.
    { assessAxisModel: assessRecoveryAxisModel, assessAperture: assessRecoveryAperture },
  );

  if (recovery.status === "refused") {
    return {
      ...nominal,
      uncertainty: null,
      eligibility: { allowed: false, reasons: [...recovery.reasons] },
    };
  }
  return {
    ...nominal,
    uncertainty: recovery.uncertainty,
    eligibility: { allowed: recovery.eligibility.allowed, reasons: [...recovery.eligibility.reasons] },
  };
}

function runMeasuredEnvelopePropagationJob(input: {
  beam: BeamInput;
  components: BeamlineComponent[];
  zStepMm?: number;
  ensemble: MeasuredSourceEnsemble;
  zRefMm?: number;
}): MeasuredEnvelopeResult {
  const validation = validateMeasuredEnvelopePropagationInput(input);
  if (!validation.ok) throw new RangeError(validation.errors.join("; "));
  return simulateMeasuredBeamEnsemble({
    beam: validation.value.beam,
    source: { kind: "ensemble", ensemble: validation.value.ensemble },
    components: validation.value.components,
    zStepMm: validation.value.zStepMm,
    zRefMm: validation.value.zRefMm,
  });
}

export function projectToBeamlineInput(project: ModeForgeProject): BeamlineInput {
  return {
    version: project.version,
    beam: project.beam,
    components: project.beamline,
    pulse: project.pulses,
  };
}

/** The simulation of a project whose source part has already been checked. */
function simulateCheckedProject(project: ModeForgeProject): HeadlessRunResult {
  const beamline = simulateBeamline(projectToBeamlineInput(project));
  return {
    version: project.version,
    beamline,
    warnings: beamline.warnings,
  };
}

/**
 * The object runner. Stage 5b: the source part is checked the way the JSON
 * parser checks it (`projectSourceErrors`) BEFORE anything is simulated - an
 * in-memory project is no more trusted than a file. A project that does not
 * pass is refused with a RangeError naming every finding, like the other
 * request-shaped refusals of this module.
 */
export function runModeForgeProject(project: ModeForgeProject): HeadlessRunResult {
  const errors = projectSourceErrors(project);
  if (errors.length > 0) throw new RangeError(errors.join("; "));
  return simulateCheckedProject(project);
}

/** Outcome of a project run together with its densified envelope run. */
export type ModeForgeProjectEnvelopeRun =
  | { ok: true; canonical: HeadlessRunResult; dense: BeamlineResult | null }
  | { ok: false; errors: string[] };

/**
 * A project run and its densified envelope run as ONE chain (stage 5b).
 *
 * The beamline view simulates every project twice - the canonical run and a
 * densified copy of the same layout for a smooth envelope - and both runs carry
 * the same source part. Checking that part once per run meant recalculating the
 * same recovery record twice per edit behind one another. Here the source part
 * is checked once (`projectSourceErrors`, the same check as every other entry
 * point), the canonical run follows, and `denseComponents` - the caller's
 * display-only layout construction, handed the canonical result - may name the
 * components of the second run, which replaces ONLY the components.
 *
 * Nothing is trusted by identity: both runs simulate a copy of the beam taken
 * right after the check, so a callback that edits the caller's project between
 * the runs changes nothing that is simulated. A second call checks again. A
 * dense run that fails yields `dense: null`, as it always did.
 */
export function runModeForgeProjectWithEnvelope(
  project: ModeForgeProject,
  denseComponents: (canonical: BeamlineResult) => BeamlineComponent[] | null,
): ModeForgeProjectEnvelopeRun {
  let checked: ModeForgeProject;
  let canonical: HeadlessRunResult;
  try {
    const errors = projectSourceErrors(project);
    if (errors.length > 0) return { ok: false, errors };
    checked = { ...project, beam: structuredClone(project.beam) };
    canonical = simulateCheckedProject(checked);
  } catch (error) {
    return { ok: false, errors: [error instanceof Error ? error.message : String(error)] };
  }
  let dense: BeamlineResult | null = null;
  try {
    const components = denseComponents(canonical.beamline);
    if (components !== null) dense = simulateCheckedProject({ ...checked, beamline: components }).beamline;
  } catch {
    dense = null;
  }
  return { ok: true, canonical, dense };
}

export function runModeForgeProjectJson(json: string): ValidationResult<HeadlessRunResult> {
  // The parser runs the one source check; the simulation below does not repeat it.
  const project = parseProjectJson(json);
  if (!project.ok) return project;
  try {
    const result = simulateCheckedProject(project.value);
    if (result.beamline.warnings.some((item) => item.severity === "error")) {
      return { ok: false, errors: result.beamline.warnings.filter((item) => item.severity === "error").map((item) => item.message) };
    }
    return { ok: true, value: result, errors: [] };
  } catch (error) {
    return { ok: false, errors: [error instanceof Error ? error.message : String(error)] };
  }
}

function runFieldFresnelJob(input: FieldFresnelJobInput): FieldFresnelJobResult {
  let field =
    input.field ??
    (input.gaussian
      ? input.mode
        ? createModeFieldAtPlane({
            ...input.gaussian,
            // Second-moment semantics like the beamline path: the waist is the measured
            // second-moment waist; the embedded Gaussian is smaller per axis
            radiusXmm:
              input.gaussian.waistRadiusMm /
              Math.sqrt(input.mode.kind === "HG" ? 2 * input.mode.m + 1 : 2 * input.mode.p + Math.abs(input.mode.l) + 1),
            radiusYmm:
              input.gaussian.waistRadiusMm /
              Math.sqrt(input.mode.kind === "HG" ? 2 * input.mode.n + 1 : 2 * input.mode.p + Math.abs(input.mode.l) + 1),
            mode: input.mode,
          })
        : createGaussianField(input.gaussian)
      : undefined);
  if (!field) throw new RangeError("field-fresnel job requires field or gaussian input");
  input.onProgress?.({ done: 0, total: 1 });
  const inputPower = fieldPower(field);
  if (input.apertureRadiusMm !== undefined) field = applyCircularAperture(field, input.apertureRadiusMm);
  const inputImage = fieldImage(field);
  const propagated =
    input.method === "angular-spectrum" ? propagateAngularSpectrum(field, input.distanceMm) : propagateFresnel(field, input.distanceMm);
  input.onProgress?.({ done: 1, total: 1 });
  const outputPower = fieldPower(propagated);
  const radii = fieldMomentRadii(propagated);
  const warnings = input.samplingBeamRadiusMm !== undefined ? fieldSamplingWarnings(field, input.samplingBeamRadiusMm) : [];
  return {
    inputPower,
    outputPower,
    momentRadiusXmm: radii.radiusXmm,
    momentRadiusYmm: radii.radiusYmm,
    inputImage,
    outputImage: fieldImage(propagated),
    warnings,
  };
}

function wavefrontRadiusFromQ(q: Complex): number | undefined {
  const inverse = inverseComplex(q);
  if (Math.abs(inverse.re) < 1e-12) return undefined;
  return 1 / inverse.re;
}

function initialQs(beam: BeamInput): { qx: Complex; qy: Complex; wavelengthUm: number; m2Warning?: SimulationWarning } {
  if (beam.kind === "gaussian") {
    const m2 = beam.m2 ?? 1;
    return {
      qx: qAtZ(-beam.waistPositionMm, beam.waistRadiusMm, beam.wavelengthUm, m2),
      qy: qAtZ(-beam.waistPositionMm, beam.waistRadiusMm, beam.wavelengthUm, m2),
      wavelengthUm: beam.wavelengthUm * m2,
      m2Warning:
        m2 === 1
          ? undefined
          : warning("UNSUPPORTED_PROFILE_PROPAGATION", "Field beamline uses effective wavelength to approximate Gaussian M2 propagation.", "warning"),
    };
  }
  if (beam.kind === "elliptical-gaussian") {
    const m2x = beam.m2x ?? 1;
    const m2y = beam.m2y ?? 1;
    // equal per-axis M2 admits the same exact effective-wavelength trick as
    // the symmetric Gaussian; unequal M2 cannot be modeled in a single scalar
    // run - say so honestly instead of silently propagating with M2 = 1
    // divergence (S17 cross-review finding)
    return {
      qx: qAtZ(-beam.waistPositionXmm, beam.waistRadiusXmm, beam.wavelengthUm, m2x),
      qy: qAtZ(-beam.waistPositionYmm, beam.waistRadiusYmm, beam.wavelengthUm, m2y),
      wavelengthUm: m2x === m2y ? beam.wavelengthUm * m2x : beam.wavelengthUm,
      m2Warning:
        m2x === 1 && m2y === 1
          ? undefined
          : m2x === m2y
            ? warning("UNSUPPORTED_PROFILE_PROPAGATION", "Field beamline uses effective wavelength to approximate Gaussian M2 propagation.", "warning")
            : warning(
                "UNSUPPORTED_PROFILE_PROPAGATION",
                `Different x/y M2 values (${m2x}/${m2y}) cannot be modeled in a single scalar run: the field propagates with M2 = 1 divergence. Treat field results as qualitative for this beam.`,
                "warning",
              ),
    };
  }
  return {
    qx: qAtZ(-beam.waistPositionXmm, beam.d4SigmaDiameterXmm / 2, beam.wavelengthUm, beam.m2x),
    qy: qAtZ(-(beam.waistPositionYmm ?? beam.waistPositionXmm), (beam.d4SigmaDiameterYmm ?? beam.d4SigmaDiameterXmm) / 2, beam.wavelengthUm, beam.m2y ?? beam.m2x),
    wavelengthUm: beam.m2x === (beam.m2y ?? beam.m2x) ? beam.wavelengthUm * beam.m2x : beam.wavelengthUm,
    m2Warning: warning(
      "UNSUPPORTED_PROFILE_PROPAGATION",
      beam.m2x === (beam.m2y ?? beam.m2x)
        ? "Field beamline approximates the moment beam as a Gaussian field (effective-wavelength M2 propagation)."
        : `Moment beam with different x/y M2 (${beam.m2x}/${beam.m2y}) cannot be modeled in a single scalar run: the field propagates with M2 = 1 divergence. Treat field results as qualitative.`,
      "warning",
    ),
  };
}

function embeddedWaists(beam: BeamInput): { w0xMm: number; w0yMm: number; z0xMm: number; z0yMm: number } {
  if (beam.kind === "gaussian")
    return { w0xMm: beam.waistRadiusMm, w0yMm: beam.waistRadiusMm, z0xMm: beam.waistPositionMm, z0yMm: beam.waistPositionMm };
  if (beam.kind === "elliptical-gaussian")
    return { w0xMm: beam.waistRadiusXmm, w0yMm: beam.waistRadiusYmm, z0xMm: beam.waistPositionXmm, z0yMm: beam.waistPositionYmm };
  return {
    w0xMm: beam.d4SigmaDiameterXmm / 2,
    w0yMm: (beam.d4SigmaDiameterYmm ?? beam.d4SigmaDiameterXmm) / 2,
    z0xMm: beam.waistPositionXmm,
    z0yMm: beam.waistPositionYmm ?? beam.waistPositionXmm,
  };
}

function fieldFromBeam(beam: BeamInput, grid: FieldGridInput, mode?: TransverseMode): { field: ScalarField; warnings: SimulationWarning[] } {
  if (mode) {
    // true mode source: the user waist is the EMBEDDED-Gaussian waist, so the
    // plane geometry (w, R) comes from the M2=1 embedded q at the true
    // wavelength; the mode structure carries its own M2 under propagation.
    const { w0xMm, w0yMm, z0xMm, z0yMm } = embeddedWaists(beam);
    // Second-moment semantics: the beam waist is the MEASURED second-moment waist
    // of the mode; the embedded Gaussian is smaller by sqrt(M2) per axis
    const m2xMode = mode.kind === "HG" ? 2 * mode.m + 1 : 2 * mode.p + Math.abs(mode.l) + 1;
    const m2yMode = mode.kind === "HG" ? 2 * mode.n + 1 : m2xMode;
    const qx = qAtZ(-z0xMm, w0xMm / Math.sqrt(m2xMode), beam.wavelengthUm, 1);
    const qy = qAtZ(-z0yMm, w0yMm / Math.sqrt(m2yMode), beam.wavelengthUm, 1);
    const label = mode.kind === "HG" ? `HG(${mode.m},${mode.n})` : `LG(${mode.p},${mode.l})`;
    const modeWarnings: SimulationWarning[] = [];
    if (mode.kind === "LG" && (Math.abs(w0xMm - w0yMm) > 1e-12 || Math.abs(z0xMm - z0yMm) > 1e-12)) {
      modeWarnings.push(
        warning(
          "UNSUPPORTED_PROFILE_PROPAGATION",
          `LG modes are rotationally symmetric: the elliptical source was circularized using the x-axis waist ${w0xMm} mm.`,
          "warning",
        ),
      );
    }
    const m2Hint =
      m2xMode === m2yMode
        ? `Set the beam M2 to ${m2xMode} for a consistent fast-mode cross-check.`
        : `Set M2x = ${m2xMode} and M2y = ${m2yMode} (elliptical beam) for a consistent per-axis cross-check.`;
    return {
      field: createModeFieldAtPlane({
        ...grid,
        wavelengthUm: beam.wavelengthUm,
        radiusXmm: radiusFromQ(qx, beam.wavelengthUm, 1),
        radiusYmm: radiusFromQ(qy, beam.wavelengthUm, 1),
        wavefrontRadiusXmm: wavefrontRadiusFromQ(qx),
        wavefrontRadiusYmm: wavefrontRadiusFromQ(qy),
        mode,
      }),
      warnings: [
        ...modeWarnings,
        warning(
          "UNSUPPORTED_PROFILE_PROPAGATION",
          `Mode source ${label}: the beam waist is read as the mode's measured second-moment waist (embedded Gaussian w0/sqrt(M2) per axis). ${m2Hint}`,
          "info",
        ),
      ],
    };
  }
  const { qx, qy, wavelengthUm, m2Warning } = initialQs(beam);
  const warnings = m2Warning ? [m2Warning] : [];
  return {
    field: createGaussianFieldAtPlane({
      ...grid,
      wavelengthUm,
      radiusXmm: radiusFromQ(qx, beam.wavelengthUm, beam.kind === "gaussian" ? beam.m2 ?? 1 : beam.kind === "elliptical-gaussian" ? beam.m2x ?? 1 : beam.m2x),
      radiusYmm: radiusFromQ(qy, beam.wavelengthUm, beam.kind === "gaussian" ? beam.m2 ?? 1 : beam.kind === "elliptical-gaussian" ? beam.m2y ?? 1 : beam.m2y ?? beam.m2x),
      wavefrontRadiusXmm: wavefrontRadiusFromQ(qx),
      wavefrontRadiusYmm: wavefrontRadiusFromQ(qy),
    }),
    warnings,
  };
}

function propagateField(field: ScalarField, distanceMm: number, method: FieldBeamlineJobInput["method"]): ScalarField {
  return method === "angular-spectrum" ? propagateAngularSpectrum(field, distanceMm) : propagateFresnel(field, distanceMm);
}

function componentLength(component: BeamlineComponent): number {
  if (component.kind === "free-space") return component.lengthMm;
  if (component.kind === "slab") return component.thicknessMm;
  if (component.kind === "thick-lens") return component.thicknessMm;
  return 0;
}

function componentApertureRadius(component: BeamlineComponent): number | undefined {
  return "apertureRadiusMm" in component ? component.apertureRadiusMm : undefined;
}

type FieldStep =
  | { kind: "propagate"; physicalMm: number; opticalMm: number }
  | { kind: "transform"; apply: (field: ScalarField) => ScalarField };

// Field-domain interpretation of a component: zero-length phase/aperture
// transforms plus propagation spans (physical length vs. reduced optical path).
function componentFieldSteps(component: BeamlineComponent, surfacePhase: "ideal" | "real-sag" = "ideal"): FieldStep[] {
  const steps: FieldStep[] = [];
  if (component.kind === "free-space")
    steps.push({ kind: "propagate", physicalMm: component.lengthMm, opticalMm: component.lengthMm / (component.refractiveIndex ?? 1) });
  if (component.kind === "slab")
    steps.push({ kind: "propagate", physicalMm: component.thicknessMm, opticalMm: component.thicknessMm / component.refractiveIndex });
  if (component.kind === "thin-lens") steps.push({ kind: "transform", apply: (field) => applyThinLensPhase(field, component.focalLengthMm) });
  if (component.kind === "cylindrical-lens")
    steps.push({ kind: "transform", apply: (field) => applyThinLensPhase(field, component.focalLengthMm, component.axis) });
  if (component.kind === "thick-lens" && surfacePhase === "real-sag") {
    // real surface geometry: exact sag phase per surface + internal reduced path
    steps.push({ kind: "transform", apply: (field) => applySphericalSurfacePhase(field, component.radius1Mm, 1, component.refractiveIndex) });
    steps.push({ kind: "propagate", physicalMm: component.thicknessMm, opticalMm: component.thicknessMm / component.refractiveIndex });
    steps.push({ kind: "transform", apply: (field) => applySphericalSurfacePhase(field, component.radius2Mm, component.refractiveIndex, 1) });
  } else if (component.kind === "thick-lens") {
    const card = paraxialCard(
      thickSphericalLensStack({
        id: component.id,
        radius1Mm: component.radius1Mm,
        radius2Mm: component.radius2Mm,
        thicknessMm: component.thicknessMm,
        refractiveIndex: component.refractiveIndex,
        apertureRadiusMm: component.apertureRadiusMm,
      }),
    );
    const focal = card.effectiveFocalLengthMm;
    if (focal !== undefined) steps.push({ kind: "transform", apply: (field) => applyThinLensPhase(field, focal) });
    steps.push({ kind: "propagate", physicalMm: component.thicknessMm, opticalMm: component.thicknessMm / component.refractiveIndex });
  }
  if (component.kind === "surface-stack") {
    if (surfacePhase === "real-sag") {
      // surface-by-surface: exact sag phase (glass-glass included via deltaN),
      // per-surface apertures, reduced path per gap
      let nCurrent = 1;
      for (const surface of component.surfaces) {
        const nBefore = nCurrent;
        const nAfter = surface.refractiveIndexAfter;
        steps.push({ kind: "transform", apply: (field) => applySphericalSurfacePhase(field, surface.radiusMm, nBefore, nAfter) });
        if (surface.apertureRadiusMm !== undefined) {
          const aperture = surface.apertureRadiusMm;
          steps.push({ kind: "transform", apply: (field) => applyCircularAperture(field, aperture) });
        }
        if (surface.thicknessAfterMm > 0) {
          steps.push({ kind: "propagate", physicalMm: surface.thicknessAfterMm, opticalMm: surface.thicknessAfterMm / nAfter });
        }
        nCurrent = nAfter;
      }
    } else {
      // ideal mode mirrors the thick-lens crudeness: one EFL phase up front,
      // one reduced-path span, tightest aperture at the exit
      const card = paraxialCard(stackOpticFromComponent(component));
      const focal = card.effectiveFocalLengthMm;
      if (focal !== undefined) steps.push({ kind: "transform", apply: (field) => applyThinLensPhase(field, focal) });
      const physicalMm = component.surfaces.reduce((sum, surface) => sum + surface.thicknessAfterMm, 0);
      const opticalMm = component.surfaces.reduce((sum, surface) => sum + surface.thicknessAfterMm / surface.refractiveIndexAfter, 0);
      if (physicalMm > 0) steps.push({ kind: "propagate", physicalMm, opticalMm });
      const minAperture = component.surfaces.reduce<number | undefined>(
        (min, surface) =>
          surface.apertureRadiusMm !== undefined && (min === undefined || surface.apertureRadiusMm < min) ? surface.apertureRadiusMm : min,
        undefined,
      );
      if (minAperture !== undefined) steps.push({ kind: "transform", apply: (field) => applyCircularAperture(field, minAperture) });
    }
    return steps;
  }
  const apertureRadius = component.kind === "aperture" ? component.apertureRadiusMm : componentApertureRadius(component);
  if (apertureRadius !== undefined) steps.push({ kind: "transform", apply: (field) => applyCircularAperture(field, apertureRadius) });
  return steps;
}

function summarizeFieldPlane(field: ScalarField, zMm: number, label: string, componentId?: string): FieldPlaneSummary {
  const radii = fieldMomentRadii(field);
  return {
    zMm,
    label,
    componentId,
    power: fieldPower(field),
    radiusXmm: radii.radiusXmm,
    radiusYmm: radii.radiusYmm,
  };
}

function fieldImage(field: ScalarField): FieldImageGrid {
  const values = fieldIntensity(field);
  const max = Math.max(...values);
  return { nx: field.nx, ny: field.ny, dxMm: field.dxMm, dyMm: field.dyMm, values: max > 0 ? values.map((value) => value / max) : values, max };
}

function runFieldBeamlineJob(input: FieldBeamlineJobInput): FieldBeamlineJobResult {
  const analytical = simulateBeamline(input.beamline);
  if (analytical.warnings.some((item) => item.severity === "error")) {
    return {
      analytical,
      finalPlane: { zMm: 0, label: "invalid", power: 0, radiusXmm: 0, radiusYmm: 0 },
      planes: [],
      probes: [],
      image: { ...input.grid, values: [], max: 0 },
      warnings: analytical.warnings,
    };
  }
  const { field: initialField, warnings } = fieldFromBeam(input.beamline.beam, input.grid, input.sourceMode);

  const requestedProbes = input.probesZmm ?? [];
  const probeQueue = requestedProbes.filter((z) => Number.isFinite(z) && z >= 0).sort((a, b) => a - b);
  const invalidProbeCount = requestedProbes.length - probeQueue.length;
  const probeWarnings =
    invalidProbeCount > 0
      ? [warning("INVALID_INPUT", `${invalidProbeCount} probe position(s) ignored: probesZmm entries must be finite and >= 0.`, "warning")]
      : [];
  const probes: FieldBeamlineProbeResult[] = [];
  const probeSamplingWarnings: SimulationWarning[] = [];
  let probeIndex = 0;

  // exact propagation-segment count for progress reporting — mirrors the
  // split arithmetic of the real walk below (probe splits + beyond-end runs)
  const totalSegments = (() => {
    let z = 0;
    let qi = 0;
    let count = 0;
    const countSpan = (physicalMm: number): void => {
      const spanEnd = z + physicalMm;
      // strictly inside only: a probe AT the span end samples after the
      // zero-length transforms that follow (spec: sample-after-element)
      while (qi < probeQueue.length && probeQueue[qi] < spanEnd - 1e-9) {
        const step = Math.max(0, Math.min(probeQueue[qi], spanEnd) - z);
        if (step > 0) {
          count += 1;
          z += step;
        }
        qi += 1;
      }
      if (spanEnd - z > 0) {
        count += 1;
        z = spanEnd;
      }
    };
    for (const component of input.beamline.components) {
      for (const step of componentFieldSteps(component, input.surfacePhase)) if (step.kind === "propagate") countSpan(step.physicalMm);
    }
    while (qi < probeQueue.length) {
      if (probeQueue[qi] - z > 1e-9) {
        count += 1;
        z = probeQueue[qi];
      }
      qi += 1;
    }
    return count;
  })();
  let doneSegments = 0;
  input.onProgress?.({ done: 0, total: totalSegments });

  let field = initialField;
  let zMm = 0;
  const capture = (probeZ: number): void => {
    const summary = summarizeFieldPlane(field, probeZ, "probe");
    probes.push({ ...summary, image: fieldImage(field) });
    // sampling check at the probe plane itself, using the field's own moments
    const probeRadius = Math.max(summary.radiusXmm, summary.radiusYmm);
    if (Number.isFinite(probeRadius) && probeRadius > 0) {
      probeSamplingWarnings.push(...fieldSamplingWarnings(field, probeRadius).map((item) => ({ ...item, zMm: probeZ })));
    }
  };
  // Propagate one span, splitting it at every probe position that falls inside.
  // opticalMm is the reduced path actually propagated (t/n inside glass) while
  // probe positions are expressed in physical z.
  const propagateSpan = (physicalMm: number, opticalMm: number): void => {
    const spanEnd = zMm + physicalMm;
    const opticalPerPhysical = physicalMm > 0 ? opticalMm / physicalMm : 0;
    // Probes exactly AT the span end are deliberately NOT consumed here: they
    // are captured at the start of the next span (or in the beyond-end loop),
    // i.e. AFTER any zero-length transforms sitting at that z — this is the
    // documented sample-after-element convention and matters for apertures
    // (S16 final audit finding F14).
    while (probeIndex < probeQueue.length && probeQueue[probeIndex] < spanEnd - 1e-9) {
      const probeZ = Math.min(probeQueue[probeIndex], spanEnd);
      const stepMm = Math.max(0, probeZ - zMm);
      if (stepMm > 0) {
        field = propagateField(field, stepMm * opticalPerPhysical, input.method);
        doneSegments += 1;
        input.onProgress?.({ done: doneSegments, total: totalSegments });
      }
      zMm += stepMm;
      capture(probeQueue[probeIndex]);
      probeIndex += 1;
    }
    const restMm = spanEnd - zMm;
    if (restMm > 0) {
      field = propagateField(field, restMm * opticalPerPhysical, input.method);
      doneSegments += 1;
      input.onProgress?.({ done: doneSegments, total: totalSegments });
      zMm = spanEnd;
    }
  };

  // Honest focus check (first live-user report): if an analytic waist inside
  // the propagated range is smaller than ~2 grid cells, the focal field is
  // unrepresentable on this grid - the DFT aliases the lens chirp into a
  // periodic dot pattern. Say so explicitly instead of letting a soothing
  // "diffraction expected" note stand next to a 6000% deviation.
  const focusWarnings: SimulationWarning[] = [];
  {
    const dxMax = Math.max(input.grid.dxMm, input.grid.dyMm);
    const zEndOfWalk = Math.max(analytical.zGridMm.at(-1) ?? 0, ...probeQueue, 0);
    const extentMm = Math.max(input.grid.nx * input.grid.dxMm, input.grid.ny * input.grid.dyMm);
    for (const waist of analytical.waists) {
      if (!(waist.zMm >= 0) || !(waist.radiusMm > 0)) continue;
      // smallest analytic radius the walk actually reaches: the waist itself
      // if it lies inside the walk, else the radius at the walk end
      const distBeyondMm = Math.max(0, waist.zMm - zEndOfWalk);
      const minReachedRadiusMm =
        distBeyondMm === 0
          ? waist.radiusMm
          : gaussianRadiusAtZ(distBeyondMm, waist.radiusMm, input.beamline.beam.wavelengthUm, waist.m2 ?? 1);
      if (minReachedRadiusMm >= 2 * dxMax) continue;
      const neededN = Math.ceil(extentMm / (waist.radiusMm / 3));
      focusWarnings.push(
        warning(
          "FIELD_SAMPLING_LOW",
          `Analytic focus w = ${(waist.radiusMm * 1000).toFixed(2)} um (${waist.axis}) at z = ${waist.zMm.toFixed(2)} mm is smaller than the grid cell dx = ${(dxMax * 1000).toFixed(1)} um: the focal field CANNOT be resolved on this grid and aliasing artifacts are expected near the focus. Resolving it would need roughly N >= ${neededN} at this extent - probe away from the focus or reduce the numerical aperture.`,
          "warning",
          { zMm: waist.zMm },
        ),
      );
      break;
    }
  }

  // real-sag mode: per-surface mask sampling guards against the actual grid
  const surfaceWarnings: SimulationWarning[] = [];
  if (input.surfacePhase === "real-sag") {
    const fallbackAperture = (Math.min(input.grid.nx * input.grid.dxMm, input.grid.ny * input.grid.dyMm) / 2) * 0.999;
    for (const component of input.beamline.components) {
      if (component.kind !== "thick-lens" && component.kind !== "surface-stack") continue;
      // beam-relevant radius = analytic envelope where the beam ENTERS this lens
      const componentResult = analytical.components.find((item) => item.componentId === component.id);
      const zIndex = componentResult ? analytical.zGridMm.indexOf(componentResult.startZmm) : -1;
      const beamRadius =
        zIndex >= 0
          ? Math.max(analytical.envelope.radiusXmm[zIndex] ?? 0, analytical.envelope.radiusYmm?.[zIndex] ?? 0) || undefined
          : undefined;
      if (component.kind === "thick-lens") {
        const aperture = component.apertureRadiusMm ?? fallbackAperture;
        surfaceWarnings.push(
          ...surfacePhaseSamplingWarnings(initialField, component.radius1Mm, 1, component.refractiveIndex, aperture, beamRadius).map(
            (item) => ({ ...item, componentId: component.id }),
          ),
          ...surfacePhaseSamplingWarnings(initialField, component.radius2Mm, component.refractiveIndex, 1, aperture, beamRadius).map(
            (item) => ({ ...item, componentId: component.id }),
          ),
        );
      } else {
        let nCurrent = 1;
        for (const surface of component.surfaces) {
          const aperture = surface.apertureRadiusMm ?? fallbackAperture;
          surfaceWarnings.push(
            ...surfacePhaseSamplingWarnings(initialField, surface.radiusMm, nCurrent, surface.refractiveIndexAfter, aperture, beamRadius).map(
              (item) => ({ ...item, componentId: component.id }),
            ),
          );
          nCurrent = surface.refractiveIndexAfter;
        }
      }
    }
  }

  const planes: FieldPlaneSummary[] = [summarizeFieldPlane(field, zMm, "input")];
  for (const component of input.beamline.components) {
    for (const step of componentFieldSteps(component, input.surfacePhase)) {
      if (step.kind === "transform") field = step.apply(field);
      else propagateSpan(step.physicalMm, step.opticalMm);
    }
    if (input.includePlanes !== false) planes.push(summarizeFieldPlane(field, zMm, component.kind, component.id));
  }
  const finalPlane = summarizeFieldPlane(field, zMm, "output");
  const finalImage = fieldImage(field);
  const samplingRadius = input.samplingBeamRadiusMm ?? analytical.envelope.radiusXmm.at(-1);
  const samplingWarnings = samplingRadius === undefined ? [] : fieldSamplingWarnings(field, samplingRadius);
  // probes at or past the end of the beamline: continue in free space
  while (probeIndex < probeQueue.length) {
    const stepMm = probeQueue[probeIndex] - zMm;
    if (stepMm > 1e-9) {
      field = propagateField(field, stepMm, input.method);
      doneSegments += 1;
      input.onProgress?.({ done: doneSegments, total: totalSegments });
      zMm = probeQueue[probeIndex];
    }
    capture(probeQueue[probeIndex]);
    probeIndex += 1;
  }
  return {
    analytical,
    finalPlane,
    planes,
    probes,
    image: finalImage,
    warnings: [...analytical.warnings, ...warnings, ...focusWarnings, ...surfaceWarnings, ...probeWarnings, ...samplingWarnings, ...probeSamplingWarnings],
  };
}

export function runHeadlessJob(input: HeadlessJobInput): HeadlessJobOutcome {
  try {
    if (input.kind === "modeforge-project") {
      // Stage 5b: the same source check as the parser and the object runner,
      // before the simulation; its findings come back as the job's own errors.
      const errors = projectSourceErrors(input.project);
      if (errors.length > 0) return { ok: false, errors };
      const result = simulateCheckedProject(input.project);
      return { ok: true, value: { version: "0.1", kind: input.kind, result, warnings: result.warnings }, errors: [] };
    }
    if (input.kind === "two-lens-optimizer") {
      const result = optimizeTwoLensTelescope(input.input);
      return { ok: true, value: { version: "0.1", kind: input.kind, result, warnings: result.warnings }, errors: [] };
    }
    if (input.kind === "zmx-import") {
      const result = parseZmxSequential(input.text, { wavelengthUm: input.wavelengthUm, materials: input.materials });
      return { ok: true, value: { version: "0.1", kind: input.kind, result, warnings: result.warnings }, errors: [] };
    }
    if (input.kind === "agf-import") {
      const result = parseAgfCatalog(input.text);
      return { ok: true, value: { version: "0.1", kind: input.kind, result, warnings: result.warnings }, errors: [] };
    }
    if (input.kind === "measured-beam-fit") {
      const result = fitGaussianBeamFromRadii(input.measurements, input.wavelengthUm);
      return { ok: true, value: { version: "0.1", kind: input.kind, result, warnings: result.warnings }, errors: [] };
    }
    if (input.kind === "field-fresnel") {
      const result = runFieldFresnelJob(input.input);
      return { ok: true, value: { version: "0.1", kind: input.kind, result, warnings: result.warnings }, errors: [] };
    }
    if (input.kind === "field-beamline") {
      const result = runFieldBeamlineJob(input.input);
      return { ok: true, value: { version: "0.1", kind: input.kind, result, warnings: result.warnings }, errors: [] };
    }
    if (input.kind === "image-analysis") {
      const result = analyzeImage(input.input);
      return { ok: true, value: { version: "0.1", kind: input.kind, result, warnings: result.warnings }, errors: [] };
    }
    if (input.kind === "caustic-fit") {
      const validation = validateCausticCampaignInput(input.input);
      if (!validation.ok) return { ok: false, errors: validation.errors };
      const result = runCausticFitJob(validation.value);
      return { ok: true, value: { version: "0.1", kind: input.kind, result, warnings: result.warnings }, errors: [] };
    }
    if (input.kind === "measured-envelope-propagation") {
      const validation = validateMeasuredEnvelopePropagationInput(input.input);
      if (!validation.ok) return { ok: false, errors: validation.errors };
      const result = runMeasuredEnvelopePropagationJob(validation.value);
      return {
        ok: true,
        value: { version: "0.1", kind: input.kind, result, warnings: result.warnings },
        errors: [],
      };
    }
    // Messstrecke stage 1. A train that does not parse fails the job; a train
    // that parses but disagrees with the fit comes back as a typed error list
    // inside the result (no new warning code).
    if (input.kind === "measurement-train-validate") {
      const result = runMeasurementTrainValidateJob(input.input);
      return { ok: true, value: { version: "0.1", kind: input.kind, result, warnings: [] }, errors: [] };
    }
    // Messstrecke stage 3 (I3a) and stage 4 (I4). The OUTER job succeeds
    // whenever a nominal statement exists at all; an INNER physical refusal (an
    // unverified or blocked source) travels in `result.eligibility`, so a caller
    // can show the diagnosis next to the refusal instead of an error dialog.
    // Only a nominal back-calculation that cannot be stated at all fails the
    // job. The seven recovery warning codes are attached HERE, on top of the
    // nominal core's own (structurally empty) list, and travel as structured
    // `code` values - never as English prose the interface would have to parse.
    //
    // The one refusal that is ALSO a finding with a number - the aperture
    // clipping - has to reach the caller as such a code, so it is answered with
    // the same outer success and an INNER `ok:false`. Every other request-shaped
    // refusal (malformed train, mismatched wavelength, blocked fit) keeps the
    // outer failure it always had: their success semantics do not move. That
    // failure hands its structured reason keys over beside the errors; it
    // invents no conditioning and carries no warning.
    if (input.kind === "measurement-train-recover") {
      const result = runMeasurementTrainRecoverJob(input.input);
      const warnings = [
        ...(result.ok ? result.value.warnings : []),
        ...measurementTrainRecoveryWarnings(result),
      ];
      if (!result.ok && !(result.reasons.includes("aperture-clipped") && result.aperture !== undefined)) {
        return { ok: false, errors: result.errors, reasons: result.reasons };
      }
      return {
        ok: true,
        value: { version: "0.1", kind: input.kind, result, warnings },
        errors: [],
      };
    }
    return { ok: false, errors: ["unknown headless job kind"] };
  } catch (error) {
    return { ok: false, errors: [error instanceof Error ? error.message : String(error)] };
  }
}

export function runHeadlessJobJson(json: string): HeadlessJobOutcome {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch (error) {
    return { ok: false, errors: [error instanceof Error ? error.message : String(error)] };
  }
  if (!isRecord(parsed)) return { ok: false, errors: ["headless job JSON must be an object"] };
  if (typeof parsed.kind !== "string") return { ok: false, errors: ["headless job kind is required"] };
  return runHeadlessJob(parsed as HeadlessJobInput);
}

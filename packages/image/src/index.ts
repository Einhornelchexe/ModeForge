export type {
  DecodedImage,
  ImageAnalyzerConfig,
  ImageAnalyzerInput,
  ImageCalibration,
  ImageChannel,
  ImageDtype,
  ImagePixelArray,
} from "./contracts.ts";
export { dtypeSaturationLimit, sanitizeMetadataText, validateImageAnalyzerInput } from "./contracts.ts";
export { decodeImageFile } from "./decode.ts";
export type { DecodeOptions } from "./decode.ts";
export { computeImageDiagnostics } from "./diagnostics.ts";
export type { ImageDiagnostics } from "./diagnostics.ts";
export { applyBackground, autoBackgroundCornerRects, estimateBackgroundNoise } from "./background.ts";
export type {
  BackgroundConfig,
  BackgroundImage,
  BackgroundNoiseEstimate,
  BackgroundRect,
  BackgroundResult,
} from "./background.ts";
export {
  computeEllipseMoments,
  computeRectMoments,
  computeSubpixelPeak,
  peakCentroidDistancePx,
} from "./moments.ts";
export type {
  ImageMoments,
  MomentInvalidReason,
  SubpixelPeak,
  SubpixelPeakResult,
} from "./moments.ts";
export { analyzeImage } from "./analyze.ts";
export type {
  ImageAnalysisInput,
  ImageAnalysisResult,
  ImageBackgroundInput,
  ImageRoiInput,
} from "./analyze.ts";
export { computeImageWarnings } from "./warnings.ts";
export { assessAperture } from "./aperture.ts";
export type { ApertureAssessment, ApertureSuppressionReason } from "./aperture.ts";
export { fitGauss1d, fitGauss2d, fitSuperGauss2d } from "./fit.ts";
export type {
  FitOptions,
  FitResult,
  FitStatus,
  Gauss1dFitParams,
  Gauss2dFitParams,
  SuperGauss2dFitParams,
} from "./fit.ts";
export {
  computeEllipticity,
  computeRadialDistribution,
  computeSymmetryErrors,
  encircledPowerRadiusPx,
} from "./metrics.ts";
export type { RadialDistribution, SymmetryErrors } from "./metrics.ts";
export {
  computeProjection,
  extractAxisProfile,
  extractCut,
  measureProfileWidths,
} from "./profiles.ts";
export type {
  LineProfile,
  LineProfileKind,
  ProfileWidths,
  WidthMeasurement,
} from "./profiles.ts";
export {
  compareFitToMoments,
  compareModelResiduals,
  computeResidualOutput,
  mapGauss2dToPhysical,
  mapMomentsToPhysical,
  sigmaFromSuperGaussWidth,
} from "./reporting.ts";
export type { PhysicalBeamGeometry } from "./reporting.ts";
export { suggestRoi } from "./roi.ts";
export type { SuggestedRoi } from "./roi.ts";
export { buildSweepVariants, runRoiStabilitySweep } from "./stability.ts";
export type {
  RoiStabilityReport,
  SweepSensitivity,
  SweepVariant,
  SweepVariantResult,
} from "./stability.ts";
export {
  ALPHA_CONSISTENCY_MAX_PERCENT,
  APERTURE_ALPHA_CHECK,
  APERTURE_ALPHA_DEFAULT,
  AUTO_BACKGROUND_CORNER_FRACTION,
  EDGE_TOUCH_FRACTION,
  HISTOGRAM_BIN_COUNT,
  HOT_PIXEL_K,
  LOCAL_MAX_K,
  MAX_DECODE_PIXELS,
  METADATA_CAP_CHARS,
  MULTI_PEAK_MIN_PEAK_FRACTION,
  MULTI_PEAK_SEPARATION_WIDTH_FACTOR,
  PEDESTAL_HINT_FRACTION,
  RESIDUAL_DISPLAY_MAX_SIZE,
  RESIDUAL_RMS_PEAK_FRACTION,
  RESIDUAL_RMS_SIGMA_FACTOR,
  ROBUST_STATS_MAX_EXACT,
  ROI_SWEEP_SHIFT_FRACTION,
  ROI_SWEEP_SIZE_FACTORS,
  SUGGESTED_ROI_K,
  SUGGESTED_ROI_NOISE_SUSPECT_FRACTION,
  SUGGESTED_ROI_PADDING_PX,
} from "./thresholds.ts";
// Pack-1-Plan v6 sections 2 and 3: the parallel caustic measurement entry.
// Additive only - every export above keeps its meaning and its behaviour.
export {
  containerRadiometryDescriptor,
  gammaDecode,
  linearizeFrame,
  radiometryFullScaleCounts,
  radiometryPlaneVerdict,
  resolveRadiometryDescriptor,
  scanPngColorChunks,
  srgbDecode,
  srgbEncode,
  SRGB_LINEAR_FOOT_L,
  SRGB_LINEAR_FOOT_V,
} from "./radiometry.ts";
export type {
  FrameLinearization,
  FrameLinearizationReason,
  PngColorChunks,
  RadiometryResolution,
  RadiometryUserStatement,
} from "./radiometry.ts";
export {
  labAxisSources,
  labSigmaPixels,
  labTransform,
  mapCovarianceToLab,
  minorSigmaPixels,
} from "./lab-mapping.ts";
export type { LabTransform, PixelMomentSummary } from "./lab-mapping.ts";
export {
  buildFrameNullModel,
  causticDecimationFactor,
  createNoisePairStream,
  erf,
  nearestRankQuantile,
  noiseScaleIsMeasured,
  runRoiNullModel,
  smallestSigmaPx,
  truncationBoundPercent,
  unavailableFrameNull,
} from "./frame-null.ts";
export type {
  CausticScaleSource,
  FrameNullConvergenceQuantile,
  FrameNullExpansion,
  FrameNullModel,
  RoiNullModel,
} from "./frame-null.ts";
export { coverageSigmaOf, suggestCausticRoi } from "./caustic-roi.ts";
export type { CausticRoiComponent, CausticRoiSuggestion } from "./caustic-roi.ts";
export {
  causticFarRingGeometry,
  causticRingGeometry,
  evaluateCausticSweep,
  ringSignalCounts,
  sweepSizeLabel,
} from "./caustic-sweep.ts";
export type { CausticSweepInput } from "./caustic-sweep.ts";
export { buildCausticFrameObservation, causticObservationFingerprint } from "./caustic.ts";
export type { CausticComparisonMode, CausticObservationImage, CausticObservationInput } from "./caustic.ts";
export {
  CAUSTIC_MC_MIN_VALID,
  CAUSTIC_MC_REALIZATIONS,
  CAUSTIC_MC_SEED,
  CAUSTIC_MC_SEED_STRIDE,
  CAUSTIC_MC_TARGET_DEC_SIGMA_PX,
  CAUSTIC_PSD_TOL,
  CAUSTIC_RING_NULL_QUANTILE,
  CAUSTIC_ROI_COVERAGE_SIGMA,
  CAUSTIC_ROI_K,
  CAUSTIC_ROI_MIN_COVERAGE_SIGMA,
  CAUSTIC_ROI_MIN_PIXELS,
  CAUSTIC_ROI_NULL_QUANTILE,
  CAUSTIC_ROI_NULL_SEED_OFFSET,
  CAUSTIC_ROI_PADDING_ITERATIONS,
  CAUSTIC_SWEEP_CONVERGENCE_QUANTILE,
  CAUSTIC_MC_MAX_TOTAL_PIXELS,
  CAUSTIC_SWEEP_EXPANSION_FACTORS,
  CAUSTIC_SWEEP_FAR_RING_FACTOR,
  CAUSTIC_WIDTH_SCATTER_BLOCKED_PERCENT,
  CAUSTIC_WIDTH_SCATTER_REVIEW_PERCENT,
} from "./thresholds.ts";
export { resolutionVerdict, widthScatterVerdict } from "./frame-null.ts";
export type { CausticAxisVerdict } from "./frame-null.ts";
export { OME_XML_MAX_BYTES_DEFAULT, parseOmeXmlText, readOmeXml } from "./ome.ts";
export type { OmeFrameMapping, OmeMapping, ReadOmeXmlOptions } from "./ome.ts";
export { preflightImageFile } from "./preflight.ts";
export type { ImagePreflightPage, ImagePreflightResult } from "./preflight.ts";

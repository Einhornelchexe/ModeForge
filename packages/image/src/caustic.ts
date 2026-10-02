import { dmath } from "../../core/src/index.ts";
import { fingerprintOf } from "../../core/src/canonical-json.ts";
import { warning, type SimulationWarning, type SimulationWarningCode } from "../../core/src/warnings.ts";
import type {
  CausticFrameObservation,
  CausticOverride,
  CausticRoi,
  LabAxisMapping,
  PhysicalLabCovariance,
  RadiometryDescriptor,
} from "../../caustic/src/contracts.ts";
import { analyzeImage, type ImageBackgroundInput } from "./analyze.ts";
import {
  applyBackground,
  autoBackgroundCornerRects,
  backgroundPlaneScaleCorrection,
  backgroundRectsCoverSamePixels,
  estimateBackgroundNoise,
  type BackgroundConfig,
  type BackgroundNoiseEstimate,
  type BackgroundRect,
} from "./background.ts";
import { causticFarRingGeometry, causticRingGeometry, evaluateCausticSweep } from "./caustic-sweep.ts";
import { coverageSigmaOf, suggestCausticRoi } from "./caustic-roi.ts";
import type { DecodedImage, ImageAnalyzerConfig, ImageCalibration, ImageDtype, ImagePixelArray } from "./contracts.ts";
import { dtypeSaturationLimit } from "./contracts.ts";
import { computeImageDiagnostics, type ImageDiagnostics } from "./diagnostics.ts";
import {
  buildFrameNullModel,
  noiseScaleIsMeasured,
  resolutionVerdict,
  runRoiNullModel,
  smallestSigmaPx,
  truncationBoundPercent,
  unavailableFrameNull,
  widthScatterVerdict,
  type FrameNullModel,
  type NullModelBackground,
  type RoiNullModel,
} from "./frame-null.ts";
import { labSigmaPixels, mapCovarianceToLab, minorSigmaPixels } from "./lab-mapping.ts";
import { computeRectMoments, type ImageMoments } from "./moments.ts";
import { linearizeFrame, radiometryPlaneVerdict } from "./radiometry.ts";
import { buildSweepVariants } from "./stability.ts";
import {
  CAUSTIC_PSD_TOL,
  CAUSTIC_ROI_COVERAGE_SIGMA,
  CAUSTIC_ROI_MIN_COVERAGE_SIGMA,
  CAUSTIC_SWEEP_EXPANSION_FACTORS,
  COVERAGE_LOSS_INFO_PERCENT,
  COVERAGE_MIN_FINITE_FRACTION,
  SIGMA_REFERENCE_RIM_FRACTION,
} from "./thresholds.ts";

// buildCausticFrameObservation - the PARALLEL caustic entry of packages/image
// (Pack-1-Plan v6 section 7.4).
//
// Parallel is the operative word. analyzeImage, assessAperture, roi.ts,
// stability.ts, background.ts, moments.ts and reporting.ts are untouched, and
// every stage-B pin, reference case and digest keeps its exact value. What
// this entry does differently is the whole of Pack 1's measurement contract:
//
//   * signed second moments over a component-UNION ROI instead of the largest
//     component, with no positive clipping and no fitted model anywhere in the
//     release path (a Gaussian fit never moves a caustic number);
//   * a per-frame NOISE MODEL - V_k, B_C,k, width scatter, v_s,j - from one
//     deterministic run, so the downstream caustic fit has an error bar that
//     came from this frame rather than from an assumption;
//   * laboratory X/Y covariance through the declared mapping T = PS, never a
//     rotating principal axis;
//   * three separate status axes (radiometry, resolution/coverage, sweep) that
//     each name their reason, and a plane verdict that is the minimum of them.
//
// Stage B is available as a COMPARISON only: with comparison "stage-b" the
// observation carries analyzeImage's released widths next to its own, and
// nothing in the caustic path reads them.

export type CausticComparisonMode = "stage-b" | "none";

export type CausticObservationImage = {
  pixels: ImagePixelArray | number[];
  width: number;
  height: number;
  dtype: ImageDtype;
  channel?: DecodedImage["channel"];
  falseColorRisk?: boolean;
  sourceFormat?: DecodedImage["sourceFormat"];
  pageIndex?: number;
};

export type CausticObservationInput = {
  decoded: DecodedImage | CausticObservationImage;
  frameId: string;
  zMm: number;
  sourceFileId?: string;
  pageIndex?: number;
  calibration: ImageCalibration;
  mapping: LabAxisMapping;
  radiometry: RadiometryDescriptor;
  background?: ImageBackgroundInput;
  backgroundSigmaRects?: BackgroundRect[];
  roi?: BackgroundRect | "auto";
  comparison?: CausticComparisonMode;
  override?: CausticOverride;
  config?: ImageAnalyzerConfig;
  // Set when the resolved descriptor contradicts a container signal
  // (section 2.1 precedence). Callers that resolve the descriptor through
  // resolveRadiometryDescriptor pass its `conflict` flag straight through.
  radiometryConflict?: boolean;
  // Test and calibration hook; production callers keep the defaults.
  nullModelOptions?: { realizations?: number; seed?: number; seedStride?: number };
};

// --- small geometry helpers ------------------------------------------------

type BeamEllipse = {
  centerXPx: number;
  centerYPx: number;
  semiMajorPx: number;
  semiMinorPx: number;
  thetaRad: number;
};

function pointInsideEllipse(x: number, y: number, ellipse: BeamEllipse): boolean {
  const cos = dmath.cos(ellipse.thetaRad);
  const sin = dmath.sin(ellipse.thetaRad);
  const dx = x - ellipse.centerXPx;
  const dy = y - ellipse.centerYPx;
  const major = dx * cos + dy * sin;
  const minor = -dx * sin + dy * cos;
  return (
    (major * major) / (ellipse.semiMajorPx * ellipse.semiMajorPx) +
      (minor * minor) / (ellipse.semiMinorPx * ellipse.semiMinorPx) <=
    1
  );
}

function segmentCrossesEllipse(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  ellipse: BeamEllipse,
): boolean {
  const cos = dmath.cos(ellipse.thetaRad);
  const sin = dmath.sin(ellipse.thetaRad);
  const dx = x0 - ellipse.centerXPx;
  const dy = y0 - ellipse.centerYPx;
  const major0 = dx * cos + dy * sin;
  const minor0 = -dx * sin + dy * cos;
  const stepX = x1 - x0;
  const stepY = y1 - y0;
  const majorStep = stepX * cos + stepY * sin;
  const minorStep = -stepX * sin + stepY * cos;
  const invMajor2 = 1 / (ellipse.semiMajorPx * ellipse.semiMajorPx);
  const invMinor2 = 1 / (ellipse.semiMinorPx * ellipse.semiMinorPx);
  const a = majorStep * majorStep * invMajor2 + minorStep * minorStep * invMinor2;
  const b = 2 * (major0 * majorStep * invMajor2 + minor0 * minorStep * invMinor2);
  const c = major0 * major0 * invMajor2 + minor0 * minor0 * invMinor2 - 1;
  if (c <= 0) return true;
  if (!(a > 0)) return false;
  const discriminant = b * b - 4 * a * c;
  if (discriminant < 0) return false;
  const root = dmath.sqrt(discriminant);
  return (-b - root) / (2 * a) <= 1 && (-b + root) / (2 * a) >= 0;
}

/**
 * Does a background reference rectangle touch the beam's 4-sigma ellipse?
 * Same question the analyzer's IMAGE_BEAM_IN_BACKGROUND_REFERENCE notice asks,
 * answered here on the CAUSTIC moments (the analyzer's version needs a
 * released stage-B width or a converged fit, neither of which exists on this
 * path). A reference that contains beam power biases every width on the frame,
 * so on the caustic path it blocks rather than informs.
 */
function rectTouchesEllipse(rect: BackgroundRect, ellipse: BeamEllipse): boolean {
  const cos = dmath.cos(ellipse.thetaRad);
  const sin = dmath.sin(ellipse.thetaRad);
  const extentX = dmath.hypot(ellipse.semiMajorPx * cos, ellipse.semiMinorPx * sin);
  const extentY = dmath.hypot(ellipse.semiMajorPx * sin, ellipse.semiMinorPx * cos);
  const x1 = rect.x0 + rect.width - 1;
  const y1 = rect.y0 + rect.height - 1;
  if (
    x1 < ellipse.centerXPx - extentX ||
    rect.x0 > ellipse.centerXPx + extentX ||
    y1 < ellipse.centerYPx - extentY ||
    rect.y0 > ellipse.centerYPx + extentY
  ) {
    return false;
  }
  if (
    ellipse.centerXPx >= rect.x0 &&
    ellipse.centerXPx <= x1 &&
    ellipse.centerYPx >= rect.y0 &&
    ellipse.centerYPx <= y1
  ) {
    return true;
  }
  const corners: Array<[number, number]> = [
    [rect.x0, rect.y0],
    [x1, rect.y0],
    [rect.x0, y1],
    [x1, y1],
  ];
  if (corners.some(([x, y]) => pointInsideEllipse(x, y, ellipse))) return true;
  return (
    segmentCrossesEllipse(rect.x0, rect.y0, x1, rect.y0, ellipse) ||
    segmentCrossesEllipse(x1, rect.y0, x1, y1, ellipse) ||
    segmentCrossesEllipse(x1, y1, rect.x0, y1, ellipse) ||
    segmentCrossesEllipse(rect.x0, y1, rect.x0, rect.y0, ellipse)
  );
}

/**
 * Rim frame of a rectangle - the documented sigma_B fallback reference, with
 * the same geometry the analyzer uses (SIGMA_REFERENCE_RIM_FRACTION).
 */
function buildRimFrame(rect: BackgroundRect): BackgroundRect[] {
  const thickness = Math.max(1, Math.round(SIGMA_REFERENCE_RIM_FRACTION * Math.min(rect.width, rect.height)));
  const rects: BackgroundRect[] = [{ x0: rect.x0, y0: rect.y0, width: rect.width, height: thickness }];
  const bottomHeight = rect.height - thickness;
  if (bottomHeight > 0) {
    rects.push({ x0: rect.x0, y0: rect.y0 + bottomHeight, width: rect.width, height: thickness });
  }
  const middleHeight = rect.height - 2 * thickness;
  if (middleHeight > 0) {
    const sideWidth = Math.min(thickness, rect.width);
    rects.push({ x0: rect.x0, y0: rect.y0 + thickness, width: sideWidth, height: middleHeight });
    rects.push({
      x0: rect.x0 + rect.width - sideWidth,
      y0: rect.y0 + thickness,
      width: sideWidth,
      height: middleHeight,
    });
  }
  return rects;
}

function resolveBackgroundConfig(
  background: ImageBackgroundInput,
  width: number,
  height: number,
): BackgroundConfig {
  if (background.method !== "auto") return background;
  return { method: "robust-plane", rects: autoBackgroundCornerRects(width, height) };
}

function zeroNoise(): BackgroundNoiseEstimate {
  return {
    sigmaCounts: 0,
    medianCounts: 0,
    meanCounts: 0,
    stdCounts: 0,
    madCounts: 0,
    iqrCounts: 0,
    scaleSource: "zero",
    floorCounts: 0,
    floorApplied: false,
    sampleCount: 0,
    scaleCorrection: 1,
  };
}

const WARNING_FOR_REASON: Record<string, { code: SimulationWarningCode; severity: "info" | "warning" | "error" }> = {
  "radiometry-unknown": { code: "CAUSTIC_RADIOMETRY_UNKNOWN", severity: "warning" },
  "flat-field-unknown": { code: "CAUSTIC_RADIOMETRY_UNKNOWN", severity: "info" },
  "radiometry-nonlinear-display": { code: "CAUSTIC_RADIOMETRY_NONLINEAR", severity: "error" },
  "radiometry-conflict": { code: "CAUSTIC_RADIOMETRY_NONLINEAR", severity: "error" },
  "radiometry-icc-not-invertible": { code: "CAUSTIC_RADIOMETRY_NONLINEAR", severity: "error" },
  "radiometry-transfer-unsupported": { code: "CAUSTIC_RADIOMETRY_NONLINEAR", severity: "error" },
  "radiometry-false-color": { code: "CAUSTIC_RADIOMETRY_NONLINEAR", severity: "error" },
  "mapping-unconfirmed": { code: "CAUSTIC_MAPPING_UNCONFIRMED", severity: "warning" },
  "resolution-below-1px": { code: "CAUSTIC_RESOLUTION_LOW", severity: "error" },
  "resolution-marginal": { code: "CAUSTIC_RESOLUTION_LOW", severity: "warning" },
  "resolution-undeterminable": { code: "CAUSTIC_RESOLUTION_LOW", severity: "error" }, // C-B-04: the blocking reason is also named as a warning
  "coverage-below-3sigma": { code: "CAUSTIC_COVERAGE_LOW", severity: "error" },
  "coverage-3sigma": { code: "CAUSTIC_COVERAGE_LOW", severity: "warning" },
  "coverage-undeterminable": { code: "CAUSTIC_COVERAGE_LOW", severity: "error" },
  "sweep-divergent": { code: "CAUSTIC_SWEEP_DIVERGENT", severity: "error" },
  "sweep-baseline-invalid": { code: "CAUSTIC_SWEEP_DIVERGENT", severity: "error" },
  "outer-signal-near": { code: "CAUSTIC_OUTER_SIGNAL", severity: "warning" },
  "outer-signal-far": { code: "CAUSTIC_OUTER_SIGNAL", severity: "warning" },
  "ring-gate-unavailable": { code: "CAUSTIC_OUTER_SIGNAL", severity: "info" },
  // Release math cut: the far-ring threshold is at least 5 % of the ROI signal.
  "far-ring-sensitivity-low": { code: "CAUSTIC_RING_SENSITIVITY_LOW", severity: "warning" },
  // Ring null that could not refit the applied background (same family as the
  // ring gate: info).
  "ring-null-reference-missing": { code: "CAUSTIC_OUTER_SIGNAL", severity: "info" },
  "ring-null-reference-singular": { code: "CAUSTIC_OUTER_SIGNAL", severity: "info" },
  "ring-null-insufficient-reference-samples": { code: "CAUSTIC_OUTER_SIGNAL", severity: "info" },
  // Frame null that could not refit the applied background (the noise model
  // is unavailable, as for the other noise-model reasons).
  "noise-model-reference-missing": { code: "CAUSTIC_NOISE_MODEL_UNAVAILABLE", severity: "warning" },
  "noise-model-reference-singular": { code: "CAUSTIC_NOISE_MODEL_UNAVAILABLE", severity: "warning" },
  "noise-model-insufficient-reference-samples": { code: "CAUSTIC_NOISE_MODEL_UNAVAILABLE", severity: "warning" },
  "noise-model-reference-overlap-decimated": { code: "CAUSTIC_NOISE_MODEL_UNAVAILABLE", severity: "warning" },
  "noise-model-unavailable": { code: "CAUSTIC_NOISE_MODEL_UNAVAILABLE", severity: "warning" },
  "noise-model-realizations-low": { code: "CAUSTIC_NOISE_MODEL_UNAVAILABLE", severity: "warning" },
  "noise-model-baseline-invalid": { code: "CAUSTIC_NOISE_MODEL_UNAVAILABLE", severity: "warning" },
  "noise-model-window-too-small": { code: "CAUSTIC_NOISE_MODEL_UNAVAILABLE", severity: "warning" },
  "noise-model-budget": { code: "CAUSTIC_NOISE_MODEL_UNAVAILABLE", severity: "warning" },
  "width-scatter-high": { code: "CAUSTIC_WIDTH_SCATTER_HIGH", severity: "warning" },
  "width-scatter-excessive": { code: "CAUSTIC_WIDTH_SCATTER_HIGH", severity: "error" },
};

/** The warning a plane reason maps to, or undefined when the reason carries none. */
export function causticWarningForReason(reason: string): { code: SimulationWarningCode; severity: "info" | "warning" | "error" } | undefined {
  return WARNING_FOR_REASON[reason];
}

const BLOCKING_REASONS = new Set([
  "radiometry-conflict",
  "radiometry-nonlinear-display",
  "radiometry-icc-not-invertible",
  "radiometry-transfer-unsupported",
  "saturated",
  "clipped",
  "edge-touch",
  "beam-in-background-reference",
  "non-finite-coverage",
  "covariance-invalid",
  "background-dominated",
  "covariance-degenerate",
  "resolution-below-1px",
  "resolution-undeterminable",
  "coverage-below-3sigma",
  "coverage-undeterminable",
  "sweep-divergent",
  "sweep-baseline-invalid",
  "width-scatter-excessive",
]);

function statusRank(status: "usable" | "review" | "blocked"): number {
  return status === "usable" ? 2 : status === "review" ? 1 : 0;
}

/** Frame-null model skipped because the plane is already blocked (I-28). */
function skippedBlockedFrameNull(
  sigmaBCounts: number,
  scaleSource: BackgroundNoiseEstimate["scaleSource"],
): FrameNullModel {
  return unavailableFrameNull(sigmaBCounts, scaleSource, ["skipped-blocked"]);
}

/**
 * Lightweight sweep verdict when the plane is blocked before the null model runs.
 * Reproduces evaluateCausticSweep classification without the variant loop.
 */
function skippedBlockedSweep(input: {
  roiSource: CausticRoi["source"];
  coverageSigmaX: number;
  coverageSigmaY: number;
  clampedX: boolean;
  clampedY: boolean;
  frameNull: FrameNullModel;
  baselineValid: boolean;
}): CausticFrameObservation["sweep"] {
  const reasons: string[] = [];
  let blocked = false;
  let review = false;

  if (!input.baselineValid) {
    reasons.push("sweep-baseline-invalid");
    blocked = true;
  }

  const coverageMin = Math.min(input.coverageSigmaX, input.coverageSigmaY);
  if (!Number.isFinite(coverageMin)) {
    reasons.push("coverage-undeterminable");
    blocked = true;
  } else if (coverageMin < CAUSTIC_ROI_MIN_COVERAGE_SIGMA) {
    reasons.push("coverage-below-3sigma");
    blocked = true;
  } else if (coverageMin < CAUSTIC_ROI_COVERAGE_SIGMA) {
    reasons.push("coverage-3sigma");
    review = true;
  }

  if (!input.frameNull.available) {
    reasons.push("noise-model-unavailable");
    review = true;
  } else {
    reasons.push("convergence-not-evaluated");
    review = true;
  }

  if (input.roiSource === "full-frame") {
    reasons.push("full-frame-roi");
    review = true;
  }
  reasons.push("no-unclamped-expansion");
  review = true;
  if (input.clampedX || input.clampedY) {
    reasons.push("roi-clamped");
    review = true;
  }
  reasons.push("ring-gate-unavailable");
  review = true;

  const status: CausticFrameObservation["sweep"]["status"] = blocked ? "blocked" : review ? "review" : "usable";
  return {
    status,
    reasons,
    hadUnclampedExpansion: false,
    convergenceX: [],
    convergenceY: [],
    ringSignalCounts: Number.NaN,
    ringNullQ99Counts: Number.NaN,
    ringFarSignalCounts: Number.NaN,
    ringFarNullQ99Counts: Number.NaN,
    ringFarClamped: false,
    outerExcess: false,
    ringSensitivityNear: Number.NaN,
    ringSensitivityFar: Number.NaN,
    nearWidthResidualZ: Number.NaN,
    nearWidthNullQ95Z: Number.NaN,
    variants: [],
  };
}

function shouldSkipNullModelAndSweep(
  reasons: readonly string[],
  radiometryStatus: "usable" | "review" | "blocked",
): boolean {
  if (radiometryStatus === "blocked") return true;
  return reasons.some((reason) => BLOCKING_REASONS.has(reason));
}

/** Skip expensive ROI auto only when suggestion cannot help (I-28 perf). */
function shouldSkipRoiAutoSuggestion(
  reasons: readonly string[],
  radiometryStatus: "usable" | "review" | "blocked",
): boolean {
  if (radiometryStatus === "blocked") return true;
  return reasons.some(
    (reason) =>
      reason === "saturated" ||
      reason === "clipped" ||
      reason === "radiometry-conflict" ||
      reason === "radiometry-nonlinear-display" ||
      reason === "radiometry-icc-not-invertible" ||
      reason === "radiometry-transfer-unsupported",
  );
}

/** Deterministic fingerprint over the observation without override/fingerprint. */
export function causticObservationFingerprint(
  observation: Omit<CausticFrameObservation, "fingerprint" | "override">,
): string {
  return fingerprintOf(observation);
}

function gcd(a: number, b: number): number {
  let left = a;
  let right = b;
  while (right !== 0) {
    const remainder = left % right;
    left = right;
    right = remainder;
  }
  return left;
}

/** Skip the full diagnostics pass when every sampled pixel is at the dtype saturation limit. */
function fullySaturatedDiagnostics(
  image: { pixels: ImagePixelArray | number[]; width: number; height: number; dtype: ImageDtype },
  config?: ImageAnalyzerConfig,
): Pick<ImageDiagnostics, "saturatedFraction" | "clippingSuspect" | "edgeTouch"> | null {
  const limit = dtypeSaturationLimit(image.dtype, config);
  if (limit === null) return null;
  const pixelCount = image.width * image.height;
  let stride = Math.max(1, Math.ceil(pixelCount / 4096));
  while (gcd(stride, image.width) !== 1) stride += 1;
  for (let index = 0; index < pixelCount; index += stride) {
    if (image.pixels[index] < limit) return null;
  }
  const corners = [0, image.width - 1, (image.height - 1) * image.width, pixelCount - 1];
  for (const index of corners) {
    if (image.pixels[index] < limit) return null;
  }
  return { saturatedFraction: 1, clippingSuspect: false, edgeTouch: false };
}

function uniformSaturatedImageDiagnostics(
  width: number,
  height: number,
  dtype: ImageDtype,
  config?: ImageAnalyzerConfig,
): ImageDiagnostics {
  const limit = dtypeSaturationLimit(dtype, config) ?? 0;
  const pixelCount = width * height;
  return {
    width,
    height,
    dtype,
    pixelCount,
    finiteCount: pixelCount,
    nonFiniteCount: 0,
    minValue: limit,
    maxValue: limit,
    dynamicRange: 0,
    medianValue: limit,
    madSigmaValue: 0,
    histogram: { binCount: 0, binWidthCounts: 0, minValue: limit, maxValue: limit, counts: [] },
    saturationLimitCounts: limit,
    saturatedCount: pixelCount,
    saturatedFraction: 1,
    zeroCount: 0,
    negativeCount: 0,
    hotPixelCandidateCount: 0,
    rimMeanValue: limit,
    rimMaxValue: limit,
    edgeTouch: false,
    localMaximaCount: 0,
    maxValueCount: pixelCount,
    clippingSuspect: false,
  };
}

export function buildCausticFrameObservation(input: CausticObservationInput): CausticFrameObservation {
  const image = input.decoded;
  const width = image.width;
  const height = image.height;
  const dtype = image.dtype;
  if (!Number.isInteger(width) || width <= 0 || !Number.isInteger(height) || height <= 0) {
    throw new RangeError("frame width and height must be positive integers");
  }
  if (image.pixels.length !== width * height) {
    throw new RangeError(`pixels.length ${image.pixels.length} does not match width*height ${width * height}`);
  }
  if (typeof input.frameId !== "string" || input.frameId.length === 0) {
    throw new RangeError("frameId must be a non-empty string");
  }
  if (!Number.isFinite(input.zMm)) throw new RangeError("zMm must be a finite number");

  const mapping = input.mapping;
  const calibration = input.calibration;
  const planeReasons: string[] = [];
  const warnings: SimulationWarning[] = [];

  // --- 1. radiometry ------------------------------------------------------
  const falseColorRisk = "falseColorRisk" in image ? image.falseColorRisk === true : false;
  const linearization = linearizeFrame(
    { pixels: image.pixels, width, height, dtype },
    input.radiometry,
  );
  const radiometry: RadiometryDescriptor = { ...input.radiometry, status: linearization.status };
  const radiometryVerdict = radiometryPlaneVerdict({
    radiometry,
    conflict: input.radiometryConflict === true,
    linearizationBlocked: linearization.blocked,
    linearizationReason: linearization.reason,
    falseColorRisk,
  });
  planeReasons.push(...radiometryVerdict.reasons);

  // A linearized frame is no longer integer data; the background and noise
  // stages must see it as float, or an integer quantization floor would be
  // applied to a continuous field.
  const workingDtype: ImageDtype = linearization.applied === null ? dtype : "float32";
  // The Float64 view is passed through the same widening cast the analyzer
  // already uses for its corrected field (analyze.ts:1104): every consumer
  // here indexes and reads `.length` only, and copying a 2048^2 frame into a
  // plain array would cost more than the whole null model.
  const workingPixels: ImagePixelArray | number[] =
    linearization.applied === null ? image.pixels : (linearization.values as unknown as number[]);

  // --- 2. background ------------------------------------------------------
  const backgroundInput: ImageBackgroundInput = input.background ?? { method: "none" };
  const backgroundConfig = resolveBackgroundConfig(backgroundInput, width, height);
  let backgroundResult;
  let backgroundDegraded = false;
  try {
    backgroundResult = applyBackground({ pixels: workingPixels, width, height, dtype: workingDtype }, backgroundConfig);
  } catch {
    backgroundResult = applyBackground({ pixels: workingPixels, width, height, dtype: workingDtype }, { method: "none" });
    backgroundDegraded = true;
  }
  if (backgroundResult.degradedReason !== undefined) backgroundDegraded = true;
  const corrected = backgroundResult.corrected;
  const correctedView = { values: corrected, width, height };

  // Quick raw-image gates (I-28): detect blocking before sigma_B / ROI auto / null model.
  const quickSaturated = fullySaturatedDiagnostics({ pixels: image.pixels, width, height, dtype }, input.config);
  const rawDiagnosticsEarly =
    quickSaturated === null
      ? computeImageDiagnostics({ pixels: image.pixels, width, height, dtype }, input.config)
      : uniformSaturatedImageDiagnostics(width, height, dtype, input.config);
  if (rawDiagnosticsEarly.saturatedFraction > 0) planeReasons.push("saturated");
  if (rawDiagnosticsEarly.clippingSuspect) planeReasons.push("clipped");
  if (rawDiagnosticsEarly.edgeTouch) planeReasons.push("edge-touch");
  const earlySkipNullAndSweep = shouldSkipNullModelAndSweep(planeReasons, radiometryVerdict.status);
  const skipRoiAutoSuggestion = shouldSkipRoiAutoSuggestion(planeReasons, radiometryVerdict.status);

  // --- 3. sigma_B ---------------------------------------------------------
  //
  // ONE noise scale for the whole frame, measured on the corrected field. The
  // reference is the caller's rectangles when given, else the background
  // model's own rectangles, else the FULL-FRAME rim. The full frame - not the
  // ROI - because the caustic ROI is DERIVED from sigma_B: taking the ROI rim
  // would make the noise scale a function of the region it selects, and the
  // component threshold, the null model and the sweep would all inherit that
  // circularity.
  const configuredSigmaRects =
    input.backgroundSigmaRects !== undefined && input.backgroundSigmaRects.length > 0
      ? input.backgroundSigmaRects
      : (backgroundConfig.method === "rect-median" || backgroundConfig.method === "robust-plane") &&
          backgroundConfig.rects.length > 0
        ? backgroundConfig.rects
        : null;
  const noiseImage = {
    pixels: corrected as unknown as number[],
    width,
    height,
    dtype: workingDtype,
  };
  let noiseEstimate: BackgroundNoiseEstimate | null = null;
  let usedConfiguredSigmaRects = false;
  if (skipRoiAutoSuggestion && rawDiagnosticsEarly.saturatedFraction > 0) {
    noiseEstimate = zeroNoise();
  } else if (configuredSigmaRects !== null) {
    try {
      noiseEstimate = estimateBackgroundNoise(noiseImage, configuredSigmaRects);
      usedConfiguredSigmaRects = true;
    } catch {
      noiseEstimate = null;
    }
  }
  if (noiseEstimate === null) {
    try {
      noiseEstimate = estimateBackgroundNoise(noiseImage, buildRimFrame({ x0: 0, y0: 0, width, height }));
    } catch {
      noiseEstimate = zeroNoise();
    }
  }
  // M-03 (release math cut): same deflation correction as the analyzer path
  if (
    usedConfiguredSigmaRects &&
    backgroundResult.method === "robust-plane" &&
    configuredSigmaRects !== null &&
    (backgroundConfig.method === "rect-median" || backgroundConfig.method === "robust-plane") &&
    backgroundRectsCoverSamePixels(configuredSigmaRects, backgroundConfig.rects) &&
    (noiseEstimate.scaleSource === "mad" || noiseEstimate.scaleSource === "iqr")
  ) {
    const correction = backgroundPlaneScaleCorrection(noiseEstimate.sampleCount);
    if (correction > 1) {
      noiseEstimate = {
        ...noiseEstimate,
        sigmaCounts: noiseEstimate.sigmaCounts * correction,
        scaleCorrection: correction,
      };
    }
  }
  const sigmaBCounts = noiseEstimate.sigmaCounts;
  const scaleSource = noiseEstimate.scaleSource;
  const noiseMeasured = noiseScaleIsMeasured(scaleSource, sigmaBCounts);

  // --- 4. ROI -------------------------------------------------------------
  const fullFrameRect: BackgroundRect = { x0: 0, y0: 0, width, height };
  let roiRect = fullFrameRect;
  let roiSource: CausticRoi["source"] = "full-frame";
  let roiClampedX = false;
  let roiClampedY = false;
  let unionComponentCount = 0;

  if (input.roi !== undefined && input.roi !== "auto") {
    roiRect = input.roi;
    roiSource = "user";
    if (
      roiRect.x0 < 0 ||
      roiRect.y0 < 0 ||
      roiRect.width <= 0 ||
      roiRect.height <= 0 ||
      roiRect.x0 + roiRect.width > width ||
      roiRect.y0 + roiRect.height > height
    ) {
      throw new RangeError("roi is not fully inside the image");
    }
  } else if (input.roi === "auto" && !skipRoiAutoSuggestion) {
    const suggestion = suggestCausticRoi(correctedView, sigmaBCounts, scaleSource, {
      mapping,
      realizations: input.nullModelOptions?.realizations,
      seed: input.nullModelOptions?.seed,
      seedStride: input.nullModelOptions?.seedStride,
    });
    if (suggestion === null) {
      planeReasons.push("roi-auto-fallback");
    } else {
      roiRect = suggestion.roi.rect;
      roiSource = "suggested-union";
      roiClampedX = suggestion.roi.clampedX;
      roiClampedY = suggestion.roi.clampedY;
      unionComponentCount = suggestion.roi.unionComponentCount;
    }
  } else if (input.roi === "auto" && skipRoiAutoSuggestion) {
    planeReasons.push("roi-auto-fallback");
  }

  // --- 5. baseline moments and laboratory covariance ----------------------
  const baselineMoments: ImageMoments = computeRectMoments(correctedView, roiRect);
  const momentsValid =
    baselineMoments.valid &&
    baselineMoments.centroidXPx !== null &&
    baselineMoments.centroidYPx !== null &&
    baselineMoments.covXxPx2 !== null &&
    baselineMoments.covYyPx2 !== null &&
    baselineMoments.covXyPx2 !== null;
  const pixelSummary = momentsValid
    ? {
        centroidXPx: baselineMoments.centroidXPx as number,
        centroidYPx: baselineMoments.centroidYPx as number,
        covXxPx2: baselineMoments.covXxPx2 as number,
        covYyPx2: baselineMoments.covYyPx2 as number,
        covXyPx2: baselineMoments.covXyPx2 as number,
      }
    : null;
  const lab: PhysicalLabCovariance =
    pixelSummary !== null
      ? mapCovarianceToLab(pixelSummary, calibration, mapping)
      : {
          frame: "beamline-xy",
          centroidXmm: Number.NaN,
          centroidYmm: Number.NaN,
          covXxMm2: Number.NaN,
          covYyMm2: Number.NaN,
          covXyMm2: Number.NaN,
        };

  if (!momentsValid) {
    planeReasons.push(
      baselineMoments.invalidReason === "background_dominated" ? "background-dominated" : "covariance-invalid",
    );
  } else {
    // covariance-degenerate: the analyzer accepts a line-degenerate covariance
    // (lambda_min >= -tol) because a released D4 major axis still exists there.
    // The caustic needs BOTH laboratory widths, so a vanishing C_xx or C_yy is
    // blocked here even though the same frame stays `valid` for the analyzer.
    const trace = lab.covXxMm2 + lab.covYyMm2;
    const tolerance = CAUSTIC_PSD_TOL * Math.abs(trace);
    const determinant = lab.covXxMm2 * lab.covYyMm2 - lab.covXyMm2 * lab.covXyMm2;
    if (!(lab.covXxMm2 > tolerance) || !(lab.covYyMm2 > tolerance)) {
      planeReasons.push("covariance-degenerate");
    } else if (determinant < -tolerance * Math.abs(trace)) {
      planeReasons.push("covariance-degenerate");
    }
  }

  const { sigmaPxX, sigmaPxY } = labSigmaPixels(lab, calibration, mapping);
  const sigmaMinorPx = pixelSummary !== null ? minorSigmaPixels(pixelSummary) : null;

  // Image-axis sigmas for the coverage computation (the ROI is an image
  // rectangle; coverageSigmaOf maps them onto the laboratory axes).
  const sigmaImageXPx =
    pixelSummary !== null && pixelSummary.covXxPx2 > 0 ? dmath.sqrt(pixelSummary.covXxPx2) : null;
  const sigmaImageYPx =
    pixelSummary !== null && pixelSummary.covYyPx2 > 0 ? dmath.sqrt(pixelSummary.covYyPx2) : null;
  const coverage = coverageSigmaOf(roiRect, sigmaImageXPx, sigmaImageYPx, mapping);

  // --- 6. frame null model ------------------------------------------------
  const expansionRects = buildSweepVariants(roiRect, width, height)
    .filter(
      (variant) =>
        variant.kind === "size" &&
        !variant.clamped &&
        (CAUSTIC_SWEEP_EXPANSION_FACTORS as readonly number[]).includes(variant.sizeFactor),
    )
    .map((variant) => ({ label: variant.label, sizeFactor: variant.sizeFactor, rect: variant.rect }));

  // Early diagnostics and resolution (I-28): decide fail-fast before MC/sweep.
  const rawDiagnostics = rawDiagnosticsEarly;
  const backgroundReferenceRects =
    backgroundConfig.method === "rect-median" || backgroundConfig.method === "robust-plane"
      ? backgroundConfig.rects
      : null;
  // Ring-Gate D: the background the observation ACTUALLY applied, for the null
  // models to refit on their noise fields, on exactly the observation's finite
  // reference set (referencePixels: NaN reference pixels the observation fit
  // skipped are skipped by every null draw too). A degraded or thrown
  // background (backgroundResult.method === "none") and the methods without a
  // fit (manual offset, dark frame) pass nothing, which keeps those null models
  // bit-identical.
  const nullBackground: NullModelBackground | undefined =
    (backgroundResult.method === "rect-median" || backgroundResult.method === "robust-plane") &&
    backgroundReferenceRects !== null
      ? {
          applied: { method: backgroundResult.method, rects: backgroundReferenceRects },
          dtype: workingDtype,
          referencePixels: workingPixels,
        }
      : undefined;
  const beamEllipse: BeamEllipse | null =
    pixelSummary !== null &&
    baselineMoments.d4SigmaMajorPx !== null &&
    baselineMoments.d4SigmaMinorPx !== null &&
    baselineMoments.thetaRad !== null &&
    baselineMoments.d4SigmaMajorPx > 0 &&
    baselineMoments.d4SigmaMinorPx > 0
      ? {
          centerXPx: pixelSummary.centroidXPx,
          centerYPx: pixelSummary.centroidYPx,
          semiMajorPx: baselineMoments.d4SigmaMajorPx / 2,
          semiMinorPx: baselineMoments.d4SigmaMinorPx / 2,
          thetaRad: baselineMoments.thetaRad,
        }
      : null;
  const beamInBackgroundReference =
    backgroundReferenceRects !== null &&
    beamEllipse !== null &&
    backgroundReferenceRects.some((rect) => rectTouchesEllipse(rect, beamEllipse));

  let negativeCount = 0;
  let finiteCount = 0;
  let roiPixelCount = 0;
  let finiteFraction = 0;
  let negativeFraction = 0;
  if (earlySkipNullAndSweep && rawDiagnosticsEarly.saturatedFraction > 0) {
    roiPixelCount = roiRect.width * roiRect.height;
    finiteFraction = 1;
    negativeFraction = 0;
  } else {
    for (let y = roiRect.y0; y < roiRect.y0 + roiRect.height; y += 1) {
      const row = y * width;
      for (let x = roiRect.x0; x < roiRect.x0 + roiRect.width; x += 1) {
        const value = corrected[row + x];
        roiPixelCount += 1;
        if (!Number.isFinite(value)) continue;
        finiteCount += 1;
        if (value < 0) negativeCount += 1;
      }
    }
    finiteFraction = roiPixelCount > 0 ? finiteCount / roiPixelCount : 0;
    negativeFraction = finiteCount > 0 ? negativeCount / finiteCount : 0;
  }

  if (rawDiagnostics.saturatedFraction > 0 && !planeReasons.includes("saturated")) planeReasons.push("saturated");
  if (rawDiagnostics.clippingSuspect && !planeReasons.includes("clipped")) planeReasons.push("clipped");
  if (rawDiagnostics.edgeTouch && !planeReasons.includes("edge-touch")) planeReasons.push("edge-touch");
  if (beamInBackgroundReference) planeReasons.push("beam-in-background-reference");
  if (finiteFraction < COVERAGE_MIN_FINITE_FRACTION) {
    planeReasons.push("non-finite-coverage");
  } else if (100 * (1 - finiteFraction) > COVERAGE_LOSS_INFO_PERCENT) {
    planeReasons.push("non-finite-pixels");
  }

  const resolution = resolutionVerdict(sigmaPxX, sigmaPxY, sigmaMinorPx);
  if (resolution.reason !== null && (momentsValid || resolution.reason !== "resolution-undeterminable")) {
    planeReasons.push(resolution.reason);
  }

  const skipNullAndSweep = earlySkipNullAndSweep || shouldSkipNullModelAndSweep(planeReasons, radiometryVerdict.status);

  let frameNull: FrameNullModel;
  let sweep: CausticFrameObservation["sweep"];
  let ringNullUnavailableReason: string | undefined;
  if (skipNullAndSweep) {
    frameNull = skippedBlockedFrameNull(sigmaBCounts, scaleSource);
    sweep = skippedBlockedSweep({
      roiSource,
      coverageSigmaX: coverage.coverageSigmaX,
      coverageSigmaY: coverage.coverageSigmaY,
      clampedX: roiClampedX,
      clampedY: roiClampedY,
      frameNull,
      baselineValid: momentsValid,
    });
  } else if (!noiseMeasured || pixelSummary === null) {
    frameNull = unavailableFrameNull(sigmaBCounts, scaleSource, ["noise-model-unavailable"]);
    const ring = causticRingGeometry(roiRect, width, height);
    const farRing = causticFarRingGeometry(roiRect, width, height);
    const ringNull: RoiNullModel | null =
      (ring !== null || farRing !== null) && noiseMeasured
        ? runRoiNullModel({
            width,
            height,
            sigmaBCounts,
            scaleSource,
            components: false,
            background: nullBackground,
            ring,
            ringFar: farRing === null ? null : { outer: farRing.outer, inner: farRing.inner },
            realizations: input.nullModelOptions?.realizations,
            seed: input.nullModelOptions?.seed,
            seedStride: input.nullModelOptions?.seedStride,
          })
        : null;
    ringNullUnavailableReason = ringNull?.unavailableReason;
    sweep = evaluateCausticSweep({
      corrected: correctedView,
      baseRect: roiRect,
      calibration,
      mapping,
      roiSource,
      coverageSigmaX: coverage.coverageSigmaX,
      coverageSigmaY: coverage.coverageSigmaY,
      clampedX: roiClampedX,
      clampedY: roiClampedY,
      frameNull,
      ringNull,
    });
  } else {
    const ring = causticRingGeometry(roiRect, width, height);
    const farRing = causticFarRingGeometry(roiRect, width, height);
    frameNull = buildFrameNullModel({
      corrected: correctedView,
      baseRect: roiRect,
      expansions: expansionRects,
      // M-01: ring A's outer (1.2x) window, paired with the base window on the
      // same refitted draws. Outside the null's buffer it is unavailable.
      pairedWindow: ring === null ? undefined : ring.outer,
      sigmaBCounts,
      scaleSource,
      calibration,
      mapping,
      sigmaMinPx: smallestSigmaPx(baselineMoments, calibration, mapping),
      background: nullBackground,
      realizations: input.nullModelOptions?.realizations,
      seed: input.nullModelOptions?.seed,
      seedStride: input.nullModelOptions?.seedStride,
    });
    const ringNull: RoiNullModel | null =
      (ring !== null || farRing !== null) && noiseMeasured
        ? runRoiNullModel({
            width,
            height,
            sigmaBCounts,
            scaleSource,
            components: false,
            background: nullBackground,
            ring,
            ringFar: farRing === null ? null : { outer: farRing.outer, inner: farRing.inner },
            realizations: input.nullModelOptions?.realizations,
            seed: input.nullModelOptions?.seed,
            seedStride: input.nullModelOptions?.seedStride,
          })
        : null;
    ringNullUnavailableReason = ringNull?.unavailableReason;
    sweep = evaluateCausticSweep({
      corrected: correctedView,
      baseRect: roiRect,
      calibration,
      mapping,
      roiSource,
      coverageSigmaX: coverage.coverageSigmaX,
      coverageSigmaY: coverage.coverageSigmaY,
      clampedX: roiClampedX,
      clampedY: roiClampedY,
      frameNull,
      ringNull,
    });
  }
  if (!skipNullAndSweep) {
    for (const reason of frameNull.reasons) planeReasons.push(reason);
  }
  for (const reason of sweep.reasons) {
    if (reason === "noise-model-unavailable" && planeReasons.includes("noise-model-unavailable")) continue;
    planeReasons.push(reason);
  }
  // The ring null could not refit the applied background: say why, next to the
  // frame null's own reason (the far ring has no threshold without it).
  if (ringNullUnavailableReason !== undefined) planeReasons.push(`ring-null-${ringNullUnavailableReason}`);

  // --- 8. width scatter ---------------------------------------------------
  if (frameNull.available) {
    const scatter = widthScatterVerdict(frameNull.widthScatterPercentX, frameNull.widthScatterPercentY);
    if (scatter.reason !== null && scatter.reason !== "width-scatter-undeterminable") {
      planeReasons.push(scatter.reason);
    }
  }

  // --- 9. mapping ---------------------------------------------------------
  if (!mapping.confirmed) planeReasons.push("mapping-unconfirmed");

  // --- 10. plane verdict ---------------------------------------------------
  const uniqueReasons = Array.from(new Set(planeReasons));
  let planeStatus: "usable" | "review" | "blocked" = uniqueReasons.some((reason) => BLOCKING_REASONS.has(reason))
    ? "blocked"
    : uniqueReasons.length > 0
      ? "review"
      : "usable";
  // Radiometry is decided solely by radiometryPlaneVerdict (false-colour with
  // user linear/linearized is review, not blocked).
  if (statusRank(radiometryVerdict.status) < statusRank(planeStatus)) planeStatus = radiometryVerdict.status;
  // The sweep is one of the status axes; the plane can never be better.
  if (statusRank(sweep.status) < statusRank(planeStatus)) planeStatus = sweep.status;

  for (const reason of uniqueReasons) {
    const mapped = causticWarningForReason(reason);
    if (mapped === undefined) continue;
    warnings.push(
      warning(mapped.code, `Caustic plane reason on frame ${input.frameId}: ${reason}.`, mapped.severity, {
        frameId: input.frameId,
        zMm: input.zMm,
      }),
    );
  }
  if (planeStatus === "blocked") {
    warnings.push(
      warning(
        "CAUSTIC_PLANE_EXCLUDED",
        `Frame ${input.frameId} at z = ${input.zMm} mm is blocked for the caustic fit (${uniqueReasons.join(", ")}). It stays listed with its reason; it is never silently dropped.`,
        "error",
        { frameId: input.frameId, zMm: input.zMm },
      ),
    );
  }

  // --- 13. optional stage-B comparison ------------------------------------
  let comparison: CausticFrameObservation["comparison"];
  if (input.comparison === "stage-b") {
    try {
      const stageB = analyzeImage({
        pixels: workingPixels,
        width,
        height,
        dtype: workingDtype,
        calibration,
        config: input.config,
        background: backgroundInput,
        backgroundSigmaRects: input.backgroundSigmaRects,
        roi: input.roi === "auto" ? "auto" : input.roi,
      });
      const physical = stageB.moments.physical ?? null;
      comparison = {
        stageBD4SigmaMajorUm: physical === null ? null : physical.d4SigmaMajorUm,
        stageBD4SigmaMinorUm: physical === null ? null : physical.d4SigmaMinorUm,
        stageBSuppressionReason: stageB.moments.suppressionReason,
        fitGauss2dConverged: stageB.fits.gauss2d.status === "converged",
      };
    } catch (error) {
      if (error instanceof dmath.DeterministicSqrtError) {
        throw error;
      }
      comparison = {
        stageBD4SigmaMajorUm: null,
        stageBD4SigmaMinorUm: null,
        stageBSuppressionReason: "comparison-failed",
        fitGauss2dConverged: false,
      };
    }
  }

  // --- 14. assemble --------------------------------------------------------
  const wxMm = lab.covXxMm2 > 0 ? 2 * dmath.sqrt(lab.covXxMm2) : Number.NaN;
  const wyMm = lab.covYyMm2 > 0 ? 2 * dmath.sqrt(lab.covYyMm2) : Number.NaN;
  const base: Omit<CausticFrameObservation, "fingerprint" | "override"> = {
    schemaVersion: "1",
    frameId: input.frameId,
    ...(input.sourceFileId === undefined ? {} : { sourceFileId: input.sourceFileId }),
    ...(input.pageIndex === undefined ? {} : { pageIndex: input.pageIndex }),
    zMm: input.zMm,
    widthPx: width,
    heightPx: height,
    dtype,
    calibration: { pixelPitchUmX: calibration.pixelPitchUmX, pixelPitchUmY: calibration.pixelPitchUmY },
    mapping,
    radiometry,
    background: {
      method: backgroundResult.method,
      requestedMethod: backgroundInput.method,
      degraded: backgroundDegraded,
    },
    roi: {
      rect: { x0: roiRect.x0, y0: roiRect.y0, width: roiRect.width, height: roiRect.height },
      source: roiSource,
      coverageSigmaX: coverage.coverageSigmaX,
      coverageSigmaY: coverage.coverageSigmaY,
      clampedX: roiClampedX,
      clampedY: roiClampedY,
      unionComponentCount,
    },
    lab,
    widths: {
      wxMm,
      wyMm,
      sxMm2: 4 * lab.covXxMm2,
      syMm2: 4 * lab.covYyMm2,
      d4SigmaXmm: 2 * wxMm,
      d4SigmaYmm: 2 * wyMm,
    },
    signal: {
      sumCounts: baselineMoments.sumCounts,
      absSumCounts: baselineMoments.absSumCounts,
      negativeFraction,
      finiteFraction,
    },
    noise: {
      sigmaBCounts,
      scaleSource,
      available: frameNull.available,
      mcRealizations: frameNull.realizations,
      decimationFactor: frameNull.decimationFactor,
      centroidErrorCovMm2: frameNull.centroidErrorCovMm2,
      covBiasMm2: frameNull.covBiasMm2,
      widthScatterPercentX: frameNull.widthScatterPercentX,
      widthScatterPercentY: frameNull.widthScatterPercentY,
      sVarianceMm4X: frameNull.sVarianceMm4X,
      sVarianceMm4Y: frameNull.sVarianceMm4Y,
      seed: frameNull.seed,
      prng: "mulberry32-v1",
    },
    sweep,
    resolution: {
      sigmaPxX: sigmaPxX ?? Number.NaN,
      sigmaPxY: sigmaPxY ?? Number.NaN,
      sigmaMinorPx: sigmaMinorPx ?? Number.NaN,
    },
    truncation: {
      boundPercentX: truncationBoundPercent(coverage.coverageSigmaX),
      boundPercentY: truncationBoundPercent(coverage.coverageSigmaY),
    },
    diagnostics: {
      saturated: rawDiagnostics.saturatedFraction > 0,
      clipped: rawDiagnostics.clippingSuspect,
      edgeTouch: rawDiagnostics.edgeTouch,
      nonFiniteFraction: rawDiagnostics.pixelCount > 0 ? rawDiagnostics.nonFiniteCount / rawDiagnostics.pixelCount : 0,
      beamInBackgroundReference,
      hotPixelCount: rawDiagnostics.hotPixelCandidateCount,
      multiPeak: rawDiagnostics.localMaximaCount > 1,
    },
    ...(comparison === undefined ? {} : { comparison }),
    planeStatus,
    planeReasons: uniqueReasons,
    warnings,
  };

  const fingerprint = causticObservationFingerprint(base);
  // The override is attached but never applied here: lifting a blocked plane
  // to `review` is applyOverride's job in packages/caustic, and it must run
  // against a fingerprint that this object already carries. Excluding the
  // override from the fingerprint is what makes that check meaningful.
  return input.override === undefined
    ? { ...base, fingerprint }
    : { ...base, override: input.override, fingerprint };
}

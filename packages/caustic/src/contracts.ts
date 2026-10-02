import type { BeamInput, BeamlineComponent, BeamlineResult, SimulationWarning } from "../../core/src/index.ts";

export type CausticSchemaVersion = "1";

export type RadiometryStatus = "linear" | "linearized" | "unknown" | "nonlinear-display";

export type RadiometryDescriptor = {
  status: RadiometryStatus;
  channel: "gray" | "r" | "g" | "b";
  bitDepth: number;
  transferFunction?: "srgb" | "gamma";
  gamma?: number;
  iccPresent: boolean;
  cameraLutKnown: boolean;
  detectorLinearityConfirmed: boolean;
  flatFieldStatus: "applied" | "verified-negligible" | "unknown";
  exposureScale?: number;
  gainScale?: number;
  source: "container" | "user" | "default";
};

export type LabAxisMapping = {
  swapXY: boolean;
  flipX: boolean;
  flipY: boolean;
  offsetXmm: number;
  offsetYmm: number;
  confirmed: boolean;
};

export type PhysicalLabCovariance = {
  frame: "beamline-xy";
  centroidXmm: number;
  centroidYmm: number;
  covXxMm2: number;
  covYyMm2: number;
  covXyMm2: number;
};

export type CausticRoi = {
  rect: { x0: number; y0: number; width: number; height: number };
  source: "suggested-union" | "user" | "full-frame";
  coverageSigmaX: number;
  coverageSigmaY: number;
  clampedX: boolean;
  clampedY: boolean;
  unionComponentCount: number;
};

export type FrameNoiseModel = {
  sigmaBCounts: number;
  scaleSource: "mad" | "iqr" | "floor" | "zero";
  available: boolean;
  // I-08: `number`, not the literal 64. The frame null keeps a total-pixel
  // budget (CAUSTIC_MC_MAX_TOTAL_PIXELS): an oversized window lowers the
  // realization count down to CAUSTIC_MC_MIN_VALID instead of running for
  // minutes, and below that floor the null is reported unavailable. The count
  // that actually ran therefore has to be readable.
  mcRealizations: number;
  decimationFactor: number;
  centroidErrorCovMm2: [number, number, number];
  covBiasMm2: [number, number, number];
  widthScatterPercentX: number;
  widthScatterPercentY: number;
  sVarianceMm4X: number;
  sVarianceMm4Y: number;
  seed: number;
  prng: "mulberry32-v1";
};

export type CausticSweepReport = {
  status: "usable" | "review" | "blocked";
  reasons: string[];
  hadUnclampedExpansion: boolean;
  convergenceX: { expansion: number; deltaMm2: number; nullQ95Mm2: number; passed: boolean }[];
  convergenceY: { expansion: number; deltaMm2: number; nullQ95Mm2: number; passed: boolean }[];
  // Ring A: ROI to 1.2 x ROI.
  ringSignalCounts: number;
  ringNullQ99Counts: number;
  // I-06: Ring B, 1.2 x ROI to 2.5 x ROI, clamped to the frame. Ring A alone
  // reaches 4.8 sigma around a 4 sigma ROI and is blind to the halo distances
  // the plan's own oracles name (6 to 10 sigma). `ringFarClamped` says the
  // frame could not give the far ring its full extent; a far ring that cannot
  // be formed at all reports a zero quantile and raises no reason of its own.
  //
  ringFarSignalCounts: number;
  ringFarNullQ99Counts: number;
  ringFarClamped: boolean;
  // True when EITHER ring carries a significant excess; the reasons name which
  // one (`outer-signal-near` / `outer-signal-far`).
  outerExcess: boolean;
  // Release math cut. Optional so that observations written by earlier
  // versions (and hand-built ones) stay valid; the producer always sets them.
  // A statistic that could not be formed is NaN (null in an archive), never 0.
  //
  // Ring sensitivity L = max(0, q99) / S_ROI of the ring's pure-noise null
  // (S_ROI: the positive corrected signal sum of the base window). It is the
  // threshold in units of the ROI signal, not a guaranteed detection limit for
  // a given halo: a background fit can subtract halo signal.
  ringSensitivityNear?: number;
  ringSensitivityFar?: number;
  // M-01: the near ring is decided by its influence on the measured axis
  // widths. Z is the larger null-scaled |width change base -> 1.2x window minus
  // the change a clean Gaussian-equivalent profile predicts on the same pixel
  // grid| over the two laboratory axes; the quantile is the 0.95 quantile of
  // the same Z over paired, jointly refitted noise draws.
  nearWidthResidualZ?: number;
  nearWidthNullQ95Z?: number;
  variants: {
    label: string;
    sizeFactor: number;
    shiftXPx: number;
    shiftYPx: number;
    clamped: boolean;
    covXxMm2: number | null;
    covYyMm2: number | null;
    covXyMm2: number | null;
    centroidXmm: number | null;
    centroidYmm: number | null;
    signalCounts: number | null;
    finiteCoverage: number | null;
    legacyD4SigmaMajorPx: number | null;
    legacyD4SigmaMinorPx: number | null;
  }[];
};

export type CausticFrameObservation = {
  schemaVersion: CausticSchemaVersion;
  frameId: string;
  sourceFileId?: string;
  pageIndex?: number;
  zMm: number;
  widthPx: number;
  heightPx: number;
  dtype: "uint8" | "uint16" | "uint32" | "float32";
  calibration: { pixelPitchUmX: number; pixelPitchUmY: number };
  mapping: LabAxisMapping;
  radiometry: RadiometryDescriptor;
  background: { method: string; requestedMethod?: string; degraded: boolean };
  roi: CausticRoi;
  lab: PhysicalLabCovariance;
  widths: { wxMm: number; wyMm: number; sxMm2: number; syMm2: number; d4SigmaXmm: number; d4SigmaYmm: number };
  signal: { sumCounts: number; absSumCounts: number; negativeFraction: number; finiteFraction: number };
  noise: FrameNoiseModel;
  sweep: CausticSweepReport;
  resolution: { sigmaPxX: number; sigmaPxY: number; sigmaMinorPx: number };
  truncation: { boundPercentX: number; boundPercentY: number };
  diagnostics: {
    saturated: boolean;
    clipped: boolean;
    edgeTouch: boolean;
    nonFiniteFraction: number;
    beamInBackgroundReference: boolean;
    hotPixelCount: number;
    multiPeak: boolean;
  };
  comparison?: {
    stageBD4SigmaMajorUm: number | null;
    stageBD4SigmaMinorUm: number | null;
    stageBSuppressionReason: string | null;
    fitGauss2dConverged: boolean;
  };
  planeStatus: "usable" | "review" | "blocked";
  planeReasons: string[];
  override?: CausticOverride;
  fingerprint: string;
  warnings: SimulationWarning[];
};

export type CausticOverride = {
  from: "blocked";
  to: "review";
  reason: string;
  at: string;
  fingerprint: string;
};

export type CausticGroupInput = {
  groupId: string;
  zMm: number;
  frames: CausticFrameObservation[];
  weighting: "equal" | "signal";
  commonCentroidErrorMm2?: [number, number, number];
  // C-3: E[Q_sample | alpha] = nu_w J holds under energy weights only when the
  // frame power and the frame centroid are independent. Without the explicit
  // confirmation (default false) a delivered POPULATION product can never be
  // `complete`; the delivered sample product stays admissible.
  energyCentroidIndependenceConfirmed?: boolean;
};

/**
 * A delivered second-moment product (§4.3, §4.5).
 *
 * `kind: "estimate"` carries the projected sample/population jitter. C-1: an
 * UNDETECTED jitter is not bounded by the detection limit — that limit is a
 * property of J = 0 and is undershot by roughly 68 % of the campaigns just
 * below it. `kind: "upper-bound"` therefore carries a genuine one-sided
 * 97.5 % confidence bound obtained by test inversion over isotropic J = c I,
 * and reports the detection limit separately as what it is.
 */
export type DeliveredProduct = {
  covMm2: [number, number, number];
  kind: "estimate" | "upper-bound";
  // F-1: the maximum over rank-1 directions and the isotropic candidate; an
  // isotropic-only inversion is anti-conservative for anisotropic jitter.
  upperBoundMethod?: "test-inversion-max-rank1-isotropic";
  /** The four candidate scales: principal axis, e_x, e_y, isotropic (mm^2). */
  upperBoundCandidatesMm2?: number[];
  /** Upper confidence bound on the isotropic population jitter scale (mm^2). */
  upperBoundScaleMm2?: number;
  /** Detection limit tau_det of the J = 0 null (mm^2) — a limit, not a bound. */
  detectionLimit?: number;
  confidenceLevel?: number;
};

export type JitterBlock = {
  qRawMm2: [number, number, number];
  qNoiseMm2: [number, number, number] | null;
  qSampleMm2: [number, number, number] | null;
  nuW: number;
  psd: { T: number; tau: number; passed: boolean; removedMassMm2: number } | null;
  // C-1: `detectionLimit` is the 0.975 quantile of lambda_max under J = 0, i.e.
  // the smallest jitter the gate can distinguish from noise. It is NOT an upper
  // bound on J (see DeliveredProduct).
  detection: { lambdaMax: number; detectionLimit: number; jitterDetected: boolean } | null;
  nullDraws: number;
  seed: number;
};

export type CausticPlaneGroup = {
  schemaVersion: CausticSchemaVersion;
  groupId: string;
  zMm: number;
  frameCount: number;
  includedFrameIds: string[];
  excludedFrames: { frameId: string; reason: string }[];
  weights: number[];
  intrinsic: { covMm2: [number, number, number]; centroidMm: [number, number] };
  jitter: JitterBlock;
  delivered: {
    sample: DeliveredProduct | null;
    population: DeliveredProduct | null;
  };
  s: {
    // I-21: `sSource` names the covariance that feeds s. The campaign source
    // reaches the aggregation through `aggregateCausticPlaneGroup(group,
    // { source })`; when the requested delivered product does not exist or is
    // only an upper bound, s falls back to intrinsic and the group carries the
    // reason `delivered-unavailable`.
    x: {
      valueMm2: number;
      varianceMm4: number;
      varianceSource: "repeat-bootstrap" | "frame-null";
      sSource: "intrinsic" | "delivered-sample" | "delivered-population";
    };
    y: {
      valueMm2: number;
      varianceMm4: number;
      varianceSource: "repeat-bootstrap" | "frame-null";
      sSource: "intrinsic" | "delivered-sample" | "delivered-population";
    };
  };
  // The per-frame aggregates s_ik = 4 (C_jj,k - B_jj,k) of the included frames,
  // in `includedFrameIds` order. §6.2 resamples exactly these values (K frames
  // with replacement, K uniforms per group and draw), and §7.2 carried no field
  // for them, so the ensemble could not run the bootstrap the plan mandates.
  // Absent for K = 1, where there is nothing to resample: `canonicalJson` drops
  // undefined members, so a single-frame group fingerprint is unchanged.
  frameSMm2?: { x: number[]; y: number[] };
  // F-5: the per-frame centroid error covariances V_k of the included frames,
  // in `includedFrameIds` order. The ensemble re-aggregates the jitter per draw
  // for delivered sources and needs the kernel of §4.2 for that; without the
  // field it falls back to the homogeneous solution of Q_noise. Absent for
  // K = 1, where there is no jitter block.
  frameErrorCovMm2?: [number, number, number][];
  planeStatus: "usable" | "review" | "blocked";
  planeReasons: string[];
  fingerprint: string;
  warnings: SimulationWarning[];
};

export type UncertaintyDistribution =
  | { kind: "fixed" }
  | { kind: "normal"; sigma: number }
  | { kind: "rectangular"; halfWidth: number }
  | { kind: "triangular"; halfWidth: number }
  | { kind: "lognormal"; sigmaLog: number }
  | { kind: "unknown" };

export type CampaignCalibration = {
  pitchX: UncertaintyDistribution;
  pitchY: UncertaintyDistribution;
  wavelength: UncertaintyDistribution;
  zOrigin: UncertaintyDistribution;
  zScale: UncertaintyDistribution;
  covariance?: number[][];
  prng: { name: "mulberry32-v1"; seed: number };
};

export type CausticCampaignInput = {
  schemaVersion: CausticSchemaVersion;
  wavelengthUm: number;
  zRefMm: number;
  groups: CausticGroupInput[];
  source: "intrinsic" | "delivered-sample" | "delivered-population";
  fitWeighting: "ols" | "wls";
  calibration: CampaignCalibration;
  // Options rule: a named option with the pinned default 2048, not a
  // literal. Every digest pin is taken at the default.
  ensembleDraws?: number;
};

export type CausticAxisFit = {
  axis: "x" | "y";
  a: number;
  b: number;
  c: number;
  z0Mm: number;
  w0Mm: number;
  thetaRad: number;
  zRMm: number;
  m2: number;
  m2CanonicalizedNominal: boolean;
  scaling: { zcMm: number; zsMm: number };
  kappaR: number;
  rank: number;
  lackOfFit: { G: number; tau: number; passed: boolean; nDraws: number; nGroups: number } | null;
  gates: {
    nGroups: number;
    nNear: number;
    nFar: number;
    nBefore: number;
    nAfter: number;
    rankOk: boolean;
    conditionOk: boolean;
    physicalOk: boolean;
    lofOk: boolean | null;
    planesOk: boolean;
  };
  fitStatus: "ready" | "review" | "blocked";
  reasons: string[];
};

export type CausticCampaignFit = {
  schemaVersion: CausticSchemaVersion;
  x: CausticAxisFit;
  y: CausticAxisFit;
  xyDiagnostic: { a: number; b: number; c: number } | null;
  sigmaAtRef: { x: [number, number, number]; y: [number, number, number] };
  includedGroupIds: string[];
  excludedGroups: { groupId: string; reason: string }[];
  campaignPlaneStatus: "usable" | "review" | "blocked";
  source: CausticCampaignInput["source"];
  wavelengthUm: number;
  zRefMm: number;
  /** Effective weighting used per axis (§7.2, M-04); mandatory on newly computed fits. */
  fitWeightingUsed?: { x: "ols" | "wls"; y: "ols" | "wls" };
  campaignFingerprint: string;
  fingerprint: string;
  warnings: SimulationWarning[];
};

/**
 * Tuple layout of a stored ensemble (§7.2).
 *
 * "1" is the six-column layout (w0xMm, w0yMm, z0xMm, z0yMm, m2x, m2y plus
 * flags). "2" adds the drawn calibration of every tuple — the wavelength the
 * tuple was fitted against and the drawn measurement map
 * `z -> zScale * z + zOffsetMm` (Befund H-01), so the propagation of a tuple
 * reproduces exactly the geometry the tuple was fitted with. A stored "1"
 * ensemble stays READABLE (it decodes and validates), but it carries no drawn
 * calibration and is therefore never treated as a "2" one.
 */
export type MeasuredSourceEnsembleVersion = "1" | "2";

/**
 * Column block of a stored ensemble (§7.2, f64le-base64).
 *
 * `wavelengthUm`, `zScale` and `zOffsetMm` are present from
 * `MeasuredSourceEnsembleVersion` "2" on and carry the calibration draw of the
 * tuple, one value per tuple in the same order as the six moment columns.
 */
export type MeasuredSourceEnsembleTupleColumns = {
  encoding: "f64le-base64";
  count: number;
  w0xMm: string;
  w0yMm: string;
  z0xMm: string;
  z0yMm: string;
  m2x: string;
  m2y: string;
  /** Drawn wavelength of the tuple in um; absent in a "1" ensemble. */
  wavelengthUm?: string;
  /** Drawn z scale of the tuple; absent in a "1" ensemble. */
  zScale?: string;
  /** Drawn z offset of the tuple in mm; absent in a "1" ensemble. */
  zOffsetMm?: string;
  flags: string;
};

export const MEASURED_SOURCE_ENSEMBLE_GENERATION_RECIPE_V1 =
  "positive-calibration-effective-weighting-v1" as const;

export const MEASURED_SOURCE_ENSEMBLE_GENERATION_RECIPE_V2 =
  "positive-calibration-effective-weighting-v2" as const;

export const MEASURED_GENERATION_RECIPE_V1 =
  MEASURED_SOURCE_ENSEMBLE_GENERATION_RECIPE_V1;

export const MEASURED_GENERATION_RECIPE_V2 =
  MEASURED_SOURCE_ENSEMBLE_GENERATION_RECIPE_V2;

export type MeasuredSourceEnsembleGenerationRecipe =
  | typeof MEASURED_SOURCE_ENSEMBLE_GENERATION_RECIPE_V1
  | typeof MEASURED_SOURCE_ENSEMBLE_GENERATION_RECIPE_V2;

export type MeasuredSourceEnsemble = {
  schemaVersion: MeasuredSourceEnsembleVersion;
  // Options rule: the draw count that actually ran; the default is 2048.
  nDraws: number;
  validCount: number;
  boundaryCountX: number;
  boundaryCountY: number;
  invalidCount: number;
  tuples: MeasuredSourceEnsembleTupleColumns;
  intervals: Record<
    "w0x" | "w0y" | "z0x" | "z0y" | "m2x" | "m2y",
    { q16: number; q84: number; q025: number; q975: number; oneSided: boolean; rankError: number }
  >;
  uncertaintyStatus: "complete" | "review" | "blocked";
  reasons: string[];
  sources: { quantified: string[]; unquantified: string[] };
  prng: { name: "mulberry32-v1"; seed: number };
  /**
   * Generation recipe (§7.2, M-02 / M-04); present on newly generated ensembles
   * to document positive calibration gating and effective per-axis weighting.
   */
  generationRecipe?: MeasuredSourceEnsembleGenerationRecipe;
  digest: string;
  /**
   * SHA-256 over the drawn-calibration columns (wavelengthUm, zScale,
   * zOffsetMm), in that order; absent in a "1" ensemble.
   *
   * H-01: `digest` keeps its historical meaning — the six moment columns plus
   * the flags — so its value does NOT move and every stored beam provenance
   * (`ensembleDigest`) stays coupled. The drawn calibration that those moment
   * columns were fitted with is covered by this second, equally recomputable
   * digest, so a tampered calibration column is caught in the same two places
   * (§7.3 validation, §7.4 propagation) instead of silently changing the
   * propagated geometry.
   */
  calibrationDigest?: string;
};

export type { BeamInput, BeamlineComponent, BeamlineResult };

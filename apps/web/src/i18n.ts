// Workbench UI strings, transcribed verbatim from the Claude Design source.

import type { SimulationWarningCode } from "../../../packages/api/src/index.ts";
import { setDisplayLang } from "./format.ts";

export type Lang = "en" | "de";

/**
 * 1C-G/2: every setting and every control of the caustic tab carries a hover /
 * keyboard-focus explanation. The keys live here as a tuple so a test can walk
 * them, and `Record<CausticInfoKey, string>` makes an EN or DE gap a typecheck
 * error instead of a missing tooltip at runtime.
 * The last three keys are rendered on the beamline tab, in the aperture-plane
 * card (renderAperturePlanesTable); the rest belong to renderCausticTab.
 */
export const CAUSTIC_INFO_KEYS = [
  "wavelength",
  "pitchX",
  "pitchY",
  "zRef",
  "power",
  "displayBasis",
  "mapping",
  "cameraLut",
  "linearity",
  "flatField",
  "backgroundMethod",
  "cameraPreset",
  "pickFiles",
  "observe",
  "fit",
  "abort",
  "bundleExport",
  "bundleImport",
  "campaignTable",
  "tableZGroup",
  "colPage",
  "colZ",
  "colGroup",
  "colBackground",
  "derivedZ",
  "nameZ",
  "zSequence",
  "statusPill",
  "overrideReason",
  "ensemble",
  "fitView",
  "frameViewer",
  "openAnalyzer",
  "viewerStrip",
  "viewerBackground",
  "viewerCorrected",
  "viewerBgRects",
  "viewerMetricD4x",
  "viewerMetricD4y",
  "viewerMetricCentroid",
  "viewerMetricBackground",
  "viewerMetricSigmaB",
  "viewerMetricCoverage",
  "viewerMetricSweep",
  "reviewConfirm",
  "handoff",
  "progress",
  "flowStepper",
  "reviewSummary",
  "missingStatements",
  "apertureMarginModel",
  "apertureMarginLower",
  "apertureClippingRisk",
  "trainDeclAxes",
  "trainDeclGeometry",
  "trainDeclMeasurementIndependence",
  "trainReviewConfirm",
  "trainAdoptSource",
  "trainAdoptMeasured",
  "trainDeclDeclareAgain",
  "trainRepeat",
  "trainOptic",
  "trainFocal",
  "trainAperture",
  "trainDistanceL",
  "trainEntryZ",
  "trainUncertaintyKind",
  "setupMode",
  "tableGroupInclude",
  "acceptDerivedZ",
] as const;

export type CausticInfoKey = (typeof CAUSTIC_INFO_KEYS)[number];

/** The subset rendered by renderAperturePlanesTable on the beamline tab. */
export const CAUSTIC_APERTURE_INFO_KEYS = ["apertureMarginModel", "apertureMarginLower", "apertureClippingRisk"] as const;

export type Strings = {
  tabBeamline: string;
  tabOptimizer: string;
  tabImport: string;
  tabFit: string;
  tabField: string;
  tabAnalyzer: string;
  tabCaustic: string;
  guideLink: string;
  guideTooltip: string;
  importJson: string;
  exportJson: string;
  preset: string;
  beam: string;
  gaussian: string;
  elliptical: string;
  moment: string;
  wavelength: string;
  power: string;
  waistW0: string;
  waistPos: string;
  xAxis: string;
  yAxis: string;
  momentNote: string;
  modeHelper: string;
  applyM2: string;
  modeNote: string;
  invalidOrder: string;
  bothAxesWord: string;
  pulse: string;
  ePulse: string;
  pRate: string;
  pulseEnergy: string;
  avgPower: string;
  repRate: string;
  durFwhm: string;
  shape: string;
  rect: string;
  widthBasis: string;
  b1e2: string;
  bFwhm: string;
  bFwhmGaussEquiv: string;
  basisLabelFwhmGaussEquiv: string;
  bD4: string;
  bRms: string;
  basisNote: string;
  trainCardTitle: string;
  trainSetupLabel: string;
  trainSetupDirect: string;
  trainSetupTrain: string;
  trainOpticType: string;
  trainOpticThinLens: string;
  trainOpticFile: string;
  trainFocalLength: string;
  trainClearApertureRadius: string;
  trainSourceToEntry: string;
  trainEntryZ: string;
  trainUncertainty: string;
  trainDistFixed: string;
  trainDistNormal: string;
  trainDistRectangular: string;
  trainDistTriangular: string;
  trainDistUnknown: string;
  trainColMeasured: string;
  trainColSourceRecovered: string;
  trainColSourceAdopted: string;
  trainAdoptSource: string;
  trainAdoptMeasured: string;
  trainAdopted: string;
  trainOpenBeamline: string;
  trainReviewConfirm: string;
  trainV2Label: string;
  trainWaistSpreadLabel: string;
  trainPosSpreadLabel: string;
  trainNeededEntryZLabel: string;
  trainFocalProbeLabel: string;
  trainFocalAdviceLabel: string;
  trainBeamQualityFactor: string;
  trainRecoveryUnavailable: string;
  trainProbeLabel: string;
  trainFocalAdviceLine: (input: {
    suggestedFocalMm: string;
    currentFocalMm: string;
    suggestedToleranceUm: string;
    currentToleranceUm: string;
  }) => string;
  trainLoadZmx: string;
  // [I4b] the operator path of the measurement train. Every one of these is a
  // text the interface ships, so each has an EN and a DE wording; the seven
  // recovery warning codes and the model reasons are NOT repeated here - they
  // are rendered through the package renderers so a single code owns a single
  // sentence.
  trainFormError: (key: string) => string;
  trainReason: (code: string) => string;
  trainDiagnoseInvalid: string;
  trainNoFitYet: string;
  trainCylinderRefused: string;
  trainZmxRefused: (detail: string) => string;
  trainZmxLoaded: (name: string) => string;
  trainSetupChanged: string;
  trainSourceAdoptedNote: string;
  trainMeasuredAdoptedNote: string;
  trainWavelengthChangeNotice: string;
  trainSourceRefusedNote: (reasons: string) => string;
  trainMeasuredChoiceQuestion: string;
  trainLegacyBundleNote: string;
  trainLoadSourceFromFile: string;
  /** Heading of the recovery notice list — warnings, not errors (Stage 4). */
  trainNoticesTitle: string;
  trainSeverityInfo: string;
  trainSeverityWarning: string;
  trainSeverityError: string;
  // Stage 5c (lane O): the declarations of the fresh back-calculation path and
  // the per-plane repeat report. Wording per the 5c text table of
  // Plan/MESSSTRECKE_RUECKRECHNUNG_STUFE5 v4.md; the contract refusals keep
  // their package texts (renderRecoveryReason) and are not repeated here.
  trainDeclAxesLabel: string;
  trainDeclAxesUnconfirmed: string;
  trainDeclAxesStatement: string;
  trainDeclAxesHelp: string;
  trainDeclGeometryLabel: string;
  trainDeclGeometryIndependent: string;
  trainDeclGeometryUnspecified: string;
  /** Read-only label for an archived, validated joint-normal matrix; never offered for a fresh contract. */
  trainDeclGeometryJointNormalArchived: string;
  trainDeclMeasurementIndependence: string;
  trainDeclArchivedTitle: string;
  trainDeclDeclareAgain: string;
  trainRepeatLine: (input: { zMm: string; distinct: string; required: string }) => string;
  designNote: string;
  plotTitle: string;
  simFailed: string;
  simFailedSub: string;
  beamlineTitle: string;
  compsWord: string;
  addFree: string;
  addThin: string;
  addThick: string;
  addCyl: string;
  addSlab: string;
  addAperture: string;
  source: string;
  duplicate: string;
  del: string;
  positionZ: string;
  lengthMm: string;
  focalMm: string;
  axis: string;
  thickness: string;
  refIndex: string;
  kindFree: string;
  kindThin: string;
  kindCyl: string;
  kindSlab: string;
  kindThick: string;
  kindAperture: string;
  outputWaist: string;
  zWaist: string;
  thetaHalf: string;
  pulseExit: string;
  rPulseEnergy: string;
  peakPower: string;
  peakFluence: string;
  peakIntensity: string;
  pulseNote: string;
  shapeNoteGauss: string;
  shapeNoteSech: string;
  shapeNoteRect: string;
  warnings: string;
  components: string;
  apMargin: string;
  fastNote: string;
  projectJson: string;
  export: string;
  import: string;
  copyBtn: string;
  copiedBtn: string;
  download: string;
  validateLoad: string;
  pastePlaceholder: string;
  presetFocus: string;
  presetFocusDesc: string;
  presetTele: string;
  presetTeleDesc: string;
  presetAstig: string;
  presetAstigDesc: string;
  optTitle: string;
  optIntro: string;
  lensCandidates: string;
  addLens: string;
  searchGrid: string;
  candWord: string;
  target: string;
  targetPlane: string;
  radiusAtTarget: string;
  targetWaistR: string;
  targetWaistZ: string;
  targetNote: string;
  constraints: string;
  minSep: string;
  apMarginMin: string;
  maxResults: string;
  sensitivity: string;
  sensShift: string;
  sensF: string;
  sensM2: string;
  optPulseLabel: string;
  runOpt: string;
  searching: string;
  thRank: string;
  thLayout: string;
  thRadius: string;
  thMismatch: string;
  thWaist: string;
  thSens: string;
  sendToBeamline: string;
  optEmptyText: string;
  optFootnote: string;
  targetWord: string;
  achievedWord: string;
  atZWord: string;
  sensWord: string;
  shiftWord: string;
  notRequested: string;
  zmxTitle: string;
  sampleSinglet: string;
  sampleUnknown: string;
  lambdaForN: string;
  parseRx: string;
  importBlocked: string;
  importBlockedNote: string;
  surfaceStack: string;
  addToBeamline: string;
  thSurfR: string;
  thSurfT: string;
  thSurfMat: string;
  thSurfAp: string;
  agfTitle: string;
  sampleCatalog: string;
  parseCatalog: string;
  materials: string;
  adopt: string;
  resolverActive: string;
  sessionWord: (n: number) => string;
  importNote: string;
  fitTitle: string;
  fitIntro: string;
  sampleCaustic: string;
  pointsWord: string;
  widthColBasis: string;
  wavelengthUm: string;
  runFit: string;
  fitW0: string;
  fitZ0: string;
  fitTheta: string;
  fitRms: string;
  fitMaxRes: string;
  causticTitle: string;
  measured: string;
  fitCurve: string;
  useAsBeam: string;
  fitNote: string;
  causticTabTitle: string;
  causticIntro: string;
  causticDisplayBasisNote: string;
  causticPickFiles: string;
  causticObserve: string;
  causticFit: string;
  causticAbort: string;
  causticAdoptSource: string;
  causticAdopted: string;
  causticHandoffDone: string;
  causticHandoffOpenBeamline: string;
  causticHandoffAuto: string;
  causticHandoffReview: string;
  causticHandoffBlocked: string;
  causticHandoffIdle: string;
  causticReviewConfirm: string;
  causticDiscardedNote: (n: number) => string;
  causticDiscardConfirm: (input: { label: string; from: string; to: string; count: number }) => string;
  causticDiscardedTitle: string;
  causticRunningTitle: string;
  causticRunningAbort: string;
  optInvalidNumber: (input: { label: string; raw: string }) => string;
  homeTooltip: string;
  causticGroupIdLabel: string;
  causticActionsTitle: string;
  causticHeaderBadge: string;
  modeBadgeFast: string;
  modeBadgeField: string;
  modeBadgeImage: string;
  causticOverride: string;
  causticOverrideTitle: string;
  causticOverrideHint: string;
  causticOverridePlaceholder: string;
  causticOverrideApply: string;
  causticOverrideCancel: string;
  causticBundleExport: string;
  causticBundleImport: string;
  causticBundleSaved: (stream: boolean) => string;
  causticBundleImported: string;
  /** Stage 5a (R15): a bundle's measurement train that is not restored onto the card. */
  causticBundleTrainNotRestored: string;
  causticCampaignTable: string;
  causticCampaignEmpty: string;
  causticColFile: string;
  causticColPage: string;
  causticColGroup: string;
  causticColBackground: string;
  causticGroupOrdinal: (n: number) => string;
  causticColStatus: string;
  causticColComponent: string;
  causticColPlane: string;
  causticPlanes: string;
  causticPlanesEmpty: string;
  causticSelect: string;
  causticTableZGroup: string;
  causticTableIncludeAll: string;
  causticTableIncludeNone: string;
  causticTableGroupIncludeAll: string;
  causticTableGroupIncludeNone: string;
  causticTableGroupAdoptOmeZ: string;
  causticTableUnassignedGroup: string;
  causticTableZMissing: string;
  causticTableReasonsMore: (n: number) => string;
  causticTableSingleFileHead: (fileName: string, frames: number) => string;
  causticTableMultiFileHead: (fileCount: number, frames: number) => string;
  causticTableCaption: (input: {
    pageIndex: number;
    zText: string;
    repeat?: { index: number; total: number };
    fileName?: string;
  }) => string;
  causticTablePageTooltip: (page: number, ifd: number) => string;
  causticFitView: string;
  causticFitLabelW0: string;
  causticFitLabelZ0: string;
  causticFitLabelZR: string;
  causticViewerView: string;
  causticViewerPrev: string;
  causticViewerNext: string;
  causticViewerClose: string;
  causticViewerKeysHint: string;
  causticViewerScaleHint: string;
  causticViewerColorBarBackground: (level: string) => string;
  causticViewerBgRectsOutside: string;
  causticViewerSweepStable: (expansions: string) => string;
  causticViewerLoading: string;
  causticViewerOpenAnalyzer: string;
  causticViewerDisplayNote: string;
  causticViewerRaw: string;
  causticViewerCorrected: string;
  causticViewerShowBgRects: string;
  causticViewerBackgroundMethodAuto: string;
  causticViewerBackgroundPending: string;
  causticViewerBackgroundSummary: (input: { level: string; method: string; sigma: string }) => string;
  causticViewerHgMissing: string;
  causticViewerHgTooltip: string;
  causticViewerMetricD4x: string;
  causticViewerMetricD4y: string;
  causticViewerMetricCentroid: string;
  causticViewerMetricBackground: string;
  causticViewerMetricSigmaB: string;
  causticViewerMetricCoverage: string;
  causticViewerMetricSweep: string;
  causticViewerBgDegraded: string;
  causticViewerSweepNone: string;
  causticViewerThumbPending: string;
  causticViewerSweepPass: string;
  causticViewerSweepFail: string;
  causticViewerSweepStatus: (status: string) => string;
  causticViewerPlaneStatus: (status: "usable" | "review" | "blocked") => string;
  causticViewerNotObservedNote: string;
  causticDropHint: string;
  causticFitLegend: string;
  causticEnsemble: string;
  causticBoundaryFraction: string;
  causticValidDraws: string;
  causticEnsembleLine: (input: { status: string; valid: string; total: string; boundary: string }) => string;
  causticEnsembleNoBoundary: string;
  causticEnsembleAtBoundary: (fraction: string) => string;
  causticUnquantified: string;
  causticAperturePlanes: string;
  causticApertureHint: string;
  causticPropagationStatus: string;
  causticAperturePlaneStatus: (status: string) => string;
  causticPropagationStatusWord: (status: string) => string;
  causticClippingRisk: string;
  causticMappingConfirm: string;
  causticRadiometryTitle: string;
  causticRadiometryHint: string;
  causticCameraLutKnown: string;
  causticDetectorLinearity: string;
  causticFlatField: string;
  causticFlatFieldUnknown: string;
  causticFlatFieldNegligible: string;
  causticFlatFieldApplied: string;
  causticCameraLutExplain: string;
  causticDetectorLinearityExplain: string;
  causticFlatFieldExplain: string;
  causticMappingExplain: string;
  causticBackgroundMethod: string;
  causticBgAuto: string;
  causticBgNone: string;
  causticCameraPreset: string;
  causticCameraReset: string;
  causticAdvanced: string;
  causticCameraStatementsSet: (set: number, total: number) => string;
  causticCameraStatementsMissing: (n: number) => string;
  causticStatus: (token: string) => string;
  causticFileMissing: string;
  causticFilesDetached: string;
  causticDerivedZMark: string;
  causticDerivedZHint: string;
  causticDerivedZApply: string;
  causticNameZMark: string;
  causticNameZHint: string;
  causticNameZApply: string;
  causticFilesOrderNote: string;
  causticZSeqTitle: string;
  causticZSeqStart: string;
  causticZSeqStep: string;
  causticZSeqPer: string;
  causticZSeqApply: string;
  causticZSeqHint: string;
  causticZSeqProblem: (reason: string) => string;
  causticZSeqPartial: (rows: number, per: number) => string;
  causticPitchX: string;
  causticPitchY: string;
  causticZRef: string;
  causticPower: string;
  causticBusy: string;
  causticProvenanceDetached: string;
  causticStreamingSaveHint: string;
  // 1C-G/1: the aperture-plane panel is a collapsible result card now, so it
  // needs a summary line of its own.
  causticAperturePlanesWord: string;
  causticApertureMaxRisk: string;
  causticAperturePlaneEntry: string;
  causticAperturePlaneExit: string;
  causticAperturePlaneSurface: string;
  causticShowTable: string;
  causticHideTable: string;
  // 1C-G/4: progress block (determinate for observe, indeterminate otherwise).
  causticProgressPreflight: string;
  causticProgressObserve: string;
  causticProgressFit: string;
  causticProgressPropagate: string;
  causticProgressBundle: string;
  causticProgressBundleExport: string;
  causticProgressBundleImport: string;
  causticProgressFrames: string;
  causticProgressElapsed: string;
  causticProgressRemaining: string;
  causticProgressWorking: string;
  causticProgressCancel: string;
  // Stage 5a: the named start refusal and the replacement notice of the campaign
  // jobs. Both take the job keys and trigger names of state.ts, not labels.
  causticJobLabel: (job: string) => string;
  causticJobReason: (trigger: string) => string;
  causticJobRefused: (job: string, running: string) => string;
  causticJobDiscarded: (job: string, trigger: string) => string;
  // Stage 5a (R05): what a project import did to the campaign on screen.
  causticProjectArchiveAdopted: string;
  causticProjectCampaignCleared: string;
  // [UX-A] guided-flow chrome (stepper, missing-statement hint, review summary).
  causticFlowAria: string;
  causticFlowStepFiles: string;
  causticFlowStepCalibration: string;
  causticFlowStepObserve: string;
  causticFlowStepFit: string;
  causticFlowStepHandoff: string;
  causticFlowStepFilesShort: string;
  causticFlowStepCalibrationShort: string;
  causticFlowStepObserveShort: string;
  causticFlowStepFitShort: string;
  causticFlowStepHandoffShort: string;
  causticFlowContinue: (label: string) => string;
  causticFlowJumpLut: string;
  causticFlowJumpLinearity: string;
  causticFlowJumpFlatField: string;
  causticFlowJumpMapping: string;
  causticFlowNextZ: string;
  causticFlowStatusOpen: string;
  causticFlowStatusDone: string;
  causticFlowStatusBlocked: string;
  causticFlowMissingTitle: string;
  causticFlowMissingBody: string;
  causticFlowMissingLut: string;
  causticFlowMissingLinearity: string;
  causticFlowMissingFlatField: string;
  causticFlowMissingMapping: string;
  causticFlowMissingHintDismiss: string;
  causticFlowReviewTitle: string;
  causticFlowReviewTitleCamera: string;
  causticFlowReviewTitleReview: (n: number) => string;
  causticFlowReviewTitleBlocked: (n: number) => string;
  causticFlowReviewTitleUsable: string;
  causticFlowReviewEmpty: string;
  causticFlowRadiometryGroup: string;
  causticFlowRadiometryWhyReview: string;
  causticFlowActionFlatField: string;
  causticFlowActionLinearity: string;
  causticFlowActionLut: string;
  causticFlowActionMapping: string;
  causticFlowDiscardNote: string;
  causticFlowOtherReasons: string;
  causticFlowFitSection: string;
  causticFlowPlanesWord: string;
  causticFlowUsableWord: string;
  causticFlowReviewWord: string;
  causticFlowBlockedWord: string;
  causticFlowConfirmed: string;
  causticFlowUnconfirmed: string;
  causticFlowReason: (code: string) => string;
  // 1C-G/2: hover/focus explanations for every setting and control of the tab.
  causticInfo: Readonly<Record<CausticInfoKey, string>>;
  causticReason: (code: string) => string;
  fieldTitle: string;
  fieldIntro: string;
  useProjectBeam: string;
  projectBeamWord: string;
  fieldSource: string;
  gridN: string;
  spacingDx: string;
  fieldWaist: string;
  extentWord: string;
  extentCap: string;
  hardAperture: string;
  apertureR: string;
  propagation: string;
  distance: string;
  method: string;
  angularSpectrum: string;
  runField: string;
  fieldEmptyHint: string;
  propagating: string;
  fieldJobNote: string;
  powerIn: string;
  powerOut: string;
  fieldTransmission: string;
  fieldMomentRx: string;
  fieldMomentRy: string;
  crossCheck: string;
  analyticNoteAp: string;
  analyticNoteSampling: string;
  analyticNoteOk: string;
  analyticNoteBad: string;
  inputPlane: string;
  outputPlane: string;
  dftNote: string;
  fieldVsWord: string;
  vsParaxialWord: string;
  scalarBadge: string;
  zmxPlaceholder: string;
  agfPlaceholder: string;
  modeBeamline: string;
  modeSource: string;
  probeZ: string;
  planesQuick: string;
  autoDx: string;
  probePlane: string;
  powerAtZ: string;
  beamlineIntro: string;
  beamlineNote: string;
  crossCheckAtZ: string;
  segmentWord: string;
  surfacePhase: string;
  spIdeal: string;
  spSag: string;
  sagNote: string;
  surfWord: string;
  loadFile: string;
  fieldSourceMode: string;
  modeFundamental: string;
  // Image analyzer tab (S18e-C) — product-neutral plain language only.
  imgUpload: string;
  imgDropHint: string;
  imgPickFile: string;
  imgPage: string;
  imgChannel: string;
  imgCalibration: string;
  imgCalX: string;
  imgCalY: string;
  imgBackground: string;
  imgBgNone: string;
  imgAuto: string;
  imgAutoMode: string;
  imgBgManualOffset: string;
  imgBgOffsetCounts: string;
  imgRoi: string;
  imgRoiFull: string;
  imgRoiRect: string;
  imgRoiAuto: string;
  imgRoiNote: string;
  imgRoiOutOfRange: string;
  imgRoiClamped: string;
  imgRoiFromFit: string;
  imgRun: string;
  imgBusy: string;
  imgDecoding: string;
  imgSuppressed: string;
  imgPhysical: string;
  imgPhysicalD4: string;
  imgKeyResults: string;
  imgRawRender: string;
  imgNoData: string;
  imgExportJson: string;
  imgExportCsv: string;
  imgExportPng: string;
  imgDiagnostics: string;
  imgRawStats: string;
  imgWarnings: string;
  imgBackgroundNoise: string;
  imgSigmaB: string;
  imgScaleSource: string;
  imgMedian: string;
  imgMean: string;
  imgStd: string;
  imgMad: string;
  imgIqr: string;
  imgFloorApplied: string;
  imgRoiStability: string;
  imgValidVariants: string;
  imgUndeterminable: string;
  imgHalfSpread: string;
  imgMomentsProfiles: string;
  imgStageB: string;
  imgD4Sigma: string;
  imgCentroid: string;
  imgTheta: string;
  imgEllipticity: string;
  imgEllipticityPhysical: string;
  imgFitWidth: string;
  imgStageA: string;
  imgProfilesCut: string;
  imgFitsResiduals: string;
  imgFitStatus: string;
  imgResidualRms: string;
  imgResidualMax: string;
  imgResidualSigma: string;
  imgResidualNrmse: string;
  imgResidualRmsSigma: string;
  imgResidualMode: string;
  imgResidualModeCounts: string;
  imgResidualModePercentPeak: string;
  imgResidualModeSigma: string;
  imgResidualModePercentPeakUnavailable: string;
  imgResidualModeSigmaNoSigma: string;
  imgResidualModeSigmaZero: string;
  imgResidualModeSigmaFloor: string;
  imgResidualBlockHint: string;
  imgResidualScale: string;
  imgResidualMaxAbs: string;
  imgResidualMaxDisplayBlocks: string;
  imgResidualManualScale: string;
  imgResidualAutoScale: string;
  imgResidualGaussMap: string;
  imgResidualSuperMap: string;
  imgResidualSuperUnavailable: string;
  imgResidualHistogram: string;
  imgHistogramUnderflow: string;
  imgHistogramOverflow: string;
  imgSkewness: string;
  imgExcessKurtosis: string;
  imgFiniteCount: string;
  imgFullResRoi: string;
  imgModelComparison: string;
  imgGaussianDescription: string;
  imgFlatTopDescription: string;
  imgExponentBoundaryDescription: string;
  imgExponentNoInterpretation: string;
  imgQualityBox: string;
  imgQualityStability: string;
  imgGeometryReleasable: string;
  imgMomentSuppression: string;
  imgWidthFwhm: string;
  imgWidth1e2: string;
  imgYes: string;
  imgNo: string;
  imgPass: string;
  imgFail: string;
  imgPeakToBackground: string;
  imgSize: string;
  imgDtype: string;
  imgMin: string;
  imgMax: string;
  imgDynamicRange: string;
  imgSaturated: string;
  imgClippingSuspect: string;
  imgHotPixels: string;
  imgZeros: string;
  imgNegatives: string;
  imgNonFinite: string;
  imgEdgeTouch: string;
  imgLocalMaxima: string;
  imgHistogram: string;
  imgFitParams: string;
  imgAmplitude: string;
  imgFitBackground: string;
  imgSigmaMajor: string;
  imgSigmaMinor: string;
  imgSuperGaussN: string;
  imgIterations: string;
  imgCutX: string;
  imgCutY: string;
  imgProjX: string;
  imgProjY: string;
  imgAxisMajor: string;
  imgAxisMinor: string;
  imgMajor: string;
  imgMinor: string;
  imgLongAxis: string;
  imgShortAxis: string;
  imgResidualMap: string;
  imgAperture: string;
  imgGateFit: string;
  imgGateAmplitude: string;
  imgGateResidual: string;
  imgGateClip: string;
  imgGateAlpha: string;
  imgGateMultiPeak: string;
  imgPedestal: string;
  imgAbsorbedPower: string;
  imgAlphaUsed: string;
  imgWidthScatter: string;
  imgPartialSweep: string;
  imgFullFrame: string;
  imgClamped: string;
  imgRoiSource: string;
  imgRoiSourceInput: string;
  imgRoiSourceFull: string;
  imgRoiSourceAuto: string;
  imgDisplayNote: string;
  imgSpotCloseup: string;
  imgViewFull: string;
  imgViewForcedBgDraw: string;
  imgColorMap: string;
  imgColorMapGray: string;
  imgColorMapTurbo: string;
  imgColorMapViridis: string;
  imgCountsUnit: string;
  imgLegendFit: string;
  imgLegendRoi: string;
  imgRoiFullFrameNote: string;
  imgLegendSuggestion: string;
  imgRoiOutsideCrop: string;
  imgEllipsePowerNote: string;
  imgCausticHandoffNote: (input: { zMm: number; status: string }) => string;
  imgCausticHandoffD4: (input: { d4SigmaXmm: string; d4SigmaYmm: string }) => string;
  imgCloseupRoiNote: string;
  imgCloseupFallbackNote: string;
  imgCloseupFixedNote: string;
  imgAnisoPxNote: string;
  imgSigmaBUnmeasurable: string;
  imgPhysicalFromFit: string;
  imgUngatedHint: string;
  imgUngatedInfo: string;
  imgResidualRoiLabel: (width: number, height: number) => string;
  imgResidualWindowLabel: (width: number, height: number) => string;
  imgWarningTitle: (code: string) => string;
  warningDescription: (code: string, fallback: string) => string;
  imgValid: string;
  imgPeak: string;
  imgEncircled: string;
  imgModelCompare: string;
  imgSampleCount: string;
  imgScaleMad: string;
  imgScaleIqr: string;
  imgScaleFloor: string;
  imgScaleZero: string;
  imgReasonFitNotConverged: string;
  imgReasonNonpositiveAmplitude: string;
  imgReasonResidualHigh: string;
  imgReasonApertureClipped: string;
  // S20 stage A (additive).
  imgReasonCoverageInsufficient: string;
  imgReasonAlphaInconsistent: string;
  imgReasonMultiPeak: string;
  imgStatusConverged: string;
  imgStatusMaxIterations: string;
  imgStatusTimeBudget: string;
  imgStatusSingular: string;
  imgStatusInvalidStart: string;
  imgWidthLowSignal: string;
  imgWidthNonpositivePeak: string;
  imgWidthGap: string;
  imgMomentNonfinite: string;
  imgMomentNonpositiveSum: string;
  imgMomentBackgroundDominated: string;
  imgMomentIndefinite: string;
  imgMomentZeroCovariance: string;
  imgAmbiguous: string;
  imgGauss2d: string;
  imgSuperGauss2d: string;
  // Image analyzer tab (S18e-C) — extended background controls, part A.
  imgBgDarkFrame: string;
  imgBgRectMedian: string;
  imgBgRobustPlane: string;
  imgRectAdd: string;
  imgRectRemove: string;
  imgRectCorners: string;
  imgRectEditor: string;
  imgRectHint: string;
  imgRectX0: string;
  imgRectY0: string;
  imgRectW: string;
  imgRectH: string;
  imgBgPickDark: string;
  imgBgDarkLoaded: (name: string, width: number, height: number, sourceDtype: string) => string;
  imgSuggestedRoi: string;
  imgApplySuggestion: string;
  imgSuggestionClamped: string;
  imgSuggestionNoiseDominated: string;
  imgSettingsReset: string;
  imgSettingsAdjusted: string;
  imgSettingsDarkDtypeChanged: string;
  imgBgAutoRobustPlane: string;
  imgBgAutoNone: string;
  imgAutoRoi: (x0: number, y0: number, width: number, height: number) => string;
  imgAutoRoiNoSuggestion: string;
  imgSymmetry: string;
  imgRotationAsymmetry: string;
  imgAxialAsymmetryX: string;
  imgAxialAsymmetryY: string;
  imgAlphaThreshold: string;
  imgMcRealizationCount: string;
  imgMultiPeakThreshold: string;
  // Image analyzer tab — profile plot with the fit model overlaid.
  imgProfilePlot: string;
  imgProfileMeasured: string;
  imgProfileGaussModel: string;
  imgProfileSuperModel: string;
  imgProfileFwhmMark: string;
  imgProfileE2Mark: string;
  imgProfilePositionPx: string;
  imgProfilePositionUm: string;
  imgProfileIntensity: string;
  imgProfileExportPng: string;
  imgProfileMissing: string;
  imgProfileNoModel: string;
  imgProfileResidualLane: string;
  imgProfileResidualIntensity: string;
  imgProfileProjectionNote: string;
  imgProfileAxisNote: string;
  // Image analyzer tab — honest suggestion-iteration callout.
  imgSuggestionCalloutTighter: string;
  imgSuggestionCalloutWider: string;
  imgSuggestionCalloutShifted: string;
  imgSuggestionCalloutNumbers: (
    width: number,
    height: number,
    x0: number,
    y0: number,
    analyzedWidth: number,
    analyzedHeight: number,
    areaPercent: string,
  ) => string;
  imgSuggestionCalloutWhy: string;
  imgApplySuggestionRun: string;
  // Image analyzer tab — ROI-from-fit non-shrink clamp.
  imgRoiFitNotNarrowed: string;
  // S20 stage G — canvas draw target and background-rectangle legend.
  imgDrawTargetRoi: string;
  imgDrawTargetBgRect: string;
  imgLegendBgRect: string;
  // S20 stage C (additive) — dark-frame error kinds.
  imgBgDarkDimMismatch: (darkWidth: number, darkHeight: number, imageWidth: number, imageHeight: number) => string;
  imgBgDarkDecodeFailed: string;
  imgBgDarkDtypeMismatch: (darkDtype: string, imageDtype: string) => string;
};

const WARNING_DESCRIPTION_EN: Record<SimulationWarningCode, string> = {
  PARAXIAL_ANGLE_HIGH: "The propagation angle is high enough that the paraxial approximation may be inaccurate.",
  APERTURE_MARGIN_LOW: "The beam is close to the aperture limit.",
  MATERIAL_CONSTANT_N: "This material uses a fixed refractive index, so dispersion is unavailable.",
  MATERIAL_OUTSIDE_RANGE: "The selected wavelength lies outside the material's available range.",
  MATERIAL_UNKNOWN: "A required material is unknown or the catalog supplied none; details are in the message.",
  DISPERSION_UNAVAILABLE: "Dispersion data is unavailable for this material.",
  FIELD_PROPAGATION_UNAVAILABLE: "This field propagation cannot be computed for the current configuration.",
  FIELD_SAMPLING_LOW: "A sampling or grid notice for the field calculation; details are in the message.",
  MEASUREMENT_FIT_RESIDUAL_HIGH: "The beam-fit residual exceeds the reporting threshold.",
  UNSUPPORTED_PROFILE_PROPAGATION: "The selected profile is approximated for propagation.",
  INVALID_INPUT: "The supplied input is not usable for this calculation.",
  IMAGE_APERTURE_SUPPRESSED: "Stage-B aperture moments are not released because a release gate did not pass; the message gives the reason.",
  IMAGE_AXIS_NOT_RESOLVED: "The released minor axis is below the resolvable size.",
  IMAGE_BACKGROUND_DEGENERATE: "The requested background model could not be applied; the image is analyzed without it.",
  IMAGE_EDGE_TOUCH: "The beam reaches the image border, so power outside the image cannot be excluded.",
  IMAGE_FIT_NOT_CONVERGED: "The 2D Gaussian fit did not converge to a usable geometry.",
  IMAGE_FLOAT_SPECIALS: "The image contains non-finite pixel values; where they lie in the measurement aperture, they shift the released widths.",
  IMAGE_FWHM_AMBIGUOUS: "At least one profile width is ambiguous because another lobe reaches the threshold.",
  IMAGE_HOT_PIXELS: "The image contains an elevated number of hot-pixel candidates.",
  IMAGE_MOMENTS_UNDEFINED: "The ROI moments could not be determined.",
  IMAGE_MULTI_PEAK: "More than one significant peak was detected.",
  IMAGE_NEGATIVE_POWER: "The negative power is high compared with the positive power; check the background correction.",
  IMAGE_NOISE_SCALE_SUSPECT: "The background noise estimate may not distinguish beam from noise.",
  IMAGE_ORIENTATION_UNSTABLE: "The beam orientation is unstable.",
  IMAGE_PEDESTAL_HINT: "A remaining background level may bias the reported widths.",
  IMAGE_RESIDUAL_HIGH: "The Gaussian model residual exceeds the release ceiling.",
  IMAGE_ROI_SENSITIVE: "The released quantities react noticeably to the ROI choice.",
  IMAGE_ROI_UNDETERMINABLE: "The ROI stability sweep could not determine the sensitivity spread.",
  IMAGE_SATURATION: "Pixels are at or above the saturation limit.",
  IMAGE_CLIPPING_SUSPECT: "Many pixels share the frame maximum below the sensor limit; clipping may be present.",
  IMAGE_RADIAL_NOISE_DOMINATED: "The radial distribution is dominated by background noise.",
  IMAGE_WIDTH_RESOLUTION_LIMIT: "The smaller released width is below the resolution limit and reads systematically high under pixel integration.",
  IMAGE_ABSORBED_POWER: "The background model may contain a wide, faint beam wing and bias the released width.",
  IMAGE_TIER_DISAGREEMENT: "The released aperture widths differ from the diagnostic ROI moments.",
  IMAGE_WIDTH_SCATTER: "The released widths have substantial uncertainty from this image's noise.",
  IMAGE_COVERAGE_LOSS: "Missing data in the measurement aperture slightly shifts the released widths.",
  IMAGE_ALPHA_GATE_WEAK: "The aperture-consistency check cannot distinguish reliably for this image.",
  IMAGE_TIER_CHECK_UNAVAILABLE: "The released widths were not compared with the diagnostic ROI moments.",
  IMAGE_WING_PROBE_REDUCED: "The widest wing probes do not fit in the ROI.",
  IMAGE_BACKGROUND_GRADIENT_IN_REFERENCE: "The background reference has a trend that a single-offset correction leaves in the image.",
  IMAGE_BEAM_IN_BACKGROUND_REFERENCE:
    "A background reference rectangle intersects the beam's 4-sigma ellipse; the background model may contain beam power.",
  CAUSTIC_RADIOMETRY_UNKNOWN: "Radiometric linearity is not established for this frame; uncertainty stays capped at review.",
  CAUSTIC_RADIOMETRY_NONLINEAR: "The frame uses a display transfer function that was not exactly inverted.",
  CAUSTIC_MAPPING_UNCONFIRMED: "The camera-to-lab axis mapping has not been confirmed.",
  CAUSTIC_RESOLUTION_LOW: "The beam width is close to the pixel resolution limit.",
  CAUSTIC_COVERAGE_LOW: "The ROI does not cover enough of the beam for a reliable moment estimate.",
  CAUSTIC_SWEEP_DIVERGENT: "The ROI stability sweep did not converge.",
  CAUSTIC_OUTER_SIGNAL: "Signal outside the nominal beam region may bias the moment estimate.",
  CAUSTIC_NOISE_MODEL_UNAVAILABLE: "No frame noise model is available for this plane.",
  CAUSTIC_RING_SENSITIVITY_LOW:
    "The far-ring threshold is at least 5% of the signal in the ROI. A side lobe of that size may remain undetected after background fitting.",
  CAUSTIC_WIDTH_SCATTER_HIGH: "Width estimates scatter more than expected from the noise model.",
  CAUSTIC_PLANE_EXCLUDED: "This measurement plane was excluded from the caustic fit.",
  CAUSTIC_JITTER_NOT_DETECTED: "Mechanical jitter was not detected in the group covariance.",
  CAUSTIC_PSD_BLOCKED: "The group covariance failed the positive-semidefinite gate.",
  CAUSTIC_FIT_CONDITION: "The caustic fit is ill-conditioned or rank-deficient.",
  CAUSTIC_LACK_OF_FIT: "The fit residuals exceed the lack-of-fit threshold.",
  CAUSTIC_M2_BOUNDARY: "Nominal M² or ensemble draws were adjusted at the M² = 1 boundary.",
  CAUSTIC_ENSEMBLE_REVIEW: "The measured-source ensemble does not reach complete uncertainty status.",
  CAUSTIC_APERTURE_CLIPPING_RISK: "Beamline apertures may clip the measured envelope.",
  CAUSTIC_PROVENANCE_DETACHED: "The beam provenance no longer matches the stored ensemble digest.",
  CAUSTIC_SOURCE_PRODUCT_UNAVAILABLE:
    "The fit was asked for an estimator product that not every included plane group carries.",
  CAUSTIC_DUPLICATE_GROUP_KEY:
    "Two included plane groups share one canonical key, so the campaign would fit differently per input order.",
  CAUSTIC_TRAIN_CONDITIONING:
    "The stated measurement-train uncertainty makes the recovered waist uncertain. Check the reported bounds before adopting the source.",
  CAUSTIC_TRAIN_SOURCE_REFUSED:
    "The recovered beam cannot be adopted as a source because the conditioning assessment does not release it. The measured M² value remains available.",
  CAUSTIC_TRAIN_APERTURE_RISK:
    "The measurement optic has insufficient aperture reserve. Clipping cannot be ruled out; the recovery assumes an uncut beam.",
  CAUSTIC_TRAIN_APERTURE_CLIPPED:
    "The measurement optic clips the beam. A lossless back-calculation cannot be used as a source.",
  CAUSTIC_TRAIN_CONDITIONING_PROBE:
    "The image-side position uncertainty is unknown. The displayed result uses a sensitivity probe, not a measured uncertainty.",
  CAUSTIC_SOURCE_AT_MEASUREMENT_PLANE:
    "This beam is defined at the measurement plane. It has not been back-calculated through the measurement optic.",
  CAUSTIC_TRAIN_LONGER_FOCAL_LENGTH:
    "For a new measurement with a longer focal length, the calculated image-side position bound for a 1% waist change is wider.",
};

const WARNING_DESCRIPTION_DE: Record<SimulationWarningCode, string> = {
  PARAXIAL_ANGLE_HIGH: "Der Ausbreitungswinkel ist so groß, dass die paraxiale Näherung ungenau werden kann.",
  APERTURE_MARGIN_LOW: "Der Strahl liegt nahe an der Aperturgrenze.",
  MATERIAL_CONSTANT_N: "Dieses Material verwendet einen festen Brechungsindex; Dispersion ist nicht verfügbar.",
  MATERIAL_OUTSIDE_RANGE: "Die gewählte Wellenlänge liegt außerhalb des verfügbaren Bereichs des Materials.",
  MATERIAL_UNKNOWN: "Ein benötigtes Material ist nicht bekannt oder der Katalog lieferte keines; Einzelheiten in der Meldung.",
  DISPERSION_UNAVAILABLE: "Für dieses Material sind keine Dispersionsdaten verfügbar.",
  FIELD_PROPAGATION_UNAVAILABLE: "Die Ausbreitung des Feldes kann für diese Einstellung nicht berechnet werden.",
  FIELD_SAMPLING_LOW: "Ein Abtast- oder Gitter-Hinweis zur Feldrechnung; Einzelheiten stehen in der Meldung.",
  MEASUREMENT_FIT_RESIDUAL_HIGH: "Die Abweichung des Strahl-Fits überschreitet die Meldeschwelle.",
  UNSUPPORTED_PROFILE_PROPAGATION: "Das gewählte Profil wird für die Ausbreitung angenähert.",
  INVALID_INPUT: "Die Eingabe ist für diese Berechnung nicht verwendbar.",
  IMAGE_APERTURE_SUPPRESSED: "Die Blenden-Momente der Stufe B werden nicht freigegeben, weil ein Freigabe-Gate fehlgeschlagen ist; der Grund steht in der Meldung.",
  IMAGE_AXIS_NOT_RESOLVED: "Die freigegebene Nebenachse liegt unterhalb der auflösbaren Größe.",
  IMAGE_BACKGROUND_DEGENERATE: "Das angeforderte Hintergrund-Modell konnte nicht angewendet werden; das Bild wird ohne diese Korrektur ausgewertet.",
  IMAGE_EDGE_TOUCH: "Der Strahl erreicht den Bildrand; Leistung außerhalb des Bildes kann nicht ausgeschlossen werden.",
  IMAGE_FIT_NOT_CONVERGED: "Der 2D-Gauß-Fit ist nicht zu einer verwendbaren Geometrie konvergiert.",
  IMAGE_FLOAT_SPECIALS: "Das Bild enthält nicht-endliche Pixelwerte; wo sie in der Messblende liegen, verschieben sie die freigegebenen Breiten.",
  IMAGE_FWHM_AMBIGUOUS: "Mindestens eine Profilbreite ist mehrdeutig, weil eine weitere Keule die Schwelle erreicht.",
  IMAGE_HOT_PIXELS: "Das Bild enthält auffällig viele Hot-Pixel-Kandidaten.",
  IMAGE_MOMENTS_UNDEFINED: "Die ROI-Momente konnten nicht bestimmt werden.",
  IMAGE_MULTI_PEAK: "Es wurden mehrere deutliche Peaks erkannt.",
  IMAGE_NEGATIVE_POWER: "Der negative Leistungsanteil ist im Verhältnis zur positiven Leistung hoch; Hintergrundkorrektur prüfen.",
  IMAGE_NOISE_SCALE_SUSPECT: "Die Hintergrund-Rauschschätzung kann Strahl und Rauschen möglicherweise nicht sicher trennen.",
  IMAGE_ORIENTATION_UNSTABLE: "Die Strahlorientierung ist instabil.",
  IMAGE_PEDESTAL_HINT: "Ein verbleibender Hintergrundanteil kann die ausgewiesenen Breiten beeinflussen.",
  IMAGE_RESIDUAL_HIGH: "Das Residuum des Gauß-Modells überschreitet die Freigabegrenze.",
  IMAGE_ROI_SENSITIVE: "Die freigegebenen Größen reagieren merklich auf die ROI-Wahl.",
  IMAGE_ROI_UNDETERMINABLE: "Die ROI-Stabilitätsprüfung konnte die Empfindlichkeits-Spannweite nicht bestimmen.",
  IMAGE_SATURATION: "Pixel liegen an oder über der Sättigungsgrenze.",
  IMAGE_CLIPPING_SUSPECT: "Viele Pixel haben unterhalb der Sättigungsgrenze denselben Bild-Maximalwert; Sensor-Clipping ist möglich.",
  IMAGE_RADIAL_NOISE_DOMINATED: "Die radiale Verteilung wird vom Hintergrundrauschen dominiert.",
  IMAGE_WIDTH_RESOLUTION_LIMIT: "Die kleinere freigegebene Breite liegt unterhalb der Auflösungsgrenze und wird bei Pixelintegration systematisch zu hoch gemessen.",
  IMAGE_ABSORBED_POWER: "Das Hintergrund-Modell kann einen breiten, schwachen Strahlflügel enthalten und die freigegebene Breite beeinflussen.",
  IMAGE_TIER_DISAGREEMENT: "Die freigegebenen Blendenbreiten weichen von den diagnostischen ROI-Momenten ab.",
  IMAGE_WIDTH_SCATTER: "Die freigegebenen Breiten haben durch das Bildrauschen eine merkliche Streuung.",
  IMAGE_COVERAGE_LOSS: "Fehlende Daten in der Messblende verschieben die freigegebenen Breiten leicht.",
  IMAGE_ALPHA_GATE_WEAK: "Die Konsistenzprüfung der Blende hat bei diesem Bild keine verlässliche Trennschärfe.",
  IMAGE_TIER_CHECK_UNAVAILABLE: "Die freigegebenen Breiten wurden nicht mit den diagnostischen ROI-Momenten verglichen.",
  IMAGE_WING_PROBE_REDUCED: "Die weitesten Flügelsonden passen nicht in die ROI.",
  IMAGE_BACKGROUND_GRADIENT_IN_REFERENCE: "Die Hintergrundreferenz weist einen Verlauf auf, den eine Einzelwert-Korrektur im Bild belässt.",
  IMAGE_BEAM_IN_BACKGROUND_REFERENCE:
    "Ein Hintergrund-Referenzrechteck schneidet die 4-sigma-Ellipse des Strahls; das Hintergrund-Modell kann Strahlleistung enthalten.",
  CAUSTIC_RADIOMETRY_UNKNOWN: "Die radiometrische Linearität ist für diesen Frame nicht gesichert; Unsicherheit bleibt auf „prüfen“ begrenzt.",
  CAUSTIC_RADIOMETRY_NONLINEAR: "Der Frame nutzt eine Anzeige-Transferfunktion, die nicht exakt invertiert wurde.",
  CAUSTIC_MAPPING_UNCONFIRMED: "Die Kamera-zu-Labor-Achsenabbildung wurde nicht bestätigt.",
  CAUSTIC_RESOLUTION_LOW: "Die Strahlbreite liegt nahe an der Pixel-Auflösungsgrenze.",
  CAUSTIC_COVERAGE_LOW: "Das ROI deckt den Strahl nicht ausreichend für einen belastbaren Momentenschätzer ab.",
  CAUSTIC_SWEEP_DIVERGENT: "Die ROI-Stabilitätsprüfung ist nicht konvergiert.",
  CAUSTIC_OUTER_SIGNAL: "Signal außerhalb der nominalen Strahlregion kann den Momentenschätzer verzerren.",
  CAUSTIC_NOISE_MODEL_UNAVAILABLE: "Für diese Messebene ist kein Frame-Rauschmodell verfügbar.",
  CAUSTIC_RING_SENSITIVITY_LOW:
    "Die Fernring-Schwelle beträgt mindestens 5 % des Signals in der ROI. Eine Seitenkeule dieser Größe kann nach dem Hintergrundfit unentdeckt bleiben.",
  CAUSTIC_WIDTH_SCATTER_HIGH: "Die Breitenschätzungen streuen stärker als vom Rauschmodell erwartet.",
  CAUSTIC_PLANE_EXCLUDED: "Diese Messebene wurde vom Kaustikfit ausgeschlossen.",
  CAUSTIC_JITTER_NOT_DETECTED: "Mechanischer Jitter wurde in der Gruppenkovarianz nicht erkannt.",
  CAUSTIC_PSD_BLOCKED: "Die Gruppenkovarianz hat das positiv-semidefinite Gate nicht bestanden.",
  CAUSTIC_FIT_CONDITION: "Der Kaustikfit ist schlecht konditioniert oder rangdefizient.",
  CAUSTIC_LACK_OF_FIT: "Die Fit-Residuen überschreiten die Lack-of-Fit-Schwelle.",
  CAUSTIC_M2_BOUNDARY: "Nominal-M² oder Ensemble-Ziehungen wurden an der M² = 1-Grenze angepasst.",
  CAUSTIC_ENSEMBLE_REVIEW: "Das gemessene Quellen-Ensemble erreicht keinen „vollständig“-Unsicherheitsstatus.",
  CAUSTIC_APERTURE_CLIPPING_RISK: "Blenden im Strahlengang können die gemessene Hüllkurve beschneiden.",
  CAUSTIC_PROVENANCE_DETACHED: "Die Strahl-Provenienz passt nicht mehr zum gespeicherten Ensemble-Digest.",
  CAUSTIC_SOURCE_PRODUCT_UNAVAILABLE:
    "Der Fit wurde mit einem Schätzprodukt angefordert, das nicht jede eingeschlossene Ebenengruppe führt.",
  CAUSTIC_DUPLICATE_GROUP_KEY:
    "Zwei eingeschlossene Ebenengruppen teilen einen kanonischen Schlüssel; die Kampagne würde je Eingabereihenfolge anders gefittet.",
  CAUSTIC_TRAIN_CONDITIONING:
    "Die angegebene Unsicherheit der Messstrecke macht die rückgerechnete Taille unsicher. Die ausgewiesenen Grenzen vor der Quellenübernahme prüfen.",
  CAUSTIC_TRAIN_SOURCE_REFUSED:
    "Der rückgerechnete Strahl kann nicht als Quelle übernommen werden, weil die Konditionsbeurteilung ihn nicht freigibt. Der gemessene M²-Wert bleibt verfügbar.",
  CAUSTIC_TRAIN_APERTURE_RISK:
    "Die Messoptik hat zu wenig Blendenreserve. Abschneiden ist nicht ausgeschlossen; die Rückrechnung setzt einen unbeschnittenen Strahl voraus.",
  CAUSTIC_TRAIN_APERTURE_CLIPPED:
    "Die Messoptik schneidet den Strahl ab. Eine verlustfreie Rückrechnung kann nicht als Quelle verwendet werden.",
  CAUSTIC_TRAIN_CONDITIONING_PROBE:
    "Die Unsicherheit der bildseitigen Position ist unbekannt. Das angezeigte Ergebnis verwendet eine Empfindlichkeitssonde, keine gemessene Unsicherheit.",
  CAUSTIC_SOURCE_AT_MEASUREMENT_PLANE:
    "Dieser Strahl ist an der Messebene definiert. Er wurde nicht durch die Messoptik zurückgerechnet.",
  CAUSTIC_TRAIN_LONGER_FOCAL_LENGTH:
    "Für eine neue Messung mit längerer Brennweite ist die berechnete bildseitige Positionsschranke für 1 % Taillenänderung größer.",
};

const IMAGE_WARNING_TITLE_EN: Record<string, string> = {
  IMAGE_APERTURE_SUPPRESSED: "Stage-B aperture suppressed",
  IMAGE_AXIS_NOT_RESOLVED: "Axis not resolved",
  IMAGE_BACKGROUND_DEGENERATE: "Background model degenerate",
  IMAGE_EDGE_TOUCH: "Beam touches the edge",
  IMAGE_FIT_NOT_CONVERGED: "Fit did not converge",
  IMAGE_FLOAT_SPECIALS: "Non-finite pixels",
  IMAGE_FWHM_AMBIGUOUS: "FWHM ambiguous",
  IMAGE_HOT_PIXELS: "Hot-pixel candidates",
  IMAGE_MOMENTS_UNDEFINED: "Moments undefined",
  IMAGE_MULTI_PEAK: "Multiple peaks",
  IMAGE_NEGATIVE_POWER: "Negative power",
  IMAGE_NOISE_SCALE_SUSPECT: "Noise scale suspect",
  IMAGE_ORIENTATION_UNSTABLE: "Orientation unstable",
  IMAGE_PEDESTAL_HINT: "Background pedestal",
  IMAGE_RESIDUAL_HIGH: "Residual too high",
  IMAGE_ROI_SENSITIVE: "Result depends on the ROI",
  IMAGE_ROI_UNDETERMINABLE: "ROI sensitivity undeterminable",
  IMAGE_SATURATION: "Saturation",
  IMAGE_CLIPPING_SUSPECT: "Possible sensor clipping",
  IMAGE_RADIAL_NOISE_DOMINATED: "Radial profile noise-dominated",
  IMAGE_WIDTH_RESOLUTION_LIMIT: "Width near the resolution limit",
  IMAGE_ABSORBED_POWER: "Absorbed-power wing",
  IMAGE_TIER_DISAGREEMENT: "Stage A and stage B disagree",
  IMAGE_WIDTH_SCATTER: "Released width scatter",
  // S20 stage A (additive).
  IMAGE_COVERAGE_LOSS: "Aperture partly without data",
  // S20 stage B (additive).
  IMAGE_ALPHA_GATE_WEAK: "Consistency test had no power",
  IMAGE_TIER_CHECK_UNAVAILABLE: "Cross-tier check not evaluated",
  IMAGE_WING_PROBE_REDUCED: "Wing probes reduced by the ROI",
  // S20 stage E (additive).
  IMAGE_BACKGROUND_GRADIENT_IN_REFERENCE: "Background reference is tilted",
  IMAGE_BEAM_IN_BACKGROUND_REFERENCE: "Background reference intersects beam",
};

const IMAGE_WARNING_TITLE_DE: Record<string, string> = {
  IMAGE_APERTURE_SUPPRESSED: "Blenden-Stufe B unterdrückt",
  IMAGE_AXIS_NOT_RESOLVED: "Achse nicht aufgelöst",
  IMAGE_BACKGROUND_DEGENERATE: "Hintergrundmodell entartet",
  IMAGE_EDGE_TOUCH: "Strahl berührt den Rand",
  IMAGE_FIT_NOT_CONVERGED: "Fit nicht konvergiert",
  IMAGE_FLOAT_SPECIALS: "Nicht-endliche Pixel",
  IMAGE_FWHM_AMBIGUOUS: "FWHM mehrdeutig",
  IMAGE_HOT_PIXELS: "Hot-Pixel-Kandidaten",
  IMAGE_MOMENTS_UNDEFINED: "Momente undefiniert",
  IMAGE_MULTI_PEAK: "Mehrere Peaks",
  IMAGE_NEGATIVE_POWER: "Negative Leistung",
  IMAGE_NOISE_SCALE_SUSPECT: "Rauschskala unsicher",
  IMAGE_ORIENTATION_UNSTABLE: "Orientierung instabil",
  IMAGE_PEDESTAL_HINT: "Hintergrundsockel",
  IMAGE_RESIDUAL_HIGH: "Residuum zu hoch",
  IMAGE_ROI_SENSITIVE: "Ergebnis hängt vom ROI ab",
  IMAGE_ROI_UNDETERMINABLE: "ROI-Empfindlichkeit unbestimmbar",
  IMAGE_SATURATION: "Sättigung",
  IMAGE_CLIPPING_SUSPECT: "Mögliches Sensor-Clipping",
  IMAGE_RADIAL_NOISE_DOMINATED: "Radialprofil rauschdominiert",
  IMAGE_WIDTH_RESOLUTION_LIMIT: "Breite nahe der Auflösungsgrenze",
  IMAGE_ABSORBED_POWER: "Vom Hintergrund absorbierter Flügel",
  IMAGE_TIER_DISAGREEMENT: "Stufe A und Stufe B weichen ab",
  IMAGE_WIDTH_SCATTER: "Streuung der freigegebenen Breite",
  // S20 Stufe A (additiv).
  IMAGE_COVERAGE_LOSS: "Blende teilweise ohne Daten",
  // S20 Stufe B (additiv).
  IMAGE_ALPHA_GATE_WEAK: "Konsistenztest ohne Trennschärfe",
  IMAGE_TIER_CHECK_UNAVAILABLE: "Stufenvergleich nicht ausgewertet",
  IMAGE_WING_PROBE_REDUCED: "Flügelsonden durch ROI verkürzt",
  // S20 Stufe E (additiv).
  IMAGE_BACKGROUND_GRADIENT_IN_REFERENCE: "Hintergrundreferenz ist verkippt",
  IMAGE_BEAM_IN_BACKGROUND_REFERENCE: "Hintergrundreferenz schneidet Strahl",
};

const CAUSTIC_STATUS_DE: Record<string, string> = {
  usable: "nutzbar",
  review: "prüfen",
  blocked: "gesperrt",
  ready: "bereit",
  complete: "vollständig",
  unknown: "unklar",
};

export const CAUSTIC_REASON_EN: Record<string, string> = {
  "mapping-unconfirmed": "Image axes matching the laboratory axes is not confirmed — set the statement in ‘Camera & capture’.",
  "radiometry-unknown": "Sensor linearity is not confirmed — set the statement in ‘Camera & capture’.",
  "radiometry-nonlinear-display": "The frame uses a display curve that was not inverted — pixel values are not proportional to light.",
  "radiometry-false-color": "False-color encoding is not a linear radiometric channel.",
  "radiometry-conflict": "Container and user radiometry statements conflict.",
  "radiometry-transfer-unsupported": "The declared transfer function cannot be inverted.",
  "radiometry-icc-not-invertible": "The embedded ICC profile cannot be inverted exactly.",
  "flat-field-unknown": "Pixel sensitivity across the sensor is not checked — set the statement in ‘Camera & capture’.",
  "non-finite-coverage": "Too few pixels of the frame are finite.",
  "non-finite-pixels": "The frame contains non-finite pixels.",
  "convergence-not-evaluated": "No ROI sweep step could be checked for convergence.",
  "no-unclamped-expansion": "The ROI sweep had no unclamped expansion step.",
  "ring-gate-unavailable": "The ring gate was not available for this frame.",
  "energy-weights-unconfirmed": "Power and centroid independence under energy weights is not confirmed.",
  "upper-bound-not-bracketed": "No upper limit for the jitter could be established, so no delivered covariance is issued.",
  "upper-confidence-set-empty": "Even zero jitter is rejected by the data, so no jitter bound and no delivered covariance are issued.",
  "far-ring-sensitivity-low": "The far-ring threshold is at least 5% of the signal in the ROI; a side lobe of that size may remain undetected after background fitting.",
  "ring-null-reference-missing": "The ring null model has no background reference to refit.",
  "ring-null-reference-singular": "The background reference of the ring null model cannot carry a plane fit.",
  "ring-null-insufficient-reference-samples": "The background reference of the ring null model has too few pixels.",
  "noise-model-reference-missing": "The frame noise model has no background reference to refit.",
  "noise-model-reference-singular": "The background reference of the frame noise model cannot carry a plane fit.",
  "noise-model-insufficient-reference-samples": "The background reference of the frame noise model has too few pixels.",
  "noise-model-reference-overlap-decimated": "The background reference overlaps a decimated noise window, so the frame noise model is not available.",
  "plane-status-review": "At least one measurement plane is on review, so the fit is capped at review.",
  "plane-status-blocked": "At least one measurement plane is blocked, so the fit is blocked.",
  "resolution-below-1px": "The beam is narrower than one pixel; its width cannot be measured.",
  "resolution-marginal": "The beam is only a few pixels wide; the width is close to the resolution limit.",
  "resolution-undeterminable": "The pixel resolution of the beam could not be determined.",
  "noise-model-realizations-low": "Too few noise realizations were usable to build the frame noise model.",
  "noise-model-baseline-invalid": "The baseline moments of the frame are invalid, so no frame noise model is built.",
  "noise-model-window-too-small": "The analysis window is too small for a frame noise model.",
  "noise-model-budget": "The frame noise model was skipped because it would exceed the compute budget.",
  "psd-blocked": "The group covariance is not positive semidefinite; the delivered product is blocked.",
  "jitter-not-detected": "No centroid jitter above the noise was detected in this group.",
  "delivered-weights-unavailable": "Energy weights are missing, so no delivered product is issued for this group.",
  "delivered-noise-model-unavailable": "The frame noise model is missing, so no delivered product is issued for this group.",
  "energy-weights-unavailable": "Power and centroid weights could not be formed for this group.",
  "no-eligible-plane": "No measurement plane is eligible for the fit.",
  "z-span-zero": "All eligible planes share one z position; the caustic cannot be fitted.",
  "groups-below-5": "Fewer than five plane groups are available; the fit needs at least five and is blocked.",
  "aggregate-not-finite": "A group aggregate is not finite, so the fit cannot use it.",
  "condition-blocked": "The fit is too ill-conditioned to be used; add planes spread over the caustic.",
  "condition-review": "The fit is ill-conditioned; add planes spread over the caustic.",
  "physical-nonfinite": "The fitted parameters are not finite.",
  "physical-a-nonpositive": "The fitted curvature is not positive, so no waist exists.",
  "physical-waist-nonpositive": "The fitted waist is not a positive width.",
  "m2-below-one": "The fitted M² is below the diffraction limit; the fit is blocked.",
  "m2-canonicalized": "The fitted M² fell marginally below 1 and was set to 1.",
  "lack-of-fit": "The plane widths deviate from the fitted caustic more than their noise allows.",
  "lack-of-fit-unavailable": "The lack-of-fit check could not be evaluated; no fit-point variance is determinable.",
  "design-groups": "Too few plane groups for a ready fit; add measurement planes.",
  "design-duplicate-z": "Too few distinct z positions; add planes at other z.",
  "design-near-far": "The planes lack enough near-waist or far-field positions; add both.",
  "design-one-sided": "Planes lie on only one side of the waist; add planes on both sides.",
  "resolution-low": "The beam width is close to the pixel sampling limit.",
  "coverage-low": "The ROI does not cover enough of the beam.",
  "coverage-below-3sigma": "ROI coverage is below 3σ.",
  "coverage-3sigma": "ROI coverage is only 3σ.",
  "coverage-undeterminable": "ROI coverage could not be determined.",
  "sweep-divergent": "The ROI stability sweep did not converge.",
  "sweep-baseline-invalid": "The sweep baseline moment is invalid.",
  "outer-signal-near": "Excess signal in the near ring around the ROI.",
  "outer-signal-far": "Excess signal in the far ring around the ROI.",
  "noise-model-unavailable": "No frame noise model is available.",
  "width-scatter-high": "Width estimates scatter more than the noise model predicts.",
  "width-scatter-excessive": "Width scatter blocks this plane.",
  "manual-override": "Status lifted by a documented manual override.",
  "no-eligible-frame": "No eligible frame remains in this group.",
  "intrinsic-not-psd": "The intrinsic covariance failed the positive-semidefinite gate.",
  saturated: "The frame contains saturated pixels.",
  clipped: "The frame shows clipping.",
  "edge-touch": "The beam touches the ROI edge.",
  "beam-in-background-reference": "The beam intersects the background reference.",
  "roi-auto-fallback": "Automatic ROI fell back to a conservative window.",
  "covariance-degenerate": "The laboratory covariance is degenerate.",
  "full-frame-roi": "The ROI is the full frame.",
  "roi-clamped": "The ROI was clamped to the sensor.",
  "sources-unquantified": "One or more uncertainty sources are unquantified.",
  "draws-below-half": "Fewer than half of the ensemble draws are valid.",
  "draws-below-95-percent": "Fewer than 95 percent of the ensemble draws are valid.",
  "boundary-fraction-above-half": "More than half of the draws were truncated at M² = 1.",
  "delivered-unavailable": "The requested delivered covariance was unavailable.",
  "delivered-population-frames-below-five": "Population delivered covariance needs at least five frames.",
  "coupled-source-unsupported": "The measured cross moments are incompatible with the uncoupled source model.",
  "coupling-evidence-unavailable": "The available data cannot establish compatibility with the uncoupled source model.",
  "geometry-dependence-unknown": "The dependence between the stated uncertainties is not specified. Only a diagnostic calculation is available.",
  "geometry-uncertainty-unknown": "A required measurement-train uncertainty is unknown. A sensitivity probe cannot certify a source.",
  "measurement-generation-unverified": "Regenerate the measurement ensemble with its original campaign inputs before adopting a recovered source.",
  "measurement-generation-recalculation-required":
    "The measurement ensemble was generated with an older recipe. Please regenerate it from the original observations.",
  "aperture-coupling-unresolved": "The aperture reserve does not rule out clipping of a rotated beam.",
};

const CAUSTIC_FLOW_REASON_EN: Record<string, string> = {
  "no-files": "Pick TIFF/PNG campaign files.",
  "preflight-busy": "Reading frame tables.",
  "files-detached": "Rows came from a bundle — pick the source files again.",
  "derived-z-pending": "Derived z values need confirmation.",
  "z-missing": "Every included row needs a finite z.",
  "mapping-unconfirmed": "Image axes matching the laboratory axes is not confirmed.",
  "lut-unconfirmed": "Raw data without a display curve is not confirmed.",
  "linearity-unconfirmed": "Sensor linearity is not confirmed.",
  "flat-field-unknown": "Pixel sensitivity across the sensor is not checked.",
  "no-included-rows": "No included rows to observe.",
  "not-observed": "Observe the included frames.",
  "observe-partial": "Some frames are not observed yet.",
  "observe-busy": "Observing frames.",
  "not-fitted": "Fit the campaign.",
  "no-observations": "Observe the frames first.",
  "fit-busy": "Fitting the campaign.",
  "no-groups": "Included rows need a finite z and a group.",
  "handoff-blocked": "An axis or the ensemble is blocked.",
  "handoff-needs-review": "Confirm the review override.",
  "not-adopted": "Use as measured source.",
  "statements-unconfirmed": "Camera statements are not confirmed — planes stay on review.",
};

export const CAUSTIC_REASON_DE: Record<string, string> = {
  "mapping-unconfirmed": "Übereinstimmung der Bildachsen mit den Laborachsen nicht bestätigt — Aussage in „Kamera & Aufnahme“ setzen.",
  "radiometry-unknown": "Sensor-Linearität nicht bestätigt — Aussage in „Kamera & Aufnahme“ setzen.",
  "radiometry-nonlinear-display": "Der Frame nutzt eine nicht invertierte Anzeigekurve — Pixelwerte sind nicht proportional zur Lichtmenge.",
  "radiometry-false-color": "Falschfarben sind kein linearer radiometrischer Kanal.",
  "radiometry-conflict": "Container- und Benutzerangaben zur Radiometrie widersprechen sich.",
  "radiometry-transfer-unsupported": "Die angegebene Transferfunktion kann nicht invertiert werden.",
  "radiometry-icc-not-invertible": "Das eingebettete ICC-Profil lässt sich nicht exakt invertieren.",
  "flat-field-unknown": "Pixel-Empfindlichkeit über den Sensor nicht geprüft — Aussage in „Kamera & Aufnahme“ setzen.",
  "non-finite-coverage": "Zu wenige Pixel des Frames sind endlich.",
  "non-finite-pixels": "Der Frame enthält nicht-endliche Pixel.",
  "convergence-not-evaluated": "Kein ROI-Sweep-Schritt konnte auf Konvergenz geprüft werden.",
  "no-unclamped-expansion": "Der ROI-Sweep hatte keinen ungeklemmten Erweiterungsschritt.",
  "ring-gate-unavailable": "Das Ring-Gate war für diesen Frame nicht verfügbar.",
  "energy-weights-unconfirmed": "Die Unabhängigkeit von Leistung und Schwerpunkt unter Energiegewichten ist nicht bestätigt.",
  "upper-bound-not-bracketed": "Für die Schwerpunktstreuung ließ sich keine obere Grenze nachweisen, deshalb wird keine gelieferte Kovarianz ausgegeben.",
  "upper-confidence-set-empty": "Die Daten verwerfen sogar eine Schwerpunktstreuung von null, deshalb werden weder eine Streuungsgrenze noch eine gelieferte Kovarianz ausgegeben.",
  "far-ring-sensitivity-low": "Die Fernring-Schwelle beträgt mindestens 5 % des Signals in der ROI; eine Seitenkeule dieser Größe kann nach dem Hintergrundfit unentdeckt bleiben.",
  "ring-null-reference-missing": "Das Ring-Nullmodell hat keine Hintergrundreferenz für den Neufit.",
  "ring-null-reference-singular": "Die Hintergrundreferenz des Ring-Nullmodells trägt keinen Ebenenfit.",
  "ring-null-insufficient-reference-samples": "Die Hintergrundreferenz des Ring-Nullmodells hat zu wenige Pixel.",
  "noise-model-reference-missing": "Das Frame-Rauschmodell hat keine Hintergrundreferenz für den Neufit.",
  "noise-model-reference-singular": "Die Hintergrundreferenz des Frame-Rauschmodells trägt keinen Ebenenfit.",
  "noise-model-insufficient-reference-samples": "Die Hintergrundreferenz des Frame-Rauschmodells hat zu wenige Pixel.",
  "noise-model-reference-overlap-decimated": "Die Hintergrundreferenz überlappt ein dezimiertes Rauschfenster, deshalb ist kein Frame-Rauschmodell verfügbar.",
  "plane-status-review": "Mindestens eine Messebene steht auf „prüfen“, deshalb bleibt der Fit auf „prüfen“ begrenzt.",
  "plane-status-blocked": "Mindestens eine Messebene ist gesperrt, deshalb ist der Fit gesperrt.",
  "resolution-below-1px": "Der Strahl ist schmaler als ein Pixel; seine Breite lässt sich nicht messen.",
  "resolution-marginal": "Der Strahl ist nur wenige Pixel breit; die Breite liegt nahe an der Auflösungsgrenze.",
  "resolution-undeterminable": "Die Pixelauflösung des Strahls ließ sich nicht bestimmen.",
  "noise-model-realizations-low": "Zu wenige Rauschrealisierungen waren brauchbar, um das Frame-Rauschmodell aufzubauen.",
  "noise-model-baseline-invalid": "Die Basismomente des Frames sind ungültig, deshalb entsteht kein Frame-Rauschmodell.",
  "noise-model-window-too-small": "Das Analysefenster ist für ein Frame-Rauschmodell zu klein.",
  "noise-model-budget": "Das Frame-Rauschmodell wurde übersprungen, weil es das Rechenbudget überschreiten würde.",
  "psd-blocked": "Die Gruppenkovarianz ist nicht positiv semidefinit; das gelieferte Produkt ist gesperrt.",
  "jitter-not-detected": "In dieser Gruppe wurde keine Schwerpunktstreuung über dem Rauschen erkannt.",
  "delivered-weights-unavailable": "Energiegewichte fehlen, deshalb wird für diese Gruppe kein geliefertes Produkt ausgegeben.",
  "delivered-noise-model-unavailable": "Das Frame-Rauschmodell fehlt, deshalb wird für diese Gruppe kein geliefertes Produkt ausgegeben.",
  "energy-weights-unavailable": "Leistungs- und Schwerpunktgewichte ließen sich für diese Gruppe nicht bilden.",
  "no-eligible-plane": "Keine Messebene kommt für den Fit infrage.",
  "z-span-zero": "Alle infrage kommenden Ebenen haben dieselbe z-Position; die Kaustik lässt sich nicht fitten.",
  "groups-below-5": "Weniger als fünf Ebenengruppen sind vorhanden; der Fit braucht mindestens fünf und ist gesperrt.",
  "aggregate-not-finite": "Ein Gruppenaggregat ist nicht endlich, der Fit kann es nicht verwenden.",
  "condition-blocked": "Der Fit ist zu schlecht konditioniert, um verwendet zu werden; Ebenen über die Kaustik verteilt ergänzen.",
  "condition-review": "Der Fit ist schlecht konditioniert; Ebenen über die Kaustik verteilt ergänzen.",
  "physical-nonfinite": "Die gefitteten Parameter sind nicht endlich.",
  "physical-a-nonpositive": "Die gefittete Krümmung ist nicht positiv, es gibt keine Taille.",
  "physical-waist-nonpositive": "Die gefittete Taille ist keine positive Breite.",
  "m2-below-one": "Das gefittete M² liegt unter der Beugungsgrenze; der Fit ist gesperrt.",
  "m2-canonicalized": "Das gefittete M² lag knapp unter 1 und wurde auf 1 gesetzt.",
  "lack-of-fit": "Die Ebenenbreiten weichen stärker von der gefitteten Kaustik ab, als ihr Rauschen erlaubt.",
  "lack-of-fit-unavailable": "Die Abweichungsprüfung ließ sich nicht auswerten; es ist keine Fitpunkt-Varianz bestimmbar.",
  "design-groups": "Zu wenige Ebenengruppen für einen bereiten Fit; Messebenen ergänzen.",
  "design-duplicate-z": "Zu wenige verschiedene z-Positionen; Ebenen bei anderem z ergänzen.",
  "design-near-far": "Es fehlen Ebenen nahe der Taille oder im Fernfeld; beide ergänzen.",
  "design-one-sided": "Die Ebenen liegen nur auf einer Seite der Taille; Ebenen auf beiden Seiten ergänzen.",
  "resolution-low": "Die Strahlbreite liegt nahe an der Pixel-Abtastgrenze.",
  "coverage-low": "Das ROI deckt den Strahl nicht ausreichend ab.",
  "coverage-below-3sigma": "Die ROI-Abdeckung liegt unter 3σ.",
  "coverage-3sigma": "Die ROI-Abdeckung beträgt nur 3σ.",
  "coverage-undeterminable": "Die ROI-Abdeckung konnte nicht bestimmt werden.",
  "sweep-divergent": "Die ROI-Stabilitätsprüfung ist nicht konvergiert.",
  "sweep-baseline-invalid": "Das Sweep-Basis-Moment ist ungültig.",
  "outer-signal-near": "Überschuss-Signal im nahen Ring um die ROI.",
  "outer-signal-far": "Überschuss-Signal im fernen Ring um die ROI.",
  "noise-model-unavailable": "Kein Frame-Rauschmodell verfügbar.",
  "width-scatter-high": "Die Breiten streuen stärker als das Rauschmodell erlaubt.",
  "width-scatter-excessive": "Die Breitenstreuung sperrt diese Ebene.",
  "manual-override": "Status durch dokumentierten manuellen Override angehoben.",
  "no-eligible-frame": "In dieser Gruppe bleibt kein zulässiger Frame.",
  "intrinsic-not-psd": "Die intrinsische Kovarianz hat das positiv-semidefinite Gate nicht bestanden.",
  saturated: "Der Frame enthält saturierte Pixel.",
  clipped: "Der Frame zeigt Clipping.",
  "edge-touch": "Der Strahl berührt den ROI-Rand.",
  "beam-in-background-reference": "Der Strahl schneidet die Hintergrundreferenz.",
  "roi-auto-fallback": "Das automatische ROI ist auf ein konservatives Fenster zurückgefallen.",
  "covariance-degenerate": "Die Laborkovarianz ist degeneriert.",
  "full-frame-roi": "Das ROI ist das Vollbild.",
  "roi-clamped": "Das ROI wurde auf den Sensor begrenzt.",
  "sources-unquantified": "Mindestens eine Unsicherheitsquelle ist unquantifiziert.",
  "draws-below-half": "Weniger als die Hälfte der Ensemble-Ziehungen ist gültig.",
  "draws-below-95-percent": "Weniger als 95 Prozent der Ensemble-Ziehungen sind gültig.",
  "boundary-fraction-above-half": "Mehr als die Hälfte der Ziehungen wurde an M² = 1 begrenzt.",
  "delivered-unavailable": "Die angeforderte gelieferte Kovarianz war nicht verfügbar.",
  "delivered-population-frames-below-five": "Die gelieferte Populations-Kovarianz braucht mindestens fünf Frames.",
  "coupled-source-unsupported": "Die gemessenen Kreuzmomente sind mit dem entkoppelten Quellenmodell unvereinbar.",
  "coupling-evidence-unavailable": "Mit den vorhandenen Daten lässt sich die Verträglichkeit mit dem entkoppelten Quellenmodell nicht belegen.",
  "geometry-dependence-unknown": "Die Abhängigkeit zwischen den angegebenen Unsicherheiten ist nicht festgelegt. Es ist nur eine Diagnoserechnung verfügbar.",
  "geometry-uncertainty-unknown": "Eine erforderliche Unsicherheit der Messstrecke ist unbekannt. Eine Empfindlichkeitssonde kann keine Quelle freigeben.",
  "measurement-generation-unverified": "Das Messensemble mit seinen ursprünglichen Kampagneneingaben neu erzeugen, bevor eine rückgerechnete Quelle übernommen wird.",
  "measurement-generation-recalculation-required":
    "Das Messensemble wurde mit einer älteren Erzeugungsfassung berechnet. Bitte das Ensemble aus den Originalbeobachtungen neu erzeugen.",
  "aperture-coupling-unresolved": "Die Blendenreserve schließt das Abschneiden eines gedrehten Strahls nicht aus.",
};

const CAUSTIC_FLOW_REASON_DE: Record<string, string> = {
  "no-files": "TIFF/PNG-Kampagnendateien wählen.",
  "preflight-busy": "Frame-Tabellen werden gelesen.",
  "files-detached": "Zeilen stammen aus einem Bundle — Quelldateien erneut wählen.",
  "derived-z-pending": "Abgeleitete z-Werte müssen bestätigt werden.",
  "z-missing": "Jede einbezogene Zeile braucht ein endliches z.",
  "mapping-unconfirmed": "Übereinstimmung der Bildachsen mit den Laborachsen ist nicht bestätigt.",
  "lut-unconfirmed": "Rohdaten ohne Anzeigekurve sind nicht bestätigt.",
  "linearity-unconfirmed": "Sensor-Linearität ist nicht bestätigt.",
  "flat-field-unknown": "Pixel-Empfindlichkeit über den Sensor ist nicht geprüft.",
  "no-included-rows": "Keine einbezogenen Zeilen zum Beobachten.",
  "not-observed": "Die einbezogenen Frames beobachten.",
  "observe-partial": "Einige Frames sind noch nicht beobachtet.",
  "observe-busy": "Frames werden beobachtet.",
  "not-fitted": "Die Kampagne fitten.",
  "no-observations": "Zuerst die Frames beobachten.",
  "fit-busy": "Kampagne wird gefittet.",
  "no-groups": "Einbezogene Zeilen brauchen ein endliches z und eine Gruppe.",
  "handoff-blocked": "Eine Achse oder das Ensemble ist gesperrt.",
  "handoff-needs-review": "Die Freigabe trotz „prüfen“ bestätigen.",
  "not-adopted": "Als Messquelle übernehmen.",
  "statements-unconfirmed": "Kamera-Aussagen sind nicht bestätigt — Ebenen bleiben auf „prüfen“.",
};

// [I4b] The measurement-train form adapter reports its refusals as stable
// field keys with an English developer sentence (apps/web/src/measurement-train-form.ts).
// A German operator card must not show that sentence, so the key - not the
// English text - is what the interface carries, and the two tables below own
// the shipped wording. An unknown key falls through to itself, which is loud
// rather than silently English.
// [I4b] Refusal reason codes the operator path can actually produce and that
// the package renderer does not name. `renderRecoveryReason` owns the six
// model/geometry reasons of the plan and is asked FIRST; only what it does not
// know is looked up here, so no sentence has two owners. An unknown code falls
// through to itself rather than to an English default.
const TRAIN_REASON_EN: Record<string, string> = {
  "cylindrical-optic": "Cylindrical measurement optics are refused in this version, axis-parallel ones included.",
  "wavelength-mismatch": "The measurement train states a different wavelength than the campaign.",
  "zref-mismatch": "The measurement train states a different reference plane than the campaign.",
  "source-not-upstream": "The source plane has to sit upstream of the entry datum.",
  "source-inside-optic": "The stated source plane lies inside the measurement optic.",
  "optic-afocal": "The measurement optic has no finite focal length, so no focused caustic can be back-calculated.",
  "conditioning-blocked": "The conditioning assessment does not release the back-calculated beam as a source.",
  "conditioning-edges-unidentified": "The surviving draws do not reach the stabilized outer band edges, so the band only describes the surviving draws and releases no source.",
  "conditioning-review": "The back-calculated source is conditional and needs an explicit release.",
  "model-unconfirmed": "The uncoupled source model is not established for this measurement.",
  "model-review": "The source model is only conditionally established.",
  "aperture-review": "The aperture reserve of the measurement optic is only conditionally sufficient.",
  "aperture-clipped": "The measurement optic clips the beam.",
  "aperture-risk": "The measurement optic has insufficient aperture reserve.",
  "not-declared": "The clear aperture of the measurement optic was not declared.",
  "unavailable": "The aperture check could not be carried out.",
  "insufficient-repeats": "There are too few repeated frames to check the source model.",
  "rank-deficient": "The available frames cannot separate the moments needed for the source model.",
  "coupling-variance-unavailable":
    "The repeated frames show no measurable scatter in the cross moment, so the source model has no noise scale to be checked against.",
  "unresolved-source-product": "The source product of the fit is not established.",
  "significant-cross-moments": "The measured cross moments are too large for an uncoupled source.",
  "ensemble-unverified": "The measurement archive was not regenerated from its own campaign inputs.",
  "ensemble-not-supplied": "No measurement archive was handed in, so only the nominal diagnosis exists.",
  "sampling-declaration-missing": "The sampling declaration of the measurement train is missing, so only the nominal diagnosis exists.",
  "rejection-rate-excessive": "Too many draws were rejected for a usable band.",
  "nominal-only": "Only the nominal diagnosis exists; the uncertainty was not evaluated.",
  "recovery-not-calculated": "A measurement train is noted, but its back-calculation was never computed.",
  "beam-unavailable": "The back-calculation carries no beam that could be adopted.",
  "missing-train": "The file carries no measurement train.",
  "recovery-not-stored": "This back-calculation is not archived as a released recovery record. Only a file that brings its own record can be adopted as a source.",
  "recovery-record-invalid": "The recovery record this adoption produced does not pass the software's own check. Nothing was adopted; the reported details name what failed.",
  "measurement-archive-refused": "The stored measurement archive cannot be handed over as a source. It is not replaced by another beam; the reported details name what the check refused.",
  "recovered-beam-not-bound": "The recovered beam in this file is not the one its own record describes. The file is refused whole rather than adopted in part.",
  "recovery-reason-unstated": "The stored back-calculation withholds the source but its record states no reason. Nothing is released, and no reason is invented in its place.",
  "measured-beam-unavailable": "This file carries no measurement archive a source could be built from. Nothing is invented in its place.",
  "unknown-optic-kind": "The measurement card offers a thin lens or a file optic; no other kind can be stated here.",
  "unknown-distribution": "That uncertainty distribution is not one the measurement train knows.",
  "bundle-carries-no-source": "This archive is a campaign, not a source. Load it in the caustic tab instead.",
  "recovery-foreign":
    "The back-calculation no longer belongs to the fit, ensemble and archived recovery record on screen. It was dropped; the card states a fresh diagnosis for what is on screen.",
  // Stage 5b: a recovery record is recalculated from its archived inputs, and a
  // part that does not reproduce is named by its own key. The package renderer
  // owns `recovery-recalculation-required` and `fit-unconfirmed` and is asked
  // first (`trainReasonText`); the keys below are the ones it does not name.
  "nominal-recovery-mismatch":
    "The stored nominal back-calculation is not what its archived inputs give when it is recalculated. Nothing is adopted.",
  "ensemble-recovery-mismatch":
    "The stored uncertainty ensemble is not what its archived inputs give when it is recalculated. Nothing is adopted.",
  "model-recovery-mismatch": "The stored source-model verdict does not follow from its archived evidence when it is recalculated.",
  "outcome-recovery-mismatch":
    "The stored outcome of the back-calculation - calculated or refused, and why - does not follow from its archived inputs when it is recalculated.",
  "release-recovery-mismatch": "The record stores a source beam, but the recalculated release does not allow one.",
  "fit-fingerprint-mismatch": "The archived campaign fit does not reproduce its own fingerprint from its own content.",
  "recovery-context-missing":
    "The check needs the measurement archive and the recovery record together. One of them is missing, and nothing is checked in its place.",
};

const TRAIN_REASON_DE: Record<string, string> = {
  "cylindrical-optic": "Zylindrische Messoptiken werden in dieser Fassung abgewiesen, achsenparallele eingeschlossen.",
  "wavelength-mismatch": "Die Messstrecke nennt eine andere Wellenlänge als die Kampagne.",
  "zref-mismatch": "Die Messstrecke nennt eine andere Bezugsebene als die Kampagne.",
  "source-not-upstream": "Die Quellebene muss stromauf des Eintrittsdatums liegen.",
  "source-inside-optic": "Die angegebene Quellebene liegt innerhalb der Messoptik.",
  "optic-afocal": "Die Messoptik hat keine endliche Brennweite; damit lässt sich keine fokussierte Kaustik zurückrechnen.",
  "conditioning-blocked": "Die Konditionsbeurteilung gibt den rückgerechneten Strahl nicht als Quelle frei.",
  "conditioning-edges-unidentified": "Die überlebenden Ziehungen reichen nicht bis an die stabilisierten äußeren Bandkanten; das Band beschreibt nur die überlebenden Ziehungen und gibt keine Quelle frei.",
  "conditioning-review": "Die rückgerechnete Quelle ist bedingt und braucht eine ausdrückliche Freigabe.",
  "model-unconfirmed": "Das entkoppelte Quellenmodell ist für diese Messung nicht belegt.",
  "model-review": "Das Quellenmodell ist nur bedingt belegt.",
  "aperture-review": "Die Blendenreserve der Messoptik reicht nur bedingt.",
  "aperture-clipped": "Die Messoptik schneidet den Strahl ab.",
  "aperture-risk": "Die Messoptik hat zu wenig Blendenreserve.",
  "not-declared": "Die freie Öffnung der Messoptik wurde nicht angegeben.",
  "unavailable": "Die Blendenprüfung konnte nicht durchgeführt werden.",
  "insufficient-repeats": "Es gibt zu wenige Wiederholaufnahmen, um das Quellenmodell zu prüfen.",
  "rank-deficient": "Die vorhandenen Aufnahmen trennen die für das Quellenmodell nötigen Momente nicht.",
  "coupling-variance-unavailable":
    "Die Wiederholaufnahmen zeigen keine messbare Streuung im Kreuzmoment, deshalb fehlt der Rauschmaßstab, an dem sich das Quellenmodell prüfen ließe.",
  "unresolved-source-product": "Das Quellenprodukt des Fits ist nicht festgelegt.",
  "significant-cross-moments": "Die gemessenen Kreuzmomente sind für eine entkoppelte Quelle zu groß.",
  "ensemble-unverified": "Das Messarchiv wurde nicht aus seinen eigenen Kampagneneingaben neu erzeugt.",
  "ensemble-not-supplied": "Es wurde kein Messarchiv übergeben; es existiert nur die nominale Diagnose.",
  "sampling-declaration-missing": "Die Ziehungserklärung der Messstrecke fehlt; es existiert nur die nominale Diagnose.",
  "rejection-rate-excessive": "Zu viele Ziehungen wurden verworfen; daraus entsteht kein brauchbares Band.",
  "nominal-only": "Es existiert nur die nominale Diagnose; die Unsicherheit wurde nicht ausgewertet.",
  "recovery-not-calculated": "Eine Messstrecke ist notiert, ihre Rückrechnung wurde aber nie gerechnet.",
  "beam-unavailable": "Die Rückrechnung trägt keinen übernehmbaren Strahl.",
  "missing-train": "Die Datei trägt keine Messstrecke.",
  "recovery-not-stored": "Diese Rückrechnung ist nicht als freigegebene Recovery-Akte archiviert. Als Quelle übernehmbar ist nur eine Datei, die ihre Akte mitbringt.",
  "recovery-record-invalid": "Die bei dieser Übernahme entstandene Recovery-Akte besteht die eigene Prüfung der Software nicht. Es wurde nichts übernommen; die genannten Einzelheiten sagen, woran es lag.",
  "measurement-archive-refused": "Das gespeicherte Messarchiv lässt sich nicht als Quelle übergeben. Es wird nicht durch einen anderen Strahl ersetzt; die genannten Einzelheiten sagen, was die Prüfung abgelehnt hat.",
  "recovered-beam-not-bound": "Der rückgerechnete Strahl in dieser Datei ist nicht der, den ihre eigene Akte beschreibt. Die Datei wird ganz abgelehnt statt teilweise übernommen.",
  "recovery-reason-unstated": "Die gespeicherte Rückrechnung hält die Quelle zurück, ihre Akte nennt aber keinen Grund. Es wird nichts freigegeben, und an seiner Stelle wird kein Grund erfunden.",
  "measured-beam-unavailable": "Diese Datei trägt kein Messarchiv, aus dem sich eine Quelle bauen ließe. An seiner Stelle wird nichts erfunden.",
  "unknown-optic-kind": "Die Messkarte bietet eine dünne Linse oder eine Dateioptik; eine andere Art lässt sich hier nicht angeben.",
  "unknown-distribution": "Diese Unsicherheitsverteilung kennt die Messstrecke nicht.",
  "bundle-carries-no-source": "Dieses Archiv ist eine Kampagne, keine Quelle. Stattdessen im Kaustik-Reiter laden.",
  "recovery-foreign":
    "Die Rückrechnung gehört nicht mehr zu Fit, Ensemble und archivierter Recovery-Akte auf dem Bildschirm. Sie wurde verworfen; die Karte stellt eine neue Diagnose für den aktuellen Stand.",
  "nominal-recovery-mismatch":
    "Die gespeicherte nominale Rückrechnung ist nicht das, was ihre archivierten Eingaben beim Nachrechnen ergeben. Es wird nichts übernommen.",
  "ensemble-recovery-mismatch":
    "Das gespeicherte Unsicherheitsensemble ist nicht das, was seine archivierten Eingaben beim Nachrechnen ergeben. Es wird nichts übernommen.",
  "model-recovery-mismatch": "Das gespeicherte Urteil zum Quellenmodell folgt beim Nachrechnen nicht aus seiner archivierten Evidenz.",
  "outcome-recovery-mismatch":
    "Das gespeicherte Ergebnis der Rückrechnung – gerechnet oder abgelehnt, und warum – folgt beim Nachrechnen nicht aus seinen archivierten Eingaben.",
  "release-recovery-mismatch": "Die Akte speichert einen Quellstrahl, die nachgerechnete Freigabe erlaubt aber keinen.",
  "fit-fingerprint-mismatch": "Der archivierte Kampagnenfit reproduziert seine eigene Prüfsumme nicht aus seinem eigenen Inhalt.",
  "recovery-context-missing":
    "Die Prüfung braucht Messarchiv und Recovery-Akte zusammen. Eines davon fehlt, und an seiner Stelle wird nichts geprüft.",
};

const TRAIN_FORM_ERROR_EN: Record<string, string> = {
  sourceToEntryMm: "The distance L from the source to the optic must be a positive number in mm.",
  entryZmm: "The image-side entry position must be a finite number in mm.",
  sourceToEntryUncertainty: "State the uncertainty of the distance L, or choose fixed or unknown.",
  entryZUncertainty: "State the entry position uncertainty in µm, or choose fixed or unknown.",
  focalLengthMm: "The focal length f must be a non-zero number in mm.",
  apertureRadiusMm: "The clear aperture radius must be a positive number in mm.",
  focalLengthUncertainty: "State the focal length uncertainty, or choose fixed or unknown.",
  fileOptic: "Load an optical file before the diagnosis runs.",
};

const TRAIN_FORM_ERROR_DE: Record<string, string> = {
  sourceToEntryMm: "Der Abstand L von der Quelle zur Optik muss eine positive Zahl in mm sein.",
  entryZmm: "Die bildseitige Eintrittsposition muss eine endliche Zahl in mm sein.",
  sourceToEntryUncertainty: "Die Unsicherheit des Abstands L angeben oder fest bzw. unbekannt wählen.",
  entryZUncertainty: "Die Unsicherheit der Eintrittsposition in µm angeben oder fest bzw. unbekannt wählen.",
  focalLengthMm: "Die Brennweite f muss eine Zahl ungleich null in mm sein.",
  apertureRadiusMm: "Der Radius der freien Öffnung muss eine positive Zahl in mm sein.",
  focalLengthUncertainty: "Die Unsicherheit der Brennweite angeben oder fest bzw. unbekannt wählen.",
  fileOptic: "Vor der Diagnose ist eine Optik-Datei zu laden.",
};

// Stage 5a: job labels (subject of the sentence) and discard reasons (after
// "because of" / "durch"), keyed like CampaignOwner and CampaignTrigger in
// state.ts. An unknown key falls through to itself, which is loud.
const CAUSTIC_JOB_LABEL_EN: Record<string, string> = {
  A: "reading the frame tables",
  O: "the observation",
  F: "the fit",
  I: "the campaign import",
  Q: "the source import",
  T: "the optic import",
  P: "the propagation",
  export: "the export",
  unknown: "another job",
};

const CAUSTIC_JOB_LABEL_DE: Record<string, string> = {
  A: "das Lesen der Frame-Tabellen",
  O: "die Beobachtung",
  F: "der Fit",
  I: "der Kampagnenimport",
  Q: "der Quellenimport",
  T: "der Optikimport",
  P: "die Propagation",
  export: "der Export",
  unknown: "ein anderer Auftrag",
};

const CAUSTIC_JOB_REASON_EN: Record<string, string> = {
  "capture-start": "reading new frame tables",
  "observe-start": "a new observation",
  "fit-start": "a new fit",
  "campaign-import": "a campaign import",
  "source-start": "a source import",
  "optic-start": "an optic import",
  "capture-commit": "newly read files or rows",
  "observation-commit": "newly observed frames",
  "observation-input": "a change of pixel size, mapping, radiometry, background, z or page",
  "fit-input": "a change of wavelength, z_ref or group",
  inclusion: "a change of inclusion, file rows or override",
  "train-input": "a change of the measurement train",
  "source-commit": "an adopted source",
  "optic-commit": "an adopted optic file",
  beamline: "a change of the beamline or the project source",
  "project-import": "a project import",
  "campaign-commit": "an adopted campaign",
  preset: "a preset switch",
  abort: "the abort",
  // R17: no row of the table - the fit, wavelength, materials or train the optic import was read against moved.
  "optic-basis": "a change of its basis (fit, wavelength, materials or measurement train)",
};

const CAUSTIC_JOB_REASON_DE: Record<string, string> = {
  "capture-start": "das Lesen neuer Frame-Tabellen",
  "observe-start": "eine neue Beobachtung",
  "fit-start": "einen neuen Fit",
  "campaign-import": "einen Kampagnenimport",
  "source-start": "einen Quellenimport",
  "optic-start": "einen Optikimport",
  "capture-commit": "neu gelesene Dateien oder Zeilen",
  "observation-commit": "neu beobachtete Frames",
  "observation-input": "eine Änderung von Pixelgröße, Abbildung, Radiometrie, Hintergrund, z oder Seite",
  "fit-input": "eine Änderung von Wellenlänge, z_ref oder Gruppe",
  inclusion: "eine Änderung von Einschluss, Dateizeilen oder Override",
  "train-input": "eine Änderung der Messstrecke",
  "source-commit": "eine übernommene Quelle",
  "optic-commit": "eine übernommene Optikdatei",
  beamline: "eine Änderung von Strahlengang oder Projektquelle",
  "project-import": "einen Projektimport",
  "campaign-commit": "eine übernommene Kampagne",
  preset: "einen Presetwechsel",
  abort: "den Abbruch",
  "optic-basis": "eine Änderung seiner Grundlage (Fit, Wellenlänge, Materialien oder Messstrecke)",
};

function sentenceStart(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

const en: Strings = {
  tabBeamline: "Beamline",
  tabOptimizer: "Optimizer",
  tabImport: "Import",
  tabFit: "Beam fit",
  tabField: "Field",
  tabAnalyzer: "Analyzer",
  tabCaustic: "Caustic",
  guideLink: "Guide",
  guideTooltip: "Open ModeForge documentation and user guide",
  importJson: "Import JSON",
  exportJson: "Export JSON",
  preset: "PRESET",
  beam: "BEAM",
  gaussian: "Gaussian",
  elliptical: "Elliptical",
  moment: "Moment",
  wavelength: "WAVELENGTH",
  power: "POWER",
  waistW0: "WAIST w0",
  waistPos: "WAIST POS z0",
  xAxis: "X AXIS",
  yAxis: "Y AXIS",
  momentNote: "Second-moment beam: D4σ diameter at waist + M² per axis.",
  modeHelper: "MODE → M² HELPER",
  applyM2: "Apply as beam M²",
  modeNote: "Ideal HG/LG mode order sets the envelope M². For TRUE mode fields switch the Field tab to FIELD SOURCE: HG/LG.",
  invalidOrder: "invalid order",
  bothAxesWord: "(both axes)",
  pulse: "PULSE",
  ePulse: "E / pulse",
  pRate: "P̄ + rate",
  pulseEnergy: "PULSE ENERGY",
  avgPower: "AVG POWER",
  repRate: "REP RATE",
  durFwhm: "DURATION FWHM",
  shape: "SHAPE",
  rect: "Rectangular",
  widthBasis: "WIDTH DISPLAY BASIS",
  b1e2: "1/e² radius w",
  bFwhm: "FWHM diameter",
  bFwhmGaussEquiv: "Gaussian-equivalent FWHM",
  basisLabelFwhmGaussEquiv: "Gaussian-equivalent FWHM ⌀",
  bD4: "D4σ diameter",
  bRms: "rms radius",
  basisNote: "Affects result tables. The plot stays in 1/e² radius.",
  trainCardTitle: "MEASUREMENT TRAIN — BACK-CALCULATION TO SOURCE",
  trainSetupLabel: "Setup",
  trainSetupDirect: "Directly measured",
  trainSetupTrain: "Measurement train (back-calculate to source)",
  trainOpticType: "Measurement optic",
  trainOpticThinLens: "Thin lens",
  trainOpticFile: "Optical file (ZMX)",
  trainFocalLength: "Focal length f",
  trainClearApertureRadius: "Clear aperture radius",
  trainSourceToEntry: "Source-to-optic distance L",
  trainEntryZ: "Image-side entry position",
  trainUncertainty: "Uncertainty",
  trainDistFixed: "Fixed (no uncertainty)",
  trainDistNormal: "Normal (σ)",
  trainDistRectangular: "Rectangular (half-width)",
  trainDistTriangular: "Triangular (half-width)",
  trainDistUnknown: "Unknown",
  trainColMeasured: "At measurement plane",
  trainColSourceRecovered: "At the source (back-calculated)",
  trainColSourceAdopted: "At the source (adopted)",
  trainAdoptSource: "Adopt back-calculated source",
  trainAdoptMeasured: "Use at measurement plane",
  trainAdopted: "Adopted as source",
  trainOpenBeamline: "Open in beamline",
  trainReviewConfirm: "I acknowledge the displayed assumptions and limitations for this source adoption.",
  trainV2Label: "Magnification V²",
  trainWaistSpreadLabel: "Nonlinear waist spread",
  trainPosSpreadLabel: "Position spread",
  trainNeededEntryZLabel: "Required position bound (1% w₀)",
  trainFocalProbeLabel: "Focal probe",
  trainFocalAdviceLabel: "Focal length advice",
  trainBeamQualityFactor: "M² value",
  trainRecoveryUnavailable: "Source recovery not available.",
  trainProbeLabel: "Sensitivity probe",
  trainFocalAdviceLine: ({ suggestedFocalMm, currentFocalMm, suggestedToleranceUm, currentToleranceUm }) =>
    `f = ${suggestedFocalMm} mm instead of ${currentFocalMm} mm: Tolerance ±${suggestedToleranceUm} µm instead of ±${currentToleranceUm} µm`,
  trainLoadZmx: "Load ZMX…",
  trainFormError: (key) => TRAIN_FORM_ERROR_EN[key] ?? key,
  trainReason: (code) => TRAIN_REASON_EN[code] ?? code,
  trainDiagnoseInvalid: "The measurement train is incomplete. Correct the entries listed below before the diagnosis runs.",
  trainNoFitYet: "Fit the campaign first. Without a fit there is nothing to back-calculate.",
  trainCylinderRefused: "Cylindrical measurement optics are refused in this version, axis-parallel ones included. Only a rotationally symmetric thin lens or file optic can be back-calculated.",
  trainZmxRefused: (detail) => `The optical file was not accepted: ${detail}`,
  trainZmxLoaded: (name) => `Optical file loaded: ${name}`,
  trainSetupChanged: "The measurement train changed. The back-calculation was dropped; the measurement fit, the measurement archive and the envelope of the current source are untouched.",
  trainSourceAdoptedNote: "The back-calculated source was adopted. The measurement optic is no part of the beamline.",
  trainMeasuredAdoptedNote: "The beam was adopted at the measurement plane. It has not been back-calculated through the measurement optic.",
  trainWavelengthChangeNotice: "The source wavelength changes. Check the refractive indices stored in the current beamline.",
  trainSourceRefusedNote: (reasons) => `The source was not adopted. Neither the beam nor the beamline was changed. Reasons: ${reasons}`,
  trainMeasuredChoiceQuestion: "This file carries no released back-calculation. Adopt the beam at the measurement plane instead? It has not been back-calculated through the measurement optic.",
  trainLegacyBundleNote: "This file carries no measurement train. None is assumed for it.",
  trainLoadSourceFromFile: "Load source from file…",
  trainNoticesTitle: "Measurement-train notices",
  trainSeverityInfo: "Note",
  trainSeverityWarning: "Warning",
  trainSeverityError: "Error",
  trainDeclAxesLabel: "Axis assumption",
  trainDeclAxesUnconfirmed: "Decoupling not confirmed",
  trainDeclAxesStatement: "I declare the source model to be decoupled along the laboratory axes.",
  trainDeclAxesHelp: "Compatibility with zero does not prove decoupling. Adoption remains conditional on this assumption.",
  trainDeclGeometryLabel: "Additional geometry errors",
  trainDeclGeometryIndependent: "mutually independent",
  trainDeclGeometryUnspecified: "dependence unspecified",
  trainDeclGeometryJointNormalArchived: "jointly normal (archived matrix)",
  trainDeclMeasurementIndependence:
    "I confirm that the additional geometry errors are independent of measurement error. The shared z calibration remains coupled.",
  trainDeclArchivedTitle: "Archived declarations",
  trainDeclDeclareAgain: "Declare assumptions again",
  trainRepeatLine: ({ zMm, distinct, required }) =>
    `Plane ${zMm} mm: ${distinct} distinct usable observations; at least ${required} required.`,
  designNote: "Design prototype — every value rendered from the headless core result. UI computes no physics.",
  plotTitle: "BEAM ENVELOPE — 1/e² RADIUS vs z",
  simFailed: "Input rejected by the core validator",
  simFailedSub: "See warnings panel for the exact errors.",
  beamlineTitle: "BEAMLINE",
  compsWord: "components",
  addFree: "+ FREE",
  addThin: "+ THIN LENS",
  addThick: "+ THICK LENS",
  addCyl: "+ CYL LENS",
  addSlab: "+ SLAB",
  addAperture: "+ APERTURE",
  source: "SOURCE",
  duplicate: "Duplicate",
  del: "Delete",
  positionZ: "POSITION z mm",
  lengthMm: "LENGTH mm",
  focalMm: "FOCAL LENGTH mm",
  axis: "ACTIVE AXIS",
  thickness: "THICKNESS mm",
  refIndex: "REFR. INDEX n",
  kindFree: "FREE SPACE",
  kindThin: "THIN LENS",
  kindCyl: "CYLINDRICAL LENS",
  kindSlab: "SLAB / WINDOW",
  kindThick: "THICK SPHERICAL LENS",
  kindAperture: "APERTURE / IRIS",
  outputWaist: "OUTPUT WAIST",
  zWaist: "z waist",
  thetaHalf: "θ half",
  pulseExit: "PULSE — AT EXIT PLANE",
  rPulseEnergy: "Pulse energy",
  peakPower: "Peak power",
  peakFluence: "Peak fluence",
  peakIntensity: "Peak intensity",
  pulseNote: "Gaussian spatial peak at the final plane",
  shapeNoteGauss: "Gaussian shape factor",
  shapeNoteSech: "sech² shape factor",
  shapeNoteRect: "rectangular shape factor",
  warnings: "WARNINGS",
  components: "COMPONENTS",
  apMargin: "aperture margin",
  fastNote: "Fast Mode — paraxial ABCD. Thick lenses and surface stacks are paraxial; aberrations are not modeled.",
  projectJson: "Project JSON",
  export: "Export",
  import: "Import",
  copyBtn: "Copy to clipboard",
  copiedBtn: "Copied ✓",
  download: "Download .modeforge.json",
  validateLoad: "Validate & load project",
  pastePlaceholder: "Paste a ModeForgeProject JSON…",
  presetFocus: "Thick-lens focus",
  presetFocusDesc: "1064 nm · pulsed · fluence at focus",
  presetTele: "Two-lens telescope",
  presetTeleDesc: "780 nm · 2× expander · clip check",
  presetAstig: "Astigmatic diode",
  presetAstigDesc: "405 nm · x/y split · cylinder lens",
  optTitle: "TWO-LENS TELESCOPE OPTIMIZER",
  optIntro: "Uses the current project beam. Grid search over lens pairs and positions, ranked by target mismatch.",
  lensCandidates: "LENS CANDIDATES",
  addLens: "+ LENS",
  searchGrid: "POSITION SEARCH GRID",
  candWord: "candidate layouts",
  target: "TARGET",
  targetPlane: "TARGET PLANE z mm",
  radiusAtTarget: "RADIUS @ TARGET mm",
  targetWaistR: "WAIST RADIUS mm",
  targetWaistZ: "WAIST POS z mm",
  targetNote: "Blank = unused. At least one target is required; the core validator enforces the rest.",
  constraints: "CONSTRAINTS",
  minSep: "MIN SEP mm",
  apMarginMin: "AP MARGIN ≥",
  maxResults: "MAX RESULTS",
  sensitivity: "SENSITIVITY ANALYSIS",
  sensShift: "± SHIFT mm",
  sensF: "± f mm",
  sensM2: "± M²",
  optPulseLabel: "Include pulse constraints (uses pulse panel)",
  runOpt: "Run optimizer",
  searching: "Searching…",
  thRank: "RANK",
  thLayout: "LAYOUT",
  thRadius: "RADIUS @ TGT",
  thMismatch: "MISMATCH",
  thWaist: "WAIST",
  thSens: "SENS ΔR",
  sendToBeamline: "Send to Beamline →",
  optEmptyText: "No solution satisfied the constraints — widen the grids or relax the aperture margin.",
  optFootnote: "Grid search over thin-lens pairs · ranked by relative mismatch · sensitivity re-runs the core with shifted parameters.",
  targetWord: "target",
  achievedWord: "achieved",
  atZWord: "at z",
  sensWord: "sensitivity",
  shiftWord: "shift",
  notRequested: "sensitivity: not requested",
  zmxTitle: "ZMX SEQUENTIAL PRESCRIPTION",
  sampleSinglet: "SAMPLE: SINGLET",
  sampleUnknown: "SAMPLE: UNKNOWN GLASS",
  lambdaForN: "λ FOR n",
  parseRx: "Parse prescription",
  importBlocked: "IMPORT BLOCKED — UNRESOLVED MATERIALS",
  importBlockedNote:
    "Load an AGF catalog on the right that defines these glasses, adopt it into the resolver, then parse again. No silent fallback indices.",
  surfaceStack: "SURFACE STACK",
  addToBeamline: "Add to Beamline →",
  thSurfR: "R mm",
  thSurfT: "t AFTER mm",
  thSurfMat: "MATERIAL",
  thSurfAp: "AP mm",
  agfTitle: "AGF GLASS CATALOG",
  sampleCatalog: "SAMPLE CATALOG",
  parseCatalog: "Parse catalog",
  materials: "MATERIALS",
  adopt: "Use in material resolver",
  resolverActive: "Resolver active",
  sessionWord: (n) => `${n} session material${n === 1 ? "" : "s"} active in resolver`,
  importNote:
    "Materials without CD coefficients import as constant-n and carry DISPERSION_UNAVAILABLE warnings. Unknown ZMX glasses block import until a catalog resolves them — no silent index guesses.",
  fitTitle: "MEASURED-BEAM FIT",
  fitIntro: "Paste z / width pairs from a beam profiler. Least-squares fit of w²(z) recovers waist, position, divergence and M². For gated image-stack campaigns use the Caustic tab.",
  sampleCaustic: "SAMPLE: CAUSTIC SCAN",
  pointsWord: "points parsed",
  widthColBasis: "WIDTH COLUMN BASIS",
  wavelengthUm: "WAVELENGTH",
  runFit: "Fit beam",
  fitW0: "WAIST w0",
  fitZ0: "WAIST POS z0",
  fitTheta: "θ HALF-ANGLE",
  fitRms: "RESIDUAL RMS",
  fitMaxRes: "MAX REL RESIDUAL",
  causticTitle: "Legacy caustic (CSV, ungated)",
  measured: "measured",
  fitCurve: "fit w(z)",
  useAsBeam: "Use as beam input →",
  fitNote: "Quadratic least-squares on w²(z) · fitted M² below 1 or residuals above 2% raise core warnings. Prefer the Caustic tab for image-stack campaigns.",
  causticTabTitle: "Caustic measurement",
  causticHeaderBadge: "CAUSTIC · MEASURED",
  modeBadgeFast: "FAST MODE · PARAXIAL",
  modeBadgeField: "FIELD JOB · SCALAR DFT",
  modeBadgeImage: "IMG · RAW RENDER",
  causticIntro: "Load camera frames of a z-series, observe, fit — result: waist, z position and M² per axis.",
  causticDisplayBasisNote: "This tab labels widths as D4σ (2σ). The beamline plot still uses the selected Gaussian display basis (1/e², FWHM, D4σ, rms) — a documented convention, not a re-fit.",
  causticPickFiles: "Pick campaign files",
  causticObserve: "Observe frames",
  causticFit: "Fit campaign",
  causticAbort: "Abort",
  causticAdoptSource: "Use as measured source",
  causticAdopted: "Adopted",
  causticHandoffDone: "Measured source adopted — open the beamline",
  causticHandoffOpenBeamline: "Open beamline",
  causticHandoffAuto: "Adoption possible: both axes ready, uncertainty complete.",
  causticHandoffReview: "Adoption needs confirmation: an axis or the uncertainty is on review.",
  causticHandoffBlocked: "Adoption locked: an axis or the uncertainty is blocked.",
  causticHandoffIdle: "After the fit you can adopt the result as a measured source in the beamline.",
  causticReviewConfirm: "I confirm the documented override so this result can be adopted while on review.",
  causticDiscardedNote: (n) =>
    n === 1
      ? "Camera statements changed — 1 evaluation discarded. Observe again."
      : `Camera statements changed — ${n} evaluations discarded. Observe again.`,
  causticDiscardConfirm: ({ label, from, to, count }) =>
    `${label}: ${from} → ${to}. This discards ${count} frame ${count === 1 ? "evaluation" : "evaluations"} and the fit computed from them. Continue?`,
  causticDiscardedTitle: "Evaluations discarded",
  causticRunningTitle: "Running",
  causticRunningAbort: "Abort run",
  optInvalidNumber: ({ label, raw }) => `${label}: "${raw}" is not a number. Use a decimal point, for example 1.5.`,
  homeTooltip: "Home / overview",
  causticGroupIdLabel: "Group id",
  causticActionsTitle: "Campaign actions",
  causticOverride: "Override…",
  causticOverrideTitle: "Lift blocked plane to review",
  causticOverrideHint: "A reason is required. The measurement data and checksum stay unchanged; only the status is lifted.",
  causticOverridePlaceholder: "Reason for the override",
  causticOverrideApply: "Apply override",
  causticOverrideCancel: "Cancel",
  causticBundleExport: "Export bundle",
  causticBundleImport: "Import bundle",
  causticBundleSaved: (stream) => (stream ? "Bundle saved (stream)." : "Bundle saved."),
  causticBundleImported: "Bundle imported.",
  causticBundleTrainNotRestored:
    "The bundle carries a measurement train, but it was not restored: it is not bound to the imported campaign, or the card cannot state it unchanged.",
  causticCampaignTable: "Campaign table",
  causticCampaignEmpty: "No frames yet — pick TIFF/PNG files to preflight.",
  causticColFile: "File",
  causticColPage: "Page",
  causticColGroup: "Group",
  causticColBackground: "Background (counts)",
  causticGroupOrdinal: (n) => `Group ${n}`,
  causticColStatus: "Status",
  causticColComponent: "Component",
  causticColPlane: "Plane",
  causticPlanes: "Planes",
  causticPlanesEmpty: "Observe frames to list plane status and reasons.",
  causticSelect: "Select",
  causticTableZGroup: "z group",
  causticTableIncludeAll: "Select all",
  causticTableIncludeNone: "Select none",
  causticTableGroupIncludeAll: "Select group",
  causticTableGroupIncludeNone: "Deselect group",
  causticTableGroupAdoptOmeZ: "Adopt z from file metadata",
  causticTableUnassignedGroup: "no z",
  causticTableZMissing: "z —",
  causticTableReasonsMore: (n) => `+${n}`,
  causticTableSingleFileHead: (fileName, frames) => `${fileName} · ${frames} frames`,
  causticTableMultiFileHead: (fileCount, frames) => `${fileCount} files · ${frames} frames`,
  causticTableCaption: ({ pageIndex, zText, repeat, fileName }) => {
    const parts: string[] = [];
    if (fileName) parts.push(fileName);
    parts.push(`Page ${pageIndex}`);
    parts.push(zText);
    if (repeat && repeat.total > 1) parts.push(`repeat ${repeat.index}/${repeat.total}`);
    return parts.join(" · ");
  },
  causticTablePageTooltip: (page, ifd) => `Page ${page} (IFD ${ifd})`,
  causticFitView: "Fit — D4σ vs z",
  causticFitLabelW0: "w0",
  causticFitLabelZ0: "waist z₀",
  causticFitLabelZR: "Rayleigh range zᵣ",
  causticViewerView: "View",
  causticViewerPrev: "Previous plane",
  causticViewerNext: "Next plane",
  causticViewerClose: "Close viewer",
  causticViewerKeysHint: "Arrow keys move between planes. B toggles raw and background-subtracted.",
  causticViewerScaleHint:
    "Raw shows the camera image, Corrected the image after subtracting the background plane — both with the same intensity scale.",
  causticViewerColorBarBackground: (level) => `background ${level}`,
  causticViewerBgRectsOutside: "Corner rectangles are outside this close-up — show the full image.",
  causticViewerSweepStable: (expansions) => `ROI ${expansions}: width stable`,
  causticViewerLoading: "Decoding this frame…",
  causticViewerOpenAnalyzer: "Open in image analysis",
  causticViewerDisplayNote:
    "Display-only: linear contrast of the visible pixels. Not a calibrated intensity scale. The green overlay is the campaign D4σ along the laboratory axes, not a fitted ellipse. A 4σ ellipse encloses about 86 percent of a Gaussian's power; the stretch still shows the fainter tails.",
  causticViewerRaw: "Raw",
  causticViewerCorrected: "Corrected",
  causticViewerShowBgRects: "Show corner rectangles",
  causticViewerBackgroundMethodAuto: "robust plane from the image corners",
  causticViewerBackgroundPending: "Background: — · not rendered yet",
  causticViewerBackgroundSummary: ({ level, method, sigma }) =>
    `Background: ${level} counts (${method}) · noise σ ${sigma} counts · subtracted before the moment calculation`,
  causticViewerHgMissing: "—",
  causticViewerHgTooltip: "Background in counts",
  causticViewerMetricD4x: "D4σ x",
  causticViewerMetricD4y: "D4σ y",
  causticViewerMetricCentroid: "centroid",
  causticViewerMetricBackground: "background",
  causticViewerMetricSigmaB: "background noise scale",
  causticViewerMetricCoverage: "ROI coverage",
  causticViewerMetricSweep: "sweep",
  causticViewerBgDegraded: "fell back from the requested method",
  causticViewerSweepNone: "no expansion recorded",
  causticViewerThumbPending: "not loaded yet",
  causticViewerSweepPass: "pass",
  causticViewerSweepFail: "fail",
  causticViewerSweepStatus: (status) =>
    status === "usable" ? "usable" : status === "review" ? "review" : status === "blocked" ? "blocked" : status,
  causticViewerPlaneStatus: (status) =>
    status === "usable" ? "usable" : status === "review" ? "review" : "blocked",
  causticViewerNotObservedNote:
    "Not yet observed — metrics appear after ‘Observe frames’.",
  causticDropHint: "Drop TIFF/PNG campaign files here",
  causticFitLegend: "Points: measured width. Line: fit. Bands: 68 % / 95 %. The Rayleigh length z_R is the distance from the beam waist where the beam diameter increases by √2.",
  causticEnsemble: "Uncertainty",
  causticBoundaryFraction: "share at the M² = 1 boundary",
  causticValidDraws: "valid draws",
  causticEnsembleLine: ({ status, valid, total, boundary }) =>
    `Uncertainty: ${status} · ${valid} of ${total} draws valid · ${boundary}`,
  causticEnsembleNoBoundary: "no draw at the M² = 1 boundary",
  causticEnsembleAtBoundary: (fraction) => `share at the boundary (M² = 1): ${fraction}`,
  causticUnquantified: "Unquantified sources",
  causticAperturePlanes: "Aperture planes",
  causticApertureHint:
    "Beam radius at each aperture plane with the margins m_model (model) and m_lower (lower band edge) and the clipping risk from the propagated ensemble.",
  causticPropagationStatus: "Propagation",
  causticAperturePlaneStatus: (status) =>
    status === "clear" ? "clear" : status === "risk" ? "risk" : status === "clipped" ? "clipped" : status,
  causticPropagationStatusWord: (status) => status,
  causticClippingRisk: "clipping risk",
  causticMappingConfirm: "Image axes match the laboratory axes (no swap, no mirroring)",
  causticRadiometryTitle: "Camera & capture",
  causticRadiometryHint:
    "Without these statements the software cannot ensure that pixel values are proportional to intensity; the result then stays on review.",
  causticCameraLutKnown: "The images are raw data without a display curve",
  causticDetectorLinearity: "The sensor is linear and nowhere saturated",
  causticFlatField: "Pixel sensitivity across the sensor",
  causticFlatFieldUnknown: "not checked",
  causticFlatFieldNegligible: "checked, deviation negligible",
  causticFlatFieldApplied: "Pixel-sensitivity correction is already in the files",
  causticCameraLutExplain:
    "Pixel values must be proportional to the amount of light. A display curve (gamma, LUT) would distort the beam width.",
  causticDetectorLinearityExplain: "With saturation or a non-linear sensor the computed beam width is no longer valid.",
  causticFlatFieldExplain: "Uneven pixel sensitivity (vignetting, dust) shifts the centroid and the width.",
  causticMappingExplain: "A swap or a mirror would assign the fitted axes to the wrong laboratory directions.",
  causticBackgroundMethod: "Background",
  causticBgAuto: "automatic (robust plane from image corners)",
  causticBgNone: "no subtraction (images are already corrected)",
  causticCameraPreset: "Use typical measurement camera",
  causticCameraReset: "Reset",
  causticAdvanced: "Advanced",
  causticCameraStatementsSet: (set, total) => `${set} of ${total} statements set`,
  causticCameraStatementsMissing: (n) =>
    n === 1 ? "1 missing — planes stay on ‘review’" : `${n} missing — planes stay on ‘review’`,
  causticStatus: (token) => token,
  causticFileMissing: "(file not loaded)",
  causticFilesDetached: "Rows were restored from a bundle. Pick the source files again before observing — the pixels are not part of the archive.",
  causticDerivedZMark: "derived, please check",
  causticDerivedZHint:
    "The z column of this file was derived from the nominal plane spacing, not read as a measured stage position. Check the suggestion shown in each z field and confirm it before observing.",
  causticDerivedZApply: "Adopt the derived z values",
  causticNameZMark: "from file name, please check",
  causticNameZHint:
    "A z value was read from the file name of some files (for example z-12.5mm). A file name is not a measurement: check the suggestion in every z field and confirm it before observing.",
  causticNameZApply: "Adopt z from file names",
  causticFilesOrderNote:
    "New files are sorted by the z in their names when every name carries one, otherwise by name (img2 before img10).",
  causticZSeqTitle: "Fill z sequence",
  causticZSeqStart: "Start z (mm)",
  causticZSeqStep: "Step (mm)",
  causticZSeqPer: "Frames per plane",
  causticZSeqApply: "Fill z of the included rows",
  causticZSeqHint:
    "Fills the z field of all included rows in the order the files were added: the first frames of a plane get the start value, the next plane start + step, and so on. Existing z values of these rows are overwritten; every row stays editable.",
  causticZSeqProblem: (reason) =>
    reason === "start"
      ? "Start z is not a number."
      : reason === "step"
        ? "The step must be a number other than 0."
        : reason === "per-plane"
          ? "Frames per plane must be a whole number of at least 1."
          : reason === "no-rows"
            ? "No included rows to fill."
            : "Frames per plane exceeds the number of included rows.",
  causticZSeqPartial: (rows, per) =>
    `${rows} included rows do not divide evenly by ${per}: the last plane has fewer frames.`,
  causticPitchX: "PIXEL SIZE X",
  causticPitchY: "PIXEL SIZE Y",
  causticZRef: "z_ref",
  causticPower: "POWER",
  causticBusy: "Working",
  causticProvenanceDetached: "Beam provenance was detached after a manual source edit. The stored ensemble remains as an archive and is no longer propagated.",
  causticStreamingSaveHint: "This bundle exceeds the blob fallback. Use a file picker, or cancel.",
  causticAperturePlanesWord: "planes",
  causticApertureMaxRisk: "max. risk",
  causticAperturePlaneEntry: "entry",
  causticAperturePlaneExit: "exit",
  causticAperturePlaneSurface: "surface",
  causticShowTable: "Show table",
  causticHideTable: "Hide table",
  causticProgressPreflight: "Reading frame tables",
  causticProgressObserve: "Observing frames",
  causticProgressFit: "Fitting the campaign",
  causticProgressPropagate: "Propagating the envelope",
  causticProgressBundle: "Bundle",
  causticProgressBundleExport: "writing the archive",
  causticProgressBundleImport: "reading the archive",
  causticProgressFrames: "frames",
  causticProgressElapsed: "elapsed",
  causticProgressRemaining: "remaining",
  causticProgressWorking: "working…",
  causticProgressCancel: "Cancel",
  causticJobLabel: (job) => CAUSTIC_JOB_LABEL_EN[job] ?? job,
  causticJobReason: (trigger) => CAUSTIC_JOB_REASON_EN[trigger] ?? trigger,
  causticJobRefused: (job, running) =>
    `${sentenceStart(CAUSTIC_JOB_LABEL_EN[job] ?? job)} was not started: ${CAUSTIC_JOB_LABEL_EN[running] ?? running} is still running.`,
  causticJobDiscarded: (job, trigger) =>
    `${sentenceStart(CAUSTIC_JOB_LABEL_EN[job] ?? job)} was discarded because of ${CAUSTIC_JOB_REASON_EN[trigger] ?? trigger}.`,
  causticProjectArchiveAdopted:
    "The imported project brings its own measurement archive: its fit and ensemble are now the campaign on screen. Files, frames, entries and the back-calculation of the previous campaign were not carried over.",
  causticProjectCampaignCleared:
    "The imported project carries no measurement archive, so the campaign was emptied: files, frames, fit and back-calculation of the previous campaign are gone.",
  causticFlowAria: "Caustic campaign steps",
  causticFlowStepFiles: "Files",
  causticFlowStepCalibration: "Calibration & confirmations",
  causticFlowStepObserve: "Observe",
  causticFlowStepFit: "Fit",
  causticFlowStepHandoff: "Adopt",
  causticFlowStepFilesShort: "Files",
  causticFlowStepCalibrationShort: "Camera",
  causticFlowStepObserveShort: "Observe",
  causticFlowStepFitShort: "Fit",
  causticFlowStepHandoffShort: "Adopt",
  causticFlowContinue: (label) => `Next: ${label}`,
  causticFlowJumpLut: "Go to ‘raw data without a display curve’",
  causticFlowJumpLinearity: "Go to ‘sensor is linear and nowhere saturated’",
  causticFlowJumpFlatField: "Go to ‘pixel sensitivity across the sensor’",
  causticFlowJumpMapping: "Go to ‘image axes match the laboratory axes’",
  causticFlowNextZ: "Enter z",
  causticFlowStatusOpen: "open",
  causticFlowStatusDone: "done",
  causticFlowStatusBlocked: "blocked",
  causticFlowMissingTitle: "Statements still unconfirmed",
  causticFlowMissingBody:
    "Without these statements every observed plane stays on review. That is the honest start for an unknown camera, not a fault in the file.",
  causticFlowMissingLut: "Raw data without a display curve is not confirmed",
  causticFlowMissingLinearity: "Sensor linearity is not confirmed",
  causticFlowMissingFlatField: "Pixel sensitivity across the sensor is not checked",
  causticFlowMissingMapping: "Image axes matching the laboratory axes is not confirmed",
  causticFlowMissingHintDismiss: "Hide this hint",
  causticFlowReviewTitle: "WHY REVIEW / BLOCKED?",
  causticFlowReviewTitleCamera: "Camera details missing",
  causticFlowReviewTitleReview: (n) => `${n} planes on review`,
  causticFlowReviewTitleBlocked: (n) => `${n} planes blocked`,
  causticFlowReviewTitleUsable: "All planes usable",
  causticFlowReviewEmpty:
    "No planes yet — after observing, the reasons are counted here instead of repeating on every row.",
  causticFlowRadiometryGroup: "Camera & capture",
  causticFlowRadiometryWhyReview:
    "The three statements in Camera & capture are yours. Until the sensor is confirmed linear and pixel sensitivity is not ‘not checked’, every plane stays on review. Raw data without a display curve records that pixel values are proportional to light; it does not by itself lift the linearity statement. Changing a statement after observing discards the observed frames.",
  causticFlowActionFlatField: "Set pixel sensitivity",
  causticFlowActionLinearity: "Confirm the sensor is linear",
  causticFlowActionLut: "Confirm raw data without a display curve",
  causticFlowActionMapping: "Confirm image axes match the laboratory axes",
  causticFlowDiscardNote: "Changing this discards the observed frames — observe again afterwards.",
  causticFlowOtherReasons: "Other plane reasons",
  causticFlowFitSection: "Fit and ensemble",
  causticFlowPlanesWord: "planes",
  causticFlowUsableWord: "usable",
  causticFlowReviewWord: "review",
  causticFlowBlockedWord: "blocked",
  causticFlowConfirmed: "confirmed",
  causticFlowUnconfirmed: "not confirmed",
  causticFlowReason: (code) => CAUSTIC_FLOW_REASON_EN[code] ?? code,
  causticInfo: {
    wavelength:
      "The laser wavelength the caustic is fitted with. Changing it discards the fit, the ensemble and the propagated envelope — the observed frames stay valid.",
    pitchX:
      "Physical size of one camera pixel along x. Every observation is measured with this value, so changing it discards all observed frames and the campaign has to be observed again.",
    pitchY:
      "Physical size of one camera pixel along y. Every observation is measured with this value, so changing it discards all observed frames and the campaign has to be observed again.",
    zRef:
      "Reference position the fitted waist is reported against. Left empty, the last measurement plane is used. Changing it discards the fit but keeps the observed frames.",
    power:
      "Beam power carried into the handed-off source. It enters neither a fit nor a checksum, so changing it discards nothing.",
    displayBasis:
      "This tab labels widths as D4σ (2σ). The beamline plot still uses the selected Gaussian display basis (1/e², FWHM, D4σ, rms) — a documented convention, not a re-fit.",
    mapping:
      "States that image axes match the laboratory axes (no swap, no mirroring). The mapping is part of every observation, so toggling it discards all observed frames.",
    cameraLut:
      "Pixel values must be proportional to the amount of light. A display curve would distort the beam width. Toggling this discards observed frames. It does not by itself lift the linearity statement.",
    linearity:
      "States that the sensor is linear and nowhere saturated. With saturation or a non-linear sensor the computed beam width is no longer valid. Left unconfirmed, every plane stays on review. Toggling it discards all observed frames.",
    flatField:
      "How pixel sensitivity across the sensor was handled: not checked, checked with negligible deviation, or a pixel-sensitivity correction already in the files. Uneven sensitivity (vignetting, dust) shifts the centroid and the width. Not checked keeps every plane on review. Changing it discards all observed frames.",
    backgroundMethod:
      "Method for estimating the frame background. Automatic fits a robust planar background from the image corners. No subtraction disables background subtraction — the images are treated as already corrected. Changing it discards all observed frames.",
    cameraPreset:
      "For scientific cameras with a raw-data export. Sets the three camera statements to raw data without a display curve, a linear sensor, and a negligible sensitivity spread. Image axes (a setup statement) are not set — confirm those yourself. Do not use this for webcams/JPEG with an automatic gamma curve or strong uncorrected vignetting.",
    pickFiles:
      "Opens TIFF/PNG campaign files and reads their frame tables into the table below. Rows of a file opened again replace its earlier rows; the pixels stay in the browser.",
    observe:
      "Measures every included frame: background, region of interest, second moments and the plane status. This is the long step — the progress bar counts frames and estimates the time left.",
    fit: "Groups the observed frames by their group id and fits w(z) for both axes, including the uncertainty ensemble. Every included row needs a finite z and a group.",
    abort:
      "Stops the running job. Frames that are already observed are kept; the rest needs a restart.",
    bundleExport:
      "Writes observations, groups, fit, ensemble and the campaign table into one archive. The pixels are not part of it, so the archive stays small.",
    bundleImport:
      "Reads such an archive back and replaces the current campaign. The rows return marked as not loaded — pick the source files again before observing.",
    campaignTable:
      "One row per frame, grouped by stage position z. The checkbox decides whether a frame is measured and fitted; a row whose source file is not loaded blocks observing. Until frames are observed the first z-group starts open; after that, groups with problems stay expanded and clean groups collapse.",
    tableZGroup:
      "Frames that share the same z sit in one group. The header names z, the frame count and the worst status. Groups with a missing z, an unconfirmed derived z, a detached file or a non-usable observation start expanded.",
    colPage:
      "Page number shown 1-based (page n is IFD n−1). The stored index stays 0-based. Changing it points the row at a different frame, so the observed frames are discarded.",
    colZ: "Measured stage position of this frame in mm. It is part of the observation, so a change discards the observed frames. The value is taken over when you leave the field, not per keystroke.",
    colBackground:
      "Background level of this frame in detector counts, subtracted before the moment calculation. It is read from the display render, so it stays empty until the frame has been drawn once.",
    colGroup:
      "Fit grouping: frames that share a group id are aggregated into one measurement plane for the fit. This is not the z-group in the table header. Changing it discards the fit only, not the observed frames. Empty means: derived from z.",
    derivedZ:
      "This z was computed from the nominal plane spacing in the file, not read as a measured stage position. Check it and confirm it before observing.",
    nameZ:
      "This z was read from the file name by a fixed rule (z marker or an explicit unit, for example z-12.5mm, z_012p5, -3.0mm). Dates and plain image numbers are not read. It is a suggestion, not a stage reading: check and confirm it.",
    zSequence:
      "For single images without z in the name or metadata: set start, step and frames per plane. Frames of one plane share a z and form one group with repeats. Rows stay editable.",
    statusPill:
      "usable or ready means the result carries through, review means usable but flagged, blocked means excluded. Hover or focus the status pill to read the reasons. The token stays in data-status.",
    overrideReason:
      "A blocked plane can be lifted to review with a written reason. The reason is stored with the plane; the measurement data and checksum stay unchanged.",
    ensemble:
      "How dependable the fitted parameters are: how many random draws stayed valid, how many hit a boundary, and which uncertainty sources are not quantified. blocked here blocks the handoff.",
    fitView:
      "Points are the measurement planes with their error bars, the line is the fitted curve, the shaded areas are the 68 % and 95 % bands from the ensemble. A blocked axis shows points only.",
    frameViewer:
      "Opens this measured frame as a picture with the campaign region of interest, centroid and laboratory D4σ overlay. The pixels are decoded on demand and are not stored with the campaign.",
    openAnalyzer:
      "Sends this file, page, pixel pitch and the campaign region of interest to the image-analysis tab and runs a full single-frame analysis there. The analyzer recomputes everything; campaign numbers are not copied.",
    viewerStrip: "Thumbnails grouped by z. Click one to show that plane. Only observed frames appear here.",
    viewerBackground:
      "The same robust plane the observation subtracts from the image corners, evaluated at the beam centroid, in detector counts (raw sensor values). Display only; it does not change the stored measurement.",
    viewerCorrected:
      "Shows the frame after subtracting the background plane. Raw and corrected share the same intensity scale from 0 to the raw maximum. B toggles the raw frame.",
    viewerBgRects:
      "The four corner rectangles used to estimate the background plane. Thin frames on the overlay; if they lie outside a close-up, a hint points to the full image.",
    viewerMetricD4x:
      "Laboratory D4σ diameter along x from the campaign observation. The pixel value is that diameter in the feeding image axis.",
    viewerMetricD4y:
      "Laboratory D4σ diameter along y from the campaign observation. The pixel value is that diameter in the feeding image axis.",
    viewerMetricCentroid:
      "First-moment center of the campaign observation, in laboratory millimeters and in image pixels.",
    viewerMetricBackground:
      "Background level subtracted before the second-moment calculation, in detector counts. Taken from the display render, not from the stored observation.",
    viewerMetricSigmaB:
      "Robust noise scale in the background reference, measured on the corrected frame in the same corner rectangles.",
    viewerMetricCoverage:
      "How many σ of the beam the region of interest covers on each laboratory axis. Clamped means the rectangle hit the frame edge.",
    viewerMetricSweep:
      "Width change when the region of interest is expanded by ×1.1 and ×1.2. A pass means the computed beam width stayed stable.",
    reviewConfirm:
      "Appears when an axis or the ensemble is on review. Checking it records that the listed review reasons were seen and accepted. It enables the handoff; a blocked result stays blocked.",
    handoff:
      "Takes the fitted campaign over as the beam source of the project, together with its ensemble and provenance. The beamline then propagates the measured source instead of an ideal beam.",
    progress:
      "Shows the running job. Observing counts frames and estimates the time left from the frames already done; fit, propagation and archive work have no frame count, so the bar only names the phase.",
    flowStepper:
      "The five steps of this tab. Done, open or blocked — the long name and the reason are in the tooltip. A later blocked step stays neutral; red is only for the step that is actively blocked. The button on the right is the next useful click; you can still use the others.",
    reviewSummary:
      "Counts every distinct plane reason across the observed frames. Operator statements (pixel sensitivity, linearity, image axes) jump to the matching control. Other reasons have no control in this tab.",
    missingStatements:
      "Without these four statements (image axes plus the three camera statements) the software cannot ensure that pixel values are proportional to intensity; the result then stays on review. Confirm them before observing if you want planes off review for these reasons.",
    apertureMarginModel:
      "Aperture radius divided by the modeled beam radius at that plane. Below 1.5 the plane is flagged amber, at 1 or below the beam is clipped.",
    apertureMarginLower:
      "The same margin computed with the widest beam of the lower band edge — the pessimistic case. m_lower below 1.5 while m_model is unremarkable means the risk comes from the uncertainty alone.",
    apertureClippingRisk:
      "Share of the propagated ensemble draws that are clipped at this plane. 0.12 means 12 of 100 draws do not pass; it is a share of draws, not a power fraction.",
    trainDeclAxes:
      "Declares that the source beam has no x–y coupling along the laboratory axes (no twist, no astigmatic rotation). Without this statement the source cannot be adopted. With it, a clearly significant cross term in the data still blocks adoption; otherwise the source is released but stays on review as an assumption.",
    trainDeclGeometry:
      "How the extra geometry errors (distance L, entry position, focal length) are drawn in the uncertainty calculation. “Mutually independent” draws them separately and lifts this block; adoption also needs the confirmation of independence from measurement error. “Dependence unspecified” allows a diagnostic run only and keeps adoption blocked.",
    trainDeclMeasurementIndependence:
      "Confirms that the errors of the optic setup do not share a cause with the errors of the camera campaign (for example not the same ruler for both). Unchecked, adoption stays blocked, even if the geometry errors are declared independent. The shared z calibration is always treated as coupled.",
    trainReviewConfirm:
      "Appears only when the result is on review. Checking it records that the shown assumptions (for example the axis declaration) and limits were read and accepted. It enables “Adopt back-calculated source”. A blocked result is not released by it.",
    trainAdoptSource:
      "Takes the source back-calculated through the optic, with its uncertainty and the declared assumptions, as the beam source of the project. Disabled while blocked or while the review confirmation is missing; the reason is shown next to the button.",
    trainAdoptMeasured:
      "Uses the beam as measured at the camera plane directly as the source, without back-calculating through the optic.",
    trainDeclDeclareAgain:
      "Unlocks the archived declarations so they can be set again. The earlier result is not changed; the new declarations lead to a new run.",
    trainRepeat:
      "A plane counts only with distinct usable observations (repeated captures at the same z). With fewer than required, the measurement scatter at this plane cannot be estimated and the result stays limited.",
    trainOptic:
      "The optic between source and camera through which the source is calculated back. A thin lens needs focal length and clear aperture; an optical file takes the surfaces from a ZMX file.",
    trainFocal:
      "Focal length of the measurement lens in mm. It enters the back-calculation directly; its uncertainty belongs to the geometry errors.",
    trainAperture:
      "Usable radius of the lens in mm, compared with the beam radius at the lens.",
    trainDistanceL:
      "Distance from the source to the optic entry in mm. Together with the entry position it fixes where the source sits in front of the optic.",
    trainEntryZ:
      "z position of the optic entry in mm, in the same z scale as the campaign table.",
    trainUncertaintyKind:
      "Distribution of this geometry error. “Fixed” assumes no error. “Unknown” counts as an unquantified source and keeps the adoption on review or blocked.",
    setupMode:
      "“Directly measured” takes the caustic itself as the source. “Measurement train” calculates back through the measurement optic to the actual source and asks for the assumptions below.",
    tableGroupInclude:
      "Includes or excludes every frame of this z group at once. Excluded frames are not observed again and do not enter the fit; frames already observed keep their observation.",
    acceptDerivedZ:
      "Confirms the suggested z values as stage positions. Check them against the real stage first.",
  },
  causticReason: (code) => CAUSTIC_REASON_EN[code] ?? code,
  fieldTitle: "FIELD MODE",
  fieldIntro:
    "Scalar field propagation on a grid — Fresnel transfer function or angular spectrum. Diffraction that Fast Mode cannot see.",
  useProjectBeam: "← USE PROJECT BEAM",
  projectBeamWord: "project beam",
  fieldSource: "SOURCE — GAUSSIAN AT WAIST",
  gridN: "GRID N×N",
  spacingDx: "SPACING dx mm",
  fieldWaist: "WAIST w0 mm",
  extentWord: "grid extent",
  extentCap: "N capped at 256 (FFT-accelerated)",
  hardAperture: "HARD APERTURE BEFORE PROPAGATION",
  apertureR: "APERTURE RADIUS mm",
  propagation: "PROPAGATION",
  distance: "DISTANCE mm",
  method: "METHOD",
  angularSpectrum: "Angular spectrum",
  runField: "Run field job",
  fieldEmptyHint: "No field result yet. “Run field job” propagates the field through the beamline and shows the input plane, the probe plane and the power at z.",
  propagating: "Propagating…",
  fieldJobNote:
    "Runs the headless field-fresnel job: power before/after, second-moment radii, sampling warnings. Full beamline field propagation lands with the Field Mode UI stage.",
  powerIn: "POWER IN",
  powerOut: "POWER OUT",
  fieldTransmission: "TRANSMISSION",
  fieldMomentRx: "MOMENT Rx",
  fieldMomentRy: "MOMENT Ry",
  crossCheck: "CROSS-CHECK — FIELD vs FAST MODE AT z = d",
  analyticNoteAp:
    "Hard aperture active — diffraction is expected to pull the field away from the paraxial envelope. That deviation is exactly what Field Mode exists to show.",
  analyticNoteOk: "Matches the Fast-Mode envelope within 2% — sampling is adequate for this distance.",
  analyticNoteBad:
    "Deviation above 2% without an aperture usually means the grid is too coarse — raise N or use “Use project beam” to auto-size dx.",
  inputPlane: "|E|² — INPUT PLANE (z = 0)",
  outputPlane: "|E|² — OUTPUT PLANE (z = d)",
  dftNote: "Unitary DFT — power is conserved in free propagation; losses only from hard apertures. sqrt-scaled colormap.",
  fieldVsWord: "field",
  vsParaxialWord: "vs paraxial",
  scalarBadge: "SCALAR · S11",
  zmxPlaceholder: "Paste a .zmx sequential file… (SURF / RADIUS / CURV / DISZ / GLAS / DIAM)",
  agfPlaceholder: "Paste an .agf catalog… (NM + CD lines)",
  modeBeamline: "Project beamline",
  modeSource: "Source playground",
  probeZ: "EVALUATION PLANE z mm",
  planesQuick: "PLANES",
  autoDx: "AUTO dx",
  probePlane: "|E|² — EVALUATION PLANE",
  powerAtZ: "POWER @ z",
  beamlineIntro:
    "Propagates the scalar field through the current beamline — lenses as paraxial phase masks, hard apertures included — and reads it out at any z plane.",
  beamlineNote:
    "Planes inside glass use the reduced optical path t/n. A plane exactly at a lens or aperture samples directly behind the element. Planes beyond the last component continue in free space.",
  crossCheckAtZ: "CROSS-CHECK — FIELD vs FAST MODE AT z",
  segmentWord: "segment",
  analyticNoteSampling:
    "SAMPLING LIMIT - the grid cannot resolve this result (see warnings below): the deviation is a grid artifact, not physics. Do not trust the field image near the focus.",
  surfacePhase: "SURFACE PHASE",
  spIdeal: "Ideal (paraxial)",
  spSag: "Real sag (TEA)",
  sagNote:
    "Real sag imprints the exact spherical surface phase of each thick lens and surface stack (thin-element approximation): sag-driven spherical aberration becomes visible. Incidence-angle aberrations are not modeled — watch the sampling warnings.",
  surfWord: "surf",
  loadFile: "LOAD FILE",
  fieldSourceMode: "FIELD SOURCE",
  modeFundamental: "Gauss",
  imgUpload: "UPLOAD — IMAGE FILE",
  imgDropHint: "Drop a .tif / .tiff / .png here (max 128 MB)",
  imgPickFile: "Pick file",
  imgPage: "PAGE",
  imgChannel: "CHANNEL",
  imgCalibration: "CALIBRATION",
  imgCalX: "µm / px X",
  imgCalY: "µm / px Y",
  imgBackground: "BACKGROUND",
  imgBgNone: "None",
  imgAuto: "Auto",
  imgAutoMode: "Auto mode",
  imgBgManualOffset: "Manual offset",
  imgBgOffsetCounts: "OFFSET counts",
  imgRoi: "ROI",
  imgRoiFull: "Full frame",
  imgRoiRect: "Rectangle",
  imgRoiAuto: "Auto",
  imgRoiNote: "Drag a new rectangle on the image, drag inside the blue box to move it, drag an edge or corner to resize, type pixel coordinates, or apply a suggestion. Full frame uses the whole image. Run analysis confirms the ROI.",
  imgRoiOutOfRange: "ROI rectangle is outside the image — please correct it.",
  imgRoiClamped: "ROI rectangle was clamped to the image.",
  imgRoiFromFit: "ROI from fit",
  imgRun: "Run analysis",
  imgBusy: "Running…",
  imgDecoding: "Decoding…",
  imgSuppressed: "suppressed",
  imgPhysical: "physical",
  imgPhysicalD4: "physical D4σ",
  imgKeyResults: "KEY RESULTS",
  imgRawRender: "RAW RENDER",
  imgNoData: "Load an image and run the analysis. The result is rendered here.",
  imgExportJson: "Export JSON",
  imgExportCsv: "Export CSV",
  imgExportPng: "Export PNG",
  imgDiagnostics: "DIAGNOSTICS",
  imgRawStats: "RAW STATISTICS",
  imgWarnings: "WARNINGS",
  imgBackgroundNoise: "BACKGROUND / NOISE",
  imgSigmaB: "sigma_B counts",
  imgScaleSource: "scale source",
  imgMedian: "median",
  imgMean: "mean",
  imgStd: "std",
  imgMad: "MAD",
  imgIqr: "IQR",
  imgFloorApplied: "floor applied",
  imgRoiStability: "ROI / STABILITY",
  imgValidVariants: "valid variants",
  imgUndeterminable: "undeterminable",
  imgHalfSpread: "D4σ HALF-SPREAD",
  imgMomentsProfiles: "MOMENTS / PROFILES",
  imgStageB: "RELEASED (stage B)",
  imgD4Sigma: "D4σ (ellipse)",
  imgCentroid: "centroid",
  imgTheta: "theta",
  imgEllipticity: "ellipticity",
  imgEllipticityPhysical: "ellipticity (physical)",
  imgFitWidth: "fit width 4σ",
  imgStageA: "ROI MOMENTS (stage A)",
  imgProfilesCut: "CUT PROFILES",
  imgFitsResiduals: "FITS / RESIDUALS",
  imgFitStatus: "FIT STATUS",
  imgResidualRms: "residual rms",
  imgResidualMax: "residual max abs",
  imgResidualSigma: "residual sigma",
  imgResidualNrmse: "NRMSE",
  imgResidualRmsSigma: "RMS / sigma_B",
  imgResidualMode: "Residual normalization",
  imgResidualModeCounts: "Counts",
  imgResidualModePercentPeak: "% peak",
  imgResidualModeSigma: "sigma_B",
  imgResidualModePercentPeakUnavailable: "% peak requires a finite, positive Gaussian fitted amplitude.",
  imgResidualModeSigmaNoSigma: "sigma_B normalization requires sigma_B > 0.",
  imgResidualModeSigmaZero: "sigma_B normalization is unavailable when the noise scale source is zero.",
  imgResidualModeSigmaFloor: "sigma_B normalization is unavailable when a noise floor was applied.",
  imgResidualBlockHint:
    "Map cells are block means. For b > 1, |R/sigma_B| approximately 1 is only a noise-level approximation; edge blocks and correlated residuals can differ.",
  imgResidualScale: "shared residual scale S",
  imgResidualMaxAbs: "max |R|",
  imgResidualMaxDisplayBlocks: "max |R| (display blocks)",
  imgResidualManualScale: "manual S",
  imgResidualAutoScale: "automatic",
  imgResidualGaussMap: "Gaussian residual",
  imgResidualSuperMap: "super-Gaussian residual",
  imgResidualSuperUnavailable: "Super-Gaussian residual views require a converged fit.",
  imgResidualHistogram: "RESIDUAL HISTOGRAM",
  imgHistogramUnderflow: "underflow",
  imgHistogramOverflow: "overflow",
  imgSkewness: "skewness",
  imgExcessKurtosis: "excess kurtosis",
  imgFiniteCount: "finite count",
  imgFullResRoi: "full-resolution finite ROI",
  imgModelComparison: "MODEL COMPARISON",
  imgGaussianDescription: "n near 1: the Gaussian describes the beam.",
  imgFlatTopDescription: "n clearly above 1: flat-top character.",
  imgExponentBoundaryDescription: "n is at its fit boundary; no interpretation is shown.",
  imgExponentNoInterpretation: "n lies between the interpretation ranges; no interpretation is shown.",
  imgQualityBox: "QUALITY / CONFIDENCE",
  imgQualityStability: "ROI stability",
  imgGeometryReleasable: "fit geometry releasable",
  imgMomentSuppression: "moment release",
  imgWidthFwhm: "FWHM width",
  imgWidth1e2: "1/e² width",
  imgYes: "yes",
  imgNo: "no",
  imgPass: "pass",
  imgFail: "fail",
  imgPeakToBackground: "peak / sigma_B",
  imgSize: "size",
  imgDtype: "data type",
  imgMin: "min",
  imgMax: "max",
  imgDynamicRange: "dynamic range",
  imgSaturated: "saturated",
  imgClippingSuspect: "clipping suspect",
  imgHotPixels: "hot-pixel candidates",
  imgZeros: "zeros",
  imgNegatives: "negatives",
  imgNonFinite: "non-finite",
  imgEdgeTouch: "edge touch",
  imgLocalMaxima: "local maxima",
  imgHistogram: "HISTOGRAM",
  imgFitParams: "GAUSS 2D PARAMETERS",
  imgAmplitude: "amplitude",
  imgFitBackground: "fit background",
  imgSigmaMajor: "sigma major",
  imgSigmaMinor: "sigma minor",
  imgSuperGaussN: "super-Gauss n",
  imgIterations: "iterations",
  imgCutX: "cut X",
  imgCutY: "cut Y",
  imgProjX: "projection X",
  imgProjY: "projection Y",
  imgAxisMajor: "major axis",
  imgAxisMinor: "minor axis",
  imgMajor: "major",
  imgMinor: "minor",
  imgLongAxis: "major axis",
  imgShortAxis: "minor axis",
  imgResidualMap: "RESIDUAL MAP",
  imgAperture: "RELEASE GATES",
  imgGateFit: "fit converged",
  imgGateAmplitude: "amplitude positive",
  imgGateResidual: "residual",
  imgGateClip: "check ellipse inside the ROI",
  imgGateAlpha: "alpha consistency",
  imgGateMultiPeak: "single peak",
  imgPedestal: "pedestal hint",
  imgAbsorbedPower: "absorbed-power flag",
  imgAlphaUsed: "alpha used",
  imgWidthScatter: "width scatter",
  imgPartialSweep: "partial sweep",
  imgFullFrame: "full frame",
  imgClamped: "clamped",
  imgRoiSource: "ROI source",
  imgRoiSourceInput: "rectangle",
  imgRoiSourceFull: "full frame",
  imgRoiSourceAuto: "automatic",
  imgDisplayNote:
    "Display-only: linear contrast of the visible pixels and a close-up of a compact spot. Not a calibrated intensity scale. A 4σ ellipse encloses about 86 percent of a Gaussian's power; the stretch still shows the fainter tails. The dashed orange overlay is the fit ellipse, not the ROI.",
  imgSpotCloseup: "spot close-up",
  imgViewFull: "full frame",
  imgViewForcedBgDraw: "Full-frame view is required while drawing background rectangles.",
  imgColorMap: "Color map",
  imgColorMapGray: "Grayscale",
  imgColorMapTurbo: "Turbo",
  imgColorMapViridis: "Viridis",
  imgCountsUnit: "counts",
  imgLegendFit: "fit 4σ ellipse",
  imgLegendRoi: "ROI rectangle",
  imgRoiFullFrameNote: "ROI = full frame",
  imgLegendSuggestion: "suggested ROI",
  imgRoiOutsideCrop: "ROI is outside this close-up — switch to full frame to see it.",
  imgEllipsePowerNote: "4σ ellipse: about 86 percent of Gaussian power; stretch shows fainter tails.",
  imgCausticHandoffNote: ({ zMm, status }) =>
    `Opened from the caustic campaign (z = ${zMm} mm, plane ${status}). The three camera statements below are campaign context — this tab measures the frame on its own and does not take them as inputs.`,
  imgCausticHandoffD4: ({ d4SigmaXmm, d4SigmaYmm }) =>
    `Campaign D4σ ${d4SigmaXmm} × ${d4SigmaYmm} mm (comparison — this tab measures the frame again).`,
  imgCloseupRoiNote:
    "This close-up is about three times the D4σ diameter. Switch to full frame to see the blue ROI rectangle. The orange dashed ellipse is the fit, not a clip of the beam.",
  imgCloseupFallbackNote:
    "This close-up is a window of about 0.6 times the shorter frame side (at least 96 px), not three D4σ diameters. Switch to full frame to see the blue ROI rectangle. The orange dashed ellipse is the fit, not a clip of the beam.",
  imgCloseupFixedNote:
    "This close-up is a 96 px window around the spot, not three D4σ diameters. Switch to full frame to see the blue ROI rectangle. The orange dashed ellipse is the fit, not a clip of the beam.",
  imgAnisoPxNote: "anisotropic pixels not directly convertible",
  imgSigmaBUnmeasurable: "sigma_B not measurable",
  imgPhysicalFromFit: "from fit (stage B suppressed)",
  imgUngatedHint: "guideline value - no gate check of its own",
  imgUngatedInfo:
    "Only D4σ passes the release checks. The 1/e2 and FWHM values are profile-cut widths, and the fit 4-sigma value is a model width. When D4σ is suppressed, these values rest on the unreleased fit and are shown for orientation only. The D4σ release checks cover fit convergence, non-positive amplitude, residual ceiling, the ellipse/ROI clipping gate, alpha consistency, multi-peak, and coverage.",
  imgResidualRoiLabel: (width, height) => `RESIDUAL MAP — ROI ${width}×${height} px`,
  imgResidualWindowLabel: (width, height) => `RESIDUAL MAP — ${width}×${height} px`,
  imgWarningTitle: (code) => IMAGE_WARNING_TITLE_EN[code] ?? code,
  warningDescription: (code, fallback) => WARNING_DESCRIPTION_EN[code as SimulationWarningCode] ?? fallback,
  imgValid: "valid",
  imgPeak: "peak",
  imgEncircled: "encircled power radii",
  imgModelCompare: "model RMS reduction",
  imgSampleCount: "samples",
  imgScaleMad: "MAD",
  imgScaleIqr: "IQR",
  imgScaleFloor: "floor",
  imgScaleZero: "zero",
  imgReasonFitNotConverged: "fit did not converge",
  imgReasonNonpositiveAmplitude: "non-positive amplitude",
  imgReasonResidualHigh: "residual too high",
  imgReasonApertureClipped: "ellipse clipped by the ROI",
  imgReasonCoverageInsufficient: "aperture partly without data",
  imgReasonAlphaInconsistent: "alpha-consistency gate",
  imgReasonMultiPeak: "multiple peaks",
  imgStatusConverged: "converged",
  imgStatusMaxIterations: "iteration limit",
  imgStatusTimeBudget: "time budget exceeded",
  imgStatusSingular: "singular normal equations",
  imgStatusInvalidStart: "invalid start",
  imgWidthLowSignal: "low signal",
  imgWidthNonpositivePeak: "non-positive peak",
  imgWidthGap: "gap in the profile",
  imgMomentNonfinite: "non-finite aggregate",
  imgMomentNonpositiveSum: "non-positive sum",
  imgMomentBackgroundDominated: "background-dominated",
  imgMomentIndefinite: "indefinite covariance",
  imgMomentZeroCovariance: "zero covariance",
  imgAmbiguous: "ambiguous",
  imgGauss2d: "Gauss 2D",
  imgSuperGauss2d: "super-Gauss 2D",
  imgBgDarkFrame: "Dark frame",
  imgBgRectMedian: "Rectangle median",
  imgBgRobustPlane: "Robust plane",
  imgRectAdd: "Add rectangle",
  imgRectRemove: "Remove",
  imgRectCorners: "Corner preset",
  imgRectEditor: "RECTANGLES",
  imgRectHint: "Place rectangles on empty background, not on the beam. The corner preset fills four edge patches.",
  imgRectX0: "x0",
  imgRectY0: "y0",
  imgRectW: "w",
  imgRectH: "h",
  imgBgPickDark: "Pick dark frame",
  imgBgDarkLoaded: (name, width, height, dtype) => `Loaded: ${name} · ${width}×${height} · ${dtype}`,
  imgSuggestedRoi: "Suggested ROI",
  imgApplySuggestion: "Apply suggestion",
  imgSuggestionClamped: "Clamped to the image frame.",
  imgSuggestionNoiseDominated:
    "Noise-dominated: the mask covers much of the frame under a non-measured noise scale — verify before applying.",
  imgSettingsReset: "Analysis settings were reset for the new image (display preferences kept).",
  imgSettingsAdjusted: "Settings were adjusted to the new image size.",
  imgSettingsDarkDtypeChanged: "The dark frame was removed because the image data type changed.",
  imgBgAutoRobustPlane: "Auto background: robust plane over corner references.",
  imgBgAutoNone: "Auto background: no background correction was applied.",
  imgAutoRoi: (x0, y0, width, height) => `Auto ROI: ${x0},${y0},${width} × ${height}`,
  imgAutoRoiNoSuggestion: "Auto ROI: no suggestion — full frame was analyzed.",
  imgSymmetry: "SYMMETRY",
  imgRotationAsymmetry: "rotation asymmetry",
  imgAxialAsymmetryX: "axial asymmetry X",
  imgAxialAsymmetryY: "axial asymmetry Y",
  imgAlphaThreshold: "alpha threshold",
  imgMcRealizationCount: "MC realizations",
  imgMultiPeakThreshold: "multi-peak threshold",
  imgProfilePlot: "PROFILE PLOT",
  imgProfileMeasured: "measured",
  imgProfileGaussModel: "Gauss fit model",
  imgProfileSuperModel: "Super-Gauss fit model",
  imgProfileFwhmMark: "FWHM crossings",
  imgProfileE2Mark: "1/e² crossings",
  imgProfilePositionPx: "position — px",
  imgProfilePositionUm: "position — µm",
  imgProfileIntensity: "intensity — counts",
  imgProfileExportPng: "Plot PNG",
  imgProfileMissing: "This profile was not released for the current run.",
  imgProfileNoModel: "No fit model drawn: the fit produced no parameters for this line.",
  imgProfileResidualLane: "RESIDUAL LANE",
  imgProfileResidualIntensity: "residual — counts",
  imgProfileProjectionNote:
    "A projection is a sum over the ROI, so the model line is the analytic marginal of the fitted 2D Gauss (sigma from the covariance) plus the summed background.",
  imgProfileAxisNote: "Position is the signed distance from the profile center along the profile direction.",
  imgSuggestionCalloutTighter: "This run suggests a tighter ROI — apply it and analyze again.",
  imgSuggestionCalloutWider: "This run suggests a wider ROI — apply it and analyze again.",
  imgSuggestionCalloutShifted: "This run suggests a differently placed ROI — apply it and analyze again.",
  imgSuggestionCalloutNumbers: (width, height, x0, y0, analyzedWidth, analyzedHeight, areaPercent) =>
    `Proposal ${width}×${height} px at x0 ${x0}, y0 ${y0} · area ${areaPercent} versus the analyzed ${analyzedWidth}×${analyzedHeight} px.`,
  imgSuggestionCalloutWhy:
    "The proposal is iterative — each run recomputes it from that run's corrected image and noise scale, so it can refine after an applied change.",
  imgApplySuggestionRun: "Apply and analyze again",
  imgRoiFitNotNarrowed: "Profile is not Gaussian — the ROI is not narrowed further.",
  imgDrawTargetRoi: "Measurement ROI",
  imgDrawTargetBgRect: "Background rectangle",
  imgLegendBgRect: "background rectangle",
  imgBgDarkDimMismatch: (darkWidth, darkHeight, imageWidth, imageHeight) =>
    `Dark frame dimensions ${darkWidth}×${darkHeight} do not match image dimensions ${imageWidth}×${imageHeight}.`,
  imgBgDarkDecodeFailed: "The dark frame file could not be read.",
  imgBgDarkDtypeMismatch: (darkDtype, imageDtype) =>
    `Dark frame data type ${darkDtype} does not match image data type ${imageDtype}.`,
};

const de: Strings = {
  tabBeamline: "Strahlengang",
  tabOptimizer: "Optimierer",
  tabImport: "Import",
  tabFit: "Strahl-Fit",
  tabField: "Feld",
  tabAnalyzer: "Bildanalyse",
  tabCaustic: "Kaustik",
  guideLink: "Anleitung",
  guideTooltip: "ModeForge-Dokumentation und Anleitung öffnen",
  importJson: "JSON-Import",
  exportJson: "JSON-Export",
  preset: "VORLAGE",
  beam: "STRAHL",
  gaussian: "Gauß",
  elliptical: "Elliptisch",
  moment: "Moment",
  wavelength: "WELLENLÄNGE",
  power: "LEISTUNG",
  waistW0: "TAILLE w0",
  waistPos: "TAILLENPOS. z0",
  xAxis: "X-ACHSE",
  yAxis: "Y-ACHSE",
  momentNote: "Zweite-Momente-Strahl: D4σ-Durchmesser an der Taille + M² je Achse.",
  modeHelper: "MODEN → M²-HELFER",
  applyM2: "Als Strahl-M² übernehmen",
  modeNote: "Ideale HG/LG-Modenordnung setzt das Envelope-M². Für ECHTE Moden-Felder im Feld-Modus die FELD-QUELLE auf HG/LG stellen.",
  invalidOrder: "ungültige Ordnung",
  bothAxesWord: "(beide Achsen)",
  pulse: "PULS",
  ePulse: "E / Puls",
  pRate: "P̄ + Rate",
  pulseEnergy: "PULSENERGIE",
  avgPower: "MITTL. LEISTUNG",
  repRate: "REP-RATE",
  durFwhm: "DAUER FWHM",
  shape: "FORM",
  rect: "Rechteck",
  widthBasis: "BREITEN-ANZEIGEBASIS",
  b1e2: "1/e²-Radius w",
  bFwhm: "FWHM-Durchmesser",
  bFwhmGaussEquiv: "Gaußäquivalente FWHM",
  basisLabelFwhmGaussEquiv: "Gaußäquivalente FWHM ⌀",
  bD4: "D4σ-Durchmesser",
  bRms: "rms-Radius",
  basisNote: "Wirkt auf die Ergebnistabellen. Der Plot bleibt im 1/e²-Radius.",
  trainCardTitle: "MESSSTRECKE — RÜCKRECHNUNG AUF DIE QUELLE",
  trainSetupLabel: "Aufbau",
  trainSetupDirect: "Direkt gemessen",
  trainSetupTrain: "Messstrecke (Rückrechnung auf die Quelle)",
  trainOpticType: "Messoptik",
  trainOpticThinLens: "Dünne Linse",
  trainOpticFile: "Optik-Datei (ZMX)",
  trainFocalLength: "Brennweite f",
  trainClearApertureRadius: "Freie Öffnung (Radius)",
  trainSourceToEntry: "Abstand Quelle–Optik L",
  trainEntryZ: "Bildseitige Eintrittsposition",
  trainUncertainty: "Unsicherheit",
  trainDistFixed: "Fest (keine Unsicherheit)",
  trainDistNormal: "Normal (σ)",
  trainDistRectangular: "Rechteck (Halbbreite)",
  trainDistTriangular: "Dreieck (Halbbreite)",
  trainDistUnknown: "Unbekannt",
  trainColMeasured: "Am Messort",
  trainColSourceRecovered: "An der Quelle (zurückgerechnet)",
  trainColSourceAdopted: "An der Quelle (übernommen)",
  trainAdoptSource: "Rückgerechnete Quelle übernehmen",
  trainAdoptMeasured: "An der Messebene übernehmen",
  trainAdopted: "Als Quelle übernommen",
  trainOpenBeamline: "Im Strahlengang öffnen",
  trainReviewConfirm: "Ich bestätige die angezeigten Annahmen und Grenzen für diese Quellenübernahme.",
  trainV2Label: "Abbildungsmaßstab V²",
  trainWaistSpreadLabel: "Nichtlineare Taillenstreuung",
  trainPosSpreadLabel: "Lageband",
  trainNeededEntryZLabel: "Erforderliche Positionsschranke (1 % w₀)",
  trainFocalProbeLabel: "Brennpunktprobe",
  trainFocalAdviceLabel: "Brennweiten-Empfehlung",
  trainBeamQualityFactor: "M²-Wert",
  trainRecoveryUnavailable: "Rückrechnung nicht verfügbar.",
  trainProbeLabel: "Empfindlichkeitssonde",
  trainFocalAdviceLine: ({ suggestedFocalMm, currentFocalMm, suggestedToleranceUm, currentToleranceUm }) =>
    `f = ${suggestedFocalMm} mm statt ${currentFocalMm} mm: Toleranz ±${suggestedToleranceUm} µm statt ±${currentToleranceUm} µm`,
  trainLoadZmx: "ZMX laden…",
  trainFormError: (key) => TRAIN_FORM_ERROR_DE[key] ?? key,
  trainReason: (code) => TRAIN_REASON_DE[code] ?? code,
  trainDiagnoseInvalid: "Die Messstrecke ist unvollständig. Die unten genannten Eingaben korrigieren, bevor die Diagnose rechnet.",
  trainNoFitYet: "Zuerst die Kampagne fitten. Ohne Fit gibt es nichts zurückzurechnen.",
  trainCylinderRefused: "Zylindrische Messoptiken werden in dieser Fassung abgewiesen, achsenparallele eingeschlossen. Zurückgerechnet werden kann nur eine rotationssymmetrische dünne Linse oder Dateioptik.",
  trainZmxRefused: (detail) => `Die Optik-Datei wurde nicht übernommen: ${detail}`,
  trainZmxLoaded: (name) => `Optik-Datei geladen: ${name}`,
  trainSetupChanged: "Die Messstrecke wurde geändert. Die Rückrechnung wurde verworfen; Messfit, Messarchiv und die Hülle der aktuellen Quelle bleiben unberührt.",
  trainSourceAdoptedNote: "Die rückgerechnete Quelle wurde übernommen. Die Messoptik ist kein Teil des Strahlengangs.",
  trainMeasuredAdoptedNote: "Der Strahl wurde an der Messebene übernommen. Er wurde nicht durch die Messoptik zurückgerechnet.",
  trainWavelengthChangeNotice: "Die Quellenwellenlänge ändert sich. Die im aktuellen Strahlengang gespeicherten Brechzahlen prüfen.",
  trainSourceRefusedNote: (reasons) => `Die Quelle wurde nicht übernommen. Weder Strahl noch Strahlengang wurden verändert. Gründe: ${reasons}`,
  trainMeasuredChoiceQuestion: "Diese Datei trägt keine freigegebene Rückrechnung. Den Strahl stattdessen an der Messebene übernehmen? Er wurde nicht durch die Messoptik zurückgerechnet.",
  trainLegacyBundleNote: "Diese Datei trägt keine Messstrecke. Für sie wird keine angenommen.",
  trainLoadSourceFromFile: "Quelle aus Datei laden…",
  trainNoticesTitle: "Hinweise zur Messstrecke",
  trainSeverityInfo: "Hinweis",
  trainSeverityWarning: "Warnung",
  trainSeverityError: "Fehler",
  trainDeclAxesLabel: "Achsenannahme",
  trainDeclAxesUnconfirmed: "Entkopplung nicht bestätigt",
  trainDeclAxesStatement: "Ich erkläre das Quellenmodell entlang der Laborachsen für entkoppelt.",
  trainDeclAxesHelp: "Null-Kompatibilität beweist keine Entkopplung. Die Übernahme bleibt auf diese Annahme bedingt.",
  trainDeclGeometryLabel: "Zusätzliche Geometriefehler",
  trainDeclGeometryIndependent: "untereinander unabhängig",
  trainDeclGeometryUnspecified: "Abhängigkeit nicht festgelegt",
  trainDeclGeometryJointNormalArchived: "gemeinsam normalverteilt (archivierte Matrix)",
  trainDeclMeasurementIndependence:
    "Ich bestätige die Unabhängigkeit der zusätzlichen Geometriefehler vom Messfehler. Die gemeinsame z-Kalibrierung bleibt gekoppelt.",
  trainDeclArchivedTitle: "Archivierte Erklärungen",
  trainDeclDeclareAgain: "Erklärungen neu festlegen",
  trainRepeatLine: ({ zMm, distinct, required }) =>
    `Ebene ${zMm} mm: ${distinct} unterschiedliche nutzbare Beobachtungen; mindestens ${required} erforderlich.`,
  designNote: "Design-Prototyp — jeder Wert stammt aus dem Headless-Core-Ergebnis. Die UI rechnet keine Physik.",
  plotTitle: "STRAHL-ENVELOPE — 1/e²-RADIUS über z",
  simFailed: "Eingabe vom Core-Validator abgelehnt",
  simFailedSub: "Die genauen Fehler stehen im Warnungen-Panel.",
  beamlineTitle: "STRAHLENGANG",
  compsWord: "Komponenten",
  addFree: "+ FREISTRECKE",
  addThin: "+ DÜNNE LINSE",
  addThick: "+ DICKE LINSE",
  addCyl: "+ ZYL. LINSE",
  addSlab: "+ PLATTE",
  addAperture: "+ BLENDE",
  source: "QUELLE",
  duplicate: "Duplizieren",
  del: "Löschen",
  positionZ: "POSITION z mm",
  lengthMm: "LÄNGE mm",
  focalMm: "BRENNWEITE mm",
  axis: "AKTIVE ACHSE",
  thickness: "DICKE mm",
  refIndex: "BRECHZAHL n",
  kindFree: "FREISTRECKE",
  kindThin: "DÜNNE LINSE",
  kindCyl: "ZYLINDERLINSE",
  kindSlab: "PLATTE / FENSTER",
  kindThick: "DICKE SPHÄR. LINSE",
  kindAperture: "BLENDE / IRIS",
  outputWaist: "AUSGANGS-TAILLE",
  zWaist: "z Taille",
  thetaHalf: "θ halb",
  pulseExit: "PULS — AN DER AUSTRITTSEBENE",
  rPulseEnergy: "Pulsenergie",
  peakPower: "Spitzenleistung",
  peakFluence: "Spitzenfluenz",
  peakIntensity: "Spitzenintensität",
  pulseNote: "Räumlicher Gauß-Peak an der Endebene",
  shapeNoteGauss: "Gauß-Formfaktor",
  shapeNoteSech: "sech²-Formfaktor",
  shapeNoteRect: "Rechteck-Formfaktor",
  warnings: "WARNUNGEN",
  components: "KOMPONENTEN",
  apMargin: "Apertur-Reserve",
  fastNote: "Fast Mode — paraxiale ABCD-Rechnung. Dicke Linsen und Flächenstapel paraxial; Aberrationen werden nicht modelliert.",
  projectJson: "Projekt-JSON",
  export: "Export",
  import: "Import",
  copyBtn: "In die Zwischenablage",
  copiedBtn: "Kopiert ✓",
  download: ".modeforge.json herunterladen",
  validateLoad: "Validieren & Projekt laden",
  pastePlaceholder: "ModeForgeProject-JSON einfügen…",
  presetFocus: "Dicklinsen-Fokus",
  presetFocusDesc: "1064 nm · gepulst · Fluenz im Fokus",
  presetTele: "Zweilinsen-Teleskop",
  presetTeleDesc: "780 nm · 2×-Aufweiter · Clipping-Check",
  presetAstig: "Astigmatische Diode",
  presetAstigDesc: "405 nm · x/y getrennt · Zylinderlinse",
  optTitle: "ZWEILINSEN-TELESKOP-OPTIMIERER",
  optIntro: "Nutzt den aktuellen Projektstrahl. Gittersuche über Linsenpaare und Positionen, sortiert nach Ziel-Abweichung.",
  lensCandidates: "LINSEN-KANDIDATEN",
  addLens: "+ LINSE",
  searchGrid: "POSITIONS-SUCHGITTER",
  candWord: "Kandidaten-Layouts",
  target: "ZIEL",
  targetPlane: "ZIELEBENE z mm",
  radiusAtTarget: "RADIUS @ ZIEL mm",
  targetWaistR: "TAILLENRADIUS mm",
  targetWaistZ: "TAILLENPOS. z mm",
  targetNote: "Leer = ungenutzt. Mindestens ein Ziel ist nötig; den Rest erzwingt der Core-Validator.",
  constraints: "RANDBEDINGUNGEN",
  minSep: "MIN. ABSTAND mm",
  apMarginMin: "AP-RESERVE ≥",
  maxResults: "MAX. ERGEBNISSE",
  sensitivity: "SENSITIVITÄTSANALYSE",
  sensShift: "± VERSATZ mm",
  sensF: "± f mm",
  sensM2: "± M²",
  optPulseLabel: "Puls-Randbedingungen einbeziehen (nutzt das Puls-Panel)",
  runOpt: "Optimierer starten",
  searching: "Suche…",
  thRank: "RANG",
  thLayout: "LAYOUT",
  thRadius: "RADIUS @ ZIEL",
  thMismatch: "ABWEICHUNG",
  thWaist: "TAILLE",
  thSens: "SENS ΔR",
  sendToBeamline: "In den Strahlengang →",
  optEmptyText: "Keine Lösung erfüllt die Randbedingungen — Gitter erweitern oder Apertur-Reserve lockern.",
  optFootnote:
    "Gittersuche über Dünnlinsen-Paare · sortiert nach relativer Abweichung · Sensitivität rechnet den Core mit verschobenen Parametern erneut.",
  targetWord: "Ziel",
  achievedWord: "erreicht",
  atZWord: "bei z",
  sensWord: "Sensitivität",
  shiftWord: "Versatz",
  notRequested: "Sensitivität: nicht angefordert",
  zmxTitle: "ZMX-SYSTEMDATEN (SEQUENZIELL)",
  sampleSinglet: "BEISPIEL: SINGLETT",
  sampleUnknown: "BEISPIEL: UNBEK. GLAS",
  lambdaForN: "λ FÜR n",
  parseRx: "Systemdaten einlesen",
  importBlocked: "IMPORT BLOCKIERT — UNAUFGELÖSTE MATERIALIEN",
  importBlockedNote:
    "Rechts einen AGF-Katalog laden, der diese Gläser definiert, in den Resolver übernehmen und erneut parsen. Keine stillen Ersatz-Brechzahlen.",
  surfaceStack: "FLÄCHENSTAPEL",
  addToBeamline: "In den Strahlengang →",
  thSurfR: "R mm",
  thSurfT: "t DANACH mm",
  thSurfMat: "MATERIAL",
  thSurfAp: "AP mm",
  agfTitle: "AGF-GLASKATALOG",
  sampleCatalog: "BEISPIELKATALOG",
  parseCatalog: "Katalog parsen",
  materials: "MATERIALIEN",
  adopt: "Im Material-Resolver verwenden",
  resolverActive: "Resolver aktiv",
  sessionWord: (n) => `${n} Sitzungs-Material${n === 1 ? "" : "ien"} im Resolver aktiv`,
  importNote:
    "Materialien ohne CD-Koeffizienten importieren als konstantes n und tragen DISPERSION_UNAVAILABLE-Warnungen. Unbekannte ZMX-Gläser blockieren den Import, bis ein Katalog sie auflöst — keine stillen Brechzahl-Schätzungen.",
  fitTitle: "MESSSTRAHL-FIT",
  fitIntro: "z/Breite-Paare aus dem Strahlprofiler einfügen. Least-Squares-Fit von w²(z) liefert Taille, Position, Divergenz und M². Für gegatete Bildstapel den Kaustik-Tab nutzen.",
  sampleCaustic: "BEISPIEL: KAUSTIK-SCAN",
  pointsWord: "Punkte geparst",
  widthColBasis: "BASIS DER BREITEN-SPALTE",
  wavelengthUm: "WELLENLÄNGE",
  runFit: "Strahl fitten",
  fitW0: "TAILLE w0",
  fitZ0: "TAILLENPOS. z0",
  fitTheta: "θ HALBWINKEL",
  fitRms: "RESIDUUM RMS",
  fitMaxRes: "MAX. REL. RESIDUUM",
  causticTitle: "Legacy-Kaustik (CSV, ohne Gates)",
  measured: "gemessen",
  fitCurve: "Fit w(z)",
  useAsBeam: "Als Strahl-Eingabe →",
  fitNote: "Quadratischer Least-Squares-Fit auf w²(z) · M² unter 1 oder Residuen über 2 % erzeugen Core-Warnungen. Für Bildstapel den Kaustik-Tab nutzen.",
  causticTabTitle: "Kaustik-Messung",
  causticHeaderBadge: "KAUSTIK · GEMESSEN",
  modeBadgeFast: "FAST MODE · PARAXIAL",
  modeBadgeField: "FELD-JOB · SKALARE DFT",
  modeBadgeImage: "BILD · ROH-DARSTELLUNG",
  causticIntro: "Kamerabilder einer z-Serie laden, beobachten, fitten — Ergebnis: Taille, z-Lage und M² je Achse.",
  causticDisplayBasisNote: "Dieser Tab beschriftet Breiten als D4σ (2σ). Der Strahlengang-Plot bleibt bei der gewählten Gauß-Anzeigebasis (1/e², FWHM, D4σ, rms) — eine dokumentierte Konvention, kein Re-Fit.",
  causticPickFiles: "Kampagnendateien wählen",
  causticObserve: "Frames beobachten",
  causticFit: "Kampagne fitten",
  causticAbort: "Abbrechen",
  causticAdoptSource: "Als Messquelle übernehmen",
  causticAdopted: "Übernommen",
  causticHandoffDone: "Messquelle übernommen — Strahlengang öffnen",
  causticHandoffOpenBeamline: "Strahlengang öffnen",
  causticHandoffAuto: "Übernahme möglich: beide Achsen bereit, Unsicherheit vollständig.",
  causticHandoffReview: "Übernahme braucht Bestätigung: eine Achse oder die Unsicherheit steht auf prüfen.",
  causticHandoffBlocked: "Übernahme gesperrt: eine Achse oder die Unsicherheit ist gesperrt.",
  causticHandoffIdle: "Nach dem Fit kann das Ergebnis als Messquelle in den Strahlengang übernommen werden.",
  causticReviewConfirm: "Ich bestätige die dokumentierte Freigabe, damit das Ergebnis trotz „prüfen“ übernommen werden kann.",
  causticDiscardedNote: (n) =>
    n === 1
      ? "Kameraangaben geändert — 1 Auswertung verworfen. Erneut beobachten."
      : `Kameraangaben geändert — ${n} Auswertungen verworfen. Erneut beobachten.`,
  causticDiscardConfirm: ({ label, from, to, count }) =>
    `${label}: ${from} → ${to}. Damit werden ${count} ${count === 1 ? "Bildauswertung" : "Bildauswertungen"} und der daraus gerechnete Fit verworfen. Fortfahren?`,
  causticDiscardedTitle: "Auswertungen verworfen",
  causticRunningTitle: "Läuft",
  causticRunningAbort: "Lauf abbrechen",
  optInvalidNumber: ({ label, raw }) => `${label}: „${raw}“ ist keine Zahl. Bitte mit Dezimalpunkt eingeben, zum Beispiel 1.5.`,
  homeTooltip: "Startseite / Übersicht",
  causticGroupIdLabel: "Gruppenkennung",
  causticActionsTitle: "Kampagnen-Aktionen",
  causticOverride: "Override…",
  causticOverrideTitle: "Gesperrte Ebene auf „prüfen“ anheben",
  causticOverrideHint: "Ein Grund ist Pflicht. Die Messdaten und die Prüfsumme bleiben unverändert; nur der Status wird angehoben.",
  causticOverridePlaceholder: "Grund für den Override",
  causticOverrideApply: "Override anwenden",
  causticOverrideCancel: "Abbrechen",
  causticBundleExport: "Bundle exportieren",
  causticBundleImport: "Bundle importieren",
  causticBundleSaved: (stream) => (stream ? "Bundle gespeichert (Stream)." : "Bundle gespeichert."),
  causticBundleImported: "Bundle importiert.",
  causticBundleTrainNotRestored:
    "Das Bundle enthält eine Messstrecke, sie wurde aber nicht wiederhergestellt: Sie ist nicht an die importierte Kampagne gebunden, oder die Karte kann sie nicht unverändert angeben.",
  causticCampaignTable: "Kampagnentabelle",
  causticCampaignEmpty: "Noch keine Frames — TIFF/PNG-Dateien zum Preflight wählen.",
  causticColFile: "Datei",
  causticColPage: "Seite",
  causticColGroup: "Gruppe",
  causticColBackground: "Hintergrund (Zählwerte)",
  causticGroupOrdinal: (n) => `Gruppe ${n}`,
  causticColStatus: "Status",
  causticColComponent: "Komponente",
  causticColPlane: "Ebene",
  causticPlanes: "Ebenen",
  causticPlanesEmpty: "Frames beobachten, um Status und Gründe zu listen.",
  causticSelect: "Wählen",
  causticTableZGroup: "z-Gruppe",
  causticTableIncludeAll: "Alle auswählen",
  causticTableIncludeNone: "Alle abwählen",
  causticTableGroupIncludeAll: "Gruppe auswählen",
  causticTableGroupIncludeNone: "Gruppe abwählen",
  causticTableGroupAdoptOmeZ: "z aus Datei-Metadaten übernehmen",
  causticTableUnassignedGroup: "ohne z",
  causticTableZMissing: "z —",
  causticTableReasonsMore: (n) => `+${n}`,
  causticTableSingleFileHead: (fileName, frames) => `${fileName} · ${frames} Frames`,
  causticTableMultiFileHead: (fileCount, frames) => `${fileCount} Dateien · ${frames} Frames`,
  causticTableCaption: ({ pageIndex, zText, repeat, fileName }) => {
    const parts: string[] = [];
    if (fileName) parts.push(fileName);
    parts.push(`Seite ${pageIndex}`);
    parts.push(zText);
    if (repeat && repeat.total > 1) parts.push(`Wiederholung ${repeat.index}/${repeat.total}`);
    return parts.join(" · ");
  },
  causticTablePageTooltip: (page, ifd) => `Seite ${page} (IFD ${ifd})`,
  causticFitView: "Fit — D4σ gegen z",
  causticFitLabelW0: "w0",
  causticFitLabelZ0: "Taillenlage z₀",
  causticFitLabelZR: "Rayleigh-Länge zᵣ",
  causticViewerView: "Ansehen",
  causticViewerPrev: "Vorherige Ebene",
  causticViewerNext: "Nächste Ebene",
  causticViewerClose: "Viewer schließen",
  causticViewerKeysHint: "Pfeiltasten wechseln die Ebene. B schaltet für die Anzeige zwischen Roh und hintergrundkorrigiert.",
  causticViewerScaleHint:
    "Roh zeigt das Kamerabild, Korrigiert das Bild nach Abzug der Hintergrundebene — beide mit derselben Intensitätsskala.",
  causticViewerColorBarBackground: (level) => `Hintergrund ${level}`,
  causticViewerBgRectsOutside: "Eckrechtecke außerhalb des Ausschnitts — gesamtes Bild zeigen.",
  causticViewerSweepStable: (expansions) => `ROI ${expansions}: Breite stabil`,
  causticViewerLoading: "Dieser Frame wird dekodiert…",
  causticViewerOpenAnalyzer: "In der Bildanalyse öffnen",
  causticViewerDisplayNote:
    "Nur Anzeige: linearer Kontrast der sichtbaren Pixel. Keine kalibrierte Intensitätsskala. Die grüne Überlagerung ist die Kampagnen-D4σ entlang der Laborachsen, keine gefittete Ellipse. Eine 4σ-Ellipse schließt etwa 86 Prozent der Leistung einer Gauß-Verteilung ein; die Kontrastspreizung macht die schwächeren Flügel trotzdem sichtbar.",
  causticViewerRaw: "Roh",
  causticViewerCorrected: "Korrigiert",
  causticViewerShowBgRects: "Eckrechtecke zeigen",
  causticViewerBackgroundMethodAuto: "robuste Ebene aus den Bildecken",
  causticViewerBackgroundPending: "Hintergrund: — · noch nicht gerendert",
  causticViewerBackgroundSummary: ({ level, method, sigma }) =>
    `Hintergrund: ${level} Zählwerte (${method}) · Rauschen σ ${sigma} Zählwerte · abgezogen vor der Momentenrechnung`,
  causticViewerHgMissing: "—",
  causticViewerHgTooltip: "Hintergrund in Zählwerten",
  causticViewerMetricD4x: "D4σ x",
  causticViewerMetricD4y: "D4σ y",
  causticViewerMetricCentroid: "Schwerpunkt",
  causticViewerMetricBackground: "Hintergrund",
  causticViewerMetricSigmaB: "Hintergrund-Rauschskala",
  causticViewerMetricCoverage: "ROI-Abdeckung",
  causticViewerMetricSweep: "Sweep",
  causticViewerBgDegraded: "von der angeforderten Methode zurückgefallen",
  causticViewerSweepNone: "keine Expansion erfasst",
  causticViewerThumbPending: "noch nicht geladen",
  causticViewerSweepPass: "bestanden",
  causticViewerSweepFail: "fehlgeschlagen",
  causticViewerSweepStatus: (status) =>
    status === "usable" ? "nutzbar" : status === "review" ? "prüfen" : status === "blocked" ? "gesperrt" : status,
  causticViewerPlaneStatus: (status) =>
    status === "usable" ? "nutzbar" : status === "review" ? "prüfen" : "gesperrt",
  causticViewerNotObservedNote:
    "Noch nicht beobachtet — Kennzahlen erscheinen nach „Frames beobachten“.",
  causticDropHint: "TIFF/PNG-Kampagnendateien hier ablegen",
  causticFitLegend: "Punkte: gemessene Breite. Linie: Fit. Bänder: 68 % / 95 %. Die Rayleigh-Länge z_R ist der Abstand von der Strahltaille, an dem der Strahldurchmesser um den Faktor √2 anwächst.",
  causticEnsemble: "Unsicherheit",
  causticBoundaryFraction: "Anteil an der Grenze M² = 1",
  causticValidDraws: "gültige Ziehungen",
  causticEnsembleLine: ({ status, valid, total, boundary }) =>
    `Unsicherheit: ${status} · ${valid} von ${total} Ziehungen gültig · ${boundary}`,
  causticEnsembleNoBoundary: "keine Ziehung an der Grenze M² = 1",
  causticEnsembleAtBoundary: (fraction) => `Anteil an der Grenze (M² = 1): ${fraction}`,
  causticUnquantified: "Unquantifizierte Quellen",
  causticAperturePlanes: "Aperturebenen",
  causticApertureHint:
    "Strahlradius je Aperturebene mit Margen m_model (Modell) und m_lower (untere Bandgrenze) und dem Clipping-Risiko aus dem propagierten Ensemble.",
  causticPropagationStatus: "Ausbreitung",
  causticAperturePlaneStatus: (status) =>
    status === "clear" ? "frei" : status === "risk" ? "Risiko" : status === "clipped" ? "beschnitten" : status,
  causticPropagationStatusWord: (status) =>
    status === "modeled"
      ? "modelliert"
      : status === "conditional-no-clipping"
        ? "bedingt, kein Clipping"
        : status === "clipping-unmodeled"
          ? "Clipping nicht modelliert"
          : status,
  causticClippingRisk: "Clipping-Risiko",
  causticMappingConfirm: "Bildachsen entsprechen den Laborachsen (kein Tausch, keine Spiegelung)",
  causticRadiometryTitle: "Kamera & Aufnahme",
  causticRadiometryHint:
    "Ohne diese Angaben kann die Software nicht sichern, dass Pixelwerte proportional zur Intensität sind; das Ergebnis bleibt dann auf „prüfen“.",
  causticCameraLutKnown: "Die Bilder sind Rohdaten ohne Anzeigekurve",
  causticDetectorLinearity: "Der Sensor arbeitet linear und ist nirgends gesättigt",
  causticFlatField: "Pixel-Empfindlichkeit über den Sensor",
  causticFlatFieldUnknown: "nicht geprüft",
  causticFlatFieldNegligible: "geprüft, Abweichung vernachlässigbar",
  causticFlatFieldApplied: "Korrektur der Pixel-Empfindlichkeit ist in den Dateien schon enthalten",
  causticCameraLutExplain:
    "Pixelwerte müssen proportional zur Lichtmenge sein. Eine Anzeigekurve (Gamma, LUT) würde die Strahlbreite verfälschen.",
  causticDetectorLinearityExplain: "Bei Sättigung oder nichtlinearem Sensor ist die berechnete Strahlbreite nicht mehr gültig.",
  causticFlatFieldExplain: "Ungleichmäßige Pixel-Empfindlichkeit (Vignettierung, Staub) verschiebt den Schwerpunkt und die Breite.",
  causticMappingExplain: "Ein Tausch oder eine Spiegelung würde die gefitteten Achsen den falschen Laborrichtungen zuordnen.",
  causticBackgroundMethod: "Hintergrund",
  causticBgAuto: "automatisch (robuste Ebene aus den Bildecken)",
  causticBgNone: "kein Abzug (Bilder sind bereits korrigiert)",
  causticCameraPreset: "Typische Messkamera übernehmen",
  causticCameraReset: "Zurücksetzen",
  causticAdvanced: "Erweitert",
  causticCameraStatementsSet: (set, total) => `${set} von ${total} Aussagen gesetzt`,
  causticCameraStatementsMissing: (n) =>
    n === 1 ? "1 fehlt — Ebenen bleiben auf „prüfen“" : `${n} fehlen — Ebenen bleiben auf „prüfen“`,
  causticStatus: (token) => CAUSTIC_STATUS_DE[token] ?? token,
  causticFileMissing: "(Datei nicht geladen)",
  causticFilesDetached:
    "Zeilen wurden aus einem Bundle wiederhergestellt. Vor dem Beobachten die Quelldateien erneut wählen — die Pixel sind nicht Teil des Archivs.",
  causticDerivedZMark: "abgeleitet, bitte prüfen",
  causticDerivedZHint:
    "Die z-Spalte dieser Datei wurde aus dem nominalen Ebenenabstand abgeleitet, nicht als gemessene Achsposition gelesen. Den Vorschlag in jedem z-Feld prüfen und vor dem Beobachten bestätigen.",
  causticDerivedZApply: "Abgeleitete z-Werte übernehmen",
  causticNameZMark: "aus dem Dateinamen, bitte prüfen",
  causticNameZHint:
    "Bei einigen Dateien wurde ein z-Wert aus dem Dateinamen gelesen (zum Beispiel z-12.5mm). Ein Dateiname ist keine Messung: Den Vorschlag in jedem z-Feld prüfen und vor dem Beobachten bestätigen.",
  causticNameZApply: "z aus Dateinamen übernehmen",
  causticFilesOrderNote:
    "Neue Dateien werden nach dem z im Namen sortiert, wenn jeder Name eines trägt, sonst nach Namen (img2 vor img10).",
  causticZSeqTitle: "z-Folge füllen",
  causticZSeqStart: "Start-z (mm)",
  causticZSeqStep: "Schritt (mm)",
  causticZSeqPer: "Aufnahmen je Ebene",
  causticZSeqApply: "z der eingeschlossenen Zeilen füllen",
  causticZSeqHint:
    "Füllt das z-Feld aller eingeschlossenen Zeilen in der Reihenfolge, in der die Dateien geladen wurden: Die Aufnahmen der ersten Ebene erhalten den Startwert, die der nächsten Ebene Start + Schritt und so weiter. Vorhandene z-Werte dieser Zeilen werden überschrieben; jede Zeile bleibt bearbeitbar.",
  causticZSeqProblem: (reason) =>
    reason === "start"
      ? "Start-z ist keine Zahl."
      : reason === "step"
        ? "Der Schritt muss eine Zahl ungleich 0 sein."
        : reason === "per-plane"
          ? "„Aufnahmen je Ebene“ muss eine ganze Zahl von mindestens 1 sein."
          : reason === "no-rows"
            ? "Keine eingeschlossenen Zeilen zum Füllen."
            : "„Aufnahmen je Ebene“ übersteigt die Zahl der eingeschlossenen Zeilen.",
  causticZSeqPartial: (rows, per) =>
    `${rows} eingeschlossene Zeilen lassen sich nicht ohne Rest in Ebenen zu je ${per} Aufnahmen teilen: Die letzte Ebene hat weniger Aufnahmen.`,
  causticPitchX: "PIXELGRÖSSE X",
  causticPitchY: "PIXELGRÖSSE Y",
  causticZRef: "z_ref",
  causticPower: "LEISTUNG",
  causticBusy: "Arbeitet",
  causticProvenanceDetached: "Die Strahl-Provenienz wurde nach einer manuellen Quellen-Änderung entfernt. Das gespeicherte Ensemble bleibt als Archiv und wird nicht mehr propagiert.",
  causticStreamingSaveHint: "Dieses Bundle übersteigt den Blob-Fallback. Dateiauswahl nutzen oder abbrechen.",
  causticAperturePlanesWord: "Ebenen",
  causticApertureMaxRisk: "max. Risiko",
  causticAperturePlaneEntry: "Eintritt",
  causticAperturePlaneExit: "Austritt",
  causticAperturePlaneSurface: "Fläche",
  causticShowTable: "Tabelle zeigen",
  causticHideTable: "Tabelle verbergen",
  causticProgressPreflight: "Frame-Tabellen werden gelesen",
  causticProgressObserve: "Frames werden beobachtet",
  causticProgressFit: "Kampagne wird gefittet",
  causticProgressPropagate: "Hüllkurve wird propagiert",
  causticProgressBundle: "Bundle",
  causticProgressBundleExport: "Archiv wird geschrieben",
  causticProgressBundleImport: "Archiv wird gelesen",
  causticProgressFrames: "Frames",
  causticProgressElapsed: "verstrichen",
  causticProgressRemaining: "Rest",
  causticProgressWorking: "arbeitet…",
  causticProgressCancel: "Abbrechen",
  causticJobLabel: (job) => CAUSTIC_JOB_LABEL_DE[job] ?? job,
  causticJobReason: (trigger) => CAUSTIC_JOB_REASON_DE[trigger] ?? trigger,
  causticJobRefused: (job, running) =>
    `${sentenceStart(CAUSTIC_JOB_LABEL_DE[job] ?? job)} wurde nicht gestartet: ${CAUSTIC_JOB_LABEL_DE[running] ?? running} läuft noch.`,
  causticJobDiscarded: (job, trigger) =>
    `${sentenceStart(CAUSTIC_JOB_LABEL_DE[job] ?? job)} wurde durch ${CAUSTIC_JOB_REASON_DE[trigger] ?? trigger} verworfen.`,
  causticProjectArchiveAdopted:
    "Das importierte Projekt bringt ein eigenes Messarchiv mit: Dessen Fit und Ensemble sind jetzt die angezeigte Kampagne. Dateien, Frames, Eingaben und die Rückrechnung der vorigen Kampagne wurden nicht übernommen.",
  causticProjectCampaignCleared:
    "Das importierte Projekt enthält kein Messarchiv, daher wurde die Kampagne geleert: Dateien, Frames, Fit und Rückrechnung der vorigen Kampagne sind verworfen.",
  causticFlowAria: "Schritte der Kaustik-Kampagne",
  causticFlowStepFiles: "Dateien",
  causticFlowStepCalibration: "Kalibrierung & Bestätigungen",
  causticFlowStepObserve: "Beobachten",
  causticFlowStepFit: "Fitten",
  causticFlowStepHandoff: "Übernehmen",
  causticFlowStepFilesShort: "Dateien",
  causticFlowStepCalibrationShort: "Kamera",
  causticFlowStepObserveShort: "Beobachten",
  causticFlowStepFitShort: "Fit",
  causticFlowStepHandoffShort: "Übernahme",
  causticFlowContinue: (label) => `Weiter: ${label}`,
  causticFlowJumpLut: "Zu „Rohdaten ohne Anzeigekurve“ springen",
  causticFlowJumpLinearity: "Zu „Sensor linear und nirgends gesättigt“ springen",
  causticFlowJumpFlatField: "Zu „Pixel-Empfindlichkeit über den Sensor“ springen",
  causticFlowJumpMapping: "Zu „Bildachsen entsprechen den Laborachsen“ springen",
  causticFlowNextZ: "z eintragen",
  causticFlowStatusOpen: "offen",
  causticFlowStatusDone: "erledigt",
  causticFlowStatusBlocked: "gesperrt",
  causticFlowMissingTitle: "Aussagen noch unbestätigt",
  causticFlowMissingBody:
    "Ohne diese Aussagen bleibt jede beobachtete Ebene auf „prüfen“. Das ist der ehrliche Start für eine unbekannte Kamera, kein Fehler der Datei.",
  causticFlowMissingLut: "Rohdaten ohne Anzeigekurve sind nicht bestätigt",
  causticFlowMissingLinearity: "Sensor-Linearität ist nicht bestätigt",
  causticFlowMissingFlatField: "Pixel-Empfindlichkeit über den Sensor ist nicht geprüft",
  causticFlowMissingMapping: "Übereinstimmung der Bildachsen mit den Laborachsen ist nicht bestätigt",
  causticFlowMissingHintDismiss: "Hinweis ausblenden",
  causticFlowReviewTitle: "WARUM PRÜFEN / GESPERRT?",
  causticFlowReviewTitleCamera: "Kameraangaben fehlen",
  causticFlowReviewTitleReview: (n) => `${n} Ebenen auf „prüfen“`,
  causticFlowReviewTitleBlocked: (n) => `${n} Ebenen gesperrt`,
  causticFlowReviewTitleUsable: "Alle Ebenen nutzbar",
  causticFlowReviewEmpty:
    "Noch keine Ebenen — nach dem Beobachten stehen die Gründe hier zusammengezählt, nicht in jeder Zeile wiederholt.",
  causticFlowRadiometryGroup: "Kamera & Aufnahme",
  causticFlowRadiometryWhyReview:
    "Die drei Aussagen in „Kamera & Aufnahme“ sind Angaben der Bedienperson. Bis die Sensor-Linearität bestätigt ist und die Pixel-Empfindlichkeit nicht auf „nicht geprüft“ steht, bleibt jede Ebene auf „prüfen“. Rohdaten ohne Anzeigekurve halten fest, dass Pixelwerte proportional zur Lichtmenge sind; sie heben die Linearitäts-Aussage nicht allein. Eine Änderung nach dem Beobachten verwirft die beobachteten Frames.",
  causticFlowActionFlatField: "Pixel-Empfindlichkeit setzen",
  causticFlowActionLinearity: "Sensor-Linearität bestätigen",
  causticFlowActionLut: "Rohdaten ohne Anzeigekurve bestätigen",
  causticFlowActionMapping: "Bildachsen entsprechen den Laborachsen bestätigen",
  causticFlowDiscardNote: "Eine Änderung verwirft die beobachteten Frames — danach erneut beobachten.",
  causticFlowOtherReasons: "Weitere Ebenengründe",
  causticFlowFitSection: "Fit und Ensemble",
  causticFlowPlanesWord: "Ebenen",
  causticFlowUsableWord: "nutzbar",
  causticFlowReviewWord: "prüfen",
  causticFlowBlockedWord: "gesperrt",
  causticFlowConfirmed: "bestätigt",
  causticFlowUnconfirmed: "nicht bestätigt",
  causticFlowReason: (code) => CAUSTIC_FLOW_REASON_DE[code] ?? code,
  causticInfo: {
    wavelength:
      "Die Laserwellenlänge, mit der die Kaustik gefittet wird. Eine Änderung verwirft Fit, Ensemble und propagierte Hüllkurve — die beobachteten Frames bleiben gültig.",
    pitchX:
      "Physische Größe eines Kamerapixels in x. Jede Beobachtung wird mit diesem Wert vermessen, eine Änderung verwirft deshalb alle beobachteten Frames — die Kampagne muss neu beobachtet werden.",
    pitchY:
      "Physische Größe eines Kamerapixels in y. Jede Beobachtung wird mit diesem Wert vermessen, eine Änderung verwirft deshalb alle beobachteten Frames — die Kampagne muss neu beobachtet werden.",
    zRef:
      "Bezugsposition, auf die die gefittete Taille bezogen wird. Leer gelassen wird die letzte Messebene verwendet. Eine Änderung verwirft den Fit, die beobachteten Frames bleiben.",
    power:
      "Strahlleistung, die in die übernommene Quelle wandert. Sie geht weder in den Fit noch in die Prüfsumme ein, eine Änderung verwirft daher nichts.",
    displayBasis:
      "Dieser Tab beschriftet Breiten als D4σ (2σ). Der Strahlengang-Plot bleibt bei der gewählten Gauß-Anzeigebasis (1/e², FWHM, D4σ, rms) — eine dokumentierte Konvention, kein Re-Fit.",
    mapping:
      "Bestätigt, dass die Bildachsen den Laborachsen entsprechen (kein Tausch, keine Spiegelung). Die Abbildung ist Teil jeder Beobachtung, ein Umschalten verwirft daher alle beobachteten Frames.",
    cameraLut:
      "Pixelwerte müssen proportional zur Lichtmenge sein. Eine Anzeigekurve würde die Strahlbreite verfälschen. Ein Umschalten verwirft beobachtete Frames. Die Aussage hebt die Linearitäts-Aussage nicht allein.",
    linearity:
      "Bestätigt, dass der Sensor linear arbeitet und nirgends gesättigt ist. Bei Sättigung oder nichtlinearem Sensor ist die berechnete Strahlbreite nicht mehr gültig. Ohne Bestätigung bleibt jede Ebene auf prüfen. Ein Umschalten verwirft alle beobachteten Frames.",
    flatField:
      "Wie die Pixel-Empfindlichkeit über den Sensor behandelt wurde: nicht geprüft, geprüft mit vernachlässigbarer Abweichung, oder Korrektur der Pixel-Empfindlichkeit schon in den Dateien. Ungleichmäßige Empfindlichkeit (Vignettierung, Staub) verschiebt den Schwerpunkt und die Breite. Nicht geprüft hält jede Ebene auf prüfen. Eine Änderung verwirft alle beobachteten Frames.",
    backgroundMethod:
      "Methode zur Schätzung des Bildhintergrunds. Automatisch passt eine robuste Hintergrundebene aus den Bildecken an. Kein Abzug deaktiviert den Hintergrundabzug — die Bilder gelten als bereits korrigiert. Eine Änderung verwirft alle beobachteten Frames.",
    cameraPreset:
      "Für wissenschaftliche Kameras mit Rohdaten-Export. Setzt die drei Kamera-Aussagen auf Rohdaten ohne Anzeigekurve, linearen Sensor und vernachlässigbare Empfindlichkeitsabweichung. Bildachsen (Messaufbau) werden nicht gesetzt — bitte selbst bestätigen. Nicht verwenden bei Webcams/JPEG mit automatischer Gammakurve oder unkorrigierter starker Vignettierung.",
    pickFiles:
      "Öffnet TIFF/PNG-Kampagnendateien und liest ihre Frame-Tabellen in die Tabelle unten. Zeilen einer erneut geöffneten Datei ersetzen ihre alten Zeilen; die Pixel bleiben im Browser.",
    observe:
      "Vermisst jeden einbezogenen Frame: Hintergrund, Auswertebereich, zweite Momente und den Ebenenstatus. Das ist der lange Schritt — die Fortschrittsleiste zählt Frames und schätzt die Restzeit.",
    fit: "Gruppiert die beobachteten Frames nach ihrer Gruppen-ID und fittet w(z) für beide Achsen samt Unsicherheits-Ensemble. Jede einbezogene Zeile braucht ein endliches z und eine Gruppe.",
    abort:
      "Bricht den laufenden Job ab. Bereits beobachtete Frames bleiben erhalten; der Rest braucht einen Neustart.",
    bundleExport:
      "Schreibt Beobachtungen, Gruppen, Fit, Ensemble und die Kampagnentabelle in ein Archiv. Die Pixel gehören nicht dazu, das Archiv bleibt daher klein.",
    bundleImport:
      "Liest so ein Archiv zurück und ersetzt die aktuelle Kampagne. Die Zeilen kommen als nicht geladen zurück — vor dem Beobachten die Quelldateien erneut wählen.",
    campaignTable:
      "Eine Zeile je Frame, gruppiert nach Achsposition z. Das Häkchen entscheidet, ob ein Frame vermessen und gefittet wird; eine Zeile ohne geladene Quelldatei blockiert das Beobachten. Solange noch nicht beobachtet wurde, startet die erste z-Gruppe offen; danach bleiben Gruppen mit Problemen aufgeklappt, saubere klappen zu.",
    tableZGroup:
      "Frames mit gleichem z liegen in einer Gruppe. Der Kopf nennt z, die Framezahl und den schlechtesten Status. Gruppen mit fehlendem z, unbestätigtem abgeleiteten z, fehlender Datei oder einer nicht nutzbaren Beobachtung starten aufgeklappt.",
    colPage:
      "Seitenangabe 1-basiert (Seite n ist IFD n−1). Der gespeicherte Index bleibt 0-basiert. Eine Änderung richtet die Zeile auf einen anderen Frame, die beobachteten Frames werden deshalb verworfen.",
    colZ: "Gemessene Achsposition dieses Frames in mm. Sie ist Teil der Beobachtung, eine Änderung verwirft daher die beobachteten Frames. Der Wert wird beim Verlassen des Feldes übernommen, nicht je Tastendruck.",
    colBackground:
      "Hintergrundpegel dieses Frames in Detektor-Zählwerten, abgezogen vor der Momentenrechnung. Er stammt aus dem Anzeige-Render und bleibt daher leer, solange der Frame noch nicht einmal gezeichnet wurde.",
    colGroup:
      "Fit-Gruppierung: Frames mit gleicher Gruppen-ID werden zu einer Messebene für den Fit zusammengefasst. Das ist nicht die z-Gruppe in der Tabellenüberschrift. Eine Änderung verwirft nur den Fit, nicht die beobachteten Frames. Leer heißt: aus z abgeleitet.",
    derivedZ:
      "Dieses z wurde aus dem nominalen Ebenenabstand der Datei berechnet, nicht als gemessene Achsposition gelesen. Vor dem Beobachten prüfen und bestätigen.",
    nameZ:
      "Dieses z wurde nach einer festen Regel aus dem Dateinamen gelesen (z-Marke oder ausdrückliche Einheit, etwa z-12.5mm, z_012p5, -3.0mm). Datumsangaben und bloße Bildnummern werden nicht gelesen. Es ist ein Vorschlag, keine gemessene Achsposition: prüfen und bestätigen.",
    zSequence:
      "Für Einzelbilder ohne z in Name oder Metadaten: Start, Schritt und Aufnahmen je Ebene festlegen. Aufnahmen einer Ebene teilen sich ein z und bilden eine Gruppe mit Wiederholungen. Jede Zeile bleibt bearbeitbar.",
    statusPill:
      "nutzbar beziehungsweise bereit heißt, das Ergebnis trägt, prüfen heißt nutzbar aber markiert, gesperrt heißt ausgeschlossen. Hover oder Fokus auf der Statuspille zeigt die Gründe. Das Token bleibt in data-status.",
    overrideReason:
      "Eine gesperrte Ebene lässt sich mit einer schriftlichen Begründung auf prüfen heben. Die Begründung wird an der Ebene gespeichert; die Messdaten und die Prüfsumme bleiben unverändert.",
    ensemble:
      "Wie belastbar die gefitteten Parameter sind: wie viele Zufallsziehungen gültig blieben, wie viele an eine Grenze stießen und welche Unsicherheitsquellen nicht quantifiziert sind. gesperrt hier sperrt die Übernahme.",
    fitView:
      "Punkte sind die Messebenen mit Fehlerbalken, die Linie ist die gefittete Kurve, die Flächen sind die 68-%- und 95-%-Bänder aus dem Ensemble. Eine blockierte Achse zeigt nur Punkte.",
    frameViewer:
      "Öffnet diesen gemessenen Frame als Bild mit der Kampagnen-ROI, dem Schwerpunkt und der laborachsigen D4σ-Überlagerung. Die Pixel werden bei Bedarf dekodiert und nicht mit der Kampagne gespeichert.",
    openAnalyzer:
      "Übergibt diese Datei, die Seite, die Pixelteilung und die Kampagnen-ROI an den Reiter Bildanalyse und startet dort die volle Einzelbildauswertung. Der Analyzer rechnet alles neu; Kampagnenzahlen werden nicht kopiert.",
    viewerStrip: "Miniaturen gruppiert nach z. Ein Klick zeigt diese Ebene. Nur beobachtete Frames erscheinen hier.",
    viewerBackground:
      "Dieselbe robuste Ebene, die die Beobachtung aus den Bildecken abzieht, ausgewertet am Strahlschwerpunkt, in Detektor-Zählwerten (Rohwerte des Sensors). Nur Anzeige; die gespeicherte Messung ändert sich nicht.",
    viewerCorrected:
      "Zeigt den Frame nach Abzug der Hintergrundebene. Roh und Korrigiert teilen dieselbe Intensitätsskala von 0 bis zum Roh-Maximum. B schaltet auf den Roh-Frame.",
    viewerBgRects:
      "Die vier Eckrechtecke, aus denen die Hintergrundebene geschätzt wird. Dünne Rahmen auf der Überlagerung; liegen sie außerhalb des Ausschnitts, zeigt ein Hinweis auf das gesamte Bild.",
    viewerMetricD4x:
      "Labor-D4σ-Durchmesser entlang x aus der Kampagnenbeobachtung. Der Pixelwert ist dieser Durchmesser in der speisenden Bildachse.",
    viewerMetricD4y:
      "Labor-D4σ-Durchmesser entlang y aus der Kampagnenbeobachtung. Der Pixelwert ist dieser Durchmesser in der speisenden Bildachse.",
    viewerMetricCentroid:
      "Schwerpunkt der Kampagnenbeobachtung als erstes Moment, in Labor-Millimetern und in Bildpixeln.",
    viewerMetricBackground:
      "Hintergrundpegel, der vor der Momentenrechnung abgezogen wird, in Detektor-Zählwerten. Kommt aus dem Anzeige-Render, nicht aus der gespeicherten Beobachtung.",
    viewerMetricSigmaB:
      "Robuste Rauschskala in der Hintergrundreferenz, gemessen auf dem korrigierten Frame in denselben Eckrechtecken.",
    viewerMetricCoverage:
      "Wie viele σ des Strahls die Auswerteregion je Laborachse abdeckt. Eingeklemmt heißt, das Rechteck stieß an den Bildrand.",
    viewerMetricSweep:
      "Breitenänderung, wenn die Auswerteregion um ×1,1 und ×1,2 vergrößert wird. Bestanden heißt, die berechnete Strahlbreite blieb stabil.",
    reviewConfirm:
      "Erscheint, wenn eine Achse oder das Ensemble auf „prüfen“ steht. Das gesetzte Häkchen dokumentiert, dass die aufgeführten Prüfgründe gesehen und akzeptiert wurden. Es schaltet die Übernahme als Messquelle frei; ein gesperrtes Ergebnis bleibt gesperrt.",
    handoff:
      "Übernimmt die gefittete Kampagne als Strahlquelle des Projekts, samt Ensemble und Provenienz. Der Strahlengang propagiert danach die gemessene Quelle statt eines idealen Strahls.",
    progress:
      "Zeigt den laufenden Job. Beim Beobachten werden Frames gezählt und die Restzeit aus den fertigen Frames geschätzt; Fit, Propagation und Archiv-Arbeit haben keine Frame-Zahl, die Leiste nennt dort nur die Phase.",
    flowStepper:
      "Die fünf Schritte dieses Reiters. Erledigt, offen oder gesperrt — der Langname und der Grund stehen im Tooltip. Ein später gesperrter Schritt bleibt neutral; rot nur für den Schritt, der aktiv gesperrt ist. Der Knopf rechts ist der nächste sinnvolle Klick; die anderen bleiben nutzbar.",
    reviewSummary:
      "Zählt jeden Ebenengrund über die beobachteten Frames. Operator-Aussagen (Pixel-Empfindlichkeit, Linearität, Bildachsen) springen zum passenden Feld. Andere Gründe haben in diesem Reiter kein Control.",
    missingStatements:
      "Ohne diese vier Angaben (Bildachsen plus die drei Kamera-Aussagen) kann die Software nicht sichern, dass Pixelwerte proportional zur Intensität sind; das Ergebnis bleibt dann auf „prüfen“. Vor dem Beobachten bestätigen, wenn die Ebenen aus diesen Gründen nicht auf „prüfen“ bleiben sollen.",
    apertureMarginModel:
      "Aperturradius geteilt durch den modellierten Strahlradius an dieser Ebene. Unter 1,5 wird die Ebene gelb markiert, bei 1 oder darunter ist der Strahl beschnitten.",
    apertureMarginLower:
      "Dieselbe Marge, gerechnet mit dem weitesten Strahl der unteren Bandgrenze — der pessimistische Fall. m_lower unter 1,5 bei unauffälligem m_model heißt: das Risiko kommt allein aus der Unsicherheit.",
    apertureClippingRisk:
      "Anteil der propagierten Ensemble-Ziehungen, die an dieser Ebene beschnitten werden. 0,12 heißt: 12 von 100 Ziehungen kommen nicht durch — ein Anteil an Ziehungen, keine Leistungsfraktion.",
    trainDeclAxes:
      "Erklärt, dass der Quellstrahl entlang der Laborachsen keine x–y-Kopplung hat (keine Verdrehung, keine astigmatische Drehung). Ohne diese Erklärung ist die Quelle nicht übernehmbar. Mit ihr blockiert ein deutlich signifikanter Kreuzterm in den Daten die Übernahme weiterhin; andernfalls wird die Quelle freigegeben, bleibt aber als Annahme auf „prüfen“.",
    trainDeclGeometry:
      "Wie die zusätzlichen Geometriefehler (Abstand L, Eintrittsposition, Brennweite) in der Unsicherheitsrechnung gezogen werden. „Untereinander unabhängig“ zieht sie getrennt und hebt diese Sperre auf; für die Übernahme ist zusätzlich die Bestätigung der Unabhängigkeit vom Messfehler nötig. „Abhängigkeit nicht festgelegt“ erlaubt nur einen Diagnoselauf; die Übernahme bleibt gesperrt.",
    trainDeclMeasurementIndependence:
      "Bestätigt, dass die Fehler des Optikaufbaus keine gemeinsame Ursache mit den Fehlern der Kameramessreihe haben (z. B. nicht derselbe Messstab für beides). Ohne gesetztes Häkchen bleibt die Übernahme gesperrt, auch wenn die Geometriefehler als unabhängig erklärt sind. Die gemeinsame z-Kalibrierung wird immer als gekoppelt behandelt.",
    trainReviewConfirm:
      "Erscheint nur, wenn das Ergebnis auf „prüfen“ steht. Das gesetzte Häkchen dokumentiert, dass die angezeigten Annahmen (z. B. die Achsenerklärung) und Grenzen gelesen und akzeptiert wurden. Es schaltet „Rückgerechnete Quelle übernehmen“ frei. Ein gesperrtes Ergebnis wird dadurch nicht freigegeben.",
    trainAdoptSource:
      "Übernimmt die durch die Optik zurückgerechnete Quelle mit ihrer Unsicherheit und den erklärten Annahmen als Strahlquelle des Projekts. Deaktiviert, solange das Ergebnis gesperrt ist oder die Prüfbestätigung fehlt; der Grund steht neben der Schaltfläche.",
    trainAdoptMeasured:
      "Verwendet den an der Kameraebene gemessenen Strahl direkt als Quelle, ohne Rückrechnung durch die Optik.",
    trainDeclDeclareAgain:
      "Gibt die archivierten Erklärungen zum erneuten Festlegen frei. Das frühere Ergebnis bleibt unverändert; die neuen Erklärungen führen zu einem neuen Lauf.",
    trainRepeat:
      "Eine Ebene zählt nur mit unterschiedlichen nutzbaren Beobachtungen (Wiederholungsaufnahmen bei gleichem z). Mit weniger als verlangt lässt sich die Streuung an dieser Ebene nicht abschätzen; das Ergebnis bleibt eingeschränkt.",
    trainOptic:
      "Die Optik zwischen Quelle und Kamera, durch die auf die Quelle zurückgerechnet wird. Eine dünne Linse braucht Brennweite und freie Öffnung; eine Optik-Datei übernimmt die Flächen aus einer ZMX-Datei.",
    trainFocal:
      "Brennweite der Messlinse in mm. Die Brennweite geht direkt in die Rückrechnung ein; ihre Unsicherheit gehört zu den Geometriefehlern.",
    trainAperture:
      "Nutzbarer Radius der Linse in mm, verglichen mit dem Strahlradius an der Linse.",
    trainDistanceL:
      "Abstand von der Quelle bis zum Optik-Eintritt in mm. Zusammen mit der Eintrittsposition legt er fest, wo die Quelle vor der Optik liegt.",
    trainEntryZ:
      "z-Position des Optik-Eintritts in mm, im selben z-Maßstab wie die Kampagnentabelle.",
    trainUncertaintyKind:
      "Verteilung dieses Geometriefehlers. „Fest“ nimmt keinen Fehler an. „Unbekannt“ zählt als nicht quantifizierte Quelle und hält die Übernahme auf „prüfen“ oder gesperrt.",
    setupMode:
      "„Direkt gemessen“ nimmt die Kaustik selbst als Quelle. „Messstrecke“ rechnet durch die Messoptik auf die eigentliche Quelle zurück und verlangt dazu die Annahmen darunter.",
    tableGroupInclude:
      "Schließt alle Aufnahmen dieser z-Gruppe auf einmal ein oder aus. Ausgeschlossene Aufnahmen werden nicht erneut beobachtet und gehen nicht in den Fit ein; bereits beobachtete behalten ihre Beobachtung.",
    acceptDerivedZ:
      "Bestätigt die vorgeschlagenen z-Werte als Verfahrpositionen. Vorher mit dem tatsächlichen Verschiebetisch abgleichen.",
  },
  causticReason: (code) => CAUSTIC_REASON_DE[code] ?? code,
  fieldTitle: "FELD-MODUS",
  fieldIntro:
    "Skalare Feldpropagation auf einem Gitter — Fresnel-Transferfunktion oder Winkelspektrum. Beugung, die Fast Mode nicht sieht.",
  useProjectBeam: "← PROJEKTSTRAHL ÜBERNEHMEN",
  projectBeamWord: "Projektstrahl",
  fieldSource: "QUELLE — GAUSS AN DER TAILLE",
  gridN: "GITTER N×N",
  spacingDx: "RASTER dx mm",
  fieldWaist: "TAILLE w0 mm",
  extentWord: "Gitterausdehnung",
  extentCap: "N auf 256 begrenzt (FFT-beschleunigt)",
  hardAperture: "HARTE BLENDE VOR DER PROPAGATION",
  apertureR: "BLENDENRADIUS mm",
  propagation: "PROPAGATION",
  distance: "DISTANZ mm",
  method: "METHODE",
  angularSpectrum: "Winkelspektrum",
  runField: "Feld-Job starten",
  fieldEmptyHint: "Noch kein Feldergebnis. „Feld-Job starten“ propagiert das Feld durch den Strahlengang und zeigt Eingangsebene, Auswerte-Ebene und die Leistung bei z.",
  propagating: "Ausbreitung wird berechnet…",
  fieldJobNote:
    "Startet den Headless-field-fresnel-Job: Leistung vorher/nachher, Zweite-Momente-Radien, Sampling-Warnungen. Volle Feldpropagation durch den Strahlengang kommt mit der Field-Mode-UI-Stufe.",
  powerIn: "LEISTUNG EIN",
  powerOut: "LEISTUNG AUS",
  fieldTransmission: "TRANSMISSION",
  fieldMomentRx: "MOMENT Rx",
  fieldMomentRy: "MOMENT Ry",
  crossCheck: "KREUZCHECK — FELD vs FAST MODE BEI z = d",
  analyticNoteAp:
    "Harte Blende aktiv — Beugung zieht das Feld erwartungsgemäß von der paraxialen Envelope weg. Genau diese Abweichung zeigt der Feld-Modus.",
  analyticNoteOk: "Stimmt innerhalb von 2 % mit der Fast-Mode-Envelope überein — das Sampling reicht für diese Distanz.",
  analyticNoteBad:
    "Über 2 % Abweichung ohne Blende heißt meist: Gitter zu grob — N erhöhen oder „Projektstrahl übernehmen“ wählt dx automatisch.",
  inputPlane: "|E|² — EINGANGSEBENE (z = 0)",
  outputPlane: "|E|² — AUSGANGSEBENE (z = d)",
  dftNote: "Unitäre DFT — Leistung bleibt bei freier Propagation erhalten; Verluste nur durch harte Blenden. Farbskala wurzel-skaliert.",
  fieldVsWord: "Feld",
  vsParaxialWord: "vs paraxial",
  scalarBadge: "SKALAR · S11",
  zmxPlaceholder: ".zmx-Sequenzdatei einfügen… (SURF / RADIUS / CURV / DISZ / GLAS / DIAM)",
  agfPlaceholder: ".agf-Katalog einfügen… (NM- + CD-Zeilen)",
  modeBeamline: "Projekt-Strahlengang",
  modeSource: "Quell-Playground",
  probeZ: "AUSWERTE-EBENE z mm",
  planesQuick: "EBENEN",
  autoDx: "AUTO dx",
  probePlane: "|E|² — AUSWERTE-EBENE",
  powerAtZ: "LEISTUNG @ z",
  beamlineIntro:
    "Propagiert das skalare Feld durch den aktuellen Strahlengang — Linsen als paraxiale Phasenmasken, harte Blenden inklusive — und liest es an einer beliebigen z-Ebene aus.",
  beamlineNote:
    "Ebenen innerhalb von Glas nutzen den reduzierten optischen Weg t/n. Eine Ebene exakt an Linse oder Blende misst direkt hinter dem Element. Ebenen hinter der letzten Komponente laufen in Freiraum weiter.",
  crossCheckAtZ: "KREUZCHECK — FELD vs FAST MODE BEI z",
  segmentWord: "Segment",
  analyticNoteSampling:
    "SAMPLING-GRENZE - das Gitter kann dieses Ergebnis nicht auflösen (siehe Warnungen unten): Die Abweichung ist ein Gitter-Artefakt, keine Physik. Dem Feldbild nahe dem Fokus nicht vertrauen.",
  surfacePhase: "FLÄCHEN-PHASE",
  spIdeal: "Ideal (paraxial)",
  spSag: "Echte Flächen (TEA)",
  sagNote:
    "Echte Flächen prägt die exakte sphärische Flächenphase jeder Dicklinse und jedes Flächenstapels auf (Thin-Element-Näherung): sag-getriebene sphärische Aberration wird sichtbar. Einfallswinkel-Aberrationen werden nicht modelliert — Sampling-Warnungen beachten.",
  surfWord: "Fl.",
  loadFile: "DATEI LADEN",
  fieldSourceMode: "FELD-QUELLE",
  modeFundamental: "Gauß",
  imgUpload: "UPLOAD — BILDDATEI",
  imgDropHint: ".tif / .tiff / .png hier ablegen (max. 128 MB)",
  imgPickFile: "Datei wählen",
  imgPage: "SEITE",
  imgChannel: "KANAL",
  imgCalibration: "KALIBRIERUNG",
  imgCalX: "µm / px X",
  imgCalY: "µm / px Y",
  imgBackground: "HINTERGRUND",
  imgBgNone: "Keiner",
  imgAuto: "Auto",
  imgAutoMode: "Automodus",
  imgBgManualOffset: "Manueller Offset",
  imgBgOffsetCounts: "OFFSET Zählwerte",
  imgRoi: "ROI",
  imgRoiFull: "Gesamtes Bild",
  imgRoiRect: "Rechteck",
  imgRoiAuto: "Auto",
  imgRoiNote: "Neues Rechteck auf dem Bild ziehen, im blauen Kasten verschieben, am Rand oder an einer Ecke die Größe ändern, Pixelkoordinaten eintippen oder einen Vorschlag übernehmen. Gesamtes Bild verwendet alle Pixel. „Analyse starten“ bestätigt die ROI.",
  imgRoiOutOfRange: "ROI-Rechteck liegt außerhalb des Bildes — bitte korrigieren.",
  imgRoiClamped: "ROI-Rechteck wurde auf das Bild beschnitten.",
  imgRoiFromFit: "ROI aus Fit ableiten",
  imgRun: "Analyse starten",
  imgBusy: "Läuft…",
  imgDecoding: "Wird dekodiert…",
  imgSuppressed: "unterdrückt",
  imgPhysical: "physikalisch",
  imgPhysicalD4: "physikalisches D4σ",
  imgKeyResults: "KERNWERTE",
  imgRawRender: "ROH-DARSTELLUNG",
  imgNoData: "Bild laden und Analyse starten. Das Ergebnis erscheint hier.",
  imgExportJson: "JSON exportieren",
  imgExportCsv: "CSV exportieren",
  imgExportPng: "PNG exportieren",
  imgDiagnostics: "DIAGNOSE",
  imgRawStats: "ROH-STATISTIK",
  imgWarnings: "WARNUNGEN",
  imgBackgroundNoise: "HINTERGRUND / RAUSCHEN",
  imgSigmaB: "sigma_B Zählwerte",
  imgScaleSource: "Skalenquelle",
  imgMedian: "Median",
  imgMean: "Mittelwert",
  imgStd: "Std",
  imgMad: "MAD",
  imgIqr: "IQR",
  imgFloorApplied: "Rauschboden angewendet",
  imgRoiStability: "ROI / STABILITÄT",
  imgValidVariants: "gültige Varianten",
  imgUndeterminable: "nicht bestimmbar",
  imgHalfSpread: "D4σ HALBE SPANNWEITE",
  imgMomentsProfiles: "MOMENTE / PROFILE",
  imgStageB: "FREIGEGEBEN (Stufe B)",
  imgD4Sigma: "D4σ (Ellipse)",
  imgCentroid: "Schwerpunkt",
  imgTheta: "Theta",
  imgEllipticity: "Elliptizität",
  imgEllipticityPhysical: "Elliptizität (physikalisch)",
  imgFitWidth: "Fit-Breite 4σ",
  imgStageA: "ROI-MOMENTE (Stufe A)",
  imgProfilesCut: "SCHNITTPROFILE",
  imgFitsResiduals: "FITS / RESIDUEN",
  imgFitStatus: "FIT-STATUS",
  imgResidualRms: "Residuum RMS",
  imgResidualMax: "Residuum max. abs.",
  imgResidualSigma: "Residuen-Sigma",
  imgResidualNrmse: "NRMSE",
  imgResidualRmsSigma: "RMS / sigma_B",
  imgResidualMode: "Residuen-Normierung",
  imgResidualModeCounts: "Zählwerte",
  imgResidualModePercentPeak: "% Peak",
  imgResidualModeSigma: "sigma_B",
  imgResidualModePercentPeakUnavailable: "% Peak erfordert eine endliche, positive angepasste Gauß-Amplitude.",
  imgResidualModeSigmaNoSigma: "Die sigma_B-Normierung erfordert sigma_B > 0.",
  imgResidualModeSigmaZero: "Die sigma_B-Normierung ist bei Skalenquelle Null nicht verfügbar.",
  imgResidualModeSigmaFloor: "Die sigma_B-Normierung ist bei angewandtem Rauschboden nicht verfügbar.",
  imgResidualBlockHint:
    "Kartenfelder sind Blockmittelwerte. Für b > 1 ist |R/sigma_B| ungefähr 1 nur eine Rauschniveau-Näherung; Randblöcke und korrelierte Residuen können abweichen.",
  imgResidualScale: "gemeinsame Residuenskala S",
  imgResidualMaxAbs: "max |R|",
  imgResidualMaxDisplayBlocks: "max |R| (Anzeigeblöcke)",
  imgResidualManualScale: "manuelles S",
  imgResidualAutoScale: "automatisch",
  imgResidualGaussMap: "Gauß-Residuum",
  imgResidualSuperMap: "Super-Gauß-Residuum",
  imgResidualSuperUnavailable: "Super-Gauß-Residuenansichten erfordern einen konvergierten Fit.",
  imgResidualHistogram: "RESIDUEN-HISTOGRAMM",
  imgHistogramUnderflow: "Unterlauf",
  imgHistogramOverflow: "Überlauf",
  imgSkewness: "Schiefe",
  imgExcessKurtosis: "Exzess-Kurtosis",
  imgFiniteCount: "Anzahl endlicher Werte",
  imgFullResRoi: "volle Auflösung, endliche ROI-Pixel",
  imgModelComparison: "MODELLVERGLEICH",
  imgGaussianDescription: "n nahe 1: Der Gauß beschreibt den Strahl.",
  imgFlatTopDescription: "n deutlich über 1: Flat-Top-Charakter.",
  imgExponentBoundaryDescription: "n liegt an seiner Fit-Grenze; keine Deutung wird gezeigt.",
  imgExponentNoInterpretation: "n liegt zwischen den Deutungsbereichen; keine Deutung wird gezeigt.",
  imgQualityBox: "QUALITÄT / VERTRAUEN",
  imgQualityStability: "ROI-Stabilität",
  imgGeometryReleasable: "Fit-Geometrie freigabefähig",
  imgMomentSuppression: "Momentenfreigabe",
  imgWidthFwhm: "FWHM-Breite",
  imgWidth1e2: "1/e²-Breite",
  imgYes: "ja",
  imgNo: "nein",
  imgPass: "bestanden",
  imgFail: "nicht bestanden",
  imgPeakToBackground: "Peak / sigma_B",
  imgSize: "Größe",
  imgDtype: "Datentyp",
  imgMin: "min",
  imgMax: "max",
  imgDynamicRange: "Dynamik",
  imgSaturated: "gesättigt",
  imgClippingSuspect: "Clipping-Verdacht",
  imgHotPixels: "Hot-Pixel-Kandidaten",
  imgZeros: "Nullen",
  imgNegatives: "Negative",
  imgNonFinite: "nicht endlich",
  imgEdgeTouch: "Randberührung",
  imgLocalMaxima: "lokale Maxima",
  imgHistogram: "HISTOGRAMM",
  imgFitParams: "GAUSS-2D-PARAMETER",
  imgAmplitude: "Amplitude",
  imgFitBackground: "Fit-Hintergrund",
  imgSigmaMajor: "Sigma (große Achse)",
  imgSigmaMinor: "Sigma (kleine Achse)",
  imgSuperGaussN: "Super-Gauss n",
  imgIterations: "Iterationen",
  imgCutX: "Schnitt X",
  imgCutY: "Schnitt Y",
  imgProjX: "Projektion X",
  imgProjY: "Projektion Y",
  imgAxisMajor: "lange Achse",
  imgAxisMinor: "kurze Achse",
  imgMajor: "große Achse",
  imgMinor: "kleine Achse",
  imgLongAxis: "lange Achse",
  imgShortAxis: "kurze Achse",
  imgResidualMap: "RESIDUENKARTE",
  imgAperture: "FREIGABE-GATES",
  imgGateFit: "Fit konvergiert",
  imgGateAmplitude: "Amplitude positiv",
  imgGateResidual: "Residuum",
  imgGateClip: "Prüfellipse in der ROI",
  imgGateAlpha: "Alpha-Konsistenz",
  imgGateMultiPeak: "einzelner Peak",
  imgPedestal: "Sockel-Hinweis",
  imgAbsorbedPower: "absorbierte-Leistung-Flag",
  imgAlphaUsed: "verwendetes Alpha",
  imgWidthScatter: "Breitenstreuung",
  imgPartialSweep: "unvollständiger Sweep",
  imgFullFrame: "gesamtes Bild",
  imgClamped: "geklemmt",
  imgRoiSource: "ROI-Quelle",
  imgRoiSourceInput: "Rechteck",
  imgRoiSourceFull: "gesamtes Bild",
  imgRoiSourceAuto: "automatisch",
  imgDisplayNote:
    "Nur Darstellung: linearer Kontrast der sichtbaren Pixel und Ausschnitt eines kompakten Spots. Keine kalibrierte Intensitätsskala. Eine 4σ-Ellipse umschließt etwa 86 Prozent der Leistung eines Gauß-Strahls; die Kontrastspreizung macht die schwächeren Flügel trotzdem sichtbar. Die gestrichelte orange Linie ist die Fit-Ellipse, nicht die ROI.",
  imgSpotCloseup: "Spot-Ausschnitt",
  imgViewFull: "gesamtes Bild",
  imgViewForcedBgDraw: "Beim Zeichnen von Hintergrund-Rechtecken ist das gesamte Bild erforderlich.",
  imgColorMap: "Farbdarstellung",
  imgColorMapGray: "Graustufen",
  imgColorMapTurbo: "Turbo",
  imgColorMapViridis: "Viridis",
  imgCountsUnit: "Zählwerte",
  imgLegendFit: "Fit-4σ-Ellipse",
  imgLegendRoi: "ROI-Rechteck",
  imgRoiFullFrameNote: "ROI = gesamtes Bild",
  imgLegendSuggestion: "ROI-Vorschlag",
  imgRoiOutsideCrop: "ROI liegt außerhalb dieses Ausschnitts — auf gesamtes Bild umschalten, um sie zu sehen.",
  imgEllipsePowerNote: "4σ-Ellipse: etwa 86 Prozent der Gauß-Leistung; Anzeige zeigt schwächere Flügel.",
  imgCausticHandoffNote: ({ zMm, status }) =>
    `Aus der Kaustik-Kampagne geöffnet (z = ${zMm} mm, Ebene ${status}). Die drei Kamera-Aussagen sind Kampagnen-Kontext — dieser Reiter misst den Frame selbst und übernimmt sie nicht als Eingaben.`,
  imgCausticHandoffD4: ({ d4SigmaXmm, d4SigmaYmm }) =>
    `Kampagnen-D4σ ${d4SigmaXmm} × ${d4SigmaYmm} mm (Vergleich — dieser Reiter misst den Frame erneut).`,
  imgCloseupRoiNote:
    "Dieser Ausschnitt ist etwa das Dreifache des D4σ-Durchmessers. Auf gesamtes Bild umschalten, um das blaue ROI-Rechteck zu sehen. Die orange gestrichelte Ellipse ist der Fit, kein Beschnitt des Strahls.",
  imgCloseupFallbackNote:
    "Dieser Ausschnitt ist ein Fenster von etwa 0,6 der kürzeren Bildseite (mindestens 96 px), nicht das Dreifache des D4σ-Durchmessers. Auf gesamtes Bild umschalten, um das blaue ROI-Rechteck zu sehen. Die orange gestrichelte Ellipse ist der Fit, kein Beschnitt des Strahls.",
  imgCloseupFixedNote:
    "Dieser Ausschnitt ist ein 96-px-Fenster um den Spot, nicht das Dreifache des D4σ-Durchmessers. Auf gesamtes Bild umschalten, um das blaue ROI-Rechteck zu sehen. Die orange gestrichelte Ellipse ist der Fit, kein Beschnitt des Strahls.",
  imgAnisoPxNote: "anisotrope Pixel nicht direkt umrechenbar",
  imgSigmaBUnmeasurable: "sigma_B nicht messbar",
  imgPhysicalFromFit: "aus dem Fit (Stufe B unterdrückt)",
  imgUngatedHint: "Richtwert - keine eigene Freigabe",
  imgUngatedInfo:
    "Nur D4σ durchläuft die Freigabeprüfungen. Die 1/e2- und FWHM-Werte sind Breiten aus Profilschnitten, die Fit-4-sigma-Breite ist eine Modellbreite. Wenn D4σ unterdrückt ist, beruhen diese Werte auf dem nicht freigegebenen Fit und dienen nur der Orientierung. Die D4σ-Freigabeprüfungen umfassen Fit-Konvergenz, nicht-positive Amplitude, Residuenobergrenze, das Ellipse/ROI-Clipping-Gate, Alpha-Konsistenz, Mehrfach-Peak und Abdeckung.",
  imgResidualRoiLabel: (width, height) => `RESIDUENKARTE — ROI ${width}×${height} px`,
  imgResidualWindowLabel: (width, height) => `RESIDUENKARTE — ${width}×${height} px`,
  imgWarningTitle: (code) => IMAGE_WARNING_TITLE_DE[code] ?? code,
  warningDescription: (code, fallback) => WARNING_DESCRIPTION_DE[code as SimulationWarningCode] ?? fallback,
  imgValid: "gültig",
  imgPeak: "Peak",
  imgEncircled: "eingeschlossene Leistungsradien",
  imgModelCompare: "Modell-RMS-Reduktion",
  imgSampleCount: "Stichproben",
  imgScaleMad: "MAD",
  imgScaleIqr: "IQR",
  imgScaleFloor: "Boden",
  imgScaleZero: "Null",
  imgReasonFitNotConverged: "Fit nicht konvergiert",
  imgReasonNonpositiveAmplitude: "nicht-positive Amplitude",
  imgReasonResidualHigh: "Residuum zu hoch",
  imgReasonApertureClipped: "Ellipse durch die ROI beschnitten",
  imgReasonCoverageInsufficient: "Blende teilweise ohne Daten",
  imgReasonAlphaInconsistent: "Alpha-Konsistenz-Gate",
  imgReasonMultiPeak: "mehrere Peaks",
  imgStatusConverged: "konvergiert",
  imgStatusMaxIterations: "Iterationslimit",
  imgStatusTimeBudget: "Zeitbudget überschritten",
  imgStatusSingular: "singuläre Normalgleichungen",
  imgStatusInvalidStart: "ungültiger Start",
  imgWidthLowSignal: "schwaches Signal",
  imgWidthNonpositivePeak: "nicht-positiver Peak",
  imgWidthGap: "Lücke im Profil",
  imgMomentNonfinite: "nicht-endliche Summe",
  imgMomentNonpositiveSum: "nicht-positive Summe",
  imgMomentBackgroundDominated: "hintergrunddominiert",
  imgMomentIndefinite: "indefinite Kovarianz",
  imgMomentZeroCovariance: "Null-Kovarianz",
  imgAmbiguous: "mehrdeutig",
  imgGauss2d: "Gauss 2D",
  imgSuperGauss2d: "Super-Gauss 2D",
  imgBgDarkFrame: "Dunkelbild",
  imgBgRectMedian: "Rechteck-Median",
  imgBgRobustPlane: "Robuste Ebene",
  imgRectAdd: "Rechteck hinzufügen",
  imgRectRemove: "Entfernen",
  imgRectCorners: "Ecken-Vorlage",
  imgRectEditor: "RECHTECKE",
  imgRectHint: "Rechtecke auf leeren Hintergrund legen, nicht auf den Strahl. Die Ecken-Vorlage füllt vier Randfelder.",
  imgRectX0: "x0",
  imgRectY0: "y0",
  imgRectW: "w",
  imgRectH: "h",
  imgBgPickDark: "Dunkelbild wählen",
  imgBgDarkLoaded: (name, width, height, dtype) => `Geladen: ${name} · ${width}×${height} · ${dtype}`,
  imgSuggestedRoi: "ROI-Vorschlag",
  imgApplySuggestion: "Vorschlag übernehmen",
  imgSuggestionClamped: "An den Bildrand angepasst.",
  imgSuggestionNoiseDominated:
    "Rauschdominiert: Die Maske bedeckt einen großen Teil des Bildes unter einer nicht gemessenen Rauschskala — vor Übernahme prüfen.",
  imgSettingsReset: "Analyse-Einstellungen wurden für das neue Bild zurückgesetzt (Anzeige-Einstellungen bleiben).",
  imgSettingsAdjusted: "Einstellungen wurden an die neue Bildgröße angepasst.",
  imgSettingsDarkDtypeChanged: "Das Dunkelbild wurde entfernt, weil sich der Bilddatentyp geändert hat.",
  imgBgAutoRobustPlane: "Automatischer Hintergrund: robuste Ebene über Eckreferenzen.",
  imgBgAutoNone: "Automatischer Hintergrund: keine Hintergrundkorrektur wurde angewendet.",
  imgAutoRoi: (x0, y0, width, height) => `Automatische ROI: ${x0},${y0},${width} × ${height}`,
  imgAutoRoiNoSuggestion: "Automatische ROI: kein Vorschlag — gesamtes Bild wurde analysiert.",
  imgSymmetry: "SYMMETRIE",
  imgRotationAsymmetry: "Rotationsasymmetrie",
  imgAxialAsymmetryX: "axiale Asymmetrie X",
  imgAxialAsymmetryY: "axiale Asymmetrie Y",
  imgAlphaThreshold: "Alpha-Schwelle",
  imgMcRealizationCount: "MC-Realisierungen",
  imgMultiPeakThreshold: "Mehrfachpeak-Schwelle",
  imgProfilePlot: "PROFILSCHNITT",
  imgProfileMeasured: "gemessen",
  imgProfileGaussModel: "Gauss-Fit-Modell",
  imgProfileSuperModel: "Super-Gauss-Fit-Modell",
  imgProfileFwhmMark: "FWHM-Durchgänge",
  imgProfileE2Mark: "1/e²-Durchgänge",
  imgProfilePositionPx: "Position — px",
  imgProfilePositionUm: "Position — µm",
  imgProfileIntensity: "Intensität — Zählwerte",
  imgProfileExportPng: "Plot-PNG",
  imgProfileMissing: "Dieses Profil wurde für den aktuellen Lauf nicht freigegeben.",
  imgProfileNoModel: "Keine Modellkurve gezeichnet: Der Fit hat für diese Linie keine Parameter geliefert.",
  imgProfileResidualLane: "RESIDUENSPUR",
  imgProfileResidualIntensity: "Residuum — Zählwerte",
  imgProfileProjectionNote:
    "Eine Projektion ist eine Summe über die ROI, deshalb ist die Modellkurve die analytische Randverteilung des angepassten 2D-Gauss (Sigma aus der Kovarianz) plus dem aufsummierten Hintergrund.",
  imgProfileAxisNote: "Die Position ist der vorzeichenbehaftete Abstand vom Profilzentrum entlang der Profilrichtung.",
  imgSuggestionCalloutTighter: "Dieser Lauf schlägt eine engere ROI vor — übernehmen und neu analysieren.",
  imgSuggestionCalloutWider: "Dieser Lauf schlägt eine weitere ROI vor — übernehmen und neu analysieren.",
  imgSuggestionCalloutShifted: "Dieser Lauf schlägt eine anders platzierte ROI vor — übernehmen und neu analysieren.",
  imgSuggestionCalloutNumbers: (width, height, x0, y0, analyzedWidth, analyzedHeight, areaPercent) =>
    `Vorschlag ${width}×${height} px bei x0 ${x0}, y0 ${y0} · Fläche ${areaPercent} gegenüber dem analysierten ${analyzedWidth}×${analyzedHeight} px.`,
  imgSuggestionCalloutWhy:
    "Der Vorschlag ist iterativ — jeder Lauf berechnet ihn aus dem korrigierten Bild und der Rauschskala dieses Laufs neu; nach einer übernommenen Änderung kann er sich weiter verfeinern.",
  imgApplySuggestionRun: "Übernehmen und neu analysieren",
  imgRoiFitNotNarrowed: "Profil ist nicht gaußförmig — die ROI wird nicht weiter verengt.",
  imgDrawTargetRoi: "Mess-ROI",
  imgDrawTargetBgRect: "Hintergrund-Rechteck",
  imgLegendBgRect: "Hintergrund-Rechteck",
  imgBgDarkDimMismatch: (darkWidth, darkHeight, imageWidth, imageHeight) =>
    `Die Maße des Dunkelbildes ${darkWidth}×${darkHeight} passen nicht zu den Bildmaßen ${imageWidth}×${imageHeight}.`,
  imgBgDarkDecodeFailed: "Die Dunkelbild-Datei konnte nicht gelesen werden.",
  imgBgDarkDtypeMismatch: (darkDtype, imageDtype) =>
    `Der Datentyp des Dunkelbildes ${darkDtype} passt nicht zum Bilddatentyp ${imageDtype}.`,
};

/**
 * Also the single place where the number formatter learns the language. Every
 * render path starts with `strings(S.lang)`, so `format.ts` can localize its
 * ~120 call sites without threading a `lang` parameter through all of them.
 */
export function strings(lang: Lang): Strings {
  setDisplayLang(lang);
  return lang === "de" ? de : en;
}

export function resolveLang(stored: string | null, navigatorLanguage: string | undefined): Lang {
  if (stored === "de" || stored === "en") return stored;
  if ((navigatorLanguage ?? "").toLowerCase().startsWith("de")) return "de";
  return "en";
}

export function loadLang(): Lang {
  let stored: string | null = null;
  try {
    stored = localStorage.getItem("modeforge-lang");
  } catch {
    stored = null;
  }
  let navigatorLanguage: string | undefined;
  try {
    if (typeof window !== "undefined" && typeof navigator !== "undefined") {
      navigatorLanguage = navigator.language;
    }
  } catch {
    navigatorLanguage = undefined;
  }
  return resolveLang(stored, navigatorLanguage);
}

export function saveLang(lang: Lang): void {
  try {
    localStorage.setItem("modeforge-lang", lang);
  } catch {
    /* ignore */
  }
}

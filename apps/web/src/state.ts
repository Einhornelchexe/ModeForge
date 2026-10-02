// Workbench state model and presets, ported from the Claude Design source.

import type {
  BeamWidthBasis,
  BeamWidthMeasurement,
  CausticCampaignFit,
  CausticFrameObservation,
  CausticPlaneGroup,
  HeadlessJobResult,
  ImageBackgroundInput,
  ImageAnalysisResult,
  MaterialModel,
  MeasuredEnvelopeResult,
  MeasuredSourceEnsemble,
  MeasurementTrain,
  MeasurementTrainRecoverJobResult,
  ModeForgeProject,
  PulseInput,
  PreservedFitOrder,
  RecoveryContractMode,
  SimulationWarning,
  SourceRecoveryModel,
  SourceRecoverySampling,
  TwoLensOptimizationResult,
  ValidationResult,
} from "../../../packages/api/src/index.ts";
import {
  causticHandoffIdentity,
  causticHandoffIdentityChanged,
  detachProvenanceIfChanged,
  effectivePlaneStatus,
} from "../../../packages/api/src/index.ts";
import { formatZDisplay } from "./caustic-z-assist.ts";
import type { Lang } from "./i18n.ts";
import { loadLang } from "./i18n.ts";
import type { MeasurementTrainFormDraft, RecoveryDeclarationDraft } from "./measurement-train-form.ts";
import { INITIAL_RECOVERY_DECLARATION_DRAFT, initialMeasurementTrainDraft } from "./measurement-train-form.ts";
import type { MeasurementTrainResultViewmodel } from "./views/measurement-train.ts";

export type Tab = "beamline" | "optimizer" | "import" | "fit" | "field" | "image" | "caustic";

export type PulseDraft = {
  averagePowerW: number;
  repetitionRateHz: number;
  pulseEnergyJ: number;
  durationFwhmS: number;
  shape: PulseInput["shape"];
};

export type OptLensDraft = { id: string; f: string; ap: string };

export type OptState = {
  lenses: OptLensDraft[];
  l1From: string;
  l1To: string;
  l1Step: string;
  l2From: string;
  l2To: string;
  l2Step: string;
  targetZ: string;
  targetRadius: string;
  targetWaistRadius: string;
  targetWaistZ: string;
  minSep: string;
  marginMin: string;
  maxResults: string;
  sensOn: boolean;
  sensShift: string;
  sensFocal: string;
  sensM2: string;
  usePulse: boolean;
};

export type ZmxJob = ValidationResult<Extract<HeadlessJobResult, { kind: "zmx-import" }>>;
export type AgfJob = ValidationResult<Extract<HeadlessJobResult, { kind: "agf-import" }>>;
export type FitJobResult = Extract<HeadlessJobResult, { kind: "measured-beam-fit" }>["result"];
export type FieldJobResult = Extract<HeadlessJobResult, { kind: "field-fresnel" }>["result"];
export type FieldBeamlineResult = Extract<HeadlessJobResult, { kind: "field-beamline" }>["result"];

export type ImportState = {
  zmxText: string;
  agfText: string;
  lambda: string;
  zmx: ZmxJob | null;
  agf: AgfJob | null;
  session: MaterialModel[];
  adoptedCount: number;
};

export type FitState = {
  csv: string;
  basis: BeamWidthBasis;
  lambda: string;
  res: FitJobResult | null;
  meas: BeamWidthMeasurement[] | null;
  errs: string[];
};

export type FieldState = {
  mode: "beamline" | "source";
  n: string;
  dx: string;
  lambda: string;
  waist: string;
  apOn: boolean;
  ap: string;
  dist: string;
  bz: string;
  method: "fresnel" | "angular-spectrum";
  sp: "ideal" | "real-sag";
  srcMode: "gauss" | "hg" | "lg";
  mp1: string;
  mp2: string;
  res: FieldJobResult | null;
  resB: FieldBeamlineResult | null;
  busy: boolean;
  progress: { done: number; total: number } | null;
  errs: string[];
};

// Image analyzer tab (S18e-C). Binary pixel data is intentionally NOT kept in
// this state object: the decoded image lives in module scope of main.ts (like
// the worker handles) and this slice only carries the UI metadata, the
// controls and the released analysis result. `phase` distinguishes the decode
// op from the analyze op while busy; `render` is the v1 raw Float32 copy the
// canvas colormap reads (display-only, no physics in the UI). `decodedDtype`
// is the decoder's original dtype of the main image (the render copy is
// always float32). The only pixel-carrying exception is `darkFrame`: a
// user-picked reference frame, stored as float32 after the dark-lane cast,
// used by the decoder and analyzer in main.ts.
export type BgRect = { x0: number; y0: number; width: number; height: number };
export type ImageBgMethod = "none" | "manual-offset" | "dark-frame" | "rect-median" | "robust-plane" | "auto";
export type ImageRoiMode = "full" | "rect" | "auto";
export type ImageDrawTarget = "roi" | "bg-rect";
export type ImagePreviewView = "closeup" | "full";

export type NumericDraftOptions = { optional?: boolean; infinity?: boolean };

// S22 residual-scale editing must keep decimal prefixes such as "0." and
// "1e" as visible drafts until they become complete numbers. The strict
// decimal grammar also rejects JavaScript-only forms such as hexadecimal
// "0x10". For every pre-existing non-optional numeric field, blank and
// whitespace-only input intentionally retain Number's historical zero value.
export function completeNumber(raw: string): number | null {
  const trimmed = raw.trim();
  if (trimmed === "") return null;
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(trimmed)) return null;
  const value = Number(trimmed);
  return Number.isFinite(value) ? value : null;
}

export function numericDraftValue(raw: string, opts: NumericDraftOptions = {}): number | undefined | "Infinity" | null {
  const trimmed = raw.trim();
  if (trimmed === "") return opts.optional ? undefined : 0;
  if (opts.infinity && /^inf(inity)?$/i.test(trimmed)) return "Infinity";
  return completeNumber(raw);
}

export function bgRectEditorAvailable(method: ImageBgMethod): boolean {
  return method === "rect-median" || method === "robust-plane";
}

// A background-rectangle target is meaningful only while its editor is
// rendered. This keeps every method transition on the established ROI drag
// path unless the operator explicitly has a rectangle-capable method open.
export function normalizeImageDrawTarget(drawTarget: ImageDrawTarget, method: ImageBgMethod): ImageDrawTarget {
  return drawTarget === "bg-rect" && bgRectEditorAvailable(method) ? "bg-rect" : "roi";
}

export type ImageRectHandle = "n" | "s" | "e" | "w" | "nw" | "ne" | "sw" | "se";
export type BgRectEditHit = { index: number; rect: BgRect; hit: ImageRectHandle | "move" };
export type IdleImagePointerAction =
  | { kind: "roi-resize"; handle: ImageRectHandle; rect: BgRect }
  | { kind: "roi-move"; rect: BgRect }
  | { kind: "roi-create" }
  | { kind: "bg-rect"; index: number; rect: BgRect; hit: ImageRectHandle | "move" };

export function hitRoiEdit(
  rect: BgRect,
  pt: { x: number; y: number },
  hitPx: number,
  imgW: number,
  imgH: number,
  target: ImageDrawTarget,
): ImageRectHandle | "move" | null {
  const x0 = rect.x0;
  const y0 = rect.y0;
  const x1 = rect.x0 + rect.width;
  const y1 = rect.y0 + rect.height;
  const nearL = Math.abs(pt.x - x0) <= hitPx;
  const nearR = Math.abs(pt.x - x1) <= hitPx;
  const nearT = Math.abs(pt.y - y0) <= hitPx;
  const nearB = Math.abs(pt.y - y1) <= hitPx;
  const inX = pt.x >= x0 - hitPx && pt.x <= x1 + hitPx;
  const inY = pt.y >= y0 - hitPx && pt.y <= y1 + hitPx;
  if (nearT && nearL) return "nw";
  if (nearT && nearR) return "ne";
  if (nearB && nearL) return "sw";
  if (nearB && nearR) return "se";
  if (nearT && inX) return "n";
  if (nearB && inX) return "s";
  if (nearL && inY) return "w";
  if (nearR && inY) return "e";
  if (pt.x >= x0 && pt.x <= x1 && pt.y >= y0 && pt.y <= y1) {
    // This no-move rule is ROI-specific: near-full-frame background samples remain movable.
    const frameArea = imgW * imgH;
    if (target === "roi" && frameArea > 0 && (rect.width * rect.height) / frameArea >= 0.98) return null;
    return "move";
  }
  return null;
}

export function hitUserBgRectEdit(
  rects: readonly BgRect[],
  pt: { x: number; y: number },
  hitPx: number,
  imgW: number,
  imgH: number,
): BgRectEditHit | null {
  // Later rectangles paint above earlier rectangles, so they also own an
  // overlap during hit testing. This keeps selection, move and resize
  // deterministic when reference samples overlap.
  for (let index = rects.length - 1; index >= 0; index -= 1) {
    const rect = rects[index];
    const hit = hitRoiEdit(rect, pt, hitPx, imgW, imgH, "bg-rect");
    if (hit) return { index, rect, hit };
  }
  return null;
}

// Idle pointer (draw toggle off): ROI resize handles win, then a user
// background rectangle, then ROI move/create. Display-only auto corner
// rects are never passed in as userBgRects.
export function resolveIdleImagePointerAction(input: {
  bgMethod: ImageBgMethod;
  userBgRects: readonly BgRect[];
  roi: BgRect | null;
  point: { x: number; y: number };
  hitPx: number;
  imageWidth: number;
  imageHeight: number;
}): IdleImagePointerAction {
  const roiHit = input.roi ? hitRoiEdit(input.roi, input.point, input.hitPx, input.imageWidth, input.imageHeight, "roi") : null;
  if (roiHit && roiHit !== "move" && input.roi) {
    return { kind: "roi-resize", handle: roiHit, rect: input.roi };
  }
  if (bgRectEditorAvailable(input.bgMethod) && input.userBgRects.length > 0) {
    const bgHit = hitUserBgRectEdit(input.userBgRects, input.point, input.hitPx, input.imageWidth, input.imageHeight);
    if (bgHit) return { kind: "bg-rect", index: bgHit.index, rect: bgHit.rect, hit: bgHit.hit };
  }
  if (roiHit === "move" && input.roi) return { kind: "roi-move", rect: input.roi };
  return { kind: "roi-create" };
}

// Keep the full-frame override paired with the draw-target transition that
// caused it.  In particular, this avoids leaving the preview forced to full
// after an indirect exit such as applying an ROI suggestion or changing the
// background method.
export type ImageDrawModeState = Pick<ImageTabState, "bgMethod" | "drawTarget" | "previewView" | "previewViewBeforeBgDraw">;

export function transitionImageDrawMode(
  state: ImageDrawModeState,
  bgMethod: ImageBgMethod,
  requestedDrawTarget: ImageDrawTarget,
): ImageDrawModeState {
  const currentDrawTarget = normalizeImageDrawTarget(state.drawTarget, state.bgMethod);
  const drawTarget = normalizeImageDrawTarget(requestedDrawTarget, bgMethod);
  if (currentDrawTarget === "roi" && drawTarget === "bg-rect") {
    return { bgMethod, drawTarget, previewView: "full", previewViewBeforeBgDraw: state.previewView };
  }
  if (currentDrawTarget === "bg-rect" && drawTarget === "roi") {
    return {
      bgMethod,
      drawTarget,
      previewView: state.previewViewBeforeBgDraw ?? state.previewView,
      previewViewBeforeBgDraw: null,
    };
  }
  return { bgMethod, drawTarget, previewView: state.previewView, previewViewBeforeBgDraw: state.previewViewBeforeBgDraw };
}

// A direct view selection is an explicit operator preference. It must win
// over a remembered view when the background-draw mode later exits.
export function selectImagePreviewView(previewView: ImagePreviewView): Pick<ImageTabState, "previewView" | "previewViewBeforeBgDraw"> {
  return { previewView, previewViewBeforeBgDraw: null };
}

// Both suggestion buttons share this reducer, so accepting a proposal always
// leaves background-rectangle drawing before it writes the ROI draft.
export function applySuggestedImageRoi(
  state: ImageDrawModeState,
  rect: BgRect,
): ImageDrawModeState & Pick<ImageTabState, "roiMode" | "roiX0" | "roiY0" | "roiW" | "roiH"> {
  return {
    ...transitionImageDrawMode(state, state.bgMethod, "roi"),
    roiMode: "rect",
    roiX0: String(rect.x0),
    roiY0: String(rect.y0),
    roiW: String(rect.width),
    roiH: String(rect.height),
  };
}
// Which of the six released line profiles the profile plot draws. Display
// selection only — the engine always releases all six.
export type ImageProfileKey = "cutX" | "cutY" | "projectionX" | "projectionY" | "axisMajor" | "axisMinor";
export type ImageColorMap = "gray" | "turbo" | "viridis";
// Residual controls are display-only. They never alter an analysis request or
// a saved project.
export type ImageResidualMode = "counts" | "percent-peak" | "sigma";
export type DarkFrameDraft = {
  name: string;
  width: number;
  height: number;
  // The decoder's dtype is retained for an honest loaded-frame note; `dtype`
  // remains float32 because the analysis engine receives the converted copy.
  sourceDtype: string;
  dtype: string;
  pixels: Float32Array;
};
export type DarkError =
  | { kind: "dimensions"; darkWidth: number; darkHeight: number; imageWidth: number; imageHeight: number }
  | { kind: "decode"; detail: string[] }
  | { kind: "dtype"; darkDtype: string; imageDtype: string };
export type ImageTabState = {
  fileName: string;
  loaded: boolean;
  busy: boolean;
  phase: "decode" | "analyze" | null;
  width: number;
  height: number;
  decodedDtype: string;
  page: string;
  pageCount: number;
  channel: string;
  channels: string[];
  calX: string;
  calY: string;
  bgMethod: ImageBgMethod;
  bgOffset: string;
  bgRects: BgRect[];
  // Canvas drag target. Background rectangles are editable only for the two
  // rectangle-backed background methods; method transitions normalize this to
  // ROI so the established ROI drag path remains the fallback.
  drawTarget: ImageDrawTarget;
  // The selected background rectangle survives method changes and is clamped
  // to a valid rectangle whenever the list changes.
  activeBgRectIndex: number | null;
  darkFrame: DarkFrameDraft | null;
  darkError: DarkError | null;
  roiMode: ImageRoiMode;
  roiX0: string;
  roiY0: string;
  roiW: string;
  roiH: string;
  // Display framing only — close-up (3×D4) or full sensor. Not the analysis ROI.
  previewView: ImagePreviewView;
  // While background rectangles are drawn, the preview is forced to full
  // frame. This saves the operator's prior framing for the matching exit.
  previewViewBeforeBgDraw: ImagePreviewView | null;
  // Display-only color map for the preview blit. Default gray is the current
  // linear 8-bit stretch; turbo/viridis are LUTs over that same stretch.
  colorMap: ImageColorMap;
  // Profile plot selection (display only).
  profileKey: ImageProfileKey;
  // The manual shared S scale is stored in counts so a mode switch merely
  // relabels it, just as it relabels the residual maps.
  residualMode: ImageResidualMode;
  residualManualScaleCounts: number | null;
  // Non-shrink note of the "ROI from fit" button: the rectangle key
  // `${x0}:${y0}:${width}:${height}` the note was raised for. The note is
  // rendered only while the draft rectangle still has that key, so ANY later
  // change to the rectangle (button, suggestion, typing, drag) clears it
  // without a reset call in every one of those paths.
  roiFitNote: string | null;
  roiClampNote: string | null;
  result: ImageAnalysisResult | null;
  render: { kind: "raw"; pixels: Float32Array } | null;
  errs: string[];
  // Monotonic token: load/re-decode bumps it so an in-flight analyze cannot
  // write into a later image. Same idea as the field-tab job token.
  imageJobGeneration: number;
  settingsNote: "reset" | "adjusted" | "dark-dtype-changed" | null;
  // [UX-B] Campaign context for a frame opened from the caustic viewer. Display
  // only — the analyzer does not take these statements as inputs. The campaign
  // ROI is an overlay suggestion, not the analysis rectangle.
  causticHandoff: null | {
    cameraLutKnown: boolean;
    detectorLinearityConfirmed: boolean;
    flatFieldStatus: "applied" | "verified-negligible" | "unknown";
    zMm: number;
    planeStatus: "usable" | "review" | "blocked";
    roi: { x0: number; y0: number; width: number; height: number };
    d4SigmaXmm: number;
    d4SigmaYmm: number;
  };
};

export type CausticCampaignRow = {
  id: string;
  sourceFileId: string;
  fileName: string;
  pageIndex: number;
  zMm: string;
  groupId: string;
  included: boolean;
  /**
   * z suggested by an OME mapping of kind `derived` (1C-F: computed from
   * `Pixels/@PhysicalSizeZ` and the plane index, NOT read from
   * `Plane/@PositionZ`). It is a nominal step, not a measured stage position,
   * so it is held here and only copied into `zMm` once the operator confirms
   * it. Absent for every other mapping kind.
   */
  derivedZMm?: string;
};

export type CausticFileEntry = {
  sourceFileId: string;
  fileName: string;
  pageCount: number;
  // `derived` is a full frame table whose z column was computed from
  // PhysicalSizeZ instead of read from Plane/@PositionZ (1C-F, F-03); it is
  // shown as "derived, please check" and its z is only adopted on confirmation.
  // An OME mapping this build does not recognise at all is reported as
  // `ambiguous`, never as a trustworthy kind: an unknown mapping must reach the
  // operator as "check this", not as a silent unique map.
  omeKind: "absent" | "unique" | "derived" | "ambiguous" | "unknown";
  /** Why the z column of a `derived` mapping is derived; empty otherwise. */
  derivedReason?: string;
  warnings: string[];
  /**
   * False for an entry restored from a bundle: the campaign rows are back but
   * the pixel source is not, so observing is blocked until the operator picks
   * the files again (F-32).
   */
  loaded: boolean;
};

export type CausticFlowStepId = "files" | "calibration" | "observe" | "fit" | "handoff";
export type CausticFlowStepStatus = "open" | "done" | "blocked";
export type CausticFlowStep = { id: CausticFlowStepId; status: CausticFlowStepStatus; reasons: string[] };
/**
 * U-04: "running" is its own kind. While a job runs there IS no next step the
 * operator should take, so the stepper must not offer one. It used to answer
 * `{ kind: "act", act: "caustic-abort" }`, which the flow bar renders as the
 * big green primary button — for thirty-seven seconds the most prominent
 * control on the page read "Continue: Abort" and the abort button in the side
 * column was outlined green as "your next step". Following the guidance threw
 * the run away.
 */
export type CausticFlowNextClick =
  | { kind: "none" }
  | { kind: "running" }
  | { kind: "act"; act: string }
  | { kind: "field"; key: string };
export type CausticFlowFocusTarget = `act:${string}` | `k:${string}` | `anchor:${string}`;
export type CausticMissingStatementId = "mapping" | "lut" | "linearity" | "flat-field";
export const CAUSTIC_STATEMENT_TOTAL = 4;

export type CausticBackgroundMethod = "auto" | "none";

export type CausticTabState = {
  files: CausticFileEntry[];
  rows: CausticCampaignRow[];
  observations: Record<string, CausticFrameObservation>;
  groups: CausticPlaneGroup[];
  fit: CausticCampaignFit | null;
  ensemble: MeasuredSourceEnsemble | null;
  /** Stage 5c: the complete fit order the adopted fit was computed from (groups incl. excluded frames, weighting, shared errors, product, calibration, fit options, draws). It belongs to the fit: every fit invalidation drops it, a refit replaces it, beamline, power or language changes keep it. */
  fitOrder: PreservedFitOrder | null;
  envelope: MeasuredEnvelopeResult | null;
  selectedRowId: string | null;
  /** UI chrome only — not part of `CausticCampaignContext`. */
  zGroupOpen: Record<string, boolean>;
  overrideOpen: boolean;
  // [UX-B] Frame viewer chrome only — no pixels in state.
  viewerOpen: boolean;
  viewerRowId: string | null;
  viewerPreviewView: ImagePreviewView;
  viewerColorMap: ImageColorMap;
  viewerPhase: "idle" | "render";
  viewerErrs: string[];
  /** [UX-B] Default on: show the background-subtracted view. */
  viewerShowCorrected: boolean;
  /** [UX-B] Off by default: overlay the background reference rectangles. */
  viewerShowBgRects: boolean;
  overrideReason: string;
  reviewHandoffConfirmed: boolean;
  mappingConfirmed: boolean;
  // Radiometry confirmations (F-12). These are operator statements, not
  // container facts: bit depth, channel, ICC presence and the linearization
  // status are derived from the decoded container in the worker. The defaults
  // below are all "not confirmed", which leaves every plane on `review` by the
  // section-2 radiometry gates — the honest verdict for an unknown camera.
  cameraLutKnown: boolean;
  detectorLinearityConfirmed: boolean;
  flatFieldStatus: "applied" | "verified-negligible" | "unknown";
  pitchX: string;
  pitchY: string;
  wavelengthUm: string;
  zRefMm: string;
  backgroundMethod: CausticBackgroundMethod;
  powerW: string;
  busy: boolean;
  phase: "preflight" | "observe" | "aggregate" | "fit" | "propagate" | "bundle" | null;
  errs: string[];
  provenanceDetached: boolean;
  bundleNote: string | null;
  // 1C-G/4: what the running job is doing. `total === 0` means "no countable
  // unit of work" — the bar is then indeterminate and only names the phase.
  progress: CausticProgress | null;
  // 1C-G/1: the aperture-plane card on the beamline tab is collapsed by
  // default; the open flag lives in the state because every render replaces the
  // DOM and a <details> element would snap shut on the next keystroke.
  aperturePanelOpen: boolean;
  // [UX-A] UI chrome only — not part of `CausticCampaignContext`.
  flowHintDismissed: boolean;
  /** Last review/hint jump; next-click follows this until that target is done. */
  flowFocusPin: CausticFlowFocusTarget | null;
  /** Fit object handed off; identity-compared so a new fit re-enables adopt. */
  adoptedFit: CausticCampaignFit | null;
  adoptedEnsemble: MeasuredSourceEnsemble | null;
  handoffNote: boolean;
  /** UI chrome: how many observations the last camera/setup change discarded. */
  discardedObservationCount: number;
  // ── [I4b] measurement train ──────────────────────────────────────────
  //
  // Four fields, and each of them is state the interface cannot re-derive:
  //
  //  * `setupMode` is the operator's answer to "how was this measured". It is
  //    a CHOICE, not a consequence of the data, and views/caustic.ts reads it
  //    to decide between the direct handoff row and the train card.
  //  * `trainDraft` holds the typed text exactly as entered, so switching
  //    between thin lens and file keeps BOTH sets of entries instead of
  //    rebuilding one of them from a parsed value.
  //  * `trainResult` is the viewmodel the train card renders. It is dropped on
  //    every setup change (the back-calculation it describes is gone), which is
  //    why it cannot live inside the draft.
  //  * `trainEligibility` is the STRUCTURED release decision behind that
  //    viewmodel. The viewmodel only carries a rendered reason string; the
  //    adoption gate needs the reason codes themselves to tell a model block
  //    from a conditioning block, and those codes are also what gets rendered
  //    EN/DE.
  /** "direct" until the operator says the beam was measured behind an optic. */
  setupMode: "direct" | "train";
  trainDraft: MeasurementTrainFormDraft;
  trainResult: MeasurementTrainResultViewmodel | null;
  trainEligibility: { allowed: boolean; reasons: string[] } | null;
  // ── Stage 5c: the operator's declarations for the fresh contract ──────
  //
  // Both are statements of the operator, not derivations, and neither is part
  // of the train or of the fit. A new campaign (initial state, project or
  // bundle import through campaignFromProjectArchive) starts them afresh:
  // unconfirmed, "unspecified", confirmation off, archive first. A refit, a
  // fit invalidation or a train edit KEEPS them: what they state is the
  // operator's knowledge about the source and the sampling, and a changed
  // fit or train needs a new contract CHECK (every diagnosis prepares the
  // contract anew through the package), not new statements.
  /** The three declarations of the fresh path; only the card's controls change them. */
  declarationDraft: RecoveryDeclarationDraft;
  /** "prefer-archive" until the operator explicitly declares again ("replace-explicitly"). */
  contractMode: RecoveryContractMode;
  // ── Stage 5a: identities, tickets and ownership (session state only) ──
  /** The back-calculation behind `trainResult`; set and cleared together with it. */
  lastTrainRecovery: CausticTrainRecovery | null;
  /** Campaign C that owns `trainDraft` and `setupMode`; survives a fit invalidation. */
  trainDraftCampaign: string | null;
  /** One monotone ticket per job area. C/M/R are identities, not tickets. */
  tickets: CampaignTickets;
  /** Concrete runtime owners; `busy` without an owner is a writer not converted yet. */
  busyOwner: CampaignOwner | null;
  progressOwner: CampaignOwner | null;
};

/** 1C-G/4: the phases a progress bar can show. */
export type CausticProgressPhase = "preflight" | "observe" | "fit" | "propagate" | "bundle";

export type CausticProgress = {
  phase: CausticProgressPhase;
  /** Units of work finished. Always 0 for an indeterminate phase. */
  done: number;
  /** Units of work in total, or 0 when the phase has no countable unit. */
  total: number;
  /** What is being worked on right now (file name + page, or a sub-phase). */
  label: string;
  /** Wall clock of the start, from Date.now(). UI only — no fingerprint sees it. */
  startedAt: number;
};

/**
 * 1C-G/4: remaining time from the mean duration of the units already finished.
 * Null while nothing is finished yet (no mean to extrapolate) and for every
 * indeterminate phase.
 */
export function estimateRemainingMs(progress: CausticProgress, nowMs: number): number | null {
  if (progress.total <= 0 || progress.done <= 0 || progress.done >= progress.total) return null;
  const elapsed = nowMs - progress.startedAt;
  if (!(elapsed > 0)) return null;
  return (elapsed / progress.done) * (progress.total - progress.done);
}

/** Completed fraction in [0, 1]; 0 for an indeterminate phase. */
export function progressFraction(progress: CausticProgress): number {
  if (progress.total <= 0) return 0;
  return Math.max(0, Math.min(1, progress.done / progress.total));
}

/**
 * 1C-G/1: the aperture-plane card is only rendered while a measured moment
 * source is actually active — a moment beam WITH provenance and a stored
 * measured source. Without one there is nothing to say about the planes, so the
 * panel stays away entirely instead of showing eight rows of dashes.
 */
export function measuredMomentSourceActive(project: ModeForgeProject): boolean {
  const beam = project.beam;
  return beam.kind === "moment" && beam.provenance !== undefined && project.measuredSource !== undefined;
}

// ── 1C-G/3: view snapshot (scroll offsets + focus/caret) ───────────────
//
// Every render replaces the whole app subtree with innerHTML, which resets the
// scroll offset of EVERY scroll container in it and drops the focus. The old
// restore looked at a fixed list of five selectors and only ever at the FIRST
// match of each, so the campaign table's own scroll box
// (.caustic-table-wrap, max-height 280px over 36 rows) was never restored:
// typing a z value in a lower row snapped the table back to row 1. The pure
// functions below carry the whole rule; main.ts only reads and writes the DOM.

/** One scroll container as the DOM reports it. `key` has to be stable across renders. */
export type ScrollMetrics = {
  key: string;
  top: number;
  left: number;
  /** scrollHeight - clientHeight, already clamped to >= 0 by the caller. */
  maxTop: number;
  /** scrollWidth - clientWidth, already clamped to >= 0 by the caller. */
  maxLeft: number;
};

export type ScrollPosition = { key: string; top: number; left: number };

/** The focused control, addressed the way the next render can find it again. */
export type FocusSnapshot = {
  selector: string;
  selectionStart: number | null;
  selectionEnd: number | null;
};

export type ViewSnapshot = {
  scroll: ScrollPosition[];
  focus: FocusSnapshot | null;
};

export function captureViewSnapshot(scrollables: readonly ScrollMetrics[], focus: FocusSnapshot | null): ViewSnapshot {
  return {
    scroll: scrollables.map((entry) => ({ key: entry.key, top: entry.top, left: entry.left })),
    focus,
  };
}

/**
 * What to write back after the render. A container that is gone is dropped
 * (writing to it would throw), and every offset is clamped into the range the
 * NEW layout allows — a shorter table cannot be scrolled to the old offset, and
 * an unclamped write would silently land at the maximum and read as a jump.
 */
export function viewRestorePlan(snapshot: ViewSnapshot, scrollables: readonly ScrollMetrics[]): ViewSnapshot {
  const current = new Map(scrollables.map((entry) => [entry.key, entry]));
  const scroll: ScrollPosition[] = [];
  for (const wanted of snapshot.scroll) {
    const now = current.get(wanted.key);
    if (now === undefined) continue;
    scroll.push({
      key: wanted.key,
      top: Math.min(Math.max(0, wanted.top), now.maxTop),
      left: Math.min(Math.max(0, wanted.left), now.maxLeft),
    });
  }
  return { scroll, focus: snapshot.focus };
}

/**
 * Split a restore into the synchronous pass (scroll + caret) and the rAF pass
 * (scroll only). The rAF pass must not rewrite focus: a second applyFocusPlan
 * after innerHTML reapplies a stale caret and is what turned "1e" into "e1".
 */
export function viewRestorePlanForPass(
  snapshot: ViewSnapshot,
  scrollables: readonly ScrollMetrics[],
  pass: "sync" | "raf",
): ViewSnapshot {
  const plan = viewRestorePlan(snapshot, scrollables);
  if (pass === "raf") return { scroll: plan.scroll, focus: null };
  return plan;
}

/**
 * Stable address of the focused control. `data-k` is unique per field, so it
 * wins; a button is addressed by its action plus the payload attribute it
 * carries (data-arg, or data-i for the background-rectangle rows).
 * `escape` is CSS.escape in the browser and a plain identity/stub in tests —
 * the function itself stays free of DOM globals.
 */
export function focusSelectorFor(
  attributes: { k?: string; act?: string; arg?: string; i?: string },
  escape: (value: string) => string,
): string | null {
  if (attributes.k !== undefined && attributes.k !== "") return `[data-k="${escape(attributes.k)}"]`;
  const act = attributes.act;
  if (act === undefined || act === "") return null;
  let selector = `[data-act="${escape(act)}"]`;
  if (attributes.arg !== undefined && attributes.arg !== "") selector += `[data-arg="${escape(attributes.arg)}"]`;
  if (attributes.i !== undefined && attributes.i !== "") selector += `[data-i="${escape(attributes.i)}"]`;
  return selector;
}

export function initialCausticTabState(): CausticTabState {
  return {
    files: [],
    rows: [],
    observations: {},
    groups: [],
    fit: null,
    ensemble: null,
    fitOrder: null,
    envelope: null,
    selectedRowId: null,
    zGroupOpen: {},
    overrideOpen: false,
    viewerOpen: false,
    viewerRowId: null,
    viewerPreviewView: "closeup",
    viewerColorMap: "gray",
    viewerPhase: "idle",
    viewerErrs: [],
    viewerShowCorrected: true,
    viewerShowBgRects: false,
    overrideReason: "",
    reviewHandoffConfirmed: false,
    mappingConfirmed: false,
    cameraLutKnown: false,
    detectorLinearityConfirmed: false,
    flatFieldStatus: "unknown",
    pitchX: "3.45",
    pitchY: "3.45",
    wavelengthUm: "1.064",
    zRefMm: "",
    backgroundMethod: "auto",
    powerW: "1",
    busy: false,
    phase: null,
    errs: [],
    provenanceDetached: false,
    bundleNote: null,
    progress: null,
    aperturePanelOpen: false,
    // [UX-A] UI chrome only — not part of `CausticCampaignContext`.
    flowHintDismissed: false,
    flowFocusPin: null,
    adoptedFit: null,
    adoptedEnsemble: null,
    handoffNote: false,
    discardedObservationCount: 0,
    // [I4b] "Directly measured" is the default setup; the train card only
    // appears once the operator says otherwise.
    setupMode: "direct",
    trainDraft: initialMeasurementTrainDraft(),
    trainResult: null,
    trainEligibility: null,
    // Stage 5c: plan start values - axes unconfirmed, dependence unspecified, confirmation off.
    declarationDraft: { ...INITIAL_RECOVERY_DECLARATION_DRAFT },
    contractMode: "prefer-archive",
    lastTrainRecovery: null,
    trainDraftCampaign: null,
    tickets: { A: 0, O: 0, F: 0, I: 0, Q: 0, T: 0 },
    busyOwner: null,
    progressOwner: null,
  };
}

/**
 * F-31: an empty z_ref draft means "not set", not zero. `Number("")` is 0, so
 * the old fallback to the last group plane was dead code and the field was
 * written back as "0". Only a complete finite number counts as a setting.
 */
export function resolveCausticZRefMm(draft: string, fallbackZMm: number): number {
  const value = completeNumber(draft);
  return value === null ? fallbackZMm : value;
}

// ── Stage 5a: campaign identities, job tickets, ownership, transitions ──
//
// C/M/R only compare values the fit, the ensemble and the archived recovery
// contract already carry: no digest is formed here and no physics runs. Every
// job area has its own monotone ticket (A reading the frame tables, O observe,
// F fit, I campaign/project import, Q source import, T optic import). P and V
// stay the propagation and viewer generations of main.ts; a transition only
// reports what has to happen to them, because their timers, caches, pins and
// observers are browser resources that live there.

export type CampaignIdentityDecision = "same" | "different" | "unknown";

/** M: C plus fit and ensemble identity; members the archive does not carry are explicit null. */
export type CampaignIdentityM = {
  campaignFingerprint: string | null;
  fitFingerprint: string | null;
  source: string | null;
  ensembleDigest: string | null;
  calibrationDigest: string | null;
  generationRecipe: string | null;
};

/** R: M plus what a back-calculation was computed with, as the train and the archived contract state it. */
export type CampaignIdentityR = CampaignIdentityM & {
  trainFingerprint: string | null;
  axes: string | null;
  modelStatus: string | null;
  modelReasons: readonly string[] | null;
  evidenceDigest: string | null;
  sampling: unknown;
  calculationVersion: string | null;
};

function knownText(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

/** C is the fit's own campaign fingerprint; a missing one is unknown, never equal. */
export function campaignIdentityC(fit: { campaignFingerprint?: unknown } | null | undefined): string | null {
  return knownText(fit?.campaignFingerprint);
}

export function campaignIdentityM(
  fit: CausticCampaignFit | null,
  ensemble: MeasuredSourceEnsemble | null,
): CampaignIdentityM | null {
  if (fit === null) return null;
  return {
    campaignFingerprint: campaignIdentityC(fit),
    fitFingerprint: knownText(fit.fingerprint),
    source: knownText(fit.source),
    ensembleDigest: knownText(ensemble?.digest),
    calibrationDigest: knownText(ensemble?.calibrationDigest),
    generationRecipe: knownText(ensemble?.generationRecipe),
  };
}

/** Model and sampling come from the archived contract; the interface states neither. */
export function campaignIdentityR(
  m: CampaignIdentityM | null,
  recovery: {
    trainFingerprint: string | null;
    model: { axes: string; status: string; reasons: readonly string[]; evidenceDigest: string } | null;
    sampling: unknown;
    calculationVersion: string | null;
  },
): CampaignIdentityR | null {
  if (m === null) return null;
  const model = recovery.model;
  return {
    ...m,
    trainFingerprint: knownText(recovery.trainFingerprint),
    axes: knownText(model?.axes),
    modelStatus: knownText(model?.status),
    modelReasons: model === null ? null : [...model.reasons],
    evidenceDigest: knownText(model?.evidenceDigest),
    sampling: recovery.sampling ?? null,
    calculationVersion: knownText(recovery.calculationVersion),
  };
}

function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((item, index) => sameValue(item, b[index]));
  }
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  return [...new Set([...Object.keys(left), ...Object.keys(right)])].every((key) => sameValue(left[key], right[key]));
}

/** Members without which an identity is not known at all; every other member compares as a value, null included. */
const CAMPAIGN_IDENTITY_KEYS: readonly string[] = ["campaignFingerprint", "fitFingerprint", "trainFingerprint"];

/** A member known on both sides that differs proves "different"; a missing key member leaves "unknown". */
export function compareCampaignIdentity(
  a: CampaignIdentityM | CampaignIdentityR | null,
  b: CampaignIdentityM | CampaignIdentityR | null,
): CampaignIdentityDecision {
  if (a === null || b === null) return "unknown";
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  let unknown = false;
  for (const key of new Set([...Object.keys(left), ...Object.keys(right)])) {
    const x = left[key] ?? null;
    const y = right[key] ?? null;
    if (CAMPAIGN_IDENTITY_KEYS.includes(key) && (x === null || y === null)) unknown = true;
    else if (!sameValue(x, y)) return "different";
  }
  return unknown ? "unknown" : "same";
}

export function compareCampaignC(a: string | null, b: string | null): CampaignIdentityDecision {
  if (a === null || b === null) return "unknown";
  return a === b ? "same" : "different";
}

/** Draft and setup mode stay only with the same KNOWN campaign; a new or unknown C starts fresh and "direct". */
export function trainDraftDecision(owner: string | null, fit: CausticCampaignFit | null): "keep" | "fresh" {
  return compareCampaignC(owner, campaignIdentityC(fit)) === "same" ? "keep" : "fresh";
}

export const CAMPAIGN_JOB_KINDS = ["A", "O", "F", "I", "Q", "T"] as const;
export type CampaignJobKind = (typeof CAMPAIGN_JOB_KINDS)[number];
export type CampaignTickets = Readonly<Record<CampaignJobKind, number>>;
export type CampaignTicket = { kind: CampaignJobKind; value: number };
/** A concrete runtime owner: a ticketed job, a propagation run (its P token) or an export. */
export type CampaignOwner = { kind: CampaignJobKind | "P" | "export"; ticket: number };

/** The session's back-calculation, the train it came out of and the R of its diagnosis. */
export type CausticTrainRecovery = {
  train: MeasurementTrain;
  result: MeasurementTrainRecoverJobResult & { ok: true };
  identity: CampaignIdentityR | null;
  /**
   * Stage 5c: model and sampling of the prepared contract this diagnosis was
   * handed (null: none could be prepared). The in-card adoption writes exactly
   * these, after R has confirmed that the contract on screen is still this one.
   */
  contract: { model: SourceRecoveryModel; sampling: SourceRecoverySampling } | null;
  /**
   * The head job's recovery warnings as the job returned them. The card shows
   * them as rendered sentences; a language switch renders them again from
   * these items instead of running a new diagnosis (which would drop the release).
   */
  warnings: readonly SimulationWarning[];
};

export function startTicket(state: CausticTabState, kind: CampaignJobKind): { state: CausticTabState; ticket: CampaignTicket } {
  const value = state.tickets[kind] + 1;
  return { state: { ...state, tickets: { ...state.tickets, [kind]: value } }, ticket: { kind, value } };
}

export function isCurrent(state: CausticTabState, ticket: CampaignTicket): boolean {
  return state.tickets[ticket.kind] === ticket.value;
}

function sameOwner(a: CampaignOwner | null, b: CampaignOwner | null): boolean {
  return a !== null && b !== null && a.kind === b.kind && a.ticket === b.ticket;
}

export type CampaignClaim = { ok: true; state: CausticTabState } | { ok: false; running: CampaignOwner["kind"] | "unknown" };

/**
 * Busy, and with it the progress bar, goes to a free tab or from an older
 * propagation to a newer one - never away from anybody else. `busy` without an
 * owner comes from a writer that is not converted yet and counts as foreign.
 */
export function claimBusy(
  state: CausticTabState,
  owner: CampaignOwner,
  phase: CausticTabState["phase"],
  progress: CausticProgress | null,
): CampaignClaim {
  const holder = state.busyOwner;
  const free = !state.busy && holder === null;
  const olderPropagation = owner.kind === "P" && holder?.kind === "P" && holder.ticket < owner.ticket;
  if (!free && !olderPropagation) return { ok: false, running: holder?.kind ?? "unknown" };
  return { ok: true, state: { ...state, busy: true, phase, busyOwner: owner, progress, progressOwner: owner } };
}

/** Only the owner clears its own runtime fields; anybody else gets the identical state back. */
export function releaseBusy(state: CausticTabState, owner: CampaignOwner): CausticTabState {
  const busy = sameOwner(state.busyOwner, owner);
  const progress = sameOwner(state.progressOwner, owner);
  if (!busy && !progress) return state;
  return {
    ...state,
    ...(busy ? { busy: false, phase: null, busyOwner: null } : {}),
    ...(progress ? { progress: null, progressOwner: null } : {}),
  };
}

/** The export shows its own progress only on a free bar; it never takes busy or somebody else's progress. */
export function claimProgress(state: CausticTabState, owner: CampaignOwner, progress: CausticProgress): CampaignClaim {
  if (state.progressOwner !== null || state.progress !== null) return { ok: false, running: state.progressOwner?.kind ?? "unknown" };
  return { ok: true, state: { ...state, progress, progressOwner: owner } };
}

/** The rows of the replacement table (plan 5a, "Aufträge und Ersetzung"). */
export type CampaignTrigger =
  | "capture-start"
  | "observe-start"
  | "fit-start"
  | "campaign-import"
  | "source-start"
  | "optic-start"
  | "capture-commit"
  | "observation-commit"
  | "observation-input"
  | "fit-input"
  | "inclusion"
  | "train-input"
  | "source-commit"
  | "optic-commit"
  | "beamline"
  | "project-import"
  | "campaign-commit"
  | "preset"
  | "abort"
  | "none";

export type CampaignTransitionRule = {
  /** Tickets that move on; a running job holding one of them loses its runtime fields. */
  supersedes: readonly CampaignJobKind[];
  /**
   * Nested: "observations" includes the fit level, "fit" the releases, and
   * "release" (the fit's review confirmation) the recovery with its confirmation.
   */
  discards: "observations" | "fit" | "release" | "recovery" | "none";
  /** "reset": main.ts drops the plan, bumps P, drops P's ownership and key, then syncs. */
  propagation: "reset" | "sync" | "none";
};

export const CAMPAIGN_TRANSITION_RULES: Readonly<Record<CampaignTrigger, CampaignTransitionRule>> = {
  "capture-start": { supersedes: ["A"], discards: "none", propagation: "none" },
  "observe-start": { supersedes: ["O", "F"], discards: "release", propagation: "none" },
  "fit-start": { supersedes: ["F"], discards: "release", propagation: "none" },
  "campaign-import": { supersedes: CAMPAIGN_JOB_KINDS, discards: "none", propagation: "none" },
  "source-start": { supersedes: ["Q"], discards: "none", propagation: "none" },
  "optic-start": { supersedes: ["T"], discards: "none", propagation: "none" },
  // Measurement, setup and project commits also overtake a waiting import (I),
  // project commits a waiting source import (Q), and a changed fit basis the optic import (T).
  "capture-commit": { supersedes: ["O", "F", "I", "T"], discards: "fit", propagation: "reset" },
  // The end of an observation round: the effect of the fit-input row, under its own name.
  "observation-commit": { supersedes: ["F", "I", "T"], discards: "fit", propagation: "reset" },
  "observation-input": { supersedes: ["O", "F", "I", "T"], discards: "observations", propagation: "reset" },
  "fit-input": { supersedes: ["F", "I", "T"], discards: "fit", propagation: "reset" },
  inclusion: { supersedes: ["O", "F", "I", "T"], discards: "fit", propagation: "reset" },
  "train-input": { supersedes: ["I", "T"], discards: "recovery", propagation: "none" },
  // Which recovery became foreign is an R comparison against the new project archive.
  "source-commit": { supersedes: ["I"], discards: "none", propagation: "sync" },
  "optic-commit": { supersedes: ["I"], discards: "recovery", propagation: "none" },
  beamline: { supersedes: ["I", "Q"], discards: "none", propagation: "sync" },
  // A project import or a preset replaces the whole project: every job goes and
  // P starts afresh for the new project. What the campaign keeps is main.ts's
  // project switch (R05): an import brings its archive or none, a preset states none.
  "project-import": { supersedes: CAMPAIGN_JOB_KINDS, discards: "none", propagation: "reset" },
  // A bundle adopted without a project part: the effect of the project-import row, under its own name.
  "campaign-commit": { supersedes: CAMPAIGN_JOB_KINDS, discards: "none", propagation: "reset" },
  preset: { supersedes: CAMPAIGN_JOB_KINDS, discards: "none", propagation: "reset" },
  abort: { supersedes: CAMPAIGN_JOB_KINDS, discards: "none", propagation: "reset" },
  none: { supersedes: [], discards: "none", propagation: "none" },
};

export const CAMPAIGN_START_TRIGGER: Readonly<Record<CampaignJobKind, CampaignTrigger>> = {
  A: "capture-start",
  O: "observe-start",
  F: "fit-start",
  I: "campaign-import",
  Q: "source-start",
  T: "optic-start",
};

/** Phase shown while a job holds busy; the optic import has no phase of its own. */
const CAMPAIGN_JOB_PHASE: Readonly<Record<CampaignJobKind, CausticTabState["phase"]>> = {
  A: "preflight",
  O: "observe",
  F: "fit",
  I: "bundle",
  Q: "bundle",
  T: null,
};

export type CampaignNotice =
  | { kind: "refused"; job: CampaignJobKind; running: CampaignOwner["kind"] | "unknown" }
  | { kind: "discarded"; job: CampaignOwner["kind"] | "unknown"; reason: CampaignTrigger };

export type CampaignTransitionEffects = {
  /** main.ts: bump V, clear frame/thumbnail cache, pins and posted source id, disconnect the thumbnail observer. */
  viewerReset: boolean;
  propagation: CampaignTransitionRule["propagation"];
  /** Owners whose runtime fields were cleared here; their late answers must not write. */
  revoked: CampaignOwner[];
  notices: CampaignNotice[];
};

export type CampaignTransitionResult = { state: CausticTabState; effects: CampaignTransitionEffects };

/** Result, R, view, eligibility, confirmation and `adopted` go together. */
export function clearCampaignRecovery(state: CausticTabState): CausticTabState {
  if (state.lastTrainRecovery === null && state.trainResult === null && state.trainEligibility === null) return state;
  return { ...state, lastTrainRecovery: null, trainResult: null, trainEligibility: null };
}

/** A new diagnosis arrives complete, unconfirmed and not adopted - also for an unchanged R. */
export function setCampaignRecovery(
  state: CausticTabState,
  recovery: CausticTrainRecovery,
  view: MeasurementTrainResultViewmodel & { reviewConfirmed: false; adopted: false },
  eligibility: { allowed: boolean; reasons: string[] },
): CausticTabState {
  return { ...state, lastTrainRecovery: recovery, trainResult: view, trainEligibility: eligibility };
}

function discardCampaignData(state: CausticTabState, level: CampaignTransitionRule["discards"]): CausticTabState {
  if (level === "none") return state;
  const withoutRecovery = clearCampaignRecovery(state);
  if (level === "recovery") return withoutRecovery;
  // A confirmation belongs to the fit it was given for; a new fit asks again.
  const withoutRelease = { ...withoutRecovery, reviewHandoffConfirmed: false };
  if (level === "release") return withoutRelease;
  const withoutFit = {
    ...withoutRelease,
    groups: state.groups.length === 0 ? state.groups : [],
    fit: null,
    ensemble: null,
    fitOrder: null,
    envelope: null,
    handoffNote: false,
  };
  if (level === "fit") return withoutFit;
  const count = Object.keys(state.observations).length;
  return {
    ...withoutFit,
    observations: count === 0 ? state.observations : {},
    selectedRowId: null,
    discardedObservationCount: count > 0 ? count : state.discardedObservationCount,
  };
}

const CAMPAIGN_START_TRIGGERS: ReadonlySet<CampaignTrigger> = new Set(Object.values(CAMPAIGN_START_TRIGGER));

/**
 * The shared invalidating transition. It moves exactly the tickets its table
 * row names - never the ticket `by` of a job committing its own result -,
 * clears only the runtime fields of owners that lose their job, drops what the
 * row discards and closes the viewer. P and V are handed to main.ts as effects.
 * A row that touches nothing returns the identical state.
 */
export function applyCampaignTransition(
  state: CausticTabState,
  trigger: CampaignTrigger,
  by: CampaignTicket | null = null,
): CampaignTransitionResult {
  const rule = CAMPAIGN_TRANSITION_RULES[trigger];
  const own = by !== null && isCurrent(state, by) ? by.kind : null;
  const supersedes = rule.supersedes.filter((kind) => kind !== own);
  if (supersedes.length === 0 && rule.discards === "none" && rule.propagation === "none") {
    return { state, effects: { viewerReset: false, propagation: "none", revoked: [], notices: [] } };
  }
  const tickets: Record<CampaignJobKind, number> = { ...state.tickets };
  for (const kind of supersedes) tickets[kind] += 1;
  // Import and abort replace every job, so they also take down owners they cannot name.
  const everything = CAMPAIGN_JOB_KINDS.every((kind) => supersedes.includes(kind));
  const loses = (owner: CampaignOwner | null, held: boolean): boolean => {
    if (!held) return false;
    if (everything) return true;
    if (owner === null) return false;
    if (owner.kind === "P") return rule.propagation === "reset";
    // Any real transition moves the campaign or the project away from the export's snapshot.
    if (owner.kind === "export") return true;
    return supersedes.includes(owner.kind);
  };
  const busyGoes = loses(state.busyOwner, state.busy || state.busyOwner !== null);
  const progressGoes = loses(state.progressOwner, state.progress !== null || state.progressOwner !== null);
  const lost: (CampaignOwner | null)[] = busyGoes ? [state.busyOwner] : [];
  const sharedOwner = state.progressOwner === state.busyOwner || sameOwner(state.progressOwner, state.busyOwner);
  if (progressGoes && !(busyGoes && sharedOwner)) lost.push(state.progressOwner);

  let next = discardCampaignData({ ...state, tickets }, rule.discards);
  if (busyGoes) next = { ...next, busy: false, phase: null, busyOwner: null };
  if (progressGoes) next = { ...next, progress: null, progressOwner: null };
  const viewerReset = CAMPAIGN_START_TRIGGERS.has(trigger) || busyGoes || rule.discards !== "none" || rule.propagation === "reset";
  if (viewerReset) next = { ...next, viewerOpen: false, viewerRowId: null, viewerPhase: "idle", viewerErrs: [] };
  return {
    state: next,
    effects: {
      viewerReset,
      propagation: rule.propagation,
      revoked: lost.filter((owner): owner is CampaignOwner => owner !== null),
      notices: lost
        .filter((owner) => owner?.kind !== "P" && owner?.kind !== "export")
        .map((owner) => ({ kind: "discarded" as const, job: owner?.kind ?? "unknown", reason: trigger })),
    },
  };
}

export type CampaignStartDecision =
  | { ok: true; state: CausticTabState; ticket: CampaignTicket; effects: CampaignTransitionEffects }
  | { ok: false; reason: "busy"; notice: CampaignNotice };

/**
 * A start is a decision. Busy held by anybody refuses every start except a
 * campaign import, which may replace a running job or an older import; the
 * refusal leaves the running job and its progress untouched. An accepted start
 * runs its table row, then takes busy and progress for its own ticket.
 */
export function startCampaignJob(
  state: CausticTabState,
  kind: CampaignJobKind,
  progress: CausticProgress | null = null,
): CampaignStartDecision {
  if (kind !== "I" && (state.busy || state.busyOwner !== null)) {
    return { ok: false, reason: "busy", notice: { kind: "refused", job: kind, running: state.busyOwner?.kind ?? "unknown" } };
  }
  const moved = applyCampaignTransition(state, CAMPAIGN_START_TRIGGER[kind]);
  const ticket: CampaignTicket = { kind, value: moved.state.tickets[kind] };
  const claimed = claimBusy(moved.state, { kind, ticket: ticket.value }, CAMPAIGN_JOB_PHASE[kind], progress);
  if (!claimed.ok) return { ok: false, reason: "busy", notice: { kind: "refused", job: kind, running: claimed.running } };
  return { ok: true, state: claimed.state, ticket, effects: moved.effects };
}

/**
 * Rollback of the current import: completed campaign and recovery data come
 * back from the snapshot; tickets never do (they keep running forward, so
 * superseded work stays superseded) and no runtime ownership is restored.
 */
export function restoreCampaignSnapshot(
  current: CausticTabState,
  snapshot: CausticTabState,
  errs: readonly string[],
): CampaignTransitionResult {
  const revoked = [current.busyOwner, current.progressOwner].filter(
    (owner, index, all): owner is CampaignOwner => owner !== null && (index === 0 || !sameOwner(owner, all[0])),
  );
  return {
    state: {
      ...snapshot,
      tickets: current.tickets,
      busy: false,
      phase: null,
      progress: null,
      busyOwner: null,
      progressOwner: null,
      envelope: null,
      viewerOpen: false,
      viewerRowId: null,
      viewerPhase: "idle",
      viewerErrs: [],
      errs: [...errs],
      bundleNote: null,
    },
    effects: { viewerReset: true, propagation: "reset", revoked, notices: [] },
  };
}

// ── I-56: honest invalidation by fingerprint level ────────────────────
//
// Which results a caustic source parameter invalidates is readable off the two
// fingerprints in packages/caustic, not a matter of taste:
//
//   * The OBSERVATION fingerprint is `fingerprintOf(observation)`
//     (packages/image/src/caustic.ts causticObservationFingerprint) over an
//     object that carries `calibration.pixelPitchUmX/Y`, `mapping` and
//     `radiometry` (packages/caustic/src/contracts.ts:119-121). Pixel pitch,
//     the camera-to-lab mapping and the radiometry confirmations therefore
//     invalidate the observations themselves — and everything derived from
//     them.
//   * The observation carries NEITHER the wavelength NOR z_ref. Those two
//     enter only the campaign level (packages/caustic/src/fingerprint.ts
//     campaignFingerprintFromGroups takes `wavelengthUm` and `zRefMm`), so they
//     invalidate the groups, the fit, the ensemble and the envelope while the
//     measured frames stay valid.
//   * The power is a handoff-time scale factor and enters neither fingerprint.
//
// Before this rule only the radiometry confirmations invalidated anything;
// editing the pitch or the wavelength left results on screen that had been
// computed with the previous value.

export type CausticInvalidationLevel = "observations" | "fit" | "none";

/**
 * Stage 5a (R09, L3): where an input commit reports its transition. The input
 * reducers below stay pure and keep returning the state; a caller that hands in
 * a log gets the effects of the transition the commit ran appended, so main.ts
 * applies V with its caches, the P reset with its sync and the notice of a
 * replaced job at one place for every input of the tab. No log, no report.
 */
export type CampaignEffectLog = CampaignTransitionEffects[];

function loggedTransition(state: CausticTabState, trigger: CampaignTrigger, log?: CampaignEffectLog): CausticTabState {
  if (trigger === "none") return state;
  const moved = applyCampaignTransition(state, trigger);
  log?.push(moved.effects);
  return moved.state;
}

// Stage 5a: both levels are rows of the replacement table. "fit" (wavelength,
// z_ref, group) moves F and drops the fit level and the recovery while O and the
// observations stay; "observations" also moves O. Both close the viewer (preview
// view, colour map and toggles stay). Caches, pins and V belong to main.ts,
// which applyCampaignTransition reports through its effects.
export function invalidateCaustic(
  state: CausticTabState,
  level: CausticInvalidationLevel,
  log?: CampaignEffectLog,
): CausticTabState {
  if (level === "none") return state;
  return loggedTransition(state, level === "observations" ? "observation-input" : "fit-input", log);
}

export function setCausticBackgroundMethod(
  state: CausticTabState,
  method: CausticBackgroundMethod,
  log?: CampaignEffectLog,
): CausticTabState {
  if (state.backgroundMethod === method) return state;
  return { ...invalidateCaustic(state, "observations", log), backgroundMethod: method };
}

export function causticObserveBackground(
  method: CausticBackgroundMethod = "auto",
): ImageBackgroundInput {
  return method === "none" ? { method: "none" } : { method: "auto" };
}

/** Typical scientific camera: raw / linear / negligible. Reset restores the honest defaults. */
export type CausticCameraPreset = "typical" | "reset";

export function applyCausticCameraPreset(
  state: CausticTabState,
  kind: CausticCameraPreset,
  log?: CampaignEffectLog,
): CausticTabState {
  const next =
    kind === "typical"
      ? {
          cameraLutKnown: true,
          detectorLinearityConfirmed: true,
          flatFieldStatus: "verified-negligible" as const,
        }
      : {
          cameraLutKnown: false,
          detectorLinearityConfirmed: false,
          flatFieldStatus: "unknown" as const,
        };
  if (
    state.cameraLutKnown === next.cameraLutKnown &&
    state.detectorLinearityConfirmed === next.detectorLinearityConfirmed &&
    state.flatFieldStatus === next.flatFieldStatus
  ) {
    return state;
  }
  return { ...invalidateCaustic(state, "observations", log), ...next };
}

/**
 * The free-text caustic source parameters and the level each one invalidates.
 * Stage 5a: "fit" is the wavelength/z_ref row of the replacement table (F and
 * recovery go, O and the observations stay); the campaign power is "none".
 */
export const CAUSTIC_TEXT_PARAMS: Readonly<
  Record<string, { field: "wavelengthUm" | "zRefMm" | "powerW" | "pitchX" | "pitchY"; level: CausticInvalidationLevel }>
> = {
  causticWavelength: { field: "wavelengthUm", level: "fit" },
  causticZRef: { field: "zRefMm", level: "fit" },
  causticPower: { field: "powerW", level: "none" },
  causticPitchX: { field: "pitchX", level: "observations" },
  causticPitchY: { field: "pitchY", level: "observations" },
};

/**
 * NEU-2: the per-row campaign parameters follow the same rule. z and the page
 * index are part of every frame observation and of its fingerprint
 * (packages/caustic/src/contracts.ts CausticFrameObservation.zMm / pageIndex),
 * so editing one invalidates the observations; the group id only decides how
 * the frames are bucketed for the fit, so it invalidates the fit level.
 * Before this rule, editing z after observing left the plane list at its old
 * count and the fit ran the OLD observation under the NEW z.
 */
export type CausticRowParam = { id: string; field: "zMm" | "groupId" | "pageIndex"; level: CausticInvalidationLevel };

export function parseCausticRowParam(key: string): CausticRowParam | null {
  const match = /^caustic(Z|Group|Page)-(.+)$/.exec(key);
  if (match === null) return null;
  const id = match[2];
  if (match[1] === "Z") return { id, field: "zMm", level: "observations" };
  if (match[1] === "Page") return { id, field: "pageIndex", level: "observations" };
  return { id, field: "groupId", level: "fit" };
}

/**
 * Commit path for one row parameter. Returns null for a foreign key and the
 * UNCHANGED state object when the row is gone or the value did not move.
 */
export function applyCausticRowParam(
  state: CausticTabState,
  key: string,
  raw: string,
  log?: CampaignEffectLog,
): CausticTabState | null {
  const param = parseCausticRowParam(key);
  if (param === null) return null;
  const row = state.rows.find((entry) => entry.id === param.id);
  if (row === undefined) return state;
  if (param.field === "pageIndex") {
    const page = Number(raw);
    const next = Number.isInteger(page) && page >= 0 ? page : row.pageIndex;
    if (next === row.pageIndex) return state;
    return {
      ...invalidateCaustic(state, param.level, log),
      rows: state.rows.map((entry) => (entry.id === param.id ? { ...entry, pageIndex: next } : entry)),
    };
  }
  if (param.field === "zMm" && raw.trim() === formatZDisplay(row.zMm) && formatZDisplay(row.zMm) !== "") return state;
  if (row[param.field] === raw) return state;
  const next = {
    ...invalidateCaustic(state, param.level, log),
    rows: state.rows.map((entry) => (entry.id === param.id ? { ...entry, [param.field]: raw } : entry)),
  };
  if (param.field === "zMm") {
    // display-group key, mirrors zGroupKeyFromZMm
    const z = Number(raw.trim());
    const key = Number.isFinite(z) && raw.trim() !== "" ? `z:${z}` : "unassigned";
    return ensureZGroupOpen(next, key);
  }
  return next;
}

// [UX-C] table reducers (include bulk, OME-z adopt, group fold)
// Stage 5a: an inclusion change replaces a running O and drops the fit level
// and the recovery, but keeps every single observation that is still valid.
export function setCausticRowsIncluded(
  state: CausticTabState,
  rowIds: ReadonlySet<string> | "all",
  included: boolean,
  log?: CampaignEffectLog,
): CausticTabState {
  let changed = false;
  const rows = state.rows.map((row) => {
    const match = rowIds === "all" || rowIds.has(row.id);
    if (!match || row.included === included) return row;
    changed = true;
    return { ...row, included };
  });
  if (!changed) return state;
  return { ...loggedTransition(state, "inclusion", log), rows };
}

// Stage 5a: a moved z is an observation input, a moved group only a fit input;
// stripping a suggestion next to an already typed z changes no input at all.
export function adoptDerivedZMm(
  state: CausticTabState,
  rowIds: ReadonlySet<string> | "all",
  log?: CampaignEffectLog,
): CausticTabState {
  let changed = false;
  let zMoved = false;
  let groupMoved = false;
  const rows = state.rows.map((row) => {
    const match = rowIds === "all" || rowIds.has(row.id);
    if (!match || row.derivedZMm === undefined) return row;
    const { derivedZMm, ...rest } = row;
    const zMm = row.zMm.trim() === "" ? derivedZMm : row.zMm;
    const zValue = Number(zMm);
    // mirrors defaultGroupIdForZ
    const groupId = row.groupId.trim() === "" && Number.isFinite(zValue) ? `z:${zValue}` : row.groupId;
    changed = true;
    zMoved ||= zMm !== row.zMm;
    groupMoved ||= groupId !== row.groupId;
    return { ...rest, zMm, groupId };
  });
  if (!changed) return state;
  const trigger = zMoved ? "observation-input" : groupMoved ? "fit-input" : "none";
  return { ...loggedTransition(state, trigger, log), rows };
}

/**
 * The "fill z sequence" helper: writes the given z texts into the rows (an
 * explicit operator action, so existing z values are overwritten) and removes
 * any pending suggestion. The group id is reset to empty ("derived from z")
 * when it was empty or the automatic `z:<old z>` one; own group ids stay.
 * Same triggers as adoptDerivedZMm: a moved z is an observation input, only a
 * moved group a fit input; nothing moved returns the identical state.
 */
export function fillCausticRowZ(
  state: CausticTabState,
  zById: ReadonlyMap<string, string>,
  log?: CampaignEffectLog,
): CausticTabState {
  let changed = false;
  let zMoved = false;
  let groupMoved = false;
  const rows = state.rows.map((row) => {
    const zMm = zById.get(row.id);
    if (zMm === undefined) return row;
    const { derivedZMm, ...rest } = row;
    const oldZ = row.zMm.trim();
    const oldValue = Number(oldZ);
    const automatic = oldZ !== "" && Number.isFinite(oldValue) && row.groupId === `z:${oldValue}`;
    const groupId = zMm !== row.zMm && (row.groupId.trim() === "" || automatic) ? "" : row.groupId;
    if (derivedZMm === undefined && zMm === row.zMm && groupId === row.groupId) return row;
    changed = true;
    zMoved ||= zMm !== row.zMm;
    groupMoved ||= groupId !== row.groupId;
    return { ...rest, zMm, groupId };
  });
  if (!changed) return state;
  const trigger = zMoved ? "observation-input" : groupMoved ? "fit-input" : "none";
  return { ...loggedTransition(state, trigger, log), rows };
}

export function toggleZGroupOpen(state: CausticTabState, key: string, currentlyOpen: boolean): CausticTabState {
  return { ...state, zGroupOpen: { ...state.zGroupOpen, [key]: !currentlyOpen } };
}

export function ensureZGroupOpen(state: CausticTabState, key: string): CausticTabState {
  if (state.zGroupOpen[key] === true) return state;
  return { ...state, zGroupOpen: { ...state.zGroupOpen, [key]: true } };
}
// [/UX-C]

/**
 * U-05: what a commit of `key` would destroy, decided BEFORE anything is
 * written. Changing the pixel size used to throw away 42 frame evaluations and
 * the fit with no warning, no confirmation and no way back; the notice arrived
 * afterwards. This is the pure half of the fix — main.ts asks the operator
 * first and only commits on a yes.
 */
export type CausticDiscardImpact = {
  level: CausticInvalidationLevel;
  observationCount: number;
  hasFit: boolean;
  previous: string;
};

export function causticDiscardImpact(
  state: CausticTabState,
  key: string,
  raw: string,
): CausticDiscardImpact | null {
  const textParam = CAUSTIC_TEXT_PARAMS[key];
  if (textParam !== undefined) {
    if (state[textParam.field] === raw) return null;
    return {
      level: textParam.level,
      observationCount: textParam.level === "observations" ? Object.keys(state.observations).length : 0,
      hasFit: state.fit !== null,
      previous: state[textParam.field],
    };
  }
  const rowParam = parseCausticRowParam(key);
  if (rowParam === null) return null;
  const row = state.rows.find((entry) => entry.id === rowParam.id);
  if (row === undefined) return null;
  const previous = rowParam.field === "pageIndex" ? String(row.pageIndex) : String(row[rowParam.field]);
  if (previous === raw) return null;
  return {
    level: rowParam.level,
    observationCount: rowParam.level === "observations" ? Object.keys(state.observations).length : 0,
    hasFit: state.fit !== null,
    previous,
  };
}

/** True when the commit would silently throw measured results away. */
export function causticDiscardNeedsConfirm(impact: CausticDiscardImpact | null): boolean {
  return impact !== null && impact.observationCount > 0;
}

/** Every free-text caustic field that is drafted while typing and committed on change/blur. */
export function isCausticDraftParam(key: string): boolean {
  return CAUSTIC_TEXT_PARAMS[key] !== undefined || parseCausticRowParam(key) !== null;
}

/** Commit whichever of the two kinds `key` names. */
export function commitCausticParam(
  state: CausticTabState,
  key: string,
  raw: string,
  log?: CampaignEffectLog,
): CausticTabState | null {
  return applyCausticTextParam(state, key, raw, log) ?? applyCausticRowParam(state, key, raw, log);
}

/**
 * Keystroke path. Because these parameters DISCARD results, they are not
 * written into the tab state while the operator is still typing: the text goes
 * into the shared draft map (rendered through `fv` in views/ui.ts unitInput)
 * and the tab state keeps the last committed value. An intermediate "3" on the
 * way from "3.45" to "3.4" therefore invalidates nothing.
 * Returns the same drafts object for a key that is not a caustic parameter.
 */
export function draftCausticParam(
  drafts: Readonly<Record<string, string>>,
  key: string,
  raw: string,
): Record<string, string> {
  if (!isCausticDraftParam(key)) return drafts as Record<string, string>;
  return { ...drafts, [key]: raw };
}

/**
 * Commit path (change / blur). Returns null when `key` is not a caustic source
 * parameter, and the UNCHANGED state object when the committed value did not
 * actually change — so typing away from a value and back again is a no-op.
 */
export function applyCausticTextParam(
  state: CausticTabState,
  key: string,
  raw: string,
  log?: CampaignEffectLog,
): CausticTabState | null {
  const param = CAUSTIC_TEXT_PARAMS[key];
  if (param === undefined) return null;
  if (state[param.field] === raw) return state;
  return { ...invalidateCaustic(state, param.level, log), [param.field]: raw };
}

// ── campaign bundle: paths, context and shape validation ──────────────

/**
 * ZIP path segment for a campaign id (F-32). Frame ids carry ':' from the
 * source-file id and the default group id is `z:<mm>`, so the raw ids are not
 * legal bundle paths any more (1C-F hardened normalizeBundlePath). The mapping
 * is deterministic and the archive layout is cosmetic: the import keys every
 * observation by its own `frameId` and every group by its own `groupId`.
 */
export function bundlePathSegment(raw: string): string {
  const cleaned = raw.replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^\.+/, "_");
  return cleaned.length > 0 ? cleaned : "_";
}

/** Deterministic de-duplication so two ids never silently share one entry. */
export function uniqueBundlePath(taken: Set<string>, prefix: string, raw: string): string {
  const base = bundlePathSegment(raw);
  let candidate = `${prefix}${base}.json`;
  let index = 2;
  while (taken.has(candidate.toLowerCase())) {
    candidate = `${prefix}${base}-${index}.json`;
    index += 1;
  }
  taken.add(candidate.toLowerCase());
  return candidate;
}

/**
 * F-32: the campaign context the bundle roundtrip used to lose — rows, files,
 * calibration, mapping and the radiometry confirmations. Serialized with the
 * canonical JSON writer from packages/api, so two exports of the same state are
 * byte-identical.
 */
export type CausticCampaignContext = {
  schemaVersion: "1";
  files: Array<{ sourceFileId: string; fileName: string; pageCount: number; omeKind: CausticFileEntry["omeKind"]; warnings: string[] }>;
  rows: CausticCampaignRow[];
  calibration: { wavelengthUm: string; pitchXum: string; pitchYum: string; zRefMm: string; powerW: string };
  mapping: { confirmed: boolean };
  radiometry: { cameraLutKnown: boolean; detectorLinearityConfirmed: boolean; flatFieldStatus: CausticTabState["flatFieldStatus"] };
  backgroundMethod?: CausticBackgroundMethod;
};

/** Missing `backgroundMethod` (pre-wave-3 archives) means `"auto"`, not the session value. */
export function campaignContextBackgroundMethod(
  context: Pick<CausticCampaignContext, "backgroundMethod"> | null | undefined,
): CausticBackgroundMethod {
  return context?.backgroundMethod ?? "auto";
}

// ── bundle import validation (F-04b) ──────────────────────────────────
//
// Everything inside a bundle is foreign JSON. The old import cast it straight
// into the tab state, so a single missing member (a fit without `x`, a group
// without `s`, an ensemble without `intervals`, an observation without
// `planeReasons`) turned into a TypeError inside the renderer — and because
// rerender() sat OUTSIDE the try, the poisoned state stayed and every later
// render threw again until the page was reloaded.

export class BundleShapeError extends Error {
  constructor(path: string, detail: string) {
    super(`bundle-shape-invalid: ${path} — ${detail}`);
    this.name = "BundleShapeError";
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requireRecord(value: unknown, path: string, where: string): Record<string, unknown> {
  if (!isRecord(value)) throw new BundleShapeError(path, `${where} must be an object`);
  return value;
}

function requireFinite(record: Record<string, unknown>, key: string, path: string, where: string): void {
  if (typeof record[key] !== "number" || !Number.isFinite(record[key])) {
    throw new BundleShapeError(path, `${where}.${key} must be a finite number`);
  }
}

function requireString(record: Record<string, unknown>, key: string, path: string, where: string): void {
  if (typeof record[key] !== "string") throw new BundleShapeError(path, `${where}.${key} must be a string`);
}

function requireArray(record: Record<string, unknown>, key: string, path: string, where: string): void {
  if (!Array.isArray(record[key])) throw new BundleShapeError(path, `${where}.${key} must be an array`);
}

/** Optional member: absent is fine, present-but-wrong is not (`x ?? []` only guards absence). */
function requireOptionalArray(record: Record<string, unknown>, key: string, path: string, where: string): void {
  if (record[key] === undefined || record[key] === null) return;
  requireArray(record, key, path, where);
}

// NEU-1: the field list below is walked off views/caustic.ts, not guessed —
// every member the renderer dereferences has to be here, or a bundle can still
// throw inside the render instead of being refused at the door.
//   axisTiles:        fit.<axis>.fitStatus / w0Mm / z0Mm / zRMm / m2 / reasons
//   buildCausticFitPlot: fit.includedGroupIds, fit.wavelengthUm, fit.fingerprint
//   renderCausticTab: fit.warnings
export function validateBundleFit(value: unknown, path: string): CausticCampaignFit {
  const fit = requireRecord(value, path, "fit");
  requireString(fit, "fingerprint", path, "fit");
  requireFinite(fit, "wavelengthUm", path, "fit");
  // buildCausticFitPlot reads includedGroupIds directly; a missing array is the
  // same class of poison as a missing axis.
  requireArray(fit, "includedGroupIds", path, "fit");
  requireOptionalArray(fit, "warnings", path, "fit");
  for (const axis of ["x", "y"] as const) {
    const axisFit = requireRecord(fit[axis], path, `fit.${axis}`);
    requireString(axisFit, "fitStatus", path, `fit.${axis}`);
    // zRMm is a tile of its own; a missing one used to render as "—" only
    // because sig() swallows undefined, and m2/w0/z0 would still be read.
    for (const key of ["w0Mm", "z0Mm", "m2", "zRMm"] as const) {
      if (typeof axisFit[key] !== "number") throw new BundleShapeError(path, `fit.${axis}.${key} must be a number`);
    }
    // axisTiles reads reasons.length and reasons.map.
    requireArray(axisFit, "reasons", path, `fit.${axis}`);
  }
  return fit as unknown as CausticCampaignFit;
}

/** The optional typed fit-order enrichment of fit.json; it is not part of the fit body. */
export const BUNDLE_FIT_ORDER_KEY = "preservedFitOrder";

/**
 * Stage 5c: splits fit.json into the fit body and its optional fit order. The
 * order is untrusted: only its outer shape is checked here, the package builder
 * (buildRecoveryModelEvidence) refuses a wrong one by name later. The returned
 * fit never carries the enrichment.
 */
export function splitBundleFit(value: unknown, path: string): { fit: CausticCampaignFit; fitOrder: PreservedFitOrder | null } {
  const record = requireRecord(value, path, "fit");
  const { [BUNDLE_FIT_ORDER_KEY]: order, ...body } = record;
  const fit = validateBundleFit(body, path);
  if (order === undefined) return { fit, fitOrder: null };
  const fitOrder = requireRecord(order, path, `fit.${BUNDLE_FIT_ORDER_KEY}`);
  if (fitOrder.schemaVersion !== "1") throw new BundleShapeError(path, `fit.${BUNDLE_FIT_ORDER_KEY}.schemaVersion must be "1"`);
  requireArray(fitOrder, "groups", path, `fit.${BUNDLE_FIT_ORDER_KEY}`);
  requireRecord(fitOrder.calibration, path, `fit.${BUNDLE_FIT_ORDER_KEY}.calibration`);
  return { fit, fitOrder: fitOrder as unknown as PreservedFitOrder };
}

// renderCausticTab feeds every group through campaignPlaneStatus
// (packages/caustic/src/observation.ts), which reads group.planeStatus.
export function validateBundleGroup(value: unknown, path: string): CausticPlaneGroup {
  const group = requireRecord(value, path, "group");
  requireString(group, "groupId", path, "group");
  requireFinite(group, "zMm", path, "group");
  requireString(group, "planeStatus", path, "group");
  const s = requireRecord(group.s, path, "group.s");
  for (const axis of ["x", "y"] as const) {
    const moment = requireRecord(s[axis], path, `group.s.${axis}`);
    requireFinite(moment, "valueMm2", path, `group.s.${axis}`);
    requireFinite(moment, "varianceMm4", path, `group.s.${axis}`);
  }
  return group as unknown as CausticPlaneGroup;
}

const ENSEMBLE_INTERVAL_KEYS = ["w0x", "w0y", "z0x", "z0y", "m2x", "m2y"] as const;

// renderCausticTab reads the ensemble status pill, the boundary fraction
// (nDraws / validCount / invalidCount / boundaryCountX / boundaryCountY),
// sources.unquantified and reasons.
export function validateBundleEnsemble(value: unknown, path: string): MeasuredSourceEnsemble {
  const ensemble = requireRecord(value, path, "ensemble");
  requireString(ensemble, "digest", path, "ensemble");
  requireString(ensemble, "uncertaintyStatus", path, "ensemble");
  for (const key of ["nDraws", "validCount", "invalidCount", "boundaryCountX", "boundaryCountY"] as const) {
    requireFinite(ensemble, key, path, "ensemble");
  }
  requireArray(ensemble, "reasons", path, "ensemble");
  const sources = requireRecord(ensemble.sources, path, "ensemble.sources");
  requireArray(sources, "unquantified", path, "ensemble.sources");
  const intervals = requireRecord(ensemble.intervals, path, "ensemble.intervals");
  for (const key of ENSEMBLE_INTERVAL_KEYS) {
    const interval = requireRecord(intervals[key], path, `ensemble.intervals.${key}`);
    for (const quantile of ["q16", "q84", "q025", "q975"] as const) {
      requireFinite(interval, quantile, path, `ensemble.intervals.${key}`);
    }
  }
  return ensemble as unknown as MeasuredSourceEnsemble;
}

// The plane list displays formatFrameCaption; identity remains frameId.
// It still reads zMm / planeStatus / planeReasons and runs the observation
// through effectivePlaneStatus (which compares override against fingerprint);
// selecting a row additionally renders widths and warnings.
export function validateBundleObservation(value: unknown, path: string): CausticFrameObservation {
  const observation = requireRecord(value, path, "observation");
  requireString(observation, "frameId", path, "observation");
  requireFinite(observation, "zMm", path, "observation");
  requireString(observation, "planeStatus", path, "observation");
  requireString(observation, "fingerprint", path, "observation");
  requireArray(observation, "planeReasons", path, "observation");
  requireArray(observation, "warnings", path, "observation");
  const widths = requireRecord(observation.widths, path, "observation.widths");
  for (const key of ["d4SigmaXmm", "d4SigmaYmm", "wxMm"] as const) {
    requireFinite(widths, key, path, "observation.widths");
  }
  return observation as unknown as CausticFrameObservation;
}

export function validateBundleCampaignContext(value: unknown, path: string): CausticCampaignContext {
  const context = requireRecord(value, path, "campaign");
  requireArray(context, "files", path, "campaign");
  requireArray(context, "rows", path, "campaign");
  requireRecord(context.calibration, path, "campaign.calibration");
  requireRecord(context.radiometry, path, "campaign.radiometry");
  if (context.backgroundMethod !== undefined) {
    if (context.backgroundMethod !== "auto" && context.backgroundMethod !== "none") {
      throw new BundleShapeError(path, "campaign.backgroundMethod must be 'auto' or 'none'");
    }
  }
  for (const row of context.rows as unknown[]) {
    const entry = requireRecord(row, path, "campaign.rows[]");
    for (const key of ["id", "sourceFileId", "fileName", "zMm", "groupId"] as const) {
      requireString(entry, key, path, "campaign.rows[]");
    }
    requireFinite(entry, "pageIndex", path, "campaign.rows[]");
    // Optional, but if the archive carries a derived-z suggestion it must be a
    // string: the campaign table renders it as a placeholder.
    if (entry.derivedZMm !== undefined) requireString(entry, "derivedZMm", path, "campaign.rows[]");
  }
  return context as unknown as CausticCampaignContext;
}

/** Auto-handoff requires ready fits on both axes and complete uncertainty (§6.3). */
export function autoHandoffReady(
  fit: CausticCampaignFit | null,
  ensemble: MeasuredSourceEnsemble | null,
): boolean {
  if (!fit || !ensemble) return false;
  return fit.x.fitStatus === "ready" && fit.y.fitStatus === "ready" && ensemble.uncertaintyStatus === "complete";
}

/** Review-handoff is allowed only when no axis/ensemble is blocked (§6.3). */
export function reviewHandoffEligible(
  fit: CausticCampaignFit | null,
  ensemble: MeasuredSourceEnsemble | null,
): boolean {
  if (!fit || !ensemble) return false;
  if (fit.x.fitStatus === "blocked" || fit.y.fitStatus === "blocked") return false;
  if (ensemble.uncertaintyStatus === "blocked") return false;
  return !autoHandoffReady(fit, ensemble);
}

// [UX-A] guided-flow chrome: stepper, next click, aggregated reasons. Not part
// of CausticCampaignContext; does not change observe/fit fingerprints.

export const CAUSTIC_OPERATOR_REASON_CODES = [
  "flat-field-unknown",
  "radiometry-unknown",
  "mapping-unconfirmed",
] as const;

function causticZMissing(zMm: string): boolean {
  const trimmed = zMm.trim();
  return trimmed === "" || !Number.isFinite(Number(trimmed));
}

export function causticIncludedRowStats(state: CausticTabState): {
  included: number;
  missingZ: number;
  detached: number;
  derivedPending: number;
} {
  const loadedIds = new Set(state.files.filter((file) => file.loaded).map((file) => file.sourceFileId));
  let included = 0;
  let missingZ = 0;
  let detached = 0;
  let derivedPending = 0;
  for (const row of state.rows) {
    if (!row.included) continue;
    included += 1;
    if (!loadedIds.has(row.sourceFileId)) detached += 1;
    if (causticZMissing(row.zMm)) missingZ += 1;
    if (row.derivedZMm !== undefined && row.zMm.trim() === "") derivedPending += 1;
  }
  return { included, missingZ, detached, derivedPending };
}

/** True when an included row has a finite z (group id is then derivable as `z:${z}`). */
function causticHasEligibleFitGroup(state: CausticTabState): boolean {
  for (const row of state.rows) {
    if (!row.included) continue;
    if (!causticZMissing(row.zMm)) return true;
  }
  return false;
}

export function causticHandoffBlocked(
  fit: CausticCampaignFit | null,
  ensemble: MeasuredSourceEnsemble | null,
): boolean {
  if (!fit || !ensemble) return true;
  if (fit.x.fitStatus === "blocked" || fit.y.fitStatus === "blocked") return true;
  if (ensemble.uncertaintyStatus === "blocked") return true;
  return false;
}

function causticFilesStep(state: CausticTabState, stats: ReturnType<typeof causticIncludedRowStats>): CausticFlowStep {
  if (state.phase === "preflight") return { id: "files", status: "open", reasons: ["preflight-busy"] };
  if (state.rows.length === 0) return { id: "files", status: "open", reasons: ["no-files"] };
  if (stats.detached > 0) return { id: "files", status: "blocked", reasons: ["files-detached"] };
  return { id: "files", status: "done", reasons: [] };
}

function causticCalibrationStep(
  state: CausticTabState,
  stats: ReturnType<typeof causticIncludedRowStats>,
  filesStatus: CausticFlowStepStatus,
): CausticFlowStep {
  const done =
    filesStatus === "done" &&
    state.mappingConfirmed &&
    state.cameraLutKnown &&
    state.detectorLinearityConfirmed &&
    state.flatFieldStatus !== "unknown" &&
    stats.missingZ === 0 &&
    stats.included > 0;
  if (done) return { id: "calibration", status: "done", reasons: [] };
  const reasons: string[] = [];
  if (stats.derivedPending > 0) reasons.push("derived-z-pending");
  if (stats.missingZ > 0) reasons.push("z-missing");
  if (!state.mappingConfirmed) reasons.push("mapping-unconfirmed");
  if (!state.cameraLutKnown) reasons.push("lut-unconfirmed");
  if (!state.detectorLinearityConfirmed) reasons.push("linearity-unconfirmed");
  if (state.flatFieldStatus === "unknown") reasons.push("flat-field-unknown");
  return { id: "calibration", status: "open", reasons };
}

function causticObserveStep(state: CausticTabState, stats: ReturnType<typeof causticIncludedRowStats>): CausticFlowStep {
  if (stats.included === 0 || stats.detached > 0 || stats.missingZ > 0) {
    const reasons: string[] = [];
    if (stats.included === 0) reasons.push("no-included-rows");
    if (stats.detached > 0) reasons.push("files-detached");
    if (stats.missingZ > 0) reasons.push("z-missing");
    return { id: "observe", status: "blocked", reasons };
  }
  const includedRows = state.rows.filter((row) => row.included);
  const observedCount = includedRows.filter((row) => state.observations[row.id] !== undefined).length;
  if (observedCount === includedRows.length) {
    if (causticMissingStatements(state).length > 0) {
      return { id: "observe", status: "open", reasons: ["statements-unconfirmed"] };
    }
    return { id: "observe", status: "done", reasons: [] };
  }
  const reasons: string[] = [];
  if (state.phase === "observe") reasons.push("observe-busy");
  else if (observedCount > 0) reasons.push("observe-partial");
  else reasons.push("not-observed");
  return { id: "observe", status: "open", reasons };
}

export function causticIncludedObservationCount(state: CausticTabState): number {
  let count = 0;
  for (const row of state.rows) {
    if (row.included && state.observations[row.id] !== undefined) count += 1;
  }
  return count;
}

function causticFitStep(state: CausticTabState): CausticFlowStep {
  if (state.fit !== null) return { id: "fit", status: "done", reasons: [] };
  if (causticIncludedObservationCount(state) === 0) return { id: "fit", status: "blocked", reasons: ["no-observations"] };
  if (!causticHasEligibleFitGroup(state)) return { id: "fit", status: "blocked", reasons: ["no-groups"] };
  const reasons = state.phase === "fit" ? ["fit-busy"] : ["not-fitted"];
  return { id: "fit", status: "open", reasons };
}

function causticHandoffStep(state: CausticTabState, adopted: boolean): CausticFlowStep {
  if (adopted && !state.provenanceDetached) return { id: "handoff", status: "done", reasons: [] };
  if (causticHandoffBlocked(state.fit, state.ensemble)) {
    return { id: "handoff", status: "blocked", reasons: ["handoff-blocked"] };
  }
  const reasons: string[] = [];
  if (reviewHandoffEligible(state.fit, state.ensemble) && !state.reviewHandoffConfirmed) {
    reasons.push("handoff-needs-review");
  } else {
    reasons.push("not-adopted");
  }
  return { id: "handoff", status: "open", reasons };
}

export function causticFlowSteps(state: CausticTabState, adopted: boolean): CausticFlowStep[] {
  const stats = causticIncludedRowStats(state);
  const files = causticFilesStep(state, stats);
  const calibration = causticCalibrationStep(state, stats, files.status);
  const observe = causticObserveStep(state, stats);
  const fit = causticFitStep(state);
  const handoff = causticHandoffStep(state, adopted);
  return [files, calibration, observe, fit, handoff];
}

export function causticFlowCurrentId(steps: readonly CausticFlowStep[]): CausticFlowStepId {
  const current = steps.find((step) => step.status !== "done");
  return current?.id ?? "handoff";
}

export function isCausticFlowPinTarget(raw: string): raw is CausticFlowFocusTarget {
  return (
    raw === "act:caustic-lut-confirm" ||
    raw === "act:caustic-linearity-confirm" ||
    raw === "act:caustic-mapping-confirm" ||
    raw.startsWith("k:")
  );
}

function nextFromFocusPin(pin: CausticFlowFocusTarget | null): CausticFlowNextClick | null {
  if (pin === null) return null;
  if (pin.startsWith("act:")) return { kind: "act", act: pin.slice(4) };
  if (pin.startsWith("k:")) return { kind: "field", key: pin.slice(2) };
  return null;
}

function flowNextCompleted(state: CausticTabState, next: CausticFlowNextClick, adopted: boolean): boolean {
  if (next.kind === "none") return true;
  if (next.kind === "running") return !state.busy;
  if (next.kind === "field") {
    if (next.key === "causticFlatField") return state.flatFieldStatus !== "unknown";
    if (next.key.startsWith("causticZ-")) {
      const id = next.key.slice("causticZ-".length);
      const row = state.rows.find((entry) => entry.id === id);
      return row === undefined || !causticZMissing(row.zMm);
    }
    return false;
  }
  switch (next.act) {
    case "caustic-pick-files":
      return state.rows.length > 0 && causticIncludedRowStats(state).detached === 0;
    case "caustic-accept-derived-z":
      return causticIncludedRowStats(state).derivedPending === 0;
    case "caustic-mapping-confirm":
      return state.mappingConfirmed;
    case "caustic-lut-confirm":
      return state.cameraLutKnown;
    case "caustic-linearity-confirm":
      return state.detectorLinearityConfirmed;
    case "caustic-observe": {
      const step = causticObserveStep(state, causticIncludedRowStats(state));
      return step.status === "done" || step.status === "blocked";
    }
    case "caustic-fit":
      return state.fit !== null;
    case "caustic-review-confirm":
      return state.reviewHandoffConfirmed || !reviewHandoffEligible(state.fit, state.ensemble);
    case "caustic-handoff":
      return adopted && !state.provenanceDetached;
    case "caustic-abort":
      return !state.busy;
    default:
      return false;
  }
}

function causticFlowNextClickNatural(state: CausticTabState, adopted: boolean): CausticFlowNextClick {
  if (state.busy) return { kind: "running" };
  const stats = causticIncludedRowStats(state);
  if (state.rows.length === 0) return { kind: "act", act: "caustic-pick-files" };
  if (stats.detached > 0) return { kind: "act", act: "caustic-pick-files" };
  if (stats.derivedPending > 0) return { kind: "act", act: "caustic-accept-derived-z" };
  if (stats.missingZ > 0) {
    const first = state.rows.find((row) => row.included && causticZMissing(row.zMm));
    if (first) return { kind: "field", key: `causticZ-${first.id}` };
  }
  if (!state.mappingConfirmed) return { kind: "act", act: "caustic-mapping-confirm" };
  if (!state.cameraLutKnown) return { kind: "act", act: "caustic-lut-confirm" };
  if (!state.detectorLinearityConfirmed) return { kind: "act", act: "caustic-linearity-confirm" };
  if (state.flatFieldStatus === "unknown") return { kind: "field", key: "causticFlatField" };
  const steps = causticFlowSteps(state, adopted);
  const observe = steps.find((step) => step.id === "observe");
  const fit = steps.find((step) => step.id === "fit");
  if (observe && observe.status !== "done" && observe.status !== "blocked") {
    return { kind: "act", act: "caustic-observe" };
  }
  if (fit && fit.status !== "done" && fit.status !== "blocked") {
    return { kind: "act", act: "caustic-fit" };
  }
  if (reviewHandoffEligible(state.fit, state.ensemble) && !state.reviewHandoffConfirmed) {
    return { kind: "act", act: "caustic-review-confirm" };
  }
  if (!causticHandoffBlocked(state.fit, state.ensemble) && !adopted) {
    return { kind: "act", act: "caustic-handoff" };
  }
  return { kind: "none" };
}

export function causticFlowNextClick(state: CausticTabState, adopted: boolean): CausticFlowNextClick {
  const pinned = nextFromFocusPin(state.flowFocusPin);
  if (pinned !== null && !flowNextCompleted(state, pinned, adopted)) return pinned;
  return causticFlowNextClickNatural(state, adopted);
}

export function causticSourceAdoptedCurrent(state: CausticTabState): boolean {
  return (
    !state.provenanceDetached &&
    state.fit !== null &&
    state.fit === state.adoptedFit &&
    state.ensemble !== null &&
    state.ensemble === state.adoptedEnsemble
  );
}

export function causticMissingStatements(state: CausticTabState): {
  id: CausticMissingStatementId;
  target: CausticFlowFocusTarget;
}[] {
  const missing: { id: CausticMissingStatementId; target: CausticFlowFocusTarget }[] = [];
  if (!state.mappingConfirmed) missing.push({ id: "mapping", target: "act:caustic-mapping-confirm" });
  if (!state.cameraLutKnown) missing.push({ id: "lut", target: "act:caustic-lut-confirm" });
  if (!state.detectorLinearityConfirmed) missing.push({ id: "linearity", target: "act:caustic-linearity-confirm" });
  if (state.flatFieldStatus === "unknown") missing.push({ id: "flat-field", target: "k:causticFlatField" });
  return missing;
}

export function aggregateCausticPlaneReasons(
  observations: Readonly<Record<string, CausticFrameObservation>>,
): {
  total: number;
  usable: number;
  review: number;
  blocked: number;
  rows: { code: string; count: number; reviewCount: number; blockedCount: number }[];
} {
  const values = Object.values(observations);
  let usable = 0;
  let review = 0;
  let blocked = 0;
  const byCode = new Map<string, { count: number; reviewCount: number; blockedCount: number }>();
  for (const observation of values) {
    const status = effectivePlaneStatus(observation);
    if (status === "usable") usable += 1;
    else if (status === "review") review += 1;
    else blocked += 1;
    for (const code of observation.planeReasons) {
      const entry = byCode.get(code) ?? { count: 0, reviewCount: 0, blockedCount: 0 };
      entry.count += 1;
      if (status === "review") entry.reviewCount += 1;
      else if (status === "blocked") entry.blockedCount += 1;
      byCode.set(code, entry);
    }
  }
  const operator = new Set<string>(CAUSTIC_OPERATOR_REASON_CODES);
  const operatorRows: { code: string; count: number; reviewCount: number; blockedCount: number }[] = [];
  for (const code of CAUSTIC_OPERATOR_REASON_CODES) {
    const entry = byCode.get(code);
    if (entry) operatorRows.push({ code, ...entry });
  }
  const rest = [...byCode.entries()]
    .filter(([code]) => !operator.has(code))
    .map(([code, entry]) => ({ code, ...entry }))
    .sort((a, b) => b.count - a.count || a.code.localeCompare(b.code));
  return { total: values.length, usable, review, blocked, rows: [...operatorRows, ...rest] };
}

export function causticReasonAction(code: string): CausticFlowFocusTarget | null {
  if (code === "flat-field-unknown") return "k:causticFlatField";
  if (code === "radiometry-unknown") return "act:caustic-linearity-confirm";
  if (code === "mapping-unconfirmed") return "act:caustic-mapping-confirm";
  return null;
}

// [/UX-A]

/**
 * Sole project-mutation helper (Plan v6 §7.5 / R-90). Detaches provenance when
 * the operator edits wavelength, power or a source parameter of the same
 * measured beam.
 *
 * Which edit counts as a NEW handoff is decided by the API, not here: the
 * identity covers provenance version and plane, campaign, fit, measurement-train
 * fingerprint, recovery digest and both ensemble digests. The old comparison
 * looked at the fit fingerprint alone, so two different back-calculations of one
 * campaign - same fit fingerprint, different recovery digest - read as "nothing
 * new" and the second one silently kept the OLD coupling alive. Asking the API
 * also means an unverified claim the interface merely displays never counts as a
 * handoff: `causticHandoffIdentity` answers null unless the whole recovery
 * section verifies against the archived measurement source.
 */
export function mutateProject(
  previous: ModeForgeProject,
  mutator: (project: ModeForgeProject) => void,
): { project: ModeForgeProject; provenanceDetached: boolean } {
  const project = JSON.parse(JSON.stringify(previous)) as ModeForgeProject;
  mutator(project);
  const previousIdentity = causticHandoffIdentity(previous);
  const nextIdentity = causticHandoffIdentity(project);
  // A NEW handoff keeps its coupling - but only a real one. A null identity
  // means the API found no verified handoff at all, which is what a hand-edited
  // beam looks like once it no longer matches the recovery it claims. Reading
  // that as "something new arrived" would preserve a provenance the numbers no
  // longer earn, so it has to fall through to the parameter comparison.
  if (nextIdentity !== null && causticHandoffIdentityChanged(previousIdentity, nextIdentity)) {
    return { project, provenanceDetached: false };
  }
  const nextBeam = detachProvenanceIfChanged(previous.beam, project.beam);
  const provenanceDetached =
    previous.beam.kind === "moment" &&
    previous.beam.provenance !== undefined &&
    (nextBeam.kind !== "moment" || nextBeam.provenance === undefined);
  project.beam = nextBeam;
  return { project, provenanceDetached };
}

export type AppState = {
  lang: Lang;
  tab: Tab;
  presetId: string;
  project: ModeForgeProject;
  pulseOn: boolean;
  pulseMode: "energy" | "avg";
  pulseDraft: PulseDraft;
  pulseDurUnit: "fs" | "ps" | "ns";
  widthBasis: BeamWidthBasis;
  selId: string | null;
  drafts: Record<string, string>;
  modal: "json" | null;
  modalMode: "export" | "import";
  importDraft: string;
  importErrors: string[];
  copied: boolean;
  modeHelper: { type: "HG" | "LG"; p1: string; p2: string };
  opt: OptState;
  optResult: TwoLensOptimizationResult | null;
  optBusy: boolean;
  optSel: number;
  optErrors: string[];
  imp: ImportState;
  fit: FitState;
  fld: FieldState;
  img: ImageTabState;
  caustic: CausticTabState;
};

export type PresetDef = {
  id: string;
  pulseOn: boolean;
  make: () => ModeForgeProject;
};

export const PRESETS: PresetDef[] = [
  {
    id: "focus",
    pulseOn: true,
    make: () => ({
      version: "0.1",
      beam: { kind: "gaussian", wavelengthUm: 1.064, waistRadiusMm: 0.5, waistPositionMm: 0, powerW: 1 },
      beamline: [
        { id: "window", kind: "slab", thicknessMm: 2, refractiveIndex: 1.45, apertureRadiusMm: 5 },
        { id: "drift-1", kind: "free-space", lengthMm: 80 },
        { id: "L1", kind: "thick-lens", radius1Mm: 50, radius2Mm: -50, thicknessMm: 5, refractiveIndex: 1.5, apertureRadiusMm: 12 },
        { id: "to-sample", kind: "free-space", lengthMm: 120 },
      ],
    }),
  },
  {
    id: "telescope",
    pulseOn: false,
    make: () => ({
      version: "0.1",
      beam: { kind: "gaussian", wavelengthUm: 0.78, waistRadiusMm: 0.4, waistPositionMm: 0, powerW: 0.05 },
      beamline: [
        { id: "drift-1", kind: "free-space", lengthMm: 100 },
        { id: "L1", kind: "thin-lens", focalLengthMm: 100, apertureRadiusMm: 6 },
        { id: "drift-2", kind: "free-space", lengthMm: 300 },
        { id: "L2", kind: "thin-lens", focalLengthMm: 200, apertureRadiusMm: 1 },
        { id: "drift-3", kind: "free-space", lengthMm: 200 },
      ],
    }),
  },
  {
    id: "astig",
    pulseOn: false,
    make: () => ({
      version: "0.1",
      beam: {
        kind: "elliptical-gaussian",
        wavelengthUm: 0.405,
        waistRadiusXmm: 0.03,
        waistRadiusYmm: 0.12,
        waistPositionXmm: 0,
        waistPositionYmm: 0,
        powerW: 0.12,
        m2x: 1.1,
        m2y: 1.3,
      },
      beamline: [
        { id: "drift-1", kind: "free-space", lengthMm: 50 },
        { id: "CL1", kind: "cylindrical-lens", focalLengthMm: 100, axis: "x", apertureRadiusMm: 6 },
        { id: "drift-2", kind: "free-space", lengthMm: 150 },
      ],
    }),
  },
];

export function initialState(): AppState {
  return {
    lang: loadLang(),
    tab: "beamline",
    presetId: "focus",
    project: PRESETS[0].make(),
    pulseOn: true,
    pulseMode: "avg",
    pulseDraft: { averagePowerW: 1, repetitionRateHz: 1000, pulseEnergyJ: 0.001, durationFwhmS: 1e-13, shape: "gaussian" },
    pulseDurUnit: "fs",
    widthBasis: "one_over_e2_radius",
    selId: null,
    drafts: {},
    modal: null,
    modalMode: "export",
    importDraft: "",
    importErrors: [],
    copied: false,
    modeHelper: { type: "HG", p1: "1", p2: "0" },
    opt: {
      lenses: [
        { id: "f050", f: "50", ap: "10" },
        { id: "f100", f: "100", ap: "10" },
        { id: "f150", f: "150", ap: "10" },
        { id: "f200", f: "200", ap: "10" },
      ],
      l1From: "60",
      l1To: "140",
      l1Step: "20",
      l2From: "220",
      l2To: "380",
      l2Step: "20",
      targetZ: "500",
      targetRadius: "0.5",
      targetWaistRadius: "",
      targetWaistZ: "",
      minSep: "50",
      marginMin: "1.5",
      maxResults: "8",
      sensOn: true,
      sensShift: "1",
      sensFocal: "1",
      sensM2: "0.1",
      usePulse: false,
    },
    optResult: null,
    optBusy: false,
    optSel: 1,
    optErrors: [],
    imp: { zmxText: "", agfText: "", lambda: "0.5876", zmx: null, agf: null, session: [], adoptedCount: 0 },
    fit: { csv: "", basis: "one_over_e2_radius", lambda: "0.632", res: null, meas: null, errs: [] },
    fld: {
      mode: "beamline",
      n: "48",
      dx: "0.05",
      lambda: "1.064",
      waist: "0.3",
      apOn: false,
      ap: "0.35",
      dist: "150",
      bz: "",
      method: "fresnel",
      sp: "ideal",
      srcMode: "gauss",
      mp1: "1",
      mp2: "0",
      res: null,
      resB: null,
      busy: false,
      progress: null,
      errs: [],
    },
    img: {
      fileName: "",
      loaded: false,
      busy: false,
      phase: null,
      width: 0,
      height: 0,
      decodedDtype: "",
      page: "1",
      pageCount: 1,
      channel: "gray",
      channels: [],
      calX: "",
      calY: "",
      bgMethod: "none",
      bgOffset: "",
      bgRects: [],
      drawTarget: "roi",
      activeBgRectIndex: null,
      darkFrame: null,
      darkError: null,
      roiMode: "full",
      roiX0: "",
      roiY0: "",
      roiW: "",
      roiH: "",
      previewView: "closeup",
      previewViewBeforeBgDraw: null,
      colorMap: "gray",
      profileKey: "cutX",
      residualMode: "counts",
      residualManualScaleCounts: null,
      roiFitNote: null,
      roiClampNote: null,
      result: null,
      render: null,
      errs: [],
      imageJobGeneration: 0,
      settingsNote: null,
      causticHandoff: null,
    },
    caustic: initialCausticTabState(),
  };
}

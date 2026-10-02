// ModeForge workbench — production port of the Claude Design prototype.
// All physics runs through packages/api (enforced by scripts/check-scope.mjs);
// this module only manages UI state, event wiring and rendering.

import {
  BUILTIN_MATERIALS,
  BUNDLE_BLOB_FALLBACK_BYTES_DEFAULT,
  RECOVERY_CALCULATION_VERSION,
  TRAIN_BUNDLE_PATH,
  TRAIN_PROBE_ENTRY_Z_MM,
  BundleError,
  ENSEMBLE_DRAWS,
  bundleBytesAsArrayBuffer,
  applyOverride,
  canonicalJson,
  checkRecoveredBeamBinding,
  checkTrainAgainstFit,
  createMeasuredMomentBeam,
  createRecoveredMomentBeam,
  createTrainBundleEntry,
  interpretCausticBundle,
  measurementTrainFingerprint,
  oneOverE2RadiusToBasisValueMm,
  parseBeamWidthMeasurementsCsv,
  parseProjectJson,
  prepareRecoveryContract,
  readCausticBundle,
  recoveryDigestOf,
  recoveryEvidenceDigestOf,
  renderRecoveryReason,
  renderRecoveryWarningMessage,
  runHeadlessJob,
  saveCausticBundle,
  selectActiveSourceEnsemble,
  serializeProject,
  validateMeasurementTrain,
  writeCausticBundle,
  effectivePlaneStatus,
  type ActiveSourceSelection,
  type BeamInput,
  type BeamlineComponent,
  type BundleFileInput,
  type CausticAxisFit,
  type CausticCampaignFit,
  type CausticPlaneGroup,
  type FieldImageGrid,
  type InterpretCausticBundleResult,
  type LabAxisMapping,
  type MeasuredEnvelopeResult,
  type MeasuredSourceEnsemble,
  type MeasuredSourceProjectSection,
  type MeasurementTrain,
  type MeasurementTrainAxisRecovery,
  type MeasurementTrainRecovery,
  type MeasurementTrainRecoverJobInput,
  type MeasurementTrainRecoverJobResult,
  type ModeForgeProject,
  type SimulationWarning,
  type SourceRecoveryInputIdentity,
  type SourceRecoveryModel,
  type SourceRecoveryProjectSection,
  type StoredRecoveryCalculated,
  type PreservedFitOrder,
  type PrepareRecoveryContractResult,
  type RecoveryContractPreparationReason,
} from "../../../packages/api/src/index.ts";
import { hermiteGaussianM2, laguerreGaussianM2 } from "../../../packages/api/src/index.ts";
import { componentLengthMm, computeSim, currentProjectInput } from "./compute.ts";
import { fmtInt, fmtMm, sig, sigRaw, withUnit } from "./format.ts";
import { saveLang, strings, type Lang, type Strings } from "./i18n.ts";
import { toAnalysisFloat32 } from "./image-pixels.ts";
import { plotVals, PLOT_FRAME, type PlotVals } from "./plot.ts";
import {
  PRESETS,
  applySuggestedImageRoi,
  captureViewSnapshot,
  causticFlowNextClick,
  focusSelectorFor,
  hitUserBgRectEdit,
  isCausticFlowPinTarget,
  causticSourceAdoptedCurrent,
  measuredMomentSourceActive,
  mutateProject,
  numericDraftValue,
  causticDiscardImpact,
  causticDiscardNeedsConfirm,
  commitCausticParam,
  draftCausticParam,
  invalidateCaustic,
  applyCausticCameraPreset,
  isCausticDraftParam,
  parseCausticRowParam,
  setCausticRowsIncluded,
  setCausticBackgroundMethod,
  campaignContextBackgroundMethod,
  causticObserveBackground,
  adoptDerivedZMm,
  fillCausticRowZ,
  toggleZGroupOpen,
  normalizeImageDrawTarget,
  resolveCausticZRefMm,
  resolveIdleImagePointerAction,
  selectImagePreviewView,
  transitionImageDrawMode,
  uniqueBundlePath,
  validateBundleCampaignContext,
  validateBundleEnsemble,
  validateBundleFit,
  validateBundleGroup,
  validateBundleObservation,
  viewRestorePlanForPass,
  BundleShapeError,
  applyCampaignTransition,
  claimBusy,
  claimProgress,
  isCurrent,
  releaseBusy,
  restoreCampaignSnapshot,
  startCampaignJob,
  campaignIdentityM,
  campaignIdentityR,
  clearCampaignRecovery,
  compareCampaignIdentity,
  setCampaignRecovery,
  campaignIdentityC,
  initialCausticTabState,
  trainDraftDecision,
  type CausticTrainRecovery,
  type CampaignEffectLog,
  type CampaignIdentityR,
  type CampaignJobKind,
  type CampaignNotice,
  type CampaignOwner,
  type CampaignTicket,
  type CampaignTransitionEffects,
  type CampaignTrigger,
  type CausticCampaignContext,
  type CausticProgress,
  type CausticTabState,
  type FocusSnapshot,
  type ImageColorMap,
  type ImageDrawTarget,
  type ImageProfileKey,
  type ImageRectHandle,
  type ImageResidualMode,
  type IdleImagePointerAction,
  type ScrollMetrics,
  type ScrollPosition,
  type Tab,
  BUNDLE_FIT_ORDER_KEY,
  splitBundleFit,
} from "./state.ts";
import { S } from "./store.ts";
import { renderBeamlineTab } from "./views/beamline.ts";
import {
  INITIAL_RECOVERY_DECLARATION_DRAFT,
  RECOVERY_DECLARATION_ACTS,
  applyRecoveryDeclarationEdit,
  declarationsFromDraft,
  declarationsOfSection,
  parseMeasurementTrainForm,
  type MeasurementTrainFormDraft,
} from "./measurement-train-form.ts";
import type {
  BeamAxisMetrics,
  MeasurementTrainResultViewmodel,
  RecoveryWarningLine,
} from "./views/measurement-train.ts";
import { causticFrameRenderCache, causticRenderViewPixels } from "./caustic-frame-cache.ts";
import { causticFrameOverlayWithBackgroundRects, labCentroidToPx } from "./caustic-frame-overlay.ts";
import { campaignFileOrder, draftsAfterBlur, fillZSequence, parseZSequenceFields } from "./caustic-z-assist.ts";
import {
  boundsRoiRect,
  COLOR_BAR_LAYOUT_W,
  configureImagePreview,
  drawColorBarBundle,
  ellipseBoxRect as previewEllipseBoxRect,
  finitePixelMax,
  fitCanvasLayout,
  fullView,
  integerRoiRect,
  imageDisplayView as previewImageDisplayView,
  imagePreviewWhitePoint,
  layoutImageColorBar,
  paintGrayPreview,
  resizeRoiRect,
  resolveColorMap,
  roiBoundaryVisible,
  roiEditHitPx,
  sameOverlayRect,
  translateRoiRect,
  type ImageOverlay,
  type OverlayLegendStrings,
  type OverlayRect,
  type PixelView,
} from "./image-preview.ts";
import {
  adjacentViewerRowId,
  adjacentZFieldKey,
  campaignPageInputToIndex,
  campaignTableFirstEmpty,
  campaignTableGroupIsProblematic,
  campaignTableGroupOpen,
  campaignTableZGroups,
  fileEntryFromPreflight,
  groupRowsForAggregation,
  imageTabPatchFromCausticFrame,
  observedViewerOrder,
  renderAperturePlanesTable,
  renderCausticTab,
  suggestCampaignRowsFromPreflight,
  viewerStripGroups,
} from "./views/caustic.ts";
import { exportProject, renderHeader, renderModal } from "./views/chrome.ts";
import { renderFieldTab, projectBeamW0 } from "./views/field.ts";
import { renderFitTab } from "./views/fit.ts";
import { renderImportTab } from "./views/importTab.ts";
import {
  buildAnalysisCsv,
  buildAnalysisSummaryJson,
  buildProfilePlotData,
  buildProfileResidualPlotData,
  imageRoiStateKey,
  IMAGE_PROFILE_KEYS,
  normalizeResidualValue,
  profileLabel,
  residualModeScaleFactor,
  residualScaleFromGrids,
  resolvedResidualMode,
  selectedResidualScale,
  renderImageTab,
  roiFromFitEligible,
  resolveTypedRoi,
  type ProfilePlotData,
} from "./views/image.ts";
import { rangeArray, renderOptimizerTab, solutionComponents } from "./views/optimizer.ts";
import { installInfoPanelPositioning } from "./info-panel-position.ts";
import "./base.css";
import "./workbench.css";

const appRoot = document.querySelector<HTMLDivElement>("#app");
if (!appRoot) throw new Error("ModeForge app root is missing");
const app = appRoot;

let lastPlot: PlotVals | null = null;

// ── rendering ─────────────────────────────────────────────

// 1C-G/3: every scroll container the workbench actually has — read off the
// `overflow: auto` declarations in workbench.css (.wb-shell, .wb-side,
// .wb-results, .wb-center, .caustic-table-wrap), the inline `overflow-y` of the
// import tab's workspace and the inline `overflow-x` of the beamline component
// strip. `.caustic-table-wrap` (max-height 360 px over up to 36 campaign rows)
// is the one the old five-selector list missed, which is why typing a z value
// in a lower row snapped the table back to the top; the horizontal component
// strip lost its offset the same way on every chip click.
// Several elements can match one selector (two tables on one tab), so the key
// carries the match index and every match is captured, not just the first.
const SCROLL_CONTAINERS = [
  ".wb-shell",
  ".wb-workspace",
  ".wb-center",
  ".wb-side",
  ".wb-results",
  ".caustic-table-wrap",
  ".ctable-plane-list",
  ".cviewer-strip",
  ".beamline-chip-strip",
] as const;

const WINDOW_SCROLL_KEY = "window";

/** Every scroll container plus the window, as ScrollMetrics for the pure planner. */
function scrollMetrics(): ScrollMetrics[] {
  const metrics: ScrollMetrics[] = [
    {
      key: WINDOW_SCROLL_KEY,
      top: window.scrollY,
      left: window.scrollX,
      maxTop: Math.max(0, document.documentElement.scrollHeight - window.innerHeight),
      maxLeft: Math.max(0, document.documentElement.scrollWidth - window.innerWidth),
    },
  ];
  for (const selector of SCROLL_CONTAINERS) {
    const elements = app.querySelectorAll<HTMLElement>(selector);
    elements.forEach((el, index) => {
      metrics.push({
        key: `${selector}#${index}`,
        top: el.scrollTop,
        left: el.scrollLeft,
        maxTop: Math.max(0, el.scrollHeight - el.clientHeight),
        maxLeft: Math.max(0, el.scrollWidth - el.clientWidth),
      });
    });
  }
  return metrics;
}

function elementForScrollKey(key: string): HTMLElement | null {
  const split = key.lastIndexOf("#");
  if (split < 0) return null;
  const selector = key.slice(0, split);
  const index = Number(key.slice(split + 1));
  if (!Number.isInteger(index) || index < 0) return null;
  return app.querySelectorAll<HTMLElement>(selector)[index] ?? null;
}

function applyScrollPlan(plan: readonly ScrollPosition[]): void {
  for (const entry of plan) {
    if (entry.key === WINDOW_SCROLL_KEY) {
      window.scrollTo(entry.left, entry.top);
      continue;
    }
    const el = elementForScrollKey(entry.key);
    if (!el) continue;
    el.scrollTop = entry.top;
    el.scrollLeft = entry.left;
  }
}

// Which tab the DOM currently on screen was built for. rerender() only carries
// scroll offsets and focus across a render of the SAME tab: a tab switch
// legitimately starts at the top, and the column selectors are shared between
// tabs, so restoring across a switch would drop the new tab mid-page.
let renderedTab: Tab | null = null;

function render(afterDraw?: () => void): void {
  const T = strings(S.lang);
  const sim = computeSim(S);
  let body = "";
  if (S.tab === "beamline") {
    const simOk = !!sim.canonical && !sim.canonical.warnings.some((w) => w.severity === "error") && sim.errors.length === 0;
    lastPlot = simOk ? plotVals(sim.dense, sim.canonical, S.project.beamline) : null;
    // 1C-G/1: the aperture-plane card is rendered ONLY while a measured moment
    // source is active, and it goes into the results column instead of being
    // appended after the workspace (where it squeezed the three columns).
    const aperturePanel = measuredMomentSourceActive(S.project)
      ? renderAperturePlanesTable(T, sim.canonical?.aperturePlanes, S.caustic.envelope)
      : "";
    body = renderBeamlineTab(T, sim, lastPlot ?? plotVals(null, null, []), aperturePanel);
  } else if (S.tab === "optimizer") {
    body = renderOptimizerTab(T);
  } else if (S.tab === "import") {
    body = renderImportTab(T);
  } else if (S.tab === "fit") {
    body = renderFitTab(T);
  } else if (S.tab === "caustic") {
    body = renderCausticTab(T);
  } else if (S.tab === "image") {
    body = renderImageTab(T);
  } else {
    body = renderFieldTab(T);
  }
  app.innerHTML = `
    <div class="wb-shell">
      ${renderHeader(T)}
      ${S.tab === "beamline" ? renderRecoverySourceCommand(T) : ""}
      ${body}
      ${renderModal(T)}
    </div>`;
  renderedTab = S.tab;
  highlightCausticNextField();
  requestAnimationFrame(() => {
    drawFieldCanvases();
    afterDraw?.();
  });
}

/**
 * 1C-G/3: the focused control and its caret, as a DOM-free snapshot. The
 * selector rule itself lives in state.ts (focusSelectorFor) so a test can pin
 * it without a DOM.
 */
function focusSnapshot(): FocusSnapshot | null {
  const active = document.activeElement as HTMLElement | null;
  if (!active || !app.contains(active)) return null;
  const selector = focusSelectorFor(
    { k: active.dataset.k, act: active.dataset.act, arg: active.dataset.arg, i: active.dataset.i },
    (value) => CSS.escape(value),
  );
  if (selector === null) return null;
  let selectionStart: number | null = null;
  let selectionEnd: number | null = null;
  if (active.dataset.k !== undefined && (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement)) {
    try {
      selectionStart = active.selectionStart;
      selectionEnd = active.selectionEnd;
    } catch {
      selectionStart = null;
    }
  }
  return { selector, selectionStart, selectionEnd };
}

function applyFocusPlan(focus: FocusSnapshot | null): void {
  if (focus === null) return;
  const el = app.querySelector<HTMLElement>(focus.selector);
  if (!el) return;
  el.focus({ preventScroll: true });
  if (focus.selectionStart !== null && (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) {
    try {
      el.setSelectionRange(focus.selectionStart, focus.selectionEnd ?? focus.selectionStart);
    } catch {
      /* selects etc. */
    }
  }
}

// [UX-A] flow-jump focuses the named control after innerHTML replace.
function elementForCausticFlowFocus(raw: string): HTMLElement | null {
  if (raw.startsWith("k:")) return app.querySelector(`[data-k="${CSS.escape(raw.slice(2))}"]`);
  if (raw.startsWith("act:")) {
    const act = CSS.escape(raw.slice(4));
    return (
      app.querySelector<HTMLElement>(`[data-act="${act}"]:not(.cflow-continue)`) ??
      app.querySelector<HTMLElement>(`[data-act="${act}"]`)
    );
  }
  if (raw.startsWith("anchor:")) return app.querySelector(`[data-flow-anchor="${CSS.escape(raw.slice(7))}"]`);
  return null;
}

function applyPendingCausticFlowFocus(): void {
  const raw = pendingCausticFlowFocus;
  pendingCausticFlowFocus = null;
  if (!raw) return;
  const el = elementForCausticFlowFocus(raw);
  if (!el) return;
  el.scrollIntoView({ block: "center", inline: "nearest" });
  el.focus({ preventScroll: true });
}

function highlightCausticNextField(): void {
  if (S.tab !== "caustic") return;
  const adopted = measuredMomentSourceActive(S.project) && causticSourceAdoptedCurrent(S.caustic);
  const next = causticFlowNextClick(S.caustic, adopted);
  if (next.kind !== "field") return;
  const el = app.querySelector(`[data-k="${CSS.escape(next.key)}"]`);
  if (!(el instanceof HTMLElement)) return;
  el.classList.add("cflow-next");
  el.closest(".field-col")?.classList.add("cflow-next");
}

function rerender(): void {
  // 1C-G/3: scroll and caret are now preserved on EVERY tab. The old opt-in
  // (image and caustic only) meant a keystroke on any other tab still scrolled
  // the shell back to the top, and it was exactly one selector short even on
  // the two tabs it did cover. A tab SWITCH still starts at the top.
  const sameTab = renderedTab === S.tab;
  // Scroll skip is shared by flow-jump (UX-A) and viewer-open (UX-B). It must
  // not drop the caret snapshot — only pendingCausticFlowFocus skips focus,
  // so the jump target wins over the jump button.
  const skipScrollRestore = skipScrollRestoreOnce;
  skipScrollRestoreOnce = false;
  const skipFocusRestore = pendingCausticFlowFocus !== null;
  const snapshot = captureViewSnapshot(
    sameTab && !skipScrollRestore ? scrollMetrics() : [],
    sameTab && !skipFocusRestore ? focusSnapshot() : null,
  );
  // rAF: scroll only. A second applyFocusPlan here reused the pre-replace
  // caret after the next keystroke (or after focus() reset it to 0) and
  // turned a deferred "1e" draft into "e1".
  render(() => {
    if (skipScrollRestore) return;
    applyScrollPlan(viewRestorePlanForPass(snapshot, scrollMetrics(), "raf").scroll);
  });
  // Sync: scroll + caret once, from the snapshot taken immediately before
  // innerHTML. Containers that settle after canvases are drawn are the rAF
  // pass's job; caret is already on the new node.
  const syncPlan = viewRestorePlanForPass(snapshot, scrollMetrics(), "sync");
  if (!skipScrollRestore) applyScrollPlan(syncPlan.scroll);
  applyFocusPlan(syncPlan.focus);
  if (pendingCausticFlowFocus) applyPendingCausticFlowFocus();
  else if (skipScrollRestore) {
    const selector = pendingScrollSelector ?? ".cviewer";
    pendingScrollSelector = null;
    app.querySelector(selector)?.scrollIntoView({ block: "start" });
  }
}

// ── field |E|² canvases (display-only colormap over API image grids) ──

const COLOR_STOPS = [
  [10, 13, 18],
  [22, 44, 66],
  [30, 92, 110],
  [55, 160, 130],
  [92, 225, 160],
  [225, 245, 200],
];

function drawImage(canvas: HTMLCanvasElement | null, grid: FieldImageGrid | undefined): void {
  if (!canvas || !grid || grid.values.length === 0) return;
  canvas.width = grid.nx;
  canvas.height = grid.ny;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const img = ctx.createImageData(grid.nx, grid.ny);
  for (let i = 0; i < grid.values.length; i += 1) {
    const t = Math.sqrt(Math.max(0, Math.min(1, grid.values[i])));
    const pos = t * (COLOR_STOPS.length - 1);
    const k = Math.min(COLOR_STOPS.length - 2, Math.floor(pos));
    const frac = pos - k;
    img.data[i * 4] = COLOR_STOPS[k][0] + (COLOR_STOPS[k + 1][0] - COLOR_STOPS[k][0]) * frac;
    img.data[i * 4 + 1] = COLOR_STOPS[k][1] + (COLOR_STOPS[k + 1][1] - COLOR_STOPS[k][1]) * frac;
    img.data[i * 4 + 2] = COLOR_STOPS[k][2] + (COLOR_STOPS[k + 1][2] - COLOR_STOPS[k][2]) * frac;
    img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
}

// Display-only framing and contrast. Not physics: the UI never recomputes
// widths or fits, it only decides which pixels to show and how to map them
// to 8-bit gray. A compact lab spot on a large sensor (typical: ~100 px
// D4 on 1600×1200, background 0–2 counts) is framed close-up so ring
// structure stays visible; contrast uses a 1–99.99 percentile of the
// *visible* pixels so a hot pixel cannot wash the frame while the beam
// core is not clipped to white. Linear LUT — sqrt flattened the core.
// Overlay presentation: D4sigma = solid green ellipse, fit = dashed orange
// ellipse, next-run ROI = solid blue rectangle (typed or drag-drawn),
// background samples = purple rectangles, suggested ROI = dashed cyan
// rectangle. Overlay strokes (ellipses, axes, centroid, ROI rects) get a
// two-pass dark halo (all underlays, then all
// colored strokes) so pinned colors stay readable on turbo/viridis without
// a later halo burying a neighbor; legend/caption keep boxes.
// Rectangles are drawn and listed only when an edge falls inside the crop.
// Compact spots default to a 3×D4 close-up; the view toggle switches to the
// full sensor so a larger ROI can actually be seen (a full-frame ROI has no
// edge in the close-up).
// A footer states that a 4sigma ellipse encloses about 86 percent of
// Gaussian power. ROI drag is a canvas overlay fast path: no innerHTML
// rerender per mousemove; state commits on pointerup. Empty space draws a
// new rectangle; the interior of the blue draft moves it; an edge or
// corner resizes it.
type RoiHandle = ImageRectHandle;
type RoiDragKind = "create" | "move" | "resize";

type RoiDrag = {
  pointerId: number;
  startClientX: number;
  startClientY: number;
  startX: number;
  startY: number;
  currentX: number;
  currentY: number;
  moved: boolean;
  kind: RoiDragKind;
  handle: RoiHandle | null;
  origin: OverlayRect | null;
  target: ImageDrawTarget;
  bgRectIndex: number | null;
};

let roiDrag: RoiDrag | null = null;

function imageDisplayView(imgW: number, imgH: number, overlay: ImageOverlay): PixelView {
  return previewImageDisplayView(imgW, imgH, overlay, {
    previewView: S.img.previewView,
    forceFull: isBgRectDrawMode(),
  });
}

function draftRoiRect(): OverlayRect | null {
  const st = S.img;
  if (st.roiMode !== "rect" || st.width <= 0 || st.height <= 0) return null;
  const resolved = resolveTypedRoi(st.roiX0, st.roiY0, st.roiW, st.roiH, st.width, st.height);
  if (resolved.kind === "valid" || resolved.kind === "clamped") return resolved.rect;
  return null;
}

function roiDraftKey(st: typeof S.img): string {
  return `${st.roiMode}|${st.roiX0}|${st.roiY0}|${st.roiW}|${st.roiH}`;
}

function commitClampedRoi(st: typeof S.img, rect: OverlayRect): typeof S.img {
  const next = {
    ...st,
    roiX0: String(rect.x0),
    roiY0: String(rect.y0),
    roiW: String(rect.width),
    roiH: String(rect.height),
  };
  return { ...next, roiClampNote: roiDraftKey(next) };
}

function syncTypedRoi(st: typeof S.img): typeof S.img {
  if (st.roiMode !== "rect" || st.width <= 0 || st.height <= 0) return st;
  const resolved = resolveTypedRoi(st.roiX0, st.roiY0, st.roiW, st.roiH, st.width, st.height);
  if (resolved.kind === "clamped") return commitClampedRoi(st, resolved.rect);
  return st;
}

function fullFrameRoiRect(): OverlayRect | null {
  const st = S.img;
  if (st.roiMode !== "full" || st.width <= 0 || st.height <= 0) return null;
  return { x0: 0, y0: 0, width: st.width, height: st.height };
}

function isBgRectDrawMode(): boolean {
  return normalizeImageDrawTarget(S.img.drawTarget, S.img.bgMethod) === "bg-rect";
}

function validActiveBgRectIndex(rects: readonly OverlayRect[] = S.img.bgRects, index: number | null = S.img.activeBgRectIndex): number | null {
  if (rects.length === 0) return null;
  return index !== null && Number.isInteger(index) && index >= 0 && index < rects.length ? index : 0;
}

const ROI_FROM_D4_SEMI_AXIS_FACTOR = 1.5;
const ROI_FROM_SIGMA_SEMI_AXIS_FACTOR = 6;
const ROI_FROM_FIT_SAFETY_MARGIN = 1.25;
const ROI_NON_SHRINK_MIN_AREA_RATIO = 0.85;

type RoiFromFit = { rect: OverlayRect; source: "d4sigma" | "fit-sigma" };

function ellipseBoxRect(cx: number, cy: number, a: number, b: number, thetaRad: number, imgW: number, imgH: number): OverlayRect | null {
  return previewEllipseBoxRect(cx, cy, a, b, thetaRad, imgW, imgH, ROI_FROM_FIT_SAFETY_MARGIN);
}

function roiRectFromReleasedWidths(): RoiFromFit | null {
  const st = S.img;
  const result = st.result;
  const imgW = st.width;
  const imgH = st.height;
  if (!result || !(imgW > 0 && imgH > 0)) return null;
  if (!roiFromFitEligible(result)) return null;
  const released = result.moments.stageB;
  if (
    released &&
    released.valid &&
    released.d4SigmaMajorPx !== null &&
    released.d4SigmaMinorPx !== null &&
    released.centroidXPx !== null &&
    released.centroidYPx !== null
  ) {
    const rect = ellipseBoxRect(
      released.centroidXPx,
      released.centroidYPx,
      ROI_FROM_D4_SEMI_AXIS_FACTOR * released.d4SigmaMajorPx,
      ROI_FROM_D4_SEMI_AXIS_FACTOR * released.d4SigmaMinorPx,
      released.thetaRad ?? 0,
      imgW,
      imgH,
    );
    if (rect) return { rect, source: "d4sigma" };
  }
  const gauss = result.fits.gauss2d;
  if (!gauss.converged || !gauss.params || gauss.geometryReleasable !== true) return null;
  const params = gauss.params;
  const rect = ellipseBoxRect(
    params.centerXPx,
    params.centerYPx,
    ROI_FROM_SIGMA_SEMI_AXIS_FACTOR * params.sigmaMajorPx,
    ROI_FROM_SIGMA_SEMI_AXIS_FACTOR * params.sigmaMinorPx,
    params.thetaRad,
    imgW,
    imgH,
  );
  return rect ? { rect, source: "fit-sigma" } : null;
}

function liveRoiRect(): OverlayRect | null {
  if (!roiDrag) return null;
  const imgW = S.img.width;
  const imgH = S.img.height;
  if (roiDrag.kind === "move" && roiDrag.origin) {
    return translateRoiRect(roiDrag.origin, roiDrag.currentX - roiDrag.startX, roiDrag.currentY - roiDrag.startY, imgW, imgH);
  }
  if (roiDrag.kind === "resize" && roiDrag.origin && roiDrag.handle) {
    return resizeRoiRect(roiDrag.origin, roiDrag.handle, roiDrag.currentX, roiDrag.currentY, imgW, imgH);
  }
  return boundsRoiRect(roiDrag.startX, roiDrag.startY, roiDrag.currentX, roiDrag.currentY, imgW, imgH);
}

function hitBgRectEdit(pt: { x: number; y: number }, hitPx: number, imgW: number, imgH: number) {
  return hitUserBgRectEdit(S.img.bgRects, pt, hitPx, imgW, imgH);
}

function idlePointerCursor(action: IdleImagePointerAction): RoiHandle | "move" | "create" {
  if (action.kind === "bg-rect") return action.hit;
  if (action.kind === "roi-resize") return action.handle;
  if (action.kind === "roi-move") return "move";
  return "create";
}

function roiCursor(hit: RoiHandle | "move" | "create"): string {
  if (hit === "move") return "move";
  if (hit === "n" || hit === "s") return "ns-resize";
  if (hit === "e" || hit === "w") return "ew-resize";
  if (hit === "ne" || hit === "sw") return "nesw-resize";
  if (hit === "nw" || hit === "se") return "nwse-resize";
  return "crosshair";
}

function suggestionRoiRect(): OverlayRect | null {
  const campaignRoi = S.img.causticHandoff?.roi;
  if (campaignRoi) {
    return integerRoiRect(campaignRoi.x0, campaignRoi.y0, campaignRoi.width, campaignRoi.height, S.img.width, S.img.height);
  }
  const rect = S.img.result?.roi.suggestion?.rect;
  if (!rect) return null;
  return integerRoiRect(rect.x0, rect.y0, rect.width, rect.height, S.img.width, S.img.height);
}

function overlayFromResult(): ImageOverlay {
  const result = S.img.result;
  const live = liveRoiRect();
  const roi = roiDrag?.target === "roi" ? live ?? draftRoiRect() ?? fullFrameRoiRect() : draftRoiRect() ?? fullFrameRoiRect();
  const resolvedAutoRects = result?.background.requestedMethod === "auto" && S.img.bgMethod === "auto" ? (result.background.resolvedRects ?? []) : null;
  const bgRects = (resolvedAutoRects ?? S.img.bgRects).map((rect) => ({ x0: rect.x0, y0: rect.y0, width: rect.width, height: rect.height }));
  let activeBgRectIndex = resolvedAutoRects === null ? validActiveBgRectIndex() : null;
  if (resolvedAutoRects === null && roiDrag?.target === "bg-rect" && live) {
    if (roiDrag.bgRectIndex === null) {
      bgRects.push(live);
      activeBgRectIndex = bgRects.length - 1;
    } else if (roiDrag.bgRectIndex >= 0 && roiDrag.bgRectIndex < bgRects.length) {
      bgRects[roiDrag.bgRectIndex] = live;
      activeBgRectIndex = roiDrag.bgRectIndex;
    }
  }
  const suggestionRaw = suggestionRoiRect();
  const suggestion = suggestionRaw && roi && sameOverlayRect(suggestionRaw, roi) ? null : suggestionRaw;
  if (!result) return { roi, suggestion, bgRects, activeBgRectIndex, centroid: null, ellipse: null, fitEllipse: null };
  const released = result.moments.stageB;
  const params = result.fits.gauss2d.params;
  const widths = result.fits.fitWidths;
  let ellipse: ImageOverlay["ellipse"] = null;
  let fitEllipse: ImageOverlay["fitEllipse"] = null;
  let centroid: ImageOverlay["centroid"] = null;
  if (
    released &&
    released.valid &&
    released.d4SigmaMajorPx !== null &&
    released.d4SigmaMinorPx !== null &&
    released.centroidXPx !== null &&
    released.centroidYPx !== null
  ) {
    centroid = { x: released.centroidXPx, y: released.centroidYPx };
    ellipse = {
      cx: released.centroidXPx,
      cy: released.centroidYPx,
      majorPx: released.d4SigmaMajorPx,
      minorPx: released.d4SigmaMinorPx,
      thetaRad: released.thetaRad ?? 0,
      color: "#5CE1A0",
    };
  }
  if (params && widths && widths.d4SigmaMajorPx > 0 && widths.d4SigmaMinorPx > 0) {
    if (!centroid) centroid = { x: params.centerXPx, y: params.centerYPx };
    fitEllipse = {
      cx: params.centerXPx,
      cy: params.centerYPx,
      majorPx: widths.d4SigmaMajorPx,
      minorPx: widths.d4SigmaMinorPx,
      thetaRad: params.thetaRad,
      color: "#F2B33D",
    };
  } else if (params && !centroid) {
    centroid = { x: params.centerXPx, y: params.centerYPx };
  }
  return { roi, suggestion, bgRects, activeBgRectIndex, centroid, ellipse, fitEllipse };
}

function analyzerOverlayLegend(T: ReturnType<typeof strings>): OverlayLegendStrings {
  return {
    d4Sigma: T.imgD4Sigma,
    fit: T.imgLegendFit,
    centroid: T.imgCentroid,
    roi: T.imgLegendRoi,
    roiFullFrameNote: T.imgRoiFullFrameNote,
    bgRect: T.imgLegendBgRect,
    suggestion: T.imgLegendSuggestion,
  };
}

function drawRawImage(canvas: HTMLCanvasElement | null, pixels: Float32Array | null | undefined, width: number, height: number): void {
  if (!canvas || !pixels || width <= 0 || height <= 0 || pixels.length === 0) return;
  const overlay = overlayFromResult();
  const view = imageDisplayView(width, height, overlay);
  const T = strings(S.lang);
  const notes: string[] = [];
  if (overlay.ellipse || overlay.fitEllipse) notes.push(T.imgEllipsePowerNote);
  if (overlay.roi && !roiBoundaryVisible(overlay.roi, view)) notes.push(T.imgRoiOutsideCrop);
  const editable = roiDrag?.target === "roi" ? liveRoiRect() ?? draftRoiRect() : draftRoiRect();
  paintGrayPreview({
    canvas,
    pixels,
    width,
    height,
    view,
    colorMap: resolveColorMap(S.img.colorMap),
    overlay,
    overlayCanvas: document.querySelector<HTMLCanvasElement>("#img-overlay"),
    colorBar: { ids: { wrap: "#img-colorbar", strip: "#img-colorbar-canvas", ticks: "#img-colorbar-ticks" }, unit: T.imgCountsUnit },
    overlayOpts: {
      roiHandles: Boolean(editable && overlay.roi && sameOverlayRect(editable, overlay.roi)),
      showFullFrameRoiNote: S.img.roiMode === "full" && liveRoiRect() === null,
      legend: analyzerOverlayLegend(T),
      caption: notes,
    },
  });
}

configureImagePreview({
  tab: () => S.tab,
  paint: () => drawFieldCanvases(),
});

function residualGridView(
  display: { width: number; height: number; blockSizePx: number },
  roi: { x0: number; y0: number },
  view: PixelView,
): PixelView {
  const block = Math.max(1, display.blockSizePx);
  const x0 = Math.max(0, Math.floor((view.x0 - roi.x0) / block));
  const y0 = Math.max(0, Math.floor((view.y0 - roi.y0) / block));
  const x1 = Math.min(display.width, Math.ceil((view.x0 + view.width - roi.x0) / block));
  const y1 = Math.min(display.height, Math.ceil((view.y0 + view.height - roi.y0) / block));
  if (x1 <= x0 || y1 <= y0) return { x0: 0, y0: 0, width: display.width, height: display.height };
  return { x0, y0, width: x1 - x0, height: y1 - y0 };
}

function residualCoversView(roi: { x0: number; y0: number; width: number; height: number }, view: PixelView): boolean {
  return roi.x0 <= view.x0 && roi.y0 <= view.y0 && roi.x0 + roi.width >= view.x0 + view.width && roi.y0 + roi.height >= view.y0 + view.height;
}

function residualModeUnit(mode: ImageResidualMode): string {
  const T = strings(S.lang);
  return mode === "percent-peak" ? "%" : mode === "sigma" ? "σ_B" : T.imgCountsUnit;
}

function residualNormalizationFactor(): number {
  const result = S.img.result;
  const input = {
    amplitudeCounts: result?.fits.gauss2d.params?.amplitudeCounts,
    sigmaCounts: result?.noise.sigmaCounts,
    scaleSource: result?.noise.scaleSource,
    floorApplied: result?.noise.floorApplied,
  };
  const factor = residualModeScaleFactor(resolvedResidualMode(S.img.residualMode, input), input);
  // A disabled mode cannot be selected through the UI. This fallback only
  // protects a stale display state while a result is replaced.
  return factor ?? 1;
}

function drawResidualImage(canvas: HTMLCanvasElement | null, model: "gauss" | "superGauss" = "gauss"): void {
  const result = S.img.result;
  const display = model === "superGauss" ? result?.residuals?.superGauss?.display : result?.residuals?.display;
  if (!canvas || !display || display.width <= 0 || display.height <= 0 || display.values.length === 0) return;
  const overlay = overlayFromResult();
  const frameW = S.img.width;
  const frameH = S.img.height;
  const imageView =
    frameW > 0 && frameH > 0 ? imageDisplayView(frameW, frameH, overlay) : fullView(display.width, display.height);
  const roi = result?.roi.rect ?? { x0: 0, y0: 0, width: display.width, height: display.height };
  const covers = residualCoversView(roi, imageView);
  const view = covers ? residualGridView(display, roi, imageView) : { x0: 0, y0: 0, width: display.width, height: display.height };
  canvas.width = view.width;
  canvas.height = view.height;
  canvas.style.imageRendering = view.width >= 256 || view.height >= 256 ? "auto" : "pixelated";
  fitCanvasLayout(canvas, view.width, view.height);
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  // S is ROI-wide and crop-invariant: never derive it from the visible
  // window. residualScaleFromGrids also filters JSON-null empty blocks.
  const autoScaleCounts = residualScaleFromGrids([result?.residuals?.display, result?.residuals?.superGauss?.display]);
  const maxAbsCounts = selectedResidualScale(autoScaleCounts, S.img.residualManualScaleCounts);
  const factor = residualNormalizationFactor();
  const maxAbs = maxAbsCounts * factor;
  const img = ctx.createImageData(view.width, view.height);
  let dst = 0;
  for (let y = 0; y < view.height; y += 1) {
    const row = (view.y0 + y) * display.width + view.x0;
    for (let x = 0; x < view.width; x += 1) {
      const value = normalizeResidualValue(display.values[row + x], factor);
      const t = maxAbs > 0 && value !== null ? Math.max(-1, Math.min(1, value / maxAbs)) : 0;
      const mag = Math.abs(t);
      if (t >= 0) {
        img.data[dst] = Math.round(14 + (242 - 14) * mag);
        img.data[dst + 1] = Math.round(16 + (179 - 16) * mag);
        img.data[dst + 2] = Math.round(22 + (61 - 22) * mag);
      } else {
        img.data[dst] = Math.round(14 + (111 - 14) * mag);
        img.data[dst + 1] = Math.round(16 + (168 - 16) * mag);
        img.data[dst + 2] = Math.round(22 + (245 - 22) * mag);
      }
      img.data[dst + 3] = 255;
      dst += 4;
    }
  }
  ctx.putImageData(img, 0, 0);
  layoutImageColorBar(
    canvas,
    "gray",
    maxAbs,
    residualModeUnit(
      resolvedResidualMode(S.img.residualMode, {
        amplitudeCounts: result?.fits.gauss2d.params?.amplitudeCounts,
        sigmaCounts: result?.noise.sigmaCounts,
        scaleSource: result?.noise.scaleSource,
        floorApplied: result?.noise.floorApplied,
      }),
    ),
    model === "superGauss"
      ? { wrap: "#img-residual-super-colorbar", strip: "#img-residual-super-colorbar-canvas", ticks: "#img-residual-super-colorbar-ticks" }
      : { wrap: "#img-residual-colorbar", strip: "#img-residual-colorbar-canvas", ticks: "#img-residual-colorbar-ticks" },
    true,
  );
  const titleEl = document.querySelector(model === "gauss" ? "#img-residual-title" : "#img-residual-super-title");
  if (titleEl) {
    const T = strings(S.lang);
    const windowTitle = covers
      ? T.imgResidualWindowLabel(imageView.width, imageView.height)
      : T.imgResidualRoiLabel(roi.width, roi.height);
    titleEl.textContent = `${windowTitle} · ${model === "gauss" ? T.imgResidualGaussMap : T.imgResidualSuperMap}`;
  }
}

// ── field job dispatch: Web Worker with progress, sync fallback ──

import type { FieldWorkerRequest, FieldWorkerResponse } from "./field-worker.ts";

let fieldWorker: Worker | null | undefined;
let fieldJobToken = 0;
let pendingFieldKind: "field-beamline" | "field-fresnel" = "field-beamline";

function handleFieldJobResult(result: ReturnType<typeof runHeadlessJob>): void {
  S.fld = { ...S.fld, busy: false, progress: null };
  if (!result.ok) {
    if (pendingFieldKind === "field-beamline") S.fld = { ...S.fld, resB: null, errs: result.errors };
    else S.fld = { ...S.fld, res: null, errs: result.errors };
  } else if (result.value.kind === "field-beamline") {
    S.fld = { ...S.fld, resB: result.value.result };
  } else if (result.value.kind === "field-fresnel") {
    S.fld = { ...S.fld, res: result.value.result };
  }
  rerender();
}

function getFieldWorker(): Worker | null {
  if (fieldWorker !== undefined) return fieldWorker;
  try {
    fieldWorker = new Worker(new URL("./field-worker.ts", import.meta.url), { type: "module" });
    fieldWorker.onmessage = (event: MessageEvent<FieldWorkerResponse>) => {
      const message = event.data;
      if (message.token !== fieldJobToken) return; // stale run superseded by a newer click
      if (message.type === "progress") {
        S.fld = { ...S.fld, progress: { done: message.done, total: message.total } };
        rerender();
        return;
      }
      handleFieldJobResult(message.result);
    };
    fieldWorker.onerror = () => {
      fieldWorker?.terminate();
      fieldWorker = null;
      if (S.fld.busy) {
        S.fld = { ...S.fld, busy: false, progress: null, errs: ["field worker failed — retry runs on the main thread"] };
        rerender();
      }
    };
  } catch {
    fieldWorker = null;
  }
  return fieldWorker;
}

function dispatchFieldJob(job: FieldWorkerRequest["job"]): void {
  pendingFieldKind = job.kind;
  fieldJobToken += 1;
  const worker = getFieldWorker();
  if (worker) {
    const request: FieldWorkerRequest = { token: fieldJobToken, job };
    worker.postMessage(request);
    return;
  }
  const requestId = fieldJobToken;
  setTimeout(() => {
    if (requestId !== fieldJobToken) return;
    handleFieldJobResult(runHeadlessJob(job));
  }, 30);
}

// ── image job dispatch: Web Worker for analyze/decode, await fallback ──

import type {
  ImageDecodeChannel,
  ImageWorkerJobInput,
  ImageWorkerRequest,
  ImageWorkerRequestResult,
  ImageWorkerResponse,
} from "./image-worker.ts";
import { runImageWorkerRequest } from "./image-worker.ts";
import {
  CausticAbortError,
  rejectPendingWithAbort,
  runCausticWorkerRequest,
  type CausticRadiometryStatement,
  type CausticWorkerJob,
  type CausticWorkerRequest,
  type CausticWorkerResponse,
} from "./caustic-worker.ts";

let imageWorker: Worker | null | undefined;
let imageJobToken = 0;
const pendingImageJobs = new Map<
  number,
  { resolve: (result: ImageWorkerRequestResult) => void; reject: (error: Error) => void }
>();

function getImageWorker(): Worker | null {
  if (imageWorker !== undefined) return imageWorker;
  try {
    imageWorker = new Worker(new URL("./image-worker.ts", import.meta.url), { type: "module" });
    imageWorker.onmessage = (event: MessageEvent<ImageWorkerResponse>) => {
      const message = event.data;
      const pending = pendingImageJobs.get(message.requestId);
      pendingImageJobs.delete(message.requestId);
      if (!pending) return; // stale run superseded by a newer request
      if (message.type === "done") pending.resolve(message.result);
      else pending.reject(new Error(message.message));
    };
    imageWorker.onerror = () => {
      imageWorker?.terminate();
      imageWorker = null;
      pendingImageJobs.forEach((pending) => pending.reject(new Error("image worker failed — retry runs on the main thread")));
      pendingImageJobs.clear();
    };
  } catch {
    imageWorker = null;
  }
  return imageWorker;
}

async function runImageJob(job: ImageWorkerJobInput): Promise<ImageWorkerRequestResult> {
  imageJobToken += 1;
  const requestId = imageJobToken;
  const worker = getImageWorker();
  if (worker) {
    return new Promise<ImageWorkerRequestResult>((resolve, reject) => {
      pendingImageJobs.set(requestId, { resolve, reject });
      const request: ImageWorkerRequest = { requestId, job };
      worker.postMessage(request);
    });
  }
  // Worker unavailable: await the pure core directly on the main thread.
  const response = await runImageWorkerRequest({ requestId, job });
  if (response.type === "done") return response.result;
  throw new Error(response.message);
}

// ── caustic worker: serial jobs, one source cache, abort = terminate ──

// [I5a] mod-caustic-worker begin
let causticWorker: Worker | null | undefined;
let causticRequestId = 0;
let causticPostedSourceId: string | null = null;
let causticViewerGeneration = 0;
// Shared skip for the next render: flow-jump (UX-A) and viewer-open (UX-B).
let skipScrollRestoreOnce = false;
let pendingScrollSelector: string | null = null;
let causticThumbObserver: IntersectionObserver | null = null;
const causticFiles = new Map<string, File>();
const pendingCausticJobs = new Map<number, { resolve: (result: CausticWorkerResponse) => void; reject: (error: Error) => void }>();
// [UX-A] consumed by rerender() so a flow-jump focuses the target, not the jump button.
let pendingCausticFlowFocus: string | null = null;
// [I5a] mod-caustic-worker end

// [I5a] inv-dispatcher-worker begin
function getCausticWorker(): Worker | null {
  if (causticWorker !== undefined) return causticWorker;
  try {
    causticWorker = new Worker(new URL("./caustic-worker.ts", import.meta.url), { type: "module" });
    causticWorker.onmessage = (event: MessageEvent<CausticWorkerResponse>) => {
      const message = event.data;
      const pending = pendingCausticJobs.get(message.requestId);
      pendingCausticJobs.delete(message.requestId);
      if (!pending) return;
      if (message.type === "done") pending.resolve(message);
      else pending.reject(new Error(message.message));
    };
    causticWorker.onerror = () => {
      abortCausticWorker();
    };
  } catch {
    causticWorker = null;
  }
  return causticWorker;
}
// [I5a] inv-dispatcher-worker end

// [I5a] R02 begin
/** Jobs that post to the caustic worker; imports and the export never do, viewer renders carry no owner. */
const CAUSTIC_WORKER_OWNER_KINDS: ReadonlySet<CampaignOwner["kind"]> = new Set(["A", "O", "F", "P"]);

function abortCausticWorker(): void {
  const hadWork = pendingCausticJobs.size > 0;
  rejectPendingWithAbort(pendingCausticJobs);
  causticWorker?.terminate();
  causticWorker = undefined;
  // Stage 5a: the job whose request was just refused lets go of busy and
  // progress at once, so its own late catch finds nothing left to release. The
  // queue names no owner per request (a worker generation W stays deferred);
  // the worker is serial and the job holding busy is the one posting to it.
  // Known limit: a viewer render still queued while that job sits between two
  // awaits of its own also counts as its work.
  if (hadWork) {
    for (const owner of [S.caustic.busyOwner, S.caustic.progressOwner]) {
      if (owner !== null && CAUSTIC_WORKER_OWNER_KINDS.has(owner.kind)) S.caustic = releaseBusy(S.caustic, owner);
    }
  }
  // [UX-B] The shared cleanup: V moves on, so in-flight renders see a new
  // generation; cached pixels, the pin, the posted source id and the thumbnail
  // observer go, and the viewer closes.
  resetCausticViewerResources();
  S.caustic = {
    ...S.caustic,
    viewerOpen: false,
    viewerRowId: null,
    viewerPhase: "idle",
    viewerErrs: [],
  };
}
// [I5a] R02 end

// [I5a] inv-dispatcher-job begin
async function runCausticJob(job: CausticWorkerJob): Promise<Extract<CausticWorkerResponse, { type: "done" }>["result"]> {
  causticRequestId += 1;
  const requestId = causticRequestId;
  const request = { ...job, requestId } as CausticWorkerRequest;
  const worker = getCausticWorker();
  if (worker) {
    const response = await new Promise<CausticWorkerResponse>((resolve, reject) => {
      pendingCausticJobs.set(requestId, { resolve, reject });
      const transfer: Transferable[] = [];
      if ("fileBytes" in request && request.fileBytes) transfer.push(request.fileBytes);
      worker.postMessage(request, transfer);
    });
    if (response.type === "error") throw new Error(response.message);
    return response.result;
  }
  const response = await runCausticWorkerRequest(request);
  if (response.type === "error") throw new Error(response.message);
  return response.result;
}
// [I5a] inv-dispatcher-job end

// [I5a] dep-caustic-inputs begin
function causticSourceId(file: File): string {
  return `${file.name}:${file.size}:${file.lastModified}`;
}

function causticMapping(): LabAxisMapping {
  return {
    swapXY: false,
    flipX: false,
    flipY: false,
    offsetXmm: 0,
    offsetYmm: 0,
    confirmed: S.caustic.mappingConfirmed,
  };
}

// F-12: the UI states only what a user can state. Bit depth, channel, ICC
// presence and the linearization status are container facts and are derived in
// the worker next to the decoded frame (caustic-worker.ts
// resolveCausticRadiometry), with the same rules the single-frame analyzer
// uses. The defaults are all "not confirmed", which the section-2 gates turn
// into a review verdict — that is the honest state of an unknown camera.
function causticRadiometryStatement(): CausticRadiometryStatement {
  return {
    cameraLutKnown: S.caustic.cameraLutKnown,
    detectorLinearityConfirmed: S.caustic.detectorLinearityConfirmed,
    flatFieldStatus: S.caustic.flatFieldStatus,
  };
}

function causticCalibration(): { pixelPitchUmX: number; pixelPitchUmY: number } {
  return {
    pixelPitchUmX: Number(S.caustic.pitchX) || 3.45,
    pixelPitchUmY: Number(S.caustic.pitchY) || 3.45,
  };
}
// [I5a] dep-caustic-inputs end

// [I5a] R01.1 begin
// ── Stage 5a: runtime owners, the shared transition and its notices ──
//
// state.ts decides (tickets, owners, the replacement table). This block applies
// those decisions to what lives only here: the viewer generation V with its
// caches, pin, posted source id and thumbnail observer, and the propagation
// plan P. `busy` or `progress` without an owner comes from a writer that is not
// converted yet; such a writer (owner `null`) reaches only fields nobody owns.

function sameCausticOwner(a: CampaignOwner | null, b: CampaignOwner | null): boolean {
  return a !== null && b !== null && a.kind === b.kind && a.ticket === b.ticket;
}

/** A ticketed job compares its ticket, a propagation run its P token, the export whether the bar is still its own. */
function causticOwnerCurrent(owner: CampaignOwner): boolean {
  if (owner.kind === "P") return owner.ticket === causticPropagationToken;
  if (owner.kind === "export") return sameCausticOwner(S.caustic.progressOwner, owner);
  return isCurrent(S.caustic, { kind: owner.kind, value: owner.ticket });
}

/** Release for a writer without an owner: never an owned field, never the spinner of a running propagation. */
function releaseUnownedCaustic(state: CausticTabState): CausticTabState {
  const propagationHolds = causticPropagationBusyOwner !== null;
  const busy = state.busyOwner === null && !propagationHolds;
  const progress = state.progressOwner === null && !propagationHolds;
  return { ...state, ...(busy ? { busy: false, phase: null } : {}), ...(progress ? { progress: null } : {}) };
}

/** A job's error: a superseded job writes nothing, and only the matching owner gives busy and progress up. */
function showCausticError(message: string, owner: CampaignOwner | null = null): void {
  if (owner !== null && !causticOwnerCurrent(owner)) return;
  const released = owner === null ? releaseUnownedCaustic(S.caustic) : releaseBusy(S.caustic, owner);
  S.caustic = { ...released, errs: [message] };
  rerender();
}

/** A job ends: its own busy and progress go, anybody else's stay. */
function endCausticJob(owner: CampaignOwner | null): void {
  S.caustic = owner === null ? releaseUnownedCaustic(S.caustic) : releaseBusy(S.caustic, owner);
}

function causticNoticeText(notice: CampaignNotice): string {
  const T = strings(S.lang);
  return notice.kind === "refused" ? T.causticJobRefused(notice.job, notice.running) : T.causticJobDiscarded(notice.job, notice.reason);
}

/** Notices go to the visible bundle note; later result notes must keep them until the next explicit job. */
function noteCampaignNotices(notices: readonly CampaignNotice[]): void {
  if (notices.length === 0) return;
  S.caustic = { ...S.caustic, bundleNote: notices.map(causticNoticeText).join(" ") };
}

/** Shared viewer cleanup: V moves on; frames, thumbnails, the pin, the posted source id and the thumbnail observer go. */
function resetCausticViewerResources(): void {
  causticViewerGeneration += 1;
  causticFrameRenderCache.unpin();
  causticFrameRenderCache.clear();
  causticPostedSourceId = null;
  if (causticThumbObserver) {
    causticThumbObserver.disconnect();
    causticThumbObserver = null;
  }
}

/** Drop the plan, move P on, take the spinner from a propagation run and forget the key; the caller syncs. */
function resetCausticPropagation(): void {
  if (causticPropagationTimer !== null) {
    clearTimeout(causticPropagationTimer);
    causticPropagationTimer = null;
  }
  causticPropagationToken += 1;
  releaseCausticPropagationBusy();
  lastCausticPropagationKey = null;
}

/** Whether a propagation run that is not converted yet holds the spinner right now. */
function unownedPropagationSpinner(): boolean {
  return causticPropagationBusyOwner !== null && S.caustic.busyOwner === null;
}

/** What a transition or an accepted start reports, applied to V, P and the visible note. */
function applyCausticTransitionEffects(effects: CampaignTransitionEffects, propagationHeld = false): void {
  // A propagation run keeps its claim only while the spinner is still its own.
  if (!S.caustic.busy || (S.caustic.busyOwner !== null && S.caustic.busyOwner.kind !== "P")) causticPropagationBusyOwner = null;
  if (effects.viewerReset) resetCausticViewerResources();
  if (effects.propagation === "reset") resetCausticPropagation();
  if (effects.propagation !== "none") syncCausticPropagation();
  // That propagation's spinner is P's business, not a discarded campaign job.
  noteCampaignNotices(propagationHeld ? effects.notices.filter((notice) => notice.job !== "unknown") : effects.notices);
}

/**
 * The shared invalidating transition of main.ts: state.ts moves the tickets,
 * clears the runtime fields of every owner that loses its job, drops data and
 * closes the viewer; the effects it reports are applied here. Later regions
 * call this instead of writing tickets, busy or the viewer themselves.
 */
function applyCausticTransition(trigger: CampaignTrigger, by: CampaignTicket | null = null): CampaignTransitionEffects {
  const propagationHeld = unownedPropagationSpinner();
  const moved = applyCampaignTransition(S.caustic, trigger, by);
  S.caustic = moved.state;
  applyCausticTransitionEffects(moved.effects, propagationHeld);
  return moved.effects;
}

/** Start a ticketed job: a refusal shows its named notice and touches nothing else; an accepted start applies its table row. */
function startCausticJob(kind: CampaignJobKind, progress: CausticProgress | null = null): CampaignOwner | null {
  const propagationHeld = unownedPropagationSpinner();
  const decision = startCampaignJob(S.caustic, kind, progress);
  if (!decision.ok) {
    noteCampaignNotices([decision.notice]);
    rerender();
    return null;
  }
  S.caustic = decision.state;
  lastProgressRerenderAt = 0;
  applyCausticTransitionEffects(decision.effects, propagationHeld);
  return { kind, ticket: decision.ticket.value };
}
// [I5a] R01.1 end

// ── 1C-G/4: progress ──────────────────────────────────────────────────
//
// The observe loop can run for minutes over dozens of frames and showed
// nothing but a disabled button. It now publishes a progress record per frame;
// the render is throttled to one per PROGRESS_RERENDER_MS so a fast stack does
// not spend its time rebuilding the DOM, and the last update of a run is
// always flushed by the state change that ends it.

// [I5a] mod-progress begin
const PROGRESS_RERENDER_MS = 100;
let lastProgressRerenderAt = 0;
// [I5a] mod-progress end

// [I5a] R01.2 begin
/** Localized column word, reused as the frame label of the observe progress. */
function pageWord(): string {
  return strings(S.lang).causticColPage;
}

/**
 * Stage 5a: a writer without an owner never paints over an owned bar; an owner
 * restarts its own bar while its job is current, or claims a free one.
 */
function startCausticProgress(
  phase: CausticProgress["phase"],
  total: number,
  label: string,
  owner: CampaignOwner | null = null,
): void {
  const progress: CausticProgress = { phase, done: 0, total, label, startedAt: Date.now() };
  if (owner === null) {
    if (S.caustic.progressOwner !== null) return;
    S.caustic = { ...S.caustic, progress };
  } else {
    if (owner.kind !== "export" && !causticOwnerCurrent(owner)) return;
    if (sameCausticOwner(S.caustic.progressOwner, owner)) S.caustic = { ...S.caustic, progress };
    else {
      const claimed = claimProgress(S.caustic, owner, progress);
      if (!claimed.ok) return;
      S.caustic = claimed.state;
    }
  }
  lastProgressRerenderAt = 0;
}

/** Only the bar's own writer moves it: a current owner its own bar, a writer without an owner an unowned bar. */
function updateCausticProgress(done: number, label: string, owner: CampaignOwner | null = null): void {
  const progress = S.caustic.progress;
  if (progress === null) return;
  const own =
    owner === null
      ? S.caustic.progressOwner === null
      : causticOwnerCurrent(owner) && sameCausticOwner(S.caustic.progressOwner, owner);
  if (!own) return;
  S.caustic = { ...S.caustic, progress: { ...progress, done, label } };
  const now = Date.now();
  if (now - lastProgressRerenderAt < PROGRESS_RERENDER_MS) return;
  lastProgressRerenderAt = now;
  rerender();
}
// [I5a] R01.2 end


// [I5a] R09.1 begin
/**
 * Stage 5a (R09, L3): the one commit path of every campaign input of this tab.
 *
 * Which row of the replacement table an input is, and what it takes down, is
 * decided by its reducer in state.ts (invalidateCaustic, setCausticRowsIncluded,
 * adoptDerivedZMm and the reducers built on them); the reducer reports the
 * transition it ran into `log`. This writes the new state and then applies what
 * lives only here, through the shared helper of R01: V with the frame and
 * thumbnail caches, the pin, the posted source id and the thumbnail observer,
 * the P reset with its sync for the project on screen, and the named notice of
 * a replaced job. An unchanged input returns the identical state: nothing is
 * written, V and P stay, and the caller does not repaint.
 *
 * I-56 in short: pitch, mapping and the radiometry statements are part of every
 * observation and of its fingerprint ("observation-input"); the wavelength and
 * z_ref enter only the campaign level ("fit-input"), so the frames and a
 * running observation stay valid.
 */
function commitCausticInput(
  reduce: (state: CausticTabState, log: CampaignEffectLog) => CausticTabState | null,
): boolean {
  const propagationHeld = unownedPropagationSpinner();
  const log: CampaignEffectLog = [];
  const next = reduce(S.caustic, log);
  if (next === null || next === S.caustic) return false;
  S.caustic = next;
  for (const effects of log) applyCausticTransitionEffects(effects, propagationHeld);
  return true;
}

/** A camera or radiometry statement of every observation: the "observation-input" row, then the new value. */
function commitCausticObservationInput(write: (state: CausticTabState) => CausticTabState): boolean {
  return commitCausticInput((state, log) => write(invalidateCaustic(state, "observations", log)));
}
// [I5a] R09.1 end

// [I5a] R10.1 begin
/**
 * Stage 5a (R10): one file of the capture job A. Only a valid answer for a still
 * current A is taken over - file map, file entry and rows - and that takeover is
 * the "capture-commit" row: a running observation, the fit level and the
 * recovery go, P is reset and synced, the viewer closes. The frames observed
 * under the rows this file replaces go with those rows. A job that lost its
 * ticket while it waited answers `false` and writes nothing.
 */
async function preflightCausticFile(file: File, owner: CampaignOwner): Promise<boolean> {
  const sourceFileId = causticSourceId(file);
  const fileBytes = await file.arrayBuffer();
  if (!causticOwnerCurrent(owner)) return false;
  const result = await runCausticJob({ op: "preflight", fileBytes, fileName: file.name });
  if (!causticOwnerCurrent(owner)) return false;
  if (result.op !== "preflight") throw new Error("unexpected caustic preflight result");
  if (!result.ok) throw new Error(result.errors.join("; "));
  const entry = fileEntryFromPreflight(sourceFileId, result.result);
  const rows = suggestCampaignRowsFromPreflight({ sourceFileId, fileName: file.name, preflight: result.result });
  applyCausticTransition("capture-commit", { kind: "A", value: owner.ticket });
  const replaced = new Set(S.caustic.rows.filter((row) => row.sourceFileId === sourceFileId).map((row) => row.id));
  const stale = Object.keys(S.caustic.observations).filter((id) => replaced.has(id));
  const observations = Object.fromEntries(Object.entries(S.caustic.observations).filter(([id]) => !replaced.has(id)));
  causticFiles.set(sourceFileId, file);
  S.caustic = {
    ...S.caustic,
    files: [...S.caustic.files.filter((item) => item.sourceFileId !== sourceFileId), entry],
    rows: [...S.caustic.rows.filter((row) => row.sourceFileId !== sourceFileId), ...rows],
    ...(stale.length > 0 ? { observations, discardedObservationCount: stale.length } : {}),
    flowFocusPin: null,
  };
  return true;
}

async function ingestCausticFiles(files: File[]): Promise<void> {
  if (files.length === 0) return;
  // Stage 5a: reading frame tables is job A; while any job holds busy it is refused by name.
  // Files are taken by the z in their names when every name carries one,
  // otherwise in natural name order (img2 before img10); the table rows follow.
  const queue = campaignFileOrder(files.map((file) => file.name)).map((index) => files[index]);
  const owner = startCausticJob("A");
  if (owner === null) return;
  S.caustic = { ...S.caustic, errs: [] };
  startCausticProgress("preflight", queue.length, queue[0]?.name ?? "", owner);
  try {
    // The start render runs under the job's own error path: a render failure
    // ends A with its error and gives busy and the bar back.
    rerender();
    let done = 0;
    for (const file of queue) {
      updateCausticProgress(done, file.name, owner);
      // A replaced job neither writes nor reads the next file.
      if (!(await preflightCausticFile(file, owner))) return;
      done += 1;
    }
  } catch (error) {
    showCausticError(error instanceof Error ? error.message : String(error), owner);
    return;
  }
  endCausticJob(owner);
  rerender();
}
// [I5a] R10.1 end

// [I5a] R10.2 begin
async function pickCausticFiles(): Promise<void> {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = ".tif,.tiff,.png";
  input.multiple = true;
  input.addEventListener("change", () => {
    void ingestCausticFiles([...(input.files ?? [])]);
  });
  input.click();
}
// [I5a] R10.2 end

// [I5a] R11 begin
async function observeCausticCampaign(): Promise<void> {
  const rows = S.caustic.rows.filter((row) => row.included);
  if (rows.length === 0) return;
  // Stage 5a: the observation is job O; while any job holds busy it is refused by name.
  const owner = startCausticJob("O");
  if (owner === null) return;
  S.caustic = { ...S.caustic, errs: [] };
  startCausticProgress("observe", rows.length, `${rows[0].fileName} · ${pageWord()} ${rows[0].pageIndex + 1}`, owner);
  // Every input of a frame is taken before the first await. Wavelength and z_ref
  // enter no observation, so changing them leaves this run valid ("fit-input");
  // an input that does enter one takes the O ticket away, and a run without its
  // ticket writes nothing and posts no further frame.
  const frames = rows.map((row) => ({ row, file: causticFiles.get(row.sourceFileId), zMm: Number(row.zMm) }));
  const calibration = causticCalibration();
  const mapping = causticMapping();
  const radiometry = causticRadiometryStatement();
  // Camera frames carry a pedestal; the robust corner-plane estimate is the
  // same default the image analyzer uses. "none" left every real frame
  // blocked (ROI clamped to the sensor, coverage below 3 sigma).
  const background = causticObserveBackground(S.caustic.backgroundMethod);
  try {
    // The start render runs under the job's own error path: a render failure
    // ends O with its error and gives busy and the bar back.
    rerender();
    const observations: CausticTabState["observations"] = {};
    let done = 0;
    for (const { row, file, zMm } of frames) {
      updateCausticProgress(done, `${row.fileName} · ${pageWord()} ${row.pageIndex + 1}`, owner);
      if (!file) throw new Error(`source file ${row.sourceFileId} is no longer available`);
      if (!Number.isFinite(zMm)) throw new Error(`row ${row.fileName} page ${row.pageIndex} needs a finite z`);
      const needsBytes = causticPostedSourceId !== row.sourceFileId;
      const fileBytes = needsBytes ? await file.arrayBuffer() : undefined;
      if (!causticOwnerCurrent(owner)) return;
      const result = await runCausticJob({
        op: "observe",
        sourceFileId: row.sourceFileId,
        fileBytes,
        pageIndex: row.pageIndex,
        frameId: row.id,
        zMm,
        calibration,
        mapping,
        radiometry,
        background,
        roi: "auto",
        // F-33: this view never rendered a campaign thumbnail, so asking for
        // one only bought a Float32 copy per frame. The worker's "thumbnail"
        // branch stays as the contract for a view that does render one.
        render: "none",
      });
      if (!causticOwnerCurrent(owner)) return;
      if (needsBytes) causticPostedSourceId = row.sourceFileId;
      if (result.op !== "observe") throw new Error("unexpected caustic observe result");
      if (!result.ok) throw new Error(result.errors.join("; "));
      observations[row.id] = result.result;
      done += 1;
    }
    // The commit: the fit level built on the previous frames (groups, fit,
    // ensemble, envelope, recovery) goes through the shared transition - P reset
    // and sync instead of a silent clear -, this run keeps its own ticket. The
    // row is the fit-input effect under its own name, so a replaced job's notice
    // names the observation, not a wavelength, z_ref or group change.
    applyCausticTransition("observation-commit", { kind: "O", value: owner.ticket });
    S.caustic = { ...S.caustic, observations: { ...S.caustic.observations, ...observations }, discardedObservationCount: 0 };
  } catch (error) {
    const message = error instanceof CausticAbortError ? "AbortError" : error instanceof Error ? error.message : String(error);
    showCausticError(message, owner);
    return;
  }
  endCausticJob(owner);
  rerender();
}
// [I5a] R11 end

// [I5a] R12 begin
async function fitCausticCampaignFromUi(): Promise<void> {
  const drafts = groupRowsForAggregation(S.caustic.rows);
  if (drafts.length === 0) {
    showCausticError("every included row needs a finite z and a group id");
    return;
  }
  // F-14: the UI no longer aggregates a first time on its own. fitCausticCampaign
  // (packages/caustic/src/fit.ts) aggregates every group itself with
  // `{ seed: (seed ^ index) >>> 0, source }`; the old pre-round used a different
  // seed, so the plane list showed group moments that the fit never used.
  // S.caustic.groups now comes exclusively from `fitted.result.groups`, which
  // means the plane list stays on the per-frame observations until the fit
  // returns — one round trip fewer and one set of numbers instead of two.
  //
  // Stage 5a (R12): the fit is job F. While any job holds busy it is refused
  // by name; an accepted start drops the recovery and the fit's confirmation
  // (fit-start row) and keeps the observations. 1C-G/4: a fit has no countable
  // unit of work — one worker round trip that either returns or does not — so
  // the bar is indeterminate and only names the phase. Inventing a percentage
  // here would be a lie.
  const owner = startCausticJob("F", { phase: "fit", done: 0, total: 0, label: "", startedAt: Date.now() });
  if (owner === null) return;
  S.caustic = { ...S.caustic, errs: [] };
  // F-31: "" is "not set", not zero. Number("") would be 0 and made the
  // fallback to the last measured plane unreachable; the field is also no
  // longer written back as "0".
  const resolvedZRef = resolveCausticZRefMm(S.caustic.zRefMm, drafts.at(-1)?.zMm ?? 0);
  // Every input of the job is taken before the first await; a fit that lost
  // its F ticket while it waited writes nothing - no fit, no error, no busy.
  const job: CausticWorkerJob = {
    op: "fit",
    input: {
      schemaVersion: "1",
      wavelengthUm: Number(S.caustic.wavelengthUm) || 1.064,
      zRefMm: resolvedZRef,
      groups: drafts
        .map((draft) => ({
          groupId: draft.groupId,
          zMm: draft.zMm,
          frames: draft.rowIds.map((id) => S.caustic.observations[id]).filter((item) => item !== undefined),
          weighting: "equal" as const,
        }))
        .filter((group) => group.frames.length > 0),
      source: "intrinsic",
      fitWeighting: "ols",
      calibration: {
        pitchX: { kind: "fixed" },
        pitchY: { kind: "fixed" },
        wavelength: { kind: "fixed" },
        zOrigin: { kind: "fixed" },
        zScale: { kind: "fixed" },
        prng: { name: "mulberry32-v1", seed: 1 },
      },
      // I-43: without this the fit job never builds a MeasuredSourceEnsemble
      // (packages/api/src/index.ts runCausticFitJob only ensembles when
      // ensembleDraws is set), so S.caustic.ensemble stayed null forever and
      // autoHandoffReady/reviewHandoffEligible (both require a non-null
      // ensemble) could never allow a handoff. Pinned default, not a literal
      // (Plan v6 options rule; digest pins are taken at this same default).
      ensembleDraws: ENSEMBLE_DRAWS,
    },
  };
  try {
    // The start render runs under the job's own error path: a render failure
    // ends F with its error and gives busy and the bar back.
    rerender();
    const fitted = await runCausticJob(job);
    if (!causticOwnerCurrent(owner)) return;
    if (fitted.op !== "fit" || !fitted.ok) {
      throw new Error(fitted.op === "fit" && !fitted.ok ? fitted.errors.join("; ") : "fit failed");
    }
    // Fit and ensemble are taken over as one pair, with the groups the fit
    // aggregated. A back-calculation or confirmation given meanwhile belongs
    // to the previous fit and goes with it. Draft and setup mode stay on the
    // card and now belong to this fit's campaign C, so a later import knows
    // whether it brings the same campaign; a fit that adopts nothing (failed,
    // aborted, replaced) leaves the owner, and a later fit invalidation keeps it.
    S.caustic = {
      ...clearCampaignRecovery(S.caustic),
      reviewHandoffConfirmed: false,
      fit: fitted.result,
      // the order actually sent, taken before the await: it goes and comes with this fit
      fitOrder: job.input,
      ensemble: fitted.result.ensemble ?? null,
      groups: fitted.result.groups,
      trainDraftCampaign: campaignIdentityC(fitted.result),
    };
  } catch (error) {
    showCausticError(error instanceof CausticAbortError ? "AbortError" : error instanceof Error ? error.message : String(error), owner);
    return;
  }
  endCausticJob(owner);
  // The fit itself succeeded and its busy is already given back; a render
  // exception from here on (e.g. a fit-view plot that cannot cope with the
  // result) must still not leave the UI stuck on "Working (fit)" (Plan v6
  // §9.2, v6.9 I-42) - same fallback as the caught errors above.
  try {
    skipScrollRestoreOnce = true;
    pendingScrollSelector = '[data-flow-anchor="fit-view"]';
    rerender();
  } catch (error) {
    showCausticError(error instanceof Error ? error.message : String(error), owner);
  }
}
// [I5a] R12 end

// [I5a] R08.1 begin
/**
 * The direct adoption: the fit and ensemble on screen become the project's
 * measured source, as one pair.
 *
 * Stage 5a (R08): it goes through the project-change contract as an own
 * checked adoption (R05) - it overtakes a waiting import like every project
 * commit, synchronises P and invalidates nothing of its own. The handoff marks
 * then name exactly this pair; a back-calculated source the card adopted
 * before is no longer what the project holds, so the card's adoption mark
 * goes. The fit's review confirmation stays with the unchanged fit. Returns the
 * transition's effects, or null when nothing was adopted.
 *
 * `render: false` is for a caller that changes the state once more and renders
 * itself (the card's measured adoption): the project write has just planned
 * the propagation, and a second full render in between only delays everything
 * that follows it.
 */
function applyCausticHandoff(options: { render?: boolean } = {}): CampaignTransitionEffects | null {
  const fit = S.caustic.fit;
  const ensemble = S.caustic.ensemble;
  if (!fit || !ensemble) return null;
  const powerW = Number(S.caustic.powerW);
  let effects: CampaignTransitionEffects;
  try {
    const beam = createMeasuredMomentBeam(fit, {
      ensemble,
      powerW: Number.isFinite(powerW) ? powerW : undefined,
    });
    effects = setProject((project) => {
      project.beam = beam;
      project.measuredSource = { schemaVersion: "1", ensemble, campaign: fit };
    }, "own-adoption");
    S.caustic = {
      ...withoutCausticHandoffMarks(S.caustic),
      provenanceDetached: false,
      adoptedFit: fit,
      adoptedEnsemble: ensemble,
      handoffNote: true,
    };
  } catch (error) {
    showCausticError(error instanceof Error ? error.message : String(error));
    return null;
  }
  if (options.render !== false) rerender();
  return effects;
}
// [I5a] R08.1 end

// ── measured-envelope propagation (Plan v6 §8.3/§10, F-01; Stage 3 / I3b) ──
//
// Handoff → propagation was specified but never wired: S.caustic.envelope was
// only ever set to null, so the aperture-plane table showed "—" for every
// clipping risk and the `Propagation:` line never appeared. The job runs on the
// same serial caustic worker as observe/fit, so it can never interleave with a
// running fit; the token below drops a result whose beamline has since changed
// and the busy owner keeps a late propagation from clearing a busy flag that
// now belongs to somebody else. No physics runs here — the whole job is
// `packages/api`'s `measured-envelope-propagation`, and WHICH ensemble belongs
// to the active source is `selectActiveSourceEnsemble()`'s answer, not ours.

// [I5a] mod-propagation begin
/** Beamline edits arrive keystroke by keystroke; one run per burst is enough. */
const CAUSTIC_PROPAGATION_DEBOUNCE_MS = 250;

let causticPropagationToken = 0;
let causticPropagationTimer: ReturnType<typeof setTimeout> | null = null;
let lastCausticPropagationKey: string | null = null;
/**
 * The P token of the propagation run that holds `busy` (as busyOwner
 * `{ kind: "P" }`), or null when the spinner belongs to another job (or to
 * nobody). Only its owner may clear it again.
 */
let causticPropagationBusyOwner: number | null = null;
/**
 * Stage 5a: the debounce timer's plan and the run whose answer is still out
 * each carry the P they belong to and the input identity they ask about; the
 * envelope on screen is assigned to the identity it was computed for. An
 * envelope that is not this very object counts as unassigned.
 */
let causticPropagationPlan: { token: number; identity: string } | null = null;
let causticPropagationInFlight: { token: number; identity: string } | null = null;
let causticEnvelopeAssignment: { envelope: MeasuredEnvelopeResult; identity: string } | null = null;
// [I5a] mod-propagation end

// [I5a] dep-active-source begin
/**
 * The active source of the project, or null when it has none worth
 * propagating.
 *
 * R-01: this used to read `measuredSource` unconditionally, so a
 * back-calculated beam was handed the MEASUREMENT ensemble — the envelope of a
 * different source, at a different plane, with no complaint. The plane-aware
 * selector in packages/api owns that decision now; it re-derives the digests
 * from the stored column bytes, so edited columns never pass as their own
 * provenance, and it refuses a recovered claim instead of substituting the
 * measurement.
 *
 * The detached-beam guard stays here because it is a workbench rule, not a
 * physics one: once the operator has typed over the beam by hand, the
 * provenance is gone and the stored ensemble no longer describes what is on
 * screen, so nothing is propagated at all.
 */
function activeSourceSelection(): ActiveSourceSelection | null {
  const beam = S.project.beam;
  if (beam.kind !== "moment" || beam.provenance === undefined) return null;
  return selectActiveSourceEnsemble(S.project);
}
// [I5a] dep-active-source end

// [I3b] propagation-identity begin
/**
 * The full identity of a propagation input (R-01).
 *
 * The moment digest names the six moment columns and nothing else. It is NOT
 * the identity of a source: the drawn calibration columns are hashed
 * separately, and a back-calculation is only told apart by the recovery digest
 * of the model and sampling it came out of. Keyed on the moment digest alone,
 * a cache entry of one source answers for another — the same numbers on
 * screen, a different beam behind them, and nobody notices. The plane travels
 * as well, because measured and recovered are two different frames and a key
 * that cannot tell them apart is not an identity.
 */
export function causticPropagationIdentity(
  selection: ActiveSourceSelection | null,
  beam: BeamInput,
  components: readonly BeamlineComponent[],
): string | null {
  if (selection === null || components.length === 0) return null;
  return canonicalJson({
    beam,
    components,
    plane: selection.plane,
    digest: selection.momentDigest,
    calibrationDigest: selection.calibrationDigest,
    recoveryDigest: selection.recoveryDigest,
  });
}
// [I3b] propagation-identity end

// [I5a] R03 begin
// [I3b] propagation-return begin
/** What a propagation run knows about itself when it hands its answer back. */
export type CausticPropagationRun = {
  token: number;
  identity: string;
  ownsBusy: boolean;
};

/** What the interface is showing at the moment that answer arrives. */
export type CausticPropagationCurrent = {
  token: number;
  identity: string | null;
  busyOwnerToken: number | null;
};

/** The answer, carrying back the identity it was computed for. */
export type CausticPropagationReturn =
  | { identity: string; envelope: MeasuredEnvelopeResult }
  | { identity: string; error: string };

/** The part of the caustic state a propagation answer may touch. */
export type CausticPropagationState = {
  envelope: MeasuredEnvelopeResult | null;
  busy: boolean;
  phase: "preflight" | "observe" | "aggregate" | "fit" | "propagate" | "bundle" | null;
  progress: unknown;
  errs: string[];
};

/**
 * Fold a propagation answer into the visible state — or refuse it.
 *
 * Three things have to line up before an answer is allowed on screen, and each
 * of them fails differently:
 *
 *  - `token`: the run must still be the current one. A train, fit, calibration,
 *    sampling or source change starts a new run, and the old one's answer is
 *    about a beam that is no longer there.
 *  - `returned.identity === run.identity`: the answer must be the answer to the
 *    question that was asked. This is the string the worker carried back, so a
 *    response that reached the wrong pending run is caught at the boundary
 *    rather than trusted because it arrived.
 *  - `returned.identity === current.identity`: and that question must still be
 *    the one on screen.
 *
 * A refused answer returns the state object UNCHANGED — same reference — so
 * the caller neither repaints nor clears anything. In particular a superseded
 * run never releases `busy`: the spinner belongs to whoever claimed it, which
 * is what `busyOwnerToken` records.
 */
export function applyCausticPropagationReturn<S extends CausticPropagationState>(
  state: S,
  run: CausticPropagationRun,
  current: CausticPropagationCurrent,
  returned: CausticPropagationReturn,
): S {
  if (run.token !== current.token) return state;
  if (returned.identity !== run.identity) return state;
  if (returned.identity !== current.identity) return state;
  const releasesBusy = run.ownsBusy && current.busyOwnerToken === run.token;
  if ("error" in returned) {
    // A failed propagation must never leave the tab hanging on "Working
    // (propagate)" and must never keep a stale envelope on screen.
    return releasesBusy
      ? { ...state, envelope: null, busy: false, phase: null, progress: null, errs: [returned.error] }
      : { ...state, envelope: null, errs: [...state.errs, returned.error] };
  }
  return releasesBusy
    ? { ...state, envelope: returned.envelope, busy: false, phase: null, progress: null }
    : { ...state, envelope: returned.envelope };
}
// [I3b] propagation-return end

function causticPropagationKey(): string | null {
  return causticPropagationIdentity(activeSourceSelection(), S.project.beam, S.project.beamline);
}

/** Give up the spinner if — and only if — a propagation run is holding it; a foreign bar stays. */
function releaseCausticPropagationBusy(): void {
  if (causticPropagationBusyOwner === null) return;
  const owner: CampaignOwner = { kind: "P", ticket: causticPropagationBusyOwner };
  causticPropagationBusyOwner = null;
  S.caustic = releaseBusy(S.caustic, owner);
}

/**
 * Stage 5a: fold a run's answer into S, or refuse it and write nothing - no
 * envelope, no error, no busy, no bar. P and the input identity alone decide,
 * no A/O/F/I/Q/T ticket: the run must still be the current P, and the identity
 * it was sent with, the one it carries back, the planned key and the project's
 * current input identity must all agree (the planned key alone would let a
 * project writer that skipped the sync put E(K1) under K2). Busy, phase and the
 * bar go back through releaseBusy for this run only, so a foreign bar stays.
 */
function acceptCausticPropagationReturn(run: CausticPropagationRun, returned: CausticPropagationReturn): boolean {
  const planned = lastCausticPropagationKey;
  const currentIdentity =
    run.token === causticPropagationToken && planned !== null && planned === causticPropagationKey() ? planned : null;
  const before = S.caustic;
  const current: CausticPropagationCurrent = {
    token: causticPropagationToken,
    identity: currentIdentity,
    busyOwnerToken: causticPropagationBusyOwner,
  };
  const next = applyCausticPropagationReturn(before, run, current, returned);
  if (next === before) return false;
  const releases = run.ownsBusy && causticPropagationBusyOwner === run.token;
  if (releases) causticPropagationBusyOwner = null;
  const released = releases ? releaseBusy(before, { kind: "P", ticket: run.token }) : before;
  S.caustic = { ...released, envelope: next.envelope, errs: next.errs };
  causticEnvelopeAssignment = next.envelope === null ? null : { envelope: next.envelope, identity: run.identity };
  if ("error" in returned) lastCausticPropagationKey = null;
  return true;
}
// [I5a] R03 end

// [I5a] R04 begin
/**
 * L1: a newer run takes a free spinner or an older run's, never anybody else's
 * (claimBusy decides). The bar goes along only when it is free or an older
 * run's; somebody else's bar - an export's - stays where it is.
 */
function claimCausticPropagationBusy(owner: CampaignOwner): boolean {
  const before = S.caustic;
  const bar: CausticProgress = { phase: "propagate", done: 0, total: 0, label: "", startedAt: Date.now() };
  const claimed = claimBusy(before, owner, "propagate", bar);
  if (!claimed.ok) return false;
  const barFree = before.progressOwner === null ? before.progress === null : before.progressOwner.kind === "P";
  const state = barFree ? claimed.state : { ...claimed.state, progress: before.progress, progressOwner: before.progressOwner };
  S.caustic = { ...state, errs: [] };
  causticPropagationBusyOwner = owner.ticket;
  lastProgressRerenderAt = 0;
  return true;
}

async function runCausticPropagation(plan: { token: number; identity: string }): Promise<void> {
  // The timer carries the P and the input identity of its planning: a reset or
  // a newer plan since then leaves it nothing to start.
  if (plan.token !== causticPropagationToken || plan.identity !== lastCausticPropagationKey) return;
  const beam = S.project.beam;
  const selection = activeSourceSelection();
  const components = S.project.beamline;
  const identity = causticPropagationIdentity(selection, beam, components);
  if (beam.kind !== "moment" || selection === null || identity !== plan.identity) {
    // The project moved on without a sync (a writer not converted yet): the
    // plan follows what is on screen instead of asking the old question.
    syncCausticPropagation();
    rerender();
    return;
  }
  causticPropagationToken += 1;
  const token = causticPropagationToken;
  causticPropagationInFlight = { token, identity };
  // 1C-G/4: the beamline header shows this run's bar while it runs - if the
  // spinner was free or an older run's.
  const ownsBusy = claimCausticPropagationBusy({ kind: "P", ticket: token });
  const run: CausticPropagationRun = { token, identity, ownsBusy };
  let returned: CausticPropagationReturn;
  try {
    // The start render runs under this run's own answer path: a render failure
    // is its error, shown and released only through the P/identity check below.
    if (ownsBusy) rerender();
    // R-01: recovered tuples already stand AT the source (reference plane 0,
    // output z scale 1 and z offset 0 mm), so nothing here shifts them back
    // into campaign coordinates. `selection.zRefMm` belongs to the identity of
    // the source, not to the job; the ensemble travels as it is.
    const result = await runCausticJob({
      op: "propagate",
      identity,
      input: { beam, components: [...components], ensemble: selection.ensemble },
    });
    if (result.op !== "propagate") throw new Error("unexpected caustic propagate result");
    if (!result.ok) throw new Error(result.errors.join("; "));
    returned = { identity: result.identity, envelope: result.result };
  } catch (error) {
    const message = error instanceof CausticAbortError ? "AbortError" : error instanceof Error ? error.message : String(error);
    // A thrown job never reached the worker's echo, so it answers for the
    // identity it was started with; the guard below still has to agree that
    // this is the run the interface is waiting for.
    returned = { identity, error: message };
  }
  if (causticPropagationInFlight?.token === token) causticPropagationInFlight = null;
  if (acceptCausticPropagationReturn(run, returned)) {
    rerender();
    return;
  }
  // Refused, and nothing was written. A run that is still the current P was
  // refused because the project moved on without a sync; plan for it now.
  if (token === causticPropagationToken && lastCausticPropagationKey !== causticPropagationKey()) {
    syncCausticPropagation();
    rerender();
  }
}

function scheduleCausticPropagation(identity: string): void {
  if (causticPropagationTimer !== null) clearTimeout(causticPropagationTimer);
  const plan = { token: causticPropagationToken, identity };
  causticPropagationPlan = plan;
  causticPropagationTimer = setTimeout(() => {
    causticPropagationTimer = null;
    if (causticPropagationPlan === plan) causticPropagationPlan = null;
    void runCausticPropagation(plan);
  }, CAUSTIC_PROPAGATION_DEBOUNCE_MS);
}

/** Whether the envelope on screen is the very one computed for these inputs. */
function causticEnvelopeAssignedTo(identity: string): boolean {
  const assigned = causticEnvelopeAssignment;
  return assigned !== null && assigned.identity === identity && S.caustic.envelope === assigned.envelope;
}

/** Whether a plan (timer) or a run under the current P already asks about exactly these inputs. */
function causticPropagationPendingFor(identity: string): boolean {
  const valid = (entry: { token: number; identity: string } | null): boolean =>
    entry !== null && entry.token === causticPropagationToken && entry.identity === identity;
  return (causticPropagationTimer !== null && valid(causticPropagationPlan)) || valid(causticPropagationInFlight);
}

/**
 * Called after every project mutation: starts a propagation when an active
 * moment source is present and its identity changed, and drops the envelope
 * when the source is gone (detach, preset change, plain Gaussian beam).
 *
 * Stage 5a (HIGH-1): an envelope computed for other inputs leaves at once,
 * before any timer runs, so E(K1) never stands under K2. The equality shortcut
 * accepts only an envelope assigned to these inputs or a valid plan or run for
 * them; after a reset (lastCausticPropagationKey null) a fresh plan is made even
 * for unchanged inputs.
 */
function syncCausticPropagation(): void {
  const key = causticPropagationKey();
  if (key === null) {
    lastCausticPropagationKey = null;
    causticPropagationToken += 1;
    if (causticPropagationTimer !== null) {
      clearTimeout(causticPropagationTimer);
      causticPropagationTimer = null;
    }
    causticPropagationPlan = null;
    if (S.caustic.envelope !== null) S.caustic = { ...S.caustic, envelope: null };
    // The run that owned the spinner has just been invalidated and its answer
    // will be refused, so nobody is left to switch it off.
    releaseCausticPropagationBusy();
    return;
  }
  if (S.caustic.envelope !== null && !causticEnvelopeAssignedTo(key)) S.caustic = { ...S.caustic, envelope: null };
  if (key === lastCausticPropagationKey && (causticEnvelopeAssignedTo(key) || causticPropagationPendingFor(key))) return;
  lastCausticPropagationKey = key;
  scheduleCausticPropagation(key);
}
// [I5a] R04 end

// [I5a] R09.2 begin
function applySelectedOverride(): void {
  const reason = S.caustic.overrideReason.trim();
  const selectedId = S.caustic.selectedRowId;
  if (!selectedId || reason === "") return;
  const observation = S.caustic.observations[selectedId];
  if (!observation) return;
  const next = applyOverride(observation, {
    from: "blocked",
    to: "review",
    reason,
    // F-13: `at` is the moment of the override, not the actor. No fingerprint
    // depends on it — packages/core/src/canonical-json.ts drops the whole
    // `override` key at every nesting level, and applyOverride leaves
    // `observation.fingerprint` untouched — so the timestamp changes no digest.
    at: new Date().toISOString(),
    fingerprint: observation.fingerprint,
  });
  // Stage 5a: the override is the "inclusion" row of the replacement table. The
  // fit, its release and the recovery were computed without it and go; a
  // running observation would write its own copy of this frame over it and is
  // replaced with its notice. Every other observation stays valid and stays.
  applyCausticTransition("inclusion");
  S.caustic = {
    ...S.caustic,
    observations: { ...S.caustic.observations, [selectedId]: next },
    overrideOpen: false,
    overrideReason: "",
  };
  rerender();
}
// [I5a] R09.2 end

// [I5a] dep-campaign-context begin
function causticCampaignContext(): CausticCampaignContext {
  return {
    schemaVersion: "1",
    files: S.caustic.files.map((file) => ({
      sourceFileId: file.sourceFileId,
      fileName: file.fileName,
      pageCount: file.pageCount,
      omeKind: file.omeKind,
      warnings: [...file.warnings],
    })),
    rows: S.caustic.rows.map((row) => ({ ...row })),
    calibration: {
      wavelengthUm: S.caustic.wavelengthUm,
      pitchXum: S.caustic.pitchX,
      pitchYum: S.caustic.pitchY,
      zRefMm: S.caustic.zRefMm,
      powerW: S.caustic.powerW,
    },
    mapping: { confirmed: S.caustic.mappingConfirmed },
    radiometry: {
      cameraLutKnown: S.caustic.cameraLutKnown,
      detectorLinearityConfirmed: S.caustic.detectorLinearityConfirmed,
      flatFieldStatus: S.caustic.flatFieldStatus,
    },
    backgroundMethod: S.caustic.backgroundMethod,
  };
}
// [I5a] dep-campaign-context end

// [I5a] R13 begin
/**
 * Stage 5a (R13, L2): the export owns its bar - no busy, no generation X.
 *
 * It claims the free bar as owner `export` under a ticket of its own. A bar
 * somebody else holds, or an export whose save is still out, refuses the start
 * by name and touches nothing: without its own bar an export could not tell
 * later whether its note still belongs on screen. The snapshot is the archive
 * built before the first wait. Every real transition takes the bar from the
 * export at once (state.ts), because what is on screen is then no longer its
 * snapshot; so does a job that claims the bar. The save of the captured bytes
 * may still complete, but its note, its error and its release reach the state
 * only while the bar is still its own. A campaign power change is no
 * transition and leaves the bar alone.
 */
let causticExportTicket = 0;
/** The ticket of the export whose save is still out, or null; its bar may already be gone. */
let causticExportRunning: number | null = null;

async function exportCausticBundle(): Promise<void> {
  const T = strings(S.lang);
  const owner: CampaignOwner = { kind: "export", ticket: causticExportTicket + 1 };
  if (causticExportRunning === null) startCausticProgress("bundle", 0, T.causticProgressBundleExport, owner);
  if (!causticOwnerCurrent(owner)) {
    const running = causticExportRunning !== null ? "export" : (S.caustic.progressOwner?.kind ?? "unknown");
    S.caustic = { ...S.caustic, bundleNote: T.causticJobRefused("export", running) };
    rerender();
    return;
  }
  causticExportTicket = owner.ticket;
  causticExportRunning = owner.ticket;
  try {
    rerender();
    const files: BundleFileInput[] = [];
    const encoder = new TextEncoder();
    const taken = new Set<string>();
    for (const [id, observation] of Object.entries(S.caustic.observations)) {
      files.push({ path: uniqueBundlePath(taken, "observations/", id), data: encoder.encode(JSON.stringify(observation)), role: "observation" });
    }
    for (const group of S.caustic.groups) {
      files.push({ path: uniqueBundlePath(taken, "groups/", group.groupId), data: encoder.encode(JSON.stringify(group)), role: "group" });
    }
    if (S.caustic.fit) files.push({ path: "fit.json", data: encoder.encode(JSON.stringify(S.caustic.fitOrder !== null ? { ...S.caustic.fit, [BUNDLE_FIT_ORDER_KEY]: S.caustic.fitOrder } : S.caustic.fit)), role: "fit" });
    if (S.caustic.ensemble) files.push({ path: "ensemble.json", data: encoder.encode(JSON.stringify(S.caustic.ensemble)), role: "ensemble" });
    // Role "project": the manifest roles are a fixed contract of
    // packages/caustic and campaign.json is campaign metadata, not pixels.
    files.push({ path: "campaign.json", data: encoder.encode(canonicalJson(causticCampaignContext())), role: "project" });
    files.push({ path: "project.json", data: encoder.encode(serializeProject(S.project)), role: "project" });
    // [I4b] project.json stays the truth for `sourceRecovery`; train.json is the
    // same train a second time, as a standalone checkable copy with its own role
    // so a reader can compare the two bodies instead of trusting one of them. The
    // prescription text travels INSIDE that JSON, never as a raw member file.
    const recoverySection = S.project.sourceRecovery;
    if (recoverySection !== undefined && recoverySection !== null && typeof recoverySection === "object") {
      const archivedTrain = validateMeasurementTrain((recoverySection as { train?: unknown }).train);
      if (archivedTrain.ok) files.push(createTrainBundleEntry(archivedTrain.value));
    }
    const bundle = writeCausticBundle(files);
    const picker = (window as unknown as { showSaveFilePicker?: (options: { suggestedName: string }) => Promise<{ createWritable: () => Promise<{ write: (data: BufferSource) => Promise<void>; close: () => Promise<void> }> }> }).showSaveFilePicker;
    const mode = await saveCausticBundle(bundle, "campaign.mfbundle", {
      saveHook: picker
        ? async (bytes, suggestedName) => {
            const handle = await picker({ suggestedName });
            const writable = await handle.createWritable();
            await writable.write(bundleBytesAsArrayBuffer(bytes));
            await writable.close();
          }
        : bundle.bytes.length > BUNDLE_BLOB_FALLBACK_BYTES_DEFAULT
          ? undefined
          : async (bytes, suggestedName) => {
              const blob = new Blob([bundleBytesAsArrayBuffer(bytes)], { type: "application/zip" });
              const url = URL.createObjectURL(blob);
              const anchor = document.createElement("a");
              anchor.href = url;
              anchor.download = suggestedName;
              anchor.click();
              setTimeout(() => URL.revokeObjectURL(url), 2000);
            },
    });
    // The captured bytes are saved; the note goes only onto a bar that is still the export's own.
    if (!causticOwnerCurrent(owner)) return;
    S.caustic = { ...releaseBusy(S.caustic, owner), bundleNote: T.causticBundleSaved(mode === "stream") };
  } catch (error) {
    const message =
      error instanceof BundleError && error.code === "bundle-save-hook-required"
        ? T.causticStreamingSaveHint
        : error instanceof Error
          ? error.message
          : String(error);
    // An export that lost its bar writes no error into a newer state.
    showCausticError(message, owner);
    return;
  } finally {
    if (causticExportRunning === owner.ticket) causticExportRunning = null;
  }
  rerender();
}
// [I5a] R13 end

/**
 * The two outcomes of a bundle import, kept apart (Plan R-13).
 *
 * "the project part was refused" and "the campaign data are still readable"
 * are two different statements about one archive. The import used to make one
 * out of them: the note said the bundle was imported while the raw parser
 * errors sat in the same box as campaign problems, so a reader could not tell
 * which half had failed — and refusing the project part is exactly what an
 * older build does with a version-2 file whose campaign objects it still
 * reads. The campaign note therefore never speaks for the project part, and
 * every project error is labelled as one.
 *
 * The label is the existing `projectJson` string (EN/DE); a sentence of its
 * own for either half would need two new i18n keys, which this lane does not
 * own.
 */
// [I2b] bundle-import-outcome begin
export function bundleImportOutcome(
  T: { projectJson: string; causticBundleImported: string },
  projectErrors: string[],
): { errs: string[]; campaignNote: string } {
  return {
    errs: projectErrors.map((error) => `${T.projectJson}: ${error}`),
    campaignNote: T.causticBundleImported,
  };
}
// [I2b] bundle-import-outcome end

// [I5a] R14 begin
/**
 * Stage 5a: the two reads of a bundle import, each followed by the import's
 * ticket check. `null` means a younger import or an overtaking project,
 * measurement or setup commit has taken this import's place: it adopts
 * nothing, and a read of it that failed is nobody's error on screen any more.
 */
async function readCausticBundleForImport(
  file: File,
  ticket: CampaignTicket,
): Promise<Awaited<ReturnType<typeof readCausticBundle>> | null> {
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (!isCurrent(S.caustic, ticket)) return null;
    const opened = await readCausticBundle(bytes);
    return isCurrent(S.caustic, ticket) ? opened : null;
  } catch (error) {
    if (!isCurrent(S.caustic, ticket)) return null;
    throw error;
  }
}

async function importCausticBundleFile(file: File): Promise<void> {
  // F-04a: the whole import, INCLUDING the render, runs under one try. Any
  // failure restores the campaign state that was on screen before the import.
  // Stage 5a: that snapshot is taken before the start and before the first
  // await; the import then runs as job I, which may replace a running job or an
  // older import (replacement table), and keeps its ticket for the adoption and
  // the rollback below.
  const snapshot = S.caustic;
  const projectSnapshot = S.project;
  const importer = startCausticJob("I", {
    phase: "bundle",
    done: 0,
    total: 0,
    label: strings(S.lang).causticProgressBundleImport,
    startedAt: Date.now(),
  });
  if (importer === null) return;
  const importTicket: CampaignTicket = { kind: "I", value: importer.ticket };
  try {
    // The start render belongs to the transaction: a render failure rolls the
    // current import back (R16) instead of leaving busy and the bar with I.
    rerender();
    const opened = await readCausticBundleForImport(file, importTicket);
    if (opened === null) return;
    const decoder = new TextDecoder();
    const observations: typeof S.caustic.observations = {};
    const groups: CausticPlaneGroup[] = [];
    // F-06: a bundle's fit and ensemble replace the previous pair or stay
    // empty. Keeping the old ensemble would pair a freshly imported fit with
    // the uncertainty of a completely different campaign.
    let fit: CausticCampaignFit | null = null;
    let fitOrder: PreservedFitOrder | null = null;
    let ensemble: MeasuredSourceEnsemble | null = null;
    let context: CausticCampaignContext | null = null;
    let projectErrors: string[] = [];
    let projectJson: string | null = null;
    // [I4b] The declared role of every member, so path AND role decide what an
    // entry is before a single byte of it is parsed.
    const roleOf = new Map(opened.manifest.files.map((entry) => [entry.path, entry.role as string]));
    for (const [path, data] of opened.files) {
      const kind = bundlePayloadKind(path, roleOf.get(path));
      // A declared attachment this version does not know is left alone: the
      // reader has checked its integrity and its size, and JSON.parse on a
      // thumbnail would fail the whole archive on its first byte.
      if (kind === "unknown") continue;
      let json: unknown;
      try {
        json = JSON.parse(decoder.decode(data));
      } catch (error) {
        throw new BundleShapeError(path, error instanceof Error ? error.message : String(error));
      }
      if (kind === "observation") {
        const observation = validateBundleObservation(json, path);
        observations[observation.frameId] = observation;
      } else if (kind === "group") {
        groups.push(validateBundleGroup(json, path));
      } else if (kind === "fit") ({ fit, fitOrder } = splitBundleFit(json, path));
      else if (kind === "ensemble") ensemble = validateBundleEnsemble(json, path);
      else if (kind === "campaign") context = validateBundleCampaignContext(json, path);
      else if (kind === "project") projectJson = decoder.decode(data);
    }
    // [I4b] The project half is the ONE interpretation's answer: `caustic-tab`
    // mode runs project.json through the full API validator and hands the
    // project over only when that whole check passed. Its refusal stays
    // separate from the campaign objects above, which remain readable either
    // way — and the archived beamline is restored HERE, in this explicitly
    // named project restoration and nowhere else.
    //
    // An archive without a fit is not an archive the interpretation can speak
    // for; a project.json inside it is then decided by the project validator
    // alone, so a campaign that never reached a fit still restores its project.
    const interpreted = interpretCausticBundle({
      opened,
      mode: "caustic-tab",
      parseProject: sourceProjectParser,
    });
    let restoredProject: ModeForgeProject | null = null;
    if (interpreted.status === "campaign") {
      restoredProject = interpreted.project ?? null;
      if (restoredProject === null && projectJson !== null) {
        projectErrors = interpreted.warnings.map((item) => item.message);
      }
    } else if (projectJson !== null) {
      const parsed = parseProjectJson(projectJson);
      if (parsed.ok) restoredProject = parsed.value;
      else projectErrors = parsed.errors;
    }
    // Stage 5a: the last await is behind the import and the adoption below runs
    // synchronously, so busy and the bar go back here; the ticket stays current.
    endCausticJob(importer);
    // [I5a] R14 end
    // [I5a] R15 begin
    // Stage 5a (R15): the adoption runs synchronously under this import's own
    // ticket and asks for no second busy. The campaign is rebuilt from a fresh
    // state, never spread over the previous one (campaignFromProjectArchive,
    // R05): without campaign.json no file, row or calibration entry of the
    // previous campaign survives, and handoff marks, confirmations and the
    // back-calculation always go. Fit and ensemble come as one pair; train draft
    // and setup mode stay only with the same known campaign C.
    const T = strings(S.lang);
    const importedFit = fit;
    const adopted = restoredProject;
    const archive =
      importedFit === null ? null : ({ schemaVersion: "1", campaign: importedFit, ensemble } as MeasuredSourceProjectSection);
    // A measurement train goes back onto the card only when the bundle brings it
    // (train.json, checked by the package), the imported project holds it as the
    // record of this very campaign, and the card turns its own draft into exactly
    // this train again (buildMeasurementTrain below). Anything else stays out,
    // and the note says so.
    const bundleTrain = interpreted.status === "campaign" ? (interpreted.train ?? null) : null;
    const record = adopted?.sourceRecovery as { train?: { fingerprint?: unknown } } | null | undefined;
    // The project validator bound the record to the project's own measurement
    // archive; that archive has to be the imported campaign (same known C).
    const recordCampaign = (adopted?.measuredSource as MeasuredSourceProjectSection | null | undefined)?.campaign ?? null;
    const boundTrain =
      bundleTrain !== null &&
      importedFit !== null &&
      record?.train?.fingerprint === bundleTrain.fingerprint &&
      trainDraftDecision(campaignIdentityC(recordCampaign), importedFit) === "keep"
        ? bundleTrain
        : null;
    // The card's own draft of an archived train: String() round-trips every
    // finite number, the entry-position spread goes back to µm. A spread the card
    // cannot state (lognormal) stays empty, so the rebuild below refuses it.
    const draftOfTrain = (train: MeasurementTrain): MeasurementTrainFormDraft => {
      type Spread = MeasurementTrain["uncertainty"]["entryZ"] | undefined;
      const spread = (dist: Spread, scale = 1): { kind: MeasurementTrainFormDraft["entryZUncertaintyKind"]; value: string } =>
        dist === undefined || dist.kind === "lognormal"
          ? { kind: "", value: "" }
          : dist.kind === "normal"
            ? { kind: "normal", value: String(dist.sigma * scale) }
            : dist.kind === "rectangular" || dist.kind === "triangular"
              ? { kind: dist.kind, value: String(dist.halfWidth * scale) }
              : { kind: dist.kind, value: "" };
      const distance = spread(train.uncertainty.sourceToEntry);
      const entry = spread(train.uncertainty.entryZ, 1000);
      const draft: MeasurementTrainFormDraft = {
        ...initialCausticTabState().trainDraft,
        sourceToEntryMm: String(train.sourceToEntryMm),
        sourceToEntryUncertaintyKind: distance.kind,
        sourceToEntryUncertaintyValueMm: distance.value,
        entryZmm: String(train.entryZmm),
        entryZUncertaintyKind: entry.kind,
        entryZUncertaintyValueUm: entry.value,
      };
      const optic = train.optic;
      if (optic.kind === "surface-stack") {
        return {
          ...draft,
          opticKind: "file",
          fileOpticName: optic.name,
          fileOpticSurfaces: [...optic.surfaces],
          fileOpticPrescriptionSha: optic.prescription?.sha256,
          fileOpticZmxText: optic.prescription?.text,
        };
      }
      if (optic.kind !== "thin-lens") return draft;
      const focal = spread(train.uncertainty.focalLength);
      return {
        ...draft,
        focalLengthMm: String(optic.focalLengthMm),
        focalLengthUncertaintyKind: focal.kind,
        focalLengthUncertaintyValue: focal.value,
        focalLengthUncertaintyIsPercent: false,
        apertureRadiusMm: optic.apertureRadiusMm === undefined ? "" : String(optic.apertureRadiusMm),
      };
    };
    // F-32: the campaign rows come back with the archive. The pixels do not, so
    // every restored file entry is marked `loaded: false` and observing stays
    // blocked until the operator picks the sources again.
    const restored = context
      ? {
          files: context.files.map((entry) => ({ ...entry, warnings: [...entry.warnings], loaded: causticFiles.has(entry.sourceFileId) })),
          rows: context.rows.map((row) => ({ ...row })),
          wavelengthUm: context.calibration.wavelengthUm,
          pitchX: context.calibration.pitchXum,
          pitchY: context.calibration.pitchYum,
          zRefMm: context.calibration.zRefMm,
          powerW: context.calibration.powerW,
          mappingConfirmed: context.mapping.confirmed,
          cameraLutKnown: context.radiometry.cameraLutKnown,
          detectorLinearityConfirmed: context.radiometry.detectorLinearityConfirmed,
          flatFieldStatus: context.radiometry.flatFieldStatus,
          backgroundMethod: campaignContextBackgroundMethod(context),
        }
      : {};
    // R-13: the project half and the campaign half report separately.
    const outcome = bundleImportOutcome(T, projectErrors);
    const fresh = campaignFromProjectArchive(S.caustic, archive);
    S.caustic = {
      ...fresh,
      ...restored,
      observations,
      fitOrder: fit === null ? null : fitOrder,
      groups,
      envelope: null,
      // A detached-provenance note belongs to the project; it stays unless the project is replaced.
      provenanceDetached: adopted === null && S.caustic.provenanceDetached,
      errs: outcome.errs,
      ...(boundTrain !== null ? { setupMode: "train" as const, trainDraft: draftOfTrain(boundTrain) } : {}),
    };
    let trainNote = bundleTrain !== null && boundTrain === null ? T.causticBundleTrainNotRestored : null;
    if (boundTrain !== null && importedFit !== null) {
      const rebuilt = buildMeasurementTrain(importedFit);
      if (!rebuilt.ok || rebuilt.train.fingerprint !== boundTrain.fingerprint) {
        S.caustic = { ...S.caustic, setupMode: fresh.setupMode, trainDraft: fresh.trainDraft };
        trainNote = T.causticBundleTrainNotRestored;
      }
    }
    const projectEffects =
      adopted === null
        ? null
        : setProject(
            (project) => {
              // R-03: one enumeration of the project fields for BOTH import paths.
              Object.assign(project, importedProjectState(adopted));
            },
            "beamline",
            importTicket,
          );
    // L6: the envelope went with the previous campaign. The import row of the
    // replacement table runs with this import's own ticket: every other job
    // goes, the viewer closes with its caches, and P is reset and planned
    // afresh for the project now on screen. Without a project part the same
    // effect carries its own name, so a notice never speaks of a project import.
    const commit = applyCausticTransition(adopted === null ? "campaign-commit" : "project-import", importTicket);
    // A card in "train" asks for its own diagnosis for the imported M, unconfirmed.
    if (S.caustic.setupMode === "train") {
      runTrainDiagnosis();
      S.caustic = { ...S.caustic, errs: [...outcome.errs, ...S.caustic.errs] };
    }
    // Result notes keep the notices: the jobs this import's start replaced
    // (its decision recomputed from the snapshot taken right before it), then
    // anything the adoption overtook, then the campaign note.
    const started = startCampaignJob(snapshot, "I");
    const notices = [...(started.ok ? started.effects.notices : []), ...(projectEffects?.notices ?? []), ...commit.notices];
    S.caustic = {
      ...S.caustic,
      bundleNote: [...notices.map(causticNoticeText), outcome.campaignNote, ...(trainNote === null ? [] : [trainNote])].join(" "),
    };
    rerender();
    // The previous campaign's frame files leave the file map only once the new
    // campaign is on screen, so the rollback of a failed render finds it as it was.
    const named = new Set(S.caustic.files.map((entry) => entry.sourceFileId));
    for (const id of [...causticFiles.keys()]) if (!named.has(id)) causticFiles.delete(id);
    // [I5a] R15 end
    // [I5a] R16 begin
  } catch (error) {
    // Stage 5a (R16): only the current import transaction rolls back. A younger
    // import or an overtaking commit owns the screen now, and this import's
    // failure is nobody's error there.
    if (!isCurrent(S.caustic, importTicket)) return;
    // Project, completed campaign and recovery data and the file assignment come
    // back as they were before the start (the frame files leave the map only
    // after a successful render). Tickets keep running forward, so work this
    // import replaced stays replaced; no timer, run mark or runtime owner comes
    // back. Busy, phase, bar, owners and the envelope are empty, the viewer is
    // closed and idle, the error is exactly this import's and the note is gone.
    const restored = restoreCampaignSnapshot(S.caustic, snapshot, [error instanceof Error ? error.message : String(error)]);
    S.caustic = restored.state;
    S.project = projectSnapshot;
    // Only after the restoration: V moves on with its caches, pin, posted id and
    // thumbnail observer, and P drops its plan, moves on and forgets its key,
    // then syncs with the restored project. A plan or run made for this import's
    // project answers nothing any more, even for the same inputs.
    applyCausticTransitionEffects(restored.effects);
    // The restored data rendered a moment ago, so this render cannot fail for
    // the same reason; the guard only keeps a render exception from escaping as
    // an unhandled rejection.
    try {
      rerender();
    } catch {
      /* the restored state is already in place */
    }
  }
}
// [I5a] R16 end

// [I5a] entry-bundle-import begin
function pickCausticBundle(): void {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = ".mfbundle,.zip";
  input.addEventListener("change", () => {
    const file = input.files?.[0];
    if (file) void importCausticBundleFile(file);
  });
  input.click();
}
// [I5a] entry-bundle-import end

// ── [I4b] the measurement train in the interface (Plan v2, Stage 4) ───
//
// The twelve controls of views/measurement-train.ts and the setup switch of
// views/caustic.ts get their behaviour here. Nothing in this block computes a
// beam: the setup is collected as text, handed to packages/api, and what comes
// back decides what an operator is ALLOWED to do with it. Refusals travel as
// structured reason codes and are rendered EN/DE through the package renderer,
// so a German card never prints an English developer sentence. The µm → mm
// conversion of the entry-position uncertainty happens exactly once, in
// measurement-train-form.ts, and is not repeated anywhere below.

// [I5a] dep-train-reasons begin
/**
 * A refusal reason in the operator's language.
 *
 * The package renderer owns the six model and geometry reasons the plan names
 * and is asked FIRST; the interface table answers only for the codes it
 * produces itself. A code neither of them knows comes back as the code — loud,
 * rather than translated by accident.
 */
function trainReasonText(code: string): string {
  const fromPackage = renderRecoveryReason(code, S.lang);
  if (fromPackage !== code) return fromPackage;
  return strings(S.lang).trainReason(code);
}

function trainReasonList(reasons: readonly string[]): string {
  return reasons.map((reason) => trainReasonText(reason)).join(" · ");
}
// [I5a] dep-train-reasons end

/**
 * One recovery warning in the operator's language, numbers included.
 *
 * The two parametrised codes are re-rendered from their structured values
 * instead of having their English sentence translated: `warningDescription`
 * would replace the whole message with a static text and drop the probe size
 * and the focal-length advice with it.
 */
// [I4b] recovery-notices begin
export function trainWarningText(
  lang: Lang,
  item: SimulationWarning,
  probeMm: number | null,
  advice: MeasurementTrainResultViewmodel["focalAdvice"] = null,
): string {
  const code = item.code as string;
  if (code === "CAUSTIC_TRAIN_CONDITIONING_PROBE") {
    return renderRecoveryWarningMessage("CAUSTIC_TRAIN_CONDITIONING_PROBE", { probeMm: probeMm ?? TRAIN_PROBE_ENTRY_Z_MM }, lang);
  }
  if (code === "CAUSTIC_TRAIN_LONGER_FOCAL_LENGTH") {
    // The numbers come from the result on screen when the warning itself does
    // not carry them: the package ships the code with a rendered sentence, and
    // re-rendering keeps the millimetres and micrometres inside the message.
    const detail = item as { currentFocalMm?: number; suggestedFocalMm?: number; currentToleranceUm?: number; suggestedToleranceUm?: number };
    return renderRecoveryWarningMessage(
      "CAUSTIC_TRAIN_LONGER_FOCAL_LENGTH",
      {
        currentFocalMm: detail.currentFocalMm ?? advice?.currentFocalMm ?? 0,
        suggestedFocalMm: detail.suggestedFocalMm ?? advice?.suggestedFocalMm ?? 0,
        currentToleranceUm: detail.currentToleranceUm ?? advice?.currentToleranceUm ?? null,
        suggestedToleranceUm: detail.suggestedToleranceUm ?? advice?.suggestedToleranceUm ?? null,
      },
      lang,
    );
  }
  return `${code} — ${strings(lang).warningDescription(code, item.message)}`;
}

/**
 * One recovery warning as a card line.
 *
 * The SEVERITY the package gave the warning travels with it, and so does the
 * code. A recovery warning is not a failed run: it belongs next to the result
 * it describes, marked as what it is, instead of in the campaign's error box
 * where an informational focal-length advice read like a refusal.
 */
export function trainWarningLine(
  lang: Lang,
  item: SimulationWarning,
  probeMm: number | null,
  advice: MeasurementTrainResultViewmodel["focalAdvice"] = null,
): RecoveryWarningLine {
  return {
    code: item.code as string,
    severity: item.severity,
    text: trainWarningText(lang, item, probeMm, advice),
  };
}
// [I4b] recovery-notices end

// [I4b] train-draft begin
/** The optic kinds the measurement-train card is allowed to offer (R-06). */
export const TRAIN_SELECTABLE_OPTIC_KINDS = ["thin-lens", "file"] as const;

/** The distribution names the uncertainty selects may carry. */
export const TRAIN_UNCERTAINTY_KINDS = ["fixed", "normal", "rectangular", "triangular", "lognormal", "unknown"] as const;

export type TrainDraftEditResult =
  | { kind: "changed"; draft: MeasurementTrainFormDraft }
  | { kind: "ignored" }
  | { kind: "refused"; reason: string };

/**
 * One control of the measurement-train card, applied to the draft.
 *
 * Pure on purpose: the controls differ only in which text they carry, and a
 * switch a test can reach is worth more than a dozen closures in the action
 * table. Every accepted edit changes the SETUP, which is why no
 * back-calculation survives one.
 *
 * R-06 lives in the first branch. A cylindrical optic stays representable in
 * the train contract so an ARCHIVED one can be refused by name, but the card
 * offers exactly two kinds and anything else is turned away with a reason
 * instead of being written into the draft. Switching between the two keeps both
 * halves of the draft: the thin-lens entries and the file entries are separate
 * fields, so coming back finds them as they were typed.
 */
export function applyTrainDraftEdit(
  draft: MeasurementTrainFormDraft,
  act: string,
  field: string,
  raw: string,
): TrainDraftEditResult {
  const isUncertaintyKind = (value: string): value is (typeof TRAIN_UNCERTAINTY_KINDS)[number] =>
    (TRAIN_UNCERTAINTY_KINDS as readonly string[]).includes(value);

  if (act === "caustic-train-optic-kind") {
    if (!(TRAIN_SELECTABLE_OPTIC_KINDS as readonly string[]).includes(raw) || (raw !== "thin-lens" && raw !== "file")) {
      return { kind: "refused", reason: raw === "cylindrical-lens" ? "cylindrical-optic" : "unknown-optic-kind" };
    }
    if (draft.opticKind === raw) return { kind: "ignored" };
    return { kind: "changed", draft: { ...draft, opticKind: raw } };
  }

  let patch: Partial<MeasurementTrainFormDraft> | null = null;
  if (act === "caustic-train-focal-length") patch = { focalLengthMm: raw };
  else if (act === "caustic-train-aperture-radius") patch = { apertureRadiusMm: raw };
  else if (act === "caustic-train-source-to-entry") patch = { sourceToEntryMm: raw };
  else if (act === "caustic-train-entry-z") patch = { entryZmm: raw };
  else if (act === "caustic-train-uncertainty-kind") {
    if (raw !== "" && !isUncertaintyKind(raw)) return { kind: "refused", reason: "unknown-distribution" };
    const kind = raw === "" ? "" : raw;
    if (field === "sourceToEntry") patch = { sourceToEntryUncertaintyKind: kind };
    else if (field === "focalLength") patch = { focalLengthUncertaintyKind: kind };
    else patch = { entryZUncertaintyKind: kind };
  } else if (act === "caustic-train-uncertainty-value") {
    if (field === "sourceToEntry") patch = { sourceToEntryUncertaintyValueMm: raw };
    else if (field === "focalLength") patch = { focalLengthUncertaintyValue: raw };
    // The entry-position uncertainty stays in µm HERE. The one conversion to mm
    // is parseEntryZUncertainty in measurement-train-form.ts; a second one at
    // this point would scale the stated uncertainty by a thousand unseen.
    else patch = { entryZUncertaintyValueUm: raw };
  }
  if (patch === null) return { kind: "ignored" };
  const keys = Object.keys(patch) as (keyof MeasurementTrainFormDraft)[];
  if (keys.every((key) => draft[key] === patch[key])) return { kind: "ignored" };
  return { kind: "changed", draft: { ...draft, ...patch } };
}
// [I4b] train-draft end

// [I4b] train-optic-declaration begin
/**
 * Surface types a prescription can DECLARE that are not rotationally symmetric
 * about the optical axis.
 *
 * This is a declaration scan, not geometry: it reads the type names a file
 * states about itself and computes nothing. It exists because the sequential
 * reader of packages/catalog models CURV/RADIUS as spheres and treats `TYPE` as
 * metadata, so a declared cylinder would otherwise arrive as a lens it is not.
 * R-06 refuses a cylindrical measurement optic without exception, and naming
 * the declared type in the refusal is the honest answer to a file the reader
 * cannot model.
 */
export const NON_ROTATIONAL_SURFACE_TYPES = [
  "CYLINDER",
  "CYLINDERFRONT",
  "CYLINDERBACK",
  "XCYLINDER",
  "YCYLINDER",
  "TOROIDAL",
  "ATOROIDAL",
  "BICONIC",
  "BICONICX",
] as const;

export function declaredNonRotationalSurfaceTypes(prescriptionText: string): string[] {
  const found: string[] = [];
  for (const line of prescriptionText.split(/\r?\n/)) {
    const parts = line.trim().split(/\s+/);
    if (parts.length < 2 || parts[0].toUpperCase() !== "TYPE") continue;
    const declared = parts[1].toUpperCase();
    if ((NON_ROTATIONAL_SURFACE_TYPES as readonly string[]).includes(declared) && !found.includes(declared)) {
      found.push(declared);
    }
  }
  return found;
}
// [I4b] train-optic-declaration end

// [I5a] R06.1 begin
// [I4b] train-invalidation begin
/**
 * What a change of the measurement train takes down with it.
 *
 * The session's back-calculation, whole: the result with its R, the card's view
 * with its release and `adopted`, and the release decision - cleared together by
 * the one state helper, so none of them can outlive the others. The measurement
 * fit and the measurement archive describe the campaign behind the optic; they
 * do not know the train at all and are handed back untouched, which is what a
 * state comparison before and after has to show.
 *
 * Stage 5a: the envelope stays. It belongs to the propagation P and is assigned
 * to the project input identity it was computed for; a train or setup change
 * touches neither the project's beam nor its archived records, so the envelope
 * on screen is still the one of the project on screen. The session's
 * back-calculation is never propagated - only an ADOPTED source is, and that
 * one is part of the project until a project writer replaces it, whose sync
 * then removes the envelope. Clearing it here left the band missing for an
 * unchanged project (no P reset, no sync); a reset would only recompute the
 * identical envelope.
 */
export function invalidateRecoveryForSetupChange(state: CausticTabState): CausticTabState {
  return clearCampaignRecovery(state);
}
// [I4b] train-invalidation end
// [I5a] R06.1 end

// [I4b] adoption-gate begin
/**
 * Reason codes that say the SOURCE MODEL itself is not established (H-03).
 *
 * They are the one class that also blocks the measurement-plane substitute: if
 * the uncoupled model does not hold, the measured beam is not an uncoupled beam
 * either, and handing it over as "the same source, just at another plane" is
 * exactly the silent simplification the plan forbids. The raw archive and the
 * beam quality factor M² stay readable — this blocks an ADOPTION, not a display.
 */
export const RECOVERY_MODEL_BLOCK_REASONS = [
  "coupled-source-unsupported",
  "coupling-evidence-unavailable",
  "coupling-variance-unavailable",
  "significant-cross-moments",
  "unresolved-source-product",
  "rank-deficient",
  "insufficient-repeats",
  "model-unconfirmed",
] as const;

/** Reasons that ask for an explicit release rather than for a refusal. */
export const RECOVERY_REVIEW_ONLY_REASONS = ["conditioning-review", "model-review", "aperture-review"] as const;

export type RecoveryAdoptionDecision = {
  source: "allowed" | "needs-review" | "blocked";
  measured: "allowed" | "blocked";
  modelBlocked: boolean;
  reasons: string[];
};

/**
 * What the two adoption buttons are allowed to do.
 *
 * One function answers for BOTH of them, which is the whole point: the release
 * checkbox and "use at the measurement plane" are separate controls, and a
 * model block has to close both of them. There is no third caller that could
 * reach a beam past this decision.
 */
export function recoveryAdoptionDecision(input: {
  stage: "footnote" | "warning" | "blocked-as-source";
  adoptableAsSource: boolean;
  uncertaintyStatus?: "complete" | "review";
  reviewConfirmed: boolean;
  eligibility: { allowed: boolean; reasons: readonly string[] } | null;
}): RecoveryAdoptionDecision {
  const reasons = [...(input.eligibility?.reasons ?? [])];
  const modelBlock = new Set(RECOVERY_MODEL_BLOCK_REASONS as readonly string[]);
  if (reasons.some((reason) => modelBlock.has(reason))) {
    return { source: "blocked", measured: "blocked", modelBlocked: true, reasons };
  }
  const reviewOnly = new Set(RECOVERY_REVIEW_ONLY_REASONS as readonly string[]);
  const refusedOutright =
    input.eligibility !== null &&
    !input.eligibility.allowed &&
    !(reasons.length > 0 && reasons.every((reason) => reviewOnly.has(reason)));
  if (refusedOutright || input.eligibility === null || !input.adoptableAsSource || input.stage === "blocked-as-source") {
    return { source: "blocked", measured: "allowed", modelBlocked: false, reasons };
  }
  const conditional = input.stage === "warning" || input.uncertaintyStatus === "review" || reasons.length > 0;
  if (conditional && !input.reviewConfirmed) {
    return { source: "needs-review", measured: "allowed", modelBlocked: false, reasons };
  }
  return { source: "allowed", measured: "allowed", modelBlocked: false, reasons };
}
// [I4b] adoption-gate end

// [I4b] bundle-source-apply begin
/** The part of a project a source adoption is allowed to see. */
export type RecoverySourceTarget = {
  beam: { wavelengthUm?: number };
  beamline: readonly unknown[];
  measuredSource?: unknown;
  sourceRecovery?: unknown;
};

export type RecoverySourceProject = {
  beam: unknown;
  beamline: readonly unknown[];
  measuredSource: unknown;
  sourceRecovery: unknown;
};

export type RecoverySourceApplication =
  | { status: "applied"; plane: "recovered" | "measured"; project: RecoverySourceProject; warnings: readonly SimulationWarning[] }
  | { status: "explain-wavelength"; fromUm: number; toUm: number }
  | { status: "confirm-measured"; reasons: string[]; warnings: readonly SimulationWarning[] }
  | { status: "refused"; reasons: string[]; warnings: readonly SimulationWarning[] };

/**
 * Turn an interpreted archive into the ONE project assignment a source load may
 * make — or into a refusal that has nothing to assign.
 *
 * Atomicity is structural, not a sequence of careful steps: a refusal carries no
 * `project` at all, so a caller has literally nothing to write, and an accepted
 * load carries the COMPLETE next project in one object. The beamline inside it
 * is the array that was already on screen, handed back by reference: same
 * elements, same order, same ids, same numbers. The archived beamline never
 * enters this function — `interpretCausticBundle` in source mode does not even
 * carry one — so the measurement optic of the archive has no way into the
 * simulated component list, openly or hidden.
 *
 * Two stops come before the assignment. A file that offers only the measurement
 * plane needs an explicit measured-source choice (no identity train is invented
 * for it), and a different source wavelength is explained before it lands,
 * because the refractive indices of the existing beamline were frozen at ITS
 * wavelength and are not silently recomputed. And a recovered source is checked
 * again right here (stage 5b): the three-place binding of its beam, section and
 * archive, whatever produced the interpretation.
 */
export function applyBundleSourceToProject(
  interpreted: InterpretCausticBundleResult,
  target: RecoverySourceTarget,
  options: { adoptMeasured?: boolean; wavelengthAcknowledged?: boolean } = {},
): RecoverySourceApplication {
  if (interpreted.status === "refused") {
    return { status: "refused", reasons: [...interpreted.reasons], warnings: [...interpreted.warnings] };
  }
  if (interpreted.status === "campaign") {
    // A campaign archive is the other command. Loading it AS A SOURCE would
    // have to guess which of its beams is meant, so it is refused by name.
    return { status: "refused", reasons: ["bundle-carries-no-source"], warnings: [...interpreted.warnings] };
  }
  if (interpreted.status === "measured-offer" && options.adoptMeasured !== true) {
    return { status: "confirm-measured", reasons: [...interpreted.reasons], warnings: [...interpreted.warnings] };
  }
  if (interpreted.status === "source-ready") {
    // Stage 5b: an interpretation is a public object - anyone can hand over one
    // that says "source-ready" - and saying so proves nothing. Before a single
    // field of the project is assigned, the beam is bound three-place to the
    // section and the archive it arrived with, the section recalculated in the
    // same call. A pair that does not bind is refused whole, with its keys
    // first and the check's findings after them.
    const bound = checkRecoveredBeamBinding(interpreted.beam, interpreted.sourceRecovery, interpreted.measuredSource);
    if (!bound.ok) {
      return { status: "refused", reasons: [...bound.reasons, ...bound.errors], warnings: [...interpreted.warnings] };
    }
  }
  const beam = interpreted.beam;
  const currentUm = target.beam.wavelengthUm;
  if (
    options.wavelengthAcknowledged !== true &&
    typeof currentUm === "number" &&
    currentUm !== beam.wavelengthUm &&
    target.beamline.length > 0
  ) {
    return { status: "explain-wavelength", fromUm: currentUm, toUm: beam.wavelengthUm };
  }
  return {
    status: "applied",
    plane: interpreted.status === "source-ready" ? "recovered" : "measured",
    project: {
      beam,
      beamline: target.beamline,
      measuredSource: interpreted.measuredSource ?? undefined,
      // A beam at the measurement plane has no released recovery behind it, so
      // the section goes rather than staying behind as somebody else's file.
      sourceRecovery: interpreted.status === "source-ready" ? interpreted.sourceRecovery : undefined,
    },
    warnings: [...interpreted.warnings],
  };
}
// [I4b] bundle-source-apply end

// [I4b] bundle-payload-routing begin
export type BundlePayloadKind =
  | "observation"
  | "group"
  | "fit"
  | "ensemble"
  | "campaign"
  | "project"
  | "train"
  | "unknown";

/**
 * What a bundle entry IS, decided from its path and its DECLARED role.
 *
 * Path and role first, JSON second. The import used to decode and JSON.parse
 * every entry before it asked what the entry was, so a declared attachment that
 * is not JSON — a thumbnail, a source frame, anything a later version adds —
 * failed the whole archive on its first byte. An entry whose path and role do
 * not BOTH name a known JSON member is left alone; its integrity and its size
 * have already been checked by the reader.
 */
export function bundlePayloadKind(path: string, role: string | undefined): BundlePayloadKind {
  if (path === "manifest.json") return "unknown";
  if (role === "observation" && path.startsWith("observations/")) return "observation";
  if (role === "group" && path.startsWith("groups/")) return "group";
  if (role === "fit" && path === "fit.json") return "fit";
  if (role === "ensemble" && path === "ensemble.json") return "ensemble";
  if (role === "project" && path === "campaign.json") return "campaign";
  if (role === "project" && path === "project.json") return "project";
  if (role === "train" && path === TRAIN_BUNDLE_PATH) return "train";
  return "unknown";
}
// [I4b] bundle-payload-routing end

// [I4b] recovery-record begin
//
// Every type below is the API's own contract instead of a restatement here.
// The record has to satisfy `createRecoveredMomentBeam` and the three-place
// `checkRecoveredBeamBinding`, so the section, identity and model types the API
// exports and THEIR result types are the contract; a second, hand-written
// description of the same shapes would drift from it without anything noticing.
type StoredRecoveryCalculatedValue = StoredRecoveryCalculated;
type RecoveryInputIdentityValue = SourceRecoveryInputIdentity;
type ArchivedRecoveryModel = SourceRecoveryModel;
type ArchivedRecoverySampling = NonNullable<MeasurementTrainRecoverJobInput["sampling"]>;
type RecoveredSourceBeam = Extract<ReturnType<typeof createRecoveredMomentBeam>, { ok: true }>["beam"];
type ValidatedRecoverySection = SourceRecoveryProjectSection;

export type AdoptedRecoveryRecordInput = {
  train: MeasurementTrain;
  /** The nominal back-calculation as the head job returned it. */
  nominal: MeasurementTrainRecovery;
  uncertainty: MeasurementTrainRecoverJobResult["uncertainty"];
  /** The unchanged measurement archive the whole record is anchored to. */
  archive: MeasuredSourceProjectSection;
  /** Declared axis model and its archived evidence; the card states neither. */
  model: ArchivedRecoveryModel;
  sampling: ArchivedRecoverySampling;
  powerW?: number;
  /** Metadata only — deliberately outside the physical recovery digest. */
  createdAt?: string;
};

export type AdoptedRecoveryRecord =
  | { ok: true; section: ValidatedRecoverySection; beam: RecoveredSourceBeam }
  | { ok: false; reasons: string[]; errors: string[] };

/**
 * The recovery record the in-tab adoption writes — or a refusal that writes
 * nothing at all.
 *
 * The card computed a back-calculation; what turns it into an ADOPTABLE source
 * is a complete, re-checkable record: the identity of the archive it came out
 * of, the declared axis model with its evidence, the sampling contract, the
 * outcome under the exported calculation version, and the two digests formed
 * over the canonical bodies by the package recipes. Nothing is stamped from a
 * claim: `recoveryEvidenceDigestOf` and `recoveryDigestOf` are asked for both
 * of them, and `createRecoveredMomentBeam` builds the beam so the interface
 * never assembles a source by hand.
 *
 * Stage 5b order (L5): first the complete section with `recovered.beam: null`;
 * the factory is handed that section and the archive, checks - recalculates -
 * the section through the validator and builds only from the recalculated
 * nominal beam, with power and time as metadata. Its refusal is returned as-is
 * rather than worked around. Then the stored and the active beam are bound:
 * the three-place `checkRecoveredBeamBinding(beam, section, archive)` checks
 * the COMPLETE section against the very archive it names and holds the beam
 * against it, BEFORE anything can reach the project. A record the software's
 * own check rejects would make the saved file unopenable later and would
 * surface at the operator, not here. So a failed self-check is a refusal with
 * a named reason and the check's own complaint, never half an adoption.
 *
 * `createdAt` is metadata and stays out of the physical digest, so the same
 * measurement adopted twice keeps one and the same recovery fingerprint.
 */
export function buildAdoptedRecoveryRecord(input: AdoptedRecoveryRecordInput): AdoptedRecoveryRecord {
  const campaign = input.archive.campaign;
  const ensemble = input.archive.ensemble;
  const inputIdentity: RecoveryInputIdentityValue = {
    campaignFingerprint: campaign.campaignFingerprint,
    fitFingerprint: campaign.fingerprint,
    measuredEnsembleDigest: ensemble.digest,
    measuredCalibrationDigest: ensemble.calibrationDigest ?? null,
    measuredGenerationRecipe: ensemble.generationRecipe ?? null,
  };

  // The declared evidence digest is recomputed, not copied: the record carries
  // the digest the validator will form, so a stale stamp cannot travel along.
  const evidenceDigest = recoveryEvidenceDigestOf(input.model.evidence);
  const model: ArchivedRecoveryModel = {
    ...input.model,
    evidence: { ...input.model.evidence, evidenceDigest },
    evidenceDigest,
  };

  const uncertainty = input.uncertainty;
  const recoveryDigest = recoveryDigestOf({
    calculationVersion: RECOVERY_CALCULATION_VERSION,
    status: "calculated",
    inputIdentity,
    trainFingerprint: input.train.fingerprint,
    evidenceDigest,
    sampling: input.sampling,
    // The four fields below are exactly what the validator re-hashes: the
    // retained draws, both recovered column digests and the FINAL conditioning
    // (the uncertainty's, where there is one).
    tupleIndices: uncertainty === null ? [] : [...uncertainty.tupleIndices],
    momentDigest: uncertainty === null ? null : uncertainty.ensemble.digest,
    calibrationDigest: uncertainty === null ? null : (uncertainty.ensemble.calibrationDigest ?? null),
    conditioning: uncertainty === null ? input.nominal.conditioning : uncertainty.conditioning,
  });

  const calculated: StoredRecoveryCalculatedValue = {
    status: "calculated",
    calculationVersion: RECOVERY_CALCULATION_VERSION,
    recoveryDigest,
    nominal: input.nominal,
    uncertainty,
    beam: null,
  };

  // L5: the complete section first, before any beam exists.
  const sectionWithoutBeam: ValidatedRecoverySection = {
    schemaVersion: "1",
    train: input.train,
    inputIdentity,
    model,
    sampling: input.sampling,
    recovered: calculated,
  };

  // The factory sees the whole context and nothing else. The fit-owned flags,
  // the estimator product and the numbers come from what the validator proved
  // inside it - the archived campaign and the recalculation - never from this
  // call; power and creation time are the only two it is handed.
  const built = createRecoveredMomentBeam({
    measuredSource: input.archive,
    section: sectionWithoutBeam,
    options: {
      ...(input.powerW !== undefined ? { powerW: input.powerW } : {}),
      ...(input.createdAt !== undefined ? { createdAt: input.createdAt } : {}),
    },
  });
  if (!built.ok) return { ok: false, reasons: [...built.reasons], errors: [...(built.errors ?? [])] };

  const section: ValidatedRecoverySection = {
    ...sectionWithoutBeam,
    recovered: { ...calculated, beam: built.beam },
  };

  // Then the stored and the active beam - one and the same object here - are
  // bound three-place to the complete section and the archive it names; the
  // binding checks that section through the validator in the same call.
  const bound = checkRecoveredBeamBinding(built.beam, section, input.archive);
  if (!bound.ok) return { ok: false, reasons: ["recovery-record-invalid"], errors: [...bound.errors] };
  return { ok: true, section, beam: built.beam };
}
// [I4b] recovery-record end

// [I5a] mod-train-recovery begin
// Stage 5a (R06): no module variable any more. The last back-calculation, the
// train it came out of and the R of its diagnosis live in
// `S.caustic.lastTrainRecovery`, set and cleared together with the card's view
// and release (state.ts setCampaignRecovery / clearCampaignRecovery), so every
// writer that replaces or restores the tab state takes them along.
// [I5a] mod-train-recovery end

// [I5a] R06.2 begin
/** Drop the back-calculation and everything derived from it: result, R, view, release and `adopted`. */
function invalidateTrainRecovery(state: CausticTabState): CausticTabState {
  return invalidateRecoveryForSetupChange(state);
}
// [I5a] R06.2 end

// [I5a] dep-train-build begin
/**
 * The train the card currently describes, or the reasons it cannot be stated.
 *
 * The fingerprint recipe belongs to packages/caustic and is asked for, not
 * reproduced; the consistency check against the campaign is the package's own
 * `checkTrainAgainstFit`, so its refusals arrive as typed reason codes that can
 * be rendered in either language instead of as English prose.
 */
function buildMeasurementTrain(
  fit: CausticCampaignFit,
): { ok: true; train: MeasurementTrain } | { ok: false; errors: string[] } {
  const T = strings(S.lang);
  const parsed = parseMeasurementTrainForm(S.caustic.trainDraft, {
    wavelengthUm: fit.wavelengthUm,
    campaignZRefMm: fit.zRefMm,
  });
  if (!parsed.ok) {
    return {
      ok: false,
      errors: [T.trainDiagnoseInvalid, ...Object.keys(parsed.errors).map((key) => T.trainFormError(key))],
    };
  }
  const body = { ...parsed.value, fingerprint: "" } as unknown as MeasurementTrain;
  const candidate: MeasurementTrain = { ...body, fingerprint: measurementTrainFingerprint(body) };
  const validated = validateMeasurementTrain(candidate);
  if (!validated.ok) return { ok: false, errors: [T.trainDiagnoseInvalid] };
  const consistency = checkTrainAgainstFit(fit, validated.value);
  if (consistency.reasons.length > 0) {
    return { ok: false, errors: consistency.reasons.map((reason) => trainReasonText(reason)) };
  }
  return { ok: true, train: validated.value };
}
// [I5a] dep-train-build end

// [I5a] R07.1 begin
/**
 * Stage 5c: the ONE recovery contract that the diagnosis and the in-card
 * adoption share, prepared by the package (`prepareRecoveryContract`): archive
 * precedence, the operator's declarations and the evidence of the preserved
 * fit order. The interface builds, counts and compares nothing of it.
 *
 * The measurement archive is the fit and ensemble on screen. The project's
 * archived section is handed over as it is: the package validates it in full,
 * names a foreign one and refuses a damaged one or one of another train,
 * without falling back to the fresh declarations. The fresh half exists only
 * while the fit order the fit was computed from is known (`fitOrder`): an old
 * bundle or a project import without it gets the package's own
 * "contract-fresh-missing" - never a reconstruction from assumed inputs.
 * Without an ensemble there is no measurement archive to anchor a contract at
 * all (null); the head job then names the missing ensemble itself.
 *
 * This replaces the stage-5a reader that took an archived model and sampling
 * after comparing identities only.
 */
function prepareTrainContract(
  fit: CausticCampaignFit,
  ensemble: MeasuredSourceEnsemble | null,
  train: MeasurementTrain,
): PrepareRecoveryContractResult | null {
  if (ensemble === null) return null;
  const archived = S.project.sourceRecovery;
  const order = S.caustic.fitOrder;
  return prepareRecoveryContract({
    measuredSource: { schemaVersion: "1", campaign: fit, ensemble },
    train,
    ...(archived !== null && archived !== undefined ? { archivedSection: archived } : {}),
    ...(order !== null
      ? {
          fresh: {
            evidence: { fit, nominalGroups: S.caustic.groups, fitInput: order },
            declarations: declarationsFromDraft(S.caustic.declarationDraft),
          },
        }
      : {}),
    mode: S.caustic.contractMode,
  });
}

/** Model and sampling of a prepared contract - what the job and the record are handed; null without one. */
function handedTrainContract(
  prepared: PrepareRecoveryContractResult | null,
): { model: ArchivedRecoveryModel; sampling: ArchivedRecoverySampling } | null {
  if (prepared === null || !prepared.ok) return null;
  return { model: prepared.section.model, sampling: prepared.section.sampling };
}

/**
 * The head job's declaration fields: exactly the contract's evidence, sampling
 * and axes - the axes included, so an unconfirmed declaration reaches the
 * model gate as unconfirmed. Without a contract the job stays a nominal
 * diagnosis and says so (`sampling-declaration-missing`).
 */
function trainContractDeclaration(
  contract: { model: ArchivedRecoveryModel; sampling: ArchivedRecoverySampling } | null,
): { modelEvidence?: unknown; sampling?: unknown; axesDeclared?: unknown } {
  if (contract === null) return {};
  return { modelEvidence: contract.model.evidence, sampling: contract.sampling, axesDeclared: contract.model.axes };
}

/** At most this many distinct findings stand next to a contract refusal. */
const CONTRACT_FINDINGS_SHOWN = 6;

/**
 * The package's findings of a refused contract, compacted for the card: the
 * same finding on every frame of every plane is ONE line with its count
 * (array indices folded to `[*]`), and at most CONTRACT_FINDINGS_SHOWN
 * distinct lines are shown, the rest as "…". A campaign whose 36 frames all
 * lack the same four numbers used to put 144 near-identical paths into one
 * sentence - several hundred lines of text in the card, laid out again on
 * every render.
 */
function compactContractFindings(errors: readonly string[]): string {
  const counts = new Map<string, number>();
  for (const error of errors) {
    const key = error.replace(/\[\d+\]/g, "[*]");
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const lines = [...counts].map(([key, count]) => (count > 1 ? `${key} ×${count}` : key));
  const shown = lines.slice(0, CONTRACT_FINDINGS_SHOWN);
  return lines.length > shown.length ? `${shown.join("; ")}; …` : shown.join("; ");
}

/** Contract refusals the explicit "declare again" answers - while a fit order exists to declare against. */
const DECLARE_AGAIN_REFUSALS: readonly RecoveryContractPreparationReason[] = [
  "contract-archive-damaged",
  "contract-train-changed",
];

/**
 * What the card shows of the prepared contract (views/measurement-train.ts):
 * its origin, the package's repeat report and the declarations - the archived
 * ones read-only, or the operator's draft. Refusals arrive in the operator's
 * language through the package texts and join the blocked reason; a foreign
 * archive that the fresh declarations replace is a note, not a refusal.
 */
function trainContractView(prepared: PrepareRecoveryContractResult | null): Partial<MeasurementTrainResultViewmodel> {
  if (prepared === null) return {};
  if (prepared.ok) {
    return {
      contract: { origin: prepared.origin, archive: prepared.archive },
      repeats: prepared.repeats,
      declarations:
        prepared.origin === "archive" ? declarationsOfSection(prepared.section) : { ...S.caustic.declarationDraft },
      ...(prepared.archive === "foreign" ? { contractNotes: [renderRecoveryReason("contract-archive-foreign", S.lang)] } : {}),
    };
  }
  // The package's own findings (paths, groups) travel with the refusal, as the adoption's do - compacted.
  const detail = prepared.errors.length > 0 ? ` (${compactContractFindings(prepared.errors)})` : "";
  return {
    contract: null,
    contractReasons: prepared.reasons.map((reason) => `${renderRecoveryReason(reason, S.lang)}${detail}`),
    // Where the declarations themselves were refused the operator can correct them;
    // an archive refusal is answered by declaring again, not by the draft.
    ...(prepared.reasons.includes("contract-fresh-invalid") ? { declarations: { ...S.caustic.declarationDraft } } : {}),
    offerDeclareAgain: S.caustic.fitOrder !== null && prepared.reasons.some((reason) => DECLARE_AGAIN_REFUSALS.includes(reason)),
  };
}

/**
 * R of a back-calculation: M of the fit and ensemble it ran on, the train it
 * ran with and the contract that was actually handed over (axes, model status
 * and reasons, evidence digest, sampling). Nothing is derived here: without a
 * contract model and sampling are null, and the job result names no calculation
 * version, so none is claimed.
 */
function trainRecoveryIdentity(
  fit: CausticCampaignFit,
  ensemble: MeasuredSourceEnsemble | null,
  trainFingerprint: string,
  contract: { model: ArchivedRecoveryModel; sampling: ArchivedRecoverySampling } | null,
): CampaignIdentityR | null {
  const model = contract?.model ?? null;
  return campaignIdentityR(campaignIdentityM(fit, ensemble), {
    trainFingerprint,
    model:
      model === null
        ? null
        : { axes: model.axes, status: model.status, reasons: model.reasons, evidenceDigest: model.evidenceDigest },
    sampling: contract?.sampling ?? null,
    calculationVersion: null,
  });
}

/**
 * Whether the back-calculation on screen still belongs to the fit, ensemble
 * and contract on screen. Stage 5c: the contract is prepared again from what
 * is on screen now - archive, fit order, declarations and mode - and its R
 * compared, so a changed declaration, a replaced archive or a refit makes the
 * held diagnosis foreign exactly like a changed fit does.
 */
function trainRecoveryCurrent(): boolean {
  const held = S.caustic.lastTrainRecovery;
  const fit = S.caustic.fit;
  if (held === null || fit === null) return false;
  const ensemble = S.caustic.ensemble;
  const contract = handedTrainContract(prepareTrainContract(fit, ensemble, held.train));
  const now = trainRecoveryIdentity(fit, ensemble, held.train.fingerprint, contract);
  return compareCampaignIdentity(held.identity, now) === "same";
}
// [I5a] R07.1 end

// [I5a] dep-recovery-viewmodel begin
function measuredAxisMetrics(axis: CausticAxisFit): BeamAxisMetrics {
  return {
    w0Mm: axis.w0Mm,
    // D4sigma,0 = 2 w0 through the API's own basis conversion, not arithmetic
    // the card invents. The two stay separate rows on purpose.
    d4sigmaMm: oneOverE2RadiusToBasisValueMm(axis.w0Mm, "d4sigma_diameter"),
    z0Mm: axis.z0Mm,
    m2: axis.m2,
    rayleighMm: axis.zRMm,
  };
}

function recoveredAxisMetrics(axis: MeasurementTrainAxisRecovery): BeamAxisMetrics {
  return {
    w0Mm: axis.w0Mm,
    d4sigmaMm: axis.d4SigmaDiameterMm,
    z0Mm: axis.z0Mm,
    m2: axis.m2,
    rayleighMm: axis.zRMm,
  };
}

/**
 * The card's viewmodel for a back-calculation that could be stated.
 *
 * The recovered column is filled even when the source is blocked: stage 1
 * refuses the ADOPTION, never the calculation, and the beam quality factor M²
 * of both columns stays on screen. `adoptableAsSource` carries the gate's
 * verdict, so the button the view disables and the handler that refuses a click
 * read the same decision.
 */
function recoveryViewmodel(
  fit: CausticCampaignFit,
  result: MeasurementTrainRecoverJobResult & { ok: true },
  previous: MeasurementTrainResultViewmodel | null,
): MeasurementTrainResultViewmodel {
  const recovery = result.value;
  const conditioning = result.uncertainty?.conditioning ?? recovery.conditioning;
  const binding = conditioning.bindingAxis === "y" ? conditioning.y : conditioning.x;
  const bindingRecovery = conditioning.bindingAxis === "y" ? recovery.y : recovery.x;
  const decision = recoveryAdoptionDecision({
    stage: conditioning.stage,
    adoptableAsSource: conditioning.adoptableAsSource,
    uncertaintyStatus: conditioning.uncertaintyStatus,
    reviewConfirmed: previous?.reviewConfirmed === true,
    eligibility: { allowed: result.eligibility.allowed, reasons: result.eligibility.reasons },
  });
  const advice = binding.advice.length > 0 ? binding.advice[0] : null;
  const currentFocalMm =
    recovery.derived.card.effectiveFocalLengthMm !== undefined ? recovery.derived.card.effectiveFocalLengthMm : null;
  // Stage 5c: whether the gate asks for the explicit release at all, answered
  // before any confirmation - a model review (the fresh path's declared axes on
  // compatible evidence) is conditional at conditioning stage "footnote" too,
  // and the card has to show the existing review checkbox for it.
  const unconfirmed = recoveryAdoptionDecision({
    stage: conditioning.stage,
    adoptableAsSource: conditioning.adoptableAsSource,
    uncertaintyStatus: conditioning.uncertaintyStatus,
    reviewConfirmed: false,
    eligibility: { allowed: result.eligibility.allowed, reasons: result.eligibility.reasons },
  });
  return {
    measured: { x: measuredAxisMetrics(fit.x), y: measuredAxisMetrics(fit.y) },
    recovered: { x: recoveredAxisMetrics(recovery.x), y: recoveredAxisMetrics(recovery.y) },
    adopted: previous?.adopted === true,
    adoptableAsSource: decision.source !== "blocked",
    stage: conditioning.stage,
    uncertaintyStatus: conditioning.uncertaintyStatus,
    reviewConfirmed: previous?.reviewConfirmed === true,
    reviewRequired: unconfirmed.source === "needs-review",
    // Stage 5c (Sol condition e): the measurement-plane button shows the same
    // verdict its handler enforces; a release never changes it.
    measuredAdoptable: decision.measured === "allowed",
    blockedReason: decision.reasons.length > 0 ? trainReasonList(decision.reasons) : undefined,
    magnificationV2: { x: recovery.x.amplification, y: recovery.y.amplification },
    // Percent and µm are display formatting; the numbers themselves come from
    // the package unchanged (Plan: "Prozent-/Längenformatierung erfolgt im UI").
    waistSpreadPercent: { x: conditioning.x.waistSpread * 100, y: conditioning.y.waistSpread * 100 },
    positionSpreadMm: { x: conditioning.x.positionSpreadMm, y: conditioning.y.positionSpreadMm },
    probeUsed: conditioning.probeUsed,
    probeMm: conditioning.probeMm,
    neededEntryZMm: conditioning.neededEntryZMm,
    ...(bindingRecovery.focalProbe !== null
      ? {
          focalProbe: {
            waistFromExitMm: bindingRecovery.focalProbe.waistFromExitMm,
            backFocalLengthMm: bindingRecovery.focalProbe.backFocalLengthMm,
            deltaMm: bindingRecovery.focalProbe.deltaMm,
          },
        }
      : {}),
    focalAdvice:
      advice !== null && currentFocalMm !== null
        ? {
            currentFocalMm,
            suggestedFocalMm: advice.focalLengthMm,
            currentToleranceUm: binding.neededEntryZMm === null ? null : binding.neededEntryZMm * 1000,
            suggestedToleranceUm: advice.neededEntryZMm === null ? null : advice.neededEntryZMm * 1000,
          }
        : null,
    warnings: [...recovery.warnings],
  };
}
// [I5a] dep-recovery-viewmodel end

// [I5a] R07.2 begin
/**
 * Run the back-calculation for the setup the card describes.
 *
 * Plan point 4: nothing is computed before the entries are valid. An incomplete
 * form leaves the measured column alone and names what is missing; it does not
 * produce half a diagnosis.
 *
 * Stage 5a: the diagnosis stays synchronous - it reads fit, ensemble and the
 * archived contract once and writes before anything else can run. It holds the
 * R it was computed for, and it always arrives unconfirmed and not adopted,
 * also when R did not change: a release belongs to the one diagnosis it was
 * given for.
 *
 * Stage 5c: the contract is prepared once, here, and the head job is handed
 * exactly its evidence, sampling and axes; R and the held back-calculation
 * name that same contract, which the adoption writes later. A refused
 * contract still leaves the nominal diagnosis on screen - the refusal is
 * about the adoption - and the card names the refusal next to the buttons.
 */
function runTrainDiagnosis(): void {
  const T = strings(S.lang);
  const fit = S.caustic.fit;
  if (fit === null) {
    S.caustic = { ...invalidateTrainRecovery(S.caustic), errs: [T.trainNoFitYet] };
    return;
  }
  const built = buildMeasurementTrain(fit);
  if (!built.ok) {
    S.caustic = { ...invalidateTrainRecovery(S.caustic), errs: built.errors };
    return;
  }
  const ensemble = S.caustic.ensemble;
  const prepared = prepareTrainContract(fit, ensemble, built.train);
  const contract = handedTrainContract(prepared);
  const job = runHeadlessJob({
    kind: "measurement-train-recover",
    input: {
      fit,
      train: built.train,
      ...(ensemble !== null ? { ensemble } : {}),
      ...trainContractDeclaration(contract),
    } as MeasurementTrainRecoverJobInput,
  });
  if (!job.ok || job.value.kind !== "measurement-train-recover") {
    S.caustic = { ...invalidateTrainRecovery(S.caustic), errs: [T.trainDiagnoseInvalid] };
    return;
  }
  const result = job.value.result;
  if (!result.ok) {
    S.caustic = {
      ...invalidateTrainRecovery(S.caustic),
      errs: result.reasons.map((reason) => trainReasonText(reason)),
    };
    return;
  }
  // No previous view: its release and `adopted` belong to the diagnosis it was given for.
  const viewmodel = recoveryViewmodel(fit, result, null);
  S.caustic = setCampaignRecovery(
    { ...S.caustic, errs: [] },
    {
      train: built.train,
      result,
      identity: trainRecoveryIdentity(fit, ensemble, built.train.fingerprint, contract),
      contract,
      warnings: [...job.value.warnings],
    },
    {
      ...viewmodel,
      ...trainContractView(prepared),
      // The recovery warnings stay WARNINGS: they carry their own severity into
      // the card instead of being flattened into the campaign's error list, where
      // an informational focal-length advice read like a refusal.
      recoveryWarnings: job.value.warnings.map((item) => trainWarningLine(S.lang, item, viewmodel.probeMm ?? null, viewmodel.focalAdvice ?? null)),
      reviewConfirmed: false,
      adopted: false,
    },
    { allowed: result.eligibility.allowed, reasons: [...result.eligibility.reasons] },
  );
}

/** The gate verdict for what is on screen right now. */
function currentTrainDecision(): RecoveryAdoptionDecision | null {
  const viewmodel = S.caustic.trainResult;
  if (viewmodel === null) return null;
  return recoveryAdoptionDecision({
    stage: viewmodel.stage,
    adoptableAsSource: viewmodel.adoptableAsSource,
    uncertaintyStatus: viewmodel.uncertaintyStatus,
    reviewConfirmed: viewmodel.reviewConfirmed === true,
    eligibility: S.caustic.trainEligibility,
  });
}

function setCausticSetupMode(mode: "direct" | "train"): void {
  if (S.caustic.setupMode === mode) return;
  // Plan point 1: before the fit there is no adoption button at all, and the
  // direct path keeps its own click sequence. This switch only chooses which of
  // the two cards is on screen — and drops a back-calculation that was stated
  // for a setup the operator has just left.
  S.caustic = { ...invalidateTrainRecovery({ ...S.caustic, setupMode: mode }), bundleNote: null, errs: [] };
  if (mode === "train") runTrainDiagnosis();
  rerender();
}

/**
 * The explicit release of a conditional source.
 *
 * It re-runs the GATE, it does not bypass it: a model block is not a review
 * case, so ticking the box leaves `adoptableAsSource` false and the button
 * disabled.
 *
 * Stage 5a: a release goes only to a back-calculation whose R still belongs to
 * the fit, ensemble and archived contract on screen. A foreign one is not
 * released: it goes whole, and a fresh diagnosis for what is on screen - itself
 * unconfirmed - asks for the release again.
 */
function setTrainReviewConfirmed(confirmed: boolean): void {
  const viewmodel = S.caustic.trainResult;
  if (viewmodel === null || viewmodel.reviewConfirmed === confirmed) return;
  if (confirmed && !trainRecoveryCurrent()) {
    S.caustic = invalidateTrainRecovery(S.caustic);
    if (S.caustic.setupMode === "train") runTrainDiagnosis();
    rerender();
    return;
  }
  const decision = recoveryAdoptionDecision({
    stage: viewmodel.stage,
    adoptableAsSource: viewmodel.adoptableAsSource,
    uncertaintyStatus: viewmodel.uncertaintyStatus,
    reviewConfirmed: confirmed,
    eligibility: S.caustic.trainEligibility,
  });
  S.caustic = {
    ...S.caustic,
    trainResult: { ...viewmodel, reviewConfirmed: confirmed, adoptableAsSource: decision.source !== "blocked" },
  };
  rerender();
}

/**
 * Stage 5c: one committed change of a declaration control. The draft changes
 * only through the form's own edit (a "joint-normal" value or a foreign
 * control is ignored there); every accepted change takes the back-calculation
 * with its release down and asks for a fresh diagnosis, whose contract the
 * package prepares with the new declarations.
 */
function commitRecoveryDeclaration(act: string, control: { checked: boolean; value: string }): void {
  const edit = applyRecoveryDeclarationEdit(S.caustic.declarationDraft, act, control);
  if (edit.kind === "ignored") return;
  S.caustic = { ...invalidateTrainRecovery(S.caustic), declarationDraft: edit.draft };
  if (S.caustic.setupMode === "train") runTrainDiagnosis();
  rerender();
}

/**
 * Stage 5c: the card's sentences in the language just chosen.
 *
 * The gate's reasons, the contract's refusals and notes and the recovery
 * notices reach the card as rendered sentences. A language switch discards no
 * measurement work - no new diagnosis, no lost release, no lost adoption mark
 * - so they are rendered again from what they were rendered from: the gate's
 * reason codes, the contract prepared again (used only while R still names
 * it) and the head job's own warning items. Everything else on the card is
 * rendered from `Strings` at render time anyway.
 */
function relocalizeTrainResult(): void {
  const view = S.caustic.trainResult;
  const held = S.caustic.lastTrainRecovery;
  if (view === null) return;
  const decision = currentTrainDecision();
  let contractView: Partial<MeasurementTrainResultViewmodel> = {};
  const fit = S.caustic.fit;
  if (held !== null && fit !== null) {
    const ensemble = S.caustic.ensemble;
    const prepared = prepareTrainContract(fit, ensemble, held.train);
    const now = trainRecoveryIdentity(fit, ensemble, held.train.fingerprint, handedTrainContract(prepared));
    if (compareCampaignIdentity(held.identity, now) === "same") contractView = trainContractView(prepared);
  }
  const planeNotice = "CAUSTIC_SOURCE_AT_MEASUREMENT_PLANE";
  const notices =
    held === null
      ? view.recoveryWarnings
      : [
          ...held.warnings.map((item) => trainWarningLine(S.lang, item, view.probeMm ?? null, view.focalAdvice ?? null)),
          ...(view.recoveryWarnings ?? [])
            .filter((line) => line.code === planeNotice)
            .map((line) => ({ ...line, text: renderRecoveryWarningMessage(planeNotice, {}, S.lang) })),
        ];
  S.caustic = {
    ...S.caustic,
    trainResult: {
      ...view,
      ...contractView,
      blockedReason: decision !== null && decision.reasons.length > 0 ? trainReasonList(decision.reasons) : undefined,
      ...(notices !== undefined ? { recoveryWarnings: notices } : {}),
    },
  };
}

/**
 * Stage 5c: "Declare assumptions again". The archive no longer takes
 * precedence ("replace-explicitly"), the declarations start unconfirmed again
 * and result and release go; the fresh diagnosis asks for the declarations.
 */
function declareRecoveryAssumptionsAgain(): void {
  S.caustic = {
    ...invalidateTrainRecovery(S.caustic),
    contractMode: "replace-explicitly",
    declarationDraft: { ...INITIAL_RECOVERY_DECLARATION_DRAFT },
  };
  if (S.caustic.setupMode === "train") runTrainDiagnosis();
  rerender();
}
// [I5a] R07.2 end

// [I5a] R08.2 begin
/**
 * "Adopt back-calculated source" — the adoption that happens IN the card.
 *
 * It writes a complete, self-checked recovery record and the beam that record
 * released, together with the measurement archive the record is anchored to:
 * without that archive the recovered provenance would be an unverifiable claim
 * the next file read has to refuse. All three go into ONE project mutation, so
 * there is no state in which the beam is new and its record is not.
 *
 * Stage 5a (R08): R is asked again right before anything is built. A
 * back-calculation that no longer belongs to the fit, ensemble and archived
 * record on screen is refused by name and writes nothing to the project; it
 * goes whole, and the card states a fresh, unconfirmed diagnosis. The write
 * itself is the own checked adoption of the project-change contract (R05).
 *
 * Stage 5c: model and sampling are the ones of the prepared contract the
 * diagnosis was handed (held with the back-calculation); R has just confirmed
 * that the contract on screen is still that one. Once the record is written
 * it IS the archive, so the archive takes precedence again and the card shows
 * the declarations as archived.
 */
function adoptRecoveredSourceFromCard(): void {
  const T = strings(S.lang);
  const decision = currentTrainDecision();
  const recovery = S.caustic.lastTrainRecovery;
  if (decision === null || recovery === null) return;
  if (!trainRecoveryCurrent()) {
    refuseForeignTrainRecovery();
    return;
  }
  if (decision.source !== "allowed") {
    showCausticError(T.trainSourceRefusedNote(trainReasonList(decision.reasons)));
    return;
  }
  const fit = S.caustic.fit;
  const ensemble = S.caustic.ensemble;
  if (fit === null || ensemble === null) {
    showCausticError(T.trainSourceRefusedNote(trainReasonText("ensemble-not-supplied")));
    return;
  }
  const contract = recovery.contract;
  if (contract === null) {
    showCausticError(T.trainSourceRefusedNote(trainReasonText("sampling-declaration-missing")));
    return;
  }
  const archive: MeasuredSourceProjectSection = { schemaVersion: "1", ensemble, campaign: fit };
  const powerW = Number(S.caustic.powerW);
  const record = buildAdoptedRecoveryRecord({
    train: recovery.train,
    nominal: recovery.result.value,
    uncertainty: recovery.result.uncertainty,
    archive,
    model: contract.model,
    sampling: contract.sampling,
    ...(Number.isFinite(powerW) ? { powerW } : {}),
  });
  if (!record.ok) {
    // The validator's own complaint travels with the refusal: "it did not
    // verify" without saying what failed is not an answer anybody can act on.
    const detail = record.errors.length > 0 ? ` (${record.errors.join("; ")})` : "";
    showCausticError(`${T.trainSourceRefusedNote(trainReasonList(record.reasons))}${detail}`);
    return;
  }
  // Stage 5b: the pair was bound where it was built. The record builder ends
  // with the three-place binding of exactly this beam to exactly this section
  // and archive - the same question the importer asks - so an unbound pair has
  // already been refused above, where the operator can still act on it. Asking
  // again here would repeat the same check on the same inputs.
  const effects = setProject(
    (project) => {
      project.beam = record.beam as BeamInput;
      project.measuredSource = archive;
      project.sourceRecovery = record.section;
    },
    "own-adoption",
  );
  // The project now holds the back-calculated source, not a direct handoff.
  // Stage 5c: the written record is the archive now; an explicit replacement
  // is carried out, so the archive takes precedence again (and R below is held
  // against exactly that record).
  S.caustic = { ...S.caustic, contractMode: "prefer-archive" };
  let next: CausticTabState = { ...withoutCausticHandoffMarks(S.caustic), provenanceDetached: false };
  const own = ownTrainRecoveryAfterAdoption(recovery);
  if (own === null) next = invalidateTrainRecovery(next);
  else if (next.trainResult !== null) {
    // The beam now in the project stands at the source: a notice from an
    // earlier "use at the measurement plane" no longer describes it.
    const notices = next.trainResult.recoveryWarnings;
    next = {
      ...next,
      lastTrainRecovery: own,
      trainResult: {
        ...next.trainResult,
        adopted: true,
        contract: { origin: "archive", archive: "reused" },
        declarations: declarationsOfSection(record.section),
        contractNotes: [],
        contractReasons: [],
        offerDeclareAgain: false,
        ...(notices !== undefined
          ? { recoveryWarnings: notices.filter((line) => line.code !== "CAUSTIC_SOURCE_AT_MEASUREMENT_PLANE") }
          : {}),
      },
    };
  }
  S.caustic = { ...next, bundleNote: adoptionNote(effects, T.trainSourceAdoptedNote) };
  rerender();
}

/** A foreign R is not adopted: named refusal, nothing written, a fresh diagnosis in its place. */
function refuseForeignTrainRecovery(): void {
  dropForeignTrainRecovery();
  showCausticError(strings(S.lang).trainSourceRefusedNote(trainReasonText("recovery-foreign")));
}

/**
 * R08 decision - R after the card's own adoption. The record just written
 * carries the contract this R was computed with: same M, train, axes, model
 * status and reasons and sampling; only the evidence digest is formed afresh
 * by the package recipe (buildAdoptedRecoveryRecord). An adoption does not
 * invalidate itself, so R stays the card's own and is bound to that record:
 * every later check (release, adoption) holds it against the project's actual
 * record instead of the stamp it was diagnosed with. Any other difference
 * means the written record is not this R's; then R goes (null), never kept
 * under a record it was not computed for.
 */
function ownTrainRecoveryAfterAdoption(recovery: CausticTrainRecovery): CausticTrainRecovery | null {
  const fit = S.caustic.fit;
  if (fit === null || recovery.identity === null) return null;
  const ensemble = S.caustic.ensemble;
  const prepared = handedTrainContract(prepareTrainContract(fit, ensemble, recovery.train));
  const written = trainRecoveryIdentity(fit, ensemble, recovery.train.fingerprint, prepared);
  if (written === null) return null;
  const restamped = { ...recovery.identity, evidenceDigest: written.evidenceDigest };
  return compareCampaignIdentity(restamped, written) === "same" ? { ...recovery, identity: written, contract: prepared } : null;
}

/** An adoption's result note after the notices of what it overtook: result notes keep them. */
function adoptionNote(effects: CampaignTransitionEffects | null, note: string): string {
  return [...(effects?.notices ?? []).map(causticNoticeText), note].join(" ");
}

/**
 * "Use at the measurement plane" — a separate command with its own label, and
 * not a way around a model block.
 */
function adoptMeasuredSourceFromCard(): void {
  const T = strings(S.lang);
  // Stage 5a (R08): the gate below is the held diagnosis's verdict; a diagnosis
  // whose R no longer belongs is no verdict about what is on screen.
  if (S.caustic.lastTrainRecovery !== null && !trainRecoveryCurrent()) {
    refuseForeignTrainRecovery();
    return;
  }
  const decision = currentTrainDecision();
  if (decision !== null && decision.measured !== "allowed") {
    showCausticError(T.trainSourceRefusedNote(trainReasonList(decision.reasons)));
    return;
  }
  // One render after the project write, at the end: the write has planned the
  // propagation, and every render in between is time taken from what follows.
  const effects = applyCausticHandoff({ render: false });
  if (effects === null) return;
  if (!causticSourceAdoptedCurrent(S.caustic)) {
    rerender();
    return;
  }
  // The plane notice is a warning about WHERE this beam stands, not a failure:
  // it joins the card's notice list with its own severity.
  const planeNotice: RecoveryWarningLine = {
    code: "CAUSTIC_SOURCE_AT_MEASUREMENT_PLANE",
    severity: "warning",
    text: renderRecoveryWarningMessage("CAUSTIC_SOURCE_AT_MEASUREMENT_PLANE", {}, S.lang),
  };
  const viewmodel = S.caustic.trainResult;
  S.caustic = {
    ...S.caustic,
    ...(viewmodel !== null
      ? { trainResult: { ...viewmodel, recoveryWarnings: [...(viewmodel.recoveryWarnings ?? []), planeNotice] } }
      : {}),
    bundleNote: adoptionNote(effects, T.trainMeasuredAdoptedNote),
  };
  rerender();
}
// [I5a] R08.2 end

// [I5a] dep-prescription-hash begin
/** SHA-256 of the prescription text, in the hex form the train record expects. */
async function prescriptionSha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
// [I5a] dep-prescription-hash end

// [I5a] R17 begin
/**
 * Stage 5a (R17): the optic import is job T. It starts only on a free busy
 * (a refusal names the running job) and captures its basis before the first
 * wait: the fit and the wavelength the indices are computed for, the material
 * library and the train draft it writes into. After the decoding and after the
 * hash it goes on only under its own ticket and on that very basis; the
 * replacement rules move T's ticket for fit, wavelength and train changes, the
 * material library moves none and is compared here. Its success is the
 * "optic-commit" row: draft and recovery are replaced, observations and fit
 * with their jobs stay. Errors and the end carry T as their owner.
 */
type TrainOpticBasis = {
  fit: CausticCampaignFit | null;
  wavelengthUm: number | undefined;
  session: typeof S.imp.session;
  draft: MeasurementTrainFormDraft;
};

function trainOpticBasis(): TrainOpticBasis {
  const fit = S.caustic.fit;
  return {
    fit,
    // The campaign wavelength, so the stored refractive indices belong to the
    // measurement that is being back-calculated.
    wavelengthUm: fit !== null ? fit.wavelengthUm : Number(S.caustic.wavelengthUm) || undefined,
    session: S.imp.session,
    draft: S.caustic.trainDraft,
  };
}

/** Whether T still holds its ticket and its captured basis; one that lost only the basis gives busy back by name. */
function trainOpticContinues(owner: CampaignOwner, basis: TrainOpticBasis): boolean {
  if (!causticOwnerCurrent(owner)) return false;
  const now = trainOpticBasis();
  if (now.fit === basis.fit && now.wavelengthUm === basis.wavelengthUm && now.session === basis.session && now.draft === basis.draft) {
    return true;
  }
  endCausticJob(owner);
  S.caustic = { ...S.caustic, bundleNote: strings(S.lang).causticJobDiscarded("T", "optic-basis") };
  rerender();
  return false;
}

async function importTrainOpticFile(file: File): Promise<void> {
  const T = strings(S.lang);
  const owner = startCausticJob("T");
  if (owner === null) return;
  const basis = trainOpticBasis();
  const materials = [...BUILTIN_MATERIALS, ...basis.session];
  try {
    rerender();
    const text = await decodeImportFile(file);
    if (!trainOpticContinues(owner, basis)) return;
    // R-06 before anything else: a prescription that declares a cylindrical or
    // toroidal surface is turned away by name, because the sequential reader
    // would model it as a sphere it is not.
    const declared = declaredNonRotationalSurfaceTypes(text);
    if (declared.length > 0) {
      showCausticError(`${T.trainCylinderRefused} (${declared.join(", ")})`, owner);
      return;
    }
    const job = runHeadlessJob({ kind: "zmx-import", text, wavelengthUm: basis.wavelengthUm, materials });
    if (!job.ok || job.value.kind !== "zmx-import" || !job.value.result.ok) {
      const detail = job.ok && job.value.kind === "zmx-import" && !job.value.result.ok
        ? job.value.result.warnings.map((item) => item.message).join("; ")
        : job.ok
          ? ""
          : job.errors.join("; ");
      showCausticError(T.trainZmxRefused(detail), owner);
      return;
    }
    const stack = job.value.result.value as { surfaces: unknown[] };
    const sha = await prescriptionSha256Hex(text);
    if (!trainOpticContinues(owner, basis)) return;
    const { notices } = applyCausticTransition("optic-commit", { kind: "T", value: owner.ticket });
    const replaced = notices.length > 0 && S.caustic.bundleNote !== null ? `${S.caustic.bundleNote} ` : "";
    S.caustic = {
      ...S.caustic,
      trainDraft: {
        ...basis.draft,
        opticKind: "file",
        fileOpticName: file.name,
        fileOpticSurfaces: [...stack.surfaces],
        fileOpticZmxText: text,
        fileOpticPrescriptionSha: sha,
      },
      bundleNote: `${replaced}${T.trainZmxLoaded(file.name)}`,
    };
    endCausticJob(owner);
    runTrainDiagnosis();
    rerender();
  } catch (error) {
    showCausticError(T.trainZmxRefused(error instanceof Error ? error.message : String(error)), owner);
  }
}
// [I5a] R17 end

// [I5a] entry-train-optic begin
function pickTrainOpticFile(): void {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = ".zmx,.txt";
  input.addEventListener("change", () => {
    const file = input.files?.[0];
    if (file) void importTrainOpticFile(file);
  });
  input.click();
}
// [I5a] entry-train-optic end

// [I5a] dep-source-archive begin
/**
 * A `.json` project offered AS A SOURCE, packed into the shape the one
 * interpretation reads.
 *
 * The full project import stays the separate, explicitly named command; this
 * path assembles an archive body so `interpretCausticBundle` makes the decision
 * for both file kinds. Assembling an input is not interpreting one — a second
 * physical interpretation in the interface is forbidden, and there is none here.
 */
function openedProjectAsSourceArchive(
  text: string,
): { ok: true; opened: { manifest: unknown; files: Map<string, Uint8Array> } } | { ok: false; errors: string[] } {
  const parsed = parseProjectJson(text);
  if (!parsed.ok) return { ok: false, errors: parsed.errors };
  const encoder = new TextEncoder();
  const files = new Map<string, Uint8Array>();
  files.set("project.json", encoder.encode(serializeProject(parsed.value)));
  const section = parsed.value.sourceRecovery;
  if (section !== undefined && section !== null && typeof section === "object") {
    const validated = validateMeasurementTrain((section as { train?: unknown }).train);
    if (validated.ok) {
      const entry = createTrainBundleEntry(validated.value);
      files.set(entry.path, entry.data);
    }
  }
  return { ok: true, opened: { manifest: { version: "1", files: [] }, files } };
}

/** The project parser the interpretation is handed — the full API validator. */
function sourceProjectParser(json: unknown): ReturnType<typeof parseProjectJson> {
  return parseProjectJson(typeof json === "string" ? json : JSON.stringify(json));
}
// [I5a] dep-source-archive end

// [I5a] R18 begin
/**
 * Stage 5a (R18): the source import is job Q. It starts only on a free busy (a
 * refusal names the running job) and reads its file under that one ticket:
 * after the file read and after the archive read it goes on only while Q is
 * still current. Q decides against the project alone, and every project writer
 * moves Q's ticket (replacement table: a beamline edit or an own adoption, a
 * project import, a preset, and the rollback only under an import whose start
 * already replaced Q); so a current Q decides against exactly the project it
 * started on. The decision, both questions, every refusal, error and the end
 * carry Q, also for an interpretation handed over directly: only a current Q
 * writes, and it gives only its own busy back. Success is the "source" project
 * change: project source and record are replaced, P follows the new project,
 * observations and fit stay, a back-calculation whose record left goes.
 */
function failRecoverySource(owner: CampaignOwner, errs: string[]): void {
  if (!causticOwnerCurrent(owner)) return;
  S.caustic = { ...releaseBusy(S.caustic, owner), errs, bundleNote: null };
  rerender();
}

function applyRecoverySourceInterpretation(
  interpreted: InterpretCausticBundleResult,
  owner: CampaignOwner,
  options: { adoptMeasured?: boolean; wavelengthAcknowledged?: boolean } = {},
): void {
  if (!causticOwnerCurrent(owner)) return;
  const T = strings(S.lang);
  const application = applyBundleSourceToProject(
    interpreted,
    {
      beam: S.project.beam,
      beamline: S.project.beamline,
      measuredSource: S.project.measuredSource,
      sourceRecovery: S.project.sourceRecovery,
    },
    options,
  );
  if (application.status === "refused") {
    // Atomic: the refusal never reached a project assignment, so the beam and
    // the beamline are the ones that were on screen a moment ago.
    failRecoverySource(owner, [T.trainSourceRefusedNote(trainReasonList(application.reasons))]);
    return;
  }
  if (application.status === "confirm-measured") {
    const question = `${T.trainMeasuredChoiceQuestion}\n\n${T.trainLegacyBundleNote}\n${trainReasonList(application.reasons)}`;
    if (!window.confirm(question)) {
      failRecoverySource(owner, [T.trainSourceRefusedNote(trainReasonList(application.reasons))]);
      return;
    }
    applyRecoverySourceInterpretation(interpreted, owner, { ...options, adoptMeasured: true });
    return;
  }
  if (application.status === "explain-wavelength") {
    if (!window.confirm(`${T.trainWavelengthChangeNotice}\n\n${application.fromUm} µm → ${application.toUm} µm`)) {
      failRecoverySource(owner, [T.trainWavelengthChangeNotice]);
      return;
    }
    applyRecoverySourceInterpretation(interpreted, owner, { ...options, wavelengthAcknowledged: true });
    return;
  }
  const next = application.project;
  const { notices } = setProject(
    (project) => {
      project.beam = next.beam as BeamInput;
      project.measuredSource = next.measuredSource as ModeForgeProject["measuredSource"];
      project.sourceRecovery = next.sourceRecovery;
      // The beamline is deliberately NOT assigned: `next.beamline` IS the array
      // that is already in the project.
    },
    "source",
    { kind: "Q", value: owner.ticket },
  );
  const adopted = application.plane === "recovered" ? T.trainSourceAdoptedNote : T.trainMeasuredAdoptedNote;
  S.caustic = {
    ...S.caustic,
    errs: application.warnings.map((item) => trainWarningText(S.lang, item, null)),
    // The result note keeps the notices of what the adoption overtook.
    bundleNote: [...notices.map(causticNoticeText), adopted].join(" "),
  };
  endCausticJob(owner);
  S.tab = "beamline";
  rerender();
}

/**
 * Load a saved file AS A SOURCE into the beamline that is already on screen.
 *
 * Everything that can fail — reading, the archive, the project validator, the
 * train equivalence — fails BEFORE the one project assignment, so a rejected
 * file leaves the beam and the beamline exactly as they were.
 */
async function loadRecoverySourceFile(file: File): Promise<void> {
  const owner = startCausticJob("Q");
  if (owner === null) return;
  const T = strings(S.lang);
  try {
    rerender();
    if (/\.json$/i.test(file.name)) {
      const text = await file.text();
      if (!causticOwnerCurrent(owner)) return;
      const archive = openedProjectAsSourceArchive(text);
      if (!archive.ok) {
        failRecoverySource(owner, archive.errors.map((error) => `${T.projectJson}: ${error}`));
        return;
      }
      applyRecoverySourceInterpretation(
        interpretCausticBundle({ opened: archive.opened, mode: "beamline-source", parseProject: sourceProjectParser }),
        owner,
      );
      return;
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (!causticOwnerCurrent(owner)) return;
    const opened = await readCausticBundle(bytes);
    if (!causticOwnerCurrent(owner)) return;
    applyRecoverySourceInterpretation(
      interpretCausticBundle({ opened, mode: "beamline-source", parseProject: sourceProjectParser }),
      owner,
    );
  } catch (error) {
    // An overtaken Q's failure is nobody's error on screen any more.
    failRecoverySource(owner, [error instanceof Error ? error.message : String(error)]);
  }
}
// [I5a] R18 end

// [I5a] entry-source-file begin
function pickRecoverySourceFile(): void {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = ".mfbundle,.zip,.json";
  input.addEventListener("change", () => {
    const file = input.files?.[0];
    if (file) void loadRecoverySourceFile(file);
  });
  input.click();
}
// [I5a] entry-source-file end

/**
 * [I4b] "Load source from file", on the beamline tab.
 *
 * The end product of the plan needs a command that loads a saved campaign AS A
 * SOURCE — source only, into the beamline that is on screen — and
 * views/beamline.ts carries no control for it. This one row is the smallest
 * honest bridge until that view offers one; it is markup, not physics, and the
 * whole decision behind the button is `applyBundleSourceToProject`.
 */
function renderRecoverySourceCommand(T: Strings): string {
  return `<div class="wb-source-command" style="display:flex;justify-content:flex-end;padding:0 16px 6px;">
      <button type="button" class="btn-ghost" data-act="caustic-source-from-file">${T.trainLoadSourceFromFile}</button>
    </div>`;
}

// [I5a] R09.3 begin
/**
 * The measurement-train controls, which commit on `change` rather than on a
 * keystroke.
 *
 * They carry `data-act` instead of `data-k` because they are not project
 * fields: they feed a draft that packages/api validates. Committing on `change`
 * keeps a half-typed number from restarting the diagnosis mid-word, and it is
 * why the buttons of the same card are registered in `actions` while the
 * selects, radios and text fields are handled here.
 */
function handleTrainControlChange(target: HTMLInputElement | HTMLSelectElement): void {
  const act = target.dataset.act ?? "";
  if (act === "caustic-setup-mode") {
    if (target instanceof HTMLInputElement && !target.checked) return;
    const mode = target.value === "train" ? "train" : "direct";
    if (S.caustic.setupMode === mode) return;
    // Stage 5a: a setup commit is the "train-input" row - a waiting campaign or
    // optic import is overtaken, the recovery goes, A/O/F and their data stay.
    const { notices } = applyCausticTransition("train-input");
    setCausticSetupMode(mode);
    // The switch clears the note of the card it leaves; the notice of a job this commit replaced stays on screen.
    if (notices.length > 0) {
      noteCampaignNotices(notices);
      rerender();
    }
    return;
  }
  if (act === "caustic-train-review-confirm") {
    setTrainReviewConfirmed(target instanceof HTMLInputElement ? target.checked : false);
    return;
  }
  // Stage 5c: the three declaration controls are statements, not train input.
  // They are dispatched BEFORE the generic draft editor below, which would
  // otherwise read them as a changed measurement train.
  if ((Object.values(RECOVERY_DECLARATION_ACTS) as string[]).includes(act)) {
    commitRecoveryDeclaration(act, {
      checked: target instanceof HTMLInputElement ? target.checked : false,
      value: target.value,
    });
    return;
  }
  if (!act.startsWith("caustic-train-")) return;
  const T = strings(S.lang);
  const edit = applyTrainDraftEdit(S.caustic.trainDraft, act, target.dataset.field ?? "", target.value);
  if (edit.kind === "ignored") return;
  if (edit.kind === "refused") {
    showCausticError(edit.reason === "cylindrical-optic" ? T.trainCylinderRefused : trainReasonText(edit.reason));
    return;
  }
  // Stage 5a: the "train-input" row. A waiting optic import (its draft basis
  // moved) and a waiting campaign import are overtaken with their notice; the
  // recovery goes; acquisition, observation and fit keep running and keep their data.
  const { notices } = applyCausticTransition("train-input");
  const replaced = notices.length > 0 && S.caustic.bundleNote !== null ? `${S.caustic.bundleNote} ` : "";
  S.caustic = { ...S.caustic, trainDraft: edit.draft, bundleNote: `${replaced}${T.trainSetupChanged}` };
  runTrainDiagnosis();
  rerender();
}
// [I5a] R09.3 end

// [I5a] R01.3 begin
function abortCausticUi(): void {
  // Stage 5a, abort row: every current user job loses its ticket and its
  // runtime fields (with its named notice), the viewer closes, and P is reset
  // and re-synced for the project on screen. It runs before the worker abort,
  // so the notice does not depend on whether a request happened to be queued.
  // 1C-G/4: the Cancel button of the progress bar is this same action, so the
  // bar goes together with the busy flag.
  applyCausticTransition("abort");
  // R02: the worker's queue is refused, whatever owner is left lets go, V moves on.
  abortCausticWorker();
  S.caustic = { ...S.caustic, errs: ["AbortError"] };
  rerender();
}
// [I5a] R01.3 end

// ── image analyzer tab: upload, decode and analysis dispatch ──────────

// The decoded binary payload lives in module scope so page/channel changes
// can re-run the decode op without re-reading the file (the ImageTabState
// slice only stores UI metadata, never the pixels themselves).
let imageFileBytes: ArrayBuffer | null = null;

const IMAGE_MAX_FILE_BYTES = 128 * 1024 * 1024;

function isImageFileName(name: string): boolean {
  return /\.(tif|tiff|png)$/i.test(name);
}

function imageFileNameBase(): string {
  return (S.img.fileName || "image").replace(/\.[^.]+$/, "");
}

function showImageError(message: string): void {
  const drawMode = transitionImageDrawMode(S.img, S.img.bgMethod, "roi");
  S.img = { ...S.img, ...drawMode, busy: false, phase: null, loaded: false, activeBgRectIndex: null, errs: [message] };
  rerender();
}

function downloadTextFile(name: string, text: string, type: string): void {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function pickImageFile(): void {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = ".tif,.tiff,.png";
  input.addEventListener("change", () => {
    const file = input.files?.[0];
    if (file) void loadImageFile(file);
  });
  input.click();
}

function decodeChannel(value: string): ImageDecodeChannel | undefined {
  return value === "r" || value === "g" || value === "b" || value === "a" ? value : undefined;
}

function bumpImageJobGeneration(prev: typeof S.img): number {
  return prev.imageJobGeneration + 1;
}

function imageJobIsCurrent(generation: number): boolean {
  return S.img.imageJobGeneration === generation;
}

function parseDraftRect(x0: string, y0: string, width: string, height: string): OverlayRect | null {
  const rx0 = Number(x0);
  const ry0 = Number(y0);
  const rw = Number(width);
  const rh = Number(height);
  if (![rx0, ry0, rw, rh].every((value) => Number.isFinite(value))) return null;
  if (!(rw > 0 && rh > 0)) return null;
  return { x0: rx0, y0: ry0, width: rw, height: rh };
}

function fitRectToImage(rect: OverlayRect, imgW: number, imgH: number): OverlayRect | null {
  const exact = integerRoiRect(rect.x0, rect.y0, rect.width, rect.height, imgW, imgH);
  if (exact) return exact;
  return boundsRoiRect(rect.x0, rect.y0, rect.x0 + rect.width, rect.y0 + rect.height, imgW, imgH);
}

function sameRectFields(rect: OverlayRect, x0: string, y0: string, width: string, height: string): boolean {
  return String(rect.x0) === x0 && String(rect.y0) === y0 && String(rect.width) === width && String(rect.height) === height;
}

// Structural extraction from the API's DecodedImage: the v1 UI only needs
// width/height, the pixel array, the page count and the channel list.
function applyDecodedImage(
  prev: typeof S.img,
  decoded: unknown,
  fileName: string,
  mode: "new-file" | "redecode",
): void {
  const rec = (typeof decoded === "object" && decoded !== null ? decoded : {}) as Record<string, unknown>;
  const num = (value: unknown, fallback: number): number => {
    const n = Number(value);
    return Number.isFinite(n) ? n : fallback;
  };
  const width = Math.max(0, Math.round(num(rec.width ?? rec.nx, 0)));
  const height = Math.max(0, Math.round(num(rec.height ?? rec.ny, 0)));
  const rawPixels = (rec.pixels ?? rec.values ?? null) as ArrayLike<number> | null;
  const pixels = rawPixels ? toAnalysisFloat32(rawPixels) : new Float32Array(0);
  const decodedDtype = typeof rec.dtype === "string" ? rec.dtype : "";
  const pageCount = Math.max(1, Math.round(num(rec.pageCount, 1)));
  const rawChannels = Array.isArray(rec.channels) ? rec.channels.filter((c): c is string => typeof c === "string") : [];
  const channels = rawChannels.length > 0 ? rawChannels : ["gray"];
  const channel = channels.includes(prev.channel) ? prev.channel : channels[0];
  let next: typeof S.img = {
    ...prev,
    imageJobGeneration: bumpImageJobGeneration(prev),
    fileName,
    loaded: pixels.length > 0 && width > 0 && height > 0,
    busy: false,
    phase: null,
    width,
    height,
    decodedDtype,
    pageCount,
    channels,
    channel,
    result: null,
    render: pixels.length > 0 ? { kind: "raw", pixels } : null,
    errs: [],
    settingsNote: null,
  };

  if (mode === "new-file") {
    const drawMode = transitionImageDrawMode(prev, prev.bgMethod, "roi");
    next = {
      ...next,
      ...drawMode,
      roiMode: "full",
      roiX0: "",
      roiY0: "",
      roiW: "",
      roiH: "",
      bgRects: [],
      activeBgRectIndex: null,
      darkFrame: null,
      darkError: null,
      roiFitNote: null,
      roiClampNote: null,
      settingsNote: "reset",
    };
  } else {
    let adjusted = false;
    if (prev.roiMode === "rect") {
      const parsed = parseDraftRect(prev.roiX0, prev.roiY0, prev.roiW, prev.roiH);
      const fitted = parsed ? fitRectToImage(parsed, width, height) : null;
      if (!fitted) {
        next = { ...next, roiMode: "full", roiX0: "", roiY0: "", roiW: "", roiH: "" };
        adjusted = true;
      } else if (!sameRectFields(fitted, prev.roiX0, prev.roiY0, prev.roiW, prev.roiH)) {
        next = {
          ...next,
          roiX0: String(fitted.x0),
          roiY0: String(fitted.y0),
          roiW: String(fitted.width),
          roiH: String(fitted.height),
        };
        adjusted = true;
      }
    }

    const nextRects: OverlayRect[] = [];
    for (const rect of prev.bgRects) {
      const fitted = fitRectToImage(rect, width, height);
      if (!fitted) {
        adjusted = true;
        continue;
      }
      if (!sameOverlayRect(fitted, rect)) adjusted = true;
      nextRects.push(fitted);
    }
    const drawMode = transitionImageDrawMode(prev, prev.bgMethod, prev.drawTarget);
    const activeBgRectIndex = validActiveBgRectIndex(nextRects, prev.activeBgRectIndex);
    next = { ...next, ...drawMode, bgRects: nextRects, activeBgRectIndex };

    const darkDtypeChanged = prev.darkFrame !== null && prev.decodedDtype !== decodedDtype;
    if (prev.darkFrame && (prev.darkFrame.width !== width || prev.darkFrame.height !== height || darkDtypeChanged)) {
      next = { ...next, darkFrame: null, darkError: null };
      adjusted = true;
    }
    next = { ...next, settingsNote: darkDtypeChanged ? "dark-dtype-changed" : adjusted ? "adjusted" : null };
  }

  S.img = next;
  rerender();
}

async function loadImageFile(file: File): Promise<void> {
  S.img = { ...S.img, causticHandoff: null };
  if (!isImageFileName(file.name)) {
    showImageError(`Unsupported file “${file.name}” — the image analyzer accepts .tif, .tiff and .png files.`);
    return;
  }
  if (file.size > IMAGE_MAX_FILE_BYTES) {
    showImageError(`Image file “${file.name}” is too large (${file.size.toLocaleString()} bytes) — the limit is 128 MB.`);
    return;
  }
  const generation = bumpImageJobGeneration(S.img);
  const drawMode = transitionImageDrawMode(S.img, S.img.bgMethod, "roi");
  S.img = {
    ...S.img,
    ...drawMode,
    imageJobGeneration: generation,
    fileName: file.name,
    busy: true,
    phase: "decode",
    loaded: false,
    result: null,
    render: null,
    width: 0,
    height: 0,
    decodedDtype: "",
    activeBgRectIndex: null,
    darkFrame: null,
    darkError: null,
    errs: [],
    settingsNote: null,
  };
  rerender();
  try {
    const bytes = await file.arrayBuffer();
    if (!imageJobIsCurrent(generation)) return;
    imageFileBytes = bytes;
    const fileName = file.name;
    const response = await runImageJob({ op: "decode", fileBytes: imageFileBytes, fileName });
    if (!imageJobIsCurrent(generation)) return;
    if (response.op !== "decode") {
      showImageError("Unexpected image job result — retry the upload.");
      return;
    }
    if (!response.ok) {
      S.img = { ...S.img, busy: false, phase: null, loaded: false, errs: response.errors };
      rerender();
      return;
    }
    applyDecodedImage(S.img, response.result, fileName, "new-file");
  } catch (error) {
    if (!imageJobIsCurrent(generation)) return;
    showImageError(error instanceof Error ? error.message : String(error));
  }
}

// Page/channel changes re-run the decode op over the stored bytes. pageIndex
// is converted from the 1-based UI page number to a 0-based index before it
// reaches the API decoder.
async function reDecodeImage(): Promise<void> {
  const prev = S.img;
  if (!prev.loaded || prev.busy || imageFileBytes === null) return;
  const generation = bumpImageJobGeneration(prev);
  const pageNo = Number(prev.page);
  const channel = decodeChannel(prev.channel);
  S.img = { ...prev, imageJobGeneration: generation, busy: true, phase: "decode", result: null, errs: [] };
  rerender();
  try {
    const response = await runImageJob({
      op: "decode",
      fileBytes: imageFileBytes,
      fileName: prev.fileName,
      pageIndex: Number.isFinite(pageNo) && pageNo >= 1 ? Math.max(0, Math.round(pageNo) - 1) : undefined,
      ...(channel !== undefined ? { channel } : {}),
    });
    if (!imageJobIsCurrent(generation)) return;
    if (response.op !== "decode") {
      S.img = { ...S.img, busy: false, phase: null, errs: ["Unexpected image job result — retry the decode."] };
      rerender();
      return;
    }
    if (!response.ok) {
      S.img = { ...S.img, busy: false, phase: null, errs: response.errors };
      rerender();
      return;
    }
    applyDecodedImage(S.img, response.result, prev.fileName, "redecode");
  } catch (error) {
    if (!imageJobIsCurrent(generation)) return;
    S.img = { ...S.img, busy: false, phase: null, errs: [error instanceof Error ? error.message : String(error)] };
    rerender();
  }
}

// Dark-frame picker for the part-A background controls (S18e-C part B): same
// dynamic file-input pattern as pickImageFile, same 128 MB cap, and the same
// decode worker op (the decoder enforces the 4096x4096 pixel cap and answers
// malformed bytes with ok:false — those errors are surfaced into darkError).
// A dark frame must match the loaded image's pixel dimensions AND the
// original decoded dtype (uint8 vs uint16 stays blocked). On accept, pixels
// are converted with Float32Array.from — the same rounding as the main-image
// path (uint8/uint16 are exact in float32; uint32 above 2^24 is not) — and
// stored as dtype "float32" for the engine, which re-validates that dtype.
function pickDarkFrameFile(): void {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = ".tif,.tiff,.png";
  input.addEventListener("change", () => {
    const file = input.files?.[0];
    if (file) void loadDarkFrameFile(file);
  });
  input.click();
}

async function loadDarkFrameFile(file: File): Promise<void> {
  const before = S.img;
  const generation = bumpImageJobGeneration(before);
  S.img = { ...before, imageJobGeneration: generation };
  const failDecode = (detail: string[]): void => {
    if (!imageJobIsCurrent(generation)) return;
    S.img = { ...S.img, darkFrame: null, darkError: { kind: "decode", detail } };
    rerender();
  };
  if (!isImageFileName(file.name)) {
    failDecode([`Unsupported file “${file.name}” — dark frames accept .tif, .tiff and .png files.`]);
    return;
  }
  if (file.size > IMAGE_MAX_FILE_BYTES) {
    failDecode([`Dark frame file “${file.name}” is too large (${file.size.toLocaleString()} bytes) — the limit is 128 MB.`]);
    return;
  }
  try {
    const fileBytes = await file.arrayBuffer();
    if (!imageJobIsCurrent(generation)) return;
    const response = await runImageJob({ op: "decode", fileBytes, fileName: file.name });
    if (!imageJobIsCurrent(generation)) return;
    if (response.op !== "decode") {
      failDecode(["Unexpected image job result — retry the dark-frame load."]);
      return;
    }
    if (!response.ok) {
      failDecode(response.errors);
      return;
    }
    const decoded = response.result;
    if (decoded.width !== S.img.width || decoded.height !== S.img.height) {
      S.img = {
        ...S.img,
        darkFrame: null,
        darkError: {
          kind: "dimensions",
          darkWidth: decoded.width,
          darkHeight: decoded.height,
          imageWidth: S.img.width,
          imageHeight: S.img.height,
        },
      };
      rerender();
      return;
    }
    if (decoded.dtype !== S.img.decodedDtype) {
      S.img = {
        ...S.img,
        darkFrame: null,
        darkError: { kind: "dtype", darkDtype: decoded.dtype, imageDtype: S.img.decodedDtype },
      };
      rerender();
      return;
    }
    S.img = {
      ...S.img,
      darkFrame: {
        name: file.name,
        width: decoded.width,
        height: decoded.height,
        sourceDtype: decoded.dtype,
        dtype: "float32",
        pixels: toAnalysisFloat32(decoded.pixels),
      },
      darkError: null,
    };
    rerender();
  } catch (error) {
    failDecode([error instanceof Error ? error.message : String(error)]);
  }
}

function runImageAnalysis(): void {
  let prev = S.img;
  if (!prev.loaded || prev.busy || !prev.render || prev.render.pixels.length === 0) return;
  const image: Record<string, unknown> = {
    pixels: Array.from(prev.render.pixels),
    width: prev.width,
    height: prev.height,
    dtype: "float32",
  };
  const calX = Number(prev.calX);
  const calY = Number(prev.calY);
  if (Number.isFinite(calX) && calX > 0 && Number.isFinite(calY) && calY > 0) {
    image.calibration = { pixelPitchUmX: calX, pixelPitchUmY: calY };
  }
  // Background model from the part-A background controls (S18e-C part B): the
  // five methods map straight onto the engine's BackgroundConfig. The two
  // rect-based methods also feed the same rects into backgroundSigmaRects (the
  // documented sigma-reference cascade: user rects take precedence over the
  // ROI rim frame). An absent/invalid input (non-finite offset, missing dark
  // frame, empty rect list) leaves background unset, which the engine treats
  // as method "none".
  if (prev.bgMethod === "auto") {
    image.background = { method: "auto" };
  } else if (prev.bgMethod === "manual-offset") {
    const offset = Number(prev.bgOffset);
    if (Number.isFinite(offset)) image.background = { method: "manual-offset", offsetCounts: offset };
  } else if (prev.bgMethod === "dark-frame" && prev.darkFrame) {
    image.background = {
      method: "dark-frame",
      darkPixels: prev.darkFrame.pixels,
      darkWidth: prev.darkFrame.width,
      darkHeight: prev.darkFrame.height,
      darkDtype: prev.darkFrame.dtype,
    };
  } else if ((prev.bgMethod === "rect-median" || prev.bgMethod === "robust-plane") && prev.bgRects.length > 0) {
    image.background = { method: prev.bgMethod, rects: prev.bgRects };
    image.backgroundSigmaRects = prev.bgRects;
  }
  if (prev.roiMode === "auto") {
    image.roi = "auto";
  } else if (prev.roiMode === "rect") {
    const resolved = resolveTypedRoi(prev.roiX0, prev.roiY0, prev.roiW, prev.roiH, prev.width, prev.height);
    if (resolved.kind === "invalid" || resolved.kind === "incomplete") {
      S.img = { ...prev, busy: false, phase: null, errs: resolved.kind === "invalid" ? [strings(S.lang).imgRoiOutOfRange] : [] };
      rerender();
      return;
    }
    const rect = resolved.rect;
    if (resolved.kind === "clamped") prev = commitClampedRoi(prev, rect);
    image.roi = { x0: rect.x0, y0: rect.y0, width: rect.width, height: rect.height };
  }
  S.img = { ...prev, busy: true, phase: "analyze", result: null, errs: [] };
  const generation = prev.imageJobGeneration;
  rerender();
  void (async () => {
    try {
      const response = await runImageJob({ op: "analyze", image } as unknown as ImageWorkerJobInput);
      if (!imageJobIsCurrent(generation)) return;
      if (response.op !== "analyze") {
        S.img = { ...S.img, busy: false, phase: null, errs: ["Unexpected image job result — retry the analysis."] };
        rerender();
        return;
      }
      if (!response.ok) {
        S.img = { ...S.img, busy: false, phase: null, errs: response.errors };
        rerender();
        return;
      }
      S.img = { ...S.img, busy: false, phase: null, result: response.result, errs: [] };
      rerender();
    } catch (error) {
      if (!imageJobIsCurrent(generation)) return;
      S.img = { ...S.img, busy: false, phase: null, errs: [error instanceof Error ? error.message : String(error)] };
      rerender();
    }
  })();
}

// ── profile plot canvas (measured profile + released fit model) ───────────
//
// Display-only. Every number drawn here comes from packages/api: the
// measured samples and the crossing positions are released by the engine,
// the model curves are the released fit parameters re-evaluated along the
// same line (the math lives in views/image.ts, which stays DOM-free).
// Rendered on demand — one pass per render, for the selected profile only.

const PLOT2 = { W: 1180, H: 430, L: 88, R: 1160, T: 30, B: 366 };
const PROFILE_COLORS = {
  measured: "#5CE1A0",
  gauss: "#F2B33D",
  superGauss: "#6FA8F5",
  fwhm: "#8FD3FF",
  e2: "#A9B4C6",
  grid: "#1A212C",
  axis: "#2A3442",
  label: "#5C6675",
  text: "#E7ECF4",
};

// Same 1/2/5/10 tick ladder the beamline envelope plot uses. Returns 0 when
// no sane step exists (degenerate range); callers then skip the grid rather
// than looping forever on a zero or non-finite increment.
function niceTickStep(range: number, divisions: number): number {
  if (!(range > 0) || !Number.isFinite(range) || !(divisions > 0)) return 0;
  const raw = range / divisions;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const norm = raw / mag;
  const step = (norm >= 5 ? 10 : norm >= 2.5 ? 5 : norm >= 1.5 ? 2 : 1) * mag;
  return Number.isFinite(step) && step > 0 ? step : 0;
}

function finiteExtent(series: ReadonlyArray<ReadonlyArray<number> | null>): { lo: number; hi: number } | null {
  let lo = Number.POSITIVE_INFINITY;
  let hi = Number.NEGATIVE_INFINITY;
  for (const values of series) {
    if (!values) continue;
    for (const value of values) {
      if (!Number.isFinite(value)) continue;
      if (value < lo) lo = value;
      if (value > hi) hi = value;
    }
  }
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return null;
  if (hi === lo) return { lo: lo - 1, hi: hi + 1 };
  return { lo, hi };
}

function strokeProfileSeries(
  ctx: CanvasRenderingContext2D,
  positions: ReadonlyArray<number>,
  values: ReadonlyArray<number>,
  toX: (v: number) => number,
  toY: (v: number) => number,
  color: string,
  width: number,
  dash: number[],
): void {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.setLineDash(dash);
  ctx.beginPath();
  let open = false;
  for (let i = 0; i < values.length; i += 1) {
    const value = values[i];
    if (!Number.isFinite(value) || !Number.isFinite(positions[i])) {
      open = false;
      continue;
    }
    const x = toX(positions[i]);
    const y = toY(value);
    if (open) ctx.lineTo(x, y);
    else ctx.moveTo(x, y);
    open = true;
  }
  ctx.stroke();
  ctx.restore();
}

function drawProfileLegend(ctx: CanvasRenderingContext2D, items: Array<{ color: string; dash: number[]; label: string }>): void {
  if (items.length === 0) return;
  ctx.save();
  ctx.font = '500 17px "IBM Plex Mono", ui-monospace, monospace';
  ctx.textBaseline = "middle";
  const swatch = 26;
  const pad = 12;
  const rowH = 24;
  let textW = 0;
  for (const item of items) textW = Math.max(textW, ctx.measureText(item.label).width);
  const boxW = pad + swatch + pad * 0.7 + textW + pad;
  const boxH = pad * 0.6 + items.length * rowH + pad * 0.6;
  const x = PLOT2.R - boxW - 8;
  const y = PLOT2.T + 8;
  ctx.fillStyle = "rgba(7, 10, 15, 0.78)";
  ctx.strokeStyle = "rgba(31, 40, 51, 0.9)";
  ctx.lineWidth = 1;
  ctx.fillRect(x, y, boxW, boxH);
  ctx.strokeRect(x + 0.5, y + 0.5, boxW - 1, boxH - 1);
  items.forEach((item, i) => {
    const cy = y + pad * 0.6 + i * rowH + rowH / 2;
    ctx.strokeStyle = item.color;
    ctx.lineWidth = 2.4;
    ctx.setLineDash(item.dash);
    ctx.beginPath();
    ctx.moveTo(x + pad, cy);
    ctx.lineTo(x + pad + swatch, cy);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = PROFILE_COLORS.text;
    ctx.fillText(item.label, x + pad + swatch + pad * 0.7, cy);
  });
  ctx.restore();
}

function drawProfilePlot(canvas: HTMLCanvasElement | null, data: ProfilePlotData | null): void {
  if (!canvas) return;
  const T = strings(S.lang);
  if (canvas.width !== PLOT2.W || canvas.height !== PLOT2.H) {
    canvas.width = PLOT2.W;
    canvas.height = PLOT2.H;
  }
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.setLineDash([]);
  ctx.fillStyle = "#080c12";
  ctx.fillRect(0, 0, PLOT2.W, PLOT2.H);
  if (!data || data.positions.length < 2) {
    ctx.fillStyle = PROFILE_COLORS.label;
    ctx.font = '500 18px "IBM Plex Mono", ui-monospace, monospace';
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(T.imgProfileMissing, PLOT2.W / 2, PLOT2.H / 2);
    ctx.textAlign = "left";
    return;
  }

  const xLo = data.positions[0];
  const xHi = data.positions[data.positions.length - 1];
  const yExtent = finiteExtent([data.measured, data.gauss, data.superGauss]);
  if (!(xHi > xLo) || !yExtent) return;
  const yPad = (yExtent.hi - yExtent.lo) * 0.08;
  const yLo = yExtent.lo - yPad;
  const yHi = yExtent.hi + yPad;
  const toX = (v: number): number => PLOT2.L + ((v - xLo) / (xHi - xLo)) * (PLOT2.R - PLOT2.L);
  const toY = (v: number): number => PLOT2.B - ((v - yLo) / (yHi - yLo)) * (PLOT2.B - PLOT2.T);

  // grid + tick labels
  ctx.font = '400 17px "IBM Plex Mono", ui-monospace, monospace';
  ctx.strokeStyle = PROFILE_COLORS.grid;
  ctx.lineWidth = 1;
  ctx.fillStyle = PROFILE_COLORS.label;
  const xStep = niceTickStep(xHi - xLo, 8);
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  if (xStep > 0) {
    for (let v = Math.ceil(xLo / xStep) * xStep; v <= xHi + xStep * 1e-6; v += xStep) {
      const x = toX(v);
      ctx.beginPath();
      ctx.moveTo(x, PLOT2.T);
      ctx.lineTo(x, PLOT2.B);
      ctx.stroke();
      ctx.fillText(sig(v, 4), x, PLOT2.B + 8);
    }
  }
  const yStep = niceTickStep(yHi - yLo, 5);
  ctx.textAlign = "right";
  ctx.textBaseline = "middle";
  if (yStep > 0) {
    for (let v = Math.ceil(yLo / yStep) * yStep; v <= yHi + yStep * 1e-6; v += yStep) {
      const y = toY(v);
      ctx.beginPath();
      ctx.moveTo(PLOT2.L, y);
      ctx.lineTo(PLOT2.R, y);
      ctx.stroke();
      ctx.fillText(sig(v, 4), PLOT2.L - 10, y);
    }
  }
  if (yLo < 0 && yHi > 0) {
    ctx.save();
    ctx.strokeStyle = PROFILE_COLORS.axis;
    ctx.setLineDash([2, 4]);
    ctx.beginPath();
    ctx.moveTo(PLOT2.L, toY(0));
    ctx.lineTo(PLOT2.R, toY(0));
    ctx.stroke();
    ctx.restore();
  }

  // width crossings released by the engine
  for (const marker of data.markers) {
    if (marker.position < xLo || marker.position > xHi) continue;
    ctx.save();
    ctx.strokeStyle = marker.kind === "fwhm" ? PROFILE_COLORS.fwhm : PROFILE_COLORS.e2;
    ctx.lineWidth = 1.5;
    ctx.setLineDash(marker.kind === "fwhm" ? [7, 5] : [2, 5]);
    const x = toX(marker.position);
    ctx.beginPath();
    ctx.moveTo(x, PLOT2.T);
    ctx.lineTo(x, PLOT2.B);
    ctx.stroke();
    ctx.restore();
  }

  // Draw order: measured data underneath, then the models on top. The
  // super-Gauss goes before the Gauss so the primary model stays readable
  // when the two coincide (which they do on a Gaussian beam, n -> 1).
  strokeProfileSeries(ctx, data.positions, data.measured, toX, toY, PROFILE_COLORS.measured, 2.6, []);
  if (data.superGauss) {
    strokeProfileSeries(ctx, data.positions, data.superGauss, toX, toY, PROFILE_COLORS.superGauss, 1.8, [2, 6]);
  }
  if (data.gauss) strokeProfileSeries(ctx, data.positions, data.gauss, toX, toY, PROFILE_COLORS.gauss, 2.2, [9, 5]);

  // frame, captions, legend
  ctx.strokeStyle = PROFILE_COLORS.axis;
  ctx.lineWidth = 1.2;
  ctx.strokeRect(PLOT2.L + 0.5, PLOT2.T + 0.5, PLOT2.R - PLOT2.L - 1, PLOT2.B - PLOT2.T - 1);
  ctx.fillStyle = PROFILE_COLORS.label;
  ctx.font = '500 17px "IBM Plex Mono", ui-monospace, monospace';
  ctx.textAlign = "right";
  ctx.textBaseline = "alphabetic";
  ctx.fillText(data.unit === "um" ? T.imgProfilePositionUm : T.imgProfilePositionPx, PLOT2.R, PLOT2.H - 12);
  ctx.textAlign = "left";
  ctx.fillText(T.imgProfileIntensity, 12, 20);
  ctx.fillStyle = PROFILE_COLORS.text;
  ctx.font = '600 18px "Space Grotesk", sans-serif';
  ctx.fillText(profileLabel(T, data.key), PLOT2.L + 12, PLOT2.T + 26);

  const legend: Array<{ color: string; dash: number[]; label: string }> = [
    { color: PROFILE_COLORS.measured, dash: [], label: T.imgProfileMeasured },
  ];
  if (data.gauss) legend.push({ color: PROFILE_COLORS.gauss, dash: [9, 5], label: T.imgProfileGaussModel });
  if (data.superGauss) legend.push({ color: PROFILE_COLORS.superGauss, dash: [2, 6], label: T.imgProfileSuperModel });
  if (data.markers.some((m) => m.kind === "fwhm")) {
    legend.push({ color: PROFILE_COLORS.fwhm, dash: [7, 5], label: T.imgProfileFwhmMark });
  }
  if (data.markers.some((m) => m.kind === "e2")) {
    legend.push({ color: PROFILE_COLORS.e2, dash: [2, 5], label: T.imgProfileE2Mark });
  }
  drawProfileLegend(ctx, legend);
}

// The profile-residual lane deliberately uses the same selected profile and
// colors as the plot above it. It has no independent empty state: its canvas
// is omitted by the view when neither released model curve is available.
function drawProfileResidualPlot(
  canvas: HTMLCanvasElement | null,
  data: ReturnType<typeof buildProfileResidualPlotData>,
): void {
  if (!canvas || !data) return;
  const T = strings(S.lang);
  if (canvas.width !== PLOT2.W || canvas.height !== PLOT2.H) {
    canvas.width = PLOT2.W;
    canvas.height = PLOT2.H;
  }
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.setLineDash([]);
  ctx.fillStyle = "#080c12";
  ctx.fillRect(0, 0, PLOT2.W, PLOT2.H);
  if (data.positions.length < 2) return;
  const xLo = data.positions[0];
  const xHi = data.positions[data.positions.length - 1];
  const extent = finiteExtent([data.gauss, data.superGauss]);
  if (!(xHi > xLo) || !extent) return;
  const rawLo = Math.min(0, extent.lo);
  const rawHi = Math.max(0, extent.hi);
  const pad = Math.max(1e-12, (rawHi - rawLo) * 0.08);
  const yLo = rawLo - pad;
  const yHi = rawHi + pad;
  const toX = (value: number): number => PLOT2.L + ((value - xLo) / (xHi - xLo)) * (PLOT2.R - PLOT2.L);
  const toY = (value: number): number => PLOT2.B - ((value - yLo) / (yHi - yLo)) * (PLOT2.B - PLOT2.T);

  ctx.font = '400 17px "IBM Plex Mono", ui-monospace, monospace';
  ctx.strokeStyle = PROFILE_COLORS.grid;
  ctx.lineWidth = 1;
  ctx.fillStyle = PROFILE_COLORS.label;
  ctx.textAlign = "right";
  ctx.textBaseline = "middle";
  const yStep = niceTickStep(yHi - yLo, 5);
  if (yStep > 0) {
    for (let value = Math.ceil(yLo / yStep) * yStep; value <= yHi + yStep * 1e-6; value += yStep) {
      const y = toY(value);
      ctx.beginPath();
      ctx.moveTo(PLOT2.L, y);
      ctx.lineTo(PLOT2.R, y);
      ctx.stroke();
      ctx.fillText(sig(value, 4), PLOT2.L - 10, y);
    }
  }
  ctx.save();
  ctx.strokeStyle = PROFILE_COLORS.axis;
  ctx.setLineDash([2, 4]);
  ctx.beginPath();
  ctx.moveTo(PLOT2.L, toY(0));
  ctx.lineTo(PLOT2.R, toY(0));
  ctx.stroke();
  ctx.restore();
  if (data.superGauss) strokeProfileSeries(ctx, data.positions, data.superGauss, toX, toY, PROFILE_COLORS.superGauss, 1.8, [2, 6]);
  if (data.gauss) strokeProfileSeries(ctx, data.positions, data.gauss, toX, toY, PROFILE_COLORS.gauss, 2.2, [9, 5]);
  ctx.strokeStyle = PROFILE_COLORS.axis;
  ctx.lineWidth = 1.2;
  ctx.strokeRect(PLOT2.L + 0.5, PLOT2.T + 0.5, PLOT2.R - PLOT2.L - 1, PLOT2.B - PLOT2.T - 1);
  ctx.fillStyle = PROFILE_COLORS.label;
  ctx.font = '500 17px "IBM Plex Mono", ui-monospace, monospace';
  ctx.textAlign = "right";
  ctx.textBaseline = "alphabetic";
  ctx.fillText(data.unit === "um" ? T.imgProfilePositionUm : T.imgProfilePositionPx, PLOT2.R, PLOT2.H - 12);
  ctx.textAlign = "left";
  ctx.fillText(T.imgProfileResidualIntensity, 12, 20);
  const legend: Array<{ color: string; dash: number[]; label: string }> = [];
  if (data.gauss) legend.push({ color: PROFILE_COLORS.gauss, dash: [9, 5], label: T.imgProfileGaussModel });
  if (data.superGauss) legend.push({ color: PROFILE_COLORS.superGauss, dash: [2, 6], label: T.imgProfileSuperModel });
  drawProfileLegend(ctx, legend);
}

function paintCausticThumb(canvas: HTMLCanvasElement, rowId: string): void {
  const row = S.caustic.rows.find((entry) => entry.id === rowId);
  if (!row) return;
  const cached =
    causticFrameRenderCache.get(row.sourceFileId, row.pageIndex, "thumbnail") ??
    causticFrameRenderCache.get(row.sourceFileId, row.pageIndex, "raw");
  const pixels = causticRenderViewPixels(cached, S.caustic.viewerShowCorrected);
  const button = canvas.closest(".cviewer-thumb");
  if (!cached || !pixels) {
    canvas.width = 64;
    canvas.height = 64;
    const ctx = canvas.getContext("2d");
    if (ctx) {
      ctx.fillStyle = "#070a0f";
      ctx.fillRect(0, 0, 64, 64);
    }
    button?.classList.add("is-pending");
    if (button instanceof HTMLElement) button.title = strings(S.lang).causticViewerThumbPending;
    return;
  }
  button?.classList.remove("is-pending");
  if (button instanceof HTMLElement) button.removeAttribute("title");
  paintGrayPreview({
    canvas,
    pixels,
    width: cached.width,
    height: cached.height,
    view: fullView(cached.width, cached.height),
    colorMap: resolveColorMap(S.caustic.viewerColorMap),
    layout: "thumb",
  });
}

function drawCausticViewerCanvases(): void {
  if (!S.caustic.viewerOpen || !S.caustic.viewerRowId) return;
  const row = S.caustic.rows.find((entry) => entry.id === S.caustic.viewerRowId);
  const observation = row ? S.caustic.observations[row.id] : undefined;
  if (!row) return;
  causticFrameRenderCache.pin(row.sourceFileId, row.pageIndex, "raw");
  const canvas = document.querySelector<HTMLCanvasElement>("#caustic-frame-canvas");
  const overlayCanvas = document.querySelector<HTMLCanvasElement>("#caustic-frame-overlay");
  const cached = causticFrameRenderCache.get(row.sourceFileId, row.pageIndex, "raw");
  const pixels = causticRenderViewPixels(cached, S.caustic.viewerShowCorrected);
  if (canvas && cached && pixels) {
    const overlay = causticFrameOverlayWithBackgroundRects(
      observation,
      cached.background?.referenceRects,
      S.caustic.viewerShowBgRects,
    );
    const view = previewImageDisplayView(cached.width, cached.height, overlay, {
      previewView: S.caustic.viewerPreviewView,
    });
    const T = strings(S.lang);
    const hi = finitePixelMax(cached.pixels);
    const level = cached.background?.levelCounts;
    paintGrayPreview({
      canvas,
      pixels,
      width: cached.width,
      height: cached.height,
      view,
      colorMap: resolveColorMap(S.caustic.viewerColorMap),
      overlay,
      overlayCanvas,
      stretch: { lo: 0, hi },
      colorBar: {
        ids: {
          wrap: "#caustic-frame-colorbar",
          strip: "#caustic-frame-colorbar-canvas",
          ticks: "#caustic-frame-colorbar-ticks",
        },
        unit: T.imgCountsUnit,
        marker:
          level !== undefined && Number.isFinite(level)
            ? { value: level, label: T.causticViewerColorBarBackground(fmtInt(level)) }
            : undefined,
      },
      overlayOpts: {
        roiHandles: false,
        legend: analyzerOverlayLegend(T),
        offViewBgChevrons: true,
      },
    });
  }
  for (const thumb of document.querySelectorAll<HTMLCanvasElement>("canvas[data-thumb-row]")) {
    const id = thumb.dataset.thumbRow;
    if (id) paintCausticThumb(thumb, id);
  }
  observeCausticThumbStrip();
}

// [I5a] dep-viewer-lookup begin
function viewerFileForRow(row: { sourceFileId: string }): File | undefined {
  return causticFiles.get(row.sourceFileId);
}

function causticViewerCentroidPx(rowId: string): { x: number; y: number } | undefined {
  const observation = S.caustic.observations[rowId];
  if (!observation) return undefined;
  return labCentroidToPx(
    observation.lab.centroidXmm,
    observation.lab.centroidYmm,
    observation.calibration,
    observation.mapping,
  ) ?? undefined;
}

function causticViewerHasCachedView(sourceFileId: string, pageIndex: number, kind: "raw" | "thumbnail"): boolean {
  const entry = causticFrameRenderCache.get(sourceFileId, pageIndex, kind);
  if (!entry) return false;
  return causticRenderViewPixels(entry, S.caustic.viewerShowCorrected) !== null;
}
// [I5a] dep-viewer-lookup end

// [I5a] inv-viewer-thumbs begin
async function loadCausticThumbnail(rowId: string, token: number): Promise<void> {
  if (!S.caustic.viewerOpen || S.caustic.busy || token !== causticViewerGeneration) return;
  const row = S.caustic.rows.find((entry) => entry.id === rowId);
  if (!row) return;
  if (causticViewerHasCachedView(row.sourceFileId, row.pageIndex, "thumbnail")) {
    const thumb = document.querySelector<HTMLCanvasElement>(`canvas[data-thumb-row="${CSS.escape(rowId)}"]`);
    if (thumb) paintCausticThumb(thumb, rowId);
    return;
  }
  const file = viewerFileForRow(row);
  if (!file) return;
  const needsBytes = causticPostedSourceId !== row.sourceFileId;
  const fileBytes = needsBytes ? await file.arrayBuffer() : undefined;
  if (!S.caustic.viewerOpen || S.caustic.busy || token !== causticViewerGeneration) return;
  const result = await runCausticJob({
    op: "render",
    sourceFileId: row.sourceFileId,
    fileBytes,
    pageIndex: row.pageIndex,
    render: "thumbnail",
    background: causticObserveBackground(S.caustic.backgroundMethod),
    centroidPx: causticViewerCentroidPx(row.id),
  });
  if (token !== causticViewerGeneration) return;
  if (needsBytes) causticPostedSourceId = row.sourceFileId;
  if (result.op === "render" && result.ok) {
    causticFrameRenderCache.putFrameRender(row.sourceFileId, row.pageIndex, result.render);
    const thumb = document.querySelector<HTMLCanvasElement>(`canvas[data-thumb-row="${CSS.escape(rowId)}"]`);
    if (thumb) paintCausticThumb(thumb, rowId);
  }
}

function observeCausticThumbStrip(): void {
  const strip = document.querySelector(".cviewer-strip");
  if (!strip || typeof IntersectionObserver === "undefined") return;
  if (causticThumbObserver) causticThumbObserver.disconnect();
  const token = causticViewerGeneration;
  causticThumbObserver = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const canvas = entry.target as HTMLCanvasElement;
        const id = canvas.dataset.thumbRow;
        if (id) void loadCausticThumbnail(id, token);
      }
    },
    { root: strip, rootMargin: "48px", threshold: 0.01 },
  );
  for (const canvas of strip.querySelectorAll<HTMLCanvasElement>("canvas[data-thumb-row]")) {
    causticThumbObserver.observe(canvas);
  }
}

async function prefetchCausticThumbnails(centerId: string, token: number): Promise<void> {
  const order = observedViewerOrder(S.caustic.rows, S.caustic.observations);
  const center = order.indexOf(centerId);
  const neighborIds: string[] = [];
  if (center >= 0) {
    for (let delta = 1; delta <= 2; delta += 1) {
      if (center - delta >= 0) neighborIds.push(order[center - delta]);
      if (center + delta < order.length) neighborIds.push(order[center + delta]);
    }
  }
  const rest: string[] = [];
  const stripGroup = viewerStripGroups(S.caustic.rows, S.caustic.observations).find((group) => group.rowIds.includes(centerId));
  if (stripGroup) {
    for (const id of stripGroup.rowIds) {
      if (id !== centerId && !neighborIds.includes(id)) rest.push(id);
    }
  }
  const queue = [...neighborIds, ...rest];
  for (const id of queue) {
    if (!S.caustic.viewerOpen || S.caustic.busy || token !== causticViewerGeneration) return;
    const row = S.caustic.rows.find((entry) => entry.id === id);
    if (!row) continue;
    if (causticViewerHasCachedView(row.sourceFileId, row.pageIndex, "thumbnail")) continue;
    const file = viewerFileForRow(row);
    if (!file) continue;
    const needsBytes = causticPostedSourceId !== row.sourceFileId;
    const fileBytes = needsBytes ? await file.arrayBuffer() : undefined;
    if (!S.caustic.viewerOpen || S.caustic.busy || token !== causticViewerGeneration) return;
    const result = await runCausticJob({
      op: "render",
      sourceFileId: row.sourceFileId,
      fileBytes,
      pageIndex: row.pageIndex,
      render: "thumbnail",
      background: causticObserveBackground(S.caustic.backgroundMethod),
      centroidPx: causticViewerCentroidPx(id),
    });
    if (token !== causticViewerGeneration) return;
    if (needsBytes) causticPostedSourceId = row.sourceFileId;
    if (result.op === "render" && result.ok) {
      causticFrameRenderCache.putFrameRender(row.sourceFileId, row.pageIndex, result.render);
      const thumb = document.querySelector<HTMLCanvasElement>(`canvas[data-thumb-row="${CSS.escape(id)}"]`);
      if (thumb) paintCausticThumb(thumb, id);
    }
  }
}
// [I5a] inv-viewer-thumbs end

// [I5a] inv-viewer-frame begin
async function ensureCausticFrameRender(id: string): Promise<void> {
  const row = S.caustic.rows.find((entry) => entry.id === id);
  if (!row) return;
  const file = viewerFileForRow(row);
  if (!file) {
    S.caustic = { ...S.caustic, viewerErrs: [strings(S.lang).causticFileMissing], viewerPhase: "idle" };
    rerender();
    return;
  }
  causticViewerGeneration += 1;
  const token = causticViewerGeneration;
  const cached = causticViewerHasCachedView(row.sourceFileId, row.pageIndex, "raw");
  if (!cached) {
    S.caustic = { ...S.caustic, viewerPhase: "render", viewerErrs: [] };
    rerender();
    const needsBytes = causticPostedSourceId !== row.sourceFileId;
    const fileBytes = needsBytes ? await file.arrayBuffer() : undefined;
    if (token !== causticViewerGeneration) return;
    const result = await runCausticJob({
      op: "render",
      sourceFileId: row.sourceFileId,
      fileBytes,
      pageIndex: row.pageIndex,
      render: "raw",
      background: causticObserveBackground(S.caustic.backgroundMethod),
      centroidPx: causticViewerCentroidPx(id),
    });
    if (token !== causticViewerGeneration) return;
    if (needsBytes) causticPostedSourceId = row.sourceFileId;
    if (result.op !== "render" || !result.ok) {
      S.caustic = {
        ...S.caustic,
        viewerPhase: "idle",
        viewerErrs: result.op === "render" ? result.errors : ["unexpected caustic render result"],
      };
      rerender();
      return;
    }
    causticFrameRenderCache.putFrameRender(row.sourceFileId, row.pageIndex, result.render);
  }
  if (token !== causticViewerGeneration) return;
  causticFrameRenderCache.pin(row.sourceFileId, row.pageIndex, "raw");
  S.caustic = { ...S.caustic, viewerPhase: "idle", viewerErrs: [] };
  rerender();
  if (!S.caustic.busy) void prefetchCausticThumbnails(id, token);
}

function openCausticViewerRow(id: string): void {
  if (S.caustic.busy) return;
  const row = S.caustic.rows.find((entry) => entry.id === id);
  if (!row) return;
  if (!causticFiles.has(row.sourceFileId)) return;
  S.caustic = {
    ...S.caustic,
    selectedRowId: id,
    viewerRowId: id,
    viewerOpen: true,
    viewerErrs: [],
  };
  skipScrollRestoreOnce = true;
  pendingScrollSelector = ".cviewer";
  void ensureCausticFrameRender(id);
}
// [I5a] inv-viewer-frame end

// [I5a] R21 begin
/**
 * Stage 5a (R21, L5): the handoff of one frame to the image analyzer. Row,
 * observation, pitch, colour choice and camera statements are taken - as the
 * finished patch - before the first wait. A campaign change while the frame
 * loads mixes nothing newer in: the handoff completes with exactly the values
 * the frame had when it was handed over. Completing is the honest end here,
 * not a discard: the handoff is a copy the operator asked for, it writes only
 * the image tab and grants or adopts nothing in the campaign, and its values
 * belong together - the frame, its observation and the statements it was
 * observed under.
 *
 * Only the handoff that asked last may complete, and only onto the image it
 * loaded itself: after each wait it checks its handoff generation and that the
 * image tab still shows what its own image job decoded. An older handoff, or
 * one whose image a drop or a file pick in the analyzer replaced meanwhile,
 * writes no patch and starts no re-decode or analysis.
 */
let causticAnalyzerHandoff = 0;

/**
 * Whether `handoff` is still the latest handoff and the image tab shows what the
 * image job that stamped `job` decoded. The loader and the re-decoder stamp
 * `imageJobGeneration` synchronously when they start, only the still current
 * job adopts its decode, and that adoption moves the generation once more; any
 * image job started meanwhile (another handoff, a drop, a file pick, a dark
 * frame) moved it on or left the tab busy or unloaded.
 */
function analyzerShowsHandoffImage(handoff: number, job: number): boolean {
  return handoff === causticAnalyzerHandoff && S.img.loaded && !S.img.busy && S.img.imageJobGeneration === job + 1;
}

async function openCausticFrameInAnalyzer(id: string): Promise<void> {
  const row = S.caustic.rows.find((entry) => entry.id === id);
  const observation = row ? S.caustic.observations[row.id] : undefined;
  if (!row || !observation) return;
  const file = viewerFileForRow(row);
  if (!file) {
    showCausticError(strings(S.lang).causticFileMissing);
    return;
  }
  const pageIndex = row.pageIndex;
  const patch = imageTabPatchFromCausticFrame({
    pageIndex,
    pitchX: S.caustic.pitchX,
    pitchY: S.caustic.pitchY,
    roi: observation.roi.rect,
    d4SigmaXmm: observation.widths.d4SigmaXmm,
    d4SigmaYmm: observation.widths.d4SigmaYmm,
    colorMap: S.caustic.viewerColorMap,
    handoff: {
      cameraLutKnown: S.caustic.cameraLutKnown,
      detectorLinearityConfirmed: S.caustic.detectorLinearityConfirmed,
      flatFieldStatus: S.caustic.flatFieldStatus,
      zMm: observation.zMm,
      planeStatus: effectivePlaneStatus(observation),
    },
  });
  causticAnalyzerHandoff += 1;
  const handoff = causticAnalyzerHandoff;
  S.tab = "image";
  const loading = loadImageFile(file);
  const loadJob = S.img.imageJobGeneration;
  await loading;
  if (file.size > IMAGE_MAX_FILE_BYTES || !analyzerShowsHandoffImage(handoff, loadJob)) return;
  S.img = { ...S.img, ...patch };
  if (pageIndex !== 0) {
    const redecoding = reDecodeImage();
    const redecodeJob = S.img.imageJobGeneration;
    await redecoding;
    if (!analyzerShowsHandoffImage(handoff, redecodeJob)) return;
  }
  runImageAnalysis();
}
// [I5a] R21 end

function drawFieldCanvases(): void {
  if (S.tab === "caustic") {
    drawCausticViewerCanvases();
    return;
  }
  if (S.tab === "image") {
    const imgState = S.img;
    drawRawImage(document.querySelector<HTMLCanvasElement>("#img-canvas"), imgState.render?.pixels, imgState.width, imgState.height);
    drawResidualImage(document.querySelector<HTMLCanvasElement>("#img-residual"));
    drawResidualImage(document.querySelector<HTMLCanvasElement>("#img-residual-super"), "superGauss");
    drawProfilePlot(
      document.querySelector<HTMLCanvasElement>("#img-profile-canvas"),
      buildProfilePlotData(imgState.result, imgState.profileKey),
    );
    drawProfileResidualPlot(
      document.querySelector<HTMLCanvasElement>("#img-profile-residual-canvas"),
      buildProfileResidualPlotData(imgState.result, imgState.profileKey),
    );
    return;
  }
  if (S.tab !== "field") return;
  if (S.fld.mode === "beamline") {
    const res = S.fld.resB;
    if (!res || res.probes.length === 0) return;
    drawImage(document.querySelector<HTMLCanvasElement>("#field-canvas-in"), res.probes[0].image);
    drawImage(document.querySelector<HTMLCanvasElement>("#field-canvas-out"), res.probes.at(-1)?.image);
    return;
  }
  if (!S.fld.res) return;
  drawImage(document.querySelector<HTMLCanvasElement>("#field-canvas-in"), S.fld.res.inputImage);
  drawImage(document.querySelector<HTMLCanvasElement>("#field-canvas-out"), S.fld.res.outputImage);
}

// ── project mutation helpers (ported from the design source) ──

// [I5a] R05.1 begin
/**
 * Stage 5a (R05): the project changes a writer makes, told apart here.
 *
 *  - "beamline" (the default of every editor): a pure beamline or beam edit.
 *    Observations, fit and recovery stay. As a project commit it overtakes a
 *    waiting import and source import (replacement table, beamline row).
 *  - "source": the project source and its record were replaced (source
 *    import). Observations and fit stay; the handoff marks go, because what
 *    the tab handed over is no longer what the project holds.
 *  - "own-adoption": the tab's own checked adoption (R08). It overtakes a
 *    waiting import like every project commit and invalidates nothing of its
 *    own; the adoption binds the held back-calculation to its record itself.
 * A project import and a preset replace the whole project: switchProject.
 *
 * Whenever the archived recovery record changes, a back-calculation whose R
 * no longer belongs to what is on screen goes. `by` is the ticket of a job
 * committing its own result, which the commit must not overtake. F-01: every
 * change ends in the propagation sync, which plans a run only when the
 * propagation input actually changed. The effects are returned so a result
 * note can keep the notices of what the change overtook.
 */
type CausticProjectChange = "beamline" | "source" | "own-adoption";

function setProject(
  mutator: (p: ModeForgeProject) => void,
  change: CausticProjectChange = "beamline",
  by: CampaignTicket | null = null,
): CampaignTransitionEffects {
  const previous = S.project;
  const next = mutateProject(previous, mutator);
  S.project = next.project;
  if (next.provenanceDetached) S.caustic = { ...S.caustic, provenanceDetached: true, envelope: null };
  if (change === "source") S.caustic = withoutCausticHandoffMarks(S.caustic);
  if (change !== "own-adoption" && S.caustic.lastTrainRecovery !== null && sourceRecoveryChanged(previous, S.project)) {
    dropForeignTrainRecovery();
  }
  return applyCausticTransition(change === "source" ? "source-commit" : "beamline", by);
}

/** Whether the archived recovery record differs; the project is JSON, so its text decides. */
function sourceRecoveryChanged(before: ModeForgeProject, after: ModeForgeProject): boolean {
  return JSON.stringify(before.sourceRecovery ?? null) !== JSON.stringify(after.sourceRecovery ?? null);
}

/**
 * A back-calculation whose R no longer belongs to the fit, ensemble and
 * archived record on screen goes whole; an open card states a fresh,
 * unconfirmed diagnosis for what is on screen (as R07 does for a release).
 */
function dropForeignTrainRecovery(): boolean {
  if (S.caustic.lastTrainRecovery === null || trainRecoveryCurrent()) return false;
  S.caustic = invalidateTrainRecovery(S.caustic);
  if (S.caustic.setupMode === "train") runTrainDiagnosis();
  return true;
}

/** The marks that say which adoption the project holds; they go once the project's source is not the tab's. */
function withoutCausticHandoffMarks(state: CausticTabState): CausticTabState {
  const view = state.trainResult;
  return {
    ...state,
    adoptedFit: null,
    adoptedEnsemble: null,
    handoffNote: false,
    ...(view !== null && view.adopted ? { trainResult: { ...view, adopted: false } } : {}),
  };
}

/**
 * Stage 5a (R05): a project import or a preset replaces the whole project.
 * Every job goes with its named notice, the viewer closes and P is reset and
 * synchronised for the new project (replacement table, project import and
 * preset row); the handoff marks and a detached-provenance note of the old
 * project go.
 *
 * An import is a complete project and speaks for the measurement as well: its
 * archive becomes the campaign on screen, or - without one - the campaign is
 * emptied, and the note says which. A preset is a beamline template that
 * states nothing about a measurement: the campaign stays, so its fit can still
 * be adopted into the new beamline, and only a back-calculation whose archived
 * record left with the old project goes.
 */
function switchProject(project: ModeForgeProject, kind: "import" | "preset"): void {
  const previous = S.project;
  const campaign = S.caustic;
  S.project = project;
  const effects = applyCausticTransition(kind === "import" ? "project-import" : "preset");
  S.caustic = { ...withoutCausticHandoffMarks(S.caustic), provenanceDetached: false };
  if (kind === "preset") {
    if (S.caustic.lastTrainRecovery !== null && sourceRecoveryChanged(previous, project)) dropForeignTrainRecovery();
    return;
  }
  // parseProjectJson has checked the archive (validateMeasuredSource) before it reaches this point.
  const archive = (project.measuredSource ?? null) as MeasuredSourceProjectSection | null;
  const T = strings(S.lang);
  const note =
    archive !== null ? T.causticProjectArchiveAdopted : causticCampaignHeldData(campaign) ? T.causticProjectCampaignCleared : null;
  const notes = [...effects.notices.map(causticNoticeText), ...(note === null ? [] : [note])];
  S.caustic = { ...campaignFromProjectArchive(S.caustic, archive), bundleNote: notes.length > 0 ? notes.join(" ") : null };
  // A kept train card belongs to a new M now: it asks for a new diagnosis, unconfirmed.
  if (S.caustic.setupMode === "train") runTrainDiagnosis();
}

function causticCampaignHeldData(state: CausticTabState): boolean {
  return (
    state.files.length > 0 ||
    state.rows.length > 0 ||
    Object.keys(state.observations).length > 0 ||
    state.fit !== null ||
    state.ensemble !== null ||
    state.lastTrainRecovery !== null
  );
}

/**
 * The campaign an imported project brings: its archived fit and ensemble as
 * one pair, or nothing. Tickets, runtime owners and the envelope were decided
 * by the transition and the propagation sync, and viewer and panel preferences
 * are no campaign data; everything else starts fresh - no file, row,
 * calibration entry, confirmation or back-calculation of the previous
 * campaign. Train draft and setup mode stay only with the same known campaign
 * C; a new or unknown one starts with a fresh draft and "direct".
 */
function campaignFromProjectArchive(state: CausticTabState, archive: MeasuredSourceProjectSection | null): CausticTabState {
  const fresh = initialCausticTabState();
  const fit = archive?.campaign ?? null;
  const keepDraft = trainDraftDecision(state.trainDraftCampaign, fit) === "keep";
  return {
    ...fresh,
    tickets: state.tickets,
    busy: state.busy,
    phase: state.phase,
    busyOwner: state.busyOwner,
    progress: state.progress,
    progressOwner: state.progressOwner,
    envelope: state.envelope,
    viewerPreviewView: state.viewerPreviewView,
    viewerColorMap: state.viewerColorMap,
    viewerShowCorrected: state.viewerShowCorrected,
    viewerShowBgRects: state.viewerShowBgRects,
    aperturePanelOpen: state.aperturePanelOpen,
    flowHintDismissed: state.flowHintDismissed,
    fit,
    ensemble: archive?.ensemble ?? null,
    setupMode: keepDraft ? state.setupMode : fresh.setupMode,
    trainDraft: keepDraft ? state.trainDraft : fresh.trainDraft,
    trainDraftCampaign: campaignIdentityC(fit),
  };
}
// [I5a] R05.1 end

function nextId(prefix: string): string {
  const ids = new Set(S.project.beamline.map((c) => c.id));
  let n = 1;
  while (ids.has(`${prefix}${n}`)) n += 1;
  return `${prefix}${n}`;
}

function addComponent(component: BeamlineComponent): void {
  setProject((p) => p.beamline.push(component));
  S.selId = component.id;
}

function selected(): BeamlineComponent | null {
  return S.project.beamline.find((c) => c.id === S.selId) ?? null;
}

function mutateSelected(mutator: (c: BeamlineComponent, p: ModeForgeProject) => void): void {
  const selId = S.selId;
  setProject((p) => {
    const c = p.beamline.find((x) => x.id === selId);
    if (c) mutator(c, p);
  });
}

// Set the absolute z position of a component by adjusting (or inserting)
// the free-space element in front of it. Layout editing only — no physics.
function setComponentPosition(id: string | null, newZ: number): void {
  if (id === null || !Number.isFinite(newZ) || newZ < 0) return;
  setProject((p) => {
    const i = p.beamline.findIndex((c) => c.id === id);
    if (i < 0) return;
    let startZ = 0;
    for (let k = 0; k < i; k += 1) {
      startZ += componentLengthMm(p.beamline[k]);
    }
    const prev = i > 0 ? p.beamline[i - 1] : null;
    if (prev && prev.kind === "free-space") {
      const prevStart = startZ - prev.lengthMm;
      const newLen = newZ - prevStart;
      if (newLen > 1e-9) prev.lengthMm = newLen;
    } else {
      const delta = newZ - startZ;
      if (delta > 1e-9) p.beamline.splice(i, 0, { id: nextId("drift-"), kind: "free-space", lengthMm: delta });
    }
  });
}

function moveSel(dir: number): void {
  const selId = S.selId;
  setProject((p) => {
    const i = p.beamline.findIndex((c) => c.id === selId);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= p.beamline.length) return;
    const [c] = p.beamline.splice(i, 1);
    p.beamline.splice(j, 0, c);
  });
}

function switchKind(kind: "gaussian" | "elliptical-gaussian" | "moment"): void {
  if (S.project.beam.kind === kind) return;
  setProject((p) => {
    const beam = p.beam as Record<string, number | string | undefined>;
    const wl = p.beam.wavelengthUm;
    const power = p.beam.powerW;
    const w =
      (beam.waistRadiusMm as number | undefined) ??
      (beam.waistRadiusXmm as number | undefined) ??
      (beam.d4SigmaDiameterXmm !== undefined ? (beam.d4SigmaDiameterXmm as number) / 2 : 0.5);
    const z = (beam.waistPositionMm as number | undefined) ?? (beam.waistPositionXmm as number | undefined) ?? 0;
    if (kind === "gaussian") p.beam = { kind, wavelengthUm: wl, waistRadiusMm: w, waistPositionMm: z, powerW: power };
    if (kind === "elliptical-gaussian")
      p.beam = { kind, wavelengthUm: wl, waistRadiusXmm: w, waistRadiusYmm: w, waistPositionXmm: z, waistPositionYmm: z, powerW: power };
    if (kind === "moment") p.beam = { kind, wavelengthUm: wl, d4SigmaDiameterXmm: w * 2, waistPositionXmm: z, m2x: 1.3, powerW: power };
    if (power === undefined) delete p.beam.powerW;
  });
  S.drafts = {};
}

function applyModeM2(): void {
  const h = S.modeHelper;
  try {
    if (h.type === "HG") {
      const r = hermiteGaussianM2({ kind: "HG", m: Number(h.p1), n: Number(h.p2), waistRadiusMm: 1 });
      setProject((p) => {
        if (p.beam.kind === "gaussian") p.beam.m2 = Math.max(r.m2x, r.m2y);
        else if (p.beam.kind === "elliptical-gaussian") {
          p.beam.m2x = r.m2x;
          p.beam.m2y = r.m2y;
        } else {
          p.beam.m2x = r.m2x;
          p.beam.m2y = r.m2y;
        }
      });
    } else {
      const r = laguerreGaussianM2({ kind: "LG", p: Number(h.p1), l: Number(h.p2), waistRadiusMm: 1 });
      setProject((p) => {
        if (p.beam.kind === "gaussian") p.beam.m2 = r;
        else if (p.beam.kind === "elliptical-gaussian") {
          p.beam.m2x = r;
          p.beam.m2y = r;
        } else {
          p.beam.m2x = r;
          p.beam.m2y = r;
        }
      });
    }
    S.drafts = {};
  } catch {
    /* invalid order — helper text already shows it */
  }
}

// ── project JSON modal ────────────────────────────────────

function downloadProject(): void {
  const blob = new Blob([serializeProject(exportProject())], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "beamline.modeforge.json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/**
 * The project an imported file becomes (Plan R-03).
 *
 * The field list used to be spelled out at the assignment inside
 * `applyImport`, and it fell behind the project contract: `sourceRecovery` was
 * parsed and fully validated by the API and then dropped on the floor, so an
 * imported file silently lost the very section its own recovered provenance
 * points at — and the export written afterwards no longer parsed. Enumerating
 * the fields ONCE keeps the bundle path on the same rule and lets the import
 * test execute this source instead of a copy of it.
 *
 * `pulses` and `display` stay out on purpose: they live in the interface state
 * (S.pulseOn/S.pulseDraft, S.widthBasis) and `exportProject` writes them back
 * from there; carrying a stale copy here would export pulses the operator has
 * switched off.
 */
// [I2b] imported-project-state begin
export function importedProjectState(parsed: ModeForgeProject): ModeForgeProject {
  return {
    version: "0.1",
    beam: parsed.beam,
    beamline: parsed.beamline,
    measuredSource: parsed.measuredSource,
    sourceRecovery: parsed.sourceRecovery,
  };
}
// [I2b] imported-project-state end

// [I5a] R05.2 begin
/**
 * The JSON project import. Stage 5a (R05): a full project switch - every job
 * goes with its notice, P is reset and synchronised, and the imported
 * measurement archive becomes the campaign, or the campaign is emptied when
 * the project brings none (switchProject).
 */
function applyImport(): void {
  const parsed = parseProjectJson(S.importDraft);
  if (!parsed.ok) {
    S.importErrors = parsed.errors;
    rerender();
    return;
  }
  const project = parsed.value;
  switchProject(importedProjectState(project), "import");
  S.importErrors = [];
  S.modal = null;
  S.selId = null;
  S.drafts = {};
  if (project.display?.widthBasis) S.widthBasis = project.display.widthBasis;
  if (project.pulses) {
    S.pulseOn = true;
    S.pulseMode = project.pulses.pulseEnergyJ !== undefined ? "energy" : "avg";
    S.pulseDraft = {
      averagePowerW: project.pulses.averagePowerW ?? 1,
      repetitionRateHz: project.pulses.repetitionRateHz ?? 1000,
      pulseEnergyJ: project.pulses.pulseEnergyJ ?? 0.001,
      durationFwhmS: project.pulses.durationFwhmS,
      shape: project.pulses.shape,
    };
  } else {
    S.pulseOn = false;
  }
  rerender();
}
// [I5a] R05.2 end

// ── tool runs (all through packages/api runHeadlessJob) ──

/**
 * U-84: every one of these fields used to be checked for an empty string and
 * then pushed through `Number(...)` unguarded. A German decimal comma ("1,5")
 * became NaN, travelled into the result and was printed verbatim as "NaNmm"
 * next to correctly guarded siblings in the same line. The run now stops with
 * a visible message that names the field and the text it could not read —
 * no substituted value, no silent fallback.
 */
function invalidOptimizerFields(T: Strings): string[] {
  const o = S.opt;
  const fields: { label: string; raw: string }[] = [
    { label: T.targetPlane, raw: o.targetZ },
    { label: T.radiusAtTarget, raw: o.targetRadius },
    { label: T.targetWaistR, raw: o.targetWaistRadius },
    { label: T.targetWaistZ, raw: o.targetWaistZ },
    { label: T.minSep, raw: o.minSep },
    { label: T.apMarginMin, raw: o.marginMin },
    { label: T.maxResults, raw: o.maxResults },
  ];
  if (o.sensOn) {
    fields.push({ label: T.sensShift, raw: o.sensShift }, { label: T.sensF, raw: o.sensFocal }, { label: T.sensM2, raw: o.sensM2 });
  }
  return fields
    .filter((field) => field.raw.trim() !== "" && !Number.isFinite(Number(field.raw)))
    .map((field) => T.optInvalidNumber({ label: field.label, raw: field.raw.trim() }));
}

function runOptimizer(): void {
  const o = S.opt;
  const invalid = invalidOptimizerFields(strings(S.lang));
  if (invalid.length > 0) {
    S.optBusy = false;
    S.optResult = null;
    S.optErrors = invalid;
    rerender();
    return;
  }
  const lenses = o.lenses
    .filter((l) => l.id && Number.isFinite(Number(l.f)) && Number(l.f) !== 0)
    .map((l) => ({ id: l.id, focalLengthMm: Number(l.f), apertureRadiusMm: l.ap.trim() === "" ? undefined : Number(l.ap) }));
  const search: Record<string, number | number[]> = {
    lens1Zmm: rangeArray(o.l1From, o.l1To, o.l1Step),
    lens2Zmm: rangeArray(o.l2From, o.l2To, o.l2Step),
    targetZmm: Number(o.targetZ),
    maxResults: Number(o.maxResults) || 8,
  };
  if (o.targetRadius.trim() !== "") search.targetRadiusMm = Number(o.targetRadius);
  if (o.targetWaistRadius.trim() !== "") search.targetWaistRadiusMm = Number(o.targetWaistRadius);
  if (o.targetWaistZ.trim() !== "") search.targetWaistZmm = Number(o.targetWaistZ);
  if (o.minSep.trim() !== "") search.minSeparationMm = Number(o.minSep);
  if (o.marginMin.trim() !== "") search.apertureMarginMin = Number(o.marginMin);
  if (o.sensOn) {
    if (o.sensShift.trim() !== "") search.sensitivityShiftMm = Number(o.sensShift);
    if (o.sensFocal.trim() !== "") search.sensitivityFocalLengthMm = Number(o.sensFocal);
    if (o.sensM2.trim() !== "") search.sensitivityM2Delta = Number(o.sensM2);
  }
  const jobInput = {
    kind: "two-lens-optimizer" as const,
    input: {
      version: "0.1" as const,
      beam: S.project.beam,
      lenses,
      search,
      pulse: o.usePulse && S.pulseOn ? currentProjectInput(S).pulses : undefined,
    },
  };
  S.optBusy = true;
  S.optResult = null;
  S.optErrors = [];
  rerender();
  setTimeout(() => {
    const job = runHeadlessJob(jobInput as Parameters<typeof runHeadlessJob>[0]);
    S.optBusy = false;
    if (!job.ok) {
      S.optErrors = job.errors;
    } else if (job.value.kind === "two-lens-optimizer") {
      S.optResult = job.value.result;
      S.optSel = 1;
    }
    rerender();
  }, 30);
}

function sampleZmx(kind: "ok" | "unknown"): string {
  if (kind === "unknown") {
    return "! Cemented doublet with an uncommon glass\nSURF 0\n  RADIUS 62.75\n  DISZ 4.0\n  GLAS S-LAH64\n  DIAM 12.7\nSURF 1\n  RADIUS -45.71\n  DISZ 2.5\n  GLAS N-SF11\n  DIAM 12.7\nSURF 2\n  RADIUS -128.23\n  DISZ 0\n  DIAM 12.7\n";
  }
  return "! Plano-convex singlet, N-BK7 (f ≈ 50 mm)\nSURF 0\n  RADIUS 25.8\n  DISZ 5.3\n  GLAS N-BK7\n  DIAM 12.7\nSURF 1\n  RADIUS INFINITY\n  DISZ 0\n  DIAM 12.7\n";
}

function sampleAgf(): string {
  return "! Minimal AGF demo catalog\nNM S-LAH64\nCD 1.83021453 0.0090482329 0.29056381 0.0330756689 1.28544024 89.3675501\nNM N-SF11\nCD 1.73759695 0.013188707 0.313747346 0.0623068142 1.89878101 155.23629\nNM MYSTERY-K5\n";
}

function sampleCsv(): string {
  return "# z_mm   w_1e2_radius_mm\n0    0.1409\n10   0.1275\n20   0.1189\n30   0.1118\n40   0.1102\n50   0.1125\n60   0.1180\n70   0.1283\n80   0.1402\n90   0.1560\n100  0.1709\n";
}

function runZmx(): void {
  const materials = [...BUILTIN_MATERIALS, ...S.imp.session];
  const job = runHeadlessJob({
    kind: "zmx-import",
    text: S.imp.zmxText,
    wavelengthUm: Number(S.imp.lambda) || undefined,
    materials,
  });
  S.imp.zmx = job.ok && job.value.kind === "zmx-import" ? { ok: true, value: job.value, errors: [] } : { ok: false, errors: job.ok ? [] : job.errors };
  rerender();
}

function runAgf(): void {
  const job = runHeadlessJob({ kind: "agf-import", text: S.imp.agfText });
  S.imp.agf = job.ok && job.value.kind === "agf-import" ? { ok: true, value: job.value, errors: [] } : { ok: false, errors: job.ok ? [] : job.errors };
  rerender();
}

function addImportedLens(): void {
  const job = S.imp.zmx;
  if (!job?.ok || !job.value.result.ok) return;
  const stack = job.value.result.value as { surfaces: Array<{ radiusMm: number | "Infinity"; thicknessAfterMm: number; materialAfter: string; refractiveIndexAfter: number; apertureRadiusMm?: number }> };
  const sf = stack.surfaces;
  if (!(sf.length === 2 && sf[0].materialAfter.toUpperCase() !== "AIR" && sf[0].thicknessAfterMm > 0 && sf[1].materialAfter.toUpperCase() === "AIR")) return;
  setProject((p) =>
    p.beamline.push({
      id: nextId("ZMX"),
      kind: "thick-lens",
      radius1Mm: sf[0].radiusMm,
      radius2Mm: sf[1].radiusMm,
      thicknessMm: sf[0].thicknessAfterMm,
      refractiveIndex: sf[0].refractiveIndexAfter,
      apertureRadiusMm: sf[0].apertureRadiusMm,
    }),
  );
  S.tab = "beamline";
  rerender();
}

function addImportedStack(): void {
  const job = S.imp.zmx;
  if (!job?.ok || !job.value.result.ok) return;
  const stack = job.value.result.value as {
    name?: string;
    surfaces: Array<{
      radiusMm: number | "Infinity";
      thicknessAfterMm: number;
      materialAfter: string;
      refractiveIndexAfter: number;
      apertureRadiusMm?: number;
    }>;
  };
  if (stack.surfaces.length < 2) return;
  // beamline embedding policy: the stack exits into air with no trailing gap —
  // any trailing DISZ from the prescription belongs to a following free-space
  const surfaces = stack.surfaces.map((surface, index, all) => ({
    radiusMm: surface.radiusMm,
    thicknessAfterMm: index === all.length - 1 ? 0 : surface.thicknessAfterMm,
    refractiveIndexAfter: index === all.length - 1 ? 1 : surface.refractiveIndexAfter,
    apertureRadiusMm: surface.apertureRadiusMm,
    materialAfter: surface.materialAfter,
  }));
  setProject((p) => p.beamline.push({ id: nextId("ZMX"), kind: "surface-stack", name: stack.name, surfaces }));
  S.tab = "beamline";
  rerender();
}

function runFit(): void {
  const parsed = parseBeamWidthMeasurementsCsv(S.fit.csv, S.fit.basis);
  if (!parsed.ok) {
    S.fit.res = null;
    S.fit.meas = null;
    S.fit.errs = parsed.errors;
    rerender();
    return;
  }
  const job = runHeadlessJob({ kind: "measured-beam-fit", wavelengthUm: Number(S.fit.lambda), measurements: parsed.value });
  if (!job.ok) {
    S.fit.res = null;
    S.fit.meas = parsed.value;
    S.fit.errs = job.errors;
  } else if (job.value.kind === "measured-beam-fit") {
    S.fit.res = job.value.result;
    S.fit.meas = parsed.value;
    S.fit.errs = [];
  }
  rerender();
}

function applyFitAsBeam(): void {
  const res = S.fit.res;
  if (!res?.ok || res.waistRadiusMm === undefined || res.waistPositionMm === undefined) return;
  setProject((p) => {
    p.beam = {
      kind: "gaussian",
      wavelengthUm: Number(S.fit.lambda),
      waistRadiusMm: res.waistRadiusMm as number,
      waistPositionMm: res.waistPositionMm as number,
      m2: Math.max(1, res.m2 ?? 1),
      powerW: p.beam.powerW,
    };
    if (p.beam.powerW === undefined) delete p.beam.powerW;
  });
  S.tab = "beamline";
  S.drafts = {};
  rerender();
}

function fieldSourceMode(): { kind: "HG"; m: number; n: number } | { kind: "LG"; p: number; l: number } | undefined {
  const f = S.fld;
  const clampOrder = (v: string): number => Math.max(0, Math.min(12, Math.round(Number(v) || 0)));
  if (f.srcMode === "hg") return { kind: "HG", m: clampOrder(f.mp1), n: clampOrder(f.mp2) };
  if (f.srcMode === "lg") {
    const l = Math.max(-12, Math.min(12, Math.round(Number(f.mp2) || 0)));
    return { kind: "LG", p: clampOrder(f.mp1), l };
  }
  return undefined;
}

function runField(): void {
  const f = S.fld;
  const n = Math.max(8, Math.min(256, Math.round(Number(f.n)) || 48));
  const input: {
    gaussian: { nx: number; ny: number; dxMm: number; dyMm: number; wavelengthUm: number; waistRadiusMm: number };
    distanceMm: number;
    method: "fresnel" | "angular-spectrum";
    samplingBeamRadiusMm: number;
    apertureRadiusMm?: number;
    mode?: ReturnType<typeof fieldSourceMode>;
  } = {
    gaussian: { nx: n, ny: n, dxMm: Number(f.dx), dyMm: Number(f.dx), wavelengthUm: Number(f.lambda), waistRadiusMm: Number(f.waist) },
    distanceMm: Number(f.dist),
    method: f.method,
    samplingBeamRadiusMm: Number(f.waist),
    mode: fieldSourceMode(),
  };
  if (f.apOn) input.apertureRadiusMm = Number(f.ap);
  S.fld = { ...f, busy: true, errs: [], progress: null };
  rerender();
  dispatchFieldJob({ kind: "field-fresnel", input });
}

function probeTargetZ(): number {
  const sim = computeSim(S);
  const totalLen = sim.canonical?.zGridMm.at(-1) ?? 0;
  return S.fld.bz.trim() === "" ? totalLen : Number(S.fld.bz);
}

function runFieldBeamline(): void {
  const f = S.fld;
  const zProbe = probeTargetZ();
  if (!Number.isFinite(zProbe) || zProbe < 0) {
    S.fld = { ...f, resB: null, errs: ["evaluation plane z must be a finite number >= 0"] };
    rerender();
    return;
  }
  const n = Math.max(8, Math.min(256, Math.round(Number(f.n)) || 48));
  S.fld = { ...f, busy: true, errs: [], progress: null };
  rerender();
  dispatchFieldJob({
    kind: "field-beamline",
    input: {
      beamline: { version: "0.1", beam: S.project.beam, components: S.project.beamline },
      grid: { nx: n, ny: n, dxMm: Number(f.dx), dyMm: Number(f.dx) },
      method: f.method,
      includePlanes: true,
      probesZmm: [0, zProbe],
      surfacePhase: f.sp,
      sourceMode: fieldSourceMode(),
    },
  });
}

// AUTO dx: size the grid so it holds the largest analytic envelope radius seen
// anywhere up to the evaluation plane (display-only lookup in the densified
// core result — the UI computes no physics).
function autoDxFromEnvelope(): void {
  const sim = computeSim(S);
  const dense = sim.dense;
  if (!dense || dense.zGridMm.length === 0) return;
  const zProbe = probeTargetZ();
  const limit = Number.isFinite(zProbe) ? zProbe : dense.zGridMm.at(-1) ?? 0;
  let maxR = 0;
  dense.zGridMm.forEach((z, i) => {
    if (z <= limit + 1e-9) {
      maxR = Math.max(maxR, dense.envelope.radiusXmm[i] ?? 0, dense.envelope.radiusYmm?.[i] ?? 0);
    }
  });
  if (maxR <= 0) maxR = Math.max(...dense.envelope.radiusXmm, 0.1);
  const n = Math.max(8, Math.min(256, Math.round(Number(S.fld.n)) || 48));
  S.fld = { ...S.fld, dx: sigRaw((6 * maxR) / n, 3) };
  rerender();
}

function syncFieldFromBeam(): void {
  const f = S.fld;
  const beam = S.project.beam;
  const w0 = projectBeamW0();
  const n = Math.max(8, Math.min(256, Math.round(Number(f.n)) || 48));
  const dx = (6 * w0) / n;
  S.fld = { ...f, lambda: String(beam.wavelengthUm), waist: sigRaw(w0, 4), dx: sigRaw(dx, 3), res: null, errs: [] };
  rerender();
}

// ── click actions ─────────────────────────────────────────

const actions: Record<string, (arg: string) => void> = {
  // [I5a] act-tab-lang begin
  tab: (arg) => {
    S.tab = arg as typeof S.tab;
    rerender();
  },
  lang: (arg) => {
    saveLang(arg as Lang);
    S.lang = arg as Lang;
    S.drafts = {};
    // Stage 5c: the card's rendered sentences follow the language; its work stays.
    relocalizeTrainResult();
    rerender();
  },
  // [I5a] act-tab-lang end
  // [I5a] R05.3 begin
  preset: (arg) => {
    const preset = PRESETS.find((p) => p.id === arg);
    if (!preset) return;
    S.presetId = preset.id;
    // Stage 5a (R05): the project switch of an import - jobs go with their
    // notice, P is reset and synchronised; a preset states no measurement, so
    // the campaign stays.
    switchProject(preset.make(), "preset");
    S.pulseOn = preset.pulseOn;
    S.selId = null;
    S.drafts = {};
    rerender();
  },
  // [I5a] R05.3 end
  kind: (arg) => {
    switchKind(arg as "gaussian" | "elliptical-gaussian" | "moment");
    rerender();
  },
  "mode-type": (arg) => {
    S.modeHelper = { ...S.modeHelper, type: arg as "HG" | "LG" };
    rerender();
  },
  "apply-m2": () => {
    applyModeM2();
    rerender();
  },
  "pulse-toggle": () => {
    S.pulseOn = !S.pulseOn;
    rerender();
  },
  "pulse-mode": (arg) => {
    S.pulseMode = arg as "energy" | "avg";
    rerender();
  },
  "open-export": () => {
    S.modal = "json";
    S.modalMode = "export";
    S.copied = false;
    rerender();
  },
  "open-import": () => {
    S.modal = "json";
    S.modalMode = "import";
    S.importErrors = [];
    rerender();
  },
  "close-modal": () => {
    S.modal = null;
    rerender();
  },
  "modal-export": () => {
    S.modalMode = "export";
    S.copied = false;
    rerender();
  },
  "modal-import": () => {
    S.modalMode = "import";
    rerender();
  },
  "copy-project": () => {
    void navigator.clipboard?.writeText(serializeProject(exportProject())).then(() => {
      S.copied = true;
      rerender();
    });
  },
  "download-project": () => downloadProject(),
  // [I5a] act-caustic-commands begin
  "apply-import": () => applyImport(),
  "caustic-pick-files": () => void pickCausticFiles(),
  "caustic-observe": () => void observeCausticCampaign(),
  "caustic-fit": () => void fitCausticCampaignFromUi(),
  "caustic-abort": () => abortCausticUi(),
  "caustic-handoff": () => applyCausticHandoff(),
  "caustic-bundle-export": () => void exportCausticBundle(),
  "caustic-bundle-import": () => pickCausticBundle(),
  // [I4b] The four BUTTONS of the measurement-train card. Its selects, radios
  // and text fields commit on `change` instead (handleTrainControlChange), so a
  // checkbox is never toggled twice by a click that also bubbles to here.
  "caustic-train-import-zmx": () => pickTrainOpticFile(),
  "caustic-train-adopt-source": () => adoptRecoveredSourceFromCard(),
  "caustic-train-adopt-measured": () => adoptMeasuredSourceFromCard(),
  "caustic-train-open-beamline": () => {
    S.tab = "beamline";
    rerender();
  },
  // [I5a] act-declare-again begin
  // Stage 5c: the card's fifth button - replace the archived declarations explicitly.
  "caustic-train-declare-again": () => declareRecoveryAssumptionsAgain(),
  // [I5a] act-declare-again end
  "caustic-source-from-file": () => pickRecoverySourceFile(),
  // [I5a] act-caustic-commands end
  // [I5a] R09.4 begin
  // I-56: the camera-to-lab mapping is part of every observation
  // (contracts.ts CausticFrameObservation.mapping) and of its fingerprint, so
  // toggling the confirmation invalidates the frames exactly like the pitch
  // does. The remaining mapping members (swapXY/flipX/flipY/offsetXmm/
  // offsetYmm) have no control in this tab yet — causticMapping() pins them —
  // so this is the whole mapping surface an operator can currently change.
  "caustic-mapping-confirm": () => {
    commitCausticObservationInput((state) => ({ ...state, mappingConfirmed: !state.mappingConfirmed }));
    rerender();
  },
  // 1C-F/F-03: adopting a derived z column is an explicit operator decision.
  // Only rows that still carry an untouched suggestion are filled; a z the
  // operator already typed is never overwritten.
  "caustic-accept-derived-z": () => {
    // [UX-C] same rules as adoptDerivedZMm(..., "all") — empty z from derivedZMm,
    // empty groupId from z:${n}, strip derivedZMm. Stage 5a: a moved z is an
    // observation input, a moved group only a fit input (state.ts decides).
    if (commitCausticInput((state, log) => adoptDerivedZMm(state, "all", log))) rerender();
  },
  // Single-image import: fills z of the included rows from start, step and
  // frames per plane. An explicit operator action, so existing z values of those
  // rows are overwritten; the reducer decides what the change takes down.
  "caustic-z-seq-fill": () => {
    if (S.caustic.busy) return;
    const T = strings(S.lang);
    const options = parseZSequenceFields(
      S.drafts.causticSeqStart ?? "",
      S.drafts.causticSeqStep ?? "",
      S.drafts.causticSeqPer ?? "1",
    );
    const filled = fillZSequence(S.caustic.rows, options);
    if (!filled.ok) {
      S.caustic = { ...S.caustic, errs: [T.causticZSeqProblem(filled.reason)] };
      rerender();
      return;
    }
    commitCausticInput((state, log) => fillCausticRowZ(state, filled.zById, log));
    S.caustic = {
      ...S.caustic,
      errs: filled.partialLastPlane ? [T.causticZSeqPartial(filled.filledRows, options.perPlane)] : [],
    };
    rerender();
  },
  "caustic-lut-confirm": () => {
    commitCausticObservationInput((state) => ({ ...state, cameraLutKnown: !state.cameraLutKnown }));
    rerender();
  },
  "caustic-linearity-confirm": () => {
    commitCausticObservationInput((state) => ({ ...state, detectorLinearityConfirmed: !state.detectorLinearityConfirmed }));
    rerender();
  },
  "caustic-camera-preset": () => {
    if (commitCausticInput((state, log) => applyCausticCameraPreset(state, "typical", log))) rerender();
  },
  "caustic-camera-reset": () => {
    if (commitCausticInput((state, log) => applyCausticCameraPreset(state, "reset", log))) rerender();
  },
  "caustic-review-confirm": () => {
    S.caustic = { ...S.caustic, reviewHandoffConfirmed: !S.caustic.reviewHandoffConfirmed };
    rerender();
  },
  // Stage 5a: one row's checkbox is the same "inclusion" commit as the bulk
  // buttons below (it used to flip the row and leave fit and recovery standing).
  "caustic-row-include": (id) => {
    const row = S.caustic.rows.find((entry) => entry.id === id);
    if (row === undefined) return;
    if (commitCausticInput((state, log) => setCausticRowsIncluded(state, new Set([id]), !row.included, log))) rerender();
  },
  // [UX-C] campaign table bulk include / z-group fold
  "caustic-table-include-all": () => {
    if (commitCausticInput((state, log) => setCausticRowsIncluded(state, "all", true, log))) rerender();
  },
  "caustic-table-include-none": () => {
    if (commitCausticInput((state, log) => setCausticRowsIncluded(state, "all", false, log))) rerender();
  },
  "caustic-table-group-include-all": (arg) => {
    const ids = campaignTableZGroups(S.caustic.rows).find((group) => group.key === arg)?.rows.map((row) => row.id) ?? [];
    if (ids.length === 0) return;
    if (commitCausticInput((state, log) => setCausticRowsIncluded(state, new Set(ids), true, log))) rerender();
  },
  "caustic-table-group-include-none": (arg) => {
    const ids = campaignTableZGroups(S.caustic.rows).find((group) => group.key === arg)?.rows.map((row) => row.id) ?? [];
    if (ids.length === 0) return;
    if (commitCausticInput((state, log) => setCausticRowsIncluded(state, new Set(ids), false, log))) rerender();
  },
  "caustic-table-toggle-group": (arg) => {
    const groups = campaignTableZGroups(S.caustic.rows);
    const group = groups.find((entry) => entry.key === arg);
    if (group === undefined) return;
    const loaded = new Set(S.caustic.files.filter((file) => file.loaded).map((file) => file.sourceFileId));
    const problematic = campaignTableGroupIsProblematic(group, S.caustic.observations, loaded);
    const currentlyOpen = campaignTableGroupOpen(
      arg,
      problematic,
      S.caustic.zGroupOpen,
      campaignTableFirstEmpty(groups, S.caustic.observations),
    );
    S.caustic = toggleZGroupOpen(S.caustic, arg, currentlyOpen);
    rerender();
  },
  "caustic-table-group-adopt-ome-z": (arg) => {
    const ids = campaignTableZGroups(S.caustic.rows).find((group) => group.key === arg)?.rows.map((row) => row.id) ?? [];
    if (ids.length === 0) return;
    if (commitCausticInput((state, log) => adoptDerivedZMm(state, new Set(ids), log))) rerender();
  },
  // [/UX-C]
  // [I5a] R09.4 end
  // [I5a] act-caustic-viewer begin
  "caustic-select-row": (id) => {
    S.caustic = { ...S.caustic, selectedRowId: id };
    rerender();
  },
  "caustic-view-open": (id) => openCausticViewerRow(id),
  "caustic-view-close": () => {
    causticFrameRenderCache.unpin();
    if (causticThumbObserver) {
      causticThumbObserver.disconnect();
      causticThumbObserver = null;
    }
    S.caustic = { ...S.caustic, viewerOpen: false, viewerPhase: "idle" };
    rerender();
  },
  "caustic-view-prev": () => {
    const current = S.caustic.viewerRowId;
    if (!current) return;
    const next = adjacentViewerRowId(observedViewerOrder(S.caustic.rows, S.caustic.observations), current, -1);
    if (next) openCausticViewerRow(next);
  },
  "caustic-view-next": () => {
    const current = S.caustic.viewerRowId;
    if (!current) return;
    const next = adjacentViewerRowId(observedViewerOrder(S.caustic.rows, S.caustic.observations), current, 1);
    if (next) openCausticViewerRow(next);
  },
  "caustic-view-preview": (arg) => {
    if (arg !== "closeup" && arg !== "full") return;
    S.caustic = { ...S.caustic, viewerPreviewView: arg };
    rerender();
  },
  "caustic-view-mode": (arg) => {
    if (arg !== "raw" && arg !== "corrected") return;
    const showCorrected = arg === "corrected";
    if (S.caustic.viewerShowCorrected === showCorrected) return;
    S.caustic = { ...S.caustic, viewerShowCorrected: showCorrected };
    rerender();
    if (S.caustic.viewerRowId) void ensureCausticFrameRender(S.caustic.viewerRowId);
  },
  "caustic-view-bg-rects": () => {
    S.caustic = { ...S.caustic, viewerShowBgRects: !S.caustic.viewerShowBgRects };
    rerender();
  },
  "caustic-open-analyzer": (id) => {
    void openCausticFrameInAnalyzer(id);
  },
  "caustic-override-open": (frameId) => {
    S.caustic = { ...S.caustic, selectedRowId: frameId, overrideOpen: true, overrideReason: "" };
    rerender();
  },
  // 1C-G/1: the aperture card is collapsed by default; the flag lives in the
  // state because every render replaces the DOM.
  "caustic-aperture-toggle": () => {
    S.caustic = { ...S.caustic, aperturePanelOpen: !S.caustic.aperturePanelOpen };
    rerender();
  },
  "caustic-override-apply": () => applySelectedOverride(),
  "caustic-override-cancel": () => {
    S.caustic = { ...S.caustic, overrideOpen: false, overrideReason: "" };
    rerender();
  },
  // [I5a] act-caustic-viewer end
  // [UX-A] jumps focus to a control; they never set LUT / linearity / flat-field.
  "caustic-flow-focus": (arg) => {
    pendingCausticFlowFocus = arg;
    skipScrollRestoreOnce = true;
    S.caustic = {
      ...S.caustic,
      flowFocusPin: isCausticFlowPinTarget(arg) ? arg : S.caustic.flowFocusPin,
    };
    rerender();
  },
  "caustic-flow-next": () => {
    const adopted = measuredMomentSourceActive(S.project) && causticSourceAdoptedCurrent(S.caustic);
    const next = causticFlowNextClick(S.caustic, adopted);
    if (next.kind === "act") {
      const handler = actions[next.act];
      if (handler) handler("");
      return;
    }
    if (next.kind === "field") {
      pendingCausticFlowFocus = `k:${next.key}`;
      skipScrollRestoreOnce = true;
      S.caustic = { ...S.caustic, flowFocusPin: `k:${next.key}` };
      rerender();
    }
  },
  "caustic-flow-dismiss-hint": () => {
    S.caustic = { ...S.caustic, flowHintDismissed: true };
    rerender();
  },
  "add-free": () => {
    addComponent({ id: nextId("drift-"), kind: "free-space", lengthMm: 100 });
    rerender();
  },
  "add-thin": () => {
    addComponent({ id: nextId("L"), kind: "thin-lens", focalLengthMm: 100, apertureRadiusMm: 12.7 });
    rerender();
  },
  "add-thick": () => {
    addComponent({ id: nextId("TL"), kind: "thick-lens", radius1Mm: 50, radius2Mm: -50, thicknessMm: 5, refractiveIndex: 1.5168, apertureRadiusMm: 12.7 });
    rerender();
  },
  "add-cyl": () => {
    addComponent({ id: nextId("CL"), kind: "cylindrical-lens", focalLengthMm: 100, axis: "x", apertureRadiusMm: 12.7 });
    rerender();
  },
  "add-slab": () => {
    addComponent({ id: nextId("win-"), kind: "slab", thicknessMm: 3, refractiveIndex: 1.45, apertureRadiusMm: 12.7 });
    rerender();
  },
  "add-aperture": () => {
    addComponent({ id: nextId("iris-"), kind: "aperture", apertureRadiusMm: 2 });
    rerender();
  },
  "comp-select": (arg) => {
    S.selId = S.selId === arg ? null : arg;
    S.drafts = {};
    rerender();
  },
  "move-left": () => {
    moveSel(-1);
    rerender();
  },
  "move-right": () => {
    moveSel(1);
    rerender();
  },
  "dup-sel": () => {
    const sel = selected();
    if (!sel) return;
    const copy = { ...sel, id: nextId(sel.id.replace(/\d+$/, "") || "c") };
    setProject((p) => {
      const i = p.beamline.findIndex((x) => x.id === sel.id);
      p.beamline.splice(i + 1, 0, copy);
    });
    S.selId = copy.id;
    rerender();
  },
  "del-sel": () => {
    const sel = selected();
    if (!sel) return;
    setProject((p) => {
      p.beamline = p.beamline.filter((x) => x.id !== sel.id);
    });
    S.selId = null;
    rerender();
  },
  axis: (arg) => {
    mutateSelected((c) => {
      if (c.kind === "cylindrical-lens") c.axis = arg as "x" | "y";
    });
    rerender();
  },
  "opt-add-lens": () => {
    S.opt.lenses = [...S.opt.lenses, { id: `f${S.opt.lenses.length + 1}`, f: "100", ap: "10" }];
    rerender();
  },
  "opt-del-lens": (arg) => {
    const i = Number(arg);
    S.opt.lenses = S.opt.lenses.filter((_, j) => j !== i);
    rerender();
  },
  "opt-sens-toggle": () => {
    S.opt.sensOn = !S.opt.sensOn;
    rerender();
  },
  "opt-pulse-toggle": () => {
    S.opt.usePulse = !S.opt.usePulse;
    rerender();
  },
  "run-opt": () => runOptimizer(),
  "opt-sel": (arg) => {
    S.optSel = Number(arg);
    rerender();
  },
  "send-solution": () => {
    const sol = S.optResult?.solutions.find((x) => x.rank === S.optSel);
    if (!sol) return;
    const comps = solutionComponents(sol);
    setProject((p) => {
      p.beamline = comps.map((c) => ({ ...c }));
    });
    S.tab = "beamline";
    S.selId = null;
    rerender();
  },
  "zmx-sample": () => {
    S.imp = { ...S.imp, zmxText: sampleZmx("ok"), zmx: null };
    rerender();
  },
  "zmx-sample-unknown": () => {
    S.imp = { ...S.imp, zmxText: sampleZmx("unknown"), zmx: null };
    rerender();
  },
  "run-zmx": () => runZmx(),
  "agf-sample": () => {
    S.imp = { ...S.imp, agfText: sampleAgf(), agf: null };
    rerender();
  },
  "run-agf": () => runAgf(),
  "adopt-agf": () => {
    const agf = S.imp.agf;
    if (!agf?.ok) return;
    S.imp = { ...S.imp, session: agf.value.result.materials, adoptedCount: agf.value.result.materials.length };
    rerender();
  },
  "add-imported-lens": () => addImportedLens(),
  "add-imported-stack": () => addImportedStack(),
  "pick-file": (arg) => pickImportFile(arg),
  "img-pick-file": () => pickImageFile(),
  // Image analyzer background controls (S18e-C part B): the four background
  // rectangles of the rect editor, the dark-frame picker and the suggested-ROI
  // apply action. The rect rows carry their index in data-i (landed part-A
  // markup), picked up by the click delegation below.
  "img-bg-rect-add": () => {
    if (!S.img.loaded || S.img.width <= 0 || S.img.height <= 0) return;
    const w = Math.max(1, Math.floor(S.img.width / 4));
    const h = Math.max(1, Math.floor(S.img.height / 4));
    S.img = {
      ...S.img,
      bgRects: [...S.img.bgRects, { x0: 0, y0: 0, width: w, height: h }],
      activeBgRectIndex: S.img.bgRects.length,
    };
    rerender();
  },
  "img-bg-rect-remove": (arg) => {
    const i = Number(arg);
    if (Number.isInteger(i) && i >= 0 && i < S.img.bgRects.length) {
      const active = S.img.activeBgRectIndex;
      const bgRects = S.img.bgRects.filter((_, j) => j !== i);
      const nextIndex = active === null ? null : active > i ? active - 1 : active === i ? Math.min(i, bgRects.length - 1) : active;
      S.img = { ...S.img, bgRects, activeBgRectIndex: validActiveBgRectIndex(bgRects, nextIndex) };
      rerender();
    }
  },
  "img-bg-rect-corners": () => {
    if (!S.img.loaded || S.img.width <= 0 || S.img.height <= 0) return;
    const cw = Math.max(1, Math.round(0.12 * S.img.width));
    const ch = Math.max(1, Math.round(0.12 * S.img.height));
    S.img = {
      ...S.img,
      bgRects: [
        { x0: 0, y0: 0, width: cw, height: ch },
        { x0: S.img.width - cw, y0: 0, width: cw, height: ch },
        { x0: 0, y0: S.img.height - ch, width: cw, height: ch },
        { x0: S.img.width - cw, y0: S.img.height - ch, width: cw, height: ch },
      ],
      activeBgRectIndex: 0,
    };
    rerender();
  },
  "img-bg-pick-dark": () => pickDarkFrameFile(),
  "img-auto-mode": () => {
    const active = S.img.bgMethod === "auto" && S.img.roiMode === "auto";
    const drawMode = transitionImageDrawMode(S.img, active ? "none" : "auto", "roi");
    S.img = {
      ...S.img,
      ...drawMode,
      roiMode: active ? "full" : "auto",
      activeBgRectIndex: validActiveBgRectIndex(),
    };
    rerender();
  },
  "img-apply-suggestion": () => {
    const suggestion = S.img.result?.roi.suggestion;
    if (!suggestion) return;
    S.img = { ...S.img, ...applySuggestedImageRoi(S.img, suggestion.rect) };
    rerender();
  },
  // Apply the suggested ROI AND start the re-analysis in one click. The
  // callout that carries this button only appears when the suggestion is
  // materially different from the rectangle that was actually analysed.
  "img-apply-suggestion-run": () => {
    const suggestion = S.img.result?.roi.suggestion;
    if (!suggestion || S.img.busy) return;
    S.img = { ...S.img, ...applySuggestedImageRoi(S.img, suggestion.rect) };
    runImageAnalysis();
  },
  "img-roi-from-fit": () => {
    const derived = roiRectFromReleasedWidths();
    if (!derived) return;
    // NON-SHRINK CLAMP: a rectangle ROI is never narrowed below
    // ROI_NON_SHRINK_MIN_AREA_RATIO of its current area. That is the loop
    // breaker for a non-Gaussian (ringed) profile, whose Gaussian fit keeps
    // getting narrower on every tighter window. Coming from the full-frame
    // mode there is no rectangle to protect, so the first derivation always
    // lands.
    const current = draftRoiRect();
    if (S.img.roiMode === "rect" && current) {
      const currentArea = current.width * current.height;
      const nextArea = derived.rect.width * derived.rect.height;
      if (currentArea > 0 && nextArea < ROI_NON_SHRINK_MIN_AREA_RATIO * currentArea) {
        S.img = { ...S.img, roiFitNote: imageRoiStateKey() };
        rerender();
        return;
      }
    }
    S.img = {
      ...S.img,
      roiMode: "rect",
      roiX0: String(derived.rect.x0),
      roiY0: String(derived.rect.y0),
      roiW: String(derived.rect.width),
      roiH: String(derived.rect.height),
      roiFitNote: null,
    };
    rerender();
  },
  "img-profile": (arg) => {
    if (!IMAGE_PROFILE_KEYS.includes(arg as ImageProfileKey)) return;
    S.img = { ...S.img, profileKey: arg as ImageProfileKey };
    rerender();
  },
  "img-residual-mode": (arg) => {
    const mode: ImageResidualMode = arg === "percent-peak" ? "percent-peak" : arg === "sigma" ? "sigma" : "counts";
    const result = S.img.result;
    const input = {
      amplitudeCounts: result?.fits.gauss2d.params?.amplitudeCounts,
      sigmaCounts: result?.noise.sigmaCounts,
      scaleSource: result?.noise.scaleSource,
      floorApplied: result?.noise.floorApplied,
    };
    if (residualModeScaleFactor(mode, input) === null) return;
    S.img = { ...S.img, residualMode: mode };
    rerender();
  },
  "img-profile-png": () => {
    const canvas = document.querySelector<HTMLCanvasElement>("#img-profile-canvas");
    if (!canvas || canvas.width === 0 || canvas.height === 0) return;
    const a = document.createElement("a");
    a.href = canvas.toDataURL("image/png");
    a.download = `${imageFileNameBase()}.${S.img.profileKey}.png`;
    a.click();
  },
  "img-roi-mode": (arg) => {
    S.img = { ...S.img, roiMode: arg === "rect" ? "rect" : arg === "auto" ? "auto" : "full" };
    rerender();
  },
  "img-draw-target": (arg) => {
    const drawMode = transitionImageDrawMode(S.img, S.img.bgMethod, arg === "bg-rect" ? "bg-rect" : "roi");
    S.img = {
      ...S.img,
      ...drawMode,
      activeBgRectIndex: validActiveBgRectIndex(),
    };
    rerender();
  },
  "img-preview-view": (arg) => {
    S.img = { ...S.img, ...selectImagePreviewView(arg === "full" ? "full" : "closeup") };
    rerender();
  },
  "img-run": () => runImageAnalysis(),
  "img-export-json": () => {
    const result = S.img.result;
    if (!result) return;
    downloadTextFile(`${imageFileNameBase()}.analysis.json`, buildAnalysisSummaryJson(result, { bgRects: S.img.bgRects }), "application/json");
  },
  "img-export-csv": () => {
    const result = S.img.result;
    if (!result) return;
    downloadTextFile(`${imageFileNameBase()}.analysis.csv`, buildAnalysisCsv(result), "text/csv");
  },
  "img-export-png": () => {
    const canvas = document.querySelector<HTMLCanvasElement>("#img-canvas");
    const overlayCanvas = document.querySelector<HTMLCanvasElement>("#img-overlay");
    if (!canvas || canvas.width === 0 || canvas.height === 0) return;
    const overlay = overlayFromResult();
    const view = imageDisplayView(S.img.width, S.img.height, overlay);
    const full = view.x0 === 0 && view.y0 === 0 && view.width === S.img.width && view.height === S.img.height;
    const suffix = full ? "fullframe" : "closeup";
    const out = document.createElement("canvas");
    const exportW = overlayCanvas && overlayCanvas.width > 0 ? overlayCanvas.width : canvas.width;
    const exportH = overlayCanvas && overlayCanvas.height > 0 ? overlayCanvas.height : canvas.height;
    const pxScale = exportH / Math.max(1, canvas.clientHeight || canvas.height);
    const barW = Math.max(1, Math.round(COLOR_BAR_LAYOUT_W * pxScale));
    out.width = exportW + barW;
    out.height = exportH;
    const ctx = out.getContext("2d");
    if (!ctx) return;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(canvas, 0, 0, exportW, exportH);
    if (overlayCanvas && overlayCanvas.width > 0) {
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(overlayCanvas, 0, 0);
    }
    drawColorBarBundle(
      ctx,
      exportW,
      0,
      exportH,
      pxScale,
      resolveColorMap(S.img.colorMap),
      imagePreviewWhitePoint(),
      strings(S.lang).imgCountsUnit,
    );
    const a = document.createElement("a");
    a.href = out.toDataURL("image/png");
    a.download = `${imageFileNameBase()}.${suffix}.png`;
    a.click();
  },
  "fld-srcmode": (arg) => {
    S.fld = { ...S.fld, srcMode: arg === "hg" ? "hg" : arg === "lg" ? "lg" : "gauss" };
    rerender();
  },
  "fit-sample": () => {
    S.fit = { ...S.fit, csv: sampleCsv(), res: null, meas: null, errs: [] };
    rerender();
  },
  "run-fit": () => runFit(),
  "apply-fit-beam": () => applyFitAsBeam(),
  "fld-sync": () => syncFieldFromBeam(),
  "fld-ap-toggle": () => {
    S.fld = { ...S.fld, apOn: !S.fld.apOn };
    rerender();
  },
  "run-field": () => runField(),
  "fld-mode": (arg) => {
    S.fld = { ...S.fld, mode: arg === "source" ? "source" : "beamline" };
    rerender();
  },
  "fld-chip": (arg) => {
    S.fld = { ...S.fld, bz: arg };
    rerender();
  },
  "fld-auto-dx": () => autoDxFromEnvelope(),
  "run-field-beamline": () => runFieldBeamline(),
};

// ── numeric drafts (design numSetter semantics) ──

type NumApply = (v: number | undefined | "Infinity") => void;

// `rerender()` replaces the focused input. Defer numeric redraws briefly so a
// sequence such as "1e" remains one uninterrupted draft; blur and actions
// still use the normal immediate draft-cleanup path.
let currentInputUsesNumericDraft = false;
// 1C-G/3: a caustic source or row parameter only writes the raw text into the
// shared draft map. Nothing on screen depends on that draft except the input's
// own value, which the browser already shows — so the keystroke needs NO
// re-render at all. The deferred one this used to schedule rebuilt the whole
// tab 80 ms after every character and was the second half of the scroll jump.
let currentInputIsCausticDraft = false;
let pendingNumericDraftRerender: ReturnType<typeof setTimeout> | null = null;

function deferNumericDraftRerender(): void {
  if (pendingNumericDraftRerender !== null) clearTimeout(pendingNumericDraftRerender);
  pendingNumericDraftRerender = setTimeout(() => {
    pendingNumericDraftRerender = null;
    rerender();
  }, 80);
}

function cancelDeferredNumericDraftRerender(): void {
  if (pendingNumericDraftRerender === null) return;
  clearTimeout(pendingNumericDraftRerender);
  pendingNumericDraftRerender = null;
}

function numDraft(key: string, raw: string, apply: NumApply, opts: { optional?: boolean; infinity?: boolean } = {}): void {
  currentInputUsesNumericDraft = true;
  S.drafts = { ...S.drafts, [key]: raw };
  const value = numericDraftValue(raw, opts);
  if (value === null) return;
  apply(value);
}

function num(apply: (v: number) => void): NumApply {
  return (v) => {
    if (typeof v === "number") apply(v);
  };
}

function applyField(key: string, raw: string): boolean {
  currentInputUsesNumericDraft = false;
  currentInputIsCausticDraft = false;
  // I-56: the free-text caustic source parameters DISCARD results (state.ts
  // applyCausticTextParam, keyed to the fingerprint level each one enters), so
  // they are committed on change/blur instead of on every keystroke. While the
  // operator types, the text lives in the shared draft map and the tab state
  // keeps the last committed value; commitCausticTextParam below does the
  // actual apply.
  // The z-sequence helper fields only keep their text; the fill button reads it.
  if (key === "causticSeqStart" || key === "causticSeqStep" || key === "causticSeqPer") {
    currentInputUsesNumericDraft = true;
    currentInputIsCausticDraft = true;
    S.drafts = { ...S.drafts, [key]: raw };
    return true;
  }
  if (isCausticDraftParam(key)) {
    currentInputUsesNumericDraft = true;
    currentInputIsCausticDraft = true;
    S.drafts = draftCausticParam(S.drafts, key, raw);
    return true;
  }
  const durUnitFactor = { fs: 1e-15, ps: 1e-12, ns: 1e-9 }[S.pulseDurUnit];
  // dynamic optimizer lens rows
  const lensMatch = /^ol-(id|f|ap)-(\d+)$/.exec(key);
  if (lensMatch) {
    const i = Number(lensMatch[2]);
    const fieldName = lensMatch[1] === "id" ? "id" : lensMatch[1] === "f" ? "f" : "ap";
    S.opt.lenses = S.opt.lenses.map((x, j) => (j === i ? { ...x, [fieldName]: raw } : x));
    return true;
  }
  // Image analyzer background-rectangle rows (part A): bgRectX0-<i> /
  // bgRectY0-<i> / bgRectW-<i> / bgRectH-<i>. Values are parsed as integers
  // and clamped to the loaded image bounds, keeping the rect fully inside the
  // frame (the engine would reject an out-of-bounds rect later anyway).
  const bgRectMatch = /^bgRect(X0|Y0|W|H)-(\d+)$/.exec(key);
  if (bgRectMatch) {
    const rectIndex = Number(bgRectMatch[2]);
    if (Number.isInteger(rectIndex) && rectIndex >= 0 && S.img.loaded && S.img.width > 0 && S.img.height > 0) {
      const rectField = bgRectMatch[1];
      const parsed = Math.round(Number(raw));
      if (Number.isFinite(parsed)) {
        const width = S.img.width;
        const height = S.img.height;
        S.img = {
          ...S.img,
          bgRects: S.img.bgRects.map((rect, j) => {
            if (j !== rectIndex) return rect;
            let x0 = rect.x0;
            let y0 = rect.y0;
            let w = rect.width;
            let h = rect.height;
            if (rectField === "X0") x0 = Math.max(0, Math.min(width - 1, parsed));
            if (rectField === "Y0") y0 = Math.max(0, Math.min(height - 1, parsed));
            if (rectField === "W") w = Math.max(1, Math.min(width, parsed));
            if (rectField === "H") h = Math.max(1, Math.min(height, parsed));
            if (x0 + w > width) w = Math.max(1, width - x0);
            if (y0 + h > height) h = Math.max(1, height - y0);
            return { x0, y0, width: w, height: h };
          }),
          activeBgRectIndex: rectIndex,
        };
      }
    }
    return true;
  }
  switch (key) {
    // beam
    case "wl":
      numDraft(key, raw, num((v) => setProject((p) => (p.beam.wavelengthUm = v))));
      return true;
    case "pw":
      numDraft(key, raw, (v) => setProject((p) => {
        if (v === undefined) delete p.beam.powerW;
        else if (typeof v === "number") p.beam.powerW = v;
      }), { optional: true });
      return true;
    case "w0":
      numDraft(key, raw, num((v) => setProject((p) => {
        if (p.beam.kind === "gaussian") p.beam.waistRadiusMm = v;
      })));
      return true;
    case "z0":
      numDraft(key, raw, num((v) => setProject((p) => {
        if (p.beam.kind === "gaussian") p.beam.waistPositionMm = v;
      })));
      return true;
    case "m2":
      numDraft(key, raw, (v) => setProject((p) => {
        if (p.beam.kind !== "gaussian") return;
        if (v === undefined) delete p.beam.m2;
        else if (typeof v === "number") p.beam.m2 = v;
      }), { optional: true });
      return true;
    case "wx":
      numDraft(key, raw, num((v) => setProject((p) => {
        if (p.beam.kind === "elliptical-gaussian") p.beam.waistRadiusXmm = v;
      })));
      return true;
    case "wy":
      numDraft(key, raw, num((v) => setProject((p) => {
        if (p.beam.kind === "elliptical-gaussian") p.beam.waistRadiusYmm = v;
      })));
      return true;
    case "zx":
      numDraft(key, raw, num((v) => setProject((p) => {
        if (p.beam.kind === "elliptical-gaussian") p.beam.waistPositionXmm = v;
      })));
      return true;
    case "zy":
      numDraft(key, raw, num((v) => setProject((p) => {
        if (p.beam.kind === "elliptical-gaussian") p.beam.waistPositionYmm = v;
      })));
      return true;
    case "m2x":
      numDraft(key, raw, (v) => setProject((p) => {
        if (p.beam.kind !== "elliptical-gaussian") return;
        if (v === undefined) delete p.beam.m2x;
        else if (typeof v === "number") p.beam.m2x = v;
      }), { optional: true });
      return true;
    case "m2y":
      numDraft(key, raw, (v) => setProject((p) => {
        if (p.beam.kind !== "elliptical-gaussian") return;
        if (v === undefined) delete p.beam.m2y;
        else if (typeof v === "number") p.beam.m2y = v;
      }), { optional: true });
      return true;
    case "d4x":
      numDraft(key, raw, num((v) => setProject((p) => {
        if (p.beam.kind === "moment") p.beam.d4SigmaDiameterXmm = v;
      })));
      return true;
    case "d4y":
      numDraft(key, raw, (v) => setProject((p) => {
        if (p.beam.kind !== "moment") return;
        if (v === undefined) delete p.beam.d4SigmaDiameterYmm;
        else if (typeof v === "number") p.beam.d4SigmaDiameterYmm = v;
      }), { optional: true });
      return true;
    case "mzx":
      numDraft(key, raw, num((v) => setProject((p) => {
        if (p.beam.kind === "moment") p.beam.waistPositionXmm = v;
      })));
      return true;
    case "mzy":
      numDraft(key, raw, (v) => setProject((p) => {
        if (p.beam.kind !== "moment") return;
        if (v === undefined) delete p.beam.waistPositionYmm;
        else if (typeof v === "number") p.beam.waistPositionYmm = v;
      }), { optional: true });
      return true;
    case "mm2x":
      numDraft(key, raw, num((v) => setProject((p) => {
        if (p.beam.kind === "moment") p.beam.m2x = v;
      })));
      return true;
    case "mm2y":
      numDraft(key, raw, (v) => setProject((p) => {
        if (p.beam.kind !== "moment") return;
        if (v === undefined) delete p.beam.m2y;
        else if (typeof v === "number") p.beam.m2y = v;
      }), { optional: true });
      return true;
    // mode helper (plain text)
    case "mp1":
      S.modeHelper = { ...S.modeHelper, p1: raw };
      return true;
    case "mp2":
      S.modeHelper = { ...S.modeHelper, p2: raw };
      return true;
    // pulse
    case "pe":
      numDraft(key, raw, num((v) => (S.pulseDraft = { ...S.pulseDraft, pulseEnergyJ: v })));
      return true;
    case "pa":
      numDraft(key, raw, num((v) => (S.pulseDraft = { ...S.pulseDraft, averagePowerW: v })));
      return true;
    case "pr":
      numDraft(key, raw, num((v) => (S.pulseDraft = { ...S.pulseDraft, repetitionRateHz: v })));
      return true;
    case "pd":
      numDraft(key, raw, num((v) => (S.pulseDraft = { ...S.pulseDraft, durationFwhmS: v * durUnitFactor })));
      return true;
    case "pdu":
      S.pulseDurUnit = raw as "fs" | "ps" | "ns";
      S.drafts = {};
      return true;
    case "pshape":
      S.pulseDraft = { ...S.pulseDraft, shape: raw as "gaussian" | "sech2" | "rectangular" };
      return true;
    case "wb":
      S.widthBasis = raw as typeof S.widthBasis;
      return true;
    // [I5a] R09.5 begin
    case "causticFlatField":
      if (raw !== "applied" && raw !== "verified-negligible" && raw !== "unknown") return false;
      if (raw === S.caustic.flatFieldStatus) return false;
      return commitCausticObservationInput((state) => ({ ...state, flatFieldStatus: raw }));
    case "causticBackgroundMethod":
      if (raw !== "auto" && raw !== "none") return false;
      return commitCausticInput((state, log) => setCausticBackgroundMethod(state, raw, log));
    case "causticOverrideReason":
      S.caustic = { ...S.caustic, overrideReason: raw };
      return true;
    // [I5a] R09.5 end
    // selected component
    case "sid": {
      const old = S.selId;
      setProject((p) => {
        const c = p.beamline.find((x) => x.id === old);
        if (c) c.id = raw;
      });
      S.selId = raw;
      return true;
    }
    case "sp":
      numDraft(key, raw, num((v) => setComponentPosition(S.selId, v)));
      return true;
    case "sl":
      numDraft(key, raw, num((v) => mutateSelected((c) => {
        if (c.kind === "free-space") c.lengthMm = v;
      })));
      return true;
    case "sf":
      numDraft(key, raw, num((v) => mutateSelected((c) => {
        if (c.kind === "thin-lens" || c.kind === "cylindrical-lens") c.focalLengthMm = v;
      })));
      return true;
    case "st":
      numDraft(key, raw, num((v) => mutateSelected((c) => {
        if (c.kind === "slab" || c.kind === "thick-lens") c.thicknessMm = v;
      })));
      return true;
    case "sr1":
      numDraft(key, raw, (v) => mutateSelected((c) => {
        if (c.kind === "thick-lens" && v !== undefined) c.radius1Mm = v;
      }), { infinity: true });
      return true;
    case "sr2":
      numDraft(key, raw, (v) => mutateSelected((c) => {
        if (c.kind === "thick-lens" && v !== undefined) c.radius2Mm = v;
      }), { infinity: true });
      return true;
    case "sn":
      numDraft(key, raw, num((v) => mutateSelected((c) => {
        if (c.kind === "slab" || c.kind === "thick-lens") c.refractiveIndex = v;
      })));
      return true;
    case "sa": {
      const sel = selected();
      numDraft(key, raw, (v) => mutateSelected((c) => {
        if (v === undefined && c.kind !== "aperture") {
          if ("apertureRadiusMm" in c) delete c.apertureRadiusMm;
        } else if (typeof v === "number" && c.kind !== "free-space" && c.kind !== "surface-stack") {
          c.apertureRadiusMm = v;
        }
      }), { optional: sel?.kind !== "aperture" });
      return true;
    }
    // optimizer search fields (plain strings)
    case "l1From":
    case "l1To":
    case "l1Step":
    case "l2From":
    case "l2To":
    case "l2Step":
    case "targetZ":
    case "targetRadius":
    case "targetWaistRadius":
    case "targetWaistZ":
    case "minSep":
    case "marginMin":
    case "maxResults":
    case "sensShift":
    case "sensFocal":
    case "sensM2":
      S.opt = { ...S.opt, [key]: raw };
      return true;
    // import tab
    case "zmxText":
      S.imp = { ...S.imp, zmxText: raw };
      return true;
    case "agfText":
      S.imp = { ...S.imp, agfText: raw };
      return true;
    case "impLambda":
      S.imp = { ...S.imp, lambda: raw };
      return true;
    // fit tab
    case "fitCsv":
      S.fit = { ...S.fit, csv: raw };
      return true;
    case "fitBasis":
      S.fit = { ...S.fit, basis: raw as typeof S.fit.basis };
      return true;
    case "fitLambda":
      S.fit = { ...S.fit, lambda: raw };
      return true;
    // field tab
    case "fldN":
      S.fld = { ...S.fld, n: raw };
      return true;
    case "fldDx":
      S.fld = { ...S.fld, dx: raw };
      return true;
    case "fldLambda":
      S.fld = { ...S.fld, lambda: raw };
      return true;
    case "fldWaist":
      S.fld = { ...S.fld, waist: raw };
      return true;
    case "fldAp":
      S.fld = { ...S.fld, ap: raw };
      return true;
    case "fldDist":
      S.fld = { ...S.fld, dist: raw };
      return true;
    case "fldMethod":
      S.fld = { ...S.fld, method: raw as "fresnel" | "angular-spectrum" };
      return true;
    case "bz":
      S.fld = { ...S.fld, bz: raw };
      return true;
    case "fldSp":
      S.fld = { ...S.fld, sp: raw === "real-sag" ? "real-sag" : "ideal" };
      return true;
    case "fldMp1":
      S.fld = { ...S.fld, mp1: raw };
      return true;
    case "fldMp2":
      S.fld = { ...S.fld, mp2: raw };
      return true;
    // image analyzer tab
    case "imgPage":
      S.img = { ...S.img, page: raw };
      return true;
    case "imgChannel": {
      const next = raw as string;
      if (S.img.channel === next) return true;
      S.img = { ...S.img, channel: next };
      if (S.img.loaded) void reDecodeImage();
      return true;
    }
    case "imgCalX":
      S.img = { ...S.img, calX: raw };
      return true;
    case "imgCalY":
      S.img = { ...S.img, calY: raw };
      return true;
    case "imgBgMethod": {
      const bgMethod =
        raw === "auto"
          ? "auto"
          : raw === "manual-offset"
          ? "manual-offset"
          : raw === "dark-frame"
            ? "dark-frame"
            : raw === "rect-median"
              ? "rect-median"
              : raw === "robust-plane"
                ? "robust-plane"
                : "none";
      const drawMode = transitionImageDrawMode(S.img, bgMethod, S.img.drawTarget);
      S.img = {
        ...S.img,
        ...drawMode,
        activeBgRectIndex: validActiveBgRectIndex(),
      };
      return true;
    }
    case "imgColorMap": {
      const next = resolveColorMap(raw);
      if (S.img.colorMap === next) return true;
      S.img = { ...S.img, colorMap: next };
      return true;
    }
    case "causticViewerColorMap": {
      const next = resolveColorMap(raw);
      if (S.caustic.viewerColorMap === next) return true;
      S.caustic = { ...S.caustic, viewerColorMap: next };
      return true;
    }
    case "imgResidualManualScale": {
      numDraft(key, raw, (value) => {
        const result = S.img.result;
        const input = {
          amplitudeCounts: result?.fits.gauss2d.params?.amplitudeCounts,
          sigmaCounts: result?.noise.sigmaCounts,
          scaleSource: result?.noise.scaleSource,
          floorApplied: result?.noise.floorApplied,
        };
        const factor = residualModeScaleFactor(resolvedResidualMode(S.img.residualMode, input), input) ?? 1;
        S.img = {
          ...S.img,
          residualManualScaleCounts: typeof value === "number" && value > 0 ? value / factor : null,
        };
      }, { optional: true });
      return true;
    }
    case "imgBgOffset":
      S.img = { ...S.img, bgOffset: raw };
      return true;
    case "imgRoiX0":
      S.img = syncTypedRoi({ ...S.img, roiX0: raw });
      return true;
    case "imgRoiY0":
      S.img = syncTypedRoi({ ...S.img, roiY0: raw });
      return true;
    case "imgRoiW":
      S.img = syncTypedRoi({ ...S.img, roiW: raw });
      return true;
    case "imgRoiH":
      S.img = syncTypedRoi({ ...S.img, roiH: raw });
      return true;
    // modal
    case "importDraft":
      S.importDraft = raw;
      return true;
    default:
      return false;
  }
}

// ── plot hover (direct DOM fast path — no full re-render per mousemove) ──

function onPlotMove(e: MouseEvent): void {
  const svg = (e.target as Element | null)?.closest<SVGSVGElement>("#env-plot");
  const line = document.querySelector<SVGLineElement>("#hover-line");
  const text = document.querySelector<HTMLElement>("#hover-text");
  if (!svg || !line || !text || !lastPlot?.z) return;
  const rect = svg.getBoundingClientRect();
  const sx = ((e.clientX - rect.left) / rect.width) * 940;
  if (sx < PLOT_FRAME.L || sx > PLOT_FRAME.R) {
    line.setAttribute("visibility", "hidden");
    text.textContent = "";
    return;
  }
  const zv = ((sx - PLOT_FRAME.L) / (PLOT_FRAME.R - PLOT_FRAME.L)) * lastPlot.plotEnd;
  let best = 0;
  let bestD = Number.POSITIVE_INFINITY;
  for (let i = 0; i < lastPlot.z.length; i += 1) {
    const d = Math.abs(lastPlot.z[i] - zv);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  const px = (PLOT_FRAME.L + (lastPlot.z[best] / lastPlot.plotEnd) * (PLOT_FRAME.R - PLOT_FRAME.L)).toFixed(1);
  line.setAttribute("x1", px);
  line.setAttribute("x2", px);
  line.setAttribute("visibility", "visible");
  const wx = lastPlot.rx?.[best];
  const wy = lastPlot.ry?.[best];
  text.textContent = `z ${withUnit(sig(lastPlot.z[best], 4), "mm")} · wx ${fmtMm(wx)}${wy !== undefined ? ` · wy ${fmtMm(wy)}` : ""}`;
}

// ── image ROI drag (canvas overlay fast path — commit on pointerup) ──

const ROI_DRAG_SLOP_PX = 4;

function canvasClientToImagePx(canvas: HTMLCanvasElement, clientX: number, clientY: number, view: PixelView): { x: number; y: number } | null {
  const box = canvas.getBoundingClientRect();
  const style = typeof getComputedStyle === "function" ? getComputedStyle(canvas) : null;
  const bl = style ? Number.parseFloat(style.borderLeftWidth) || 0 : 0;
  const br = style ? Number.parseFloat(style.borderRightWidth) || 0 : 0;
  const bt = style ? Number.parseFloat(style.borderTopWidth) || 0 : 0;
  const bb = style ? Number.parseFloat(style.borderBottomWidth) || 0 : 0;
  const w = box.width - bl - br;
  const h = box.height - bt - bb;
  if (!(w > 0 && h > 0)) return null;
  return {
    x: view.x0 + ((clientX - box.left - bl) / w) * view.width,
    y: view.y0 + ((clientY - box.top - bt) / h) * view.height,
  };
}

function paintDraftRoiInputs(rect: OverlayRect): void {
  const set = (key: string, value: number): void => {
    const input = document.querySelector<HTMLInputElement>(`input[data-k="${key}"]`);
    if (!input) return;
    if (document.activeElement === input) return;
    input.value = String(value);
  };
  set("imgRoiX0", rect.x0);
  set("imgRoiY0", rect.y0);
  set("imgRoiW", rect.width);
  set("imgRoiH", rect.height);
}

function paintDraftBgRectInputs(rect: OverlayRect, index: number): void {
  const set = (key: string, value: number): void => {
    const input = document.querySelector<HTMLInputElement>(`input[data-k="${key}-${index}"]`);
    if (!input || document.activeElement === input) return;
    input.value = String(value);
  };
  set("bgRectX0", rect.x0);
  set("bgRectY0", rect.y0);
  set("bgRectW", rect.width);
  set("bgRectH", rect.height);
}

function blurFocusedRoiInput(): void {
  const el = document.activeElement;
  if (!(el instanceof HTMLInputElement)) return;
  const key = el.dataset.k ?? "";
  if (key === "imgRoiX0" || key === "imgRoiY0" || key === "imgRoiW" || key === "imgRoiH" || /^bgRect(?:X0|Y0|W|H)-\d+$/.test(key)) el.blur();
}

function refreshImageOverlay(): void {
  drawFieldCanvases();
}

function updateRoiHoverCursor(event: PointerEvent): void {
  const canvas = document.querySelector<HTMLCanvasElement>("#img-canvas");
  if (!canvas || S.tab !== "image" || !S.img.loaded) return;
  const over = event.target instanceof Element && event.target.closest("#img-canvas");
  if (!over) {
    canvas.style.cursor = "";
    return;
  }
  const overlay = overlayFromResult();
  const view = imageDisplayView(S.img.width, S.img.height, overlay);
  const pt = canvasClientToImagePx(canvas, event.clientX, event.clientY, view);
  if (isBgRectDrawMode()) {
    if (!pt) {
      canvas.style.cursor = "crosshair";
      return;
    }
    const hit = hitBgRectEdit(pt, roiEditHitPx(canvas, view), S.img.width, S.img.height);
    canvas.style.cursor = roiCursor(hit?.hit ?? "create");
    return;
  }
  if (!pt) {
    canvas.style.cursor = "crosshair";
    return;
  }
  const draft = draftRoiRect();
  const editable = draft && roiBoundaryVisible(draft, view) ? draft : null;
  const action = resolveIdleImagePointerAction({
    bgMethod: S.img.bgMethod,
    userBgRects: S.img.bgRects,
    roi: editable,
    point: pt,
    hitPx: roiEditHitPx(canvas, view),
    imageWidth: S.img.width,
    imageHeight: S.img.height,
  });
  canvas.style.cursor = roiCursor(idlePointerCursor(action));
}

function onRoiPointerDown(event: PointerEvent): void {
  if (event.pointerType === "mouse" && event.button !== 0) return;
  if (!event.isPrimary) return;
  const canvas = event.target instanceof Element ? event.target.closest<HTMLCanvasElement>("#img-canvas") : null;
  if (!canvas || S.tab !== "image" || S.img.busy || !S.img.loaded || S.img.width <= 0 || S.img.height <= 0) return;
  const overlay = overlayFromResult();
  const view = imageDisplayView(S.img.width, S.img.height, overlay);
  const pt = canvasClientToImagePx(canvas, event.clientX, event.clientY, view);
  if (!pt) return;
  blurFocusedRoiInput();
  const normalized = normalizeImageDrawTarget(S.img.drawTarget, S.img.bgMethod);
  let target: ImageDrawTarget = normalized;
  let editable: OverlayRect | null = null;
  let hit: RoiHandle | "move" | null = null;
  let bgRectIndex: number | null = null;
  if (normalized === "bg-rect") {
    const bgHit = hitBgRectEdit(pt, roiEditHitPx(canvas, view), S.img.width, S.img.height);
    if (bgHit) {
      editable = bgHit.rect;
      hit = bgHit.hit;
      bgRectIndex = bgHit.index;
      if (S.img.activeBgRectIndex !== bgHit.index) {
        S.img = { ...S.img, activeBgRectIndex: bgHit.index };
        refreshImageOverlay();
      }
    }
  } else {
    const draft = draftRoiRect();
    const roi = draft && roiBoundaryVisible(draft, view) ? draft : null;
    const action = resolveIdleImagePointerAction({
      bgMethod: S.img.bgMethod,
      userBgRects: S.img.bgRects,
      roi,
      point: pt,
      hitPx: roiEditHitPx(canvas, view),
      imageWidth: S.img.width,
      imageHeight: S.img.height,
    });
    if (action.kind === "bg-rect") {
      editable = action.rect;
      hit = action.hit;
      bgRectIndex = action.index;
      target = "bg-rect";
      if (S.img.activeBgRectIndex !== action.index) {
        S.img = { ...S.img, activeBgRectIndex: action.index };
        refreshImageOverlay();
      }
    } else if (action.kind === "roi-resize") {
      editable = action.rect;
      hit = action.handle;
    } else if (action.kind === "roi-move") {
      editable = action.rect;
      hit = "move";
    }
  }
  const kind: RoiDragKind = hit === "move" ? "move" : hit ? "resize" : "create";
  event.preventDefault();
  canvas.setPointerCapture(event.pointerId);
  canvas.style.cursor = roiCursor(hit ?? "create");
  roiDrag = {
    pointerId: event.pointerId,
    startClientX: event.clientX,
    startClientY: event.clientY,
    startX: pt.x,
    startY: pt.y,
    currentX: pt.x,
    currentY: pt.y,
    moved: false,
    kind,
    handle: hit && hit !== "move" ? hit : null,
    origin: kind === "create" ? null : editable,
    target,
    bgRectIndex,
  };
}

function onRoiPointerMove(event: PointerEvent): void {
  if (!roiDrag || event.pointerId !== roiDrag.pointerId) {
    updateRoiHoverCursor(event);
    return;
  }
  event.preventDefault();
  const canvas = document.querySelector<HTMLCanvasElement>("#img-canvas");
  if (!canvas) return;
  const overlay = overlayFromResult();
  const view = imageDisplayView(S.img.width, S.img.height, overlay);
  const pt = canvasClientToImagePx(canvas, event.clientX, event.clientY, view);
  if (!pt) return;
  roiDrag.currentX = pt.x;
  roiDrag.currentY = pt.y;
  if (!roiDrag.moved) {
    const slop = Math.hypot(event.clientX - roiDrag.startClientX, event.clientY - roiDrag.startClientY);
    if (slop < ROI_DRAG_SLOP_PX) return;
    roiDrag.moved = true;
  }
  const live = liveRoiRect();
  if (live) {
    if (roiDrag.target === "bg-rect" && roiDrag.bgRectIndex !== null) paintDraftBgRectInputs(live, roiDrag.bgRectIndex);
    else if (roiDrag.target === "roi") paintDraftRoiInputs(live);
  }
  refreshImageOverlay();
}

function onRoiPointerUp(event: PointerEvent): void {
  if (!roiDrag || event.pointerId !== roiDrag.pointerId) return;
  const drag = roiDrag;
  const canvas = document.querySelector<HTMLCanvasElement>("#img-canvas");
  if (canvas?.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
  const live = drag.moved ? liveRoiRect() : null;
  roiDrag = null;
  if (drag.target === "bg-rect") {
    if (!live) {
      rerender();
      return;
    }
    let bgRects: OverlayRect[];
    let activeBgRectIndex: number;
    if (drag.bgRectIndex === null) {
      bgRects = [...S.img.bgRects, live];
      activeBgRectIndex = bgRects.length - 1;
    } else {
      bgRects = S.img.bgRects.map((rect, index) => (index === drag.bgRectIndex ? live : rect));
      activeBgRectIndex = drag.bgRectIndex;
    }
    S.img = { ...S.img, bgRects, activeBgRectIndex };
    rerender();
    return;
  }
  if (!live) {
    refreshImageOverlay();
    updateRoiHoverCursor(event);
    return;
  }
  S.img = {
    ...S.img,
    roiMode: "rect",
    roiX0: String(live.x0),
    roiY0: String(live.y0),
    roiW: String(live.width),
    roiH: String(live.height),
  };
  rerender();
}

// ── event wiring ──────────────────────────────────────────

// File drag & drop: dropping a .zmx/.agf/.json onto a marked textarea loads
// its text; anywhere else the default browser navigation (opening the file
// in a new tab) is suppressed.
// Info panels ("i") are placed inside the window when shown, so a scrolling
// column or the window's bottom edge never cuts an explanation off.
installInfoPanelPositioning();
document.addEventListener("dragover", (event) => {
  event.preventDefault();
  const zone = event.target instanceof Element ? event.target.closest("[data-drop]") : null;
  if (event.dataTransfer) event.dataTransfer.dropEffect = zone ? "copy" : "none";
});
// [I5a] inv-text-drop begin
document.addEventListener("drop", (event) => {
  event.preventDefault();
  const zone = event.target instanceof Element ? event.target.closest("[data-drop]") : null;
  const file = event.dataTransfer?.files?.[0];
  if (!zone || !file) return;
  const dropKey = zone.getAttribute("data-drop");
  if (dropKey === "image-file" || dropKey === "caustic-files") return;
  if (file.size > 5 * 1024 * 1024) return;
  if (dropKey) void decodeImportFile(file).then((text) => applyImportedText(dropKey, text));
});
// [I5a] inv-text-drop end

// Image analyzer drop zone (binary): the text-drop handler above is only for
// zmx/agf/json textareas, so the analyzer gets its own listener with its own
// size cap and visible error reporting.
document.addEventListener("drop", (event) => {
  const zone = event.target instanceof Element ? event.target.closest("[data-drop]") : null;
  if (!zone || zone.getAttribute("data-drop") !== "image-file") return;
  const file = event.dataTransfer?.files?.[0];
  if (!file) return;
  event.preventDefault();
  void loadImageFile(file);
});

// [I5a] R10.3 begin
document.addEventListener("drop", (event) => {
  const zone = event.target instanceof Element ? event.target.closest("[data-drop]") : null;
  if (!zone || zone.getAttribute("data-drop") !== "caustic-files") return;
  const files = [...(event.dataTransfer?.files ?? [])].filter((file) => isImageFileName(file.name));
  if (files.length === 0) return;
  event.preventDefault();
  void ingestCausticFiles(files);
});
// [I5a] R10.3 end

// [I5a] inv-text-import begin
// Zemax exports are frequently UTF-16 (BOM FF FE); file.text() would decode
// them as UTF-8 garbage. Sniff the BOM and decode accordingly.
async function decodeImportFile(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const encoding =
    bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe
      ? "utf-16le"
      : bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff
        ? "utf-16be"
        : "utf-8";
  return new TextDecoder(encoding).decode(bytes).replace(/^﻿/, "");
}

function applyImportedText(key: string, text: string): void {
  if (key === "zmxText") S.imp = { ...S.imp, zmxText: text, zmx: null };
  else if (key === "agfText") S.imp = { ...S.imp, agfText: text, agf: null };
  else if (key === "importDraft") S.importDraft = text;
  else return;
  rerender();
}

function pickImportFile(key: string): void {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = key === "agfText" ? ".agf,.txt" : key === "importDraft" ? ".json,.txt" : ".zmx,.txt";
  input.addEventListener("change", () => {
    const file = input.files?.[0];
    if (!file || file.size > 5 * 1024 * 1024) return;
    void decodeImportFile(file).then((text) => applyImportedText(key, text));
  });
  input.click();
}
// [I5a] inv-text-import end

app.addEventListener("click", (event) => {
  const target = event.target instanceof Element ? event.target : null;
  if (!target) return;
  if (target.classList.contains("modal-backdrop")) {
    if (S.caustic.overrideOpen) {
      actions["caustic-override-cancel"]("");
      return;
    }
    actions["close-modal"]("");
    return;
  }
  const actEl = target.closest<HTMLElement>("[data-act]");
  if (!actEl) return;
  const act = actEl.dataset.act;
  // data-arg is the documented click payload; the part-A background-rectangle
  // rows carry their row index in data-i (landed view markup), so fall back to
  // it before the empty default. No existing data-act handler used data-i, so
  // this is additive.
  if (act && actions[act]) actions[act](actEl.dataset.arg ?? actEl.dataset.i ?? "");
});

app.addEventListener("keydown", (event) => {
  if (event.key !== "Enter" && event.key !== " ") return;
  const target = event.target instanceof HTMLElement ? event.target : null;
  if (!target?.matches(".img-drop[data-act], .ctable-drop[data-act]")) return;
  event.preventDefault();
  const act = target.dataset.act;
  if (act && actions[act]) actions[act]("");
});

document.addEventListener("keydown", (event) => {
  if (S.tab !== "caustic" || !S.caustic.viewerOpen || S.caustic.overrideOpen) return;
  const target = event.target;
  if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) return;
  if (event.key === "Escape") {
    event.preventDefault();
    actions["caustic-view-close"]("");
    return;
  }
  if (event.key === "ArrowLeft") {
    event.preventDefault();
    actions["caustic-view-prev"]("");
    return;
  }
  if (event.key === "ArrowRight") {
    event.preventDefault();
    actions["caustic-view-next"]("");
    return;
  }
  if (event.key === "b" || event.key === "B") {
    event.preventDefault();
    actions["caustic-view-mode"](S.caustic.viewerShowCorrected ? "raw" : "corrected");
  }
});

app.addEventListener("input", (event) => {
  const target = event.target;
  if (!(target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement)) return;
  const key = target.dataset.k;
  if (!key) return;
  if (!applyField(key, target.value)) return;
  // 1C-G/3: a pure draft keystroke changes nothing that is rendered, so it does
  // not re-render at all. The commit on change/blur is what redraws the tab.
  if (currentInputIsCausticDraft) return;
  if (currentInputUsesNumericDraft) deferNumericDraftRerender();
  else rerender();
});

app.addEventListener("change", (event) => {
  const target = event.target;
  if (!(target instanceof HTMLSelectElement)) return;
  const key = target.dataset.k;
  if (!key) return;
  if (applyField(key, target.value)) rerender();
});

// [I4b] The measurement-train controls and the setup switch.
app.addEventListener("change", (event) => {
  const target = event.target;
  if (!(target instanceof HTMLInputElement || target instanceof HTMLSelectElement)) return;
  const act = target.dataset.act;
  if (act === undefined) return;
  if (act !== "caustic-setup-mode" && !act.startsWith("caustic-train-")) return;
  handleTrainControlChange(target);
});

// I-56 commit: a caustic source parameter is taken over on change and on blur,
// never on a keystroke, because taking it over discards the results computed
// with the previous value. Both listeners are idempotent - the second one sees
// the value already in the state and returns the identical object.
// [I5a] dep-caustic-discard-confirm begin
/**
 * U-05: label of the field a commit is about, for the confirmation question.
 */
function causticParamLabel(T: Strings, key: string): string {
  if (key === "causticPitchX") return T.causticPitchX;
  if (key === "causticPitchY") return T.causticPitchY;
  if (key === "causticWavelength") return T.wavelengthUm;
  if (key === "causticZRef") return T.causticZRef;
  if (key === "causticPower") return T.causticPower;
  const row = parseCausticRowParam(key);
  if (row?.field === "zMm") return "z";
  if (row?.field === "pageIndex") return T.causticColPage;
  if (row?.field === "groupId") return T.causticColGroup;
  return key;
}

/**
 * U-05: a commit that would throw measured frames away now asks first, naming
 * the field, the old value, the new value and how many evaluations are at
 * stake. On "cancel" the field is put back to the committed value and nothing
 * is discarded — the way back the operator did not have before.
 */
// The same edit reaches the commit twice (change, then blur), and after a
// decline the detached input still carries the rejected text. One "no" answers
// for that exact (field, value) pair until a different value arrives.
let causticDeclinedCommit: { key: string; raw: string } | null = null;

function confirmCausticDiscard(key: string, raw: string): boolean {
  const impact = causticDiscardImpact(S.caustic, key, raw);
  if (!causticDiscardNeedsConfirm(impact) || impact === null) {
    if (causticDeclinedCommit?.key === key) causticDeclinedCommit = null;
    return true;
  }
  if (causticDeclinedCommit?.key === key && causticDeclinedCommit.raw === raw) return false;
  const T = strings(S.lang);
  const question = T.causticDiscardConfirm({
    label: causticParamLabel(T, key),
    from: impact.previous.trim() === "" ? "—" : impact.previous,
    to: raw.trim() === "" ? "—" : raw,
    count: impact.observationCount,
  });
  if (window.confirm(question)) {
    causticDeclinedCommit = null;
    return true;
  }
  // Put the field back to the value the results were computed with.
  causticDeclinedCommit = { key, raw };
  const { [key]: _rejected, ...rest } = S.drafts;
  S.drafts = rest;
  rerender();
  return false;
}
// [I5a] dep-caustic-discard-confirm end

// [I5a] R09.6 begin
function commitCausticTextParam(key: string, raw: string): boolean {
  const pageIndex = parseCausticRowParam(key)?.field === "pageIndex" ? campaignPageInputToIndex(raw) : null;
  const committed = pageIndex !== null ? String(pageIndex) : parseCausticRowParam(key)?.field === "pageIndex" ? "invalid" : raw;
  if (!confirmCausticDiscard(key, committed)) return false;
  // Stage 5a: pitch, z and page are the "observation-input" row, wavelength,
  // z_ref and group the "fit-input" row (a running observation keeps going),
  // the campaign power no row at all; state.ts decides, R09.1 applies V and P.
  return commitCausticInput((state, log) => commitCausticParam(state, key, committed, log));
}
// [I5a] R09.6 end

function causticParamKeyOf(target: EventTarget | null): string | null {
  if (!(target instanceof HTMLInputElement)) return null;
  const key = target.dataset.k;
  return key !== undefined && isCausticDraftParam(key) ? key : null;
}

// [UX-C] Enter / arrows in campaign z/page/group fields
app.addEventListener("keydown", (event) => {
  if (event.key !== "Enter" && event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
  const key = causticParamKeyOf(event.target);
  if (key === null) return;
  const param = parseCausticRowParam(key);
  if (param === null) return;
  if ((event.key === "ArrowUp" || event.key === "ArrowDown") && param.field !== "zMm") return;
  event.preventDefault();
  const raw = (event.target as HTMLInputElement).value;
  const changed = commitCausticTextParam(key, raw);
  const { [key]: _dropped, ...rest } = S.drafts;
  S.drafts = rest;
  const groups = campaignTableZGroups(S.caustic.rows);
  const loaded = new Set(S.caustic.files.filter((f) => f.loaded).map((f) => f.sourceFileId));
  const direction: -1 | 1 = event.key === "ArrowUp" ? -1 : 1;
  const nextKey = adjacentZFieldKey(
    groups,
    S.caustic.zGroupOpen,
    S.caustic.observations,
    loaded,
    param.id,
    direction,
  );
  if (nextKey) {
    const node = document.querySelector<HTMLInputElement>(`[data-k="${CSS.escape(nextKey)}"]`);
    node?.focus();
  }
  if (changed || param.field === "zMm") rerender();
});
// [/UX-C]

app.addEventListener("change", (event) => {
  const key = causticParamKeyOf(event.target);
  if (key === null) return;
  const changed = commitCausticTextParam(key, (event.target as HTMLInputElement).value);
  const { [key]: _dropped, ...rest } = S.drafts;
  S.drafts = rest;
  if (changed) rerender();
});

app.addEventListener("focusout", (event) => {
  const key = causticParamKeyOf(event.target);
  if (key === null) return;
  if (!commitCausticTextParam(key, (event.target as HTMLInputElement).value)) return;
  const rel = event.relatedTarget as HTMLElement | null;
  if (rel && rel.closest("[data-act]")) return;
  rerender();
});

// Image page commit: the page input is a blur-less text field, so the
// re-decode runs on the change event instead of every keystroke.
app.addEventListener("change", (event) => {
  const target = event.target;
  if (!(target instanceof HTMLInputElement) || target.dataset.k !== "imgPage") return;
  if (S.img.loaded) void reDecodeImage();
});

app.addEventListener("focusout", (event) => {
  const target = event.target as HTMLElement | null;
  if (!target?.dataset?.blur) return;
  cancelDeferredNumericDraftRerender();
  // The z-sequence helper keeps its three texts until its fill button is used.
  const kept = draftsAfterBlur(S.drafts);
  if (Object.keys(S.drafts).length === Object.keys(kept).length && !S.copied) return;
  S.drafts = kept;
  S.copied = false;
  const rel = event.relatedTarget as HTMLElement | null;
  // if focus moves to an action button, its click handler re-renders — a
  // re-render here would destroy the button before the click lands
  if (rel && rel.closest("[data-act]")) return;
  rerender();
});

app.addEventListener("focusout", (event) => {
  const target = event.target;
  if (!(target instanceof HTMLInputElement)) return;
  const key = target.dataset.k ?? "";
  if (key !== "imgRoiX0" && key !== "imgRoiY0" && key !== "imgRoiW" && key !== "imgRoiH") return;
  const st = S.img;
  if (st.roiMode !== "rect" || st.width <= 0 || st.height <= 0) return;
  const resolved = resolveTypedRoi(st.roiX0, st.roiY0, st.roiW, st.roiH, st.width, st.height);
  if (resolved.kind !== "clamped") return;
  S.img = commitClampedRoi(st, resolved.rect);
  const rel = event.relatedTarget as HTMLElement | null;
  if (rel && rel.closest("[data-act]")) return;
  rerender();
});

app.addEventListener("mousemove", (event) => onPlotMove(event));
app.addEventListener("pointerdown", (event) => onRoiPointerDown(event));
document.addEventListener("pointermove", (event) => onRoiPointerMove(event));
document.addEventListener("pointerup", (event) => onRoiPointerUp(event));
document.addEventListener("pointercancel", (event) => onRoiPointerUp(event));
app.addEventListener("mouseout", (event) => {
  const from = (event.target as Element | null)?.closest?.("#env-plot");
  const to = (event.relatedTarget as Element | null)?.closest?.("#env-plot");
  if (from && !to) {
    document.querySelector("#hover-line")?.setAttribute("visibility", "hidden");
    const text = document.querySelector<HTMLElement>("#hover-text");
    if (text) text.textContent = "";
  }
});

render();

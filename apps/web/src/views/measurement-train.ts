/**
 * Measurement train view (Plan v2, Track O, Stage 4).
 *
 * Requirements:
 * - Individually renderable pure view function; no mutation of application state.
 * - Displays two comparison columns:
 *     Left: measured values (`data-beam="measured"`)
 *     Right: source values (`data-beam="source"`)
 *   Before adoption: 'An der Quelle (zurückgerechnet)' / 'At the source (back-calculated)'
 *   After adoption: 'An der Quelle (übernommen)' / 'At the source (adopted)'
 * - Explicitly separates w₀ and D4σ,₀ = 2w₀.
 * - M² remains visible even when source is blocked.
 * - Blocked model/condition cannot be adopted as source even with review checkbox checked.
 * - A shut source button always names its reason NEXT TO THE BUTTON, filled source
 *   column or not (finding C3): the gate refuses the adoption, not the calculation,
 *   so the numbers stay and the reason is not hidden inside an empty column.
 * - Dedicated action for adopting at measurement plane.
 * - Renders diagnostics: V², nonlinear spread, probe status, required accuracy, focal probe, focal advice.
 * - Every shipped label goes through `Strings` (T); the view holds no fixed-language text.
 * - Stage 5c: the declarations of the fresh path (editable) or of the archived
 *   contract (read-only, with "declare again"), and the per-plane repeat report.
 *   The existing review checkbox is reused, not duplicated; contract refusals
 *   join the one blocked-reason element.
 */

import type { Strings } from "../i18n.ts";
import type {
  PreparedRecoveryContract,
  RecoveryRepeatReport,
  SimulationWarning,
} from "../../../../packages/api/src/index.ts";
import {
  RECOVERY_DECLARATION_ACTS,
  type MeasurementTrainFormDraft,
  type RecoveryDeclarationView,
} from "../measurement-train-form.ts";
import { localizeNumber } from "../format.ts";
import { infoIcon } from "./ui.ts";

export const MEASUREMENT_TRAIN_ACTIONS = [
  "caustic-train-optic-kind",
  "caustic-train-focal-length",
  "caustic-train-aperture-radius",
  "caustic-train-source-to-entry",
  "caustic-train-entry-z",
  "caustic-train-uncertainty-kind",
  "caustic-train-uncertainty-value",
  "caustic-train-import-zmx",
  "caustic-train-adopt-source",
  "caustic-train-adopt-measured",
  "caustic-train-review-confirm",
  "caustic-train-open-beamline",
  // Stage 5c: three declaration controls (committed on `change`) and one button.
  "caustic-train-declare-axes",
  "caustic-train-geometry-dependence",
  "caustic-train-measurement-independence",
  "caustic-train-declare-again",
] as const;

export type MeasurementTrainAction = (typeof MEASUREMENT_TRAIN_ACTIONS)[number];

/**
 * One measurement-train notice, already rendered in the operator's language.
 *
 * The seven recovery codes are WARNINGS with their own severity, not errors:
 * a sensitivity probe, an aperture reserve or a focal-length advice says
 * something about the result, it does not say the run failed. They used to be
 * pushed into the campaign's error list, where an informational advice looked
 * exactly like a refusal. The severity travels with the line so the card can
 * show each one as what it is, and the code travels with it so a test — and a
 * support case — can name the line without parsing its sentence.
 *
 * The text is produced by the package renderer (`renderRecoveryWarningMessage`),
 * numbers included; nothing here re-renders or re-computes it.
 */
export type RecoveryWarningLine = {
  code: string;
  severity: "info" | "warning" | "error";
  text: string;
};

export type BeamAxisMetrics = {
  w0Mm: number;
  d4sigmaMm: number;
  z0Mm: number;
  m2: number;
  rayleighMm?: number;
  thetaMrad?: number;
};

export type MeasurementTrainResultViewmodel = {
  measured: {
    x: BeamAxisMetrics;
    y: BeamAxisMetrics;
  };
  recovered: {
    x: BeamAxisMetrics;
    y: BeamAxisMetrics;
  } | null;
  adopted: boolean;
  adoptableAsSource: boolean;
  stage: "footnote" | "warning" | "blocked-as-source";
  uncertaintyStatus?: "complete" | "review";
  reviewConfirmed?: boolean;
  /**
   * Stage 5c: the adoption gate's own answer that this source needs the
   * explicit release (main.ts `recoveryAdoptionDecision`). A model or aperture
   * review reason makes a source conditional even at conditioning stage
   * "footnote"; without this field the view falls back to stage and
   * uncertainty status, as before.
   */
  reviewRequired?: boolean;
  /**
   * Stage 5c (Sol condition e): the adoption gate's own answer for "use at the
   * measurement plane" (main.ts `recoveryAdoptionDecision(...).measured`). A
   * model block closes that button as well, so it is rendered disabled when
   * this is false; the click handler keeps its refusal as the second guard.
   * Undefined keeps the button open, as before.
   */
  measuredAdoptable?: boolean;
  blockedReason?: string;

  // Diagnostics
  magnificationV2?: { x: number; y: number };
  waistSpreadPercent?: { x: number; y: number };
  positionSpreadMm?: { x: number; y: number };
  probeUsed?: boolean;
  probeMm?: number;
  neededEntryZMm?: number | null;
  focalProbe?: {
    waistFromExitMm: number;
    backFocalLengthMm: number;
    deltaMm: number;
  };
  focalAdvice?: {
    currentFocalMm: number;
    suggestedFocalMm: number;
    currentToleranceUm: number | null;
    suggestedToleranceUm: number | null;
  } | null;
  warnings?: SimulationWarning[];
  /** The recovery notices of this run, with their own severity (see above). */
  recoveryWarnings?: RecoveryWarningLine[];

  // Stage 5c. All optional, so a caller that predates the fresh path keeps
  // compiling and renders exactly as before.
  /**
   * The declarations on screen: the fresh draft (editable) or, when
   * `contract.origin` is "archive", the archived ones (read-only).
   */
  declarations?: RecoveryDeclarationView;
  /** Origin of the prepared contract; `null` when none could be prepared. */
  contract?: Pick<PreparedRecoveryContract, "origin" | "archive"> | null;
  /** The per-plane repeat report of the prepared contract, as the package counted it. */
  repeats?: readonly RecoveryRepeatReport[];
  /**
   * Refusals of the contract preparation, already rendered in the operator's
   * language (`renderRecoveryReason`). They join the blocked-reason element,
   * each at most once.
   */
  contractReasons?: readonly string[];
  /**
   * Contract findings that do NOT block, already rendered (for instance a
   * foreign archive that the fresh declarations replace). Shown in the
   * declarations block, never in the blocked-reason element.
   */
  contractNotes?: readonly string[];
  /**
   * Offer "declare assumptions again" outside the archive mode as well, for
   * instance after a damaged archive or a changed train refused reuse. main.ts
   * decides; the view only shows the button. In the archive mode it is always
   * offered.
   */
  offerDeclareAgain?: boolean;
};

function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function fmtVal(val: number | undefined | null, decimals = 4): string {
  if (val === undefined || val === null || !Number.isFinite(val)) return "—";
  return val.toFixed(decimals);
}

/**
 * Renders the two comparison columns (measured vs source).
 */
export function renderRecoveryResultsTable(
  T: Strings,
  vm: MeasurementTrainResultViewmodel,
): string {
  const sourceColTitle = vm.adopted
    ? T.trainColSourceAdopted
    : T.trainColSourceRecovered;

  const mx = vm.measured.x;
  const my = vm.measured.y;
  const rx = vm.recovered?.x;
  const ry = vm.recovered?.y;

  return `
  <div class="recovery-comparison-grid" style="display: grid; grid-template-columns: 1fr 1fr; gap: 16px; margin-top: 12px;">
    <!-- MEASURED COLUMN -->
    <div class="recovery-column" data-beam="measured" style="background: rgba(255,255,255,0.02); border: 1px solid #1e2634; border-radius: 6px; padding: 12px;">
      <div style="font-weight: 600; font-size: 13px; color: #8b94a3; margin-bottom: 8px; text-transform: uppercase; letter-spacing: 0.05em;">
        ${esc(T.trainColMeasured)}
      </div>
      <table class="caustic-table" style="width: 100%; border-collapse: collapse;">
        <thead>
          <tr>
            <th style="text-align: left; padding: 4px 8px; color: #5c6675;">Parameter</th>
            <th style="text-align: right; padding: 4px 8px; color: #5c6675;">X</th>
            <th style="text-align: right; padding: 4px 8px; color: #5c6675;">Y</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td style="padding: 4px 8px; color: #a2b0c3;">w₀ (mm)</td>
            <td style="text-align: right; padding: 4px 8px; font-family: 'IBM Plex Mono', monospace;">${esc(fmtVal(mx.w0Mm))}</td>
            <td style="text-align: right; padding: 4px 8px; font-family: 'IBM Plex Mono', monospace;">${esc(fmtVal(my.w0Mm))}</td>
          </tr>
          <tr>
            <td style="padding: 4px 8px; color: #a2b0c3;">D4σ,₀ (2w₀, mm)</td>
            <td style="text-align: right; padding: 4px 8px; font-family: 'IBM Plex Mono', monospace; font-weight: 600;">${esc(fmtVal(mx.d4sigmaMm))}</td>
            <td style="text-align: right; padding: 4px 8px; font-family: 'IBM Plex Mono', monospace; font-weight: 600;">${esc(fmtVal(my.d4sigmaMm))}</td>
          </tr>
          <tr>
            <td style="padding: 4px 8px; color: #a2b0c3;">z₀ (mm)</td>
            <td style="text-align: right; padding: 4px 8px; font-family: 'IBM Plex Mono', monospace;">${esc(fmtVal(mx.z0Mm))}</td>
            <td style="text-align: right; padding: 4px 8px; font-family: 'IBM Plex Mono', monospace;">${esc(fmtVal(my.z0Mm))}</td>
          </tr>
          <tr>
            <td style="padding: 4px 8px; color: #a2b0c3;">${esc(T.trainBeamQualityFactor)}</td>
            <td style="text-align: right; padding: 4px 8px; font-family: 'IBM Plex Mono', monospace;">${esc(fmtVal(mx.m2, 3))}</td>
            <td style="text-align: right; padding: 4px 8px; font-family: 'IBM Plex Mono', monospace;">${esc(fmtVal(my.m2, 3))}</td>
          </tr>
          ${
            mx.rayleighMm !== undefined
              ? `<tr>
            <td style="padding: 4px 8px; color: #a2b0c3;">z_R (mm)</td>
            <td style="text-align: right; padding: 4px 8px; font-family: 'IBM Plex Mono', monospace;">${esc(fmtVal(mx.rayleighMm))}</td>
            <td style="text-align: right; padding: 4px 8px; font-family: 'IBM Plex Mono', monospace;">${esc(fmtVal(my.rayleighMm))}</td>
          </tr>`
              : ""
          }
        </tbody>
      </table>
    </div>

    <!-- SOURCE COLUMN -->
    <div class="recovery-column" data-beam="source" style="background: rgba(255,255,255,0.02); border: 1px solid #1e2634; border-radius: 6px; padding: 12px;">
      <div style="font-weight: 600; font-size: 13px; color: ${vm.adopted ? "#5ce1a0" : "#4a9eff"}; margin-bottom: 8px; text-transform: uppercase; letter-spacing: 0.05em;">
        ${esc(sourceColTitle)}
      </div>
      ${
        rx && ry
          ? `<table class="caustic-table" style="width: 100%; border-collapse: collapse;">
        <thead>
          <tr>
            <th style="text-align: left; padding: 4px 8px; color: #5c6675;">Parameter</th>
            <th style="text-align: right; padding: 4px 8px; color: #5c6675;">X</th>
            <th style="text-align: right; padding: 4px 8px; color: #5c6675;">Y</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td style="padding: 4px 8px; color: #a2b0c3;">w₀ (mm)</td>
            <td style="text-align: right; padding: 4px 8px; font-family: 'IBM Plex Mono', monospace;">${esc(fmtVal(rx.w0Mm))}</td>
            <td style="text-align: right; padding: 4px 8px; font-family: 'IBM Plex Mono', monospace;">${esc(fmtVal(ry.w0Mm))}</td>
          </tr>
          <tr>
            <td style="padding: 4px 8px; color: #a2b0c3;">D4σ,₀ (2w₀, mm)</td>
            <td style="text-align: right; padding: 4px 8px; font-family: 'IBM Plex Mono', monospace; font-weight: 600;">${esc(fmtVal(rx.d4sigmaMm))}</td>
            <td style="text-align: right; padding: 4px 8px; font-family: 'IBM Plex Mono', monospace; font-weight: 600;">${esc(fmtVal(ry.d4sigmaMm))}</td>
          </tr>
          <tr>
            <td style="padding: 4px 8px; color: #a2b0c3;">z₀ (mm)</td>
            <td style="text-align: right; padding: 4px 8px; font-family: 'IBM Plex Mono', monospace;">${esc(fmtVal(rx.z0Mm))}</td>
            <td style="text-align: right; padding: 4px 8px; font-family: 'IBM Plex Mono', monospace;">${esc(fmtVal(ry.z0Mm))}</td>
          </tr>
          <tr>
            <td style="padding: 4px 8px; color: #a2b0c3;">${esc(T.trainBeamQualityFactor)}</td>
            <td style="text-align: right; padding: 4px 8px; font-family: 'IBM Plex Mono', monospace;">${esc(fmtVal(rx.m2, 3))}</td>
            <td style="text-align: right; padding: 4px 8px; font-family: 'IBM Plex Mono', monospace;">${esc(fmtVal(ry.m2, 3))}</td>
          </tr>
          ${
            rx.rayleighMm !== undefined
              ? `<tr>
            <td style="padding: 4px 8px; color: #a2b0c3;">z_R (mm)</td>
            <td style="text-align: right; padding: 4px 8px; font-family: 'IBM Plex Mono', monospace;">${esc(fmtVal(rx.rayleighMm))}</td>
            <td style="text-align: right; padding: 4px 8px; font-family: 'IBM Plex Mono', monospace;">${esc(fmtVal(ry.rayleighMm))}</td>
          </tr>`
              : ""
          }
        </tbody>
      </table>`
          : `<div style="padding: 16px; color: #e27d60; font-size: 12.5px;">
        ${esc(T.trainRecoveryUnavailable)}
        <div style="margin-top: 8px; color: #a2b0c3;">M² X: ${esc(fmtVal(mx.m2, 3))}, M² Y: ${esc(fmtVal(my.m2, 3))}</div>
      </div>`
      }
    </div>
  </div>`;
}

/**
 * Renders diagnostic indicators: V², position spread, probe, focal advice.
 */
export function renderRecoveryDiagnostics(
  T: Strings,
  vm: MeasurementTrainResultViewmodel,
): string {
  const items: string[] = [];

  if (vm.magnificationV2) {
    items.push(`
      <div class="recovery-diagnostic-item" style="padding: 6px 12px; background: rgba(0,0,0,0.2); border-radius: 4px;">
        <span style="color: #7b889b; font-size: 11px;">${esc(T.trainV2Label)}</span>:
        <span style="font-family: 'IBM Plex Mono', monospace; font-weight: 600; color: #e7ecf4;">
          X: ${esc(fmtVal(vm.magnificationV2.x, 2))}, Y: ${esc(fmtVal(vm.magnificationV2.y, 2))}
        </span>
      </div>`);
  }

  if (vm.waistSpreadPercent) {
    items.push(`
      <div class="recovery-diagnostic-item" style="padding: 6px 12px; background: rgba(0,0,0,0.2); border-radius: 4px;">
        <span style="color: #7b889b; font-size: 11px;">${esc(T.trainWaistSpreadLabel)}</span>:
        <span style="font-family: 'IBM Plex Mono', monospace; font-weight: 600; color: #e7ecf4;">
          ±${esc(fmtVal(vm.waistSpreadPercent.x, 1))}% (X), ±${esc(fmtVal(vm.waistSpreadPercent.y, 1))}% (Y)
        </span>
      </div>`);
  }

  if (vm.probeUsed) {
    items.push(`
      <div class="recovery-diagnostic-item" style="padding: 6px 12px; background: rgba(242, 179, 61, 0.1); border: 1px solid rgba(242, 179, 61, 0.3); border-radius: 4px;">
        <span style="color: #f2b33d; font-size: 11px;">${esc(T.trainProbeLabel)}</span>:
        <span style="font-family: 'IBM Plex Mono', monospace; color: #f2b33d;">±${esc(fmtVal(vm.probeMm ?? 0.1, 2))} mm</span>
      </div>`);
  }

  if (vm.neededEntryZMm !== undefined && vm.neededEntryZMm !== null) {
    items.push(`
      <div class="recovery-diagnostic-item" style="padding: 6px 12px; background: rgba(0,0,0,0.2); border-radius: 4px;">
        <span style="color: #7b889b; font-size: 11px;">${esc(T.trainNeededEntryZLabel)}</span>:
        <span style="font-family: 'IBM Plex Mono', monospace; color: #e7ecf4;">±${esc(fmtVal(vm.neededEntryZMm * 1000, 1))} µm</span>
      </div>`);
  }

  if (vm.focalAdvice) {
    const { suggestedFocalMm, currentFocalMm, suggestedToleranceUm, currentToleranceUm } = vm.focalAdvice;
    if (suggestedToleranceUm !== null && currentToleranceUm !== null) {
      items.push(`
        <div class="recovery-diagnostic-item" style="padding: 6px 12px; background: rgba(74, 158, 255, 0.1); border: 1px solid rgba(74, 158, 255, 0.3); border-radius: 4px;">
          <span style="color: #4a9eff; font-size: 11px;">${esc(T.trainFocalAdviceLabel)}</span>:
          <span style="color: #c9d6e4; font-size: 11.5px;">${esc(
            T.trainFocalAdviceLine({
              suggestedFocalMm: fmtVal(suggestedFocalMm, 0),
              currentFocalMm: fmtVal(currentFocalMm, 0),
              suggestedToleranceUm: fmtVal(suggestedToleranceUm, 0),
              currentToleranceUm: fmtVal(currentToleranceUm, 0),
            }),
          )}</span>
        </div>`);
    }
  }

  if (items.length === 0) return "";
  return `<div class="recovery-diagnostics-bar" style="display: flex; flex-wrap: wrap; gap: 8px; margin-top: 12px;">${items.join("")}</div>`;
}

/** Colour of a notice row, keyed by its own severity. */
const SEVERITY_TONE: Record<RecoveryWarningLine["severity"], { text: string; border: string; background: string }> = {
  info: { text: "#4a9eff", border: "rgba(74, 158, 255, 0.3)", background: "rgba(74, 158, 255, 0.08)" },
  warning: { text: "#f2b33d", border: "rgba(242, 179, 61, 0.3)", background: "rgba(242, 179, 61, 0.08)" },
  error: { text: "#e27d60", border: "rgba(226, 125, 96, 0.35)", background: "rgba(226, 125, 96, 0.08)" },
};

function severityLabel(T: Strings, severity: RecoveryWarningLine["severity"]): string {
  if (severity === "error") return T.trainSeverityError;
  if (severity === "info") return T.trainSeverityInfo;
  return T.trainSeverityWarning;
}

/**
 * Renders the recovery notices as notices.
 *
 * Each line keeps its own severity and its own code, so an informational
 * focal-length advice is not dressed up as the refusal next to it. The card is
 * where they belong: they describe THIS back-calculation, and the campaign's
 * error box describes a run that did not happen.
 */
export function renderRecoveryWarnings(
  T: Strings,
  vm: MeasurementTrainResultViewmodel,
): string {
  const lines = vm.recoveryWarnings ?? [];
  if (lines.length === 0) return "";
  const rows = lines
    .map((line) => {
      const tone = SEVERITY_TONE[line.severity] ?? SEVERITY_TONE.warning;
      return `
      <div class="recovery-warning" data-severity="${esc(line.severity)}" data-code="${esc(line.code)}" style="display: flex; gap: 8px; align-items: baseline; padding: 6px 10px; border: 1px solid ${tone.border}; background: ${tone.background}; border-radius: 4px;">
        <span style="color: ${tone.text}; font-size: 11px; text-transform: uppercase; letter-spacing: 0.05em; white-space: nowrap;">${esc(severityLabel(T, line.severity))}</span>
        <span style="color: #c9d6e4; font-size: 12px;">${esc(line.text)}</span>
      </div>`;
    })
    .join("");
  return `
  <div class="recovery-warning-list" style="display: flex; flex-direction: column; gap: 6px; margin-top: 12px;">
    <div class="mf-sec-title">${esc(T.trainNoticesTitle)}</div>
    ${rows}
  </div>`;
}

/**
 * The reason a shut source button has to name (finding C3).
 *
 * It stands where the decision is taken — directly above the two adoption
 * buttons — and it stands there whether or not the recovered column carries
 * numbers: the gate refuses the ADOPTION, and an operator looking at two filled
 * columns and a grey button must not have to guess why. The sentence is the one
 * the viewmodel already carries (main.ts builds it from the adoption decision);
 * the view renders it and decides nothing. It is rendered in exactly ONE place,
 * so the reason cannot drift into the source column's fallback text as well.
 *
 * Stage 5c: the refusals of the contract preparation (`contractReasons`) join
 * the same element. A sentence that the gate's reason already carries (main.ts
 * joins several reasons with " · ") is not printed a second time.
 */
export function renderRecoveryBlockedReason(T: Strings, vm: MeasurementTrainResultViewmodel): string {
  const lines: string[] = [];
  if (vm.blockedReason !== undefined && vm.blockedReason.trim() !== "") lines.push(vm.blockedReason);
  for (const reason of vm.contractReasons ?? []) {
    const text = reason.trim();
    if (text === "" || lines.some((line) => line.includes(text))) continue;
    lines.push(reason);
  }
  if (lines.length === 0) return "";
  return `
    <div class="recovery-blocked-reason" data-role="blocked-reason" style="padding: 8px 10px; margin-bottom: 12px; border: 1px solid rgba(226, 125, 96, 0.35); background: rgba(226, 125, 96, 0.08); border-radius: 4px;">
      <div class="mf-sec-title" style="color: #e27d60;">${esc(T.causticFlowReviewTitle)}</div>
      ${lines.map((line) => `<div style="color: #c9d6e4; font-size: 12.5px; margin-top: 4px;">${esc(line)}</div>`).join("")}
    </div>`;
}

/**
 * Renders adoption buttons with honesty guarantees:
 * - Blocked model/condition cannot be adopted as source even if review checkbox is checked.
 * - The reason for a shut button is rendered next to it. 
 * - Adopting at measurement plane is explicitly separated; a model block the
 *   gate reports for it (`measuredAdoptable: false`) shuts that button too.
 */
export function renderRecoveryAdoption(
  T: Strings,
  vm: MeasurementTrainResultViewmodel,
): string {
  // If adoptableAsSource is false (blocked), the source button CANNOT be enabled.
  // A release the gate asks for (reviewRequired) opens it only once confirmed.
  const needsRelease = vm.reviewRequired ?? (vm.stage === "warning" || vm.stage === "blocked-as-source");
  const canAdoptSource = vm.adoptableAsSource && (!needsRelease || vm.reviewConfirmed === true);

  const isReview = vm.reviewRequired ?? (vm.uncertaintyStatus === "review" || vm.stage === "warning");

  return `
  <div class="recovery-adoption-card" style="margin-top: 16px; padding: 12px; background: rgba(255,255,255,0.015); border: 1px solid #1f2735; border-radius: 6px;">
    ${
      isReview && vm.adoptableAsSource
        ? `<div class="caustic-check-row" style="display: flex; align-items: center; gap: 6px; margin-bottom: 12px;">
      <label class="caustic-check" style="display: flex; align-items: center; gap: 8px; cursor: pointer;">
        <input type="checkbox" data-act="caustic-train-review-confirm" ${vm.reviewConfirmed ? "checked" : ""}>
        <span style="font-size: 12.5px; color: #f2b33d;">${esc(T.trainReviewConfirm)}</span>
      </label>${infoIcon(T, "trainReviewConfirm")}
    </div>`
        : ""
    }

    ${renderRecoveryBlockedReason(T, vm)}

    <div style="display: flex; flex-wrap: wrap; gap: 10px; align-items: center;">
      <!-- Adopt back-calculated source -->
      <button
        type="button"
        class="btn-primary"
        data-act="caustic-train-adopt-source"
        ${canAdoptSource && !vm.adopted ? "" : "disabled"}
        style="font-weight: 600;"
      >
        ${esc(vm.adopted ? T.trainAdopted : T.trainAdoptSource)}
      </button>${infoIcon(T, "trainAdoptSource")}

      <!-- Adopt at measurement plane (shut only by the gate's own verdict) -->
      <button
        type="button"
        class="btn-ghost"
        data-act="caustic-train-adopt-measured"
        ${vm.measuredAdoptable === false ? "disabled" : ""}
        style="border: 1px solid #2d3848;"
      >
        ${esc(T.trainAdoptMeasured)}
      </button>${infoIcon(T, "trainAdoptMeasured")}

      ${
        vm.adopted
          ? `<button
        type="button"
        class="btn-ghost"
        data-act="caustic-train-open-beamline"
        style="color: #4a9eff;"
      >
        ${esc(T.trainOpenBeamline)} →
      </button>`
          : ""
      }
    </div>
  </div>`;
}

/**
 * Plane position as the campaign table prints it (`formatCampaignZMm` in
 * views/caustic.ts: two decimals, decimal mark of the display language), so a
 * repeat line names the same plane the operator sees in the table.
 */
function repeatPlaneZ(zMm: number): string {
  return Number.isFinite(zMm) ? localizeNumber(zMm.toFixed(2)) : "—";
}

/** One line per plane: the package's counts, printed as they come. */
function renderRepeatReport(T: Strings, repeats: readonly RecoveryRepeatReport[]): string {
  if (repeats.length === 0) return "";
  const lines = repeats
    .map(
      (report) => `
      <div data-role="repeat-line" data-group-id="${esc(report.groupId)}" data-distinct="${esc(String(report.distinctCount))}" data-required="${esc(String(report.required))}" style="color: #c9d6e4; font-size: 12px;">${esc(
        T.trainRepeatLine({
          zMm: repeatPlaneZ(report.zMm),
          distinct: String(report.distinctCount),
          required: String(report.required),
        }),
      )}</div>`,
    )
    .join("");
  return `
    <div class="recovery-repeat-report" data-role="repeat-report" style="display: flex; flex-direction: column; gap: 4px; margin-top: 12px;">${infoIcon(T, "trainRepeat")}${lines}
    </div>`;
}

/**
 * The declarations of the back-calculation (stage 5c) and what the package
 * counted for them.
 *
 * Fresh mode: the three controls the operator states the assumptions with -
 * the axes checkbox, the two-option dependence choice (never "joint-normal")
 * and the measurement-error confirmation. Archive mode (`contract.origin` is
 * "archive"): the archived declarations, read-only and without `data-act`, and
 * the one button that switches to an explicit replacement.
 *
 * The block renders and decides nothing: which declarations a contract used,
 * whether a replacement is offered and what the repeats are all come from the
 * viewmodel. It has no review checkbox of its own - the release stays with the
 * existing `caustic-train-review-confirm` in the adoption card.
 */
export function renderRecoveryDeclarations(T: Strings, vm: MeasurementTrainResultViewmodel): string {
  const archived = vm.contract?.origin === "archive";
  const declarations = vm.declarations;
  const notes = (vm.contractNotes ?? []).filter((note) => note.trim() !== "");
  const repeats = vm.repeats ?? [];
  const offerDeclareAgain = archived || vm.offerDeclareAgain === true;
  if (declarations === undefined && notes.length === 0 && repeats.length === 0 && !offerDeclareAgain) return "";

  // A read-only control carries no data-act, so no handler can ever act on it.
  const act = (name: string): string => (archived ? "disabled" : `data-act="${esc(name)}"`);
  const checked = (on: boolean): string => (on ? "checked" : "");
  const labelStyle = `display: flex; align-items: flex-start; gap: 8px; margin-top: 4px; cursor: ${archived ? "default" : "pointer"};`;
  const radioName = archived ? "caustic-train-geometry-dependence-archived" : RECOVERY_DECLARATION_ACTS.geometryDependence;

  const controls =
    declarations === undefined
      ? ""
      : `
    <div data-role="declare-axes" style="margin-top: 8px;">
      <div class="mf-sec-title caustic-lbl-info">${esc(T.trainDeclAxesLabel)}${infoIcon(T, "trainDeclAxes")}</div>
      <label class="caustic-check" style="${labelStyle}">
        <input type="checkbox" ${act(RECOVERY_DECLARATION_ACTS.axes)} ${checked(declarations.axesDecoupledDeclared)}>
        <span style="font-size: 12.5px; color: #c9d6e4;">${esc(T.trainDeclAxesStatement)}</span>
      </label>
      ${
        declarations.axesDecoupledDeclared
          ? ""
          : `<div data-role="axes-unconfirmed" style="margin-top: 4px; font-size: 12px; color: #f2b33d;">${esc(T.trainDeclAxesUnconfirmed)}</div>`
      }
      <div class="mf-note" style="margin-top: 4px; font-size: 11.5px; color: #8b94a3;">${esc(T.trainDeclAxesHelp)}</div>
    </div>

    <div data-role="geometry-dependence" role="radiogroup" aria-label="${esc(T.trainDeclGeometryLabel)}" style="margin-top: 12px;">
      <div class="mf-sec-title caustic-lbl-info">${esc(T.trainDeclGeometryLabel)}${infoIcon(T, "trainDeclGeometry")}</div>
      <label class="caustic-check" style="${labelStyle}">
        <input type="radio" name="${esc(radioName)}" ${act(RECOVERY_DECLARATION_ACTS.geometryDependence)} value="independent" ${checked(declarations.geometryDependence === "independent")}>
        <span style="font-size: 12.5px; color: #c9d6e4;">${esc(T.trainDeclGeometryIndependent)}</span>
      </label>
      <label class="caustic-check" style="${labelStyle}">
        <input type="radio" name="${esc(radioName)}" ${act(RECOVERY_DECLARATION_ACTS.geometryDependence)} value="unspecified" ${checked(declarations.geometryDependence === "unspecified")}>
        <span style="font-size: 12.5px; color: #c9d6e4;">${esc(T.trainDeclGeometryUnspecified)}</span>
      </label>
      ${
        archived && declarations.geometryDependence === "joint-normal"
          ? `<label class="caustic-check" style="${labelStyle}">
        <input type="radio" name="${esc(radioName)}" disabled value="joint-normal" checked>
        <span style="font-size: 12.5px; color: #c9d6e4;">${esc(T.trainDeclGeometryJointNormalArchived)}</span>
      </label>`
          : ""
      }
    </div>

    <div class="caustic-check-row" style="display: flex; align-items: center; gap: 6px; margin-top: 12px;">
      <label class="caustic-check" data-role="measurement-independence" style="${labelStyle}">
        <input type="checkbox" ${act(RECOVERY_DECLARATION_ACTS.measurementIndependence)} ${checked(declarations.measurementIndependenceConfirmed)}>
        <span style="font-size: 12.5px; color: #c9d6e4;">${esc(T.trainDeclMeasurementIndependence)}</span>
      </label>${infoIcon(T, "trainDeclMeasurementIndependence")}
    </div>`;

  return `
  <div class="recovery-declarations" data-role="recovery-declarations" data-mode="${archived ? "archive" : "fresh"}" style="margin-top: 16px; padding: 12px; background: rgba(255,255,255,0.015); border: 1px solid #1f2735; border-radius: 6px;">
    ${archived ? `<div class="mf-sec-title" data-role="archived-declarations-title">${esc(T.trainDeclArchivedTitle)}</div>` : ""}
    ${notes.map((note) => `<div data-role="contract-note" style="margin-top: 4px; font-size: 12px; color: #4a9eff;">${esc(note)}</div>`).join("")}
    ${controls}
    ${
      offerDeclareAgain
        ? `<div style="margin-top: 12px; display: flex; align-items: center; gap: 6px;">
      <button type="button" class="btn-ghost" data-act="caustic-train-declare-again" style="border: 1px solid #2d3848;">${esc(T.trainDeclDeclareAgain)}</button>${infoIcon(T, "trainDeclDeclareAgain")}
    </div>`
        : ""
    }
    ${renderRepeatReport(T, repeats)}
  </div>`;
}

/**
 * Full measurement-train component renderer.
 */
export function renderMeasurementTrainCard(
  T: Strings,
  draft: MeasurementTrainFormDraft,
  vm: MeasurementTrainResultViewmodel | null,
): string {
  return `
  <div class="mf-card measurement-train-card" style="margin-top: 16px;">
    <div class="mf-card-title">${esc(T.trainCardTitle)}</div>

    <!-- OPTIC FORM -->
    <div class="measurement-train-form-grid" style="display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 12px; margin-top: 12px;">
      <!-- Optic kind -->
      <div>
        <label class="mf-sec-title caustic-lbl-info">${esc(T.trainOpticType)}${infoIcon(T, "trainOptic")}</label>
        <select class="mf-select" data-act="caustic-train-optic-kind" style="width: 100%; margin-top: 4px;">
          <option value="thin-lens"${draft.opticKind === "thin-lens" ? " selected" : ""}>${esc(T.trainOpticThinLens)}</option>
          <option value="file"${draft.opticKind === "file" ? " selected" : ""}>${esc(T.trainOpticFile)}</option>
        </select>
      </div>

      ${
        draft.opticKind === "thin-lens"
          ? `<!-- Focal length -->
      <div>
        <label class="mf-sec-title caustic-lbl-info">${esc(T.trainFocalLength)} (mm)${infoIcon(T, "trainFocal")}</label>
        <input type="text" class="mf-input" data-act="caustic-train-focal-length" value="${esc(draft.focalLengthMm)}" style="width: 100%; margin-top: 4px;">
      </div>

      <!-- Clear aperture -->
      <div>
        <label class="mf-sec-title caustic-lbl-info">${esc(T.trainClearApertureRadius)} (mm)${infoIcon(T, "trainAperture")}</label>
        <input type="text" class="mf-input" data-act="caustic-train-aperture-radius" value="${esc(draft.apertureRadiusMm)}" style="width: 100%; margin-top: 4px;">
      </div>`
          : `<!-- File optic info -->
      <div>
        <label class="mf-sec-title">${esc(T.trainOpticFile)}</label>
        <button type="button" class="btn-ghost" data-act="caustic-train-import-zmx" style="width: 100%; margin-top: 4px;">
          ${esc(draft.fileOpticName ? draft.fileOpticName : T.trainLoadZmx)}
        </button>
      </div>`
      }

      <!-- Distance L -->
      <div>
        <label class="mf-sec-title caustic-lbl-info">${esc(T.trainSourceToEntry)} (mm)${infoIcon(T, "trainDistanceL")}</label>
        <input type="text" class="mf-input" data-act="caustic-train-source-to-entry" value="${esc(draft.sourceToEntryMm)}" style="width: 100%; margin-top: 4px;">
      </div>

      <!-- Entry Z -->
      <div>
        <label class="mf-sec-title caustic-lbl-info">${esc(T.trainEntryZ)} (mm)${infoIcon(T, "trainEntryZ")}</label>
        <input type="text" class="mf-input" data-act="caustic-train-entry-z" value="${esc(draft.entryZmm)}" style="width: 100%; margin-top: 4px;">
      </div>

      <!-- Entry Z uncertainty in µm -->
      <div>
        <label class="mf-sec-title caustic-lbl-info">${esc(T.trainUncertainty)} (${esc(T.trainEntryZ)}, µm)${infoIcon(T, "trainUncertaintyKind")}</label>
        <div style="display: flex; gap: 4px; margin-top: 4px;">
          <select class="mf-select" data-act="caustic-train-uncertainty-kind" data-field="entryZ" style="width: 110px;">
            <option value="normal"${draft.entryZUncertaintyKind === "normal" ? " selected" : ""}>${esc(T.trainDistNormal)}</option>
            <option value="rectangular"${draft.entryZUncertaintyKind === "rectangular" ? " selected" : ""}>${esc(T.trainDistRectangular)}</option>
            <option value="triangular"${draft.entryZUncertaintyKind === "triangular" ? " selected" : ""}>${esc(T.trainDistTriangular)}</option>
            <option value="fixed"${draft.entryZUncertaintyKind === "fixed" ? " selected" : ""}>${esc(T.trainDistFixed)}</option>
            <option value="unknown"${draft.entryZUncertaintyKind === "unknown" ? " selected" : ""}>${esc(T.trainDistUnknown)}</option>
          </select>
          <input
            type="text"
            class="mf-input"
            data-act="caustic-train-uncertainty-value"
            data-field="entryZ"
            value="${esc(draft.entryZUncertaintyValueUm)}"
            placeholder="µm"
            ${draft.entryZUncertaintyKind === "fixed" || draft.entryZUncertaintyKind === "unknown" ? "disabled" : ""}
            style="flex: 1;"
          >
        </div>
      </div>
    </div>

    <!-- DECLARATIONS (stage 5c: fresh and editable, or archived and read-only) -->
    ${vm ? renderRecoveryDeclarations(T, vm) : ""}

    <!-- COMPARISON RESULTS -->
    ${vm ? renderRecoveryResultsTable(T, vm) : ""}

    <!-- DIAGNOSTICS -->
    ${vm ? renderRecoveryDiagnostics(T, vm) : ""}

    <!-- RECOVERY NOTICES (warnings with their own severity, not errors) -->
    ${vm ? renderRecoveryWarnings(T, vm) : ""}

    <!-- ADOPTION CONTROLS (with the reason for a shut source button) -->
    ${vm ? renderRecoveryAdoption(T, vm) : ""}
  </div>`;
}

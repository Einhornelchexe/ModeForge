// Caustic / Kaustik tab (Pack-1-Plan v6 §9.2, §7.4/§7.5, §8.3).
// Presentation only: physics arrives through packages/api via the caustic
// worker. Widths are labelled D4σ / 2σ (R-109); the beamline display-basis
// conversion is a documented Gaussian convention and is not used here.

import {
  campaignPlaneStatus,
  decodeEnsembleTuples,
  effectivePlaneStatus,
  gaussianRadiusAtZ,
  type AperturePlaneResult,
  type CausticAxisFit,
  type CausticCampaignFit,
  type CausticFrameObservation,
  type CausticPlaneGroup,
  type ImagePreflightResult,
  type MeasuredEnvelopeResult,
  type MeasuredSourceEnsemble,
} from "../../../../packages/api/src/index.ts";
import { causticFrameRenderCache } from "../caustic-frame-cache.ts";
import { formatZDisplay, zFromFileName } from "../caustic-z-assist.ts";
import { causticFrameOverlayGeometry, causticFrameOverlayWithBackgroundRects } from "../caustic-frame-overlay.ts";
import type { CausticRenderBackground } from "../caustic-worker.ts";
import { esc, fmtAxisTick, fmtFractionPercent, fmtInt, fmtUm, localizeNumber, sig, withUnit } from "../format.ts";
import { fullView, imageDisplayView, roiBoundaryVisible } from "../image-preview.ts";
import type { CausticInfoKey, Lang, Strings } from "../i18n.ts";
import { renderMeasurementTrainCard } from "./measurement-train.ts";
import { initialMeasurementTrainDraft } from "../measurement-train-form.ts";
import {
  aggregateCausticPlaneReasons,
  autoHandoffReady,
  causticFlowCurrentId,
  causticFlowNextClick,
  causticFlowSteps,
  causticIncludedObservationCount,
  causticIncludedRowStats,
  causticMissingStatements,
  CAUSTIC_STATEMENT_TOTAL,
  causticReasonAction,
  causticSourceAdoptedCurrent,
  estimateRemainingMs,
  measuredMomentSourceActive,
  progressFraction,
  reviewHandoffEligible,
  CAUSTIC_OPERATOR_REASON_CODES,
  type CausticCampaignRow,
  type CausticFileEntry,
  type CausticFlowFocusTarget,
  type CausticFlowNextClick,
  type CausticFlowStep,
  type CausticFlowStepId,
  type CausticFlowStepStatus,
  type CausticMissingStatementId,
  type CausticProgress,
  type CausticTabState,
  type ImageColorMap,
  type ImageTabState,
} from "../state.ts";
import { fv, S } from "../store.ts";
import { infoIcon, segBtn, unitInput, warnLines } from "./ui.ts";
export { infoIcon };

/** `label` plus its info glyph, for a legend line or a card title. */
function labelWithInfo(T: Strings, label: string, key: CausticInfoKey): string {
  return `<span class="caustic-legend-item">${esc(label)}${infoIcon(T, key)}</span>`;
}

/**
 * U-09: a real `<th>` with its explanation. The campaign table used to carry a
 * legend line ("z group i | Page i | z mm i | Group i | Status i") directly
 * above its own `<thead>`, so two rows of nearly the same words sat on top of
 * each other without lining up. The legend is gone; the glyphs live in the
 * header cells they describe.
 */
function headerCellWithInfo(T: Strings, cls: string, label: string, key: CausticInfoKey): string {
  return `<th class="${cls}"><span class="ctable-th-inner">${esc(label)}${infoIcon(T, key)}</span></th>`;
}

/**
 * fieldCol with the info glyph in the label row. `up` flips the panel above the
 * row — used for the rows near the bottom of the scrolling settings column,
 * where a downward panel would be cut off by the column's own edge.
 */
function fieldColInfo(
  T: Strings,
  label: string,
  key: CausticInfoKey,
  inner: string,
  up = false,
  extraClass = "",
): string {
  return `
    <div class="field-col${extraClass ? ` ${extraClass}` : ""}">
      <label class="mf-lbl caustic-lbl-info${up ? " caustic-info-up" : ""}">${esc(label)}${infoIcon(T, key)}</label>
      ${inner}
    </div>`;
}

export type HandoffKind = "auto" | "review" | "blocked";

export type CausticFitPlotPoint = {
  zMm: number;
  d4SigmaMm: number;
  errorMm: number;
  included: boolean;
};

export type CausticFitPlotSample = { zMm: number; d4SigmaMm: number };

export type CausticFitPlotBand = {
  zMm: number;
  innerLo: number;
  innerHi: number;
  outerLo: number;
  outerHi: number;
};

/** z sample points of the fit plot: i = 0..N, so N + 1 samples. */
export const CAUSTIC_PLOT_Z_SAMPLES = 120;

export type CausticFitPlot = {
  points: CausticFitPlotPoint[];
  curve: CausticFitPlotSample[];
  bands: CausticFitPlotBand[];
  z0: number;
  z1: number;
  rMax: number;
};

export function planeStatusColor(status: "usable" | "review" | "blocked"): string {
  if (status === "blocked") return "#F26D6D";
  if (status === "review") return "#F2B33D";
  return "#5CE1A0";
}

export function fitStatusColor(status: "ready" | "review" | "blocked"): string {
  if (status === "blocked") return "#F26D6D";
  if (status === "review") return "#F2B33D";
  return "#5CE1A0";
}

export function uncertaintyStatusColor(status: "complete" | "review" | "blocked"): string {
  if (status === "blocked") return "#F26D6D";
  if (status === "review") return "#F2B33D";
  return "#5CE1A0";
}

/** Same amber as APERTURE_MARGIN_LOW (margin < 1.5) on the beamline cards. */
export function aperturePlaneStatusColor(status: "clear" | "risk" | "clipped"): string {
  if (status === "clipped") return "#F26D6D";
  if (status === "risk") return "#F2B33D";
  return "#97A1B2";
}

export function handoffKind(
  fit: CausticCampaignFit | null,
  ensemble: MeasuredSourceEnsemble | null,
): HandoffKind {
  if (autoHandoffReady(fit, ensemble)) return "auto";
  if (reviewHandoffEligible(fit, ensemble)) return "review";
  return "blocked";
}

export function handoffEnabled(
  fit: CausticCampaignFit | null,
  ensemble: MeasuredSourceEnsemble | null,
  reviewConfirmed: boolean,
): boolean {
  const kind = handoffKind(fit, ensemble);
  if (kind === "auto") return true;
  if (kind === "review") return reviewConfirmed;
  return false;
}

/** Δ(D4σ) from √v̂ on s = w², with D4σ = 2w = 2√s so d(D4σ) = √v̂ / w. */
export function d4SigmaErrorMm(sMm2: number, varianceMm4: number): number {
  if (!(sMm2 > 0) || !(varianceMm4 >= 0) || !Number.isFinite(sMm2) || !Number.isFinite(varianceMm4)) return 0;
  return Math.sqrt(varianceMm4) / Math.sqrt(sMm2);
}

export function defaultGroupIdForZ(zMm: number): string {
  return `z:${zMm}`;
}

export function suggestCampaignRowsFromPreflight(input: {
  sourceFileId: string;
  fileName: string;
  preflight: ImagePreflightResult;
}): CausticCampaignRow[] {
  const ome = input.preflight.ome;
  if (ome.kind === "unique" && ome.frames.length > 0) {
    return ome.frames.map((frame) => ({
      id: `${input.sourceFileId}:${frame.ifd}`,
      sourceFileId: input.sourceFileId,
      fileName: input.fileName,
      pageIndex: frame.ifd,
      zMm: String(frame.zMm),
      groupId: frame.groupId ?? defaultGroupIdForZ(frame.zMm),
      included: true,
    }));
  }
  // 1C-F/F-03: a `derived` map has a complete frame table, but its z column was
  // computed from PhysicalSizeZ and the plane index — a nominal step, not a
  // measured stage position. The z column therefore stays EMPTY until the
  // operator confirms the suggestion; the group id follows the same rule,
  // because it is derived from that very z.
  if (ome.kind === "derived" && ome.frames.length > 0) {
    return ome.frames.map((frame) => ({
      id: `${input.sourceFileId}:${frame.ifd}`,
      sourceFileId: input.sourceFileId,
      fileName: input.fileName,
      pageIndex: frame.ifd,
      zMm: "",
      groupId: "",
      included: true,
      derivedZMm: String(frame.zMm),
    }));
  }
  const pages = input.preflight.pageCount > 0 ? input.preflight.pageCount : input.preflight.pages.length;
  const count = Math.max(pages, 1);
  // A single image may carry its z in the file name (z-12.5mm). Like a derived
  // OME z it is only a suggestion: z and group stay empty until confirmed. A
  // multi-page file without an OME map has no suggestion.
  const nameZ = count === 1 ? zFromFileName(input.fileName) : null;
  const rows: CausticCampaignRow[] = [];
  for (let pageIndex = 0; pageIndex < count; pageIndex += 1) {
    rows.push({
      id: `${input.sourceFileId}:${pageIndex}`,
      sourceFileId: input.sourceFileId,
      fileName: input.fileName,
      pageIndex,
      zMm: "",
      groupId: "",
      included: true,
      ...(nameZ !== null ? { derivedZMm: String(nameZ) } : {}),
    });
  }
  return rows;
}

/**
 * Where a pending z suggestion of `row` comes from: the derived OME map of its
 * file ("ome", also when the file entry is gone) or its file name ("name").
 * null when the row carries no suggestion.
 */
export function derivedZOrigin(
  files: readonly CausticFileEntry[],
  row: Pick<CausticCampaignRow, "sourceFileId" | "derivedZMm">,
): "ome" | "name" | null {
  if (row.derivedZMm === undefined) return null;
  const entry = files.find((file) => file.sourceFileId === row.sourceFileId);
  return entry !== undefined && entry.omeKind !== "derived" ? "name" : "ome";
}

export function fileEntryFromPreflight(sourceFileId: string, preflight: ImagePreflightResult): CausticFileEntry {
  // The widening to `string` is deliberate: a mapping kind this build does not
  // know yet must land on `ambiguous` — "look at this" — instead of on a
  // neutral `unknown` that reads like "nothing to see".
  // suggestCampaignRowsFromPreflight only ever auto-fills z from `unique`;
  // `derived` carries its z as a suggestion the operator has to confirm.
  const kind: string = preflight.ome.kind;
  const known = kind === "unique" || kind === "derived" || kind === "ambiguous" || kind === "absent";
  const entry: CausticFileEntry = {
    sourceFileId,
    fileName: preflight.fileName,
    pageCount: preflight.pageCount,
    omeKind: known ? (kind as CausticFileEntry["omeKind"]) : "ambiguous",
    warnings: [...preflight.warnings, ...preflight.pages.flatMap((page) => page.blockers.map((blocker) => `page ${page.pageIndex}: ${blocker}`))],
    loaded: true,
  };
  if (preflight.ome.kind === "derived") entry.derivedReason = preflight.ome.reason;
  return entry;
}

export type CampaignGroupDraft = { groupId: string; zMm: number; rowIds: string[] };

export function groupRowsForAggregation(rows: readonly CausticCampaignRow[]): CampaignGroupDraft[] {
  const buckets = new Map<string, CampaignGroupDraft>();
  for (const row of rows) {
    if (!row.included) continue;
    const zRaw = row.zMm.trim();
    const zMm = Number(zRaw);
    const groupId = row.groupId.trim() || (Number.isFinite(zMm) && zRaw !== "" ? defaultGroupIdForZ(zMm) : "");
    if (!groupId || zRaw === "" || !Number.isFinite(zMm)) continue;
    const existing = buckets.get(groupId);
    if (existing) {
      existing.rowIds.push(row.id);
      continue;
    }
    buckets.set(groupId, { groupId, zMm, rowIds: [row.id] });
  }
  return [...buckets.values()].sort((a, b) => a.zMm - b.zMm || a.groupId.localeCompare(b.groupId));
}

// [UX-C] campaign table helpers — display grouping by z, not groupId
export const UNASSIGNED_Z_GROUP_KEY = "unassigned";

export type CausticZGroup = {
  key: string;
  zMm: number | null;
  rows: readonly CausticCampaignRow[];
  originIndices: readonly number[];
};

export function parseRowZMm(row: Pick<CausticCampaignRow, "zMm">): number | null {
  const raw = row.zMm.trim();
  if (raw === "") return null;
  const z = Number(raw);
  return Number.isFinite(z) ? z : null;
}

export function zGroupKeyFromZMm(zMm: number | null): string {
  if (zMm === null) return UNASSIGNED_Z_GROUP_KEY;
  return `z:${zMm}`;
}

export function campaignTableZGroups(rows: readonly CausticCampaignRow[]): CausticZGroup[] {
  const buckets = new Map<string, { zMm: number | null; rows: CausticCampaignRow[]; originIndices: number[] }>();
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index];
    const zMm = parseRowZMm(row);
    const key = zGroupKeyFromZMm(zMm);
    let bucket = buckets.get(key);
    if (bucket === undefined) {
      bucket = { zMm, rows: [], originIndices: [] };
      buckets.set(key, bucket);
    }
    bucket.rows.push(row);
    bucket.originIndices.push(index);
  }
  const assigned: CausticZGroup[] = [];
  let unassigned: CausticZGroup | undefined;
  for (const [key, bucket] of buckets) {
    const group: CausticZGroup = { key, zMm: bucket.zMm, rows: bucket.rows, originIndices: bucket.originIndices };
    if (key === UNASSIGNED_Z_GROUP_KEY) unassigned = group;
    else assigned.push(group);
  }
  assigned.sort((a, b) => (a.zMm as number) - (b.zMm as number));
  return unassigned === undefined ? assigned : [...assigned, unassigned];
}

/** 1-based operator label for each distinct fit-group id, in table z-order. */
export function campaignGroupOrdinals(rows: readonly CausticCampaignRow[]): Map<string, number> {
  const map = new Map<string, number>();
  for (const group of campaignTableZGroups(rows)) {
    for (const row of group.rows) {
      const id = row.groupId.trim();
      if (!id || map.has(id)) continue;
      map.set(id, map.size + 1);
    }
  }
  return map;
}

export function campaignFileHeader(
  rows: readonly Pick<CausticCampaignRow, "fileName">[],
): { kind: "empty" } | { kind: "single"; fileName: string } | { kind: "multi"; fileCount: number } {
  if (rows.length === 0) return { kind: "empty" };
  const names = new Set(rows.map((row) => row.fileName));
  if (names.size === 1) return { kind: "single", fileName: rows[0].fileName };
  return { kind: "multi", fileCount: names.size };
}

export function shortFileName(fileName: string): string {
  const parts = fileName.split(/[/\\]/);
  const base = parts[parts.length - 1] || fileName;
  if (base.length <= 28) return base;
  return `${base.slice(0, 14)}…${base.slice(-10)}`;
}

/**
 * The group row of the campaign table: always two decimals, so fourteen planes
 * line up under each other. The decimal mark and the minus sign now come from
 * the shared formatter, which is why the group row and the data row below it
 * finally agree instead of reading two spellings of one value.
 */
export function formatCampaignZMm(zMm: number, lang: Lang): string {
  return localizeNumber(zMm.toFixed(2), lang);
}

function formatFitW0(w0Mm: number, lang: Lang): string {
  return withUnit(sig(w0Mm * 1000, 4, lang), "µm");
}

/** 1-based page for captions and the table cell; internal `pageIndex` stays 0-based. */
export function campaignPageDisplay(pageIndex: number): number {
  return pageIndex + 1;
}

/** Parse a 1-based page field back to the 0-based IFD index. */
export function campaignPageInputToIndex(raw: string): number | null {
  const page = Number(raw);
  if (!Number.isInteger(page) || page < 1) return null;
  return page - 1;
}

export function formatFrameCaption(
  T: Strings,
  lang: Lang,
  input: {
    pageIndex: number;
    zMm: string;
    repeatIndex: number;
    repeatCount: number;
    fileName?: string;
  },
): string {
  const z = parseRowZMm({ zMm: input.zMm });
  const zText = z === null ? T.causticTableZMissing : `z ${formatCampaignZMm(z, lang)} mm`;
  return T.causticTableCaption({
    pageIndex: campaignPageDisplay(input.pageIndex),
    zText,
    repeat: input.repeatCount > 1 ? { index: input.repeatIndex, total: input.repeatCount } : undefined,
    fileName: input.fileName,
  });
}

export function campaignTableGroupIsProblematic(
  group: CausticZGroup,
  observations: Readonly<Record<string, CausticFrameObservation>>,
  loadedSourceIds: ReadonlySet<string>,
): boolean {
  if (group.key === UNASSIGNED_Z_GROUP_KEY) return true;
  for (const row of group.rows) {
    if (row.derivedZMm !== undefined) return true;
    if (!loadedSourceIds.has(row.sourceFileId)) return true;
    const observation = observations[row.id];
    if (observation !== undefined && effectivePlaneStatus(observation) !== "usable") return true;
  }
  return false;
}

export function campaignTableGroupOpen(
  key: string,
  problematic: boolean,
  overrides: Readonly<Record<string, boolean>>,
  firstEmpty?: { firstKey: string; empty: boolean },
): boolean {
  if (overrides[key] !== undefined) return overrides[key];
  if (problematic) return true;
  if (firstEmpty?.empty && firstEmpty.firstKey === key) return true;
  return false;
}

export function campaignTableFirstEmpty(
  groups: readonly CausticZGroup[],
  observations: Readonly<Record<string, CausticFrameObservation>>,
): { firstKey: string; empty: boolean } | undefined {
  const firstKey = groups[0]?.key;
  if (firstKey === undefined) return undefined;
  return { firstKey, empty: Object.keys(observations).length === 0 };
}

export function summarizeZGroupStatus(
  group: CausticZGroup,
  observations: Readonly<Record<string, CausticFrameObservation>>,
): {
  worst: "usable" | "review" | "blocked" | null;
  usable: number;
  review: number;
  blocked: number;
  pending: number;
  reasonCodes: string[];
} {
  const rank: Record<"usable" | "review" | "blocked", number> = { blocked: 0, review: 1, usable: 2 };
  let worst: "usable" | "review" | "blocked" | null = null;
  let usable = 0;
  let review = 0;
  let blocked = 0;
  let pending = 0;
  const reasonCodes: string[] = [];
  const seen = new Set<string>();
  for (const row of group.rows) {
    const observation = observations[row.id];
    if (observation === undefined) {
      if (row.included) pending += 1;
      continue;
    }
    const status = effectivePlaneStatus(observation);
    if (status === "usable") usable += 1;
    else if (status === "review") review += 1;
    else blocked += 1;
    if (worst === null || rank[status] < rank[worst]) worst = status;
    for (const code of observation.planeReasons) {
      if (seen.has(code)) continue;
      seen.add(code);
      reasonCodes.push(code);
    }
  }
  return { worst, usable, review, blocked, pending, reasonCodes };
}

export function adjacentZFieldKey(
  groups: readonly CausticZGroup[],
  open: Readonly<Record<string, boolean>>,
  observations: Readonly<Record<string, CausticFrameObservation>>,
  loadedSourceIds: ReadonlySet<string>,
  currentRowId: string,
  direction: -1 | 1,
): string | null {
  const firstEmpty = campaignTableFirstEmpty(groups, observations);
  const ordered: { id: string; visible: boolean }[] = [];
  for (const group of groups) {
    const problematic = campaignTableGroupIsProblematic(group, observations, loadedSourceIds);
    const isOpen = campaignTableGroupOpen(group.key, problematic, open, firstEmpty);
    for (const row of group.rows) ordered.push({ id: row.id, visible: isOpen });
  }
  const index = ordered.findIndex((entry) => entry.id === currentRowId);
  if (index < 0) return null;
  for (let i = index + direction; i >= 0 && i < ordered.length; i += direction) {
    if (ordered[i].visible) return `causticZ-${ordered[i].id}`;
  }
  return null;
}

function frameCaptionForRow(
  T: Strings,
  lang: Lang,
  row: CausticCampaignRow,
  groups: readonly CausticZGroup[],
  fileHeader: ReturnType<typeof campaignFileHeader>,
): string {
  const group = groups.find((entry) => entry.rows.some((item) => item.id === row.id));
  const repeatCount = group?.rows.length ?? 1;
  const repeatIndex = group ? group.rows.findIndex((item) => item.id === row.id) + 1 : 1;
  return formatFrameCaption(T, lang, {
    pageIndex: row.pageIndex,
    zMm: row.zMm,
    repeatIndex,
    repeatCount,
    fileName: fileHeader.kind === "multi" ? shortFileName(row.fileName) : undefined,
  });
}

function zGroupReasonsText(T: Strings, codes: readonly string[]): string {
  if (codes.length === 0) return "";
  const shown = codes.slice(0, 2).map((code) => T.causticReason(code));
  const extra = codes.length - 2;
  const head = shown.join(" · ");
  return extra > 0 ? `${head} ${T.causticTableReasonsMore(extra)}` : head;
}

function zGroupHeadLabel(T: Strings, lang: Lang, group: CausticZGroup): string {
  const count = `${group.rows.length} ${T.causticProgressFrames}`;
  if (group.zMm === null) return `${T.causticTableUnassignedGroup} · ${count}`;
  return `z ${formatCampaignZMm(group.zMm, lang)} mm · ${count}`;
}

function renderZGroupToggleInner(
  T: Strings,
  lang: Lang,
  group: CausticZGroup,
  observations: Readonly<Record<string, CausticFrameObservation>>,
  open: boolean,
): string {
  const summary = summarizeZGroupStatus(group, observations);
  const pill = summary.worst ? statusPillWithReasons(T, summary.worst, summary.reasonCodes) : "";
  const reasons = zGroupReasonsText(T, summary.reasonCodes);
  return `<span class="ctable-caret">${open ? "▾" : "▸"}</span>
            ${esc(zGroupHeadLabel(T, lang, group))}
            ${pill}
            ${reasons ? `<span class="ctable-group-reasons">${esc(reasons)}</span>` : ""}`;
}

export type ZAssistRenderInput = {
  rows: readonly CausticCampaignRow[];
  fieldValue: (key: string, fallback: string) => string;
};

/**
 * The "fill z sequence" helper above the campaign table: start, step and frames
 * per plane. The three fields only keep their text in the shared draft map
 * (no data-blur, so leaving a field does not clear it); the button reads them.
 * Open while any row still lacks a z.
 */
export function renderZAssist(T: Strings, input: ZAssistRenderInput): string {
  const { rows, fieldValue } = input;
  if (rows.length === 0) return "";
  const zMissing = rows.some((row) => row.zMm.trim() === "");
  const field = (key: string, label: string, fallback: string): string =>
    `<div class="field-col"><label class="mf-lbl">${esc(label)}</label><input data-k="${key}" class="mf-input sm" inputmode="decimal" value="${esc(
      fieldValue(key, fallback),
    )}"></div>`;
  return `<details class="caustic-zseq"${zMissing ? " open" : ""}>
    <summary class="caustic-zseq-summary">${esc(T.causticZSeqTitle)}</summary>
    <div class="mf-note" style="margin: 6px 0;">${esc(T.causticZSeqHint)}${infoIcon(T, "zSequence")}</div>
    <div class="caustic-zseq-grid" style="display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px;">
      ${field("causticSeqStart", T.causticZSeqStart, "")}
      ${field("causticSeqStep", T.causticZSeqStep, "")}
      ${field("causticSeqPer", T.causticZSeqPer, "1")}
    </div>
    <button type="button" data-act="caustic-z-seq-fill" class="btn-dashed" style="margin-top: 6px;">${esc(T.causticZSeqApply)}</button>
  </details>`;
}

export type CampaignTableRenderInput = {
  rows: readonly CausticCampaignRow[];
  files: readonly CausticFileEntry[];
  observations: Readonly<Record<string, CausticFrameObservation>>;
  selectedRowId: string | null;
  zGroupOpen: Readonly<Record<string, boolean>>;
  fieldValue: (key: string, fallback: string) => string;
};

export function renderCampaignTable(T: Strings, lang: Lang, input: CampaignTableRenderInput): string {
  const { rows, files, observations, selectedRowId, zGroupOpen, fieldValue } = input;
  const header = campaignFileHeader(rows);
  const multi = header.kind === "multi";
  const colspan = multi ? 7 : 6;
  const loaded = new Set(files.filter((file) => file.loaded).map((file) => file.sourceFileId));
  const groups = campaignTableZGroups(rows);
  const groupOrdinals = campaignGroupOrdinals(rows);
  const firstEmpty = campaignTableFirstEmpty(groups, observations);
  const fileHead =
    header.kind === "single"
      ? `<div class="ctable-file-head">${esc(T.causticTableSingleFileHead(shortFileName(header.fileName), rows.length))}</div>`
      : header.kind === "multi"
        ? `<div class="ctable-file-head">${esc(T.causticTableMultiFileHead(header.fileCount, rows.length))}</div>`
        : "";
  const toolbar =
    rows.length > 0
      ? `<div class="ctable-toolbar">
  <button type="button" data-act="caustic-table-include-all" class="btn-ghost">${esc(T.causticTableIncludeAll)}</button>
  <button type="button" data-act="caustic-table-include-none" class="btn-ghost">${esc(T.causticTableIncludeNone)}</button>
</div>`
      : "";
  const fileCol = multi ? `<col class="ctable-col-file">` : "";
  const fileTh = multi ? `<th class="ctable-col-file">${esc(T.causticColFile)}</th>` : "";
  const body =
    rows.length === 0
      ? `<tr><td colspan="${colspan}" class="mf-note">${esc(T.causticCampaignEmpty)}</td></tr>`
      : groups
          .map((group, groupIndex) => {
            const problematic = campaignTableGroupIsProblematic(group, observations, loaded);
            const open = campaignTableGroupOpen(group.key, problematic, zGroupOpen, firstEmpty);
            const hasDerived = group.rows.some((row) => row.derivedZMm !== undefined);
            const groupHasOmeZ = group.rows.some((row) => derivedZOrigin(files, row) === "ome");
            const omeButton = hasDerived
              ? `<button type="button" class="btn-ghost" data-act="caustic-table-group-adopt-ome-z" data-arg="${esc(group.key)}">${esc(
                  groupHasOmeZ ? T.causticTableGroupAdoptOmeZ : T.causticNameZApply,
                )}</button>`
              : "";
            // U-12: the two group buttons used to follow the group text inside one
            // cell, so their left edge moved with the length of "z -19,20 mm · 3
            // frames" and fourteen groups produced a visibly ragged right edge.
            // The row is a grid now: text left, buttons right-aligned in their own column.
            const head = `<tr class="ctable-group-head" data-z-group="${esc(group.key)}">
        <td colspan="${colspan}">
          <div class="ctable-group-row">
            <button type="button" class="ctable-group-toggle" data-act="caustic-table-toggle-group" data-arg="${esc(group.key)}" aria-expanded="${open ? "true" : "false"}">
              ${renderZGroupToggleInner(T, lang, group, observations, open)}
            </button>
            <div class="ctable-group-acts">
              <button type="button" class="btn-ghost" data-act="caustic-table-group-include-all" data-arg="${esc(group.key)}">${esc(T.causticTableGroupIncludeAll)}</button>
              <button type="button" class="btn-ghost" data-act="caustic-table-group-include-none" data-arg="${esc(group.key)}">${esc(T.causticTableGroupIncludeNone)}</button>${groupIndex === 0 ? infoIcon(T, "tableGroupInclude") : ""}
              ${omeButton}
            </div>
          </div>
        </td>
      </tr>`;
            const dataRows = group.rows
              .map((row) => {
                const observation = observations[row.id];
                const status = observation ? effectivePlaneStatus(observation) : null;
                const missing = !loaded.has(row.sourceFileId);
                const fileCell = multi
                  ? `<td class="ctable-col-file">${esc(shortFileName(row.fileName))}${
                      missing ? ` <span class="mf-note caustic-file-missing">${esc(T.causticFileMissing)}</span>` : ""
                    }</td>`
                  : "";
                const missingMark =
                  !multi && missing ? ` <span class="mf-note caustic-file-missing">${esc(T.causticFileMissing)}</span>` : "";
                const derivedMark =
                  row.derivedZMm !== undefined
                    ? `<span class="mf-note caustic-z-derived">${esc(
                        derivedZOrigin(files, row) === "name" ? T.causticNameZMark : T.causticDerivedZMark,
                      )}</span>`
                    : "";
                const groupOrdinal = groupOrdinals.get(row.groupId.trim());
                const groupLabel = groupOrdinal !== undefined ? T.causticGroupOrdinal(groupOrdinal) : "";
                const pill = status ? statusPillWithReasons(T, status, observation?.planeReasons ?? []) : "—";
                const pageDisplay = campaignPageDisplay(row.pageIndex);
                const pageTitle = T.causticTablePageTooltip(pageDisplay, row.pageIndex);
                const canView = !missing && !S.caustic.busy;
                return `<tr class="ctable-row${selectedRowId === row.id ? " is-selected" : ""}${missing ? " is-detached" : ""}" data-row-id="${esc(row.id)}"${open ? "" : " hidden"}>
        <td class="ctable-col-check"><input type="checkbox" data-act="caustic-row-include" data-arg="${esc(row.id)}" ${row.included ? "checked" : ""}>${missingMark}</td>
        ${fileCell}
        <td class="ctable-col-page" title="${esc(pageTitle)}"><input data-k="causticPage-${esc(row.id)}" data-blur="1" class="mf-input sm" value="${esc(fieldValue(`causticPage-${row.id}`, String(pageDisplay)))}" title="${esc(pageTitle)}"></td>
        <td class="ctable-col-z"><input data-k="causticZ-${esc(row.id)}" data-blur="1" class="mf-input sm" value="${esc(fieldValue(`causticZ-${row.id}`, formatZDisplay(row.zMm)))}"${
                  row.derivedZMm !== undefined ? ` placeholder="${esc(formatZDisplay(row.derivedZMm))}"` : ""
                }>${derivedMark}</td>
        <td class="ctable-col-group"><input data-k="causticGroup-${esc(row.id)}" data-blur="1" class="mf-input sm ctable-group-id" value="${esc(
                  fieldValue(`causticGroup-${row.id}`, row.groupId),
                )}" title="${esc(T.causticGroupIdLabel)}" aria-label="${esc(
                  groupLabel === "" ? T.causticGroupIdLabel : `${T.causticGroupIdLabel} (${groupLabel})`,
                )}"></td>
        <td class="ctable-col-status">${pill}</td>
        <!-- [UX-B] row-act begin -->
        <td class="ctable-col-act">
          ${causticHgMarkup(T, row.sourceFileId, row.pageIndex)}
          <button type="button" data-act="caustic-view-open" data-arg="${esc(row.id)}" class="btn-ghost ctable-view-btn" style="padding: 3px 8px;" ${
                  canView ? "" : "disabled"
                }>${esc(T.causticViewerView)}</button>
        </td>
        <!-- [UX-B] row-act end -->
      </tr>`;
              })
              .join("");
            return `${head}${dataRows}`;
          })
          .join("");
  return `${fileHead}${toolbar}<div class="caustic-table-wrap">
          <table class="caustic-table ctable-campaign ${multi ? "ctable-multi-file" : "ctable-single-file"}">
            <colgroup>
              <col class="ctable-col-check">
              ${fileCol}
              <col class="ctable-col-page">
              <col class="ctable-col-z">
              <col class="ctable-col-group">
              <col class="ctable-col-status">
              <col class="ctable-col-act">
            </colgroup>
            <thead>
              <tr>
                <th class="ctable-col-check"></th>
                ${fileTh}
                ${headerCellWithInfo(T, "ctable-col-page", T.causticColPage, "colPage")}
                ${headerCellWithInfo(T, "ctable-col-z", "z [mm]", "colZ")}
                ${headerCellWithInfo(T, "ctable-col-group", T.causticColGroup, "colGroup")}
                ${headerCellWithInfo(T, "ctable-col-status", T.causticColStatus, "statusPill")}
                ${headerCellWithInfo(T, "ctable-col-act", T.causticColBackground, "colBackground")}
              </tr>
            </thead>
            <tbody>${body}</tbody>
          </table>
        </div>`;
}

export type PlaneListRenderInput = {
  rows: readonly CausticCampaignRow[];
  files: readonly CausticFileEntry[];
  observations: Readonly<Record<string, CausticFrameObservation>>;
  zGroupOpen: Readonly<Record<string, boolean>>;
};

function orphanObservationRow(id: string, observation: CausticFrameObservation): CausticCampaignRow {
  return {
    id,
    sourceFileId: observation.sourceFileId ?? "",
    fileName: "",
    pageIndex: observation.pageIndex ?? 0,
    zMm: String(observation.zMm),
    groupId: "",
    included: true,
  };
}

export function renderPlaneList(T: Strings, lang: Lang, input: PlaneListRenderInput): string {
  const { rows, files, observations, zGroupOpen } = input;
  const entries = Object.entries(observations);
  if (entries.length === 0) return "";
  const loaded = new Set(files.filter((file) => file.loaded).map((file) => file.sourceFileId));
  const groups = campaignTableZGroups(rows);
  const fileHeader = campaignFileHeader(rows);
  const used = new Set<string>();
  const sections: { group: CausticZGroup; items: { row: CausticCampaignRow; observation: CausticFrameObservation }[] }[] = [];
  for (const group of groups) {
    const items: { row: CausticCampaignRow; observation: CausticFrameObservation }[] = [];
    for (const row of group.rows) {
      const observation = observations[row.id];
      if (observation === undefined) continue;
      used.add(row.id);
      items.push({ row, observation });
    }
    if (items.length > 0) sections.push({ group, items });
  }
  const leftover = entries.filter(([id]) => !used.has(id));
  if (leftover.length > 0) {
    const existing = sections.find((section) => section.group.key === UNASSIGNED_Z_GROUP_KEY);
    const extras = leftover.map(([id, observation]) => ({ row: orphanObservationRow(id, observation), observation }));
    if (existing) existing.items.push(...extras);
    else {
      sections.push({
        group: { key: UNASSIGNED_Z_GROUP_KEY, zMm: null, rows: extras.map((item) => item.row), originIndices: [] },
        items: extras,
      });
    }
  }
  const firstEmpty = campaignTableFirstEmpty(groups, observations);
  const html = sections
    .map(({ group, items }) => {
      const problematic = campaignTableGroupIsProblematic(group, observations, loaded);
      const open = campaignTableGroupOpen(group.key, problematic, zGroupOpen, firstEmpty);
      const rowsHtml = items
        .map(({ row, observation }) => {
          const status = effectivePlaneStatus(observation);
          const caption = frameCaptionForRow(T, lang, row, groups, fileHeader);
          const pageTitle = T.causticTablePageTooltip(campaignPageDisplay(row.pageIndex), row.pageIndex);
          const override =
            observation.planeStatus === "blocked"
              ? `<button data-act="caustic-override-open" data-arg="${esc(observation.frameId)}" class="btn-dashed" style="padding: 3px 8px;">${esc(T.causticOverride)}</button>`
              : "";
          return `<div class="caustic-plane-row" data-frame-id="${esc(observation.frameId)}"${open ? "" : " hidden"}>
      <div>
        <strong class="ctable-frame-caption" title="${esc(pageTitle)}">${esc(caption)}</strong>
        ${statusPillWithReasons(T, status, observation.planeReasons)}
        ${override}
        <!-- [UX-B] plane-act begin -->
        ${causticHgMarkup(T, row.sourceFileId, row.pageIndex)}
        <button type="button" data-act="caustic-view-open" data-arg="${esc(row.id)}" class="btn-ghost" style="padding: 3px 8px;" ${
          S.caustic.busy || !loaded.has(row.sourceFileId) ? "disabled" : ""
        }>${esc(T.causticViewerView)}</button>
        <!-- [UX-B] plane-act end -->
      </div>
    </div>`;
        })
        .join("");
      return `<div class="ctable-plane-group" data-z-group="${esc(group.key)}">
    <button type="button" class="ctable-group-toggle" data-act="caustic-table-toggle-group" data-arg="${esc(group.key)}" aria-expanded="${open ? "true" : "false"}">
      ${renderZGroupToggleInner(T, lang, group, observations, open)}
    </button>
    ${rowsHtml}
  </div>`;
    })
    .join("");
  return `<div class="ctable-plane-list">${html}</div>`;
}
// [/UX-C]

// [UX-B] compact background level from the render cache, never from the observation.
export function formatCausticHgLabel(levelCounts: number | null | undefined, T: Strings): string {
  if (levelCounts === null || levelCounts === undefined || !Number.isFinite(levelCounts)) return T.causticViewerHgMissing;
  return fmtInt(levelCounts);
}

export function formatCausticBackgroundLine(
  background: CausticRenderBackground | null | undefined,
  lang: Lang,
  T: Strings,
): string {
  if (!background) return T.causticViewerBackgroundPending;
  const level = sig(background.levelCounts, 4, lang);
  const sigma = sig(background.sigmaCounts, 4, lang);
  const method =
    background.requestedMethod === "auto" || background.method === "robust-plane"
      ? T.causticViewerBackgroundMethodAuto
      : background.method;
  const line = T.causticViewerBackgroundSummary({ level, method, sigma });
  return background.degraded ? `${line} · ${T.causticViewerBgDegraded}` : line;
}

function causticHgMarkup(T: Strings, sourceFileId: string, pageIndex: number): string {
  const background = causticFrameRenderCache.getBackground(sourceFileId, pageIndex);
  const label = formatCausticHgLabel(background?.levelCounts, T);
  const value =
    background && Number.isFinite(background.levelCounts) ? String(Math.round(background.levelCounts)) : "";
  return `<span class="cviewer-hg" title="${esc(T.causticViewerHgTooltip)}" data-hg="${esc(value)}">${esc(label)}</span>`;
}

// [UX-B] frame viewer — caption SSOT is formatFrameCaption
export function causticViewerFrameLabel(
  row: CausticCampaignRow,
  T: Strings,
  lang: Lang,
  allRows: readonly CausticCampaignRow[] = S.caustic.rows,
): string {
  const groups = campaignTableZGroups(allRows);
  const fileHeader = campaignFileHeader(allRows);
  return frameCaptionForRow(T, lang, row, groups, fileHeader);
}

export function observedViewerOrder(
  rows: readonly CausticCampaignRow[],
  observations: Readonly<Record<string, CausticFrameObservation>>,
): string[] {
  const hasObs = Object.keys(observations).length > 0;
  return rows
    .filter((row) => row.included && (!hasObs || observations[row.id] !== undefined))
    .map((row) => row.id);
}

export function adjacentViewerRowId(order: readonly string[], currentId: string, delta: -1 | 1): string | null {
  const index = order.indexOf(currentId);
  if (index < 0) return null;
  const next = index + delta;
  if (next < 0 || next >= order.length) return null;
  return order[next] ?? null;
}

export type ViewerStripGroup = { groupId: string; zMm: number; rowIds: string[] };

export function viewerStripGroups(
  rows: readonly CausticCampaignRow[],
  observations: Readonly<Record<string, CausticFrameObservation>>,
): ViewerStripGroup[] {
  const hasObs = Object.keys(observations).length > 0;
  return groupRowsForAggregation(rows)
    .map((group) => ({
      groupId: group.groupId,
      zMm: group.zMm,
      rowIds: group.rowIds.filter((id) => !hasObs || observations[id] !== undefined),
    }))
    .filter((group) => group.rowIds.length > 0);
}

export function imageTabPatchFromCausticFrame(input: {
  pageIndex: number;
  pitchX: string;
  pitchY: string;
  roi: CausticFrameObservation["roi"]["rect"];
  d4SigmaXmm: number;
  d4SigmaYmm: number;
  handoff: Omit<NonNullable<ImageTabState["causticHandoff"]>, "roi" | "d4SigmaXmm" | "d4SigmaYmm">;
  colorMap: ImageColorMap;
}): Partial<ImageTabState> {
  return {
    page: String(input.pageIndex + 1),
    calX: input.pitchX,
    calY: input.pitchY,
    bgMethod: "auto",
    roiMode: "auto",
    colorMap: input.colorMap,
    causticHandoff: {
      ...input.handoff,
      roi: input.roi,
      d4SigmaXmm: input.d4SigmaXmm,
      d4SigmaYmm: input.d4SigmaYmm,
    },
    result: null,
  };
}

/**
 * Both halves through the same formatter. The px half used to run through the
 * unlocalized helper while the µm half was localized, so on German this one
 * function returned a string with two different decimal marks in it.
 */
function viewerMetricPair(mm: number | null | undefined, px: number | null | undefined, lang: Lang): string {
  const umText = mm === null || mm === undefined || !Number.isFinite(mm) ? "—" : withUnit(sig(mm * 1000, 4, lang), "µm");
  const pxText = px === null || px === undefined || !Number.isFinite(px) ? "—" : withUnit(sig(px, 4, lang), "px");
  return `${umText} · ${pxText}`;
}

function viewerSweepText(observation: CausticFrameObservation, T: Strings, lang: Lang): string {
  const x = observation.sweep.convergenceX;
  const y = observation.sweep.convergenceY;
  if (x.length === 0 && y.length === 0) return T.causticViewerSweepNone;
  const expansions = [...new Set([...x, ...y].map((item) => item.expansion))].sort((a, b) => a - b);
  const allPassed = [...x, ...y].every((item) => item.passed);
  const expansionText = expansions
    .map((value) => `×${lang === "de" ? String(value).replace(".", ",") : String(value)}`)
    .join(` ${lang === "de" ? "und" : "and"} `);
  if (allPassed && expansions.length > 0) {
    return `${T.causticViewerSweepStatus(observation.sweep.status)} · ${T.causticViewerSweepStable(expansionText)}`;
  }
  const axis = (label: string, items: typeof x): string =>
    items
      .map((item) => `${label} ×${item.expansion} ${item.passed ? T.causticViewerSweepPass : T.causticViewerSweepFail}`)
      .join(" · ");
  return [T.causticViewerSweepStatus(observation.sweep.status), axis("x", x), axis("y", y)]
    .filter((part) => part.length > 0)
    .join(" · ");
}

function renderCausticViewerStrip(
  T: Strings,
  rows: readonly CausticCampaignRow[],
  observations: Readonly<Record<string, CausticFrameObservation>>,
  selectedId: string,
): string {
  const groups = viewerStripGroups(rows, observations);
  if (groups.length === 0) return "";
  const ordinals = campaignGroupOrdinals(rows);
  const body = groups
    .map((group, index) => {
      const buttons = group.rowIds
        .map((id) => {
          const selected = id === selectedId ? " is-selected" : "";
          return `<button type="button" data-act="caustic-view-open" data-arg="${esc(id)}" class="cviewer-thumb is-pending${selected}" title="${esc(T.causticViewerThumbPending)}">
            <canvas class="cviewer-thumb-canvas" width="64" height="64" data-thumb-row="${esc(id)}"></canvas>
          </button>`;
        })
        .join("");
      const ordinal = ordinals.get(group.groupId) ?? index + 1;
      return `<div class="cviewer-zgroup">
        <div class="cviewer-zgroup-label">z ${esc(withUnit(sig(group.zMm, 4), "mm"))} · ${esc(T.causticGroupOrdinal(ordinal))}</div>
        ${buttons}
      </div>`;
    })
    .join("");
  return `<div class="cviewer-strip">${infoIcon(T, "viewerStrip")}${body}</div>`;
}

export function renderCausticFrameViewer(
  T: Strings,
  lang: Lang,
  st: {
    viewerPreviewView: "closeup" | "full";
    viewerColorMap: ImageColorMap;
    viewerPhase: "idle" | "render";
    viewerErrs: readonly string[];
    busy: boolean;
    files: readonly CausticFileEntry[];
    viewerShowCorrected?: boolean;
    viewerShowBgRects?: boolean;
  },
  row: CausticCampaignRow,
  observation: CausticFrameObservation | undefined,
  allRows: readonly CausticCampaignRow[],
  observations: Readonly<Record<string, CausticFrameObservation>>,
): string {
  const order = observedViewerOrder(allRows, observations);
  const prevId = adjacentViewerRowId(order, row.id, -1);
  const nextId = adjacentViewerRowId(order, row.id, 1);
  const loaded = st.files.some((file) => file.sourceFileId === row.sourceFileId && file.loaded);
  const analyzerDisabled = st.busy || !loaded || !observation;
  const status = observation ? effectivePlaneStatus(observation) : null;
  const geometry = observation ? causticFrameOverlayGeometry(observation) : null;
  const caption = causticViewerFrameLabel(row, T, lang, allRows);
  const pageTitle = T.causticTablePageTooltip(campaignPageDisplay(row.pageIndex), row.pageIndex);
  const coverageClamped = observation ? (observation.roi.clampedX || observation.roi.clampedY) : false;
  const showCorrected = st.viewerShowCorrected !== false;
  const showBgRects = st.viewerShowBgRects === true;
  const renderBackground = causticFrameRenderCache.getBackground(row.sourceFileId, row.pageIndex);
  const backgroundLine = formatCausticBackgroundLine(renderBackground, lang, T);
  const overlayPreview = causticFrameOverlayWithBackgroundRects(
    observation,
    renderBackground?.referenceRects,
    showBgRects,
  );
  const cachedFrame = causticFrameRenderCache.get(row.sourceFileId, row.pageIndex, "raw");
  const widthPx = observation?.widthPx ?? cachedFrame?.width ?? 0;
  const heightPx = observation?.heightPx ?? cachedFrame?.height ?? 0;
  const previewView = widthPx > 0 && heightPx > 0
    ? imageDisplayView(widthPx, heightPx, overlayPreview, {
        previewView: st.viewerPreviewView,
      })
    : fullView(widthPx || 1, heightPx || 1);
  const bgRectsOutside =
    showBgRects &&
    overlayPreview.bgRects.length > 0 &&
    overlayPreview.bgRects.some((rect) => !roiBoundaryVisible(rect, previewView));
  const bgMetric = renderBackground
    ? `${withUnit(sig(renderBackground.levelCounts, 4, lang), T.imgCountsUnit)}${renderBackground.degraded ? ` · ${T.causticViewerBgDegraded}` : ""}`
    : "—";
  const sigmaText = renderBackground
    ? withUnit(sig(renderBackground.sigmaCounts, 4, lang), T.imgCountsUnit)
    : observation
      ? `${sig(observation.noise.sigmaBCounts, 4)} · ${observation.noise.scaleSource}`
      : "—";
  const coverageText = observation
    ? `${sig(observation.roi.coverageSigmaX, 4)} × ${sig(observation.roi.coverageSigmaY, 4)} σ${
        coverageClamped ? ` · ${T.imgClamped}` : ""
      }`
    : "—";
  const reasons = observation ? (observation.planeReasons.map((reason) => esc(T.causticReason(reason))).join(" · ") || "—") : "";
  const loading = st.viewerPhase === "render" ? `<div class="mf-note">${esc(T.causticViewerLoading)}</div>` : "";
  const errs = st.viewerErrs.map((err) => `<div class="mf-note">${esc(err)}</div>`).join("");
  return `<div class="mf-card cviewer" data-viewer-row="${esc(row.id)}" data-cviewer-mode="${showCorrected ? "corrected" : "raw"}" tabindex="-1">
    <div class="caustic-card-head">
      <div class="mf-card-title" title="${esc(pageTitle)}">${esc(caption)}</div>
      ${infoIcon(T, "frameViewer")}
      ${status ? statusPillWithReasons(T, status, observation?.planeReasons ?? []) : ""}
    </div>
    <div class="cviewer-toolbar">
      <button type="button" data-act="caustic-view-prev" class="btn-ghost" ${prevId ? "" : "disabled"}>${esc(T.causticViewerPrev)}</button>
      <button type="button" data-act="caustic-view-next" class="btn-ghost" ${nextId ? "" : "disabled"}>${esc(T.causticViewerNext)}</button>
      <span class="mf-note">${esc(T.causticViewerKeysHint)}</span>
      <div class="mf-seg cviewer-mode">
        ${segBtn("caustic-view-mode", "corrected", T.causticViewerCorrected, showCorrected)}
        ${segBtn("caustic-view-mode", "raw", T.causticViewerRaw, !showCorrected)}
      </div>
      ${infoIcon(T, "viewerCorrected")}
      <button type="button" data-act="caustic-view-bg-rects" class="btn-ghost${showBgRects ? " is-active" : ""}" aria-pressed="${showBgRects ? "true" : "false"}">${esc(T.causticViewerShowBgRects)}</button>
      ${infoIcon(T, "viewerBgRects")}
      <label class="img-colormap-field">
        <span class="mf-lbl">${esc(T.imgColorMap)}</span>
        <select data-k="causticViewerColorMap" class="mf-select img-colormap-select">
          <option value="gray"${st.viewerColorMap === "gray" ? " selected" : ""}>${esc(T.imgColorMapGray)}</option>
          <option value="turbo"${st.viewerColorMap === "turbo" ? " selected" : ""}>${esc(T.imgColorMapTurbo)}</option>
          <option value="viridis"${st.viewerColorMap === "viridis" ? " selected" : ""}>${esc(T.imgColorMapViridis)}</option>
        </select>
      </label>
      <div class="mf-seg">
        ${segBtn("caustic-view-preview", "closeup", T.imgSpotCloseup, st.viewerPreviewView === "closeup")}
        ${segBtn("caustic-view-preview", "full", T.imgViewFull, st.viewerPreviewView === "full")}
      </div>
      <button type="button" data-act="caustic-open-analyzer" data-arg="${esc(row.id)}" class="btn-dashed" ${
        analyzerDisabled ? "disabled" : ""
      }>${esc(T.causticViewerOpenAnalyzer)}</button>
      ${infoIcon(T, "openAnalyzer")}
      <button type="button" data-act="caustic-view-close" class="btn-ghost">${esc(T.causticViewerClose)}</button>
    </div>
    <div class="mf-note cviewer-scale-hint">${esc(T.causticViewerScaleHint)}</div>
    <div class="cviewer-stack">
      <div class="img-preview-frame">
        <canvas id="caustic-frame-canvas" class="img-canvas"></canvas>
        <canvas id="caustic-frame-overlay" class="img-overlay-canvas"></canvas>
      </div>
      <div class="img-colorbar" id="caustic-frame-colorbar">
        <canvas id="caustic-frame-colorbar-canvas" class="img-colorbar-canvas"></canvas>
        <div class="img-colorbar-ticks" id="caustic-frame-colorbar-ticks"></div>
      </div>
    </div>
    ${loading}
    ${errs}
    <div class="cviewer-bg-line">${esc(backgroundLine)}${infoIcon(T, "viewerBackground")}</div>
    ${
      bgRectsOutside
        ? `<div class="cviewer-bg-outside">${esc(T.causticViewerBgRectsOutside)} <button type="button" class="btn-ghost" data-act="caustic-view-preview" data-arg="full">${esc(T.imgViewFull)}</button></div>`
        : ""
    }
    <div class="mf-note-faint" style="margin-top: 8px;">${esc(T.causticViewerDisplayNote)}</div>
    ${
      observation && geometry
        ? `<div class="cviewer-metrics">
      <div class="cviewer-metric">${labelWithInfo(T, T.causticViewerMetricD4x, "viewerMetricD4x")} ${esc(viewerMetricPair(observation.widths.d4SigmaXmm, geometry.d4ImageXPx, lang))}</div>
      <div class="cviewer-metric">${labelWithInfo(T, T.causticViewerMetricD4y, "viewerMetricD4y")} ${esc(viewerMetricPair(observation.widths.d4SigmaYmm, geometry.d4ImageYPx, lang))}</div>
      <div class="cviewer-metric">${labelWithInfo(T, T.causticViewerMetricCentroid, "viewerMetricCentroid")} ${esc(
        `${sig(observation.lab.centroidXmm, 4)}, ${sig(observation.lab.centroidYmm, 4)} mm · ${
          geometry.centroid ? `${sig(geometry.centroid.x, 4)}, ${sig(geometry.centroid.y, 4)} px` : "—"
        }`,
      )}</div>
      <div class="cviewer-metric">${labelWithInfo(T, T.causticViewerMetricBackground, "viewerMetricBackground")} ${esc(bgMetric)}</div>
      <div class="cviewer-metric">${labelWithInfo(T, T.causticViewerMetricSigmaB, "viewerMetricSigmaB")} ${esc(sigmaText)}</div>
      <div class="cviewer-metric">${labelWithInfo(T, T.causticViewerMetricCoverage, "viewerMetricCoverage")} ${esc(coverageText)}</div>
      <div class="cviewer-metric">${labelWithInfo(T, T.causticViewerMetricSweep, "viewerMetricSweep")} ${esc(viewerSweepText(observation, T, lang))}</div>
    </div>
    <div class="mf-note">${reasons}</div>`
        : `<div class="cviewer-preview-note mf-note">${esc(T.causticViewerNotObservedNote)}</div>`
    }
    ${renderCausticViewerStrip(T, allRows, observations, row.id)}
  </div>`;
}

// Plan v6 §9.2 (v6.9 I-42): the nominal curve and the uncertainty bands are
// only drawn for an axis whose fit parameters are actually usable to evaluate
// gaussianRadiusAtZ — a blocked or degenerate fit (rank-deficient, condition-
// blocked, non-physical a/waist) carries non-finite w0Mm/z0Mm/m2 by design
// (packages/caustic/src/fit.ts blockedAxisFit). Falling through to the curve
// math for such an axis is exactly what used to throw
// "waistRadiusMm must be finite" out of packages/optics/src/gaussian.ts and
// tear down the whole render. A blocked or badly conditioned axis still shows
// its measured points with error bars — it just never gets a curve.
// F-05 (1C-E): rayleighRangeMm asserts waistRadiusMm > 0, wavelengthUm > 0 AND
// m2 > 0. A bundle import can carry m2 = 0, a negative m2 or a zero wavelength
// past every fit gate, so all three are checked here — `Number.isFinite(m2)`
// alone was not enough.
function axisFitIsPlottable(axisFit: CausticAxisFit | null, wavelengthUm: number): axisFit is CausticAxisFit {
  return (
    axisFit !== null &&
    axisFit.fitStatus !== "blocked" &&
    Number.isFinite(axisFit.w0Mm) &&
    axisFit.w0Mm > 0 &&
    Number.isFinite(axisFit.z0Mm) &&
    Number.isFinite(axisFit.m2) &&
    axisFit.m2 > 0 &&
    Number.isFinite(wavelengthUm) &&
    wavelengthUm > 0
  );
}

/** One axis of the stored ensemble draws, decoded once per plot. */
export type CausticAxisDraws = { count: number; w0Mm: Float64Array; z0Mm: Float64Array; m2: Float64Array };

/**
 * Decode the ensemble tuple columns for one axis (§7.2 encoding, through
 * packages/api). Every stored tuple is a VALID draw by construction — the
 * generator only appends surviving draws — so a boundary-truncated draw
 * (M² clamped at 1) is part of the band exactly as the plan requires.
 * Returns null when the columns cannot be decoded; the plot then falls back to
 * curve-only instead of tearing down the render.
 */
export function decodeAxisDraws(ensemble: MeasuredSourceEnsemble, axis: "x" | "y"): CausticAxisDraws | null {
  try {
    const tuples = decodeEnsembleTuples(ensemble);
    if (!(tuples.count > 0)) return null;
    return axis === "x"
      ? { count: tuples.count, w0Mm: tuples.w0xMm, z0Mm: tuples.z0xMm, m2: tuples.m2x }
      : { count: tuples.count, w0Mm: tuples.w0yMm, z0Mm: tuples.z0yMm, m2: tuples.m2y };
  } catch {
    return null;
  }
}

/**
 * Same quantile convention as the envelope propagation
 * (packages/caustic/src/envelope.ts quantileAt): rank = ceil(p·n), clamped
 * into the array. With two draws this returns the two extremes exactly, which
 * is what the O-11 oracle pins.
 */
export function drawQuantile(sorted: Float64Array, count: number, p: number): number {
  if (count === 0) return Number.NaN;
  const rank = Math.ceil(p * count);
  return sorted[Math.min(count - 1, Math.max(0, rank - 1))];
}

/**
 * F-11 (1C-E): the 68/95 % bands are quantiles of w(z) over the ensemble
 * draws, not the w0 interval scaled by the nominal shape factor. The old form
 * assumed perfect correlation between w0 and the shape and carried no z0/M²
 * spread at all, so it was systematically too narrow in the far field.
 * `scratch` is reused across the z grid so a 121 × 2048 evaluation allocates
 * nothing per sample.
 */
function bandAtZ(
  draws: CausticAxisDraws,
  zMm: number,
  wavelengthUm: number,
  scratch: Float64Array,
): { q16: number; q84: number; q025: number; q975: number } | null {
  let eligible = 0;
  for (let index = 0; index < draws.count; index += 1) {
    const w0 = draws.w0Mm[index];
    const m2 = draws.m2[index];
    const z0 = draws.z0Mm[index];
    if (!(w0 > 0) || !(m2 > 0) || !Number.isFinite(z0)) continue;
    const radius = gaussianRadiusAtZ(zMm - z0, w0, wavelengthUm, m2);
    if (!Number.isFinite(radius)) continue;
    scratch[eligible] = radius;
    eligible += 1;
  }
  if (eligible === 0) return null;
  const view = scratch.subarray(0, eligible);
  view.sort();
  return {
    q16: drawQuantile(view, eligible, 0.16),
    q84: drawQuantile(view, eligible, 0.84),
    q025: drawQuantile(view, eligible, 0.025),
    q975: drawQuantile(view, eligible, 0.975),
  };
}

/**
 * Quantile bands over the whole z grid. Split out of buildCausticFitPlot so the
 * memo below has exactly one thing to cache.
 */
function computeBands(
  draws: CausticAxisDraws,
  zSamples: readonly number[],
  wavelengthUm: number,
): CausticFitPlotBand[] {
  const bands: CausticFitPlotBand[] = [];
  const scratch = new Float64Array(draws.count);
  for (const zMm of zSamples) {
    const quantiles = bandAtZ(draws, zMm, wavelengthUm, scratch);
    if (!quantiles) continue;
    bands.push({
      zMm,
      innerLo: 2 * quantiles.q16,
      innerHi: 2 * quantiles.q84,
      outerLo: 2 * quantiles.q025,
      outerHi: 2 * quantiles.q975,
    });
  }
  return bands;
}

// The bands cost ~45 ms for both axes at the pinned 2048 draws, and
// buildCausticFitPlot runs on EVERY render of the caustic tab — including every
// keystroke in the campaign table. The inputs are fully identified by the
// ensemble digest, the fit fingerprint, the axis and the z window, so one
// cached result per axis removes the repeat cost without any staleness: a new
// fit or a new ensemble changes the key. The cached array is handed out by
// reference and must be treated as read-only (plotSvg only reads it).
type BandMemoEntry = { key: string; bands: CausticFitPlotBand[] };
const bandMemo = new Map<"x" | "y", BandMemoEntry>();

/** Null when the inputs carry no stable identity; the bands are then always recomputed. */
function bandMemoKey(
  fit: CausticCampaignFit,
  ensemble: MeasuredSourceEnsemble,
  axis: "x" | "y",
  z0: number,
  z1: number,
): string | null {
  const digest = ensemble.digest;
  const fingerprint = fit.fingerprint;
  if (typeof digest !== "string" || digest === "") return null;
  if (typeof fingerprint !== "string" || fingerprint === "") return null;
  return `${digest}|${fingerprint}|${axis}|${z0}|${z1}`;
}

/** Test hook: drop the cached bands so a fresh computation is observable. */
export function resetCausticFitPlotMemo(): void {
  bandMemo.clear();
}

export function buildCausticFitPlot(
  groups: readonly CausticPlaneGroup[],
  fit: CausticCampaignFit | null,
  ensemble: MeasuredSourceEnsemble | null,
  axis: "x" | "y",
): CausticFitPlot {
  const points: CausticFitPlotPoint[] = groups.map((group) => {
    const s = axis === "x" ? group.s.x : group.s.y;
    const included = fit ? fit.includedGroupIds.includes(group.groupId) : true;
    return {
      zMm: group.zMm,
      d4SigmaMm: 2 * Math.sqrt(Math.max(s.valueMm2, 0)),
      errorMm: d4SigmaErrorMm(s.valueMm2, s.varianceMm4),
      included,
    };
  });
  const zs = points.map((point) => point.zMm);
  const zMin = zs.length > 0 ? Math.min(...zs) : 0;
  const zMax = zs.length > 0 ? Math.max(...zs) : 1;
  const span = Math.max(zMax - zMin, 1e-6);
  const z0 = zMin - span * 0.08;
  const z1 = zMax + span * 0.08;
  const axisFit: CausticAxisFit | null = fit ? fit[axis] : null;
  const wavelengthUm = fit?.wavelengthUm ?? 1.064;
  const curve: CausticFitPlotSample[] = [];
  let bands: CausticFitPlotBand[] = [];
  if (axisFitIsPlottable(axisFit, wavelengthUm)) {
    const zSamples: number[] = [];
    for (let i = 0; i <= CAUSTIC_PLOT_Z_SAMPLES; i += 1) {
      const zMm = z0 + ((z1 - z0) * i) / CAUSTIC_PLOT_Z_SAMPLES;
      zSamples.push(zMm);
      curve.push({ zMm, d4SigmaMm: 2 * gaussianRadiusAtZ(zMm - axisFit.z0Mm, axisFit.w0Mm, wavelengthUm, axisFit.m2) });
    }
    if (ensemble && fit) {
      const key = bandMemoKey(fit, ensemble, axis, z0, z1);
      const cached = key === null ? undefined : bandMemo.get(axis);
      if (cached !== undefined && cached.key === key) {
        bands = cached.bands;
      } else {
        const draws = decodeAxisDraws(ensemble, axis);
        bands = draws ? computeBands(draws, zSamples, wavelengthUm) : [];
        if (key !== null) bandMemo.set(axis, { key, bands });
      }
    }
  }
  let rMax = Math.max(...points.map((point) => point.d4SigmaMm + point.errorMm), 0);
  for (const sample of curve) rMax = Math.max(rMax, sample.d4SigmaMm);
  for (const band of bands) rMax = Math.max(rMax, band.outerHi);
  rMax = rMax > 0 ? rMax * 1.15 : 1;
  return { points, curve, bands, z0, z1, rMax };
}

function plotSvg(plot: CausticFitPlot, axisLabel: string): string {
  const L = 52;
  const R = 624;
  const T2 = 14;
  const B = 268;
  const x = (zMm: number) => L + ((zMm - plot.z0) / (plot.z1 - plot.z0)) * (R - L);
  const y = (r: number) => B - (r / plot.rMax) * (B - T2);
  const zTicks: Array<{ x: string; label: string }> = [];
  const step = (plot.z1 - plot.z0) / 5;
  for (let i = 0; i <= 5; i += 1) zTicks.push({ x: x(plot.z0 + step * i).toFixed(1), label: fmtAxisTick(plot.z0 + step * i, step) });
  const rTicks: Array<{ y: string; label: string }> = [];
  for (let i = 1; i <= 3; i += 1) rTicks.push({ y: y((plot.rMax * i) / 3.5).toFixed(1), label: fmtAxisTick((plot.rMax * i) / 3.5, plot.rMax / 3.5) });
  const outerBand = plot.bands
    .map((band, i) => `${i === 0 ? "M" : "L"}${x(band.zMm).toFixed(1)} ${y(band.outerHi).toFixed(1)}`)
    .concat([...plot.bands].reverse().map((band) => `L${x(band.zMm).toFixed(1)} ${y(band.outerLo).toFixed(1)}`))
    .join(" ");
  const innerBand = plot.bands
    .map((band, i) => `${i === 0 ? "M" : "L"}${x(band.zMm).toFixed(1)} ${y(band.innerHi).toFixed(1)}`)
    .concat([...plot.bands].reverse().map((band) => `L${x(band.zMm).toFixed(1)} ${y(band.innerLo).toFixed(1)}`))
    .join(" ");
  const curve = plot.curve.map((sample, i) => `${i === 0 ? "M" : "L"}${x(sample.zMm).toFixed(1)} ${y(sample.d4SigmaMm).toFixed(1)}`).join(" ");
  return `<svg viewBox="0 0 640 300" class="plot-svg caustic-fit-svg" style="max-width: 860px;">
    ${zTicks.map((tick) => `<line x1="${tick.x}" y1="14" x2="${tick.x}" y2="268" stroke="#1A212C" stroke-width="1"></line>
      <text x="${tick.x}" y="284" fill="#5C6675" font-size="10" font-family="IBM Plex Mono" text-anchor="middle">${esc(tick.label)}</text>`).join("")}
    ${rTicks.map((tick) => `<line x1="52" y1="${tick.y}" x2="624" y2="${tick.y}" stroke="#1A212C" stroke-width="1"></line>
      <text x="46" y="${tick.y}" fill="#5C6675" font-size="10" font-family="IBM Plex Mono" text-anchor="end">${esc(tick.label)}</text>`).join("")}
    <text x="622" y="296" fill="#5C6675" font-size="10" font-family="IBM Plex Mono" text-anchor="end">z [mm]</text>
    <text x="14" y="26" fill="#5C6675" font-size="10" font-family="IBM Plex Mono">${esc(axisLabel)}</text>
    ${plot.bands.length > 0 ? `<path d="${outerBand} Z" fill="rgba(92,225,160,0.10)" stroke="none"></path>` : ""}
    ${plot.bands.length > 0 ? `<path d="${innerBand} Z" fill="rgba(92,225,160,0.18)" stroke="none"></path>` : ""}
    ${curve ? `<path d="${curve}" stroke="#5CE1A0" stroke-width="1.7" fill="none"></path>` : ""}
    ${plot.points
      .map((point) => {
        const cx = x(point.zMm).toFixed(1);
        const cy = y(point.d4SigmaMm).toFixed(1);
        const y0 = y(Math.max(0, point.d4SigmaMm - point.errorMm)).toFixed(1);
        const y1 = y(point.d4SigmaMm + point.errorMm).toFixed(1);
        const stroke = point.included ? "#6FA8F5" : "#5C6675";
        return `<line x1="${cx}" y1="${y0}" x2="${cx}" y2="${y1}" stroke="${stroke}" stroke-width="1"></line>
          <circle cx="${cx}" cy="${cy}" r="3.2" fill="none" stroke="${stroke}" stroke-width="1.5"></circle>`;
      })
      .join("")}
  </svg>`;
}

export function statusLabel(T: Strings, token: string): string {
  return T.causticStatus(token);
}

function statusPill(T: Strings, token: string, color: string): string {
  return `<span class="caustic-status-pill" data-status="${esc(token)}" style="color: ${color}; border-color: ${color}55; background: ${color}14;">${esc(statusLabel(T, token))}</span>`;
}

// [UX-A] tooltip pill for campaign table / plane list. Fit/ensemble/PLANES keep
// the private `statusPill` (E2E filters `.caustic-fit-grid .caustic-status-pill`).
export function statusPillWithReasons(
  T: Strings,
  status: "usable" | "review" | "blocked",
  reasonCodes: readonly string[],
): string {
  const color = planeStatusColor(status);
  const labels = reasonCodes.map((code) => T.causticReason(code));
  const tip = labels.length > 0 ? labels.join(" · ") : "—";
  const word = statusLabel(T, status);
  return `<span class="caustic-status-pill cflow-status" tabindex="0" aria-label="${esc(`${word}: ${tip}`)}" data-status="${esc(status)}" data-reasons="${esc(reasonCodes.join("|"))}" style="color: ${color}; border-color: ${color}55; background: ${color}14;">${esc(word)}<span class="cflow-status-tip">${esc(tip)}</span></span>`;
}
// [/UX-A]

// ── 1C-G/4: progress bar ───────────────────────────────────────────────

/** Coarse wall-clock text: seconds under a minute, m:ss under an hour, h:mm above. */
export function formatProgressDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return "—";
  const totalSeconds = Math.round(ms / 1000);
  if (totalSeconds < 60) return `${totalSeconds} s`;
  const minutes = Math.floor(totalSeconds / 60);
  if (minutes < 60) return `${minutes}:${String(totalSeconds % 60).padStart(2, "0")} min`;
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")} h`;
}

/** "~15 s left", or "" when there is no honest estimate yet. */
function remainingText(T: Strings, progress: CausticProgress, nowMs: number): string {
  const remainingMs = estimateRemainingMs(progress, nowMs);
  return remainingMs === null ? "" : `${formatProgressDuration(remainingMs)} ${T.causticProgressRemaining}`;
}

export function progressPhaseLabel(T: Strings, phase: CausticProgress["phase"]): string {
  if (phase === "preflight") return T.causticProgressPreflight;
  if (phase === "observe") return T.causticProgressObserve;
  if (phase === "fit") return T.causticProgressFit;
  if (phase === "propagate") return T.causticProgressPropagate;
  return T.causticProgressBundle;
}

/**
 * The progress block. `total > 0` gives a determinate bar with the unit count,
 * the elapsed time and the estimate of the time left; every other phase gets an
 * indeterminate bar that names the phase only (Plan-free UI decision: an
 * invented percentage for a fit would be a lie). `nowMs` is a parameter so the
 * rendering is deterministic in a test — the call sites pass Date.now().
 */
export function renderCausticProgress(
  T: Strings,
  progress: CausticProgress,
  nowMs: number,
  opts: { showInfo?: boolean } = {},
): string {
  const determinate = progress.total > 0;
  const fraction = progressFraction(progress);
  const elapsedMs = Math.max(0, nowMs - progress.startedAt);
  const remainingMs = estimateRemainingMs(progress, nowMs);
  const counts = determinate ? `${progress.done}/${progress.total} ${T.causticProgressFrames}` : T.causticProgressWorking;
  const times = determinate
    ? `${formatProgressDuration(elapsedMs)} ${T.causticProgressElapsed}${
        remainingMs === null ? "" : ` · ${formatProgressDuration(remainingMs)} ${T.causticProgressRemaining}`
      }`
    : `${formatProgressDuration(elapsedMs)} ${T.causticProgressElapsed}`;
  return `<div class="caustic-progress${determinate ? "" : " is-indeterminate"}" data-progress="${esc(progress.phase)}" role="status" aria-live="polite">
    <div class="caustic-progress-head">
      <span class="caustic-progress-phase">${esc(progressPhaseLabel(T, progress.phase))}</span>
      <span class="caustic-progress-count">${esc(counts)}</span>
      ${progress.label !== "" ? `<span class="caustic-progress-label">${esc(progress.label)}</span>` : ""}
      <span class="caustic-progress-spacer"></span>
      <span class="caustic-progress-time">${esc(times)}</span>
      <button data-act="caustic-abort" class="btn-ghost caustic-progress-cancel">${esc(T.causticProgressCancel)}</button>
      ${opts.showInfo === true ? infoIcon(T, "progress") : ""}
    </div>
    <div class="caustic-progress-track">
      <div class="caustic-progress-fill" style="width: ${determinate ? (fraction * 100).toFixed(1) : "100"}%;"></div>
    </div>
  </div>`;
}

// [UX-A] flow chrome: stepper, next-click highlight, missing-statement hint, review card.

export function isCausticNextAct(next: CausticFlowNextClick, act: string): boolean {
  return next.kind === "act" && next.act === act;
}

export function isCausticNextField(next: CausticFlowNextClick, key: string): boolean {
  return next.kind === "field" && next.key === key;
}

export function causticActionClass(act: string, next: CausticFlowNextClick, idleClass: string): string {
  if (next.kind === "act" && next.act === act) return "btn-primary cflow-next";
  return idleClass;
}

function nextBelongsToCalibration(next: CausticFlowNextClick): boolean {
  if (next.kind === "act") {
    return (
      next.act === "caustic-accept-derived-z" ||
      next.act === "caustic-mapping-confirm" ||
      next.act === "caustic-lut-confirm" ||
      next.act === "caustic-linearity-confirm"
    );
  }
  if (next.kind === "field") return next.key === "causticFlatField" || next.key.startsWith("causticZ-");
  return false;
}

export function causticFocusArg(
  stepId: CausticFlowStepId,
  next: CausticFlowNextClick,
  state: CausticTabState,
): CausticFlowFocusTarget {
  if (stepId === "files") return "act:caustic-pick-files";
  if (stepId === "calibration") {
    if (nextBelongsToCalibration(next)) {
      if (next.kind === "act") return `act:${next.act}`;
      if (next.kind === "field") return `k:${next.key}`;
    }
    return "act:caustic-mapping-confirm";
  }
  if (stepId === "observe") return "act:caustic-observe";
  if (stepId === "fit") return "act:caustic-fit";
  if (reviewHandoffEligible(state.fit, state.ensemble) && !state.reviewHandoffConfirmed) {
    return "act:caustic-review-confirm";
  }
  return "act:caustic-handoff";
}

function flowStepLabel(T: Strings, id: CausticFlowStepId): string {
  if (id === "files") return T.causticFlowStepFiles;
  if (id === "calibration") return T.causticFlowStepCalibration;
  if (id === "observe") return T.causticFlowStepObserve;
  if (id === "fit") return T.causticFlowStepFit;
  return T.causticFlowStepHandoff;
}

function flowStepShortLabel(T: Strings, id: CausticFlowStepId): string {
  if (id === "files") return T.causticFlowStepFilesShort;
  if (id === "calibration") return T.causticFlowStepCalibrationShort;
  if (id === "observe") return T.causticFlowStepObserveShort;
  if (id === "fit") return T.causticFlowStepFitShort;
  return T.causticFlowStepHandoffShort;
}

export function flowContinueLabel(T: Strings, next: CausticFlowNextClick): string {
  if (next.kind === "none" || next.kind === "running") return "";
  if (next.kind === "field") {
    if (next.key === "causticFlatField") return T.causticFlowJumpFlatField;
    if (next.key.startsWith("causticZ-")) return T.causticFlowNextZ;
    return next.key;
  }
  switch (next.act) {
    case "caustic-pick-files":
      return T.causticPickFiles;
    case "caustic-mapping-confirm":
      return T.causticFlowActionMapping;
    case "caustic-lut-confirm":
      return T.causticFlowActionLut;
    case "caustic-linearity-confirm":
      return T.causticFlowActionLinearity;
    case "caustic-observe":
      return T.causticObserve;
    case "caustic-fit":
      return T.causticFit;
    case "caustic-handoff":
      return T.causticAdoptSource;
    case "caustic-abort":
      return T.causticAbort;
    case "caustic-review-confirm":
      return T.causticReviewConfirm;
    case "caustic-accept-derived-z":
      return T.causticDerivedZApply;
    default:
      return next.act;
  }
}

/**
 * While a job runs the flow bar shows WHAT is running, not a next step. The
 * abort stays available, but as a secondary control inside the running block —
 * it can no longer be mistaken for the way forward.
 */
function renderFlowRunning(T: Strings, state: CausticTabState, nowMs: number): string {
  const progress = state.progress;
  const detail =
    progress === null
      ? state.phase ?? ""
      : [
          progressPhaseLabel(T, progress.phase),
          progress.total > 0 ? `${fmtInt(progress.done)}/${fmtInt(progress.total)} ${T.causticProgressFrames}` : "",
          remainingText(T, progress, nowMs),
        ]
          .filter((part) => part !== "")
          .join(" · ");
  return `<div class="cflow-running" role="status" aria-live="polite">
    <span class="cflow-running-spinner" aria-hidden="true"></span>
    <span class="cflow-running-title">${esc(T.causticRunningTitle)}</span>
    ${detail === "" ? "" : `<span class="cflow-running-detail">${esc(detail)}</span>`}
    <button type="button" class="btn-ghost cflow-running-abort" data-act="caustic-abort">${esc(T.causticRunningAbort)}</button>
  </div>`;
}

function renderFlowContinue(T: Strings, next: CausticFlowNextClick, state: CausticTabState, nowMs: number): string {
  if (next.kind === "running") return renderFlowRunning(T, state, nowMs);
  if (next.kind === "none") return "";
  const label = T.causticFlowContinue(flowContinueLabel(T, next));
  return `<button type="button" class="btn-primary cflow-continue" data-act="caustic-flow-next">${esc(label)}</button>`;
}

function flowStatusLabel(T: Strings, status: CausticFlowStepStatus): string {
  if (status === "done") return T.causticFlowStatusDone;
  if (status === "blocked") return statusLabel(T, "blocked");
  return T.causticFlowStatusOpen;
}

function flowCheckClass(next: CausticFlowNextClick, act: string): string {
  return `caustic-check${isCausticNextAct(next, act) ? " cflow-next" : ""}`;
}

export function renderCausticFlowStepper(
  T: Strings,
  steps: readonly CausticFlowStep[],
  currentId: CausticFlowStepId,
  next: CausticFlowNextClick,
  state: CausticTabState,
  nowMs: number = Date.now(),
): string {
  const items = steps
    .map((step, index) => {
      const isCurrent = step.id === currentId;
      const kindClass =
        step.status === "done"
          ? "is-done"
          : isCurrent && step.status === "blocked"
            ? "is-blocked"
            : isCurrent
              ? "is-current"
              : "is-open";
      const focus = causticFocusArg(step.id, next, state);
      const reasonText = step.reasons.map((code) => T.causticFlowReason(code)).join(" · ");
      const tip = [flowStepLabel(T, step.id), flowStatusLabel(T, step.status), reasonText].filter((part) => part !== "").join(" — ");
      return `<li class="cflow-step ${kindClass}" data-flow-step="${esc(step.id)}"${isCurrent ? ` aria-current="step"` : ""} title="${esc(tip)}">
      <button type="button" data-act="caustic-flow-focus" data-arg="${esc(focus)}" title="${esc(tip)}">
        <span class="cflow-num">${index + 1}</span>
        <span class="cflow-label">${esc(flowStepShortLabel(T, step.id))}</span>
      </button>
    </li>`;
    })
    .join("");
  return `<nav class="cflow-bar" aria-label="${esc(T.causticFlowAria)}">
    ${infoIcon(T, "flowStepper")}
    <ol class="cflow-list">${items}</ol>
    ${renderFlowContinue(T, next, state, nowMs)}
  </nav>`;
}

function missingStatementText(T: Strings, id: CausticMissingStatementId): string {
  if (id === "mapping") return T.causticFlowMissingMapping;
  if (id === "lut") return T.causticFlowMissingLut;
  if (id === "linearity") return T.causticFlowMissingLinearity;
  return T.causticFlowMissingFlatField;
}

function missingStatementAction(T: Strings, id: CausticMissingStatementId): string {
  if (id === "mapping") return T.causticFlowJumpMapping;
  if (id === "lut") return T.causticFlowJumpLut;
  if (id === "linearity") return T.causticFlowJumpLinearity;
  return T.causticFlowJumpFlatField;
}

export function renderCausticMissingStatements(T: Strings, state: CausticTabState): string {
  if (state.flowHintDismissed) return "";
  const missing = causticMissingStatements(state);
  if (missing.length === 0) return "";
  const rows = missing
    .map(
      (item) => `<div class="cflow-review-row">
      <span>${esc(missingStatementText(T, item.id))}</span>
      <button type="button" class="btn-dashed cflow-review-act" data-act="caustic-flow-focus" data-arg="${esc(item.target)}">${esc(
        missingStatementAction(T, item.id),
      )}</button>
    </div>`,
    )
    .join("");
  return `<div class="cflow-hint">
    <div class="mf-card-title">${esc(T.causticFlowMissingTitle)}</div>
    <div class="mf-note">${esc(T.causticFlowMissingBody)}</div>
    ${rows}
    <button type="button" class="btn-ghost" data-act="caustic-flow-dismiss-hint">${esc(T.causticFlowMissingHintDismiss)}</button>
  </div>`;
}

function flatFieldSelectLabel(T: Strings, status: CausticTabState["flatFieldStatus"]): string {
  if (status === "applied") return T.causticFlatFieldApplied;
  if (status === "verified-negligible") return T.causticFlatFieldNegligible;
  return T.causticFlatFieldUnknown;
}

function reviewJumpButton(label: string, target: CausticFlowFocusTarget): string {
  return `<button type="button" class="btn-dashed cflow-review-act" data-act="caustic-flow-focus" data-arg="${esc(target)}">${esc(label)}</button>`;
}

export function aggregatedCodeCount(
  rows: readonly { code: string; count: number }[],
  code: string,
): string {
  const row = rows.find((entry) => entry.code === code);
  if (!row) return "";
  return ` (${row.count})`;
}

function reviewCardTitle(
  T: Strings,
  state: CausticTabState,
  agg: ReturnType<typeof aggregateCausticPlaneReasons>,
): string {
  if (causticMissingStatements(state).length > 0) return T.causticFlowReviewTitleCamera;
  if (agg.review > 0) return T.causticFlowReviewTitleReview(agg.review);
  if (agg.blocked > 0) return T.causticFlowReviewTitleBlocked(agg.blocked);
  return T.causticFlowReviewTitleUsable;
}

export function renderCausticReviewSummary(T: Strings, state: CausticTabState): string {
  const agg = aggregateCausticPlaneReasons(state.observations);
  const hasObs = agg.total > 0;
  if (!hasObs) return "";
  const lutOk = state.cameraLutKnown;
  const linOk = state.detectorLinearityConfirmed;
  const flatOk = state.flatFieldStatus !== "unknown";
  const mapOk = state.mappingConfirmed;
  const discardTargetsOpen = !lutOk || !linOk || !flatOk || !mapOk;
  const allUsable = agg.review === 0 && agg.blocked === 0 && causticMissingStatements(state).length === 0;
  const title = reviewCardTitle(T, state, agg);
  const lutRow = `<div class="cflow-review-row">
      <span>${esc(
        lutOk
          ? `${T.causticCameraLutKnown} · ${T.causticFlowConfirmed}`
          : `${T.causticFlowMissingLut}${aggregatedCodeCount(agg.rows, "radiometry-nonlinear-display")}`,
      )}</span>
      ${lutOk ? "" : reviewJumpButton(T.causticFlowJumpLut, "act:caustic-lut-confirm")}
    </div>`;
  const linRow = `<div class="cflow-review-row">
      <span>${esc(
        linOk
          ? `${T.causticDetectorLinearity} · ${T.causticFlowConfirmed}`
          : `${T.causticFlowMissingLinearity}${aggregatedCodeCount(agg.rows, "radiometry-unknown")}`,
      )}</span>
      ${linOk ? "" : reviewJumpButton(T.causticFlowJumpLinearity, "act:caustic-linearity-confirm")}
    </div>`;
  const flatRow = `<div class="cflow-review-row">
      <span>${esc(
        flatOk
          ? `${T.causticFlatField} · ${T.causticFlowConfirmed}`
          : `${T.causticFlowMissingFlatField}${aggregatedCodeCount(agg.rows, "flat-field-unknown")}`,
      )}</span>
      ${flatOk ? "" : reviewJumpButton(T.causticFlowJumpFlatField, "k:causticFlatField")}
    </div>`;
  const mapRow = `<div class="cflow-review-row">
      <span>${esc(
        mapOk
          ? `${T.causticMappingConfirm} · ${T.causticFlowConfirmed}`
          : `${T.causticFlowMissingMapping}${aggregatedCodeCount(agg.rows, "mapping-unconfirmed")}`,
      )}</span>
      ${mapOk ? "" : reviewJumpButton(T.causticFlowJumpMapping, "act:caustic-mapping-confirm")}
    </div>`;
  const operator = new Set<string>(CAUSTIC_OPERATOR_REASON_CODES);
  const other = agg.rows.filter((row) => !operator.has(row.code));
  const otherHtml =
    other.length === 0
      ? ""
      : `<div class="mf-note">${esc(T.causticFlowOtherReasons)}</div>${other
          .map((row) => {
            const action = causticReasonAction(row.code);
            const text = `${T.causticReason(row.code)} (${row.count})`;
            return `<div class="cflow-review-row"><span>${esc(text)}</span>${
              action ? reviewJumpButton(T.causticReason(row.code), action) : ""
            }</div>`;
          })
          .join("")}`;
  const counts = `<div class="mf-note">${agg.total} ${esc(T.causticFlowPlanesWord)} · ${agg.usable} ${esc(statusLabel(T, "usable"))} · ${agg.review} ${esc(statusLabel(T, "review"))} · ${agg.blocked} ${esc(statusLabel(T, "blocked"))}</div>`;
  let fitHtml = "";
  if (state.fit) {
    const xReasons = state.fit.x.reasons.map((code) => T.causticReason(code)).join(" · ");
    const yReasons = state.fit.y.reasons.map((code) => T.causticReason(code)).join(" · ");
    fitHtml += `<div class="mf-note">${esc(T.causticFlowFitSection)}</div>
      <div class="cflow-review-row">
        <span>x ${statusPill(T, state.fit.x.fitStatus, fitStatusColor(state.fit.x.fitStatus))}${xReasons ? ` ${esc(xReasons)}` : ""}</span>
        <button type="button" class="btn-dashed cflow-review-act" data-act="caustic-flow-focus" data-arg="anchor:fit-view">${esc(T.causticFlowStepFit)}</button>
      </div>
      <div class="cflow-review-row">
        <span>y ${statusPill(T, state.fit.y.fitStatus, fitStatusColor(state.fit.y.fitStatus))}${yReasons ? ` ${esc(yReasons)}` : ""}</span>
      </div>`;
  }
  if (state.ensemble) {
    const reasons = state.ensemble.reasons.map((code) => T.causticReason(code)).join(" · ");
    fitHtml += `<div class="cflow-review-row">
      <span>${statusPill(T, state.ensemble.uncertaintyStatus, uncertaintyStatusColor(state.ensemble.uncertaintyStatus))}${reasons ? ` ${esc(reasons)}` : ""}</span>
      ${state.fit ? "" : `<button type="button" class="btn-dashed cflow-review-act" data-act="caustic-flow-focus" data-arg="anchor:fit-view">${esc(T.causticFlowFitSection)}</button>`}
    </div>`;
  }
  const body = `${counts}
    <div class="mf-note">${esc(T.causticFlowRadiometryGroup)}</div>
    <p class="mf-note">${esc(T.causticFlowRadiometryWhyReview)}</p>
    ${lutRow}${linRow}${flatRow}${mapRow}
    ${discardTargetsOpen ? `<div class="mf-note">${esc(T.causticFlowDiscardNote)}</div>` : ""}
    ${otherHtml}
    ${fitHtml}`;
  return `<details class="mf-card cflow-review"${allUsable ? "" : " open"}>
    <summary class="caustic-card-head">
      <div class="mf-card-title">${esc(title)}</div>
      ${infoIcon(T, "reviewSummary")}
    </summary>
    ${body}
  </details>`;
}

function cameraCardStatusLine(T: Strings, state: CausticTabState): string {
  const missing = causticMissingStatements(state).length;
  if (missing === 0) return T.causticCameraStatementsSet(CAUSTIC_STATEMENT_TOTAL, CAUSTIC_STATEMENT_TOTAL);
  return T.causticCameraStatementsMissing(missing);
}

function statementCheck(
  T: Strings,
  next: CausticFlowNextClick,
  act: string,
  checked: boolean,
  label: string,
  explain: string,
  infoKey: CausticInfoKey,
): string {
  return `<label class="${flowCheckClass(next, act)} caustic-statement">
    <input type="checkbox" data-act="${esc(act)}" ${checked ? "checked" : ""}>
    <span class="caustic-statement-body">
      <span class="caustic-statement-label">${esc(label)}${infoIcon(T, infoKey)}</span>
      <span class="caustic-statement-note">${esc(explain)}</span>
    </span>
  </label>`;
}

function renderCausticCameraCard(T: Strings, state: CausticTabState, next: CausticFlowNextClick): string {
  const missing = causticMissingStatements(state).length;
  const statusClass = missing === 0 ? "is-set" : "is-missing";
  return `<div class="caustic-camera-card">
    <div class="caustic-camera-head">
      <div class="mf-card-title">${esc(T.causticRadiometryTitle)}</div>
      <span class="caustic-camera-status ${statusClass}">${esc(cameraCardStatusLine(T, state))}</span>
      ${infoIcon(T, "missingStatements")}
    </div>
    <div class="caustic-btn-row">
      <span class="caustic-btn-with-info"><button type="button" data-act="caustic-camera-preset" class="btn-dashed">${esc(T.causticCameraPreset)}</button>${infoIcon(T, "cameraPreset")}</span>
      <button type="button" data-act="caustic-camera-reset" class="btn-ghost">${esc(T.causticCameraReset)}</button>
    </div>
    ${statementCheck(T, next, "caustic-mapping-confirm", state.mappingConfirmed, T.causticMappingConfirm, T.causticMappingExplain, "mapping")}
    ${statementCheck(T, next, "caustic-lut-confirm", state.cameraLutKnown, T.causticCameraLutKnown, T.causticCameraLutExplain, "cameraLut")}
    ${statementCheck(T, next, "caustic-linearity-confirm", state.detectorLinearityConfirmed, T.causticDetectorLinearity, T.causticDetectorLinearityExplain, "linearity")}
    ${fieldColInfo(
      T,
      T.causticFlatField,
      "flatField",
      `<select data-k="causticFlatField" class="mf-select">
          <option value="unknown" ${state.flatFieldStatus === "unknown" ? "selected" : ""}>${esc(T.causticFlatFieldUnknown)}</option>
          <option value="verified-negligible" ${state.flatFieldStatus === "verified-negligible" ? "selected" : ""}>${esc(T.causticFlatFieldNegligible)}</option>
          <option value="applied" ${state.flatFieldStatus === "applied" ? "selected" : ""}>${esc(T.causticFlatFieldApplied)}</option>
        </select>`,
      false,
      isCausticNextField(next, "causticFlatField") ? "cflow-next" : "",
    )}
    <span class="caustic-statement-note">${esc(T.causticFlatFieldExplain)}</span>
  </div>`;
}

/**
 * U-10: the five campaign actions used to sit at the very bottom of the 300 px
 * settings column, which has its own scroll area — at a 900 px window they were
 * below the fold on arrival, and the wheel only moved them while the pointer
 * happened to be over that column. They now form a bar that sticks to the top
 * of the result column, directly above the table they act on.
 */
function renderCausticActionBar(
  T: Strings,
  st: CausticTabState,
  next: CausticFlowNextClick,
  opts: { includedRows: number; includedObserved: number; detachedRows: number },
): string {
  const observeBlocked = opts.includedRows === 0 || st.busy || opts.detachedRows > 0;
  return `<div class="caustic-action-bar">
    <span class="caustic-action-title">${esc(T.causticActionsTitle)}</span>
    <span class="caustic-btn-with-info"><button data-act="caustic-pick-files" class="${causticActionClass(
      "caustic-pick-files",
      next,
      "btn-dashed",
    )}">${esc(T.causticPickFiles)}</button>${infoIcon(T, "pickFiles")}</span>
    <span class="caustic-btn-with-info"><button data-act="caustic-observe" class="${causticActionClass(
      "caustic-observe",
      next,
      "btn-dashed",
    )}" ${observeBlocked ? "disabled" : ""}>${esc(T.causticObserve)}</button>${infoIcon(T, "observe")}</span>
    <span class="caustic-btn-with-info"><button data-act="caustic-fit" class="${causticActionClass(
      "caustic-fit",
      next,
      "btn-dashed",
    )}" ${opts.includedObserved === 0 || st.busy ? "disabled" : ""}>${esc(T.causticFit)}</button>${infoIcon(T, "fit")}</span>
    <span class="caustic-btn-with-info"><button data-act="caustic-abort" class="btn-ghost" ${
      st.busy ? "" : "disabled"
    }>${esc(T.causticAbort)}</button>${infoIcon(T, "abort")}</span>
    <span class="caustic-action-spacer"></span>
    <span class="caustic-btn-with-info"><button data-act="caustic-bundle-export" class="btn-ghost">${esc(
      T.causticBundleExport,
    )}</button>${infoIcon(T, "bundleExport")}</span>
    <span class="caustic-btn-with-info"><button data-act="caustic-bundle-import" class="btn-ghost">${esc(
      T.causticBundleImport,
    )}</button>${infoIcon(T, "bundleImport")}</span>
  </div>`;
}

// [/UX-A]

function axisTiles(T: Strings, axis: CausticAxisFit, title: string): string {
  const lang = S.lang;
  return `<div class="mf-card">
    <div class="mf-card-title" style="margin-bottom: 8px;">${esc(title)} ${statusPill(T, axis.fitStatus, fitStatusColor(axis.fitStatus))}</div>
    <div class="caustic-axis-grid">
      <div><div class="tile-label">${esc(T.causticFitLabelW0)}</div><div class="tile-value">${esc(formatFitW0(axis.w0Mm, lang))}</div></div>
      <div><div class="tile-label">${esc(T.causticFitLabelZ0)}</div><div class="tile-value">${esc(withUnit(sig(axis.z0Mm, 4, lang), "mm"))}</div></div>
      <div><div class="tile-label">${esc(T.causticFitLabelZR)}</div><div class="tile-value">${esc(withUnit(sig(axis.zRMm, 4, lang), "mm"))}</div></div>
      <div><div class="tile-label">M²</div><div class="tile-value" style="color: ${fitStatusColor(axis.fitStatus)};">${esc(sig(axis.m2, 4, lang))}</div></div>
    </div>
    ${axis.reasons.length > 0 ? `<div class="mf-note" style="margin-top: 8px;">${axis.reasons.map((reason) => esc(T.causticReason(reason))).join(" · ")}</div>` : ""}
  </div>`;
}

/**
 * Highest per-plane clipping risk of the propagated ensemble, as a fraction.
 * Null when nothing was propagated — the summary then says nothing about risk
 * instead of claiming a zero.
 */
export function maxClippingRisk(envelope: MeasuredEnvelopeResult | null): number | null {
  if (!envelope) return null;
  const rows = envelope.draws.clippedPerPlane;
  if (!rows || rows.length === 0) return Number.isFinite(envelope.clippingRisk) ? envelope.clippingRisk : null;
  let max = 0;
  for (const row of rows) if (Number.isFinite(row.risk) && row.risk > max) max = row.risk;
  return max;
}

/**
 * 1C-G/1: the aperture-plane card. The operator saw this as a full-width block
 * under the envelope plot that squeezed the whole beamline layout, showed eight
 * rows of dashes without any measured source, and explained itself in internal
 * plan wording. It is now a normal result card in the right-hand column
 * (renderBeamlineTab passes it into rightPanel), collapsed by default with a
 * one-line summary, and main.ts only calls it while a measured moment source is
 * actually active.
 */
export function renderAperturePlanesTable(
  T: Strings,
  planes: readonly AperturePlaneResult[] | undefined,
  envelope: MeasuredEnvelopeResult | null,
): string {
  if (!planes || planes.length === 0) return "";
  const open = S.caustic.aperturePanelOpen;
  const risk = maxClippingRisk(envelope);
  const summary = [
    `${planes.length} ${T.causticAperturePlanesWord}`,
    envelope
      ? `${T.causticPropagationStatus}: ${T.causticPropagationStatusWord(envelope.propagationStatus)}`
      : "",
    risk === null ? "" : `${T.causticApertureMaxRisk} ${fmtFractionPercent(risk, 3)}`,
  ]
    .filter((part) => part !== "")
    .join(" · ");
  const clipped = new Map(envelope?.draws.clippedPerPlane.map((row) => [`${row.componentId}:${row.surfaceIndex}`, row]) ?? []);
  const planeKind = (plane: AperturePlaneResult): string => {
    if (plane.plane === "entry") return T.causticAperturePlaneEntry;
    if (plane.plane === "exit") return T.causticAperturePlaneExit;
    return T.causticAperturePlaneSurface;
  };
  const rows = planes
    .map((plane) => {
      const clip = clipped.get(`${plane.componentId}:${plane.surfaceIndex}`);
      const color = aperturePlaneStatusColor(plane.status);
      const label = `${plane.componentId} · ${planeKind(plane)}`;
      return `<tr>
        <td>${esc(label)}</td>
        <td>${esc(planeKind(plane))}</td>
        <td>${esc(sig(plane.zMm, 4))}</td>
        <td>${esc(sig(plane.refractiveIndex, 4))}</td>
        <td>${esc(sig(plane.apertureRadiusMm, 4))}</td>
        <td>${esc(sig(plane.radiusXmm, 4))}</td>
        <td>${esc(sig(plane.radiusYmm, 4))}</td>
        <td>${esc(sig(plane.marginModel, 4))}</td>
        <td>${esc(sig(plane.marginLower, 4))}</td>
        <td style="color: ${color};" data-status="${esc(plane.status)}">${esc(T.causticAperturePlaneStatus(plane.status))}</td>
        <td>${clip ? esc(sig(clip.risk, 4)) : "—"}</td>
      </tr>`;
    })
    .join("");
  // The propagation status and the overall clipping risk used to sit in a
  // second note under the table. They live in the summary line now — a
  // duplicate would also make the e2e text locator ambiguous.
  return `<div class="mf-card caustic-aperture-card">
    <button data-act="caustic-aperture-toggle" class="caustic-aperture-head" aria-expanded="${open ? "true" : "false"}">
      <span class="caustic-aperture-caret">${open ? "▾" : "▸"}</span>
      <span class="mf-card-title">${esc(T.causticAperturePlanes)}</span>
      <span class="caustic-aperture-summary">${esc(summary)}</span>
      <span class="caustic-aperture-action">${esc(open ? T.causticHideTable : T.causticShowTable)}</span>
    </button>
    <div class="caustic-aperture-body"${open ? "" : " hidden"}>
      <div class="mf-note caustic-aperture-hint">${esc(T.causticApertureHint)}${labelWithInfo(T, "m_model", "apertureMarginModel")}${labelWithInfo(
        T,
        "m_lower",
        "apertureMarginLower",
      )}${labelWithInfo(T, T.causticClippingRisk, "apertureClippingRisk")}</div>
      <div class="caustic-table-wrap caustic-aperture-table-wrap">
        <table class="caustic-table caustic-aperture-table">
          <thead>
            <tr>
              <th>${esc(T.causticColComponent)}</th>
              <th>${esc(T.causticColPlane)}</th>
              <th>z mm</th>
              <th>n</th>
              <th>r_ap mm</th>
              <th>w_x mm</th>
              <th>w_y mm</th>
              <th>m_model</th>
              <th>m_lower</th>
              <th>${esc(T.causticColStatus)}</th>
              <th>${esc(T.causticClippingRisk)}</th>
            </tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    </div>
  </div>`;
}

function overrideDialog(T: Strings): string {
  if (!S.caustic.overrideOpen) return "";
  return `<div class="modal-backdrop" data-act-backdrop="caustic-override-cancel">
    <div class="modal-box caustic-override-box">
      <div style="font: 600 14px 'Space Grotesk'; color: #E7ECF4;">${esc(T.causticOverrideTitle)}</div>
      <div class="mf-note">${esc(T.causticOverrideHint)}</div>
      <textarea data-k="causticOverrideReason" rows="4" class="mf-textarea" placeholder="${esc(T.causticOverridePlaceholder)}">${esc(S.caustic.overrideReason)}</textarea>
      <div style="display: flex; gap: 8px;">
        <button data-act="caustic-override-apply" class="btn-solid" ${S.caustic.overrideReason.trim() === "" ? "disabled" : ""}>${esc(T.causticOverrideApply)}</button>
        <button data-act="caustic-override-cancel" class="btn-ghost">${esc(T.causticOverrideCancel)}</button>
      </div>
    </div>
  </div>`;
}

/** `nowMs` only feeds the progress block's elapsed/remaining text (1C-G/4). */
export function renderCausticTab(T: Strings, nowMs: number = Date.now()): string {
  const st = S.caustic;
  const kind = handoffKind(st.fit, st.ensemble);
  const canAdopt = handoffEnabled(st.fit, st.ensemble, st.reviewHandoffConfirmed);
  const planeStatus = st.groups.length > 0 ? campaignPlaneStatus(st.groups) : null;
  const warnRows = [
    ...st.errs,
    ...(st.fit?.warnings ?? []).map((warning) => `${warning.code} — ${T.warningDescription(warning.code, warning.message)}`),
  ];
  const loadedSourceIds = new Set(st.files.filter((file) => file.loaded).map((file) => file.sourceFileId));
  const detachedRowCount = st.rows.filter((row) => !loadedSourceIds.has(row.sourceFileId)).length;
  // 1C-F/F-03: an OME map of kind `derived` computed its z from PhysicalSizeZ.
  // The suggestion is shown, marked, and only written into the z column when
  // the operator confirms it.
  const derivedRowCount = st.rows.filter((row) => derivedZOrigin(st.files, row) === "ome").length;
  const nameZRowCount = st.rows.filter((row) => derivedZOrigin(st.files, row) === "name").length;
  const derivedReason = st.files.find((file) => file.omeKind === "derived")?.derivedReason ?? "";
  // [UX-A]
  const projectActive = measuredMomentSourceActive(S.project);
  const adoptedCurrent = causticSourceAdoptedCurrent(st);
  const adopted = projectActive && adoptedCurrent;
  const steps = causticFlowSteps(st, adopted);
  const next = causticFlowNextClick(st, adopted);
  const currentId = causticFlowCurrentId(steps);
  const hasObs = Object.keys(st.observations).length > 0;
  const includedStats = causticIncludedRowStats(st);
  const includedObserved = causticIncludedObservationCount(st);
  const summary = hasObs ? renderCausticReviewSummary(T, st) : "";
  const handoffNote =
    st.handoffNote && adoptedCurrent
      ? `<div class="cflow-handoff-note" role="status">
          <span>${esc(T.causticHandoffDone)}</span>
          <button type="button" class="btn-dashed" data-act="tab" data-arg="beamline">${esc(T.causticHandoffOpenBeamline)}</button>
        </div>`
      : "";
  // [/UX-A]
  const provenanceBanner = st.provenanceDetached
    ? `<div class="warn-box"><div class="warn-box-line">${esc(T.causticProvenanceDetached)}</div></div>`
    : "";
  // [UX-C] table / plane list
  const fileHeader = campaignFileHeader(st.rows);
  const planeList = renderPlaneList(T, S.lang, {
    rows: st.rows,
    files: st.files,
    observations: st.observations,
    zGroupOpen: st.zGroupOpen,
  });
  // [/UX-C]
  const plotX = st.groups.length > 0 ? buildCausticFitPlot(st.groups, st.fit, st.ensemble, "x") : null;
  const plotY = st.groups.length > 0 ? buildCausticFitPlot(st.groups, st.fit, st.ensemble, "y") : null;
  const unquantified = st.ensemble?.sources.unquantified ?? [];
  const boundaryFraction =
    st.ensemble && st.ensemble.validCount + st.ensemble.invalidCount > 0
      ? (st.ensemble.boundaryCountX + st.ensemble.boundaryCountY) / (2 * Math.max(st.ensemble.nDraws, 1))
      : 0;

  return `
  <!-- [UX-A] flow workspace + stepper -->
  <div class="cflow-workspace"${next.kind === "field" ? ` data-cflow-next-field="${esc(next.key)}"` : ""}>
  ${renderCausticFlowStepper(T, steps, currentId, next, st, nowMs)}
  <div class="wb-workspace">
    <div class="wb-side w330 caustic-side">
      <div class="mf-sec-title">${esc(T.causticTabTitle)}${infoIcon(T, "displayBasis")}</div>
      <div class="mf-note" style="line-height: 1.5;">${esc(T.causticIntro)}</div>
      ${fieldColInfo(T, T.wavelengthUm, "wavelength", unitInput("causticWavelength", st.wavelengthUm, "µm"))}
      <div class="caustic-pitch-grid" style="display: grid; grid-template-columns: 1fr 1fr; gap: 8px;">
        ${fieldColInfo(T, T.causticPitchX, "pitchX", unitInput("causticPitchX", st.pitchX, "µm"))}
        ${fieldColInfo(T, T.causticPitchY, "pitchY", unitInput("causticPitchY", st.pitchY, "µm"))}
      </div>
      ${renderCausticCameraCard(T, st, next)}
      ${hasObs ? "" : renderCausticMissingStatements(T, st)}
      <details class="caustic-advanced">
        <summary class="caustic-advanced-summary">${esc(T.causticAdvanced)}</summary>
        ${fieldColInfo(T, T.causticZRef, "zRef", unitInput("causticZRef", st.zRefMm, "mm"))}
        ${fieldColInfo(T, T.causticPower, "power", unitInput("causticPower", st.powerW, "W"))}
        ${fieldColInfo(
          T,
          T.causticBackgroundMethod,
          "backgroundMethod",
          `<select data-k="causticBackgroundMethod" class="mf-select">
            <option value="auto"${st.backgroundMethod === "auto" ? " selected" : ""}>${esc(T.causticBgAuto)}</option>
            <option value="none"${st.backgroundMethod === "none" ? " selected" : ""}>${esc(T.causticBgNone)}</option>
          </select>`,
        )}
      </details>
      ${st.bundleNote ? `<div class="mf-note">${esc(st.bundleNote)}</div>` : ""}
    </div>
    <div class="wb-center">
      ${renderCausticActionBar(T, st, next, {
        includedRows: includedStats.included,
        includedObserved,
        detachedRows: detachedRowCount,
      })}
      ${provenanceBanner}
      ${handoffNote}
      ${st.busy && st.progress === null ? `<div class="mf-note">${esc(T.causticBusy)} (${esc(st.phase ?? "")})</div>` : ""}
      ${
        st.discardedObservationCount > 0 && !hasObs
          ? `<div class="cflow-alert" role="status">
              <div class="cflow-alert-title">${esc(T.causticDiscardedTitle)}</div>
              <div class="cflow-alert-body">${esc(T.causticDiscardedNote(st.discardedObservationCount))}</div>
            </div>`
          : ""
      }
      ${st.progress ? renderCausticProgress(T, st.progress, nowMs, { showInfo: true }) : ""}
      ${warnLines(warnRows)}
      ${summary}
      <div class="mf-card" data-drop="caustic-files">
        <div class="caustic-card-head">
          <div class="mf-card-title">${esc(T.causticCampaignTable)}</div>
          ${infoIcon(T, "campaignTable")}
        </div>
        <div class="img-drop ctable-drop" data-drop="caustic-files" data-act="caustic-pick-files" role="button" tabindex="0">${esc(T.causticDropHint)}</div>
        <div class="mf-note caustic-files-order-note">${esc(T.causticFilesOrderNote)}</div>
        <div class="caustic-legend">
          ${labelWithInfo(T, T.causticTableZGroup, "tableZGroup")}
          ${derivedRowCount > 0 ? labelWithInfo(T, T.causticDerivedZMark, "derivedZ") : ""}
          ${nameZRowCount > 0 ? labelWithInfo(T, T.causticNameZMark, "nameZ") : ""}
        </div>
        ${detachedRowCount > 0 ? `<div class="mf-note" style="margin-bottom: 8px;">${esc(T.causticFilesDetached)}</div>` : ""}
        ${
          derivedRowCount > 0
            ? `<div class="warn-box caustic-derived-z"><div class="warn-box-line">${esc(T.causticDerivedZHint)}${
                derivedReason ? ` (${esc(derivedReason)})` : ""
              }</div>
              <button data-act="caustic-accept-derived-z" class="btn-dashed" style="margin-top: 6px;">${esc(T.causticDerivedZApply)}</button>${infoIcon(T, "acceptDerivedZ")}</div>`
            : ""
        }
        ${
          nameZRowCount > 0
            ? `<div class="warn-box caustic-name-z"><div class="warn-box-line">${esc(T.causticNameZHint)}</div>
              <button data-act="caustic-accept-derived-z" class="btn-dashed" style="margin-top: 6px;">${esc(T.causticNameZApply)}</button></div>`
            : ""
        }
        ${renderZAssist(T, { rows: st.rows, fieldValue: fv })}
        ${renderCampaignTable(T, S.lang, {
          rows: st.rows,
          files: st.files,
          observations: st.observations,
          selectedRowId: st.selectedRowId,
          zGroupOpen: st.zGroupOpen,
          fieldValue: fv,
        })}
      </div>
      <div class="mf-card">
        <div class="caustic-card-head">
          <div class="mf-card-title">${esc(T.causticPlanes)} ${planeStatus ? statusPill(T, planeStatus, planeStatusColor(planeStatus)) : ""}</div>
          ${infoIcon(T, "overrideReason")}
        </div>
        ${planeList || `<div class="mf-note">${esc(T.causticPlanesEmpty)}</div>`}
      </div>
      ${
        (() => {
          const viewerRow = st.viewerOpen && st.viewerRowId ? st.rows.find((row) => row.id === st.viewerRowId) : undefined;
          const viewerObs = viewerRow ? st.observations[viewerRow.id] : undefined;
          const body =
            st.viewerOpen && viewerRow
              ? renderCausticFrameViewer(T, S.lang, st, viewerRow, viewerObs, st.rows, st.observations)
              : "";
          return body
            ? `<!-- [UX-B] viewer-card begin -->${body}<!-- [UX-B] viewer-card end -->`
            : "";
        })()
      }
      ${
        st.fit
          ? `<div class="mf-card" data-flow-anchor="fit-view">
              <div class="caustic-card-head">
                <div class="mf-card-title">${esc(T.causticFitView)}</div>
                ${infoIcon(T, "fitView")}
              </div>
              <div class="mf-note">${esc(T.causticFitLegend)}</div>
              <div class="caustic-fit-grid">
                ${axisTiles(T, st.fit.x, T.xAxis)}
                ${axisTiles(T, st.fit.y, T.yAxis)}
              </div>
              ${plotX ? `<div class="mf-card-title" style="margin: 12px 0 4px;">${esc(T.xAxis)} · D4σ</div>${plotSvg(plotX, "D4σ [mm]")}` : ""}
              ${plotY ? `<div class="mf-card-title" style="margin: 12px 0 4px;">${esc(T.yAxis)} · D4σ</div>${plotSvg(plotY, "D4σ [mm]")}` : ""}
            </div>`
          : ""
      }
      ${
        st.ensemble
          ? `<div class="mf-card">
              <div class="caustic-card-head">
                <div class="mf-card-title">${esc(T.causticEnsemble)} ${statusPill(T, st.ensemble.uncertaintyStatus, uncertaintyStatusColor(st.ensemble.uncertaintyStatus))}</div>
                ${infoIcon(T, "ensemble")}
              </div>
              <div class="mf-note">${esc(
                T.causticEnsembleLine({
                  status: statusLabel(T, st.ensemble.uncertaintyStatus),
                  valid: fmtInt(st.ensemble.validCount),
                  total: fmtInt(st.ensemble.nDraws),
                  boundary:
                    boundaryFraction === 0
                      ? T.causticEnsembleNoBoundary
                      : T.causticEnsembleAtBoundary(sig(boundaryFraction, 3)),
                }),
              )}</div>
              <div class="mf-note">${esc(T.causticUnquantified)}: ${unquantified.length > 0 ? unquantified.map((item) => esc(item)).join(", ") : "—"}</div>
              ${st.ensemble.reasons.map((reason) => `<div class="mf-note">${esc(T.causticReason(reason))}</div>`).join("")}
            </div>`
          : ""
      }
      ${
        !st.fit
          ? `<div class="mf-card">
        <div class="mf-note">${esc(T.causticHandoffIdle)}</div>
      </div>`
          : (() => {
              const setupMode = (st as any).setupMode ?? "direct";
              return `
      <div class="mf-card" style="margin-bottom: 8px;">
        <div style="display: flex; align-items: center; justify-content: space-between; gap: 12px;">
          <div style="display: flex; align-items: center; gap: 6px;">
            <label class="mf-sec-title" style="margin: 0;">${esc(T.trainSetupLabel)}</label>${infoIcon(T, "setupMode")}
          </div>
          <div style="display: flex; gap: 16px;">
            <label style="display: flex; align-items: center; gap: 6px; font-size: 13px; cursor: pointer;">
              <input type="radio" name="caustic-setup-mode" data-act="caustic-setup-mode" value="direct" ${setupMode === "direct" ? "checked" : ""}>
              <span>${esc(T.trainSetupDirect)}</span>
            </label>
            <label style="display: flex; align-items: center; gap: 6px; font-size: 13px; cursor: pointer;">
              <input type="radio" name="caustic-setup-mode" data-act="caustic-setup-mode" value="train" ${setupMode === "train" ? "checked" : ""}>
              <span>${esc(T.trainSetupTrain)}</span>
            </label>
          </div>
        </div>
      </div>
      ${
        setupMode === "direct"
          ? `<div class="mf-card">
        <label class="${flowCheckClass(next, "caustic-review-confirm")}"${kind === "review" ? "" : " hidden"}>
          <input type="checkbox" data-act="caustic-review-confirm" ${st.reviewHandoffConfirmed ? "checked" : ""}>
          <span>${esc(T.causticReviewConfirm)}</span>
          ${infoIcon(T, "reviewConfirm")}
        </label>
        <div class="caustic-handoff-row" style="display: flex; gap: 8px; margin-top: 8px; align-items: center;">
          <button data-act="caustic-handoff" class="${adoptedCurrent ? "btn-dashed" : causticActionClass("caustic-handoff", next, "btn-dashed")}" ${canAdopt && !adoptedCurrent ? "" : "disabled"}>${esc(adoptedCurrent ? T.causticAdopted : T.causticAdoptSource)}</button>
          ${infoIcon(T, "handoff")}
          <span class="mf-note">${esc(kind === "auto" ? T.causticHandoffAuto : kind === "review" ? T.causticHandoffReview : T.causticHandoffBlocked)}</span>
        </div>
      </div>`
          : renderMeasurementTrainCard(
              T,
              (st as any).trainDraft ?? initialMeasurementTrainDraft(),
              (st as any).trainResult ?? null,
            )
      }`;
            })()
      }
    </div>
  </div>
  </div>
  <!-- [/UX-A] -->
  ${overrideDialog(T)}`;
}

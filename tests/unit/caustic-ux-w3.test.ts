import assert from "node:assert/strict";
import test from "node:test";
import type { CausticFrameObservation } from "../../packages/api/src/index.ts";
import { strings } from "../../apps/web/src/i18n.ts";
import {
  initialCausticTabState,
  setCausticBackgroundMethod,
  campaignContextBackgroundMethod,
  causticObserveBackground,
  validateBundleCampaignContext,
  BundleShapeError,
  type CausticCampaignRow,
} from "../../apps/web/src/state.ts";
import {
  observedViewerOrder,
  viewerStripGroups,
  renderCampaignTable,
  renderCausticFrameViewer,
} from "../../apps/web/src/views/caustic.ts";
import { renderHeader } from "../../apps/web/src/views/chrome.ts";
import { S } from "../../apps/web/src/store.ts";

const T = strings("en");
const DE = strings("de");

function testRow(partial: Partial<CausticCampaignRow> & Pick<CausticCampaignRow, "id" | "zMm">): CausticCampaignRow {
  return {
    sourceFileId: "src-1",
    fileName: "plane.tif",
    pageIndex: 0,
    groupId: "g1",
    included: true,
    ...partial,
  };
}

function testObs(partial: Partial<CausticFrameObservation> & Pick<CausticFrameObservation, "frameId">): CausticFrameObservation {
  return {
    zMm: 0,
    planeStatus: "usable",
    planeReasons: [],
    warnings: [],
    fingerprint: "fp-1",
    widthPx: 100,
    heightPx: 100,
    widths: { d4SigmaXmm: 0.2, d4SigmaYmm: 0.2, wxMm: 0.1, wyMm: 0.1, sxMm2: 0.01, syMm2: 0.01 },
    calibration: { pixelPitchUmX: 3.45, pixelPitchUmY: 3.45 },
    mapping: { swapXY: false, flipX: false, flipY: false, offsetXmm: 0, offsetYmm: 0, confirmed: true },
    background: { method: "auto", requestedMethod: "auto", degraded: false },
    roi: {
      rect: { x0: 10, y0: 10, width: 80, height: 80 },
      source: "auto",
      coverageSigmaX: 4.5,
      coverageSigmaY: 4.5,
      clampedX: false,
      clampedY: false,
    },
    lab: { centroidXmm: 0.5, centroidYmm: 0.5 },
    resolution: { sigmaPxX: 15, sigmaPxY: 15 },
    noise: { sigmaBCounts: 1.2, scaleSource: "mad" },
    ...partial,
  } as CausticFrameObservation;
}

function testFile(sourceFileId = "src-1"): {
  sourceFileId: string;
  fileName: string;
  pageCount: number;
  omeKind: "absent";
  loaded: boolean;
  warnings: string[];
} {
  return { sourceFileId, fileName: "plane.tif", pageCount: 1, omeKind: "absent", loaded: true, warnings: [] };
}

test("Wave 3: campaign table enables view button before observe when file is loaded", () => {
  const rows = [testRow({ id: "r1", zMm: "10" })];
  const files = [testFile()];
  const observations: Record<string, CausticFrameObservation> = {};

  S.caustic.busy = false;
  const html = renderCampaignTable(T, "en", {
    rows,
    files,
    observations,
    selectedRowId: null,
    zGroupOpen: {},
    fieldValue: (_k, val) => val,
  });

  // The view button must NOT be disabled even without observation
  assert.match(html, /data-act="caustic-view-open"[^>]*class="btn-ghost ctable-view-btn"/);
  assert.doesNotMatch(html, /ctable-view-btn[^>]*disabled/);
});

test("Wave 3: viewer before observe displays preview note and hides metrics grid", () => {
  const r = testRow({ id: "r1", zMm: "10" });
  const rows = [r];
  const observations: Record<string, CausticFrameObservation> = {};
  const viewerState = {
    viewerPreviewView: "closeup" as const,
    viewerColorMap: "gray" as const,
    viewerPhase: "idle" as const,
    viewerErrs: [],
    busy: false,
    files: [testFile()],
  };

  const html = renderCausticFrameViewer(T, "en", viewerState, r, undefined, rows, observations);

  // Preview note visible with the spec sentence, metrics grid hidden, analyzer button disabled
  assert.match(html, /class="cviewer-preview-note mf-note"/);
  assert.ok(html.includes(T.causticViewerNotObservedNote));
  assert.doesNotMatch(html, /class="cviewer-metrics"/);
  assert.match(html, /data-act="caustic-open-analyzer"[^>]*disabled/);
});

test("Wave 3: observedViewerOrder and viewerStripGroups fall back to included rows before observe", () => {
  const rows = [testRow({ id: "r1", zMm: "10", groupId: "g1" }), testRow({ id: "r2", zMm: "20", groupId: "g2" })];
  const emptyObs: Record<string, CausticFrameObservation> = {};

  // Before observe (empty observations), all included rows must be navigable
  const orderBefore = observedViewerOrder(rows, emptyObs);
  assert.deepEqual(orderBefore, ["r1", "r2"]);

  const stripBefore = viewerStripGroups(rows, emptyObs);
  assert.equal(stripBefore.length, 2);

  // After observe, only rows with observations appear
  const populatedObs: Record<string, CausticFrameObservation> = {
    r1: testObs({ frameId: "r1" }),
  };
  const orderAfter = observedViewerOrder(rows, populatedObs);
  assert.deepEqual(orderAfter, ["r1"]);
});

test("Wave 3: setCausticBackgroundMethod updates method and invalidates frames", () => {
  const initial = initialCausticTabState();
  assert.equal(initial.backgroundMethod, "auto");

  const withObs: typeof initial = {
    ...initial,
    observations: { r1: testObs({ frameId: "r1" }), r2: testObs({ frameId: "r2" }) },
    fit: { fingerprint: "fit-1" } as NonNullable<typeof initial.fit>,
    viewerOpen: true,
    viewerRowId: "r1",
  };

  // Switching to "none" updates backgroundMethod and invalidates at observations level
  const updated = setCausticBackgroundMethod(withObs, "none");
  assert.equal(updated.backgroundMethod, "none");
  assert.deepEqual(updated.observations, {});
  assert.equal(updated.fit, null);
  assert.equal(updated.viewerOpen, false);
  assert.equal(updated.discardedObservationCount, 2);

  // Setting same method is an identity no-op
  const noop = setCausticBackgroundMethod(updated, "none");
  assert.equal(noop, updated);
});

test("Wave 3: causticObserveBackground builds correct ImageBackgroundInput", () => {
  assert.deepEqual(causticObserveBackground("auto"), { method: "auto" });
  assert.deepEqual(causticObserveBackground("none"), { method: "none" });
});

test("Wave 3: validateBundleCampaignContext validates backgroundMethod", () => {
  const validContext = {
    schemaVersion: "1",
    files: [],
    rows: [],
    calibration: { wavelengthUm: "1.064", pitchXum: "3.45", pitchYum: "3.45", zRefMm: "", powerW: "1" },
    mapping: { confirmed: true },
    radiometry: { cameraLutKnown: true, detectorLinearityConfirmed: true, flatFieldStatus: "unknown" },
    backgroundMethod: "none",
  };

  const parsed = validateBundleCampaignContext(validContext, "test");
  assert.equal(parsed.backgroundMethod, "none");
  assert.equal(campaignContextBackgroundMethod(parsed), "none");

  const { backgroundMethod: _omitted, ...withoutField } = validContext;
  const parsedMissing = validateBundleCampaignContext(withoutField, "test");
  assert.equal(parsedMissing.backgroundMethod, undefined);
  assert.equal(campaignContextBackgroundMethod(parsedMissing), "auto");

  const invalidContext = {
    ...validContext,
    backgroundMethod: "invalid-method",
  };
  assert.throws(() => validateBundleCampaignContext(invalidContext, "test"), BundleShapeError);
});

test("Wave 3: localized strings for guide tooltip and JSON buttons", () => {
  const prevTab = S.tab;
  const prevLang = S.lang;
  try {
    S.tab = "caustic";
    const htmlDe = renderHeader(DE);
    assert.match(htmlDe, />JSON-Import</);
    assert.match(htmlDe, />JSON-Export</);
    assert.match(htmlDe, /title="ModeForge-Dokumentation und Anleitung öffnen"/);
    assert.match(htmlDe, />Anleitung</);

    const htmlEn = renderHeader(T);
    assert.match(htmlEn, />Import JSON</);
    assert.match(htmlEn, />Export JSON</);
    assert.match(htmlEn, /title="Open ModeForge documentation and user guide"/);
    assert.match(htmlEn, />Guide</);
  } finally {
    S.tab = prevTab;
    S.lang = prevLang;
  }
});

test("Wave 3: causticFitLegend explains physical Rayleigh length z_R", () => {
  assert.match(DE.causticFitLegend, /Rayleigh-Länge z_R/);
  assert.match(DE.causticFitLegend, /Strahldurchmesser um den Faktor √2/);
  assert.match(T.causticFitLegend, /Rayleigh length z_R/);
  assert.match(T.causticFitLegend, /beam diameter increases by √2/);
});

test("Wave 3: Header badges use correct locale strings", () => {
  const prevTab = S.tab;
  try {
    S.tab = "caustic";
    const htmlDe = renderHeader(DE);
    assert.match(htmlDe, /KAUSTIK · GEMESSEN/);
    const htmlEn = renderHeader(T);
    assert.match(htmlEn, /CAUSTIC · MEASURED/);
  } finally {
    S.tab = prevTab;
  }
});

test("Wave 3: background method labels and preview note follow the spec", () => {
  assert.equal(DE.causticBackgroundMethod, "Hintergrund");
  assert.match(DE.causticBgAuto, /automatisch \(robuste Ebene aus den Bildecken\)/);
  assert.match(DE.causticBgNone, /kein Abzug \(Bilder sind bereits korrigiert\)/);
  assert.match(DE.causticViewerNotObservedNote, /Noch nicht beobachtet/);
  assert.match(DE.causticViewerNotObservedNote, /Frames beobachten/);
  assert.match(T.causticViewerNotObservedNote, /Not yet observed/);
  assert.match(T.causticViewerNotObservedNote, /Observe frames/);
  assert.match(DE.causticInfo.backgroundMethod, /[äöüÄÖÜß]/);
});

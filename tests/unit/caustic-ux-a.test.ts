// Builder A (UX-A): guided-flow chrome — stepper, next click, aggregated
// review reasons, first-load hint, status-pill tooltips. Behaviour tests,
// not presence checks. Does not touch the observe/fit compute path.
import assert from "node:assert/strict";
import test from "node:test";
import type {
  CausticCampaignFit,
  CausticFrameObservation,
  MeasuredSourceEnsemble,
} from "../../packages/api/src/index.ts";
import { CAUSTIC_INFO_KEYS, resolveLang, strings } from "../../apps/web/src/i18n.ts";
import {
  aggregateCausticPlaneReasons,
  applyCausticCameraPreset,
  causticFlowCurrentId,
  causticFlowNextClick,
  causticFlowSteps,
  causticIncludedObservationCount,
  causticIncludedRowStats,
  causticMissingStatements,
  causticReasonAction,
  initialCausticTabState,
  invalidateCaustic,
  type CausticCampaignRow,
  type CausticFileEntry,
  type CausticTabState,
} from "../../apps/web/src/state.ts";
import { S } from "../../apps/web/src/store.ts";
import {
  aggregatedCodeCount,
  renderCausticFlowStepper,
  renderCausticMissingStatements,
  renderCausticReviewSummary,
  renderCausticTab,
  statusLabel,
  statusPillWithReasons,
} from "../../apps/web/src/views/caustic.ts";

const T = strings("en");
const DE = strings("de");

function row(id: string, overrides: Partial<CausticCampaignRow> = {}): CausticCampaignRow {
  return {
    id,
    sourceFileId: "src",
    fileName: "stack.tif",
    pageIndex: 0,
    zMm: "10",
    groupId: "z:10",
    included: true,
    ...overrides,
  };
}

function loadedFile(overrides: Partial<CausticFileEntry> = {}): CausticFileEntry {
  return {
    sourceFileId: "src",
    fileName: "stack.tif",
    pageCount: 1,
    omeKind: "unique",
    warnings: [],
    loaded: true,
    ...overrides,
  };
}

function withRows(overrides: Partial<CausticTabState> = {}): CausticTabState {
  return {
    ...initialCausticTabState(),
    files: [loadedFile()],
    rows: [row("src:0")],
    ...overrides,
  };
}

function obs(
  id: string,
  status: "usable" | "review" | "blocked",
  reasons: string[],
  extra: Partial<CausticFrameObservation> = {},
): CausticFrameObservation {
  return {
    frameId: id,
    planeStatus: status,
    planeReasons: reasons,
    fingerprint: "fp",
    warnings: [],
    widths: { d4SigmaXmm: 0.2, d4SigmaYmm: 0.2, wxMm: 0.1 },
    ...extra,
  } as unknown as CausticFrameObservation;
}

function fitOf(x: "ready" | "review" | "blocked", y: "ready" | "review" | "blocked"): CausticCampaignFit {
  return {
    x: { fitStatus: x, reasons: [] },
    y: { fitStatus: y, reasons: [] },
  } as unknown as CausticCampaignFit;
}

function ensembleOf(status: "complete" | "review" | "blocked"): MeasuredSourceEnsemble {
  return { uncertaintyStatus: status, reasons: [] } as unknown as MeasuredSourceEnsemble;
}

function renderWith(state: CausticTabState, lang: "en" | "de" = "en"): string {
  const saved = S.caustic;
  S.caustic = state;
  try {
    return renderCausticTab(strings(lang));
  } finally {
    S.caustic = saved;
  }
}

function count(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1;
}

test("causticIncludedRowStats counts detached, missing z and derived pending", () => {
  const state: CausticTabState = {
    ...initialCausticTabState(),
    files: [loadedFile({ loaded: false }), loadedFile({ sourceFileId: "other", loaded: true })],
    rows: [
      row("src:0", { zMm: "10" }),
      row("src:1", { id: "src:1", pageIndex: 1, zMm: "", derivedZMm: "12" }),
      row("src:2", { id: "src:2", pageIndex: 2, zMm: "abc" }),
      row("other:0", { id: "other:0", sourceFileId: "other", zMm: "4", included: false }),
      row("gone:0", { id: "gone:0", sourceFileId: "missing", zMm: "1" }),
    ],
  };
  const stats = causticIncludedRowStats(state);
  assert.equal(stats.included, 4);
  assert.equal(stats.detached, 4);
  assert.equal(stats.missingZ, 2);
  assert.equal(stats.derivedPending, 1);
});

test("empty tab: files open with no-files, observe blocked", () => {
  const steps = causticFlowSteps(initialCausticTabState(), false);
  const files = steps.find((step) => step.id === "files");
  const observe = steps.find((step) => step.id === "observe");
  assert.equal(files?.status, "open");
  assert.deepEqual(files?.reasons, ["no-files"]);
  assert.equal(observe?.status, "blocked");
  assert.ok(observe?.reasons.includes("no-included-rows"));
  assert.equal(causticFlowCurrentId(steps), "files");
});

test("loaded unique rows, nothing confirmed: files done, calibration open", () => {
  const steps = causticFlowSteps(withRows(), false);
  assert.equal(steps.find((step) => step.id === "files")?.status, "done");
  const calibration = steps.find((step) => step.id === "calibration");
  assert.equal(calibration?.status, "open");
  assert.deepEqual(calibration?.reasons, [
    "mapping-unconfirmed",
    "lut-unconfirmed",
    "linearity-unconfirmed",
    "flat-field-unknown",
  ]);
});

test("detached rows block the files step", () => {
  const steps = causticFlowSteps(
    withRows({ files: [loadedFile({ loaded: false })] }),
    false,
  );
  const files = steps.find((step) => step.id === "files");
  assert.equal(files?.status, "blocked");
  assert.deepEqual(files?.reasons, ["files-detached"]);
});

test("all confirmations plus finite z mark calibration done", () => {
  const steps = causticFlowSteps(
    withRows({
      mappingConfirmed: true,
      cameraLutKnown: true,
      detectorLinearityConfirmed: true,
      flatFieldStatus: "verified-negligible",
    }),
    false,
  );
  assert.equal(steps.find((step) => step.id === "calibration")?.status, "done");
});

test("observe is not done while camera statements are missing even if frames are observed", () => {
  const state = withRows({
    observations: { "src:0": obs("src:0", "review", ["flat-field-unknown"]) },
  });
  const steps = causticFlowSteps(state, false);
  assert.equal(steps.find((step) => step.id === "observe")?.status, "open");
  assert.deepEqual(steps.find((step) => step.id === "observe")?.reasons, ["statements-unconfirmed"]);
  assert.equal(steps.find((step) => step.id === "calibration")?.status, "open");
});

test("observe done when every included id is observed; fit and handoff follow results", () => {
  const state = withRows({
    mappingConfirmed: true,
    cameraLutKnown: true,
    detectorLinearityConfirmed: true,
    flatFieldStatus: "applied",
    rows: [row("src:0"), row("src:1", { id: "src:1", pageIndex: 1 })],
    observations: {
      "src:0": obs("src:0", "review", ["flat-field-unknown"]),
      "src:1": obs("src:1", "review", ["flat-field-unknown"]),
    },
    fit: fitOf("ready", "ready"),
    ensemble: ensembleOf("complete"),
  });
  const open = causticFlowSteps(state, false);
  assert.equal(open.find((step) => step.id === "observe")?.status, "done");
  assert.equal(open.find((step) => step.id === "fit")?.status, "done");
  assert.equal(open.find((step) => step.id === "handoff")?.status, "open");

  const adopted = causticFlowSteps(state, true);
  assert.equal(adopted.find((step) => step.id === "handoff")?.status, "done");

  const blocked = causticFlowSteps({ ...state, fit: fitOf("blocked", "ready") }, false);
  assert.equal(blocked.find((step) => step.id === "handoff")?.status, "blocked");
  assert.deepEqual(blocked.find((step) => step.id === "handoff")?.reasons, ["handoff-blocked"]);
});

test("next click follows pick → mapping (not observe) → lut → linearity → flat-field → observe → fit → review → handoff, busy aborts", () => {
  assert.deepEqual(causticFlowNextClick(initialCausticTabState(), false), { kind: "act", act: "caustic-pick-files" });

  const loaded = withRows();
  assert.deepEqual(causticFlowNextClick(loaded, false), { kind: "act", act: "caustic-mapping-confirm" });

  const mapped = withRows({ mappingConfirmed: true });
  assert.deepEqual(causticFlowNextClick(mapped, false), { kind: "act", act: "caustic-lut-confirm" });

  const lut = withRows({ mappingConfirmed: true, cameraLutKnown: true });
  assert.deepEqual(causticFlowNextClick(lut, false), { kind: "act", act: "caustic-linearity-confirm" });

  const linear = withRows({ mappingConfirmed: true, cameraLutKnown: true, detectorLinearityConfirmed: true });
  assert.deepEqual(causticFlowNextClick(linear, false), { kind: "field", key: "causticFlatField" });

  const confirmed = withRows({
    mappingConfirmed: true,
    cameraLutKnown: true,
    detectorLinearityConfirmed: true,
    flatFieldStatus: "applied",
  });
  assert.deepEqual(causticFlowNextClick(confirmed, false), { kind: "act", act: "caustic-observe" });

  const observed = {
    ...confirmed,
    observations: { "src:0": obs("src:0", "usable", []) },
  };
  assert.deepEqual(causticFlowNextClick(observed, false), { kind: "act", act: "caustic-fit" });

  const reviewFit = {
    ...observed,
    fit: fitOf("review", "ready"),
    ensemble: ensembleOf("complete"),
  };
  assert.deepEqual(causticFlowNextClick(reviewFit, false), { kind: "act", act: "caustic-review-confirm" });

  const autoReady = {
    ...observed,
    fit: fitOf("ready", "ready"),
    ensemble: ensembleOf("complete"),
  };
  assert.deepEqual(causticFlowNextClick(autoReady, false), { kind: "act", act: "caustic-handoff" });
  assert.deepEqual(causticFlowNextClick(autoReady, true), { kind: "none" });

  // U-04: a running job is its own kind. It used to answer
  // { kind: "act", act: "caustic-abort" }, which the flow bar renders as the
  // primary green "Continue: ..." button — the interface asked the operator to
  // throw the running job away.
  assert.deepEqual(causticFlowNextClick({ ...initialCausticTabState(), busy: true }, false), { kind: "running" });
});

test("causticMissingStatements is mapping then LUT then linearity then flat-field, empty when all set", () => {
  const fresh = causticMissingStatements(initialCausticTabState());
  assert.equal(fresh.length, 4);
  assert.deepEqual(
    fresh.map((item) => item.id),
    ["mapping", "lut", "linearity", "flat-field"],
  );
  assert.deepEqual(
    fresh.map((item) => item.target),
    ["act:caustic-mapping-confirm", "act:caustic-lut-confirm", "act:caustic-linearity-confirm", "k:causticFlatField"],
  );
  const done = causticMissingStatements(
    withRows({
      mappingConfirmed: true,
      cameraLutKnown: true,
      detectorLinearityConfirmed: true,
      flatFieldStatus: "applied",
    }),
  );
  assert.deepEqual(done, []);
});

test("aggregateCausticPlaneReasons collapses 42 identical codes and ranks operator codes first", () => {
  const observations: Record<string, CausticFrameObservation> = {};
  for (let i = 0; i < 42; i += 1) {
    observations[`r${i}`] = obs(`r${i}`, "review", ["flat-field-unknown", "radiometry-unknown", "noise-model-unavailable"]);
  }
  const same = aggregateCausticPlaneReasons(observations);
  assert.equal(same.total, 42);
  assert.equal(same.review, 42);
  assert.equal(same.usable, 0);
  const flat = same.rows.find((row) => row.code === "flat-field-unknown");
  assert.equal(flat?.count, 42);
  assert.equal(flat?.reviewCount, 42);
  const codes = same.rows.map((row) => row.code);
  assert.ok(codes.indexOf("flat-field-unknown") < codes.indexOf("noise-model-unavailable"));
  assert.ok(codes.indexOf("radiometry-unknown") < codes.indexOf("noise-model-unavailable"));

  const mixed = aggregateCausticPlaneReasons({
    a: obs("a", "review", ["noise-model-unavailable"]),
    b: obs("b", "blocked", ["width-scatter-excessive"], {
      fingerprint: "fp",
      override: { from: "blocked", to: "review", reason: "checked", at: "t", fingerprint: "fp" },
    }),
    c: obs("c", "usable", ["coverage-3sigma"]),
  });
  assert.equal(mixed.review, 2);
  assert.equal(mixed.blocked, 0);
  assert.equal(mixed.usable, 1);
  const lifted = mixed.rows.find((row) => row.code === "width-scatter-excessive");
  assert.equal(lifted?.count, 1);
  assert.equal(lifted?.reviewCount, 1);
  assert.equal(lifted?.blockedCount, 0);
  const leftover = mixed.rows.find((row) => row.code === "coverage-3sigma");
  assert.equal(leftover?.count, 1);
  assert.equal(leftover?.reviewCount, 0);
});

test("causticReasonAction maps operator codes and ignores the rest", () => {
  assert.equal(causticReasonAction("flat-field-unknown"), "k:causticFlatField");
  assert.equal(causticReasonAction("radiometry-unknown"), "act:caustic-linearity-confirm");
  assert.equal(causticReasonAction("mapping-unconfirmed"), "act:caustic-mapping-confirm");
  assert.equal(causticReasonAction("noise-model-unavailable"), null);
});

test("stepper renders five data-flow-step markers and aria-current exactly once", () => {
  const state = initialCausticTabState();
  const steps = causticFlowSteps(state, false);
  const en = renderCausticFlowStepper(T, steps, causticFlowCurrentId(steps), causticFlowNextClick(state, false), state);
  assert.equal(count(en, "data-flow-step="), 5);
  assert.match(en, /data-flow-step="files"/);
  assert.match(en, /data-flow-step="calibration"/);
  assert.match(en, /data-flow-step="observe"/);
  assert.match(en, /data-flow-step="fit"/);
  assert.match(en, /data-flow-step="handoff"/);
  assert.equal(count(en, 'aria-current="step"'), 1);
  assert.match(en, /data-flow-step="files"[^>]*aria-current="step"/);
  assert.match(en, />Files</);
  assert.match(en, />Camera</);
  assert.match(en, /data-act="caustic-flow-next"/);
  assert.match(en, /Next: Pick campaign files/);
  const de = renderCausticFlowStepper(DE, steps, causticFlowCurrentId(steps), causticFlowNextClick(state, false), state);
  assert.match(de, />Dateien</);
  assert.match(de, />Kamera</);
  assert.match(de, />Übernahme</);
  assert.doesNotMatch(de, />Files</);
  assert.match(de, /<span class="cflow-label">Kamera<\/span>/);
  assert.doesNotMatch(de, /<span class="cflow-label">Kalibrierung/);
});

test("missing-statement banner is empty when dismissed or complete, otherwise carries jump acts", () => {
  assert.equal(renderCausticMissingStatements(T, { ...initialCausticTabState(), flowHintDismissed: true }), "");
  assert.equal(
    renderCausticMissingStatements(
      T,
      withRows({
        mappingConfirmed: true,
        cameraLutKnown: true,
        detectorLinearityConfirmed: true,
        flatFieldStatus: "applied",
      }),
    ),
    "",
  );
  const html = renderCausticMissingStatements(T, initialCausticTabState());
  assert.match(html, /class="cflow-hint"/);
  assert.match(html, /Statements still unconfirmed/);
  assert.match(html, /data-act="caustic-flow-focus" data-arg="act:caustic-mapping-confirm"/);
  assert.match(html, /data-act="caustic-flow-focus" data-arg="act:caustic-lut-confirm"/);
  assert.match(html, /data-act="caustic-flow-focus" data-arg="act:caustic-linearity-confirm"/);
  assert.match(html, /data-act="caustic-flow-focus" data-arg="k:causticFlatField"/);
  assert.match(html, /Go to ‘raw data without a display curve’/);
  assert.match(html, /Go to ‘sensor is linear and nowhere saturated’/);
  assert.match(html, /Go to ‘pixel sensitivity across the sensor’/);
  assert.match(html, /data-act="caustic-flow-dismiss-hint"/);
});

test("review card jumps to the flat-field select and shows the discard note only with observations", () => {
  const empty = renderCausticReviewSummary(T, initialCausticTabState());
  assert.equal(empty, "");
  const withObs = renderCausticReviewSummary(
    T,
    withRows({
      observations: { "src:0": obs("src:0", "review", ["flat-field-unknown"]) },
    }),
  );
  assert.match(withObs, /class="mf-card cflow-review"/);
  assert.match(withObs, /Camera details missing/);
  assert.match(withObs, /data-arg="k:causticFlatField"/);
  assert.match(withObs, /Go to ‘pixel sensitivity across the sensor’/);
  assert.match(withObs, /Changing this discards the observed frames — observe again afterwards\./);
  assert.doesNotMatch(withObs, /flat-field-unknown \(1\)/);
  assert.match(withObs, /Pixel sensitivity across the sensor is not checked \(1\)/);
  assert.doesNotMatch(withObs, /set the statement in ‘Camera &amp; capture’\. \(1\)/);
  const rows = [{ code: "flat-field-unknown", count: 42 }];
  assert.equal(aggregatedCodeCount(rows, "flat-field-unknown"), " (42)");
  assert.equal(aggregatedCodeCount(rows, "radiometry-unknown"), "");
  const confirmed = renderCausticReviewSummary(
    T,
    withRows({
      mappingConfirmed: true,
      cameraLutKnown: true,
      detectorLinearityConfirmed: true,
      flatFieldStatus: "applied",
      observations: { "src:0": obs("src:0", "usable", []) },
    }),
  );
  assert.match(confirmed, /All planes usable/);
  assert.doesNotMatch(confirmed, /Changing this discards the observed frames/);
  assert.match(confirmed, /1 planes · 1 usable · 0 review · 0 blocked/);
  const deObs = renderCausticReviewSummary(
    DE,
    withRows({
      observations: { "src:0": obs("src:0", "review", ["flat-field-unknown"]) },
    }),
  );
  assert.match(deObs, /Kameraangaben fehlen/);
  assert.match(deObs, /1 Ebenen · 0 nutzbar · 1 prüfen · 0 gesperrt/);
  assert.match(deObs, /Zu „Pixel-Empfindlichkeit über den Sensor“ springen/);
});

test("empty caustic tab: stepper, pick-files is next, observe is not primary, three missing statements, no warn-box-line", () => {
  const html = renderWith(initialCausticTabState());
  assert.match(html, /class="cflow-bar"/);
  assert.match(html, /data-act="caustic-pick-files" class="btn-primary cflow-next"/);
  assert.doesNotMatch(html, /data-act="caustic-observe"[^>]*btn-primary/);
  assert.match(html, /data-act="caustic-observe" class="btn-dashed"/);
  assert.match(html, /Raw data without a display curve is not confirmed/);
  assert.match(html, /Sensor linearity is not confirmed/);
  assert.match(html, /Pixel sensitivity across the sensor is not checked/);
  assert.match(html, /class="cflow-hint"/);
  assert.doesNotMatch(html, /class="mf-card cflow-review"/);
  assert.doesNotMatch(html, /class="warn-box-line"/);
  assert.equal(count(html, "cflow-next"), 1);
});

test("observe stays enabled without confirmations when rows are loaded", () => {
  const html = renderWith(withRows());
  assert.doesNotMatch(html, /data-act="caustic-observe"[^>]*disabled/);
  assert.match(html, /data-act="caustic-mapping-confirm"/);
  assert.match(html, /class="caustic-check cflow-next/);
  assert.doesNotMatch(html, /data-act="caustic-observe"[^>]*cflow-next/);
  assert.match(html, /data-act="caustic-fit"[^>]*btn-dashed/);
});

test("observe is disabled when no included rows; fit is disabled without included observations", () => {
  const noneIncluded = renderWith(withRows({ rows: [row("src:0", { included: false })] }));
  assert.match(noneIncluded, /data-act="caustic-observe"[^>]*disabled/);
  const noObs = renderWith(withRows());
  assert.match(noObs, /data-act="caustic-fit"[^>]*disabled/);
  const observedExcluded = withRows({
    rows: [row("src:0", { included: false })],
    observations: { "src:0": obs("src:0", "usable", []) },
  });
  assert.equal(causticIncludedObservationCount(observedExcluded), 0);
  const html = renderWith(observedExcluded);
  assert.match(html, /data-act="caustic-fit"[^>]*disabled/);
});

test("fit step without included observations is blocked with no-observations", () => {
  const empty = causticFlowSteps(initialCausticTabState(), false).find((step) => step.id === "fit");
  assert.equal(empty?.status, "blocked");
  assert.deepEqual(empty?.reasons, ["no-observations"]);
  assert.equal(T.causticFlowReason("no-observations"), "Observe the frames first.");
  assert.equal(DE.causticFlowReason("no-observations"), "Zuerst die Frames beobachten.");
});

test("a review-card jump pin becomes the next click until that target is done", () => {
  const loaded = withRows({ flowFocusPin: "act:caustic-lut-confirm" });
  assert.deepEqual(causticFlowNextClick(loaded, false), { kind: "act", act: "caustic-lut-confirm" });
  const lutDone = withRows({ flowFocusPin: "act:caustic-lut-confirm", cameraLutKnown: true });
  assert.deepEqual(causticFlowNextClick(lutDone, false), { kind: "act", act: "caustic-mapping-confirm" });
  const missingZ = withRows({
    rows: [row("src:0", { zMm: "" })],
  });
  assert.deepEqual(causticFlowNextClick(missingZ, false), { kind: "field", key: "causticZ-src:0" });
  const html = renderWith(missingZ);
  assert.match(html, /data-cflow-next-field="causticZ-src:0"/);
});

test("hint and review card are mutually exclusive around the first observation", () => {
  const before = renderWith(withRows());
  assert.match(before, /class="cflow-hint"/);
  assert.doesNotMatch(before, /class="mf-card cflow-review"/);
  const after = renderWith(
    withRows({
      observations: { "src:0": obs("src:0", "review", ["flat-field-unknown"]) },
    }),
  );
  assert.doesNotMatch(after, /class="cflow-hint"/);
  assert.match(after, /class="mf-card cflow-review"/);
  const afterDe = renderWith(
    withRows({
      observations: { "src:0": obs("src:0", "review", ["flat-field-unknown"]) },
    }),
    "de",
  );
  assert.match(afterDe, /data-status="review"/);
  assert.match(afterDe, />prüfen<span class="cflow-status-tip">/);
  assert.doesNotMatch(afterDe, />review<span class="cflow-status-tip">/);
});

test("resolveLang reads stored language, else navigator.language de → DE", () => {
  assert.equal(resolveLang("de", "en-US"), "de");
  assert.equal(resolveLang("en", "de-DE"), "en");
  assert.equal(resolveLang(null, "de-DE"), "de");
  assert.equal(resolveLang(null, "de"), "de");
  assert.equal(resolveLang(null, "en-US"), "en");
  assert.equal(resolveLang(null, undefined), "en");
  assert.equal(resolveLang("fr", "de-CH"), "de");
});

test("bundle and handoff strings exist in EN and DE", () => {
  assert.equal(T.causticBundleSaved(true), "Bundle saved (stream).");
  assert.equal(T.causticBundleImported, "Bundle imported.");
  assert.equal(DE.causticBundleSaved(true), "Bundle gespeichert (Stream).");
  assert.equal(DE.causticBundleImported, "Bundle importiert.");
  assert.equal(DE.causticAdoptSource, "Als Messquelle übernehmen");
  assert.equal(DE.causticAdopted, "Übernommen");
  assert.match(DE.causticHandoffDone, /Messquelle übernommen/);
  assert.equal(T.causticViewerOpenAnalyzer, "Open in image analysis");
  assert.equal(DE.causticViewerOpenAnalyzer, "In der Bildanalyse öffnen");
  assert.equal(T.causticViewerMetricD4x, "D4σ x");
  assert.equal(T.guideLink, "Guide");
  assert.equal(DE.guideLink, "Anleitung");
  assert.match(DE.causticViewerLoading, /Dieser Frame/);
});

test("later blocked stepper steps stay neutral; idle handoff is one sentence", () => {
  const html = renderWith(initialCausticTabState());
  assert.match(html, /After the fit you can adopt the result as a measured source in the beamline/);
  assert.doesNotMatch(html, /data-act="caustic-review-confirm"/);
  assert.doesNotMatch(html, /Auto-handoff/);
  assert.match(html, /class="cflow-step is-open"[^>]*data-flow-step="handoff"/);
  assert.doesNotMatch(html, /class="cflow-step is-blocked"[^>]*data-flow-step="handoff"/);
  assert.match(html, /class="cflow-step is-open"[^>]*data-flow-step="observe"/);
  const discarded = renderWith(withRows({ discardedObservationCount: 42 }));
  assert.match(discarded, /Camera statements changed — 42 evaluations discarded/);
  const afterInvalidate = invalidateCaustic(
    withRows({ observations: { "src:0": obs("src:0", "review", ["flat-field-unknown"]) } }),
    "observations",
  );
  assert.equal(afterInvalidate.discardedObservationCount, 1);
});

test("flowHintDismissed defaults to false and survives observation invalidation", () => {
  const fresh = initialCausticTabState();
  assert.equal(fresh.flowHintDismissed, false);
  const dismissed: CausticTabState = {
    ...withRows({
      flowHintDismissed: true,
      observations: { "src:0": obs("src:0", "review", ["flat-field-unknown"]) },
    }),
  };
  const next = invalidateCaustic(dismissed, "observations");
  assert.equal(next.flowHintDismissed, true);
  assert.deepEqual(next.observations, {});
});

test("German flow info keys use real umlauts, no transliteration", () => {
  const transliterations = /(Bestaetigung|bestaetig\w*|fuer|koenn\w*|muess\w*|waehl\w*|pruef\w*|Aenderung|Groesse|gemaess|ueber\w*|Ueber\w*)/;
  for (const key of ["flowStepper", "reviewSummary", "missingStatements"] as const) {
    assert.ok(CAUSTIC_INFO_KEYS.includes(key), key);
    const line = DE.causticInfo[key];
    assert.ok(line.trim().length > 20, key);
    assert.notEqual(line, T.causticInfo[key], key);
    assert.doesNotMatch(line, transliterations, key);
    assert.match(line, /[äöüÄÖÜß]/, key);
  }
  assert.match(DE.causticFlowStepHandoff, /Übernehmen/);
  assert.match(DE.causticFlowRadiometryWhyReview, /Linearität/);
  assert.doesNotMatch(DE.causticInfo.cameraLut, transliterations);
  assert.doesNotMatch(DE.causticInfo.statusPill, transliterations);
});

test("statusLabel translates DE words; pills keep data-status tokens", () => {
  assert.equal(statusLabel(T, "usable"), "usable");
  assert.equal(statusLabel(T, "review"), "review");
  assert.equal(statusLabel(T, "blocked"), "blocked");
  assert.equal(statusLabel(T, "ready"), "ready");
  assert.equal(statusLabel(T, "complete"), "complete");
  assert.equal(statusLabel(T, "unknown"), "unknown");
  assert.equal(statusLabel(DE, "usable"), "nutzbar");
  assert.equal(statusLabel(DE, "review"), "prüfen");
  assert.equal(statusLabel(DE, "blocked"), "gesperrt");
  assert.equal(statusLabel(DE, "ready"), "bereit");
  assert.equal(statusLabel(DE, "complete"), "vollständig");
  assert.equal(statusLabel(DE, "unknown"), "unklar");
  const en = statusPillWithReasons(T, "review", ["flat-field-unknown"]);
  const de = statusPillWithReasons(DE, "review", ["flat-field-unknown"]);
  assert.match(en, /class="caustic-status-pill cflow-status"/);
  assert.match(en, /data-status="review"/);
  assert.match(de, /data-status="review"/);
  assert.match(en, />review<span class="cflow-status-tip">/);
  assert.match(de, />prüfen<span class="cflow-status-tip">/);
  assert.doesNotMatch(de, />review<span/);
  assert.match(en, /data-reasons="flat-field-unknown"/);
  assert.match(en, /class="cflow-status-tip">Pixel sensitivity across the sensor is not checked — set the statement in ‘Camera &amp; capture’\.</);
  assert.match(en, /aria-label="review: Pixel sensitivity across the sensor is not checked — set the statement in ‘Camera &amp; capture’\."/);
  assert.match(de, /aria-label="prüfen: Pixel-Empfindlichkeit über den Sensor nicht geprüft — Aussage in „Kamera &amp; Aufnahme“ setzen\."/);
  assert.doesNotMatch(en, /\btitle=/);
});

test("applyCausticCameraPreset sets typical camera and reset, and discards observations", () => {
  const observed = withRows({
    observations: { "src:0": obs("src:0", "review", ["flat-field-unknown"]) },
  });
  const typical = applyCausticCameraPreset(observed, "typical");
  assert.equal(typical.cameraLutKnown, true);
  assert.equal(typical.detectorLinearityConfirmed, true);
  assert.equal(typical.flatFieldStatus, "verified-negligible");
  assert.deepEqual(typical.observations, {});
  assert.equal(applyCausticCameraPreset(typical, "typical"), typical);
  const reset = applyCausticCameraPreset(
    { ...typical, observations: { "src:0": obs("src:0", "usable", []) } },
    "reset",
  );
  assert.equal(reset.cameraLutKnown, false);
  assert.equal(reset.detectorLinearityConfirmed, false);
  assert.equal(reset.flatFieldStatus, "unknown");
  assert.deepEqual(reset.observations, {});
});

test("sidebar is one sentence, camera card in plain language, advanced collapsed", () => {
  const html = renderWith(initialCausticTabState());
  assert.match(html, /Load camera frames of a z-series, observe, fit/);
  assert.doesNotMatch(html, /<div class="mf-note">This tab labels widths/);
  assert.match(html, /data-info="displayBasis"/);
  assert.match(html, /Camera &amp; capture/);
  assert.doesNotMatch(html, /RADIOMETRY CONFIRMATIONS/);
  assert.match(html, /The images are raw data without a display curve/);
  assert.match(html, /The sensor is linear and nowhere saturated/);
  assert.match(html, /Pixel sensitivity across the sensor/);
  assert.match(html, /Pixel values must be proportional to the amount of light/);
  assert.match(html, /data-act="caustic-camera-preset"/);
  assert.match(html, /data-act="caustic-camera-reset"/);
  assert.match(html, /data-info="cameraPreset"/);
  assert.match(html, /4 missing — planes stay on ‘review’/);
  assert.match(html, /<details class="caustic-advanced">/);
  assert.doesNotMatch(html, /<details class="caustic-advanced" open/);
  assert.match(html, /data-k="causticZRef"/);
  assert.match(html, /data-k="causticPower"/);
  const typical = renderWith(
    withRows({
      cameraLutKnown: true,
      detectorLinearityConfirmed: true,
      flatFieldStatus: "verified-negligible",
    }),
  );
  assert.match(typical, /1 missing — planes stay on ‘review’/);
  const allFour = renderWith(
    withRows({
      mappingConfirmed: true,
      cameraLutKnown: true,
      detectorLinearityConfirmed: true,
      flatFieldStatus: "verified-negligible",
    }),
  );
  assert.match(allFour, /4 of 4 statements set/);
  const de = renderWith(initialCausticTabState(), "de");
  assert.match(de, /Kamerabilder einer z-Serie laden, beobachten, fitten/);
  assert.match(de, /Kamera &amp; Aufnahme/);
  assert.match(de, /Die Bilder sind Rohdaten ohne Anzeigekurve/);
  assert.match(de, /Typische Messkamera übernehmen/);
  assert.match(de, /Erweitert/);
  assert.match(de, /4 fehlen — Ebenen bleiben auf „prüfen“/);
});

test("DE plane reasons point at Camera & capture statements", () => {
  assert.match(DE.causticReason("radiometry-unknown"), /Sensor-Linearität nicht bestätigt/);
  assert.match(DE.causticReason("radiometry-unknown"), /Kamera & Aufnahme/);
  assert.match(DE.causticReason("flat-field-unknown"), /Pixel-Empfindlichkeit über den Sensor nicht geprüft/);
  assert.match(DE.causticReason("mapping-unconfirmed"), /Übereinstimmung der Bildachsen mit den Laborachsen/);
  assert.match(DE.causticReason("radiometry-nonlinear-display"), /Anzeigekurve/);
  assert.match(DE.causticFlowJumpLut, /Zu „Rohdaten ohne Anzeigekurve“ springen/);
});

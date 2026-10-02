// The four worst places of the usability survey, pinned.
//
//   * a running job is a state, not an offer (the flow bar used to label its
//     big green primary button "Continue: Abort" for the whole run);
//   * a commit that would throw measured frames away is announced BEFORE it
//     happens, and the notice afterwards is coloured by its meaning;
//   * the campaign table has one header row, right-anchored group buttons and
//     a group field that no longer contradicts its own label;
//   * the campaign actions sit above the table they act on, not at the bottom
//     of a separately scrolling side column.

import test from "node:test";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import type { CausticFrameObservation } from "../../packages/api/src/index.ts";
import { strings } from "../../apps/web/src/i18n.ts";
import {
  causticDiscardImpact,
  causticDiscardNeedsConfirm,
  causticFlowNextClick,
  commitCausticParam,
  initialCausticTabState,
  type CausticCampaignRow,
  type CausticTabState,
} from "../../apps/web/src/state.ts";
import {
  flowContinueLabel,
  renderCampaignTable,
  renderCausticFlowStepper,
  renderCausticTab,
} from "../../apps/web/src/views/caustic.ts";
import { renderHeader } from "../../apps/web/src/views/chrome.ts";
import { S } from "../../apps/web/src/store.ts";
import { causticFlowSteps, causticFlowCurrentId } from "../../apps/web/src/state.ts";

const T = strings("en");

function row(partial: Partial<CausticCampaignRow> & Pick<CausticCampaignRow, "id" | "zMm">): CausticCampaignRow {
  return {
    sourceFileId: "src-1",
    fileName: "campaign.tif",
    pageIndex: 0,
    groupId: "z0",
    included: true,
    ...partial,
  };
}

function observation(frameId: string): CausticFrameObservation {
  return {
    zMm: 0,
    planeStatus: "usable",
    planeReasons: [],
    frameId,
    lab: { d4SigmaXmm: 0.1, d4SigmaYmm: 0.1, centroidXmm: 0, centroidYmm: 0 },
    noise: { sigmaBCounts: 1, scaleSource: "corner" },
    roi: { coverageSigmaX: 3, coverageSigmaY: 3, clipped: false },
    sweep: { status: "stable", convergenceX: [], convergenceY: [] },
    calibration: { pixelPitchUmX: 3.45, pixelPitchUmY: 3.45 },
  } as unknown as CausticFrameObservation;
}

function observedState(): CausticTabState {
  const rows = [row({ id: "src:0", zMm: "-19.2" }), row({ id: "src:1", zMm: "-2.8", pageIndex: 1 })];
  return {
    ...initialCausticTabState(),
    rows,
    files: [{ sourceFileId: "src-1", fileName: "campaign.tif", pageCount: 2, omeKind: "unique", warnings: [], loaded: true }],
    observations: { "src:0": observation("src:0"), "src:1": observation("src:1") },
    pitchX: "3.45",
    pitchY: "3.45",
  };
}

// ── a running job is its own state ────────────────────────────────────

test("a running job is a state of its own and never a next click", () => {
  const busy = { ...initialCausticTabState(), busy: true };
  const next = causticFlowNextClick(busy, false);
  assert.deepEqual(next, { kind: "running" });
  // Nothing in the flow bar may carry a label for it — the label machinery is
  // what produced "Continue: Abort".
  assert.equal(flowContinueLabel(T, next), "");
});

test("the flow bar shows what is running, with the abort as a secondary control", () => {
  const busy: CausticTabState = {
    ...observedState(),
    busy: true,
    phase: "observe",
    progress: { phase: "observe", done: 17, total: 42, startedAt: 1000, label: "" },
  };
  const next = causticFlowNextClick(busy, false);
  const steps = causticFlowSteps(busy, false);
  const bar = renderCausticFlowStepper(T, steps, causticFlowCurrentId(steps), next, busy, 20_000);

  assert.match(bar, /class="cflow-running"/);
  assert.match(bar, /17\/42/);
  // No primary "Continue: ..." button while a job runs.
  assert.doesNotMatch(bar, /cflow-continue/);
  assert.doesNotMatch(bar, /btn-primary/);
  // The abort is present, but as a ghost button inside the running block.
  assert.match(bar, /class="btn-ghost cflow-running-abort" data-act="caustic-abort"/);

  // Idle again: the primary continue button is back and is not an abort.
  const idle = { ...observedState() };
  const idleNext = causticFlowNextClick(idle, false);
  const idleBar = renderCausticFlowStepper(T, causticFlowSteps(idle, false), "observe", idleNext, idle, 20_000);
  assert.doesNotMatch(idleBar, /cflow-running/);
  assert.notEqual(idleNext.kind, "running");
  if (idleNext.kind === "act") assert.notEqual(idleNext.act, "caustic-abort");
});

// ── the discard is announced before it happens ────────────────────────

test("a pixel-size change reports what it would destroy before anything is written", () => {
  const state = observedState();
  const impact = causticDiscardImpact(state, "causticPitchX", "6.9");
  assert.notEqual(impact, null);
  assert.equal(impact?.level, "observations");
  assert.equal(impact?.observationCount, 2);
  assert.equal(impact?.previous, "3.45");
  assert.equal(causticDiscardNeedsConfirm(impact), true);

  // The question names the field, both values and the count, in both languages.
  const en = strings("en").causticDiscardConfirm({ label: "Pixel size X", from: "3.45", to: "6.9", count: 2 });
  assert.match(en, /3\.45/);
  assert.match(en, /6\.9/);
  assert.match(en, /2 frame evaluations/);
  const de = strings("de").causticDiscardConfirm({ label: "Pixelgröße X", from: "3,45", to: "6,9", count: 42 });
  assert.match(de, /42 Bildauswertungen/);
  assert.match(de, /verworfen/);
});

test("the guard stays silent where nothing measured is at stake", () => {
  const state = observedState();
  // No observations yet: nothing to lose.
  const fresh = { ...state, observations: {} };
  assert.equal(causticDiscardNeedsConfirm(causticDiscardImpact(fresh, "causticPitchX", "6.9")), false);
  // Same value committed again: not a change at all.
  assert.equal(causticDiscardImpact(state, "causticPitchX", "3.45"), null);
  // The wavelength invalidates the fit, not the frames — no frames are lost.
  assert.equal(causticDiscardNeedsConfirm(causticDiscardImpact(state, "causticWavelength", "0.532")), false);
  // A foreign key is not this guard's business.
  assert.equal(causticDiscardImpact(state, "imgRoiX0", "12"), null);
});

test("the row parameters are covered by the same guard", () => {
  const state = observedState();
  const z = causticDiscardImpact(state, "causticZ-src:0", "-18");
  assert.equal(z?.level, "observations");
  assert.equal(z?.previous, "-19.2");
  assert.equal(causticDiscardNeedsConfirm(z), true);
  // The group id only re-buckets the frames, so it costs the fit, not the frames.
  const group = causticDiscardImpact(state, "causticGroup-src:0", "zA");
  assert.equal(group?.level, "fit");
  assert.equal(causticDiscardNeedsConfirm(group), false);
});

test("declining changes nothing, accepting discards exactly what was announced", () => {
  const state = observedState();
  // Declining is "do not call commitCausticParam" — the state object is untouched.
  assert.equal(Object.keys(state.observations).length, 2);
  const after = commitCausticParam(state, "causticPitchX", "6.9");
  assert.notEqual(after, null);
  assert.equal(Object.keys(after?.observations ?? {}).length, 0);
  assert.equal(after?.discardedObservationCount, 2);
  assert.equal(after?.fit, null);
});

test("the discard notice is an alert, not another green progress hint", () => {
  const T_DE = strings("de");
  assert.match(T_DE.causticDiscardedNote(42), /42 Auswertungen verworfen/);
  assert.notEqual(T_DE.causticDiscardedTitle, "");
  assert.notEqual(strings("en").causticDiscardedTitle, "");
});

// ── the campaign table ────────────────────────────────────────────────

test("the campaign table has one header row and carries its explanations there", () => {
  const html = renderCampaignTable(T, "en", {
    rows: [row({ id: "src:0", zMm: "-19.2" }), row({ id: "src:1", zMm: "-2.8", pageIndex: 1 })],
    files: [{ sourceFileId: "src-1", fileName: "campaign.tif", pageCount: 2, omeKind: "unique", warnings: [], loaded: true }],
    observations: {},
    selectedRowId: null,
    zGroupOpen: { "z:-19.2": true, "z:-2.8": true },
    fieldValue: (_key, fallback) => fallback,
  });
  // The column names appear exactly once — in the real header cells.
  assert.equal(html.split(">Page<").length - 1, 1);
  assert.equal(html.split(">Status<").length - 1, 1);
  assert.match(html, /<th class="ctable-col-page"><span class="ctable-th-inner">Page/);
  assert.match(html, /data-info="colPage"/);
  assert.match(html, /data-info="colBackground"/);
  // U-12: the group buttons live in their own right-anchored cell.
  assert.match(html, /<div class="ctable-group-row">/);
  assert.match(html, /<div class="ctable-group-acts">/);
  // U-13: the row no longer prints "Group 1" above a field that says "z0".
  assert.doesNotMatch(html, /class="ctable-group-label"/);
  assert.match(html, /title="Group id"/);
});

test("the background column shows a value, not an unexplained abbreviation", () => {
  const html = renderCampaignTable(T, "en", {
    rows: [row({ id: "src:0", zMm: "-19.2" })],
    files: [{ sourceFileId: "src-1", fileName: "campaign.tif", pageCount: 1, omeKind: "unique", warnings: [], loaded: true }],
    observations: {},
    selectedRowId: null,
    zGroupOpen: { "z:-19.2": true },
    fieldValue: (_key, fallback) => fallback,
  });
  assert.doesNotMatch(html, />HG /);
  assert.match(html, /class="cviewer-hg"/);
});

test("the group row and the data row under it spell one z value one way", () => {
  const de = strings("de");
  const html = renderCampaignTable(de, "de", {
    rows: [row({ id: "src:0", zMm: "-19.2" })],
    files: [{ sourceFileId: "src-1", fileName: "campaign.tif", pageCount: 1, omeKind: "unique", warnings: [], loaded: true }],
    observations: {},
    selectedRowId: null,
    zGroupOpen: { "z:-19.2": true },
    fieldValue: (_key, fallback) => fallback,
  });
  // The group head is localized with the typographic minus …
  assert.match(html, /z −19,20 mm/);
  // … and the editable field keeps the machine form, because it is read back
  // by Number(). One spelling per role, and the roles are visible.
  assert.match(html, /data-k="causticZ-src:0"[^>]*value="-19\.2"/);
});

// ── the header and the action bar ─────────────────────────────────────

test("the header keeps its right-hand controls reachable instead of scrolling them away", () => {
  const html = renderHeader(strings("de"));
  // Guide link, language switch and both project-JSON buttons live in one
  // group that is allowed to wrap onto a second line.
  assert.match(html, /class="wb-header-actions"/);
  const actions = html.slice(html.indexOf('class="wb-header-actions"'));
  assert.match(actions, /data-act="lang" data-arg="en"/);
  assert.match(actions, /data-act="lang" data-arg="de"/);
  assert.match(actions, /data-act="open-import"/);
  assert.match(actions, /data-act="open-export"/);
  // The home link's tooltip used to be hardcoded German, in both languages.
  assert.match(html, /title="Startseite/);
  assert.match(renderHeader(strings("en")), /title="Home/);

  const css = readFileSync("apps/web/src/workbench.css", "utf8");
  const header = css.slice(css.indexOf(".wb-header {"), css.indexOf(".wb-logo-box"));
  // The row wraps; it must not go back to being a 58 px horizontal scroll strip.
  assert.match(header, /flex-wrap: wrap;/);
  assert.doesNotMatch(header, /overflow-x: auto;/);
  assert.doesNotMatch(header, /\n {2}height: 58px;/);
  // The version badge stays on one line, so the brand block keeps its width
  // when the tab changes.
  const tag = css.slice(css.indexOf(".wb-brand-tag {"));
  assert.match(tag.slice(0, 200), /white-space: nowrap;/);
});

test("the campaign actions sit above the table, in the result column", () => {
  const saved = { ...S.caustic };
  const savedLang = S.lang;
  try {
    S.lang = "de";
    S.caustic = observedState();
    const html = renderCausticTab(strings("de"), 20_000);
    const bar = html.indexOf('class="caustic-action-bar"');
    const center = html.indexOf('class="wb-center"');
    const table = html.indexOf('class="caustic-table ');
    assert.ok(bar > center, "the action bar belongs to the result column, not the side column");
    assert.ok(bar < table, "the action bar sits above the table it acts on");
    for (const act of ["caustic-pick-files", "caustic-observe", "caustic-fit", "caustic-bundle-export", "caustic-bundle-import"]) {
      assert.ok(html.slice(bar, table).includes(`data-act="${act}"`), `${act} moved with the bar`);
    }
    // The legend line above the table is gone; its column names now live in
    // the header cells only.
    assert.equal(html.split(">Seite<").length - 1 <= 1, true);
  } finally {
    S.caustic = saved;
    S.lang = savedLang;
  }
});

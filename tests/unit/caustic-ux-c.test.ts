import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import type { CausticFrameObservation } from "../../packages/api/src/index.ts";
import { strings } from "../../apps/web/src/i18n.ts";
import {
  adoptDerivedZMm,
  initialCausticTabState,
  setCausticRowsIncluded,
  type CausticCampaignRow,
} from "../../apps/web/src/state.ts";
import { S } from "../../apps/web/src/store.ts";
import {
  adjacentZFieldKey,
  campaignFileHeader,
  campaignPageDisplay,
  campaignPageInputToIndex,
  campaignTableGroupIsProblematic,
  campaignTableGroupOpen,
  campaignTableZGroups,
  defaultGroupIdForZ,
  formatCampaignZMm,
  formatFrameCaption,
  groupRowsForAggregation,
  renderCampaignTable,
  renderCausticTab,
  renderPlaneList,
  shortFileName,
  summarizeZGroupStatus,
  UNASSIGNED_Z_GROUP_KEY,
} from "../../apps/web/src/views/caustic.ts";

const T = strings("en");
const DE = strings("de");

function row(partial: Partial<CausticCampaignRow> & Pick<CausticCampaignRow, "id" | "zMm">): CausticCampaignRow {
  return {
    sourceFileId: "src",
    fileName: "stack.tif",
    pageIndex: 0,
    groupId: "",
    included: true,
    ...partial,
  };
}

function obs(
  partial: Partial<CausticFrameObservation> & Pick<CausticFrameObservation, "frameId" | "planeStatus">,
): CausticFrameObservation {
  return {
    zMm: 0,
    planeReasons: [],
    warnings: [],
    widths: { d4SigmaXmm: 0.2, d4SigmaYmm: 0.2, wxMm: 0.1, wyMm: 0.1, sxMm2: 0.01, syMm2: 0.01 },
    calibration: { pixelPitchUmX: 3.45, pixelPitchUmY: 3.45 },
    mapping: { swapXY: false, flipX: false, flipY: false, offsetXmm: 0, offsetYmm: 0, confirmed: true },
    background: { method: "auto", requestedMethod: "auto", degraded: false },
    roi: {
      rect: { x0: 0, y0: 0, width: 16, height: 16 },
      source: "user",
      coverageSigmaX: 4,
      coverageSigmaY: 4,
      clampedX: false,
      clampedY: false,
      unionComponentCount: 1,
    },
    lab: { frame: "beamline-xy", centroidXmm: 0, centroidYmm: 0, covXxMm2: 0, covYyMm2: 0, covXyMm2: 0 },
    resolution: { sigmaPxX: 4, sigmaPxY: 4, sigmaMinorPx: 4 },
    noise: {
      sigmaBCounts: 1,
      scaleSource: "mad",
      available: true,
      mcRealizations: 1,
      decimationFactor: 1,
      centroidErrorCovMm2: [0, 0, 0],
      covBiasMm2: [0, 0, 0],
      widthScatterPercentX: 0,
      widthScatterPercentY: 0,
      sVarianceMm4X: 0,
      sVarianceMm4Y: 0,
      seed: 1,
      prng: "mulberry32-v1",
    },
    sweep: {
      status: "usable",
      reasons: [],
      hadUnclampedExpansion: false,
      convergenceX: [],
      convergenceY: [],
      ringSignalCounts: 0,
      ringNullQ99Counts: 0,
      ringFarSignalCounts: 0,
      ringFarNullQ99Counts: 0,
      ringFarClamped: false,
      outerExcess: false,
      variants: [],
    },
    ...partial,
  } as unknown as CausticFrameObservation;
}

function fieldValue(_key: string, fallback: string): string {
  return fallback;
}

function loadedFiles(...ids: string[]) {
  return ids.map((sourceFileId) => ({
    sourceFileId,
    fileName: "stack.tif",
    pageCount: 1,
    omeKind: "unique" as const,
    warnings: [],
    loaded: true,
  }));
}

test("campaignTableZGroups sorts by z, keeps origin order, parks invalid z last", () => {
  const rows: CausticCampaignRow[] = [
    row({ id: "i0", zMm: "20", pageIndex: 0 }),
    row({ id: "i1", zMm: "10", pageIndex: 1 }),
    row({ id: "i2", zMm: "10", pageIndex: 2 }),
    row({ id: "i3", zMm: "", pageIndex: 3 }),
    row({ id: "i4", zMm: "x", pageIndex: 4 }),
  ];
  const snapshot = rows.map((entry) => ({ ...entry }));
  const groups = campaignTableZGroups(rows);
  assert.deepEqual(
    groups.map((group) => ({ key: group.key, ids: group.rows.map((item) => item.id) })),
    [
      { key: "z:10", ids: ["i1", "i2"] },
      { key: "z:20", ids: ["i0"] },
      { key: UNASSIGNED_Z_GROUP_KEY, ids: ["i3", "i4"] },
    ],
  );
  assert.deepEqual(rows, snapshot);
});

test("campaignTableZGroups treats 10 and 10.0 as one group", () => {
  const groups = campaignTableZGroups([row({ id: "a", zMm: "10" }), row({ id: "b", zMm: "10.0" })]);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].key, "z:10");
  assert.deepEqual(groups[0].rows.map((item) => item.id), ["a", "b"]);
});

test("formatCampaignZMm uses unicode minus and locale decimal", () => {
  assert.equal(formatCampaignZMm(-18, "de"), "−18,00");
  assert.equal(formatCampaignZMm(-18, "en"), "−18.00");
  assert.equal(formatCampaignZMm(0, "de"), "0,00");
  assert.equal(formatCampaignZMm(-18, "de").charCodeAt(0), 0x2212);
});

test("formatFrameCaption shows 1-based page from a 0-based pageIndex", () => {
  const base = { pageIndex: 7, zMm: "-18", repeatIndex: 2, repeatCount: 1 };
  assert.equal(campaignPageDisplay(7), 8);
  assert.equal(campaignPageInputToIndex("8"), 7);
  assert.equal(campaignPageInputToIndex("0"), null);
  assert.equal(formatFrameCaption(DE, "de", base), "Seite 8 · z −18,00 mm");
  assert.equal(formatFrameCaption(T, "en", base), "Page 8 · z −18.00 mm");
  assert.equal(
    formatFrameCaption(DE, "de", { ...base, repeatCount: 3 }),
    "Seite 8 · z −18,00 mm · Wiederholung 2/3",
  );
  assert.equal(formatFrameCaption(T, "en", { ...base, repeatCount: 3 }), "Page 8 · z −18.00 mm · repeat 2/3");
  assert.equal(
    formatFrameCaption(T, "en", { ...base, fileName: "stack.tif" }),
    "stack.tif · Page 8 · z −18.00 mm",
  );
});

test("formatFrameCaption never emits the technical frame id", () => {
  const id = "kaustik_demo_realistisch.tif:22031196:1788693192620:0";
  const caption = formatFrameCaption(T, "en", {
    pageIndex: 0,
    zMm: "10",
    repeatIndex: 1,
    repeatCount: 3,
    fileName: shortFileName("C:\\data\\kaustik_demo_realistisch.tif"),
  });
  assert.doesNotMatch(caption, /:\d+:\d+:/);
  assert.ok(!caption.includes(id));
  assert.ok(!caption.includes("22031196"));
});

test("shortFileName strips path and ellipsizes long names", () => {
  assert.equal(shortFileName("C:\\a\\b.tif"), "b.tif");
  const long = "abcdefghijklmnopqrstuvwxyz0123456789.tif";
  assert.equal(long.length, 40);
  assert.equal(shortFileName(long), `${long.slice(0, 14)}…${long.slice(-10)}`);
  assert.equal(shortFileName(long).length, 25);
});

test("campaignFileHeader detects single vs multi", () => {
  assert.deepEqual(campaignFileHeader([row({ id: "a", zMm: "1", fileName: "a.tif" })]), {
    kind: "single",
    fileName: "a.tif",
  });
  assert.deepEqual(
    campaignFileHeader([
      row({ id: "a", zMm: "1", fileName: "a.tif" }),
      row({ id: "b", zMm: "2", fileName: "b.tif" }),
    ]),
    { kind: "multi", fileCount: 2 },
  );
  assert.deepEqual(campaignFileHeader([]), { kind: "empty" });
});

test("campaignTableGroupIsProblematic flags unassigned, derived, detached, non-usable", () => {
  const loaded = new Set(["src"]);
  const unassigned = campaignTableZGroups([row({ id: "u", zMm: "" })])[0];
  assert.equal(campaignTableGroupIsProblematic(unassigned, {}, loaded), true);

  const derived = campaignTableZGroups([row({ id: "d", zMm: "10", derivedZMm: "10" })])[0];
  assert.equal(campaignTableGroupIsProblematic(derived, {}, loaded), true);

  const detached = campaignTableZGroups([row({ id: "m", zMm: "10", sourceFileId: "gone" })])[0];
  assert.equal(campaignTableGroupIsProblematic(detached, {}, loaded), true);

  const review = campaignTableZGroups([row({ id: "r", zMm: "10" })])[0];
  assert.equal(
    campaignTableGroupIsProblematic(review, { r: obs({ frameId: "r", planeStatus: "review" }) }, loaded),
    true,
  );

  const unique = campaignTableZGroups([row({ id: "ok", zMm: "10" })])[0];
  assert.equal(campaignTableGroupIsProblematic(unique, {}, loaded), false);
});

test("campaignTableGroupOpen default and override", () => {
  assert.equal(campaignTableGroupOpen("z:10", true, {}), true);
  assert.equal(campaignTableGroupOpen("z:10", false, {}), false);
  assert.equal(campaignTableGroupOpen("z:10", false, { "z:10": true }), true);
  assert.equal(campaignTableGroupOpen("z:10", true, { "z:10": false }), false);
  assert.equal(campaignTableGroupOpen("z:10", false, {}, { firstKey: "z:10", empty: true }), true);
  assert.equal(campaignTableGroupOpen("z:20", false, {}, { firstKey: "z:10", empty: true }), false);
});

test("summarizeZGroupStatus worst is min over observations, pending counted", () => {
  const rows = [
    row({ id: "a", zMm: "10" }),
    row({ id: "b", zMm: "10" }),
    row({ id: "c", zMm: "10" }),
  ];
  const group = campaignTableZGroups(rows)[0];
  const summary = summarizeZGroupStatus(group, {
    a: obs({ frameId: "a", planeStatus: "usable", planeReasons: ["noise-model-unavailable"] }),
    b: obs({ frameId: "b", planeStatus: "review", planeReasons: ["flat-field-unknown", "noise-model-unavailable"] }),
  });
  assert.equal(summary.worst, "review");
  assert.equal(summary.usable, 1);
  assert.equal(summary.review, 1);
  assert.equal(summary.blocked, 0);
  assert.equal(summary.pending, 1);
  assert.deepEqual(summary.reasonCodes, ["noise-model-unavailable", "flat-field-unknown"]);
});

test("adjacentZFieldKey skips collapsed groups", () => {
  const rows = [
    row({ id: "a1", zMm: "1" }),
    row({ id: "a2", zMm: "1" }),
    row({ id: "b1", zMm: "2" }),
    row({ id: "c1", zMm: "3" }),
  ];
  const groups = campaignTableZGroups(rows);
  const review = {
    a1: obs({ frameId: "a1", planeStatus: "review" }),
    a2: obs({ frameId: "a2", planeStatus: "review" }),
    b1: obs({ frameId: "b1", planeStatus: "review" }),
    c1: obs({ frameId: "c1", planeStatus: "review" }),
  };
  const loaded = new Set(["src"]);
  const next = adjacentZFieldKey(groups, { "z:2": false }, review, loaded, "a2", 1);
  assert.equal(next, "causticZ-c1");
  const prev = adjacentZFieldKey(groups, { "z:2": false }, review, loaded, "c1", -1);
  assert.equal(prev, "causticZ-a2");
});

test("setCausticRowsIncluded all / subset is a no-op when unchanged", () => {
  const base = {
    ...initialCausticTabState(),
    rows: [
      row({ id: "a", zMm: "1", included: true }),
      row({ id: "b", zMm: "2", included: true }),
      row({ id: "c", zMm: "3", included: true }),
    ],
    observations: { a: obs({ frameId: "a", planeStatus: "usable" }) },
  };
  assert.equal(setCausticRowsIncluded(base, "all", true), base);
  const subset = setCausticRowsIncluded(base, new Set(["b"]), false);
  assert.equal(subset.rows[0].included, true);
  assert.equal(subset.rows[1].included, false);
  assert.equal(subset.rows[2].included, true);
  assert.equal(subset.observations, base.observations);
  assert.equal(subset.observations.a.frameId, "a");
});

test("adoptDerivedZMm fills only empty z and strips derivedZMm", () => {
  const untouched = {
    ...initialCausticTabState(),
    rows: [
      row({ id: "typed", zMm: "5", groupId: "keep", derivedZMm: "12" }),
      row({ id: "empty", zMm: "", groupId: "", derivedZMm: "12" }),
    ],
  };
  const adopted = adoptDerivedZMm(untouched, "all");
  assert.equal(adopted.rows[0].zMm, "5");
  assert.equal(adopted.rows[0].groupId, "keep");
  assert.equal(adopted.rows[0].derivedZMm, undefined);
  assert.equal(adopted.rows[1].zMm, "12");
  assert.equal(adopted.rows[1].groupId, "z:12");
  assert.equal(adopted.rows[1].derivedZMm, undefined);
  assert.equal(adopted.observations, untouched.observations);

  const withObs = {
    ...untouched,
    observations: { typed: obs({ frameId: "typed", planeStatus: "usable" }) },
    selectedRowId: "typed",
  };
  const cleared = adoptDerivedZMm(withObs, "all");
  assert.deepEqual(cleared.observations, {});
  assert.equal(cleared.selectedRowId, null);
});

test("adoptDerivedZMm with a row-id set leaves other rows alone", () => {
  const base = {
    ...initialCausticTabState(),
    rows: [
      row({ id: "a", zMm: "", groupId: "", derivedZMm: "1" }),
      row({ id: "b", zMm: "", groupId: "", derivedZMm: "2" }),
    ],
  };
  const next = adoptDerivedZMm(base, new Set(["a"]));
  assert.equal(next.rows[0].zMm, "1");
  assert.equal(next.rows[0].derivedZMm, undefined);
  assert.equal(next.rows[1].zMm, "");
  assert.equal(next.rows[1].derivedZMm, "2");
});

test("renderCampaignTable single-file omits file cells and the technical id", () => {
  const rows = [
    row({ id: "src:0", zMm: "10", pageIndex: 0, fileName: "stack.tif" }),
    row({ id: "src:1", zMm: "10", pageIndex: 1, fileName: "stack.tif" }),
    row({ id: "src:2", zMm: "20", pageIndex: 2, fileName: "stack.tif" }),
  ];
  const html = renderCampaignTable(T, "en", {
    rows,
    files: loadedFiles("src"),
    observations: {},
    selectedRowId: null,
    zGroupOpen: {},
    fieldValue,
  });
  assert.equal(html.split("stack.tif").length - 1, 1);
  assert.match(html, /class="ctable-file-head"/);
  assert.doesNotMatch(html, /<th class="ctable-col-file">/);
  assert.doesNotMatch(html, /<strong>[^<]*:[^<]*:[^<]*:[^<]*<\/strong>/);
  assert.match(html, /data-k="causticZ-src:0"/);
  assert.match(html, /ctable-group-head/);
  assert.match(html, /\[UX-B\] row-act begin/);
  assert.match(html, /data-act="caustic-view-open" data-arg="src:0"/);
});

test("renderCampaignTable hides body rows of a clean group after observations exist", () => {
  const html = renderCampaignTable(T, "en", {
    rows: [row({ id: "src:0", zMm: "10" })],
    files: loadedFiles("src"),
    observations: { "src:0": obs({ frameId: "src:0", planeStatus: "usable" }) },
    selectedRowId: null,
    zGroupOpen: {},
    fieldValue,
  });
  assert.match(html, /tr class="ctable-row"[^>]* hidden/);
  assert.match(html, /aria-expanded="false"/);
});

test("renderCampaignTable opens the first z-group when no observations exist", () => {
  const html = renderCampaignTable(T, "en", {
    rows: [row({ id: "src:0", zMm: "10", pageIndex: 0 }), row({ id: "src:1", zMm: "20", pageIndex: 1 })],
    files: loadedFiles("src"),
    observations: {},
    selectedRowId: null,
    zGroupOpen: {},
    fieldValue,
  });
  assert.match(html, /<tr class="ctable-row" data-row-id="src:0">/);
  assert.doesNotMatch(html, /data-row-id="src:0"[^>]* hidden/);
  assert.match(html, /tr class="ctable-row"[^>]*data-row-id="src:1"[^>]* hidden/);
  assert.doesNotMatch(html, /title="Observe this row before viewing it\."/);
  assert.doesNotMatch(html, /ctable-view-btn[^>]*disabled/);
  assert.match(html, /title="Page 1 \(IFD 0\)"/);
  assert.match(html, /data-k="causticPage-src:0"[^>]*value="1"/);
});

test("renderCampaignTable expands a review group by default", () => {
  const html = renderCampaignTable(T, "en", {
    rows: [row({ id: "src:0", zMm: "10" })],
    files: loadedFiles("src"),
    observations: { "src:0": obs({ frameId: "src:0", planeStatus: "review", planeReasons: ["flat-field-unknown"] }) },
    selectedRowId: null,
    zGroupOpen: {},
    fieldValue,
  });
  assert.match(html, /<tr class="ctable-row" data-row-id="src:0">/);
  assert.doesNotMatch(html, /ctable-row"[^>]* hidden/);
  assert.match(html, /aria-expanded="true"/);
});

test("renderPlaneList uses captions not frameId", () => {
  const html = renderPlaneList(T, "en", {
    rows: [row({ id: "src:0", zMm: "10", pageIndex: 0 })],
    files: loadedFiles("src"),
    observations: {
      "src:0": obs({ frameId: "src:0", planeStatus: "blocked", planeReasons: ["roi-failed"] }),
    },
    zGroupOpen: {},
  });
  assert.match(html, /ctable-frame-caption/);
  assert.match(html, /Page 1 · z 10\.00 mm/);
  assert.doesNotMatch(html, /<strong>src:0<\/strong>/);
  assert.match(html, /data-act="caustic-override-open" data-arg="src:0"/);
  assert.match(html, /\[UX-B\] plane-act begin/);
  assert.match(html, /\[UX-B\] plane-act end/);
});

test("renderCausticTab selected card title is the caption", () => {
  const saved = { ...S.caustic };
  const lang = S.lang;
  S.caustic = {
    ...initialCausticTabState(),
    rows: [row({ id: "src:0", zMm: "10", pageIndex: 0 })],
    files: loadedFiles("src"),
    observations: {
      "src:0": obs({
        frameId: "src:0",
        planeStatus: "usable",
        zMm: 10,
      }),
    },
    selectedRowId: "src:0",
    viewerOpen: true,
    viewerRowId: "src:0",
  };
  S.lang = "en";
  const html = renderCausticTab(T);
  assert.match(html, /<!-- \[UX-B\] viewer-card begin -->/);
  assert.match(html, /<div class="mf-card-title" title="Page 1 \(IFD 0\)">Page 1 · z 10\.00 mm<\/div>/);
  assert.doesNotMatch(html, /<div class="mf-card-title">src:0<\/div>/);
  S.lang = "de";
  const de = renderCausticTab(DE);
  assert.match(de, /<div class="mf-card-title" title="Seite 1 \(IFD 0\)">Seite 1 · z 10,00 mm<\/div>/);
  S.lang = lang;
  S.caustic = saved;
});

test("initialCausticTabState has empty zGroupOpen", () => {
  assert.deepEqual(initialCausticTabState().zGroupOpen, {});
});

test("SCROLL_CONTAINERS source lists the plane-list box", () => {
  const source = readFileSync("apps/web/src/main.ts", "utf8");
  assert.match(source, /\.ctable-plane-list/);
  assert.match(source, /const SCROLL_CONTAINERS/);
});

test("campaign card is a TIFF/PNG drop zone", () => {
  const saved = { ...S.caustic };
  S.caustic = { ...initialCausticTabState() };
  const html = renderCausticTab(T);
  assert.match(html, /data-drop="caustic-files"/);
  assert.match(html, /ctable-drop/);
  assert.match(html, /Drop TIFF\/PNG campaign files here/);
  S.caustic = saved;
});

test("groupRowsForAggregation still buckets by groupId (fingerprint pin)", () => {
  const rows: CausticCampaignRow[] = [
    { id: "a", sourceFileId: "s", fileName: "a.tif", pageIndex: 0, zMm: "10", groupId: "g1", included: true },
    { id: "b", sourceFileId: "s", fileName: "a.tif", pageIndex: 1, zMm: "10", groupId: "g1", included: true },
    { id: "c", sourceFileId: "s", fileName: "a.tif", pageIndex: 2, zMm: "20", groupId: "", included: true },
    { id: "d", sourceFileId: "s", fileName: "a.tif", pageIndex: 3, zMm: "", groupId: "g1", included: true },
    { id: "e", sourceFileId: "s", fileName: "a.tif", pageIndex: 4, zMm: "30", groupId: "g2", included: false },
  ];
  const groups = groupRowsForAggregation(rows);
  assert.deepEqual(
    groups.map((group) => ({ id: group.groupId, z: group.zMm, n: group.rowIds.length })),
    [
      { id: "g1", z: 10, n: 2 },
      { id: defaultGroupIdForZ(20), z: 20, n: 1 },
    ],
  );
});

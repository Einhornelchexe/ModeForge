import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import {
  canonicalJson,
  type AperturePlaneResult,
  type CausticCampaignFit,
  type CausticFrameObservation,
  type CausticPlaneGroup,
  type MeasuredEnvelopeResult,
  type MeasuredSourceEnsemble,
} from "../../packages/api/src/index.ts";
import { CAUSTIC_APERTURE_INFO_KEYS, CAUSTIC_INFO_KEYS, strings } from "../../apps/web/src/i18n.ts";
import { renderMeasurementTrainCard } from "../../apps/web/src/views/measurement-train.ts";
import { INITIAL_RECOVERY_DECLARATION_DRAFT, initialMeasurementTrainDraft } from "../../apps/web/src/measurement-train-form.ts";
import {
  applyCausticTextParam,
  autoHandoffReady,
  applyCausticRowParam,
  captureViewSnapshot,
  commitCausticParam,
  draftCausticParam,
  bundlePathSegment,
  BundleShapeError,
  CAUSTIC_TEXT_PARAMS,
  estimateRemainingMs,
  focusSelectorFor,
  initialCausticTabState,
  invalidateCaustic,
  isCausticDraftParam,
  measuredMomentSourceActive,
  parseCausticRowParam,
  progressFraction,
  mutateProject,
  resolveCausticZRefMm,
  reviewHandoffEligible,
  uniqueBundlePath,
  validateBundleCampaignContext,
  validateBundleEnsemble,
  validateBundleFit,
  validateBundleGroup,
  validateBundleObservation,
  viewRestorePlan,
  viewRestorePlanForPass,
  type CausticCampaignRow,
  type CausticProgress,
  type CausticTabState,
  type ScrollMetrics,
} from "../../apps/web/src/state.ts";
import { S } from "../../apps/web/src/store.ts";
import {
  aperturePlaneStatusColor,
  d4SigmaErrorMm,
  defaultGroupIdForZ,
  fileEntryFromPreflight,
  formatProgressDuration,
  groupRowsForAggregation,
  handoffEnabled,
  handoffKind,
  maxClippingRisk,
  planeStatusColor,
  renderAperturePlanesTable,
  renderCausticProgress,
  renderCausticTab,
  campaignGroupOrdinals,
  suggestCampaignRowsFromPreflight,
} from "../../apps/web/src/views/caustic.ts";
import type { MeasurementTrainResultViewmodel } from "../../apps/web/src/views/measurement-train.ts";
import type { ImagePreflightResult, ModeForgeProject } from "../../packages/api/src/index.ts";

const T = strings("en");

function preflight(overrides: Partial<ImagePreflightResult> = {}): ImagePreflightResult {
  return {
    fileName: "stack.tif",
    format: "tiff",
    pageCount: 2,
    pages: [
      { pageIndex: 0, blockers: [] },
      { pageIndex: 1, blockers: [] },
    ],
    ome: { kind: "absent" },
    warnings: [],
    ...overrides,
  };
}

test("O-9.2: D4σ error from √v̂ is √v̂ / w with s = w²", () => {
  const sMm2 = 0.04;
  const varianceMm4 = 0.0001;
  const expected = Math.sqrt(varianceMm4) / Math.sqrt(sMm2);
  assert.equal(d4SigmaErrorMm(sMm2, varianceMm4), expected);
  assert.equal(d4SigmaErrorMm(0, varianceMm4), 0);
});

test("OME unique mapping fills z and groups; absent OME leaves a manual table", () => {
  const unique = suggestCampaignRowsFromPreflight({
    sourceFileId: "src",
    fileName: "stack.tif",
    preflight: preflight({
      ome: {
        kind: "unique",
        frames: [
          { ifd: 0, z: 0, t: 0, c: 0, zMm: 10, groupId: "z0" },
          { ifd: 1, z: 0, t: 1, c: 0, zMm: 10, groupId: "z0" },
          { ifd: 2, z: 1, t: 0, c: 0, zMm: 20 },
        ],
      },
    }),
  });
  assert.equal(unique.length, 3);
  assert.equal(unique[0].zMm, "10");
  assert.equal(unique[0].groupId, "z0");
  assert.equal(unique[2].groupId, defaultGroupIdForZ(20));
  const manual = suggestCampaignRowsFromPreflight({
    sourceFileId: "src",
    fileName: "stack.tif",
    preflight: preflight(),
  });
  assert.equal(manual.length, 2);
  assert.equal(manual[0].zMm, "");
  assert.equal(manual[0].groupId, "");
});

test("campaignGroupOrdinals numbers distinct fit-group ids in z order", () => {
  const rows: CausticCampaignRow[] = [
    { id: "a", sourceFileId: "s", fileName: "a.tif", pageIndex: 0, zMm: "-19.2", groupId: "z0", included: true },
    { id: "b", sourceFileId: "s", fileName: "a.tif", pageIndex: 1, zMm: "-19.2", groupId: "z0", included: true },
    { id: "c", sourceFileId: "s", fileName: "a.tif", pageIndex: 2, zMm: "0", groupId: "z1", included: true },
  ];
  const map = campaignGroupOrdinals(rows);
  assert.equal(map.get("z0"), 1);
  assert.equal(map.get("z1"), 2);
  assert.equal(map.size, 2);
});

test("groupRowsForAggregation buckets included rows by group id and finite z", () => {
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

test("handoff kinds follow §6.3: auto only when ready+complete, review when not blocked", () => {
  const ready = {
    x: { fitStatus: "ready" },
    y: { fitStatus: "ready" },
  } as CausticCampaignFit;
  const reviewFit = {
    x: { fitStatus: "review" },
    y: { fitStatus: "ready" },
  } as CausticCampaignFit;
  const blockedFit = {
    x: { fitStatus: "blocked" },
    y: { fitStatus: "ready" },
  } as CausticCampaignFit;
  const complete = { uncertaintyStatus: "complete" } as MeasuredSourceEnsemble;
  const reviewUnc = { uncertaintyStatus: "review" } as MeasuredSourceEnsemble;
  assert.equal(handoffKind(ready, complete), "auto");
  assert.equal(autoHandoffReady(ready, complete), true);
  assert.equal(handoffKind(reviewFit, complete), "review");
  assert.equal(reviewHandoffEligible(reviewFit, complete), true);
  assert.equal(handoffKind(blockedFit, complete), "blocked");
  assert.equal(handoffEnabled(ready, complete, false), true);
  assert.equal(handoffEnabled(reviewFit, reviewUnc, false), false);
  assert.equal(handoffEnabled(reviewFit, reviewUnc, true), true);
});

test("aperture status colours match the existing APERTURE_MARGIN_LOW amber", () => {
  assert.equal(aperturePlaneStatusColor("risk"), "#F2B33D");
  assert.equal(aperturePlaneStatusColor("clipped"), "#F26D6D");
  assert.equal(aperturePlaneStatusColor("clear"), "#97A1B2");
  assert.equal(planeStatusColor("usable"), "#5CE1A0");
});

test("fileEntryFromPreflight copies OME kind and page blockers", () => {
  const entry = fileEntryFromPreflight(
    "src",
    preflight({
      ome: { kind: "ambiguous", reason: "choose a channel" },
      pages: [{ pageIndex: 0, blockers: ["TIFF: tiled layout is not supported - export with strips"] }],
      warnings: ["note"],
    }),
  );
  assert.equal(entry.omeKind, "ambiguous");
  assert.ok(entry.warnings.some((line) => line.includes("tiled")));
});

test("mutateProject detaches provenance on a source edit and keeps a new handoff", () => {
  const provenance = {
    schemaVersion: "1" as const,
    campaignFingerprint: "camp",
    fitFingerprint: "fit-1",
    zRefMm: 0,
    source: "intrinsic" as const,
    fitStatusX: "ready" as const,
    fitStatusY: "ready" as const,
    uncertaintyStatus: "complete" as const,
    m2CanonicalizedX: false,
    m2CanonicalizedY: false,
    createdAt: "t0",
  };
  const previous = {
    version: "0.1" as const,
    beam: {
      kind: "moment" as const,
      wavelengthUm: 1.064,
      d4SigmaDiameterXmm: 0.4,
      d4SigmaDiameterYmm: 0.4,
      waistPositionXmm: 0,
      waistPositionYmm: 0,
      m2x: 1.2,
      m2y: 1.2,
      provenance,
    },
    beamline: [],
  };
  const edited = mutateProject(previous, (project) => {
    if (project.beam.kind === "moment") project.beam.wavelengthUm = 0.8;
  });
  assert.equal(edited.provenanceDetached, true);
  assert.equal(edited.project.beam.kind === "moment" ? edited.project.beam.provenance : undefined, undefined);

  const handed = mutateProject(previous, (project) => {
    if (project.beam.kind === "moment") {
      project.beam.wavelengthUm = 0.98;
      project.beam.provenance = { ...provenance, fitFingerprint: "fit-2" };
    }
  });
  assert.equal(handed.provenanceDetached, false);
  assert.equal(handed.project.beam.kind === "moment" ? handed.project.beam.provenance?.fitFingerprint : "", "fit-2");
});

test("renderCausticTab includes campaign table, legacy-free labels and EN/DE strings", () => {
  const saved = { ...S.caustic };
  S.caustic = initialCausticTabState();
  const html = renderCausticTab(T);
  assert.match(html, /Campaign table/);
  assert.match(html, /D4σ/);
  assert.doesNotMatch(html, /Pro/);
  S.lang = "de";
  const de = renderCausticTab(strings("de"));
  assert.match(de, /Kampagnentabelle|KAMPAGNENTABELLE/i);
  S.lang = "en";
  S.caustic = saved;
});

// The adoption control is no longer a lone disabled button in the empty tab:
// without a fit there is nothing to adopt, and once a fit exists the tab
// offers two routes - the directly measured source and the back-calculated
// one of the measurement train. The check below therefore renders the tab in
// the state that carries the control and reads each label off the rendered
// markup, in both languages and on both routes, instead of matching a single
// string in a tab that deliberately shows no button at all.
function renderedButtonLabel(html: string, act: string): string {
  const at = html.indexOf(`data-act="${act}"`);
  assert.notEqual(at, -1, `no control with data-act="${act}" in the rendered tab`);
  const openEnd = html.indexOf(">", at);
  const closing = html.indexOf("</button>", openEnd);
  assert.ok(openEnd !== -1 && closing > openEnd, `data-act="${act}" is not a labelled button`);
  return html.slice(openEnd + 1, closing).trim();
}

function trainResultFixture(): MeasurementTrainResultViewmodel {
  return {
    measured: {
      x: { w0Mm: 0.00844256565145702, d4sigmaMm: 0.01688513130291404, z0Mm: 25.016037, m2: 1 },
      y: { w0Mm: 0.00844256565145702, d4sigmaMm: 0.01688513130291404, z0Mm: 25.016037, m2: 1 },
    },
    recovered: {
      x: { w0Mm: 1, d4sigmaMm: 2, z0Mm: 0, m2: 1 },
      y: { w0Mm: 1, d4sigmaMm: 2, z0Mm: 0, m2: 1 },
    },
    adopted: false,
    adoptableAsSource: true,
    stage: "footnote",
  };
}

test("the caustic tab carries the adoption control with a real EN and DE label on both adoption routes", () => {
  const saved = { ...S.caustic };
  const savedLang = S.lang;
  const en = strings("en");
  const de = strings("de");

  // Before the fit there is nothing to adopt, so the tab shows the waiting
  // note instead of a button that could never be pressed.
  S.caustic = initialCausticTabState();
  const idle = renderCausticTab(en);
  assert.doesNotMatch(idle, /data-act="caustic-handoff"/);
  assert.match(idle, /After the fit you can adopt the result as a measured source/);

  // Route one: the directly measured source.
  S.caustic = fullCausticState();
  const directEn = renderCausticTab(en, 25_000);
  S.lang = "de";
  const directDe = renderCausticTab(de, 25_000);
  S.lang = "en";

  // Route two: the source the measurement train calculates back, plus the
  // separate action that stays at the measurement plane.
  S.caustic = {
    ...fullCausticState(),
    setupMode: "train",
    trainResult: trainResultFixture(),
  } as unknown as CausticTabState;
  const trainEn = renderCausticTab(en, 25_000);
  S.lang = "de";
  const trainDe = renderCausticTab(de, 25_000);
  S.lang = "en";

  const routes = [
    { act: "caustic-handoff", en: "Use as measured source", de: "Als Messquelle übernehmen", enHtml: directEn, deHtml: directDe },
    { act: "caustic-train-adopt-source", en: "Adopt back-calculated source", de: "Rückgerechnete Quelle übernehmen", enHtml: trainEn, deHtml: trainDe },
    { act: "caustic-train-adopt-measured", en: "Use at measurement plane", de: "An der Messebene übernehmen", enHtml: trainEn, deHtml: trainDe },
  ];
  for (const route of routes) {
    const labelEn = renderedButtonLabel(route.enHtml, route.act);
    const labelDe = renderedButtonLabel(route.deHtml, route.act);
    assert.equal(labelEn, route.en, `EN label of ${route.act}`);
    assert.equal(labelDe, route.de, `DE label of ${route.act}`);
    assert.ok(labelEn.length > 3, `EN label of ${route.act} is not a real label`);
    assert.ok(labelDe.length > 3, `DE label of ${route.act} is not a real label`);
    assert.notEqual(labelDe, labelEn, `DE label of ${route.act} is the EN text`);
    assert.match(labelDe, /[äöüÄÖÜß]/, `DE label of ${route.act} carries no real umlaut`);
    assert.doesNotMatch(labelDe, /ue(bernehmen|bernommen)|Rueck/i, `DE label of ${route.act} is transliterated`);
  }

  S.lang = savedLang;
  S.caustic = saved;
});

test("renderAperturePlanesTable uses the APERTURE_MARGIN_LOW colour for risk", () => {
  const planes: AperturePlaneResult[] = [
    {
      componentId: "L1",
      surfaceIndex: 0,
      plane: "surface",
      zMm: 100,
      refractiveIndex: 1,
      apertureRadiusMm: 5,
      radiusXmm: 4,
      radiusYmm: 4,
      marginModel: 1.25,
      marginLower: 0.88,
      status: "risk",
    },
  ];
  const html = renderAperturePlanesTable(T, planes, null);
  assert.match(html, /#F2B33D/);
  assert.match(html, /m_model/);
  assert.match(html, /L1 · surface/);
  const de = renderAperturePlanesTable(strings("de"), planes, null);
  assert.match(de, /L1 · Fläche/);
  assert.match(de, /data-status="risk"/);
  assert.match(de, />Risiko</);
});

// ── F-01: the aperture table shows a propagated envelope ───────────────

test("F-01: renderAperturePlanesTable shows a clipping-risk cell and a Propagation line once an envelope exists", () => {
  const planes: AperturePlaneResult[] = [
    {
      componentId: "L1",
      surfaceIndex: 0,
      plane: "surface",
      zMm: 100,
      refractiveIndex: 1,
      apertureRadiusMm: 5,
      radiusXmm: 4,
      radiusYmm: 4,
      marginModel: 1.25,
      marginLower: 0.88,
      status: "risk",
    },
  ];
  // Without an envelope the risk column is the dash the live probe found in
  // every cell before the propagation was wired.
  const withoutEnvelope = renderAperturePlanesTable(T, planes, null);
  assert.match(withoutEnvelope, /<td>—<\/td>/);
  assert.doesNotMatch(withoutEnvelope, /Propagation/);

  const envelope = {
    nominal: {},
    bands: null,
    draws: {
      sourceValid: 2048,
      boundaryTruncated: 0,
      sourceInvalid: 0,
      clippedPerPlane: [{ componentId: "L1", surfaceIndex: 0, clipped: 246, risk: 0.12, survivors: 1802 }],
    },
    propagationStatus: "clipping-unmodeled",
    clippingRisk: 0.12,
    warnings: [],
  } as unknown as MeasuredEnvelopeResult;
  const withEnvelope = renderAperturePlanesTable(T, planes, envelope);
  assert.doesNotMatch(withEnvelope, /<td>—<\/td>/);
  assert.match(withEnvelope, /0\.12/);
  assert.match(withEnvelope, /Propagation: clipping-unmodeled/);
});

// ── F-04b: bundle shape validation (the four review repro cases) ────────

test("F-04b: a fit without x/y, a group without s, an ensemble without intervals and an observation without planeReasons are all rejected with their path", () => {
  // review-1C/render_brick.ts case A: fit.json with no axis objects.
  assert.throws(
    () => validateBundleFit({ warnings: [], includedGroupIds: [], fingerprint: "f", wavelengthUm: 1.064 }, "fit.json"),
    (error: unknown) => {
      assert.ok(error instanceof BundleShapeError);
      assert.match((error as Error).message, /^bundle-shape-invalid: fit\.json — fit\.x must be an object$/);
      return true;
    },
  );
  // case B: groups/*.json that is not a CausticPlaneGroup.
  assert.throws(
    () => validateBundleGroup({ groupId: "g", zMm: 0, planeStatus: "usable" }, "groups/g.json"),
    (error: unknown) => {
      assert.match((error as Error).message, /^bundle-shape-invalid: groups\/g\.json — group\.s must be an object$/);
      return true;
    },
  );
  // case C: ensemble.json without intervals.
  assert.throws(
    () =>
      validateBundleEnsemble(
        {
          uncertaintyStatus: "complete",
          digest: "d",
          nDraws: 2048,
          validCount: 2048,
          invalidCount: 0,
          boundaryCountX: 0,
          boundaryCountY: 0,
          reasons: [],
          sources: { quantified: [], unquantified: [] },
        },
        "ensemble.json",
      ),
    (error: unknown) => {
      assert.match((error as Error).message, /^bundle-shape-invalid: ensemble\.json — ensemble\.intervals must be an object$/);
      return true;
    },
  );
  // case D: observations/*.json without planeReasons.
  assert.throws(
    () =>
      validateBundleObservation(
        { frameId: "a", zMm: 0, planeStatus: "usable", fingerprint: "of", warnings: [], widths: { d4SigmaXmm: 1, d4SigmaYmm: 1, wxMm: 1 } },
        "observations/a.json",
      ),
    (error: unknown) => {
      assert.match((error as Error).message, /^bundle-shape-invalid: observations\/a\.json — observation\.planeReasons must be an array$/);
      return true;
    },
  );
});

test("F-04b: a well-formed fit, group, ensemble and observation pass the shape gate unchanged", () => {
  const fit = wholeFit();
  assert.equal(validateBundleFit(fit, "fit.json"), fit as unknown as CausticCampaignFit);
  const group = wholeGroup();
  assert.equal(validateBundleGroup(group, "groups/g.json"), group as unknown as never);
  const ensemble = wholeEnsemble();
  assert.equal(validateBundleEnsemble(ensemble, "ensemble.json"), ensemble as unknown as never);
  const observation = wholeObservation();
  assert.equal(validateBundleObservation(observation, "observations/a.json"), observation as unknown as never);
  // A partially specified fit is still refused — the axis members are checked
  // individually, not just the presence of `x`.
  assert.throws(
    () => validateBundleFit({ ...fit, y: { ...(fit.y as object), m2: undefined } }, "fit.json"),
    /fit\.y\.m2 must be a number/,
  );
});

// ── F-32: campaign context in the bundle ───────────────────────────────

test("F-32: bundle paths carry no ':' and two ids never share one entry", () => {
  // The frame id is `${fileName}:${size}:${mtime}:${page}` and the default
  // group id is `z:<mm>`; neither is a legal bundle path any more.
  assert.equal(bundlePathSegment("stack.tif:120:99:3"), "stack.tif_120_99_3");
  assert.equal(bundlePathSegment(defaultGroupIdForZ(12.5)), "z_12.5");
  assert.doesNotMatch(bundlePathSegment("a:b/c\\d"), /[:/\\]/);
  assert.equal(bundlePathSegment(".."), "_");
  assert.equal(bundlePathSegment(""), "_");
  const taken = new Set<string>();
  assert.equal(uniqueBundlePath(taken, "observations/", "a:b"), "observations/a_b.json");
  assert.equal(uniqueBundlePath(taken, "observations/", "a/b"), "observations/a_b-2.json");
  assert.equal(uniqueBundlePath(taken, "observations/", "a b"), "observations/a_b-3.json");
});

test("F-32: the campaign context survives the shape gate and a broken row is named", () => {
  const context = {
    schemaVersion: "1",
    files: [{ sourceFileId: "src", fileName: "stack.tif", pageCount: 36, omeKind: "absent", warnings: [] }],
    rows: [{ id: "src:0", sourceFileId: "src", fileName: "stack.tif", pageIndex: 0, zMm: "10", groupId: "z:10", included: true }],
    calibration: { wavelengthUm: "1.064", pitchXum: "3.45", pitchYum: "3.45", zRefMm: "", powerW: "1" },
    mapping: { confirmed: true },
    radiometry: { cameraLutKnown: false, detectorLinearityConfirmed: false, flatFieldStatus: "unknown" },
  };
  const validated = validateBundleCampaignContext(context, "campaign.json");
  assert.equal(validated.rows[0].id, "src:0");
  assert.equal(validated.calibration.zRefMm, "");
  // Canonical JSON is the serialization the export uses; it must be stable
  // under key reordering so two exports of one state are byte-identical.
  const reordered = { ...context, rows: [{ ...context.rows[0] }], schemaVersion: "1" as const };
  assert.equal(canonicalJson(reordered), canonicalJson(context));
  assert.throws(
    () => validateBundleCampaignContext({ ...context, rows: [{ ...context.rows[0], pageIndex: "0" }] }, "campaign.json"),
    /campaign\.rows\[\]\.pageIndex must be a finite number/,
  );
});

test("F-32: rows whose source file is not loaded are marked and block observing", () => {
  const saved = { ...S.caustic };
  S.caustic = {
    ...initialCausticTabState(),
    files: [{ sourceFileId: "src", fileName: "stack.tif", pageCount: 2, omeKind: "absent", warnings: [], loaded: false }],
    rows: [{ id: "src:0", sourceFileId: "src", fileName: "stack.tif", pageIndex: 0, zMm: "10", groupId: "z:10", included: true }],
  };
  const html = renderCausticTab(T);
  assert.match(html, /\(file not loaded\)/);
  assert.match(html, /Pick the source files again before observing/);
  assert.match(html, /data-act="caustic-observe"[^>]*disabled/);
  // The same rows with the file present again: no marker, observing allowed.
  S.caustic = { ...S.caustic, files: [{ ...S.caustic.files[0], loaded: true }] };
  const loaded = renderCausticTab(T);
  assert.doesNotMatch(loaded, /\(file not loaded\)/);
  assert.doesNotMatch(loaded, /data-act="caustic-observe"[^>]*disabled/);
  S.caustic = saved;
});

// ── F-12: the radiometry confirmations are operator input ──────────────

test("F-12: the caustic tab offers the three radiometry confirmations and defaults them to unconfirmed", () => {
  const fresh = initialCausticTabState();
  assert.equal(fresh.cameraLutKnown, false);
  assert.equal(fresh.detectorLinearityConfirmed, false);
  assert.equal(fresh.flatFieldStatus, "unknown");
  const saved = { ...S.caustic };
  S.caustic = fresh;
  const html = renderCausticTab(T);
  assert.match(html, /data-act="caustic-lut-confirm"/);
  assert.match(html, /data-act="caustic-linearity-confirm"/);
  assert.match(html, /data-k="causticFlatField"/);
  assert.match(html, /The images are raw data without a display curve/);
  assert.match(html, /The sensor is linear and nowhere saturated/);
  assert.match(html, /<option value="unknown" selected>/);
  const de = renderCausticTab(strings("de"));
  assert.match(de, /Der Sensor arbeitet linear und ist nirgends gesättigt/);
  assert.match(de, /Kamera &amp; Aufnahme/);
  S.caustic = saved;
});

// ── F-31 / F-34 ────────────────────────────────────────────────────────

test("F-31: an empty or malformed z_ref draft falls back to the last plane instead of collapsing to 0", () => {
  assert.equal(resolveCausticZRefMm("", 42), 42);
  assert.equal(resolveCausticZRefMm("   ", 42), 42);
  assert.equal(resolveCausticZRefMm("abc", 42), 42);
  assert.equal(resolveCausticZRefMm("0", 42), 0);
  assert.equal(resolveCausticZRefMm("-3.5", 42), -3.5);
  assert.equal(initialCausticTabState().zRefMm, "");
});

test("F-34: a fresh caustic tab renders no phantom warning line", () => {
  const saved = { ...S.caustic };
  S.caustic = initialCausticTabState();
  const html = renderCausticTab(T);
  assert.doesNotMatch(html, /class="warn-box-line"/);
  S.caustic = saved;
});

// ── 1C-F contract: an OME map of kind `derived` ────────────────────────

test("F-03/1C-F: a derived OME map suggests z but never fills it, and the campaign table says so", () => {
  const derived = preflight({
    ome: {
      kind: "derived",
      reason: "OME XML: z derived from PhysicalSizeZ",
      frames: [
        { ifd: 0, z: 0, t: 0, c: 0, zMm: 0 },
        { ifd: 1, z: 1, t: 0, c: 0, zMm: 2.5 },
      ],
    },
  });
  const rows = suggestCampaignRowsFromPreflight({ sourceFileId: "src", fileName: "stack.tif", preflight: derived });
  assert.equal(rows.length, 2);
  // The z column stays EMPTY: a derived step is nominal, not a measured stage
  // position, so nothing is silently adopted.
  assert.equal(rows[0].zMm, "");
  assert.equal(rows[1].zMm, "");
  assert.equal(rows[0].groupId, "");
  assert.equal(rows[0].derivedZMm, "0");
  assert.equal(rows[1].derivedZMm, "2.5");
  // Nothing groups yet, so a fit cannot run on unconfirmed z values.
  assert.deepEqual(groupRowsForAggregation(rows), []);

  const entry = fileEntryFromPreflight("src", derived);
  assert.equal(entry.omeKind, "derived");
  assert.equal(entry.derivedReason, "OME XML: z derived from PhysicalSizeZ");

  const saved = { ...S.caustic };
  S.caustic = { ...initialCausticTabState(), files: [entry], rows };
  const html = renderCausticTab(T);
  assert.match(html, /derived, please check/);
  assert.match(html, /data-act="caustic-accept-derived-z"/);
  assert.match(html, /OME XML: z derived from PhysicalSizeZ/);
  assert.match(html, /placeholder="2\.5"/);
  const de = renderCausticTab(strings("de"));
  assert.match(de, /abgeleitet, bitte prüfen/);
  assert.match(de, /Abgeleitete z-Werte übernehmen/);
  S.caustic = saved;
});

test("F-03/1C-F: an unknown mapping kind falls back to ambiguous and fills nothing", () => {
  const future = preflight({ ome: { kind: "quantum" } as unknown as ImagePreflightResult["ome"] });
  assert.equal(fileEntryFromPreflight("src", future).omeKind, "ambiguous");
  const rows = suggestCampaignRowsFromPreflight({ sourceFileId: "src", fileName: "stack.tif", preflight: future });
  assert.equal(rows.length, 2);
  assert.equal(rows[0].zMm, "");
  assert.equal(rows[0].derivedZMm, undefined);
});

// ── I-56: invalidation follows the fingerprint level ───────────────────
//
// Observation fingerprint (packages/image/src/caustic.ts
// causticObservationFingerprint) covers calibration.pixelPitchUmX/Y, mapping
// and radiometry; the wavelength and z_ref appear only one level up, in
// campaignFingerprintFromGroups (packages/caustic/src/fingerprint.ts).

function populatedCausticState(): CausticTabState {
  return {
    ...initialCausticTabState(),
    observations: { a: { frameId: "a", zMm: 0, planeStatus: "usable", planeReasons: [] } as unknown as CausticFrameObservation },
    groups: [{ groupId: "g", zMm: 0 } as unknown as CausticPlaneGroup],
    fit: { fingerprint: "fp" } as unknown as CausticCampaignFit,
    ensemble: { digest: "d" } as unknown as MeasuredSourceEnsemble,
    envelope: { propagationStatus: "modeled" } as unknown as MeasuredEnvelopeResult,
    selectedRowId: "a",
  };
}

test("I-56: a pitch change clears the observations, because the pitch is part of every observation fingerprint", () => {
  for (const key of ["causticPitchX", "causticPitchY"] as const) {
    const next = applyCausticTextParam(populatedCausticState(), key, "5.5");
    assert.ok(next !== null, key);
    assert.deepEqual(next?.observations, {}, key);
    assert.deepEqual(next?.groups, [], key);
    assert.equal(next?.fit, null, key);
    assert.equal(next?.ensemble, null, key);
    assert.equal(next?.envelope, null, key);
    assert.equal(next?.selectedRowId, null, key);
  }
  assert.equal(applyCausticTextParam(populatedCausticState(), "causticPitchX", "5.5")?.pitchX, "5.5");
});

test("I-56: a wavelength or z_ref change keeps the observations and clears only the fit level", () => {
  for (const [key, field, value] of [
    ["causticWavelength", "wavelengthUm", "0.532"],
    ["causticZRef", "zRefMm", "12"],
  ] as const) {
    const before = populatedCausticState();
    const next = applyCausticTextParam(before, key, value);
    assert.ok(next !== null, key);
    // The measured frames survive: neither the wavelength nor z_ref is part of
    // a CausticFrameObservation.
    assert.deepEqual(next?.observations, before.observations, key);
    assert.equal(next?.selectedRowId, "a", key);
    assert.deepEqual(next?.groups, [], key);
    assert.equal(next?.fit, null, key);
    assert.equal(next?.ensemble, null, key);
    assert.equal(next?.envelope, null, key);
    assert.equal(next?.[field], value, key);
  }
});

test("I-56: the power invalidates nothing and an unchanged value is a no-op", () => {
  const before = populatedCausticState();
  const next = applyCausticTextParam(before, "causticPower", "2.5");
  assert.equal(next?.powerW, "2.5");
  assert.deepEqual(next?.observations, before.observations);
  assert.equal(next?.fit, before.fit);
  assert.equal(next?.envelope, before.envelope);
  // Same value: the identical state object comes back, so applyField neither
  // re-renders nor discards anything on a repeated keystroke.
  assert.equal(applyCausticTextParam(before, "causticPitchX", before.pitchX), before);
  assert.equal(applyCausticTextParam(before, "causticWavelength", before.wavelengthUm), before);
  // Not a caustic source parameter.
  assert.equal(applyCausticTextParam(before, "imgPage", "2"), null);
});

test("I-56: invalidateCaustic levels are exactly observations / fit / none", () => {
  const before = populatedCausticState();
  assert.equal(invalidateCaustic(before, "none"), before);
  const fitLevel = invalidateCaustic(before, "fit");
  assert.deepEqual(fitLevel.observations, before.observations);
  assert.equal(fitLevel.fit, null);
  const observationLevel = invalidateCaustic(before, "observations");
  assert.deepEqual(observationLevel.observations, {});
  assert.equal(observationLevel.fit, null);
  // The rule table is the single source of truth for the levels.
  assert.equal(CAUSTIC_TEXT_PARAMS.causticPitchX.level, "observations");
  assert.equal(CAUSTIC_TEXT_PARAMS.causticPitchY.level, "observations");
  assert.equal(CAUSTIC_TEXT_PARAMS.causticWavelength.level, "fit");
  assert.equal(CAUSTIC_TEXT_PARAMS.causticZRef.level, "fit");
  assert.equal(CAUSTIC_TEXT_PARAMS.causticPower.level, "none");
});

test("I-56: every reason code the engines emit has an EN and a DE string", () => {
  // The plane list renders T.causticReason(code); a missing entry falls through
  // to the raw code, which is what the review found for two of these.
  const codes = [
    "beam-in-background-reference",
    "boundary-fraction-above-half",
    "clipped",
    "convergence-not-evaluated",
    "covariance-degenerate",
    "coverage-3sigma",
    "coverage-below-3sigma",
    "coverage-undeterminable",
    "delivered-population-frames-below-five",
    "draws-below-95-percent",
    "draws-below-half",
    "edge-touch",
    "energy-weights-unconfirmed",
    "flat-field-unknown",
    "full-frame-roi",
    "intrinsic-not-psd",
    "manual-override",
    "mapping-unconfirmed",
    "no-eligible-frame",
    "no-unclamped-expansion",
    "noise-model-unavailable",
    "non-finite-coverage",
    "non-finite-pixels",
    "outer-signal-far",
    "outer-signal-near",
    "radiometry-conflict",
    "radiometry-false-color",
    "radiometry-icc-not-invertible",
    "radiometry-nonlinear-display",
    "radiometry-transfer-unsupported",
    "radiometry-unknown",
    "ring-gate-unavailable",
    "roi-auto-fallback",
    "roi-clamped",
    "saturated",
    "sources-unquantified",
    "sweep-baseline-invalid",
    "sweep-divergent",
    "coupled-source-unsupported",
    "coupling-evidence-unavailable",
    "geometry-dependence-unknown",
    "geometry-uncertainty-unknown",
    "measurement-generation-unverified",
    "measurement-generation-recalculation-required",
    "aperture-coupling-unresolved",
  ];
  const de = strings("de");
  for (const code of codes) {
    assert.notEqual(T.causticReason(code), code, `EN string missing for ${code}`);
    assert.notEqual(de.causticReason(code), code, `DE string missing for ${code}`);
  }
  // An unknown code still falls through to itself instead of throwing.
  assert.equal(T.causticReason("not-a-code"), "not-a-code");
});

test("I-56 commit: typing discards nothing, only the committed value invalidates", () => {
  // The real keystroke sequence on the pitch field: "3.45" -> "3" -> "3." ->
  // "3.4", then change/blur. apps/web/src/main.ts applyField takes the draft
  // path for every keystroke and commits once, in the change/focusout handler.
  const before = populatedCausticState();
  assert.equal(before.pitchX, "3.45");
  let drafts: Record<string, string> = {};
  let state = before;
  for (const keystroke of ["3", "3.", "3.4"]) {
    drafts = draftCausticParam(drafts, "causticPitchX", keystroke);
    // Nothing is written into the tab state while typing, so nothing is lost.
    assert.deepEqual(state.observations, before.observations, keystroke);
    assert.equal(state.fit, before.fit, keystroke);
    assert.equal(state.pitchX, "3.45", keystroke);
  }
  assert.equal(drafts.causticPitchX, "3.4");

  // Commit (change / blur): now the observations go, because the pitch is part
  // of every observation fingerprint.
  const committed = applyCausticTextParam(state, "causticPitchX", drafts.causticPitchX);
  assert.ok(committed !== null && committed !== state);
  state = committed as CausticTabState;
  assert.deepEqual(state.observations, {});
  assert.equal(state.fit, null);
  assert.equal(state.envelope, null);
  assert.equal(state.pitchX, "3.4");

  // Typing away from a value and back again commits nothing: the identical
  // state object comes back, so the change/blur handler does not even re-render.
  let roundTrip: Record<string, string> = {};
  for (const keystroke of ["3", "3.4"]) roundTrip = draftCausticParam(roundTrip, "causticPitchX", keystroke);
  assert.equal(applyCausticTextParam(state, "causticPitchX", roundTrip.causticPitchX), state);

  // The draft path only ever touches caustic source parameters.
  const foreign = { imgPage: "1" };
  assert.equal(draftCausticParam(foreign, "imgPage", "2"), foreign);
  assert.equal(isCausticDraftParam("causticWavelength"), true);
  assert.equal(isCausticDraftParam("causticOverrideReason"), false);
});

// ── NEU-1: the shape gate covers every member the renderer dereferences ──
//
// The lists below are walked off apps/web/src/views/caustic.ts (axisTiles,
// renderCausticTab, renderAperturePlanesTable), not guessed.

function wholeFit(): Record<string, unknown> {
  const axis = { fitStatus: "ready", w0Mm: 0.05, z0Mm: 0, m2: 1.3, zRMm: 6, reasons: [] };
  return {
    fingerprint: "fp",
    wavelengthUm: 1.064,
    includedGroupIds: ["g"],
    warnings: [],
    x: { ...axis },
    y: { ...axis, fitStatus: "review" },
  };
}

function wholeGroup(): Record<string, unknown> {
  return {
    groupId: "g",
    zMm: 3,
    planeStatus: "usable",
    s: { x: { valueMm2: 1, varianceMm4: 0 }, y: { valueMm2: 1, varianceMm4: 0 } },
  };
}

function wholeEnsemble(): Record<string, unknown> {
  const interval = { q16: 0, q84: 1, q025: 0, q975: 1 };
  return {
    digest: "d",
    uncertaintyStatus: "complete",
    nDraws: 2048,
    validCount: 2048,
    invalidCount: 0,
    boundaryCountX: 0,
    boundaryCountY: 0,
    reasons: [],
    sources: { quantified: [], unquantified: [] },
    intervals: { w0x: interval, w0y: interval, z0x: interval, z0y: interval, m2x: interval, m2y: interval },
  };
}

function wholeObservation(): Record<string, unknown> {
  return {
    frameId: "a",
    zMm: 0,
    planeStatus: "usable",
    planeReasons: [],
    fingerprint: "of",
    warnings: [],
    widths: { d4SigmaXmm: 0.2, d4SigmaYmm: 0.2, wxMm: 0.1, wyMm: 0.1, sxMm2: 0.01, syMm2: 0.01 },
  };
}

test("NEU-1: a fit with complete axes but no reasons array is refused at the door, not inside axisTiles", () => {
  const fit = wholeFit();
  const withoutReasons = { ...fit, x: { ...(fit.x as object), reasons: undefined } };
  assert.throws(
    () => validateBundleFit(withoutReasons, "fit.json"),
    (error: unknown) => {
      assert.ok(error instanceof BundleShapeError);
      assert.match((error as Error).message, /^bundle-shape-invalid: fit\.json — fit\.x\.reasons must be an array$/);
      return true;
    },
  );
  // Without the guard this is what the renderer did with it: axisTiles reads
  // axis.reasons.length.
  const saved = { ...S.caustic };
  S.caustic = { ...initialCausticTabState(), fit: withoutReasons as unknown as CausticCampaignFit };
  assert.throws(() => renderCausticTab(T));
  S.caustic = saved;
});

test("NEU-1: every other member the renderer reads is covered, each with its own path", () => {
  const cases: Array<[string, () => unknown, string, RegExp]> = [
    ["fit zRMm", () => ({ ...wholeFit(), y: { ...(wholeFit().y as object), zRMm: undefined } }), "fit.json", /fit\.y\.zRMm must be a number/],
    ["fit warnings", () => ({ ...wholeFit(), warnings: "none" }), "fit.json", /fit\.warnings must be an array/],
    ["group planeStatus", () => ({ ...wholeGroup(), planeStatus: undefined }), "groups/g.json", /group\.planeStatus must be a string/],
    ["ensemble uncertaintyStatus", () => ({ ...wholeEnsemble(), uncertaintyStatus: undefined }), "ensemble.json", /ensemble\.uncertaintyStatus must be a string/],
    ["ensemble nDraws", () => ({ ...wholeEnsemble(), nDraws: undefined }), "ensemble.json", /ensemble\.nDraws must be a finite number/],
    ["ensemble reasons", () => ({ ...wholeEnsemble(), reasons: undefined }), "ensemble.json", /ensemble\.reasons must be an array/],
    ["ensemble sources", () => ({ ...wholeEnsemble(), sources: undefined }), "ensemble.json", /ensemble\.sources must be an object/],
    ["ensemble sources.unquantified", () => ({ ...wholeEnsemble(), sources: {} }), "ensemble.json", /ensemble\.sources\.unquantified must be an array/],
    ["observation fingerprint", () => ({ ...wholeObservation(), fingerprint: undefined }), "observations/a.json", /observation\.fingerprint must be a string/],
    ["observation warnings", () => ({ ...wholeObservation(), warnings: undefined }), "observations/a.json", /observation\.warnings must be an array/],
    ["observation widths", () => ({ ...wholeObservation(), widths: undefined }), "observations/a.json", /observation\.widths must be an object/],
    ["observation widths.wxMm", () => ({ ...wholeObservation(), widths: { d4SigmaXmm: 1, d4SigmaYmm: 1 } }), "observations/a.json", /observation\.widths\.wxMm must be a finite number/],
  ];
  for (const [label, make, path, pattern] of cases) {
    const validate = path === "fit.json" ? validateBundleFit : path.startsWith("groups/") ? validateBundleGroup : path === "ensemble.json" ? validateBundleEnsemble : validateBundleObservation;
    assert.throws(() => validate(make() as never, path), pattern, label);
  }
});

// ── NEU-2: the per-row campaign parameters invalidate too ──────────────

test("NEU-2: editing a row z after observing clears the observations, the group id only the fit level", () => {
  const rows: CausticCampaignRow[] = [
    { id: "src:0", sourceFileId: "src", fileName: "s.tif", pageIndex: 0, zMm: "10", groupId: "z:10", included: true },
    { id: "src:1", sourceFileId: "src", fileName: "s.tif", pageIndex: 1, zMm: "20", groupId: "z:20", included: true },
  ];
  const before = { ...populatedCausticState(), rows };
  // The reviewer's evidence: after observing, z of the first row went to 999 —
  // the plane list stayed at its old count and the fit ran the OLD observation
  // under the NEW z.
  const zEdited = applyCausticRowParam(before, "causticZ-src:0", "999");
  assert.ok(zEdited !== null && zEdited !== before);
  assert.deepEqual(zEdited?.observations, {});
  assert.equal(zEdited?.fit, null);
  assert.equal(zEdited?.envelope, null);
  assert.equal(zEdited?.rows[0].zMm, "999");
  assert.equal(zEdited?.rows[1].zMm, "20");

  // The page index selects which frame is read, so it is the same level.
  const pageEdited = applyCausticRowParam(before, "causticPage-src:1", "4");
  assert.deepEqual(pageEdited?.observations, {});
  assert.equal(pageEdited?.rows[1].pageIndex, 4);

  // The group id only buckets the frames for the fit: the measurements survive.
  const groupEdited = applyCausticRowParam(before, "causticGroup-src:0", "front");
  assert.ok(groupEdited !== null && groupEdited !== before);
  assert.deepEqual(groupEdited?.observations, before.observations);
  assert.deepEqual(groupEdited?.groups, []);
  assert.equal(groupEdited?.fit, null);
  assert.equal(groupEdited?.ensemble, null);
  assert.equal(groupEdited?.rows[0].groupId, "front");
});

test("NEU-2: an unchanged row value, an unparsable page and an unknown row are all no-ops", () => {
  const rows: CausticCampaignRow[] = [
    { id: "src:0", sourceFileId: "src", fileName: "s.tif", pageIndex: 0, zMm: "10", groupId: "z:10", included: true },
  ];
  const before = { ...populatedCausticState(), rows };
  assert.equal(applyCausticRowParam(before, "causticZ-src:0", "10"), before);
  assert.equal(applyCausticRowParam(before, "causticGroup-src:0", "z:10"), before);
  assert.equal(applyCausticRowParam(before, "causticPage-src:0", "0"), before);
  // "abc" keeps the old page index, so nothing moved and nothing is discarded.
  assert.equal(applyCausticRowParam(before, "causticPage-src:0", "abc"), before);
  assert.equal(applyCausticRowParam(before, "causticZ-gone", "5"), before);
  assert.equal(applyCausticRowParam(before, "causticWavelength", "0.5"), null);
  // The levels are read off the key, and the row keys join the same draft path.
  assert.equal(parseCausticRowParam("causticZ-a:b")?.level, "observations");
  assert.equal(parseCausticRowParam("causticPage-a:b")?.level, "observations");
  assert.equal(parseCausticRowParam("causticGroup-a:b")?.level, "fit");
  assert.equal(parseCausticRowParam("causticWavelength"), null);
  assert.equal(isCausticDraftParam("causticZ-src:0"), true);
  // commitCausticParam routes both kinds.
  assert.equal(commitCausticParam(before, "causticZ-src:0", "11")?.rows[0].zMm, "11");
  assert.equal(commitCausticParam(before, "causticWavelength", "0.5")?.wavelengthUm, "0.5");
  assert.equal(commitCausticParam(before, "imgPage", "2"), null);
});

test("NEU-2: a row z is drafted while typing and only the commit invalidates", () => {
  const rows: CausticCampaignRow[] = [
    { id: "src:0", sourceFileId: "src", fileName: "s.tif", pageIndex: 0, zMm: "10", groupId: "z:10", included: true },
  ];
  const before = { ...populatedCausticState(), rows };
  let drafts: Record<string, string> = {};
  for (const keystroke of ["9", "99", "999"]) {
    drafts = draftCausticParam(drafts, "causticZ-src:0", keystroke);
    assert.deepEqual(before.observations, populatedCausticState().observations, keystroke);
    assert.equal(before.rows[0].zMm, "10", keystroke);
  }
  assert.equal(drafts["causticZ-src:0"], "999");
  const committed = commitCausticParam(before, "causticZ-src:0", drafts["causticZ-src:0"]);
  assert.deepEqual(committed?.observations, {});
  assert.equal(committed?.rows[0].zMm, "999");
});

// No known ASCII transliteration in any German caustic string. The list is
// the set the review found across the file, not a generic ae/oe/ue scan:
// "Quelle", "neue" and "streuen" are ordinary German.
const transliterations = / (Bestaetigung|bestaetig\w*|ungegated|ausserhalb|fuer|koenn\w*|muess\w*|waehl\w*|pruef\w*|Aenderung|Groesse|gemaess|ueber\w*|Ueber\w*) /;

test("F-18/F-19: the German caustic strings carry real umlauts and no tier wording", () => {
  const de = strings("de");
  assert.equal(de.causticTitle, "Legacy-Kaustik (CSV, ohne Gates)");
  assert.match(de.causticHandoffReview, /Bestätigung/);
  assert.doesNotMatch(de.causticHandoffReview, /Bestaetigung/);
  assert.match(de.warningDescription("CAUSTIC_OUTER_SIGNAL", ""), /außerhalb/);
  const suspects: string[] = [
    de.causticTitle,
    de.causticIntro,
    de.causticHandoffAuto,
    de.causticHandoffReview,
    de.causticHandoffBlocked,
    de.causticDerivedZHint,
    de.causticDerivedZMark,
    de.causticDerivedZApply,
    de.causticRadiometryTitle,
    de.causticRadiometryHint,
    de.causticCameraLutKnown,
    de.causticDetectorLinearity,
    de.causticFlatField,
    de.causticFlatFieldUnknown,
    de.causticFlatFieldNegligible,
    de.causticFlatFieldApplied,
    de.causticCameraLutExplain,
    de.causticDetectorLinearityExplain,
    de.causticFlatFieldExplain,
    de.causticMappingExplain,
    de.causticCameraPreset,
    de.causticAdvanced,
    de.causticFilesDetached,
    de.causticFileMissing,
    de.causticMappingConfirm,
    de.causticReviewConfirm,
    de.causticProvenanceDetached,
    de.causticStreamingSaveHint,
  ];
  for (const code of [
    "no-unclamped-expansion",
    "ring-gate-unavailable",
    "convergence-not-evaluated",
    "non-finite-coverage",
    "non-finite-pixels",
    "energy-weights-unconfirmed",
    "radiometry-icc-not-invertible",
  ]) {
    suspects.push(de.causticReason(code));
  }
  const warningsSource = readFileSync(join(import.meta.dirname, "../../packages/core/src/warnings.ts"), "utf8");
  const allCausticCodes = Array.from(new Set(warningsSource.match(/"CAUSTIC_[A-Z0-9_]+"/g)!.map((s) => s.slice(1, -1)))).sort();
  for (const code of allCausticCodes) {
    suspects.push(de.warningDescription(code, ""));
  }
  for (const line of suspects) {
    assert.doesNotMatch(line, transliterations, `transliteration in "${line}"`);
  }
});

test("O-T3: every CAUSTIC warning code in the core union has EN and DE descriptions and no raw placeholders", () => {
  const warningsSource = readFileSync(join(import.meta.dirname, "../../packages/core/src/warnings.ts"), "utf8");
  const codes = Array.from(new Set(warningsSource.match(/"CAUSTIC_[A-Z0-9_]+"/g)!.map((s) => s.slice(1, -1)))).sort();
  // stage far-ring sensitivity (release math cut): 27 -> 28, CAUSTIC_RING_SENSITIVITY_LOW
  assert.equal(codes.length, 28, "Expected 28 CAUSTIC warning codes in core");

  const en = strings("en");
  const de = strings("de");
  for (const code of codes) {
    const descEn = en.warningDescription(code, "MISSING");
    const descDe = de.warningDescription(code, "MISSING");
    assert.notEqual(descEn, "MISSING", `Missing EN description for ${code}`);
    assert.notEqual(descDe, "MISSING", `Missing DE description for ${code}`);
    assert.notEqual(descEn, "", `Empty EN description for ${code}`);
    assert.notEqual(descDe, "", `Empty DE description for ${code}`);
    assert.notEqual(descEn, code, `EN description for ${code} fell back to raw code`);
    assert.notEqual(descDe, code, `DE description for ${code} fell back to raw code`);
    assert.doesNotMatch(descEn, /\{[a-zA-Z0-9_]+\}/, `EN description for ${code} contains raw placeholder`);
    assert.doesNotMatch(descDe, /\{[a-zA-Z0-9_]+\}/, `DE description for ${code} contains raw placeholder`);
    assert.doesNotMatch(descDe, transliterations, `DE description for ${code} contains transliterated umlaut`);
  }
});

// ── 1C-G: UX pass over the caustic tab and the aperture-plane panel ─────
//
// The operator's first live look at the tab found four things: the
// aperture-plane panel rendered without any measured source, full width under
// the envelope plot and worded in internal plan language; no control explained
// itself; typing a z value scrolled the view away; and every long-running job
// was invisible. The tests below pin the four fixes.

const APERTURE_PLANE_FIXTURE: AperturePlaneResult[] = [
  {
    componentId: "L1",
    surfaceIndex: 0,
    plane: "surface",
    zMm: 100,
    refractiveIndex: 1,
    apertureRadiusMm: 5,
    radiusXmm: 4,
    radiusYmm: 4,
    marginModel: 1.25,
    marginLower: 0.88,
    status: "risk",
  },
  {
    componentId: "L1",
    surfaceIndex: 1,
    plane: "exit",
    zMm: 104,
    refractiveIndex: 1,
    apertureRadiusMm: 5,
    radiusXmm: 3,
    radiusYmm: 3,
    marginModel: 1.7,
    marginLower: 1.4,
    status: "clear",
  },
];

function envelopeFixture(): MeasuredEnvelopeResult {
  return {
    nominal: {},
    bands: null,
    draws: {
      sourceValid: 2048,
      boundaryTruncated: 0,
      sourceInvalid: 0,
      clippedPerPlane: [
        { componentId: "L1", surfaceIndex: 0, clipped: 246, risk: 0.12, survivors: 1802 },
        { componentId: "L1", surfaceIndex: 1, clipped: 0, risk: 0.04, survivors: 2048 },
      ],
    },
    propagationStatus: "modeled",
    clippingRisk: 0.12,
    warnings: [],
  } as unknown as MeasuredEnvelopeResult;
}

/** A caustic state complete enough for renderCausticTab to draw every card. */
function fullCausticState(): CausticTabState {
  const axis = { fitStatus: "ready", w0Mm: 0.05, z0Mm: 0, m2: 1.3, zRMm: 6, reasons: [] };
  return {
    ...initialCausticTabState(),
    rows: [
      { id: "src:0", sourceFileId: "src", fileName: "stack.tif", pageIndex: 0, zMm: "10", groupId: "g", included: true },
      {
        id: "src:1",
        sourceFileId: "src",
        fileName: "stack.tif",
        pageIndex: 1,
        zMm: "",
        groupId: "",
        included: true,
        derivedZMm: "12",
      },
    ],
    files: [{ sourceFileId: "src", fileName: "stack.tif", pageCount: 2, omeKind: "derived", warnings: [], loaded: true }],
    observations: {
      "src:0": {
        frameId: "src:0",
        zMm: 10,
        planeStatus: "usable",
        planeReasons: [],
        warnings: [],
        widths: { d4SigmaXmm: 0.2, d4SigmaYmm: 0.2, wxMm: 0.1, wyMm: 0.1, sxMm2: 0.01, syMm2: 0.01 },
        roi: {
          rect: { x0: 8, y0: 8, width: 80, height: 80 },
          source: "suggested-union",
          coverageSigmaX: 4,
          coverageSigmaY: 4,
          clampedX: false,
          clampedY: false,
          unionComponentCount: 1,
        },
        lab: {
          frame: "beamline-xy",
          centroidXmm: 0.345,
          centroidYmm: 0.138,
          covXxMm2: 0.0025,
          covYyMm2: 0.000625,
          covXyMm2: 0,
        },
        resolution: { sigmaPxX: 10, sigmaPxY: 5, sigmaMinorPx: 5 },
        calibration: { pixelPitchUmX: 3.45, pixelPitchUmY: 3.45 },
        mapping: { swapXY: false, flipX: false, flipY: false, offsetXmm: 0, offsetYmm: 0, confirmed: true },
        background: { method: "auto", requestedMethod: "auto", degraded: false },
        noise: {
          sigmaBCounts: 1.2,
          scaleSource: "mad",
          available: true,
          mcRealizations: 64,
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
          convergenceX: [{ expansion: 1.2, deltaMm2: 0, nullQ95Mm2: 0, passed: true }],
          convergenceY: [{ expansion: 1.2, deltaMm2: 0, nullQ95Mm2: 0, passed: true }],
          ringSignalCounts: 0,
          ringNullQ99Counts: 0,
          ringFarSignalCounts: 0,
          ringFarNullQ99Counts: 0,
          ringFarClamped: false,
          outerExcess: false,
          variants: [],
        },
      } as unknown as CausticFrameObservation,
    },
    viewerOpen: true,
    viewerRowId: "src:0",
    groups: [
      {
        groupId: "g",
        zMm: 10,
        planeStatus: "usable",
        s: { x: { valueMm2: 0.01, varianceMm4: 0 }, y: { valueMm2: 0.01, varianceMm4: 0 } },
      } as unknown as CausticPlaneGroup,
    ],
    fit: {
      fingerprint: "fp",
      wavelengthUm: 1.064,
      includedGroupIds: ["g"],
      warnings: [],
      x: { ...axis },
      y: { ...axis },
    } as unknown as CausticCampaignFit,
    ensemble: {
      digest: "d",
      uncertaintyStatus: "complete",
      nDraws: 2048,
      validCount: 2048,
      invalidCount: 0,
      boundaryCountX: 0,
      boundaryCountY: 0,
      reasons: [],
      sources: { quantified: [], unquantified: [] },
    } as unknown as MeasuredSourceEnsemble,
    selectedRowId: "src:0",
    progress: { phase: "observe", done: 12, total: 36, label: "stack.tif - Page 12", startedAt: 1_000 },
  };
}

/** The info keys rendered by the measurement-train card (setup mode "train"). */
const CAUSTIC_TRAIN_INFO_KEYS = [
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
] as const;

const TRAIN_INFO_FIXTURE: MeasurementTrainResultViewmodel = {
  measured: {
    x: { w0Mm: 0.0084, d4sigmaMm: 0.0168, z0Mm: 25, m2: 1.1 },
    y: { w0Mm: 0.0084, d4sigmaMm: 0.0168, z0Mm: 25, m2: 1.1 },
  },
  recovered: {
    x: { w0Mm: 1, d4sigmaMm: 2, z0Mm: 0, m2: 1.1 },
    y: { w0Mm: 1, d4sigmaMm: 2, z0Mm: 0, m2: 1.1 },
  },
  adopted: false,
  adoptableAsSource: true,
  stage: "warning",
  uncertaintyStatus: "review",
  reviewConfirmed: false,
  declarations: { ...INITIAL_RECOVERY_DECLARATION_DRAFT },
  contract: { origin: "fresh", archive: "none" },
  repeats: [{ groupId: "plane-a", zMm: 25, usableCount: 6, distinctCount: 5, required: 6 }],
  offerDeclareAgain: true,
};

function countOccurrences(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1;
}

test("1C-G/2: every caustic info key has an EN and a DE text and appears exactly once in its view", () => {
  const en = strings("en");
  const de = strings("de");
  for (const key of CAUSTIC_INFO_KEYS) {
    assert.equal(typeof en.causticInfo[key], "string", `EN ${key}`);
    assert.equal(typeof de.causticInfo[key], "string", `DE ${key}`);
    assert.ok(en.causticInfo[key].trim().length > 20, `EN ${key} is not a real sentence`);
    assert.ok(de.causticInfo[key].trim().length > 20, `DE ${key} is not a real sentence`);
    // A DE entry that equals its EN entry is an untranslated copy, not a
    // translation - the whole point of the pair.
    assert.notEqual(de.causticInfo[key], en.causticInfo[key], `DE ${key} is the EN text`);
  }

  const saved = { ...S.caustic };
  // One more single image whose z suggestion comes from its file name, so the
  // "nameZ" glyph of the legend is in the view as well.
  const full = fullCausticState();
  S.caustic = {
    ...full,
    files: [
      ...full.files,
      { sourceFileId: "img", fileName: "z-2mm.png", pageCount: 1, omeKind: "absent", warnings: [], loaded: true },
    ],
    rows: [
      ...full.rows,
      {
        id: "img:0",
        sourceFileId: "img",
        fileName: "z-2mm.png",
        pageIndex: 0,
        zMm: "",
        groupId: "",
        included: true,
        derivedZMm: "-2",
      },
    ],
  };
  const html = renderCausticTab(en, 25_000);
  const apertureHtml = renderAperturePlanesTable(en, APERTURE_PLANE_FIXTURE, envelopeFixture());
  const apertureKeys = new Set<string>(CAUSTIC_APERTURE_INFO_KEYS);
  // The measurement-train keys live on the train card (setup mode "train").
  const trainKeys = new Set<string>(CAUSTIC_TRAIN_INFO_KEYS);
  const trainHtml = renderMeasurementTrainCard(en, initialMeasurementTrainDraft(), TRAIN_INFO_FIXTURE);
  for (const key of CAUSTIC_INFO_KEYS) {
    const target = apertureKeys.has(key) ? apertureHtml : trainKeys.has(key) ? trainHtml : html;
    assert.equal(countOccurrences(target, `data-info="${key}"`), 1, `icon for ${key}`);
  }
  // The glyph is reachable by keyboard and carries the text for a screen
  // reader, because the panel itself is display:none until hover/focus.
  assert.match(html, /class="mf-info-glyph" tabindex="0" role="img" data-info="wavelength" aria-label="The laser wavelength/);
  S.caustic = saved;
});

test("1C-G/2: the German caustic info texts carry real umlauts, no transliterations", () => {
  const de = strings("de");
  const transliterations = /(Bestaetigung|bestaetig\w*|ungegated|ausserhalb|fuer|koenn\w*|muess\w*|waehl\w*|pruef\w*|Aenderung|Groesse|gemaess|ueber\w*|Ueber\w*)/;
  let withUmlaut = 0;
  for (const key of CAUSTIC_INFO_KEYS) {
    const line = de.causticInfo[key];
    assert.doesNotMatch(line, transliterations, `transliteration in ${key}: "${line}"`);
    if (/[äöüÄÖÜß]/.test(line)) withUmlaut += 1;
  }
  assert.ok(withUmlaut >= 10, `only ${withUmlaut} German info texts carry an umlaut`);
});

test("1C-G/1: the aperture panel is a collapsed result card with a summary and the user-facing description", () => {
  const T = strings("en");
  const saved = { ...S.caustic };
  S.caustic = { ...initialCausticTabState(), aperturePanelOpen: false };
  const collapsed = renderAperturePlanesTable(T, APERTURE_PLANE_FIXTURE, envelopeFixture());
  // Collapsed by default: the table markup exists but the body is hidden.
  assert.match(collapsed, /<div class="caustic-aperture-body" hidden>/);
  assert.match(collapsed, /aria-expanded="false"/);
  // Summary: plane count, propagation status, worst per-plane risk in percent.
  assert.match(collapsed, /2 planes . Propagation: modeled . max\. risk 12\s%/);
  const collapsedDe = renderAperturePlanesTable(strings("de"), APERTURE_PLANE_FIXTURE, envelopeFixture());
  assert.match(collapsedDe, /Ausbreitung: modelliert/);
  assert.match(collapsedDe, /data-status="risk"/);
  assert.match(collapsedDe, />Risiko</);
  assert.match(collapsedDe, /data-status="clear"/);
  assert.match(collapsedDe, />frei</);
  // The internal plan wording the operator saw is gone, the user sentence is in.
  assert.doesNotMatch(collapsed, /Status colours match/);
  assert.doesNotMatch(collapsed, /no power fraction is claimed/);
  assert.match(collapsed, /Beam radius at each aperture plane with the margins m_model \(model\) and m_lower \(lower band edge\)/);
  assert.match(strings("de").causticApertureHint, /^Strahlradius je Aperturebene mit Margen m_model \(Modell\) und m_lower \(untere Bandgrenze\)/);

  S.caustic = { ...initialCausticTabState(), aperturePanelOpen: true };
  const open = renderAperturePlanesTable(T, APERTURE_PLANE_FIXTURE, envelopeFixture());
  assert.match(open, /<div class="caustic-aperture-body">/);
  assert.match(open, /aria-expanded="true"/);
  assert.match(open, /L1 · surface/);
  assert.match(open, /caustic-aperture-table/);
  // Status colours themselves are unchanged (amber for risk).
  assert.match(open, /#F2B33D/);
  S.caustic = saved;

  assert.equal(maxClippingRisk(envelopeFixture()), 0.12);
  assert.equal(maxClippingRisk(null), null);
});

test("fit tiles show w0 in µm with 4 significant figures", () => {
  const saved = { ...S.caustic };
  const lang = S.lang;
  S.caustic = fullCausticState();
  S.lang = "en";
  const en = renderCausticTab(strings("en"));
  assert.match(en, />50\sµm</);
  assert.doesNotMatch(en, /tile-label">w0<\/div><div class="tile-value">0\.05 mm/);
  S.caustic = {
    ...fullCausticState(),
    fit: {
      ...fullCausticState().fit!,
      x: { ...fullCausticState().fit!.x, w0Mm: 0.06008 },
    },
  };
  S.lang = "de";
  const de = renderCausticTab(strings("de"));
  assert.match(de, /60,08\sµm/);
  S.lang = lang;
  S.caustic = saved;
});

test("1C-G/1: the aperture panel only exists while a measured moment source is active", () => {
  const base = {
    schemaVersion: "1",
    beam: { kind: "gaussian", wavelengthUm: 1.064, waistRadiusMm: 0.5, waistPositionMm: 0 },
    beamline: [],
  } as unknown as ModeForgeProject;
  assert.equal(measuredMomentSourceActive(base), false);

  const provenance = { fitFingerprint: "fit-1", ensembleDigest: "d", adoptedAt: "2026-01-01T00:00:00.000Z" };
  const momentNoProvenance = {
    ...base,
    beam: { kind: "moment", wavelengthUm: 1.064, d4SigmaDiameterXmm: 1, waistPositionXmm: 0, m2x: 1.2 },
  } as unknown as ModeForgeProject;
  assert.equal(measuredMomentSourceActive(momentNoProvenance), false);

  const momentNoSource = {
    ...momentNoProvenance,
    beam: { ...(momentNoProvenance.beam as object), provenance },
  } as unknown as ModeForgeProject;
  assert.equal(measuredMomentSourceActive(momentNoSource), false, "provenance without a stored measured source is not active");

  const active = {
    ...momentNoSource,
    measuredSource: { schemaVersion: "1", ensemble: {}, campaign: {} },
  } as unknown as ModeForgeProject;
  assert.equal(measuredMomentSourceActive(active), true);
});

test("1C-G/3: viewRestorePlan clamps into the new layout and drops containers that are gone", () => {
  const before: ScrollMetrics[] = [
    { key: "window", top: 0, left: 0, maxTop: 0, maxLeft: 0 },
    { key: ".caustic-table-wrap#0", top: 1110, left: 0, maxTop: 1400, maxLeft: 0 },
    { key: ".wb-center#0", top: 240, left: 0, maxTop: 900, maxLeft: 0 },
    { key: ".beamline-chip-strip#0", top: 0, left: 120, maxTop: 0, maxLeft: 400 },
  ];
  const snapshot = captureViewSnapshot(before, { selector: '[data-k="causticZ-src:0"]', selectionStart: 3, selectionEnd: 3 });
  assert.deepEqual(
    snapshot.scroll.map((entry) => entry.key),
    ["window", ".caustic-table-wrap#0", ".wb-center#0", ".beamline-chip-strip#0"],
  );

  // Same layout: every offset comes back untouched - this is the case that was
  // broken, because the table box was not in the old selector list at all.
  const identical = viewRestorePlan(snapshot, before);
  assert.deepEqual(identical.scroll, snapshot.scroll);
  assert.equal(identical.focus?.selector, '[data-k="causticZ-src:0"]');
  assert.equal(identical.focus?.selectionStart, 3);

  // Shorter table, and the component strip is gone with its tab.
  const after: ScrollMetrics[] = [
    { key: "window", top: 0, left: 0, maxTop: 0, maxLeft: 0 },
    { key: ".caustic-table-wrap#0", top: 0, left: 0, maxTop: 300, maxLeft: 0 },
    { key: ".wb-center#0", top: 0, left: 0, maxTop: 900, maxLeft: 0 },
  ];
  const plan = viewRestorePlan(snapshot, after);
  assert.deepEqual(plan.scroll, [
    { key: "window", top: 0, left: 0 },
    { key: ".caustic-table-wrap#0", top: 300, left: 0 },
    { key: ".wb-center#0", top: 240, left: 0 },
  ]);
});

test("1C-G/3: rAF restore does not move caret; two consecutive sync plans keep caret at end", () => {
  const scroll: ScrollMetrics[] = [
    { key: "window", top: 0, left: 0, maxTop: 0, maxLeft: 0 },
    { key: ".wb-center#0", top: 40, left: 0, maxTop: 900, maxLeft: 0 },
  ];
  const caretAtEnd = {
    selector: '[data-k="imgResidualManualScale"]',
    selectionStart: 2,
    selectionEnd: 2,
  };
  const first = captureViewSnapshot(scroll, caretAtEnd);
  const sync1 = viewRestorePlanForPass(first, scroll, "sync");
  assert.equal(sync1.focus?.selector, '[data-k="imgResidualManualScale"]');
  assert.equal(sync1.focus?.selectionStart, 2);
  assert.equal(sync1.focus?.selectionEnd, 2);
  assert.deepEqual(sync1.scroll, first.scroll);
  const raf1 = viewRestorePlanForPass(first, scroll, "raf");
  assert.equal(raf1.focus, null, "rAF pass must not rewrite caret");
  assert.deepEqual(raf1.scroll, first.scroll);

  // Second render still sees caret at end (as after a correct sync restore).
  const second = captureViewSnapshot(scroll, {
    selector: '[data-k="imgResidualManualScale"]',
    selectionStart: 2,
    selectionEnd: 2,
  });
  const sync2 = viewRestorePlanForPass(second, scroll, "sync");
  assert.equal(sync2.focus?.selectionStart, 2);
  assert.equal(sync2.focus?.selectionEnd, 2);
  assert.equal(viewRestorePlanForPass(second, scroll, "raf").focus, null);

  // skipScrollRestoreOnce captures an empty scroll list; the sync pass must
  // still hand the caret through so the skip never affects caret restore.
  const skippedScroll = captureViewSnapshot([], caretAtEnd);
  const skippedSync = viewRestorePlanForPass(skippedScroll, scroll, "sync");
  assert.deepEqual(skippedSync.scroll, []);
  assert.equal(skippedSync.focus?.selectionStart, 2);
  assert.equal(viewRestorePlanForPass(skippedScroll, scroll, "raf").focus, null);
});

test("1C-G/3: focusSelectorFor addresses a field by data-k and a button by act plus payload", () => {
  const id = (value: string): string => value;
  assert.equal(focusSelectorFor({ k: "causticZ-src:0" }, id), '[data-k="causticZ-src:0"]');
  assert.equal(focusSelectorFor({ k: "causticZ-src:0", act: "caustic-observe" }, id), '[data-k="causticZ-src:0"]');
  assert.equal(focusSelectorFor({ act: "caustic-select-row", arg: "src:1" }, id), '[data-act="caustic-select-row"][data-arg="src:1"]');
  assert.equal(focusSelectorFor({ act: "bg-rect-del", i: "2" }, id), '[data-act="bg-rect-del"][data-i="2"]');
  assert.equal(focusSelectorFor({}, id), null);
  assert.equal(focusSelectorFor({ k: "" }, id), null);
  // The escape hook is the caller's: CSS.escape in the browser, identity here.
  assert.equal(focusSelectorFor({ k: "a:b" }, (value) => value.replace(":", "\\:")), '[data-k="a\\:b"]');
});

test("1C-G/4: the observe progress is determinate and estimates the remaining time from the finished frames", () => {
  const T = strings("en");
  const progress: CausticProgress = { phase: "observe", done: 12, total: 36, label: "stack.tif - Page 12", startedAt: 1_000 };
  // 12 of 36 frames in 12 s -> 1 s per frame -> 24 s left.
  assert.equal(estimateRemainingMs(progress, 13_000), 24_000);
  assert.equal(progressFraction(progress), 12 / 36);
  // Nothing finished yet, or nothing countable: no estimate instead of a guess.
  assert.equal(estimateRemainingMs({ ...progress, done: 0 }, 13_000), null);
  assert.equal(estimateRemainingMs({ ...progress, done: 36 }, 13_000), null);
  assert.equal(estimateRemainingMs({ ...progress, total: 0 }, 13_000), null);
  assert.equal(progressFraction({ ...progress, total: 0 }), 0);

  const html = renderCausticProgress(T, progress, 13_000, { showInfo: true });
  assert.doesNotMatch(html, /is-indeterminate/);
  assert.match(html, /width: 33\.3%/);
  assert.match(html, /12\/36 frames/);
  assert.match(html, /stack\.tif - Page 12/);
  assert.match(html, /12 s elapsed . 24 s remaining/);
  assert.match(html, /data-act="caustic-abort"[^>]*>Cancel</);
  assert.match(html, /data-info="progress"/);

  const de = renderCausticProgress(strings("de"), progress, 13_000);
  assert.match(de, /Frames werden beobachtet/);
  assert.match(de, /12 s verstrichen . 24 s Rest/);
  assert.match(de, />Abbrechen</);
});

test("1C-G/4: fit, propagation and bundle work render an indeterminate bar that names the phase only", () => {
  const T = strings("en");
  for (const [phase, label, expected] of [
    ["fit", "", "Fitting the campaign"],
    ["propagate", "", "Propagating the envelope"],
    ["bundle", "writing the archive", "Bundle"],
    ["preflight", "stack.tif", "Reading frame tables"],
  ] as const) {
    const html = renderCausticProgress(T, { phase, done: 0, total: 0, label, startedAt: 0 }, 4_000);
    assert.match(html, /class="caustic-progress is-indeterminate"/, phase);
    assert.match(html, new RegExp(`data-progress="${phase}"`), phase);
    assert.match(html, new RegExp(expected), phase);
    assert.match(html, /working/, phase);
    // No invented percentage anywhere in an indeterminate bar.
    assert.doesNotMatch(html, /remaining/, phase);
    if (label !== "") assert.match(html, new RegExp(label.replace(".", "\\.")), phase);
  }
  assert.equal(formatProgressDuration(4_000), "4 s");
  assert.equal(formatProgressDuration(65_000), "1:05 min");
  assert.equal(formatProgressDuration(3_725_000), "1:02 h");
  assert.equal(formatProgressDuration(-1), "—");
});

test("1C-G/4: the caustic tab renders the progress block and drops the bare 'Working' note while it does", () => {
  const T = strings("en");
  const saved = { ...S.caustic };
  S.caustic = { ...fullCausticState(), busy: true, phase: "observe" };
  const withProgress = renderCausticTab(T, 13_000);
  assert.match(withProgress, /class="caustic-progress"/);
  assert.doesNotMatch(withProgress, /Working \(observe\)/);

  S.caustic = { ...fullCausticState(), busy: true, phase: "observe", progress: null };
  const withoutProgress = renderCausticTab(T, 13_000);
  assert.doesNotMatch(withoutProgress, /class="caustic-progress"/);
  assert.match(withoutProgress, /Working \(observe\)/);
  S.caustic = saved;
});

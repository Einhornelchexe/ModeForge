// ---------------------------------------------------------------------------
// Stage 5c, lane I2: the fresh path C1 through the shipping main.ts regions.
//
// The campaign is the shipped example - its archived fit and ensemble, the
// plane aggregates the fit consumed and the raw frames it aggregated, fitted
// under the recorded calibration - and the project starts WITHOUT a
// `sourceRecovery`. Everything after that runs the production code loaded by
// the campaign transition harness: the three declaration controls and the
// review checkbox through the card's change handler (R09.3), the diagnosis
// (R07.2) with the contract the package prepares (R07.1), the adoption (R08.2),
// "declare again" (the `actions` entry), the export (R13) and the import
// (R14-R16). No release, count or verdict is computed in this file.
//
// 5-E1: declarations -> diagnosis -> review -> existing hook -> source ->
//       project and bundle round trip, in English and in German.
// 5-E2: axes unconfirmed, dependence unspecified and confirmation off each
//       block on their own; the axes hand-over of main.ts is pinned.
// 5-E5: a matching archive wins without images, a foreign one is not reused,
//       a damaged one is refused without fallback, "declare again" clears
//       result and confirmation, and an export before the first adoption
//       keeps the complete fit order.
// I1:   a refit replaces the fit order (the declarations stay), the export
//       carries it, the import restores it.
// ---------------------------------------------------------------------------

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import {
  checkRecoveredBeamBinding,
  parseProjectJson,
  readCausticBundle,
  renderRecoveryReason,
  serializeProject,
  type MeasuredSourceProjectSection,
  type ModeForgeProject,
  type PreservedFitOrder,
} from "../../packages/api/src/index.ts";
import { strings } from "../../apps/web/src/i18n.ts";
import {
  INITIAL_RECOVERY_DECLARATION_DRAFT,
  RECOVERY_DECLARATION_ACTS,
  initialMeasurementTrainDraft,
  type MeasurementTrainFormDraft,
  type RecoveryDeclarationDraft,
} from "../../apps/web/src/measurement-train-form.ts";
import { BUNDLE_FIT_ORDER_KEY } from "../../apps/web/src/state.ts";
import { S } from "../../apps/web/src/store.ts";
import { renderMeasurementTrainCard } from "../../apps/web/src/views/measurement-train.ts";
import { ARCHIVE_CALIBRATION, recoveryEvidenceSample } from "./recovery-evidence-fixture.ts";
import { loadCampaignTransitionHarness, type MarkedWorkerRequest } from "./campaign-transition-harness.ts";

const harness = await loadCampaignTransitionHarness();

type Lang = "en" | "de";

const DECLARED: RecoveryDeclarationDraft = {
  axesDecoupledDeclared: true,
  geometryDependence: "independent",
  measurementIndependenceConfirmed: true,
};

/** The shipped example project: measured moment source, no recovery record. */
function exampleProject(): ModeForgeProject {
  const parsed = parseProjectJson(readFileSync(join(process.cwd(), "examples/measured-source.modeforge.json"), "utf8"));
  if (!parsed.ok) throw new Error(`the measured example no longer parses: ${parsed.errors.join("; ")}`);
  return parsed.value;
}

/** The fit order the example campaign was fitted from: its raw frames under the recorded calibration. */
function exampleFitOrder(measured: MeasuredSourceProjectSection): PreservedFitOrder {
  const sample = recoveryEvidenceSample();
  return {
    schemaVersion: "1",
    wavelengthUm: measured.campaign.wavelengthUm,
    zRefMm: measured.campaign.zRefMm,
    groups: structuredClone(sample.frameGroups),
    source: measured.campaign.source,
    fitWeighting: "ols",
    calibration: structuredClone(ARCHIVE_CALIBRATION),
    ensembleDraws: measured.ensemble.nDraws,
  } as unknown as PreservedFitOrder;
}

/** The thin-lens train an operator states for the example campaign: f 50 mm, L 100 mm, fixed tolerances. */
function operatorDraft(): MeasurementTrainFormDraft {
  return {
    ...initialMeasurementTrainDraft(),
    focalLengthMm: "50",
    focalLengthUncertaintyKind: "fixed",
    apertureRadiusMm: "25",
    sourceToEntryMm: "100",
    entryZmm: "0",
    entryZUncertaintyKind: "fixed",
  };
}

/**
 * The example campaign on the train card as a fresh session holds it after its
 * own fit: fit, ensemble, the aggregates and the fit order - and, unless a test
 * says otherwise, a project without any recovery record.
 */
function freshCampaign(lang: Lang, options: { project?: ModeForgeProject; withOrder?: boolean } = {}): MeasuredSourceProjectSection {
  harness.reset();
  S.lang = lang;
  const project = options.project ?? exampleProject();
  if (options.project === undefined) assert.equal(project.sourceRecovery, undefined, "the example must start without a recovery record");
  S.project = project;
  const measured = project.measuredSource as MeasuredSourceProjectSection;
  const withOrder = options.withOrder ?? true;
  S.caustic = {
    ...S.caustic,
    fit: measured.campaign,
    ensemble: measured.ensemble,
    groups: withOrder ? structuredClone(recoveryEvidenceSample().nominalGroups) : [],
    fitOrder: withOrder ? exampleFitOrder(measured) : null,
    trainDraft: operatorDraft(),
    setupMode: "train",
  };
  return measured;
}

/** The three declaration controls, committed as the browser commits them (a change event each). */
function declare(draft: RecoveryDeclarationDraft): void {
  harness.bridge.trainControl(RECOVERY_DECLARATION_ACTS.axes, "on", { checked: draft.axesDecoupledDeclared });
  harness.bridge.trainControl(RECOVERY_DECLARATION_ACTS.geometryDependence, draft.geometryDependence, { checked: true });
  harness.bridge.trainControl(RECOVERY_DECLARATION_ACTS.measurementIndependence, "on", {
    checked: draft.measurementIndependenceConfirmed,
  });
}

/** The existing review checkbox, through the card's change handler. */
function tickReview(checked = true): void {
  harness.bridge.trainControl("caustic-train-review-confirm", "on", { checked });
}

function reasons(): string[] {
  return [...(S.caustic.trainEligibility?.reasons ?? [])];
}

function settle(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

function arrayBufferOf(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

/** The export's bytes through the browser save picker the harness lets a test install. */
async function exportedBundle(): Promise<Uint8Array> {
  const written: Uint8Array[] = [];
  harness.browser.window.showSaveFilePicker = async () => ({
    createWritable: async () => ({
      write: async (data: ArrayBuffer) => {
        written.push(new Uint8Array(data.slice(0)));
      },
      close: async () => {},
    }),
  });
  await harness.bridge.exportCausticBundle();
  assert.equal(written.length, 1, `the export saved nothing; errs: ${JSON.stringify(S.caustic.errs)}`);
  return written[0];
}

/** The shipping bundle import of `bytes` into a fresh session in `lang`. */
async function importedInto(lang: Lang, bytes: Uint8Array): Promise<void> {
  harness.reset();
  S.lang = lang;
  await harness.bridge.importCausticBundleFile({
    name: "campaign.mfbundle",
    size: bytes.length,
    lastModified: 1,
    arrayBuffer: async () => arrayBufferOf(bytes),
  });
}

/** The fresh path up to the adopted source; returns the project that holds it. */
function adoptedFreshSource(lang: Lang): ModeForgeProject {
  freshCampaign(lang);
  declare(DECLARED);
  tickReview();
  harness.bridge.adoptRecoveredSourceFromCard();
  const record = S.project.sourceRecovery as { recovered?: { status?: string } } | undefined;
  assert.equal(record?.recovered?.status, "calculated", `the fresh adoption wrote no calculated record (positive control); errs: ${JSON.stringify(S.caustic.errs)}`);
  return S.project;
}

/** A copy of an archived record with one change made by `edit`. */
function recordVariant(project: ModeForgeProject, edit: (record: Record<string, any>) => void): ModeForgeProject {
  const record = structuredClone(project.sourceRecovery) as Record<string, any>;
  edit(record);
  return { ...project, sourceRecovery: record } as ModeForgeProject;
}

// ---------------------------------------------------------------------------
// 5-E1
// ---------------------------------------------------------------------------

test("5-E1 EN/DE: declarations -> diagnosis -> review -> existing hook -> source -> project and bundle round trip", async () => {
  const hookText = {
    en: "I acknowledge the displayed assumptions and limitations for this source adoption.",
    de: "Ich bestätige die angezeigten Annahmen und Grenzen für diese Quellenübernahme.",
  } as const;
  for (const lang of ["en", "de"] as const) {
    const T = strings(lang);
    const measured = freshCampaign(lang);
    const order = S.caustic.fitOrder;
    harness.bridge.runTrainDiagnosis();

    // Without declarations the fresh path is stuck: a diagnosis, never a source.
    const stuck = S.caustic.trainResult;
    assert.ok(stuck !== null, `${lang}: no diagnosis for the fresh campaign (positive control); errs: ${JSON.stringify(S.caustic.errs)}`);
    assert.deepEqual(stuck.contract, { origin: "fresh", archive: "none" }, `${lang}: without a record the contract is fresh`);
    assert.deepEqual(stuck.declarations, { ...INITIAL_RECOVERY_DECLARATION_DRAFT }, `${lang}: the card starts unconfirmed`);
    assert.equal(stuck.repeats?.length, recoveryEvidenceSample().nominalGroups.length, `${lang}: one repeat line per plane of the package's report`);
    assert.equal(stuck.adoptableAsSource, false, `${lang}: an undeclared fresh path must not offer a source`);
    assert.ok(reasons().includes("model-unconfirmed"), `${lang}: the unconfirmed axes did not reach the model gate`);
    harness.bridge.adoptRecoveredSourceFromCard();
    assert.equal(S.project.sourceRecovery, undefined, `${lang}: an undeclared fresh path wrote a record`);

    // The three statements, each through its own control.
    declare(DECLARED);
    const review = S.caustic.trainResult;
    assert.ok(review !== null, `${lang}: the declarations produced no diagnosis`);
    assert.deepEqual(S.caustic.declarationDraft, DECLARED, `${lang}: the controls did not reach the draft`);
    assert.deepEqual(review.declarations, DECLARED, `${lang}: the card does not show the declarations made`);
    assert.deepEqual(S.caustic.trainEligibility, { allowed: true, reasons: ["model-review"] }, `${lang}: the declared fresh path is not a review case`);
    assert.equal(review.adoptableAsSource, true, `${lang}: the review case must stay adoptable`);
    assert.equal(review.reviewConfirmed, false, `${lang}: a new diagnosis arrives unconfirmed`);
    // The card the operator sees: the existing hook, once, with the plan wording, and a shut source button.
    const sourceButton = (html: string): string => html.match(/<button[^>]*data-act="caustic-train-adopt-source"[^>]*>/)?.[0] ?? "";
    const card = renderMeasurementTrainCard(T, S.caustic.trainDraft, review);
    assert.equal(card.split('data-act="caustic-train-review-confirm"').length - 1, 1, `${lang}: the existing hook is not on the card once`);
    assert.equal(card.split(hookText[lang]).length - 1, 1, `${lang}: the existing hook carries the plan wording, once`);
    assert.ok(card.includes(T.trainDeclAxesStatement), `${lang}: the card shows the axes declaration`);
    assert.match(sourceButton(card), /\sdisabled/, `${lang}: the source button is open before the review`);

    // Not yet confirmed: the gate refuses by name and writes nothing.
    harness.bridge.adoptRecoveredSourceFromCard();
    assert.equal(S.project.sourceRecovery, undefined, `${lang}: an unconfirmed review case wrote a record`);
    assert.deepEqual(S.caustic.errs, [T.trainSourceRefusedNote(review.blockedReason ?? "")], `${lang}: the refusal does not name the review`);
    const errsBefore = S.caustic.errs;

    // The existing hook, then the source.
    tickReview();
    assert.equal(S.caustic.trainResult?.reviewConfirmed, true, `${lang}: the existing hook did not take the release`);
    const released = renderMeasurementTrainCard(T, S.caustic.trainDraft, S.caustic.trainResult);
    assert.doesNotMatch(sourceButton(released), /\sdisabled/, `${lang}: the confirmed review does not open the source button`);
    harness.bridge.adoptRecoveredSourceFromCard();
    assert.equal(S.caustic.errs, errsBefore, `${lang}: the confirmed adoption was refused: ${JSON.stringify(S.caustic.errs)}`);
    // `unknown` first: the assertion above narrowed the field to `undefined`.
    const record = S.project.sourceRecovery as unknown as {
      model: { axes: string; status: string };
      sampling: unknown;
      recovered: { status: string };
    };
    assert.equal(record.recovered.status, "calculated", `${lang}: the project holds no calculated record`);
    assert.equal(record.model.axes, "lab-decoupled", `${lang}: the record does not state the declared axes`);
    assert.deepEqual(
      record.sampling,
      { schemaVersion: "1", geometryDependence: "independent", measurementIndependenceConfirmed: true },
      `${lang}: the record does not state the declared sampling`,
    );
    assert.equal(S.project.beam.kind, "moment", `${lang}: no recovered beam in the project`);
    assert.equal(S.caustic.trainResult?.adopted, true, `${lang}: the adoption is not marked`);
    assert.equal(S.caustic.bundleNote, T.trainSourceAdoptedNote, `${lang}: the adoption note is missing`);
    assert.deepEqual(S.caustic.trainResult?.contract, { origin: "archive", archive: "reused" }, `${lang}: the written record is the archive now`);
    assert.equal(S.caustic.contractMode, "prefer-archive", `${lang}: the archive does not take precedence after the adoption`);
    assert.equal(harness.bridge.trainRecoveryCurrent(), true, `${lang}: the own adoption made its R foreign`);

    // Project round trip: the saved JSON reads back to the same record, and the beam binds to it.
    const reread = parseProjectJson(serializeProject(S.project));
    assert.ok(reread.ok, `${lang}: the adopted project does not read back: ${reread.ok ? "" : reread.errors.join("; ")}`);
    assert.deepEqual(reread.value.sourceRecovery, S.project.sourceRecovery, `${lang}: the record changed on the project round trip`);
    const bound = checkRecoveredBeamBinding(reread.value.beam, reread.value.sourceRecovery, reread.value.measuredSource);
    assert.ok(bound.ok, `${lang}: the re-read beam does not bind to its record`);

    // Bundle round trip into a fresh session: record, fit order and archived declarations come back.
    const adoptedRecord = S.project.sourceRecovery;
    const bytes = await exportedBundle();
    await importedInto(lang, bytes);
    assert.deepEqual(S.caustic.errs, [], `${lang}: the bundle import failed`);
    assert.deepEqual(S.project.sourceRecovery, adoptedRecord, `${lang}: the record changed on the bundle round trip`);
    assert.deepEqual(S.caustic.fitOrder, order, `${lang}: the fit order changed on the bundle round trip`);
    assert.equal(S.caustic.setupMode, "train", `${lang}: the bound train did not bring the card back`);
    assert.deepEqual(S.caustic.declarationDraft, { ...INITIAL_RECOVERY_DECLARATION_DRAFT }, `${lang}: an imported campaign starts with fresh declarations`);
    assert.deepEqual(S.caustic.trainResult?.contract, { origin: "archive", archive: "reused" }, `${lang}: the imported archive does not take precedence`);
    assert.deepEqual(S.caustic.trainResult?.declarations, DECLARED, `${lang}: the card does not show the archived declarations`);
    assert.equal(S.caustic.trainResult?.adoptableAsSource, true, `${lang}: the archived contract no longer releases after review`);
    assert.equal(measured.campaign.fingerprint, S.caustic.fit?.fingerprint, `${lang}: the imported fit is not the example's`);
  }
});

// ---------------------------------------------------------------------------
// 5-E2
// ---------------------------------------------------------------------------

test("5-E2: the complete declaration reaches the gate as declared (the axes hand-over is pinned)", () => {
  freshCampaign("en");
  declare(DECLARED);
  const held = S.caustic.lastTrainRecovery;
  assert.ok(held !== null, "no diagnosis for the complete declaration (positive control)");
  assert.equal(held.contract?.model.axes, "lab-decoupled", "the prepared contract does not carry the declared axes");
  assert.equal(held.identity?.axes, "lab-decoupled", "R does not name the axes that were handed over");
  assert.equal(held.contract?.model.status, "compatible-assumption", "the declared axes did not reach the model assessment");
  // The head job's own gate: declared axes on compatible evidence are a review case, not a model block.
  assert.ok(!reasons().includes("model-unconfirmed"), "the head job did not receive the declared axes");
  assert.deepEqual(S.caustic.trainEligibility, { allowed: true, reasons: ["model-review"] }, "the complete declaration does not reach review");
});

test("5-E2: axes unconfirmed, dependence unspecified and confirmation off each block the source on their own", () => {
  const T = strings("en");
  const gaps: { name: string; draft: RecoveryDeclarationDraft; reason: string; other: string }[] = [
    { name: "axes unconfirmed", draft: { ...DECLARED, axesDecoupledDeclared: false }, reason: "model-unconfirmed", other: "geometry-dependence-unknown" },
    { name: "dependence unspecified", draft: { ...DECLARED, geometryDependence: "unspecified" }, reason: "geometry-dependence-unknown", other: "model-unconfirmed" },
    {
      name: "measurement-error confirmation off",
      draft: { ...DECLARED, measurementIndependenceConfirmed: false },
      reason: "geometry-dependence-unknown",
      other: "model-unconfirmed",
    },
  ];
  for (const gap of gaps) {
    freshCampaign("en");
    declare(gap.draft);
    const held = S.caustic.lastTrainRecovery;
    assert.ok(held !== null, `${gap.name}: no diagnosis (positive control)`);
    // Transported individually: exactly this statement is missing in the contract the job got.
    assert.equal(held.contract?.model.axes, gap.draft.axesDecoupledDeclared ? "lab-decoupled" : "unconfirmed", `${gap.name}: axes`);
    assert.equal(held.contract?.sampling.geometryDependence, gap.draft.geometryDependence, `${gap.name}: dependence`);
    assert.equal(
      held.contract?.sampling.measurementIndependenceConfirmed,
      gap.draft.measurementIndependenceConfirmed,
      `${gap.name}: confirmation`,
    );
    assert.ok(reasons().includes(gap.reason), `${gap.name}: the gate does not name ${gap.reason}: ${reasons().join(", ")}`);
    assert.ok(!reasons().includes(gap.other), `${gap.name}: a statement that was made is reported missing: ${reasons().join(", ")}`);
    assert.equal(S.caustic.trainEligibility?.allowed, false, `${gap.name}: the source is released`);
    assert.equal(S.caustic.trainResult?.adoptableAsSource, false, `${gap.name}: the card offers the source`);
    assert.ok((S.caustic.trainResult?.blockedReason ?? "") !== "", `${gap.name}: the card names no reason`);

    // The existing hook lifts none of them, and the adoption writes nothing.
    tickReview();
    assert.equal(S.caustic.trainResult?.adoptableAsSource, false, `${gap.name}: the review hook lifted the block`);
    const before = S.project;
    const named = S.caustic.trainResult?.blockedReason ?? "";
    harness.bridge.adoptRecoveredSourceFromCard();
    assert.equal(S.project, before, `${gap.name}: a blocked source reached the project`);
    assert.deepEqual(S.caustic.errs, [T.trainSourceRefusedNote(named)], `${gap.name}: the refusal does not name the card's reasons`);
  }
});

test("5-E2: a declaration changed after the review makes the held diagnosis foreign; release and adoption go with it", () => {
  const T = strings("en");
  freshCampaign("en");
  declare(DECLARED);
  tickReview();
  const released = S.caustic.lastTrainRecovery;
  assert.equal(S.caustic.trainResult?.reviewConfirmed, true, "the release was not taken (positive control)");

  // Through the control: the result and its release go at once, a fresh diagnosis asks again.
  harness.bridge.trainControl(RECOVERY_DECLARATION_ACTS.measurementIndependence, "on", { checked: false });
  assert.notEqual(S.caustic.lastTrainRecovery, released, "the released diagnosis survived a changed declaration");
  assert.equal(S.caustic.trainResult?.reviewConfirmed, false, "the release survived a changed declaration");
  assert.equal(S.caustic.trainResult?.adoptableAsSource, false, "the changed declaration still offers the source");

  // Behind the card's back (no control, e.g. a restored state): R refuses the stale diagnosis by name.
  declare(DECLARED);
  tickReview();
  const stale = S.caustic.lastTrainRecovery;
  S.caustic = { ...S.caustic, declarationDraft: { ...DECLARED, geometryDependence: "unspecified" } };
  assert.equal(harness.bridge.trainRecoveryCurrent(), false, "a diagnosis of other declarations still counts as current");
  const before = S.project;
  harness.bridge.adoptRecoveredSourceFromCard();
  assert.equal(S.project, before, "a diagnosis of other declarations bought a source");
  assert.deepEqual(S.caustic.errs, [T.trainSourceRefusedNote(T.trainReason("recovery-foreign"))], "the refusal does not name the foreign diagnosis");
  assert.notEqual(S.caustic.lastTrainRecovery, stale, "the foreign diagnosis stayed on the card");
  assert.equal(S.caustic.lastTrainRecovery?.contract?.sampling.geometryDependence, "unspecified", "the fresh diagnosis does not hold the declarations on screen");
});

// ---------------------------------------------------------------------------
// Sol condition (e), web part: the measurement-plane button shows the verdict
// its handler enforces (main.ts recoveryViewmodel -> measuredAdoptable).
// ---------------------------------------------------------------------------

test("5c (Sol condition e): the measurement-plane button follows the gate - shut by the model block, open once declared, never moved by the release", () => {
  const measuredButton = (html: string): string => html.match(/<button[^>]*data-act="caustic-train-adopt-measured"[^>]*>/)?.[0] ?? "";
  for (const lang of ["en", "de"] as const) {
    const T = strings(lang);
    freshCampaign(lang);
    harness.bridge.runTrainDiagnosis();

    // Undeclared: model-unconfirmed is a model block, so the gate refuses the
    // measurement plane as well - and the button says so before any click.
    const undeclared = S.caustic.trainResult;
    assert.ok(undeclared !== null, `${lang}: no diagnosis for the fresh campaign (positive control); errs: ${JSON.stringify(S.caustic.errs)}`);
    assert.ok(reasons().includes("model-unconfirmed"), `${lang}: the premise needs the model block`);
    assert.equal(undeclared.measuredAdoptable, false, `${lang}: the viewmodel does not carry the gate's measured verdict`);
    const shut = renderMeasurementTrainCard(T, S.caustic.trainDraft, undeclared);
    assert.match(measuredButton(shut), /\sdisabled/, `${lang}: the model block leaves the measurement-plane button open`);
    // The handler stays the second guard: a click that reaches it anyway is refused by name and writes nothing.
    const before = S.project;
    harness.bridge.adoptMeasuredSourceFromCard();
    assert.equal(S.project, before, `${lang}: a refused measurement-plane adoption changed the project`);
    assert.deepEqual(S.caustic.errs, [T.trainSourceRefusedNote(undeclared.blockedReason ?? "")], `${lang}: the handler's refusal does not name the reasons`);

    // Declared: the model is a review case, no longer a block - the button opens
    // while the source still waits for its release, and the release does not move it.
    declare(DECLARED);
    assert.deepEqual(S.caustic.trainEligibility, { allowed: true, reasons: ["model-review"] }, `${lang}: the declared fresh path is not a review case`);
    assert.equal(S.caustic.trainResult?.measuredAdoptable, true, `${lang}: the declared model still shuts the measurement plane`);
    const open = renderMeasurementTrainCard(T, S.caustic.trainDraft, S.caustic.trainResult);
    assert.doesNotMatch(measuredButton(open), /\sdisabled/, `${lang}: the allowed measurement plane renders shut`);
    tickReview();
    assert.equal(S.caustic.trainResult?.reviewConfirmed, true, `${lang}: the release was not taken (positive control)`);
    assert.equal(S.caustic.trainResult?.measuredAdoptable, true, `${lang}: the release moved the measurement-plane verdict`);
  }
});

test("5c (Sol condition h): the declared campaign may be used at the measurement plane, and the later source adoption drops that notice", () => {
  const planeNotice = "CAUSTIC_SOURCE_AT_MEASUREMENT_PLANE";
  const noticeCodes = (): string[] => (S.caustic.trainResult?.recoveryWarnings ?? []).map((line) => line.code);
  for (const lang of ["en", "de"] as const) {
    const T = strings(lang);
    freshCampaign(lang);
    declare(DECLARED);
    tickReview();
    assert.equal(S.caustic.trainResult?.measuredAdoptable, true, `${lang}: the premise needs an allowed measurement plane`);
    const diagnosisNotices = noticeCodes();

    // Allowed now: the measured beam lands, and the card says where it stands.
    harness.bridge.adoptMeasuredSourceFromCard();
    assert.equal(S.caustic.bundleNote, T.trainMeasuredAdoptedNote, `${lang}: the measurement-plane adoption was refused: ${JSON.stringify(S.caustic.errs)}`);
    assert.equal(noticeCodes().filter((code) => code === planeNotice).length, 1, `${lang}: the measurement-plane notice is not on the card once`);
    assert.equal(S.project.sourceRecovery, undefined, `${lang}: a measurement-plane adoption wrote a recovery record`);

    // The released source replaces that beam; the notice about it goes with it.
    harness.bridge.adoptRecoveredSourceFromCard();
    const record = S.project.sourceRecovery as { recovered?: { status?: string } } | undefined;
    assert.equal(record?.recovered?.status, "calculated", `${lang}: the source adoption after the measured one wrote no record; errs: ${JSON.stringify(S.caustic.errs)}`);
    assert.equal(S.caustic.bundleNote, T.trainSourceAdoptedNote, `${lang}: the source adoption is not noted`);
    assert.ok(!noticeCodes().includes(planeNotice), `${lang}: the card still says the adopted source stands at the measurement plane`);
    assert.deepEqual(noticeCodes(), diagnosisNotices, `${lang}: the diagnosis's own notices did not stay`);
  }
});

// ---------------------------------------------------------------------------
// 5-E5
// ---------------------------------------------------------------------------

test("5-E5: a matching archive wins without images - and against a contradicting fresh draft", () => {
  const adopted = adoptedFreshSource("en");
  for (const withOrder of [false, true]) {
    const label = withOrder ? "with images and fit order" : "without images";
    freshCampaign("en", { project: adopted, withOrder });
    assert.deepEqual(S.caustic.declarationDraft, { ...INITIAL_RECOVERY_DECLARATION_DRAFT }, `${label}: the fresh draft contradicts the archive (premise)`);
    harness.bridge.runTrainDiagnosis();
    const view = S.caustic.trainResult;
    assert.deepEqual(view?.contract, { origin: "archive", archive: "reused" }, `${label}: the matching archive was not reused`);
    assert.deepEqual(view?.declarations, DECLARED, `${label}: the card shows the draft instead of the archived declarations`);
    assert.equal(S.caustic.lastTrainRecovery?.contract?.model.axes, "lab-decoupled", `${label}: the job was not handed the archived axes`);
    assert.deepEqual(S.caustic.trainEligibility, { allowed: true, reasons: ["model-review"] }, `${label}: the archived contract is no review case`);
    tickReview();
    const before = S.project;
    harness.bridge.adoptRecoveredSourceFromCard();
    assert.deepEqual(S.caustic.errs, [], `${label}: the archived contract was refused`);
    assert.notEqual(S.project, before, `${label}: nothing was adopted (positive control)`);
  }
});

test("5-E5: a foreign archive is not reused - named as a note beside a fresh contract, or refused without a fit order", () => {
  const adopted = adoptedFreshSource("en");
  const foreign = recordVariant(adopted, (record) => {
    record.inputIdentity.campaignFingerprint = "0".repeat(64);
  });
  const note = renderRecoveryReason("contract-archive-foreign", "en");

  freshCampaign("en", { project: foreign });
  harness.bridge.runTrainDiagnosis();
  assert.deepEqual(S.caustic.trainResult?.contract, { origin: "fresh", archive: "foreign" }, "the foreign archive was used");
  assert.deepEqual(S.caustic.trainResult?.contractNotes, [note], "the foreign archive is not named");
  assert.deepEqual(S.caustic.trainResult?.declarations, { ...INITIAL_RECOVERY_DECLARATION_DRAFT }, "the card does not show the fresh draft");
  assert.equal(S.caustic.lastTrainRecovery?.contract?.model.axes, "unconfirmed", "the foreign archive's axes reached the job");
  assert.equal(S.caustic.trainResult?.adoptableAsSource, false, "a foreign archive released the source");

  freshCampaign("en", { project: foreign, withOrder: false });
  harness.bridge.runTrainDiagnosis();
  assert.equal(S.caustic.trainResult?.contract, null, "a foreign archive without a fit order prepared a contract");
  assert.deepEqual(S.caustic.trainResult?.contractReasons, [note], "the refusal does not name the foreign archive");
  assert.equal(S.caustic.trainResult?.offerDeclareAgain, false, "without a fit order there is nothing to declare against");
  assert.ok(reasons().includes("sampling-declaration-missing"), "the job was handed a contract after all");
});

test("5-E5: a damaged archive is refused without fallback; 'declare again' replaces it explicitly", () => {
  const T = strings("en");
  const adopted = adoptedFreshSource("en");
  const damaged = recordVariant(adopted, (record) => {
    record.inputIdentity.measuredEnsembleDigest = "f".repeat(64);
  });
  freshCampaign("en", { project: damaged });
  // Complete declarations and a fit order are there - and must not cover the damage.
  declare(DECLARED);
  const view = S.caustic.trainResult;
  assert.equal(view?.contract, null, "a damaged archive was covered by the fresh declarations");
  assert.equal(view?.contractReasons?.length, 1, "the damage is not named once");
  assert.ok(
    (view?.contractReasons?.[0] ?? "").startsWith(`${renderRecoveryReason("contract-archive-damaged", "en")} (`),
    `the damage is not named with the validator's findings: ${JSON.stringify(view?.contractReasons)}`,
  );
  assert.equal(view?.offerDeclareAgain, true, "the way out is not offered");
  assert.equal(S.caustic.lastTrainRecovery?.contract, null, "the job was handed a contract");
  assert.ok(reasons().includes("sampling-declaration-missing"), "the diagnosis is not nominal-only");
  tickReview();
  const before = S.project;
  harness.bridge.adoptRecoveredSourceFromCard();
  assert.equal(S.project, before, "a damaged archive bought a source");

  // "Declare again": the archive is replaced explicitly, the declarations start over.
  harness.bridge.actions["caustic-train-declare-again"]("");
  assert.equal(S.caustic.contractMode, "replace-explicitly", "declare again did not switch the mode");
  assert.deepEqual(S.caustic.declarationDraft, { ...INITIAL_RECOVERY_DECLARATION_DRAFT }, "declare again kept the old statements");
  assert.deepEqual(S.caustic.trainResult?.contract, { origin: "fresh", archive: "replaced" }, "the explicit replacement did not prepare a fresh contract");
  declare(DECLARED);
  tickReview();
  harness.bridge.adoptRecoveredSourceFromCard();
  assert.deepEqual(S.caustic.errs, [], "the explicit replacement was refused");
  const record = S.project.sourceRecovery as { inputIdentity: { measuredEnsembleDigest: string }; recovered: { status: string } };
  assert.equal(record.recovered.status, "calculated", "the replacement wrote no record");
  assert.equal(record.inputIdentity.measuredEnsembleDigest, S.caustic.ensemble?.digest, "the damaged record is still in the project");
  assert.equal(S.caustic.contractMode, "prefer-archive", "the carried-out replacement still ignores the archive");
  assert.equal(S.caustic.bundleNote, T.trainSourceAdoptedNote);
});

test("5-E5: 'declare again' clears result and confirmation of an archived contract; the record stays until a new adoption", () => {
  const adopted = adoptedFreshSource("en");
  freshCampaign("en", { project: adopted });
  harness.bridge.runTrainDiagnosis();
  tickReview();
  const released = S.caustic.lastTrainRecovery;
  assert.equal(S.caustic.trainResult?.reviewConfirmed, true, "the release was not taken (positive control)");
  S.caustic = { ...S.caustic, trainResult: S.caustic.trainResult === null ? null : { ...S.caustic.trainResult, adopted: true } };

  harness.bridge.actions["caustic-train-declare-again"]("");
  assert.notEqual(S.caustic.lastTrainRecovery, released, "the archived diagnosis survived declare again");
  assert.equal(S.caustic.trainResult?.reviewConfirmed, false, "the release survived declare again");
  assert.equal(S.caustic.trainResult?.adopted, false, "the adoption mark survived declare again");
  assert.deepEqual(S.caustic.trainResult?.contract, { origin: "fresh", archive: "replaced" }, "declare again did not replace the archive");
  assert.deepEqual(S.caustic.trainResult?.declarations, { ...INITIAL_RECOVERY_DECLARATION_DRAFT }, "the card does not ask again");
  assert.equal(S.caustic.trainResult?.adoptableAsSource, false, "unconfirmed declarations offer the source");
  assert.equal(S.project, adopted, "declare again changed the project before any adoption");
});

test("5-E5/I1: an export before the first adoption keeps the complete fit order; the import restores it and the fresh path works", async () => {
  freshCampaign("en");
  const order = S.caustic.fitOrder;
  const fit = S.caustic.fit;
  const bytes = await exportedBundle();
  const member = (await readCausticBundle(bytes)).files.get("fit.json");
  assert.ok(member !== undefined, "the export carries no fit.json");
  const saved = JSON.parse(new TextDecoder().decode(member)) as Record<string, unknown>;
  assert.deepEqual(saved[BUNDLE_FIT_ORDER_KEY], order, "fit.json does not carry the fit order");
  const { [BUNDLE_FIT_ORDER_KEY]: _order, ...body } = saved;
  assert.deepEqual(body, JSON.parse(JSON.stringify(fit)), "the fit body changed next to the enrichment");

  await importedInto("en", bytes);
  assert.deepEqual(S.caustic.errs, [], "the import failed");
  assert.deepEqual(S.caustic.fitOrder, order, "the import did not restore the fit order");
  assert.equal(S.project.sourceRecovery, undefined, "a record appeared from nowhere");

  // The restored order is a working fresh path: no contract-fresh-missing, declarations reach review.
  S.caustic = { ...S.caustic, trainDraft: operatorDraft() };
  harness.bridge.setCausticSetupMode("train");
  assert.deepEqual(S.caustic.trainResult?.contract, { origin: "fresh", archive: "none" }, "the imported order does not prepare a fresh contract");
  declare(DECLARED);
  assert.deepEqual(S.caustic.trainEligibility, { allowed: true, reasons: ["model-review"] }, "the imported fresh path does not reach review");
});

test("5c: without a fit order and without an archive the package's contract-fresh-missing stands - nothing is reconstructed", () => {
  freshCampaign("de", { withOrder: false });
  harness.bridge.runTrainDiagnosis();
  const view = S.caustic.trainResult;
  assert.ok(view !== null, "the nominal diagnosis must still run");
  assert.equal(view.contract, null, "a contract was prepared without a fit order");
  assert.deepEqual(view.contractReasons, [renderRecoveryReason("contract-fresh-missing", "de")], "the missing declarations are not named in German");
  assert.equal(view.declarations, undefined, "declarations were offered that no contract can use");
  assert.equal(view.offerDeclareAgain, false, "a replacement was offered without anything to declare against");
  assert.equal(S.caustic.lastTrainRecovery?.contract, null, "the job was handed a contract");
  assert.ok(reasons().includes("sampling-declaration-missing"), "the diagnosis is not nominal-only");
  declare(DECLARED);
  assert.equal(S.caustic.trainResult?.contract, null, "declarations bought a contract without a fit order");
});

// ---------------------------------------------------------------------------
// The card's sentences follow the language (found by the EN/DE e2e run: the
// reasons stayed English under a German heading after a language switch).
// ---------------------------------------------------------------------------

/** A gate reason as main.ts renders it: the package's sentence first, the interface's own otherwise. */
function reasonSentence(code: string, lang: Lang): string {
  const fromPackage = renderRecoveryReason(code, lang);
  return fromPackage !== code ? fromPackage : strings(lang).trainReason(code);
}

test("5c: a language switch renders the card's reasons, contract texts and notices anew and keeps R, release and adoption mark", () => {
  // A declared review case, released, in English.
  freshCampaign("en");
  declare(DECLARED);
  tickReview();
  const held = S.caustic.lastTrainRecovery;
  const english = S.caustic.trainResult;
  assert.ok(held !== null && english !== null, "no released diagnosis (positive control)");
  assert.equal(english.blockedReason, reasonSentence("model-review", "en"), "the English card does not name the review (premise)");

  harness.bridge.actions.lang("de");
  const german = S.caustic.trainResult;
  assert.ok(german !== null, "the language switch dropped the card");
  assert.equal(german.blockedReason, reasonSentence("model-review", "de"), "the reason stayed in the previous language");
  assert.notEqual(german.blockedReason, english.blockedReason, "the two languages must differ (premise)");
  assert.equal(S.caustic.lastTrainRecovery, held, "a language switch replaced the back-calculation");
  assert.equal(german.reviewConfirmed, true, "a language switch dropped the release");
  assert.equal(german.adopted, english.adopted, "a language switch changed the adoption mark");
  assert.deepEqual(german.contract, english.contract, "a language switch changed the contract on the card");
  assert.deepEqual(
    (german.recoveryWarnings ?? []).map((line) => [line.code, line.severity]),
    (english.recoveryWarnings ?? []).map((line) => [line.code, line.severity]),
    "a language switch changed which notices the card shows",
  );

  // A contract refusal follows as well.
  freshCampaign("en", { withOrder: false });
  harness.bridge.runTrainDiagnosis();
  const refusedHeld = S.caustic.lastTrainRecovery;
  assert.deepEqual(S.caustic.trainResult?.contractReasons, [renderRecoveryReason("contract-fresh-missing", "en")], "premise: an English refusal");
  harness.bridge.actions.lang("de");
  assert.deepEqual(S.caustic.trainResult?.contractReasons, [renderRecoveryReason("contract-fresh-missing", "de")], "the refusal stayed in the previous language");
  assert.equal(S.caustic.lastTrainRecovery, refusedHeld, "a language switch replaced the back-calculation");
});

// ---------------------------------------------------------------------------
// I1 wiring through the shipping fit job
// ---------------------------------------------------------------------------

const R09_FILE = { sourceFileId: "source-1", fileName: "campaign.tif", pageCount: 3, omeKind: "unique", warnings: [], loaded: true } as const;

function fitReadyCampaign(): MeasuredSourceProjectSection {
  const measured = freshCampaign("en", { withOrder: false });
  const row = (id: string, pageIndex: number, zMm: string) => ({
    id,
    sourceFileId: "source-1",
    fileName: "campaign.tif",
    pageIndex,
    zMm,
    groupId: `z:${zMm}`,
    included: true,
  });
  const observation = (frameId: string) => ({ frameId, fingerprint: `fp-${frameId}`, planeStatus: "ok", planeReasons: [], warnings: [] });
  S.caustic = {
    ...S.caustic,
    fit: null,
    ensemble: null,
    files: [{ ...R09_FILE, warnings: [] }],
    rows: [row("row-1", 0, "1"), row("row-2", 1, "2")],
    observations: { "row-1": observation("row-1"), "row-2": observation("row-2") } as unknown as typeof S.caustic.observations,
  };
  return measured;
}

async function runFit(measured: MeasuredSourceProjectSection): Promise<MarkedWorkerRequest & { input?: unknown }> {
  const fit = harness.bridge.fitCausticCampaignFromUi();
  const request = (await harness.worker.next()) as MarkedWorkerRequest & { input?: unknown };
  harness.worker.deliver(request.requestId, { op: "fit", ok: true, result: { ...measured.campaign, ensemble: measured.ensemble }, warnings: [], errors: [] });
  await fit;
  await settle();
  return request;
}

test("I1: a refit replaces the fit order; the declarations and the mode stay, the back-calculation goes", async () => {
  const measured = fitReadyCampaign();
  const first = await runFit(measured);
  assert.ok(first.input !== undefined, "the fit job posted no order (positive control)");
  assert.equal(S.caustic.fitOrder, first.input, "the adopted fit does not hold the order it was sent with");

  // Statements and a diagnosis on the first fit.
  S.caustic = { ...S.caustic, declarationDraft: { ...DECLARED }, contractMode: "replace-explicitly", trainDraft: operatorDraft() };
  harness.bridge.runTrainDiagnosis();
  assert.notEqual(S.caustic.lastTrainRecovery, null, "no diagnosis on the first fit (positive control)");

  const second = await runFit(measured);
  assert.notEqual(second.input, first.input, "the refit sent the first order again");
  assert.equal(S.caustic.fitOrder, second.input, "the refit did not replace the fit order");
  assert.deepEqual(S.caustic.declarationDraft, DECLARED, "a refit dropped the operator's declarations");
  assert.equal(S.caustic.contractMode, "replace-explicitly", "a refit dropped the operator's explicit replacement");
  assert.equal(S.caustic.lastTrainRecovery, null, "the back-calculation of the previous fit survived the refit");
});

// ---------------------------------------------------------------------------
// Regression (e2e "a source survives a real download ...", 75e0594): when
// the package refuses the same finding on every frame, the card used to print
// all of them - 144 paths for the e2e stack at the time, a refusal several
// hundred lines long that every render laid out again. That slowed the
// measured adoption past the 250 ms propagation debounce, so the export
// clicked right after it met a running propagation and was refused.
// ---------------------------------------------------------------------------

test("regression: a refused contract names its findings compactly, and a measured adoption renders once", async () => {
  freshCampaign("en");
  // A premise the builder really refuses on every frame: the frames keep the
  // noise model they state (available, exactly as archived, so the nominal
  // groups still reproduce), but its four diagnostics are NaN. Only a frame
  // WITHOUT a noise model may state "none" (archived as null); here every one
  // of them is a non-finite number the archive cannot carry. (The e2e stack's
  // own case - available false and NaN - is prepared since the builder change.)
  const order = S.caustic.fitOrder as unknown as { groups: { frames: { noise: Record<string, unknown> }[] }[] };
  const fields = ["widthScatterPercentX", "widthScatterPercentY", "sVarianceMm4X", "sVarianceMm4Y"] as const;
  let frames = 0;
  for (const group of order.groups) {
    for (const frame of group.frames) {
      frames += 1;
      assert.equal(frame.noise.available, true, "the premise needs frames that state a noise model");
      frame.noise = { ...frame.noise, ...Object.fromEntries(fields.map((field) => [field, Number.NaN])) };
    }
  }
  harness.bridge.runTrainDiagnosis();
  const lines = S.caustic.trainResult?.contractReasons ?? [];
  assert.equal(lines.length, 1, `the refusal is not one line: ${JSON.stringify(lines)}`);
  const line = lines[0];
  assert.ok(line.startsWith(`${renderRecoveryReason("contract-evidence-invalid", "en")} (`), `not the evidence refusal: ${line.slice(0, 120)}`);
  for (const field of fields) {
    assert.ok(
      line.includes(`evidence-nonfinite-number at fitInput.groups[*].frames[*].noise.${field} ×${frames}`),
      `the finding on ${field} is not named once with its count: ${line}`,
    );
  }
  assert.doesNotMatch(line, /\[\d+\]/, "a finding is still listed frame by frame");
  assert.ok(line.length < 800, `the refusal grew to ${line.length} characters for ${frames * fields.length} findings`);

  // The measured adoption renders once after its project write (which plans the
  // propagation), not twice: every render in between is taken from the time
  // before the propagation claims the bar.
  const rendersBefore = harness.bridge.rerenderLog.length;
  harness.bridge.adoptMeasuredSourceFromCard();
  assert.equal(S.caustic.bundleNote, strings("en").trainMeasuredAdoptedNote, "the measured adoption did not happen (positive control)");
  assert.equal(harness.bridge.rerenderLog.length - rendersBefore, 1, "the measured adoption rendered more than once");
  // The direct handoff keeps its own render.
  const directBefore = harness.bridge.rerenderLog.length;
  harness.bridge.applyCausticHandoff();
  assert.equal(harness.bridge.rerenderLog.length - directBefore, 1, "the direct handoff no longer renders");
});

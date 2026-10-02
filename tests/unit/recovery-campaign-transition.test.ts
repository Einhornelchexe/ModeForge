// ---------------------------------------------------------------------------
// R00b: harness smoke test for stage 5a.
//
// This file proves the rig itself, not yet a transition: the marked regions of
// `apps/web/src/main.ts` are loaded unchanged into a fresh temporary module,
// one REAL observation round runs through the shipping dispatcher against a
// controlled worker, and the resulting state is read back. Later region tests
// (`R10/`, `R11/`, `R15/`, ...) build on the same loader; a marker that vanished
// must fail here first, because a harness that silently loads nothing would
// make every later test green for the wrong reason.
//
// No timers, no polling: the fake worker answers only when a test says so, so
// "the answer is still out" is a value read off `S`, not a race.
// ---------------------------------------------------------------------------

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import {
  createTrainBundleEntry,
  interpretCausticBundle,
  measurementTrainFingerprint,
  parseProjectJson,
  readCausticBundle,
  renderRecoveryReason,
  serializeProject,
  writeCausticBundle,
  type BundleFileInput,
  type MeasuredSourceProjectSection,
  type MeasurementTrain,
  type ModeForgeProject,
} from "../../packages/api/src/index.ts";
import { causticFrameRenderCache } from "../../apps/web/src/caustic-frame-cache.ts";
import { strings } from "../../apps/web/src/i18n.ts";
import {
  initialMeasurementTrainDraft,
  parseMeasurementTrainForm,
  type MeasurementTrainFormDraft,
} from "../../apps/web/src/measurement-train-form.ts";
import { PRESETS, compareCampaignIdentity, initialState, type CausticProgress } from "../../apps/web/src/state.ts";
import { S } from "../../apps/web/src/store.ts";
import { recoveryEvidenceSample } from "./recovery-evidence-fixture.ts";
import {
  FakeIntersectionObserver,
  loadCampaignTransitionHarness,
  markedRegion,
  readMainSource,
  type MarkedOwner,
  type MarkedWorkerRequest,
} from "./campaign-transition-harness.ts";

const harness = await loadCampaignTransitionHarness();

/** One included row plus the file backing it: the smallest valid observe run. */
function installOneRow(): void {
  const state = initialState().caustic;
  S.caustic = {
    ...state,
    files: [
      {
        sourceFileId: "source-1",
        fileName: "campaign.tif",
        pageCount: 1,
        omeKind: "unique",
        warnings: [],
        loaded: true,
      },
    ],
    rows: [
      {
        id: "row-1",
        sourceFileId: "source-1",
        fileName: "campaign.tif",
        pageIndex: 0,
        zMm: "1.5",
        groupId: "group-1",
        included: true,
      },
    ],
  };
  harness.bridge.causticFiles.set("source-1", {
    name: "campaign.tif",
    size: 2048,
    lastModified: 7,
    arrayBuffer: async () => new ArrayBuffer(16),
  });
  harness.bridge.rerenderLog.length = 0;
}

test("R00b/loads the marked handlers and runs one real observation round", async () => {
  installOneRow();

  const run = harness.bridge.runObservation();
  const request = await harness.worker.next();

  // What the shipping dispatcher sent, read off the message itself: the
  // observation op for the included row, in the frame's own z, and with the
  // F-33 render contract of this view (no thumbnail).
  assert.equal(request.op, "observe");
  assert.equal(request.zMm, 1.5);
  assert.equal(request.render, "none");
  assert.equal(typeof request.calibration?.pixelPitchUmX, "number");
  assert.ok((request.calibration?.pixelPitchUmX ?? 0) > 0, "the run posted no usable calibration");

  // While the answer is out the tab is busy in the observe phase. The progress
  // record is the real one from the marked progress helpers.
  assert.equal(S.caustic.busy, true);
  assert.equal(S.caustic.phase, "observe");
  assert.notEqual(S.caustic.progress, null);
  assert.equal(S.caustic.progress?.done, 0);
  assert.equal(S.caustic.progress?.total, 1);
  assert.ok(S.caustic.progress?.label.startsWith("campaign.tif"), `unexpected progress label: ${S.caustic.progress?.label}`);

  // The answer, delivered by the test and by nothing else.
  const observation = { frameId: "row-1", zMm: 1.5, digest: "observation-digest" };
  harness.worker.deliver(request.requestId, {
    op: "observe",
    ok: true,
    result: observation,
    render: { kind: "none" },
    errors: [],
  });
  await run;

  // Concrete state after the round: the frame is in, the run released the tab,
  // the fit side was invalidated together with it, and no job stayed pending.
  assert.deepEqual(S.caustic.observations, { "row-1": observation });
  assert.equal(S.caustic.busy, false);
  assert.equal(S.caustic.phase, null);
  assert.equal(S.caustic.progress, null);
  assert.deepEqual(S.caustic.errs, []);
  assert.equal(S.caustic.fit, null);
  assert.equal(S.caustic.ensemble, null);
  assert.equal(S.caustic.envelope, null);
  assert.deepEqual(S.caustic.groups, []);
  // R11: the round commits through the shared fit-level transition; its viewer
  // cleanup forgets the posted source id together with V, so the next job sends
  // the bytes again instead of trusting a cache id across a transition.
  assert.equal(harness.bridge.postedSourceId(), null);
  assert.equal(harness.bridge.pendingJobCount(), 0);
  // R01/R02: the abort is the real R02 now, not a counted stand-in, so "no
  // accidental abort" is read off the real worker instead of a counter.
  assert.equal(harness.worker.terminated(), false, "the observation round aborted its worker");
  assert.ok(harness.bridge.rerenderLog.length > 0, "the run never repainted");
});

test("R00b/names a missing marker instead of quietly loading nothing", () => {
  const source = readMainSource();
  const region = markedRegion(source, "R11");
  assert.ok(
    region.includes("async function observeCausticCampaign"),
    "the R11 marker no longer wraps the observation handler",
  );
  assert.throws(
    () => markedRegion(source, "region-that-does-not-exist"),
    /no longer carries the marker/,
    "a missing marker was not reported",
  );
});

// ---------------------------------------------------------------------------
// R01/R02: write helpers, the shared transition, abort and the worker abort.
//
// Every probe drives the shipping regions (R01.1-R01.3, R02 with R03/R04 for
// the propagation plan); the state layer of R00c decides, nothing here rebuilds
// a transition. `harness.reset()` starts each probe from the production state.
// ---------------------------------------------------------------------------

const FIT_OWNER: MarkedOwner = { kind: "F", ticket: 1 };

/** A fit that already holds busy and the bar under its own current ticket. */
function runningFit(): CausticProgress {
  harness.reset();
  const state = initialState().caustic;
  const progress: CausticProgress = { phase: "fit", done: 0, total: 0, label: "", startedAt: 1 };
  S.caustic = {
    ...state,
    tickets: { ...state.tickets, F: 1 },
    busy: true,
    phase: "fit",
    busyOwner: FIT_OWNER,
    progress,
    progressOwner: FIT_OWNER,
  };
  return progress;
}

/** The shipped example: a measured moment source behind a three-element beamline. */
function measuredProject(): ModeForgeProject {
  const parsed = parseProjectJson(readFileSync(join(process.cwd(), "examples/measured-source.modeforge.json"), "utf8"));
  if (!parsed.ok) throw new Error(`the measured example no longer parses: ${parsed.errors.join("; ")}`);
  return parsed.value;
}

/** An open viewer with a cached, pinned frame, a posted source and a thumbnail observer. */
function openViewer(): FakeIntersectionObserver {
  S.caustic = { ...S.caustic, viewerOpen: true, viewerRowId: "row-1", viewerPhase: "render", viewerErrs: ["stale"] };
  causticFrameRenderCache.putFrameRender("source-1", 0, { kind: "raw", pixels: new Float32Array(4), width: 2, height: 2 });
  causticFrameRenderCache.pin("source-1", 0, "raw");
  harness.bridge.setPostedSourceId("source-1");
  const observer = new FakeIntersectionObserver(() => {});
  harness.bridge.setThumbObserver(observer);
  return observer;
}

function assertViewerClosed(observer: FakeIntersectionObserver, generationBefore: number): void {
  assert.equal(S.caustic.viewerOpen, false, "the viewer stayed open");
  assert.equal(S.caustic.viewerRowId, null);
  assert.equal(S.caustic.viewerPhase, "idle", "the viewer kept its render phase");
  assert.deepEqual(S.caustic.viewerErrs, []);
  assert.equal(causticFrameRenderCache.size(), 0, "cached frames survived");
  assert.equal(harness.bridge.postedSourceId(), null, "the posted source id survived");
  assert.equal(observer.disconnected, true, "the thumbnail observer was not disconnected");
  assert.equal(harness.bridge.thumbObserver(), null, "the thumbnail observer is still referenced");
  assert.ok(harness.bridge.viewerGeneration() > generationBefore, "V did not move on");
}

/** Lets rejected worker promises run their catch blocks. */
function settle(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

test("R01/a foreign busy stays when another job reports an error or moves the bar", () => {
  const fitProgress = runningFit();

  // A writer that is not converted yet (no owner) reports an error mid-fit.
  harness.bridge.showCausticError("observation failed");
  assert.equal(S.caustic.busy, true, "an error without an owner cleared the running fit's busy");
  assert.equal(S.caustic.phase, "fit");
  assert.deepEqual(S.caustic.busyOwner, FIT_OWNER);
  assert.equal(S.caustic.progress, fitProgress, "an error without an owner cleared the fit's progress");
  assert.deepEqual(S.caustic.progressOwner, FIT_OWNER);
  assert.deepEqual(S.caustic.errs, ["observation failed"]);

  // A current job that holds neither field: its error shows, the fit keeps busy.
  S.caustic = { ...S.caustic, tickets: { ...S.caustic.tickets, O: 1 } };
  harness.bridge.showCausticError("observation refused", { kind: "O", ticket: 1 });
  assert.equal(S.caustic.busy, true, "another owner's error cleared the fit's busy");
  assert.deepEqual(S.caustic.busyOwner, FIT_OWNER);
  assert.deepEqual(S.caustic.errs, ["observation refused"]);

  // A superseded job writes nothing at all, not even a repaint.
  S.caustic = { ...S.caustic, tickets: { ...S.caustic.tickets, O: 2 } };
  const before = S.caustic;
  const renders = harness.bridge.rerenderLog.length;
  harness.bridge.showCausticError("late observation error", { kind: "O", ticket: 1 });
  assert.equal(S.caustic, before, "a superseded job wrote into the state");
  assert.equal(harness.bridge.rerenderLog.length, renders, "a superseded job repainted");

  // Writers without an owner neither move nor restart the fit's bar.
  harness.bridge.updateCausticProgress(3, "frame 3");
  harness.bridge.startCausticProgress("observe", 5, "frame 1");
  assert.equal(S.caustic.progress, fitProgress, "a writer without an owner painted over the fit's bar");
});

test("R01/an error without an owner leaves a running propagation's spinner alone", async () => {
  harness.reset();
  S.project = measuredProject();
  harness.bridge.syncCausticPropagation();
  assert.equal(harness.bridge.timers.pending(), 1, "no propagation was planned for the measured source");
  harness.bridge.timers.runAll();
  const request = await harness.worker.next();
  assert.equal(request.op, "propagate");
  const run = harness.bridge.propagation();
  assert.equal(run.busyOwner, run.token, "the propagation did not take the free spinner");

  // e.g. a refused train field while the propagation runs
  harness.bridge.showCausticError("train field refused");
  assert.equal(S.caustic.busy, true, "an error without an owner cleared the propagation's busy");
  assert.equal(S.caustic.phase, "propagate");
  assert.notEqual(S.caustic.progress, null, "an error without an owner cleared the propagation's bar");
  assert.deepEqual(S.caustic.errs, ["train field refused"]);
  assert.equal(harness.bridge.propagation().busyOwner, run.token);
});

test("R01/only the owner itself gives busy and progress up", () => {
  const end = harness.bridge.endCausticJob;
  assert.ok(end, "R01 provides endCausticJob");

  runningFit();
  end({ kind: "O", ticket: 0 });
  end(null);
  assert.equal(S.caustic.busy, true, "a foreign end released the fit");
  assert.deepEqual(S.caustic.busyOwner, FIT_OWNER);
  assert.notEqual(S.caustic.progress, null);

  harness.bridge.showCausticError("fit failed", FIT_OWNER);
  assert.equal(S.caustic.busy, false);
  assert.equal(S.caustic.phase, null);
  assert.equal(S.caustic.busyOwner, null);
  assert.equal(S.caustic.progress, null);
  assert.equal(S.caustic.progressOwner, null);
  assert.deepEqual(S.caustic.errs, ["fit failed"]);

  runningFit();
  end(FIT_OWNER);
  assert.equal(S.caustic.busy, false);
  assert.equal(S.caustic.busyOwner, null);
  assert.equal(S.caustic.progress, null);
  assert.equal(S.caustic.progressOwner, null);
});

test("R01/an invalidating transition closes the viewer, empties pin, cache and posted id and moves V", () => {
  const transition = harness.bridge.applyCausticTransition;
  assert.ok(transition, "R01 provides applyCausticTransition");
  runningFit();
  const observer = openViewer();
  const generation = harness.bridge.viewerGeneration();
  const plan = harness.bridge.propagation();

  const effects = transition("fit-input");
  assert.equal(effects.viewerReset, true);
  assertViewerClosed(observer, generation);
  // The fit lost its job: ticket moved on, its runtime fields went, a named notice shows.
  assert.equal(S.caustic.tickets.F, 2);
  assert.equal(S.caustic.busy, false);
  assert.equal(S.caustic.busyOwner, null);
  assert.equal(S.caustic.progress, null);
  assert.equal(S.caustic.bundleNote, strings(S.lang).causticJobDiscarded("F", "fit-input"));
  // P was reset: token moved on and the key is forgotten (the preset beam has no source to re-plan).
  assert.ok(harness.bridge.propagation().token > plan.token, "P did not move on");
  assert.equal(harness.bridge.propagation().key, null);
  assert.equal(harness.bridge.timers.pending(), 0);
});

test("R01/abort resets P and re-syncs it for the project on screen", async () => {
  harness.reset();
  S.project = measuredProject();
  const key = harness.bridge.causticPropagationKey();
  assert.notEqual(key, null, "the measured example has no propagation key");
  harness.bridge.syncCausticPropagation();
  harness.bridge.timers.runAll();
  const first = await harness.worker.next();
  assert.equal(first.op, "propagate");
  const running = harness.bridge.propagation();
  assert.equal(running.busyOwner, running.token);
  const observer = openViewer();
  const generation = harness.bridge.viewerGeneration();

  harness.bridge.abortCausticUi();
  const after = harness.bridge.propagation();
  assert.ok(after.token > running.token, "abort did not move P on");
  assert.equal(after.busyOwner, null, "the aborted propagation still owns the spinner");
  assert.equal(S.caustic.busy, false);
  assert.equal(S.caustic.phase, null);
  assert.equal(S.caustic.progress, null);
  assert.deepEqual(S.caustic.errs, ["AbortError"]);
  assert.equal(S.caustic.bundleNote, null, "the propagation's spinner was reported as a discarded job");
  assertViewerClosed(observer, generation);
  // Re-synced for the project on screen: its key is planned again.
  assert.equal(after.key, key, "abort did not re-sync the propagation");
  assert.equal(after.planned, true);
  assert.equal(harness.bridge.timers.pending(), 1);

  // The aborted run's late answer changes nothing.
  await settle();
  assert.deepEqual(S.caustic.errs, ["AbortError"], "the aborted propagation wrote its answer");
  assert.equal(S.caustic.busy, false);

  // The fresh plan runs for the same project and asks the same question.
  harness.bridge.timers.runAll();
  const fresh = await harness.worker.next();
  assert.equal(fresh.op, "propagate");
  assert.equal(fresh.identity, key);
  assert.ok(fresh.requestId > first.requestId);
});

test("R01/abort discards the running fit with its named notice, also while its request is queued", async () => {
  runningFit();
  const job = harness.bridge.runCausticJob({ op: "fit", input: {} });
  const refused = assert.rejects(job, (error: unknown) => error instanceof Error && error.name === "AbortError");
  await harness.worker.next();

  harness.bridge.abortCausticUi();
  await refused;
  assert.equal(S.caustic.tickets.F, 2, "abort did not move the fit's ticket");
  assert.equal(S.caustic.busy, false);
  assert.equal(S.caustic.busyOwner, null);
  assert.equal(S.caustic.progress, null);
  assert.equal(S.caustic.bundleNote, strings(S.lang).causticJobDiscarded("F", "abort"));
  assert.deepEqual(S.caustic.errs, ["AbortError"]);
  assert.equal(harness.bridge.pendingJobCount(), 0);
});

test("R01/a refused start leaves the running job alone; an accepted start closes the viewer", () => {
  const start = harness.bridge.startCausticJob;
  assert.ok(start, "R01 provides startCausticJob");

  const fitProgress = runningFit();
  assert.equal(start("O"), null);
  assert.equal(S.caustic.busy, true);
  assert.deepEqual(S.caustic.busyOwner, FIT_OWNER);
  assert.equal(S.caustic.progress, fitProgress, "a refused start touched the running bar");
  assert.equal(S.caustic.tickets.O, 0, "a refused start moved its ticket");
  assert.equal(S.caustic.bundleNote, strings(S.lang).causticJobRefused("O", "F"));

  harness.reset();
  const observer = openViewer();
  const generation = harness.bridge.viewerGeneration();
  const progress: CausticProgress = { phase: "fit", done: 0, total: 0, label: "", startedAt: 2 };
  const owner = start("F", progress);
  assert.deepEqual(owner, { kind: "F", ticket: 1 });
  assert.equal(S.caustic.busy, true);
  assert.equal(S.caustic.phase, "fit");
  assert.deepEqual(S.caustic.busyOwner, owner);
  assert.equal(S.caustic.progress, progress);
  assertViewerClosed(observer, generation);
});

test("R02/a worker abort refuses the queue, frees its job's owner and moves V", async () => {
  runningFit();
  const job = harness.bridge.runCausticJob({ op: "fit", input: {} });
  const refused = assert.rejects(job, (error: unknown) => error instanceof Error && error.name === "AbortError");
  const request = await harness.worker.next();
  assert.equal(request.op, "fit");
  assert.equal(harness.bridge.pendingJobCount(), 1);
  const observer = openViewer();
  const generation = harness.bridge.viewerGeneration();

  harness.bridge.abortCausticWorker();
  await refused;
  assert.equal(harness.bridge.pendingJobCount(), 0);
  assert.equal(harness.worker.terminated(), true);
  assert.equal(S.caustic.busy, false, "the worker abort left the fit's busy in place");
  assert.equal(S.caustic.phase, null);
  assert.equal(S.caustic.busyOwner, null);
  assert.equal(S.caustic.progress, null);
  assert.equal(S.caustic.progressOwner, null);
  assertViewerClosed(observer, generation);
  // No worker generation W: the abort moves no ticket.
  assert.equal(S.caustic.tickets.F, 1);
});

test("R02/a worker abort leaves a job that never posts to the worker alone", async () => {
  harness.reset();
  const importer: MarkedOwner = { kind: "I", ticket: 1 };
  const state = S.caustic;
  S.caustic = { ...state, tickets: { ...state.tickets, I: 1 }, busy: true, phase: "bundle", busyOwner: importer, progressOwner: null };
  const render = harness.bridge.runCausticJob({ op: "render", sourceFileId: "source-1", pageIndex: 0, render: "thumbnail" });
  const refused = assert.rejects(render, (error: unknown) => error instanceof Error && error.name === "AbortError");
  await harness.worker.next();

  harness.bridge.abortCausticWorker();
  await refused;
  assert.equal(S.caustic.busy, true, "the worker abort took the import's busy");
  assert.deepEqual(S.caustic.busyOwner, importer);
});

// ---------------------------------------------------------------------------
// R14: the bundle import starts as job I, takes its snapshot before the first
// await and checks its ticket after each read. The shipping R14 -> R15 -> R16
// run; only the file read is held, by the test.
// ---------------------------------------------------------------------------

/** What the import reads off a picked file. */
type BundleFileStandIn = { name: string; size: number; lastModified: number; arrayBuffer: () => Promise<ArrayBuffer> };

/** A bundle carrying nothing but campaign.json: one file, one row and its own wavelength. */
function campaignBundle(wavelengthUm: string, rowId: string): Uint8Array {
  const sourceFileId = `${rowId}-source`;
  const context = {
    schemaVersion: "1",
    files: [{ sourceFileId, fileName: `${rowId}.tif`, pageCount: 1, omeKind: "unique", warnings: [] }],
    rows: [{ id: rowId, sourceFileId, fileName: `${rowId}.tif`, pageIndex: 0, zMm: "1.5", groupId: "group-1", included: true }],
    calibration: { wavelengthUm, pitchXum: "3.45", pitchYum: "3.45", zRefMm: "", powerW: "1" },
    mapping: { confirmed: false },
    radiometry: { cameraLutKnown: false, detectorLinearityConfirmed: false, flatFieldStatus: "unknown" },
    backgroundMethod: "auto",
  };
  const data = new TextEncoder().encode(JSON.stringify(context));
  return writeCausticBundle([{ path: "campaign.json", data, role: "project" }]).bytes;
}

function arrayBufferOf(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

function readyBundleFile(name: string, bytes: Uint8Array): BundleFileStandIn {
  return { name, size: bytes.length, lastModified: 1, arrayBuffer: async () => arrayBufferOf(bytes) };
}

/** A file whose read answers only when the test says so - with the bytes or with a failure. */
function heldBundleFile(name: string, bytes: Uint8Array): { file: BundleFileStandIn; release: () => void; fail: (error: Error) => void } {
  let resolveRead: (buffer: ArrayBuffer) => void = () => {};
  let rejectRead: (error: Error) => void = () => {};
  const read = new Promise<ArrayBuffer>((resolve, reject) => {
    resolveRead = resolve;
    rejectRead = reject;
  });
  return {
    file: { name, size: bytes.length, lastModified: 1, arrayBuffer: () => read },
    release: () => resolveRead(arrayBufferOf(bytes)),
    fail: (error) => rejectRead(error),
  };
}

test("R14/an overtaken import adopts nothing after its file read; the younger import stays exact", async () => {
  harness.reset();
  const heldA = heldBundleFile("a.mfbundle", campaignBundle("1.5", "row-a"));
  const importA = harness.bridge.importCausticBundleFile(heldA.file);

  await harness.bridge.importCausticBundleFile(readyBundleFile("b.mfbundle", campaignBundle("0.8", "row-b")));
  assert.equal(S.caustic.wavelengthUm, "0.8", "the younger import was not adopted (positive control)");
  assert.deepEqual(
    S.caustic.rows.map((row) => row.id),
    ["row-b"],
  );
  const afterB = S.caustic;
  const projectAfterB = S.project;
  const renders = harness.bridge.rerenderLog.length;

  heldA.release();
  await importA;
  assert.equal(S.caustic, afterB, "the overtaken import wrote into the younger import's state");
  assert.equal(S.project, projectAfterB, "the overtaken import touched the project");
  assert.equal(harness.bridge.rerenderLog.length, renders, "the overtaken import repainted");
});

test("R14/a failed read of an overtaken import writes no error into the younger import", async () => {
  harness.reset();
  const heldA = heldBundleFile("a.mfbundle", campaignBundle("1.5", "row-a"));
  const importA = harness.bridge.importCausticBundleFile(heldA.file);
  await harness.bridge.importCausticBundleFile(readyBundleFile("b.mfbundle", campaignBundle("0.8", "row-b")));
  const afterB = S.caustic;

  heldA.fail(new Error("the disk went away"));
  await importA;
  assert.equal(S.caustic, afterB, "the overtaken import's failed read rolled back or reported into the younger import");
  assert.deepEqual(S.caustic.errs, []);
  assert.equal(S.caustic.wavelengthUm, "0.8");
});

test("R14/an overtaking measurement commit leaves the waiting import nothing to adopt", async () => {
  harness.reset();
  const transition = harness.bridge.applyCausticTransition;
  assert.ok(transition, "R01 provides applyCausticTransition");
  const heldA = heldBundleFile("a.mfbundle", campaignBundle("1.5", "row-a"));
  const importA = harness.bridge.importCausticBundleFile(heldA.file);

  // A wavelength commit (fit level) overtakes the waiting import (replacement table).
  transition("fit-input");
  assert.equal(S.caustic.busy, false, "the overtaken import kept busy");
  assert.equal(S.caustic.progress, null);
  assert.equal(S.caustic.bundleNote, strings(S.lang).causticJobDiscarded("I", "fit-input"));
  const after = S.caustic;

  heldA.release();
  await importA;
  assert.equal(S.caustic, after, "the overtaken import adopted its bundle after all");
  assert.equal(S.caustic.wavelengthUm, initialState().caustic.wavelengthUm);
});

test("R14/the current import runs as job I, adopts its bundle and gives busy back; a failed read rolls back", async () => {
  runningFit();
  const heldA = heldBundleFile("a.mfbundle", campaignBundle("1.5", "row-a"));
  const importA = harness.bridge.importCausticBundleFile(heldA.file);

  // The import replaced the running fit with its named notice and holds busy and the bar as I.
  const importer: MarkedOwner = { kind: "I", ticket: 1 };
  assert.equal(S.caustic.tickets.F, 2, "the import did not replace the running fit");
  assert.equal(S.caustic.bundleNote, strings(S.lang).causticJobDiscarded("F", "campaign-import"));
  assert.equal(S.caustic.busy, true);
  assert.equal(S.caustic.phase, "bundle");
  assert.deepEqual(S.caustic.busyOwner, importer);
  assert.deepEqual(S.caustic.progressOwner, importer);
  assert.equal(S.caustic.progress?.label, strings(S.lang).causticProgressBundleImport);

  heldA.release();
  await importA;
  assert.equal(S.caustic.wavelengthUm, "1.5");
  assert.deepEqual(
    S.caustic.rows.map((row) => row.id),
    ["row-a"],
  );
  assert.deepEqual(S.caustic.errs, []);
  assert.equal(S.caustic.busy, false, "the finished import kept busy");
  assert.equal(S.caustic.phase, null);
  assert.equal(S.caustic.busyOwner, null);
  assert.equal(S.caustic.progress, null);
  assert.equal(S.caustic.progressOwner, null);

  // A current import whose read fails brings back what was on screen before it started.
  harness.reset();
  S.caustic = { ...S.caustic, wavelengthUm: "2.0" };
  await harness.bridge.importCausticBundleFile(readyBundleFile("broken.mfbundle", new Uint8Array([1, 2, 3])));
  assert.equal(S.caustic.wavelengthUm, "2.0");
  assert.equal(S.caustic.errs.length, 1, "the failed read of the current import was not reported");
  assert.equal(S.caustic.busy, false);
  assert.equal(S.caustic.progress, null);
});

// ---------------------------------------------------------------------------
// R03/R04: propagation return, ownership, planning and envelope assignment.
// The measured example is the project; a real lens change (setProject) moves
// its input identity from K1 to K2. Envelopes are opaque marker objects - the
// interface computes nothing here, it only decides which answer may show.
// ---------------------------------------------------------------------------

/** An opaque stand-in envelope; compared by reference. */
function envelopeFor(tag: string): unknown {
  return { tag };
}

function propagated(request: MarkedWorkerRequest, envelope: unknown): unknown {
  return { op: "propagate", ok: true, identity: request.identity, result: envelope, warnings: [], errors: [] };
}

function withLens(project: ModeForgeProject, focalLengthMm: number): ModeForgeProject {
  const copy = JSON.parse(JSON.stringify(project)) as ModeForgeProject;
  for (const component of copy.beamline) if (component.kind === "thin-lens") component.focalLengthMm = focalLengthMm;
  return copy;
}

/** The shipping project mutation: setProject with a lens change, sync included. */
function changeLens(focalLengthMm: number): void {
  harness.bridge.setProject((project) => {
    for (const component of project.beamline) if (component.kind === "thin-lens") component.focalLengthMm = focalLengthMm;
  });
}

/** Plan and start a propagation for the project on screen; resolves with its posted request. */
async function startPropagation(): Promise<MarkedWorkerRequest> {
  harness.bridge.syncCausticPropagation();
  harness.bridge.timers.runAll();
  const request = await harness.worker.next();
  assert.equal(request.op, "propagate");
  return request;
}

test("R03/an answer keeps a foreign bar; only the matching owner gives busy back", async () => {
  harness.reset();
  S.project = measuredProject();
  const exporter: MarkedOwner = { kind: "export", ticket: 1 };
  const exportBar: CausticProgress = { phase: "bundle", done: 0, total: 0, label: "campaign.mfbundle", startedAt: 3 };
  S.caustic = { ...S.caustic, progress: exportBar, progressOwner: exporter };

  const request = await startPropagation();
  assert.equal(S.caustic.busy, true, "the propagation did not take the free spinner");
  assert.equal(S.caustic.progress, exportBar, "the propagation painted over the export's bar");

  const envelope = envelopeFor("E(K1)");
  harness.worker.deliver(request.requestId, propagated(request, envelope));
  await settle();
  assert.equal(S.caustic.envelope, envelope, "the current answer was not shown (positive control)");
  assert.equal(S.caustic.progress, exportBar, "the propagation's answer cleared the export's bar");
  assert.deepEqual(S.caustic.progressOwner, exporter);
  assert.equal(S.caustic.busy, false, "the owning run did not give busy back");
  assert.equal(S.caustic.phase, null);
  assert.equal(S.caustic.busyOwner, null);
  assert.equal(harness.bridge.propagation().busyOwner, null);
});

test("R03/an answer after P moved on or after a synced input change writes nothing", async () => {
  const transition = harness.bridge.applyCausticTransition;
  assert.ok(transition, "R01 provides applyCausticTransition");

  // P moved on: an invalidating transition resets P and plans afresh.
  harness.reset();
  S.project = measuredProject();
  const overtaken = await startPropagation();
  transition("fit-input");
  assert.equal(harness.bridge.timers.pending(), 1, "the reset did not plan afresh");
  let before = S.caustic;
  let renders = harness.bridge.rerenderLog.length;
  harness.worker.deliver(overtaken.requestId, propagated(overtaken, envelopeFor("E(old P)")));
  await settle();
  assert.equal(S.caustic, before, "an answer of an overtaken P wrote into the state");
  assert.equal(harness.bridge.rerenderLog.length, renders, "an answer of an overtaken P repainted");
  assert.equal(harness.bridge.timers.pending(), 1, "an answer of an overtaken P touched the fresh plan");

  // Same P, inputs changed through a real sync: the identity refuses it.
  harness.reset();
  S.project = measuredProject();
  const rekeyed = await startPropagation();
  const runToken = harness.bridge.propagation().token;
  changeLens(300);
  const k2 = harness.bridge.causticPropagationKey();
  before = S.caustic;
  renders = harness.bridge.rerenderLog.length;
  harness.worker.deliver(rekeyed.requestId, propagated(rekeyed, envelopeFor("E(K1)")));
  await settle();
  assert.equal(S.caustic, before, "an answer for K1 wrote into the state under K2");
  assert.equal(harness.bridge.rerenderLog.length, renders, "an answer for K1 repainted under K2");
  assert.deepEqual(S.caustic.busyOwner, { kind: "P", ticket: runToken }, "a refused answer released busy");
  assert.equal(harness.bridge.propagation().key, k2);
  assert.equal(harness.bridge.timers.pending(), 1);
});

test("R03/an answer for inputs that changed without a sync is refused and the plan follows the screen", async () => {
  harness.reset();
  S.project = measuredProject();
  const first = await startPropagation();
  const older = harness.bridge.propagation().token;
  // A project writer that skips the sync (one not converted yet) swaps the project.
  S.project = withLens(S.project, 300);
  const k2 = harness.bridge.causticPropagationKey();

  harness.worker.deliver(first.requestId, propagated(first, envelopeFor("E(K1)")));
  await settle();
  assert.equal(S.caustic.envelope, null, "an answer for inputs no longer on screen was shown");
  assert.deepEqual(S.caustic.errs, []);
  assert.equal(harness.bridge.propagation().key, k2, "the plan did not follow the project on screen");
  assert.equal(harness.bridge.timers.pending(), 1);

  harness.bridge.timers.runAll();
  const second = await harness.worker.next();
  assert.equal(second.identity, k2);
  assert.ok(harness.bridge.propagation().token > older);
  const envelope = envelopeFor("E(K2)");
  harness.worker.deliver(second.requestId, propagated(second, envelope));
  await settle();
  assert.equal(S.caustic.envelope, envelope);
  assert.equal(S.caustic.busy, false, "the spinner of the refused run was never taken over and given back");
  assert.equal(S.caustic.busyOwner, null);
});

test("R04/a lens change removes E(K1) at once; abort re-plans and E(K1) never comes back", async () => {
  harness.reset();
  S.project = measuredProject();
  const k1 = harness.bridge.causticPropagationKey();
  const first = await startPropagation();
  assert.equal(first.identity, k1);
  const e1 = envelopeFor("E(K1)");
  harness.worker.deliver(first.requestId, propagated(first, e1));
  await settle();
  assert.equal(S.caustic.envelope, e1, "the current answer was not shown (positive control)");

  // K1 -> K2: the old envelope goes synchronously, before the new timer runs.
  changeLens(300);
  const k2 = harness.bridge.causticPropagationKey();
  assert.notEqual(k2, k1);
  assert.equal(S.caustic.envelope, null, "E(K1) is still on screen under K2 before the new timer ran");
  assert.equal(harness.bridge.propagation().key, k2);
  assert.equal(harness.bridge.timers.pending(), 1, "no plan for K2");

  // P(K2) runs and is held; abort.
  harness.bridge.timers.runAll();
  const second = await harness.worker.next();
  assert.equal(second.identity, k2);
  harness.bridge.abortCausticUi();
  assert.equal(S.caustic.envelope, null, "E(K1) came back with the abort");
  assert.equal(harness.bridge.propagation().key, k2);
  assert.equal(harness.bridge.timers.pending(), 1, "abort did not re-plan for K2");

  // The aborted run's late answer and a repeated sync change nothing.
  await settle();
  harness.bridge.syncCausticPropagation();
  assert.equal(harness.bridge.timers.pending(), 1, "a repeated sync planned twice");
  assert.equal(S.caustic.envelope, null);
  assert.deepEqual(S.caustic.errs, ["AbortError"]);
  assert.equal(S.caustic.busy, false);

  // The re-plan asks about K2, and only its answer shows.
  harness.bridge.timers.runAll();
  const third = await harness.worker.next();
  assert.equal(third.identity, k2);
  const e2 = envelopeFor("E(K2)");
  harness.worker.deliver(third.requestId, propagated(third, e2));
  await settle();
  assert.equal(S.caustic.envelope, e2);
  assert.equal(S.caustic.busy, false);
});

test("R04/an old answer after repeated syncs stays without effect; the newer run takes over the older run's busy", async () => {
  harness.reset();
  S.project = measuredProject();
  const first = await startPropagation();
  const older = harness.bridge.propagation().token;
  assert.deepEqual(S.caustic.busyOwner, { kind: "P", ticket: older });
  assert.equal(harness.bridge.propagation().busyOwner, older);

  changeLens(300);
  harness.bridge.syncCausticPropagation();
  harness.bridge.syncCausticPropagation();
  assert.equal(harness.bridge.timers.pending(), 1);

  const before = S.caustic;
  harness.worker.deliver(first.requestId, propagated(first, envelopeFor("E(K1)")));
  await settle();
  assert.equal(S.caustic, before, "the old answer wrote into the state");
  assert.equal(S.caustic.envelope, null);
  assert.deepEqual(S.caustic.busyOwner, { kind: "P", ticket: older }, "a refused answer released busy");

  // L1: the newer run takes the older run's spinner and bar over, and gives them back with its answer.
  harness.bridge.timers.runAll();
  const second = await harness.worker.next();
  const newer = harness.bridge.propagation().token;
  assert.ok(newer > older);
  assert.deepEqual(S.caustic.busyOwner, { kind: "P", ticket: newer }, "the newer run did not take over the older run's busy");
  assert.deepEqual(S.caustic.progressOwner, { kind: "P", ticket: newer });
  assert.equal(harness.bridge.propagation().busyOwner, newer);
  const e2 = envelopeFor("E(K2)");
  harness.worker.deliver(second.requestId, propagated(second, e2));
  await settle();
  assert.equal(S.caustic.envelope, e2);
  assert.equal(S.caustic.busy, false);
  assert.equal(S.caustic.busyOwner, null);
  assert.equal(S.caustic.progress, null);
  assert.equal(S.caustic.progressOwner, null);
  assert.equal(harness.bridge.propagation().busyOwner, null);
});

test("R04/a propagation never takes a foreign busy; a running fit keeps busy and bar through its answers", async () => {
  const fitProgress = runningFit();
  S.project = measuredProject();
  const first = await startPropagation();
  assert.deepEqual(S.caustic.busyOwner, FIT_OWNER, "the propagation took the fit's busy");
  assert.equal(S.caustic.phase, "fit");
  assert.equal(S.caustic.progress, fitProgress);
  assert.equal(harness.bridge.propagation().busyOwner, null);

  const e1 = envelopeFor("E(K1)");
  harness.worker.deliver(first.requestId, propagated(first, e1));
  await settle();
  assert.equal(S.caustic.envelope, e1);
  assert.equal(S.caustic.busy, true, "the propagation's answer released the fit's busy");
  assert.deepEqual(S.caustic.busyOwner, FIT_OWNER);
  assert.equal(S.caustic.progress, fitProgress, "the propagation's answer cleared the fit's bar");
  assert.deepEqual(S.caustic.progressOwner, FIT_OWNER);

  changeLens(300);
  harness.bridge.timers.runAll();
  const second = await harness.worker.next();
  harness.worker.deliver(second.requestId, { op: "propagate", ok: false, identity: second.identity, errors: ["envelope refused"] });
  await settle();
  assert.equal(S.caustic.envelope, null);
  assert.deepEqual(S.caustic.errs, ["envelope refused"]);
  assert.equal(S.caustic.busy, true);
  assert.deepEqual(S.caustic.busyOwner, FIT_OWNER);
  assert.equal(S.caustic.progress, fitProgress);
});

test("R04/the equality shortcut accepts only an envelope assigned to exactly these inputs", async () => {
  harness.reset();
  S.project = measuredProject();
  const first = await startPropagation();
  const e1 = envelopeFor("E(K1)");
  harness.worker.deliver(first.requestId, propagated(first, e1));
  await settle();

  // Positive control: the assigned envelope makes another sync a no-op.
  harness.bridge.syncCausticPropagation();
  assert.equal(harness.bridge.timers.pending(), 0, "an assigned envelope was planned again");
  assert.equal(S.caustic.envelope, e1);

  // An envelope nobody assigned to these inputs (e.g. one a restored snapshot carries) does not pass.
  S.caustic = { ...S.caustic, envelope: envelopeFor("E(restored)") as typeof S.caustic.envelope };
  harness.bridge.syncCausticPropagation();
  assert.equal(S.caustic.envelope, null, "an unassigned envelope passed the equality shortcut");
  assert.equal(harness.bridge.timers.pending(), 1, "no new plan for the inputs on screen");
});

test("R04/a timer planned for K1 starts nothing once the project moved to K2 without a sync", async () => {
  harness.reset();
  S.project = measuredProject();
  harness.bridge.syncCausticPropagation();
  assert.equal(harness.bridge.timers.pending(), 1);
  S.project = withLens(S.project, 300);
  const k2 = harness.bridge.causticPropagationKey();

  harness.bridge.timers.runAll();
  assert.equal(harness.worker.requestCount(), 0, "the K1 timer started a run for inputs it was not planned for");
  assert.equal(harness.bridge.propagation().key, k2, "the plan did not follow the project on screen");
  assert.equal(harness.bridge.timers.pending(), 1);

  harness.bridge.timers.runAll();
  const request = await harness.worker.next();
  assert.equal(request.identity, k2);
  const e2 = envelopeFor("E(K2)");
  harness.worker.deliver(request.requestId, propagated(request, e2));
  await settle();
  assert.equal(S.caustic.envelope, e2);
  assert.equal(S.caustic.busy, false);
});

// ---------------------------------------------------------------------------
// R06/R07: the measurement-train card's back-calculation. The campaign is the
// shipped example (its archived fit and ensemble), the diagnosis is the real
// head job run by the shipping R07.2, and the archived contract carries the
// example's own model evidence with a declared sampling. The probes read
// release decisions and the states that follow, never a rebuilt identity tuple.
// ---------------------------------------------------------------------------

const INDEPENDENT_SAMPLING = {
  schemaVersion: "1",
  geometryDependence: "independent",
  measurementIndependenceConfirmed: true,
} as const;

/** The example's measured source, as the parsed project carries it. */
function exampleMeasuredSource(): MeasuredSourceProjectSection {
  const section = measuredProject().measuredSource;
  assert.ok(section !== undefined && section !== null, "the measured example carries no measured source");
  return section as MeasuredSourceProjectSection;
}

/** One member of the archived contract moved away from the campaign on screen. */
type ContractVariant = {
  identity?: Record<string, unknown>;
  evidenceSource?: string;
  sampling?: Record<string, unknown>;
  /** R08: the record's own evidence-digest stamp, when it is not the one the package recipe forms. */
  evidenceStamp?: string;
};

/** The archived recovery contract of the example campaign, as a recovery record carries it. */
function archivedContract(measured: MeasuredSourceProjectSection, variant: ContractVariant = {}): unknown {
  const evidence = recoveryEvidenceSample().evidence;
  return {
    schemaVersion: "1",
    // stage 5c I2: a contract without its train (read by the identity-only
    // reader) -> the complete section of the train the card states; the
    // package now validates the archived section in full before it is used.
    train: operatorTrain(measured),
    inputIdentity: {
      campaignFingerprint: measured.campaign.campaignFingerprint,
      fitFingerprint: measured.campaign.fingerprint,
      measuredEnsembleDigest: measured.ensemble.digest,
      measuredCalibrationDigest: measured.ensemble.calibrationDigest ?? null,
      measuredGenerationRecipe: measured.ensemble.generationRecipe ?? null,
      ...variant.identity,
    },
    model: {
      axes: "lab-decoupled",
      status: "compatible-assumption",
      reasons: [],
      evidence: variant.evidenceSource === undefined ? evidence : { ...evidence, source: variant.evidenceSource },
      evidenceDigest: variant.evidenceStamp ?? evidence.evidenceDigest,
    },
    sampling: variant.sampling ?? INDEPENDENT_SAMPLING,
    recovered: null,
  };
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

/** stage 5c I2: the train the card states from `operatorDraft()`, built the way the card builds it. */
function operatorTrain(measured: MeasuredSourceProjectSection): MeasurementTrain {
  const parsed = parseMeasurementTrainForm(operatorDraft(), {
    wavelengthUm: measured.campaign.wavelengthUm,
    campaignZRefMm: measured.campaign.zRefMm,
  });
  assert.ok(parsed.ok, "the operator's draft does not state a train");
  const body = { ...parsed.value, fingerprint: "" } as unknown as MeasurementTrain;
  return { ...body, fingerprint: measurementTrainFingerprint(body) };
}

/** The example campaign on the train card; with a contract variant the project archives a recovery contract. */
function installTrainCampaign(contract: ContractVariant | null): MeasuredSourceProjectSection {
  harness.reset();
  const measured = exampleMeasuredSource();
  const project = measuredProject();
  S.project = contract === null ? project : ({ ...project, sourceRecovery: archivedContract(measured, contract) } as ModeForgeProject);
  S.caustic = { ...S.caustic, fit: measured.campaign, ensemble: measured.ensemble, trainDraft: operatorDraft(), setupMode: "train" };
  return measured;
}

/** What the in-card adoption writes onto the view (R08.2 is not under test here). */
function markAdopted(): void {
  const view = S.caustic.trainResult;
  assert.ok(view !== null, "there is no view to mark as adopted");
  S.caustic = { ...S.caustic, trainResult: { ...view, adopted: true } };
}

test("R06/a diagnosis keeps result, R, view and release together in the state; a setup change drops them together", () => {
  const measured = installTrainCampaign({});
  harness.bridge.runTrainDiagnosis();
  assert.notEqual(S.caustic.trainResult, null, "the diagnosis produced no view (positive control)");
  assert.notEqual(S.caustic.trainEligibility, null);
  const held = S.caustic.lastTrainRecovery;
  assert.ok(held !== null, "the back-calculation behind the view is not in the tab state");
  assert.equal(held.train.fingerprint, held.result.value.trainFingerprint, "result and train were not stored as one pair");
  assert.notEqual(held.identity, null, "the diagnosis holds no R");
  assert.equal(harness.bridge.moduleTrainRecovery(), undefined, "a module variable still carries the back-calculation");

  harness.bridge.setTrainReviewConfirmed(true);
  assert.equal(S.caustic.trainResult?.reviewConfirmed, true, "the release was not taken (positive control)");
  markAdopted();

  harness.bridge.setCausticSetupMode("direct");
  assert.equal(S.caustic.lastTrainRecovery, null, "the back-calculation outlived its view");
  assert.equal(S.caustic.trainResult, null, "view, release or adoption mark survived the setup change");
  assert.equal(S.caustic.trainEligibility, null, "the release decision survived the setup change");
  assert.equal(S.caustic.fit, measured.campaign, "the measurement fit must survive a setup change");
  assert.equal(S.caustic.ensemble, measured.ensemble, "the measurement archive must survive a setup change");
});

test("R06/a setup change leaves the project's envelope and its propagation alone", async () => {
  harness.reset();
  S.project = measuredProject();
  const request = await startPropagation();
  const envelope = envelopeFor("E(K)");
  harness.worker.deliver(request.requestId, propagated(request, envelope));
  await settle();
  assert.equal(S.caustic.envelope, envelope, "the current answer was not shown (positive control)");
  const measured = exampleMeasuredSource();
  S.caustic = { ...S.caustic, fit: measured.campaign, ensemble: measured.ensemble, trainDraft: operatorDraft() };
  const plan = harness.bridge.propagation();

  // Into the train card (a diagnosis runs) and out again (it is dropped).
  harness.bridge.setCausticSetupMode("train");
  assert.notEqual(S.caustic.trainResult, null, "the switch did not diagnose (positive control)");
  assert.equal(S.caustic.envelope, envelope, "the envelope of the unchanged project went with the setup switch");
  harness.bridge.setCausticSetupMode("direct");
  assert.equal(S.caustic.trainResult, null);
  assert.equal(S.caustic.envelope, envelope, "the envelope of the unchanged project went with the dropped back-calculation");
  // Nothing about P moved: the envelope is still the one assigned to the project on screen.
  assert.deepEqual(harness.bridge.propagation(), plan, "a setup change touched the propagation");
  assert.equal(harness.bridge.timers.pending(), 0, "a setup change planned a propagation");
  harness.bridge.syncCausticPropagation();
  assert.equal(S.caustic.envelope, envelope, "the envelope no longer counts as assigned to the project on screen");
  assert.equal(harness.bridge.timers.pending(), 0);
});

test("R07/an archived contract of a foreign M is not handed to the diagnosis, and the card names why", () => {
  const measured = installTrainCampaign({});
  harness.bridge.runTrainDiagnosis();
  assert.notEqual(S.caustic.trainResult, null, "no diagnosis (positive control)");
  assert.ok(
    !(S.caustic.trainEligibility?.reasons ?? []).includes("sampling-declaration-missing"),
    "the contract of this very M was not handed over (positive control)",
  );
  const own = S.caustic.lastTrainRecovery;

  // Every variant keeps the fit fingerprint: the string alone must not buy the contract.
  const missing = strings(S.lang).trainReason("sampling-declaration-missing");
  const foreign: [string, ContractVariant][] = [
    ["another ensemble", { identity: { measuredEnsembleDigest: "foreign-ensemble-digest" } }],
    ["another calibration", { identity: { measuredCalibrationDigest: "foreign-calibration-digest" } }],
    ["another generation recipe", { identity: { measuredGenerationRecipe: "foreign-recipe" } }],
    ["another campaign", { identity: { campaignFingerprint: "foreign-campaign" } }],
    ["an unknown campaign", { identity: { campaignFingerprint: "" } }],
    ["another estimator product", { evidenceSource: "delivered-sample" }],
  ];
  for (const [label, variant] of foreign) {
    installTrainCampaign(variant);
    assert.equal((S.project.sourceRecovery as { inputIdentity: { fitFingerprint: string } }).inputIdentity.fitFingerprint, measured.campaign.fingerprint);
    harness.bridge.runTrainDiagnosis();
    assert.notEqual(S.caustic.trainResult, null, `${label}: the nominal diagnosis must still run`);
    assert.ok(
      (S.caustic.trainEligibility?.reasons ?? []).includes("sampling-declaration-missing"),
      `${label}: a contract of a foreign M was handed to the diagnosis`,
    );
    assert.ok(
      (S.caustic.trainResult?.blockedReason ?? "").includes(missing),
      `${label}: the card does not name the missing declaration`,
    );
    const held = S.caustic.lastTrainRecovery;
    assert.ok(held !== null, `${label}: the diagnosis was not stored`);
    assert.equal(held.result.uncertainty, null, `${label}: an assessment ran on a foreign contract`);
    assert.equal(held.identity?.evidenceDigest ?? null, null, `${label}: R names a contract that was not used`);
  }

  // The own contract: the full assessment ran on it, and its R names it.
  assert.ok(own !== null, "the own diagnosis was not stored");
  assert.notEqual(own.result.uncertainty, null, "the full assessment did not run on the own contract");
  assert.equal(own.identity?.evidenceDigest, recoveryEvidenceSample().evidence.evidenceDigest, "R does not name the contract that was used");
});

test("R07/every diagnosis arrives unconfirmed and not adopted, also for an unchanged R", () => {
  installTrainCampaign({});
  harness.bridge.runTrainDiagnosis();
  harness.bridge.setTrainReviewConfirmed(true);
  assert.equal(S.caustic.trainResult?.reviewConfirmed, true, "the release was not taken (positive control)");
  markAdopted();
  const first = S.caustic.lastTrainRecovery;

  const returned: unknown = harness.bridge.runTrainDiagnosis();
  // Synchronous: the new diagnosis is on screen before anything else can run.
  assert.equal(returned, undefined, "the diagnosis no longer runs synchronously");
  assert.equal(S.caustic.trainResult?.reviewConfirmed, false, "a new diagnosis kept the release of the previous one");
  assert.equal(S.caustic.trainResult?.adopted, false, "a new diagnosis kept the adoption mark of the previous one");
  const second = S.caustic.lastTrainRecovery;
  assert.ok(first !== null && second !== null, "the diagnoses were not stored");
  assert.notEqual(second, first, "the second diagnosis holds no result of its own");
  assert.equal(compareCampaignIdentity(second.identity, first.identity), "same", "the premise of this probe is an unchanged R");
});

test("R07/the release is refused for an R that no longer belongs to the contract or the fit on screen", () => {
  const measured = installTrainCampaign({});
  harness.bridge.runTrainDiagnosis();
  const stale = S.caustic.lastTrainRecovery;

  // Same M, another archived sampling declaration (e.g. a source import replaced the record).
  const declared = { ...INDEPENDENT_SAMPLING, measurementIndependenceConfirmed: false };
  S.project = { ...S.project, sourceRecovery: archivedContract(measured, { sampling: declared }) } as ModeForgeProject;
  harness.bridge.setTrainReviewConfirmed(true);
  assert.equal(S.caustic.trainResult?.reviewConfirmed, false, "the release went to an R of another contract");
  const fresh = S.caustic.lastTrainRecovery;
  assert.ok(stale !== null && fresh !== null, "no fresh diagnosis for the contract on screen");
  assert.notEqual(fresh, stale, "the foreign back-calculation stayed on screen");
  assert.deepEqual(fresh.identity?.sampling, declared, "the fresh diagnosis does not hold the contract on screen");
  // Positive control: the fresh R belongs, so its release goes through.
  harness.bridge.setTrainReviewConfirmed(true);
  assert.equal(S.caustic.trainResult?.reviewConfirmed, true, "the release of a current R was refused");

  // Another fit on screen that did not drop the card: the held R names another M.
  harness.bridge.setTrainReviewConfirmed(false);
  S.caustic = { ...S.caustic, fit: { ...measured.campaign, fingerprint: "another-fit" } };
  harness.bridge.setTrainReviewConfirmed(true);
  assert.equal(S.caustic.trainResult?.reviewConfirmed, false, "the release went to an R of another fit");
  assert.ok(
    (S.caustic.trainEligibility?.reasons ?? []).includes("sampling-declaration-missing"),
    "the fresh diagnosis for the other fit still used the contract of the first one",
  );
});

// ---------------------------------------------------------------------------
// R05: the project writers - setProject (pure beamline change, source change,
// own adoption), the JSON project import and the preset switch. R08: the direct
// and the in-card adoption. The shipping regions run; probes read what the
// campaign, the project, the notes and P look like afterwards.
// ---------------------------------------------------------------------------

/** The example campaign on the card with a diagnosis whose release was taken (R07 path). */
function releasedDiagnosis(contract: ContractVariant = {}): MeasuredSourceProjectSection {
  const measured = installTrainCampaign(contract);
  harness.bridge.runTrainDiagnosis();
  harness.bridge.setTrainReviewConfirmed(true);
  assert.equal(S.caustic.trainResult?.reviewConfirmed, true, "the release was not taken (positive control)");
  return measured;
}

/** A fit job that holds busy and the bar under the next F ticket, without resetting anything else. */
function holdRunningFit(): MarkedOwner {
  const owner: MarkedOwner = { kind: "F", ticket: S.caustic.tickets.F + 1 };
  const progress: CausticProgress = { phase: "fit", done: 0, total: 0, label: "", startedAt: 1 };
  S.caustic = {
    ...S.caustic,
    tickets: { ...S.caustic.tickets, F: owner.ticket },
    busy: true,
    phase: "fit",
    busyOwner: owner,
    progress,
    progressOwner: owner,
  };
  return owner;
}

const EXAMPLE_PROJECT_TEXT = (): string => readFileSync(join(process.cwd(), "examples/measured-source.modeforge.json"), "utf8");

test("R05/a pure beamline change keeps observations, fit and recovery, plans P anew and overtakes a waiting import", async () => {
  const measured = installTrainCampaign({});
  harness.bridge.runTrainDiagnosis();
  const observations = { "row-1": { frameId: "row-1" } } as unknown as typeof S.caustic.observations;
  S.caustic = { ...S.caustic, observations };
  const held = S.caustic.lastTrainRecovery;
  const view = S.caustic.trainResult;
  assert.ok(held !== null && view !== null, "no diagnosis (positive control)");
  const k1 = harness.bridge.causticPropagationKey();

  changeLens(300);
  const k2 = harness.bridge.causticPropagationKey();
  assert.notEqual(k2, k1, "the lens change did not change the propagation input");
  assert.equal(S.caustic.observations, observations, "a beamline change dropped the observations");
  assert.equal(S.caustic.fit, measured.campaign, "a beamline change dropped the fit");
  assert.equal(S.caustic.ensemble, measured.ensemble);
  assert.equal(S.caustic.lastTrainRecovery, held, "a beamline change dropped the back-calculation");
  assert.equal(S.caustic.trainResult, view);
  assert.equal(harness.bridge.propagation().key, k2, "P was not planned for the new beamline");
  assert.equal(harness.bridge.timers.pending(), 1);

  // A project commit overtakes a waiting import (replacement table).
  harness.reset();
  S.project = measuredProject();
  const held2 = heldBundleFile("a.mfbundle", campaignBundle("1.5", "row-a"));
  const importA = harness.bridge.importCausticBundleFile(held2.file);
  assert.equal(S.caustic.busyOwner?.kind, "I", "the import does not hold busy (positive control)");
  changeLens(300);
  assert.equal(S.caustic.busy, false, "the overtaken import kept busy");
  assert.equal(S.caustic.bundleNote, strings(S.lang).causticJobDiscarded("I", "beamline"));
  const after = S.caustic;
  held2.release();
  await importA;
  assert.equal(S.caustic, after, "the overtaken import adopted its bundle after all");
});

test("R05/a project import takes its measurement archive over; without one the campaign is emptied with a notice", () => {
  releasedDiagnosis();
  const T = strings(S.lang);
  const previousFit = S.caustic.fit;
  S.caustic = {
    ...S.caustic,
    files: [{ sourceFileId: "source-1", fileName: "a.tif", pageCount: 1, omeKind: "unique", warnings: [], loaded: true }],
    rows: [{ id: "row-1", sourceFileId: "source-1", fileName: "a.tif", pageIndex: 0, zMm: "1.5", groupId: "g", included: true }],
    observations: { "row-1": { frameId: "row-1" } } as unknown as typeof S.caustic.observations,
    wavelengthUm: "0.5",
    reviewHandoffConfirmed: true,
    adoptedFit: previousFit,
    adoptedEnsemble: S.caustic.ensemble,
    handoffNote: true,
    trainDraftCampaign: "campaign-of-the-previous-session",
  };

  // With an archive: the imported fit and ensemble are the campaign now, as one pair.
  S.importDraft = EXAMPLE_PROJECT_TEXT();
  harness.bridge.applyImport();
  const archive = S.project.measuredSource as MeasuredSourceProjectSection;
  assert.ok(archive !== undefined && archive !== null, "the import did not reach the project (positive control)");
  assert.equal(S.caustic.fit, archive.campaign, "the imported measurement archive was not taken over");
  assert.equal(S.caustic.ensemble, archive.ensemble);
  assert.notEqual(S.caustic.fit, previousFit);
  assert.deepEqual(S.caustic.files, [], "files of the previous campaign survived the import");
  assert.deepEqual(S.caustic.rows, []);
  assert.deepEqual(S.caustic.observations, {});
  assert.equal(S.caustic.wavelengthUm, initialState().caustic.wavelengthUm, "a calibration entry of the previous campaign survived");
  assert.equal(S.caustic.reviewHandoffConfirmed, false, "a session confirmation survived the import");
  assert.equal(S.caustic.adoptedFit, null);
  assert.equal(S.caustic.adoptedEnsemble, null);
  assert.equal(S.caustic.handoffNote, false);
  assert.equal(S.caustic.lastTrainRecovery, null, "the back-calculation of the previous campaign survived");
  assert.equal(S.caustic.trainResult, null);
  assert.equal(S.caustic.setupMode, "direct", "an unknown train owner kept the train setup");
  assert.deepEqual(S.caustic.trainDraft, initialMeasurementTrainDraft());
  assert.equal(S.caustic.bundleNote, T.causticProjectArchiveAdopted);
  assert.equal(harness.bridge.propagation().key, harness.bridge.causticPropagationKey(), "P was not planned for the imported project");
  assert.equal(harness.bridge.timers.pending(), 1);

  // Without an archive, over a running fit: the fit job goes with its notice and the campaign is emptied.
  const fitOwner = holdRunningFit();
  S.importDraft = JSON.stringify(PRESETS[1].make());
  harness.bridge.applyImport();
  assert.equal(S.project.measuredSource, undefined, "the second import did not reach the project (positive control)");
  assert.equal(S.caustic.fit, null, "the campaign was not emptied");
  assert.equal(S.caustic.ensemble, null);
  assert.equal(S.caustic.busy, false, "the replaced fit kept busy");
  assert.equal(S.caustic.busyOwner, null);
  assert.equal(S.caustic.progress, null);
  assert.ok(S.caustic.tickets.F > fitOwner.ticket, "the running fit was not replaced");
  assert.equal(S.caustic.bundleNote, `${T.causticJobDiscarded("F", "project-import")} ${T.causticProjectCampaignCleared}`);
  assert.equal(S.caustic.envelope, null);
  assert.equal(harness.bridge.propagation().key, null);
  assert.equal(harness.bridge.timers.pending(), 0, "a plan of the previous project survived the import");
});

test("R05/a preset switch replaces running jobs and synchronises P: no old envelope under the new project", async () => {
  runningFit();
  S.project = measuredProject();
  const request = await startPropagation();
  const e1 = envelopeFor("E(K1)");
  harness.worker.deliver(request.requestId, propagated(request, e1));
  await settle();
  assert.equal(S.caustic.envelope, e1, "the current answer was not shown (positive control)");
  const measured = exampleMeasuredSource();
  S.caustic = { ...S.caustic, fit: measured.campaign, ensemble: measured.ensemble, adoptedFit: measured.campaign, adoptedEnsemble: measured.ensemble, handoffNote: true };
  const tokenBefore = harness.bridge.propagation().token;

  harness.bridge.actions.preset("telescope");
  assert.equal(S.presetId, "telescope");
  assert.equal(S.caustic.envelope, null, "E(K1) is still on screen under the preset's project");
  assert.ok(harness.bridge.propagation().token > tokenBefore, "P was not reset");
  assert.equal(harness.bridge.propagation().key, null, "a plan for the previous project survived");
  assert.equal(harness.bridge.timers.pending(), 0);
  assert.equal(S.caustic.busy, false, "the running fit kept busy");
  assert.equal(S.caustic.bundleNote, strings(S.lang).causticJobDiscarded("F", "preset"));
  // A preset states no measurement: the campaign stays, the handoff marks of the old project go.
  assert.equal(S.caustic.fit, measured.campaign, "the preset emptied the campaign");
  assert.equal(S.caustic.ensemble, measured.ensemble);
  assert.equal(S.caustic.adoptedFit, null, "the handoff marks outlived the project that held the handoff");
  assert.equal(S.caustic.handoffNote, false);

  // The late answer of the old run stays without effect.
  harness.bridge.syncCausticPropagation();
  assert.equal(S.caustic.envelope, null);
});

test("R05/a changed archived record drops a back-calculation that no longer belongs; an unchanged one keeps it", () => {
  const measured = installTrainCampaign({});
  harness.bridge.runTrainDiagnosis();
  const held = S.caustic.lastTrainRecovery;
  assert.ok(held !== null, "no diagnosis (positive control)");
  S.caustic = { ...S.caustic, adoptedFit: measured.campaign, adoptedEnsemble: measured.ensemble, handoffNote: true };

  // Positive control: a project change that keeps the record keeps R.
  changeLens(300);
  assert.equal(S.caustic.lastTrainRecovery, held, "an unchanged record dropped the back-calculation");

  // A source change swaps the record (as a source import does): the same M, another sampling declaration.
  const declared = { ...INDEPENDENT_SAMPLING, measurementIndependenceConfirmed: false };
  harness.bridge.setProject((project) => {
    project.sourceRecovery = archivedContract(measured, { sampling: declared });
  }, "source");
  const fresh = S.caustic.lastTrainRecovery;
  assert.notEqual(fresh, held, "a back-calculation of the replaced record stayed on the card");
  assert.ok(fresh !== null, "the open card states no fresh diagnosis");
  assert.deepEqual(fresh.identity?.sampling, declared, "the fresh diagnosis does not hold the record on screen");
  assert.equal(S.caustic.trainResult?.reviewConfirmed, false);
  assert.equal(harness.bridge.trainRecoveryCurrent(), true);
  assert.equal(S.caustic.adoptedFit, null, "the handoff marks outlived the source change");
  assert.equal(S.caustic.handoffNote, false);
  assert.equal(S.caustic.fit, measured.campaign, "a source change dropped the fit");
});

test("R08/the own bound adoption succeeds, marks adopted and keeps R as its own", () => {
  const T = strings(S.lang);
  // stage 5c I2: two variants ("the archived stamp", "a stamp the package
  // recipe forms anew") -> one; the stale stamp is now a damaged archive,
  // refused by name below (the package validates the archived section in full
  // instead of the record builder re-forming a stamp it was handed).
  for (const [label, variant] of [["the archived stamp", {}]] as [string, ContractVariant][]) {
    releasedDiagnosis(variant);
    S.caustic = { ...S.caustic, reviewHandoffConfirmed: true, adoptedFit: S.caustic.fit, adoptedEnsemble: S.caustic.ensemble, handoffNote: true };
    const projectBefore = S.project;
    harness.bridge.adoptRecoveredSourceFromCard();
    assert.deepEqual(S.caustic.errs, [], `${label}: the adoption was refused`);
    assert.notEqual(S.project, projectBefore, `${label}: nothing was adopted (positive control)`);
    const record = S.project.sourceRecovery as { recovered?: { status?: string } };
    assert.equal(record.recovered?.status, "calculated", `${label}: the project holds no calculated record`);
    assert.equal(S.caustic.trainResult?.adopted, true, `${label}: the adoption is not marked`);
    assert.equal(S.caustic.bundleNote, T.trainSourceAdoptedNote);
    assert.equal(S.caustic.adoptedFit, null, `${label}: the direct handoff marks outlived the recovered adoption`);
    assert.equal(S.caustic.handoffNote, false);
    assert.equal(S.caustic.reviewHandoffConfirmed, true, `${label}: the fit's confirmation went with the adoption`);
    assert.equal(harness.bridge.propagation().key, harness.bridge.causticPropagationKey(), `${label}: P was not planned for the adopted source`);

    // The adoption did not invalidate itself: R belongs to the record it wrote.
    const own = S.caustic.lastTrainRecovery;
    assert.equal(harness.bridge.trainRecoveryCurrent(), true, `${label}: the own adoption made its own R foreign`);
    harness.bridge.setTrainReviewConfirmed(false);
    harness.bridge.setTrainReviewConfirmed(true);
    assert.equal(S.caustic.lastTrainRecovery, own, `${label}: a later release check dropped the own back-calculation`);
    assert.equal(S.caustic.trainResult?.adopted, true);
  }

  // stage 5c I2: a stale evidence-digest stamp -> a damaged archive: named
  // next to the buttons, not handed to the diagnosis, no fallback to fresh
  // declarations, and the adoption writes nothing.
  releasedDiagnosis({ evidenceStamp: "stamp-of-an-older-writer" });
  const named = S.caustic.trainResult?.contractReasons ?? [];
  assert.equal(named.length, 1, "a stale stamp must be named once");
  assert.ok(
    named[0].startsWith(`${renderRecoveryReason("contract-archive-damaged", S.lang)} (`),
    `a stale stamp must be named as a damaged archive, with the validator's findings: ${JSON.stringify(named)}`,
  );
  assert.equal(S.caustic.lastTrainRecovery?.contract, null, "a damaged archive was handed to the diagnosis");
  const projectBefore = S.project;
  harness.bridge.adoptRecoveredSourceFromCard();
  assert.equal(S.project, projectBefore, "a damaged archive bought a source");
  assert.equal(S.caustic.errs.length, 1, "the refusal of the damaged archive must be named");
  assert.equal(S.caustic.trainResult?.adopted, false, "a refused adoption must not be marked");
});

test("R08/a foreign R is refused by name and the project stays unchanged", () => {
  const T = strings(S.lang);
  const refusal = T.trainSourceRefusedNote(T.trainReason("recovery-foreign"));
  const measured = releasedDiagnosis();
  const held = S.caustic.lastTrainRecovery;
  // The record on screen changed under the card without a project writer (e.g. a restored snapshot).
  const declared = { ...INDEPENDENT_SAMPLING, measurementIndependenceConfirmed: false };
  S.project = { ...S.project, sourceRecovery: archivedContract(measured, { sampling: declared }) } as ModeForgeProject;
  const projectBefore = S.project;

  harness.bridge.adoptRecoveredSourceFromCard();
  assert.equal(S.project, projectBefore, "a foreign back-calculation reached the project");
  assert.deepEqual(S.caustic.errs, [refusal], "the refusal does not name the foreign back-calculation");
  assert.notEqual(S.caustic.lastTrainRecovery, held, "the foreign back-calculation stayed on the card");
  assert.equal(S.caustic.trainResult?.adopted, false);
  assert.equal(S.caustic.trainResult?.reviewConfirmed, false, "the fresh diagnosis arrived released");
  assert.equal(harness.bridge.trainRecoveryCurrent(), true, "the fresh diagnosis does not belong to what is on screen");

  // The measurement-plane adoption takes no verdict from a foreign diagnosis either.
  S.project = { ...S.project, sourceRecovery: archivedContract(measured) } as ModeForgeProject;
  const again = S.project;
  harness.bridge.adoptMeasuredSourceFromCard();
  assert.equal(S.project, again, "a foreign diagnosis's verdict adopted the measurement plane");
  assert.deepEqual(S.caustic.errs, [refusal]);
  assert.equal(S.caustic.adoptedFit, null);
});

test("R08/the direct adoption names its pair and clears the card's adoption mark; the fit's confirmation stays", () => {
  releasedDiagnosis();
  harness.bridge.adoptRecoveredSourceFromCard();
  assert.equal(S.caustic.trainResult?.adopted, true, "the recovered adoption did not happen (positive control)");
  S.caustic = { ...S.caustic, reviewHandoffConfirmed: true };
  const fit = S.caustic.fit;
  const ensemble = S.caustic.ensemble;

  harness.bridge.adoptMeasuredSourceFromCard();
  assert.equal(S.caustic.adoptedFit, fit, "the direct adoption does not name its fit");
  assert.equal(S.caustic.adoptedEnsemble, ensemble);
  assert.equal(S.caustic.handoffNote, true);
  assert.equal(S.caustic.trainResult?.adopted, false, "the card still claims the recovered source the project no longer holds");
  assert.equal(S.caustic.reviewHandoffConfirmed, true, "the fit's confirmation went with the adoption");
  assert.equal(S.caustic.bundleNote, strings(S.lang).trainMeasuredAdoptedNote);
  const measured = S.project.measuredSource as MeasuredSourceProjectSection;
  assert.equal(measured.campaign, fit, "fit and ensemble were not adopted as one pair");
  assert.equal(measured.ensemble, ensemble);
});

// ---------------------------------------------------------------------------
// R09: the input commits of the tab. Every probe drives a shipping handler -
// an action entry (R09.4), a field case (R09.5), the text-field commit (R09.6),
// the override (R09.2) or a train control (R09.3) - and reads which jobs, data,
// notices, V and P are left. The campaign is the shipped example with a
// diagnosis on the card and three observed rows of one file.
//
// These probes were written before R11: where a probe needs a running
// observation, it states it the way R11 holds it (its O ticket as busy and bar
// owner), like holdRunningFit. The wavelength/z_ref probe runs the real R11
// round; the R11/ probes below drive that round against these same inputs.
// ---------------------------------------------------------------------------

type CampaignRow = (typeof S.caustic.rows)[number];

const R09_FILE = { sourceFileId: "source-1", fileName: "campaign.tif", pageCount: 3, omeKind: "unique", warnings: [], loaded: true } as const;

function r09Row(id: string, pageIndex: number, zMm: string, extra: Partial<CampaignRow> = {}): CampaignRow {
  return { id, sourceFileId: "source-1", fileName: "campaign.tif", pageIndex, zMm, groupId: `z:${zMm}`, included: true, ...extra };
}

/** A frame observation as far as these probes read it; a `blocked` frame is one an override may lift. */
function frameObservation(frameId: string, planeStatus: "ok" | "blocked"): unknown {
  return { frameId, fingerprint: `fp-${frameId}`, planeStatus, planeReasons: planeStatus === "blocked" ? ["coverage-low"] : [], warnings: [] };
}

function observed(request: MarkedWorkerRequest, frameId: string): unknown {
  return { op: "observe", ok: true, result: frameObservation(frameId, "ok"), render: { kind: "none" }, errors: [] };
}

/** Everything an input commit can take down: diagnosis, released fit, three observations, an open viewer. */
function observedCampaign(rows: CampaignRow[] = [r09Row("row-1", 0, "1"), r09Row("row-2", 1, "2"), r09Row("row-3", 2, "2")]) {
  installTrainCampaign({});
  harness.bridge.runTrainDiagnosis();
  assert.ok(S.caustic.lastTrainRecovery !== null && S.caustic.trainResult !== null, "no diagnosis (positive control)");
  const observations = {
    "row-1": frameObservation("row-1", "blocked"),
    "row-2": frameObservation("row-2", "ok"),
    "row-3": frameObservation("row-3", "ok"),
  } as unknown as typeof S.caustic.observations;
  S.caustic = { ...S.caustic, files: [{ ...R09_FILE, warnings: [] }], rows, observations, reviewHandoffConfirmed: true };
  harness.bridge.causticFiles.set("source-1", { name: "campaign.tif", size: 4096, lastModified: 9, arrayBuffer: async () => new ArrayBuffer(16) });
  const observer = openViewer();
  return { observations, observer, generation: harness.bridge.viewerGeneration(), token: harness.bridge.propagation().token };
}

/** The observation R11 will run: its own O ticket holds busy and the bar. */
function holdRunningObservation(): MarkedOwner {
  const owner: MarkedOwner = { kind: "O", ticket: S.caustic.tickets.O + 1 };
  const progress: CausticProgress = { phase: "observe", done: 1, total: 3, label: "campaign.tif", startedAt: 1 };
  S.caustic = {
    ...S.caustic,
    tickets: { ...S.caustic.tickets, O: owner.ticket },
    busy: true,
    phase: "observe",
    busyOwner: owner,
    progress,
    progressOwner: owner,
  };
  return owner;
}

function assertFitAndRecoveryGone(label: string): void {
  assert.equal(S.caustic.fit, null, `${label}: the fit computed with the previous input stayed`);
  assert.equal(S.caustic.ensemble, null, `${label}: the ensemble stayed`);
  assert.deepEqual(S.caustic.groups, [], `${label}: the groups stayed`);
  assert.equal(S.caustic.reviewHandoffConfirmed, false, `${label}: the fit's confirmation stayed`);
  assert.equal(S.caustic.lastTrainRecovery, null, `${label}: the back-calculation stayed`);
  assert.equal(S.caustic.trainResult, null, `${label}: the card's view stayed`);
  assert.equal(S.caustic.trainEligibility, null, `${label}: the release decision stayed`);
}

function assertObservationReplaced(owner: MarkedOwner, reason: string, label: string): void {
  assert.ok(S.caustic.tickets.O > owner.ticket, `${label}: the running observation kept its ticket`);
  assert.equal(S.caustic.busy, false, `${label}: the replaced observation kept busy`);
  assert.equal(S.caustic.busyOwner, null, `${label}: the replaced observation still owns busy`);
  assert.equal(S.caustic.progress, null, `${label}: the replaced observation kept its bar`);
  assert.equal(S.caustic.progressOwner, null, `${label}: the replaced observation still owns the bar`);
  assert.equal(S.caustic.bundleNote, strings(S.lang).causticJobDiscarded("O", reason), `${label}: the replaced observation has no notice`);
}

/** P was reset (token moved on) and planned again for the project on screen. */
function assertPropagationReplanned(tokenBefore: number, label: string): void {
  assert.equal(harness.bridge.timers.pending(), 1, `${label}: the envelope level went and nothing planned P again`);
  assert.ok(harness.bridge.propagation().token > tokenBefore, `${label}: P was not reset`);
  assert.equal(harness.bridge.propagation().key, harness.bridge.causticPropagationKey(), `${label}: P was not planned for the project on screen`);
}

test("R09/single and bulk inclusion replace a running observation, drop fit and recovery and keep every observation", () => {
  const cases: [string, () => void, boolean[]][] = [
    ["one row's checkbox", () => harness.bridge.actions["caustic-row-include"]("row-2"), [true, false, true]],
    ["select none", () => harness.bridge.actions["caustic-table-include-none"](""), [false, false, false]],
    ["a z group's none", () => harness.bridge.actions["caustic-table-group-include-none"]("z:2"), [true, false, false]],
  ];
  for (const [label, commit, included] of cases) {
    const { observations, observer, generation, token } = observedCampaign();
    const owner = holdRunningObservation();
    commit();
    assert.deepEqual(
      S.caustic.rows.map((row) => row.included),
      included,
      `${label}: the inclusion was not taken (positive control)`,
    );
    assert.equal(S.caustic.observations, observations, `${label}: an inclusion change dropped observations that are still valid`);
    assertFitAndRecoveryGone(label);
    assertObservationReplaced(owner, "inclusion", label);
    assertViewerClosed(observer, generation);
    assertPropagationReplanned(token, label);
  }

  // Back to all included: the same row again, with its effects; then all included is an unchanged input.
  observedCampaign([r09Row("row-1", 0, "1", { included: false }), r09Row("row-2", 1, "2"), r09Row("row-3", 2, "2")]);
  harness.bridge.actions["caustic-table-include-all"]("");
  assert.deepEqual(
    S.caustic.rows.map((row) => row.included),
    [true, true, true],
  );
  assert.equal(S.caustic.fit, null, "including a row again kept the fit");
  const before = S.caustic;
  harness.bridge.actions["caustic-table-include-all"]("");
  harness.bridge.actions["caustic-row-include"]("no-such-row");
  assert.equal(S.caustic, before, "an unchanged inclusion wrote into the state");
});

test("R09/an override replaces a running observation and drops fit and recovery; the other observations stay", () => {
  const { observations, observer, generation, token } = observedCampaign();
  const owner = holdRunningObservation();
  S.caustic = { ...S.caustic, selectedRowId: "row-1", overrideOpen: true, overrideReason: "checked on the bench" };

  harness.bridge.applySelectedOverride();
  const lifted = S.caustic.observations["row-1"] as unknown as { planeStatus: string; override?: { reason: string } };
  assert.equal(lifted.planeStatus, "review", "the override was not applied (positive control)");
  assert.equal(lifted.override?.reason, "checked on the bench");
  assert.equal(S.caustic.observations["row-2"], observations["row-2"], "an override dropped another observation");
  assert.equal(S.caustic.observations["row-3"], observations["row-3"], "an override dropped another observation");
  assert.equal(S.caustic.overrideOpen, false);
  assert.equal(S.caustic.overrideReason, "");
  assertFitAndRecoveryGone("override");
  assertObservationReplaced(owner, "inclusion", "override");
  assertViewerClosed(observer, generation);
  assertPropagationReplanned(token, "override");

  // Without a reason nothing is overridden and nothing is discarded.
  S.caustic = { ...S.caustic, selectedRowId: "row-2", overrideOpen: true, overrideReason: "  " };
  const before = S.caustic;
  harness.bridge.applySelectedOverride();
  assert.equal(S.caustic, before, "an override without a reason changed the state");
});

test("R09/OME-z adoption: a moved z replaces a running observation, a moved group only the fit, a stripped suggestion nothing", () => {
  // A moved z is an observation input.
  let scene = observedCampaign([
    r09Row("row-1", 0, "", { groupId: "", derivedZMm: "2.5" }),
    r09Row("row-2", 1, "2"),
    r09Row("row-3", 2, "2"),
  ]);
  let owner = holdRunningObservation();
  harness.bridge.actions["caustic-accept-derived-z"]("");
  assert.equal(S.caustic.rows[0].zMm, "2.5", "the suggested z was not adopted (positive control)");
  assert.equal(S.caustic.rows[0].groupId, "z:2.5");
  assert.equal(S.caustic.rows[0].derivedZMm, undefined);
  assert.deepEqual(S.caustic.observations, {}, "a moved z kept the frames observed under the old z");
  assertFitAndRecoveryGone("moved z");
  assertObservationReplaced(owner, "observation-input", "moved z");
  assertViewerClosed(scene.observer, scene.generation);
  assertPropagationReplanned(scene.token, "moved z");

  // A moved group only: the observation keeps running, the frames stay, the fit level goes.
  scene = observedCampaign([r09Row("row-1", 0, "1"), r09Row("row-2", 1, "2", { groupId: "", derivedZMm: "2.25" }), r09Row("row-3", 2, "2")]);
  owner = holdRunningObservation();
  const progress = S.caustic.progress;
  harness.bridge.actions["caustic-table-group-adopt-ome-z"]("z:2");
  assert.equal(S.caustic.rows[1].zMm, "2", "a z the operator typed was overwritten");
  assert.equal(S.caustic.rows[1].groupId, "z:2", "the group was not filled (positive control)");
  assert.equal(S.caustic.observations, scene.observations, "a moved group dropped the frames");
  assertFitAndRecoveryGone("moved group");
  assert.equal(S.caustic.tickets.O, owner.ticket, "a moved group replaced the running observation");
  assert.deepEqual(S.caustic.busyOwner, owner);
  assert.equal(S.caustic.progress, progress);
  assert.equal(S.caustic.bundleNote, null);
  assertPropagationReplanned(scene.token, "moved group");

  // Only a suggestion next to a typed z and group: no input moves, nothing is discarded.
  scene = observedCampaign([r09Row("row-1", 0, "1"), r09Row("row-2", 1, "2"), r09Row("row-3", 2, "2", { derivedZMm: "2.5" })]);
  const fit = S.caustic.fit;
  const recovery = S.caustic.lastTrainRecovery;
  const tickets = S.caustic.tickets;
  harness.bridge.actions["caustic-table-group-adopt-ome-z"]("z:2");
  assert.equal(S.caustic.rows[2].derivedZMm, undefined, "the suggestion was not stripped (positive control)");
  assert.equal(S.caustic.fit, fit, "a stripped suggestion dropped the fit");
  assert.equal(S.caustic.lastTrainRecovery, recovery, "a stripped suggestion dropped the back-calculation");
  assert.equal(S.caustic.tickets, tickets);
  assert.equal(S.caustic.viewerOpen, true);
  assert.equal(harness.bridge.viewerGeneration(), scene.generation, "a stripped suggestion moved V");
  assert.equal(harness.bridge.timers.pending(), 0, "a stripped suggestion planned P");
  // Nothing left to adopt: an unchanged input, no repaint.
  const before = S.caustic;
  const renders = harness.bridge.rerenderLog.length;
  harness.bridge.actions["caustic-accept-derived-z"]("");
  assert.equal(S.caustic, before);
  assert.equal(harness.bridge.rerenderLog.length, renders, "an adoption with nothing to adopt repainted");
});

test("R09/camera statements, pitch, z/page, flat field and background replace a running observation, empty the frames and move V and P", () => {
  const confirm = harness.browser.window;
  const cases: [string, () => unknown, () => boolean][] = [
    ["mapping", () => harness.bridge.actions["caustic-mapping-confirm"](""), () => S.caustic.mappingConfirmed],
    ["LUT", () => harness.bridge.actions["caustic-lut-confirm"](""), () => S.caustic.cameraLutKnown],
    ["linearity", () => harness.bridge.actions["caustic-linearity-confirm"](""), () => S.caustic.detectorLinearityConfirmed],
    ["camera preset", () => harness.bridge.actions["caustic-camera-preset"](""), () => S.caustic.flatFieldStatus === "verified-negligible"],
    ["flat field", () => harness.bridge.applyField("causticFlatField", "applied"), () => S.caustic.flatFieldStatus === "applied"],
    ["background", () => harness.bridge.applyField("causticBackgroundMethod", "none"), () => S.caustic.backgroundMethod === "none"],
    ["pitch", () => harness.bridge.commitCausticTextParam("causticPitchX", "5.5"), () => S.caustic.pitchX === "5.5"],
    ["z", () => harness.bridge.commitCausticTextParam("causticZ-row-2", "7"), () => S.caustic.rows[1].zMm === "7"],
    ["page", () => harness.bridge.commitCausticTextParam("causticPage-row-3", "1"), () => S.caustic.rows[2].pageIndex === 0],
  ];
  for (const [label, commit, taken] of cases) {
    const { observer, generation, token } = observedCampaign();
    const owner = holdRunningObservation();
    confirm.setConfirmAnswer(true);
    commit();
    assert.ok(taken(), `${label}: the new value was not taken (positive control)`);
    assert.deepEqual(S.caustic.observations, {}, `${label}: frames observed under the old value stayed`);
    assert.equal(S.caustic.discardedObservationCount, 3, `${label}: the discarded frames were not counted`);
    assertFitAndRecoveryGone(label);
    assertObservationReplaced(owner, "observation-input", label);
    assertViewerClosed(observer, generation);
    assertPropagationReplanned(token, label);
  }

  // A declined question keeps everything; the same value again is an unchanged input.
  observedCampaign();
  const owner = holdRunningObservation();
  confirm.setConfirmAnswer(false);
  const before = S.caustic;
  assert.equal(harness.bridge.commitCausticTextParam("causticPitchX", "5.5"), false);
  assert.equal(S.caustic, before, "a declined pitch change discarded measurement work");
  assert.deepEqual(S.caustic.busyOwner, owner);
  assert.equal(harness.bridge.applyField("causticFlatField", S.caustic.flatFieldStatus), false);
  assert.equal(harness.bridge.applyField("causticBackgroundMethod", S.caustic.backgroundMethod), false);
  harness.bridge.actions["caustic-camera-reset"]("");
  assert.equal(S.caustic, before, "an unchanged camera input wrote into the state");
  confirm.setConfirmAnswer(false);
});

test("R09/wavelength and z_ref during a running observation: it goes on and completes, fit and recovery go, P is planned again", async () => {
  installTrainCampaign({});
  harness.bridge.runTrainDiagnosis();
  assert.ok(S.caustic.lastTrainRecovery !== null, "no diagnosis (positive control)");
  const key = harness.bridge.causticPropagationKey();
  const propagation = await startPropagation();
  harness.worker.deliver(propagation.requestId, propagated(propagation, envelopeFor("E(K)")));
  await settle();
  assert.notEqual(S.caustic.envelope, null, "the project's envelope is not on screen (positive control)");
  S.caustic = { ...S.caustic, files: [{ ...R09_FILE, warnings: [] }], rows: [r09Row("row-1", 0, "1"), r09Row("row-2", 1, "2")], reviewHandoffConfirmed: true };
  harness.bridge.causticFiles.set("source-1", { name: "campaign.tif", size: 4096, lastModified: 9, arrayBuffer: async () => new ArrayBuffer(16) });
  const observer = openViewer();
  const generation = harness.bridge.viewerGeneration();

  const round = harness.bridge.runObservation();
  const first = await harness.worker.next();
  assert.equal(first.op, "observe");
  assert.equal(first.zMm, 1);
  const ticket = S.caustic.tickets.O;
  const busyOwner = S.caustic.busyOwner;
  const token = harness.bridge.propagation().token;

  assert.equal(harness.bridge.commitCausticTextParam("causticWavelength", "0.8"), true);
  assert.equal(S.caustic.wavelengthUm, "0.8", "the wavelength was not taken (positive control)");
  // The observation carries neither the wavelength nor z_ref: it goes on.
  assert.equal(S.caustic.busy, true, "the wavelength took busy from the running observation");
  assert.equal(S.caustic.phase, "observe");
  assert.equal(S.caustic.tickets.O, ticket, "the wavelength replaced the running observation");
  assert.deepEqual(S.caustic.busyOwner, busyOwner);
  assert.notEqual(S.caustic.progress, null, "the wavelength took the observation's bar");
  assert.equal(S.caustic.bundleNote, null, "a job was reported as discarded");
  assertFitAndRecoveryGone("wavelength");
  // The envelope went with the fit level: P is reset and planned again for the unchanged project.
  assert.equal(S.caustic.envelope, null);
  assertPropagationReplanned(token, "wavelength");
  assert.equal(harness.bridge.propagation().key, key);
  assertViewerClosed(observer, generation);

  // The loop goes on with its next frame; z_ref changes while that one is out.
  harness.worker.deliver(first.requestId, observed(first, "row-1"));
  const second = await harness.worker.next();
  assert.equal(second.op, "observe", "the observation did not go on with its next frame");
  assert.equal(second.zMm, 2);
  assert.equal(harness.bridge.commitCausticTextParam("causticZRef", "5"), true);
  assert.equal(S.caustic.zRefMm, "5");
  assert.equal(S.caustic.busy, true, "z_ref took busy from the running observation");
  assert.equal(S.caustic.tickets.O, ticket, "z_ref replaced the running observation");
  harness.worker.deliver(second.requestId, observed(second, "row-2"));
  await round;
  assert.deepEqual(Object.keys(S.caustic.observations).sort(), ["row-1", "row-2"], "the observation did not complete");
  assert.deepEqual(S.caustic.errs, []);
  assert.equal(S.caustic.busy, false);

  // The planned P runs for the unchanged project and brings its envelope back.
  harness.bridge.timers.runAll();
  const again = await harness.worker.next();
  assert.equal(again.op, "propagate");
  assert.equal(again.identity, key);
  const envelope = envelopeFor("E(K) again");
  harness.worker.deliver(again.requestId, propagated(again, envelope));
  await settle();
  assert.equal(S.caustic.envelope, envelope);

  // The same rows for the observation R11 will run under its own ticket: it keeps ticket, busy, bar and frames.
  const scene = observedCampaign();
  const owner = holdRunningObservation();
  const progress = S.caustic.progress;
  for (const [key, value] of [["causticWavelength", "0.6"], ["causticZRef", "3"]] as const) {
    assert.equal(harness.bridge.commitCausticTextParam(key, value), true, `${key}: not taken (positive control)`);
    assert.equal(S.caustic.tickets.O, owner.ticket, `${key}: a ticketed observation was replaced`);
    assert.deepEqual(S.caustic.busyOwner, owner, `${key}: a ticketed observation lost busy`);
    assert.equal(S.caustic.progress, progress, `${key}: a ticketed observation lost its bar`);
    assert.equal(S.caustic.observations, scene.observations, `${key}: the frames were dropped`);
    assertFitAndRecoveryGone(key);
  }
});

test("R09/a train field or the setup switch keeps a running fit and its data, drops the recovery and overtakes a waiting import", async () => {
  const T = strings(S.lang);
  installTrainCampaign({});
  harness.bridge.runTrainDiagnosis();
  const held = S.caustic.lastTrainRecovery;
  assert.ok(held !== null, "no diagnosis (positive control)");
  const observations = { "row-1": frameObservation("row-1", "ok") } as unknown as typeof S.caustic.observations;
  S.caustic = { ...S.caustic, observations };
  const fitOwner = holdRunningFit();
  const fitProgress = S.caustic.progress;
  const fit = S.caustic.fit;
  const ensemble = S.caustic.ensemble;

  harness.bridge.trainControl("caustic-train-focal-length", "60");
  assert.equal(S.caustic.trainDraft.focalLengthMm, "60", "the train field was not taken (positive control)");
  assert.equal(S.caustic.tickets.F, fitOwner.ticket, "a train field replaced the running fit");
  assert.deepEqual(S.caustic.busyOwner, fitOwner, "a train field took busy from the running fit");
  assert.equal(S.caustic.progress, fitProgress);
  assert.equal(S.caustic.fit, fit, "a train field dropped the fit");
  assert.equal(S.caustic.ensemble, ensemble);
  assert.equal(S.caustic.observations, observations, "a train field dropped the observations");
  assert.notEqual(S.caustic.lastTrainRecovery, held, "the back-calculation of the previous train stayed");
  assert.equal(S.caustic.trainResult?.reviewConfirmed, false);
  assert.equal(S.caustic.bundleNote, T.trainSetupChanged);
  // The same value again is an unchanged input.
  const before = S.caustic;
  harness.bridge.trainControl("caustic-train-focal-length", "60");
  harness.bridge.trainControl("caustic-setup-mode", "train");
  assert.equal(S.caustic, before, "an unchanged train input wrote into the state");

  harness.bridge.trainControl("caustic-setup-mode", "direct");
  assert.equal(S.caustic.setupMode, "direct", "the setup switch was not taken (positive control)");
  assert.equal(S.caustic.lastTrainRecovery, null, "the back-calculation outlived the setup it was stated for");
  assert.deepEqual(S.caustic.busyOwner, fitOwner, "the setup switch took busy from the running fit");
  assert.equal(S.caustic.fit, fit, "the setup switch dropped the fit");
  assert.equal(S.caustic.observations, observations);

  // A waiting campaign import is overtaken by either, with its notice next to the card's own.
  const commits: [string, () => void, string][] = [
    ["train field", () => harness.bridge.trainControl("caustic-train-aperture-radius", "30"), `${T.causticJobDiscarded("I", "train-input")} ${T.trainSetupChanged}`],
    ["setup switch", () => harness.bridge.trainControl("caustic-setup-mode", "direct"), T.causticJobDiscarded("I", "train-input")],
  ];
  for (const [label, commit, note] of commits) {
    installTrainCampaign({});
    const waiting = heldBundleFile("a.mfbundle", campaignBundle("1.5", "row-a"));
    const importing = harness.bridge.importCausticBundleFile(waiting.file);
    assert.equal(S.caustic.busyOwner?.kind, "I", `${label}: the import does not hold busy (positive control)`);
    commit();
    assert.equal(S.caustic.busy, false, `${label}: the overtaken import kept busy`);
    assert.equal(S.caustic.bundleNote, note, `${label}: the overtaken import has no notice`);
    const after = S.caustic;
    waiting.release();
    await importing;
    assert.equal(S.caustic, after, `${label}: the overtaken import adopted its bundle after all`);
  }
});

test("R09/language, campaign power, display and unchanged inputs discard no measurement work", () => {
  const { observations, observer, generation } = observedCampaign();
  holdRunningObservation();
  const plan = harness.bridge.propagation();
  const kept = S.caustic;

  // The campaign power enters no fingerprint: written, nothing else.
  assert.equal(harness.bridge.commitCausticTextParam("causticPower", "2.5"), true);
  assert.equal(S.caustic.powerW, "2.5", "the power was not taken (positive control)");
  for (const field of ["tickets", "observations", "fit", "ensemble", "lastTrainRecovery", "trainResult", "busyOwner", "progress", "reviewHandoffConfirmed", "viewerOpen", "bundleNote"] as const) {
    assert.equal(S.caustic[field], kept[field], `the power changed ${field}`);
  }
  assert.equal(S.caustic.observations, observations);
  assert.equal(observer.disconnected, false, "the power disconnected the thumbnail observer");
  assert.equal(harness.bridge.viewerGeneration(), generation, "the power moved V");
  assert.deepEqual(harness.bridge.propagation(), plan, "the power touched P");
  assert.equal(harness.bridge.timers.pending(), 0);

  // Unchanged values are true no-ops: the identical state and no repaint.
  const before = S.caustic;
  const renders = harness.bridge.rerenderLog.length;
  assert.equal(harness.bridge.commitCausticTextParam("causticWavelength", before.wavelengthUm), false);
  assert.equal(harness.bridge.commitCausticTextParam("causticPitchY", before.pitchY), false);
  assert.equal(harness.bridge.commitCausticTextParam("causticZ-row-1", "1"), false);
  assert.equal(harness.bridge.commitCausticTextParam("causticGroup-row-1", "z:1"), false);
  assert.equal(harness.bridge.commitCausticTextParam("causticPage-row-1", "1"), false);
  assert.equal(harness.bridge.applyField("causticFlatField", before.flatFieldStatus), false);
  harness.bridge.actions["caustic-table-include-all"]("");
  harness.bridge.actions["caustic-accept-derived-z"]("");
  harness.bridge.trainControl("caustic-train-focal-length", before.trainDraft.focalLengthMm);
  assert.equal(S.caustic, before, "an unchanged input wrote into the state");
  assert.equal(harness.bridge.rerenderLog.length, renders, "an unchanged input repainted");

  // Language and display touch no campaign state.
  const lang = S.lang;
  harness.bridge.actions.lang(lang === "de" ? "en" : "de");
  harness.bridge.actions.lang(lang);
  assert.equal(S.lang, lang);
  // stage 5c I2: the whole tab state identical -> every field identical except
  // the card's viewmodel, whose rendered sentences follow the language: back in
  // the first language it is deep-equal to what it was, on the same R.
  for (const key of Object.keys(before) as (keyof typeof before)[]) {
    if (key === "trainResult") continue;
    assert.equal(S.caustic[key], before[key], `the language switch touched the campaign field ${key}`);
  }
  assert.deepEqual(S.caustic.trainResult, before.trainResult, "the language round trip changed the card");
  assert.equal(S.caustic.lastTrainRecovery, before.lastTrainRecovery, "the language switch replaced the back-calculation");
  harness.bridge.actions["caustic-table-toggle-group"]("z:2");
  assert.notEqual(S.caustic.zGroupOpen, before.zGroupOpen, "the group fold did not change (positive control)");
  assert.equal(harness.bridge.applyField("causticOverrideReason", "typing"), true);
  for (const field of ["tickets", "observations", "fit", "lastTrainRecovery", "busyOwner", "progress", "viewerOpen"] as const) {
    assert.equal(S.caustic[field], before[field], `the display changed ${field}`);
  }
  assert.equal(harness.bridge.viewerGeneration(), generation);
  assert.deepEqual(harness.bridge.propagation(), plan);
});

// ---------------------------------------------------------------------------
// R10: the capture job A (file preflight) and its two entries. R11: the
// observation job O. Both run the shipping loops against the fake worker; file
// reads and worker answers are held and released by the test.
// ---------------------------------------------------------------------------

/** A frame file for the capture; `reads` counts its reads, a held one answers when the test releases it. */
function frameFile(name: string, held = false) {
  let reads = 0;
  let release: () => void = () => {};
  const read = new Promise<ArrayBuffer>((resolve) => {
    release = () => resolve(new ArrayBuffer(8));
  });
  if (!held) release();
  const file = { name, size: 8, lastModified: 3, arrayBuffer: () => ((reads += 1), read) };
  return { file, id: `${name}:8:3`, reads: () => reads, release: () => release() };
}

/** The worker's preflight answer for a plain stack without OME: `pageCount` manual rows. */
function preflighted(fileName: string, pageCount = 1): unknown {
  const pages = Array.from({ length: pageCount }, (_, pageIndex) => ({ pageIndex, blockers: [] }));
  return { op: "preflight", ok: true, result: { fileName, format: "tiff", pageCount, pages, ome: { kind: "absent" }, warnings: [] }, errors: [] };
}

test("R10/a held file read: an import, a second capture or a running fit - a named refusal or a late return without effect", async () => {
  const T = strings(S.lang);
  // A campaign import replaces the capture while its file read is out.
  harness.reset();
  const x = frameFile("x.tif", true);
  const capture = harness.bridge.ingestCausticFiles([x.file]);
  const importB = heldBundleFile("b.mfbundle", campaignBundle("0.8", "row-b"));
  const importing = harness.bridge.importCausticBundleFile(importB.file);
  x.release();
  await settle();
  assert.equal(harness.worker.requestCount(), 0, "the replaced capture dispatched its preflight after its file read");
  assert.equal(harness.bridge.causticFiles.has(x.id), false, "the replaced capture registered its file");
  assert.equal(S.caustic.bundleNote, T.causticJobDiscarded("A", "campaign-import"), "the replaced capture is not named");
  importB.release();
  await importing;
  await capture;
  assert.deepEqual(
    S.caustic.rows.map((row) => row.id),
    ["row-b"],
    "the replaced capture wrote rows into the import",
  );

  // A second capture while the first reads is refused by name and reads nothing; the first one completes.
  harness.reset();
  const first = frameFile("x.tif", true);
  const running = harness.bridge.ingestCausticFiles([first.file]);
  const owner = S.caustic.busyOwner;
  const progress = S.caustic.progress;
  const second = frameFile("y.tif");
  await harness.bridge.ingestCausticFiles([second.file]);
  assert.equal(S.caustic.bundleNote, T.causticJobRefused("A", "A"));
  assert.equal(second.reads(), 0, "the refused capture read its file");
  assert.deepEqual(S.caustic.busyOwner, owner, "the refused capture took busy");
  assert.equal(S.caustic.progress, progress, "the refused capture touched the running bar");
  first.release();
  const request = await harness.worker.next();
  assert.equal(request.fileName, "x.tif");
  harness.worker.deliver(request.requestId, preflighted("x.tif", 2));
  await running;
  assert.deepEqual(
    S.caustic.rows.map((row) => row.id),
    [`${first.id}:0`, `${first.id}:1`],
    "the current capture was not taken over (positive control)",
  );
  assert.equal(harness.bridge.causticFiles.has(first.id), true);
  assert.equal(S.caustic.busy, false);
  assert.equal(S.caustic.busyOwner, null);
  assert.equal(S.caustic.progress, null);
  assert.equal(S.caustic.progressOwner, null);
  assert.deepEqual(S.caustic.errs, []);

  // A running fit refuses the capture by name, through the call and through the file picker.
  const fitProgress = runningFit();
  const dropped = frameFile("z.tif");
  await harness.bridge.ingestCausticFiles([dropped.file]);
  assert.equal(S.caustic.bundleNote, T.causticJobRefused("A", "F"));
  S.caustic = { ...S.caustic, bundleNote: null };
  await harness.bridge.pickCausticFiles();
  const input = harness.browser.document.created[harness.browser.document.created.length - 1];
  assert.equal(input.type, "file");
  input.files = [dropped.file];
  input.emit("change");
  await settle();
  assert.equal(S.caustic.bundleNote, T.causticJobRefused("A", "F"), "the picker entry was not refused by name");
  assert.equal(dropped.reads(), 0, "a refused capture read its file");
  assert.deepEqual(S.caustic.busyOwner, FIT_OWNER);
  assert.equal(S.caustic.phase, "fit");
  assert.equal(S.caustic.progress, fitProgress);
  assert.equal(S.caustic.tickets.A, 0, "a refused capture moved its ticket");
});

test("R10/the worker wait point: a late preflight answer of a replaced capture writes nothing and reads no further file", async () => {
  for (const answer of ["taken", "failed"] as const) {
    harness.reset();
    const x = frameFile("x.tif");
    const y = frameFile("y.tif");
    const capture = harness.bridge.ingestCausticFiles([x.file, y.file]);
    const request = await harness.worker.next();
    assert.equal(request.fileName, "x.tif");
    const importB = heldBundleFile("b.mfbundle", campaignBundle("0.8", "row-b"));
    const importing = harness.bridge.importCausticBundleFile(importB.file);
    const after = S.caustic;
    const renders = harness.bridge.rerenderLog.length;
    harness.worker.deliver(request.requestId, answer === "taken" ? preflighted("x.tif") : { op: "preflight", ok: false, errors: ["late failure"] });
    await settle();
    assert.equal(S.caustic, after, `${answer}: the replaced capture wrote its late answer`);
    assert.equal(harness.bridge.rerenderLog.length, renders, `${answer}: the replaced capture repainted`);
    assert.equal(y.reads(), 0, `${answer}: the replaced capture read its next file`);
    assert.equal(harness.worker.requestCount(), 1, `${answer}: the replaced capture dispatched another preflight`);
    assert.equal(harness.bridge.causticFiles.size, 0, `${answer}: the replaced capture registered a file`);
    importB.release();
    await importing;
    await capture;
  }
});

test("R10/a valid takeover is the capture-commit row: fit and recovery go, P is planned again, only replaced rows lose their frames", async () => {
  const { observations, observer, generation, token } = observedCampaign();
  const tickets = S.caustic.tickets;
  const x = frameFile("x.tif");
  const capture = harness.bridge.ingestCausticFiles([x.file]);
  const request = await harness.worker.next();
  assert.equal(harness.bridge.causticFiles.has(x.id), false, "the file map took the file before its answer");
  harness.worker.deliver(request.requestId, preflighted("x.tif", 2));
  await capture;
  assert.deepEqual(
    S.caustic.rows.map((row) => row.id),
    ["row-1", "row-2", "row-3", `${x.id}:0`, `${x.id}:1`],
  );
  assert.equal(harness.bridge.causticFiles.has(x.id), true);
  assert.equal(S.caustic.observations, observations, "frames of another file went with the new rows");
  assertFitAndRecoveryGone("capture");
  assert.ok(S.caustic.tickets.O > tickets.O, "a waiting observation kept its ticket");
  assertViewerClosed(observer, generation);
  assertPropagationReplanned(token, "capture");
  assert.equal(S.caustic.busyOwner, null);
  assert.deepEqual(S.caustic.errs, []);

  // Reading the same file again replaces its rows; the frames observed under them go, the others stay.
  S.caustic = { ...S.caustic, observations: { ...observations, [`${x.id}:0`]: frameObservation(`${x.id}:0`, "ok") } as typeof S.caustic.observations };
  const again = harness.bridge.ingestCausticFiles([x.file]);
  const reread = await harness.worker.next();
  harness.worker.deliver(reread.requestId, preflighted("x.tif"));
  await again;
  assert.deepEqual(
    S.caustic.rows.map((row) => row.id),
    ["row-1", "row-2", "row-3", `${x.id}:0`],
  );
  assert.deepEqual(Object.keys(S.caustic.observations).sort(), ["row-1", "row-2", "row-3"], "a frame of a replaced row stayed");
  assert.equal(S.caustic.discardedObservationCount, 1);
});

test("R11/inclusion, override or pitch during a running observation: the replaced round posts no further frame and writes nothing", async () => {
  const T = strings(S.lang);
  const cases: [string, () => void, string, boolean][] = [
    ["inclusion", () => harness.bridge.actions["caustic-row-include"]("row-3"), "inclusion", true],
    [
      "override",
      () => {
        S.caustic = { ...S.caustic, selectedRowId: "row-1", overrideOpen: true, overrideReason: "checked on the bench" };
        harness.bridge.applySelectedOverride();
      },
      "inclusion",
      true,
    ],
    [
      "pitch",
      () => {
        harness.browser.window.setConfirmAnswer(true);
        harness.bridge.commitCausticTextParam("causticPitchX", "5.5");
        harness.browser.window.setConfirmAnswer(false);
      },
      "observation-input",
      false,
    ],
  ];
  for (const [label, commit, reason, answerOk] of cases) {
    observedCampaign();
    const round = harness.bridge.runObservation();
    const first = await harness.worker.next();
    assert.equal(first.op, "observe", `${label}: the round posted no frame (positive control)`);
    commit();
    const after = S.caustic;
    const renders = harness.bridge.rerenderLog.length;
    harness.worker.deliver(first.requestId, answerOk ? observed(first, "row-1") : { op: "observe", ok: false, errors: ["late failure"] });
    await settle();
    assert.equal(harness.worker.requestCount(), 1, `${label}: the replaced round posted its next frame`);
    assert.equal(S.caustic, after, `${label}: the replaced round wrote at its end`);
    assert.equal(harness.bridge.rerenderLog.length, renders, `${label}: the replaced round repainted`);
    await round;
    assert.equal(S.caustic.bundleNote, T.causticJobDiscarded("O", reason), `${label}: the replaced observation is not named`);
    if (label === "override") {
      const lifted = S.caustic.observations["row-1"] as unknown as { planeStatus: string };
      assert.equal(lifted.planeStatus, "review", "the replaced round overwrote the override");
    }
  }
});

test("R11/wavelength and z_ref during a running observation: the round keeps its O ticket, busy and bar, and completes", async () => {
  observedCampaign();
  const round = harness.bridge.runObservation();
  const first = await harness.worker.next();
  const owner = S.caustic.busyOwner;
  assert.equal(owner?.kind, "O", "the observation does not run as job O");
  assert.equal(owner?.ticket, S.caustic.tickets.O);
  assert.deepEqual(S.caustic.progressOwner, owner, "the observation does not own its bar");
  assert.equal(harness.bridge.commitCausticTextParam("causticWavelength", "0.8"), true);
  // A direct write that no rule sees, only to show that the round took its inputs before its first await.
  S.caustic = { ...S.caustic, pitchX: "9" };
  harness.worker.deliver(first.requestId, observed(first, "row-1"));
  const second = await harness.worker.next();
  assert.equal(second.op, "observe", "the wavelength stopped the round");
  assert.deepEqual(second.calibration, first.calibration, "the round read its camera inputs again after an await");
  assert.equal(S.caustic.progress?.done, 1, "the bar did not follow the round");
  assert.equal(harness.bridge.commitCausticTextParam("causticZRef", "5"), true);
  harness.worker.deliver(second.requestId, observed(second, "row-2"));
  const third = await harness.worker.next();
  harness.worker.deliver(third.requestId, observed(third, "row-3"));
  await round;
  assert.deepEqual(S.caustic.errs, []);
  assert.equal(S.caustic.bundleNote, null, "a job was reported as discarded");
  for (const id of ["row-1", "row-2", "row-3"]) {
    const frame = S.caustic.observations[id] as unknown as { planeStatus: string };
    assert.equal(frame.planeStatus, "ok", `${id}: the completed round did not write its frame`);
  }
  assert.equal(S.caustic.busy, false);
  assert.equal(S.caustic.busyOwner, null);
  assert.equal(S.caustic.progress, null);
  assert.equal(S.caustic.progressOwner, null);
});

test("R11/the round's commit empties the envelope only through the P reset and its sync", async () => {
  installTrainCampaign({});
  const key = harness.bridge.causticPropagationKey();
  const propagation = await startPropagation();
  const envelope = envelopeFor("E(K)");
  harness.worker.deliver(propagation.requestId, propagated(propagation, envelope));
  await settle();
  assert.equal(S.caustic.envelope, envelope, "the project's envelope is not on screen (positive control)");
  S.caustic = { ...S.caustic, files: [{ ...R09_FILE, warnings: [] }], rows: [r09Row("row-1", 0, "1")] };
  harness.bridge.causticFiles.set("source-1", { name: "campaign.tif", size: 4096, lastModified: 9, arrayBuffer: async () => new ArrayBuffer(16) });
  const token = harness.bridge.propagation().token;

  const round = harness.bridge.runObservation();
  const request = await harness.worker.next();
  assert.equal(request.op, "observe");
  assert.equal(S.caustic.envelope, envelope, "starting the observation dropped the project's envelope");
  harness.worker.deliver(request.requestId, observed(request, "row-1"));
  await round;
  assert.equal(S.caustic.envelope, null, "the envelope of the previous fit level stayed");
  assert.equal(S.caustic.fit, null);
  assertPropagationReplanned(token, "observation commit");

  // The re-planned P runs for the unchanged project and brings its envelope back.
  harness.bridge.timers.runAll();
  const again = await harness.worker.next();
  assert.equal(again.op, "propagate");
  assert.equal(again.identity, key);
  const fresh = envelopeFor("E(K) again");
  harness.worker.deliver(again.requestId, propagated(again, fresh));
  await settle();
  assert.equal(S.caustic.envelope, fresh);
});

test("R11/a start or an import during the observation names the observation, never another job", async () => {
  const T = strings(S.lang);
  const start = harness.bridge.startCausticJob;
  assert.ok(start, "R01 provides startCausticJob");
  observedCampaign();
  const round = harness.bridge.runObservation();
  const first = await harness.worker.next();
  assert.equal(start("F"), null);
  assert.equal(S.caustic.bundleNote, T.causticJobRefused("F", "O"));
  const x = frameFile("x.tif");
  await harness.bridge.ingestCausticFiles([x.file]);
  assert.equal(S.caustic.bundleNote, T.causticJobRefused("A", "O"));
  assert.equal(x.reads(), 0, "a refused capture read its file");

  const importB = heldBundleFile("b.mfbundle", campaignBundle("0.8", "row-b"));
  const importing = harness.bridge.importCausticBundleFile(importB.file);
  assert.equal(S.caustic.bundleNote, T.causticJobDiscarded("O", "campaign-import"));
  harness.worker.deliver(first.requestId, observed(first, "row-1"));
  await settle();
  assert.equal(harness.worker.requestCount(), 1, "the replaced observation posted its next frame");
  importB.release();
  await importing;
  await round;
  assert.deepEqual(
    S.caustic.rows.map((row) => row.id),
    ["row-b"],
  );
  assert.equal(S.caustic.observations["row-1"], undefined, "the replaced observation wrote into the imported campaign");
});

// ---------------------------------------------------------------------------
// R15: the bundle adoption, with the full plan probes 5-S1 and 5-S7 (plan v4:
// the complete 5-S7 runs after R15). R12: the fit job F, with 5-S2-R. The
// bundles are written by the package writer from the shipped example; the
// shipping R14 -> R15 -> R16 and R12 run, and the probes read what is left.
// ---------------------------------------------------------------------------

/** One JSON member of a bundle under its declared role. */
function jsonMember(path: string, role: BundleFileInput["role"], value: unknown): BundleFileInput {
  return { path, role, data: new TextEncoder().encode(JSON.stringify(value)) };
}

/** A bundle from its parts: fit, ensemble, campaign.json, project.json (a project or raw text) and train.json. */
function measuredBundle(parts: {
  fit?: unknown;
  ensemble?: unknown;
  context?: unknown;
  project?: ModeForgeProject | string;
  train?: MeasurementTrain;
}): Uint8Array {
  const members: BundleFileInput[] = [];
  if (parts.fit !== undefined) members.push(jsonMember("fit.json", "fit", parts.fit));
  if (parts.ensemble !== undefined) members.push(jsonMember("ensemble.json", "ensemble", parts.ensemble));
  if (parts.context !== undefined) members.push(jsonMember("campaign.json", "project", parts.context));
  if (parts.project !== undefined) {
    const text = typeof parts.project === "string" ? parts.project : serializeProject(parts.project);
    members.push({ path: "project.json", role: "project", data: new TextEncoder().encode(text) });
  }
  if (parts.train !== undefined) members.push(createTrainBundleEntry(parts.train));
  return writeCausticBundle(members).bytes;
}

/** campaign.json of one file and one row with its own wavelength. */
function campaignContextOf(rowId: string, wavelengthUm: string): unknown {
  const sourceFileId = `${rowId}-source`;
  return {
    schemaVersion: "1",
    files: [{ sourceFileId, fileName: `${rowId}.tif`, pageCount: 1, omeKind: "unique", warnings: [] }],
    rows: [{ id: rowId, sourceFileId, fileName: `${rowId}.tif`, pageIndex: 0, zMm: "1.5", groupId: "group-1", included: true }],
    calibration: { wavelengthUm, pitchXum: "3.45", pitchYum: "3.45", zRefMm: "", powerW: "1" },
    mapping: { confirmed: false },
    radiometry: { cameraLutKnown: false, detectorLinearityConfirmed: false, flatFieldStatus: "unknown" },
    backgroundMethod: "auto",
  };
}

/**
 * A measurement train stated for the example campaign, with spreads the card
 * can state: a normal distance and entry position (µm on the card) and, for a
 * thin lens, a rectangular focal-length tolerance. `focalSpread` swaps that one;
 * a surface stack carries none (its geometry is frozen).
 */
function statedTrain(
  measured: MeasuredSourceProjectSection,
  options: { focalSpread?: unknown; optic?: "thin-lens" | "surface-stack" } = {},
): MeasurementTrain {
  const stack = options.optic === "surface-stack";
  const body = {
    schemaVersion: "1",
    wavelengthUm: measured.campaign.wavelengthUm,
    campaignZRefMm: measured.campaign.zRefMm,
    optic: stack
      ? {
          kind: "surface-stack",
          name: "singlet.zmx",
          surfaces: [
            { radiusMm: 62.5, thicknessAfterMm: 4, refractiveIndexAfter: 1.5 },
            { radiusMm: "Infinity", thicknessAfterMm: 0, refractiveIndexAfter: 1 },
          ],
        }
      : { kind: "thin-lens", focalLengthMm: 60, apertureRadiusMm: 25 },
    sourceToEntryMm: 120,
    entryZmm: 0,
    uncertainty: {
      sourceToEntry: { kind: "normal", sigma: 0.2 },
      entryZ: { kind: "normal", sigma: 0.05 },
      ...(stack ? {} : { focalLength: options.focalSpread ?? { kind: "rectangular", halfWidth: 0.5 } }),
    },
    fingerprint: "",
  } as unknown as MeasurementTrain;
  return { ...body, fingerprint: measurementTrainFingerprint(body) };
}

/** The example project holding `train` as the noted record of its own measurement archive. */
function projectWithTrain(measured: MeasuredSourceProjectSection, train: MeasurementTrain): ModeForgeProject {
  return { ...measuredProject(), sourceRecovery: { ...(archivedContract(measured) as object), train } } as ModeForgeProject;
}

test("R15/5-S1: a confirmed campaign A, then B without a train and without campaign.json - fresh draft, direct, nothing of A left", async () => {
  const T = strings(S.lang);
  const measured = releasedDiagnosis();
  const campaignA = measured.campaign.campaignFingerprint;
  S.caustic = {
    ...S.caustic,
    files: [{ ...R09_FILE, warnings: [] }],
    rows: [r09Row("row-1", 0, "1")],
    observations: { "row-1": frameObservation("row-1", "ok") } as unknown as typeof S.caustic.observations,
    wavelengthUm: "0.5",
    pitchX: "5.5",
    zRefMm: "7",
    powerW: "3",
    mappingConfirmed: true,
    cameraLutKnown: true,
    reviewHandoffConfirmed: true,
    adoptedFit: measured.campaign,
    adoptedEnsemble: measured.ensemble,
    handoffNote: true,
    trainDraftCampaign: campaignA,
  };
  harness.bridge.causticFiles.set("source-1", { name: "campaign.tif", size: 4096, lastModified: 9, arrayBuffer: async () => new ArrayBuffer(16) });
  assert.equal(S.caustic.setupMode, "train", "A is not on the train card (positive control)");
  assert.notEqual(S.caustic.lastTrainRecovery, null);
  const token = harness.bridge.propagation().token;

  // B: another campaign (its own C and fit) - fit and ensemble only: no campaign.json, no project, no train.
  const fitB = { ...measured.campaign, campaignFingerprint: "campaign-B", fingerprint: "fit-B" };
  await harness.bridge.importCausticBundleFile(readyBundleFile("b.mfbundle", measuredBundle({ fit: fitB, ensemble: measured.ensemble })));
  assert.deepEqual(S.caustic.errs, []);
  assert.deepEqual(S.caustic.fit, fitB, "B's fit was not adopted (positive control)");
  assert.deepEqual(S.caustic.ensemble, measured.ensemble, "fit and ensemble did not arrive as one pair");
  assert.equal(S.caustic.lastTrainRecovery, null, "A's back-calculation survived the import of B");
  assert.equal(S.caustic.trainResult, null, "A's card view or release survived");
  assert.equal(S.caustic.trainEligibility, null, "A's release decision survived");
  assert.equal(S.caustic.setupMode, "direct", "a new campaign kept A's train setup");
  assert.deepEqual(S.caustic.trainDraft, initialMeasurementTrainDraft(), "a new campaign kept A's train draft");
  assert.equal(S.caustic.trainDraftCampaign, "campaign-B", "the fresh draft does not belong to B");
  assert.equal(S.caustic.adoptedFit, null, "A's handoff marks survived");
  assert.equal(S.caustic.adoptedEnsemble, null);
  assert.equal(S.caustic.handoffNote, false);
  assert.equal(S.caustic.reviewHandoffConfirmed, false, "A's confirmation reached B");
  // Without campaign.json nothing of A is carried over by spread.
  assert.deepEqual(S.caustic.files, [], "A's files survived a context-less import");
  assert.deepEqual(S.caustic.rows, [], "A's rows survived a context-less import");
  assert.deepEqual(S.caustic.observations, {}, "A's frames survived");
  const initial = initialState().caustic;
  const entries = ["wavelengthUm", "pitchX", "pitchY", "zRefMm", "powerW", "mappingConfirmed", "cameraLutKnown", "detectorLinearityConfirmed", "flatFieldStatus", "backgroundMethod"] as const;
  for (const field of entries) assert.equal(S.caustic[field], initial[field], `A's entry ${field} survived a context-less import`);
  assert.equal(harness.bridge.causticFiles.size, 0, "A's frame file stayed in the file map");
  assert.equal(S.caustic.bundleNote, T.causticBundleImported);
  assertPropagationReplanned(token, "context-less import");

  // Positive control: the same known C (an identical re-import) may keep the draft - never a confirmation.
  releasedDiagnosis();
  S.caustic = { ...S.caustic, reviewHandoffConfirmed: true, trainDraftCampaign: campaignA };
  const held = S.caustic.lastTrainRecovery;
  await harness.bridge.importCausticBundleFile(readyBundleFile("a.mfbundle", measuredBundle({ fit: measured.campaign, ensemble: measured.ensemble })));
  assert.equal(S.caustic.setupMode, "train", "the same known campaign lost its train setup");
  assert.deepEqual(S.caustic.trainDraft, operatorDraft(), "the same known campaign lost its draft");
  assert.notEqual(S.caustic.lastTrainRecovery, null, "the kept card was not diagnosed for the imported M");
  assert.notEqual(S.caustic.lastTrainRecovery, held, "the previous back-calculation stayed instead of a fresh diagnosis");
  assert.equal(S.caustic.trainResult?.reviewConfirmed, false, "a re-import took over the card's release");
  assert.equal(S.caustic.reviewHandoffConfirmed, false, "a re-import took over the fit's confirmation");
});

test("R15/5-S1: B with its own checked train restores exactly that train; a train not bound to B or not statable is not restored and says so", async () => {
  const T = strings(S.lang);
  const measured = exampleMeasuredSource();
  const train = statedTrain(measured);

  // A: the direct card with a draft of its own and no known owner.
  harness.reset();
  S.caustic = { ...S.caustic, trainDraft: { ...operatorDraft(), focalLengthMm: "80" }, reviewHandoffConfirmed: true };
  const bundle = measuredBundle({ fit: measured.campaign, ensemble: measured.ensemble, project: projectWithTrain(measured, train), train });
  await harness.bridge.importCausticBundleFile(readyBundleFile("b.mfbundle", bundle));
  assert.deepEqual(S.caustic.errs, []);
  const record = S.project.sourceRecovery as { train?: { fingerprint?: string } } | undefined;
  assert.equal(record?.train?.fingerprint, train.fingerprint, "B's project part was not adopted (positive control)");
  assert.equal(S.caustic.setupMode, "train", "B's own checked train was not restored");
  assert.equal(S.caustic.trainDraftCampaign, measured.campaign.campaignFingerprint);
  assert.equal(S.caustic.trainDraft.focalLengthMm, "60", "the card does not state B's train");
  assert.equal(S.caustic.trainDraft.entryZUncertaintyKind, "normal");
  assert.equal(S.caustic.trainDraft.entryZUncertaintyValueUm, "50", "the entry-position spread did not come back in µm");
  const diagnosed = S.caustic.lastTrainRecovery;
  assert.ok(diagnosed !== null, "the restored train was not diagnosed");
  assert.equal(diagnosed.train.fingerprint, train.fingerprint, "the card diagnoses another train than the bundle's");
  assert.equal(harness.bridge.trainRecoveryCurrent(), true);
  assert.equal(S.caustic.trainResult?.reviewConfirmed, false, "the restored card arrived released");
  assert.equal(S.caustic.trainResult?.adopted, false);
  assert.equal(S.caustic.reviewHandoffConfirmed, false);
  assert.equal(S.caustic.bundleNote, T.causticBundleImported);

  // A file optic comes back as the card's file optic, surfaces included.
  const stack = statedTrain(measured, { optic: "surface-stack" });
  harness.reset();
  await harness.bridge.importCausticBundleFile(
    readyBundleFile("s.mfbundle", measuredBundle({ fit: measured.campaign, ensemble: measured.ensemble, project: projectWithTrain(measured, stack), train: stack })),
  );
  assert.equal(S.caustic.setupMode, "train", "B's own file-optic train was not restored");
  assert.equal(S.caustic.trainDraft.opticKind, "file");
  assert.equal(S.caustic.trainDraft.fileOpticName, "singlet.zmx");
  assert.equal(S.caustic.lastTrainRecovery?.train.fingerprint, stack.fingerprint, "the card diagnoses another file optic than the bundle's");
  assert.equal(S.caustic.bundleNote, T.causticBundleImported);

  // Not restored, with the note: a train whose record belongs to another campaign than fit.json, and one the card cannot state.
  const lognormal = statedTrain(measured, { focalSpread: { kind: "lognormal", sigmaLog: 0.01 } });
  const refused: [string, Uint8Array][] = [
    [
      "a train of another campaign",
      measuredBundle({ fit: { ...measured.campaign, campaignFingerprint: "campaign-other" }, ensemble: measured.ensemble, project: projectWithTrain(measured, train), train }),
    ],
    ["a spread the card cannot state", measuredBundle({ fit: measured.campaign, ensemble: measured.ensemble, project: projectWithTrain(measured, lognormal), train: lognormal })],
  ];
  for (const [label, bytes] of refused) {
    harness.reset();
    await harness.bridge.importCausticBundleFile(readyBundleFile("b.mfbundle", bytes));
    assert.notEqual(S.caustic.fit, null, `${label}: the campaign was not imported (positive control)`);
    assert.notEqual(S.project.sourceRecovery, undefined, `${label}: the project part was not adopted (positive control)`);
    assert.equal(S.caustic.setupMode, "direct", `${label}: the train was restored`);
    assert.deepEqual(S.caustic.trainDraft, initialMeasurementTrainDraft(), `${label}: the card took the bundle's train over`);
    assert.equal(S.caustic.lastTrainRecovery, null);
    assert.equal(S.caustic.bundleNote, `${T.causticBundleImported} ${T.causticBundleTrainNotRestored}`, `${label}: the refusal is not named`);
  }
});

test("R15/a readable campaign and a refused project part stay two separate outcomes", async () => {
  const T = strings(S.lang);
  harness.reset();
  S.project = measuredProject();
  const projectBefore = S.project;
  const token = harness.bridge.propagation().token;
  const measured = exampleMeasuredSource();
  const broken = JSON.stringify({ version: "0.1", beam: { kind: "gaussian" }, beamline: [] });
  const bundle = measuredBundle({ fit: measured.campaign, ensemble: measured.ensemble, context: campaignContextOf("row-b", "1.064"), project: broken });
  await harness.bridge.importCausticBundleFile(readyBundleFile("b.mfbundle", bundle));
  assert.equal(S.project, projectBefore, "a refused project part reached the project");
  assert.ok(S.caustic.errs.length > 0, "the refused project part is not reported");
  for (const error of S.caustic.errs) assert.ok(error.startsWith(`${T.projectJson}: `), `a project error is not labelled as one: ${error}`);
  assert.deepEqual(S.caustic.fit, measured.campaign, "the readable campaign was not restored");
  assert.deepEqual(
    S.caustic.rows.map((row) => row.id),
    ["row-b"],
  );
  assert.equal(S.caustic.bundleNote, T.causticBundleImported);
  assertPropagationReplanned(token, "campaign with a refused project part");
});

test("R15/5-S7: after the K2 commit E(K1) never shows again - abort, pitch change and campaign import each plan P for K2 afresh", async () => {
  const transition = harness.bridge.applyCausticTransition;
  assert.ok(transition, "R01 provides applyCausticTransition");
  for (const trigger of ["abort", "pitch", "campaign import"] as const) {
    harness.reset();
    S.project = measuredProject();
    const k1 = harness.bridge.causticPropagationKey();
    const first = await startPropagation();
    const e1 = envelopeFor("E(K1)");
    harness.worker.deliver(first.requestId, propagated(first, e1));
    await settle();
    assert.equal(S.caustic.envelope, e1, `${trigger}: E(K1) is not on screen (positive control)`);
    // A reset of P with unchanged inputs keeps the assigned E(K1) and starts another P(K1) run, which takes the spinner.
    transition("abort");
    assert.equal(S.caustic.envelope, e1);
    harness.bridge.timers.runAll();
    const older = await harness.worker.next();
    assert.equal(older.identity, k1);
    const olderToken = harness.bridge.propagation().token;
    assert.deepEqual(S.caustic.busyOwner, { kind: "P", ticket: olderToken });

    // The K2 commit: E(K1) leaves at once; P(K2) takes the older run's spinner over (L1) and is held.
    changeLens(300);
    const k2 = harness.bridge.causticPropagationKey();
    assert.notEqual(k2, k1);
    const lateK1 = envelopeFor("late E(K1)");
    const neverK1 = (moment: string): void => {
      assert.ok(S.caustic.envelope !== e1 && S.caustic.envelope !== lateK1, `${trigger}: E(K1) is on screen ${moment}`);
    };
    assert.equal(S.caustic.envelope, null, `${trigger}: E(K1) is still on screen under K2`);
    harness.bridge.timers.runAll();
    const held = await harness.worker.next();
    assert.equal(held.identity, k2);
    const newerToken = harness.bridge.propagation().token;
    assert.deepEqual(S.caustic.busyOwner, { kind: "P", ticket: newerToken }, `${trigger}: the newer run did not take over the older run's busy`);

    if (trigger === "abort") {
      harness.bridge.abortCausticUi();
      await settle();
      neverK1("after the abort");
      assert.equal(S.caustic.envelope, null);
    } else if (trigger === "pitch") {
      harness.browser.window.setConfirmAnswer(true);
      assert.equal(harness.bridge.commitCausticTextParam("causticPitchX", "5.5"), true, "the pitch was not taken (positive control)");
      harness.browser.window.setConfirmAnswer(false);
      harness.worker.deliver(older.requestId, propagated(older, lateK1));
      harness.worker.deliver(held.requestId, propagated(held, envelopeFor("late E(K2) of a replaced run")));
      await settle();
      neverK1("after the old answers");
      assert.equal(S.caustic.envelope, null, "pitch: an answer of a replaced run was shown");
    } else {
      const waiting = heldBundleFile("b.mfbundle", campaignBundle("0.8", "row-b"));
      const importing = harness.bridge.importCausticBundleFile(waiting.file);
      const importer = S.caustic.busyOwner;
      assert.equal(importer?.kind, "I", "the import does not hold busy (positive control)");
      harness.worker.deliver(older.requestId, propagated(older, lateK1));
      await settle();
      neverK1("after the old P(K1) answer");
      // The current P(K2) may still answer while the import reads: a valid E(K2), and the import's busy stays.
      const duringImport = envelopeFor("E(K2) while the import reads");
      harness.worker.deliver(held.requestId, propagated(held, duringImport));
      await settle();
      assert.equal(S.caustic.envelope, duringImport, "the current P(K2) answer was refused");
      assert.deepEqual(S.caustic.busyOwner, importer, "a propagation answer took the import's busy");
      waiting.release();
      await importing;
      assert.equal(S.caustic.wavelengthUm, "0.8", "the import was not adopted (positive control)");
      assert.equal(S.caustic.envelope, null, "the campaign import kept the envelope");
    }

    // The needed re-planning takes place, for K2; repeated syncs plan nothing twice and bring nothing back.
    assert.equal(harness.bridge.propagation().key, k2, `${trigger}: P was not planned for K2`);
    assert.equal(harness.bridge.timers.pending(), 1, `${trigger}: the envelope was emptied and nothing planned P again`);
    harness.bridge.syncCausticPropagation();
    harness.bridge.syncCausticPropagation();
    assert.equal(harness.bridge.timers.pending(), 1, `${trigger}: a repeated sync planned twice`);
    neverK1("after repeated syncs");

    // The re-plan asks about K2 with a newer P, takes the free spinner, and only its answer shows.
    harness.bridge.timers.runAll();
    const fresh = await harness.worker.next();
    assert.equal(fresh.identity, k2);
    const freshToken = harness.bridge.propagation().token;
    assert.ok(freshToken > newerToken);
    assert.deepEqual(S.caustic.busyOwner, { kind: "P", ticket: freshToken });
    const e2 = envelopeFor("E(K2)");
    harness.worker.deliver(fresh.requestId, propagated(fresh, e2));
    await settle();
    assert.equal(S.caustic.envelope, e2, `${trigger}: the valid E(K2) was not shown`);
    assert.equal(S.caustic.busy, false);
    assert.equal(S.caustic.busyOwner, null);
  }
});

/** A campaign the fit can start on: two observed rows of one file with a finite z and a group each. */
function fitReadyCampaign(): void {
  harness.reset();
  const observations = { "row-1": frameObservation("row-1", "ok"), "row-2": frameObservation("row-2", "ok") } as unknown as typeof S.caustic.observations;
  S.caustic = { ...S.caustic, files: [{ ...R09_FILE, warnings: [] }], rows: [r09Row("row-1", 0, "1"), r09Row("row-2", 1, "2")], observations };
}

function fitted(result: unknown): unknown {
  return { op: "fit", ok: true, result, warnings: [], errors: [] };
}

test("R12/5-S2-R: fit A held, bundle B imported - A's success, failure or abort leaves B exact; a fit B started meanwhile keeps busy and bar", async () => {
  const T = strings(S.lang);
  const measured = exampleMeasuredSource();
  const cases: ["success" | "failure" | "abort", boolean][] = [
    ["success", false],
    ["failure", false],
    ["abort", false],
    ["success", true],
    ["failure", true],
  ];
  for (const [answer, withFitB] of cases) {
    const label = `${answer}${withFitB ? ", fit B running" : ""}`;
    fitReadyCampaign();
    const fitA = harness.bridge.fitCausticCampaignFromUi();
    const requestA = await harness.worker.next();
    assert.equal(requestA.op, "fit", `${label}: fit A posted nothing (positive control)`);

    await harness.bridge.importCausticBundleFile(readyBundleFile("b.mfbundle", campaignBundle("0.8", "row-b")));
    assert.equal(S.caustic.wavelengthUm, "0.8", `${label}: B was not imported (positive control)`);
    let fitB: Promise<void> | null = null;
    let requestB: MarkedWorkerRequest | null = null;
    if (withFitB) {
      fitB = harness.bridge.fitCausticCampaignFromUi();
      requestB = await harness.worker.next();
      assert.equal(requestB.op, "fit", `${label}: fit B posted nothing (positive control)`);
      assert.equal(S.caustic.busy, true, `${label}: fit B does not hold busy (positive control)`);
    }
    const afterB = S.caustic;
    const busyOwnerB = S.caustic.busyOwner;
    const progressB = S.caustic.progress;
    const renders = harness.bridge.rerenderLog.length;

    if (answer === "abort") {
      harness.bridge.abortCausticWorker();
      assert.deepEqual(S.caustic, afterB, `${label}: the worker abort changed B`);
      const afterAbort = S.caustic;
      const abortRenders = harness.bridge.rerenderLog.length;
      await fitA;
      assert.equal(S.caustic, afterAbort, `${label}: the replaced fit wrote its abort into B`);
      assert.equal(harness.bridge.rerenderLog.length, abortRenders, `${label}: the replaced fit repainted`);
    } else {
      harness.worker.deliver(
        requestA.requestId,
        answer === "success" ? fitted({ ...measured.campaign, ensemble: measured.ensemble }) : { op: "fit", ok: false, errors: ["late failure"] },
      );
      await fitA;
      assert.equal(S.caustic, afterB, `${label}: the replaced fit wrote into B`);
      assert.equal(S.caustic.busyOwner, busyOwnerB, `${label}: the replaced fit took fit B's busy`);
      assert.equal(S.caustic.progress, progressB, `${label}: the replaced fit took fit B's bar`);
      assert.equal(harness.bridge.rerenderLog.length, renders, `${label}: the replaced fit repainted`);
    }
    // B's result note keeps the notice of the fit its import replaced.
    assert.equal(
      afterB.bundleNote,
      `${T.causticJobDiscarded("F", "campaign-import")} ${T.causticBundleImported}`,
      `${label}: the import's result note dropped the notice of the fit it replaced`,
    );
    if (fitB !== null && requestB !== null) {
      assert.equal(busyOwnerB?.kind, "F", `${label}: fit B does not run as job F`);
      assert.deepEqual(S.caustic.progressOwner, busyOwnerB, `${label}: fit B does not own its bar`);
      const result = { ...measured.campaign, ensemble: measured.ensemble };
      harness.worker.deliver(requestB.requestId, fitted(result));
      await fitB;
      assert.equal(S.caustic.fit, result, `${label}: fit B was not taken over (positive control)`);
      assert.equal(S.caustic.busy, false);
      assert.equal(S.caustic.busyOwner, null);
      assert.equal(S.caustic.progress, null);
    }
  }
});

test("R12/a current fit takes fit and ensemble as one pair and ends without an orphaned busy, also when its render fails", async () => {
  const measured = exampleMeasuredSource();
  fitReadyCampaign();
  S.caustic = { ...S.caustic, reviewHandoffConfirmed: true };
  const observer = openViewer();
  const generation = harness.bridge.viewerGeneration();
  const fit = harness.bridge.fitCausticCampaignFromUi();
  const request = await harness.worker.next();
  const owner = S.caustic.busyOwner;
  assert.equal(owner?.kind, "F", "the fit does not run as job F");
  assert.deepEqual(S.caustic.progressOwner, owner, "the fit does not own its bar");
  assert.equal(S.caustic.phase, "fit");
  assert.equal(S.caustic.progress?.phase, "fit");
  assert.equal(S.caustic.reviewHandoffConfirmed, false, "the fit start kept the confirmation of the previous fit");
  assertViewerClosed(observer, generation);

  const result = { ...measured.campaign, ensemble: measured.ensemble };
  harness.bridge.setRerenderFailure(new Error("the fit view cannot draw this result"));
  harness.worker.deliver(request.requestId, fitted(result));
  await fit;
  assert.equal(S.caustic.fit, result, "the fit was not taken over (positive control)");
  assert.equal(S.caustic.ensemble, measured.ensemble, "the ensemble did not arrive with its fit");
  assert.equal(S.caustic.groups, (result as unknown as { groups: unknown }).groups, "the groups the fit aggregated were not taken over");
  assert.equal(S.caustic.busy, false, "the render failure left the fit's busy behind");
  assert.equal(S.caustic.phase, null);
  assert.equal(S.caustic.busyOwner, null);
  assert.equal(S.caustic.progress, null);
  assert.equal(S.caustic.progressOwner, null);
  assert.deepEqual(S.caustic.errs, ["the fit view cannot draw this result"]);
});

test("R12/a fit start while the capture or the observation runs is refused by name and touches nothing", async () => {
  const T = strings(S.lang);
  for (const [kind, phase] of [
    ["A", "preflight"],
    ["O", "observe"],
  ] as const) {
    fitReadyCampaign();
    const owner: MarkedOwner = { kind, ticket: S.caustic.tickets[kind] + 1 };
    const progress: CausticProgress = { phase, done: 0, total: 2, label: "campaign.tif", startedAt: 1 };
    S.caustic = {
      ...S.caustic,
      tickets: { ...S.caustic.tickets, [kind]: owner.ticket },
      busy: true,
      phase,
      busyOwner: owner,
      progress,
      progressOwner: owner,
      errs: ["an earlier error"],
    };
    const tickets = S.caustic.tickets;
    // Not awaited first: a fit that was not refused would wait for its worker answer forever.
    const attempt = harness.bridge.fitCausticCampaignFromUi();
    await settle();
    assert.equal(harness.worker.requestCount(), 0, `${kind}: the refused fit posted a job`);
    await attempt;
    assert.equal(S.caustic.bundleNote, T.causticJobRefused("F", kind), `${kind}: the refusal is not named`);
    assert.deepEqual(S.caustic.busyOwner, owner, `${kind}: the refused fit took busy`);
    assert.equal(S.caustic.phase, phase);
    assert.equal(S.caustic.progress, progress, `${kind}: the refused fit touched the running bar`);
    assert.equal(S.caustic.tickets, tickets, `${kind}: the refused fit moved a ticket`);
    assert.deepEqual(S.caustic.errs, ["an earlier error"]);
  }
});

// ---------------------------------------------------------------------------
// R13: the export owns its bar (owner `export`), never busy. The shipping R13
// saves through a picker the test installs; each write is held until the test
// answers it, and the bytes it received are read back as the snapshot.
// ---------------------------------------------------------------------------

/** The browser's save picker as the export uses it; `held` writes wait for `release` or `fail`. */
function savePicker(held = true) {
  const names: string[] = [];
  const written: Uint8Array[] = [];
  const answers: { resolve: () => void; reject: (error: Error) => void }[] = [];
  harness.browser.window.showSaveFilePicker = async ({ suggestedName }: { suggestedName: string }) => {
    names.push(suggestedName);
    return {
      createWritable: async () => ({
        write: (data: ArrayBuffer) => {
          written.push(new Uint8Array(data.slice(0)));
          return held ? new Promise<void>((resolve, reject) => answers.push({ resolve, reject })) : Promise.resolve();
        },
        close: async () => {},
      }),
    };
  };
  return {
    names,
    written,
    release: () => answers.shift()?.resolve(),
    fail: (error: Error) => answers.shift()?.reject(error),
  };
}

/** campaign.json as the saved archive carries it. */
async function savedCampaign(bytes: Uint8Array | undefined): Promise<{ rows: { id: string }[]; calibration: { powerW: string } }> {
  assert.ok(bytes !== undefined, "the export wrote nothing");
  const member = (await readCausticBundle(bytes)).files.get("campaign.json");
  assert.ok(member !== undefined, "the saved archive carries no campaign.json");
  return JSON.parse(new TextDecoder().decode(member)) as { rows: { id: string }[]; calibration: { powerW: string } };
}

test("R13/a second export while the first saves is refused by name and touches nothing; so is an export on a foreign bar", async () => {
  const T = strings(S.lang);
  harness.reset();
  const save = savePicker();
  const first = harness.bridge.exportCausticBundle();
  await settle();
  assert.equal(save.written.length, 1, "the export did not reach its save (positive control)");
  const bar = S.caustic.progress;

  // Not awaited first: an export that was not refused would wait for its save forever.
  const second = harness.bridge.exportCausticBundle();
  await settle();
  assert.equal(S.caustic.bundleNote, T.causticJobRefused("export", "export"), "the second export is not refused by name");
  await second;
  assert.equal(save.names.length, 1, "the refused export opened a save dialog");
  assert.equal(S.caustic.progress, bar, "the refused export touched the running export's bar");
  assert.equal(bar?.phase, "bundle");
  assert.equal(bar?.label, T.causticProgressBundleExport);
  assert.equal(S.caustic.progressOwner?.kind, "export", "the export does not own its bar");
  assert.equal(S.caustic.busy, false, "the export took busy");
  assert.equal(S.caustic.busyOwner, null);

  save.release();
  await first;
  assert.equal(S.caustic.bundleNote, T.causticBundleSaved(true), "the first export did not report its save");
  assert.equal(S.caustic.progress, null);
  assert.equal(S.caustic.progressOwner, null);
  assert.deepEqual(S.caustic.errs, []);

  // Positive control: once the first has ended, the next export starts and saves.
  savePicker(false);
  await harness.bridge.exportCausticBundle();
  assert.equal(S.caustic.bundleNote, T.causticBundleSaved(true), "an export after the first one ended was refused");

  // A running fit holds the bar: the export is refused by name and leaves it alone.
  const fitProgress = runningFit();
  const blocked = savePicker();
  await harness.bridge.exportCausticBundle();
  assert.equal(S.caustic.bundleNote, T.causticJobRefused("export", "F"));
  assert.equal(blocked.names.length, 0, "an export without its own bar opened a save dialog");
  assert.equal(S.caustic.progress, fitProgress, "the refused export touched the fit's bar");
  assert.deepEqual(S.caustic.progressOwner, FIT_OWNER);
  assert.deepEqual(S.caustic.busyOwner, FIT_OWNER);
});

test("R13/a capture or an observation during the export takes its bar at once; the snapshot is saved, a late note or error writes nothing", async () => {
  for (const job of ["capture", "observation"] as const) {
    for (const answer of ["saved", "failed"] as const) {
      const label = `${job}, ${answer}`;
      observedCampaign();
      const save = savePicker();
      const exporting = harness.bridge.exportCausticBundle();
      await settle();
      assert.equal(save.written.length, 1, `${label}: the export did not reach its save (positive control)`);
      let running: Promise<void>;
      if (job === "capture") {
        const x = frameFile("x.tif");
        running = harness.bridge.ingestCausticFiles([x.file]);
        assert.equal(S.caustic.progressOwner?.kind, "A", `${label}: the capture did not take the bar`);
        const request = await harness.worker.next();
        harness.worker.deliver(request.requestId, preflighted("x.tif", 2));
      } else {
        running = harness.bridge.runObservation();
        assert.equal(S.caustic.progressOwner?.kind, "O", `${label}: the observation did not take the bar`);
        for (const row of ["row-1", "row-2", "row-3"]) {
          const request = await harness.worker.next();
          harness.worker.deliver(request.requestId, observed(request, row));
        }
      }
      await running;
      assert.equal(S.caustic.busy, false, `${label}: the job did not complete (positive control)`);
      const after = S.caustic;
      const renders = harness.bridge.rerenderLog.length;
      if (answer === "saved") save.release();
      else save.fail(new Error("the disk is full"));
      await exporting;
      assert.equal(S.caustic, after, `${label}: the old export wrote its ${answer === "saved" ? "note" : "error"} into the newer state`);
      assert.equal(harness.bridge.rerenderLog.length, renders, `${label}: the old export repainted`);
      assert.deepEqual(
        (await savedCampaign(save.written[0])).rows.map((row) => row.id),
        ["row-1", "row-2", "row-3"],
        `${label}: the export did not save the snapshot it started with`,
      );
    }
  }
});

test("R13/an old export clears no foreign bar: a fit or a propagation that took over keeps busy and bar", async () => {
  const T = strings(S.lang);
  // A fit start takes the bar; the old export's end leaves the fit's busy and bar where they are.
  const measured = exampleMeasuredSource();
  fitReadyCampaign();
  const fitSave = savePicker();
  const oldExport = harness.bridge.exportCausticBundle();
  await settle();
  const fit = harness.bridge.fitCausticCampaignFromUi();
  const fitRequest = await harness.worker.next();
  assert.equal(S.caustic.progressOwner?.kind, "F", "the fit did not take the bar (positive control)");
  const afterF = S.caustic;
  const renders = harness.bridge.rerenderLog.length;
  fitSave.release();
  await oldExport;
  assert.equal(S.caustic, afterF, "the old export cleared the fit's bar or wrote its note");
  assert.equal(harness.bridge.rerenderLog.length, renders, "the old export repainted");
  const result = { ...measured.campaign, ensemble: measured.ensemble };
  harness.worker.deliver(fitRequest.requestId, fitted(result));
  await fit;
  assert.equal(S.caustic.fit, result, "the fit was not taken over (positive control)");
  assert.equal(S.caustic.busy, false);
  assert.equal(S.caustic.progress, null);

  // A lens change is a real transition: the export loses its bar, and P takes the free one.
  harness.reset();
  S.project = measuredProject();
  const save = savePicker();
  const exporting = harness.bridge.exportCausticBundle();
  await settle();
  changeLens(80);
  assert.equal(S.caustic.progress, null, "the lens change left the export its bar");
  assert.equal(S.caustic.progressOwner, null);
  // Until its save has ended, a further export stays refused - also without the old one's bar.
  const further = harness.bridge.exportCausticBundle();
  await settle();
  assert.equal(S.caustic.bundleNote, T.causticJobRefused("export", "export"));
  await further;
  assert.equal(save.names.length, 1, "a further export opened a save dialog while the old one saved");
  harness.bridge.timers.runAll();
  const request = await harness.worker.next();
  assert.equal(request.op, "propagate");
  // The assertion above narrowed the field to null; the propagation has written it since.
  assert.equal((S.caustic.progressOwner as MarkedOwner | null)?.kind, "P", "the propagation did not take the free bar (positive control)");
  const afterP = S.caustic;
  save.release();
  await exporting;
  assert.equal(S.caustic, afterP, "the old export cleared the propagation's bar or wrote its note");
  harness.worker.deliver(request.requestId, propagated(request, envelopeFor("E(K2)")));
  await settle();
  assert.equal(S.caustic.busy, false, "the propagation did not give busy back (positive control)");
  assert.equal(S.caustic.progressOwner, null);
});

test("R13/a campaign power change is no transition: the export keeps its bar, saves its snapshot and reports it", async () => {
  const T = strings(S.lang);
  harness.reset();
  const save = savePicker();
  const exporting = harness.bridge.exportCausticBundle();
  await settle();
  const bar = S.caustic.progress;
  const owner = S.caustic.progressOwner;
  assert.equal(harness.bridge.commitCausticTextParam("causticPower", "2"), true);
  assert.equal(S.caustic.powerW, "2", "the power was not committed (positive control)");
  assert.equal(S.caustic.progress, bar, "the power change took the export's bar");
  assert.deepEqual(S.caustic.progressOwner, owner);
  save.release();
  await exporting;
  assert.equal(S.caustic.bundleNote, T.causticBundleSaved(true), "the export lost its note to a power change");
  assert.equal(S.caustic.progress, null);
  assert.equal(S.caustic.progressOwner, null);
  assert.equal((await savedCampaign(save.written[0])).calibration.powerW, "1", "the export saved a power set after its start");
});

// ---------------------------------------------------------------------------
// R17: the optic import is job T. Its file read (the decoding) and the
// prescription hash are two separate wait points, each held by the test.
// ---------------------------------------------------------------------------

const ZMX_TEXT = "SURF 1\nRADIUS 50\nDISZ 5\nGLAS N-BK7\nDIAM 12\nSURF 2\nRADIUS -50\nDISZ 0\nGLAS AIR\nDIAM 12\n";

/** An optic file; `reads` counts its reads, a held one answers when the test releases it. */
function opticFile(name: string, text = ZMX_TEXT, held = false) {
  const bytes = new TextEncoder().encode(text);
  let reads = 0;
  let release: () => void = () => {};
  const read = new Promise<ArrayBuffer>((resolve) => {
    release = () => resolve(arrayBufferOf(bytes));
  });
  if (!held) release();
  const file = { name, size: bytes.length, lastModified: 5, arrayBuffer: () => ((reads += 1), read) };
  return { file, reads: () => reads, release: () => release() };
}

test("R17/a basis change while the decoding or the hash is out overtakes T; nothing of it is written", async () => {
  const T = strings(S.lang);
  const changes: [string, () => void, () => string][] = [
    ["train field", () => harness.bridge.trainControl("caustic-train-focal-length", "60"), () => `${T.causticJobDiscarded("T", "train-input")} ${T.trainSetupChanged}`],
    ["wavelength", () => assert.equal(harness.bridge.commitCausticTextParam("causticWavelength", "0.8"), true), () => T.causticJobDiscarded("T", "fit-input")],
  ];
  for (const wait of ["decoding", "hash"] as const) {
    for (const [change, commit, notice] of changes) {
      const label = `${change} during the ${wait}`;
      observedCampaign();
      const optic = opticFile("doublet.zmx", ZMX_TEXT, wait === "decoding");
      if (wait === "hash") harness.bridge.hash.hold();
      const importing = harness.bridge.importTrainOpticFile(optic.file);
      await settle();
      const heldBy = S.caustic.busyOwner;
      const hashing = harness.bridge.hash.requests();
      commit();
      const after = S.caustic;
      const renders = harness.bridge.rerenderLog.length;
      if (wait === "decoding") optic.release();
      else harness.bridge.hash.release();
      await importing;
      assert.equal(S.caustic, after, `${label}: the overtaken optic import wrote into the state`);
      assert.equal(harness.bridge.rerenderLog.length, renders, `${label}: the overtaken optic import repainted`);
      assert.notEqual(S.caustic.trainDraft.opticKind, "file", `${label}: the overtaken optic import wrote the draft`);
      assert.equal(heldBy?.kind, "T", `${label}: the optic import did not run as job T`);
      assert.equal(hashing, wait === "hash" ? 1 : 0, `${label}: the hash was not the held wait point`);
      assert.equal(harness.bridge.hash.requests(), hashing, `${label}: a hash was requested after the decoding was overtaken`);
      assert.equal(after.busyOwner, null, `${label}: the overtaken optic import kept busy`);
      assert.equal(after.bundleNote, notice(), `${label}: the overtaken optic import is not named`);
    }
  }

  // The material library moves no ticket: T compares it itself, gives busy back and names why.
  const imp = S.imp;
  try {
    observedCampaign();
    const draft = S.caustic.trainDraft;
    const recovery = S.caustic.lastTrainRecovery;
    harness.bridge.hash.hold();
    const importing = harness.bridge.importTrainOpticFile(opticFile("doublet.zmx").file);
    await settle();
    S.imp = { ...S.imp, session: [...S.imp.session] };
    harness.bridge.hash.release();
    await importing;
    assert.equal(S.caustic.trainDraft, draft, "an optic import read against other materials wrote the draft");
    assert.equal(S.caustic.lastTrainRecovery, recovery, "an optic import read against other materials replaced the recovery");
    assert.equal(S.caustic.bundleNote, T.causticJobDiscarded("T", "optic-basis"));
    assert.equal(S.caustic.busy, false, "the optic import kept busy after its basis moved");
    assert.equal(S.caustic.busyOwner, null);
    assert.equal(S.caustic.progressOwner, null);
  } finally {
    S.imp = imp;
  }
});

test("R17/a successful optic import replaces draft and recovery; observations and fit stay with their tickets", async () => {
  const T = strings(S.lang);
  const { observations } = observedCampaign();
  const { fit, ensemble, tickets } = S.caustic;
  const recovery = S.caustic.lastTrainRecovery;
  assert.ok(recovery !== null, "no back-calculation to replace (positive control)");
  await harness.bridge.importTrainOpticFile(opticFile("doublet.zmx").file);
  const draft = S.caustic.trainDraft;
  assert.equal(draft.opticKind, "file", "the draft was not replaced");
  assert.equal(draft.fileOpticName, "doublet.zmx");
  assert.equal(draft.fileOpticZmxText, ZMX_TEXT);
  assert.equal(draft.fileOpticPrescriptionSha, createHash("sha256").update(ZMX_TEXT).digest("hex"));
  assert.equal(draft.fileOpticSurfaces?.length, 2);
  assert.equal(draft.sourceToEntryMm, "100", "the rest of the draft went with the optic");
  assert.notEqual(S.caustic.lastTrainRecovery, recovery, "the back-calculation of the previous draft stayed");
  assert.equal(S.caustic.observations, observations, "the optic import took the observations");
  assert.equal(S.caustic.fit, fit, "the optic import took the fit");
  assert.equal(S.caustic.ensemble, ensemble);
  // Capture, observation and fit keep their tickets; the setup commit overtakes a waiting import (R00c table).
  for (const kind of ["A", "O", "F", "Q"] as const) {
    assert.equal(S.caustic.tickets[kind], tickets[kind], `the optic import moved the ${kind} ticket`);
  }
  assert.equal(S.caustic.bundleNote, T.trainZmxLoaded("doublet.zmx"));
  assert.deepEqual(S.caustic.errs, []);
  assert.equal(S.caustic.busy, false);
  assert.equal(S.caustic.busyOwner, null);
  assert.equal(S.caustic.progressOwner, null);

  // A declared cylinder is refused with T's error, and T gives busy back.
  const cylinder = "SURF 1\nTYPE TOROIDAL\nRADIUS 50\nDISZ 5\nGLAS N-BK7\n";
  await harness.bridge.importTrainOpticFile(opticFile("cylinder.zmx", cylinder).file);
  assert.deepEqual(S.caustic.errs, [`${T.trainCylinderRefused} (TOROIDAL)`]);
  assert.equal(S.caustic.trainDraft, draft, "a refused optic file changed the draft");
  assert.equal(S.caustic.busy, false, "a refused optic file left T's busy behind");
  assert.equal(S.caustic.busyOwner, null);
});

test("R17/an optic import while another job holds busy is refused by name, through the call and through the file picker", async () => {
  const T = strings(S.lang);
  const fitProgress = runningFit();
  const draft = S.caustic.trainDraft;
  const optic = opticFile("doublet.zmx");
  await harness.bridge.importTrainOpticFile(optic.file);
  assert.equal(S.caustic.bundleNote, T.causticJobRefused("T", "F"), "the optic import during a fit is not refused by name");
  S.caustic = { ...S.caustic, bundleNote: null };
  harness.bridge.pickTrainOpticFile();
  const input = harness.browser.document.created[harness.browser.document.created.length - 1];
  assert.equal(input.type, "file");
  input.files = [optic.file];
  input.emit("change");
  await settle();
  assert.equal(S.caustic.bundleNote, T.causticJobRefused("T", "F"), "the picker entry was not refused by name");
  assert.equal(optic.reads(), 0, "a refused optic import read its file");
  assert.deepEqual(S.caustic.busyOwner, FIT_OWNER);
  assert.equal(S.caustic.phase, "fit");
  assert.equal(S.caustic.progress, fitProgress, "a refused optic import touched the fit's bar");
  assert.equal(S.caustic.tickets.T, 0, "a refused optic import moved its ticket");
  assert.equal(S.caustic.trainDraft, draft);
});

// ---------------------------------------------------------------------------
// R18: the source import is job Q. Its file read and its archive read are two
// separate wait points, each held by the test. The released source is a real
// in-card adoption of the example campaign, saved as project JSON or bundle.
// ---------------------------------------------------------------------------

/** A file offered as a source: `.json` is read as text, anything else as bytes; a held read answers when the test says so. */
function sourceFile(name: string, content: string | Uint8Array, held = false) {
  const bytes = typeof content === "string" ? new TextEncoder().encode(content) : content;
  let reads = 0;
  let answer = { resolve: () => {}, reject: (_error: Error) => {} };
  const gate = new Promise<void>((resolve, reject) => {
    answer = { resolve, reject };
  });
  if (!held) answer.resolve();
  const read = async (): Promise<void> => {
    reads += 1;
    await gate;
  };
  const file = {
    name,
    size: bytes.length,
    lastModified: 3,
    text: async () => (await read(), new TextDecoder().decode(bytes)),
    arrayBuffer: async () => (await read(), arrayBufferOf(bytes)),
  };
  return { file, reads: () => reads, release: () => answer.resolve(), fail: (error: Error) => answer.reject(error) };
}

/** The project a released source file carries: the example campaign's own adopted back-calculation. */
function releasedSourceProject(): ModeForgeProject {
  releasedDiagnosis();
  harness.bridge.adoptRecoveredSourceFromCard();
  const record = S.project.sourceRecovery as { recovered?: { status?: string } } | undefined;
  assert.equal(record?.recovered?.status, "calculated", "the adoption wrote no calculated record (positive control)");
  return S.project;
}

/** The same released source as project JSON and as a bundle with its train. */
function releasedSourceFiles(): { project: ModeForgeProject; json: string; bundle: Uint8Array } {
  const project = releasedSourceProject();
  const train = (project.sourceRecovery as { train: MeasurementTrain }).train;
  return { project, json: serializeProject(project), bundle: measuredBundle({ project, train }) };
}

test("R18/JSON and bundle: a released source replaces project source and record; observations and fit stay, a foreign R goes, P follows", async () => {
  const T = strings(S.lang);
  const source = releasedSourceFiles();
  for (const [label, file] of [
    ["json", sourceFile("source.modeforge.json", source.json).file],
    ["bundle", sourceFile("source.mfbundle", source.bundle).file],
  ] as const) {
    // The card holds an R of another archived sampling declaration; the handoff marks name a direct adoption.
    const measured = installTrainCampaign({ sampling: { ...INDEPENDENT_SAMPLING, measurementIndependenceConfirmed: false } });
    harness.bridge.runTrainDiagnosis();
    const held = S.caustic.lastTrainRecovery;
    assert.ok(held !== null, `${label}: no back-calculation to drop (positive control)`);
    const observations = { "row-1": frameObservation("row-1", "ok") } as unknown as typeof S.caustic.observations;
    S.caustic = { ...S.caustic, observations, reviewHandoffConfirmed: true, adoptedFit: measured.campaign, adoptedEnsemble: measured.ensemble, handoffNote: true };
    const { fit, ensemble, tickets } = S.caustic;
    const beamline = S.project.beamline;
    await harness.bridge.loadRecoverySourceFile(file);
    assert.deepEqual(S.caustic.errs, [], `${label}: the released source was refused`);
    assert.deepEqual(S.project.sourceRecovery, source.project.sourceRecovery, `${label}: the project record was not replaced`);
    assert.deepEqual(S.project.beam, source.project.beam, `${label}: the project source was not replaced`);
    assert.deepEqual(S.project.beamline, beamline, `${label}: the beamline on screen was replaced`);
    assert.equal(S.caustic.adoptedFit, null, `${label}: the handoff marks outlived the source change`);
    assert.equal(S.caustic.adoptedEnsemble, null);
    assert.equal(S.caustic.handoffNote, false);
    assert.equal(S.caustic.observations, observations, `${label}: the source import took the observations`);
    assert.equal(S.caustic.fit, fit, `${label}: the source import took the fit`);
    assert.equal(S.caustic.ensemble, ensemble);
    assert.equal(S.caustic.reviewHandoffConfirmed, true, `${label}: the fit's confirmation went with the source`);
    assert.notEqual(S.caustic.lastTrainRecovery, held, `${label}: the back-calculation of the replaced record stayed`);
    assert.equal(harness.bridge.trainRecoveryCurrent(), true, `${label}: the card does not state a diagnosis for the new record`);
    for (const kind of ["A", "O", "F", "T"] as const) assert.equal(S.caustic.tickets[kind], tickets[kind], `${label}: the source import moved the ${kind} ticket`);
    assert.equal(S.caustic.bundleNote, T.trainSourceAdoptedNote);
    assert.equal(S.caustic.busy, false, `${label}: the source import kept busy`);
    assert.equal(S.caustic.busyOwner, null);
    assert.equal(harness.bridge.propagation().key, harness.bridge.causticPropagationKey(), `${label}: P does not follow the new project source`);
    assert.equal(harness.bridge.timers.pending(), 1);
    assert.equal(S.tab, "beamline");
  }
});

test("R18/a project commit while the file or the archive is read overtakes Q; nothing of it is written, a late failure neither", async () => {
  const source = releasedSourceFiles();
  const commits: [string, () => void, string][] = [
    ["beamline edit", () => changeLens(300), "beamline"],
    ["preset", () => harness.bridge.actions.preset("telescope"), "preset"],
  ];
  const waits = [
    ["json file read", "released"],
    ["json file read", "failed"],
    ["bundle file read", "released"],
    ["archive read", "released"],
  ] as const;
  for (const [wait, answer] of waits) {
    for (const [commit, run, reason] of commits) {
      const label = `${commit} during the ${wait}, ${answer}`;
      harness.reset();
      S.project = measuredProject();
      const json = wait === "json file read";
      const read = sourceFile(json ? "source.json" : "source.mfbundle", json ? source.json : source.bundle, wait !== "archive read");
      if (wait === "archive read") harness.bridge.bundleRead.hold();
      const loading = harness.bridge.loadRecoverySourceFile(read.file);
      await settle();
      const heldBy = S.caustic.busyOwner;
      const archiveReads = harness.bridge.bundleRead.requests();
      run();
      const after = S.caustic;
      const project = S.project;
      const renders = harness.bridge.rerenderLog.length;
      if (wait === "archive read") harness.bridge.bundleRead.release();
      else if (answer === "released") read.release();
      else read.fail(new Error("the disk is gone"));
      await loading;
      assert.equal(S.project, project, `${label}: the overtaken source import wrote the project`);
      assert.equal(S.caustic, after, `${label}: the overtaken source import wrote into the state`);
      assert.equal(harness.bridge.rerenderLog.length, renders, `${label}: the overtaken source import repainted`);
      assert.equal(heldBy?.kind, "Q", `${label}: the source import did not run as job Q`);
      assert.equal(archiveReads, wait === "archive read" ? 1 : 0, `${label}: the archive read was not the held wait point`);
      assert.equal(harness.bridge.bundleRead.requests(), archiveReads, `${label}: the archive was read after the file read was overtaken`);
      assert.equal(after.busyOwner, null, `${label}: the overtaken source import kept busy`);
      assert.equal(after.bundleNote, strings(S.lang).causticJobDiscarded("Q", reason), `${label}: the overtaken source import is not named`);
    }
  }
});

test("R18/a source-ready interpretation handed over directly writes only under a current Q, and a current Q adopts it", async () => {
  const source = releasedSourceFiles();
  const interpreted = interpretCausticBundle({
    opened: await readCausticBundle(source.bundle),
    mode: "beamline-source",
    parseProject: (json: unknown) => parseProjectJson(typeof json === "string" ? json : JSON.stringify(json)),
  });
  assert.equal(interpreted.status, "source-ready", "the released archive is not source-ready (positive control)");
  const start = harness.bridge.startCausticJob;
  assert.ok(start, "R01 provides startCausticJob");
  harness.reset();
  S.project = measuredProject();
  const overtaken = start("Q");
  assert.ok(overtaken !== null, "Q did not start (positive control)");
  changeLens(300);
  const after = S.caustic;
  const project = S.project;
  harness.bridge.applyRecoverySourceInterpretation(interpreted, overtaken);
  assert.equal(S.project, project, "an overtaken Q adopted a handed-over interpretation");
  assert.equal(S.caustic, after, "an overtaken Q wrote into the state");

  const current = start("Q");
  assert.ok(current !== null, "a second Q did not start (positive control)");
  harness.bridge.applyRecoverySourceInterpretation(interpreted, current);
  assert.deepEqual(S.project.sourceRecovery, source.project.sourceRecovery, "a current Q did not adopt the handed-over interpretation");
  assert.equal(S.caustic.bundleNote, strings(S.lang).trainSourceAdoptedNote);
  assert.equal(S.caustic.busy, false, "the current Q kept busy");
  assert.equal(S.caustic.busyOwner, null);
});

test("R18/a source import while another job holds busy is refused by name, through the call and through the file picker", async () => {
  const T = strings(S.lang);
  const source = releasedSourceFiles();
  const fitProgress = runningFit();
  S.project = measuredProject();
  const project = S.project;
  const read = sourceFile("source.json", source.json);
  await harness.bridge.loadRecoverySourceFile(read.file);
  assert.equal(S.caustic.bundleNote, T.causticJobRefused("Q", "F"), "the source import during a fit is not refused by name");
  S.caustic = { ...S.caustic, bundleNote: null };
  harness.bridge.pickRecoverySourceFile();
  const input = harness.browser.document.created[harness.browser.document.created.length - 1];
  assert.equal(input.type, "file");
  input.files = [read.file];
  input.emit("change");
  await settle();
  assert.equal(S.caustic.bundleNote, T.causticJobRefused("Q", "F"), "the picker entry was not refused by name");
  assert.equal(read.reads(), 0, "a refused source import read its file");
  assert.equal(S.project, project, "a refused source import wrote the project");
  assert.deepEqual(S.caustic.busyOwner, FIT_OWNER);
  assert.equal(S.caustic.progress, fitProgress, "a refused source import touched the fit's bar");
  assert.equal(S.caustic.tickets.Q, 0, "a refused source import moved its ticket");
});

test("R18/a refusal, a declined question or a failed read ends Q with its own error; a yes adopts; busy always goes back", async () => {
  const T = strings(S.lang);
  const source = releasedSourceFiles();
  const other = measuredProject();
  const otherWavelength = { ...other, beam: { ...other.beam, wavelengthUm: 0.532 } } as ModeForgeProject;
  // The example carries its measured source but no record: an offer at the measurement plane.
  const cases: [string, ReturnType<typeof sourceFile>, boolean, ModeForgeProject, (errs: string[]) => boolean, string | null][] = [
    ["an unreadable project", sourceFile("broken.json", "{ no json"), false, other, (errs) => errs.length > 0 && errs.every((error) => error.startsWith(`${T.projectJson}: `)), null],
    ["the measurement plane declined", sourceFile("offer.json", EXAMPLE_PROJECT_TEXT()), false, other, (errs) => errs.length === 1 && errs[0].startsWith(T.trainSourceRefusedNote("")), null],
    ["another wavelength declined", sourceFile("source.json", source.json), false, otherWavelength, (errs) => errs.length === 1 && errs[0] === T.trainWavelengthChangeNotice, null],
    ["a corrupt archive", sourceFile("broken.mfbundle", new Uint8Array([1, 2, 3])), false, other, (errs) => errs.length === 1, null],
    ["a failed file read", sourceFile("source.mfbundle", source.bundle, true), false, other, (errs) => errs.length === 1 && errs[0] === "the disk is gone", null],
    // The yes adopts, and the beam's own warning says where it stands.
    ["the measurement plane chosen", sourceFile("offer.json", EXAMPLE_PROJECT_TEXT()), true, other, (errs) => errs.length === 1 && errs[0].includes("CAUSTIC_SOURCE_AT_MEASUREMENT_PLANE"), T.trainMeasuredAdoptedNote],
  ];
  try {
    for (const [label, read, yes, target, errsMatch, adopted] of cases) {
      harness.reset();
      S.project = target;
      S.caustic = { ...S.caustic, bundleNote: "a note of an earlier job" };
      harness.browser.window.setConfirmAnswer(yes);
      const loading = harness.bridge.loadRecoverySourceFile(read.file);
      if (label === "a failed file read") {
        await settle();
        read.fail(new Error("the disk is gone"));
      }
      await loading;
      assert.ok(errsMatch(S.caustic.errs), `${label}: unexpected errors ${JSON.stringify(S.caustic.errs)}`);
      assert.equal(S.caustic.busy, false, `${label}: Q kept busy`);
      assert.equal(S.caustic.busyOwner, null);
      assert.equal(S.caustic.progressOwner, null);
      if (adopted === null) {
        assert.equal(S.project, target, `${label}: the project changed`);
        assert.equal(S.caustic.bundleNote, null, `${label}: an earlier note stayed beside the error`);
      } else {
        assert.equal(S.caustic.bundleNote, adopted, `${label}: the adoption was not reported`);
        assert.equal(S.project.sourceRecovery, undefined, `${label}: a beam at the measurement plane kept a record`);
        assert.deepEqual(S.project.beamline, target.beamline);
      }
    }
  } finally {
    harness.browser.window.setConfirmAnswer(false);
  }
});

// ---------------------------------------------------------------------------
// R21: the image-analyzer handoff. The image tab's loader is a stand-in the
// test holds; the campaign changes meanwhile through the shipping handlers.
// ---------------------------------------------------------------------------

test("R21/a campaign change while the frame loads mixes nothing newer into the handoff", async () => {
  const context = campaignContextOf("row-b", "0.8") as { calibration: object; radiometry: object };
  const newer = measuredBundle({
    context: {
      ...context,
      calibration: { ...context.calibration, pitchXum: "6.5", pitchYum: "6.5" },
      radiometry: { cameraLutKnown: true, detectorLinearityConfirmed: true, flatFieldStatus: "applied" },
    },
  });
  const changes: [string, () => Promise<void>][] = [
    [
      "camera statements, pitch and colour",
      async () => {
        harness.bridge.actions["caustic-camera-preset"]("");
        harness.browser.window.setConfirmAnswer(true);
        assert.equal(harness.bridge.commitCausticTextParam("causticPitchX", "5.5"), true, "the pitch was not taken (positive control)");
        harness.browser.window.setConfirmAnswer(false);
        S.caustic = { ...S.caustic, viewerColorMap: "turbo" };
      },
    ],
    ["campaign import", () => harness.bridge.importCausticBundleFile(readyBundleFile("b.mfbundle", newer))],
  ];
  for (const [label, change] of changes) {
    observedCampaign();
    const rect = { x0: 4, y0: 5, width: 60, height: 50 };
    const frame = { ...(frameObservation("row-2", "ok") as object), zMm: 2, roi: { rect }, widths: { d4SigmaXmm: 0.41, d4SigmaYmm: 0.43 } };
    S.caustic = { ...S.caustic, observations: { ...S.caustic.observations, "row-2": frame } as unknown as typeof S.caustic.observations };
    S.img = initialState().img;
    S.tab = "caustic";
    harness.bridge.image.hold();
    const handing = harness.bridge.openCausticFrameInAnalyzer("row-2");
    assert.equal(harness.bridge.image.pending(), 1, `${label}: the frame load is not held (positive control)`);
    await change();
    assert.notEqual(S.caustic.pitchX, "3.45", `${label}: the campaign did not change (positive control)`);
    harness.bridge.image.release();
    await handing;
    assert.equal(S.img.calX, "3.45", `${label}: the handoff took a pitch set while the frame loaded`);
    assert.equal(S.img.calY, "3.45");
    assert.equal(S.img.colorMap, "gray", `${label}: the handoff took a colour chosen while the frame loaded`);
    assert.deepEqual(
      S.img.causticHandoff,
      { cameraLutKnown: false, detectorLinearityConfirmed: false, flatFieldStatus: "unknown", zMm: 2, planeStatus: "ok", roi: rect, d4SigmaXmm: 0.41, d4SigmaYmm: 0.43 },
      `${label}: the handoff mixed newer camera statements into the frame's own`,
    );
    assert.equal(S.img.page, "2", `${label}: the handoff lost the frame's page`);
    assert.equal(S.tab, "image");
    assert.deepEqual(harness.bridge.image.log, ["load:campaign.tif", "redecode:2", "analysis"], `${label}: the image tab was not asked in order`);
  }
});

// ---------------------------------------------------------------------------
// R16: the full rollback of the current import. Campaign A is on screen, an
// import B fails - at its read, its adoption or its render - and A comes back
// whole. Tickets run forward; busy, bar, owners, envelope, viewer, P plan and
// the export's run mark never come back from the snapshot, and P is reset and
// synced for A only after the restoration.
// ---------------------------------------------------------------------------

/** What the rollback leaves before the fresh P timer runs: nothing running, exactly its error, P planned for the restored project. */
function assertRolledBack(error: string, label: string): void {
  const c = S.caustic;
  assert.deepEqual([c.busy, c.phase, c.busyOwner, c.progress, c.progressOwner, c.envelope], [false, null, null, null, null, null], `${label}: runtime fields or the envelope came back`);
  assert.deepEqual([c.viewerOpen, c.viewerRowId, c.viewerPhase, c.viewerErrs], [false, null, "idle", []], `${label}: the viewer is not closed and idle`);
  assert.deepEqual(c.errs, [error], `${label}: the import error is not exactly the one reported`);
  assert.equal(c.bundleNote, null, `${label}: a note outlived the rollback`);
  const key = harness.bridge.causticPropagationKey();
  assert.equal(harness.bridge.propagation().key, key, `${label}: P was not planned for the restored project`);
  assert.equal(harness.bridge.timers.pending(), key === null ? 0 : 1, `${label}: no single fresh P plan for the restored project`);
}

/** The fresh P for the restored project is the only run the timers start, and its answer shows. */
async function freshPropagationWrites(label: string): Promise<void> {
  const posted = harness.worker.requestCount();
  harness.bridge.timers.runAll();
  assert.equal(harness.worker.requestCount(), posted + 1, `${label}: not exactly one propagation started`);
  const request = await harness.worker.next();
  assert.equal(request.identity, harness.bridge.causticPropagationKey(), `${label}: a propagation for other inputs started`);
  const envelope = envelopeFor("E(A)");
  harness.worker.deliver(request.requestId, propagated(request, envelope));
  await settle();
  assert.equal(S.caustic.envelope, envelope, `${label}: the fresh P(A) did not write (positive control)`);
  assert.equal(S.caustic.busyOwner, null, `${label}: the fresh P(A) kept busy`);
}

test("R16/5-S4: completed A with a running fit, import B fails at its read or its adoption - A comes back whole, the old fit answer writes nothing", async () => {
  const measured = exampleMeasuredSource();
  for (const failure of ["read", "adoption"] as const) {
    fitReadyCampaign();
    S.project = measuredProject();
    const first = await startPropagation();
    harness.worker.deliver(first.requestId, propagated(first, envelopeFor("E(A) before")));
    await settle();
    S.caustic = { ...S.caustic, fit: measured.campaign, ensemble: measured.ensemble, trainDraft: operatorDraft(), trainDraftCampaign: measured.campaign.campaignFingerprint };
    harness.bridge.causticFiles.set("source-1", { name: "campaign.tif", size: 4096, lastModified: 9, arrayBuffer: async () => new ArrayBuffer(16) });
    const fitA = harness.bridge.fitCausticCampaignFromUi();
    const requestA = await harness.worker.next();
    const fitOwner = S.caustic.busyOwner;
    assert.equal(fitOwner?.kind, "F", `${failure}: fit A does not run (positive control)`);
    const observer = openViewer();
    const snapshot = S.caustic;
    const projectA = S.project;
    const heldB = heldBundleFile("b.mfbundle", measuredBundle({ fit: measured.campaign, ensemble: measured.ensemble, project: withLens(projectA, 300) }));
    const importing = harness.bridge.importCausticBundleFile(heldB.file);
    const tickets = S.caustic.tickets;
    const generation = harness.bridge.viewerGeneration();
    const error = failure === "read" ? "the disk went away" : "the view cannot draw B";
    const seen: { project?: unknown } = {};
    if (failure === "read") heldB.fail(new Error(error));
    else {
      harness.bridge.setRerenderFailure(new Error(error));
      harness.bridge.setRerenderHook(() => (seen.project = S.project));
      heldB.release();
    }
    await importing;
    if (failure === "adoption") assert.ok(seen.project !== undefined && seen.project !== projectA, "B was not adopted before its render failed (positive control)");
    assert.equal(S.project, projectA, `${failure}: the project of A did not come back`);
    for (const key of ["files", "rows", "observations", "fit", "ensemble", "trainDraft", "trainDraftCampaign", "setupMode", "wavelengthUm"] as const) {
      assert.equal(S.caustic[key], snapshot[key], `${failure}: ${key} of A did not come back as it was`);
    }
    assert.ok(harness.bridge.causticFiles.has("source-1"), `${failure}: A's frame file left the file map`);
    assertRolledBack(error, failure);
    assertViewerClosed(observer, generation);
    for (const kind of ["A", "O", "F", "I", "Q", "T"] as const) assert.ok(S.caustic.tickets[kind] >= tickets[kind], `${failure}: the ${kind} ticket went back`);
    assert.ok(S.caustic.tickets.F > (fitOwner?.ticket ?? Infinity), `${failure}: fit A's ticket came back from the snapshot`);

    const after = S.caustic;
    const renders = harness.bridge.rerenderLog.length;
    harness.worker.deliver(requestA.requestId, fitted({ ...measured.campaign, ensemble: measured.ensemble }));
    await fitA;
    assert.equal(S.caustic, after, `${failure}: the old fit answer of A wrote into the restored state`);
    assert.equal(harness.bridge.rerenderLog.length, renders, `${failure}: the old fit answer repainted`);
    await freshPropagationWrites(failure);
  }
});

test("R16/5-S5: import B plans P, then its render fails - B's held timer starts nothing, a started P(B) is refused even for A's inputs, only P(A) writes", async () => {
  const measured = exampleMeasuredSource();
  const cases = [
    ["held timer B, other inputs", false, false],
    ["started P(B), same inputs (defensive)", true, true],
    ["started P(B), other inputs (defensive)", false, true],
  ] as const;
  for (const [label, sameInputs, started] of cases) {
    harness.reset();
    S.project = measuredProject();
    const projectA = S.project;
    const keyA = harness.bridge.causticPropagationKey();
    const bundle = measuredBundle({ fit: measured.campaign, ensemble: measured.ensemble, project: sameInputs ? projectA : withLens(projectA, 300) });
    const importing = harness.bridge.importCausticBundleFile(readyBundleFile("b.mfbundle", bundle));
    const seen: { planned?: boolean; key?: string | null } = {};
    harness.bridge.setRerenderFailure(new Error("the view cannot draw B"));
    harness.bridge.setRerenderHook(() => {
      seen.planned = harness.bridge.propagation().planned;
      seen.key = harness.bridge.causticPropagationKey();
      if (started) harness.bridge.timers.runAll();
    });
    await importing;
    assert.equal(seen.planned, true, `${label}: B planned no P before its render failed (positive control)`);
    assert.equal(seen.key === keyA, sameInputs, `${label}: B's project does not have the intended inputs (premise)`);
    const runB = started ? await harness.worker.next() : null;
    assert.equal(runB?.identity ?? seen.key, seen.key, `${label}: P(B) did not ask about B's inputs (premise)`);
    assert.equal(S.project, projectA, `${label}: the project of A did not come back`);
    assertRolledBack("the view cannot draw B", label);
    if (runB !== null) {
      const after = S.caustic;
      harness.worker.deliver(runB.requestId, propagated(runB, envelopeFor("E(B)")));
      await settle();
      assert.equal(S.caustic, after, `${label}: the answer of P(B) wrote into the restored state`);
    }
    await freshPropagationWrites(label);
  }
});

test("R16/5-S6: two overlapping imports - the younger's rollback revives nothing of the older; the older's late answer, error or rollback writes nothing, also after an overtaking commit", async () => {
  const cases = [
    ["older answers", "none", "release"],
    ["older fails", "none", "fail"],
    ["lens change, older answers", "lens", "release"],
    ["wavelength commit, older fails", "wavelength", "fail"],
  ] as const;
  for (const [label, commit, older] of cases) {
    harness.reset();
    S.project = measuredProject();
    const heldA = heldBundleFile("a.mfbundle", campaignBundle("1.5", "row-a"));
    const importA = harness.bridge.importCausticBundleFile(heldA.file);
    if (commit === "lens") changeLens(300);
    if (commit === "wavelength") assert.equal(harness.bridge.commitCausticTextParam("causticWavelength", "0.9"), true);
    const project = S.project;
    const wavelength = S.caustic.wavelengthUm;
    const heldB = heldBundleFile("b.mfbundle", campaignBundle("0.8", "row-b"));
    const importB = harness.bridge.importCausticBundleFile(heldB.file);
    const tickets = S.caustic.tickets;
    heldB.fail(new Error("the disk went away"));
    await importB;
    assert.deepEqual(S.caustic.tickets, tickets, `${label}: the younger import's rollback moved a ticket back`);
    assertRolledBack("the disk went away", label);
    assert.equal(S.project, project, `${label}: the rollback lost the commit made before the younger import`);
    assert.equal(S.caustic.wavelengthUm, wavelength);
    const after = S.caustic;
    const renders = harness.bridge.rerenderLog.length;
    if (older === "release") heldA.release();
    else heldA.fail(new Error("the older disk went away"));
    await importA;
    assert.equal(S.caustic, after, `${label}: the older import wrote after the younger one's rollback`);
    assert.equal(S.project, project, `${label}: the older import touched the project`);
    assert.equal(harness.bridge.rerenderLog.length, renders, `${label}: the older import repainted`);
  }

  // Defensive: the younger import starts while the older one's adoption renders, and that render fails.
  harness.reset();
  const heldB = heldBundleFile("b.mfbundle", campaignBundle("0.8", "row-b"));
  const younger: Promise<void>[] = [];
  const importA = harness.bridge.importCausticBundleFile(readyBundleFile("a.mfbundle", campaignBundle("1.5", "row-a")));
  harness.bridge.setRerenderFailure(new Error("the view cannot draw A"));
  harness.bridge.setRerenderHook(() => younger.push(harness.bridge.importCausticBundleFile(heldB.file)));
  await importA;
  assert.equal(S.caustic.busyOwner?.kind, "I", "the older import's rollback took the younger import's busy");
  assert.deepEqual(S.caustic.errs, [], "the older import's rollback reported into the younger import");
  heldB.release();
  await younger[0];
  assert.equal(S.caustic.wavelengthUm, "0.8", "the older import's rollback took the younger import's ticket");
  assert.equal(S.caustic.busy, false);
});

test("R16/5-S2: a total refusal, or a readable campaign with a refused project part whose render fails - release, draft, source, confirmation and adoption of A come back", async () => {
  const measured = exampleMeasuredSource();
  const broken = JSON.stringify({ version: "0.1", beam: { kind: "gaussian" }, beamline: [] });
  const cases = [
    ["total refusal", measuredBundle({ fit: { schemaVersion: "1" }, ensemble: measured.ensemble }), null],
    ["refused project part, failed render", measuredBundle({ fit: measured.campaign, ensemble: measured.ensemble, context: campaignContextOf("row-b", "1.064"), project: broken }), "the view cannot draw B"],
  ] as const;
  for (const [label, bytes, renderError] of cases) {
    const projectA = releasedSourceProject();
    S.caustic = { ...S.caustic, reviewHandoffConfirmed: true };
    const before = S.caustic;
    assert.equal(before.trainResult?.adopted, true, `${label}: A's source is not adopted (positive control)`);
    const importing = harness.bridge.importCausticBundleFile(readyBundleFile("b.mfbundle", bytes));
    const seen: { rows?: string[]; errs?: string[] } = {};
    if (renderError !== null) {
      harness.bridge.setRerenderFailure(new Error(renderError));
      harness.bridge.setRerenderHook(() => Object.assign(seen, { rows: S.caustic.rows.map((row) => row.id), errs: S.caustic.errs }));
    }
    await importing;
    if (renderError !== null) {
      assert.deepEqual(seen.rows, ["row-b"], `${label}: B's readable campaign was not adopted before its render failed (positive control)`);
      assert.ok((seen.errs ?? []).length > 0, `${label}: B's project part was not refused (positive control)`);
    }
    assert.equal(S.caustic.errs.length, 1, `${label}: the rollback does not report exactly one error`);
    assertRolledBack(renderError ?? S.caustic.errs[0], label);
    assert.equal(S.project, projectA, `${label}: the project with A's adopted source did not come back`);
    for (const key of ["fit", "ensemble", "rows", "trainDraft", "setupMode", "trainDraftCampaign", "lastTrainRecovery", "trainResult", "trainEligibility", "reviewHandoffConfirmed", "adoptedFit", "adoptedEnsemble", "handoffNote"] as const) {
      assert.equal(S.caustic[key], before[key], `${label}: ${key} of A did not come back`);
    }
    assert.equal(S.caustic.trainResult?.reviewConfirmed, true, `${label}: A's release did not come back`);
    assert.equal(harness.bridge.trainRecoveryCurrent(), true, `${label}: A's R no longer belongs to what is on screen`);
  }
});

test("R16/an export saving during a failed import gets no bar back; its save completes, its late note writes nothing, its run mark refuses a further export until then", async () => {
  const T = strings(S.lang);
  harness.reset();
  const save = savePicker();
  const exporting = harness.bridge.exportCausticBundle();
  await settle();
  assert.equal(S.caustic.progressOwner?.kind, "export", "the export does not own its bar (positive control)");
  await harness.bridge.importCausticBundleFile(readyBundleFile("broken.mfbundle", new Uint8Array([1, 2, 3])));
  assert.equal(S.caustic.errs.length, 1, "the failed import is not reported (positive control)");
  assert.equal(S.caustic.progress, null, "the rollback gave the export its bar back");
  assert.equal(S.caustic.progressOwner, null, "the rollback gave the export its bar owner back");
  const further = harness.bridge.exportCausticBundle();
  await settle();
  assert.equal(S.caustic.bundleNote, T.causticJobRefused("export", "export"), "the export's run mark did not outlive the rollback");
  await further;
  assert.equal(save.names.length, 1, "a further export opened a save dialog while the old one saved");
  const after = S.caustic;
  save.release();
  await exporting;
  assert.equal(S.caustic, after, "the old export wrote its note into the restored state");
  savePicker(false);
  await harness.bridge.exportCausticBundle();
  assert.equal(S.caustic.bundleNote, T.causticBundleSaved(true), "an export after the old save ended was refused");
});

// ---------------------------------------------------------------------------
// C5a: closing the 5a regions. The observation's commit (R11) and the adoption
// of a bundle without a project part (R15) run their table rows under their own
// names; a fit taken over in the interface (R12) makes the draft's owner C its
// own. No reachable path puts a foreign job on the tab while O or I commits
// today (the committing job alone holds busy and the bar); the first two probes
// plant a current fit on the bar so the notice a replacement writes can be read.
// ---------------------------------------------------------------------------

test("C5a/a job the observation's commit replaces is named with the observation, not with a wavelength, z_ref or group change", async () => {
  const T = strings(S.lang);
  harness.reset();
  installOneRow();
  const round = harness.bridge.runObservation();
  const request = await harness.worker.next();
  const planted: MarkedOwner = { kind: "F", ticket: S.caustic.tickets.F };
  S.caustic = { ...S.caustic, progressOwner: planted };
  harness.worker.deliver(request.requestId, observed(request, "row-1"));
  await round;
  assert.deepEqual(Object.keys(S.caustic.observations), ["row-1"], "the round did not commit (positive control)");
  assert.ok(S.caustic.tickets.F > planted.ticket, "the commit did not replace the planted fit (positive control)");
  assert.equal(S.caustic.bundleNote, T.causticJobDiscarded("F", "observation-commit"), "the replaced fit is not named by the observation");
});

test("C5a/a job the adoption of a bundle without a project part replaces is named with the adopted campaign, not a project import", async () => {
  const T = strings(S.lang);
  const measured = exampleMeasuredSource();
  const cases = [
    ["campaign only", campaignBundle("0.8", "row-b"), "campaign-commit"],
    ["with a project part", measuredBundle({ fit: measured.campaign, ensemble: measured.ensemble, project: measuredProject() }), "project-import"],
  ] as const;
  for (const [label, bytes, reason] of cases) {
    harness.reset();
    const projectBefore = S.project;
    const held = heldBundleFile("b.mfbundle", bytes);
    const importing = harness.bridge.importCausticBundleFile(held.file);
    const planted: MarkedOwner = { kind: "F", ticket: S.caustic.tickets.F };
    S.caustic = { ...S.caustic, progressOwner: planted };
    held.release();
    await importing;
    assert.deepEqual(S.caustic.errs, [], `${label}: the import failed (positive control)`);
    assert.equal(S.project === projectBefore, reason === "campaign-commit", `${label}: the project part was decided wrongly (positive control)`);
    assert.ok(S.caustic.tickets.F > planted.ticket, `${label}: the adoption did not replace the planted fit (positive control)`);
    assert.equal(S.caustic.bundleNote, `${T.causticJobDiscarded("F", reason)} ${T.causticBundleImported}`, `${label}: the replaced fit is not named by its reason`);
  }
});

/** A fit in the interface on the train card, with `owner` as the draft's campaign C before it. */
async function fitInTheInterface(owner: string | null): Promise<unknown> {
  const measured = exampleMeasuredSource();
  const uiFit = { ...measured.campaign, campaignFingerprint: "campaign-ui", fingerprint: "fit-ui", ensemble: measured.ensemble };
  fitReadyCampaign();
  // No frames: the export below then carries nothing the stand-in observations could not state.
  S.caustic = { ...S.caustic, observations: {}, trainDraft: operatorDraft(), setupMode: "train", trainDraftCampaign: owner };
  const fit = harness.bridge.fitCausticCampaignFromUi();
  const request = await harness.worker.next();
  harness.worker.deliver(request.requestId, fitted(uiFit));
  await fit;
  assert.equal(S.caustic.fit, uiFit, "the fit was not taken over (positive control)");
  return uiFit;
}

test("C5a/after a fit in the interface, export and re-import of the same campaign keep the draft and the train setup", async () => {
  const T = strings(S.lang);
  const uiFit = await fitInTheInterface(null);
  const save = savePicker(false);
  await harness.bridge.exportCausticBundle();
  await harness.bridge.importCausticBundleFile(readyBundleFile("campaign.mfbundle", save.written[0]));
  assert.notEqual(S.caustic.fit, uiFit, "the exported campaign was not re-imported (positive control)");
  assert.equal(S.caustic.fit?.campaignFingerprint, "campaign-ui", "another campaign came back (positive control)");
  assert.ok(S.caustic.bundleNote?.endsWith(T.causticBundleImported), "the re-import did not complete (positive control)");
  assert.equal(S.caustic.setupMode, "train", "the same known campaign lost its train setup");
  assert.deepEqual(S.caustic.trainDraft, operatorDraft(), "the same known campaign lost its draft");
  assert.equal(S.caustic.trainDraftCampaign, "campaign-ui");
});

test("C5a/after a fit in the interface, the import of another campaign starts fresh even when it was the draft's earlier owner", async () => {
  const measured = exampleMeasuredSource();
  const campaignA = measured.campaign.campaignFingerprint;
  await fitInTheInterface(campaignA);
  await harness.bridge.importCausticBundleFile(readyBundleFile("a.mfbundle", measuredBundle({ fit: measured.campaign, ensemble: measured.ensemble })));
  assert.deepEqual(S.caustic.fit, measured.campaign, "A was not imported (positive control)");
  assert.equal(S.caustic.setupMode, "direct", "A kept the train setup of the campaign fitted in the interface");
  assert.deepEqual(S.caustic.trainDraft, initialMeasurementTrainDraft(), "A kept the draft of the campaign fitted in the interface");
  assert.equal(S.caustic.trainDraftCampaign, campaignA);
});

test("C5a/a fit that adopts nothing leaves the draft's owner as it was", async () => {
  fitReadyCampaign();
  S.caustic = { ...S.caustic, trainDraftCampaign: "campaign-before" };
  const fit = harness.bridge.fitCausticCampaignFromUi();
  const request = await harness.worker.next();
  harness.worker.deliver(request.requestId, { op: "fit", ok: false, errors: ["no convergence"] });
  await fit;
  assert.deepEqual(S.caustic.errs, ["no convergence"], "the fit did not fail (positive control)");
  assert.equal(S.caustic.trainDraftCampaign, "campaign-before");
});

// ---------------------------------------------------------------------------
// F5a: findings of the stage-5a implementation review. A render that fails
// right after a job took busy or its bar (its start render) ends that job
// through its own error path: nothing is left running, the job's own error is
// shown, no rejection escapes, and the current import rolls back to its
// snapshot. Two image-analyzer handoffs, or a handoff and a drop or file pick in
// the analyzer, never put one handoff's patch on another image.
// ---------------------------------------------------------------------------

const START_FAILURE = "the view cannot draw the start";

type SeenAtStart = { busyOwner?: MarkedOwner | null; progressOwner?: MarkedOwner | null };

/** The next render throws, as the start render of the job about to begin; `seen` records who held busy and the bar then. */
function failStartRender(message: string): SeenAtStart {
  const seen: SeenAtStart = {};
  harness.bridge.setRerenderHook(() => {
    seen.busyOwner = S.caustic.busyOwner;
    seen.progressOwner = S.caustic.progressOwner;
    throw new Error(message);
  });
  return seen;
}

/** `null` when the job settled normally, else the message of the rejection that escaped it. */
function escaped(job: Promise<void>): Promise<string | null> {
  return job.then(
    () => null,
    (error: unknown) => (error instanceof Error ? error.message : String(error)),
  );
}

function assertNothingRunning(label: string): void {
  const c = S.caustic;
  assert.deepEqual(
    [c.busy, c.phase, c.busyOwner, c.progress, c.progressOwner],
    [false, null, null, null, null],
    `${label}: busy, its owner or the bar was left behind`,
  );
}

/** Runs a job whose start render fails: it must end with its own error, leave nothing running and post nothing. */
async function assertStartRenderEndsJob(
  label: string,
  holds: "busy" | "bar",
  kind: MarkedOwner["kind"],
  run: () => Promise<void>,
  errs: string[],
): Promise<void> {
  const seen = failStartRender(START_FAILURE);
  const rejection = await escaped(run());
  const holder = holds === "busy" ? seen.busyOwner : seen.progressOwner;
  assert.equal(holder?.kind, kind, `${label}: the failing render was not the job's start render (positive control)`);
  assertNothingRunning(label);
  assert.deepEqual(S.caustic.errs, errs, `${label}: the job's own error is not shown`);
  assert.equal(rejection, null, `${label}: the render failure escaped the job as a rejection`);
  assert.equal(harness.worker.requestCount(), 0, `${label}: the job posted to the worker after its start render failed`);
}

/** Positive control: the next start of `kind` is accepted, so nothing orphaned blocks it. */
function assertNextStartAccepted(kind: "A" | "O" | "F" | "Q" | "T"): void {
  const start = harness.bridge.startCausticJob;
  const end = harness.bridge.endCausticJob;
  assert.ok(start && end, "R01 provides startCausticJob and endCausticJob");
  const owner = start(kind);
  assert.ok(owner !== null, `${kind}: the next start was refused after the failed start render`);
  end(owner);
}

test("F5a/capture: a failing start render ends A with its own error - no busy, owner or bar is left, no file is read", async () => {
  harness.reset();
  const x = frameFile("x.tif");
  await assertStartRenderEndsJob("capture", "busy", "A", () => harness.bridge.ingestCausticFiles([x.file]), [START_FAILURE]);
  assert.equal(x.reads(), 0, "capture: the file was read after the start render failed");
  assert.equal(harness.bridge.causticFiles.size, 0, "capture: a file was registered");
  assertNextStartAccepted("A");
});

test("F5a/observation: a failing start render ends O with its own error - no busy, owner or bar is left, no frame is posted or written", async () => {
  harness.reset();
  installOneRow();
  const frames = S.caustic.observations;
  await assertStartRenderEndsJob("observation", "busy", "O", () => harness.bridge.runObservation(), [START_FAILURE]);
  assert.equal(S.caustic.observations, frames, "observation: the round wrote frames");
  assertNextStartAccepted("O");
});

test("F5a/fit: a failing start render ends F with its own error - no busy, owner or bar is left, nothing is posted or taken over", async () => {
  fitReadyCampaign();
  await assertStartRenderEndsJob("fit", "busy", "F", () => harness.bridge.fitCausticCampaignFromUi(), [START_FAILURE]);
  assert.equal(S.caustic.fit, null, "fit: a fit was taken over");
  assertNextStartAccepted("F");
});

test("F5a/bundle import: a failing start render rolls the current import back to its snapshot - A comes back, the fit its start replaced stays replaced, nothing is read", async () => {
  runningFit();
  S.project = measuredProject();
  S.caustic = { ...S.caustic, files: [{ ...R09_FILE, warnings: [] }], rows: [r09Row("row-1", 0, "1")], wavelengthUm: "2.0" };
  const snapshot = S.caustic;
  const projectA = S.project;
  const heldB = heldBundleFile("b.mfbundle", campaignBundle("0.8", "row-b"));
  const seen = failStartRender(START_FAILURE);
  const rejection = await escaped(harness.bridge.importCausticBundleFile(heldB.file));
  assert.equal(seen.busyOwner?.kind, "I", "the failing render was not the import's start render (positive control)");
  assertRolledBack(START_FAILURE, "import");
  assert.equal(rejection, null, "the render failure escaped the import as a rejection");
  assert.equal(S.project, projectA, "the project of A did not come back");
  for (const key of ["files", "rows", "observations", "fit", "ensemble", "wavelengthUm", "trainDraft", "setupMode"] as const) {
    assert.equal(S.caustic[key], snapshot[key], `${key} of A did not come back as it was`);
  }
  assert.equal(S.caustic.tickets.F, FIT_OWNER.ticket + 1, "the fit the import's start replaced came back");
  assert.equal(harness.bridge.bundleRead.requests(), 0, "the archive was read after the start render failed");

  // Positive control: the next import runs and adopts its bundle.
  heldB.release();
  await harness.bridge.importCausticBundleFile(readyBundleFile("c.mfbundle", campaignBundle("0.8", "row-c")));
  assert.equal(S.caustic.wavelengthUm, "0.8", "the next import was not adopted after the rolled back one");
  assert.deepEqual(
    S.caustic.rows.map((row) => row.id),
    ["row-c"],
  );
  assertNothingRunning("the next import");
});

test("F5a/propagation: a failing start render is the run's own error under its P - the spinner goes back, nothing is posted, the next plan runs and writes", async () => {
  harness.reset();
  S.project = measuredProject();
  const key = harness.bridge.causticPropagationKey();
  harness.bridge.syncCausticPropagation();
  assert.equal(harness.bridge.timers.pending(), 1, "no propagation was planned (positive control)");
  const seen = failStartRender(START_FAILURE);
  harness.bridge.timers.runAll();
  await settle();
  assert.equal(seen.busyOwner?.kind, "P", "the failing render was not the run's start render (positive control)");
  assertNothingRunning("propagation");
  assert.equal(harness.bridge.propagation().busyOwner, null, "the failed run still claims the spinner");
  assert.deepEqual(S.caustic.errs, [START_FAILURE], "the run's own error is not shown");
  assert.equal(S.caustic.envelope, null);
  assert.equal(harness.worker.requestCount(), 0, "the run posted its job after its start render failed");

  // Positive control: the next sync plans afresh for the same inputs, and that run writes.
  harness.bridge.syncCausticPropagation();
  assert.equal(harness.bridge.timers.pending(), 1, "the failed run left nothing to plan again");
  harness.bridge.timers.runAll();
  const request = await harness.worker.next();
  assert.equal(request.identity, key);
  const envelope = envelopeFor("E(K) after the failed start");
  harness.worker.deliver(request.requestId, propagated(request, envelope));
  await settle();
  assert.equal(S.caustic.envelope, envelope, "the next run did not write (positive control)");
  assertNothingRunning("the next run");
});

test("F5a/optic import: a failing start render ends T with its own error - no busy, owner or bar is left, the file is not read", async () => {
  harness.reset();
  const draft = S.caustic.trainDraft;
  const optic = opticFile("doublet.zmx");
  await assertStartRenderEndsJob("optic import", "busy", "T", () => harness.bridge.importTrainOpticFile(optic.file), [
    strings(S.lang).trainZmxRefused(START_FAILURE),
  ]);
  assert.equal(optic.reads(), 0, "optic import: the file was read after the start render failed");
  assert.equal(S.caustic.trainDraft, draft);
  assertNextStartAccepted("T");
});

test("F5a/source import: a failing start render ends Q with its own error - no busy, owner or bar is left, the file is not read, the project stays", async () => {
  harness.reset();
  S.project = measuredProject();
  const project = S.project;
  const read = sourceFile("source.json", "{}");
  await assertStartRenderEndsJob("source import", "busy", "Q", () => harness.bridge.loadRecoverySourceFile(read.file), [START_FAILURE]);
  assert.equal(read.reads(), 0, "source import: the file was read after the start render failed");
  assert.equal(S.project, project);
  assertNextStartAccepted("Q");
});

test("F5a/export: a failing start render ends the export on its own bar with its error - bar and run mark are free, the next export saves", async () => {
  const T = strings(S.lang);
  harness.reset();
  const save = savePicker(false);
  await assertStartRenderEndsJob("export", "bar", "export", () => harness.bridge.exportCausticBundle(), [START_FAILURE]);
  assert.equal(save.names.length, 0, "export: a save dialog opened after the start render failed");
  await harness.bridge.exportCausticBundle();
  assert.equal(S.caustic.bundleNote, T.causticBundleSaved(true), "the next export was refused after the failed start render");
  assert.equal(save.names.length, 1);
});

/** Rows 1 (page 1, z 1) and 2 (page 2, z 2) of the observed campaign with what the handoff reads; the image tab starts empty. */
function handoffCampaign(): void {
  observedCampaign();
  const frame = (id: string, zMm: number): unknown => ({
    ...(frameObservation(id, "ok") as object),
    zMm,
    roi: { rect: { x0: zMm, y0: 5, width: 60, height: 50 } },
    widths: { d4SigmaXmm: 0.41, d4SigmaYmm: 0.43 },
  });
  const observations = { ...S.caustic.observations, "row-1": frame("row-1", 1), "row-2": frame("row-2", 2) };
  S.caustic = { ...S.caustic, observations: observations as unknown as typeof S.caustic.observations };
  S.img = initialState().img;
  S.tab = "caustic";
}

/** The frame z of the handoff the image tab carries, or null. */
function handedZ(): number | null {
  return (S.img.causticHandoff as { zMm?: number } | null)?.zMm ?? null;
}

test("F5a/two overlapping analyzer handoffs: the older one puts no patch on the younger one's image, whichever load answers first", async () => {
  for (const order of ["younger answers first", "older answers first"] as const) {
    handoffCampaign();
    harness.bridge.image.hold();
    const older = harness.bridge.openCausticFrameInAnalyzer("row-1");
    const younger = harness.bridge.openCausticFrameInAnalyzer("row-2");
    assert.equal(harness.bridge.image.pending(), 2, `${order}: both loads are not held (positive control)`);
    if (order === "younger answers first") {
      harness.bridge.image.answer(1, true);
      await settle();
      harness.bridge.image.answer(0, true);
    } else {
      harness.bridge.image.answer(0, true);
      await settle();
    }
    // Whatever is still held (the younger load or its re-decode) answers now.
    harness.bridge.image.release();
    await Promise.all([older, younger]);
    assert.equal(handedZ(), 2, `${order}: the image carries another frame's handoff`);
    assert.equal(S.img.page, "2", `${order}: the image carries another frame's page`);
    assert.deepEqual(
      harness.bridge.image.log,
      ["load:campaign.tif", "load:campaign.tif", "redecode:2", "analysis"],
      `${order}: the older handoff re-decoded or analysed`,
    );
  }
});

test("F5a/a drop or file pick in the analyzer during a handoff: the handoff's patch never lands on that image, neither at the load nor at the re-decode", async () => {
  const dropped = { name: "dropped.tif" };
  // Positive control: an undisturbed handoff completes with its patch and its analysis.
  handoffCampaign();
  harness.bridge.image.hold();
  const alone = harness.bridge.openCausticFrameInAnalyzer("row-2");
  harness.bridge.image.release();
  await alone;
  assert.equal(handedZ(), 2, "an undisturbed handoff did not complete (positive control)");
  assert.deepEqual(harness.bridge.image.log, ["load:campaign.tif", "redecode:2", "analysis"]);

  // The drop arrives while the handoff's load is out, and answers first.
  handoffCampaign();
  harness.bridge.image.hold();
  const atLoad = harness.bridge.openCausticFrameInAnalyzer("row-2");
  const dropAtLoad = harness.bridge.image.drop(dropped);
  harness.bridge.image.answer(1, true);
  await dropAtLoad;
  harness.bridge.image.answer(0, true);
  harness.bridge.image.release();
  await atLoad;
  assert.equal(S.img.fileName, "dropped.tif", "the dropped image is not on screen (positive control)");
  assert.equal(S.img.causticHandoff, null, "at the load: the handoff's patch landed on the dropped image");
  assert.deepEqual(harness.bridge.image.log, ["load:campaign.tif", "load:dropped.tif"], "at the load: the handoff asked the image tab for more");

  // The drop arrives while the handoff's re-decode is out.
  handoffCampaign();
  harness.bridge.image.hold();
  const atRedecode = harness.bridge.openCausticFrameInAnalyzer("row-2");
  harness.bridge.image.answer(0, true);
  await settle();
  assert.equal(harness.bridge.image.pending(), 1, "the re-decode is not held (positive control)");
  const dropAtRedecode = harness.bridge.image.drop(dropped);
  harness.bridge.image.answer(1, true);
  await dropAtRedecode;
  harness.bridge.image.release();
  await atRedecode;
  assert.equal(S.img.fileName, "dropped.tif", "the dropped image is not on screen (positive control)");
  assert.deepEqual(
    harness.bridge.image.log,
    ["load:campaign.tif", "redecode:2", "load:dropped.tif"],
    "at the re-decode: the handoff analysed the dropped image",
  );
});

// ---------------------------------------------------------------------------
// S3 (plan 5-S3): every wait position of the writer inventory gets success,
// refusal/overtaking and error answers. These probes close the rows the region
// probes above left open; the table with every row and its test is
// agents/review/STUFE5A_SCHREIBERINVENTAR_NACHWEIS_2026-09-25.md.
// ---------------------------------------------------------------------------

test("S3/R10 file read: a current capture's failed read ends A with that error; a replaced capture's failed read writes nothing", async () => {
  harness.reset();
  const current = heldBundleFile("x.tif", new Uint8Array(8));
  const capture = harness.bridge.ingestCausticFiles([current.file]);
  current.fail(new Error("the disk went away"));
  await capture;
  assert.deepEqual(S.caustic.errs, ["the disk went away"], "the current capture's read error is not shown");
  assertNothingRunning("current capture, failed read");
  assert.equal(harness.worker.requestCount(), 0, "a failed read was still preflighted");
  assert.equal(harness.bridge.causticFiles.size, 0);

  harness.reset();
  const replaced = heldBundleFile("x.tif", new Uint8Array(8));
  const running = harness.bridge.ingestCausticFiles([replaced.file]);
  const importB = heldBundleFile("b.mfbundle", campaignBundle("0.8", "row-b"));
  const importing = harness.bridge.importCausticBundleFile(importB.file);
  const after = S.caustic;
  const renders = harness.bridge.rerenderLog.length;
  replaced.fail(new Error("the disk went away"));
  await running;
  assert.equal(S.caustic, after, "a replaced capture's failed read wrote into the state");
  assert.equal(harness.bridge.rerenderLog.length, renders, "a replaced capture's failed read repainted");
  importB.release();
  await importing;
  assert.deepEqual(
    S.caustic.rows.map((row) => row.id),
    ["row-b"],
    "the import was not adopted (positive control)",
  );
});

test("S3/R10 between files: a capture replaced after its first file keeps that file's rows and posts no further file; a current one takes both files", async () => {
  harness.reset();
  const x = frameFile("x.tif");
  const y = frameFile("y.tif", true);
  const capture = harness.bridge.ingestCausticFiles([x.file, y.file]);
  const first = await harness.worker.next();
  harness.worker.deliver(first.requestId, preflighted("x.tif"));
  await settle();
  assert.deepEqual(
    S.caustic.rows.map((row) => row.id),
    [`${x.id}:0`],
    "the first file was not taken over (positive control)",
  );
  assert.equal(y.reads(), 1, "the loop did not go on to the next file (positive control)");
  assert.equal(S.caustic.progress?.done, 1, "the bar did not follow the loop");
  harness.bridge.abortCausticUi();
  const after = S.caustic;
  y.release();
  await capture;
  assert.equal(S.caustic, after, "a capture replaced between its files wrote after its next read");
  assert.equal(harness.worker.requestCount(), 1, "a capture replaced between its files posted its next file");
  assert.deepEqual(
    after.rows.map((row) => row.id),
    [`${x.id}:0`],
    "the first file's committed rows went with the abort",
  );

  // Positive control: an undisturbed capture takes both files, one after the other.
  harness.reset();
  const a = frameFile("a.tif");
  const b = frameFile("b.tif");
  const both = harness.bridge.ingestCausticFiles([a.file, b.file]);
  for (const name of ["a.tif", "b.tif"]) {
    const request = await harness.worker.next();
    assert.equal(request.fileName, name);
    harness.worker.deliver(request.requestId, preflighted(name));
  }
  await both;
  assert.deepEqual(
    S.caustic.rows.map((row) => row.id),
    [`${a.id}:0`, `${b.id}:0`],
  );
  assertNothingRunning("two-file capture");
  assert.deepEqual(S.caustic.errs, []);
});

test("S3/R10 R12 direct path: without a worker the job itself decides the core's answer under its ticket - a capture commits, a failing fit ends with its error", async () => {
  const host = globalThis as { Worker?: unknown };
  const fake = host.Worker;
  host.Worker = class {
    constructor() {
      throw new Error("workers are unavailable");
    }
  };
  try {
    // The core's preflight takes an unknown file as a file without pages, with its warning.
    harness.reset();
    const x = frameFile("x.tif");
    await harness.bridge.ingestCausticFiles([x.file]);
    assert.equal(harness.worker.instanceCount(), 0, "a worker was created (premise)");
    assert.deepEqual(S.caustic.errs, [], "the direct preflight answer was refused");
    assert.deepEqual(
      S.caustic.files.map((entry) => entry.sourceFileId),
      [x.id],
      "the capture did not commit the direct answer under its ticket",
    );
    assert.equal(harness.bridge.causticFiles.has(x.id), true);
    assertNothingRunning("direct capture");

    // The core cannot fit the stand-in frames: the fit ends with that error.
    fitReadyCampaign();
    await harness.bridge.fitCausticCampaignFromUi();
    assert.equal(harness.worker.instanceCount(), 0, "a worker was created (premise)");
    assert.equal(S.caustic.tickets.F, 1, "the fit did not start as job F (positive control)");
    assert.equal(S.caustic.errs.length, 1, "the direct fit's failure is not shown");
    assert.equal(S.caustic.fit, null, "a failed direct fit was taken over");
    assertNothingRunning("direct fit");
  } finally {
    host.Worker = fake;
    harness.reset();
  }
});

test("S3/dispatcher: a worker error message fails its own request's job with that error; a worker crash refuses the queue and frees the job that posted", async () => {
  harness.reset();
  const x = frameFile("x.tif");
  const capture = harness.bridge.ingestCausticFiles([x.file]);
  const request = await harness.worker.next();
  harness.worker.fail(request.requestId, "the worker threw");
  await capture;
  assert.deepEqual(S.caustic.errs, ["the worker threw"], "the worker's error message is not the capture's error");
  assertNothingRunning("worker error message");
  assert.equal(harness.bridge.causticFiles.size, 0, "a failed file was registered");
  assert.equal(harness.worker.terminated(), false, "an error message terminated the worker");

  fitReadyCampaign();
  const fit = harness.bridge.fitCausticCampaignFromUi();
  await harness.worker.next();
  harness.worker.crash();
  await fit;
  assert.equal(harness.worker.terminated(), true, "the crashed worker was not terminated");
  assert.equal(harness.bridge.pendingJobCount(), 0, "the crashed worker's queue was not refused");
  assert.deepEqual(S.caustic.errs, ["AbortError"]);
  assertNothingRunning("worker crash");
  assert.equal(S.caustic.fit, null);
});

test("S3/R10 R11 R12 worker wait: a current job whose worker answers with an error ends with that error and gives busy and the bar back", async () => {
  harness.reset();
  const x = frameFile("x.tif");
  const capture = harness.bridge.ingestCausticFiles([x.file]);
  const preflight = await harness.worker.next();
  harness.worker.deliver(preflight.requestId, { op: "preflight", ok: false, errors: ["not a TIFF"] });
  await capture;
  assert.deepEqual(S.caustic.errs, ["not a TIFF"]);
  assertNothingRunning("capture");
  assert.equal(harness.bridge.causticFiles.size, 0, "a refused file was registered");
  assert.deepEqual(S.caustic.rows, []);

  const { observations } = observedCampaign();
  const round = harness.bridge.runObservation();
  const frame = await harness.worker.next();
  harness.worker.deliver(frame.requestId, { op: "observe", ok: false, errors: ["frame refused"] });
  await round;
  assert.deepEqual(S.caustic.errs, ["frame refused"]);
  assertNothingRunning("observation");
  assert.equal(S.caustic.observations, observations, "a failed round wrote frames");
  assert.equal(harness.worker.requestCount(), 1, "a failed round posted its next frame");

  fitReadyCampaign();
  const fit = harness.bridge.fitCausticCampaignFromUi();
  const request = await harness.worker.next();
  harness.worker.deliver(request.requestId, { op: "fit", ok: false, errors: ["no convergence"] });
  await fit;
  assert.deepEqual(S.caustic.errs, ["no convergence"]);
  assertNothingRunning("fit");
  assert.equal(S.caustic.fit, null, "a failed fit was taken over");
});

test("S3/R11 frame read: a round replaced while its frame is read posts and writes nothing, also when that read fails; a current round's failed read ends O with that error", async () => {
  const T = strings(S.lang);
  for (const answer of ["released", "failed"] as const) {
    observedCampaign();
    const held = heldBundleFile("campaign.tif", new Uint8Array(16));
    harness.bridge.causticFiles.set("source-1", held.file);
    const round = harness.bridge.runObservation();
    await settle();
    assert.equal(harness.worker.requestCount(), 0, `${answer}: the frame read is not the held wait point (positive control)`);
    harness.bridge.actions["caustic-row-include"]("row-3");
    const after = S.caustic;
    const renders = harness.bridge.rerenderLog.length;
    if (answer === "released") held.release();
    else held.fail(new Error("the frame went away"));
    await round;
    assert.equal(S.caustic, after, `${answer}: a replaced round wrote after its frame read`);
    assert.equal(harness.bridge.rerenderLog.length, renders, `${answer}: a replaced round repainted`);
    assert.equal(harness.worker.requestCount(), 0, `${answer}: a replaced round posted its frame`);
    assert.equal(after.bundleNote, T.causticJobDiscarded("O", "inclusion"), `${answer}: the replaced round is not named`);
  }

  const { observations } = observedCampaign();
  const failing = heldBundleFile("campaign.tif", new Uint8Array(16));
  harness.bridge.causticFiles.set("source-1", failing.file);
  const round = harness.bridge.runObservation();
  failing.fail(new Error("the frame went away"));
  await round;
  assert.deepEqual(S.caustic.errs, ["the frame went away"], "the current round's read error is not shown");
  assertNothingRunning("current round, failed read");
  assert.equal(S.caustic.observations, observations, "a failed round wrote frames");
});

test("S3/R13 save: a current export whose save fails reports that on its own bar and ends; the next export saves", async () => {
  const T = strings(S.lang);
  harness.reset();
  const save = savePicker();
  const exporting = harness.bridge.exportCausticBundle();
  await settle();
  assert.equal(save.written.length, 1, "the export did not reach its save (positive control)");
  save.fail(new Error("the disk is full"));
  await exporting;
  assert.deepEqual(S.caustic.errs, ["the disk is full"], "the current export's failure is not shown");
  assertNothingRunning("failed export");
  savePicker(false);
  await harness.bridge.exportCausticBundle();
  assert.equal(S.caustic.bundleNote, T.causticBundleSaved(true), "the next export was refused after a failed save");
});

test("S3/R14 archive read: an import overtaken while its archive is read adopts nothing, also when that read fails; a current one adopts after the held read", async () => {
  const T = strings(S.lang);
  for (const answer of ["readable", "corrupt"] as const) {
    harness.reset();
    const bytes = answer === "readable" ? campaignBundle("1.5", "row-a") : new Uint8Array([1, 2, 3]);
    harness.bridge.bundleRead.hold();
    const importing = harness.bridge.importCausticBundleFile(readyBundleFile("a.mfbundle", bytes));
    await settle();
    assert.equal(harness.bridge.bundleRead.pending(), 1, `${answer}: the archive read is not the held wait point (positive control)`);
    assert.equal(harness.bridge.commitCausticTextParam("causticWavelength", "0.9"), true);
    assert.equal(S.caustic.bundleNote, T.causticJobDiscarded("I", "fit-input"), `${answer}: the overtaken import is not named`);
    const after = S.caustic;
    const renders = harness.bridge.rerenderLog.length;
    harness.bridge.bundleRead.release();
    await importing;
    assert.equal(S.caustic, after, `${answer}: the overtaken import wrote after its archive read`);
    assert.equal(harness.bridge.rerenderLog.length, renders, `${answer}: the overtaken import repainted`);
  }

  harness.reset();
  harness.bridge.bundleRead.hold();
  const current = harness.bridge.importCausticBundleFile(readyBundleFile("a.mfbundle", campaignBundle("1.5", "row-a")));
  await settle();
  harness.bridge.bundleRead.release();
  await current;
  assert.equal(S.caustic.wavelengthUm, "1.5", "the current import did not adopt after its held archive read");
  assertNothingRunning("current import");
});

test("S3/R17 decoding and hash: a current optic import ends with its own error at either wait; an overtaken one's failure there writes nothing", async () => {
  const T = strings(S.lang);
  const zmx = new TextEncoder().encode(ZMX_TEXT);
  for (const wait of ["decoding", "hash"] as const) {
    observedCampaign();
    const draft = S.caustic.trainDraft;
    const read = heldBundleFile("doublet.zmx", zmx);
    if (wait === "hash") harness.bridge.hash.hold();
    const importing = harness.bridge.importTrainOpticFile(read.file);
    if (wait === "decoding") read.fail(new Error("the file went away"));
    else {
      read.release();
      await settle();
      assert.equal(harness.bridge.hash.pending(), 1, "the hash is not the held wait point (positive control)");
      harness.bridge.hash.fail(new Error("no digest"));
    }
    await importing;
    const error = wait === "decoding" ? "the file went away" : "no digest";
    assert.deepEqual(S.caustic.errs, [T.trainZmxRefused(error)], `${wait}: the current optic import's error is not shown`);
    assertNothingRunning(`current optic import, failed ${wait}`);
    assert.equal(S.caustic.trainDraft, draft, `${wait}: a failed optic import wrote the draft`);
  }

  for (const wait of ["decoding", "hash"] as const) {
    observedCampaign();
    const read = heldBundleFile("doublet.zmx", zmx);
    if (wait === "hash") harness.bridge.hash.hold();
    const importing = harness.bridge.importTrainOpticFile(read.file);
    if (wait === "hash") {
      read.release();
      await settle();
    }
    harness.bridge.trainControl("caustic-train-focal-length", "60");
    const after = S.caustic;
    const renders = harness.bridge.rerenderLog.length;
    assert.equal(after.busyOwner, null, `${wait}: the train field did not overtake T (premise)`);
    if (wait === "decoding") read.fail(new Error("the file went away"));
    else harness.bridge.hash.fail(new Error("no digest"));
    await importing;
    assert.equal(S.caustic, after, `${wait}: an overtaken optic import's failure wrote into the state`);
    assert.equal(harness.bridge.rerenderLog.length, renders, `${wait}: an overtaken optic import's failure repainted`);
  }
});

test("S3/R18: a current source import whose JSON read fails ends Q with that error; an overtaken one's failed bundle or archive read writes nothing", async () => {
  const T = strings(S.lang);
  harness.reset();
  S.project = measuredProject();
  const project = S.project;
  const json = sourceFile("source.json", "{}", true);
  const loading = harness.bridge.loadRecoverySourceFile(json.file);
  await settle();
  json.fail(new Error("the disk is gone"));
  await loading;
  assert.deepEqual(S.caustic.errs, ["the disk is gone"], "the current source import's read error is not shown");
  assertNothingRunning("current source import, failed JSON read");
  assert.equal(S.project, project);

  for (const wait of ["bundle file read", "archive read"] as const) {
    harness.reset();
    S.project = measuredProject();
    const read = sourceFile("source.mfbundle", new Uint8Array([1, 2, 3]), wait === "bundle file read");
    if (wait === "archive read") harness.bridge.bundleRead.hold();
    const pending = harness.bridge.loadRecoverySourceFile(read.file);
    await settle();
    assert.equal(harness.bridge.bundleRead.pending(), wait === "archive read" ? 1 : 0, `${wait}: not the held wait point (positive control)`);
    changeLens(300);
    const after = S.caustic;
    const projectAfter = S.project;
    const renders = harness.bridge.rerenderLog.length;
    if (wait === "archive read") harness.bridge.bundleRead.release();
    else read.fail(new Error("the disk is gone"));
    await pending;
    assert.equal(S.caustic, after, `${wait}: an overtaken source import's failure wrote into the state`);
    assert.equal(S.project, projectAfter, `${wait}: an overtaken source import touched the project`);
    assert.equal(harness.bridge.rerenderLog.length, renders, `${wait}: an overtaken source import repainted`);
    assert.equal(after.bundleNote, T.causticJobDiscarded("Q", "beamline"), `${wait}: the overtaken source import is not named`);
  }
});

test("S3/R21 load and re-decode: a failed load gets no patch, a failed re-decode starts no analysis; a first-page handoff completes without a re-decode", async () => {
  handoffCampaign();
  harness.bridge.image.hold();
  const failedLoad = harness.bridge.openCausticFrameInAnalyzer("row-2");
  harness.bridge.image.answer(0, false);
  await failedLoad;
  assert.equal(S.img.causticHandoff, null, "a failed load got the handoff's patch");
  assert.deepEqual(harness.bridge.image.log, ["load:campaign.tif"], "a failed load was re-decoded or analysed");

  handoffCampaign();
  harness.bridge.image.hold();
  const failedRedecode = harness.bridge.openCausticFrameInAnalyzer("row-2");
  harness.bridge.image.answer(0, true);
  await settle();
  assert.equal(harness.bridge.image.pending(), 1, "the re-decode is not held (positive control)");
  harness.bridge.image.answer(0, false);
  await failedRedecode;
  assert.equal(handedZ(), 2, "the loaded frame lost its patch (positive control)");
  assert.deepEqual(harness.bridge.image.log, ["load:campaign.tif", "redecode:2"], "a failed re-decode was analysed");

  // Positive control: a first-page frame is analysed right after its load.
  handoffCampaign();
  await harness.bridge.openCausticFrameInAnalyzer("row-1");
  assert.equal(handedZ(), 1);
  assert.equal(S.img.page, "1");
  assert.deepEqual(harness.bridge.image.log, ["load:campaign.tif", "analysis"]);
});

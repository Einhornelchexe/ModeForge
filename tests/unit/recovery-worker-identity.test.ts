import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import {
  createMeasuredMomentBeam,
  parseProjectJson,
  selectActiveSourceEnsemble,
  type ActiveSourceSelection,
  type BeamInput,
  type BeamlineComponent,
  type MeasuredEnvelopeResult,
  type ModeForgeProject,
} from "../../packages/api/src/index.ts";
import { bytesToBase64 } from "../../packages/caustic/src/ensemble.ts";
import type { MomentBeam } from "../../packages/caustic/src/recovery-contracts.ts";
import type {
  MeasuredSourceEnsemble,
} from "../../packages/caustic/src/contracts.ts";
import {
  runCausticWorkerRequest,
  type CausticWorkerRequest,
} from "../../apps/web/src/caustic-worker.ts";
import { recoveryEvidenceSample } from "./recovery-evidence-fixture.ts";
import { recoverySectionSample, referenceTrainBody, restampEnsemble } from "./recovery-section-fixture.ts";

// ----------------------------------------------------------------------------
// Stage 3 / lane I3b: the identity of a propagation run (Plan R-01, I-T3).
//
// Three properties are protected here, and each of them is read off numbers a
// user would see, never off a flag:
//
// I-T3    A worker answer that arrives after the measurement train changed, or
//         after its run was aborted, is refused: the envelope on screen stays
//         the new one, and the run state is not released by a run that no
//         longer owns it.
// key     Two runs that differ ONLY in the drawn-calibration digest, and two
//         that differ ONLY in the recovery digest, get different cache keys.
//         Both pairs share the moment digest on purpose - that is exactly the
//         collision the old key could not see.
// plane   A recovered source is handed its own recovery ensemble, never the
//         measurement ensemble. The two are twenty times apart in waist
//         radius, so a mix-up shows up in the propagated band, not in a
//         boolean.
//
// Stage 5b: the selector recalculates a recovery section from the measurement
// archive before it hands out an ensemble, so every fixture below is a real
// record out of the package's own runs (`recovery-section-fixture.ts`) - the
// shipped campaign, back-calculated through a stated measurement train. The
// train is the only knob; a hand-stamped section would stop validating and
// `selectActiveSourceEnsemble` would answer `null` before a single request
// was sent.
// ----------------------------------------------------------------------------

const EXAMPLE_PATH = join(process.cwd(), "examples/measured-source.modeforge.json");
const MAIN_PATH = join(process.cwd(), "apps/web/src/main.ts");
const API_PATH = join(process.cwd(), "packages/api/src/index.ts");

type MainPropagationHelpers = {
  causticPropagationIdentity: (
    selection: ActiveSourceSelection | null,
    beam: BeamInput,
    components: readonly BeamlineComponent[],
  ) => string | null;
  applyCausticPropagationReturn: <S extends PropagationState>(
    state: S,
    run: { token: number; identity: string; ownsBusy: boolean },
    current: { token: number; identity: string | null; busyOwnerToken: number | null },
    returned: { identity: string; envelope: MeasuredEnvelopeResult } | { identity: string; error: string },
  ) => S;
};

type PropagationState = {
  envelope: MeasuredEnvelopeResult | null;
  busy: boolean;
  phase: "preflight" | "observe" | "aggregate" | "fit" | "propagate" | "bundle" | null;
  progress: unknown;
  errs: string[];
};

/**
 * Cut a marked region out of the shipping `main.ts`.
 *
 * A missing marker fails loudly: a test that quietly found nothing would be
 * green for the wrong reason.
 */
function markedRegion(source: string, name: string): string {
  const begin = `// [I3b] ${name} begin`;
  const end = `// [I3b] ${name} end`;
  const from = source.indexOf(begin);
  const to = source.indexOf(end);
  assert.ok(from >= 0, `main.ts no longer carries the marker "${begin}"`);
  assert.ok(to > from, `main.ts no longer carries the marker "${end}"`);
  return source.slice(from + begin.length, to);
}

/**
 * The two DOM-free helpers of `apps/web/src/main.ts`, executed from the file
 * that ships.
 *
 * `main.ts` cannot be imported here: it queries the DOM and imports CSS at
 * module scope. The marked regions are therefore lifted out verbatim and
 * loaded through node's own type stripping - the same mechanism that runs
 * these tests - so the assertions below hit the shipping key recipe and the
 * shipping guard instead of a second copy written for the test. Only the
 * import line is re-pointed, because the snippet lives in a temp directory;
 * that is what a bundler does to the same file.
 */
async function loadMainPropagationHelpers(): Promise<MainPropagationHelpers> {
  const source = readFileSync(MAIN_PATH, "utf8");
  const header = `import { canonicalJson } from ${JSON.stringify(pathToFileURL(API_PATH).href)};\n`;
  const snippet = `${header}${markedRegion(source, "propagation-identity")}\n${markedRegion(source, "propagation-return")}\n`;
  const dir = mkdtempSync(join(tmpdir(), "modeforge-worker-identity-"));
  const file = join(dir, "main-propagation-helpers.mts");
  try {
    writeFileSync(file, snippet, "utf8");
    return (await import(pathToFileURL(file).href)) as MainPropagationHelpers;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const main = await loadMainPropagationHelpers();

function float64Bytes(values: Float64Array): Uint8Array {
  const bytes = new Uint8Array(values.length * 8);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < values.length; i += 1) view.setFloat64(i * 8, values[i], true);
  return bytes;
}

function decodeColumn(base64: string): number[] {
  const bytes = Uint8Array.from(Buffer.from(base64, "base64"));
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out: number[] = [];
  for (let i = 0; i < bytes.byteLength / 8; i += 1) out.push(view.getFloat64(i * 8, true));
  return out;
}

/**
 * The same ensemble with every drawn wavelength set to `wavelengthUm`, both
 * digests re-formed with the package recipe. The moment columns are untouched,
 * so the moment digest cannot tell the two apart - it does not cover the drawn
 * calibration block at all. That is the pair the cache key has to tell apart.
 */
function withDrawnWavelength(ensemble: MeasuredSourceEnsemble, wavelengthUm: number): MeasuredSourceEnsemble {
  const edited = structuredClone(ensemble);
  edited.tuples.wavelengthUm = bytesToBase64(float64Bytes(new Float64Array(edited.tuples.count).fill(wavelengthUm)));
  restampEnsemble(edited);
  return edited;
}

type RecoveredFixture = {
  project: ModeForgeProject;
  measuredProject: ModeForgeProject;
  ensemble: MeasuredSourceEnsemble;
  measuredEnsemble: MeasuredSourceEnsemble;
  recoveryDigest: string;
  beam: MomentBeam;
  beamline: BeamlineComponent[];
};

/** The operator's measurement train: the reference train with the stated changes. */
type TrainChange = { focalLengthMm?: number; apertureRadiusMm?: number };

/**
 * A project whose active source is a back-calculation of the shipped example
 * campaign, out of the package's own runs (`tests/unit/recovery-section-fixture.ts`):
 * back-calculation, ensemble run with the production gates, recorded verdicts
 * and the factory's beam. The selector recalculates that section before it
 * hands out an ensemble (stage 5b), so a hand-stamped section would be
 * answered with `null` before a single request was sent.
 *
 * The measured archive stays in the file, which is the whole point: the
 * selector has both ensembles in front of it and has to pick by plane. The
 * measured project is the same file with the measured beam the factory hands
 * off for that very archive.
 *
 * The train is the knob. The focal length changes the back-calculation - its
 * source, its ensemble and its recovery digest; the clear aperture of a lens
 * that does not clip changes the train and so the recovery digest, while the
 * recovered ensemble stays the same byte for byte.
 */
function makeRecoveredFixture(change: TrainChange = {}): RecoveredFixture {
  const parsedExample = parseProjectJson(readFileSync(EXAMPLE_PATH, "utf8"));
  assert.equal(parsedExample.ok, true, parsedExample.ok ? "" : parsedExample.errors.join("; "));
  if (!parsedExample.ok) throw new Error("the shipped example project no longer parses");

  const reference = referenceTrainBody(recoveryEvidenceSample().campaign);
  const sample = recoverySectionSample({
    train: {
      ...reference,
      optic: {
        kind: "thin-lens",
        focalLengthMm: change.focalLengthMm ?? 50,
        apertureRadiusMm: change.apertureRadiusMm ?? 25,
      },
    },
  });
  assert.ok(sample.beam !== null, `the fixture record has to release a source: ${sample.factoryReasons.join(", ")}`);
  if (sample.beam === null) throw new Error("unreachable");
  const recovered = sample.section.recovered;
  if (recovered === null || recovered.status !== "calculated" || recovered.uncertainty === null) {
    throw new Error("the fixture record has to carry a calculated recovery ensemble");
  }

  const measured = sample.measuredSource;
  // The delivered beam is its own copy, as it is in a file.
  const beam = structuredClone(sample.beam);
  const measuredBeam = createMeasuredMomentBeam(measured.campaign, {
    ensemble: measured.ensemble,
    createdAt: "2026-09-22T12:00:00.000Z",
  });

  return {
    project: { ...parsedExample.value, measuredSource: measured, beam, sourceRecovery: sample.section },
    measuredProject: { ...parsedExample.value, measuredSource: measured, beam: measuredBeam },
    ensemble: recovered.uncertainty.ensemble,
    measuredEnsemble: measured.ensemble,
    recoveryDigest: recovered.recoveryDigest,
    beam,
    beamline: parsedExample.value.beamline,
  };
}

/** The selection the interface would act on, refusing to guess when there is none. */
function selectionOf(project: ModeForgeProject): ActiveSourceSelection {
  const selection = selectActiveSourceEnsemble(project);
  assert.notEqual(selection, null, "the project no longer offers an active source");
  if (selection === null) throw new Error("unreachable");
  return selection;
}

let requestId = 0;

/** Run the propagation through the SHIPPING worker dispatch, identity and all. */
async function propagate(
  beam: BeamInput,
  components: BeamlineComponent[],
  ensemble: MeasuredSourceEnsemble,
  identity: string,
): Promise<Extract<Awaited<ReturnType<typeof runCausticWorkerRequest>>, { type: "done" }>["result"]> {
  requestId += 1;
  const request: CausticWorkerRequest = {
    op: "propagate",
    requestId,
    identity,
    input: { beam, components, ensemble },
  };
  const response = await runCausticWorkerRequest(request);
  assert.equal(response.type, "done", response.type === "error" ? response.message : "");
  if (response.type !== "done") throw new Error("unreachable");
  return response.result;
}

/**
 * The widest 97.5 % band radius on the x axis - one of the numbers the
 * operator reads off the beam path. Past `suppressedFromIndex` the band is not
 * shown at all, so it is not part of what a stale answer could show either.
 */
function peakBandRadiusMm(envelope: MeasuredEnvelopeResult): number {
  assert.notEqual(envelope.bands, null, "the propagation produced no band");
  if (envelope.bands === null) throw new Error("unreachable");
  const band = envelope.bands.x;
  const visible = band.q975.slice(0, band.suppressedFromIndex ?? band.q975.length);
  assert.ok(visible.length > 0, "the propagation shows no band at all");
  assert.ok(visible.every((value) => Number.isFinite(value)), "the visible band carries a non-finite radius");
  return Math.max(...visible);
}

function freshState(envelope: MeasuredEnvelopeResult | null): PropagationState {
  return { envelope, busy: false, phase: null, progress: null, errs: [] };
}

// ---------------------------------------------------------------------------
// Selection by plane
// ---------------------------------------------------------------------------

test("a recovered source is propagated with its own ensemble, never the measurement ensemble", async () => {
  const fixture = makeRecoveredFixture({ focalLengthMm: 5 });

  // Both archives sit in the same file, and they are deliberately far apart: a
  // real back-calculation through a 5 mm lens puts the source at roughly a
  // twentieth of the measurement campaign's waist radius.
  const measuredWaistMm = decodeColumn(fixture.measuredEnsemble.tuples.w0xMm)[0];
  const recoveredWaistMm = decodeColumn(fixture.ensemble.tuples.w0xMm)[0];
  assert.notEqual(fixture.ensemble.digest, fixture.measuredEnsemble.digest);
  assert.ok(
    measuredWaistMm / recoveredWaistMm > 10,
    `the two sources are not far enough apart to see a mix-up: ${recoveredWaistMm} vs ${measuredWaistMm} mm`,
  );

  const recoveredSelection = selectionOf(fixture.project);
  assert.equal(recoveredSelection.plane, "recovered");
  assert.equal(recoveredSelection.momentDigest, fixture.ensemble.digest);
  assert.notEqual(recoveredSelection.momentDigest, fixture.measuredEnsemble.digest);
  assert.equal(recoveredSelection.recoveryDigest, fixture.recoveryDigest);
  // The recovered tuples already stand at the source, so the selection puts the
  // reference plane at 0 instead of the campaign plane of the measurement.
  assert.equal(recoveredSelection.zRefMm, 0);

  const measuredSelection = selectionOf(fixture.measuredProject);
  assert.equal(measuredSelection.plane, "measured");
  assert.equal(measuredSelection.momentDigest, fixture.measuredEnsemble.digest);
  assert.equal(measuredSelection.recoveryDigest, null);
  assert.notEqual(measuredSelection.zRefMm, 0);

  // The numbers, not the labels: the same beamline produces envelopes that are
  // nowhere near each other, so handing the recovered beam the measurement
  // ensemble would be visible on screen.
  const recoveredRun = await propagate(
    fixture.beam,
    fixture.beamline,
    recoveredSelection.ensemble,
    "identity-recovered",
  );
  assert.equal(recoveredRun.op, "propagate");
  assert.equal(recoveredRun.ok, true, recoveredRun.ok ? "" : recoveredRun.errors.join("; "));
  if (recoveredRun.op !== "propagate" || !recoveredRun.ok) throw new Error("unreachable");

  const measuredRun = await propagate(
    fixture.measuredProject.beam,
    fixture.beamline,
    measuredSelection.ensemble,
    "identity-measured",
  );
  assert.equal(measuredRun.op, "propagate");
  assert.equal(measuredRun.ok, true, measuredRun.ok ? "" : measuredRun.errors.join("; "));
  if (measuredRun.op !== "propagate" || !measuredRun.ok) throw new Error("unreachable");

  const recoveredPeak = peakBandRadiusMm(recoveredRun.result);
  const measuredPeak = peakBandRadiusMm(measuredRun.result);
  assert.ok(
    Math.abs(recoveredPeak - measuredPeak) / Math.max(recoveredPeak, measuredPeak) > 0.5,
    `the two envelopes are too close to tell apart: ${recoveredPeak} vs ${measuredPeak} mm`,
  );

  // And the wrong pairing is not a warning but a refusal: the recovered beam
  // names its own ensemble, so the measurement ensemble is rejected outright.
  const crossed = await propagate(
    fixture.beam,
    fixture.beamline,
    fixture.measuredEnsemble,
    "identity-recovered",
  );
  assert.equal(crossed.op, "propagate");
  assert.equal(crossed.ok, false, "the measurement ensemble was accepted for a recovered beam");
  if (crossed.op !== "propagate" || crossed.ok) throw new Error("unreachable");
  assert.match(crossed.errors.join("; "), /recovered source coupling refused/);
});

// ---------------------------------------------------------------------------
// Key identity
// ---------------------------------------------------------------------------

test("the propagation key separates sources that share a moment digest", () => {
  const fixture = makeRecoveredFixture();
  const beam = fixture.beam as unknown as BeamInput;
  const components = fixture.beamline;

  // Pair 1: the SAME moment columns, a different drawn wavelength - the real
  // recovery ensemble and a copy of it with every drawn wavelength moved, both
  // digests re-formed. The moment digest cannot tell these two apart - it does
  // not cover the drawn calibration block at all.
  const ensembleA = fixture.ensemble;
  const ensembleB = withDrawnWavelength(fixture.ensemble, 1.03);
  assert.equal(ensembleA.digest, ensembleB.digest);
  assert.notEqual(ensembleA.calibrationDigest, ensembleB.calibrationDigest);

  const selectionA: ActiveSourceSelection = {
    plane: "recovered",
    ensemble: ensembleA,
    momentDigest: ensembleA.digest,
    calibrationDigest: ensembleA.calibrationDigest as string,
    recoveryDigest: fixture.recoveryDigest,
    zRefMm: 0,
  };
  const selectionB: ActiveSourceSelection = {
    ...selectionA,
    ensemble: ensembleB,
    calibrationDigest: ensembleB.calibrationDigest as string,
  };

  const keyA = main.causticPropagationIdentity(selectionA, beam, components);
  const keyB = main.causticPropagationIdentity(selectionB, beam, components);
  assert.notEqual(keyA, null);
  assert.notEqual(
    keyA,
    keyB,
    "two sources with different drawn calibrations share a cache key: a stale envelope answers for the wrong one",
  );

  // Pair 2: the same ensemble, byte for byte, out of a different measurement
  // train - a wider clear aperture that clips nothing, so the back-calculation
  // is the same. Both digests of the ensemble match; only the recovery digest
  // moves.
  const other = makeRecoveredFixture({ apertureRadiusMm: 30 });
  assert.equal(other.ensemble.digest, fixture.ensemble.digest);
  assert.equal(other.ensemble.calibrationDigest, fixture.ensemble.calibrationDigest);
  assert.notEqual(other.recoveryDigest, fixture.recoveryDigest);

  const keyTrain1 = main.causticPropagationIdentity(selectionOf(fixture.project), beam, components);
  const keyTrain2 = main.causticPropagationIdentity(selectionOf(other.project), beam, components);
  assert.notEqual(
    keyTrain1,
    keyTrain2,
    "two back-calculations of the same campaign share a cache key: the train change would go unnoticed",
  );

  // The key is deterministic, otherwise nothing would ever hit the cache.
  assert.equal(keyTrain1, main.causticPropagationIdentity(selectionOf(fixture.project), beam, components));
  // And the plane is part of it: an empty beamline has no propagation at all.
  assert.equal(main.causticPropagationIdentity(selectionA, beam, []), null);
  assert.equal(main.causticPropagationIdentity(null, beam, components), null);
});

// ---------------------------------------------------------------------------
// I-T3: a late worker answer
// ---------------------------------------------------------------------------

test("I-T3: a worker answer delivered late after a train change is refused", async () => {
  const wide = makeRecoveredFixture({ focalLengthMm: 5 });
  const narrow = makeRecoveredFixture();

  const identityOld = main.causticPropagationIdentity(selectionOf(wide.project), wide.beam as unknown as BeamInput, wide.beamline);
  const identityNew = main.causticPropagationIdentity(selectionOf(narrow.project), narrow.beam as unknown as BeamInput, narrow.beamline);
  assert.notEqual(identityOld, null);
  assert.notEqual(identityNew, null);
  assert.notEqual(identityOld, identityNew);
  if (identityOld === null || identityNew === null) throw new Error("unreachable");

  const oldRun = await propagate(wide.beam, wide.beamline, wide.ensemble, identityOld);
  const newRun = await propagate(narrow.beam, narrow.beamline, narrow.ensemble, identityNew);
  assert.equal(oldRun.op, "propagate");
  assert.equal(newRun.op, "propagate");
  if (oldRun.op !== "propagate" || !oldRun.ok || newRun.op !== "propagate" || !newRun.ok) {
    throw new Error("the fixture propagations no longer succeed");
  }

  // The worker hands the identity back unchanged; that echo is what the guard
  // compares, so a run that lost it could never be matched to its question.
  assert.equal(oldRun.identity, identityOld);
  assert.equal(newRun.identity, identityNew);

  const oldPeak = peakBandRadiusMm(oldRun.result);
  const newPeak = peakBandRadiusMm(newRun.result);
  assert.ok(
    oldPeak / newPeak > 2,
    `the two envelopes are too close to catch a stale one: ${oldPeak} vs ${newPeak} mm`,
  );

  // (a) The superseded run already had its replacement started, so the run
  //     counter has moved on. Its answer must not repaint the envelope.
  const afterNew = freshState(newRun.result);
  const staleByToken = main.applyCausticPropagationReturn(
    afterNew,
    { token: 1, identity: identityOld, ownsBusy: true },
    { token: 2, identity: identityNew, busyOwnerToken: null },
    { identity: identityOld, envelope: oldRun.result },
  );
  assert.equal(peakBandRadiusMm(staleByToken.envelope as MeasuredEnvelopeResult), newPeak);
  assert.notEqual(peakBandRadiusMm(staleByToken.envelope as MeasuredEnvelopeResult), oldPeak);

  // (b) The replacement is only SCHEDULED - the debounce has not fired, so the
  //     run counter still reads 1 while the key on screen is already the new
  //     one. Only the identity catches this one.
  const staleByIdentity = main.applyCausticPropagationReturn(
    afterNew,
    { token: 1, identity: identityOld, ownsBusy: true },
    { token: 1, identity: identityNew, busyOwnerToken: 1 },
    { identity: identityOld, envelope: oldRun.result },
  );
  assert.equal(peakBandRadiusMm(staleByIdentity.envelope as MeasuredEnvelopeResult), newPeak);
  assert.notEqual(peakBandRadiusMm(staleByIdentity.envelope as MeasuredEnvelopeResult), oldPeak);

  // (c) An answer that carries an identity the run never asked for: the echo
  //     itself is the mismatch, even though run and screen agree.
  const mismatchedEcho = main.applyCausticPropagationReturn(
    afterNew,
    { token: 2, identity: identityNew, ownsBusy: true },
    { token: 2, identity: identityNew, busyOwnerToken: 2 },
    { identity: identityOld, envelope: oldRun.result },
  );
  assert.equal(peakBandRadiusMm(mismatchedEcho.envelope as MeasuredEnvelopeResult), newPeak);
  assert.notEqual(peakBandRadiusMm(mismatchedEcho.envelope as MeasuredEnvelopeResult), oldPeak);

  // (d) The positive control. Without it every assertion above would also hold
  //     for a guard that simply refuses everything.
  const applied = main.applyCausticPropagationReturn(
    freshState(oldRun.result),
    { token: 2, identity: identityNew, ownsBusy: true },
    { token: 2, identity: identityNew, busyOwnerToken: 2 },
    { identity: identityNew, envelope: newRun.result },
  );
  assert.equal(peakBandRadiusMm(applied.envelope as MeasuredEnvelopeResult), newPeak);
});

test("I-T3: a late answer neither releases a foreign run state nor pins its error", async () => {
  const wide = makeRecoveredFixture({ focalLengthMm: 5 });
  const narrow = makeRecoveredFixture();
  const identityOld = main.causticPropagationIdentity(selectionOf(wide.project), wide.beam as unknown as BeamInput, wide.beamline);
  const identityNew = main.causticPropagationIdentity(selectionOf(narrow.project), narrow.beam as unknown as BeamInput, narrow.beamline);
  if (identityOld === null || identityNew === null) throw new Error("the fixtures produce no identity");

  const oldRun = await propagate(wide.beam, wide.beamline, wide.ensemble, identityOld);
  if (oldRun.op !== "propagate" || !oldRun.ok) throw new Error("the fixture propagation no longer succeeds");

  // Run 1 claimed the spinner; run 2 superseded it and now owns it while its
  // own job is still out. The visible state is "working (propagate)".
  const working: PropagationState = {
    envelope: null,
    busy: true,
    phase: "propagate",
    progress: { phase: "propagate", done: 0, total: 0, label: "", startedAt: 0 },
    errs: [],
  };

  const late = main.applyCausticPropagationReturn(
    working,
    { token: 1, identity: identityOld, ownsBusy: true },
    { token: 2, identity: identityNew, busyOwnerToken: 2 },
    { identity: identityOld, envelope: oldRun.result },
  );
  assert.equal(late.busy, true, "a superseded run switched off a spinner it does not own");
  assert.equal(late.phase, "propagate");
  assert.notEqual(late.progress, null);
  assert.equal(late.envelope, null, "a superseded run put its envelope on screen");

  // The abort of run 1 arrives just as late, and must not be pinned on run 2.
  const lateAbort = main.applyCausticPropagationReturn(
    working,
    { token: 1, identity: identityOld, ownsBusy: true },
    { token: 2, identity: identityNew, busyOwnerToken: 2 },
    { identity: identityOld, error: "AbortError" },
  );
  assert.equal(lateAbort.busy, true);
  assert.equal(lateAbort.phase, "propagate");
  assert.deepEqual(lateAbort.errs, [], "the aborted run reported its error against the run that replaced it");

  // Positive control for the error path: the CURRENT run's failure does clear
  // the spinner and does show up, otherwise the tab would hang on "working".
  const ownFailure = main.applyCausticPropagationReturn(
    working,
    { token: 2, identity: identityNew, ownsBusy: true },
    { token: 2, identity: identityNew, busyOwnerToken: 2 },
    { identity: identityNew, error: "AbortError" },
  );
  assert.equal(ownFailure.busy, false);
  assert.equal(ownFailure.phase, null);
  assert.deepEqual(ownFailure.errs, ["AbortError"]);

  // A run that never owned the spinner does not take it away either, even when
  // its own answer is accepted.
  const borrowed = main.applyCausticPropagationReturn(
    working,
    { token: 2, identity: identityNew, ownsBusy: false },
    { token: 2, identity: identityNew, busyOwnerToken: null },
    { identity: identityNew, envelope: oldRun.result },
  );
  assert.equal(borrowed.busy, true);
  assert.equal(borrowed.phase, "propagate");
  assert.notEqual(borrowed.envelope, null);
});

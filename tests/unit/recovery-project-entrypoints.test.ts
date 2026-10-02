import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  causticHandoffIdentity,
  createMeasuredMomentBeam,
  interpretCausticBundle,
  parseProjectJson,
  runHeadlessJob,
  runHeadlessJobJson,
  runModeForgeProject,
  runModeForgeProjectJson,
  selectActiveSourceEnsemble,
  serializeProject,
  TRAIN_BUNDLE_PATH,
  type BeamlineComponent,
  type InterpretCausticBundleResult,
  type ModeForgeProject,
  type ValidationResult,
} from "../../packages/api/src/index.ts";
import { computeSim, denseRunFor } from "../../apps/web/src/compute.ts";
import type { AppState } from "../../apps/web/src/state.ts";
import type { SourceRecoveryProjectSection, StoredRecoveryCalculated } from "../../packages/caustic/src/recovery-contracts.ts";
import { recoverySectionSample, restampRecovery, type RecoverySectionSample } from "./recovery-section-fixture.ts";

// ============================================================================
// 5-B3 - every entry point refuses the same manipulated, correctly re-stamped
// record BEFORE it simulates or changes a project
// (Plan/MESSSTRECKE_RUECKRECHNUNG_STUFE5 v4, "5b - Factory und Eingaenge").
//
// The record is the real one of recovery-section-fixture.ts. The manipulation
// is the plan's 5-B1 attack: the active, the stored and the nominal width all
// moved by 1 mm together, the axis bodies following, and every digest a forger
// can re-stamp re-stamped. The three copies agree with each other; only the
// recalculation from the archived inputs does not. Each entry point is shown
// twice: the unchanged record passes (positive control), the manipulated one
// is refused by name - `nominal-recovery-mismatch` - with nothing simulated
// and nothing assigned.
//
// Entry points: the JSON parser with the recovered beam active and with the
// record inert under a measured beam, the object runner, the JSON runner, both
// headless dispatchers, the handoff identity and the source selection, the
// bundle interpretation with a lax injected parser (the activation path of an
// inert record), the direct source application of `main.ts`, and both web
// computations of `compute.ts` (the canonical/dense pair and the optimizer's
// dense preview).
// ============================================================================

const KEY = "nominal-recovery-mismatch";

const FREE_SPACE: BeamlineComponent[] = [{ id: "fs1", kind: "free-space", lengthMm: 100 }];

type Records = {
  sample: RecoverySectionSample;
  intact: SourceRecoveryProjectSection;
  forged: SourceRecoveryProjectSection;
  intactBeam: ModeForgeProject["beam"];
  forgedBeam: ModeForgeProject["beam"];
};

let cached: Records | null = null;

/** The real record and its 5-B1 forgery (three copies moved together, digests re-stamped). */
function records(): Records {
  if (cached !== null) return structuredClone(cached);
  const sample = recoverySectionSample();
  assert.ok(sample.beam !== null, `the fixture has to release a source: ${sample.factoryReasons.join(", ")}`);
  const forged = structuredClone(sample.section);
  const recovered = forged.recovered as StoredRecoveryCalculated;
  const forgedBeam = structuredClone(sample.beam);
  for (const beam of [forgedBeam, recovered.beam, recovered.nominal.beam]) {
    if (beam === null || beam.kind !== "moment") throw new Error("expected moment beams");
    beam.d4SigmaDiameterXmm += 1;
    beam.d4SigmaDiameterYmm = (beam.d4SigmaDiameterYmm ?? beam.d4SigmaDiameterXmm) + 1;
  }
  recovered.nominal.x.w0Mm += 0.5;
  recovered.nominal.y.w0Mm += 0.5;
  recovered.nominal.x.d4SigmaDiameterMm += 1;
  recovered.nominal.y.d4SigmaDiameterMm += 1;
  restampRecovery(forged);
  cached = {
    sample,
    intact: sample.section,
    forged,
    intactBeam: sample.beam as ModeForgeProject["beam"],
    forgedBeam: forgedBeam as ModeForgeProject["beam"],
  };
  return structuredClone(cached);
}

/** A project with the recovered beam active. */
function activeProject(forged: boolean): ModeForgeProject {
  const r = records();
  return {
    version: "0.1",
    beam: forged ? r.forgedBeam : r.intactBeam,
    beamline: structuredClone(FREE_SPACE),
    measuredSource: r.sample.measuredSource,
    sourceRecovery: forged ? r.forged : r.intact,
  } as ModeForgeProject;
}

/** A project whose active beam is the measured one; the recovery record rides along inert. */
function inactiveProject(forged: boolean): ModeForgeProject {
  const r = records();
  return {
    version: "0.1",
    beam: createMeasuredMomentBeam(r.sample.fit, { zRefMm: r.sample.fit.zRefMm }),
    beamline: structuredClone(FREE_SPACE),
    measuredSource: r.sample.measuredSource,
    sourceRecovery: forged ? r.forged : r.intact,
  } as ModeForgeProject;
}

function assertNamed(errors: readonly string[], context: string): void {
  assert.ok(
    errors.some((error) => error.includes(`${KEY}: `)),
    `${context}: the refusal has to name ${KEY}: ${errors.join(" | ")}`,
  );
}

/** Every finding is a finding about the source part - nothing came out of a simulation. */
function assertOnlySourceFindings(errors: readonly string[], context: string): void {
  for (const error of errors) {
    assert.ok(
      /^(sourceRecovery|recovered beam binding|measuredSource): /.test(error),
      `${context}: a finding that is not about the source part: ${error}`,
    );
  }
}

// ----------------------------------------------------------------------------
// JSON parser and JSON runner, active and inactive
// ----------------------------------------------------------------------------

test("5-B3: the JSON parser refuses the forged record with the recovered beam active and with the record inert", () => {
  for (const [name, build] of [
    ["active", activeProject],
    ["inactive", inactiveProject],
  ] as const) {
    const intact = parseProjectJson(serializeProject(build(false)));
    assert.equal(intact.ok, true, `${name}, unchanged: ${intact.ok ? "" : intact.errors.join(" | ")}`);

    const forged = parseProjectJson(serializeProject(build(true)));
    assert.equal(forged.ok, false, `${name}: the forged record was imported`);
    if (forged.ok) continue;
    assertNamed(forged.errors, name);
    assertOnlySourceFindings(forged.errors, name);
  }
});

test("5-B3: the JSON runner refuses before it simulates, the unchanged project runs", () => {
  const intact = runModeForgeProjectJson(serializeProject(activeProject(false)));
  assert.equal(intact.ok, true, intact.ok ? "" : intact.errors.join(" | "));
  if (intact.ok) assert.ok(intact.value.beamline.zGridMm.length > 0);

  for (const build of [activeProject, inactiveProject]) {
    const forged = runModeForgeProjectJson(serializeProject(build(true)));
    assert.equal(forged.ok, false, "the JSON runner simulated a forged record");
    if (forged.ok) continue;
    assertNamed(forged.errors, "JSON runner");
    assertOnlySourceFindings(forged.errors, "JSON runner");
  }
});

// ----------------------------------------------------------------------------
// Project objects: the object runner and both dispatchers
// ----------------------------------------------------------------------------

test("5-B3: the object runner checks an in-memory project like a file and refuses before it simulates", () => {
  const intact = runModeForgeProject(activeProject(false));
  assert.ok(intact.beamline.zGridMm.length > 0);

  for (const build of [activeProject, inactiveProject]) {
    assert.throws(
      () => runModeForgeProject(build(true)),
      (error: unknown) => error instanceof RangeError && error.message.includes(`${KEY}: `),
      "the object runner simulated a forged record",
    );
  }
});

test("5-B3: both headless dispatchers refuse the forged record as the job's own error", () => {
  for (const build of [activeProject, inactiveProject]) {
    const intactJob = runHeadlessJob({ kind: "modeforge-project", project: build(false) });
    assert.equal(intactJob.ok, true, intactJob.ok ? "" : intactJob.errors.join(" | "));
    const intactJson = runHeadlessJobJson(JSON.stringify({ kind: "modeforge-project", project: build(false) }));
    assert.equal(intactJson.ok, true, intactJson.ok ? "" : intactJson.errors.join(" | "));

    const forgedJob = runHeadlessJob({ kind: "modeforge-project", project: build(true) });
    assert.equal(forgedJob.ok, false, "the object dispatcher simulated a forged record");
    if (!forgedJob.ok) {
      assertNamed(forgedJob.errors, "object dispatcher");
      assertOnlySourceFindings(forgedJob.errors, "object dispatcher");
    }
    const forgedJson = runHeadlessJobJson(JSON.stringify({ kind: "modeforge-project", project: build(true) }));
    assert.equal(forgedJson.ok, false, "the JSON dispatcher simulated a forged record");
    if (!forgedJson.ok) {
      assertNamed(forgedJson.errors, "JSON dispatcher");
      assertOnlySourceFindings(forgedJson.errors, "JSON dispatcher");
    }
  }
});

test("5-B3: handoff identity and source selection bind three-place and answer the forged record with null", () => {
  assert.notEqual(causticHandoffIdentity(activeProject(false)), null);
  assert.equal(selectActiveSourceEnsemble(activeProject(false))?.plane, "recovered");

  assert.equal(causticHandoffIdentity(activeProject(true)), null, "a forged record carried a coupled handoff");
  assert.equal(selectActiveSourceEnsemble(activeProject(true)), null, "a forged record offered an active source");
});

// ----------------------------------------------------------------------------
// The bundle interpretation: an inert record becomes live here
// ----------------------------------------------------------------------------

/** Hands the project through unchanged, so only the interpretation's own check stands between file and source. */
function laxProjectParser(json: unknown): ValidationResult<ModeForgeProject> {
  const value = typeof json === "string" ? (JSON.parse(json) as unknown) : json;
  return { ok: true, value: value as ModeForgeProject, errors: [] };
}

function bundleOf(project: ModeForgeProject): { manifest: Record<string, unknown>; files: Map<string, Uint8Array> } {
  const encoder = new TextEncoder();
  const train = (project.sourceRecovery as SourceRecoveryProjectSection).train;
  return {
    manifest: { schemaVersion: "1" },
    files: new Map<string, Uint8Array>([
      ["project.json", encoder.encode(serializeProject(project))],
      [TRAIN_BUNDLE_PATH, encoder.encode(JSON.stringify(train))],
    ]),
  };
}

test("5-B3: the bundle interpretation recalculates an inert record before it reads a statement of it, even behind a lax parser", () => {
  const intact = interpretCausticBundle({ opened: bundleOf(inactiveProject(false)), mode: "beamline-source", parseProject: laxProjectParser });
  assert.equal(intact.status, "source-ready", JSON.stringify(intact.status === "refused" ? intact.reasons.slice(0, 3) : intact.status));

  const forged = interpretCausticBundle({ opened: bundleOf(inactiveProject(true)), mode: "beamline-source", parseProject: laxProjectParser });
  assert.equal(forged.status, "refused", "a forged inert record became a source");
  if (forged.status !== "refused") return;
  assert.equal(forged.reasons[0], "recovery-record-invalid");
  assert.ok(forged.reasons.includes(KEY), forged.reasons.slice(0, 4).join(" | "));

  // Behind the API's own parser the file is refused at the door, with the SAME
  // keys in front of the parser's findings as behind the lax parser.
  const strict = interpretCausticBundle({
    opened: bundleOf(inactiveProject(true)),
    mode: "beamline-source",
    parseProject: (json) => parseProjectJson(typeof json === "string" ? json : JSON.stringify(json)),
  });
  assert.equal(strict.status, "refused");
  if (strict.status === "refused") assert.deepEqual(strict.reasons.slice(0, 2), forged.reasons.slice(0, 2));
  if (strict.status === "refused") assert.deepEqual(strict.reasons.slice(0, 2), ["recovery-record-invalid", KEY]);
});

// ----------------------------------------------------------------------------
// The direct source application of main.ts (lifted from the shipping file)
// ----------------------------------------------------------------------------

const MAIN_PATH = fileURLToPath(new URL("../../apps/web/src/main.ts", import.meta.url));
const API_PATH = fileURLToPath(new URL("../../packages/api/src/index.ts", import.meta.url));

type SourceApplication = {
  applyBundleSourceToProject: (
    interpreted: InterpretCausticBundleResult,
    target: { beam: { wavelengthUm?: number }; beamline: readonly unknown[]; measuredSource?: unknown; sourceRecovery?: unknown },
    options?: { adoptMeasured?: boolean; wavelengthAcknowledged?: boolean },
  ) => { status: string; reasons?: string[]; project?: unknown };
};

async function loadSourceApplication(): Promise<SourceApplication> {
  const source = readFileSync(MAIN_PATH, "utf8");
  const begin = "// [I4b] bundle-source-apply begin";
  const end = "// [I4b] bundle-source-apply end";
  const from = source.indexOf(begin);
  const to = source.indexOf(end);
  assert.ok(from >= 0 && to > from, "main.ts no longer carries the bundle-source-apply region");
  const header = `import { checkRecoveredBeamBinding } from ${JSON.stringify(pathToFileURL(API_PATH).href)};\n`;
  const dir = mkdtempSync(join(tmpdir(), "modeforge-entrypoints-"));
  const file = join(dir, "source-apply.mts");
  try {
    writeFileSync(file, `${header}${source.slice(from + begin.length, to)}\n`, "utf8");
    return (await import(pathToFileURL(file).href)) as SourceApplication;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("5-B3: the direct application of a source-ready object checks again and assigns nothing for a forged record", async () => {
  const { applyBundleSourceToProject } = await loadSourceApplication();
  const r = records();
  const target = { beam: { wavelengthUm: r.sample.fit.wavelengthUm }, beamline: structuredClone(FREE_SPACE) };
  const before = structuredClone(target);

  const intact = applyBundleSourceToProject(
    { status: "source-ready", beam: r.intactBeam as never, measuredSource: r.sample.measuredSource, sourceRecovery: r.intact, warnings: [] },
    target,
  );
  assert.equal(intact.status, "applied", JSON.stringify(intact.reasons ?? []));

  const forged = applyBundleSourceToProject(
    { status: "source-ready", beam: r.forgedBeam as never, measuredSource: r.sample.measuredSource, sourceRecovery: r.forged, warnings: [] },
    target,
  );
  assert.equal(forged.status, "refused", "a forged source-ready object was applied");
  assert.equal(forged.project, undefined, "a refusal carries no project to write");
  assert.ok((forged.reasons ?? []).includes(KEY), (forged.reasons ?? []).slice(0, 4).join(" | "));
  assert.deepEqual(target, before, "the target was changed");

  // Missing context is its own refusal, not a binding against half of it.
  const bare = applyBundleSourceToProject(
    { status: "source-ready", beam: r.intactBeam as never, measuredSource: null, sourceRecovery: r.intact, warnings: [] },
    target,
  );
  assert.equal(bare.status, "refused");
  assert.equal((bare.reasons ?? [])[0], "recovery-context-missing");
});

// ----------------------------------------------------------------------------
// The two web computations of compute.ts
// ----------------------------------------------------------------------------

function webState(project: ModeForgeProject): AppState {
  return { project, pulseOn: false } as unknown as AppState;
}

test("5-B3: both web computations carry both archives and refuse the forged record before they simulate", () => {
  // The canonical/dense pair of the beamline view.
  const intact = computeSim(webState(activeProject(false)));
  assert.deepEqual(intact.errors, []);
  assert.ok(intact.canonical !== null && intact.dense !== null, "the unchanged project has to simulate");

  for (const build of [activeProject, inactiveProject]) {
    const forged = computeSim(webState(build(true)));
    assert.equal(forged.canonical, null, "the canonical run simulated a forged record");
    assert.equal(forged.dense, null, "the dense run simulated a forged record");
    assertNamed(forged.errors, "computeSim");
    assertOnlySourceFindings(forged.errors, "computeSim");
  }

  // The optimizer's dense preview: the complete project, only the components replaced.
  const components = structuredClone(FREE_SPACE);
  assert.notEqual(denseRunFor(activeProject(false), components, 10), null, "the unchanged preview has to simulate");
  assert.equal(denseRunFor(activeProject(true), components, 10), null, "the preview simulated a forged record");
  assert.equal(denseRunFor(inactiveProject(true), components, 10), null, "the preview simulated a forged inert record");
});

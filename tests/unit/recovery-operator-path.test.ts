import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import {
  beamWidthBasisMeaning,
  causticHandoffIdentity,
  createTrainBundleEntry,
  interpretCausticBundle,
  parseProjectJson,
  readCausticBundle,
  recoveryEvidenceDigestOf,
  runHeadlessJob,
  serializeProject,
  validateSourceRecovery,
  writeCausticBundle,
  type BeamInput,
  type InterpretCausticBundleResult,
  type MeasuredSourceProjectSection,
  type MeasurementTrain,
  type MeasurementTrainRecovery,
  type MeasurementTrainRecoverJobResult,
  type ModeForgeProject,
  type SimulationWarning,
  type ValidationResult,
} from "../../packages/api/src/index.ts";
import { sha256Hex } from "../../packages/core/src/sha256.ts";
import { ensembleDigestOf } from "../../packages/caustic/src/ensemble.ts";
import { measurementTrainFingerprint } from "../../packages/caustic/src/train.ts";
import { MEASURED_GENERATION_RECIPE_V2 } from "../../packages/caustic/src/recovery-contracts.ts";
import type {
  RecoveryUncertainty,
  SourceRecoveryModel,
  SourceRecoveryModelEvidence,
  SourceRecoveryProjectSection,
  SourceRecoverySampling,
} from "../../packages/caustic/src/index.ts";
import { initialMeasurementTrainDraft, type MeasurementTrainFormDraft } from "../../apps/web/src/measurement-train-form.ts";
import { strings, type Lang } from "../../apps/web/src/i18n.ts";
import { S } from "../../apps/web/src/store.ts";
import { basisLabel } from "../../apps/web/src/views/beamline.ts";
import {
  renderMeasurementTrainCard,
  renderRecoveryWarnings,
  type MeasurementTrainResultViewmodel,
  type RecoveryWarningLine,
} from "../../apps/web/src/views/measurement-train.ts";
import { recoveryEvidenceSample } from "./recovery-evidence-fixture.ts";
import {
  recoverySectionSample,
  referenceTrainBody,
  restampRecovery,
  stampedTrain,
  type RecoverySectionSample,
} from "./recovery-section-fixture.ts";

// ----------------------------------------------------------------------------
// Stage 4 / lane I4b: what an operator may DO with a back-calculation
// (Plan v2, "Stufe 4" — "Fertiger Bedienweg" and "Gespeicherte Datei im
// Strahlengang laden").
//
// Every assertion below reads a value an operator would see or a list a
// simulation would walk, never a flag the interface sets about itself:
//
// I4b.1  A source loaded from a file leaves the existing beamline element- and
//        number-identical, and the archived measurement lens is nowhere in the
//        component list. A different source wavelength is explained BEFORE the
//        adoption instead of quietly re-referencing the glasses.
// I4b.2  A tampered archive changes neither beam nor beamline: the refusal
//        carries no project at all, so there is nothing a caller could assign.
// I4b.3  A model block stays blocked — through the release checkbox and
//        through "use at the measurement plane" alike, while a plain
//        conditioning block still leaves the measurement plane open.
// I4b.4  An old archive without a train produces a warning and an explicit
//        measured-source choice, and no identity train is invented for it.
// I4b.5  A setup change drops the back-calculation with everything it carries
//        (result, R, view, release) and leaves the measurement fit, the
//        measurement archive and the project's envelope untouched (stage 5a,
//        R06: the envelope belongs to P and the unchanged project).
// I4b.6  A cylindrical optic is neither selectable nor importable, and the
//        refusal is shipped in both languages.
// I4b.7  Path and role decide what a bundle member is before it is parsed; a
//        declared unknown attachment is never read as JSON.
//
// The adoption that happens IN the card (Plan v2, "Stufe 2" — "Pruefung und
// Herkunftsbindung", and "Stufe 4" point 7) adds:
//
// I4b.8  The record the tab WRITES passes the software's own validator, against
//        the real archived measurement source, and its digests are the ones the
//        package recipes form over the canonical bodies. A record the validator
//        refuses is refused here, whole, instead of being written and failing
//        at the operator later.
// I4b.9  The round trip carries it: serialised and read back, the section and
//        the coupled provenance survive and still name each other.
// I4b.10 One and the same source, adopted in the card and loaded from a file,
//        publishes the very same numbers.
// I4b.11 The locks hold at the record builder too: a model block, a blocked
//        conditioning and a missing uncertainty each refuse by name.
// I4b.12 The width-basis meaning comes from packages/api, not from the view.
// I4b.13 The recovery warnings reach the card as warnings, with their own
//        severity and in both languages.
// ----------------------------------------------------------------------------

const MAIN_PATH = join(process.cwd(), "apps/web/src/main.ts");
const API_PATH = join(process.cwd(), "packages/api/src/index.ts");
const I18N_PATH = join(process.cwd(), "apps/web/src/i18n.ts");
const STATE_PATH = join(process.cwd(), "apps/web/src/state.ts");
const BEAMLINE_VIEW_PATH = join(process.cwd(), "apps/web/src/views/beamline.ts");
const EXAMPLE_PROJECT_PATH = join(process.cwd(), "examples/measured-source.modeforge.json");

type TrainDraftEditResult =
  | { kind: "changed"; draft: MeasurementTrainFormDraft }
  | { kind: "ignored" }
  | { kind: "refused"; reason: string };

type RecoveryAdoptionDecision = {
  source: "allowed" | "needs-review" | "blocked";
  measured: "allowed" | "blocked";
  modelBlocked: boolean;
  reasons: string[];
};

type RecoverySourceProject = {
  beam: unknown;
  beamline: readonly unknown[];
  measuredSource: unknown;
  sourceRecovery: unknown;
};

type RecoverySourceApplication =
  | { status: "applied"; plane: "recovered" | "measured"; project: RecoverySourceProject; warnings: readonly unknown[] }
  | { status: "explain-wavelength"; fromUm: number; toUm: number }
  | { status: "confirm-measured"; reasons: string[]; warnings: readonly unknown[] }
  | { status: "refused"; reasons: string[]; warnings: readonly unknown[] };

type AdoptedRecoveryRecordInput = {
  train: MeasurementTrain;
  nominal: MeasurementTrainRecovery;
  uncertainty: RecoveryUncertainty | null;
  archive: MeasuredSourceProjectSection;
  model: SourceRecoveryModel;
  sampling: SourceRecoverySampling;
  powerW?: number;
  createdAt?: string;
};

type AdoptedRecoveryRecord =
  | { ok: true; section: SourceRecoveryProjectSection; beam: BeamInput }
  | { ok: false; reasons: string[]; errors: string[] };

type MainOperatorHelpers = {
  TRAIN_SELECTABLE_OPTIC_KINDS: readonly string[];
  TRAIN_UNCERTAINTY_KINDS: readonly string[];
  NON_ROTATIONAL_SURFACE_TYPES: readonly string[];
  RECOVERY_MODEL_BLOCK_REASONS: readonly string[];
  RECOVERY_REVIEW_ONLY_REASONS: readonly string[];
  applyTrainDraftEdit: (
    draft: MeasurementTrainFormDraft,
    act: string,
    field: string,
    raw: string,
  ) => TrainDraftEditResult;
  declaredNonRotationalSurfaceTypes: (prescriptionText: string) => string[];
  invalidateRecoveryForSetupChange: <
    S extends { envelope: unknown; trainResult: unknown; trainEligibility: unknown; lastTrainRecovery: unknown },
  >(
    state: S,
  ) => S;
  recoveryAdoptionDecision: (input: {
    stage: "footnote" | "warning" | "blocked-as-source";
    adoptableAsSource: boolean;
    uncertaintyStatus?: "complete" | "review";
    reviewConfirmed: boolean;
    eligibility: { allowed: boolean; reasons: readonly string[] } | null;
  }) => RecoveryAdoptionDecision;
  applyBundleSourceToProject: (
    interpreted: InterpretCausticBundleResult,
    target: { beam: { wavelengthUm?: number }; beamline: readonly unknown[]; measuredSource?: unknown; sourceRecovery?: unknown },
    options?: { adoptMeasured?: boolean; wavelengthAcknowledged?: boolean },
  ) => RecoverySourceApplication;
  bundlePayloadKind: (path: string, role: string | undefined) => string;
  buildAdoptedRecoveryRecord: (input: AdoptedRecoveryRecordInput) => AdoptedRecoveryRecord;
  trainWarningLine: (
    lang: Lang,
    item: SimulationWarning,
    probeMm: number | null,
    advice?: MeasurementTrainResultViewmodel["focalAdvice"],
  ) => RecoveryWarningLine;
};

/**
 * Cut a marked region out of the shipping `main.ts`.
 *
 * A missing marker fails loudly: a test that quietly found nothing would be
 * green for the wrong reason.
 */
function markedRegion(source: string, name: string, file = "main.ts"): string {
  const begin = `// [I4b] ${name} begin`;
  const end = `// [I4b] ${name} end`;
  const from = source.indexOf(begin);
  const to = source.indexOf(end);
  assert.ok(from >= 0, `${file} no longer carries the marker "${begin}"`);
  assert.ok(to > from, `${file} no longer carries the marker "${end}"`);
  return source.slice(from + begin.length, to);
}

/**
 * The DOM-free decision helpers of `apps/web/src/main.ts`, executed from the
 * file that ships.
 *
 * `main.ts` cannot be imported here: it queries the DOM and imports CSS at
 * module scope. The marked regions are therefore lifted out verbatim and loaded
 * through node's own type stripping — the same mechanism that runs these tests —
 * so every assertion below hits the shipping gate, the shipping routing and the
 * shipping project assignment instead of a second copy written for the test.
 * Only the import line is re-pointed, because the snippet lives in a temp
 * directory; that is what a bundler does to the same file.
 */
async function loadMainOperatorHelpers(): Promise<MainOperatorHelpers> {
  const source = readFileSync(MAIN_PATH, "utf8");
  // Stage 5b: the record region stamps under the exported calculation version,
  // and both the record region and the direct source application close with
  // the three-place binding (beam, section, archive).
  const header =
    `import {\n` +
    `  RECOVERY_CALCULATION_VERSION,\n` +
    `  TRAIN_BUNDLE_PATH,\n` +
    `  TRAIN_PROBE_ENTRY_Z_MM,\n` +
    `  checkRecoveredBeamBinding,\n` +
    `  createRecoveredMomentBeam,\n` +
    `  recoveryDigestOf,\n` +
    `  recoveryEvidenceDigestOf,\n` +
    `  renderRecoveryWarningMessage,\n` +
    `} from ${JSON.stringify(pathToFileURL(API_PATH).href)};\n` +
    `import { strings } from ${JSON.stringify(pathToFileURL(I18N_PATH).href)};\n` +
    // Stage 5a (R06): the setup-change rule clears the recovery through the state helper.
    `import { clearCampaignRecovery } from ${JSON.stringify(pathToFileURL(STATE_PATH).href)};\n`;
  const regions = [
    "train-draft",
    "train-optic-declaration",
    "train-invalidation",
    "adoption-gate",
    "bundle-source-apply",
    "bundle-payload-routing",
    "recovery-record",
    "recovery-notices",
  ];
  const snippet = `${header}${regions.map((name) => markedRegion(source, name)).join("\n")}\n`;
  const dir = mkdtempSync(join(tmpdir(), "modeforge-operator-path-"));
  const file = join(dir, "main-operator-helpers.mts");
  try {
    writeFileSync(file, snippet, "utf8");
    return (await import(pathToFileURL(file).href)) as MainOperatorHelpers;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const main = await loadMainOperatorHelpers();

const enc = (text: string): Uint8Array => new TextEncoder().encode(text);

/** The project parser the shipping source load hands to the interpretation. */
function sourceProjectParser(json: unknown): ValidationResult<ModeForgeProject> {
  return parseProjectJson(typeof json === "string" ? json : JSON.stringify(json));
}

/**
 * A surface-stack measurement train over the example campaign whose
 * prescription text carries a marker.
 *
 * The marker is deliberately in the TEXT: the physical fingerprint recipe
 * excludes the prescription, so two trains with different texts still share a
 * fingerprint. That is exactly the tampering the bundle comparison has to
 * catch, and building the fixture this way means the refusal cannot come from
 * a broken fingerprint by accident. Stage 5b: the body is stated for the
 * archived campaign (its wavelength and reference plane), so the record behind
 * it is a real run of the section fixture instead of a hand-written one.
 */
function stackTrainBody(marker: string): Omit<MeasurementTrain, "fingerprint"> {
  const prescriptionText = `SUR 1\n# ${marker}\nCURV 0.02\nDISP 5.0\n`;
  return {
    ...referenceTrainBody(recoveryEvidenceSample().campaign),
    optic: {
      kind: "surface-stack",
      name: "MeasuringStack",
      surfaces: [
        { radiusMm: 50, thicknessAfterMm: 5, refractiveIndexAfter: 1.5, apertureRadiusMm: 12.5 },
        { radiusMm: -50, thicknessAfterMm: 0, refractiveIndexAfter: 1.0, apertureRadiusMm: 12.5 },
      ],
      prescription: { format: "zmx", text: prescriptionText, sha256: sha256Hex(enc(prescriptionText)) },
    },
    uncertainty: { sourceToEntry: { kind: "fixed" }, entryZ: { kind: "fixed" } },
  } as Omit<MeasurementTrain, "fingerprint">;
}

/** The plain moment beam of a legacy file: no provenance, no recovery behind it. */
const LEGACY_FILE_BEAM = {
  kind: "moment" as const,
  wavelengthUm: 1.064,
  d4SigmaDiameterXmm: 2,
  d4SigmaDiameterYmm: 2,
  waistPositionXmm: 0,
  waistPositionYmm: 0,
  m2x: 1,
  m2y: 1,
};

/**
 * The beamline of the saved campaign: the measurement lens the caustic was
 * taken through, and the gap behind it.
 *
 * The archive has to record WHERE the beam was measured, and those two
 * components are exactly what must never reach the target beamline again. They
 * live in one place because every leak assertion below searches for their ids
 * and for the focal length of that lens.
 */
function archivedMeasurementBeamline(): ModeForgeProject["beamline"] {
  return [
    { id: "archived-measuring-lens-99", kind: "thin-lens", focalLengthMm: 75, apertureRadiusMm: 12.5 },
    { id: "archived-gap", kind: "free-space", lengthMm: 150 },
  ] as unknown as ModeForgeProject["beamline"];
}

/** A legacy saved campaign: a plain beam and the beamline the measurement was taken on. */
function archivedProject(): ModeForgeProject {
  return {
    version: "0.1",
    beam: { ...LEGACY_FILE_BEAM },
    beamline: archivedMeasurementBeamline(),
  } as unknown as ModeForgeProject;
}

/**
 * A saved campaign that carries a REAL recovery record (stage 5b).
 *
 * The record, its measurement archive and - where the run released one - its
 * source beam come out of the section fixture's real runs; the file is the
 * example project with those three parts and the beamline the measurement was
 * taken on. A record without a source beam leaves the example's own
 * measurement-plane beam active and travels along inert, which the activation
 * path recalculates all the same.
 */
function recordProject(sample: Pick<RecoverySectionSample, "beam" | "measuredSource" | "section">): ModeForgeProject {
  const { project } = exampleArchive();
  return {
    ...project,
    beam: sample.beam ?? project.beam,
    beamline: archivedMeasurementBeamline(),
    measuredSource: sample.measuredSource,
    sourceRecovery: sample.section,
  } as ModeForgeProject;
}

/** The beamline that is already on screen when the file is loaded. */
function targetProject(wavelengthUm = 1.064): {
  beam: { kind: string; wavelengthUm: number; d4SigmaDiameterXmm: number };
  beamline: { id: string; kind: string; focalLengthMm?: number; lengthMm?: number }[];
} {
  return {
    beam: { kind: "moment", wavelengthUm, d4SigmaDiameterXmm: 0.5 },
    beamline: [
      { id: "fs1", kind: "free-space", lengthMm: 200 },
      { id: "target-lens", kind: "thin-lens", focalLengthMm: 250 },
      { id: "fs2", kind: "free-space", lengthMm: 200 },
    ],
  };
}

async function interpretSource(files: { path: string; data: Uint8Array; role: "project" | "train" }[]): Promise<InterpretCausticBundleResult> {
  const bundle = writeCausticBundle(files);
  const opened = await readCausticBundle(bundle.bytes);
  return interpretCausticBundle({ opened, mode: "beamline-source", parseProject: sourceProjectParser });
}

function beamlineIds(components: readonly unknown[]): string[] {
  return components.map((component) => (component as { id: string }).id);
}

// ----------------------------------------------------------------------------
// I4b.1 — no beamline leak
// ----------------------------------------------------------------------------

test("I4b.1: a source adopted from a file leaves the beamline element- and number-identical and never carries the measurement lens", async () => {
  // The file has to be one the software itself would have written. Activating a
  // stored recovery runs the same section check an already-active recovered
  // beam goes through, so a record whose identity names no measurement archive
  // is not a saved file at all - it is a shape that never existed. The record
  // below therefore comes out of the real in-card adoption (I4b.8), against the
  // archived measurement source on disk, and only the beamline is exchanged for
  // the one the campaign was measured on.
  const adopted = adoptedInTab({ createdAt: "2026-09-22T00:00:00.000Z" });
  const archived = { ...adopted.project, beamline: archivedMeasurementBeamline() } as ModeForgeProject;
  const interpreted = await interpretSource([
    createTrainBundleEntry(adopted.train) as { path: string; data: Uint8Array; role: "train" },
    { path: "project.json", data: enc(serializeProject(archived)), role: "project" },
  ]);
  assert.ok(interpreted.status === "source-ready", `the released archive has to be source-ready, got ${interpreted.status}`);
  // The interpretation itself hands over no beamline at all, so there is
  // nothing for a caller to copy across by accident.
  assert.equal("beamline" in interpreted, false);

  const target = targetProject();
  const before = structuredClone(target);
  const application = main.applyBundleSourceToProject(interpreted, target);
  assert.ok(application.status === "applied", `a released source has to apply, got ${application.status}`);
  assert.equal(application.plane, "recovered");

  // The actual component list, not a flag: same ids, same order, same numbers.
  assert.deepEqual(beamlineIds(application.project.beamline), ["fs1", "target-lens", "fs2"]);
  assert.deepEqual(application.project.beamline, before.beamline);
  assert.equal(application.project.beamline, target.beamline);
  const rendered = JSON.stringify(application.project.beamline);
  assert.equal(rendered.includes("archived-measuring-lens-99"), false, "the archived measurement lens reached the target beamline");
  assert.equal(rendered.includes("archived-gap"), false, "the archived free-space gap reached the target beamline");
  assert.equal(rendered.includes("75"), false, "the focal length of the measurement lens reached the target beamline");
  // The beam DID change — otherwise the assertions above would be vacuous.
  // Tolerance: exactly zero, and that is a claim. The adopted width and the
  // loaded one are the same double — the adoption wrote it, the file carried it
  // — and JSON round-trips a double bit for bit through its shortest
  // representation, so a difference here would be a different beam.
  const adoptedWidthMm = (adopted.record.beam as { d4SigmaDiameterXmm: number }).d4SigmaDiameterXmm;
  assert.equal((application.project.beam as { d4SigmaDiameterXmm: number }).d4SigmaDiameterXmm, adoptedWidthMm);
  assert.notEqual(adoptedWidthMm, before.beam.d4SigmaDiameterXmm, "the fixture has to move the beam at all");
  assert.deepEqual(target, before, "the target project was mutated in place");

  // A different source wavelength is explained BEFORE it lands: the refractive
  // indices of the beamline on screen were frozen at its own wavelength.
  const otherWavelength = targetProject(0.532);
  const snapshot = structuredClone(otherWavelength);
  const explained = main.applyBundleSourceToProject(interpreted, otherWavelength);
  assert.ok(explained.status === "explain-wavelength", `a wavelength change has to be explained, got ${explained.status}`);
  assert.equal(explained.fromUm, 0.532);
  assert.equal(explained.toUm, 1.064);
  assert.deepEqual(otherWavelength, snapshot);
  const acknowledged = main.applyBundleSourceToProject(interpreted, otherWavelength, { wavelengthAcknowledged: true });
  assert.ok(acknowledged.status === "applied", "the adoption has to continue once the change was acknowledged");
  assert.deepEqual(beamlineIds(acknowledged.project.beamline), ["fs1", "target-lens", "fs2"]);

  // Both language versions of that sentence exist, with real umlauts.
  assert.equal(strings("en").trainWavelengthChangeNotice, "The source wavelength changes. Check the refractive indices stored in the current beamline.");
  assert.equal(
    strings("de").trainWavelengthChangeNotice,
    "Die Quellenwellenlänge ändert sich. Die im aktuellen Strahlengang gespeicherten Brechzahlen prüfen.",
  );
});

// ----------------------------------------------------------------------------
// I4b.2 — atomic refusal
// ----------------------------------------------------------------------------

test("I4b.2: a tampered archive changes neither beam nor beamline, and leaves nothing to assign", async () => {
  // Both copies carry a valid fingerprint and a valid prescription hash; only
  // the archived TEXT differs, which the physical recipe deliberately ignores.
  // The refusal therefore comes from the body comparison, not from a hash that
  // happened to break. Stage 5b: the record in the file is a real run of the
  // section fixture, and the same file with the honest copy is source-ready -
  // so the refusal cannot come from a record the validator refuses either.
  const sample = recoverySectionSample({ train: stackTrainBody("Nominal") });
  assert.notEqual(sample.beam, null, `the premise is a released record: ${sample.factoryReasons.join(", ")}`);
  const projectTrain = sample.section.train;
  const bundleTrain = stampedTrain(stackTrainBody("Tampered"));
  assert.equal(bundleTrain.fingerprint, projectTrain.fingerprint, "the fixture has to share the physical fingerprint");
  const projectFile = { path: "project.json", data: enc(serializeProject(recordProject(sample))), role: "project" as const };

  const honest = await interpretSource([
    createTrainBundleEntry(projectTrain) as { path: string; data: Uint8Array; role: "train" },
    projectFile,
  ]);
  assert.ok(honest.status === "source-ready", `the untampered file has to be source-ready, got ${honest.status}`);

  const interpreted = await interpretSource([
    createTrainBundleEntry(bundleTrain) as { path: string; data: Uint8Array; role: "train" },
    projectFile,
  ]);
  assert.ok(interpreted.status === "refused", `a tampered copy has to be refused, got ${interpreted.status}`);
  assert.ok(
    interpreted.reasons.includes("prescription text or SHA-256 differs between train.json and project.sourceRecovery.train"),
    `the refusal has to name the text comparison: ${interpreted.reasons.join("; ")}`,
  );

  const target = targetProject();
  const before = structuredClone(target);
  const application = main.applyBundleSourceToProject(interpreted, target);
  assert.ok(application.status === "refused", `the refusal has to survive the application, got ${application.status}`);
  // Atomicity is structural: a refusal carries no project, so a caller has
  // literally nothing to write. Half a change is not reachable from here.
  assert.equal("project" in application, false);
  assert.equal("beam" in application, false);
  assert.ok(application.reasons.length > 0, "a refusal has to name its reasons");
  // The whole state before and after, compared as one object.
  assert.deepEqual(target, before);
  assert.deepEqual(beamlineIds(target.beamline), ["fs1", "target-lens", "fs2"]);
  assert.equal(target.beam.d4SigmaDiameterXmm, 0.5);
});

// ----------------------------------------------------------------------------
// I4b.3 — a model block stays blocked
// ----------------------------------------------------------------------------

test("I4b.3: a model block is passable neither by the release nor by the measurement-plane command", async () => {
  const blocked = { allowed: false, reasons: ["coupled-source-unsupported"] };
  for (const reviewConfirmed of [false, true]) {
    const decision = main.recoveryAdoptionDecision({
      stage: "warning",
      adoptableAsSource: true,
      uncertaintyStatus: "review",
      reviewConfirmed,
      eligibility: blocked,
    });
    assert.equal(decision.source, "blocked", `the release must not open a model block (reviewConfirmed=${reviewConfirmed})`);
    assert.equal(decision.measured, "blocked", `the measurement plane must not open a model block (reviewConfirmed=${reviewConfirmed})`);
    assert.equal(decision.modelBlocked, true);
  }

  // A plain conditioning block is a different case: the source is refused, the
  // measurement plane stays available. Without this the test above would also
  // pass for a gate that simply blocks everything.
  const conditioning = main.recoveryAdoptionDecision({
    stage: "blocked-as-source",
    adoptableAsSource: false,
    reviewConfirmed: true,
    eligibility: { allowed: false, reasons: ["conditioning-blocked"] },
  });
  assert.equal(conditioning.source, "blocked");
  assert.equal(conditioning.measured, "allowed");
  assert.equal(conditioning.modelBlocked, false);

  // And a conditional source really does open on the explicit release.
  const conditional = { stage: "warning" as const, adoptableAsSource: true, uncertaintyStatus: "review" as const, eligibility: { allowed: true, reasons: [] } };
  assert.equal(main.recoveryAdoptionDecision({ ...conditional, reviewConfirmed: false }).source, "needs-review");
  assert.equal(main.recoveryAdoptionDecision({ ...conditional, reviewConfirmed: true }).source, "allowed");

  // The same block travelling through a file: it refuses outright, and asking
  // for the measured plane does not turn it into an offer. Stage 5b: the model
  // verdict of a record is recalculated at every stored status (Plan v4, 5b:
  // the axis-model gate runs for every stored status), so the block in the file
  // is the gate's own:
  // the archived evidence under the unconfirmed axes declaration is
  // `undetermined`. The record itself passes the validator, so the refusal is
  // the model block and not a broken record.
  const undetermined = recoverySectionSample({ axes: "unconfirmed" });
  assert.equal(undetermined.model.status, "undetermined", "the premise is the gate's own undetermined verdict");
  const checked = validateSourceRecovery(undetermined.section, undetermined.measuredSource);
  assert.ok(checked.ok, checked.ok ? "" : `the record has to be a valid one: ${checked.errors.join("; ")}`);
  const interpreted = await interpretSource([
    createTrainBundleEntry(undetermined.section.train) as { path: string; data: Uint8Array; role: "train" },
    { path: "project.json", data: enc(serializeProject(recordProject(undetermined))), role: "project" },
  ]);
  assert.ok(interpreted.status === "refused", `a model block has to refuse the source mode, got ${interpreted.status}`);
  assert.deepEqual(interpreted.reasons, ["coupling-evidence-unavailable"]);

  const target = targetProject();
  const before = structuredClone(target);
  const forced = main.applyBundleSourceToProject(interpreted, target, { adoptMeasured: true, wavelengthAcknowledged: true });
  assert.ok(forced.status === "refused", `"use at the measurement plane" must not open a model block, got ${forced.status}`);
  assert.equal("project" in forced, false);
  assert.deepEqual(target, before);

  // A "coupled" verdict written into a real record over evidence that clears
  // the gate, re-stamped so that only the recalculation can see it, is refused
  // as the record it is - and the measured plane stays closed for it as well.
  const released = recoverySectionSample();
  const forgedSection = structuredClone(released.sectionWithoutBeam);
  forgedSection.model.status = "coupled";
  forgedSection.model.reasons = ["coupled-source-unsupported"];
  restampRecovery(forgedSection);
  const forged = await interpretSource([
    createTrainBundleEntry(forgedSection.train) as { path: string; data: Uint8Array; role: "train" },
    {
      path: "project.json",
      data: enc(serializeProject(recordProject({ beam: null, measuredSource: released.measuredSource, section: forgedSection }))),
      role: "project",
    },
  ]);
  assert.ok(forged.status === "refused", `a forged coupled verdict has to be refused, got ${forged.status}`);
  assert.deepEqual(forged.reasons.slice(0, 2), ["recovery-record-invalid", "model-recovery-mismatch"], forged.reasons.join("; "));
  const forcedForged = main.applyBundleSourceToProject(forged, target, { adoptMeasured: true, wavelengthAcknowledged: true });
  assert.ok(forcedForged.status === "refused", `a forged verdict must not become an offer, got ${forcedForged.status}`);
  assert.equal("project" in forcedForged, false);
  assert.deepEqual(target, before);
});

// ----------------------------------------------------------------------------
// I4b.4 — an old archive without a train
// ----------------------------------------------------------------------------

test("I4b.4: an archive without a measurement train warns, asks, and invents no identity train", async () => {
  const interpreted = await interpretSource([
    { path: "project.json", data: enc(JSON.stringify(archivedProject())), role: "project" },
  ]);
  assert.ok(interpreted.status === "measured-offer", `an archive without a train has to become an offer, got ${interpreted.status}`);
  assert.deepEqual(interpreted.reasons, ["missing-train"]);
  assert.ok(
    interpreted.warnings.some((item) => (item.code as string) === "CAUSTIC_SOURCE_AT_MEASUREMENT_PLANE"),
    "the offer has to say that this beam stands at the measurement plane",
  );

  const target = targetProject();
  const before = structuredClone(target);
  const asked = main.applyBundleSourceToProject(interpreted, target);
  assert.ok(asked.status === "confirm-measured", `the measured source needs an explicit choice, got ${asked.status}`);
  assert.equal("project" in asked, false);
  assert.deepEqual(target, before, "nothing may change before the operator has chosen");

  const chosen = main.applyBundleSourceToProject(interpreted, target, { adoptMeasured: true });
  assert.ok(chosen.status === "applied", `the explicit choice has to apply, got ${chosen.status}`);
  assert.equal(chosen.plane, "measured");
  // No identity train, and no borrowed recovery record either.
  assert.equal(chosen.project.sourceRecovery, undefined);
  assert.equal(JSON.stringify(chosen.project).includes("train"), false, "a train was invented for an archive that has none");
  assert.deepEqual(beamlineIds(chosen.project.beamline), ["fs1", "target-lens", "fs2"]);

  // The shipped question exists in both languages, with real umlauts.
  assert.ok(/[äöüÄÖÜß]/.test(strings("de").trainMeasuredChoiceQuestion), "the German question has to carry real umlauts");
  assert.notEqual(strings("de").trainMeasuredChoiceQuestion, strings("en").trainMeasuredChoiceQuestion);
  assert.ok(/[äöüÄÖÜß]/.test(strings("de").trainLegacyBundleNote), "the German note has to carry real umlauts");
});

// ----------------------------------------------------------------------------
// I4b.5 — a setup change invalidates the right things
// ----------------------------------------------------------------------------

test("I4b.5: a setup change drops the back-calculation with its release and keeps the envelope, the measurement fit and archive", () => {
  const fit = { fingerprint: "fit-1", x: { w0Mm: 0.25 } };
  const ensemble = { digest: "ens-1", nDraws: 2048 };
  const observations = { "frame-1": { zMm: 10 } };
  const envelope = { zMm: [0, 1] };
  const state = {
    fit,
    ensemble,
    observations,
    groups: [{ groupId: "g1" }],
    envelope,
    trainResult: { adopted: true, reviewConfirmed: true },
    trainEligibility: { allowed: true, reasons: [] },
    lastTrainRecovery: { train: { fingerprint: "train-1" } },
  };
  const before = structuredClone(state);

  const next = main.invalidateRecoveryForSetupChange(state);

  assert.equal(next.trainResult, null, "the back-calculation has to go with the setup it was stated for");
  assert.equal(next.trainEligibility, null, "its release decision has to go with it");
  assert.equal(next.lastTrainRecovery, null, "the result and its R have to go with the view");
  // Stage 5a (R06): the envelope is the propagation's answer for the PROJECT, and
  // a setup change leaves the project alone; dropping it here left the band
  // missing without a new plan.
  assert.equal(next.envelope, envelope, "the envelope of the unchanged project must survive a setup change");
  // Identity, not just equality: the fit and the archive were handed straight
  // back, so nothing recomputed or rewrote them.
  assert.equal(next.fit, fit, "the measurement fit must survive a setup change");
  assert.equal(next.ensemble, ensemble, "the measurement archive must survive a setup change");
  assert.equal(next.observations, observations, "the measured frames must survive a setup change");
  assert.deepEqual(next.fit, before.fit);
  assert.deepEqual(next.ensemble, before.ensemble);
  assert.deepEqual(state, before, "the state object was mutated in place");

  // Idempotent: a second change has nothing left to drop and returns the very
  // same object, so a repaint is not triggered for nothing.
  assert.equal(main.invalidateRecoveryForSetupChange(next), next);
});

// ----------------------------------------------------------------------------
// I4b.6 — cylindrical optics
// ----------------------------------------------------------------------------

test("I4b.6: a cylindrical optic is not selectable and an imported one is refused by name", () => {
  const draft = initialMeasurementTrainDraft();
  assert.deepEqual([...main.TRAIN_SELECTABLE_OPTIC_KINDS], ["thin-lens", "file"]);

  const refused = main.applyTrainDraftEdit(draft, "caustic-train-optic-kind", "", "cylindrical-lens");
  assert.ok(refused.kind === "refused", `a cylindrical optic must not enter the draft, got ${refused.kind}`);
  assert.equal(refused.reason, "cylindrical-optic");
  assert.equal(main.applyTrainDraftEdit(draft, "caustic-train-optic-kind", "", "toroid").kind, "refused");

  // The two offered kinds do go through, so the refusal above is not a switch
  // that simply rejects everything.
  const accepted = main.applyTrainDraftEdit(draft, "caustic-train-optic-kind", "", "file");
  assert.ok(accepted.kind === "changed", "a file optic has to be selectable");
  assert.equal(accepted.draft.opticKind, "file");
  // Switching keeps both halves of the draft typed.
  assert.equal(accepted.draft.focalLengthMm, draft.focalLengthMm);
  assert.equal(accepted.draft.apertureRadiusMm, draft.apertureRadiusMm);

  // An imported prescription that DECLARES a cylinder or a toroid is named.
  const cylindrical = "VERS 1\nSURF 1\n  TYPE TOROIDAL\n  CURV 0.02\n  DISZ 5\nSURF 2\n  TYPE CYLINDERFRONT\n";
  assert.deepEqual(main.declaredNonRotationalSurfaceTypes(cylindrical), ["TOROIDAL", "CYLINDERFRONT"]);
  assert.deepEqual(main.declaredNonRotationalSurfaceTypes("VERS 1\nSURF 1\n  TYPE STANDARD\n  CURV 0.02\n"), []);

  // And the explanation ships in both languages.
  assert.notEqual(strings("de").trainCylinderRefused, strings("en").trainCylinderRefused);
  assert.ok(/[äöüÄÖÜß]/.test(strings("de").trainCylinderRefused), "the German refusal has to carry real umlauts");
  assert.ok(strings("en").trainCylinderRefused.length > 0, "the English refusal has to be shipped as well");
  assert.notEqual(strings("de").trainReason("cylindrical-optic"), "cylindrical-optic");
  assert.notEqual(strings("en").trainReason("cylindrical-optic"), "cylindrical-optic");
});

// ----------------------------------------------------------------------------
// I4b.7 — path and role before JSON
// ----------------------------------------------------------------------------

test("I4b.7: a bundle member is identified by path and role before a byte of it is parsed", () => {
  assert.equal(main.bundlePayloadKind("fit.json", "fit"), "fit");
  assert.equal(main.bundlePayloadKind("ensemble.json", "ensemble"), "ensemble");
  assert.equal(main.bundlePayloadKind("campaign.json", "project"), "campaign");
  assert.equal(main.bundlePayloadKind("project.json", "project"), "project");
  assert.equal(main.bundlePayloadKind("train.json", "train"), "train");
  assert.equal(main.bundlePayloadKind("observations/a", "observation"), "observation");
  assert.equal(main.bundlePayloadKind("groups/g1", "group"), "group");

  // A declared attachment this version does not know is not read as JSON.
  assert.equal(main.bundlePayloadKind("thumbnails/plane-1.png", "thumbnail"), "unknown");
  assert.equal(main.bundlePayloadKind("sources/frame-7.tif", "source"), "unknown");
  assert.equal(main.bundlePayloadKind("manifest.json", "project"), "unknown");
  // A known path with the wrong declared role is not trusted either.
  assert.equal(main.bundlePayloadKind("fit.json", "thumbnail"), "unknown");
  assert.equal(main.bundlePayloadKind("project.json", undefined), "unknown");
});

// ----------------------------------------------------------------------------
// The adoption that happens IN the card (I4b.8 - I4b.13)
//
// Everything numeric below comes out of the shipping software. The archive is
// the example project on disk, the back-calculation and its uncertainty are the
// head job `measurement-train-recover` running its own coupling and aperture
// gates, and the record under test is the one `main.ts` assembles from them.
//
// The archived model EVIDENCE is the archive itself: the example campaign
// carries six real exposures per plane, so the body the coupling gate re-derives
// its verdict from is read out of the file by the shared fixture instead of
// being written here. A hand-built body - invented repeats, however carefully
// placed - would neither reproduce the aggregates the fit consumed nor count as
// a set of distinct observations, which is exactly what the gate refuses.
// ----------------------------------------------------------------------------

type OperatorRun = {
  nominal: MeasurementTrainRecovery;
  uncertainty: RecoveryUncertainty | null;
  eligibility: { allowed: boolean; reasons: string[] };
  warnings: SimulationWarning[];
};

const INDEPENDENT_SAMPLING: SourceRecoverySampling = {
  schemaVersion: "1",
  geometryDependence: "independent",
  measurementIndependenceConfirmed: true,
};

/**
 * A joint declaration that gives the fixed source distance a spread: the
 * ensemble run refuses it by name, the nominal back-calculation stands.
 */
const JOINT_REFUSED_SAMPLING: SourceRecoverySampling = {
  schemaVersion: "1",
  geometryDependence: "joint-normal",
  covarianceMm2: [
    [1, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ],
  measurementIndependenceConfirmed: true,
};

/** The numbers a source publishes; compared field by field, never as a blob. */
const SOURCE_BEAM_FIELDS = [
  "wavelengthUm",
  "d4SigmaDiameterXmm",
  "d4SigmaDiameterYmm",
  "waistPositionXmm",
  "waistPositionYmm",
  "m2x",
  "m2y",
] as const;

/** The archived measurement source of the example project, with its recipe stated. */
function exampleArchive(): { project: ModeForgeProject; archive: MeasuredSourceProjectSection } {
  const parsed = parseProjectJson(readFileSync(EXAMPLE_PROJECT_PATH, "utf8"));
  assert.ok(parsed.ok, parsed.ok ? "" : `the example project has to parse: ${parsed.errors.join("; ")}`);
  const stored = parsed.value.measuredSource as MeasuredSourceProjectSection;
  // The stored ensemble predates the generation recipe, and a released recovery
  // needs one. The fixture states it - and proves, rather than assumes, that
  // stating it moves no column digest: the recipe is metadata, the digest
  // covers the columns.
  const ensemble = { ...stored.ensemble, generationRecipe: MEASURED_GENERATION_RECIPE_V2 };
  assert.equal(ensembleDigestOf(ensemble), stored.ensemble.digest, "stating the recipe must not move the moment digest");
  return { project: parsed.value, archive: { schemaVersion: "1", ensemble, campaign: stored.campaign } };
}

/** The thin-lens measurement train an operator states for this campaign. */
function operatorTrain(
  archive: MeasuredSourceProjectSection,
  overrides: { entryZUnknown?: boolean; focalLengthSigmaMm?: number } = {},
): MeasurementTrain {
  const body = {
    schemaVersion: "1",
    wavelengthUm: archive.campaign.wavelengthUm,
    campaignZRefMm: archive.campaign.zRefMm,
    optic: { kind: "thin-lens", focalLengthMm: 50, apertureRadiusMm: 25 },
    sourceToEntryMm: 100,
    entryZmm: 0,
    uncertainty: {
      sourceToEntry: { kind: "fixed" },
      entryZ: overrides.entryZUnknown === true ? { kind: "unknown" } : { kind: "fixed" },
      focalLength:
        overrides.focalLengthSigmaMm !== undefined
          ? { kind: "normal", sigma: overrides.focalLengthSigmaMm }
          : { kind: "fixed" },
    },
    fingerprint: "",
  } as unknown as MeasurementTrain;
  return { ...body, fingerprint: measurementTrainFingerprint(body) };
}

/**
 * Model evidence for exactly the planes the archived fit included.
 *
 * The body is no longer assembled here: the shipped example campaign carries
 * six REAL exposures of every included plane, so the shared fixture hands over
 * the archive's own evidence, already bound to the campaign the gate holds it
 * against. `stamp` stays a parameter because the record builder has to FORM the
 * evidence digest over the canonical body - a wrong stamp handed in must not
 * survive into the written record.
 */
function campaignEvidence(archive: MeasuredSourceProjectSection, stamp: string): SourceRecoveryModelEvidence {
  const evidence = recoveryEvidenceSample().evidence;
  assert.deepEqual(
    evidence.groups.map((group) => group.groupId).sort(),
    [...archive.campaign.includedGroupIds].sort(),
    "the archived evidence has to cover exactly the groups the archived fit included",
  );
  assert.equal(evidence.source, archive.campaign.source, "the archived evidence has to name the product of the fit");
  return { ...evidence, evidenceDigest: stamp };
}

function compatibleModel(evidence: SourceRecoveryModelEvidence): SourceRecoveryModel {
  return {
    axes: "lab-decoupled",
    status: "compatible-assumption",
    reasons: [],
    evidence,
    evidenceDigest: evidence.evidenceDigest,
  };
}

/** The head job, run exactly as the card runs it. */
function runOperatorRecovery(
  archive: MeasuredSourceProjectSection,
  train: MeasurementTrain,
  evidence: SourceRecoveryModelEvidence,
  sampling: SourceRecoverySampling,
  axesDeclared: "lab-decoupled" | "unconfirmed" = "lab-decoupled",
): OperatorRun {
  const job = runHeadlessJob({
    kind: "measurement-train-recover",
    input: { fit: archive.campaign, train, ensemble: archive.ensemble, modelEvidence: evidence, sampling, axesDeclared },
  });
  assert.ok(job.ok, job.ok ? "" : `the back-calculation job has to run: ${job.errors.join("; ")}`);
  assert.ok(job.value.kind === "measurement-train-recover", `wrong job kind: ${job.value.kind}`);
  const result: MeasurementTrainRecoverJobResult = job.value.result;
  assert.ok(result.ok, result.ok ? "" : `the nominal back-calculation has to exist: ${result.errors.join("; ")}`);
  return {
    nominal: result.value,
    uncertainty: result.uncertainty,
    eligibility: { allowed: result.eligibility.allowed, reasons: [...result.eligibility.reasons] },
    warnings: [...job.value.warnings],
  };
}

/** One whole in-card adoption, from the archive on disk to the written record. */
function adoptedInTab(options: { createdAt?: string } = {}): {
  archive: MeasuredSourceProjectSection;
  train: MeasurementTrain;
  evidence: SourceRecoveryModelEvidence;
  run: OperatorRun;
  record: Extract<AdoptedRecoveryRecord, { ok: true }>;
  project: ModeForgeProject;
} {
  const { project, archive } = exampleArchive();
  const train = operatorTrain(archive);
  const evidence = campaignEvidence(archive, "not-the-evidence-digest");
  const run = runOperatorRecovery(archive, train, evidence, INDEPENDENT_SAMPLING);
  assert.equal(
    run.eligibility.allowed,
    true,
    `a released run is the premise of this test: ${run.eligibility.reasons.join(", ")}`,
  );
  const record = main.buildAdoptedRecoveryRecord({
    train,
    nominal: run.nominal,
    uncertainty: run.uncertainty,
    archive,
    model: compatibleModel(evidence),
    sampling: INDEPENDENT_SAMPLING,
    ...(options.createdAt !== undefined ? { createdAt: options.createdAt } : {}),
  });
  assert.ok(
    record.ok,
    record.ok ? "" : `the adoption had to produce a record: ${record.reasons.join(", ")} | ${record.errors.join("; ")}`,
  );
  const adopted = {
    ...project,
    beam: record.beam,
    measuredSource: archive,
    sourceRecovery: record.section,
  } as ModeForgeProject;
  return { archive, train, evidence, run, record, project: adopted };
}

function provenanceOf(beam: unknown): Record<string, unknown> {
  const provenance = (beam as { provenance?: unknown }).provenance;
  assert.ok(provenance !== undefined && provenance !== null, "the adopted beam has to carry its provenance");
  return provenance as Record<string, unknown>;
}

// ----------------------------------------------------------------------------
// I4b.8 - the written record passes the software's OWN validator
// ----------------------------------------------------------------------------

test("I4b.8: the record the card writes passes its own validator against the real measurement archive", () => {
  const { archive, train, evidence, record } = adoptedInTab({ createdAt: "2026-09-22T00:00:00.000Z" });

  // THE assertion of this file: what the interface wrote, checked by the very
  // validator the next file read will run, against the unchanged archive it
  // names. A record that fails here would only surface at the operator.
  const verified = validateSourceRecovery(record.section, archive);
  assert.ok(verified.ok, verified.ok ? "" : `the written record failed its own validator: ${verified.errors.join("; ")}`);

  const recovered = record.section.recovered;
  assert.ok(recovered !== null && recovered.status === "calculated", "the record has to carry a calculated outcome");
  assert.notEqual(recovered.beam, null, "a released adoption has to carry its beam");

  // The digests are FORMED over the canonical bodies, not copied: the evidence
  // was handed in with a deliberately wrong stamp.
  assert.equal(evidence.evidenceDigest, "not-the-evidence-digest");
  assert.notEqual(record.section.model.evidenceDigest, evidence.evidenceDigest);
  assert.equal(record.section.model.evidenceDigest, recoveryEvidenceDigestOf(record.section.model.evidence));
  assert.equal(record.section.model.evidence.evidenceDigest, record.section.model.evidenceDigest);

  // The provenance is version 2, at the recovered plane, and names THIS train
  // and THIS calculation rather than a beam that happens to sit next to them.
  const provenance = provenanceOf(record.beam);
  assert.equal(provenance.schemaVersion, "2");
  assert.equal(provenance.plane, "recovered");
  assert.equal(provenance.trainFingerprint, train.fingerprint);
  assert.equal(provenance.recoveryDigest, recovered.recoveryDigest);
  assert.equal(provenance.zRefMm, 0);

  // The identity names the archive field by field.
  assert.equal(record.section.inputIdentity.campaignFingerprint, archive.campaign.campaignFingerprint);
  assert.equal(record.section.inputIdentity.fitFingerprint, archive.campaign.fingerprint);
  assert.equal(record.section.inputIdentity.measuredEnsembleDigest, archive.ensemble.digest);
  assert.equal(record.section.inputIdentity.measuredCalibrationDigest, archive.ensemble.calibrationDigest ?? null);
  assert.equal(record.section.inputIdentity.measuredGenerationRecipe, MEASURED_GENERATION_RECIPE_V2);
  assert.equal(record.section.train.fingerprint, train.fingerprint);

  // Determinism is contract: the wall clock is metadata. The same run adopted
  // at another moment keeps one and the same physical recovery fingerprint.
  const later = adoptedInTab({ createdAt: "2027-01-01T00:00:00.000Z" });
  const laterRecovered = later.record.section.recovered;
  assert.ok(laterRecovered !== null && laterRecovered.status === "calculated", "the second adoption has to calculate too");
  assert.equal(laterRecovered.recoveryDigest, recovered.recoveryDigest);
  assert.notEqual(provenanceOf(later.record.beam).createdAt, provenance.createdAt);
});

// ----------------------------------------------------------------------------
// I4b.8b - a record the validator would reject never reaches the project
// ----------------------------------------------------------------------------

test("I4b.8b: a record its own validator rejects is refused whole, with the validator's complaint", () => {
  const { archive } = exampleArchive();
  const train = operatorTrain(archive);
  const evidence = campaignEvidence(archive, "stamp");
  const run = runOperatorRecovery(archive, train, evidence, INDEPENDENT_SAMPLING);
  assert.equal(run.eligibility.allowed, true, run.eligibility.reasons.join(", "));

  // One included campaign plane is missing from the evidence, and the builder
  // re-forms the evidence digest over the shortened body, so no stale stamp
  // gives it away. Stage 5b (L5): the complete section is handed to the
  // factory, which checks it through the validator before it builds anything;
  // the refusal is therefore the validator's own and travels whole.
  const shortened = { ...evidence, groups: evidence.groups.slice(1) } as SourceRecoveryModelEvidence;
  const record = main.buildAdoptedRecoveryRecord({
    train,
    nominal: run.nominal,
    uncertainty: run.uncertainty,
    archive,
    model: compatibleModel(shortened),
    sampling: INDEPENDENT_SAMPLING,
  });
  if (record.ok) assert.fail("a record the validator rejects must not be written into the project");
  assert.deepEqual(record.reasons, ["recovery-record-invalid"]);
  assert.ok(record.errors.length > 0, "an honest refusal has to say what failed");
  assert.ok(
    record.errors.some((error) => error.includes("evidence.groups")),
    `the validator's own complaint has to travel with the refusal: ${record.errors.join("; ")}`,
  );

  // Both languages name the refusal instead of printing the bare code.
  assert.notEqual(strings("en").trainReason("recovery-record-invalid"), "recovery-record-invalid");
  assert.notEqual(strings("de").trainReason("recovery-record-invalid"), "recovery-record-invalid");
  assert.ok(/[äöüÄÖÜß]/.test(strings("de").trainReason("recovery-record-invalid")), "the German refusal needs real umlauts");
});

// ----------------------------------------------------------------------------
// I4b.9 - the round trip carries record and coupling
// ----------------------------------------------------------------------------

test("I4b.9: the adopted record survives the file round trip and stays coupled to its beam", () => {
  const { archive, train, record, project } = adoptedInTab({ createdAt: "2026-09-22T00:00:00.000Z" });

  const before = causticHandoffIdentity(project);
  assert.notEqual(before, null, "the in-card adoption has to be a handoff the workbench may believe");

  const reread = parseProjectJson(serializeProject(project));
  assert.ok(reread.ok, reread.ok ? "" : `the adopted project has to read back: ${reread.errors.join("; ")}`);

  assert.notEqual(reread.value.sourceRecovery, undefined, "the recovery section has to survive the round trip");
  assert.deepEqual(reread.value.sourceRecovery, record.section);
  assert.deepEqual(reread.value.measuredSource, archive);

  const after = causticHandoffIdentity(reread.value);
  assert.notEqual(after, null, "the coupled provenance has to survive the round trip");
  assert.deepEqual(after, before);
  assert.equal(after?.plane, "recovered");
  assert.equal(after?.provenanceVersion, "2");
  assert.equal(after?.trainFingerprint, train.fingerprint);
  assert.equal(after?.recoveryDigest, provenanceOf(record.beam).recoveryDigest);
});

// ----------------------------------------------------------------------------
// I4b.10 - the card and the file agree
// ----------------------------------------------------------------------------

test("I4b.10: the same source adopted in the card and loaded from a file publishes the same numbers", async () => {
  const { train, record, project } = adoptedInTab({ createdAt: "2026-09-22T00:00:00.000Z" });

  const interpreted = await interpretSource([
    createTrainBundleEntry(train) as { path: string; data: Uint8Array; role: "train" },
    { path: "project.json", data: enc(serializeProject(project)), role: "project" },
  ]);
  assert.ok(interpreted.status === "source-ready", `the adopted archive has to be source-ready, got ${interpreted.status}`);

  const target = targetProject();
  const application = main.applyBundleSourceToProject(interpreted, target);
  assert.ok(application.status === "applied", `the released source has to apply, got ${application.status}`);
  assert.equal(application.plane, "recovered");

  // Tolerance: exactly zero, and that is a claim, not laziness. Both beams are
  // the SAME doubles - the card wrote them, the file carried them - and the
  // only step in between is JSON, which round-trips a double bit for bit
  // through its shortest representation. A difference here would be a real
  // difference in the numbers, never a rounding one.
  const fromCard = record.beam as unknown as Record<string, unknown>;
  const fromFile = application.project.beam as Record<string, unknown>;
  for (const field of SOURCE_BEAM_FIELDS) {
    assert.equal(fromFile[field], fromCard[field], `${field} differs between the card and the file`);
  }
  assert.ok(
    typeof fromCard.d4SigmaDiameterXmm === "number" && fromCard.d4SigmaDiameterXmm > 0,
    "the fixture has to carry a real second-moment width",
  );

  // Both name the same calculation, so the agreement above is about ONE source
  // and not about two that happen to share their numbers.
  assert.equal(provenanceOf(fromFile).recoveryDigest, provenanceOf(fromCard).recoveryDigest);
  assert.equal(provenanceOf(fromFile).plane, "recovered");
  // And the archived beamline of the campaign still did not travel.
  assert.deepEqual(beamlineIds(application.project.beamline), ["fs1", "target-lens", "fs2"]);
});

// ----------------------------------------------------------------------------
// I4b.11 - the locks hold at the record builder too
// ----------------------------------------------------------------------------

test("I4b.11: a model block, a blocked conditioning and a missing uncertainty each refuse the record by name", () => {
  const { archive } = exampleArchive();
  const train = operatorTrain(archive);
  const evidence = campaignEvidence(archive, "stamp");
  const run = runOperatorRecovery(archive, train, evidence, INDEPENDENT_SAMPLING);
  assert.equal(run.eligibility.allowed, true, run.eligibility.reasons.join(", "));
  const base = {
    train,
    nominal: run.nominal,
    uncertainty: run.uncertainty,
    archive,
    sampling: INDEPENDENT_SAMPLING,
  };

  // Stage 5b: the factory recalculates the record it is handed, the axis-model
  // verdict at every stored status included (Plan v4, 5b; 5-B2: every model
  // status archived contradictorily is refused by factory and validator). The
  // archived evidence clears the cross-moment gate, so a stored "coupled" is
  // not a block the archive states but a verdict that does not reproduce: it
  // is refused as `model-unconfirmed`, with the replay finding behind it.
  const coupled = main.buildAdoptedRecoveryRecord({
    ...base,
    model: { ...compatibleModel(evidence), status: "coupled", reasons: ["coupled-source-unsupported"] },
  });
  if (coupled.ok) assert.fail("a coupled source model must not produce a record");
  assert.deepEqual(coupled.reasons, ["model-unconfirmed"]);
  assert.ok(
    coupled.errors.some((error) => error.startsWith("model-recovery-mismatch: ")),
    `the refusal has to carry the replay finding: ${coupled.errors.join("; ")}`,
  );

  // An honest undetermined verdict: the same evidence under the unconfirmed
  // axes declaration, with the status and reasons the gate itself gives (read
  // off the section fixture's real run). The record reproduces - no finding -
  // and is refused for its model alone.
  // stage 5c P2: a record states the axes its run was computed under; the declaration now reaches the gate
  const unconfirmedRun = runOperatorRecovery(archive, train, evidence, INDEPENDENT_SAMPLING, "unconfirmed");
  const verdict = recoverySectionSample({ axes: "unconfirmed" }).model;
  assert.equal(verdict.status, "undetermined", "the premise is the gate's own undetermined verdict");
  const undetermined = main.buildAdoptedRecoveryRecord({
    ...base,
    nominal: unconfirmedRun.nominal,
    uncertainty: unconfirmedRun.uncertainty,
    model: { ...compatibleModel(evidence), axes: "unconfirmed", status: verdict.status, reasons: [...verdict.reasons] },
  });
  if (undetermined.ok) assert.fail("an undetermined source model must not produce a record");
  assert.ok(undetermined.reasons.includes("coupling-evidence-unavailable"), undetermined.reasons.join(", "));
  assert.deepEqual(undetermined.errors, [], "the block is the recalculated model's own, not a finding about the record");

  const undeclared = main.buildAdoptedRecoveryRecord({
    ...base,
    nominal: unconfirmedRun.nominal,
    uncertainty: unconfirmedRun.uncertainty,
    model: { ...compatibleModel(evidence), axes: "unconfirmed" },
  });
  if (undeclared.ok) assert.fail("an undeclared axis model must not produce a record");
  assert.ok(undeclared.reasons.includes("model-unconfirmed"), undeclared.reasons.join(", "));

  // A real blocked conditioning: a stated focal-length uncertainty of 20 %
  // makes the conditioning assessment block the source (the train of I4b.13
  // without the unknown position uncertainty). The record reproduces and is
  // refused for its conditioning alone.
  const blockedTrain = operatorTrain(archive, { focalLengthSigmaMm: 10 });
  const blockedRun = runOperatorRecovery(archive, blockedTrain, evidence, INDEPENDENT_SAMPLING);
  assert.notEqual(blockedRun.uncertainty, null, "the premise of the conditioning case is a real uncertainty");
  assert.ok(
    blockedRun.eligibility.reasons.includes("conditioning-blocked"),
    `the conditioning block is the premise: ${blockedRun.eligibility.reasons.join(", ")}`,
  );
  const blocked = main.buildAdoptedRecoveryRecord({
    ...base,
    train: blockedTrain,
    nominal: blockedRun.nominal,
    uncertainty: blockedRun.uncertainty,
    model: compatibleModel(evidence),
  });
  if (blocked.ok) assert.fail("a blocked conditioning must not produce a record");
  assert.ok(blocked.reasons.includes("conditioning-blocked"), blocked.reasons.join(", "));
  assert.deepEqual(blocked.errors, [], "the block is the recalculated record's own, not a finding about it");

  // The same stage written into the released run's uncertainty is no block the
  // run produced but an uncertainty that does not reproduce (Plan v4, 5-B2).
  assert.notEqual(run.uncertainty, null, "the premise of the edited case is a real uncertainty");
  const editedUncertainty =
    run.uncertainty === null
      ? null
      : {
          ...run.uncertainty,
          conditioning: {
            ...run.uncertainty.conditioning,
            stage: "blocked-as-source" as const,
            adoptableAsSource: false,
          },
        };
  const edited = main.buildAdoptedRecoveryRecord({ ...base, uncertainty: editedUncertainty, model: compatibleModel(evidence) });
  if (edited.ok) assert.fail("an edited conditioning must not produce a record");
  assert.deepEqual(edited.reasons, ["ensemble-recovery-mismatch"]);

  // A real nominal-only diagnosis: the joint declaration gives a fixed train
  // parameter a spread, so the ensemble run refuses it by name while the
  // nominal back-calculation stands (`uncertainty: null`). The record
  // reproduces and releases no source.
  const nominalRun = runOperatorRecovery(archive, train, evidence, JOINT_REFUSED_SAMPLING);
  assert.equal(nominalRun.uncertainty, null, "the premise is an ensemble run that refuses");
  const nominalOnly = main.buildAdoptedRecoveryRecord({
    ...base,
    nominal: nominalRun.nominal,
    uncertainty: null,
    sampling: JOINT_REFUSED_SAMPLING,
    model: compatibleModel(evidence),
  });
  if (nominalOnly.ok) assert.fail("a nominal-only diagnosis must not produce a record");
  assert.ok(nominalOnly.reasons.includes("ensemble-unverified"), nominalOnly.reasons.join(", "));
  assert.deepEqual(nominalOnly.errors, [], "the refusal is the diagnosis' own, not a finding about the record");

  // Dropping the uncertainty of a run that calculated one hides a result.
  const hidden = main.buildAdoptedRecoveryRecord({ ...base, uncertainty: null, model: compatibleModel(evidence) });
  if (hidden.ok) assert.fail("a dropped uncertainty must not produce a record");
  assert.deepEqual(hidden.reasons, ["ensemble-recovery-mismatch"]);

  // The gate above the builder is unchanged: a conditional source opens only on
  // the explicit release, and the release never opens a model block.
  const conditional = {
    stage: "warning" as const,
    adoptableAsSource: true,
    uncertaintyStatus: "review" as const,
    eligibility: { allowed: true, reasons: ["model-review"] },
  };
  assert.equal(main.recoveryAdoptionDecision({ ...conditional, reviewConfirmed: false }).source, "needs-review");
  assert.equal(main.recoveryAdoptionDecision({ ...conditional, reviewConfirmed: true }).source, "allowed");
  const releasedOnBlock = main.recoveryAdoptionDecision({
    ...conditional,
    reviewConfirmed: true,
    eligibility: { allowed: false, reasons: ["coupled-source-unsupported"] },
  });
  assert.equal(releasedOnBlock.source, "blocked");
  assert.equal(releasedOnBlock.measured, "blocked");
});

// ----------------------------------------------------------------------------
// I4b.12 - the width-basis meaning comes from packages/api
// ----------------------------------------------------------------------------

test("I4b.12: whether an FWHM is gaussian-equivalent is decided by packages/api, not by the view", () => {
  const de = strings("de");
  const en = strings("en");
  const momentBeam = {
    kind: "moment",
    wavelengthUm: 1.064,
    d4SigmaDiameterXmm: 2,
    d4SigmaDiameterYmm: 2,
    waistPositionXmm: 0,
    waistPositionYmm: 0,
    m2x: 1,
    m2y: 1,
  } as BeamInput;
  const gaussianBeam = {
    kind: "gaussian",
    wavelengthUm: 1.064,
    waistRadiusMm: 1,
    waistPositionMm: 0,
    m2: 1,
  } as BeamInput;

  const previousBeam = S.project.beam;
  const previousBasis = S.widthBasis;
  try {
    S.widthBasis = "fwhm_diameter";

    // A moment source carries moments, not a profile: the API calls its FWHM
    // gaussian-equivalent, and the caption says so - in both languages.
    S.project.beam = momentBeam;
    assert.equal(beamWidthBasisMeaning("fwhm_diameter", momentBeam), "gaussian-equivalent");
    assert.equal(basisLabel(de), de.basisLabelFwhmGaussEquiv);
    assert.equal(basisLabel(en), en.basisLabelFwhmGaussEquiv);

    // A declared Gaussian keeps its exact FWHM, and the caption does NOT say
    // gaussian-equivalent - without this the case above would also pass for a
    // caption that always claims it.
    S.project.beam = gaussianBeam;
    assert.equal(beamWidthBasisMeaning("fwhm_diameter", gaussianBeam), "exact");
    assert.equal(basisLabel(de), "FWHM ⌀");
    assert.equal(basisLabel(en), "FWHM ⌀");

    // The other three captions are second-moment quantities in every case and
    // are untouched by this decision.
    S.project.beam = momentBeam;
    S.widthBasis = "d4sigma_diameter";
    assert.equal(basisLabel(de), "D4σ ⌀");
    S.widthBasis = "rms_radius";
    assert.equal(basisLabel(de), "rms");
    S.widthBasis = "one_over_e2_radius";
    assert.equal(basisLabel(de), "w 1/e²");
  } finally {
    S.project.beam = previousBeam;
    S.widthBasis = previousBasis;
  }

  // WHO decides is the point of this change, and the two rules are congruent
  // today, so no caption can tell them apart. The guarantee is therefore
  // structural - the same kind of boundary `scripts/check-scope.mjs` guards:
  // the caption asks the API and carries no beam-kind test of its own.
  const region = markedRegion(readFileSync(BEAMLINE_VIEW_PATH, "utf8"), "width-basis-label", "views/beamline.ts");
  assert.ok(region.includes("beamWidthBasisMeaning("), "the caption has to ask packages/api what the basis means");
  assert.equal(/\.kind\s*===/.test(region), false, "the view must not derive the meaning from the beam kind itself");
});

// ----------------------------------------------------------------------------
// I4b.13 - warnings are shown as warnings
// ----------------------------------------------------------------------------

test("I4b.13: the recovery warnings reach the card as warnings, with their own severity, EN and DE", () => {
  const { archive } = exampleArchive();
  // An unknown image-side position uncertainty: the run states a sensitivity
  // probe. A stated focal-length uncertainty of 20 % makes the conditioning
  // assessment block the source. Two notices, two different severities - the
  // case that used to arrive as two indistinguishable error lines. The block
  // has to be the conditioning's own: an unknown uncertainty alone withholds
  // the release through its reason key and carries no refusal code
  // (decision 2026-09-24, decision 2).
  const train = operatorTrain(archive, { entryZUnknown: true, focalLengthSigmaMm: 10 });
  const evidence = campaignEvidence(archive, "stamp");
  const run = runOperatorRecovery(archive, train, evidence, INDEPENDENT_SAMPLING);
  assert.equal(run.eligibility.allowed, false, "an unknown geometry uncertainty cannot certify a source");
  assert.ok(
    run.eligibility.reasons.includes("conditioning-blocked"),
    `the conditioning block is the premise: ${run.eligibility.reasons.join(", ")}`,
  );

  const probe = run.warnings.find((item) => (item.code as string) === "CAUSTIC_TRAIN_CONDITIONING_PROBE");
  const refused = run.warnings.find((item) => (item.code as string) === "CAUSTIC_TRAIN_SOURCE_REFUSED");
  assert.ok(probe !== undefined, `the probe notice is the premise: ${run.warnings.map((item) => item.code).join(", ")}`);
  assert.ok(refused !== undefined, `the refusal notice is the premise: ${run.warnings.map((item) => item.code).join(", ")}`);

  // The counter-probe: without the stated focal-length uncertainty the
  // unknown one withholds the release all the same, but no conditioning block
  // exists, so the refusal code must stay away.
  const withheld = runOperatorRecovery(archive, operatorTrain(archive, { entryZUnknown: true }), evidence, INDEPENDENT_SAMPLING);
  assert.equal(withheld.eligibility.allowed, false, "an unknown geometry uncertainty cannot certify a source");
  assert.ok(
    !withheld.warnings.some((item) => (item.code as string) === "CAUSTIC_TRAIN_SOURCE_REFUSED"),
    `a withheld release is no conditioning block: ${withheld.warnings.map((item) => item.code).join(", ")}`,
  );

  const probeMm = run.nominal.conditioning.probeMm;
  const german = run.warnings.map((item) => main.trainWarningLine("de", item, probeMm));
  const probeLine = german.find((line) => line.code === "CAUSTIC_TRAIN_CONDITIONING_PROBE");
  const refusedLine = german.find((line) => line.code === "CAUSTIC_TRAIN_SOURCE_REFUSED");
  assert.ok(probeLine !== undefined, "the probe notice has to reach the card");
  assert.ok(refusedLine !== undefined, "the refusal notice has to reach the card");

  // The severity the package gave them is kept, and the two really differ.
  assert.equal(probeLine.severity, "warning");
  assert.equal(refusedLine.severity, "error");

  // The rendered sentence carries the probe size and no placeholder, and the
  // two languages are two different sentences.
  assert.ok(probeLine.text.includes("Empfindlichkeitssonde"), probeLine.text);
  assert.equal(probeLine.text.includes("{"), false, "no placeholder may survive into a shipped sentence");
  // The probe size is IN the German sentence, written the German way. The
  // German probe wording happens to carry no umlaut, so the umlaut check goes
  // where German text really has one - claiming otherwise would be a test that
  // passes for the wrong reason.
  assert.ok(probeLine.text.includes("von ±0,1 mm"), probeLine.text);
  assert.ok(/[äöüÄÖÜß]/.test(refusedLine.text), "the German refusal needs real umlauts");
  const englishProbe = main.trainWarningLine("en", probe, probeMm);
  assert.notEqual(englishProbe.text, probeLine.text);
  assert.ok(englishProbe.text.includes("sensitivity probe"), englishProbe.text);
  assert.ok(englishProbe.text.includes("±0.1 mm"), englishProbe.text);

  const viewmodel: MeasurementTrainResultViewmodel = {
    measured: {
      x: { w0Mm: 0.2, d4sigmaMm: 0.4, z0Mm: 50, m2: 1.3 },
      y: { w0Mm: 0.2, d4sigmaMm: 0.4, z0Mm: 50, m2: 1.3 },
    },
    recovered: null,
    adopted: false,
    adoptableAsSource: false,
    stage: "footnote",
    recoveryWarnings: german,
  };
  const block = renderRecoveryWarnings(strings("de"), viewmodel);
  assert.ok(block.includes('data-severity="warning"'), "the probe notice has to be marked as a warning");
  assert.ok(block.includes('data-severity="error"'), "the refusal has to be marked as an error");
  assert.ok(block.includes('data-code="CAUSTIC_TRAIN_CONDITIONING_PROBE"'), "the code has to stay readable on the line");
  assert.ok(block.includes(strings("de").trainNoticesTitle), "the list has to be headed as notices, not as errors");
  assert.ok(block.includes(strings("de").trainSeverityWarning), "each line has to name its severity");

  // The card really shows them; the helper above is not a side door.
  const card = renderMeasurementTrainCard(strings("de"), initialMeasurementTrainDraft(), viewmodel);
  assert.ok(card.includes('data-code="CAUSTIC_TRAIN_SOURCE_REFUSED"'), "the card has to carry the notices");
  // An empty list adds nothing at all, so a clean run shows no empty box.
  assert.equal(renderRecoveryWarnings(strings("de"), { ...viewmodel, recoveryWarnings: [] }), "");

  // The new texts ship in both languages.
  assert.notEqual(strings("de").trainNoticesTitle, strings("en").trainNoticesTitle);
  assert.notEqual(strings("de").trainSeverityWarning, strings("en").trainSeverityWarning);
  assert.notEqual(strings("de").trainSeverityError, strings("en").trainSeverityError);
  assert.notEqual(strings("de").trainSeverityInfo, strings("en").trainSeverityInfo);
});

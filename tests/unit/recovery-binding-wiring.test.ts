import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import {
  RECOVERED_BEAM_NOT_BOUND,
  causticHandoffIdentity,
  checkRecoveredBeamBinding,
  measurementTrainFingerprint,
  parseProjectJson,
  runHeadlessJob,
  selectActiveSourceEnsemble,
  serializeProject,
  validateMeasuredSource,
  validateSourceRecovery,
  type BeamInput,
  type MeasuredSourceProjectSection,
  type MeasurementTrain,
  type MeasurementTrainRecovery,
  type MeasurementTrainRecoverJobResult,
  type ModeForgeProject,
} from "../../packages/api/src/index.ts";
import { MEASURED_GENERATION_RECIPE_V2 } from "../../packages/caustic/src/recovery-contracts.ts";
import type {
  RecoveryUncertainty,
  SourceRecoveryModel,
  SourceRecoveryModelEvidence,
  SourceRecoveryProjectSection,
  SourceRecoverySampling,
} from "../../packages/caustic/src/index.ts";
import { recoveryEvidenceSample } from "./recovery-evidence-fixture.ts";

// ----------------------------------------------------------------------------
// The beam binding, where it is actually CALLED
//
// `checkRecoveredBeamBinding` answers the one question no other check in the
// recovery record can: is the beam a project DELIVERS the beam its stored
// recovery produced? Every digest in the record hashes the recipe - identity,
// train, evidence, sampling, draws, column digests, conditioning - and not one
// of them hashes a beam number, so an edited width used to leave a whole,
// valid file behind. The function existing does not close that; being asked
// does. These tests hold the call sites, not the function:
//
// W-1  the reviewer's own mutation - one width moved, every stamp untouched -
//      is refused BY THE IMPORTER, with a named reason, while the section
//      validator that guarded the door before it still passes the same file.
// W-2  the untouched project still reads back and publishes the same numbers.
// W-3  a broken binding yields NO active source, and never the measurement
//      ensemble as a substitute - which the same archive does hand out when a
//      beam legitimately stands at the measurement plane.
// W-4  a broken binding yields NO coupled handoff identity.
// W-5  the record the interface writes passes validator AND binding, and the
//      adopted beam carries the standing of the archived fit rather than a
//      permanent "review".
// ----------------------------------------------------------------------------

const MAIN_PATH = join(process.cwd(), "apps/web/src/main.ts");
const API_PATH = join(process.cwd(), "packages/api/src/index.ts");
const EXAMPLE_PROJECT_PATH = join(process.cwd(), "examples/measured-source.modeforge.json");

/** The width the reviewer's mutation writes over the recovered one, in mm. */
const MUTATED_WIDTH_MM = 3;

const INDEPENDENT_SAMPLING: SourceRecoverySampling = {
  schemaVersion: "1",
  geometryDependence: "independent",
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

type MainRecordHelpers = {
  buildAdoptedRecoveryRecord: (input: AdoptedRecoveryRecordInput) => AdoptedRecoveryRecord;
};

/**
 * Cut a marked region out of the shipping `main.ts`.
 *
 * A missing marker fails loudly: a test that quietly found nothing would be
 * green for the wrong reason.
 */
function markedRegion(source: string, name: string): string {
  const begin = `// [I4b] ${name} begin`;
  const end = `// [I4b] ${name} end`;
  const from = source.indexOf(begin);
  const to = source.indexOf(end);
  assert.ok(from >= 0, `main.ts no longer carries the marker "${begin}"`);
  assert.ok(to > from, `main.ts no longer carries the marker "${end}"`);
  return source.slice(from + begin.length, to);
}

/**
 * The record builder of `apps/web/src/main.ts`, executed from the file that
 * ships.
 *
 * `main.ts` cannot be imported here: it queries the DOM and imports CSS at
 * module scope. The marked region is therefore lifted out verbatim and loaded
 * through node's own type stripping, so the record under test is the one the
 * adoption writes rather than a second copy written for this file. Only the
 * import line is re-pointed, because the snippet lives in a temp directory;
 * that is what a bundler does to the same file.
 */
async function loadMainRecordHelpers(): Promise<MainRecordHelpers> {
  const source = readFileSync(MAIN_PATH, "utf8");
  // Stage 5b: the region stamps under the exported calculation version and
  // closes with the three-place binding (beam, section, archive), so both come
  // from the API like every other name it calls.
  const header =
    `import {\n` +
    `  RECOVERY_CALCULATION_VERSION,\n` +
    `  checkRecoveredBeamBinding,\n` +
    `  createRecoveredMomentBeam,\n` +
    `  recoveryDigestOf,\n` +
    `  recoveryEvidenceDigestOf,\n` +
    `} from ${JSON.stringify(pathToFileURL(API_PATH).href)};\n`;
  const snippet = `${header}${markedRegion(source, "recovery-record")}\n`;
  const dir = mkdtempSync(join(tmpdir(), "modeforge-binding-wiring-"));
  const file = join(dir, "main-record-helpers.mts");
  try {
    writeFileSync(file, snippet, "utf8");
    return (await import(pathToFileURL(file).href)) as MainRecordHelpers;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const main = await loadMainRecordHelpers();

/** The archived measurement source of the example project, with its recipe stated. */
function exampleArchive(): { project: ModeForgeProject; archive: MeasuredSourceProjectSection } {
  const parsed = parseProjectJson(readFileSync(EXAMPLE_PROJECT_PATH, "utf8"));
  assert.ok(parsed.ok, parsed.ok ? "" : `the example project has to parse: ${parsed.errors.join("; ")}`);
  const stored = parsed.value.measuredSource as MeasuredSourceProjectSection;
  // The stored ensemble predates the generation recipe and a released recovery
  // needs one. Stating it moves no column digest - the recipe is metadata.
  const ensemble = { ...stored.ensemble, generationRecipe: MEASURED_GENERATION_RECIPE_V2 };
  return { project: parsed.value, archive: { schemaVersion: "1", ensemble, campaign: stored.campaign } };
}

/** The thin-lens measurement train an operator states for this campaign. */
function operatorTrain(archive: MeasuredSourceProjectSection): MeasurementTrain {
  const body = {
    schemaVersion: "1",
    wavelengthUm: archive.campaign.wavelengthUm,
    campaignZRefMm: archive.campaign.zRefMm,
    optic: { kind: "thin-lens", focalLengthMm: 50, apertureRadiusMm: 25 },
    sourceToEntryMm: 100,
    entryZmm: 0,
    uncertainty: {
      sourceToEntry: { kind: "fixed" },
      entryZ: { kind: "fixed" },
      focalLength: { kind: "fixed" },
    },
    fingerprint: "",
  } as unknown as MeasurementTrain;
  return { ...body, fingerprint: measurementTrainFingerprint(body) };
}

/**
 * The evidence body of the ARCHIVE, read from the shared fixture.
 *
 * The archived campaign itself: twelve plane groups, their raw exposures and
 * the aggregates the fit consumed, canonically digested and bound to this
 * campaign and this fit. The gate does not only read a body, it RE-DERIVES it -
 * the frames of every plane are aggregated again under the declared product and
 * have to reproduce the nominal group, and the repeats have to be DISTINCT
 * observations. Six identical copies under six names therefore certify nothing,
 * and neither does an empty `nominalGroups` array; a body the gate releases has
 * to be the archive. Cloned, so nothing here edits the fixture other lanes read.
 */
function archivedEvidence(): SourceRecoveryModelEvidence {
  const sample = recoveryEvidenceSample();
  const evidence = structuredClone(sample.evidence);
  assert.equal(evidence.source, sample.campaign.source, "the evidence has to carry the archived product");
  assert.deepEqual(
    evidence.groups.map((group) => group.groupId),
    sample.campaign.includedGroupIds,
    "the evidence has to cover exactly the groups the archived fit included",
  );
  return evidence;
}

type Fixture = {
  archive: MeasuredSourceProjectSection;
  train: MeasurementTrain;
  section: SourceRecoveryProjectSection;
  beam: BeamInput;
  /** The example project, beam and record replaced by the adopted ones. */
  project: ModeForgeProject;
  /** The same example project as it ships: a beam at the measurement plane. */
  measuredProject: ModeForgeProject;
};

let cached: Fixture | null = null;

/**
 * One whole in-card adoption, from the archive on disk to the written record.
 *
 * Built once: the back-calculation is a real Monte-Carlo run, and every test
 * below asks about the SAME record, which is also what an operator would have.
 */
function fixture(): Fixture {
  if (cached !== null) return cached;
  const { project: measuredProject, archive } = exampleArchive();
  const train = operatorTrain(archive);
  const evidence = archivedEvidence();
  const job = runHeadlessJob({
    kind: "measurement-train-recover",
    input: { fit: archive.campaign, train, ensemble: archive.ensemble, modelEvidence: evidence, sampling: INDEPENDENT_SAMPLING, axesDeclared: "lab-decoupled" },
  });
  assert.ok(job.ok, job.ok ? "" : `the back-calculation job has to run: ${job.errors.join("; ")}`);
  assert.ok(job.value.kind === "measurement-train-recover", `wrong job kind: ${job.value.kind}`);
  const result: MeasurementTrainRecoverJobResult = job.value.result;
  assert.ok(result.ok, result.ok ? "" : `the nominal back-calculation has to exist: ${result.errors.join("; ")}`);
  assert.equal(result.eligibility.allowed, true, `a released run is the premise: ${result.eligibility.reasons.join(", ")}`);

  const record = main.buildAdoptedRecoveryRecord({
    train,
    nominal: result.value,
    uncertainty: result.uncertainty,
    archive,
    model: { axes: "lab-decoupled", status: "compatible-assumption", reasons: [], evidence, evidenceDigest: evidence.evidenceDigest },
    sampling: INDEPENDENT_SAMPLING,
    createdAt: "2026-09-22T00:00:00.000Z",
  });
  assert.ok(
    record.ok,
    record.ok ? "" : `the adoption had to produce a record: ${record.reasons.join(", ")} | ${record.errors.join("; ")}`,
  );

  cached = {
    archive,
    train,
    section: record.section,
    beam: record.beam,
    project: { ...measuredProject, beam: record.beam, measuredSource: archive, sourceRecovery: record.section } as ModeForgeProject,
    measuredProject,
  };
  return cached;
}

/** The recovered provenance of a moment beam, narrowed for reading. */
function provenanceOf(beam: unknown): Record<string, unknown> {
  const provenance = (beam as { provenance?: unknown }).provenance;
  assert.ok(provenance !== undefined && provenance !== null, "the beam has to carry a provenance");
  return provenance as Record<string, unknown>;
}

/** The project as a plain body, with the delivered width moved and nothing else. */
function mutatedBody(): Record<string, unknown> {
  const body = JSON.parse(serializeProject(fixture().project)) as Record<string, unknown>;
  const beam = body.beam as Record<string, unknown>;
  assert.notEqual(beam.d4SigmaDiameterXmm, MUTATED_WIDTH_MM, "the mutation has to move the width");
  beam.d4SigmaDiameterXmm = MUTATED_WIDTH_MM;
  return body;
}

/**
 * An in-memory project whose DELIVERED beam was edited and whose record was
 * not - the same divergence a file carries, reached without a file.
 *
 * It is read back through the parser rather than cloned in place: in the
 * project the adoption writes, `beam` and `sourceRecovery.recovered.beam` are
 * one and the same object, and a structured clone preserves that. Editing it
 * would move the stored copy along and be caught by the section validator -
 * a green test about the wrong check. Two independent records is the premise,
 * so the premise is asserted, not assumed.
 */
function brokenProject(field: "d4SigmaDiameterXmm" | "d4SigmaDiameterYmm"): ModeForgeProject {
  const parsed = parseProjectJson(serializeProject(fixture().project));
  assert.ok(parsed.ok, parsed.ok ? "" : `the untouched project has to read back: ${parsed.errors.join("; ")}`);
  const project = parsed.value;
  const beam = project.beam as unknown as Record<string, number>;
  const stored = (project.sourceRecovery as unknown as { recovered: { beam: Record<string, number> } }).recovered.beam;
  assert.notEqual(project.beam, stored, "delivered and stored beam have to be two records for this test to mean anything");
  const before = beam[field];
  beam[field] = MUTATED_WIDTH_MM;
  assert.equal(stored[field], before, "only the delivered beam may move");

  // And the check that guarded this door before the binding still says yes, so
  // a refusal below can only have come from the binding.
  const section = validateSourceRecovery(project.sourceRecovery, project.measuredSource);
  assert.equal(section.ok, true, section.ok ? "" : `the record itself is untouched: ${section.errors.join("; ")}`);
  // Stage 5b: parser, handoff and selection all ask the same three-place
  // question - this beam, this section, this archive. On the complete context
  // it is answered with the binding's own key and nothing else.
  const bound = checkRecoveredBeamBinding(project.beam, project.sourceRecovery, project.measuredSource);
  assert.deepEqual(bound.ok ? [] : bound.reasons, [RECOVERED_BEAM_NOT_BOUND], "the refusal has to be the binding's own");
  return project;
}

// ----------------------------------------------------------------------------
// W-1 - the importer refuses the reviewer's mutation
// ----------------------------------------------------------------------------

test("W-1: an edited width is an import error although every stamp still reproduces", () => {
  const body = mutatedBody();
  const before = provenanceOf(fixture().beam);
  const after = provenanceOf(body.beam);
  for (const field of Object.keys(before)) {
    assert.equal(after[field], before[field], `the mutation must not touch provenance.${field}`);
  }

  // What the door looked like before the binding was called: the section is
  // untouched, so the validator that guarded it passes this very file. That is
  // the whole reason the mutation used to come through.
  const section = validateSourceRecovery(body.sourceRecovery, body.measuredSource);
  assert.equal(
    section.ok,
    true,
    section.ok ? "" : `the section itself is unchanged and must still verify: ${section.errors.join("; ")}`,
  );

  const parsed = parseProjectJson(JSON.stringify(body));
  assert.equal(parsed.ok, false, "a beam that is not the calculated one must not be imported");
  if (parsed.ok) return;
  assert.ok(
    parsed.errors.some((error) => error.includes("recovered beam binding")),
    `the refusal has to name the binding: ${parsed.errors.join("; ")}`,
  );
  assert.ok(
    parsed.errors.some((error) => error.includes("d4SigmaDiameterXmm")),
    `the refusal has to name the number that moved: ${parsed.errors.join("; ")}`,
  );
});

// ----------------------------------------------------------------------------
// W-2 - the counter-check: the untouched file still comes through
// ----------------------------------------------------------------------------

test("W-2: the untouched project still imports and publishes the same numbers", () => {
  const { project, section, beam } = fixture();
  const parsed = parseProjectJson(serializeProject(project));
  assert.ok(parsed.ok, parsed.ok ? "" : `the adopted project has to read back: ${parsed.errors.join("; ")}`);

  const read = parsed.value.beam as unknown as Record<string, unknown>;
  for (const field of SOURCE_BEAM_FIELDS) {
    assert.equal(read[field], (beam as unknown as Record<string, unknown>)[field], `${field} changed on the way in`);
  }
  assert.deepEqual(provenanceOf(parsed.value.beam), provenanceOf(beam));
  assert.deepEqual(parsed.value.sourceRecovery, section);
  // And the check the refusal above came from says yes on this very file.
  assert.equal(checkRecoveredBeamBinding(parsed.value.beam, parsed.value.sourceRecovery, parsed.value.measuredSource).ok, true);
});

// ----------------------------------------------------------------------------
// W-3 - a broken binding leaves the active source EMPTY
// ----------------------------------------------------------------------------

test("W-3: a project whose beam is not the calculated one has no active source, measured or otherwise", () => {
  const { project, archive, measuredProject } = fixture();

  const intact = selectActiveSourceEnsemble(project);
  assert.notEqual(intact, null, "the untouched project has to have an active source");
  assert.equal(intact?.plane, "recovered");

  const broken = brokenProject("d4SigmaDiameterXmm");
  assert.equal(selectActiveSourceEnsemble(broken), null, "an unbound recovered claim must not select a source");

  // Not vacuous: the measurement archive next to it is whole, and the very
  // same archive DOES hand out an ensemble for a beam that legitimately stands
  // at the measurement plane. It was reachable, and it was still not used.
  assert.equal(validateMeasuredSource(broken.measuredSource).ok, true, "the archive itself has to stay valid");
  const measured = selectActiveSourceEnsemble(measuredProject);
  assert.equal(measured?.plane, "measured");
  assert.equal(measured?.momentDigest, archive.ensemble.digest);
});

// ----------------------------------------------------------------------------
// W-4 - a broken binding is no coupled identity
// ----------------------------------------------------------------------------

test("W-4: a project whose beam is not the calculated one carries no coupled handoff identity", () => {
  const { project } = fixture();

  const intact = causticHandoffIdentity(project);
  assert.notEqual(intact, null, "the untouched adoption has to be a handoff the workbench may believe");
  assert.equal(intact?.plane, "recovered");
  assert.equal(intact?.provenanceVersion, "2");

  const broken = brokenProject("d4SigmaDiameterYmm");
  assert.equal(causticHandoffIdentity(broken), null, "an unbound recovered claim is not a coupled handoff");
});

// ----------------------------------------------------------------------------
// W-5 - the operator path stays whole
// ----------------------------------------------------------------------------

test("W-5: the record the interface writes passes validator and binding and carries the fit's own standing", () => {
  const { archive, section, beam, train } = fixture();

  const verified = validateSourceRecovery(section, archive);
  assert.ok(verified.ok, verified.ok ? "" : `the written record failed its own validator: ${verified.errors.join("; ")}`);
  const bound = checkRecoveredBeamBinding(beam, section, archive);
  assert.ok(bound.ok, bound.ok ? "" : `the written record failed its own binding: ${bound.errors.join("; ")}`);

  const provenance = provenanceOf(beam);
  assert.equal(provenance.trainFingerprint, train.fingerprint);
  assert.equal(provenance.plane, "recovered");

  // The four axis verdicts are READ off the archived fit now. The campaign of
  // the example is a released one, so a beam adopted from it says so instead
  // of understating itself with the conservative "review".
  assert.equal(archive.campaign.x.fitStatus, "ready", "the example campaign has to be a released fit");
  assert.equal(archive.campaign.y.fitStatus, "ready", "the example campaign has to be a released fit");
  assert.equal(provenance.fitStatusX, "ready");
  assert.equal(provenance.fitStatusY, "ready");
  assert.equal(provenance.m2CanonicalizedX, archive.campaign.x.m2CanonicalizedNominal === true);
  assert.equal(provenance.m2CanonicalizedY, archive.campaign.y.m2CanonicalizedNominal === true);
});

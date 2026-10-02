import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import {
  causticHandoffIdentity,
  parseProjectJson,
  serializeProject,
  type ModeForgeProject,
} from "../../packages/api/src/index.ts";
import type { MeasurementTrain } from "../../packages/caustic/src/train.ts";
import { mutateProject, validateBundleEnsemble, validateBundleFit } from "../../apps/web/src/state.ts";
import { strings } from "../../apps/web/src/i18n.ts";
import { recoveryEvidenceSample } from "./recovery-evidence-fixture.ts";
import { recoverySectionSample, referenceTrainBody } from "./recovery-section-fixture.ts";

// ----------------------------------------------------------------------------
// The import path of the back-calculation (Stage 2 / lane I2b, Plan R-03/R-13)
//
// I-T1: the route an operator actually travels - API serialisation, the API
//   parser, the project the interface builds from it - keeps the recovery
//   section and the coupled provenance. The core parser alone would be green
//   while the interface threw the value away, which is the whole point of
//   R-03; the project built here is therefore the shipping source of
//   `main.ts`, not a second literal written for the test.
// I-T5: a narrow frozen fixture of the OLD provenance check (version "1"
//   accepted, "2" refused) against a new file: the project part is refused
//   while the campaign objects of that same file stay readable, and the new
//   parser takes the file over completely. Both partial results are held
//   apart, in the interface as well.
// ----------------------------------------------------------------------------

const EXAMPLE_PATH = join(process.cwd(), "examples/measured-source.modeforge.json");
const MAIN_PATH = join(process.cwd(), "apps/web/src/main.ts");

type MainImportHelpers = {
  importedProjectState: (parsed: ModeForgeProject) => ModeForgeProject;
  bundleImportOutcome: (
    T: { projectJson: string; causticBundleImported: string },
    projectErrors: string[],
  ) => { errs: string[]; campaignNote: string };
};

/**
 * Cut a marked region out of the shipping `main.ts`.
 *
 * A missing marker fails loudly: a test that quietly found nothing would be
 * green for the wrong reason.
 */
function markedRegion(source: string, name: string): string {
  const begin = `// [I2b] ${name} begin`;
  const end = `// [I2b] ${name} end`;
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
 * `main.ts` itself cannot be imported here: it queries the DOM and imports CSS
 * at module scope, and it sits outside the type-check program of this suite.
 * The marked regions are therefore lifted out verbatim and loaded through
 * node's own type stripping - the same mechanism that runs these tests - so
 * the assertions below hit the real project literal instead of a copy of it.
 */
async function loadMainImportHelpers(): Promise<MainImportHelpers> {
  const source = readFileSync(MAIN_PATH, "utf8");
  const snippet = `${markedRegion(source, "imported-project-state")}\n${markedRegion(source, "bundle-import-outcome")}\n`;
  const dir = mkdtempSync(join(tmpdir(), "modeforge-import-path-"));
  const file = join(dir, "main-import-helpers.mts");
  try {
    writeFileSync(file, snippet, "utf8");
    return (await import(pathToFileURL(file).href)) as MainImportHelpers;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const mainImport = await loadMainImportHelpers();

/**
 * A project file with an archived back-calculation.
 *
 * Stage 5b: the validator no longer believes a stored outcome, it recalculates
 * it from the archived inputs. The record is therefore a REAL one - the section
 * fixture's run over the example campaign: its measurement archive, the
 * `sourceRecovery` section and the beam the factory built from the
 * recalculated nominal beam - and not a body stamped by hand. The file is the
 * shipped example project with those three parts in place of its own.
 *
 * `focalLengthMm` is the only knob: a second back-calculation of the SAME
 * campaign differs in the measurement train, so it shares the fit fingerprint
 * and carries a different recovery digest.
 */
function makeRecoveredFixture(focalLengthMm = 50) {
  const parsedExample = parseProjectJson(readFileSync(EXAMPLE_PATH, "utf8"));
  assert.equal(parsedExample.ok, true);
  if (!parsedExample.ok) throw new Error("the shipped example project no longer parses");

  const trainBody = {
    ...referenceTrainBody(recoveryEvidenceSample().campaign),
    optic: { kind: "thin-lens", focalLengthMm, apertureRadiusMm: 25 },
  } as Omit<MeasurementTrain, "fingerprint">;
  const sample = recoverySectionSample({ train: trainBody });
  const recoveredBeam = sample.beam;
  assert.ok(recoveredBeam !== null, `the recovery has to release a source: ${sample.factoryReasons.join(", ")}`);
  const sourceRecovery = sample.section;
  const recovered = sourceRecovery.recovered;
  assert.ok(recovered !== null && recovered.status === "calculated", "the recovery has to carry a calculated outcome");

  const project = {
    ...parsedExample.value,
    beam: recoveredBeam,
    measuredSource: sample.measuredSource,
    sourceRecovery,
  } as ModeForgeProject;
  return {
    example: parsedExample.value,
    project,
    json: serializeProject(project),
    sourceRecovery,
    recoveredBeam,
    recoveryDigest: recovered.recoveryDigest,
    trainFingerprint: sourceRecovery.train.fingerprint,
    fitFingerprint: sourceRecovery.inputIdentity.fitFingerprint,
  };
}

function recoveredProvenanceOf(project: ModeForgeProject): Record<string, unknown> {
  const beam = project.beam;
  assert.equal(beam.kind, "moment");
  if (beam.kind !== "moment") throw new Error("the imported beam is not a moment source");
  const provenance = beam.provenance as unknown as Record<string, unknown> | undefined;
  assert.ok(provenance !== undefined, "the imported beam lost its provenance");
  return provenance;
}

test("I-T1: the actual import path keeps the recovery section and its coupled provenance", () => {
  const fixture = makeRecoveredFixture();

  // The route the operator travels: serialise through the API, read it back
  // with the parser the interface calls, then build the project the way the
  // interface builds it.
  const parsed = parseProjectJson(fixture.json);
  assert.equal(parsed.ok, true, parsed.ok ? "" : parsed.errors.join("; "));
  if (!parsed.ok) return;
  const imported = mainImport.importedProjectState(parsed.value);

  assert.deepEqual(imported.sourceRecovery, fixture.sourceRecovery);
  // Stage 5b: the import is complete only with the archive the section is
  // recalculated from; a section without it could not be checked at all.
  assert.deepEqual(imported.measuredSource, fixture.project.measuredSource);
  const provenance = recoveredProvenanceOf(imported);
  assert.equal(provenance.schemaVersion, "2");
  assert.equal(provenance.plane, "recovered");
  assert.equal(provenance.recoveryDigest, fixture.recoveryDigest);
  assert.equal(provenance.trainFingerprint, fixture.trainFingerprint);

  // Section and beam still belong to each other after the trip: the API
  // answers with a handoff identity only when the whole section verifies
  // against the archived measurement source.
  const identity = causticHandoffIdentity(imported);
  assert.notEqual(identity, null);
  assert.deepEqual(identity, causticHandoffIdentity(parsed.value));

  // What the interface exports next has to be a file its own parser accepts.
  // Dropping the section leaves a recovered beam without the archive it points
  // at, and this re-parse is where that shows up.
  const exported = parseProjectJson(serializeProject(imported));
  assert.equal(exported.ok, true, exported.ok ? "" : exported.errors.join("; "));
});

test("I-T1: an imported handoff survives a second back-calculation and falls off a manual waist edit", () => {
  const fixture = makeRecoveredFixture();
  const parsed = parseProjectJson(fixture.json);
  assert.equal(parsed.ok, true, parsed.ok ? "" : parsed.errors.join("; "));
  if (!parsed.ok) return;
  const imported = mainImport.importedProjectState(parsed.value);
  // The premise of this test: what the import produced is a coupled handoff,
  // not a bare beam whose section stayed behind in the file.
  assert.notEqual(causticHandoffIdentity(imported), null);

  // Same campaign and same fit, a different measurement train: the fit
  // fingerprint alone cannot tell these two back-calculations apart.
  const second = makeRecoveredFixture(60);
  assert.equal(second.fitFingerprint, fixture.fitFingerprint);
  assert.notEqual(second.recoveryDigest, fixture.recoveryDigest);

  const handoff = mutateProject(imported, (project) => {
    project.beam = second.recoveredBeam;
    project.sourceRecovery = second.sourceRecovery;
  });
  assert.equal(handoff.provenanceDetached, false);
  assert.equal(recoveredProvenanceOf(handoff.project).recoveryDigest, second.recoveryDigest);

  const edited = mutateProject(imported, (project) => {
    if (project.beam.kind === "moment") project.beam.d4SigmaDiameterXmm = 2.5;
  });
  assert.equal(edited.provenanceDetached, true);
  const editedBeam = edited.project.beam;
  assert.equal(editedBeam.kind === "moment" ? editedBeam.provenance : undefined, undefined);
});

/**
 * The provenance rule of the build before this stage, frozen.
 *
 * Copied from `packages/core/src/validation.ts` at 15aecb7aa6c8 - the head the
 * plan was written against - where the version was a single accepted literal.
 * No old checkout is needed, because this fixture IS the old behaviour; it is
 * deliberately narrow, since that version literal is the whole difference the
 * migration turns on.
 */
function legacyProvenanceErrors(provenance: Record<string, unknown>): string[] {
  const errors: string[] = [];
  if (provenance.schemaVersion !== "1") errors.push('provenance.schemaVersion must be "1"');
  return errors;
}

test("I-T5: the old check refuses the project part while the campaign objects of that same file stay readable", () => {
  const fixture = makeRecoveredFixture();
  const parsed = parseProjectJson(fixture.json);
  assert.equal(parsed.ok, true, parsed.ok ? "" : parsed.errors.join("; "));
  if (!parsed.ok) return;

  // The frozen check still accepts what it was built for.
  const exampleBeam = fixture.example.beam;
  assert.equal(exampleBeam.kind, "moment");
  if (exampleBeam.kind !== "moment") return;
  assert.deepEqual(legacyProvenanceErrors(exampleBeam.provenance as unknown as Record<string, unknown>), []);

  // Result one: the project part of the new file is refused.
  const refusal = legacyProvenanceErrors(recoveredProvenanceOf(parsed.value));
  assert.deepEqual(refusal, ['provenance.schemaVersion must be "1"']);

  // Result two, a different statement: the ordinary campaign objects of that
  // very file are still read by the same build. They are the archive entries a
  // bundle carries as fit.json and ensemble.json.
  const measured = parsed.value.measuredSource as { campaign: unknown; ensemble: unknown };
  const fit = validateBundleFit(measured.campaign, "fit.json");
  const ensemble = validateBundleEnsemble(measured.ensemble, "ensemble.json");
  assert.equal(fit.fingerprint, fixture.fitFingerprint);
  assert.ok(ensemble.digest.length > 0);

  // The interface reports the two results apart: the campaign note never
  // speaks for the project part, and every project error is labelled as one.
  for (const lang of ["en", "de"] as const) {
    const T = strings(lang);
    const outcome = mainImport.bundleImportOutcome(T, refusal);
    assert.deepEqual(outcome.errs, [`${T.projectJson}: provenance.schemaVersion must be "1"`]);
    assert.equal(outcome.campaignNote, T.causticBundleImported);
    assert.ok(!outcome.campaignNote.includes(T.projectJson));
    assert.ok(!outcome.campaignNote.includes(refusal[0]));
  }
  assert.notEqual(strings("de").projectJson, strings("en").projectJson);

  // And the new parser takes the whole file over, section included.
  const imported = mainImport.importedProjectState(parsed.value);
  assert.deepEqual(imported.sourceRecovery, fixture.sourceRecovery);
  assert.deepEqual(imported.measuredSource, parsed.value.measuredSource);
  assert.notEqual(causticHandoffIdentity(imported), null);
});

// Integration I2a — the identity a handoff is recognised by, the section
// validation that guards a recovered provenance at the import door, and the
// coupling rule the workbench derives from both.
//
// What each test proves:
//
//   I2a-T1  Two back-calculations of ONE campaign share the fit fingerprint and
//           still differ in the handoff identity: the identity must carry the
//           recovery digest. The collapsed detector ("fit fingerprint only") is
//           built from the very same two identities and reported as
//           "nothing new", so the test states the old blindness and turns red
//           against it instead of merely describing the new rule.
//   I2a-T2  A new, verified handoff stays coupled through `mutateProject`,
//           although the second source is a numerically different beam and the
//           old coupling is replaced by the new one.
//   I2a-T3  A manual second-moment width edit detaches the provenance, while a
//           no-op mutation of the SAME project keeps it: the detachment comes
//           from the typed number, not from the mutation path.
//   I2a-T4  An active `plane: "recovered"` provenance whose section stopped
//           validating is an import error with a named path — never a silent
//           free source. The unmodified core parser accepts the very same file,
//           which is the control that makes the refusal attributable to I2a.
//           The object entry is as strict as the JSON entry: the same content
//           handed over as an object is refused by name as well.
//   I2a-T5  Outer success and inner refusal are distinguishable: a headless job
//           comes back successful and still carries the disagreement, and a
//           nominal-only diagnosis answers that this source is not releasable.
//   I2a-T6  The caustic package barrel really carries the recovery surface: the
//           exports are the implementations, not look-alike copies reached by
//           file path.
//
// Stage 5b: the validator no longer believes a stored outcome, it recalculates
// it from the archived inputs and compares every member. Every record below is
// therefore a REAL one, taken from the runs of `recovery-section-fixture.ts`:
// the example campaign, a thin-lens train, the measured ensemble the fixture
// archives, the nominal back-calculation, the axis-model gate over the
// archive's own evidence, the ensemble run with the production gates and the
// factory. A hand-built outcome - a 2 mm width, four invented draws - is not a
// record any more, and two records that have to DIFFER are two real runs,
// never an edited number. All lengths are in millimetres.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { mutateProject } from "../../apps/web/src/state.ts";
import {
  causticHandoffIdentity,
  causticHandoffIdentityChanged,
  parseProjectJson as parseProjectJsonApi,
  runHeadlessJob,
  runModeForgeProject,
} from "../../packages/api/src/index.ts";
import {
  parseProjectJson as parseProjectJsonCore,
  serializeProject,
  type ModeForgeProject,
} from "../../packages/core/src/index.ts";
import {
  assessRecoveryAxisModel,
  createRecoveredMomentBeam,
  measurementTrainFingerprint,
  recoveryDigestOf,
  validateSourceRecovery,
  type MeasurementTrain,
  type MomentBeam,
  type SourceRecoveryProjectSection,
  type StoredRecoveryCalculated,
} from "../../packages/caustic/src/index.ts";
// The same implementations, reached by file path. Only I2a-T6 uses these: the
// barrel has to hand out THIS binding.
import { createRecoveredMomentBeam as directCreateRecoveredMomentBeam } from "../../packages/caustic/src/recovered-source.ts";
import {
  recoveryDigestOf as directRecoveryDigestOf,
  validateSourceRecovery as directValidateSourceRecovery,
} from "../../packages/caustic/src/recovery-project.ts";
import { evidenceFor, recoveryEvidenceSample, type ArchivedMeasuredSource } from "./recovery-evidence-fixture.ts";
import {
  recoverySectionSample,
  referenceTrainBody,
  restampRecovery,
  SECTION_FIXTURE_CREATED_AT,
  type RecoverySectionSample,
} from "./recovery-section-fixture.ts";

const EXAMPLE_PATH = join(process.cwd(), "examples/measured-source.modeforge.json");

/**
 * Relative tolerance of the hand-edited width.
 *
 * The edit is a single multiplication on the very double that was read back, so
 * only that one rounding step is in play. 1e-9 is far above it and far below any
 * width a different fixture would produce.
 */
const EDITED_WIDTH_RTOL = 1e-9;

function loadExample(): ModeForgeProject {
  const parsed = parseProjectJsonApi(readFileSync(EXAMPLE_PATH, "utf8"));
  assert.equal(parsed.ok, true, parsed.ok ? "" : parsed.errors.join("; "));
  if (!parsed.ok) throw new Error("the measured-source example failed to parse");
  return parsed.value;
}

/** A real record: its measurement archive, its section and the factory's beam where it released one. */
type RecoveryFixture = {
  measuredSource: ArchivedMeasuredSource;
  section: SourceRecoveryProjectSection;
  beam: MomentBeam | null;
  calculated: StoredRecoveryCalculated;
  recoveryDigest: string;
};

function calculatedOf(section: SourceRecoveryProjectSection): StoredRecoveryCalculated {
  const recovered = section.recovered;
  if (recovered === null || recovered.status !== "calculated") {
    throw new Error("the fixture record must carry a calculated outcome");
  }
  return recovered;
}

function fixtureOf(sample: Pick<RecoverySectionSample, "measuredSource" | "section" | "beam">): RecoveryFixture {
  const calculated = calculatedOf(sample.section);
  return {
    measuredSource: sample.measuredSource,
    section: sample.section,
    beam: sample.beam,
    calculated,
    recoveryDigest: calculated.recoveryDigest,
  };
}

/** The reference record: a thin lens of f = 50 mm, 100 mm from the source, every uncertainty fixed. */
function referenceRecovery(): RecoveryFixture {
  return fixtureOf(recoverySectionSample());
}

/**
 * A second back-calculation of the SAME campaign through a longer focal
 * length: the same archive and fit, another train, a numerically different
 * source beam.
 */
function longerFocalRecovery(): RecoveryFixture {
  const { fit } = recoverySectionSample();
  const train = {
    ...referenceTrainBody(fit),
    optic: { kind: "thin-lens", focalLengthMm: 60, apertureRadiusMm: 25 },
  } as Omit<MeasurementTrain, "fingerprint">;
  return fixtureOf(recoverySectionSample({ train }));
}

/**
 * The reference record over the archived evidence declared WITHOUT the two
 * identities an evidence body may state (campaign and fit) - the honest shape
 * of an archive that never declared them.
 *
 * The frames, the nominal groups and the product are the archive's own, so
 * the gate reaches the same verdict; the evidence digest moves, and with it
 * the recovery digest. Train, draws and every column are the reference
 * record's, so the two records share every identity field but the recovery
 * digest. Nothing is edited by hand: the gate forms the verdict and its digest,
 * the package recipe re-stamps the recovery digest, the factory builds the beam
 * from the recalculated nominal beam, and the validator has to accept the
 * result - otherwise this would be a forged record and not a second one.
 */
function undeclaredEvidenceRecovery(): RecoveryFixture {
  const base = recoverySectionSample();
  const archive = recoveryEvidenceSample();
  const evidence = evidenceFor(archive.frameGroups, archive.nominalGroups, { source: base.model.evidence.source });
  assert.notEqual(evidence.evidenceDigest, base.model.evidenceDigest, "the undeclared body has to be another evidence body");
  const verdict = assessRecoveryAxisModel({ fit: base.fit, evidence, axesDeclared: base.model.axes });
  const sectionWithoutBeam = structuredClone(base.sectionWithoutBeam);
  sectionWithoutBeam.model = {
    ...sectionWithoutBeam.model,
    evidence,
    status: verdict.status,
    reasons: [...verdict.reasons],
    evidenceDigest: verdict.evidenceDigest,
  };
  restampRecovery(sectionWithoutBeam);
  const built = createRecoveredMomentBeam({
    measuredSource: base.measuredSource,
    section: sectionWithoutBeam,
    options: { createdAt: SECTION_FIXTURE_CREATED_AT },
  });
  assert.ok(built.ok, built.ok ? "" : `the undeclared record has to release its source: ${built.reasons.join(", ")}`);
  const section: SourceRecoveryProjectSection = {
    ...sectionWithoutBeam,
    recovered: { ...calculatedOf(sectionWithoutBeam), beam: built.beam },
  };
  const validated = validateSourceRecovery(section, base.measuredSource);
  assert.ok(validated.ok, validated.ok ? "" : `the undeclared record has to be a valid one: ${validated.errors.join("; ")}`);
  return fixtureOf({ measuredSource: base.measuredSource, section, beam: built.beam });
}

/**
 * A real nominal-only diagnosis whose conditioning blocks the source.
 *
 * A stated focal-length uncertainty of 20 % blocks the conditioning, and the
 * joint declaration gives the fixed source distance a spread, which the
 * ensemble run refuses by name. The nominal numbers stand, `uncertainty` is
 * null and no beam is released.
 */
function unreleasableRecovery(): RecoveryFixture {
  const { fit } = recoverySectionSample();
  const train = {
    ...referenceTrainBody(fit),
    uncertainty: {
      sourceToEntry: { kind: "fixed" },
      entryZ: { kind: "fixed" },
      focalLength: { kind: "normal", sigma: 10 },
    },
  } as Omit<MeasurementTrain, "fingerprint">;
  return fixtureOf(
    recoverySectionSample({
      train,
      sampling: {
        schemaVersion: "1",
        geometryDependence: "joint-normal",
        covarianceMm2: [
          [1, 0, 0],
          [0, 0, 0],
          [0, 0, 0],
        ],
        measurementIndependenceConfirmed: true,
      },
    }),
  );
}

function releasableBeam(fixture: RecoveryFixture): MomentBeam {
  if (fixture.beam === null) throw new Error("this fixture was built as a non-releasable diagnosis");
  return fixture.beam;
}

/** The example project with the record's archive, section and source beam in place of its own. */
function makeRecoveredProject(fixture: RecoveryFixture): ModeForgeProject {
  const project = loadExample();
  project.beam = releasableBeam(fixture) as unknown as ModeForgeProject["beam"];
  project.measuredSource = fixture.measuredSource;
  project.sourceRecovery = fixture.section;
  return project;
}

/**
 * Reads the recovered version-2 provenance off a project beam.
 *
 * The access goes through a structural view, exactly like the API does: these
 * tests are about the behaviour on a project, not about the shape of the core
 * provenance union.
 */
function recoveredProvenance(project: ModeForgeProject): Record<string, unknown> {
  const beam = project.beam as unknown as { kind: string; provenance?: Record<string, unknown> };
  if (beam.kind !== "moment") throw new Error("the fixture beam must be a moment beam");
  const provenance = beam.provenance;
  if (provenance === undefined || provenance.schemaVersion !== "2" || provenance.plane !== "recovered") {
    throw new Error("the fixture beam must carry recovered version-2 provenance");
  }
  return provenance;
}

function handoffRecoveryDigest(project: ModeForgeProject): string {
  const digest = recoveredProvenance(project).recoveryDigest;
  if (typeof digest !== "string") throw new Error("the recovered provenance must carry a recovery digest");
  return digest;
}

function secondMomentWidth(project: ModeForgeProject): number {
  return (project.beam as unknown as { d4SigmaDiameterXmm: number }).d4SigmaDiameterXmm;
}

function beamHasProvenance(project: ModeForgeProject): boolean {
  return (project.beam as unknown as { provenance?: unknown }).provenance !== undefined;
}

test("I2a-T1: two recoveries of one campaign differ in the handoff identity although the fit fingerprint is blind", () => {
  const previous = makeRecoveredProject(referenceRecovery());
  const next = makeRecoveredProject(undeclaredEvidenceRecovery());

  const previousIdentity = causticHandoffIdentity(previous);
  const nextIdentity = causticHandoffIdentity(next);
  assert.ok(previousIdentity !== null, "a verified recovered project must answer with an identity");
  assert.ok(nextIdentity !== null, "a verified recovered project must answer with an identity");
  if (previousIdentity === null || nextIdentity === null) return;

  assert.equal(previousIdentity.provenanceVersion, "2");
  assert.equal(previousIdentity.plane, "recovered");

  // The blind field: both recoveries belong to the same campaign fit, which is
  // the only thing the old detector compared. Stated explicitly, because this
  // equality is the whole reason the test exists.
  assert.equal(previousIdentity.fitFingerprint, nextIdentity.fitFingerprint);

  // Every other identity field is shared as well, so the difference below
  // cannot come from a fingerprint that happens to move along.
  const { recoveryDigest: previousRecoveryDigest, ...previousRest } = previousIdentity;
  const { recoveryDigest: nextRecoveryDigest, ...nextRest } = nextIdentity;
  assert.deepEqual(previousRest, nextRest);

  // The recovery digest is the field that differs: the second back-calculation
  // is a different handoff and has to be read as one.
  assert.notEqual(previousRecoveryDigest, null);
  assert.notEqual(nextRecoveryDigest, null);
  assert.notEqual(previousRecoveryDigest, nextRecoveryDigest);
  assert.equal(causticHandoffIdentityChanged(previousIdentity, nextIdentity), true);

  // The collapsed detector ("fit fingerprint only"), built from these very
  // identities, reports "nothing new" on the same two inputs. Reversing the
  // identity to that rule would therefore collide the two different recoveries
  // into one coupling - the defect this integration removed - and the
  // assertions above would have to fail.
  const collapsedPrevious = { ...previousIdentity, trainFingerprint: null, recoveryDigest: null };
  const collapsedNext = { ...nextIdentity, trainFingerprint: null, recoveryDigest: null };
  assert.equal(causticHandoffIdentityChanged(collapsedPrevious, collapsedNext), false);

  // Negative control: an identity compared with itself is not a change, so the
  // assertion above cannot pass because "everything is always a change".
  assert.equal(causticHandoffIdentityChanged(previousIdentity, previousIdentity), false);
});

test("I2a-T2: a new verified handoff keeps the provenance coupled through mutateProject", () => {
  const previousFixture = referenceRecovery();
  const nextFixture = longerFocalRecovery();
  assert.notEqual(previousFixture.recoveryDigest, nextFixture.recoveryDigest);

  const previous = makeRecoveredProject(previousFixture);
  const nextBeam = releasableBeam(nextFixture);
  assert.notEqual(nextBeam.d4SigmaDiameterXmm, secondMomentWidth(previous), "the second source has to be a different beam");

  const outcome = mutateProject(previous, (project) => {
    project.beam = nextBeam as unknown as ModeForgeProject["beam"];
    project.sourceRecovery = nextFixture.section;
  });

  assert.equal(outcome.provenanceDetached, false);
  // The coupled source really is the NEW one; the old coupling is not kept.
  // Tolerance zero: the width is the very double the factory built, and the
  // mutation carries it through a JSON clone, which keeps a double bit for bit.
  assert.equal(secondMomentWidth(outcome.project), nextBeam.d4SigmaDiameterXmm);
  assert.equal(handoffRecoveryDigest(outcome.project), nextFixture.recoveryDigest);
  const identity = causticHandoffIdentity(outcome.project);
  assert.ok(identity !== null);
  assert.equal(identity?.recoveryDigest, nextFixture.recoveryDigest);
});

test("I2a-T3: a manual second-moment width edit detaches the provenance, a no-op mutation does not", () => {
  const fixture = referenceRecovery();
  const previous = makeRecoveredProject(fixture);
  const previousWidth = secondMomentWidth(previous);
  const previousIdentity = causticHandoffIdentity(previous);
  assert.ok(previousIdentity !== null);

  // Control on the SAME project and the same handoff: the mutation path alone
  // does not touch the provenance. Whatever the edit below detaches must come
  // from the edited number.
  const untouched = mutateProject(previous, () => {});
  assert.equal(untouched.provenanceDetached, false);
  assert.equal(beamHasProvenance(untouched.project), true);
  const untouchedIdentity = causticHandoffIdentity(untouched.project);
  assert.ok(untouchedIdentity !== null);
  assert.equal(untouchedIdentity?.recoveryDigest, previousIdentity.recoveryDigest);

  const editedBeam = JSON.parse(JSON.stringify(previous.beam)) as { d4SigmaDiameterXmm: number };
  editedBeam.d4SigmaDiameterXmm = previousWidth * 1.5;

  const outcome = mutateProject(previous, (project) => {
    project.beam = editedBeam as unknown as ModeForgeProject["beam"];
  });

  assert.equal(outcome.provenanceDetached, true);
  assert.equal(beamHasProvenance(outcome.project), false);
  // No coupling survives, and no new one is claimed in its place.
  assert.equal(causticHandoffIdentity(outcome.project), null);
  const editedWidth = secondMomentWidth(outcome.project);
  assert.ok(Math.abs(editedWidth - previousWidth * 1.5) <= EDITED_WIDTH_RTOL * previousWidth * 1.5);
  // The archival section travelled along unchanged: the detach is a statement
  // about the beam, not a forgotten recovery.
  assert.equal(recoveredProvenance(previous).recoveryDigest, fixture.recoveryDigest);
});

test("I2a-T4: an active recovered plane whose section stopped validating is an import error, not a free source", () => {
  const fixture = referenceRecovery();
  const valid = makeRecoveredProject(fixture);

  // Control 1: the fixture itself passes the door. Without this the refusals
  // below could just be a broken fixture.
  const validParsed = parseProjectJsonApi(serializeProject(valid));
  assert.equal(validParsed.ok, true, validParsed.ok ? "" : validParsed.errors.join("; "));

  // Tamper inside the section only: the evidence body no longer hashes to its
  // stamps. The measured archive is untouched.
  const tampered = JSON.parse(serializeProject(valid)) as Record<string, unknown>;
  const tamperedSection = tampered.sourceRecovery as {
    model: { evidence: { aggregationOptions: Record<string, unknown> } };
  };
  tamperedSection.model.evidence.aggregationOptions = { seed: 1, nullDraws: 8 };
  const tamperedJson = JSON.stringify(tampered);

  // Control 2, and the reversal written into the test: the CORE parser knows
  // nothing about the recovery section, so it still accepts this file. If the
  // API's section validation were removed, the API answer would collapse onto
  // the core answer and the refusal below would turn red.
  const coreResult = parseProjectJsonCore(tamperedJson);
  assert.equal(coreResult.ok, true, coreResult.ok ? "" : coreResult.errors.join("; "));

  const apiResult = parseProjectJsonApi(tamperedJson);
  assert.equal(apiResult.ok, false);
  if (apiResult.ok) return;
  assert.ok(
    apiResult.errors.some(
      (error) => error.includes("sourceRecovery") && error.includes("evidenceDigest mismatch"),
    ),
    `expected a named section refusal, got: ${apiResult.errors.join(" | ")}`,
  );

  // The object entry is as strict as the JSON entry (Plan v4, 5b: the object
  // runner, the JSON runner and the headless dispatchers share the project
  // validation). The very same content handed over as an object is refused by
  // the object runner with the same named finding and is no coupled handoff,
  // while the untouched project runs and is one.
  const tamperedObject = JSON.parse(tamperedJson) as ModeForgeProject;
  assert.doesNotThrow(() => runModeForgeProject(valid));
  assert.throws(
    () => runModeForgeProject(tamperedObject),
    (error: unknown) =>
      error instanceof RangeError && error.message.includes("sourceRecovery") && error.message.includes("evidenceDigest mismatch"),
  );
  assert.notEqual(causticHandoffIdentity(valid), null);
  assert.equal(causticHandoffIdentity(tamperedObject), null);

  // The missing section keeps its own, named refusal: the recovered plane is
  // never rewritten into a free source by dropping the statement.
  const withoutSection = JSON.parse(serializeProject(valid)) as Record<string, unknown>;
  delete withoutSection.sourceRecovery;
  const missingResult = parseProjectJsonApi(JSON.stringify(withoutSection));
  assert.equal(missingResult.ok, false);
  if (missingResult.ok) return;
  assert.ok(
    missingResult.errors.some((error) =>
      error.includes("sourceRecovery is required when beam provenance plane is recovered"),
    ),
    `expected the missing-section refusal, got: ${missingResult.errors.join(" | ")}`,
  );
});

test("I2a-T5: an outer job success and an inner source refusal are distinguishable", () => {
  const fixture = referenceRecovery();
  const campaign = fixture.measuredSource.campaign;

  // Outer success with a disagreement inside: the train is structurally sound
  // (with its own fingerprint re-stamped, or the body check fires first), but it
  // does not belong to this campaign.
  const mismatchedTrain = JSON.parse(JSON.stringify(fixture.section.train)) as MeasurementTrain;
  mismatchedTrain.wavelengthUm = campaign.wavelengthUm + 0.1;
  mismatchedTrain.fingerprint = measurementTrainFingerprint(mismatchedTrain);

  const job = runHeadlessJob({
    kind: "measurement-train-validate",
    input: { train: mismatchedTrain, fit: campaign },
  });
  assert.equal(job.ok, true, job.ok ? "" : job.errors.join("; "));
  if (!job.ok) return;
  assert.equal(job.value.kind, "measurement-train-validate");
  if (job.value.kind !== "measurement-train-validate") return;
  assert.equal(job.value.result.errors.length > 0, true);
  assert.ok(
    job.value.result.errors.some((error) => error.includes("wavelength")),
    `expected a wavelength disagreement, got: ${job.value.result.errors.join(" | ")}`,
  );

  // Inner refusal: a nominal-only diagnosis answers with its own reasons and
  // produces no source, although the surrounding job shape is intact.
  const unreleasable = unreleasableRecovery();
  const source = createRecoveredMomentBeam({ measuredSource: unreleasable.measuredSource, section: unreleasable.section });
  assert.equal(source.ok, false);
  if (source.ok) return;
  assert.ok(source.reasons.includes("conditioning-blocked"), source.reasons.join(", "));
  assert.equal(unreleasable.calculated.uncertainty, null);
  assert.equal(unreleasable.calculated.beam, null);
  assert.equal(unreleasable.calculated.nominal.conditioning.adoptableAsSource, false);
});

test("I2a-T6: the caustic package barrel really carries the recovery surface", () => {
  // A forgotten export would have failed the type check; a look-alike copy or a
  // shadowing redeclaration would not. Identity is the honest check.
  assert.equal(createRecoveredMomentBeam, directCreateRecoveredMomentBeam);
  assert.equal(validateSourceRecovery, directValidateSourceRecovery);
  assert.equal(recoveryDigestOf, directRecoveryDigestOf);

  // And the barrel export is live, not merely present: it validates the very
  // section the fixture recalculates.
  const fixture = referenceRecovery();
  const validated = validateSourceRecovery(fixture.section, fixture.measuredSource);
  assert.equal(validated.ok, true, validated.ok ? "" : validated.errors.join("; "));
});

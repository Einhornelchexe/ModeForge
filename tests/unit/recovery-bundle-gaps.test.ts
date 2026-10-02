import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import {
  checkRecoveredBeamBinding,
  createMeasuredMomentBeam,
  createRecoveredMomentBeam,
  createTrainBundleEntry,
  interpretCausticBundle,
  measurementTrainFingerprint,
  parseProjectJson,
  readCausticBundle,
  serializeProject,
  validateSourceRecovery,
  writeCausticBundle,
  type InterpretCausticBundleResult,
  type MeasuredSourceProjectSection,
  type MeasurementTrain,
  type ModeForgeProject,
} from "../../packages/api/src/index.ts";
import type { BundleFileInput } from "../../packages/caustic/src/bundle.ts";
import { ensembleDigestOf } from "../../packages/caustic/src/ensemble.ts";
import {
  MEASURED_GENERATION_RECIPE_V2,
  type SourceRecoveryProjectSection,
} from "../../packages/caustic/src/recovery-contracts.ts";
import { recoverySectionSample, restampRecovery } from "./recovery-section-fixture.ts";

// ----------------------------------------------------------------------------
// The four gaps the stage-4 review executed against the bundle interpreter,
// each pinned by the reviewer's own reproduction:
//
//  1. A measurement archive the source factory refuses was replaced by
//     whatever beam the project carried - a different laser at half the
//     wavelength, offered as "the source at the measurement plane".
//  2. The file path activated a recovery record the project parser had never
//     looked at, because the parser only examines one that is already active.
//  3. The campaign mode returned a project and a measurement train that
//     contradicted each other, and skipped broken members without a word.
//  4. The saved optical power was dropped while rebuilding the measured beam.
//
// Every assertion below reads what an operator would receive: the status, the
// named reasons, and the numbers on the beam. None of them reads source text.
// ----------------------------------------------------------------------------

const EXAMPLE_PROJECT_PATH = join(process.cwd(), "examples/measured-source.modeforge.json");
const enc = (text: string): Uint8Array => new TextEncoder().encode(text);

/**
 * Tolerance for a number that was COPIED rather than computed.
 *
 * Nothing between the back-calculation and the reopened file does arithmetic
 * on these doubles: the record stores them, `JSON.stringify`/`JSON.parse`
 * round-trips a double through its shortest representation bit for bit, and
 * the interpreter hands the same value on. Any difference at all would be an
 * edit, so a tolerance would buy nothing but room to hide one.
 */
const COPIED_VALUE_TOLERANCE = 0;

const SOURCE_BEAM_FIELDS = [
  "wavelengthUm",
  "d4SigmaDiameterXmm",
  "d4SigmaDiameterYmm",
  "waistPositionXmm",
  "waistPositionYmm",
  "m2x",
  "m2y",
] as const;

function reasonsOf(interpreted: InterpretCausticBundleResult): string[] {
  return interpreted.status === "refused" || interpreted.status === "measured-offer"
    ? [...interpreted.reasons]
    : [];
}

/** The beam a caller would receive, or null where the result carries none. */
function beamOf(interpreted: InterpretCausticBundleResult): Record<string, unknown> | null {
  return interpreted.status === "source-ready" || interpreted.status === "measured-offer"
    ? (interpreted.beam as unknown as Record<string, unknown>)
    : null;
}

async function interpretBundle(
  files: BundleFileInput[],
  mode: "beamline-source" | "caustic-tab",
): Promise<InterpretCausticBundleResult> {
  const written = writeCausticBundle(files);
  const opened = await readCausticBundle(written.bytes);
  return interpretCausticBundle({
    opened,
    mode,
    parseProject: (json: unknown) => parseProjectJson(typeof json === "string" ? json : JSON.stringify(json)),
  });
}

function projectEntry(project: unknown): BundleFileInput {
  return { path: "project.json", data: enc(serializeProject(project as ModeForgeProject)), role: "project" };
}

// ----------------------------------------------------------------------------
// The archived campaign of the shipped example, and a released recovery record
// out of the package's own runs of it - a record the software itself would
// write, and one the file path recalculates before it reads a word of it.
// ----------------------------------------------------------------------------

function exampleArchive(): { project: ModeForgeProject; archive: MeasuredSourceProjectSection } {
  const parsed = parseProjectJson(readFileSync(EXAMPLE_PROJECT_PATH, "utf8"));
  assert.ok(parsed.ok, parsed.ok ? "" : `the example project has to parse: ${parsed.errors.join("; ")}`);
  const stored = parsed.value.measuredSource as MeasuredSourceProjectSection;
  // The stored archive predates the generation recipe and a released recovery
  // needs one. Stating it moves no column digest, which is proven rather than
  // assumed: the recipe is metadata, the digest covers the drawn columns.
  const ensemble = { ...stored.ensemble, generationRecipe: MEASURED_GENERATION_RECIPE_V2 };
  assert.equal(ensembleDigestOf(ensemble), stored.ensemble.digest, "stating the recipe must not move the moment digest");
  return { project: parsed.value, archive: { schemaVersion: "1", ensemble, campaign: stored.campaign } };
}

function operatorTrain(archive: MeasuredSourceProjectSection, focalLengthMm: number): MeasurementTrain {
  const body = {
    schemaVersion: "1",
    wavelengthUm: archive.campaign.wavelengthUm,
    campaignZRefMm: archive.campaign.zRefMm,
    optic: { kind: "thin-lens", focalLengthMm, apertureRadiusMm: 25 },
    sourceToEntryMm: 100,
    entryZmm: 0,
    uncertainty: { sourceToEntry: { kind: "fixed" }, entryZ: { kind: "fixed" }, focalLength: { kind: "fixed" } },
    fingerprint: "",
  } as unknown as MeasurementTrain;
  return { ...body, fingerprint: measurementTrainFingerprint(body) };
}

type ReleasedRecord = {
  archive: MeasuredSourceProjectSection;
  train: MeasurementTrain;
  section: SourceRecoveryProjectSection;
  /** The project as it is saved: measured beam active, record alongside it. */
  project: ModeForgeProject;
};

/**
 * A released recovery record out of the package's own runs.
 *
 * The record is a real run of the shipped campaign through the operator's train
 * (`tests/unit/recovery-section-fixture.ts`): back-calculation, ensemble run
 * with the production gates, recorded verdicts. The beam is built by the
 * factory from the section before it had one (stage 5b), with the operator's
 * power and creation time. The record is handed to `validateSourceRecovery`
 * here as well, so the fixture cannot silently decay into an invalid one and
 * make a later refusal look like the fix working.
 */
function releasedRecord(options: { focalLengthMm?: number; powerW?: number } = {}): ReleasedRecord {
  const { project, archive: exampleSource } = exampleArchive();
  const sample = recoverySectionSample({ train: operatorTrain(exampleSource, options.focalLengthMm ?? 50) });
  const archive = sample.measuredSource as MeasuredSourceProjectSection;
  const train = sample.train;
  assert.equal(sample.run.status, "calculated");
  if (sample.run.status === "calculated") {
    assert.equal(sample.run.eligibility.allowed, true, `a released run is the premise: ${sample.run.eligibility.reasons.join(", ")}`);
  }

  const built = createRecoveredMomentBeam({
    measuredSource: archive,
    section: sample.sectionWithoutBeam,
    options: {
      ...(options.powerW !== undefined ? { powerW: options.powerW } : {}),
      createdAt: "2026-09-22T00:00:00.000Z",
    },
  });
  assert.ok(built.ok, built.ok ? "" : `the recovered beam factory has to release: ${built.reasons.join(", ")}`);
  if (!built.ok) throw new Error("unreachable");

  const section = {
    ...sample.sectionWithoutBeam,
    recovered: { ...(sample.sectionWithoutBeam.recovered as object), beam: built.beam },
  } as unknown as SourceRecoveryProjectSection;
  const verified = validateSourceRecovery(section, archive);
  assert.ok(verified.ok, verified.ok ? "" : `the fixture record has to be valid: ${verified.errors.join("; ")}`);

  // The saved file the reviewer used: the MEASURED beam stays active and the
  // recovery record sits next to it. The measured beam is the one the factory
  // hands off for this very archive, so the file names one ensemble only.
  const measuredBeam = createMeasuredMomentBeam(archive.campaign, {
    ensemble: archive.ensemble,
    createdAt: "2026-09-22T00:00:00.000Z",
  });
  const saved = { ...project, beam: measuredBeam, measuredSource: archive, sourceRecovery: section } as unknown as ModeForgeProject;
  return { archive, train, section, project: saved };
}

function deepCopy<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

// ----------------------------------------------------------------------------
// Finding 1 - a refused measurement archive is never replaced
// ----------------------------------------------------------------------------

test("a refused measurement archive is named and refused, not replaced by an unrelated project beam", async () => {
  const { archive } = exampleArchive();
  // The reviewer's reproduction: the archive is blocked at 1.064 um, and the
  // project carries an entirely different laser at half that wavelength with a
  // nine times wider waist. Offering the second one as "the source at the
  // measurement plane" was the whole of the finding.
  const blockedArchive = {
    ...archive,
    campaign: {
      ...archive.campaign,
      x: { ...archive.campaign.x, fitStatus: "blocked" },
      y: { ...archive.campaign.y, fitStatus: "blocked" },
    },
  };
  const project = {
    version: "0.1",
    beam: { kind: "gaussian", wavelengthUm: 0.532, waistRadiusMm: 9, waistPositionMm: 77 },
    beamline: [],
    measuredSource: blockedArchive,
  };

  const parsed = parseProjectJson(JSON.stringify(project));
  assert.ok(parsed.ok, parsed.ok ? "" : parsed.errors.join("; "));
  assert.equal(archive.campaign.wavelengthUm, 1.064, "the archive of this fixture is the 1.064 um campaign");

  const interpreted = await interpretBundle([projectEntry(project)], "beamline-source");

  assert.equal(interpreted.status, "refused");
  // A refusal carries no beam at all, so there is nothing a caller could adopt
  // by accident - and in particular not the 0.532 um beam.
  assert.equal(beamOf(interpreted), null);
  assert.equal(
    "beam" in interpreted,
    false,
    `the refusal must not carry a beam: ${JSON.stringify(interpreted).slice(0, 200)}`,
  );

  const reasons = reasonsOf(interpreted);
  assert.ok(
    reasons.includes("measurement-archive-refused"),
    `the refusal has to name the archive: ${reasons.join(", ")}`,
  );
  // The factory's own complaint travels along, so the operator learns WHY the
  // archive could not be handed off rather than only that it could not.
  assert.ok(
    reasons.some((reason) => reason.includes("blocked axis fit")),
    `the factory's complaint has to travel with the refusal: ${reasons.join(", ")}`,
  );
  assert.equal(
    reasons.includes("missing-train"),
    false,
    "a missing measurement train is no longer the only thing this file has to say",
  );
});

// ----------------------------------------------------------------------------
// Finding 2 - every activation path runs the same checks
// ----------------------------------------------------------------------------

test("an edited recovered width is refused on the file path, and the untouched record still passes with the same numbers", async () => {
  const released = releasedRecord({ powerW: 7.25 });

  // Counter-check first: the record as the software wrote it stays adoptable,
  // so the refusal below cannot be the fixture being broken to begin with.
  const clean = await interpretBundle(
    [createTrainBundleEntry(released.train), projectEntry(released.project)],
    "beamline-source",
  );
  assert.ok(clean.status === "source-ready", `the released record has to be source-ready, got ${clean.status}`);
  const cleanBeam = beamOf(clean);
  assert.notEqual(cleanBeam, null);
  const stored = (released.section.recovered as unknown as { beam: Record<string, unknown> }).beam;
  for (const field of SOURCE_BEAM_FIELDS) {
    assert.equal(
      Math.abs(Number(cleanBeam?.[field]) - Number(stored[field])),
      COPIED_VALUE_TOLERANCE,
      `${field} differs between the record and the loaded source`,
    );
  }

  // One field, exactly as the reviewer edited it: the recovered width is moved
  // by 1 mm while the nominal back-calculation keeps the width it computed.
  // Every digest in the file still reproduces, because no digest hashes a
  // beam number.
  const tamperedSection = deepCopy(released.section) as unknown as {
    recovered: { beam: Record<string, unknown>; nominal: { beam: Record<string, unknown> } };
  };
  const nominalWidthMm = Number(tamperedSection.recovered.nominal.beam.d4SigmaDiameterXmm);
  tamperedSection.recovered.beam.d4SigmaDiameterXmm = nominalWidthMm + 1;

  const tamperedProject = { ...released.project, sourceRecovery: tamperedSection } as unknown as ModeForgeProject;
  const tampered = await interpretBundle(
    [createTrainBundleEntry(released.train), projectEntry(tamperedProject)],
    "beamline-source",
  );

  assert.equal(tampered.status, "refused");
  assert.equal(beamOf(tampered), null, "a refused record hands over no edited source");
  const reasons = reasonsOf(tampered);
  assert.ok(
    reasons.includes("recovery-record-invalid"),
    `the refusal has to name the record: ${reasons.join(", ")}`,
  );
  assert.ok(
    reasons.some((reason) => reason.includes("d4SigmaDiameterXmm")),
    `the refusal has to name the field that moved: ${reasons.join(", ")}`,
  );

  // Stage 5b: the same width moved in the stored beam AND in the nominal
  // back-calculation it is copied from, the axis bodies following and the
  // recovery digest re-stamped - consistent in itself, and still refused
  // atomically, because the file path recalculates the record.
  const restamped = deepCopy(released.section);
  const recovered = restamped.recovered;
  assert.ok(recovered !== null && recovered.status === "calculated" && recovered.beam !== null);
  if (recovered === null || recovered.status !== "calculated" || recovered.beam === null) return;
  const nominalBeam = recovered.nominal.beam;
  assert.ok(nominalBeam.kind === "moment" && recovered.beam.kind === "moment");
  if (nominalBeam.kind !== "moment" || recovered.beam.kind !== "moment") return;
  for (const beam of [recovered.beam, nominalBeam]) {
    beam.d4SigmaDiameterXmm += 1;
    beam.d4SigmaDiameterYmm = (beam.d4SigmaDiameterYmm ?? beam.d4SigmaDiameterXmm) + 1;
  }
  recovered.nominal.x.w0Mm += 0.5;
  recovered.nominal.y.w0Mm += 0.5;
  recovered.nominal.x.d4SigmaDiameterMm += 1;
  recovered.nominal.y.d4SigmaDiameterMm += 1;
  restampRecovery(restamped);
  const restampedProject = { ...released.project, sourceRecovery: restamped } as unknown as ModeForgeProject;
  const recalculated = await interpretBundle(
    [createTrainBundleEntry(released.train), projectEntry(restampedProject)],
    "beamline-source",
  );
  assert.equal(recalculated.status, "refused");
  assert.equal(beamOf(recalculated), null, "a re-stamped miscalculated record hands over no source");
  const restampedReasons = reasonsOf(recalculated);
  assert.ok(
    restampedReasons.includes("recovery-record-invalid") && restampedReasons.includes("nominal-recovery-mismatch"),
    `the refusal has to name the record and the recalculation: ${restampedReasons.join(", ")}`,
  );
});

test("a recovered beam whose stamps no longer name its own record is refused by the beam binding", async () => {
  const released = releasedRecord();
  const storedBeam = (released.section.recovered as unknown as { beam: { provenance: Record<string, unknown> } }).beam;

  // Stage 5b: a stamp edited on the STORED beam is no longer an edit the
  // section validator accepts - it holds the stored provenance against the
  // identity it checked (Plan 5b, "gespeicherten und aktiven Strahl samt
  // Herkunft binden").
  const storedEdit = deepCopy(released.section) as unknown as {
    recovered: { beam: { provenance: Record<string, unknown> } };
  };
  storedEdit.recovered.beam.provenance.fitFingerprint = "f".repeat(64);
  const storedCheck = validateSourceRecovery(storedEdit, released.archive);
  assert.equal(storedCheck.ok, false, "a stored beam whose stamp names another fit passed the section validator");
  if (!storedCheck.ok) {
    assert.ok(storedCheck.errors.some((error) => error.includes("fitFingerprint")), storedCheck.errors.join("; "));
  }

  // The edit the SECTION validator accepts is the same stamp on the beam the
  // file DELIVERS: the fit fingerprint stamped on it no longer names the
  // campaign the record is anchored to. Only the beam binding reads both, which
  // is why it is asked separately rather than being assumed to be covered by
  // the section check.
  const delivered = deepCopy(storedBeam);
  delivered.provenance.fitFingerprint = "f".repeat(64);
  const sectionStillValid = validateSourceRecovery(released.section, released.archive);
  assert.equal(
    sectionStillValid.ok,
    true,
    `the premise of this test is that the section validator passes: ${sectionStillValid.ok ? "" : sectionStillValid.errors.join("; ")}`,
  );
  const bound = checkRecoveredBeamBinding(delivered, released.section, released.archive);
  assert.equal(bound.ok, false, "a delivered beam whose stamp names another fit stayed bound");
  if (!bound.ok) assert.deepEqual(bound.reasons, ["recovered-beam-not-bound"]);

  const project = { ...released.project, beam: delivered } as unknown as ModeForgeProject;
  const interpreted = await interpretBundle(
    [createTrainBundleEntry(released.train), projectEntry(project)],
    "beamline-source",
  );

  assert.equal(interpreted.status, "refused");
  assert.equal(beamOf(interpreted), null);
  const reasons = reasonsOf(interpreted);
  assert.ok(
    reasons.includes("recovered-beam-not-bound"),
    `the refusal has to name the binding: ${reasons.join(", ")}`,
  );
  assert.ok(
    reasons.some((reason) => reason.includes("fitFingerprint")),
    `the refusal has to name the stamp that no longer matches: ${reasons.join(", ")}`,
  );
});

// ----------------------------------------------------------------------------
// Finding 3 - both modes refuse atomically
// ----------------------------------------------------------------------------

test("two measurement trains that contradict each other are refused in both modes", async () => {
  const released = releasedRecord({ focalLengthMm: 50 });
  const { archive } = exampleArchive();
  // A second train that is valid in its own right - correctly re-stamped, so
  // the refusal cannot come from a broken fingerprint - and states a different
  // focal length than the one the project carries.
  const otherTrain = operatorTrain(archive, 75);
  assert.notEqual(otherTrain.fingerprint, released.train.fingerprint, "the two trains have to differ physically");

  const fitEntry: BundleFileInput = {
    path: "fit.json",
    data: enc(JSON.stringify(archive.campaign)),
    role: "fit",
  };
  const files = [createTrainBundleEntry(otherTrain), projectEntry(released.project), fitEntry];

  const asSource = await interpretBundle(files, "beamline-source");
  assert.equal(asSource.status, "refused");

  const asCampaign = await interpretBundle(files, "caustic-tab");
  assert.equal(asCampaign.status, "refused", "the campaign mode must not hand back two contradicting trains");
  assert.ok(
    reasonsOf(asCampaign).some((reason) => reason.includes("train.json")),
    `the refusal has to name the two copies: ${reasonsOf(asCampaign).join(", ")}`,
  );
  // Nothing is returned alongside the refusal, so no half-restored campaign
  // with one focal length and a project with another can reach the screen.
  assert.equal("project" in asCampaign, false);
  assert.equal("train" in asCampaign, false);
  assert.equal("campaignFit" in asCampaign, false);
});

test("a present but broken bundle member is named in the campaign mode instead of being skipped", async () => {
  const { archive } = exampleArchive();
  const fitEntry: BundleFileInput = {
    path: "fit.json",
    data: enc(JSON.stringify(archive.campaign)),
    role: "fit",
  };
  const brokenEnsemble: BundleFileInput = {
    path: "ensemble.json",
    data: enc('{"schemaVersion": "2", "digest": '),
    role: "ensemble",
  };

  const interpreted = await interpretBundle([fitEntry, brokenEnsemble], "caustic-tab");

  assert.equal(interpreted.status, "refused", "a broken member is a finding, not an absence");
  assert.ok(
    reasonsOf(interpreted).some((reason) => reason.includes("ensemble.json")),
    `the refusal has to name the broken member: ${reasonsOf(interpreted).join(", ")}`,
  );
  // The campaign is NOT handed back without its uncertainty archive, which was
  // the silent narrowing this refusal replaces.
  assert.equal("campaignFit" in interpreted, false);
  assert.equal("ensemble" in interpreted, false);

  // Without the broken member the very same campaign restores, so the refusal
  // is about the damage and not about the campaign.
  const intact = await interpretBundle([fitEntry], "caustic-tab");
  assert.equal(intact.status, "campaign");
});

// ----------------------------------------------------------------------------
// Finding 4 - the saved optical power survives the rebuild
// ----------------------------------------------------------------------------

test("the saved optical power reaches the measured-plane offer unchanged", async () => {
  const { project, archive } = exampleArchive();
  const saved = {
    ...project,
    beam: { ...(project.beam as unknown as Record<string, unknown>), powerW: 7.25 },
    measuredSource: archive,
  } as unknown as ModeForgeProject;

  const interpreted = await interpretBundle([projectEntry(saved)], "beamline-source");

  assert.ok(interpreted.status === "measured-offer", `an archive without a train is an offer, got ${interpreted.status}`);
  const beam = beamOf(interpreted);
  assert.notEqual(beam, null);
  // Exact: the power is stated by the operator and copied, never computed.
  assert.equal(
    Math.abs(Number(beam?.powerW) - 7.25),
    COPIED_VALUE_TOLERANCE,
    `the saved power has to arrive unchanged, got ${String(beam?.powerW)}`,
  );
  // It is the ARCHIVE that was rebuilt - the offer carries the campaign's own
  // second-moment width - and the power was carried across on top of it.
  assert.equal(beam?.kind, "moment");
  assert.notEqual(beam?.d4SigmaDiameterXmm, undefined);
});

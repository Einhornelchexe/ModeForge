import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import {
  dmath,
  parseProjectJson,
  serializeProject,
  type ModeForgeProject,
} from "../../packages/core/src/index.ts";
import { parseProjectJson as parseProjectJsonApi } from "../../packages/api/src/index.ts";
import {
  bytesToBase64,
  decodeEnsembleTuples,
  ensembleDigestOf,
} from "../../packages/caustic/src/ensemble.ts";
import { measurementTrainFingerprint } from "../../packages/caustic/src/train.ts";
import {
  clearSourceRecoveryMemo,
  recoveryDigestOf,
  recoveryEvidenceDigestOf,
  validateSourceRecovery,
} from "../../packages/caustic/src/recovery-project.ts";
import {
  MEASURED_GENERATION_RECIPE_V1,
  RECOVERY_CALCULATION_VERSION,
  RECOVERY_RECALCULATION_REQUIRED,
  RECOVERY_REPLAY_OUTCOME_MISMATCH,
  RECOVERY_REASON_MEASUREMENT_GENERATION_RECALCULATION_REQUIRED,
  type SourceRecoveryProjectSection,
  type StoredRecoveryCalculated,
  type StoredRecoveryRefused,
} from "../../packages/caustic/src/recovery-contracts.ts";
import { recoverSourceEnsemble } from "../../packages/caustic/src/recovery-ensemble.ts";
import { assessRecoveryAxisModel } from "../../packages/caustic/src/recovery-coupling.ts";
import { assessRecoveryAperture } from "../../packages/caustic/src/recovery-aperture.ts";
import {
  recoverySectionSample,
  referenceTrainBody,
  restampRecovery,
  type RecoverySectionSample,
} from "./recovery-section-fixture.ts";

// ----------------------------------------------------------------------------
// Source Recovery Project Section & Digest Validator (Stage 2 / Lane P, with
// the recalculation of stage 5b)
//
// Every record here comes out of the package's own runs
// (tests/unit/recovery-section-fixture.ts): the validator recalculates a stored
// outcome from the archived inputs, so an invented record - the 1 mm waist and
// four identical draws this file used to build by hand - cannot be a valid one.
//
// P-T1: a project with a recovered source and its provenance survives the file
//   round trip with provenance, source and section intact.
// P-T2: single-byte tampering of a recovered moment column or of a calibration
//   column, re-stamping a column digest without the recovery digest, and a
//   re-stamped digest over a stale identity reference are each refused.
// P-T3: forging `adoptableAsSource`, masking a nominal-only diagnosis as an
//   active source, a missing section under a recovered plane, a real refused
//   round trip, and self-contained evidence that is bound to the archived fit.
// P-5b: stored statuses and reasons reproduce, the section before the factory
//   is accepted, the success carries the recalculated release.
// ----------------------------------------------------------------------------

const examplePath = join(process.cwd(), "examples/measured-source.modeforge.json");

function float64Bytes(values: Float64Array): Uint8Array {
  const bytes = new Uint8Array(values.length * 8);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < values.length; i += 1) view.setFloat64(i * 8, values[i], true);
  return bytes;
}

function calculatedOf(section: SourceRecoveryProjectSection): StoredRecoveryCalculated {
  const recovered = section.recovered;
  if (recovered === null || recovered.status !== "calculated") throw new Error("expected a calculated outcome");
  return recovered;
}

/** A train whose clear aperture clips the beam: the nominal step refuses by name. */
function clippedSample(): RecoverySectionSample {
  const base = recoverySectionSample();
  return recoverySectionSample({
    train: { ...referenceTrainBody(base.fit), optic: { kind: "thin-lens", focalLengthMm: 50, apertureRadiusMm: 0.05 } },
  });
}

function exampleProject(): ModeForgeProject {
  const parsedExample = parseProjectJsonApi(readFileSync(examplePath, "utf8"));
  assert.equal(parsedExample.ok, true);
  if (!parsedExample.ok) throw new Error("failed to parse example");
  return parsedExample.value;
}

test("P-T1: a project with a recovered source and its provenance round trips without detachment", () => {
  const sample = recoverySectionSample();
  assert.ok(sample.beam !== null, sample.factoryReasons.join(", "));
  const recovered = calculatedOf(sample.section);

  const project: ModeForgeProject = {
    ...exampleProject(),
    beam: sample.beam,
    measuredSource: sample.measuredSource,
    sourceRecovery: sample.section,
  };

  const parsed = parseProjectJson(serializeProject(project));
  assert.equal(parsed.ok, true, parsed.ok ? "" : parsed.errors.join("; "));
  if (!parsed.ok) return;

  const beam = parsed.value.beam;
  assert.equal(beam.kind, "moment");
  if (beam.kind !== "moment" || sample.beam.kind !== "moment") return;

  // JSON round-trips a double bit for bit: the widths are the calculated ones.
  assert.equal(beam.d4SigmaDiameterXmm, sample.beam.d4SigmaDiameterXmm);
  assert.equal(beam.d4SigmaDiameterYmm, sample.beam.d4SigmaDiameterYmm);

  // The provenance survives although the recovered ensemble digest differs
  // from the measured one in the very same file.
  const prov = beam.provenance;
  assert.ok(prov !== undefined);
  assert.equal(prov.schemaVersion, "2");
  if (prov.schemaVersion !== "2" || prov.plane !== "recovered") return;
  assert.equal(prov.zRefMm, 0);
  assert.equal(prov.recoveryDigest, recovered.recoveryDigest);
  const measuredEnsembleDigest = (parsed.value.measuredSource as { ensemble: { digest: string } }).ensemble.digest;
  assert.notEqual(prov.ensembleDigest, measuredEnsembleDigest);

  const validatedSection = validateSourceRecovery(parsed.value.sourceRecovery, parsed.value.measuredSource);
  assert.equal(validatedSection.ok, true, validatedSection.ok ? "" : validatedSection.errors.join("; "));
});

test("P-T2: a single tampered byte of a recovered moment column is refused despite an unchanged digest", () => {
  const { measuredSource, section: original } = recoverySectionSample();
  const section = structuredClone(original);
  const tuples = calculatedOf(section).uncertainty!.ensemble.tuples;

  const text = tuples.w0xMm;
  tuples.w0xMm = (text[0] === "A" ? "B" : "A") + text.slice(1);

  const result = validateSourceRecovery(section, measuredSource);
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.ok(result.errors.some((err) => err.includes("uncertainty.ensemble.digest mismatch")), result.errors.join(" | "));
});

test("P-T2: a single tampered byte of a recovered calibration column is refused", () => {
  const { measuredSource, section: original } = recoverySectionSample();
  const section = structuredClone(original);
  const tuples = calculatedOf(section).uncertainty!.ensemble.tuples;

  const text = tuples.wavelengthUm!;
  tuples.wavelengthUm = (text[0] === "A" ? "B" : "A") + text.slice(1);

  const result = validateSourceRecovery(section, measuredSource);
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.ok(
    result.errors.some((err) => err.includes("uncertainty.ensemble.calibrationDigest mismatch")),
    result.errors.join(" | "),
  );
});

test("P-T2: re-stamping a column digest without the recovery digest is refused", () => {
  const { measuredSource, section: original } = recoverySectionSample();
  const section = structuredClone(original);
  const ens = calculatedOf(section).uncertainty!.ensemble;

  const columns = decodeEnsembleTuples(ens);
  const moved = columns.w0xMm.map((value) => value * 1.5);
  ens.tuples.w0xMm = bytesToBase64(float64Bytes(moved));
  ens.digest = ensembleDigestOf(ens);

  const result = validateSourceRecovery(section, measuredSource);
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.ok(
    result.errors.some((err) => err.includes("recoveryDigest mismatch") || err.includes("ensembleDigest mismatch")),
    result.errors.join(" | "),
  );
});

test("P-T2: a freshly stamped refused digest over a stale identity reference is refused", () => {
  const { measuredSource, section: original } = clippedSample();
  const section = structuredClone(original);
  const refused = section.recovered as StoredRecoveryRefused;
  assert.equal(refused.status, "refused");

  // The digest is stamped over the CURRENT section identity and stays right;
  // only the stored identity copy points at an earlier archive.
  refused.inputIdentity = { ...section.inputIdentity, measuredEnsembleDigest: "digest-of-an-earlier-archive" };
  restampRecovery(section);

  const result = validateSourceRecovery(section, measuredSource);
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.ok(
    result.errors.some((err) => err.includes("recovered.inputIdentity does not match sourceRecovery.inputIdentity")),
    result.errors.join(" | "),
  );
});

test("P-T3: forging adoptableAsSource on a blocked conditioning is refused", () => {
  const { measuredSource, section: original } = recoverySectionSample();
  const section = structuredClone(original);
  const recovered = calculatedOf(section);

  recovered.nominal.conditioning.stage = "blocked-as-source";
  recovered.nominal.conditioning.waistSpread = 0.25;
  recovered.nominal.conditioning.adoptableAsSource = true;

  const result = validateSourceRecovery(section, measuredSource);
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.ok(result.errors.some((err) => err.includes("adoptableAsSource is true")), result.errors.join(" | "));
});

test("P-T3: masking a nominal-only diagnosis as an active source beam is refused", () => {
  const { measuredSource, section: original } = recoverySectionSample();
  const section = structuredClone(original);
  calculatedOf(section).uncertainty = null;

  const result = validateSourceRecovery(section, measuredSource);
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.ok(
    result.errors.some((err) => err.includes("beam must be null when recovery is not adoptable as source")),
    result.errors.join(" | "),
  );
});

test("P-T3: an unresolved coupling verdict cannot carry an active source beam", () => {
  const { measuredSource, section: original } = recoverySectionSample();
  const section = structuredClone(original);
  section.model.status = "coupled";
  section.model.reasons = ["significant-cross-moments"];

  const result = validateSourceRecovery(section, measuredSource);
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.ok(
    result.errors.some((err) => err.includes("beam must be null when recovery is not adoptable as source")),
    result.errors.join(" | "),
  );
});

test("P-T3: a missing section under a recovered plane refuses the project load atomically", () => {
  const sample = recoverySectionSample();
  assert.ok(sample.beam !== null);

  const tamperedProject: ModeForgeProject = {
    ...exampleProject(),
    beam: sample.beam,
    measuredSource: sample.measuredSource,
    sourceRecovery: undefined,
  };

  const parsed = parseProjectJson(serializeProject(tamperedProject));
  assert.equal(parsed.ok, false);
  if (parsed.ok) return;
  assert.ok(
    parsed.errors.some((err) => err.includes("sourceRecovery is required when beam provenance plane is recovered")),
  );
});

test("P-T3: a real refused recovery round trips with its reproduced reason and a null beam", () => {
  const sample = clippedSample();
  const section = sample.section;
  const refused = section.recovered as StoredRecoveryRefused;
  // The clipping is the nominal step's own finding, not a stated one.
  assert.equal(refused.status, "refused");
  assert.deepEqual(refused.reasons, ["aperture-clipped"]);

  const validation = validateSourceRecovery(section, sample.measuredSource);
  assert.equal(validation.ok, true, validation.ok ? "" : validation.errors.join("; "));
  if (validation.ok) assert.deepEqual(validation.eligibility, { allowed: false, reasons: ["aperture-clipped"] });

  const project: ModeForgeProject = {
    ...exampleProject(),
    measuredSource: sample.measuredSource,
    sourceRecovery: section,
  };
  const parsed = parseProjectJson(serializeProject(project));
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  const loadedSection = parsed.value.sourceRecovery as SourceRecoveryProjectSection;
  assert.equal(loadedSection.recovered?.status, "refused");
  assert.equal(loadedSection.recovered?.beam, null);
  // The reason survives the file, so a reopened application still knows WHY.
  assert.deepEqual((loadedSection.recovered as StoredRecoveryRefused).reasons, ["aperture-clipped"]);
  // And the stand-alone file still validates without an open campaign.
  const revalidated = validateSourceRecovery(parsed.value.sourceRecovery, parsed.value.measuredSource);
  assert.equal(revalidated.ok, true, revalidated.ok ? "" : revalidated.errors.join("; "));
});

test("P-T3: tampering a stored frame cross moment breaks the evidence digest without an open campaign", () => {
  const { measuredSource, section: original } = recoverySectionSample();
  const section = structuredClone(original);

  // The cross moment of a REAL archived exposure is moved by 0.02 mm^2. The
  // digest is taken over the whole frame body, so the edit has to break it - and
  // with it the claim that this body still is the one the fit was made from.
  const frame = section.model.evidence.groups[0]!.frames[0]!;
  frame.lab.covXyMm2 += 0.02;

  const result = validateSourceRecovery(section, measuredSource);
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.ok(result.errors.some((err) => err.includes("model.evidence.evidenceDigest mismatch")));
});

test("P-T3: evidence that does not cover the groups the archived fit included is refused", () => {
  const sample = recoverySectionSample();
  const section = structuredClone(sample.section);

  // Drop one included group and add one the fit never used, then re-stamp both
  // digests so the body is internally consistent again. The foreign group is a
  // REAL plane of the same archive under a name the fit never included.
  const groups = section.model.evidence.groups;
  const dropped = groups[groups.length - 1]!.groupId;
  groups.pop();
  groups.push({ ...structuredClone(groups[0]!), groupId: "group-from-another-campaign" });
  section.model.evidence.evidenceDigest = recoveryEvidenceDigestOf(section.model.evidence);
  section.model.evidenceDigest = section.model.evidence.evidenceDigest;

  const result = validateSourceRecovery(section, sample.measuredSource);
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.ok(result.errors.some((err) => err.includes(`is missing included campaign groups: ${dropped}`)));
  assert.ok(
    result.errors.some((err) => err.includes("carries groups the fit did not include: group-from-another-campaign")),
  );
});

test("P2: a noted measurement train with recovered: null validates, and its model verdict is still recalculated", () => {
  const { measuredSource, section: original } = recoverySectionSample();
  const section = structuredClone(original);
  section.recovered = null;

  const result = validateSourceRecovery(section, measuredSource);
  assert.equal(result.ok, true, result.ok ? "" : result.errors.join("; "));
  if (result.ok) assert.equal(result.eligibility, null, "there is no outcome, so there is no release");

  // A verdict the evidence does not support is refused even without an outcome.
  const claimed = structuredClone(section);
  claimed.model.status = "undetermined";
  claimed.model.reasons = ["coupling-evidence-unavailable"];
  const refused = validateSourceRecovery(claimed, measuredSource);
  assert.equal(refused.ok, false);
  if (!refused.ok) assert.ok(refused.errors.some((err) => err.startsWith("model-recovery-mismatch: ")), refused.errors.join(" | "));
});

test("P2: a mismatching prescription checksum refuses validation", () => {
  const { measuredSource, section: original } = recoverySectionSample();
  const section = structuredClone(original);
  section.train.optic = {
    kind: "surface-stack",
    surfaces: [
      { radiusMm: 50, thicknessAfterMm: 5, refractiveIndexAfter: 1.5, apertureRadiusMm: 10 },
      { radiusMm: -50, thicknessAfterMm: 0, refractiveIndexAfter: 1, apertureRadiusMm: 10 },
    ],
    prescription: {
      format: "zmx",
      text: "SURF 1\nCURV 0.02",
      sha256: "0000000000000000000000000000000000000000000000000000000000000000",
    },
  };
  section.train.fingerprint = measurementTrainFingerprint(section.train);

  const result = validateSourceRecovery(section, measuredSource);
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.ok(result.errors.some((err) => err.includes("train.optic.prescription.sha256 does not match UTF-8 text")));
});

test("P2: a non-finite conditioning number is refused before it can be hashed", () => {
  const { measuredSource, section: original } = recoverySectionSample();
  const section = structuredClone(original);
  // A blocked diagnosis states null; NaN would still canonicalize to a token
  // and hash cleanly.
  calculatedOf(section).uncertainty!.conditioning.positionSpreadMm = Number.NaN;

  const result = validateSourceRecovery(section, measuredSource);
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.ok(
    result.errors.some((err) => err.includes("uncertainty.conditioning.positionSpreadMm must be a finite number")),
  );
});

test("P2: a train body edited behind its stamped fingerprint is refused", () => {
  const { measuredSource, section: original } = recoverySectionSample();
  const section = structuredClone(original);
  section.train.sourceToEntryMm = 140;

  const result = validateSourceRecovery(section, measuredSource);
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.ok(result.errors.some((err) => err.includes("train.fingerprint does not match the train body")));
});

// ----------------------------------------------------------------------------
// P-5b: statuses and reasons reproduce
// ----------------------------------------------------------------------------

test("P-5b: the section before the factory (beam null) is accepted, and the success carries the recalculated release", () => {
  const sample = recoverySectionSample();
  const result = validateSourceRecovery(sample.sectionWithoutBeam, sample.measuredSource);
  assert.equal(result.ok, true, result.ok ? "" : result.errors.join(" | "));
  if (!result.ok) return;
  assert.ok(sample.run.status === "calculated");
  if (sample.run.status !== "calculated") return;
  // The release is the one the ensemble run computes, and nothing in the
  // stored section carries it.
  assert.deepEqual(result.eligibility, sample.run.eligibility);
  assert.equal(result.eligibility?.allowed, true);
  assert.equal("eligibility" in (sample.sectionWithoutBeam.recovered as object), false);
});

test("P-5b: a stored refusal has to reproduce - the clipping reason over an unclipped train is refused", () => {
  const sample = recoverySectionSample();
  const clipped = clippedSample();
  // The honest refusal of the clipping train, filed under the reference train.
  const section = structuredClone(sample.section);
  section.recovered = { ...structuredClone(clipped.section.recovered as StoredRecoveryRefused) };
  (section.recovered as StoredRecoveryRefused).inputIdentity = { ...section.inputIdentity };
  restampRecovery(section);

  const result = validateSourceRecovery(section, sample.measuredSource);
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.ok(result.errors.some((err) => err.startsWith("outcome-recovery-mismatch: ")), result.errors.join(" | "));
  }
});

test("P-5b: a nominal diagnosis keeps uncertainty null only where the ensemble run refuses", () => {
  // The joint declaration gives a fixed parameter a spread: the ensemble run
  // refuses it by name, while the nominal back-calculation stands.
  const refusedRun = recoverySectionSample({
    sampling: {
      schemaVersion: "1",
      geometryDependence: "joint-normal",
      covarianceMm2: [[1, 0, 0], [0, 0, 0], [0, 0, 0]],
      measurementIndependenceConfirmed: true,
    },
  });
  assert.equal(refusedRun.run.status, "refused");
  const diagnosis = calculatedOf(refusedRun.section);
  assert.equal(diagnosis.uncertainty, null);
  assert.equal(diagnosis.beam, null);
  const accepted = validateSourceRecovery(refusedRun.section, refusedRun.measuredSource);
  assert.equal(accepted.ok, true, accepted.ok ? "" : accepted.errors.join(" | "));
  if (accepted.ok) assert.equal(accepted.eligibility?.allowed, false);

  // Where the ensemble run calculates, dropping its uncertainty is a record
  // that hides a result.
  const sample = recoverySectionSample();
  const hidden = structuredClone(sample.sectionWithoutBeam);
  calculatedOf(hidden).uncertainty = null;
  restampRecovery(hidden);
  const result = validateSourceRecovery(hidden, sample.measuredSource);
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.ok(result.errors.some((err) => err.startsWith("ensemble-recovery-mismatch: ")), result.errors.join(" | "));
  }
});

test("P-5b: the generation recipe of the input identity has to equal the archive's", () => {
  const sample = recoverySectionSample();
  assert.equal(sample.inputIdentity.measuredGenerationRecipe, sample.measuredSource.ensemble.generationRecipe);
  const section = structuredClone(sample.section);
  section.inputIdentity.measuredGenerationRecipe = null;
  restampRecovery(section);

  const result = validateSourceRecovery(section, sample.measuredSource);
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.ok(
    result.errors.some((err) => err.includes("sourceRecovery.inputIdentity.measuredGenerationRecipe mismatch")),
    result.errors.join(" | "),
  );
});

test("P-5b: a digest formed with the current version is what a writer stamps", () => {
  const sample = recoverySectionSample();
  const recovered = calculatedOf(sample.section);
  const uncertainty = recovered.uncertainty!;
  assert.equal(recovered.calculationVersion, RECOVERY_CALCULATION_VERSION);
  assert.equal(
    recovered.recoveryDigest,
    recoveryDigestOf({
      calculationVersion: RECOVERY_CALCULATION_VERSION,
      status: "calculated",
      inputIdentity: sample.inputIdentity,
      trainFingerprint: sample.train.fingerprint,
      evidenceDigest: sample.model.evidenceDigest,
      sampling: sample.sampling,
      tupleIndices: uncertainty.tupleIndices,
      momentDigest: uncertainty.ensemble.digest,
      calibrationDigest: uncertainty.ensemble.calibrationDigest ?? null,
      conditioning: uncertainty.conditioning,
    }),
  );
});

test("5d: an archive with recipe v1 refuses recovery with measurement-generation-recalculation-required", () => {
  const sample = recoverySectionSample();
  const v1Archive = structuredClone(sample.measuredSource);
  v1Archive.ensemble.generationRecipe = MEASURED_GENERATION_RECIPE_V1;

  // Direct kernel recovery refuses with the dedicated reason
  const run = recoverSourceEnsemble(
    {
      fit: v1Archive.campaign,
      train: sample.train,
      ensemble: v1Archive.ensemble,
      modelEvidence: sample.model.evidence,
      sampling: sample.sampling,
    },
    { assessAxisModel: assessRecoveryAxisModel, assessAperture: assessRecoveryAperture },
  );
  assert.equal(run.status, "calculated");
  assert.equal(run.eligibility.allowed, false);
  assert.ok(run.eligibility.reasons.includes(RECOVERY_REASON_MEASUREMENT_GENERATION_RECALCULATION_REQUIRED));

  // A stored calculated recovery with version 4 over a v1 archive fails replay check
  const section = structuredClone(sample.section);
  section.inputIdentity.measuredGenerationRecipe = MEASURED_GENERATION_RECIPE_V1;
  restampRecovery(section);
  const result = validateSourceRecovery(section, v1Archive);
  assert.equal(result.ok, false);
  assert.ok(
    result.errors.some((err) => err.includes(RECOVERY_REASON_MEASUREMENT_GENERATION_RECALCULATION_REQUIRED)),
    result.errors.join(" | "),
  );
});

test("5d: an older recovery calculation version yields recovery-recalculation-required first, before other checks", () => {
  const sample = recoverySectionSample();
  // Even with a v1 archive and modified parameters, an older recovery calculation version (e.g. "3" or "2")
  // reports recovery-recalculation-required first without proceeding to recalculation
  const v1Archive = structuredClone(sample.measuredSource);
  v1Archive.ensemble.generationRecipe = MEASURED_GENERATION_RECIPE_V1;

  const section = structuredClone(sample.section);
  section.recovered!.calculationVersion = "3";
  section.inputIdentity.measuredGenerationRecipe = MEASURED_GENERATION_RECIPE_V1;
  restampRecovery(section);

  const result = validateSourceRecovery(section, v1Archive);
  assert.equal(result.ok, false);
  assert.ok(
    result.errors[0]?.startsWith(`${RECOVERY_RECALCULATION_REQUIRED}: `),
    `first error must be recovery-recalculation-required, got: ${result.errors.join(" | ")}`,
  );
});

test("5d: DeterministicSqrtError propagates unchanged through recovery-project.ts replaySourceRecovery", () => {
  const sample = recoverySectionSample();
  clearSourceRecoveryMemo();
  const origMathSqrt = Math.sqrt;
  try {
    // Force DeterministicSqrtError via bad seed during sqrt
    Math.sqrt = () => 1.0;
    assert.throws(
      () => {
        validateSourceRecovery(sample.section, sample.measuredSource);
      },
      (error: unknown) => {
        assert.ok(error instanceof dmath.DeterministicSqrtError, "must be DeterministicSqrtError instance");
        assert.equal(
          (error as { code?: string }).code,
          dmath.DETERMINISTIC_SQRT_SEED_OUT_OF_RANGE,
          "must carry DETERMINISTIC_SQRT_SEED_OUT_OF_RANGE",
        );
        return true;
      },
    );
  } finally {
    Math.sqrt = origMathSqrt;
  }
});


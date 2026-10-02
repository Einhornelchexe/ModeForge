import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import {
  parseProjectJson,
  serializeProject,
  type BeamInput,
  type ModeForgeProject,
} from "../../packages/core/src/index.ts";
import { parseProjectJson as parseProjectJsonApi } from "../../packages/api/src/index.ts";
import { campaignFitFingerprint } from "../../packages/caustic/src/fingerprint.ts";
import { createRecoveredMomentBeam } from "../../packages/caustic/src/recovered-source.ts";
import {
  checkRecoveredBeamBinding,
  recoveryEvidenceDigestOf,
  validateSourceRecovery,
} from "../../packages/caustic/src/recovery-project.ts";
import type { CausticCampaignFit } from "../../packages/caustic/src/contracts.ts";
import type {
  CreateRecoveredMomentBeamOptions,
  SourceRecoveryInputIdentity,
  SourceRecoveryModel,
  SourceRecoveryProjectSection,
  SourceRecoverySampling,
  StoredRecoveryCalculated,
} from "../../packages/caustic/src/recovery-contracts.ts";
import {
  recoverySectionSample,
  restampRecovery,
  type RecoverySectionSample,
} from "./recovery-section-fixture.ts";

// ----------------------------------------------------------------------------
// Beam Binding of a Recovered Source
//
// The whole point of the recovered provenance is that the beam a project
// DELIVERS is the one that was calculated. Every digest in the record hashes
// the recipe - identity, train, evidence, sampling, draws, column digests,
// conditioning - and not one of them hashes a beam number. So a width could be
// edited while the record stayed whole and every stamp still reproduced.
//
// Stage 5b (Plan/MESSSTRECKE_RUECKRECHNUNG_STUFE5 v4, "5b - Bindung durch
// Nachrechnen"): the binding is three-place - delivered beam, section and
// measurement archive - and the section is RECALCULATED from the archive in
// the same call. Every record below therefore comes out of the package's own
// runs (tests/unit/recovery-section-fixture.ts); an attack is made on such a
// record and, where it says "re-stamped", every digest a forger can re-form
// is re-formed with the package recipe.
//
// B-T1  the edited width is refused, by name, and the section validator alone
//       is shown to be unable to see it - which is why the binding exists; the
//       same width moved in all three copies together is refused by the
//       recalculation even after re-stamping.
// B-T2  the untouched project passes both checks, on the plan's reference
//       numbers for this very train.
// B-T3  a product the evidence contradicts buys no provenance; the fit-owned
//       verdicts are read off the archived fit the identity names, and a
//       missing or foreign fit builds no source at all.
// B-T4  power and creation time stay the caller's to give, and neither reaches
//       the physical recovery digest or the binding.
// B-T5  a valid record survives the file round trip and re-checks.
// ----------------------------------------------------------------------------

const examplePath = join(process.cwd(), "examples/measured-source.modeforge.json");

/** The distance the reviewer's mutation moves a width by, in mm. */
const WIDTH_SHIFT_MM = 1;

/**
 * The plan's reference numbers for the fixture's own train: L = 100 mm,
 * entryZ = 0 mm, a thin lens of f = 50 mm with a 25 mm clear radius and every
 * uncertainty fixed (Plan Stufe 5 v4, "Toleranzen und Laufzeiten"). Only for
 * these written-out references the plan allows 1e-12 relative and 1e-12
 * absolute; everything the binding itself compares is exact.
 */
const REFERENCE = {
  d4SigmaDiameterXmm: 0.21982335086098598,
  d4SigmaDiameterYmm: 0.21992489592963124,
  waistPositionXmm: 49.98751651607247,
  waistPositionYmm: 50.003158498380415,
  m2x: 1.3035516696963252,
  m2y: 1.2946401797051772,
} as const;
const REFERENCE_RTOL = 1e-12;
const REFERENCE_ATOL_MM = 1e-12;
const REFERENCE_ATOL_M2 = 1e-12;

type MomentShape = Extract<BeamInput, { kind: "moment" }>;

type Fixture = {
  project: ModeForgeProject;
  measuredSource: RecoverySectionSample["measuredSource"];
  fit: CausticCampaignFit;
  /** The complete section: the stored beam is the factory's beam. */
  section: SourceRecoveryProjectSection;
  /** The same section before the factory ran (`recovered.beam: null`). */
  sectionWithoutBeam: SourceRecoveryProjectSection;
  calculated: StoredRecoveryCalculated;
  inputIdentity: SourceRecoveryInputIdentity;
  model: SourceRecoveryModel;
  sampling: SourceRecoverySampling;
  recoveryDigest: string;
  trainFingerprint: string;
};

function calculatedOf(section: SourceRecoveryProjectSection): StoredRecoveryCalculated {
  const recovered = section.recovered;
  if (recovered === null || recovered.status !== "calculated") {
    throw new Error("the fixture record is expected to carry a calculated outcome");
  }
  return recovered;
}

function momentOf(beam: unknown): MomentShape {
  const candidate = beam as MomentShape | null;
  if (candidate === null || candidate.kind !== "moment") throw new Error("expected a moment beam");
  return candidate;
}

/**
 * One whole, valid recovered source next to the archive it came out of.
 *
 * The record is the fixture's real run of the example campaign through the
 * reference train; the project around it is the shipped example project with
 * that archive, that section and the factory's beam as its active source.
 */
function makeFixture(): Fixture {
  const sample = recoverySectionSample();
  assert.ok(sample.beam !== null, `the fixture record has to release a source: ${sample.factoryReasons.join(", ")}`);

  const parsedExample = parseProjectJsonApi(readFileSync(examplePath, "utf8"));
  assert.equal(parsedExample.ok, true, parsedExample.ok ? "" : parsedExample.errors.join("; "));
  if (!parsedExample.ok) throw new Error("failed to parse the example archive");

  const calculated = calculatedOf(sample.section);
  // The delivered beam is its own copy, as it is in a file: the fixture hands
  // out one object for the factory's beam and the stored one.
  const project: ModeForgeProject = {
    ...parsedExample.value,
    measuredSource: sample.measuredSource,
    beam: structuredClone(sample.beam) as never,
    sourceRecovery: sample.section,
  };

  return {
    project,
    measuredSource: sample.measuredSource,
    fit: sample.fit,
    section: sample.section,
    sectionWithoutBeam: sample.sectionWithoutBeam,
    calculated,
    inputIdentity: sample.inputIdentity,
    model: sample.model,
    sampling: sample.sampling,
    recoveryDigest: calculated.recoveryDigest,
    trainFingerprint: sample.train.fingerprint,
  };
}

/** The recovered provenance of a moment beam, narrowed for reading. */
function recoveredProvenanceOf(beam: unknown): Record<string, unknown> {
  const provenance = (beam as { provenance?: unknown }).provenance;
  assert.ok(provenance !== undefined && provenance !== null, "the beam has to carry a provenance");
  const record = provenance as Record<string, unknown>;
  assert.equal(record.schemaVersion, "2");
  assert.equal(record.plane, "recovered");
  return record;
}

function assertNearReference(actual: number | undefined, expected: number, atol: number, label: string): void {
  assert.ok(
    actual !== undefined && Math.abs(actual - expected) <= atol + REFERENCE_RTOL * Math.abs(expected),
    `${label} is ${String(actual)}, the plan's reference is ${expected}`,
  );
}

// ----------------------------------------------------------------------------
// B-T1 - the reviewer's mutation
// ----------------------------------------------------------------------------

test("B-T1: an edited width on the active beam is refused although every digest still reproduces", () => {
  const { project, measuredSource } = makeFixture();

  // Through the file first: on disk the delivered beam and the stored one are
  // two independent records, which is the whole premise - one can be edited
  // while the other stays as the calculation wrote it.
  const onDisk = parseProjectJson(serializeProject(project));
  assert.equal(onDisk.ok, true, onDisk.ok ? "" : onDisk.errors.join("; "));
  if (!onDisk.ok) return;
  const mutated = onDisk.value;
  assert.equal(mutated.beam.kind, "moment");
  if (mutated.beam.kind !== "moment") return;
  mutated.beam.d4SigmaDiameterXmm += WIDTH_SHIFT_MM;

  // Exactly the reviewer's premise: only the number moved. The provenance and
  // the recovery digest are byte for byte the ones the calculation stamped.
  const before = recoveredProvenanceOf(project.beam);
  const after = recoveredProvenanceOf(mutated.beam);
  for (const field of Object.keys(before)) {
    assert.equal(after[field], before[field], `the mutation must not touch provenance.${field}`);
  }

  // And the reason the hole existed: the section is untouched, so the section
  // validator still passes it - it never sees the delivered beam at all.
  const section = validateSourceRecovery(mutated.sourceRecovery, measuredSource);
  assert.equal(
    section.ok,
    true,
    section.ok ? "" : `the section itself is unchanged and must still verify: ${section.errors.join("; ")}`,
  );

  // The binding is what closes it, and it names the number that moved - against
  // the stored beam and against the nominal beam the RECALCULATION produced in
  // the same call (stage 5b: three-place binding), not a stored copy of it.
  const bound = checkRecoveredBeamBinding(mutated.beam, mutated.sourceRecovery, measuredSource);
  assert.equal(bound.ok, false, "an edited width must not stay bound to the calculation");
  if (bound.ok) return;
  assert.deepEqual(bound.reasons, ["recovered-beam-not-bound"]);
  assert.ok(
    bound.errors.some((error) =>
      error.includes("beam.d4SigmaDiameterXmm does not match sourceRecovery.recovered.beam.d4SigmaDiameterXmm"),
    ),
    `the refusal has to name the width: ${bound.errors.join("; ")}`,
  );
  assert.ok(
    bound.errors.some((error) =>
      error.includes("beam.d4SigmaDiameterXmm does not match the recalculated nominal beam.d4SigmaDiameterXmm"),
    ),
    `the refusal has to name the nominal calculation too: ${bound.errors.join("; ")}`,
  );
});

test("B-T1: the same width moved in all three copies together is refused by the recalculation although every digest is re-stamped", () => {
  const { project, measuredSource } = makeFixture();

  // Unchanged positive control: section and active beam are accepted.
  assert.equal(validateSourceRecovery(project.sourceRecovery, measuredSource).ok, true);
  assert.equal(checkRecoveredBeamBinding(project.beam, project.sourceRecovery, measuredSource).ok, true);

  // The joint attack: the delivered beam, the stored beam and the stored
  // nominal beam move together, the axis bodies follow them (radius = width / 2)
  // and the recovery digest is re-formed - the three copies agree with each
  // other, and every stamp a forger can re-form reproduces.
  const mutated = structuredClone(project);
  const section = mutated.sourceRecovery as SourceRecoveryProjectSection;
  const recovered = calculatedOf(section);
  const active = momentOf(mutated.beam);
  const stored = momentOf(recovered.beam);
  const nominal = momentOf(recovered.nominal.beam);
  for (const beam of [active, stored, nominal]) {
    beam.d4SigmaDiameterXmm += WIDTH_SHIFT_MM;
    beam.d4SigmaDiameterYmm = (beam.d4SigmaDiameterYmm ?? beam.d4SigmaDiameterXmm) + WIDTH_SHIFT_MM;
  }
  recovered.nominal.x.w0Mm += WIDTH_SHIFT_MM / 2;
  recovered.nominal.y.w0Mm += WIDTH_SHIFT_MM / 2;
  recovered.nominal.x.d4SigmaDiameterMm += WIDTH_SHIFT_MM;
  recovered.nominal.y.d4SigmaDiameterMm += WIDTH_SHIFT_MM;
  restampRecovery(section);
  assert.equal(active.d4SigmaDiameterXmm, stored.d4SigmaDiameterXmm);
  assert.equal(stored.d4SigmaDiameterXmm, nominal.d4SigmaDiameterXmm);

  // The one copy a forger cannot reach is the recalculated one - and it is the
  // only thing that refuses: no stamp is left stale, so no other key appears.
  const bound = checkRecoveredBeamBinding(active, section, measuredSource);
  assert.equal(bound.ok, false, "three copies edited together must not stay bound");
  if (!bound.ok) assert.deepEqual(bound.reasons, ["nominal-recovery-mismatch"]);
  const validated = validateSourceRecovery(section, measuredSource);
  assert.equal(validated.ok, false, "the section validator must refuse the re-stamped widths as well");
  if (validated.ok) return;
  assert.ok(
    validated.errors.every((error) => error.startsWith("nominal-recovery-mismatch: ")),
    `only the recalculation may refuse here: ${validated.errors.join("; ")}`,
  );
  assert.ok(
    validated.errors.some((error) => error.includes("sourceRecovery.recovered.nominal.beam.d4SigmaDiameterXmm")),
    `the refusal has to name the nominal width: ${validated.errors.join("; ")}`,
  );
});

test("B-T1: the same edit inside the stored record is refused by the section validator itself", () => {
  const { project, measuredSource } = makeFixture();

  const onDisk = parseProjectJson(serializeProject(project));
  assert.equal(onDisk.ok, true, onDisk.ok ? "" : onDisk.errors.join("; "));
  if (!onDisk.ok) return;
  const mutated = onDisk.value;
  const recovered = (mutated.sourceRecovery as unknown as SourceRecoveryProjectSection).recovered;
  assert.ok(recovered !== null && recovered.status === "calculated", "the fixture carries a calculated outcome");
  if (recovered === null || recovered.status !== "calculated") return;
  assert.ok(recovered.beam !== null, "the fixture carries an adopted beam");
  if (recovered.beam === null) return;
  recovered.beam.d4SigmaDiameterXmm += WIDTH_SHIFT_MM;

  const result = validateSourceRecovery(mutated.sourceRecovery, measuredSource);
  assert.equal(result.ok, false, "a stored beam that left its nominal calculation must be refused");
  if (result.ok) return;
  assert.ok(
    result.errors.some((error) =>
      error.includes(
        "sourceRecovery.recovered.beam.d4SigmaDiameterXmm does not match sourceRecovery.recovered.nominal.beam.d4SigmaDiameterXmm",
      ),
    ),
    `the refusal has to name the width: ${result.errors.join("; ")}`,
  );
});

// ----------------------------------------------------------------------------
// B-T2 - the counter-check
// ----------------------------------------------------------------------------

test("B-T2: the untouched project passes the section validator and the binding on today's numbers", () => {
  const { project, measuredSource } = makeFixture();

  const section = validateSourceRecovery(project.sourceRecovery, measuredSource);
  assert.equal(section.ok, true, section.ok ? "" : section.errors.join("; "));

  const bound = checkRecoveredBeamBinding(project.beam, project.sourceRecovery, measuredSource);
  assert.equal(bound.ok, true, bound.ok ? "" : bound.errors.join("; "));

  assert.equal(project.beam.kind, "moment");
  if (project.beam.kind !== "moment") return;
  // Today's numbers are the plan's written-out references for this train.
  assertNearReference(project.beam.d4SigmaDiameterXmm, REFERENCE.d4SigmaDiameterXmm, REFERENCE_ATOL_MM, "the x width");
  assertNearReference(project.beam.d4SigmaDiameterYmm, REFERENCE.d4SigmaDiameterYmm, REFERENCE_ATOL_MM, "the y width");
  assertNearReference(project.beam.waistPositionXmm, REFERENCE.waistPositionXmm, REFERENCE_ATOL_MM, "the x waist position");
  assertNearReference(project.beam.waistPositionYmm, REFERENCE.waistPositionYmm, REFERENCE_ATOL_MM, "the y waist position");
  assertNearReference(project.beam.m2x, REFERENCE.m2x, REFERENCE_ATOL_M2, "m2x");
  assertNearReference(project.beam.m2y, REFERENCE.m2y, REFERENCE_ATOL_M2, "m2y");
});

// ----------------------------------------------------------------------------
// B-T3 - the factory publishes no claim it did not check
// ----------------------------------------------------------------------------

test("B-T3: an estimator product the evidence contradicts is refused instead of stamped", () => {
  const { model, measuredSource, section, sectionWithoutBeam, project } = makeFixture();

  // The premise the reviewer used: the archived evidence says one product.
  assert.equal(model.evidence.source, "intrinsic");

  // Stage 5b: the factory takes no product from the call - its only options
  // are power and creation time. A product smuggled into the options is no
  // input at all; what is published is the evidence product.
  const smuggled = createRecoveredMomentBeam({
    measuredSource,
    section: sectionWithoutBeam,
    options: { source: "delivered-sample" } as unknown as CreateRecoveredMomentBeamOptions,
  });
  assert.ok(smuggled.ok, smuggled.ok ? "" : smuggled.reasons.join(", "));
  if (!smuggled.ok) return;
  assert.equal(recoveredProvenanceOf(smuggled.beam).source, "intrinsic");

  // The product can only be stated by the record, and there a contradicting
  // one is refused by name: the evidence body re-declared as another product,
  // its digest, the model's digest and the recovery digest all re-stamped.
  const forgedSection = structuredClone(sectionWithoutBeam);
  forgedSection.model.evidence.source = "delivered-sample";
  forgedSection.model.evidence.aggregationOptions = {
    ...forgedSection.model.evidence.aggregationOptions,
    source: "delivered-sample",
  };
  forgedSection.model.evidence.evidenceDigest = recoveryEvidenceDigestOf(forgedSection.model.evidence);
  forgedSection.model.evidenceDigest = forgedSection.model.evidence.evidenceDigest;
  restampRecovery(forgedSection);
  const forged = createRecoveredMomentBeam({ measuredSource, section: forgedSection });
  assert.equal(forged.ok, false, "a product the evidence contradicts must not become a provenance");
  if (forged.ok) return;
  assert.deepEqual(forged.reasons, ["recovery-record-invalid"]);
  assert.ok(
    (forged.errors ?? []).some((error) => error.includes("evidence.source")),
    `the refusal has to name the product: ${(forged.errors ?? []).join("; ")}`,
  );

  // A stored beam or a delivered beam that states the other product is not
  // the record's own: the validator and the binding refuse it by name.
  const storedClaim = structuredClone(section);
  recoveredProvenanceOf(calculatedOf(storedClaim).beam).source = "delivered-sample";
  const storedResult = validateSourceRecovery(storedClaim, measuredSource);
  assert.equal(storedResult.ok, false);
  if (!storedResult.ok) {
    assert.ok(
      storedResult.errors.some((error) => error.includes("provenance.source does not match the evidence product")),
      storedResult.errors.join("; "),
    );
  }
  const deliveredClaim = structuredClone(project.beam);
  recoveredProvenanceOf(deliveredClaim).source = "delivered-sample";
  const deliveredResult = checkRecoveredBeamBinding(deliveredClaim, section, measuredSource);
  assert.equal(deliveredResult.ok, false);
  if (!deliveredResult.ok) {
    assert.deepEqual(deliveredResult.reasons, ["recovered-beam-not-bound"]);
    assert.ok(
      deliveredResult.errors.some((error) => error.includes("beam.provenance.source")),
      deliveredResult.errors.join("; "),
    );
  }

  // Stating the product the evidence actually carries changes nothing - the
  // published value comes from the evidence either way.
  const agreeing = createRecoveredMomentBeam({
    measuredSource,
    section: sectionWithoutBeam,
    options: { source: "intrinsic" } as unknown as CreateRecoveredMomentBeamOptions,
  });
  assert.ok(agreeing.ok, agreeing.ok ? "" : agreeing.reasons.join(", "));
  if (!agreeing.ok) return;
  assert.equal(recoveredProvenanceOf(agreeing.beam).source, model.evidence.source);

  const silent = createRecoveredMomentBeam({ measuredSource, section: sectionWithoutBeam });
  assert.ok(silent.ok, silent.ok ? "" : silent.reasons.join(", "));
  if (!silent.ok) return;
  assert.equal(recoveredProvenanceOf(silent.beam).source, model.evidence.source);
});

test("B-T3: the fit-owned verdicts come from the named fit, never from the call", () => {
  const { inputIdentity, fit, measuredSource, sectionWithoutBeam } = makeFixture();

  // The section's identity names THIS fit, by both references.
  assert.equal(fit.fingerprint, inputIdentity.fitFingerprint);
  assert.equal(fit.campaignFingerprint, inputIdentity.campaignFingerprint);
  // Stage 5b: the archived fit reproduces its own stamp over the stamped body
  // (Plan, "Fitkörper und Rechenprüfung"), and the validator checks exactly
  // that before a verdict of the fit is read.
  assert.equal(campaignFitFingerprint(fit), fit.fingerprint);
  assert.equal(fit.x.fitStatus, "ready");
  assert.equal(fit.y.fitStatus, "ready");
  assert.equal(fit.x.m2CanonicalizedNominal, false);

  const withFit = createRecoveredMomentBeam({ measuredSource, section: sectionWithoutBeam });
  assert.ok(withFit.ok, withFit.ok ? "" : withFit.reasons.join(", "));
  if (!withFit.ok) return;
  const read = recoveredProvenanceOf(withFit.beam);
  assert.equal(read.fitStatusX, "ready");
  assert.equal(read.fitStatusY, "ready");
  assert.equal(read.m2CanonicalizedX, false);
  assert.equal(read.m2CanonicalizedY, false);

  // Without a fit there is nothing to read the verdicts off, and a claim in
  // the call does not become one. Stage 5b: no source is built at all (the
  // weaker statement published before is refused, Plan table
  // `recovery-beam-binding.test.ts`), neither without the archive nor with an
  // archive that lost its campaign.
  const claims = {
    fitStatusX: "ready",
    fitStatusY: "ready",
    m2CanonicalizedX: true,
    m2CanonicalizedY: true,
  } as unknown as CreateRecoveredMomentBeamOptions;
  const noArchive = createRecoveredMomentBeam({ measuredSource: undefined, section: sectionWithoutBeam, options: claims });
  assert.equal(noArchive.ok, false, "a source was built without the archive that holds its fit");
  if (!noArchive.ok) assert.deepEqual(noArchive.reasons, ["recovery-context-missing"]);

  const withoutCampaign = structuredClone(measuredSource) as Partial<RecoverySectionSample["measuredSource"]>;
  delete withoutCampaign.campaign;
  const claimed = createRecoveredMomentBeam({ measuredSource: withoutCampaign, section: sectionWithoutBeam, options: claims });
  assert.equal(claimed.ok, false, "a source was built from an archive without its fit");
  if (!claimed.ok) assert.ok(claimed.reasons.includes("recovery-record-invalid"), claimed.reasons.join(", "));

  // A fit the recovery's identity does not name is a different fit, and its
  // verdicts are not read either - no source is built from it. Once with a
  // stamp that no longer reproduces, once with a fit that reproduces its own
  // (re-formed) stamp but is not the one the identity names.
  const foreignFit: CausticCampaignFit = { ...fit, fingerprint: `${fit.fingerprint}-other` };
  const foreign = createRecoveredMomentBeam({
    measuredSource: { ...measuredSource, campaign: foreignFit },
    section: sectionWithoutBeam,
  });
  assert.equal(foreign.ok, false, "a source was built from a fit the identity does not name");
  if (!foreign.ok) assert.ok(foreign.reasons.includes("fit-unconfirmed"), foreign.reasons.join(", "));

  const otherFit = structuredClone(fit);
  otherFit.x.fitStatus = "review";
  otherFit.fingerprint = campaignFitFingerprint(otherFit);
  assert.notEqual(otherFit.fingerprint, fit.fingerprint);
  const other = createRecoveredMomentBeam({
    measuredSource: { ...measuredSource, campaign: otherFit },
    section: sectionWithoutBeam,
  });
  assert.equal(other.ok, false, "a source was built from a re-stamped foreign fit");
  if (!other.ok) {
    assert.ok(other.reasons.includes("recovery-record-invalid"), other.reasons.join(", "));
    assert.ok(
      (other.errors ?? []).some((error) => error.includes("inputIdentity.fitFingerprint")),
      (other.errors ?? []).join("; "),
    );
  }
});

// ----------------------------------------------------------------------------
// B-T4 - power and creation time stay free, and stay outside
// ----------------------------------------------------------------------------

test("B-T4: power and creation time are the caller's, and neither reaches the digest or the binding", () => {
  const { calculated, section, sectionWithoutBeam, recoveryDigest, measuredSource } = makeFixture();

  const first = createRecoveredMomentBeam({
    measuredSource,
    section: sectionWithoutBeam,
    options: { powerW: 12.5, createdAt: "2026-09-22T00:00:00.000Z" },
  });
  const second = createRecoveredMomentBeam({
    measuredSource,
    section: sectionWithoutBeam,
    options: { powerW: 40, createdAt: "2027-01-01T00:00:00.000Z" },
  });
  assert.ok(first.ok, first.ok ? "" : first.reasons.join(", "));
  assert.ok(second.ok, second.ok ? "" : second.reasons.join(", "));
  if (!first.ok || !second.ok) return;

  // Both were handed over and both arrived.
  assert.equal(first.beam.powerW, 12.5);
  assert.equal(second.beam.powerW, 40);
  const firstProvenance = recoveredProvenanceOf(first.beam);
  const secondProvenance = recoveredProvenanceOf(second.beam);
  assert.equal(firstProvenance.createdAt, "2026-09-22T00:00:00.000Z");
  assert.equal(secondProvenance.createdAt, "2027-01-01T00:00:00.000Z");
  assert.notEqual(firstProvenance.createdAt, secondProvenance.createdAt);

  // Determinism is contract: the same calculation adopted at another moment,
  // with another power, keeps one and the same physical recovery digest.
  assert.equal(firstProvenance.recoveryDigest, recoveryDigest);
  assert.equal(secondProvenance.recoveryDigest, recoveryDigest);

  // The physics is identical; power and time moved and nothing else did.
  assert.equal(first.beam.d4SigmaDiameterXmm, second.beam.d4SigmaDiameterXmm);
  assert.equal(first.beam.d4SigmaDiameterYmm, second.beam.d4SigmaDiameterYmm);
  assert.equal(first.beam.waistPositionXmm, second.beam.waistPositionXmm);
  assert.equal(first.beam.m2x, second.beam.m2x);
  assert.equal(first.beam.m2y, second.beam.m2y);
  assert.equal(first.beam.wavelengthUm, second.beam.wavelengthUm);

  // And the binding agrees: a record written at one moment still binds a beam
  // adopted at another, with another power. Neither is part of the calculation.
  const laterRecord: SourceRecoveryProjectSection = {
    ...section,
    recovered: { ...calculated, beam: second.beam },
  };
  const crossBound = checkRecoveredBeamBinding(first.beam, laterRecord, measuredSource);
  assert.equal(crossBound.ok, true, crossBound.ok ? "" : crossBound.errors.join("; "));
});

// ----------------------------------------------------------------------------
// B-T5 - the round trip
// ----------------------------------------------------------------------------

test("B-T5: a valid record survives the file round trip and re-binds after it", () => {
  const { project } = makeFixture();

  const reparsed = parseProjectJson(serializeProject(project));
  assert.equal(reparsed.ok, true, reparsed.ok ? "" : reparsed.errors.join("; "));
  if (!reparsed.ok) return;

  const section = validateSourceRecovery(reparsed.value.sourceRecovery, reparsed.value.measuredSource);
  assert.equal(section.ok, true, section.ok ? "" : section.errors.join("; "));

  const bound = checkRecoveredBeamBinding(reparsed.value.beam, reparsed.value.sourceRecovery, reparsed.value.measuredSource);
  assert.equal(bound.ok, true, bound.ok ? "" : bound.errors.join("; "));

  // The doubles came back bit-identical, which is why the binding is exact and
  // carries no tolerance of its own.
  assert.equal(reparsed.value.beam.kind, "moment");
  if (reparsed.value.beam.kind !== "moment") return;
  assert.equal(project.beam.kind, "moment");
  if (project.beam.kind !== "moment") return;
  assert.ok(Object.is(reparsed.value.beam.d4SigmaDiameterXmm, project.beam.d4SigmaDiameterXmm));
  assert.ok(Object.is(reparsed.value.beam.m2x, project.beam.m2x));
});

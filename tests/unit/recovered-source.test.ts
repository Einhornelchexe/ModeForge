import assert from "node:assert/strict";
import test from "node:test";
import type { BeamInput } from "../../packages/core/src/index.ts";
import { createMeasuredMomentBeam } from "../../packages/caustic/src/source.ts";
import { createRecoveredMomentBeam } from "../../packages/caustic/src/recovered-source.ts";
import { sourceRecoveryReplayCounts, validateSourceRecovery } from "../../packages/caustic/src/recovery-project.ts";
import type {
  CreateRecoveredMomentBeamFn,
  SourceRecoveryProjectSection,
  StoredRecoveryCalculated,
} from "../../packages/caustic/src/recovery-contracts.ts";
import {
  recoverySectionSample,
  referenceTrainBody,
  restampRecovery,
  SECTION_FIXTURE_CREATED_AT,
} from "./recovery-section-fixture.ts";

// ----------------------------------------------------------------------------
// Recovered Moment Source Factory (Lane P / Stufe 2, stage 5b)
//
// Stage 5b input: the measurement archive and the complete section, with
// `recovered.beam: null` before the factory ran (L5) - nothing else. The
// factory hands both to the validator, which RECALCULATES the section, and
// builds only from what that check proved: the recalculated nominal beam, the
// recalculated release, the archived fit whose stamp reproduced. Every record
// comes out of the package's own runs (recovery-section-fixture.ts).
//
// P-T4: the factory publishes the recovered numbers of the calculation - the
// plan's decimal references - and not the measured ones; invented nominal
// numbers are refused by the factory itself now, not only later.
//
// The remaining scenarios pin the refusals: missing context, an edited record
// (named by the replay key it fails), honest refusals of real runs (clipping,
// undetermined model, undeclared dependence) and the metadata the caller owns.
// ----------------------------------------------------------------------------

/** The frozen contract signature must still accept this implementation. */
const factoryHonoursFrozenContract: CreateRecoveredMomentBeamFn = createRecoveredMomentBeam;
void factoryHonoursFrozenContract;

/**
 * The plan's decimal references for L = 100 mm, entryZ = 0 mm, f = 50 mm,
 * a 25 mm clear radius and fixed uncertainties (Stufe 5 v4, "Toleranzen und
 * Laufzeiten"), with the tolerances stated there for exactly these numbers.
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

function withinReference(actual: number, expected: number, atol: number): boolean {
  return Math.abs(actual - expected) <= atol + REFERENCE_RTOL * Math.abs(expected);
}

type MomentShape = Extract<BeamInput, { kind: "moment" }>;

function calculatedOf(section: SourceRecoveryProjectSection): StoredRecoveryCalculated {
  const recovered = section.recovered;
  if (recovered === null || recovered.status !== "calculated") throw new Error("expected a calculated outcome");
  return recovered;
}

function refusedWith(result: ReturnType<typeof createRecoveredMomentBeam>, reason: string, context: string): string[] {
  assert.equal(result.ok, false, `${context}: the factory published a beam, expected a refusal naming ${reason}`);
  if (result.ok) return [];
  assert.ok(result.reasons.includes(reason as never), `${context}: ${result.reasons.join(", ")}`);
  return result.reasons;
}

test("P-T4: the factory publishes the recovered source numbers of the calculation, not the measured ones", () => {
  const sample = recoverySectionSample();
  const result = createRecoveredMomentBeam({ measuredSource: sample.measuredSource, section: sample.sectionWithoutBeam });
  assert.equal(result.ok, true, result.ok ? "" : result.reasons.join(", "));
  if (!result.ok) return;
  const beam = result.beam;
  assert.equal(beam.kind, "moment");

  // Copied bit for bit out of the nominal back-calculation ...
  const nominal = sample.nominal!.beam as MomentShape;
  for (const field of ["d4SigmaDiameterXmm", "d4SigmaDiameterYmm", "waistPositionXmm", "waistPositionYmm", "m2x", "m2y"] as const) {
    assert.equal(beam[field], nominal[field], field);
  }
  // ... which is the plan's reference calculation.
  assert.ok(withinReference(beam.d4SigmaDiameterXmm, REFERENCE.d4SigmaDiameterXmm, REFERENCE_ATOL_MM));
  assert.ok(withinReference(beam.d4SigmaDiameterYmm!, REFERENCE.d4SigmaDiameterYmm, REFERENCE_ATOL_MM));
  assert.ok(withinReference(beam.waistPositionXmm, REFERENCE.waistPositionXmm, REFERENCE_ATOL_MM));
  assert.ok(withinReference(beam.waistPositionYmm!, REFERENCE.waistPositionYmm, REFERENCE_ATOL_MM));
  assert.ok(withinReference(beam.m2x, REFERENCE.m2x, REFERENCE_ATOL_M2));
  assert.ok(withinReference(beam.m2y!, REFERENCE.m2y, REFERENCE_ATOL_M2));

  const calculated = calculatedOf(sample.sectionWithoutBeam);
  const prov = beam.provenance;
  assert.ok(prov !== undefined);
  if (prov.schemaVersion !== "2" || prov.plane !== "recovered") throw new Error("expected recovered provenance");
  assert.equal(prov.zRefMm, 0);
  assert.equal(prov.trainFingerprint, calculated.nominal.trainFingerprint);
  assert.equal(prov.recoveryDigest, calculated.recoveryDigest);
  assert.equal(prov.ensembleDigest, calculated.uncertainty!.ensemble.digest);
  assert.equal(prov.ensembleCalibrationDigest, calculated.uncertainty!.ensemble.calibrationDigest);

  // The fixture's stored beam is this very factory run.
  assert.deepEqual({ ...beam, provenance: { ...prov, createdAt: SECTION_FIXTURE_CREATED_AT } }, sample.beam);

  // The measurement factory runs unchanged next to it and keeps version "1".
  const measuredBeam = createMeasuredMomentBeam(sample.fit, { zRefMm: sample.fit.zRefMm });
  assert.equal(measuredBeam.kind, "moment");
  if (measuredBeam.kind !== "moment") return;
  assert.equal(measuredBeam.d4SigmaDiameterXmm, 2 * sample.fit.x.w0Mm);
  assert.equal(measuredBeam.provenance?.schemaVersion, "1");
  // Handing the measured beam out as the source would be off by far more than
  // any rounding: the back-calculation through the lens changes the waist.
  const ratio = beam.d4SigmaDiameterXmm / measuredBeam.d4SigmaDiameterXmm;
  assert.ok(Math.abs(ratio - 1) > 0.1, `expected the recovered and measured widths to differ, ratio ${ratio}`);
});

test("P-T4: invented nominal numbers are refused by the factory itself, not copied into a source", () => {
  // Formerly this test REQUIRED the factory to publish invented numbers, and
  // after 5b core it only showed the record being refused later. The factory
  // now checks the section it is handed through the validator: the nominal
  // outcome is recalculated from the train, and the invented copy is named.
  const sample = recoverySectionSample();
  const section = structuredClone(sample.sectionWithoutBeam);
  const recovered = calculatedOf(section);
  recovered.nominal.beam = {
    kind: "moment",
    wavelengthUm: recovered.nominal.beam.wavelengthUm,
    d4SigmaDiameterXmm: 3.25,
    d4SigmaDiameterYmm: 1.75,
    waistPositionXmm: -12.5,
    waistPositionYmm: 7.25,
    m2x: 1.4,
    m2y: 2.1,
  };
  restampRecovery(section);

  const validation = validateSourceRecovery(section, sample.measuredSource);
  assert.equal(validation.ok, false, "a section carrying invented nominal numbers was accepted");

  const built = createRecoveredMomentBeam({ measuredSource: sample.measuredSource, section });
  refusedWith(built, "nominal-recovery-mismatch", "invented nominal numbers");
  if (!built.ok) {
    assert.ok(
      (built.errors ?? []).some((error) => error.startsWith("nominal-recovery-mismatch: ")),
      "the validator's own finding travels along as detail",
    );
  }
});

test("P2 / recovered-source: missing context is a named refusal, never a partial check", () => {
  const sample = recoverySectionSample();
  const withoutArchive = createRecoveredMomentBeam({ measuredSource: undefined, section: sample.sectionWithoutBeam });
  assert.deepEqual(withoutArchive.ok ? [] : withoutArchive.reasons, ["recovery-context-missing"]);
  const withoutSection = createRecoveredMomentBeam({ measuredSource: sample.measuredSource, section: null });
  assert.deepEqual(withoutSection.ok ? [] : withoutSection.reasons, ["recovery-context-missing"]);
});

test("P2 / recovered-source: an uncertainty stripped from a calculated record does not reproduce", () => {
  const sample = recoverySectionSample();
  const section = structuredClone(sample.sectionWithoutBeam);
  calculatedOf(section).uncertainty = null;
  restampRecovery(section);
  refusedWith(
    createRecoveredMomentBeam({ measuredSource: sample.measuredSource, section }),
    "ensemble-recovery-mismatch",
    "stripped uncertainty",
  );
});

test("P2 / recovered-source: a forged clipping or blocked conditioning does not reproduce either", () => {
  const sample = recoverySectionSample();

  const clipped = structuredClone(sample.sectionWithoutBeam);
  calculatedOf(clipped).nominal.aperture = {
    status: "clipped",
    declared: true,
    minMarginModel: 0.8,
    bindingPlane: { componentId: "lens", surfaceIndex: 1, plane: "exit", marginModel: 0.8 },
  };
  restampRecovery(clipped);
  // A clipped optic under an adoptable conditioning contradicts itself: the
  // validator's structure check names it before any recalculation.
  refusedWith(
    createRecoveredMomentBeam({ measuredSource: sample.measuredSource, section: clipped }),
    "recovery-record-invalid",
    "forged clipping",
  );
  // Made consistent in itself, the same forgery is what the recalculation refuses.
  calculatedOf(clipped).nominal.conditioning.adoptableAsSource = false;
  restampRecovery(clipped);
  refusedWith(
    createRecoveredMomentBeam({ measuredSource: sample.measuredSource, section: clipped }),
    "nominal-recovery-mismatch",
    "forged clipping, consistent in itself",
  );

  const blocked = structuredClone(sample.sectionWithoutBeam);
  const uncertainty = calculatedOf(blocked).uncertainty!;
  uncertainty.conditioning.stage = "blocked-as-source";
  uncertainty.conditioning.adoptableAsSource = false;
  restampRecovery(blocked);
  refusedWith(
    createRecoveredMomentBeam({ measuredSource: sample.measuredSource, section: blocked }),
    "ensemble-recovery-mismatch",
    "forged blocked conditioning",
  );
});

test("P2 / recovered-source: a real clipped run is a stored refusal and hands back its own reasons", () => {
  const base = recoverySectionSample();
  const clipped = recoverySectionSample({
    train: { ...referenceTrainBody(base.fit), optic: { kind: "thin-lens", focalLengthMm: 50, apertureRadiusMm: 0.05 } },
  });
  assert.equal(clipped.sectionWithoutBeam.recovered?.status, "refused");

  const result = createRecoveredMomentBeam({ measuredSource: clipped.measuredSource, section: clipped.sectionWithoutBeam });
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.deepEqual(result.reasons, ["aperture-clipped"]);
});

test("P2 / recovered-source: a noted train without a calculated outcome builds nothing", () => {
  const sample = recoverySectionSample();
  const noted: SourceRecoveryProjectSection = { ...structuredClone(sample.sectionWithoutBeam), recovered: null };
  const result = createRecoveredMomentBeam({ measuredSource: sample.measuredSource, section: noted });
  assert.deepEqual(result.ok ? [] : result.reasons, ["recovery-not-calculated"]);
});

test("P2 / recovered-source: a real undetermined model and an undeclared dependence are refused with the recalculated reasons", () => {
  // An honest undetermined verdict: the same evidence under an unconfirmed axes declaration.
  const undetermined = recoverySectionSample({ axes: "unconfirmed" });
  assert.equal(undetermined.model.status, "undetermined");
  const undeterminedResult = createRecoveredMomentBeam({
    measuredSource: undetermined.measuredSource,
    section: undetermined.sectionWithoutBeam,
  });
  const reasons = refusedWith(undeterminedResult, "coupling-evidence-unavailable", "undetermined model");
  assert.ok(reasons.includes("model-unconfirmed"), reasons.join(", "));

  // A sampling declaration that leaves the dependence open releases no source.
  const unspecified = recoverySectionSample({
    sampling: { schemaVersion: "1", geometryDependence: "unspecified", measurementIndependenceConfirmed: true },
  });
  refusedWith(
    createRecoveredMomentBeam({ measuredSource: unspecified.measuredSource, section: unspecified.sectionWithoutBeam }),
    "geometry-dependence-unknown",
    "unspecified dependence",
  );
});

test("P2 / recovered-source: an edited model verdict is model-unconfirmed, an edited evidence body a record the validator refuses", () => {
  const sample = recoverySectionSample();

  const coupled = structuredClone(sample.sectionWithoutBeam);
  coupled.model.status = "coupled";
  coupled.model.reasons = ["coupled-source-unsupported", "significant-cross-moments"];
  restampRecovery(coupled);
  refusedWith(createRecoveredMomentBeam({ measuredSource: sample.measuredSource, section: coupled }), "model-unconfirmed", "coupled verdict");

  const declared = structuredClone(sample.sectionWithoutBeam);
  declared.model.axes = "unconfirmed";
  restampRecovery(declared);
  refusedWith(createRecoveredMomentBeam({ measuredSource: sample.measuredSource, section: declared }), "model-unconfirmed", "undeclared axes");

  // The body changes while both stamps keep the old value: only recomputation can notice it.
  const evidence = structuredClone(sample.sectionWithoutBeam);
  evidence.model.evidence.aggregationOptions = { ...evidence.model.evidence.aggregationOptions, nullDraws: 8 };
  refusedWith(createRecoveredMomentBeam({ measuredSource: sample.measuredSource, section: evidence }), "recovery-record-invalid", "edited evidence body");
});

test("P2 / recovered-source: a record of another calculation version is asked for recalculation and accused of nothing", () => {
  const sample = recoverySectionSample();
  const older = structuredClone(sample.sectionWithoutBeam);
  calculatedOf(older).calculationVersion = "2";
  restampRecovery(older);
  const result = createRecoveredMomentBeam({ measuredSource: sample.measuredSource, section: older });
  assert.deepEqual(result.ok ? [] : result.reasons, ["recovery-recalculation-required"]);
});

test("P2 / recovered-source: applies the handed-over power and creation timestamp, and neither moves the physics", () => {
  const sample = recoverySectionSample();
  const createdAt = "2026-09-22T15:30:00.000Z";

  const result = createRecoveredMomentBeam({
    measuredSource: sample.measuredSource,
    section: sample.sectionWithoutBeam,
    options: { powerW: 25.5, createdAt },
  });
  assert.equal(result.ok, true, result.ok ? "" : result.reasons.join(", "));
  if (!result.ok) return;
  assert.equal(result.beam.powerW, 25.5);
  assert.equal(result.beam.provenance?.createdAt, createdAt);
  assert.notEqual(createdAt, SECTION_FIXTURE_CREATED_AT);
  const reference = sample.beam!;
  for (const field of ["d4SigmaDiameterXmm", "d4SigmaDiameterYmm", "waistPositionXmm", "waistPositionYmm", "m2x", "m2y"] as const) {
    assert.equal(result.beam[field], reference[field], field);
  }
  const provenance = result.beam.provenance;
  const referenceProvenance = reference.provenance;
  if (provenance?.schemaVersion !== "2" || referenceProvenance?.schemaVersion !== "2") throw new Error("expected version-2 provenance");
  assert.equal(provenance.recoveryDigest, referenceProvenance.recoveryDigest);
});

test("P2 / recovered-source: provenance facts come from the checked fit and evidence; an edited or foreign fit builds no source", () => {
  const sample = recoverySectionSample();
  const result = createRecoveredMomentBeam({ measuredSource: sample.measuredSource, section: sample.sectionWithoutBeam });
  assert.equal(result.ok, true, result.ok ? "" : result.reasons.join(", "));
  if (!result.ok) return;
  const prov = result.beam.provenance;
  if (prov === undefined || prov.schemaVersion !== "2") throw new Error("expected version-2 provenance");
  assert.equal(prov.source, sample.model.evidence.source);
  assert.equal(prov.fitStatusX, sample.fit.x.fitStatus === "ready" ? "ready" : "review");
  assert.equal(prov.fitStatusY, sample.fit.y.fitStatus === "ready" ? "ready" : "review");
  assert.equal(prov.m2CanonicalizedX, sample.fit.x.m2CanonicalizedNominal === true);
  assert.equal(prov.m2CanonicalizedY, sample.fit.y.m2CanonicalizedNominal === true);

  // A fit verdict edited behind the archived stamp: the stamp does not reproduce.
  const edited = structuredClone(sample.measuredSource);
  edited.campaign.x.fitStatus = "review";
  refusedWith(createRecoveredMomentBeam({ measuredSource: edited, section: sample.sectionWithoutBeam }), "fit-unconfirmed", "edited fit");

  // A fit the identity does not name is another fit.
  const foreign = structuredClone(sample.measuredSource);
  foreign.campaign.fingerprint = `${foreign.campaign.fingerprint.slice(1)}0`;
  refusedWith(createRecoveredMomentBeam({ measuredSource: foreign, section: sample.sectionWithoutBeam }), "fit-unconfirmed", "foreign fit");
});

test("H1: the factory reaches the validator through its memo - an unchanged clone costs no recalculation", () => {
  const sample = recoverySectionSample();
  const first = createRecoveredMomentBeam({ measuredSource: sample.measuredSource, section: sample.sectionWithoutBeam });
  assert.equal(first.ok, true, first.ok ? "" : first.reasons.join(", "));

  const before = sourceRecoveryReplayCounts();
  const clone = JSON.parse(JSON.stringify({ measuredSource: sample.measuredSource, section: sample.sectionWithoutBeam }));
  const again = createRecoveredMomentBeam({ measuredSource: clone.measuredSource, section: clone.section });
  assert.equal(again.ok, true, again.ok ? "" : again.reasons.join(", "));
  const after = sourceRecoveryReplayCounts();
  assert.equal(after.ensembleRuns - before.ensembleRuns, 0, "an unchanged clone ran the ensemble again");
  assert.equal(after.modelRuns - before.modelRuns, 0, "an unchanged clone ran the model gate again");
  assert.equal(after.memoHits - before.memoHits, 1);
});

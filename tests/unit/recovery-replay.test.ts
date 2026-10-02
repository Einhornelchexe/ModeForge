import assert from "node:assert/strict";
import test from "node:test";
import type { BeamInput } from "../../packages/core/src/index.ts";
import type { CausticCampaignFit, MeasuredSourceEnsemble } from "../../packages/caustic/src/contracts.ts";
import { bytesToBase64, decodeEnsembleTuples } from "../../packages/caustic/src/ensemble.ts";
import { fitAggregatedCampaign } from "../../packages/caustic/src/fit.ts";
import { campaignFitFingerprint, fingerprintOf } from "../../packages/caustic/src/fingerprint.ts";
import { createRecoveredMomentBeam } from "../../packages/caustic/src/recovered-source.ts";
import {
  RECOVERY_CALCULATION_VERSION,
  type RecoveryModelReason,
  type RecoveryModelStatus,
  type SourceRecoveryProjectSection,
  type StoredRecoveryCalculated,
} from "../../packages/caustic/src/recovery-contracts.ts";
import {
  checkRecoveredBeamBinding,
  validateSourceRecovery,
} from "../../packages/caustic/src/recovery-project.ts";
import { ARCHIVE_CALIBRATION, recoveryEvidenceSample } from "./recovery-evidence-fixture.ts";
import {
  recoverySectionSample,
  referenceTrainBody,
  restampEnsemble,
  restampRecovery,
  type RecoverySectionSample,
} from "./recovery-section-fixture.ts";

// ============================================================================
// Stage 5b - binding by recalculation (Plan/MESSSTRECKE_RUECKRECHNUNG_STUFE5 v4,
// "5b - Bindung durch Nachrechnen").
//
// Every record below comes out of the package's own runs
// (tests/unit/recovery-section-fixture.ts). Each test first shows that the
// UNCHANGED record is accepted, then edits exactly one thing - re-stamping
// every digest a forger can re-stamp - and shows that the recalculation, and
// only the recalculation, refuses it by name.
//
// The reason keys are written out as strings on purpose: the file must load
// against the code before stage 5b too, so that the same assertions can be
// shown red there (fail-before).
// ============================================================================

/** The fit stamp of the shipped example (Plan, "Fitkörper und Rechenprüfung"). */
// Stage 5d moved this pin: the example generator now draws the centroid jitter with the kernel
// hypot (scripts/regenerate-measured-examples.mjs:296), which differs from the native one by up to
// 1 ulp; the frame centroids, their fingerprints and the fit stamp followed. Widths are unchanged.
// Previous stamp: a11d3b70f66abf84c851ebd6bcf3e89bf05d2234f250edeb309e0ced4d029163.
const EXAMPLE_FIT_STAMP = "7dfaaf9ed8357281fd64aecb1712fdc8ac3ea1af8a35351d6814733bf22203bb";

type Validation = ReturnType<typeof validateSourceRecovery>;

function validate(section: unknown, measuredSource: unknown): Validation {
  return validateSourceRecovery(section, measuredSource);
}

function assertAccepted(result: Validation, context: string): void {
  assert.equal(result.ok, true, `${context}: ${result.ok ? "" : result.errors.join(" | ")}`);
}

function assertRefusedBy(result: Validation, key: string, context: string): string[] {
  assert.equal(result.ok, false, `${context}: the record was accepted, expected a refusal naming ${key}`);
  if (result.ok) return [];
  assert.ok(
    result.errors.some((error) => error.startsWith(`${key}: `)),
    `${context}: no finding named ${key}: ${result.errors.join(" | ")}`,
  );
  return result.errors;
}

function calculatedOf(section: SourceRecoveryProjectSection): StoredRecoveryCalculated {
  const recovered = section.recovered;
  if (recovered === null || recovered.status !== "calculated") {
    throw new Error("the fixture record is expected to carry a calculated outcome");
  }
  return recovered;
}

type MomentShape = Extract<BeamInput, { kind: "moment" }>;

function momentOf(beam: unknown): MomentShape {
  const candidate = beam as MomentShape | null;
  if (candidate === null || candidate.kind !== "moment") throw new Error("expected a moment beam");
  return candidate;
}

function float64Bytes(values: Float64Array, count: number): Uint8Array {
  const bytes = new Uint8Array(count * 8);
  const view = new DataView(bytes.buffer);
  for (let index = 0; index < count; index += 1) view.setFloat64(index * 8, values[index], true);
  return bytes;
}

/** Decodes the columns of an ensemble, lets `edit` change them, and writes them back. */
function editColumns(ensemble: MeasuredSourceEnsemble, edit: (columns: ReturnType<typeof decodeEnsembleTuples>) => void): void {
  const columns = decodeEnsembleTuples(ensemble);
  edit(columns);
  const count = columns.count;
  const tuples = ensemble.tuples;
  tuples.w0xMm = bytesToBase64(float64Bytes(columns.w0xMm, count));
  tuples.w0yMm = bytesToBase64(float64Bytes(columns.w0yMm, count));
  tuples.z0xMm = bytesToBase64(float64Bytes(columns.z0xMm, count));
  tuples.z0yMm = bytesToBase64(float64Bytes(columns.z0yMm, count));
  tuples.m2x = bytesToBase64(float64Bytes(columns.m2x, count));
  tuples.m2y = bytesToBase64(float64Bytes(columns.m2y, count));
  if (columns.wavelengthUm) tuples.wavelengthUm = bytesToBase64(float64Bytes(columns.wavelengthUm, count));
  if (columns.zScale) tuples.zScale = bytesToBase64(float64Bytes(columns.zScale, count));
  if (columns.zOffsetMm) tuples.zOffsetMm = bytesToBase64(float64Bytes(columns.zOffsetMm, count));
  tuples.flags = bytesToBase64(new Uint8Array(columns.flags));
}

// ----------------------------------------------------------------------------
// Fit projection
// ----------------------------------------------------------------------------

test("fit projection: the archived example reproduces its stamp over the stamped body, not over its enrichment", () => {
  const { campaign, nominalGroups } = recoveryEvidenceSample();
  assert.equal(campaign.fingerprint, EXAMPLE_FIT_STAMP);

  // The whole enriched object (groups, frameGroups ride along) is not the body
  // that was stamped; the projection is.
  assert.notEqual(fingerprintOf(campaign), EXAMPLE_FIT_STAMP, "the enriched archive must not reproduce the stamp");
  assert.equal(campaignFitFingerprint(campaign), EXAMPLE_FIT_STAMP);

  // The projection is exactly the plan's field list.
  const expected = {
    schemaVersion: campaign.schemaVersion,
    x: campaign.x,
    y: campaign.y,
    xyDiagnostic: campaign.xyDiagnostic,
    sigmaAtRef: campaign.sigmaAtRef,
    includedGroupIds: campaign.includedGroupIds,
    excludedGroups: campaign.excludedGroups,
    campaignPlaneStatus: campaign.campaignPlaneStatus,
    source: campaign.source,
    wavelengthUm: campaign.wavelengthUm,
    zRefMm: campaign.zRefMm,
    fitWeightingUsed: campaign.fitWeightingUsed,
    campaignFingerprint: campaign.campaignFingerprint,
    warnings: campaign.warnings,
  };
  assert.equal(fingerprintOf(expected), EXAMPLE_FIT_STAMP);

  // A missing optional field is left out, not filled in.
  const { fitWeightingUsed: _weighting, ...withoutWeighting } = campaign;
  const { fitWeightingUsed: _expectedWeighting, ...expectedWithoutWeighting } = expected;
  assert.equal(campaignFitFingerprint(withoutWeighting as CausticCampaignFit), fingerprintOf(expectedWithoutWeighting));
  assert.notEqual(campaignFitFingerprint(withoutWeighting as CausticCampaignFit), EXAMPLE_FIT_STAMP);

  // A later enrichment does not move the stamp; an edited stamped field does.
  const enriched = { ...campaign, ensemble: { note: "rides along" } } as unknown as CausticCampaignFit;
  assert.equal(campaignFitFingerprint(enriched), EXAMPLE_FIT_STAMP);
  assert.notEqual(campaignFitFingerprint({ ...campaign, zRefMm: campaign.zRefMm + 1 }), EXAMPLE_FIT_STAMP);

  // A fresh fit is stamped exactly as before: the re-fit of the archived
  // groups carries the archived stamp, and the projection reproduces it.
  const refit = fitAggregatedCampaign({
    groups: nominalGroups,
    wavelengthUm: campaign.wavelengthUm,
    zRefMm: campaign.zRefMm,
    source: campaign.source,
    fitWeighting: "ols",
    calibration: ARCHIVE_CALIBRATION,
  });
  assert.equal(refit.fingerprint, EXAMPLE_FIT_STAMP);
  assert.equal(campaignFitFingerprint(refit), EXAMPLE_FIT_STAMP);
});

// ----------------------------------------------------------------------------
// 5-B1
// ----------------------------------------------------------------------------

test("5-B1: widths moved by 1 mm on the active, stored and nominal beam are refused as nominal-recovery-mismatch although every digest is re-stamped", () => {
  const sample = recoverySectionSample();
  assert.ok(sample.beam !== null, `the fixture has to release a source: ${sample.factoryReasons.join(", ")}`);

  // Unchanged positive control: section and active beam are accepted.
  assertAccepted(validate(sample.section, sample.measuredSource), "unchanged record");
  const active = momentOf(structuredClone(sample.beam));
  assert.equal(checkRecoveredBeamBinding(active, sample.section, sample.measuredSource).ok, true);

  const section = structuredClone(sample.section);
  const recovered = calculatedOf(section);
  const stored = momentOf(recovered.beam);
  const nominalBeam = momentOf(recovered.nominal.beam);
  for (const beam of [active, stored, nominalBeam]) {
    beam.d4SigmaDiameterXmm += 1;
    beam.d4SigmaDiameterYmm = (beam.d4SigmaDiameterYmm ?? beam.d4SigmaDiameterXmm) + 1;
  }
  // The axis bodies follow the widths (radius = width / 2), so the record stays
  // consistent in itself.
  recovered.nominal.x.w0Mm += 0.5;
  recovered.nominal.y.w0Mm += 0.5;
  recovered.nominal.x.d4SigmaDiameterMm += 1;
  recovered.nominal.y.d4SigmaDiameterMm += 1;
  restampRecovery(section);

  // The three copies agree with each other - and the three-place binding still
  // refuses them: it recalculates the section in the same call, and the
  // recalculated nominal beam is the one copy a forger cannot reach (stage 5b).
  const bound = checkRecoveredBeamBinding(active, section, sample.measuredSource);
  assert.equal(bound.ok, false, "three copies edited together must not stay bound");
  if (!bound.ok) assert.ok(bound.reasons.includes("nominal-recovery-mismatch"), bound.reasons.join(", "));

  const errors = assertRefusedBy(validate(section, sample.measuredSource), "nominal-recovery-mismatch", "moved widths");
  assert.ok(
    errors.some((error) => error.includes("sourceRecovery.recovered.nominal.beam.d4SigmaDiameterXmm")),
    errors.join(" | "),
  );
});

test("5-B1: the section before the factory (beam null) with invented nominal numbers is refused as well", () => {
  const sample = recoverySectionSample();
  assertAccepted(validate(sample.sectionWithoutBeam, sample.measuredSource), "unchanged record without beam");

  const section = structuredClone(sample.sectionWithoutBeam);
  const recovered = calculatedOf(section);
  const nominalBeam = momentOf(recovered.nominal.beam);
  nominalBeam.waistPositionXmm += 1;
  nominalBeam.m2x *= 1.01;
  restampRecovery(section);

  assertRefusedBy(validate(section, sample.measuredSource), "nominal-recovery-mismatch", "invented nominal numbers");
});

// ----------------------------------------------------------------------------
// 5-B2
// ----------------------------------------------------------------------------

test("5-B2: a fit status or canonicalization edited behind the archived stamp is refused by validator and factory", () => {
  const sample = recoverySectionSample();
  assertAccepted(validate(sample.section, sample.measuredSource), "unchanged record");
  const control = createRecoveredMomentBeam({ measuredSource: sample.measuredSource, section: sample.sectionWithoutBeam });
  assert.equal(control.ok, true, control.ok ? "" : control.reasons.join(", "));
  assert.equal(sample.fit.x.fitStatus, "ready");
  assert.equal(sample.fit.y.m2CanonicalizedNominal, false);

  const edits: [string, (fit: CausticCampaignFit) => void][] = [
    ["x.fitStatus ready -> review", (fit) => { fit.x.fitStatus = "review"; }],
    ["y.m2CanonicalizedNominal false -> true", (fit) => { fit.y.m2CanonicalizedNominal = true; }],
  ];
  for (const [name, edit] of edits) {
    const measuredSource = structuredClone(sample.measuredSource);
    edit(measuredSource.campaign);
    assert.equal(measuredSource.campaign.fingerprint, sample.fit.fingerprint, `${name}: the old stamp stays`);

    assertRefusedBy(validate(sample.section, measuredSource), "fit-fingerprint-mismatch", name);

    const built = createRecoveredMomentBeam({ measuredSource, section: sample.sectionWithoutBeam });
    assert.equal(built.ok, false, `${name}: the factory published a beam from an edited fit`);
    if (!built.ok) assert.ok(built.reasons.includes("fit-unconfirmed"), `${name}: ${built.reasons.join(", ")}`);
  }
});

test("5-B2: every stored model status the archived evidence does not reproduce is refused by validator and factory", () => {
  const cleared = recoverySectionSample();
  const unconfirmed = recoverySectionSample({ axes: "unconfirmed" });
  assert.equal(cleared.model.status, "compatible-assumption");
  assert.equal(unconfirmed.model.status, "undetermined");
  // Unchanged positive controls, one per declaration.
  assertAccepted(validate(cleared.sectionWithoutBeam, cleared.measuredSource), "cleared, unchanged");
  assertAccepted(validate(unconfirmed.section, unconfirmed.measuredSource), "unconfirmed, unchanged");

  const cases: { name: string; base: RecoverySectionSample; status: RecoveryModelStatus; reasons: RecoveryModelReason[] }[] = [
    {
      name: "coupled where the gate clears",
      base: cleared,
      status: "coupled",
      reasons: ["coupled-source-unsupported", "significant-cross-moments"],
    },
    { name: "undetermined where the gate clears", base: cleared, status: "undetermined", reasons: ["coupling-evidence-unavailable"] },
    {
      name: "compatible-assumption with a reason the gate does not give",
      base: cleared,
      status: "compatible-assumption",
      reasons: ["significant-cross-moments"],
    },
    {
      name: "compatible-assumption where the declared axes leave it undetermined",
      base: unconfirmed,
      status: "compatible-assumption",
      reasons: [],
    },
    { name: "undetermined with a reason the gate does not give", base: unconfirmed, status: "undetermined", reasons: ["insufficient-repeats"] },
  ];

  for (const entry of cases) {
    const section = structuredClone(entry.base.sectionWithoutBeam);
    section.model.status = entry.status;
    section.model.reasons = entry.reasons;
    restampRecovery(section);
    assertRefusedBy(validate(section, entry.base.measuredSource), "model-recovery-mismatch", entry.name);

    const built = createRecoveredMomentBeam({ measuredSource: entry.base.measuredSource, section });
    assert.equal(built.ok, false, `${entry.name}: the factory published a beam`);
    if (!built.ok) assert.ok(built.reasons.includes("model-unconfirmed"), `${entry.name}: ${built.reasons.join(", ")}`);
  }
});

// ----------------------------------------------------------------------------
// 5-B5 (replay part; the memo part lives in recovery-content-memo.test.ts)
// ----------------------------------------------------------------------------

test("5-B5: ensemble values, bands, tuple assignment, losses, method and conditioning edited with renewed digests are refused", () => {
  const sample = recoverySectionSample();
  assertAccepted(validate(sample.section, sample.measuredSource), "unchanged record");

  const edits: [string, (section: SourceRecoveryProjectSection) => void][] = [
    [
      "one recovered width value",
      (section) => {
        const ensemble = calculatedOf(section).uncertainty!.ensemble;
        editColumns(ensemble, (columns) => { columns.w0xMm[5] *= 1.001; });
        restampEnsemble(ensemble);
      },
    ],
    [
      "the tuple assignment (two tuples swapped in every column)",
      (section) => {
        const ensemble = calculatedOf(section).uncertainty!.ensemble;
        editColumns(ensemble, (columns) => {
          for (const column of [
            columns.w0xMm, columns.w0yMm, columns.z0xMm, columns.z0yMm, columns.m2x, columns.m2y,
            columns.wavelengthUm!, columns.zScale!, columns.zOffsetMm!,
          ]) {
            const held = column[3];
            column[3] = column[7];
            column[7] = held;
          }
          const flag = columns.flags[3];
          columns.flags[3] = columns.flags[7];
          columns.flags[7] = flag;
        });
        restampEnsemble(ensemble);
      },
    ],
    ["a combined band edge", (section) => { calculatedOf(section).uncertainty!.combinedBands.w0x.q975 += 1e-9; }],
    ["a train band edge", (section) => { calculatedOf(section).uncertainty!.trainBands.z0y.q16 -= 1e-9; }],
    ["the measurement band nominal", (section) => { calculatedOf(section).uncertainty!.measurementBands.m2x.nominal += 1e-12; }],
    ["the losses", (section) => { calculatedOf(section).uncertainty!.rejectionsByReason = { "aperture-clipped": 0 }; }],
    ["the method tag", (section) => { calculatedOf(section).uncertainty!.method = "recovery-nonlinear-ensemble-v0"; }],
    [
      "the conditioning spread",
      (section) => { calculatedOf(section).uncertainty!.conditioning.waistSpread *= 1.5; },
    ],
  ];

  for (const [name, edit] of edits) {
    const section = structuredClone(sample.section);
    edit(section);
    restampRecovery(section);
    assertRefusedBy(validate(section, sample.measuredSource), "ensemble-recovery-mismatch", name);
  }
});

// ----------------------------------------------------------------------------
// 5-B6
// ----------------------------------------------------------------------------

test("5-B6: the calculation version is 5", () => {
  // stage 5c: "4" -> "5", declared axes reach the gate and the H-03 conservative bound
  assert.equal(RECOVERY_CALCULATION_VERSION, "5");
});

test("5-B6: honest records of calculation versions 2, 3 and 4 are answered with the recalculation reason and nothing else", () => {
  const sample = recoverySectionSample();
  const clipped = recoverySectionSample({
    train: {
      ...referenceTrainBody(sample.fit),
      optic: { kind: "thin-lens", focalLengthMm: 50, apertureRadiusMm: 0.05 },
    },
  });
  assert.equal(clipped.section.recovered?.status, "refused", "the clipping train has to produce a stored refusal");

  const records: [string, SourceRecoveryProjectSection, unknown][] = [
    ["calculated with beam", sample.section, sample.measuredSource],
    ["calculated before the factory", sample.sectionWithoutBeam, sample.measuredSource],
    ["refused", clipped.section, clipped.measuredSource],
  ];
  for (const [name, base, measuredSource] of records) {
    // Unchanged positive control under the current version.
    assertAccepted(validate(base, measuredSource), `${name}, current version`);
    for (const version of ["2", "3", "4"]) {
      const section = structuredClone(base);
      section.recovered!.calculationVersion = version;
      restampRecovery(section);
      const result = validate(section, measuredSource);
      assert.equal(result.ok, false, `${name}, version ${version}: accepted`);
      if (result.ok) continue;
      assert.equal(result.errors.length, 1, `${name}, version ${version}: ${result.errors.join(" | ")}`);
      assert.ok(
        result.errors[0]!.startsWith("recovery-recalculation-required: "),
        `${name}, version ${version}: ${result.errors[0]}`,
      );
    }
  }
});

test("5-B6: the reason a246958 moved - a version-2 record keeps its 'insensitive' and is asked for recalculation, not accused of a nominal mismatch", () => {
  // A lens of f = 1e9 mm leaves the recovered waist flat over the whole scanned
  // entry range. Before a246958 the position search called that `insensitive`;
  // since then it is `undetermined` unless a certificate bounds it, with every
  // number unchanged (probe against a246958^: widths identical, reason
  // `insensitive` -> `undetermined`). That moved a core output for the same
  // inputs - the version rule's trigger.
  const base = recoverySectionSample();
  const flat = recoverySectionSample({
    train: {
      ...referenceTrainBody(base.fit),
      optic: { kind: "thin-lens", focalLengthMm: 1e9, apertureRadiusMm: 25 },
    },
  });
  assert.ok(flat.nominal !== null);
  assert.equal(flat.nominal.conditioning.neededEntryZReason, "undetermined");
  assert.equal(flat.nominal.conditioning.neededEntryZMm, null);
  assertAccepted(validate(flat.section, flat.measuredSource), "the version-4 record");

  // The record the code before a246958 wrote: the same numbers, `insensitive`.
  const written = structuredClone(flat.section);
  const recovered = calculatedOf(written);
  recovered.nominal.conditioning.neededEntryZReason = "insensitive";
  if (recovered.uncertainty !== null) recovered.uncertainty.conditioning.neededEntryZReason = "insensitive";

  const asVersion2 = structuredClone(written);
  asVersion2.recovered!.calculationVersion = "2";
  restampRecovery(asVersion2);
  const answer = validate(asVersion2, flat.measuredSource);
  assert.equal(answer.ok, false);
  if (!answer.ok) {
    assert.deepEqual(
      answer.errors.map((error) => error.split(": ")[0]),
      ["recovery-recalculation-required"],
      answer.errors.join(" | "),
    );
  }

  // The same body claimed as the current version is exactly the accusation the
  // version rule exists to avoid for honest old records.
  const asCurrent = structuredClone(written);
  asCurrent.recovered!.calculationVersion = RECOVERY_CALCULATION_VERSION;
  restampRecovery(asCurrent);
  const errors = assertRefusedBy(validate(asCurrent, flat.measuredSource), "nominal-recovery-mismatch", "claimed as current");
  assert.ok(errors.some((error) => error.includes("neededEntryZReason")), errors.join(" | "));
});

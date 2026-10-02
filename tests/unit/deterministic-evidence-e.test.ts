import assert from "node:assert/strict";
import test from "node:test";
import { dmath } from "../../packages/core/src/index.ts";
import type {
  CausticFrameObservation,
  CausticGroupInput,
  CausticPlaneGroup,
} from "../../packages/caustic/src/contracts.ts";
import {
  assessRecoveryAxisModel,
  bindRecoveryEvidenceToFit,
} from "../../packages/caustic/src/recovery-coupling.ts";
import {
  buildRecoveryModelEvidence,
  checkArchivedEvidenceNumbers,
  reconstructPreservedFitOrder,
  type BuildRecoveryModelEvidenceInput,
  type PreservedFitOrder,
} from "../../packages/caustic/src/recovery-evidence.ts";
import { ARCHIVE_CALIBRATION, recoveryEvidenceSample } from "./recovery-evidence-fixture.ts";

// ---------------------------------------------------------------------------
// Stage 5d, Lane E: deterministic evidence error propagation and required numeric checks.
//
// 1. Error propagation: contract errors (DeterministicSqrtError with code
//    DETERMINISTIC_SQRT_SEED_OUT_OF_RANGE) must never be swallowed or converted
//    into generic rejections/findings. They must propagate to the caller.
// 2. Schema-dependent numeric checks (§9): all required numeric fields in archived
//    frames and nominal groups must be verified before export and after import,
//    including tuples and optional sub-bodies. Permissible nulls remain allowed;
//    missing required numbers are named by frame/group and dotted field path;
//    no NaN origin is claimed from a serialized null.
// ---------------------------------------------------------------------------

function exampleOrder(): PreservedFitOrder {
  const { campaign, frameGroups, ensemble } = recoveryEvidenceSample();
  return {
    schemaVersion: "1",
    wavelengthUm: campaign.wavelengthUm,
    zRefMm: campaign.zRefMm,
    groups: structuredClone(frameGroups),
    source: campaign.source,
    fitWeighting: "ols",
    calibration: structuredClone(ARCHIVE_CALIBRATION),
    ensembleDraws: ensemble.nDraws,
  };
}

function exampleInput(): BuildRecoveryModelEvidenceInput {
  const { campaign, nominalGroups } = recoveryEvidenceSample();
  return {
    fit: structuredClone(campaign),
    nominalGroups: structuredClone(nominalGroups),
    fitInput: exampleOrder(),
  };
}

// ============================================================================
// Task 1: Error propagation through all four catch sites
// ============================================================================

test("catch site 1 (recovery-coupling.ts:359): DeterministicSqrtError propagates through bindRecoveryEvidenceToFit", () => {
  // Call path:
  // bindRecoveryEvidenceToFit -> reproducesNominalGroup -> aggregateCausticPlaneGroup -> dmath.sqrt
  // The catch at recovery-coupling.ts:359 must rethrow DeterministicSqrtError rather than returning false.
  const sample = recoveryEvidenceSample();
  const origMathSqrt = Math.sqrt;
  try {
    // Monkeypatch seed generator: return a seed so far off that DeterministicSqrtError is raised
    Math.sqrt = () => 1.0;
    assert.throws(
      () => {
        bindRecoveryEvidenceToFit({ fit: sample.campaign, evidence: sample.evidence });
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

test("catch site 2 (recovery-coupling.ts:605): DeterministicSqrtError propagates through assessRecoveryAxisModel", () => {
  // Call path:
  // assessRecoveryAxisModel -> canonicalRecoveryEvidenceDigest -> access evidence.groups
  // The catch at recovery-coupling.ts:605 must rethrow DeterministicSqrtError rather than returning undetermined.
  const sample = recoveryEvidenceSample();
  const evilEvidence = {
    ...sample.evidence,
    get groups(): CausticGroupInput[] {
      // Trigger contract error directly via certifiedSqrtWithSeed
      dmath.certifiedSqrtWithSeed(100, () => 1.0);
      return sample.evidence.groups;
    },
  };

  assert.throws(
    () => {
      assessRecoveryAxisModel({ fit: sample.campaign, evidence: evilEvidence, axesDeclared: "lab-decoupled" });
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
});

test("catch site 3 (recovery-evidence.ts:705): DeterministicSqrtError propagates through buildRecoveryModelEvidence", () => {
  // Call path:
  // buildRecoveryModelEvidence -> verifyFitOrder -> aggregateCausticPlaneGroup -> dmath.sqrt
  // The catch at recovery-evidence.ts:705 must rethrow DeterministicSqrtError rather than adding a mismatch refusal.
  const input = exampleInput();
  const origMathSqrt = Math.sqrt;
  try {
    Math.sqrt = () => 1.0;
    assert.throws(
      () => {
        buildRecoveryModelEvidence(input);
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

test("catch site 4 (recovery-evidence.ts:1038): DeterministicSqrtError propagates through reconstructPreservedFitOrder", () => {
  // Call path:
  // reconstructPreservedFitOrder -> generateMeasuredSourceEnsemble -> dmath.sqrt
  // The catch at recovery-evidence.ts:1038 must rethrow DeterministicSqrtError rather than adding an ensemble mismatch refusal.
  const sample = recoveryEvidenceSample();
  const base = {
    fit: sample.campaign,
    nominalGroups: sample.nominalGroups,
    frameGroups: sample.frameGroups,
    calibration: ARCHIVE_CALIBRATION,
    ensemble: sample.ensemble,
  };

  const origMathSqrt = Math.sqrt;
  try {
    // We only monkeypatch during generateMeasuredSourceEnsemble by wrapping Math.sqrt after verifyFitOrder passes
    let callCount = 0;
    Math.sqrt = (x: number) => {
      callCount++;
      // After verification has aggregated groups (approx ~20-50 sqrt calls), trigger the error during ensemble generation
      if (callCount > 100) return 1.0;
      return origMathSqrt(x);
    };

    assert.throws(
      () => {
        reconstructPreservedFitOrder(base);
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

// ============================================================================
// Task 2: Required numeric checks (§9)
// ============================================================================

test("§9 positive control: finite reference evidence passes numeric check without error", () => {
  const sample = recoveryEvidenceSample();
  const result = checkArchivedEvidenceNumbers(sample.evidence);
  assert.equal(result.ok, true, "reference evidence must pass numeric validation");

  const built = buildRecoveryModelEvidence(exampleInput());
  assert.equal(built.ok, true, "building reference evidence must succeed");
});

test("§9 real frames without noise model: permissible nulls pass, missing numbers are refused", () => {
  const sample = recoveryEvidenceSample();
  const frameGroups: CausticGroupInput[] = structuredClone(sample.frameGroups);
  const targetFrame = frameGroups[0]!.frames[0]!;

  // Frame without noise model: available false, scatter percentages and variances null
  targetFrame.noise = {
    ...targetFrame.noise,
    available: false,
    widthScatterPercentX: null as unknown as number,
    widthScatterPercentY: null as unknown as number,
    sVarianceMm4X: null as unknown as number,
    sVarianceMm4Y: null as unknown as number,
  };

  const nominalGroups: CausticPlaneGroup[] = structuredClone(sample.nominalGroups);
  nominalGroups[0]!.s.x.varianceMm4 = null as unknown as number;
  nominalGroups[0]!.s.y.varianceMm4 = null as unknown as number;

  const validEvidence = {
    ...sample.evidence,
    groups: frameGroups,
    nominalGroups,
  };
  const passCheck = checkArchivedEvidenceNumbers(validEvidence);
  assert.equal(passCheck.ok, true, "inactive noise model with permissible nulls must pass");

  // Missing required number: sigmaBCounts is null
  targetFrame.noise.sigmaBCounts = null as unknown as number;
  const failCheck = checkArchivedEvidenceNumbers(validEvidence);
  assert.equal(failCheck.ok, false, "null sigmaBCounts must be refused");
  if (!failCheck.ok) {
    const error = failCheck.errors.find((e) => e.path === "groups[0].frames[0].noise.sigmaBCounts");
    assert.ok(error !== undefined, "error must be at groups[0].frames[0].noise.sigmaBCounts");
    assert.equal(error.code, "evidence-input-unavailable", "must have code evidence-input-unavailable");
    assert.equal(error.frameId, targetFrame.frameId, "must name the frame");
    assert.equal(error.groupId, frameGroups[0]!.groupId, "must name the group");
  }
});

test("§9 blocked moments: permissible nulls in sweep variants and blocked groups pass", () => {
  const sample = recoveryEvidenceSample();
  const frameGroups: CausticGroupInput[] = structuredClone(sample.frameGroups);
  const targetFrame = frameGroups[0]!.frames[0]!;

  // Sweep variants with blocked / unavailable moments
  targetFrame.sweep.variants = [
    {
      label: "1.00x",
      sizeFactor: 1.0,
      shiftXPx: 0,
      shiftYPx: 0,
      clamped: false,
      covXxMm2: null,
      covYyMm2: null,
      covXyMm2: null,
      centroidXmm: null,
      centroidYmm: null,
      signalCounts: null,
      finiteCoverage: null,
      legacyD4SigmaMajorPx: null,
      legacyD4SigmaMinorPx: null,
    },
  ];

  // Blocked nominal group with null second moments and null jitter
  const nominalGroups: CausticPlaneGroup[] = structuredClone(sample.nominalGroups);
  nominalGroups[0]!.planeStatus = "blocked";
  nominalGroups[0]!.s.x.valueMm2 = null as unknown as number;
  nominalGroups[0]!.s.x.varianceMm4 = null as unknown as number;
  nominalGroups[0]!.s.y.valueMm2 = null as unknown as number;
  nominalGroups[0]!.s.y.varianceMm4 = null as unknown as number;
  nominalGroups[0]!.jitter.qNoiseMm2 = null;
  nominalGroups[0]!.jitter.qSampleMm2 = null;
  nominalGroups[0]!.jitter.psd = null;
  nominalGroups[0]!.jitter.detection = null;
  nominalGroups[0]!.delivered = { sample: null, population: null };

  const validEvidence = {
    ...sample.evidence,
    groups: frameGroups,
    nominalGroups,
  };
  const passCheck = checkArchivedEvidenceNumbers(validEvidence);
  assert.equal(passCheck.ok, true, "blocked moments with permissible nulls must pass");

  // An active nominal group with null s.x.valueMm2 is NOT permissible
  nominalGroups[1]!.planeStatus = "usable";
  nominalGroups[1]!.s.x.valueMm2 = null as unknown as number;
  const failCheck = checkArchivedEvidenceNumbers(validEvidence);
  assert.equal(failCheck.ok, false, "active group with null s.x.valueMm2 must be refused");
  if (!failCheck.ok) {
    const error = failCheck.errors.find((e) => e.path === "nominalGroups[1].s.x.valueMm2");
    assert.ok(error !== undefined, "error must name nominalGroups[1].s.x.valueMm2");
    assert.equal(error.code, "evidence-input-unavailable");
    assert.equal(error.groupId, nominalGroups[1]!.groupId);
  }
});

test("§9 state before and after JSON clone: valid passes, missing number refused, NaN serialized to null", () => {
  const sample = recoveryEvidenceSample();

  // 1. Untouched evidence passes before and after JSON round-trip
  const preClone = checkArchivedEvidenceNumbers(sample.evidence);
  assert.equal(preClone.ok, true, "pre-clone passes");

  const cloned = JSON.parse(JSON.stringify(sample.evidence));
  const postClone = checkArchivedEvidenceNumbers(cloned);
  assert.equal(postClone.ok, true, "post-clone passes");

  // 2. Missing required number field (delete frame widths.wxMm)
  const missingDraft = structuredClone(sample.evidence);
  delete (missingDraft.groups[0]!.frames[0]!.widths as Record<string, unknown>).wxMm;

  const preMissing = checkArchivedEvidenceNumbers(missingDraft);
  assert.equal(preMissing.ok, false, "pre-clone missing number is refused");
  if (!preMissing.ok) {
    const error = preMissing.errors.find((e) => e.path === "groups[0].frames[0].widths.wxMm");
    assert.ok(error !== undefined);
    assert.equal(error.code, "evidence-input-unavailable");
  }

  const clonedMissing = JSON.parse(JSON.stringify(missingDraft));
  const postMissing = checkArchivedEvidenceNumbers(clonedMissing);
  assert.equal(postMissing.ok, false, "post-clone missing number is refused");
  if (!postMissing.ok) {
    const error = postMissing.errors.find((e) => e.path === "groups[0].frames[0].widths.wxMm");
    assert.ok(error !== undefined);
    assert.equal(error.code, "evidence-input-unavailable");
  }

  // 3. In-memory NaN in required number field
  const nanDraft = structuredClone(sample.evidence);
  nanDraft.groups[0]!.frames[0]!.widths.wxMm = Number.NaN;

  // Before clone: in-memory NaN is refused as evidence-nonfinite-number by collectUnarchivable
  const preNan = checkArchivedEvidenceNumbers(nanDraft);
  assert.equal(preNan.ok, false, "pre-clone NaN is refused");
  if (!preNan.ok) {
    const error = preNan.errors.find((e) => e.path === "groups[0].frames[0].widths.wxMm");
    assert.ok(error !== undefined);
    assert.equal(error.code, "evidence-nonfinite-number", "pre-clone must be evidence-nonfinite-number");
  }

  // After clone: JSON stringify converts NaN to null.
  // Because widths.wxMm is a required number, the post-clone check sees null and refuses with
  // evidence-input-unavailable; NO NaN origin is claimed!
  const clonedNan = JSON.parse(JSON.stringify(nanDraft));
  assert.equal(clonedNan.groups[0]!.frames[0]!.widths.wxMm, null, "JSON serialized NaN to null");

  const postNan = checkArchivedEvidenceNumbers(clonedNan);
  assert.equal(postNan.ok, false, "post-clone null is refused");
  if (!postNan.ok) {
    const error = postNan.errors.find((e) => e.path === "groups[0].frames[0].widths.wxMm");
    assert.ok(error !== undefined);
    assert.equal(error.code, "evidence-input-unavailable", "must refuse as unavailable, NOT nonfinite");
    assert.doesNotMatch(error.detail, /NaN/i, "must not claim NaN origin from transported null");
  }
});

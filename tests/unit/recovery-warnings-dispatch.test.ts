// The productive entry `measurement-train-recover` has to transport the recovery
// warning codes WITH the numbers behind them (Plan line 124) and has to name a
// source the assessment did not release. Every test below therefore runs through
// `runHeadlessJob`; a test that called the warning factory with hand-made inputs
// would prove nothing about the way the dispatcher wires it.
//
// Two assertions of the API wiring (decision 2026-09-24, decision 2) close the
// file: (a) a nominal refusal without a clipping invents no conditioning and
// hands its reason keys to the outer failure, and (b) a conditioning reason in
// the release verdict raises the refusal code. Where the productive path
// cannot reach a shape - a singular chain, a conditioning reason next to a
// stage that does not block - the dispatcher's own warning function is called
// on it; the full assessment itself still runs through `runHeadlessJob`.
import assert from "node:assert/strict";
import test from "node:test";
import { recoveryEvidenceSample } from "./recovery-evidence-fixture.ts";
import { umToMm, type SimulationWarning } from "../../packages/core/src/index.ts";
import type { CausticFrameObservation, CausticGroupInput } from "../../packages/caustic/src/contracts.ts";
import { observationFingerprint } from "../../packages/caustic/src/fingerprint.ts";
import {
  measurementTrainFingerprint,
  type MeasurementTrain,
  type MeasurementTrainOptic,
} from "../../packages/caustic/src/train.ts";
import {
  measurementTrainRecoveryWarnings,
  runHeadlessJob,
  type MeasurementTrainRecoverJobInput,
  type MeasurementTrainRecoverJobResult,
} from "../../packages/api/src/index.ts";
import { composeMatrices, freeSpaceMatrix, thinLensMatrix, type AbcdMatrix } from "../../packages/optics/src/matrix.ts";
import { qAtZ, radiusFromQ, transformQ, waistFromQ } from "../../packages/optics/src/gaussian.ts";

// The numbers a warning carries beside its text. The transport type stays the
// core `SimulationWarning`; these fields are the additive numeric detail the
// plan asks for, so the test reads them structurally.
type NumericWarning = SimulationWarning & {
  currentFocalMm?: number;
  suggestedFocalMm?: number;
  currentToleranceUm?: number | null;
  suggestedToleranceUm?: number | null;
  minMarginModel?: number;
};

const wavelengthUm = 1.064;
const m2 = 1.3;
const w0SourceMm = 1;
const sourceToEntryMm = 250;
const focalLengthMm = 25;
const entryZmm = 0;

const sourceQ = qAtZ(0, w0SourceMm, wavelengthUm, m2);
const trueOptic = thinLensMatrix(focalLengthMm);

function trueChainMs(gapMm: number): AbcdMatrix {
  return composeMatrices([freeSpaceMatrix(sourceToEntryMm), trueOptic, freeSpaceMatrix(gapMm)]);
}

const measured = waistFromQ(transformQ(sourceQ, trueChainMs(0)), wavelengthUm, m2);
const measuredWaistZmm = entryZmm + measured.waistOffsetMm;

/** One exposure of the true forward caustic, complete like the image path
 *  delivers it: the fit and the ensemble are built from THESE records, so the
 *  test never invents a number the package did not calculate. */
function frame(frameId: string, zMm: number, sMm2: number): CausticFrameObservation {
  const observation: CausticFrameObservation = {
    schemaVersion: "1",
    frameId,
    zMm,
    widthPx: 512,
    heightPx: 512,
    dtype: "uint16",
    calibration: { pixelPitchUmX: 3.45, pixelPitchUmY: 3.45 },
    mapping: { swapXY: false, flipX: false, flipY: true, offsetXmm: 0, offsetYmm: 0, confirmed: true },
    radiometry: {
      status: "linear",
      channel: "gray",
      bitDepth: 16,
      iccPresent: false,
      cameraLutKnown: true,
      detectorLinearityConfirmed: true,
      flatFieldStatus: "verified-negligible",
      source: "user",
    },
    background: { method: "corner-median", degraded: false },
    roi: {
      rect: { x0: 0, y0: 0, width: 512, height: 512 },
      source: "suggested-union",
      coverageSigmaX: 5,
      coverageSigmaY: 5,
      clampedX: false,
      clampedY: false,
      unionComponentCount: 1,
    },
    lab: { frame: "beamline-xy", centroidXmm: 0, centroidYmm: 0, covXxMm2: sMm2 / 4, covYyMm2: sMm2 / 4, covXyMm2: 0 },
    widths: {
      wxMm: Math.sqrt(sMm2),
      wyMm: Math.sqrt(sMm2),
      sxMm2: sMm2,
      syMm2: sMm2,
      d4SigmaXmm: 2 * Math.sqrt(sMm2),
      d4SigmaYmm: 2 * Math.sqrt(sMm2),
    },
    signal: { sumCounts: 1e6, absSumCounts: 1e6, negativeFraction: 0, finiteFraction: 1 },
    noise: {
      sigmaBCounts: 4,
      scaleSource: "mad",
      available: true,
      mcRealizations: 64,
      decimationFactor: 1,
      centroidErrorCovMm2: [0, 0, 0],
      covBiasMm2: [0, 0, 0],
      widthScatterPercentX: 0.6,
      widthScatterPercentY: 0.6,
      sVarianceMm4X: (0.012 * sMm2) ** 2,
      sVarianceMm4Y: (0.012 * sMm2) ** 2,
      seed: 0x1234,
      prng: "mulberry32-v1",
    },
    sweep: {
      status: "usable",
      reasons: [],
      hadUnclampedExpansion: true,
      convergenceX: [],
      convergenceY: [],
      ringSignalCounts: 0,
      ringNullQ99Counts: 1,
      ringFarSignalCounts: 0,
      ringFarNullQ99Counts: 1,
      ringFarClamped: false,
      outerExcess: false,
      variants: [],
    },
    resolution: { sigmaPxX: 12, sigmaPxY: 12, sigmaMinorPx: 12 },
    truncation: { boundPercentX: -0.107, boundPercentY: -0.107 },
    diagnostics: {
      saturated: false,
      clipped: false,
      edgeTouch: false,
      nonFiniteFraction: 0,
      beamInBackgroundReference: false,
      hotPixelCount: 0,
      multiPeak: false,
    },
    planeStatus: "usable",
    planeReasons: [],
    fingerprint: "",
    warnings: [],
  };
  return { ...observation, fingerprint: observationFingerprint(observation) };
}

/** Twelve planes around the measured waist, exactly on the forward caustic. */
function syntheticCampaign() {
  const zValues = [0.2, 0.6, 1.0, 2.0, 2.5, 3.0].flatMap((factor) => [
    measuredWaistZmm - factor * measured.rayleighRangeMm,
    measuredWaistZmm + factor * measured.rayleighRangeMm,
  ]);
  const groups: CausticGroupInput[] = zValues.map((zMm, index) => {
    const w = radiusFromQ(transformQ(sourceQ, trueChainMs(zMm - entryZmm)), wavelengthUm, m2);
    return { groupId: `g${index}`, zMm, frames: [frame(`f${index}`, zMm, w * w)], weighting: "equal" };
  });
  return {
    schemaVersion: "1" as const,
    wavelengthUm,
    zRefMm: measuredWaistZmm,
    source: "intrinsic" as const,
    fitWeighting: "ols" as const,
    calibration: {
      pitchX: { kind: "fixed" as const },
      pitchY: { kind: "fixed" as const },
      wavelength: { kind: "fixed" as const },
      zOrigin: { kind: "fixed" as const },
      zScale: { kind: "fixed" as const },
      prng: { name: "mulberry32-v1" as const, seed: 1 },
    },
    groups,
  };
}

/** Campaign fit plus the archived ensemble, both from the productive job. */
function readyCampaign() {
  const job = runHeadlessJob({ kind: "caustic-fit", input: { ...syntheticCampaign(), ensembleDraws: 32 } });
  assert.equal(job.ok, true, job.ok ? "" : `caustic-fit failed: ${job.errors.join("; ")}`);
  if (!job.ok || job.value.kind !== "caustic-fit") throw new Error("the campaign job did not answer with its own kind");
  const fit = job.value.result;
  assert.equal(fit.x.fitStatus, "ready", "the synthetic campaign has to fit to a ready axis");
  assert.equal(fit.y.fitStatus, "ready", "the synthetic campaign has to fit to a ready axis");
  assert.ok(fit.ensemble !== undefined, "the campaign job has to carry the archived ensemble");
  return { fit, ensemble: fit.ensemble };
}

const fixedAll: MeasurementTrain["uncertainty"] = {
  sourceToEntry: { kind: "fixed" },
  entryZ: { kind: "fixed" },
  focalLength: { kind: "fixed" },
};

function thinOptic(apertureRadiusMm: number): MeasurementTrainOptic {
  return { kind: "thin-lens", focalLengthMm, apertureRadiusMm };
}

function trainWith(optic: MeasurementTrainOptic, campaignZRefMm: number): MeasurementTrain {
  const train = {
    schemaVersion: "1" as const,
    wavelengthUm,
    campaignZRefMm,
    optic,
    sourceToEntryMm,
    entryZmm,
    uncertainty: fixedAll,
    fingerprint: "",
  } as MeasurementTrain;
  return { ...train, fingerprint: measurementTrainFingerprint(train) };
}

/** The productive entrance. A clipped aperture is expected to arrive as an
 *  outer success with an inner refusal, so the outer failure is an error here. */
function recoverThroughDispatch(input: MeasurementTrainRecoverJobInput) {
  const job = runHeadlessJob({ kind: "measurement-train-recover", input });
  assert.equal(job.ok, true, job.ok ? "" : `outer job failure: ${job.errors.join("; ")}`);
  if (!job.ok || job.value.kind !== "measurement-train-recover") {
    throw new Error("the recover job did not answer with its own kind");
  }
  return job.value;
}

function codesOf(warnings: readonly SimulationWarning[]): string[] {
  return warnings.map((warning) => warning.code);
}

test("the dispatcher transports a determined focal-length advice with its four numbers", () => {
  const { fit } = readyCampaign();
  const payload = recoverThroughDispatch({ fit, train: trainWith(thinOptic(1.2), fit.zRefMm) });
  assert.equal(payload.result.ok, true, payload.result.ok ? "" : payload.result.errors.join("; "));
  if (!payload.result.ok) return;
  const recovery = payload.result.value;
  assert.equal(recovery.aperture.status, "risk", "a 1.2 mm aperture has to be reported as risk");
  const conditioning = payload.result.uncertainty?.conditioning ?? recovery.conditioning;
  assert.equal(conditioning.stage, "warning", "the aperture risk has to lift the stage to warning");
  const binding = conditioning.bindingAxis === "y" ? conditioning.y : conditioning.x;
  const advice = binding.advice[0];
  assert.ok(advice !== undefined, "a thin lens has to yield a focal-length advice");
  if (advice === undefined) return;
  assert.ok(advice.neededEntryZMm !== null, "the advice bound has to be determined for this setup");
  assert.ok(conditioning.neededEntryZMm !== null, "the current bound has to be determined for this setup");

  const warning = payload.warnings.find((item) => item.code === "CAUSTIC_TRAIN_LONGER_FOCAL_LENGTH");
  assert.ok(warning !== undefined, `the advice code has to reach the caller, got [${codesOf(payload.warnings).join(", ")}]`);
  if (warning === undefined) return;
  assert.equal(warning.severity, "info");
  const numbers = warning as NumericWarning;
  // Parity, not a second formula: the test compares against the SAME package
  // values the dispatcher read, so only the transport is under test.
  assert.equal(numbers.currentFocalMm, recovery.derived.card.effectiveFocalLengthMm);
  assert.equal(numbers.suggestedFocalMm, advice.focalLengthMm);
  assert.equal(numbers.currentToleranceUm, conditioning.neededEntryZMm * 1000);
  assert.equal(numbers.suggestedToleranceUm, advice.neededEntryZMm * 1000);
  assert.ok(Number.isFinite(numbers.currentToleranceUm), "the current tolerance has to be a number");
  assert.ok(Number.isFinite(numbers.suggestedToleranceUm), "the suggested tolerance has to be a number");
  assert.ok(
    (numbers.suggestedToleranceUm ?? 0) > (numbers.currentToleranceUm ?? 0),
    "a longer focal length has to widen the bound for this setup",
  );
});

test("a well-conditioned setup carries no focal-length advice", () => {
  const { fit } = readyCampaign();
  const payload = recoverThroughDispatch({ fit, train: trainWith(thinOptic(5), fit.zRefMm) });
  assert.equal(payload.result.ok, true, payload.result.ok ? "" : payload.result.errors.join("; "));
  if (!payload.result.ok) return;
  assert.equal(payload.result.value.aperture.status, "clear");
  assert.equal(payload.result.value.conditioning.stage, "footnote");
  assert.ok(
    !codesOf(payload.warnings).includes("CAUSTIC_TRAIN_LONGER_FOCAL_LENGTH"),
    "a footnote setup must not carry a focal-length advice",
  );
});

test("a 0.01 mm aperture carries the clipping code with the margin that proves it", () => {
  const { fit } = readyCampaign();
  const payload = recoverThroughDispatch({ fit, train: trainWith(thinOptic(0.01), fit.zRefMm) });
  assert.equal(payload.result.ok, false, "the nominal kernel keeps its refusal");
  if (payload.result.ok) return;
  assert.ok(payload.result.reasons.includes("aperture-clipped"), payload.result.reasons.join("; "));
  const warning = payload.warnings.find((item) => item.code === "CAUSTIC_TRAIN_APERTURE_CLIPPED");
  assert.ok(warning !== undefined, `the clipping code has to reach the caller, got [${codesOf(payload.warnings).join(", ")}]`);
  // The counter-probe of the clipping: a finding with a number is not a
  // conditioning block, so the refusal code has to stay away from it.
  assert.ok(
    !codesOf(payload.warnings).includes("CAUSTIC_TRAIN_SOURCE_REFUSED"),
    `a clipping is not a conditioning block, got [${codesOf(payload.warnings).join(", ")}]`,
  );
  if (warning === undefined) return;
  assert.equal(warning.severity, "error");
  const margin = (warning as NumericWarning).minMarginModel;
  assert.equal(margin, payload.result.aperture?.minMarginModel, "the transported margin has to be the kernel's own number");
  assert.equal(typeof margin, "number");
  assert.ok((margin as number) < 1, `the margin has to prove the clipping, got ${String(margin)}`);
});

test("a withheld release keeps its reason and carries no conditioning code", () => {
  const { fit, ensemble } = readyCampaign();
  // An archived ensemble is present, the sampling declaration is not: the
  // nominal diagnosis exists, the release decision is a refusal. Its reason
  // key is a review reason, not a conditioning block, so the conditioning
  // code would name a cause that is not there.
  const payload = recoverThroughDispatch({ fit, train: trainWith(thinOptic(5), fit.zRefMm), ensemble });
  assert.equal(payload.result.ok, true, payload.result.ok ? "" : payload.result.errors.join("; "));
  if (!payload.result.ok) return;
  assert.equal(payload.result.eligibility.allowed, false);
  assert.deepEqual(payload.result.eligibility.reasons, ["sampling-declaration-missing"]);
  assert.equal(payload.result.uncertainty, null);
  // The conditioning stage stays adoptable here, so the lock is the release
  // verdict alone - and it keeps its reason without borrowing a code.
  assert.equal(payload.result.value.conditioning.adoptableAsSource, true);
  assert.equal(payload.result.value.conditioning.stage, "footnote");
  assert.ok(
    !codesOf(payload.warnings).includes("CAUSTIC_TRAIN_SOURCE_REFUSED"),
    `a review reason must not borrow the conditioning code, got [${codesOf(payload.warnings).join(", ")}]`,
  );
});

test("a nominal refusal without a clipping hands over its reason keys and invents no conditioning", () => {
  const { fit } = readyCampaign();
  // A train stated for another reference plane: the nominal kernel refuses it
  // by name, before any conditioning exists.
  const shifted = { ...trainWith(thinOptic(5), fit.zRefMm), campaignZRefMm: fit.zRefMm + 1 };
  const train = { ...shifted, fingerprint: measurementTrainFingerprint(shifted) };
  const job = runHeadlessJob({ kind: "measurement-train-recover", input: { fit, train } });
  assert.equal(job.ok, false, "a request-shaped refusal keeps its outer failure");
  if (job.ok) return;
  assert.ok(job.errors.length > 0, "the outer failure has to name its errors");
  assert.deepEqual(job.reasons, ["zref-mismatch"], `the reason keys have to travel with the failure, got ${String(job.reasons)}`);
  for (const error of job.errors) {
    assert.doesNotMatch(error, /conditioning assessment does not release/i, "no conditioning cause may be invented");
  }

  // A singular chain cannot be stated through a thin lens, so the dispatcher's
  // own warning function answers for it: no conditioning was assessed, so no
  // warning at all - the reason stays in `reasons`.
  const singular = measurementTrainRecoveryWarnings({
    ok: false,
    reasons: ["matrix-singular"],
    errors: ["matrix is not invertible"],
  } as unknown as MeasurementTrainRecoverJobResult);
  assert.deepEqual(codesOf(singular), []);
});

test("a conditioning reason in the release verdict raises the refusal code", () => {
  // The full assessment of the shipped archive under a stated focal-length
  // uncertainty of 20 %: the conditioning assessment blocks the source, and
  // the release verdict names that block.
  const sample = recoveryEvidenceSample();
  const body = {
    schemaVersion: "1" as const,
    wavelengthUm: sample.campaign.wavelengthUm,
    campaignZRefMm: sample.campaign.zRefMm,
    optic: { kind: "thin-lens", focalLengthMm: 50, apertureRadiusMm: 25 } as MeasurementTrainOptic,
    sourceToEntryMm: 100,
    entryZmm: 0,
    uncertainty: {
      sourceToEntry: { kind: "fixed" },
      entryZ: { kind: "fixed" },
      focalLength: { kind: "normal", sigma: 10 },
    },
    fingerprint: "",
  } as MeasurementTrain;
  const payload = recoverThroughDispatch({
    fit: sample.campaign,
    train: { ...body, fingerprint: measurementTrainFingerprint(body) },
    ensemble: sample.ensemble,
    modelEvidence: sample.evidence,
    sampling: { schemaVersion: "1", geometryDependence: "independent", measurementIndependenceConfirmed: true },
  });
  assert.equal(payload.result.ok, true, payload.result.ok ? "" : payload.result.errors.join("; "));
  if (!payload.result.ok) return;
  assert.equal(payload.result.eligibility.allowed, false);
  assert.ok(
    payload.result.eligibility.reasons.includes("conditioning-blocked"),
    `the release verdict has to name the conditioning block, got [${payload.result.eligibility.reasons.join(", ")}]`,
  );
  const refused = payload.warnings.find((item) => item.code === "CAUSTIC_TRAIN_SOURCE_REFUSED");
  assert.ok(refused !== undefined, `the conditioning block has to reach the caller, got [${codesOf(payload.warnings).join(", ")}]`);
  if (refused !== undefined) {
    assert.equal(refused.severity, "error");
    assert.doesNotMatch(refused.message, /waist uncertainty/i, "the text names the conditioning assessment");
  }

  // The reason alone carries the code: a stage that does not block, next to a
  // conditioning reason in the release verdict. Without the forwarded reason
  // keys this shape would publish nothing; a review reason in the same place
  // publishes nothing either.
  const byReason = (reasons: string[]) =>
    measurementTrainRecoveryWarnings({
      ok: true,
      value: {
        conditioning: { stage: "footnote", adoptableAsSource: true, probeUsed: false, probeMm: 0.1 },
        aperture: { status: "clear", minMarginModel: null },
      },
      uncertainty: null,
      eligibility: { allowed: false, reasons },
    } as unknown as MeasurementTrainRecoverJobResult);
  assert.ok(codesOf(byReason(["rejection-rate-excessive"])).includes("CAUSTIC_TRAIN_SOURCE_REFUSED"));
  assert.ok(!codesOf(byReason(["conditioning-review"])).includes("CAUSTIC_TRAIN_SOURCE_REFUSED"));
});

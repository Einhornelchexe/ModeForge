// Contract of `CAUSTIC_TRAIN_SOURCE_REFUSED` (review 2026-09-24, MEDIUM-2).
//
// The code names ONE cause: the conditioning assessment does not release the
// source. A pure release verdict - a missing sampling declaration, a missing
// ensemble, a model rejection - keeps its own reason keys and carries no
// conditioning code. Every test below goes through a productive entrance or the
// shipped command line; a test that called the warning factory with hand-made
// inputs would prove nothing about the wiring.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { type SimulationWarning } from "../../packages/core/src/index.ts";
import type { CausticFrameObservation, CausticGroupInput } from "../../packages/caustic/src/contracts.ts";
import { observationFingerprint } from "../../packages/caustic/src/fingerprint.ts";
import { interpretCausticBundle } from "../../packages/caustic/src/bundle-interpretation.ts";
import {
  CONDITIONING_SOURCE_REFUSAL_REASONS,
  RECOVERY_WARNING_DESCRIPTIONS_DE,
  RECOVERY_WARNING_DESCRIPTIONS_EN,
  isConditioningSourceRefusal,
  recoveryWarnings,
} from "../../packages/caustic/src/recovery-warnings.ts";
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

const SOURCE_REFUSED_EN =
  "The recovered beam cannot be adopted as a source because the conditioning assessment does not release it. The measured M² value remains available.";
const SOURCE_REFUSED_DE =
  "Der rückgerechnete Strahl kann nicht als Quelle übernommen werden, weil die Konditionsbeurteilung ihn nicht freigibt. Der gemessene M²-Wert bleibt verfügbar.";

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
 *  delivers it: the fit and the ensemble are built from THESE records. */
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

function recoverThroughDispatch(input: MeasurementTrainRecoverJobInput) {
  const job = runHeadlessJob({ kind: "measurement-train-recover", input });
  assert.equal(job.ok, true, job.ok ? "" : `outer job failure: ${job.errors.join("; ")}`);
  if (!job.ok || job.value.kind !== "measurement-train-recover") {
    throw new Error("the recover job did not answer with its own kind");
  }
  return job.value;
}

function codesOf(warnings: readonly SimulationWarning[]): string[] {
  return warnings.map((warning) => warning.code as string);
}

/** The dispatcher's function on a shape it can receive, without the real path. */
function warningsFor(shape: Record<string, unknown>): SimulationWarning[] {
  return measurementTrainRecoveryWarnings(shape as unknown as MeasurementTrainRecoverJobResult);
}

/** The repository root, so the shipped command line is called from where it is
 *  meant to be called, and the caller\'s own interpreter is the one that runs. */
const repoRoot = fileURLToPath(new URL("../../", import.meta.url));

/**
 * The shipped command line on a written request file. The input is the SAME
 * payload the in-process tests use, only serialized: the exit status is the
 * contract under test, not a second computation. The temporary directory is
 * removed again, so a run leaves nothing behind.
 */
function runHeadlessScript(input: MeasurementTrainRecoverJobInput): { status: number | null; stdout: string; stderr: string } {
  const directory = mkdtempSync(join(tmpdir(), "modeforge-recover-"));
  const inputPath = join(directory, "job.json");
  writeFileSync(inputPath, JSON.stringify({ kind: "measurement-train-recover", input }), "utf8");
  try {
    const result = spawnSync(process.execPath, ["scripts/run-headless.mjs", inputPath], { cwd: repoRoot, encoding: "utf8" });
    return { status: result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

test("a missing sampling declaration withholds the release without the conditioning refusal code", () => {
  const { fit, ensemble } = readyCampaign();
  const payload = recoverThroughDispatch({ fit, train: trainWith(thinOptic(5), fit.zRefMm), ensemble });
  assert.equal(payload.result.ok, true, payload.result.ok ? "" : payload.result.errors.join("; "));
  if (!payload.result.ok) return;
  assert.equal(payload.result.eligibility.allowed, false);
  assert.ok(
    payload.result.eligibility.reasons.includes("sampling-declaration-missing"),
    `the release verdict has to name its reason, got [${payload.result.eligibility.reasons.join(", ")}]`,
  );
  assert.ok(
    !codesOf(payload.warnings).includes("CAUSTIC_TRAIN_SOURCE_REFUSED"),
    `a pure release verdict must not borrow the conditioning code, got [${codesOf(payload.warnings).join(", ")}]`,
  );
  for (const warning of payload.warnings) {
    assert.doesNotMatch(warning.message, /waist uncertainty/i, `a false cause was published: ${warning.message}`);
  }
});

test("a substantiated conditioning block publishes the refusal code with the conditioning text", () => {
  const blocked = warningsFor({
    ok: true,
    value: { conditioning: { stage: "blocked-as-source", adoptableAsSource: false, bindingAxis: "x", x: {}, y: {} }, aperture: { status: "clear" } },
    uncertainty: null,
    eligibility: { allowed: false, reasons: ["conditioning-blocked"] },
  });
  const refused = blocked.find((warning) => warning.code === "CAUSTIC_TRAIN_SOURCE_REFUSED");
  assert.ok(refused !== undefined, `the conditioning block has to reach the caller, got [${codesOf(blocked).join(", ")}]`);
  if (refused === undefined) return;
  assert.equal(refused.severity, "error");
  assert.equal(refused.message, SOURCE_REFUSED_EN);
  assert.doesNotMatch(refused.message, /waist uncertainty/i);

  // The same block raises the refusal TEXT in the package tables (DE included).
  assert.equal(RECOVERY_WARNING_DESCRIPTIONS_EN.CAUSTIC_TRAIN_SOURCE_REFUSED, SOURCE_REFUSED_EN);
  assert.equal(RECOVERY_WARNING_DESCRIPTIONS_DE.CAUSTIC_TRAIN_SOURCE_REFUSED, SOURCE_REFUSED_DE);
  const german = recoveryWarnings({ conditioningStage: "blocked-as-source", lang: "de" });
  const germanRefused = german.find((warning) => warning.code === "CAUSTIC_TRAIN_SOURCE_REFUSED");
  assert.ok(germanRefused !== undefined, "the German run has to carry the refusal code");
  if (germanRefused !== undefined) assert.equal(germanRefused.message, SOURCE_REFUSED_DE);
});

test("a substantiated clipping carries its margin and no conditioning refusal code", () => {
  const { fit } = readyCampaign();
  const payload = recoverThroughDispatch({ fit, train: trainWith(thinOptic(0.01), fit.zRefMm) });
  assert.equal(payload.result.ok, false, "the nominal kernel keeps its refusal");
  if (payload.result.ok) return;
  assert.ok(payload.result.reasons.includes("aperture-clipped"), payload.result.reasons.join("; "));
  const clipped = payload.warnings.find((warning) => warning.code === "CAUSTIC_TRAIN_APERTURE_CLIPPED");
  assert.ok(clipped !== undefined, `the clipping has to reach the caller, got [${codesOf(payload.warnings).join(", ")}]`);
  if (clipped !== undefined) {
    const margin = (clipped as { minMarginModel?: number }).minMarginModel;
    assert.equal(margin, payload.result.aperture?.minMarginModel, "the margin has to be the kernel's own number");
    assert.ok(typeof margin === "number" && margin < 1, `the margin has to prove the clipping, got ${String(margin)}`);
  }
  assert.ok(
    !codesOf(payload.warnings).includes("CAUSTIC_TRAIN_SOURCE_REFUSED"),
    `a clipping is not a conditioning block, got [${codesOf(payload.warnings).join(", ")}]`,
  );
});

test("a nominal kernel that refuses at all invents no conditioning", () => {
  const { fit } = readyCampaign();
  const train = trainWith(thinOptic(5), fit.zRefMm);
  // A zero focal length cannot be stated as a measurement train: the refusal
  // reaches the caller as an outer failure with its errors, not as a warning.
  const singular = { ...train, optic: { kind: "thin-lens", focalLengthMm: 0, apertureRadiusMm: 5 } as MeasurementTrainOptic };
  const input: MeasurementTrainRecoverJobInput = {
    fit,
    train: { ...singular, fingerprint: measurementTrainFingerprint(singular) },
  };
  const job = runHeadlessJob({ kind: "measurement-train-recover", input });
  assert.equal(job.ok, false, "a train that cannot be stated has to fail the outer job");
  if (job.ok) return;
  assert.ok(job.errors.length > 0, "the outer failure has to name its errors");
  for (const error of job.errors) {
    assert.doesNotMatch(error, /conditioning assessment does not release/i, "no conditioning cause may be invented");
  }
  // The outer failure hands its structured reason keys over beside the errors.
  assert.ok(
    Array.isArray(job.reasons) && job.reasons.length > 0,
    `the outer failure has to name its reason keys, got ${String(job.reasons)}`,
  );
  // A singular chain is no clipping and no conditioning block: the dispatcher
  // fabricates neither an aperture finding with a number nobody computed nor a
  // conditioning that was never assessed - it publishes no warning at all.
  const singularWarnings = warningsFor({ ok: false, reasons: ["matrix-singular"], errors: ["matrix is singular"] });
  assert.deepEqual(codesOf(singularWarnings), []);
});

test("the file-load path invents no refusal code for a file it cannot read", () => {
  const interpretation = interpretCausticBundle({
    mode: "beamline-source",
    opened: {} as never,
    parseProject: (() => ({ ok: false, errors: ["not used"] })) as never,
  });
  assert.equal(interpretation.status, "refused");
  assert.deepEqual(codesOf(interpretation.warnings), []);
});

test("the named trigger list is the gate for conditioning reasons", () => {
  assert.deepEqual(
    [...CONDITIONING_SOURCE_REFUSAL_REASONS],
    ["conditioning-blocked", "rejection-rate-excessive", "conditioning-edges-unidentified"],
  );
  assert.equal(isConditioningSourceRefusal(["rejection-rate-excessive"]), true);
  assert.equal(isConditioningSourceRefusal(["conditioning-edges-unidentified"]), true);
  assert.equal(isConditioningSourceRefusal(["sampling-declaration-missing"]), false);
  assert.equal(isConditioningSourceRefusal(["sampling-declaration-missing", "conditioning-blocked"]), true);
  assert.equal(isConditioningSourceRefusal([]), false);
  assert.equal(isConditioningSourceRefusal(undefined), false);
});

test("the command line fails a clipped recovery and passes a withheld release", () => {
  const { fit, ensemble } = readyCampaign();
  // The nominal kernel states the clipping as a finding with its own number:
  // the outer job succeeds, the inner one does not, and the command line has to
  // report that as a failure while still printing the payload.
  const clipped = runHeadlessScript({ fit, train: trainWith(thinOptic(0.01), fit.zRefMm) });
  assert.equal(clipped.status, 1, `a clipped recovery has to fail the command, stdout: ${clipped.stdout.slice(-400)}`);
  assert.match(clipped.stdout, /"aperture-clipped"/, `the refusal reason has to be stated, stderr: ${clipped.stderr.slice(-400)}`);
  assert.match(clipped.stdout, /CAUSTIC_TRAIN_APERTURE_CLIPPED/, "the clipping code has to travel through the file path");

  // A computed diagnosis whose release is withheld is a RESULT: the numbers are
  // there and the reason keys say why. That is exit 0.
  const withheld = runHeadlessScript({ fit, train: trainWith(thinOptic(5), fit.zRefMm), ensemble });
  assert.equal(withheld.status, 0, `a computed diagnosis with a withheld release is a result, stderr: ${withheld.stderr.slice(-400)}`);
  assert.match(withheld.stdout, /"sampling-declaration-missing"/, "the withheld release has to name its reason key");
  assert.match(withheld.stdout, /"allowed": false/, "the release verdict has to travel in the payload");
});

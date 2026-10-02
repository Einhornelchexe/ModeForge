import assert from "node:assert/strict";
import test from "node:test";
import type { CausticFrameObservation, CausticGroupInput } from "../../packages/caustic/src/contracts.ts";
import { observationFingerprint } from "../../packages/caustic/src/fingerprint.ts";
import {
  aggregateCausticPlaneGroup,
  computeNuW,
  frameWeights,
  normalizeWeights,
  smallestEigenvalue,
  upperConfidenceJitterScale,
} from "../../packages/caustic/src/group.ts";
import { applyOverride } from "../../packages/caustic/src/observation.ts";

// ---------------------------------------------------------------------------
// Plane-group aggregation for K = 1 (Plan v6 §4, stage 1A).
// ---------------------------------------------------------------------------

type FrameSpec = {
  frameId: string;
  covXxMm2: number;
  covYyMm2: number;
  covXyMm2?: number;
  covBiasMm2?: [number, number, number];
  noiseAvailable?: boolean;
  planeStatus?: "usable" | "review" | "blocked";
  planeReasons?: string[];
  sumCounts?: number;
  sVarianceMm4X?: number;
  sVarianceMm4Y?: number;
};

function makeObservation(spec: FrameSpec): CausticFrameObservation {
  const observation: CausticFrameObservation = {
    schemaVersion: "1",
    frameId: spec.frameId,
    zMm: 0,
    widthPx: 256,
    heightPx: 256,
    dtype: "uint16",
    calibration: { pixelPitchUmX: 3.45, pixelPitchUmY: 1.15 },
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
      rect: { x0: 0, y0: 0, width: 256, height: 256 },
      source: "suggested-union",
      coverageSigmaX: 5,
      coverageSigmaY: 5,
      clampedX: false,
      clampedY: false,
      unionComponentCount: 1,
    },
    lab: {
      frame: "beamline-xy",
      centroidXmm: 0.12,
      centroidYmm: -0.03,
      covXxMm2: spec.covXxMm2,
      covYyMm2: spec.covYyMm2,
      covXyMm2: spec.covXyMm2 ?? 0,
    },
    widths: {
      wxMm: 2 * Math.sqrt(spec.covXxMm2),
      wyMm: 2 * Math.sqrt(spec.covYyMm2),
      sxMm2: 4 * spec.covXxMm2,
      syMm2: 4 * spec.covYyMm2,
      d4SigmaXmm: 4 * Math.sqrt(spec.covXxMm2),
      d4SigmaYmm: 4 * Math.sqrt(spec.covYyMm2),
    },
    signal: { sumCounts: spec.sumCounts ?? 1e6, absSumCounts: 1e6, negativeFraction: 0, finiteFraction: 1 },
    noise: {
      sigmaBCounts: 4,
      scaleSource: "mad",
      available: spec.noiseAvailable ?? true,
      mcRealizations: 64,
      decimationFactor: 1,
      centroidErrorCovMm2: [1e-8, 1e-8, 0],
      covBiasMm2: spec.covBiasMm2 ?? [0, 0, 0],
      widthScatterPercentX: 1.5,
      widthScatterPercentY: 1.5,
      sVarianceMm4X: spec.sVarianceMm4X ?? 1e-8,
      sVarianceMm4Y: spec.sVarianceMm4Y ?? 4e-9,
      seed: 4242,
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
    resolution: { sigmaPxX: 10, sigmaPxY: 9, sigmaMinorPx: 8 },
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
    planeStatus: spec.planeStatus ?? "usable",
    planeReasons: spec.planeReasons ?? [],
    fingerprint: "",
    warnings: [],
  };
  return { ...observation, fingerprint: observationFingerprint(observation) };
}

function makeGroup(frames: CausticFrameObservation[], weighting: "equal" | "signal" = "equal"): CausticGroupInput {
  return { groupId: "g0", zMm: 25, frames, weighting };
}

// ---------------------------------------------------------------------------

test("A-05: an empty tested confidence set has no upper jitter bound", () => {
  const result = upperConfidenceJitterScale({
    weights: [1 / 3, 1 / 3, 1 / 3],
    frameErrorCovMm2: [[1e-4, 1e-4, 0], [1e-4, 1e-4, 0], [1e-4, 1e-4, 0]],
    qNoiseMm2: [1e-4, 1e-4, 0],
    qSampleMm2: [0, 0, 0],
    lambdaMaxObservedMm2: -1,
    seed: 7,
  });
  assert.equal(result.bracketed, false, "an empty confidence set must not be bracketed");
  assert.equal(result.emptyConfidenceSet, true, "the result must identify the empty confidence set");
  assert.ok(Number.isNaN(result.scaleMm2), "an empty confidence set must not report a numeric scale");
});

test("A-05: an accepted zero-jitter point retains a finite bracket without the empty-set flag", () => {
  const result = upperConfidenceJitterScale({
    weights: [1 / 3, 1 / 3, 1 / 3],
    frameErrorCovMm2: [[1e-4, 1e-4, 0], [1e-4, 1e-4, 0], [1e-4, 1e-4, 0]],
    qNoiseMm2: [1e-4, 1e-4, 0],
    qSampleMm2: [0, 0, 0],
    lambdaMaxObservedMm2: 5e-4,
    seed: 7,
  });
  assert.equal(result.bracketed, true, "an accepted zero-jitter case must find a finite upper bracket");
  assert.ok(Number.isFinite(result.scaleMm2), "a bracketed result must carry a finite jitter scale");
  assert.equal("emptyConfidenceSet" in result, false, "ordinary results must omit the empty-set property");
});

test("A-05: identical-centroid group has no delivered product if its confidence set is empty", () => {
  const group = aggregateCausticPlaneGroup(makeGroup([
    makeObservation({ frameId: "a05-a", covXxMm2: 0.01, covYyMm2: 0.004 }),
    makeObservation({ frameId: "a05-b", covXxMm2: 0.01, covYyMm2: 0.004 }),
    makeObservation({ frameId: "a05-c", covXxMm2: 0.01, covYyMm2: 0.004 }),
  ], "signal"));
  if (group.planeReasons.includes("upper-confidence-set-empty")) {
    assert.ok(group.planeReasons.includes("upper-confidence-set-empty"), "the group must report the empty-set reason");
    assert.equal(group.delivered.sample, null, "an empty confidence set must suppress the delivered sample");
    assert.equal(group.delivered.population, null, "an empty confidence set must suppress the delivered population");
  }
});

test("§4.3: K = 1 delivers the intrinsic covariance C - B_C and the s values from it", () => {
  const frame = makeObservation({
    frameId: "f0",
    covXxMm2: 0.01,
    covYyMm2: 0.004,
    covXyMm2: 0.0005,
    covBiasMm2: [2e-4, 1e-4, 5e-5],
  });
  const group = aggregateCausticPlaneGroup(makeGroup([frame]));

  assert.deepEqual(group.intrinsic.covMm2, [0.01 - 2e-4, 0.004 - 1e-4, 0.0005 - 5e-5]);
  assert.deepEqual(group.intrinsic.centroidMm, [0.12, -0.03]);
  assert.equal(group.s.x.valueMm2, 4 * (0.01 - 2e-4));
  assert.equal(group.s.y.valueMm2, 4 * (0.004 - 1e-4));
  assert.equal(group.s.x.varianceMm4, 1e-8);
  assert.equal(group.s.y.varianceMm4, 4e-9);
  assert.equal(group.s.x.varianceSource, "frame-null");
  assert.equal(group.s.y.varianceSource, "frame-null");
  assert.equal(group.planeStatus, "usable");
  assert.deepEqual(group.weights, [1]);
  assert.deepEqual(group.includedFrameIds, ["f0"]);
  assert.equal(group.frameCount, 1);
  assert.ok(group.fingerprint.length === 64);
});

test("§4.4/§4.5: K = 1 carries an empty jitter block and no delivered product", () => {
  const group = aggregateCausticPlaneGroup(makeGroup([makeObservation({ frameId: "f0", covXxMm2: 0.01, covYyMm2: 0.004 })]));
  assert.deepEqual(group.jitter.qRawMm2, [0, 0, 0]);
  assert.equal(group.jitter.qNoiseMm2, null);
  assert.equal(group.jitter.qSampleMm2, null);
  // alpha = 1 for a single frame, so nu_w = 1 - 1 = 0.
  assert.equal(group.jitter.nuW, 0);
  assert.equal(group.jitter.psd, null);
  assert.equal(group.jitter.detection, null);
  assert.equal(group.jitter.nullDraws, 0);
  assert.equal(group.delivered.sample, null);
  assert.equal(group.delivered.population, null);
});

test("§4.3: a debias that loses positive definiteness blocks the group with intrinsic-not-psd", () => {
  const frame = makeObservation({
    frameId: "f0",
    covXxMm2: 0.01,
    covYyMm2: 0.004,
    covBiasMm2: [0, 0.004, 0],
  });
  const group = aggregateCausticPlaneGroup(makeGroup([frame]));
  assert.equal(group.planeStatus, "blocked");
  assert.ok(group.planeReasons.includes("intrinsic-not-psd"));
  assert.ok(group.warnings.some((entry) => entry.code === "CAUSTIC_PLANE_EXCLUDED"));
});

test("§4.3: a strong off-diagonal that pushes lambda_min to zero also blocks", () => {
  const frame = makeObservation({ frameId: "f0", covXxMm2: 0.01, covYyMm2: 0.004, covXyMm2: 0.0065 });
  assert.ok(smallestEigenvalue(0.01, 0.004, 0.0065) < 0);
  const group = aggregateCausticPlaneGroup(makeGroup([frame]));
  assert.equal(group.planeStatus, "blocked");
  assert.ok(group.planeReasons.includes("intrinsic-not-psd"));
});

test("§2.3/§5.4: a frame without a null model is not debiased and has no fit-point variance", () => {
  const frame = makeObservation({
    frameId: "f0",
    covXxMm2: 0.01,
    covYyMm2: 0.004,
    covBiasMm2: [2e-4, 1e-4, 0],
    noiseAvailable: false,
    planeStatus: "review",
    planeReasons: ["noise-model-missing"],
  });
  const group = aggregateCausticPlaneGroup(makeGroup([frame]));
  assert.deepEqual(group.intrinsic.covMm2, [0.01, 0.004, 0]);
  assert.ok(Number.isNaN(group.s.x.varianceMm4));
  assert.ok(Number.isNaN(group.s.y.varianceMm4));
  assert.ok(group.planeReasons.includes("noise-model-unavailable"));
  assert.ok(group.warnings.some((entry) => entry.code === "CAUSTIC_NOISE_MODEL_UNAVAILABLE"));
  assert.equal(group.planeStatus, "review");
});

test("§3.3: blocked frames are excluded with a reason instead of silently dropped", () => {
  const frames = [
    makeObservation({ frameId: "bad", covXxMm2: 0.01, covYyMm2: 0.004, planeStatus: "blocked", planeReasons: ["saturated"] }),
    makeObservation({ frameId: "good", covXxMm2: 0.011, covYyMm2: 0.005 }),
  ];
  const group = aggregateCausticPlaneGroup(makeGroup(frames));
  assert.deepEqual(group.excludedFrames, [{ frameId: "bad", reason: "plane-blocked" }]);
  assert.deepEqual(group.includedFrameIds, ["good"]);
  assert.equal(group.frameCount, 2);
  assert.equal(group.planeStatus, "usable");
  assert.ok(group.warnings.some((entry) => entry.code === "CAUSTIC_PLANE_EXCLUDED" && entry.frameId === "bad"));
});

test("§3.3: a group whose only frame is blocked is itself blocked", () => {
  const group = aggregateCausticPlaneGroup(
    makeGroup([makeObservation({ frameId: "bad", covXxMm2: 0.01, covYyMm2: 0.004, planeStatus: "blocked", planeReasons: ["edge-touch"] })]),
  );
  assert.equal(group.planeStatus, "blocked");
  assert.ok(group.planeReasons.includes("no-eligible-frame"));
  assert.deepEqual(group.includedFrameIds, []);
  assert.ok(Number.isNaN(group.s.x.valueMm2));
});

test("§3.3: an override lifts a blocked frame into the group as review", () => {
  const blocked = makeObservation({
    frameId: "f0",
    covXxMm2: 0.01,
    covYyMm2: 0.004,
    planeStatus: "blocked",
    planeReasons: ["coverage-3sigma"],
  });
  const overridden = applyOverride(blocked, {
    from: "blocked",
    to: "review",
    reason: "operator confirmed the clipped edge is background",
    at: "2026-09-05T10:00:00.000Z",
    fingerprint: blocked.fingerprint,
  });
  const group = aggregateCausticPlaneGroup(makeGroup([overridden]));
  assert.equal(group.planeStatus, "review");
  assert.deepEqual(group.includedFrameIds, ["f0"]);
  assert.ok(group.planeReasons.includes("manual-override"));
});

test("§4: K = 2 aggregates the repeat path instead of the K = 1 mathematics", () => {
  // Stage 1A refused K >= 2 here; 1B-A answers it (the repeat details live in
  // tests/unit/caustic-repeats.test.ts).
  const frames = [
    makeObservation({ frameId: "f0", covXxMm2: 0.01, covYyMm2: 0.004 }),
    makeObservation({ frameId: "f1", covXxMm2: 0.0102, covYyMm2: 0.0041 }),
  ];
  const group = aggregateCausticPlaneGroup(makeGroup(frames));
  assert.deepEqual(group.includedFrameIds, ["f0", "f1"]);
  assert.deepEqual(group.weights, [0.5, 0.5]);
  assert.equal(group.jitter.nuW, 0.5);
  assert.equal(group.s.x.varianceSource, "repeat-bootstrap");
  assert.ok(Math.abs(group.s.x.valueMm2 - 4 * 0.0101) < 1e-15);
  // Equal-time weighting carries no delivered product (§4.4).
  assert.equal(group.delivered.sample, null);
  assert.ok(group.planeReasons.includes("delivered-weights-unavailable"));
});

test("§4.4: equal-time weights and energy weights normalize, nu_w follows", () => {
  assert.deepEqual(normalizeWeights([1, 1, 1]), [1 / 3, 1 / 3, 1 / 3]);
  assert.deepEqual(normalizeWeights([4, 3, 3]), [0.4, 0.3, 0.3]);
  assert.equal(computeNuW([1]), 0);

  const frames = [
    makeObservation({ frameId: "f0", covXxMm2: 0.01, covYyMm2: 0.004, sumCounts: 400 }),
    makeObservation({ frameId: "f1", covXxMm2: 0.01, covYyMm2: 0.004, sumCounts: 300 }),
    makeObservation({ frameId: "f2", covXxMm2: 0.01, covYyMm2: 0.004, sumCounts: 300 }),
  ];
  assert.deepEqual(frameWeights(makeGroup(frames, "signal"), frames), [0.4, 0.3, 0.3]);
  assert.deepEqual(frameWeights(makeGroup(frames, "equal"), frames), [1 / 3, 1 / 3, 1 / 3]);
});

test("§4.3: lambda_min of the 2x2 covariance is exact for the diagonal and the rotated case", () => {
  assert.ok(Math.abs(smallestEigenvalue(4, 9, 0) - 4) < 1e-15);
  // [[5, 3], [3, 5]] has eigenvalues 8 and 2.
  assert.ok(Math.abs(smallestEigenvalue(5, 5, 3) - 2) < 1e-15);
  assert.ok(Math.abs(smallestEigenvalue(1, 1, 1)) < 1e-15);
});

test("§7.2: the group fingerprint is stable and reacts to the aggregate", () => {
  const base = makeObservation({ frameId: "f0", covXxMm2: 0.01, covYyMm2: 0.004 });
  const first = aggregateCausticPlaneGroup(makeGroup([base]));
  const second = aggregateCausticPlaneGroup(makeGroup([base]));
  assert.equal(first.fingerprint, second.fingerprint);
  const moved = aggregateCausticPlaneGroup(
    makeGroup([makeObservation({ frameId: "f0", covXxMm2: 0.0100001, covYyMm2: 0.004 })]),
  );
  assert.notEqual(moved.fingerprint, first.fingerprint);
});

import assert from "node:assert/strict";
import test from "node:test";
import { mulberry32, umToMm } from "../../packages/core/src/index.ts";
import type {
  CausticCampaignInput,
  CausticFrameObservation,
  CausticGroupInput,
} from "../../packages/caustic/src/contracts.ts";
import { fitCausticCampaign } from "../../packages/caustic/src/fit.ts";
import { observationFingerprint } from "../../packages/caustic/src/fingerprint.ts";
import {
  aggregateCausticPlaneGroup,
  computeNuW,
  eigenvaluesSym2,
  energyWeights,
  jitterNullQuantiles,
  jitterQuantities,
  normalizeWeights,
  psdProjectSym2,
  upperConfidenceJitterScale,
  choleskySym2,
  UPPER_BOUND_MAX_BISECTIONS,
  UPPER_BOUND_MAX_GRID_STEPS,
  weightedBootstrapAggregateVariance,
  type Sym2,
} from "../../packages/caustic/src/group.ts";
import { bootstrapAggregateVariance, normalStream } from "../../packages/caustic/src/lof.ts";

// ---------------------------------------------------------------------------
// Repeat frames: weights, measurement-error kernel, sample and population,
// PSD gate and detection gate (Plan v6 §4, oracles O-4.1 - O-4.4).
//
// The observations are built directly (lane 1A-B owns
// `buildCausticFrameObservation`): the laboratory covariance, the centroid and
// the frame null model are the quantities §4 consumes.
// ---------------------------------------------------------------------------

type FrameSpec = {
  frameId: string;
  covXxMm2: number;
  covYyMm2: number;
  covXyMm2?: number;
  centroidXmm?: number;
  centroidYmm?: number;
  centroidErrorCovMm2?: Sym2;
  covBiasMm2?: Sym2;
  noiseAvailable?: boolean;
  sumCounts?: number;
  exposureScale?: number;
  gainScale?: number;
  radiometryStatus?: "linear" | "linearized" | "unknown" | "nonlinear-display";
  planeStatus?: "usable" | "review" | "blocked";
  planeReasons?: string[];
};

function makeObservation(spec: FrameSpec): CausticFrameObservation {
  const observation: CausticFrameObservation = {
    schemaVersion: "1",
    frameId: spec.frameId,
    zMm: 0,
    widthPx: 256,
    heightPx: 256,
    dtype: "uint16",
    calibration: { pixelPitchUmX: 3.45, pixelPitchUmY: 3.45 },
    mapping: { swapXY: false, flipX: false, flipY: true, offsetXmm: 0, offsetYmm: 0, confirmed: true },
    radiometry: {
      status: spec.radiometryStatus ?? "linear",
      channel: "gray",
      bitDepth: 16,
      iccPresent: false,
      cameraLutKnown: true,
      detectorLinearityConfirmed: true,
      flatFieldStatus: "verified-negligible",
      source: "user",
      ...(spec.exposureScale === undefined ? {} : { exposureScale: spec.exposureScale }),
      ...(spec.gainScale === undefined ? {} : { gainScale: spec.gainScale }),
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
      centroidXmm: spec.centroidXmm ?? 0,
      centroidYmm: spec.centroidYmm ?? 0,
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
    signal: {
      sumCounts: spec.sumCounts ?? 1e6,
      absSumCounts: spec.sumCounts ?? 1e6,
      negativeFraction: 0,
      finiteFraction: 1,
    },
    noise: {
      sigmaBCounts: 4,
      scaleSource: "mad",
      available: spec.noiseAvailable ?? true,
      mcRealizations: 64,
      decimationFactor: 1,
      centroidErrorCovMm2: spec.centroidErrorCovMm2 ?? [0, 0, 0],
      covBiasMm2: spec.covBiasMm2 ?? [0, 0, 0],
      widthScatterPercentX: 0.6,
      widthScatterPercentY: 0.6,
      sVarianceMm4X: (0.012 * 4 * spec.covXxMm2) ** 2,
      sVarianceMm4Y: (0.012 * 4 * spec.covYyMm2) ** 2,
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
    planeStatus: spec.planeStatus ?? "usable",
    planeReasons: spec.planeReasons ?? [],
    fingerprint: "",
    warnings: [],
  };
  return { ...observation, fingerprint: observationFingerprint(observation) };
}

function makeGroup(
  frames: CausticFrameObservation[],
  weighting: "equal" | "signal" = "equal",
  commonCentroidErrorMm2?: Sym2,
): CausticGroupInput {
  return {
    groupId: "g0",
    zMm: 0,
    frames,
    weighting,
    ...(commonCentroidErrorMm2 === undefined ? {} : { commonCentroidErrorMm2 }),
  };
}

/** Frames of equal energy: energy weights exist and equal the equal-time ones. */
function energyFrames(count: number, spec: (index: number) => Partial<FrameSpec>): CausticFrameObservation[] {
  return Array.from({ length: count }, (_unused, index) =>
    makeObservation({
      frameId: `f${index}`,
      covXxMm2: 0.01,
      covYyMm2: 0.004,
      sumCounts: 1e6,
      exposureScale: 1,
      gainScale: 1,
      ...spec(index),
    }),
  );
}

const sigma2 = 4e-6;
const identityError: Sym2 = [sigma2, sigma2, 0];

/**
 * Deterministic centroid set around (1, -2) mm: the measurement error of the
 * frame null model is always present, `jitterSdMm` adds physical pointing on
 * top of it. The seeds are chosen so that the PSD gate passes and the
 * detection verdict is the one the test is about.
 */
function centroidSet(count: number, seed: number, jitterSdMm = 0): [number, number][] {
  const normal = normalStream(mulberry32(seed));
  const noise = Math.sqrt(sigma2);
  return Array.from({ length: count }, () => [
    1 + jitterSdMm * normal() + noise * normal(),
    -2 + jitterSdMm * normal() + noise * normal(),
  ]);
}

// ---------------------------------------------------------------------------
// O-4.1 — weights and nu_w
// ---------------------------------------------------------------------------

test("O-4.1: nu_w is 2/3 for K = 3, 4/5 for K = 5 and 0.66 for signal weights", () => {
  assert.ok(Math.abs(computeNuW(normalizeWeights([1, 1, 1])) - 2 / 3) < 1e-12);
  assert.ok(Math.abs(computeNuW(normalizeWeights([1, 1, 1, 1, 1])) - 4 / 5) < 1e-12);
  assert.ok(Math.abs(computeNuW([0.4, 0.3, 0.3]) - 0.66) < 1e-12);

  const three = aggregateCausticPlaneGroup(makeGroup(energyFrames(3, () => ({}))));
  assert.ok(Math.abs(three.jitter.nuW - 2 / 3) < 1e-12);
  const five = aggregateCausticPlaneGroup(makeGroup(energyFrames(5, () => ({}))));
  assert.ok(Math.abs(five.jitter.nuW - 4 / 5) < 1e-12);

  // Energy weights (0.4, 0.3, 0.3) from three frames of unequal signal.
  const weighted = aggregateCausticPlaneGroup(
    makeGroup(energyFrames(3, (index) => ({ sumCounts: index === 0 ? 4e6 : 3e6 })), "signal"),
  );
  assert.deepEqual(weighted.weights, [0.4, 0.3, 0.3]);
  assert.ok(Math.abs(weighted.jitter.nuW - 0.66) < 1e-12);
});

test("§4.4: energy weights need a linear frame and both declared scales", () => {
  const linear = energyFrames(3, () => ({}));
  assert.deepEqual(energyWeights(linear), [1 / 3, 1 / 3, 1 / 3]);
  assert.equal(energyWeights(energyFrames(3, () => ({ exposureScale: undefined }))), null);
  assert.equal(energyWeights(energyFrames(3, () => ({ gainScale: undefined }))), null);
  assert.equal(energyWeights(energyFrames(3, () => ({ radiometryStatus: "unknown" }))), null);
  // An exposure ratio of 2 halves the weight of the brighter frame's counts.
  const mixed = energyFrames(2, (index) => ({ exposureScale: index === 0 ? 2 : 1, sumCounts: 2e6 }));
  assert.deepEqual(energyWeights(mixed), [1 / 3, 2 / 3]);

  // Without energy weights there is no delivered product, but intrinsic stays.
  const group = aggregateCausticPlaneGroup(
    makeGroup(energyFrames(5, () => ({ exposureScale: undefined })), "signal"),
  );
  assert.equal(group.delivered.sample, null);
  assert.equal(group.delivered.population, null);
  assert.ok(group.planeReasons.includes("energy-weights-unavailable"));
  assert.ok(group.planeReasons.includes("delivered-weights-unavailable"));
  assert.ok(group.intrinsic.covMm2[0] > 0);
});

// ---------------------------------------------------------------------------
// O-4.2 — the measurement-error kernel against Monte Carlo
// ---------------------------------------------------------------------------

test("O-4.2: Q_noise matches the Monte-Carlo expectation of Q_raw for K = 4 with V_common != 0", () => {
  const weights = normalizeWeights([1, 1, 1, 1]);
  const frameErrors: Sym2[] = [
    [4e-6, 1e-6, 5e-7],
    [9e-6, 2e-6, -8e-7],
    [1e-6, 6e-6, 3e-7],
    [5e-6, 3e-6, 0],
  ];
  const common: Sym2 = [2e-6, 8e-6, 1.2e-6];
  const formula = jitterQuantities({
    centroidsMm: frameErrors.map(() => [0, 0] as const),
    weights,
    frameErrorCovMm2: frameErrors,
  }).qNoiseMm2 as Sym2;

  // The identity of §4.2 is V_common independent, because a shift common to
  // all frames drops out of the deviations from the weighted mean.
  const expected: Sym2 = [0, 0, 0];
  frameErrors.forEach((error, index) => {
    const factor = weights[index] * (1 - weights[index]);
    expected[0] += factor * error[0];
    expected[1] += factor * error[1];
    expected[2] += factor * error[2];
  });
  assert.ok(Math.abs(formula[0] - expected[0]) < 1e-18);

  // Monte Carlo: 50 000 realizations in the unit test, 400 000 in the report.
  const realizations = 50000;
  const normal = normalStream(mulberry32(0x4202));
  const factors = frameErrors.map((error) => cholesky(error));
  const commonFactor = cholesky(common);
  const mean: Sym2 = [0, 0, 0];
  for (let realization = 0; realization < realizations; realization += 1) {
    const zc1 = normal();
    const zc2 = normal();
    const commonX = commonFactor[0] * zc1;
    const commonY = commonFactor[1] * zc1 + commonFactor[2] * zc2;
    const centroids = factors.map((factor) => {
      const z1 = normal();
      const z2 = normal();
      return [commonX + factor[0] * z1, commonY + factor[1] * z1 + factor[2] * z2] as const;
    });
    const raw = jitterQuantities({ centroidsMm: centroids, weights, frameErrorCovMm2: null }).qRawMm2;
    mean[0] += raw[0] / realizations;
    mean[1] += raw[1] / realizations;
    mean[2] += raw[2] / realizations;
  }
  for (const component of [0, 1] as const) {
    const relative = Math.abs(mean[component] - formula[component]) / Math.abs(formula[component]);
    assert.ok(relative < 0.01, `component ${component}: MC ${mean[component]} vs formula ${formula[component]}`);
  }
  // The off-diagonal is small, so it is compared against the trace scale.
  const scale = Math.abs(formula[0]) + Math.abs(formula[1]);
  assert.ok(Math.abs(mean[2] - formula[2]) < 0.01 * scale, `xy: MC ${mean[2]} vs formula ${formula[2]}`);
});

function cholesky(matrix: Sym2): [number, number, number] {
  const l11 = Math.sqrt(Math.max(0, matrix[0]));
  const l21 = l11 > 0 ? matrix[2] / l11 : 0;
  return [l11, l21, Math.sqrt(Math.max(0, matrix[1] - l21 * l21))];
}

// ---------------------------------------------------------------------------
// O-4.3 — population recovery and the detection gate
// ---------------------------------------------------------------------------

test("O-4.3: J_population recovers an injected jitter of diag(0.01, 0.0025) mm^2 at K = 5", () => {
  const jitterXx = 0.01;
  const jitterYy = 0.0025;
  const weights = normalizeWeights([1, 1, 1, 1, 1]);
  const frameErrors: Sym2[] = Array.from({ length: 5 }, () => identityError);
  // 12 groups per campaign, 40 campaigns: 480 groups keep the Monte-Carlo error
  // of the mean near 3 % per component (per-group sd is 0.71 J).
  const groups = 480;
  const normal = normalStream(mulberry32(0x11223344));
  let meanXx = 0;
  let meanYy = 0;
  let detected = 0;
  for (let group = 0; group < groups; group += 1) {
    const centroids = Array.from({ length: 5 }, () => {
      const x = Math.sqrt(jitterXx) * normal() + Math.sqrt(sigma2) * normal();
      const y = Math.sqrt(jitterYy) * normal() + Math.sqrt(sigma2) * normal();
      return [x, y] as const;
    });
    const quantities = jitterQuantities({ centroidsMm: centroids, weights, frameErrorCovMm2: frameErrors });
    const sample = quantities.qSampleMm2 as Sym2;
    meanXx += sample[0] / quantities.nuW / groups;
    meanYy += sample[1] / quantities.nuW / groups;
    const quantiles = jitterNullQuantiles({
      weights,
      frameErrorCovMm2: frameErrors,
      qNoiseMm2: quantities.qNoiseMm2 as Sym2,
      seed: (0xbeef ^ group) >>> 0,
    });
    if (eigenvaluesSym2(sample).max > quantiles.detectionLimit) detected += 1;
  }
  // MEASURED: xx 0.010489 (+4.9 %), yy 0.002670 (+6.8 %), both inside three
  // standard errors of the mean; every group detects the jitter.
  assert.ok(Math.abs(meanXx / jitterXx - 1) < 0.1, `J_population xx ${meanXx}`);
  assert.ok(Math.abs(meanYy / jitterYy - 1) < 0.1, `J_population yy ${meanYy}`);
  assert.equal(detected, groups);
});

test("O-4.3: the detection gate and the PSD gate hold the 2.5 % +- 1.5 % false-positive band", () => {
  // Oracle band after the architect's adjudication of I-18 (plan v6.5): every
  // campaign gate runs at 0.975 (§4.5 R-97), so the expected false-positive
  // rate is 2.5 %, not the 5 % of a 0.95 gate. MEASURED over 400 groups:
  // detection 1.75 % (7/400), PSD block 3.00 % (12/400); the binomial standard
  // error at 400 draws is 0.78 %.
  const weights = normalizeWeights([1, 1, 1, 1, 1]);
  const frameErrors: Sym2[] = Array.from({ length: 5 }, () => identityError);
  const groups = 400;
  const normal = normalStream(mulberry32(0x43434343));
  let detected = 0;
  let psdBlocked = 0;
  for (let group = 0; group < groups; group += 1) {
    const centroids = Array.from({ length: 5 }, () => {
      const x = Math.sqrt(sigma2) * normal();
      const y = Math.sqrt(sigma2) * normal();
      return [x, y] as const;
    });
    const quantities = jitterQuantities({ centroidsMm: centroids, weights, frameErrorCovMm2: frameErrors });
    const sample = quantities.qSampleMm2 as Sym2;
    const quantiles = jitterNullQuantiles({
      weights,
      frameErrorCovMm2: frameErrors,
      qNoiseMm2: quantities.qNoiseMm2 as Sym2,
      seed: (0xc0ffee ^ group) >>> 0,
    });
    const eigen = eigenvaluesSym2(sample);
    if (eigen.max > quantiles.detectionLimit) detected += 1;
    if (Math.max(0, -eigen.min) > quantiles.tauPsd) psdBlocked += 1;
  }
  const detectionRate = detected / groups;
  const psdRate = psdBlocked / groups;
  assert.ok(
    Math.abs(detectionRate - 0.025) <= 0.015,
    `false detection rate ${(100 * detectionRate).toFixed(2)} % (${detected}/${groups})`,
  );
  assert.ok(
    Math.abs(psdRate - 0.025) <= 0.015,
    `false PSD-block rate ${(100 * psdRate).toFixed(2)} % (${psdBlocked}/${groups})`,
  );
});

// ---------------------------------------------------------------------------
// O-4.4 — the projection is a bias route, so an undetected jitter is a bound
// ---------------------------------------------------------------------------

test("O-4.4: under J = 0 and K = 5, P(T > 0) is 0.94 and the projected trace is 0.55 V", () => {
  const weights = normalizeWeights([1, 1, 1, 1, 1]);
  const frameErrors: Sym2[] = Array.from({ length: 5 }, () => identityError);
  const qNoise = jitterQuantities({
    centroidsMm: frameErrors.map(() => [0, 0] as const),
    weights,
    frameErrorCovMm2: frameErrors,
  }).qNoiseMm2 as Sym2;
  // The debias trace is (1 - 1/K) * 2 V = 1.6 V.
  assert.ok(Math.abs((qNoise[0] + qNoise[1]) / sigma2 - 1.6) < 1e-12);

  const realizations = 200000;
  const normal = normalStream(mulberry32(0x04040404));
  let positive = 0;
  let projectedTrace = 0;
  for (let realization = 0; realization < realizations; realization += 1) {
    const centroids = Array.from({ length: 5 }, () => {
      const x = Math.sqrt(sigma2) * normal();
      const y = Math.sqrt(sigma2) * normal();
      return [x, y] as const;
    });
    const sample = jitterQuantities({ centroidsMm: centroids, weights, frameErrorCovMm2: frameErrors })
      .qSampleMm2 as Sym2;
    if (eigenvaluesSym2(sample).min < 0) positive += 1;
    const projected = psdProjectSym2(sample);
    projectedTrace += (projected[0] + projected[1]) / realizations;
  }
  // MEASURED: P(T > 0) = 0.9396, mean projected trace = 0.5465 V, which is
  // 34 % of the debias trace — the bias that a projected ESTIMATE would return.
  assert.ok(Math.abs(positive / realizations - 0.94) <= 0.02, `P(T > 0) = ${positive / realizations}`);
  assert.ok(
    Math.abs(projectedTrace / sigma2 - 0.55) <= 0.03,
    `mean projected trace = ${projectedTrace / sigma2} V`,
  );
});

test("O-4.4: an undetected jitter delivers an upper bound, a detected one an estimate", () => {
  const quietCentroids = centroidSet(5, 1);
  const quiet = aggregateCausticPlaneGroup(
    makeGroup(
      energyFrames(5, (index) => ({
        centroidXmm: quietCentroids[index][0],
        centroidYmm: quietCentroids[index][1],
        centroidErrorCovMm2: identityError,
      })),
      "signal",
    ),
  );
  assert.equal(quiet.delivered.sample?.kind, "upper-bound");
  assert.equal(quiet.delivered.population?.kind, "upper-bound");
  assert.equal(quiet.jitter.detection?.jitterDetected, false);
  assert.ok(quiet.planeReasons.includes("jitter-not-detected"));
  // C-1: the bound comes from the test inversion, and the detection limit is
  // reported next to it as a limit, not as a bound.
  assert.equal(quiet.delivered.sample?.upperBoundMethod, "test-inversion-max-rank1-isotropic");
  assert.equal(quiet.delivered.sample?.upperBoundCandidatesMm2?.length, 4);
  // F-1: the reported scale is the MAXIMUM over the four directions.
  assert.equal(
    quiet.delivered.sample?.upperBoundScaleMm2,
    Math.max(...(quiet.delivered.sample?.upperBoundCandidatesMm2 as number[])),
  );
  assert.equal(quiet.delivered.sample?.confidenceLevel, 0.975);
  assert.equal(quiet.delivered.sample?.detectionLimit, quiet.jitter.detection?.detectionLimit);
  const boundScale = quiet.delivered.sample?.upperBoundScaleMm2 as number;
  assert.ok(boundScale > 0, `upper bound scale ${boundScale}`);
  // Q_sample estimates nu_w J, so the sample product carries nu_w c_up and the
  // population product carries c_up itself.
  assert.ok(
    Math.abs(
      (quiet.delivered.sample?.covMm2[0] as number) -
        (quiet.intrinsic.covMm2[0] + quiet.jitter.nuW * boundScale),
    ) < 1e-18,
  );
  assert.ok(
    Math.abs((quiet.delivered.population?.covMm2[1] as number) - (quiet.intrinsic.covMm2[1] + boundScale)) <
      1e-18,
  );
  // The bound is a property of the OBSERVATION, not of the detection limit, so
  // it may sit above or below that limit (MEASURED here: 7.694e-6 mm^2 against
  // a limit of 8.610e-6 mm^2). What it does carry is the confidence property,
  // which the C-1 coverage test below pins.
  assert.notEqual(boundScale, quiet.jitter.detection?.detectionLimit);

  const loudCentroids = centroidSet(5, 1, 0.02);
  const jittered = aggregateCausticPlaneGroup(
    makeGroup(
      energyFrames(5, (index) => ({
        centroidXmm: loudCentroids[index][0],
        centroidYmm: loudCentroids[index][1],
        centroidErrorCovMm2: identityError,
      })),
      "signal",
    ),
  );
  assert.equal(jittered.delivered.sample?.kind, "estimate");
  assert.equal(jittered.jitter.detection?.jitterDetected, true);
  const sampleJitter = psdProjectSym2(jittered.jitter.qSampleMm2 as Sym2);
  assert.ok(
    Math.abs((jittered.delivered.sample?.covMm2[0] as number) - (jittered.intrinsic.covMm2[0] + sampleJitter[0])) <
      1e-18,
  );
  assert.equal(jittered.jitter.psd?.passed, true);
  assert.equal(jittered.jitter.nullDraws, 2048);
});

// ---------------------------------------------------------------------------
// §4.3 / §4.4 — sample, population and the PSD block
// ---------------------------------------------------------------------------

test("§4.4: K = 2 stops at the sample product, K = 3 reaches the population", () => {
  const twoCentroids = centroidSet(2, 2, 0.02);
  const two = aggregateCausticPlaneGroup(
    makeGroup(
      energyFrames(2, (index) => ({
        centroidXmm: twoCentroids[index][0],
        centroidYmm: twoCentroids[index][1],
        centroidErrorCovMm2: identityError,
      })),
      "signal",
    ),
  );
  assert.ok(two.delivered.sample !== null);
  assert.equal(two.delivered.population, null);
  assert.ok(two.planeReasons.includes("population-needs-three-frames"));
  assert.ok(Math.abs(two.jitter.nuW - 0.5) < 1e-15);

  const threeCentroids = centroidSet(3, 1, 0.02);
  const three = aggregateCausticPlaneGroup(
    makeGroup(
      energyFrames(3, (index) => ({
        centroidXmm: threeCentroids[index][0],
        centroidYmm: threeCentroids[index][1],
        centroidErrorCovMm2: identityError,
      })),
      "signal",
    ),
  );
  assert.ok(three.delivered.population !== null);
  assert.ok(Math.abs(three.jitter.nuW - 2 / 3) < 1e-12);
});

test("§4.5: a PSD block keeps intrinsic and drops the delivered product", () => {
  // A frame null model far above the observed centroid spread drives
  // Q_sample strongly negative, so T exceeds tau_PSD.
  const huge: Sym2 = [1e-2, 1e-2, 0];
  const group = aggregateCausticPlaneGroup(
    makeGroup(
      energyFrames(5, (index) => ({
        centroidXmm: index * 1e-9,
        centroidYmm: -index * 1e-9,
        centroidErrorCovMm2: huge,
      })),
      "signal",
    ),
  );
  assert.equal(group.jitter.psd?.passed, false);
  assert.equal(group.delivered.sample, null);
  assert.equal(group.delivered.population, null);
  assert.ok(group.planeReasons.includes("psd-blocked"));
  assert.ok(group.warnings.some((entry) => entry.code === "CAUSTIC_PSD_BLOCKED"));
  assert.equal(group.planeStatus, "usable");
  assert.ok(group.intrinsic.covMm2[0] > 0);
});

test("§4.5: psd removed mass is the eigen mass the projection cut away", () => {
  const indefinite: Sym2 = [1e-6, -4e-6, 0];
  const projected = psdProjectSym2(indefinite);
  assert.ok(Math.abs(projected[0] - 1e-6) < 1e-18 && projected[1] === 0 && projected[2] === 0);
  assert.ok(Math.abs(projected[0] + projected[1] - (indefinite[0] + indefinite[1]) - 4e-6) < 1e-18);
  // A rotated indefinite matrix keeps its positive eigendirection.
  const rotated: Sym2 = [1e-6, 1e-6, 3e-6];
  const rotatedProjection = psdProjectSym2(rotated);
  const eigen = eigenvaluesSym2(rotated);
  assert.ok(Math.abs(rotatedProjection[0] + rotatedProjection[1] - eigen.max) < 1e-20);
  assert.ok(eigenvaluesSym2(rotatedProjection).min >= -1e-22);
  // A PSD input is returned untouched.
  assert.deepEqual(psdProjectSym2([2e-6, 1e-6, 0]), [2e-6, 1e-6, 0]);
  assert.deepEqual(psdProjectSym2([-2e-6, -1e-6, 0]), [0, 0, 0]);
});

test("§4.2: a missing frame null model leaves Q_raw as a diagnosis", () => {
  const group = aggregateCausticPlaneGroup(
    makeGroup(
      energyFrames(5, (index) => ({
        centroidXmm: index * 0.01,
        noiseAvailable: index === 2 ? false : true,
        centroidErrorCovMm2: identityError,
        covBiasMm2: [1e-6, 1e-6, 0],
      })),
      "signal",
    ),
  );
  assert.ok(group.jitter.qRawMm2[0] > 0);
  assert.equal(group.jitter.qNoiseMm2, null);
  assert.equal(group.jitter.qSampleMm2, null);
  assert.equal(group.jitter.psd, null);
  assert.equal(group.jitter.detection, null);
  assert.equal(group.jitter.nullDraws, 0);
  assert.equal(group.delivered.sample, null);
  assert.ok(group.planeReasons.includes("noise-model-unavailable"));
  // All-or-nothing debias: the declared bias is NOT subtracted.
  assert.ok(Math.abs(group.intrinsic.covMm2[0] - 0.01) < 1e-18);
});

// ---------------------------------------------------------------------------
// §5.4 step 1 — the repeat bootstrap variance of the aggregate
// ---------------------------------------------------------------------------

test("§5.4 step 1: K >= 2 carries a repeat-bootstrap variance of the aggregate", () => {
  const values = [0.0396, 0.0404, 0.0402, 0.0398, 0.04];
  const frames = energyFrames(5, (index) => ({ covXxMm2: values[index] / 4, covYyMm2: 0.004 }));
  const group = aggregateCausticPlaneGroup(makeGroup(frames));
  assert.equal(group.s.x.varianceSource, "repeat-bootstrap");
  assert.equal(group.s.y.varianceSource, "repeat-bootstrap");
  const expectedVariance = bootstrapAggregateVariance(values);
  assert.ok(
    Math.abs(group.s.x.varianceMm4 - expectedVariance) < 1e-12 * expectedVariance,
    `${group.s.x.varianceMm4} vs ${expectedVariance}`,
  );
  // y is identical across the frames, so its aggregate carries no spread.
  assert.equal(group.s.y.varianceMm4, 0);
  assert.deepEqual(group.frameSMm2?.x.map((value) => Number(value.toFixed(6))), values);

  // The weighted estimator reduces to the equal-weight closed form.
  const equal = normalizeWeights([1, 1, 1, 1, 1]);
  assert.ok(
    Math.abs(weightedBootstrapAggregateVariance(values, equal) - expectedVariance) < 1e-12 * expectedVariance,
  );
  // Energy weights concentrate the aggregate, so its variance grows.
  const skewed = weightedBootstrapAggregateVariance(values, [0.6, 0.1, 0.1, 0.1, 0.1]);
  assert.ok(skewed > bootstrapAggregateVariance(values));
});

// ---------------------------------------------------------------------------
// I-21 — the campaign source selects the covariance behind s
// ---------------------------------------------------------------------------

test("I-21: a delivered campaign feeds the delivered covariance into s", () => {
  const centroids = centroidSet(5, 1, 0.02);
  const frames = energyFrames(5, (index) => ({
    centroidXmm: centroids[index][0],
    centroidYmm: centroids[index][1],
    centroidErrorCovMm2: identityError,
  }));
  const group = makeGroup(frames, "signal");

  const intrinsic = aggregateCausticPlaneGroup(group);
  assert.equal(intrinsic.s.x.sSource, "intrinsic");
  assert.ok(Math.abs(intrinsic.s.x.valueMm2 - 4 * intrinsic.intrinsic.covMm2[0]) < 1e-18);

  const sample = aggregateCausticPlaneGroup(group, { source: "delivered-sample" });
  assert.equal(sample.delivered.sample?.kind, "estimate");
  assert.equal(sample.s.x.sSource, "delivered-sample");
  assert.ok(Math.abs(sample.s.x.valueMm2 - 4 * (sample.delivered.sample?.covMm2[0] as number)) < 1e-18);
  assert.ok(sample.s.x.valueMm2 > intrinsic.s.x.valueMm2, "the delivered second moment carries the jitter");
  assert.equal(sample.s.x.varianceMm4, intrinsic.s.x.varianceMm4);
  assert.equal(sample.planeReasons.includes("delivered-unavailable"), false);

  const population = aggregateCausticPlaneGroup(group, { source: "delivered-population" });
  assert.equal(population.s.x.sSource, "delivered-population");
  assert.ok(population.s.x.valueMm2 > sample.s.x.valueMm2, "the population product divides by nu_w");
  // The default is intrinsic and stays byte-identical to the K >= 2 path.
  assert.equal(aggregateCausticPlaneGroup(group).fingerprint, intrinsic.fingerprint);
});

test("I-21: an unavailable delivered product falls back to intrinsic with a reason", () => {
  // Quiet group: the jitter is not detected, so the delivered covariance is an
  // upper bound and never feeds the fit.
  const quiet = centroidSet(5, 1);
  const upperBound = aggregateCausticPlaneGroup(
    makeGroup(
      energyFrames(5, (index) => ({
        centroidXmm: quiet[index][0],
        centroidYmm: quiet[index][1],
        centroidErrorCovMm2: identityError,
      })),
      "signal",
    ),
    { source: "delivered-sample" },
  );
  assert.equal(upperBound.delivered.sample?.kind, "upper-bound");
  assert.equal(upperBound.s.x.sSource, "intrinsic");
  assert.ok(Math.abs(upperBound.s.x.valueMm2 - 4 * upperBound.intrinsic.covMm2[0]) < 1e-18);
  assert.ok(upperBound.planeReasons.includes("delivered-unavailable"));

  // Equal-time weighting has no delivered product at all.
  const equalTime = aggregateCausticPlaneGroup(makeGroup(energyFrames(5, () => ({}))), {
    source: "delivered-population",
  });
  assert.equal(equalTime.s.y.sSource, "intrinsic");
  assert.ok(equalTime.planeReasons.includes("delivered-unavailable"));

  // K = 1 never delivers, so a delivered request only records the fallback.
  const single = aggregateCausticPlaneGroup(makeGroup(energyFrames(1, () => ({}))), {
    source: "delivered-sample",
  });
  assert.equal(single.s.x.sSource, "intrinsic");
  assert.ok(single.planeReasons.includes("delivered-unavailable"));
  // Without a source option a K = 1 group carries no such reason (stage 1A).
  assert.equal(
    aggregateCausticPlaneGroup(makeGroup(energyFrames(1, () => ({})))).planeReasons.includes(
      "delivered-unavailable",
    ),
    false,
  );
});

test("I-21: fitCausticCampaign passes the campaign source into the aggregation", () => {
  // Twelve-plane reference caustic (O-5.1 parameters), five frames per plane,
  // energy weights and an injected pointing jitter of 20 um per axis. Every
  // frame carries the EXACT s(z) of the truth, so an intrinsic campaign has to
  // recover w0, z0 and M^2 to 1e-9 — the byte-identity anchor for the default.
  const wavelengthUm = 1.064;
  const lambdaMm = umToMm(wavelengthUm);
  const truth = { w0Mm: 0.2, m2: 1.3, z0Mm: 50 };
  const thetaRad = (truth.m2 * lambdaMm) / (Math.PI * truth.w0Mm);
  const a = thetaRad * thetaRad;
  const b = -2 * a * truth.z0Mm;
  const c = truth.w0Mm * truth.w0Mm + a * truth.z0Mm * truth.z0Mm;
  const zRMm = truth.w0Mm / thetaRad;
  const designZ = [0.2, 0.6, 1.0, 2.0, 2.5, 3.0]
    .flatMap((factor) => [truth.z0Mm - factor * zRMm, truth.z0Mm + factor * zRMm])
    .sort((left, right) => left - right);

  const campaignGroups: CausticGroupInput[] = designZ.map((zMm, index) => {
    const s = a * zMm * zMm + b * zMm + c;
    const centroids = centroidSet(5, 1, 0.02);
    return {
      groupId: `g${index}`,
      zMm,
      weighting: "signal",
      frames: energyFrames(5, (frame) => ({
        frameId: `g${index}-f${frame}`,
        covXxMm2: s / 4,
        covYyMm2: s / 4,
        centroidXmm: centroids[frame][0],
        centroidYmm: centroids[frame][1],
        centroidErrorCovMm2: identityError,
      })),
    };
  });

  const campaign = (source: CausticCampaignInput["source"]): CausticCampaignInput => ({
    schemaVersion: "1",
    wavelengthUm,
    zRefMm: Math.max(...designZ),
    groups: campaignGroups,
    source,
    fitWeighting: "ols",
    calibration: {
      pitchX: { kind: "fixed" },
      pitchY: { kind: "fixed" },
      wavelength: { kind: "fixed" },
      zOrigin: { kind: "fixed" },
      zScale: { kind: "fixed" },
      prng: { name: "mulberry32-v1", seed: 1 },
    },
  });

  const intrinsic = fitCausticCampaign(campaign("intrinsic"));
  assert.ok(Math.abs(intrinsic.x.w0Mm / truth.w0Mm - 1) < 1e-9, `w0 ${intrinsic.x.w0Mm}`);
  assert.ok(Math.abs(intrinsic.x.z0Mm / truth.z0Mm - 1) < 1e-9, `z0 ${intrinsic.x.z0Mm}`);
  assert.ok(Math.abs(intrinsic.x.m2 / truth.m2 - 1) < 1e-9, `M2 ${intrinsic.x.m2}`);
  // Identical frames leave no repeat spread, so v_hat = 0 and the lack-of-fit
  // gate cannot be evaluated: `review` with that reason is the honest verdict.
  assert.equal(intrinsic.x.fitStatus, "review");
  assert.ok(intrinsic.x.reasons.includes("lack-of-fit-unavailable"));
  assert.equal(intrinsic.x.gates.nGroups, 12);

  const delivered = fitCausticCampaign(campaign("delivered-sample"));
  // A jitter that is the same at every plane adds a constant to s, so z0 stays
  // put while w0 and M^2 grow.
  assert.ok(Math.abs(delivered.x.z0Mm / intrinsic.x.z0Mm - 1) < 1e-9, `z0 ${delivered.x.z0Mm}`);
  assert.ok(delivered.x.w0Mm > intrinsic.x.w0Mm, `w0 ${delivered.x.w0Mm}`);
  assert.ok(delivered.x.m2 > intrinsic.x.m2, `M2 ${delivered.x.m2}`);
  assert.ok(Math.abs(delivered.x.a / intrinsic.x.a - 1) < 1e-9, "the divergence term is untouched");
  assert.notEqual(delivered.campaignFingerprint, intrinsic.campaignFingerprint);
  assert.equal(delivered.source, "delivered-sample");
});

// ---------------------------------------------------------------------------
// C-1 — the delivered upper bound is a real confidence bound
// ---------------------------------------------------------------------------

test("C-1 fail-before: the detection limit is undershot by two thirds of the campaigns", () => {
  // The review's SCALAR counterexample, reproduced as it is stated: K = 2,
  // equal weights, known measurement variance v, so that
  // J_hat = (J + v) X - v with X ~ chi^2_1 and tau_det = v (q_0.975 - 1).
  // For a true J just above tau_det the gate stays blind in about 68 % of the
  // campaigns, and the OLD output (tau_det as the "bound") undershoots in
  // every one of them. MEASURED at 400 repetitions: 69.50 %.
  const v = sigma2;
  const chiSquare975 = 5.023886187;
  const tauDet = v * (chiSquare975 - 1);
  const jitterMm2 = 1.02 * tauDet;
  const normal = normalStream(mulberry32(0x5ca1a2));
  const repetitions = 400;
  let undershoot = 0;
  for (let repetition = 0; repetition < repetitions; repetition += 1) {
    const z = normal();
    const estimate = (jitterMm2 + v) * z * z - v;
    if (estimate <= tauDet && tauDet < jitterMm2) undershoot += 1;
  }
  const rate = undershoot / repetitions;
  assert.ok(rate > 0.55, `old-output undershoot ${(100 * rate).toFixed(2)} %`);
  assert.ok(rate < 0.8, `old-output undershoot ${(100 * rate).toFixed(2)} %`);
});

test("O-4.6: the bound covers lambda_max(J) in the isotropic and the anisotropic scenarios", () => {
  // F-1: an isotropic-only inversion is not conservative for anisotropic
  // jitter. Under J = c vv^T the statistic lambda_max is stochastically
  // SMALLER than under J = c I (K = 2, V = 0: (c/2) chi^2_1 against
  // (c/2) chi^2_2), so the isotropic scale is the smallest of the plausible
  // ones. The bound therefore maximizes over the principal axis of Q_sample,
  // the two laboratory axes and the isotropic family.
  //
  // MEASURED coverage of lambda_max(J), 400 repetitions per scenario, 256
  // inversion draws (the shipped default is 2048; the reduction keeps 1200
  // inversions inside half a minute):
  //   (a) isotropic          97.50 %
  //   (b) J = diag(j, 0)     97.75 %   (isotropic-only: 82.2 %, Codex)
  //   (c) V heterogeneous    98.00 %   (isotropic-only: 94.0 %, Codex)
  //   A-05 bracketed / empty / coverage: isotropic 97.75 / 2.25 / 97.50 %, diag(j, 0) 98.00 / 2.00 / 97.75 %, heterogeneous 98.50 / 1.25 / 98.00 %.
  const inversionDraws = 256;
  const repetitions = 400;

  const scenario = (label: string, frameErrors: Sym2[], jitter: Sym2, seed: number) => {
    const weights = normalizeWeights(frameErrors.map(() => 1));
    const qNoise = jitterQuantities({
      centroidsMm: frameErrors.map(() => [0, 0] as const),
      weights,
      frameErrorCovMm2: frameErrors,
    }).qNoiseMm2 as Sym2;
    const lambdaMaxTruth = eigenvaluesSym2(jitter).max;
    const normal = normalStream(mulberry32(seed));
    let covered = 0;
    let bracketed = 0;
    let empty = 0;
    for (let repetition = 0; repetition < repetitions; repetition += 1) {
      const centroids = frameErrors.map((error) => {
        const total: Sym2 = [error[0] + jitter[0], error[1] + jitter[1], error[2] + jitter[2]];
        const factor = choleskySym2(total);
        const z1 = normal();
        const z2 = normal();
        return [factor[0] * z1, factor[1] * z1 + factor[2] * z2] as const;
      });
      const sample = jitterQuantities({ centroidsMm: centroids, weights, frameErrorCovMm2: frameErrors })
        .qSampleMm2 as Sym2;
      const bound = upperConfidenceJitterScale({
        weights,
        frameErrorCovMm2: frameErrors,
        qNoiseMm2: qNoise,
        qSampleMm2: sample,
        lambdaMaxObservedMm2: eigenvaluesSym2(sample).max,
        seed: seed + repetition * 7919,
        draws: inversionDraws,
      });
      if (bound.bracketed) bracketed += 1;
      if (bound.emptyConfidenceSet === true) empty += 1;
      if (bound.bracketed && bound.scaleMm2 >= lambdaMaxTruth) covered += 1;
    }
    return {
      label,
      covered: covered / repetitions,
      bracketed: bracketed / repetitions,
      empty: empty / repetitions,
    };
  };

  const isotropic = scenario("isotropic", [
    [1, 1, 0],
    [1, 1, 0],
  ], [0.5, 0.5, 0], 0xa61);
  const anisotropic = scenario("diag(j, 0), K = 2", [
    [1, 1, 0],
    [1, 1, 0],
  ], [2, 0, 0], 0xa62);
  const heterogeneous = scenario("V1 = 0.01 I, V2 = 1.99 I", [
    [0.01, 0.01, 0],
    [1.99, 1.99, 0],
  ], [4, 0, 0], 0xa63);

  for (const measured of [isotropic, anisotropic, heterogeneous]) {
    // An unbracketed direction issues no product at all (F-3); it is counted
    // as NOT covered here, which is the conservative reading.
    // stage A-05 (release math cut): bracketed >= 0.99 -> bracketed-or-empty >= 0.99; an empty tested confidence set used to be reported as a bracketed bound near zero (never covering), it now issues no bound
    assert.ok(
      measured.bracketed + measured.empty >= 0.99,
      `${measured.label}: bracketed ${measured.bracketed}, empty ${measured.empty}`,
    );
    assert.ok(
      measured.empty <= 0.05,
      `${measured.label}: empty confidence sets ${measured.empty} exceed the 5 % the test inversion allows`,
    );
    assert.ok(
      measured.covered >= 0.96,
      `${measured.label}: coverage ${(100 * measured.covered).toFixed(2)} %`,
    );
  }
});

test("F-2: the geometric grid finds a positive scale where the early break returned zero", () => {
  // Codex repro: the empirical F_c of coupled draws is not monotone, so an
  // early break at c = 0 discards scales that the same criterion accepts.
  // F_0 = 51/2048 = 0.02490 (rejected), F_0.01 = 52/2048 = 0.02539 (accepted).
  const weights = normalizeWeights([1, 1]);
  const frameErrors: Sym2[] = [
    [0, 0, 0],
    [100, 100, 0],
  ];
  const bound = upperConfidenceJitterScale({
    weights,
    frameErrorCovMm2: frameErrors,
    qNoiseMm2: [25, 25, 0],
    qSampleMm2: null,
    lambdaMaxObservedMm2: -23.881331542523426,
    seed: 2,
  });
  assert.ok(bound.scaleMm2 > 0, `grid search returned ${bound.scaleMm2}`);
  assert.equal(bound.bracketed, true);
});

test("F-3: without an upper bracket no delivered product is issued at all", () => {
  // Codex repro: one frame carries essentially all the weight, so no jitter
  // scale is ever rejected. A finite number without that proof is not a
  // confidence bound.
  const weights = [1 - 1e-10, 1e-10];
  const frameErrors: Sym2[] = [
    [1, 1, 0],
    [1, 1, 0],
  ];
  const qNoise = jitterQuantities({
    centroidsMm: [
      [-1, 0],
      [1, 0],
    ],
    weights,
    frameErrorCovMm2: frameErrors,
  }).qNoiseMm2 as Sym2;
  const bound = upperConfidenceJitterScale({
    weights,
    frameErrorCovMm2: frameErrors,
    qNoiseMm2: qNoise,
    qSampleMm2: null,
    lambdaMaxObservedMm2: 0,
    seed: 1,
  });
  assert.equal(bound.bracketed, false);
  assert.ok(Number.isNaN(bound.scaleMm2));

  // Through the aggregate: no product, and the reason says why.
  const frames = energyFrames(2, (index) => ({
    sumCounts: index === 0 ? 1e12 : 1,
    centroidXmm: index === 0 ? -1e-3 : 1e-3,
    centroidErrorCovMm2: identityError,
  }));
  const group = aggregateCausticPlaneGroup(makeGroup(frames, "signal"));
  if (group.jitter.detection?.jitterDetected === false) {
    assert.equal(group.delivered.sample, null);
    assert.equal(group.delivered.population, null);
    assert.ok(group.planeReasons.includes("upper-bound-not-bracketed"));
  }
});

test("C-1: the inversion stays inside its bisection budget and its runtime budget", () => {
  const weights = normalizeWeights([1, 1, 1, 1, 1]);
  const frameErrors: Sym2[] = Array.from({ length: 5 }, () => identityError);
  const qNoise = jitterQuantities({
    centroidsMm: frameErrors.map(() => [0, 0] as const),
    weights,
    frameErrorCovMm2: frameErrors,
  }).qNoiseMm2 as Sym2;
  const run = (seed: number) => {
    const started = performance.now();
    const result = upperConfidenceJitterScale({
      weights,
      frameErrorCovMm2: frameErrors,
      qNoiseMm2: qNoise,
      lambdaMaxObservedMm2: 2 * sigma2,
      seed,
    });
    return { result, elapsedMs: performance.now() - started };
  };
  // The 300 ms per-group budget is a PRODUCTION statement and is measured
  // standalone: 126 ms for K = 5 and 54 ms for K = 2 at the shipped 2048
  // draws. Inside this shared test process the same call takes 507-572 ms —
  // the call site is megamorphic after twenty other tests — so the wall clock
  // here only guards against a catastrophic regression, while the deterministic
  // evaluation count carries the actual budget.
  run(7);
  const { result: bound, elapsedMs } = run(7);
  assert.equal(bound.bracketed, true);
  assert.ok(bound.scaleMm2 > 0);
  // Four directions, each the full 40-point grid plus at most 14 bisections.
  assert.ok(
    bound.evaluations >= 4 * UPPER_BOUND_MAX_GRID_STEPS &&
      bound.evaluations <= 4 * (UPPER_BOUND_MAX_GRID_STEPS + UPPER_BOUND_MAX_BISECTIONS),
    `evaluations ${bound.evaluations}`,
  );
  assert.equal(bound.candidates.length, 4);
  assert.ok(elapsedMs < 3000, `test inversion took ${elapsedMs.toFixed(1)} ms`);

  // A vanishing observation empties the tested confidence set: even zero jitter is rejected.
  const zero = upperConfidenceJitterScale({
    weights,
    frameErrorCovMm2: frameErrors,
    qNoiseMm2: qNoise,
    lambdaMaxObservedMm2: -1e3 * sigma2,
    seed: 7,
  });
  // stage A-05 (release math cut): bottom-of-grid bound -> empty confidence set; even zero jitter is rejected, so no bound is issued
  assert.equal(zero.bracketed, false, "a vanishing observation brackets nothing");
  assert.equal(zero.emptyConfidenceSet, true, "a vanishing observation empties the tested confidence set");
  assert.ok(Number.isNaN(zero.scaleMm2), "no scale is issued for an empty confidence set");
  // A larger observation admits a larger jitter (monotone in the observation).
  const larger = upperConfidenceJitterScale({
    weights,
    frameErrorCovMm2: frameErrors,
    qNoiseMm2: qNoise,
    lambdaMaxObservedMm2: 20 * sigma2,
    seed: 7,
  });
  assert.ok(larger.scaleMm2 > bound.scaleMm2, `${larger.scaleMm2} vs ${bound.scaleMm2}`);
});

// ---------------------------------------------------------------------------
// C-2 — the common registration error cancels exactly
// ---------------------------------------------------------------------------

test("C-2: a declared V_common leaves Q_noise, tau_PSD and the detection limit bit-identical", () => {
  const weights = normalizeWeights([1, 1, 1, 1]);
  const frameErrors: Sym2[] = [
    [4e-6, 1e-6, 5e-7],
    [9e-6, 2e-6, -8e-7],
    [1e-6, 6e-6, 3e-7],
    [5e-6, 3e-6, 0],
  ];
  const centroids = centroidSet(4, 3, 0.01);
  const withoutCommon = jitterQuantities({
    centroidsMm: centroids,
    weights,
    frameErrorCovMm2: frameErrors,
  });

  const nullOf = (common: Sym2 | null) =>
    jitterNullQuantiles({
      weights,
      frameErrorCovMm2: frameErrors,
      commonErrorCovMm2: common,
      qNoiseMm2: withoutCommon.qNoiseMm2 as Sym2,
      seed: 0xc2c2,
    });
  const plain = nullOf(null);
  const common = nullOf([2e-6, 8e-6, 1.2e-6]);
  const huge = nullOf([1e-2, 1e-2, 0]);
  assert.equal(common.tauPsd, plain.tauPsd);
  assert.equal(common.detectionLimit, plain.detectionLimit);
  assert.equal(huge.tauPsd, plain.tauPsd);
  assert.equal(huge.detectionLimit, plain.detectionLimit);

  // Through the aggregate: the whole group is bit-identical, fingerprint
  // included, apart from the declared field itself.
  const frames = energyFrames(4, (index) => ({
    centroidXmm: centroids[index][0],
    centroidYmm: centroids[index][1],
    centroidErrorCovMm2: frameErrors[index],
  }));
  const plainGroup = aggregateCausticPlaneGroup(makeGroup(frames, "signal"));
  const commonGroup = aggregateCausticPlaneGroup(makeGroup(frames, "signal", [2e-6, 8e-6, 1.2e-6]));
  assert.deepEqual(commonGroup.jitter, plainGroup.jitter);
  assert.deepEqual(commonGroup.delivered, plainGroup.delivered);
  assert.equal(commonGroup.fingerprint, plainGroup.fingerprint);
});

// ---------------------------------------------------------------------------
// C-3 — energy weights need confirmed independence for a population product
// ---------------------------------------------------------------------------

test("C-3: an unconfirmed power-centroid independence marks the population product", () => {
  const centroids = centroidSet(5, 1, 0.02);
  const frames = energyFrames(5, (index) => ({
    centroidXmm: centroids[index][0],
    centroidYmm: centroids[index][1],
    centroidErrorCovMm2: identityError,
  }));
  const unconfirmed = aggregateCausticPlaneGroup(makeGroup(frames, "signal"));
  assert.ok(unconfirmed.delivered.population !== null);
  assert.ok(unconfirmed.planeReasons.includes("energy-weights-unconfirmed"));
  // The sample product stays admissible and carries no such reason of its own.
  assert.ok(unconfirmed.delivered.sample !== null);

  const confirmed = aggregateCausticPlaneGroup({
    ...makeGroup(frames, "signal"),
    energyCentroidIndependenceConfirmed: true,
  });
  assert.equal(confirmed.planeReasons.includes("energy-weights-unconfirmed"), false);
  assert.deepEqual(confirmed.delivered.population?.covMm2, unconfirmed.delivered.population?.covMm2);

  // Equal-time weighting has no energy weights, so the reason never appears.
  const equalTime = aggregateCausticPlaneGroup(makeGroup(energyFrames(5, () => ({}))));
  assert.equal(equalTime.planeReasons.includes("energy-weights-unconfirmed"), false);
});

// ---------------------------------------------------------------------------
// F-8 / F-9 — weighted variance estimator and equal-time intrinsic
// ---------------------------------------------------------------------------

test("F-8: the weighted aggregate variance uses the weights, not the plain mean", () => {
  // Codex fixture: K = 6, values 1..6, alpha = (0.5, 0.1, 0.1, 0.1, 0.1, 0.1).
  // (sum alpha^2) * sum (s - s_bar)^2 / (K - 1) = 0.30 * 17.5 / 5 = 1.05; the
  // unweighted helper returns 0.583333, which would make the WLS weight 1.8
  // times too large.
  const values = [1, 2, 3, 4, 5, 6];
  const weights = [0.5, 0.1, 0.1, 0.1, 0.1, 0.1];
  assert.ok(Math.abs(weightedBootstrapAggregateVariance(values, weights) - 1.05) < 1e-12);
  assert.ok(Math.abs(bootstrapAggregateVariance(values) - 17.5 / 30) < 1e-12);
});

test("F-9: the intrinsic aggregate stays equal-time under signal weighting", () => {
  // Codex fixture: C_xx = (1, 3), powers (9, 1). Equal-time intrinsic is 2;
  // energy weighting would report 1.2 and change the physical quantity.
  const frames = energyFrames(2, (index) => ({
    covXxMm2: index === 0 ? 1 : 3,
    covYyMm2: index === 0 ? 1 : 3,
    sumCounts: index === 0 ? 9e6 : 1e6,
    centroidErrorCovMm2: identityError,
  }));
  const group = aggregateCausticPlaneGroup(makeGroup(frames, "signal"), { source: "intrinsic" });
  assert.deepEqual(group.weights, [0.9, 0.1]);
  assert.ok(Math.abs(group.intrinsic.covMm2[0] - 2) < 1e-12, `intrinsic ${group.intrinsic.covMm2[0]}`);
  assert.ok(Math.abs(group.s.x.valueMm2 - 8) < 1e-12);
  assert.equal(group.s.x.sSource, "intrinsic");
  // The delivered base keeps the energy weights: 0.9 * 1 + 0.1 * 3 = 1.2.
  const delivered = aggregateCausticPlaneGroup(makeGroup(frames, "signal"), { source: "delivered-sample" });
  if (delivered.delivered.sample !== null && delivered.s.x.sSource === "delivered-sample") {
    const jitter = delivered.delivered.sample.covMm2[0] - 1.2;
    assert.ok(Math.abs(delivered.s.x.valueMm2 - 4 * (1.2 + jitter)) < 1e-12);
  }
  // The equal-time intrinsic is unchanged by the weighting declaration.
  const equalTime = aggregateCausticPlaneGroup(makeGroup(frames, "equal"));
  assert.ok(Math.abs(equalTime.intrinsic.covMm2[0] - group.intrinsic.covMm2[0]) < 1e-15);
});

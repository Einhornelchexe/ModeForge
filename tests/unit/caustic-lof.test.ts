import assert from "node:assert/strict";
import test from "node:test";
import { mulberry32, umToMm } from "../../packages/core/src/index.ts";
import {
  bootstrapAggregateVariance,
  lackOfFit,
  lackOfFitStatistic,
  normalStream,
  orderStatisticQuantile,
} from "../../packages/caustic/src/lof.ts";
import {
  buildScaling,
  fitQuadratic,
  pivotedHouseholderQr,
  quadraticDesignMatrix,
} from "../../packages/caustic/src/scaling.ts";

// ---------------------------------------------------------------------------
// O-5.4 — calibration of the lack-of-fit gate (Plan v6 §5.4).
//
// Synthetic reference caustic (§11 O-5.1 parameters) on a ten-plane design.
// Noise model: a relative scatter of s per frame. Anchor for the level: the
// repo measured a released-width scatter of 1.43 % at SNR 20 for well resolved
// scenes (§2.4); scaled to the SNR 50 of the reference campaign that is 0.57 %
// on w, hence about 1.2 % on s = w^2.
// ---------------------------------------------------------------------------

const wavelengthUm = 1.064;
const w0Mm = 0.2;
const m2 = 1.3;
const z0Mm = 50;
const lambdaMm = umToMm(wavelengthUm);
const theta = (m2 * lambdaMm) / (Math.PI * w0Mm);
const aTrue = theta * theta;
const bTrue = -2 * aTrue * z0Mm;
const cTrue = w0Mm * w0Mm + aTrue * z0Mm * z0Mm;
const zRMm = w0Mm / theta;
let relativeSScatter = 0.012;

/** Run `body` with a different relative frame scatter (O-5.4b operating points). */
function withScatter<T>(scatter: number, body: () => T): T {
  const previous = relativeSScatter;
  relativeSScatter = scatter;
  try {
    return body();
  } finally {
    relativeSScatter = previous;
  }
}

const designZ = [0.2, 0.6, 1.0, 2.0, 2.5]
  .flatMap((factor) => [z0Mm - factor * zRMm, z0Mm + factor * zRMm])
  .sort((left, right) => left - right);
const sTrue = designZ.map((z) => aTrue * z * z + bTrue * z + cTrue);
const scaling = buildScaling(designZ);
const u = designZ.map((z) => (z - scaling.zcMm) / scaling.zsMm);
const groupCount = designZ.length;

/** 400 campaigns x 2 axes = 800 axis tests, as pinned by O-5.4. */
const campaigns = 400;
const campaignSeed = (campaign: number, axis: number): number => 0xc0ffee00 + campaign * 4 + axis;
const nullSeed = (campaign: number, axis: number): number => 0x5eed0000 + campaign * 4 + axis;

type Campaign = { sMm2: number[]; varianceMm4: number[]; fittedMm2: number[]; G: number };

/**
 * One synthetic campaign. `cubicFraction` adds a cubic term whose amplitude at
 * the design edge is that fraction of the quadratic coefficient in the scaled
 * coordinate, i.e. delta(u) = fraction * a * z_s^2 * u^3.
 */
function makeCampaign(seed: number, frames: number, cubicFraction = 0): Campaign {
  const normal = normalStream(mulberry32(seed));
  const sMm2: number[] = [];
  const varianceMm4: number[] = [];
  for (let group = 0; group < groupCount; group += 1) {
    const truth =
      sTrue[group] + cubicFraction * aTrue * scaling.zsMm * scaling.zsMm * u[group] ** 3;
    const sd = relativeSScatter * sTrue[group];
    if (frames === 1) {
      // K = 1: the frame null model measures v_s on the observed frame.
      const value = truth + sd * normal();
      sMm2.push(value);
      varianceMm4.push((relativeSScatter * value) ** 2);
      continue;
    }
    const values: number[] = [];
    for (let frame = 0; frame < frames; frame += 1) values.push(truth + sd * normal());
    sMm2.push(values.reduce((sum, value) => sum + value, 0) / frames);
    varianceMm4.push(bootstrapAggregateVariance(values));
  }
  const fit = fitQuadratic(designZ, sMm2, null);
  return {
    sMm2,
    varianceMm4,
    fittedMm2: fit.fitted,
    G: lackOfFitStatistic(sMm2, fit.fitted, varianceMm4),
  };
}

function pipelineFlagRate(frames: number, cubicFraction = 0): { rate: number; flagged: number; total: number } {
  let flagged = 0;
  let total = 0;
  for (let campaign = 0; campaign < campaigns; campaign += 1) {
    for (let axis = 0; axis < 2; axis += 1) {
      const data = makeCampaign(campaignSeed(campaign, axis), frames, cubicFraction);
      const result = lackOfFit({
        zMm: designZ,
        sMm2: data.sMm2,
        varianceMm4: data.varianceMm4,
        framesPerGroup: designZ.map(() => frames),
        fittedMm2: data.fittedMm2,
        weighted: false,
        seed: nullSeed(campaign, axis),
      });
      total += 1;
      if (!result.passed) flagged += 1;
    }
  }
  return { rate: flagged / total, flagged, total };
}

// ---------------------------------------------------------------------------
// Building blocks
// ---------------------------------------------------------------------------

test("§5.4: the 0.975 quantile is an order statistic, never an interpolation", () => {
  const values = Float64Array.from({ length: 2048 }, (_unused, index) => index);
  // ceil(0.975 * 2048) = 1997, so the 1997th smallest value (index 1996).
  assert.equal(orderStatisticQuantile(values, 0.975), 1996);
  assert.equal(orderStatisticQuantile(values, 1), 2047);
  assert.equal(orderStatisticQuantile(values, 0), 0);
  assert.equal(orderStatisticQuantile(new Float64Array(0), 0.975), Number.NaN);
});

test("§6.1: Box-Muller consumes two uniforms and returns both normals in order", () => {
  const draw = (): number[] => {
    const normal = normalStream(mulberry32(0xa1fa5eed));
    return Array.from({ length: 8 }, () => normal());
  };
  assert.deepEqual(draw(), draw());
  const sample: number[] = [];
  const normal = normalStream(mulberry32(7));
  for (let index = 0; index < 200000; index += 1) sample.push(normal());
  const mean = sample.reduce((sum, value) => sum + value, 0) / sample.length;
  const variance = sample.reduce((sum, value) => sum + (value - mean) ** 2, 0) / sample.length;
  assert.ok(Math.abs(mean) < 0.01, `mean ${mean}`);
  assert.ok(Math.abs(variance - 1) < 0.02, `variance ${variance}`);
});

test("§5.4 step 1: the aggregate variance carries the small-sample factor K / (K - 1)", () => {
  // Plan v6.5 (I-19): sum (s_k - s_bar)^2 / (K (K - 1)), the UNBIASED variance
  // of the mean, instead of the plain resampling form / K^2 whose expectation
  // is only (K - 1) / K of it.
  const values = [1, 2, 3, 4];
  assert.equal(bootstrapAggregateVariance(values), 5 / 12);
  assert.ok(Number.isNaN(bootstrapAggregateVariance([2])));
});

test("§5.4: G is scale invariant and the gate refuses a campaign without usable variances", () => {
  assert.equal(lackOfFitStatistic([1, 2], [1.5, 2.5], [0.25, 0.25]), 2);
  assert.throws(
    () =>
      lackOfFit({
        zMm: designZ,
        sMm2: sTrue,
        varianceMm4: designZ.map(() => 0),
        framesPerGroup: designZ.map(() => 1),
        fittedMm2: sTrue,
        weighted: false,
        seed: 1,
      }),
    /finite positive variance/,
  );
});

// ---------------------------------------------------------------------------
// O-5.4 — false-review calibration
// ---------------------------------------------------------------------------

test("O-5.4: the pooled null holds the 2.5 % +- 1 % false-review rate for K = 1, 3, 5 and 10", () => {
  // MEASURED, 400 campaigns x 2 axes per K, after the saturated df shrinkage
  // of F-6 / plan v6.9: K = 1 -> 2.13 %, K = 3 -> 1.88 %, K = 5 -> 2.13 %,
  // K = 10 -> 1.75 %. All four inside 2.5 % +- 1 %. The absolute-variance
  // variant O-5.4c measures 2.13 / 1.13 / 1.50 / 1.88 %.
  for (const frames of [1, 3, 5, 10]) {
    const measured = pipelineFlagRate(frames);
    assert.ok(
      Math.abs(measured.rate - 0.025) <= 0.01,
      `K = ${frames} false-review rate ${(100 * measured.rate).toFixed(2)} % (${measured.flagged}/${measured.total})`,
    );
  }
});

test("O-5.4 fail-before: the raw per-plane variance as the null truth stops the gate firing", () => {
  // The pre-v6.2 recipe (finding I-01): the null draws with the RAW v_hat_i
  // instead of the pooled rho^2 s_hat_i^2. After the refit every null residual
  // then carries the estimation noise of the other planes' v_hat_j as well,
  // tau inflates and a TRUE quadratic almost never reaches review.
  // MEASURED: K = 3 -> 0.00 %, K = 5 -> 0.25 %, K = 10 -> 0.88 %.
  const qr = pivotedHouseholderQr(quadraticDesignMatrix(u));
  const rawVarianceTau = (data: Campaign, frames: number, seed: number, draws = 2048): number => {
    const normal = normalStream(mulberry32(seed));
    const statistics = new Float64Array(draws);
    const aggregate = new Float64Array(groupCount);
    const variance = new Float64Array(groupCount);
    const coefficients = new Float64Array(3);
    for (let drawIndex = 0; drawIndex < draws; drawIndex += 1) {
      for (let group = 0; group < groupCount; group += 1) {
        const sd = Math.sqrt(frames * data.varianceMm4[group]);
        const values: number[] = [];
        for (let frame = 0; frame < frames; frame += 1) values.push(data.fittedMm2[group] + sd * normal());
        aggregate[group] = values.reduce((sum, value) => sum + value, 0) / frames;
        variance[group] = bootstrapAggregateVariance(values);
      }
      qr.solveInto(aggregate, coefficients);
      let statistic = 0;
      for (let group = 0; group < groupCount; group += 1) {
        const model = coefficients[0] + coefficients[1] * u[group] + coefficients[2] * u[group] * u[group];
        const residual = aggregate[group] - model;
        statistic += (residual * residual) / variance[group];
      }
      statistics[drawIndex] = statistic;
    }
    statistics.sort();
    return orderStatisticQuantile(statistics, 0.975);
  };

  for (const frames of [3, 5, 10]) {
    let flagged = 0;
    let total = 0;
    for (let campaign = 0; campaign < campaigns; campaign += 1) {
      for (let axis = 0; axis < 2; axis += 1) {
        const data = makeCampaign(campaignSeed(campaign, axis), frames);
        total += 1;
        if (data.G > rawVarianceTau(data, frames, nullSeed(campaign, axis))) flagged += 1;
      }
    }
    const rate = flagged / total;
    assert.ok(rate < 0.01, `raw-variance null, K = ${frames}: ${(100 * rate).toFixed(2)} % (${flagged}/${total})`);
  }
});

test("§5.4: the pooled null variance is rho^2 s_hat^2 and needs positive model values", () => {
  const data = makeCampaign(campaignSeed(0, 0), 5);
  let pooled = 0;
  for (let group = 0; group < groupCount; group += 1) {
    pooled += data.varianceMm4[group] / (data.fittedMm2[group] * data.fittedMm2[group]);
  }
  pooled /= groupCount;
  // rho is the relative frame scatter divided by sqrt(K): 1.2 % / sqrt(5).
  assert.ok(
    Math.abs(Math.sqrt(pooled) - relativeSScatter / Math.sqrt(5)) < 0.3 * (relativeSScatter / Math.sqrt(5)),
    `rho = ${Math.sqrt(pooled)}`,
  );
  assert.throws(
    () =>
      lackOfFit({
        zMm: designZ,
        sMm2: data.sMm2,
        varianceMm4: data.varianceMm4,
        framesPerGroup: designZ.map(() => 5),
        fittedMm2: data.fittedMm2.map(() => 0),
        weighted: false,
        seed: 1,
      }),
    /finite positive model value/,
  );
});

// ---------------------------------------------------------------------------
// O-5.4 — fail-before: the v5 null (known v, no refit)
// ---------------------------------------------------------------------------

test("O-5.4 fail-before: the known-v null without refit flags far more than 15 % at K = 3", () => {
  // Without a refit the null is chi^2_N instead of chi^2_(N-3), and treating
  // the estimated v_hat as known ignores its own noise: a TRUE quadratic model
  // ends up in review for most campaigns.
  const knownVarianceTau = (data: Campaign, seed: number, draws = 2048): number => {
    const normal = normalStream(mulberry32(seed));
    const statistics = new Float64Array(draws);
    for (let drawIndex = 0; drawIndex < draws; drawIndex += 1) {
      let statistic = 0;
      for (let group = 0; group < groupCount; group += 1) {
        // s^(r) ~ N(s_hat_fit, v_hat), no refit, v_hat treated as known.
        const value = data.fittedMm2[group] + Math.sqrt(data.varianceMm4[group]) * normal();
        const residual = value - data.fittedMm2[group];
        statistic += (residual * residual) / data.varianceMm4[group];
      }
      statistics[drawIndex] = statistic;
    }
    statistics.sort();
    return orderStatisticQuantile(statistics, 0.975);
  };

  const rateFor = (frames: number): number => {
    let flagged = 0;
    let total = 0;
    for (let campaign = 0; campaign < campaigns; campaign += 1) {
      for (let axis = 0; axis < 2; axis += 1) {
        const data = makeCampaign(campaignSeed(campaign, axis), frames);
        total += 1;
        if (data.G > knownVarianceTau(data, nullSeed(campaign, axis))) flagged += 1;
      }
    }
    return flagged / total;
  };

  const atThree = rateFor(3);
  const atFive = rateFor(5);
  assert.ok(atThree > 0.15, `K = 3 known-v false-review rate ${(100 * atThree).toFixed(2)} %`);
  assert.ok(atFive > 0.15, `K = 5 known-v false-review rate ${(100 * atFive).toFixed(2)} %`);
  // The pipeline null on the same campaigns stays far below that.
  assert.ok(pipelineFlagRate(3).rate < 0.05);
});

// ---------------------------------------------------------------------------
// O-5.4 — power against a cubic departure
// ---------------------------------------------------------------------------

test("O-5.4b: the cubic power holds at all three pinned operating points", () => {
  // F-10: the oracle pins THREE points, not one. MEASURED after F-6:
  //   epsilon = 5 %, rho_s = 1.2 % -> 96.25 % (>= 95 %)
  //   epsilon = 3 %, rho_s = 1.0 % -> 72.00 % (>= 70 %)
  //   epsilon = 3 %, rho_s = 1.2 % -> 52.75 % (>= 50 %)
  const atLowerNoise = withScatter(0.01, () => pipelineFlagRate(1, 0.03));
  assert.ok(atLowerNoise.rate >= 0.7, `3 % cubic at rho_s = 1.0 %: ${(100 * atLowerNoise.rate).toFixed(2)} %`);
  const threePercent = pipelineFlagRate(1, 0.03);
  const fivePercent = pipelineFlagRate(1, 0.05);
  assert.ok(fivePercent.rate >= 0.95, `5 % cubic at rho_s = 1.2 %: ${(100 * fivePercent.rate).toFixed(2)} %`);
  // MEASURED at the SNR-50 scatter derived above (rho_s = 1.2 %): a 3 % cubic
  // is detected in 52.75 % of the campaigns, a 5 % cubic in 96.25 %. The plan
  // pins ">= 70 % for a 3 % cubic" without fixing the noise level; at
  // rho_s = 1.0 % the 3 % cubic reaches 72 %. Reported to the architect.
  assert.ok(threePercent.rate >= 0.5, `3 % cubic at rho_s = 1.2 %: ${(100 * threePercent.rate).toFixed(2)} %`);
  assert.ok(fivePercent.rate > threePercent.rate);
});

// ---------------------------------------------------------------------------
// O-5.4d — known heterogeneous plane variances (Codex repro, F-6)
// ---------------------------------------------------------------------------

test("O-5.4d: heterogeneous known variances at K = 1", (t) => {
  // Codex repro: ten planes, s = 100 + 10 z^2, K = 1, unit variance everywhere
  // except at z = -0.2. Full pooling replaced the declared variance of that
  // plane by the pooled model and turned a true quadratic into a review.
  //
  // A frame-null variance carries df = 63 and is a MEASUREMENT, so the
  // shrinkage saturates at df >= 16 and uses it as declared (plan v6.9).
  // MEASURED, 400 campaigns x 2 axes (df/(df+4) without saturation, then the
  // Codex numbers of the fully pooled null, in brackets):
  //   variance 1.00 at z = -0.2 -> 2.25 %  [2.13 % / 2.13 %]
  //   variance 0.10 at z = -0.2 -> 2.13 %  [3.62 % / 6.75 %]
  //   variance 0.01 at z = -0.2 -> 2.25 %  [25.75 % / 42.25 %]
  const design = [-2.5, -2, -1, -0.6, -0.2, 0.2, 0.6, 1, 2, 2.5];
  const truth = design.map((z) => 100 + 10 * z * z);
  const campaigns = 400;
  const rateFor = (specialVariance: number): number => {
    const variances = design.map((z) => (z === -0.2 ? specialVariance : 1));
    let flagged = 0;
    let total = 0;
    for (let campaign = 0; campaign < campaigns; campaign += 1) {
      for (let axis = 0; axis < 2; axis += 1) {
        const normal = normalStream(mulberry32(0xd4d40000 + campaign * 4 + axis));
        const sMm2 = truth.map((value, index) => value + Math.sqrt(variances[index]) * normal());
        const fit = fitQuadratic(design, sMm2, null);
        const result = lackOfFit({
          zMm: design,
          sMm2,
          varianceMm4: variances,
          framesPerGroup: design.map(() => 1),
          fittedMm2: fit.fitted,
          weighted: false,
          seed: 0x5eed0000 + campaign * 4 + axis,
        });
        total += 1;
        if (!result.passed) flagged += 1;
      }
    }
    return flagged / total;
  };

  const homogeneous = rateFor(1);
  assert.ok(homogeneous <= 0.04, `homogeneous: ${(100 * homogeneous).toFixed(2)} %`);
  const tenfold = rateFor(0.1);
  assert.ok(tenfold <= 0.04, `tenfold smaller variance: ${(100 * tenfold).toFixed(2)} %`);

  // The case that broke the fully pooled null: one plane with a hundredfold
  // smaller declared variance. With the saturation it is inside the target.
  const hundredfold = rateFor(0.01);
  t.diagnostic(`O-5.4d hundredfold smaller variance: ${(100 * hundredfold).toFixed(2)} %`);
  assert.ok(hundredfold <= 0.04, `hundredfold smaller variance: ${(100 * hundredfold).toFixed(2)} %`);
});

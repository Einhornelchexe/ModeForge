import { dmath, mulberry32, uniformOpen01 } from "../../core/src/index.ts";
import { buildScaling, fitQuadratic, pivotedHouseholderQr, quadraticDesignMatrix } from "./scaling.ts";

/**
 * Lack-of-fit gate (Pack-1-Plan v6 §5.4): G = sum_i (s_i - s_hat_i)^2 / v_hat_i
 * against a null model that is a parametric bootstrap of the WHOLE pipeline —
 * per draw the frame values are redrawn, the group aggregate and its variance
 * are re-estimated and the quadratic is refitted. That reproduces both the
 * three lost degrees of freedom and the estimation noise of v_hat, which a
 * "known v, no refit" null does not (see the fail-before pin in O-5.4).
 *
 * The data-generating variance of the null is NOT the raw per-plane v_hat_i but
 * a POOLED relative scatter model v_i^null = rho^2 (s_i^fit)^2 with
 * rho^2 = mean_i v_hat_i / (s_i^fit)^2 (§5.4 step 2, plan v6.2 after finding
 * I-01). With the raw v_hat_i as the truth of the null, every null residual
 * carries the estimation noise of the OTHER planes' v_hat_j on top of its own
 * once the draw is refitted, while the observed G carries that noise only
 * once; tau inflates and the gate stops firing (measured false-review rate
 * 0.0/0.25/0.9 % for K = 3/5/10 instead of 2.5 %). The pooled model keeps one
 * layer of estimation noise on both sides and calibrates for every K.
 */

/** Draw count for every campaign-level null model (§11 policy table). */
export const CAUSTIC_NULL_DRAWS = 2048;
/** Gate level for every campaign gate (§4.5 R-97). */
export const CAUSTIC_GATE_LEVEL = 0.975;
/** Degrees of freedom behind a frame-null variance: R - 1 with R = 64 (§2.3). */
export const FRAME_NULL_DEGREES_OF_FREEDOM = 63;
/** Prior weight of the pooled model in the shrinkage w = df / (df + 4) (F-6). */
export const SHRINKAGE_PRIOR_DEGREES_OF_FREEDOM = 4;
/**
 * From this many degrees of freedom on, v_hat_i counts as KNOWN and is used as
 * declared (w = 1, plan v6.9 after O-5.4d). A frame-null variance carries
 * df = 63 and is a measurement, not an estimate to be pooled; a repeat variance
 * stays below the saturation for every K the plan admits (K = 3 -> w = 0.33,
 * K = 5 -> 0.5, K = 10 -> 0.69).
 */
export const SHRINKAGE_SATURATION_DF = 16;

/** Shared scratch for the Box-Muller sine and cosine results. */
const NORMAL_TRIG_SCRATCH = new Float64Array(2);

/**
 * Order-statistic quantile: with n sorted values the p-quantile is the
 * ceil(p*n)-th smallest (1-based). No interpolation, so the value is always a
 * realized draw.
 */
export function orderStatisticQuantile(sortedAscending: ArrayLike<number>, p: number): number {
  const count = sortedAscending.length;
  if (count === 0) return Number.NaN;
  const rank = Math.ceil(p * count);
  const index = Math.min(count - 1, Math.max(0, rank - 1));
  return sortedAscending[index];
}

/**
 * Standard normal stream from `mulberry32-v1` uniforms via Box-Muller: two
 * uniforms are consumed per pair and BOTH normals are used, in the order
 * (cos, sin) (§6.1 draw order).
 */
export function normalStream(next: () => number): () => number {
  let pending: number | null = null;
  return () => {
    if (pending !== null) {
      const value = pending;
      pending = null;
      return value;
    }
    const u1 = uniformOpen01(next);
    const u2 = uniformOpen01(next);
    // The Box-Muller root stays here on purpose: u1 is a fresh uniform for
    // every pair, so the argument changes between pairs and the root is part
    // of the sealed draw recipe. It is never hoisted (stage 5d §5).
    const radius = dmath.sqrt(-2 * dmath.log(u1));
    const angle = 2 * Math.PI * u2;
    // Shared argument reduction for sin/cos: the fdlibm steps are identical to
    // the previous separate dmath.sin/dmath.cos call, but the pi/2 reduction
    // now runs once per normal pair instead of twice.
    dmath.sincos(angle, NORMAL_TRIG_SCRATCH);
    pending = radius * NORMAL_TRIG_SCRATCH[0];
    return radius * NORMAL_TRIG_SCRATCH[1];
  };
}

/**
 * Variance of the group aggregate over K frame values (§5.4 step 1).
 *
 * The plain resampling variance of the mean is sum (s_k - s_bar)^2 / K^2, whose
 * expectation is only (K - 1) / K of the true variance of the mean. Plan v6.5
 * (finding I-19) applies the small-sample factor K / (K - 1), which leaves the
 * UNBIASED variance of the mean sum (s_k - s_bar)^2 / (K (K - 1)). The same
 * estimator is used on the observed side, in the lack-of-fit null re-estimation
 * and in the ensemble, so the consistency pivot of §5.4 is preserved.
 */
export function bootstrapAggregateVariance(frameValues: ArrayLike<number>): number {
  const count = frameValues.length;
  if (count < 2) return Number.NaN;
  let sum = 0;
  for (let index = 0; index < count; index += 1) sum += frameValues[index];
  const mean = sum / count;
  let squares = 0;
  for (let index = 0; index < count; index += 1) {
    const delta = frameValues[index] - mean;
    squares += delta * delta;
  }
  return squares / (count * (count - 1));
}

export type LackOfFitInput = {
  zMm: readonly number[];
  /** Group aggregates s_i = 4 C_jj (mm^2). */
  sMm2: readonly number[];
  /** v_hat_i of the aggregate (mm^4); must be finite and > 0 for every group. */
  varianceMm4: readonly number[];
  /** K_i per group; 1 uses the frame-null variance directly. */
  framesPerGroup: readonly number[];
  /**
   * Degrees of freedom behind each v_hat_i (F-6). Defaults to K_i - 1 for a
   * repeat variance and FRAME_NULL_DEGREES_OF_FREEDOM for a frame-null one.
   */
  degreesOfFreedom?: readonly number[];
  /** Model values s_hat_i of the nominal fit. */
  fittedMm2: readonly number[];
  /** true when the nominal fit used WLS, so every refit is weighted too. */
  weighted: boolean;
  /** Campaign seed XOR axis index (§11 null-model table). */
  seed: number;
  draws?: number;
};

export type LackOfFitResult = {
  G: number;
  tau: number;
  passed: boolean;
  nDraws: number;
  nGroups: number;
};

/** G of the observed campaign (§5.4). */
export function lackOfFitStatistic(
  sMm2: readonly number[],
  fittedMm2: readonly number[],
  varianceMm4: readonly number[],
): number {
  let total = 0;
  for (let index = 0; index < sMm2.length; index += 1) {
    const residual = sMm2[index] - fittedMm2[index];
    total += (residual * residual) / varianceMm4[index];
  }
  return total;
}

export function lackOfFit(input: LackOfFitInput): LackOfFitResult {
  const groupCount = input.zMm.length;
  const draws = input.draws ?? CAUSTIC_NULL_DRAWS;
  if (groupCount < 4) throw new RangeError("lackOfFit needs more groups than the three fit parameters");
  for (const variance of input.varianceMm4) {
    if (!Number.isFinite(variance) || variance <= 0) {
      throw new RangeError("lackOfFit needs a finite positive variance for every group");
    }
  }

  for (const fitted of input.fittedMm2) {
    if (!Number.isFinite(fitted) || fitted <= 0) {
      throw new RangeError("lackOfFit needs a finite positive model value for every group");
    }
  }

  const observed = lackOfFitStatistic(input.sMm2, input.fittedMm2, input.varianceMm4);

  // Pooled relative scatter of the null (§5.4 step 2): one rho^2 for the whole
  // campaign.
  let pooledRelativeVariance = 0;
  for (let index = 0; index < groupCount; index += 1) {
    pooledRelativeVariance += input.varianceMm4[index] / (input.fittedMm2[index] * input.fittedMm2[index]);
  }
  pooledRelativeVariance /= groupCount;
  // F-6: SHRINK towards the pooled model by the degrees of freedom behind each
  // v_hat_i instead of replacing it, and SATURATE at
  // SHRINKAGE_SATURATION_DF (plan v6.9). Full pooling is strongly
  // anti-conservative when the plane variances are known and heterogeneous,
  // because the null then draws such a plane far wider than the truth. The
  // O-5.4d repro (ten planes, one of them with a hundredfold smaller declared
  // variance, K = 1) measures the false-review rate as
  //   w = 1 (declared)            2.25 %
  //   w = df / (df + 4), df = 63  25.75 %
  //   w = 0 (full pooling)        44.00 %
  // so a frame-null variance (df = 63) is used AS DECLARED, while a noisy
  // repeat estimate is pooled (K = 3, df = 2, w = 0.33; K = 5, w = 0.5).
  const degreesOfFreedom =
    input.degreesOfFreedom ??
    input.framesPerGroup.map((frames) => (frames >= 2 ? frames - 1 : FRAME_NULL_DEGREES_OF_FREEDOM));
  const nullVarianceMm4 = input.fittedMm2.map((fitted, index) => {
    const df = degreesOfFreedom[index];
    const weight =
      df >= SHRINKAGE_SATURATION_DF ? 1 : df / (df + SHRINKAGE_PRIOR_DEGREES_OF_FREEDOM);
    if (weight === 1) return input.varianceMm4[index];
    return weight * input.varianceMm4[index] + (1 - weight) * pooledRelativeVariance * fitted * fitted;
  });

  const scaling = buildScaling(input.zMm);
  const u = input.zMm.map((z) => (z - scaling.zcMm) / scaling.zsMm);
  const design = quadraticDesignMatrix(u);
  // OLS refits share one factorization: the design matrix is draw-independent.
  const sharedQr = input.weighted ? null : pivotedHouseholderQr(design);

  const next = mulberry32(input.seed);
  const normal = normalStream(next);

  const aggregate = new Float64Array(groupCount);
  const variance = new Float64Array(groupCount);
  const coefficients = new Float64Array(3);
  const frameBuffer = new Float64Array(Math.max(1, ...input.framesPerGroup));
  // Value-identical hoisting (stage 5d §5): every root whose argument does
  // not change across draws is computed once per group before the draw loop,
  // so each distinct argument is rooted once.
  // perFrameSd was already outside the loop before this change and remains an
  // unchanged pre-existing hoist. Its argument is per group, never per draw,
  // so the archived 2048-draw cold check performs 12 roots (12 groups x 6
  // frames); the same array rooted inside the draw loop would cost
  // 12 x 2048 = 24 576 calls on that check, so the outside placement saves
  // 24 564 calls there.
  // The NEW hoist is the K <= 1 branch invariant sqrt(nullVarianceMm4[group]).
  // For frames <= 1 the per-frame argument collapses to exactly that value:
  // Math.max(1, frames) === 1 and multiplication by 1 is exact in binary64.
  // Both arrays therefore share ONE root per such group instead of rooting
  // the same argument twice. Saving per K <= 1 group: draws roots (the old
  // code rooted it once for perFrameSd and once per draw); at the archived
  // 2048 draws that is 2048 per group. The archived cold check itself never
  // enters the K <= 1 branch (12 groups x 6 frames, plan §5), so this new
  // hoist saves 0 of its 220 185 roots there; any campaign containing K = 1
  // groups gains the full 2048 per such group. The K >= 2 branch keeps using
  // perFrameSd, and the WLS root inside the loop depends on the per-draw
  // variance and must stay there.
  const perFrameSd = new Float64Array(groupCount);
  const singleFrameSd = new Float64Array(groupCount);
  for (let group = 0; group < groupCount; group += 1) {
    const frames = input.framesPerGroup[group];
    if (frames <= 1) {
      // Math.max(1, frames) === 1 here, so this is also perFrameSd[group].
      singleFrameSd[group] = dmath.sqrt(nullVarianceMm4[group]);
      perFrameSd[group] = singleFrameSd[group];
    } else {
      perFrameSd[group] = dmath.sqrt(frames * nullVarianceMm4[group]);
    }
  }
  const statistics = new Float64Array(draws);
  const weightedDesign: number[][] = design.map((row) => row.slice());
  const weightedRhs = new Float64Array(groupCount);

  for (let draw = 0; draw < draws; draw += 1) {
    for (let group = 0; group < groupCount; group += 1) {
      const frames = input.framesPerGroup[group];
      const centre = input.fittedMm2[group];
      if (frames <= 1) {
        // singleFrameSd[group] carries the loop-invariant root hoisted above;
        // the arithmetic and the order of the normal draws are unchanged.
        aggregate[group] = centre + singleFrameSd[group] * normal();
        // K = 1 has a single frame, so there is nothing to re-estimate: the
        // null keeps the pooled variance it drew with, which is the smoothed
        // stand-in for the frame-null variance of step 1.
        variance[group] = nullVarianceMm4[group];
        continue;
      }
      const sd = perFrameSd[group];
      let sum = 0;
      for (let frame = 0; frame < frames; frame += 1) {
        const value = centre + sd * normal();
        frameBuffer[frame] = value;
        sum += value;
      }
      const mean = sum / frames;
      let squares = 0;
      for (let frame = 0; frame < frames; frame += 1) {
        const delta = frameBuffer[frame] - mean;
        squares += delta * delta;
      }
      aggregate[group] = mean;
      // Same small-sample corrected estimator as step 1 (v6.5, I-19).
      variance[group] = squares / (frames * (frames - 1));
    }

    let statistic = 0;
    if (sharedQr) {
      sharedQr.solveInto(aggregate, coefficients);
    } else {
      for (let group = 0; group < groupCount; group += 1) {
        // NOT hoisted: variance[group] is re-estimated on every draw, so the
        // argument changes inside the draw loop; rooting it once would change
        // the results, not just the evaluation order.
        const root = dmath.sqrt(1 / variance[group]);
        weightedDesign[group][0] = design[group][0] * root;
        weightedDesign[group][1] = design[group][1] * root;
        weightedDesign[group][2] = design[group][2] * root;
        weightedRhs[group] = aggregate[group] * root;
      }
      pivotedHouseholderQr(weightedDesign).solveInto(weightedRhs, coefficients);
    }
    for (let group = 0; group < groupCount; group += 1) {
      const scaled = u[group];
      const model = coefficients[0] + coefficients[1] * scaled + coefficients[2] * scaled * scaled;
      const residual = aggregate[group] - model;
      statistic += (residual * residual) / variance[group];
    }
    statistics[draw] = statistic;
  }

  statistics.sort();
  const tau = orderStatisticQuantile(statistics, CAUSTIC_GATE_LEVEL);
  return {
    G: observed,
    tau,
    passed: observed <= tau,
    nDraws: draws,
    nGroups: groupCount,
  };
}

/**
 * Convenience wrapper that refits nominally and then runs the gate; used by the
 * campaign fit and by the calibration tests.
 */
export function lackOfFitForAxis(input: {
  zMm: readonly number[];
  sMm2: readonly number[];
  varianceMm4: readonly number[];
  framesPerGroup: readonly number[];
  weighted: boolean;
  seed: number;
  draws?: number;
}): LackOfFitResult {
  const weights = input.weighted ? input.varianceMm4.map((variance) => 1 / variance) : null;
  const fit = fitQuadratic(input.zMm, input.sMm2, weights);
  return lackOfFit({
    zMm: input.zMm,
    sMm2: input.sMm2,
    varianceMm4: input.varianceMm4,
    framesPerGroup: input.framesPerGroup,
    fittedMm2: fit.fitted,
    weighted: input.weighted,
    seed: input.seed,
    draws: input.draws,
  });
}

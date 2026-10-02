import { dmath, mulberry32, warning } from "../../core/src/index.ts";
import type { SimulationWarning } from "../../core/src/index.ts";
import type {
  CausticCampaignInput,
  CausticFrameObservation,
  CausticGroupInput,
  CausticPlaneGroup,
  JitterBlock,
} from "./contracts.ts";
import { planeGroupFingerprint } from "./fingerprint.ts";
import {
  CAUSTIC_GATE_LEVEL,
  CAUSTIC_NULL_DRAWS,
  bootstrapAggregateVariance,
  normalStream,
  orderStatisticQuantile,
} from "./lof.ts";
import { effectivePlaneStatus, minPlaneStatus } from "./observation.ts";

/**
 * Plane-group aggregation (Pack-1-Plan v6 §4).
 *
 * K = 1: intrinsic = C - B_C from the frame null model, no jitter block, no
 * delivered product (§4.4). K >= 2 adds Q_raw / Q_noise / Q_sample, nu_w, the
 * PSD gate, the detection gate and the delivered sample/population products.
 */

/** Symmetric 2x2 laboratory matrix as [xx, yy, xy] (mm^2). */
export type Sym2 = [number, number, number];

const ZERO_SYM2: Sym2 = [0, 0, 0];

/** Population needs at least this many frames per group (§4.4). */
export const POPULATION_MIN_FRAMES = 3;
/** ... and this much effective sample weight (§4.4). */
export const POPULATION_MIN_NU_W = 2 / 3;
/** A delivered POPULATION product below this frame count can never be `complete` (§4.4). */
export const DELIVERED_POPULATION_COMPLETE_MIN_FRAMES = 5;

/** Normalized weights: equal-time by default, energy weights for delivered (§4.4). */
export function normalizeWeights(values: readonly number[]): number[] {
  let sum = 0;
  for (const value of values) sum += value;
  if (!(sum > 0)) {
    const equal = 1 / values.length;
    return values.map(() => equal);
  }
  return values.map((value) => value / sum);
}

/** nu_w = 1 - sum_k alpha_k^2 (§4.3). */
export function computeNuW(weights: readonly number[]): number {
  let squares = 0;
  for (const weight of weights) squares += weight * weight;
  return 1 - squares;
}

/** Frame weights of a group: equal-time, or energy weights from the signed signal. */
export function frameWeights(group: CausticGroupInput, frames: readonly CausticFrameObservation[]): number[] {
  if (group.weighting === "signal") {
    return normalizeWeights(frames.map((frame) => frame.signal.sumCounts));
  }
  return normalizeWeights(frames.map(() => 1));
}

/**
 * Energy weights alpha_k = P_k / sum_l P_l (§4.4). The frame power comes from
 * the signed signal divided by the declared exposure and gain scales, so a
 * campaign with mixed exposures weights by ENERGY and not by counts. They exist
 * only for a linear or exactly linearized frame with both scales declared;
 * without them the delivered product is not available at all, and `null` is
 * returned instead of a silently wrong weighting.
 */
export function energyWeights(frames: readonly CausticFrameObservation[]): number[] | null {
  const powers: number[] = [];
  for (const frame of frames) {
    const radiometry = frame.radiometry;
    if (radiometry.status !== "linear" && radiometry.status !== "linearized") return null;
    const exposure = radiometry.exposureScale;
    const gain = radiometry.gainScale;
    if (exposure === undefined || gain === undefined) return null;
    if (!Number.isFinite(exposure) || !(exposure > 0)) return null;
    if (!Number.isFinite(gain) || !(gain > 0)) return null;
    const power = frame.signal.sumCounts / (exposure * gain);
    if (!Number.isFinite(power) || !(power > 0)) return null;
    powers.push(power);
  }
  if (powers.length === 0) return null;
  return normalizeWeights(powers);
}

/** Smallest eigenvalue of the symmetric 2x2 [[xx, xy], [xy, yy]]. */
export function smallestEigenvalue(xx: number, yy: number, xy: number): number {
  const trace = xx + yy;
  const determinant = xx * yy - xy * xy;
  const discriminant = Math.max(0, trace * trace - 4 * determinant);
  return (trace - dmath.sqrt(discriminant)) / 2;
}

/** Both eigenvalues of a symmetric 2x2, ordered. */
export function eigenvaluesSym2(matrix: Sym2): { min: number; max: number } {
  const [xx, yy, xy] = matrix;
  const trace = xx + yy;
  const determinant = xx * yy - xy * xy;
  const discriminant = Math.max(0, trace * trace - 4 * determinant);
  const root = dmath.sqrt(discriminant);
  return { min: (trace - root) / 2, max: (trace + root) / 2 };
}

/**
 * PSD projection Pi_PSD: negative eigenvalues are clamped to zero, the
 * eigenvectors are kept (§4.3). For a 2x2 there are only three cases, so no
 * general eigensolver is needed.
 */
export function psdProjectSym2(matrix: Sym2): Sym2 {
  const { min, max } = eigenvaluesSym2(matrix);
  if (min >= 0) return [matrix[0], matrix[1], matrix[2]];
  if (max <= 0) return [0, 0, 0];
  const [xx, , xy] = matrix;
  // Unit eigenvector of the surviving eigenvalue.
  let vx: number;
  let vy: number;
  if (xy !== 0) {
    vx = xy;
    vy = max - xx;
  } else {
    // Diagonal matrix: the surviving direction is the axis carrying `max`.
    vx = matrix[0] >= matrix[1] ? 1 : 0;
    vy = matrix[0] >= matrix[1] ? 0 : 1;
  }
  const norm = dmath.sqrt(vx * vx + vy * vy);
  vx /= norm;
  vy /= norm;
  return [max * vx * vx, max * vy * vy, max * vx * vy];
}

export function addSym2(left: Sym2, right: Sym2): Sym2 {
  return [left[0] + right[0], left[1] + right[1], left[2] + right[2]];
}

export function scaleSym2(matrix: Sym2, factor: number): Sym2 {
  return [matrix[0] * factor, matrix[1] * factor, matrix[2] * factor];
}

function traceSym2(matrix: Sym2): number {
  return matrix[0] + matrix[1];
}

/**
 * Lower Cholesky factor [l11, l21, l22] of a symmetric 2x2. A numerically
 * indefinite input (a null-model covariance that lost definiteness in the last
 * bits) is clamped instead of throwing: the caller only needs a generator whose
 * covariance is the PSD part of the declared matrix.
 */
export function choleskySym2(matrix: Sym2): [number, number, number] {
  const [xx, yy, xy] = matrix;
  const l11 = dmath.sqrt(Math.max(0, xx));
  const l21 = l11 > 0 ? xy / l11 : 0;
  const l22 = dmath.sqrt(Math.max(0, yy - l21 * l21));
  return [l11, l21, l22];
}

export type JitterQuantities = {
  qRawMm2: Sym2;
  qNoiseMm2: Sym2 | null;
  qSampleMm2: Sym2 | null;
  nuW: number;
  meanCentroidMm: [number, number];
};

/**
 * Q_raw, Q_noise, Q_sample and nu_w (§4.1 - §4.3).
 *
 * Q_noise = sum_k alpha_k V_kk - sum_kl alpha_k alpha_l V_kl reduces to
 * sum_k alpha_k (1 - alpha_k) V_k for EVERY V_common, not only for
 * V_common = 0: a shift common to all frames drops out of the deviations from
 * the weighted mean because sum_kl alpha_k alpha_l = 1. The plan states the
 * identity for V_common = 0; O-4.2 measures it against a Monte-Carlo with
 * V_common != 0.
 *
 * Without a frame null model for every frame of the group there is no V_k, so
 * Q_noise and Q_sample stay null and Q_raw remains a diagnosis (§4.2).
 */
export function jitterQuantities(input: {
  centroidsMm: readonly (readonly [number, number])[];
  weights: readonly number[];
  frameErrorCovMm2: readonly Sym2[] | null;
}): JitterQuantities {
  const { centroidsMm, weights } = input;
  let meanX = 0;
  let meanY = 0;
  for (let index = 0; index < centroidsMm.length; index += 1) {
    meanX += weights[index] * centroidsMm[index][0];
    meanY += weights[index] * centroidsMm[index][1];
  }
  // Two passes: the deviations are formed explicitly because sum alpha mu mu^T
  // minus mu_bar mu_bar^T cancels catastrophically for a jitter far below the
  // centroid magnitude.
  let qXx = 0;
  let qYy = 0;
  let qXy = 0;
  for (let index = 0; index < centroidsMm.length; index += 1) {
    const deltaX = centroidsMm[index][0] - meanX;
    const deltaY = centroidsMm[index][1] - meanY;
    qXx += weights[index] * deltaX * deltaX;
    qYy += weights[index] * deltaY * deltaY;
    qXy += weights[index] * deltaX * deltaY;
  }
  const qRawMm2: Sym2 = [qXx, qYy, qXy];
  const nuW = computeNuW(weights);

  const errors = input.frameErrorCovMm2;
  if (!errors) {
    return { qRawMm2, qNoiseMm2: null, qSampleMm2: null, nuW, meanCentroidMm: [meanX, meanY] };
  }
  let noiseXx = 0;
  let noiseYy = 0;
  let noiseXy = 0;
  for (let index = 0; index < errors.length; index += 1) {
    const factor = weights[index] * (1 - weights[index]);
    noiseXx += factor * errors[index][0];
    noiseYy += factor * errors[index][1];
    noiseXy += factor * errors[index][2];
  }
  const qNoiseMm2: Sym2 = [noiseXx, noiseYy, noiseXy];
  return {
    qRawMm2,
    qNoiseMm2,
    qSampleMm2: [qXx - noiseXx, qYy - noiseYy, qXy - noiseXy],
    nuW,
    meanCentroidMm: [meanX, meanY],
  };
}

export type JitterNullQuantiles = { tauPsd: number; detectionLimit: number; draws: number };

/** Confidence level of the delivered upper bound (§4.5, C-1). */
export const UPPER_BOUND_CONFIDENCE = CAUSTIC_GATE_LEVEL;
/** Bisection budget of the test inversion (C-1). */
export const UPPER_BOUND_MAX_BISECTIONS = 14;
/** Relative width at which the bisection stops (C-1). */
export const UPPER_BOUND_TOLERANCE = 1e-3;
/** Seed offset of the inversion draws, so they never share the null stream. */
const UPPER_BOUND_SEED_OFFSET = 0x00c0b0d5;
/** Guard for the bracket search; each doubling is one more 2048-draw pass. */
const UPPER_BOUND_MAX_DOUBLINGS = 24;

/**
 * One pass of the §4.5 kernel under an isotropic population jitter J = c I:
 * mu_k ~ N(mu_bar, V_kk + c I), the same weights, the deterministic Q_noise
 * subtracted. Returns the SORTED T and lambda_max samples.
 *
 * C-2 — the common registration error: eps_k = c_common + eta_k enters every
 * frame with the SAME value, so it cancels identically in the deviations from
 * the weighted mean. It is therefore eliminated analytically instead of being
 * drawn and subtracted numerically: adding it first would only inject
 * floating-point noise, because (a + b) - (a + c) is not exactly b - c. That is
 * what makes a declared V_common leave Q_noise, tau_PSD and the detection limit
 * BIT-identical (the observed Q_noise identity of §4.2 is V_common free as
 * well). Drawing it per frame independently — the failure mode the review names
 * — would instead invent inter-frame scatter that does not exist.
 */
function simulateJitterNull(input: {
  weights: readonly number[];
  frameErrorCovMm2: readonly Sym2[];
  qNoiseMm2: Sym2;
  seed: number;
  draws: number;
  /** Population jitter added to every frame covariance (F-1: any rank). */
  jitterMm2?: Sym2;
}): { tValues: Float64Array; lambdaMaxValues: Float64Array } {
  const { draws } = input;
  const frameCount = input.frameErrorCovMm2.length;
  const jitter = input.jitterMm2 ?? ZERO_SYM2;
  const factors = input.frameErrorCovMm2.map((covariance) =>
    // V_k + J is PSD, so a 2x2 Cholesky is exact here: a PSD matrix with a
    // vanishing leading entry has a vanishing cross term as well.
    choleskySym2([covariance[0] + jitter[0], covariance[1] + jitter[1], covariance[2] + jitter[2]]),
  );

  const normal = normalStream(mulberry32(input.seed >>> 0));
  const tValues = new Float64Array(draws);
  const lambdaMaxValues = new Float64Array(draws);
  const centroidX = new Float64Array(frameCount);
  const centroidY = new Float64Array(frameCount);

  for (let draw = 0; draw < draws; draw += 1) {
    let meanX = 0;
    let meanY = 0;
    for (let frame = 0; frame < frameCount; frame += 1) {
      const z1 = normal();
      const z2 = normal();
      const factor = factors[frame];
      const x = factor[0] * z1;
      const y = factor[1] * z1 + factor[2] * z2;
      centroidX[frame] = x;
      centroidY[frame] = y;
      meanX += input.weights[frame] * x;
      meanY += input.weights[frame] * y;
    }
    let qXx = 0;
    let qYy = 0;
    let qXy = 0;
    for (let frame = 0; frame < frameCount; frame += 1) {
      const deltaX = centroidX[frame] - meanX;
      const deltaY = centroidY[frame] - meanY;
      qXx += input.weights[frame] * deltaX * deltaX;
      qYy += input.weights[frame] * deltaY * deltaY;
      qXy += input.weights[frame] * deltaX * deltaY;
    }
    const sample: Sym2 = [qXx - input.qNoiseMm2[0], qYy - input.qNoiseMm2[1], qXy - input.qNoiseMm2[2]];
    const { min, max } = eigenvaluesSym2(sample);
    tValues[draw] = Math.max(0, -min);
    lambdaMaxValues[draw] = max;
  }

  tValues.sort();
  lambdaMaxValues.sort();
  return { tValues, lambdaMaxValues };
}

/**
 * Fraction of the null draws whose lambda_max stays at or below `threshold`,
 * for the same kernel as `simulateJitterNull` but WITHOUT storing or sorting
 * the samples: the inversion needs the count only, and the sort dominated its
 * runtime.
 */
function jitterNullFractionBelow(input: {
  weights: readonly number[];
  frameErrorCovMm2: readonly Sym2[];
  qNoiseMm2: Sym2;
  seed: number;
  draws: number;
  jitterMm2: Sym2;
  threshold: number;
}): number {
  const { draws, threshold } = input;
  const frameCount = input.frameErrorCovMm2.length;
  const jitter = input.jitterMm2;
  const factors = input.frameErrorCovMm2.map((covariance) =>
    choleskySym2([covariance[0] + jitter[0], covariance[1] + jitter[1], covariance[2] + jitter[2]]),
  );
  const normal = normalStream(mulberry32(input.seed >>> 0));
  const centroidX = new Float64Array(frameCount);
  const centroidY = new Float64Array(frameCount);
  let below = 0;
  for (let draw = 0; draw < draws; draw += 1) {
    let meanX = 0;
    let meanY = 0;
    for (let frame = 0; frame < frameCount; frame += 1) {
      const z1 = normal();
      const z2 = normal();
      const factor = factors[frame];
      const x = factor[0] * z1;
      const y = factor[1] * z1 + factor[2] * z2;
      centroidX[frame] = x;
      centroidY[frame] = y;
      meanX += input.weights[frame] * x;
      meanY += input.weights[frame] * y;
    }
    let qXx = 0;
    let qYy = 0;
    let qXy = 0;
    for (let frame = 0; frame < frameCount; frame += 1) {
      const deltaX = centroidX[frame] - meanX;
      const deltaY = centroidY[frame] - meanY;
      qXx += input.weights[frame] * deltaX * deltaX;
      qYy += input.weights[frame] * deltaY * deltaY;
      qXy += input.weights[frame] * deltaX * deltaY;
    }
    const { max } = eigenvaluesSym2([
      qXx - input.qNoiseMm2[0],
      qYy - input.qNoiseMm2[1],
      qXy - input.qNoiseMm2[2],
    ]);
    if (max <= threshold) below += 1;
  }
  return below / draws;
}

/**
 * The PSD/detection null model (§4.5): 2048 deterministic realizations of
 * Q_sample under J = 0, from which tau_PSD and the detection limit are read as
 * order statistics at the 0.975 level.
 */
export function jitterNullQuantiles(input: {
  weights: readonly number[];
  frameErrorCovMm2: readonly Sym2[];
  commonErrorCovMm2?: Sym2 | null;
  qNoiseMm2: Sym2;
  seed: number;
  draws?: number;
}): JitterNullQuantiles {
  const draws = input.draws ?? CAUSTIC_NULL_DRAWS;
  const { tValues, lambdaMaxValues } = simulateJitterNull({
    weights: input.weights,
    frameErrorCovMm2: input.frameErrorCovMm2,
    qNoiseMm2: input.qNoiseMm2,
    seed: input.seed,
    draws,
  });
  return {
    tauPsd: orderStatisticQuantile(tValues, CAUSTIC_GATE_LEVEL),
    detectionLimit: orderStatisticQuantile(lambdaMaxValues, CAUSTIC_GATE_LEVEL),
    draws,
  };
}

export type UpperBoundCandidate = {
  label: "principal" | "x" | "y" | "isotropic";
  /** Largest scale the grid-and-bisection search confirmed as compatible. */
  scaleMm2: number;
  /** false when no rejected grid point was found inside the 40 steps. */
  bracketed: boolean;
  emptyConfidenceSet?: true;
};

export type UpperBoundResult = {
  /** Maximum over the candidates; NaN when one of them has no bracket. */
  scaleMm2: number;
  candidates: UpperBoundCandidate[];
  /** true only when EVERY candidate direction was bracketed (F-3). */
  bracketed: boolean;
  emptyConfidenceSet?: true;
  /** Number of 2048-draw passes the search consumed. */
  evaluations: number;
};

/** Smallest grid point relative to tr(Q_noise), and the absolute floor. */
const UPPER_BOUND_GRID_START_FACTOR = 1e-6;
const UPPER_BOUND_GRID_FLOOR_MM2 = 1e-9;
/** Geometric grid steps before the search gives up (F-2). */
export const UPPER_BOUND_MAX_GRID_STEPS = 40;

/**
 * One-sided 97.5 % upper confidence bound on the population jitter, by TEST
 * INVERSION (C-1) over FOUR candidate directions (F-1).
 *
 * The detection limit is a property of J = 0 and is not a bound. Inverting only
 * the isotropic family is not conservative either: under J = c vv^T the
 * statistic lambda_max is stochastically smaller than under J = c I (for
 * K = 2, V = 0, exactly (c/2) chi^2_1 against (c/2) chi^2_2), so an
 * isotropic-only search returns the SMALLEST of the plausible scales and
 * undercovers anisotropic jitter (measured 82.2 %). The bound therefore takes
 * the MAXIMUM over the principal axis of Q_sample, the two laboratory axes and
 * the isotropic family.
 *
 * The search itself is a geometric grid (F-2): the empirical F_c of coupled
 * draws is not monotone, so an early break can return 0 while larger scales are
 * still accepted. The grid runs from 1e-6 tr(Q_noise) upward until the first
 * REJECTED point and then bisects; without a rejected point inside 40 steps the
 * direction is not bracketed and no bound is issued at all (F-3).
 */
export function upperConfidenceJitterScale(input: {
  weights: readonly number[];
  frameErrorCovMm2: readonly Sym2[];
  qNoiseMm2: Sym2;
  /** Observed Q_sample; its principal axis is one of the four directions. */
  qSampleMm2?: Sym2 | null;
  lambdaMaxObservedMm2: number;
  seed: number;
  draws?: number;
}): UpperBoundResult {
  const draws = input.draws ?? CAUSTIC_NULL_DRAWS;
  const seed = (input.seed ^ UPPER_BOUND_SEED_OFFSET) >>> 0;
  const alpha = 1 - UPPER_BOUND_CONFIDENCE;
  let evaluations = 0;

  const accepted = (jitterMm2: Sym2): boolean => {
    evaluations += 1;
    return (
      jitterNullFractionBelow({
        weights: input.weights,
        frameErrorCovMm2: input.frameErrorCovMm2,
        qNoiseMm2: input.qNoiseMm2,
        seed,
        draws,
        jitterMm2,
        threshold: input.lambdaMaxObservedMm2,
      }) >= alpha
    );
  };

  const traceNoise = Math.abs(input.qNoiseMm2[0]) + Math.abs(input.qNoiseMm2[1]);
  const gridStart = traceNoise > 0 ? UPPER_BOUND_GRID_START_FACTOR * traceNoise : UPPER_BOUND_GRID_FLOOR_MM2;

  let zeroAccepted: boolean | undefined;
  const search = (label: UpperBoundCandidate["label"], shape: Sym2): UpperBoundCandidate => {
    const at = (scale: number): Sym2 => [scale * shape[0], scale * shape[1], scale * shape[2]];
    // F-2: scan the WHOLE grid and take the monotone hull — the largest
    // ACCEPTED point and the next rejected one. Breaking at the first
    // rejection would stop inside a non-monotone dip of the empirical F_c and
    // report zero although larger scales are still accepted.
    const scales: number[] = [];
    const verdicts: boolean[] = [];
    let scale = gridStart;
    for (let step = 0; step < UPPER_BOUND_MAX_GRID_STEPS; step += 1) {
      scales.push(scale);
      verdicts.push(accepted(at(scale)));
      scale *= 2;
    }
    let lastAccepted = -1;
    for (let index = verdicts.length - 1; index >= 0; index -= 1) {
      if (verdicts[index]) {
        lastAccepted = index;
        break;
      }
    }
    if (lastAccepted === verdicts.length - 1) {
      // The largest grid point is still accepted: no upper limit was proved.
      return { label, scaleMm2: scales[lastAccepted], bracketed: false };
    }
    if (lastAccepted < 0) {
      zeroAccepted ??= accepted([0, 0, 0]);
      if (!zeroAccepted) {
        return { label, scaleMm2: Number.NaN, bracketed: false, emptyConfidenceSet: true };
      }
    }
    let low = lastAccepted < 0 ? 0 : scales[lastAccepted];
    let high = lastAccepted < 0 ? scales[0] : scales[lastAccepted + 1];
    for (let step = 0; step < UPPER_BOUND_MAX_BISECTIONS; step += 1) {
      if (high - low <= UPPER_BOUND_TOLERANCE * high) break;
      const middle = 0.5 * (low + high);
      if (accepted(at(middle))) low = middle;
      else high = middle;
    }
    return { label, scaleMm2: low, bracketed: true };
  };

  // Principal axis of the observed Q_sample; the identity when there is none.
  let principal: Sym2 = [1, 0, 0];
  const observed = input.qSampleMm2 ?? null;
  if (observed) {
    const { max } = eigenvaluesSym2(observed);
    let vx: number;
    let vy: number;
    if (observed[2] !== 0) {
      vx = observed[2];
      vy = max - observed[0];
    } else {
      vx = observed[0] >= observed[1] ? 1 : 0;
      vy = observed[0] >= observed[1] ? 0 : 1;
    }
    const norm = dmath.sqrt(vx * vx + vy * vy);
    if (norm > 0) {
      vx /= norm;
      vy /= norm;
      principal = [vx * vx, vy * vy, vx * vy];
    }
  }

  const candidates = [
    search("principal", principal),
    search("x", [1, 0, 0]),
    search("y", [0, 1, 0]),
    search("isotropic", [1, 1, 0]),
  ];
  const bracketed = candidates.every((candidate) => candidate.bracketed);
  const scaleMm2 = bracketed ? Math.max(...candidates.map((candidate) => candidate.scaleMm2)) : Number.NaN;
  const empty = candidates.some((candidate) => candidate.emptyConfidenceSet === true);
  return empty
    ? { scaleMm2, candidates, bracketed, emptyConfidenceSet: true, evaluations }
    : { scaleMm2, candidates, bracketed, evaluations };
}

/**
 * Variance of the WEIGHTED group aggregate over K frame values (§5.4 step 1).
 *
 * Resampling K frames with replacement gives
 * (sum_k alpha_k^2) * (1/K) sum_k (s_k - s_bar)^2 exactly, so no Monte Carlo is
 * needed. Plan v6.5 (I-19) multiplies that by the small-sample factor
 * K / (K - 1), which for equal weights is exactly the unbiased
 * sum (s_k - s_bar)^2 / (K (K - 1)) of `bootstrapAggregateVariance`.
 */
export function weightedBootstrapAggregateVariance(
  frameValues: readonly number[],
  weights: readonly number[],
): number {
  const count = frameValues.length;
  if (count < 2) return Number.NaN;
  let sum = 0;
  for (const value of frameValues) sum += value;
  const mean = sum / count;
  let squares = 0;
  for (const value of frameValues) {
    const delta = value - mean;
    squares += delta * delta;
  }
  let weightSquares = 0;
  for (const weight of weights) weightSquares += weight * weight;
  return weightSquares * (squares / (count - 1));
}

function emptyJitterBlock(seed: number): JitterBlock {
  return {
    qRawMm2: [0, 0, 0],
    qNoiseMm2: null,
    qSampleMm2: null,
    // K = 1 with alpha = 1: nu_w = 1 - 1 = 0, no sample spread exists.
    nuW: 0,
    psd: null,
    detection: null,
    nullDraws: 0,
    seed,
  };
}

export type AggregateOptions = {
  // Options rule: named option, pinned default CAUSTIC_NULL_DRAWS.
  nullDraws?: number;
  seed?: number;
  /**
   * Campaign source (I-21): which covariance feeds the `s` block the fit
   * consumes. Default `intrinsic`; a delivered request that has no ESTIMATE
   * available falls back to intrinsic with the reason `delivered-unavailable`.
   */
  source?: CausticCampaignInput["source"];
};

type SSource = CausticPlaneGroup["s"]["x"]["sSource"];

/**
 * Pick the covariance behind s (§4.4, I-21). A delivered upper bound is not an
 * estimate of the delivered second moment, so it never feeds the caustic fit.
 */
function selectSCovariance(
  requested: SSource,
  intrinsic: Sym2,
  delivered: CausticPlaneGroup["delivered"],
): { covMm2: Sym2; sSource: SSource; fellBack: boolean } {
  if (requested === "intrinsic") return { covMm2: intrinsic, sSource: "intrinsic", fellBack: false };
  const product = requested === "delivered-sample" ? delivered.sample : delivered.population;
  if (product === null || product.kind !== "estimate") {
    return { covMm2: intrinsic, sSource: "intrinsic", fellBack: true };
  }
  return { covMm2: [product.covMm2[0], product.covMm2[1], product.covMm2[2]], sSource: requested, fellBack: false };
}

function push(reasons: string[], reason: string): void {
  if (!reasons.includes(reason)) reasons.push(reason);
}

export function aggregateCausticPlaneGroup(
  group: CausticGroupInput,
  options: AggregateOptions = {},
): CausticPlaneGroup {
  const seed = options.seed ?? 0;
  const warnings: SimulationWarning[] = [];
  const excludedFrames: { frameId: string; reason: string }[] = [];
  const included: CausticFrameObservation[] = [];

  for (const frame of group.frames) {
    if (effectivePlaneStatus(frame) === "blocked") {
      excludedFrames.push({ frameId: frame.frameId, reason: "plane-blocked" });
      warnings.push(
        warning(
          "CAUSTIC_PLANE_EXCLUDED",
          `frame ${frame.frameId} is blocked and does not enter the fit: ${frame.planeReasons.join(", ")}`,
          "warning",
          { frameId: frame.frameId, groupId: group.groupId },
        ),
      );
      continue;
    }
    included.push(frame);
  }

  const planeReasons: string[] = [];
  for (const frame of included) {
    for (const reason of frame.planeReasons) {
      if (!planeReasons.includes(reason)) planeReasons.push(reason);
    }
    warnings.push(...frame.warnings);
  }

  if (included.length === 0) {
    planeReasons.push("no-eligible-frame");
    return withFingerprint({
      schemaVersion: "1",
      groupId: group.groupId,
      zMm: group.zMm,
      frameCount: group.frames.length,
      includedFrameIds: [],
      excludedFrames,
      weights: [],
      intrinsic: { covMm2: [0, 0, 0], centroidMm: [0, 0] },
      jitter: emptyJitterBlock(seed),
      delivered: { sample: null, population: null },
      s: {
        x: { valueMm2: Number.NaN, varianceMm4: Number.NaN, varianceSource: "frame-null", sSource: "intrinsic" },
        y: { valueMm2: Number.NaN, varianceMm4: Number.NaN, varianceSource: "frame-null", sSource: "intrinsic" },
      },
      planeStatus: "blocked",
      planeReasons,
      fingerprint: "",
      warnings,
    });
  }

  if (included.length === 1) {
    return aggregateSingleFrame({ group, included, excludedFrames, planeReasons, warnings, seed, options });
  }
  return aggregateRepeats({ group, included, excludedFrames, planeReasons, warnings, seed, options });
}

/** K = 1 (§4.4): intrinsic only, no jitter block, no delivered product. */
function aggregateSingleFrame(context: {
  group: CausticGroupInput;
  included: CausticFrameObservation[];
  excludedFrames: { frameId: string; reason: string }[];
  planeReasons: string[];
  warnings: SimulationWarning[];
  seed: number;
  options: AggregateOptions;
}): CausticPlaneGroup {
  const { group, included, excludedFrames, planeReasons, warnings, seed, options } = context;
  const weights = frameWeights(group, included);
  const frame = included[0];
  const noiseAvailable = frame.noise.available;
  if (!noiseAvailable) {
    if (!planeReasons.includes("noise-model-unavailable")) planeReasons.push("noise-model-unavailable");
    warnings.push(
      warning(
        "CAUSTIC_NOISE_MODEL_UNAVAILABLE",
        `frame ${frame.frameId} carries no frame null model: no covariance debias and no fit-point variance`,
        "warning",
        { frameId: frame.frameId, groupId: group.groupId },
      ),
    );
  }

  // Intrinsic covariance C_I = C - B_C (§4.3). Without a null model there is no
  // B_C, so the raw covariance is carried through undebiased and flagged.
  const bias = noiseAvailable ? frame.noise.covBiasMm2 : ([0, 0, 0] as const);
  const covXx = frame.lab.covXxMm2 - bias[0];
  const covYy = frame.lab.covYyMm2 - bias[1];
  const covXy = frame.lab.covXyMm2 - bias[2];

  let planeStatus = minPlaneStatus(included.map((entry) => effectivePlaneStatus(entry)));
  const lambdaMin = smallestEigenvalue(covXx, covYy, covXy);
  if (!(lambdaMin > 0)) {
    planeStatus = "blocked";
    if (!planeReasons.includes("intrinsic-not-psd")) planeReasons.push("intrinsic-not-psd");
    warnings.push(
      warning(
        "CAUSTIC_PLANE_EXCLUDED",
        `group ${group.groupId} lost positive definiteness in the covariance debias (lambda_min = ${lambdaMin})`,
        "error",
        { groupId: group.groupId },
      ),
    );
  }

  const varianceX = noiseAvailable ? frame.noise.sVarianceMm4X : Number.NaN;
  const varianceY = noiseAvailable ? frame.noise.sVarianceMm4Y : Number.NaN;
  // K = 1 has no delivered product at all (§4.4), so a delivered request can
  // only fall back to intrinsic.
  if ((options.source ?? "intrinsic") !== "intrinsic") push(planeReasons, "delivered-unavailable");

  return withFingerprint({
    schemaVersion: "1",
    groupId: group.groupId,
    zMm: group.zMm,
    frameCount: group.frames.length,
    includedFrameIds: included.map((entry) => entry.frameId),
    excludedFrames,
    weights,
    intrinsic: {
      covMm2: [covXx, covYy, covXy],
      centroidMm: [frame.lab.centroidXmm, frame.lab.centroidYmm],
    },
    jitter: emptyJitterBlock(seed),
    // K = 1 delivers intrinsic only (§4.4).
    delivered: { sample: null, population: null },
    s: {
      x: { valueMm2: 4 * covXx, varianceMm4: varianceX, varianceSource: "frame-null", sSource: "intrinsic" },
      y: { valueMm2: 4 * covYy, varianceMm4: varianceY, varianceSource: "frame-null", sSource: "intrinsic" },
    },
    planeStatus,
    planeReasons,
    fingerprint: "",
    warnings,
  });
}

/**
 * K >= 2 (§4.1 - §4.5).
 *
 * ONE weight vector alpha carries the group (§4.1): equal-time by default, and
 * energy weights when the group declares `weighting: "signal"` and the
 * radiometry supports them. A delivered product REQUIRES those energy weights
 * (§4.4), so an equal-time group reports intrinsic only. `weights` is that
 * alpha, and the nu_w of the jitter block belongs to it.
 */
function aggregateRepeats(context: {
  group: CausticGroupInput;
  included: CausticFrameObservation[];
  excludedFrames: { frameId: string; reason: string }[];
  planeReasons: string[];
  warnings: SimulationWarning[];
  seed: number;
  options: AggregateOptions;
}): CausticPlaneGroup {
  const { group, included, excludedFrames, planeReasons, warnings, seed, options } = context;
  const frameCount = included.length;

  const equalWeights = normalizeWeights(included.map(() => 1));
  const energy = group.weighting === "signal" ? energyWeights(included) : null;
  if (group.weighting === "signal" && energy === null) {
    push(planeReasons, "energy-weights-unavailable");
  }
  const weights = energy ?? equalWeights;
  const usesEqualWeights = energy === null;

  // All-or-nothing debias (§4.3): if a single frame of the group has no null
  // model there is neither a B_C for it nor a V_k, so the group is not
  // debiased at all and the delivered products stay unavailable.
  const noiseAvailable = included.every((frame) => frame.noise.available);
  if (!noiseAvailable) {
    push(planeReasons, "noise-model-unavailable");
    for (const frame of included) {
      if (frame.noise.available) continue;
      warnings.push(
        warning(
          "CAUSTIC_NOISE_MODEL_UNAVAILABLE",
          `frame ${frame.frameId} carries no frame null model: no covariance debias and no delivered product`,
          "warning",
          { frameId: frame.frameId, groupId: group.groupId },
        ),
      );
    }
  }

  const zeroBias: Sym2 = [0, 0, 0];
  const biasOf = (frame: CausticFrameObservation): Sym2 =>
    noiseAvailable ? [frame.noise.covBiasMm2[0], frame.noise.covBiasMm2[1], frame.noise.covBiasMm2[2]] : zeroBias;

  // F-9: the INTRINSIC aggregate is always equal-time (§4.4). Energy weights
  // belong to the delivered products and to the jitter block alone; weighting
  // the intrinsic mean by power would change the physical quantity that is
  // reported.
  let intrinsicXx = 0;
  let intrinsicYy = 0;
  let intrinsicXy = 0;
  let deliveredBaseXx = 0;
  let deliveredBaseYy = 0;
  let deliveredBaseXy = 0;
  const frameSxMm2: number[] = [];
  const frameSyMm2: number[] = [];
  const centroidsMm: [number, number][] = [];
  const frameErrorCovMm2: Sym2[] = [];
  included.forEach((frame, index) => {
    const bias = biasOf(frame);
    const covXx = frame.lab.covXxMm2 - bias[0];
    const covYy = frame.lab.covYyMm2 - bias[1];
    const covXy = frame.lab.covXyMm2 - bias[2];
    intrinsicXx += equalWeights[index] * covXx;
    intrinsicYy += equalWeights[index] * covYy;
    intrinsicXy += equalWeights[index] * covXy;
    deliveredBaseXx += weights[index] * covXx;
    deliveredBaseYy += weights[index] * covYy;
    deliveredBaseXy += weights[index] * covXy;
    frameSxMm2.push(4 * covXx);
    frameSyMm2.push(4 * covYy);
    centroidsMm.push([frame.lab.centroidXmm, frame.lab.centroidYmm]);
    frameErrorCovMm2.push([
      frame.noise.centroidErrorCovMm2[0],
      frame.noise.centroidErrorCovMm2[1],
      frame.noise.centroidErrorCovMm2[2],
    ]);
  });
  const intrinsic: Sym2 = [intrinsicXx, intrinsicYy, intrinsicXy];
  // Energy-weighted mean of the frame moments: the base of a delivered
  // product, identical to `intrinsic` under equal-time weighting.
  const deliveredBase: Sym2 = [deliveredBaseXx, deliveredBaseYy, deliveredBaseXy];

  let planeStatus = minPlaneStatus(included.map((entry) => effectivePlaneStatus(entry)));
  const lambdaMinIntrinsic = smallestEigenvalue(intrinsicXx, intrinsicYy, intrinsicXy);
  if (!(lambdaMinIntrinsic > 0)) {
    planeStatus = "blocked";
    push(planeReasons, "intrinsic-not-psd");
    warnings.push(
      warning(
        "CAUSTIC_PLANE_EXCLUDED",
        `group ${group.groupId} lost positive definiteness in the covariance debias (lambda_min = ${lambdaMinIntrinsic})`,
        "error",
        { groupId: group.groupId },
      ),
    );
  }

  const commonErrorCovMm2: Sym2 | null = group.commonCentroidErrorMm2
    ? [group.commonCentroidErrorMm2[0], group.commonCentroidErrorMm2[1], group.commonCentroidErrorMm2[2]]
    : null;
  const quantities = jitterQuantities({
    centroidsMm,
    weights,
    frameErrorCovMm2: noiseAvailable ? frameErrorCovMm2 : null,
  });

  const nullDraws = options.nullDraws ?? CAUSTIC_NULL_DRAWS;
  let psd: JitterBlock["psd"] = null;
  let detection: JitterBlock["detection"] = null;
  let ranNull = false;
  if (quantities.qSampleMm2 && quantities.qNoiseMm2) {
    ranNull = true;
    const sample = quantities.qSampleMm2;
    const eigen = eigenvaluesSym2(sample);
    const T = Math.max(0, -eigen.min);
    const quantiles = jitterNullQuantiles({
      weights,
      frameErrorCovMm2,
      commonErrorCovMm2,
      qNoiseMm2: quantities.qNoiseMm2,
      seed,
      draws: nullDraws,
    });
    const projected = psdProjectSym2(sample);
    psd = {
      T,
      tau: quantiles.tauPsd,
      passed: T <= quantiles.tauPsd,
      // Magnitude of the eigen mass the projection removed, |tr(Q - Pi Q)|.
      removedMassMm2: Math.abs(traceSym2(projected) - traceSym2(sample)),
    };
    detection = {
      lambdaMax: eigen.max,
      detectionLimit: quantiles.detectionLimit,
      jitterDetected: eigen.max > quantiles.detectionLimit,
    };
  }

  let sample: CausticPlaneGroup["delivered"]["sample"] = null;
  let population: CausticPlaneGroup["delivered"]["population"] = null;
  if (energy === null) {
    // §4.4: no energy weights, no delivered product. Intrinsic stays valid.
    push(planeReasons, "delivered-weights-unavailable");
  } else if (!psd || !detection || !quantities.qSampleMm2) {
    push(planeReasons, "delivered-noise-model-unavailable");
  } else if (!psd.passed) {
    push(planeReasons, "psd-blocked");
    warnings.push(
      warning(
        "CAUSTIC_PSD_BLOCKED",
        `group ${group.groupId}: T = ${psd.T} exceeds tau_PSD = ${psd.tau}, the delivered product is blocked`,
        "warning",
        { groupId: group.groupId },
      ),
    );
  } else {
    const kind = detection.jitterDetected ? "estimate" : "upper-bound";
    // C-1: an undetected jitter is bounded by TEST INVERSION, never by the
    // detection limit. Q_sample estimates nu_w J, so the population product
    // carries the bound c_up on J itself and the sample product carries
    // nu_w c_up; that keeps population = sample / nu_w as in §4.5.
    let boundScaleMm2 = 0;
    let bound: UpperBoundResult | null = null;
    if (!detection.jitterDetected) {
      bound = upperConfidenceJitterScale({
        weights,
        frameErrorCovMm2,
        qNoiseMm2: quantities.qNoiseMm2 as Sym2,
        qSampleMm2: quantities.qSampleMm2,
        lambdaMaxObservedMm2: detection.lambdaMax,
        seed,
        draws: nullDraws,
      });
      boundScaleMm2 = bound.scaleMm2;
      push(planeReasons, "jitter-not-detected");
      warnings.push(
        warning(
          "CAUSTIC_JITTER_NOT_DETECTED",
          `group ${group.groupId}: lambda_max = ${detection.lambdaMax} stays below the detection limit ${detection.detectionLimit}; the delivered covariance is a ${100 * UPPER_BOUND_CONFIDENCE} % upper confidence bound (jitter scale ${boundScaleMm2} mm^2)`,
          "info",
          { groupId: group.groupId },
        ),
      );
    }
    // F-3: an unbracketed direction means the search proved no upper limit at
    // all. A finite number without that proof is not a confidence bound, so no
    // delivered product is issued.
    if (bound !== null && !bound.bracketed) {
      if (bound.emptyConfidenceSet) {
        push(planeReasons, "upper-confidence-set-empty");
        warnings.push(
          warning(
            "CAUSTIC_JITTER_NOT_DETECTED",
            "the tested confidence set for the jitter scale is empty - even zero jitter is rejected - so no delivered product is issued",
            "warning",
            { groupId: group.groupId },
          ),
        );
      } else {
        push(planeReasons, "upper-bound-not-bracketed");
        warnings.push(
          warning(
            "CAUSTIC_JITTER_NOT_DETECTED",
            `group ${group.groupId}: the upper-bound search found no rejected jitter scale in ${UPPER_BOUND_MAX_GRID_STEPS} steps, so no delivered product is issued`,
            "warning",
            { groupId: group.groupId },
          ),
        );
      }
    } else {
    const upperBoundFields = detection.jitterDetected
      ? {}
      : {
          upperBoundMethod: "test-inversion-max-rank1-isotropic" as const,
          upperBoundScaleMm2: boundScaleMm2,
          upperBoundCandidatesMm2: (bound as UpperBoundResult).candidates.map(
            (candidate) => candidate.scaleMm2,
          ),
          detectionLimit: detection.detectionLimit,
          confidenceLevel: UPPER_BOUND_CONFIDENCE,
        };
    const sampleJitter: Sym2 = detection.jitterDetected
      ? psdProjectSym2(quantities.qSampleMm2)
      : psdProjectSym2([quantities.nuW * boundScaleMm2, quantities.nuW * boundScaleMm2, 0]);
    sample = { covMm2: addSym2(deliveredBase, sampleJitter), kind, ...upperBoundFields };

    if (frameCount >= POPULATION_MIN_FRAMES && quantities.nuW >= POPULATION_MIN_NU_W) {
      const populationJitter: Sym2 = detection.jitterDetected
        ? psdProjectSym2(scaleSym2(quantities.qSampleMm2, 1 / quantities.nuW))
        : psdProjectSym2([boundScaleMm2, boundScaleMm2, 0]);
      population = { covMm2: addSym2(deliveredBase, populationJitter), kind, ...upperBoundFields };
      // C-3: E[Q_sample | alpha] = nu_w J needs power and centroid to be
      // independent under energy weights. Without the confirmation the
      // population product stays reviewable.
      if (group.energyCentroidIndependenceConfirmed !== true) {
        push(planeReasons, "energy-weights-unconfirmed");
      }
    } else {
      push(
        planeReasons,
        frameCount < POPULATION_MIN_FRAMES ? "population-needs-three-frames" : "population-nu-w-low",
      );
    }
    }
  }

  const jitter: JitterBlock = {
    qRawMm2: quantities.qRawMm2,
    qNoiseMm2: quantities.qNoiseMm2,
    qSampleMm2: quantities.qSampleMm2,
    nuW: quantities.nuW,
    psd,
    detection,
    nullDraws: ranNull ? nullDraws : 0,
    seed,
  };

  // I-21: the campaign source decides which covariance feeds s. F-9: the
  // intrinsic aggregate and its variance are equal-time, a delivered aggregate
  // and its variance carry the energy weights of the product.
  const selected = selectSCovariance(options.source ?? "intrinsic", intrinsic, { sample, population });
  if (selected.fellBack) push(planeReasons, "delivered-unavailable");
  const sUsesEqualWeights = usesEqualWeights || selected.sSource === "intrinsic";
  const varianceX = sUsesEqualWeights
    ? bootstrapAggregateVariance(frameSxMm2)
    : weightedBootstrapAggregateVariance(frameSxMm2, weights);
  const varianceY = sUsesEqualWeights
    ? bootstrapAggregateVariance(frameSyMm2)
    : weightedBootstrapAggregateVariance(frameSyMm2, weights);

  return withFingerprint({
    schemaVersion: "1",
    groupId: group.groupId,
    zMm: group.zMm,
    frameCount: group.frames.length,
    includedFrameIds: included.map((entry) => entry.frameId),
    excludedFrames,
    weights,
    intrinsic: {
      covMm2: intrinsic,
      centroidMm: [quantities.meanCentroidMm[0], quantities.meanCentroidMm[1]],
    },
    jitter,
    delivered: { sample, population },
    s: {
      x: {
        valueMm2: 4 * selected.covMm2[0],
        varianceMm4: varianceX,
        varianceSource: "repeat-bootstrap",
        sSource: selected.sSource,
      },
      y: {
        valueMm2: 4 * selected.covMm2[1],
        varianceMm4: varianceY,
        varianceSource: "repeat-bootstrap",
        sSource: selected.sSource,
      },
    },
    // The per-frame aggregates the ensemble resamples (§6.2). Absent for
    // K = 1, where there is nothing to resample, so a single-frame group
    // fingerprint stays byte-identical to stage 1A.
    frameSMm2: { x: frameSxMm2, y: frameSyMm2 },
    // F-5: the ensemble re-aggregates the jitter of a delivered source per draw.
    frameErrorCovMm2: frameErrorCovMm2.map((covariance) => [covariance[0], covariance[1], covariance[2]]),
    planeStatus,
    planeReasons,
    fingerprint: "",
    warnings,
  });
}

function withFingerprint(group: CausticPlaneGroup): CausticPlaneGroup {
  return { ...group, fingerprint: planeGroupFingerprint(group) };
}

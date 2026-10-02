import { dmath, sha256Hex, umToMm } from "../../core/src/index.ts";
import { createCalibrationSampler, createDrawStream, isCalibrationDrawUsable } from "./calibration.ts";
import {
  MEASURED_SOURCE_ENSEMBLE_GENERATION_RECIPE_V2,
  type CampaignCalibration,
  type CausticCampaignFit,
  type CausticPlaneGroup,
  type MeasuredSourceEnsemble,
} from "./contracts.ts";
import { orderPlaneGroups } from "./fit.ts";
import {
  DELIVERED_POPULATION_COMPLETE_MIN_FRAMES,
  addSym2,
  choleskySym2,
  psdProjectSym2,
  scaleSym2,
  type Sym2,
} from "./group.ts";
import { orderStatisticQuantile } from "./lof.ts";
import { fitQuadratic } from "./scaling.ts";

/**
 * Uncertainty ensemble of a measured source (Pack-1-Plan v6 §6.2).
 *
 * 2048 deterministic draws: the calibration vector is drawn once per draw and
 * shared by all groups, every z-group is bootstrapped over its frames (a K = 1
 * group is drawn from its frame null model so that single-shot series do not
 * come out artificially certain), and the quadratic is refitted per draw with
 * the numerics of `fitCausticCampaign`. Gates are NOT re-evaluated per draw —
 * only the three validity classes of §6.2 apply — and no invalid draw is
 * replaced.
 *
 * M-05: the draws follow the canonical order of `orderPlaneGroups`, so the
 * same campaign handed over in another input order yields the same tuples and
 * the same digest.
 * H-01: every tuple stores the drawn calibration it was fitted with — the
 * wavelength and the drawn measurement map `z -> zScale * z + zOffsetMm`. The
 * moment columns live in the drawn coordinate and against the drawn
 * wavelength, so a reader that propagates them needs that calibration; without
 * it `M^2 * lambda` would be off by `lambda* / lambda_nominal` and the waist
 * position would be taken against the nominal reference plane.
 */

/** Draw count of the ensemble (§11 policy table). */
export const ENSEMBLE_DRAWS = 2048;
/** `complete` needs at least this fraction of usable draws: 1946 / 2048. */
export const COMPLETE_MIN_VALID_FRACTION = 0.95;
/** Below half the draws the ensemble is `blocked`: 1024 / 2048. */
export const BLOCKED_VALID_FRACTION = 0.5;
/** Above this boundary fraction the M^2 interval is reported one-sided. */
export const BOUNDARY_ONE_SIDED_FRACTION = 0.05;
/** Above this boundary fraction the ensemble is at most `review`. */
export const BOUNDARY_REVIEW_FRACTION = 0.5;
/** Quantile level of the reported rank error (the binding outer band edge). */
const RANK_ERROR_LEVEL = 0.975;

const BASE64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/** Standard base64 of a byte range; no line breaks. */
export function bytesToBase64(bytes: Uint8Array): string {
  let out = "";
  let index = 0;
  for (; index + 2 < bytes.length; index += 3) {
    const triple = (bytes[index] << 16) | (bytes[index + 1] << 8) | bytes[index + 2];
    out +=
      BASE64_ALPHABET[(triple >> 18) & 63] +
      BASE64_ALPHABET[(triple >> 12) & 63] +
      BASE64_ALPHABET[(triple >> 6) & 63] +
      BASE64_ALPHABET[triple & 63];
  }
  const remaining = bytes.length - index;
  if (remaining === 1) {
    const triple = bytes[index] << 16;
    out += `${BASE64_ALPHABET[(triple >> 18) & 63]}${BASE64_ALPHABET[(triple >> 12) & 63]}==`;
  } else if (remaining === 2) {
    const triple = (bytes[index] << 16) | (bytes[index + 1] << 8);
    out += `${BASE64_ALPHABET[(triple >> 18) & 63]}${BASE64_ALPHABET[(triple >> 12) & 63]}${BASE64_ALPHABET[(triple >> 6) & 63]}=`;
  }
  return out;
}

/** Little-endian Float64 bytes of the first `count` entries. */
function float64Bytes(values: Float64Array, count: number): Uint8Array {
  const bytes = new Uint8Array(count * 8);
  const view = new DataView(bytes.buffer);
  for (let index = 0; index < count; index += 1) view.setFloat64(index * 8, values[index], true);
  return bytes;
}

/**
 * Column order of the drawn-calibration block (§7.2, H-01). The digest of the
 * block is taken over exactly these columns, in this order.
 */
export const CALIBRATION_COLUMN_ORDER = ["wavelengthUm", "zScale", "zOffsetMm"] as const;

export type EnsembleCalibrationColumns = {
  wavelengthUm: Float64Array;
  zScale: Float64Array;
  zOffsetMm: Float64Array;
};

/** f64le bytes of the drawn-calibration columns, in `CALIBRATION_COLUMN_ORDER`. */
function calibrationBytes(columns: EnsembleCalibrationColumns, count: number): Uint8Array {
  const bytes = new Uint8Array(3 * count * 8);
  let offset = 0;
  for (const column of [columns.wavelengthUm, columns.zScale, columns.zOffsetMm]) {
    const block = float64Bytes(column, count);
    bytes.set(block, offset);
    offset += block.length;
  }
  return bytes;
}

export type EnsembleStatusInput = {
  draws: number;
  validCount: number;
  boundaryFractionX: number;
  boundaryFractionY: number;
  unquantified: readonly string[];
};

/**
 * The status rule of §6.2 as a pure function: `complete` needs 95 % usable
 * draws, no unquantified source and a boundary fraction of at most 0.5;
 * `blocked` starts below half the draws.
 */
export function classifyEnsembleStatus(input: EnsembleStatusInput): {
  status: MeasuredSourceEnsemble["uncertaintyStatus"];
  reasons: string[];
} {
  const reasons: string[] = [];
  const completeMin = Math.ceil(COMPLETE_MIN_VALID_FRACTION * input.draws);
  const blockedMin = BLOCKED_VALID_FRACTION * input.draws;
  const boundary = Math.max(input.boundaryFractionX, input.boundaryFractionY);

  if (input.validCount < blockedMin) {
    reasons.push("draws-below-half");
    return { status: "blocked", reasons };
  }
  if (input.validCount < completeMin) reasons.push("draws-below-95-percent");
  if (input.unquantified.length > 0) reasons.push("sources-unquantified");
  if (boundary > BOUNDARY_REVIEW_FRACTION) reasons.push("boundary-fraction-above-half");
  const status = reasons.length === 0 ? "complete" : "review";
  return { status, reasons };
}

type AxisSamples = {
  sMm2: number[];
  varianceMm4: number[];
};

type DrawnAxis = {
  z0Mm: number;
  w0Mm: number;
  m2: number;
  valid: boolean;
  boundary: boolean;
};

export type GenerateMeasuredSourceEnsembleInput = {
  fit: CausticCampaignFit;
  groups: readonly CausticPlaneGroup[];
  calibration: CampaignCalibration;
  // Options rule: named option with the pinned default ENSEMBLE_DRAWS;
  // every digest pin is taken at the default.
  draws?: number;
  /**
   * Weighting of the nominal fit. `CausticCampaignFit` does not record it
   * (§7.2), so the caller states it; every draw refits the same way.
   */
  fitWeighting?: "ols" | "wls";
  /** Nominal pixel pitch in um; required when a pitch family is active (§6.1). */
  pitchUmX?: number;
  pitchUmY?: number;
  /**
   * Unquantified sources the caller derived from the FRAME inputs
   * (§6.2 delta D-07). The plane groups carry their machine-readable reasons,
   * from which radiometry, flat-field, mapping and frame-noise are recovered
   * here; a caller holding the observations can add to that list.
   */
  unquantifiedSources?: readonly string[];
};

/** Plane reasons that name an unquantified uncertainty source (§6.2 D-07). */
const reasonToSource: Record<string, string> = {
  "noise-model-unavailable": "frame-noise",
  "radiometry-unknown": "radiometry",
  "flat-field-unknown": "flat-field",
  "mapping-unconfirmed": "mapping",
};

function groupWeights(group: CausticPlaneGroup, frames: number): number[] {
  if (group.weights.length === frames) return group.weights;
  return Array.from({ length: frames }, () => 1 / frames);
}

function collectAxis(groups: readonly CausticPlaneGroup[], axis: "x" | "y"): AxisSamples {
  return {
    sMm2: groups.map((group) => group.s[axis].valueMm2),
    varianceMm4: groups.map((group) => group.s[axis].varianceMm4),
  };
}

/**
 * Per-draw jitter re-aggregation of a delivered group (F-5).
 *
 * The delivered second moment carries an ESTIMATED population jitter; carrying
 * it as a fixed offset gives the delivered ensemble a zero-width interval even
 * though Var(J_hat_xx) = 2 (J_xx + V_xx)^2 / (K - 1). Per draw the group is
 * therefore re-aggregated: K centroids from N(mu_bar, J_hat + V_kk), the same
 * Q_noise subtracted, J* = Pi_PSD(Q_sample* / nu_w). Only the DEVIATION
 * J* - J_hat is added to the drawn s, so the draw stays centred on the nominal
 * delivered aggregate.
 */
type JitterResampler = {
  /** Cholesky factors of J_hat + V_kk, one per frame. */
  factors: [number, number, number][];
  weights: number[];
  qNoiseMm2: Sym2;
  nuW: number;
  jitterHatMm2: Sym2;
};

function buildJitterResampler(group: CausticPlaneGroup, frames: number): JitterResampler | null {
  const qSample = group.jitter.qSampleMm2;
  const qNoise = group.jitter.qNoiseMm2;
  const nuW = group.jitter.nuW;
  if (!qSample || !qNoise || !(nuW > 0) || frames < 2) return null;
  const source = group.s.x.sSource;
  if (source === "intrinsic") return null;
  const jitterHatMm2 = psdProjectSym2(
    source === "delivered-population" ? scaleSym2(qSample, 1 / nuW) : [qSample[0], qSample[1], qSample[2]],
  );
  const weights = groupWeights(group, frames);
  let weightMass = 0;
  for (const weight of weights) weightMass += weight * (1 - weight);
  const declared = group.frameErrorCovMm2;
  const errors: Sym2[] =
    declared && declared.length === frames
      ? declared.map((covariance) => [covariance[0], covariance[1], covariance[2]])
      : // Homogeneous fallback: Q_noise = sum_k alpha_k (1 - alpha_k) V solves
        // for the single V that reproduces the declared noise floor.
        Array.from({ length: frames }, () =>
          weightMass > 0
            ? ([qNoise[0] / weightMass, qNoise[1] / weightMass, qNoise[2] / weightMass] as Sym2)
            : ([0, 0, 0] as Sym2),
        );
  return {
    factors: errors.map((covariance) => choleskySym2(addSym2(covariance, jitterHatMm2))),
    weights,
    qNoiseMm2: [qNoise[0], qNoise[1], qNoise[2]],
    nuW,
    jitterHatMm2,
  };
}

function quantileBlock(
  sorted: Float64Array,
  count: number,
): { q16: number; q84: number; q025: number; q975: number; rankError: number } {
  const view = sorted.subarray(0, count);
  const q16 = orderStatisticQuantile(view, 0.16);
  const q84 = orderStatisticQuantile(view, 0.84);
  const q025 = orderStatisticQuantile(view, 0.025);
  const q975 = orderStatisticQuantile(view, 0.975);
  // Monte-Carlo error of the outer band edge: the rank of the p-quantile is
  // binomial, so it scatters by sqrt(n p (1 - p)) positions. The reported
  // number is the resulting half width in the units of the quantity (§6.2).
  const rankSigma = dmath.sqrt(count * RANK_ERROR_LEVEL * (1 - RANK_ERROR_LEVEL));
  const rank = Math.ceil(RANK_ERROR_LEVEL * count);
  const upper = Math.min(count - 1, Math.max(0, Math.round(rank + rankSigma) - 1));
  const lower = Math.min(count - 1, Math.max(0, Math.round(rank - rankSigma) - 1));
  const rankError = count === 0 ? Number.NaN : (view[upper] - view[lower]) / 2;
  return { q16, q84, q025, q975, rankError };
}

export function generateMeasuredSourceEnsemble(
  input: GenerateMeasuredSourceEnsembleInput,
): MeasuredSourceEnsemble {
  const draws = input.draws ?? ENSEMBLE_DRAWS;
  const includedIds = new Set(input.fit.includedGroupIds);
  // M-05: the draw loop walks the groups and the random stream together, so
  // the position of a group is part of every tuple. The canonical order is
  // established before the first draw; the caller's array is left as it is.
  const groups = orderPlaneGroups(input.groups.filter((group) => includedIds.has(group.groupId)));
  if (groups.length !== includedIds.size) {
    throw new RangeError("generateMeasuredSourceEnsemble is missing a plane group of the fit");
  }
  if (groups.length < 3) {
    throw new RangeError("generateMeasuredSourceEnsemble needs at least three plane groups");
  }

  const zMm = groups.map((group) => group.zMm);
  const framesPerGroup = groups.map((group) => Math.max(1, group.includedFrameIds.length));
  const axes = { x: collectAxis(groups, "x"), y: collectAxis(groups, "y") } as const;
  for (const axis of ["x", "y"] as const) {
    for (let index = 0; index < groups.length; index += 1) {
      const value = axes[axis].sMm2[index];
      const variance = axes[axis].varianceMm4[index];
      if (!Number.isFinite(value)) {
        throw new RangeError(`group ${groups[index].groupId} carries no finite s on axis ${axis}`);
      }
      // F-4: every group is drawn parametrically from N(s_hat, v_hat), so the
      // aggregate variance has to exist for every K.
      if (!Number.isFinite(variance) || variance < 0) {
        throw new RangeError(
          `group ${groups[index].groupId} carries no aggregate variance on axis ${axis}`,
        );
      }
    }
  }

  const weightedX = input.fit.fitWeightingUsed
    ? input.fit.fitWeightingUsed.x === "wls"
    : input.fitWeighting === "wls";
  const weightedY = input.fit.fitWeightingUsed
    ? input.fit.fitWeightingUsed.y === "wls"
    : input.fitWeighting === "wls";
  const sampler = createCalibrationSampler(input.calibration, {
    wavelengthUm: input.fit.wavelengthUm,
    pitchUmX: input.pitchUmX,
    pitchUmY: input.pitchUmY,
  });
  const stream = createDrawStream(input.calibration.prng.seed);

  const w0x = new Float64Array(draws);
  const w0y = new Float64Array(draws);
  const z0x = new Float64Array(draws);
  const z0y = new Float64Array(draws);
  const m2x = new Float64Array(draws);
  const m2y = new Float64Array(draws);
  // H-01: the drawn calibration of every tuple. Nothing is drawn for them —
  // the values ARE the draw vector of this iteration — so the consumption
  // order of the random stream is unchanged.
  const drawnWavelengthUm = new Float64Array(draws);
  const drawnZScale = new Float64Array(draws);
  const drawnZOffsetMm = new Float64Array(draws);
  const flags = new Uint8Array(draws);

  const groupCount = groups.length;
  const zDrawn = new Array<number>(groupCount).fill(0);
  const sDrawnX = new Array<number>(groupCount).fill(0);
  const sDrawnY = new Array<number>(groupCount).fill(0);
  const varianceDrawnX = new Array<number>(groupCount).fill(0);
  const varianceDrawnY = new Array<number>(groupCount).fill(0);
  const sdX = axes.x.varianceMm4.map((variance) => dmath.sqrt(variance));
  const sdY = axes.y.varianceMm4.map((variance) => dmath.sqrt(variance));
  const deliveredSource = input.fit.source !== "intrinsic";
  const resamplers = groups.map((group, index) =>
    deliveredSource ? buildJitterResampler(group, framesPerGroup[index]) : null,
  );
  const centroidX = new Float64Array(Math.max(1, ...framesPerGroup));
  const centroidY = new Float64Array(Math.max(1, ...framesPerGroup));

  let validCount = 0;
  let boundaryCountX = 0;
  let boundaryCountY = 0;

  for (let draw = 0; draw < draws; draw += 1) {
    const calibration = sampler.draw(stream);
    const pitchFactorX = calibration.pitchScaleX * calibration.pitchScaleX;
    const pitchFactorY = calibration.pitchScaleY * calibration.pitchScaleY;

    for (let index = 0; index < groupCount; index += 1) {
      // F-4: PARAMETRIC group draw for every K — s* ~ N(s_hat, v_hat) with the
      // unbiased (weighted) aggregate variance of §5.4 step 1. The resampling
      // bootstrap it replaces was centred on the UNWEIGHTED frame mean while
      // the weighted aggregate was subtracted, which biased every group with
      // unequal weights. One normal per axis and group, x before y (§6.1).
      let drawnX = axes.x.sMm2[index] + sdX[index] * stream.normal();
      let drawnY = axes.y.sMm2[index] + sdY[index] * stream.normal();

      // F-5: the estimated jitter of a delivered product carries its own
      // uncertainty; it is re-aggregated per draw and enters as a deviation.
      const resampler = resamplers[index];
      if (resampler) {
        const frames = framesPerGroup[index];
        let meanX = 0;
        let meanY = 0;
        for (let frame = 0; frame < frames; frame += 1) {
          const z1 = stream.normal();
          const z2 = stream.normal();
          const factor = resampler.factors[frame];
          const x = factor[0] * z1;
          const y = factor[1] * z1 + factor[2] * z2;
          centroidX[frame] = x;
          centroidY[frame] = y;
          meanX += resampler.weights[frame] * x;
          meanY += resampler.weights[frame] * y;
        }
        let qXx = 0;
        let qYy = 0;
        let qXy = 0;
        for (let frame = 0; frame < frames; frame += 1) {
          const deltaX = centroidX[frame] - meanX;
          const deltaY = centroidY[frame] - meanY;
          qXx += resampler.weights[frame] * deltaX * deltaX;
          qYy += resampler.weights[frame] * deltaY * deltaY;
          qXy += resampler.weights[frame] * deltaX * deltaY;
        }
        const drawnJitter = psdProjectSym2([
          (qXx - resampler.qNoiseMm2[0]) / resampler.nuW,
          (qYy - resampler.qNoiseMm2[1]) / resampler.nuW,
          (qXy - resampler.qNoiseMm2[2]) / resampler.nuW,
        ]);
        drawnX += 4 * (drawnJitter[0] - resampler.jitterHatMm2[0]);
        drawnY += 4 * (drawnJitter[1] - resampler.jitterHatMm2[1]);
      }

      sDrawnX[index] = drawnX * pitchFactorX;
      sDrawnY[index] = drawnY * pitchFactorY;
      if (weightedX) {
        varianceDrawnX[index] = axes.x.varianceMm4[index];
      }
      if (weightedY) {
        varianceDrawnY[index] = axes.y.varianceMm4[index];
      }
      zDrawn[index] = calibration.zScale * zMm[index] + calibration.zOffsetMm;
    }

    // M-02: calibration positivity gate. A non-positive draw is invalid and does
    // not clamp to M^2 = 1. The random consumption for the draw (groups and
    // resamplers above) was completed first, so the PRNG stream is not shifted.
    const calibrationUsable = isCalibrationDrawUsable(calibration);
    const wavelengthMm = umToMm(calibration.wavelengthUm);
    const axisX = calibrationUsable
      ? refitAxis(zDrawn, sDrawnX, weightedX ? varianceDrawnX : null, wavelengthMm)
      : invalidAxis();
    const axisY = calibrationUsable
      ? refitAxis(zDrawn, sDrawnY, weightedY ? varianceDrawnY : null, wavelengthMm)
      : invalidAxis();

    if (!axisX.valid || !axisY.valid) continue;
    w0x[validCount] = axisX.w0Mm;
    w0y[validCount] = axisY.w0Mm;
    z0x[validCount] = axisX.z0Mm;
    z0y[validCount] = axisY.z0Mm;
    m2x[validCount] = axisX.m2;
    m2y[validCount] = axisY.m2;
    // H-01: the calibration that produced this tuple travels with it.
    drawnWavelengthUm[validCount] = calibration.wavelengthUm;
    drawnZScale[validCount] = calibration.zScale;
    drawnZOffsetMm[validCount] = calibration.zOffsetMm;
    flags[validCount] = (axisX.boundary ? 1 : 0) | (axisY.boundary ? 2 : 0);
    if (axisX.boundary) boundaryCountX += 1;
    if (axisY.boundary) boundaryCountY += 1;
    validCount += 1;
  }

  const invalidCount = draws - validCount;
  const boundaryFractionX = validCount > 0 ? boundaryCountX / validCount : 0;
  const boundaryFractionY = validCount > 0 ? boundaryCountY / validCount : 0;

  // Sources (§6.2 delta D-07).
  const unquantified: string[] = [];
  const addUnquantified = (name: string): void => {
    if (!unquantified.includes(name)) unquantified.push(name);
  };
  for (const parameter of sampler.unquantified) addUnquantified(parameter);
  for (const group of groups) {
    for (const reason of group.planeReasons) {
      const source = reasonToSource[reason];
      if (source) addUnquantified(source);
    }
  }
  for (const source of input.unquantifiedSources ?? []) addUnquantified(source);

  const quantified: string[] = [];
  const addQuantified = (name: string): void => {
    if (!quantified.includes(name) && !unquantified.includes(name)) quantified.push(name);
  };
  for (const parameter of sampler.quantified) addQuantified(parameter);
  if (framesPerGroup.some((frames) => frames >= 2)) addQuantified("repeat-spread");
  if (framesPerGroup.some((frames) => frames === 1)) addQuantified("frame-noise");

  const { status, reasons } = classifyEnsembleStatus({
    draws,
    validCount,
    boundaryFractionX,
    boundaryFractionY,
    unquantified,
  });
  let uncertaintyStatus = status;
  // §4.4: a delivered POPULATION product needs five frames per group before it
  // can be called complete.
  if (
    uncertaintyStatus === "complete" &&
    input.fit.source === "delivered-population" &&
    framesPerGroup.some((frames) => frames < DELIVERED_POPULATION_COMPLETE_MIN_FRAMES)
  ) {
    uncertaintyStatus = "review";
    reasons.push("delivered-population-frames-below-five");
  }
  // C-3: under energy weights E[Q_sample] = nu_w J needs power and centroid to
  // be independent. Without that confirmation on every included group the
  // delivered population product cannot be `complete`.
  if (
    uncertaintyStatus === "complete" &&
    input.fit.source === "delivered-population" &&
    groups.some((group) => group.planeReasons.includes("energy-weights-unconfirmed"))
  ) {
    uncertaintyStatus = "review";
    reasons.push("energy-weights-unconfirmed");
  }

  const columns = { w0xMm: w0x, w0yMm: w0y, z0xMm: z0x, z0yMm: z0y, m2x, m2y } as const;
  const columnOrder = ["w0xMm", "w0yMm", "z0xMm", "z0yMm", "m2x", "m2y"] as const;
  const encoded: Record<(typeof columnOrder)[number], string> = {
    w0xMm: "",
    w0yMm: "",
    z0xMm: "",
    z0yMm: "",
    m2x: "",
    m2y: "",
  };
  // The moment digest keeps its historical coverage (six moment columns plus
  // the flags), so the value of a fixed campaign does NOT move (H-01).
  const digestBytes = new Uint8Array(columnOrder.length * validCount * 8 + validCount);
  let offset = 0;
  for (const column of columnOrder) {
    const bytes = float64Bytes(columns[column], validCount);
    encoded[column] = bytesToBase64(bytes);
    digestBytes.set(bytes, offset);
    offset += bytes.length;
  }
  const flagBytes = flags.subarray(0, validCount);
  digestBytes.set(flagBytes, offset);

  const calibrationColumns: EnsembleCalibrationColumns = {
    wavelengthUm: drawnWavelengthUm,
    zScale: drawnZScale,
    zOffsetMm: drawnZOffsetMm,
  };

  const intervalOf = (values: Float64Array, oneSidedAtOne: boolean) => {
    const sorted = values.slice(0, validCount);
    sorted.sort();
    const block = quantileBlock(sorted, validCount);
    if (!oneSidedAtOne) return { ...block, oneSided: false };
    // Boundary-truncated draws pile up on M^2 = 1, so the lower edges are
    // reported as the hard physical bound instead of a quantile (§6.2).
    return { ...block, q025: 1, q16: 1, oneSided: true };
  };
  const oneSidedX = boundaryFractionX > BOUNDARY_ONE_SIDED_FRACTION;
  const oneSidedY = boundaryFractionY > BOUNDARY_ONE_SIDED_FRACTION;

  return {
    schemaVersion: "2",
    nDraws: draws,
    validCount,
    boundaryCountX,
    boundaryCountY,
    invalidCount,
    tuples: {
      encoding: "f64le-base64",
      count: validCount,
      w0xMm: encoded.w0xMm,
      w0yMm: encoded.w0yMm,
      z0xMm: encoded.z0xMm,
      z0yMm: encoded.z0yMm,
      m2x: encoded.m2x,
      m2y: encoded.m2y,
      wavelengthUm: bytesToBase64(float64Bytes(calibrationColumns.wavelengthUm, validCount)),
      zScale: bytesToBase64(float64Bytes(calibrationColumns.zScale, validCount)),
      zOffsetMm: bytesToBase64(float64Bytes(calibrationColumns.zOffsetMm, validCount)),
      flags: bytesToBase64(flagBytes),
    },
    intervals: {
      w0x: intervalOf(w0x, false),
      w0y: intervalOf(w0y, false),
      z0x: intervalOf(z0x, false),
      z0y: intervalOf(z0y, false),
      m2x: intervalOf(m2x, oneSidedX),
      m2y: intervalOf(m2y, oneSidedY),
    },
    uncertaintyStatus,
    reasons,
    sources: { quantified, unquantified },
    prng: { name: "mulberry32-v1", seed: input.calibration.prng.seed },
    generationRecipe: MEASURED_SOURCE_ENSEMBLE_GENERATION_RECIPE_V2,
    digest: sha256Hex(digestBytes),
    calibrationDigest: sha256Hex(calibrationBytes(calibrationColumns, validCount)),
  };
}

function invalidAxis(): DrawnAxis {
  return { z0Mm: Number.NaN, w0Mm: Number.NaN, m2: Number.NaN, valid: false, boundary: false };
}

/**
 * One axis of one draw: the numerics of `fitCausticCampaign` (§5.2) plus the
 * three validity classes of §6.2. A boundary-truncated draw keeps w_0 and is
 * canonicalized to M^2 = 1 (theta follows from the bound), which is why it
 * propagates instead of being dropped.
 */
function refitAxis(
  zMm: readonly number[],
  sMm2: readonly number[],
  varianceMm4: readonly number[] | null,
  wavelengthMm: number,
): DrawnAxis {
  if (!(wavelengthMm > 0) || !Number.isFinite(wavelengthMm)) return invalidAxis();
  const weights = varianceMm4
    ? varianceMm4.map((variance) => (Number.isFinite(variance) && variance > 0 ? 1 / variance : 0))
    : null;
  // A WLS draw whose resample happened to pick one frame K times has no
  // spread and therefore no weight: that is a numerically invalid draw, not a
  // reason to silently fall back to OLS.
  if (weights && weights.some((weight) => !(weight > 0))) return invalidAxis();
  let fit;
  try {
    fit = fitQuadratic(zMm, sMm2, weights);
  } catch {
    return invalidAxis();
  }
  if (fit.rank !== 3) return invalidAxis();
  const { a, b, c } = fit;
  if (!Number.isFinite(a) || !Number.isFinite(b) || !Number.isFinite(c)) return invalidAxis();
  if (!(a > 0)) return invalidAxis();
  const waistSquared = c - (b * b) / (4 * a);
  if (!(waistSquared > 0)) return invalidAxis();
  const w0Mm = dmath.sqrt(waistSquared);
  const thetaRad = dmath.sqrt(a);
  const m2 = (Math.PI * w0Mm * thetaRad) / wavelengthMm;
  if (!Number.isFinite(m2)) return invalidAxis();
  const z0Mm = -b / (2 * a);
  if (!Number.isFinite(z0Mm)) return invalidAxis();
  if (m2 < 1) {
    // M^2 >= 1 is a hard bound; a draw below it is estimation noise across the
    // bound, so it is canonicalized to 1 (w_0 stays, theta follows from the
    // bound), flagged and propagated instead of dropped (§6.2).
    return { z0Mm, w0Mm, m2: 1, valid: true, boundary: true };
  }
  return { z0Mm, w0Mm, m2, valid: true, boundary: false };
}

export type DecodedEnsembleTuples = {
  count: number;
  w0xMm: Float64Array;
  w0yMm: Float64Array;
  z0xMm: Float64Array;
  z0yMm: Float64Array;
  m2x: Float64Array;
  m2y: Float64Array;
  /** Drawn wavelength in um; absent in a version-1 ensemble (H-01). */
  wavelengthUm?: Float64Array;
  /** Drawn z scale; absent in a version-1 ensemble (H-01). */
  zScale?: Float64Array;
  /** Drawn z offset in mm; absent in a version-1 ensemble (H-01). */
  zOffsetMm?: Float64Array;
  flags: Uint8Array;
};

/** Sextet of each ASCII code unit of the alphabet; -1 for everything else. */
const BASE64_SEXTET = (() => {
  const table = new Int8Array(128).fill(-1);
  for (let index = 0; index < BASE64_ALPHABET.length; index += 1) table[BASE64_ALPHABET.charCodeAt(index)] = index;
  return table;
})();

/** The sextet of one code unit, or the refusal every invalid character gets. */
function base64Sextet(text: string, index: number): number {
  const code = text.charCodeAt(index);
  const value = code < 128 ? BASE64_SEXTET[code] : -1;
  if (value < 0) throw new RangeError("ensemble column is not valid base64");
  return value;
}

/**
 * Decodes a stored column (or the flags) into bytes.
 *
 * Stage 5b: every validation of a measurement archive decodes all its columns
 * twice (both digests), and the recovery validator runs that on every project
 * edit. The decoding therefore reads code units through a table and turns each
 * complete group of four characters into three bytes at once, instead of
 * searching the alphabet character by character. It is the same decoding bit
 * for bit - a trailing "==" or "=" is dropped, the byte count is
 * floor(6 * length / 8), a group of four yields exactly the three bytes the
 * earlier bit accumulator emitted for it, the remaining one to three
 * characters run through that accumulator unchanged, and any character outside
 * the alphabet is refused with the same error (tests/unit/ensemble-base64.test.ts
 * holds it against the earlier loop and against `Buffer`).
 */
export function base64ToBytes(text: string): Uint8Array {
  const clean = text.endsWith("==") ? text.slice(0, -2) : text.endsWith("=") ? text.slice(0, -1) : text;
  const byteLength = Math.floor((clean.length * 6) / 8);
  const bytes = new Uint8Array(byteLength);
  const groups = clean.length >> 2;
  let at = 0;
  let index = 0;
  for (let group = 0; group < groups; group += 1, at += 4) {
    const triple =
      (base64Sextet(clean, at) << 18) |
      (base64Sextet(clean, at + 1) << 12) |
      (base64Sextet(clean, at + 2) << 6) |
      base64Sextet(clean, at + 3);
    bytes[index] = (triple >> 16) & 0xff;
    bytes[index + 1] = (triple >> 8) & 0xff;
    bytes[index + 2] = triple & 0xff;
    index += 3;
  }
  // The tail after the last complete group starts where the accumulator of the
  // earlier loop stood after every group: no pending bits.
  let accumulator = 0;
  let bits = 0;
  for (; at < clean.length; at += 1) {
    accumulator = (accumulator << 6) | base64Sextet(clean, at);
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes[index] = (accumulator >> bits) & 0xff;
      index += 1;
    }
  }
  return bytes;
}

function decodeColumn(text: string, count: number): Float64Array {
  const bytes = base64ToBytes(text);
  if (bytes.length !== count * 8) throw new RangeError("ensemble column length does not match the tuple count");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const values = new Float64Array(count);
  for (let index = 0; index < count; index += 1) values[index] = view.getFloat64(index * 8, true);
  return values;
}

/**
 * Decode the stored columns back into typed arrays (§7.2 tuple encoding).
 *
 * A version-1 ensemble has no drawn-calibration columns; the three fields are
 * then absent and the caller has to fall back to the nominal calibration
 * instead of inventing one.
 */
export function decodeEnsembleTuples(ensemble: MeasuredSourceEnsemble): DecodedEnsembleTuples {
  const count = ensemble.tuples.count;
  const flags = base64ToBytes(ensemble.tuples.flags);
  if (flags.length !== count) throw new RangeError("ensemble flag column length does not match the tuple count");
  const decoded: DecodedEnsembleTuples = {
    count,
    w0xMm: decodeColumn(ensemble.tuples.w0xMm, count),
    w0yMm: decodeColumn(ensemble.tuples.w0yMm, count),
    z0xMm: decodeColumn(ensemble.tuples.z0xMm, count),
    z0yMm: decodeColumn(ensemble.tuples.z0yMm, count),
    m2x: decodeColumn(ensemble.tuples.m2x, count),
    m2y: decodeColumn(ensemble.tuples.m2y, count),
    flags: flags.subarray(0, count),
  };
  // An EMPTY column block carries no tuple to check: the caller rejects it
  // with its own message instead of a column-length complaint.
  if (count === 0) return decoded;
  const { wavelengthUm, zScale, zOffsetMm } = ensemble.tuples;
  if (wavelengthUm !== undefined) decoded.wavelengthUm = decodeColumn(wavelengthUm, count);
  if (zScale !== undefined) decoded.zScale = decodeColumn(zScale, count);
  if (zOffsetMm !== undefined) decoded.zOffsetMm = decodeColumn(zOffsetMm, count);
  return decoded;
}

/**
 * Recompute the digest of a stored ensemble (§7.3 provenance coupling).
 *
 * The coverage is the historical one — the six moment columns and the flags —
 * so an unchanged campaign keeps its digest and every beam provenance
 * (`ensembleDigest`) stays coupled (H-01). The drawn calibration of those
 * moments is covered by `ensembleCalibrationDigestOf`.
 */
export function ensembleDigestOf(ensemble: MeasuredSourceEnsemble): string {
  const decoded = decodeEnsembleTuples(ensemble);
  const columns = [decoded.w0xMm, decoded.w0yMm, decoded.z0xMm, decoded.z0yMm, decoded.m2x, decoded.m2y];
  const bytes = new Uint8Array(columns.length * decoded.count * 8 + decoded.count);
  let offset = 0;
  for (const column of columns) {
    bytes.set(float64Bytes(column, decoded.count), offset);
    offset += decoded.count * 8;
  }
  bytes.set(decoded.flags, offset);
  return sha256Hex(bytes);
}

/**
 * Recompute the digest of the drawn-calibration block (H-01).
 *
 * A version-1 ensemble carries no such block and therefore no digest; asking
 * for it is a caller error, not a silent zero.
 */
export function ensembleCalibrationDigestOf(ensemble: MeasuredSourceEnsemble): string {
  const decoded = decodeEnsembleTuples(ensemble);
  const { wavelengthUm, zScale, zOffsetMm } = decoded;
  if (wavelengthUm === undefined || zScale === undefined || zOffsetMm === undefined) {
    throw new RangeError("the ensemble carries no drawn-calibration columns");
  }
  return sha256Hex(calibrationBytes({ wavelengthUm, zScale, zOffsetMm }, decoded.count));
}

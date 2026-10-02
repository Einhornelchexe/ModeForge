import { dmath } from "../../core/src/index.ts";
import { mulberry32, uniformOpen01 } from "../../core/src/prng.ts";
import type { LabAxisMapping } from "../../caustic/src/contracts.ts";
import {
  planBackgroundRefit,
  type BackgroundRect,
  type BackgroundNoiseEstimate,
  type BackgroundRefitMethod,
  type BackgroundRefitParameters,
} from "./background.ts";
import type { ImageCalibration, ImageDtype } from "./contracts.ts";
import { labSigmaPixels, mapCovarianceToLab, minorSigmaPixels } from "./lab-mapping.ts";
import { computeRectMoments, type ImageMoments } from "./moments.ts";
import {
  AXIS_RESOLUTION_MIN_SIGMA_PX,
  CAUSTIC_MC_MAX_TOTAL_PIXELS,
  CAUSTIC_MC_MIN_VALID,
  CAUSTIC_MC_REALIZATIONS,
  CAUSTIC_MC_SEED,
  CAUSTIC_MC_SEED_STRIDE,
  CAUSTIC_MC_TARGET_DEC_SIGMA_PX,
  CAUSTIC_RING_NULL_QUANTILE,
  CAUSTIC_ROI_K,
  CAUSTIC_ROI_MIN_PIXELS,
  CAUSTIC_ROI_NULL_QUANTILE,
  CAUSTIC_ROI_NULL_SEED_OFFSET,
  CAUSTIC_SWEEP_CONVERGENCE_QUANTILE,
  CAUSTIC_WIDTH_SCATTER_BLOCKED_PERCENT,
  CAUSTIC_WIDTH_SCATTER_REVIEW_PERCENT,
  WIDTH_RESOLUTION_INFO_SIGMA_PX,
} from "./thresholds.ts";

// Deterministic null models of the caustic measurement path (Pack-1-Plan v6
// sections 2.3, 3.1 and 3.2, and the null-model table of section 11).
//
// Two families, deliberately separate streams:
//
//   FRAME null   corrected + N(0, sigma_B^2), R = 64, seed CAUSTIC_MC_SEED +
//                r * STRIDE. Produces V_k (centroid error covariance), B_C,k
//                (covariance bias of the estimator), the per-axis width
//                scatter, v_s,j (the K = 1 variance of the fit point) and the
//                sweep convergence quantiles - ALL FROM THE SAME RUN, which is
//                what makes them one coherent noise model rather than four
//                unrelated numbers. The convergence deltas put the SAME noise
//                realization on the baseline and on the expanded window, so
//                the quantile measures window sensitivity and not two
//                independent noise draws.
//
//   ROI null     pure N(0, sigma_B^2) frames of the same size, R = 64, seed
//                CAUSTIC_MC_SEED + CAUSTIC_ROI_NULL_SEED_OFFSET + r * STRIDE.
//                Produces the family-wise component-signal threshold of the
//                ROI union and the outer-ring signal quantile of the sweep.
//                Both statistics read the SAME frames: the seeds are literal,
//                so the second pass regenerates them exactly.
//
// Noise generation is Box-Muller with a PAIR-INDEXED assignment: draw pair
// j serves pixels 2j and 2j+1, the cosine member first. This is what lets the
// ring pass skip the transcendental work of a pair whose two pixels are both
// outside the ring while consuming the identical amount of PRNG stream, so
// "the same null frames" holds by construction rather than by convention.
//
// The PRNG is mulberry32-v1 from packages/core; nothing here reads Math.random
// or a clock.
//
// BACKGROUND REFIT (release math cut, Ring-Gate D). The observation subtracts a
// background that it FITTED on its reference pixels, so the corrected frame
// carries the fit's own estimation error - a smooth offset or plane, common to
// every window - on top of the pixel noise. A pure pixel-noise null misses that
// term and, for a ring of many pixels, understates the ring-sum spread (the
// plane error grows with the ring pixel count, the pixel noise only with its
// square root). Both null families therefore take an optional
// `background: { applied, dtype }` describing the background the observation
// ACTUALLY applied (none / rect-median / robust-plane, with its reference
// rectangles; a degraded or thrown background is "none" and passes nothing).
// Each realization then draws ONE pixel-noise field, refits the background on
// that field's reference pixels with the same routine the observation used
// (planBackgroundRefit -> the fit of applyBackground), and evaluates every
// window on the jointly corrected field. A pixel that lies in a window AND in
// the reference carries the SAME noise value in both, so the correlation
// between the fit and the window is kept. A reference that is missing, cannot
// be solved or is too small makes the null UNAVAILABLE with its reason; it
// never becomes an independent extra draw and never a silently skipped
// correction.
//
// With `background` absent or "none" every code path below is the unchanged
// one, so every output for background none is bit-identical to before.
//
// Stream layouts with a refit (the no-refit layouts are as before):
//
//   ROI null   The pair-indexed stream already defines a noise value for EVERY
//              pixel of the width x height frame: pixel p is member (p & 1) of
//              pair (p >> 1). The reference pixels are simply pixels of that
//              same field, so NO extra draw exists and overlap between the
//              reference and a ring is exact by construction. Pairs that touch
//              neither a ring nor the reference are skipped as before. The fit
//              consumes the reference pixel values in ascending pixel-index
//              order. The ring sums are corrected from the fitted parameters
//              (sum over the ring of B = N b0 + bx (SX - N xm) + by (SY - N ym)
//              for the plane, N offset for the offset), so no full-frame field
//              is subtracted; the drawn component path subtracts per pixel.
//
//   Frame null The window (pooled super rectangle) is drawn first, in today's
//              pair order, pairs 0 .. ceil(P / 2) - 1 for P window cells. The
//              reference pixels OUTSIDE the window then follow on the same
//              stream in ascending full-frame pixel-index order: outside
//              reference pixel j (0-based) is member (j & 1) of pair
//              ceil(P / 2) + (j >> 1), scaled by sigma_B. A reference pixel
//              INSIDE the window reuses that window cell's noise value. The
//              plane is subtracted from every window cell (a cell centre for a
//              decimated window - exact for a plane). With decimation a window
//              cell is the mean of factor^2 pixels whose individual values are
//              not drawn, so a reference that overlaps a decimated window has
//              no defined per-pixel noise: that case is UNAVAILABLE
//              ("noise-model-reference-overlap-decimated").

export type CleanProfileModel = {
  centreXPx: number;
  centreYPx: number;
  covXxPx2: number;
  covYyPx2: number;
  covXyPx2: number;
};

/** Build the Gaussian-equivalent profile matching the measured base moments. */
export function cleanProfileModel(baseMoments: ImageMoments, baseRect: BackgroundRect): CleanProfileModel | null {
  if (
    !baseMoments.valid ||
    baseMoments.centroidXPx === null ||
    baseMoments.centroidYPx === null ||
    baseMoments.covXxPx2 === null ||
    baseMoments.covYyPx2 === null ||
    baseMoments.covXyPx2 === null
  ) {
    return null;
  }
  const measuredXx = baseMoments.covXxPx2;
  const measuredYy = baseMoments.covYyPx2;
  const measuredXy = baseMoments.covXyPx2;
  const centreX = baseMoments.centroidXPx;
  const centreY = baseMoments.centroidYPx;
  const usable = (xx: number, yy: number, xy: number): boolean =>
    xx > 0 && yy > 0 && xx * yy - xy * xy > 0 && Number.isFinite(xx * yy - xy * xy);
  if (!usable(measuredXx, measuredYy, measuredXy)) return null;

  let xx = measuredXx;
  let yy = measuredYy;
  let xy = measuredXy;
  for (let step = 0; step < 3; step += 1) {
    const moments = computeRectMoments(sampleCleanProfile(baseRect, {
      centreXPx: centreX,
      centreYPx: centreY,
      covXxPx2: xx,
      covYyPx2: yy,
      covXyPx2: xy,
    }), { x0: 0, y0: 0, width: baseRect.width, height: baseRect.height });
    if (!moments.valid || moments.covXxPx2 === null || moments.covYyPx2 === null || moments.covXyPx2 === null) return null;
    xx += measuredXx - moments.covXxPx2;
    yy += measuredYy - moments.covYyPx2;
    xy += measuredXy - moments.covXyPx2;
    if (!usable(xx, yy, xy)) return null;
  }
  return { centreXPx: centreX, centreYPx: centreY, covXxPx2: xx, covYyPx2: yy, covXyPx2: xy };
}

/** Sample a unit-peak Gaussian clean profile at the absolute pixel centres. */
export function sampleCleanProfile(
  rect: BackgroundRect,
  model: CleanProfileModel,
): { values: Float64Array; width: number; height: number } {
  const { centreXPx, centreYPx, covXxPx2, covYyPx2, covXyPx2 } = model;
  const determinant = covXxPx2 * covYyPx2 - covXyPx2 * covXyPx2;
  const values = new Float64Array(rect.width * rect.height);
  for (let y = 0; y < rect.height; y += 1) {
    const dy = rect.y0 + y - centreYPx;
    for (let x = 0; x < rect.width; x += 1) {
      const dx = rect.x0 + x - centreXPx;
      const quadratic = (dx * dx * covYyPx2 - 2 * dx * dy * covXyPx2 + dy * dy * covXxPx2) / determinant;
      values[y * rect.width + x] = dmath.exp(-0.5 * quadratic);
    }
  }
  return { values, width: rect.width, height: rect.height };
}

/** Predict the second-moment width change of the fitted clean profile. */
export function expectedProfileWidthChange(input: {
  baseMoments: ImageMoments;
  baseRect: BackgroundRect;
  outerRect: BackgroundRect;
  calibration: ImageCalibration;
  mapping: LabAxisMapping;
}): { dxMm2: number; dyMm2: number } | null {
  const { baseMoments, baseRect, outerRect, calibration, mapping } = input;
  if (
    baseRect.x0 < outerRect.x0 ||
    baseRect.y0 < outerRect.y0 ||
    baseRect.x0 + baseRect.width > outerRect.x0 + outerRect.width ||
    baseRect.y0 + baseRect.height > outerRect.y0 + outerRect.height
  ) {
    return null;
  }
  const model = cleanProfileModel(baseMoments, baseRect);
  if (model === null) return null;

  const outerFrame = sampleCleanProfile(outerRect, model);
  const relativeBase: BackgroundRect = {
    x0: baseRect.x0 - outerRect.x0,
    y0: baseRect.y0 - outerRect.y0,
    width: baseRect.width,
    height: baseRect.height,
  };
  const measure = (rect: BackgroundRect): { sx: number; sy: number } | null => {
    const moments = computeRectMoments(outerFrame, rect);
    if (
      !moments.valid ||
      moments.centroidXPx === null ||
      moments.centroidYPx === null ||
      moments.covXxPx2 === null ||
      moments.covYyPx2 === null ||
      moments.covXyPx2 === null
    ) {
      return null;
    }
    const lab = mapCovarianceToLab(
      {
        centroidXPx: moments.centroidXPx,
        centroidYPx: moments.centroidYPx,
        covXxPx2: moments.covXxPx2,
        covYyPx2: moments.covYyPx2,
        covXyPx2: moments.covXyPx2,
      },
      calibration,
      mapping,
    );
    return { sx: 4 * lab.covXxMm2, sy: 4 * lab.covYyMm2 };
  };
  const inner = measure(relativeBase);
  const outer = measure({ x0: 0, y0: 0, width: outerRect.width, height: outerRect.height });
  if (inner === null || outer === null) return null;
  const dxMm2 = outer.sx - inner.sx;
  const dyMm2 = outer.sy - inner.sy;
  if (!Number.isFinite(dxMm2) || !Number.isFinite(dyMm2)) return null;
  return { dxMm2, dyMm2 };
}

export type CausticScaleSource = BackgroundNoiseEstimate["scaleSource"];

/** A measured robust noise scale; `floor`/`zero` are not measurements. */
export function noiseScaleIsMeasured(scaleSource: CausticScaleSource, sigmaBCounts: number): boolean {
  return (scaleSource === "mad" || scaleSource === "iqr") && Number.isFinite(sigmaBCounts) && sigmaBCounts > 0;
}

/**
 * The background the observation actually applied, for the null models' refit.
 * `applied` is "none" (or absent) for no background, a degraded background and
 * a background that threw; `dtype` is the dtype the background stage saw.
 * `referencePixels`, when provided, is the observation's working field after
 * radiometry and before background correction, in the full-frame geometry.
 * The null refits on exactly the observation's finite reference set: NaN
 * reference pixels are excluded, and the resulting mask is fixed for all draws.
 */
export type NullModelBackground = {
  applied: BackgroundRefitMethod;
  dtype: ImageDtype;
  referencePixels?: ArrayLike<number>;
};

// Subtracts the fitted background from a noise value at pixel (x, y). The
// expression is the one of subtractRobustPlaneField, so a per-pixel subtraction
// here is bit-identical to a refitBackgroundOnField field.
function backgroundAt(parameters: BackgroundRefitParameters, x: number, y: number): number {
  if (parameters.kind === "offset") return parameters.offsetCounts;
  return (
    parameters.b0Counts +
    parameters.bxCountsPerPx * (x - parameters.xMeanPx) +
    parameters.byCountsPerPx * (y - parameters.yMeanPx)
  );
}

// --- quantiles -------------------------------------------------------------

/**
 * Nearest-rank quantile of an ascending sample: index ceil(p * n) - 1. At
 * n = 64 the 0.99 quantile IS the maximum, which is the intended family-wise
 * reading of the ROI and ring nulls.
 */
export function nearestRankQuantile(ascending: readonly number[], p: number): number {
  const n = ascending.length;
  if (n === 0) return Number.NaN;
  const rank = Math.ceil(p * n);
  const index = Math.min(n - 1, Math.max(0, rank - 1));
  return ascending[index];
}

// --- gaussian truncation diagnostic ---------------------------------------

const LOG_GAMMA_HALF = 0.5723649429247001; // ln(sqrt(pi))

// Regularized lower incomplete gamma P(1/2, t) = erf(sqrt(t)); series below
// t = 1.5, continued fraction above (the classical split at a + 1).
function regularizedGammaHalf(t: number): number {
  if (!(t > 0)) return 0;
  const prefactor = dmath.exp(-t + 0.5 * dmath.log(t) - LOG_GAMMA_HALF);
  if (t < 1.5) {
    let ap = 0.5;
    let del = 1 / 0.5;
    let sum = del;
    for (let n = 0; n < 400; n += 1) {
      ap += 1;
      del *= t / ap;
      sum += del;
      if (Math.abs(del) < Math.abs(sum) * 1e-17) break;
    }
    return sum * prefactor;
  }
  const tiny = 1e-300;
  let b = t + 0.5;
  let c = 1 / tiny;
  let d = 1 / b;
  let h = d;
  for (let i = 1; i < 400; i += 1) {
    const an = -i * (i - 0.5);
    b += 2;
    d = an * d + b;
    if (Math.abs(d) < tiny) d = tiny;
    c = b + an / c;
    if (Math.abs(c) < tiny) c = tiny;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < 1e-17) break;
  }
  return 1 - prefactor * h;
}

/** Gauss error function, accurate to a few ulp over the range used here. */
export function erf(x: number): number {
  if (!Number.isFinite(x)) return Number.isNaN(x) ? Number.NaN : Math.sign(x);
  const p = regularizedGammaHalf(x * x);
  return x >= 0 ? p : -p;
}

/**
 * Gaussian-equivalent second-moment bias of a rectangular window whose half
 * edge is `coverageSigma` times the beam sigma, in percent and signed
 * (Pack-1-Plan v6 section 2.3, oracle O-2.3c):
 *
 *   bias = -100 * 2 k phi(k) / erf(k / sqrt 2)
 *
 * Pinned values: k = 4 -> -0.1071 %, k = 3 -> -2.6663 %, k = 2.5 -> -8.8744 %.
 * This is a DIAGNOSTIC bound, never a correction: the caustic path reports it
 * per plane and lets the coverage gates decide, because the bias is z
 * dependent and correcting it would smuggle a Gaussian assumption into a
 * profile-agnostic measurement.
 */
export function truncationBoundPercent(coverageSigma: number): number {
  if (!Number.isFinite(coverageSigma) || coverageSigma <= 0) return Number.NaN;
  const phi = dmath.exp(-(coverageSigma * coverageSigma) / 2) / dmath.sqrt(2 * Math.PI);
  const mass = erf(coverageSigma / Math.SQRT2);
  if (!(mass > 0)) return Number.NaN;
  return (-100 * 2 * coverageSigma * phi) / mass;
}

// --- noise stream ----------------------------------------------------------

/** Shared scratch for Box-Muller sine and cosine: safe because non-recursive and JavaScript is single-threaded per realm. */
const NOISE_TRIG_SCRATCH = new Float64Array(2);

/**
 * Pair-indexed Box-Muller stream over mulberry32-v1. `pair()` returns the two
 * standard normal members of the next pair; `skipPair()` consumes the same two
 * uint32 draws without the transform.
 */
export function createNoisePairStream(seed: number): {
  pair: (out: [number, number]) => void;
  skipPair: () => void;
} {
  const next = mulberry32(seed);
  return {
    pair: (out: [number, number]): void => {
      // uniformOpen01 is strictly inside (0, 1), so 1 - u is never 0 and the
      // logarithm below is always finite.
      const u1 = 1 - uniformOpen01(next);
      const u2 = uniformOpen01(next);
      const radius = dmath.sqrt(-2 * dmath.log(u1));
      const angle = 2 * Math.PI * u2;
      dmath.sincos(angle, NOISE_TRIG_SCRATCH);
      // Re-entrancy guard: read both scratch members into locals BEFORE the
      // first write to the caller-owned `out`. A caller whose index-0 setter
      // re-enters pair() on this stream would otherwise see the nested call's
      // scratch values under the outer pair. Bit results for ordinary
      // (non-re-entrant) callers are unchanged.
      const sine = NOISE_TRIG_SCRATCH[0]!;
      const cosine = NOISE_TRIG_SCRATCH[1]!;
      out[0] = radius * cosine;
      out[1] = radius * sine;
    },
    skipPair: (): void => {
      next();
      next();
    },
  };
}

// --- decimation ------------------------------------------------------------

/**
 * Power-of-two decimation factor of the frame null (Pack-1-Plan v6
 * section 2.3). Engages only when the SMALLEST sigma of the frame exceeds
 * CAUSTIC_MC_TARGET_DEC_SIGMA_PX, and then takes the largest power of two that
 * keeps the decimated smallest sigma at or above the target - the guard is
 * built into the floor rather than bolted on afterwards.
 */
export function causticDecimationFactor(sigmaMinPx: number): number {
  if (!Number.isFinite(sigmaMinPx) || !(sigmaMinPx > CAUSTIC_MC_TARGET_DEC_SIGMA_PX)) return 1;
  // Step selection is EXACT by plan §3: dmath.floorLog2 differs on purpose from
  // the former native Math.floor(Math.log2(x)) template, which rounded at the
  // boundary (e.g. ratio 255.99999999999994: exact floor = 7 -> factor 128,
  // native gave 8 -> 256). The power-of-two step must not depend on native
  // rounding.
  const exponent = dmath.floorLog2(sigmaMinPx / CAUSTIC_MC_TARGET_DEC_SIGMA_PX);
  if (!Number.isFinite(exponent) || exponent <= 0) return 1;
  return dmath.pow2(Math.min(exponent, 12));
}

type PooledFrame = {
  values: Float64Array;
  width: number;
  height: number;
  factor: number;
  originX: number;
  originY: number;
};

/**
 * Block-mean pooling of a rectangle by an integer factor. Trailing columns and
 * rows that do not fill a whole cell are dropped, so every pooled cell is the
 * mean of exactly factor^2 source pixels and the noise scale of the pooled
 * frame is sigma_B / factor exactly.
 */
function poolRect(
  source: { values: Float64Array | number[]; width: number },
  rect: BackgroundRect,
  factor: number,
): PooledFrame {
  if (factor === 1) {
    const values = new Float64Array(rect.width * rect.height);
    for (let y = 0; y < rect.height; y += 1) {
      const row = (rect.y0 + y) * source.width + rect.x0;
      const outRow = y * rect.width;
      for (let x = 0; x < rect.width; x += 1) values[outRow + x] = source.values[row + x];
    }
    return { values, width: rect.width, height: rect.height, factor, originX: rect.x0, originY: rect.y0 };
  }
  const width = Math.floor(rect.width / factor);
  const height = Math.floor(rect.height / factor);
  const values = new Float64Array(Math.max(1, width) * Math.max(1, height));
  const inverse = 1 / (factor * factor);
  for (let cy = 0; cy < height; cy += 1) {
    for (let cx = 0; cx < width; cx += 1) {
      let sum = 0;
      let nonFinite = false;
      for (let dy = 0; dy < factor; dy += 1) {
        const row = (rect.y0 + cy * factor + dy) * source.width + rect.x0 + cx * factor;
        for (let dx = 0; dx < factor; dx += 1) {
          const value = source.values[row + dx];
          if (!Number.isFinite(value)) {
            nonFinite = true;
          } else {
            sum += value;
          }
        }
      }
      // A cell containing a non-finite source pixel stays non-finite: the
      // moment engine skips it, exactly as it skips the source pixel.
      values[cy * width + cx] = nonFinite ? Number.NaN : sum * inverse;
    }
  }
  return { values, width, height, factor, originX: rect.x0, originY: rect.y0 };
}

/** Map a full-resolution rect into the pooled grid, clamped to it. */
function pooledRect(pooled: PooledFrame, rect: BackgroundRect): BackgroundRect | null {
  const factor = pooled.factor;
  const x0 = Math.round((rect.x0 - pooled.originX) / factor);
  const y0 = Math.round((rect.y0 - pooled.originY) / factor);
  const x1 = Math.round((rect.x0 + rect.width - pooled.originX) / factor) - 1;
  const y1 = Math.round((rect.y0 + rect.height - pooled.originY) / factor) - 1;
  const cx0 = Math.max(0, Math.min(pooled.width - 1, x0));
  const cy0 = Math.max(0, Math.min(pooled.height - 1, y0));
  const cx1 = Math.max(0, Math.min(pooled.width - 1, x1));
  const cy1 = Math.max(0, Math.min(pooled.height - 1, y1));
  const width = cx1 - cx0 + 1;
  const height = cy1 - cy0 + 1;
  // A window that pools down to a single row or column carries no covariance.
  if (width < 2 || height < 2) return null;
  return { x0: cx0, y0: cy0, width, height };
}

// --- frame null ------------------------------------------------------------

export type FrameNullExpansion = {
  label: string;
  sizeFactor: number;
  rect: BackgroundRect;
};

export type FrameNullConvergenceQuantile = {
  label: string;
  expansion: number;
  nullQ95Mm2X: number;
  nullQ95Mm2Y: number;
  available: boolean;
};

/**
 * M-01: the paired width-change residual of a window pair (base -> outer),
 * from the SAME jointly refitted noise draws the frame null runs on.
 *
 * Per draw and laboratory axis j, on G0 plus that draw's noise and
 * background-refit error: r_j = s_j(outer) - s_j(base) - E_j(M_B), where
 * E_j is the clean-profile width-change prediction recomputed for that draw.
 * The scale for each axis is the RMS of its residuals (not centred), and the
 * decision quantity is Z = max_j |r_j| / scale_j. `zQ95` is the nearest-rank
 * 0.95 quantile of Z.
 */
export type PairedWidthNull = {
  available: boolean;
  reason: string | null;
  validRealizations: number;
  scaleMm2X: number;
  scaleMm2Y: number;
  zQ95: number;
};

export type FrameNullModel = {
  available: boolean;
  reasons: string[];
  sigmaBCounts: number;
  scaleSource: CausticScaleSource;
  realizations: number;
  validRealizations: number;
  decimationFactor: number;
  seed: number;
  /** V_k = Cov_r(mu_hat), laboratory millimetres squared, as [Vxx, Vyy, Vxy]. */
  centroidErrorCovMm2: [number, number, number];
  /** B_C,k = mean_r(C_hat) - C_hat, laboratory millimetres squared. */
  covBiasMm2: [number, number, number];
  widthScatterPercentX: number;
  widthScatterPercentY: number;
  /** v_s,j = Var_r(s_j), s_j = 4 C_jj, in millimetres to the fourth. */
  sVarianceMm4X: number;
  sVarianceMm4Y: number;
  convergence: FrameNullConvergenceQuantile[];
  /** Present only when a paired window was asked for (see PairedWidthNull). */
  pairedNearRing?: PairedWidthNull;
};

function unavailablePairedWidth(reason: string): PairedWidthNull {
  return {
    available: false,
    reason,
    validRealizations: 0,
    scaleMm2X: Number.NaN,
    scaleMm2Y: Number.NaN,
    zQ95: Number.NaN,
  };
}

type FrameRefit = {
  plan: Extract<ReturnType<typeof planBackgroundRefit>, { ok: true }>;
  /** Per reference pixel: the window cell that holds its noise value, or -1 when it lies outside the window. */
  windowIndex: Int32Array;
  values: Float64Array;
  /** Raw noise of every window cell; only kept when some reference pixel lies inside the window. */
  windowNoise: Float64Array | null;
};

export function unavailableFrameNull(
  sigmaBCounts: number,
  scaleSource: CausticScaleSource,
  reasons: string[],
): FrameNullModel {
  return {
    available: false,
    reasons,
    sigmaBCounts,
    scaleSource,
    realizations: 0,
    validRealizations: 0,
    decimationFactor: 1,
    seed: CAUSTIC_MC_SEED,
    centroidErrorCovMm2: [0, 0, 0],
    covBiasMm2: [0, 0, 0],
    widthScatterPercentX: Number.NaN,
    widthScatterPercentY: Number.NaN,
    sVarianceMm4X: Number.NaN,
    sVarianceMm4Y: Number.NaN,
    convergence: [],
  };
}

function sampleVariance(values: readonly number[]): number {
  const n = values.length;
  if (n < 2) return Number.NaN;
  let sum = 0;
  for (const value of values) sum += value;
  const mean = sum / n;
  let squared = 0;
  for (const value of values) squared += (value - mean) * (value - mean);
  return squared / (n - 1);
}

function sampleCovariance(left: readonly number[], right: readonly number[]): number {
  const n = left.length;
  if (n < 2 || right.length !== n) return Number.NaN;
  let sumLeft = 0;
  let sumRight = 0;
  for (let index = 0; index < n; index += 1) {
    sumLeft += left[index];
    sumRight += right[index];
  }
  const meanLeft = sumLeft / n;
  const meanRight = sumRight / n;
  let product = 0;
  for (let index = 0; index < n; index += 1) product += (left[index] - meanLeft) * (right[index] - meanRight);
  return product / (n - 1);
}

function mean(values: readonly number[]): number {
  if (values.length === 0) return Number.NaN;
  let sum = 0;
  for (const value of values) sum += value;
  return sum / values.length;
}

type LabSample = {
  centroidX: number;
  centroidY: number;
  covXx: number;
  covYy: number;
  covXy: number;
};

function labSampleOf(
  moments: ImageMoments,
  calibration: ImageCalibration,
  mapping: LabAxisMapping,
): LabSample | null {
  if (
    !moments.valid ||
    moments.centroidXPx === null ||
    moments.centroidYPx === null ||
    moments.covXxPx2 === null ||
    moments.covYyPx2 === null ||
    moments.covXyPx2 === null
  ) {
    return null;
  }
  const lab = mapCovarianceToLab(
    {
      centroidXPx: moments.centroidXPx,
      centroidYPx: moments.centroidYPx,
      covXxPx2: moments.covXxPx2,
      covYyPx2: moments.covYyPx2,
      covXyPx2: moments.covXyPx2,
    },
    calibration,
    mapping,
  );
  if (!(lab.covXxMm2 > 0) || !(lab.covYyMm2 > 0)) return null;
  return {
    centroidX: lab.centroidXmm,
    centroidY: lab.centroidYmm,
    covXx: lab.covXxMm2,
    covYy: lab.covYyMm2,
    covXy: lab.covXyMm2,
  };
}

/**
 * Frame noise null of Pack-1-Plan v6 section 2.3. One deterministic run
 * supplies every noise quantity the plane and the sweep need.
 */
export function buildFrameNullModel(input: {
  corrected: { values: Float64Array | number[]; width: number; height: number };
  baseRect: BackgroundRect;
  expansions?: FrameNullExpansion[];
  sigmaBCounts: number;
  scaleSource: CausticScaleSource;
  calibration: ImageCalibration;
  mapping: LabAxisMapping;
  /** Smallest sigma of the frame in pixels; drives the decimation factor. */
  sigmaMinPx: number;
  /**
   * The background the observation actually applied. Absent or "none": the
   * unchanged pure-noise null. Otherwise every realization refits it (see the
   * header comment for the stream layout).
   */
  background?: NullModelBackground;
  /**
   * M-01: the outer window (ring A's 1.2x window) whose width change against
   * the base window is to be paired with the same draws. It has to lie inside
   * the bounding box of the base window and the expansions - the null never
   * grows its buffer for it, which keeps every other output unchanged.
   */
  pairedWindow?: BackgroundRect;
  realizations?: number;
  seed?: number;
  seedStride?: number;
}): FrameNullModel {
  const {
    corrected,
    baseRect,
    sigmaBCounts,
    scaleSource,
    calibration,
    mapping,
    sigmaMinPx,
    background,
    pairedWindow,
  } = input;
  const expansions = input.expansions ?? [];
  const realizations = input.realizations ?? CAUSTIC_MC_REALIZATIONS;
  const seed = input.seed ?? CAUSTIC_MC_SEED;
  const seedStride = input.seedStride ?? CAUSTIC_MC_SEED_STRIDE;

  if (!noiseScaleIsMeasured(scaleSource, sigmaBCounts)) {
    return unavailableFrameNull(sigmaBCounts, scaleSource, ["noise-model-unavailable"]);
  }

  // The null must cover every window it is asked about, so it runs on the
  // bounding box of the baseline and all expansions and then evaluates each
  // window inside the SAME noisy buffer.
  let superX0 = baseRect.x0;
  let superY0 = baseRect.y0;
  let superX1 = baseRect.x0 + baseRect.width - 1;
  let superY1 = baseRect.y0 + baseRect.height - 1;
  for (const expansion of expansions) {
    superX0 = Math.min(superX0, expansion.rect.x0);
    superY0 = Math.min(superY0, expansion.rect.y0);
    superX1 = Math.max(superX1, expansion.rect.x0 + expansion.rect.width - 1);
    superY1 = Math.max(superY1, expansion.rect.y0 + expansion.rect.height - 1);
  }
  const superRect: BackgroundRect = {
    x0: superX0,
    y0: superY0,
    width: superX1 - superX0 + 1,
    height: superY1 - superY0 + 1,
  };

  const factor = causticDecimationFactor(sigmaMinPx);
  const pooled = poolRect(corrected, superRect, factor);
  if (pooled.width < 2 || pooled.height < 2) {
    return unavailableFrameNull(sigmaBCounts, scaleSource, ["noise-model-window-too-small"]);
  }

  // R-1 runtime budget: the decimation stays what the beam sigma decided, and
  // the REALIZATION COUNT is what gives way. Below the valid floor the null is
  // not formed at all rather than running for minutes.
  const budgetedRealizations = Math.min(
    realizations,
    Math.floor(CAUSTIC_MC_MAX_TOTAL_PIXELS / Math.max(1, pooled.values.length)),
  );
  if (budgetedRealizations < Math.min(CAUSTIC_MC_MIN_VALID, realizations)) {
    const overBudget = unavailableFrameNull(sigmaBCounts, scaleSource, ["noise-model-budget"]);
    overBudget.decimationFactor = factor;
    return overBudget;
  }
  const pooledBase = pooledRect(pooled, baseRect);
  if (pooledBase === null) {
    return unavailableFrameNull(sigmaBCounts, scaleSource, ["noise-model-window-too-small"]);
  }
  const pooledCalibration: ImageCalibration = {
    pixelPitchUmX: calibration.pixelPitchUmX * factor,
    pixelPitchUmY: calibration.pixelPitchUmY * factor,
  };
  const sigmaPooled = sigmaBCounts / factor;

  // Noise-free reference IN THE POOLED GEOMETRY. Taking the bias against this
  // reference (and not against the full-resolution moment) is what makes
  // B_C,k the noise bias alone: the pooling term cancels between the mean of
  // the realizations and the reference.
  const referenceMoments = computeRectMoments(
    { values: pooled.values, width: pooled.width, height: pooled.height },
    pooledBase,
  );
  const reference = labSampleOf(referenceMoments, pooledCalibration, mapping);
  if (reference === null) {
    return unavailableFrameNull(sigmaBCounts, scaleSource, ["noise-model-baseline-invalid"]);
  }

  const pooledExpansions = expansions
    .map((expansion) => ({ expansion, rect: pooledRect(pooled, expansion.rect) }))
    .filter((entry): entry is { expansion: FrameNullExpansion; rect: BackgroundRect } => entry.rect !== null);

  // Paired window (M-01): the null's signal is a clean Gaussian-equivalent
  // profile determined only by the base moments, normalized to the base-window
  // signal. Each draw adds the same noise and fitted-background error as the
  // frame null; the residual therefore includes the prediction's own model
  // error instead of being centred on the observed frame's halo.
  let pairedRectPooled: BackgroundRect | null = null;
  let pairedProfile: Float64Array | null = null;
  let pairedUnavailable: string | null = null;
  if (pairedWindow !== undefined) {
    const insideBox =
      pairedWindow.x0 >= superRect.x0 &&
      pairedWindow.y0 >= superRect.y0 &&
      pairedWindow.x0 + pairedWindow.width <= superRect.x0 + superRect.width &&
      pairedWindow.y0 + pairedWindow.height <= superRect.y0 + superRect.height;
    pairedRectPooled = insideBox ? pooledRect(pooled, pairedWindow) : null;
    if (pairedRectPooled === null) {
      pairedUnavailable = insideBox ? "paired-window-too-small" : "paired-window-outside-null-buffer";
    } else {
      const model = cleanProfileModel(referenceMoments, pooledBase);
      if (model === null) {
        pairedUnavailable = "paired-profile-unavailable";
      } else {
        try {
          const clean = sampleCleanProfile({ x0: 0, y0: 0, width: pooled.width, height: pooled.height }, model);
          let cleanBaseSum = 0;
          let signalBaseSum = 0;
          for (let y = 0; y < pooledBase.height; y += 1) {
            const row = (pooledBase.y0 + y) * pooled.width + pooledBase.x0;
            for (let x = 0; x < pooledBase.width; x += 1) {
              const signalValue = pooled.values[row + x];
              if (Number.isFinite(signalValue)) {
                cleanBaseSum += clean.values[row + x];
                signalBaseSum += signalValue;
              }
            }
          }
          if (!(cleanBaseSum > 0) || !Number.isFinite(cleanBaseSum) || !(signalBaseSum > 0) || !Number.isFinite(signalBaseSum)) {
            pairedUnavailable = "paired-profile-unavailable";
          } else {
            const scale = signalBaseSum / cleanBaseSum;
            if (!(scale > 0) || !Number.isFinite(scale)) {
              pairedUnavailable = "paired-profile-unavailable";
            } else {
              pairedProfile = clean.values;
              for (let index = 0; index < pairedProfile.length; index += 1) pairedProfile[index] *= scale;
            }
          }
        } catch {
          pairedUnavailable = "paired-profile-unavailable";
        }
      }
    }
  }
  const pairedResidualX: number[] = [];
  const pairedResidualY: number[] = [];

  const centroidX: number[] = [];
  const centroidY: number[] = [];
  const covXx: number[] = [];
  const covYy: number[] = [];
  const covXy: number[] = [];
  const widthX: number[] = [];
  const widthY: number[] = [];
  const sX: number[] = [];
  const sY: number[] = [];
  const deltaX = new Map<string, number[]>();
  const deltaY = new Map<string, number[]>();
  for (const entry of pooledExpansions) {
    deltaX.set(entry.expansion.label, []);
    deltaY.set(entry.expansion.label, []);
  }

  const scratch = new Float64Array(pooled.values.length);
  const pixelCount = scratch.length;
  const out: [number, number] = [0, 0];

  // Background refit (see the header comment). Resolved once: the reference
  // pixels, which of them lie inside the window, and the reason the null is
  // unavailable when the reference cannot support the applied method.
  let refit: FrameRefit | null = null;
  if (background !== undefined && background.applied.method !== "none") {
    const plan = planBackgroundRefit(corrected.width, corrected.height, background.applied, background.dtype, background.referencePixels);
    if (!plan.ok) {
      const model = unavailableFrameNull(sigmaBCounts, scaleSource, [`noise-model-${plan.reason}`]);
      model.decimationFactor = factor;
      return model;
    }
    const referenceCount = plan.referenceIndices.length;
    const windowIndex = new Int32Array(referenceCount);
    let insideCount = 0;
    for (let k = 0; k < referenceCount; k += 1) {
      const pixel = plan.referenceIndices[k];
      const x = pixel % corrected.width;
      const y = Math.floor(pixel / corrected.width);
      const inside = x >= superRect.x0 && x < superRect.x0 + superRect.width && y >= superRect.y0 && y < superRect.y0 + superRect.height;
      if (inside) {
        windowIndex[k] = (y - superRect.y0) * pooled.width + (x - superRect.x0);
        insideCount += 1;
      } else {
        windowIndex[k] = -1;
      }
    }
    if (factor > 1 && insideCount > 0) {
      // A decimated window cell is a block mean whose member pixels are not
      // drawn individually, so the reference pixels inside it have no defined
      // noise value. No independent stand-in draw is made.
      const model = unavailableFrameNull(sigmaBCounts, scaleSource, ["noise-model-reference-overlap-decimated"]);
      model.decimationFactor = factor;
      return model;
    }
    refit = {
      plan,
      windowIndex,
      values: new Float64Array(referenceCount),
      windowNoise: insideCount > 0 ? new Float64Array(pixelCount) : null,
    };
  }

  for (let r = 0; r < budgetedRealizations; r += 1) {
    const stream = createNoisePairStream((seed + Math.imul(r, seedStride)) >>> 0);
    if (refit === null) {
      for (let index = 0; index < pixelCount; index += 2) {
        stream.pair(out);
        scratch[index] = pooled.values[index] + sigmaPooled * out[0];
        if (index + 1 < pixelCount) scratch[index + 1] = pooled.values[index + 1] + sigmaPooled * out[1];
      }
    } else {
      // Window cells first, in today's pair order; the noise of a cell that is
      // also a reference pixel is kept for the fit.
      const windowNoise = refit.windowNoise;
      for (let index = 0; index < pixelCount; index += 2) {
        stream.pair(out);
        const noiseA = sigmaPooled * out[0];
        scratch[index] = pooled.values[index] + noiseA;
        if (windowNoise !== null) windowNoise[index] = noiseA;
        if (index + 1 < pixelCount) {
          const noiseB = sigmaPooled * out[1];
          scratch[index + 1] = pooled.values[index + 1] + noiseB;
          if (windowNoise !== null) windowNoise[index + 1] = noiseB;
        }
      }
      // Reference pixels: inside the window they reuse the window value,
      // outside they continue the stream in ascending pixel-index order.
      let outside = 0;
      for (let k = 0; k < refit.values.length; k += 1) {
        const cell = refit.windowIndex[k];
        if (cell >= 0) {
          refit.values[k] = (windowNoise as Float64Array)[cell];
        } else {
          if ((outside & 1) === 0) stream.pair(out);
          refit.values[k] = sigmaBCounts * out[outside & 1];
          outside += 1;
        }
      }
      const fitted = refit.plan.fit(refit.values);
      if (!fitted.ok) {
        const model = unavailableFrameNull(sigmaBCounts, scaleSource, [`noise-model-${fitted.reason}`]);
        model.decimationFactor = factor;
        return model;
      }
      // Subtract the fitted background from every window cell. A plane is
      // linear, so at a decimated cell its block mean is its value at the cell
      // centre (factor 1: the pixel itself).
      const parameters = fitted.parameters;
      const halfCell = (factor - 1) / 2;
      for (let cy = 0; cy < pooled.height; cy += 1) {
        const yCentre = pooled.originY + cy * factor + halfCell;
        const rowStart = cy * pooled.width;
        for (let cx = 0; cx < pooled.width; cx += 1) {
          scratch[rowStart + cx] -= backgroundAt(parameters, pooled.originX + cx * factor + halfCell, yCentre);
        }
      }
    }
    const view = { values: scratch, width: pooled.width, height: pooled.height };
    let baseSample: LabSample | null;
    try {
      baseSample = labSampleOf(computeRectMoments(view, pooledBase), pooledCalibration, mapping);
    } catch {
      baseSample = null;
    }
    if (baseSample === null) continue;
    centroidX.push(baseSample.centroidX);
    centroidY.push(baseSample.centroidY);
    covXx.push(baseSample.covXx);
    covYy.push(baseSample.covYy);
    covXy.push(baseSample.covXy);
    widthX.push(2 * dmath.sqrt(baseSample.covXx));
    widthY.push(2 * dmath.sqrt(baseSample.covYy));
    const baseSx = 4 * baseSample.covXx;
    const baseSy = 4 * baseSample.covYy;
    sX.push(baseSx);
    sY.push(baseSy);

    for (const entry of pooledExpansions) {
      let expandedSample: LabSample | null;
      try {
        expandedSample = labSampleOf(computeRectMoments(view, entry.rect), pooledCalibration, mapping);
      } catch {
        expandedSample = null;
      }
      if (expandedSample === null) continue;
      // The SAME realization on both windows: the difference measures window
      // sensitivity, not two independent noise draws.
      deltaX.get(entry.expansion.label)?.push(Math.abs(4 * expandedSample.covXx - baseSx));
      deltaY.get(entry.expansion.label)?.push(Math.abs(4 * expandedSample.covYy - baseSy));
    }

    if (pairedRectPooled !== null && pairedProfile !== null) {
      // Build the paired clean-profile null in a separate buffer: the SAME
      // realization's noise and background-refit error are added to G0, while
      // the main frame-null scratch remains untouched. Re-run the complete
      // clean-profile width prediction for this draw, so its model error is
      // part of the paired residual rather than removed by centring.
      const pairedField = new Float64Array(pixelCount);
      for (let index = 0; index < pixelCount; index += 1) {
        pairedField[index] = pairedProfile[index] + (scratch[index] - pooled.values[index]);
      }
      const pairedView = { values: pairedField, width: pooled.width, height: pooled.height };
      let pairedBaseMoments: ImageMoments;
      let pairedBaseSample: LabSample | null;
      let pairedOuterSample: LabSample | null;
      let predictedChange: { dxMm2: number; dyMm2: number } | null;
      try {
        pairedBaseMoments = computeRectMoments(pairedView, pooledBase);
        pairedBaseSample = labSampleOf(pairedBaseMoments, pooledCalibration, mapping);
        pairedOuterSample = labSampleOf(computeRectMoments(pairedView, pairedRectPooled), pooledCalibration, mapping);
        predictedChange = pairedBaseSample === null
          ? null
          : expectedProfileWidthChange({
              baseMoments: pairedBaseMoments,
              baseRect: pooledBase,
              outerRect: pairedRectPooled,
              calibration: pooledCalibration,
              mapping,
            });
      } catch {
        pairedBaseSample = null;
        pairedOuterSample = null;
        predictedChange = null;
      }
      if (pairedBaseSample !== null && pairedOuterSample !== null && predictedChange !== null) {
        pairedResidualX.push(4 * pairedOuterSample.covXx - 4 * pairedBaseSample.covXx - predictedChange.dxMm2);
        pairedResidualY.push(4 * pairedOuterSample.covYy - 4 * pairedBaseSample.covYy - predictedChange.dyMm2);
      }
    }
  }

  const validRealizations = covXx.length;
  if (validRealizations < Math.min(CAUSTIC_MC_MIN_VALID, budgetedRealizations)) {
    const model = unavailableFrameNull(sigmaBCounts, scaleSource, ["noise-model-realizations-low"]);
    model.realizations = budgetedRealizations;
    model.validRealizations = validRealizations;
    model.decimationFactor = factor;
    model.seed = seed;
    return model;
  }

  const convergence: FrameNullConvergenceQuantile[] = pooledExpansions.map((entry) => {
    const samplesX = (deltaX.get(entry.expansion.label) ?? []).slice().sort((a, b) => a - b);
    const samplesY = (deltaY.get(entry.expansion.label) ?? []).slice().sort((a, b) => a - b);
    const available =
      samplesX.length >= Math.min(CAUSTIC_MC_MIN_VALID, budgetedRealizations) && samplesY.length === samplesX.length;
    return {
      label: entry.expansion.label,
      expansion: entry.expansion.sizeFactor,
      nullQ95Mm2X: available ? nearestRankQuantile(samplesX, CAUSTIC_SWEEP_CONVERGENCE_QUANTILE) : Number.NaN,
      nullQ95Mm2Y: available ? nearestRankQuantile(samplesY, CAUSTIC_SWEEP_CONVERGENCE_QUANTILE) : Number.NaN,
      available,
    };
  });

  let pairedNearRing: PairedWidthNull | undefined;
  if (pairedWindow !== undefined) {
    if (pairedUnavailable !== null) {
      pairedNearRing = unavailablePairedWidth(pairedUnavailable);
    } else if (pairedResidualX.length < Math.min(CAUSTIC_MC_MIN_VALID, budgetedRealizations)) {
      pairedNearRing = unavailablePairedWidth("paired-realizations-low");
    } else {
      let sumSquaresX = 0;
      let sumSquaresY = 0;
      for (let index = 0; index < pairedResidualX.length; index += 1) {
        sumSquaresX += pairedResidualX[index] * pairedResidualX[index];
        sumSquaresY += pairedResidualY[index] * pairedResidualY[index];
      }
      const scaleX = dmath.sqrt(sumSquaresX / pairedResidualX.length);
      const scaleY = dmath.sqrt(sumSquaresY / pairedResidualY.length);
      if (!(scaleX > 0) || !(scaleY > 0) || !Number.isFinite(scaleX) || !Number.isFinite(scaleY)) {
        pairedNearRing = unavailablePairedWidth("paired-scale-degenerate");
      } else {
        const z = pairedResidualX
          .map((value, index) => Math.max(Math.abs(value) / scaleX, Math.abs(pairedResidualY[index]) / scaleY))
          .sort((a, b) => a - b);
        pairedNearRing = {
          available: true,
          reason: null,
          validRealizations: pairedResidualX.length,
          scaleMm2X: scaleX,
          scaleMm2Y: scaleY,
          zQ95: nearestRankQuantile(z, CAUSTIC_SWEEP_CONVERGENCE_QUANTILE),
        };
      }
    }
  }

  const scatterX = (100 * dmath.sqrt(sampleVariance(widthX))) / (2 * dmath.sqrt(reference.covXx));
  const scatterY = (100 * dmath.sqrt(sampleVariance(widthY))) / (2 * dmath.sqrt(reference.covYy));

  return {
    available: true,
    reasons: [],
    sigmaBCounts,
    scaleSource,
    realizations: budgetedRealizations,
    validRealizations,
    decimationFactor: factor,
    seed,
    centroidErrorCovMm2: [
      sampleVariance(centroidX),
      sampleVariance(centroidY),
      sampleCovariance(centroidX, centroidY),
    ],
    covBiasMm2: [
      mean(covXx) - reference.covXx,
      mean(covYy) - reference.covYy,
      mean(covXy) - reference.covXy,
    ],
    widthScatterPercentX: scatterX,
    widthScatterPercentY: scatterY,
    sVarianceMm4X: sampleVariance(sX),
    sVarianceMm4Y: sampleVariance(sY),
    convergence,
    ...(pairedNearRing !== undefined ? { pairedNearRing } : {}),
  };
}

// --- section 2.4 verdicts --------------------------------------------------

export type CausticAxisVerdict = {
  status: "usable" | "review" | "blocked";
  reason: string | null;
  value: number;
};

/**
 * Resolution verdict over the THREE quantities of Pack-1-Plan v6 section 2.4:
 * the two laboratory-axis sigmas in pixels and the pixel-space MINOR-axis
 * sigma. The minor axis is not decoration - a tilted, nearly line-shaped beam
 * can read sigma_x = sigma_y = 3 px while its minor axis is half a pixel wide,
 * and a laboratory-axis-only gate would release it.
 *
 * Below 1 px: blocked. In [1, 3): review. All three at or above 3 px:
 * resolvable. The thresholds are the analyzer's own
 * AXIS_RESOLUTION_MIN_SIGMA_PX and WIDTH_RESOLUTION_INFO_SIGMA_PX, in the same
 * quantity (sigma pixels, never w or D4sigma).
 */
export function resolutionVerdict(
  sigmaPxX: number | null,
  sigmaPxY: number | null,
  sigmaMinorPx: number | null,
): CausticAxisVerdict {
  const values = [sigmaPxX, sigmaPxY, sigmaMinorPx];
  if (!values.every((value): value is number => value !== null && Number.isFinite(value) && value >= 0)) {
    return { status: "blocked", reason: "resolution-undeterminable", value: Number.NaN };
  }
  const smallest = Math.min(...(values as number[]));
  if (smallest < AXIS_RESOLUTION_MIN_SIGMA_PX) {
    return { status: "blocked", reason: "resolution-below-1px", value: smallest };
  }
  if (smallest < WIDTH_RESOLUTION_INFO_SIGMA_PX) {
    return { status: "review", reason: "resolution-marginal", value: smallest };
  }
  return { status: "usable", reason: null, value: smallest };
}

/**
 * Width-scatter verdict of Pack-1-Plan v6 section 2.4. Up to 3 percent is
 * `usable`, 3 to 5 percent is `review`, above 5 percent the noise model itself
 * is no longer reliable and the plane is blocked. The scatter is NOT a bias -
 * it enters the lack-of-fit and the ensemble as v_s,j - so the band exists to
 * mark where the model stops speaking, not to reject noisy frames.
 */
export function widthScatterVerdict(percentX: number, percentY: number): CausticAxisVerdict {
  const worst = Math.max(percentX, percentY);
  if (!Number.isFinite(worst)) return { status: "review", reason: "width-scatter-undeterminable", value: Number.NaN };
  if (worst > CAUSTIC_WIDTH_SCATTER_BLOCKED_PERCENT) {
    return { status: "blocked", reason: "width-scatter-excessive", value: worst };
  }
  if (worst > CAUSTIC_WIDTH_SCATTER_REVIEW_PERCENT) {
    return { status: "review", reason: "width-scatter-high", value: worst };
  }
  return { status: "usable", reason: null, value: worst };
}

/**
 * Smallest sigma of a frame in pixels, over the three quantities of
 * Pack-1-Plan v6 section 2.4 (both laboratory axes and the pixel-space minor
 * axis). Drives the decimation factor of the frame null.
 */
export function smallestSigmaPx(
  moments: ImageMoments,
  calibration: ImageCalibration,
  mapping: LabAxisMapping,
): number {
  if (
    moments.covXxPx2 === null ||
    moments.covYyPx2 === null ||
    moments.covXyPx2 === null ||
    moments.centroidXPx === null ||
    moments.centroidYPx === null
  ) {
    return 0;
  }
  const summary = {
    centroidXPx: moments.centroidXPx,
    centroidYPx: moments.centroidYPx,
    covXxPx2: moments.covXxPx2,
    covYyPx2: moments.covYyPx2,
    covXyPx2: moments.covXyPx2,
  };
  const lab = mapCovarianceToLab(summary, calibration, mapping);
  const { sigmaPxX, sigmaPxY } = labSigmaPixels(lab, calibration, mapping);
  const minor = minorSigmaPixels(summary);
  const candidates = [sigmaPxX, sigmaPxY, minor].filter(
    (value): value is number => value !== null && Number.isFinite(value) && value > 0,
  );
  if (candidates.length === 0) return 0;
  return Math.min(...candidates);
}

// --- ROI union and ring null ----------------------------------------------

export type RoiNullModel = {
  available: boolean;
  realizations: number;
  seed: number;
  sigmaBCounts: number;
  /** q0.99 of max_c S_c over the pure-noise frames, or null when not asked. */
  componentTauCounts: number | null;
  /**
   * F-2: true when the family-wise component threshold was set ANALYTICALLY to
   * zero instead of by drawing 64 pure-noise frames. See the reasoning at the
   * skip site below; the drawn path stays reachable and is exercised by the
   * k = 1 case in the tests.
   */
  componentNullSkipped: boolean;
  /** q0.99 of the near ring (ROI to 1.2 x ROI), or null when not asked. */
  ringNullQ99Counts: number | null;
  ringPixelCount: number;
  /** I-06: q0.99 of the far ring (1.2 x ROI to 2.5 x ROI), or null. */
  ringFarNullQ99Counts: number | null;
  ringFarPixelCount: number;
  /**
   * Present only when the null is unavailable BECAUSE the applied background
   * could not be refitted on the null field: the reason
   * (reference-missing, reference-singular or insufficient-reference-samples).
   * The null is then not formed at all - no independent stand-in draw, no
   * silently skipped correction.
   */
  unavailableReason?: "reference-missing" | "reference-singular" | "insufficient-reference-samples";
};

function ringMask(
  width: number,
  height: number,
  outer: BackgroundRect,
  inner: BackgroundRect,
): { mask: Uint8Array; count: number } {
  const mask = new Uint8Array(width * height);
  let count = 0;
  const innerX1 = inner.x0 + inner.width - 1;
  const innerY1 = inner.y0 + inner.height - 1;
  const y1 = Math.min(height - 1, outer.y0 + outer.height - 1);
  const x1 = Math.min(width - 1, outer.x0 + outer.width - 1);
  for (let y = Math.max(0, outer.y0); y <= y1; y += 1) {
    const insideRowY = y >= inner.y0 && y <= innerY1;
    const row = y * width;
    for (let x = Math.max(0, outer.x0); x <= x1; x += 1) {
      if (insideRowY && x >= inner.x0 && x <= innerX1) continue;
      mask[row + x] = 1;
      count += 1;
    }
  }
  return { mask, count };
}

// Pixel count and coordinate sums of a ring mask, for the analytic plane
// correction of a ring sum (sums of integers, exact in binary64).
function ringCoordinateSums(width: number, mask: Uint8Array): { n: number; sumX: number; sumY: number } {
  let n = 0;
  let sumX = 0;
  let sumY = 0;
  for (let position = 0; position < mask.length; position += 1) {
    if (mask[position] !== 1) continue;
    n += 1;
    sumX += position % width;
    sumY += Math.floor(position / width);
  }
  return { n, sumX, sumY };
}

// Sum over a ring of the fitted background, from the fitted parameters and the
// ring's pixel count and coordinate sums: N offset for an offset, and
// N b0 + bx (SX - N xm) + by (SY - N ym) for the plane.
function ringBackgroundSum(
  parameters: BackgroundRefitParameters,
  ring: { n: number; sumX: number; sumY: number },
): number {
  if (parameters.kind === "offset") return ring.n * parameters.offsetCounts;
  return (
    ring.n * parameters.b0Counts +
    parameters.bxCountsPerPx * (ring.sumX - ring.n * parameters.xMeanPx) +
    parameters.byCountsPerPx * (ring.sumY - ring.n * parameters.yMeanPx)
  );
}

/**
 * Pure-noise null of the ROI union and of the two outer rings (Pack-1-Plan v6
 * sections 3.1 and 3.2, plus I-06). `components` asks for the family-wise
 * component threshold; `ring` and `ringFar` sum the same realizations over
 * their pixel sets.
 *
 * All statistics read the SAME seeded frames - the seeds are literal, so a
 * second pass regenerates them exactly. When the component threshold is not
 * drawn, pairs whose two pixels lie outside BOTH rings consume their PRNG
 * draws without the Box-Muller transform, so the frames stay identical while
 * the cost drops to the rings themselves.
 */
export function runRoiNullModel(input: {
  width: number;
  height: number;
  sigmaBCounts: number;
  scaleSource: CausticScaleSource;
  components?: boolean;
  ring?: { outer: BackgroundRect; inner: BackgroundRect } | null;
  ringFar?: { outer: BackgroundRect; inner: BackgroundRect } | null;
  k?: number;
  minPixels?: number;
  /**
   * The background the observation actually applied. Absent or "none": the
   * unchanged pure-noise null. Otherwise each realization refits it on the same
   * noise field the rings and components are read from (see the header
   * comment for the stream layout).
   */
  background?: NullModelBackground;
  realizations?: number;
  seed?: number;
  seedStride?: number;
}): RoiNullModel {
  const { width, height, sigmaBCounts, scaleSource, background } = input;
  const wantComponents = input.components ?? true;
  const ring = input.ring ?? null;
  const ringFarInput = input.ringFar ?? null;
  const k = input.k ?? CAUSTIC_ROI_K;
  const minPixels = input.minPixels ?? CAUSTIC_ROI_MIN_PIXELS;
  const realizations = input.realizations ?? CAUSTIC_MC_REALIZATIONS;
  const seed = ((input.seed ?? CAUSTIC_MC_SEED) + CAUSTIC_ROI_NULL_SEED_OFFSET) >>> 0;
  const seedStride = input.seedStride ?? CAUSTIC_MC_SEED_STRIDE;

  const unavailable: RoiNullModel = {
    available: false,
    realizations: 0,
    seed,
    sigmaBCounts,
    componentTauCounts: null,
    componentNullSkipped: false,
    ringNullQ99Counts: null,
    ringPixelCount: 0,
    ringFarNullQ99Counts: null,
    ringFarPixelCount: 0,
  };
  if (!noiseScaleIsMeasured(scaleSource, sigmaBCounts)) return unavailable;
  if (!wantComponents && ring === null && ringFarInput === null) return unavailable;
  if (!Number.isInteger(width) || width <= 0 || !Number.isInteger(height) || height <= 0) {
    throw new RangeError("null frame width and height must be positive integers");
  }

  const pixelCount = width * height;
  const threshold = k * sigmaBCounts;

  // F-2, analytic family-wise threshold. At k >= 3 and a minimum component size
  // of 4 the drawn threshold is measurably ZERO on every frame size: the
  // probability that iid N(0, sigma_B^2) noise puts four pixels above 3 sigma_B
  // into ONE 4-connected component is about p^4 per candidate placement with
  // p = 0.00135, i.e. of order 1e-6 per megapixel frame, so none of the 64 null
  // frames carries a component that survives the minimum-size filter. Drawing
  // them costs a full-resolution pass (measured 16.9 s on 2048^2) to conclude
  // what the size filter already guarantees. Below that configuration the
  // threshold is genuinely non-zero and the drawn path runs unchanged - the
  // k = 1 case in the tests is the standing witness that it still works.
  const componentNullSkipped = wantComponents && k >= CAUSTIC_ROI_K && minPixels >= CAUSTIC_ROI_MIN_PIXELS;
  const drawComponents = wantComponents && !componentNullSkipped;

  // An empty ring carries no statistic. It is dropped here rather than
  // reported as a quantile of zeros, so the sweep reads it as unavailable
  // instead of passing the gate by default.
  const nearCandidate = ring !== null ? ringMask(width, height, ring.outer, ring.inner) : null;
  const ringInfo = nearCandidate !== null && nearCandidate.count > 0 ? nearCandidate : null;
  const farCandidate = ringFarInput !== null ? ringMask(width, height, ringFarInput.outer, ringFarInput.inner) : null;
  const ringFarInfo = farCandidate !== null && farCandidate.count > 0 ? farCandidate : null;

  if (!drawComponents && ringInfo === null && ringFarInfo === null) {
    // Nothing left to draw. The analytic threshold still stands.
    return {
      ...unavailable,
      available: componentNullSkipped,
      componentTauCounts: componentNullSkipped ? 0 : null,
      componentNullSkipped,
    };
  }

  // Background refit: the reference pixels are ordinary pixels of the noise
  // field, so the field itself is unchanged and only the corrections are new.
  let refitPlan: Extract<ReturnType<typeof planBackgroundRefit>, { ok: true }> | null = null;
  if (background !== undefined && background.applied.method !== "none") {
    const plan = planBackgroundRefit(width, height, background.applied, background.dtype, background.referencePixels);
    if (!plan.ok) return { ...unavailable, unavailableReason: plan.reason };
    refitPlan = plan;
  }

  const componentMaxima: number[] = [];
  const ringSums: number[] = [];
  const ringFarSums: number[] = [];

  // Reused buffers. `hitValue` is only ever read at indices flagged in `mask`.
  const mask = drawComponents ? new Uint8Array(pixelCount) : null;
  const hitValue = drawComponents ? new Float64Array(pixelCount) : null;
  let hits = drawComponents ? new Uint32Array(1024) : null;
  let queue = drawComponents ? new Uint32Array(1024) : null;
  const out: [number, number] = [0, 0];

  // Refit-only state: a code per pixel (1 near ring, 2 far ring, 4 reference),
  // the ring coordinate sums for the analytic correction and the reference
  // values of the current realization.
  const refitCode = refitPlan !== null ? new Uint8Array(pixelCount) : null;
  const nearSums = refitPlan !== null && ringInfo !== null ? ringCoordinateSums(width, ringInfo.mask) : null;
  const farSums = refitPlan !== null && ringFarInfo !== null ? ringCoordinateSums(width, ringFarInfo.mask) : null;
  const referenceValues = refitPlan !== null ? new Float64Array(refitPlan.referenceIndices.length) : null;
  const componentField = refitPlan !== null && drawComponents ? new Float64Array(pixelCount) : null;
  if (refitPlan !== null && refitCode !== null) {
    for (let position = 0; position < pixelCount; position += 1) {
      refitCode[position] =
        (ringInfo !== null && ringInfo.mask[position] === 1 ? 1 : 0) |
        (ringFarInfo !== null && ringFarInfo.mask[position] === 1 ? 2 : 0);
    }
    for (let k = 0; k < refitPlan.referenceIndices.length; k += 1) refitCode[refitPlan.referenceIndices[k]] |= 4;
  }

  for (let r = 0; r < realizations; r += 1) {
    const stream = createNoisePairStream((seed + Math.imul(r, seedStride)) >>> 0);
    let hitCount = 0;
    let ringSum = 0;
    let ringFarSum = 0;

    if (refitPlan !== null && refitCode !== null && referenceValues !== null) {
      let referenceCursor = 0;
      if (componentField !== null) {
        // Drawn component path: every pixel is drawn (as in the unchanged
        // drawn path) and kept, the reference values are read from the field
        // and the corrected field is thresholded per pixel.
        for (let index = 0; index < pixelCount; index += 2) {
          stream.pair(out);
          componentField[index] = sigmaBCounts * out[0];
          if (index + 1 < pixelCount) componentField[index + 1] = sigmaBCounts * out[1];
        }
        for (let k = 0; k < referenceValues.length; k += 1) referenceValues[k] = componentField[refitPlan.referenceIndices[k]];
      } else {
        for (let index = 0; index < pixelCount; index += 2) {
          const codeA = refitCode[index];
          const codeB = index + 1 < pixelCount ? refitCode[index + 1] : 0;
          if (codeA === 0 && codeB === 0) {
            stream.skipPair();
            continue;
          }
          stream.pair(out);
          if (codeA !== 0) {
            const value = sigmaBCounts * out[0];
            if ((codeA & 1) !== 0) ringSum += value;
            if ((codeA & 2) !== 0) ringFarSum += value;
            if ((codeA & 4) !== 0) {
              referenceValues[referenceCursor] = value;
              referenceCursor += 1;
            }
          }
          if (codeB !== 0) {
            const value = sigmaBCounts * out[1];
            if ((codeB & 1) !== 0) ringSum += value;
            if ((codeB & 2) !== 0) ringFarSum += value;
            if ((codeB & 4) !== 0) {
              referenceValues[referenceCursor] = value;
              referenceCursor += 1;
            }
          }
        }
      }
      const fitted = refitPlan.fit(referenceValues);
      if (!fitted.ok) return { ...unavailable, unavailableReason: fitted.reason };
      const parameters = fitted.parameters;
      if (componentField !== null) {
        // Corrected value per pixel, thresholded and summed over the rings in
        // ascending pixel order (the order of a refitBackgroundOnField field).
        for (let position = 0; position < pixelCount; position += 1) {
          const value = componentField[position] - backgroundAt(parameters, position % width, Math.floor(position / width));
          if (ringInfo !== null && ringInfo.mask[position] === 1) ringSum += value;
          if (ringFarInfo !== null && ringFarInfo.mask[position] === 1) ringFarSum += value;
          if (value > threshold) {
            if (hitCount === (hits as Uint32Array).length) {
              const grown = new Uint32Array((hits as Uint32Array).length * 2);
              grown.set(hits as Uint32Array);
              hits = grown;
            }
            (hits as Uint32Array)[hitCount] = position;
            hitCount += 1;
            (mask as Uint8Array)[position] = 1;
            (hitValue as Float64Array)[position] = value;
          }
        }
      } else {
        // The rings were summed raw; subtract the fitted background over each
        // ring from the parameters instead of subtracting a full-frame field.
        if (nearSums !== null) ringSum -= ringBackgroundSum(parameters, nearSums);
        if (farSums !== null) ringFarSum -= ringBackgroundSum(parameters, farSums);
      }
    } else if (drawComponents) {
      for (let index = 0; index < pixelCount; index += 2) {
        stream.pair(out);
        for (let member = 0; member < 2; member += 1) {
          const position = index + member;
          if (position >= pixelCount) break;
          const value = sigmaBCounts * out[member];
          if (ringInfo !== null && ringInfo.mask[position] === 1) ringSum += value;
          if (ringFarInfo !== null && ringFarInfo.mask[position] === 1) ringFarSum += value;
          if (value > threshold) {
            if (hitCount === (hits as Uint32Array).length) {
              const grown = new Uint32Array((hits as Uint32Array).length * 2);
              grown.set(hits as Uint32Array);
              hits = grown;
            }
            (hits as Uint32Array)[hitCount] = position;
            hitCount += 1;
            (mask as Uint8Array)[position] = 1;
            (hitValue as Float64Array)[position] = value;
          }
        }
      }
    } else {
      const nearMask = ringInfo === null ? null : ringInfo.mask;
      const farMask = ringFarInfo === null ? null : ringFarInfo.mask;
      const needAt = (position: number): number =>
        (nearMask !== null && nearMask[position] === 1 ? 1 : 0) |
        (farMask !== null && farMask[position] === 1 ? 2 : 0);
      for (let index = 0; index < pixelCount; index += 2) {
        const needA = needAt(index);
        const needB = index + 1 < pixelCount ? needAt(index + 1) : 0;
        if (needA === 0 && needB === 0) {
          stream.skipPair();
          continue;
        }
        stream.pair(out);
        if ((needA & 1) !== 0) ringSum += sigmaBCounts * out[0];
        if ((needA & 2) !== 0) ringFarSum += sigmaBCounts * out[0];
        if ((needB & 1) !== 0) ringSum += sigmaBCounts * out[1];
        if ((needB & 2) !== 0) ringFarSum += sigmaBCounts * out[1];
      }
    }

    if (ringInfo !== null) ringSums.push(ringSum);
    if (ringFarInfo !== null) ringFarSums.push(ringFarSum);

    if (drawComponents) {
      const maskBuffer = mask as Uint8Array;
      const values = hitValue as Float64Array;
      const hitList = hits as Uint32Array;
      if ((queue as Uint32Array).length < Math.max(1, hitCount)) queue = new Uint32Array(Math.max(1, hitCount));
      const queueBuffer = queue as Uint32Array;
      let best = 0;
      for (let entry = 0; entry < hitCount; entry += 1) {
        const start = hitList[entry];
        if (maskBuffer[start] !== 1) continue;
        maskBuffer[start] = 2;
        let head = 0;
        let tail = 0;
        queueBuffer[tail] = start;
        tail += 1;
        let size = 0;
        let signal = 0;
        while (head < tail) {
          const index = queueBuffer[head];
          head += 1;
          size += 1;
          signal += values[index];
          const x = index % width;
          if (x > 0 && maskBuffer[index - 1] === 1) {
            maskBuffer[index - 1] = 2;
            queueBuffer[tail] = index - 1;
            tail += 1;
          }
          if (x < width - 1 && maskBuffer[index + 1] === 1) {
            maskBuffer[index + 1] = 2;
            queueBuffer[tail] = index + 1;
            tail += 1;
          }
          if (index >= width && maskBuffer[index - width] === 1) {
            maskBuffer[index - width] = 2;
            queueBuffer[tail] = index - width;
            tail += 1;
          }
          if (index + width < pixelCount && maskBuffer[index + width] === 1) {
            maskBuffer[index + width] = 2;
            queueBuffer[tail] = index + width;
            tail += 1;
          }
        }
        if (size >= minPixels && signal > best) best = signal;
      }
      // Clear only the pixels this realization touched.
      for (let entry = 0; entry < hitCount; entry += 1) maskBuffer[hitList[entry]] = 0;
      componentMaxima.push(best);
    }
  }

  componentMaxima.sort((a, b) => a - b);
  ringSums.sort((a, b) => a - b);
  ringFarSums.sort((a, b) => a - b);

  return {
    available: true,
    realizations,
    seed,
    sigmaBCounts,
    componentTauCounts: componentNullSkipped
      ? 0
      : drawComponents
        ? nearestRankQuantile(componentMaxima, CAUSTIC_ROI_NULL_QUANTILE)
        : null,
    componentNullSkipped,
    ringNullQ99Counts: ringSums.length > 0 ? nearestRankQuantile(ringSums, CAUSTIC_RING_NULL_QUANTILE) : null,
    ringPixelCount: ringInfo === null ? 0 : ringInfo.count,
    ringFarNullQ99Counts: ringFarSums.length > 0 ? nearestRankQuantile(ringFarSums, CAUSTIC_RING_NULL_QUANTILE) : null,
    ringFarPixelCount: ringFarInfo === null ? 0 : ringFarInfo.count,
  };
}

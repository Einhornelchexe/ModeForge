import type { CausticRoi, CausticSweepReport, LabAxisMapping } from "../../caustic/src/contracts.ts";
import type { BackgroundRect } from "./background.ts";
import type { ImageCalibration } from "./contracts.ts";
import { expectedProfileWidthChange, type FrameNullModel, type RoiNullModel } from "./frame-null.ts";
// The prediction is shared with the frame null so the decision and null use the same computation.
export { expectedProfileWidthChange } from "./frame-null.ts";
import { mapCovarianceToLab } from "./lab-mapping.ts";
import { computeRectMoments, type ImageMoments } from "./moments.ts";
import { buildSweepVariants } from "./stability.ts";
import {
  CAUSTIC_RING_SENSITIVITY_LOW_FRACTION,
  CAUSTIC_ROI_COVERAGE_SIGMA,
  CAUSTIC_ROI_MIN_COVERAGE_SIGMA,
  CAUSTIC_SWEEP_EXPANSION_FACTORS,
  CAUSTIC_SWEEP_FAR_RING_FACTOR,
} from "./thresholds.ts";

// Caustic stability sweep (Pack-1-Plan v6 section 3.2).
//
// The GEOMETRY is reused from stability.ts (buildSweepVariants, byte-identical:
// five size factors plus four 5-percent shifts, clamped to the image). The
// AGGREGATION is new, and it is new for a specific reason: the existing
// RoiStabilityReport normalises every spread on |baseline| and skips a metric
// whose baseline is zero. C_xy of an axis-parallel beam IS zero, so the legacy
// aggregation is silent on exactly the metric a swapped or tilted mapping
// would corrupt. Here the deltas are absolute, in mm^2, and the reference is
// not a percentage but the frame's own noise null.
//
// Two gates decide the verdict, and each rests on a named null:
//
//   CONVERGENCE  for every unclamped expansion f, |s_j(f) - s_j(1)| must stay
//                inside the 0.95 quantile of the same difference over the
//                frame-null realizations, with the SAME noise realization on
//                both windows. Fail-closed: no null model, no `usable`.
//
//   OUTER RINGS  two annuli guard against an unmodelled halo: ring A from the
//                ROI to the 1.2x window, ring B (I-06) from there out to 2.5x
//                the ROI, clamped to the frame. 0.5 percent of the power
//                sitting at 10 sigma inflates the second-moment width by 11.6
//                percent, and a converged sweep inside a too-tight ROI says
//                nothing about it. The reasons name which ring spoke
//                (`outer-signal-near` / `outer-signal-far`).
//
//                RING B (far) is decided by its integrated signal against the
//                0.99 quantile of the same integral over refitted pure-noise
//                frames. A ring of many pixels summed against a background
//                fitted on a small reference has a wide null, so the report
//                states the threshold in units of the ROI signal
//                (L = max(0, q99) / S_ROI) and, when there is no excess but
//                L >= CAUSTIC_RING_SENSITIVITY_LOW_FRACTION, raises the review
//                reason `far-ring-sensitivity-low`: a side lobe of that size
//                may have gone undetected.
//
//                RING A (near) is decided by its INFLUENCE ON THE MEASURED
//                WIDTHS, not by its raw counts (a clean profile has real wings
//                there, and they grow with the signal while a noise quantile
//                does not). The residual is the second-moment width change
//                from the base to the 1.2x window minus the change a clean
//                profile predicts on the same pixel grid, compared with the
//                0.95 quantile of the same residual over paired, jointly
//                refitted noise draws (frame-null.ts). The clean profile is the
//                Gaussian-equivalent of the base window's own moments; that
//                extrapolation is the stated limit of the rule. Without a
//                usable inner reference (invalid or degenerate base moments, no
//                paired null, a 1.2x window outside the null's buffer) the near
//                test is unavailable and the frame goes to review. The raw ring
//                sum stays in the report as a diagnostic value.

/** Label the sweep and the frame null agree on for a size variant. */
export function sweepSizeLabel(factor: number): string {
  return `size${factor.toFixed(1)}`;
}

/**
 * Ring A geometry of the outer-signal gate: the 1.2x size variant as
 * buildSweepVariants computes it (outer), minus the ROI itself (inner).
 * Returns null when the outer window is not strictly larger than the ROI - a
 * full-frame or fully clamped ROI has no ring, and the gate then reports as
 * unavailable rather than passing by default.
 */
export function causticRingGeometry(
  baseRect: BackgroundRect,
  imageWidth: number,
  imageHeight: number,
): { outer: BackgroundRect; inner: BackgroundRect } | null {
  const variants = buildSweepVariants(baseRect, imageWidth, imageHeight);
  const outerFactor = CAUSTIC_SWEEP_EXPANSION_FACTORS[CAUSTIC_SWEEP_EXPANSION_FACTORS.length - 1];
  const outer = variants.find((variant) => variant.kind === "size" && variant.sizeFactor === outerFactor);
  if (outer === undefined) return null;
  if (outer.rect.width <= baseRect.width && outer.rect.height <= baseRect.height) return null;
  return { outer: outer.rect, inner: baseRect };
}

// Banker's rounding, the same rule stability.ts uses for its size variants, so
// the far window sits on the same grid convention as ring A's outer edge.
function roundHalfEven(value: number): number {
  const lower = Math.floor(value);
  if (value - lower === 0.5) return lower % 2 === 0 ? lower : lower + 1;
  return Math.round(value);
}

/**
 * I-06, ring B: from the 1.2x window out to CAUSTIC_SWEEP_FAR_RING_FACTOR
 * times the ROI, clamped to the frame.
 *
 * Ring A reaches 4.8 sigma around a 4 sigma ROI. The halo distances the plan's
 * own scenes use - a 5 percent side lobe at 6 sigma, a 0.5 percent halo at
 * 10 sigma - are outside it AND outside both sweep windows, so nothing in the
 * sweep could see them. Ring B covers out to 10 sigma of a 4 sigma ROI and
 * closes that gap.
 *
 * It is a DETECTOR, not a coverage requirement: `clamped` says the frame could
 * not give it its full extent, and a ring that cannot be formed at all simply
 * has no quantile. Neither raises a status reason - a small sensor loses the
 * detector, not its verdict.
 */
export function causticFarRingGeometry(
  baseRect: BackgroundRect,
  imageWidth: number,
  imageHeight: number,
): { outer: BackgroundRect; inner: BackgroundRect; clamped: boolean } | null {
  const near = causticRingGeometry(baseRect, imageWidth, imageHeight);
  if (near === null) return null;
  const centerX = baseRect.x0 + (baseRect.width - 1) / 2;
  const centerY = baseRect.y0 + (baseRect.height - 1) / 2;
  const width = Math.max(1, roundHalfEven(CAUSTIC_SWEEP_FAR_RING_FACTOR * baseRect.width));
  const height = Math.max(1, roundHalfEven(CAUSTIC_SWEEP_FAR_RING_FACTOR * baseRect.height));
  const rawX0 = roundHalfEven(centerX - (width - 1) / 2);
  const rawY0 = roundHalfEven(centerY - (height - 1) / 2);
  const rawX1 = rawX0 + width - 1;
  const rawY1 = rawY0 + height - 1;
  const x0 = Math.max(0, Math.min(imageWidth - 1, rawX0));
  const y0 = Math.max(0, Math.min(imageHeight - 1, rawY0));
  const x1 = Math.max(0, Math.min(imageWidth - 1, rawX1));
  const y1 = Math.max(0, Math.min(imageHeight - 1, rawY1));
  const clamped = x0 !== rawX0 || y0 !== rawY0 || x1 !== rawX1 || y1 !== rawY1;
  const outer: BackgroundRect = { x0, y0, width: x1 - x0 + 1, height: y1 - y0 + 1 };
  // Nothing left between the 1.2x window and the clamped far edge.
  if (outer.width <= near.outer.width && outer.height <= near.outer.height) return null;
  return { outer, inner: near.outer, clamped };
}

/** Integrated signal of the ring between the ROI and the 1.2x window. */
export function ringSignalCounts(
  corrected: { values: Float64Array | number[]; width: number },
  ring: { outer: BackgroundRect; inner: BackgroundRect },
): number {
  const innerX1 = ring.inner.x0 + ring.inner.width - 1;
  const innerY1 = ring.inner.y0 + ring.inner.height - 1;
  const outerX1 = ring.outer.x0 + ring.outer.width - 1;
  const outerY1 = ring.outer.y0 + ring.outer.height - 1;
  let sum = 0;
  for (let y = ring.outer.y0; y <= outerY1; y += 1) {
    const insideY = y >= ring.inner.y0 && y <= innerY1;
    const row = y * corrected.width;
    for (let x = ring.outer.x0; x <= outerX1; x += 1) {
      if (insideY && x >= ring.inner.x0 && x <= innerX1) continue;
      const value = corrected.values[row + x];
      if (Number.isFinite(value)) sum += value;
    }
  }
  return sum;
}

export type CausticSweepInput = {
  corrected: { values: Float64Array | number[]; width: number; height: number };
  baseRect: BackgroundRect;
  calibration: ImageCalibration;
  mapping: LabAxisMapping;
  roiSource: CausticRoi["source"];
  coverageSigmaX: number;
  coverageSigmaY: number;
  clampedX: boolean;
  clampedY: boolean;
  frameNull: FrameNullModel;
  // Pure-noise null carrying the ring quantile; null when it could not run.
  ringNull: RoiNullModel | null;
};

type VariantMeasurement = CausticSweepReport["variants"][number];

// Positive corrected signal sum of the base window; 0 when it is missing or not positive.
function measuredRoiSignal(measurements: readonly { label: string; signalCounts: number | null }[]): number {
  const base = measurements.find((entry) => entry.label === sweepSizeLabel(1));
  const value = base === undefined ? null : base.signalCounts;
  return value !== null && Number.isFinite(value) && value > 0 ? value : 0;
}

/** Evaluate the caustic ROI sweep and classify it (Pack-1-Plan v6 section 3.2). */
export function evaluateCausticSweep(input: CausticSweepInput): CausticSweepReport {
  const { corrected, baseRect, calibration, mapping, frameNull } = input;
  const variants = buildSweepVariants(baseRect, corrected.width, corrected.height);

  const measurements: VariantMeasurement[] = [];
  const sByLabel = new Map<string, { sx: number; sy: number }>();
  let baselineMoments: ImageMoments | null = null;
  let hadUnclampedExpansion = false;

  for (const variant of variants) {
    let measured: VariantMeasurement = {
      label: variant.label,
      sizeFactor: variant.sizeFactor,
      shiftXPx: variant.shiftXPx,
      shiftYPx: variant.shiftYPx,
      clamped: variant.clamped,
      covXxMm2: null,
      covYyMm2: null,
      covXyMm2: null,
      centroidXmm: null,
      centroidYmm: null,
      signalCounts: null,
      finiteCoverage: null,
      legacyD4SigmaMajorPx: null,
      legacyD4SigmaMinorPx: null,
    };
    try {
      const moments = computeRectMoments(corrected, variant.rect);
      if (variant.label === sweepSizeLabel(1)) baselineMoments = moments;
      measured.signalCounts = moments.sumCounts;
      measured.finiteCoverage = moments.pixelCount > 0 ? moments.finitePixelCount / moments.pixelCount : null;
      measured.legacyD4SigmaMajorPx = moments.d4SigmaMajorPx;
      measured.legacyD4SigmaMinorPx = moments.d4SigmaMinorPx;
      if (
        moments.valid &&
        moments.centroidXPx !== null &&
        moments.centroidYPx !== null &&
        moments.covXxPx2 !== null &&
        moments.covYyPx2 !== null &&
        moments.covXyPx2 !== null
      ) {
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
        measured.covXxMm2 = lab.covXxMm2;
        measured.covYyMm2 = lab.covYyMm2;
        measured.covXyMm2 = lab.covXyMm2;
        measured.centroidXmm = lab.centroidXmm;
        measured.centroidYmm = lab.centroidYmm;
        sByLabel.set(variant.label, { sx: 4 * lab.covXxMm2, sy: 4 * lab.covYyMm2 });
        if (variant.sizeFactor > 1 && !variant.clamped) hadUnclampedExpansion = true;
      }
    } catch {
      // A throwing variant is an invalid variant; the sweep never aborts.
      measured = { ...measured, covXxMm2: null, covYyMm2: null, covXyMm2: null };
    }
    measurements.push(measured);
  }

  const reasons: string[] = [];
  const baseline = sByLabel.get(sweepSizeLabel(1));
  const convergenceX: CausticSweepReport["convergenceX"] = [];
  const convergenceY: CausticSweepReport["convergenceY"] = [];

  let divergent = false;
  let convergenceEvaluated = 0;
  if (baseline !== undefined) {
    for (const factor of CAUSTIC_SWEEP_EXPANSION_FACTORS) {
      const label = sweepSizeLabel(factor);
      const variant = variants.find((entry) => entry.label === label);
      const expanded = sByLabel.get(label);
      if (variant === undefined || variant.clamped || expanded === undefined) continue;
      const quantile = frameNull.convergence.find((entry) => entry.label === label);
      if (quantile === undefined || !quantile.available) continue;
      const deltaX = Math.abs(expanded.sx - baseline.sx);
      const deltaY = Math.abs(expanded.sy - baseline.sy);
      const passedX = deltaX <= quantile.nullQ95Mm2X;
      const passedY = deltaY <= quantile.nullQ95Mm2Y;
      convergenceX.push({ expansion: factor, deltaMm2: deltaX, nullQ95Mm2: quantile.nullQ95Mm2X, passed: passedX });
      convergenceY.push({ expansion: factor, deltaMm2: deltaY, nullQ95Mm2: quantile.nullQ95Mm2Y, passed: passedY });
      convergenceEvaluated += 1;
      if (!passedX || !passedY) divergent = true;
    }
  }

  const nullModel = input.ringNull !== null && input.ringNull.available ? input.ringNull : null;

  const ring = causticRingGeometry(baseRect, corrected.width, corrected.height);
  const ringNullQuantile = nullModel === null ? null : nullModel.ringNullQ99Counts;
  const ringSignal = ring !== null ? ringSignalCounts(corrected, ring) : Number.NaN;

  // M-01: the near ring is decided by the paired width residual. It needs the
  // ring, a paired null, the measured base and 1.2x windows and the clean-profile
  // prediction; anything missing makes the test unavailable (review), never a pass.
  const outerFactor = CAUSTIC_SWEEP_EXPANSION_FACTORS[CAUSTIC_SWEEP_EXPANSION_FACTORS.length - 1];
  const measuredBase = sByLabel.get(sweepSizeLabel(1));
  const measuredOuter = sByLabel.get(sweepSizeLabel(outerFactor));
  const paired = frameNull.available ? frameNull.pairedNearRing : undefined;
  let nearWidthResidualZ = Number.NaN;
  let nearWidthNullQ95Z = Number.NaN;
  if (
    ring !== null &&
    baselineMoments !== null &&
    measuredBase !== undefined &&
    measuredOuter !== undefined &&
    paired !== undefined &&
    paired.available
  ) {
    let expected: { dxMm2: number; dyMm2: number } | null = null;
    try {
      expected = expectedProfileWidthChange({
        baseMoments: baselineMoments,
        baseRect,
        outerRect: ring.outer,
        calibration,
        mapping,
      });
    } catch {
      expected = null;
    }
    if (expected !== null) {
      const residualX = measuredOuter.sx - measuredBase.sx - expected.dxMm2;
      const residualY = measuredOuter.sy - measuredBase.sy - expected.dyMm2;
      const z = Math.max(Math.abs(residualX) / paired.scaleMm2X, Math.abs(residualY) / paired.scaleMm2Y);
      if (Number.isFinite(z) && Number.isFinite(paired.zQ95)) {
        nearWidthResidualZ = z;
        nearWidthNullQ95Z = paired.zQ95;
      }
    }
  }
  const ringAvailable = Number.isFinite(nearWidthResidualZ);
  const nearExcess = ringAvailable && nearWidthResidualZ > nearWidthNullQ95Z;

  // I-06, ring B. Its absence never changes a verdict; its excess does.
  const farRing = causticFarRingGeometry(baseRect, corrected.width, corrected.height);
  const ringFarNullQuantile = nullModel === null ? null : nullModel.ringFarNullQ99Counts;
  const ringFarSignal = farRing !== null ? ringSignalCounts(corrected, farRing) : Number.NaN;
  const farAvailable = farRing !== null && ringFarNullQuantile !== null && Number.isFinite(ringFarSignal);
  const farExcess = farAvailable && ringFarSignal > (ringFarNullQuantile as number);
  const outerExcess = nearExcess || farExcess;

  // Ring sensitivity: the ring's pure-noise q99 in units of the ROI signal.
  const roiSignal = measuredRoiSignal(measurements);
  const sensitivityOf = (quantile: number | null): number =>
    quantile !== null && Number.isFinite(quantile) && roiSignal > 0 ? Math.max(0, quantile) / roiSignal : Number.NaN;
  const ringSensitivityNear = ring !== null ? sensitivityOf(ringNullQuantile) : Number.NaN;
  const ringSensitivityFar = farRing !== null ? sensitivityOf(ringFarNullQuantile) : Number.NaN;
  const farSensitivityLow =
    farAvailable &&
    !farExcess &&
    Number.isFinite(ringSensitivityFar) &&
    ringSensitivityFar >= CAUSTIC_RING_SENSITIVITY_LOW_FRACTION;

  // --- classification -------------------------------------------------------
  let blocked = false;
  let review = false;

  if (baseline === undefined) {
    reasons.push("sweep-baseline-invalid");
    blocked = true;
  }

  const coverageMin = Math.min(input.coverageSigmaX, input.coverageSigmaY);
  if (!Number.isFinite(coverageMin)) {
    reasons.push("coverage-undeterminable");
    blocked = true;
  } else if (coverageMin < CAUSTIC_ROI_MIN_COVERAGE_SIGMA) {
    reasons.push("coverage-below-3sigma");
    blocked = true;
  } else if (coverageMin < CAUSTIC_ROI_COVERAGE_SIGMA) {
    reasons.push("coverage-3sigma");
    review = true;
  }

  if (divergent) {
    reasons.push("sweep-divergent");
    blocked = true;
  }

  if (!frameNull.available) {
    // Fail-closed: without the null there is nothing to converge against.
    reasons.push("noise-model-unavailable");
    review = true;
  } else if (convergenceEvaluated === 0) {
    reasons.push("convergence-not-evaluated");
    review = true;
  }

  if (input.roiSource === "full-frame") {
    reasons.push("full-frame-roi");
    review = true;
  }
  if (!hadUnclampedExpansion) {
    reasons.push("no-unclamped-expansion");
    review = true;
  }
  if (input.clampedX || input.clampedY) {
    reasons.push("roi-clamped");
    review = true;
  }
  // No positive ROI signal: no ring can be stated in units of it.
  if (!ringAvailable || (ring !== null && !(roiSignal > 0))) {
    reasons.push("ring-gate-unavailable");
    review = true;
  }
  if (nearExcess) {
    reasons.push("outer-signal-near");
    review = true;
  }
  if (farExcess) {
    reasons.push("outer-signal-far");
    review = true;
  }
  if (farSensitivityLow) {
    reasons.push("far-ring-sensitivity-low");
    review = true;
  }

  const status: CausticSweepReport["status"] = blocked ? "blocked" : review ? "review" : "usable";
  return {
    status,
    reasons,
    hadUnclampedExpansion,
    convergenceX,
    convergenceY,
    // C-B-05: a statistic that could not be formed is NaN, a measured 0 stays 0.
    ringSignalCounts: Number.isFinite(ringSignal) ? ringSignal : Number.NaN,
    ringNullQ99Counts: ringNullQuantile !== null && Number.isFinite(ringNullQuantile) ? ringNullQuantile : Number.NaN,
    ringFarSignalCounts: Number.isFinite(ringFarSignal) ? ringFarSignal : Number.NaN,
    ringFarNullQ99Counts:
      ringFarNullQuantile !== null && Number.isFinite(ringFarNullQuantile) ? ringFarNullQuantile : Number.NaN,
    ringFarClamped: farRing === null ? false : farRing.clamped,
    outerExcess,
    ringSensitivityNear,
    ringSensitivityFar,
    nearWidthResidualZ,
    nearWidthNullQ95Z,
    variants: measurements,
  };
}

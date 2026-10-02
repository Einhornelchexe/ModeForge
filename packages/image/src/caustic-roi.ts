import { dmath } from "../../core/src/index.ts";
import type { CausticRoi, LabAxisMapping } from "../../caustic/src/contracts.ts";
import type { BackgroundRect } from "./background.ts";
import { type CausticScaleSource, noiseScaleIsMeasured, runRoiNullModel } from "./frame-null.ts";
import { labAxisSources } from "./lab-mapping.ts";
import { computeRectMoments } from "./moments.ts";
import {
  CAUSTIC_ROI_COVERAGE_SIGMA,
  CAUSTIC_ROI_K,
  CAUSTIC_ROI_MIN_PIXELS,
  CAUSTIC_ROI_PADDING_ITERATIONS,
  SUGGESTED_ROI_PADDING_PX,
} from "./thresholds.ts";

// Model-free caustic ROI by component UNION (Pack-1-Plan v6 section 3.1).
//
// This is a second, independent path next to suggestRoi in roi.ts, which is
// left byte-identical. The two differ in every step that matters for a
// second-moment measurement:
//
//   suggestRoi          largest 4-connected component, k = 4, Gaussian-edge
//                       padding inverted from the component peak.
//   suggestCausticRoi   UNION of every component whose integrated signal
//                       clears a FAMILY-WISE null threshold, k = 3, minimum
//                       component size, then a coverage-driven padding loop
//                       aimed at 4 sigma of the union's own moments.
//
// The union is the whole point: a two-lobe beam, a ring and a faint side lobe
// all carry second-moment power that the largest single component drops on the
// floor, and dropping it biases D4sigma low without any warning. The
// family-wise threshold is what keeps the union from swallowing noise: it is
// the 0.99 quantile of the LARGEST component signal over pure-noise frames of
// the same size and sigma_B, so a component only enters when it beats every
// component noise alone would have produced.

export type CausticRoiComponent = {
  pixelCount: number;
  signalCounts: number;
  significant: boolean;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
};

export type CausticRoiSuggestion = {
  roi: CausticRoi;
  components: {
    // Components surviving the minimum-size filter.
    candidateCount: number;
    significantCount: number;
    droppedSmallCount: number;
    maskPixelCount: number;
    thresholdCounts: number;
    tauSignalCounts: number;
    unionRect: BackgroundRect;
    paddingIterations: number;
    list: CausticRoiComponent[];
  };
};

const IDENTITY_MAPPING: LabAxisMapping = {
  swapXY: false,
  flipX: false,
  flipY: false,
  offsetXmm: 0,
  offsetYmm: 0,
  confirmed: false,
};

/**
 * Coverage of a rectangle in units of the beam sigma, per LABORATORY axis:
 * half the ROI edge along the image axis that feeds that laboratory axis,
 * divided by that axis's sigma in pixels. Laboratory-referenced because every
 * consumer is - the coverage gates of section 3.2 and the truncation bound of
 * section 2.3 both speak about s_x and s_y.
 */
export function coverageSigmaOf(
  rect: BackgroundRect,
  sigmaImageXPx: number | null,
  sigmaImageYPx: number | null,
  mapping: LabAxisMapping,
): { coverageSigmaX: number; coverageSigmaY: number } {
  const sources = labAxisSources(mapping);
  const halfEdge = { x: rect.width / 2, y: rect.height / 2 };
  const sigma = { x: sigmaImageXPx, y: sigmaImageYPx };
  const coverage = (axis: "x" | "y"): number => {
    const value = sigma[axis];
    if (value === null || !Number.isFinite(value) || value <= 0) return Number.NaN;
    return halfEdge[axis] / value;
  };
  return { coverageSigmaX: coverage(sources.labX), coverageSigmaY: coverage(sources.labY) };
}

function clampRect(rect: BackgroundRect, width: number, height: number): { rect: BackgroundRect; clampedX: boolean; clampedY: boolean } {
  const x0 = Math.max(0, rect.x0);
  const y0 = Math.max(0, rect.y0);
  const x1 = Math.min(width - 1, rect.x0 + rect.width - 1);
  const y1 = Math.min(height - 1, rect.y0 + rect.height - 1);
  return {
    rect: { x0, y0, width: Math.max(1, x1 - x0 + 1), height: Math.max(1, y1 - y0 + 1) },
    clampedX: x0 !== rect.x0 || x1 !== rect.x0 + rect.width - 1,
    clampedY: y0 !== rect.y0 || y1 !== rect.y0 + rect.height - 1,
  };
}

/**
 * Component union ROI proposal. Returns null when no proposal can be made:
 * the noise scale is not a measurement, the mask is empty, or no component
 * clears the family-wise null. A null result is not a failure - it is the
 * honest statement that this frame carries no significant signal, and the
 * caller falls back to the full frame with the plane capped at `review`.
 */
export function suggestCausticRoi(
  corrected: { values: Float64Array | number[]; width: number; height: number },
  sigmaCounts: number,
  scaleSource: CausticScaleSource,
  options?: {
    k?: number;
    minPixels?: number;
    coverageSigma?: number;
    minPaddingPx?: number;
    paddingIterations?: number;
    mapping?: LabAxisMapping;
    // Precomputed family-wise threshold; when absent the null is run here.
    tauSignalCounts?: number;
    realizations?: number;
    seed?: number;
    seedStride?: number;
  },
): CausticRoiSuggestion | null {
  const { values, width, height } = corrected;
  if (!Number.isInteger(width) || width <= 0 || !Number.isInteger(height) || height <= 0) {
    throw new RangeError("corrected image width and height must be positive integers");
  }
  const pixelCount = width * height;
  if (values.length !== pixelCount) {
    throw new RangeError(`values.length ${values.length} does not match width*height ${pixelCount}`);
  }
  if (!Number.isFinite(sigmaCounts) || sigmaCounts < 0) {
    throw new RangeError("sigmaCounts must be a finite number >= 0");
  }
  // Step 1: without a MEASURED sigma_B there is no threshold and no null, so
  // there is no proposal either.
  if (!noiseScaleIsMeasured(scaleSource, sigmaCounts)) return null;

  const k = options?.k ?? CAUSTIC_ROI_K;
  const minPixels = options?.minPixels ?? CAUSTIC_ROI_MIN_PIXELS;
  const coverageTarget = options?.coverageSigma ?? CAUSTIC_ROI_COVERAGE_SIGMA;
  const minPadding = options?.minPaddingPx ?? SUGGESTED_ROI_PADDING_PX;
  const iterationCap = options?.paddingIterations ?? CAUSTIC_ROI_PADDING_ITERATIONS;
  const mapping = options?.mapping ?? IDENTITY_MAPPING;

  // Step 2: mask of finite values above k * sigma_B.
  const thresholdCounts = k * sigmaCounts;
  if (!Number.isFinite(thresholdCounts)) return null;
  const mask = new Uint8Array(pixelCount);
  let maskPixelCount = 0;
  for (let index = 0; index < pixelCount; index += 1) {
    const value = values[index];
    if (Number.isFinite(value) && value > thresholdCounts) {
      mask[index] = 1;
      maskPixelCount += 1;
    }
  }
  if (maskPixelCount === 0) return null;

  // Step 3: 4-connected components; anything below minPixels is a hot pixel.
  const queue = new Uint32Array(maskPixelCount);
  const list: CausticRoiComponent[] = [];
  let droppedSmallCount = 0;
  for (let seed = 0; seed < pixelCount; seed += 1) {
    if (mask[seed] !== 1) continue;
    mask[seed] = 2;
    let head = 0;
    let tail = 0;
    queue[tail] = seed;
    tail += 1;
    let size = 0;
    let signal = 0;
    let minX = width;
    let minY = height;
    let maxX = -1;
    let maxY = -1;
    while (head < tail) {
      const index = queue[head];
      head += 1;
      size += 1;
      signal += values[index];
      const x = index % width;
      const y = (index - x) / width;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      if (x > 0 && mask[index - 1] === 1) {
        mask[index - 1] = 2;
        queue[tail] = index - 1;
        tail += 1;
      }
      if (x < width - 1 && mask[index + 1] === 1) {
        mask[index + 1] = 2;
        queue[tail] = index + 1;
        tail += 1;
      }
      if (y > 0 && mask[index - width] === 1) {
        mask[index - width] = 2;
        queue[tail] = index - width;
        tail += 1;
      }
      if (y < height - 1 && mask[index + width] === 1) {
        mask[index + width] = 2;
        queue[tail] = index + width;
        tail += 1;
      }
    }
    if (size < minPixels) {
      droppedSmallCount += 1;
      continue;
    }
    list.push({ pixelCount: size, signalCounts: signal, significant: false, x0: minX, y0: minY, x1: maxX, y1: maxY });
  }
  if (list.length === 0) return null;

  // Step 4: family-wise significance against the pure-noise null.
  let tauSignalCounts = options?.tauSignalCounts;
  if (tauSignalCounts === undefined) {
    const nullModel = runRoiNullModel({
      width,
      height,
      sigmaBCounts: sigmaCounts,
      scaleSource,
      components: true,
      k,
      minPixels,
      realizations: options?.realizations,
      seed: options?.seed,
      seedStride: options?.seedStride,
    });
    if (!nullModel.available || nullModel.componentTauCounts === null) return null;
    tauSignalCounts = nullModel.componentTauCounts;
  }

  let significantCount = 0;
  let unionMinX = width;
  let unionMinY = height;
  let unionMaxX = -1;
  let unionMaxY = -1;
  for (const component of list) {
    if (!(component.signalCounts > (tauSignalCounts as number))) continue;
    component.significant = true;
    significantCount += 1;
    if (component.x0 < unionMinX) unionMinX = component.x0;
    if (component.y0 < unionMinY) unionMinY = component.y0;
    if (component.x1 > unionMaxX) unionMaxX = component.x1;
    if (component.y1 > unionMaxY) unionMaxY = component.y1;
  }
  // Step 5: no significant component means no proposal.
  if (significantCount === 0) return null;

  // Step 6: bounding box of the union, then the coverage-driven padding loop.
  const unionRect: BackgroundRect = {
    x0: unionMinX,
    y0: unionMinY,
    width: unionMaxX - unionMinX + 1,
    height: unionMaxY - unionMinY + 1,
  };
  let desired: BackgroundRect = {
    x0: unionRect.x0 - minPadding,
    y0: unionRect.y0 - minPadding,
    width: unionRect.width + 2 * minPadding,
    height: unionRect.height + 2 * minPadding,
  };
  let clamped = clampRect(desired, width, height);
  let paddingIterations = 0;
  let sigmaImageXPx: number | null = null;
  let sigmaImageYPx: number | null = null;

  // At most `iterationCap` growth steps, and one measurement more than that,
  // so the sigma the coverage is reported against ALWAYS belongs to the
  // rectangle that is returned. Measuring before the last growth and reporting
  // afterwards would overstate the coverage of the final box, and a coverage
  // number that is not measured on its own window is worse than a low one.
  for (let iteration = 0; iteration <= iterationCap; iteration += 1) {
    const moments = computeRectMoments({ values, width, height }, clamped.rect);
    if (!moments.valid || moments.covXxPx2 === null || moments.covYyPx2 === null) break;
    sigmaImageXPx = moments.covXxPx2 > 0 ? dmath.sqrt(moments.covXxPx2) : null;
    sigmaImageYPx = moments.covYyPx2 > 0 ? dmath.sqrt(moments.covYyPx2) : null;
    if (sigmaImageXPx === null || sigmaImageYPx === null) break;
    if (iteration === iterationCap) break;
    const wantHalfX = coverageTarget * sigmaImageXPx;
    const wantHalfY = coverageTarget * sigmaImageYPx;
    const haveHalfX = clamped.rect.width / 2;
    const haveHalfY = clamped.rect.height / 2;
    if (haveHalfX >= wantHalfX && haveHalfY >= wantHalfY) break;
    // Grow symmetrically about the CURRENT box centre so the sequence is
    // monotone: every step's box contains the previous one, which is what makes
    // three passes a converging loop rather than a search.
    const growX = Math.max(0, Math.ceil(wantHalfX - haveHalfX));
    const growY = Math.max(0, Math.ceil(wantHalfY - haveHalfY));
    if (growX === 0 && growY === 0) break;
    const next: BackgroundRect = {
      x0: desired.x0 - growX,
      y0: desired.y0 - growY,
      width: desired.width + 2 * growX,
      height: desired.height + 2 * growY,
    };
    const nextClamped = clampRect(next, width, height);
    const grew = nextClamped.rect.width > clamped.rect.width || nextClamped.rect.height > clamped.rect.height;
    desired = next;
    clamped = nextClamped;
    paddingIterations += 1;
    // The image cannot give the box what it asked for on either axis; further
    // steps would repeat the same clamp.
    if (!grew) break;
  }

  const coverage = coverageSigmaOf(clamped.rect, sigmaImageXPx, sigmaImageYPx, mapping);
  return {
    roi: {
      rect: {
        x0: clamped.rect.x0,
        y0: clamped.rect.y0,
        width: clamped.rect.width,
        height: clamped.rect.height,
      },
      source: "suggested-union",
      coverageSigmaX: coverage.coverageSigmaX,
      coverageSigmaY: coverage.coverageSigmaY,
      clampedX: clamped.clampedX,
      clampedY: clamped.clampedY,
      unionComponentCount: significantCount,
    },
    components: {
      candidateCount: list.length,
      significantCount,
      droppedSmallCount,
      maskPixelCount,
      thresholdCounts,
      tauSignalCounts: tauSignalCounts as number,
      unionRect,
      paddingIterations,
      list,
    },
  };
}

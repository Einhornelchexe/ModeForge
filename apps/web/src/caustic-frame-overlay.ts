// [UX-B] Display overlay for a campaign observation. Inverse of μ_lab = T μ_px + o
// (T = P S) is rebuilt here — no packages/image import.

import type { CausticFrameObservation, LabAxisMapping } from "../../../packages/api/src/index.ts";
import type { ImageOverlay, OverlayEllipse, OverlayRect } from "./image-preview.ts";

export type LabCentroidPx = { x: number; y: number };

function pitchMm(um: number): number {
  return 1e-3 * um;
}

/** Inverse of μ_lab = T μ_px + o with T = P S. Non-finite → null. */
export function labCentroidToPx(
  centroidXmm: number,
  centroidYmm: number,
  calibration: { pixelPitchUmX: number; pixelPitchUmY: number },
  mapping: Pick<LabAxisMapping, "swapXY" | "flipX" | "flipY" | "offsetXmm" | "offsetYmm">,
): LabCentroidPx | null {
  const sx = pitchMm(calibration.pixelPitchUmX);
  const sy = pitchMm(calibration.pixelPitchUmY);
  if (!(sx > 0) || !(sy > 0) || !Number.isFinite(sx) || !Number.isFinite(sy)) return null;
  const fx = mapping.flipX ? -1 : 1;
  const fy = mapping.flipY ? -1 : 1;
  const dx = centroidXmm - mapping.offsetXmm;
  const dy = centroidYmm - mapping.offsetYmm;
  if (![dx, dy, fx, fy].every((value) => Number.isFinite(value))) return null;
  const px = mapping.swapXY ? (fy * dy) / sx : (fx * dx) / sx;
  const py = mapping.swapXY ? (fx * dx) / sy : (fy * dy) / sy;
  if (!Number.isFinite(px) || !Number.isFinite(py)) return null;
  return { x: px, y: py };
}

function finitePositive(value: number): boolean {
  return Number.isFinite(value) && value > 0;
}

/** D4 diameter in pixels along one laboratory axis, in the feeding image-axis pixels. */
export function d4DiameterPxAlongLab(
  sigmaPx: number,
  d4SigmaMm: number,
  feedingPitchUm: number,
): number | null {
  if (finitePositive(sigmaPx)) return 4 * sigmaPx;
  const pitch = pitchMm(feedingPitchUm);
  if (!finitePositive(d4SigmaMm) || !finitePositive(pitch)) return null;
  const px = d4SigmaMm / pitch;
  return Number.isFinite(px) && px > 0 ? px : null;
}

export type CausticFrameOverlayGeometry = {
  centroid: LabCentroidPx | null;
  d4ImageXPx: number | null;
  d4ImageYPx: number | null;
  ellipse: OverlayEllipse | null;
  roi: OverlayRect;
};

/**
 * Display geometry from an observation. Image-X diameter is the laboratory
 * axis that the mapping feeds from image X (swapXY swaps the pair).
 */
export function causticFrameOverlayGeometry(observation: CausticFrameObservation): CausticFrameOverlayGeometry {
  const mapping = observation.mapping;
  const calibration = observation.calibration;
  const centroid = labCentroidToPx(
    observation.lab.centroidXmm,
    observation.lab.centroidYmm,
    calibration,
    mapping,
  );
  const feedingPitchLabX = mapping.swapXY ? calibration.pixelPitchUmY : calibration.pixelPitchUmX;
  const feedingPitchLabY = mapping.swapXY ? calibration.pixelPitchUmX : calibration.pixelPitchUmY;
  const d4AlongLabX = d4DiameterPxAlongLab(
    observation.resolution.sigmaPxX,
    observation.widths.d4SigmaXmm,
    feedingPitchLabX,
  );
  const d4AlongLabY = d4DiameterPxAlongLab(
    observation.resolution.sigmaPxY,
    observation.widths.d4SigmaYmm,
    feedingPitchLabY,
  );
  const d4ImageXPx = mapping.swapXY ? d4AlongLabY : d4AlongLabX;
  const d4ImageYPx = mapping.swapXY ? d4AlongLabX : d4AlongLabY;
  const ellipse: OverlayEllipse | null =
    centroid &&
    d4ImageXPx !== null &&
    d4ImageYPx !== null &&
    finitePositive(d4ImageXPx) &&
    finitePositive(d4ImageYPx)
      ? {
          cx: centroid.x,
          cy: centroid.y,
          majorPx: d4ImageXPx,
          minorPx: d4ImageYPx,
          thetaRad: 0,
          color: "#5CE1A0",
        }
      : null;
  return {
    centroid,
    d4ImageXPx,
    d4ImageYPx,
    ellipse,
    roi: {
      x0: observation.roi.rect.x0,
      y0: observation.roi.rect.y0,
      width: observation.roi.rect.width,
      height: observation.roi.rect.height,
    },
  };
}

export function causticFrameOverlay(observation: CausticFrameObservation): ImageOverlay {
  const geometry = causticFrameOverlayGeometry(observation);
  return {
    roi: geometry.roi,
    suggestion: null,
    bgRects: [],
    activeBgRectIndex: null,
    centroid: geometry.centroid,
    ellipse: geometry.ellipse,
    fitEllipse: null,
  };
}

/** Display-only: attach the render-op reference rectangles when the user asks. */
export function causticFrameOverlayWithBackgroundRects(
  observation: CausticFrameObservation | undefined,
  rects: readonly OverlayRect[] | null | undefined,
  show: boolean,
): ImageOverlay {
  if (!observation) {
    return {
      roi: null,
      suggestion: null,
      bgRects: show && rects != null && rects.length > 0
        ? rects.map((rect) => ({ x0: rect.x0, y0: rect.y0, width: rect.width, height: rect.height }))
        : [],
      activeBgRectIndex: null,
      centroid: null,
      ellipse: null,
      fitEllipse: null,
    };
  }
  const overlay = causticFrameOverlay(observation);
  if (!show || rects == null || rects.length === 0) return overlay;
  return {
    ...overlay,
    bgRects: rects.map((rect) => ({ x0: rect.x0, y0: rect.y0, width: rect.width, height: rect.height })),
  };
}

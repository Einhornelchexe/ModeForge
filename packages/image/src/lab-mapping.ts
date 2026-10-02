import { dmath } from "../../core/src/index.ts";
import type { LabAxisMapping, PhysicalLabCovariance } from "../../caustic/src/contracts.ts";
import type { ImageCalibration } from "./contracts.ts";

// Camera -> laboratory mapping of the caustic path (Pack-1-Plan v6
// section 2.2).
//
//   S = 1e-3 * diag(p_x_um, p_y_um)        pixel pitch, in millimetres per pixel
//   X = [[0,1],[1,0]] when swapXY, else I  image axis reordering
//   F = diag(+-1, +-1)                     axis signs (raster y grows downward)
//   P = F X,   T = P S
//   mu_lab = T mu_px + o,   C_lab = T C_px T^T
//
// The ORDER is PS, never SP: the pitch belongs to the IMAGE axes and the
// reordering happens afterwards. On an anisotropic pitch with a swap the two
// orders differ by the pitch ratio, so this is a structural choice and not a
// convention (pin P-2.2c).
//
// This module never touches mapMomentsToPhysical in reporting.ts. That function
// keeps computing S C S^T with a principal-axis decomposition in micrometres,
// and its angle stays an image-coordinate value. The caustic fits laboratory
// X/Y and therefore needs a different, signed 2x2 - not a rotated pair.

/** 2x2 mapping matrix T, row-major. */
export type LabTransform = {
  t00: number;
  t01: number;
  t10: number;
  t11: number;
};

export type PixelMomentSummary = {
  centroidXPx: number;
  centroidYPx: number;
  covXxPx2: number;
  covYyPx2: number;
  covXyPx2: number;
};

function validateCalibration(calibration: ImageCalibration): void {
  if (!Number.isFinite(calibration.pixelPitchUmX) || calibration.pixelPitchUmX <= 0) {
    throw new RangeError("pixelPitchUmX must be a positive finite number");
  }
  if (!Number.isFinite(calibration.pixelPitchUmY) || calibration.pixelPitchUmY <= 0) {
    throw new RangeError("pixelPitchUmY must be a positive finite number");
  }
}

/** T = P S with P = F X (Pack-1-Plan v6 section 2.2). */
export function labTransform(calibration: ImageCalibration, mapping: LabAxisMapping): LabTransform {
  validateCalibration(calibration);
  // Millimetres per pixel along the IMAGE axes.
  const sx = 1e-3 * calibration.pixelPitchUmX;
  const sy = 1e-3 * calibration.pixelPitchUmY;
  const fx = mapping.flipX ? -1 : 1;
  const fy = mapping.flipY ? -1 : 1;
  if (mapping.swapXY) {
    // X S = [[0, sy], [sx, 0]]; F scales the rows.
    return { t00: 0, t01: fx * sy, t10: fy * sx, t11: 0 };
  }
  return { t00: fx * sx, t01: 0, t10: 0, t11: fy * sy };
}

/**
 * Which image axis feeds each laboratory axis. A pure swap/flip mapping keeps
 * the two axes separable, which is what lets the coverage and resolution gates
 * speak about laboratory X and Y while measuring image rows and columns.
 */
export function labAxisSources(mapping: LabAxisMapping): { labX: "x" | "y"; labY: "x" | "y" } {
  return mapping.swapXY ? { labX: "y", labY: "x" } : { labX: "x", labY: "y" };
}

/** mu_lab = T mu_px + o, C_lab = T C_px T^T. */
export function mapCovarianceToLab(
  momentsPx: PixelMomentSummary,
  calibration: ImageCalibration,
  mapping: LabAxisMapping,
): PhysicalLabCovariance {
  const t = labTransform(calibration, mapping);
  const { t00, t01, t10, t11 } = t;
  const cxx = momentsPx.covXxPx2;
  const cyy = momentsPx.covYyPx2;
  const cxy = momentsPx.covXyPx2;

  // T C T^T written out; with a diagonal or anti-diagonal T two of the four
  // products vanish, but the general form keeps the code honest if P ever
  // grows a rotation.
  const m00 = t00 * cxx + t01 * cxy;
  const m01 = t00 * cxy + t01 * cyy;
  const m10 = t10 * cxx + t11 * cxy;
  const m11 = t10 * cxy + t11 * cyy;

  const covXx = m00 * t00 + m01 * t01;
  const covXy = m00 * t10 + m01 * t11;
  const covYy = m10 * t10 + m11 * t11;

  return {
    frame: "beamline-xy",
    centroidXmm: t00 * momentsPx.centroidXPx + t01 * momentsPx.centroidYPx + mapping.offsetXmm,
    centroidYmm: t10 * momentsPx.centroidXPx + t11 * momentsPx.centroidYPx + mapping.offsetYmm,
    covXxMm2: covXx,
    covYyMm2: covYy,
    covXyMm2: covXy,
  };
}

/**
 * Laboratory-axis sigma of a mapped covariance, expressed in PIXELS of the
 * image axis that feeds it (Pack-1-Plan v6 section 2.4: sigma_x_px =
 * sqrt(C_xx) / p_x after T). Returns null when the variance is not positive.
 */
export function labSigmaPixels(
  lab: PhysicalLabCovariance,
  calibration: ImageCalibration,
  mapping: LabAxisMapping,
): { sigmaPxX: number | null; sigmaPxY: number | null } {
  const sources = labAxisSources(mapping);
  const pitchMm = {
    x: 1e-3 * calibration.pixelPitchUmX,
    y: 1e-3 * calibration.pixelPitchUmY,
  };
  const sigmaOf = (variance: number, axis: "x" | "y"): number | null => {
    if (!Number.isFinite(variance) || variance <= 0) return null;
    const sigma = dmath.sqrt(variance) / pitchMm[axis];
    return Number.isFinite(sigma) ? sigma : null;
  };
  return {
    sigmaPxX: sigmaOf(lab.covXxMm2, sources.labX),
    sigmaPxY: sigmaOf(lab.covYyMm2, sources.labY),
  };
}

/**
 * Smallest eigenvalue of the PIXEL-space covariance, as a sigma in pixels.
 * The third resolution quantity of Pack-1-Plan v6 section 2.4: a tilted,
 * nearly line-shaped beam can carry sigma_x = sigma_y = 3 px while its minor
 * axis is half a pixel wide, and a laboratory-axis-only gate would pass it.
 */
export function minorSigmaPixels(momentsPx: PixelMomentSummary): number | null {
  const mean = (momentsPx.covXxPx2 + momentsPx.covYyPx2) / 2;
  const half = (momentsPx.covXxPx2 - momentsPx.covYyPx2) / 2;
  const discriminant = dmath.sqrt(half * half + momentsPx.covXyPx2 * momentsPx.covXyPx2);
  const lambdaMinor = mean - discriminant;
  if (!Number.isFinite(lambdaMinor) || lambdaMinor < 0) return null;
  return dmath.sqrt(lambdaMinor);
}

import { dmath } from "../../core/src/index.ts";
import type { AperturePlaneResult, BeamInput, BeamlineComponent } from "../../core/src/index.ts";
import { walkAperturePlanes } from "../../optics/src/aperture-planes.ts";
import { eigenvaluesSym2 } from "./group.ts";
import {
  RECOVERY_REASON_APERTURE_COUPLING_UNRESOLVED,
  type AssessRecoveryApertureInput,
  type AssessRecoveryApertureResult,
  type MomentBeam,
} from "./recovery-contracts.ts";
import type { MeasurementTrain, MeasurementTrainOptic } from "./train.ts";

function opticHasDeclaredAperture(optic: MeasurementTrainOptic): boolean {
  if (optic.kind === "surface-stack") {
    return optic.surfaces.some((surface) => surface.apertureRadiusMm !== undefined);
  }
  return optic.apertureRadiusMm !== undefined;
}

function opticComponent(optic: MeasurementTrainOptic): BeamlineComponent | undefined {
  if (optic.kind === "thin-lens") {
    return {
      id: "train-optic",
      kind: "thin-lens",
      focalLengthMm: optic.focalLengthMm,
      apertureRadiusMm: optic.apertureRadiusMm,
    };
  }
  if (optic.kind === "surface-stack") {
    return {
      id: "train-optic",
      kind: "surface-stack",
      name: optic.name,
      surfaces: optic.surfaces.map((surface) => ({
        radiusMm: surface.radiusMm,
        thicknessAfterMm: surface.thicknessAfterMm,
        refractiveIndexAfter: surface.refractiveIndexAfter,
        apertureRadiusMm: surface.apertureRadiusMm,
        materialAfter: surface.materialAfter,
      })),
    };
  }
  // Cylindrical optics are rejected before clear aperture evaluation
  return undefined;
}

/**
 * Pure evaluation of measurement-train aperture clearance for recovered beams (H-03).
 *
 * Today's default check evaluates aperture clearance using only the larger of the two
 * coordinate axes: max(wx, wy). For a rotated elliptical beam, this can report a false
 * safety margin (e.g. 1.25 risk) while the actual principal-axis radius clips the aperture
 * (0.907 clipped).
 *
 * This function enforces conservative clearance bounds:
 * 1. If spatial cross moments are supplied, the principal-axis eigenradius w_max is computed.
 *    Proven clipping (marginEigen < 1) yields status: 'clipped' and blocks source adoption.
 *    The cross moment is stated at the source reference plane and changes under propagation,
 *    so it only decides planes at z = 0; every downstream plane falls back to rule 2.
 * 2. The trace-bound marginLower = r_ap / sqrt(wx^2 + wy^2) is evaluated at every plane - also
 *    when cross moments are supplied, which keeps the check conservative (production callers
 *    supply none). If marginLower < 1 while nothing is proven clipped, clipping cannot be ruled
 *    out for a rotated beam: status is 'risk' with reason 'aperture-coupling-unresolved',
 *    blocking source adoption.
 * 3. Only when marginLower >= 1 can clipping be ruled out for arbitrary beam orientations.
 *    If 1 <= marginLower < 1.5, status is 'risk' with 'aperture-risk', allowing review.
 * 4. If marginLower >= 1.5, status is 'clear' and source adoption is allowed.
 */
export function assessRecoveryAperture(
  input: AssessRecoveryApertureInput,
): AssessRecoveryApertureResult {
  const { source, train, spatialCrossMoments } = input;

  if (!opticHasDeclaredAperture(train.optic)) {
    return {
      status: "not-declared",
      minMarginModel: null,
      minMarginLower: null,
      sourceAllowed: true,
      reasons: ["not-declared"],
      bindingPlane: null,
    };
  }

  const component = opticComponent(train.optic);
  if (component === undefined) {
    return {
      status: "unavailable",
      minMarginModel: null,
      minMarginLower: null,
      sourceAllowed: false,
      reasons: ["unavailable"],
      bindingPlane: null,
    };
  }

  const components: BeamlineComponent[] = [
    { id: "train-object-side", kind: "free-space", lengthMm: train.sourceToEntryMm },
    component,
  ];

  let planes: AperturePlaneResult[];
  try {
    planes = walkAperturePlanes({ version: "0.1", beam: source as BeamInput, components });
  } catch {
    return {
      status: "unavailable",
      minMarginModel: null,
      minMarginLower: null,
      sourceAllowed: false,
      reasons: ["unavailable"],
      bindingPlane: null,
    };
  }

  if (planes.length === 0) {
    return {
      status: "not-declared",
      minMarginModel: null,
      minMarginLower: null,
      sourceAllowed: true,
      reasons: ["not-declared"],
      bindingPlane: null,
    };
  }

  let minMarginModel = Number.POSITIVE_INFINITY;
  let minMarginLower = Number.POSITIVE_INFINITY;
  let binding = planes[0];

  for (const plane of planes) {
    if (plane.marginModel < minMarginModel) {
      minMarginModel = plane.marginModel;
    }
    if (plane.marginLower < minMarginLower) {
      minMarginLower = plane.marginLower;
    }
    if (plane.marginModel < binding.marginModel) {
      binding = plane;
    }
  }

  const bindingPlane = {
    componentId: binding.componentId,
    surfaceIndex: binding.surfaceIndex,
    plane: binding.plane,
    marginModel: binding.marginModel,
  };

  const hasCovXy = spatialCrossMoments?.covXyMm2 !== undefined && spatialCrossMoments.covXyMm2 !== null;
  const covXy = hasCovXy ? Number(spatialCrossMoments!.covXyMm2) : 0;

  let isClippedByEigen = false;
  let minMarginEigen = Number.POSITIVE_INFINITY;
  if (hasCovXy) {
    for (const plane of planes) {
      if (plane.zMm !== 0) continue;
      const halfRadiusX = plane.radiusXmm / 2;
      const halfRadiusY = plane.radiusYmm / 2;
      const cxx = halfRadiusX * halfRadiusX;
      const cyy = halfRadiusY * halfRadiusY;
      const eigen = eigenvaluesSym2([cxx, cyy, covXy]);
      const wMax = 2 * dmath.sqrt(Math.max(0, eigen.max));
      const marginEigen = plane.apertureRadiusMm / wMax;
      if (marginEigen < minMarginEigen) {
        minMarginEigen = marginEigen;
      }
      if (marginEigen < 1) {
        isClippedByEigen = true;
      }
    }
  }

  const isClippedByModel = minMarginModel < 1;

  if (isClippedByModel || isClippedByEigen) {
    return {
      status: "clipped",
      minMarginModel,
      minMarginLower,
      sourceAllowed: false,
      reasons: ["aperture-clipped"],
      bindingPlane,
    };
  }

  if (minMarginLower < 1) {
    // Clipping cannot be ruled out for a rotated beam; blocks source adoption
    return {
      status: "risk",
      minMarginModel,
      minMarginLower,
      sourceAllowed: false,
      reasons: [RECOVERY_REASON_APERTURE_COUPLING_UNRESOLVED, "aperture-risk"],
      bindingPlane,
    };
  }

  if (minMarginLower < 1.5 || (hasCovXy && minMarginEigen < 1.5)) {
    return {
      status: "risk",
      minMarginModel,
      minMarginLower,
      sourceAllowed: true,
      reasons: ["aperture-risk"],
      bindingPlane,
    };
  }

  return {
    status: "clear",
    minMarginModel,
    minMarginLower,
    sourceAllowed: true,
    reasons: [],
    bindingPlane,
  };
}

import { dmath, type AperturePlaneResult, type BeamlineComponent, type BeamlineInput } from "../../core/src/index.ts";
import { radiusFromQ, transformQ } from "./gaussian.ts";
import { freeSpaceMatrix, IDENTITY_MATRIX, refractiveSurfaceMatrix, thinLensMatrix, type AbcdMatrix } from "./matrix.ts";
import { initialAxisStates, type AxisState } from "./simulate.ts";
import { stackOpticFromComponent, thickSphericalLensStack } from "./surface-stack.ts";

// Aperture planes: beam radii and clear-aperture margins surface by surface.
//
// simulateBeamline composes ONE matrix per component and reads the beam radius
// at component boundaries only, where the beam is always in air. Inside glass
// that shortcut is invisible but wrong: the real-angle q parameter carries the
// local wavelength lambda_0 / n, so a radius read without the local index comes
// out too large by sqrt(n) (n = 1.5: +22.5 %), the margin too small by ~18 %,
// and the clipped verdict systematically wrong.
//
// walkAperturePlanes therefore repeats the propagation surface by surface in the
// real-angle convention of the existing code (refractiveSurfaceMatrix with
// d = n_before / n_after and PHYSICAL thicknesses, exactly as
// surfaceStackMatrix composes it) and evaluates every radius with the local
// index. It is purely additive: simulateBeamline keeps its own composite path,
// so all existing envelopes, matrices, waists and apertureMargin values stay
// bit-identical. Because the two paths multiply the same factors in a different
// order, a plane radius may differ from the composite radius in the last bits;
// the walker never feeds the envelope.
//
// Only planes with a DECLARED clear aperture are reported, so apertureRadiusMm
// is always finite and status always decided. Intermediate planes inside a
// medium (a focus between two surfaces) are not sampled.

type MediumSurface = {
  radiusMm: number | "Infinity";
  thicknessAfterMm: number;
  refractiveIndexAfter: number;
  apertureRadiusMm?: number;
};

type ComponentWalk =
  // pure propagation; free space carries no declared aperture and no plane
  | { kind: "gap"; matrix: AbcdMatrix; lengthMm: number }
  // zero-length element that leaves the beam radius untouched: one plane
  | { kind: "thin"; matrixX: AbcdMatrix; matrixY: AbcdMatrix; apertureRadiusMm?: number }
  // refractive surfaces with media in between: entry, per surface, exit
  | { kind: "surfaces"; surfaces: MediumSurface[]; apertureRadiusMm?: number };

// The matrices below must stay the ones matrixForComponent uses, otherwise the
// walker would drift away from the envelope it annotates.
function componentWalk(component: BeamlineComponent): ComponentWalk {
  if (component.kind === "free-space") {
    // a free-space span with an index keeps the existing reduced length; it has
    // no surfaces and no aperture, so no radius is ever read inside it
    return { kind: "gap", matrix: freeSpaceMatrix(component.lengthMm / (component.refractiveIndex ?? 1)), lengthMm: component.lengthMm };
  }
  if (component.kind === "thin-lens") {
    const matrix = thinLensMatrix(component.focalLengthMm);
    return { kind: "thin", matrixX: matrix, matrixY: matrix, apertureRadiusMm: component.apertureRadiusMm };
  }
  if (component.kind === "cylindrical-lens") {
    const matrix = thinLensMatrix(component.focalLengthMm);
    return {
      kind: "thin",
      matrixX: component.axis === "x" ? matrix : IDENTITY_MATRIX,
      matrixY: component.axis === "y" ? matrix : IDENTITY_MATRIX,
      apertureRadiusMm: component.apertureRadiusMm,
    };
  }
  if (component.kind === "aperture") {
    return { kind: "thin", matrixX: IDENTITY_MATRIX, matrixY: IDENTITY_MATRIX, apertureRadiusMm: component.apertureRadiusMm };
  }
  if (component.kind === "slab") {
    // a homogeneous slab is two plane surfaces, the first into the medium and
    // the second back into air; the clear aperture of the component holds at
    // both of them
    return {
      kind: "surfaces",
      apertureRadiusMm: component.apertureRadiusMm,
      surfaces: [
        {
          radiusMm: "Infinity",
          thicknessAfterMm: component.thicknessMm,
          refractiveIndexAfter: component.refractiveIndex,
          apertureRadiusMm: component.apertureRadiusMm,
        },
        { radiusMm: "Infinity", thicknessAfterMm: 0, refractiveIndexAfter: 1, apertureRadiusMm: component.apertureRadiusMm },
      ],
    };
  }
  if (component.kind === "thick-lens") {
    return {
      kind: "surfaces",
      apertureRadiusMm: component.apertureRadiusMm,
      surfaces: thickSphericalLensStack({
        id: component.id,
        radius1Mm: component.radius1Mm,
        radius2Mm: component.radius2Mm,
        thicknessMm: component.thicknessMm,
        refractiveIndex: component.refractiveIndex,
        apertureRadiusMm: component.apertureRadiusMm,
      }).surfaces,
    };
  }
  if (component.kind === "surface-stack") {
    // the component declares no aperture of its own; each surface may
    return { kind: "surfaces", surfaces: stackOpticFromComponent(component).surfaces };
  }
  const unsupported: never = component;
  throw new RangeError(`unsupported component kind ${String((unsupported as BeamlineComponent).kind)}`);
}

function planeResult(
  componentId: string,
  surfaceIndex: number,
  plane: "entry" | "surface" | "exit",
  zMm: number,
  refractiveIndex: number,
  apertureRadiusMm: number,
  axis: { x: AxisState; y?: AxisState },
  crossMomentUnknown: boolean,
): AperturePlaneResult {
  const radiusXmm = radiusFromQ(axis.x.q, axis.x.wavelengthUm, axis.x.m2, refractiveIndex);
  // a beam without a separate y axis is round, so both margins read the same
  // radius twice: marginLower then equals marginModel / sqrt(2)
  const radiusYmm = axis.y ? radiusFromQ(axis.y.q, axis.y.wavelengthUm, axis.y.m2, refractiveIndex) : radiusXmm;
  const marginModel = apertureRadiusMm / Math.max(radiusXmm, radiusYmm);
  const radiusSum = radiusXmm * radiusXmm + radiusYmm * radiusYmm;
  const marginLower = apertureRadiusMm / dmath.sqrt(radiusSum);
  // marginLower never decides clipping, but for an unknown cross moment it bounds
  // clearance, so such a beam is never clear below marginLower 1.5.
  const status = marginModel < 1
    ? "clipped"
    : crossMomentUnknown && marginLower < 1.5
      ? "risk"
      : marginModel < 1.5
        ? "risk"
        : "clear";
  return {
    componentId,
    surfaceIndex,
    plane,
    zMm,
    refractiveIndex,
    apertureRadiusMm,
    radiusXmm,
    radiusYmm,
    marginModel,
    marginLower,
    status,
  };
}

// Every plane of the beamline that carries a declared clear aperture, in
// propagation order. The walker only throws for inputs validateBeamlineInput
// already rejects (zero surface radius, non-positive index, zero focal length,
// non-finite length), and simulateBeamline validates before it calls.
export function walkAperturePlanes(input: BeamlineInput): AperturePlaneResult[] {
  const axis = initialAxisStates(input);
  const crossMomentUnknown = input.beam.kind === "moment" && input.beam.d4SigmaDiameterYmm !== undefined;
  const planes: AperturePlaneResult[] = [];
  let z = 0;

  for (const component of input.components) {
    // seed the y axis where the main loop seeds it, so a round beam meeting a
    // cylindrical lens splits at the same place
    if (component.kind === "cylindrical-lens" && !axis.y) {
      axis.y = { q: { ...axis.x.q }, wavelengthUm: axis.x.wavelengthUm, m2: axis.x.m2 };
    }
    const walk = componentWalk(component);

    if (walk.kind === "gap") {
      axis.x.q = transformQ(axis.x.q, walk.matrix);
      if (axis.y) axis.y.q = transformQ(axis.y.q, walk.matrix);
      z += walk.lengthMm;
      continue;
    }

    if (walk.kind === "thin") {
      // a thin element leaves the beam radius unchanged, so the plane is read
      // in front of it
      if (walk.apertureRadiusMm !== undefined) {
        planes.push(planeResult(component.id, -1, "entry", z, 1, walk.apertureRadiusMm, axis, crossMomentUnknown));
      }
      axis.x.q = transformQ(axis.x.q, walk.matrixX);
      if (axis.y) axis.y.q = transformQ(axis.y.q, walk.matrixY);
      continue;
    }

    // index of the medium the beam is currently in; components sit in air
    let refractiveIndex = 1;
    if (walk.apertureRadiusMm !== undefined) {
      planes.push(planeResult(component.id, -1, "entry", z, refractiveIndex, walk.apertureRadiusMm, axis, crossMomentUnknown));
    }
    for (const [index, surface] of walk.surfaces.entries()) {
      const surfaceMatrix = refractiveSurfaceMatrix(surface.radiusMm, refractiveIndex, surface.refractiveIndexAfter);
      axis.x.q = transformQ(axis.x.q, surfaceMatrix);
      if (axis.y) axis.y.q = transformQ(axis.y.q, surfaceMatrix);
      refractiveIndex = surface.refractiveIndexAfter;
      // the radius is continuous across a surface, so this plane also reports
      // the entry side of the surface
      if (surface.apertureRadiusMm !== undefined) {
        planes.push(planeResult(component.id, index, "surface", z, refractiveIndex, surface.apertureRadiusMm, axis, crossMomentUnknown));
      }
      if (surface.thicknessAfterMm !== 0) {
        const gapMatrix = freeSpaceMatrix(surface.thicknessAfterMm);
        axis.x.q = transformQ(axis.x.q, gapMatrix);
        if (axis.y) axis.y.q = transformQ(axis.y.q, gapMatrix);
        z += surface.thicknessAfterMm;
      }
    }
    if (walk.apertureRadiusMm !== undefined) {
      planes.push(planeResult(component.id, -1, "exit", z, refractiveIndex, walk.apertureRadiusMm, axis, crossMomentUnknown));
    }
  }

  return planes;
}

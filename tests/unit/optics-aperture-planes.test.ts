import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { validateBeamlineInput, type BeamlineComponent, type BeamlineInput, type BeamlineResult } from "../../packages/core/src/index.ts";
import {
  freeSpaceMatrix,
  qAtZ,
  radiusFromQ,
  refractiveSurfaceMatrix,
  simulateBeamline,
  transformQ,
  walkAperturePlanes,
  type AbcdMatrix,
} from "../../packages/optics/src/index.ts";

// Pack 1 stage 1B-B: aperture planes with the refractive index.
//
// walkAperturePlanes repeats the beamline propagation surface by surface in the
// real-angle convention (refractiveSurfaceMatrix with d = n_before / n_after,
// physical thicknesses) and reads every radius with the LOCAL index, which the
// component-composite path of simulateBeamline cannot do because it only ever
// looks at component boundaries in air.

const exampleProject = (name: string): { beam: unknown; beamline: unknown; pulses?: unknown } =>
  JSON.parse(readFileSync(new URL(`../../examples/${name}`, import.meta.url), "utf8")) as {
    beam: unknown;
    beamline: unknown;
    pulses?: unknown;
  };

const doublet: Extract<BeamlineComponent, { kind: "surface-stack" }> = {
  id: "DBL1",
  kind: "surface-stack",
  surfaces: [
    { radiusMm: 62.75, thicknessAfterMm: 4, refractiveIndexAfter: 1.8, apertureRadiusMm: 12.7, materialAfter: "S-LAH64" },
    { radiusMm: -45.71, thicknessAfterMm: 2.5, refractiveIndexAfter: 1.74, apertureRadiusMm: 12.7, materialAfter: "N-SF11" },
    { radiusMm: -128.23, thicknessAfterMm: 0, refractiveIndexAfter: 1, apertureRadiusMm: 12.7, materialAfter: "AIR" },
  ],
};

const tightDoublet = JSON.parse(JSON.stringify(doublet)) as typeof doublet;
tightDoublet.surfaces[1].apertureRadiusMm = 0.2;

// ---------------------------------------------------------------------------
// O-8.1 — the two margins and the plane status
// ---------------------------------------------------------------------------

test("O-8.1 round beam with r_ap = 1.3 w is risk on m_model and is NOT clipped by m_lower", () => {
  const waistRadiusMm = 0.4;
  const result = simulateBeamline({
    version: "0.1",
    beam: { kind: "gaussian", wavelengthUm: 1.064, waistRadiusMm, waistPositionMm: 0 },
    components: [{ id: "stop", kind: "aperture", apertureRadiusMm: 1.3 * waistRadiusMm }],
  });
  const planes = result.aperturePlanes ?? [];
  assert.equal(planes.length, 1, "an aperture is exactly one plane");
  const plane = planes[0];
  assert.equal(plane.radiusXmm, waistRadiusMm, "the stop sits at the waist");
  assert.equal(plane.radiusYmm, waistRadiusMm, "a round beam reports the same radius on both axes");
  assert.ok(Math.abs(plane.marginModel - 1.3) < 1e-12, `m_model ${plane.marginModel}`);
  // m_lower = r_ap / sqrt(wx^2 + wy^2) = 1.3 / sqrt(2)
  assert.ok(Math.abs(plane.marginLower - 0.9192388155425117) < 1e-12, `m_lower ${plane.marginLower}`);
  assert.equal(plane.status, "risk");
  // the retracted v5 rule used m_lower as the clipping criterion, which would
  // have called this ordinary design clipped
  assert.ok(plane.marginLower < 1, "m_lower below 1 must not decide the status");
});

test("O-8.1 the plane status boundaries follow m_model at 1 and 1.5", () => {
  const waistRadiusMm = 0.4;
  const statusFor = (factor: number): string => {
    const result = simulateBeamline({
      version: "0.1",
      beam: { kind: "gaussian", wavelengthUm: 1.064, waistRadiusMm, waistPositionMm: 0 },
      components: [{ id: "stop", kind: "aperture", apertureRadiusMm: factor * waistRadiusMm }],
    });
    return (result.aperturePlanes ?? [])[0].status;
  };
  assert.equal(statusFor(0.9), "clipped");
  assert.equal(statusFor(1.2), "risk");
  assert.equal(statusFor(1.49), "risk");
  assert.equal(statusFor(2), "clear");
});

// ---------------------------------------------------------------------------
// O-8.2 — radii inside a medium use the local refractive index
// ---------------------------------------------------------------------------

const SLAB_THICKNESS_MM = 20;
const SLAB_INDEX = 1.5;
const SLAB_WAIST_MM = 0.05;
const SLAB_WAVELENGTH_UM = 1.064;

test("O-8.2 slab n = 1.5, t = 20 mm: local-index radii are 0.050000 and 0.103232 mm (naive 0.061237 / 0.126433)", () => {
  // q at the waist, which sits ON the entry face of the slab
  let q = qAtZ(0, SLAB_WAIST_MM, SLAB_WAVELENGTH_UM, 1);
  q = transformQ(q, refractiveSurfaceMatrix("Infinity", 1, SLAB_INDEX));
  // inside the glass the q parameter carries the Rayleigh range OF THE MEDIUM
  assert.ok(Math.abs(q.im - 11.072342529099365) < 1e-9, `Rayleigh range in the medium ${q.im}`);

  const behindSurface1 = radiusFromQ(q, SLAB_WAVELENGTH_UM, 1, SLAB_INDEX);
  const behindSurface1Naive = radiusFromQ(q, SLAB_WAVELENGTH_UM, 1);
  assert.ok(Math.abs(behindSurface1 - 0.05) < 1e-6, `behind surface 1 ${behindSurface1}`);
  assert.ok(Math.abs(behindSurface1Naive - 0.061237) < 1e-6, `behind surface 1 without n ${behindSurface1Naive}`);

  q = transformQ(q, freeSpaceMatrix(SLAB_THICKNESS_MM));
  const beforeSurface2 = radiusFromQ(q, SLAB_WAVELENGTH_UM, 1, SLAB_INDEX);
  const beforeSurface2Naive = radiusFromQ(q, SLAB_WAVELENGTH_UM, 1);
  assert.ok(Math.abs(beforeSurface2 - 0.103232) < 1e-6, `before surface 2 ${beforeSurface2}`);
  assert.ok(Math.abs(beforeSurface2Naive - 0.126433) < 1e-6, `before surface 2 without n ${beforeSurface2Naive}`);

  // the naive read is exactly sqrt(n) too large, which is the systematic error
  // the local index removes
  assert.ok(Math.abs(behindSurface1Naive / behindSurface1 - Math.sqrt(SLAB_INDEX)) < 1e-12);
  assert.ok(Math.abs(beforeSurface2Naive / beforeSurface2 - Math.sqrt(SLAB_INDEX)) < 1e-12);

  // and it agrees with the reduced convention freeSpace(t / n) the existing
  // component path uses
  const reduced = transformQ(qAtZ(0, SLAB_WAIST_MM, SLAB_WAVELENGTH_UM, 1), freeSpaceMatrix(SLAB_THICKNESS_MM / SLAB_INDEX));
  assert.ok(Math.abs(radiusFromQ(reduced, SLAB_WAVELENGTH_UM, 1) - beforeSurface2) < 1e-15);
});

test("O-8.2 walkAperturePlanes reports the same slab radii, and the entry surface carries n = 1.5", () => {
  const result = simulateBeamline({
    version: "0.1",
    beam: { kind: "gaussian", wavelengthUm: SLAB_WAVELENGTH_UM, waistRadiusMm: SLAB_WAIST_MM, waistPositionMm: 0 },
    components: [
      { id: "slab", kind: "slab", thicknessMm: SLAB_THICKNESS_MM, refractiveIndex: SLAB_INDEX, apertureRadiusMm: 0.5 },
    ],
  });
  const planes = result.aperturePlanes ?? [];
  // a homogeneous slab is two plane surfaces, so it reports entry, both
  // surfaces and exit
  assert.deepEqual(
    planes.map((plane) => [plane.plane, plane.surfaceIndex, plane.refractiveIndex, plane.zMm]),
    [
      ["entry", -1, 1, 0],
      ["surface", 0, SLAB_INDEX, 0],
      ["surface", 1, 1, SLAB_THICKNESS_MM],
      ["exit", -1, 1, SLAB_THICKNESS_MM],
    ],
  );
  assert.ok(Math.abs(planes[1].radiusXmm - 0.05) < 1e-6, `behind surface 1 ${planes[1].radiusXmm}`);
  assert.ok(Math.abs(planes[2].radiusXmm - 0.103232) < 1e-6, `at surface 2 ${planes[2].radiusXmm}`);
  // the radius is continuous across a surface, so the plane behind surface 2
  // also reports the value in front of it
  assert.equal(planes[2].radiusXmm, planes[3].radiusXmm);
  assert.equal(planes[0].radiusXmm, planes[1].radiusXmm);
});

test("O-8.2 radiusFromQ keeps the historical expression for n = 1 and rejects a non-positive index", () => {
  const q = qAtZ(120, 0.3, 1.064, 1.4);
  assert.equal(radiusFromQ(q, 1.064, 1.4, 1), radiusFromQ(q, 1.064, 1.4), "n = 1 is the default path, bit for bit");
  assert.throws(() => radiusFromQ(q, 1.064, 1.4, 0), RangeError);
  assert.throws(() => radiusFromQ(q, 1.064, 1.4, -1.5), RangeError);
  assert.throws(() => radiusFromQ(q, 1.064, 1.4, Number.NaN), RangeError);
});

// ---------------------------------------------------------------------------
// plane inventory
// ---------------------------------------------------------------------------

test("aperture planes: a thick lens reports entry, both surfaces and exit", () => {
  const result = simulateBeamline({
    version: "0.1",
    beam: { kind: "gaussian", wavelengthUm: 1.064, waistRadiusMm: 0.5, waistPositionMm: 0 },
    components: [
      { id: "TL", kind: "thick-lens", radius1Mm: 50, radius2Mm: -50, thicknessMm: 5, refractiveIndex: 1.5, apertureRadiusMm: 12 },
    ],
  });
  const planes = result.aperturePlanes ?? [];
  assert.deepEqual(
    planes.map((plane) => [plane.plane, plane.surfaceIndex, plane.refractiveIndex, plane.zMm]),
    [
      ["entry", -1, 1, 0],
      ["surface", 0, 1.5, 0],
      ["surface", 1, 1, 5],
      ["exit", -1, 1, 5],
    ],
  );
  for (const plane of planes) assert.equal(plane.apertureRadiusMm, 12, "the component aperture holds at every plane");
  // the radius is continuous across the first surface even though it is curved
  assert.ok(Math.abs(planes[1].radiusXmm - planes[0].radiusXmm) < 1e-15);
});

test("aperture planes: components and surfaces without a declared aperture produce no entry", () => {
  const result = simulateBeamline({
    version: "0.1",
    beam: { kind: "gaussian", wavelengthUm: 1.064, waistRadiusMm: 0.5, waistPositionMm: 0 },
    components: [
      { id: "d1", kind: "free-space", lengthMm: 40 },
      { id: "water", kind: "free-space", lengthMm: 30, refractiveIndex: 1.33 },
      { id: "lens", kind: "thin-lens", focalLengthMm: 200 },
      { id: "window", kind: "slab", thicknessMm: 3, refractiveIndex: 1.45 },
    ],
  });
  assert.equal(result.aperturePlanes, undefined, "a beamline without a single declared aperture keeps its old shape");
  assert.equal(walkAperturePlanes({
    version: "0.1",
    beam: { kind: "gaussian", wavelengthUm: 1.064, waistRadiusMm: 0.5, waistPositionMm: 0 },
    components: [{ id: "d1", kind: "free-space", lengthMm: 40 }],
  }).length, 0);
  for (const component of result.components) assert.equal(component.bindingPlane, undefined);
});

test("aperture planes: a partially apertured surface stack only reports the surfaces that declare one", () => {
  const partial = JSON.parse(JSON.stringify(doublet)) as typeof doublet;
  delete partial.surfaces[0].apertureRadiusMm;
  const result = simulateBeamline({
    version: "0.1",
    beam: { kind: "gaussian", wavelengthUm: 1.064, waistRadiusMm: 0.3, waistPositionMm: 0 },
    components: [{ id: "d1", kind: "free-space", lengthMm: 20 }, partial],
  });
  const planes = result.aperturePlanes ?? [];
  // the stack declares no component-level aperture, so there is no entry and no
  // exit plane either
  assert.deepEqual(planes.map((plane) => [plane.plane, plane.surfaceIndex]), [
    ["surface", 1],
    ["surface", 2],
  ]);
  for (const plane of planes) assert.ok(Number.isFinite(plane.apertureRadiusMm) && plane.apertureRadiusMm > 0);
});

test("aperture planes: the binding plane of a surface stack is the surface tightest against its local radius", () => {
  const result = simulateBeamline({
    version: "0.1",
    beam: { kind: "gaussian", wavelengthUm: 1.064, waistRadiusMm: 0.3, waistPositionMm: 0 },
    components: [{ id: "d1", kind: "free-space", lengthMm: 20 }, tightDoublet],
  });
  const planes = (result.aperturePlanes ?? []).filter((plane) => plane.componentId === "DBL1");
  assert.equal(planes.length, 3, "one plane per surface");
  const binding = result.components.find((component) => component.componentId === "DBL1")?.bindingPlane;
  assert.deepEqual(binding?.surfaceIndex, 1, "surface 1 carries the 0.2 mm aperture");
  assert.equal(binding?.plane, "surface");
  const tightest = planes.reduce((min, plane) => (plane.marginModel < min.marginModel ? plane : min));
  assert.equal(binding?.marginModel, tightest.marginModel);
  assert.equal(tightest.status, "clipped", "0.2 mm against a 0.29 mm radius clips");
  // the surface radius must be read inside the n = 1.74 glass
  assert.equal(tightest.refractiveIndex, 1.74);
  // the wide doublet stays clear on every plane
  const wide = simulateBeamline({
    version: "0.1",
    beam: { kind: "gaussian", wavelengthUm: 1.064, waistRadiusMm: 0.3, waistPositionMm: 0 },
    components: [{ id: "d1", kind: "free-space", lengthMm: 20 }, doublet],
  });
  for (const plane of wide.aperturePlanes ?? []) assert.equal(plane.status, "clear");
});

test("aperture planes: the tightest plane of a component never contradicts the existing apertureMargin", () => {
  const result = simulateBeamline({
    version: "0.1",
    beam: { kind: "gaussian", wavelengthUm: 1.064, waistRadiusMm: 0.05, waistPositionMm: 0 },
    components: [
      { id: "slab", kind: "slab", thicknessMm: 20, refractiveIndex: 1.5, apertureRadiusMm: 0.5 },
      { id: "d", kind: "free-space", lengthMm: 30 },
      { id: "TL", kind: "thick-lens", radius1Mm: 80, radius2Mm: -80, thicknessMm: 4, refractiveIndex: 1.5, apertureRadiusMm: 0.9 },
    ],
  });
  for (const component of result.components) {
    if (component.apertureMargin === undefined) continue;
    assert.ok(component.bindingPlane !== undefined, `${component.componentId} has a binding plane`);
    // both look at the largest radius the component sees, so they agree to
    // rounding; the walker is allowed to differ in the last bits because it
    // multiplies the surface matrices in a different order
    const relative = Math.abs((component.bindingPlane?.marginModel ?? Number.NaN) - component.apertureMargin) / component.apertureMargin;
    assert.ok(relative < 1e-12, `${component.componentId}: ${component.bindingPlane?.marginModel} vs ${component.apertureMargin}`);
  }
});

test("aperture planes: a cylindrical lens separates the axes and a moment beam without Y falls back to X", () => {
  const result = simulateBeamline({
    version: "0.1",
    beam: { kind: "moment", wavelengthUm: 1.03, d4SigmaDiameterXmm: 0.8, waistPositionXmm: 0, m2x: 1.4 },
    components: [
      { id: "d1", kind: "free-space", lengthMm: 100 },
      { id: "cyl", kind: "cylindrical-lens", focalLengthMm: 200, axis: "y", apertureRadiusMm: 4 },
      { id: "d2", kind: "free-space", lengthMm: 150 },
      { id: "stop", kind: "aperture", apertureRadiusMm: 3 },
    ],
  });
  const planes = result.aperturePlanes ?? [];
  assert.equal(planes.length, 2);
  // at the cylindrical lens the seeded y axis still equals x
  assert.equal(planes[0].radiusXmm, planes[0].radiusYmm);
  // 150 mm behind it only the y axis has been focused
  assert.ok(planes[1].radiusYmm < planes[1].radiusXmm, `${planes[1].radiusYmm} < ${planes[1].radiusXmm}`);
  // and the plane radii track the envelope the main loop reports
  assert.ok(Math.abs(planes[1].radiusXmm - (result.envelope.radiusXmm.at(-1) ?? Number.NaN)) < 1e-12);
  assert.ok(Math.abs(planes[1].radiusYmm - (result.envelope.radiusYmm?.at(-1) ?? Number.NaN)) < 1e-12);
  // m_model takes the larger axis, m_lower the quadratic sum
  assert.ok(
    Math.abs(planes[1].marginModel - 3 / Math.max(planes[1].radiusXmm, planes[1].radiusYmm)) < 1e-15,
    "m_model uses max(wx, wy)",
  );
  assert.ok(
    Math.abs(planes[1].marginLower - 3 / Math.sqrt(planes[1].radiusXmm ** 2 + planes[1].radiusYmm ** 2)) < 1e-15,
    "m_lower uses sqrt(wx^2 + wy^2)",
  );
});

test("aperture planes: the walker only throws for input validateBeamlineInput already rejects", () => {
  const rejected: BeamlineInput[] = [
    {
      version: "0.1",
      beam: { kind: "gaussian", wavelengthUm: 1.064, waistRadiusMm: 0.3, waistPositionMm: 0 },
      components: [
        {
          id: "zero-radius",
          kind: "surface-stack",
          surfaces: [
            { radiusMm: 0, thicknessAfterMm: 4, refractiveIndexAfter: 1.5, apertureRadiusMm: 5 },
            { radiusMm: -50, thicknessAfterMm: 0, refractiveIndexAfter: 1, apertureRadiusMm: 5 },
          ],
        },
      ],
    },
    {
      version: "0.1",
      beam: { kind: "gaussian", wavelengthUm: 1.064, waistRadiusMm: 0.3, waistPositionMm: 0 },
      components: [{ id: "zero-index", kind: "slab", thicknessMm: 5, refractiveIndex: 0, apertureRadiusMm: 5 }],
    },
    {
      version: "0.1",
      beam: { kind: "gaussian", wavelengthUm: 1.064, waistRadiusMm: 0.3, waistPositionMm: 0 },
      components: [{ id: "zero-focal", kind: "thin-lens", focalLengthMm: 0, apertureRadiusMm: 5 }],
    },
    {
      version: "0.1",
      beam: { kind: "gaussian", wavelengthUm: 1.064, waistRadiusMm: 0.3, waistPositionMm: 0 },
      components: [{ id: "zero-index-gap", kind: "free-space", lengthMm: 10, refractiveIndex: 0 }],
    },
  ];
  for (const input of rejected) {
    assert.equal(validateBeamlineInput(input).ok, false, `${input.components[0].id} must be rejected`);
    // simulateBeamline validates first and never reaches the walker
    const result = simulateBeamline(input);
    assert.ok(result.warnings.some((entry) => entry.code === "INVALID_INPUT"));
    assert.equal(result.aperturePlanes, undefined);
  }
  // the walker itself would throw on exactly these, which is why it may only
  // run behind the validator
  assert.throws(() => walkAperturePlanes(rejected[0]), RangeError);
  assert.throws(() => walkAperturePlanes(rejected[1]), RangeError);
  assert.throws(() => walkAperturePlanes(rejected[2]), RangeError);
  assert.throws(() => walkAperturePlanes(rejected[3]), RangeError);
});

// ---------------------------------------------------------------------------
// O-5.5 — block-diagonal optics leaves the marginal blocks alone
// ---------------------------------------------------------------------------

function matrixToRows(matrix: AbcdMatrix): number[][] {
  return [
    [matrix.a, matrix.b],
    [matrix.c, matrix.d],
  ];
}

function multiply(left: number[][], right: number[][]): number[][] {
  return left.map((row) =>
    right[0].map((_, column) => row.reduce((sum, value, index) => sum + value * right[index][column], 0)),
  );
}

function transpose(matrix: number[][]): number[][] {
  return matrix[0].map((_, column) => matrix.map((row) => row[column]));
}

test("O-5.5 cross blocks do not touch the marginal blocks under block-diagonal optics", () => {
  // per-axis optics: a cylindrical lens focuses x only, so Mx and My differ
  const mx = multiply(matrixToRows(freeSpaceMatrix(80)), matrixToRows({ a: 1, b: 0, c: -1 / 120, d: 1 }));
  const my = matrixToRows(freeSpaceMatrix(80));
  const sigmaX = [
    [0.09, 0.0004],
    [0.0004, 1.1e-5],
  ];
  const sigmaY = [
    [0.04, -0.0002],
    [-0.0002, 7e-6],
  ];
  // arbitrary, clearly non-zero cross block between the x and y sub-vectors
  const cross = [
    [0.013, 0.00021],
    [-0.00017, 3.3e-6],
  ];
  const sigma = [
    [sigmaX[0][0], sigmaX[0][1], cross[0][0], cross[0][1]],
    [sigmaX[1][0], sigmaX[1][1], cross[1][0], cross[1][1]],
    [cross[0][0], cross[1][0], sigmaY[0][0], sigmaY[0][1]],
    [cross[0][1], cross[1][1], sigmaY[1][0], sigmaY[1][1]],
  ];
  const blockDiagonal = [
    [mx[0][0], mx[0][1], 0, 0],
    [mx[1][0], mx[1][1], 0, 0],
    [0, 0, my[0][0], my[0][1]],
    [0, 0, my[1][0], my[1][1]],
  ];
  const propagated = multiply(multiply(blockDiagonal, sigma), transpose(blockDiagonal));
  const marginalX = multiply(multiply(mx, sigmaX), transpose(mx));
  const marginalY = multiply(multiply(my, sigmaY), transpose(my));

  let worst = 0;
  for (const [row, column, expected] of [
    [0, 0, marginalX[0][0]],
    [0, 1, marginalX[0][1]],
    [1, 0, marginalX[1][0]],
    [1, 1, marginalX[1][1]],
    [2, 2, marginalY[0][0]],
    [2, 3, marginalY[0][1]],
    [3, 2, marginalY[1][0]],
    [3, 3, marginalY[1][1]],
  ] as Array<[number, number, number]>) {
    worst = Math.max(worst, Math.abs(propagated[row][column] - expected) / Math.abs(expected));
  }
  assert.ok(worst < 1e-15, `marginal blocks deviate by ${worst}`);
  // the test would be vacuous if the cross block were inert
  assert.ok(Math.abs(propagated[0][2] - cross[0][0]) > 1e-6, "the cross block itself does move");
});

// ---------------------------------------------------------------------------
// O-8.2b — nothing that existed before moves
// ---------------------------------------------------------------------------

type Corpus = { id: string; input: BeamlineInput };

function corpus(): Corpus[] {
  const basic = exampleProject("basic-gaussian.modeforge.json");
  const stack = exampleProject("doublet-stack.modeforge.json");
  const thick = exampleProject("thick-lens-pulse.modeforge.json");
  return [
    { id: "example-basic-gaussian", input: { version: "0.1", beam: basic.beam, components: basic.beamline } as unknown as BeamlineInput },
    { id: "example-doublet-stack", input: { version: "0.1", beam: stack.beam, components: stack.beamline } as unknown as BeamlineInput },
    {
      id: "example-thick-lens-pulse",
      input: { version: "0.1", beam: thick.beam, components: thick.beamline, pulse: thick.pulses } as unknown as BeamlineInput,
    },
    {
      id: "elliptical-cylindrical",
      input: {
        version: "0.1",
        beam: {
          kind: "elliptical-gaussian",
          wavelengthUm: 1.064,
          waistRadiusXmm: 0.4,
          waistRadiusYmm: 0.2,
          waistPositionXmm: 0,
          waistPositionYmm: 10,
          m2x: 1.2,
          m2y: 1.05,
        },
        components: [
          { id: "d1", kind: "free-space", lengthMm: 50 },
          { id: "cyl", kind: "cylindrical-lens", focalLengthMm: 120, axis: "x", apertureRadiusMm: 3 },
          { id: "d2", kind: "free-space", lengthMm: 80 },
          { id: "ap", kind: "aperture", apertureRadiusMm: 1.2 },
        ],
      },
    },
    {
      id: "moment-y-fallback-cylindrical",
      input: {
        version: "0.1",
        beam: { kind: "moment", wavelengthUm: 1.03, d4SigmaDiameterXmm: 0.8, waistPositionXmm: 0, m2x: 1.4 },
        components: [
          { id: "d1", kind: "free-space", lengthMm: 100 },
          { id: "cyl", kind: "cylindrical-lens", focalLengthMm: 200, axis: "y", apertureRadiusMm: 4 },
          { id: "d2", kind: "free-space", lengthMm: 150 },
        ],
      },
    },
    {
      id: "tight-doublet-warning",
      input: {
        version: "0.1",
        beam: { kind: "gaussian", wavelengthUm: 1.064, waistRadiusMm: 0.3, waistPositionMm: 0 },
        components: [{ id: "d1", kind: "free-space", lengthMm: 20 }, tightDoublet],
      },
    },
    {
      id: "slab-in-glass",
      input: {
        version: "0.1",
        beam: { kind: "gaussian", wavelengthUm: 1.064, waistRadiusMm: 0.05, waistPositionMm: 0 },
        components: [{ id: "slab", kind: "slab", thicknessMm: 20, refractiveIndex: 1.5, apertureRadiusMm: 0.5 }],
      },
    },
    {
      id: "medium-free-space-no-aperture",
      input: {
        version: "0.1",
        beam: { kind: "gaussian", wavelengthUm: 0.532, waistRadiusMm: 0.25, waistPositionMm: -30 },
        components: [
          { id: "water", kind: "free-space", lengthMm: 40, refractiveIndex: 1.33 },
          { id: "lens", kind: "thin-lens", focalLengthMm: -75 },
          { id: "d", kind: "free-space", lengthMm: 60 },
        ],
      },
    },
  ];
}

// Everything simulateBeamline produced BEFORE the aperture-plane walk existed,
// captured from the pre-1B-B code and compared as exact JSON: z grid, envelope,
// waists, matrices, per-component apertureMargin, warnings and pulse. Any drift
// in the default n = 1 path shows up here as a text diff. The arithmetic is
// IEEE-754 (+, *, /, sqrt only), so these strings are platform-independent.
function frozenProjection(result: BeamlineResult): string {
  return JSON.stringify({
    zGridMm: result.zGridMm,
    radiusXmm: result.envelope.radiusXmm,
    radiusYmm: result.envelope.radiusYmm ?? null,
    diameterXmm: result.envelope.diameterXmm,
    diameterYmm: result.envelope.diameterYmm ?? null,
    waists: result.waists,
    matrices: result.matrices,
    components: result.components.map((component) => ({
      componentId: component.componentId,
      kind: component.kind,
      startZmm: component.startZmm,
      endZmm: component.endZmm,
      apertureMargin: component.apertureMargin ?? null,
      warnings: component.warnings.map((entry) => entry.code),
    })),
    warnings: result.warnings.map((entry) => `${entry.code}:${entry.message}`),
    pulse: result.pulse ?? null,
  });
}

const FROZEN_BEFORE_1BB: Record<string, string> = {
  "example-basic-gaussian":
    "{\"zGridMm\":[0,100],\"radiusXmm\":[0.5,0.5045673515683217],\"radiusYmm\":null,\"diameterXmm\":[1,1.0091347031366433],\"diameterYmm\":null,\"waists\":[{\"axis\":\"x\",\"zMm\":247.94473447360198,\"radiusMm\":0.10137222317770322,\"rayleighRangeMm\":30.342138528704698,\"m2\":1}],\"matrices\":[{\"componentId\":\"free-space-100\",\"axis\":\"both\",\"a\":1,\"b\":100,\"c\":0,\"d\":1,\"determinant\":1},{\"componentId\":\"lens-150\",\"axis\":\"both\",\"a\":1,\"b\":0,\"c\":-0.006666666666666667,\"d\":1,\"determinant\":1}],\"components\":[{\"componentId\":\"free-space-100\",\"kind\":\"free-space\",\"startZmm\":0,\"endZmm\":100,\"apertureMargin\":null,\"warnings\":[]},{\"componentId\":\"lens-150\",\"kind\":\"thin-lens\",\"startZmm\":100,\"endZmm\":100,\"apertureMargin\":19.818959686784126,\"warnings\":[]}],\"warnings\":[],\"pulse\":null}",
  "example-doublet-stack":
    "{\"zGridMm\":[0,20,26.5,86.5],\"radiusXmm\":[0.3,0.300848469105604,0.2866021784384735,0.0927068391696868],\"radiusYmm\":null,\"diameterXmm\":[0.6,0.601696938211208,0.573204356876947,0.1854136783393736],\"diameterYmm\":null,\"waists\":[{\"axis\":\"x\",\"zMm\":74.15515328064046,\"radiusMm\":0.05748279221246528,\"rayleighRangeMm\":9.75627326824051,\"m2\":1}],\"matrices\":[{\"componentId\":\"drift-1\",\"axis\":\"both\",\"a\":1,\"b\":20,\"c\":0,\"d\":1,\"determinant\":1},{\"componentId\":\"DBL1\",\"axis\":\"both\",\"a\":0.9515188240567654,\"b\":3.6548128254839987,\"c\":-0.019515540339927494,\"d\":0.9759915719901514,\"determinant\":1},{\"componentId\":\"to-image\",\"axis\":\"both\",\"a\":1,\"b\":60,\"c\":0,\"d\":1,\"determinant\":1}],\"components\":[{\"componentId\":\"drift-1\",\"kind\":\"free-space\",\"startZmm\":0,\"endZmm\":20,\"apertureMargin\":null,\"warnings\":[]},{\"componentId\":\"DBL1\",\"kind\":\"surface-stack\",\"startZmm\":20,\"endZmm\":26.5,\"apertureMargin\":42.213942579651416,\"warnings\":[]},{\"componentId\":\"to-image\",\"kind\":\"free-space\",\"startZmm\":26.5,\"endZmm\":86.5,\"apertureMargin\":null,\"warnings\":[]}],\"warnings\":[],\"pulse\":null}",
  "example-thick-lens-pulse":
    "{\"zGridMm\":[0,2,7],\"radiusXmm\":[0.5,0.5000008729052582,0.4833436698849272],\"radiusYmm\":null,\"diameterXmm\":[1,1.0000017458105164,0.9666873397698544],\"diameterYmm\":null,\"waists\":[{\"axis\":\"x\",\"zMm\":55.92680092806152,\"radiusMm\":0.03437030156011292,\"rayleighRangeMm\":3.487987580703928,\"m2\":1}],\"matrices\":[{\"componentId\":\"window\",\"axis\":\"both\",\"a\":1,\"b\":1.3793103448275863,\"c\":0,\"d\":1,\"determinant\":1},{\"componentId\":\"thick-lens\",\"axis\":\"both\",\"a\":0.9666666666666667,\"b\":3.333333333333333,\"c\":-0.019666666666666666,\"d\":0.9666666666666667,\"determinant\":1}],\"components\":[{\"componentId\":\"window\",\"kind\":\"slab\",\"startZmm\":0,\"endZmm\":2,\"apertureMargin\":9.999982541925315,\"warnings\":[]},{\"componentId\":\"thick-lens\",\"kind\":\"thick-lens\",\"startZmm\":2,\"endZmm\":7,\"apertureMargin\":23.999958100620756,\"warnings\":[]}],\"warnings\":[],\"pulse\":{\"pulseEnergyJ\":0.001,\"peakPowerW\":9394372786.996513,\"warnings\":[],\"fluenceJPerCm2\":0.27250096998899703,\"peakIntensityWPerCm2\":2559975696894.787}}",
  "elliptical-cylindrical":
    "{\"zGridMm\":[0,50,130],\"radiusXmm\":[0.39999999999999997,0.40321318108554804,0.16560342409701848],\"radiusYmm\":[0.20078883560008523,0.212269884878211,0.2924492028299624],\"diameterXmm\":[0.7999999999999999,0.8064263621710961,0.33120684819403695],\"diameterYmm\":[0.40157767120017046,0.424539769756422,0.5848984056599248],\"waists\":[{\"axis\":\"x\",\"zMm\":163.69552905696287,\"radiusMm\":0.12004257285800972,\"rayleighRangeMm\":35.456640886888195,\"m2\":1.2},{\"axis\":\"y\",\"zMm\":10,\"radiusMm\":0.2,\"rayleighRangeMm\":112.48093997815228,\"m2\":1.05}],\"matrices\":[{\"componentId\":\"d1\",\"axis\":\"both\",\"a\":1,\"b\":50,\"c\":0,\"d\":1,\"determinant\":1},{\"componentId\":\"cyl\",\"axis\":\"x\",\"a\":1,\"b\":0,\"c\":-0.008333333333333333,\"d\":1,\"determinant\":1},{\"componentId\":\"cyl\",\"axis\":\"y\",\"a\":1,\"b\":0,\"c\":0,\"d\":1,\"determinant\":1},{\"componentId\":\"d2\",\"axis\":\"both\",\"a\":1,\"b\":80,\"c\":0,\"d\":1,\"determinant\":1},{\"componentId\":\"ap\",\"axis\":\"both\",\"a\":1,\"b\":0,\"c\":0,\"d\":1,\"determinant\":1}],\"components\":[{\"componentId\":\"d1\",\"kind\":\"free-space\",\"startZmm\":0,\"endZmm\":50,\"apertureMargin\":null,\"warnings\":[]},{\"componentId\":\"cyl\",\"kind\":\"cylindrical-lens\",\"startZmm\":50,\"endZmm\":50,\"apertureMargin\":7.440232960448537,\"warnings\":[]},{\"componentId\":\"d2\",\"kind\":\"free-space\",\"startZmm\":50,\"endZmm\":130,\"apertureMargin\":null,\"warnings\":[]},{\"componentId\":\"ap\",\"kind\":\"aperture\",\"startZmm\":130,\"endZmm\":130,\"apertureMargin\":4.103276700322248,\"warnings\":[]}],\"warnings\":[],\"pulse\":null}",
  "moment-y-fallback-cylindrical":
    "{\"zGridMm\":[0,100,250],\"radiusXmm\":[0.4,0.4161342648190054,0.4922380417316792],\"radiusYmm\":[0.4,0.4161342648190054,0.22433493255986856],\"diameterXmm\":[0.8,0.8322685296380108,0.9844760834633584],\"diameterYmm\":[0.8,0.8322685296380108,0.4486698651197371],\"waists\":[{\"axis\":\"x\",\"zMm\":0,\"radiusMm\":0.4,\"rayleighRangeMm\":348.58170913617676,\"m2\":1.4},{\"axis\":\"y\",\"zMm\":269.58387885892955,\"radiusMm\":0.22060324980768706,\"rayleighRangeMm\":106.02503492647347,\"m2\":1.4}],\"matrices\":[{\"componentId\":\"d1\",\"axis\":\"both\",\"a\":1,\"b\":100,\"c\":0,\"d\":1,\"determinant\":1},{\"componentId\":\"cyl\",\"axis\":\"x\",\"a\":1,\"b\":0,\"c\":0,\"d\":1,\"determinant\":1},{\"componentId\":\"cyl\",\"axis\":\"y\",\"a\":1,\"b\":0,\"c\":-0.005,\"d\":1,\"determinant\":1},{\"componentId\":\"d2\",\"axis\":\"both\",\"a\":1,\"b\":150,\"c\":0,\"d\":1,\"determinant\":1}],\"components\":[{\"componentId\":\"d1\",\"kind\":\"free-space\",\"startZmm\":0,\"endZmm\":100,\"apertureMargin\":null,\"warnings\":[]},{\"componentId\":\"cyl\",\"kind\":\"cylindrical-lens\",\"startZmm\":100,\"endZmm\":100,\"apertureMargin\":9.612282232369813,\"warnings\":[]},{\"componentId\":\"d2\",\"kind\":\"free-space\",\"startZmm\":100,\"endZmm\":250,\"apertureMargin\":null,\"warnings\":[]}],\"warnings\":[],\"pulse\":null}",
  "tight-doublet-warning":
    "{\"zGridMm\":[0,20,26.5],\"radiusXmm\":[0.3,0.300848469105604,0.2866021784384735],\"radiusYmm\":null,\"diameterXmm\":[0.6,0.601696938211208,0.573204356876947],\"diameterYmm\":null,\"waists\":[{\"axis\":\"x\",\"zMm\":74.15515328064046,\"radiusMm\":0.05748279221246528,\"rayleighRangeMm\":9.75627326824051,\"m2\":1}],\"matrices\":[{\"componentId\":\"d1\",\"axis\":\"both\",\"a\":1,\"b\":20,\"c\":0,\"d\":1,\"determinant\":1},{\"componentId\":\"DBL1\",\"axis\":\"both\",\"a\":0.9515188240567654,\"b\":3.6548128254839987,\"c\":-0.019515540339927494,\"d\":0.9759915719901514,\"determinant\":1}],\"components\":[{\"componentId\":\"d1\",\"kind\":\"free-space\",\"startZmm\":0,\"endZmm\":20,\"apertureMargin\":null,\"warnings\":[]},{\"componentId\":\"DBL1\",\"kind\":\"surface-stack\",\"startZmm\":20,\"endZmm\":26.5,\"apertureMargin\":0.6647864973173452,\"warnings\":[\"APERTURE_MARGIN_LOW\"]}],\"warnings\":[\"APERTURE_MARGIN_LOW:Aperture margin 0.66 is below 1.5\"],\"pulse\":null}",
  "slab-in-glass":
    "{\"zGridMm\":[0,20],\"radiusXmm\":[0.05,0.10323188369379549],\"radiusYmm\":null,\"diameterXmm\":[0.1,0.20646376738759098],\"diameterYmm\":null,\"waists\":[{\"axis\":\"x\",\"zMm\":6.666666666666666,\"radiusMm\":0.05,\"rayleighRangeMm\":7.381561686066243,\"m2\":1}],\"matrices\":[{\"componentId\":\"slab\",\"axis\":\"both\",\"a\":1,\"b\":13.333333333333334,\"c\":0,\"d\":1,\"determinant\":1}],\"components\":[{\"componentId\":\"slab\",\"kind\":\"slab\",\"startZmm\":0,\"endZmm\":20,\"apertureMargin\":4.843464849320108,\"warnings\":[]}],\"warnings\":[],\"pulse\":null}",
  "medium-free-space-no-aperture":
    "{\"zGridMm\":[0,40,100],\"radiusXmm\":[0.25082451854669296,0.2532901473625383,0.46418815474186637],\"radiusYmm\":null,\"diameterXmm\":[0.5016490370933859,0.5065802947250766,0.9283763094837327],\"diameterYmm\":null,\"waists\":[{\"axis\":\"x\",\"zMm\":-30.081065919745782,\"radiusMm\":0.047707616516123465,\"rayleighRangeMm\":13.440445980047247,\"m2\":1}],\"matrices\":[{\"componentId\":\"water\",\"axis\":\"both\",\"a\":1,\"b\":30.075187969924812,\"c\":0,\"d\":1,\"determinant\":1},{\"componentId\":\"lens\",\"axis\":\"both\",\"a\":1,\"b\":0,\"c\":0.013333333333333334,\"d\":1,\"determinant\":1},{\"componentId\":\"d\",\"axis\":\"both\",\"a\":1,\"b\":60,\"c\":0,\"d\":1,\"determinant\":1}],\"components\":[{\"componentId\":\"water\",\"kind\":\"free-space\",\"startZmm\":0,\"endZmm\":40,\"apertureMargin\":null,\"warnings\":[]},{\"componentId\":\"lens\",\"kind\":\"thin-lens\",\"startZmm\":40,\"endZmm\":40,\"apertureMargin\":null,\"warnings\":[]},{\"componentId\":\"d\",\"kind\":\"free-space\",\"startZmm\":40,\"endZmm\":100,\"apertureMargin\":null,\"warnings\":[]}],\"warnings\":[],\"pulse\":null}",
};

test("O-8.2b every existing beamline result stays byte-identical with the default index", () => {
  for (const entry of corpus()) {
    const expected = FROZEN_BEFORE_1BB[entry.id];
    assert.ok(expected !== undefined, `no frozen baseline for ${entry.id}`);
    assert.equal(frozenProjection(simulateBeamline(entry.input)), expected, entry.id);
  }
});

test("O-8.2b the reference cases that run through radiusFromQ still hold", () => {
  const file = JSON.parse(readFileSync(new URL("../../agents/verification/optics_gaussian_cases.json", import.meta.url), "utf8")) as {
    cases: Array<{ id: string; target: string; inputs: Record<string, number & Record<string, number>>; expected: unknown; toleranceRel: number }>;
  };
  const covered: string[] = [];
  for (const entry of file.cases) {
    const inputs = entry.inputs as unknown as { q: { re: number; im: number }; zFromWaistMm: number; waistRadiusMm: number; wavelengthUm: number; m2?: number };
    if (entry.target === "radiusFromQ") {
      const radiusMm = radiusFromQ(inputs.q, inputs.wavelengthUm, inputs.m2 ?? 1);
      assert.ok(Math.abs(radiusMm - (entry.expected as number)) <= Math.abs(entry.expected as number) * entry.toleranceRel, entry.id);
      covered.push(entry.id);
    }
    if (entry.target === "qAtZ") {
      // the pinned case fixes q itself; the round trip through radiusFromQ is
      // the radius-from-q-roundtrip case above, which uses the same q
      const q = qAtZ(inputs.zFromWaistMm, inputs.waistRadiusMm, inputs.wavelengthUm, inputs.m2 ?? 1);
      const expected = entry.expected as { re: number; im: number };
      assert.ok(Math.abs(q.re - expected.re) <= Math.abs(expected.re) * entry.toleranceRel, `${entry.id} re`);
      assert.ok(Math.abs(q.im - expected.im) <= Math.abs(expected.im) * entry.toleranceRel, `${entry.id} im`);
      assert.ok(radiusFromQ(q, inputs.wavelengthUm, inputs.m2 ?? 1) > 0);
      covered.push(entry.id);
    }
  }
  assert.ok(covered.length >= 2, `expected the pinned radiusFromQ cases, found ${covered.join(", ")}`);
});

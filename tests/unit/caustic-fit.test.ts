import assert from "node:assert/strict";
import test from "node:test";
import { umToMm } from "../../packages/core/src/index.ts";
import type {
  CausticCampaignInput,
  CausticFrameObservation,
  CausticGroupInput,
  CausticPlaneGroup,
} from "../../packages/caustic/src/contracts.ts";
import { observationFingerprint, planeGroupFingerprint } from "../../packages/caustic/src/fingerprint.ts";
import { computeNuW, aggregateCausticPlaneGroup } from "../../packages/caustic/src/group.ts";
import { fitAggregatedCampaign, fitCausticCampaign, orderPlaneGroups } from "../../packages/caustic/src/fit.ts";
import { bootstrapAggregateVariance } from "../../packages/caustic/src/lof.ts";
import { buildScaling, pivotedHouseholderQr, quadraticDesignMatrix } from "../../packages/caustic/src/scaling.ts";

// ---------------------------------------------------------------------------
// Synthetic caustic and synthetic observations (Plan v6 §11 O-5.1 inputs).
// Lane 1A-B owns buildCausticFrameObservation, so the fit tests build the
// observation objects directly: the laboratory covariance is exactly s_j(z)/4
// and the frame null model carries an assumed relative scatter of s.
// ---------------------------------------------------------------------------

type AxisTruth = { w0Mm: number; m2: number; z0Mm: number };

const referenceWavelengthUm = 1.064;
const referenceTruth: AxisTruth = { w0Mm: 0.2, m2: 1.3, z0Mm: 50 };
/** Relative scatter of s per frame: 1.43 % width scatter at SNR 20 (repo
 *  measurement, Plan §2.4) scaled to SNR 50 gives 0.6 % on w, so 1.2 % on s. */
const relativeSScatter = 0.012;

function axisCoefficients(truth: AxisTruth, wavelengthUm: number): { a: number; b: number; c: number; zRMm: number } {
  const lambdaMm = umToMm(wavelengthUm);
  const theta = (truth.m2 * lambdaMm) / (Math.PI * truth.w0Mm);
  const a = theta * theta;
  return {
    a,
    b: -2 * a * truth.z0Mm,
    c: truth.w0Mm * truth.w0Mm + a * truth.z0Mm * truth.z0Mm,
    zRMm: truth.w0Mm / theta,
  };
}

function sAt(truth: AxisTruth, wavelengthUm: number, zMm: number): number {
  const { a, b, c } = axisCoefficients(truth, wavelengthUm);
  return a * zMm * zMm + b * zMm + c;
}

type FrameSpec = {
  frameId: string;
  zMm: number;
  sxMm2: number;
  syMm2: number;
  covXyMm2?: number;
  covBiasMm2?: [number, number, number];
  noiseAvailable?: boolean;
  planeStatus?: "usable" | "review" | "blocked";
  planeReasons?: string[];
  sVarianceMm4X?: number;
  sVarianceMm4Y?: number;
};

function makeObservation(spec: FrameSpec): CausticFrameObservation {
  const sx = spec.sxMm2;
  const sy = spec.syMm2;
  const observation: CausticFrameObservation = {
    schemaVersion: "1",
    frameId: spec.frameId,
    zMm: spec.zMm,
    widthPx: 512,
    heightPx: 512,
    dtype: "uint16",
    calibration: { pixelPitchUmX: 3.45, pixelPitchUmY: 3.45 },
    mapping: { swapXY: false, flipX: false, flipY: true, offsetXmm: 0, offsetYmm: 0, confirmed: true },
    radiometry: {
      status: "linear",
      channel: "gray",
      bitDepth: 16,
      iccPresent: false,
      cameraLutKnown: true,
      detectorLinearityConfirmed: true,
      flatFieldStatus: "verified-negligible",
      source: "user",
    },
    background: { method: "corner-median", degraded: false },
    roi: {
      rect: { x0: 0, y0: 0, width: 512, height: 512 },
      source: "suggested-union",
      coverageSigmaX: 5,
      coverageSigmaY: 5,
      clampedX: false,
      clampedY: false,
      unionComponentCount: 1,
    },
    lab: {
      frame: "beamline-xy",
      centroidXmm: 0,
      centroidYmm: 0,
      covXxMm2: sx / 4,
      covYyMm2: sy / 4,
      covXyMm2: spec.covXyMm2 ?? 0,
    },
    widths: {
      wxMm: Math.sqrt(sx),
      wyMm: Math.sqrt(sy),
      sxMm2: sx,
      syMm2: sy,
      d4SigmaXmm: 2 * Math.sqrt(sx),
      d4SigmaYmm: 2 * Math.sqrt(sy),
    },
    signal: { sumCounts: 1e6, absSumCounts: 1e6, negativeFraction: 0, finiteFraction: 1 },
    noise: {
      sigmaBCounts: 4,
      scaleSource: "mad",
      available: spec.noiseAvailable ?? true,
      mcRealizations: 64,
      decimationFactor: 1,
      centroidErrorCovMm2: [0, 0, 0],
      covBiasMm2: spec.covBiasMm2 ?? [0, 0, 0],
      widthScatterPercentX: 100 * relativeSScatter * 0.5,
      widthScatterPercentY: 100 * relativeSScatter * 0.5,
      sVarianceMm4X: spec.sVarianceMm4X ?? (relativeSScatter * sx) ** 2,
      sVarianceMm4Y: spec.sVarianceMm4Y ?? (relativeSScatter * sy) ** 2,
      seed: 0x1234,
      prng: "mulberry32-v1",
    },
    sweep: {
      status: "usable",
      reasons: [],
      hadUnclampedExpansion: true,
      convergenceX: [],
      convergenceY: [],
      ringSignalCounts: 0,
      ringNullQ99Counts: 1,
      ringFarSignalCounts: 0,
      ringFarNullQ99Counts: 1,
      ringFarClamped: false,
      outerExcess: false,
      variants: [],
    },
    resolution: { sigmaPxX: 12, sigmaPxY: 12, sigmaMinorPx: 12 },
    truncation: { boundPercentX: -0.107, boundPercentY: -0.107 },
    diagnostics: {
      saturated: false,
      clipped: false,
      edgeTouch: false,
      nonFiniteFraction: 0,
      beamInBackgroundReference: false,
      hotPixelCount: 0,
      multiPeak: false,
    },
    planeStatus: spec.planeStatus ?? "usable",
    planeReasons: spec.planeReasons ?? [],
    fingerprint: "",
    warnings: [],
  };
  return { ...observation, fingerprint: observationFingerprint(observation) };
}

function makeGroup(spec: FrameSpec): CausticGroupInput {
  return {
    groupId: `g-${spec.frameId}`,
    zMm: spec.zMm,
    frames: [makeObservation(spec)],
    weighting: "equal",
  };
}

function campaignAt(
  zValues: readonly number[],
  options: {
    truthX?: AxisTruth;
    truthY?: AxisTruth;
    wavelengthUm?: number;
    zRefMm?: number;
    seed?: number;
    perFrame?: (index: number) => Partial<FrameSpec>;
  } = {},
): CausticCampaignInput {
  const wavelengthUm = options.wavelengthUm ?? referenceWavelengthUm;
  const truthX = options.truthX ?? referenceTruth;
  const truthY = options.truthY ?? truthX;
  return {
    schemaVersion: "1",
    wavelengthUm,
    zRefMm: options.zRefMm ?? 0,
    source: "intrinsic",
    fitWeighting: "ols",
    calibration: {
      pitchX: { kind: "fixed" },
      pitchY: { kind: "fixed" },
      wavelength: { kind: "fixed" },
      zOrigin: { kind: "fixed" },
      zScale: { kind: "fixed" },
      prng: { name: "mulberry32-v1", seed: options.seed ?? 1 },
    },
    groups: zValues.map((zMm, index) =>
      makeGroup({
        frameId: `f${index}`,
        zMm,
        sxMm2: sAt(truthX, wavelengthUm, zMm),
        syMm2: sAt(truthY, wavelengthUm, zMm),
        ...(options.perFrame?.(index) ?? {}),
      }),
    ),
  };
}

/** Reference design: 12 planes at +-0.2/0.6/1.0/2.0/2.5/3.0 z_R around z0. */
function referenceDesign(truth: AxisTruth = referenceTruth): number[] {
  const { zRMm } = axisCoefficients(truth, referenceWavelengthUm);
  return [0.2, 0.6, 1.0, 2.0, 2.5, 3.0].flatMap((factor) => [
    truth.z0Mm - factor * zRMm,
    truth.z0Mm + factor * zRMm,
  ]);
}

function relative(actual: number, expected: number): number {
  return Math.abs((actual - expected) / expected);
}

// ---------------------------------------------------------------------------
// O-5.1 — noise-free recovery on the reference caustic
// ---------------------------------------------------------------------------

test("O-5.1: noise-free reference caustic recovers w0, z0 and M2 and reaches fitStatus ready", () => {
  const zValues = referenceDesign();
  const fit = fitCausticCampaign(campaignAt(zValues, { zRefMm: Math.max(...zValues) }));

  for (const axis of [fit.x, fit.y]) {
    assert.ok(relative(axis.w0Mm, referenceTruth.w0Mm) < 1e-9, `w0 ${axis.axis}: ${axis.w0Mm}`);
    assert.ok(relative(axis.z0Mm, referenceTruth.z0Mm) < 1e-9, `z0 ${axis.axis}: ${axis.z0Mm}`);
    assert.ok(relative(axis.m2, referenceTruth.m2) < 1e-9, `M2 ${axis.axis}: ${axis.m2}`);
    assert.equal(axis.fitStatus, "ready", `reasons: ${axis.reasons.join(", ")}`);
    assert.equal(axis.gates.nGroups, 12);
    // +-0.2/0.6/1.0 z_R are near, +-2.0/2.5/3.0 z_R are far; the planes that sit
    // exactly on 2 z_R count as far through the numerical boundary guard.
    assert.equal(axis.gates.nNear, 6);
    assert.equal(axis.gates.nFar, 6);
    assert.equal(axis.gates.nBefore, 6);
    assert.equal(axis.gates.nAfter, 6);
    assert.equal(axis.lackOfFit?.passed, true);
    assert.equal(axis.lackOfFit?.nDraws, 2048);
  }
  assert.equal(fit.campaignPlaneStatus, "usable");
  assert.equal(fit.includedGroupIds.length, 12);
  assert.equal(fit.excludedGroups.length, 0);
});

test("O-5.1: sqrt(det Sigma(z_ref)) equals M2 lambda / (4 pi) on both axes", () => {
  const zValues = referenceDesign();
  const zRefMm = Math.max(...zValues);
  const fit = fitCausticCampaign(campaignAt(zValues, { zRefMm }));
  const lambdaMm = umToMm(referenceWavelengthUm);

  for (const [axis, sigma] of [
    [fit.x, fit.sigmaAtRef.x],
    [fit.y, fit.sigmaAtRef.y],
  ] as const) {
    const determinant = sigma[0] * sigma[1] - sigma[2] * sigma[2];
    const expected = (axis.m2 * lambdaMm) / (4 * Math.PI);
    assert.ok(relative(Math.sqrt(determinant), expected) < 1e-12, `axis ${axis.axis}: ${Math.sqrt(determinant)}`);
    // Sigma_11 = s(z_ref)/4 and Sigma_22 = a/4.
    assert.ok(relative(sigma[1], axis.a / 4) < 1e-15);
  }
});

test("O-5.1 astigmatic variant: z0x != z0y and M2x != M2y are recovered separately", () => {
  const truthX: AxisTruth = { w0Mm: 0.2, m2: 1.3, z0Mm: 50 };
  const truthY: AxisTruth = { w0Mm: 0.26, m2: 1.12, z0Mm: 72 };
  const zValues = referenceDesign();
  const fit = fitCausticCampaign(campaignAt(zValues, { truthX, truthY }));

  assert.ok(relative(fit.x.z0Mm, truthX.z0Mm) < 1e-9);
  assert.ok(relative(fit.y.z0Mm, truthY.z0Mm) < 1e-9);
  assert.ok(relative(fit.x.m2, truthX.m2) < 1e-9);
  assert.ok(relative(fit.y.m2, truthY.m2) < 1e-9);
  assert.ok(relative(fit.x.w0Mm, truthX.w0Mm) < 1e-9);
  assert.ok(relative(fit.y.w0Mm, truthY.w0Mm) < 1e-9);
});

// ---------------------------------------------------------------------------
// O-5.2 / O-5.2b — scaling, rank and the condition measure
// ---------------------------------------------------------------------------

test("O-5.2: kappa_R and status for the four designs", () => {
  const { zRMm } = axisCoefficients(referenceTruth, referenceWavelengthUm);
  const z0 = referenceTruth.z0Mm;

  // (1) reference design: kappa_R < 10.
  const reference = fitCausticCampaign(campaignAt(referenceDesign()));
  assert.ok(reference.x.kappaR < 10, `reference kappa_R ${reference.x.kappaR}`);
  assert.equal(reference.x.fitStatus, "ready");

  // (2) every plane at the same z: z_s = 0 blocks.
  const collapsed = fitCausticCampaign(campaignAt(Array.from({ length: 10 }, () => z0)));
  assert.equal(collapsed.x.fitStatus, "blocked");
  assert.ok(collapsed.x.reasons.includes("z-span-zero"));
  assert.equal(collapsed.y.fitStatus, "blocked");

  // (3) ten groups inside +-0.05 z_R: well conditioned after scaling, but the
  // design carries no far planes.
  const nearOnly = fitCausticCampaign(
    campaignAt(Array.from({ length: 10 }, (_unused, index) => z0 + (-0.05 + (0.1 * index) / 9) * zRMm)),
  );
  assert.ok(nearOnly.x.kappaR < 1e3, `near-only kappa_R ${nearOnly.x.kappaR}`);
  assert.equal(nearOnly.x.fitStatus, "review");
  assert.ok(nearOnly.x.reasons.includes("design-near-far"));
  assert.equal(nearOnly.x.gates.nFar, 0);

  // (4) ten equidistant planes over +-2.5 z_R: 4 near, 2 far -> review.
  const equidistant = fitCausticCampaign(
    campaignAt(Array.from({ length: 10 }, (_unused, index) => z0 + (-2.5 + (5 * index) / 9) * zRMm)),
  );
  assert.equal(equidistant.x.gates.nNear, 4);
  assert.equal(equidistant.x.gates.nFar, 2);
  assert.equal(equidistant.x.fitStatus, "review");
  assert.ok(equidistant.x.reasons.includes("design-near-far"));
  assert.ok(equidistant.x.kappaR < 10);
});

test("O-5.2b: the unscaled Vandermonde is ill conditioned, the scaled design is not", () => {
  const zMm = Array.from({ length: 10 }, (_unused, index) => 1000 + (100 * index) / 9);
  const raw = pivotedHouseholderQr(zMm.map((z) => [1, z, z * z]));
  const { zcMm, zsMm } = buildScaling(zMm);
  const scaled = pivotedHouseholderQr(quadraticDesignMatrix(zMm.map((z) => (z - zcMm) / zsMm)));

  assert.ok(raw.kappaR > 1e8, `unscaled kappa ${raw.kappaR}`);
  assert.ok(scaled.kappaR < 100, `scaled kappa ${scaled.kappaR}`);
  assert.equal(scaled.rank, 3);
});

test("§5.2: two distinct z values leave the quadratic design rank deficient and block", () => {
  const zValues = [...Array.from({ length: 9 }, () => 50), 140];
  const fit = fitCausticCampaign(campaignAt(zValues));
  assert.equal(fit.x.rank, 2);
  assert.equal(fit.x.gates.rankOk, false);
  assert.equal(fit.x.fitStatus, "blocked");
  assert.ok(fit.x.reasons.includes("rank-deficient"));
});

// ---------------------------------------------------------------------------
// O-5.3 — physical and design gates
// ---------------------------------------------------------------------------

test("O-5.3: one-sided design, N = 4, M2 at the boundary and M2 below one", () => {
  const { zRMm } = axisCoefficients(referenceTruth, referenceWavelengthUm);
  const z0 = referenceTruth.z0Mm;

  // (1) ten groups with a single plane before z0 -> review, design-one-sided.
  const oneSided = fitCausticCampaign(
    campaignAt([z0 - 2.5 * zRMm, ...Array.from({ length: 9 }, (_unused, index) => z0 + (0.2 + 0.35 * index) * zRMm)]),
  );
  assert.equal(oneSided.x.gates.nBefore, 1);
  assert.equal(oneSided.x.fitStatus, "review");
  assert.ok(oneSided.x.reasons.includes("design-one-sided"));

  // (2) N = 4 leaves no lack-of-fit degrees of freedom -> blocked.
  const tooFew = fitCausticCampaign(
    campaignAt([z0 - 2 * zRMm, z0 - 0.5 * zRMm, z0 + 0.5 * zRMm, z0 + 2 * zRMm]),
  );
  assert.equal(tooFew.x.gates.nGroups, 4);
  assert.equal(tooFew.x.fitStatus, "blocked");
  assert.ok(tooFew.x.reasons.includes("groups-below-5"));
  assert.equal(tooFew.x.lackOfFit, null);

  // (3) M2 = 1 - 1e-10 sits inside the canonicalization band.
  const boundaryTruth: AxisTruth = { w0Mm: 0.2, m2: 1 - 1e-10, z0Mm: z0 };
  const boundary = fitCausticCampaign(campaignAt(referenceDesign(boundaryTruth), { truthX: boundaryTruth }));
  assert.equal(boundary.x.m2, 1);
  assert.equal(boundary.x.m2CanonicalizedNominal, true);
  assert.notEqual(boundary.x.fitStatus, "blocked");
  assert.ok(boundary.x.reasons.includes("m2-canonicalized"));
  assert.ok(relative(boundary.x.thetaRad, umToMm(referenceWavelengthUm) / (Math.PI * boundary.x.w0Mm)) < 1e-15);

  // (4) M2 = 0.99 is unphysical and blocks.
  const belowTruth: AxisTruth = { w0Mm: 0.2, m2: 0.99, z0Mm: z0 };
  const below = fitCausticCampaign(campaignAt(referenceDesign(belowTruth), { truthX: belowTruth }));
  assert.equal(below.x.fitStatus, "blocked");
  assert.equal(below.x.gates.physicalOk, false);
  assert.ok(below.x.reasons.includes("m2-below-one"));
  assert.equal(below.x.m2CanonicalizedNominal, false);
});

test("§5.3: a diverging-only branch with a <= 0 blocks on the physical gate", () => {
  // s(z) = c - k z with k > 0 has a = 0 after the quadratic fit is degenerate:
  // build a straight line so the quadratic coefficient collapses to ~0.
  const zValues = Array.from({ length: 10 }, (_unused, index) => 10 + 20 * index);
  const campaign = campaignAt(zValues);
  campaign.groups.forEach((group, index) => {
    const s = 0.5 - 0.002 * zValues[index];
    group.frames[0] = makeObservation({ frameId: `f${index}`, zMm: zValues[index], sxMm2: s, syMm2: s });
  });
  const fit = fitCausticCampaign(campaign);
  assert.equal(fit.x.gates.physicalOk, false);
  assert.equal(fit.x.fitStatus, "blocked");
  assert.ok(fit.x.reasons.some((reason) => reason.startsWith("physical-")));
});

// ---------------------------------------------------------------------------
// O-5.5 — cross blocks do not touch the marginal blocks
// ---------------------------------------------------------------------------

function multiply(a: readonly number[][], b: readonly number[][]): number[][] {
  return a.map((row) => b[0].map((_unused, column) => row.reduce((sum, value, k) => sum + value * b[k][column], 0)));
}

function transpose(a: readonly number[][]): number[][] {
  return a[0].map((_unused, column) => a.map((row) => row[column]));
}

test("O-5.5: block-diagonal optics leave the x/y marginal blocks of Sigma unchanged", () => {
  const mx = [
    [1, 250],
    [-1 / 300, 1 - 250 / 300],
  ];
  const my = [
    [1, 180],
    [-1 / 420, 1 - 180 / 420],
  ];
  const sigmaX = [
    [0.01, 0.0004],
    [0.0004, 3e-5],
  ];
  const sigmaY = [
    [0.02, -0.0002],
    [-0.0002, 5e-5],
  ];
  // Full 4x4 with non-zero cross blocks in the (x, y) ordering [x, x', y, y'].
  const cross = [
    [0.003, 0.00002],
    [-0.00001, 4e-6],
  ];
  const sigma = [
    [sigmaX[0][0], sigmaX[0][1], cross[0][0], cross[0][1]],
    [sigmaX[1][0], sigmaX[1][1], cross[1][0], cross[1][1]],
    [cross[0][0], cross[1][0], sigmaY[0][0], sigmaY[0][1]],
    [cross[0][1], cross[1][1], sigmaY[1][0], sigmaY[1][1]],
  ];
  const m = [
    [mx[0][0], mx[0][1], 0, 0],
    [mx[1][0], mx[1][1], 0, 0],
    [0, 0, my[0][0], my[0][1]],
    [0, 0, my[1][0], my[1][1]],
  ];
  const propagated = multiply(multiply(m, sigma), transpose(m));
  const marginalX = multiply(multiply(mx, sigmaX), transpose(mx));
  const marginalY = multiply(multiply(my, sigmaY), transpose(my));

  for (let row = 0; row < 2; row += 1) {
    for (let column = 0; column < 2; column += 1) {
      assert.ok(Math.abs(propagated[row][column] - marginalX[row][column]) < 1e-15);
      assert.ok(Math.abs(propagated[row + 2][column + 2] - marginalY[row][column]) < 1e-15);
    }
  }
});

test("O-5.5: a non-zero C_xy is fitted as a diagnostic and does not move the x/y fits", () => {
  const zValues = referenceDesign();
  const plain = fitCausticCampaign(campaignAt(zValues));
  const coupled = fitCausticCampaign(
    campaignAt(zValues, { perFrame: (index) => ({ covXyMm2: 0.001 + 1e-5 * index }) }),
  );

  assert.equal(coupled.x.a, plain.x.a);
  assert.equal(coupled.x.b, plain.x.b);
  assert.equal(coupled.x.c, plain.x.c);
  assert.equal(coupled.y.a, plain.y.a);
  assert.equal(coupled.x.fitStatus, "ready");
  assert.equal(plain.xyDiagnostic?.a === 0 || plain.xyDiagnostic?.a !== undefined, true);
  assert.notEqual(coupled.xyDiagnostic, null);
});

// ---------------------------------------------------------------------------
// O-4.1 — weight bookkeeping
// ---------------------------------------------------------------------------

test("O-4.1: nu_w for equal weights (K = 3, 5) and for signal weights", () => {
  assert.ok(Math.abs(computeNuW([1 / 3, 1 / 3, 1 / 3]) - 2 / 3) < 1e-12);
  assert.ok(Math.abs(computeNuW(Array.from({ length: 5 }, () => 1 / 5)) - 4 / 5) < 1e-12);
  assert.ok(Math.abs(computeNuW([0.4, 0.3, 0.3]) - 0.66) < 1e-12);
});

// ---------------------------------------------------------------------------
// §3.3 — Plane->Fit rule
// ---------------------------------------------------------------------------

test("§3.3: a blocked plane is listed with a reason and leaves the fit numbers untouched", () => {
  const zValues = referenceDesign();
  const withoutPlane = fitCausticCampaign(campaignAt(zValues.slice(0, 11)));
  const withBlocked = fitCausticCampaign(
    campaignAt(zValues.slice(0, 12), {
      perFrame: (index) => (index === 11 ? { planeStatus: "blocked", planeReasons: ["coverage-3sigma"] } : {}),
    }),
  );

  assert.equal(withBlocked.excludedGroups.length, 1);
  // The single frame of that group is blocked, so the group itself has no
  // eligible frame; the frame-level reason travels on the group object.
  assert.equal(withBlocked.excludedGroups[0].reason, "no-eligible-frame");
  assert.equal(withBlocked.includedGroupIds.length, 11);
  assert.ok(withBlocked.warnings.some((entry) => entry.code === "CAUSTIC_PLANE_EXCLUDED"));
  for (const key of ["a", "b", "c", "z0Mm", "w0Mm", "m2", "kappaR"] as const) {
    assert.equal(withBlocked.x[key], withoutPlane.x[key], key);
    assert.equal(withBlocked.y[key], withoutPlane.y[key], key);
  }
});

test("§3.3: a review plane caps the axis fitStatus at review", () => {
  const fit = fitCausticCampaign(
    campaignAt(referenceDesign(), {
      perFrame: (index) => (index === 3 ? { planeStatus: "review", planeReasons: ["resolution-low"] } : {}),
    }),
  );
  assert.equal(fit.campaignPlaneStatus, "review");
  assert.equal(fit.x.fitStatus, "review");
  assert.equal(fit.x.gates.planesOk, false);
  assert.ok(fit.x.reasons.includes("plane-status-review"));
});

test("§3.3: a campaign without any eligible plane blocks both axes", () => {
  const fit = fitCausticCampaign(
    campaignAt(referenceDesign(), { perFrame: () => ({ planeStatus: "blocked", planeReasons: ["saturated"] }) }),
  );
  assert.equal(fit.includedGroupIds.length, 0);
  assert.equal(fit.excludedGroups.length, 12);
  assert.equal(fit.campaignPlaneStatus, "blocked");
  assert.equal(fit.x.fitStatus, "blocked");
  assert.ok(fit.x.reasons.includes("no-eligible-plane"));
});

// ---------------------------------------------------------------------------
// §5.2 — the WLS path (never reachable in 1A, exercised with synthetic groups)
// ---------------------------------------------------------------------------

/**
 * Relative offset of the noisy variance class of the WLS fixture on s. Two
 * fits only part ways when the group means do not sit on ONE scaled caustic: a
 * relative offset that is the same for every group is shared by the weighted
 * and the unweighted fit alike, an offset that differs between the variance
 * classes is not.
 */
const WLS_CLASS_OFFSET = 0.01;
/** Frame scatter of the noisy variance class relative to the quiet one. */
const WLS_SCATTER_RATIO = 5;
/**
 * Required relative split |a_wls/a_ols - 1| of the WLS fixture.
 *
 * For a fixture whose two variance classes hold mirror-image z values the
 * split works out to `(w_quiet - w_noisy)/(w_quiet + w_noisy) * offsetDiff/2`:
 * equal weights average the two class offsets into one scale, inverse-variance
 * weights follow the quiet class. The scatter ratio of 5 above puts the
 * variance contrast near 25:1, so the fixture splits by roughly 1 % — ten times
 * this bound — and even a variance contrast of 2:1 would still clear it. The
 * bound exists because the previous version of this test had none and was
 * satisfied by the rounding of a summation order (see the test body).
 */
const WLS_MIN_RELATIVE_SPLIT = 1e-3;

function syntheticRepeatGroup(input: {
  groupId: string;
  zMm: number;
  sxMm2: number;
  syMm2: number;
  frames: number;
  sdX: number;
  sdY: number;
  varianceSource?: "repeat-bootstrap" | "frame-null";
}): CausticPlaneGroup {
  const source = input.varianceSource ?? "repeat-bootstrap";
  // A deterministic symmetric frame pattern with the requested spread.
  const pattern = Array.from({ length: input.frames }, (_unused, index) =>
    index % 2 === 0 ? 1 : -1,
  ).map((sign, index) => sign * (1 - index / (2 * input.frames)));
  const framesX = pattern.map((offset) => input.sxMm2 + offset * input.sdX);
  const framesY = pattern.map((offset) => input.syMm2 + offset * input.sdY);
  const meanX = framesX.reduce((sum, value) => sum + value, 0) / input.frames;
  const meanY = framesY.reduce((sum, value) => sum + value, 0) / input.frames;
  const group: CausticPlaneGroup = {
    schemaVersion: "1",
    groupId: input.groupId,
    zMm: input.zMm,
    frameCount: input.frames,
    includedFrameIds: Array.from({ length: input.frames }, (_unused, index) => `${input.groupId}-${index}`),
    excludedFrames: [],
    weights: Array.from({ length: input.frames }, () => 1 / input.frames),
    intrinsic: { covMm2: [meanX / 4, meanY / 4, 0], centroidMm: [0, 0] },
    jitter: {
      qRawMm2: [0, 0, 0],
      qNoiseMm2: null,
      qSampleMm2: null,
      nuW: 1 - 1 / input.frames,
      psd: null,
      detection: null,
      nullDraws: 0,
      seed: 7,
    },
    delivered: { sample: null, population: null },
    s: {
      x: {
        valueMm2: meanX,
        varianceMm4: bootstrapAggregateVariance(framesX),
        varianceSource: source,
        sSource: "intrinsic",
      },
      y: {
        valueMm2: meanY,
        varianceMm4: bootstrapAggregateVariance(framesY),
        varianceSource: source,
        sSource: "intrinsic",
      },
    },
    planeStatus: "usable",
    planeReasons: [],
    fingerprint: "",
    warnings: [],
  };
  // The fit hashes every included group body and refuses a group whose stated
  // fingerprint is not that hash (GROUP_FINGERPRINT_MISMATCH), so the synthetic
  // group carries the fingerprint of its own body, as an aggregated group does.
  return { ...group, fingerprint: planeGroupFingerprint(group) };
}

test("§5.2: WLS runs only with repeat-bootstrap variances from at least six frames", () => {
  const { zRMm } = axisCoefficients(referenceTruth, referenceWavelengthUm);
  const zValues = referenceDesign();
  const calibration = {
    pitchX: { kind: "fixed" as const },
    pitchY: { kind: "fixed" as const },
    wavelength: { kind: "fixed" as const },
    zOrigin: { kind: "fixed" as const },
    zScale: { kind: "fixed" as const },
    prng: { name: "mulberry32-v1" as const, seed: 5 },
  };
  // Heteroscedastic fixture: `referenceDesign` pairs every plane before z0 with
  // its mirror after z0, so the z side is the variance class. The groups before
  // the waist sit a fixed relative offset above the reference caustic and carry
  // `WLS_SCATTER_RATIO` times the frame scatter — hence a smaller weight — of
  // their mirror partners after the waist. Offset and scatter ratio are fixed
  // numbers, so the fixture is deterministic.
  const build = (frames: number, varianceSource: "repeat-bootstrap" | "frame-null"): CausticPlaneGroup[] =>
    zValues.map((zMm, index) => {
      const s = sAt(referenceTruth, referenceWavelengthUm, zMm);
      const noisy = zMm < referenceTruth.z0Mm;
      const offset = noisy ? WLS_CLASS_OFFSET : -WLS_CLASS_OFFSET;
      const scatter = relativeSScatter * (noisy ? WLS_SCATTER_RATIO : 1) * s;
      return syntheticRepeatGroup({
        groupId: `g${index}`,
        zMm,
        sxMm2: s * (1 + offset),
        syMm2: s * (1 + offset),
        frames,
        sdX: scatter,
        sdY: scatter,
        varianceSource,
      });
    });
  const base = {
    wavelengthUm: referenceWavelengthUm,
    zRefMm: 0,
    source: "intrinsic" as const,
    calibration,
  };

  const eligible = fitAggregatedCampaign({ ...base, groups: build(6, "repeat-bootstrap"), fitWeighting: "wls" });
  const ols = fitAggregatedCampaign({ ...base, groups: build(6, "repeat-bootstrap"), fitWeighting: "ols" });
  const tooFewFrames = fitAggregatedCampaign({ ...base, groups: build(5, "repeat-bootstrap"), fitWeighting: "wls" });
  const tooFewFramesOls = fitAggregatedCampaign({ ...base, groups: build(5, "repeat-bootstrap"), fitWeighting: "ols" });
  const wrongVarianceSource = fitAggregatedCampaign({ ...base, groups: build(6, "frame-null"), fitWeighting: "wls" });
  const wrongVarianceSourceOls = fitAggregatedCampaign({ ...base, groups: build(6, "frame-null"), fitWeighting: "ols" });

  // Weighting has to move the estimate by a NAMED relative amount, never by the
  // rounding of a summation order: the old assertion here was a bare
  // `assert.notEqual(eligible.x.a, ols.x.a)` on a fixture that gave EVERY group
  // the same relative offset, so all group means sat on one scaled caustic and
  // OLS and WLS both hit it exactly — the two values differed only through the
  // order of the summations, which the canonical group order of M-05 made
  // identical. Do not turn this back into an inequality.
  const relativeSplit = relative(eligible.x.a, ols.x.a);
  assert.ok(
    relativeSplit > WLS_MIN_RELATIVE_SPLIT,
    `weighting must split a by more than ${WLS_MIN_RELATIVE_SPLIT} relative, got ${relativeSplit}`,
  );
  assert.ok(relative(eligible.x.w0Mm, referenceTruth.w0Mm) < 0.02);
  assert.ok(zRMm > 0);
  // Both ineligible campaigns fall back to OLS on their own data and say so.
  assert.equal(tooFewFrames.x.a, tooFewFramesOls.x.a);
  assert.equal(wrongVarianceSource.x.a, wrongVarianceSourceOls.x.a);
  for (const fallback of [tooFewFrames, wrongVarianceSource]) {
    assert.ok(
      fallback.warnings.some(
        (entry) => entry.code === "CAUSTIC_FIT_CONDITION" && entry.message.includes("fell back to OLS"),
      ),
    );
  }
  assert.equal(eligible.warnings.some((entry) => entry.message.includes("fell back to OLS")), false);
});

test("§7.2 I-04: fitCausticCampaign and fitAggregatedCampaign share one campaign fingerprint", () => {
  const input = campaignAt(referenceDesign());
  const fromContract = fitCausticCampaign(input);
  const seed = input.calibration.prng.seed >>> 0;
  // M-05 follow-up: a caller that aggregates itself has to reproduce the
  // contract entry, and the contract entry seeds by the CANONICAL position
  // (`orderPlaneGroups`), never by the input position. `referenceDesign`
  // alternates the two sides of the waist, so an input-order seed bakes
  // different `jitter.seed` values — and therefore different group fingerprints
  // — into the group bodies, and the two routes part ways. Do not turn this
  // back into a plain `input.groups.map`.
  const ordered = orderPlaneGroups(input.groups);
  assert.notDeepEqual(
    input.groups.map((group) => group.groupId),
    ordered.map((group) => group.groupId),
    "the fixture has to be out of canonical order, otherwise this test cannot see the seed rule",
  );
  const groups = ordered.map((group, index) =>
    aggregateCausticPlaneGroup(group, { seed: (seed ^ index) >>> 0 }),
  );
  const fromAggregated = fitAggregatedCampaign({
    groups,
    wavelengthUm: input.wavelengthUm,
    zRefMm: input.zRefMm,
    source: input.source,
    fitWeighting: input.fitWeighting,
    calibration: input.calibration,
  });
  assert.equal(fromContract.campaignFingerprint, fromAggregated.campaignFingerprint);
});

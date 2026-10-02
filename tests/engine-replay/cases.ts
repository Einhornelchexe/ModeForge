// Cross-engine replay matrix for boundary A and boundary B.
// Every boundary A case uses productive package runs via recovery-section-fixture.
// Boundary B cases use productive buildCausticFrameObservation on deterministic pixels.

import type { CausticCampaignFit } from "../../packages/caustic/src/contracts.ts";
import { exp as dmExp } from "../../packages/core/src/deterministic-math/index.ts";
import { buildCausticFrameObservation } from "../../packages/image/src/caustic.ts";
import {
  ARCHIVE_CALIBRATION,
  recoveryEvidenceSample,
} from "../../tests/unit/recovery-evidence-fixture.ts";
import { prepareRecoveryContract } from "../../packages/caustic/src/recovery-contract-preparation.ts";
import {
  recoverySectionSample,
  referenceTrainBody,
  type RecoverySectionOptions,
} from "../../tests/unit/recovery-section-fixture.ts";

export type ReplayBoundary = "archive" | "pixel";

export type ReplayCaseDeclaration = {
  name: string;
  boundary: ReplayBoundary;
  covers: string;
};

export type ArchiveReplayCase = ReplayCaseDeclaration & {
  boundary: "archive";
  options: (fit: CausticCampaignFit) => RecoverySectionOptions;
};

export type PixelReplayCase = ReplayCaseDeclaration & {
  boundary: "pixel";
  // When true, the case expects the plane to be blocked; the replay then
  // accepts the observation only if planeStatus === "blocked".
  expectBlocked?: boolean;
  build: () => ReturnType<typeof buildCausticFrameObservation>;
};

const NORMAL_UNCERTAINTY = {
  sourceToEntry: { kind: "normal", sigma: 0.5 },
  entryZ: { kind: "normal", sigma: 0.02 },
  focalLength: { kind: "normal", sigma: 0.25 },
} as const;

export const BOUNDARY_A_CASES: ArchiveReplayCase[] = [
  {
    name: "thin-lens",
    boundary: "archive",
    covers: "thin lens f = 50 mm, L = 100 mm, fixed uncertainties, independent",
    options: () => ({}),
  },
  {
    name: "surface-stack",
    boundary: "archive",
    covers: "two-surface stack (R = +/-50 mm, 5 mm, n = 1.5), frozen geometry",
    options: (fit) => ({
      train: {
        ...referenceTrainBody(fit),
        optic: {
          kind: "surface-stack",
          name: "ReplayStack",
          surfaces: [
            { radiusMm: 50, thicknessAfterMm: 5, refractiveIndexAfter: 1.5, apertureRadiusMm: 12.5 },
            { radiusMm: -50, thicknessAfterMm: 0, refractiveIndexAfter: 1, apertureRadiusMm: 12.5 },
          ],
        },
        uncertainty: { sourceToEntry: { kind: "fixed" }, entryZ: { kind: "fixed" } },
      } as never,
    }),
  },
  {
    name: "asymmetric-axes",
    boundary: "archive",
    covers: "the example's own 2048-draw archive; x and y differ in every recovered quantity",
    options: () => ({ draws: "archived" }),
  },
  {
    name: "virtual-waist",
    boundary: "archive",
    covers: "L = 20 mm: the recovered waist lies upstream of the source plane (negative waist position)",
    options: (fit) => ({ train: { ...referenceTrainBody(fit), sourceToEntryMm: 20 } as never }),
  },
  {
    name: "independent-normal",
    boundary: "archive",
    covers: "normal uncertainties on L, entryZ and f, independent sampling",
    options: (fit) => ({ train: { ...referenceTrainBody(fit), uncertainty: NORMAL_UNCERTAINTY } as never }),
  },
  {
    name: "joint-normal",
    boundary: "archive",
    covers: "the same normal uncertainties under a valid joint-normal covariance",
    options: (fit) => ({
      train: { ...referenceTrainBody(fit), uncertainty: NORMAL_UNCERTAINTY } as never,
      sampling: {
        schemaVersion: "1",
        geometryDependence: "joint-normal",
        measurementIndependenceConfirmed: true,
        covarianceMm2: [
          [0.25, 0.001, 0.02],
          [0.001, 0.0004, 0],
          [0.02, 0, 0.0625],
        ],
      },
    }),
  },
  {
    name: "lognormal",
    boundary: "archive",
    covers: "log-normal uncertainties on L and f (entryZ normal), independent sampling",
    options: (fit) => ({
      train: {
        ...referenceTrainBody(fit),
        uncertainty: {
          sourceToEntry: { kind: "lognormal", sigmaLog: 0.005 },
          entryZ: { kind: "normal", sigma: 0.02 },
          focalLength: { kind: "lognormal", sigmaLog: 0.005 },
        },
      } as never,
    }),
  },
  {
    name: "aperture-h03-review",
    boundary: "archive",
    covers: "H-03: clear radius 0.4 mm - the larger-axis margin reads about 1.75, the conservative bound about 1.24: risk, reviewable",
    options: (fit) => ({
      train: {
        ...referenceTrainBody(fit),
        optic: { ...referenceTrainBody(fit).optic, apertureRadiusMm: 0.4 },
      },
    }),
  },
  {
    name: "aperture-h03-blocked",
    boundary: "archive",
    covers: "H-03: clear radius 0.3 mm - conservative bound below one: aperture coupling unresolved, source withheld",
    options: (fit) => ({
      train: {
        ...referenceTrainBody(fit),
        optic: { ...referenceTrainBody(fit).optic, apertureRadiusMm: 0.3 },
      },
    }),
  },
  {
    name: "axes-unconfirmed",
    boundary: "archive",
    covers: "5c: axes not declared - the model gate is asked for unconfirmed axes, no source",
    options: () => ({ axes: "unconfirmed" }),
  },
];

/**
 * Builds a deterministic 256x256 frame with linear radiometry.
 * Generates pixels using deterministic core exp so inputs are bit-identical across runtimes.
 */
export function buildPixelLinearObservation(): ReturnType<typeof buildCausticFrameObservation> {
  const size = 256;
  const centre = (size - 1) / 2;
  const sigma = 28;
  const amplitude = 1000;
  const pixels = new Float32Array(size * size);

  for (let y = 0; y < size; y += 1) {
    const dy = y - centre;
    for (let x = 0; x < size; x += 1) {
      const dx = x - centre;
      const r2 = dx * dx + dy * dy;
      const arg = -r2 / (2 * sigma * sigma);
      pixels[y * size + x] = amplitude * dmExp(arg);
    }
  }

  const halfEdge = Math.round(4.5 * sigma);
  const edgeOrigin = Math.round(centre + 0.5) - halfEdge;

  return buildCausticFrameObservation({
    decoded: { pixels, width: size, height: size, dtype: "float32" },
    frameId: "boundary-b-linear-frame-0",
    zMm: 0,
    calibration: { pixelPitchUmX: 3.45, pixelPitchUmY: 3.45 },
    mapping: {
      swapXY: false,
      flipX: false,
      flipY: true,
      offsetXmm: 0,
      offsetYmm: 0,
      confirmed: true,
    },
    radiometry: {
      status: "linear",
      channel: "gray",
      bitDepth: 32,
      iccPresent: false,
      cameraLutKnown: true,
      detectorLinearityConfirmed: true,
      flatFieldStatus: "verified-negligible",
      source: "user",
    },
    background: { method: "none" },
    roi: { x0: edgeOrigin, y0: edgeOrigin, width: 2 * halfEdge, height: 2 * halfEdge },
  });
}

// --- shared helpers for the additional pixel-boundary cases -----------------

const IDENTITY_LAB_MAPPING = {
  swapXY: false,
  flipX: false,
  flipY: false,
  offsetXmm: 0,
  offsetYmm: 0,
  confirmed: true,
} as const;

function linearRadiometryDescriptor(bitDepth: number) {
  return {
    status: "linear",
    channel: "gray",
    bitDepth,
    iccPresent: false,
    cameraLutKnown: true,
    detectorLinearityConfirmed: true,
    flatFieldStatus: "verified-negligible",
    source: "user",
  } as const;
}

/**
 * Deterministic float32 Gaussian frame. Rotation uses exact rational
 * sine/cosine values (e.g. 3/5 and 4/5), never a transcendental Math call.
 * An optional index-based noise floor adds a measurable, reproducible scale.
 */
function gaussianFrame(options: {
  size: number;
  sigmaX: number;
  sigmaY: number;
  cosTheta?: number;
  sinTheta?: number;
  amplitude?: number;
  noise?: (index: number) => number;
}): Float32Array {
  const { size, sigmaX, sigmaY, cosTheta, sinTheta, amplitude = 1000, noise } = options;
  const cosT = cosTheta ?? 1;
  const sinT = sinTheta ?? 0;
  const invSx2 = 1 / (sigmaX * sigmaX);
  const invSy2 = 1 / (sigmaY * sigmaY);
  const a = cosT * cosT * invSx2 + sinT * sinT * invSy2;
  const b = 2 * sinT * cosT * (invSx2 - invSy2);
  const c = sinT * sinT * invSx2 + cosT * cosT * invSy2;
  const centre = (size - 1) / 2;
  const pixels = new Float32Array(size * size);
  for (let y = 0; y < size; y += 1) {
    const dy = y - centre;
    for (let x = 0; x < size; x += 1) {
      const dx = x - centre;
      const arg = -0.5 * (a * dx * dx + b * dx * dy + c * dy * dy);
      const index = y * size + x;
      pixels[index] = amplitude * dmExp(arg) + (noise === undefined ? 0 : noise(index));
    }
  }
  return pixels;
}

/** Deterministic integer pseudo-noise floor in -4..4 counts, no Math.random. */
function smallIntegerNoise(index: number): number {
  const mixed = (index * 2654435761 + 12345) >>> 0;
  return (mixed % 9) - 4;
}

function buildPixelSrgbObservation(): ReturnType<typeof buildCausticFrameObservation> {
  const size = 128;
  const centre = (size - 1) / 2;
  const sigma = 20;
  const amplitude = 220;
  const pixels = new Uint8Array(size * size);
  for (let y = 0; y < size; y += 1) {
    const dy = y - centre;
    for (let x = 0; x < size; x += 1) {
      const dx = x - centre;
      pixels[y * size + x] = Math.round(amplitude * dmExp(-(dx * dx + dy * dy) / (2 * sigma * sigma)));
    }
  }
  return buildCausticFrameObservation({
    decoded: { pixels, width: size, height: size, dtype: "uint8" },
    frameId: "boundary-b-srgb-frame-0",
    zMm: 0,
    calibration: { pixelPitchUmX: 3.45, pixelPitchUmY: 3.45 },
    mapping: IDENTITY_LAB_MAPPING,
    radiometry: {
      status: "nonlinear-display",
      channel: "gray",
      bitDepth: 8,
      iccPresent: false,
      cameraLutKnown: false,
      detectorLinearityConfirmed: false,
      flatFieldStatus: "verified-negligible",
      source: "container",
      transferFunction: "srgb",
    },
    background: { method: "none" },
  });
}

function buildPixelGammaObservation(): ReturnType<typeof buildCausticFrameObservation> {
  const size = 128;
  const centre = (size - 1) / 2;
  const sigma = 20;
  const gamma = 2.2;
  const amplitude = 220;
  const pixels = new Uint8Array(size * size);
  // Encode without a power function: V = A * exp(-r2 / (2 sigma^2 gamma))
  // inverts exactly to A * exp(-r2 / (2 sigma^2)) under gammaDecode.
  for (let y = 0; y < size; y += 1) {
    const dy = y - centre;
    for (let x = 0; x < size; x += 1) {
      const dx = x - centre;
      pixels[y * size + x] = Math.round(amplitude * dmExp(-(dx * dx + dy * dy) / (2 * sigma * sigma * gamma)));
    }
  }
  return buildCausticFrameObservation({
    decoded: { pixels, width: size, height: size, dtype: "uint8" },
    frameId: "boundary-b-gamma-frame-0",
    zMm: 0,
    calibration: { pixelPitchUmX: 3.45, pixelPitchUmY: 3.45 },
    mapping: IDENTITY_LAB_MAPPING,
    radiometry: {
      status: "nonlinear-display",
      channel: "gray",
      bitDepth: 8,
      iccPresent: false,
      cameraLutKnown: false,
      detectorLinearityConfirmed: false,
      flatFieldStatus: "verified-negligible",
      source: "container",
      transferFunction: "gamma",
      gamma,
    },
    background: { method: "none" },
  });
}

function buildPixelRotatedEllipticObservation(): ReturnType<typeof buildCausticFrameObservation> {
  const size = 256;
  // Rotation by the 3-4-5 angle (sine 3/5, cosine 4/5, about 0.6435 rad):
  // exact rationals, so every runtime computes the identical covariance.
  const pixels = gaussianFrame({ size, sigmaX: 32, sigmaY: 24, cosTheta: 4 / 5, sinTheta: 3 / 5 });
  return buildCausticFrameObservation({
    decoded: { pixels, width: size, height: size, dtype: "float32" },
    frameId: "boundary-b-rotated-elliptic-frame-0",
    zMm: 0,
    calibration: { pixelPitchUmX: 3.45, pixelPitchUmY: 3.45 },
    mapping: { ...IDENTITY_LAB_MAPPING, swapXY: true },
    radiometry: linearRadiometryDescriptor(32),
    background: { method: "none" },
  });
}

function buildPixelComparisonObservation(): ReturnType<typeof buildCausticFrameObservation> {
  const size = 256;
  const sigma = 28;
  const pixels = gaussianFrame({ size, sigmaX: sigma, sigmaY: sigma });
  const halfEdge = Math.round(4.5 * sigma);
  const edgeOrigin = Math.round((size - 1) / 2 + 0.5) - halfEdge;
  return buildCausticFrameObservation({
    decoded: { pixels, width: size, height: size, dtype: "float32" },
    frameId: "boundary-b-comparison-frame-0",
    zMm: 0,
    calibration: { pixelPitchUmX: 3.45, pixelPitchUmY: 3.45 },
    mapping: IDENTITY_LAB_MAPPING,
    radiometry: linearRadiometryDescriptor(32),
    background: { method: "none" },
    roi: { x0: edgeOrigin, y0: edgeOrigin, width: 2 * halfEdge, height: 2 * halfEdge },
    comparison: "stage-b",
  });
}

function buildPixelFrameNullObservation(): ReturnType<typeof buildCausticFrameObservation> {
  const size = 160;
  const sigma = 16;
  // The pseudo-noise floor keeps the background rim measurable so the
  // productive frame null model runs with the fixed options below.
  const pixels = gaussianFrame({ size, sigmaX: sigma, sigmaY: sigma, noise: smallIntegerNoise });
  return buildCausticFrameObservation({
    decoded: { pixels, width: size, height: size, dtype: "float32" },
    frameId: "boundary-b-frame-null-frame-0",
    zMm: 0,
    calibration: { pixelPitchUmX: 3.45, pixelPitchUmY: 3.45 },
    mapping: IDENTITY_LAB_MAPPING,
    radiometry: linearRadiometryDescriptor(32),
    background: { method: "none" },
    nullModelOptions: { realizations: 64, seed: 4242, seedStride: 17 },
  });
}

function buildPixelDropoutsObservation(): ReturnType<typeof buildCausticFrameObservation> {
  const size = 128;
  const centre = (size - 1) / 2;
  // Sigma 10 keeps the 96x96 user ROI at about 4.8 coverage sigma, so the
  // plane clears the coverage blocker instead of being blocked by it.
  const sigma = 10;
  const amplitude = 30000;
  const pixels = new Uint16Array(size * size);
  for (let y = 0; y < size; y += 1) {
    const dy = y - centre;
    for (let x = 0; x < size; x += 1) {
      const dx = x - centre;
      pixels[y * size + x] = Math.round(amplitude * dmExp(-(dx * dx + dy * dy) / (2 * sigma * sigma)));
    }
  }
  const zeroDropouts: Array<[number, number]> = [
    [30, 30],
    [90, 80],
    [5, 5],
    [120, 100],
  ];
  // uint16 has no non-finite representation, so no NaN dropout is added; the
  // case stays with zero dropouts inside and outside the ROI and is not blocked.
  for (const [x, y] of zeroDropouts) pixels[y * size + x] = 0;
  return buildCausticFrameObservation({
    decoded: { pixels, width: size, height: size, dtype: "uint16" },
    frameId: "boundary-b-dropouts-frame-0",
    zMm: 0,
    calibration: { pixelPitchUmX: 3.45, pixelPitchUmY: 3.45 },
    mapping: IDENTITY_LAB_MAPPING,
    radiometry: linearRadiometryDescriptor(16),
    background: { method: "none" },
    roi: { x0: 16, y0: 16, width: 96, height: 96 },
  });
}

function buildPixelSaturatedBlockedObservation(): ReturnType<typeof buildCausticFrameObservation> {
  const size = 128;
  const centre = (size - 1) / 2;
  const sigma = 26;
  const amplitude = 30000;
  const pixels = new Uint16Array(size * size);
  for (let y = 0; y < size; y += 1) {
    const dy = y - centre;
    for (let x = 0; x < size; x += 1) {
      const dx = x - centre;
      pixels[y * size + x] = Math.round(amplitude * dmExp(-(dx * dx + dy * dy) / (2 * sigma * sigma)));
    }
  }
  // Full-scale pixels strictly inside the user ROI drive the blocking
  // saturation reason, so this case expects planeStatus === "blocked".
  const saturatedInsideRoi: Array<[number, number]> = [
    [60, 60],
    [60, 70],
    [70, 68],
  ];
  for (const [x, y] of saturatedInsideRoi) pixels[y * size + x] = 65535;
  return buildCausticFrameObservation({
    decoded: { pixels, width: size, height: size, dtype: "uint16" },
    frameId: "boundary-b-saturated-blocked-frame-0",
    zMm: 0,
    calibration: { pixelPitchUmX: 3.45, pixelPitchUmY: 3.45 },
    mapping: IDENTITY_LAB_MAPPING,
    radiometry: linearRadiometryDescriptor(16),
    background: { method: "none" },
    roi: { x0: 32, y0: 32, width: 64, height: 64 },
  });
}

function buildPixelPow2BoundaryObservation(): ReturnType<typeof buildCausticFrameObservation> {
  const size = 256;
  // Sigma 30 plus the tiny noise floor puts smallestSigmaPx at about
  // 3 x CAUSTIC_MC_TARGET_DEC_SIGMA_PX (target is 10 px), well inside
  // [2, 4), so causticDecimationFactor returns exactly the power-of-two
  // step 2. The previous sigma of 20 px measured just below the 2x
  // boundary, so floorLog2 gave 0 and the decimated path never ran.
  const pixels = gaussianFrame({ size, sigmaX: 30, sigmaY: 30, noise: smallIntegerNoise });
  return buildCausticFrameObservation({
    decoded: { pixels, width: size, height: size, dtype: "float32" },
    frameId: "boundary-b-pow2-boundary-frame-0",
    zMm: 0,
    calibration: { pixelPitchUmX: 3.45, pixelPitchUmY: 3.45 },
    mapping: IDENTITY_LAB_MAPPING,
    radiometry: linearRadiometryDescriptor(32),
    background: { method: "none" },
  });
}

export const BOUNDARY_B_CASES: PixelReplayCase[] = [
  {
    name: "pixel-linear",
    boundary: "pixel",
    covers: "boundary B: deterministic 256x256 frame with linear radiometry via buildCausticFrameObservation",
    build: buildPixelLinearObservation,
  },
  {
    name: "pixel-srgb",
    boundary: "pixel",
    covers: "boundary B: 128x128 uint8 sRGB-encoded Gaussian linearized through the productive sRGB transfer branch",
    build: buildPixelSrgbObservation,
  },
  {
    name: "pixel-gamma",
    boundary: "pixel",
    covers: "boundary B: 128x128 uint8 gamma-2.2-encoded Gaussian linearized through the productive gamma transfer branch",
    build: buildPixelGammaObservation,
  },
  {
    name: "pixel-rotated-elliptic",
    boundary: "pixel",
    covers:
      "boundary B: 256x256 float32 elliptical beam (sigma 32x24 px, rotation by the exact 3-4-5 sine/cosine) with swapXY mapping so the rotated moment-ellipse path runs",
    build: buildPixelRotatedEllipticObservation,
  },
  {
    name: "pixel-comparison",
    boundary: "pixel",
    covers: "boundary B: linear frame with comparison stage-b so the analyzeImage comparison branch including fit status runs",
    build: buildPixelComparisonObservation,
  },
  {
    name: "pixel-frame-null",
    boundary: "pixel",
    covers:
      "boundary B: measurable pseudo-noise floor with fixed null model options (64 realizations, fixed seed) so the productive frame null model runs",
    build: buildPixelFrameNullObservation,
  },
  {
    name: "pixel-dropouts",
    boundary: "pixel",
    covers:
      "boundary B: uint16 Gaussian with zero dropouts inside and outside the user ROI and no saturated or non-finite pixels (uint16 cannot hold NaN), so the plane is not blocked",
    build: buildPixelDropoutsObservation,
  },
  {
    name: "pixel-saturated-blocked",
    boundary: "pixel",
    expectBlocked: true,
    covers:
      "boundary B: uint16 Gaussian with full-scale saturated pixels strictly inside the user ROI; the saturation reason blocks the plane, so the case expects planeStatus === blocked",
    build: buildPixelSaturatedBlockedObservation,
  },
  {
    name: "pixel-pow2-boundary",
    boundary: "pixel",
    covers: "boundary B: decimated null model (factor 2)",
    build: buildPixelPow2BoundaryObservation,
  },
];

export type ExchangedArchiveRecord = {
  name: string;
  boundary: "archive";
  covers: string;
  measuredSource: unknown;
  section: unknown;
  beam: unknown;
};

export type ExchangedPixelRecord = {
  name: string;
  boundary: "pixel";
  covers: string;
  // Optional expectation carried across runtimes; absent keys mean the case
  // expects a usable or review plane, not a blocked one.
  expectBlocked?: boolean;
  observation: unknown;
};

export type ExchangedRecord = ExchangedArchiveRecord | ExchangedPixelRecord;

/** Declared like the other cases, so the spec's case-name check covers the fresh contract record too. */
export const FRESH_CONTRACT_CASE: ReplayCaseDeclaration = {
  name: "fresh-contract-c1",
  boundary: "archive",
  covers: "5c C1: fresh contract prepared from the preserved fit order and explicit declarations, recovered null",
};

export function buildFreshContractRecord(): ExchangedArchiveRecord {
  const sample = recoverySectionSample();
  const measuredSource = sample.measuredSource as never;
  const { campaign, nominalGroups, frameGroups, ensemble } = recoveryEvidenceSample();
  const evidence = {
    fit: structuredClone(campaign),
    nominalGroups: structuredClone(nominalGroups),
    fitInput: {
      schemaVersion: "1",
      wavelengthUm: campaign.wavelengthUm,
      zRefMm: campaign.zRefMm,
      groups: structuredClone(frameGroups),
      source: campaign.source,
      fitWeighting: "ols",
      calibration: structuredClone(ARCHIVE_CALIBRATION),
      ensembleDraws: ensemble.nDraws,
    },
  } as never;
  const result = prepareRecoveryContract({
    measuredSource,
    train: sample.train,
    fresh: {
      evidence,
      declarations: {
        axesDeclared: "lab-decoupled",
        geometryDependence: "independent",
        measurementIndependenceConfirmed: true,
      },
    },
    mode: "prefer-archive",
  });
  if (!result.ok) {
    throw new Error(`Fresh contract preparation failed: reasons=${result.reasons.join(", ")}; errors=${result.errors.join("; ")}`);
  }
  return {
    name: FRESH_CONTRACT_CASE.name,
    boundary: "archive",
    covers: FRESH_CONTRACT_CASE.covers,
    measuredSource: sample.measuredSource,
    section: result.section,
    beam: null,
  };
}

/** Builds all boundary A and boundary B records in the current runtime. */
export function buildRecords(): ExchangedRecord[] {
  const fit = recoverySectionSample().fit;
  const archiveRecords: ExchangedRecord[] = BOUNDARY_A_CASES.map((entry) => {
    const sample = recoverySectionSample(entry.options(fit));
    return {
      name: entry.name,
      boundary: "archive",
      covers: entry.covers,
      measuredSource: sample.measuredSource,
      section: sample.section,
      beam: sample.beam,
    };
  });
  const freshContractRecord = buildFreshContractRecord();

  const pixelRecords: ExchangedRecord[] = BOUNDARY_B_CASES.map((entry) => ({
    name: entry.name,
    boundary: "pixel",
    covers: entry.covers,
    expectBlocked: entry.expectBlocked,
    observation: entry.build(),
  }));

  return [...archiveRecords, freshContractRecord, ...pixelRecords];
}

/** Formats a float64 value into an exact 16-hex-digit IEEE 754 representation. */
export function hexOf(val: number): string {
  const buf = new ArrayBuffer(8);
  const view = new DataView(buf);
  view.setFloat64(0, val);
  return "0x" + view.getBigUint64(0).toString(16).padStart(16, "0");
}

function canonicalNumber(value: number): string {
  if (Object.is(value, -0)) return "0";
  if (Number.isFinite(value)) return JSON.stringify(value);
  if (Number.isNaN(value)) return '"NaN"';
  return value > 0 ? '"Infinity"' : '"-Infinity"';
}

/**
 * Complete canonical JSON (all keys preserved, sorted alphabetically, no key filtering).
 * Required by section 8: does NOT exclude fingerprint or override.
 */
export function canonicalFullJson(value: unknown): string {
  if (value === null) return "null";
  if (typeof value === "number") return canonicalNumber(value);
  if (typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map((entry) => (entry === undefined ? "null" : canonicalFullJson(entry))).join(",")}]`;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record)
    .filter((k) => record[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalFullJson(record[k])}`).join(",")}}`;
}

export type Divergence = {
  path: string;
  expected: unknown;
  actual: unknown;
  expectedHex?: string;
  actualHex?: string;
  message: string;
};

/** Finds the first divergence between two structured objects in key-sorted order. */
export function findFirstDivergence(expected: unknown, actual: unknown, path = ""): Divergence | null {
  if (Object.is(expected, actual)) return null;

  if (typeof expected === "number" && typeof actual === "number") {
    if (Number.isNaN(expected) && Number.isNaN(actual)) return null;
    if (Object.is(expected, -0) && Object.is(actual, 0)) return null;
    if (Object.is(expected, 0) && Object.is(actual, -0)) return null;
    return {
      path: path || "(root)",
      expected,
      actual,
      expectedHex: hexOf(expected),
      actualHex: hexOf(actual),
      message: `numeric divergence: ${expected} (${hexOf(expected)}) vs ${actual} (${hexOf(actual)})`,
    };
  }

  if (expected === null || actual === null || typeof expected !== typeof actual) {
    return {
      path: path || "(root)",
      expected,
      actual,
      message: `type mismatch: ${typeof expected} (${String(expected)}) vs ${typeof actual} (${String(actual)})`,
    };
  }

  if (Array.isArray(expected) || Array.isArray(actual)) {
    if (!Array.isArray(expected) || !Array.isArray(actual)) {
      return {
        path: path || "(root)",
        expected,
        actual,
        message: `array mismatch: ${Array.isArray(expected)} vs ${Array.isArray(actual)}`,
      };
    }
    if (expected.length !== actual.length) {
      return {
        path: `${path}.length`,
        expected: expected.length,
        actual: actual.length,
        message: `array length mismatch: ${expected.length} vs ${actual.length}`,
      };
    }
    for (let i = 0; i < expected.length; i += 1) {
      const sub = findFirstDivergence(expected[i], actual[i], `${path}[${i}]`);
      if (sub !== null) return sub;
    }
    return null;
  }

  if (typeof expected === "object" && typeof actual === "object") {
    const recExpected = expected as Record<string, unknown>;
    const recActual = actual as Record<string, unknown>;
    const keysExpected = Object.keys(recExpected).filter((k) => recExpected[k] !== undefined);
    const keysActual = Object.keys(recActual).filter((k) => recActual[k] !== undefined);
    const allKeys = Array.from(new Set([...keysExpected, ...keysActual])).sort((a, b) => {
      if (a === "fingerprint" && b !== "fingerprint") return 1;
      if (b === "fingerprint" && a !== "fingerprint") return -1;
      if (a === "override" && b !== "override") return 1;
      if (b === "override" && a !== "override") return -1;
      return a.localeCompare(b);
    });

    for (const key of allKeys) {
      const subPath = path ? `${path}.${key}` : key;
      if (!(key in recExpected)) {
        return { path: subPath, expected: undefined, actual: recActual[key], message: `missing key in expected: ${key}` };
      }
      if (!(key in recActual)) {
        return { path: subPath, expected: recExpected[key], actual: undefined, message: `missing key in actual: ${key}` };
      }
      const sub = findFirstDivergence(recExpected[key], recActual[key], subPath);
      if (sub !== null) return sub;
    }
    return null;
  }

  return {
    path: path || "(root)",
    expected,
    actual,
    message: `value mismatch: ${String(expected)} vs ${String(actual)}`,
  };
}

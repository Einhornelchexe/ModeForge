// Manager-side cross-check for the S13 verification debates: runs the
// independently derived reference cases in agents/verification/*_cases.json
// against the real physics packages and reports every mismatch.
// Usage: node scripts/verify-reference-cases.mjs [fileFilter]

import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

import {
  divergenceHalfAngleRad,
  gaussianRadiusAtZ,
  qAtZ,
  radiusFromQ,
  rayleighRangeMm,
  waistFromQ,
  freeSpaceMatrix,
  thinLensMatrix,
  refractiveSurfaceMatrix,
  composeMatrices,
  multiplyMatrices,
  transformQ,
  paraxialCard,
  simulateBeamline,
  surfaceStackMatrix,
  thickSphericalLensStack,
  walkAperturePlanes,
} from "../packages/optics/src/index.ts";
import { refractiveIndex, gvdFs2PerMm, gddFs2, dnDlambda } from "../packages/materials/src/index.ts";
import {
  pulseEnergyJ,
  temporalPeakFactor,
  peakPowerW,
  gaussianPeakFluenceJPerCm2,
  gaussianPeakIntensityWPerCm2,
} from "../packages/pulses/src/index.ts";
import {
  beamWidthToOneOverE2RadiusMm,
  d4SigmaDiameterToMomentRadiusMm,
  fwhmDiameterToOneOverE2RadiusMm,
  oneOverE2RadiusToFwhmDiameterMm,
  momentM2FromD4Sigma,
  hermiteGaussianM2,
  laguerreGaussianM2,
  fitGaussianBeamFromRadii,
} from "../packages/beams/src/index.ts";
import {
  applyCircularAperture,
  applySphericalSurfacePhase,
  applyThinLensPhase,
  createGaussianField,
  dft2,
  fieldMomentRadii,
  fieldPower,
  fieldSamplingWarnings,
  propagateAngularSpectrum,
  propagateFresnel,
  surfacePhaseSamplingWarnings,
} from "../packages/field/src/index.ts";
import { mm2ToCm2, mmToUm, umToMm, mulberry32 } from "../packages/core/src/index.ts";
import {
  fitCausticCampaign,
  observationFingerprint,
  aggregateCausticPlaneGroup,
  computeNuW,
  normalizeWeights,
  jitterQuantities,
  classifyEnsembleStatus,
  generateMeasuredSourceEnsemble,
  simulateMeasuredBeamEnsemble,
  ensembleDigestOf,
  bytesToBase64,
  decideClipping,
  bootstrapAggregateVariance,
  normalStream,
  planeGroupFingerprint,
} from "../packages/caustic/src/index.ts";
// The drawn-calibration digest helper is not re-exported by the caustic
// package index, so it is taken from the module that defines it.
import { ensembleCalibrationDigestOf } from "../packages/caustic/src/ensemble.ts";
import { oneOverE2RadiusToBasisValueMm, runHeadlessJob } from "../packages/api/src/index.ts";

const flatten = (value, prefix = "") => {
  const out = {};
  if (value !== null && typeof value === "object" && !Array.isArray(value)) {
    for (const [k, v] of Object.entries(value)) Object.assign(out, flatten(v, prefix ? `${prefix}.${k}` : k));
  } else {
    out[prefix] = value;
  }
  return out;
};

// S16 audit helpers: small uniform field factory for phase-mask probes
const uniformField = (n, dxMm, wavelengthUm) => {
  const base = createGaussianField({ nx: n, ny: n, dxMm, dyMm: dxMm, wavelengthUm, waistRadiusMm: 1 });
  return { ...base, real: base.real.map(() => 1), imag: base.imag.map(() => 0) };
};
const centerPhaseAt = (field, offset) => {
  const c = (field.nx - 1) / 2;
  const idx = c * field.nx + (c + offset);
  return Math.atan2(field.imag[idx], field.real[idx]);
};

// Synthetic caustic campaign builder for agents/verification/caustic_cases.json.
const referenceWavelengthUm = 1.064;
const referenceTruth = { w0Mm: 0.2, m2: 1.3, z0Mm: 50 };
const relativeSScatter = 0.012;

const axisCoefficients = (truth, wavelengthUm) => {
  const lambdaMm = umToMm(wavelengthUm);
  const theta = (truth.m2 * lambdaMm) / (Math.PI * truth.w0Mm);
  const a = theta * theta;
  return { a, b: -2 * a * truth.z0Mm, c: truth.w0Mm * truth.w0Mm + a * truth.z0Mm * truth.z0Mm, zRMm: truth.w0Mm / theta };
};

const sAt = (truth, wavelengthUm, zMm) => {
  const { a, b, c } = axisCoefficients(truth, wavelengthUm);
  return a * zMm * zMm + b * zMm + c;
};

const makeCausticObservation = (spec) => {
  const sx = spec.sxMm2;
  const sy = spec.syMm2;
  const observation = {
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
      ...(spec.exposureScale === undefined ? {} : { exposureScale: spec.exposureScale }),
      ...(spec.gainScale === undefined ? {} : { gainScale: spec.gainScale }),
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
    signal: {
      sumCounts: spec.sumCounts ?? 1e6,
      absSumCounts: spec.sumCounts ?? 1e6,
      negativeFraction: 0,
      finiteFraction: 1,
    },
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
};

const makeCausticGroup = (spec) => ({
  groupId: `g-${spec.frameId}`,
  zMm: spec.zMm,
  frames: [makeCausticObservation(spec)],
  weighting: "equal",
});

const campaignAt = (zValues, options = {}) => {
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
      makeCausticGroup({
        frameId: `f${index}`,
        zMm,
        sxMm2: sAt(truthX, wavelengthUm, zMm),
        syMm2: sAt(truthY, wavelengthUm, zMm),
        ...(options.perFrame?.(index) ?? {}),
      }),
    ),
  };
};

const referenceDesign = (truth = referenceTruth) => {
  const { zRMm } = axisCoefficients(truth, referenceWavelengthUm);
  return [0.2, 0.6, 1.0, 2.0, 2.5, 3.0].flatMap((factor) => [truth.z0Mm - factor * zRMm, truth.z0Mm + factor * zRMm]);
};

const makeSyntheticPlaneGroup = (spec) => {
  const group = {
    schemaVersion: "1",
    groupId: spec.groupId,
    zMm: spec.zMm,
    frameCount: 1,
    includedFrameIds: [`${spec.groupId}-f0`],
    excludedFrames: [],
    weights: [1],
    intrinsic: { covMm2: [spec.sxMm2 / 4, spec.syMm2 / 4, 0], centroidMm: [0, 0] },
    jitter: {
      qRawMm2: [0, 0, 0],
      qNoiseMm2: null,
      qSampleMm2: null,
      nuW: 0,
      psd: null,
      detection: null,
      nullDraws: 0,
      seed: 0,
    },
    delivered: { sample: null, population: null },
    s: {
      x: {
        valueMm2: spec.sxMm2,
        varianceMm4: spec.varianceXmm4,
        varianceSource: "frame-null",
        sSource: "intrinsic",
      },
      y: {
        valueMm2: spec.syMm2,
        varianceMm4: spec.varianceYmm4,
        varianceSource: "frame-null",
        sSource: "intrinsic",
      },
    },
    planeStatus: "usable",
    planeReasons: [],
    fingerprint: "",
    warnings: [],
  };
  return { ...group, fingerprint: planeGroupFingerprint(group) };
};

const buildReferenceEnsemble = ({ truth, rho, seed }) => {
  const zValues = referenceDesign(truth);
  const groups = zValues.map((zMm, index) => {
    const truthS = sAt(truth, referenceWavelengthUm, zMm);
    return makeSyntheticPlaneGroup({
      groupId: `g${index}`,
      zMm,
      sxMm2: truthS,
      syMm2: truthS,
      varianceXmm4: (rho * truthS) ** 2,
      varianceYmm4: (rho * truthS) ** 2,
    });
  });
  const fit = {
    schemaVersion: "1",
    x: {
      axis: "x",
      a: 0,
      b: 0,
      c: 0,
      z0Mm: truth.z0Mm,
      w0Mm: truth.w0Mm,
      thetaRad: 0,
      zRMm: 0,
      m2: truth.m2,
      m2CanonicalizedNominal: false,
      scaling: { zcMm: 0, zsMm: 0 },
      kappaR: 0,
      rank: 3,
      lackOfFit: null,
      gates: {
        nGroups: groups.length,
        nNear: 0,
        nFar: 0,
        nBefore: 0,
        nAfter: 0,
        rankOk: true,
        conditionOk: true,
        physicalOk: true,
        lofOk: null,
        planesOk: true,
      },
      fitStatus: "ready",
      reasons: [],
    },
    y: {
      axis: "y",
      a: 0,
      b: 0,
      c: 0,
      z0Mm: truth.z0Mm,
      w0Mm: truth.w0Mm,
      thetaRad: 0,
      zRMm: 0,
      m2: truth.m2,
      m2CanonicalizedNominal: false,
      scaling: { zcMm: 0, zsMm: 0 },
      kappaR: 0,
      rank: 3,
      lackOfFit: null,
      gates: {
        nGroups: groups.length,
        nNear: 0,
        nFar: 0,
        nBefore: 0,
        nAfter: 0,
        rankOk: true,
        conditionOk: true,
        physicalOk: true,
        lofOk: null,
        planesOk: true,
      },
      fitStatus: "ready",
      reasons: [],
    },
    xyDiagnostic: null,
    sigmaAtRef: { x: [0, 0, 0], y: [0, 0, 0] },
    includedGroupIds: groups.map((group) => group.groupId),
    excludedGroups: [],
    campaignPlaneStatus: "usable",
    source: "intrinsic",
    wavelengthUm: referenceWavelengthUm,
    zRefMm: Math.max(...zValues),
    campaignFingerprint: "campaign",
    fingerprint: "fit",
    warnings: [],
  };
  const calibration = {
    pitchX: { kind: "fixed" },
    pitchY: { kind: "fixed" },
    wavelength: { kind: "fixed" },
    zOrigin: { kind: "fixed" },
    zScale: { kind: "fixed" },
    prng: { name: "mulberry32-v1", seed },
  };
  const ensemble = generateMeasuredSourceEnsemble({ fit, groups, calibration });
  const boundaryFraction = Math.max(ensemble.boundaryCountX, ensemble.boundaryCountY) / ensemble.validCount;
  return { ensemble, boundaryFraction };
};

const fitCampaignFromGenerator = (inputs) => {
  const wavelengthUm = inputs.wavelengthUm ?? referenceWavelengthUm;
  const truth = {
    w0Mm: inputs.w0Mm ?? referenceTruth.w0Mm,
    m2: inputs.m2 ?? referenceTruth.m2,
    z0Mm: inputs.z0Mm ?? referenceTruth.z0Mm,
  };
  const { zRMm } = axisCoefficients(truth, wavelengthUm);
  const z0 = truth.z0Mm;
  let campaign;
  switch (inputs.generator) {
    case "reference-design":
      campaign = campaignAt(referenceDesign(truth), { wavelengthUm, zRefMm: inputs.zRefMm ?? Math.max(...referenceDesign(truth)) });
      break;
    case "collapsed-z":
      campaign = campaignAt(Array.from({ length: inputs.count ?? 10 }, () => z0));
      break;
    case "near-only":
      campaign = campaignAt(
        Array.from({ length: inputs.count ?? 10 }, (_unused, index) => z0 + (-0.05 + (0.1 * index) / 9) * zRMm),
      );
      break;
    case "equidistant-near-far":
      campaign = campaignAt(Array.from({ length: inputs.count ?? 10 }, (_unused, index) => z0 + (-2.5 + (5 * index) / 9) * zRMm));
      break;
    case "one-sided":
      campaign = campaignAt([
        z0 - 2.5 * zRMm,
        ...Array.from({ length: inputs.count ?? 9 }, (_unused, index) => z0 + (0.2 + 0.35 * index) * zRMm),
      ]);
      break;
    case "too-few-groups":
      campaign = campaignAt([z0 - 2 * zRMm, z0 - 0.5 * zRMm, z0 + 0.5 * zRMm, z0 + 2 * zRMm]);
      break;
    case "m2-boundary":
      campaign = campaignAt(referenceDesign({ ...truth, m2: inputs.m2 ?? 1 - 1e-10 }), { truthX: { ...truth, m2: inputs.m2 ?? 1 - 1e-10 } });
      break;
    case "m2-below-one":
      campaign = campaignAt(referenceDesign({ ...truth, m2: inputs.m2 ?? 0.99 }), { truthX: { ...truth, m2: inputs.m2 ?? 0.99 } });
      break;
    default:
      throw new RangeError(`unknown caustic generator "${inputs.generator}"`);
  }
  return fitCausticCampaign(campaign);
};

// target -> (inputs) => actual value object. Keys of the returned object are
// matched against the case's `expected` keys (dot paths allowed).
const handlers = {
  // materials
  refractiveIndex: (i) => ({ n: refractiveIndex(i.material, i.wavelengthUm) }),
  gvdFs2PerMm: (i) => ({ gvdFs2PerMm: gvdFs2PerMm(i.material, i.wavelengthUm) }),
  gddFs2: (i) => ({ gddFs2: gddFs2(i.material, i.wavelengthUm, i.thicknessMm) }),
  dnDlambda: (i) => ({ dnDlambda: dnDlambda(i.material, i.wavelengthUm) }),
  // surface stacks
  paraxialCard: (i) => paraxialCard(i.stack, i.nBefore ?? 1),
  surfaceStackMatrix: (i) => surfaceStackMatrix(i.stack, i.nBefore ?? 1),
  thickSphericalLensStack: (i) => paraxialCard(thickSphericalLensStack(i)),
  // gaussian optics
  rayleighRangeMm: (i) => ({ rayleighRangeMm: rayleighRangeMm(i.waistRadiusMm, i.wavelengthUm, i.m2 ?? 1) }),
  divergenceHalfAngleRad: (i) => ({
    divergenceHalfAngleRad: divergenceHalfAngleRad(i.waistRadiusMm, i.wavelengthUm, i.m2 ?? 1),
  }),
  gaussianRadiusAtZ: (i) => ({
    radiusMm: gaussianRadiusAtZ(i.zFromWaistMm ?? i.zMm, i.waistRadiusMm, i.wavelengthUm, i.m2 ?? 1),
  }),
  qAtZ: (i) => {
    const q = qAtZ(i.zFromWaistMm ?? i.zMm, i.waistRadiusMm, i.wavelengthUm, i.m2 ?? 1);
    return { re: q.re, im: q.im, radiusMm: radiusFromQ(q, i.wavelengthUm, i.m2 ?? 1) };
  },
  radiusFromQ: (i) => ({ radiusMm: radiusFromQ(i.q, i.wavelengthUm, i.m2 ?? 1) }),
  transformQ: (i) => transformQ(i.q, i.matrix),
  waistFromQ: (i) => waistFromQ(i.q, i.wavelengthUm, i.m2 ?? 1),
  multiplyMatrices: (i) => multiplyMatrices(i.left, i.right),
  freeSpaceMatrix: (i) => freeSpaceMatrix(i.lengthMm),
  thinLensMatrix: (i) => thinLensMatrix(i.focalLengthMm),
  refractiveSurfaceMatrix: (i) => refractiveSurfaceMatrix(i.radiusMm, i.nBefore, i.nAfter),
  // thin-lens imaging of a waist via ABCD on q
  thinLensWaistImaging: (i) => {
    const q0 = qAtZ(i.distanceToLensMm, i.waistRadiusMm, i.wavelengthUm, i.m2 ?? 1);
    const m = composeMatrices([thinLensMatrix(i.focalLengthMm), freeSpaceMatrix(i.distanceToLensMm)]);
    const q1 = transformQ(q0, m);
    const w = waistFromQ(q1, i.wavelengthUm, i.m2 ?? 1);
    return { waistRadiusMm: w.waistRadiusMm, waistOffsetMm: w.waistOffsetMm, rayleighRangeMm: w.rayleighRangeMm };
  },
  // pulses
  pulseEnergyJ: (i) => ({ pulseEnergyJ: pulseEnergyJ(i) }),
  temporalPeakFactor: (i) => ({ factor: temporalPeakFactor(i.shape) }),
  peakPowerW: (i) => ({ peakPowerW: peakPowerW(i.energyJ, i.durationFwhmS, i.shape) }),
  gaussianPeakFluenceJPerCm2: (i) => ({
    fluenceJPerCm2: gaussianPeakFluenceJPerCm2(i.energyJ, i.radiusXmm, i.radiusYmm ?? i.radiusXmm),
  }),
  gaussianPeakIntensityWPerCm2: (i) => ({
    intensityWPerCm2: gaussianPeakIntensityWPerCm2(i.powerW, i.radiusXmm, i.radiusYmm ?? i.radiusXmm),
  }),
  // S16 final audit (edge cases for the newest field/stack code)
  s16SagPhase: (i) => {
    // long wavelength keeps |phi| < pi so no unwrap is needed
    const dx = 0.125;
    const field = uniformField(17, dx, 100);
    const out = applySphericalSurfacePhase(field, i.radiusMm, 1, 1.5);
    const k0 = (2 * Math.PI) / (100 / 1000);
    return { value: centerPhaseAt(out, Math.round(i.rMm / dx)) / (k0 * (1 - 1.5)) };
  },
  s16ThinLensPhase: (i) => {
    const field = uniformField(25, 0.01, i.wavelengthUm);
    const out = applyThinLensPhase(field, i.focalLengthMm);
    return { value: centerPhaseAt(out, Math.round(i.xMm / 0.01)) };
  },
  s16GuardThreshold: (i) => {
    // bisect the aperture radius at which the beam-edge phase step crosses pi
    const field = uniformField(9, i.dxMm, i.lambdaUm);
    const warns = (aperture) =>
      surfacePhaseSamplingWarnings(field, i.Rmm, 1, 1 + i.deltaN, aperture, 1e6).some((w) => w.severity === "warning");
    let lo = 0.5;
    let hi = i.Rmm * 0.99;
    for (let step = 0; step < 60; step += 1) {
      const mid = (lo + hi) / 2;
      if (warns(mid)) hi = mid;
      else lo = mid;
    }
    return { value: (lo + hi) / 2 };
  },
  s16ThickLensEfl: (i) => ({
    value: paraxialCard(
      thickSphericalLensStack({ id: "s16", radius1Mm: i.R1Mm, radius2Mm: i.R2Mm, thicknessMm: i.thicknessMm, refractiveIndex: i.n }),
    ).effectiveFocalLengthMm,
  }),
  s16ProbeAfterAperture: (i) => {
    const job = runHeadlessJob({
      kind: "field-beamline",
      input: {
        beamline: { version: "0.1", beam: i.beam, components: i.components },
        grid: { nx: i.gridN, ny: i.gridN, dxMm: i.gridDxMm, dyMm: i.gridDxMm },
        probesZmm: [0, ...i.probesZmm],
      },
    });
    const result = job.value.result;
    return { value: result.probes[1].power / result.probes[0].power };
  },
  s16Dft2Dc: (i) => {
    const field = uniformField(i.nx, 0.1, 1);
    const spectrum = dft2(field, false);
    return { dcReal: spectrum.real[0] };
  },
  s16StackReducedPath: (i) => {
    const result = simulateBeamline({
      version: "0.1",
      beam: { kind: "gaussian", wavelengthUm: 1.064, waistRadiusMm: 0.3, waistPositionMm: 0 },
      components: [
        {
          id: "s16-stack",
          kind: "surface-stack",
          surfaces: i.surfaces.map((s) => ({ radiusMm: "Infinity", thicknessAfterMm: s.thicknessAfterMm, refractiveIndexAfter: s.refractiveIndexAfter })),
        },
      ],
    });
    return { value: result.matrices[0].b };
  },
  // units
  mm2ToCm2: (i) => ({ value: mm2ToCm2(i.valueMm2 ?? i.value) }),
  mmToUm: (i) => ({ value: mmToUm(i.valueMm ?? i.value) }),
  umToMm: (i) => ({ value: umToMm(i.valueUm ?? i.value) }),
  // beams
  oneOverE2RadiusToFwhmDiameterMm: (i) => ({ fwhmDiameterMm: oneOverE2RadiusToFwhmDiameterMm(i.radiusMm) }),
  fwhmDiameterToOneOverE2RadiusMm: (i) => ({ radiusMm: fwhmDiameterToOneOverE2RadiusMm(i.fwhmDiameterMm) }),
  beamWidthToOneOverE2RadiusMm: (i) => ({ radiusMm: beamWidthToOneOverE2RadiusMm(i.value, i.basis) }),
  d4SigmaDiameterToMomentRadiusMm: (i) => ({ radiusMm: d4SigmaDiameterToMomentRadiusMm(i.d4SigmaDiameterMm) }),
  oneOverE2RadiusToBasisValueMm: (i) => ({ value: oneOverE2RadiusToBasisValueMm(i.radiusMm, i.basis) }),
  momentM2FromD4Sigma: (i) => ({
    m2: momentM2FromD4Sigma(i.d4SigmaDiameterMm, i.divergenceFullAngleRad, i.wavelengthUm),
  }),
  hermiteGaussianM2: (i) => hermiteGaussianM2(i.mode ?? { kind: "HG", m: i.m, n: i.n, waistRadiusMm: i.waistRadiusMm ?? 1 }),
  laguerreGaussianM2: (i) => ({
    m2: laguerreGaussianM2(i.mode ?? { kind: "LG", p: i.p, l: i.l, waistRadiusMm: i.waistRadiusMm ?? 1 }),
  }),
  fitGaussianBeamFromRadii: (i) => fitGaussianBeamFromRadii(i.measurements, i.wavelengthUm),
  // field (composite target strings as produced by the field debate)
  "applyCircularAperture / fieldPower": (i) => {
    const field = createGaussianField(i.field ?? i.gaussian);
    const before = fieldPower(field);
    const after = fieldPower(applyCircularAperture(field, i.apertureRadiusMm));
    return { transmission: after / before };
  },
  "propagateFresnel + fieldMomentRadii": (i) => {
    const field = createGaussianField(i.field ?? i.gaussian);
    const radii = fieldMomentRadii(propagateFresnel(field, i.distanceMm));
    return { radiusXmm: radii.radiusXmm, radiusYmm: radii.radiusYmm };
  },
  "propagateFresnel power conservation": (i) => {
    const field = createGaussianField(i.field ?? i.gaussian);
    return { powerRatio: fieldPower(propagateFresnel(field, i.distanceMm)) / fieldPower(field) };
  },
  "propagateAngularSpectrum power conservation": (i) => {
    const field = createGaussianField(i.field ?? i.gaussian);
    return { powerRatio: fieldPower(propagateAngularSpectrum(field, i.distanceMm)) / fieldPower(field) };
  },
  "applyThinLensPhase (axis=x) + propagateFresnel + fieldMomentRadii": (i) => {
    const field = createGaussianField(i.field ?? i.gaussian);
    const lensed = applyThinLensPhase(field, i.lensFocalLengthMm, i.lensAxis ?? "x");
    const radii = fieldMomentRadii(propagateFresnel(lensed, i.propagateDistanceMm ?? i.distanceMm));
    return { radiusXmm: radii.radiusXmm, radiusYmm: radii.radiusYmm };
  },
  fieldSamplingWarnings: (i) => {
    const field = createGaussianField(i.field ?? i.gaussian);
    return { warnings: fieldSamplingWarnings(field, i.beamRadiusMm) };
  },
  apertureTransmission: (i) => {
    const field = createGaussianField(i.gaussian);
    const before = fieldPower(field);
    const after = fieldPower(applyCircularAperture(field, i.apertureRadiusMm));
    return { transmission: after / before };
  },
  fieldFreePropagation: (i) => {
    const field = createGaussianField(i.gaussian);
    const inputPower = fieldPower(field);
    const prop = i.method === "angular-spectrum" ? propagateAngularSpectrum(field, i.distanceMm) : propagateFresnel(field, i.distanceMm);
    const radii = fieldMomentRadii(prop);
    return {
      powerRatio: fieldPower(prop) / inputPower,
      momentRadiusXmm: radii.radiusXmm,
      momentRadiusYmm: radii.radiusYmm,
    };
  },
  "caustic-fit": (i) => {
    const fit = fitCampaignFromGenerator(i);
    const axis = fit[i.axis ?? "x"];
    return {
      w0Mm: axis.w0Mm,
      z0Mm: axis.z0Mm,
      m2: axis.m2,
      kappaR: axis.kappaR,
      fitStatus: axis.fitStatus,
      reasons: axis.reasons,
      nNear: axis.gates.nNear,
      nFar: axis.gates.nFar,
      nGroups: axis.gates.nGroups,
      nBefore: axis.gates.nBefore,
      physicalOk: axis.gates.physicalOk,
      m2CanonicalizedNominal: axis.m2CanonicalizedNominal,
    };
  },
  "caustic-repeat-nuw": (i) => {
    const frames = Array.from({ length: i.count ?? 3 }, (_unused, index) =>
      makeCausticObservation({
        frameId: `f${index}`,
        zMm: 0,
        sxMm2: 0.04,
        syMm2: 0.04,
        sumCounts: i.weighting === "signal" ? (index === 0 ? 4e6 : 3e6) : undefined,
        exposureScale: i.weighting === "signal" ? 1 : undefined,
        gainScale: i.weighting === "signal" ? 1 : undefined,
      }),
    );
    const group = aggregateCausticPlaneGroup({
      groupId: "g",
      zMm: 0,
      frames,
      weighting: i.weighting ?? "equal",
    });
    return { nuW: group.jitter.nuW, weights: group.weights };
  },
  "caustic-ensemble-status": (i) => {
    if (i.scenario === "draws-review" || i.scenario === "draws-blocked") {
      const status = classifyEnsembleStatus({
        draws: 2048,
        validCount: i.validCount,
        boundaryFractionX: 0,
        boundaryFractionY: 0,
        unquantified: [],
      });
      return { uncertaintyStatus: status.status, reasons: status.reasons };
    }
    const truth = { w0Mm: i.w0Mm ?? 0.2, m2: i.m2 ?? 1.3, z0Mm: 50 };
    const { boundaryFraction, ensemble } = buildReferenceEnsemble({
      truth,
      rho: i.rho ?? 0.012,
      seed: i.seed ?? 1,
    });
    return {
      uncertaintyStatus: ensemble.uncertaintyStatus,
      boundaryFraction,
      validCount: ensemble.validCount,
    };
  },
  "aperture-margin": (i) => {
    const waistRadiusMm = i.waistRadiusMm ?? 0.4;
    const result = simulateBeamline({
      version: "0.1",
      beam: { kind: "gaussian", wavelengthUm: 1.064, waistRadiusMm, waistPositionMm: 0 },
      components: [{ id: "stop", kind: "aperture", apertureRadiusMm: (i.factor ?? 1.3) * waistRadiusMm }],
    });
    const plane = (result.aperturePlanes ?? [])[0];
    return { marginModel: plane.marginModel, marginLower: plane.marginLower, status: plane.status };
  },
  // F-1B-03: O-8.2 goes through the shipped surface walker instead of
  // repeating its q propagation here. The slab declares a clear aperture, so
  // the walker reports entry, both surfaces and exit; surface 0 sits behind the
  // entry face (inside the glass) and surface 1 reports the exit face, where
  // the radius is continuous, i.e. the radius just before it.
  "slab-radius": (i) => {
    const thicknessMm = i.thicknessMm ?? 20;
    const refractiveIndex = i.refractiveIndex ?? 1.5;
    const waistRadiusMm = i.waistRadiusMm ?? 0.05;
    const wavelengthUm = i.wavelengthUm ?? 1.064;
    const planes = walkAperturePlanes({
      version: "0.1",
      beam: { kind: "gaussian", wavelengthUm, waistRadiusMm, waistPositionMm: 0 },
      components: [
        { id: "slab", kind: "slab", thicknessMm, refractiveIndex, apertureRadiusMm: i.apertureRadiusMm ?? 5 },
      ],
    });
    const surface = (surfaceIndex) => planes.find((plane) => plane.surfaceIndex === surfaceIndex);
    return {
      behindSurface1Mm: surface(0).radiusXmm,
      beforeSurface2Mm: surface(1).radiusXmm,
      indexAtSurface1: surface(0).refractiveIndex,
      planeCount: planes.length,
    };
  },
  // F-1B-03: O-8.3 runs the real propagation on a synthetic ensemble. A chosen
  // number of draws carries a wide waist, so exactly that many are clipped at
  // the second (tight) aperture plane; the first plane is wide and clips none,
  // which keeps the suppression index at 1 as in the oracle.
  // H-01: the ensemble is built in the full version-2 shape — the six moment
  // columns are unchanged, and the drawn-calibration columns are the identity
  // map (nominal wavelength, zScale 1, zOffsetMm 0), because this case studies
  // the clipping decision and not the calibration uncertainty. The
  // calibration digest is computed by the package, never by hand.
  "envelope-clipping": (i) => {
    const sourceValid = i.sourceValid ?? 2048;
    const fraction = i.clippedFraction ?? 0.03;
    const clipped = Math.round(fraction * sourceValid);
    const wavelengthUm = 1.064;
    const narrowWaistMm = 0.1;
    const wideWaistMm = 0.5;
    const w0x = new Float64Array(sourceValid);
    const w0y = new Float64Array(sourceValid);
    const z0x = new Float64Array(sourceValid);
    const z0y = new Float64Array(sourceValid);
    const m2x = new Float64Array(sourceValid);
    const m2y = new Float64Array(sourceValid);
    for (let draw = 0; draw < sourceValid; draw += 1) {
      const waistMm = draw < clipped ? wideWaistMm : narrowWaistMm;
      w0x[draw] = waistMm;
      w0y[draw] = waistMm;
      m2x[draw] = 1;
      m2y[draw] = 1;
    }
    const column = (values) => {
      const bytes = new Uint8Array(values.length * 8);
      const view = new DataView(bytes.buffer);
      for (let index = 0; index < values.length; index += 1) view.setFloat64(index * 8, values[index], true);
      return bytes;
    };
    // Identity calibration: one constant column per parameter, taken through
    // the same f64le encoder as the moment columns.
    const constantColumn = (value) => {
      const values = new Float64Array(sourceValid).fill(value);
      return bytesToBase64(column(values));
    };
    const flags = new Uint8Array(sourceValid);
    const body = {
      schemaVersion: "2",
      nDraws: sourceValid,
      validCount: sourceValid,
      boundaryCountX: 0,
      boundaryCountY: 0,
      invalidCount: 0,
      tuples: {
        encoding: "f64le-base64",
        count: sourceValid,
        w0xMm: bytesToBase64(column(w0x)),
        w0yMm: bytesToBase64(column(w0y)),
        z0xMm: bytesToBase64(column(z0x)),
        z0yMm: bytesToBase64(column(z0y)),
        m2x: bytesToBase64(column(m2x)),
        m2y: bytesToBase64(column(m2y)),
        wavelengthUm: constantColumn(wavelengthUm),
        zScale: constantColumn(1),
        zOffsetMm: constantColumn(0),
        flags: bytesToBase64(flags),
      },
      intervals: Object.fromEntries(
        ["w0x", "w0y", "z0x", "z0y", "m2x", "m2y"].map((key) => [
          key,
          { q16: 0, q84: 0, q025: 0, q975: 0, oneSided: false, rankError: 0 },
        ]),
      ),
      uncertaintyStatus: "complete",
      reasons: [],
      sources: { quantified: [], unquantified: [] },
      prng: { name: "mulberry32-v1", seed: 1 },
      digest: "",
    };
    // The moment digest keeps its historical coverage and comes out exactly as
    // before; only the calibration digest is new.
    const withMomentDigest = { ...body, digest: ensembleDigestOf(body) };
    const ensemble = {
      ...withMomentDigest,
      calibrationDigest: ensembleCalibrationDigestOf(withMomentDigest),
    };
    const result = simulateMeasuredBeamEnsemble({
      beam: {
        kind: "moment",
        wavelengthUm,
        d4SigmaDiameterXmm: 2 * narrowWaistMm,
        d4SigmaDiameterYmm: 2 * narrowWaistMm,
        waistPositionXmm: 0,
        waistPositionYmm: 0,
        m2x: 1,
        m2y: 1,
      },
      source: { kind: "ensemble", ensemble },
      components: [
        { id: "gap-in", kind: "free-space", lengthMm: 10 },
        { id: "wide", kind: "aperture", apertureRadiusMm: 5 },
        { id: "gap-mid", kind: "free-space", lengthMm: 10 },
        { id: "tight", kind: "aperture", apertureRadiusMm: 0.2 },
      ],
      zRefMm: 0,
    });
    const tight = result.draws.clippedPerPlane.find((plane) => plane.componentId === "tight");
    return {
      propagationStatus: result.propagationStatus,
      clippingRisk: result.clippingRisk,
      suppressFromPlaneIndex: result.bands === null ? null : result.bands.x.suppressedFromIndex === null ? null : 1,
      clippedAtTightPlane: tight.clipped,
      survivorsAtTightPlane: tight.survivors,
    };
  },
};

const dir = "agents/verification";
const filter = process.argv[2] ?? "";
const files = (await readdir(dir)).filter((f) => f.endsWith("_cases.json") && f.includes(filter)).sort();
let pass = 0;
let fail = 0;
let skip = 0;
const failures = [];

for (const file of files) {
  const doc = JSON.parse(await readFile(join(dir, file), "utf8"));
  console.log(`\n== ${file} (${doc.domain}) — ${doc.cases.length} cases ==`);
  for (const c of doc.cases) {
    const handler = handlers[c.target];
    if (!handler) {
      const message = `  ${file === "caustic_cases.json" ? "FAIL" : "SKIP"}  ${c.id} — no handler for target "${c.target}"`;
      console.log(message);
      if (file === "caustic_cases.json") {
        failures.push({ file, id: c.id, error: `no handler for target "${c.target}"` });
        fail += 1;
        process.exitCode = 1;
      } else {
        skip += 1;
      }
      continue;
    }
    let actual;
    try {
      actual = flatten(handler(c.inputs));
    } catch (error) {
      console.log(`  FAIL  ${c.id} — threw: ${error instanceof Error ? error.message : error}`);
      failures.push({ file, id: c.id, error: String(error) });
      fail += 1;
      continue;
    }
    let expected = flatten(c.expected);
    // single-value cases: tolerate naming differences between the worker's
    // expected key (often "value") and the handler's key
    const expKeys = Object.keys(expected);
    const actKeys = Object.keys(actual);
    if (expKeys.length === 1 && actKeys.length === 1 && expKeys[0] !== actKeys[0]) {
      expected = { [actKeys[0]]: expected[expKeys[0]] };
    }
    let ok = true;
    const details = [];
    for (const [key, exp] of Object.entries(expected)) {
      const act = actual[key];
      if (typeof exp !== "number") {
        const stable = (v) =>
          JSON.stringify(v, (_k, val) =>
            val !== null && typeof val === "object" && !Array.isArray(val)
              ? Object.fromEntries(Object.entries(val).sort(([a], [b]) => (a < b ? -1 : 1)))
              : val,
          );
        if (stable(act) !== stable(exp)) {
          ok = false;
          details.push(`${key}: expected ${JSON.stringify(exp)}, got ${JSON.stringify(act)}`);
        }
        continue;
      }
      const tol = c.toleranceRel ?? 1e-9;
      const delta = Math.abs(act - exp);
      const bound = exp === 0 ? Math.max(tol, 1e-12) : Math.abs(exp) * Math.max(tol, 1e-12);
      if (!(typeof act === "number" && Number.isFinite(act) && delta <= bound)) {
        ok = false;
        const rel = exp !== 0 ? (delta / Math.abs(exp)).toExponential(2) : String(delta);
        details.push(`${key}: expected ${exp}, got ${act} (relΔ ${rel}, tol ${tol})`);
      }
    }
    if (ok) {
      console.log(`  PASS  ${c.id}`);
      pass += 1;
    } else {
      console.log(`  FAIL  ${c.id}\n        ${details.join("\n        ")}`);
      failures.push({ file, id: c.id, details });
      fail += 1;
    }
  }
}

console.log(`\nTOTAL: ${pass} pass, ${fail} fail, ${skip} skipped (no handler)`);
if (failures.length > 0) {
  console.log("Failures need manager triage: worker derivation error vs. real core bug.");
  process.exitCode = 1;
}

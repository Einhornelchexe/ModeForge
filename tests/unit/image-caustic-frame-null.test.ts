import assert from "node:assert/strict";
import test from "node:test";

import { dmath } from "../../packages/core/src/index.ts";
import { mulberry32, uniformOpen01 } from "../../packages/core/src/prng.ts";
import type { LabAxisMapping, RadiometryDescriptor } from "../../packages/caustic/src/contracts.ts";
import {
  applyBackground,
  autoBackgroundCornerRects,
  refitBackgroundOnField,
  type BackgroundRect,
  type BackgroundRefitMethod,
} from "../../packages/image/src/background.ts";
import { buildCausticFrameObservation } from "../../packages/image/src/caustic.ts";
import { causticFarRingGeometry, causticRingGeometry } from "../../packages/image/src/caustic-sweep.ts";
import type { ImageCalibration } from "../../packages/image/src/contracts.ts";
import {
  buildFrameNullModel,
  causticDecimationFactor,
  cleanProfileModel,
  createNoisePairStream,
  expectedProfileWidthChange,
  nearestRankQuantile,
  resolutionVerdict,
  runRoiNullModel,
  sampleCleanProfile,
  truncationBoundPercent,
  widthScatterVerdict,
  type NullModelBackground,
} from "../../packages/image/src/frame-null.ts";
import { mapCovarianceToLab } from "../../packages/image/src/lab-mapping.ts";
import { computeRectMoments } from "../../packages/image/src/moments.ts";
import {
  CAUSTIC_MC_MAX_TOTAL_PIXELS,
  CAUSTIC_MC_REALIZATIONS,
  CAUSTIC_MC_SEED,
  CAUSTIC_MC_SEED_STRIDE,
  CAUSTIC_MC_TARGET_DEC_SIGMA_PX,
  CAUSTIC_RING_NULL_QUANTILE,
  CAUSTIC_RING_SENSITIVITY_LOW_FRACTION,
  CAUSTIC_ROI_NULL_SEED_OFFSET,
  CAUSTIC_SWEEP_CONVERGENCE_QUANTILE,
} from "../../packages/image/src/thresholds.ts";

// Pack-1-Plan v6 sections 2.3 and 2.4, oracles O-2.3a..c, O-2.4 and O-2.4b.
//
// The synthetic frames use the deterministic mulberry32 + Box-Muller generator
// of tests/unit/image-verification-cases.test.ts (that file is not touched):
// u1 = 1 - rand(), u2 = rand(), the cosine member first, the sine partner
// cached, iteration row-major. The PRNG is mulberry32-v1 from packages/core,
// so the fixtures are bit-reproducible and independent of the null model's own
// streams.

const MAPPING: LabAxisMapping = {
  swapXY: false,
  flipX: false,
  flipY: true,
  offsetXmm: 0,
  offsetYmm: 0,
  confirmed: true,
};

const RADIOMETRY: RadiometryDescriptor = {
  status: "linear",
  channel: "gray",
  bitDepth: 32,
  iccPresent: false,
  cameraLutKnown: true,
  detectorLinearityConfirmed: true,
  flatFieldStatus: "verified-negligible",
  source: "user",
};

function gaussPairFactory(seed: number): () => number {
  const next = mulberry32(seed);
  let spare: number | null = null;
  return () => {
    if (spare !== null) {
      const value = spare;
      spare = null;
      return value;
    }
    const u1 = 1 - uniformOpen01(next);
    const u2 = uniformOpen01(next);
    const radius = Math.sqrt(-2 * Math.log(u1));
    const angle = 2 * Math.PI * u2;
    spare = radius * Math.sin(angle);
    return radius * Math.cos(angle);
  };
}

type Scene = {
  width: number;
  height: number;
  centerXPx: number;
  centerYPx: number;
  sigmaXPx: number;
  sigmaYPx: number;
  amplitudeCounts: number;
};

function modelFrame(scene: Scene): Float64Array {
  const values = new Float64Array(scene.width * scene.height);
  for (let y = 0; y < scene.height; y += 1) {
    const dy = y - scene.centerYPx;
    for (let x = 0; x < scene.width; x += 1) {
      const dx = x - scene.centerXPx;
      values[y * scene.width + x] =
        scene.amplitudeCounts *
        Math.exp(-(dx * dx) / (2 * scene.sigmaXPx * scene.sigmaXPx) - (dy * dy) / (2 * scene.sigmaYPx * scene.sigmaYPx));
    }
  }
  return values;
}

function noisyFrame(model: Float64Array, sigmaB: number, seed: number): Float32Array {
  const gauss = gaussPairFactory(seed);
  const values = new Float32Array(model.length);
  for (let index = 0; index < model.length; index += 1) values[index] = model[index] + sigmaB * gauss();
  return values;
}

test("O-2.3a a noise-free Gaussian maps onto the exact laboratory covariance", () => {
  // 300x240, sigma 11 x 6 px, pitch 3.45 / 1.15 um. The window reaches 13.6
  // sigma on x and 20 sigma on y, so the truncation bias is below 1e-40 and
  // the discrete second moment of a sampled Gaussian equals the continuous one
  // to machine precision.
  const scene: Scene = {
    width: 300,
    height: 240,
    centerXPx: 149.5,
    centerYPx: 119.5,
    sigmaXPx: 11,
    sigmaYPx: 6,
    amplitudeCounts: 1000,
  };
  const calibration: ImageCalibration = { pixelPitchUmX: 3.45, pixelPitchUmY: 1.15 };
  const values = modelFrame(scene);
  const moments = computeRectMoments(
    { values, width: scene.width, height: scene.height },
    { x0: 0, y0: 0, width: scene.width, height: scene.height },
  );
  assert.equal(moments.valid, true);
  const lab = mapCovarianceToLab(
    {
      centroidXPx: moments.centroidXPx as number,
      centroidYPx: moments.centroidYPx as number,
      covXxPx2: moments.covXxPx2 as number,
      covYyPx2: moments.covYyPx2 as number,
      covXyPx2: moments.covXyPx2 as number,
    },
    calibration,
    MAPPING,
  );
  const expectedXx = 121 * (3.45e-3) ** 2;
  const expectedYy = 36 * (1.15e-3) ** 2;
  assert.ok(Math.abs(lab.covXxMm2 - expectedXx) <= 1e-9 * expectedXx, `C_xx ${lab.covXxMm2} vs ${expectedXx}`);
  assert.ok(Math.abs(lab.covYyMm2 - expectedYy) <= 1e-9 * expectedYy, `C_yy ${lab.covYyMm2} vs ${expectedYy}`);
  assert.ok(Math.abs(lab.covXyMm2) <= 1e-9 * expectedYy, `C_xy ${lab.covXyMm2}`);
  // w = 2 sqrt(C), D4sigma = 2 w - the second-moment definition, no fit.
  const wx = 2 * Math.sqrt(lab.covXxMm2);
  assert.ok(Math.abs(wx - 2 * 11 * 3.45e-3) <= 1e-9 * wx);
});

test("O-2.3b the 64-realization null recovers V_k, B_C and the width scatter of 400 independent draws", () => {
  // The window IS the ROI (88 x 88 around a sigma 11 beam, i.e. exactly the
  // 4 sigma coverage the caustic ROI aims at), so the null and the truth run
  // add noise to the same pixels and any truncation bias cancels between them.
  const scene: Scene = {
    width: 88,
    height: 88,
    centerXPx: 43.5,
    centerYPx: 43.5,
    sigmaXPx: 11,
    sigmaYPx: 11,
    amplitudeCounts: 1000,
  };
  const sigmaB = scene.amplitudeCounts / 50; // SNR 50
  const calibration: ImageCalibration = { pixelPitchUmX: 3.45, pixelPitchUmY: 3.45 };
  const model = modelFrame(scene);
  const roi = { x0: 0, y0: 0, width: scene.width, height: scene.height };

  // Estimator under test: the null runs on the NOISE-FREE frame, so it
  // estimates exactly the quantities the truth run measures. Eight independent
  // seed bases show what the 64-draw estimator does ON AVERAGE; each of them is
  // an ordinary shipped run.
  const seedBases = [0x0caf0001, 0x0caf0002, 0x0caf0003, 0x0caf0004, 0x0caf0005, 0x0caf0006, 0x0caf0007, 0x0caf0008];
  const runs = seedBases.map((seed) =>
    buildFrameNullModel({
      corrected: { values: model, width: scene.width, height: scene.height },
      baseRect: roi,
      sigmaBCounts: sigmaB,
      scaleSource: "mad",
      calibration,
      mapping: MAPPING,
      sigmaMinPx: 11,
      seed,
    }),
  );
  for (const run of runs) {
    assert.equal(run.available, true);
    assert.equal(run.realizations, CAUSTIC_MC_REALIZATIONS);
    assert.equal(run.validRealizations, CAUSTIC_MC_REALIZATIONS);
    assert.equal(run.decimationFactor, 1);
  }

  const meanOf = (values: number[]): number => values.reduce((sum, value) => sum + value, 0) / values.length;
  const varianceOf = (values: number[]): number => {
    const mean = meanOf(values);
    return values.reduce((sum, value) => sum + (value - mean) * (value - mean), 0) / (values.length - 1);
  };

  // Truth: 400 independent noise draws from a disjoint seed base.
  const truthDraws = 400;
  const centroidX: number[] = [];
  const centroidY: number[] = [];
  const covXx: number[] = [];
  const covYy: number[] = [];
  const widthX: number[] = [];
  const widthY: number[] = [];
  const scratch = new Float64Array(model.length);
  for (let draw = 0; draw < truthDraws; draw += 1) {
    const gauss = gaussPairFactory((0x5eed0000 + draw * 0x01000193) >>> 0);
    for (let index = 0; index < model.length; index += 1) scratch[index] = model[index] + sigmaB * gauss();
    const moments = computeRectMoments({ values: scratch, width: scene.width, height: scene.height }, roi);
    assert.equal(moments.valid, true);
    const lab = mapCovarianceToLab(
      {
        centroidXPx: moments.centroidXPx as number,
        centroidYPx: moments.centroidYPx as number,
        covXxPx2: moments.covXxPx2 as number,
        covYyPx2: moments.covYyPx2 as number,
        covXyPx2: moments.covXyPx2 as number,
      },
      calibration,
      MAPPING,
    );
    centroidX.push(lab.centroidXmm);
    centroidY.push(lab.centroidYmm);
    covXx.push(lab.covXxMm2);
    covYy.push(lab.covYyMm2);
    widthX.push(2 * Math.sqrt(lab.covXxMm2));
    widthY.push(2 * Math.sqrt(lab.covYyMm2));
  }

  const referenceMoments = computeRectMoments({ values: model, width: scene.width, height: scene.height }, roi);
  const referenceLab = mapCovarianceToLab(
    {
      centroidXPx: referenceMoments.centroidXPx as number,
      centroidYPx: referenceMoments.centroidYPx as number,
      covXxPx2: referenceMoments.covXxPx2 as number,
      covYyPx2: referenceMoments.covYyPx2 as number,
      covXyPx2: referenceMoments.covXyPx2 as number,
    },
    calibration,
    MAPPING,
  );

  // A variance estimate from n draws has relative standard error
  // sqrt(2 / (n - 1)). For a single shipped 64-draw run that is 17.8 percent,
  // so a 2 SE band over four quantities fails on CORRECT code about one time in
  // seven. The oracle is therefore stated twice: the estimator is unbiased at
  // 2 SE of the eight-run mean (the sharp statement), and every individual run
  // sits inside 3 SE of the truth (the shipped configuration).
  const relativeVarianceSe = (n: number): number => Math.sqrt(2 / (n - 1));
  const singleRunSe = Math.sqrt(relativeVarianceSe(64) ** 2 + relativeVarianceSe(truthDraws) ** 2);
  const meanRunSe = Math.sqrt(relativeVarianceSe(64) ** 2 / runs.length + relativeVarianceSe(truthDraws) ** 2);

  const truthVxx = varianceOf(centroidX);
  const truthVyy = varianceOf(centroidY);
  const meanVxx = meanOf(runs.map((run) => run.centroidErrorCovMm2[0]));
  const meanVyy = meanOf(runs.map((run) => run.centroidErrorCovMm2[1]));
  assert.ok(Math.abs(meanVxx / truthVxx - 1) <= 2 * meanRunSe, `mean V_xx off by ${meanVxx / truthVxx - 1}`);
  assert.ok(Math.abs(meanVyy / truthVyy - 1) <= 2 * meanRunSe, `mean V_yy off by ${meanVyy / truthVyy - 1}`);
  for (const run of runs) {
    assert.ok(
      Math.abs(run.centroidErrorCovMm2[0] / truthVxx - 1) <= 3 * singleRunSe,
      `V_xx off by ${run.centroidErrorCovMm2[0] / truthVxx - 1}`,
    );
    assert.ok(
      Math.abs(run.centroidErrorCovMm2[1] / truthVyy - 1) <= 3 * singleRunSe,
      `V_yy off by ${run.centroidErrorCovMm2[1] / truthVyy - 1}`,
    );
  }

  // B_C is a MEAN of covariances, so its standard error is the covariance
  // scatter over the square root of the draw count.
  const truthBxx = meanOf(covXx) - referenceLab.covXxMm2;
  const truthByy = meanOf(covYy) - referenceLab.covYyMm2;
  const meanBxx = meanOf(runs.map((run) => run.covBiasMm2[0]));
  const meanByy = meanOf(runs.map((run) => run.covBiasMm2[1]));
  const biasSe = (samples: number[], nullRuns: number): number =>
    2 * Math.sqrt(varianceOf(samples) * (1 / (64 * nullRuns) + 1 / truthDraws));
  assert.ok(Math.abs(meanBxx - truthBxx) <= biasSe(covXx, runs.length), `B_xx ${meanBxx} vs ${truthBxx}`);
  assert.ok(Math.abs(meanByy - truthByy) <= biasSe(covYy, runs.length), `B_yy ${meanByy} vs ${truthByy}`);
  for (const run of runs) {
    assert.ok(Math.abs(run.covBiasMm2[0] - truthBxx) <= 1.5 * biasSe(covXx, 1), `B_xx ${run.covBiasMm2[0]}`);
    assert.ok(Math.abs(run.covBiasMm2[1] - truthByy) <= 1.5 * biasSe(covYy, 1), `B_yy ${run.covBiasMm2[1]}`);
  }
  // The bias is a real, measurable quantity here, not a rounding residue.
  assert.ok(Math.abs(truthBxx) > 0);

  // Width scatter within 15 percent of the truth - every individual run.
  const truthScatterX = (100 * Math.sqrt(varianceOf(widthX))) / (2 * Math.sqrt(referenceLab.covXxMm2));
  const truthScatterY = (100 * Math.sqrt(varianceOf(widthY))) / (2 * Math.sqrt(referenceLab.covYyMm2));
  for (const run of runs) {
    assert.ok(
      Math.abs(run.widthScatterPercentX / truthScatterX - 1) <= 0.15,
      `scatter X ${run.widthScatterPercentX} vs ${truthScatterX}`,
    );
    assert.ok(
      Math.abs(run.widthScatterPercentY / truthScatterY - 1) <= 0.15,
      `scatter Y ${run.widthScatterPercentY} vs ${truthScatterY}`,
    );
  }

  // v_s,j is the variance of s_j = 4 C_jj and must track the truth the same way.
  const truthVsX = varianceOf(covXx.map((value) => 4 * value));
  const meanVsX = meanOf(runs.map((run) => run.sVarianceMm4X));
  assert.ok(Math.abs(meanVsX / truthVsX - 1) <= 2 * meanRunSe, `mean v_s,x off by ${meanVsX / truthVsX - 1}`);
});

test("O-2.3c the gaussian-equivalent truncation bound is pinned at k = 4, 3 and 2.5", () => {
  assert.ok(Math.abs(truncationBoundPercent(4) - -0.1071) <= 1e-3, `${truncationBoundPercent(4)}`);
  assert.ok(Math.abs(truncationBoundPercent(3) - -2.6663) <= 1e-3, `${truncationBoundPercent(3)}`);
  assert.ok(Math.abs(truncationBoundPercent(2.5) - -8.8744) <= 1e-3, `${truncationBoundPercent(2.5)}`);
  // Monotone in the coverage and always a LOSS, never a gain.
  assert.ok(truncationBoundPercent(4) > truncationBoundPercent(3));
  assert.ok(truncationBoundPercent(3) > truncationBoundPercent(2.5));
  assert.ok(truncationBoundPercent(6) < 0);
  assert.ok(Number.isNaN(truncationBoundPercent(0)));
});

test("O-2.4 the resolution verdict reads all THREE quantities, minor axis included", () => {
  // Laboratory-axis sigma on its own: 0.8 blocked, 1.2 review, 3 and 6 usable.
  assert.equal(resolutionVerdict(0.8, 8, 8).status, "blocked");
  assert.equal(resolutionVerdict(0.8, 8, 8).reason, "resolution-below-1px");
  assert.equal(resolutionVerdict(1.2, 8, 8).status, "review");
  assert.equal(resolutionVerdict(1.2, 8, 8).reason, "resolution-marginal");
  assert.equal(resolutionVerdict(3, 8, 8).status, "usable");
  assert.equal(resolutionVerdict(6, 8, 8).status, "usable");
  assert.equal(resolutionVerdict(8, 0.8, 8).status, "blocked");
  assert.equal(resolutionVerdict(8, 1.2, 8).status, "review");

  // The 45-degree line: both laboratory axes read 3 px, the minor axis 0.5 px.
  // A laboratory-axis-only gate would call this resolvable.
  assert.equal(resolutionVerdict(3, 3, 0.5).status, "blocked");
  assert.equal(resolutionVerdict(3, 3, 0.5).reason, "resolution-below-1px");
  assert.equal(resolutionVerdict(3, 3, 3).status, "usable");

  // Nothing measurable is blocked with its own reason, never silently passed.
  assert.equal(resolutionVerdict(null, 3, 3).status, "blocked");
  assert.equal(resolutionVerdict(3, Number.NaN, 3).reason, "resolution-undeterminable");

  // The scatter bands of the same section.
  assert.equal(widthScatterVerdict(1.5, 2.9).status, "usable");
  assert.equal(widthScatterVerdict(3.1, 1).status, "review");
  assert.equal(widthScatterVerdict(1, 5.4).status, "blocked");
  // The band edges belong to the gentler side: 3 percent is still usable,
  // 5 percent is still only review.
  assert.equal(widthScatterVerdict(3, 3).status, "usable");
  assert.equal(widthScatterVerdict(5, 5).status, "review");
  assert.equal(widthScatterVerdict(5.000001, 0).status, "blocked");
});

test("O-2.4b a well-resolved SNR-20 scene stays usable: the retracted 1 percent limit would not have", () => {
  // Repo fixture idea, 15 seeds: a well-resolved round beam (sigma 11 px on
  // both laboratory axes, so all three resolution quantities are far above the
  // 3 px band) at SNR 20 on a 200x200 float frame, no background model, so the
  // only thing the scatter measures is the frame's own noise.
  const scene: Scene = {
    width: 200,
    height: 200,
    centerXPx: 99.5,
    centerYPx: 99.5,
    sigmaXPx: 11,
    sigmaYPx: 11,
    amplitudeCounts: 1000,
  };
  const sigmaB = scene.amplitudeCounts / 20;
  const model = modelFrame(scene);
  const calibration: ImageCalibration = { pixelPitchUmX: 3.45, pixelPitchUmY: 3.45 };

  const scatters: number[] = [];
  for (let index = 0; index < 15; index += 1) {
    const pixels = noisyFrame(model, sigmaB, 20260901 + index * 7919);
    const observation = buildCausticFrameObservation({
      decoded: { pixels, width: scene.width, height: scene.height, dtype: "float32" },
      frameId: `snr20-${index}`,
      zMm: 0,
      calibration,
      mapping: MAPPING,
      radiometry: RADIOMETRY,
      background: { method: "none" },
      roi: "auto",
    });
    assert.equal(observation.noise.available, true);
    assert.equal(observation.noise.scaleSource === "mad" || observation.noise.scaleSource === "iqr", true);
    scatters.push(observation.noise.widthScatterPercentX, observation.noise.widthScatterPercentY);
    // The scatter never blocks or flags this frame under the shipped policy.
    assert.equal(observation.planeReasons.includes("width-scatter-high"), false);
    assert.equal(observation.planeReasons.includes("width-scatter-excessive"), false);
    assert.equal(widthScatterVerdict(observation.noise.widthScatterPercentX, observation.noise.widthScatterPercentY).status, "usable");
  }

  const lowest = Math.min(...scatters);
  const highest = Math.max(...scatters);
  // The band the plan quotes for well-resolved SNR-20 scenes. Measured here:
  // 1.498 to 2.216 percent over the 30 axis readings of the 15 seeds.
  assert.ok(lowest >= 1.4, `lowest scatter ${lowest} percent`);
  assert.ok(highest <= 2.3, `highest scatter ${highest} percent`);

  // FAIL-BEFORE: the retracted v5 limit of 1 percent would have capped EVERY
  // one of these frames at `review`, on data that is exactly what an SNR-20
  // campaign produces.
  assert.ok(lowest > 1, `the 1 percent limit would still have passed ${lowest}`);
  assert.equal(scatters.every((value) => value > 1), true);
});

test("the frame null decimates only above the target sigma and never below it", () => {
  assert.equal(causticDecimationFactor(3), 1);
  assert.equal(causticDecimationFactor(CAUSTIC_MC_TARGET_DEC_SIGMA_PX), 1);
  assert.equal(causticDecimationFactor(10.5), 1);
  assert.equal(causticDecimationFactor(20), 2);
  assert.equal(causticDecimationFactor(39), 2);
  assert.equal(causticDecimationFactor(40), 4);
  assert.equal(causticDecimationFactor(200), 16);
  assert.equal(causticDecimationFactor(Number.NaN), 1);
  // The decimated smallest sigma never drops below the target.
  for (const sigma of [11, 17, 33, 65, 129, 400]) {
    assert.ok(sigma / causticDecimationFactor(sigma) >= CAUSTIC_MC_TARGET_DEC_SIGMA_PX, `sigma ${sigma}`);
  }
});

test("R-1 the frame null keeps a pixel budget: realizations give way, decimation never does", () => {
  // A window whose total pixel cost exceeds CAUSTIC_MC_MAX_TOTAL_PIXELS gets
  // FEWER realizations, and one that cannot afford even CAUSTIC_MC_MIN_VALID
  // gets no null at all. The decimation factor is untouched in both cases -
  // lowering it to buy runtime would corrupt the null.
  const build = (side: number, sigma: number, realizations?: number) => {
    const scene: Scene = {
      width: side,
      height: side,
      centerXPx: (side - 1) / 2,
      centerYPx: (side - 1) / 2,
      sigmaXPx: sigma,
      sigmaYPx: sigma,
      amplitudeCounts: 1000,
    };
    return buildFrameNullModel({
      corrected: { values: modelFrame(scene), width: side, height: side },
      baseRect: { x0: 0, y0: 0, width: side, height: side },
      sigmaBCounts: 0.01,
      scaleSource: "mad",
      calibration: { pixelPitchUmX: 3.45, pixelPitchUmY: 3.45 },
      mapping: MAPPING,
      sigmaMinPx: sigma,
      realizations,
    });
  };

  // 256^2 = 65 536 px: 64 realizations cost 4.2 M visits, inside the budget.
  const affordable = build(256, 8);
  assert.equal(affordable.available, true);
  assert.equal(affordable.realizations, CAUSTIC_MC_REALIZATIONS);
  assert.equal(affordable.decimationFactor, 1);
  assert.ok(256 * 256 * affordable.realizations <= CAUSTIC_MC_MAX_TOTAL_PIXELS);

  // 512^2 = 262 144 px: the budget affords 32 realizations, not 64. The
  // per-realization seeds are independent, so the 32 that run are the first 32
  // of a full run.
  const reduced = build(512, 8);
  assert.equal(reduced.available, true);
  assert.equal(reduced.decimationFactor, 1);
  assert.equal(reduced.realizations, Math.floor(CAUSTIC_MC_MAX_TOTAL_PIXELS / (512 * 512)));
  assert.equal(reduced.realizations, 32);
  assert.equal(reduced.validRealizations, 32);
  assert.ok(512 * 512 * reduced.realizations <= CAUSTIC_MC_MAX_TOTAL_PIXELS);

  // 1024^2 with an undecimated beam: 32 realizations would cost 33.5 M visits,
  // four times the budget, so the null is not formed at all and says why.
  const overBudget = build(1024, 8);
  assert.equal(overBudget.available, false);
  assert.deepStrictEqual(overBudget.reasons, ["noise-model-budget"]);
  assert.equal(overBudget.decimationFactor, 1);
  // The SAME frame with a beam wide enough to decimate fits again: the
  // decimation is decided by the beam, and the budget then costs nothing.
  const decimated = build(1024, 96);
  assert.equal(decimated.available, true);
  assert.equal(decimated.decimationFactor, 8);
  assert.equal(decimated.realizations, CAUSTIC_MC_REALIZATIONS);
});

test("the null model is deterministic and refuses to speak without a measured noise scale", () => {
  const scene: Scene = {
    width: 120,
    height: 120,
    centerXPx: 59.5,
    centerYPx: 59.5,
    sigmaXPx: 8,
    sigmaYPx: 8,
    amplitudeCounts: 1000,
  };
  const model = modelFrame(scene);
  const calibration: ImageCalibration = { pixelPitchUmX: 3.45, pixelPitchUmY: 3.45 };
  const roi = { x0: 28, y0: 28, width: 64, height: 64 };
  const build = (scaleSource: "mad" | "iqr" | "floor" | "zero", sigmaB: number) =>
    buildFrameNullModel({
      corrected: { values: model, width: scene.width, height: scene.height },
      baseRect: roi,
      sigmaBCounts: sigmaB,
      scaleSource,
      calibration,
      mapping: MAPPING,
      sigmaMinPx: 8,
    });

  const first = build("mad", 20);
  const second = build("mad", 20);
  assert.deepStrictEqual(first.centroidErrorCovMm2, second.centroidErrorCovMm2);
  assert.deepStrictEqual(first.covBiasMm2, second.covBiasMm2);
  assert.equal(first.widthScatterPercentX, second.widthScatterPercentX);
  assert.equal(first.sVarianceMm4X, second.sVarianceMm4X);

  for (const scaleSource of ["floor", "zero"] as const) {
    const unavailable = build(scaleSource, 20);
    assert.equal(unavailable.available, false);
    assert.deepStrictEqual(unavailable.reasons, ["noise-model-unavailable"]);
  }
  assert.equal(build("mad", 0).available, false);
});

test("the nearest-rank quantile is an order statistic, and at 64 draws q0.99 is the maximum", () => {
  const ascending = Array.from({ length: 64 }, (_unused, index) => index + 1);
  assert.equal(nearestRankQuantile(ascending, 0.99), 64);
  assert.equal(nearestRankQuantile(ascending, 0.95), 61);
  assert.equal(nearestRankQuantile(ascending, 0.5), 32);
  assert.equal(nearestRankQuantile(ascending, 0), 1);
  assert.equal(Number.isNaN(nearestRankQuantile([], 0.5)), true);
});

// ===========================================================================
// Release math cut, lane B3 - Ring-Gate D: the null models refit the background
// ===========================================================================
//
// Each null realization draws ONE noise field, refits the background the
// observation applied on that field's reference pixels and reads the rings and
// windows from the jointly corrected field. The literal values below were
// captured from the code BEFORE this change (HEAD fcbd647) and pin that a
// background of "none" moves nothing.

function ringNullFixtureRoi(): BackgroundRect {
  return { x0: 36, y0: 28, width: 24, height: 24 };
}

function ringPair(roi: BackgroundRect, width: number, height: number) {
  const ring = causticRingGeometry(roi, width, height);
  const far = causticFarRingGeometry(roi, width, height);
  assert.notEqual(ring, null);
  assert.notEqual(far, null);
  return { ring: ring as NonNullable<typeof ring>, far: far as NonNullable<typeof far> };
}

function truncatedBeam(side: number, sigma: number, amplitude: number, cutoffPx: number): Float64Array {
  // A beam that is EXACTLY zero beyond cutoffPx, so a reference pixel that lies
  // in the window carries no signal and "noise value" is the whole pixel value.
  const values = new Float64Array(side * side);
  const c = (side - 1) / 2;
  for (let y = 0; y < side; y += 1) {
    for (let x = 0; x < side; x += 1) {
      const r2 = (x - c) ** 2 + (y - c) ** 2;
      values[y * side + x] = r2 > cutoffPx * cutoffPx ? 0 : amplitude * Math.exp(-r2 / (2 * sigma * sigma));
    }
  }
  return values;
}

const PRE_CHANGE_NONE_OUTPUTS = {
  ringSums: {
    available: true,
    realizations: 64,
    seed: 3404846573,
    sigmaBCounts: 12,
    componentTauCounts: null,
    componentNullSkipped: false,
    ringNullQ99Counts: 508.7743989968302,
    ringPixelCount: 265,
    ringFarNullQ99Counts: 1451.2272621751026,
    ringFarPixelCount: 2759,
  },
  components: {
    available: true,
    realizations: 8,
    seed: 3404846573,
    sigmaBCounts: 5,
    componentTauCounts: 57.122288463808275,
    componentNullSkipped: false,
    ringNullQ99Counts: 203.5630870444791,
    ringPixelCount: 312,
    ringFarNullQ99Counts: null,
    ringFarPixelCount: 0,
  },
  frameC: {
    available: true,
    reasons: [] as string[],
    sigmaBCounts: 20,
    scaleSource: "mad",
    realizations: 64,
    validRealizations: 64,
    decimationFactor: 1,
    seed: 3404842477,
    centroidErrorCovMm2: [5.4210386018177715e-8, 4.417487951885336e-8, 5.376759367755881e-9],
    covBiasMm2: [-0.000005392851399445959, -0.000004914360292193826, 0.00000102903185092267],
    widthScatterPercentX: 0.9990023095455988,
    widthScatterPercentY: 1.17257738477809,
    sVarianceMm4X: 3.6636299944302626e-9,
    sVarianceMm4Y: 5.058980538193098e-9,
    convergence: [
      { label: "x1.2", expansion: 1.2, nullQ95Mm2X: 0.00019658974231642843, nullQ95Mm2Y: 0.00019617808530330953, available: true },
    ],
  },
  frameD: {
    available: true,
    reasons: [] as string[],
    sigmaBCounts: 20,
    scaleSource: "mad",
    realizations: 8,
    validRealizations: 8,
    decimationFactor: 2,
    seed: 3404842477,
    centroidErrorCovMm2: [9.074436593425563e-9, 7.890663231493621e-9, 1.1047345131600994e-9],
    covBiasMm2: [-0.0000015466787586524214, -0.0000032707795467427914, -0.0000026190046367689498],
    widthScatterPercentX: 0.12450556375900008,
    widthScatterPercentY: 0.14693321384869382,
    sVarianceMm4X: 4.114070523502801e-9,
    sVarianceMm4Y: 5.726203156258073e-9,
    convergence: [
      { label: "x1.25", expansion: 1.25, nullQ95Mm2X: 0.0015272905873564072, nullQ95Mm2Y: 0.00149339932168438, available: true },
    ],
  },
};

function preChangeFixtureOutputs(extra: { background?: NullModelBackground }) {
  const roi = ringNullFixtureRoi();
  const { ring, far } = ringPair(roi, 96, 80);
  const calibration: ImageCalibration = { pixelPitchUmX: 3.45, pixelPitchUmY: 3.45 };
  const gaussian = (side: number, sigma: number): Float64Array => {
    const values = new Float64Array(side * side);
    const c = (side - 1) / 2;
    for (let y = 0; y < side; y += 1) {
      for (let x = 0; x < side; x += 1) values[y * side + x] = 1000 * Math.exp(-((x - c) ** 2 + (y - c) ** 2) / (2 * sigma * sigma));
    }
    return values;
  };
  return {
    ringSums: runRoiNullModel({
      width: 96,
      height: 80,
      sigmaBCounts: 12,
      scaleSource: "mad",
      components: false,
      ring,
      ringFar: { outer: far.outer, inner: far.inner },
      ...extra,
    }),
    components: runRoiNullModel({
      width: 40,
      height: 30,
      sigmaBCounts: 5,
      scaleSource: "mad",
      components: true,
      k: 1,
      minPixels: 4,
      realizations: 8,
      ring: { outer: { x0: 8, y0: 6, width: 24, height: 18 }, inner: { x0: 14, y0: 10, width: 12, height: 10 } },
      ringFar: null,
      ...extra,
    }),
    frameC: buildFrameNullModel({
      corrected: { values: gaussian(120, 8), width: 120, height: 120 },
      baseRect: { x0: 28, y0: 28, width: 64, height: 64 },
      expansions: [{ label: "x1.2", sizeFactor: 1.2, rect: { x0: 21, y0: 21, width: 77, height: 77 } }],
      sigmaBCounts: 20,
      scaleSource: "mad",
      calibration,
      mapping: MAPPING,
      sigmaMinPx: 8,
      ...extra,
    }),
    frameD: buildFrameNullModel({
      corrected: { values: gaussian(256, 24), width: 256, height: 256 },
      baseRect: { x0: 64, y0: 64, width: 128, height: 128 },
      expansions: [{ label: "x1.25", sizeFactor: 1.25, rect: { x0: 48, y0: 48, width: 160, height: 160 } }],
      sigmaBCounts: 20,
      scaleSource: "mad",
      calibration,
      mapping: MAPPING,
      sigmaMinPx: 24,
      realizations: 8,
      ...extra,
    }),
  };
}

test("B3 (a) background none keeps every null output bit-identical to the pre-change code", () => {
  // Absent, and explicitly "none" (also what a degraded background passes).
  assert.deepStrictEqual(preChangeFixtureOutputs({}), PRE_CHANGE_NONE_OUTPUTS);
  assert.deepStrictEqual(
    preChangeFixtureOutputs({ background: { applied: { method: "none" }, dtype: "float32" } }),
    PRE_CHANGE_NONE_OUTPUTS,
  );
});

// --- the direct simulation the ring null must reproduce ---------------------

function rectContains(rect: BackgroundRect, x: number, y: number): boolean {
  return x >= rect.x0 && x < rect.x0 + rect.width && y >= rect.y0 && y < rect.y0 + rect.height;
}

function inRing(ring: { outer: BackgroundRect; inner: BackgroundRect }, x: number, y: number): boolean {
  return rectContains(ring.outer, x, y) && !rectContains(ring.inner, x, y);
}

/**
 * Builds the FULL noise field of every realization with the pair-indexed stream
 * (pixel p = member p & 1 of pair p >> 1), refits the background with
 * refitBackgroundOnField and sums the rings over the CORRECTED field.
 */
function directRingNull(input: {
  width: number;
  height: number;
  sigmaB: number;
  applied: BackgroundRefitMethod;
  dtype: "float32" | "uint16";
  ring: { outer: BackgroundRect; inner: BackgroundRect };
  ringFar: { outer: BackgroundRect; inner: BackgroundRect };
  realizations?: number;
  seed?: number;
}): { near: number; far: number; nearSums: number[]; farSums: number[] } {
  const realizations = input.realizations ?? CAUSTIC_MC_REALIZATIONS;
  const seed = ((input.seed ?? CAUSTIC_MC_SEED) + CAUSTIC_ROI_NULL_SEED_OFFSET) >>> 0;
  const nearSums: number[] = [];
  const farSums: number[] = [];
  const out: [number, number] = [0, 0];
  for (let r = 0; r < realizations; r += 1) {
    const stream = createNoisePairStream((seed + Math.imul(r, CAUSTIC_MC_SEED_STRIDE)) >>> 0);
    const field = new Float64Array(input.width * input.height);
    for (let index = 0; index < field.length; index += 2) {
      stream.pair(out);
      field[index] = input.sigmaB * out[0];
      if (index + 1 < field.length) field[index + 1] = input.sigmaB * out[1];
    }
    const refit = refitBackgroundOnField(field, input.width, input.height, input.applied, input.dtype);
    if (!refit.ok) throw new Error(`direct simulation refit failed: ${refit.reason}`);
    let near = 0;
    let far = 0;
    for (let y = 0; y < input.height; y += 1) {
      for (let x = 0; x < input.width; x += 1) {
        const value = refit.corrected[y * input.width + x];
        if (inRing(input.ring, x, y)) near += value;
        if (inRing(input.ringFar, x, y)) far += value;
      }
    }
    nearSums.push(near);
    farSums.push(far);
  }
  const sortedNear = nearSums.slice().sort((a, b) => a - b);
  const sortedFar = farSums.slice().sort((a, b) => a - b);
  return {
    near: nearestRankQuantile(sortedNear, CAUSTIC_RING_NULL_QUANTILE),
    far: nearestRankQuantile(sortedFar, CAUSTIC_RING_NULL_QUANTILE),
    nearSums,
    farSums,
  };
}

const RING_FRAME = { width: 100, height: 90 };

const OVERLAP_REFERENCES: { name: string; rects: BackgroundRect[] }[] = [
  // Far ring: x 20..79, y 15..74; near ring's outer edge: x 35..63 or so.
  { name: "disjoint (frame corners)", rects: autoBackgroundCornerRects(RING_FRAME.width, RING_FRAME.height) },
  {
    name: "partial overlap (rectangles straddle the far ring's outer edge)",
    rects: [
      { x0: 14, y0: 10, width: 12, height: 12 },
      { x0: 74, y0: 10, width: 12, height: 12 },
      { x0: 14, y0: 68, width: 12, height: 12 },
      { x0: 74, y0: 68, width: 12, height: 12 },
    ],
  },
  {
    name: "full overlap (rectangles wholly inside the far ring)",
    rects: [
      { x0: 21, y0: 16, width: 10, height: 10 },
      { x0: 69, y0: 16, width: 10, height: 10 },
      { x0: 21, y0: 65, width: 10, height: 10 },
      { x0: 69, y0: 65, width: 10, height: 10 },
    ],
  },
];

test("B3 (b) the ring null equals a direct full-field simulation with a refit, for disjoint, partial and full overlap", () => {
  const roi: BackgroundRect = { x0: 38, y0: 33, width: 24, height: 24 };
  const { ring, far } = ringPair(roi, RING_FRAME.width, RING_FRAME.height);
  const ringFar = { outer: far.outer, inner: far.inner };
  const sigmaB = 15;
  // The arithmetic is NOT identical, so the tolerance is stated: the null
  // corrects each ring sum from the fitted parameters (sum of noise minus
  // N b0 + bx (SX - N xm) + by (SY - N ym)), the direct simulation adds up the
  // corrected pixels one by one. Both are sums of a few thousand terms of size
  // ~ sigma_B, so the rounding difference is a few 1e-12 in absolute terms;
  // the bound below is 1e-9 counts (the quantities are of order 1e3).
  const tolerance = 1e-9;
  let worst = 0;
  for (const reference of OVERLAP_REFERENCES) {
    for (const method of ["robust-plane", "rect-median"] as const) {
      for (const dtype of ["float32", "uint16"] as const) {
        const applied: BackgroundRefitMethod = { method, rects: reference.rects };
        const nullModel = runRoiNullModel({
          width: RING_FRAME.width,
          height: RING_FRAME.height,
          sigmaBCounts: sigmaB,
          scaleSource: "mad",
          components: false,
          ring,
          ringFar,
          background: { applied, dtype },
        });
        const direct = directRingNull({ ...RING_FRAME, sigmaB, applied, dtype, ring, ringFar });
        const label = `${reference.name} / ${method} / ${dtype}`;
        assert.equal(nullModel.available, true, label);
        assert.equal(nullModel.unavailableReason, undefined, label);
        const nearDiff = Math.abs((nullModel.ringNullQ99Counts as number) - direct.near);
        const farDiff = Math.abs((nullModel.ringFarNullQ99Counts as number) - direct.far);
        worst = Math.max(worst, nearDiff, farDiff);
        assert.ok(nearDiff <= tolerance, `${label}: near ring ${nullModel.ringNullQ99Counts} vs direct ${direct.near}`);
        assert.ok(farDiff <= tolerance, `${label}: far ring ${nullModel.ringFarNullQ99Counts} vs direct ${direct.far}`);
        // The refit is not decorative: it moves the far-ring quantile.
        const uncorrected = runRoiNullModel({
          width: RING_FRAME.width,
          height: RING_FRAME.height,
          sigmaBCounts: sigmaB,
          scaleSource: "mad",
          components: false,
          ring,
          ringFar,
        });
        assert.notEqual(nullModel.ringFarNullQ99Counts, uncorrected.ringFarNullQ99Counts, label);
      }
    }
  }
  assert.ok(worst <= tolerance, `worst difference ${worst}`);
});

test("B3 (b) the drawn component path corrects the field per pixel and matches the direct simulation exactly", () => {
  // k = 1 keeps the drawn component path reachable (the production k = 3 is
  // analytically zero). The rings are summed pixel by pixel in ascending order
  // there, exactly like the direct simulation, so the tolerance is 0.
  const width = 48;
  const height = 40;
  const roi: BackgroundRect = { x0: 18, y0: 14, width: 12, height: 12 };
  const { ring, far } = ringPair(roi, width, height);
  const rects: BackgroundRect[] = [
    { x0: 0, y0: 0, width: 8, height: 8 },
    { x0: 40, y0: 0, width: 8, height: 8 },
    { x0: 0, y0: 32, width: 8, height: 8 },
    { x0: 40, y0: 32, width: 8, height: 8 },
    { x0: 22, y0: 4, width: 6, height: 6 },
  ];
  const applied: BackgroundRefitMethod = { method: "robust-plane", rects };
  const realizations = 12;
  const sigmaB = 9;
  const nullModel = runRoiNullModel({
    width,
    height,
    sigmaBCounts: sigmaB,
    scaleSource: "mad",
    components: true,
    k: 1,
    minPixels: 4,
    ring,
    ringFar: { outer: far.outer, inner: far.inner },
    realizations,
    background: { applied, dtype: "float32" },
  });
  const direct = directRingNull({ width, height, sigmaB, applied, dtype: "float32", ring, ringFar: { outer: far.outer, inner: far.inner }, realizations });
  assert.equal(nullModel.available, true);
  assert.equal(nullModel.ringNullQ99Counts, direct.near);
  assert.equal(nullModel.ringFarNullQ99Counts, direct.far);
  // The component threshold is a real drawn number on the corrected field.
  assert.equal(nullModel.componentNullSkipped, false);
  assert.ok((nullModel.componentTauCounts as number) > 0);
  const uncorrected = runRoiNullModel({
    width,
    height,
    sigmaBCounts: sigmaB,
    scaleSource: "mad",
    components: true,
    k: 1,
    minPixels: 4,
    ring,
    ringFar: { outer: far.outer, inner: far.inner },
    realizations,
  });
  assert.notEqual(nullModel.componentTauCounts, uncorrected.componentTauCounts);
});

test("B3 (b) the ring null agrees with an independent frame simulation through applyBackground", () => {
  // Independent of the null model's stream: 400 pure-noise frames from a
  // disjoint generator go through the OBSERVATION's own applyBackground and the
  // far ring is summed on the corrected frame. The null (400 realizations,
  // another seed) has to reproduce that distribution's 0.99 quantile. With
  // n = 400 the 0.99 quantile has a relative standard error of about 8 percent,
  // so two independent estimates agree within 25 percent (2.2 standard errors
  // of their difference) - and a null WITHOUT the refit misses by a factor of
  // about 3 on the far ring, which is what this test guards.
  const width = 100;
  const height = 90;
  const roi: BackgroundRect = { x0: 38, y0: 33, width: 24, height: 24 };
  const { ring, far } = ringPair(roi, width, height);
  const ringFar = { outer: far.outer, inner: far.inner };
  const sigmaB = 15;
  const rects = autoBackgroundCornerRects(width, height);
  for (const method of ["robust-plane", "rect-median"] as const) {
    const truthSums: number[] = [];
    for (let draw = 0; draw < 400; draw += 1) {
      const gauss = gaussPairFactory((0x7a110000 + draw * 0x01000193) >>> 0);
      const pixels = new Float64Array(width * height);
      for (let index = 0; index < pixels.length; index += 1) pixels[index] = 500 + sigmaB * gauss();
      const corrected = applyBackground({ pixels: pixels as unknown as number[], width, height, dtype: "float32" }, { method, rects }).corrected;
      let sum = 0;
      for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) if (inRing(ringFar, x, y)) sum += corrected[y * width + x];
      }
      truthSums.push(sum);
    }
    const truthQ99 = nearestRankQuantile(truthSums.slice().sort((a, b) => a - b), CAUSTIC_RING_NULL_QUANTILE);
    const withRefit = runRoiNullModel({
      width,
      height,
      sigmaBCounts: sigmaB,
      scaleSource: "mad",
      components: false,
      ring,
      ringFar,
      realizations: 400,
      seed: 0x11223344,
      background: { applied: { method, rects }, dtype: "float32" },
    });
    const withoutRefit = runRoiNullModel({
      width,
      height,
      sigmaBCounts: sigmaB,
      scaleSource: "mad",
      components: false,
      ring,
      ringFar,
      realizations: 400,
      seed: 0x11223344,
    });
    const ratio = (withRefit.ringFarNullQ99Counts as number) / truthQ99;
    assert.ok(Math.abs(ratio - 1) <= 0.25, `${method}: null ${withRefit.ringFarNullQ99Counts} vs truth ${truthQ99}`);
    const ratioWithout = (withoutRefit.ringFarNullQ99Counts as number) / truthQ99;
    assert.ok(ratioWithout < 0.6, `${method}: the pure-noise null must understate the truth (${ratioWithout})`);
  }
});

test("B3 (c) a four times larger reference area lowers the refit's contribution", () => {
  // The refit's contribution is the amount by which the far-ring quantile rises
  // over the pure-noise null. The plane error scales with 1 / sqrt(reference
  // pixels), so four times the area roughly halves it, sixteen times quarters
  // it. 400 realizations keep the quantile estimate itself quiet.
  const width = 160;
  const height = 160;
  const roi: BackgroundRect = { x0: 68, y0: 68, width: 24, height: 24 };
  const { ring, far } = ringPair(roi, width, height);
  const ringFar = { outer: far.outer, inner: far.inner };
  const common = {
    width,
    height,
    sigmaBCounts: 15,
    scaleSource: "mad" as const,
    components: false,
    ring,
    ringFar,
    realizations: 400,
  };
  const base = runRoiNullModel(common).ringFarNullQ99Counts as number;
  const corner = (side: number): BackgroundRect[] => [
    { x0: 0, y0: 0, width: side, height: side },
    { x0: width - side, y0: 0, width: side, height: side },
    { x0: 0, y0: height - side, width: side, height: side },
    { x0: width - side, y0: height - side, width: side, height: side },
  ];
  for (const method of ["robust-plane", "rect-median"] as const) {
    // Corner side 6, 12 and 24: reference areas 1x, 4x and 16x.
    const contributions = [6, 12, 24].map((side) => {
      const model = runRoiNullModel({ ...common, background: { applied: { method, rects: corner(side) }, dtype: "float32" } });
      return (model.ringFarNullQ99Counts as number) - base;
    });
    assert.ok(contributions[0] > 0, `${method}: the refit raises the quantile (${contributions[0]})`);
    assert.ok(contributions[1] < contributions[0], `${method}: 4x area ${contributions[1]} < 1x ${contributions[0]}`);
    assert.ok(contributions[2] < contributions[1], `${method}: 16x area ${contributions[2]} < 4x ${contributions[1]}`);
    assert.ok(contributions[1] < 0.75 * contributions[0], `${method}: 4x area lowers it clearly (${contributions[1] / contributions[0]})`);
  }
});

// --- the frame null ---------------------------------------------------------

function sampleVarianceOf(values: readonly number[]): number {
  const n = values.length;
  if (n < 2) return Number.NaN;
  let sum = 0;
  for (const value of values) sum += value;
  const mean = sum / n;
  let squared = 0;
  for (const value of values) squared += (value - mean) * (value - mean);
  return squared / (n - 1);
}

function sampleCovarianceOf(left: readonly number[], right: readonly number[]): number {
  const n = left.length;
  let sumLeft = 0;
  let sumRight = 0;
  for (let index = 0; index < n; index += 1) {
    sumLeft += left[index];
    sumRight += right[index];
  }
  const meanLeft = sumLeft / n;
  const meanRight = sumRight / n;
  let product = 0;
  for (let index = 0; index < n; index += 1) product += (left[index] - meanLeft) * (right[index] - meanRight);
  return product / (n - 1);
}

function meanOfValues(values: readonly number[]): number {
  let sum = 0;
  for (const value of values) sum += value;
  return sum / values.length;
}

type DirectLabSample = { centroidX: number; centroidY: number; covXx: number; covYy: number; covXy: number };

function directLabSample(
  view: { values: Float64Array; width: number; height: number },
  rect: BackgroundRect,
  calibration: ImageCalibration,
): DirectLabSample | null {
  const moments = computeRectMoments(view, rect);
  if (!moments.valid) return null;
  const lab = mapCovarianceToLab(
    {
      centroidXPx: moments.centroidXPx as number,
      centroidYPx: moments.centroidYPx as number,
      covXxPx2: moments.covXxPx2 as number,
      covYyPx2: moments.covYyPx2 as number,
      covXyPx2: moments.covXyPx2 as number,
    },
    calibration,
    MAPPING,
  );
  if (!(lab.covXxMm2 > 0) || !(lab.covYyMm2 > 0)) return null;
  return { centroidX: lab.centroidXmm, centroidY: lab.centroidYmm, covXx: lab.covXxMm2, covYy: lab.covYyMm2, covXy: lab.covXyMm2 };
}

/**
 * The frame null by direct simulation for an UNDECIMATED window (factor 1).
 * Per realization: the window noise is drawn in pair order, the reference
 * pixels outside the window continue the same stream in ascending pixel-index
 * order, reference pixels inside the window reuse the window value; the whole
 * frame is then refitted with refitBackgroundOnField and the moments are read
 * from the corrected window. `model` must be exactly zero on reference pixels
 * that lie inside the window (then "noise" and "pixel value" coincide bitwise).
 */
function directFrameNull(input: {
  width: number;
  height: number;
  model: Float64Array;
  baseRect: BackgroundRect;
  expansion: BackgroundRect;
  sigmaB: number;
  applied: BackgroundRefitMethod & { method: "robust-plane" | "rect-median" };
  dtype: "float32" | "uint16";
  calibration: ImageCalibration;
}) {
  const { width, height, model, baseRect, expansion, sigmaB, applied, dtype, calibration } = input;
  const superRect: BackgroundRect = {
    x0: Math.min(baseRect.x0, expansion.x0),
    y0: Math.min(baseRect.y0, expansion.y0),
    width: 0,
    height: 0,
  };
  superRect.width = Math.max(baseRect.x0 + baseRect.width, expansion.x0 + expansion.width) - superRect.x0;
  superRect.height = Math.max(baseRect.y0 + baseRect.height, expansion.y0 + expansion.height) - superRect.y0;
  const cells = superRect.width * superRect.height;
  const relative = (rect: BackgroundRect): BackgroundRect => ({
    x0: rect.x0 - superRect.x0,
    y0: rect.y0 - superRect.y0,
    width: rect.width,
    height: rect.height,
  });
  const referencePixels = new Set<number>();
  for (const rect of applied.rects) {
    for (let y = rect.y0; y < rect.y0 + rect.height; y += 1) {
      for (let x = rect.x0; x < rect.x0 + rect.width; x += 1) referencePixels.add(y * width + x);
    }
  }
  const reference = Array.from(referencePixels).sort((a, b) => a - b);

  const windowModel = new Float64Array(cells);
  for (let cy = 0; cy < superRect.height; cy += 1) {
    for (let cx = 0; cx < superRect.width; cx += 1) {
      windowModel[cy * superRect.width + cx] = model[(superRect.y0 + cy) * width + superRect.x0 + cx];
    }
  }
  const referenceSample = directLabSample({ values: windowModel, width: superRect.width, height: superRect.height }, relative(baseRect), calibration);
  assert.notEqual(referenceSample, null);
  const ref = referenceSample as DirectLabSample;

  const centroidX: number[] = [];
  const centroidY: number[] = [];
  const covXx: number[] = [];
  const covYy: number[] = [];
  const covXy: number[] = [];
  const widthX: number[] = [];
  const widthY: number[] = [];
  const sX: number[] = [];
  const sY: number[] = [];
  const deltaX: number[] = [];
  const deltaY: number[] = [];
  const baseRectRelative = relative(baseRect);
  const baseMomentsRef = computeRectMoments(
    { values: windowModel, width: superRect.width, height: superRect.height },
    baseRectRelative,
  );
  const profile = cleanProfileModel(baseMomentsRef, baseRectRelative);
  if (profile === null) throw new Error("direct paired profile unavailable");
  const g0 = sampleCleanProfile({ x0: 0, y0: 0, width: superRect.width, height: superRect.height }, profile).values;
  let cleanBaseSum = 0;
  let signalBaseSum = 0;
  for (let y = 0; y < baseRectRelative.height; y += 1) {
    const row = (baseRectRelative.y0 + y) * superRect.width + baseRectRelative.x0;
    for (let x = 0; x < baseRectRelative.width; x += 1) {
      cleanBaseSum += g0[row + x];
      signalBaseSum += windowModel[row + x];
    }
  }
  const profileScale = signalBaseSum / cleanBaseSum;
  for (let index = 0; index < g0.length; index += 1) g0[index] *= profileScale;
  const pairedX: number[] = [];
  const pairedY: number[] = [];
  const out: [number, number] = [0, 0];
  for (let r = 0; r < CAUSTIC_MC_REALIZATIONS; r += 1) {
    const stream = createNoisePairStream((CAUSTIC_MC_SEED + Math.imul(r, CAUSTIC_MC_SEED_STRIDE)) >>> 0);
    const windowNoise = new Float64Array(cells);
    for (let index = 0; index < cells; index += 2) {
      stream.pair(out);
      windowNoise[index] = sigmaB * out[0];
      if (index + 1 < cells) windowNoise[index + 1] = sigmaB * out[1];
    }
    const field = new Float64Array(width * height);
    for (let cy = 0; cy < superRect.height; cy += 1) {
      for (let cx = 0; cx < superRect.width; cx += 1) {
        const pixel = (superRect.y0 + cy) * width + superRect.x0 + cx;
        field[pixel] = model[pixel] + windowNoise[cy * superRect.width + cx];
      }
    }
    let outside = 0;
    for (const pixel of reference) {
      const x = pixel % width;
      const y = Math.floor(pixel / width);
      if (rectContains(superRect, x, y)) {
        field[pixel] = windowNoise[(y - superRect.y0) * superRect.width + (x - superRect.x0)];
      } else {
        if (outside % 2 === 0) stream.pair(out);
        field[pixel] = sigmaB * out[outside % 2];
        outside += 1;
      }
    }
    const refit = refitBackgroundOnField(field, width, height, applied, dtype);
    if (!refit.ok) throw new Error(`direct frame simulation refit failed: ${refit.reason}`);
    const view = { values: new Float64Array(cells), width: superRect.width, height: superRect.height };
    for (let cy = 0; cy < superRect.height; cy += 1) {
      for (let cx = 0; cx < superRect.width; cx += 1) {
        view.values[cy * superRect.width + cx] = refit.corrected[(superRect.y0 + cy) * width + superRect.x0 + cx];
      }
    }
    const base = directLabSample(view, relative(baseRect), calibration);
    if (base === null) continue;
    centroidX.push(base.centroidX);
    centroidY.push(base.centroidY);
    covXx.push(base.covXx);
    covYy.push(base.covYy);
    covXy.push(base.covXy);
    widthX.push(2 * dmath.sqrt(base.covXx));
    widthY.push(2 * dmath.sqrt(base.covYy));
    sX.push(4 * base.covXx);
    sY.push(4 * base.covYy);
    const expanded = directLabSample(view, relative(expansion), calibration);
    if (expanded !== null) {
      deltaX.push(Math.abs(4 * expanded.covXx - 4 * base.covXx));
      deltaY.push(Math.abs(4 * expanded.covYy - 4 * base.covYy));
    }
    // M-01 (Sol 6.1): the paired null is the clean profile G0 plus this draw's
    // noise and refit error; the prediction is rerun on every draw.
    const pairedField = new Float64Array(cells);
    for (let index = 0; index < cells; index += 1) {
      pairedField[index] = g0[index] + (view.values[index] - windowModel[index]);
    }
    const pairedView = { values: pairedField, width: superRect.width, height: superRect.height };
    let pairedBaseSample: DirectLabSample | null = null;
    let pairedOuterSample: DirectLabSample | null = null;
    let predictedChange: { dxMm2: number; dyMm2: number } | null = null;
    try {
      const pairedBaseMoments = computeRectMoments(pairedView, baseRectRelative);
      pairedBaseSample = directLabSample(pairedView, baseRectRelative, calibration);
      pairedOuterSample = directLabSample(pairedView, relative(expansion), calibration);
      predictedChange = pairedBaseSample === null
        ? null
        : expectedProfileWidthChange({
            baseMoments: pairedBaseMoments,
            baseRect: baseRectRelative,
            outerRect: relative(expansion),
            calibration,
            mapping: MAPPING,
          });
    } catch {
      pairedBaseSample = null;
      pairedOuterSample = null;
      predictedChange = null;
    }
    if (pairedBaseSample !== null && pairedOuterSample !== null && predictedChange !== null) {
      pairedX.push(4 * pairedOuterSample.covXx - 4 * pairedBaseSample.covXx - predictedChange.dxMm2);
      pairedY.push(4 * pairedOuterSample.covYy - 4 * pairedBaseSample.covYy - predictedChange.dyMm2);
    }
  }
  let pairedSumX = 0;
  let pairedSumY = 0;
  for (let index = 0; index < pairedX.length; index += 1) {
    pairedSumX += pairedX[index] * pairedX[index];
    pairedSumY += pairedY[index] * pairedY[index];
  }
  const pairedScaleX = dmath.sqrt(pairedSumX / pairedX.length);
  const pairedScaleY = dmath.sqrt(pairedSumY / pairedY.length);
  const pairedZ = pairedX
    .map((value, index) => Math.max(Math.abs(value) / pairedScaleX, Math.abs(pairedY[index]) / pairedScaleY))
    .sort((a, b) => a - b);
  return {
    paired: { scaleMm2X: pairedScaleX, scaleMm2Y: pairedScaleY, zQ95: nearestRankQuantile(pairedZ, CAUSTIC_SWEEP_CONVERGENCE_QUANTILE), validRealizations: pairedX.length },
    centroidErrorCovMm2: [sampleVarianceOf(centroidX), sampleVarianceOf(centroidY), sampleCovarianceOf(centroidX, centroidY)],
    covBiasMm2: [meanOfValues(covXx) - ref.covXx, meanOfValues(covYy) - ref.covYy, meanOfValues(covXy) - ref.covXy],
    widthScatterPercentX: (100 * dmath.sqrt(sampleVarianceOf(widthX))) / (2 * dmath.sqrt(ref.covXx)),
    widthScatterPercentY: (100 * dmath.sqrt(sampleVarianceOf(widthY))) / (2 * dmath.sqrt(ref.covYy)),
    sVarianceMm4X: sampleVarianceOf(sX),
    sVarianceMm4Y: sampleVarianceOf(sY),
    nullQ95Mm2X: nearestRankQuantile(deltaX.slice().sort((a, b) => a - b), CAUSTIC_SWEEP_CONVERGENCE_QUANTILE),
    nullQ95Mm2Y: nearestRankQuantile(deltaY.slice().sort((a, b) => a - b), CAUSTIC_SWEEP_CONVERGENCE_QUANTILE),
  };
}

const FRAME_NULL_SIDE = 96;
const FRAME_NULL_BASE: BackgroundRect = { x0: 28, y0: 28, width: 40, height: 40 };
const FRAME_NULL_EXPANSION: BackgroundRect = { x0: 24, y0: 24, width: 48, height: 48 };
const FRAME_NULL_CALIBRATION: ImageCalibration = { pixelPitchUmX: 3.45, pixelPitchUmY: 3.45 };

const FRAME_NULL_REFERENCES: { name: string; rects: BackgroundRect[] }[] = [
  {
    name: "outside the window (frame corners)",
    rects: [
      { x0: 0, y0: 0, width: 10, height: 10 },
      { x0: 86, y0: 0, width: 10, height: 10 },
      { x0: 0, y0: 86, width: 10, height: 10 },
      { x0: 86, y0: 86, width: 10, height: 10 },
    ],
  },
  {
    name: "partly inside the window",
    rects: [
      { x0: 0, y0: 0, width: 30, height: 30 },
      { x0: 66, y0: 0, width: 30, height: 30 },
      { x0: 0, y0: 66, width: 30, height: 30 },
      { x0: 66, y0: 66, width: 30, height: 30 },
    ],
  },
  {
    name: "wholly inside the window",
    rects: [
      { x0: 24, y0: 24, width: 6, height: 6 },
      { x0: 66, y0: 24, width: 6, height: 6 },
      { x0: 24, y0: 66, width: 6, height: 6 },
      { x0: 66, y0: 66, width: 6, height: 6 },
    ],
  },
];

test("B3 (b) the frame null equals a direct simulation with a refit, exactly, for every overlap", () => {
  // Signal exactly zero beyond 22 px of the centre: the window corners
  // (>= 26 px away) hold no signal, so a reference pixel inside the window has
  // a pixel value that IS its noise value and the arithmetic of the null and of
  // the direct simulation is the same operation on the same operands.
  const model = truncatedBeam(FRAME_NULL_SIDE, 6, 800, 22);
  for (const reference of FRAME_NULL_REFERENCES) {
    for (const method of ["robust-plane", "rect-median"] as const) {
      const applied = { method, rects: reference.rects } as BackgroundRefitMethod & { method: "robust-plane" | "rect-median" };
      const label = `${reference.name} / ${method}`;
      const nullModel = buildFrameNullModel({
        corrected: { values: model, width: FRAME_NULL_SIDE, height: FRAME_NULL_SIDE },
        baseRect: FRAME_NULL_BASE,
        expansions: [{ label: "x1.2", sizeFactor: 1.2, rect: FRAME_NULL_EXPANSION }],
        sigmaBCounts: 25,
        scaleSource: "mad",
        calibration: FRAME_NULL_CALIBRATION,
        mapping: MAPPING,
        sigmaMinPx: 6,
        background: { applied, dtype: "float32" },
        pairedWindow: FRAME_NULL_EXPANSION,
      });
      assert.equal(nullModel.available, true, label);
      assert.equal(nullModel.decimationFactor, 1, label);
      const direct = directFrameNull({
        width: FRAME_NULL_SIDE,
        height: FRAME_NULL_SIDE,
        model,
        baseRect: FRAME_NULL_BASE,
        expansion: FRAME_NULL_EXPANSION,
        sigmaB: 25,
        applied,
        dtype: "float32",
        calibration: FRAME_NULL_CALIBRATION,
      });
      assert.deepStrictEqual(nullModel.centroidErrorCovMm2, direct.centroidErrorCovMm2, label);
      assert.deepStrictEqual(nullModel.covBiasMm2, direct.covBiasMm2, label);
      assert.equal(nullModel.widthScatterPercentX, direct.widthScatterPercentX, label);
      assert.equal(nullModel.widthScatterPercentY, direct.widthScatterPercentY, label);
      assert.equal(nullModel.sVarianceMm4X, direct.sVarianceMm4X, label);
      assert.equal(nullModel.sVarianceMm4Y, direct.sVarianceMm4Y, label);
      assert.equal(nullModel.convergence[0].nullQ95Mm2X, direct.nullQ95Mm2X, label);
      assert.equal(nullModel.convergence[0].nullQ95Mm2Y, direct.nullQ95Mm2Y, label);
      // M-01: the paired width residual of the same draws, tolerance 0.
      assert.deepStrictEqual(nullModel.pairedNearRing, { available: true, reason: null, ...direct.paired }, label);

      // The refit is not decorative: the width scatter grows over the pure-noise null.
      const uncorrected = buildFrameNullModel({
        corrected: { values: model, width: FRAME_NULL_SIDE, height: FRAME_NULL_SIDE },
        baseRect: FRAME_NULL_BASE,
        expansions: [{ label: "x1.2", sizeFactor: 1.2, rect: FRAME_NULL_EXPANSION }],
        sigmaBCounts: 25,
        scaleSource: "mad",
        calibration: FRAME_NULL_CALIBRATION,
        mapping: MAPPING,
        sigmaMinPx: 6,
      });
      assert.ok(nullModel.widthScatterPercentX > uncorrected.widthScatterPercentX, `${label}: refit widens the scatter`);
    }
  }
});

test("B3 (b) the decimated frame null equals a per-cell direct simulation", () => {
  // Factor 2: a window cell is the block mean of 4 pixels, so the plane enters
  // as its block mean. The direct simulation averages the plane over the four
  // pixels of each cell (independent of the cell-centre shortcut the null
  // uses); the two agree to rounding, which is far below 1e-9 relative.
  const side = 256;
  const model = truncatedBeam(side, 24, 800, 60);
  const base: BackgroundRect = { x0: 64, y0: 64, width: 128, height: 128 };
  const expansion: BackgroundRect = { x0: 48, y0: 48, width: 160, height: 160 };
  const rects: BackgroundRect[] = [
    { x0: 0, y0: 0, width: 24, height: 24 },
    { x0: 232, y0: 0, width: 24, height: 24 },
    { x0: 0, y0: 232, width: 24, height: 24 },
    { x0: 232, y0: 232, width: 24, height: 24 },
  ];
  const realizations = 8;
  const sigmaB = 30;
  for (const method of ["robust-plane", "rect-median"] as const) {
    const applied = { method, rects } as BackgroundRefitMethod & { method: "robust-plane" | "rect-median" };
    const nullModel = buildFrameNullModel({
      corrected: { values: model, width: side, height: side },
      baseRect: base,
      expansions: [{ label: "x1.25", sizeFactor: 1.25, rect: expansion }],
      sigmaBCounts: sigmaB,
      scaleSource: "mad",
      calibration: FRAME_NULL_CALIBRATION,
      mapping: MAPPING,
      sigmaMinPx: 24,
      realizations,
      background: { applied, dtype: "float32" },
    });
    assert.equal(nullModel.available, true, method);
    assert.equal(nullModel.decimationFactor, 2, method);

    // Direct: pooled cells (2x2 block means of model + noise/2-scaled draws), the
    // reference pixels at full resolution AFTER the window pairs, then the plane
    // averaged over each 2x2 block.
    const factor = 2;
    const pooledWidth = expansion.width / factor;
    const pooledHeight = expansion.height / factor;
    const cells = pooledWidth * pooledHeight;
    const pooledModel = new Float64Array(cells);
    for (let cy = 0; cy < pooledHeight; cy += 1) {
      for (let cx = 0; cx < pooledWidth; cx += 1) {
        let sum = 0;
        for (let dy = 0; dy < factor; dy += 1) {
          for (let dx = 0; dx < factor; dx += 1) sum += model[(expansion.y0 + cy * factor + dy) * side + expansion.x0 + cx * factor + dx];
        }
        pooledModel[cy * pooledWidth + cx] = sum * (1 / (factor * factor));
      }
    }
    const pooledCalibration: ImageCalibration = { pixelPitchUmX: 3.45 * factor, pixelPitchUmY: 3.45 * factor };
    const relative = (rect: BackgroundRect): BackgroundRect => ({
      x0: Math.round((rect.x0 - expansion.x0) / factor),
      y0: Math.round((rect.y0 - expansion.y0) / factor),
      width: Math.round(rect.width / factor),
      height: Math.round(rect.height / factor),
    });
    const referencePixels = new Set<number>();
    for (const rect of rects) {
      for (let y = rect.y0; y < rect.y0 + rect.height; y += 1) {
        for (let x = rect.x0; x < rect.x0 + rect.width; x += 1) referencePixels.add(y * side + x);
      }
    }
    const reference = Array.from(referencePixels).sort((a, b) => a - b);
    const referenceSample = directLabSample({ values: pooledModel, width: pooledWidth, height: pooledHeight }, relative(base), pooledCalibration) as DirectLabSample;
    const covXx: number[] = [];
    const covYy: number[] = [];
    const out: [number, number] = [0, 0];
    for (let r = 0; r < realizations; r += 1) {
      const stream = createNoisePairStream((CAUSTIC_MC_SEED + Math.imul(r, CAUSTIC_MC_SEED_STRIDE)) >>> 0);
      const pooledNoise = new Float64Array(cells);
      for (let index = 0; index < cells; index += 2) {
        stream.pair(out);
        pooledNoise[index] = (sigmaB / factor) * out[0];
        if (index + 1 < cells) pooledNoise[index + 1] = (sigmaB / factor) * out[1];
      }
      const field = new Float64Array(side * side);
      let outside = 0;
      for (const pixel of reference) {
        if (outside % 2 === 0) stream.pair(out);
        field[pixel] = sigmaB * out[outside % 2];
        outside += 1;
      }
      // Background parameters as a full-frame refit would return them: on a field
      // that is zero away from the reference the corrected value there is -B.
      const refit = refitBackgroundOnField(field, side, side, applied, "float32");
      if (!refit.ok) throw new Error(refit.reason);
      const view = { values: new Float64Array(cells), width: pooledWidth, height: pooledHeight };
      for (let cy = 0; cy < pooledHeight; cy += 1) {
        for (let cx = 0; cx < pooledWidth; cx += 1) {
          let planeSum = 0;
          for (let dy = 0; dy < factor; dy += 1) {
            for (let dx = 0; dx < factor; dx += 1) planeSum += -refit.corrected[(expansion.y0 + cy * factor + dy) * side + expansion.x0 + cx * factor + dx];
          }
          const cell = cy * pooledWidth + cx;
          view.values[cell] = pooledModel[cell] + pooledNoise[cell] - planeSum * (1 / (factor * factor));
        }
      }
      const sample = directLabSample(view, relative(base), pooledCalibration);
      if (sample === null) continue;
      covXx.push(sample.covXx);
      covYy.push(sample.covYy);
    }
    const directBiasXx = meanOfValues(covXx) - referenceSample.covXx;
    const directBiasYy = meanOfValues(covYy) - referenceSample.covYy;
    const scale = Math.abs(referenceSample.covXx);
    assert.ok(Math.abs(nullModel.covBiasMm2[0] - directBiasXx) <= 1e-9 * scale, `${method}: B_xx ${nullModel.covBiasMm2[0]} vs ${directBiasXx}`);
    assert.ok(Math.abs(nullModel.covBiasMm2[1] - directBiasYy) <= 1e-9 * scale, `${method}: B_yy ${nullModel.covBiasMm2[1]} vs ${directBiasYy}`);
  }
});

test("B3 (b) the frame null agrees with an independent frame simulation through applyBackground", () => {
  // Independent of the null's stream: 400 noisy frames from a disjoint
  // generator, each corrected by the observation's own applyBackground, give
  // the width scatter of the window. The null must reproduce it, and a null
  // without the refit must not.
  const model = truncatedBeam(FRAME_NULL_SIDE, 6, 800, 22);
  const sigmaB = 25;
  const rects = FRAME_NULL_REFERENCES[0].rects;
  const referenceMoments = computeRectMoments({ values: model, width: FRAME_NULL_SIDE, height: FRAME_NULL_SIDE }, FRAME_NULL_BASE);
  const referenceLab = mapCovarianceToLab(
    {
      centroidXPx: referenceMoments.centroidXPx as number,
      centroidYPx: referenceMoments.centroidYPx as number,
      covXxPx2: referenceMoments.covXxPx2 as number,
      covYyPx2: referenceMoments.covYyPx2 as number,
      covXyPx2: referenceMoments.covXyPx2 as number,
    },
    FRAME_NULL_CALIBRATION,
    MAPPING,
  );
  for (const method of ["robust-plane", "rect-median"] as const) {
    const widthX: number[] = [];
    for (let draw = 0; draw < 400; draw += 1) {
      const gauss = gaussPairFactory((0x3c0ffee0 + draw * 0x01000193) >>> 0);
      const pixels = new Float64Array(model.length);
      for (let index = 0; index < pixels.length; index += 1) pixels[index] = 300 + model[index] + sigmaB * gauss();
      const corrected = applyBackground({ pixels: pixels as unknown as number[], width: FRAME_NULL_SIDE, height: FRAME_NULL_SIDE, dtype: "float32" }, { method, rects }).corrected;
      const moments = computeRectMoments({ values: corrected, width: FRAME_NULL_SIDE, height: FRAME_NULL_SIDE }, FRAME_NULL_BASE);
      assert.equal(moments.valid, true);
      const lab = mapCovarianceToLab(
        {
          centroidXPx: moments.centroidXPx as number,
          centroidYPx: moments.centroidYPx as number,
          covXxPx2: moments.covXxPx2 as number,
          covYyPx2: moments.covYyPx2 as number,
          covXyPx2: moments.covXyPx2 as number,
        },
        FRAME_NULL_CALIBRATION,
        MAPPING,
      );
      widthX.push(2 * Math.sqrt(lab.covXxMm2));
    }
    const truthScatterX = (100 * Math.sqrt(sampleVarianceOf(widthX))) / (2 * Math.sqrt(referenceLab.covXxMm2));
    const build = (withBackground: boolean) =>
      buildFrameNullModel({
        corrected: { values: model, width: FRAME_NULL_SIDE, height: FRAME_NULL_SIDE },
        baseRect: FRAME_NULL_BASE,
        sigmaBCounts: sigmaB,
        scaleSource: "mad",
        calibration: FRAME_NULL_CALIBRATION,
        mapping: MAPPING,
        sigmaMinPx: 6,
        seed: 0x2468ace0,
        ...(withBackground ? { background: { applied: { method, rects }, dtype: "float32" as const } } : {}),
      });
    // A 64-draw standard deviation carries a relative error of 1 / sqrt(2 * 63)
    // = 9 percent (plus 3.5 percent from the 400 truth draws): 30 percent is
    // about 3 standard errors.
    const withRefit = build(true).widthScatterPercentX;
    const withoutRefit = build(false).widthScatterPercentX;
    assert.ok(Math.abs(withRefit / truthScatterX - 1) <= 0.3, `${method}: null ${withRefit} vs truth ${truthScatterX}`);
    assert.ok(withoutRefit / truthScatterX < 0.85, `${method}: the pure-noise null understates the scatter (${withoutRefit} vs ${truthScatterX})`);
  }
});

test("B3 (d) a noise-free field stays unavailable: no scale, no refit, no invented spread", () => {
  const roi = ringNullFixtureRoi();
  const { ring, far } = ringPair(roi, 96, 80);
  const rects = autoBackgroundCornerRects(96, 80);
  const background: NullModelBackground = { applied: { method: "robust-plane", rects }, dtype: "float32" };
  for (const [scaleSource, sigmaBCounts] of [
    ["zero", 0],
    ["floor", 0.5],
    ["mad", 0],
  ] as const) {
    const request = { width: 96, height: 80, sigmaBCounts, scaleSource, components: false, ring, ringFar: { outer: far.outer, inner: far.inner } };
    const plain = runRoiNullModel(request);
    const refitted = runRoiNullModel({ ...request, background });
    assert.equal(plain.available, false, `${scaleSource}: unavailable as before`);
    assert.deepStrictEqual(refitted, plain, `${scaleSource}: the same answer with a background`);
    assert.equal(refitted.unavailableReason, undefined, `${scaleSource}: not blamed on the reference`);
  }
  const model = truncatedBeam(FRAME_NULL_SIDE, 6, 800, 22);
  for (const scaleSource of ["zero", "floor"] as const) {
    const frameNull = buildFrameNullModel({
      corrected: { values: model, width: FRAME_NULL_SIDE, height: FRAME_NULL_SIDE },
      baseRect: FRAME_NULL_BASE,
      sigmaBCounts: 0.5,
      scaleSource,
      calibration: FRAME_NULL_CALIBRATION,
      mapping: MAPPING,
      sigmaMinPx: 6,
      background: { applied: { method: "robust-plane", rects: FRAME_NULL_REFERENCES[0].rects }, dtype: "float32" },
    });
    assert.equal(frameNull.available, false);
    assert.deepStrictEqual(frameNull.reasons, ["noise-model-unavailable"]);
  }
  // A noise-free OBSERVATION with a fitted background keeps an unavailable ring
  // gate (it never reads 0 as "measured quiet").
  const clean = new Float32Array(240 * 240);
  for (let y = 0; y < 240; y += 1) {
    for (let x = 0; x < 240; x += 1) clean[y * 240 + x] = 100 + 900 * Math.exp(-((x - 119.5) ** 2 + (y - 119.5) ** 2) / (2 * 8 * 8));
  }
  const observation = buildCausticFrameObservation({
    decoded: { pixels: clean, width: 240, height: 240, dtype: "float32" },
    frameId: "noise-free",
    zMm: 0,
    calibration: FRAME_NULL_CALIBRATION,
    mapping: MAPPING,
    radiometry: RADIOMETRY,
    background: { method: "robust-plane", rects: autoBackgroundCornerRects(240, 240) },
    roi: { x0: 80, y0: 80, width: 80, height: 80 },
  });
  assert.equal(observation.noise.available, false);
  assert.ok(observation.sweep.reasons.includes("ring-gate-unavailable"));
  // stage C-B-05 (release math cut): 0 -> NaN (an unavailable quantile is not a measured quiet ring)
  assert.ok(Number.isNaN(observation.sweep.ringNullQ99Counts));
  assert.ok(Number.isNaN(observation.sweep.ringFarNullQ99Counts));
});

test("B3 (e) a missing, singular or too small reference makes the null unavailable with its reason", () => {
  const roi = ringNullFixtureRoi();
  const { ring, far } = ringPair(roi, 96, 80);
  const ringFar = { outer: far.outer, inner: far.inner };
  const cases: { name: string; rects: BackgroundRect[]; method: "robust-plane" | "rect-median"; reason: string }[] = [
    { name: "empty reference", rects: [], method: "robust-plane", reason: "reference-missing" },
    { name: "empty reference (median)", rects: [], method: "rect-median", reason: "reference-missing" },
    { name: "single column", rects: [{ x0: 5, y0: 5, width: 1, height: 40 }], method: "robust-plane", reason: "reference-singular" },
    { name: "single pixel plane", rects: [{ x0: 5, y0: 5, width: 1, height: 1 }], method: "robust-plane", reason: "reference-singular" },
    { name: "outside the frame", rects: [{ x0: 90, y0: 70, width: 20, height: 20 }], method: "rect-median", reason: "reference-singular" },
    { name: "too few pixels (median)", rects: [{ x0: 5, y0: 5, width: 2, height: 2 }], method: "rect-median", reason: "insufficient-reference-samples" },
    { name: "too few pixels (plane)", rects: [{ x0: 5, y0: 5, width: 2, height: 2 }, { x0: 50, y0: 60, width: 2, height: 2 }], method: "robust-plane", reason: "insufficient-reference-samples" },
  ];
  const model = truncatedBeam(FRAME_NULL_SIDE, 6, 800, 22);
  for (const item of cases) {
    const background: NullModelBackground = { applied: { method: item.method, rects: item.rects }, dtype: "float32" };
    const ringNull = runRoiNullModel({ width: 96, height: 80, sigmaBCounts: 12, scaleSource: "mad", components: false, ring, ringFar, background });
    assert.equal(ringNull.available, false, item.name);
    assert.equal(ringNull.unavailableReason, item.reason, item.name);
    assert.equal(ringNull.ringNullQ99Counts, null, item.name);
    assert.equal(ringNull.ringFarNullQ99Counts, null, item.name);

    const frameNull = buildFrameNullModel({
      corrected: { values: model, width: FRAME_NULL_SIDE, height: FRAME_NULL_SIDE },
      baseRect: FRAME_NULL_BASE,
      sigmaBCounts: 25,
      scaleSource: "mad",
      calibration: FRAME_NULL_CALIBRATION,
      mapping: MAPPING,
      sigmaMinPx: 6,
      background,
    });
    assert.equal(frameNull.available, false, item.name);
    assert.deepStrictEqual(frameNull.reasons, [`noise-model-${item.reason}`], item.name);
  }

  // A reference that overlaps a DECIMATED window has no per-pixel noise to
  // share: unavailable with its own reason, never an independent stand-in draw.
  const side = 256;
  const decimated = buildFrameNullModel({
    corrected: { values: truncatedBeam(side, 24, 800, 60), width: side, height: side },
    baseRect: { x0: 64, y0: 64, width: 128, height: 128 },
    sigmaBCounts: 30,
    scaleSource: "mad",
    calibration: FRAME_NULL_CALIBRATION,
    mapping: MAPPING,
    sigmaMinPx: 24,
    realizations: 8,
    background: { applied: { method: "rect-median", rects: [{ x0: 60, y0: 60, width: 30, height: 30 }, { x0: 0, y0: 0, width: 20, height: 20 }] }, dtype: "float32" },
  });
  assert.equal(decimated.available, false);
  assert.deepStrictEqual(decimated.reasons, ["noise-model-reference-overlap-decimated"]);
  assert.equal(decimated.decimationFactor, 2);

  // A background of "none" never needs a reference.
  const none = runRoiNullModel({ width: 96, height: 80, sigmaBCounts: 12, scaleSource: "mad", components: false, ring, ringFar, background: { applied: { method: "none" }, dtype: "float32" } });
  assert.equal(none.available, true);
});

// --- wiring through the observation ----------------------------------------

const OBSERVATION_RADIOMETRY: RadiometryDescriptor = RADIOMETRY;

function sceneFrame(side: number, sigmaB: number, seed: number, extra: (x: number, y: number) => number = () => 0): Float32Array {
  const gauss = gaussPairFactory(seed);
  const values = new Float32Array(side * side);
  const c = (side - 1) / 2;
  for (let y = 0; y < side; y += 1) {
    for (let x = 0; x < side; x += 1) {
      values[y * side + x] =
        1000 * Math.exp(-((x - c) ** 2 + (y - c) ** 2) / (2 * 8 * 8)) + 100 + 0.03 * x + 0.02 * y + extra(x, y) + sigmaB * gauss();
    }
  }
  return values;
}

test("B3 the observation passes the applied background to both null models, and a degraded background passes none", () => {
  const side = 240;
  const pixels = sceneFrame(side, 20, 20260930);
  const roi: BackgroundRect = { x0: 80, y0: 80, width: 80, height: 80 };
  const rects = autoBackgroundCornerRects(side, side);
  const observe = (background: Parameters<typeof buildCausticFrameObservation>[0]["background"], sigmaRects?: BackgroundRect[]) =>
    buildCausticFrameObservation({
      decoded: { pixels, width: side, height: side, dtype: "float32" },
      frameId: "wiring",
      zMm: 0,
      calibration: FRAME_NULL_CALIBRATION,
      mapping: MAPPING,
      radiometry: OBSERVATION_RADIOMETRY,
      background,
      backgroundSigmaRects: sigmaRects,
      roi,
    });

  for (const method of ["robust-plane", "rect-median"] as const) {
    const observation = observe({ method, rects });
    const { ring, far } = ringPair(roi, side, side);
    const direct = runRoiNullModel({
      width: side,
      height: side,
      sigmaBCounts: observation.noise.sigmaBCounts,
      scaleSource: observation.noise.scaleSource,
      components: false,
      ring,
      ringFar: { outer: far.outer, inner: far.inner },
      background: { applied: { method, rects }, dtype: "float32" },
    });
    assert.equal(observation.sweep.ringNullQ99Counts, direct.ringNullQ99Counts, `${method}: near ring null is the refitted one`);
    assert.equal(observation.sweep.ringFarNullQ99Counts, direct.ringFarNullQ99Counts, `${method}: far ring null is the refitted one`);
    const plain = runRoiNullModel({
      width: side,
      height: side,
      sigmaBCounts: observation.noise.sigmaBCounts,
      scaleSource: observation.noise.scaleSource,
      components: false,
      ring,
      ringFar: { outer: far.outer, inner: far.inner },
    });
    assert.ok((observation.sweep.ringFarNullQ99Counts as number) > (plain.ringFarNullQ99Counts as number), `${method}: the refit widens the far-ring null`);
  }

  // A reference too small for the requested method degrades the background to
  // "none" (S20 stage E); the null models then see NO background, exactly as a
  // "none" observation of the same pixels does.
  const tiny: BackgroundRect[] = [{ x0: 0, y0: 0, width: 2, height: 2 }];
  const degraded = observe({ method: "rect-median", rects: tiny }, autoBackgroundCornerRects(side, side));
  const none = observe({ method: "none" }, autoBackgroundCornerRects(side, side));
  assert.equal(degraded.sweep.ringNullQ99Counts, none.sweep.ringNullQ99Counts);
  assert.equal(degraded.sweep.ringFarNullQ99Counts, none.sweep.ringFarNullQ99Counts);
  assert.deepStrictEqual(degraded.noise.centroidErrorCovMm2, none.noise.centroidErrorCovMm2);
  assert.deepStrictEqual(degraded.noise.covBiasMm2, none.noise.covBiasMm2);
});

// stage far-ring sensitivity (release math cut, amendment v2 item 2): this test
// replaces the B3 acceptance "O-3.1c still detected with a fitted background",
// which no honest null can meet at these reference sizes (measured in B3).
// O-3.1c stays detected for background none; with a fitted background the
// observation states the threshold in units of the ROI signal and the review
// reason instead. The 5 percent lobe is NOT required to be detected there.
function haloScene(model: (x: number, y: number) => number, background: Parameters<typeof buildCausticFrameObservation>[0]["background"]) {
  const width = 240;
  const height = 200;
  const gauss = gaussPairFactory(3333);
  const pixels = new Float32Array(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) pixels[y * width + x] = model(x, y) + 50 * gauss();
  }
  return buildCausticFrameObservation({
    decoded: { pixels, width, height, dtype: "float32" },
    frameId: "halo",
    zMm: 0,
    calibration: FRAME_NULL_CALIBRATION,
    mapping: MAPPING,
    radiometry: OBSERVATION_RADIOMETRY,
    background,
    roi: "auto",
  });
}

const HALO_SIGMA = 8;
const haloLobe = (cx: number, cy: number, s: number, a: number) => (x: number, y: number): number =>
  a * Math.exp(-((x - cx) ** 2 + (y - cy) ** 2) / (2 * s * s));
const haloBeam = haloLobe(120, 100, HALO_SIGMA, 1000);
const sideLobeScene = (x: number, y: number): number => haloBeam(x, y) + haloLobe(120 + 6 * HALO_SIGMA, 100, HALO_SIGMA, 50)(x, y);
const broadHaloScene = (percent: number) => (x: number, y: number): number =>
  haloBeam(x, y) + haloLobe(120, 100, 5 * HALO_SIGMA, (percent / 100) * 1000 / 25)(x, y);

test("B4 far-ring sensitivity: O-3.1c is bit-identical for background none, a fitted background reports its limit and the reason", () => {
  // Background none: the far-ring numbers are the pre-change ones, to the bit.
  const plain = haloScene(sideLobeScene, { method: "none" });
  assert.ok(plain.sweep.reasons.includes("outer-signal-far"), plain.sweep.reasons.join(","));
  assert.equal(plain.sweep.ringFarNullQ99Counts, 15620.872451828205);
  assert.equal(plain.sweep.ringNullQ99Counts, 6331.5933391191);
  assert.equal(Math.round(plain.sweep.ringFarSignalCounts), 22366);
  // Its sensitivity is below the release limit, so it raises no sensitivity reason.
  assert.ok(plain.sweep.ringSensitivityFar as number < CAUSTIC_RING_SENSITIVITY_LOW_FRACTION);
  assert.equal(plain.planeReasons.includes("far-ring-sensitivity-low"), false);

  const cornersAt = (fraction: number): BackgroundRect[] => {
    const w = Math.round(fraction * 240);
    const h = Math.round(fraction * 200);
    return [
      { x0: 0, y0: 0, width: w, height: h },
      { x0: 240 - w, y0: 0, width: w, height: h },
      { x0: 0, y0: 200 - h, width: w, height: h },
      { x0: 240 - w, y0: 200 - h, width: w, height: h },
    ];
  };
  for (const method of ["robust-plane", "rect-median"] as const) {
    for (const fraction of [0.12, 0.24]) {
      const label = `${method} / ${fraction} corners`;
      const observation = haloScene(sideLobeScene, { method, rects: cornersAt(fraction) });
      const sweep = observation.sweep;
      // The limit is q99 in units of the ROI signal, formed from the observation's own numbers.
      const limit = Math.max(0, sweep.ringFarNullQ99Counts) / observation.signal.sumCounts;
      assert.ok(Math.abs((sweep.ringSensitivityFar as number) - limit) <= 1e-12 * limit, `${label}: L ${sweep.ringSensitivityFar} vs ${limit}`);
      assert.ok((sweep.ringSensitivityFar as number) >= CAUSTIC_RING_SENSITIVITY_LOW_FRACTION, `${label}: L ${sweep.ringSensitivityFar}`);
      // The 5 percent lobe is not required to be found here; the frame says why not.
      assert.equal(sweep.reasons.includes("outer-signal-far"), false, label);
      assert.ok(sweep.reasons.includes("far-ring-sensitivity-low"), `${label}: ${sweep.reasons.join(",")}`);
      assert.equal(sweep.status, "review", label);
      assert.equal(observation.planeStatus, "review", label);
      assert.ok(observation.planeReasons.includes("far-ring-sensitivity-low"), label);
      const warning = observation.warnings.find((entry) => entry.code === "CAUSTIC_RING_SENSITIVITY_LOW");
      assert.notEqual(warning, undefined, label);
      assert.equal(warning?.severity, "warning", label);
      // Not blocking: the frame stays in the fit.
      assert.notEqual(observation.planeStatus, "blocked", label);
    }
  }

  // A 15 percent broad halo: honest review, whatever the ring statistics say.
  const halo15 = haloScene(broadHaloScene(15), { method: "robust-plane", rects: cornersAt(0.12) });
  assert.equal(halo15.planeStatus, "review");
  assert.ok(halo15.planeReasons.includes("far-ring-sensitivity-low"));
  // A 30 percent halo is still a near-ring signal (decided by its width influence).
  for (const method of ["robust-plane", "rect-median"] as const) {
    const halo30 = haloScene(broadHaloScene(30), { method, rects: cornersAt(0.12) });
    assert.ok(halo30.sweep.reasons.includes("outer-signal-near"), `${method}: ${halo30.sweep.reasons.join(",")}`);
    assert.equal(halo30.sweep.outerExcess, true);
    assert.ok((halo30.sweep.nearWidthResidualZ as number) > (halo30.sweep.nearWidthNullQ95Z as number));
  }
});

test("M-01 asking for a paired window changes no other null output, and outside the buffer it is refused", () => {
  const calibration: ImageCalibration = { pixelPitchUmX: 3.45, pixelPitchUmY: 3.45 };
  const side = 120;
  const values = new Float64Array(side * side);
  for (let y = 0; y < side; y += 1) {
    for (let x = 0; x < side; x += 1) values[y * side + x] = 1000 * Math.exp(-((x - 59.5) ** 2 + (y - 59.5) ** 2) / (2 * 8 * 8));
  }
  const request = {
    corrected: { values, width: side, height: side },
    baseRect: { x0: 28, y0: 28, width: 64, height: 64 },
    expansions: [{ label: "x1.2", sizeFactor: 1.2, rect: { x0: 21, y0: 21, width: 77, height: 77 } }],
    sigmaBCounts: 20,
    scaleSource: "mad" as const,
    calibration,
    mapping: MAPPING,
    sigmaMinPx: 8,
  };
  const { pairedNearRing, ...rest } = buildFrameNullModel({ ...request, pairedWindow: { x0: 21, y0: 21, width: 77, height: 77 } });
  assert.deepStrictEqual(rest, PRE_CHANGE_NONE_OUTPUTS.frameC);
  assert.equal(buildFrameNullModel(request).pairedNearRing, undefined);
  assert.equal(pairedNearRing?.available, true);
  assert.equal(pairedNearRing?.validRealizations, CAUSTIC_MC_REALIZATIONS);
  assert.ok((pairedNearRing?.scaleMm2X ?? 0) > 0 && (pairedNearRing?.scaleMm2Y ?? 0) > 0);
  assert.ok((pairedNearRing?.zQ95 ?? 0) > 1 && (pairedNearRing?.zQ95 ?? 99) < 3, `zQ95 ${pairedNearRing?.zQ95}`);

  // Outside the bounding box of base window and expansions: refused, not clamped.
  const outside = buildFrameNullModel({ ...request, pairedWindow: { x0: 5, y0: 5, width: 110, height: 110 } });
  assert.equal(outside.available, true);
  assert.equal(outside.pairedNearRing?.available, false);
  assert.equal(outside.pairedNearRing?.reason, "paired-window-outside-null-buffer");
  assert.ok(Number.isNaN(outside.pairedNearRing?.zQ95 as number));
  // The rest of that null is the pre-change one all the same.
  const { pairedNearRing: _dropped, ...outsideRest } = outside;
  assert.deepStrictEqual(outsideRest, PRE_CHANGE_NONE_OUTPUTS.frameC);
});

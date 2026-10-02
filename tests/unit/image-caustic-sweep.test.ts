import assert from "node:assert/strict";
import test from "node:test";

import { fingerprintOf } from "../../packages/core/src/canonical-json.ts";
import { mulberry32, uniformOpen01 } from "../../packages/core/src/prng.ts";
import { aggregateCausticPlaneGroup } from "../../packages/caustic/src/group.ts";
import { campaignPlaneStatus } from "../../packages/caustic/src/observation.ts";
import type { LabAxisMapping, RadiometryDescriptor } from "../../packages/caustic/src/contracts.ts";
import type { BackgroundRect } from "../../packages/image/src/background.ts";
import { buildCausticFrameObservation, causticObservationFingerprint } from "../../packages/image/src/caustic.ts";
import {
  causticFarRingGeometry,
  causticRingGeometry,
  evaluateCausticSweep,
  expectedProfileWidthChange,
  ringSignalCounts,
  sweepSizeLabel,
} from "../../packages/image/src/caustic-sweep.ts";
import { coverageSigmaOf } from "../../packages/image/src/caustic-roi.ts";
import type { ImageCalibration } from "../../packages/image/src/contracts.ts";
import { buildFrameNullModel, runRoiNullModel, unavailableFrameNull, type RoiNullModel } from "../../packages/image/src/frame-null.ts";
import { mapCovarianceToLab } from "../../packages/image/src/lab-mapping.ts";
import { computeRectMoments, type ImageMoments } from "../../packages/image/src/moments.ts";
import { buildSweepVariants, runRoiStabilitySweep } from "../../packages/image/src/stability.ts";
import { CAUSTIC_SWEEP_EXPANSION_FACTORS } from "../../packages/image/src/thresholds.ts";

// Pack-1-Plan v6 section 3.2, oracles O-3.2a and O-3.2b.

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

const CALIBRATION: ImageCalibration = { pixelPitchUmX: 3.45, pixelPitchUmY: 3.45 };

function gaussStream(seed: number): () => number {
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

function buildFrame(
  width: number,
  height: number,
  sigmaB: number,
  seed: number,
  model: (x: number, y: number) => number,
): Float32Array {
  const gauss = sigmaB > 0 ? gaussStream(seed) : () => 0;
  const values = new Float32Array(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) values[y * width + x] = model(x, y) + sigmaB * gauss();
  }
  return values;
}

const WIDTH = 240;
const HEIGHT = 240;
const CENTRE = 119.5;
const SIGMA = 8;
const AMPLITUDE = 1000;

const core = (x: number, y: number): number =>
  AMPLITUDE * Math.exp(-((x - CENTRE) ** 2 + (y - CENTRE) ** 2) / (2 * SIGMA * SIGMA));

/** Thin annular halo at `radiusSigma` sigma carrying `fraction` of the power. */
function annularHalo(radiusSigma: number, fraction: number, widthPx: number): (x: number, y: number) => number {
  const radius = radiusSigma * SIGMA;
  const corePower = 2 * Math.PI * SIGMA * SIGMA * AMPLITUDE;
  const total = corePower / (1 - fraction);
  const amplitude = (fraction * total) / (2 * Math.PI * radius * widthPx);
  return (x, y) => {
    const r = Math.hypot(x - CENTRE, y - CENTRE);
    return Math.abs(r - radius) <= widthPx / 2 ? amplitude : 0;
  };
}

function centredRect(halfEdge: number): BackgroundRect {
  return { x0: Math.round(CENTRE + 0.5) - halfEdge, y0: Math.round(CENTRE + 0.5) - halfEdge, width: 2 * halfEdge, height: 2 * halfEdge };
}

function observe(pixels: Float32Array, roi: BackgroundRect, frameId: string) {
  return buildCausticFrameObservation({
    decoded: { pixels, width: WIDTH, height: HEIGHT, dtype: "float32" },
    frameId,
    zMm: 0,
    calibration: CALIBRATION,
    mapping: MAPPING,
    radiometry: RADIOMETRY,
    background: { method: "none" },
    roi,
  });
}

function sigmaXOf(values: Float32Array | Float64Array, rect: BackgroundRect): number {
  const moments = computeRectMoments({ values: values as unknown as Float64Array, width: WIDTH, height: HEIGHT }, rect);
  assert.equal(moments.valid, true);
  return Math.sqrt(moments.covXxPx2 as number);
}

test("O-3.2a a 6 sigma ROI is usable, a 3 sigma ROI is review, a 2.5 sigma ROI is blocked", () => {
  const pixels = buildFrame(WIDTH, HEIGHT, AMPLITUDE / 50, 424242, (x, y) =>
    AMPLITUDE * Math.exp(-((x - CENTRE) ** 2 + (y - CENTRE) ** 2) / (2 * 11 * 11)),
  );
  const sigma = 11;

  const wide = observe(pixels, centredRect(Math.round(6 * sigma)), "roi-6sigma");
  assert.equal(wide.sweep.status, "usable");
  assert.equal(wide.planeStatus, "usable");
  assert.deepStrictEqual(wide.planeReasons, []);
  assert.equal(wide.sweep.hadUnclampedExpansion, true);
  assert.equal(wide.sweep.convergenceX.length, CAUSTIC_SWEEP_EXPANSION_FACTORS.length);
  assert.equal(wide.sweep.convergenceX.every((entry) => entry.passed), true);
  assert.equal(wide.sweep.convergenceY.every((entry) => entry.passed), true);
  assert.equal(wide.sweep.outerExcess, false);

  const tight = observe(pixels, centredRect(Math.round(3 * sigma)), "roi-3sigma");
  assert.equal(tight.planeStatus, "review");
  assert.ok(tight.planeReasons.includes("coverage-3sigma"));
  assert.ok(tight.roi.coverageSigmaX >= 3 && tight.roi.coverageSigmaX < 4, `coverage ${tight.roi.coverageSigmaX}`);
  // stage M-01 (release math cut): outerExcess true, outer-signal-near -> outerExcess false, no outer-signal-near
  // The beam's own tail sits in the ring the ROI cut through, and it clears the
  // pure-noise ring quantile (the raw diagnostic below) - but a clean profile's
  // wings are exactly what the paired width residual subtracts, so the near ring
  // no longer calls them an outer signal. The test stays AVAILABLE (no
  // ring-gate-unavailable) and the frame stays review through the coverage.
  assert.ok(tight.sweep.ringSignalCounts > tight.sweep.ringNullQ99Counts, "the raw ring sum still clears the noise quantile");
  assert.ok((tight.sweep.nearWidthResidualZ as number) < (tight.sweep.nearWidthNullQ95Z as number));
  assert.equal(tight.sweep.outerExcess, false);
  assert.equal(tight.planeReasons.includes("outer-signal-near"), false);
  assert.equal(tight.planeReasons.includes("ring-gate-unavailable"), false);

  const tooTight = observe(pixels, centredRect(Math.round(2.5 * sigma)), "roi-2.5sigma");
  assert.equal(tooTight.planeStatus, "blocked");
  assert.ok(tooTight.planeReasons.includes("coverage-below-3sigma"));
  assert.ok(tooTight.roi.coverageSigmaX < 3, `coverage ${tooTight.roi.coverageSigmaX}`);

  // The truncation bound follows the coverage and is carried as a diagnosis on
  // every one of them, never as a correction.
  assert.ok(wide.truncation.boundPercentX > tight.truncation.boundPercentX);
  assert.ok(tight.truncation.boundPercentX > tooTight.truncation.boundPercentX);
  assert.ok(tooTight.truncation.boundPercentX < -2);
});

test("O-3.2b a halo outside the ROI inflates the full-frame width by 11.6 percent while the ROI stays honest", () => {
  // 0.5 percent of the power in a thin annulus at 10 sigma. Analytically the
  // second moment grows by 0.005 * (10 sigma)^2 / 2 over 0.995 * sigma^2, so
  // sigma_full / sigma_core = 1.1158 - and the halo's own peak is 2.0 counts
  // against a 20 count noise scale, i.e. invisible to the eye and to any
  // threshold.
  const halo = annularHalo(10, 0.005, 2);
  const clean = buildFrame(WIDTH, HEIGHT, 0, 1, (x, y) => core(x, y) + halo(x, y));
  const roi = centredRect(4 * SIGMA);
  const fullFrame: BackgroundRect = { x0: 0, y0: 0, width: WIDTH, height: HEIGHT };
  const inflation = 100 * (sigmaXOf(clean, fullFrame) / sigmaXOf(clean, roi) - 1);
  assert.ok(Math.abs(inflation - 11.6) <= 0.5, `full-frame inflation ${inflation} percent`);
  // The ROI measurement itself is unbiased: it never saw the halo.
  assert.ok(Math.abs(sigmaXOf(clean, roi) / SIGMA - 1) < 0.01, `ROI sigma ${sigmaXOf(clean, roi)}`);

  // MEASURED DETECTION LIMIT, reported rather than hidden. Ring B DOES cover
  // this distance (the far window reaches 10 sigma of a 4 sigma ROI, verified
  // below), but half a percent of the power spread over 60 000 ring pixels is
  // simply smaller than what the ring's own noise integral allows: measured
  // 1045 counts against a 6788 count family-wise threshold at SNR 50. The
  // per-frame gates cannot see a halo this faint at any radius - what protects
  // the number here is the ROI, which measures the core unbiased.
  const noisy = buildFrame(WIDTH, HEIGHT, AMPLITUDE / 50, 987654, (x, y) => core(x, y) + halo(x, y));
  const far = observe(noisy, roi, "halo-10sigma");
  const farRing = causticFarRingGeometry(roi, WIDTH, HEIGHT);
  assert.notEqual(farRing, null);
  const geometry = farRing as NonNullable<typeof farRing>;
  // The 10 sigma annulus really is inside ring B's reach.
  assert.ok(geometry.outer.x0 + geometry.outer.width - 1 >= CENTRE + 10 * SIGMA - 1, "ring B reaches 10 sigma");
  assert.equal(geometry.clamped, false);
  assert.equal(far.sweep.outerExcess, false);
  assert.equal(far.sweep.status, "usable");
  const farSignal = far.sweep.ringFarSignalCounts as number;
  const farThreshold = far.sweep.ringFarNullQ99Counts as number;
  assert.ok(farSignal < farThreshold, `ring B ${farSignal} vs ${farThreshold}`);
});

test("O-3.2b ring B detects a 5 percent halo at 8 sigma, and the same frames are usable without it", () => {
  // Gate pin (I-06): core sigma 12 px on a 512^2 frame, ROI 56 px half edge,
  // a broad Gaussian halo of width 8 sigma, SNR 50, 15 seeds. Ring B spans the
  // 1.2x window (134 px) out to 2.5x the ROI (280 px), unclamped.
  //
  // Measured detection curve over the four halo levels, 15 seeds each:
  //   0.5 % -> outer-signal-far  0/15, near 2/15, usable 13/15
  //   1.0 % -> outer-signal-far  0/15, near 2/15, usable 13/15
  //   2.0 % -> outer-signal-far  0/15, near 4/15, usable 11/15
  //   5.0 % -> outer-signal-far 14/15, near 8/15, usable  1/15
  // (stage M-01: the near column is the paired width residual now, not the raw
  // ring sum. Its two false alarms at 0.5 % are the same two seeds at every
  // faint level - noise, at the nominal 5 % level of the gate.)
  // The 0.5 and 1 percent rows are BELOW the per-frame detection limit and are
  // reported as such rather than tuned into range: at SNR 50 a halo that faint
  // is smaller than the ring's own noise integral. That is the honest limit of
  // per-frame halo detection, and the campaign-level gates are where such a
  // bias has to be caught.
  const side = 512;
  const centre = (side - 1) / 2;
  const sigma = 12;
  const amplitude = 1000;
  const sigmaB = amplitude / 50;
  const halfEdge = 56;
  const roi: BackgroundRect = { x0: 256 - halfEdge, y0: 256 - halfEdge, width: 2 * halfEdge, height: 2 * halfEdge };
  const seeds = Array.from({ length: 15 }, (_unused, index) => 20260907 + index * 7919);

  const broadHalo = (fraction: number): ((x: number, y: number) => number) => {
    const sigmaHalo = 8 * sigma;
    const corePower = 2 * Math.PI * sigma * sigma * amplitude;
    const haloAmplitude = (fraction * (corePower / (1 - fraction))) / (2 * Math.PI * sigmaHalo * sigmaHalo);
    return (x, y) => haloAmplitude * Math.exp(-((x - centre) ** 2 + (y - centre) ** 2) / (2 * sigmaHalo * sigmaHalo));
  };
  const scene = (fraction: number, seed: number): Float32Array => {
    const extra = broadHalo(fraction);
    const gauss = gaussStream(seed);
    const values = new Float32Array(side * side);
    for (let y = 0; y < side; y += 1) {
      for (let x = 0; x < side; x += 1) {
        const model = amplitude * Math.exp(-((x - centre) ** 2 + (y - centre) ** 2) / (2 * sigma * sigma));
        values[y * side + x] = model + extra(x, y) + sigmaB * gauss();
      }
    }
    return values;
  };
  const observeSide = (pixels: Float32Array, frameId: string) =>
    buildCausticFrameObservation({
      decoded: { pixels, width: side, height: side, dtype: "float32" },
      frameId,
      zMm: 0,
      calibration: CALIBRATION,
      mapping: MAPPING,
      radiometry: RADIOMETRY,
      background: { method: "none" },
      roi,
    });

  const curve = new Map<number, { far: number; near: number; usable: number }>();
  for (const fraction of [0.005, 0.01, 0.02, 0.05]) {
    let far = 0;
    let near = 0;
    let usable = 0;
    for (const [index, seed] of seeds.entries()) {
      const observation = observeSide(scene(fraction, seed), `halo-${fraction}-${index}`);
      if (observation.sweep.reasons.includes("outer-signal-far")) far += 1;
      if (observation.sweep.reasons.includes("outer-signal-near")) near += 1;
      if (observation.planeStatus === "usable") usable += 1;
    }
    curve.set(fraction, { far, near, usable });
  }

  // The gate pin: 5 percent is detected on at least 14 of 15 seeds.
  const strong = curve.get(0.05) as { far: number; near: number; usable: number };
  assert.ok(strong.far >= 14, `5 percent halo detected on ${strong.far}/15 seeds`);
  assert.ok(strong.usable <= 1, `5 percent halo still usable on ${strong.usable}/15 seeds`);
  // Detection is monotone in the halo power, and the two faint rows sit below
  // the limit - stated as a measurement, not as a target.
  assert.equal((curve.get(0.005) as { far: number }).far, 0);
  assert.equal((curve.get(0.01) as { far: number }).far, 0);
  assert.ok((curve.get(0.02) as { far: number }).far <= strong.far);
  // stage M-01 (release math cut): usable 15 -> 13 (two of the 15 noise realizations clear the 0.95 quantile of the paired width residual)
  assert.equal((curve.get(0.005) as { usable: number }).usable, 13);

  // FAIL-BEFORE: the same 5 percent frames, evaluated with ring B switched off
  // (a far-ring null no signal can clear). Every seed that only ring B caught
  // comes back `usable`, so without this gate the halo ships as a clean
  // measurement.
  let usableWithoutRingB = 0;
  let caughtOnlyByRingB = 0;
  for (const [index, seed] of seeds.entries()) {
    const pixels = scene(0.05, seed);
    const shipped = observeSide(pixels, `failbefore-${index}`);
    const corrected = { values: Float64Array.from(pixels), width: side, height: side };
    const expansions = buildSweepVariants(roi, side, side)
      .filter(
        (variant) =>
          variant.kind === "size" &&
          !variant.clamped &&
          (CAUSTIC_SWEEP_EXPANSION_FACTORS as readonly number[]).includes(variant.sizeFactor),
      )
      .map((variant) => ({ label: variant.label, sizeFactor: variant.sizeFactor, rect: variant.rect }));
    const frameNull = buildFrameNullModel({
      corrected,
      baseRect: roi,
      expansions,
      sigmaBCounts: shipped.noise.sigmaBCounts,
      scaleSource: shipped.noise.scaleSource as "mad" | "iqr",
      calibration: CALIBRATION,
      mapping: MAPPING,
      sigmaMinPx: shipped.resolution.sigmaMinorPx,
      // M-01: the near ring's paired window, as the observation passes it.
      pairedWindow: (causticRingGeometry(roi, side, side) as NonNullable<ReturnType<typeof causticRingGeometry>>).outer,
    });
    const withoutRingB = evaluateCausticSweep({
      corrected,
      baseRect: roi,
      calibration: CALIBRATION,
      mapping: MAPPING,
      roiSource: "user",
      coverageSigmaX: shipped.roi.coverageSigmaX,
      coverageSigmaY: shipped.roi.coverageSigmaY,
      clampedX: false,
      clampedY: false,
      frameNull,
      ringNull: {
        available: true,
        realizations: 64,
        seed: 0,
        sigmaBCounts: shipped.noise.sigmaBCounts,
        componentTauCounts: null,
        componentNullSkipped: false,
        ringNullQ99Counts: shipped.sweep.ringNullQ99Counts,
        ringPixelCount: 1,
        ringFarNullQ99Counts: Number.POSITIVE_INFINITY,
        ringFarPixelCount: 1,
      },
    });
    assert.equal(withoutRingB.reasons.includes("outer-signal-far"), false);
    if (withoutRingB.status === "usable") usableWithoutRingB += 1;
    if (shipped.sweep.reasons.includes("outer-signal-far") && !shipped.sweep.reasons.includes("outer-signal-near")) {
      caughtOnlyByRingB += 1;
      // The decisive statement: this frame is `review` only because of ring B.
      assert.equal(withoutRingB.status, "usable", `seed ${index} without ring B`);
    }
  }
  // stage M-01 (release math cut): >= 8 -> >= 6 (ring A, now decided by the paired width residual, also flags 8 of these 15 frames, so fewer are left to ring B alone)
  assert.ok(caughtOnlyByRingB >= 6, `ring B was the only detector on ${caughtOnlyByRingB}/15 seeds`);
  // stage M-01 (release math cut): >= 9 -> >= 7 (measured 7 of 15: ring A flags 8 of these frames on its own now)
  assert.ok(usableWithoutRingB >= 7, `usable without ring B on ${usableWithoutRingB}/15 seeds`);
  assert.ok(usableWithoutRingB > strong.usable, "ring B changes the verdict");
});

test("the sweep deltas are absolute in mm^2, so a zero C_xy baseline is still measured", () => {
  // The legacy aggregation in stability.ts normalises on |baseline| and skips a
  // metric whose baseline is zero. C_xy of an axis-parallel beam IS zero, so
  // that path is silent exactly where a mapping error would show. Here every
  // variant carries its own signed C_xy.
  // Noise-free and centred on a half-pixel, so C_xy is EXACTLY zero - which is
  // the case the legacy aggregation drops.
  const pixels = buildFrame(WIDTH, HEIGHT, 0, 55555, core);
  const roi = centredRect(4 * SIGMA);
  const observation = observe(pixels, roi, "axis-parallel");
  assert.ok(
    Math.abs(observation.lab.covXyMm2) < 1e-15 * observation.lab.covXxMm2,
    `C_xy ${observation.lab.covXyMm2}`,
  );

  // The legacy path, called unchanged, on a metric whose BASELINE is exactly
  // zero: it never reaches the sensitivity list at all, while the metric that
  // has a non-zero baseline does. That is the whole reason the caustic sweep
  // aggregates absolute deltas instead.
  const legacy = runRoiStabilitySweep(roi, WIDTH, HEIGHT, (rect) => ({
    covXx: rect.width,
    covXy: rect.width - roi.width,
  }));
  assert.notEqual(legacy.sensitivities, null);
  const legacyMetrics = (legacy.sensitivities as { metric: string }[]).map((entry) => entry.metric);
  assert.ok(legacyMetrics.includes("covXx"));
  assert.equal(legacyMetrics.includes("covXy"), false);

  const baseline = observation.sweep.variants.find((variant) => variant.label === sweepSizeLabel(1));
  assert.notEqual(baseline, undefined);
  assert.equal(typeof (baseline as { covXyMm2: number | null }).covXyMm2, "number");
  for (const variant of observation.sweep.variants) {
    assert.equal(typeof variant.covXyMm2, "number", `variant ${variant.label}`);
    assert.equal(typeof variant.signalCounts, "number");
    assert.equal(typeof variant.finiteCoverage, "number");
    // The legacy major/minor axes are carried as comparison values only.
    assert.equal(typeof variant.legacyD4SigmaMajorPx, "number");
  }
  // Nine variants: five size factors plus four shifts.
  assert.equal(observation.sweep.variants.length, 9);
});

test("a full-frame ROI can never be usable: there is no expansion to converge against", () => {
  const pixels = buildFrame(WIDTH, HEIGHT, AMPLITUDE / 50, 66666, core);
  const observation = buildCausticFrameObservation({
    decoded: { pixels, width: WIDTH, height: HEIGHT, dtype: "float32" },
    frameId: "full-frame",
    zMm: 0,
    calibration: CALIBRATION,
    mapping: MAPPING,
    radiometry: RADIOMETRY,
    background: { method: "none" },
  });
  assert.equal(observation.roi.source, "full-frame");
  assert.equal(observation.sweep.hadUnclampedExpansion, false);
  assert.notEqual(observation.sweep.status, "usable");
  assert.ok(observation.sweep.reasons.includes("full-frame-roi"));
  assert.ok(observation.sweep.reasons.includes("no-unclamped-expansion"));
  // A full frame has no ring either, so the outer-signal gate reports as
  // unavailable rather than passing by default.
  assert.equal(causticRingGeometry({ x0: 0, y0: 0, width: WIDTH, height: HEIGHT }, WIDTH, HEIGHT), null);
  assert.ok(observation.sweep.reasons.includes("ring-gate-unavailable"));
});

test("the ring geometry is the 1.2x window minus the ROI, and its signal is a plain integral", () => {
  const roi = centredRect(4 * SIGMA);
  const ring = causticRingGeometry(roi, WIDTH, HEIGHT);
  assert.notEqual(ring, null);
  const geometry = ring as NonNullable<typeof ring>;
  assert.deepStrictEqual(geometry.inner, roi);
  assert.ok(geometry.outer.width > roi.width);
  assert.ok(geometry.outer.height > roi.height);

  // A frame of ones integrates to exactly the ring pixel count.
  const ones = new Float64Array(WIDTH * HEIGHT).fill(1);
  const expected = geometry.outer.width * geometry.outer.height - roi.width * roi.height;
  assert.equal(ringSignalCounts({ values: ones, width: WIDTH }, geometry), expected);

  // I-06: ring B starts where ring A ends and reaches 2.5x the ROI.
  const farRing = causticFarRingGeometry(roi, WIDTH, HEIGHT);
  assert.notEqual(farRing, null);
  const far = farRing as NonNullable<typeof farRing>;
  assert.deepStrictEqual(far.inner, geometry.outer);
  assert.equal(far.outer.width, 2.5 * roi.width);
  assert.equal(far.outer.height, 2.5 * roi.height);
  assert.equal(far.clamped, false);
  const farExpected = far.outer.width * far.outer.height - far.inner.width * far.inner.height;
  assert.equal(ringSignalCounts({ values: ones, width: WIDTH }, far), farExpected);
  // The two rings are disjoint and together cover the ROI out to 2.5x.
  assert.equal(
    ringSignalCounts({ values: ones, width: WIDTH }, geometry) + farExpected,
    far.outer.width * far.outer.height - roi.width * roi.height,
  );

  // A ROI too large for 2.5x reports the clamp and keeps whatever ring is left;
  // the clamp is a lost detector, never a status reason.
  const wide = centredRect(50);
  const clamped = causticFarRingGeometry(wide, WIDTH, HEIGHT);
  assert.notEqual(clamped, null);
  assert.equal((clamped as NonNullable<typeof clamped>).clamped, true);
  // A full-frame ROI has no ring at all, near or far.
  assert.equal(causticFarRingGeometry({ x0: 0, y0: 0, width: WIDTH, height: HEIGHT }, WIDTH, HEIGHT), null);
});

test("a sweep without a noise model fails closed instead of passing by default", () => {
  const pixels = buildFrame(WIDTH, HEIGHT, AMPLITUDE / 50, 77777, core);
  const roi = centredRect(4 * SIGMA);
  const corrected = { values: Float64Array.from(pixels), width: WIDTH, height: HEIGHT };
  const coverage = coverageSigmaOf(roi, SIGMA, SIGMA, MAPPING);
  const report = evaluateCausticSweep({
    corrected,
    baseRect: roi,
    calibration: CALIBRATION,
    mapping: MAPPING,
    roiSource: "user",
    coverageSigmaX: coverage.coverageSigmaX,
    coverageSigmaY: coverage.coverageSigmaY,
    clampedX: false,
    clampedY: false,
    frameNull: buildFrameNullModel({
      corrected,
      baseRect: roi,
      sigmaBCounts: 20,
      scaleSource: "floor",
      calibration: CALIBRATION,
      mapping: MAPPING,
      sigmaMinPx: SIGMA,
    }),
    ringNull: null,
  });
  assert.equal(report.status, "review");
  assert.ok(report.reasons.includes("noise-model-unavailable"));
  assert.ok(report.reasons.includes("ring-gate-unavailable"));
  assert.deepStrictEqual(report.convergenceX, []);
});

// ===========================================================================
// Release math cut, lane B4: M-01 (paired near-ring width residual), C-B-05
// (an unavailable statistic is NaN, a measured 0 stays 0) and the ring
// sensitivity. Amendment v2 items 1 to 3.
// ===========================================================================

function isAvailableNumber(value: unknown): boolean {
  return typeof value === "number" && Number.isFinite(value);
}

function gaussianFrame(amplitude: number, sigmaB: number, seed: number, extra: (x: number, y: number) => number = () => 0): Float32Array {
  return buildFrame(WIDTH, HEIGHT, sigmaB, seed, (x, y) => amplitude * Math.exp(-((x - CENTRE) ** 2 + (y - CENTRE) ** 2) / (2 * SIGMA * SIGMA)) + extra(x, y));
}

function annulusAt(radiusSigma: number, fraction: number, widthPx: number): (x: number, y: number) => number {
  return annularHalo(radiusSigma, fraction, widthPx);
}

function cornerRects(fraction: number): BackgroundRect[] {
  const w = Math.round(fraction * WIDTH);
  const h = Math.round(fraction * HEIGHT);
  return [
    { x0: 0, y0: 0, width: w, height: h },
    { x0: WIDTH - w, y0: 0, width: w, height: h },
    { x0: 0, y0: HEIGHT - h, width: w, height: h },
    { x0: WIDTH - w, y0: HEIGHT - h, width: w, height: h },
  ];
}

const SWEEP_ROI_4SIGMA: BackgroundRect = { x0: 88, y0: 88, width: 64, height: 64 };

test("M-01 the expected profile width change is what a noise-free clean profile really does on the pixel grid", () => {
  // ROI 3.2 sigma wide-side: the wings between the base window and the 1.2x
  // window are a measurable fraction of the width. A noise-free Gaussian frame
  // shows the actual change; the model sees only the base window's moments.
  const frame = gaussianFrame(AMPLITUDE, 0, 1);
  const values = Float64Array.from(frame);
  const base = centredRect(26);
  const ring = causticRingGeometry(base, WIDTH, HEIGHT) as NonNullable<ReturnType<typeof causticRingGeometry>>;
  const view = { values, width: WIDTH, height: HEIGHT };
  const measure = (rect: BackgroundRect) => {
    const moments = computeRectMoments(view, rect);
    const lab = mapCovarianceToLab(
      {
        centroidXPx: moments.centroidXPx as number,
        centroidYPx: moments.centroidYPx as number,
        covXxPx2: moments.covXxPx2 as number,
        covYyPx2: moments.covYyPx2 as number,
        covXyPx2: moments.covXyPx2 as number,
      },
      CALIBRATION,
      MAPPING,
    );
    return { sx: 4 * lab.covXxMm2, sy: 4 * lab.covYyMm2 };
  };
  const actualX = measure(ring.outer).sx - measure(base).sx;
  const actualY = measure(ring.outer).sy - measure(base).sy;
  const expected = expectedProfileWidthChange({
    baseMoments: computeRectMoments(view, base),
    baseRect: base,
    outerRect: ring.outer,
    calibration: CALIBRATION,
    mapping: MAPPING,
  });
  assert.notEqual(expected, null);
  const model = expected as NonNullable<typeof expected>;
  assert.ok(Math.abs(actualX) > 1e-9 * measure(base).sx, "the wings change the width measurably");
  assert.ok(Math.abs(model.dxMm2 - actualX) <= 1e-4 * Math.abs(actualX), `x ${model.dxMm2} vs ${actualX}`);
  assert.ok(Math.abs(model.dyMm2 - actualY) <= 1e-4 * Math.abs(actualY), `y ${model.dyMm2} vs ${actualY}`);

  // Base moments that do not define a profile give no prediction.
  const line = { valid: true, centroidXPx: 5, centroidYPx: 5, covXxPx2: 4, covYyPx2: 4, covXyPx2: 4 } as unknown as ImageMoments;
  assert.equal(expectedProfileWidthChange({ baseMoments: line, baseRect: base, outerRect: ring.outer, calibration: CALIBRATION, mapping: MAPPING }), null);
  const invalid = { valid: false, centroidXPx: null, centroidYPx: null, covXxPx2: null, covYyPx2: null, covXyPx2: null } as unknown as ImageMoments;
  assert.equal(expectedProfileWidthChange({ baseMoments: invalid, baseRect: base, outerRect: ring.outer, calibration: CALIBRATION, mapping: MAPPING }), null);
});

test("M-01 a clean profile at rising signal is never an outer signal near, while the raw ring sum grows without bound", () => {
  // 3.5 sigma ROI (its own wings are real), fixed noise, signal x1 .. x1000.
  const roi = centredRect(28);
  const z: number[] = [];
  let rawAboveNoise = 0;
  for (const amplitude of [500, 5000, 50000, 500000]) {
    const observation = observe(gaussianFrame(amplitude, 20, 90210), roi, `clean-${amplitude}`);
    const sweep = observation.sweep;
    assert.equal(sweep.reasons.includes("outer-signal-near"), false, `amplitude ${amplitude}: ${sweep.reasons.join(",")}`);
    assert.equal(sweep.reasons.includes("ring-gate-unavailable"), false, `amplitude ${amplitude}`);
    assert.ok(isAvailableNumber(sweep.nearWidthResidualZ) && isAvailableNumber(sweep.nearWidthNullQ95Z), `amplitude ${amplitude}`);
    assert.ok((sweep.nearWidthResidualZ as number) < (sweep.nearWidthNullQ95Z as number), `amplitude ${amplitude}`);
    z.push(sweep.nearWidthResidualZ as number);
    // The pre-change rule (raw ring sum against the noise quantile) would have called it a signal.
    if (sweep.ringSignalCounts > sweep.ringNullQ99Counts) rawAboveNoise += 1;
  }
  assert.ok(rawAboveNoise >= 3, `the raw rule fires on ${rawAboveNoise}/4 of these clean frames`);
  // The residual does not move with the signal: the wings were subtracted, not tolerated.
  assert.ok(Math.max(...z) - Math.min(...z) < 0.05, `Z over four decades of signal: ${z.join(", ")}`);
});

test("M-01 a width-relevant near halo is detected, with and without a fitted background, also with an overlapping reference", () => {
  const overlapping: BackgroundRect[] = [
    { x0: 70, y0: 70, width: 20, height: 20 },
    { x0: 150, y0: 70, width: 20, height: 20 },
    { x0: 70, y0: 150, width: 20, height: 20 },
    { x0: 150, y0: 150, width: 20, height: 20 },
  ];
  const backgrounds: { name: string; background: Parameters<typeof buildCausticFrameObservation>[0]["background"] }[] = [
    { name: "none", background: { method: "none" } },
    { name: "robust-plane, 12 % corners", background: { method: "robust-plane", rects: cornerRects(0.12) } },
    { name: "robust-plane, reference overlapping the 1.2x window", background: { method: "robust-plane", rects: overlapping } },
  ];
  for (const item of backgrounds) {
    const build = (fraction: number) => {
      const pixels = gaussianFrame(AMPLITUDE, 20, 1357, fraction > 0 ? annulusAt(4.4, fraction, 3) : () => 0);
      return buildCausticFrameObservation({
        decoded: { pixels, width: WIDTH, height: HEIGHT, dtype: "float32" },
        frameId: `near-halo-${fraction}`,
        zMm: 0,
        calibration: CALIBRATION,
        mapping: MAPPING,
        radiometry: RADIOMETRY,
        background: item.background,
        roi: SWEEP_ROI_4SIGMA,
      });
    };
    // 2 percent of the power in a thin annulus at 4.4 sigma: inside ring A,
    // outside the ROI, and worth ~ 20 percent of the second moment.
    const halo = build(0.02);
    assert.ok(halo.sweep.reasons.includes("outer-signal-near"), `${item.name}: ${halo.sweep.reasons.join(",")}`);
    assert.equal(halo.sweep.outerExcess, true, item.name);
    assert.ok((halo.sweep.nearWidthResidualZ as number) > (halo.sweep.nearWidthNullQ95Z as number), item.name);
    // The same noise without the halo passes, and the test was available.
    const control = build(0);
    assert.equal(control.sweep.reasons.includes("outer-signal-near"), false, `${item.name} control`);
    assert.equal(control.sweep.reasons.includes("ring-gate-unavailable"), false, `${item.name} control`);
    // A 0.5 percent annulus is below what the widths can show; that is stated, not tuned.
    const faint = build(0.005);
    assert.equal(faint.sweep.reasons.includes("outer-signal-near"), false, `${item.name} faint`);
  }
});

test("M-01 without a usable inner reference the near-ring test is unavailable and the frame goes to review", () => {
  const roi = SWEEP_ROI_4SIGMA;
  const pixels = gaussianFrame(AMPLITUDE, 20, 4321);
  const corrected = { values: Float64Array.from(pixels), width: WIDTH, height: HEIGHT };
  const ring = causticRingGeometry(roi, WIDTH, HEIGHT) as NonNullable<ReturnType<typeof causticRingGeometry>>;
  const far = causticFarRingGeometry(roi, WIDTH, HEIGHT) as NonNullable<ReturnType<typeof causticFarRingGeometry>>;
  const expansions = buildSweepVariants(roi, WIDTH, HEIGHT)
    .filter((variant) => variant.kind === "size" && !variant.clamped && (CAUSTIC_SWEEP_EXPANSION_FACTORS as readonly number[]).includes(variant.sizeFactor))
    .map((variant) => ({ label: variant.label, sizeFactor: variant.sizeFactor, rect: variant.rect }));
  const ringNull = runRoiNullModel({
    width: WIDTH,
    height: HEIGHT,
    sigmaBCounts: 20,
    scaleSource: "mad",
    components: false,
    ring,
    ringFar: { outer: far.outer, inner: far.inner },
  });
  const evaluate = (pairedWindow: BackgroundRect | undefined) => {
    const frameNull = buildFrameNullModel({
      corrected,
      baseRect: roi,
      expansions,
      sigmaBCounts: 20,
      scaleSource: "mad",
      calibration: CALIBRATION,
      mapping: MAPPING,
      sigmaMinPx: SIGMA,
      pairedWindow,
    });
    return {
      frameNull,
      report: evaluateCausticSweep({
        corrected,
        baseRect: roi,
        calibration: CALIBRATION,
        mapping: MAPPING,
        roiSource: "user",
        coverageSigmaX: 4,
        coverageSigmaY: 4,
        clampedX: false,
        clampedY: false,
        frameNull,
        ringNull,
      }),
    };
  };

  const available = evaluate(ring.outer);
  assert.equal(available.frameNull.pairedNearRing?.available, true);
  assert.equal(available.report.reasons.includes("ring-gate-unavailable"), false);
  assert.ok(isAvailableNumber(available.report.nearWidthResidualZ));

  // No paired window asked for: the null cannot supply the paired quantile.
  const none = evaluate(undefined);
  assert.equal(none.frameNull.pairedNearRing, undefined);
  assert.ok(none.report.reasons.includes("ring-gate-unavailable"));
  assert.equal(none.report.status, "review");
  assert.ok(Number.isNaN(none.report.nearWidthResidualZ) && Number.isNaN(none.report.nearWidthNullQ95Z));
  assert.equal(none.report.outerExcess, none.report.reasons.includes("outer-signal-far"));
  // ... while the raw ring sum stays a diagnostic value.
  assert.ok(isAvailableNumber(none.report.ringSignalCounts));

  // A window outside the bounding box of the null's windows is refused, not clamped.
  const outside = evaluate({ x0: 40, y0: 40, width: 160, height: 160 });
  assert.equal(outside.frameNull.pairedNearRing?.available, false);
  assert.equal(outside.frameNull.pairedNearRing?.reason, "paired-window-outside-null-buffer");
  assert.ok(outside.report.reasons.includes("ring-gate-unavailable"));
  assert.equal(outside.report.status, "review");

  // A ROI whose 1.2x window is cut by the frame edge: same answer through the observation.
  const edgeFrame = buildFrame(WIDTH, HEIGHT, 20, 4321, (x, y) => AMPLITUDE * Math.exp(-((x - 32) ** 2 + (y - CENTRE) ** 2) / (2 * SIGMA * SIGMA)));
  const edge = observe(edgeFrame, { x0: 0, y0: 88, width: 64, height: 64 }, "edge");
  assert.ok(edge.sweep.reasons.includes("ring-gate-unavailable"), edge.sweep.reasons.join(","));
  assert.ok(Number.isNaN(edge.sweep.nearWidthResidualZ));
  assert.equal(edge.sweep.status, "review");
});

test("C-B-05 an unavailable ring statistic is NaN, a measured zero stays zero, the far-ring clamp is independent", () => {
  // No ring at all (full frame).
  const full = observe(gaussianFrame(AMPLITUDE, 20, 24), { x0: 0, y0: 0, width: WIDTH, height: HEIGHT }, "no-ring");
  for (const key of ["ringSignalCounts", "ringNullQ99Counts", "ringFarSignalCounts", "ringFarNullQ99Counts", "ringSensitivityNear", "ringSensitivityFar", "nearWidthResidualZ", "nearWidthNullQ95Z"] as const) {
    assert.ok(Number.isNaN(full.sweep[key] as number), `${key} is NaN, not ${full.sweep[key]}`);
  }
  assert.equal(full.sweep.ringFarClamped, false);

  // A measured zero stays zero: a frame of zeros integrates to exactly 0 in the
  // ring, and a null whose quantile is exactly 0 says 0.
  const roi = SWEEP_ROI_4SIGMA;
  const corrected = { values: new Float64Array(WIDTH * HEIGHT), width: WIDTH, height: HEIGHT };
  const ring = causticRingGeometry(roi, WIDTH, HEIGHT) as NonNullable<ReturnType<typeof causticRingGeometry>>;
  const far = causticFarRingGeometry(roi, WIDTH, HEIGHT) as NonNullable<ReturnType<typeof causticFarRingGeometry>>;
  const nullOf = (near: number | null, farQuantile: number | null): RoiNullModel => ({
    available: true,
    realizations: 64,
    seed: 0,
    sigmaBCounts: 20,
    componentTauCounts: null,
    componentNullSkipped: false,
    ringNullQ99Counts: near,
    ringPixelCount: 1,
    ringFarNullQ99Counts: farQuantile,
    ringFarPixelCount: 1,
  });
  const evaluate = (ringNull: RoiNullModel | null, baseRect: BackgroundRect = roi) =>
    evaluateCausticSweep({
      corrected,
      baseRect,
      calibration: CALIBRATION,
      mapping: MAPPING,
      roiSource: "user",
      coverageSigmaX: 4,
      coverageSigmaY: 4,
      clampedX: false,
      clampedY: false,
      frameNull: unavailableFrameNull(20, "mad", ["noise-model-unavailable"]),
      ringNull,
    });
  const zero = evaluate(nullOf(0, 0));
  assert.equal(zero.ringSignalCounts, 0);
  assert.equal(zero.ringNullQ99Counts, 0);
  assert.equal(zero.ringFarSignalCounts, 0);
  assert.equal(zero.ringFarNullQ99Counts, 0);
  // A missing quantile is not a quiet ring: NaN, next to a real signal of 0.
  const missingQuantile = evaluate(nullOf(null, null));
  assert.equal(missingQuantile.ringSignalCounts, 0);
  assert.ok(Number.isNaN(missingQuantile.ringNullQ99Counts));
  assert.ok(Number.isNaN(missingQuantile.ringFarNullQ99Counts));
  const noNull = evaluate(null);
  assert.ok(Number.isNaN(noNull.ringNullQ99Counts) && Number.isNaN(noNull.ringFarNullQ99Counts));
  // One quantile present, the other missing: each is reported as it is.
  const mixed = evaluate(nullOf(7, null));
  assert.equal(mixed.ringNullQ99Counts, 7);
  assert.ok(Number.isNaN(mixed.ringFarNullQ99Counts));

  // ringFarClamped is independent of availability.
  const wide = centredRect(50);
  const clampedFar = causticFarRingGeometry(wide, WIDTH, HEIGHT) as NonNullable<ReturnType<typeof causticFarRingGeometry>>;
  assert.equal(clampedFar.clamped, true);
  assert.equal(evaluate(nullOf(1, 1), wide).ringFarClamped, true);
  assert.equal(evaluate(null, wide).ringFarClamped, true);
  assert.equal(evaluate(nullOf(1, 1)).ringFarClamped, false);
  void ring;
  void far;
});

test("C-B-05 a blocked frame, its fingerprint and its JSON archive carry the same availability", () => {
  const saturated = new Uint16Array(WIDTH * HEIGHT).fill(65535);
  const blocked = buildCausticFrameObservation({
    decoded: { pixels: saturated, width: WIDTH, height: HEIGHT, dtype: "uint16" },
    frameId: "saturated",
    zMm: 0,
    calibration: CALIBRATION,
    mapping: MAPPING,
    radiometry: RADIOMETRY,
    background: { method: "none" },
    roi: SWEEP_ROI_4SIGMA,
  });
  assert.equal(blocked.planeStatus, "blocked");
  const keys = ["ringSignalCounts", "ringNullQ99Counts", "ringFarSignalCounts", "ringFarNullQ99Counts", "ringSensitivityNear", "ringSensitivityFar", "nearWidthResidualZ", "nearWidthNullQ95Z"] as const;
  for (const key of keys) assert.ok(Number.isNaN(blocked.sweep[key] as number), key);
  assert.equal(blocked.sweep.ringFarClamped, false);

  // JSON has no NaN: the archived value is null, and "unavailable" reads the same both ways.
  const archived = JSON.parse(JSON.stringify(blocked)) as typeof blocked;
  for (const key of keys) {
    assert.equal((archived.sweep as Record<string, unknown>)[key], null, key);
    assert.equal(isAvailableNumber((archived.sweep as Record<string, unknown>)[key]), isAvailableNumber(blocked.sweep[key]), key);
  }
  assert.equal(archived.fingerprint, blocked.fingerprint);
  // The fingerprint separates an unavailable statistic from a measured zero.
  assert.notEqual(fingerprintOf({ sweep: { ringNullQ99Counts: Number.NaN } }), fingerprintOf({ sweep: { ringNullQ99Counts: 0 } }));
  const { fingerprint: _fingerprint, override: _override, ...body } = blocked;
  assert.equal(causticObservationFingerprint(body), blocked.fingerprint);
  const asZero = { ...body, sweep: { ...body.sweep, ringNullQ99Counts: 0 } };
  assert.notEqual(causticObservationFingerprint(asZero), blocked.fingerprint);
});

test("ring sensitivity: missing threshold and a non-positive ROI signal give NaN and the unavailability reason", () => {
  const roi = SWEEP_ROI_4SIGMA;
  const evaluate = (values: Float64Array, ringNull: RoiNullModel | null) =>
    evaluateCausticSweep({
      corrected: { values, width: WIDTH, height: HEIGHT },
      baseRect: roi,
      calibration: CALIBRATION,
      mapping: MAPPING,
      roiSource: "user",
      coverageSigmaX: 4,
      coverageSigmaY: 4,
      clampedX: false,
      clampedY: false,
      frameNull: unavailableFrameNull(20, "mad", ["noise-model-unavailable"]),
      ringNull,
    });
  const quantiles: RoiNullModel = {
    available: true,
    realizations: 64,
    seed: 0,
    sigmaBCounts: 20,
    componentTauCounts: null,
    componentNullSkipped: false,
    ringNullQ99Counts: 500,
    ringPixelCount: 1,
    ringFarNullQ99Counts: 5000,
    ringFarPixelCount: 1,
  };
  // Positive ROI signal: L = q99 / S_ROI exactly.
  const positive = new Float64Array(WIDTH * HEIGHT).fill(1);
  const good = evaluate(positive, quantiles);
  assert.equal(good.ringSensitivityNear, 500 / (roi.width * roi.height));
  assert.equal(good.ringSensitivityFar, 5000 / (roi.width * roi.height));
  // A ROI whose signal sum is not positive: no ring can be stated in units of it.
  const negative = new Float64Array(WIDTH * HEIGHT).fill(-1);
  const bad = evaluate(negative, quantiles);
  assert.ok(Number.isNaN(bad.ringSensitivityNear) && Number.isNaN(bad.ringSensitivityFar));
  assert.ok(bad.reasons.includes("ring-gate-unavailable"));
  assert.equal(bad.reasons.includes("far-ring-sensitivity-low"), false);
  // A missing threshold: NaN, and no sensitivity reason from a number that is not there.
  const missing = evaluate(positive, null);
  assert.ok(Number.isNaN(missing.ringSensitivityNear) && Number.isNaN(missing.ringSensitivityFar));
  assert.equal(missing.reasons.includes("far-ring-sensitivity-low"), false);
  assert.ok(missing.reasons.includes("ring-gate-unavailable"));
  // A negative quantile is clipped to zero, never a negative sensitivity.
  const clipped = evaluate(positive, { ...quantiles, ringNullQ99Counts: -3, ringFarNullQ99Counts: -3 });
  assert.equal(clipped.ringSensitivityNear, 0);
  assert.equal(clipped.ringSensitivityFar, 0);
});

test("ring sensitivity: the reason and the number enter the fingerprint and reach group and campaign as review", () => {
  const pixels = haloRoiScene();
  const observation = buildCausticFrameObservation({
    decoded: { pixels, width: 240, height: 200, dtype: "float32" },
    frameId: "low-sensitivity",
    zMm: 0,
    calibration: CALIBRATION,
    mapping: MAPPING,
    radiometry: RADIOMETRY,
    background: { method: "robust-plane", rects: [
      { x0: 0, y0: 0, width: 29, height: 24 },
      { x0: 211, y0: 0, width: 29, height: 24 },
      { x0: 0, y0: 176, width: 29, height: 24 },
      { x0: 211, y0: 176, width: 29, height: 24 },
    ] },
    roi: "auto",
  });
  assert.equal(observation.planeStatus, "review");
  assert.ok(observation.planeReasons.includes("far-ring-sensitivity-low"));
  assert.ok(observation.warnings.some((entry) => entry.code === "CAUSTIC_RING_SENSITIVITY_LOW" && entry.severity === "warning"));

  // Reason and number are part of the fingerprinted body.
  const { fingerprint, override: _override, ...body } = observation;
  assert.equal(causticObservationFingerprint(body), fingerprint);
  assert.notEqual(causticObservationFingerprint({ ...body, planeReasons: body.planeReasons.filter((reason) => reason !== "far-ring-sensitivity-low") }), fingerprint);
  assert.notEqual(causticObservationFingerprint({ ...body, sweep: { ...body.sweep, ringSensitivityFar: (body.sweep.ringSensitivityFar as number) * 1.5 } }), fingerprint);

  // Group and campaign: review, not blocked, and the frame stays in.
  const group = aggregateCausticPlaneGroup({ groupId: "g-low", zMm: 0, weighting: "equal", frames: [observation] });
  assert.equal(group.planeStatus, "review");
  assert.ok(group.planeReasons.includes("far-ring-sensitivity-low"));
  assert.deepStrictEqual(group.includedFrameIds, ["low-sensitivity"]);
  const clean = buildCausticFrameObservation({
    decoded: { pixels: gaussianFrame(AMPLITUDE, 20, 777), width: WIDTH, height: HEIGHT, dtype: "float32" },
    frameId: "clean",
    zMm: 1,
    calibration: CALIBRATION,
    mapping: MAPPING,
    radiometry: RADIOMETRY,
    background: { method: "none" },
    roi: SWEEP_ROI_4SIGMA,
  });
  const cleanGroup = aggregateCausticPlaneGroup({ groupId: "g-clean", zMm: 1, weighting: "equal", frames: [clean] });
  assert.equal(campaignPlaneStatus([cleanGroup, group]), "review");
  assert.equal(campaignPlaneStatus([cleanGroup]), cleanGroup.planeStatus);
});

function haloRoiScene(): Float32Array {
  // The O-3.1c scene (5 percent lobe at 6 sigma, 240 x 200, sigma_B 50, seed 3333).
  const gauss = gaussStream(3333);
  const values = new Float32Array(240 * 200);
  for (let y = 0; y < 200; y += 1) {
    for (let x = 0; x < 240; x += 1) {
      values[y * 240 + x] =
        AMPLITUDE * Math.exp(-((x - 120) ** 2 + (y - 100) ** 2) / (2 * SIGMA * SIGMA)) +
        0.05 * AMPLITUDE * Math.exp(-((x - (120 + 6 * SIGMA)) ** 2 + (y - 100) ** 2) / (2 * SIGMA * SIGMA)) +
        50 * gauss();
    }
  }
  return values;
}

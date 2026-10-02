import assert from "node:assert/strict";
import test from "node:test";

import { mulberry32, uniformOpen01 } from "../../packages/core/src/prng.ts";
import type {
  CausticFrameObservation,
  CausticOverride,
  LabAxisMapping,
  RadiometryDescriptor,
} from "../../packages/caustic/src/contracts.ts";
import { analyzeImage } from "../../packages/image/src/analyze.ts";
import { applyBackground, estimateBackgroundNoise, type BackgroundRect } from "../../packages/image/src/background.ts";
import { buildCausticFrameObservation, causticObservationFingerprint, causticWarningForReason } from "../../packages/image/src/caustic.ts";
import type { ImageCalibration } from "../../packages/image/src/contracts.ts";
import { observationFingerprint } from "../../packages/caustic/src/fingerprint.ts";
import { srgbEncode } from "../../packages/image/src/radiometry.ts";

// Pack-1-Plan v6 sections 3.3 and 7.4: the observation contract, the status
// derivation, the fingerprint, `covariance-degenerate`, the stage-B comparison
// and O-3.3 (a blocked plane stays listed WITH its reason).

const MAPPING: LabAxisMapping = {
  swapXY: false,
  flipX: false,
  flipY: true,
  offsetXmm: 0,
  offsetYmm: 0,
  confirmed: true,
};

const LINEAR: RadiometryDescriptor = {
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

const WIDTH = 240;
const HEIGHT = 240;
const CENTRE = 119.5;
const SIGMA = 8;
const AMPLITUDE = 1000;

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

function beamFrame(sigmaB: number, seed: number, model?: (x: number, y: number) => number): Float32Array {
  const gauss = sigmaB > 0 ? gaussStream(seed) : () => 0;
  const values = new Float32Array(WIDTH * HEIGHT);
  const shape =
    model ??
    ((x: number, y: number) => AMPLITUDE * Math.exp(-((x - CENTRE) ** 2 + (y - CENTRE) ** 2) / (2 * SIGMA * SIGMA)));
  for (let y = 0; y < HEIGHT; y += 1) {
    for (let x = 0; x < WIDTH; x += 1) values[y * WIDTH + x] = shape(x, y) + sigmaB * gauss();
  }
  return values;
}

const ROI: BackgroundRect = { x0: 120 - 5 * SIGMA, y0: 120 - 5 * SIGMA, width: 10 * SIGMA, height: 10 * SIGMA };

function observe(
  overrides: Partial<Parameters<typeof buildCausticFrameObservation>[0]> = {},
  pixels: Float32Array = beamFrame(AMPLITUDE / 50, 20260905),
): CausticFrameObservation {
  return buildCausticFrameObservation({
    decoded: { pixels, width: WIDTH, height: HEIGHT, dtype: "float32" },
    frameId: "frame-0",
    zMm: 12.5,
    calibration: CALIBRATION,
    mapping: MAPPING,
    radiometry: LINEAR,
    background: { method: "none" },
    roi: ROI,
    ...overrides,
  });
}

test("a clean frame produces a complete, usable observation", () => {
  const observation = observe();
  assert.equal(observation.schemaVersion, "1");
  assert.equal(observation.frameId, "frame-0");
  assert.equal(observation.zMm, 12.5);
  assert.equal(observation.widthPx, WIDTH);
  assert.equal(observation.heightPx, HEIGHT);
  assert.equal(observation.dtype, "float32");
  assert.equal(observation.planeStatus, "usable");
  assert.deepStrictEqual(observation.planeReasons, []);
  assert.deepStrictEqual(observation.warnings, []);
  assert.equal(observation.lab.frame, "beamline-xy");

  // Widths follow the second-moment definitions, never a fit.
  assert.ok(Math.abs(observation.widths.wxMm - 2 * Math.sqrt(observation.lab.covXxMm2)) < 1e-15);
  assert.ok(Math.abs(observation.widths.sxMm2 - 4 * observation.lab.covXxMm2) < 1e-18);
  assert.ok(Math.abs(observation.widths.d4SigmaXmm - 2 * observation.widths.wxMm) < 1e-15);
  // A sigma 8 px beam on a 3.45 um pitch.
  assert.ok(Math.abs(observation.resolution.sigmaPxX - SIGMA) / SIGMA < 0.02, `${observation.resolution.sigmaPxX}`);

  // The noise model ran, is deterministic and names its own provenance.
  assert.equal(observation.noise.available, true);
  assert.equal(observation.noise.prng, "mulberry32-v1");
  assert.equal(observation.noise.mcRealizations, 64);
  assert.equal(observation.noise.decimationFactor, 1);
  assert.equal(observation.noise.scaleSource === "mad" || observation.noise.scaleSource === "iqr", true);
  assert.ok(observation.noise.centroidErrorCovMm2.every((value) => Number.isFinite(value)));
  assert.ok(observation.noise.covBiasMm2.every((value) => Number.isFinite(value)));
  assert.ok(observation.noise.sVarianceMm4X > 0);

  // Signal statistics come from the ROI, not the frame.
  assert.equal(observation.signal.finiteFraction, 1);
  assert.ok(observation.signal.sumCounts > 0);
  assert.ok(observation.signal.negativeFraction > 0 && observation.signal.negativeFraction < 0.5);

  // I-06: both rings are reported, with the far ring's clamp state.
  assert.equal(typeof observation.sweep.ringSignalCounts, "number");
  assert.equal(typeof observation.sweep.ringFarSignalCounts, "number");
  assert.equal(typeof observation.sweep.ringFarNullQ99Counts, "number");
  assert.equal(observation.sweep.ringFarClamped, false);
  assert.equal(observation.sweep.outerExcess, false);

  // No comparison block unless it was asked for.
  assert.equal(observation.comparison, undefined);
  assert.equal(observation.override, undefined);
});

test("the fingerprint is deterministic, covers the content and excludes override and itself", () => {
  const first = observe();
  const second = observe();
  assert.equal(first.fingerprint, second.fingerprint);
  assert.equal(first.fingerprint.length, 64);
  assert.match(first.fingerprint, /^[0-9a-f]{64}$/);

  // It matches the shared caustic canonical fingerprint (not insertion-order JSON).
  const { fingerprint, override, ...rest } = first;
  assert.equal(override, undefined);
  assert.equal(fingerprint, causticObservationFingerprint(rest));
  assert.equal(fingerprint, observationFingerprint(first));

  // Any content change moves it.
  const movedZ = observe({ zMm: 12.6 });
  assert.notEqual(movedZ.fingerprint, first.fingerprint);
  const movedMapping = observe({ mapping: { ...MAPPING, flipX: true } });
  assert.notEqual(movedMapping.fingerprint, first.fingerprint);

  // Attaching an override does NOT move it - which is what lets applyOverride
  // in packages/caustic check an override against the observation it was taken
  // on. The plane status is left to that function; this entry only carries the
  // record.
  const record: CausticOverride = {
    from: "blocked",
    to: "review",
    reason: "operator confirmed the frame by hand",
    at: "2026-09-05T10:00:00.000Z",
    fingerprint: first.fingerprint,
  };
  const withOverride = observe({ override: record });
  assert.equal(withOverride.fingerprint, first.fingerprint);
  assert.deepStrictEqual(withOverride.override, record);
  assert.equal(withOverride.planeStatus, first.planeStatus);
});

test("covariance-degenerate blocks a frame the analyzer still calls valid", () => {
  // A one-pixel-wide horizontal line: the pixel covariance is exactly
  // line-degenerate, which moments.ts accepts (lambda_min == 0 is contractual
  // there), but the caustic needs BOTH laboratory widths to exist.
  const line = new Float32Array(WIDTH * HEIGHT);
  for (let x = 100; x < 140; x += 1) line[120 * WIDTH + x] = 1000;
  const roi: BackgroundRect = { x0: 90, y0: 110, width: 60, height: 20 };

  const observation = observe({ roi, background: { method: "none" } }, line);
  assert.ok(observation.planeReasons.includes("covariance-degenerate"));
  assert.equal(observation.planeStatus, "blocked");

  // The analyzer's own predicate on the same pixels stays `valid`: this is a
  // difference in CONTRACT, not a disagreement about the data.
  const stageA = analyzeImage({
    pixels: line,
    width: WIDTH,
    height: HEIGHT,
    dtype: "float32",
    calibration: CALIBRATION,
    background: { method: "none" },
    roi,
  });
  assert.equal(stageA.momentsRoiDiagnostic.moments.valid, true);
  assert.equal(stageA.momentsRoiDiagnostic.moments.lambdaMinorPx2, 0);
});

test("the status axes each name their own reason", () => {
  const pixels = beamFrame(AMPLITUDE / 50, 20260905);

  // Radiometry: an unconfirmed frame is review, a declared display encoding
  // that was not inverted is blocked.
  const unknownRadiometry = observe({
    radiometry: { ...LINEAR, status: "unknown", detectorLinearityConfirmed: false, flatFieldStatus: "unknown" },
  }, pixels);
  assert.equal(unknownRadiometry.planeStatus, "review");
  assert.ok(unknownRadiometry.planeReasons.includes("radiometry-unknown"));
  assert.ok(unknownRadiometry.planeReasons.includes("flat-field-unknown"));
  assert.ok(unknownRadiometry.warnings.some((entry) => entry.code === "CAUSTIC_RADIOMETRY_UNKNOWN"));

  const icc = observe({
    radiometry: { ...LINEAR, status: "nonlinear-display", iccPresent: true, source: "container" },
  }, pixels);
  assert.equal(icc.planeStatus, "blocked");
  assert.ok(icc.planeReasons.includes("radiometry-icc-not-invertible"));
  assert.ok(icc.warnings.some((entry) => entry.code === "CAUSTIC_RADIOMETRY_NONLINEAR"));

  // A container/user conflict blocks rather than picking a winner.
  const conflict = observe({ radiometryConflict: true }, pixels);
  assert.equal(conflict.planeStatus, "blocked");
  assert.ok(conflict.planeReasons.includes("radiometry-conflict"));

  // Mapping: an unconfirmed axis mapping is review, never blocked.
  const unconfirmed = observe({ mapping: { ...MAPPING, confirmed: false } }, pixels);
  assert.equal(unconfirmed.planeStatus, "review");
  assert.deepStrictEqual(unconfirmed.planeReasons, ["mapping-unconfirmed"]);
  assert.ok(unconfirmed.warnings.some((entry) => entry.code === "CAUSTIC_MAPPING_UNCONFIRMED"));

  // Every warning carries the frame it speaks about.
  for (const entry of [...unknownRadiometry.warnings, ...icc.warnings, ...unconfirmed.warnings]) {
    assert.equal(entry.frameId, "frame-0");
    assert.equal(entry.zMm, 12.5);
  }
});

test("false-colour risk blocks without user linear radiometry and reviews with it", () => {
  const pixels = beamFrame(AMPLITUDE / 50, 20260905);
  const rgbDecoded = { pixels, width: WIDTH, height: HEIGHT, dtype: "float32" as const, falseColorRisk: true };

  const clean = observe({ decoded: { pixels, width: WIDTH, height: HEIGHT, dtype: "float32" } }, pixels);
  assert.equal(clean.planeStatus, "usable");
  assert.deepStrictEqual(clean.planeReasons, []);

  const userLinear = observe({
    radiometry: { ...LINEAR, source: "user", status: "linear" },
    decoded: rgbDecoded,
  }, pixels);
  assert.equal(userLinear.planeStatus, "review");
  assert.ok(userLinear.planeReasons.includes("radiometry-false-color"));

  const undeclared = observe({
    radiometry: { ...LINEAR, source: "container", status: "unknown", detectorLinearityConfirmed: false },
    decoded: rgbDecoded,
  }, pixels);
  assert.equal(undeclared.planeStatus, "blocked");
  assert.ok(undeclared.planeReasons.includes("radiometry-false-color"));
});

/** A 1024² uint16 beam that is NOT blocked, so the null model actually runs. */
function unblockedFrame1024(size: number): Uint16Array {
  const gauss = gaussStream(20260906);
  const centre = (size - 1) / 2;
  const sigma = 40;
  const pixels = new Uint16Array(size * size);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const value =
        20000 * Math.exp(-((x - centre) ** 2 + (y - centre) ** 2) / (2 * sigma * sigma)) + 200 + 40 * gauss();
      pixels[y * size + x] = Math.max(0, Math.min(60000, Math.round(value)));
    }
  }
  return pixels;
}

/** Fastest of three warm runs. */
function minOfThree(run: () => void, warmups = 5): number {
  for (let i = 0; i < warmups; i += 1) run();
  const samples: number[] = [];
  for (let i = 0; i < 3; i += 1) {
    const started = performance.now();
    run();
    samples.push(performance.now() - started);
  }
  return Math.min(...samples);
}

test("I-28: a blocked frame skips the null model - structurally and in runtime", () => {
  const size = 1024;
  const saturated = new Uint16Array(size * size);
  saturated.fill(65535);
  const common = {
    zMm: 0,
    calibration: CALIBRATION,
    mapping: MAPPING,
    radiometry: { ...LINEAR, bitDepth: 16 },
    background: { method: "none" as const },
    roi: "auto" as const,
  };
  const blockedInput = {
    ...common,
    decoded: { pixels: saturated, width: size, height: size, dtype: "uint16" as const },
    frameId: "blocked-saturated",
  };
  const runningInput = {
    ...common,
    decoded: { pixels: unblockedFrame1024(size), width: size, height: size, dtype: "uint16" as const },
    frameId: "null-model-runs",
  };

  const referenceReasons = [
    "coverage-below-3sigma",
    "full-frame-roi",
    "no-unclamped-expansion",
    "noise-model-unavailable",
    "ring-gate-unavailable",
    "roi-auto-fallback",
    "saturated",
  ];
  const blocked = buildCausticFrameObservation(blockedInput);
  assert.equal(blocked.planeStatus, "blocked");
  assert.deepEqual([...blocked.planeReasons].sort(), referenceReasons);

  // STRUCTURE: the null model did not run. `available: false` alone would also
  // hold for a null model that ran and failed, so the draw counters carry the
  // claim - `unavailableFrameNull` is the only thing that produces zero
  // realizations together with an undefined width scatter.
  assert.equal(blocked.noise.available, false);
  assert.equal(blocked.noise.mcRealizations, 0, "no Monte-Carlo realization may have been drawn");
  assert.equal(blocked.noise.decimationFactor, 1);
  assert.ok(Number.isNaN(blocked.noise.widthScatterPercentX));
  assert.ok(Number.isNaN(blocked.noise.widthScatterPercentY));
  assert.deepEqual(blocked.noise.centroidErrorCovMm2, [0, 0, 0]);
  assert.deepEqual(blocked.noise.covBiasMm2, [0, 0, 0]);
  // The sweep did not run either: no convergence step was evaluated.
  assert.deepEqual(blocked.sweep.convergenceX, []);
  assert.deepEqual(blocked.sweep.convergenceY, []);
  assert.deepEqual(blocked.sweep.variants, []);

  // CONTROL: the same 1024² geometry with a frame that is not blocked really
  // does run the null model, so the comparison below is against work done and
  // not against a second fail-fast path.
  const running = buildCausticFrameObservation(runningInput);
  assert.equal(running.noise.available, true, "the control frame must run the null model");
  assert.ok(running.noise.mcRealizations > 0);

  // RUNTIME, relative instead of an absolute wall-clock number: skipping the
  // null model has to be at least twice as fast as running it, on this host,
  // in this process. The old 750 ms threshold sat above a ~235 ms status quo
  // and could not fail (F-16).
  const blockedMs = minOfThree(() => void buildCausticFrameObservation(blockedInput));
  // One warm-up is enough for a second-scale workload and keeps the suite short.
  const runningMs = minOfThree(() => void buildCausticFrameObservation(runningInput), 1);
  console.log(
    `I-28: blocked ${blockedMs.toFixed(1)} ms vs null model ${runningMs.toFixed(1)} ms (ratio ${(blockedMs / runningMs).toFixed(2)})`,
  );
  assert.ok(
    blockedMs <= 0.5 * runningMs,
    `blocked frame ${blockedMs.toFixed(1)} ms must stay at or below half of ${runningMs.toFixed(1)} ms`,
  );
});

test("O-3.3 a blocked frame stays listed and carries its reason", () => {
  // Saturation: an existing diagnostic, on the caustic path a blocking one.
  const saturated = new Float32Array(WIDTH * HEIGHT);
  for (let y = 0; y < HEIGHT; y += 1) {
    for (let x = 0; x < WIDTH; x += 1) {
      const value = 300 * Math.exp(-((x - CENTRE) ** 2 + (y - CENTRE) ** 2) / (2 * SIGMA * SIGMA));
      saturated[y * WIDTH + x] = Math.min(255, value);
    }
  }
  const observation = buildCausticFrameObservation({
    decoded: { pixels: Uint8Array.from(saturated), width: WIDTH, height: HEIGHT, dtype: "uint8" },
    frameId: "blocked-plane",
    zMm: 42,
    calibration: CALIBRATION,
    mapping: MAPPING,
    radiometry: { ...LINEAR, bitDepth: 8 },
    background: { method: "none" },
    roi: ROI,
  });
  assert.equal(observation.planeStatus, "blocked");
  assert.ok(observation.planeReasons.includes("saturated"));
  assert.equal(observation.diagnostics.saturated, true);
  // The observation is COMPLETE: the numbers are still there, so the frame can
  // be listed with its reason instead of vanishing from the campaign.
  assert.ok(Number.isFinite(observation.lab.covXxMm2));
  assert.ok(Number.isFinite(observation.widths.wxMm));
  assert.equal(observation.frameId, "blocked-plane");
  assert.equal(observation.zMm, 42);
  // And it says so out loud, once, with every reason it collected.
  const excluded = observation.warnings.filter((entry) => entry.code === "CAUSTIC_PLANE_EXCLUDED");
  assert.equal(excluded.length, 1);
  assert.equal(excluded[0].severity, "error");
  assert.ok(excluded[0].message.includes("saturated"));
  assert.equal(excluded[0].frameId, "blocked-plane");
});

test("the stage-B comparison is opt-in and never feeds the caustic numbers", () => {
  const pixels = beamFrame(AMPLITUDE / 50, 314159);
  const without = observe({ comparison: "none" }, pixels);
  assert.equal(without.comparison, undefined);

  const withComparison = observe({ comparison: "stage-b" }, pixels);
  assert.notEqual(withComparison.comparison, undefined);
  const comparison = withComparison.comparison as NonNullable<typeof withComparison.comparison>;
  assert.equal(typeof comparison.fitGauss2dConverged, "boolean");
  assert.ok(comparison.stageBD4SigmaMajorUm === null || comparison.stageBD4SigmaMajorUm > 0);

  // Everything the caustic path releases is bit-identical with and without the
  // comparison: the stage-B numbers are carried, never consumed.
  assert.deepStrictEqual(withComparison.lab, without.lab);
  assert.deepStrictEqual(withComparison.widths, without.widths);
  assert.deepStrictEqual(withComparison.noise, without.noise);
  assert.deepStrictEqual(withComparison.sweep, without.sweep);
  assert.equal(withComparison.planeStatus, without.planeStatus);
  assert.deepStrictEqual(withComparison.planeReasons, without.planeReasons);
  // The comparison IS part of the fingerprint, because it is part of the
  // recorded observation.
  assert.notEqual(withComparison.fingerprint, without.fingerprint);
});

test("a display-encoded frame is linearized before anything else reads it", () => {
  // The same beam, stored sRGB-encoded on a [0, 1] float scale. Linearizing it
  // must recover the underlying widths; NOT linearizing it must not.
  const peak = 1;
  const encoded = new Float32Array(WIDTH * HEIGHT);
  const linear = new Float32Array(WIDTH * HEIGHT);
  for (let y = 0; y < HEIGHT; y += 1) {
    for (let x = 0; x < WIDTH; x += 1) {
      const value = peak * Math.exp(-((x - CENTRE) ** 2 + (y - CENTRE) ** 2) / (2 * SIGMA * SIGMA));
      linear[y * WIDTH + x] = value;
      encoded[y * WIDTH + x] = srgbEncode(value);
    }
  }
  const srgb: RadiometryDescriptor = {
    ...LINEAR,
    status: "nonlinear-display",
    transferFunction: "srgb",
    source: "container",
    detectorLinearityConfirmed: false,
  };
  const linearized = observe({ radiometry: srgb }, encoded);
  const reference = observe({}, linear);
  assert.equal(linearized.radiometry.status, "linearized");
  assert.ok(
    Math.abs(linearized.widths.wxMm / reference.widths.wxMm - 1) < 1e-6,
    `${linearized.widths.wxMm} vs ${reference.widths.wxMm}`,
  );

  // Without the inversion the same frame reads far too wide - the error the
  // linearization exists to remove.
  const notLinearized = observe({ radiometry: { ...LINEAR, status: "unknown", detectorLinearityConfirmed: false } }, encoded);
  assert.ok(
    notLinearized.widths.wxMm / reference.widths.wxMm > 1.2,
    `${notLinearized.widths.wxMm} vs ${reference.widths.wxMm}`,
  );
});

test("a background reference that touches the beam blocks the frame", () => {
  const pixels = beamFrame(AMPLITUDE / 50, 271828);
  // Reference rectangles in the corners: far from a central beam.
  const clear = observe({ background: { method: "rect-median", rects: [{ x0: 0, y0: 0, width: 24, height: 24 }] } }, pixels);
  assert.equal(clear.diagnostics.beamInBackgroundReference, false);

  // A reference rectangle whose corner clips the beam's 4-sigma ellipse. The
  // rectangle is mostly empty, so its median is still near zero and the frame
  // stays measurable - which is exactly the case that would otherwise go
  // unnoticed.
  const overlapping = observe(
    { background: { method: "rect-median", rects: [{ x0: 126, y0: 126, width: 40, height: 40 }] } },
    pixels,
  );
  assert.equal(overlapping.diagnostics.beamInBackgroundReference, true);
  assert.ok(overlapping.planeReasons.includes("beam-in-background-reference"));
  assert.equal(overlapping.planeStatus, "blocked");
});

test("the observation is a plain, serializable record", () => {
  const observation = observe();
  const roundTrip = JSON.parse(JSON.stringify(observation)) as CausticFrameObservation;
  assert.equal(roundTrip.fingerprint, observation.fingerprint);
  assert.equal(roundTrip.planeStatus, observation.planeStatus);
  assert.equal(roundTrip.sweep.variants.length, observation.sweep.variants.length);
  assert.deepStrictEqual(roundTrip.roi, observation.roi);
  // No typed arrays and no functions leak into the record.
  assert.equal(JSON.stringify(observation).includes("Float64Array"), false);
});

// M-03 (release math cut): the caustic observation takes the same sigma_B
// deflation correction as the analyzer when the robust plane and the sigma
// reference use the same pixels.
const M03_CORNERS: BackgroundRect[] = [
  { x0: 0, y0: 0, width: 3, height: 3 },
  { x0: WIDTH - 3, y0: 0, width: 3, height: 3 },
  { x0: 0, y0: HEIGHT - 3, width: 3, height: 3 },
  { x0: WIDTH - 3, y0: HEIGHT - 3, width: 3, height: 3 },
];
function m03Frame(): Float32Array {
  const pixels = beamFrame(20, 20260929);
  for (let y = 0; y < HEIGHT; y += 1) for (let x = 0; x < WIDTH; x += 1) pixels[y * WIDTH + x] += 100 + 0.05 * x + 0.03 * y;
  return pixels;
}

test("M-03: a robust-plane frame whose sigma reference is the fit reference carries the analyzer's sigma_B", () => {
  const pixels = m03Frame();
  const background = { method: "robust-plane" as const, rects: M03_CORNERS };
  const observation = observe({ background, backgroundSigmaRects: M03_CORNERS }, pixels);
  const analysis = analyzeImage({ pixels, width: WIDTH, height: HEIGHT, dtype: "float32", background, backgroundSigmaRects: M03_CORNERS });
  assert.equal(observation.noise.sigmaBCounts, analysis.noise.sigmaCounts, "caustic and analyzer sigma_B must agree for the same pixels, model and reference");
  assert.ok(analysis.noise.scaleCorrection > 1, "the premise is a deflation-corrected analyzer sigma_B");
});

test("M-03: a repeated rectangle in the same reference is corrected identically", () => {
  const pixels = m03Frame();
  const background = { method: "robust-plane" as const, rects: M03_CORNERS };
  const plain = observe({ background, backgroundSigmaRects: M03_CORNERS }, pixels);
  const repeated = observe({ background, backgroundSigmaRects: [...M03_CORNERS, { ...M03_CORNERS[0] }] }, pixels);
  assert.equal(repeated.noise.sigmaBCounts, plain.noise.sigmaBCounts, "a pixel-identical reference must give the same sigma_B");
});

test("M-03: a sigma reference that only overlaps the fit reference gets no correction", () => {
  const pixels = m03Frame();
  const background = { method: "robust-plane" as const, rects: M03_CORNERS };
  const observation = observe({ background, backgroundSigmaRects: [M03_CORNERS[0]] }, pixels);
  const corrected = applyBackground({ pixels, width: WIDTH, height: HEIGHT, dtype: "float32" }, background).corrected;
  const raw = estimateBackgroundNoise({ pixels: Array.from(corrected), width: WIDTH, height: HEIGHT, dtype: "float32" }, [M03_CORNERS[0]]);
  assert.equal(observation.noise.sigmaBCounts, raw.sigmaCounts, "an overlapping reference keeps the uncorrected sigma_B");
});

test("M-03: a rect-median background takes no plane correction", () => {
  const pixels = m03Frame();
  const background = { method: "rect-median" as const, rects: M03_CORNERS };
  const observation = observe({ background, backgroundSigmaRects: M03_CORNERS }, pixels);
  const corrected = applyBackground({ pixels, width: WIDTH, height: HEIGHT, dtype: "float32" }, background).corrected;
  const raw = estimateBackgroundNoise({ pixels: Array.from(corrected), width: WIDTH, height: HEIGHT, dtype: "float32" }, M03_CORNERS);
  assert.equal(observation.noise.sigmaBCounts, raw.sigmaCounts, "rect-median keeps the uncorrected sigma_B");
});

test("C-B-04: a plane whose resolution cannot be determined is named as a resolution error, not only blocked", () => {
  assert.deepEqual(causticWarningForReason("resolution-undeterminable"), { code: "CAUSTIC_RESOLUTION_LOW", severity: "error" }, "resolution-undeterminable maps to the resolution warning with error severity");
  assert.deepEqual(causticWarningForReason("resolution-below-1px"), { code: "CAUSTIC_RESOLUTION_LOW", severity: "error" }, "the sibling reason keeps its mapping");
  assert.equal(causticWarningForReason("not-a-reason"), undefined, "an unknown reason maps to no warning");
});


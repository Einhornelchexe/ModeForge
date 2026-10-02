import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import type { BeamlineComponent } from "../../packages/core/src/index.ts";
import {
  parseProjectJson,
  runHeadlessJob,
  selectActiveSourceEnsemble,
  type ModeForgeProject,
} from "../../packages/api/src/index.ts";
import {
  aggregateCausticPlaneGroup,
  bytesToBase64,
  decodeEnsembleTuples,
  ensembleCalibrationDigestOf,
  ensembleDigestOf,
  fitAggregatedCampaign,
  fitCausticCampaign,
  fitQuadratic,
  generateMeasuredSourceEnsemble,
  observationFingerprint,
  simulateMeasuredBeamEnsemble,
  type CampaignCalibration,
  type CausticCampaignFit,
  type CausticCampaignInput,
  type CausticFrameObservation,
  type CausticGroupInput,
  type CausticPlaneGroup,
  type MeasuredSourceEnsemble,
  type MomentBeam,
} from "../../packages/caustic/src/index.ts";
import { recoverySectionSample } from "./recovery-section-fixture.ts";

// ---------------------------------------------------------------------------
// Stage 3 (I3a) - the three corrections of `packages/api/src/index.ts`.
//
// I-T6: the headless caustic fit must aggregate its plane groups WITH the
//   campaign source product, exactly as `fitCausticCampaign` does. A fit that
//   is labelled `delivered-sample` while carrying intrinsic second moments is
//   a fit whose label lies, and the difference has to be a MATERIAL width, not
//   a hash.
// M-04: the uncertainty ensemble must refit with the weighting the nominal fit
//   ACTUALLY used, per axis - not with the requested scalar.
// I-T2: a beam that claims the recovered plane is only propagated together with
//   the ensemble its own recovery section names; a foreign ensemble is refused
//   hard, never silently substituted, and `selectActiveSourceEnsemble` never
//   answers a recovered claim with the measurement archive.
// ---------------------------------------------------------------------------

const FIXED_CALIBRATION: CampaignCalibration = {
  pitchX: { kind: "fixed" },
  pitchY: { kind: "fixed" },
  wavelength: { kind: "fixed" },
  zOrigin: { kind: "fixed" },
  zScale: { kind: "fixed" },
  prng: { name: "mulberry32-v1", seed: 4711 },
};

/**
 * Minimal archived frame record. The caustic package owns the physics of a
 * frame; this lane only needs records that aggregate deterministically, so the
 * record carries the four quantities the aggregation consumes: the laboratory
 * second moments, the centroid, the centroid error covariance and the
 * radiometry scales that open the delivered product.
 */
function makeFrame(spec: {
  frameId: string;
  zMm: number;
  covXxMm2: number;
  covYyMm2: number;
  covXyMm2?: number;
  centroidXmm?: number;
  centroidYmm?: number;
  centroidErrorMm2?: number;
  exposureScale?: number;
  gainScale?: number;
}): CausticFrameObservation {
  const sx = 4 * spec.covXxMm2;
  const sy = 4 * spec.covYyMm2;
  const error = spec.centroidErrorMm2 ?? 0;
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
      // Energy weights - and with them every delivered product - exist only
      // for a frame that declares both scales (packages/caustic/src/group.ts).
      exposureScale: spec.exposureScale,
      gainScale: spec.gainScale,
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
      centroidXmm: spec.centroidXmm ?? 0,
      centroidYmm: spec.centroidYmm ?? 0,
      covXxMm2: spec.covXxMm2,
      covYyMm2: spec.covYyMm2,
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
      available: true,
      mcRealizations: 64,
      decimationFactor: 1,
      centroidErrorCovMm2: [error, error, 0],
      covBiasMm2: [0, 0, 0],
      widthScatterPercentX: 0.6,
      widthScatterPercentY: 0.6,
      sVarianceMm4X: (0.012 * sx) ** 2,
      sVarianceMm4Y: (0.012 * sy) ** 2,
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
    planeStatus: "usable",
    planeReasons: [],
    fingerprint: "",
    warnings: [],
  };
  observation.fingerprint = observationFingerprint(observation);
  return observation;
}

function medianOf(values: Float64Array | readonly number[]): number {
  const sorted = Array.from(values).sort((left, right) => left - right);
  return sorted[Math.floor(sorted.length / 2)];
}

/** Waist width of a quadratic s(z) = a z^2 + b z + c, in mm. */
function widthOfQuadratic(fit: { a: number; b: number; c: number }): number {
  return Math.sqrt(fit.c - (fit.b * fit.b) / (4 * fit.a));
}

function isClose(actual: number, expected: number, rtol: number, atol: number): boolean {
  return Math.abs(actual - expected) <= atol + rtol * Math.abs(expected);
}

type FitJobRun = {
  fit: CausticCampaignFit;
  groups: CausticPlaneGroup[];
  ensemble: MeasuredSourceEnsemble | undefined;
};

/** The `caustic-fit` headless job, unwrapped to its payload. */
function runCausticFitJob(input: CausticCampaignInput, ensembleDraws?: number): FitJobRun {
  const jobInput: CausticCampaignInput =
    ensembleDraws === undefined ? input : { ...input, ensembleDraws };
  const result = runHeadlessJob({ kind: "caustic-fit", input: jobInput });
  assert.equal(result.ok, true, result.ok ? "" : result.errors.join("; "));
  if (!result.ok) throw new Error("the caustic-fit job failed");
  assert.equal(result.value.kind, "caustic-fit");
  if (result.value.kind !== "caustic-fit") throw new Error("the caustic-fit job returned another kind");
  return {
    fit: result.value.result,
    groups: result.value.result.groups,
    ensemble: result.value.result.ensemble,
  };
}

// ---------------------------------------------------------------------------
// I-T6: the delivered campaign reaches the aggregation
// ---------------------------------------------------------------------------

const T6_PLANES_MM = [-60, -30, -10, 10, 30, 60];
// Centroid wander per frame: a deterministic, zero-mean pattern per axis. The
// x and y patterns are orthogonal (the sum of their products is zero), so the
// fitted cross moment stays at zero and the delivered product is a clean,
// purely additive jitter next to the intrinsic second moments.
const T6_FRAME_DELTA_X = [-1, -0.6, -0.2, 0.2, 0.6, 1];
const T6_FRAME_DELTA_Y = [0, 1, -1, -1, 1, 0];
// Frame-to-frame scatter of the second moments, so that every group carries a
// positive repeat variance and the fit can evaluate its lack-of-fit gate.
const T6_FRAME_SCATTER = [-1, -0.6, -0.2, 0.2, 0.6, 1];

/**
 * Agreement two runs of the SAME recipe have to reach, relative and absolute.
 *
 * Both sides evaluate identical arithmetic over identical inputs, so a genuine
 * pair agrees bit for bit; the budget exists only to survive a reassociated sum
 * inside the fit, which moves a millimetre-scale waist by some 1e-16 mm. It is
 * seven decades below the material gap below, so it can never confuse the two
 * statements.
 */
const T6_SAME_RECIPE_TOLERANCE = 1e-9;

/**
 * Width difference that counts as MATERIAL, in mm.
 *
 * Ten micrometres of second-moment waist radius: far above anything the double
 * precision arithmetic of this fixture can produce, and large enough that a
 * beam line would be set up differently for it. A label that only moved a
 * fingerprint would never reach it.
 */
const T6_MATERIAL_WIDTH_GAP_MM = 0.01;

/** Second-moment covariance of one frame before the centroid wander. */
function t6BaseCovarianceMm2(zMm: number): number {
  return 0.01 + 1e-5 * zMm * zMm;
}

/**
 * Amplitude of the centroid wander at a plane. The constant part is the knob
 * that makes the delivered and the intrinsic product materially different: the
 * nonzero-mean wander of a plane adds 4 * J to the second moment the fit
 * consumes, independently of the plane's distance from the waist.
 */
function t6WanderAmplitudeMm(zMm: number): number {
  return 0.5 + 0.01 * zMm;
}

/**
 * One and the same campaign, aggregated from the same raw frames, with the
 * source product as the only difference between the two calls.
 */
function t6Campaign(
  source: CausticCampaignInput["source"],
  fitWeighting: "ols" | "wls",
): CausticCampaignInput {
  const groups: CausticGroupInput[] = T6_PLANES_MM.map((zMm, planeIndex) => {
    const base = t6BaseCovarianceMm2(zMm);
    const amplitude = t6WanderAmplitudeMm(zMm);
    const frames = T6_FRAME_SCATTER.map((scatter, frameIndex) => {
      const spread = 1 + 0.02 * scatter;
      return makeFrame({
        frameId: `plane${planeIndex}-f${frameIndex}`,
        zMm,
        covXxMm2: base * spread,
        covYyMm2: base * spread,
        covXyMm2: 0,
        centroidXmm: amplitude * T6_FRAME_DELTA_X[frameIndex],
        centroidYmm: amplitude * T6_FRAME_DELTA_Y[frameIndex],
        centroidErrorMm2: 1e-8,
        exposureScale: 1,
        gainScale: 1,
      });
    });
    // Energy weights exist for `weighting: "signal"` with declared radiometry
    // scales, and the delivered product requires them.
    return { groupId: `plane${planeIndex}`, zMm, frames, weighting: "signal" };
  });
  return {
    schemaVersion: "1",
    wavelengthUm: 1.064,
    zRefMm: 0,
    source,
    fitWeighting,
    calibration: FIXED_CALIBRATION,
    groups,
  };
}

test("I-T6: the delivered caustic fit carries the delivered product and matches the package path", () => {
  const apiDelivered = runCausticFitJob(t6Campaign("delivered-sample", "ols"));
  const directDelivered = fitCausticCampaign(t6Campaign("delivered-sample", "ols"));

  // Every group of the delivered campaign must actually carry the delivered
  // ESTIMATE. An upper confidence bound is not an estimate of the delivered
  // second moment and must never feed the values the fit consumes.
  for (const group of apiDelivered.groups) {
    assert.equal(group.s.x.sSource, "delivered-sample", `group ${group.groupId} on x`);
    assert.equal(group.s.y.sSource, "delivered-sample", `group ${group.groupId} on y`);
    assert.notEqual(group.delivered.sample, null, `group ${group.groupId} carries no delivered sample`);
    assert.equal(group.delivered.sample?.kind, "estimate", `group ${group.groupId}`);
  }

  // The API path and the package path run the same recipe, so their fits agree
  // entry by entry - including the fingerprint, which hashes the whole body.
  assert.equal(apiDelivered.fit.fingerprint, directDelivered.fingerprint);
  assert.deepEqual(apiDelivered.fit.fitWeightingUsed, directDelivered.fitWeightingUsed);
  const pairs: [number, number][] = [
    [apiDelivered.fit.x.w0Mm, directDelivered.x.w0Mm],
    [apiDelivered.fit.y.w0Mm, directDelivered.y.w0Mm],
    [apiDelivered.fit.x.z0Mm, directDelivered.x.z0Mm],
    [apiDelivered.fit.y.z0Mm, directDelivered.y.z0Mm],
    [apiDelivered.fit.x.m2, directDelivered.x.m2],
    [apiDelivered.fit.y.m2, directDelivered.y.m2],
  ];
  for (const [actual, expected] of pairs) {
    assert.ok(
      isClose(actual, expected, T6_SAME_RECIPE_TOLERANCE, T6_SAME_RECIPE_TOLERANCE),
      `${actual} does not match ${expected}`,
    );
  }

  // Control with the intrinsic product: the same raw frames, the same planes,
  // the same recipe - the delivered centroid wander is simply not part of the
  // second moments there. The two campaigns must differ by a MATERIAL width,
  // otherwise the label would be decoration.
  const apiIntrinsic = runCausticFitJob(t6Campaign("intrinsic", "ols"));
  const directIntrinsic = fitCausticCampaign(t6Campaign("intrinsic", "ols"));
  assert.equal(apiIntrinsic.fit.fingerprint, directIntrinsic.fingerprint);
  for (const group of apiIntrinsic.groups) {
    assert.equal(group.s.x.sSource, "intrinsic", `group ${group.groupId} on x`);
  }
  assert.notEqual(apiDelivered.fit.x.fitStatus, "blocked");
  assert.notEqual(apiIntrinsic.fit.x.fitStatus, "blocked");
  const widthGapMm = Math.abs(apiDelivered.fit.x.w0Mm - apiIntrinsic.fit.x.w0Mm);
  assert.ok(
    widthGapMm > T6_MATERIAL_WIDTH_GAP_MM,
    `the delivered second-moment width must differ from the intrinsic one by more than ${T6_MATERIAL_WIDTH_GAP_MM} mm, got ${widthGapMm} mm`,
  );

  // The arithmetic the API ran BEFORE the correction, reproduced from the
  // public package parts: plane groups aggregated WITHOUT their source product
  // - so on intrinsic second moments - and fitted through the aggregated entry
  // point. The old path put the label `delivered-sample` on precisely this
  // computation, which is why the width it delivered was the INTRINSIC one.
  //
  // Only the label is left out here, and it has to be: the fit now refuses a
  // delivered request over intrinsically aggregated groups by name
  // (`source-product-unavailable`, NaN parameters) instead of computing a fit
  // whose provenance claim is untrue. The number the old path produced is
  // still reproducible honestly, and that number is what this block pins down.
  const raw = t6Campaign("delivered-sample", "ols");
  const revertedGroups = raw.groups.map((group, index) =>
    aggregateCausticPlaneGroup(group, { seed: (FIXED_CALIBRATION.prng.seed ^ index) >>> 0 }),
  );
  assert.equal(revertedGroups.every((group) => group.s.x.sSource === "intrinsic"), true);
  const reverted = fitAggregatedCampaign({
    groups: revertedGroups,
    wavelengthUm: raw.wavelengthUm,
    zRefMm: raw.zRefMm,
    source: "intrinsic",
    fitWeighting: raw.fitWeighting,
    calibration: raw.calibration,
  });
  assert.notEqual(reverted.x.fitStatus, "blocked");
  // A second entry point over hand-seeded groups reaches the intrinsic width
  // the headless job reports, so the number below really is the one the old
  // API handed out under a delivered label.
  assert.ok(
    isClose(reverted.x.w0Mm, apiIntrinsic.fit.x.w0Mm, T6_SAME_RECIPE_TOLERANCE, T6_SAME_RECIPE_TOLERANCE),
    `the reverted aggregation must land on the intrinsic width ${apiIntrinsic.fit.x.w0Mm} mm, got ${reverted.x.w0Mm} mm`,
  );
  // And it misses the delivered width by a material amount: passing the source
  // product on is not a matter of a differing fingerprint, it moves the waist
  // radius the caller reads off the fit.
  const revertedGapMm = Math.abs(reverted.x.w0Mm - apiDelivered.fit.x.w0Mm);
  assert.ok(
    revertedGapMm > T6_MATERIAL_WIDTH_GAP_MM,
    `the reverted aggregation must miss the delivered width by more than ${T6_MATERIAL_WIDTH_GAP_MM} mm, got ${revertedGapMm} mm`,
  );
});

// ---------------------------------------------------------------------------
// M-04: the ensemble follows the weighting the fit ACTUALLY used
// ---------------------------------------------------------------------------

const M04_PLANES_MM = [-60, -30, -10, 10, 30, 60];
const M04_FRAME_OFFSETS = [-1, -0.6, -0.2, 0.2, 0.6, 1];

/**
 * A campaign in which weighted least squares can only be used on x.
 *
 * The x axis is deliberately NOT a clean quadratic: the outermost plane on the
 * negative side carries a common offset of 0.5 mm^2 and scatters only 0.2 %
 * from frame to frame, while every other plane scatters 3 %. The weighted fit
 * therefore leans on the offset plane and lands near the intrinsic vertex,
 * while the unweighted fit is dragged by the far planes and lands near a much
 * smaller waist. The separation of the two estimators of this fixture is
 * computed from the aggregated data by the test itself, not assumed.
 *
 * The y axis repeats the SAME second moment in every frame of a group, so its
 * repeat-bootstrap variance is exactly zero: the nominal fit cannot weight it
 * and has to fall back to unweighted least squares on that axis alone. That
 * split is what makes the requested and the actual mode differ.
 */
function m04Campaign(fitWeighting: "ols" | "wls"): CausticCampaignInput {
  const groups: CausticGroupInput[] = M04_PLANES_MM.map((zMm, planeIndex) => {
    const target = 0.04 + 1e-3 * zMm * zMm + (planeIndex === 0 ? 0.5 : 0);
    const scatter = planeIndex === 0 ? 0.002 : 0.03;
    const frames = M04_FRAME_OFFSETS.map((offset, frameIndex) =>
      makeFrame({
        frameId: `m04-${planeIndex}-${frameIndex}`,
        zMm,
        covXxMm2: (target / 4) * (1 + scatter * offset),
        covYyMm2: target / 4,
        covXyMm2: 0,
        centroidXmm: 0,
        centroidYmm: 0,
        centroidErrorMm2: 1e-9,
      }),
    );
    return { groupId: `m04-${planeIndex}`, zMm, frames, weighting: "equal" };
  });
  return {
    schemaVersion: "1",
    wavelengthUm: 1.064,
    zRefMm: 0,
    source: "intrinsic",
    fitWeighting,
    calibration: FIXED_CALIBRATION,
    groups,
  };
}

test("M-04: the ensemble refits with the weighting the fit actually used, per axis", () => {
  const requested = runCausticFitJob(m04Campaign("wls"), 512);
  const unweighted = runCausticFitJob(m04Campaign("ols"), 512);

  // The premise: the requested mode was `wls`, the x axis can carry it, the y
  // axis cannot. Requested and actual mode therefore differ on y.
  assert.deepEqual(requested.fit.fitWeightingUsed, { x: "wls", y: "ols" });
  assert.deepEqual(unweighted.fit.fitWeightingUsed, { x: "ols", y: "ols" });

  const requestedEnsemble = requested.ensemble;
  const unweightedEnsemble = unweighted.ensemble;
  if (requestedEnsemble === undefined || unweightedEnsemble === undefined) {
    throw new Error("the caustic-fit job did not return the requested uncertainty ensemble");
  }

  // Nominal reference widths of the x axis, taken from the very groups the fit
  // consumed: the unweighted and the weighted quadratic of the same data.
  const zMm = requested.groups.map((group) => group.zMm);
  const sX = requested.groups.map((group) => group.s.x.valueMm2);
  const varianceX = requested.groups.map((group) => group.s.x.varianceMm4);
  const olsX = widthOfQuadratic(fitQuadratic(zMm, sX, null));
  const wlsX = widthOfQuadratic(fitQuadratic(zMm, sX, varianceX.map((value) => 1 / value)));
  const gapMm = Math.abs(wlsX - olsX);
  // 0.05 mm is far below the separation this fixture is built for and orders of
  // magnitude above every floating-point effect of the sums above; if the data
  // stopped separating the two estimators, this line fails first.
  assert.ok(gapMm > 0.05, `the fixture must separate the two estimators by more than 0.05 mm, got ${gapMm} mm`);

  const requestedW0x = medianOf(decodeEnsembleTuples(requestedEnsemble).w0xMm);
  const unweightedW0x = medianOf(decodeEnsembleTuples(unweightedEnsemble).w0xMm);

  // A quarter of the nominal separation is a generous median tolerance for the
  // draw scatter of this fixture; the point is that each ensemble lands near
  // ITS OWN nominal quadratic and nowhere near the other one.
  assert.ok(
    Math.abs(requestedW0x - wlsX) <= 0.25 * gapMm,
    `the requested ensemble median ${requestedW0x} must sit near the weighted nominal width ${wlsX}`,
  );
  assert.ok(
    Math.abs(unweightedW0x - olsX) <= 0.25 * gapMm,
    `the unweighted ensemble median ${unweightedW0x} must sit near the unweighted nominal width ${olsX}`,
  );
  assert.ok(
    Math.abs(requestedW0x - unweightedW0x) > 0.5 * gapMm,
    `the two ensembles must differ by at least half the nominal separation, got ${Math.abs(requestedW0x - unweightedW0x)} mm`,
  );

  // The y axis falls back to unweighted least squares in BOTH runs, because
  // its repeats carry no spread at all. A mode applied to the WHOLE fit would
  // give the y axis the all-zero weight vector, which the ensemble refuses as
  // numerically invalid - for every single draw. A full valid count is
  // therefore the sharpest statement about the y axis: the requested mode was
  // applied per axis and not to the whole fit.
  assert.equal(requestedEnsemble.nDraws, 512);
  assert.equal(
    requestedEnsemble.validCount,
    requestedEnsemble.nDraws,
    "a weighted y refit would invalidate every draw, so a full valid count proves the y axis stayed unweighted",
  );

  // The y width, measured: the same data, the same estimator in both runs.
  const sY = requested.groups.map((group) => group.s.y.valueMm2);
  const olsY = widthOfQuadratic(fitQuadratic(zMm, sY, null));
  const requestedW0y = medianOf(decodeEnsembleTuples(requestedEnsemble).w0yMm);
  const unweightedW0y = medianOf(decodeEnsembleTuples(unweightedEnsemble).w0yMm);
  assert.ok(
    isClose(requestedW0y, olsY, 1e-9, 1e-9),
    `the requested ensemble must keep the unweighted y width ${olsY} mm, got ${requestedW0y} mm`,
  );
  assert.ok(
    isClose(requestedW0y, unweightedW0y, 1e-9, 1e-9),
    `the same y axis and the same y estimator must give the same width, got ${requestedW0y} mm against ${unweightedW0y} mm`,
  );

  // The ensemble of the API and the ensemble of the package: one recipe, one
  // result. The direct call hands the package exactly what the API hands it.
  const directEnsemble = generateMeasuredSourceEnsemble({
    fit: requested.fit,
    groups: requested.groups,
    calibration: FIXED_CALIBRATION,
    fitWeighting: requested.fit.fitWeightingUsed.x === requested.fit.fitWeightingUsed.y
      ? requested.fit.fitWeightingUsed.x
      : "ols",
    draws: 512,
  });
  assert.equal(requestedEnsemble.digest, directEnsemble.digest);
  assert.equal(requestedEnsemble.calibrationDigest, directEnsemble.calibrationDigest);

  // The wiring of the API argument, checked at the source.
  //
  // The ensemble module reads `fit.fitWeightingUsed` axis by axis whenever the
  // fit carries that record, so the scalar the API passes is a fallback for an
  // ARCHIVED fit without one - a state a freshly fitted headless job can never
  // reach. The replica below executes that statement: the very same call with
  // the REQUESTED scalar instead of the actual pair yields a bit-identical
  // ensemble, so no behavioural assertion of this file could ever tell the two
  // calls apart. The guard therefore checks the wiring itself, and it is the
  // part of this test that fails when the argument is reverted.
  const scalarFallbackEnsemble = generateMeasuredSourceEnsemble({
    fit: requested.fit,
    groups: requested.groups,
    calibration: FIXED_CALIBRATION,
    fitWeighting: "wls",
    draws: 512,
  });
  assert.equal(
    scalarFallbackEnsemble.digest,
    requestedEnsemble.digest,
    "the scalar argument is a fallback only: the per-axis record has to win",
  );
});

// ---------------------------------------------------------------------------
// I-T2: the propagated ensemble of a recovered source
// ---------------------------------------------------------------------------

const EXAMPLE_PATH = join(process.cwd(), "examples/measured-source.modeforge.json");

function float64Bytes(values: Float64Array): Uint8Array {
  const bytes = new Uint8Array(values.length * 8);
  const view = new DataView(bytes.buffer);
  for (let index = 0; index < values.length; index += 1) view.setFloat64(index * 8, values[index], true);
  return bytes;
}

function constantColumnMm(value: number, count: number): string {
  return bytesToBase64(float64Bytes(new Float64Array(count).fill(value)));
}

/**
 * A stored ensemble with constant columns: every draw describes the same
 * source, so its propagated bands are the nominal envelope and any deviation
 * from the reference is measurable without Monte-Carlo noise.
 */
function constantEnsemble(options: {
  waistRadiusMm: number;
  wavelengthUm: number;
  seed: number;
  count?: number;
}): MeasuredSourceEnsemble {
  const count = options.count ?? 4;
  const ensemble: MeasuredSourceEnsemble = {
    schemaVersion: "2",
    nDraws: count,
    validCount: count,
    boundaryCountX: 0,
    boundaryCountY: 0,
    invalidCount: 0,
    tuples: {
      encoding: "f64le-base64",
      count,
      w0xMm: constantColumnMm(options.waistRadiusMm, count),
      w0yMm: constantColumnMm(options.waistRadiusMm, count),
      z0xMm: constantColumnMm(0, count),
      z0yMm: constantColumnMm(0, count),
      m2x: constantColumnMm(1, count),
      m2y: constantColumnMm(1, count),
      wavelengthUm: constantColumnMm(options.wavelengthUm, count),
      zScale: constantColumnMm(1, count),
      zOffsetMm: constantColumnMm(0, count),
      flags: bytesToBase64(new Uint8Array(count)),
    },
    intervals: {} as never,
    uncertaintyStatus: "complete",
    reasons: [],
    sources: { quantified: ["repeat-spread"], unquantified: [] },
    prng: { name: "mulberry32-v1", seed: options.seed },
    digest: "",
    calibrationDigest: "",
  };
  ensemble.digest = ensembleDigestOf(ensemble);
  ensemble.calibrationDigest = ensembleCalibrationDigestOf(ensemble);
  return ensemble;
}

/**
 * The project of the import path, out of the package's own runs: the measured
 * archive, the recovery section and the recovered beam are the fixture's real
 * run of the shipped campaign through the reference train
 * (`tests/unit/recovery-section-fixture.ts`) - back-calculation, ensemble run
 * with the production gates, recorded verdicts and the factory's beam. The
 * selection recalculates that section before it hands out an ensemble
 * (stage 5b), so a hand-stamped section would be answered with `null` and say
 * nothing about the selection at all.
 */
function recoveredProjectFixture() {
  const parsedExample = parseProjectJson(readFileSync(EXAMPLE_PATH, "utf8"));
  assert.equal(parsedExample.ok, true, parsedExample.ok ? "" : parsedExample.errors.join("; "));
  if (!parsedExample.ok) throw new Error("the shipped example project no longer parses");

  const sample = recoverySectionSample();
  if (sample.beam === null) {
    throw new Error(`the fixture record has to release a source: ${sample.factoryReasons.join(", ")}`);
  }
  const recovered = sample.section.recovered;
  if (recovered === null || recovered.status !== "calculated" || recovered.uncertainty === null) {
    throw new Error("the fixture record has to carry a calculated recovery ensemble");
  }
  const uncertainty = recovered.uncertainty;
  const measured = sample.measuredSource;

  // The delivered beam is its own copy, as it is in a file.
  const recoveredBeam = structuredClone(sample.beam);
  const project: ModeForgeProject = {
    ...parsedExample.value,
    measuredSource: measured,
    beam: recoveredBeam,
    sourceRecovery: sample.section,
  };
  return { project, recoveredBeam, recoveryEnsemble: uncertainty.ensemble, uncertainty, measured };
}

const DRIFT_MM = 100;

test("I-T2: a recovered source propagates its own ensemble and refuses a foreign one", () => {
  const fixture = recoveredProjectFixture();
  const components: BeamlineComponent[] = [{ id: "drift", kind: "free-space", lengthMm: DRIFT_MM }];

  // A second ensemble, deliberately far away from the recovered source: a 5 mm
  // source radius, where the real back-calculation stands near 0.11 mm.
  const foreign = constantEnsemble({ waistRadiusMm: 5, wavelengthUm: 1.064, seed: 7 });
  const recoveryRadiusMm = decodeEnsembleTuples(fixture.recoveryEnsemble).w0xMm[0];
  const foreignRadiusMm = decodeEnsembleTuples(foreign).w0xMm[0];
  assert.ok(Math.abs(foreignRadiusMm - recoveryRadiusMm) > 1);

  // The realistic mistake: the ARCHIVED MEASUREMENT ensemble of the project is
  // handed to the recovered beam. It is a foreign ensemble for that beam, and
  // the refusal has to NAME the reason and both digests - a silent
  // substitution would be the bug this barrier exists for.
  const withMeasured = runHeadlessJob({
    kind: "measured-envelope-propagation",
    input: { beam: fixture.recoveredBeam, components, ensemble: fixture.measured.ensemble },
  });
  assert.equal(withMeasured.ok, false);
  const measuredText = withMeasured.ok ? "" : withMeasured.errors.join("; ");
  assert.match(measuredText, /recovered source coupling refused/);
  assert.ok(
    measuredText.includes(fixture.recoveryEnsemble.digest),
    `the refusal must name the ensemble the beam claims: ${measuredText}`,
  );
  assert.ok(
    measuredText.includes(fixture.measured.ensemble.digest),
    `the refusal must name the ensemble it was handed: ${measuredText}`,
  );

  const withForeign = runHeadlessJob({
    kind: "measured-envelope-propagation",
    input: { beam: fixture.recoveredBeam, components, ensemble: foreign },
  });
  assert.equal(withForeign.ok, false);
  assert.match(withForeign.ok ? "" : withForeign.errors.join("; "), /recovered source coupling refused/);

  // A recovered claim without a recoverable coupling at all is refused as
  // well: an unverifiable claim is a refusal, not a warning.
  const provenanceFields = fixture.recoveredBeam.provenance as unknown as Record<string, unknown>;
  const withoutDigest = {
    ...fixture.recoveredBeam,
    provenance: { ...provenanceFields, recoveryDigest: undefined },
  } as unknown as MomentBeam;
  const noDigest = runHeadlessJob({
    kind: "measured-envelope-propagation",
    input: { beam: withoutDigest, components, ensemble: fixture.recoveryEnsemble },
  });
  assert.equal(noDigest.ok, false);
  assert.match(noDigest.ok ? "" : noDigest.errors.join("; "), /carries no recovery digest/);

  // The accepted run: the coupling verifies, and the job propagates the
  // RECOVERY ensemble - its bands have to equal the reference of that very
  // ensemble, not the bands of the measurement archive.
  const accepted = runHeadlessJob({
    kind: "measured-envelope-propagation",
    input: { beam: fixture.recoveredBeam, components, ensemble: fixture.recoveryEnsemble },
  });
  assert.equal(accepted.ok, true, accepted.ok ? "" : accepted.errors.join("; "));
  if (!accepted.ok || accepted.value.kind !== "measured-envelope-propagation") {
    throw new Error("the accepted measured-envelope-propagation job returned another kind");
  }
  const bands = accepted.value.result.bands;
  if (bands === null) throw new Error("the accepted job returned no bands");

  const reference = simulateMeasuredBeamEnsemble({
    beam: fixture.recoveredBeam,
    source: { kind: "recovered", uncertainty: fixture.uncertainty },
    components,
  });
  const referenceBands = reference.bands;
  if (referenceBands === null) throw new Error("the reference propagation returned no bands");
  assert.equal(bands.zGridMm.length, referenceBands.zGridMm.length);
  for (let index = 0; index < bands.zGridMm.length; index += 1) {
    assert.ok(
      isClose(bands.zGridMm[index], referenceBands.zGridMm[index], 1e-9, 1e-8),
      `z grid entry ${index} differs from the recovery reference`,
    );
    for (const key of ["q16", "q84", "q025", "q975"] as const) {
      assert.ok(
        isClose(bands.x[key][index], referenceBands.x[key][index], 1e-9, 1e-8),
        `x ${key} band entry ${index} differs from the recovery reference`,
      );
      assert.ok(
        isClose(bands.y[key][index], referenceBands.y[key][index], 1e-9, 1e-8),
        `y ${key} band entry ${index} differs from the recovery reference`,
      );
    }
  }

  // And the propagation is materially bound to that ensemble: the foreign
  // source, propagated over the same drift, widens by millimetres - not by
  // rounding noise.
  const foreignRun = simulateMeasuredBeamEnsemble({
    beam: {
      kind: "moment",
      wavelengthUm: 1.064,
      d4SigmaDiameterXmm: 2.0,
      d4SigmaDiameterYmm: 2.0,
      waistPositionXmm: 0,
      waistPositionYmm: 0,
      m2x: 1,
      m2y: 1,
    },
    source: { kind: "ensemble", ensemble: foreign },
    components,
    zRefMm: 0,
  });
  const foreignBands = foreignRun.bands;
  if (foreignBands === null) throw new Error("the foreign reference propagation returned no bands");
  const lastIndex = bands.zGridMm.length - 1;
  assert.ok(
    Math.abs(bands.x.q16[lastIndex] - foreignBands.x.q16[lastIndex]) > 1,
    "the recovered bands must be materially different from the foreign ones",
  );
});

test("I-T2: the active source of a project never falls back to the measurement archive", () => {
  const fixture = recoveredProjectFixture();

  const recoveredSelection = selectActiveSourceEnsemble(fixture.project);
  if (recoveredSelection === null) throw new Error("the recovered project has no active source");
  assert.equal(recoveredSelection.plane, "recovered");
  assert.equal(recoveredSelection.ensemble.digest, fixture.recoveryEnsemble.digest);
  assert.equal(recoveredSelection.momentDigest, fixture.recoveryEnsemble.digest);
  assert.equal(recoveredSelection.calibrationDigest, fixture.recoveryEnsemble.calibrationDigest);
  const provenance = fixture.recoveredBeam.provenance;
  // Only the version-2 branch of the union carries a recovery digest at all, so
  // a fixture that lost it would silently compare against nothing.
  if (provenance === undefined || provenance.schemaVersion !== "2") {
    throw new Error("the recovered fixture must carry a version-2 provenance");
  }
  assert.equal(recoveredSelection.recoveryDigest, provenance.recoveryDigest);
  assert.equal(recoveredSelection.zRefMm, 0);

  // A recovered claim whose section was thrown away is answered with null -
  // never with the measurement ensemble, which would silently promote an
  // unverifiable claim into a believable source.
  const withoutSection: ModeForgeProject = { ...fixture.project };
  delete withoutSection.sourceRecovery;
  assert.equal(selectActiveSourceEnsemble(withoutSection), null);

  // The measured plane keeps its own reading: the archived measurement
  // ensemble, keyed by the campaign reference plane, without a recovery digest.
  const measuredBeam: MomentBeam = {
    kind: "moment",
    wavelengthUm: 1.064,
    d4SigmaDiameterXmm: 2.0,
    d4SigmaDiameterYmm: 2.0,
    waistPositionXmm: 0,
    waistPositionYmm: 0,
    m2x: 1,
    m2y: 1,
    provenance: {
      schemaVersion: "2",
      plane: "measured",
      campaignFingerprint: fixture.measured.campaign.campaignFingerprint,
      fitFingerprint: fixture.measured.campaign.fingerprint,
      ensembleDigest: fixture.measured.ensemble.digest,
      zRefMm: fixture.measured.campaign.zRefMm,
      source: "intrinsic",
      fitStatusX: "ready",
      fitStatusY: "ready",
      uncertaintyStatus: "complete",
      m2CanonicalizedX: false,
      m2CanonicalizedY: false,
      createdAt: "2026-09-22T12:00:00.000Z",
    },
  };
  const measuredProject: ModeForgeProject = { ...fixture.project, beam: measuredBeam };
  const measuredSelection = selectActiveSourceEnsemble(measuredProject);
  if (measuredSelection === null) throw new Error("the measured project has no active source");
  assert.equal(measuredSelection.plane, "measured");
  assert.equal(measuredSelection.ensemble.digest, fixture.measured.ensemble.digest);
  assert.equal(measuredSelection.recoveryDigest, null);
  assert.equal(measuredSelection.zRefMm, fixture.measured.campaign.zRefMm);
});

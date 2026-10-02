import assert from "node:assert/strict";
import test from "node:test";
import { umToMm } from "../../packages/core/src/index.ts";
import type {
  CampaignCalibration,
  CausticCampaignFit,
  CausticCampaignInput,
  CausticFrameObservation,
  CausticGroupInput,
  CausticPlaneGroup,
  MeasuredSourceEnsemble,
} from "../../packages/caustic/src/contracts.ts";
import { generateMeasuredSourceEnsemble } from "../../packages/caustic/src/ensemble.ts";
import {
  campaignFingerprintFromInput,
  fitAggregatedCampaign,
  fitCausticCampaign,
  orderPlaneGroups,
} from "../../packages/caustic/src/fit.ts";
import { planeGroupFingerprint } from "../../packages/caustic/src/fingerprint.ts";

// ---------------------------------------------------------------------------
// M-05 — the group order is part of the computation, not of the input.
//
// The campaign fingerprint sorts the group fingerprints and is therefore order
// independent by construction; the fit and the uncertainty ensemble are not:
// `includedGroupIds`, every weighted sum and every draw of the stream follow the
// position of a group. Both stages canonicalize their input through the ONE
// `orderPlaneGroups`, and these tests pin it — the same five planes handed over
// in two orders have to produce the same fit fingerprint and the same ensemble
// digest.
//
// M-05 follow-up: the AGGREGATION seed (`(seed ^ index) >>> 0`) used to be
// derived from the INPUT position and lands in the group body, hence in the
// group fingerprint. The second test below walks the raw contract entry points
// (`fitCausticCampaign`, `campaignFingerprintFromInput`) and fails as soon as
// the canonicalization in front of the seed assignment is removed.
// ---------------------------------------------------------------------------

const wavelengthUm = 1.064;
const lambdaMm = umToMm(wavelengthUm);
/** A caustic whose waist sits inside the sampled range. */
const truth = { w0Mm: 0.2, m2: 1.3, z0Mm: 50 };
/** Relative scatter of s per group: 1.2 % on s is 0.6 % on the width. */
const relativeSScatter = 0.012;
/** The five planes in the order the computation has to use. */
const planes = [
  { groupId: "g0", zMm: -180 },
  { groupId: "g1", zMm: -90 },
  { groupId: "g2", zMm: 0 },
  { groupId: "g3", zMm: 90 },
  { groupId: "g4", zMm: 180 },
] as const;

function sAt(zMm: number): number {
  const theta = (truth.m2 * lambdaMm) / (Math.PI * truth.w0Mm);
  const a = theta * theta;
  const b = -2 * a * truth.z0Mm;
  const c = truth.w0Mm * truth.w0Mm + a * truth.z0Mm * truth.z0Mm;
  return a * zMm * zMm + b * zMm + c;
}

/** One single-frame plane group on the reference caustic (K = 1, §4.4). */
function makeGroup(groupId: string, zMm: number): CausticPlaneGroup {
  const sMm2 = sAt(zMm);
  const group: CausticPlaneGroup = {
    schemaVersion: "1",
    groupId,
    zMm,
    frameCount: 1,
    includedFrameIds: [`${groupId}-f0`],
    excludedFrames: [],
    weights: [1],
    intrinsic: { covMm2: [sMm2 / 4, sMm2 / 4, 0], centroidMm: [0, 0] },
    jitter: {
      qRawMm2: [0, 0, 0],
      qNoiseMm2: null,
      qSampleMm2: null,
      // K = 1 with alpha = 1: nu_w = 1 - 1 = 0, no sample spread exists.
      nuW: 0,
      psd: null,
      detection: null,
      nullDraws: 0,
      seed: 0,
    },
    delivered: { sample: null, population: null },
    s: {
      x: {
        valueMm2: sMm2,
        varianceMm4: (relativeSScatter * sMm2) ** 2,
        varianceSource: "frame-null",
        sSource: "intrinsic",
      },
      y: {
        valueMm2: sMm2,
        varianceMm4: (relativeSScatter * sMm2) ** 2,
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
}

function fixedCalibration(seed: number): CampaignCalibration {
  return {
    pitchX: { kind: "fixed" },
    pitchY: { kind: "fixed" },
    wavelength: { kind: "fixed" },
    zOrigin: { kind: "fixed" },
    zScale: { kind: "fixed" },
    prng: { name: "mulberry32-v1", seed },
  };
}

/** The fit and the ensemble of one campaign, both on the caller's input order. */
function run(groups: readonly CausticPlaneGroup[]): {
  fit: CausticCampaignFit;
  ensemble: MeasuredSourceEnsemble;
} {
  const calibration = fixedCalibration(123);
  const fit = fitAggregatedCampaign({
    groups,
    wavelengthUm,
    zRefMm: 0,
    source: "intrinsic",
    fitWeighting: "ols",
    calibration,
  });
  const ensemble = generateMeasuredSourceEnsemble({ fit, groups, calibration });
  return { fit, ensemble };
}

test("M-05: every input order of the same planes gives one fit fingerprint and one digest", () => {
  // The audit repro: the five planes above, first out of order, then reversed.
  const shuffled = [planes[3], planes[0], planes[4], planes[2], planes[1]].map((plane) =>
    makeGroup(plane.groupId, plane.zMm),
  );
  const backwards = [...shuffled].reverse();

  const forward = run(shuffled);
  const backward = run(backwards);

  // The fit runs on the canonical order, whatever the caller handed over.
  assert.deepEqual(forward.fit.includedGroupIds, ["g0", "g1", "g2", "g3", "g4"]);
  assert.deepEqual(backward.fit.includedGroupIds, ["g0", "g1", "g2", "g3", "g4"]);
  assert.equal(forward.fit.fingerprint, backward.fit.fingerprint);
  // Bit-identical parameters, not merely close ones: the sorted sequences are
  // the same sequence.
  assert.equal(forward.fit.x.a, backward.fit.x.a);
  assert.equal(forward.fit.x.m2, backward.fit.x.m2);
  // The draw stream walks the groups, so the digest follows the same order.
  assert.equal(forward.ensemble.digest, backward.ensemble.digest);
  assert.equal(forward.ensemble.tuples.count, backward.ensemble.tuples.count);
  assert.ok(forward.ensemble.validCount > 2000, `valid draws ${forward.ensemble.validCount}`);
  // Neither call reordered its argument: the display keeps the input order.
  assert.deepEqual(
    shuffled.map((group) => group.groupId),
    ["g3", "g0", "g4", "g2", "g1"],
  );
});

test("M-05: orderPlaneGroups sorts by zMm and then by groupId, without touching its input", () => {
  const input = [
    { groupId: "b", zMm: 1 },
    { groupId: "a", zMm: 2 },
    { groupId: "c", zMm: 1 },
    { groupId: "a", zMm: 1 },
  ];
  const ordered = orderPlaneGroups(input);
  assert.deepEqual(
    ordered.map((group) => `${group.zMm}:${group.groupId}`),
    ["1:a", "1:b", "1:c", "2:a"],
  );
  // The input array keeps its own order; only the computation is sorted.
  assert.deepEqual(
    input.map((group) => `${group.zMm}:${group.groupId}`),
    ["1:b", "2:a", "1:c", "1:a"],
  );
  assert.notEqual(ordered, input);
});

// ---------------------------------------------------------------------------
// M-05 follow-up — the AGGREGATION seed follows the canonical position
//
// `aggregateCausticPlaneGroup` stores its `seed` in the group body
// (`jitter.seed`), the canonical JSON keeps that field and the group
// fingerprint hashes the body. A seed derived from the INPUT position therefore
// leaks the input order into the group fingerprints — and the campaign
// fingerprint, which merely sorts those fingerprints, cannot repair it. The fit
// needed the same repair, and with K >= 2 frames per group the jitter
// statistics and the delivered covariance hang on the same seed.
// ---------------------------------------------------------------------------

/** Minimal single-frame observation for the raw-campaign path (K = 1). */
function makeRawFrame(frameId: string, zMm: number, sMm2: number): CausticFrameObservation {
  const observation: CausticFrameObservation = {
    schemaVersion: "1",
    frameId,
    zMm,
    widthPx: 256,
    heightPx: 256,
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
      exposureScale: 1,
      gainScale: 1,
    },
    background: { method: "corner-median", degraded: false },
    roi: {
      rect: { x0: 0, y0: 0, width: 256, height: 256 },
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
      covXxMm2: sMm2 / 4,
      covYyMm2: sMm2 / 4,
      covXyMm2: 0,
    },
    widths: {
      wxMm: 2 * Math.sqrt(sMm2 / 4),
      wyMm: 2 * Math.sqrt(sMm2 / 4),
      sxMm2: sMm2,
      syMm2: sMm2,
      d4SigmaXmm: 4 * Math.sqrt(sMm2 / 4),
      d4SigmaYmm: 4 * Math.sqrt(sMm2 / 4),
    },
    signal: { sumCounts: 1e6, absSumCounts: 1e6, negativeFraction: 0, finiteFraction: 1 },
    noise: {
      sigmaBCounts: 4,
      scaleSource: "mad",
      available: true,
      mcRealizations: 64,
      decimationFactor: 1,
      centroidErrorCovMm2: [4e-6, 4e-6, 0],
      covBiasMm2: [0, 0, 0],
      widthScatterPercentX: relativeSScatter * 100,
      widthScatterPercentY: relativeSScatter * 100,
      sVarianceMm4X: (relativeSScatter * sMm2) ** 2,
      sVarianceMm4Y: (relativeSScatter * sMm2) ** 2,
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
  return observation;
}

/** Raw contract group (K = 1) as the user interface hands it over. */
function makeRawGroup(groupId: string, zMm: number): CausticGroupInput {
  return {
    groupId,
    zMm,
    weighting: "equal",
    frames: [makeRawFrame(`${groupId}-f0`, zMm, sAt(zMm))],
  };
}

/** Raw contract campaign; `order` selects the order the groups arrive in. */
function rawCampaign(order: readonly (typeof planes)[number][]): CausticCampaignInput {
  return {
    schemaVersion: "1",
    wavelengthUm,
    zRefMm: 0,
    source: "intrinsic",
    fitWeighting: "ols",
    calibration: fixedCalibration(123),
    groups: order.map((plane) => makeRawGroup(plane.groupId, plane.zMm)),
  };
}

test("M-05 follow-up: the RAW campaign in two input orders gives one campaign and fit fingerprint", () => {
  const canonicalOrder = [...planes];
  const shuffledOrder = [planes[3], planes[0], planes[4], planes[2], planes[1]];

  const canonical = fitCausticCampaign(rawCampaign(canonicalOrder));
  const shuffled = fitCausticCampaign(rawCampaign(shuffledOrder));

  // The fit itself runs on the canonical order...
  assert.deepEqual(canonical.includedGroupIds, ["g0", "g1", "g2", "g3", "g4"]);
  assert.deepEqual(shuffled.includedGroupIds, ["g0", "g1", "g2", "g3", "g4"]);
  // ... and the CAMPAIGN fingerprint, which sorts the group fingerprints, is
  // only order independent when the group bodies are: the aggregation seed is
  // part of those bodies.
  assert.equal(shuffled.campaignFingerprint, canonical.campaignFingerprint);
  assert.equal(shuffled.fingerprint, canonical.fingerprint);
  assert.equal(shuffled.x.m2, canonical.x.m2);

  // The third seeding entry point has to agree as well.
  assert.equal(
    campaignFingerprintFromInput(rawCampaign(shuffledOrder)),
    campaignFingerprintFromInput(rawCampaign(canonicalOrder)),
  );
  assert.equal(
    campaignFingerprintFromInput(rawCampaign(shuffledOrder)),
    canonical.campaignFingerprint,
  );
});

test("M-05 follow-up: the canonical position — not the input position — fixes the group seed", () => {
  // g3 arrives FIRST. With a seed taken from the input position, g3 would carry
  // `seed ^ 0` and its group fingerprint would differ from the one it carries in
  // the canonical run (`seed ^ 3`) — exactly the leak the fix removes.
  const shuffled = [planes[3], planes[0], planes[4], planes[2], planes[1]];
  const seeded = rawCampaign(shuffled).groups.map((group, index) => ({
    group,
    inputIndex: index,
  }));
  const aggregate = (input: (typeof seeded)[number]) =>
    // Same call the contract entry makes: canonical sort first, then the seed.
    orderPlaneGroups(seeded.map((entry) => entry.group)).indexOf(input.group);
  for (const entry of seeded) {
    const canonicalIndex = aggregate(entry);
    assert.notEqual(
      canonicalIndex,
      entry.inputIndex,
      `group ${entry.group.groupId} would not expose the leak (input index ${entry.inputIndex} == canonical index)`,
    );
  }

  // The fit's campaign fingerprint therefore equals the one of the SAME raw
  // campaign handed over in canonical order, and differs from a fingerprint
  // built with the input-position seeding.
  const fit = fitCausticCampaign(rawCampaign(shuffled));
  assert.equal(fit.campaignFingerprint, fitCausticCampaign(rawCampaign([...planes])).campaignFingerprint);
});

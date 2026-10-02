#!/usr/bin/env node
// H-01 regeneration of the measured-source examples.
//
// WHERE THE SHIPPED CAMPAIGN COMES FROM
//
// It is SYNTHETIC. No camera ever took these frames. The campaign is drawn
// here, in this script, from a stated beam and a stated noise model, so that
// the two example files can be rebuilt from nothing but this source; saying so
// plainly is the point, because a fabricated measurement that is presented as a
// real one is worse than no example at all.
//
// Until the repeat requirement of the coupling gate landed, the campaign was
// not built anywhere: this script only REFITTED an archive of twelve
// single-shot plane groups that had been written into the example by hand long
// before, and regenerated the ensemble from it. A single exposure per plane
// carries no cross-moment scatter, so that archive could never satisfy the gate
// and the shipped example stopped showing the path it exists to show. The
// campaign is therefore built here now — the derivation that used to be the
// whole script is still below it, unchanged in spirit.
//
// THE BEAM AND THE DRAW
//
// The beam is the one the example always described: a circular, untilted beam
// with a second-moment radius w0 = 0.2 mm at z0 = 50 mm, a beam quality factor
// M^2 = 1.3 and a wavelength of 1.064 um. Untilted is not a convenience — a
// rotated example beam would be an example of the case the coupling gate
// REFUSES, so the shipped campaign has to be one the gate can honestly clear.
// Its twelve planes sit at +-0.2, +-0.6, +-1.0, +-2.0, +-2.5 and +-3.0 Rayleigh
// lengths around the waist, which is the spread the fit's own plane gates ask
// for.
//
// Each plane carries six exposures of THAT beam. They are drawn, not copied:
// per exposure the two axial second moments scatter by the 1.2 % the frame
// noise model of this example declares (`widthScatterPercentX` 0.6 % of a
// width is 1.2 % of a second moment), the cross moment scatters by the same
// amount divided by sqrt(2) — the ratio the sampling covariance of a
// second-moment estimator has for a circular beam — around a MEAN OF ZERO, the
// centroid wanders with a 2 um pointing jitter plus a 2 urad tilt about the
// waist, and the collected signal scatters by 1 %. Nothing removes the sample
// mean afterwards: six repeats of a real measurement miss the truth by about
// sigma/sqrt(6), and an example that hit it exactly would be the one thing a
// repeat campaign never is.
//
// DETERMINISM IS THE CONTRACT
//
// One `mulberry32` stream, seeded at CAMPAIGN_DRAW_SEED, feeds every draw in a
// fixed plane-then-exposure order through the same `normalStream` the rest of
// the package uses. The stream is deliberately NOT the calibration stream of
// the ensemble: sharing a seed would tie the scatter of the campaign to the
// scatter the ensemble draws from it. Two runs therefore write byte-identical
// files, and `createdAt` is pinned for the same reason — it is metadata, never
// hashed into any fingerprint or digest.
//
// WHAT THIS SCRIPT WRITES
//
// `examples/measured-source.modeforge.json` is self-contained: it stores the
// raw exposures, the aggregated plane groups, the campaign fit, the uncertainty
// ensemble and the beam handed off from them. The frames are stored because the
// coupling gate reads FRAMES, not aggregates: an example that claims six
// repeats per plane but ships only their aggregate cannot be held to that claim
// by anybody but this script. The ensemble is a version-2 one — six moment
// columns plus the drawn-calibration columns — and the `ensemble` slot of BOTH
// example files is rewritten from it.
//
// The calibration is every family `fixed` with the pinned calibration seed. The
// stored group order is the canonical one (`orderPlaneGroups`, M-05), which is
// also the order the aggregation seeds follow, so the digests are stable across
// runs and across input orders.
//
// EVERY IDENTITY IS COUPLED OR THE RUN STOPS
//
// Rebuilding the campaign moves four identities at once: the campaign
// fingerprint, the fit fingerprint, the ensemble digest and the ensemble
// calibration digest. Each of them is referenced from places that are NOT
// rewritten wholesale — `parseProjectJson` detaches
// `beam.provenance.ensembleDigest` as soon as it disagrees with
// `measuredSource.ensemble.digest` (`packages/core/src/project.ts`), and the
// recovery validators hold an archive to the campaign and fit fingerprints it
// declares. A script that renews the campaign and leaves one of those standing
// hands out a detached file, so after the rebuild both documents are searched
// for EVERY old identity and any survivor aborts the run by name. A coupling
// this script does not know about must not go stale silently.
//
// Idempotent: a second run re-confirms the same identities and writes
// byte-identical files. Every structural problem aborts before anything is
// written.
//
// Run from the repository root: node scripts/regenerate-measured-examples.mjs

import { readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dmath, mulberry32 } from "../packages/core/src/index.ts";
import { generateMeasuredSourceEnsemble } from "../packages/caustic/src/ensemble.ts";
import { observationFingerprint } from "../packages/caustic/src/fingerprint.ts";
import { fitAggregatedCampaign, orderPlaneGroups } from "../packages/caustic/src/fit.ts";
import { aggregateCausticPlaneGroup } from "../packages/caustic/src/group.ts";
import { normalStream } from "../packages/caustic/src/lof.ts";
import { assessRecoveryAxisModel } from "../packages/caustic/src/recovery-coupling.ts";
import { createMeasuredMomentBeam } from "../packages/caustic/src/source.ts";

const projectPath = join(process.cwd(), "examples/measured-source.modeforge.json");
const envelopePath = join(process.cwd(), "examples/measured-envelope-propagation.headless.json");

/** Abort with a named reason; nothing has been written at any of these points. */
function fail(message) {
  console.error(`regenerate-measured-examples: ${message}`);
  process.exit(1);
}

function requireObject(value, label) {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail(`${label} is missing or not an object`);
  return value;
}

function requireString(value, label) {
  if (typeof value !== "string" || value.length === 0) fail(`${label} is missing or empty`);
  return value;
}

async function readJson(path) {
  let text;
  try {
    text = await readFile(path, "utf8");
  } catch (error) {
    fail(`cannot read ${path}: ${error instanceof Error ? error.message : String(error)}`);
  }
  try {
    return JSON.parse(text);
  } catch (error) {
    fail(`${path} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
}

// ---------------------------------------------------------------------------
// The campaign
// ---------------------------------------------------------------------------

/** Wavelength of the example beam, in um — the one unit here that is not mm. */
const WAVELENGTH_UM = 1.064;
/** Second-moment waist radius of the example beam, in mm. */
const W0_MM = 0.2;
/** Waist position in the measurement frame, in mm. */
const Z0_MM = 50;
/** Beam quality factor of the example beam. */
const M2 = 1.3;
/** Exposures per plane. Six is what the coupling gate asks a plane to carry. */
const REPEATS_PER_PLANE = 6;
/**
 * Seed of the campaign draw stream: the smallest integer that is not the
 * calibration seed and whose drawn campaign clears both gates below.
 *
 * It has to be fixed, and it has to differ from the calibration seed, because
 * sharing one would tie the scatter of the campaign to the scatter the ensemble
 * draws from it. It also has to be CHOSEN rather than taken, and the rule above
 * is the whole of the choosing: a repeat campaign trips the lack-of-fit alarm
 * of the fit in about one draw in twenty and the coupling gate in about one in
 * ten, purely by chance, and an example that lands on one of those would be an
 * example of a false alarm instead of the path it is shipped to show. Seed 2 is
 * the first candidate and needs no further search — the run refuses outright if
 * a seed ever stops clearing the gates, so the choice cannot rot unnoticed.
 */
const CAMPAIGN_DRAW_SEED = 2;
/** Seed of the calibration PRNG the ensemble and the aggregation share. */
const CALIBRATION_SEED = 1;
/**
 * Relative scatter of a single-exposure second moment.
 *
 * The frame noise model of this example declares a width scatter of 0.6 %; a
 * second moment is a width squared, so it scatters by twice that.
 */
const RELATIVE_MOMENT_SCATTER = 0.012;
/** Frame-to-frame scatter of the collected signal, relative. */
const RELATIVE_SIGNAL_SCATTER = 0.01;
/** Transverse pointing jitter at the waist, in mm. */
const POINTING_JITTER_MM = 0.002;
/** Angular pointing jitter about the waist, in rad; it grows the jitter with |z - z0|. */
const POINTING_TILT_RAD = 2e-6;
/** Standard error of a single centroid estimate per axis, in mm. */
const CENTROID_ERROR_MM = 0.0002;
/** Nominal collected signal of one exposure, in detector counts. */
const NOMINAL_SUM_COUNTS = 1_000_000;
/**
 * Plane positions, in Rayleigh lengths from the waist, in the order the plane
 * ids follow. The order is the one the example has always used, so `g0` keeps
 * naming the same plane as before; the computation order is canonical (by z)
 * regardless.
 */
const PLANE_OFFSETS_ZR = [-0.2, 0.2, -0.6, 0.6, -1.0, 1.0, -2.0, 2.0, -2.5, 2.5, -3.0, 3.0];
/**
 * Creation timestamp of the handed-off beam.
 *
 * Pinned, because it is the one field of the beam provenance that is pure
 * metadata: it enters no fingerprint and no digest, and a wall clock here would
 * break the byte-identity two runs of this script owe their caller.
 */
const CREATED_AT = "2026-09-23T12:00:00.000Z";

/** Far-field half angle of the example beam, in rad. */
const THETA_RAD = (M2 * (WAVELENGTH_UM / 1000)) / (Math.PI * W0_MM);
/** Rayleigh length of the example beam, in mm. */
const RAYLEIGH_MM = W0_MM / THETA_RAD;

/** Second moment of the example beam at z, in mm^2 — a width squared over four. */
function nominalSecondMomentMm2(zMm) {
  const dzMm = zMm - Z0_MM;
  return (W0_MM * W0_MM + THETA_RAD * THETA_RAD * dzMm * dzMm) / 4;
}

/**
 * Everything about an exposure that does not change between repeats.
 *
 * Camera, pixel pitch, axis mapping, radiometry, background method, region of
 * interest and the sweep report describe the SETUP, and a repeat measurement
 * does not re-decide any of them. Keeping them shared is what makes the drawn
 * fields the only difference between two exposures of one plane — which is
 * exactly the difference a repeat campaign is supposed to have.
 */
function frameSetup() {
  return {
    schemaVersion: "1",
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
  };
}

/**
 * The twelve plane groups of the shipped campaign, six drawn exposures each.
 *
 * The draw order is plane by plane and, within a plane, exposure by exposure;
 * the order is part of the contract, because the stream is consumed in it.
 */
export function buildCampaignGroups() {
  const normal = normalStream(mulberry32(CAMPAIGN_DRAW_SEED));
  const setup = frameSetup();
  return PLANE_OFFSETS_ZR.map((offsetZr, planeIndex) => {
    const zMm = Z0_MM + offsetZr * RAYLEIGH_MM;
    const nominalMm2 = nominalSecondMomentMm2(zMm);
    const momentScatterMm2 = RELATIVE_MOMENT_SCATTER * nominalMm2;
    // For a circular beam the cross moment of a second-moment estimate scatters
    // by 1/sqrt(2) of what the axial moments scatter by. Drawing it with the
    // same width would overstate the very quantity the coupling gate judges.
    const crossScatterMm2 = momentScatterMm2 / Math.SQRT2;
    // A pointing jitter that is a displacement at the waist and a tilt away
    // from it; both are small against the beam, as a usable campaign requires.
    const jitterMm = dmath.hypot(POINTING_JITTER_MM, POINTING_TILT_RAD * (zMm - Z0_MM));
    const frames = [];
    for (let repeat = 0; repeat < REPEATS_PER_PLANE; repeat += 1) {
      const covXxMm2 = nominalMm2 + momentScatterMm2 * normal();
      const covYyMm2 = nominalMm2 + momentScatterMm2 * normal();
      // Mean zero: the example beam is untilted, and its exposures scatter
      // around that, they do not sit beside it.
      const covXyMm2 = crossScatterMm2 * normal();
      const centroidXmm = jitterMm * normal();
      const centroidYmm = jitterMm * normal();
      const sumCounts = NOMINAL_SUM_COUNTS * (1 + RELATIVE_SIGNAL_SCATTER * normal());
      const sxMm2 = 4 * covXxMm2;
      const syMm2 = 4 * covYyMm2;
      const frame = {
        ...setup,
        frameId: `g${planeIndex}f${repeat}`,
        zMm,
        lab: {
          frame: "beamline-xy",
          centroidXmm,
          centroidYmm,
          covXxMm2,
          covYyMm2,
          covXyMm2,
        },
        widths: {
          wxMm: dmath.sqrt(sxMm2),
          wyMm: dmath.sqrt(syMm2),
          sxMm2,
          syMm2,
          d4SigmaXmm: 2 * dmath.sqrt(sxMm2),
          d4SigmaYmm: 2 * dmath.sqrt(syMm2),
        },
        signal: { sumCounts, absSumCounts: sumCounts, negativeFraction: 0, finiteFraction: 1 },
        noise: {
          sigmaBCounts: 4,
          scaleSource: "mad",
          available: true,
          mcRealizations: 64,
          decimationFactor: 1,
          centroidErrorCovMm2: [CENTROID_ERROR_MM * CENTROID_ERROR_MM, CENTROID_ERROR_MM * CENTROID_ERROR_MM, 0],
          // The background of this example is removed without a covariance
          // offset, so the debias is a zero and the intrinsic moment is the
          // measured one.
          covBiasMm2: [0, 0, 0],
          widthScatterPercentX: (100 * RELATIVE_MOMENT_SCATTER) / 2,
          widthScatterPercentY: (100 * RELATIVE_MOMENT_SCATTER) / 2,
          sVarianceMm4X: dmath.pow(RELATIVE_MOMENT_SCATTER * sxMm2, 2),
          sVarianceMm4Y: dmath.pow(RELATIVE_MOMENT_SCATTER * syMm2, 2),
          seed: 99,
          prng: "mulberry32-v1",
        },
        fingerprint: "",
        warnings: [],
      };
      frame.fingerprint = observationFingerprint(frame);
      frames.push(frame);
    }
    // Equal-time weighting: the exposures of a plane are one measurement
    // repeated, not a power series, so no energy weight is claimed for them.
    return { groupId: `g${planeIndex}`, zMm, frames, weighting: "equal" };
  });
}

/** The calibration of the stored ensemble: every family fixed, pinned seed. */
function fixedCalibration(seed) {
  return {
    pitchX: { kind: "fixed" },
    pitchY: { kind: "fixed" },
    wavelength: { kind: "fixed" },
    zOrigin: { kind: "fixed" },
    zScale: { kind: "fixed" },
    prng: { name: "mulberry32-v1", seed },
  };
}

// ---------------------------------------------------------------------------
// The coupling
// ---------------------------------------------------------------------------

/**
 * Dotted paths of every string field of `node` that is exactly `needle`.
 *
 * The walk is structural (arrays are indexed), so it also finds a field that a
 * future file layout has moved somewhere else: the coupling is decided by where
 * the value is, not by a hard-coded position in the document.
 */
function findValues(node, needle, path = "", found = []) {
  if (typeof node === "string") {
    if (node === needle) found.push(path);
    return found;
  }
  if (!node || typeof node !== "object") return found;
  if (Array.isArray(node)) {
    node.forEach((entry, index) => findValues(entry, needle, `${path}[${index}]`, found));
    return found;
  }
  for (const [key, value] of Object.entries(node)) {
    findValues(value, needle, path ? `${path}.${key}` : key, found);
  }
  return found;
}

// ---------------------------------------------------------------------------
// Build (pure calculation separated from file writes)
// ---------------------------------------------------------------------------

/**
 * Pure generator for both measured example archives (Plan v2 §3, §6).
 * Separated from file writes so that both Node and browser/Chromium engines
 * can execute and verify the exact same generator in memory.
 */
export function buildMeasuredExamples({ project, envelope, draws } = {}) {
  const projectObj = project ? JSON.parse(JSON.stringify(project)) : {};
  const envelopeObj = envelope ? JSON.parse(JSON.stringify(envelope)) : { input: {} };

  const oldSection = projectObj.measuredSource;
  const oldCampaign = oldSection?.campaign;
  const oldEnsemble = oldSection?.ensemble;
  const envelopeInput = envelopeObj.input;
  const oldEnvelopeEnsemble = envelopeInput?.ensemble;

  const oldIdentities = {
    "ensemble digest": oldEnsemble?.digest ?? "",
    "calibration digest": oldEnsemble?.calibrationDigest ?? "",
    "campaign fingerprint": oldCampaign?.campaignFingerprint ?? "",
    "fit fingerprint": oldCampaign?.fingerprint ?? "",
  };

  const oldEnvelopeDigest = oldEnvelopeEnsemble?.digest;
  if (oldIdentities["ensemble digest"] && oldEnvelopeDigest && oldIdentities["ensemble digest"] !== oldEnvelopeDigest) {
    throw new Error(`the two examples disagree before the run: ${oldIdentities["ensemble digest"]} vs ${oldEnvelopeDigest}`);
  }

  const oldReferences = new Map();
  for (const [label, value] of Object.entries(oldIdentities)) {
    if (value) {
      oldReferences.set(label, [
        ...findValues(projectObj, value).map((path) => ["examples/measured-source.modeforge.json", path]),
        ...findValues(envelopeObj, value).map((path) => ["examples/measured-envelope-propagation.headless.json", path]),
      ]);
    } else {
      oldReferences.set(label, []);
    }
  }

  const nDraws = draws ?? oldEnsemble?.nDraws ?? 2048;
  if (!Number.isInteger(nDraws) || nDraws <= 0) {
    throw new Error("measuredSource.ensemble.nDraws is not a positive integer");
  }

  const calibration = fixedCalibration(CALIBRATION_SEED);
  const rawGroups = buildCampaignGroups();

  const canonicalRaw = orderPlaneGroups(rawGroups);
  const groups = canonicalRaw.map((group, index) =>
    aggregateCausticPlaneGroup(group, { seed: (CALIBRATION_SEED ^ index) >>> 0, source: "intrinsic" }),
  );
  for (const group of groups) {
    if (group.planeStatus === "blocked") {
      throw new Error(`the drawn campaign produced a blocked plane group: ${group.groupId}`);
    }
    if (group.includedFrameIds.length < REPEATS_PER_PLANE) {
      throw new Error(`plane group ${group.groupId} aggregated ${group.includedFrameIds.length} of ${REPEATS_PER_PLANE} exposures`);
    }
  }

  const fit = fitAggregatedCampaign({
    groups,
    wavelengthUm: WAVELENGTH_UM,
    zRefMm: canonicalRaw[canonicalRaw.length - 1].zMm,
    source: "intrinsic",
    fitWeighting: "ols",
    calibration,
  });
  if (fit.includedGroupIds.length !== groups.length) {
    throw new Error(`the fit dropped ${groups.length - fit.includedGroupIds.length} plane group(s) of the drawn campaign`);
  }
  if (fit.x.fitStatus !== "ready" || fit.y.fitStatus !== "ready") {
    throw new Error(`the drawn campaign does not fit: x ${fit.x.fitStatus}, y ${fit.y.fitStatus}`);
  }

  const axisModel = assessRecoveryAxisModel({
    fit,
    evidence: {
      schemaVersion: "1",
      source: "intrinsic",
      groups: canonicalRaw,
      nominalGroups: groups,
      aggregationOptions: { calibration, campaignFingerprint: fit.campaignFingerprint, fitFingerprint: fit.fingerprint },
    },
    axesDeclared: "lab-decoupled",
  });
  if (axisModel.status !== "compatible-assumption") {
    throw new Error(
      `the coupling gate does not clear the drawn campaign: ${axisModel.status}` +
        `${axisModel.reasons.length > 0 ? ` (${axisModel.reasons.join(", ")})` : ""}`,
    );
  }

  const ensemble = generateMeasuredSourceEnsemble({ fit, groups, calibration, draws: nDraws });
  if (typeof ensemble.calibrationDigest !== "string" || ensemble.calibrationDigest.length === 0) {
    throw new Error("the regenerated ensemble carries no calibration digest");
  }
  if (ensemble.uncertaintyStatus !== "complete") {
    throw new Error(`the regenerated ensemble is ${ensemble.uncertaintyStatus}, not complete`);
  }

  const beam = createMeasuredMomentBeam(fit, { ensemble, createdAt: CREATED_AT });

  const newIdentities = {
    "ensemble digest": ensemble.digest,
    "calibration digest": ensemble.calibrationDigest,
    "campaign fingerprint": fit.campaignFingerprint,
    "fit fingerprint": fit.fingerprint,
  };

  projectObj.beam = beam;
  projectObj.measuredSource = {
    schemaVersion: "1",
    ensemble,
    campaign: { ...fit, groups, frameGroups: canonicalRaw },
  };
  if (envelopeObj.input) {
    envelopeObj.input.beam = beam;
    envelopeObj.input.ensemble = ensemble;
  }

  const stale = [];
  for (const [label, value] of Object.entries(oldIdentities)) {
    if (!value || value === newIdentities[label]) continue;
    for (const path of findValues(projectObj, value)) {
      stale.push(`examples/measured-source.modeforge.json ${path} still carries the old ${label}`);
    }
    for (const path of findValues(envelopeObj, value)) {
      stale.push(`examples/measured-envelope-propagation.headless.json ${path} still carries the old ${label}`);
    }
  }
  if (stale.length > 0) throw new Error(stale.join("; "));

  let moved = 0;
  for (const [label, value] of Object.entries(oldIdentities)) {
    const next = newIdentities[label];
    if (value && value !== next) moved += 1;
  }

  return {
    project: projectObj,
    envelope: envelopeObj,
    beam,
    ensemble,
    fit,
    groups,
    canonicalRaw,
    axisModel,
    oldIdentities,
    newIdentities,
    oldReferences,
    moved,
  };
}

export { buildMeasuredExamples as generateMeasuredExamples };

// ---------------------------------------------------------------------------
// CLI Execution
// ---------------------------------------------------------------------------

async function runCli() {
  const project = requireObject(await readJson(projectPath), "the project example");
  const envelope = requireObject(await readJson(envelopePath), "the envelope example");

  const oldSection = requireObject(project.measuredSource, "measuredSource");
  const oldCampaign = requireObject(oldSection.campaign, "measuredSource.campaign");
  const oldEnsemble = requireObject(oldSection.ensemble, "measuredSource.ensemble");
  const envelopeInput = requireObject(envelope.input, "input");
  const oldEnvelopeEnsemble = requireObject(envelopeInput.ensemble, "input.ensemble");

  const oldIdentities = {
    "ensemble digest": requireString(oldEnsemble.digest, "measuredSource.ensemble.digest"),
    "calibration digest": requireString(oldEnsemble.calibrationDigest, "measuredSource.ensemble.calibrationDigest"),
    "campaign fingerprint": requireString(oldCampaign.campaignFingerprint, "measuredSource.campaign.campaignFingerprint"),
    "fit fingerprint": requireString(oldCampaign.fingerprint, "measuredSource.campaign.fingerprint"),
  };
  const oldEnvelopeDigest = requireString(oldEnvelopeEnsemble.digest, "input.ensemble.digest");
  if (oldIdentities["ensemble digest"] !== oldEnvelopeDigest) {
    fail(`the two examples disagree before the run: ${oldIdentities["ensemble digest"]} vs ${oldEnvelopeDigest}`);
  }

  const result = buildMeasuredExamples({ project, envelope, draws: oldEnsemble.nDraws });

  await writeFile(projectPath, `${JSON.stringify(result.project, null, 2)}\n`, "utf8");
  await writeFile(envelopePath, `${JSON.stringify(result.envelope, null, 2)}\n`, "utf8");

  console.log(`plane groups:             ${result.groups.length}`);
  console.log(`exposures per plane:      ${REPEATS_PER_PLANE} (campaign draw seed ${CAMPAIGN_DRAW_SEED})`);
  console.log(`fit w0 / z0 / M^2 (x):    ${result.fit.x.w0Mm} mm / ${result.fit.x.z0Mm} mm / ${result.fit.x.m2}`);
  console.log(`fit w0 / z0 / M^2 (y):    ${result.fit.y.w0Mm} mm / ${result.fit.y.z0Mm} mm / ${result.fit.y.m2}`);
  console.log(`coupling gate:            ${result.axisModel.status} (evidence ${result.axisModel.evidenceDigest})`);
  for (const [label, value] of Object.entries(result.oldIdentities)) {
    const next = result.newIdentities[label];
    const unchanged = value === next;
    console.log(`${`${label}:`.padEnd(26)}${value}`);
    console.log(`${"".padEnd(26)}-> ${next}${unchanged ? " (unchanged)" : ""}`);
    for (const [file, path] of result.oldReferences.get(label) || []) {
      console.log(`  referenced by: ${file} ${path}`);
    }
  }
  console.log(
    result.moved === 0
      ? "Kopplung bestaetigt: keine Identitaet hat sich bewegt, beide Beispieldateien bleiben gekoppelt."
      : `Kopplung nachgezogen: ${result.moved} Identitaet(en) sind gewandert, keine veraltete Referenz bleibt zurueck.`,
  );
  console.log(`written: ${projectPath}`);
  console.log(`written: ${envelopePath}`);
}

const isDirectCli =
  Boolean(process.argv[1]) &&
  (fileURLToPath(import.meta.url) === resolve(process.argv[1]) ||
    import.meta.url === pathToFileURL(resolve(process.argv[1])).href);

if (isDirectCli) {
  runCli().catch((err) => {
    fail(err instanceof Error ? err.message : String(err));
  });
}

import assert from "node:assert/strict";
import test from "node:test";
import { umToMm } from "../../packages/core/src/index.ts";
import type {
  CampaignCalibration,
  CausticCampaignFit,
  CausticPlaneGroup,
  CausticPlaneGroup as PlaneGroup,
} from "../../packages/caustic/src/contracts.ts";
import {
  bytesToBase64,
  decodeEnsembleTuples,
  ensembleCalibrationDigestOf,
  generateMeasuredSourceEnsemble,
} from "../../packages/caustic/src/ensemble.ts";
import { simulateMeasuredBeamEnsemble } from "../../packages/caustic/src/envelope.ts";
import { planeGroupFingerprint } from "../../packages/caustic/src/fingerprint.ts";
import { validateMeasuredSource } from "../../packages/caustic/src/project.ts";

// ---------------------------------------------------------------------------
// H-01: a tuple is propagated with the calibration draw it was FITTED with.
//
// The six moment columns live in the DRAWN measurement coordinate and against
// the DRAWN wavelength, so the propagation of a tuple has to use the tuple's
// own wavelength and its own coordinate of the reference plane. These tests
// pin that consistency analytically: the propagated radius is compared with the
// radius that follows from the tuple's FITTED quantities and its own stored
// calibration draw, not with a value produced by the same code path.
//
// The propagation input therefore carries the campaign reference plane `zRefMm`
// as well: the envelope refuses to propagate an ensemble whose reference plane
// is unknown, because a tuple can only be placed in the beamline frame against
// `zScale * zRefMm + zOffsetMm`. The fixture below has no beam provenance, so
// every call in this file passes `zRefMm` explicitly.
// ---------------------------------------------------------------------------

const wavelengthUm = 1.064;
const wavelengthMmNominal = umToMm(wavelengthUm);
const w0Mm = 0.2;
const m2Nominal = 1.3;
const z0Mm = 50;

/** Relative tolerance of the radius comparison (named, not implicit). */
const RADIUS_RELATIVE_TOLERANCE = 1e-9;

const thetaNominal = (m2Nominal * wavelengthMmNominal) / (Math.PI * w0Mm);
const aNominal = thetaNominal * thetaNominal;
const bNominal = -2 * aNominal * z0Mm;
const cNominal = w0Mm * w0Mm + aNominal * z0Mm * z0Mm;
const zRMm = w0Mm / thetaNominal;

const designZmm = [0.2, 0.6, 1.0, 2.0, 2.5, 3.0]
  .flatMap((factor) => [z0Mm - factor * zRMm, z0Mm + factor * zRMm])
  .sort((left, right) => left - right);
const zRefMm = Math.max(...designZmm);

function sAt(zMm: number): number {
  return aNominal * zMm * zMm + bNominal * zMm + cNominal;
}

/**
 * Plane groups that sit EXACTLY on the noiseless quadratic: the per-draw refit
 * of every draw therefore returns the same a, b, c, so the whole difference
 * between the draws is the calibration vector and nothing else.
 */
function noiselessGroups(): CausticPlaneGroup[] {
  return designZmm.map((zMm, index) => {
    const s = sAt(zMm);
    const group: PlaneGroup = {
      schemaVersion: "1",
      groupId: `g${index}`,
      zMm,
      frameCount: 1,
      includedFrameIds: [`g${index}-f0`],
      excludedFrames: [],
      weights: [1],
      intrinsic: { covMm2: [s / 4, s / 4, 0], centroidMm: [0, 0] },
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
        x: { valueMm2: s, varianceMm4: 0, varianceSource: "frame-null", sSource: "intrinsic" },
        y: { valueMm2: s, varianceMm4: 0, varianceSource: "frame-null", sSource: "intrinsic" },
      },
      planeStatus: "usable",
      planeReasons: [],
      fingerprint: "",
      warnings: [],
    };
    return { ...group, fingerprint: planeGroupFingerprint(group) };
  });
}

function minimalFit(groups: readonly CausticPlaneGroup[]): CausticCampaignFit {
  const axis = { axis: "x", fitStatus: "ready" } as unknown as CausticCampaignFit["x"];
  return {
    schemaVersion: "1",
    x: axis,
    y: { ...axis, axis: "y" },
    xyDiagnostic: null,
    sigmaAtRef: { x: [0, 0, 0], y: [0, 0, 0] },
    includedGroupIds: groups.map((group) => group.groupId),
    excludedGroups: [],
    campaignPlaneStatus: "usable",
    source: "intrinsic",
    wavelengthUm,
    zRefMm,
    campaignFingerprint: "campaign",
    fingerprint: "fit",
    warnings: [],
  };
}

/** Active wavelength tolerance AND an active z offset; nothing else moves. */
function calibrationWithDrift(seed: number): CampaignCalibration {
  return {
    pitchX: { kind: "fixed" },
    pitchY: { kind: "fixed" },
    wavelength: { kind: "rectangular", halfWidth: 0.05 },
    zOrigin: { kind: "rectangular", halfWidth: 5 },
    zScale: { kind: "fixed" },
    prng: { name: "mulberry32-v1", seed },
  };
}

const groups = noiselessGroups();
const fit = minimalFit(groups);
const calibration = calibrationWithDrift(1);
const ensemble = generateMeasuredSourceEnsemble({ fit, groups, calibration });
const components = [{ id: "gap", kind: "free-space" as const, lengthMm: 60 }];
const beam = {
  kind: "moment" as const,
  wavelengthUm,
  d4SigmaDiameterXmm: 2 * w0Mm,
  waistPositionXmm: z0Mm - zRefMm,
  m2x: m2Nominal,
  powerW: 5,
};

/** Nearest-rank index of the p quantile, as the implementation defines it. */
function quantileAt(sorted: number[], p: number): number {
  const count = sorted.length;
  const rank = Math.ceil(p * count);
  return sorted[Math.min(count - 1, Math.max(0, rank - 1))];
}

/**
 * Radius of one tuple at beamline z, derived ONLY from its stored moment
 * columns and its stored calibration draw: w(z) = w_0 sqrt(1 + ((z - z_w)/z_R)^2)
 * with z_w = z_0* - zRef* and z_R = pi w_0^2 / (M^2* lambda*).
 */
function radiusOfDraw(
  draw: number,
  zBeamlineMm: number,
  tuples: ReturnType<typeof decodeEnsembleTuples>,
  wavelengthColumUm: Float64Array,
  zOffsetColumnMm: Float64Array,
): number {
  const drawW0 = tuples.w0xMm[draw];
  const drawM2 = tuples.m2x[draw];
  const drawLambdaMm = umToMm(wavelengthColumUm[draw]);
  const drawWaistZmm = tuples.z0xMm[draw] - (zRefMm + zOffsetColumnMm[draw]);
  const drawRayleighMm = (Math.PI * drawW0 * drawW0) / (drawM2 * drawLambdaMm);
  const distanceMm = zBeamlineMm - drawWaistZmm;
  return drawW0 * Math.sqrt(1 + (distanceMm / drawRayleighMm) ** 2);
}

test("H-01: the tuples carry the drawn wavelength and the drawn z map", () => {
  assert.equal(ensemble.schemaVersion, "2");
  assert.equal(ensemble.validCount, 2048);
  assert.equal(typeof ensemble.calibrationDigest, "string");
  assert.equal(ensemble.calibrationDigest, ensembleCalibrationDigestOf(ensemble));
  const tuples = decodeEnsembleTuples(ensemble);
  assert.ok(tuples.wavelengthUm !== undefined);
  assert.ok(tuples.zScale !== undefined);
  assert.ok(tuples.zOffsetMm !== undefined);
  const drawnWavelength = tuples.wavelengthUm as Float64Array;
  const drawnZOffset = tuples.zOffsetMm as Float64Array;
  for (let draw = 0; draw < tuples.count; draw += 1) {
    // The rectangular wavelength family is drawn on [wavelength - h, + h].
    assert.ok(Math.abs(drawnWavelength[draw] - wavelengthUm) <= 0.05 + 1e-12);
    assert.ok(Math.abs(drawnZOffset[draw]) <= 5 + 1e-12);
  }
  // The drawn wavelength is not the nominal one for every tuple, otherwise the
  // consistency check below would be vacuous.
  assert.ok(drawnWavelength.some((value) => Math.abs(value - wavelengthUm) > 1e-3));
});

test("H-01: the propagated divergence follows M2 * lambda* of the tuple", () => {
  const pass = simulateMeasuredBeamEnsemble({
    beam,
    source: { kind: "ensemble", ensemble },
    components,
    zRefMm,
  });
  assert.equal(pass.propagationStatus, "modeled");
  assert.equal(pass.draws.sourceValid, ensemble.validCount);
  const bands = pass.bands as NonNullable<typeof pass.bands>;
  const last = bands.zGridMm.length - 1;
  const zBeamlineMm = bands.zGridMm[last];
  assert.ok(zBeamlineMm > 0);

  const tuples = decodeEnsembleTuples(ensemble);
  const drawnWavelength = tuples.wavelengthUm as Float64Array;
  const drawnZOffset = tuples.zOffsetMm as Float64Array;

  const radii = Array.from({ length: tuples.count }, (_unused, draw) =>
    radiusOfDraw(draw, zBeamlineMm, tuples, drawnWavelength, drawnZOffset),
  );
  const expected = radii.slice().sort((left, right) => left - right);
  const expectedQ025 = quantileAt(expected, 0.025);
  const expectedQ975 = quantileAt(expected, 0.975);
  assert.ok(
    Math.abs(bands.x.q025[last] - expectedQ025) <= RADIUS_RELATIVE_TOLERANCE * expectedQ025,
    `q025 at z = ${zBeamlineMm}: propagated ${bands.x.q025[last]}, tuple geometry ${expectedQ025}`,
  );
  assert.ok(
    Math.abs(bands.x.q975[last] - expectedQ975) <= RADIUS_RELATIVE_TOLERANCE * expectedQ975,
    `q975 at z = ${zBeamlineMm}: propagated ${bands.x.q975[last]}, tuple geometry ${expectedQ975}`,
  );

  // Discriminating counter-check: the same radii with the NOMINAL wavelength
  // put into the divergence. A propagation that still used `beam.wavelengthUm`
  // would land on this number instead of the one asserted above, so this test
  // fails when the nominal wavelength is reintroduced.
  const nominalLambdaRadii = Array.from({ length: tuples.count }, (_unused, draw) => {
    const drawW0 = tuples.w0xMm[draw];
    const drawM2 = tuples.m2x[draw];
    const drawWaistZmm = tuples.z0xMm[draw] - (zRefMm + drawnZOffset[draw]);
    const drawRayleighMm = (Math.PI * drawW0 * drawW0) / (drawM2 * wavelengthMmNominal);
    return drawW0 * Math.sqrt(1 + ((zBeamlineMm - drawWaistZmm) / drawRayleighMm) ** 2);
  });
  const alternativeQ975 = quantileAt(
    nominalLambdaRadii.sort((left, right) => left - right),
    0.975,
  );
  assert.ok(
    Math.abs(alternativeQ975 - bands.x.q975[last]) > 1e-4 * bands.x.q975[last],
    "the nominal-wavelength alternative is indistinguishable from the propagated band",
  );
});

test("H-01: a tampered drawn calibration is caught before the propagation", () => {
  const decoded = decodeEnsembleTuples(ensemble);
  const offsets = Float64Array.from(decoded.zOffsetMm as Float64Array);
  offsets[0] += 1;
  const tampered = {
    ...ensemble,
    tuples: { ...ensemble.tuples, zOffsetMm: bytesToBase64(new Uint8Array(offsets.buffer)) },
  };
  assert.notEqual(ensembleCalibrationDigestOf(tampered), ensemble.calibrationDigest);
  assert.throws(
    () =>
      simulateMeasuredBeamEnsemble({
        beam,
        source: { kind: "ensemble", ensemble: tampered },
        components,
        zRefMm,
      }),
    /calibration digest does not match/,
  );
});

test("H-01: a version-1 ensemble stays readable but is not propagated silently", () => {
  const { wavelengthUm: _w, zScale: _s, zOffsetMm: _o, ...sixColumns } = ensemble.tuples;
  const legacy = { ...ensemble, schemaVersion: "1" as const, tuples: { ...sixColumns } };

  // Readable: the moment columns and the moment digest are untouched, so the
  // old file keeps its value and its beam provenance stays coupled.
  const validation = validateMeasuredSource({
    schemaVersion: "1",
    ensemble: legacy,
    campaign: minimalFit(groups),
  });
  assert.equal(validation.ok, true, validation.errors.join("; "));
  assert.equal(validation.migration.propagatable, false);
  assert.ok(validation.migration.reasons.includes("ensemble-tuples-without-drawn-calibration"));
  const legacyTuples = decodeEnsembleTuples(legacy);
  assert.equal(legacyTuples.count, ensemble.validCount);
  assert.equal(legacyTuples.wavelengthUm, undefined);
  assert.equal(legacyTuples.zScale, undefined);
  assert.equal(legacyTuples.zOffsetMm, undefined);

  // Not propagated: a version-1 tuple has no drawn calibration, so the
  // envelope refuses it instead of mixing the nominal geometry into it.
  assert.throws(
    () =>
      simulateMeasuredBeamEnsemble({
        beam,
        source: { kind: "ensemble", ensemble: legacy },
        components,
        zRefMm,
      }),
    /no drawn calibration columns/,
  );

  // And an old tuple block must not masquerade as a new one: the declared
  // version and the carried columns have to agree.
  const masquerade = validateMeasuredSource({
    schemaVersion: "1",
    ensemble: { ...legacy, schemaVersion: "2" as const },
    campaign: minimalFit(groups),
  });
  assert.equal(masquerade.ok, false);
  assert.ok(
    masquerade.errors.some((error) => error.includes("tuple block carries the layout of version")),
    masquerade.errors.join("; "),
  );
});

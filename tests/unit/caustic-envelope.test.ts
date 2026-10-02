import assert from "node:assert/strict";
import test from "node:test";
import { umToMm } from "../../packages/core/src/index.ts";
import type { BeamlineComponent } from "../../packages/core/src/index.ts";
import { simulateBeamline } from "../../packages/optics/src/index.ts";
import type {
  CampaignCalibration,
  CausticPlaneGroup,
  MeasuredSourceEnsemble,
} from "../../packages/caustic/src/contracts.ts";
import {
  bytesToBase64,
  decodeEnsembleTuples,
  ensembleDigestOf,
  generateMeasuredSourceEnsemble,
} from "../../packages/caustic/src/ensemble.ts";
import {
  MIN_SURVIVORS,
  beamlineLengthMm,
  decideClipping,
  segmentComponents,
  simulateMeasuredBeamEnsemble,
} from "../../packages/caustic/src/envelope.ts";
import { planeGroupFingerprint } from "../../packages/caustic/src/fingerprint.ts";
import { fitAggregatedCampaign } from "../../packages/caustic/src/fit.ts";
import { createMeasuredMomentBeam } from "../../packages/caustic/src/source.ts";

// ---------------------------------------------------------------------------
// Ensemble propagation (Plan v6 §8.3, §7.4 union input; oracle O-8.3).
// ---------------------------------------------------------------------------

const wavelengthUm = 1.064;
const lambdaMm = umToMm(wavelengthUm);
const truth = { w0Mm: 0.2, m2: 1.3, z0Mm: 50 };
const theta = (truth.m2 * lambdaMm) / (Math.PI * truth.w0Mm);
const aTrue = theta * theta;
const bTrue = -2 * aTrue * truth.z0Mm;
const cTrue = truth.w0Mm * truth.w0Mm + aTrue * truth.z0Mm * truth.z0Mm;
const zRMm = truth.w0Mm / theta;
const relativeScatter = 0.012;

const designZ = [0.2, 0.6, 1.0, 2.0, 2.5, 3.0]
  .flatMap((factor) => [truth.z0Mm - factor * zRMm, truth.z0Mm + factor * zRMm])
  .sort((left, right) => left - right);
const zRefMm = Math.max(...designZ);

function makePlaneGroup(index: number, zMm: number): CausticPlaneGroup {
  const s = aTrue * zMm * zMm + bTrue * zMm + cTrue;
  const group: CausticPlaneGroup = {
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
      x: { valueMm2: s, varianceMm4: (relativeScatter * s) ** 2, varianceSource: "frame-null", sSource: "intrinsic" },
      y: { valueMm2: s, varianceMm4: (relativeScatter * s) ** 2, varianceSource: "frame-null", sSource: "intrinsic" },
    },
    planeStatus: "usable",
    planeReasons: [],
    fingerprint: "",
    warnings: [],
  };
  return { ...group, fingerprint: planeGroupFingerprint(group) };
}

const groups = designZ.map((zMm, index) => makePlaneGroup(index, zMm));

function calibrationWithSeed(seed: number): CampaignCalibration {
  return {
    pitchX: { kind: "fixed" },
    pitchY: { kind: "fixed" },
    wavelength: { kind: "fixed" },
    zOrigin: { kind: "fixed" },
    zScale: { kind: "fixed" },
    prng: { name: "mulberry32-v1", seed },
  };
}

function campaignChain(seed = 1) {
  const calibration = calibrationWithSeed(seed);
  const fit = fitAggregatedCampaign({
    groups,
    wavelengthUm,
    zRefMm,
    source: "intrinsic",
    fitWeighting: "ols",
    calibration,
  });
  const ensemble = generateMeasuredSourceEnsemble({ fit, groups, calibration });
  const beam = createMeasuredMomentBeam(fit, {
    powerW: 5,
    ensemble,
    createdAt: "2026-09-05T00:00:00.000Z",
  });
  return { calibration, fit, ensemble, beam };
}

/** Six components, one of them carrying a clear aperture. */
function beamline(apertureRadiusMm: number): BeamlineComponent[] {
  return [
    { id: "gap-in", kind: "free-space", lengthMm: 100 },
    { id: "lens", kind: "thin-lens", focalLengthMm: 150, apertureRadiusMm },
    { id: "gap-mid", kind: "free-space", lengthMm: 200 },
    { id: "window", kind: "slab", thicknessMm: 10, refractiveIndex: 1.5, apertureRadiusMm: 12 },
    { id: "gap-out", kind: "free-space", lengthMm: 150 },
    { id: "stop", kind: "aperture", apertureRadiusMm: 12 },
  ];
}

// ---------------------------------------------------------------------------
// §8.3 z grid
// ---------------------------------------------------------------------------

test("§8.3: free-space components are segmented onto zStepMm without moving anything", () => {
  const components = beamline(20);
  assert.equal(beamlineLengthMm(components), 460);
  const segmented = segmentComponents(components, 460 / 200);
  // Only free space is segmented; components with internal geometry are not.
  assert.equal(segmented.filter((component) => component.kind === "slab").length, 1);
  // The segment lengths add up to the original length; the accumulation of a
  // whole beamline keeps that to a rounding error, so nothing downstream moves.
  assert.ok(Math.abs(beamlineLengthMm(segmented) - 460) < 1e-9);
  const gapIn = segmented.filter((component) => component.id.startsWith("gap-in#"));
  assert.equal(gapIn.length, Math.ceil(100 / (460 / 200)));
  assert.equal(
    gapIn.reduce((sum, component) => sum + (component.kind === "free-space" ? component.lengthMm : 0), 0),
    100,
  );
  assert.ok(
    gapIn.every((component) => component.kind === "free-space" && component.lengthMm <= 460 / 200 + 1e-12),
  );
  // A refractive index on a free-space span survives the split.
  const indexed = segmentComponents([{ id: "medium", kind: "free-space", lengthMm: 10, refractiveIndex: 1.5 }], 1);
  assert.equal(indexed.length, 10);
  for (const component of indexed) {
    assert.equal(component.kind === "free-space" ? component.refractiveIndex : undefined, 1.5);
  }
  assert.throws(() => segmentComponents(components, 0), /positive step/);
});

test("§8.3: nominal and every draw share one z grid, and the nominal envelope is the beam's own", () => {
  const { beam, ensemble } = campaignChain();
  const components = beamline(20);
  const result = simulateMeasuredBeamEnsemble({ beam, source: { kind: "ensemble", ensemble }, components });
  const grid = result.bands?.zGridMm as number[];
  assert.equal(result.nominal.zGridMm, grid);
  // 197 free-space segments (each span rounds its own count up), the slab and
  // the start point; the zero-length elements add no grid point.
  assert.equal(grid.length, 199);
  assert.equal(grid[0], 0);
  assert.ok(Math.abs((grid.at(-1) as number) - 460) < 1e-9);
  for (let index = 1; index < grid.length; index += 1) assert.ok(grid[index] > grid[index - 1]);

  // The nominal result is `simulateBeamline` on the segmented layout.
  const reference = simulateBeamline({
    version: "0.1",
    beam,
    components: segmentComponents(components, 460 / 200),
    zStepMm: 460 / 200,
  });
  assert.deepEqual(result.nominal.zGridMm, reference.zGridMm);
  assert.deepEqual(result.nominal.envelope.radiusXmm, reference.envelope.radiusXmm);

  // The bands bracket the nominal envelope where nothing is clipped.
  const bands = result.bands as NonNullable<typeof result.bands>;
  assert.equal(bands.x.q16.length, grid.length);
  for (let index = 0; index < grid.length; index += 1) {
    const nominalRadius = result.nominal.envelope.radiusXmm[index];
    assert.ok(bands.x.q025[index] <= bands.x.q16[index]);
    assert.ok(bands.x.q16[index] <= bands.x.q84[index]);
    assert.ok(bands.x.q84[index] <= bands.x.q975[index]);
    assert.ok(
      bands.x.q025[index] <= nominalRadius * 1.02 && bands.x.q975[index] >= nominalRadius * 0.98,
      `band at index ${index} does not bracket the nominal radius`,
    );
  }
  assert.equal(bands.x.suppressedFromIndex, null);
  assert.equal(result.propagationStatus, "modeled");
  assert.equal(result.clippingRisk, 0);
  assert.equal(result.draws.sourceValid, ensemble.validCount);
  assert.equal(result.draws.sourceInvalid, ensemble.invalidCount);
  assert.equal(result.draws.boundaryTruncated, 0);
});

// ---------------------------------------------------------------------------
// O-8.3 — the clipping decision
// ---------------------------------------------------------------------------

test("O-8.3: 3 % clipped draws stay conditional, 10 % suppress the band from that plane", () => {
  const sourceValid = 2048;
  const threePercent = decideClipping({
    sourceValid,
    survivors: [sourceValid, Math.round(0.97 * sourceValid), Math.round(0.97 * sourceValid)],
  });
  assert.equal(threePercent.propagationStatus, "conditional-no-clipping");
  assert.ok(Math.abs(threePercent.clippingRisk - 0.03) < 1e-3, `risk ${threePercent.clippingRisk}`);
  assert.equal(threePercent.suppressFromPlaneIndex, null);

  const tenPercent = decideClipping({
    sourceValid,
    survivors: [sourceValid, Math.round(0.9 * sourceValid), Math.round(0.9 * sourceValid)],
  });
  assert.equal(tenPercent.propagationStatus, "clipping-unmodeled");
  assert.ok(Math.abs(tenPercent.clippingRisk - 0.1) < 1e-3, `risk ${tenPercent.clippingRisk}`);
  assert.equal(tenPercent.suppressFromPlaneIndex, 1);

  // 500 survivors are below the 512 policy floor, so the band is suppressed
  // even though the risk alone would not decide it.
  const fewSurvivors = decideClipping({ sourceValid: 520, survivors: [520, 500] });
  assert.equal(fewSurvivors.propagationStatus, "clipping-unmodeled");
  assert.equal(fewSurvivors.suppressFromPlaneIndex, 1);
  assert.ok(fewSurvivors.clippingRisk <= 0.05, `risk ${fewSurvivors.clippingRisk}`);
  assert.equal(MIN_SURVIVORS, 512);
  // With 512 survivors the same risk stays conditional.
  const atFloor = decideClipping({ sourceValid: 520, survivors: [520, 512] });
  assert.equal(atFloor.propagationStatus, "conditional-no-clipping");

  // No clipping at all is `modeled`; the risk is the maximum over the planes.
  assert.equal(decideClipping({ sourceValid, survivors: [sourceValid, sourceValid] }).propagationStatus, "modeled");
  const growing = decideClipping({ sourceValid: 1000, survivors: [1000, 990, 900] });
  assert.ok(Math.abs(growing.clippingRisk - 0.1) < 1e-12);
  assert.deepEqual(growing.risks, [0, 0.01, 0.1]);
});

test("O-8.3: a tight aperture suppresses the downstream band and counts the clipped draws", () => {
  const { beam, ensemble } = campaignChain();
  // The nominal beam reaches 0.844 mm at the lens (waist 0.2 mm, 4.1 z_R
  // upstream), so a 0.84 mm clear radius clips a large part of the ensemble
  // right there.
  const components = beamline(0.84);
  const result = simulateMeasuredBeamEnsemble({ beam, source: { kind: "ensemble", ensemble }, components });
  assert.equal(result.propagationStatus, "clipping-unmodeled");
  assert.ok(result.clippingRisk > 0.05, `risk ${result.clippingRisk}`);
  const bands = result.bands as NonNullable<typeof result.bands>;
  const suppressed = bands.x.suppressedFromIndex as number;
  assert.ok(suppressed !== null && suppressed >= 0);
  for (let index = suppressed; index < bands.x.q16.length; index += 1) {
    assert.ok(Number.isNaN(bands.x.q16[index]));
    assert.ok(Number.isNaN(bands.y.q975[index]));
  }
  for (let index = 0; index < suppressed; index += 1) assert.ok(Number.isFinite(bands.x.q16[index]));

  // Every aperture plane is reported, the lens plane carries the clipping.
  const lens = result.draws.clippedPerPlane.find((plane) => plane.componentId === "lens");
  assert.ok(lens !== undefined);
  assert.ok((lens as { clipped: number }).clipped > 0);
  assert.equal(
    result.draws.clippedPerPlane.every((plane) => plane.survivors <= result.draws.sourceValid),
    true,
  );
  // survivors are monotonically non-increasing along the beamline.
  for (let index = 1; index < result.draws.clippedPerPlane.length; index += 1) {
    assert.ok(result.draws.clippedPerPlane[index].survivors <= result.draws.clippedPerPlane[index - 1].survivors);
  }
  assert.ok(result.warnings.some((entry) => entry.code === "CAUSTIC_APERTURE_CLIPPING_RISK"));
});

test("§8.2/§8.3: the plane list comes from aperturePlanes, duplicates from a slab included", () => {
  const { beam, ensemble } = campaignChain();
  const result = simulateMeasuredBeamEnsemble({
    beam,
    source: { kind: "ensemble", ensemble },
    components: beamline(20),
  });
  const planes = result.nominal.aperturePlanes ?? [];
  assert.equal(result.draws.clippedPerPlane.length, planes.length);
  result.draws.clippedPerPlane.forEach((entry, index) => {
    assert.equal(entry.componentId, planes[index].componentId);
    assert.equal(entry.surfaceIndex, planes[index].surfaceIndex);
  });
  // The slab reports entry, both surfaces and exit; the entry plane and
  // surface 0 sit at the same z (1B-B: duplicates are allowed here, the
  // survivor count is a maximum over planes and is unaffected).
  const slabPlanes = planes.filter((plane) => plane.componentId === "window");
  assert.equal(slabPlanes.length, 4);
  assert.equal(slabPlanes[0].zMm, slabPlanes[1].zMm);
  assert.equal(slabPlanes[1].refractiveIndex, 1.5);
});

// ---------------------------------------------------------------------------
// §7.4 — the union input and the provenance coupling
// ---------------------------------------------------------------------------

test("§7.4: the campaign branch generates the same ensemble as the stored one", () => {
  const { beam, ensemble, fit, calibration } = campaignChain();
  const components = beamline(20);
  const stored = simulateMeasuredBeamEnsemble({
    beam,
    source: { kind: "ensemble", ensemble },
    components,
  });
  const fromCampaign = simulateMeasuredBeamEnsemble({
    beam,
    source: { kind: "campaign", fit, groups, calibration },
    components,
  });
  assert.deepEqual(fromCampaign.bands?.x.q975, stored.bands?.x.q975);
  assert.deepEqual(fromCampaign.draws, stored.draws);
  assert.equal(fromCampaign.propagationStatus, stored.propagationStatus);
  assert.equal(fromCampaign.warnings.length, stored.warnings.length);
});

test("§7.3: a provenance pointing at another ensemble is reported as detached", () => {
  const { beam, ensemble } = campaignChain();
  const other = campaignChain(2).ensemble;
  assert.notEqual(other.digest, ensemble.digest);
  assert.equal(beam.kind === "moment" ? beam.provenance?.ensembleDigest : undefined, ensemble.digest);

  const result = simulateMeasuredBeamEnsemble({
    beam,
    source: { kind: "ensemble", ensemble: other },
    components: beamline(20),
  });
  assert.ok(result.warnings.some((entry) => entry.code === "CAUSTIC_PROVENANCE_DETACHED"));

  // The matching ensemble raises no detach warning.
  const matched = simulateMeasuredBeamEnsemble({
    beam,
    source: { kind: "ensemble", ensemble },
    components: beamline(20),
  });
  assert.equal(matched.warnings.some((entry) => entry.code === "CAUSTIC_PROVENANCE_DETACHED"), false);
});

test("§7.5: the drawn sources sit at z0 - zRef and carry the campaign wavelength", () => {
  const { beam, ensemble, fit } = campaignChain();
  assert.equal(beam.kind, "moment");
  if (beam.kind !== "moment") return;
  assert.equal(beam.provenance?.zRefMm, zRefMm);
  assert.ok(Math.abs(beam.waistPositionXmm - (fit.x.z0Mm - zRefMm)) < 1e-12);

  // The nominal waist of the propagated beamline is the source waist shifted
  // by the optics; without any optics it is exactly -(z0 - zRef).
  const straight = simulateMeasuredBeamEnsemble({
    beam,
    source: { kind: "ensemble", ensemble },
    components: [{ id: "gap", kind: "free-space", lengthMm: 60 }],
  });
  const waistX = straight.nominal.waists.find((entry) => entry.axis === "x");
  assert.ok(Math.abs((waistX?.zMm as number) - (fit.x.z0Mm - zRefMm)) < 1e-9);
  assert.ok(Math.abs((waistX?.radiusMm as number) - fit.x.w0Mm) < 1e-9);
  // A beamline without a declared aperture reports no plane and stays modeled.
  assert.equal(straight.draws.clippedPerPlane.length, 0);
  assert.equal(straight.propagationStatus, "modeled");
});

test("§8.3: an ensemble under review is flagged, a non-moment beam is refused", () => {
  const { beam, ensemble } = campaignChain();
  const review = { ...ensemble, uncertaintyStatus: "review" as const, reasons: ["sources-unquantified"] };
  const result = simulateMeasuredBeamEnsemble({
    beam,
    source: { kind: "ensemble", ensemble: review },
    components: beamline(20),
  });
  assert.ok(result.warnings.some((entry) => entry.code === "CAUSTIC_ENSEMBLE_REVIEW"));

  assert.throws(
    () =>
      simulateMeasuredBeamEnsemble({
        beam: { kind: "gaussian", wavelengthUm, waistRadiusMm: 0.2, waistPositionMm: 0 },
        source: { kind: "ensemble", ensemble },
        components: beamline(20),
      }),
    /measured moment source/,
  );
  // H-01: an EMPTY tuple block carries no draw at all, and the count check
  // names that before any column length is inspected. The three
  // drawn-calibration columns are emptied along with the six moment columns so
  // the fixture really is an empty ensemble and not a half-emptied one.
  const emptyTuples = {
    ...ensemble,
    tuples: {
      ...ensemble.tuples,
      count: 0,
      w0xMm: "",
      w0yMm: "",
      z0xMm: "",
      z0yMm: "",
      m2x: "",
      m2y: "",
      wavelengthUm: "",
      zScale: "",
      zOffsetMm: "",
      flags: "",
    },
  };
  assert.throws(
    () =>
      simulateMeasuredBeamEnsemble({
        beam,
        source: { kind: "ensemble", ensemble: { ...emptyTuples, digest: ensembleDigestOf(emptyTuples) } },
        components: beamline(20),
      }),
    /at least one usable draw/,
  );
});

test("H-01: a stored version-1 ensemble is readable but not propagatable", () => {
  const { beam, ensemble } = campaignChain();
  // A version-1 ensemble carries the six moment columns and the flags only:
  // the drawn calibration the moments were fitted with is not stored, so the
  // digest (six columns plus flags) still matches the beam provenance while a
  // propagation would have to invent the wavelength and the reference plane.
  const legacy = {
    schemaVersion: "1",
    nDraws: ensemble.nDraws,
    validCount: ensemble.validCount,
    boundaryCountX: ensemble.boundaryCountX,
    boundaryCountY: ensemble.boundaryCountY,
    invalidCount: ensemble.invalidCount,
    tuples: {
      encoding: "f64le-base64",
      count: ensemble.tuples.count,
      w0xMm: ensemble.tuples.w0xMm,
      w0yMm: ensemble.tuples.w0yMm,
      z0xMm: ensemble.tuples.z0xMm,
      z0yMm: ensemble.tuples.z0yMm,
      m2x: ensemble.tuples.m2x,
      m2y: ensemble.tuples.m2y,
      flags: ensemble.tuples.flags,
    },
    intervals: ensemble.intervals,
    uncertaintyStatus: ensemble.uncertaintyStatus,
    reasons: ensemble.reasons,
    sources: ensemble.sources,
    prng: ensemble.prng,
    digest: ensemble.digest,
  } as MeasuredSourceEnsemble;
  assert.equal(legacy.schemaVersion, "1");
  assert.equal(legacy.calibrationDigest, undefined);
  // The six moment columns still decode, and the historical digest covers the
  // same bytes as before, so the provenance stays COUPLED: the rejection is
  // about the missing calibration, not about a detached source.
  const decoded = decodeEnsembleTuples(legacy);
  assert.equal(decoded.count, ensemble.validCount);
  assert.equal(decoded.wavelengthUm, undefined);
  assert.equal(ensembleDigestOf(legacy), ensemble.digest);
  assert.equal(
    beam.kind === "moment" ? beam.provenance?.ensembleDigest : undefined,
    ensembleDigestOf(legacy),
  );

  assert.throws(
    () =>
      simulateMeasuredBeamEnsemble({
        beam,
        source: { kind: "ensemble", ensemble: legacy },
        components: beamline(20),
      }),
    /carries no drawn calibration columns/,
  );
  // The version-2 ensemble of the same campaign still propagates, so the
  // rejection above is a property of the legacy layout and not of the beam.
  const current = simulateMeasuredBeamEnsemble({
    beam,
    source: { kind: "ensemble", ensemble },
    components: beamline(20),
  });
  assert.equal(current.draws.sourceValid, ensemble.validCount);
});

test("F-1B-01: propagation recomputes the digest from the column bytes", () => {
  const { beam, ensemble } = campaignChain();
  // A single edited column while the digest FIELD keeps its value: the string
  // comparison against the provenance still matches, the recomputation does
  // not.
  const decoded = decodeEnsembleTuples(ensemble);
  const columns = Float64Array.from(decoded.w0xMm);
  columns[0] *= 1.5;
  const tampered = {
    ...ensemble,
    tuples: { ...ensemble.tuples, w0xMm: bytesToBase64(new Uint8Array(columns.buffer)) },
  };
  assert.equal(tampered.digest, ensemble.digest);
  assert.notEqual(ensembleDigestOf(tampered), tampered.digest);
  assert.throws(
    () =>
      simulateMeasuredBeamEnsemble({
        beam,
        source: { kind: "ensemble", ensemble: tampered },
        components: beamline(20),
      }),
    /digest does not match its tuple bytes/,
  );
  // The untouched ensemble propagates.
  const ok = simulateMeasuredBeamEnsemble({
    beam,
    source: { kind: "ensemble", ensemble },
    components: beamline(20),
  });
  assert.equal(ok.draws.sourceValid, ensemble.validCount);
});

test("§8.3 performance: 2048 draws over six components and 200 segments stay inside five seconds", () => {
  const { beam, ensemble } = campaignChain();
  const components = beamline(20);
  const started = performance.now();
  const result = simulateMeasuredBeamEnsemble({ beam, source: { kind: "ensemble", ensemble }, components });
  const elapsedMs = performance.now() - started;
  assert.equal(result.draws.sourceValid, 2048);
  assert.ok(elapsedMs < 5000, `simulateMeasuredBeamEnsemble took ${elapsedMs.toFixed(1)} ms`);
});

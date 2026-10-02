import assert from "node:assert/strict";
import test from "node:test";
import { umToMm, validateBeamInput } from "../../packages/core/src/index.ts";
import type { BeamInput } from "../../packages/core/src/index.ts";
import type {
  CausticCampaignInput,
  CausticFrameObservation,
  CausticGroupInput,
  MeasuredSourceEnsemble,
} from "../../packages/caustic/src/contracts.ts";
import { canonicalJson, fingerprintHex, observationFingerprint } from "../../packages/caustic/src/fingerprint.ts";
import { fitCausticCampaign } from "../../packages/caustic/src/fit.ts";
import {
  applyOverride,
  campaignPlaneStatus,
  capFitStatus,
  effectivePlaneStatus,
  minFitStatus,
  minPlaneStatus,
} from "../../packages/caustic/src/observation.ts";
import {
  collectUnquantifiedSources,
  createMeasuredMomentBeam,
  detachProvenanceIfChanged,
} from "../../packages/caustic/src/source.ts";

// ---------------------------------------------------------------------------
// Synthetic reference campaign (Plan v6 §11 O-5.1 parameters).
// ---------------------------------------------------------------------------

const wavelengthUm = 1.064;
const truth = { w0Mm: 0.2, m2: 1.3, z0Mm: 50 };
const lambdaMm = umToMm(wavelengthUm);
const relativeSScatter = 0.012;

function coefficients(w0Mm: number, m2: number, z0Mm: number): { a: number; b: number; c: number; zRMm: number } {
  const theta = (m2 * lambdaMm) / (Math.PI * w0Mm);
  const a = theta * theta;
  return { a, b: -2 * a * z0Mm, c: w0Mm * w0Mm + a * z0Mm * z0Mm, zRMm: w0Mm / theta };
}

type FrameOverrides = Partial<{
  planeStatus: "usable" | "review" | "blocked";
  planeReasons: string[];
  noiseAvailable: boolean;
  radiometryStatus: "linear" | "linearized" | "unknown" | "nonlinear-display";
  flatFieldStatus: "applied" | "verified-negligible" | "unknown";
  mappingConfirmed: boolean;
}>;

function makeObservation(frameId: string, zMm: number, sxMm2: number, syMm2: number, overrides: FrameOverrides = {}): CausticFrameObservation {
  const observation: CausticFrameObservation = {
    schemaVersion: "1",
    frameId,
    zMm,
    widthPx: 512,
    heightPx: 512,
    dtype: "uint16",
    calibration: { pixelPitchUmX: 3.45, pixelPitchUmY: 3.45 },
    mapping: {
      swapXY: false,
      flipX: false,
      flipY: true,
      offsetXmm: 0,
      offsetYmm: 0,
      confirmed: overrides.mappingConfirmed ?? true,
    },
    radiometry: {
      status: overrides.radiometryStatus ?? "linear",
      channel: "gray",
      bitDepth: 16,
      iccPresent: false,
      cameraLutKnown: true,
      detectorLinearityConfirmed: true,
      flatFieldStatus: overrides.flatFieldStatus ?? "verified-negligible",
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
    lab: { frame: "beamline-xy", centroidXmm: 0, centroidYmm: 0, covXxMm2: sxMm2 / 4, covYyMm2: syMm2 / 4, covXyMm2: 0 },
    widths: {
      wxMm: Math.sqrt(sxMm2),
      wyMm: Math.sqrt(syMm2),
      sxMm2,
      syMm2,
      d4SigmaXmm: 2 * Math.sqrt(sxMm2),
      d4SigmaYmm: 2 * Math.sqrt(syMm2),
    },
    signal: { sumCounts: 1e6, absSumCounts: 1e6, negativeFraction: 0, finiteFraction: 1 },
    noise: {
      sigmaBCounts: 4,
      scaleSource: "mad",
      available: overrides.noiseAvailable ?? true,
      mcRealizations: 64,
      decimationFactor: 1,
      centroidErrorCovMm2: [0, 0, 0],
      covBiasMm2: [0, 0, 0],
      widthScatterPercentX: 0.6,
      widthScatterPercentY: 0.6,
      sVarianceMm4X: (relativeSScatter * sxMm2) ** 2,
      sVarianceMm4Y: (relativeSScatter * syMm2) ** 2,
      seed: 99,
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
    planeStatus: overrides.planeStatus ?? "usable",
    planeReasons: overrides.planeReasons ?? [],
    fingerprint: "",
    warnings: [],
  };
  return { ...observation, fingerprint: observationFingerprint(observation) };
}

function referenceCampaign(
  options: { w0Mm?: number; m2?: number; zRefMm?: number; overrides?: (index: number) => FrameOverrides } = {},
): CausticCampaignInput {
  const w0Mm = options.w0Mm ?? truth.w0Mm;
  const m2 = options.m2 ?? truth.m2;
  const { a, b, c, zRMm } = coefficients(w0Mm, m2, truth.z0Mm);
  const zValues = [0.2, 0.6, 1.0, 2.0, 2.5, 3.0].flatMap((factor) => [
    truth.z0Mm - factor * zRMm,
    truth.z0Mm + factor * zRMm,
  ]);
  const groups: CausticGroupInput[] = zValues.map((zMm, index) => {
    const s = a * zMm * zMm + b * zMm + c;
    return {
      groupId: `g${index}`,
      zMm,
      frames: [makeObservation(`f${index}`, zMm, s, s, options.overrides?.(index) ?? {})],
      weighting: "equal",
    };
  });
  return {
    schemaVersion: "1",
    wavelengthUm,
    zRefMm: options.zRefMm ?? Math.max(...zValues),
    source: "intrinsic",
    fitWeighting: "ols",
    calibration: {
      pitchX: { kind: "fixed" },
      pitchY: { kind: "fixed" },
      wavelength: { kind: "fixed" },
      zOrigin: { kind: "fixed" },
      zScale: { kind: "fixed" },
      prng: { name: "mulberry32-v1", seed: 1 },
    },
    groups,
  };
}

const createdAt = "2026-09-05T12:00:00.000Z";

// ---------------------------------------------------------------------------
// createMeasuredMomentBeam
// ---------------------------------------------------------------------------

test("§7.5: the measured source carries D4sigma = 2 w0, z_waist = z0 - z_ref and a provenance block", () => {
  const campaign = referenceCampaign();
  const fit = fitCausticCampaign(campaign);
  const beam = createMeasuredMomentBeam(fit, { powerW: 2.5, createdAt, zRefMm: campaign.zRefMm });
  assert.equal(beam.kind, "moment");
  if (beam.kind !== "moment") return;

  assert.ok(Math.abs(beam.d4SigmaDiameterXmm - 2 * truth.w0Mm) < 1e-9);
  assert.ok(Math.abs((beam.d4SigmaDiameterYmm ?? 0) - 2 * truth.w0Mm) < 1e-9);
  assert.ok(Math.abs(beam.waistPositionXmm - (truth.z0Mm - campaign.zRefMm)) < 1e-8);
  assert.ok(Math.abs((beam.waistPositionYmm ?? 0) - (truth.z0Mm - campaign.zRefMm)) < 1e-8);
  assert.ok(Math.abs(beam.m2x - truth.m2) < 1e-9);
  assert.equal(beam.powerW, 2.5);
  assert.ok(Math.abs(beam.wavelengthUm - wavelengthUm) / wavelengthUm < 1e-12);

  const provenance = beam.provenance;
  assert.ok(provenance);
  assert.equal(provenance.schemaVersion, "1");
  assert.equal(provenance.fitFingerprint, fit.fingerprint);
  assert.equal(provenance.campaignFingerprint, fit.campaignFingerprint);
  assert.equal(provenance.source, "intrinsic");
  assert.equal(provenance.fitStatusX, "ready");
  assert.equal(provenance.fitStatusY, "ready");
  // Stage 1A ships no ensemble, so `complete` is unreachable (§10).
  assert.equal(provenance.uncertaintyStatus, "review");
  assert.equal(provenance.ensembleDigest, undefined);
  assert.equal(provenance.m2CanonicalizedX, false);
  assert.equal(provenance.createdAt, createdAt);
  assert.ok(Math.abs(provenance.zRefMm - campaign.zRefMm) < 1e-9);
});

test("§7.5: z_ref and the wavelength come from the fit record when options omit them", () => {
  const campaign = referenceCampaign();
  const fit = fitCausticCampaign(campaign);
  const explicit = createMeasuredMomentBeam(fit, { createdAt, zRefMm: campaign.zRefMm, wavelengthUm: campaign.wavelengthUm });
  const fromFit = createMeasuredMomentBeam(fit, { createdAt });
  assert.equal(fromFit.kind, "moment");
  if (fromFit.kind !== "moment" || explicit.kind !== "moment") return;
  assert.ok(Math.abs((fromFit.provenance?.zRefMm ?? 0) - campaign.zRefMm) / campaign.zRefMm < 1e-12);
  assert.ok(Math.abs(fromFit.waistPositionXmm - explicit.waistPositionXmm) < 1e-9);
  assert.ok(Math.abs(fromFit.wavelengthUm - wavelengthUm) / wavelengthUm < 1e-12);
});

test("§7.2 I-04: campaignFingerprint and fitFingerprint differ on the reference campaign", () => {
  const campaign = referenceCampaign();
  const fit = fitCausticCampaign(campaign);
  assert.notEqual(fit.campaignFingerprint, fit.fingerprint);
  assert.equal(fit.wavelengthUm, campaign.wavelengthUm);
  assert.equal(fit.zRefMm, campaign.zRefMm);
  const beam = createMeasuredMomentBeam(fit, { createdAt });
  assert.equal(beam.kind, "moment");
  if (beam.kind !== "moment") return;
  assert.equal(beam.provenance?.campaignFingerprint, fit.campaignFingerprint);
  assert.equal(beam.provenance?.fitFingerprint, fit.fingerprint);
  assert.notEqual(beam.provenance?.campaignFingerprint, beam.provenance?.fitFingerprint);
});

test("§7.5 createdAt is provenance metadata and never affects campaign, fit or ensemble digests", () => {
  const fit = fitCausticCampaign(referenceCampaign());
  const ensemble = { uncertaintyStatus: "complete", digest: "abc123" } as unknown as MeasuredSourceEnsemble;
  const early = createMeasuredMomentBeam(fit, { createdAt: "2026-01-01T00:00:00.000Z", ensemble });
  const late = createMeasuredMomentBeam(fit, { createdAt: "2026-12-31T23:59:59.999Z", ensemble });
  assert.equal(early.kind, "moment");
  assert.equal(late.kind, "moment");
  if (early.kind !== "moment" || late.kind !== "moment") return;
  assert.equal(early.provenance?.campaignFingerprint, fit.campaignFingerprint);
  assert.equal(late.provenance?.campaignFingerprint, fit.campaignFingerprint);
  assert.equal(early.provenance?.fitFingerprint, fit.fingerprint);
  assert.equal(late.provenance?.fitFingerprint, fit.fingerprint);
  assert.equal(early.provenance?.ensembleDigest, "abc123");
  assert.equal(late.provenance?.ensembleDigest, "abc123");
  assert.notEqual(early.provenance?.createdAt, late.provenance?.createdAt);
});

test("§6.2: M2 inside [1 - 1e-9, 1) is canonicalized BEFORE the strict core validator sees it", () => {
  const campaign = referenceCampaign({ m2: 1 - 1e-10 });
  const fit = fitCausticCampaign(campaign);
  assert.equal(fit.x.m2, 1);
  assert.equal(fit.x.m2CanonicalizedNominal, true);

  const beam = createMeasuredMomentBeam(fit, { createdAt });
  assert.equal(beam.kind, "moment");
  if (beam.kind !== "moment") return;
  assert.equal(beam.m2x, 1);
  assert.equal(beam.m2y, 1);
  assert.equal(beam.provenance?.m2CanonicalizedX, true);
  assert.equal(beam.provenance?.m2CanonicalizedY, true);
  // The core validator stays strict and accepts the canonicalized value.
  assert.equal(validateBeamInput(beam).ok, true);
});

test("§5.3: a blocked axis fit is never handed off", () => {
  const campaign = referenceCampaign({ m2: 0.99 });
  const fit = fitCausticCampaign(campaign);
  assert.equal(fit.x.fitStatus, "blocked");
  assert.throws(() => createMeasuredMomentBeam(fit, { createdAt }), /blocked axis fit/);
});

test("§6.2: an ensemble contributes its status and digest, a blocked ensemble is refused", () => {
  const fit = fitCausticCampaign(referenceCampaign());
  const ensemble = {
    uncertaintyStatus: "complete",
    digest: "abc123",
  } as unknown as MeasuredSourceEnsemble;
  const beam = createMeasuredMomentBeam(fit, { createdAt, ensemble });
  assert.equal(beam.kind, "moment");
  if (beam.kind !== "moment") return;
  assert.equal(beam.provenance?.uncertaintyStatus, "complete");
  assert.equal(beam.provenance?.ensembleDigest, "abc123");

  const blocked = { uncertaintyStatus: "blocked", digest: "abc123" } as unknown as MeasuredSourceEnsemble;
  assert.throws(() => createMeasuredMomentBeam(fit, { createdAt, ensemble: blocked }), /blocked uncertainty/);
});

test("§7.3: the produced beam satisfies the provenance rule that Y fields are mandatory", () => {
  const fit = fitCausticCampaign(referenceCampaign());
  const beam = createMeasuredMomentBeam(fit, { createdAt });
  assert.equal(validateBeamInput(beam).ok, true);
  if (beam.kind !== "moment") return;
  const withoutY: BeamInput = { ...beam };
  delete (withoutY as Record<string, unknown>).m2y;
  const result = validateBeamInput(withoutY);
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((message) => message.includes("m2y is required when provenance is present")));
});

// ---------------------------------------------------------------------------
// detachProvenanceIfChanged
// ---------------------------------------------------------------------------

test("§7.5: an unchanged source keeps the very same object, a changed one loses the provenance", () => {
  const fit = fitCausticCampaign(referenceCampaign());
  const beam = createMeasuredMomentBeam(fit, { powerW: 1, createdAt });
  assert.equal(beam.kind, "moment");
  if (beam.kind !== "moment") return;

  const untouched = { ...beam };
  assert.equal(detachProvenanceIfChanged(beam, untouched), untouched);
  assert.notEqual(untouched.provenance, undefined);

  const fields: [string, unknown][] = [
    ["wavelengthUm", 1.03],
    ["powerW", 2],
    ["d4SigmaDiameterXmm", beam.d4SigmaDiameterXmm * 1.01],
    ["d4SigmaDiameterYmm", (beam.d4SigmaDiameterYmm ?? 1) * 1.01],
    ["waistPositionXmm", beam.waistPositionXmm + 1],
    ["waistPositionYmm", (beam.waistPositionYmm ?? 0) + 1],
    ["m2x", beam.m2x + 0.1],
    ["m2y", (beam.m2y ?? 1) + 0.1],
  ];
  for (const [field, value] of fields) {
    const next = { ...beam, [field]: value } as BeamInput;
    const detached = detachProvenanceIfChanged(beam, next);
    assert.equal(detached.kind, "moment");
    if (detached.kind !== "moment") continue;
    assert.equal(detached.provenance, undefined, `field ${field} must detach`);
    assert.equal(Object.hasOwn(detached, "provenance"), false, `field ${field} must drop the key`);
    // The rest of the source survives the detach.
    assert.equal(detached.wavelengthUm, (next as { wavelengthUm: number }).wavelengthUm);
  }
});

test("§7.5: detaching is a no-op for beams without provenance and across beam kinds", () => {
  const gaussian: BeamInput = { kind: "gaussian", wavelengthUm: 1.064, waistRadiusMm: 0.2, waistPositionMm: 0 };
  const moment: BeamInput = {
    kind: "moment",
    wavelengthUm: 1.064,
    d4SigmaDiameterXmm: 0.4,
    waistPositionXmm: 0,
    m2x: 1.3,
  };
  assert.equal(detachProvenanceIfChanged(moment, gaussian), gaussian);
  assert.equal(detachProvenanceIfChanged(gaussian, moment), moment);
  assert.equal(detachProvenanceIfChanged(moment, moment), moment);
});

// ---------------------------------------------------------------------------
// applyOverride and the status algebra
// ---------------------------------------------------------------------------

test("§3.3: an override lifts blocked to review, keeps the analysis fingerprint and records itself", () => {
  const blocked = makeObservation("f0", 10, 0.05, 0.05, { planeStatus: "blocked", planeReasons: ["edge-touch"] });
  const override = {
    from: "blocked" as const,
    to: "review" as const,
    reason: "edge touch is background structure",
    at: createdAt,
    fingerprint: blocked.fingerprint,
  };
  const lifted = applyOverride(blocked, override);
  assert.equal(lifted.planeStatus, "review");
  assert.deepEqual(lifted.planeReasons, ["edge-touch", "manual-override"]);
  assert.deepEqual(lifted.override, override);
  assert.equal(lifted.fingerprint, blocked.fingerprint);
  assert.equal(effectivePlaneStatus(lifted), "review");
  // Never to usable, and never silently.
  assert.notEqual(lifted.planeStatus, "usable");
});

test("§3.3: a re-analysed observation invalidates the stored override and says so", () => {
  const blocked = makeObservation("f0", 10, 0.05, 0.05, { planeStatus: "blocked", planeReasons: ["edge-touch"] });
  const reanalysed = makeObservation("f0", 10, 0.0501, 0.05, { planeStatus: "blocked", planeReasons: ["edge-touch"] });
  assert.notEqual(reanalysed.fingerprint, blocked.fingerprint);

  const stale = applyOverride(reanalysed, {
    from: "blocked",
    to: "review",
    reason: "operator decision on the previous analysis",
    at: createdAt,
    fingerprint: blocked.fingerprint,
  });
  assert.equal(stale.planeStatus, "blocked");
  assert.equal(stale.override, undefined);
  assert.equal(effectivePlaneStatus(stale), "blocked");
  assert.ok(
    stale.warnings.some((entry) => entry.code === "CAUSTIC_PLANE_EXCLUDED" && entry.message.includes("ignored")),
  );
});

test("§3.3: an override on a plane that is not blocked is ignored", () => {
  const usable = makeObservation("f0", 10, 0.05, 0.05);
  const result = applyOverride(usable, {
    from: "blocked",
    to: "review",
    reason: "not applicable",
    at: createdAt,
    fingerprint: usable.fingerprint,
  });
  assert.equal(result.planeStatus, "usable");
  assert.equal(result.override, undefined);
  assert.ok(result.warnings.some((entry) => entry.severity === "info"));
});

test("§3.3: the plane and fit orders are total and the cap map links them", () => {
  assert.equal(minPlaneStatus(["usable", "review"]), "review");
  assert.equal(minPlaneStatus(["review", "blocked", "usable"]), "blocked");
  assert.equal(minPlaneStatus([]), "usable");
  assert.equal(minFitStatus(["ready", "review"]), "review");
  assert.equal(minFitStatus(["review", "blocked"]), "blocked");
  assert.equal(capFitStatus("usable"), "ready");
  assert.equal(capFitStatus("review"), "review");
  assert.equal(capFitStatus("blocked"), "blocked");
  assert.equal(campaignPlaneStatus([]), "blocked");
});

// ---------------------------------------------------------------------------
// Fingerprints and unquantified sources
// ---------------------------------------------------------------------------

test("§7.2: the fingerprint is key-order independent and ignores fingerprint/override fields", () => {
  const first = canonicalJson({ b: 1, a: { d: 4, c: [1, 2] } });
  const second = canonicalJson({ a: { c: [1, 2], d: 4 }, b: 1 });
  assert.equal(first, second);
  assert.equal(first, '{"a":{"c":[1,2],"d":4},"b":1}');
  assert.equal(canonicalJson({ a: 1, fingerprint: "x", override: { any: true } }), '{"a":1}');
  assert.equal(canonicalJson({ a: undefined, b: 2 }), '{"b":2}');
  assert.equal(canonicalJson([Number.NaN, Number.POSITIVE_INFINITY, -0]), '["NaN","Infinity",0]');
  assert.equal(fingerprintHex({}).length, 64);
  assert.notEqual(fingerprintHex({ a: 1 }), fingerprintHex({ a: 2 }));
});

test("§7.2: attaching an override does not move the analysis fingerprint", () => {
  const blocked = makeObservation("f0", 10, 0.05, 0.05, { planeStatus: "blocked", planeReasons: ["edge-touch"] });
  const lifted = applyOverride(blocked, {
    from: "blocked",
    to: "review",
    reason: "operator",
    at: createdAt,
    fingerprint: blocked.fingerprint,
  });
  const withoutStatusChange = { ...lifted, planeStatus: blocked.planeStatus, planeReasons: blocked.planeReasons };
  assert.equal(observationFingerprint(withoutStatusChange), blocked.fingerprint);
});

test("§6.2 D-07: unquantified uncertainty sources are collected from calibration and planes", () => {
  const clean = referenceCampaign();
  assert.deepEqual(collectUnquantifiedSources({ groups: clean.groups, calibration: clean.calibration }), []);

  const dirty = referenceCampaign({
    overrides: (index) =>
      index === 0
        ? { radiometryStatus: "unknown", flatFieldStatus: "unknown", mappingConfirmed: false, noiseAvailable: false }
        : {},
  });
  dirty.calibration.pitchX = { kind: "unknown" };
  dirty.calibration.zScale = { kind: "unknown" };
  const sources = collectUnquantifiedSources({ groups: dirty.groups, calibration: dirty.calibration });
  assert.deepEqual(sources.sort(), ["flat-field", "frame-noise", "mapping", "pitchX", "radiometry", "zScale"].sort());

  // A blocked plane never contributes: it does not enter the campaign.
  const blockedOnly = referenceCampaign({
    overrides: (index) => (index === 0 ? { planeStatus: "blocked", radiometryStatus: "unknown" } : {}),
  });
  assert.deepEqual(collectUnquantifiedSources({ groups: blockedOnly.groups, calibration: blockedOnly.calibration }), []);
});

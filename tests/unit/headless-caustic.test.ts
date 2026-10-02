import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";
import type { CausticCampaignInput } from "../../packages/caustic/src/contracts.ts";
import { observationFingerprint } from "../../packages/caustic/src/fingerprint.ts";
import { umToMm } from "../../packages/core/src/index.ts";
import {
  runHeadlessJob,
  runHeadlessJobJson,
  validateCausticCampaignInput,
} from "../../packages/api/src/index.ts";

const referenceWavelengthUm = 1.064;
const referenceTruth = { w0Mm: 0.2, m2: 1.3, z0Mm: 50 };
const relativeSScatter = 0.012;

function axisCoefficients(truth: { w0Mm: number; m2: number; z0Mm: number }, wavelengthUm: number) {
  const lambdaMm = umToMm(wavelengthUm);
  const theta = (truth.m2 * lambdaMm) / (Math.PI * truth.w0Mm);
  const a = theta * theta;
  return { a, b: -2 * a * truth.z0Mm, c: truth.w0Mm * truth.w0Mm + a * truth.z0Mm * truth.z0Mm, zRMm: truth.w0Mm / theta };
}

function sAt(truth: { w0Mm: number; m2: number; z0Mm: number }, wavelengthUm: number, zMm: number): number {
  const { a, b, c } = axisCoefficients(truth, wavelengthUm);
  return a * zMm * zMm + b * zMm + c;
}

function makeObservation(frameId: string, zMm: number, sxMm2: number, syMm2: number) {
  const observation = {
    schemaVersion: "1" as const,
    frameId,
    zMm,
    widthPx: 512,
    heightPx: 512,
    dtype: "uint16" as const,
    calibration: { pixelPitchUmX: 3.45, pixelPitchUmY: 3.45 },
    mapping: { swapXY: false, flipX: false, flipY: true, offsetXmm: 0, offsetYmm: 0, confirmed: true },
    radiometry: {
      status: "linear" as const,
      channel: "gray" as const,
      bitDepth: 16,
      iccPresent: false,
      cameraLutKnown: true,
      detectorLinearityConfirmed: true,
      flatFieldStatus: "verified-negligible" as const,
      source: "user" as const,
    },
    background: { method: "corner-median", degraded: false },
    roi: {
      rect: { x0: 0, y0: 0, width: 512, height: 512 },
      source: "suggested-union" as const,
      coverageSigmaX: 5,
      coverageSigmaY: 5,
      clampedX: false,
      clampedY: false,
      unionComponentCount: 1,
    },
    lab: { frame: "beamline-xy" as const, centroidXmm: 0, centroidYmm: 0, covXxMm2: sxMm2 / 4, covYyMm2: syMm2 / 4, covXyMm2: 0 },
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
      scaleSource: "mad" as const,
      available: true,
      mcRealizations: 64,
      decimationFactor: 1,
      centroidErrorCovMm2: [0, 0, 0] as [number, number, number],
      covBiasMm2: [0, 0, 0] as [number, number, number],
      widthScatterPercentX: 0.6,
      widthScatterPercentY: 0.6,
      sVarianceMm4X: (relativeSScatter * sxMm2) ** 2,
      sVarianceMm4Y: (relativeSScatter * syMm2) ** 2,
      seed: 99,
      prng: "mulberry32-v1" as const,
    },
    sweep: {
      status: "usable" as const,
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
    planeStatus: "usable" as const,
    planeReasons: [],
    fingerprint: "",
    warnings: [],
  };
  return { ...observation, fingerprint: observationFingerprint(observation) };
}

function referenceCampaignInput(): CausticCampaignInput {
  const { zRMm } = axisCoefficients(referenceTruth, referenceWavelengthUm);
  const zValues = [0.2, 0.6, 1.0, 2.0, 2.5, 3.0].flatMap((factor) => [
    referenceTruth.z0Mm - factor * zRMm,
    referenceTruth.z0Mm + factor * zRMm,
  ]);
  return {
    schemaVersion: "1",
    wavelengthUm: referenceWavelengthUm,
    zRefMm: Math.max(...zValues),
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
    groups: zValues.map((zMm, index) => {
      const s = sAt(referenceTruth, referenceWavelengthUm, zMm);
      return {
        groupId: `g${index}`,
        zMm,
        frames: [makeObservation(`f${index}`, zMm, s, s)],
        weighting: "equal" as const,
      };
    }),
  };
}

test("caustic-fit headless job roundtrips the reference campaign", () => {
  const input = referenceCampaignInput();
  const result = runHeadlessJob({ kind: "caustic-fit", input });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.value.kind, "caustic-fit");
  assert.equal(result.value.result.groups.length, 12);
  assert.equal(result.value.result.x.fitStatus, "ready");
  assert.equal(result.value.result.y.fitStatus, "ready");
  assert.ok(Math.abs(result.value.result.x.w0Mm - referenceTruth.w0Mm) < 1e-9);
  assert.notEqual(result.value.result.campaignFingerprint, result.value.result.fingerprint);
});

test("validateCausticCampaignInput accepts ensembleDraws with the pinned default", () => {
  const input = { ...referenceCampaignInput(), ensembleDraws: 2048 as const };
  const validation = validateCausticCampaignInput(input);
  assert.equal(validation.ok, true);
});

test("runHeadlessJob returns an ensemble when ensembleDraws is set", () => {
  const input = referenceCampaignInput();
  const result = runHeadlessJob({ kind: "caustic-fit", input: { ...input, ensembleDraws: 2048 } });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.value.kind, "caustic-fit");
  assert.equal(result.value.result.ensemble?.uncertaintyStatus, "complete");
});

test("validateCausticCampaignInput rejects missing sweep ring-B fields", () => {
  const input = structuredClone(referenceCampaignInput());
  delete (input.groups[0].frames[0].sweep as Record<string, unknown>).ringFarClamped;
  const validation = validateCausticCampaignInput(input);
  assert.equal(validation.ok, false);
});

test("runHeadlessJobJson rejects malformed caustic-fit payloads", () => {
  assert.equal(runHeadlessJobJson(JSON.stringify({ kind: "caustic-fit", input: { groups: [] } })).ok, false);
  assert.equal(runHeadlessJobJson(JSON.stringify({ kind: "caustic-fit" })).ok, false);
});

test("O-7.3: unregistered target in caustic_cases.json makes verify:cases exit 1", () => {
  const casesPath = join(process.cwd(), "agents/verification/caustic_cases.json");
  const original = readFileSync(casesPath, "utf8");
  try {
    writeFileSync(
      casesPath,
      JSON.stringify({
        domain: "caustic",
        cases: [{ id: "O-7.3-fail-vor", target: "bogus-target", inputs: {}, expected: { value: 1 }, toleranceRel: 0 }],
      }),
    );
    const probe = spawnSync(process.execPath, ["scripts/verify-reference-cases.mjs", "caustic_cases"], {
      cwd: process.cwd(),
      encoding: "utf8",
    });
    assert.notEqual(probe.status, 0, probe.stdout + probe.stderr);
    assert.match(probe.stdout, /FAIL\s+O-7\.3-fail-vor/);
  } finally {
    writeFileSync(casesPath, original);
  }
});

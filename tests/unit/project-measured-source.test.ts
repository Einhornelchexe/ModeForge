import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import {
  parseProjectJson,
  PROJECT_JSON_MAX_BYTES,
  serializeProject,
  type BeamInput,
  type ModeForgeProject,
} from "../../packages/core/src/index.ts";
import { parseProjectJson as parseProjectJsonApi } from "../../packages/api/src/index.ts";
import {
  bytesToBase64,
  decodeEnsembleTuples,
  ensembleCalibrationDigestOf,
  ensembleDigestOf,
} from "../../packages/caustic/src/ensemble.ts";
import {
  MEASURED_SOURCE_MIGRATION_REASONS,
  validateMeasuredSource,
} from "../../packages/caustic/src/project.ts";
import type { MeasuredSourceEnsemble } from "../../packages/caustic/src/contracts.ts";

const examplePath = join(process.cwd(), "examples/measured-source.modeforge.json");

test("O-11.1: legacy projects without measuredSource roundtrip unchanged", () => {
  const legacy: ModeForgeProject = {
    version: "0.1",
    beam: { kind: "gaussian", wavelengthUm: 1.064, waistRadiusMm: 0.3, waistPositionMm: 0 },
    beamline: [{ id: "fs", kind: "free-space", lengthMm: 100 }],
  };
  const json = serializeProject(legacy);
  const parsed = parseProjectJson(json);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.equal(parsed.value.measuredSource, undefined);
  assert.deepEqual(JSON.parse(serializeProject(parsed.value)), JSON.parse(json));
});

test("O-11.1: projects with measuredSource roundtrip through the API parser", () => {
  const json = readFileSync(examplePath, "utf8");
  const parsed = parseProjectJsonApi(json);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.ok(parsed.value.measuredSource !== undefined);
  const again = parseProjectJsonApi(serializeProject(parsed.value));
  assert.equal(again.ok, true);
  if (!again.ok) return;
  assert.deepEqual(again.value.beam, parsed.value.beam);
  assert.deepEqual(again.value.measuredSource, parsed.value.measuredSource);
});

test("O-11.1: digest mismatch detaches provenance on load", () => {
  const json = readFileSync(examplePath, "utf8");
  const parsed = parseProjectJsonApi(json);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  const beam = parsed.value.beam;
  assert.equal(beam.kind, "moment");
  if (beam.kind !== "moment") return;
  assert.ok(beam.provenance?.ensembleDigest);

  const tampered = structuredClone(parsed.value) as ModeForgeProject;
  const measured = tampered.measuredSource as { ensemble: { digest: string } };
  measured.ensemble.digest = `${measured.ensemble.digest.slice(0, -1)}0`;
  const loaded = parseProjectJson(serializeProject(tampered));
  assert.equal(loaded.ok, true);
  if (!loaded.ok) return;
  const loadedBeam = loaded.value.beam;
  assert.equal(loadedBeam.kind, "moment");
  if (loadedBeam.kind !== "moment") return;
  assert.equal(loadedBeam.provenance, undefined);
});

test("PROJECT_JSON_MAX_BYTES rejects oversized project JSON", () => {
  const huge = JSON.stringify({
    version: "0.1",
    beam: { kind: "gaussian", wavelengthUm: 1.064, waistRadiusMm: 0.3, waistPositionMm: 0 },
    beamline: [{ id: "fs", kind: "free-space", lengthMm: 100 }],
    padding: "x".repeat(PROJECT_JSON_MAX_BYTES),
  });
  assert.ok(huge.length > PROJECT_JSON_MAX_BYTES);
  const parsed = parseProjectJson(huge);
  assert.equal(parsed.ok, false);
  if (parsed.ok) return;
  assert.ok(parsed.errors.some((message) => message.includes("exceeds")));
});

test("parseProjectJsonApi rejects malformed measuredSource", () => {
  const project: ModeForgeProject = {
    version: "0.1",
    beam: { kind: "gaussian", wavelengthUm: 1.064, waistRadiusMm: 0.3, waistPositionMm: 0 },
    beamline: [{ id: "fs", kind: "free-space", lengthMm: 100 }],
    measuredSource: { schemaVersion: "2" },
  };
  const parsed = parseProjectJsonApi(serializeProject(project));
  assert.equal(parsed.ok, false);
});

test("F-1B-01: a tampered ensemble column is rejected even when the digest field matches", () => {
  const json = readFileSync(examplePath, "utf8");
  const parsed = parseProjectJsonApi(json);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;

  const tampered = structuredClone(parsed.value) as ModeForgeProject;
  const measured = tampered.measuredSource as {
    ensemble: { digest: string; tuples: { count: number; w0xMm: string } };
  };
  const before = measured.ensemble.digest;
  const decoded = decodeEnsembleTuples(measured.ensemble as unknown as MeasuredSourceEnsemble);
  const columns = Float64Array.from(decoded.w0xMm);
  columns[0] *= 1.5;
  measured.ensemble.tuples.w0xMm = bytesToBase64(new Uint8Array(columns.buffer));
  // The digest FIELD is untouched, so the string comparison of the provenance
  // coupling still matches; only the recomputation sees the edit.
  assert.equal(measured.ensemble.digest, before);

  const loaded = parseProjectJsonApi(serializeProject(tampered));
  assert.equal(loaded.ok, false);
  if (loaded.ok) return;
  assert.ok(
    loaded.errors.some((message) => message === "measuredSource.ensemble.digest mismatch"),
    loaded.errors.join("; "),
  );
});

test("F-1B-02: the size cap counts UTF-8 bytes, not UTF-16 code units", () => {
  // "ä" is ONE UTF-16 code unit and TWO UTF-8 bytes, so a payload of
  // 0.6 * cap characters is under the cap by length and over it by bytes.
  const padding = "ä".repeat(Math.ceil(0.6 * PROJECT_JSON_MAX_BYTES));
  const json = JSON.stringify({
    version: "0.1",
    beam: { kind: "gaussian", wavelengthUm: 1.064, waistRadiusMm: 0.3, waistPositionMm: 0 },
    beamline: [{ id: "fs", kind: "free-space", lengthMm: 100 }],
    padding,
  });
  assert.ok(json.length < PROJECT_JSON_MAX_BYTES, `UTF-16 length ${json.length}`);
  assert.ok(new TextEncoder().encode(json).byteLength > PROJECT_JSON_MAX_BYTES);
  const parsed = parseProjectJson(json);
  assert.equal(parsed.ok, false);
  if (parsed.ok) return;
  assert.ok(parsed.errors.some((message) => message.includes("exceeds")));
});

// ---------------------------------------------------------------------------
// H-01 — the migration promise for a stored six-column ensemble
// ---------------------------------------------------------------------------

/**
 * The stored ensemble with its drawn-calibration block removed: exactly the
 * layout a file written before H-01 has. The historical digest covers the six
 * moment columns and the flags, so it does NOT move.
 */
function toVersionOne(ensemble: MeasuredSourceEnsemble): MeasuredSourceEnsemble {
  const legacy = structuredClone(ensemble) as MeasuredSourceEnsemble & {
    calibrationDigest?: string;
    tuples: Record<string, unknown>;
  };
  legacy.schemaVersion = "1";
  delete legacy.calibrationDigest;
  delete legacy.tuples.wavelengthUm;
  delete legacy.tuples.zScale;
  delete legacy.tuples.zOffsetMm;
  return legacy;
}

test("H-01: a six-column ensemble stays readable, reports its reason and is not propagatable", () => {
  const json = readFileSync(examplePath, "utf8");
  const parsed = parseProjectJsonApi(json);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  const measured = parsed.value.measuredSource as { ensemble: MeasuredSourceEnsemble };
  const legacy = toVersionOne(measured.ensemble);
  // The fixture really is the old layout: six columns, no calibration digest,
  // and the moment digest is byte-identical to the current one.
  assert.equal(legacy.schemaVersion, "1");
  assert.equal(legacy.calibrationDigest, undefined);
  assert.equal(legacy.tuples.count, decodedCount(legacy));
  assert.equal(ensembleDigestOf(legacy), measured.ensemble.digest);
  // And asking for the calibration digest of such an ensemble is refused with
  // a named error: there is no drawn-calibration block to hash, and inventing
  // an empty one instead of throwing would make the missing coupling silent.
  assert.throws(
    () => ensembleCalibrationDigestOf(legacy),
    /the ensemble carries no drawn-calibration columns/,
  );

  // READABLE: the file parses and the section validates.
  const report = validateMeasuredSource({
    ...(parsed.value.measuredSource as Record<string, unknown>),
    ensemble: legacy,
  });
  assert.equal(report.ok, true, report.errors.join("; "));
  // It reports its reason and stays version 1: nothing is silently upgraded.
  assert.equal(report.migration.fromVersion, "1");
  assert.equal(report.migration.toVersion, "1");
  assert.equal(report.migration.migrated, false);
  assert.equal(report.migration.propagatable, false);
  assert.deepEqual(report.migration.reasons, [MEASURED_SOURCE_MIGRATION_REASONS.missingDrawnCalibration]);

  // And it is NOT propagatable: the round trip through the project parser
  // keeps the section intact instead of rejecting the file or inventing the
  // drawn calibration.
  const loaded = parseProjectJsonApi(
    serializeProject({
      ...(parsed.value as ModeForgeProject),
      measuredSource: {
        ...(parsed.value.measuredSource as Record<string, unknown>),
        ensemble: legacy,
      } as ModeForgeProject["measuredSource"],
    }),
  );
  assert.equal(loaded.ok, true);
  if (!loaded.ok) return;
  const reloaded = loaded.value.measuredSource as { ensemble: MeasuredSourceEnsemble };
  assert.equal(reloaded.ensemble.schemaVersion, "1");
  assert.equal(decodeEnsembleTuples(reloaded.ensemble).wavelengthUm, undefined);
});

/** Tuple count of an ensemble, read from the flag column. */
function decodedCount(ensemble: MeasuredSourceEnsemble): number {
  return decodeEnsembleTuples(ensemble).count;
}

test("P2 / R-15: schemaVersion 2 recovered provenance is NOT detached when measuredSource.ensemble.digest differs", () => {
  const json = readFileSync(examplePath, "utf8");
  const parsed = parseProjectJsonApi(json);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;

  const recoveryDigest = "f00dbabe".repeat(8);
  const project: ModeForgeProject = {
    ...parsed.value,
    beam: {
      kind: "moment",
      wavelengthUm: 1.064,
      d4SigmaDiameterXmm: 2.0,
      d4SigmaDiameterYmm: 2.0,
      waistPositionXmm: 0,
      waistPositionYmm: 0,
      m2x: 1.0,
      m2y: 1.0,
      provenance: {
        schemaVersion: "2",
        plane: "recovered",
        campaignFingerprint: "campaign-fp",
        fitFingerprint: "fit-fp",
        trainFingerprint: "train-fp",
        recoveryDigest,
        ensembleDigest: "totally-different-recovery-digest",
        ensembleCalibrationDigest: "cal-digest",
        zRefMm: 0,
        source: "intrinsic",
        fitStatusX: "ready",
        fitStatusY: "ready",
        uncertaintyStatus: "complete",
        m2CanonicalizedX: false,
        m2CanonicalizedY: false,
        createdAt: "2026-09-22T00:00:00.000Z",
      },
    },
    sourceRecovery: {
      schemaVersion: "1",
      train: {
        schemaVersion: "1",
        wavelengthUm: 1.064,
        campaignZRefMm: 0,
        sourceToEntryMm: 100,
        entryZmm: 0,
        optic: { kind: "thin-lens", focalLengthMm: 50 },
        uncertainty: { sourceToEntry: { kind: "fixed" }, entryZ: { kind: "fixed" } },
      },
      inputIdentity: {
        campaignFingerprint: "campaign-fp",
        fitFingerprint: "fit-fp",
        measuredEnsembleDigest: (parsed.value.measuredSource as any).ensemble.digest,
        measuredCalibrationDigest: (parsed.value.measuredSource as any).ensemble.calibrationDigest ?? null,
        measuredGenerationRecipe: null,
      },
      model: {
        axes: "lab-decoupled",
        status: "compatible-assumption",
        reasons: [],
        evidenceDigest: "ev-digest",
        evidence: {
          schemaVersion: "1",
          source: "intrinsic",
          groups: [],
          nominalGroups: [],
          aggregationOptions: {},
          evidenceDigest: "ev-digest",
        },
      },
      sampling: {
        schemaVersion: "1",
        geometryDependence: "independent",
        measurementIndependenceConfirmed: true,
      },
      recovered: {
        status: "calculated",
        calculationVersion: "2",
        recoveryDigest,
        nominal: {} as any,
        uncertainty: null,
        beam: null,
      },
    },
  };

  const loaded = parseProjectJson(serializeProject(project));
  assert.equal(loaded.ok, true);
  if (!loaded.ok) return;
  const loadedBeam = loaded.value.beam;
  assert.equal(loadedBeam.kind, "moment");
  if (loadedBeam.kind !== "moment") return;
  assert.ok(loadedBeam.provenance !== undefined);
  assert.equal(loadedBeam.provenance.schemaVersion, "2");
  assert.equal(loadedBeam.provenance.plane, "recovered");
  assert.equal(loadedBeam.provenance.ensembleDigest, "totally-different-recovery-digest");
});

test("P2 / R-15: the exemption is scoped - a measured plane still loses its provenance on a digest mismatch", () => {
  const json = readFileSync(examplePath, "utf8");
  const parsed = parseProjectJsonApi(json);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;

  // Same version-2 provenance, same mismatching ensemble digest - only the
  // plane differs. Detaching must still happen here, otherwise the recovered
  // exemption would have silently disabled the coupling for everyone.
  const project: ModeForgeProject = {
    ...parsed.value,
    beam: {
      kind: "moment",
      wavelengthUm: 1.064,
      d4SigmaDiameterXmm: 0.4,
      d4SigmaDiameterYmm: 0.4,
      waistPositionXmm: -272.5499699470613,
      waistPositionYmm: -272.5499699470613,
      m2x: 1.3,
      m2y: 1.3,
      provenance: {
        schemaVersion: "2",
        plane: "measured",
        campaignFingerprint: "campaign-fp",
        fitFingerprint: "fit-fp",
        ensembleDigest: "a-digest-the-archive-does-not-carry",
        ensembleCalibrationDigest: "cal-digest",
        zRefMm: 322.5499699470613,
        source: "intrinsic",
        fitStatusX: "ready",
        fitStatusY: "ready",
        uncertaintyStatus: "review",
        m2CanonicalizedX: false,
        m2CanonicalizedY: false,
        createdAt: "2026-09-22T00:00:00.000Z",
      },
    },
  };

  const loaded = parseProjectJson(serializeProject(project));
  assert.equal(loaded.ok, true);
  if (!loaded.ok) return;
  const loadedBeam = loaded.value.beam;
  assert.equal(loadedBeam.kind, "moment");
  if (loadedBeam.kind !== "moment") return;
  assert.equal(loadedBeam.provenance, undefined);
});


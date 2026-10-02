import type { ValidationResult } from "../../core/src/index.ts";
import type { CausticCampaignFit, MeasuredSourceEnsemble } from "./contracts.ts";
import { ensembleCalibrationDigestOf, ensembleDigestOf } from "./ensemble.ts";

/** Stored project section for a measured source (Pack-1-Plan v6 §7.3). */
export type MeasuredSourceProjectSection = {
  /**
   * Version of the SECTION. It stays "1": the section layout is unchanged.
   * The tuple layout of the carried ensemble is versioned separately through
   * `ensemble.schemaVersion` and migrated on read (H-01).
   */
  schemaVersion: "1";
  ensemble: MeasuredSourceEnsemble;
  campaign: CausticCampaignFit;
};

/** Reasons a stored measured-source section had to be migrated (H-01). */
export const MEASURED_SOURCE_MIGRATION_REASONS = {
  /**
   * Version-1 tuple block: six moment columns, no drawn calibration. The
   * columns are KEPT as they are — inventing a drawn calibration would claim
   * a geometry that was never fitted — and the section is reported as
   * not-propagatable until it is regenerated from its campaign.
   */
  missingDrawnCalibration: "ensemble-tuples-without-drawn-calibration",
} as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

const MOMENT_COLUMNS = ["w0xMm", "w0yMm", "z0xMm", "z0yMm", "m2x", "m2y"] as const;
const CALIBRATION_COLUMNS = ["wavelengthUm", "zScale", "zOffsetMm"] as const;

/**
 * The drawn-calibration columns are all-or-nothing: a block that carries only
 * some of them is not a version-2 tuple layout and must not be read as one.
 */
function carriedCalibrationColumns(columns: Record<string, unknown>): string[] {
  return CALIBRATION_COLUMNS.filter((column) => columns[column] !== undefined);
}

function validateEnsembleTuples(
  value: unknown,
  label: string,
  errors: string[],
): { version: "1" | "2"; columns: Record<string, unknown> | null; count: number | null } {
  if (!isRecord(value)) {
    errors.push(`${label}.tuples must be an object`);
    return { version: "1", columns: null, count: null };
  }
  if (value.encoding !== "f64le-base64") errors.push(`${label}.tuples.encoding must be f64le-base64`);
  if (!Number.isInteger(value.count) || (value.count as number) < 0) {
    errors.push(`${label}.tuples.count must be a non-negative integer`);
  }
  for (const column of MOMENT_COLUMNS) {
    if (!isNonEmptyString(value[column])) errors.push(`${label}.tuples.${column} is required`);
  }
  const carried = carriedCalibrationColumns(value);
  if (carried.length !== 0 && carried.length !== CALIBRATION_COLUMNS.length) {
    errors.push(
      `${label}.tuples carries only some drawn-calibration columns (${carried.join(", ")}): they are written together`,
    );
  }
  if (!isNonEmptyString(value.flags)) errors.push(`${label}.tuples.flags is required`);
  return {
    version: carried.length === CALIBRATION_COLUMNS.length ? "2" : "1",
    columns: value,
    count: Number.isInteger(value.count) ? (value.count as number) : null,
  };
}

function validateMeasuredSourceEnsemble(
  value: unknown,
  label: string,
  errors: string[],
): { legacy: boolean } {
  if (!isRecord(value)) {
    errors.push(`${label} must be an object`);
    return { legacy: false };
  }
  const declared = value.schemaVersion;
  if (declared !== "1" && declared !== "2") {
    errors.push(`${label}.schemaVersion must be "1" or "2"`);
  }
  if (!Number.isInteger(value.nDraws) || (value.nDraws as number) <= 0) errors.push(`${label}.nDraws must be a positive integer`);
  if (!Number.isInteger(value.validCount) || (value.validCount as number) < 0) errors.push(`${label}.validCount must be a non-negative integer`);
  if (!Number.isInteger(value.boundaryCountX) || (value.boundaryCountX as number) < 0) {
    errors.push(`${label}.boundaryCountX must be a non-negative integer`);
  }
  if (!Number.isInteger(value.boundaryCountY) || (value.boundaryCountY as number) < 0) {
    errors.push(`${label}.boundaryCountY must be a non-negative integer`);
  }
  if (!Number.isInteger(value.invalidCount) || (value.invalidCount as number) < 0) errors.push(`${label}.invalidCount must be a non-negative integer`);
  const tuples = validateEnsembleTuples(value.tuples, label, errors);
  // An old ensemble must not pass as a new one, and a new one must not lose its
  // calibration silently: the declared version has to match the columns.
  if ((declared === "1" || declared === "2") && declared !== tuples.version) {
    errors.push(
      `${label}.schemaVersion is "${String(declared)}" but the tuple block carries the layout of version "${tuples.version}"`,
    );
  }
  if (declared === "2" && value.calibrationDigest === undefined) {
    errors.push(`${label}.calibrationDigest is required for a version-2 ensemble`);
  }
  if (value.calibrationDigest !== undefined && !isNonEmptyString(value.calibrationDigest)) {
    errors.push(`${label}.calibrationDigest must be a string`);
  }
  if (
    value.uncertaintyStatus !== "complete" &&
    value.uncertaintyStatus !== "review" &&
    value.uncertaintyStatus !== "blocked"
  ) {
    errors.push(`${label}.uncertaintyStatus is invalid`);
  }
  if (!Array.isArray(value.reasons)) errors.push(`${label}.reasons must be an array`);
  if (!isNonEmptyString(value.digest)) errors.push(`${label}.digest is required`);
  const prng = value.prng;
  if (!isRecord(prng)) errors.push(`${label}.prng must be an object`);
  else {
    if (prng.name !== "mulberry32-v1") errors.push(`${label}.prng.name must be mulberry32-v1`);
    if (!Number.isInteger(prng.seed)) errors.push(`${label}.prng.seed must be an integer`);
  }
  return { legacy: declared === "1" };
}

function validateCampaignFit(value: unknown, label: string, errors: string[]): void {
  if (!isRecord(value)) {
    errors.push(`${label} must be an object`);
    return;
  }
  if (value.schemaVersion !== "1") errors.push(`${label}.schemaVersion must be "1"`);
  if (!isFiniteNumber(value.wavelengthUm) || (value.wavelengthUm as number) <= 0) errors.push(`${label}.wavelengthUm must be positive`);
  if (!isFiniteNumber(value.zRefMm)) errors.push(`${label}.zRefMm must be finite`);
  if (!isNonEmptyString(value.fingerprint)) errors.push(`${label}.fingerprint is required`);
  if (!isNonEmptyString(value.campaignFingerprint)) errors.push(`${label}.campaignFingerprint is required`);
  for (const axis of ["x", "y"] as const) {
    const fit = value[axis];
    if (!isRecord(fit)) errors.push(`${label}.${axis} must be an object`);
    else if (fit.fitStatus !== "ready" && fit.fitStatus !== "review" && fit.fitStatus !== "blocked") {
      errors.push(`${label}.${axis}.fitStatus is invalid`);
    }
  }
}

export type MeasuredSourceValidation = ValidationResult<MeasuredSourceProjectSection> & {
  /**
   * Read-only migration report (H-01). A stored version-1 ensemble is accepted
   * — the file is not corrupted — but it carries no drawn calibration, so a
   * propagation would use the wrong wavelength and the wrong reference plane.
   */
  migration: {
    migrated: boolean;
    fromVersion: "1" | "2";
    toVersion: "1" | "2";
    reasons: string[];
    /** True when the section may be fed to `simulateMeasuredBeamEnsemble`. */
    propagatable: boolean;
  };
};

/**
 * Structural validator for the project `measuredSource` slot (§7.3).
 *
 * H-01: a stored ensemble of version "1" remains READABLE and validates; it
 * reports the migration reason `ensemble-tuples-without-drawn-calibration` and
 * `propagatable: false`, so an old file is neither rejected nor silently
 * upgraded into a layout it does not have. The digest is recomputed from the
 * column bytes, as before, and a version-2 ensemble additionally has its
 * drawn-calibration digest verified.
 */
export function validateMeasuredSource(value: unknown): MeasuredSourceValidation {
  const errors: string[] = [];
  if (!isRecord(value)) {
    return {
      ok: false,
      errors: ["measuredSource must be an object"],
      migration: { migrated: false, fromVersion: "1", toVersion: "1", reasons: [], propagatable: false },
    };
  }
  if (value.schemaVersion !== "1") errors.push('measuredSource.schemaVersion must be "1"');
  const ensembleReport = validateMeasuredSourceEnsemble(value.ensemble, "measuredSource.ensemble", errors);
  validateCampaignFit(value.campaign, "measuredSource.campaign", errors);
  const declaredVersion = isRecord(value.ensemble) && value.ensemble.schemaVersion === "2" ? "2" : "1";
  const migration = {
    migrated: false,
    fromVersion: declaredVersion as "1" | "2",
    toVersion: declaredVersion as "1" | "2",
    reasons: [] as string[],
    propagatable: declaredVersion === "2",
  };
  if (errors.length > 0) return { ok: false, errors, migration };

  // F-1B-01: the stored digest is RECOMPUTED from the column bytes, not just
  // compared as a string. A file whose base64 columns were edited while the
  // digest field kept its value would otherwise stay coupled to the beam
  // provenance.
  const ensemble = (value as MeasuredSourceProjectSection).ensemble;
  let recomputed: string;
  try {
    recomputed = ensembleDigestOf(ensemble);
  } catch (error) {
    return {
      ok: false,
      errors: [`measuredSource.ensemble.tuples are unreadable: ${error instanceof Error ? error.message : String(error)}`],
      migration,
    };
  }
  if (recomputed !== ensemble.digest) {
    return { ok: false, errors: ["measuredSource.ensemble.digest mismatch"], migration };
  }
  if (declaredVersion === "2") {
    let calibration: string;
    try {
      calibration = ensembleCalibrationDigestOf(ensemble);
    } catch (error) {
      return {
        ok: false,
        errors: [
          `measuredSource.ensemble drawn-calibration columns are unreadable: ${error instanceof Error ? error.message : String(error)}`,
        ],
        migration,
      };
    }
    if (calibration !== ensemble.calibrationDigest) {
      return { ok: false, errors: ["measuredSource.ensemble.calibrationDigest mismatch"], migration };
    }
  } else if (ensembleReport.legacy) {
    migration.reasons.push(MEASURED_SOURCE_MIGRATION_REASONS.missingDrawnCalibration);
  }
  return {
    ok: true,
    value: value as MeasuredSourceProjectSection,
    errors: [],
    migration,
  };
}

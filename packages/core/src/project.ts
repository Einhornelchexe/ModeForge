import type { BeamInput, ModeForgeProject } from "./contracts.ts";
import { validateBeamInput, validateComponent, validatePulseInput, type ValidationResult } from "./validation.ts";

/** Parser cap for project JSON (Pack-1-Plan v6 §7.3, R-83). */
export const PROJECT_JSON_MAX_BYTES = 8 * 1024 * 1024;

const widthBasisValues = new Set(["one_over_e2_radius", "fwhm_diameter", "rms_radius", "d4sigma_diameter"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

/**
 * When the stored ensemble digest no longer matches the beam provenance, drop
 * the provenance on load (§7.3). Uses duck typing so core does not import
 * caustic.
 */
export function detachProvenanceOnDigestMismatch(project: ModeForgeProject): ModeForgeProject {
  const beam = project.beam;
  if (beam.kind !== "moment" || beam.provenance?.ensembleDigest === undefined) return project;
  // schemaVersion "2" recovered beams must never be compared against measuredSource.ensemble.digest (Stage 2 / Plan R-15)
  if (beam.provenance.schemaVersion === "2" && beam.provenance.plane === "recovered") {
    return project;
  }
  const measuredSource = project.measuredSource;
  if (!isRecord(measuredSource)) return project;
  const ensemble = measuredSource.ensemble;
  if (!isRecord(ensemble) || !isNonEmptyString(ensemble.digest)) return project;
  if (beam.provenance.ensembleDigest === ensemble.digest) return project;
  const { provenance: _removed, ...rest } = beam;
  return { ...project, beam: rest as BeamInput };
}

export function serializeProject(project: ModeForgeProject): string {
  return JSON.stringify(project, null, 2);
}

/**
 * Does the JSON text exceed `limit` UTF-8 bytes (F-1B-02)?
 *
 * `json.length` counts UTF-16 code units, which is identical for the
 * ASCII/base64 payload of a measured source but wrong for any non-ASCII
 * content; the plan caps BYTES. The check never encodes the whole string
 * (F-35):
 *
 * - every code point costs at least as many UTF-8 bytes as UTF-16 units, so
 *   `json.length > limit` already settles it in constant time - a 10 MiB
 *   string is refused without allocating a 10 MiB byte array;
 * - otherwise the byte count is summed per code point and the loop stops at
 *   the first byte past the limit.
 */
export function utf8ByteLengthExceeds(json: string, limit: number): boolean {
  if (json.length > limit) return true;
  let bytes = 0;
  for (let i = 0; i < json.length; i += 1) {
    const code = json.charCodeAt(i);
    if (code < 0x80) {
      bytes += 1;
    } else if (code < 0x800) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < json.length) {
      const low = json.charCodeAt(i + 1);
      if (low >= 0xdc00 && low <= 0xdfff) {
        // A surrogate pair is one code point in four bytes.
        bytes += 4;
        i += 1;
      } else {
        // A lone surrogate is encoded as U+FFFD.
        bytes += 3;
      }
    } else {
      bytes += 3;
    }
    if (bytes > limit) return true;
  }
  return false;
}

export function parseProjectJson(json: string): ValidationResult<ModeForgeProject> {
  if (utf8ByteLengthExceeds(json, PROJECT_JSON_MAX_BYTES)) {
    return { ok: false, errors: [`project JSON exceeds ${PROJECT_JSON_MAX_BYTES} bytes`] };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch (error) {
    return { ok: false, errors: [error instanceof Error ? error.message : String(error)] };
  }

  if (!isRecord(parsed)) {
    return { ok: false, errors: ["project JSON must be an object"] };
  }

  const candidate = parsed as ModeForgeProject;
  const errors: string[] = [];
  if (candidate.version !== "0.1") errors.push("project version must be 0.1");
  if (!candidate.beam) errors.push("project beam is required");
  if (!Array.isArray(candidate.beamline)) errors.push("project beamline must be an array");

  if (candidate.beam) {
    const beam = validateBeamInput(candidate.beam);
    if (!beam.ok) errors.push(...beam.errors);
  }
  if (Array.isArray(candidate.beamline)) {
    for (const component of candidate.beamline) {
      const result = validateComponent(component);
      if (!result.ok) errors.push(...result.errors);
    }
  }
  if (candidate.pulses !== undefined) {
    const pulse = validatePulseInput(candidate.pulses);
    if (!pulse.ok) errors.push(...pulse.errors);
  }
  if (candidate.display !== undefined) {
    if (!isRecord(candidate.display)) {
      errors.push("project display must be an object");
    } else if (candidate.display.widthBasis !== undefined && !widthBasisValues.has(String(candidate.display.widthBasis))) {
      errors.push("display.widthBasis must be one_over_e2_radius, fwhm_diameter, rms_radius, or d4sigma_diameter");
    }
  }
  if (candidate.measuredSource !== undefined && !isRecord(candidate.measuredSource)) {
    errors.push("measuredSource must be an object when present");
  }
  if (candidate.sourceRecovery !== undefined && !isRecord(candidate.sourceRecovery)) {
    errors.push("sourceRecovery must be an object when present");
  }

  if (
    candidate.beam &&
    candidate.beam.kind === "moment" &&
    candidate.beam.provenance?.schemaVersion === "2" &&
    candidate.beam.provenance.plane === "recovered"
  ) {
    const prov = candidate.beam.provenance;
    if (candidate.sourceRecovery === undefined) {
      errors.push("sourceRecovery is required when beam provenance plane is recovered");
    } else if (!isRecord(candidate.sourceRecovery)) {
      errors.push("sourceRecovery must be an object when beam provenance plane is recovered");
    } else {
      const recovery = candidate.sourceRecovery;
      const recovered = recovery.recovered;
      if (!isRecord(recovered)) {
        errors.push("sourceRecovery.recovered is required when beam provenance plane is recovered");
      } else {
        if (recovered.status !== "calculated") {
          errors.push('sourceRecovery.recovered.status must be "calculated" when beam provenance plane is recovered');
        }
        if (typeof recovered.recoveryDigest !== "string" || recovered.recoveryDigest !== prov.recoveryDigest) {
          errors.push("sourceRecovery.recovered.recoveryDigest does not match beam provenance recoveryDigest");
        }
      }
    }
  }

  if (errors.length > 0) return { ok: false, errors };

  const value = detachProvenanceOnDigestMismatch(candidate);
  return { ok: true, value, errors: [] };
}

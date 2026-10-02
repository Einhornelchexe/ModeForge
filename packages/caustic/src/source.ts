import { validateBeamInput } from "../../core/src/index.ts";
import type { BeamInput, CausticProvenance } from "../../core/src/index.ts";
import type {
  CampaignCalibration,
  CausticCampaignFit,
  CausticGroupInput,
  MeasuredSourceEnsemble,
} from "./contracts.ts";
import { M2_BOUNDARY_TOLERANCE } from "./fit.ts";
import { effectivePlaneStatus } from "./observation.ts";

/**
 * Measured moment source and its provenance (Pack-1-Plan v6 §7.5).
 *
 * z_waist(beamline) = z_0(measurement) - z_ref and D_4sigma,0 = 2 w_0. The
 * M^2 canonicalization for the [1 - 1e-9, 1) band happens HERE, before
 * `validateBeamInput`, because the core validator stays strict (§6.2).
 */

export type CreateMeasuredMomentBeamOptions = {
  powerW?: number;
  ensemble?: MeasuredSourceEnsemble;
  /** Override the campaign fingerprint carried on the fit (§7.2). */
  campaignFingerprint?: string;
  /** Optional overrides; defaults come from the fit record (I-04). */
  zRefMm?: number;
  wavelengthUm?: number;
  /** Injected for deterministic tests; defaults to the current time. Metadata only — never part of campaign/fit/ensemble fingerprints or digests. */
  createdAt?: string;
};

function canonicalizeM2(m2: number): { m2: number; canonicalized: boolean } {
  if (Number.isFinite(m2) && m2 < 1 && m2 >= 1 - M2_BOUNDARY_TOLERANCE) {
    return { m2: 1, canonicalized: true };
  }
  return { m2, canonicalized: false };
}

export function createMeasuredMomentBeam(
  fit: CausticCampaignFit,
  options: CreateMeasuredMomentBeamOptions = {},
): BeamInput {
  if (fit.x.fitStatus === "blocked" || fit.y.fitStatus === "blocked") {
    throw new RangeError("a blocked axis fit is never handed off as a measured source");
  }
  const ensemble = options.ensemble;
  let ensembleStatus: "complete" | "review" | null = null;
  if (ensemble) {
    if (ensemble.uncertaintyStatus === "blocked") {
      throw new RangeError("a blocked uncertainty ensemble is never handed off as a measured source");
    }
    ensembleStatus = ensemble.uncertaintyStatus;
  }

  const wavelengthUm = options.wavelengthUm ?? fit.wavelengthUm;
  const zRefMm = options.zRefMm ?? fit.zRefMm;
  const x = canonicalizeM2(fit.x.m2);
  const y = canonicalizeM2(fit.y.m2);

  const provenance: CausticProvenance = {
    schemaVersion: "1",
    campaignFingerprint: options.campaignFingerprint ?? fit.campaignFingerprint,
    fitFingerprint: fit.fingerprint,
    zRefMm,
    source: fit.source,
    fitStatusX: fit.x.fitStatus,
    fitStatusY: fit.y.fitStatus,
    // Without an ensemble no uncertainty source is quantified, so `complete` is
    // structurally unreachable in stage 1A (§10).
    uncertaintyStatus: ensembleStatus ?? "review",
    m2CanonicalizedX: fit.x.m2CanonicalizedNominal || x.canonicalized,
    m2CanonicalizedY: fit.y.m2CanonicalizedNominal || y.canonicalized,
    createdAt: options.createdAt ?? new Date().toISOString(),
  };
  if (ensemble) provenance.ensembleDigest = ensemble.digest;

  const beam: BeamInput = {
    kind: "moment",
    wavelengthUm,
    d4SigmaDiameterXmm: 2 * fit.x.w0Mm,
    d4SigmaDiameterYmm: 2 * fit.y.w0Mm,
    waistPositionXmm: fit.x.z0Mm - provenance.zRefMm,
    waistPositionYmm: fit.y.z0Mm - provenance.zRefMm,
    m2x: x.m2,
    m2y: y.m2,
    provenance,
  };
  if (options.powerW !== undefined) beam.powerW = options.powerW;

  const validation = validateBeamInput(beam);
  if (!validation.ok) {
    throw new RangeError(`measured moment source is invalid: ${validation.errors.join("; ")}`);
  }
  return beam;
}

const momentFieldsThatDetach = [
  "wavelengthUm",
  "powerW",
  "d4SigmaDiameterXmm",
  "d4SigmaDiameterYmm",
  "waistPositionXmm",
  "waistPositionYmm",
  "m2x",
  "m2y",
] as const;

/**
 * Pure detach rule (§7.5, R-90): a manual edit to the wavelength, the power or
 * any source parameter removes the provenance. When nothing relevant changed
 * the very same object is returned, so callers can compare by reference.
 */
export function detachProvenanceIfChanged(prev: BeamInput, next: BeamInput): BeamInput {
  if (next.kind !== "moment" || next.provenance === undefined) return next;
  if (prev.kind !== "moment") return next;
  const before = prev as Record<string, unknown>;
  const after = next as Record<string, unknown>;
  let changed = false;
  for (const field of momentFieldsThatDetach) {
    if (!Object.is(before[field], after[field])) {
      changed = true;
      break;
    }
  }
  if (!changed) return next;
  const { provenance: _dropped, ...rest } = next;
  return rest;
}

/**
 * Unquantified uncertainty sources (§6.2 delta D-07). A non-empty list makes
 * `uncertaintyStatus: "complete"` unreachable regardless of the draw counts.
 */
export function collectUnquantifiedSources(input: {
  groups: readonly CausticGroupInput[];
  calibration: CampaignCalibration;
}): string[] {
  const sources: string[] = [];
  const add = (name: string): void => {
    if (!sources.includes(name)) sources.push(name);
  };
  const parameters = ["pitchX", "pitchY", "wavelength", "zOrigin", "zScale"] as const;
  for (const parameter of parameters) {
    if (input.calibration[parameter].kind === "unknown") add(parameter);
  }
  for (const group of input.groups) {
    const included = group.frames.filter((frame) => effectivePlaneStatus(frame) !== "blocked");
    if (included.length === 0) continue;
    if (included.some((frame) => !frame.noise.available)) add("frame-noise");
    for (const frame of included) {
      if (frame.radiometry.status === "unknown") add("radiometry");
      if (frame.radiometry.flatFieldStatus === "unknown") add("flat-field");
      if (!frame.mapping.confirmed) add("mapping");
    }
  }
  return sources;
}

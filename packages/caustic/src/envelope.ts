import { warning } from "../../core/src/index.ts";
import type {
  BeamInput,
  BeamlineComponent,
  BeamlineResult,
  SimulationWarning,
} from "../../core/src/index.ts";
import { simulateBeamline } from "../../optics/src/index.ts";
import type { CampaignCalibration, CausticCampaignFit, CausticPlaneGroup, MeasuredSourceEnsemble } from "./contracts.ts";
import {
  decodeEnsembleTuples,
  ensembleCalibrationDigestOf,
  ensembleDigestOf,
  generateMeasuredSourceEnsemble,
} from "./ensemble.ts";
import type { RecoveryUncertainty } from "./recovery-contracts.ts";

/**
 * Ensemble propagation of a measured source (Pack-1-Plan v6 §8.3).
 *
 * `simulateBeamline` puts a grid point only on component boundaries and never
 * reads `zStepMm`, so this function segments the free-space components itself
 * and runs the nominal beam AND every draw on that same grid. The bands are
 * quantiles over the SURVIVING draws; from the first aperture plane whose
 * clipping risk exceeds the policy the downstream band is suppressed instead of
 * being shown as an unconditional prediction.
 *
 * H-01: a tuple is propagated with the calibration draw it was FITTED with —
 * the stored drawn wavelength and the stored drawn z map. `M^2 * lambda` then
 * reproduces the fitted divergence instead of `lambda* / lambda_nominal` of it,
 * and the waist position is taken against the drawn coordinate of the
 * reference plane, `zScale * zRefMm + zOffsetMm`, not against the nominal one.
 */

/** Segments per beamline by default: total length / 200 (§8.3 R-102). */
export const DEFAULT_Z_SEGMENTS = 200;
/** m_model below this clips the draw at that plane (§8.1). */
export const MARGIN_CLIPPED = 1;
/** Clipping risk above this suppresses the downstream band (§8.3). */
export const CLIPPING_RISK_LIMIT = 0.05;
/** Fewer survivors than this suppress the downstream band (§8.3, policy). */
export const MIN_SURVIVORS = 512;

export type MeasuredEnvelopeBand = {
  q16: number[];
  q84: number[];
  q025: number[];
  q975: number[];
  suppressedFromIndex: number | null;
};

export type ClippedPlaneCount = {
  componentId: string;
  surfaceIndex: number;
  /** Draws whose m_model at this plane is below 1. */
  clipped: number;
  /** (sourceValid - survivors) / sourceValid at this plane. */
  risk: number;
  /** Draws with no clipped plane up to and including this one. */
  survivors: number;
};

export type MeasuredEnvelopeResult = {
  nominal: BeamlineResult;
  bands: { zGridMm: number[]; x: MeasuredEnvelopeBand; y: MeasuredEnvelopeBand } | null;
  draws: {
    sourceValid: number;
    boundaryTruncated: number;
    sourceInvalid: number;
    clippedPerPlane: ClippedPlaneCount[];
  };
  propagationStatus: "modeled" | "conditional-no-clipping" | "clipping-unmodeled";
  clippingRisk: number;
  warnings: SimulationWarning[];
};

export type MeasuredEnvelopeSource =
  | { kind: "ensemble"; ensemble: MeasuredSourceEnsemble }
  | { kind: "recovered"; uncertainty: RecoveryUncertainty }
  | {
      kind: "campaign";
      fit: CausticCampaignFit;
      groups: readonly CausticPlaneGroup[];
      calibration: CampaignCalibration;
      fitWeighting?: "ols" | "wls";
      pitchUmX?: number;
      pitchUmY?: number;
      unquantifiedSources?: readonly string[];
    };

export type SimulateMeasuredBeamEnsembleInput = {
  /** Nominal source: `kind: "moment"`, normally with provenance. */
  beam: BeamInput;
  source: MeasuredEnvelopeSource;
  components: BeamlineComponent[];
  zStepMm?: number;
  /**
   * Measurement coordinate that maps to beamline z = 0. Taken from the beam
   * provenance or from the campaign fit; only needed when neither carries it.
   * Under a drawn z calibration the DRAWN coordinate of that plane is
   * `zScale * zRefMm + zOffsetMm` (H-01).
   */
  zRefMm?: number;
};

function componentLengthMm(component: BeamlineComponent): number {
  if (component.kind === "free-space") return component.lengthMm;
  if (component.kind === "slab") return component.thicknessMm;
  if (component.kind === "thick-lens") return component.thicknessMm;
  if (component.kind === "surface-stack") {
    return component.surfaces.reduce((sum, surface) => sum + surface.thicknessAfterMm, 0);
  }
  return 0;
}

/** Geometric length of the beamline in mm. */
export function beamlineLengthMm(components: readonly BeamlineComponent[]): number {
  let total = 0;
  for (const component of components) total += componentLengthMm(component);
  return total;
}

/**
 * Split every free-space component into segments of at most `zStepMm` (§8.3).
 * The segment lengths add up to the original length EXACTLY, so no downstream
 * component moves; a split segment carries the original id plus `#index`.
 * Components with internal geometry (slab, thick lens, surface stack) are not
 * segmented — sampling inside a medium is out of scope (§8.2).
 */
export function segmentComponents(
  components: readonly BeamlineComponent[],
  zStepMm: number,
): BeamlineComponent[] {
  if (!(zStepMm > 0)) throw new RangeError("segmentComponents needs a positive step");
  const out: BeamlineComponent[] = [];
  for (const component of components) {
    if (component.kind !== "free-space" || !(component.lengthMm > zStepMm)) {
      out.push(component);
      continue;
    }
    const count = Math.ceil(component.lengthMm / zStepMm);
    const step = component.lengthMm / count;
    let used = 0;
    for (let index = 0; index < count; index += 1) {
      const lengthMm = index === count - 1 ? component.lengthMm - used : step;
      used += step;
      const segment: BeamlineComponent = {
        id: `${component.id}#${index}`,
        kind: "free-space",
        lengthMm,
      };
      if (component.refractiveIndex !== undefined) segment.refractiveIndex = component.refractiveIndex;
      out.push(segment);
    }
  }
  return out;
}

export type ClippingDecision = {
  propagationStatus: MeasuredEnvelopeResult["propagationStatus"];
  clippingRisk: number;
  risks: number[];
  /** First aperture plane whose band is suppressed, or null. */
  suppressFromPlaneIndex: number | null;
};

/**
 * The §8.3 decision as a pure function. `survivors` is monotonically
 * non-increasing over the planes, so the maximum risk sits at the last plane;
 * the suppression starts at the FIRST plane that breaks either policy.
 */
export function decideClipping(input: {
  sourceValid: number;
  survivors: readonly number[];
  minSurvivors?: number;
}): ClippingDecision {
  const minSurvivors = input.minSurvivors ?? MIN_SURVIVORS;
  const risks: number[] = [];
  let clippingRisk = 0;
  let suppressFromPlaneIndex: number | null = null;
  for (let plane = 0; plane < input.survivors.length; plane += 1) {
    const risk = input.sourceValid > 0 ? (input.sourceValid - input.survivors[plane]) / input.sourceValid : 0;
    risks.push(risk);
    if (risk > clippingRisk) clippingRisk = risk;
    if (suppressFromPlaneIndex === null && (risk > CLIPPING_RISK_LIMIT || input.survivors[plane] < minSurvivors)) {
      suppressFromPlaneIndex = plane;
    }
  }
  const propagationStatus: MeasuredEnvelopeResult["propagationStatus"] =
    suppressFromPlaneIndex !== null
      ? "clipping-unmodeled"
      : clippingRisk > 0
        ? "conditional-no-clipping"
        : "modeled";
  return { propagationStatus, clippingRisk, risks, suppressFromPlaneIndex };
}

function quantileAt(sorted: Float64Array, count: number, p: number): number {
  if (count === 0) return Number.NaN;
  const rank = Math.ceil(p * count);
  const index = Math.min(count - 1, Math.max(0, rank - 1));
  return sorted[index];
}

export function simulateMeasuredBeamEnsemble(
  input: SimulateMeasuredBeamEnsembleInput,
): MeasuredEnvelopeResult {
  const beam = input.beam;
  if (beam.kind !== "moment") {
    throw new RangeError("simulateMeasuredBeamEnsemble propagates a measured moment source");
  }
  const warnings: SimulationWarning[] = [];

  if (input.source.kind === "ensemble") {
    // F-1B-01: a stored ensemble is only propagated when its digest still
    // matches its own column bytes.
    const recomputed = ensembleDigestOf(input.source.ensemble);
    if (recomputed !== input.source.ensemble.digest) {
      throw new RangeError("measured source ensemble digest does not match its tuple bytes");
    }
  }
  if (input.source.kind === "recovered") {
    // The back-calculated columns are checked exactly as hard as the archived
    // ones: a recovered source that no longer describes its own bytes is not
    // propagated at all (Plan v2, "API und Auswahl der aktiven Huelle").
    const recovered = input.source.uncertainty.ensemble;
    if (ensembleDigestOf(recovered) !== recovered.digest) {
      throw new RangeError("recovered source ensemble digest does not match its tuple bytes");
    }
    if (input.source.uncertainty.coordinateFrame !== "source") {
      throw new RangeError("a recovered ensemble is only propagated in source coordinates");
    }
  }
  const ensemble =
    input.source.kind === "ensemble"
      ? input.source.ensemble
      : input.source.kind === "recovered"
        ? input.source.uncertainty.ensemble
        : generateMeasuredSourceEnsemble({
            fit: input.source.fit,
            groups: input.source.groups,
            calibration: input.source.calibration,
            fitWeighting: input.source.fitWeighting,
            pitchUmX: input.source.pitchUmX,
            pitchUmY: input.source.pitchUmY,
            unquantifiedSources: input.source.unquantifiedSources,
          });

  const isRecovered =
    (beam.provenance as { plane?: string } | undefined)?.plane === "recovered" ||
    input.source.kind === "recovered";

  if (isRecovered && input.zRefMm !== undefined && input.zRefMm !== 0) {
    throw new RangeError("a recovered source is only propagated with reference plane zRefMm = 0");
  }

  const zRefMm = isRecovered
    ? 0
    : (input.zRefMm ??
       beam.provenance?.zRefMm ??
       (input.source.kind === "campaign" ? input.source.fit.zRefMm : undefined));
  if (zRefMm === undefined || !Number.isFinite(zRefMm)) {
    throw new RangeError("simulateMeasuredBeamEnsemble needs the reference plane of the campaign");
  }

  if (isRecovered) {
    if (beam.provenance?.ensembleDigest !== undefined && beam.provenance.ensembleDigest !== ensemble.digest) {
      throw new RangeError(
        `recovered source provenance ensemble digest mismatch: beam claims ${beam.provenance.ensembleDigest} but ensemble has ${ensemble.digest}`,
      );
    }
    const calibDigest = ensembleCalibrationDigestOf(ensemble);
    const provenanceCalib = (beam.provenance as { ensembleCalibrationDigest?: string } | undefined)?.ensembleCalibrationDigest;
    if (provenanceCalib !== undefined && calibDigest !== null && provenanceCalib !== calibDigest) {
      throw new RangeError(
        `recovered source provenance calibration digest mismatch: beam claims ${provenanceCalib} but ensemble has ${calibDigest}`,
      );
    }
  } else {
    if (beam.provenance?.ensembleDigest !== undefined && beam.provenance.ensembleDigest !== ensemble.digest) {
      warnings.push(
        warning(
          "CAUSTIC_PROVENANCE_DETACHED",
          "the source provenance points at a different ensemble digest; the stored ensemble no longer describes this source",
          "warning",
        ),
      );
    }
  }
  if (ensemble.uncertaintyStatus === "review") {
    warnings.push(
      warning(
        "CAUSTIC_ENSEMBLE_REVIEW",
        `the uncertainty ensemble is under review: ${ensemble.reasons.join(", ")}`,
        "warning",
      ),
    );
  }
  const tuples = decodeEnsembleTuples(ensemble);
  if (tuples.count === 0) {
    throw new RangeError("simulateMeasuredBeamEnsemble needs at least one usable draw");
  }

  // H-01: the six moment columns live in the DRAWN measurement coordinate and
  // against the DRAWN wavelength. Without the drawn calibration a tuple cannot
  // be propagated into the beamline frame at all, so a version-1 ensemble is
  // refused instead of being propagated into a geometry it never had.
  const drawnWavelengthUm = tuples.wavelengthUm;
  const drawnZScale = tuples.zScale;
  const drawnZOffsetMm = tuples.zOffsetMm;
  if (drawnWavelengthUm === undefined || drawnZScale === undefined || drawnZOffsetMm === undefined) {
    throw new RangeError(
      "the stored ensemble carries no drawn calibration columns; regenerate it from its campaign before propagating it",
    );
  }
  if (
    ensemble.calibrationDigest === undefined ||
    ensembleCalibrationDigestOf(ensemble) !== ensemble.calibrationDigest
  ) {
    throw new RangeError("measured source ensemble calibration digest does not match its tuple bytes");
  }

  const totalLengthMm = beamlineLengthMm(input.components);
  const zStepMm =
    input.zStepMm !== undefined && input.zStepMm > 0
      ? input.zStepMm
      : totalLengthMm > 0
        ? totalLengthMm / DEFAULT_Z_SEGMENTS
        : 1;
  const components = segmentComponents(input.components, zStepMm);

  const nominal = simulateBeamline({ version: "0.1", beam, components, zStepMm });
  const zGridMm = nominal.zGridMm;
  const gridCount = zGridMm.length;
  const planes = nominal.aperturePlanes ?? [];
  const planeCount = planes.length;

  const count = tuples.count;
  const radiusX = new Float64Array(gridCount * count);
  const radiusY = new Float64Array(gridCount * count);
  const firstClipZmm = new Float64Array(count).fill(Number.POSITIVE_INFINITY);
  const clippedAtPlane = new Int32Array(planeCount);
  const survivors = new Int32Array(planeCount);
  let boundaryTruncated = 0;

  const drawBeam: BeamInput = {
    kind: "moment",
    wavelengthUm: beam.wavelengthUm,
    d4SigmaDiameterXmm: beam.d4SigmaDiameterXmm,
    d4SigmaDiameterYmm: beam.d4SigmaDiameterXmm,
    waistPositionXmm: 0,
    waistPositionYmm: 0,
    m2x: 1,
    m2y: 1,
  };
  if (beam.powerW !== undefined) drawBeam.powerW = beam.powerW;

  for (let draw = 0; draw < count; draw += 1) {
    if (tuples.flags[draw] !== 0) boundaryTruncated += 1;
    // A draw is not a handoff source, so it carries no provenance: the tuple
    // already IS the drawn source, and the provenance of the nominal beam
    // would claim a status the draw does not have.
    //
    // H-01: the divergence of a tuple is `M^2 * lambda* / (pi w0)` with the
    // DRAWN wavelength and the waist sits at `z0* - zRef*`, where `zRef*` is
    // the drawn coordinate of the reference plane. Using the nominal
    // wavelength or the nominal reference plane mixes two geometries.
    const drawnZReferenceMm = drawnZScale[draw] * zRefMm + drawnZOffsetMm[draw];
    drawBeam.wavelengthUm = drawnWavelengthUm[draw];
    drawBeam.d4SigmaDiameterXmm = 2 * tuples.w0xMm[draw];
    drawBeam.d4SigmaDiameterYmm = 2 * tuples.w0yMm[draw];
    drawBeam.waistPositionXmm = tuples.z0xMm[draw] - drawnZReferenceMm;
    drawBeam.waistPositionYmm = tuples.z0yMm[draw] - drawnZReferenceMm;
    drawBeam.m2x = tuples.m2x[draw];
    drawBeam.m2y = tuples.m2y[draw];

    const result = simulateBeamline({ version: "0.1", beam: drawBeam, components, zStepMm });
    if (result.zGridMm.length !== gridCount) {
      throw new RangeError("a draw produced a different z grid than the nominal beamline");
    }
    const drawX = result.envelope.radiusXmm;
    const drawY = result.envelope.radiusYmm ?? result.envelope.radiusXmm;
    for (let index = 0; index < gridCount; index += 1) {
      radiusX[index * count + draw] = drawX[index];
      radiusY[index * count + draw] = drawY[index];
    }

    const drawPlanes = result.aperturePlanes ?? [];
    if (drawPlanes.length !== planeCount) {
      throw new RangeError("a draw produced a different aperture-plane list than the nominal beamline");
    }
    let surviving = true;
    for (let plane = 0; plane < planeCount; plane += 1) {
      if (drawPlanes[plane].marginModel < MARGIN_CLIPPED) {
        clippedAtPlane[plane] += 1;
        if (surviving) firstClipZmm[draw] = drawPlanes[plane].zMm;
        surviving = false;
      }
      if (surviving) survivors[plane] += 1;
    }
  }

  const decision = decideClipping({ sourceValid: count, survivors: Array.from(survivors) });
  const clippedPerPlane: ClippedPlaneCount[] = planes.map((plane, index) => ({
    componentId: plane.componentId,
    surfaceIndex: plane.surfaceIndex,
    clipped: clippedAtPlane[index],
    risk: decision.risks[index],
    survivors: survivors[index],
  }));

  let suppressedFromIndex: number | null = null;
  if (decision.suppressFromPlaneIndex !== null) {
    const suppressZmm = planes[decision.suppressFromPlaneIndex].zMm;
    const found = zGridMm.findIndex((z) => z >= suppressZmm);
    suppressedFromIndex = found < 0 ? gridCount : found;
  }

  const scratch = new Float64Array(count);
  const buildBand = (values: Float64Array): MeasuredEnvelopeBand => {
    const q16: number[] = [];
    const q84: number[] = [];
    const q025: number[] = [];
    const q975: number[] = [];
    for (let index = 0; index < gridCount; index += 1) {
      if (suppressedFromIndex !== null && index >= suppressedFromIndex) {
        q16.push(Number.NaN);
        q84.push(Number.NaN);
        q025.push(Number.NaN);
        q975.push(Number.NaN);
        continue;
      }
      const z = zGridMm[index];
      let eligible = 0;
      for (let draw = 0; draw < count; draw += 1) {
        // A draw has no modeled envelope from its first clipped plane on.
        if (firstClipZmm[draw] <= z) continue;
        scratch[eligible] = values[index * count + draw];
        eligible += 1;
      }
      const view = scratch.subarray(0, eligible);
      view.sort();
      q16.push(quantileAt(view, eligible, 0.16));
      q84.push(quantileAt(view, eligible, 0.84));
      q025.push(quantileAt(view, eligible, 0.025));
      q975.push(quantileAt(view, eligible, 0.975));
    }
    return { q16, q84, q025, q975, suppressedFromIndex };
  };

  if (decision.clippingRisk > 0) {
    warnings.push(
      warning(
        "CAUSTIC_APERTURE_CLIPPING_RISK",
        `${(100 * decision.clippingRisk).toFixed(2)} % of the propagated draws are clipped at an aperture plane; the bands are conditional on no clipping`,
        decision.propagationStatus === "clipping-unmodeled" ? "error" : "warning",
      ),
    );
  }

  return {
    nominal,
    bands: { zGridMm, x: buildBand(radiusX), y: buildBand(radiusY) },
    draws: {
      sourceValid: count,
      boundaryTruncated,
      sourceInvalid: ensemble.invalidCount,
      clippedPerPlane,
    },
    propagationStatus: decision.propagationStatus,
    clippingRisk: decision.clippingRisk,
    warnings,
  };
}

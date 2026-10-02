import { dmath, fingerprintOf } from '../../core/src/index.ts';
import type { BeamInput } from '../../core/src/index.ts';
import { composeMatrices, freeSpaceMatrix, invertMatrix, type AbcdMatrix } from '../../optics/src/matrix.ts';
import { createDrawStream, drawDistribution, isInactive, type DrawStream } from './calibration.ts';
import type { CausticCampaignFit, MeasuredSourceEnsemble, UncertaintyDistribution } from './contracts.ts';
import {
  checkTrainAperture,
  deembedCampaignFit,
  deembedWaistFromSigma,
  sigmaFromWaist,
  type MeasurementTrainRecovery,
  type RecoveryConditioning,
  type TrainApertureCheck,
  type TrainRejectionReason,
  type TrainUncertaintySourceName,
} from './deembed.ts';
import {
  bytesToBase64,
  classifyEnsembleStatus,
  decodeEnsembleTuples,
  ensembleCalibrationDigestOf,
  ensembleDigestOf,
} from './ensemble.ts';
import { orderStatisticQuantile } from './lof.ts';
import {
  RECOVERY_RANK_ERROR_SHIFT_SIGMA,
  buildEnsembleConditioning,
  computeStabilizedQuantityInterval,
  outerSurvivorEdges,
  type NominalValuesCollection,
} from './recovery-conditioning.ts';
import {
  MEASURED_GENERATION_RECIPE_V1,
  MEASURED_GENERATION_RECIPE_V2,
  RECOVERY_REASON_APERTURE_COUPLING_UNRESOLVED,
  RECOVERY_REASON_COUPLED_SOURCE_UNSUPPORTED,
  RECOVERY_REASON_COUPLING_EVIDENCE_UNAVAILABLE,
  RECOVERY_REASON_GEOMETRY_DEPENDENCE_UNKNOWN,
  RECOVERY_REASON_GEOMETRY_UNCERTAINTY_UNKNOWN,
  RECOVERY_REASON_MEASUREMENT_GENERATION_RECALCULATION_REQUIRED,
  RECOVERY_REASON_MEASUREMENT_GENERATION_UNVERIFIED,
  RECOVERY_UNQUANTIFIED_TRAIN_STACK_MODEL,
  RECOVERY_UNQUANTIFIED_UPSTREAM_BACKGROUND_MODEL,
  TRAIN_DRAW_SEED,
  type AssessRecoveryApertureFn,
  type AssessRecoveryAxisModelFn,
  type RecoverSourceEnsembleEligibility,
  type RecoverSourceEnsembleFn,
  type RecoverSourceEnsembleInput,
  type RecoverSourceEnsembleResult,
  type RecoveryBandsProduct,
  type RecoveryEligibilityReason,
  type RecoveryRefusalReason,
  type RecoverySamplingErrors,
  type RecoveryUncertainty,
  type SourceRecoverySampling,
} from './recovery-contracts.ts';
import {
  measurementTrainOpticMatrix,
  measurementTrainThicknessMm,
  type MeasurementTrain,
  type MeasurementTrainOptic,
} from './train.ts';

// ============================================================================
// Recovery ensemble: the measured draws mapped through the measurement train
// with their OWN drawn calibration and an independently drawn geometry
// (Plan/MESSSTRECKE_RUECKRECHNUNG_PLAN v2.md, "Stufe 3", sections
// "Ensembleabbildung mit richtiger Geometrie" and "Beiträge kombinieren").
//
// The naive sum of squares of local contributions is NOT a release-effective
// band (E-02). Three diagnostically separated products are evaluated with the
// full non-linear mapping and never added together:
//
//   1. measurement alone - every stored tuple through the NOMINAL geometry,
//   2. train alone       - the nominal measured fit through the geometry draws,
//   3. combined          - tuple i together with geometry draw i.
//
// Products 2 and 3 share the very same standardized geometry draws, so the
// comparison between them is stable instead of two independent Monte Carlo
// clouds.
//
// Determinism is contract: ONE stream is created before the loop, its seed is
// TRAIN_DRAW_SEED, the per-tuple order is (L, entryZ, f), `fixed` and
// `unknown` consume nothing, and a rejected draw is counted with its reason -
// never replaced and never drawn again.
//
// The beam quality factor M2 travels bit-identically with its input index; the
// geometry contributes exactly zero to it and it is never refused for
// conditioning reasons.
//
// The bands are built from the draws that SURVIVED the non-linear mapping.
// That is a conditioning and not a detail: a rejected draw owns no mapped
// value at all, so the missing mass cannot be interpolated - it can only be
// bracketed. `computeStabilizedQuantityInterval` takes the rank stabilization
// on all nDraws draws and quotes it at the survivor ranks L - r and U, which
// enclose the complete sample's stabilized band whatever was rejected; once the
// survivors no longer reach those ranks the band is a flagged survivor
// diagnosis and releases nothing. No band of this module claims an uncertainty
// it cannot see.
// ============================================================================

/** Calculation recipe tag of the full non-linear recovery mapping (v1). */
export const RECOVERY_METHOD_NONLINEAR_V1 = 'recovery-nonlinear-ensemble-v1' as const;

/** Calculation recipe tag of the full non-linear recovery mapping (v2). */
export const RECOVERY_METHOD_NONLINEAR_V2 = 'recovery-nonlinear-ensemble-v2' as const;

/**
 * Recipe tag of the diagnostic run performed when the dependence between the
 * stated geometry uncertainties is NOT declared (v1).
 * The name says what it is: a calculation under an ASSUMED independence,
 * never a claimed total uncertainty and never an adoptable source.
 */
export const RECOVERY_METHOD_INDEPENDENCE_ASSUMED_V1 =
  'recovery-nonlinear-ensemble-v1/independence-assumed-diagnostic' as const;

/**
 * Recipe tag of the diagnostic run performed when the dependence between the
 * stated geometry uncertainties is NOT declared (v2).
 * The name says what it is: a calculation under an ASSUMED independence,
 * never a claimed total uncertainty and never an adoptable source.
 */
export const RECOVERY_METHOD_INDEPENDENCE_ASSUMED_V2 =
  'recovery-nonlinear-ensemble-v2/independence-assumed-diagnostic' as const;

/** Relative rounding budget for covariance symmetry, diagonal match and pivots. */
export const RECOVERY_COVARIANCE_TOLERANCE = 1e-12;

/**
 * Relative budget of the positive semidefiniteness test and of the
 * reconstruction check, applied to the pivot's OWN declared variance.
 *
 * The budget has to be relative: an absolute one taken from the largest
 * diagonal entry is what let a declared variance of 1e-16 be silently repaired
 * into 4e-16 next to a variance of 1 - the small pivot vanished inside a budget
 * that belonged to the large scale.
 */
export const RECOVERY_PIVOT_RELATIVE_TOLERANCE = 1e-12;

/** Draw order of the geometry stream; it is a calculation contract (R-11/R-12). */
export const GEOMETRY_PARAMETER_ORDER = ['sourceToEntry', 'entryZ', 'focalLength'] as const;

export type GeometryParameter = (typeof GEOMETRY_PARAMETER_ORDER)[number];

const GEOMETRY_SOURCE_NAME: Record<GeometryParameter, TrainUncertaintySourceName> = {
  sourceToEntry: 'train-source-to-entry',
  entryZ: 'train-entry-z',
  focalLength: 'train-focal-length',
};

/** Machine-readable reason of a rejected geometry draw; never a free text. */
export type RecoveryDrawRejection =
  | 'geometry-not-finite'
  | 'source-not-upstream'
  | 'optic-afocal'
  | 'matrix-singular'
  | 'nonphysical-moments'
  | 'tuple-not-finite'
  | 'aperture-clipped';

export type RecoverSourceEnsembleGates = {
  /** Lane H coupling gate. Absent means "not established", never "compatible". */
  assessAxisModel?: AssessRecoveryAxisModelFn;
  /** Lane H aperture gate with its trace reserve. */
  assessAperture?: AssessRecoveryApertureFn;
};

// ---------------------------------------------------------------------------
// Geometry draw specification
// ---------------------------------------------------------------------------

type GeometrySpec = {
  dependence: SourceRecoverySampling['geometryDependence'];
  /** Distribution per parameter; `undefined` when the train declares none. */
  distributions: Record<GeometryParameter, UncertaintyDistribution | undefined>;
  /** Parameters that actually consume a random number, in draw order. */
  active: GeometryParameter[];
  /** Lower triangular factor over `active`, only for `joint-normal`. */
  factor: number[][] | null;
  quantified: TrainUncertaintySourceName[];
  unquantified: TrainUncertaintySourceName[];
};

function distributionsOf(train: MeasurementTrain): Record<GeometryParameter, UncertaintyDistribution | undefined> {
  return {
    sourceToEntry: train.uncertainty.sourceToEntry,
    entryZ: train.uncertainty.entryZ,
    focalLength: train.optic.kind === 'thin-lens' ? train.uncertainty.focalLength : undefined,
  };
}

function nominalOf(train: MeasurementTrain, parameter: GeometryParameter): number | undefined {
  if (parameter === 'sourceToEntry') return train.sourceToEntryMm;
  if (parameter === 'entryZ') return train.entryZmm;
  return train.optic.kind === 'thin-lens' ? train.optic.focalLengthMm : undefined;
}

/**
 * Budget one matrix entry may deviate by: the caller's optional ABSOLUTE
 * budget plus the relative budget of the entry's OWN magnitude and of the
 * Cauchy-Schwarz bound `sqrt(|a_rr a_cc|)` that limits every product the
 * elimination accumulates for that entry.
 *
 * The scale has to belong to the entry itself. An off-diagonal entry is NOT
 * measured against the largest diagonal of the matrix: next to a declared
 * variance of 1e13 a coupling of 1 into a direction whose own variance is
 * 1e-6 fits into a budget taken from the 1e13 - and deleting that coupling
 * produced the positive semidefinite factor of a matrix that was never
 * declared.
 *
 * On the diagonal the bound collapses onto the entry itself, which is exactly
 * the pivot view of R-11: a pivot is judged against its own declared variance.
 */
function entryBudgetOf(
  matrix: readonly (readonly number[])[],
  row: number,
  column: number,
  absoluteTolerance: number,
): number {
  // The two square roots are taken separately and multiplied: the product is
  // the same as `sqrt(|a_rr a_cc|)` but does not overflow for large variances.
  const cauchySchwarz =
    dmath.sqrt(Math.abs(matrix[row][row])) * dmath.sqrt(Math.abs(matrix[column][column]));
  const scale = Math.max(Math.abs(matrix[row][column]), cauchySchwarz);
  return Math.max(absoluteTolerance, RECOVERY_PIVOT_RELATIVE_TOLERANCE * scale);
}

/**
 * Verifies `L L^T` against the DECLARED covariance as the factorization would
 * reconstruct it - EVERY entry, including each entry of a direction whose pivot
 * vanished. A factor that does not reproduce the declaration is not returned at
 * all: a silent repair is worse than a refusal, because the repaired matrix
 * looks like a successful check.
 */
function reconstructionMatches(
  matrix: readonly (readonly number[])[],
  factor: readonly (readonly number[])[],
  absoluteTolerance: number,
): boolean {
  const size = matrix.length;
  for (let row = 0; row < size; row += 1) {
    for (let column = 0; column <= row; column += 1) {
      let reconstructed = 0;
      for (let k = 0; k <= column; k += 1) reconstructed += factor[row][k] * factor[column][k];
      const budget = entryBudgetOf(matrix, row, column, absoluteTolerance);
      if (Math.abs(reconstructed - matrix[row][column]) > budget) return false;
    }
  }
  return true;
}

/**
 * Lower Cholesky factor with the rounding budget of R-11.
 *
 * `tolerance` is an additional ABSOLUTE budget in the unit of the matrix; a
 * caller without one of its own passes 0 and receives a purely relative
 * statement. The positive semidefiniteness test is relative to the respective
 * pivot - the same view as a scale-balanced correlation matrix: a pivot is
 * canonicalized to zero only while it stays inside the relative budget of its
 * OWN declared variance, and a pivot beyond that budget is a genuinely
 * indefinite declaration and is refused. A rank-deficient declaration
 * (rho = 1) still factorizes exactly.
 *
 * A pivot that vanished is admissible only while its ENTIRE remaining column
 * vanishes within the respective entry's own budget - for every following row,
 * not just for one. Any other entry of a vanished direction is a coupling into
 * a direction without spread, i.e. a negative minor of the declaration, and is
 * refused. Afterwards `L L^T` is verified entry by entry against the COMPLETE
 * declared covariance, so no entry can be dropped without being seen.
 */
export function lowerCholeskyFactor(matrix: readonly (readonly number[])[], tolerance: number): number[][] | null {
  const size = matrix.length;
  for (let row = 0; row < size; row += 1) {
    for (let column = 0; column <= row; column += 1) {
      // A declaration that carries a non-finite entry states no covariance at
      // all; it is refused instead of being measured against a budget that
      // would have to be invented for it.
      if (!Number.isFinite(matrix[row][column])) return null;
    }
  }
  const factor = Array.from({ length: size }, () => new Array<number>(size).fill(0));
  for (let row = 0; row < size; row += 1) {
    for (let column = 0; column <= row; column += 1) {
      let sum = matrix[row][column];
      for (let k = 0; k < column; k += 1) sum -= factor[row][k] * factor[column][k];
      if (row === column) {
        // The pivot is judged against its own declared variance. For
        // [[1, 2e-8], [2e-8, 1e-16]] that pivot is 1e-16 - 4e-16 = -3e-16:
        // clearly beyond the relative budget, so the declaration is indefinite
        // and is refused instead of being repaired by four times.
        const pivotBudget = entryBudgetOf(matrix, row, row, tolerance);
        if (sum < -pivotBudget) return null;
        factor[row][row] = sum > pivotBudget ? dmath.sqrt(sum) : 0;
      } else if (factor[column][column] === 0) {
        // A zero pivot forces the WHOLE remaining column of that direction to
        // vanish; anything else would reconstruct a covariance the declaration
        // does not carry. The budget must be the entry's own and must not be
        // taken from the largest diagonal of the matrix - next to a variance of
        // 1e13 it swallowed a declared coupling of 1 and returned the factor of
        // a different, positive semidefinite matrix.
        if (Math.abs(sum) > entryBudgetOf(matrix, row, column, tolerance)) return null;
        factor[row][column] = 0;
      } else {
        factor[row][column] = sum / factor[column][column];
      }
    }
  }
  return reconstructionMatches(matrix, factor, tolerance) ? factor : null;
}

/**
 * Builds the geometry draw specification and enforces R-17.
 *
 * With `joint-normal` the covariance is the single truth about the spread, so
 * it must not contradict the per-parameter declaration: every active parameter
 * is `normal`, its variance matches the declared sigma squared, and every
 * inactive parameter carries a strictly zero row and column.
 */
export function buildGeometrySpec(
  train: MeasurementTrain,
  sampling: SourceRecoverySampling,
): { ok: true; spec: GeometrySpec } | { ok: false; reasons: RecoveryRefusalReason[]; errors: string[] } {
  const distributions = distributionsOf(train);
  const quantified: TrainUncertaintySourceName[] = [];
  const unquantified: TrainUncertaintySourceName[] = [];
  const active: GeometryParameter[] = [];

  for (const parameter of GEOMETRY_PARAMETER_ORDER) {
    const distribution = distributions[parameter];
    const name = GEOMETRY_SOURCE_NAME[parameter];
    if (distribution === undefined) continue;
    if (distribution.kind === 'unknown') {
      unquantified.push(name);
      continue;
    }
    if (distribution.kind === 'fixed') continue;
    quantified.push(name);
    active.push(parameter);
  }
  // A stack is frozen geometry, but a focal-length uncertainty noted anyway is
  // named instead of being swallowed.
  if (train.optic.kind !== 'thin-lens' && train.uncertainty.focalLength !== undefined) {
    unquantified.push('train-focal-length');
  }

  if (sampling.geometryDependence !== 'joint-normal') {
    return { ok: true, spec: { dependence: sampling.geometryDependence, distributions, active, factor: null, quantified, unquantified } };
  }

  const declared = sampling.covarianceMm2;
  const errors: string[] = [];
  if (!Array.isArray(declared) || declared.length !== 3 || declared.some((row) => !Array.isArray(row) || row.length !== 3)) {
    return {
      ok: false,
      reasons: [RECOVERY_REASON_GEOMETRY_DEPENDENCE_UNKNOWN],
      errors: ['a joint-normal dependence needs a 3x3 covariance in the order [L, entryZ, f], in mm^2'],
    };
  }
  const covariance = declared as number[][];
  for (const row of covariance) {
    for (const value of row) {
      if (!Number.isFinite(value)) errors.push('the declared covariance carries a non-finite entry');
    }
  }
  for (let row = 0; row < 3; row += 1) {
    for (let column = row + 1; column < 3; column += 1) {
      const pair = Math.max(Math.abs(covariance[row][column]), Math.abs(covariance[column][row]));
      if (Math.abs(covariance[row][column] - covariance[column][row]) > RECOVERY_COVARIANCE_TOLERANCE * Math.max(pair, Number.MIN_VALUE)) {
        errors.push('the declared covariance is not symmetric');
      }
    }
  }

  const activeSet = new Set(active);
  GEOMETRY_PARAMETER_ORDER.forEach((parameter, index) => {
    const distribution = distributions[parameter];
    if (!activeSet.has(parameter)) {
      // R-17: a fixed or unknown parameter has no spread at all; a non-zero
      // row would quietly give it one.
      for (let other = 0; other < 3; other += 1) {
        if (covariance[index][other] !== 0 || covariance[other][index] !== 0) {
          errors.push(`the declared covariance gives ${GEOMETRY_SOURCE_NAME[parameter]} a spread although it carries none`);
          break;
        }
      }
      return;
    }
    if (distribution === undefined || distribution.kind !== 'normal') {
      // A joint covariance describes normal families; a rectangular or
      // triangular parameter inside it is a contradictory declaration.
      errors.push(`a joint-normal dependence needs a normal family for ${GEOMETRY_SOURCE_NAME[parameter]}`);
      return;
    }
    const variance = distribution.sigma * distribution.sigma;
    const difference = Math.abs(covariance[index][index] - variance);
    if (difference > RECOVERY_COVARIANCE_TOLERANCE * Math.max(variance, Math.abs(covariance[index][index]), Number.MIN_VALUE)) {
      errors.push(
        `the declared covariance of ${GEOMETRY_SOURCE_NAME[parameter]} (${covariance[index][index]} mm^2) contradicts the stated sigma (${distribution.sigma} mm)`,
      );
    }
  });

  if (errors.length > 0) {
    return { ok: false, reasons: [RECOVERY_REASON_GEOMETRY_DEPENDENCE_UNKNOWN], errors };
  }

  const indices = active.map((parameter) => GEOMETRY_PARAMETER_ORDER.indexOf(parameter));
  const submatrix = indices.map((row) => indices.map((column) => covariance[row][column]));
  // No additional absolute budget: it would be taken from the largest diagonal
  // entry and could swallow the small pivot of a mixed-scale declaration, which
  // is exactly the repair this function must not perform.
  const factor = lowerCholeskyFactor(submatrix, 0);
  if (factor === null) {
    return {
      ok: false,
      reasons: [RECOVERY_REASON_GEOMETRY_DEPENDENCE_UNKNOWN],
      errors: ['the declared covariance is not positive semi-definite: its factorization would not reproduce the declared variances'],
    };
  }
  return { ok: true, spec: { dependence: 'joint-normal', distributions, active, factor, quantified, unquantified } };
}

export type GeometryDraw = {
  sourceToEntryMm: number;
  entryZmm: number;
  focalLengthMm: number | undefined;
};

/**
 * One geometry draw. The stream is consumed COMPLETELY for every input tuple,
 * in the order (L, entryZ, f), before any validity is judged - a rejected draw
 * must not shift the sequence of the following ones (R-12).
 */
export function drawGeometry(spec: GeometrySpec, train: MeasurementTrain, stream: DrawStream): GeometryDraw {
  const deltas: Record<GeometryParameter, number> = { sourceToEntry: 0, entryZ: 0, focalLength: 0 };
  const multiplicative: Record<GeometryParameter, boolean> = { sourceToEntry: false, entryZ: false, focalLength: false };

  if (spec.factor !== null) {
    const normals = spec.active.map(() => stream.normal());
    spec.active.forEach((parameter, row) => {
      let value = 0;
      for (let column = 0; column <= row; column += 1) value += (spec.factor as number[][])[row][column] * normals[column];
      deltas[parameter] = value;
    });
  } else {
    for (const parameter of GEOMETRY_PARAMETER_ORDER) {
      const distribution = spec.distributions[parameter];
      if (distribution === undefined || isInactive(distribution)) continue;
      deltas[parameter] = drawDistribution(distribution, stream);
      multiplicative[parameter] = distribution.kind === 'lognormal';
    }
  }

  const apply = (parameter: GeometryParameter, nominal: number | undefined): number | undefined => {
    if (nominal === undefined) return undefined;
    return multiplicative[parameter] ? nominal * deltas[parameter] : nominal + deltas[parameter];
  };

  return {
    sourceToEntryMm: apply('sourceToEntry', nominalOf(train, 'sourceToEntry')) as number,
    entryZmm: apply('entryZ', nominalOf(train, 'entryZ')) as number,
    focalLengthMm: apply('focalLength', nominalOf(train, 'focalLength')),
  };
}

// ---------------------------------------------------------------------------
// One tuple through one geometry
// ---------------------------------------------------------------------------

type AxisTuple = { w0Mm: number; z0Mm: number; m2: number };

type MappedTuple =
  | { ok: true; x: AxisTuple; y: AxisTuple }
  | { ok: false; reason: RecoveryDrawRejection };

export type MapTupleInput = {
  optic: MeasurementTrainOptic;
  thicknessMm: number;
  /** Physical source-to-entry distance in mm; it carries NO z calibration. */
  sourceToEntryMm: number;
  /** Drawn focal length in mm; undefined for a frozen stack. */
  focalLengthMm: number | undefined;
  /** Reference plane in the DRAWN measurement coordinate. */
  zRefDrawnMm: number;
  /** Entry datum in the DRAWN measurement coordinate, including its own error. */
  entryDrawnMm: number;
  /** Drawn wavelength of this tuple in um. */
  wavelengthUm: number;
  x: AxisTuple;
  y: AxisTuple;
};

/**
 * Maps one measured tuple back to the source plane.
 *
 * The image-side gap is `d = zRef* - entry* - thickness`; both terms carry the
 * SAME drawn z calibration, so a common change of the campaign axis origin
 * cancels exactly instead of moving the source. L and f are separately
 * measured physical millimetres and therefore never receive that calibration.
 */
export function mapTupleToSource(input: MapTupleInput): MappedTuple {
  const { sourceToEntryMm, focalLengthMm, zRefDrawnMm, entryDrawnMm, thicknessMm } = input;
  if (
    !Number.isFinite(sourceToEntryMm) ||
    !Number.isFinite(zRefDrawnMm) ||
    !Number.isFinite(entryDrawnMm) ||
    (focalLengthMm !== undefined && !Number.isFinite(focalLengthMm))
  ) {
    return { ok: false, reason: 'geometry-not-finite' };
  }
  if (!(sourceToEntryMm > 0)) return { ok: false, reason: 'source-not-upstream' };
  if (focalLengthMm !== undefined && focalLengthMm === 0) return { ok: false, reason: 'optic-afocal' };
  for (const axis of [input.x, input.y]) {
    if (!Number.isFinite(axis.w0Mm) || !(axis.w0Mm > 0) || !Number.isFinite(axis.z0Mm) || !Number.isFinite(axis.m2) || !(axis.m2 > 0)) {
      return { ok: false, reason: 'tuple-not-finite' };
    }
  }

  const optic: MeasurementTrainOptic =
    focalLengthMm !== undefined && input.optic.kind === 'thin-lens' ? { ...input.optic, focalLengthMm } : input.optic;
  const gapMm = zRefDrawnMm - entryDrawnMm - thicknessMm;
  const chain = (axis: 'x' | 'y'): AbcdMatrix =>
    composeMatrices([freeSpaceMatrix(sourceToEntryMm), measurementTrainOpticMatrix(optic, axis), freeSpaceMatrix(gapMm)]);

  let inverseX: AbcdMatrix;
  let inverseY: AbcdMatrix;
  try {
    inverseX = invertMatrix(chain('x'));
    inverseY = invertMatrix(chain('y'));
  } catch {
    return { ok: false, reason: 'matrix-singular' };
  }

  const recovered = (axis: AxisTuple, inverse: AbcdMatrix): AxisTuple | null => {
    const sigma = sigmaFromWaist(axis.w0Mm, axis.z0Mm, axis.m2, input.wavelengthUm, zRefDrawnMm);
    const back = deembedWaistFromSigma(sigma, inverse);
    if (back === null || !Number.isFinite(back.w0Mm) || !(back.w0Mm > 0) || !Number.isFinite(back.z0Mm)) return null;
    // det M = 1 for an air-to-air chain: M2 is passed through unchanged, never
    // recomputed and never refused for conditioning reasons.
    return { w0Mm: back.w0Mm, z0Mm: back.z0Mm, m2: axis.m2 };
  };

  const x = recovered(input.x, inverseX);
  const y = recovered(input.y, inverseY);
  if (x === null || y === null) return { ok: false, reason: 'nonphysical-moments' };
  return { ok: true, x, y };
}

// ---------------------------------------------------------------------------
// Column encoding and intervals
// ---------------------------------------------------------------------------

function float64Bytes(values: Float64Array, count: number): Uint8Array {
  const bytes = new Uint8Array(count * 8);
  const view = new DataView(bytes.buffer);
  for (let index = 0; index < count; index += 1) view.setFloat64(index * 8, values[index], true);
  return bytes;
}

function encodeColumn(values: Float64Array, count: number): string {
  return bytesToBase64(float64Bytes(values, count));
}

/** Quantile level of the reported rank error; the same recipe as the measured ensemble. */
const RANK_ERROR_LEVEL = 0.975;

/**
 * EMPIRICAL SURVIVOR interval of one recovered column: plain order statistics
 * of the `count` retained draws, the recipe of the measured ensemble. It knows
 * nothing of the rejected draws and states nothing about them; the bands that
 * decide a release are `combinedBands`, stabilized on all draws.
 */
function quantileBlockOf(values: Float64Array, count: number): {
  q16: number;
  q84: number;
  q025: number;
  q975: number;
  oneSided: boolean;
  rankError: number;
} {
  const sorted = values.slice(0, count);
  sorted.sort();
  const rankSigma = dmath.sqrt(count * RANK_ERROR_LEVEL * (1 - RANK_ERROR_LEVEL));
  const rank = Math.ceil(RANK_ERROR_LEVEL * count);
  const upper = Math.min(count - 1, Math.max(0, Math.round(rank + rankSigma) - 1));
  const lower = Math.min(count - 1, Math.max(0, Math.round(rank - rankSigma) - 1));
  return {
    q16: orderStatisticQuantile(sorted, 0.16),
    q84: orderStatisticQuantile(sorted, 0.84),
    q025: orderStatisticQuantile(sorted, 0.025),
    q975: orderStatisticQuantile(sorted, 0.975),
    oneSided: false,
    rankError: count === 0 ? Number.NaN : (sorted[upper] - sorted[lower]) / 2,
  };
}

// ---------------------------------------------------------------------------
// The public entry point
// ---------------------------------------------------------------------------

type ProductColumns = {
  w0x: number[];
  w0y: number[];
  z0x: number[];
  z0y: number[];
  m2x: number[];
  m2y: number[];
};

function emptyColumns(): ProductColumns {
  return { w0x: [], w0y: [], z0x: [], z0y: [], m2x: [], m2y: [] };
}

function pushColumns(columns: ProductColumns, mapped: { x: AxisTuple; y: AxisTuple }): void {
  columns.w0x.push(mapped.x.w0Mm);
  columns.w0y.push(mapped.y.w0Mm);
  columns.z0x.push(mapped.x.z0Mm);
  columns.z0y.push(mapped.y.z0Mm);
  columns.m2x.push(mapped.x.m2);
  columns.m2y.push(mapped.y.m2);
}

/**
 * Number of sampled draws that never reached a product.
 *
 * The reference is the ORIGINAL draw count: a lost draw is a lost draw and
 * never silently leaves the population it was sampled from. The count stays
 * an integer; the band rule locates ranks with it and must not recover it
 * from a rounded share.
 */
function rejectedCountOf(columns: ProductColumns, nDraws: number): number {
  return nDraws - columns.w0x.length;
}

/**
 * Builds the six marginal bands of one product.
 *
 * The geometry-carrying quantities inherit the rejected draws of THEIR product:
 * their ranks are stabilized on all nDraws draws and quoted among the
 * survivors. The beam quality factor does not: the geometry contributes EXACTLY
 * zero to M2, so its marginal is the measured one over ALL valid measurement
 * draws. Handing the survivors in here would let a geometry loss silently
 * narrow or shift a band the geometry cannot touch at all.
 */
function bandsOf(
  nominal: NominalValuesCollection,
  columns: ProductColumns,
  m2x: Float64Array | number[],
  m2y: Float64Array | number[],
  rejectedCount: number,
): RecoveryBandsProduct {
  const carried = (values: number[], nominalValue: number, key: 'w0x' | 'w0y' | 'z0x' | 'z0y') =>
    computeStabilizedQuantityInterval(values, nominalValue, key, RECOVERY_RANK_ERROR_SHIFT_SIGMA, rejectedCount);
  return {
    w0x: carried(columns.w0x, nominal.w0xMm, 'w0x'),
    w0y: carried(columns.w0y, nominal.w0yMm, 'w0y'),
    z0x: carried(columns.z0x, nominal.z0xMm, 'z0x'),
    z0y: carried(columns.z0y, nominal.z0yMm, 'z0y'),
    m2x: computeStabilizedQuantityInterval(m2x, nominal.m2x, 'm2x', RECOVERY_RANK_ERROR_SHIFT_SIGMA, 0),
    m2y: computeStabilizedQuantityInterval(m2y, nominal.m2y, 'm2y', RECOVERY_RANK_ERROR_SHIFT_SIGMA, 0),
  };
}

/**
 * Maps the stored measurement ensemble back to the source plane and evaluates
 * the three separated uncertainty products.
 *
 * The result is a DIAGNOSIS unless every gate is satisfied. Missing dependence
 * information, an unknown geometry uncertainty, an unconfirmed axis model, an
 * unverified measurement generation, a clipping draw or a blocked conditioning
 * stage each leave `eligibility.allowed` false; the numbers stay visible and
 * the measured M2 stays available in every one of those cases.
 */
export function recoverSourceEnsemble(
  input: RecoverSourceEnsembleInput,
  gates: RecoverSourceEnsembleGates = {},
): RecoverSourceEnsembleResult {
  const { fit, train, ensemble, modelEvidence, sampling, axesDeclared } = input;

  const nominalResult = deembedCampaignFit(fit, train);
  if (!nominalResult.ok) {
    return { status: 'refused', reasons: nominalResult.reasons as RecoveryRefusalReason[] };
  }
  const nominal: MeasurementTrainRecovery = nominalResult.value;

  // --- the stored measurement archive has to be readable and untampered ----
  if (ensemble.schemaVersion !== '2') {
    return { status: 'refused', reasons: ['ensemble-unverified'] };
  }
  let tuples: ReturnType<typeof decodeEnsembleTuples>;
  try {
    tuples = decodeEnsembleTuples(ensemble);
  } catch {
    return { status: 'refused', reasons: ['ensemble-unverified'] };
  }
  const drawnWavelengthUm = tuples.wavelengthUm;
  const drawnZScale = tuples.zScale;
  const drawnZOffsetMm = tuples.zOffsetMm;
  if (tuples.count === 0 || drawnWavelengthUm === undefined || drawnZScale === undefined || drawnZOffsetMm === undefined) {
    return { status: 'refused', reasons: ['ensemble-unverified'] };
  }
  if (ensembleDigestOf(ensemble) !== ensemble.digest) {
    return { status: 'refused', reasons: ['ensemble-unverified'] };
  }
  if (ensemble.calibrationDigest === undefined || ensembleCalibrationDigestOf(ensemble) !== ensemble.calibrationDigest) {
    return { status: 'refused', reasons: ['ensemble-unverified'] };
  }

  const geometry = buildGeometrySpec(train, sampling);
  if (!geometry.ok) {
    return { status: 'refused', reasons: geometry.reasons };
  }
  const spec = geometry.spec;

  // --- gates that are known before a single draw ---------------------------
  const blockers: RecoveryEligibilityReason[] = [];
  const reviews: RecoveryEligibilityReason[] = [];

  if (sampling.geometryDependence === 'unspecified' || !sampling.measurementIndependenceConfirmed) {
    blockers.push(RECOVERY_REASON_GEOMETRY_DEPENDENCE_UNKNOWN);
  }
  if (spec.unquantified.length > 0) {
    blockers.push(RECOVERY_REASON_GEOMETRY_UNCERTAINTY_UNKNOWN);
  }
  const generationRecipe = (ensemble as { generationRecipe?: string }).generationRecipe;
  if (generationRecipe === MEASURED_GENERATION_RECIPE_V2) {
    // Current recipe v2 is verified and valid for recovery
  } else if (generationRecipe === MEASURED_GENERATION_RECIPE_V1) {
    blockers.push(RECOVERY_REASON_MEASUREMENT_GENERATION_RECALCULATION_REQUIRED);
  } else {
    blockers.push(RECOVERY_REASON_MEASUREMENT_GENERATION_UNVERIFIED);
  }

  // Lane H owns the coupling verdict. Without it the model is NOT established;
  // an absent gate never counts as a compatible one.
  if (gates.assessAxisModel === undefined) {
    blockers.push('model-unconfirmed');
    if (modelEvidence === undefined || modelEvidence === null) blockers.push(RECOVERY_REASON_COUPLING_EVIDENCE_UNAVAILABLE);
  } else {
    const verdict = gates.assessAxisModel({ fit, evidence: modelEvidence, axesDeclared: axesDeclared ?? 'unconfirmed' });
    if (verdict.status === 'coupled') blockers.push(RECOVERY_REASON_COUPLED_SOURCE_UNSUPPORTED);
    else if (verdict.status !== 'compatible-assumption') {
      // Stage 5c, Sol condition (e): name the gate's own reasons;
      // model-unconfirmed only for a missing declaration or an unnamed verdict.
      let modelReasonPushed = false;
      if (axesDeclared !== 'lab-decoupled') {
        blockers.push('model-unconfirmed');
        modelReasonPushed = true;
      }
      for (const reason of verdict.reasons) {
        if (!blockers.includes(reason)) {
          blockers.push(reason);
          modelReasonPushed = true;
        }
      }
      if (!modelReasonPushed) blockers.push('model-unconfirmed');
    }
    // `compatible-assumption` is a conditional judgement about declared
    // orthogonal laboratory axes, not an identified complete beam matrix. It
    // releases the source and stays named as a review reason.
    else reviews.push('model-review');
  }

  const aperture: TrainApertureCheck = nominal.aperture;
  if (aperture.status === 'clipped') blockers.push('aperture-clipped');
  else if (aperture.status === 'risk') reviews.push('aperture-review');
  // An undeclared or unevaluable clear aperture is an open question about
  // clipping, not a back-calculation uncertainty: it is named, it keeps the
  // ensemble out of `complete` through `optic-aperture`, and lane H's aperture
  // gate stays the authority that can withhold the source over it.
  else if (aperture.status === 'not-declared' || aperture.status === 'unavailable') reviews.push(aperture.status);

  if (gates.assessAperture !== undefined) {
    const verdict = gates.assessAperture({ source: nominal.beam, train });
    if (!verdict.sourceAllowed) {
      blockers.push(...verdict.reasons);
      if (verdict.reasons.length === 0) blockers.push(RECOVERY_REASON_APERTURE_COUPLING_UNRESOLVED);
    }
  }

  // --- the draw loop -------------------------------------------------------
  const thicknessMm = measurementTrainThicknessMm(train.optic);
  const apertureDeclared = aperture.declared;

  const measurementOnly = emptyColumns();
  const trainOnly = emptyColumns();
  const combined = emptyColumns();
  const tupleIndices: number[] = [];
  const rejectionsByReason: Record<string, number> = {};
  const countRejection = (reason: RecoveryDrawRejection): void => {
    rejectionsByReason[reason] = (rejectionsByReason[reason] ?? 0) + 1;
  };

  const retainedW0x = new Float64Array(tuples.count);
  const retainedW0y = new Float64Array(tuples.count);
  const retainedZ0x = new Float64Array(tuples.count);
  const retainedZ0y = new Float64Array(tuples.count);
  const retainedM2x = new Float64Array(tuples.count);
  const retainedM2y = new Float64Array(tuples.count);
  const retainedWavelengthUm = new Float64Array(tuples.count);
  const retainedZScale = new Float64Array(tuples.count);
  const retainedZOffsetMm = new Float64Array(tuples.count);
  const retainedFlags = new Uint8Array(tuples.count);

  const nominalFitAxis = {
    x: { w0Mm: fit.x.w0Mm, z0Mm: fit.x.z0Mm, m2: fit.x.m2 },
    y: { w0Mm: fit.y.w0Mm, z0Mm: fit.y.z0Mm, m2: fit.y.m2 },
  };

  // R-11/R-12: ONE stream, created before the loop, never derived from a
  // fingerprint and never re-seeded inside it.
  const stream = createDrawStream(TRAIN_DRAW_SEED);
  let anyDrawClipped = false;
  let retained = 0;
  let boundaryCountX = 0;
  let boundaryCountY = 0;

  for (let index = 0; index < tuples.count; index += 1) {
    // The stream is consumed for EVERY input tuple, before any judgement.
    const draw = drawGeometry(spec, train, stream);

    const zScale = drawnZScale[index];
    const zOffsetMm = drawnZOffsetMm[index];
    const wavelengthUm = drawnWavelengthUm[index];
    const zRefDrawnMm = zScale * fit.zRefMm + zOffsetMm;
    const entryNominalDrawnMm = zScale * train.entryZmm + zOffsetMm;
    // The entryZ error is an independent position determination in physical
    // millimetres; it is added AFTER the calibration map, never scaled by it.
    const entryDrawnMm = entryNominalDrawnMm + (draw.entryZmm - train.entryZmm);

    const tupleAxes = {
      x: { w0Mm: tuples.w0xMm[index], z0Mm: tuples.z0xMm[index], m2: tuples.m2x[index] },
      y: { w0Mm: tuples.w0yMm[index], z0Mm: tuples.z0yMm[index], m2: tuples.m2y[index] },
    };

    // Product 1: the measurement alone, through the NOMINAL geometry.
    const measured = mapTupleToSource({
      optic: train.optic,
      thicknessMm,
      sourceToEntryMm: train.sourceToEntryMm,
      focalLengthMm: train.optic.kind === 'thin-lens' ? train.optic.focalLengthMm : undefined,
      zRefDrawnMm,
      entryDrawnMm: entryNominalDrawnMm,
      wavelengthUm,
      x: tupleAxes.x,
      y: tupleAxes.y,
    });
    if (measured.ok) pushColumns(measurementOnly, measured);

    // Product 2: the train alone, with the nominal measured fit and the very
    // same standardized geometry draw as product 3.
    const trainAlone = mapTupleToSource({
      optic: train.optic,
      thicknessMm,
      sourceToEntryMm: draw.sourceToEntryMm,
      focalLengthMm: draw.focalLengthMm,
      zRefDrawnMm: fit.zRefMm,
      entryDrawnMm: draw.entryZmm,
      wavelengthUm: train.wavelengthUm,
      x: nominalFitAxis.x,
      y: nominalFitAxis.y,
    });
    if (trainAlone.ok) pushColumns(trainOnly, trainAlone);

    // Product 3: tuple i together with geometry draw i.
    const joint = mapTupleToSource({
      optic: train.optic,
      thicknessMm,
      sourceToEntryMm: draw.sourceToEntryMm,
      focalLengthMm: draw.focalLengthMm,
      zRefDrawnMm,
      entryDrawnMm,
      wavelengthUm,
      x: tupleAxes.x,
      y: tupleAxes.y,
    });
    if (!joint.ok) {
      countRejection(joint.reason);
      continue;
    }

    if (apertureDeclared) {
      const drawnOptic: MeasurementTrainOptic =
        draw.focalLengthMm !== undefined && train.optic.kind === 'thin-lens'
          ? { ...train.optic, focalLengthMm: draw.focalLengthMm }
          : train.optic;
      const drawnBeam: BeamInput = {
        kind: 'moment',
        wavelengthUm,
        d4SigmaDiameterXmm: 2 * joint.x.w0Mm,
        d4SigmaDiameterYmm: 2 * joint.y.w0Mm,
        waistPositionXmm: joint.x.z0Mm,
        waistPositionYmm: joint.y.z0Mm,
        m2x: joint.x.m2,
        m2y: joint.y.m2,
      };
      const drawnTrain: MeasurementTrain = { ...train, sourceToEntryMm: draw.sourceToEntryMm, optic: drawnOptic };
      if (checkTrainAperture(drawnTrain, drawnOptic, drawnBeam).status === 'clipped') {
        // A draw whose measurement optic clips is NOT a lossless
        // back-calculation. It is counted as invalid and as clipping evidence;
        // it is never silently dropped and never replaced.
        anyDrawClipped = true;
        countRejection('aperture-clipped');
        continue;
      }
    }

    pushColumns(combined, joint);
    tupleIndices.push(index);
    retainedW0x[retained] = joint.x.w0Mm;
    retainedW0y[retained] = joint.y.w0Mm;
    retainedZ0x[retained] = joint.x.z0Mm;
    retainedZ0y[retained] = joint.y.z0Mm;
    // M2 and the boundary flags travel bit-identically with their input index.
    retainedM2x[retained] = tuples.m2x[index];
    retainedM2y[retained] = tuples.m2y[index];
    retainedWavelengthUm[retained] = wavelengthUm;
    // The output lives in SOURCE coordinates: an explicit transformation, not
    // a late claim about the measurement calibration. Its originals stay in
    // the measurement archive.
    retainedZScale[retained] = 1;
    retainedZOffsetMm[retained] = 0;
    retainedFlags[retained] = tuples.flags[index];
    if ((tuples.flags[index] & 1) !== 0) boundaryCountX += 1;
    if ((tuples.flags[index] & 2) !== 0) boundaryCountY += 1;
    retained += 1;
  }

  if (anyDrawClipped && !blockers.includes('aperture-clipped')) blockers.push('aperture-clipped');

  if (retained === 0) {
    // Not one geometry draw survived: there is no band to report and no
    // nominal claim to attach it to. Saying so is the honest answer; an empty
    // ensemble with invented quantiles would not be.
    return { status: 'refused', reasons: ['rejection-rate-excessive'] };
  }

  // --- bands, conditioning and the release decision ------------------------
  const nominalValues: NominalValuesCollection = {
    w0xMm: nominal.x.w0Mm,
    w0yMm: nominal.y.w0Mm,
    z0xMm: nominal.x.z0Mm,
    z0yMm: nominal.y.z0Mm,
    m2x: nominal.x.m2,
    m2y: nominal.y.m2,
  };
  const measuredM2x = tuples.m2x.slice(0, tuples.count);
  const measuredM2y = tuples.m2y.slice(0, tuples.count);
  const constantM2x = new Float64Array(tuples.count).fill(fit.x.m2);
  const constantM2y = new Float64Array(tuples.count).fill(fit.y.m2);

  const nDraws = ensemble.nDraws;
  const measurementBands = bandsOf(
    nominalValues,
    measurementOnly,
    measuredM2x,
    measuredM2y,
    rejectedCountOf(measurementOnly, nDraws),
  );
  const trainBands = bandsOf(nominalValues, trainOnly, constantM2x, constantM2y, rejectedCountOf(trainOnly, nDraws));
  const combinedBands = bandsOf(nominalValues, combined, measuredM2x, measuredM2y, rejectedCountOf(combined, nDraws));

  const unquantified: TrainUncertaintySourceName[] = [...new Set([...nominal.conditioning.unquantified, ...spec.unquantified])];
  const conditioning: RecoveryConditioning = buildEnsembleConditioning({
    nominalX: { w0Mm: nominal.x.w0Mm, z0Mm: nominal.x.z0Mm },
    nominalY: { w0Mm: nominal.y.w0Mm, z0Mm: nominal.y.z0Mm },
    nominalConditioningX: nominal.x.conditioning,
    nominalConditioningY: nominal.y.conditioning,
    combinedBands,
    trainBands,
    aperture,
    unquantified,
    undeterminedSensitivities: nominal.conditioning.undeterminedSensitivities,
    probeUsed: nominal.conditioning.probeUsed,
    probeMm: nominal.conditioning.probeMm,
    validCount: retained,
    nDraws,
    neededEntryZMm: nominal.conditioning.neededEntryZMm,
    neededEntryZReason: nominal.conditioning.neededEntryZReason,
    anyDrawClipped,
    adoptionBlocked: blockers.length > 0,
  });

  if (conditioning.stage === 'blocked-as-source') blockers.push('conditioning-blocked');
  else {
    if (conditioning.stage === 'warning') reviews.push('conditioning-review');
    // The pure rank case: the stage does not block, but the survivors do not
    // reach the stabilized outer ranks - the same rule, on the same integer
    // counts, the conditioning applied above. It is a conditioning refusal and
    // carries its own key, so the release verdict names it instead of leaving
    // `adoptableAsSource === false` unexplained.
    if (!outerSurvivorEdges(nDraws, nDraws - retained).identified) blockers.push('conditioning-edges-unidentified');
  }
  if (retained < 0.5 * nDraws) blockers.push('rejection-rate-excessive');
  else if (retained < Math.ceil(0.95 * nDraws)) reviews.push('conditioning-review');

  const eligibility: RecoverSourceEnsembleEligibility = {
    allowed: blockers.length === 0 && conditioning.adoptableAsSource,
    reasons: [...new Set([...blockers, ...reviews])],
  };

  // --- the recovered ensemble in source coordinates ------------------------
  const unquantifiedSources: string[] = [
    ...spec.unquantified,
    ...ensemble.sources.unquantified,
    // This line cannot heal a missing input uncertainty by drawing geometry.
    RECOVERY_UNQUANTIFIED_UPSTREAM_BACKGROUND_MODEL,
  ];
  if (train.optic.kind === 'surface-stack') unquantifiedSources.push(RECOVERY_UNQUANTIFIED_TRAIN_STACK_MODEL);
  const uniqueUnquantified = [...new Set(unquantifiedSources)];
  const quantifiedSources = [...new Set([...ensemble.sources.quantified, ...spec.quantified])].filter(
    (name) => !uniqueUnquantified.includes(name),
  );

  const status = classifyEnsembleStatus({
    draws: nDraws,
    validCount: retained,
    // The boundary property belongs to the measurement draw; the geometry
    // cannot create or remove it, so the measured fractions decide here.
    boundaryFractionX: ensemble.validCount > 0 ? ensemble.boundaryCountX / ensemble.validCount : 0,
    boundaryFractionY: ensemble.validCount > 0 ? ensemble.boundaryCountY / ensemble.validCount : 0,
    unquantified: uniqueUnquantified,
  });
  const reasons = [...status.reasons];
  for (const [reason, count] of Object.entries(rejectionsByReason)) reasons.push(`geometry-${reason}:${count}`);

  const method = sampling.geometryDependence === 'unspecified' ? RECOVERY_METHOD_INDEPENDENCE_ASSUMED_V2 : RECOVERY_METHOD_NONLINEAR_V2;

  const recoveredEnsemble: MeasuredSourceEnsemble = {
    schemaVersion: '2',
    nDraws,
    validCount: retained,
    boundaryCountX,
    boundaryCountY,
    invalidCount: nDraws - retained,
    tuples: {
      encoding: 'f64le-base64',
      count: retained,
      w0xMm: encodeColumn(retainedW0x, retained),
      w0yMm: encodeColumn(retainedW0y, retained),
      z0xMm: encodeColumn(retainedZ0x, retained),
      z0yMm: encodeColumn(retainedZ0y, retained),
      m2x: encodeColumn(retainedM2x, retained),
      m2y: encodeColumn(retainedM2y, retained),
      wavelengthUm: encodeColumn(retainedWavelengthUm, retained),
      zScale: encodeColumn(retainedZScale, retained),
      zOffsetMm: encodeColumn(retainedZOffsetMm, retained),
      flags: bytesToBase64(retainedFlags.subarray(0, retained)),
    },
    // Empirical survivor intervals of the retained draws (see
    // `quantileBlockOf`), not release bands.
    intervals: {
      w0x: quantileBlockOf(retainedW0x, retained),
      w0y: quantileBlockOf(retainedW0y, retained),
      z0x: quantileBlockOf(retainedZ0x, retained),
      z0y: quantileBlockOf(retainedZ0y, retained),
      // The measured M2 band over ALL valid measurement draws, byte for byte.
      // A geometry loss must not replace it with the surviving selection.
      m2x: { ...ensemble.intervals.m2x },
      m2y: { ...ensemble.intervals.m2y },
    },
    uncertaintyStatus: status.status,
    reasons,
    sources: { quantified: quantifiedSources, unquantified: uniqueUnquantified },
    prng: { name: 'mulberry32-v1', seed: TRAIN_DRAW_SEED },
    digest: '',
  };
  recoveredEnsemble.digest = ensembleDigestOf(recoveredEnsemble);
  recoveredEnsemble.calibrationDigest = ensembleCalibrationDigestOf(recoveredEnsemble);

  const samplingErrors: RecoverySamplingErrors = {
    nDraws,
    validCount: retained,
    invalidCount: nDraws - retained,
    rankErrorShiftStandardDeviations: RECOVERY_RANK_ERROR_SHIFT_SIGMA,
    measurementInvalidCount: nDraws - measurementOnly.w0x.length,
    trainInvalidCount: nDraws - trainOnly.w0x.length,
    geometryDependence: sampling.geometryDependence,
    drawSeed: TRAIN_DRAW_SEED,
    drawOrder: [...GEOMETRY_PARAMETER_ORDER],
    activeGeometryParameters: [...spec.active],
  };

  const uncertainty: RecoveryUncertainty = {
    coordinateFrame: 'source',
    ensemble: recoveredEnsemble,
    tupleIndices,
    rejectionsByReason,
    measurementBands,
    trainBands,
    combinedBands,
    conditioning,
    method,
    samplingErrors,
  };

  return { status: 'calculated', nominal, uncertainty, eligibility };
}

/** Compile-time proof that the implementation matches the frozen contract. */
export const recoverSourceEnsembleFn: RecoverSourceEnsembleFn = (input) => recoverSourceEnsemble(input);

/**
 * Digest over the identity of one recovery run: the recipe tag, the train
 * fingerprint, the evidence digest, the sampling declaration and the resulting
 * column digests. A changed train, sampling or measurement input necessarily
 * changes it; the stored MEASUREMENT digests are untouched by any of it.
 */
export function recoveryRunDigest(input: {
  method: string;
  trainFingerprint: string;
  fitFingerprint: string;
  measuredEnsembleDigest: string;
  measuredCalibrationDigest: string | null;
  evidenceDigest: string | null;
  sampling: SourceRecoverySampling;
  recoveredDigest: string;
  recoveredCalibrationDigest: string;
}): string {
  return fingerprintOf([
      input.method,
      input.trainFingerprint,
      input.fitFingerprint,
      input.measuredEnsembleDigest,
      input.measuredCalibrationDigest,
      input.evidenceDigest,
      input.sampling.geometryDependence,
      input.sampling.measurementIndependenceConfirmed,
      input.sampling.covarianceMm2 ?? null,
      input.recoveredDigest,
      input.recoveredCalibrationDigest,
      TRAIN_DRAW_SEED,
      [...GEOMETRY_PARAMETER_ORDER],
  ]);
}

export type { TrainRejectionReason };

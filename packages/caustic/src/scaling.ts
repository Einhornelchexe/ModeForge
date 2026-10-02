/**
 * Numerics for the caustic quadratic (Pack-1-Plan v6 §5.2): centring/scaling of
 * the measurement coordinate, the [1, u, u^2] design matrix, a column-pivoted
 * Householder QR written from scratch, the rank tolerance, the R-diagonal
 * condition measure kappa_R and the back-scaling to (a, b, c).
 */

import { dmath } from "../../core/src/index.ts";

/** kappa_R above this value pulls the axis fit to `review` (§5.2, policy). */
export const KAPPA_R_REVIEW = 1e8;
/** kappa_R above this value blocks the axis fit (§5.2, policy). */
export const KAPPA_R_BLOCKED = 1e12;

export type QuadraticScaling = {
  zcMm: number;
  zsMm: number;
};

/**
 * z_c = mean of the group coordinates, z_s = half span max_i |z_i - z_c|.
 * z_s = 0 means every plane sits at the same coordinate; the caller must block.
 */
export function buildScaling(zMm: readonly number[]): QuadraticScaling {
  if (zMm.length === 0) return { zcMm: 0, zsMm: 0 };
  let sum = 0;
  for (const z of zMm) sum += z;
  const zcMm = sum / zMm.length;
  let zsMm = 0;
  for (const z of zMm) {
    const distance = Math.abs(z - zcMm);
    if (distance > zsMm) zsMm = distance;
  }
  return { zcMm, zsMm };
}

/** [1, u, u^2] rows for the scaled coordinate u. */
export function quadraticDesignMatrix(u: readonly number[]): number[][] {
  return Array.from(u, (value) => [1, value, value * value]);
}

export type QrFactorization = {
  rows: number;
  columns: number;
  /** |R_ii| in factorization order (after pivoting). */
  diagR: number[];
  rank: number;
  /** max|R_ii| / min|R_ii| in the working basis; Infinity when a pivot is 0. */
  kappaR: number;
  rankTolerance: number;
  /** Column permutation: `permutation[k]` is the original column in position k. */
  permutation: number[];
  /** Least-squares solution in the ORIGINAL column order. */
  solve(rhs: readonly number[]): number[];
  /** Allocation-free variant of `solve` for hot loops. */
  solveInto(rhs: ArrayLike<number>, out: Float64Array): void;
};

/**
 * Column-pivoted Householder QR of an m x n matrix (m >= n), own
 * implementation. Pivoting is by the largest remaining column norm, which is
 * what makes kappa_R an honest (up to sqrt(n)) upper bound of the 2-norm
 * condition number.
 */
export function pivotedHouseholderQr(matrix: readonly (readonly number[])[]): QrFactorization {
  const rows = matrix.length;
  if (rows === 0) throw new RangeError("pivotedHouseholderQr requires at least one row");
  const columns = matrix[0].length;
  if (columns === 0) throw new RangeError("pivotedHouseholderQr requires at least one column");
  if (rows < columns) throw new RangeError("pivotedHouseholderQr requires rows >= columns");

  const r: number[][] = matrix.map((row) => {
    if (row.length !== columns) throw new RangeError("pivotedHouseholderQr requires a rectangular matrix");
    return row.slice();
  });
  const permutation = Array.from({ length: columns }, (_unused, index) => index);
  const reflectors: { column: number; vector: Float64Array; norm2: number }[] = [];

  for (let k = 0; k < columns; k += 1) {
    // Pivot on the largest remaining column norm (recomputed, n is tiny).
    let bestColumn = k;
    let bestNorm = -1;
    for (let j = k; j < columns; j += 1) {
      let norm = 0;
      for (let i = k; i < rows; i += 1) norm += r[i][j] * r[i][j];
      if (norm > bestNorm) {
        bestNorm = norm;
        bestColumn = j;
      }
    }
    if (bestColumn !== k) {
      for (let i = 0; i < rows; i += 1) {
        const swap = r[i][k];
        r[i][k] = r[i][bestColumn];
        r[i][bestColumn] = swap;
      }
      const swapIndex = permutation[k];
      permutation[k] = permutation[bestColumn];
      permutation[bestColumn] = swapIndex;
    }

    let columnNorm = 0;
    for (let i = k; i < rows; i += 1) columnNorm += r[i][k] * r[i][k];
    columnNorm = dmath.sqrt(columnNorm);
    if (columnNorm === 0) continue;

    const alpha = r[k][k] >= 0 ? -columnNorm : columnNorm;
    const vector = new Float64Array(rows);
    for (let i = k; i < rows; i += 1) vector[i] = r[i][k];
    vector[k] -= alpha;
    let norm2 = 0;
    for (let i = k; i < rows; i += 1) norm2 += vector[i] * vector[i];
    if (norm2 === 0) continue;

    for (let j = k; j < columns; j += 1) {
      let dot = 0;
      for (let i = k; i < rows; i += 1) dot += vector[i] * r[i][j];
      const factor = (2 * dot) / norm2;
      for (let i = k; i < rows; i += 1) r[i][j] -= factor * vector[i];
    }
    r[k][k] = alpha;
    for (let i = k + 1; i < rows; i += 1) r[i][k] = 0;
    reflectors.push({ column: k, vector, norm2 });
  }

  const diagR = Array.from({ length: columns }, (_unused, k) => r[k][k]);
  let maxDiag = 0;
  let minDiag = Number.POSITIVE_INFINITY;
  for (const value of diagR) {
    const magnitude = Math.abs(value);
    if (magnitude > maxDiag) maxDiag = magnitude;
    if (magnitude < minDiag) minDiag = magnitude;
  }
  const rankTolerance = Number.EPSILON * Math.max(rows, columns) * maxDiag;
  let rank = 0;
  for (const value of diagR) {
    if (Math.abs(value) > rankTolerance) rank += 1;
  }
  const kappaR = minDiag === 0 ? Number.POSITIVE_INFINITY : maxDiag / minDiag;

  const upper = Array.from({ length: columns }, (_unused, i) => r[i].slice(0, columns));
  const work = new Float64Array(rows);
  const pivoted = new Float64Array(columns);

  function applyQTranspose(rhs: ArrayLike<number>): void {
    for (let i = 0; i < rows; i += 1) work[i] = rhs[i];
    for (const reflector of reflectors) {
      const { column, vector, norm2 } = reflector;
      let dot = 0;
      for (let i = column; i < rows; i += 1) dot += vector[i] * work[i];
      const factor = (2 * dot) / norm2;
      for (let i = column; i < rows; i += 1) work[i] -= factor * vector[i];
    }
  }

  function backSubstitute(out: Float64Array): void {
    for (let k = columns - 1; k >= 0; k -= 1) {
      let value = work[k];
      for (let j = k + 1; j < columns; j += 1) value -= upper[k][j] * pivoted[j];
      pivoted[k] = value / upper[k][k];
    }
    for (let k = 0; k < columns; k += 1) out[permutation[k]] = pivoted[k];
  }

  function solveInto(rhs: ArrayLike<number>, out: Float64Array): void {
    applyQTranspose(rhs);
    backSubstitute(out);
  }

  return {
    rows,
    columns,
    diagR,
    rank,
    kappaR,
    rankTolerance,
    permutation,
    solve(rhs: readonly number[]): number[] {
      const out = new Float64Array(columns);
      solveInto(rhs, out);
      return Array.from(out);
    },
    solveInto,
  };
}

export type QuadraticFit = {
  /** s(z) = a z^2 + b z + c, back-scaled from the u system. */
  a: number;
  b: number;
  c: number;
  /** Coefficients in the scaled basis [1, u, u^2]. */
  scaledCoefficients: [number, number, number];
  scaling: QuadraticScaling;
  kappaR: number;
  rank: number;
  /** Model values at the input coordinates, evaluated in the u system. */
  fitted: number[];
  weighted: boolean;
};

/**
 * Weighted or ordinary least-squares fit of s(z) = a z^2 + b z + c through the
 * scaled design. `weights` are 1/v_i (§5.2 WLS); pass null for OLS. The caller
 * must have checked z_s > 0.
 */
export function fitQuadratic(
  zMm: readonly number[],
  values: readonly number[],
  weights: readonly number[] | null,
): QuadraticFit {
  const count = zMm.length;
  if (count !== values.length) throw new RangeError("fitQuadratic needs one value per coordinate");
  if (count < 3) throw new RangeError("fitQuadratic needs at least three coordinates");
  const scaling = buildScaling(zMm);
  if (!(scaling.zsMm > 0)) throw new RangeError("fitQuadratic needs a non-zero z span");

  const u = zMm.map((z) => (z - scaling.zcMm) / scaling.zsMm);
  const design = quadraticDesignMatrix(u);
  const rhs = values.slice();
  if (weights) {
    if (weights.length !== count) throw new RangeError("fitQuadratic needs one weight per coordinate");
    for (let i = 0; i < count; i += 1) {
      const root = dmath.sqrt(weights[i]);
      design[i][0] *= root;
      design[i][1] *= root;
      design[i][2] *= root;
      rhs[i] *= root;
    }
  }

  const qr = pivotedHouseholderQr(design);
  const scaled = qr.rank === 3 ? qr.solve(rhs) : [Number.NaN, Number.NaN, Number.NaN];
  const [p0, p1, p2] = scaled;
  const { zcMm, zsMm } = scaling;
  return {
    a: p2 / (zsMm * zsMm),
    b: p1 / zsMm - (2 * p2 * zcMm) / (zsMm * zsMm),
    c: p0 - (p1 * zcMm) / zsMm + (p2 * zcMm * zcMm) / (zsMm * zsMm),
    scaledCoefficients: [p0, p1, p2],
    scaling,
    kappaR: qr.kappaR,
    rank: qr.rank,
    fitted: u.map((value) => p0 + p1 * value + p2 * value * value),
    weighted: weights !== null,
  };
}

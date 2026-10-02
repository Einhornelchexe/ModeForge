import { assertFiniteNumber, assertPositive } from "../../core/src/index.ts";

export type AbcdMatrix = {
  a: number;
  b: number;
  c: number;
  d: number;
};

export const IDENTITY_MATRIX: AbcdMatrix = { a: 1, b: 0, c: 0, d: 1 };

function assertMatrixFinite(matrix: AbcdMatrix, name: string): void {
  assertFiniteNumber(matrix.a, `${name}.a`);
  assertFiniteNumber(matrix.b, `${name}.b`);
  assertFiniteNumber(matrix.c, `${name}.c`);
  assertFiniteNumber(matrix.d, `${name}.d`);
}

export function determinant(matrix: AbcdMatrix): number {
  assertMatrixFinite(matrix, "matrix");
  return matrix.a * matrix.d - matrix.b * matrix.c;
}

/**
 * Smallest admissible |det| of a matrix that is to be inverted (Messstrecke
 * Stage 1): the plan's rejection table pins |det| < 1e-12 as non-invertible.
 * For a matrix composed of air-side elements det is 1 up to round-off, so the
 * threshold only fires for genuinely singular or numerically hopeless chains.
 */
export const MIN_INVERTIBLE_DETERMINANT = 1e-12;

/**
 * Inverse of a 2x2 paraxial matrix (Messstrecke Stage 1).
 *
 * The inverse of a surface stack is NOT the stack with negated radii: the
 * back-calculation of the caustic inverts the COMPOSED matrix, so the inverse
 * has to be a plain matrix operation without any optics knowledge. Negative
 * free spaces and negative focal lengths stay admissible inputs — they are
 * values, not errors.
 *
 * Throws a RangeError when the matrix is not finite or |det| drops below
 * `minDeterminant` (default 1e-12).
 */
export function invertMatrix(matrix: AbcdMatrix, minDeterminant: number = MIN_INVERTIBLE_DETERMINANT): AbcdMatrix {
  if (!Number.isFinite(minDeterminant) || minDeterminant < 0) {
    throw new RangeError("minDeterminant must be a finite non-negative number");
  }
  const det = determinant(matrix);
  if (!Number.isFinite(det) || Math.abs(det) < minDeterminant) {
    throw new RangeError(`matrix is not invertible: |det| = ${det} is below ${minDeterminant}`);
  }
  return { a: matrix.d / det, b: -matrix.b / det, c: -matrix.c / det, d: matrix.a / det };
}

export function multiplyMatrices(left: AbcdMatrix, right: AbcdMatrix): AbcdMatrix {
  assertMatrixFinite(left, "left");
  assertMatrixFinite(right, "right");
  return {
    a: left.a * right.a + left.b * right.c,
    b: left.a * right.b + left.b * right.d,
    c: left.c * right.a + left.d * right.c,
    d: left.c * right.b + left.d * right.d,
  };
}

export function composeMatrices(matrices: AbcdMatrix[]): AbcdMatrix {
  return matrices.reduce((total, next) => multiplyMatrices(next, total), IDENTITY_MATRIX);
}

export function freeSpaceMatrix(lengthMm: number): AbcdMatrix {
  assertFiniteNumber(lengthMm, "lengthMm");
  return { a: 1, b: lengthMm, c: 0, d: 1 };
}

export function thinLensMatrix(focalLengthMm: number): AbcdMatrix {
  assertFiniteNumber(focalLengthMm, "focalLengthMm");
  if (focalLengthMm === 0) throw new RangeError("focalLengthMm must be non-zero");
  return { a: 1, b: 0, c: -1 / focalLengthMm, d: 1 };
}

export function refractiveSurfaceMatrix(radiusMm: number | "Infinity", nBefore: number, nAfter: number): AbcdMatrix {
  assertPositive(nBefore, "nBefore");
  assertPositive(nAfter, "nAfter");
  if (radiusMm === "Infinity" || !Number.isFinite(radiusMm)) {
    return { a: 1, b: 0, c: 0, d: nBefore / nAfter };
  }
  if (radiusMm === 0) throw new RangeError('radiusMm must be non-zero or "Infinity"');
  return {
    a: 1,
    b: 0,
    c: (nBefore - nAfter) / (radiusMm * nAfter),
    d: nBefore / nAfter,
  };
}

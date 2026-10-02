import assert from "node:assert/strict";
import test from "node:test";
import {
  RECOVERY_PIVOT_RELATIVE_TOLERANCE,
  buildGeometrySpec,
  lowerCholeskyFactor,
} from "../../packages/caustic/src/recovery-ensemble.ts";
import type { SourceRecoverySampling } from "../../packages/caustic/src/recovery-contracts.ts";
import {
  measurementTrainFingerprint,
  type MeasurementTrain,
  type MeasurementTrainOptic,
} from "../../packages/caustic/src/train.ts";

// Stage 3 / Lane U: the second half of the indefinite-covariance finding. A
// pivot that vanishes exactly still let the elimination skip the rest of its
// column, so a declaration came back as a DIFFERENT, positive semidefinite
// matrix. The reconstruction check did not see it, because it judged the
// discarded entry against the LARGER of the two declared variances and the
// deletion fitted inside that foreign budget.
//
// Every claim below runs against the real function and is nailed down by a
// number derived here independently. Every tolerance is named and justified,
// and no test looks at the source text.

// ---------------------------------------------------------------------------
// Pure tools
// ---------------------------------------------------------------------------

/**
 * Independent oracle for `L L^T`, spelled out here instead of taken from the
 * module: the reconstruction is exactly what is under examination.
 */
function reconstructionOf(factor: readonly (readonly number[])[]): number[][] {
  const size = factor.length;
  return Array.from({ length: size }, (_unused, row) =>
    Array.from({ length: size }, (_unusedColumn, column) => {
      let sum = 0;
      for (let k = 0; k < size; k += 1) sum += factor[row][k] * factor[column][k];
      return sum;
    }),
  );
}

/**
 * Budget of one declared entry as the module states it for a variance: the
 * relative budget of the entry's OWN declared magnitude. In double precision a
 * sum of a few products carries some 1e-16 of relative uncertainty; 1e-12
 * leaves four decades of air above that noise floor.
 */
function ownBudgetOf(declaredEntry: number): number {
  return RECOVERY_PIVOT_RELATIVE_TOLERANCE * Math.abs(declaredEntry);
}

/** Symmetric determinant of a 3x3 declaration, expanded entry by entry. */
function determinantOf(matrix: readonly (readonly number[])[]): number {
  return (
    matrix[0][0] * (matrix[1][1] * matrix[2][2] - matrix[1][2] * matrix[2][1]) -
    matrix[0][1] * (matrix[1][0] * matrix[2][2] - matrix[1][2] * matrix[2][0]) +
    matrix[0][2] * (matrix[1][0] * matrix[2][1] - matrix[1][1] * matrix[2][0])
  );
}

/**
 * Sum of rank-one outer products: positive semidefinite by construction, and
 * its rank is the number of linearly independent input vectors.
 */
function outerSum(...vectors: number[][]): number[][] {
  const size = vectors[0].length;
  return Array.from({ length: size }, (_unused, row) =>
    Array.from({ length: size }, (_unusedColumn, column) =>
      vectors.reduce((total, vector) => total + vector[row] * vector[column], 0),
    ),
  );
}

// ---------------------------------------------------------------------------
// Fixtures: a measurement train and the sampling declaration
// ---------------------------------------------------------------------------

const WAVELENGTH_UM = 1.064;
const SOURCE_TO_ENTRY_MM = 250;
const FOCAL_MM = 25;

const thinOptic: MeasurementTrainOptic = { kind: "thin-lens", focalLengthMm: FOCAL_MM };

function buildTrain(input: {
  sigmaSourceToEntry: number;
  sigmaEntryZ: number;
  sigmaFocalLength: number;
}): MeasurementTrain {
  const train: MeasurementTrain = {
    schemaVersion: "1",
    wavelengthUm: WAVELENGTH_UM,
    campaignZRefMm: 0,
    optic: thinOptic,
    sourceToEntryMm: SOURCE_TO_ENTRY_MM,
    entryZmm: 0,
    uncertainty: {
      sourceToEntry: { kind: "normal", sigma: input.sigmaSourceToEntry },
      entryZ: { kind: "normal", sigma: input.sigmaEntryZ },
      focalLength: { kind: "normal", sigma: input.sigmaFocalLength },
    },
    fingerprint: "",
  };
  train.fingerprint = measurementTrainFingerprint(train);
  return train;
}

function jointNormalSampling(covarianceMm2: number[][]): SourceRecoverySampling {
  return {
    schemaVersion: "1",
    geometryDependence: "joint-normal",
    covarianceMm2,
    measurementIndependenceConfirmed: true,
  };
}

// ---------------------------------------------------------------------------
// The indefinite declaration with a vanished pivot: refused, not repaired
// ---------------------------------------------------------------------------

test("zero pivot: an exactly indefinite 3x3 declaration with a vanished second pivot is refused, not silently repaired", () => {
  const declaration: number[][] = [
    [1, 1e-3, 0],
    [1e-3, 1e-6, 1],
    [0, 1, 1e13],
  ];

  // Why this declaration IS indefinite:
  // the leading 2x2 block [[1, 1e-3], [1e-3, 1e-6]] is the exact rank-one
  // outer product (1, 1e-3)(1, 1e-3)^T, so 1 * 1e-6 - 1e-6 vanishes and the
  // second pivot of the elimination is zero without any rounding involved.
  // The determinant of the full declaration is then
  // 1e13 * (1 * 1e-6 - 1e-6) - 1 * 1 = -1, independent of the large diagonal
  // entry, and a symmetric matrix with a negative determinant has a negative
  // eigenvalue. The coupling 1 is also 1000 times the standard deviation of
  // the direction whose pivot vanished (sqrt(1e-6) = 1e-3): it is a declared
  // coupling, not noise.
  const determinant = determinantOf(declaration);
  assert.ok(determinant < 0, `the declaration is indefinite, determinant ${determinant}`);
  // The two terms of the expansion are of the order 1e7, so the rounding of
  // that cancellation is some 1e-6. A budget of 1e-3 therefore states
  // "exactly -1" three decades above the noise floor and still three decades
  // below the value it guards.
  assert.ok(Math.abs(determinant + 1) <= 1e-3, `the determinant must be -1, got ${determinant}`);

  // The former answer: the elimination threw the declared entry (2,1) away and
  // returned the factor of a positive semidefinite matrix that is NOT the
  // declaration. There is no factor for a declaration that contradicts itself.
  assert.equal(lowerCholeskyFactor(declaration, 0), null);

  // The same case through the public entry point: a named reason instead of a
  // factor belonging to a different matrix.
  const result = buildGeometrySpec(
    buildTrain({ sigmaSourceToEntry: 1, sigmaEntryZ: 1e-3, sigmaFocalLength: Math.sqrt(1e13) }),
    jointNormalSampling(declaration),
  );
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.deepEqual(result.reasons, ["geometry-dependence-unknown"]);
    assert.equal(result.errors.length, 1, `errors: ${result.errors.join(" | ")}`);
    assert.ok(
      result.errors[0].includes("not positive semi-definite"),
      `the refusal must name indefiniteness, got: ${result.errors[0]}`,
    );
  }
});

// ---------------------------------------------------------------------------
// Counter-test: a genuine zero pivot of a semidefinite declaration
// ---------------------------------------------------------------------------

test("zero pivot: a semidefinite rank-2 declaration with a genuine vanished pivot is accepted and reproduced in full", () => {
  // Two rank-one outer products: positive semidefinite by construction, of
  // rank 2 because the two vectors are linearly independent. The second pivot
  // vanishes exactly, because the first block is again the outer product
  // (1, 1e-3)(1, 1e-3)^T, and the coupling into the vanished direction is zero
  // - the case a refusal must not touch.
  const declaration = outerSum([1, 1e-3, 0], [0, 0, Math.sqrt(1e13)]);
  assert.equal(declaration[1][1], 1e-3 * 1e-3, "the first block is exactly rank one");
  assert.equal(declaration[2][1], 0, "the vanished direction carries no coupling at all");
  assert.equal(declaration[2][0], 0);

  const factor = lowerCholeskyFactor(declaration, 0);
  assert.ok(factor !== null, "a positive semidefinite declaration must factorize");
  if (factor === null) return;

  // The genuine vanished pivot is reported as such and the rest of its column
  // stays zero.
  assert.equal(factor[1][1], 0, "the pivot of a rank-deficient direction is zero");
  assert.equal(factor[2][1], 0);
  assert.equal(factor[2][0], 0);
  assert.ok(
    Math.abs(factor[2][2] * factor[2][2] - declaration[2][2]) <= ownBudgetOf(declaration[2][2]),
    `the third pivot must reproduce the declared variance, got ${factor[2][2] * factor[2][2]}`,
  );

  // The reconstruction reproduces the COMPLETE declaration: the entries of the
  // vanished direction exactly, everything else within the named budget of its
  // own declared magnitude.
  const reconstructed = reconstructionOf(factor);
  assert.equal(reconstructed[2][0], declaration[2][0]);
  assert.equal(reconstructed[2][1], declaration[2][1]);
  for (let row = 0; row < 3; row += 1) {
    for (let column = 0; column <= row; column += 1) {
      const declared = declaration[row][column];
      const budget = Math.max(
        ownBudgetOf(declared),
        ownBudgetOf(declaration[row][row]),
        ownBudgetOf(declaration[column][column]),
      );
      assert.ok(
        Math.abs(reconstructed[row][column] - declared) <= budget,
        `entry (${row},${column}): reconstructed ${reconstructed[row][column]} vs declared ${declared}, budget ${budget}`,
      );
    }
  }
});

// ---------------------------------------------------------------------------
// Rounding noise on an honest rank-deficient declaration stays accepted
// ---------------------------------------------------------------------------

test("zero pivot: a rank-deficient declaration carrying rounding noise stays accepted", () => {
  // Rank one, built from irrational products, so the vanished pivot and the
  // rest of its column carry nothing but the rounding of the elimination - some
  // 1e-17 against entries of the order 1. The coupling budget is 1e-12 times
  // the geometric mean of the two declared variances (6.3e-13 here), four
  // decades above that noise floor: the tightened check is not a blanket
  // refusal of numerics.
  const declaration = outerSum([0.3, 0.7, 0.9]);
  const factor = lowerCholeskyFactor(declaration, 0);
  assert.ok(factor !== null, "a rank-deficient but positive semidefinite declaration must factorize");
  if (factor === null) return;

  assert.equal(factor[1][1], 0);
  assert.equal(factor[2][2], 0);

  const reconstructed = reconstructionOf(factor);
  for (let row = 0; row < 3; row += 1) {
    for (let column = 0; column <= row; column += 1) {
      const declared = declaration[row][column];
      const budget = Math.max(ownBudgetOf(declaration[row][row]), ownBudgetOf(declaration[column][column]));
      assert.ok(
        Math.abs(reconstructed[row][column] - declared) <= budget,
        `entry (${row},${column}): reconstructed ${reconstructed[row][column]} vs declared ${declared}, budget ${budget}`,
      );
    }
  }
});

// ---------------------------------------------------------------------------
// No side effect: the 2x2 cases of the earlier correction keep their answers
// ---------------------------------------------------------------------------

test("2x2: the earlier cases keep their answers - the indefinite twin is refused, the strongly scaled pair is reproduced", () => {
  // The declaration of the earlier correction: 1e-16 next to 1 with a coupling
  // of 2e-8 is indefinite (determinant 1e-16 - 4e-16 = -3e-16) and the old
  // factorization repaired it into 4e-16.
  const indefinite2x2: number[][] = [
    [1, 2e-8],
    [2e-8, 1e-16],
  ];
  const determinant = indefinite2x2[0][0] * indefinite2x2[1][1] - indefinite2x2[0][1] * indefinite2x2[1][0];
  assert.ok(determinant < 0, `the 2x2 declaration is indefinite, determinant ${determinant}`);
  assert.ok(
    Math.abs(determinant - -3.0000000000000004e-16) <= 1e-30,
    `determinant ${determinant} does not reproduce the earlier -3.0000000000000004e-16`,
  );
  assert.equal(lowerCholeskyFactor(indefinite2x2, 0), null);

  // A factor of 1e16 between the diagonal entries: a diagonal declaration is
  // positive definite at every scale and must come back exactly.
  const scaled: number[][] = [
    [1, 0],
    [0, 1e-16],
  ];
  const factor = lowerCholeskyFactor(scaled, 0);
  assert.ok(factor !== null, "a diagonal declaration is positive definite at every scale");
  if (factor === null) return;
  assert.equal(factor[0][0], 1);
  assert.equal(factor[1][0], 0);
  assert.ok(Math.abs(factor[1][1] - 1e-8) <= 1e-24, `small pivot ${factor[1][1]} must be 1e-8`);

  const reconstructed = reconstructionOf(factor);
  assert.equal(reconstructed[0][1], 0);
  assert.ok(
    Math.abs(reconstructed[1][1] - 1e-16) <= ownBudgetOf(1e-16),
    `declared 1e-16 must be reproduced, reconstructed ${reconstructed[1][1]}`,
  );
});

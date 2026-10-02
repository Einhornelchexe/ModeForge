// I-69 (release math cut, Sol 6.1): the plane sign-flip core of the coupling gate.
import { deepEqual, equal } from "node:assert/strict";
import { test } from "node:test";
import { fitQuadratic } from "../../packages/caustic/src/scaling.ts";
import { signFlipCouplingTest } from "../../packages/caustic/src/recovery-coupling.ts";

const Z12 = [-13.2, -12.6, -12, -4.8, -3, -1.2, 1.2, 3, 4.8, 12, 12.6, 13.2];

function designRows(z: readonly number[]): number[][] {
  const columns = z.map((_value, g) =>
    fitQuadratic(z, z.map((_coordinate, index) => (index === g ? 1 : 0)), null).scaledCoefficients,
  );
  return [0, 1, 2].map((row) => columns.map((column) => column[row]));
}

function run(
  z: readonly number[],
  planeValues: readonly number[],
  planeVariances: readonly number[],
  roundingBudget = 1e-30,
) {
  return signFlipCouplingTest({
    h: designRows(z),
    planeValues,
    planeVariances,
    roundingBudget,
  });
}

test("fewer than six planes are not tested", () => {
  const result = run(Z12.slice(0, 5), [1, 2, 3, 4, 5], [1, 1, 1, 1, 1]);
  equal(result.status, "too-few-planes");
  equal(result.patterns, 0);
});

test("invalid variances and non-finite values are unavailable", () => {
  const values = Array(6).fill(1);
  const variances = Array(6).fill(1);
  equal(run(Z12.slice(0, 6), values, [0, 1, 1, 1, 1, 1]).status, "variance-unavailable");
  equal(run(Z12.slice(0, 6), [Number.NaN, ...values.slice(1)], variances).status, "variance-unavailable");
});

test("pattern counts are capped at twelve planes", () => {
  equal(run(Z12.slice(0, 6), Array(6).fill(0), Array(6).fill(1)).patterns, 32);
  equal(run(Z12, Array(12).fill(0), Array(12).fill(1)).patterns, 2048);
  equal(run([...Z12, 13.8], Array(13).fill(0), Array(13).fill(1)).patterns, 2048);
});

test("strong quadratic coupling has one exceedance", () => {
  const values = Z12.map((z) => 1e-6 * (1 + 0.1 * z * z));
  const result = run(Z12, values, Array(12).fill(1e-16));
  equal(result.status, "coupled");
  equal(result.exceedances, 1);
});

test("zero plane values are compatible with every pattern", () => {
  const result = run(Z12, Array(12).fill(0), Array(12).fill(1e-16));
  equal(result.status, "compatible");
  equal(result.exceedances, result.patterns);
});

test("global sign symmetry preserves the result", () => {
  const values = [3, -1, 2, -4, 1, 0.5, -2, 1.5, -0.5, 2.5, -3, 1].map((value) => value * 1e-8);
  const variances = Array(12).fill(1e-16);
  const positive = run(Z12, values, variances);
  const negative = run(Z12, values.map((value) => -value), variances);
  deepEqual(negative, positive);
});

test("identical inputs are deterministic", () => {
  const values = Z12.map((z) => 1e-6 * (1 + 0.1 * z * z));
  const first = run(Z12, values, Array(12).fill(1e-16));
  const second = run(Z12, values, Array(12).fill(1e-16));
  deepEqual(second, first);
});

test("rounding budget zeroes every coefficient", () => {
  const values = Z12.map((z) => 1e-6 * (1 + 0.1 * z * z));
  const result = run(Z12, values, Array(12).fill(1e-16), 1);
  equal(result.status, "compatible");
  equal(result.exceedances, result.patterns);
});

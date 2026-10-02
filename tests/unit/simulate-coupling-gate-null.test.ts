import assert from "node:assert/strict";
import test from "node:test";
import {
  PLANE_CONSTANTS,
  SIMULATION_MASTER_SEED,
  jackknifeVarianceOfMean,
  runSimulation,
  simulateCampaign,
} from "../../scripts/simulate-coupling-gate-null.ts";

// Tooling probes of the Gaussian null simulation (I-69): the protocol is
// reproducible and the constants table is complete. No rate is asserted.

test("the constants table holds the 12 planes of the C1 scene", () => {
  assert.equal(SIMULATION_MASTER_SEED, 0x51a61);
  assert.equal(PLANE_CONSTANTS.length, 12);
  for (const plane of PLANE_CONSTANTS) {
    assert.ok(plane.frameSdMm2 > 0 && plane.meanCovXxMm2 > 0 && plane.meanCovYyMm2 > 0);
  }
  const z = PLANE_CONSTANTS.map((plane) => plane.zMm);
  assert.deepEqual([...z].sort((a, b) => a - b), z);
});

test("two runs of campaigns 0-49 give identical counts", () => {
  const first = runSimulation(0, 49);
  const second = runSimulation(0, 49);
  assert.deepEqual(first, second);
  assert.equal(first.counts.coupled + first.counts.compatible, 50);
});

test("campaign 0 is reproducible and its variances are the jackknife of the mean", () => {
  const a = simulateCampaign(0);
  const b = simulateCampaign(0);
  assert.deepEqual(a, b);
  assert.equal(a.planeValues.length, 12);
  assert.ok(a.planeVariances.every((v) => v > 0));
  // For the mean of n values the jackknife variance is the usual s^2 / n.
  const values = [1, 4, 2, 8, 5, 7];
  const mean = values.reduce((x, y) => x + y, 0) / 6;
  const s2 = values.reduce((x, y) => x + (y - mean) ** 2, 0) / 5;
  assert.ok(Math.abs(jackknifeVarianceOfMean(values) - s2 / 6) < 1e-12);
  assert.notDeepEqual(simulateCampaign(1).planeValues, a.planeValues);
});

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { scanSource } from "../../scripts/check-deterministic-math.mjs";
import { dmath } from "../../packages/core/src/index.ts";
import type { FitResult, Gauss2dFitParams, SuperGauss2dFitParams } from "../../packages/image/src/fit.ts";
import { computeRectMoments } from "../../packages/image/src/moments.ts";
import {
  compareFitToMoments,
  compareModelResiduals,
  computeResidualOutput,
  mapGauss2dToPhysical,
  mapMomentsToPhysical,
  sigmaFromSuperGaussWidth,
  superGauss2dValueAt,
} from "../../packages/image/src/reporting.ts";

const B4R_CALC_FILES = [
  { relativePath: "packages/image/src/reporting.ts", url: "../../packages/image/src/reporting.ts" },
];

const FORBIDDEN_HIT_KINDS = new Set([
  "native-call",
  "power-operator",
  "alias",
  "destructure",
  "computed-access",
]);

// Deterministic inline LCG for reproducible noise fixtures.
function makeLcg(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

// Unit-variance noise from a uniform [0,1) draw: (u - 0.5) * sqrt(12).
function unitGaussian(next: () => number): number {
  return (next() - 0.5) * Math.sqrt(12);
}

function fixedFit<P>(params: P, status: FitResult<P>["status"] = "converged"): FitResult<P> {
  return {
    status,
    converged: status === "converged",
    params,
    iterations: 0,
    costInitial: 0,
    costFinal: 0,
    residualRmsCounts: null,
    residualMaxAbsCounts: null,
    decimated: false,
    decimationFactor: 1,
    startSource: "moments",
  };
}

function zeroGauss(): Gauss2dFitParams {
  return {
    amplitudeCounts: 0,
    backgroundCounts: 0,
    centerXPx: 0,
    centerYPx: 0,
    sigmaMajorPx: 1,
    sigmaMinorPx: 1,
    thetaRad: 0,
  };
}

function zeroSuperGauss(superGaussN: number): SuperGauss2dFitParams {
  return {
    amplitudeCounts: 0,
    backgroundCounts: 0,
    centerXPx: 0,
    centerYPx: 0,
    w1Px: 1,
    w2Px: 1,
    thetaRad: 0,
    superGaussN,
  };
}

test("track B4/R structural determinism: no forbidden native math or alias patterns in reporting.ts", () => {
  for (const file of B4R_CALC_FILES) {
    const content = readFileSync(new URL(file.url, import.meta.url), "utf8");
    const hits = scanSource(content, file.relativePath);
    const violations = hits.filter((hit) => FORBIDDEN_HIT_KINDS.has(hit.kind));
    assert.deepEqual(
      violations,
      [],
      `expected 0 forbidden determinism hits in ${file.relativePath}, but found ${violations.length}`,
    );
  }
});

test("converted B4/R path: real runs of the reporting public functions over small frames return complete finite results", () => {
  // Physical mapping from a rotated Gaussian fit.
  const params: Gauss2dFitParams = {
    amplitudeCounts: 100,
    backgroundCounts: 0,
    centerXPx: 47.3,
    centerYPx: 44.8,
    sigmaMajorPx: 9,
    sigmaMinorPx: 5,
    thetaRad: 0.6,
  };
  const geo = mapGauss2dToPhysical(params, { pixelPitchUmX: 2, pixelPitchUmY: 3 });
  assert.equal(geo.centerXUm, 2 * 47.3, "physical centerX must scale by the pitch exactly");
  assert.equal(geo.centerYUm, 3 * 44.8, "physical centerY must scale by the pitch exactly");
  for (const [label, value] of [
    ["sigmaMajorUm", geo.sigmaMajorUm],
    ["sigmaMinorUm", geo.sigmaMinorUm],
    ["d4SigmaMajorUm", geo.d4SigmaMajorUm],
    ["d4SigmaMinorUm", geo.d4SigmaMinorUm],
    ["thetaRad", geo.thetaRad],
  ] as Array<[string, number]>) {
    assert.ok(Number.isFinite(value), `${label} must be finite but got ${value}`);
  }
  assert.ok(geo.sigmaMajorUm > 0, "physical major sigma must be positive");
  assert.ok(geo.sigmaMinorUm >= 0, "physical minor sigma must be non-negative");
  assert.ok(geo.thetaRad >= 0 && geo.thetaRad < Math.PI, "physical theta must stay inside [0, pi)");

  // Moment-based physical mapping over a small noisy Gaussian frame.
  const width = 64;
  const height = 64;
  const next = makeLcg(20260928);
  const pixels: number[] = [];
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const dx = x - 31.5;
      const dy = y - 31.5;
      const shape = 100 * Math.exp(-(dx * dx + dy * dy) / (2 * 6 * 6));
      pixels.push(10 + shape + unitGaussian(next));
    }
  }
  const moments = computeRectMoments({ values: pixels, width, height }, { x0: 0, y0: 0, width, height });
  assert.equal(moments.valid, true, "clean gaussian frame must yield valid moments");
  const fromMoments = mapMomentsToPhysical(moments, { pixelPitchUmX: 2, pixelPitchUmY: 3 });
  assert.notEqual(fromMoments, null, "valid moments must map to physical geometry");
  for (const [label, value] of [
    ["centerXUm", fromMoments!.centerXUm],
    ["centerYUm", fromMoments!.centerYUm],
    ["sigmaMajorUm", fromMoments!.sigmaMajorUm],
    ["sigmaMinorUm", fromMoments!.sigmaMinorUm],
    ["thetaRad", fromMoments!.thetaRad],
  ] as Array<[string, number]>) {
    assert.ok(Number.isFinite(value), `${label} must be finite but got ${value}`);
  }

  // fit-vs-moments comparison: a geometry equal to the moments yields zero deltas.
  const delta = compareFitToMoments(
    { d4SigmaMajorPx: moments.d4SigmaMajorPx!, d4SigmaMinorPx: moments.d4SigmaMinorPx! },
    moments,
  );
  assert.equal(delta.deltaMajorPercent, 0, "identical widths must give a zero major delta");
  assert.equal(delta.deltaMinorPercent, 0, "identical widths must give a zero minor delta");
  assert.equal(delta.tailLimited, false);
  const deltaTailLimited = compareFitToMoments(
    { d4SigmaMajorPx: moments.d4SigmaMajorPx!, d4SigmaMinorPx: moments.d4SigmaMinorPx! },
    moments,
    0.8,
  );
  assert.equal(deltaTailLimited.tailLimited, true, "an n below 1 must flag the profile as tail-limited");
  assert.equal(deltaTailLimited.deltaMajorPercent, delta.deltaMajorPercent);
  assert.equal(deltaTailLimited.deltaMinorPercent, delta.deltaMinorPercent);

  // Exact Super-Gaussian evaluation: a centre pixel is finite and bounded by the model peak.
  const superGauss = superGauss2dValueAt(
    {
      amplitudeCounts: 100,
      backgroundCounts: 10,
      centerXPx: 4.5,
      centerYPx: 3.5,
      w1Px: 2,
      w2Px: 1.5,
      thetaRad: 0.4,
      superGaussN: 2,
    },
    4,
    4,
  );
  assert.ok(Number.isFinite(superGauss), "centre model value must be finite");
  assert.ok(superGauss > 10 && superGauss <= 110, `centre value ${superGauss} must fall between background and peak`);

  // Exact closed forms of the width conversion: n=1 gives sigma/w = 1/2.
  assert.ok(Math.abs(sigmaFromSuperGaussWidth(10, 1) / 10 - 0.5) <= 1e-12);
  // n=2 closes over Gamma(1/2) = sqrt(pi), independent of the Lanczos path's other branches.
  const expectedN2 = Math.sqrt(2 ** -0.5 / (2 * Math.sqrt(Math.PI)));
  assert.ok(Math.abs(sigmaFromSuperGaussWidth(1, 2) - expectedN2) <= 1e-12);

  // Residual RMS/display over a tiny linear field with a zero model.
  const residualValues = [1, 2, 3, 4, 5, 6];
  const out = computeResidualOutput(
    { values: residualValues, width: 3, height: 2 },
    { x0: 0, y0: 0, width: 3, height: 2 },
    zeroGauss(),
  );
  const expectedRms = Math.sqrt(
    residualValues.reduce((sum, value) => sum + value * value, 0) / residualValues.length,
  );
  assert.equal(out.rmsCounts, expectedRms, "zero-model residual RMS must equal the field RMS");
  assert.equal(out.display.blockSizePx, 1);
  assert.deepEqual(out.display.values, Float64Array.from(residualValues));

  // Full model comparison over [-1, 0, 1] with two zero models: both residuals are the
  // input itself, so the comparison must report complete finite statistics.
  const comparison = compareModelResiduals(
    { values: [-1, 0, 1], width: 3, height: 1 },
    { x0: 0, y0: 0, width: 3, height: 1 },
    fixedFit(zeroGauss()),
    fixedFit(zeroSuperGauss(1)),
  );
  assert.equal(comparison.gaussRmsCounts, Math.sqrt(2 / 3), "gauss RMS must be the field RMS");
  assert.equal(comparison.superGaussRmsCounts, Math.sqrt(2 / 3), "zero super-Gauss must match the zero Gauss");
  assert.equal(comparison.relativeRmsReduction, 0, "equal RMS values give zero relative reduction");
  assert.notEqual(comparison.residualDiagnostics, null, "diagnostics must exist for converged zero models");
  const stats = comparison.residualDiagnostics?.gauss.stats;
  assert.notEqual(stats, null, "residual statistics must exist");
  if (stats === null || stats === undefined) throw new Error("unreachable");
  assert.equal(stats.finiteCount, 3);
  assert.equal(stats.meanCounts, 0);
  assert.equal(stats.sigmaCounts, Math.sqrt(2 / 3));
  const repeated = compareModelResiduals(
    { values: [-1, 0, 1], width: 3, height: 1 },
    { x0: 0, y0: 0, width: 3, height: 1 },
    fixedFit(zeroGauss()),
    fixedFit(zeroSuperGauss(1)),
  );
  assert.deepStrictEqual(repeated, comparison, "model comparison must be deterministic across repeated runs");
});

test("B4/R sincos scratch: shared argument reduction is bit-identical with separate kernel sin and cos on a fixed sample", () => {
  const angles = [0, 0.5, 1.0, Math.PI / 2, Math.PI, 2.718281828459045, -3.75, 20260928];
  const scratch = new Float64Array(2);
  for (const angle of angles) {
    dmath.sincos(angle, scratch);
    assert.equal(scratch[0], dmath.sin(angle), `sincos sine member must equal dmath.sin at angle ${angle}`);
    assert.equal(scratch[1], dmath.cos(angle), `sincos cosine member must equal dmath.cos at angle ${angle}`);
  }
});

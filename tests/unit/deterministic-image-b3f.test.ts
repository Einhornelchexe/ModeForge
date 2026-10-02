import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { scanSource } from "../../scripts/check-deterministic-math.mjs";
import { dmath } from "../../packages/core/src/index.ts";
import {
  fitGauss1d,
  fitGauss2d,
  fitSuperGauss2d,
  type Gauss2dFitParams,
} from "../../packages/image/src/fit.ts";

const B3F_CALC_FILES = [
  { relativePath: "packages/image/src/fit.ts", url: "../../packages/image/src/fit.ts" },
];

const FORBIDDEN_HIT_KINDS = new Set([
  "native-call",
  "power-operator",
  "alias",
  "destructure",
  "computed-access",
]);

test("track B3/F structural determinism: no forbidden native math or alias patterns in fit.ts", () => {
  for (const file of B3F_CALC_FILES) {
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

function rotatedGaussianPixels(
  width: number,
  height: number,
  centerX: number,
  centerY: number,
  sigmaMajor: number,
  sigmaMinor: number,
  theta: number,
  amplitude: number,
  background: number,
): number[] {
  const cos = Math.cos(theta);
  const sin = Math.sin(theta);
  const pixels = new Array<number>(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const dx = x - centerX;
      const dy = y - centerY;
      const u = dx * cos + dy * sin;
      const v = -dx * sin + dy * cos;
      pixels[x + y * width] =
        background +
        amplitude *
          Math.exp(-((u * u) / (2 * sigmaMajor * sigmaMajor) + (v * v) / (2 * sigmaMinor * sigmaMinor)));
    }
  }
  return pixels;
}

test("converted B3/F path: real runs of the exported fit functions over small synthetic frames converge and are deterministic", () => {
  const roi = { x0: 0, y0: 0, width: 64, height: 64 };

  // fitGauss2d: the same noisy rotated elliptical frame as the S18a oracle in
  // tests/unit/image-fit.test.ts (unit-noise LCG 1234).
  const noisy = rotatedGaussianPixels(64, 64, 31.3, 32.7, 9, 5, 0.6, 100, 5);
  const next = makeLcg(1234);
  for (let i = 0; i < noisy.length; i += 1) noisy[i] += unitGaussian(next);
  const first = fitGauss2d({ values: noisy, width: 64, height: 64 }, roi);
  const second = fitGauss2d({ values: noisy, width: 64, height: 64 }, roi);
  assert.equal(first.status, "converged", `fitGauss2d status ${first.status}`);
  const params = first.params as Gauss2dFitParams;
  for (const [label, value] of [
    ["amplitudeCounts", params.amplitudeCounts],
    ["backgroundCounts", params.backgroundCounts],
    ["centerXPx", params.centerXPx],
    ["centerYPx", params.centerYPx],
    ["sigmaMajorPx", params.sigmaMajorPx],
    ["sigmaMinorPx", params.sigmaMinorPx],
    ["thetaRad", params.thetaRad],
  ] as Array<[string, number]>) {
    assert.ok(Number.isFinite(value), `${label} must be finite but got ${value}`);
  }
  assert.ok(params.sigmaMajorPx > 0, "major sigma must be positive");
  assert.ok(params.thetaRad >= 0 && params.thetaRad < Math.PI, "theta must stay inside [0, pi)");
  assert.deepStrictEqual(second, first, "fitGauss2d must be deterministic across repeated runs");

  // fitSuperGauss2d: noise-free circular plain Gaussian (the S18a oracle in
  // image-fit.test.ts) so the converged pin does not depend on the new math.
  const plain = rotatedGaussianPixels(64, 64, 31.4, 32.2, 6, 6, 0, 100, 3);
  const firstSuper = fitSuperGauss2d({ values: plain, width: 64, height: 64 }, roi);
  const secondSuper = fitSuperGauss2d({ values: plain, width: 64, height: 64 }, roi);
  assert.equal(firstSuper.status, "converged", `fitSuperGauss2d status ${firstSuper.status}`);
  const superParams = firstSuper.params!;
  for (const [label, value] of [
    ["superGaussN", superParams.superGaussN],
    ["w1Px", superParams.w1Px],
    ["w2Px", superParams.w2Px],
  ] as Array<[string, number]>) {
    assert.ok(Number.isFinite(value), `${label} must be finite but got ${value}`);
  }
  assert.ok(
    superParams.superGaussN >= 0.5 && superParams.superGaussN <= 10,
    "super-Gauss exponent must stay inside the clamped range",
  );
  assert.deepStrictEqual(secondSuper, firstSuper, "fitSuperGauss2d must be deterministic across repeated runs");

  // fitGauss1d: noise-free profile of the S18a 1D oracle (sigma 8, A 85, B 3).
  const positionsPx = new Float64Array(481);
  const values = new Float64Array(481);
  for (let i = 0; i < 481; i += 1) {
    positionsPx[i] = i;
    const d = i - 240;
    values[i] = 3 + 85 * Math.exp(-(d * d) / (2 * 8 * 8));
  }
  const first1d = fitGauss1d({ positionsPx, values });
  const second1d = fitGauss1d({ positionsPx, values });
  assert.equal(first1d.status, "converged", `fitGauss1d status ${first1d.status}`);
  const oneDParams = first1d.params!;
  for (const [label, value] of [
    ["amplitudeCounts", oneDParams.amplitudeCounts],
    ["backgroundCounts", oneDParams.backgroundCounts],
    ["centerPx", oneDParams.centerPx],
    ["sigmaPx", oneDParams.sigmaPx],
  ] as Array<[string, number]>) {
    assert.ok(Number.isFinite(value), `${label} must be finite but got ${value}`);
  }
  assert.deepStrictEqual(second1d, first1d, "fitGauss1d must be deterministic across repeated runs");
});

test("B3/F sincos scratch: shared argument reduction is bit-identical with separate kernel sin and cos on a fixed sample", () => {
  const angles = [0, 0.5, 1.0, Math.PI / 2, Math.PI, 2.718281828459045, -3.75, 20260928];
  const scratch = new Float64Array(2);
  for (const angle of angles) {
    dmath.sincos(angle, scratch);
    assert.equal(scratch[0], dmath.sin(angle), `sincos sine member must equal dmath.sin at angle ${angle}`);
    assert.equal(scratch[1], dmath.cos(angle), `sincos cosine member must equal dmath.cos at angle ${angle}`);
  }
});

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { scanSource } from "../../scripts/check-deterministic-math.mjs";
import { dmath } from "../../packages/core/src/index.ts";
import { analyzeImage } from "../../packages/image/src/analyze.ts";

const B3N_CALC_FILES = [
  { relativePath: "packages/image/src/analyze.ts", url: "../../packages/image/src/analyze.ts" },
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

function gaussian2dPixels(
  width: number,
  height: number,
  centerX: number,
  centerY: number,
  sigma1: number,
  sigma2: number,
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
        background + amplitude * Math.exp(-((u * u) / (2 * sigma1 * sigma1) + (v * v) / (2 * sigma2 * sigma2)));
    }
  }
  return pixels;
}

test("track B3/N structural determinism: no forbidden native math or alias patterns in analyze.ts", () => {
  for (const file of B3N_CALC_FILES) {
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

test("B3/N converted orchestration: analyzeImage on a small synthetic rotated Gaussian frame returns finite released moments and is byte-deterministic", () => {
  const width = 160;
  const height = 160;
  const pixels = gaussian2dPixels(width, height, 80.2, 79.8, 9, 5, 0.6, 100, 5);
  const next = makeLcg(20260928);
  for (let i = 0; i < pixels.length; i += 1) pixels[i] += 0.5 * unitGaussian(next);

  const input = {
    pixels,
    width,
    height,
    dtype: "float32" as const,
    background: { method: "manual-offset" as const, offsetCounts: 5 },
  };
  const first = analyzeImage(input);
  const second = analyzeImage(input);

  assert.equal(JSON.stringify(second), JSON.stringify(first), "two runs must produce byte-identical JSON");

  const stageB = first.moments.stageB;
  assert.notEqual(stageB, null, "the clean rotated Gaussian must release stage-B moments");
  for (const [label, value] of [
    ["centroidXPx", stageB?.centroidXPx ?? null],
    ["centroidYPx", stageB?.centroidYPx ?? null],
    ["sigmaMajorPx", stageB?.sigmaMajorPx ?? null],
    ["sigmaMinorPx", stageB?.sigmaMinorPx ?? null],
    ["d4SigmaMajorPx", stageB?.d4SigmaMajorPx ?? null],
    ["d4SigmaMinorPx", stageB?.d4SigmaMinorPx ?? null],
    ["thetaRad", stageB?.thetaRad ?? null],
  ] as Array<[string, number | null]>) {
    assert.notEqual(value, null, `${label} must be released`);
    assert.ok(Number.isFinite(value as number), `${label} must be finite but got ${value}`);
  }
  for (const [label, value] of [
    ["fits.gauss2d.params.centerXPx", first.fits.gauss2d.params?.centerXPx ?? null],
    ["profiles.cutX.widths.fwhmData.widthPx", first.profiles.cutX?.widths.fwhmData.widthPx ?? null],
  ] as Array<[string, number | null]>) {
    assert.ok(value === null || Number.isFinite(value), `${label} must be finite but got ${value}`);
  }
});

test("B3/N sincos scratch: shared argument reduction is bit-identical with separate kernel sin and cos on a fixed sample", () => {
  const angles = [0, 0.5, 1.0, Math.PI / 2, Math.PI, 2.718281828459045, -3.75, 20260928];
  const scratch = new Float64Array(2);
  for (const angle of angles) {
    dmath.sincos(angle, scratch);
    assert.equal(scratch[0], dmath.sin(angle), `sincos sine member must equal dmath.sin at angle ${angle}`);
    assert.equal(scratch[1], dmath.cos(angle), `sincos cosine member must equal dmath.cos at angle ${angle}`);
  }
});

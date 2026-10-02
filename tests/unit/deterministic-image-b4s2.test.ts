// Lane B4 part 2 (Stage 5d, engine-independent calculation): the image ROI
// and warnings paths move onto the deterministic math kernel. Structural
// gate first (the same lexical scan track B1 uses), then real executions of
// the converted public functions over small inputs built the way
// image-roi.test.ts and caustic-view-functions.test.ts build them.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { scanSource } from "../../scripts/check-deterministic-math.mjs";
import { suggestRoi } from "../../packages/image/src/roi.ts";
import { computeImageWarnings, type ImageWarningsParts } from "../../packages/image/src/warnings.ts";

const CONVERTED_FILES = [
  "packages/image/src/roi.ts",
  "packages/image/src/warnings.ts",
];

const FORBIDDEN_HIT_KINDS = new Set([
  "native-call",
  "power-operator",
  "alias",
  "destructure",
  "computed-access",
]);

test("B4.2 structural determinism: no forbidden native math or alias patterns in roi.ts and warnings.ts", () => {
  for (const relativePath of CONVERTED_FILES) {
    const content = readFileSync(new URL(`../../${relativePath}`, import.meta.url), "utf8");
    const hits = scanSource(content, relativePath);
    const violations = hits.filter((h) => FORBIDDEN_HIT_KINDS.has(h.kind));
    assert.deepEqual(
      violations,
      [],
      `expected 0 forbidden determinism hits in ${relativePath}, but found ${violations.length}`,
    );
  }
});

function makeValues(width: number, height: number, fill = 0): number[] {
  return new Array<number>(width * height).fill(fill);
}

function stamp(
  values: number[] | Float64Array,
  width: number,
  x0: number,
  y0: number,
  w: number,
  h: number,
  value: number,
): void {
  for (let y = y0; y < y0 + h; y += 1) {
    for (let x = x0; x < x0 + w; x += 1) {
      values[x + y * width] = value;
    }
  }
}

function roundTo(value: number, digits: number): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

test("B4.2 real run: suggestRoi derives sigma padding through the kernel and returns a complete finite suggestion", () => {
  const width = 128;
  const height = 128;
  const values = makeValues(width, height, 0);
  stamp(values, width, 54, 54, 21, 21, 40);

  const result = suggestRoi({ values, width, height }, 1);
  assert.ok(result !== null, "suggestion must be returned for a compact plain beam");
  // Same oracle as the S20 D3 fixture: ratio 10 at halfExtent 10.5 gives
  // sigmaEst 4.8929 and a padding of 27 px per axis. The kernel log and sqrt
  // are bit-identical with the native ones for this range, so the pinned
  // integers cannot move.
  assert.deepStrictEqual(result.rect, { x0: 27, y0: 27, width: 75, height: 75 });
  assert.equal(result.thresholdCounts, 4);
  assert.equal(result.paddingXPx, 27);
  assert.equal(result.paddingYPx, 27);
  assert.equal(result.peakValueCounts, 40);
  assert.equal(result.clampedToImage, false);
  assert.ok(Number.isFinite(result.sigmaEstXPx as number), "sigma estimate on x must be finite");
  assert.ok(Number.isFinite(result.sigmaEstYPx as number), "sigma estimate on y must be finite");
  assert.equal(roundTo(result.sigmaEstXPx ?? Number.NaN, 4), 4.8929);
  assert.equal(roundTo(result.sigmaEstYPx ?? Number.NaN, 4), 4.8929);

  const again = suggestRoi({ values, width, height }, 1);
  assert.deepStrictEqual(again, result, "the suggestion must be bit-deterministic across runs");
});

test("B4.2 real run: suggestRoi keeps finite results on a NaN-split mask and never throws", () => {
  const width = 12;
  const height = 6;
  const values = makeValues(width, height, 0);
  stamp(values, width, 1, 1, 4, 2, 10);
  stamp(values, width, 5, 1, 3, 2, Number.NaN);
  stamp(values, width, 8, 1, 2, 2, 10);

  const result = suggestRoi({ values, width, height }, 1, { paddingPx: 0 });
  assert.ok(result !== null, "suggestion must be returned");
  assert.equal(result.componentPixelCount, 8);
  assert.equal(result.maskPixelCount, 12);
  assert.deepStrictEqual(result.rect, { x0: 1, y0: 1, width: 4, height: 2 });
  assert.equal(result.peakValueCounts, 10);
  assert.ok(Number.isFinite(result.maskFraction), "mask fraction must be finite");
  assert.equal(result.clampedToImage, false);
});

function warningsPartsFixture(radialDistribution: ImageWarningsParts["radialDistribution"]): ImageWarningsParts {
  return {
    diagnostics: {
      nonFiniteCount: 0,
      finiteCount: 100,
      hotPixelCandidateCount: 0,
      saturatedFraction: 0,
      clippingSuspect: false,
      maxValueCount: 0,
      maxValue: 0,
      saturationLimitCounts: 65535,
      edgeTouch: false,
    },
    noise: { sigmaCounts: 12, scaleSource: "mad" },
    background: { method: "none", requestedMethod: "none", degradedReason: undefined, referenceSampleCount: 0 },
    stability: { fullFrame: false, undeterminable: false, sensitivities: [] },
    aperture: {
      peakToBackgroundNoise: null,
      moments: null,
      suppressionReason: null,
      gates: { residual: { high: false }, multiPeak: { detected: false, significantPeakCount: 0 } },
      pedestal: { hint: false },
      coverage: {
        aperturePixelCount: 0,
        finitePixelCount: 0,
        finiteFraction: 1,
        modelBiasMajorPercent: 0,
        modelBiasMinorPercent: 0,
      },
    },
    momentsRoiDiagnostic: {
      moments: { valid: true, invalidReason: null, orientationContrastQ: null },
      predicateValid: true,
      invalidReason: null,
    },
    suggestion: null,
    profiles: [],
    roiPixelCount: 4096,
    radialDistribution,
    gauss2dFit: { status: "converged" },
  } as unknown as ImageWarningsParts;
}

test("B4.2 real run: computeImageWarnings computes the adaptive negative-power null through the kernel and warns on noise dominance", () => {
  const parts = warningsPartsFixture({ negativePowerRatio: 0, totalPositiveCounts: 10 });
  const warnings = computeImageWarnings(parts);
  assert.ok(Array.isArray(warnings) && warnings.length >= 1, "at least one warning must be produced");
  const serialized = JSON.stringify(warnings);
  assert.ok(
    serialized.includes("IMAGE_RADIAL_NOISE_DOMINATED"),
    "the noise-dominated radial distribution must warn once the expected ratio is computed",
  );
  assert.match(
    serialized,
    /\d+\.\d percent of the positive power/,
    "the warning must carry the finite expected-ratio percentage",
  );

  const again = JSON.stringify(computeImageWarnings(parts));
  assert.equal(again, serialized, "warning computation must be deterministic across runs");
});

test("B4.2 real run: computeImageWarnings keeps the floor-only negative-power arm without the adaptive null", () => {
  const parts = warningsPartsFixture({ negativePowerRatio: 0.6 });
  const warnings = computeImageWarnings(parts);
  const serialized = JSON.stringify(warnings);
  assert.ok(
    serialized.includes("IMAGE_NEGATIVE_POWER"),
    "the floor-only arm must fire above the info ratio when no adaptive null is available",
  );
});

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { scanSource } from "../../scripts/check-deterministic-math.mjs";
import {
  computeEllipticity,
  computeRadialDistribution,
  computeSymmetryErrors,
  encircledPowerRadiusPx,
} from "../../packages/image/src/metrics.ts";
import {
  computeProjection,
  extractAxisProfile,
  extractCut,
  measureProfileWidths,
} from "../../packages/image/src/profiles.ts";

// Stage 5d lane B4 part 1: the image profiles and metrics paths move onto the
// deterministic math kernel. This test gates both the structural determinism
// (same scanner checks as the landed B1 lane) and a real run of the converted
// public functions over small inputs built the way the existing image profile
// and metrics tests build them.

const B4S1_TRACK_FILES = [
  "packages/image/src/metrics.ts",
  "packages/image/src/profiles.ts",
];

const B4S1_SOURCE_URLS: Record<string, string> = {
  "packages/image/src/metrics.ts": "../../packages/image/src/metrics.ts",
  "packages/image/src/profiles.ts": "../../packages/image/src/profiles.ts",
};

const FORBIDDEN_HIT_KINDS = new Set([
  "native-call",
  "power-operator",
  "alias",
  "destructure",
  "computed-access",
]);

test("track B4-S1 structural determinism: no forbidden native math or alias patterns in profiles.ts or metrics.ts", () => {
  for (const relativePath of B4S1_TRACK_FILES) {
    const content = readFileSync(new URL(B4S1_SOURCE_URLS[relativePath], import.meta.url), "utf8");
    const hits = scanSource(content, relativePath);
    const violations = hits.filter((h) => FORBIDDEN_HIT_KINDS.has(h.kind));
    assert.deepEqual(
      violations,
      [],
      `expected 0 forbidden determinism hits in ${relativePath}, but found ${violations.length}: ${JSON.stringify(violations)}`,
    );
  }
});

function gaussianPixels(
  width: number,
  height: number,
  centerX: number,
  centerY: number,
  sigma: number,
  amplitude: number,
): number[] {
  const pixels = new Array<number>(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const dx = x - centerX;
      const dy = y - centerY;
      pixels[x + y * width] = amplitude * Math.exp(-(dx * dx + dy * dy) / (2 * sigma * sigma));
    }
  }
  return pixels;
}

test("converted metrics and profile functions run over a small gaussian image and return complete finite results", () => {
  const width = 32;
  const height = 32;
  const centerX = 15.5;
  const centerY = 15.5;
  const sigma = 2.5;
  const amplitude = 100;
  const pixels = gaussianPixels(width, height, centerX, centerY, sigma, amplitude);
  const roi = { x0: 0, y0: 0, width, height };
  const image = { values: pixels, width, height };

  // metrics.ts: the radial distribution exercises the two kernel sqrt sites,
  // the symmetry errors run the finite-scan loops, and the encircled-power
  // interpolation exercises the first-bin exact path when bin 0 is wide enough.
  const dist = computeRadialDistribution(image, roi, centerX, centerY, { binCount: 16 });
  assert.notEqual(dist, null, "radial distribution must be returned");
  assert.equal(
    dist!.enclosedFraction[dist!.enclosedFraction.length - 1],
    1,
    "last enclosed fraction must be exactly 1",
  );
  const r50 = encircledPowerRadiusPx(dist!, 0.5);
  assert.notEqual(r50, null, "encircled half-power radius must be returned");
  assert.ok(Number.isFinite(r50!), `r50 ${r50} must be finite`);

  const sym = computeSymmetryErrors(image, roi, centerX, centerY);
  assert.ok(
    sym.rotationAsymmetry !== null && Number.isFinite(sym.rotationAsymmetry),
    `rotation asymmetry ${sym.rotationAsymmetry} must be finite`,
  );
  assert.ok(
    sym.axialAsymmetryX !== null && Number.isFinite(sym.axialAsymmetryX),
    `axial X asymmetry ${sym.axialAsymmetryX} must be finite`,
  );
  assert.equal(computeEllipticity(6, 4), 2 / 3, "ellipticity ratio must stay exact");

  // profiles.ts: the cut exercises extractCut, measureProfileWidths runs the
  // kernel exp threshold (1/e^2) and the crossing walks, and the axis profiles
  // exercise the kernel cos/sin direction plus the kernel sqrt step length.
  const cut = extractCut(image, "x", centerX, centerY, { pixelPitchUmX: 2, pixelPitchUmY: 1 });
  const widths = measureProfileWidths(cut, 0);
  assert.ok(widths.peakValueCounts > 0, `cut peak ${widths.peakValueCounts} must be positive`);
  assert.ok(
    widths.fwhmData.widthPx !== null && Number.isFinite(widths.fwhmData.widthPx),
    `cut fwhm ${widths.fwhmData.widthPx} must be finite`,
  );
  assert.ok(
    widths.oneOverESquaredData.widthPx !== null && Number.isFinite(widths.oneOverESquaredData.widthPx),
    `cut 1/e^2 width ${widths.oneOverESquaredData.widthPx} must be finite`,
  );

  const axis = extractAxisProfile(image, centerX, centerY, Math.PI / 4, {
    pixelPitchUmX: 2,
    pixelPitchUmY: 1,
  });
  assert.ok(axis.values.length > 0, "axis profile must contain samples");
  assert.ok(
    axis.stepUm !== undefined && Number.isFinite(axis.stepUm),
    `axis stepUm ${axis.stepUm} must be finite`,
  );
  for (const value of axis.values) {
    assert.ok(Number.isFinite(value), "every 45-degree axis sample must be finite");
  }
  const axisWidths = measureProfileWidths(axis, 0);
  assert.ok(
    axisWidths.fwhmData.widthPx !== null && Number.isFinite(axisWidths.fwhmData.widthPx),
    `axis profile fwhm ${axisWidths.fwhmData.widthPx} must be finite`,
  );

  // Axis-parallel direction: exercises the direction snapping that follows the
  // kernel cos/sin calls. With the half-integer centre y = 15.5 the snapped
  // vertical line runs BETWEEN pixel rows, so the profile holds height - 1
  // samples (image-profiles.test.ts asserts the full height only for an
  // integer centre); the API guarantee is complete, finite samples.
  const vertical = extractAxisProfile(image, centerX, centerY, Math.PI / 2);
  assert.equal(
    vertical.values.length,
    height - 1,
    "axis-parallel axis profile through a half-integer centre must cover height - 1 samples",
  );
  for (const value of vertical.values) {
    assert.ok(Number.isFinite(value), "every axis-parallel sample must be finite");
  }

  const projection = computeProjection(image, "x");
  assert.equal(projection.values.length, width, "projection must cover the full width");
  const projectionWidths = measureProfileWidths(projection, 0);
  assert.ok(
    projectionWidths.fwhmData.widthPx !== null && Number.isFinite(projectionWidths.fwhmData.widthPx),
    `projection fwhm ${projectionWidths.fwhmData.widthPx} must be finite`,
  );
});

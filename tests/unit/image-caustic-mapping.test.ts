import assert from "node:assert/strict";
import test from "node:test";

import type { LabAxisMapping } from "../../packages/caustic/src/contracts.ts";
import type { ImageCalibration } from "../../packages/image/src/contracts.ts";
import {
  labAxisSources,
  labSigmaPixels,
  labTransform,
  mapCovarianceToLab,
  minorSigmaPixels,
  type PixelMomentSummary,
} from "../../packages/image/src/lab-mapping.ts";
import { mapMomentsToPhysical } from "../../packages/image/src/reporting.ts";

// Pack-1-Plan v6 section 2.2, pins P-2.2a..c.

const CALIBRATION: ImageCalibration = { pixelPitchUmX: 3.45, pixelPitchUmY: 1.15 };

const mapping = (overrides: Partial<LabAxisMapping> = {}): LabAxisMapping => ({
  swapXY: false,
  flipX: false,
  flipY: true,
  offsetXmm: 0,
  offsetYmm: 0,
  confirmed: true,
  ...overrides,
});

const MOMENTS: PixelMomentSummary = {
  centroidXPx: 40,
  centroidYPx: 25,
  covXxPx2: 121,
  covYyPx2: 36,
  covXyPx2: 20,
};

/**
 * The WRONG order, SP instead of PS, written out for the fail-before witness
 * of P-2.2c. S scales the LABORATORY axes here instead of the image axes, so
 * an anisotropic pitch combined with a swap sends each pitch down the wrong
 * axis.
 */
function mapCovarianceSP(
  moments: PixelMomentSummary,
  calibration: ImageCalibration,
  axes: LabAxisMapping,
): { covXx: number; covYy: number; covXy: number } {
  const sx = 1e-3 * calibration.pixelPitchUmX;
  const sy = 1e-3 * calibration.pixelPitchUmY;
  const fx = axes.flipX ? -1 : 1;
  const fy = axes.flipY ? -1 : 1;
  // S P = diag(sx, sy) * F * X.
  const t = axes.swapXY
    ? { t00: 0, t01: sx * fx, t10: sy * fy, t11: 0 }
    : { t00: sx * fx, t01: 0, t10: 0, t11: sy * fy };
  const m00 = t.t00 * moments.covXxPx2 + t.t01 * moments.covXyPx2;
  const m01 = t.t00 * moments.covXyPx2 + t.t01 * moments.covYyPx2;
  const m10 = t.t10 * moments.covXxPx2 + t.t11 * moments.covXyPx2;
  const m11 = t.t10 * moments.covXyPx2 + t.t11 * moments.covYyPx2;
  return {
    covXx: m00 * t.t00 + m01 * t.t01,
    covYy: m10 * t.t10 + m11 * t.t11,
    covXy: m00 * t.t10 + m01 * t.t11,
  };
}

test("P-2.2a anisotropic pitch with swap and flipY maps onto the hand-computed 2x2", () => {
  const axes = mapping({ swapXY: true, flipY: true });
  const lab = mapCovarianceToLab(MOMENTS, CALIBRATION, axes);

  // T = P S with P = F X. With swapXY and flipY the matrix is
  //   T = [[0, +sy], [-sx, 0]],  sx = 3.45e-3 mm, sy = 1.15e-3 mm,
  // so C_lab = T C T^T = [[36 sy^2, 20 sy (-sx)], [20 sy (-sx), 121 sx^2]].
  const sx = 3.45e-3;
  const sy = 1.15e-3;
  const expectedXx = 36 * sy * sy;
  const expectedYy = 121 * sx * sx;
  const expectedXy = 20 * sy * -sx;
  assert.ok(Math.abs(lab.covXxMm2 - expectedXx) <= 1e-15 * Math.abs(expectedXx), `${lab.covXxMm2}`);
  assert.ok(Math.abs(lab.covYyMm2 - expectedYy) <= 1e-15 * Math.abs(expectedYy), `${lab.covYyMm2}`);
  assert.ok(Math.abs(lab.covXyMm2 - expectedXy) <= 1e-15 * Math.abs(expectedXy), `${lab.covXyMm2}`);
  assert.equal(lab.frame, "beamline-xy");

  // The centroid follows mu_lab = T mu_px + o.
  const withOffset = mapCovarianceToLab(MOMENTS, CALIBRATION, mapping({ swapXY: true, offsetXmm: 2, offsetYmm: -3 }));
  assert.ok(Math.abs(withOffset.centroidXmm - (sy * 25 + 2)) <= 1e-15);
  assert.ok(Math.abs(withOffset.centroidYmm - (-sx * 40 - 3)) <= 1e-15);

  // T itself, so the order PS is visible and not merely implied.
  const t = labTransform(CALIBRATION, axes);
  assert.equal(t.t00, 0);
  assert.equal(t.t11, 0);
  assert.ok(Math.abs(t.t01 - sy) <= 1e-18);
  assert.ok(Math.abs(t.t10 - -sx) <= 1e-18);
});

test("P-2.2b a single flip reverses C_xy, a double flip leaves it, a swap exchanges the variances", () => {
  const none = mapCovarianceToLab(MOMENTS, CALIBRATION, mapping({ flipY: false }));
  const flipY = mapCovarianceToLab(MOMENTS, CALIBRATION, mapping({ flipY: true }));
  const flipX = mapCovarianceToLab(MOMENTS, CALIBRATION, mapping({ flipX: true, flipY: false }));
  const both = mapCovarianceToLab(MOMENTS, CALIBRATION, mapping({ flipX: true, flipY: true }));

  assert.equal(flipY.covXyMm2, -none.covXyMm2);
  assert.equal(flipX.covXyMm2, -none.covXyMm2);
  assert.equal(both.covXyMm2, none.covXyMm2);
  // A flip is a sign on one axis; the variances are untouched by construction.
  assert.equal(flipY.covXxMm2, none.covXxMm2);
  assert.equal(flipY.covYyMm2, none.covYyMm2);
  assert.equal(both.covXxMm2, none.covXxMm2);

  // A swap exchanges which IMAGE axis feeds which laboratory axis, pitch
  // included: C_xx becomes p_y^2 * C_yy(px) and C_yy becomes p_x^2 * C_xx(px).
  const swapped = mapCovarianceToLab(MOMENTS, CALIBRATION, mapping({ swapXY: true, flipY: false }));
  const sx = 1e-3 * CALIBRATION.pixelPitchUmX;
  const sy = 1e-3 * CALIBRATION.pixelPitchUmY;
  assert.ok(Math.abs(swapped.covXxMm2 - MOMENTS.covYyPx2 * sy * sy) <= 1e-18);
  assert.ok(Math.abs(swapped.covYyMm2 - MOMENTS.covXxPx2 * sx * sx) <= 1e-18);
  assert.deepStrictEqual(labAxisSources(mapping({ swapXY: true })), { labX: "y", labY: "x" });
  assert.deepStrictEqual(labAxisSources(mapping({ swapXY: false })), { labX: "x", labY: "y" });

  // On an ISOTROPIC pitch a swap is a pure relabelling of the two variances.
  const square: ImageCalibration = { pixelPitchUmX: 3.45, pixelPitchUmY: 3.45 };
  const plain = mapCovarianceToLab(MOMENTS, square, mapping({ flipY: false }));
  const swappedSquare = mapCovarianceToLab(MOMENTS, square, mapping({ swapXY: true, flipY: false }));
  assert.ok(Math.abs(swappedSquare.covXxMm2 - plain.covYyMm2) <= 1e-18);
  assert.ok(Math.abs(swappedSquare.covYyMm2 - plain.covXxMm2) <= 1e-18);
});

test("P-2.2c FAIL-BEFORE: the order SP instead of PS is an O(1) structural error at a 3:1 pitch", () => {
  const axes = mapping({ swapXY: true, flipY: true });
  const correct = mapCovarianceToLab(MOMENTS, CALIBRATION, axes);
  const wrong = mapCovarianceSP(MOMENTS, CALIBRATION, axes);

  const ratioXx = wrong.covXx / correct.covXxMm2;
  const ratioYy = wrong.covYy / correct.covYyMm2;
  // The pitch ratio is 3:1, so each variance is off by its square, a factor 9.
  assert.ok(Math.abs(ratioXx - 9) < 1e-9, `C_xx ratio ${ratioXx}`);
  assert.ok(Math.abs(ratioYy - 1 / 9) < 1e-9, `C_yy ratio ${ratioYy}`);
  // Not a rounding difference: the widths differ by a factor of three.
  assert.ok(Math.sqrt(ratioXx) > 2.9);

  // Without a swap the two orders coincide - which is exactly why the error is
  // invisible until a camera is mounted rotated.
  const straight = mapping({ swapXY: false, flipY: true });
  const correctStraight = mapCovarianceToLab(MOMENTS, CALIBRATION, straight);
  const wrongStraight = mapCovarianceSP(MOMENTS, CALIBRATION, straight);
  assert.ok(Math.abs(wrongStraight.covXx - correctStraight.covXxMm2) <= 1e-20);
  assert.ok(Math.abs(wrongStraight.covXy - correctStraight.covXyMm2) <= 1e-20);
});

test("the resolution quantities of section 2.4 are three, not two", () => {
  // Laboratory-axis sigmas in pixels of the image axis that feeds them.
  const axes = mapping({ swapXY: false, flipY: true });
  const lab = mapCovarianceToLab(MOMENTS, CALIBRATION, axes);
  const { sigmaPxX, sigmaPxY } = labSigmaPixels(lab, CALIBRATION, axes);
  assert.ok(Math.abs((sigmaPxX as number) - Math.sqrt(121)) < 1e-9);
  assert.ok(Math.abs((sigmaPxY as number) - Math.sqrt(36)) < 1e-9);

  // A 45-degree line: both laboratory axes read 3 px while the minor axis is
  // half a pixel. sigma_x^2 = sigma_y^2 = (lambda_major + lambda_minor) / 2 and
  // C_xy = (lambda_major - lambda_minor) / 2 for a 45-degree ellipse.
  const lambdaMinor = 0.25;
  const lambdaMajor = 2 * 9 - lambdaMinor;
  const line: PixelMomentSummary = {
    centroidXPx: 10,
    centroidYPx: 10,
    covXxPx2: 9,
    covYyPx2: 9,
    covXyPx2: (lambdaMajor - lambdaMinor) / 2,
  };
  const square: ImageCalibration = { pixelPitchUmX: 5, pixelPitchUmY: 5 };
  const lineLab = mapCovarianceToLab(line, square, axes);
  const lineSigmas = labSigmaPixels(lineLab, square, axes);
  assert.ok(Math.abs((lineSigmas.sigmaPxX as number) - 3) < 1e-9);
  assert.ok(Math.abs((lineSigmas.sigmaPxY as number) - 3) < 1e-9);
  assert.ok(Math.abs((minorSigmaPixels(line) as number) - 0.5) < 1e-9);
});

test("reporting.mapMomentsToPhysical is untouched and answers a different question", () => {
  // The existing principal-axis mapping stays what it is: micrometres, major
  // and minor axes, an image-coordinate angle. Pinned here so a later change to
  // the caustic mapping cannot quietly drift into it.
  const physical = mapMomentsToPhysical(
    {
      valid: true,
      invalidReason: null,
      pixelCount: 100,
      finitePixelCount: 100,
      sumCounts: 1,
      absSumCounts: 1,
      centroidXPx: MOMENTS.centroidXPx,
      centroidYPx: MOMENTS.centroidYPx,
      covXxPx2: MOMENTS.covXxPx2,
      covYyPx2: MOMENTS.covYyPx2,
      covXyPx2: MOMENTS.covXyPx2,
      lambdaMajorPx2: null,
      lambdaMinorPx2: null,
      thetaRad: null,
      sigmaMajorPx: null,
      sigmaMinorPx: null,
      d4SigmaMajorPx: null,
      d4SigmaMinorPx: null,
      orientationContrastQ: null,
    },
    CALIBRATION,
  );
  assert.notEqual(physical, null);
  // Micrometres, and a MAJOR axis - not a signed laboratory C_xx.
  assert.ok((physical as { sigmaMajorUm: number }).sigmaMajorUm > 0);
  assert.ok(
    (physical as { sigmaMajorUm: number }).sigmaMajorUm >= (physical as { sigmaMinorUm: number }).sigmaMinorUm,
  );
});

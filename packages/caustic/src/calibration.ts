import { dmath, mulberry32, uniformOpen01 } from "../../core/src/index.ts";
import type { CampaignCalibration, UncertaintyDistribution } from "./contracts.ts";
import { normalStream } from "./lof.ts";

/**
 * Campaign calibration draws (Pack-1-Plan v6 §6.1).
 *
 * One generator per null model / ensemble, uniforms from `mulberry32-v1` via
 * `uniformOpen01`, normals from Box-Muller where BOTH normals of a pair are
 * consumed in the order (cos, sin). A parameter declared `fixed` — and
 * `unknown`, which is a status and not a distribution — consumes nothing.
 */

/** Parameter order of the joint covariance and of every draw (§6.1). */
export const CALIBRATION_PARAMETERS = ["pitchX", "pitchY", "wavelength", "zOrigin", "zScale"] as const;

export type CalibrationParameter = (typeof CALIBRATION_PARAMETERS)[number];

/** Families §6.1 admits per parameter. Anything else is a contract violation. */
const allowedFamilies: Record<CalibrationParameter, ReadonlySet<UncertaintyDistribution["kind"]>> = {
  pitchX: new Set(["fixed", "normal", "rectangular", "unknown"] as const),
  pitchY: new Set(["fixed", "normal", "rectangular", "unknown"] as const),
  wavelength: new Set(["fixed", "normal", "rectangular", "triangular", "unknown"] as const),
  // z-Origin may be negative, so no lognormal.
  zOrigin: new Set(["fixed", "normal", "rectangular", "unknown"] as const),
  // z-Scale is multiplicative and positive.
  zScale: new Set(["fixed", "normal", "lognormal", "unknown"] as const),
};

/** Relative tolerance for canonicalizing numerically negative eigenvalues (§6.1). */
export const COVARIANCE_PSD_TOLERANCE = 1e-12;

/** A `fixed` or `unknown` parameter contributes no draw. */
export function isInactive(distribution: UncertaintyDistribution): boolean {
  return distribution.kind === "fixed" || distribution.kind === "unknown";
}

export type DrawStream = {
  uniform(): number;
  normal(): number;
};

/**
 * Uniform and normal stream over one `mulberry32-v1` generator. The second
 * normal of a Box-Muller pair is cached and returned by the NEXT `normal()`
 * call, which is what "both are consumed, in this order" means (§6.1); the
 * consumption order is therefore fixed by the call order of the caller.
 */
export function createDrawStream(seed: number): DrawStream {
  const next = mulberry32(seed >>> 0);
  const normal = normalStream(next);
  return {
    uniform: () => uniformOpen01(next),
    normal,
  };
}

/**
 * One draw of a single distribution. `normal`, `rectangular` and `triangular`
 * return an ADDITIVE deviation around zero; `lognormal` returns a
 * mean-preserving MULTIPLICATIVE factor around one (§6.1).
 */
export function drawDistribution(distribution: UncertaintyDistribution, stream: DrawStream): number {
  switch (distribution.kind) {
    case "fixed":
    case "unknown":
      return 0;
    case "normal":
      return distribution.sigma * stream.normal();
    case "rectangular":
      return (2 * stream.uniform() - 1) * distribution.halfWidth;
    case "triangular": {
      // Inverse CDF of the symmetric triangular distribution on [-h, h].
      const u = stream.uniform();
      const h = distribution.halfWidth;
      return u < 0.5 ? -h + h * dmath.sqrt(2 * u) : h - h * dmath.sqrt(2 * (1 - u));
    }
    case "lognormal": {
      const sigmaLog = distribution.sigmaLog;
      return dmath.exp(sigmaLog * stream.normal() - (sigmaLog * sigmaLog) / 2);
    }
    default: {
      const unsupported: never = distribution;
      throw new RangeError(`unsupported uncertainty family ${String((unsupported as { kind: string }).kind)}`);
    }
  }
}

export type SymmetricEigen = { values: number[]; vectors: number[][] };

/** Jacobi sweeps before the rotation loop gives up (n <= 5 needs a handful). */
const JACOBI_MAX_SWEEPS = 50;

/**
 * Eigen decomposition of a symmetric matrix by cyclic Jacobi rotations (F-7).
 *
 * Deterministic: the sweep order is fixed (p ascending, q ascending) and the
 * rotation is the standard symmetric Schur form, so the same matrix always
 * produces the same factor. `vectors[i][j]` is component i of eigenvector j.
 */
export function symmetricEigen(matrix: readonly (readonly number[])[]): SymmetricEigen {
  const size = matrix.length;
  const a = matrix.map((row) => row.slice());
  const v: number[][] = Array.from({ length: size }, (_unused, row) =>
    Array.from({ length: size }, (_ignored, column) => (row === column ? 1 : 0)),
  );
  for (let sweep = 0; sweep < JACOBI_MAX_SWEEPS; sweep += 1) {
    let off = 0;
    for (let p = 0; p < size; p += 1) {
      for (let q = p + 1; q < size; q += 1) off += a[p][q] * a[p][q];
    }
    if (off <= Number.EPSILON * Number.EPSILON) break;
    for (let p = 0; p < size - 1; p += 1) {
      for (let q = p + 1; q < size; q += 1) {
        const apq = a[p][q];
        if (apq === 0) continue;
        const theta = (a[q][q] - a[p][p]) / (2 * apq);
        const t =
          (theta >= 0 ? 1 : -1) / (Math.abs(theta) + dmath.sqrt(theta * theta + 1));
        const c = 1 / dmath.sqrt(t * t + 1);
        const sn = t * c;
        for (let k = 0; k < size; k += 1) {
          const akp = a[k][p];
          const akq = a[k][q];
          a[k][p] = c * akp - sn * akq;
          a[k][q] = sn * akp + c * akq;
        }
        for (let k = 0; k < size; k += 1) {
          const apk = a[p][k];
          const aqk = a[q][k];
          a[p][k] = c * apk - sn * aqk;
          a[q][k] = sn * apk + c * aqk;
        }
        for (let k = 0; k < size; k += 1) {
          const vkp = v[k][p];
          const vkq = v[k][q];
          v[k][p] = c * vkp - sn * vkq;
          v[k][q] = sn * vkp + c * vkq;
        }
      }
    }
  }
  return { values: Array.from({ length: size }, (_unused, index) => a[index][index]), vectors: v };
}

/**
 * Square-root factor L = V sqrt(Lambda) of a declared campaign covariance
 * (F-7), so that x = mu + L z carries exactly that covariance.
 *
 * A Cholesky pivot test is NOT equivalent to the eigenvalue tolerance the plan
 * prescribes: for [[0, 1], [1, 1]] the pivot path silently drops the cross term
 * and accepts a matrix whose smallest eigenvalue is (1 - sqrt 5) / 2, while it
 * rejects [[1e-14, 1e-7], [1e-7, 1 - 1e-5]], whose smallest eigenvalue is about
 * -1e-19 and therefore inside the tolerance. The eigen route decides both
 * correctly and reproduces the cross covariance of a rank-deficient matrix.
 */
export function psdSquareRootFactor(matrix: readonly (readonly number[])[]): number[][] {
  const size = matrix.length;
  if (size === 0) return [];
  for (const row of matrix) {
    if (row.length !== size) throw new RangeError("campaign covariance must be square");
  }
  let trace = 0;
  for (let index = 0; index < size; index += 1) trace += matrix[index][index];
  const scale = Math.max(Math.abs(trace), Number.MIN_VALUE);
  for (let row = 0; row < size; row += 1) {
    for (let column = row + 1; column < size; column += 1) {
      const difference = Math.abs(matrix[row][column] - matrix[column][row]);
      const reference = Math.max(Math.abs(matrix[row][column]), Math.abs(matrix[column][row]), scale);
      if (difference > COVARIANCE_PSD_TOLERANCE * reference) {
        throw new RangeError("campaign covariance must be symmetric");
      }
    }
  }

  const { values, vectors } = symmetricEigen(matrix);
  const tolerance = COVARIANCE_PSD_TOLERANCE * scale;
  const roots = values.map((value) => {
    if (value < -tolerance) throw new RangeError("calibration-covariance-not-psd");
    return value > 0 ? dmath.sqrt(value) : 0;
  });
  return Array.from({ length: size }, (_unused, row) =>
    Array.from({ length: size }, (_ignored, column) => vectors[row][column] * roots[column]),
  );
}

/** Nominal quantities a calibration draw perturbs. */
export type CalibrationNominal = {
  wavelengthUm: number;
  /** Pixel pitch of the campaign in um; required when a pitch family is active. */
  pitchUmX?: number;
  pitchUmY?: number;
};

export type CalibrationDraw = {
  /** Multiplies every laboratory length on x, so s_x scales with its square. */
  pitchScaleX: number;
  pitchScaleY: number;
  /** Drawn wavelength in um. */
  wavelengthUm: number;
  /** Measurement coordinate map z -> zScale * z + zOffsetMm. */
  zScale: number;
  zOffsetMm: number;
};

export type CalibrationSampler = {
  /** Consumes the stream in the order of `CALIBRATION_PARAMETERS`. */
  draw(stream: DrawStream): CalibrationDraw;
  /** Parameters that carry a quantified distribution. */
  quantified: CalibrationParameter[];
  /** Parameters declared `unknown` (§6.2 delta D-07). */
  unquantified: CalibrationParameter[];
  /** True when a joint covariance drives the active parameters. */
  correlated: boolean;
};

/**
 * Validate the declared families and build the sampler (§6.1).
 *
 * With a joint covariance the active parameters are drawn as x = mu + L z with
 * one normal per active parameter, in the canonical order; the covariance then
 * defines their spread, so every active parameter must be declared `normal`.
 * Without a covariance each parameter is drawn from its own family, and the
 * inactive ones consume nothing.
 */
export function createCalibrationSampler(
  calibration: CampaignCalibration,
  nominal: CalibrationNominal,
): CalibrationSampler {
  const quantified: CalibrationParameter[] = [];
  const unquantified: CalibrationParameter[] = [];
  for (const parameter of CALIBRATION_PARAMETERS) {
    const distribution = calibration[parameter];
    if (!allowedFamilies[parameter].has(distribution.kind)) {
      throw new RangeError(`${parameter} does not admit the ${distribution.kind} family`);
    }
    if (distribution.kind === "unknown") unquantified.push(parameter);
    else if (distribution.kind !== "fixed") quantified.push(parameter);
  }
  const active = CALIBRATION_PARAMETERS.filter((parameter) => !isInactive(calibration[parameter]));
  for (const parameter of active) {
    if (parameter === "pitchX" && !(nominal.pitchUmX !== undefined && nominal.pitchUmX > 0)) {
      throw new RangeError("an active pitchX distribution needs the nominal pitch in um");
    }
    if (parameter === "pitchY" && !(nominal.pitchUmY !== undefined && nominal.pitchUmY > 0)) {
      throw new RangeError("an active pitchY distribution needs the nominal pitch in um");
    }
  }

  const correlated = calibration.covariance !== undefined && active.length > 0;
  let factor: number[][] | null = null;
  if (correlated) {
    const declared = calibration.covariance as number[][];
    if (declared.length !== CALIBRATION_PARAMETERS.length) {
      throw new RangeError("campaign covariance must cover all five calibration parameters");
    }
    for (const parameter of active) {
      if (calibration[parameter].kind !== "normal") {
        throw new RangeError(`a declared campaign covariance needs a normal family for ${parameter}`);
      }
    }
    const indices = active.map((parameter) => CALIBRATION_PARAMETERS.indexOf(parameter));
    const submatrix = indices.map((row) => indices.map((column) => declared[row][column]));
    factor = psdSquareRootFactor(submatrix);
  }

  const draw = (stream: DrawStream): CalibrationDraw => {
    const deltas: Record<CalibrationParameter, number> = {
      pitchX: 0,
      pitchY: 0,
      wavelength: 0,
      zOrigin: 0,
      zScale: 0,
    };
    if (factor) {
      const normals = active.map(() => stream.normal());
      active.forEach((parameter, row) => {
        let value = 0;
        // F-7: the eigen factor is a full matrix, not lower triangular.
        for (let column = 0; column < normals.length; column += 1) {
          value += (factor as number[][])[row][column] * normals[column];
        }
        deltas[parameter] = value;
      });
    } else {
      for (const parameter of CALIBRATION_PARAMETERS) {
        const distribution = calibration[parameter];
        if (isInactive(distribution)) continue;
        deltas[parameter] = drawDistribution(distribution, stream);
      }
    }

    const pitchX = calibration.pitchX;
    const pitchY = calibration.pitchY;
    const zScaleDistribution = calibration.zScale;
    return {
      // A pitch tolerance is declared in um around the nominal pitch, so it
      // enters as the length scale (1 + delta / pitch); s scales with its
      // square.
      pitchScaleX: isInactive(pitchX) ? 1 : 1 + deltas.pitchX / (nominal.pitchUmX as number),
      pitchScaleY: isInactive(pitchY) ? 1 : 1 + deltas.pitchY / (nominal.pitchUmY as number),
      wavelengthUm: nominal.wavelengthUm + deltas.wavelength,
      // A lognormal z-scale IS the factor; the additive families deviate around
      // one, because the parameter is a dimensionless multiplier (§6.1).
      zScale: zScaleDistribution.kind === "lognormal" ? deltas.zScale : 1 + deltas.zScale,
      zOffsetMm: deltas.zOrigin,
    };
  };

  return { draw, quantified, unquantified, correlated };
}

/**
 * Calibration draw gate (§6.1, M-02): requires finite, strictly positive
 * wavelength, pitch scales (both axes), and z scale, plus finite z offset.
 * A non-positive calibration draw is invalid and must not enter the fit or
 * clamp M^2 to unity.
 */
export function isCalibrationDrawUsable(draw: CalibrationDraw): boolean {
  return (
    Number.isFinite(draw.wavelengthUm) &&
    draw.wavelengthUm > 0 &&
    Number.isFinite(draw.pitchScaleX) &&
    draw.pitchScaleX > 0 &&
    Number.isFinite(draw.pitchScaleY) &&
    draw.pitchScaleY > 0 &&
    Number.isFinite(draw.zScale) &&
    draw.zScale > 0 &&
    Number.isFinite(draw.zOffsetMm)
  );
}

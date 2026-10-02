import assert from "node:assert/strict";
import test from "node:test";
import { umToMm } from "../../packages/core/src/index.ts";
import type { CausticAxisFit, CausticCampaignFit, MeasuredSourceEnsemble } from "../../packages/caustic/src/contracts.ts";
import { bytesToBase64, ensembleCalibrationDigestOf, ensembleDigestOf } from "../../packages/caustic/src/ensemble.ts";
import {
  RECOVERY_PIVOT_RELATIVE_TOLERANCE,
  buildGeometrySpec,
  lowerCholeskyFactor,
  recoverSourceEnsemble,
} from "../../packages/caustic/src/recovery-ensemble.ts";
import type { RecoveryConditioningAxis, TrainApertureCheck } from "../../packages/caustic/src/deembed.ts";
import {
  RECOVERY_RANK_ERROR_SHIFT_SIGMA,
  buildEnsembleConditioning,
  buildRecoveryBandsProduct,
  computeStabilizedQuantityInterval,
  outerSurvivorEdges,
  type BuildConditioningInput,
} from "../../packages/caustic/src/recovery-conditioning.ts";
import {
  MEASURED_GENERATION_RECIPE_V2,
  type AssessRecoveryAxisModelFn,
  type RecoveryQuantityInterval,
  type SourceRecoveryModelEvidence,
  type SourceRecoverySampling,
} from "../../packages/caustic/src/recovery-contracts.ts";
import {
  measurementTrainFingerprint,
  type MeasurementTrain,
  type MeasurementTrainOptic,
} from "../../packages/caustic/src/train.ts";
import { composeMatrices, freeSpaceMatrix, thinLensMatrix, type AbcdMatrix } from "../../packages/optics/src/matrix.ts";
import { qAtZ, transformQ, waistFromQ } from "../../packages/optics/src/gaussian.ts";
import { ARCHIVE_CALIBRATION } from "./recovery-evidence-fixture.ts";

// Stage 3 / Lane U: the three promises the mathematical-physical review left
// to be recomputed - the indefinite covariance (HIGH 3), the release bands
// computed from survivors alone (MEDIUM 5) and the misnamed `rankError`
// (LOW 10).
//
// No presence check and no source-text check: every claim runs against the
// REAL function and is nailed down by a number whose value is derived here
// independently. Every tolerance is named and justified.

/**
 * The two extra fields the band construction writes onto its own edges.
 * The contract `RecoveryQuantityInterval` does not know them yet, so what
 * stands here is the caller's view, not a second contract.
 */
type ConditionalBandView = {
  rejectedFraction?: number;
  outerEdgesIdentified?: boolean;
};

// ---------------------------------------------------------------------------
// Pure tools
// ---------------------------------------------------------------------------

/** Fixed, evenly spaced values: the order-statistic oracle is then exact. */
function ramp(count: number, from: number, to: number): number[] {
  return Array.from({ length: count }, (_unused, index) => from + ((to - from) * index) / (count - 1));
}

/**
 * Independent oracle for `L L^T`, spelled out inside the test instead of taken
 * from the module: the reconstruction is precisely what is under examination.
 */
function reconstructedCovariance(factor: readonly (readonly number[])[]): number[][] {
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
 * Budget one entry is allowed: the relative budget of its OWN declared
 * magnitude. In double precision a sum of a few products carries some 1e-16 of
 * relative uncertainty; 1e-12 leaves four decades of air and still sits orders
 * of magnitude below any physically meaningful effect (the silent repair would
 * have been a factor of 3).
 */
function budgetOf(declaredEntry: number): number {
  return RECOVERY_PIVOT_RELATIVE_TOLERANCE * Math.abs(declaredEntry);
}

// ---------------------------------------------------------------------------
// PSD finding: an indefinite covariance is refused, not silently repaired
// ---------------------------------------------------------------------------

test("PSD: indefinite covariance from the finding is rejected with named reason instead of being silently quadrupled", () => {
  // Exactly the numbers of the finding.
  const indefinite: number[][] = [
    [1, 2e-8],
    [2e-8, 1e-16],
  ];
  const determinant = indefinite[0][0] * indefinite[1][1] - indefinite[0][1] * indefinite[1][0];
  assert.ok(determinant < 0, `the covariance of the finding is indefinite, determinant ${determinant}`);
  assert.ok(
    Math.abs(determinant - -3.0000000000000004e-16) <= 1e-30,
    `determinant ${determinant} does not reproduce the finding's -3.0000000000000004e-16`,
  );

  // The old factorization L = [[1, 0], [2e-8, 0]] would have quadrupled the
  // declared variance 1e-16 to 4e-16. Now there is no factor at all.
  assert.equal(lowerCholeskyFactor(indefinite, 0), null);

  // The same case through the public entry point: no silent success either.
  const covarianceMm2 = [
    [1, 2e-8, 0],
    [2e-8, 1e-16, 0],
    [0, 0, 0],
  ];
  const result = buildGeometrySpec(
    buildTrain({
      uncertainty: {
        sourceToEntry: { kind: "normal", sigma: 1 },
        entryZ: { kind: "normal", sigma: 1e-8 },
        focalLength: { kind: "fixed" },
      },
    }),
    jointNormalSampling(covarianceMm2),
  );
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.deepEqual(result.reasons, ["geometry-dependence-unknown"]);
    assert.equal(result.errors.length, 1);
    assert.ok(
      result.errors[0].includes("not positive semi-definite"),
      `the refusal must name indefiniteness, got: ${result.errors[0]}`,
    );
  }
});

// ---------------------------------------------------------------------------
// Reconstruction: L L^T reproduces the declared covariance
// ---------------------------------------------------------------------------

test("PSD: L L^T reproduces declared covariance within named relative budget", () => {
  const sigmaL = 0.001386778794;
  const sigmaE = 1e-7;
  const rho = 0.6;
  const declared: number[][] = [
    [sigmaL * sigmaL, rho * sigmaL * sigmaE],
    [rho * sigmaL * sigmaE, sigmaE * sigmaE],
  ];

  const factor = lowerCholeskyFactor(declared, 0);
  assert.ok(factor !== null, "a strictly positive definite declaration must factorize");
  if (factor === null) return;

  // rho < 1: the second pivot is strictly positive, so there is no rank loss.
  assert.ok(factor[1][1] > 0, `second pivot ${factor[1][1]} must be positive for rho = 0.6`);
  const reconstructed = reconstructedCovariance(factor);
  for (let row = 0; row < 2; row += 1) {
    for (let column = 0; column < 2; column += 1) {
      const budget = budgetOf(declared[row][column]);
      assert.ok(
        Math.abs(reconstructed[row][column] - declared[row][column]) <= budget,
        `entry (${row},${column}): reconstructed ${reconstructed[row][column]} vs declared ${declared[row][column]}, budget ${budget}`,
      );
    }
  }
  // The cross term is not zero, so the reproduction covers it as well.
  assert.ok(
    Math.abs(reconstructed[0][1] - declared[0][1]) <= budgetOf(declared[0][1]),
    `cross term ${reconstructed[0][1]} vs declared ${declared[0][1]}`,
  );
});

// ---------------------------------------------------------------------------
// Strongly differing scales
// ---------------------------------------------------------------------------

test("PSD: strongly differing scales - valid declaration is reproduced exactly, indefinite twin fails", () => {
  // A factor of 1e16 between the diagonal entries. An ABSOLUTE pivot tolerance
  // taken from the largest diagonal (1e-12 * 1) would have swallowed the small
  // pivot and silently quadrupled 1e-16 to 4e-16.
  const valid: number[][] = [
    [1, 0],
    [0, 1e-16],
  ];
  const factor = lowerCholeskyFactor(valid, 0);
  assert.ok(factor !== null, "a diagonal declaration is positive definite at every scale");
  if (factor === null) return;
  assert.equal(factor[0][0], 1);
  assert.equal(factor[1][0], 0);
  assert.ok(Math.abs(factor[1][1] - 1e-8) <= 1e-24, `small pivot ${factor[1][1]} must be 1e-8`);

  const reconstructed = reconstructedCovariance(factor);
  assert.ok(
    Math.abs(reconstructed[1][1] - 1e-16) <= budgetOf(1e-16),
    `declared 1e-16 must be reproduced, reconstructed ${reconstructed[1][1]}`,
  );
  assert.ok(
    Math.abs(reconstructed[1][1] - 4e-16) > budgetOf(1e-16),
    `the old silent repair 4e-16 is excluded, reconstructed ${reconstructed[1][1]}`,
  );

  // And the indefinite twin at the same pair of scales fails.
  assert.equal(
    lowerCholeskyFactor(
      [
        [1, 2e-8],
        [2e-8, 1e-16],
      ],
      0,
    ),
    null,
  );
});

// ---------------------------------------------------------------------------
// Survivor bands
// ---------------------------------------------------------------------------

test("survivors: a point-like survivor band releases no source because no outer quantile is identified", () => {
  // The case of the finding: 2048 draws, 1024 survivors at w0 = 1, 1024 rejected.
  const point = computeStabilizedQuantityInterval(
    new Array(1024).fill(1),
    1,
    "w0x",
    RECOVERY_RANK_ERROR_SHIFT_SIGMA,
    1024,
  );
  // The number of the finding is not hidden away: the band is a point ...
  assert.equal(point.q025, 1);
  assert.equal(point.q975, 1);
  // ... and for exactly that reason says nothing about the population.
  assert.equal(point.rejectedFraction, 0.5);
  assert.equal(point.outerEdgesIdentified, false);

  // A run without losses marks that same edge as identified.
  const lossless = computeStabilizedQuantityInterval(
    new Array(1024).fill(1),
    1,
    "w0x",
    RECOVERY_RANK_ERROR_SHIFT_SIGMA,
    0,
  );
  assert.equal(lossless.outerEdgesIdentified, true);

  // Why no edge exists: the complete sample of 2048 draws stabilizes its outer
  // edges at ranks 38 and 2011; with 1024 rejections they sit at survivor
  // ranks 38 - 1024 and 2011 of 1024 survivors - both outside the sample.
  const halfEdges = outerSurvivorEdges(2048, 1024);
  assert.equal(halfEdges.lower.survivorRank, 38 - 1024);
  assert.equal(halfEdges.upper.survivorRank, 2011);
  assert.equal(halfEdges.identified, false);

  // The reviewer's note recomputed: 102 missing draws out of 2048 are TOO MANY
  // as well. Under the full-sample rank rule the boundary is 37 rejections, so
  // 41 of 2048 - which still bracketed a censored level under the former
  // rule - no longer identifies an outer edge either; 37 still does.
  assert.equal(outerSurvivorEdges(2048, 102).identified, false);
  assert.equal(outerSurvivorEdges(2048, 41).identified, false);
  assert.equal(outerSurvivorEdges(2048, 37).identified, true);

  // The condition "< 50 %" no longer decides on its own: at exactly half the
  // stage stays a footnote, and the adoption fails all the same.
  const quiet = quietBands();
  const open = buildEnsembleConditioning(conditioningInput({ combinedBands: quiet, trainBands: quiet }));
  assert.equal(open.adoptableAsSource, true);

  const half = buildEnsembleConditioning(
    conditioningInput({ combinedBands: quiet, trainBands: quiet, validCount: 1024, nDraws: 2048 }),
  );
  assert.equal(half.stage, "footnote");
  assert.equal(half.adoptableAsSource, false);
  assert.equal(half.uncertaintyStatus, "review");
  assert.ok(
    half.messages.some((message) => message.includes("NOT identified")),
    `the conditioning must name the unidentified edges: ${half.messages.join(" | ")}`,
  );
});

test("survivors: 48 of 2048 rejected widen the bounds one-sidedly instead of concealing them", () => {
  const survivors = ramp(2000, 0, 1);
  const censored = computeStabilizedQuantityInterval(survivors, 0.5, "w0x", RECOVERY_RANK_ERROR_SHIFT_SIGMA, 48);
  const plain = computeStabilizedQuantityInterval(survivors, 0.5, "w0x", RECOVERY_RANK_ERROR_SHIFT_SIGMA, 0);

  // The complete sample of 2048 draws stabilizes its outer edges at ranks 38
  // and 2011. After 48 rejections they sit at survivor ranks 38 - 48 = -10 and
  // 2011 of 2000: the sample does not reach either, so the edges are the
  // survivor minimum and maximum, reported and NOT released.
  assert.equal(censored.outerEdgesIdentified, false);
  assert.equal(censored.rejectedFraction, 48 / 2048);
  const edges = outerSurvivorEdges(2048, 48);
  assert.equal(edges.lower.survivorRank, -10);
  assert.equal(edges.upper.survivorRank, 2011);

  // The rejected mass sits at the edges: the band may only grow wider, never
  // narrower.
  assert.ok(censored.q025 <= plain.q025, `q025 ${censored.q025} vs ${plain.q025}`);
  assert.ok(censored.q975 >= plain.q975, `q975 ${censored.q975} vs ${plain.q975}`);
  assert.equal(censored.q025, 0);
  assert.equal(censored.q975, 1);
  // Without the censoring it would be 35/1999 and 1963/1999 respectively.
  assert.ok(Math.abs(plain.q025 - 35 / 1999) <= 1e-12, `plain q025 ${plain.q025}`);
  assert.ok(Math.abs(plain.q975 - 1963 / 1999) <= 1e-12, `plain q975 ${plain.q975}`);
});

test("survivors: 37 of 2048 rejected stay identified and widen the edges to survivor ranks 1 and 2011", () => {
  // The last identified count: survivor ranks 38 - 37 = 1 and 2011 of 2011.
  // On the ramp 0 ... 1 over 2011 survivors that is value 0 and value 1 - the
  // survivor extremes, but here as IDENTIFIED edges that enclose the complete
  // sample's stabilized band whatever the 37 rejected draws were.
  const survivors = ramp(2011, 0, 1);
  const widened = computeStabilizedQuantityInterval(survivors, 0.5, "w0x", RECOVERY_RANK_ERROR_SHIFT_SIGMA, 37);
  const plain = computeStabilizedQuantityInterval(survivors, 0.5, "w0x", RECOVERY_RANK_ERROR_SHIFT_SIGMA, 0);
  assert.equal(widened.outerEdgesIdentified, true);
  assert.equal(widened.q025, 0);
  assert.equal(widened.q975, 1);
  // The survivors' own stabilization would quote ranks 37 and 1975, the former
  // censored-level rule ranks 7 and 2005 (6/2010 and 2004/2010): both are
  // strictly narrower than the band that is released now.
  assert.ok(Math.abs(plain.q025 - 36 / 2010) <= 1e-12, `plain q025 ${plain.q025}`);
  assert.ok(Math.abs(plain.q975 - 1974 / 2010) <= 1e-12, `plain q975 ${plain.q975}`);
  assert.ok(widened.q025 < 6 / 2010 && widened.q975 > 2004 / 2010, `widened ${widened.q025} / ${widened.q975}`);

  // And the release stays open: a quiet stage, 37 rejections, adoptable.
  const quiet = quietBands();
  const released = buildEnsembleConditioning(
    conditioningInput({ combinedBands: quiet, trainBands: quiet, validCount: 2011, nDraws: 2048 }),
  );
  assert.equal(released.stage, "footnote");
  assert.equal(released.adoptableAsSource, true);
});

// ---------------------------------------------------------------------------
// rankError
// ---------------------------------------------------------------------------

test("rankError: reports physical rank stabilization shift, not half bandwidth", () => {
  const values = ramp(2048, 0, 1);
  const interval = computeStabilizedQuantityInterval(values, 0.5, "w0x");

  // Derived by hand, not copied out of the implementation:
  // level 0.025: ceil(51.2) = 52, rank scatter sqrt(2048 * 0.025 * 0.975) = 7.06541,
  // two of those = 14.13083; 52 - 14.13083 = 37.869 -> rank 38 -> value 37/2047.
  // The unshifted order statistic of the same level is rank 52 -> 51/2047.
  // The difference is exactly 14 ranks out of 2047, that is 0.0068393.
  assert.ok(Math.abs(interval.q025 - 37 / 2047) <= 1e-12, `q025 ${interval.q025}`);
  const expectedShift = 14 / 2047;
  // Tolerance 1e-12: both order statistics are quotients of two integers in
  // double precision, so their distance carries at most some 1e-17 of rounding
  // error. The budget sits five decades above that noise floor and still
  // almost ten decades below the claimed effect of 6.8e-3 - nothing it accepts
  // can be rounding noise.
  const rankError = interval.rankError;
  assert.equal(typeof rankError, "number", "the interval has to report a rank error at all");
  assert.ok(
    Math.abs((rankError ?? Number.NaN) - expectedShift) <= 1e-12,
    `rankError ${rankError} must be the physical shift ${expectedShift}`,
  );
  assert.ok(Math.abs((interval.rankShiftLower ?? Number.NaN) - expectedShift) <= 1e-12);
  assert.ok(Math.abs((interval.rankShiftUpper ?? Number.NaN) - expectedShift) <= 1e-12);

  // The old recipe abs(q975 - q025) / 2 would have reported about 0.48 here -
  // a different statement, not a rounding difference.
  const halfBandWidth = (interval.q975 - interval.q025) / 2;
  assert.ok(halfBandWidth > 0.4, `half bandwidth ${halfBandWidth}`);
  assert.ok(
    Math.abs(halfBandWidth - (rankError ?? Number.NaN)) > 0.4,
    `the old recipe would have reported ${halfBandWidth}`,
  );
});

// ---------------------------------------------------------------------------
// Fixtures of the full back calculation
// ---------------------------------------------------------------------------

const LAMBDA_UM = 1.064;
const SOURCE_W0_MM = 1;
const SOURCE_TO_ENTRY_MM = 250;
const FOCAL_MM = 25;
const ENTRY_Z_MM = 0;

const thinOptic: MeasurementTrainOptic = { kind: "thin-lens", focalLengthMm: FOCAL_MM };

type Sigma = [number, number, number];
type CalibrationTuple = { wavelengthUm: number; zScale: number; zOffsetMm: number };
type MeasuredTuple = { w0xMm: number; w0yMm: number; z0xMm: number; z0yMm: number; m2x: number; m2y: number };

function mapSigma(sigma: Sigma, matrix: AbcdMatrix): Sigma {
  const [s11, s22, s12] = sigma;
  const { a, b, c, d } = matrix;
  return [
    a * a * s11 + 2 * a * b * s12 + b * b * s22,
    c * c * s11 + 2 * c * d * s12 + d * d * s22,
    a * c * s11 + (a * d + b * c) * s12 + b * d * s22,
  ];
}

function chainMatrix(sourceToEntryMm: number, focalLengthMm: number, gapMm: number): AbcdMatrix {
  return composeMatrices([freeSpaceMatrix(sourceToEntryMm), thinLensMatrix(focalLengthMm), freeSpaceMatrix(gapMm)]);
}

function sourceSigmaOf(w0Mm: number, m2: number, wavelengthUm: number): Sigma {
  const lambdaEffMm = m2 * umToMm(wavelengthUm);
  return [(w0Mm * w0Mm) / 4, Math.pow(lambdaEffMm / (2 * Math.PI * w0Mm), 2), 0];
}

/** Nominal measurement of the plan's worked example: 1 mm source waist radius, M^2 = 1, f = 25 mm. */
function nominalScenario(): { zRefMm: number; sigmaRef: Sigma } {
  const sourceQ = qAtZ(0, SOURCE_W0_MM, LAMBDA_UM, 1);
  const measured = waistFromQ(transformQ(sourceQ, chainMatrix(SOURCE_TO_ENTRY_MM, FOCAL_MM, 0)), LAMBDA_UM, 1);
  const zRefMm = ENTRY_Z_MM + measured.waistOffsetMm;
  const sigmaRef = mapSigma(
    sourceSigmaOf(SOURCE_W0_MM, 1, LAMBDA_UM),
    chainMatrix(SOURCE_TO_ENTRY_MM, FOCAL_MM, zRefMm - ENTRY_Z_MM),
  );
  return { zRefMm, sigmaRef };
}

/** Forward mapping of ONE axis: a known source -> the measured tuple. */
function forwardAxis(cal: CalibrationTuple, zRefMm: number): { w0Mm: number; z0Mm: number } {
  const gapMm = cal.zScale * (zRefMm - ENTRY_Z_MM);
  const qSource = qAtZ(0, SOURCE_W0_MM, cal.wavelengthUm, 1);
  const qRef = transformQ(qSource, chainMatrix(SOURCE_TO_ENTRY_MM, FOCAL_MM, gapMm));
  const waist = waistFromQ(qRef, cal.wavelengthUm, 1);
  return { w0Mm: waist.waistRadiusMm, z0Mm: cal.zScale * zRefMm + cal.zOffsetMm + waist.waistOffsetMm };
}

function encodeColumn(values: readonly number[]): string {
  const bytes = new Uint8Array(values.length * 8);
  const view = new DataView(bytes.buffer);
  values.forEach((value, index) => view.setFloat64(index * 8, value, true));
  return bytesToBase64(bytes);
}

function buildMeasuredEnsemble(fixture: {
  tuples: MeasuredTuple[];
  calibration: CalibrationTuple[];
  flags: number[];
  nDraws: number;
}): MeasuredSourceEnsemble {
  const count = fixture.tuples.length;
  const column = (pick: (tuple: MeasuredTuple) => number): string => encodeColumn(fixture.tuples.map(pick));
  let boundaryCountX = 0;
  let boundaryCountY = 0;
  for (const flag of fixture.flags) {
    if ((flag & 1) !== 0) boundaryCountX += 1;
    if ((flag & 2) !== 0) boundaryCountY += 1;
  }
  const interval = (pick: (tuple: MeasuredTuple) => number) => {
    const sorted = fixture.tuples.map(pick).sort((left, right) => left - right);
    const at = (p: number): number => sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1))];
    return { q16: at(0.16), q84: at(0.84), q025: at(0.025), q975: at(0.975), oneSided: false, rankError: 0 };
  };
  const ensemble: MeasuredSourceEnsemble = {
    schemaVersion: "2",
    nDraws: fixture.nDraws,
    validCount: count,
    boundaryCountX,
    boundaryCountY,
    invalidCount: fixture.nDraws - count,
    tuples: {
      encoding: "f64le-base64",
      count,
      w0xMm: column((tuple) => tuple.w0xMm),
      w0yMm: column((tuple) => tuple.w0yMm),
      z0xMm: column((tuple) => tuple.z0xMm),
      z0yMm: column((tuple) => tuple.z0yMm),
      m2x: column((tuple) => tuple.m2x),
      m2y: column((tuple) => tuple.m2y),
      wavelengthUm: encodeColumn(fixture.calibration.map((cal) => cal.wavelengthUm)),
      zScale: encodeColumn(fixture.calibration.map((cal) => cal.zScale)),
      zOffsetMm: encodeColumn(fixture.calibration.map((cal) => cal.zOffsetMm)),
      flags: bytesToBase64(Uint8Array.from(fixture.flags)),
    },
    intervals: {
      w0x: interval((tuple) => tuple.w0xMm),
      w0y: interval((tuple) => tuple.w0yMm),
      z0x: interval((tuple) => tuple.z0xMm),
      z0y: interval((tuple) => tuple.z0yMm),
      m2x: interval((tuple) => tuple.m2x),
      m2y: interval((tuple) => tuple.m2y),
    },
    uncertaintyStatus: "review",
    reasons: [],
    sources: { quantified: ["wavelength", "zScale"], unquantified: [] },
    prng: { name: "mulberry32-v1", seed: 1 },
    digest: "",
  };
  ensemble.digest = ensembleDigestOf(ensemble);
  ensemble.calibrationDigest = ensembleCalibrationDigestOf(ensemble);
  Object.assign(ensemble, { generationRecipe: MEASURED_GENERATION_RECIPE_V2 });
  return ensemble;
}

function axisFit(input: { w0Mm: number; z0Mm: number; wavelengthUm: number; axis: "x" | "y" }): CausticAxisFit {
  const theta = umToMm(input.wavelengthUm) / (Math.PI * input.w0Mm);
  return {
    axis: input.axis,
    a: theta * theta,
    b: 0,
    c: input.w0Mm * input.w0Mm,
    z0Mm: input.z0Mm,
    w0Mm: input.w0Mm,
    thetaRad: theta,
    zRMm: input.w0Mm / theta,
    m2: 1,
    m2CanonicalizedNominal: false,
    scaling: { zcMm: 0, zsMm: 1 },
    kappaR: 1,
    rank: 3,
    lackOfFit: null,
    gates: {
      nGroups: 12,
      nNear: 6,
      nFar: 6,
      nBefore: 6,
      nAfter: 6,
      rankOk: true,
      conditionOk: true,
      physicalOk: true,
      lofOk: null,
      planesOk: true,
    },
    fitStatus: "ready",
    reasons: [],
  };
}

function buildFit(input: { measuredW0Mm: number; zRefMm: number; sigmaRef: Sigma }): CausticCampaignFit {
  return {
    schemaVersion: "1",
    x: axisFit({ w0Mm: input.measuredW0Mm, z0Mm: input.zRefMm, wavelengthUm: LAMBDA_UM, axis: "x" }),
    y: axisFit({ w0Mm: input.measuredW0Mm, z0Mm: input.zRefMm, wavelengthUm: LAMBDA_UM, axis: "y" }),
    xyDiagnostic: null,
    sigmaAtRef: { x: input.sigmaRef, y: input.sigmaRef },
    includedGroupIds: [],
    excludedGroups: [],
    campaignPlaneStatus: "usable",
    source: "intrinsic",
    wavelengthUm: LAMBDA_UM,
    zRefMm: input.zRefMm,
    campaignFingerprint: "covariance-bands-campaign",
    fingerprint: "covariance-bands-fit",
    warnings: [],
  };
}

function buildTrain(input: { zRefMm?: number; uncertainty?: MeasurementTrain["uncertainty"] } = {}): MeasurementTrain {
  const train: MeasurementTrain = {
    schemaVersion: "1",
    wavelengthUm: LAMBDA_UM,
    campaignZRefMm: input.zRefMm ?? 0,
    optic: thinOptic,
    sourceToEntryMm: SOURCE_TO_ENTRY_MM,
    entryZmm: ENTRY_Z_MM,
    uncertainty: input.uncertainty ?? {
      sourceToEntry: { kind: "fixed" },
      entryZ: { kind: "fixed" },
      focalLength: { kind: "fixed" },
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

const independentSampling: SourceRecoverySampling = {
  schemaVersion: "1",
  geometryDependence: "independent",
  measurementIndependenceConfirmed: true,
};

const evidence: SourceRecoveryModelEvidence = {
  schemaVersion: "1",
  source: "intrinsic",
  groups: [],
  nominalGroups: [],
  aggregationOptions: { calibration: ARCHIVE_CALIBRATION },
  evidenceDigest: "covariance-bands-evidence",
};

const compatibleModelGate: AssessRecoveryAxisModelFn = () => ({
  status: "compatible-assumption",
  reasons: [],
  evidenceDigest: evidence.evidenceDigest,
});

// ---------------------------------------------------------------------------
// The full back calculation with half of the draws surviving
// ---------------------------------------------------------------------------

test("survivors: full back-calculation releases no source for 1024 of 2048 valid draws even though stage does not block", () => {
  const scenario = nominalScenario();
  const nDraws = 2048;
  const survivors = 1024;
  const calibration: CalibrationTuple[] = Array.from({ length: nDraws }, () => ({
    wavelengthUm: LAMBDA_UM,
    zScale: 1,
    zOffsetMm: 0,
  }));
  const axis = forwardAxis(calibration[0], scenario.zRefMm);
  // The first half of the stored draws cannot be mapped (w0 = 0) and is
  // rejected for that reason. Which reason rejects them does not change the
  // censoring statement, only the count it is made from.
  const tuples: MeasuredTuple[] = Array.from({ length: nDraws }, (_unused, index) =>
    index < survivors
      ? { w0xMm: 0, w0yMm: 0, z0xMm: 0, z0yMm: 0, m2x: 1, m2y: 1 }
      : { w0xMm: axis.w0Mm, w0yMm: axis.w0Mm, z0xMm: axis.z0Mm, z0yMm: axis.z0Mm, m2x: 1, m2y: 1 },
  );
  const ensemble = buildMeasuredEnsemble({
    tuples,
    calibration,
    flags: tuples.map(() => 0),
    nDraws,
  });
  const fit = buildFit({ measuredW0Mm: axis.w0Mm, zRefMm: scenario.zRefMm, sigmaRef: scenario.sigmaRef });
  const train = buildTrain({ zRefMm: scenario.zRefMm });

  const result = recoverSourceEnsemble(
    { fit, train, ensemble, modelEvidence: evidence, sampling: independentSampling },
    { assessAxisModel: compatibleModelGate },
  );
  assert.equal(result.status, "calculated");
  if (result.status !== "calculated" || result.uncertainty === null) return;

  assert.equal(result.uncertainty.ensemble.validCount, survivors);
  assert.equal(result.uncertainty.rejectionsByReason["tuple-not-finite"], survivors);

  // The release band is a single point - exactly the number of the finding.
  const band: RecoveryQuantityInterval & ConditionalBandView = result.uncertainty.combinedBands.w0x;
  assert.equal(band.q025, band.q975);
  assert.ok(Math.abs(band.q025 - 1) < 1e-8, `surviving band ${band.q025}`);

  // And it still releases no source: the stage does NOT block (exactly 50 %),
  // the unidentified edge mass is what decides.
  assert.notEqual(result.uncertainty.conditioning.stage, "blocked-as-source");
  assert.equal(result.uncertainty.conditioning.adoptableAsSource, false);
  assert.equal(result.eligibility.allowed, false);
  assert.equal(band.outerEdgesIdentified, false);
  assert.equal(band.rejectedFraction, 0.5);
  assert.ok(
    result.uncertainty.conditioning.messages.some((message) => message.includes("NOT identified")),
    `conditioning messages: ${result.uncertainty.conditioning.messages.join(" | ")}`,
  );

  // The measured beam quality factor stays untouched: the geometry contributes
  // exactly zero to it, and losing geometry draws must never narrow it.
  assert.equal(result.uncertainty.conditioning.m2Spread, 0);
  assert.deepEqual(result.uncertainty.combinedBands.m2x, result.uncertainty.measurementBands.m2x);
  assert.deepEqual(result.uncertainty.combinedBands.m2y, result.uncertainty.measurementBands.m2y);
  assert.equal(result.nominal.x.m2, 1);
});

// ---------------------------------------------------------------------------
// Conditioning building blocks
// ---------------------------------------------------------------------------

const clearAperture: TrainApertureCheck = {
  status: "clear",
  declared: true,
  minMarginModel: 3,
  bindingPlane: null,
};

function axisStub(axis: "x" | "y"): RecoveryConditioningAxis {
  return {
    axis,
    stage: "footnote",
    waistSpread: 0,
    positionSpreadMm: 0,
    waistSensitivityPerMm: 0.36,
    positionSensitivityMmPerMm: -13867.787941159446,
    neededEntryZMm: 0.018046436356703666,
    neededEntryZReason: null,
    equivalentNeededEntryZMm: 0.018046436356703666,
    contributions: [],
    quantified: [],
    unquantified: [],
    undeterminedSensitivities: [],
    probeUsedFor: [],
    advice: [],
  };
}

/** Bands that do not move: only the stage and the adoption are examined here. */
function quietBands() {
  const flat = ramp(2048, 1, 1);
  const zero = flat.map(() => 0);
  return buildRecoveryBandsProduct(
    { w0xMm: 1, w0yMm: 1, z0xMm: 0, z0yMm: 0, m2x: 1, m2y: 1 },
    { w0xMm: flat, w0yMm: flat, z0xMm: zero, z0yMm: zero, m2x: flat.map(() => 1), m2y: flat.map(() => 1) },
  );
}

function conditioningInput(overrides: Partial<BuildConditioningInput>): BuildConditioningInput {
  return {
    nominalX: { w0Mm: 1, z0Mm: 0 },
    nominalY: { w0Mm: 1, z0Mm: 0 },
    nominalConditioningX: axisStub("x"),
    nominalConditioningY: axisStub("y"),
    combinedBands: quietBands(),
    trainBands: quietBands(),
    aperture: clearAperture,
    unquantified: [],
    undeterminedSensitivities: [],
    probeUsed: false,
    probeMm: 0.1,
    validCount: 2048,
    nDraws: 2048,
    neededEntryZMm: 0.018046436356703666,
    neededEntryZReason: null,
    ...overrides,
  };
}

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { scanSource } from "../../scripts/check-deterministic-math.mjs";
import { dmath, mulberry32, umToMm, uniformOpen01 } from "../../packages/core/src/index.ts";
import { createDrawStream, drawDistribution } from "../../packages/caustic/src/calibration.ts";
import type { UncertaintyDistribution } from "../../packages/caustic/src/contracts.ts";
import {
  bootstrapAggregateVariance,
  CAUSTIC_GATE_LEVEL,
  CAUSTIC_NULL_DRAWS,
  FRAME_NULL_DEGREES_OF_FREEDOM,
  lackOfFit,
  lackOfFitStatistic,
  normalStream,
  orderStatisticQuantile,
  SHRINKAGE_PRIOR_DEGREES_OF_FREEDOM,
  SHRINKAGE_SATURATION_DF,
} from "../../packages/caustic/src/lof.ts";
import {
  buildScaling,
  fitQuadratic,
  pivotedHouseholderQr,
  quadraticDesignMatrix,
} from "../../packages/caustic/src/scaling.ts";

const LOF_SOURCE = readFileSync(
  fileURLToPath(new URL("../../packages/caustic/src/lof.ts", import.meta.url)),
  "utf8",
);
const CALIBRATION_SOURCE = readFileSync(
  fileURLToPath(new URL("../../packages/caustic/src/calibration.ts", import.meta.url)),
  "utf8",
);

/** Canonical big-endian bit pattern of an IEEE 754 binary64 value. */
function float64Bits(value: number): bigint {
  const buffer = new ArrayBuffer(8);
  const view = new DataView(buffer);
  view.setFloat64(0, value, false);
  return view.getBigUint64(0, false);
}

/** Local Box-Muller reference that uses only the native Math functions. */
function nativeReferenceNormalStream(next: () => number): () => number {
  let pending: number | null = null;
  return () => {
    if (pending !== null) {
      const value = pending;
      pending = null;
      return value;
    }
    const u1 = uniformOpen01(next);
    const u2 = uniformOpen01(next);
    const radius = Math.sqrt(-2 * Math.log(u1));
    const angle = 2 * Math.PI * u2;
    pending = radius * Math.sin(angle);
    return radius * Math.cos(angle);
  };
}

/** Local reference for the two calibration families that use exp/log draws. */
function nativeReferenceDistribution(distribution: UncertaintyDistribution, normal: () => number): number {
  switch (distribution.kind) {
    case "normal":
      return distribution.sigma * normal();
    case "lognormal":
      return Math.exp(distribution.sigmaLog * normal() - (distribution.sigmaLog * distribution.sigmaLog) / 2);
    default:
      throw new Error(`unexpected reference family ${distribution.kind}`);
  }
}

test("both draw modules pass the deterministic math gate without any forbidden Math access", () => {
  const sources: Record<string, string> = {
    "packages/caustic/src/lof.ts": LOF_SOURCE,
    "packages/caustic/src/calibration.ts": CALIBRATION_SOURCE,
  };
  const forbiddenKinds = new Set(["native-call", "power-operator", "alias", "destructure", "computed-access"]);
  for (const [fileName, source] of Object.entries(sources)) {
    const hits = scanSource(source, fileName);
    const forbidden = hits.filter((hit) => forbiddenKinds.has(hit.kind));
    assert.deepEqual(
      forbidden,
      [],
      `${fileName} must report no native-call, power-operator, alias, destructure or computed-access hits`,
    );
  }
});

test("node evidence: the kernel Box-Muller stream is bit-identical to the native Math reference", () => {
  const seeds = [1, 0x12345678, 0x87654321];
  const draws = 20_000;
  for (const seed of seeds) {
    const kernelNormal = normalStream(mulberry32(seed >>> 0));
    const nativeNormal = nativeReferenceNormalStream(mulberry32(seed >>> 0));
    for (let draw = 0; draw < draws; draw += 1) {
      const kernelValue = kernelNormal();
      const nativeValue = nativeNormal();
      assert.strictEqual(
        float64Bits(kernelValue),
        float64Bits(nativeValue),
        `seed ${seed}, draw ${draw}: kernel Box-Muller bits differ from the native Math reference`,
      );
    }
  }
});

test("node evidence: calibration normal and lognormal draws are bit-identical to the native Math reference", () => {
  const seeds = [0xc0ffee11, 42, 0xdeadbeef];
  const draws = 4096;
  const cases: { family: string; distribution: UncertaintyDistribution }[] = [
    { family: "normal", distribution: { kind: "normal", sigma: 1.75 } },
    { family: "lognormal", distribution: { kind: "lognormal", sigmaLog: 0.37 } },
  ];
  for (const seed of seeds) {
    for (const sample of cases) {
      const kernelStream = createDrawStream(seed);
      const nativeNormal = nativeReferenceNormalStream(mulberry32(seed >>> 0));
      for (let draw = 0; draw < draws; draw += 1) {
        const kernelValue = drawDistribution(sample.distribution, kernelStream);
        const nativeValue = nativeReferenceDistribution(sample.distribution, nativeNormal);
        assert.strictEqual(
          float64Bits(kernelValue),
          float64Bits(nativeValue),
          `seed ${seed}, ${sample.family} draw ${draw}: kernel calibration draw bits differ from the native Math reference`,
        );
      }
    }
  }
});

// ---------------------------------------------------------------------------
// Stage 5d value-identical hoisting (§5): `lackOfFit` roots the K <= 1 branch
// invariant once per group instead of once per draw. The reference below is
// the verbatim pre-hoist draw loop (with `dmath.sqrt`), so the test proves the
// move changes only where the root is computed, not its value or draw order.
// ---------------------------------------------------------------------------

const HOIST_WAVELENGTH_UM = 1.064;
const HOIST_W0_MM = 0.2;
const HOIST_M2 = 1.3;
const HOIST_Z0_MM = 50;
const HOIST_LAMBDA_MM = umToMm(HOIST_WAVELENGTH_UM);
const HOIST_THETA = (HOIST_M2 * HOIST_LAMBDA_MM) / (Math.PI * HOIST_W0_MM);
const HOIST_A_TRUE = HOIST_THETA * HOIST_THETA;
const HOIST_B_TRUE = -2 * HOIST_A_TRUE * HOIST_Z0_MM;
const HOIST_C_TRUE = HOIST_W0_MM * HOIST_W0_MM + HOIST_A_TRUE * HOIST_Z0_MM * HOIST_Z0_MM;
const HOIST_ZR_MM = HOIST_W0_MM / HOIST_THETA;
const HOIST_DESIGN_Z = [0.2, 0.6, 1.0]
  .flatMap((factor) => [HOIST_Z0_MM - factor * HOIST_ZR_MM, HOIST_Z0_MM + factor * HOIST_ZR_MM])
  .sort((left, right) => left - right);
const HOIST_TRUTH = HOIST_DESIGN_Z.map((z) => HOIST_A_TRUE * z * z + HOIST_B_TRUE * z + HOIST_C_TRUE);
/**
 * Frame mixes per campaign: K = 1 groups exercise the hoisted single-frame
 * branch root, K >= 2 groups exercise the already draw-invariant per-frame sd.
 */
const HOIST_FRAME_PATTERNS = [
  [1, 3, 1, 5, 3, 1],
  [1, 1, 3, 3, 5, 1],
  [3, 1, 5, 1, 1, 3],
];
const HOIST_RELATIVE_SCATTER = 0.012;
const HOIST_DRAWS = 257;

type HoistCampaignInput = {
  zMm: number[];
  sMm2: number[];
  varianceMm4: number[];
  framesPerGroup: number[];
  fittedMm2: number[];
  weighted: boolean;
  seed: number;
};

/**
 * One small synthetic campaign built the way `caustic-lof.test.ts` builds its
 * reference designs; the data stream seed and the null-model seed stay
 * separate as the production jobs keep them (§11).
 */
function hoistCampaign(dataSeed: number, patternIndex: number, weighted: boolean): HoistCampaignInput {
  const normal = normalStream(mulberry32(dataSeed >>> 0));
  const framesPerGroup = HOIST_FRAME_PATTERNS[patternIndex];
  const sMm2: number[] = [];
  const varianceMm4: number[] = [];
  for (let group = 0; group < HOIST_DESIGN_Z.length; group += 1) {
    const truth = HOIST_TRUTH[group];
    const frames = framesPerGroup[group];
    const sd = HOIST_RELATIVE_SCATTER * truth;
    if (frames <= 1) {
      const value = truth + sd * normal();
      sMm2.push(value);
      varianceMm4.push((HOIST_RELATIVE_SCATTER * value) * (HOIST_RELATIVE_SCATTER * value));
      continue;
    }
    const values: number[] = [];
    for (let frame = 0; frame < frames; frame += 1) values.push(truth + sd * normal());
    sMm2.push(values.reduce((sum, value) => sum + value, 0) / frames);
    varianceMm4.push(bootstrapAggregateVariance(values));
  }
  const weights = weighted ? varianceMm4.map((variance) => 1 / variance) : null;
  const fit = fitQuadratic(HOIST_DESIGN_Z, sMm2, weights);
  return {
    zMm: [...HOIST_DESIGN_Z],
    sMm2,
    varianceMm4,
    framesPerGroup: [...framesPerGroup],
    fittedMm2: fit.fitted,
    weighted,
    seed: (dataSeed ^ 0x5eed0000) >>> 0,
  };
}

/**
 * Verbatim pre-hoist null model of `lackOfFit`: in the K <= 1 branch the draw
 * roots `nullVarianceMm4[group]` inside the draw loop, exactly as the
 * production formula read before the stage 5d hoist. Preamble and draw loop
 * are a line-by-line copy of that old code (with `dmath.sqrt`); nothing else
 * is re-derived.
 */
function unhoistedLackOfFit(input: {
  zMm: readonly number[];
  sMm2: readonly number[];
  varianceMm4: readonly number[];
  framesPerGroup: readonly number[];
  fittedMm2: readonly number[];
  weighted: boolean;
  seed: number;
  draws?: number;
}): { G: number; tau: number; passed: boolean; nDraws: number; nGroups: number } {
  const groupCount = input.zMm.length;
  const draws = input.draws ?? CAUSTIC_NULL_DRAWS;
  if (groupCount < 4) throw new RangeError("lackOfFit needs more groups than the three fit parameters");
  for (const variance of input.varianceMm4) {
    if (!Number.isFinite(variance) || variance <= 0) {
      throw new RangeError("lackOfFit needs a finite positive variance for every group");
    }
  }

  for (const fitted of input.fittedMm2) {
    if (!Number.isFinite(fitted) || fitted <= 0) {
      throw new RangeError("lackOfFit needs a finite positive model value for every group");
    }
  }

  const observed = lackOfFitStatistic(input.sMm2, input.fittedMm2, input.varianceMm4);

  let pooledRelativeVariance = 0;
  for (let index = 0; index < groupCount; index += 1) {
    pooledRelativeVariance += input.varianceMm4[index] / (input.fittedMm2[index] * input.fittedMm2[index]);
  }
  pooledRelativeVariance /= groupCount;
  const degreesOfFreedom = input.framesPerGroup.map((frames) =>
    frames >= 2 ? frames - 1 : FRAME_NULL_DEGREES_OF_FREEDOM,
  );
  const nullVarianceMm4 = input.fittedMm2.map((fitted, index) => {
    const df = degreesOfFreedom[index];
    const weight = df >= SHRINKAGE_SATURATION_DF ? 1 : df / (df + SHRINKAGE_PRIOR_DEGREES_OF_FREEDOM);
    if (weight === 1) return input.varianceMm4[index];
    return weight * input.varianceMm4[index] + (1 - weight) * pooledRelativeVariance * fitted * fitted;
  });

  const scaling = buildScaling(input.zMm);
  const u = input.zMm.map((z) => (z - scaling.zcMm) / scaling.zsMm);
  const design = quadraticDesignMatrix(u);
  const sharedQr = input.weighted ? null : pivotedHouseholderQr(design);

  const next = mulberry32(input.seed);
  const normal = normalStream(next);

  const aggregate = new Float64Array(groupCount);
  const variance = new Float64Array(groupCount);
  const coefficients = new Float64Array(3);
  const frameBuffer = new Float64Array(Math.max(1, ...input.framesPerGroup));
  const perFrameSd = input.framesPerGroup.map((frames, index) =>
    dmath.sqrt(Math.max(1, frames) * nullVarianceMm4[index]),
  );
  const statistics = new Float64Array(draws);
  const weightedDesign: number[][] = design.map((row) => row.slice());
  const weightedRhs = new Float64Array(groupCount);

  for (let draw = 0; draw < draws; draw += 1) {
    for (let group = 0; group < groupCount; group += 1) {
      const frames = input.framesPerGroup[group];
      const centre = input.fittedMm2[group];
      if (frames <= 1) {
        aggregate[group] = centre + dmath.sqrt(nullVarianceMm4[group]) * normal();
        // K = 1 has a single frame, so there is nothing to re-estimate: the
        // null keeps the pooled variance it drew with, which is the smoothed
        // stand-in for the frame-null variance of step 1.
        variance[group] = nullVarianceMm4[group];
        continue;
      }
      const sd = perFrameSd[group];
      let sum = 0;
      for (let frame = 0; frame < frames; frame += 1) {
        const value = centre + sd * normal();
        frameBuffer[frame] = value;
        sum += value;
      }
      const mean = sum / frames;
      let squares = 0;
      for (let frame = 0; frame < frames; frame += 1) {
        const delta = frameBuffer[frame] - mean;
        squares += delta * delta;
      }
      aggregate[group] = mean;
      // Same small-sample corrected estimator as step 1 (v6.5, I-19).
      variance[group] = squares / (frames * (frames - 1));
    }

    let statistic = 0;
    if (sharedQr) {
      sharedQr.solveInto(aggregate, coefficients);
    } else {
      for (let group = 0; group < groupCount; group += 1) {
        const root = dmath.sqrt(1 / variance[group]);
        weightedDesign[group][0] = design[group][0] * root;
        weightedDesign[group][1] = design[group][1] * root;
        weightedDesign[group][2] = design[group][2] * root;
        weightedRhs[group] = aggregate[group] * root;
      }
      pivotedHouseholderQr(weightedDesign).solveInto(weightedRhs, coefficients);
    }
    for (let group = 0; group < groupCount; group += 1) {
      const scaled = u[group];
      const model = coefficients[0] + coefficients[1] * scaled + coefficients[2] * scaled * scaled;
      const residual = aggregate[group] - model;
      statistic += (residual * residual) / variance[group];
    }
    statistics[draw] = statistic;
  }

  statistics.sort();
  const tau = orderStatisticQuantile(statistics, CAUSTIC_GATE_LEVEL);
  return {
    G: observed,
    tau,
    passed: observed <= tau,
    nDraws: draws,
    nGroups: groupCount,
  };
}

test("value-identical hoisting: lof.ts null-model outputs are bit-identical to the pre-hoist formula", () => {
  const seeds = [1, 0x12345678, 0x87654321];
  for (let pattern = 0; pattern < HOIST_FRAME_PATTERNS.length; pattern += 1) {
    for (const seed of seeds) {
      for (const weighted of [false, true]) {
        const input = hoistCampaign(seed, pattern, weighted);
        const actual = lackOfFit({ ...input, draws: HOIST_DRAWS });
        const reference = unhoistedLackOfFit({ ...input, draws: HOIST_DRAWS });
        const where = `seed ${seed}, pattern ${pattern}, weighted ${weighted}`;
        assert.strictEqual(float64Bits(actual.G), float64Bits(reference.G), `${where}: G bits differ`);
        assert.strictEqual(float64Bits(actual.tau), float64Bits(reference.tau), `${where}: tau bits differ`);
        assert.strictEqual(actual.passed, reference.passed, `${where}: passed differs`);
        assert.strictEqual(actual.nDraws, reference.nDraws, `${where}: nDraws differs`);
        assert.strictEqual(actual.nGroups, reference.nGroups, `${where}: nGroups differs`);
      }
    }
  }
});

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { scanSource } from "../../scripts/check-deterministic-math.mjs";
import { PI, dmath, umToMm } from "../../packages/core/src/index.ts";
import { radiusFromQ, waistFromQ } from "../../packages/optics/src/gaussian.ts";
import { survivorEdgeRank } from "../../packages/caustic/src/recovery-conditioning.ts";

const PRODUCTION_SOURCES = [
  "packages/caustic/src/recovery-aperture.ts",
  "packages/caustic/src/recovery-conditioning.ts",
  "packages/caustic/src/scaling.ts",
  "packages/optics/src/gaussian.ts",
  "packages/optics/src/aperture-planes.ts",
] as const;

function readProductionSource(relativePath: string): string {
  return readFileSync(fileURLToPath(new URL(`../../${relativePath}`, import.meta.url)), "utf8");
}

/** Canonical big-endian bit pattern of an IEEE 754 binary64 value. */
function float64Bits(value: number): bigint {
  const buffer = new ArrayBuffer(8);
  const view = new DataView(buffer);
  view.setFloat64(0, value, false);
  return view.getBigUint64(0, false);
}

/**
 * Verbatim pre-kernel survivor edge rank: only the rank sigma used `Math.sqrt`
 * natively. Everything else stayed identical.
 */
function nativeSurvivorEdgeRank(
  level: number,
  direction: "lower" | "upper",
  drawCount: number,
  rejectedCount: number,
  rankShiftSigma = 2,
): ReturnType<typeof survivorEdgeRank> {
  const countsStated =
    Number.isSafeInteger(drawCount) &&
    Number.isSafeInteger(rejectedCount) &&
    drawCount > 0 &&
    rejectedCount >= 0 &&
    rejectedCount <= drawCount;
  if (!countsStated || !(level > 0) || !(level < 1) || !Number.isFinite(rankShiftSigma)) {
    return {
      level,
      direction,
      drawCount,
      rejectedCount,
      survivorCount: Number.NaN,
      plainRank: Number.NaN,
      stabilizedRankUnrounded: Number.NaN,
      stabilizedRank: Number.NaN,
      survivorRank: Number.NaN,
      plainSurvivorRank: Number.NaN,
      identified: false,
    };
  }
  const survivorCount = drawCount - rejectedCount;
  const plainRank = Math.ceil(level * drawCount);
  const rankSigma = Math.sqrt(drawCount * level * (1 - level));
  const stabilizedRankUnrounded =
    direction === "lower" ? plainRank - rankShiftSigma * rankSigma : plainRank + rankShiftSigma * rankSigma;
  const stabilizedRank = Math.round(stabilizedRankUnrounded);
  const survivorRank = direction === "lower" ? stabilizedRank - rejectedCount : stabilizedRank;
  const plainSurvivorRank = direction === "lower" ? plainRank - rejectedCount : plainRank;
  const completeSampleReached = stabilizedRankUnrounded >= 1 && stabilizedRankUnrounded <= drawCount;
  return {
    level,
    direction,
    drawCount,
    rejectedCount,
    survivorCount,
    plainRank,
    stabilizedRankUnrounded,
    stabilizedRank,
    survivorRank,
    plainSurvivorRank,
    identified: completeSampleReached && survivorRank >= 1 && survivorRank <= survivorCount,
  };
}

/**
 * The pre-kernel gaussian radius expression for q = 0 + i zR. The production
 * code now calls dmath.sqrt; native Math.sqrt is bit-identical to it on Node.
 */
function nativeRadiusFromQ(zR: number, wavelengthUm: number, m2: number): number {
  const invIm = -1 / zR;
  const lambdaEffMm = m2 * umToMm(wavelengthUm);
  return Math.sqrt(-lambdaEffMm / (PI * invIm));
}

/** The pre-kernel waist expression for a positive imaginary q. */
function nativeWaistFromQ(zR: number, wavelengthUm: number, m2: number): number {
  return Math.sqrt((m2 * umToMm(wavelengthUm) * zR) / PI);
}

test("P2b structural gate: the five production files carry no native approximating Math or power operator", () => {
  const forbiddenKinds = new Set(["native-call", "power-operator", "alias", "destructure", "computed-access"]);
  for (const file of PRODUCTION_SOURCES) {
    const source = readProductionSource(file);
    const hits = scanSource(source, file);
    const forbidden = hits.filter((hit) => forbiddenKinds.has(hit.kind));
    assert.deepEqual(
      forbidden,
      [],
      `${file} must report no native-call, power-operator, alias, destructure or computed-access hits`,
    );
  }
});

test("P2b node evidence: recovery-conditioning rank stabilization is bit-identical to the native sqrt predecessor", () => {
  const cases: { level: number; direction: "lower" | "upper"; drawCount: number; rejectedCount: number }[] = [
    { level: 0.025, direction: "lower", drawCount: 2048, rejectedCount: 0 },
    { level: 0.025, direction: "upper", drawCount: 2048, rejectedCount: 7 },
    { level: 0.16, direction: "lower", drawCount: 2048, rejectedCount: 37 },
    { level: 0.84, direction: "upper", drawCount: 999, rejectedCount: 13 },
    { level: 0.025, direction: "lower", drawCount: 2048, rejectedCount: 38 },
  ];
  for (const sample of cases) {
    const actual = survivorEdgeRank(sample.level, sample.direction, sample.drawCount, sample.rejectedCount);
    const expected = nativeSurvivorEdgeRank(sample.level, sample.direction, sample.drawCount, sample.rejectedCount);
    const where = `${sample.direction} ${sample.level} N=${sample.drawCount} r=${sample.rejectedCount}`;
    for (const key of [
      "plainRank",
      "stabilizedRankUnrounded",
      "stabilizedRank",
      "survivorRank",
      "plainSurvivorRank",
      "survivorCount",
    ] as const) {
      assert.strictEqual(float64Bits(actual[key]), float64Bits(expected[key]), `${where}: ${key} bits differ`);
    }
    assert.strictEqual(actual.identified, expected.identified, `${where}: identified differs`);
  }
});

test("P2b node evidence: gaussian radius and waist sqrt call sites are bit-identical to the native Math reference", () => {
  const cases: { w0Mm: number; wavelengthUm: number; m2: number }[] = [
    { w0Mm: 0.2, wavelengthUm: 1.064, m2: 1.3 },
    { w0Mm: 0.5, wavelengthUm: 0.532, m2: 1 },
    { w0Mm: 0.013, wavelengthUm: 10.6, m2: 2.1 },
    { w0Mm: 3.7, wavelengthUm: 0.405, m2: 1 },
  ];
  for (const sample of cases) {
    const zR = (PI * sample.w0Mm * sample.w0Mm) / (sample.m2 * umToMm(sample.wavelengthUm));
    const radiusActual = radiusFromQ({ re: 0, im: zR }, sample.wavelengthUm, sample.m2);
    const radiusExpected = nativeRadiusFromQ(zR, sample.wavelengthUm, sample.m2);
    assert.strictEqual(
      float64Bits(radiusActual),
      float64Bits(radiusExpected),
      `w0=${sample.w0Mm}, wavelength=${sample.wavelengthUm}, m2=${sample.m2}: radius bits differ`,
    );

    const waistActual = waistFromQ({ re: 0, im: zR }, sample.wavelengthUm, sample.m2);
    const waistExpected = nativeWaistFromQ(zR, sample.wavelengthUm, sample.m2);
    assert.strictEqual(
      float64Bits(waistActual.waistRadiusMm),
      float64Bits(waistExpected),
      `w0=${sample.w0Mm}, wavelength=${sample.wavelengthUm}, m2=${sample.m2}: waist bits differ`,
    );
  }
});

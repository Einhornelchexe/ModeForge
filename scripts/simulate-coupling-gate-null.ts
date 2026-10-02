/**
 * Gaussian null simulation of the coupling gate's plane sign-flip test
 * (I-69, release math cut, Sol 6.1).
 *
 * A campaign draws, for each of the 12 planes of the C1 scene, six frame-level
 * cross-moment values x ~ N(0, frameSdMm2^2), independent and sign-symmetric:
 * an exactly uncoupled beam with the measured frame noise. The plane value, its
 * variance and the test then follow the gate's own chain:
 *
 *   m_g = mean of the six frames,
 *   v_g = jackknife variance of that mean, ((n - 1) / n) * sum (theta_-k - mean)^2,
 *   h   = column g is fitQuadratic(zMm, unit vector g, null).scaledCoefficients,
 *   roundingBudget = 64 * eps * secondMomentScaleMm2(...),
 *   signFlipCouplingTest({ h, planeValues, planeVariances, roundingBudget }).
 *
 * Seed protocol, fixed here before any run: master 0x51a61; campaign i uses
 * normalStream(mulberry32((0x51a61 + imul(i, 0x9e3779b1)) >>> 0)); per campaign
 * the planes are drawn in table order, six frames each. A seed is never
 * replaced or skipped because of its result.
 *
 *   node scripts/simulate-coupling-gate-null.ts --from 0 --to 19999 [--out result.json]
 *
 * `--to` is inclusive. Single process; the gate core costs about a millisecond.
 */

import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { mulberry32 } from "../packages/core/src/index.ts";
import { signFlipCouplingTest, type SignFlipCouplingResult } from "../packages/caustic/src/recovery-coupling.ts";
import { normalStream } from "../packages/caustic/src/lof.ts";
import { fitQuadratic } from "../packages/caustic/src/scaling.ts";
import { wilsonInterval } from "./measure-recovery-coupling-null.ts";

export const SIMULATION_MASTER_SEED = 0x51a61;
export const SIMULATION_SEED_STRIDE = 0x9e3779b1;
export const FRAMES_PER_PLANE = 6;

export type PlaneConstants = {
  zMm: number;
  /** Standard deviation of one frame's bias-corrected cross moment, mm^2. */
  frameSdMm2: number;
  /** Mean over the recorded campaigns of the plane's xx second moment (s.x / 4), mm^2. */
  meanCovXxMm2: number;
  /** The same for yy, mm^2. */
  meanCovYyMm2: number;
};

/**
 * Frozen constants of the 12 C1 planes. Provenance: the pooled within-plane
 * standard deviation of the bias-corrected cross moment over the 2000 recorded
 * C1 null campaigns 0-1999 (commit 71d638a, release math cut B7e measurement),
 * with the plane means of the xx and yy second moments. Never re-derived in
 * this script; a change of the table is a new protocol.
 */
export const PLANE_CONSTANTS: readonly PlaneConstants[] = Object.freeze([
  { zMm: -13.200000000000001, frameSdMm2: 1.7350719815536013e-7, meanCovXxMm2: 0.004470523654182019, meanCovYyMm2: 0.004470521921421681 },
  { zMm: -12.600000000000001, frameSdMm2: 1.6896611546012767e-7, meanCovXxMm2: 0.004141385065429033, meanCovYyMm2: 0.004141384430125875 },
  { zMm: -12, frameSdMm2: 1.65560766121748e-7, meanCovXxMm2: 0.003827556314055588, meanCovYyMm2: 0.003827553933983232 },
  { zMm: -4.800000000000001, frameSdMm2: 1.1640374877663445e-7, meanCovXxMm2: 0.0012555187038786723, meanCovYyMm2: 0.0012555182512319061 },
  { zMm: -3, frameSdMm2: 1.0901413671753356e-7, meanCovXxMm2: 0.0009569600471494116, meanCovYyMm2: 0.0009569618709268589 },
  { zMm: -1.2000000000000002, frameSdMm2: 1.034760139171e-7, meanCovXxMm2: 0.0007961944499429916, meanCovYyMm2: 0.0007961942348955754 },
  { zMm: 1.2000000000000002, frameSdMm2: 1.0416603234339297e-7, meanCovXxMm2: 0.0007961962431726482, meanCovYyMm2: 0.0007961943139276007 },
  { zMm: 3, frameSdMm2: 1.0868705302211052e-7, meanCovXxMm2: 0.0009569559767784798, meanCovYyMm2: 0.000956956786457935 },
  { zMm: 4.800000000000001, frameSdMm2: 1.1682466737701047e-7, meanCovXxMm2: 0.0012555220316451104, meanCovYyMm2: 0.0012555227742998612 },
  { zMm: 12, frameSdMm2: 1.628647092358126e-7, meanCovXxMm2: 0.0038275543414732376, meanCovYyMm2: 0.0038275534421847576 },
  { zMm: 12.600000000000001, frameSdMm2: 1.677931899579051e-7, meanCovXxMm2: 0.004141392986853749, meanCovYyMm2: 0.004141392316915939 },
  { zMm: 13.200000000000001, frameSdMm2: 1.7557455113519725e-7, meanCovXxMm2: 0.004470521332353561, meanCovYyMm2: 0.0044705190411258415 },
].map((plane) => Object.freeze(plane)));

/** Campaign i's noise stream. */
export function campaignStream(index: number): () => number {
  return normalStream(mulberry32((SIMULATION_MASTER_SEED + Math.imul(index, SIMULATION_SEED_STRIDE)) >>> 0));
}

/**
 * The gate's secondMomentScaleMm2 (packages/caustic/src/recovery-coupling.ts,
 * line 196) over the table: the largest |s.x / 4|, |s.y / 4| and |covMm2[2]|
 * with a floor of 1e-12. The cross term is zero in expectation and is not part
 * of the table, so the scale is the largest xx or yy mean.
 */
export function secondMomentScaleOfTable(planes: readonly PlaneConstants[] = PLANE_CONSTANTS): number {
  let scale = 1e-12;
  for (const plane of planes) {
    if (Math.abs(plane.meanCovXxMm2) > scale) scale = Math.abs(plane.meanCovXxMm2);
    if (Math.abs(plane.meanCovYyMm2) > scale) scale = Math.abs(plane.meanCovYyMm2);
  }
  return scale;
}

/** The gate's H: column g is the scaled quadratic coefficients of the unit vector of plane g. */
export function buildH(zMm: readonly number[]): number[][] {
  const h = [0, 1, 2].map(() => new Array<number>(zMm.length));
  for (let g = 0; g < zMm.length; g += 1) {
    const fit = fitQuadratic(zMm, zMm.map((_z, index) => (index === g ? 1 : 0)), null);
    for (let j = 0; j < 3; j += 1) h[j][g] = fit.scaledCoefficients[j];
  }
  return h;
}

/** Jackknife variance of the mean of `values` (leave one out, recompute the mean). */
export function jackknifeVarianceOfMean(values: readonly number[]): number {
  const n = values.length;
  const values_ = new Array<number>(n);
  let mean = 0;
  for (let k = 0; k < n; k += 1) {
    let sum = 0;
    let count = 0;
    for (let i = 0; i < n; i += 1) {
      if (i === k) continue;
      sum += values[i];
      count += 1;
    }
    values_[k] = sum / count;
    mean += values_[k] / n;
  }
  let sumSquares = 0;
  for (const value of values_) sumSquares += (value - mean) * (value - mean);
  return ((n - 1) / n) * sumSquares;
}

const ZMM = PLANE_CONSTANTS.map((plane) => plane.zMm);
const H = buildH(ZMM);
const ROUNDING_BUDGET = 64 * Number.EPSILON * secondMomentScaleOfTable();

export type SimulatedCampaign = {
  index: number;
  planeValues: number[];
  planeVariances: number[];
  result: SignFlipCouplingResult;
};

/** Campaign `index` of the null simulation. */
export function simulateCampaign(index: number): SimulatedCampaign {
  const normal = campaignStream(index);
  const planeValues: number[] = [];
  const planeVariances: number[] = [];
  for (const plane of PLANE_CONSTANTS) {
    const frames: number[] = [];
    for (let k = 0; k < FRAMES_PER_PLANE; k += 1) frames.push(plane.frameSdMm2 * normal());
    let sum = 0;
    for (const value of frames) sum += value;
    planeValues.push(sum / FRAMES_PER_PLANE);
    planeVariances.push(jackknifeVarianceOfMean(frames));
  }
  const result = signFlipCouplingTest({ h: H, planeValues, planeVariances, roundingBudget: ROUNDING_BUDGET });
  return { index, planeValues, planeVariances, result };
}

export type SimulationSummary = {
  from: number;
  to: number;
  campaigns: number;
  counts: Record<string, number>;
  coupled: { successes: number; trials: number; rate: number; low: number; high: number };
};

export function runSimulation(from: number, to: number): SimulationSummary {
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to < from) {
    throw new RangeError(`invalid index range ${from}..${to}`);
  }
  const counts: Record<string, number> = { coupled: 0, compatible: 0 };
  for (let index = from; index <= to; index += 1) {
    const status = simulateCampaign(index).result.status;
    counts[status] = (counts[status] ?? 0) + 1;
  }
  const campaigns = to - from + 1;
  const interval = wilsonInterval(counts.coupled, campaigns);
  return {
    from,
    to,
    campaigns,
    counts,
    coupled: { successes: counts.coupled, trials: campaigns, rate: counts.coupled / campaigns, low: interval.low, high: interval.high },
  };
}

function readFlag(args: readonly string[], name: string): string | undefined {
  const at = args.indexOf(name);
  if (at < 0) return undefined;
  const value = args[at + 1];
  if (value === undefined || value.startsWith("--")) throw new RangeError(`${name} needs a value`);
  return value;
}

function main(args: readonly string[]): number {
  const from = readFlag(args, "--from");
  const to = readFlag(args, "--to");
  if (from === undefined || to === undefined) {
    console.error("usage: node scripts/simulate-coupling-gate-null.ts --from <i> --to <j> [--out result.json]");
    return 2;
  }
  const summary = runSimulation(Number(from), Number(to));
  const pct = (value: number): string => `${(100 * value).toFixed(3)} %`;
  console.log(`campaigns ${summary.from}..${summary.to} (${summary.campaigns})`);
  for (const [status, count] of Object.entries(summary.counts)) console.log(`  ${status.padEnd(22)} ${count}`);
  console.log(
    `coupled rate: ${summary.coupled.successes}/${summary.coupled.trials} = ${pct(summary.coupled.rate)}, ` +
      `95 % Wilson interval [${pct(summary.coupled.low)}, ${pct(summary.coupled.high)}]`,
  );
  const out = readFlag(args, "--out");
  if (out !== undefined) writeFileSync(out, `${JSON.stringify(summary, null, 2)}\n`);
  return 0;
}

function isMainModule(): boolean {
  const scriptArgument = process.argv[1];
  if (scriptArgument === undefined) return false;
  try {
    return resolve(scriptArgument).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase();
  } catch {
    return false;
  }
}

if (isMainModule()) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    console.error("simulate-coupling-gate-null failed:", error);
    process.exitCode = 1;
  }
}

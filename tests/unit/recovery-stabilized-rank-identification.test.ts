import assert from "node:assert/strict";
import test from "node:test";
import {
  RECOVERY_INNER_LOWER_LEVEL,
  RECOVERY_INNER_UPPER_LEVEL,
  RECOVERY_OUTER_QUANTILE_LEVEL,
  RECOVERY_RANK_ERROR_SHIFT_SIGMA,
  buildEnsembleConditioning,
  buildRecoveryBandsProduct,
  computeStabilizedQuantityInterval,
  outerSurvivorEdges,
  survivorEdgePair,
  survivorEdgeRank,
  type BuildConditioningInput,
} from "../../packages/caustic/src/recovery-conditioning.ts";
import type { RecoveryConditioningAxis, TrainApertureCheck } from "../../packages/caustic/src/deembed.ts";

// Stage 3 / Lane U, decision 1 of the statistics instance
// (agents/review/SOL6_ENTSCHEIDUNG_RANG_WARNVERTRAG_2026-09-24.md): the rank
// stabilization belongs to the COMPLETE sample of N draws. With p = 0.025,
// sigma = 2 and the existing rounding it puts the outer edges at
//   L = round(ceil(p N) - 2 sqrt(N p (1 - p)))  and
//   U = round(ceil((1 - p) N) + 2 sqrt(N p (1 - p))),
// and after ANY r rejections the survivors quote them at ranks L - r and U.
// Both are identified exactly while 1 <= L - r and U <= N - r. These tests pin
// the ranks by number, prove the enclosure with tolerance 0 on a ramp whose
// values are their own ranks, recompute the worst-case false-release
// probability by recurrence, check the inner edges, record which numbers move
// against the former rule, and check that the lossless run and the measured
// beam quality factor stay untouched.

const SAMPLED_DRAWS = 2048;

/** The complete sample 1, 2, ..., N: every value is its own rank. */
function rankRamp(count: number): number[] {
  return Array.from({ length: count }, (_unused, index) => index + 1);
}

/** Deterministic 32-bit generator for the removal patterns (mulberry32). */
function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * The FORMER rule (commit 7540d62), spelled out here as an independent oracle
 * so the movement is recomputed rather than asserted: the outer levels were
 * shifted to the censored levels (p - f) / (1 - f) and p' = (1 - p) / (1 - f)
 * with f = r / N, stabilized on the n survivors, released while both unrounded
 * shifted ranks stayed in [1, n], and displayed clamped and rounded.
 */
function formerOuterRule(
  rejected: number,
  drawCount = SAMPLED_DRAWS,
): { lower: number; upper: number; released: boolean } {
  const survivors = drawCount - rejected;
  const f = rejected / drawCount;
  const edge = (level: number, direction: "lower" | "upper") => {
    const censored = direction === "lower" ? (level - f) / (1 - f) : level / (1 - f);
    const exists = censored > 0 && censored < 1 && survivors > 0;
    const used = exists ? censored : level;
    const plain = Math.ceil(used * survivors);
    const sigma = Math.sqrt(survivors * used * (1 - used));
    const shifted = direction === "lower" ? plain - 2 * sigma : plain + 2 * sigma;
    return {
      shown: Math.min(survivors, Math.max(1, Math.round(shifted))),
      identified: exists && shifted >= 1 && shifted <= survivors,
    };
  };
  const lower = edge(RECOVERY_OUTER_QUANTILE_LEVEL, "lower");
  const upper = edge(1 - RECOVERY_OUTER_QUANTILE_LEVEL, "upper");
  return { lower: lower.shown, upper: upper.shown, released: lower.identified && upper.identified };
}

/** Binomial probabilities P(K = 0 ... n) by the forward recurrence. */
function binomialPmf(n: number, q: number): Float64Array {
  const pmf = new Float64Array(n + 1);
  if (q === 0) {
    pmf[0] = 1;
    return pmf;
  }
  pmf[0] = Math.pow(1 - q, n);
  for (let k = 0; k < n; k += 1) pmf[k + 1] = pmf[k] * ((n - k) / (k + 1)) * (q / (1 - q));
  return pmf;
}

/** P(K <= limit) for K ~ Bin(n, q), summed from the recurrence. */
function binomialCdf(n: number, q: number, limit: number): number {
  if (limit < 0) return 0;
  const pmf = binomialPmf(n, q);
  let sum = 0;
  for (let k = 0; k <= Math.min(limit, n); k += 1) sum += pmf[k];
  return sum;
}

/** Fixed, evenly spaced values: the order-statistic oracle is then exact. */
function ramp(count: number, from: number, to: number): number[] {
  return Array.from({ length: count }, (_unused, index) => from + ((to - from) * index) / (count - 1));
}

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

/** Bands that do not move: only the release decision is examined here. */
function quietBands() {
  const flat = ramp(SAMPLED_DRAWS, 1, 1);
  const zero = flat.map(() => 0);
  return buildRecoveryBandsProduct(
    { w0xMm: 1, w0yMm: 1, z0xMm: 0, z0yMm: 0, m2x: 1, m2y: 1 },
    { w0xMm: flat, w0yMm: flat, z0xMm: zero, z0yMm: zero, m2x: flat.map(() => 1), m2y: flat.map(() => 1) },
  );
}

function conditioningInput(overrides: Partial<BuildConditioningInput>): BuildConditioningInput {
  const quiet = quietBands();
  return {
    nominalX: { w0Mm: 1, z0Mm: 0 },
    nominalY: { w0Mm: 1, z0Mm: 0 },
    nominalConditioningX: axisStub("x"),
    nominalConditioningY: axisStub("y"),
    combinedBands: quiet,
    trainBands: quiet,
    aperture: clearAperture,
    unquantified: [],
    undeterminedSensitivities: [],
    probeUsed: false,
    probeMm: 0.1,
    validCount: SAMPLED_DRAWS,
    nDraws: SAMPLED_DRAWS,
    neededEntryZMm: 0.018046436356703666,
    neededEntryZReason: null,
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// The ranks of the complete sample
// ---------------------------------------------------------------------------

test("stabilized rank: 2048 draws put the outer edges at ranks 38 and 2011 and the inner ones at 295 and 1754", () => {
  // Closed form: ceil(0.025 * 2048) = ceil(51.2) = 52 and ceil(0.975 * 2048) =
  // 1997; two rank sigmas are 2 sqrt(2048 * 0.025 * 0.975) = 14.130817, so
  // 52 - 14.13 = 37.87 -> 38 and 1997 + 14.13 = 2011.13 -> 2011. The deciding
  // distances to the rounding threshold are 0.37 and 0.37 ranks.
  const outer = outerSurvivorEdges(SAMPLED_DRAWS, 0);
  assert.equal(outer.lower.plainRank, 52);
  assert.equal(outer.upper.plainRank, 1997);
  assert.equal(outer.lower.stabilizedRank, 38);
  assert.equal(outer.upper.stabilizedRank, 2011);
  // 1e-12: the two-sigma shift is one square root of an exact product; its own
  // noise is some 1e-15, and the number is the one the decision printed.
  const twoSigma = 2 * Math.sqrt(SAMPLED_DRAWS * RECOVERY_OUTER_QUANTILE_LEVEL * (1 - RECOVERY_OUTER_QUANTILE_LEVEL));
  assert.ok(Math.abs(twoSigma - 14.130817386124555) <= 1e-12, `two rank sigmas ${twoSigma}`);

  // Inner: ceil(0.16 * 2048) = 328, ceil(0.84 * 2048) = 1721, two sigmas
  // 2 sqrt(2048 * 0.16 * 0.84) = 33.18, so 294.82 -> 295 and 1754.18 -> 1754.
  const inner = survivorEdgePair(RECOVERY_INNER_LOWER_LEVEL, RECOVERY_INNER_UPPER_LEVEL, SAMPLED_DRAWS, 0);
  assert.equal(inner.lower.stabilizedRank, 295);
  assert.equal(inner.upper.stabilizedRank, 1754);
  assert.equal(inner.identified, true);

  // Counts that state no sample identify nothing - they are never rounded
  // into one.
  assert.equal(outerSurvivorEdges(SAMPLED_DRAWS, 37.5).identified, false);
  assert.equal(outerSurvivorEdges(SAMPLED_DRAWS, -1).identified, false);
  assert.equal(outerSurvivorEdges(SAMPLED_DRAWS, SAMPLED_DRAWS + 1).identified, false);
  assert.equal(Number.isNaN(survivorEdgeRank(RECOVERY_OUTER_QUANTILE_LEVEL, "lower", 0, 0).survivorRank), true);
});

// ---------------------------------------------------------------------------
// A case far past the boundary
// ---------------------------------------------------------------------------

test("stabilized rank: 50 of 2048 rejected - survivor ranks -12 and 2011 leave the 1998 survivors, so nothing is released", () => {
  const rejected = 50;
  const survivors = SAMPLED_DRAWS - rejected;
  const { lower, upper, identified } = outerSurvivorEdges(SAMPLED_DRAWS, rejected);
  // 38 - 50 = -12 lies below the minimum; 2011 lies above the 1998 survivors.
  assert.equal(lower.survivorRank, -12);
  assert.equal(upper.survivorRank, 2011);
  assert.equal(lower.survivorCount, survivors);
  assert.equal(lower.identified, false);
  assert.equal(upper.identified, false);
  assert.equal(identified, false);

  // The band itself is a point - and for exactly that reason releases nothing.
  const point = computeStabilizedQuantityInterval(
    new Array(survivors).fill(1),
    1,
    "w0x",
    RECOVERY_RANK_ERROR_SHIFT_SIGMA,
    rejected,
  );
  assert.equal(point.q025, 1);
  assert.equal(point.q975, 1);
  assert.equal(point.rejectedFraction, rejected / SAMPLED_DRAWS);
  assert.equal(point.outerEdgesIdentified, false);

  const conditioning = buildEnsembleConditioning(
    conditioningInput({ validCount: survivors, nDraws: SAMPLED_DRAWS }),
  );
  // The stage is not the gate here: at 2.44 % of loss it stays a footnote and
  // the unidentified rank is what withholds adoption.
  assert.notEqual(conditioning.stage, "blocked-as-source");
  assert.equal(conditioning.adoptableAsSource, false);
  assert.equal(conditioning.uncertaintyStatus, "review");
  assert.ok(
    conditioning.messages.some((message) => message.includes("NOT identified")),
    `the conditioning must name the unreached rank: ${conditioning.messages.join(" | ")}`,
  );
});

// ---------------------------------------------------------------------------
// The boundary of the condition, recomputed
// ---------------------------------------------------------------------------

test("stabilized rank: the release boundary is 37 rejections of 2048, and the 38th closes it", () => {
  // L - r >= 1 holds up to r = 37, and U = 2011 <= 2048 - r holds up to
  // r = 37 as well: both edges close together at the 38th rejection.
  const at37 = outerSurvivorEdges(SAMPLED_DRAWS, 37);
  assert.equal(at37.lower.survivorRank, 1);
  assert.equal(at37.upper.survivorRank, 2011);
  assert.equal(at37.lower.survivorCount, 2011);
  assert.equal(at37.identified, true);

  const at38 = outerSurvivorEdges(SAMPLED_DRAWS, 38);
  assert.equal(at38.lower.survivorRank, 0);
  assert.equal(at38.upper.survivorRank, 2011);
  assert.equal(at38.lower.identified, false);
  assert.equal(at38.upper.identified, false, "rank 2011 lies above the 2010 survivors");

  const releasable = buildEnsembleConditioning(
    conditioningInput({ validCount: SAMPLED_DRAWS - 37, nDraws: SAMPLED_DRAWS }),
  );
  assert.equal(releasable.stage, "footnote");
  assert.equal(releasable.adoptableAsSource, true);

  const closed = buildEnsembleConditioning(
    conditioningInput({ validCount: SAMPLED_DRAWS - 38, nDraws: SAMPLED_DRAWS }),
  );
  assert.notEqual(closed.stage, "blocked-as-source");
  assert.equal(closed.adoptableAsSource, false);
  assert.ok(
    closed.messages.some((message) => message.includes("NOT identified")),
    `the conditioning must name the unreached rank: ${closed.messages.join(" | ")}`,
  );
});

// ---------------------------------------------------------------------------
// Rounding invents no rank
// ---------------------------------------------------------------------------

test("stabilized rank: rounding invents no rank - for N = 1 ... 8192 and every r the rule only tightens, and is looser than the former rule in four documented pairs only", () => {
  // The rule WITHOUT the unrounded condition (the first version of this
  // change), closed form: rounded L and U, survivor ranks L - r and U.
  const pUpper = 1 - RECOVERY_OUTER_QUANTILE_LEVEL;
  const roundedOnly = (drawCount: number, rejected: number): boolean => {
    const p = RECOVERY_OUTER_QUANTILE_LEVEL;
    const lower = Math.round(Math.ceil(p * drawCount) - 2 * Math.sqrt(drawCount * p * (1 - p)));
    const upper = Math.round(Math.ceil(pUpper * drawCount) + 2 * Math.sqrt(drawCount * pUpper * (1 - pUpper)));
    return lower - rejected >= 1 && upper <= drawCount - rejected;
  };

  // Every pair, no thinning: the sweep runs in about a second.
  const looserThanFormer: string[] = [];
  const tightened: string[] = [];
  for (let drawCount = 1; drawCount <= 8192; drawCount += 1) {
    for (let rejected = 0; rejected <= drawCount; rejected += 1) {
      const now = outerSurvivorEdges(drawCount, rejected).identified;
      const before = roundedOnly(drawCount, rejected);
      if (now && !before) assert.fail(`N = ${drawCount}, r = ${rejected}: the unrounded condition may only tighten`);
      if (!now && before) tightened.push(`${drawCount}/${rejected}`);
      if (now && !formerOuterRule(rejected, drawCount).released) looserThanFormer.push(`${drawCount}/${rejected}`);
    }
  }

  // What the condition closes: 43 pairs, all at r = 0, all N <= 200 - the
  // complete sample does not reach its own unrounded rank there.
  const atZero = (from: number, to: number): string[] => Array.from({ length: to - from + 1 }, (_unused, index) => `${from + index}/0`);
  assert.deepEqual(tightened, [...atZero(1, 2), ...atZero(121, 125), ...atZero(165, 200)]);
  for (const drawCount of [1, 2, 121, 165, 200]) {
    const edges = outerSurvivorEdges(drawCount, 0);
    assert.equal(edges.identified, false, `N = ${drawCount}, r = 0`);
    assert.ok(edges.lower.stabilizedRankUnrounded < 1, `N = ${drawCount}: unrounded lower rank ${edges.lower.stabilizedRankUnrounded}`);
    assert.ok(edges.lower.stabilizedRank >= 1, `N = ${drawCount}: rounding alone would have invented rank ${edges.lower.stabilizedRank}`);
  }
  // N = 2 in numbers: 1 - 2 sqrt(2 * 0.025 * 0.975) = 0.558 rounds to rank 1.
  // 1e-12: one square root of an exact product, noise near 1e-16.
  assert.ok(Math.abs(outerSurvivorEdges(2, 0).lower.stabilizedRankUnrounded - (1 - 2 * Math.sqrt(0.04875))) <= 1e-12);

  // What stays looser than the former rule: four pairs, N = 204 ... 207 at
  // r = 1. There the complete sample reaches its unrounded rank (1.51 ... 1.54),
  // the conventional rounding quotes it at rank 2 - exactly the edge the former
  // rule itself released for the same N without rejection - and survivor rank
  // 1 encloses it for every rejected value. The former rule refused only
  // because its recomputed censored-level rank fell to 0.955 ... 0.991.
  assert.deepEqual(looserThanFormer, ["204/1", "205/1", "206/1", "207/1"]);
  for (const drawCount of [204, 205, 206, 207]) {
    const edges = outerSurvivorEdges(drawCount, 1);
    assert.ok(edges.lower.stabilizedRankUnrounded >= 1, `N = ${drawCount}: ${edges.lower.stabilizedRankUnrounded}`);
    assert.equal(edges.lower.stabilizedRank, 2);
    assert.equal(edges.lower.survivorRank, 1);
    const formerLossless = formerOuterRule(0, drawCount);
    assert.equal(formerLossless.released, true);
    assert.equal(formerLossless.lower, 2, `N = ${drawCount}: the former rule's own lossless edge`);
  }

  // N = 2048 is untouched: identified exactly for r <= 37.
  for (let rejected = 0; rejected <= 60; rejected += 1) {
    assert.equal(outerSurvivorEdges(SAMPLED_DRAWS, rejected).identified, rejected <= 37, `N = 2048, r = ${rejected}`);
  }
});

// ---------------------------------------------------------------------------
// The enclosure, exact
// ---------------------------------------------------------------------------

test("stabilized rank: survivor ranks 38 - r and 2011 enclose the complete sample's ranks 38 and 2011 with tolerance 0, whichever values are removed", () => {
  // On the ramp 1 ... 2048 every value IS its rank, so the complete sample's
  // stabilized band is exactly [38, 2011] and every comparison below is an
  // integer comparison: tolerance 0.
  const complete = rankRamp(SAMPLED_DRAWS);
  const completeLower = complete[38 - 1];
  const completeUpper = complete[2011 - 1];
  assert.equal(completeLower, 38);
  assert.equal(completeUpper, 2011);

  // The two extreme removals at the boundary: the 37 smallest values, then the
  // 37 largest. Each one pushes exactly one edge onto the complete sample's
  // own order statistic.
  const withoutBottom = complete.slice(37);
  const bottom = computeStabilizedQuantityInterval(withoutBottom, 1024, "w0x", RECOVERY_RANK_ERROR_SHIFT_SIGMA, 37);
  assert.equal(bottom.outerEdgesIdentified, true);
  assert.equal(bottom.q025, 38, "the lowest survivor IS the complete sample's rank 38");
  assert.equal(bottom.q975, 2048);
  assert.ok(bottom.q025 <= completeLower && bottom.q975 >= completeUpper, `bottom removal ${bottom.q025} / ${bottom.q975}`);

  const withoutTop = complete.slice(0, SAMPLED_DRAWS - 37);
  const top = computeStabilizedQuantityInterval(withoutTop, 1024, "w0x", RECOVERY_RANK_ERROR_SHIFT_SIGMA, 37);
  assert.equal(top.outerEdgesIdentified, true);
  assert.equal(top.q025, 1);
  assert.equal(top.q975, 2011, "the survivor of rank 2011 IS the complete sample's rank 2011");
  assert.ok(top.q025 <= completeLower && top.q975 >= completeUpper, `top removal ${top.q025} / ${top.q975}`);

  // The former rule quoted survivor ranks 7 and 2005 at r = 37 (closed form in
  // `formerOuterRule`): 44 above 38 after the bottom removal, 2005 below 2011
  // after the top removal - each an edge narrower than the complete sample's.
  const former = formerOuterRule(37);
  assert.equal(former.lower, 7);
  assert.equal(former.upper, 2005);
  assert.equal(former.released, true);
  assert.ok(withoutBottom[former.lower - 1] > completeLower, "the former lower edge violates the enclosure");
  assert.ok(withoutTop[former.upper - 1] < completeUpper, "the former upper edge violates the enclosure");

  // Every other removal pattern is enclosed as well: 38 values of r, eight
  // deterministic random removal sets each.
  for (let rejected = 0; rejected <= 37; rejected += 1) {
    for (let seed = 1; seed <= 8; seed += 1) {
      const random = mulberry32(rejected * 1000 + seed);
      const removed = new Set<number>();
      while (removed.size < rejected) removed.add(Math.floor(random() * SAMPLED_DRAWS));
      const survivors = complete.filter((_value, index) => !removed.has(index));
      const band = computeStabilizedQuantityInterval(survivors, 1024, "w0x", RECOVERY_RANK_ERROR_SHIFT_SIGMA, rejected);
      assert.equal(band.outerEdgesIdentified, true, `r = ${rejected}, seed ${seed}`);
      assert.ok(
        band.q025 <= completeLower && band.q975 >= completeUpper,
        `r = ${rejected}, seed ${seed}: band ${band.q025} / ${band.q975} does not enclose 38 / 2011`,
      );
    }
  }
});

// ---------------------------------------------------------------------------
// The worst case, recomputed by recurrence
// ---------------------------------------------------------------------------

test("stabilized rank: with every rejection below the lower population edge, release-and-miss stays at the complete-sample value", () => {
  // Each draw falls below the population 2.5 % quantile with p = 0.025. In the
  // worst case a share f of the population - all of it below that quantile -
  // is rejected: r ~ Bin(N, f), and given r the survivors below the quantile
  // are k ~ Bin(N - r, (p - f) / (1 - f)). The released lower edge misses the
  // population quantile when fewer than its survivor rank lie below it:
  //   P = sum over released r of P(r) * P(k <= rank(r) - 1).
  // Absolute tolerance 1e-12: the sums run over at most ~2000 positive terms
  // below 1, so their rounding stays near 1e-15; the effects are 1e-2.
  const p = RECOVERY_OUTER_QUANTILE_LEVEL;
  const releaseAndMiss = (f: number, rule: (rejected: number) => { released: boolean; rank: number }): number => {
    const draws = binomialPmf(SAMPLED_DRAWS, f);
    let total = 0;
    for (let rejected = 0; rejected <= SAMPLED_DRAWS; rejected += 1) {
      if (draws[rejected] === 0) continue;
      const { released, rank } = rule(rejected);
      if (!released) continue;
      total += draws[rejected] * binomialCdf(SAMPLED_DRAWS - rejected, (p - f) / (1 - f), rank - 1);
    }
    return total;
  };
  // The production rule: `outerSurvivorEdges` decides release and rank.
  const current = (rejected: number) => {
    const edges = outerSurvivorEdges(SAMPLED_DRAWS, rejected);
    return { released: edges.identified, rank: edges.lower.survivorRank };
  };
  // The former rule, for the contrast the decision quotes.
  const former = (rejected: number) => {
    const rule = formerOuterRule(rejected);
    return { released: rule.released, rank: rule.lower };
  };

  const baseline = binomialCdf(SAMPLED_DRAWS, p, 38 - 1);
  assert.ok(Math.abs(baseline - 0.022176485586619745) <= 1e-12, `complete-sample miss ${baseline}`);
  assert.ok(Math.abs(releaseAndMiss(0, current) - 0.022176485586619745) <= 1e-12);

  const cases = [
    { f: 0.01, formerValue: 0.04873905734278501, currentValue: 0.022176485586621004 },
    { f: 0.02, formerValue: 0.1376123232297027, currentValue: 0.022176485586622177 },
    { f: 0.0225, formerValue: 0.1945529117281329, currentValue: 0.022176485586620418 },
  ];
  for (const { f, formerValue, currentValue } of cases) {
    const now = releaseAndMiss(f, current);
    const before = releaseAndMiss(f, former);
    assert.ok(Math.abs(now - currentValue) <= 1e-12, `f = ${f}: release-and-miss ${now}, expected ${currentValue}`);
    assert.ok(Math.abs(now - baseline) <= 1e-12, `f = ${f}: ${now} is not the complete-sample value ${baseline}`);
    assert.ok(Math.abs(before - formerValue) <= 1e-12, `f = ${f}: former rule ${before}, expected ${formerValue}`);
  }
});

// ---------------------------------------------------------------------------
// The inner edges follow the same rule
// ---------------------------------------------------------------------------

test("stabilized rank: q16 and q84 sit at survivor ranks 295 - r and 1754, identified up to 294 rejections", () => {
  const at100 = survivorEdgePair(RECOVERY_INNER_LOWER_LEVEL, RECOVERY_INNER_UPPER_LEVEL, SAMPLED_DRAWS, 100);
  assert.equal(at100.lower.survivorRank, 195);
  assert.equal(at100.upper.survivorRank, 1754);
  assert.equal(at100.identified, true);
  // The former survivor-only ranks at r = 100 were 280 and 1669: 1948
  // survivors, ceil(311.68) = 312 - 32.36 and ceil(1636.32) = 1637 + 32.36.
  const survivorsAt100 = SAMPLED_DRAWS - 100;
  const survivorSigma = 2 * Math.sqrt(survivorsAt100 * 0.16 * 0.84);
  assert.equal(Math.round(Math.ceil(0.16 * survivorsAt100) - survivorSigma), 280);
  assert.equal(Math.round(Math.ceil(0.84 * survivorsAt100) + survivorSigma), 1669);

  // On the rank ramp the inner edges enclose the complete sample's 295 and
  // 1754 exactly, both removal directions, tolerance 0.
  const complete = rankRamp(SAMPLED_DRAWS);
  const withoutBottom = computeStabilizedQuantityInterval(complete.slice(100), 1024, "w0x", RECOVERY_RANK_ERROR_SHIFT_SIGMA, 100);
  assert.equal(withoutBottom.innerEdgesIdentified, true);
  assert.equal(withoutBottom.q16, 295);
  assert.equal(withoutBottom.q84, 1854);
  const withoutTop = computeStabilizedQuantityInterval(
    complete.slice(0, SAMPLED_DRAWS - 100),
    1024,
    "w0x",
    RECOVERY_RANK_ERROR_SHIFT_SIGMA,
    100,
  );
  assert.equal(withoutTop.q16, 195);
  assert.equal(withoutTop.q84, 1754);

  // The boundary: 294 identified, 295 not.
  assert.equal(survivorEdgePair(RECOVERY_INNER_LOWER_LEVEL, RECOVERY_INNER_UPPER_LEVEL, SAMPLED_DRAWS, 294).identified, true);
  const at295 = survivorEdgePair(RECOVERY_INNER_LOWER_LEVEL, RECOVERY_INNER_UPPER_LEVEL, SAMPLED_DRAWS, 295);
  assert.equal(at295.lower.identified, false);
  assert.equal(at295.upper.identified, false);

  // Past it, q16 and q84 are the survivors' own stabilized quantiles - a
  // flagged diagnosis conditional on survival: 1753 survivors,
  // ceil(280.48) = 281 - 2 sqrt(1753 * 0.1344) = 250.30 -> rank 250, and
  // ceil(1472.52) = 1473 + 30.70 = 1503.70 -> rank 1504.
  const past = computeStabilizedQuantityInterval(complete.slice(295), 1024, "w0x", RECOVERY_RANK_ERROR_SHIFT_SIGMA, 295);
  assert.equal(past.innerEdgesIdentified, false);
  assert.equal(past.q16, complete.slice(295)[250 - 1]);
  assert.equal(past.q84, complete.slice(295)[1504 - 1]);
  // The outer edges are long gone there, so nothing is released anyway; the
  // inner edges never steer the release.
  assert.equal(past.outerEdgesIdentified, false);

  // The unrounded condition holds for the inner edges too. It can only close
  // r = 0: an unrounded lower rank below 1 rounds to at most 1, so L - r >= 1
  // already failed for every r > 0 (the upper side likewise). Over N = 1 ...
  // 8192 it closes exactly N = 19 ... 22, 30 and 31 - flags only, the values
  // at r = 0 are the survivors' own quantiles either way.
  const innerClosed: number[] = [];
  for (let drawCount = 1; drawCount <= 8192; drawCount += 1) {
    const pair = survivorEdgePair(RECOVERY_INNER_LOWER_LEVEL, RECOVERY_INNER_UPPER_LEVEL, drawCount, 0);
    const roundedOnly = pair.lower.stabilizedRank >= 1 && pair.upper.stabilizedRank <= drawCount;
    if (pair.identified && !roundedOnly) assert.fail(`N = ${drawCount}: the unrounded condition may only tighten`);
    if (!pair.identified && roundedOnly) innerClosed.push(drawCount);
  }
  assert.deepEqual(innerClosed, [19, 20, 21, 22, 30, 31]);
});

// ---------------------------------------------------------------------------
// Counter-check: without losses nothing moves
// ---------------------------------------------------------------------------

test("zero rejections: the rank check is inert and the bands keep their numbers", () => {
  const values = ramp(SAMPLED_DRAWS, 0, 1);
  const interval = computeStabilizedQuantityInterval(values, 0.5, "w0x");

  // ceil(0.025 * 2048) = 52 and ceil(0.975 * 2048) = 1997 are the unshifted
  // ranks; the rank sigma sqrt(2048 * 0.025 * 0.975) = 7.065409, two of them
  // shift the edges to 37.869 and 2011.131 - both inside [1, 2048].
  const rankSigma = Math.sqrt(SAMPLED_DRAWS * 0.025 * 0.975);
  assert.ok(Math.abs(rankSigma - 7.065409) <= 1e-6, `rank sigma ${rankSigma}`);
  assert.equal(interval.outerEdgesIdentified, true);

  // Ranking 37.869 gives rank 38, that is values[37] = 37/2047; 1e-12 is ten
  // decades below the one-rank distance 4.9e-4 and far above the 1e-16 noise
  // of a quotient of two small integers.
  assert.ok(Math.abs(interval.q025 - 37 / 2047) <= 1e-12, `q025 ${interval.q025}`);
  assert.ok(Math.abs(interval.q975 - 2010 / 2047) <= 1e-12, `q975 ${interval.q975}`);
  // The rank error is still measured against the unshifted order statistic of
  // the same level: rank 52 against rank 38 is 14 ranks = 14/2047.
  assert.ok(Math.abs((interval.rankError ?? Number.NaN) - 14 / 2047) <= 1e-12, `rankError ${interval.rankError}`);

  const conditioning = buildEnsembleConditioning(conditioningInput({}));
  assert.equal(conditioning.adoptableAsSource, true);
  assert.equal(conditioning.uncertaintyStatus, "complete");
  assert.ok(!conditioning.messages.some((message) => message.includes("NOT identified")));
});

// ---------------------------------------------------------------------------
// Which existing expectation moves
// ---------------------------------------------------------------------------

test("movement: against the former rule the outer ranks move only for r = 5 ... 45 and from 52 on, the release only for r = 38 ... 46", () => {
  // Recomputed, not asserted: `formerOuterRule` is the closed form of the
  // replaced rule, `outerSurvivorEdges` the production one, both displayed the
  // way the band builder clamps them.
  const moved: number[] = [];
  const flipped: number[] = [];
  for (let rejected = 0; rejected <= 60; rejected += 1) {
    const survivors = SAMPLED_DRAWS - rejected;
    const now = outerSurvivorEdges(SAMPLED_DRAWS, rejected);
    const shownLower = Math.min(survivors, Math.max(1, now.lower.survivorRank));
    const shownUpper = Math.min(survivors, Math.max(1, now.upper.survivorRank));
    const before = formerOuterRule(rejected);
    if (shownLower !== before.lower || shownUpper !== before.upper) moved.push(rejected);
    if (now.identified !== before.released) flipped.push(rejected);
    assert.equal(now.identified, rejected <= 37, `identification at r = ${rejected}`);
  }
  const range = (from: number, to: number): number[] => Array.from({ length: to - from + 1 }, (_unused, index) => from + index);
  assert.deepEqual(moved, [...range(5, 45), ...range(52, 60)]);
  assert.deepEqual(flipped, range(38, 46));

  // The survivor-band configuration of `recovery-covariance-bands.test.ts`:
  // 48 rejections, 2000 surviving values. Survivor rank 38 - 48 = -10 and
  // rank 2011 of 2000 - not identified, under the former rule as now.
  const edges = outerSurvivorEdges(SAMPLED_DRAWS, 48);
  assert.equal(edges.lower.survivorRank, -10);
  assert.equal(edges.upper.survivorRank, 2011);
  assert.equal(edges.identified, false);
  const interval = computeStabilizedQuantityInterval(
    new Array<number>(2000).fill(1),
    1,
    "w0x",
    RECOVERY_RANK_ERROR_SHIFT_SIGMA,
    48,
  );
  // The value stays a point - and does not count as a population statement.
  assert.equal(interval.q025, 1);
  assert.equal(interval.q975, 1);
  assert.equal(interval.outerEdgesIdentified, false);
});

// ---------------------------------------------------------------------------
// The measured beam quality factor is never withheld by these reasons
// ---------------------------------------------------------------------------

test("beam quality: the measured M2 band is never withheld by the geometry rank condition", () => {
  const rejected = 50;
  const survivors = SAMPLED_DRAWS - rejected;

  // The measured M2 travels with EVERY valid measurement draw, so its band is
  // built without a rejected share: the geometry loss can neither narrow nor
  // refuse it. Both edges stay on observed measurement ranks.
  const m2Band = computeStabilizedQuantityInterval(
    new Array(SAMPLED_DRAWS).fill(1.4),
    1.4,
    "m2x",
    RECOVERY_RANK_ERROR_SHIFT_SIGMA,
    0,
  );
  assert.equal(m2Band.outerEdgesIdentified, true);
  assert.equal(m2Band.q025, 1.4);
  assert.equal(m2Band.q975, 1.4);
  assert.equal(m2Band.spreadRelative, 0);

  // The same run as a geometry band loses the outer edge - and the
  // conditioning still reports the beam quality factor as untouched and never
  // names it as a reason.
  const geometryBand = computeStabilizedQuantityInterval(
    new Array(survivors).fill(1),
    1,
    "w0x",
    RECOVERY_RANK_ERROR_SHIFT_SIGMA,
    rejected,
  );
  assert.equal(geometryBand.outerEdgesIdentified, false);

  const conditioning = buildEnsembleConditioning(
    conditioningInput({ validCount: survivors, nDraws: SAMPLED_DRAWS }),
  );
  assert.equal(conditioning.adoptableAsSource, false);
  assert.equal(conditioning.m2Spread, 0);
  assert.ok(
    !conditioning.messages.some((message) => message.includes("M2")),
    `no reason may withhold the beam quality factor: ${conditioning.messages.join(" | ")}`,
  );
});

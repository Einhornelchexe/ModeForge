import { dmath } from "../../core/src/index.ts";
import {
  CONDITIONING_FOOTNOTE_MAX,
  CONDITIONING_TARGET_WAIST_SPREAD,
  CONDITIONING_WARNING_MAX,
  classifyRecoveryStage,
  type PositionBoundReason,
  type RecoveryConditioning,
  type RecoveryConditioningAxis,
  type RecoveryConditioningStage,
  type TrainApertureCheck,
  type TrainUncertaintySourceName,
} from './deembed.ts';
import type {
  RecoveryBandsProduct,
  RecoveryIntervalKey,
  RecoveryQuantityInterval,
  RecoverySamplingErrors,
} from './recovery-contracts.ts';

// ============================================================================
// Recovery Conditioning & Separated Diagnostic Bands (Stage 3 - Lane U)
//
// Plan reference: Plan/MESSSTRECKE_RUECKRECHNUNG_PLAN v2.md, Section "Stufe 3",
// under the heading "Beiträge kombinieren: Entscheidung gegen die naive
// Quadratsumme" - combining the contributions: the decision against the naive
// sum of squares. The heading is quoted in the plan's own wording because that
// is what locates the section in that document.
//
// Naive sum of squares of local contributions is strictly forbidden (E-02).
// Full non-linear propagation is evaluated for three diagnostically separated
// products:
// 1. Measurement alone: measured draws through nominal train.
// 2. Train alone: nominal measurement fit through geometry draws.
// 3. Combined: measured draws mapped through standardized geometry draws.
//
// Marginal quantiles (q16, q84, q025, q975) are evaluated per axis and stabilized
// outward by two binomial standard deviations of the rank.
// Non-linear waist spread references the nominal waist:
//   waistSpread = max(|q025 - wNom|, |q975 - wNom|) / wNom
// Position spread references the nominal waist position in mm:
//   positionSpreadMm = max(|q025 - zNom|, |q975 - zNom|)
//
// Every band is built from the draws that SURVIVED the non-linear mapping.
// That is a conditioning and not a detail: a rejected draw has no mapped value,
// and nothing is known about where it would have landed. The rank
// stabilization is therefore computed on the COMPLETE sample of N draws first
// - stabilized ranks L (lower) and U (upper), rounded as always - and only then
// located among the n = N - r survivors: the lower edge sits at survivor rank
// L - r, the upper edge keeps survivor rank U (`survivorEdgeRank`).
//
// Two statements have to be kept apart:
//
// 1. A DETERMINISTIC statement about the sample. Whichever r values were
//    removed, at least L - r of the complete sample's L smallest values
//    survive, so the survivor of rank L - r lies at or below the complete
//    sample's order statistic of rank L; and removing values can only push the
//    survivor of rank U up, never below the complete sample's rank U. The
//    released band therefore encloses the stabilized band of the complete
//    sample - for every distribution of the rejections, with no assumption
//    about why a draw was rejected.
// 2. A STATISTICAL statement about the population, which no finite sample can
//    turn into a certainty. The stabilized band of the complete sample still
//    misses a population quantile with a residual probability (for 2048 draws
//    about 2.2 % per outer edge); rejections do not raise that probability,
//    but nothing here claims the band is never narrower than the truth.
//
// Both edges are identified exactly while 1 <= L - r and U <= n - and, so that
// rounding never invents a rank for a small N, while the UNROUNDED ranks lie in
// 1 ... N (inert for N = 2048). Past that the
// sample does not reach the rank; the quoted edge is then the survivor minimum
// (or maximum), a flagged survivor diagnosis, and the conditioning withholds
// adoption instead of clamping the problem away.
// ============================================================================

export const RECOVERY_RANK_ERROR_SHIFT_SIGMA = 2;

/**
 * Outer two-sided tail level of the release-effective band: 2.5 % per side.
 * A contract value, because the survival conditioning is a statement about
 * exactly this level.
 */
export const RECOVERY_OUTER_QUANTILE_LEVEL = 0.025;

/**
 * Compare two conditioning stages: 'footnote' < 'warning' < 'blocked-as-source'.
 */
export function stageMax(
  a: RecoveryConditioningStage,
  b: RecoveryConditioningStage,
): RecoveryConditioningStage {
  if (a === 'blocked-as-source' || b === 'blocked-as-source') return 'blocked-as-source';
  if (a === 'warning' || b === 'warning') return 'warning';
  return 'footnote';
}

/** Inner (one-sigma-like) levels of every band: 16 % and 84 %. */
export const RECOVERY_INNER_LOWER_LEVEL = 0.16;
export const RECOVERY_INNER_UPPER_LEVEL = 0.84;

/**
 * ONE edge of a stabilized band, located among the survivors.
 *
 * The stabilization belongs to the COMPLETE sample: `stabilizedRank` is
 * round(ceil(level N) -/+ sigma sqrt(N level (1 - level))) over all N draws,
 * rejected ones included - L for a lower edge, U for an upper one. After ANY r
 * draws are removed, the survivor of rank L - r lies at or below the complete
 * sample's rank L, and the survivor of rank U at or above its rank U; that is
 * `survivorRank`. `identified` is true exactly while that rank is an observed
 * survivor rank, 1 ... n, AND the UNROUNDED stabilized rank of the complete
 * sample lies in 1 ... N.
 *
 * The second condition exists because rounding must not invent a rank. For a
 * small N the unrounded rank can lie outside the complete sample - for N = 2,
 * 1 - 2 sqrt(2 * 0.025 * 0.975) = 0.558 - and rounding would still move it
 * onto rank 1, so the sample minimum would be quoted as a stabilized edge it
 * never was (it misses the population's 2.5 % quantile with probability
 * 0.975^2 = 0.95). With the unrounded rank held to 1 ... N the rule is never
 * looser than the one it replaced; for N = 2048 (37.87 and 2011.13) the
 * condition is inert.
 *
 * The counts are integers on purpose. A rank has to be computed from the draw
 * counts themselves; a count recovered from a rejected share would carry the
 * rounding of that share into the release decision. Counts that are not
 * non-negative integers with r <= N state no sample at all: every rank is then
 * NaN and the edge is not identified.
 */
export type RecoverySurvivorEdgeRank = {
  /** Quantile level of the edge, for example 0.025 or 1 - 0.025. */
  level: number;
  direction: 'lower' | 'upper';
  /** N: every sampled draw, the rejected ones included. */
  drawCount: number;
  /** r: draws that never reached the surviving sample. */
  rejectedCount: number;
  /** n = N - r: the draws the band is built from. */
  survivorCount: number;
  /** Unshifted rank ceil(level N) of the complete sample. */
  plainRank: number;
  /** Stabilized rank of the complete sample BEFORE rounding. */
  stabilizedRankUnrounded: number;
  /** Stabilized, rounded rank of the complete sample: L (lower) or U (upper). */
  stabilizedRank: number;
  /** Survivor rank of the stabilized edge: L - r (lower) or U (upper). */
  survivorRank: number;
  /** Survivor rank of the unshifted edge: ceil(level N) - r or ceil(level N). */
  plainSurvivorRank: number;
  /**
   * True exactly while `survivorRank` lies in 1 ... n and
   * `stabilizedRankUnrounded` in 1 ... N.
   */
  identified: boolean;
};

export function survivorEdgeRank(
  level: number,
  direction: 'lower' | 'upper',
  drawCount: number,
  rejectedCount: number,
  rankShiftSigma = RECOVERY_RANK_ERROR_SHIFT_SIGMA,
): RecoverySurvivorEdgeRank {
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
  // The same expression the lossless band has always used, so a run without
  // rejections keeps every rank bit for bit.
  const plainRank = Math.ceil(level * drawCount);
  const rankSigma = dmath.sqrt(drawCount * level * (1 - level));
  const stabilizedRankUnrounded =
    direction === 'lower' ? plainRank - rankShiftSigma * rankSigma : plainRank + rankShiftSigma * rankSigma;
  const stabilizedRank = Math.round(stabilizedRankUnrounded);
  const survivorRank = direction === 'lower' ? stabilizedRank - rejectedCount : stabilizedRank;
  const plainSurvivorRank = direction === 'lower' ? plainRank - rejectedCount : plainRank;
  // Rounding must not invent a rank the complete sample does not have.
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

/** Both edges of one level pair; `identified` only while BOTH are. */
export type RecoverySurvivorEdgePair = {
  lower: RecoverySurvivorEdgeRank;
  upper: RecoverySurvivorEdgeRank;
  identified: boolean;
};

export function survivorEdgePair(
  lowerLevel: number,
  upperLevel: number,
  drawCount: number,
  rejectedCount: number,
  rankShiftSigma = RECOVERY_RANK_ERROR_SHIFT_SIGMA,
): RecoverySurvivorEdgePair {
  const lower = survivorEdgeRank(lowerLevel, 'lower', drawCount, rejectedCount, rankShiftSigma);
  const upper = survivorEdgeRank(upperLevel, 'upper', drawCount, rejectedCount, rankShiftSigma);
  return { lower, upper, identified: lower.identified && upper.identified };
}

/**
 * The two OUTER edges (2.5 % and 97.5 %): the edges that decide the release.
 * For N = 2048 they sit at L = 38 and U = 2011, so both stay identified for
 * r <= 37 rejected draws and neither for r >= 38.
 */
export function outerSurvivorEdges(
  drawCount: number,
  rejectedCount: number,
  rankShiftSigma = RECOVERY_RANK_ERROR_SHIFT_SIGMA,
): RecoverySurvivorEdgePair {
  return survivorEdgePair(
    RECOVERY_OUTER_QUANTILE_LEVEL,
    1 - RECOVERY_OUTER_QUANTILE_LEVEL,
    drawCount,
    rejectedCount,
    rankShiftSigma,
  );
}

/**
 * Stabilized interval of one quantity together with the provenance of its
 * outer edges.
 *
 * `rankError` is the largest physical distance the outward rank stabilization
 * caused at an outer edge, measured against the UNSHIFTED order statistic of
 * the very same level - the quantity the name promises. The half bandwidth of
 * the band is NOT a rank error: it is dominated by the width of the physical
 * distribution.
 */
export type RecoveryStabilizedInterval = RecoveryQuantityInterval & {
  /** r / N: share of the sampled draws that never reached this sample. */
  rejectedFraction?: number;
  /**
   * True exactly while both outer edges sit on observed survivor ranks, L - r
   * and U (see `survivorEdgeRank`); the band then encloses the stabilized band
   * of the complete sample whatever values were rejected. False means the edge
   * value is the survivor minimum (or maximum): a survivor diagnosis, quoted
   * for completeness and never released.
   */
  outerEdgesIdentified?: boolean;
  /**
   * The same statement for the inner edges q16 and q84. False means they are
   * the stabilized quantiles of the survivors alone - a diagnosis conditional
   * on survival. The inner edges never steer the release either way.
   */
  innerEdgesIdentified?: boolean;
  /** Physical shift of the outward rank stabilization at the lower outer edge. */
  rankShiftLower?: number;
  /** Physical shift of the outward rank stabilization at the upper outer edge. */
  rankShiftUpper?: number;
};

/**
 * Computes stabilized quantile interval for a physical quantity using order statistics.
 * Rank boundaries are shifted outward by two binomial standard deviations (Plan line 220).
 *
 * `values` are the n SURVIVING draws and `rejectedCount` the integer number r of
 * draws that never reached them, so the complete sample holds N = n + r draws.
 * The stabilization is computed on those N draws and every edge is quoted at its
 * survivor rank (`survivorEdgeRank`): L - r below, U above. The band then
 * encloses the stabilized band of the complete sample for every distribution of
 * the rejections - a statement about the sample; the residual probability that
 * the complete sample's own stabilized band misses the population quantile
 * stays what it is.
 *
 * Outside the identified range the outer edges are the survivor minimum and
 * maximum and `outerEdgesIdentified` is false: reported, never released. The
 * inner edges fall back to the stabilized quantiles of the survivors alone and
 * `innerEdgesIdentified` says so. With r = 0 every number is the one of the
 * lossless band.
 */
export function computeStabilizedQuantityInterval(
  values: Float64Array | number[],
  nominal: number,
  key: RecoveryIntervalKey,
  rankShiftSigma = RECOVERY_RANK_ERROR_SHIFT_SIGMA,
  rejectedCount = 0,
): RecoveryStabilizedInterval {
  const count = values.length;
  const drawCount = count + rejectedCount;
  const rejectedFraction = rejectedCount === 0 ? 0 : drawCount > 0 ? rejectedCount / drawCount : Number.NaN;
  if (count === 0 || !Number.isFinite(nominal)) {
    return {
      nominal,
      q16: Number.NaN,
      q84: Number.NaN,
      q025: Number.NaN,
      q975: Number.NaN,
      rankError: Number.NaN,
      rejectedFraction,
      outerEdgesIdentified: false,
      innerEdgesIdentified: false,
    };
  }

  const sorted = values instanceof Float64Array ? values.slice().sort() : Float64Array.from(values).sort();

  /**
   * Nearest observed order statistic. The clamp is a display decision, never a
   * release decision: whenever it bites, the edge is not identified and the
   * conditioning withholds adoption. A rank that is no number at all (counts
   * that state no sample) quotes the extreme survivor on its own side.
   */
  const orderStatisticAt = (rank: number, direction: 'lower' | 'upper'): number => {
    if (!Number.isFinite(rank)) return direction === 'lower' ? sorted[0] : sorted[count - 1];
    return sorted[Math.min(count, Math.max(1, Math.round(rank))) - 1];
  };
  /**
   * Survivor-only stabilization: the quantile the survivors quote as if they
   * were the whole sample. Only used for an inner edge the complete-sample
   * rank no longer reaches, and flagged there.
   */
  const survivorConditionalOrderStatistic = (p: number, direction: 'lower' | 'upper'): number => {
    const rank = Math.ceil(p * count);
    const rankSigma = dmath.sqrt(count * p * (1 - p));
    const shifted = direction === 'lower' ? rank - rankShiftSigma * rankSigma : rank + rankShiftSigma * rankSigma;
    return orderStatisticAt(shifted, direction);
  };
  const edgeValue = (edge: RecoverySurvivorEdgeRank): number => orderStatisticAt(edge.survivorRank, edge.direction);

  const outer = outerSurvivorEdges(drawCount, rejectedCount, rankShiftSigma);
  const inner = survivorEdgePair(
    RECOVERY_INNER_LOWER_LEVEL,
    RECOVERY_INNER_UPPER_LEVEL,
    drawCount,
    rejectedCount,
    rankShiftSigma,
  );

  const q16 = inner.lower.identified
    ? edgeValue(inner.lower)
    : survivorConditionalOrderStatistic(RECOVERY_INNER_LOWER_LEVEL, 'lower');
  const q84 = inner.upper.identified
    ? edgeValue(inner.upper)
    : survivorConditionalOrderStatistic(RECOVERY_INNER_UPPER_LEVEL, 'upper');
  const q025 = edgeValue(outer.lower);
  const q975 = edgeValue(outer.upper);

  // The rank shift itself, in the unit of the quantity: the distance between
  // the shifted edge and the unshifted order statistic of the same level, both
  // located among the survivors by the same rule.
  const rankShiftLower = Math.abs(q025 - orderStatisticAt(outer.lower.plainSurvivorRank, 'lower'));
  const rankShiftUpper = Math.abs(q975 - orderStatisticAt(outer.upper.plainSurvivorRank, 'upper'));
  const rankError = Math.max(rankShiftLower, rankShiftUpper);

  const result: RecoveryStabilizedInterval = {
    nominal,
    q16,
    q84,
    q025,
    q975,
    rankError,
    rankShiftLower,
    rankShiftUpper,
    rejectedFraction,
    outerEdgesIdentified: outer.identified,
    innerEdgesIdentified: inner.identified,
  };

  if (key === 'w0x' || key === 'w0y') {
    result.spreadRelative = Math.max(Math.abs(q025 - nominal), Math.abs(q975 - nominal)) / nominal;
  } else if (key === 'z0x' || key === 'z0y') {
    result.spreadAbsoluteMm = Math.max(Math.abs(q025 - nominal), Math.abs(q975 - nominal));
  } else if (key === 'm2x' || key === 'm2y') {
    result.spreadRelative = Math.max(Math.abs(q025 - nominal), Math.abs(q975 - nominal)) / nominal;
  }

  return result;
}

export type DrawValuesCollection = {
  w0xMm: Float64Array | number[];
  w0yMm: Float64Array | number[];
  z0xMm: Float64Array | number[];
  z0yMm: Float64Array | number[];
  m2x: Float64Array | number[];
  m2y: Float64Array | number[];
};

export type NominalValuesCollection = {
  w0xMm: number;
  w0yMm: number;
  z0xMm: number;
  z0yMm: number;
  m2x: number;
  m2y: number;
};

/**
 * Builds the complete 6-quantity marginal quantile bands for one product.
 *
 * Lossless by construction: it is the builder for a sample in which nothing
 * was rejected. A caller that has to state rejected draws builds the
 * geometry-carrying quantities through `computeStabilizedQuantityInterval`
 * directly, with the integer rejected count, because a quantity that travels
 * with every draw (the measured M2) must never inherit the losses of a
 * quantity the geometry can remove.
 */
export function buildRecoveryBandsProduct(
  nominal: NominalValuesCollection,
  draws: DrawValuesCollection,
  rankShiftSigma = RECOVERY_RANK_ERROR_SHIFT_SIGMA,
): RecoveryBandsProduct {
  return {
    w0x: computeStabilizedQuantityInterval(draws.w0xMm, nominal.w0xMm, 'w0x', rankShiftSigma),
    w0y: computeStabilizedQuantityInterval(draws.w0yMm, nominal.w0yMm, 'w0y', rankShiftSigma),
    z0x: computeStabilizedQuantityInterval(draws.z0xMm, nominal.z0xMm, 'z0x', rankShiftSigma),
    z0y: computeStabilizedQuantityInterval(draws.z0yMm, nominal.z0yMm, 'z0y', rankShiftSigma),
    m2x: computeStabilizedQuantityInterval(draws.m2x, nominal.m2x, 'm2x', rankShiftSigma),
    m2y: computeStabilizedQuantityInterval(draws.m2y, nominal.m2y, 'm2y', rankShiftSigma),
  };
}

export type BuildConditioningInput = {
  nominalX: { w0Mm: number; z0Mm: number };
  nominalY: { w0Mm: number; z0Mm: number };
  nominalConditioningX: RecoveryConditioningAxis;
  nominalConditioningY: RecoveryConditioningAxis;
  combinedBands: RecoveryBandsProduct;
  trainBands: RecoveryBandsProduct;
  aperture: TrainApertureCheck;
  unquantified: TrainUncertaintySourceName[];
  undeterminedSensitivities: TrainUncertaintySourceName[];
  probeUsed: boolean;
  probeMm: number;
  validCount: number;
  nDraws: number;
  neededEntryZMm: number | null;
  neededEntryZReason?: PositionBoundReason | null;
  anyDrawClipped?: boolean;
  /**
   * A gate outside the conditioning already withholds adoption (unknown
   * dependence, unquantified geometry, unconfirmed axis model, unverified
   * measurement generation). It can only ever turn `adoptableAsSource` OFF;
   * nothing here can turn it on.
   */
  adoptionBlocked?: boolean;
};

/**
 * Combines diagnostic bands, evaluates binding laboratory axis, enforces policy gates,
 * and builds the certified `RecoveryConditioning` structure.
 *
 * The bands are built from the surviving draws. Their outer edges enclose the
 * stabilized band of the complete sample of `nDraws` draws exactly while both
 * survivor ranks L - r and U are observed ranks of the `validCount` survivors
 * (`outerSurvivorEdges`, r = nDraws - validCount, both integers). Past that the
 * conditioning names the edges as not identified and withholds adoption: a
 * point-shaped survivor band is not evidence of a small uncertainty, and
 * neither is an edge whose rank the sample does not reach. Inside it the
 * enclosure is a deterministic property of the sample; the residual
 * probability that the complete sample's band misses the population quantile
 * is not removed by it and is not claimed to be.
 */
export function buildEnsembleConditioning(input: BuildConditioningInput): RecoveryConditioning {
  const waistSpreadX = input.combinedBands.w0x.spreadRelative ?? 0;
  const waistSpreadY = input.combinedBands.w0y.spreadRelative ?? 0;
  const positionSpreadMmX = input.combinedBands.z0x.spreadAbsoluteMm ?? 0;
  const positionSpreadMmY = input.combinedBands.z0y.spreadAbsoluteMm ?? 0;

  const rawStageX = classifyRecoveryStage(waistSpreadX);
  const rawStageY = classifyRecoveryStage(waistSpreadY);

  const trainWaistSpreadX = input.trainBands.w0x.spreadRelative ?? 0;
  const trainWaistSpreadY = input.trainBands.w0y.spreadRelative ?? 0;
  const trainStageX = classifyRecoveryStage(trainWaistSpreadX);
  const trainStageY = classifyRecoveryStage(trainWaistSpreadY);
  const trainStage = stageMax(trainStageX, trainStageY);

  // Policy: stage follows larger axis value and cannot fall below train-alone stage (Plan line 221).
  let stageX = stageMax(rawStageX, trainStageX);
  let stageY = stageMax(rawStageY, trainStageY);

  // Aperture risk or undetermined sensitivities escalate footnote to warning.
  const escalate = input.aperture.status === 'risk' || input.undeterminedSensitivities.length > 0;
  if (escalate) {
    if (stageX === 'footnote') stageX = 'warning';
    if (stageY === 'footnote') stageY = 'warning';
  }

  // Sample losses: < 50% valid draws blocks the source.
  const validFraction = input.nDraws > 0 ? input.validCount / input.nDraws : 0;
  if (validFraction < 0.5) {
    stageX = 'blocked-as-source';
    stageY = 'blocked-as-source';
  }

  // Survival conditioning of the bands. A rejected draw has no mapped value,
  // and nothing is known about where it would have landed. The stabilization
  // is therefore taken on ALL nDraws draws and located among the survivors:
  // lower edge at survivor rank L - r, upper edge at U. Whatever the rejected
  // draws would have been, those survivors enclose the complete sample's
  // stabilized band - as long as the sample still has those ranks. When it
  // does not, the quoted edge is the extreme survivor and adoption is
  // withheld; nothing is clamped away. The counts go in as the integers they
  // are, never recovered from a share.
  const rejectedFraction = Math.min(1, Math.max(0, 1 - validFraction));
  const rejectedCount = input.nDraws - input.validCount;
  const outerEdges = outerSurvivorEdges(input.nDraws, rejectedCount);
  const outerEdgesIdentified = outerEdges.identified;

  let overallStage = stageMax(stageX, stageY);
  overallStage = stageMax(overallStage, trainStage);

  const bindingAxis: 'x' | 'y' = waistSpreadX >= waistSpreadY ? 'x' : 'y';
  const bindingWaistSpread = Math.max(waistSpreadX, waistSpreadY);
  const bindingPositionSpreadMm = Math.max(positionSpreadMmX, positionSpreadMmY);

  const messages: string[] = [];
  if (input.aperture.status === 'risk') {
    messages.push('the clear aperture leaves less than 1.5 beam radii: M2 stays an upper bound');
  }
  if (input.aperture.status === 'clipped' || input.anyDrawClipped) {
    messages.push('the measurement optic clips the beam');
  }
  if (input.unquantified.length > 0) {
    messages.push(`unquantified geometry sources: ${input.unquantified.join(', ')}`);
  }
  if (input.undeterminedSensitivities.length > 0) {
    messages.push(`sensitivities not determined: ${input.undeterminedSensitivities.join(', ')}`);
  }
  if (validFraction < 0.5) {
    messages.push(`less than 50 % valid draws retained (${input.validCount} / ${input.nDraws}): blocked`);
  } else if (validFraction < 0.95) {
    messages.push(`less than 95 % valid draws retained (${input.validCount} / ${input.nDraws}): review`);
  }
  if (rejectedFraction > 0) {
    const percent = (rejectedFraction * 100).toFixed(2);
    const { lower, upper } = outerEdges;
    const lost = `${rejectedCount} of ${input.nDraws} draws (${percent} %) were rejected`;
    if (!Number.isFinite(lower.survivorRank) || !Number.isFinite(upper.survivorRank)) {
      messages.push(
        `the outer band edges are NOT identified: the draw counts (${input.validCount} of ${input.nDraws} retained) state no sample the stabilized ranks could be located in`,
      );
    } else if (outerEdgesIdentified) {
      messages.push(
        `the outer band edges are survival-conditional: ${lost}; the rank stabilization is taken on all ${input.nDraws} draws (ranks ${lower.stabilizedRank} and ${upper.stabilizedRank}) and quoted at survivor ranks ${lower.survivorRank} and ${upper.survivorRank}, so the band encloses the stabilized band of the complete sample whatever the rejected draws would have been`,
      );
    } else {
      messages.push(
        `the outer band edges are NOT identified: ${lost}, and the survivor ranks ${lower.survivorRank} and ${upper.survivorRank} of the complete-sample stabilization (ranks ${lower.stabilizedRank} and ${upper.stabilizedRank} of ${input.nDraws}) do not both lie among the ${input.validCount} surviving draws; where a rank is not reached the quoted edge is the survivor minimum or maximum, a survivor diagnosis that releases no source`,
      );
    }
  }

  const axisConditioning = (axis: 'x' | 'y', stage: RecoveryConditioningStage, spread: number, posSpread: number): RecoveryConditioningAxis => {
    const nominalAxis = axis === 'x' ? input.nominalConditioningX : input.nominalConditioningY;
    return {
      axis,
      stage,
      waistSpread: spread,
      positionSpreadMm: posSpread,
      waistSensitivityPerMm: nominalAxis.waistSensitivityPerMm,
      positionSensitivityMmPerMm: nominalAxis.positionSensitivityMmPerMm,
      neededEntryZMm: nominalAxis.neededEntryZMm,
      neededEntryZReason: nominalAxis.neededEntryZReason,
      equivalentNeededEntryZMm: nominalAxis.equivalentNeededEntryZMm,
      contributions: nominalAxis.contributions,
      quantified: nominalAxis.quantified,
      unquantified: nominalAxis.unquantified,
      undeterminedSensitivities: nominalAxis.undeterminedSensitivities,
      probeUsedFor: nominalAxis.probeUsedFor,
      advice: nominalAxis.advice,
    };
  };

  const uncertaintyStatus: 'complete' | 'review' =
    input.unquantified.length > 0 ||
    input.undeterminedSensitivities.length > 0 ||
    overallStage !== 'footnote' ||
    validFraction < 0.95 ||
    rejectedFraction > 0 ||
    input.probeUsed
      ? 'review'
      : 'complete';

  // Any clipping or severe stage blocks adoption as active source beam. So do
  // outer edges whose survivor ranks the sample does not reach: such a band is
  // a statement about the survivors alone, not a band that encloses the
  // complete sample's stabilized band.
  const adoptableAsSource =
    input.adoptionBlocked !== true &&
    outerEdgesIdentified &&
    overallStage !== 'blocked-as-source' &&
    validFraction >= 0.5 &&
    input.aperture.status !== 'clipped' &&
    !input.anyDrawClipped;

  return {
    bindingAxis,
    stage: overallStage,
    waistSpread: bindingWaistSpread,
    positionSpreadMm: bindingPositionSpreadMm,
    neededEntryZMm: input.neededEntryZMm,
    neededEntryZReason: input.neededEntryZReason,
    thresholds: { footnoteMax: CONDITIONING_FOOTNOTE_MAX, warningMax: CONDITIONING_WARNING_MAX },
    targetWaistSpread: CONDITIONING_TARGET_WAIST_SPREAD,
    probeMm: input.probeMm,
    probeUsed: input.probeUsed,
    unquantified: input.unquantified,
    undeterminedSensitivities: input.undeterminedSensitivities,
    uncertaintyStatus,
    adoptableAsSource,
    m2Spread: 0,
    x: axisConditioning('x', stageX, waistSpreadX, positionSpreadMmX),
    y: axisConditioning('y', stageY, waistSpreadY, positionSpreadMmY),
    messages,
  };
}

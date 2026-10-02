import { dmath, umToMm, warning } from "../../core/src/index.ts";
import type { SimulationWarning } from "../../core/src/index.ts";
import type {
  CampaignCalibration,
  CausticAxisFit,
  CausticCampaignFit,
  CausticCampaignInput,
  CausticPlaneGroup,
} from "./contracts.ts";
import { campaignFitFingerprint, campaignFingerprintFromGroups, planeGroupFingerprint } from "./fingerprint.ts";
import { aggregateCausticPlaneGroup } from "./group.ts";
import { CAUSTIC_NULL_DRAWS, lackOfFit } from "./lof.ts";
import {
  campaignPlaneStatus as campaignPlaneStatusOf,
  capFitStatus,
  minFitStatus,
  type FitStatus,
  type PlaneStatus,
} from "./observation.ts";
import { KAPPA_R_BLOCKED, KAPPA_R_REVIEW, buildScaling, fitQuadratic } from "./scaling.ts";

/**
 * Caustic campaign fit (Pack-1-Plan v6 §5): s_j(z) = a z^2 + b z + c per
 * laboratory axis, the derived waist quantities, the physical and design gates
 * of §5.3, the lack-of-fit gate of §5.4 and the Plane->Fit rule of §3.3.
 */

/** M^2 point estimates below this are unphysical and block the axis (§5.3). */
export const M2_BOUNDARY_TOLERANCE = 1e-9;
/** Ready design (§5.3 / §11 policy table). */
export const READY_MIN_GROUPS = 10;
export const READY_MIN_NEAR = 4;
export const READY_MIN_FAR = 4;
export const READY_MIN_PER_SIDE = 3;
/** Fewer groups than this leave no lack-of-fit degrees of freedom (§5.3). */
export const MIN_GROUPS_FOR_FIT = 5;
/** WLS needs repeat bootstrap variances from at least this many frames (§5.2). */
export const WLS_MIN_FRAMES = 6;

/**
 * Fit-level reason: an included group does not carry the source product the
 * campaign asked for (§4.4, I-21). The `source` of a fit is a claim about the
 * second moments the fit consumed, so a request that cannot be honoured has to
 * be refused by name instead of being re-labelled on moments of another
 * product — in BOTH directions: a delivered request over intrinsic s is the
 * same lie as an intrinsic request over delivered s.
 */
export const SOURCE_PRODUCT_UNAVAILABLE = "source-product-unavailable";

/**
 * Fit-level reason: two included groups share the canonical key (zMm, groupId),
 * so the canonical group order — and with it every per-group aggregation seed —
 * would follow the input order and the same campaign would fit differently
 * (M-05 follow-up).
 */
export const DUPLICATE_GROUP_KEY = "duplicate-group-key";

/**
 * Fit-level reason: the caller handed in a campaign identity that is not the
 * one the included groups hash to (review Sol 6, 2026-09-25).
 *
 * The campaign fingerprint is the fit's own statement about the groups it
 * consumed. Taken over from the caller, it let a fit of one campaign carry the
 * identity of another, and the coupling gate then bound the archived evidence
 * of the old campaign to the new fit. The fit therefore always computes the
 * identity itself; a stated identity that agrees changes nothing, one that
 * disagrees is refused by name instead of being quietly replaced.
 */
export const CAMPAIGN_FINGERPRINT_MISMATCH = "campaign-fingerprint-mismatch";

/**
 * Fit-level reason: an included group states a fingerprint that is not the
 * hash of its own body.
 *
 * The campaign identity is a hash over the group fingerprints, so a stale one
 * is the same lever as a caller-supplied campaign identity: new moments under
 * the fingerprints of the old groups reproduce the old campaign identity. The
 * fit hashes every included body itself and refuses a group whose label says
 * something else.
 */
export const GROUP_FINGERPRINT_MISMATCH = "group-fingerprint-mismatch";

type AxisKey = "x" | "y";

type AxisSamples = {
  zMm: number[];
  sMm2: number[];
  varianceMm4: number[];
  framesPerGroup: number[];
};

function collectAxis(groups: readonly CausticPlaneGroup[], axis: AxisKey): AxisSamples {
  return {
    zMm: groups.map((group) => group.zMm),
    sMm2: groups.map((group) => group.s[axis].valueMm2),
    varianceMm4: groups.map((group) => group.s[axis].varianceMm4),
    framesPerGroup: groups.map((group) => Math.max(1, group.includedFrameIds.length)),
  };
}

function blockedAxisFit(axis: AxisKey, reasons: string[], planeStatus: PlaneStatus): CausticAxisFit {
  return {
    axis,
    a: Number.NaN,
    b: Number.NaN,
    c: Number.NaN,
    z0Mm: Number.NaN,
    w0Mm: Number.NaN,
    thetaRad: Number.NaN,
    zRMm: Number.NaN,
    m2: Number.NaN,
    m2CanonicalizedNominal: false,
    scaling: { zcMm: Number.NaN, zsMm: Number.NaN },
    kappaR: Number.NaN,
    rank: 0,
    lackOfFit: null,
    gates: {
      nGroups: 0,
      nNear: 0,
      nFar: 0,
      nBefore: 0,
      nAfter: 0,
      rankOk: false,
      conditionOk: false,
      physicalOk: false,
      lofOk: null,
      planesOk: planeStatus === "usable",
    },
    fitStatus: "blocked",
    reasons,
  };
}

function push(reasons: string[], reason: string): void {
  if (!reasons.includes(reason)) reasons.push(reason);
}

/**
 * Does one group carry the REQUESTED source product in its `s` block
 * (§4.4, I-21)?
 *
 * `aggregateCausticPlaneGroup` records in `sSource` which product fed the s
 * block and names a fallback with `delivered-unavailable`; a delivered upper
 * confidence bound is not an estimate of the delivered second moment and never
 * feeds s. For a DELIVERED request both halves are checked: the label AND the
 * product body. A group that claims `delivered-sample` while carrying no
 * estimate — a caller-built or tampered group — is just as unusable for a
 * labelled fit as one that honestly reports the fallback.
 *
 * The check runs for EVERY requested source, including `intrinsic`: delivered s
 * values under an intrinsic label would run both AXES on the delivered product
 * while the cross-moment diagnostic of the same fit reads the intrinsic one —
 * one fit, two products, one label. For an intrinsic request the label is the
 * only handle the group offers, because the intrinsic moments have no separate
 * product body to cross-check, so the label is what the fit reads.
 */
function carriesSourceProduct(
  group: CausticPlaneGroup,
  source: CausticCampaignInput["source"],
): boolean {
  if (group.s.x.sSource !== source || group.s.y.sSource !== source) return false;
  if (source === "intrinsic") return true;
  const product = source === "delivered-sample" ? group.delivered.sample : group.delivered.population;
  return product !== null && product.kind === "estimate";
}

/**
 * Canonical keys (zMm, groupId) that appear twice among the included groups
 * (M-05 follow-up). `orderPlaneGroups` cannot separate them, so their positions
 * — and with them the per-group seeds of the aggregation — follow the input
 * order, which moves the group fingerprints and the campaign fingerprint of the
 * SAME campaign. The key is not reconstructible from a group body once the seed
 * sits inside it, so the fit refuses the campaign by name instead of pretending
 * that the order was canonical.
 */
function duplicateGroupKeys(groups: readonly CausticPlaneGroup[]): string[] {
  const seen = new Set<string>();
  const duplicates: string[] = [];
  for (const group of groups) {
    const key = `z = ${group.zMm} mm, ${group.groupId}`;
    if (!seen.has(key)) {
      seen.add(key);
      continue;
    }
    if (!duplicates.includes(key)) duplicates.push(key);
  }
  return duplicates;
}

type FitAxisResult = {
  fit: CausticAxisFit;
  weightingUsed: "ols" | "wls";
};

function fitAxis(input: {
  axis: AxisKey;
  groups: readonly CausticPlaneGroup[];
  wavelengthMm: number;
  weighted: boolean;
  seed: number;
  planeStatus: PlaneStatus;
  draws: number;
  /**
   * Fit-level preconditions that failed before any arithmetic (source product
   * binding, canonical group key, campaign identity). A failed precondition blocks the axis with
   * those reasons and reports no numbers at all: second moments of another
   * product under the requested label are worse than a named refusal.
   */
  blockReasons: readonly string[];
  warnings: SimulationWarning[];
}): FitAxisResult {
  const { axis, groups, wavelengthMm, weighted, planeStatus, warnings } = input;
  const reasons: string[] = [];
  const samples = collectAxis(groups, axis);
  const nGroups = samples.zMm.length;

  if (nGroups === 0) {
    push(reasons, "no-eligible-plane");
    return { fit: blockedAxisFit(axis, reasons, planeStatus), weightingUsed: "ols" };
  }
  if (input.blockReasons.length > 0) {
    for (const reason of input.blockReasons) push(reasons, reason);
    return { fit: blockedAxisFit(axis, reasons, planeStatus), weightingUsed: "ols" };
  }
  const scaling = buildScaling(samples.zMm);
  if (!(scaling.zsMm > 0)) {
    push(reasons, "z-span-zero");
    push(reasons, "rank-deficient");
    return { fit: blockedAxisFit(axis, reasons, planeStatus), weightingUsed: "ols" };
  }
  if (nGroups < 3) {
    push(reasons, "groups-below-5");
    push(reasons, "rank-deficient");
    return { fit: blockedAxisFit(axis, reasons, planeStatus), weightingUsed: "ols" };
  }
  if (!samples.sMm2.every((value) => Number.isFinite(value))) {
    push(reasons, "aggregate-not-finite");
    return { fit: blockedAxisFit(axis, reasons, planeStatus), weightingUsed: "ols" };
  }

  const varianceUsable = samples.varianceMm4.every((value) => Number.isFinite(value) && value > 0);
  const useWeights = weighted && varianceUsable;
  const weightingUsed: "ols" | "wls" = useWeights ? "wls" : "ols";
  const weights = useWeights ? samples.varianceMm4.map((value) => 1 / value) : null;
  const fit = fitQuadratic(samples.zMm, samples.sMm2, weights);

  const rankOk = fit.rank === 3;
  if (!rankOk) push(reasons, "rank-deficient");
  const kappaR = fit.kappaR;
  const conditionBlocked = !(kappaR <= KAPPA_R_BLOCKED);
  const conditionOk = kappaR <= KAPPA_R_REVIEW;
  if (conditionBlocked) {
    push(reasons, "condition-blocked");
    warnings.push(
      warning("CAUSTIC_FIT_CONDITION", `axis ${axis}: kappa_R = ${kappaR} exceeds the blocking guard`, "error", {
        axis,
      }),
    );
  } else if (!conditionOk) {
    push(reasons, "condition-review");
    warnings.push(
      warning("CAUSTIC_FIT_CONDITION", `axis ${axis}: kappa_R = ${kappaR} exceeds the review guard`, "warning", {
        axis,
      }),
    );
  }

  const { a, b, c } = fit;
  const finiteParameters = Number.isFinite(a) && Number.isFinite(b) && Number.isFinite(c);
  const z0Mm = -b / (2 * a);
  const waistSquared = c - (b * b) / (4 * a);
  let physicalOk = finiteParameters && a > 0 && waistSquared > 0;
  if (!finiteParameters) push(reasons, "physical-nonfinite");
  else if (!(a > 0)) push(reasons, "physical-a-nonpositive");
  else if (!(waistSquared > 0)) push(reasons, "physical-waist-nonpositive");

  const w0Mm = physicalOk ? dmath.sqrt(waistSquared) : Number.NaN;
  let thetaRad = physicalOk ? dmath.sqrt(a) : Number.NaN;
  let m2 = physicalOk ? (Math.PI * w0Mm * thetaRad) / wavelengthMm : Number.NaN;
  let m2CanonicalizedNominal = false;
  if (physicalOk) {
    if (m2 < 1 - M2_BOUNDARY_TOLERANCE) {
      physicalOk = false;
      push(reasons, "m2-below-one");
      warnings.push(
        warning(
          "CAUSTIC_M2_BOUNDARY",
          `axis ${axis}: nominal M2 = ${m2} is below the diffraction limit and blocks the fit`,
          "error",
          { axis },
        ),
      );
    } else if (m2 < 1) {
      // [1 - 1e-9, 1): estimation noise across a hard physical bound. Keep w0
      // and pull theta onto the limit (§5.3, §6.2). a, b, c stay the raw fit.
      m2 = 1;
      thetaRad = wavelengthMm / (Math.PI * w0Mm);
      m2CanonicalizedNominal = true;
      push(reasons, "m2-canonicalized");
      warnings.push(
        warning(
          "CAUSTIC_M2_BOUNDARY",
          `axis ${axis}: nominal M2 sat within 1e-9 of the diffraction limit and was canonicalized to 1`,
          "info",
          { axis },
        ),
      );
    }
  }
  const zRMm = physicalOk ? w0Mm / thetaRad : Number.NaN;

  let nNear = 0;
  let nFar = 0;
  let nBefore = 0;
  let nAfter = 0;
  if (physicalOk) {
    // Reference designs place planes exactly on multiples of z_R, and z_R comes
    // out of the fit. Without a relative guard those planes land on either side
    // of the comparison by one ULP, which would make the near/far counts of a
    // textbook design non-reproducible. The guard is numerical, not a policy
    // change: it moves neither threshold by anything physically meaningful.
    const guard = 1e-9;
    for (const z of samples.zMm) {
      const distance = Math.abs(z - z0Mm);
      if (distance <= zRMm * (1 + guard)) nNear += 1;
      if (distance >= 2 * zRMm * (1 - guard)) nFar += 1;
      if (z < z0Mm) nBefore += 1;
      if (z > z0Mm) nAfter += 1;
    }
  }

  let lackOfFitResult: CausticAxisFit["lackOfFit"] = null;
  let lofOk: boolean | null = null;
  if (nGroups >= MIN_GROUPS_FOR_FIT && rankOk && !conditionBlocked && physicalOk) {
    if (!varianceUsable) {
      push(reasons, "lack-of-fit-unavailable");
      warnings.push(
        warning(
          "CAUSTIC_LACK_OF_FIT",
          `axis ${axis}: no determinable fit-point variance, the lack-of-fit gate cannot be evaluated`,
          "warning",
          { axis },
        ),
      );
    } else {
      lackOfFitResult = lackOfFit({
        zMm: samples.zMm,
        sMm2: samples.sMm2,
        varianceMm4: samples.varianceMm4,
        framesPerGroup: samples.framesPerGroup,
        fittedMm2: fit.fitted,
        weighted: useWeights,
        seed: input.seed,
        draws: input.draws,
      });
      lofOk = lackOfFitResult.passed;
      if (!lofOk) {
        push(reasons, "lack-of-fit");
        warnings.push(
          warning(
            "CAUSTIC_LACK_OF_FIT",
            `axis ${axis}: G = ${lackOfFitResult.G} exceeds tau = ${lackOfFitResult.tau}`,
            "warning",
            { axis },
          ),
        );
      }
    }
  }

  const distinctZ = new Set(samples.zMm).size;
  let fitGateStatus: FitStatus;
  if (nGroups < MIN_GROUPS_FOR_FIT || !rankOk || conditionBlocked || !physicalOk) {
    if (nGroups < MIN_GROUPS_FOR_FIT) push(reasons, "groups-below-5");
    fitGateStatus = "blocked";
  } else {
    if (nGroups < READY_MIN_GROUPS) push(reasons, "design-groups");
    if (distinctZ < READY_MIN_GROUPS) push(reasons, "design-duplicate-z");
    if (nNear < READY_MIN_NEAR || nFar < READY_MIN_FAR) push(reasons, "design-near-far");
    if (nBefore < READY_MIN_PER_SIDE || nAfter < READY_MIN_PER_SIDE) push(reasons, "design-one-sided");
    const designOk =
      nGroups >= READY_MIN_GROUPS &&
      distinctZ >= READY_MIN_GROUPS &&
      nNear >= READY_MIN_NEAR &&
      nFar >= READY_MIN_FAR &&
      nBefore >= READY_MIN_PER_SIDE &&
      nAfter >= READY_MIN_PER_SIDE;
    fitGateStatus = designOk && conditionOk && lofOk === true ? "ready" : "review";
  }

  if (planeStatus === "review") push(reasons, "plane-status-review");
  if (planeStatus === "blocked") push(reasons, "plane-status-blocked");
  const fitStatus = minFitStatus([fitGateStatus, capFitStatus(planeStatus)]);

  const axisFit: CausticAxisFit = {
    axis,
    a,
    b,
    c,
    z0Mm,
    w0Mm,
    thetaRad,
    zRMm,
    m2,
    m2CanonicalizedNominal,
    scaling: { zcMm: fit.scaling.zcMm, zsMm: fit.scaling.zsMm },
    kappaR,
    rank: fit.rank,
    lackOfFit: lackOfFitResult,
    gates: {
      nGroups,
      nNear,
      nFar,
      nBefore,
      nAfter,
      rankOk,
      conditionOk,
      physicalOk,
      lofOk,
      planesOk: planeStatus === "usable",
    },
    fitStatus,
    reasons,
  };
  return { fit: axisFit, weightingUsed };
}

/**
 * C_xy (mm^2) of the product the fit is based on; `null` when the requested
 * product carries no estimate for that group (I-21).
 *
 * Exported because the coupling gate holds its archived cross-moment curve
 * against `xyDiagnostic`: two statements of which product carries the cross
 * moment would drift apart, and the comparison would then measure the drift
 * instead of the beam.
 */
export function sourceCrossMomentMm2(
  group: CausticPlaneGroup,
  source: CausticCampaignInput["source"],
): number | null {
  if (source === "intrinsic") return group.intrinsic.covMm2[2];
  const product = source === "delivered-sample" ? group.delivered.sample : group.delivered.population;
  if (product === null || product.kind !== "estimate") return null;
  return product.covMm2[2];
}

/**
 * Diagnostic quadratic through C_xy(z); never blocks the X/Y envelope (§5.5).

 */
function fitXyDiagnostic(
  groups: readonly CausticPlaneGroup[],
  source: CausticCampaignInput["source"],
): { a: number; b: number; c: number } | null {
  if (groups.length < 3) return null;
  const zMm = groups.map((group) => group.zMm);
  const values: number[] = [];
  for (const group of groups) {
    const value = sourceCrossMomentMm2(group, source);
    if (value === null) return null;
    values.push(value);
  }
  if (!values.every((value) => Number.isFinite(value))) return null;
  if (!(buildScaling(zMm).zsMm > 0)) return null;
  const fit = fitQuadratic(zMm, values, null);
  if (fit.rank !== 3) return null;
  return { a: fit.a, b: fit.b, c: fit.c };
}

/** Sigma_j(z_ref) as [Sigma_11, Sigma_22, Sigma_12] (§5.1). */
function sigmaAtRef(axisFit: CausticAxisFit, zRefMm: number): [number, number, number] {
  const { a, b, c } = axisFit;
  const s = a * zRefMm * zRefMm + b * zRefMm + c;
  return [s / 4, a / 4, (2 * a * zRefMm + b) / 8];
}

function wlsEligible(groups: readonly CausticPlaneGroup[], axis?: AxisKey): boolean {
  if (groups.length === 0) return false;
  return groups.every((group) => {
    if (group.includedFrameIds.length < WLS_MIN_FRAMES) return false;
    if (axis) return group.s[axis].varianceSource === "repeat-bootstrap";
    return (
      group.s.x.varianceSource === "repeat-bootstrap" &&
      group.s.y.varianceSource === "repeat-bootstrap"
    );
  });
}

/**
 * Canonical computation order of the plane groups of one campaign (M-05):
 * ascending `zMm`, ties broken by the code-unit order of `groupId`.
 *
 * The campaign fingerprint is order independent by construction — it sorts
 * the group fingerprints — but the fit and the uncertainty ensemble consume
 * the groups as a SEQUENCE: `includedGroupIds`, every weighted sum and every
 * draw of the sequence follow the position of a group, so two orderings of the
 * same campaign produced different fit fingerprints and different ensemble
 * digests. Both stages canonicalize their input through this ONE definition
 * before the first arithmetic.
 *
 * M-05 follow-up: the AGGREGATION seed is derived from the position as well
 * (`(seed ^ index) >>> 0`), the seed lands in the group body and therefore in
 * the group fingerprint — so the seeding stages (`campaignFingerprintFromInput`,
 * `fitCausticCampaign` and the caustic-fit headless job) canonicalize their RAW
 * campaign input through this definition BEFORE handing out seeds.
 *
 * THE SEED OF A GROUP IS A FUNCTION OF ITS CANONICAL POSITION, NOT OF THE
 * POSITION IT ARRIVED IN. A caller that aggregates groups itself
 * (`aggregateCausticPlaneGroup`) must run its raw input through THIS function
 * first and seed by the resulting index; seeding the input position bakes a
 * different `jitter.seed` into the group body, which the group fingerprint and
 * with it the campaign fingerprint hash, so `fitAggregatedCampaign` would see
 * a different campaign than `fitCausticCampaign` builds from the same input.
 *
 * A tie in BOTH keys cannot be broken here at all: the seed is already a
 * function of the position, and the group fingerprint — the only other handle on
 * a group — contains that seed. Such a campaign is refused by name in
 * `fitAggregatedCampaign` (see `duplicateGroupKeys`), never silently ordered.
 *
 * The sort returns a copy: the caller keeps its own order, which is the one
 * the user interface displays. `groupId` is compared by code unit and not by
 * a locale-aware collation, so the order does not depend on the host locale.
 */
export function orderPlaneGroups<T extends Pick<CausticPlaneGroup, "zMm" | "groupId">>(
  groups: readonly T[],
): T[] {
  return [...groups].sort(
    (left, right) =>
      left.zMm - right.zMm ||
      (left.groupId < right.groupId ? -1 : left.groupId > right.groupId ? 1 : 0),
  );
}

export type AggregatedCampaign = {
  groups: readonly CausticPlaneGroup[];
  wavelengthUm: number;
  zRefMm: number;
  source: CausticCampaignInput["source"];
  fitWeighting: "ols" | "wls";
  calibration: CampaignCalibration;
  /** Groups that were dropped before the fit, with a machine-readable reason. */
  excludedGroups?: { groupId: string; reason: string }[];
  /**
   * The campaign identity the caller expects. Never adopted: the fit always
   * derives its identity from the bodies of the included groups, and a stated
   * identity that differs blocks the fit with `CAMPAIGN_FINGERPRINT_MISMATCH`.
   */
  campaignFingerprint?: string;
  draws?: number;
};

/**
 * Fit a campaign whose plane groups are already aggregated. `fitCausticCampaign`
 * is the contract entry (§7.4); this sibling exists because the aggregation and
 * the fit are separate stages (§5.2: "the fit is always recomputed from the
 * current set of planes") and because the WLS path needs repeat groups that
 * stage 1A cannot aggregate.
 *
 * SEED RULE (M-05 follow-up): the aggregation seed of a group follows its
 * CANONICAL position (`orderPlaneGroups`), never the position of the input
 * array. The seed is stored in the group body (`jitter.seed`) and is hashed by
 * the group fingerprint, so a caller that aggregates itself has to order its
 * raw groups through `orderPlaneGroups` FIRST and seed them as
 * `(seed ^ index) >>> 0` over that order. This function canonicalizes the
 * sequence it FITS, but it cannot repair a group body that was already seeded:
 * an input-position seed yields different group fingerprints and therefore a
 * different campaign fingerprint than `fitCausticCampaign` produces from the
 * same raw campaign.
 *
 * SOURCE PRODUCT RULE (§4.4, I-21): `input.source` is a PRECONDITION of the
 * fit, not a preference, and it holds for EVERY requested source. Every included
 * group has to carry that product in its `s` block (`sSource`, and for a
 * delivered request additionally the delivered product body as an ESTIMATE); a
 * group that fell back to intrinsic moments makes the fit a lie about its own
 * provenance, so the fit is refused with `SOURCE_PRODUCT_UNAVAILABLE` and
 * reports no second moments at all. The reverse direction is just as binding:
 * an `intrinsic` request over delivered `s` values would run both axes on the
 * delivered product while reading the cross-moment diagnostic from the
 * intrinsic one — one fit, two products, one label.
 *
 * IDENTITY RULE (review Sol 6, 2026-09-25): the campaign fingerprint is
 * computed here, over the BODIES of the included groups, and never taken from
 * the caller. A stated `campaignFingerprint` is a check, not an input: a
 * differing one blocks the fit with `CAMPAIGN_FINGERPRINT_MISMATCH`. A group
 * whose stated fingerprint is not the hash of its body blocks it with
 * `GROUP_FINGERPRINT_MISMATCH`. For groups straight out of the aggregation both
 * statements agree with the recomputation, so their identity is unchanged.
 */
export function fitAggregatedCampaign(input: AggregatedCampaign): CausticCampaignFit {
  const warnings: SimulationWarning[] = [];
  const excludedGroups = [...(input.excludedGroups ?? [])];
  const included: CausticPlaneGroup[] = [];

  // M-05: the fit runs on the canonical group order — the included ids, every
  // weighted sum and the lack-of-fit draws follow the sequence — while the
  // caller's array keeps the order the user interface displays.
  for (const group of orderPlaneGroups(input.groups)) {
    if (group.planeStatus === "blocked") {
      const reason = group.planeReasons.includes("intrinsic-not-psd")
        ? "intrinsic-not-psd"
        : group.planeReasons.includes("no-eligible-frame")
          ? "no-eligible-frame"
          : "plane-blocked";
      excludedGroups.push({ groupId: group.groupId, reason });
      warnings.push(
        warning(
          "CAUSTIC_PLANE_EXCLUDED",
          `group ${group.groupId} is blocked and stays out of the fit: ${group.planeReasons.join(", ")}`,
          "warning",
          { groupId: group.groupId },
        ),
      );
      continue;
    }
    included.push(group);
  }

  const planeStatus = campaignPlaneStatusOf(included);
  const wavelengthMm = umToMm(input.wavelengthUm);
  const source = input.source;

  // §4.4 / I-21 and the M-05 follow-up are PRECONDITIONS of a labelled fit, not
  // gates that can be satisfied later: the label `source` claims which product
  // the second moments came from, and the canonical order fixes every per-group
  // seed. Both are therefore checked before the first arithmetic, and a failure
  // blocks the fit with a named reason — an honest no instead of a fit whose
  // label lies about its provenance. The product check runs for EVERY requested
  // source, `intrinsic` included: skipping it there let a delivered aggregate
  // pass as an intrinsic fit whose axes consumed delivered moments and whose
  // diagnostic consumed intrinsic ones.
  const blockReasons: string[] = [];
  const missingProduct = included.filter((group) => !carriesSourceProduct(group, source));
  if (missingProduct.length > 0) {
    blockReasons.push(SOURCE_PRODUCT_UNAVAILABLE);
    warnings.push(
      warning(
        "CAUSTIC_SOURCE_PRODUCT_UNAVAILABLE",
        `the fit was requested with source ${source}, but ${missingProduct.length} of ${included.length} included groups carry their s from another product (${missingProduct
          .map((group) => group.groupId)
          .join(", ")}); the fit is blocked instead of labelling second moments of another product as ${source}`,
        "error",
      ),
    );
  }
  const duplicateKeys = duplicateGroupKeys(included);
  if (duplicateKeys.length > 0) {
    blockReasons.push(DUPLICATE_GROUP_KEY);
    warnings.push(
      warning(
        "CAUSTIC_DUPLICATE_GROUP_KEY",
        `two included groups share the canonical key (zMm, groupId): ${duplicateKeys.join("; ")}; the canonical group order — and with it the per-group seed of the aggregation — would follow the input order, so the fit is blocked`,
        "error",
      ),
    );
  }

  // The campaign identity, computed from what the fit consumes (review Sol 6,
  // 2026-09-25). Both identity statements a caller can make - the campaign
  // fingerprint and the fingerprint of each group - are held against the
  // recomputation over the group bodies, and a disagreement blocks the fit by
  // name before the first arithmetic. The identity the fit reports is always
  // the recomputed one, so a blocked fit does not carry a claimed identity
  // either. No dedicated warning code exists for these two refusals yet; the
  // reason keys on both axes name them.
  const bodyFingerprints = included.map((group) => planeGroupFingerprint(group));
  if (included.some((group, index) => group.fingerprint !== bodyFingerprints[index])) {
    blockReasons.push(GROUP_FINGERPRINT_MISMATCH);
  }
  const campaignFingerprint = campaignFingerprintFromGroups({
    groups: included.map((group, index) => ({
      planeStatus: group.planeStatus,
      fingerprint: bodyFingerprints[index] as string,
    })),
    calibration: input.calibration,
    source: input.source,
    wavelengthUm: input.wavelengthUm,
    zRefMm: input.zRefMm,
  });
  if (input.campaignFingerprint !== undefined && input.campaignFingerprint !== campaignFingerprint) {
    blockReasons.push(CAMPAIGN_FINGERPRINT_MISMATCH);
  }

  const wantsWls = input.fitWeighting === "wls";
  const weightedX = wantsWls && included.length > 0 && wlsEligible(included, "x");
  const weightedY = wantsWls && included.length > 0 && wlsEligible(included, "y");
  if (wantsWls && (!weightedX || !weightedY)) {
    warnings.push(
      warning(
        "CAUSTIC_FIT_CONDITION",
        "weighted least squares needs repeat-bootstrap variances from at least six frames per group; the fit fell back to OLS",
        "warning",
      ),
    );
  }
  const seed = input.calibration.prng.seed >>> 0;
  const draws = input.draws ?? CAUSTIC_NULL_DRAWS;

  const xResult = fitAxis({
    axis: "x",
    groups: included,
    wavelengthMm,
    weighted: weightedX,
    seed: (seed ^ 0) >>> 0,
    planeStatus,
    draws,
    blockReasons,
    warnings,
  });
  const yResult = fitAxis({
    axis: "y",
    groups: included,
    wavelengthMm,
    weighted: weightedY,
    seed: (seed ^ 1) >>> 0,
    planeStatus,
    draws,
    blockReasons,
    warnings,
  });
  const x = xResult.fit;
  const y = yResult.fit;
  const fitWeightingUsed: { x: "ols" | "wls"; y: "ols" | "wls" } = {
    x: xResult.weightingUsed,
    y: yResult.weightingUsed,
  };

  const body: CausticCampaignFit = {
    schemaVersion: "1",
    x,
    y,
    // §5.5: the cross moment belongs to the SAME product as the axes; a blocked
    // fit reports no diagnostic instead of one from another product.
    xyDiagnostic: blockReasons.length > 0 ? null : fitXyDiagnostic(included, source),
    sigmaAtRef: {
      x: sigmaAtRef(x, input.zRefMm),
      y: sigmaAtRef(y, input.zRefMm),
    },
    includedGroupIds: included.map((group) => group.groupId),
    excludedGroups,
    campaignPlaneStatus: planeStatus,
    source: input.source,
    wavelengthUm: input.wavelengthUm,
    zRefMm: input.zRefMm,
    fitWeightingUsed,
    campaignFingerprint,
    fingerprint: "",
    warnings,
  };
  return { ...body, fingerprint: campaignFitFingerprint(body) };
}

/** Aggregates every plane group, then fits with the shared campaign fingerprint recipe. */
export function campaignFingerprintFromInput(input: CausticCampaignInput): string {
  const seed = input.calibration.prng.seed >>> 0;
  const groups: CausticPlaneGroup[] = [];
  // M-05 follow-up: the per-group seed follows the CANONICAL position, not the
  // input position. The seed lands in the group body (`jitter.seed`) and is
  // hashed into the group fingerprint, so seeding the raw order would make the
  // campaign fingerprint order dependent again — the sort inside
  // `fitAggregatedCampaign` runs too late to repair that.
  orderPlaneGroups(input.groups).forEach((group, index) => {
    // I-21: the source reaches the aggregation, so both campaign-fingerprint
    // entries see the same groups (I-16).
    groups.push(aggregateCausticPlaneGroup(group, { seed: (seed ^ index) >>> 0, source: input.source }));
  });
  return campaignFingerprintFromGroups({
    groups,
    calibration: input.calibration,
    source: input.source,
    wavelengthUm: input.wavelengthUm,
    zRefMm: input.zRefMm,
  });
}

/** Contract entry (§7.4): aggregate every plane group, then fit. */
export function fitCausticCampaign(input: CausticCampaignInput): CausticCampaignFit {
  const seed = input.calibration.prng.seed >>> 0;
  const groups: CausticPlaneGroup[] = [];
  // M-05 follow-up: same canonicalization as `campaignFingerprintFromInput` —
  // the aggregation seed is a function of the canonical position, otherwise two
  // input orders of one raw campaign aggregate to different group bodies (and
  // with K >= 2 to different jitter statistics and delivered covariances).
  orderPlaneGroups(input.groups).forEach((group, index) => {
    // I-21: the campaign source selects the covariance behind the s values the
    // fit consumes; `intrinsic` (the default) is byte-identical to stage 1A.
    groups.push(aggregateCausticPlaneGroup(group, { seed: (seed ^ index) >>> 0, source: input.source }));
  });
  return fitAggregatedCampaign({
    groups,
    wavelengthUm: input.wavelengthUm,
    zRefMm: input.zRefMm,
    source: input.source,
    fitWeighting: input.fitWeighting,
    calibration: input.calibration,
  });
}

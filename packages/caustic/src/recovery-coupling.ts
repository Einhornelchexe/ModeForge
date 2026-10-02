import { dmath } from "../../core/src/index.ts";

function isDeterministicSqrtError(error: unknown): error is dmath.DeterministicSqrtError {
  return (
    error instanceof dmath.DeterministicSqrtError ||
    (typeof error === "object" &&
      error !== null &&
      (error as { code?: unknown }).code === dmath.DETERMINISTIC_SQRT_SEED_OUT_OF_RANGE)
  );
}
import type {
  CausticCampaignFit,
  CausticCampaignInput,
  CausticFrameObservation,
  CausticGroupInput,
  CausticPlaneGroup,
  CampaignCalibration,
} from "./contracts.ts";
import { campaignFingerprintFromGroups, fingerprintOf, planeGroupFingerprint } from "./fingerprint.ts";
import { orderPlaneGroups, sourceCrossMomentMm2 } from "./fit.ts";
import {
  aggregateCausticPlaneGroup,
  energyWeights,
  jitterQuantities,
  normalizeWeights,
  psdProjectSym2,
  scaleSym2,
  type Sym2,
} from "./group.ts";
import { effectivePlaneStatus } from "./observation.ts";
import {
  RECOVERY_REASON_COUPLED_SOURCE_UNSUPPORTED,
  RECOVERY_REASON_COUPLING_EVIDENCE_UNAVAILABLE,
  RECOVERY_REASON_COUPLING_VARIANCE_UNAVAILABLE,
  type AssessRecoveryAxisModelInput,
  type AssessRecoveryAxisModelResult,
  type SourceRecoveryModelEvidence,
} from "./recovery-contracts.ts";
import { buildScaling, fitQuadratic } from "./scaling.ts";

/**
 * An evidence body with or without the digest it will carry once it is stamped.
 *
 * The stamp is the result of the recipe below, so it can never be part of what
 * the recipe hashes; accepting both shapes lets a caller hash an archived body
 * without stripping the field first.
 */
export type CanonicalRecoveryEvidence = Omit<SourceRecoveryModelEvidence, "evidenceDigest">;

/**
 * Thrown when an evidence body cannot be reduced to one canonical form.
 *
 * A body that carries one frame identity twice has no digest: `frameId` is the
 * whole sort key, so the two entries may be written in either order and the
 * same measurement then hashes to two different values. Handing such a body a
 * digest anyway would publish an identity that does not identify, so the body
 * is refused instead - the same answer every other malformed archive gets.
 */
export class RecoveryEvidenceIdentityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RecoveryEvidenceIdentityError";
  }
}

/** Frame identities within one plane group, or a refusal if one repeats. */
function distinctFrameIdsOrThrow(group: CausticGroupInput): void {
  const seen = new Set<string>();
  for (const frame of group.frames) {
    if (seen.has(frame.frameId)) {
      throw new RecoveryEvidenceIdentityError(
        `plane group ${group.groupId} carries the frame identity ${frame.frameId} twice`,
      );
    }
    seen.add(frame.frameId);
  }
}

/**
 * Fields that NAME a frame rather than describe what it observed.
 *
 * Two entries that differ in nothing but these are one image filed twice, and
 * the repeat count below has to see that: the whole point of six repeats is the
 * scatter between six exposures, and a renamed copy contributes none.
 */
const FRAME_IDENTITY_FIELDS = ["frameId", "fingerprint", "sourceFileId", "pageIndex"] as const;

/**
 * Hash over everything a frame observed, with its name removed.
 *
 * This is THE equality of two repeat observations: two frames are one
 * observation exactly when this hash agrees. Exported so the evidence builder
 * (`recovery-evidence.ts`) reports repeats under the same rule the gate
 * decides on, instead of a second rule that could drift from this one.
 */
export function observationContentDigest(frame: CausticFrameObservation): string {
  const observed: Record<string, unknown> = { ...(frame as unknown as Record<string, unknown>) };
  for (const field of FRAME_IDENTITY_FIELDS) delete observed[field];
  return fingerprintOf(observed);
}

/**
 * Distinct repeat observations a plane group must carry before the bootstrap
 * may speak for it (Plan §2 / H-T3).
 */
export const MIN_DISTINCT_REPEAT_OBSERVATIONS = 6;

/** How many frames of a plane can be drawn from, and how many of them are distinct. */
export type RepeatObservationCount = {
  /** Frames the aggregation does not exclude (effective plane status not `blocked`). */
  usableCount: number;
  /** Distinct observations among them, under `observationContentDigest`. */
  distinctCount: number;
};

/**
 * The repeat count of one plane group, exactly as the coupling gate counts it.
 *
 * Counted are DISTINCT OBSERVATIONS, not array entries: six copies of one
 * exposure hand the bootstrap a spread of exactly zero, and renaming the copies
 * does not make them six exposures. The gate below and the evidence builder
 * both read this one count, so a report can never promise a plane the gate
 * then refuses, or the other way round.
 */
export function countRepeatObservations(group: Pick<CausticGroupInput, "frames">): RepeatObservationCount {
  const usableFrames = group.frames.filter((frame) => effectivePlaneStatus(frame) !== "blocked");
  const distinctObservations = new Set(usableFrames.map(observationContentDigest));
  return { usableCount: usableFrames.length, distinctCount: distinctObservations.size };
}

/**
 * The ONE canonical body of archived model evidence (M-08).
 *
 * Plane groups and the frame observations inside them are sorted into canonical
 * order: a permuted array is the same measurement and has to hash to the same
 * value (H-T3). Two recipes over one body would hand the same archive two
 * identities - the gate would read a permuted body as unchanged while the
 * project validator read it as a different one - so gate, factory and validator
 * share this body and the digest formed over it.
 *
 * The recipe is unchanged; what is new is that a body which the recipe cannot
 * order is refused rather than ordered arbitrarily (see
 * `RecoveryEvidenceIdentityError`). Every digest a well-formed body carried
 * before it therefore still carries.
 */
export function canonicalRecoveryEvidenceBody(evidence: CanonicalRecoveryEvidence): unknown {
  const canonicalGroups = orderPlaneGroups(
    evidence.groups.map((group) => {
      distinctFrameIdsOrThrow(group);
      return {
        ...group,
        frames: [...group.frames].sort((a, b) => (a.frameId < b.frameId ? -1 : a.frameId > b.frameId ? 1 : 0)),
      };
    }),
  );
  const canonicalNominal = orderPlaneGroups(evidence.nominalGroups);
  return {
    schemaVersion: evidence.schemaVersion,
    source: evidence.source,
    groups: canonicalGroups,
    nominalGroups: canonicalNominal,
    aggregationOptions: evidence.aggregationOptions,
  };
}

/** Deterministic hash over `canonicalRecoveryEvidenceBody`; the only evidence digest. */
export function canonicalRecoveryEvidenceDigest(evidence: CanonicalRecoveryEvidence): string {
  return fingerprintOf(canonicalRecoveryEvidenceBody(evidence));
}

/** Retained name of the canonical digest for the call sites that already use it. */
export function computeEvidenceDigest(evidence: CanonicalRecoveryEvidence): string {
  return canonicalRecoveryEvidenceDigest(evidence);
}

/**
 * Relative agreement the archived cross-moment curve has to reach before the
 * evidence counts as the body THIS fit was made from.
 *
 * Both curves come out of `fitQuadratic` over the same aggregated cross moments
 * of the same plane groups, so a genuine pair reproduces bit for bit; the
 * budget exists only to survive a round trip of the stored numbers. It scales
 * with the second-moment scale of the nominal groups below, and those are the
 * groups of a body that has already restated the campaign identity of the fit -
 * so the budget can no longer be grown by handing the gate a wider beam.
 */
const EVIDENCE_FIT_CROSS_MOMENT_TOLERANCE = 1e-9;

/**
 * Largest second-moment magnitude the evidence states, in mm^2.
 *
 * Every rounding budget in this module is measured against the scale of the
 * beam itself: an absolute budget would mean something entirely different for a
 * waist of 10 um than for one of 10 mm.
 */
function secondMomentScaleMm2(groups: readonly CausticPlaneGroup[]): number {
  let scale = 1e-12;
  for (const group of groups) {
    const sx = Math.abs(group.s.x.valueMm2 / 4);
    const sy = Math.abs(group.s.y.valueMm2 / 4);
    const sxy = Math.abs(group.intrinsic?.covMm2[2] ?? 0);
    if (sx > scale) scale = sx;
    if (sy > scale) scale = sy;
    if (sxy > scale) scale = sxy;
  }
  return scale;
}

/**
 * The plane groups this evidence can be read from, in canonical order.
 *
 * A blocked group carries no usable moments, so it never enters the evaluation
 * and it is not part of what the evidence claims to have measured. It is not
 * free either: the binding holds it against the groups the fit excluded.
 */
function activeNominalGroups(evidence: CanonicalRecoveryEvidence): CausticPlaneGroup[] {
  return orderPlaneGroups(evidence.nominalGroups.filter((group) => group.planeStatus !== "blocked"));
}

/**
 * The quadratic through the archived cross moments C_xy(z) of these groups,
 * read from the source product the evidence declares.
 *
 * This restates the diagnostic quadratic a campaign fit carries, and it has to
 * restate it from the SAME material: since `fit.xyDiagnostic` follows the
 * product the fit consumed (§5.5), a curve taken unconditionally from the
 * intrinsic moments compares two different quantities. A delivered campaign
 * would then bind only where its delivered product contributes nothing - the
 * one case in which the answer does not matter - so the delivered branch of the
 * gate was unreachable. `sourceCrossMomentMm2` is therefore shared with
 * `fit.ts` rather than restated here; a second copy of that rule is exactly the
 * drift this comparison exists to catch.
 *
 * A group whose requested product carries no estimate leaves the curve
 * undetermined (`null`); falling back to the intrinsic moments would hand the
 * binding a curve about a beam nobody asked about.
 */
function crossMomentCurve(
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
  const curve = fitQuadratic(zMm, values, null);
  if (curve.rank !== 3) return null;
  return { a: curve.a, b: curve.b, c: curve.c };
}

/** Why an evidence body is not the one that certifies a given campaign fit. */
export type RecoveryEvidenceBindingCause =
  | "source-product-mismatch"
  | "campaign-fingerprint-mismatch"
  | "fit-fingerprint-mismatch"
  | "included-groups-mismatch"
  | "excluded-groups-mismatch"
  | "frames-missing"
  | "frames-do-not-aggregate"
  | "cross-moment-curve-unavailable"
  | "cross-moment-curve-mismatch"
  | "calibration-missing";

/**
 * The archived frames of one group, laid out in the order the nominal group
 * says they were aggregated in - or `null` when the two bodies do not even
 * describe the same set of frames.
 *
 * The order within a group is not information: the evidence digest sorts the
 * frames by identity, so one and the same measurement may reach this function
 * in the order it was measured or in the order it was canonicalized. A sum over
 * six doubles depends on the order of its addends in its last bits, so the
 * comparison below would read that difference as a different measurement. The
 * nominal group states the order it used (`includedFrameIds`, `excludedFrames`)
 * and that is the one restored here - which makes the check permutation-proof
 * without giving up an exact comparison.
 *
 * Exported because the evidence builder restores a fit order through this very
 * rule; a second copy of it would be a second statement of which order the
 * aggregation used.
 */
export function framesInNominalOrder(
  nominal: CausticPlaneGroup,
  groupInput: CausticGroupInput,
): CausticGroupInput | null {
  const byId = new Map<string, CausticFrameObservation>();
  for (const frame of groupInput.frames) {
    if (byId.has(frame.frameId)) return null;
    byId.set(frame.frameId, frame);
  }
  const ordered: CausticFrameObservation[] = [];
  const used = new Set<string>();
  // The excluded frames come first: the aggregation collects them while it
  // walks the raw array, and their warnings are emitted before any other.
  for (const excluded of nominal.excludedFrames) {
    const frame = byId.get(excluded.frameId);
    if (frame === undefined || used.has(excluded.frameId)) return null;
    used.add(excluded.frameId);
    ordered.push(frame);
  }
  for (const frameId of nominal.includedFrameIds) {
    const frame = byId.get(frameId);
    if (frame === undefined || used.has(frameId)) return null;
    used.add(frameId);
    ordered.push(frame);
  }
  // A body with a frame the nominal group never named is not the body it was
  // aggregated from, however well the named ones agree.
  if (ordered.length !== groupInput.frames.length) return null;
  return { ...groupInput, frames: ordered };
}

/**
 * Does this frame body actually produce the nominal group it is filed under?
 *
 * The gate reads two bodies: the nominal plane groups, which carry the moments
 * the fit consumed, and the raw frames, which the bootstrap resamples. Nothing
 * used to hold them together, so a rotated campaign could be cleared by laying
 * clean frames next to its nominal groups - same group ids, same positions,
 * even the same declared fingerprints. The frames were never asked to produce
 * the numbers they were standing next to.
 *
 * So they are asked: the archived frames are aggregated again, under the source
 * product the evidence declares, and the result has to BE the nominal group.
 * The comparison is the group fingerprint, which is the hash of the whole
 * aggregated body - moments, weights, jitter block, delivered products, the
 * per-frame aggregates and the included frame ids. Seed and null draws are read
 * off the nominal group itself (`jitter`), which is where the aggregation
 * recorded them, so an honest pair reproduces bit for bit; a body that cannot
 * state its own seed cannot reproduce and is refused, which is the answer a
 * body that cannot be recomputed deserves.
 *
 * The recomputation is held against BOTH statements the nominal group makes:
 * its label (`fingerprint`) and its body, hashed here. Comparing the label only
 * let a body keep an honest fingerprint while its moments said something else -
 * and the gate reads the moments: the cross-moment curve, the axial positions of
 * the draws and the second-moment scale every rounding budget is measured
 * against. Diagonals inflated under an untouched label widened that budget until
 * a coupled campaign was cleared, and the campaign identity, which hashes the
 * labels, never noticed.
 */
function reproducesNominalGroup(
  nominal: CausticPlaneGroup,
  groupInput: CausticGroupInput,
  source: CausticCampaignInput["source"],
): boolean {
  if (typeof nominal.fingerprint !== "string" || nominal.fingerprint.length === 0) return false;
  const ordered = framesInNominalOrder(nominal, groupInput);
  if (ordered === null) return false;
  let recomputed: CausticPlaneGroup;
  let nominalBody: string;
  try {
    recomputed = aggregateCausticPlaneGroup(ordered, {
      seed: nominal.jitter?.seed ?? 0,
      // `nullDraws` is only ever read when the null actually ran; a zero here
      // means it did not, and then the default leaves the body untouched.
      ...(nominal.jitter && nominal.jitter.nullDraws > 0 ? { nullDraws: nominal.jitter.nullDraws } : {}),
      source,
    });
    nominalBody = planeGroupFingerprint(nominal);
  } catch (error) {
    if (isDeterministicSqrtError(error)) throw error;
    // A frame body the aggregation cannot even read, or a nominal body that
    // cannot be hashed, is not the body these numbers came out of.
    return false;
  }
  return recomputed.fingerprint === nominal.fingerprint && nominalBody === recomputed.fingerprint;
}

/**
 * The calibration a body states, or `null` when it states one that cannot be
 * hashed as a campaign calibration.
 *
 * The check is structural on purpose: the fingerprint recipe only needs the
 * five families to name a distribution family and the PRNG to name its stream
 * and seed, and `fingerprintOf` would throw on a body carrying, say, a
 * function. A calibration that cannot be hashed is not a calibration, and the
 * caller gets the named refusal for it rather than an exception out of the
 * middle of a verdict.
 *
 * Exported so the evidence builder starts from the same minimum the binding
 * accepts; the builder then asks for more (a complete, finite parameter set),
 * never for less.
 */
export function usableCalibration(value: unknown): CampaignCalibration | null {
  if (typeof value !== "object" || value === null) return null;
  const calibration = value as Record<string, unknown>;
  for (const family of ["pitchX", "pitchY", "wavelength", "zOrigin", "zScale"] as const) {
    const entry = calibration[family];
    if (typeof entry !== "object" || entry === null) return null;
    if (typeof (entry as { kind?: unknown }).kind !== "string") return null;
  }
  const prng = calibration.prng;
  if (typeof prng !== "object" || prng === null) return null;
  const { name, seed } = prng as { name?: unknown; seed?: unknown };
  if (typeof name !== "string") return null;
  if (typeof seed !== "number" || !Number.isFinite(seed)) return null;
  return value as CampaignCalibration;
}

export type RecoveryEvidenceBinding =
  | { bound: true }
  | { bound: false; cause: RecoveryEvidenceBindingCause };

/**
 * Does this evidence body certify THIS campaign fit (H-02)?
 *
 * Without the question, a verdict is a statement about a pile of observations
 * and about nothing else: clean evidence from an unrelated campaign would
 * release a rotated one, because the gate would never have looked at the fit it
 * is clearing. The evidence is therefore held against the fit on five counts.
 *
 * 1. The source product: the fit consumed one product, and a cross moment of
 *    the other product says nothing about the beam the fit describes.
 * 2. The identity: `SourceRecoveryModelEvidence` carries no fingerprint field
 *    yet, so a body that DECLARES one in its aggregation options is held to it,
 *    and the plane groups the evidence can be read from must be exactly the
 *    groups the fit included - the rule `validateSourceRecovery` already
 *    applies to a stored record, applied here before the verdict exists. The
 *    remaining, blocked nominal groups must be exactly the groups the fit
 *    excluded. A declared fingerprint that disagrees refutes the body; one that
 *    agrees proves nothing, because it is written into the same body. What
 *    binds is point 5, and it binds because the fit derives its campaign
 *    identity from the group bodies it consumed (`fitAggregatedCampaign`), so
 *    the binding does not depend on whether a body declares `fitFingerprint`.
 * 3. The frames: the nominal groups are read from one array and resampled from
 *    another, so the second has to produce the first - label and body alike.
 *    Without that step the whole binding reads a body the bootstrap never
 *    touches, and clean frames beside rotated nominal groups clear a rotated
 *    beam.
 * 4. The numbers: renaming groups is cheap, so the archived cross-moment curve
 *    of the evidence has to reproduce the one the fit carries. That curve is
 *    the very quantity under judgement, which is why it is the one compared.
 * 5. The campaign: the cross-moment budget of point 4 is measured against the
 *    second-moment scale of the nominal groups, so a body could earn it back by
 *    inflating exactly those moments - and a nominal group that is merely wider
 *    is not the group the fit consumed. The body therefore has to state the
 *    calibration its campaign was aggregated under, and the campaign identity
 *    restated from the included groups with that calibration has to BE the
 *    identity of the fit (`campaignFingerprintFromGroups`). A body that states
 *    no calibration, or one that cannot be hashed, is refused by name instead
 *    of being handed a guessed one: a guess would certify a campaign nobody
 *    fitted.
 *
 * Identity alone is never a clearance: a bound body still has to survive the
 * draws below.
 */
export function bindRecoveryEvidenceToFit(input: {
  fit: CausticCampaignFit;
  evidence: CanonicalRecoveryEvidence;
}): RecoveryEvidenceBinding {
  const { fit, evidence } = input;

  if (evidence.source !== fit.source) {
    return { bound: false, cause: "source-product-mismatch" };
  }

  const declared = evidence.aggregationOptions as {
    campaignFingerprint?: unknown;
    fitFingerprint?: unknown;
  };
  if (
    typeof declared.campaignFingerprint === "string" &&
    declared.campaignFingerprint !== fit.campaignFingerprint
  ) {
    return { bound: false, cause: "campaign-fingerprint-mismatch" };
  }
  if (typeof declared.fitFingerprint === "string" && declared.fitFingerprint !== fit.fingerprint) {
    return { bound: false, cause: "fit-fingerprint-mismatch" };
  }

  // Compared by code unit and as a SET: the fit stores its included ids in
  // canonical order, but an archive written before that order was fixed is the
  // same campaign, and the gate canonicalizes its own sequence anyway.
  const byCodeUnit = (left: string, right: string): number =>
    left < right ? -1 : left > right ? 1 : 0;
  const activeNominals = activeNominalGroups(evidence);
  const evidenceIds = activeNominals.map((group) => group.groupId).sort(byCodeUnit);
  const includedIds = [...fit.includedGroupIds].sort(byCodeUnit);
  if (
    new Set(evidenceIds).size !== evidenceIds.length ||
    evidenceIds.length !== includedIds.length ||
    evidenceIds.some((groupId, index) => groupId !== includedIds[index])
  ) {
    return { bound: false, cause: "included-groups-mismatch" };
  }

  // The nominal groups the evidence cannot be read from are records of planes
  // too, and they have to be planes of THIS campaign: taken together, the
  // nominal groups have to be exactly the groups the fit included plus the ones
  // it excluded, each once. A blocked group the fit never saw used to be dropped
  // without a word - it moved no number, but a body that files a plane of
  // another campaign is not the record of this one.
  const nominalIds = evidence.nominalGroups.map((group) => group.groupId);
  const fitGroupIds = new Set<string>([
    ...fit.includedGroupIds,
    ...(fit.excludedGroups ?? []).map((entry) => entry.groupId),
  ]);
  if (
    new Set(nominalIds).size !== nominalIds.length ||
    nominalIds.length !== fitGroupIds.size ||
    nominalIds.some((groupId) => !fitGroupIds.has(groupId))
  ) {
    return { bound: false, cause: "excluded-groups-mismatch" };
  }

  // The step that closes the gap between the two bodies: every readable
  // nominal group has to come back out of the frames filed under it.
  //
  // Stage 5b (review Sol 6, LOW): a BLOCKED nominal group - one the fit
  // excluded - is deliberately not re-aggregated, and that is harmless:
  // - it cannot be: an honest body files no frames for it. The frame groups
  //   have to be exactly the groups the fit included (`validateSourceRecovery`
  //   refuses any other), so demanding frames here would refuse every archive
  //   with an excluded plane;
  // - it moves nothing: the cross-moment curve, the campaign fingerprint, the
  //   repeat count, the product check and the bootstrap below all read
  //   `activeNominals` only. What a blocked body contributes is its identity -
  //   bound above to `fit.excludedGroups`, which the fit stamp covers - and its
  //   existence for the all-blocked rule, which the identities alone decide;
  // - its bytes are not free: they are part of the evidence body, so the
  //   evidence digest and the validator's content memo cover them.
  // A blocked body edited behind a re-stamped digest therefore changes no
  // verdict, number or reason; a group that is not blocked cannot hide here,
  // because it is active and has to come back out of its frames.
  const framesById = new Map<string, CausticGroupInput>();
  for (const group of evidence.groups) framesById.set(group.groupId, group);
  for (const nominal of activeNominals) {
    const groupInput = framesById.get(nominal.groupId);
    if (groupInput === undefined) {
      return { bound: false, cause: "frames-missing" };
    }
    if (!reproducesNominalGroup(nominal, groupInput, evidence.source)) {
      return { bound: false, cause: "frames-do-not-aggregate" };
    }
  }

  const statedCurve = fit.xyDiagnostic;
  const evidenceCurve = crossMomentCurve(activeNominals, evidence.source);
  if (statedCurve === null || evidenceCurve === null) {
    return { bound: false, cause: "cross-moment-curve-unavailable" };
  }
  const budgetMm2 = EVIDENCE_FIT_CROSS_MOMENT_TOLERANCE * secondMomentScaleMm2(activeNominals);
  for (const group of activeNominals) {
    const zMm = group.zMm;
    const stated = (statedCurve.a * zMm + statedCurve.b) * zMm + statedCurve.c;
    const own = (evidenceCurve.a * zMm + evidenceCurve.b) * zMm + evidenceCurve.c;
    if (!(Math.abs(own - stated) <= budgetMm2)) {
      return { bound: false, cause: "cross-moment-curve-mismatch" };
    }
  }

  // The campaign identity, restated from the included nominal groups under the
  // calibration the body states. Its groups are the ones the fit consumed - the
  // count above established that by code unit - so an honest archive reproduces
  // the fit's campaign fingerprint bit for bit and a body carrying moments the
  // fit never saw does not. This is the one check that a wider plane cannot buy
  // its way past, because the campaign fingerprint is over the group bodies
  // themselves.
  const calibration = usableCalibration(
    (evidence.aggregationOptions as { calibration?: unknown }).calibration,
  );
  if (calibration === null) {
    return { bound: false, cause: "calibration-missing" };
  }
  const restated = campaignFingerprintFromGroups({
    groups: activeNominals,
    calibration,
    source: fit.source,
    wavelengthUm: fit.wavelengthUm,
    zRefMm: fit.zRefMm,
  });
  if (restated !== fit.campaignFingerprint) {
    return { bound: false, cause: "campaign-fingerprint-mismatch" };
  }

  return { bound: true };
}

/** I-69 (release math cut, Sol 6.1): plane sign-flip coupling test of the three quadratic cross-moment coefficients. */
export type SignFlipCouplingResult = {
  status: "coupled" | "compatible" | "variance-unavailable" | "too-few-planes";
  exceedances: number;
  patterns: number;
};

type QuadraticCovarianceFactor = { lower: number[][]; diagonal: number[] };

function factorQuadraticCovariance(matrix: readonly (readonly number[])[]): QuadraticCovarianceFactor | null {
  const lower: number[][] = Array.from({ length: 3 }, (_row, i) =>
    Array.from({ length: 3 }, (_column, j) => (i === j ? 1 : 0)),
  );
  const diagonal = new Array<number>(3);
  for (let i = 0; i < 3; i += 1) {
    const matrixDiagonal = matrix[i][i];
    if (!(matrixDiagonal > 0) || !Number.isFinite(matrixDiagonal)) return null;
    let pivot = matrixDiagonal;
    for (let k = 0; k < i; k += 1) pivot -= lower[i][k] * lower[i][k] * diagonal[k];
    if (!Number.isFinite(pivot) || !(pivot > 64 * Number.EPSILON * matrixDiagonal)) return null;
    diagonal[i] = pivot;
    for (let j = i + 1; j < 3; j += 1) {
      let value = matrix[j][i];
      for (let k = 0; k < i; k += 1) value -= lower[j][k] * diagonal[k] * lower[i][k];
      lower[j][i] = value / pivot;
    }
  }
  return { lower, diagonal };
}

function quadraticFormFromFactor(factor: QuadraticCovarianceFactor, residual: readonly number[]): number | null {
  const forward = new Array<number>(3);
  let result = 0;
  for (let i = 0; i < 3; i += 1) {
    let value = residual[i];
    for (let j = 0; j < i; j += 1) value -= factor.lower[i][j] * forward[j];
    forward[i] = value;
    result += value * value / factor.diagonal[i];
  }
  return Number.isFinite(result) ? result : null;
}

export function signFlipCouplingTest(input: {
  h: readonly (readonly number[])[];
  planeValues: readonly number[];
  planeVariances: readonly number[];
  roundingBudget: number;
}): SignFlipCouplingResult {
  const planeCount = input.planeValues.length;
  if (planeCount < 6) return { status: "too-few-planes", exceedances: 0, patterns: 0 };
  if (
    input.h.length !== 3 || input.h.some((row) => row.length !== planeCount) ||
    input.planeVariances.length !== planeCount ||
    input.planeVariances.some((variance) => !Number.isFinite(variance) || variance <= 0) ||
    input.planeValues.some((value) => !Number.isFinite(value))
  ) {
    return { status: "variance-unavailable", exceedances: 0, patterns: 0 };
  }

  const observedCovariance = Array.from({ length: 3 }, (_row, i) =>
    Array.from({ length: 3 }, (_column, j) => {
      let value = 0;
      for (let g = 0; g < planeCount; g += 1) {
        value += input.h[i][g] * input.planeVariances[g] * input.h[j][g];
      }
      return value;
    }),
  );
  const factor = factorQuadraticCovariance(observedCovariance);
  if (factor === null) return { status: "variance-unavailable", exceedances: 0, patterns: 0 };

  const coefficientsForPattern = (counter: number): number[] => {
    const coefficients = [0, 0, 0];
    for (let g = 0; g < planeCount; g += 1) {
      const block = g % 12;
      const sign = block === 0 || ((counter >>> (block - 1)) & 1) === 0 ? 1 : -1;
      const signedValue = sign * input.planeValues[g];
      for (let j = 0; j < 3; j += 1) coefficients[j] += input.h[j][g] * signedValue;
    }
    return coefficients.map((value) => Math.abs(value) <= input.roundingBudget ? 0 : value);
  };

  const observedStatistic = quadraticFormFromFactor(factor, coefficientsForPattern(0));
  if (observedStatistic === null) return { status: "variance-unavailable", exceedances: 0, patterns: 0 };
  const blockCount = Math.min(planeCount, 12);
  const patterns = 1 << (blockCount - 1);
  let exceedances = 0;
  for (let counter = 0; counter < patterns; counter += 1) {
    const statistic = quadraticFormFromFactor(factor, coefficientsForPattern(counter));
    if (statistic === null) return { status: "variance-unavailable", exceedances: 0, patterns: 0 };
    if (statistic >= observedStatistic) exceedances += 1;
  }
  return {
    status: 20 * exceedances <= patterns ? "coupled" : "compatible",
    exceedances,
    patterns,
  };
}

/**
 * Gate function evaluating laboratory-frame axis coupling compatibility (H-03).
 * It applies the exact finite plane sign-flip test to the three quadratic cross-moment
 * coefficients; only an explicit uncoupled-model declaration allows conditional adoption.
 *
 * The verdict is about the beam the passed fit describes, so the evidence is first
 * bound to that fit (`bindRecoveryEvidenceToFit`); a body that certifies another
 * campaign, another source product or another set of included plane groups leaves the
 * model undetermined instead of clearing a beam it never measured.
 */
export function assessRecoveryAxisModel(
  input: AssessRecoveryAxisModelInput,
): AssessRecoveryAxisModelResult {
  const { fit, evidence, axesDeclared } = input;

  // A body that carries one frame identity twice has no canonical form and
  // therefore no digest. The empty string is the honest report of that: there
  // is no value to name, and there is no verdict either.
  let evidenceDigest: string;
  try {
    evidenceDigest = canonicalRecoveryEvidenceDigest(evidence);
  } catch (error) {
    if (isDeterministicSqrtError(error)) throw error;
    return {
      status: "undetermined",
      reasons: ["insufficient-repeats", RECOVERY_REASON_COUPLING_EVIDENCE_UNAVAILABLE],
      evidenceDigest: "",
    };
  }

  const groupMap = new Map<string, CausticGroupInput>();
  for (const group of evidence.groups) {
    groupMap.set(group.groupId, group);
  }

  const activeNominals = activeNominalGroups(evidence);

  // An honest no instead of a quiet workaround: evidence whose plane groups are
  // ALL blocked carries no usable moment anywhere. Re-activating them to have
  // something to compute on turned three unusable planes with a vanishing cross
  // moment into a clearance - a verdict invented out of exactly the material
  // that was declared unfit to carry one.
  if (activeNominals.length === 0 && evidence.nominalGroups.length > 0) {
    return {
      status: "undetermined",
      reasons: [RECOVERY_REASON_COUPLING_EVIDENCE_UNAVAILABLE],
      evidenceDigest,
    };
  }

  // A quadratic fit through C_xy(z) requires at least three distinct axial positions
  if (activeNominals.length < 3) {
    return {
      status: "undetermined",
      reasons: ["rank-deficient", RECOVERY_REASON_COUPLING_EVIDENCE_UNAVAILABLE],
      evidenceDigest,
    };
  }

  const zCoordinates = activeNominals.map((group) => group.zMm);
  const scaling = buildScaling(zCoordinates);
  if (!(scaling.zsMm > 0)) {
    return {
      status: "undetermined",
      reasons: ["rank-deficient", RECOVERY_REASON_COUPLING_EVIDENCE_UNAVAILABLE],
      evidenceDigest,
    };
  }

  // Each active plane group must carry at least six usable repeat frames (Plan §2 / H-T3).
  //
  // Counted are DISTINCT OBSERVATIONS, not array entries. The bootstrap draws
  // its scatter from these entries, so six copies of one exposure hand it a
  // spread of exactly zero - the very quantity this gate decides on - and the
  // threshold would certify the beam it was written to protect. Renaming the
  // copies does not make them six exposures, so the count is over what the
  // frames observed, not over what they are called. The count is
  // `countRepeatObservations`, shared with the evidence builder's report.
  for (const nominal of activeNominals) {
    const groupInput = groupMap.get(nominal.groupId);
    if (!groupInput) {
      return {
        status: "undetermined",
        reasons: ["insufficient-repeats", RECOVERY_REASON_COUPLING_EVIDENCE_UNAVAILABLE],
        evidenceDigest,
      };
    }
    if (countRepeatObservations(groupInput).distinctCount < MIN_DISTINCT_REPEAT_OBSERVATIONS) {
      return {
        status: "undetermined",
        reasons: ["insufficient-repeats", RECOVERY_REASON_COUPLING_EVIDENCE_UNAVAILABLE],
        evidenceDigest,
      };
    }
  }

  // Delivered products must be genuine estimates rather than upper bounds or fallback to intrinsic
  const requestedSource = evidence.source ?? "intrinsic";
  if (requestedSource !== "intrinsic") {
    for (const nominal of activeNominals) {
      if (requestedSource === "delivered-sample") {
        if (
          !nominal.delivered?.sample ||
          nominal.delivered.sample.kind !== "estimate" ||
          nominal.s.x.sSource !== "delivered-sample" ||
          nominal.s.y.sSource !== "delivered-sample"
        ) {
          return {
            status: "undetermined",
            reasons: ["unresolved-source-product", RECOVERY_REASON_COUPLING_EVIDENCE_UNAVAILABLE],
            evidenceDigest,
          };
        }
      } else if (requestedSource === "delivered-population") {
        if (
          !nominal.delivered?.population ||
          nominal.delivered.population.kind !== "estimate" ||
          nominal.s.x.sSource !== "delivered-population" ||
          nominal.s.y.sSource !== "delivered-population"
        ) {
          return {
            status: "undetermined",
            reasons: ["unresolved-source-product", RECOVERY_REASON_COUPLING_EVIDENCE_UNAVAILABLE],
            evidenceDigest,
          };
        }
      }
    }
  }

  // Only now, with an evidence body that is coherent in itself, is it worth
  // asking the question that decides whose beam is being judged here. The
  // contract's reason keys cannot yet name the binding that failed, so the
  // result names the honest consequence - there is no coupling evidence FOR
  // THIS FIT - while `bindRecoveryEvidenceToFit` states the cause to a caller.
  const binding = bindRecoveryEvidenceToFit({ fit, evidence });
  if (!binding.bound) {
    return {
      status: "undetermined",
      reasons: [RECOVERY_REASON_COUPLING_EVIDENCE_UNAVAILABLE],
      evidenceDigest,
    };
  }

  const usableFramesByPlane = activeNominals.map((nominal) =>
    groupMap.get(nominal.groupId)!.frames.filter((frame) => effectivePlaneStatus(frame) !== "blocked"),
  );
  const cxyFromFrames = (frames: CausticFrameObservation[], nominal: CausticPlaneGroup, groupInput: CausticGroupInput): number => {
    const frameCount = frames.length;
    const noiseAvailable = frames.every((frame) => frame.noise?.available);
    if (requestedSource === "intrinsic") {
      let sum = 0;
      for (const frame of frames) {
        const bias = noiseAvailable && frame.noise?.covBiasMm2 ? frame.noise.covBiasMm2[2] : 0;
        sum += frame.lab.covXyMm2 - bias;
      }
      return sum / frameCount;
    }

    const energy = groupInput.weighting === "signal" ? energyWeights(frames) : null;
    const weights = energy ?? normalizeWeights(frames.map(() => 1));
    let deliveredBaseXy = 0;
    for (let i = 0; i < frameCount; i += 1) {
      const frame = frames[i];
      const bias = noiseAvailable && frame.noise?.covBiasMm2 ? frame.noise.covBiasMm2[2] : 0;
      deliveredBaseXy += weights[i] * (frame.lab.covXyMm2 - bias);
    }

    if (!nominal.jitter?.detection?.jitterDetected) return deliveredBaseXy;
    const centroidsMm = frames.map((frame) => [frame.lab.centroidXmm, frame.lab.centroidYmm] as const);
    const frameErrorCovMm2: Sym2[] | null = noiseAvailable
      ? frames.map((frame) =>
          frame.noise?.centroidErrorCovMm2
            ? [frame.noise.centroidErrorCovMm2[0], frame.noise.centroidErrorCovMm2[1], frame.noise.centroidErrorCovMm2[2]]
            : [0, 0, 0],
        )
      : null;
    const quantities = jitterQuantities({ centroidsMm, weights, frameErrorCovMm2 });
    if (!quantities.qSampleMm2) return deliveredBaseXy;
    if (requestedSource === "delivered-sample") {
      const jitter = psdProjectSym2(quantities.qSampleMm2);
      return deliveredBaseXy + jitter[2];
    }
    const nuW = quantities.nuW > 0 ? quantities.nuW : 1;
    const jitter = psdProjectSym2(scaleSym2(quantities.qSampleMm2, 1 / nuW));
    return deliveredBaseXy + jitter[2];
  };

  const jackknifeVariance = (
    frames: CausticFrameObservation[],
    nominal: CausticPlaneGroup,
    groupInput: CausticGroupInput,
  ): number => {
    const n = frames.length;
    if (n < 2) return Number.NaN;
    const values = new Array<number>(n);
    let mean = 0;
    for (let k = 0; k < n; k += 1) {
      const value = cxyFromFrames(frames.filter((_frame, index) => index !== k), nominal, groupInput);
      values[k] = value;
      mean += value / n;
    }
    let sumSquares = 0;
    for (const value of values) sumSquares += (value - mean) * (value - mean);
    return ((n - 1) / n) * sumSquares;
  };

  const observedCxyValues = activeNominals.map((nominal, index) =>
    cxyFromFrames(usableFramesByPlane[index], nominal, groupMap.get(nominal.groupId)!),
  );
  const observedFit = fitQuadratic(zCoordinates, observedCxyValues, null);
  if (observedFit.rank !== 3) {
    return {
      status: "undetermined",
      reasons: ["rank-deficient", RECOVERY_REASON_COUPLING_EVIDENCE_UNAVAILABLE],
      evidenceDigest,
    };
  }

  const h = [new Array<number>(activeNominals.length), new Array<number>(activeNominals.length), new Array<number>(activeNominals.length)];
  for (let gIdx = 0; gIdx < activeNominals.length; gIdx += 1) {
    const unitFit = fitQuadratic(zCoordinates, activeNominals.map((_group, index) => index === gIdx ? 1 : 0), null);
    if (unitFit.rank !== 3) {
      return {
        status: "undetermined",
        reasons: ["rank-deficient", RECOVERY_REASON_COUPLING_EVIDENCE_UNAVAILABLE],
        evidenceDigest,
      };
    }
    for (let j = 0; j < 3; j += 1) h[j][gIdx] = unitFit.scaledCoefficients[j];
  }
  const varianceUnavailable = (): AssessRecoveryAxisModelResult => ({
    status: "undetermined",
    reasons: [RECOVERY_REASON_COUPLING_VARIANCE_UNAVAILABLE, RECOVERY_REASON_COUPLING_EVIDENCE_UNAVAILABLE],
    evidenceDigest,
  });
  const observedVariances = activeNominals.map((nominal, gIdx) => jackknifeVariance(
    usableFramesByPlane[gIdx], nominal, groupMap.get(nominal.groupId)!,
  ));
  const roundingBudget = 64 * Number.EPSILON * secondMomentScaleMm2(activeNominals);
  // I-69 (Sol 6.1): the delivered products are not calibrated for this gate yet.
  if (requestedSource !== "intrinsic") {
    return { status: "undetermined", reasons: [RECOVERY_REASON_COUPLING_EVIDENCE_UNAVAILABLE], evidenceDigest };
  }
  if (observedVariances.some((value) => !Number.isFinite(value))) return varianceUnavailable();

  const result = signFlipCouplingTest({
    h,
    planeValues: observedCxyValues,
    planeVariances: observedVariances,
    roundingBudget,
  });
  if (result.status === "too-few-planes") {
    return { status: "undetermined", reasons: [RECOVERY_REASON_COUPLING_EVIDENCE_UNAVAILABLE], evidenceDigest };
  }
  if (result.status === "variance-unavailable") return varianceUnavailable();

  // I-69 (release math cut, Sol 6.1): plane sign-flip test. Under the null the
  // plane values are sign-symmetric given their variances, so the Wald statistic
  // of H(s * m) over all 2^(B-1) sign patterns is an exact finite reference
  // (Hemerik-Goeman); coupled iff at most 5 % of the patterns reach the observed
  // statistic. Delivered products are not calibrated and read undetermined.
  if (result.status === "coupled") {
    return {
      status: "coupled",
      reasons: [RECOVERY_REASON_COUPLED_SOURCE_UNSUPPORTED, "significant-cross-moments"],
      evidenceDigest,
    };
  }

  if (axesDeclared === "lab-decoupled") {
    return {
      status: "compatible-assumption",
      reasons: [],
      evidenceDigest,
    };
  }

  return {
    status: "undetermined",
    reasons: [RECOVERY_REASON_COUPLING_EVIDENCE_UNAVAILABLE],
    evidenceDigest,
  };
}

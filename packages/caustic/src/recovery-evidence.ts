import { dmath } from "../../core/src/index.ts";
import type {
  CampaignCalibration,
  CausticCampaignFit,
  CausticCampaignInput,
  CausticFrameObservation,
  CausticGroupInput,
  CausticPlaneGroup,
  MeasuredSourceEnsemble,
} from "./contracts.ts";
import { ensembleCalibrationDigestOf, ensembleDigestOf, generateMeasuredSourceEnsemble } from "./ensemble.ts";
import { campaignFitFingerprint, planeGroupFingerprint } from "./fingerprint.ts";
import { fitAggregatedCampaign, orderPlaneGroups } from "./fit.ts";
import { aggregateCausticPlaneGroup } from "./group.ts";
import { effectivePlaneStatus } from "./observation.ts";
import {
  MIN_DISTINCT_REPEAT_OBSERVATIONS,
  bindRecoveryEvidenceToFit,
  canonicalRecoveryEvidenceDigest,
  countRepeatObservations,
  framesInNominalOrder,
  usableCalibration,
  type RecoveryEvidenceBindingCause,
} from "./recovery-coupling.ts";
import {
  RECOVERY_EVIDENCE_SCHEMA_VERSION,
  type RecoveryModelReason,
  type SourceRecoveryModelEvidence,
} from "./recovery-contracts.ts";

function isDeterministicSqrtError(error: unknown): error is dmath.DeterministicSqrtError {
  return (
    error instanceof dmath.DeterministicSqrtError ||
    (typeof error === "object" &&
      error !== null &&
      (error as { code?: unknown }).code === dmath.DETERMINISTIC_SQRT_SEED_OUT_OF_RANGE)
  );
}

// ============================================================================
// Evidence builder of the fresh recovery path (Plan Stufe 5c, lane E).
//
// A fresh recovery has no archived evidence body yet. It gets one from the fit
// order that was really sent - the preserved fit order - and from nothing else:
// the order is re-aggregated under the recipe of the production fit job, the
// result has to BE the nominal groups the fit returned, the refit has to BE the
// fit, and the body built from that has to pass the binding frozen in 5b
// (`bindRecoveryEvidenceToFit`). Every step is an exact comparison; a step that
// does not reproduce is a named refusal, never a repaired input.
//
// Without a preserved order, `reconstructPreservedFitOrder` restores one from
// archived observations, nominal groups and a KNOWN complete calibration, under
// the same exact checks. A calibration is never assumed.
// ============================================================================

/**
 * The preserved fit order (Plan Stufe 5c, L2): the campaign input exactly as it
 * was sent to the fit job, and exactly what that job consumes.
 *
 * - `groups`: every plane group with every frame it was sent with, blocked
 *   frames included (the aggregation excludes them itself and records them in
 *   `excludedFrames`), its `weighting`, its shared centroid error
 *   (`commonCentroidErrorMm2`) and the energy/centroid independence flag.
 * - `source`: the product the fit consumes.
 * - `calibration`: the complete campaign calibration; its PRNG seed also seeds
 *   the aggregation of every group (`(seed ^ canonical index) >>> 0`) and the
 *   lack-of-fit draws.
 * - Fit options: `fitWeighting`, `wavelengthUm`, `zRefMm`.
 * - Draw counts: `ensembleDraws` is the only one the order sets; the
 *   aggregation null draws and the lack-of-fit draws are the pinned defaults of
 *   the production job and are stated by the group bodies (`jitter.nullDraws`)
 *   and the fit (`lackOfFit.nDraws`) it produced.
 *
 * This is the contract type of the fit job itself, deliberately not a second
 * shape: a preserved order that could hold something the job never read would
 * be a record of a fit that never ran.
 */
export type PreservedFitOrder = CausticCampaignInput;

/** Every reason the builder or the reconstruction refuses with. */
export const RECOVERY_EVIDENCE_BUILD_ERROR_CODES = [
  /** A required input, field or the complete calibration is not there. */
  "evidence-input-unavailable",
  /** A group or frame identity occurs twice. */
  "evidence-duplicate-identity",
  /** A frame the nominal group names is not in the fit order. */
  "evidence-frame-missing",
  /** The fit order carries a frame the nominal group never named. */
  "evidence-foreign-frame",
  /** A group that is not a group of this fit, or a plane under another position. */
  "evidence-foreign-group",
  /** Order, fit and nominal groups do not state one source product. */
  "evidence-source-product-mismatch",
  /** A number that cannot be archived exactly (NaN or an infinity). */
  "evidence-nonfinite-number",
  /** A cross moment Cxy is missing; it is never filled in with zero. */
  "evidence-cross-moment-missing",
  /** The order does not re-aggregate to a nominal group, or its body disagrees with its label. */
  "evidence-group-fingerprint-mismatch",
  /** The order does not restate the campaign identity of the fit. */
  "evidence-campaign-fingerprint-mismatch",
  /** The order does not refit to this fit, or the fit does not carry its own stamp. */
  "evidence-fit-fingerprint-mismatch",
  /** The restored order does not regenerate both digests of the measured ensemble. */
  "evidence-ensemble-digest-mismatch",
  /** The built body does not pass the binding frozen in 5b. */
  "evidence-binding-refused",
] as const;

export type RecoveryEvidenceBuildErrorCode = (typeof RECOVERY_EVIDENCE_BUILD_ERROR_CODES)[number];

/** One named refusal, with the place in the input it refers to. */
export type RecoveryEvidenceBuildError = {
  code: RecoveryEvidenceBuildErrorCode;
  /** Dotted path into the caller's input, e.g. `fitInput.groups[2].frames[4].lab.covXyMm2`. */
  path: string;
  /** The plane group the refusal concerns, when it concerns one. */
  groupId?: string;
  /** The frame the refusal concerns, when it concerns one. */
  frameId?: string;
  /** The cause the frozen binding named, for `evidence-binding-refused`. */
  bindingCause?: RecoveryEvidenceBindingCause;
  /** English diagnostic for logs; user-facing texts are mapped from `code`. */
  detail: string;
};

/**
 * The repeat state of one included plane group, counted exactly as the coupling
 * gate counts it (`countRepeatObservations`).
 */
export type RecoveryRepeatReport = {
  groupId: string;
  zMm: number;
  /** Frames the aggregation does not exclude. */
  usableCount: number;
  /** Distinct observations among them; renamed copies count once. */
  distinctCount: number;
  /** Distinct observations the gate requires. */
  required: typeof MIN_DISTINCT_REPEAT_OBSERVATIONS;
};

export type BuildRecoveryModelEvidenceInput = {
  /** The campaign fit the evidence is for, as the fit job returned it (enrichment allowed). */
  fit: CausticCampaignFit;
  /** Every plane group the fit job aggregated, blocked ones included. */
  nominalGroups: readonly CausticPlaneGroup[];
  /** The fit order that produced `fit` and `nominalGroups`. */
  fitInput: PreservedFitOrder;
};

export type BuildRecoveryModelEvidenceResult =
  | {
      ok: true;
      evidence: SourceRecoveryModelEvidence;
      /** One entry per included plane group, in canonical order (z, then group id). */
      repeats: RecoveryRepeatReport[];
      /**
       * `insufficient-repeats` when any included plane falls short: the body is
       * honest and may be archived, but it releases nothing.
       */
      reasons: Extract<RecoveryModelReason, "insufficient-repeats">[];
    }
  | { ok: false; errors: RecoveryEvidenceBuildError[] };

export type ReconstructPreservedFitOrderInput = {
  /** The archived campaign fit (enrichment allowed). */
  fit: CausticCampaignFit;
  /** The archived nominal plane groups, blocked ones included. */
  nominalGroups: readonly CausticPlaneGroup[];
  /** The archived observations, grouped as they were sent: weighting and shared errors included. */
  frameGroups: readonly CausticGroupInput[];
  /** The KNOWN complete calibration of the campaign; never assumed. */
  calibration: CampaignCalibration | null | undefined;
  /** The archived measured ensemble; restoring its draw count makes the order complete. */
  ensemble?: MeasuredSourceEnsemble | null;
};

export type ReconstructPreservedFitOrderResult =
  | {
      ok: true;
      /** Groups in canonical order, frames in the order the nominal groups state. */
      fitInput: PreservedFitOrder;
      /**
       * True when an archived ensemble was given and the restored order
       * regenerates both of its digests; only then does the order carry
       * `ensembleDraws` and count as complete.
       */
      ensembleReproduced: boolean;
    }
  | { ok: false; errors: RecoveryEvidenceBuildError[] };

// ----------------------------------------------------------------------------
// Small structural helpers. Every input here may come from an imported file, so
// nothing is trusted to have the shape its type claims.
// ----------------------------------------------------------------------------

type UnknownRecord = Record<string, unknown>;

const SOURCE_PRODUCTS: readonly CausticCampaignInput["source"][] = [
  "intrinsic",
  "delivered-sample",
  "delivered-population",
];

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function isSourceProduct(value: unknown): value is CausticCampaignInput["source"] {
  return typeof value === "string" && (SOURCE_PRODUCTS as readonly string[]).includes(value);
}

function describe(value: unknown): string {
  if (typeof value === "number") return String(value);
  if (typeof value === "string") return JSON.stringify(value);
  if (value === null) return "null";
  if (value === undefined) return "nothing";
  return Array.isArray(value) ? "an array" : `a ${typeof value}`;
}

/** Error sink with the context every refusal of one pass shares. */
class Refusals {
  readonly errors: RecoveryEvidenceBuildError[] = [];

  add(
    code: RecoveryEvidenceBuildErrorCode,
    path: string,
    detail: string,
    extra: { groupId?: string; frameId?: string; bindingCause?: RecoveryEvidenceBindingCause } = {},
  ): void {
    if (this.errors.some((entry) => entry.path === path && entry.code === code)) return;
    this.errors.push({
      code,
      path,
      ...(extra.groupId === undefined ? {} : { groupId: extra.groupId }),
      ...(extra.frameId === undefined ? {} : { frameId: extra.frameId }),
      ...(extra.bindingCause === undefined ? {} : { bindingCause: extra.bindingCause }),
      detail,
    });
  }

  get any(): boolean {
    return this.errors.length > 0;
  }
}

/** Noise diagnostics a frame without a noise model states as "none": NaN in memory, null in an archive. */
const UNAVAILABLE_NOISE_FIELDS = ["widthScatterPercentX", "widthScatterPercentY", "sVarianceMm4X", "sVarianceMm4Y"] as const;

/** A copy of the frame in its archived form: unavailable noise and ring diagnostics as null. Other values untouched. */
function archivableFrame<T>(frame: T): T {
  if (!isRecord(frame)) return frame;
  let archived: UnknownRecord = frame;
  if (isRecord(frame.noise) && frame.noise.available === false) {
    const noise: UnknownRecord = { ...frame.noise };
    for (const key of UNAVAILABLE_NOISE_FIELDS) {
      const value = noise[key];
      if (typeof value === "number" && !Number.isFinite(value)) noise[key] = null;
    }
    archived = { ...frame, noise };
  }
  if (isRecord(frame.sweep)) {
    const sweep: UnknownRecord = { ...frame.sweep };
    let changed = false;
    // Release math cut: the ring sensitivities and the near-ring width statistic
    // are unavailable as NaN in the same way and archive as null.
    for (const key of [
      "ringSignalCounts",
      "ringNullQ99Counts",
      "ringFarSignalCounts",
      "ringFarNullQ99Counts",
      "ringSensitivityNear",
      "ringSensitivityFar",
      "nearWidthResidualZ",
      "nearWidthNullQ95Z",
    ] as const) {
      const value = sweep[key];
      if (typeof value === "number" && !Number.isFinite(value)) {
        sweep[key] = null;
        changed = true;
      }
    }
    if (changed) {
      if (archived === frame) archived = { ...frame };
      archived.sweep = sweep;
    }
  }
  return archived as T;
}

/**
 * Every number an archived body cannot carry, and every value JSON cannot carry
 * at all.
 *
 * The evidence is archived as JSON, and JSON writes NaN and the infinities as
 * `null`: a body holding one would come back as a different body with a
 * different digest. The builder therefore refuses it by path instead of
 * archiving a statement that does not survive its own archive.
 */
function collectUnarchivable(
  value: unknown,
  path: string,
  refusals: Refusals,
  context: { groupId?: string; frameId?: string },
  seen: WeakSet<object> = new WeakSet(),
): void {
  if (value === null || value === undefined) return;
  switch (typeof value) {
    case "number":
      if (!Number.isFinite(value)) {
        refusals.add("evidence-nonfinite-number", path, `${path} is ${String(value)}, which no archive can state`, context);
      }
      return;
    case "string":
    case "boolean":
      return;
    case "object": {
      if (seen.has(value)) {
        refusals.add("evidence-input-unavailable", path, `${path} refers back to itself`, context);
        return;
      }
      seen.add(value);
      if (Array.isArray(value)) {
        value.forEach((entry, index) => collectUnarchivable(entry, `${path}[${index}]`, refusals, context, seen));
      } else {
        for (const [key, entry] of Object.entries(value as UnknownRecord)) {
          collectUnarchivable(entry, `${path}.${key}`, refusals, context, seen);
        }
      }
      seen.delete(value);
      return;
    }
    default:
      refusals.add("evidence-input-unavailable", path, `${path} is ${describe(value)}, which no archive can state`, context);
  }
}

/** Parameter field of each distribution family, `null` for the parameterless ones. */
const DISTRIBUTION_PARAMETER: Record<string, string | null> = {
  fixed: null,
  unknown: null,
  normal: "sigma",
  rectangular: "halfWidth",
  triangular: "halfWidth",
  lognormal: "sigmaLog",
};

/**
 * Is this a COMPLETE campaign calibration: five families with a known
 * distribution and a finite parameter, the pinned PRNG with an integer seed,
 * and, if stated, a finite covariance?
 *
 * The binding's `usableCalibration` is the floor (it only has to hash the
 * object); a fit order needs every parameter the aggregation, the fit and the
 * ensemble will read. A calibration that is missing or incomplete is
 * `evidence-input-unavailable` - it is never completed by assumption.
 */
function checkCalibration(value: unknown, path: string, refusals: Refusals): value is CampaignCalibration {
  const before = refusals.errors.length;
  if (usableCalibration(value) === null) {
    refusals.add(
      "evidence-input-unavailable",
      path,
      `${path} is missing or incomplete; the calibration of a fit order is never assumed`,
    );
    return false;
  }
  const calibration = value as UnknownRecord;
  for (const family of ["pitchX", "pitchY", "wavelength", "zOrigin", "zScale"] as const) {
    const entry = calibration[family] as UnknownRecord;
    const kind = entry.kind as string;
    if (!Object.prototype.hasOwnProperty.call(DISTRIBUTION_PARAMETER, kind)) {
      refusals.add("evidence-input-unavailable", `${path}.${family}.kind`, `${path}.${family} names no known distribution (${describe(kind)})`);
      continue;
    }
    const parameter = DISTRIBUTION_PARAMETER[kind];
    if (parameter !== null && typeof entry[parameter] !== "number") {
      refusals.add(
        "evidence-input-unavailable",
        `${path}.${family}.${parameter}`,
        `${path}.${family} is ${kind} but states no ${parameter}`,
      );
    }
  }
  const prng = calibration.prng as UnknownRecord;
  if (prng.name !== "mulberry32-v1") {
    refusals.add("evidence-input-unavailable", `${path}.prng.name`, `${path}.prng names no known generator (${describe(prng.name)})`);
  }
  if (!Number.isInteger(prng.seed)) {
    refusals.add("evidence-input-unavailable", `${path}.prng.seed`, `${path}.prng.seed is not an integer (${describe(prng.seed)})`);
  }
  if (calibration.covariance !== undefined) {
    const covariance = calibration.covariance;
    if (!Array.isArray(covariance) || !covariance.every((row) => Array.isArray(row) && row.every((cell) => typeof cell === "number"))) {
      refusals.add("evidence-input-unavailable", `${path}.covariance`, `${path}.covariance is not a matrix of numbers`);
    }
  }
  collectUnarchivable(value, path, refusals, {});
  return refusals.errors.length === before;
}

/** The fields of a plane group the fit job reads; nothing else belongs to an order. */
const ORDER_GROUP_FIELDS = [
  "groupId",
  "zMm",
  "frames",
  "weighting",
  "commonCentroidErrorMm2",
  "energyCentroidIndependenceConfirmed",
] as const;

/**
 * A plane group reduced to what the fit job reads, fields it does not state
 * left out rather than filled in.
 *
 * Whatever else a caller keeps on a group (display state, row bookkeeping) was
 * never an input of the fit, so it has no place in an order or an evidence body
 * - and a missing `weighting` stays missing, to be refused, not taken to be
 * `equal`.
 */
function orderGroupFields(group: unknown): CausticGroupInput {
  const source = group as UnknownRecord;
  const picked: UnknownRecord = {};
  for (const field of ORDER_GROUP_FIELDS) {
    if (source[field] !== undefined) picked[field] = source[field];
  }
  return picked as unknown as CausticGroupInput;
}

/** Where the refusals of one verification pass point into the caller's input. */
type InputPaths = {
  /** Path of the order as a whole. */
  order: string;
  /** Path of an order-level field (`wavelengthUm`, `source`, ...). */
  field: (name: string) => string;
  calibration: string;
  /** Path of the order group at this index of the caller's array. */
  group: (index: number) => string;
  /** Path of the nominal group at this index of the caller's array. */
  nominal: (index: number) => string;
};

type VerifiedOrder = {
  /** The order groups in canonical order, frames in the order the nominal groups state. */
  orderGroups: CausticGroupInput[];
  /** The groups the order aggregates to, in canonical order: the nominal groups, proven. */
  reproduced: CausticPlaneGroup[];
  /** The fit the order refits to: `fit`, proven. */
  refit: CausticCampaignFit;
  calibration: CampaignCalibration;
  source: CausticCampaignInput["source"];
};

/**
 * Does this fit order produce exactly this fit and these nominal groups?
 *
 * The recipe is the one of the production fit job: groups in canonical order
 * (`orderPlaneGroups`), each aggregated with `(seed ^ index) >>> 0` under the
 * requested product, then `fitAggregatedCampaign` with the order's options and
 * no pre-excluded groups. The frames of a group are laid out in the order its
 * nominal group states (`framesInNominalOrder`, shared with the binding), so a
 * raw frame arrangement that differs only in how it was listed is the same
 * order - and a frame the nominal group does not name, or does not find, makes
 * it another one.
 */
function verifyFitOrder(
  fit: unknown,
  nominalGroups: unknown,
  order: unknown,
  paths: InputPaths,
): { ok: true; verified: VerifiedOrder } | { ok: false; errors: RecoveryEvidenceBuildError[] } {
  const refusals = new Refusals();

  // --- the fit ------------------------------------------------------------
  if (!isRecord(fit)) {
    refusals.add("evidence-input-unavailable", "fit", "no campaign fit was given");
    return { ok: false, errors: refusals.errors };
  }
  if (!isNonEmptyString(fit.fingerprint) || !isNonEmptyString(fit.campaignFingerprint)) {
    refusals.add("evidence-input-unavailable", "fit.fingerprint", "the fit states no fit or campaign fingerprint");
  }
  if (!Array.isArray(fit.includedGroupIds) || !fit.includedGroupIds.every(isNonEmptyString)) {
    refusals.add("evidence-input-unavailable", "fit.includedGroupIds", "the fit states no included plane groups");
  }
  if (!Array.isArray(fit.excludedGroups) || !fit.excludedGroups.every((entry) => isRecord(entry) && isNonEmptyString(entry.groupId))) {
    refusals.add("evidence-input-unavailable", "fit.excludedGroups", "the fit states no excluded plane groups");
  }
  if (!isSourceProduct(fit.source)) {
    refusals.add("evidence-input-unavailable", "fit.source", "the fit states no source product");
  }

  // --- the order header -----------------------------------------------------
  if (!isRecord(order)) {
    refusals.add("evidence-input-unavailable", paths.order, "no fit order was given");
    return { ok: false, errors: refusals.errors };
  }
  if (order.schemaVersion !== "1") {
    refusals.add("evidence-input-unavailable", paths.field("schemaVersion"), `the fit order has no known schema (${describe(order.schemaVersion)})`);
  }
  for (const field of ["wavelengthUm", "zRefMm"] as const) {
    const value = order[field];
    if (typeof value !== "number") {
      refusals.add("evidence-input-unavailable", paths.field(field), `${paths.field(field)} is ${describe(value)}, not a number`);
    } else if (!Number.isFinite(value)) {
      refusals.add("evidence-nonfinite-number", paths.field(field), `${paths.field(field)} is ${String(value)}`);
    }
  }
  if (order.source === undefined) {
    refusals.add("evidence-input-unavailable", paths.field("source"), "the fit order states no source product");
  } else if (!isSourceProduct(order.source)) {
    refusals.add("evidence-source-product-mismatch", paths.field("source"), `${describe(order.source)} is not a source product`);
  } else if (isSourceProduct(fit.source) && order.source !== fit.source) {
    refusals.add(
      "evidence-source-product-mismatch",
      paths.field("source"),
      `the fit order asks for ${order.source}, the fit consumed ${fit.source}`,
    );
  }
  if (order.fitWeighting !== "ols" && order.fitWeighting !== "wls") {
    refusals.add("evidence-input-unavailable", paths.field("fitWeighting"), `the fit order states no fit weighting (${describe(order.fitWeighting)})`);
  }
  if (order.ensembleDraws !== undefined && !(Number.isInteger(order.ensembleDraws) && (order.ensembleDraws as number) > 0)) {
    refusals.add(
      typeof order.ensembleDraws === "number" && !Number.isFinite(order.ensembleDraws) ? "evidence-nonfinite-number" : "evidence-input-unavailable",
      paths.field("ensembleDraws"),
      `${paths.field("ensembleDraws")} is ${describe(order.ensembleDraws)}, not a positive integer`,
    );
  }
  const calibrationOk = checkCalibration(order.calibration, paths.calibration, refusals);

  // --- the nominal groups ---------------------------------------------------
  const nominalById = new Map<string, { nominal: CausticPlaneGroup; index: number }>();
  if (!Array.isArray(nominalGroups) || nominalGroups.length === 0) {
    refusals.add("evidence-input-unavailable", "nominalGroups", "no nominal plane groups were given");
  } else {
    nominalGroups.forEach((candidate: unknown, index) => {
      const path = paths.nominal(index);
      if (
        !isRecord(candidate) ||
        !isNonEmptyString(candidate.groupId) ||
        !isNonEmptyString(candidate.fingerprint) ||
        !Array.isArray(candidate.includedFrameIds) ||
        !candidate.includedFrameIds.every(isNonEmptyString) ||
        !Array.isArray(candidate.excludedFrames) ||
        !candidate.excludedFrames.every((entry) => isRecord(entry) && isNonEmptyString(entry.frameId)) ||
        !isRecord(candidate.s) ||
        !isRecord(candidate.intrinsic)
      ) {
        refusals.add("evidence-input-unavailable", path, `${path} is not a nominal plane group`);
        return;
      }
      const nominal = candidate as unknown as CausticPlaneGroup;
      if (nominalById.has(nominal.groupId)) {
        refusals.add("evidence-duplicate-identity", `${path}.groupId`, `plane group ${nominal.groupId} is stated twice`, {
          groupId: nominal.groupId,
        });
        return;
      }
      nominalById.set(nominal.groupId, { nominal, index });
      checkNominalGroupNumericFields(nominal as unknown as UnknownRecord, path, refusals);
      const named = new Set<string>();
      const names = [
        ...nominal.excludedFrames.map((entry, at) => ({ frameId: entry.frameId, at: `${path}.excludedFrames[${at}].frameId` })),
        ...nominal.includedFrameIds.map((frameId, at) => ({ frameId, at: `${path}.includedFrameIds[${at}]` })),
      ];
      for (const { frameId, at } of names) {
        if (named.has(frameId)) {
          refusals.add("evidence-duplicate-identity", at, `plane group ${nominal.groupId} names frame ${frameId} twice`, {
            groupId: nominal.groupId,
            frameId,
          });
        }
        named.add(frameId);
      }
    });
  }

  // --- the order groups -----------------------------------------------------
  const orderById = new Map<string, { group: CausticGroupInput; index: number }>();
  const frameOwner = new Map<string, string>();
  if (!Array.isArray(order.groups) || order.groups.length === 0) {
    refusals.add("evidence-input-unavailable", paths.field("groups"), "the fit order carries no plane groups");
  } else {
    order.groups.forEach((candidate: unknown, index) => {
      const path = paths.group(index);
      if (!isRecord(candidate) || !isNonEmptyString(candidate.groupId)) {
        refusals.add("evidence-input-unavailable", path, `${path} is not a plane group of a fit order`);
        return;
      }
      const groupId = candidate.groupId;
      if (typeof candidate.zMm !== "number") {
        refusals.add("evidence-input-unavailable", `${path}.zMm`, `plane group ${groupId} states no position`, { groupId });
      }
      if (candidate.weighting !== "equal" && candidate.weighting !== "signal") {
        refusals.add("evidence-input-unavailable", `${path}.weighting`, `plane group ${groupId} states no weighting`, { groupId });
      }
      if (candidate.commonCentroidErrorMm2 !== undefined) {
        const common = candidate.commonCentroidErrorMm2;
        if (!Array.isArray(common) || common.length !== 3 || !common.every((entry) => typeof entry === "number")) {
          refusals.add("evidence-input-unavailable", `${path}.commonCentroidErrorMm2`, `plane group ${groupId} states a shared centroid error that is not three numbers`, { groupId });
        }
      }
      if (candidate.energyCentroidIndependenceConfirmed !== undefined && typeof candidate.energyCentroidIndependenceConfirmed !== "boolean") {
        refusals.add("evidence-input-unavailable", `${path}.energyCentroidIndependenceConfirmed`, `plane group ${groupId} states no yes or no`, { groupId });
      }
      if (!Array.isArray(candidate.frames) || candidate.frames.length === 0) {
        refusals.add("evidence-input-unavailable", `${path}.frames`, `plane group ${groupId} carries no frames`, { groupId });
        return;
      }
      if (orderById.has(groupId)) {
        refusals.add("evidence-duplicate-identity", `${path}.groupId`, `the fit order carries plane group ${groupId} twice`, { groupId });
        return;
      }
      const group = candidate as unknown as CausticGroupInput;
      orderById.set(groupId, { group, index });
      group.frames.forEach((frame: unknown, frameIndex) => {
        const framePath = `${path}.frames[${frameIndex}]`;
        if (!isRecord(frame) || !isNonEmptyString(frame.frameId)) {
          refusals.add("evidence-input-unavailable", framePath, `${framePath} is not a frame observation`, { groupId });
          return;
        }
        const frameId = frame.frameId;
        const owner = frameOwner.get(frameId);
        if (owner !== undefined) {
          refusals.add(
            "evidence-duplicate-identity",
            `${framePath}.frameId`,
            owner === groupId
              ? `plane group ${groupId} carries frame ${frameId} twice`
              : `frame ${frameId} is filed under plane groups ${owner} and ${groupId}`,
            { groupId, frameId },
          );
          return;
        }
        frameOwner.set(frameId, groupId);
        checkConsumedFrameFields(frame, framePath, groupId, refusals);
        checkArchivedFrameNumericFields(frame, framePath, groupId, refusals);
        collectUnarchivable(archivableFrame(frame), framePath, refusals, { groupId, frameId });
      });
      for (const [key, value] of Object.entries(candidate)) {
        if (key !== "frames") collectUnarchivable(value, `${path}.${key}`, refusals, { groupId });
      }
    });
  }

  if (refusals.any || !calibrationOk) return { ok: false, errors: refusals.errors };

  // --- one campaign: fit, nominal groups and order name the same planes ------
  const fitRecord = fit as unknown as CausticCampaignFit;
  const included = new Set(fitRecord.includedGroupIds);
  const fitGroupIds = new Set<string>([...fitRecord.includedGroupIds, ...fitRecord.excludedGroups.map((entry) => entry.groupId)]);
  for (const [groupId, { index }] of nominalById) {
    if (!fitGroupIds.has(groupId)) {
      refusals.add("evidence-foreign-group", paths.nominal(index), `nominal group ${groupId} is not a plane group of this fit`, { groupId });
    }
  }
  for (const groupId of fitGroupIds) {
    if (!nominalById.has(groupId)) {
      refusals.add("evidence-input-unavailable", "nominalGroups", `no nominal group states plane group ${groupId} of this fit`, { groupId });
    }
  }
  for (const [groupId, { group, index }] of orderById) {
    const entry = nominalById.get(groupId);
    if (entry === undefined) {
      refusals.add("evidence-foreign-group", paths.group(index), `the fit order carries plane group ${groupId}, which no nominal group of this fit states`, { groupId });
      continue;
    }
    if (group.zMm !== entry.nominal.zMm) {
      refusals.add(
        "evidence-foreign-group",
        `${paths.group(index)}.zMm`,
        `plane group ${groupId} sits at z = ${group.zMm} mm in the fit order and at z = ${entry.nominal.zMm} mm in its nominal group`,
        { groupId },
      );
    }
  }
  for (const groupId of nominalById.keys()) {
    if (fitGroupIds.has(groupId) && !orderById.has(groupId)) {
      refusals.add("evidence-input-unavailable", paths.field("groups"), `the fit order carries no observations for plane group ${groupId}`, {
        groupId,
      });
    }
  }
  if (refusals.any) return { ok: false, errors: refusals.errors };

  // --- frames: exactly the ones each nominal group names --------------------
  const source = order.source as CausticCampaignInput["source"];
  for (const [groupId, { group, index }] of orderById) {
    const { nominal, index: nominalIndex } = nominalById.get(groupId)!;
    const present = new Set(group.frames.map((frame) => frame.frameId));
    const named = new Set([...nominal.excludedFrames.map((entry) => entry.frameId), ...nominal.includedFrameIds]);
    for (const frameId of named) {
      if (!present.has(frameId)) {
        refusals.add("evidence-frame-missing", `${paths.group(index)}.frames`, `plane group ${groupId} lacks frame ${frameId}, which its nominal group names`, {
          groupId,
          frameId,
        });
      }
    }
    group.frames.forEach((frame, frameIndex) => {
      if (!named.has(frame.frameId)) {
        refusals.add(
          "evidence-foreign-frame",
          `${paths.group(index)}.frames[${frameIndex}]`,
          `plane group ${groupId} carries frame ${frame.frameId}, which its nominal group never named`,
          { groupId, frameId: frame.frameId },
        );
      }
    });
    // The product and the cross moment of every plane the fit consumed.
    if (included.has(groupId)) {
      const path = paths.nominal(nominalIndex);
      const s = nominal.s as unknown as UnknownRecord;
      const sx = isRecord(s.x) ? s.x.sSource : undefined;
      const sy = isRecord(s.y) ? s.y.sSource : undefined;
      if (sx !== source || sy !== source) {
        refusals.add(
          "evidence-source-product-mismatch",
          `${path}.s`,
          `nominal group ${groupId} carries its second moments from ${describe(sx)}/${describe(sy)}, the order asks for ${source}`,
          { groupId },
        );
      }
      const intrinsic = nominal.intrinsic as unknown as UnknownRecord;
      if (!Array.isArray(intrinsic.covMm2) || typeof intrinsic.covMm2[2] !== "number") {
        refusals.add("evidence-cross-moment-missing", `${path}.intrinsic.covMm2[2]`, `nominal group ${groupId} states no cross moment`, { groupId });
      }
      if (source !== "intrinsic") {
        const delivered = isRecord(nominal.delivered) ? (nominal.delivered as unknown as UnknownRecord) : {};
        const key = source === "delivered-sample" ? "sample" : "population";
        const product = delivered[key];
        if (!isRecord(product) || product.kind !== "estimate") {
          refusals.add("evidence-source-product-mismatch", `${path}.delivered.${key}`, `nominal group ${groupId} carries no ${source} estimate`, { groupId });
        } else if (!Array.isArray(product.covMm2) || typeof product.covMm2[2] !== "number") {
          refusals.add("evidence-cross-moment-missing", `${path}.delivered.${key}.covMm2[2]`, `nominal group ${groupId} states no delivered cross moment`, { groupId });
        }
      }
    }
    collectUnarchivable(nominal, paths.nominal(nominalIndex), refusals, { groupId });
  }
  if (refusals.any) return { ok: false, errors: refusals.errors };

  // --- reproduction: the production recipe, compared exactly ----------------
  const calibration = order.calibration as CampaignCalibration;
  const seed = calibration.prng.seed >>> 0;
  const canonical = orderPlaneGroups([...orderById.values()].map(({ group }) => group));
  const orderGroups: CausticGroupInput[] = [];
  const reproduced: CausticPlaneGroup[] = [];
  canonical.forEach((group, position) => {
    const { nominal, index: nominalIndex } = nominalById.get(group.groupId)!;
    // Both sets of names agree (checked above), so the layout always exists.
    const laidOut = orderGroupFields(framesInNominalOrder(nominal, group) as CausticGroupInput);
    orderGroups.push(laidOut);
    let aggregate: CausticPlaneGroup;
    try {
      aggregate = aggregateCausticPlaneGroup(laidOut, { seed: (seed ^ position) >>> 0, source });
    } catch (error) {
      if (isDeterministicSqrtError(error)) throw error;
      refusals.add(
        "evidence-group-fingerprint-mismatch",
        paths.nominal(nominalIndex),
        `the frames of plane group ${group.groupId} cannot be aggregated: ${error instanceof Error ? error.message : String(error)}`,
        { groupId: group.groupId },
      );
      return;
    }
    reproduced.push(aggregate);
    if (aggregate.fingerprint !== nominal.fingerprint) {
      refusals.add(
        "evidence-group-fingerprint-mismatch",
        `${paths.nominal(nominalIndex)}.fingerprint`,
        `the fit order aggregates plane group ${group.groupId} to ${aggregate.fingerprint}, its nominal group states ${nominal.fingerprint}`,
        { groupId: group.groupId },
      );
    } else if (planeGroupFingerprint(nominal) !== nominal.fingerprint) {
      refusals.add(
        "evidence-group-fingerprint-mismatch",
        paths.nominal(nominalIndex),
        `the body of nominal group ${group.groupId} is not the body its fingerprint was taken over`,
        { groupId: group.groupId },
      );
    }
  });
  if (refusals.any) return { ok: false, errors: refusals.errors };

  // --- the refit: the order has to BE this fit ------------------------------
  const refit = fitAggregatedCampaign({
    groups: reproduced,
    wavelengthUm: order.wavelengthUm as number,
    zRefMm: order.zRefMm as number,
    source,
    fitWeighting: order.fitWeighting as "ols" | "wls",
    calibration,
  });
  if (refit.campaignFingerprint !== fitRecord.campaignFingerprint) {
    refusals.add(
      "evidence-campaign-fingerprint-mismatch",
      "fit.campaignFingerprint",
      `the fit order restates the campaign as ${refit.campaignFingerprint}, the fit states ${fitRecord.campaignFingerprint}`,
    );
  } else if (campaignFitFingerprint(fitRecord) !== fitRecord.fingerprint) {
    refusals.add("evidence-fit-fingerprint-mismatch", "fit", "the fit body is not the body its fingerprint was taken over");
  } else if (refit.fingerprint !== fitRecord.fingerprint) {
    refusals.add(
      "evidence-fit-fingerprint-mismatch",
      paths.order,
      `the fit order refits to ${refit.fingerprint}, the fit states ${fitRecord.fingerprint}`,
    );
  }
  if (refusals.any) return { ok: false, errors: refusals.errors };

  return { ok: true, verified: { orderGroups, reproduced, refit, calibration, source } };
}

/**
 * The fields of a usable frame the aggregation and the gate compute with.
 *
 * A usable frame without its cross moment is refused by name: filling in zero
 * would state that the beam is decoupled at exactly the plane that says
 * nothing about it. Blocked frames are excluded by the aggregation and only
 * have to be archivable.
 */
function checkConsumedFrameFields(frame: UnknownRecord, path: string, groupId: string, refusals: Refusals): void {
  const frameId = frame.frameId as string;
  const context = { groupId, frameId };
  const status = frame.planeStatus;
  if (status !== "usable" && status !== "review" && status !== "blocked") {
    refusals.add("evidence-input-unavailable", `${path}.planeStatus`, `frame ${frameId} states no plane status`, context);
    return;
  }
  if (effectivePlaneStatus(frame as unknown as CausticFrameObservation) === "blocked") return;
  const lab = frame.lab;
  if (!isRecord(lab)) {
    refusals.add("evidence-input-unavailable", `${path}.lab`, `frame ${frameId} states no laboratory moments`, context);
    return;
  }
  for (const field of ["centroidXmm", "centroidYmm", "covXxMm2", "covYyMm2"] as const) {
    if (typeof lab[field] !== "number") {
      refusals.add("evidence-input-unavailable", `${path}.lab.${field}`, `frame ${frameId} states no ${field}`, context);
    }
  }
  if (typeof lab.covXyMm2 !== "number") {
    refusals.add("evidence-cross-moment-missing", `${path}.lab.covXyMm2`, `frame ${frameId} states no cross moment`, context);
  }
  const noise = frame.noise;
  if (!isRecord(noise) || typeof noise.available !== "boolean") {
    refusals.add("evidence-input-unavailable", `${path}.noise`, `frame ${frameId} states no noise model`, context);
    return;
  }
  if (!noise.available) return;
  for (const field of ["covBiasMm2", "centroidErrorCovMm2"] as const) {
    const triple = noise[field];
    if (!Array.isArray(triple) || typeof triple[0] !== "number" || typeof triple[1] !== "number") {
      refusals.add("evidence-input-unavailable", `${path}.noise.${field}`, `frame ${frameId} states no ${field}`, context);
    } else if (typeof triple[2] !== "number") {
      refusals.add("evidence-cross-moment-missing", `${path}.noise.${field}[2]`, `frame ${frameId} states no cross term of ${field}`, context);
    }
  }
}

function checkRequiredNumber(
  value: unknown,
  path: string,
  refusals: Refusals,
  context: { groupId?: string; frameId?: string },
  allowNull = false,
  missingCode: RecoveryEvidenceBuildErrorCode = "evidence-input-unavailable",
): void {
  if (value === null) {
    if (allowNull) return;
    refusals.add(missingCode, path, `${path} is null, not an available number`, context);
    return;
  }
  if (value === undefined) {
    refusals.add(missingCode, path, `${path} is missing`, context);
    return;
  }
  if (typeof value !== "number") {
    refusals.add(missingCode, path, `${path} is ${describe(value)}, not a number`, context);
    return;
  }
}

function checkTuple3(
  value: unknown,
  path: string,
  refusals: Refusals,
  context: { groupId?: string; frameId?: string },
  allowNull = false,
  isCrossAt2 = false,
): void {
  if (value === null) {
    if (allowNull) return;
    refusals.add("evidence-input-unavailable", path, `${path} is null, not a 3-tuple`, context);
    return;
  }
  if (value === undefined) {
    refusals.add("evidence-input-unavailable", path, `${path} is missing`, context);
    return;
  }
  if (!Array.isArray(value)) {
    refusals.add("evidence-input-unavailable", path, `${path} is not a tuple of 3 numbers`, context);
    return;
  }
  checkRequiredNumber(value[0], `${path}[0]`, refusals, context);
  checkRequiredNumber(value[1], `${path}[1]`, refusals, context);
  checkRequiredNumber(
    value[2],
    `${path}[2]`,
    refusals,
    context,
    false,
    isCrossAt2 ? "evidence-cross-moment-missing" : "evidence-input-unavailable",
  );
}

function checkTuple2(
  value: unknown,
  path: string,
  refusals: Refusals,
  context: { groupId?: string; frameId?: string },
  allowNull = false,
): void {
  if (value === null) {
    if (allowNull) return;
    refusals.add("evidence-input-unavailable", path, `${path} is null, not a 2-tuple`, context);
    return;
  }
  if (value === undefined) {
    refusals.add("evidence-input-unavailable", path, `${path} is missing`, context);
    return;
  }
  if (!Array.isArray(value) || value.length !== 2) {
    refusals.add("evidence-input-unavailable", path, `${path} is not a tuple of 2 numbers`, context);
    return;
  }
  checkRequiredNumber(value[0], `${path}[0]`, refusals, context);
  checkRequiredNumber(value[1], `${path}[1]`, refusals, context);
}

/**
 * Validates all schema-required numeric fields of an archived frame observation (§9).
 *
 * Permissible nulls (sweep variants, comparison fields, inactive noise properties) remain
 * permitted; missing required numbers are named with frame identity and dotted field path.
 */
function checkArchivedFrameNumericFields(
  frame: UnknownRecord,
  path: string,
  groupId: string,
  refusals: Refusals,
): void {
  const frameId = typeof frame.frameId === "string" ? frame.frameId : "";
  const context = { groupId, frameId };

  checkRequiredNumber(frame.zMm, `${path}.zMm`, refusals, context);
  checkRequiredNumber(frame.widthPx, `${path}.widthPx`, refusals, context);
  checkRequiredNumber(frame.heightPx, `${path}.heightPx`, refusals, context);
  if (frame.pageIndex !== undefined) {
    checkRequiredNumber(frame.pageIndex, `${path}.pageIndex`, refusals, context);
  }

  // calibration
  if (!isRecord(frame.calibration)) {
    refusals.add("evidence-input-unavailable", `${path}.calibration`, `frame ${frameId} states no calibration`, context);
  } else {
    checkRequiredNumber(frame.calibration.pixelPitchUmX, `${path}.calibration.pixelPitchUmX`, refusals, context);
    checkRequiredNumber(frame.calibration.pixelPitchUmY, `${path}.calibration.pixelPitchUmY`, refusals, context);
  }

  // mapping
  if (!isRecord(frame.mapping)) {
    refusals.add("evidence-input-unavailable", `${path}.mapping`, `frame ${frameId} states no axis mapping`, context);
  } else {
    checkRequiredNumber(frame.mapping.offsetXmm, `${path}.mapping.offsetXmm`, refusals, context);
    checkRequiredNumber(frame.mapping.offsetYmm, `${path}.mapping.offsetYmm`, refusals, context);
  }

  // radiometry
  if (!isRecord(frame.radiometry)) {
    refusals.add("evidence-input-unavailable", `${path}.radiometry`, `frame ${frameId} states no radiometry`, context);
  } else {
    checkRequiredNumber(frame.radiometry.bitDepth, `${path}.radiometry.bitDepth`, refusals, context);
    if (frame.radiometry.gamma !== undefined) {
      checkRequiredNumber(frame.radiometry.gamma, `${path}.radiometry.gamma`, refusals, context);
    }
    if (frame.radiometry.exposureScale !== undefined) {
      checkRequiredNumber(frame.radiometry.exposureScale, `${path}.radiometry.exposureScale`, refusals, context);
    }
    if (frame.radiometry.gainScale !== undefined) {
      checkRequiredNumber(frame.radiometry.gainScale, `${path}.radiometry.gainScale`, refusals, context);
    }
  }

  // roi
  if (!isRecord(frame.roi)) {
    refusals.add("evidence-input-unavailable", `${path}.roi`, `frame ${frameId} states no roi`, context);
  } else {
    if (!isRecord(frame.roi.rect)) {
      refusals.add("evidence-input-unavailable", `${path}.roi.rect`, `frame ${frameId} states no roi rect`, context);
    } else {
      checkRequiredNumber(frame.roi.rect.x0, `${path}.roi.rect.x0`, refusals, context);
      checkRequiredNumber(frame.roi.rect.y0, `${path}.roi.rect.y0`, refusals, context);
      checkRequiredNumber(frame.roi.rect.width, `${path}.roi.rect.width`, refusals, context);
      checkRequiredNumber(frame.roi.rect.height, `${path}.roi.rect.height`, refusals, context);
    }
    checkRequiredNumber(frame.roi.coverageSigmaX, `${path}.roi.coverageSigmaX`, refusals, context);
    checkRequiredNumber(frame.roi.coverageSigmaY, `${path}.roi.coverageSigmaY`, refusals, context);
    checkRequiredNumber(frame.roi.unionComponentCount, `${path}.roi.unionComponentCount`, refusals, context);
  }

  // lab
  if (!isRecord(frame.lab)) {
    refusals.add("evidence-input-unavailable", `${path}.lab`, `frame ${frameId} states no laboratory moments`, context);
  } else {
    checkRequiredNumber(frame.lab.centroidXmm, `${path}.lab.centroidXmm`, refusals, context);
    checkRequiredNumber(frame.lab.centroidYmm, `${path}.lab.centroidYmm`, refusals, context);
    checkRequiredNumber(frame.lab.covXxMm2, `${path}.lab.covXxMm2`, refusals, context);
    checkRequiredNumber(frame.lab.covYyMm2, `${path}.lab.covYyMm2`, refusals, context);
    checkRequiredNumber(frame.lab.covXyMm2, `${path}.lab.covXyMm2`, refusals, context, false, "evidence-cross-moment-missing");
  }

  // widths
  if (!isRecord(frame.widths)) {
    refusals.add("evidence-input-unavailable", `${path}.widths`, `frame ${frameId} states no widths`, context);
  } else {
    for (const field of ["wxMm", "wyMm", "sxMm2", "syMm2", "d4SigmaXmm", "d4SigmaYmm"] as const) {
      checkRequiredNumber(frame.widths[field], `${path}.widths.${field}`, refusals, context);
    }
  }

  // signal
  if (!isRecord(frame.signal)) {
    refusals.add("evidence-input-unavailable", `${path}.signal`, `frame ${frameId} states no signal`, context);
  } else {
    for (const field of ["sumCounts", "absSumCounts", "negativeFraction", "finiteFraction"] as const) {
      checkRequiredNumber(frame.signal[field], `${path}.signal.${field}`, refusals, context);
    }
  }

  // noise
  if (!isRecord(frame.noise)) {
    refusals.add("evidence-input-unavailable", `${path}.noise`, `frame ${frameId} states no noise model`, context);
  } else {
    checkRequiredNumber(frame.noise.sigmaBCounts, `${path}.noise.sigmaBCounts`, refusals, context);
    checkRequiredNumber(frame.noise.mcRealizations, `${path}.noise.mcRealizations`, refusals, context);
    checkRequiredNumber(frame.noise.decimationFactor, `${path}.noise.decimationFactor`, refusals, context);
    checkRequiredNumber(frame.noise.seed, `${path}.noise.seed`, refusals, context);
    checkTuple3(frame.noise.centroidErrorCovMm2, `${path}.noise.centroidErrorCovMm2`, refusals, context, false, true);
    checkTuple3(frame.noise.covBiasMm2, `${path}.noise.covBiasMm2`, refusals, context, false, true);
    const allowNoiseNull = frame.noise.available === false;
    checkRequiredNumber(frame.noise.widthScatterPercentX, `${path}.noise.widthScatterPercentX`, refusals, context, allowNoiseNull);
    checkRequiredNumber(frame.noise.widthScatterPercentY, `${path}.noise.widthScatterPercentY`, refusals, context, allowNoiseNull);
    checkRequiredNumber(frame.noise.sVarianceMm4X, `${path}.noise.sVarianceMm4X`, refusals, context, allowNoiseNull);
    checkRequiredNumber(frame.noise.sVarianceMm4Y, `${path}.noise.sVarianceMm4Y`, refusals, context, allowNoiseNull);
  }

  // sweep
  if (!isRecord(frame.sweep)) {
    refusals.add("evidence-input-unavailable", `${path}.sweep`, `frame ${frameId} states no sweep report`, context);
  } else {
    for (const field of ["ringSignalCounts", "ringNullQ99Counts", "ringFarSignalCounts", "ringFarNullQ99Counts"] as const) {
      // a ring statistic may be unavailable (null in an archive)
      checkRequiredNumber(frame.sweep[field], `${path}.sweep.${field}`, refusals, context, true);
    }
    if (Array.isArray(frame.sweep.convergenceX)) {
      frame.sweep.convergenceX.forEach((entry, idx) => {
        if (isRecord(entry)) {
          checkRequiredNumber(entry.expansion, `${path}.sweep.convergenceX[${idx}].expansion`, refusals, context);
          checkRequiredNumber(entry.deltaMm2, `${path}.sweep.convergenceX[${idx}].deltaMm2`, refusals, context);
          checkRequiredNumber(entry.nullQ95Mm2, `${path}.sweep.convergenceX[${idx}].nullQ95Mm2`, refusals, context);
        }
      });
    }
    if (Array.isArray(frame.sweep.convergenceY)) {
      frame.sweep.convergenceY.forEach((entry, idx) => {
        if (isRecord(entry)) {
          checkRequiredNumber(entry.expansion, `${path}.sweep.convergenceY[${idx}].expansion`, refusals, context);
          checkRequiredNumber(entry.deltaMm2, `${path}.sweep.convergenceY[${idx}].deltaMm2`, refusals, context);
          checkRequiredNumber(entry.nullQ95Mm2, `${path}.sweep.convergenceY[${idx}].nullQ95Mm2`, refusals, context);
        }
      });
    }
    if (Array.isArray(frame.sweep.variants)) {
      frame.sweep.variants.forEach((entry, idx) => {
        if (isRecord(entry)) {
          checkRequiredNumber(entry.sizeFactor, `${path}.sweep.variants[${idx}].sizeFactor`, refusals, context);
          checkRequiredNumber(entry.shiftXPx, `${path}.sweep.variants[${idx}].shiftXPx`, refusals, context);
          checkRequiredNumber(entry.shiftYPx, `${path}.sweep.variants[${idx}].shiftYPx`, refusals, context);
          for (const vf of [
            "covXxMm2", "covYyMm2", "covXyMm2", "centroidXmm", "centroidYmm",
            "signalCounts", "finiteCoverage", "legacyD4SigmaMajorPx", "legacyD4SigmaMinorPx"
          ] as const) {
            checkRequiredNumber(entry[vf], `${path}.sweep.variants[${idx}].${vf}`, refusals, context, true);
          }
        }
      });
    }
  }

  // resolution
  if (!isRecord(frame.resolution)) {
    refusals.add("evidence-input-unavailable", `${path}.resolution`, `frame ${frameId} states no resolution`, context);
  } else {
    for (const field of ["sigmaPxX", "sigmaPxY", "sigmaMinorPx"] as const) {
      checkRequiredNumber(frame.resolution[field], `${path}.resolution.${field}`, refusals, context);
    }
  }

  // truncation
  if (!isRecord(frame.truncation)) {
    refusals.add("evidence-input-unavailable", `${path}.truncation`, `frame ${frameId} states no truncation`, context);
  } else {
    for (const field of ["boundPercentX", "boundPercentY"] as const) {
      checkRequiredNumber(frame.truncation[field], `${path}.truncation.${field}`, refusals, context);
    }
  }

  // diagnostics
  if (!isRecord(frame.diagnostics)) {
    refusals.add("evidence-input-unavailable", `${path}.diagnostics`, `frame ${frameId} states no diagnostics`, context);
  } else {
    for (const field of ["nonFiniteFraction", "hotPixelCount"] as const) {
      checkRequiredNumber(frame.diagnostics[field], `${path}.diagnostics.${field}`, refusals, context);
    }
  }

  // comparison (optional sub-body)
  if (frame.comparison !== undefined && frame.comparison !== null) {
    if (isRecord(frame.comparison)) {
      checkRequiredNumber(frame.comparison.stageBD4SigmaMajorUm, `${path}.comparison.stageBD4SigmaMajorUm`, refusals, context, true);
      checkRequiredNumber(frame.comparison.stageBD4SigmaMinorUm, `${path}.comparison.stageBD4SigmaMinorUm`, refusals, context, true);
    }
  }
}

/**
 * Validates all schema-required numeric fields of a nominal plane group (§9).
 *
 * Blocked groups legitimately carry null moments in s and null jitter estimates;
 * unblocked groups require finite values.
 */
function checkNominalGroupNumericFields(
  nominal: UnknownRecord,
  path: string,
  refusals: Refusals,
): void {
  const groupId = typeof nominal.groupId === "string" ? nominal.groupId : "";
  const context = { groupId };

  checkRequiredNumber(nominal.zMm, `${path}.zMm`, refusals, context);
  checkRequiredNumber(nominal.frameCount, `${path}.frameCount`, refusals, context);

  if (!Array.isArray(nominal.weights)) {
    refusals.add("evidence-input-unavailable", `${path}.weights`, `nominal group ${groupId} states no weights`, context);
  } else {
    nominal.weights.forEach((w, idx) => {
      checkRequiredNumber(w, `${path}.weights[${idx}]`, refusals, context);
    });
  }

  // intrinsic
  if (!isRecord(nominal.intrinsic)) {
    refusals.add("evidence-input-unavailable", `${path}.intrinsic`, `nominal group ${groupId} states no intrinsic moments`, context);
  } else {
    checkTuple3(nominal.intrinsic.covMm2, `${path}.intrinsic.covMm2`, refusals, context, false, true);
    checkTuple2(nominal.intrinsic.centroidMm, `${path}.intrinsic.centroidMm`, refusals, context);
  }

  // jitter
  if (!isRecord(nominal.jitter)) {
    refusals.add("evidence-input-unavailable", `${path}.jitter`, `nominal group ${groupId} states no jitter block`, context);
  } else {
    checkRequiredNumber(nominal.jitter.nuW, `${path}.jitter.nuW`, refusals, context);
    checkRequiredNumber(nominal.jitter.nullDraws, `${path}.jitter.nullDraws`, refusals, context);
    checkRequiredNumber(nominal.jitter.seed, `${path}.jitter.seed`, refusals, context);
    checkTuple3(nominal.jitter.qRawMm2, `${path}.jitter.qRawMm2`, refusals, context);
    checkTuple3(nominal.jitter.qNoiseMm2, `${path}.jitter.qNoiseMm2`, refusals, context, true);
    checkTuple3(nominal.jitter.qSampleMm2, `${path}.jitter.qSampleMm2`, refusals, context, true);

    if (nominal.jitter.psd !== null && nominal.jitter.psd !== undefined) {
      if (isRecord(nominal.jitter.psd)) {
        checkRequiredNumber(nominal.jitter.psd.T, `${path}.jitter.psd.T`, refusals, context);
        checkRequiredNumber(nominal.jitter.psd.tau, `${path}.jitter.psd.tau`, refusals, context);
        checkRequiredNumber(nominal.jitter.psd.removedMassMm2, `${path}.jitter.psd.removedMassMm2`, refusals, context);
      }
    }
    if (nominal.jitter.detection !== null && nominal.jitter.detection !== undefined) {
      if (isRecord(nominal.jitter.detection)) {
        checkRequiredNumber(nominal.jitter.detection.lambdaMax, `${path}.jitter.detection.lambdaMax`, refusals, context);
        checkRequiredNumber(nominal.jitter.detection.detectionLimit, `${path}.jitter.detection.detectionLimit`, refusals, context);
      }
    }
  }

  // delivered
  if (isRecord(nominal.delivered)) {
    for (const prodKey of ["sample", "population"] as const) {
      const prod = nominal.delivered[prodKey];
      if (prod !== null && prod !== undefined && isRecord(prod)) {
        checkTuple3(prod.covMm2, `${path}.delivered.${prodKey}.covMm2`, refusals, context, false, true);
        if (Array.isArray(prod.upperBoundCandidatesMm2)) {
          prod.upperBoundCandidatesMm2.forEach((cand, cIdx) => {
            checkRequiredNumber(cand, `${path}.delivered.${prodKey}.upperBoundCandidatesMm2[${cIdx}]`, refusals, context);
          });
        }
        if (prod.upperBoundScaleMm2 !== undefined) {
          checkRequiredNumber(prod.upperBoundScaleMm2, `${path}.delivered.${prodKey}.upperBoundScaleMm2`, refusals, context);
        }
        if (prod.detectionLimit !== undefined) {
          checkRequiredNumber(prod.detectionLimit, `${path}.delivered.${prodKey}.detectionLimit`, refusals, context);
        }
        if (prod.confidenceLevel !== undefined) {
          checkRequiredNumber(prod.confidenceLevel, `${path}.delivered.${prodKey}.confidenceLevel`, refusals, context);
        }
      }
    }
  }

  // s
  if (!isRecord(nominal.s)) {
    refusals.add("evidence-input-unavailable", `${path}.s`, `nominal group ${groupId} states no second moments`, context);
  } else {
    const isBlocked = nominal.planeStatus === "blocked";
    for (const axis of ["x", "y"] as const) {
      const sAxis = nominal.s[axis];
      if (!isRecord(sAxis)) {
        refusals.add("evidence-input-unavailable", `${path}.s.${axis}`, `nominal group ${groupId} states no ${axis} second moments`, context);
      } else {
        checkRequiredNumber(sAxis.valueMm2, `${path}.s.${axis}.valueMm2`, refusals, context, isBlocked);
        // varianceMm4 is permissible null when blocked or when frame null model was unavailable
        checkRequiredNumber(sAxis.varianceMm4, `${path}.s.${axis}.varianceMm4`, refusals, context, true);
      }
    }
  }

  // frameSMm2 (optional sub-body)
  if (nominal.frameSMm2 !== undefined && nominal.frameSMm2 !== null) {
    if (isRecord(nominal.frameSMm2)) {
      if (Array.isArray(nominal.frameSMm2.x)) {
        nominal.frameSMm2.x.forEach((v, idx) => {
          checkRequiredNumber(v, `${path}.frameSMm2.x[${idx}]`, refusals, context);
        });
      }
      if (Array.isArray(nominal.frameSMm2.y)) {
        nominal.frameSMm2.y.forEach((v, idx) => {
          checkRequiredNumber(v, `${path}.frameSMm2.y[${idx}]`, refusals, context);
        });
      }
    }
  }

  // frameErrorCovMm2 (optional sub-body)
  if (nominal.frameErrorCovMm2 !== undefined && nominal.frameErrorCovMm2 !== null) {
    if (Array.isArray(nominal.frameErrorCovMm2)) {
      nominal.frameErrorCovMm2.forEach((tuple, idx) => {
        checkTuple3(tuple, `${path}.frameErrorCovMm2[${idx}]`, refusals, context);
      });
    }
  }
}

/**
 * Validates all schema-required numeric fields of an archived evidence body before export or after import (§9).
 */
export function checkArchivedEvidenceNumbers(
  evidence: unknown,
  paths: { groups?: string; nominalGroups?: string } = {},
): { ok: true } | { ok: false; errors: RecoveryEvidenceBuildError[] } {
  const refusals = new Refusals();
  if (!isRecord(evidence)) {
    refusals.add("evidence-input-unavailable", "evidence", "evidence must be an object");
    return { ok: false, errors: refusals.errors };
  }
  const groupsPath = paths.groups ?? "groups";
  const nominalPath = paths.nominalGroups ?? "nominalGroups";
  if (Array.isArray(evidence.nominalGroups)) {
    evidence.nominalGroups.forEach((nominal, index) => {
      if (isRecord(nominal)) {
        checkNominalGroupNumericFields(nominal, `${nominalPath}[${index}]`, refusals);
        collectUnarchivable(nominal, `${nominalPath}[${index}]`, refusals, { groupId: nominal.groupId as string | undefined });
      }
    });
  }
  if (Array.isArray(evidence.groups)) {
    evidence.groups.forEach((group, gIdx) => {
      if (isRecord(group) && Array.isArray(group.frames)) {
        const groupId = typeof group.groupId === "string" ? group.groupId : `g${gIdx}`;
        group.frames.forEach((frame, fIdx) => {
          if (isRecord(frame)) {
            const frameId = typeof frame.frameId === "string" ? frame.frameId : `f${fIdx}`;
            const framePath = `${groupsPath}[${gIdx}].frames[${fIdx}]`;
            checkArchivedFrameNumericFields(frame, framePath, groupId, refusals);
            collectUnarchivable(frame, framePath, refusals, { groupId, frameId });
          }
        });
      }
    });
  }
  if (refusals.any) return { ok: false, errors: refusals.errors };
  return { ok: true };
}

/**
 * The repeat report of an evidence body: one entry per included plane group,
 * counted by the gate's own `countRepeatObservations`.
 *
 * An included group without frames in the body reports zero usable
 * observations rather than being dropped from the report - a plane the report
 * does not mention would read as one that needs nothing.
 */
export function recoveryRepeatReport(
  evidence: Pick<SourceRecoveryModelEvidence, "groups" | "nominalGroups">,
  includedGroupIds: readonly string[],
): RecoveryRepeatReport[] {
  const included = new Set(includedGroupIds);
  const framesById = new Map<string, CausticGroupInput>();
  for (const group of evidence.groups) framesById.set(group.groupId, group);
  return orderPlaneGroups(evidence.nominalGroups.filter((group) => included.has(group.groupId))).map((nominal) => {
    const frames = framesById.get(nominal.groupId);
    const count = frames === undefined ? { usableCount: 0, distinctCount: 0 } : countRepeatObservations(frames);
    return {
      groupId: nominal.groupId,
      zMm: nominal.zMm,
      usableCount: count.usableCount,
      distinctCount: count.distinctCount,
      required: MIN_DISTINCT_REPEAT_OBSERVATIONS,
    };
  });
}

const BUILDER_PATHS: InputPaths = {
  order: "fitInput",
  field: (name) => `fitInput.${name}`,
  calibration: "fitInput.calibration",
  group: (index) => `fitInput.groups[${index}]`,
  nominal: (index) => `nominalGroups[${index}]`,
};

/**
 * The model evidence of a fresh recovery, built from the preserved fit order.
 *
 * Only real order inputs enter: the order's frames (laid out in the order the
 * nominal groups state), the nominal groups the order re-aggregates to, the
 * order's calibration and the fit's two identities. The body is then held
 * against the binding frozen in 5b; a body the binding would not accept is
 * never handed out.
 *
 * Five real observations in a plane build an honest body - it may be archived -
 * with `insufficient-repeats`: it releases nothing, and no repeat is ever
 * invented or borrowed from another plane to change that.
 */
export function buildRecoveryModelEvidence(input: BuildRecoveryModelEvidenceInput): BuildRecoveryModelEvidenceResult {
  const record = (isRecord(input) ? input : {}) as Partial<BuildRecoveryModelEvidenceInput>;
  const checked = verifyFitOrder(record.fit, record.nominalGroups, record.fitInput, BUILDER_PATHS);
  if (!checked.ok) return checked;
  const { verified } = checked;
  const fit = record.fit as CausticCampaignFit;

  // The body, in canonical layout: groups by (z, group id), frames in nominal
  // order, the nominal groups as the order reproduced them. Copies throughout,
  // so no caller object rides along in an archive.
  const evidence: SourceRecoveryModelEvidence = {
    schemaVersion: RECOVERY_EVIDENCE_SCHEMA_VERSION,
    source: verified.source,
    groups: verified.orderGroups.map((group) => { const copy = structuredClone(group); return { ...copy, frames: copy.frames.map((frame) => archivableFrame(frame)) }; }),
    nominalGroups: verified.reproduced.map((group) => structuredClone(group)),
    aggregationOptions: {
      source: verified.source,
      calibration: structuredClone(verified.calibration),
      campaignFingerprint: fit.campaignFingerprint,
      fitFingerprint: fit.fingerprint,
    },
    evidenceDigest: "",
  };
  evidence.evidenceDigest = canonicalRecoveryEvidenceDigest(evidence);

  const exportCheck = checkArchivedEvidenceNumbers(evidence);
  if (!exportCheck.ok) return exportCheck;

  const binding = bindRecoveryEvidenceToFit({ fit, evidence });
  if (!binding.bound) {
    return {
      ok: false,
      errors: [
        {
          code: "evidence-binding-refused",
          path: "fitInput",
          bindingCause: binding.cause,
          detail: `the built evidence does not bind to the fit: ${binding.cause}`,
        },
      ],
    };
  }

  const repeats = recoveryRepeatReport(evidence, fit.includedGroupIds);
  const short = repeats.some((entry) => entry.distinctCount < entry.required);
  return { ok: true, evidence, repeats, reasons: short ? ["insufficient-repeats"] : [] };
}

/**
 * The requested fit weighting a fit can have been made with.
 *
 * The fit records the weighting it USED per axis. Any `wls` axis means `wls`
 * was requested. Two `ols` axes are either an `ols` request or a `wls` request
 * that fell back, and the fit's stamp tells the two apart (the fallback leaves
 * a warning in the stamped body); the caller keeps only a candidate whose refit
 * reproduces that stamp exactly. A fit that records nothing states nothing.
 */
function fitWeightingCandidates(fit: UnknownRecord): ("ols" | "wls")[] | null {
  const used = fit.fitWeightingUsed;
  if (!isRecord(used)) return null;
  const axes = [used.x, used.y];
  if (!axes.every((axis) => axis === "ols" || axis === "wls")) return null;
  return axes.includes("wls") ? ["wls"] : ["ols", "wls"];
}

/**
 * A fit order restored from the archive, when none was preserved.
 *
 * Inputs are the archived observations (grouped as they were sent, weighting
 * and shared errors included), the archived nominal groups and a KNOWN complete
 * calibration. Frames are laid out from `includedFrameIds`/`excludedFrames`,
 * groups in canonical order; product, wavelength and reference position are the
 * fit's own. The restored order must reproduce every group fingerprint, the
 * campaign fingerprint and the fit fingerprint exactly; with an archived
 * ensemble, it must also regenerate both of its digests, and only then carries
 * the draw count and counts as complete.
 *
 * A missing calibration - or any other missing statement - is
 * `evidence-input-unavailable`. "Fixed families, seed 1" is never assumed.
 */
export function reconstructPreservedFitOrder(input: ReconstructPreservedFitOrderInput): ReconstructPreservedFitOrderResult {
  const refusals = new Refusals();
  const record = (isRecord(input) ? input : {}) as Partial<ReconstructPreservedFitOrderInput>;
  const fit = record.fit as unknown;
  if (!checkCalibration(record.calibration, "calibration", refusals)) {
    return { ok: false, errors: refusals.errors };
  }
  if (!isRecord(fit)) {
    refusals.add("evidence-input-unavailable", "fit", "no campaign fit was given");
    return { ok: false, errors: refusals.errors };
  }
  const candidates = fitWeightingCandidates(fit);
  if (candidates === null) {
    refusals.add("evidence-input-unavailable", "fit.fitWeightingUsed", "the fit records no weighting it used, so its fit options cannot be restored");
  }
  if (!Array.isArray(record.frameGroups)) {
    refusals.add("evidence-input-unavailable", "frameGroups", "no archived observations were given");
  }
  if (refusals.any) return { ok: false, errors: refusals.errors };

  // The archive's groups as sent: only the fields a fit order has, and only the
  // ones the archive states. A missing weighting stays missing and is refused
  // below; it is not taken to be "equal".
  const archived = record.frameGroups as unknown[];
  const groups = archived.map((candidate) => (isRecord(candidate) ? orderGroupFields(candidate) : candidate));
  const paths: InputPaths = {
    order: "fit",
    field: (name) => (name === "fitWeighting" ? "fit.fitWeightingUsed" : name === "groups" ? "frameGroups" : `fit.${name}`),
    calibration: "calibration",
    group: (index) => `frameGroups[${index}]`,
    nominal: (index) => `nominalGroups[${index}]`,
  };

  let verified: VerifiedOrder | null = null;
  let order: UnknownRecord | null = null;
  let firstErrors: RecoveryEvidenceBuildError[] | null = null;
  for (const fitWeighting of candidates as ("ols" | "wls")[]) {
    const candidateOrder: UnknownRecord = {
      schemaVersion: "1",
      wavelengthUm: fit.wavelengthUm,
      zRefMm: fit.zRefMm,
      groups,
      source: fit.source,
      fitWeighting,
      calibration: record.calibration,
    };
    const checked = verifyFitOrder(fit, record.nominalGroups, candidateOrder, paths);
    if (checked.ok) {
      verified = checked.verified;
      order = candidateOrder;
      break;
    }
    firstErrors ??= checked.errors;
    // Only a refit that disagrees is a reason to ask the other weighting; any
    // other refusal is the same for both.
    if (!checked.errors.every((error) => error.code === "evidence-fit-fingerprint-mismatch")) break;
  }
  if (verified === null || order === null) {
    return { ok: false, errors: firstErrors ?? [] };
  }

  const fitInput: PreservedFitOrder = {
    schemaVersion: "1",
    wavelengthUm: order.wavelengthUm as number,
    zRefMm: order.zRefMm as number,
    groups: verified.orderGroups.map((group) => { const copy = structuredClone(group); return { ...copy, frames: copy.frames.map((frame) => archivableFrame(frame)) }; }),
    source: verified.source,
    fitWeighting: order.fitWeighting as "ols" | "wls",
    calibration: structuredClone(verified.calibration),
  };

  const ensemble = record.ensemble;
  if (ensemble === undefined || ensemble === null) {
    return { ok: true, fitInput, ensembleReproduced: false };
  }
  if (
    !isRecord(ensemble) ||
    !Number.isInteger(ensemble.nDraws) ||
    !((ensemble.nDraws as number) > 0) ||
    !isNonEmptyString(ensemble.digest) ||
    !isNonEmptyString(ensemble.calibrationDigest)
  ) {
    refusals.add("evidence-input-unavailable", "ensemble", "the archived ensemble states no draw count or no pair of digests");
    return { ok: false, errors: refusals.errors };
  }
  const archivedEnsemble = ensemble as unknown as MeasuredSourceEnsemble;
  const draws = archivedEnsemble.nDraws;
  // The ensemble step of the production fit job: the weighting the refit
  // actually used, summarized into one mode as that job does.
  const used = verified.refit.fitWeightingUsed;
  const weighting = used === undefined ? fitInput.fitWeighting : used.x === used.y ? used.x : "ols";
  let regenerated: MeasuredSourceEnsemble;
  let archivedDigest: string;
  let archivedCalibrationDigest: string;
  try {
    regenerated = generateMeasuredSourceEnsemble({
      fit: verified.refit,
      groups: verified.reproduced,
      calibration: verified.calibration,
      fitWeighting: weighting,
      draws,
    });
    archivedDigest = ensembleDigestOf(archivedEnsemble);
    archivedCalibrationDigest = ensembleCalibrationDigestOf(archivedEnsemble);
  } catch (error) {
    if (isDeterministicSqrtError(error)) throw error;
    refusals.add(
      "evidence-ensemble-digest-mismatch",
      "ensemble",
      `the measured ensemble cannot be regenerated or read: ${error instanceof Error ? error.message : String(error)}`,
    );
    return { ok: false, errors: refusals.errors };
  }
  if (regenerated.digest !== archivedEnsemble.digest || archivedDigest !== archivedEnsemble.digest) {
    refusals.add(
      "evidence-ensemble-digest-mismatch",
      "ensemble.digest",
      `the restored order regenerates the ensemble as ${regenerated.digest}, the archive states ${archivedEnsemble.digest}`,
    );
  }
  if (
    regenerated.calibrationDigest !== archivedEnsemble.calibrationDigest ||
    archivedCalibrationDigest !== archivedEnsemble.calibrationDigest
  ) {
    refusals.add(
      "evidence-ensemble-digest-mismatch",
      "ensemble.calibrationDigest",
      `the restored order regenerates the drawn calibration as ${String(regenerated.calibrationDigest)}, the archive states ${archivedEnsemble.calibrationDigest}`,
    );
  }
  if (refusals.any) return { ok: false, errors: refusals.errors };
  return { ok: true, fitInput: { ...fitInput, ensembleDraws: draws }, ensembleReproduced: true };
}

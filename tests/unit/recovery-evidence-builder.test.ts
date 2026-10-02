import assert from "node:assert/strict";
import test from "node:test";
import { runHeadlessJob } from "../../packages/api/src/index.ts";
import type {
  CampaignCalibration,
  CausticCampaignFit,
  CausticFrameObservation,
  CausticGroupInput,
  CausticPlaneGroup,
  MeasuredSourceEnsemble,
} from "../../packages/caustic/src/contracts.ts";
import { observationFingerprint, planeGroupFingerprint } from "../../packages/caustic/src/fingerprint.ts";
import {
  MIN_DISTINCT_REPEAT_OBSERVATIONS,
  assessRecoveryAxisModel,
  bindRecoveryEvidenceToFit,
  canonicalRecoveryEvidenceDigest,
  countRepeatObservations,
} from "../../packages/caustic/src/recovery-coupling.ts";
import {
  RECOVERY_EVIDENCE_BUILD_ERROR_CODES,
  buildRecoveryModelEvidence,
  reconstructPreservedFitOrder,
  type BuildRecoveryModelEvidenceInput,
  type BuildRecoveryModelEvidenceResult,
  type PreservedFitOrder,
  type ReconstructPreservedFitOrderResult,
  type RecoveryEvidenceBuildError,
  type RecoveryEvidenceBuildErrorCode,
} from "../../packages/caustic/src/recovery-evidence.ts";
import { ARCHIVE_CALIBRATION, recoveryEvidenceSample } from "./recovery-evidence-fixture.ts";

// ---------------------------------------------------------------------------
// Stage 5c, lane E: the evidence builder of the fresh recovery path.
//
// Every body in this file comes from the shipped example archive (through the
// fixture) or from the PRODUCTION fit job run over an order made of its real
// exposures. The tests only move archived parts in one named way - drop, copy,
// rename, permute - and read the verdicts of the production functions. No test
// computes a moment, a fit or a recovery of its own.
// ---------------------------------------------------------------------------

/**
 * The fit weighting the example generator requested.
 *
 * `scripts/regenerate-measured-examples.mjs` fits the example with
 * `fitWeighting: "ols"` under `ARCHIVE_CALIBRATION`; the archive records only
 * the weighting it USED. Like the calibration, this is the recorded generator
 * recipe, allowed in the fixture layer only - and the first test below proves
 * it: the order built from it reproduces the archive through the production
 * job, fit, groups and both ensemble digests.
 */
const ARCHIVE_FIT_WEIGHTING = "ols" as const;

/** The planes the five-frame probe takes one exposure from, named by the test. */
const AFFECTED_PLANES = ["g0", "g7"] as const;

/** The plane the single-defect probes below edit. */
const TARGET_PLANE = "g3";

/** The preserved fit order of the example: its real exposures and the recorded recipe. */
function exampleOrder(): PreservedFitOrder {
  const { campaign, frameGroups, ensemble } = recoveryEvidenceSample();
  return {
    schemaVersion: "1",
    wavelengthUm: campaign.wavelengthUm,
    zRefMm: campaign.zRefMm,
    groups: structuredClone(frameGroups),
    source: campaign.source,
    fitWeighting: ARCHIVE_FIT_WEIGHTING,
    calibration: structuredClone(ARCHIVE_CALIBRATION),
    ensembleDraws: ensemble.nDraws,
  };
}

type ProductionFit = {
  fit: CausticCampaignFit;
  groups: CausticPlaneGroup[];
  ensemble: MeasuredSourceEnsemble;
};

/** The production fit job over an order: aggregation, fit and measured ensemble. */
function runProductionFit(order: PreservedFitOrder): ProductionFit {
  const outcome = runHeadlessJob({ kind: "caustic-fit", input: structuredClone(order) });
  if (!outcome.ok) assert.fail(`the production fit job refused the order: ${outcome.errors.join("; ")}`);
  const value = outcome.value;
  if (value.kind !== "caustic-fit") assert.fail(`the production fit job answered ${value.kind}`);
  const { ensemble } = value.result;
  if (ensemble === undefined) assert.fail("the production fit job built no measured ensemble");
  return { fit: value.result, groups: value.result.groups, ensemble };
}

/** The example order with one exposure fewer in each affected plane. */
function fiveFrameOrder(fitWeighting: "ols" | "wls" = ARCHIVE_FIT_WEIGHTING): PreservedFitOrder {
  const order = exampleOrder();
  order.fitWeighting = fitWeighting;
  order.groups = order.groups.map((group) =>
    (AFFECTED_PLANES as readonly string[]).includes(group.groupId)
      ? { ...group, frames: group.frames.slice(0, -1) }
      : group,
  );
  return order;
}

let fiveFrameCache: { order: PreservedFitOrder; produced: ProductionFit } | null = null;

/** The five-frame campaign, re-aggregated, refitted and re-ensembled by the production job. */
function fiveFrameCampaign(): { order: PreservedFitOrder; produced: ProductionFit } {
  if (fiveFrameCache === null) {
    const order = fiveFrameOrder();
    fiveFrameCache = { order, produced: runProductionFit(order) };
  }
  return fiveFrameCache;
}

type Built = Extract<BuildRecoveryModelEvidenceResult, { ok: true }>;

function expectBuilt(result: BuildRecoveryModelEvidenceResult): Built {
  if (!result.ok) {
    assert.fail(`the builder refused: ${result.errors.map((error) => `${error.code} at ${error.path}`).join("; ")}`);
  }
  return result;
}

function expectRefused(
  result: BuildRecoveryModelEvidenceResult | ReconstructPreservedFitOrderResult,
  code: RecoveryEvidenceBuildErrorCode,
): RecoveryEvidenceBuildError {
  if (result.ok) assert.fail(`expected the refusal ${code}, the call succeeded`);
  const error = result.errors.find((entry) => entry.code === code);
  if (error === undefined) {
    assert.fail(`expected ${code}, got ${result.errors.map((entry) => `${entry.code} at ${entry.path}`).join("; ")}`);
  }
  assert.ok(
    (RECOVERY_EVIDENCE_BUILD_ERROR_CODES as readonly string[]).includes(error.code),
    `${error.code} is not one of the published refusal codes`,
  );
  return error;
}

function testUnavailableNoiseFieldsAreArchivedAsNull(): void {
  const order = exampleOrder();
  for (const group of order.groups) {
    for (const frame of group.frames) {
      frame.noise = {
        ...frame.noise,
        available: false,
        widthScatterPercentX: Number.NaN,
        widthScatterPercentY: Number.NaN,
        sVarianceMm4X: Number.NaN,
        sVarianceMm4Y: Number.NaN,
      };
    }
  }
  const produced = runProductionFit(order);
  const built = expectBuilt(buildRecoveryModelEvidence({ fit: produced.fit, nominalGroups: produced.groups, fitInput: order }));
  const bodyFrames = built.evidence.groups.flatMap((group) => group.frames);
  assert.ok(bodyFrames.length > 0);
  for (const frame of bodyFrames) {
    assert.equal(frame.noise.widthScatterPercentX, null);
    assert.equal(frame.noise.widthScatterPercentY, null);
    assert.equal(frame.noise.sVarianceMm4X, null);
    assert.equal(frame.noise.sVarianceMm4Y, null);
  }
  for (const group of order.groups) {
    for (const frame of group.frames) {
      assert.ok(Number.isNaN(frame.noise.widthScatterPercentX));
      assert.ok(Number.isNaN(frame.noise.widthScatterPercentY));
      assert.ok(Number.isNaN(frame.noise.sVarianceMm4X));
      assert.ok(Number.isNaN(frame.noise.sVarianceMm4Y));
    }
  }
}

test("unavailable noise fields are sanitized without mutating the caller's order", testUnavailableNoiseFieldsAreArchivedAsNull);

test("available nonfinite noise fields are refused", () => {
  const order = exampleOrder();
  const frame = order.groups[0]?.frames[0];
  assert.ok(frame);
  frame.noise = { ...frame.noise, available: true, widthScatterPercentX: Number.NaN };
  const produced = runProductionFit(order);
  const error = expectRefused(
    buildRecoveryModelEvidence({ fit: produced.fit, nominalGroups: produced.groups, fitInput: order }),
    "evidence-nonfinite-number",
  );
  assert.ok(error.path.includes("widthScatterPercentX"), error.path);
});

test("nonfinite laboratory covariance is refused even when noise is unavailable", () => {
  const order = exampleOrder();
  const frame = order.groups[0]?.frames[0];
  assert.ok(frame);
  frame.noise = { ...frame.noise, available: false };
  frame.lab.covXxMm2 = Number.NaN;
  const produced = runProductionFit(order);
  const error = expectRefused(
    buildRecoveryModelEvidence({ fit: produced.fit, nominalGroups: produced.groups, fitInput: order }),
    "evidence-nonfinite-number",
  );
  assert.ok(error.path.includes("covXxMm2"), error.path);
});

function exampleInput(edit: (input: BuildRecoveryModelEvidenceInput) => void = () => {}): BuildRecoveryModelEvidenceInput {
  const { campaign, nominalGroups } = recoveryEvidenceSample();
  const input: BuildRecoveryModelEvidenceInput = {
    fit: structuredClone(campaign),
    nominalGroups: structuredClone(nominalGroups),
    fitInput: exampleOrder(),
  };
  edit(input);
  return input;
}

function groupIndex(order: PreservedFitOrder, groupId: string): number {
  const index = order.groups.findIndex((group) => group.groupId === groupId);
  assert.ok(index >= 0, `the example order carries no plane group ${groupId}`);
  return index;
}

/** The array with its first two entries swapped. */
function swapFirstTwo<T>(values: readonly T[]): T[] {
  assert.ok(values.length >= 2, "a swap needs two entries");
  return [values[1] as T, values[0] as T, ...values.slice(2)];
}

/** The array rotated left by `steps`. */
function rotate<T>(values: readonly T[], steps: number): T[] {
  const shift = steps % values.length;
  return [...values.slice(shift), ...values.slice(0, shift)];
}

/** A nominal group with its fingerprint recomputed over its (edited) body. */
function restamped(group: CausticPlaneGroup): CausticPlaneGroup {
  return { ...group, fingerprint: planeGroupFingerprint(group) };
}

/** One exposure filed again under a new name, honestly stamped under that name. */
function renamedCopy(frame: CausticFrameObservation, frameId: string): CausticFrameObservation {
  const copy: CausticFrameObservation = { ...structuredClone(frame), frameId, fingerprint: "" };
  copy.fingerprint = observationFingerprint(copy);
  return copy;
}

let referenceCache: Built | null = null;

/** The evidence built from the untouched example order. */
function reference(): Built {
  referenceCache ??= expectBuilt(buildRecoveryModelEvidence(exampleInput()));
  return referenceCache;
}

// ---------------------------------------------------------------------------
// 5-E3: exact reproduction and permutation
// ---------------------------------------------------------------------------

test("5-E3: the preserved example order reproduces the archived campaign through the production fit job", () => {
  const { campaign, nominalGroups, ensemble } = recoveryEvidenceSample();
  const produced = runProductionFit(exampleOrder());
  assert.deepEqual(
    produced.groups.map((group) => group.fingerprint),
    nominalGroups.map((group) => group.fingerprint),
    "every plane group has to come out of the production job with its archived fingerprint",
  );
  assert.equal(produced.fit.campaignFingerprint, campaign.campaignFingerprint, "campaign fingerprint");
  assert.equal(produced.fit.fingerprint, campaign.fingerprint, "fit fingerprint");
  assert.equal(produced.ensemble.digest, ensemble.digest, "measured ensemble digest");
  assert.equal(produced.ensemble.calibrationDigest, ensemble.calibrationDigest, "measured calibration digest");
});

test("5-E3: the builder reproduces the real nominal groups exactly and the gate releases the result (positive control)", () => {
  const sample = recoveryEvidenceSample();
  const built = reference();

  assert.deepEqual(
    built.evidence.nominalGroups.map((group) => group.fingerprint),
    sample.nominalGroups.map((group) => group.fingerprint),
    "the evidence has to carry exactly the archived nominal groups",
  );
  assert.deepEqual(
    built.evidence.nominalGroups.map((group) => planeGroupFingerprint(group)),
    sample.nominalGroups.map((group) => group.fingerprint),
    "each nominal body has to be the body its fingerprint was taken over",
  );
  assert.equal(
    built.evidence.evidenceDigest,
    sample.evidence.evidenceDigest,
    "the built body is the archived evidence body: its digest must not move",
  );
  assert.equal(built.evidence.evidenceDigest, canonicalRecoveryEvidenceDigest(built.evidence), "the stamp is the canonical digest");
  assert.deepEqual(built.reasons, [], "six distinct observations per plane leave no repeat reason");
  assert.equal(built.repeats.length, sample.campaign.includedGroupIds.length, "one report entry per included plane");
  for (const entry of built.repeats) {
    assert.deepEqual(
      [entry.usableCount, entry.distinctCount, entry.required],
      [6, 6, MIN_DISTINCT_REPEAT_OBSERVATIONS],
      `plane ${entry.groupId} carries six distinct usable observations`,
    );
  }
  assert.deepEqual(
    built.repeats.map((entry) => entry.zMm),
    [...built.repeats.map((entry) => entry.zMm)].sort((a, b) => a - b),
    "the report lists the planes in canonical order",
  );

  assert.deepEqual(bindRecoveryEvidenceToFit({ fit: sample.campaign, evidence: built.evidence }), { bound: true }, "binding");
  const verdict = assessRecoveryAxisModel({ fit: sample.campaign, evidence: built.evidence, axesDeclared: "lab-decoupled" });
  assert.equal(verdict.status, "compatible-assumption", "the declared example is released");
  assert.deepEqual(verdict.reasons, [], "no reason on a release");
  assert.equal(verdict.evidenceDigest, built.evidence.evidenceDigest, "the gate names the built digest");

  // The positive control of the fixture body stays exactly as it was.
  const control = assessRecoveryAxisModel({ fit: sample.campaign, evidence: sample.evidence, axesDeclared: "lab-decoupled" });
  assert.equal(control.status, "compatible-assumption", "the archived fixture body is still released");

  const again = expectBuilt(buildRecoveryModelEvidence(exampleInput()));
  assert.deepEqual(again.evidence, built.evidence, "the builder is deterministic");
});

test("5-E3: permuting only the outer group lists and the raw frame arrangement keeps the evidence digest", () => {
  const input = exampleInput((draft) => {
    draft.fitInput.groups = [...draft.fitInput.groups]
      .reverse()
      .map((group, index) => ({ ...group, frames: rotate(group.frames, (index % (group.frames.length - 1)) + 1) }));
    draft.nominalGroups = [...draft.nominalGroups].reverse();
  });
  assert.notDeepEqual(
    input.fitInput.groups.map((group) => group.groupId),
    exampleOrder().groups.map((group) => group.groupId),
    "the outer order really moved",
  );
  assert.ok(
    input.fitInput.groups.every((group) => group.frames[0]?.frameId !== `${group.groupId}f0`),
    "the raw frame arrangement of every plane really moved",
  );

  const permuted = expectBuilt(buildRecoveryModelEvidence(input));
  assert.equal(permuted.evidence.evidenceDigest, reference().evidence.evidenceDigest, "the digest does not follow a listing order");
  assert.deepEqual(permuted.evidence, reference().evidence, "neither does the body");
  assert.deepEqual(permuted.repeats, reference().repeats, "nor the repeat report");
});

test("5-E3: nominal frame orders and semantic arrays are not permuted at will", () => {
  const built = reference();

  // The frame order a nominal group states is the order its sums were taken
  // in: swapping two ids is another group, labelled or relabelled.
  for (const relabel of [false, true]) {
    const refusal = expectRefused(
      buildRecoveryModelEvidence(
        exampleInput((draft) => {
          draft.nominalGroups = draft.nominalGroups.map((group) => {
            if (group.groupId !== TARGET_PLANE) return group;
            const swapped = { ...group, includedFrameIds: swapFirstTwo(group.includedFrameIds) };
            return relabel ? restamped(swapped) : swapped;
          });
        }),
      ),
      "evidence-group-fingerprint-mismatch",
    );
    assert.equal(refusal.groupId, TARGET_PLANE, `the refusal names the plane (relabelled: ${String(relabel)})`);
  }

  // The canonical evidence body does not sort a nominal frame order either.
  const moved = canonicalRecoveryEvidenceDigest({
    ...built.evidence,
    nominalGroups: built.evidence.nominalGroups.map((group) =>
      group.groupId === TARGET_PLANE ? { ...group, includedFrameIds: swapFirstTwo(group.includedFrameIds) } : group,
    ),
  });
  assert.notEqual(moved, built.evidence.evidenceDigest, "a swapped nominal frame order is another evidence body");

  // Per-frame aggregates are a semantic array: their order is the frame order.
  const refusal = expectRefused(
    buildRecoveryModelEvidence(
      exampleInput((draft) => {
        draft.nominalGroups = draft.nominalGroups.map((group) => {
          if (group.groupId !== TARGET_PLANE || group.frameSMm2 === undefined) return group;
          return restamped({ ...group, frameSMm2: { ...group.frameSMm2, x: swapFirstTwo(group.frameSMm2.x) } });
        });
      }),
    ),
    "evidence-group-fingerprint-mismatch",
  );
  assert.equal(refusal.groupId, TARGET_PLANE, "the refusal names the plane of the permuted aggregates");

  // The fit's own sequence of included groups is stamped: rotating it is a
  // different fit body under the old stamp.
  expectRefused(
    buildRecoveryModelEvidence(
      exampleInput((draft) => {
        draft.fit = { ...draft.fit, includedGroupIds: rotate(draft.fit.includedGroupIds, 1) };
      }),
    ),
    "evidence-fit-fingerprint-mismatch",
  );
});

// ---------------------------------------------------------------------------
// 5-E4: five real observations, six real observations, six renamed copies
// ---------------------------------------------------------------------------

test("5-E4: one frame removed per affected plane, re-aggregated, refitted and re-ensembled through the production job, shows five distinct observations and stays blocked", () => {
  const sample = recoveryEvidenceSample();
  const { order, produced } = fiveFrameCampaign();

  assert.notEqual(produced.fit.fingerprint, sample.campaign.fingerprint, "a new fit");
  assert.notEqual(produced.fit.campaignFingerprint, sample.campaign.campaignFingerprint, "a new campaign");
  assert.notEqual(produced.ensemble.digest, sample.ensemble.digest, "a new measured ensemble");

  const built = expectBuilt(buildRecoveryModelEvidence({ fit: produced.fit, nominalGroups: produced.groups, fitInput: order }));
  for (const entry of built.repeats) {
    const expected = (AFFECTED_PLANES as readonly string[]).includes(entry.groupId) ? 5 : 6;
    assert.deepEqual(
      [entry.usableCount, entry.distinctCount, entry.required],
      [expected, expected, MIN_DISTINCT_REPEAT_OBSERVATIONS],
      `plane ${entry.groupId} reports ${expected} distinct usable observations`,
    );
  }
  assert.deepEqual(built.reasons, ["insufficient-repeats"], "the honest body names the missing repeats");
  assert.deepEqual(
    bindRecoveryEvidenceToFit({ fit: produced.fit, evidence: built.evidence }),
    { bound: true },
    "the five-frame body is the bound evidence of its own fit",
  );

  const verdict = assessRecoveryAxisModel({ fit: produced.fit, evidence: built.evidence, axesDeclared: "lab-decoupled" });
  assert.equal(verdict.status, "undetermined", "five observations release nothing, even with declared axes");
  assert.ok(verdict.reasons.includes("insufficient-repeats"), `the gate names the repeats: ${verdict.reasons.join(", ")}`);

  // The report and the gate read one count.
  for (const entry of built.repeats) {
    const frames = built.evidence.groups.find((group) => group.groupId === entry.groupId);
    assert.ok(frames !== undefined, `the body carries the frames of ${entry.groupId}`);
    assert.deepEqual(
      countRepeatObservations(frames),
      { usableCount: entry.usableCount, distinctCount: entry.distinctCount },
      `the report of ${entry.groupId} is the gate's count`,
    );
  }
});

test("5-E4: six distinct real observations per plane pass through the production job, the shared count and the gate", () => {
  const order = exampleOrder();
  const produced = runProductionFit(order);
  const built = expectBuilt(buildRecoveryModelEvidence({ fit: produced.fit, nominalGroups: produced.groups, fitInput: order }));
  assert.ok(
    built.repeats.every((entry) => entry.distinctCount === 6 && entry.usableCount === 6),
    "six distinct usable observations in every plane",
  );
  assert.deepEqual(built.reasons, [], "no repeat reason");
  const verdict = assessRecoveryAxisModel({ fit: produced.fit, evidence: built.evidence, axesDeclared: "lab-decoupled" });
  assert.equal(verdict.status, "compatible-assumption", "six real observations per plane pass");
});

test("5-E4: six renamed copies, checked with their own fit, count as one observation", () => {
  const order = exampleOrder();
  order.groups = order.groups.map((group) => {
    const first = group.frames[0];
    assert.ok(first !== undefined, `plane ${group.groupId} carries an exposure to copy`);
    return {
      ...group,
      frames: group.frames.map((_, index) => renamedCopy(first, `${group.groupId}-copy-${index}`)),
    };
  });
  const produced = runProductionFit(order);
  const built = expectBuilt(buildRecoveryModelEvidence({ fit: produced.fit, nominalGroups: produced.groups, fitInput: order }));
  for (const entry of built.repeats) {
    assert.deepEqual(
      [entry.usableCount, entry.distinctCount],
      [6, 1],
      `six renamed copies in ${entry.groupId} are one observation`,
    );
  }
  assert.deepEqual(built.reasons, ["insufficient-repeats"], "renamed copies buy no repeat");
  const verdict = assessRecoveryAxisModel({ fit: produced.fit, evidence: built.evidence, axesDeclared: "lab-decoupled" });
  assert.equal(verdict.status, "undetermined", "copies release nothing");
  assert.ok(verdict.reasons.includes("insufficient-repeats"), `the gate names the repeats: ${verdict.reasons.join(", ")}`);
});

// ---------------------------------------------------------------------------
// Named refusals
// ---------------------------------------------------------------------------

test("a frame identity twice in one plane is refused by name", () => {
  const order = exampleOrder();
  const index = groupIndex(order, TARGET_PLANE);
  const input = exampleInput((draft) => {
    const frames = draft.fitInput.groups[index]!.frames;
    frames[1] = { ...frames[1]!, frameId: frames[0]!.frameId };
  });
  const refusal = expectRefused(buildRecoveryModelEvidence(input), "evidence-duplicate-identity");
  assert.equal(refusal.path, `fitInput.groups[${index}].frames[1].frameId`, "path of the second occurrence");
  assert.equal(refusal.groupId, TARGET_PLANE, "plane");
  assert.equal(refusal.frameId, order.groups[index]!.frames[0]!.frameId, "frame");
});

test("a frame filed under two planes, and a plane filed twice, are refused by name", () => {
  const order = exampleOrder();
  const target = groupIndex(order, TARGET_PLANE);
  const other = groupIndex(order, "g5");
  const acrossPlanes = expectRefused(
    buildRecoveryModelEvidence(
      exampleInput((draft) => {
        const frames = draft.fitInput.groups[other]!.frames;
        frames[0] = { ...frames[0]!, frameId: draft.fitInput.groups[target]!.frames[0]!.frameId };
      }),
    ),
    "evidence-duplicate-identity",
  );
  assert.equal(acrossPlanes.groupId, "g5", "the refusal names the plane of the second filing");
  assert.equal(acrossPlanes.frameId, order.groups[target]!.frames[0]!.frameId, "and the frame");

  const twice = expectRefused(
    buildRecoveryModelEvidence(
      exampleInput((draft) => {
        draft.fitInput.groups = [...draft.fitInput.groups, structuredClone(draft.fitInput.groups[target]!)];
      }),
    ),
    "evidence-duplicate-identity",
  );
  assert.equal(twice.path, `fitInput.groups[${order.groups.length}].groupId`, "path of the second plane");
  assert.equal(twice.groupId, TARGET_PLANE, "plane");
});

test("a frame the nominal group names but the order lacks is refused by name", () => {
  const order = exampleOrder();
  const index = groupIndex(order, TARGET_PLANE);
  const dropped = order.groups[index]!.frames[2]!.frameId;
  const refusal = expectRefused(
    buildRecoveryModelEvidence(
      exampleInput((draft) => {
        draft.fitInput.groups[index] = {
          ...draft.fitInput.groups[index]!,
          frames: draft.fitInput.groups[index]!.frames.filter((frame) => frame.frameId !== dropped),
        };
      }),
    ),
    "evidence-frame-missing",
  );
  assert.equal(refusal.path, `fitInput.groups[${index}].frames`, "path");
  assert.equal(refusal.groupId, TARGET_PLANE, "plane");
  assert.equal(refusal.frameId, dropped, "frame");
});

test("a group foreign to the fit is refused by name, on the order side and on the nominal side", () => {
  const order = exampleOrder();
  const source = order.groups[groupIndex(order, TARGET_PLANE)]!;
  const foreignGroup: CausticGroupInput = {
    ...structuredClone(source),
    groupId: "g99",
    zMm: 999,
    frames: source.frames.map((frame, index) => renamedCopy(frame, `g99f${index}`)),
  };
  const orderSide = expectRefused(
    buildRecoveryModelEvidence(
      exampleInput((draft) => {
        draft.fitInput.groups = [...draft.fitInput.groups, foreignGroup];
      }),
    ),
    "evidence-foreign-group",
  );
  assert.equal(orderSide.path, `fitInput.groups[${order.groups.length}]`, "order path");
  assert.equal(orderSide.groupId, "g99", "order plane");

  const { nominalGroups } = recoveryEvidenceSample();
  const nominalSource = nominalGroups.find((group) => group.groupId === TARGET_PLANE)!;
  const nominalSide = expectRefused(
    buildRecoveryModelEvidence(
      exampleInput((draft) => {
        draft.nominalGroups = [...draft.nominalGroups, restamped({ ...structuredClone(nominalSource), groupId: "g99", zMm: 999 })];
      }),
    ),
    "evidence-foreign-group",
  );
  assert.equal(nominalSide.path, `nominalGroups[${nominalGroups.length}]`, "nominal path");
  assert.equal(nominalSide.groupId, "g99", "nominal plane");
});

test("a fit order for another source product is refused by name", () => {
  const refusal = expectRefused(
    buildRecoveryModelEvidence(
      exampleInput((draft) => {
        draft.fitInput.source = "delivered-sample";
      }),
    ),
    "evidence-source-product-mismatch",
  );
  assert.equal(refusal.path, "fitInput.source", "path");
});

test("non-finite numbers are refused by path, in consumed and in archived-only fields alike", () => {
  const order = exampleOrder();
  const index = groupIndex(order, TARGET_PLANE);
  const frameId = order.groups[index]!.frames[4]!.frameId;

  const consumed = expectRefused(
    buildRecoveryModelEvidence(
      exampleInput((draft) => {
        const frame = draft.fitInput.groups[index]!.frames[4]!;
        frame.lab = { ...frame.lab, covXxMm2: Number.POSITIVE_INFINITY };
      }),
    ),
    "evidence-nonfinite-number",
  );
  assert.equal(consumed.path, `fitInput.groups[${index}].frames[4].lab.covXxMm2`, "consumed path");
  assert.equal(consumed.groupId, TARGET_PLANE, "plane");
  assert.equal(consumed.frameId, frameId, "frame");

  // JSON writes NaN as null, so an archive could not state this body either.
  // stage C-B-05 (release math cut): sweep.ringSignalCounts -> noise.widthScatterPercentX; a ring statistic
  // may now be unavailable (NaN in memory, null in an archive), an available noise model's scatter may not
  const archivedOnly = expectRefused(
    buildRecoveryModelEvidence(
      exampleInput((draft) => {
        const frame = draft.fitInput.groups[index]!.frames[4]!;
        frame.noise = { ...frame.noise, available: true, widthScatterPercentX: Number.NaN };
      }),
    ),
    "evidence-nonfinite-number",
  );
  assert.equal(archivedOnly.path, `fitInput.groups[${index}].frames[4].noise.widthScatterPercentX`, "archived-only path");

  const calibration = expectRefused(
    buildRecoveryModelEvidence(
      exampleInput((draft) => {
        draft.fitInput.calibration = { ...draft.fitInput.calibration, zScale: { kind: "normal", sigma: Number.NaN } };
      }),
    ),
    "evidence-nonfinite-number",
  );
  assert.equal(calibration.path, "fitInput.calibration.zScale.sigma", "calibration path");
});

test("a missing cross moment is refused by name and never filled in with zero", () => {
  const order = exampleOrder();
  const index = groupIndex(order, TARGET_PLANE);

  const frameSide = buildRecoveryModelEvidence(
    exampleInput((draft) => {
      const frame = draft.fitInput.groups[index]!.frames[0]!;
      const lab: Record<string, unknown> = { ...frame.lab };
      delete lab.covXyMm2;
      frame.lab = lab as unknown as CausticFrameObservation["lab"];
    }),
  );
  const refusal = expectRefused(frameSide, "evidence-cross-moment-missing");
  assert.equal(refusal.path, `fitInput.groups[${index}].frames[0].lab.covXyMm2`, "frame path");
  assert.equal(refusal.groupId, TARGET_PLANE, "plane");

  // Zero is a statement, not a blank: written in, it is another observation.
  expectRefused(
    buildRecoveryModelEvidence(
      exampleInput((draft) => {
        const frame = draft.fitInput.groups[index]!.frames[0]!;
        frame.lab = { ...frame.lab, covXyMm2: 0 };
      }),
    ),
    "evidence-group-fingerprint-mismatch",
  );

  const { nominalGroups } = recoveryEvidenceSample();
  const nominalIndex = nominalGroups.findIndex((group) => group.groupId === TARGET_PLANE);
  const nominalSide = expectRefused(
    buildRecoveryModelEvidence(
      exampleInput((draft) => {
        draft.nominalGroups = draft.nominalGroups.map((group) =>
          group.groupId === TARGET_PLANE
            ? { ...group, intrinsic: { ...group.intrinsic, covMm2: group.intrinsic.covMm2.slice(0, 2) as unknown as [number, number, number] } }
            : group,
        );
      }),
    ),
    "evidence-cross-moment-missing",
  );
  assert.equal(nominalSide.path, `nominalGroups[${nominalIndex}].intrinsic.covMm2[2]`, "nominal path");
});

test("a missing or incomplete calibration is evidence-input-unavailable, a different one is named as such", () => {
  const missing = expectRefused(
    buildRecoveryModelEvidence(
      exampleInput((draft) => {
        delete (draft.fitInput as Partial<PreservedFitOrder>).calibration;
      }),
    ),
    "evidence-input-unavailable",
  );
  assert.equal(missing.path, "fitInput.calibration", "missing calibration path");

  const incomplete = expectRefused(
    buildRecoveryModelEvidence(
      exampleInput((draft) => {
        const partial: Partial<CampaignCalibration> = { ...draft.fitInput.calibration };
        delete partial.zScale;
        draft.fitInput.calibration = partial as CampaignCalibration;
      }),
    ),
    "evidence-input-unavailable",
  );
  assert.equal(incomplete.path, "fitInput.calibration", "incomplete calibration path");

  // A complete calibration of another campaign is no fallback either: another
  // seed aggregates other groups, another family restates another campaign.
  expectRefused(
    buildRecoveryModelEvidence(
      exampleInput((draft) => {
        draft.fitInput.calibration = { ...draft.fitInput.calibration, prng: { name: "mulberry32-v1", seed: 2 } };
      }),
    ),
    "evidence-group-fingerprint-mismatch",
  );
  expectRefused(
    buildRecoveryModelEvidence(
      exampleInput((draft) => {
        draft.fitInput.calibration = { ...draft.fitInput.calibration, zScale: { kind: "normal", sigma: 1e-4 } };
      }),
    ),
    "evidence-campaign-fingerprint-mismatch",
  );
});

// ---------------------------------------------------------------------------
// Reconstruction without a preserved order
// ---------------------------------------------------------------------------

test("reconstruction with the known complete calibration restores the order exactly, both ensemble digests included", () => {
  const sample = recoveryEvidenceSample();
  // The archive's own listing order does not matter: groups reversed, frames rotated.
  const frameGroups = [...structuredClone(sample.frameGroups)]
    .reverse()
    .map((group) => ({ ...group, frames: rotate(group.frames, 3) }));
  const restored = reconstructPreservedFitOrder({
    fit: sample.campaign,
    nominalGroups: sample.nominalGroups,
    frameGroups,
    calibration: ARCHIVE_CALIBRATION,
    ensemble: sample.ensemble,
  });
  if (!restored.ok) assert.fail(`the reconstruction refused: ${restored.errors.map((error) => error.code).join("; ")}`);
  assert.equal(restored.ensembleReproduced, true, "both measured ensemble digests reproduce");
  assert.deepEqual(restored.fitInput, exampleOrder(), "the restored order is the order the example was made with");

  const produced = runProductionFit(restored.fitInput);
  assert.equal(produced.fit.fingerprint, sample.campaign.fingerprint, "the restored order refits to the archived fit");
  assert.equal(produced.ensemble.digest, sample.ensemble.digest, "and regenerates the archived ensemble");

  const built = expectBuilt(
    buildRecoveryModelEvidence({ fit: sample.campaign, nominalGroups: sample.nominalGroups, fitInput: restored.fitInput }),
  );
  assert.equal(built.evidence.evidenceDigest, reference().evidence.evidenceDigest, "the same evidence as from the preserved order");

  const withoutEnsemble = reconstructPreservedFitOrder({
    fit: sample.campaign,
    nominalGroups: sample.nominalGroups,
    frameGroups,
    calibration: ARCHIVE_CALIBRATION,
  });
  if (!withoutEnsemble.ok) assert.fail("the reconstruction without an ensemble refused");
  assert.equal(withoutEnsemble.ensembleReproduced, false, "without an ensemble the order is not complete");
  assert.equal("ensembleDraws" in withoutEnsemble.fitInput, false, "and states no draw count it could not verify");
});

test("reconstruction without the calibration is evidence-input-unavailable; fixed families with seed 1 are never assumed", () => {
  const sample = recoveryEvidenceSample();
  const base = { fit: sample.campaign, nominalGroups: sample.nominalGroups, frameGroups: sample.frameGroups, ensemble: sample.ensemble };
  for (const calibration of [undefined, null]) {
    const refusal = expectRefused(reconstructPreservedFitOrder({ ...base, calibration }), "evidence-input-unavailable");
    assert.equal(refusal.path, "calibration", `no calibration (${String(calibration)})`);
  }
  const { prng: _prng, ...withoutPrng } = ARCHIVE_CALIBRATION;
  const partial = expectRefused(
    reconstructPreservedFitOrder({ ...base, calibration: withoutPrng as CampaignCalibration }),
    "evidence-input-unavailable",
  );
  assert.equal(partial.path, "calibration", "a calibration without its generator is incomplete");

  expectRefused(
    reconstructPreservedFitOrder({ ...base, calibration: { ...ARCHIVE_CALIBRATION, prng: { name: "mulberry32-v1", seed: 2 } } }),
    "evidence-group-fingerprint-mismatch",
  );
});

test("reconstruction refuses a tampered ensemble digest, a fit without a weighting record and missing observations", () => {
  const sample = recoveryEvidenceSample();
  const base = {
    fit: sample.campaign,
    nominalGroups: sample.nominalGroups,
    frameGroups: sample.frameGroups,
    calibration: ARCHIVE_CALIBRATION,
  };
  const flipped = `${sample.ensemble.digest.startsWith("0") ? "1" : "0"}${sample.ensemble.digest.slice(1)}`;
  const tampered = expectRefused(
    reconstructPreservedFitOrder({ ...base, ensemble: { ...sample.ensemble, digest: flipped } }),
    "evidence-ensemble-digest-mismatch",
  );
  assert.equal(tampered.path, "ensemble.digest", "digest path");

  const { fitWeightingUsed: _used, ...unrecorded } = sample.campaign;
  const noRecord = expectRefused(
    reconstructPreservedFitOrder({ ...base, fit: unrecorded as CausticCampaignFit }),
    "evidence-input-unavailable",
  );
  assert.equal(noRecord.path, "fit.fitWeightingUsed", "weighting path");

  const lacking = expectRefused(
    reconstructPreservedFitOrder({ ...base, frameGroups: sample.frameGroups.filter((group) => group.groupId !== TARGET_PLANE) }),
    "evidence-input-unavailable",
  );
  assert.equal(lacking.groupId, TARGET_PLANE, "the plane without observations is named");
});

test("reconstruction restores refitted campaigns and reads the requested weighting from the fit stamp", () => {
  // The five-frame campaign of 5-E4, with its own new ensemble.
  const { order, produced } = fiveFrameCampaign();
  const restored = reconstructPreservedFitOrder({
    fit: produced.fit,
    nominalGroups: produced.groups,
    frameGroups: order.groups,
    calibration: ARCHIVE_CALIBRATION,
    ensemble: produced.ensemble,
  });
  if (!restored.ok) assert.fail(`the five-frame reconstruction refused: ${restored.errors.map((error) => error.code).join("; ")}`);
  assert.equal(restored.ensembleReproduced, true, "the new ensemble reproduces");
  assert.equal(restored.fitInput.fitWeighting, "ols", "an ols request");

  // A weighted request that was honoured, and one that fell back: both leave
  // the request in the stamped fit body, so both are restored as `wls`.
  const cases: { label: string; order: PreservedFitOrder; used: "ols" | "wls" }[] = [
    { label: "honoured", order: { ...exampleOrder(), fitWeighting: "wls" }, used: "wls" },
    { label: "fell back", order: fiveFrameOrder("wls"), used: "ols" },
  ];
  for (const { label, order: weighted, used } of cases) {
    const fitted = runProductionFit(weighted);
    assert.deepEqual(fitted.fit.fitWeightingUsed, { x: used, y: used }, `the ${label} request used ${used}`);
    const back = reconstructPreservedFitOrder({
      fit: fitted.fit,
      nominalGroups: fitted.groups,
      frameGroups: weighted.groups,
      calibration: ARCHIVE_CALIBRATION,
      ensemble: fitted.ensemble,
    });
    if (!back.ok) assert.fail(`the ${label} reconstruction refused: ${back.errors.map((error) => error.code).join("; ")}`);
    assert.equal(back.fitInput.fitWeighting, "wls", `the ${label} request is restored as wls`);
    assert.equal(back.ensembleReproduced, true, `the ${label} ensemble reproduces`);
  }
});

// ---------------------------------------------------------------------------
// Stage 5d, lane E: required numeric field checks (§9)
// ---------------------------------------------------------------------------

test("required numbers: missing frame numeric fields are refused naming frame and path", () => {
  const input = exampleInput();
  const modified = structuredClone(input);
  const targetFrame = modified.fitInput.groups[0].frames[0];
  delete (targetFrame as any).zMm;

  const result = buildRecoveryModelEvidence(modified);
  const error = expectRefused(result, "evidence-input-unavailable");
  assert.equal(error.frameId, targetFrame.frameId);
  assert.equal(error.path, "fitInput.groups[0].frames[0].zMm");
});

test("required numbers: missing nominal group tuple entry is refused naming group and index", () => {
  const sample = recoveryEvidenceSample();
  const nominalGroups = structuredClone(sample.nominalGroups);
  (nominalGroups[0].intrinsic.centroidMm as any) = [undefined, 1.0];

  const result = reconstructPreservedFitOrder({
    fit: sample.campaign,
    nominalGroups,
    frameGroups: sample.frameGroups,
    calibration: ARCHIVE_CALIBRATION,
    ensemble: sample.ensemble,
  });
  const error = expectRefused(result, "evidence-input-unavailable");
  assert.equal(error.groupId, nominalGroups[0].groupId);
  assert.equal(error.path, "nominalGroups[0].intrinsic.centroidMm[0]");
});

test("required numbers: missing nominal group numeric field in reconstruction is refused", () => {
  const sample = recoveryEvidenceSample();
  const nominalGroups = structuredClone(sample.nominalGroups);
  delete (nominalGroups[0] as any).zMm;

  const result = reconstructPreservedFitOrder({
    fit: sample.campaign,
    nominalGroups,
    frameGroups: sample.frameGroups,
    calibration: ARCHIVE_CALIBRATION,
    ensemble: sample.ensemble,
  });
  const error = expectRefused(result, "evidence-input-unavailable");
  assert.equal(error.groupId, nominalGroups[0].groupId);
  assert.equal(error.path, "nominalGroups[0].zMm");
});

test("required numbers: missing noise field when noise is present is refused", () => {
  const input = exampleInput();
  const modified = structuredClone(input);
  const targetFrame = modified.fitInput.groups[0].frames[0];
  delete (targetFrame.noise as any).sigmaBCounts;
  const result = buildRecoveryModelEvidence(modified);
  const error = expectRefused(result, "evidence-input-unavailable");
  assert.equal(error.frameId, targetFrame.frameId);
  assert.equal(error.path, "fitInput.groups[0].frames[0].noise.sigmaBCounts");
});

test("unavailable sweep ring statistics are archived as null without mutating the order", () => {
  const order = exampleOrder();
  const targetFrame = order.groups[0]?.frames[0];
  assert.ok(targetFrame, "example order has a frame to test");
  targetFrame.sweep = {
    ...targetFrame.sweep,
    ringSignalCounts: Number.NaN,
    ringNullQ99Counts: Number.NaN,
    ringFarSignalCounts: Number.NaN,
    ringFarNullQ99Counts: Number.NaN,
  };
  const produced = runProductionFit(order);
  const built = expectBuilt(buildRecoveryModelEvidence({ fit: produced.fit, nominalGroups: produced.groups, fitInput: order }));
  const archivedFrame = built.evidence.groups.flatMap((group) => group.frames).find((frame) => frame.frameId === targetFrame.frameId);
  assert.ok(archivedFrame, "built evidence contains the target frame");
  for (const field of ["ringSignalCounts", "ringNullQ99Counts", "ringFarSignalCounts", "ringFarNullQ99Counts"] as const) {
    assert.equal(archivedFrame.sweep[field], null, `${field} is null in the archived evidence`);
    assert.ok(Number.isNaN(targetFrame.sweep[field]), `${field} remains NaN in the caller's order`);
  }
});

test("nonfinite non-ring sweep statistics remain refused", () => {
  const order = exampleOrder();
  const targetFrame = order.groups[0]?.frames[0];
  assert.ok(targetFrame, "example order has a frame to test");
  // the example frames carry no convergence entries: state one with a non-finite step
  targetFrame.sweep = { ...targetFrame.sweep, convergenceX: [{ expansion: 1.1, deltaMm2: Number.NaN, nullQ95Mm2: 1, passed: true }] };
  const produced = runProductionFit(order);
  const error = expectRefused(
    buildRecoveryModelEvidence({ fit: produced.fit, nominalGroups: produced.groups, fitInput: order }),
    "evidence-nonfinite-number",
  );
  assert.ok(error.path.includes("sweep.convergenceX[0].deltaMm2"), `refusal identifies the non-ring sweep field: ${error.path}`);
});

test("unavailable ring sensitivities and near-ring width statistics are archived as null too (release math cut, B4)", () => {
  const order = exampleOrder();
  const targetFrame = order.groups[0]?.frames[0];
  assert.ok(targetFrame, "example order has a frame to test");
  targetFrame.sweep = {
    ...targetFrame.sweep,
    ringSensitivityNear: Number.NaN,
    ringSensitivityFar: Number.NaN,
    nearWidthResidualZ: Number.NaN,
    nearWidthNullQ95Z: Number.NaN,
  };
  const produced = runProductionFit(order);
  const built = expectBuilt(buildRecoveryModelEvidence({ fit: produced.fit, nominalGroups: produced.groups, fitInput: order }));
  const archivedFrame = built.evidence.groups.flatMap((group) => group.frames).find((frame) => frame.frameId === targetFrame.frameId);
  assert.ok(archivedFrame, "built evidence contains the target frame");
  for (const field of ["ringSensitivityNear", "ringSensitivityFar", "nearWidthResidualZ", "nearWidthNullQ95Z"] as const) {
    assert.equal(archivedFrame.sweep[field], null, `${field} is null in the archived evidence`);
    assert.ok(Number.isNaN(targetFrame.sweep[field]), `${field} remains NaN in the caller's order`);
  }
});

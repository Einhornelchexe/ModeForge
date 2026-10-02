import assert from "node:assert/strict";
import test from "node:test";
import { fingerprintOf } from "../../packages/core/src/index.ts";
import { campaignFitFingerprint } from "../../packages/caustic/src/fingerprint.ts";
import { canonicalRecoveryEvidenceDigest } from "../../packages/caustic/src/recovery-coupling.ts";
import {
  clearSourceRecoveryMemo,
  sourceRecoveryMemoKey,
  sourceRecoveryReplayCounts,
  validateSourceRecovery,
} from "../../packages/caustic/src/recovery-project.ts";
import type { SourceRecoveryProjectSection } from "../../packages/caustic/src/recovery-contracts.ts";
import { recoverySectionSample, restampRecovery } from "./recovery-section-fixture.ts";

// ============================================================================
// H1 - the content memo of `validateSourceRecovery`.
//
// A hit may replace exactly one thing: the recalculation of a content that has
// already reproduced, byte for byte. The counters read here are incremented
// where the coupling gate and the ensemble kernel are STARTED, so "no new run"
// is measured at the runs themselves, not inferred from a hit counter.
// ============================================================================

type Counts = ReturnType<typeof sourceRecoveryReplayCounts>;

function runsSince(before: Counts): { model: number; ensemble: number; nominal: number; hits: number } {
  const now = sourceRecoveryReplayCounts();
  return {
    model: now.modelRuns - before.modelRuns,
    ensemble: now.ensembleRuns - before.ensembleRuns,
    nominal: now.nominalRuns - before.nominalRuns,
    hits: now.memoHits - before.memoHits,
  };
}

function jsonClone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

test("the memo key covers members named fingerprint and override, which the canonical fingerprint drops", () => {
  const sample = recoverySectionSample();
  const key = sourceRecoveryMemoKey(sample.measuredSource, sample.section);
  assert.match(key ?? "", /^[0-9a-f]{64}$/);
  assert.equal(sourceRecoveryMemoKey(jsonClone(sample.measuredSource), jsonClone(sample.section)), key);

  // A member named `fingerprint` in the archive's enrichment.
  const renamed = structuredClone(sample.measuredSource);
  const group = (renamed.campaign as unknown as { groups: { fingerprint: string }[] }).groups[0]!;
  group.fingerprint = "0".repeat(64);
  assert.notEqual(sourceRecoveryMemoKey(renamed, sample.section), key);
  assert.equal(
    fingerprintOf({ measuredSource: renamed, section: sample.section }),
    fingerprintOf({ measuredSource: sample.measuredSource, section: sample.section }),
    "the canonical fingerprint cannot tell the two apart - which is why the memo forms its own key",
  );

  // A member named `override` inside the evidence body.
  const overridden = structuredClone(sample.section);
  (overridden.model.evidence.nominalGroups[0] as unknown as Record<string, unknown>).override = { reason: "noted" };
  assert.notEqual(sourceRecoveryMemoKey(sample.measuredSource, overridden), key);

  // The fit stamp and a stored `fingerprint` of the train are content too.
  const restamped = structuredClone(sample.section);
  restamped.train.fingerprint = "f".repeat(64);
  assert.notEqual(sourceRecoveryMemoKey(sample.measuredSource, restamped), key);
});

test("a non-finite number forms no key: the content is validated in full every time and never remembered", () => {
  clearSourceRecoveryMemo();
  const sample = recoverySectionSample();
  const measuredSource = structuredClone(sample.measuredSource) as unknown as Record<string, unknown>;
  measuredSource.annotation = Number.NaN;
  assert.equal(sourceRecoveryMemoKey(measuredSource, sample.section), null);

  const before = sourceRecoveryReplayCounts();
  for (let pass = 0; pass < 2; pass += 1) {
    const result = validateSourceRecovery(sample.section, measuredSource);
    assert.equal(result.ok, true, result.ok ? "" : result.errors.join(" | "));
  }
  const runs = runsSince(before);
  assert.equal(runs.ensemble, 2, "both passes recalculated");
  assert.equal(runs.hits, 0);
  assert.equal(sourceRecoveryReplayCounts().memoEntries, 0);
});

test("content-equal JSON clones hit the memo: no new model or ensemble run, the same computed release", () => {
  clearSourceRecoveryMemo();
  const sample = recoverySectionSample();

  const first = sourceRecoveryReplayCounts();
  const original = validateSourceRecovery(sample.section, sample.measuredSource);
  assert.equal(original.ok, true, original.ok ? "" : original.errors.join(" | "));
  const firstRuns = runsSince(first);
  assert.ok(firstRuns.model >= 1 && firstRuns.ensemble === 1, `the first validation recalculates: ${JSON.stringify(firstRuns)}`);
  if (!original.ok) return;
  assert.deepEqual(original.eligibility, { allowed: true, reasons: ["model-review"] });

  // The web state clones the project per JSON and asks twice.
  const before = sourceRecoveryReplayCounts();
  for (let pass = 0; pass < 2; pass += 1) {
    const clone = jsonClone({ measuredSource: sample.measuredSource, section: sample.section });
    const again = validateSourceRecovery(clone.section, clone.measuredSource);
    assert.equal(again.ok, true, again.ok ? "" : again.errors.join(" | "));
    if (!again.ok) continue;
    assert.equal(again.value, clone.section, "the caller's object is returned, never a stored one");
    assert.deepEqual(again.eligibility, original.eligibility);
  }
  const structured = structuredClone({ measuredSource: sample.measuredSource, section: sample.section });
  assert.equal(validateSourceRecovery(structured.section, structured.measuredSource).ok, true);

  const runs = runsSince(before);
  assert.deepEqual(runs, { model: 0, ensemble: 0, nominal: 0, hits: 3 });
});

test("a hit hands out a fresh release: editing a returned result does not reach the memo", () => {
  clearSourceRecoveryMemo();
  const sample = recoverySectionSample();
  const first = validateSourceRecovery(sample.section, sample.measuredSource);
  assert.equal(first.ok, true);
  if (!first.ok || !first.eligibility) return;
  first.eligibility.allowed = false;
  first.eligibility.reasons.push("edited-by-the-caller" as never);

  const second = validateSourceRecovery(jsonClone(sample.section), jsonClone(sample.measuredSource));
  assert.equal(second.ok, true);
  if (!second.ok) return;
  assert.deepEqual(second.eligibility, { allowed: true, reasons: ["model-review"] });
});

test("a changed evidence body, fit stamp, sampling or calculation version forces the check", () => {
  clearSourceRecoveryMemo();
  const sample = recoverySectionSample();
  assert.equal(validateSourceRecovery(sample.section, sample.measuredSource).ok, true);

  // Evidence body: an added member, every digest re-stamped. Recalculated, and
  // still valid - the point is that it was recalculated.
  {
    const section = structuredClone(sample.section);
    (section.model.evidence.aggregationOptions as Record<string, unknown>).note = "re-read";
    const digest = canonicalRecoveryEvidenceDigest(section.model.evidence);
    section.model.evidence.evidenceDigest = digest;
    section.model.evidenceDigest = digest;
    restampRecovery(section);
    const before = sourceRecoveryReplayCounts();
    const result = validateSourceRecovery(section, sample.measuredSource);
    assert.equal(result.ok, true, result.ok ? "" : result.errors.join(" | "));
    const runs = runsSince(before);
    assert.equal(runs.hits, 0);
    assert.ok(runs.model >= 1 && runs.ensemble === 1, JSON.stringify(runs));
  }

  // Fit stamp: a fit status edited behind the old stamp, and the same edit
  // with a re-stamped fit. Neither is served from the memo.
  {
    const edited = structuredClone(sample.measuredSource);
    edited.campaign.x.fitStatus = "review";
    const before = sourceRecoveryReplayCounts();
    const stale = validateSourceRecovery(sample.section, edited);
    assert.equal(stale.ok, false);
    const restamped = structuredClone(edited);
    restamped.campaign.fingerprint = campaignFitFingerprint(restamped.campaign);
    const renewed = validateSourceRecovery(sample.section, restamped);
    assert.equal(renewed.ok, false, "a re-stamped fit is another fit than the one the section names");
    assert.equal(runsSince(before).hits, 0);
  }

  // Sampling: another declaration, the recovery digest re-stamped.
  {
    const section = structuredClone(sample.section);
    section.sampling = { ...section.sampling, measurementIndependenceConfirmed: false };
    restampRecovery(section);
    const before = sourceRecoveryReplayCounts();
    const result = validateSourceRecovery(section, sample.measuredSource);
    assert.equal(result.ok, false, "the stored bands were not calculated under this declaration");
    const runs = runsSince(before);
    assert.equal(runs.hits, 0);
    assert.equal(runs.ensemble, 1);
  }

  // Calculation version: answered before any recalculation, never from the memo.
  {
    const section = structuredClone(sample.section);
    section.recovered!.calculationVersion = "2";
    restampRecovery(section);
    const before = sourceRecoveryReplayCounts();
    const result = validateSourceRecovery(section, sample.measuredSource);
    assert.equal(result.ok, false);
    if (!result.ok) assert.ok(result.errors[0]!.startsWith("recovery-recalculation-required: "), result.errors.join(" | "));
    assert.deepEqual(runsSince(before), { model: 0, ensemble: 0, nominal: 0, hits: 0 });
  }

  // The unchanged content is still remembered.
  const before = sourceRecoveryReplayCounts();
  assert.equal(validateSourceRecovery(jsonClone(sample.section), jsonClone(sample.measuredSource)).ok, true);
  assert.deepEqual(runsSince(before), { model: 0, ensemble: 0, nominal: 0, hits: 1 });
});

/** The same valid record, told apart only by the creation time of its beam. */
function variant(section: SourceRecoveryProjectSection, index: number): SourceRecoveryProjectSection {
  const copy = structuredClone(section);
  const provenance = copy.recovered?.beam?.provenance;
  if (provenance === undefined) throw new Error("the fixture record has to carry a beam");
  provenance.createdAt = `2026-10-0${index + 1}T00:00:00.000Z`;
  return copy;
}

test("LRU bound: at most four entries - the fifth content evicts the least recently used one", () => {
  clearSourceRecoveryMemo();
  const sample = recoverySectionSample();
  const variants = [0, 1, 2, 3, 4].map((index) => variant(sample.section, index));
  // Creation time is metadata: it changes the key, not the verdict.
  for (const section of variants) {
    assert.equal(validateSourceRecovery(section, sample.measuredSource).ok, true);
  }
  assert.equal(sourceRecoveryReplayCounts().memoEntries, 4);

  // The youngest four are remembered ...
  let before = sourceRecoveryReplayCounts();
  for (const section of variants.slice(1)) {
    assert.equal(validateSourceRecovery(jsonClone(section), jsonClone(sample.measuredSource)).ok, true);
  }
  assert.deepEqual(runsSince(before), { model: 0, ensemble: 0, nominal: 0, hits: 4 });

  // ... the first one was evicted and is recalculated.
  before = sourceRecoveryReplayCounts();
  assert.equal(validateSourceRecovery(jsonClone(variants[0]!), jsonClone(sample.measuredSource)).ok, true);
  const runs = runsSince(before);
  assert.equal(runs.hits, 0);
  assert.equal(runs.ensemble, 1);
  assert.equal(sourceRecoveryReplayCounts().memoEntries, 4);
});

test("LRU bound: at most 16 MiB - large contents evict each other, an oversized one is validated but not kept", () => {
  clearSourceRecoveryMemo();
  const sample = recoverySectionSample();
  const MiB = 1024 * 1024;
  const padded = (label: string, bytes: number): Record<string, unknown> => ({
    ...(structuredClone(sample.measuredSource) as unknown as Record<string, unknown>),
    annotation: label.repeat(Math.ceil(bytes / label.length)),
  });

  // Three contents of about 6 MiB each: only two fit under 16 MiB.
  const contents = [padded("a", 6 * MiB), padded("b", 6 * MiB), padded("c", 6 * MiB)];
  for (const measuredSource of contents) {
    assert.equal(validateSourceRecovery(sample.section, measuredSource).ok, true);
    assert.ok(sourceRecoveryReplayCounts().memoBytes <= 16 * MiB, "the byte bound holds after every store");
  }
  assert.equal(sourceRecoveryReplayCounts().memoEntries, 2);

  let before = sourceRecoveryReplayCounts();
  assert.equal(validateSourceRecovery(sample.section, contents[2]!).ok, true);
  assert.equal(validateSourceRecovery(sample.section, contents[1]!).ok, true);
  assert.deepEqual(runsSince(before), { model: 0, ensemble: 0, nominal: 0, hits: 2 });

  before = sourceRecoveryReplayCounts();
  assert.equal(validateSourceRecovery(sample.section, contents[0]!).ok, true);
  assert.equal(runsSince(before).ensemble, 1, "the oldest large content was evicted by bytes, not by count");

  // An oversized content is checked in full, every time, and never stored.
  clearSourceRecoveryMemo();
  const oversized = padded("z", 17 * MiB);
  before = sourceRecoveryReplayCounts();
  assert.equal(validateSourceRecovery(sample.section, oversized).ok, true);
  assert.equal(validateSourceRecovery(sample.section, oversized).ok, true);
  const runs = runsSince(before);
  assert.equal(runs.ensemble, 2);
  assert.equal(runs.hits, 0);
  assert.equal(sourceRecoveryReplayCounts().memoEntries, 0);
  assert.equal(sourceRecoveryReplayCounts().memoBytes, 0);
});

import assert from "node:assert/strict";
import test from "node:test";
import { recoverySectionSample } from "./recovery-section-fixture.ts";
import { ARCHIVE_CALIBRATION, recoveryEvidenceSample } from "./recovery-evidence-fixture.ts";
import type { BuildRecoveryModelEvidenceInput } from "../../packages/caustic/src/recovery-evidence.ts";
import { prepareRecoveryContract } from "../../packages/caustic/src/recovery-contract-preparation.ts";
import type { MeasuredSourceProjectSection } from "../../packages/caustic/src/project.ts";

function freshEvidence(): BuildRecoveryModelEvidenceInput {
  const { campaign, nominalGroups, frameGroups, ensemble } = recoveryEvidenceSample();
  return { fit: structuredClone(campaign), nominalGroups: structuredClone(nominalGroups), fitInput: { schemaVersion: "1", wavelengthUm: campaign.wavelengthUm, zRefMm: campaign.zRefMm, groups: structuredClone(frameGroups), source: campaign.source, fitWeighting: "ols", calibration: structuredClone(ARCHIVE_CALIBRATION), ensembleDraws: ensemble.nDraws } };
}
const decoupled = { axesDeclared: "lab-decoupled", geometryDependence: "independent", measurementIndependenceConfirmed: true } as const;
const sample = recoverySectionSample();
// the fixture types the archive loosely (`schemaVersion: string`); its content is the real section-"1" archive
const measuredSource = sample.measuredSource as MeasuredSourceProjectSection;

test("reuses a valid archive ahead of fresh declarations", () => {
  const input = { measuredSource, train: sample.train, archivedSection: structuredClone(sample.section), fresh: { evidence: freshEvidence(), declarations: { ...decoupled, axesDeclared: "unconfirmed" as const } }, mode: "prefer-archive" as const };
  const before = structuredClone(input);
  const result = prepareRecoveryContract(input);
  assert.equal(result.ok, true, "valid archive should be reused");
  if (result.ok) {
    assert.equal(result.origin, "archive");
    assert.equal(result.archive, "reused");
    assert.deepEqual(result.section, sample.section);
  }
  assert.deepEqual(input, before, "preparation must not mutate its inputs");
});

test("uses fresh preparation when the archive belongs to another identity", () => {
  const archived = structuredClone(sample.section);
  archived.inputIdentity.campaignFingerprint = "0".repeat(64);
  const result = prepareRecoveryContract({ measuredSource, train: sample.train, archivedSection: archived, fresh: { evidence: freshEvidence(), declarations: decoupled }, mode: "prefer-archive" });
  assert.equal(result.ok, true, "a foreign archive with valid fresh inputs should prepare successfully");
  if (result.ok) { assert.equal(result.origin, "fresh"); assert.equal(result.archive, "foreign"); }
  const withoutFresh = prepareRecoveryContract({ measuredSource, train: sample.train, archivedSection: archived, mode: "prefer-archive" });
  assert.deepEqual(withoutFresh.ok ? [] : withoutFresh.reasons, ["contract-archive-foreign"]);
});

test("does not fall back from a damaged archive", () => {
  const archived = structuredClone(sample.section);
  archived.model.evidence.groups[0].frames[0].lab.covXxMm2 *= 1.0001;
  const result = prepareRecoveryContract({ measuredSource, train: sample.train, archivedSection: archived, fresh: { evidence: freshEvidence(), declarations: decoupled }, mode: "prefer-archive" });
  assert.deepEqual(result.ok ? [] : result.reasons, ["contract-archive-damaged"]);
});

test("rejects an archive prepared for another train", () => {
  const train = { ...structuredClone(sample.train), fingerprint: "f".repeat(64) };
  const result = prepareRecoveryContract({ measuredSource, train, archivedSection: structuredClone(sample.section), mode: "prefer-archive" });
  assert.deepEqual(result.ok ? [] : result.reasons, ["contract-train-changed"]);
});

test("explicit replacement prepares a fresh decoupled contract", () => {
  const result = prepareRecoveryContract({ measuredSource, train: sample.train, archivedSection: structuredClone(sample.section), fresh: { evidence: freshEvidence(), declarations: decoupled }, mode: "replace-explicitly" });
  assert.equal(result.ok, true, "explicit replacement should prepare fresh evidence");
  if (result.ok) {
    assert.equal(result.origin, "fresh");
    assert.equal(result.archive, "replaced");
    assert.equal(result.section.recovered, null);
    assert.equal(result.section.model.axes, "lab-decoupled");
    assert.equal(result.section.model.status, "compatible-assumption");
  }
});

test("prepares an unconfirmed model without claiming a compatible assumption", () => {
  const result = prepareRecoveryContract({ measuredSource, train: sample.train, fresh: { evidence: freshEvidence(), declarations: { ...decoupled, axesDeclared: "unconfirmed" } }, mode: "prefer-archive" });
  assert.equal(result.ok, true, "fresh evidence should prepare without an archive");
  if (result.ok) {
    assert.notEqual(result.section.model.status, "compatible-assumption");
    assert.equal(result.section.recovered, null);
  }
});

test("reports missing fresh preparation", () => {
  const result = prepareRecoveryContract({ measuredSource, train: sample.train, mode: "prefer-archive" });
  assert.deepEqual(result.ok ? [] : result.reasons, ["contract-fresh-missing"]);
});

test("reports invalid fresh evidence", () => {
  const ev = freshEvidence();
  delete (ev.fitInput.groups[0].frames[0].lab as { covXyMm2?: number }).covXyMm2;
  const result = prepareRecoveryContract({ measuredSource, train: sample.train, fresh: { evidence: ev, declarations: decoupled }, mode: "prefer-archive" });
  assert.deepEqual(result.ok ? [] : result.reasons, ["contract-evidence-invalid"]);
});

test("rejects an archive with a changed measured ensemble digest", () => {
  const archived = structuredClone(sample.section);
  const digest = archived.inputIdentity.measuredEnsembleDigest;
  archived.inputIdentity.measuredEnsembleDigest = digest.slice(0, -1) + (digest.endsWith("0") ? "1" : "0");
  const result = prepareRecoveryContract({ measuredSource, train: sample.train, archivedSection: archived, fresh: { evidence: freshEvidence(), declarations: decoupled }, mode: "prefer-archive" });
  assert.deepEqual(result.ok ? [] : result.reasons, ["contract-archive-damaged"], "a changed measured ensemble digest should damage the archive");
});

test("rejects an archive with a different evidence source", () => {
  const archived = structuredClone(sample.section);
  (archived.model.evidence as { source: string }).source = "other";
  const result = prepareRecoveryContract({ measuredSource, train: sample.train, archivedSection: archived, fresh: { evidence: freshEvidence(), declarations: decoupled }, mode: "prefer-archive" });
  assert.deepEqual(result.ok ? [] : result.reasons, ["contract-archive-damaged"], "a different evidence source should damage the archive");
});

test("replaces an archive with a foreign fit identity using fresh preparation", () => {
  const archived = structuredClone(sample.section);
  archived.inputIdentity.fitFingerprint = "1".repeat(64);
  const result = prepareRecoveryContract({ measuredSource, train: sample.train, archivedSection: archived, fresh: { evidence: freshEvidence(), declarations: decoupled }, mode: "prefer-archive" });
  assert.equal(result.ok, true, "fresh inputs should replace an archive for another fit");
  if (result.ok) {
    assert.equal(result.origin, "fresh", "a foreign archive should use fresh preparation");
    assert.equal(result.archive, "foreign", "the result should identify the archive as foreign");
  }
});

test("detects a train changed without updating its stale fingerprint", () => {
  const train = { ...structuredClone(sample.train), sourceToEntryMm: sample.train.sourceToEntryMm + 100 };
  const result = prepareRecoveryContract({ measuredSource, train, archivedSection: structuredClone(sample.section), mode: "prefer-archive" });
  assert.deepEqual(result.ok ? [] : result.reasons, ["contract-train-changed"], "a changed train should not reuse the archived contract");
});

test("explicit replacement without an archive reports no archive", () => {
  const result = prepareRecoveryContract({ measuredSource, train: sample.train, fresh: { evidence: freshEvidence(), declarations: decoupled }, mode: "replace-explicitly" });
  assert.equal(result.ok, true, "explicit replacement should prepare fresh evidence without an archive");
  if (result.ok) {
    assert.equal(result.origin, "fresh", "the contract should come from fresh preparation");
    assert.equal(result.archive, "none", "an absent archive should be reported as none");
  }
});

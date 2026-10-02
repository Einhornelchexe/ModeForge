import assert from "node:assert/strict";
import test from "node:test";
import { recoverSourceEnsemble } from "../../packages/caustic/src/recovery-ensemble.ts";
import { assessRecoveryAxisModel } from "../../packages/caustic/src/recovery-coupling.ts";
import { assessRecoveryAperture } from "../../packages/caustic/src/recovery-aperture.ts";
import type { AssessRecoveryAxisModelInput } from "../../packages/caustic/src/recovery-contracts.ts";
import { recoverySectionSample } from "./recovery-section-fixture.ts";

const sample = recoverySectionSample();
const input = {
  fit: sample.fit,
  train: sample.train,
  ensemble: sample.measuredSource.ensemble,
  modelEvidence: sample.model.evidence,
  sampling: sample.sampling,
};
const gates = {
  assessAxisModel: assessRecoveryAxisModel,
  assessAperture: assessRecoveryAperture,
};

test("declared lab-decoupled axes match the fixture run and add model review", () => {
  const result = recoverSourceEnsemble({ ...input, axesDeclared: "lab-decoupled" }, gates);
  assert.deepEqual(result, sample.run, "declared result should match the fixture run");
  assert.equal(result.status, "calculated", "declared recovery should be calculated");
  if (result.status !== "calculated") return;
  assert.ok(result.eligibility.reasons.includes("model-review"), "compatible assumption should require model review");
  assert.ok(!result.eligibility.reasons.includes("model-unconfirmed"), "declared axes should not be unconfirmed");
});

test("omitted axes declaration defaults to unconfirmed", () => {
  const result = recoverSourceEnsemble(input, gates);
  assert.equal(result.status, "calculated", "recovery should be calculated despite the eligibility blocker");
  if (result.status !== "calculated") return;
  assert.equal(result.eligibility.allowed, false, "unconfirmed axes should not be eligible");
  assert.ok(result.eligibility.reasons.includes("model-unconfirmed"), "default declaration should add model-unconfirmed");
  assert.ok(!result.eligibility.reasons.includes("model-review"), "unconfirmed axes should not add model-review");
});

test("explicit unconfirmed axes match the default eligibility", () => {
  const defaultResult = recoverSourceEnsemble(input, gates);
  const explicitResult = recoverSourceEnsemble({ ...input, axesDeclared: "unconfirmed" }, gates);
  assert.equal(defaultResult.status, "calculated", "default recovery should be calculated");
  assert.equal(explicitResult.status, "calculated", "explicitly unconfirmed recovery should be calculated");
  if (defaultResult.status !== "calculated" || explicitResult.status !== "calculated") return;
  assert.deepEqual(explicitResult.eligibility, defaultResult.eligibility, "explicit and default eligibility should match");
});

test("axis-model gate receives the declaration or its unconfirmed default", () => {
  const seen: string[] = [];
  const spy = {
    ...gates,
    assessAxisModel: (i: AssessRecoveryAxisModelInput) => {
      seen.push(i.axesDeclared);
      return assessRecoveryAxisModel(i);
    },
  };
  recoverSourceEnsemble({ ...input, axesDeclared: "lab-decoupled" }, spy);
  recoverSourceEnsemble(input, spy);
  assert.deepEqual(seen, ["lab-decoupled", "unconfirmed"], "gate should receive declared and default axes");
});

test("declared axes retain the model gate's insufficient-repeats reason", () => {
  const insufficientRepeatsGate = {
    ...gates,
    assessAxisModel: (i: AssessRecoveryAxisModelInput): ReturnType<typeof assessRecoveryAxisModel> => ({
      status: "undetermined",
      reasons: ["insufficient-repeats"],
      evidenceDigest: assessRecoveryAxisModel(i).evidenceDigest,
    }),
  };
  const result = recoverSourceEnsemble({ ...input, axesDeclared: "lab-decoupled" }, insufficientRepeatsGate);
  assert.equal(result.status, "calculated", "recovery should remain calculated with an eligibility blocker");
  if (result.status !== "calculated") return;
  assert.equal(result.eligibility.allowed, false, "insufficient repeats should withhold eligibility");
  assert.ok(result.eligibility.reasons.includes("insufficient-repeats"), "eligibility should name insufficient repeats");
  assert.ok(!result.eligibility.reasons.includes("model-unconfirmed"), "declared axes should not be called unconfirmed");
});

test("omitted declaration adds model-unconfirmed alongside the gate's reason", () => {
  const insufficientRepeatsGate = {
    ...gates,
    assessAxisModel: (i: AssessRecoveryAxisModelInput): ReturnType<typeof assessRecoveryAxisModel> => ({
      status: "undetermined",
      reasons: ["insufficient-repeats"],
      evidenceDigest: assessRecoveryAxisModel(i).evidenceDigest,
    }),
  };
  const result = recoverSourceEnsemble(input, insufficientRepeatsGate);
  assert.equal(result.status, "calculated", "recovery should remain calculated with eligibility blockers");
  if (result.status !== "calculated") return;
  assert.ok(result.eligibility.reasons.includes("model-unconfirmed"), "missing declaration should be named");
  assert.ok(result.eligibility.reasons.includes("insufficient-repeats"), "gate reason should also be retained");
});

test("declared axes fall back to model-unconfirmed for an unnamed verdict", () => {
  const unnamedVerdictGate = {
    ...gates,
    assessAxisModel: (i: AssessRecoveryAxisModelInput): ReturnType<typeof assessRecoveryAxisModel> => ({
      status: "undetermined",
      reasons: [],
      evidenceDigest: assessRecoveryAxisModel(i).evidenceDigest,
    }),
  };
  const result = recoverSourceEnsemble({ ...input, axesDeclared: "lab-decoupled" }, unnamedVerdictGate);
  assert.equal(result.status, "calculated", "recovery should remain calculated with an eligibility blocker");
  if (result.status !== "calculated") return;
  assert.ok(result.eligibility.reasons.includes("model-unconfirmed"), "unnamed verdict should use the fallback reason");
});

import assert from "node:assert/strict";
import test from "node:test";
import { BOUNDARY_A_CASES, buildFreshContractRecord } from "../engine-replay/cases.ts";
import { recoverySectionSample } from "./recovery-section-fixture.ts";
import { validateSourceRecovery } from "../../packages/caustic/src/recovery-project.ts";

const fit = recoverySectionSample().fit;

function caseSample(name: string) {
  const entry = BOUNDARY_A_CASES.find((c) => c.name === name);
  assert.ok(entry, `case ${name} is declared`);
  return recoverySectionSample(entry.options(fit));
}

function reasonsOf(sample: ReturnType<typeof recoverySectionSample>): { allowed: boolean; reasons: string[] } {
  assert.equal(sample.run.status, "calculated", "the run is calculated");
  if (sample.run.status !== "calculated") throw new Error("unreachable");
  return { allowed: sample.run.eligibility.allowed, reasons: [...sample.run.eligibility.reasons] };
}

test("declares the aperture and unconfirmed-axes replay cases", () => {
  for (const name of ["aperture-h03-review", "aperture-h03-blocked", "axes-unconfirmed"]) {
    assert.ok(BOUNDARY_A_CASES.some((entry) => entry.name === name), `case ${name} is declared`);
  }
});

test("aperture review validates with a reviewable aperture risk", () => {
  const sample = caseSample("aperture-h03-review");
  assert.equal(validateSourceRecovery(sample.section, sample.measuredSource).ok, true, "aperture review source recovery validates");
  const { reasons } = reasonsOf(sample);
  assert.ok(reasons.includes("model-review"), `expected actual reason model-review instead of aperture-risk; actual reasons: ${reasons.join(", ")}`);
  assert.equal(reasons.includes("aperture-coupling-unresolved"), false, `expected no aperture-coupling-unresolved; actual reasons: ${reasons.join(", ")}`);
});

test("blocked aperture validates but withholds an unresolved source", () => {
  const sample = caseSample("aperture-h03-blocked");
  assert.equal(validateSourceRecovery(sample.section, sample.measuredSource).ok, true, "blocked aperture source recovery validates");
  const { allowed, reasons } = reasonsOf(sample);
  assert.equal(allowed, false, `expected blocked aperture to be disallowed; actual reasons: ${reasons.join(", ")}`);
  assert.ok(reasons.includes("aperture-coupling-unresolved"), `expected aperture-coupling-unresolved; actual reasons: ${reasons.join(", ")}`);
});

test("unconfirmed axes validate but leave the model unconfirmed", () => {
  const sample = caseSample("axes-unconfirmed");
  assert.equal(validateSourceRecovery(sample.section, sample.measuredSource).ok, true, "unconfirmed-axes source recovery validates");
  const { allowed, reasons } = reasonsOf(sample);
  assert.equal(allowed, false, `expected unconfirmed axes to be disallowed; actual reasons: ${reasons.join(", ")}`);
  assert.ok(reasons.includes("model-unconfirmed"), `expected model-unconfirmed; actual reasons: ${reasons.join(", ")}`);
});

test("fresh contract record carries validated recovered-null lab-decoupled model", () => {
  const record = buildFreshContractRecord();
  assert.equal(validateSourceRecovery(record.section, record.measuredSource).ok, true, "fresh contract source recovery validates");
  assert.equal((record.section as { recovered: unknown }).recovered, null, "fresh contract section has no recovered values");
  assert.equal((record.section as { model: { axes: string } }).model.axes, "lab-decoupled", "fresh contract axes are lab-decoupled");
  assert.equal(record.name, "fresh-contract-c1", "fresh contract record has the expected name");
});

import assert from "node:assert/strict";
import test from "node:test";
import { CAUSTIC_REASON_DE, CAUSTIC_REASON_EN } from "../../apps/web/src/i18n.ts";

// Reason codes the caustic product emits and the interface shows through
// causticReason. An unknown code falls back to the raw code, so each one is
// listed here and must carry an EN and a DE text.
const REASON_CODES = [
  // release math cut
  "far-ring-sensitivity-low",
  "upper-confidence-set-empty",
  "ring-null-reference-missing",
  "ring-null-reference-singular",
  "ring-null-insufficient-reference-samples",
  "noise-model-reference-missing",
  "noise-model-reference-singular",
  "noise-model-insufficient-reference-samples",
  "noise-model-reference-overlap-decimated",
  // frame, group and fit reasons that were shown raw before
  "plane-status-review",
  "plane-status-blocked",
  "resolution-below-1px",
  "resolution-marginal",
  "resolution-undeterminable",
  "saturated",
  "clipped",
  "noise-model-realizations-low",
  "noise-model-baseline-invalid",
  "noise-model-window-too-small",
  "noise-model-budget",
  "psd-blocked",
  "jitter-not-detected",
  "delivered-weights-unavailable",
  "delivered-noise-model-unavailable",
  "energy-weights-unavailable",
  "no-eligible-plane",
  "z-span-zero",
  "groups-below-5",
  "aggregate-not-finite",
  "condition-blocked",
  "condition-review",
  "physical-nonfinite",
  "physical-a-nonpositive",
  "physical-waist-nonpositive",
  "m2-below-one",
  "m2-canonicalized",
  "lack-of-fit",
  "lack-of-fit-unavailable",
  "design-groups",
  "design-duplicate-z",
  "design-near-far",
  "design-one-sided",
  "no-eligible-frame",
  "intrinsic-not-psd",
  "delivered-unavailable",
  "delivered-population-frames-below-five",
];

test("every listed caustic reason code has a non-empty EN and DE text", () => {
  for (const code of REASON_CODES) {
    assert.ok((CAUSTIC_REASON_EN[code] ?? "").trim() !== "", `EN text missing for ${code}`);
    assert.ok((CAUSTIC_REASON_DE[code] ?? "").trim() !== "", `DE text missing for ${code}`);
  }
});

test("the EN and DE reason maps have the same key set", () => {
  assert.deepEqual(Object.keys(CAUSTIC_REASON_EN).sort(), Object.keys(CAUSTIC_REASON_DE).sort());
});

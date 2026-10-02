import assert from "node:assert/strict";
import test from "node:test";
import { validateBeamInput } from "../../packages/core/src/index.ts";
import { simulateBeamline } from "../../packages/optics/src/index.ts";

test("O-7.1b: kind moment without Y fields uses X fallback in simulateBeamline", () => {
  const beam = {
    kind: "moment" as const,
    wavelengthUm: 1.064,
    d4SigmaDiameterXmm: 2.0,
    waistPositionXmm: 10,
    m2x: 1.2,
  };
  const result = simulateBeamline({
    version: "0.1",
    beam,
    components: [{ id: "fs", kind: "free-space", lengthMm: 50 }],
  });
  assert.equal(result.warnings.some((warning) => warning.code === "INVALID_INPUT"), false);
  assert.ok(result.envelope.radiusYmm);
  assert.equal(result.envelope.radiusYmm.length, result.envelope.radiusXmm.length);
  for (let index = 0; index < result.envelope.radiusXmm.length; index += 1) {
    assert.equal(result.envelope.radiusYmm?.[index], result.envelope.radiusXmm[index]);
  }
});

test("O-7.1b: validateBeamInput accepts moment without Y fields like today", () => {
  const valid = validateBeamInput({
    kind: "moment",
    wavelengthUm: 1.064,
    d4SigmaDiameterXmm: 2.0,
    waistPositionXmm: 10,
    m2x: 1.2,
  });
  assert.equal(valid.ok, true);
});

test("O-7.1b: validateBeamInput rejects invalid moment beam like today", () => {
  const invalid = validateBeamInput({
    kind: "moment",
    wavelengthUm: 1.064,
    d4SigmaDiameterXmm: -1,
    waistPositionXmm: 10,
    m2x: 1.2,
  });
  assert.equal(invalid.ok, false);
  if (!invalid.ok) {
    assert.match(invalid.errors.join("\n"), /d4SigmaDiameterXmm must be > 0/);
  }

  const invalidM2 = validateBeamInput({
    kind: "moment",
    wavelengthUm: 1.064,
    d4SigmaDiameterXmm: 2.0,
    waistPositionXmm: 10,
    m2x: 0.9,
  });
  assert.equal(invalidM2.ok, false);
  if (!invalidM2.ok) {
    assert.match(invalidM2.errors.join("\n"), /m2x must be >= 1/);
  }
});

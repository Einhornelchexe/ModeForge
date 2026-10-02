// Determinism gate for the boundary-B pixel cases of the cross-engine replay.
// Every exported BOUNDARY_B_CASES entry is built twice in this process; both
// builds must succeed, stay JSON-serialisable and serialize byte-identically,
// so the cases are fit for cross-runtime byte comparison.

import { test } from "node:test";
import assert from "node:assert/strict";
import { BOUNDARY_B_CASES } from "../engine-replay/cases.ts";

const REQUIRED_NAMES = [
  "pixel-linear",
  "pixel-srgb",
  "pixel-gamma",
  "pixel-rotated-elliptic",
  "pixel-comparison",
  "pixel-frame-null",
  "pixel-dropouts",
  "pixel-saturated-blocked",
  "pixel-pow2-boundary",
] as const;

test("pixel case names are unique and cover the required set", () => {
  const names = BOUNDARY_B_CASES.map((entry) => entry.name);
  assert.equal(new Set(names).size, names.length, `duplicate pixel case names: ${names.join(", ")}`);
  for (const required of REQUIRED_NAMES) {
    assert.ok(names.includes(required), `missing pixel case: ${required}`);
  }
});

test("every pixel case reports blocked exactly when expectBlocked is true", () => {
  for (const entry of BOUNDARY_B_CASES) {
    const observation = entry.build();
    const expectedBlocked = entry.expectBlocked === true;
    assert.equal(
      observation.planeStatus === "blocked",
      expectedBlocked,
      `${entry.name}: planeStatus ${observation.planeStatus} does not match expectBlocked ${String(entry.expectBlocked)}`,
    );
  }
});

test("pixel-pow2-boundary builds with decimationFactor 2 and is not blocked", () => {
  const entry = BOUNDARY_B_CASES.find((e) => e.name === "pixel-pow2-boundary");
  assert.ok(entry, "missing pixel case: pixel-pow2-boundary");
  const observation = entry.build();
  assert.equal(
    observation.noise.decimationFactor,
    2,
    `pixel-pow2-boundary: decimationFactor ${observation.noise.decimationFactor} is not 2; adjust sigma in tests/engine-replay/cases.ts so smallestSigmaPx / 10 lies well inside [2, 4)`,
  );
  assert.notEqual(
    observation.planeStatus,
    "blocked",
    "pixel-pow2-boundary: plane must not be blocked",
  );
});

test("every pixel case builds twice with byte-identical JSON output", () => {
  for (const entry of BOUNDARY_B_CASES) {
    assert.equal(typeof entry.build, "function", `${entry.name}: build must be a function`);
    const first = entry.build();
    const second = entry.build();
    const firstJson = JSON.stringify(first);
    const secondJson = JSON.stringify(second);
    assert.notEqual(firstJson, undefined, `${entry.name}: first build is not JSON-serialisable`);
    assert.notEqual(secondJson, undefined, `${entry.name}: second build is not JSON-serialisable`);
    assert.equal(
      secondJson,
      firstJson,
      `${entry.name}: two builds in one process produced different JSON output`,
    );
  }
});

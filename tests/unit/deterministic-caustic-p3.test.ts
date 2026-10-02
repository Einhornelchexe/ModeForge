import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import type { BeamInput } from "../../packages/core/src/index.ts";
import { createRecoveredMomentBeam } from "../../packages/caustic/src/recovered-source.ts";
import { scanSource } from "../../scripts/check-deterministic-math.mjs";
import { recoverySectionSample } from "./recovery-section-fixture.ts";

type MomentShape = Extract<BeamInput, { kind: "moment" }>;

const P3_TARGET_FILES = [
  "packages/caustic/src/group.ts",
  "packages/caustic/src/deembed.ts",
  "packages/caustic/src/recovery-ensemble.ts",
] as const;

/**
 * Stage 5d Plan v2 §6 decimal reference constants for nominal back-calculation.
 * For L = 100 mm, entryZ = 0 mm, f = 50 mm, clear radius 25 mm and fixed uncertainties.
 */
const REFERENCE = {
  d4SigmaDiameterXmm: 0.21982335086098598,
  d4SigmaDiameterYmm: 0.21992489592963124,
  waistPositionXmm: 49.98751651607247,
  waistPositionYmm: 50.003158498380415,
  m2x: 1.3035516696963252,
  m2y: 1.2946401797051772,
} as const;

test("Stage 5d P3 structural determinism: scanSource reports no violations in converted archive boundary A files", () => {
  for (const relativePath of P3_TARGET_FILES) {
    const fullPath = resolve(process.cwd(), relativePath);
    const sourceText = readFileSync(fullPath, "utf8");
    const hits = scanSource(sourceText, relativePath);

    const violations = hits.filter((h) =>
      h.kind === "native-call" ||
      h.kind === "power-operator" ||
      h.kind === "alias" ||
      h.kind === "destructure" ||
      h.kind === "computed-access",
    );

    assert.deepEqual(
      violations,
      [],
      `expected zero deterministic math violations in ${relativePath}, but found: ${JSON.stringify(violations)}`,
    );
  }
});

test("Stage 5d P3 decimal references: nominal back-calculation remains bit-identical to frozen references", () => {
  const sample = recoverySectionSample();
  const result = createRecoveredMomentBeam({
    measuredSource: sample.measuredSource,
    section: sample.sectionWithoutBeam,
  });

  assert.equal(result.ok, true, result.ok ? "" : `factory returned failure: ${result.reasons.join(", ")}`);
  if (!result.ok) return;

  const beam = result.beam;
  assert.equal(beam.kind, "moment", `expected moment beam kind, got: ${beam.kind}`);

  const nominal = sample.nominal!.beam as MomentShape;

  // Verify bit-identity between factory published beam and nominal back-calculation
  for (const field of [
    "d4SigmaDiameterXmm",
    "d4SigmaDiameterYmm",
    "waistPositionXmm",
    "waistPositionYmm",
    "m2x",
    "m2y",
  ] as const) {
    assert.strictEqual(
      beam[field],
      nominal[field],
      `field ${field} on recovered beam must match nominal back-calculation bit for bit`,
    );
  }

  // Verify bit-identity to frozen decimal references (Plan §6)
  assert.strictEqual(
    beam.d4SigmaDiameterXmm,
    REFERENCE.d4SigmaDiameterXmm,
    "x-beam width must remain bit-identical to decimal reference",
  );
  assert.strictEqual(
    beam.d4SigmaDiameterYmm,
    REFERENCE.d4SigmaDiameterYmm,
    "y-beam width must remain bit-identical to decimal reference",
  );
  assert.strictEqual(
    beam.waistPositionXmm,
    REFERENCE.waistPositionXmm,
    "x-waist location must remain bit-identical to decimal reference",
  );
  assert.strictEqual(
    beam.waistPositionYmm,
    REFERENCE.waistPositionYmm,
    "y-waist location must remain bit-identical to decimal reference",
  );
  assert.strictEqual(
    beam.m2x,
    REFERENCE.m2x,
    "x-dimensionless propagation parameter must remain bit-identical to decimal reference",
  );
  assert.strictEqual(
    beam.m2y,
    REFERENCE.m2y,
    "y-dimensionless propagation parameter must remain bit-identical to decimal reference",
  );
});

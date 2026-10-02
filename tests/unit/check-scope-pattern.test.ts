import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const OLD_PATTERN = /from\s+["'][^"']*packages\/(beams|catalog|core|field|image|materials|optics|optimizer|pulses)\/src\//;

function loadPattern(): RegExp {
  const source = readFileSync("scripts/check-scope.mjs", "utf8");
  const match = source.match(/export const directPhysicsImportPattern =\s*(\/[^;]+\/);/);
  assert.ok(match, "directPhysicsImportPattern export not found");
  return new RegExp(match[1].slice(1, -1));
}

test("O-7.2: generic scope pattern blocks caustic and validation imports", () => {
  const pattern = loadPattern();
  assert.equal(pattern.test('from "../../../packages/caustic/src/index.ts"'), true);
  assert.equal(pattern.test('from "../../../packages/validation/src/index.ts"'), true);
  assert.equal(pattern.test('from "../../../packages/api/src/index.ts"'), false);
});

test("O-7.2 fail-vor: old denylist pattern missed caustic import", () => {
  assert.equal(OLD_PATTERN.test('from "../../../packages/caustic/src/index.ts"'), false);
});

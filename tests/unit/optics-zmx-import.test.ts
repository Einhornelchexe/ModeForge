import assert from "node:assert/strict";
import test from "node:test";

import { parseZmxSequential } from "../../packages/catalog/src/index.ts";

// The ZMX reader imports a conservative sequential sphere subset only. Surface
// TYPE is a geometry declaration, not metadata, so every declared form other
// than STANDARD has to block the import instead of becoming a wrong sphere.

const wavelengthUm = 0.5876;

// plano-convex singlet, deliberately WITHOUT a TYPE line: real slim exports
// omit it, and there STANDARD is the implicit default
const singletWithoutType = [
  "SURF 0",
  "  RADIUS 25.8",
  "  DISZ 5.3",
  "  GLAS N-BK7",
  "  DIAM 12.7",
  "SURF 1",
  "  RADIUS INFINITY",
  "  DISZ 0",
].join("\n");

// the same prescription with the explicit declaration real exports write
const singletWithStandardType = [
  "SURF 0",
  "  TYPE STANDARD",
  "  RADIUS 25.8",
  "  DISZ 5.3",
  "  GLAS N-BK7",
  "  DIAM 12.7",
  "SURF 1",
  "  TYPE STANDARD",
  "  RADIUS INFINITY",
  "  DISZ 0",
].join("\n");

function withDeclaredType(type: string): string {
  return singletWithoutType.replace("SURF 0\n", `SURF 0\n  TYPE ${type}\n`);
}

// A declared form this reader cannot model is a hard stop, so the reason string
// is the assertion target: it has to name the form that was read.
function blockReasonFor(declaredType: string): string {
  const result = parseZmxSequential(withDeclaredType(declaredType), { wavelengthUm });
  if (result.ok) throw new Error(`declared surface type "${declaredType}" imported as a sphere instead of being blocked`);
  const blocked = result.warnings.find((w) => w.severity === "error" && w.message.includes("Import blocked"));
  if (!blocked) throw new Error(`declared surface type "${declaredType}" produced no import-blocking warning`);
  return blocked.message;
}

test("S16-R8 declared TYPE TOROIDAL blocks the import and names the declared type", () => {
  const reason = blockReasonFor("TOROIDAL");
  assert.ok(reason.includes("TYPE TOROIDAL"), reason);
});

test("S16-R8 a declared TYPE BICONICX blocks the import and names the declared type", () => {
  const reason = blockReasonFor("BICONICX");
  assert.ok(reason.includes("TYPE BICONICX"), reason);
});

test("S16-R8 every declared non-spherical surface form blocks instead of becoming a sphere", () => {
  const unmodeled = ["CYLINDER", "CYLINDERFRONT", "CYLINDERBACK", "XCYLINDER", "YCYLINDER", "TOROIDAL", "ATOROIDAL", "BICONIC", "BICONICX", "EVENASPH"];
  for (const type of unmodeled) {
    const reason = blockReasonFor(type);
    assert.ok(reason.includes(`TYPE ${type}`), `${type}: ${reason}`);
  }
});

test("S16-R8 TYPE STANDARD parses exactly like the same file without the TYPE line", () => {
  const withStandard = parseZmxSequential(singletWithStandardType, { wavelengthUm });
  const withoutType = parseZmxSequential(singletWithoutType, { wavelengthUm });
  assert.equal(withStandard.ok, true);
  assert.deepEqual(withStandard, withoutType);
});

test("S16-R8 a missing TYPE stays valid and silent: STANDARD is the implicit default", () => {
  const result = parseZmxSequential(singletWithoutType, { wavelengthUm });
  assert.equal(result.ok, true);
  assert.ok(!result.warnings.some((w) => w.message.includes("TYPE")), JSON.stringify(result.warnings));
});

test("S16-R8 the TYPE value is read case-insensitively and never guessed", () => {
  assert.ok(blockReasonFor("toroidal").includes("TYPE TOROIDAL"));
  assert.ok(blockReasonFor("EvenAsph 0 0").includes("TYPE EVENASPH"));
  // a TYPE keyword without a value declares no form this reader could verify
  assert.ok(blockReasonFor("").includes("TYPE"));
});

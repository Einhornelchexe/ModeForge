import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { BOUND_PATHS, scanSource } from "../../scripts/check-deterministic-math.mjs";
import type { DeterminismHit, DeterminismHitKind } from "../../scripts/check-deterministic-math.mjs";

function scan(text: string): DeterminismHit[] {
  return scanSource(text, "snippet.ts");
}

function expectOneHit(text: string, kind: DeterminismHitKind, message: string): DeterminismHit {
  const hits = scan(text);
  assert.equal(hits.length, 1, `${message}: expected exactly one hit`);
  assert.equal(hits[0].kind, kind, `${message}: expected kind ${kind}`);
  return hits[0];
}

test("native-call: Math.log with whitespace around the dot is reported", () => {
  expectOneHit("Math . log(x)", "native-call", "whitespace around the dot must not hide Math.log");
});

test("native-call: Math.sqrt is reported because its rounding is not pinned", () => {
  expectOneHit("Math.sqrt(y)", "native-call", "Math.sqrt must be a native-call hit");
});

test("native-call: Math.random is reported like any other unlisted member", () => {
  expectOneHit("Math.random()", "native-call", "Math.random must not be allowed");
});

test("computed-access: Math with a computed member is reported", () => {
  expectOneHit('Math["exp"](x)', "computed-access", "a computed Math member lookup must be reported");
});

test("destructure: importing native members from Math is reported", () => {
  expectOneHit("const { sin, cos } = Math;", "destructure", "destructuring members out of Math must be reported");
});

test("alias: reading Math as a standalone value is reported", () => {
  expectOneHit("const M = Math;", "alias", "aliasing Math must be reported");
});

test("power-operator: ** is reported", () => {
  expectOneHit("a ** 2", "power-operator", "** must be reported");
});

test("power-operator: **= is reported", () => {
  expectOneHit("x **= 3;", "power-operator", "**= must be reported");
});

test("allowed members and exact constants are not reported", () => {
  const source = [
    "Math.abs(a)",
    "Math.floor(b)",
    "Math.ceil(c)",
    "Math.round(d)",
    "Math.trunc(e)",
    "Math.sign(f)",
    "Math.min(g, h)",
    "Math.max(i, j)",
    "Math.fround(k)",
    "Math.imul(l, m)",
    "Math.clz32(n)",
    "Math.PI",
    "Math.E",
    "Math.LN2",
    "Math.LN10",
    "Math.LOG2E",
    "Math.LOG10E",
    "Math.SQRT2",
    "Math.SQRT1_2",
  ].join(" + ");
  assert.deepEqual(scan(source), [], "allowed Math members and constants must produce no hits");
});

test("occurrences inside comments are not reported", () => {
  const source = [
    "// Math.log(x)",
    "/* Math.sqrt(y) */",
    "/** Math.exp(z) */",
    "const keep = 1;",
  ].join("\n");
  assert.deepEqual(scan(source), [], "commented-out math calls must produce no hits");
});

test("occurrences inside quoted strings are not reported", () => {
  const source = [
    'const a = "Math.log(x)";',
    "const b = 'Math.sqrt(y)'; ",
    'const c = "a ** 2";',
  ].join("\n");
  assert.deepEqual(scan(source), [], "math calls inside string literals must produce no hits");
});

test("template text is not reported", () => {
  const source = "const t = `Math.log(x) and a ** 2`;";
  assert.deepEqual(scan(source), [], "raw template text must produce no hits");
});

test("a template expression is reported", () => {
  const source = "const t = `${Math.log(x)}`;";
  expectOneHit(source, "native-call", "Math.log inside a template expression must be a hit");
});

test("line and column are exact for a hit on line 3", () => {
  const source = ["const a = 1;", "const b = 2;", "const c = a ** 2;"].join("\n");
  const hits = scan(source);
  assert.equal(hits.length, 1, "expected exactly one hit in the three-line snippet");
  assert.equal(hits[0].line, 3, "the hit must be on line 3");
  assert.equal(hits[0].column, 13, "the hit must start at column 13");
});

test("BOUND_PATHS covers packages/caustic/src/lof.ts", () => {
  const path = "packages/caustic/src/lof.ts";
  const covered = BOUND_PATHS.some((entry) =>
    entry.endsWith("/") ? path.startsWith(entry) : path === entry,
  );
  assert.equal(covered, true, `${path} must be covered by BOUND_PATHS`);
});

test("BOUND_PATHS does not cover the deterministic-math module", () => {
  const path = "packages/core/src/deterministic-math/index.ts";
  const covered = BOUND_PATHS.some((entry) =>
    entry.endsWith("/") ? path.startsWith(entry) : path === entry,
  );
  assert.equal(covered, false, `${path} must not be covered by BOUND_PATHS`);
});

test("red control: a synthetic source with native Math calls and a power operator is reported", () => {
  const source = "export function sample(x: number, y: number): number { return Math.sin(x) + Math.sqrt(y) + x ** 3; }";
  const hits = scanSource(source, "packages/image/src/red-control-sample.ts");
  assert.equal(
    hits.some((hit) => hit.kind === "native-call" && hit.symbolPath.includes("Math.sin")),
    true,
    "the synthetic red control must report Math.sin as a native-call",
  );
  assert.equal(
    hits.some((hit) => hit.kind === "native-call" && hit.symbolPath.includes("Math.sqrt")),
    true,
    "the synthetic red control must report Math.sqrt as a native-call",
  );
  assert.equal(
    hits.some((hit) => hit.kind === "power-operator"),
    true,
    "the synthetic red control must report the ** power operator",
  );
});

test("lane P1: lof.ts and calibration.ts report no native-call, power-operator, alias, destructure or computed-access hit", () => {
  for (const file of ["packages/caustic/src/lof.ts", "packages/caustic/src/calibration.ts"]) {
    const url = new URL(`../../${file}`, import.meta.url);
    const text = readFileSync(url, "utf8");
    const hits = scanSource(text, file);
    assert.deepEqual(
      hits.filter((hit) =>
        ["native-call", "power-operator", "alias", "destructure", "computed-access"].includes(hit.kind),
      ),
      [],
      `${file} must be clean after lane P1`,
    );
  }
});

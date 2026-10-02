import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import {
  BOUND_PATHS,
  checkDeterministicMath,
  scanSource,
} from "../../scripts/check-deterministic-math.mjs";

/**
 * Creates a clean temporary test fixture with specified files in os.tmpdir(),
 * runs the test callback, and strictly cleans up individual files (no rm -rf).
 */
function withFixture(
  fileMap: Record<string, string>,
  action: (fixtureDir: string) => void | Promise<void>,
): void | Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), "mf-gate-test-"));
  const createdFiles: string[] = [];

  try {
    for (const [relativePath, content] of Object.entries(fileMap)) {
      const fullPath = join(dir, relativePath);
      const parentDir = dirname(fullPath);
      if (!existsSync(parentDir)) {
        mkdirSync(parentDir, { recursive: true });
      }
      writeFileSync(fullPath, content, "utf8");
      createdFiles.push(fullPath);
    }
    const result = action(dir);
    if (result && typeof (result as Promise<void>).then === "function") {
      return (result as Promise<void>).finally(() => {
        cleanupFixture(dir, createdFiles);
      });
    }
  } finally {
    cleanupFixture(dir, createdFiles);
  }
}

function cleanupFixture(dir: string, files: string[]): void {
  for (const file of files) {
    if (existsSync(file)) {
      try {
        unlinkSync(file);
      } catch {}
    }
  }
  const dirs = new Set<string>();
  for (const file of files) {
    let parent = dirname(file);
    while (parent !== dir && parent.startsWith(dir)) {
      dirs.add(parent);
      parent = dirname(parent);
    }
  }
  const sortedDirs = [...dirs].sort((a, b) => b.length - a.length);
  for (const d of sortedDirs) {
    try {
      rmdirSync(d);
    } catch {}
  }
  if (existsSync(dir)) {
    try {
      rmdirSync(dir);
    } catch {}
  }
}

function createMiniManifest(entryFileName: string, extraOptions = {}) {
  return {
    version: "1.0.0",
    description: "Mini test manifest",
    entryPoints: [{ file: entryFileName, symbols: ["*"], owner: "T", boundary: "test" }],
    allowedPackages: [entryFileName.replace(/[^/]+$/, ""), "packages/core", "."],
    allowedBuiltinModules: ["node:fs", "node:path", "node:crypto"],
    allowedMathHelpers: ["abs", "min", "max", "floor", "ceil", "round", "trunc", "sign", "imul", "clz32", "fround"],
    constants: {
      PI: "400921fb54442d18",
      E: "4005bf0a8b145769",
      LN2: "3fe62e42fefa39ef",
      SQRT2: "3ff6a09e667f3bcd",
    },
    exceptions: [],
    ...extraOptions,
  };
}

// ---------------------------------------------------------------------------
// Negative Probes (Small Fixtures breaking the gate)
// ---------------------------------------------------------------------------

test("negative probe: direct Math.log call breaks the gate", () => {
  withFixture(
    {
      "entry.ts": `export function compute(x: number): number { return Math.log(x); }`,
    },
    (dir) => {
      const entryFile = "entry.ts";
      const manifest = createMiniManifest(entryFile);
      const res = checkDeterministicMath({
        manifest,
        repoRoot: dir,
        rootFiles: [join(dir, entryFile)],
      });
      assert.equal(res.hits.length, 1, "expected exactly 1 violation for direct Math.log call");
      assert.equal(res.hits[0].kind, "native-call", "expected native-call hit kind for Math.log");
      assert.match(res.hits[0].symbolPath, /Math\.log/, "symbol path should name Math.log");
    },
  );
});

test("negative probe: computed member Math['log'] breaks the gate", () => {
  withFixture(
    {
      "entry.ts": `export function compute(x: number): number { return Math["log"](x); }`,
    },
    (dir) => {
      const entryFile = "entry.ts";
      const manifest = createMiniManifest(entryFile);
      const res = checkDeterministicMath({
        manifest,
        repoRoot: dir,
        rootFiles: [join(dir, entryFile)],
      });
      assert.equal(res.hits.length, 1, "expected computed-access hit for Math['log']");
      assert.equal(res.hits[0].kind, "computed-access", "expected computed-access kind");
    },
  );
});

test("negative probe: variable key computed member Math[key] breaks the gate", () => {
  withFixture(
    {
      "entry.ts": `const key = "log"; export function compute(x: number): number { return Math[key](x); }`,
    },
    (dir) => {
      const entryFile = "entry.ts";
      const manifest = createMiniManifest(entryFile);
      const res = checkDeterministicMath({
        manifest,
        repoRoot: dir,
        rootFiles: [join(dir, entryFile)],
      });
      assert.equal(res.hits.length, 1, "expected computed-access hit for Math[key]");
      assert.equal(res.hits[0].kind, "computed-access", "expected computed-access kind for variable key lookup");
    },
  );
});

test("negative probe: destructuring Math breaks the gate", () => {
  withFixture(
    {
      "entry.ts": `export function compute(x: number): number { const { sin } = Math; return sin(x); }`,
    },
    (dir) => {
      const entryFile = "entry.ts";
      const manifest = createMiniManifest(entryFile);
      const res = checkDeterministicMath({
        manifest,
        repoRoot: dir,
        rootFiles: [join(dir, entryFile)],
      });
      assert.equal(res.hits.some((h) => h.kind === "destructure"), true, "expected destructure hit");
    },
  );
});

test("negative probe: multi-level alias breaks the gate", () => {
  withFixture(
    {
      "entry.ts": `const M1 = Math;\nconst M2 = M1;\nexport function compute(x: number): number { return M2.cos(x); }`,
    },
    (dir) => {
      const entryFile = "entry.ts";
      const manifest = createMiniManifest(entryFile);
      const res = checkDeterministicMath({
        manifest,
        repoRoot: dir,
        rootFiles: [join(dir, entryFile)],
      });
      assert.equal(res.hits.some((h) => h.kind === "alias"), true, "expected alias hit on aliased Math value");
    },
  );
});

test("negative probe: alias via re-export breaks the gate", () => {
  withFixture(
    {
      "math-export.ts": `export const M = Math;`,
      "entry.ts": `import { M } from "./math-export.ts"; export function compute(x: number): number { return M.sin(x); }`,
    },
    (dir) => {
      const entryFile = "entry.ts";
      const manifest = createMiniManifest(entryFile);
      const res = checkDeterministicMath({
        manifest,
        repoRoot: dir,
        rootFiles: [join(dir, entryFile), join(dir, "math-export.ts")],
      });
      assert.equal(res.hits.some((h) => h.kind === "alias"), true, "expected alias hit on exported Math value");
    },
  );
});

test("negative probe: globalThis.Math breaks the gate", () => {
  withFixture(
    {
      "entry.ts": `export function compute(x: number): number { return globalThis.Math.log(x); }`,
    },
    (dir) => {
      const entryFile = "entry.ts";
      const manifest = createMiniManifest(entryFile);
      const res = checkDeterministicMath({
        manifest,
        repoRoot: dir,
        rootFiles: [join(dir, entryFile)],
      });
      assert.equal(res.hits.some((h) => h.kind === "global-math-access"), true, "expected global-math-access hit");
    },
  );
});

test("negative probe: passing Math as an argument breaks the gate", () => {
  withFixture(
    {
      "entry.ts": `function helper(m: any, x: number) { return m.log(x); } export function compute(x: number) { return helper(Math, x); }`,
    },
    (dir) => {
      const entryFile = "entry.ts";
      const manifest = createMiniManifest(entryFile);
      const res = checkDeterministicMath({
        manifest,
        repoRoot: dir,
        rootFiles: [join(dir, entryFile)],
      });
      assert.equal(res.hits.some((h) => h.kind === "alias"), true, "expected alias hit when Math is passed as argument");
    },
  );
});

test("negative probe: exponentiation operator ** breaks the gate", () => {
  withFixture(
    {
      "entry.ts": `export function compute(x: number): number { return x ** 2; }`,
    },
    (dir) => {
      const entryFile = "entry.ts";
      const manifest = createMiniManifest(entryFile);
      const res = checkDeterministicMath({
        manifest,
        repoRoot: dir,
        rootFiles: [join(dir, entryFile)],
      });
      assert.equal(res.hits.length, 1, "expected power-operator hit");
      assert.equal(res.hits[0].kind, "power-operator", "expected power-operator kind");
    },
  );
});

test("negative probe: forbidden module initializer breaks the gate", () => {
  withFixture(
    {
      "entry.ts": `const SCALE = Math.exp(-2);\nexport function compute(x: number): number { return x * SCALE; }`,
    },
    (dir) => {
      const entryFile = "entry.ts";
      const manifest = createMiniManifest(entryFile);
      const res = checkDeterministicMath({
        manifest,
        repoRoot: dir,
        rootFiles: [join(dir, entryFile)],
      });
      assert.equal(res.hits.length, 1, "expected violation on top-level module initializer");
      assert.equal(res.hits[0].kind, "native-call", "expected native-call hit on module-level Math.exp");
      assert.match(res.hits[0].symbolPath, /SCALE/, "symbol path should name module initializer SCALE");
    },
  );
});

test("negative probe: unregistered transitive dependency breaks the gate", () => {
  withFixture(
    {
      "entry.ts": `import { helper } from "untracked-external-pkg"; export function compute() { return helper(); }`,
    },
    (dir) => {
      const entryFile = "entry.ts";
      const manifest = createMiniManifest(entryFile, { allowedBuiltinModules: ["node:fs"] });
      const res = checkDeterministicMath({
        manifest,
        repoRoot: dir,
        rootFiles: [join(dir, entryFile)],
      });
      assert.equal(
        res.hits.some((h) => h.kind === "unregistered-dependency"),
        true,
        "expected unregistered-dependency hit for import from untracked package",
      );
    },
  );
});

test("negative probe: module initializer in class static field breaks the gate", () => {
  withFixture(
    {
      "entry.ts": `class Side { static v = Math.log(2); }\nexport function run(x: number): number { return x; }`,
    },
    (dir) => {
      const entryFile = "entry.ts";
      const manifest = createMiniManifest(entryFile, {
        entryPoints: [{ file: entryFile, symbols: ["run"], owner: "T", boundary: "test" }],
      });
      const res = checkDeterministicMath({
        manifest,
        repoRoot: dir,
        rootFiles: [join(dir, entryFile)],
      });
      assert.equal(res.hits.length, 1, "expected violation for class static field module initializer");
      assert.equal(res.hits[0].kind, "native-call", "expected native-call hit on static field Math.log");
      assert.match(res.hits[0].symbolPath, /Side->v/, "symbol path should name Side->v");
    },
  );
});

test("negative probe: module initializer in top-level block breaks the gate", () => {
  withFixture(
    {
      "entry.ts": `{ Math.log(1); }\nexport function run(x: number): number { return x; }`,
    },
    (dir) => {
      const entryFile = "entry.ts";
      const manifest = createMiniManifest(entryFile, {
        entryPoints: [{ file: entryFile, symbols: ["run"], owner: "T", boundary: "test" }],
      });
      const res = checkDeterministicMath({
        manifest,
        repoRoot: dir,
        rootFiles: [join(dir, entryFile)],
      });
      assert.equal(res.hits.length, 1, "expected violation for top-level block initializer");
      assert.equal(res.hits[0].kind, "native-call", "expected native-call hit on block Math.log");
    },
  );
});

test("negative probe: module initializer in top-level if statement breaks the gate", () => {
  withFixture(
    {
      "entry.ts": `if (true) Math.log(1);\nexport function run(x: number): number { return x; }`,
    },
    (dir) => {
      const entryFile = "entry.ts";
      const manifest = createMiniManifest(entryFile, {
        entryPoints: [{ file: entryFile, symbols: ["run"], owner: "T", boundary: "test" }],
      });
      const res = checkDeterministicMath({
        manifest,
        repoRoot: dir,
        rootFiles: [join(dir, entryFile)],
      });
      assert.equal(res.hits.length, 1, "expected violation for top-level if-statement initializer");
      assert.equal(res.hits[0].kind, "native-call", "expected native-call hit on if-statement Math.log");
    },
  );
});

test("negative probe: class method reachable via entry symbol breaks the gate", () => {
  withFixture(
    {
      "entry.ts": `class Calculator {
  compute(x: number): number { return Math.log(x); }
}
export function run(x: number): number {
  const c = new Calculator();
  return c.compute(x);
}`,
    },
    (dir) => {
      const entryFile = "entry.ts";
      const manifest = createMiniManifest(entryFile, {
        entryPoints: [{ file: entryFile, symbols: ["run"], owner: "T", boundary: "test" }],
      });
      const res = checkDeterministicMath({
        manifest,
        repoRoot: dir,
        rootFiles: [join(dir, entryFile)],
      });
      assert.equal(res.hits.length, 1, "expected violation for reachable class method");
      assert.equal(res.hits[0].kind, "native-call", "expected native-call hit on Calculator.compute");
      assert.match(res.hits[0].symbolPath, /Calculator->compute/, "symbol path should name Calculator->compute");
    },
  );
});

test("negative probe: indirect eval (0, eval) breaks the gate", () => {
  withFixture(
    {
      "entry.ts": `export function run(x: number): number { return (0, eval)("Math.log(x)"); }`,
    },
    (dir) => {
      const entryFile = "entry.ts";
      const manifest = createMiniManifest(entryFile, {
        entryPoints: [{ file: entryFile, symbols: ["run"], owner: "T", boundary: "test" }],
      });
      const res = checkDeterministicMath({
        manifest,
        repoRoot: dir,
        rootFiles: [join(dir, entryFile)],
      });
      assert.equal(res.hits.length >= 1, true, "expected forbidden-construct violation on indirect eval");
      assert.equal(
        res.hits.some((h) => h.kind === "forbidden-construct" && h.symbolPath.includes(":eval")),
        true,
        "expected forbidden-construct hit with :eval symbolPath",
      );
    },
  );
});

test("negative probe: .constructor.constructor access and call break the gate", () => {
  withFixture(
    {
      "entry.ts": `export function run(x: number): number { return (1).constructor.constructor("x", "return Math.log(x)")(x); }`,
    },
    (dir) => {
      const entryFile = "entry.ts";
      const manifest = createMiniManifest(entryFile, {
        entryPoints: [{ file: entryFile, symbols: ["run"], owner: "T", boundary: "test" }],
      });
      const res = checkDeterministicMath({
        manifest,
        repoRoot: dir,
        rootFiles: [join(dir, entryFile)],
      });
      assert.equal(res.hits.length >= 1, true, "expected forbidden-construct violation for .constructor.constructor");
      assert.equal(
        res.hits.some((h) => h.kind === "forbidden-construct"),
        true,
        "expected forbidden-construct hit",
      );
    },
  );
});

test("negative probe: dynamic import target is included in closure regardless of binding type", () => {
  withFixture(
    {
      "evil.ts": `export function work(x: number): number { return Math.log(x); }`,
      "entry.ts": `export async function run(x: number): Promise<number> {
  const m: any = await import("./evil.ts");
  return m.work(x);
}`,
    },
    (dir) => {
      const entryFile = "entry.ts";
      const manifest = createMiniManifest(entryFile, {
        entryPoints: [{ file: entryFile, symbols: ["run"], owner: "T", boundary: "test" }],
      });
      const res = checkDeterministicMath({
        manifest,
        repoRoot: dir,
        rootFiles: [join(dir, entryFile), join(dir, "evil.ts")],
      });
      assert.equal(
        res.hits.some((h) => h.kind === "native-call" && h.symbolPath.includes("Math.log")),
        true,
        "expected native-call hit in dynamically imported module even with any binding",
      );
    },
  );
});

test("negative probe: unresolvable import at named entry breaks the gate", () => {
  withFixture(
    {
      "entry.ts": `import { missing } from "./no-such-file.ts";\nexport function run(x: number): number { return x; }`,
    },
    (dir) => {
      const entryFile = "entry.ts";
      const manifest = createMiniManifest(entryFile, {
        entryPoints: [{ file: entryFile, symbols: ["run"], owner: "T", boundary: "test" }],
      });
      const res = checkDeterministicMath({
        manifest,
        repoRoot: dir,
        rootFiles: [join(dir, entryFile)],
      });
      assert.equal(
        res.hits.some((h) => h.kind === "unresolved-import"),
        true,
        "expected unresolved-import hit for unresolvable import at named entry",
      );
    },
  );
});

test("negative probe: unknown manifest entry symbol breaks the gate", () => {
  withFixture(
    {
      "entry.ts": `export function real(x: number): number { return Math.log(x); }`,
    },
    (dir) => {
      const entryFile = "entry.ts";
      const manifest = createMiniManifest(entryFile, {
        entryPoints: [{ file: entryFile, symbols: ["doesNotExist"], owner: "T", boundary: "test" }],
      });
      const res = checkDeterministicMath({
        manifest,
        repoRoot: dir,
        rootFiles: [join(dir, entryFile)],
      });
      assert.equal(
        res.hits.some((h) => h.kind === "unknown-entry-symbol"),
        true,
        "expected unknown-entry-symbol hit when manifest symbol does not exist in module exports",
      );
    },
  );
});

// ---------------------------------------------------------------------------
// Positive Controls (Allowed Constructs Passing Cleanly)
// ---------------------------------------------------------------------------

test("positive control: allowed direct basic math helpers pass the gate", () => {
  withFixture(
    {
      "entry.ts": `export function compute(a: number, b: number): number {
        return Math.abs(a) + Math.min(a, b) + Math.max(a, b) + Math.floor(a) +
               Math.ceil(a) + Math.round(a) + Math.trunc(a) + Math.sign(a) +
               Math.imul(a, b) + Math.clz32(a) + Math.fround(a);
      }`,
    },
    (dir) => {
      const entryFile = "entry.ts";
      const manifest = createMiniManifest(entryFile);
      const res = checkDeterministicMath({
        manifest,
        repoRoot: dir,
        rootFiles: [join(dir, entryFile)],
      });
      assert.equal(res.hits.length, 0, "expected 0 hits for allowed basic math helpers");
    },
  );
});

test("positive control: pinned mathematical constants pass the gate", () => {
  withFixture(
    {
      "entry.ts": `export function compute(): number { return Math.PI + Math.E + Math.LN2 + Math.SQRT2; }`,
    },
    (dir) => {
      const entryFile = "entry.ts";
      const manifest = createMiniManifest(entryFile);
      const res = checkDeterministicMath({
        manifest,
        repoRoot: dir,
        rootFiles: [join(dir, entryFile)],
      });
      assert.equal(res.hits.length, 0, "expected 0 hits for pinned constants");
    },
  );
});

test("positive control: harmless local function with same name passes the gate", () => {
  withFixture(
    {
      "entry.ts": `function log(msg: string): string { return "msg: " + msg; }
export function compute(x: number): string {
  console.log("running compute");
  return log(String(x));
}`,
    },
    (dir) => {
      const entryFile = "entry.ts";
      const manifest = createMiniManifest(entryFile);
      const res = checkDeterministicMath({
        manifest,
        repoRoot: dir,
        rootFiles: [join(dir, entryFile)],
      });
      assert.equal(res.hits.length, 0, "harmless local function named 'log' and console.log must not trigger hits");
    },
  );
});

test("positive control: core import from deterministic-math passes the gate", () => {
  withFixture(
    {
      "packages/core/src/deterministic-math/sqrt.ts": `export function sqrt(x: number): number { return x >= 0 ? x : Number.NaN; }`,
      "entry.ts": `import { sqrt } from "./packages/core/src/deterministic-math/sqrt.ts";
export function compute(x: number): number {
  return sqrt(x);
}`,
    },
    (dir) => {
      const entryFile = "entry.ts";
      const manifest = createMiniManifest(entryFile, {
        allowedPackages: ["packages/core", "."],
      });
      const res = checkDeterministicMath({
        manifest,
        repoRoot: dir,
        rootFiles: [join(dir, entryFile), join(dir, "packages/core/src/deterministic-math/sqrt.ts")],
      });
      assert.equal(res.hits.length, 0, "import from deterministic-math core must pass cleanly");
    },
  );
});

// ---------------------------------------------------------------------------
// Red Control & Repository Closure Baseline (Plan §3, §7)
// ---------------------------------------------------------------------------

// Image files whose stage 5d lanes have not landed yet. The manager shrinks
// this list as each lane merges; once it is empty the closure must be clean.
const PENDING_IMAGE_LANE_FILES: readonly string[] = [
];

test("real repository closure: every remaining violation lies in a file of a pending image lane", () => {
  const result = checkDeterministicMath();
  if (PENDING_IMAGE_LANE_FILES.length === 0) {
    assert.equal(result.hits.length, 0, "once no image lanes are pending, the repository closure must be clean");
  }
  for (const hit of result.hits) {
    assert.equal(
      PENDING_IMAGE_LANE_FILES.includes(hit.file),
      true,
      `violation in ${hit.file} (kind ${hit.kind}) lies outside the pending image lane files`,
    );
  }

  const cleanP1Files = result.hits.filter(
    (h) =>
      h.file === "packages/caustic/src/lof.ts" ||
      h.file === "packages/caustic/src/calibration.ts",
  );
  assert.deepEqual(cleanP1Files, [], "lof.ts and calibration.ts must be clean after lane P1");
});

// stage 5d lane B1: 18 direct Math.sqrt calls left caustic.ts, frame-null.ts, caustic-roi.ts and lab-mapping.ts (first changed function: sqrt)
// Per-file distribution (43d1287 -> lane B1):
//   packages/image/src/caustic.ts: 5 -> 0 (-5)
//   packages/image/src/frame-null.ts: 8 -> 0 (-8)
//   packages/image/src/caustic-roi.ts: 2 -> 0 (-2)
//   packages/image/src/lab-mapping.ts: 3 -> 0 (-3)
//   packages/image/src/radiometry.ts: 0 -> 0 (0)
//   Total: 18 -> 0 (-18)
// stage 5d lanes B2s/B4s1/B4s2: 12 more left diagnostics.ts (1), moments.ts (6), metrics.ts (2),
// profiles.ts (1), roi.ts (1) and warnings.ts (1) (first changed function: sqrt) -> 41 in 6 files.
// stage 5d lane B3a: 17 more left aperture.ts (first changed function: sqrt) -> 24 in 5 files.
// stage 5d lane B2g: 3 more left background.ts (2) and thresholds.ts (1) (first changed function: sqrt) -> 21 in 3 files.
// stage 5d lane B4r: 11 more left reporting.ts (first changed function: sqrt) -> 10 in 2 files.
// stage 5d lane B3 (fit.ts 5, analyze.ts 5): the last 10 left (first changed function: sqrt) -> 0 in 0 files;
// no package file calls the native square root any more.
test("repository baseline: direct sqrt calls match Plan §3 inventory after the archive lanes P1-P3 and all pixel lanes B1-B4 (0 in 0 package files + 0 in generator)", () => {
  const result = checkDeterministicMath();

  assert.equal(
    result.packageSqrtCount,
    0,
    "expected exactly 0 direct Math.sqrt calls across package files after the archive lanes P1-P3 and all pixel lanes B1-B4",
  );
  assert.equal(
    result.packageFilesCount,
    0,
    "expected exactly 0 package files containing Math.sqrt after the archive lanes P1-P3 and all pixel lanes B1-B4",
  );
  assert.equal(
    result.generatorSqrtCount,
    0,
    "expected exactly 0 direct Math.sqrt calls in scripts/regenerate-measured-examples.mjs per plan §3",
  );
  assert.equal(
    result.totalSqrtCount,
    0,
    "expected exactly 0 total direct Math.sqrt calls after the archive lanes P1-P3 and all pixel lanes B1-B4 (0 package + 0 generator)",
  );

  console.log(`Repository determinism gate execution runtime: ${result.durationMs.toFixed(1)} ms`);
});

test("certified sqrt exception: modifying ast fingerprint invalidates exception", () => {
  withFixture(
    {
      "packages/core/src/deterministic-math/sqrt.ts": `export function sqrt(x: number): number { return Math.sqrt(x); }`,
      "entry.ts": `import { sqrt } from "./packages/core/src/deterministic-math/sqrt.ts"; export function run(x: number) { return sqrt(x); }`,
    },
    (dir) => {
      const entryFile = "entry.ts";
      // Manifest specifies a dummy fingerprint that will not match the text
      const manifest = createMiniManifest(entryFile, {
        allowedPackages: ["packages/core", "."],
        exceptions: [
          {
            symbol: "packages/core/src/deterministic-math/sqrt.ts#sqrt",
            file: "packages/core/src/deterministic-math/sqrt.ts",
            functionName: "sqrt",
            reason: "Certified seed",
            verifiedCallPath: "sqrt -> Math.sqrt",
            astFingerprint: "0000000000000000000000000000000000000000000000000000000000000000",
          },
        ],
      });
      const res = checkDeterministicMath({
        manifest,
        repoRoot: dir,
        rootFiles: [join(dir, entryFile), join(dir, "packages/core/src/deterministic-math/sqrt.ts")],
      });
      assert.equal(
        res.hits.some((h) => h.kind === "native-call" && h.symbolPath.includes("Math.sqrt")),
        true,
        "mismatched AST fingerprint must invalidate exception and report native-call",
      );
    },
  );
});

// ---------------------------------------------------------------------------
// Lexical scanSource Preserved Tests (Backward Compatibility)
// ---------------------------------------------------------------------------

test("scanSource: Math.log with whitespace around the dot is reported", () => {
  const hits = scanSource("Math . log(x)", "snippet.ts");
  assert.equal(hits.length, 1, "whitespace around dot must not hide Math.log");
  assert.equal(hits[0].kind, "native-call", "expected native-call hit");
});

test("scanSource: comments and strings are blanked out", () => {
  const source = ["// Math.log(x)", "/* Math.sqrt(y) */", 'const s = "Math.cos(z)";'].join("\n");
  assert.deepEqual(scanSource(source, "snippet.ts"), [], "comments and string literals must produce no hits");
});

test("BOUND_PATHS covers packages/caustic/src/lof.ts", () => {
  const path = "packages/caustic/src/lof.ts";
  const covered = BOUND_PATHS.some((entry) => (entry.endsWith("/") ? path.startsWith(entry) : path === entry));
  assert.equal(covered, true, `${path} must be covered by BOUND_PATHS`);
});

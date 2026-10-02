import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const summaryPath = fileURLToPath(
  new URL("../fixtures/deterministic-math/scenario-oracle-summary.json", import.meta.url),
);
const captureScript = fileURLToPath(
  new URL("../../scripts/deterministic-math/capture-scenario-inputs.ts", import.meta.url),
);

/** Shown whenever a fresh capture no longer matches the committed digests. */
const digestMismatchMessage =
  "scenario inputs or kernel outputs changed - rerun the capture and scripts/deterministic-math/run_scenario_oracle.sh, then review the new summary";

type OracleFunctionSummary = {
  entries: number;
  exact: number;
  ulp1: number;
  ulp2: number;
  violations: number;
  unresolved: number;
  maxUlp: number;
  maxPrecBits: number;
  firstViolation: unknown;
};

type CaptureDigest = {
  calls: number;
  unique: number;
  inSha256: string;
  outSha256: string;
};

type ScenarioOracleSummary = {
  version: number;
  functions: Record<string, OracleFunctionSummary>;
  capture: Record<string, CaptureDigest>;
};

type FreshManifest = {
  version: number;
  node: string;
  scenarios: string[];
  functions: Record<string, CaptureDigest>;
};

let cachedSummary: ScenarioOracleSummary | undefined;

function committedSummary(): ScenarioOracleSummary {
  if (cachedSummary === undefined) {
    cachedSummary = JSON.parse(readFileSync(summaryPath, "utf8")) as ScenarioOracleSummary;
  }
  return cachedSummary;
}

test("the committed scenario oracle summary reports no violations, bounded error, and entry counts equal to the capture", () => {
  const summary = committedSummary();

  for (const [name, result] of Object.entries(summary.functions)) {
    assert.equal(result.violations, 0, `${name} must not report an oracle violation`);
    assert.equal(result.unresolved, 0, `${name} must not leave any input unresolved`);
    assert.ok(result.maxUlp <= 2, `${name} must stay within 2 ulp of the oracle`);

    const capture = summary.capture[name];
    assert.ok(capture !== undefined, `${name} has no capture digest in the committed summary`);
    assert.equal(result.entries, capture.unique, `${name} summary entries must equal the captured unique inputs`);
  }

  const sqrtResult = summary.functions["sqrt"];
  assert.ok(sqrtResult !== undefined, "the committed summary must contain a square root oracle result");
  assert.equal(
    sqrtResult.exact,
    sqrtResult.entries,
    "the square root result must be exact for every captured unique input",
  );
});

test("a fresh scenario capture reproduces the committed sha256 digests for every function", { timeout: 300_000 }, () => {
  const summary = committedSummary();
  const outDir = mkdtempSync(join(tmpdir(), "dmath-scenario-oracle-"));
  try {
    const run = spawnSync(process.execPath, [captureScript, outDir], { encoding: "utf8", maxBuffer: 1 << 26 });
    assert.equal(
      run.status,
      0,
      `the scenario capture failed with status ${run.status}\nstdout:\n${run.stdout}\nstderr:\n${run.stderr}`,
    );

    const manifest = JSON.parse(readFileSync(join(outDir, "manifest.json"), "utf8")) as FreshManifest;

    for (const name of Object.keys(summary.capture)) {
      assert.ok(manifest.functions[name] !== undefined, `${name} is missing from the freshly captured manifest`);
    }

    for (const [name, entry] of Object.entries(manifest.functions)) {
      const committed = summary.capture[name];
      assert.ok(committed !== undefined, `${name} has no committed capture digest to compare against`);
      assert.equal(entry.inSha256, committed.inSha256, digestMismatchMessage);
      assert.equal(entry.outSha256, committed.outSha256, digestMismatchMessage);
    }
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
});

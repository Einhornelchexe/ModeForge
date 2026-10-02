// Playwright test specification for cross-engine replay gate (verify:engine-replay).
// Exercises boundary A (archive records) and boundary B (pixel observations) in both directions.
// Saves complete outcome to out/engine-replay-result.json before soft assertions run.

import { expect, test } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { BOUNDARY_A_CASES, BOUNDARY_B_CASES, FRESH_CONTRACT_CASE } from "./cases.ts";
import type { CaseCheckResult } from "./exchange.ts";

const here = dirname(fileURLToPath(import.meta.url));
const worktree = join(here, "../..");
const out = join(here, "out");
const nodeSide = join(here, "node-side.ts");

function runNode(...args: string[]): void {
  execFileSync(process.execPath, [nodeSide, ...args], { cwd: worktree, stdio: "inherit" });
}

async function freshProbe(page: import("@playwright/test").Page): Promise<void> {
  await page.goto("/");
  await page.waitForFunction(
    () => document.body.dataset.engineReplay === "ready",
    undefined,
    { timeout: 120_000 },
  );
}

test("cross-engine replay gate: exchange in both directions", async ({ page, browser }) => {
  mkdirSync(out, { recursive: true });
  const browserVersion = browser.version();
  const commit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: worktree, encoding: "utf8" }).trim();

  // 1. Node -> Chromium: fresh Node process builds; fresh Chromium page recalculates.
  runNode("build", join(out, "node-records.json"));
  await freshProbe(page);
  const userAgent = await page.evaluate(() => window.__engineReplay!.userAgent);
  const nodeRecords = readFileSync(join(out, "node-records.json"), "utf8");
  const nodeInChromium = (await page.evaluate(
    (json) => window.__engineReplay!.check(json),
    nodeRecords,
  )) as CaseCheckResult[];

  // 2. Chromium -> Node: fresh Chromium page builds; fresh Node process recalculates.
  await freshProbe(page);
  const chromiumRecords = (await page.evaluate(() => window.__engineReplay!.build())) as string;
  writeFileSync(join(out, "chromium-records.json"), chromiumRecords, "utf8");
  runNode("check", join(out, "chromium-records.json"), join(out, "chromium-in-node.json"));
  const chromiumInNode = JSON.parse(
    readFileSync(join(out, "chromium-in-node.json"), "utf8"),
  ) as CaseCheckResult[];

  // 2b. Performance reference: Chromium's own successful archive check (plan
  // §5) plus the Node counterpart, 30 runs each with an empty content memo.
  // Timings stay diagnostic only — a threshold would flake under CI load.
  const chromiumArchiveTimings = (await page.evaluate(
    () => window.__engineReplay!.measureArchiveCheckTimings(30),
  )) as {
    runMs: number[];
    medianMs: number;
    p95Ms: number;
    allAccepted: boolean;
  };
  const nodeArchiveTimingsFile = join(out, "node-archive-timings.json");
  runNode("measure", nodeArchiveTimingsFile, "30");
  const nodeArchiveTimings = JSON.parse(
    readFileSync(nodeArchiveTimingsFile, "utf8"),
  ) as typeof chromiumArchiveTimings;

  // 3. Persist complete verification artifact before assertions.
  const result = {
    commit,
    nodeVersion: process.version,
    browserVersion,
    userAgent,
    caseCount: nodeInChromium.length,
    recordsBytes: {
      node: Buffer.byteLength(nodeRecords),
      chromium: Buffer.byteLength(chromiumRecords),
    },
    nodeInChromium,
    chromiumInNode,
    performance: {
      chromium: chromiumArchiveTimings,
      node: nodeArchiveTimings,
    },
  };
  writeFileSync(join(out, "engine-replay-result.json"), JSON.stringify(result, null, 2), "utf8");

  // 4. Assertions: soft so every case in both directions is reported.
  const expectedCaseCount = BOUNDARY_A_CASES.length + 1 + BOUNDARY_B_CASES.length;
  const expectedCaseNames = [...BOUNDARY_A_CASES, FRESH_CONTRACT_CASE, ...BOUNDARY_B_CASES]
    .map((entry) => entry.name)
    .sort();
  for (const [direction, checks] of [
    ["node -> chromium", nodeInChromium],
    ["chromium -> node", chromiumInNode],
  ] as const) {
    const actualCaseNames = checks.map((check) => check.name).sort();
    expect(actualCaseNames.length, direction).toBe(expectedCaseCount);
    expect(new Set(actualCaseNames).size, `${direction} duplicate-free case names`).toBe(
      actualCaseNames.length,
    );
    expect(new Set(actualCaseNames), `${direction} case name set matches the declared cases`).toEqual(
      new Set(expectedCaseNames),
    );
    for (const check of checks) {
      const context = `${direction} / ${check.name}`;
      expect.soft(check.accepted, `${context} accepted: ${check.errors.join(" | ")}`).toBe(true);
      expect.soft(
        check.identical,
        `${context} identical: ${check.firstDivergence?.message ?? "ok"}`,
      ).toBe(true);
      if (check.boundary === "archive" && check.accepted) {
        expect.soft(check.recalculated.model, `${context} model replay runs`).toBeGreaterThanOrEqual(1);
        if (check.name === FRESH_CONTRACT_CASE.name) {
          // a fresh contract carries recovered: null - its model is recalculated, there is no ensemble outcome to replay
          expect.soft(check.recalculated.ensemble, `${context} ensemble replay runs`).toBe(0);
        } else {
          expect.soft(check.recalculated.ensemble, `${context} ensemble replay runs`).toBeGreaterThanOrEqual(1);
        }
        expect.soft(check.recalculated.memoHits, `${context} memo hits`).toBe(0);
      }
    }
  }

  // The reference measurements must be successful in both runtimes; the
  // durations themselves are diagnostics and stay unasserted.
  for (const [engine, timings] of [
    ["chromium", chromiumArchiveTimings],
    ["node", nodeArchiveTimings],
  ] as const) {
    expect.soft(timings.allAccepted, `${engine} archive check reference: all 30 runs accepted`).toBe(true);
  }
});

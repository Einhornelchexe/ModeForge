#!/usr/bin/env node
// Cross-engine replay verification runner (verify:engine-replay).
// Executes Playwright test across Node and Chromium, isolates first divergences,
// and enforces exit code != 0 while reporting engine and browser versions.

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const worktree = resolve(here, "..");
const playwrightCli = join(worktree, "node_modules", "@playwright/test", "cli.js");
const playwrightConfig = join(worktree, "tests", "engine-replay", "playwright.config.ts");
const outDir = join(worktree, "tests", "engine-replay", "out");
const resultFile = join(outDir, "engine-replay-result.json");

mkdirSync(outDir, { recursive: true });
if (existsSync(resultFile)) {
  rmSync(resultFile);
}

console.log("=== Cross-Engine Replay Gate (verify:engine-replay) ===");
console.log(`Starting isolated test run via Playwright on port 5197...`);

const pw = spawnSync(process.execPath, [playwrightCli, "test", "--config", playwrightConfig], {
  cwd: worktree,
  stdio: "inherit",
  env: { ...process.env },
});

if (!existsSync(resultFile)) {
  console.error("FATAL: Test run did not produce an engine replay result artifact.");
  process.exit(pw.status ?? 1);
}

const report = JSON.parse(readFileSync(resultFile, "utf8"));

console.log("\n=======================================================");
console.log("           CROSS-ENGINE REPLAY REPORT                 ");
console.log("=======================================================");
console.log(`Commit:          ${report.commit}`);
console.log(`Node version:    ${report.nodeVersion}`);
console.log(`Browser version: ${report.browserVersion}`);
console.log(`User agent:      ${report.userAgent}`);
console.log(`Case count:      ${report.caseCount}`);
console.log("-------------------------------------------------------");

let anyDivergence = false;

for (const [direction, checks] of [
  ["Node -> Chromium", report.nodeInChromium],
  ["Chromium -> Node", report.chromiumInNode],
]) {
  console.log(`\nDirection: [${direction}]`);

  for (let index = 0; index < checks.length; index += 1) {
    const check = checks[index];
    const isBoundaryA = check.boundary === "archive";
    const boundaryTag = isBoundaryA ? "Boundary A (Archive)" : "Boundary B (Pixel)";

    console.log(`\n  Case [${index + 1}/${checks.length}]: ${check.name} [${boundaryTag}]`);
    console.log(`    Covers:       ${check.covers}`);
    console.log(`    Accepted:     ${check.accepted ? "YES" : "NO"}`);
    if (check.errors.length > 0) {
      console.log(`    Errors:       ${check.errors.join(" | ")}`);
    }
    console.log(
      `    Replay runs:  model=${check.recalculated.model}, ensemble=${check.recalculated.ensemble}, nominal=${check.recalculated.nominal}, memoHits=${check.recalculated.memoHits}`,
    );
    console.log(`    Byte-equal:   ${check.identical ? "YES" : "NO"}`);

    if (!check.identical || !check.accepted) {
      anyDivergence = true;
    }

    if (check.firstDivergence) {
      const div = check.firstDivergence;
      console.log(`    First diff:   ${div.path}`);
      console.log(`      Received:   ${JSON.stringify(div.expected)}${div.expectedHex ? ` (${div.expectedHex})` : ""}`);
      console.log(`      Local:      ${JSON.stringify(div.actual)}${div.actualHex ? ` (${div.actualHex})` : ""}`);
      console.log(`      Detail:     ${div.message}`);
    } else if (!check.identical) {
      console.log(`    First diff:   (canonical JSON strings differ)`);
    } else {
      console.log(`    First diff:   none (records identical)`);
    }
  }
}

console.log("\n=======================================================");
console.log("  PERFORMANCE REFERENCE (ARCHIVE CHECK, 30 RUNS, EMPTY MEMO)");
console.log("=======================================================");
if (report.performance) {
  for (const engine of ["chromium", "node"]) {
    const perf = report.performance[engine];
    if (perf && Array.isArray(perf.runMs) && perf.runMs.length > 0) {
      const accepted = perf.allAccepted === true ? "YES" : "NO";
      console.log(
        `  ${engine}: ${perf.runMs.length} runs, median ${Number(perf.medianMs).toFixed(3)} ms, p95 ${Number(perf.p95Ms).toFixed(3)} ms, all accepted: ${accepted}`,
      );
    } else {
      console.log(`  ${engine}: no reference timing recorded`);
    }
  }
} else {
  console.log("  no performance block recorded by the Playwright spec");
}
console.log("-------------------------------------------------------");
if (pw.status !== 0) {
  console.log(`Playwright spec failed with exit code ${pw.status}`);
}
if (anyDivergence || pw.status !== 0) {
  console.log("VERDICT: RED (a case diverged, was rejected, or the Playwright spec failed)");
  console.log("Exit code: 1");
  process.exit(1);
} else {
  console.log("VERDICT: GREEN (All cases identical across engines)");
  process.exit(0);
}

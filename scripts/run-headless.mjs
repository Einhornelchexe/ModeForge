import { readFile, writeFile } from "node:fs/promises";
import { runHeadlessJobJson, runModeForgeProjectJson } from "../packages/api/src/index.ts";

const [, , inputPath, outputPath] = process.argv;

/**
 * True when the job is an outer success whose INNER back-calculation was
 * refused. Two refusals travel that way, and only one of them is a failure on
 * the command line:
 *
 * - The clipping is a finding with its own number, but no source was
 *   back-calculated at all (`result.ok === false`). The command reports a
 *   failure, exactly as the other refusals of the nominal kernel do.
 * - A computed diagnosis with a withheld release (`eligibility.allowed ===
 *   false`) is a RESULT, not a failure: the numbers the operator needs are
 *   there, and the reason keys say why the source was not released. It exits 0
 *   like any other successful job.
 *
 * Nothing is inferred here that the payload does not state - the numbers are
 * read straight out of the value.
 */
function recoverOuterSuccessWithoutNominal(result) {
  return (
    typeof result === "object" &&
    result !== null &&
    typeof result.kind === "string" &&
    result.kind === "measurement-train-recover" &&
    typeof result.result === "object" &&
    result.result !== null &&
    result.result.ok === false
  );
}

if (!inputPath) {
  console.error("usage: node scripts/run-headless.mjs <project.modeforge.json> [output.json]");
  process.exitCode = 2;
} else {
  try {
    const json = await readFile(inputPath, "utf8");
    const parsed = JSON.parse(json);
    const result = parsed && typeof parsed === "object" && "kind" in parsed ? runHeadlessJobJson(json) : runModeForgeProjectJson(json);
    const output = JSON.stringify(result, null, 2);
    if (outputPath) {
      await writeFile(outputPath, `${output}\n`, "utf8");
    } else {
      console.log(output);
    }
    const refusedInside = result.ok === true && recoverOuterSuccessWithoutNominal(result.value);
    if (!result.ok || refusedInside) process.exitCode = 1;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}

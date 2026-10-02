// Node CLI entry point for cross-engine replay gate.
// Commands:
//   node tests/engine-replay/node-side.ts build <out.json>
//   node tests/engine-replay/node-side.ts check <in.json> <out.json>
//   node tests/engine-replay/node-side.ts measure <out.json> [runs]

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { buildRecordsJson, checkForeignRecords, measureArchiveCheckTimings } from "./exchange.ts";

const [command, first, second] = process.argv.slice(2);

if (command === "build") {
  if (!first) throw new Error("build command requires output path");
  mkdirSync(dirname(first), { recursive: true });
  writeFileSync(first, buildRecordsJson(), "utf8");
} else if (command === "check") {
  if (!first || !second) throw new Error("check command requires input and output paths");
  mkdirSync(dirname(second), { recursive: true });
  const inputJson = readFileSync(first, "utf8");
  const results = checkForeignRecords(inputJson);
  writeFileSync(second, JSON.stringify(results, null, 2), "utf8");
} else if (command === "measure") {
  if (!first) throw new Error("measure command requires output path");
  const runs = second === undefined ? 30 : Math.max(1, Math.trunc(Number(second)) || 0);
  mkdirSync(dirname(first), { recursive: true });
  const timings = measureArchiveCheckTimings(runs);
  writeFileSync(first, JSON.stringify(timings, null, 2), "utf8");
} else {
  throw new Error(`unknown command ${String(command)}`);
}

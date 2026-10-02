import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(
  new URL("../../scripts/deterministic-math/capture-scenario-inputs.ts", import.meta.url),
);

/** Corpus columns the capture writes, with the arity of the input stream. */
const CORPUS_COLUMNS = [
  { name: "log", arity: 1 },
  { name: "exp", arity: 1 },
  { name: "sin", arity: 1 },
  { name: "cos", arity: 1 },
  { name: "atan", arity: 1 },
  { name: "atan2", arity: 2 },
  { name: "pow", arity: 2 },
  { name: "hypot", arity: 2 },
  { name: "sqrt", arity: 1 },
] as const;

function sha256Of(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

/** Reads every little-endian uint64 in a file, in order. */
function readU64s(path: string): bigint[] {
  const data = readFileSync(path);
  assert.equal(data.length % 8, 0, `${path} is not a multiple of 8 bytes`);
  const values: bigint[] = [];
  for (let offset = 0; offset < data.length; offset += 8) {
    values.push(data.readBigUInt64LE(offset));
  }
  return values;
}

test("deterministic scenario capture writes a sorted, manifest-consistent MPFR corpus", { timeout: 180_000 }, () => {
  const outDir = mkdtempSync(join(tmpdir(), "dmath-scenario-capture-"));
  try {
    const run = spawnSync(process.execPath, [script, outDir], { encoding: "utf8", timeout: 150_000 });
    assert.equal(
      run.status,
      0,
      `capture failed with status ${run.status}\nstdout:\n${run.stdout}\nstderr:\n${run.stderr}`,
    );

    const manifest = JSON.parse(readFileSync(join(outDir, "manifest.json"), "utf8")) as {
      version: number;
      node: string;
      scenarios: string[];
      functions: Record<string, { calls: number; unique: number; inSha256: string; outSha256: string }>;
    };
    assert.equal(manifest.version, 1);
    assert.equal(manifest.node, process.version);
    assert.deepEqual(manifest.scenarios, ["archive-profile", "pixel-profile", "engine-replay-cases"]);

    for (const name of ["sqrt", "log", "sin", "cos"]) {
      assert.ok(
        manifest.functions[name] !== undefined && manifest.functions[name].unique > 0,
        `${name} must capture at least one unique input`,
      );
    }

    for (const column of CORPUS_COLUMNS) {
      const entry = manifest.functions[column.name];
      assert.ok(entry !== undefined, `manifest is missing the ${column.name} function entry`);
      const inPath = join(outDir, `${column.name}.in.bin`);
      const outPath = join(outDir, `${column.name}.out.bin`);

      assert.equal(readFileSync(inPath).length, entry.unique * 8 * column.arity, `${column.name}.in.bin size`);
      assert.equal(readFileSync(outPath).length, entry.unique * 8, `${column.name}.out.bin size`);
      assert.equal(sha256Of(inPath), entry.inSha256, `${column.name}.in.bin sha256`);
      assert.equal(sha256Of(outPath), entry.outSha256, `${column.name}.out.bin sha256`);

      const inValues = readU64s(inPath);
      assert.equal(inValues.length, entry.unique * column.arity);
      // Strictly ascending elementary sort order: for unary inputs every value
      // must be larger than its predecessor; for binary pairs the tuple order
      // is lexicographic by first argument, then second argument.
      if (column.arity === 1) {
        for (let index = 1; index < inValues.length; index += 1) {
          assert.ok(inValues[index]! > inValues[index - 1]!, `${column.name}.in.bin inputs are not strictly ascending`);
        }
      } else {
        for (let tuple = 1; tuple < entry.unique; tuple += 1) {
          const previousFirst = inValues[(tuple - 1) * 2]!;
          const previousSecond = inValues[(tuple - 1) * 2 + 1]!;
          const currentFirst = inValues[tuple * 2]!;
          const currentSecond = inValues[tuple * 2 + 1]!;
          const strictlyAfter =
            previousFirst < currentFirst || (previousFirst === currentFirst && previousSecond < currentSecond);
          assert.ok(strictlyAfter, `${column.name}.in.bin pairs are not lexicographically ascending`);
        }
      }
    }
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
});

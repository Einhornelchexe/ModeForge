// Structural probes for the stage 5d performance-gate harness (lane L).
// No time bound is asserted here: the suite documents the argument streams
// the instrumented cold checks record, verifies that two-argument calls keep
// their pairs aligned, that every wrapper is torn down afterwards and that
// the bench pipeline emits finite figures on a small argument slice. Counts
// and the projection are printed as diagnostics.

import assert from "node:assert/strict";
import test from "node:test";
import {
  ARGUMENT_FUNCTION_NAMES,
  BENCH_COLUMNS,
  benchArguments,
  captureArguments,
  captureWorkload,
  type ArgumentCapture,
  type ArgumentFunctionName,
} from "../../scripts/measure-engine-replay.ts";

let archivedCapture: ArgumentCapture | null = null;
let pixelCapture: ArgumentCapture | null = null;

const readSlot = (name: ArgumentFunctionName): ((...args: number[]) => number) =>
  (Math as unknown as Record<ArgumentFunctionName, (...args: number[]) => number>)[name]!;

/**
 * One archived 2048-draw capture per process; `captureArguments()` already
 * defaults to the archived example and the fixture caches its record.
 */
function getArchivedCapture(): ArgumentCapture {
  if (archivedCapture === null) archivedCapture = captureArguments();
  return archivedCapture;
}

function getPixelCapture(): ArgumentCapture {
  if (pixelCapture === null) pixelCapture = captureArguments({ profile: "pixel" });
  return pixelCapture;
}

test("G0 recorder: two-argument calls keep their pairs aligned at the same index", () => {
  let atan2: ArgumentCapture["functions"]["atan2"] | null = null;
  const capture = captureWorkload(() => {
    // The exact probe from the review: (1.5, 2.5) and (3.5, 4.5) previously
    // ended up as (1.5, 0) and (3.5, 2.5) because the second argument was
    // written one slot late.
    Math.atan2(1.5, 2.5);
    Math.atan2(3.5, 4.5);
    Math.pow(5.5, 6.5);
    Math.pow(7.5, 8.5);
    Math.hypot(9.5, 10.5, 11.5);
    Math.hypot(12.5, 13.5);
  });

  atan2 = capture.functions.atan2;
  assert.equal(capture.checkOk, true);

  // The first and second argument of one call live at the SAME index.
  assert.equal(atan2.count, 2);
  assert.deepStrictEqual(Array.from(atan2.args), [1.5, 3.5]);
  assert.deepStrictEqual(Array.from(atan2.argsB as readonly number[]), [2.5, 4.5]);

  assert.equal(capture.functions.pow.count, 2);
  assert.deepStrictEqual(Array.from(capture.functions.pow.args), [5.5, 7.5]);
  assert.deepStrictEqual(Array.from(capture.functions.pow.argsB as readonly number[]), [6.5, 8.5]);

  // Math.hypot is variadic; the recorded pair is the first two members.
  assert.equal(capture.functions.hypot.count, 2);
  assert.deepStrictEqual(Array.from(capture.functions.hypot.args), [9.5, 12.5]);
  assert.deepStrictEqual(Array.from(capture.functions.hypot.argsB as readonly number[]), [10.5, 13.5]);

  // No trailing zero slot: the slices run exactly to the recorded count.
  for (const name of ["atan2", "pow", "hypot"] as const) {
    const recorded = capture.functions[name];
    assert.equal(recorded.args.length, recorded.count, `${name} args length`);
    assert.equal((recorded.argsB as readonly number[]).length, recorded.count, `${name} argsB length`);
  }

  // The workload called only the three binary functions.
  for (const name of ARGUMENT_FUNCTION_NAMES) {
    if (name === "atan2" || name === "pow" || name === "hypot") continue;
    assert.equal(capture.functions[name].count, 0, `unexpected Math.${name} call`);
  }
});

test("G0 capture: the instrumented cold check succeeds, records argument streams, and native log/sin/cos/exp are zero after lane P1", () => {
  const originals = new Map<ArgumentFunctionName, (...args: number[]) => number>();
  for (const name of ARGUMENT_FUNCTION_NAMES) originals.set(name, readSlot(name));

  const capture = getArchivedCapture();

  assert.ok(capture.checkOk, `instrumented cold check failed: ${capture.checkErrors.join("; ")}`);
  assert.equal(capture.profile, "archive");

  // pre-P1 capture counted 147 456 native calls each for log/sin/cos (plan §5);
  // lane P1 routes every draw through the deterministic kernel.
  for (const name of ["log", "sin", "cos", "exp"] as const) {
    assert.equal(
      capture.functions[name].count,
      0,
      `native Math.${name} must not be called directly after lane P1`,
    );
  }

  assert.ok(capture.functions.sqrt.count > 0, "sqrt was not counted");

  for (const name of ARGUMENT_FUNCTION_NAMES) {
    assert.equal(
      readSlot(name),
      originals.get(name),
      `Math.${name} was not restored to its original after the capture`,
    );
  }

  const counts = ARGUMENT_FUNCTION_NAMES.map((name) => `${name}=${capture.functions[name].count}`).join(", ");
  console.log(`G0 capture counts (archive): ${counts}`);
});

test("G0 bench: every column reports finite figures on a 1000-argument slice", () => {
  const capture = getArchivedCapture();
  const bench = benchArguments(capture, { maxArgs: 1_000 });

  for (const name of BENCH_COLUMNS) {
    const row = bench.perFunction[name];
    assert.ok(Number.isFinite(row.nativeNsPerCall), `${name}: non-finite native ns/call`);
    assert.ok(Number.isFinite(row.kernelNsPerCall), `${name}: non-finite kernel ns/call`);
    assert.ok(Number.isFinite(row.extraNsPerCall), `${name}: non-finite extra ns/call`);
    assert.ok(Number.isFinite(row.projectedExtraMs), `${name}: non-finite projection`);
    assert.ok(
      row.sampledCalls <= Math.min(row.callCount, 1_000),
      `${name}: sampled beyond the requested slice`,
    );
  }
  assert.ok(Number.isFinite(bench.totalProjectedExtraMs), "non-finite total projection");
  console.log(`G0 projection on slice: ${bench.totalProjectedExtraMs.toFixed(3)} ms`);
});

test("G0 capture: the pixel profile observes a frame, leaves finite counts and restores Math", () => {
  const originals = new Map<ArgumentFunctionName, (...args: number[]) => number>();
  for (const name of ARGUMENT_FUNCTION_NAMES) originals.set(name, readSlot(name));

  const capture = getPixelCapture();

  assert.ok(capture.checkOk, `pixel profile capture failed: ${capture.checkErrors.join("; ")}`);
  assert.equal(capture.profile, "pixel");

  // Every recorded stream is finite and its pair arrays are aligned.
  for (const name of ARGUMENT_FUNCTION_NAMES) {
    const recorded = capture.functions[name];
    assert.ok(Number.isFinite(recorded.count) && recorded.count >= 0, `${name}: non-finite count`);
    for (const value of recorded.args as readonly number[]) {
      assert.ok(Number.isFinite(value), `${name}: non-finite recorded argument`);
    }
    if (recorded.argsB !== null) {
      assert.equal(recorded.argsB.length, recorded.count, `${name}: second arguments misaligned`);
      for (const value of recorded.argsB as readonly number[]) {
        assert.ok(Number.isFinite(value), `${name}: non-finite recorded second argument`);
      }
    }
  }

  // After lane B1 the frame observation path's power-of-two decimation stage
  // runs on the deterministic kernel; the capture proves at runtime that the
  // pixel path reaches no native Math.log2 or Math.pow calls anymore.
  // Native Math.sqrt calls remain positive because image analysis outside of
  // lane B1 still uses native square roots until lanes B2-B4.
  assert.ok(capture.functions.sqrt.count > 0, "pixel profile sqrt was not counted");
  assert.equal(
    capture.functions.log2.count,
    0,
    "after lane B1 the power-of-two stage runs on the kernel; no native Math.log2 call may be reached",
  );
  assert.equal(
    capture.functions.pow.count,
    0,
    "after lane B1 the power-of-two stage runs on the kernel; no native Math.pow call may be reached",
  );

  for (const name of ARGUMENT_FUNCTION_NAMES) {
    assert.equal(
      readSlot(name),
      originals.get(name),
      `Math.${name} was not restored to its original after the pixel capture`,
    );
  }

  const counts = ARGUMENT_FUNCTION_NAMES.map((name) => `${name}=${capture.functions[name].count}`).join(", ");
  console.log(`G0 capture counts (pixel): ${counts}`);
});

test("G0 pixel bench: the power-of-two helper columns report finite figures", () => {
  const capture = getPixelCapture();
  const bench = benchArguments(capture, { maxArgs: 1_000 });

  // floorLog2 and pow2 are the helpers the plan replaces outright; after lane B1
  // the power-of-two stage runs on the kernel, so no native calls are reached
  // and their bench columns report zero callCount. ceilLog2 has no site on
  // the caustic path and also reports zero.
  assert.equal(
    bench.perFunction.floorLog2.callCount,
    0,
    "after lane B1 the power-of-two stage runs on the kernel; floorLog2 column must report 0 calls",
  );
  assert.equal(
    bench.perFunction.pow2.callCount,
    0,
    "after lane B1 the power-of-two stage runs on the kernel; pow2 column must report 0 calls",
  );

  for (const name of BENCH_COLUMNS) {
    const row = bench.perFunction[name];
    assert.ok(Number.isFinite(row.nativeNsPerCall), `${name}: non-finite native ns/call`);
    assert.ok(Number.isFinite(row.kernelNsPerCall), `${name}: non-finite kernel ns/call`);
    assert.ok(Number.isFinite(row.extraNsPerCall), `${name}: non-finite extra ns/call`);
    assert.ok(Number.isFinite(row.projectedExtraMs), `${name}: non-finite projection`);
  }
  console.log(`G0 pixel projection on slice: ${bench.totalProjectedExtraMs.toFixed(3)} ms`);
});

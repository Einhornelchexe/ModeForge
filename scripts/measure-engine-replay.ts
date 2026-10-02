/**
 * Measurement harness for performance gate G0 of stage 5d (lane L).
 *
 * Profiles:
 *
 * - "archive" (boundary A): captures the exact argument streams of one
 *   successful cold source-recovery check while the native Math entry points
 *   are wrapped to count calls and record arguments, then measures the cold
 *   baseline on this machine.
 * - "pixel" (boundary B): runs the caustic frame observation path once on a
 *   pinned deterministic frame (packages/image/src/caustic.ts), wrapped the
 *   same way, and measures the uninstrumented baseline as the median of
 *   repeated builds of the same observation.
 *
 * The bench pairs every instrumented native entry point against the
 * deterministic-math kernel on exactly the recorded arguments. The
 * power-of-two helpers of plan §3 (floorLog2 in frame-null.ts:190,
 * ceilLog2 / pow2 in aperture.ts:476) get their own columns, measured
 * against the composed native expressions they replace:
 * Math.floor(Math.log2(x)), Math.ceil(Math.log2(x)) and Math.pow(2, k).
 * The G0 verdict compares the call-weighted projection with a quarter of the
 * measured cold-check median, per profile.
 *
 * The CLI runs only when this file is executed directly:
 *
 *   node scripts/measure-engine-replay.ts capture [file]
 *   node scripts/measure-engine-replay.ts bench <file>
 *   node scripts/measure-engine-replay.ts report [file]
 *
 * `capture` records the argument streams of one archive-profile cold check
 * and writes them to `file` (default: a fresh file in the OS temp directory,
 * never inside the repository). `bench` reports native vs kernel timing on a
 * capture. `report` runs both profiles (archive and pixel), prints a G0
 * verdict for each and exits with code 1 when either verdict is G0 FAIL.
 */

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { mulberry32, uniformOpen01 } from "../packages/core/src/prng.ts";
import { clearSourceRecoveryMemo, verifySourceRecovery } from "../packages/caustic/src/recovery-project.ts";
import { recoverySectionSample, type RecoverySectionOptions } from "../tests/unit/recovery-section-fixture.ts";
import {
  atan as dmAtan,
  atan2 as dmAtan2,
  ceilLog2,
  cos as dmCos,
  exp as dmExp,
  floorLog2,
  hypot as dmHypot,
  log as dmLog,
  pow as dmPow,
  pow2,
  sin as dmSin,
} from "../packages/core/src/deterministic-math/index.ts";
import { sqrt as dmSqrt } from "../packages/core/src/deterministic-math/sqrt.ts";
import { buildCausticFrameObservation } from "../packages/image/src/caustic.ts";

/** The native Math entry points the harness instruments, in table order. */
export const ARGUMENT_FUNCTION_NAMES = [
  "log",
  "exp",
  "sin",
  "cos",
  "atan",
  "atan2",
  "pow",
  "hypot",
  "sqrt",
  "log2",
] as const;

export type ArgumentFunctionName = (typeof ARGUMENT_FUNCTION_NAMES)[number];

/** Functions recorded with two argument arrays; the kernel pairs are binary. */
const TWO_ARGUMENT_FUNCTIONS: ReadonlySet<ArgumentFunctionName> = new Set(["atan2", "pow", "hypot"]);

/** A native Math entry point slot shared by the wrappers and the bench loops. */
export type MathSlot = (...args: number[]) => number;

function mathSlot(name: ArgumentFunctionName): MathSlot {
  return (Math as unknown as Record<ArgumentFunctionName, MathSlot>)[name]!;
}

function setMathSlot(name: ArgumentFunctionName, slot: MathSlot): void {
  (Math as unknown as Record<ArgumentFunctionName, MathSlot>)[name] = slot;
}

/** Which measurement profile a capture was recorded for. */
export type CaptureProfile = "archive" | "pixel";

export type CapturedFunction = {
  /** Number of recorded calls. */
  count: number;
  /** Every first argument, one entry per call. */
  args: Float64Array | readonly number[];
  /** Every second argument for the two-argument functions, otherwise null. */
  argsB: Float64Array | readonly number[] | null;
};

export type ArgumentCapture = {
  version: 1;
  profile: CaptureProfile;
  createdAt: string;
  /** Whether the instrumented workload succeeded. */
  checkOk: boolean;
  checkErrors: string[];
  nodeVersion: string;
  platform: string;
  arch: string;
  functions: Record<ArgumentFunctionName, CapturedFunction>;
};

type Recorder = { count: number; args: Float64Array; argsB: Float64Array };

function createRecorders(): Record<ArgumentFunctionName, Recorder> {
  const recorders = {} as Record<ArgumentFunctionName, Recorder>;
  for (const name of ARGUMENT_FUNCTION_NAMES) {
    recorders[name] = { count: 0, args: new Float64Array(64), argsB: new Float64Array(64) };
  }
  return recorders;
}

function ensureCapacity(recorder: Recorder, index: number): void {
  if (index < recorder.args.length) return;
  let capacity = recorder.args.length;
  while (capacity <= index) capacity *= 2;
  const args = new Float64Array(capacity);
  args.set(recorder.args);
  recorder.args = args;
  const argsB = new Float64Array(capacity);
  argsB.set(recorder.argsB);
  recorder.argsB = argsB;
}

function pushFirst(recorder: Recorder, value: number): void {
  ensureCapacity(recorder, recorder.count);
  recorder.args[recorder.count] = value;
  recorder.count += 1;
}

/**
 * Writes BOTH arguments of one call at the same index and then advances the
 * count, so the argument pair of call i always lives at args[i] / argsB[i].
 */
function pushPair(recorder: Recorder, first: number, second: number): void {
  ensureCapacity(recorder, recorder.count);
  recorder.args[recorder.count] = first;
  recorder.argsB[recorder.count] = second;
  recorder.count += 1;
}

function makeRecorderWrapper(
  name: ArgumentFunctionName,
  recorders: Record<ArgumentFunctionName, Recorder>,
  originals: Record<ArgumentFunctionName, MathSlot>,
): MathSlot {
  const recorder = recorders[name]!;
  const original = originals[name]!;
  if (name === "hypot") {
    // Math.hypot is variadic; the kernel pair is the first two-argument form.
    return function (...args: number[]): number {
      pushPair(recorder, args[0] ?? 0, args[1] ?? 0);
      return original(...args);
    };
  }
  if (TWO_ARGUMENT_FUNCTIONS.has(name)) {
    return (first: number, second: number): number => {
      pushPair(recorder, first, second);
      return original(first, second);
    };
  }
  return (x: number): number => {
    pushFirst(recorder, x);
    return original(x);
  };
}

/**
 * Runs `work` with every instrumented native Math entry point wrapped to
 * count calls and record arguments, restores the originals in a finally and
 * returns the recorded capture. Exposed so tests can drive a known workload
 * through the SAME recorder the profile captures use.
 */
export function captureWorkload(work: () => void, profile: CaptureProfile = "archive"): ArgumentCapture {
  const originals = {} as Record<ArgumentFunctionName, MathSlot>;
  for (const name of ARGUMENT_FUNCTION_NAMES) originals[name] = mathSlot(name);

  const recorders = createRecorders();
  try {
    for (const name of ARGUMENT_FUNCTION_NAMES) {
      setMathSlot(name, makeRecorderWrapper(name, recorders, originals));
    }
    work();
  } finally {
    for (const name of ARGUMENT_FUNCTION_NAMES) setMathSlot(name, originals[name]!);
  }
  return captureFromRecorders(recorders, { ok: true, errors: [] }, profile);
}

function captureFromRecorders(
  recorders: Record<ArgumentFunctionName, Recorder>,
  checked: { ok: boolean; errors: string[] },
  profile: CaptureProfile,
): ArgumentCapture {
  const functions = {} as Record<ArgumentFunctionName, CapturedFunction>;
  for (const name of ARGUMENT_FUNCTION_NAMES) {
    const recorder = recorders[name]!;
    functions[name] = {
      count: recorder.count,
      args: recorder.args.slice(0, recorder.count),
      argsB: TWO_ARGUMENT_FUNCTIONS.has(name) ? recorder.argsB.slice(0, recorder.count) : null,
    };
  }
  return {
    version: 1,
    profile,
    createdAt: new Date().toISOString(),
    checkOk: checked.ok,
    checkErrors: checked.errors,
    nodeVersion: process.version,
    platform: process.platform,
    arch: process.arch,
    functions,
  };
}

export type CaptureOptions = {
  /** Measurement profile; defaults to "archive" (boundary A). */
  profile?: CaptureProfile;
  /** Record options for the archived example; defaults to the 2048-draw archive. */
  sampleOptions?: RecoverySectionOptions;
  /** When set the capture is written to this JSON file (CLI default: temp dir). */
  outputPath?: string;
};

/**
 * Captures the profile selected by `options.profile`. The archive profile
 * builds the full archived example record, clears the content memo and runs
 * ONE cold check under instrumentation; the pixel profile builds ONE caustic
 * frame observation under the same wrappers.
 */
export function captureArguments(options: CaptureOptions = {}): ArgumentCapture {
  return options.profile === "pixel" ? capturePixelArguments(options) : captureArchiveArguments(options);
}

function captureArchiveArguments(options: CaptureOptions): ArgumentCapture {
  const sampleOptions: RecoverySectionOptions = {
    ...(options.sampleOptions ?? {}),
    draws: options.sampleOptions?.draws ?? "archived",
  };
  const sample = recoverySectionSample(sampleOptions);
  let checked: { ok: boolean; errors: string[] } = { ok: false, errors: ["no check ran"] };

  const capture = captureWorkload(() => {
    clearSourceRecoveryMemo();
    const verification = verifySourceRecovery(sample.section, sample.measuredSource);
    checked = verification.ok ? { ok: true, errors: [] } : { ok: false, errors: [...verification.errors] };
  }, "archive");
  capture.checkOk = checked.ok;
  capture.checkErrors = checked.errors;
  if (options.outputPath !== undefined) writeCaptureFile(capture, options.outputPath);
  return capture;
}

// --- pixel profile B -------------------------------------------------------

/**
 * Pinned deterministic scene for the pixel profile: a round Gaussian beam on
 * a 256x256 float32 frame, SNR 50, 3.45 um isotropic pitch, no background
 * model, user ROI at 4.5 sigma coverage. The nominal sigma is 28 px: the ROI
 * truncation at 4.5 sigma bends the measured second moment a fraction of a
 * percent below nominal, and the frame-null decimation site only reaches
 * Math.pow(2, k) when floor(log2(sigma / 10)) >= 1, i.e. when the measured
 * sigma stays above twice the decimation target. At a nominal 20 px the
 * measured value can dip just under that doubling and skip the pow call; the
 * margin below keeps the power-of-two floor at 1 on every host.
 */
const PIXEL_PROFILE_SIZE = 256;
const PIXEL_PROFILE_SIGMA_PX = 28;
const PIXEL_PROFILE_AMPLITUDE = 1000;
const PIXEL_PROFILE_SEED = 0x0caf00b1;
const PIXEL_PROFILE_ROI_SIGMAS = 4.5;

/** mulberry32 + Box-Muller stream with the same recipe as the image fixtures. */
function pixelProfileGaussStream(seed: number): () => number {
  const next = mulberry32(seed);
  let spare: number | null = null;
  return () => {
    if (spare !== null) {
      const value = spare;
      spare = null;
      return value;
    }
    const u1 = 1 - uniformOpen01(next);
    const u2 = uniformOpen01(next);
    const radius = Math.sqrt(-2 * Math.log(u1));
    const angle = 2 * Math.PI * u2;
    spare = radius * Math.sin(angle);
    return radius * Math.cos(angle);
  };
}

/**
 * Builds the decoded frame and the observation input OUTSIDE of the Math
 * wrappers, so the recorded argument streams belong to the production
 * frame-observation path and not to the fixture generator.
 */
function buildPixelProfileInput(): Parameters<typeof buildCausticFrameObservation>[0] {
  const size = PIXEL_PROFILE_SIZE;
  const centre = (size - 1) / 2;
  const sigma = PIXEL_PROFILE_SIGMA_PX;
  const amplitude = PIXEL_PROFILE_AMPLITUDE;
  const sigmaB = amplitude / 50; // SNR 50
  const gauss = pixelProfileGaussStream(PIXEL_PROFILE_SEED);
  const pixels = new Float32Array(size * size);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const value =
        amplitude * Math.exp(-((x - centre) ** 2 + (y - centre) ** 2) / (2 * sigma * sigma)) + sigmaB * gauss();
      pixels[y * size + x] = value;
    }
  }
  const halfEdge = Math.round(PIXEL_PROFILE_ROI_SIGMAS * sigma);
  const edgeOrigin = Math.round(centre + 0.5) - halfEdge;
  return {
    decoded: { pixels, width: size, height: size, dtype: "float32" },
    frameId: "profile-b-frame-0",
    zMm: 0,
    calibration: { pixelPitchUmX: 3.45, pixelPitchUmY: 3.45 },
    mapping: {
      swapXY: false,
      flipX: false,
      flipY: true,
      offsetXmm: 0,
      offsetYmm: 0,
      confirmed: true,
    },
    radiometry: {
      status: "linear",
      channel: "gray",
      bitDepth: 32,
      iccPresent: false,
      cameraLutKnown: true,
      detectorLinearityConfirmed: true,
      flatFieldStatus: "verified-negligible",
      source: "user",
    },
    background: { method: "none" },
    roi: { x0: edgeOrigin, y0: edgeOrigin, width: 2 * halfEdge, height: 2 * halfEdge },
  };
}

function capturePixelArguments(options: CaptureOptions): ArgumentCapture {
  const input = buildPixelProfileInput();
  let checked: { ok: boolean; errors: string[] } = { ok: false, errors: ["no pixel observation ran"] };

  const capture = captureWorkload(() => {
    try {
      const observation = buildCausticFrameObservation(input);
      checked = observation.noise.available
        ? { ok: true, errors: [] }
        : {
            ok: false,
            errors: [`pixel observation stayed unmeasurable: ${observation.planeReasons.join(", ")}`],
          };
    } catch (error) {
      checked = { ok: false, errors: [error instanceof Error ? error.message : String(error)] };
    }
  }, "pixel");
  capture.checkOk = checked.ok;
  capture.checkErrors = checked.errors;
  if (options.outputPath !== undefined) writeCaptureFile(capture, options.outputPath);
  return capture;
}

export function defaultCapturePath(): string {
  return join(tmpdir(), `modeforge-engine-replay-capture-${process.pid}-${Date.now()}.json`);
}

function pixelProfileCapturePath(archivePath: string): string {
  const target = resolve(archivePath);
  return target.endsWith(".json") ? `${target.slice(0, -5)}-pixel.json` : `${target}-pixel.json`;
}

type CapturedFunctionFile = { count: number; args: number[]; argsB: number[] | null };

type ArgumentCaptureFile = {
  version: number;
  profile?: string;
  createdAt: string;
  checkOk: boolean;
  checkErrors: string[];
  nodeVersion: string;
  platform: string;
  arch: string;
  functions: Record<ArgumentFunctionName, CapturedFunctionFile>;
};

function toFileFormat(capture: ArgumentCapture): ArgumentCaptureFile {
  const functions = {} as Record<ArgumentFunctionName, CapturedFunctionFile>;
  for (const name of ARGUMENT_FUNCTION_NAMES) {
    const recorded = capture.functions[name];
    functions[name] = {
      count: recorded.count,
      args: Array.from(recorded.args as ArrayLike<number>),
      argsB: recorded.argsB === null ? null : Array.from(recorded.argsB as ArrayLike<number>),
    };
  }
  return {
    version: capture.version,
    profile: capture.profile,
    createdAt: capture.createdAt,
    checkOk: capture.checkOk,
    checkErrors: [...capture.checkErrors],
    nodeVersion: capture.nodeVersion,
    platform: capture.platform,
    arch: capture.arch,
    functions,
  };
}

export function writeCaptureFile(capture: ArgumentCapture, outputPath: string): string {
  const target = resolve(outputPath);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, JSON.stringify(toFileFormat(capture)), "utf8");
  return target;
}

function numberList(value: unknown): number[] {
  if (!Array.isArray(value)) return [];
  const result: number[] = [];
  for (const entry of value) {
    const current = Number(entry);
    result.push(Number.isFinite(current) ? current : 0);
  }
  return result;
}

export function readCaptureFile(capturePath: string): ArgumentCapture {
  const target = resolve(capturePath);
  const parsed = JSON.parse(readFileSync(target, "utf8")) as Partial<ArgumentCaptureFile>;
  const functions = {} as Record<ArgumentFunctionName, CapturedFunction>;
  const fileFunctions = (parsed.functions ?? {}) as Partial<Record<ArgumentFunctionName, Partial<CapturedFunctionFile>>>;
  for (const name of ARGUMENT_FUNCTION_NAMES) {
    const recorded = fileFunctions[name] ?? {};
    const count = Math.max(0, Math.trunc(Number(recorded.count ?? 0)));
    const args = numberList(recorded.args).slice(0, count);
    const argsB =
      TWO_ARGUMENT_FUNCTIONS.has(name) && recorded.argsB != null ? numberList(recorded.argsB).slice(0, count) : null;
    functions[name] = { count, args, argsB };
  }
  return {
    version: 1,
    profile: parsed.profile === "pixel" ? "pixel" : "archive",
    createdAt: typeof parsed.createdAt === "string" ? parsed.createdAt : "",
    checkOk: parsed.checkOk === true,
    checkErrors: Array.isArray(parsed.checkErrors) ? parsed.checkErrors.map((entry) => String(entry)) : [],
    nodeVersion: typeof parsed.nodeVersion === "string" ? parsed.nodeVersion : "",
    platform: typeof parsed.platform === "string" ? parsed.platform : "",
    arch: typeof parsed.arch === "string" ? parsed.arch : "",
    functions,
  };
}

// --- bench columns ---------------------------------------------------------

/**
 * Bench columns. The first ten are the instrumented native entry points; the
 * last three are the power-of-two helpers of plan §3. `floorLog2` counts every
 * recorded Math.log2 call - the caustic pixel profile's only power-of-two
 * logarithm site is the floor helper of the frame-null decimation step.
 * `ceilLog2` exists as a column for profiles that reach the aperture
 * power-of-two step; the caustic pixel profile has none, so it reports zero
 * there. `pow2` counts recorded Math.pow calls with base 2 and an integer
 * exponent; the remaining recorded pow calls stay on the fdlibm `pow` column.
 */
export const BENCH_COLUMNS = [
  "log",
  "exp",
  "sin",
  "cos",
  "atan",
  "atan2",
  "pow",
  "hypot",
  "sqrt",
  "floorLog2",
  "ceilLog2",
  "pow2",
] as const;

export type BenchColumn = (typeof BENCH_COLUMNS)[number];

const KERNEL_BY_NAME: Partial<Record<ArgumentFunctionName, MathSlot>> = {
  log: (x) => dmLog(x),
  exp: (x) => dmExp(x),
  sin: (x) => dmSin(x),
  cos: (x) => dmCos(x),
  atan: (x) => dmAtan(x),
  atan2: (first, second) => dmAtan2(first, second),
  pow: (first, second) => dmPow(first, second),
  hypot: (first, second) => dmHypot(first, second),
  sqrt: (x) => dmSqrt(x),
  log2: (x) => floorLog2(x),
};

function isPowerOfTwoSite(base: number, exponent: number): boolean {
  return base === 2 && Number.isInteger(exponent);
}

export type BenchOptions = {
  /** Cap on arguments per function used for timing; defaults to every recorded call. */
  maxArgs?: number;
  /** Warm-up batches before the timed batches. */
  warmupBatches?: number;
  /** Timed batches whose medians are reported. */
  batches?: number;
};

export type FunctionBenchResult = {
  name: BenchColumn;
  /** Calls in the capture used for the weighted projection. */
  callCount: number;
  /** Calls actually timed in this bench (may be capped by `maxArgs`). */
  sampledCalls: number;
  nativeNsPerCall: number;
  kernelNsPerCall: number;
  extraNsPerCall: number;
  projectedExtraMs: number;
};

export type BenchResult = {
  perFunction: Record<BenchColumn, FunctionBenchResult>;
  totalProjectedExtraMs: number;
};

type RecordedArgs = readonly number[] | Float64Array;

type BenchRowSpec = {
  name: BenchColumn;
  callCount: number;
  args: RecordedArgs;
  argsB: RecordedArgs | null;
  native: MathSlot;
  kernel: MathSlot;
};

function benchRowSpecs(capture: ArgumentCapture): Record<BenchColumn, BenchRowSpec> {
  const direct = (name: Exclude<ArgumentFunctionName, "log2">): BenchRowSpec => {
    const recorded = capture.functions[name];
    return {
      name,
      callCount: recorded.count,
      args: recorded.args,
      argsB: recorded.argsB,
      native: mathSlot(name),
      kernel: KERNEL_BY_NAME[name]!,
    };
  };

  // Math.pow calls split into general fdlibm-pow sites and power-of-two sites;
  // each recorded call is attributed to exactly one of the two columns.
  const powRecorded = capture.functions.pow;
  const powArgs: number[] = [];
  const powArgsB: number[] = [];
  const pow2Exponents: number[] = [];
  const powPaired = powRecorded.argsB !== null;
  for (let index = 0; index < powRecorded.count; index += 1) {
    const base = powRecorded.args[index] ?? 0;
    const exponent = powPaired ? (powRecorded.argsB as readonly number[])[index] ?? 0 : 0;
    if (powPaired && isPowerOfTwoSite(base, exponent)) {
      pow2Exponents.push(exponent);
    } else {
      powArgs.push(base);
      if (powPaired) powArgsB.push(exponent);
    }
  }

  const specs = {} as Record<BenchColumn, BenchRowSpec>;
  specs.log = direct("log");
  specs.exp = direct("exp");
  specs.sin = direct("sin");
  specs.cos = direct("cos");
  specs.atan = direct("atan");
  specs.atan2 = direct("atan2");
  specs.hypot = direct("hypot");
  specs.sqrt = direct("sqrt");
  specs.pow = {
    name: "pow",
    callCount: powArgs.length,
    args: powArgs,
    argsB: powPaired ? powArgsB : null,
    native: mathSlot("pow"),
    kernel: KERNEL_BY_NAME.pow!,
  };
  const log2Recorded = capture.functions.log2;
  specs.floorLog2 = {
    name: "floorLog2",
    callCount: log2Recorded.count,
    args: log2Recorded.args,
    argsB: null,
    native: (x) => Math.floor(Math.log2(x)),
    kernel: (x) => floorLog2(x),
  };
  // No captured ceil-log2 argument stream exists, so this column is zero on
  // profiles that do not reach aperture.ts's power-of-two step. The column
  // still carries the exact native expression the helper replaces, so a
  // future profile that records a ceil site can populate it without a schema
  // change.
  specs.ceilLog2 = {
    name: "ceilLog2",
    callCount: 0,
    args: [],
    argsB: null,
    native: (x) => Math.ceil(Math.log2(x)),
    kernel: (x) => ceilLog2(x),
  };
  specs.pow2 = {
    name: "pow2",
    callCount: pow2Exponents.length,
    args: pow2Exponents,
    argsB: null,
    native: (k) => Math.pow(2, k),
    kernel: (k) => pow2(k),
  };
  return specs;
}

/** Every timed result lands here so no batch can be optimised away. */
// eslint-disable-next-line prefer-const
let benchSink = 0;

function timeNsOverCalls(invoke: () => void, calls: number): number {
  const start = process.hrtime.bigint();
  invoke();
  return Number(process.hrtime.bigint() - start) / calls;
}

/**
 * Times the native entry point and the kernel entry point of every bench
 * column on exactly the recorded arguments: warm-up batches first, then timed
 * batches, reporting median ns/call for both, the extra ns/call and the
 * call-weighted projection `calls x extra` in ms per column.
 */
export function benchArguments(capture: ArgumentCapture, options: BenchOptions = {}): BenchResult {
  const warmupBatches = options.warmupBatches ?? 5;
  const batches = options.batches ?? 5;
  const maxArgs = options.maxArgs;
  const specs = benchRowSpecs(capture);
  const perFunction = {} as Record<BenchColumn, FunctionBenchResult>;
  let totalProjectedExtraMs = 0;

  for (const name of BENCH_COLUMNS) {
    const row = specs[name];
    const callCount = row.callCount;
    const limit = maxArgs === undefined ? callCount : Math.min(callCount, maxArgs);
    let nativeNsPerCall = 0;
    let kernelNsPerCall = 0;
    let extraNsPerCall = 0;
    let projectedExtraMs = 0;

    if (limit > 0) {
      const invoke = (fn: MathSlot): number => {
        let sum = 0;
        if (row.argsB !== null) {
          for (let index = 0; index < limit; index += 1) sum += fn(row.args[index]!, row.argsB[index]!);
        } else {
          for (let index = 0; index < limit; index += 1) sum += fn(row.args[index]!);
        }
        return sum;
      };

      for (let batch = 0; batch < warmupBatches; batch += 1) {
        benchSink += invoke(row.native);
        benchSink += invoke(row.kernel);
      }
      const nativeSamples: number[] = [];
      const kernelSamples: number[] = [];
      for (let batch = 0; batch < batches; batch += 1) {
        nativeSamples.push(timeNsOverCalls(() => {
          benchSink += invoke(row.native);
        }, limit));
        kernelSamples.push(timeNsOverCalls(() => {
          benchSink += invoke(row.kernel);
        }, limit));
      }
      nativeNsPerCall = median(nativeSamples);
      kernelNsPerCall = median(kernelSamples);
      extraNsPerCall = kernelNsPerCall - nativeNsPerCall;
      projectedExtraMs = (callCount * extraNsPerCall) / 1_000_000;
    }

    totalProjectedExtraMs += projectedExtraMs;
    perFunction[name] = {
      name,
      callCount,
      sampledCalls: limit,
      nativeNsPerCall,
      kernelNsPerCall,
      extraNsPerCall,
      projectedExtraMs,
    };
  }
  return { perFunction, totalProjectedExtraMs };
}

export type ColdCheckOptions = {
  /** Number of cold checks to run; defaults to 10. */
  runs?: number;
};

export type ColdCheckResult = {
  runMs: number[];
  runCount: number;
  medianMs: number;
  p95Ms: number;
};

/**
 * Real archive-profile cold-check baseline on this machine: at least `runs`
 * runs, each after `clearSourceRecoveryMemo()`, no instrumentation at all.
 * Reports median and p95 of the wall times. A failed check aborts the
 * measurement.
 */
export function measureColdChecks(options: ColdCheckOptions = {}): ColdCheckResult {
  const runCount = options.runs === undefined ? 10 : Math.max(1, options.runs);
  const sample = recoverySectionSample({ draws: "archived" });
  const runMs: number[] = [];
  for (let index = 0; index < runCount; index += 1) {
    clearSourceRecoveryMemo();
    const start = performance.now();
    const verification = verifySourceRecovery(sample.section, sample.measuredSource);
    const elapsed = performance.now() - start;
    if (!verification.ok) {
      throw new Error(`cold check ${index + 1} failed: ${verification.errors.join("; ")}`);
    }
    runMs.push(elapsed);
  }
  return { runMs, runCount, medianMs: median(runMs), p95Ms: percentile(runMs, 0.95) };
}

/**
 * Real pixel-profile baseline on this machine: at least `runs` uninstrumented
 * builds of the SAME pinned frame observation. Reports median and p95 of the
 * wall times. A build that never forms a noise model (e.g. the plane became
 * blocked) aborts the measurement instead of measuring the cheap skip path.
 */
export function measurePixelColdChecks(options: ColdCheckOptions = {}): ColdCheckResult {
  const runCount = options.runs === undefined ? 10 : Math.max(1, options.runs);
  const input = buildPixelProfileInput();
  const runMs: number[] = [];
  for (let index = 0; index < runCount; index += 1) {
    const start = performance.now();
    const observation = buildCausticFrameObservation(input);
    const elapsed = performance.now() - start;
    if (!observation.noise.available) {
      throw new Error(`pixel cold check ${index + 1} is not measurable: ${observation.planeReasons.join("; ")}`);
    }
    runMs.push(elapsed);
  }
  return { runMs, runCount, medianMs: median(runMs), p95Ms: percentile(runMs, 0.95) };
}

export type G0Verdict = {
  pass: boolean;
  projectedExtraMs: number;
  budgetMs: number;
  coldMedianMs: number;
  coldP95Ms: number;
};

/** The G0 rule: the weighted projection may not exceed 25 % of the cold median. */
export function computeG0Verdict(bench: BenchResult, cold: ColdCheckResult): G0Verdict {
  const projectedExtraMs = bench.totalProjectedExtraMs;
  const coldMedianMs = cold.medianMs;
  const budgetMs = coldMedianMs * 0.25;
  return {
    pass: projectedExtraMs <= budgetMs,
    projectedExtraMs,
    budgetMs,
    coldMedianMs,
    coldP95Ms: cold.p95Ms,
  };
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)]!;
}

function printNodeInfo(): void {
  console.log(`node ${process.version} ${process.platform} ${process.arch}`);
}

function printCaptureSummary(capture: ArgumentCapture, outputPath: string): void {
  console.log(`capture profile: ${capture.profile}`);
  if (capture.checkOk) console.log("capture: workload ok");
  else console.log(`capture: workload FAILED - ${capture.checkErrors.join("; ")}`);
  console.log("  counts:", ARGUMENT_FUNCTION_NAMES.map((name) => `${name}=${capture.functions[name].count}`).join(", "));
  console.log(`  capture written to ${outputPath}`);
}

function printCaptureOrigin(capture: ArgumentCapture): void {
  console.log(
    `capture profile ${capture.profile} created ${capture.createdAt} on node ${capture.nodeVersion} ${capture.platform} ${capture.arch}`,
  );
}

function printBenchTable(bench: BenchResult): void {
  console.log("function  calls      native ns/call  kernel ns/call  extra ns/call  projection ms");
  for (const name of BENCH_COLUMNS) {
    const row = bench.perFunction[name];
    console.log(
      `${name.padEnd(9)}  ${String(row.callCount).padStart(10)}  ${row.nativeNsPerCall.toFixed(2).padStart(15)}  ${row.kernelNsPerCall.toFixed(2).padStart(15)}  ${row.extraNsPerCall.toFixed(2).padStart(13)}  ${row.projectedExtraMs.toFixed(3).padStart(13)}`,
    );
  }
  console.log(`total weighted projection: ${bench.totalProjectedExtraMs.toFixed(3)} ms`);
}

function printColdChecks(cold: ColdCheckResult): void {
  console.log(
    `cold checks: ${cold.runCount} runs, median ${cold.medianMs.toFixed(3)} ms, p95 ${cold.p95Ms.toFixed(3)} ms`,
  );
  console.log(`  runs [ms]: ${cold.runMs.map((ms) => ms.toFixed(1)).join(", ")}`);
}

function printVerdict(verdict: G0Verdict, profile: CaptureProfile): void {
  console.log(
    `G0 (${profile}) projection ${verdict.projectedExtraMs.toFixed(3)} ms vs budget ${verdict.budgetMs.toFixed(3)} ms ` +
      `(25 % of cold median ${verdict.coldMedianMs.toFixed(3)} ms, p95 ${verdict.coldP95Ms.toFixed(3)} ms)`,
  );
  console.log(verdict.pass ? `G0 (${profile}) PASS` : `G0 (${profile}) FAIL`);
}

function printUsage(): void {
  console.log("usage: node scripts/measure-engine-replay.ts <capture [file] | bench <file> | report [file]>");
}

async function main(argv: string[]): Promise<number> {
  const command = argv[0] ?? "";
  if (command === "capture") {
    printNodeInfo();
    console.log("profile: archive");
    const outputPath = argv[1] ?? defaultCapturePath();
    const capture = captureArguments({ outputPath });
    printCaptureSummary(capture, outputPath);
    return capture.checkOk ? 0 : 1;
  }
  if (command === "bench") {
    printNodeInfo();
    const captureFile = argv[1];
    if (captureFile === undefined) {
      printUsage();
      return 2;
    }
    const capture = readCaptureFile(captureFile);
    printCaptureOrigin(capture);
    printBenchTable(benchArguments(capture));
    return 0;
  }
  if (command === "report") {
    printNodeInfo();
    const outputPath = argv[1] ?? defaultCapturePath();

    console.log("profile: archive");
    const archiveCapture = captureArguments({ profile: "archive", outputPath });
    printCaptureSummary(archiveCapture, outputPath);
    if (!archiveCapture.checkOk) return 1;
    const archiveBench = benchArguments(archiveCapture);
    printBenchTable(archiveBench);
    const archiveCold = measureColdChecks();
    printColdChecks(archiveCold);
    const archiveVerdict = computeG0Verdict(archiveBench, archiveCold);
    printVerdict(archiveVerdict, "archive");

    console.log("profile: pixel");
    const pixelOutputPath = pixelProfileCapturePath(outputPath);
    const pixelCapture = captureArguments({ profile: "pixel", outputPath: pixelOutputPath });
    printCaptureSummary(pixelCapture, pixelOutputPath);
    if (!pixelCapture.checkOk) return 1;
    const pixelBench = benchArguments(pixelCapture);
    printBenchTable(pixelBench);
    const pixelCold = measurePixelColdChecks();
    printColdChecks(pixelCold);
    const pixelVerdict = computeG0Verdict(pixelBench, pixelCold);
    printVerdict(pixelVerdict, "pixel");
    return archiveVerdict.pass && pixelVerdict.pass ? 0 : 1;
  }
  printUsage();
  return 2;
}

function isMainModule(): boolean {
  const scriptArgument = process.argv[1];
  if (scriptArgument === undefined) return false;
  try {
    return resolve(scriptArgument).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase();
  } catch {
    return false;
  }
}

if (isMainModule()) {
  main(process.argv.slice(2)).then(
    (code) => {
      if (code !== 0) process.exitCode = code;
    },
    (error: unknown) => {
      console.error("measure-engine-replay failed:", error);
      process.exitCode = 1;
    },
  );
}

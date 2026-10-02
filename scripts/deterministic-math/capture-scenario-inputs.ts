/**
 * Deterministic-math scenario input capture for stage 5d (plan §4 Q2).
 *
 * Registers scripts/deterministic-math/scenario-capture-loader.mjs BEFORE any
 * module under packages/ is loaded, then runs the three productive acceptance
 * scenarios with the recording kernel barrel in place:
 *
 *   1. archive-profile:      one cold source-recovery check of the archived
 *                            example section (content memo cleared first; the
 *                            verification must succeed);
 *   2. pixel-profile:        one caustic frame observation on the pinned
 *                            256x256 Gaussian beam frame;
 *   3. engine-replay-cases:  every boundary-A and boundary-B record of
 *                            tests/engine-replay/cases.ts via buildRecords().
 *
 * Afterwards the recorded argument streams are deduplicated per function,
 * sorted by ascending unsigned float64 bit pattern (binary pairs by first,
 * then second argument) and written together with the corresponding real
 * kernel results:
 *
 *   <outDir>/<fn>.in.bin   little-endian input bits: 8 bytes per unary entry,
 *                          16 bytes per binary entry (first, then second arg)
 *   <outDir>/<fn>.out.bin  little-endian result bits, 8 bytes per entry
 *   <outDir>/manifest.json { version, node, scenarios, functions }
 *
 * Functions without recorded calls still get (empty) files so the MPFR side
 * can rely on a fixed file set. Usage:
 *
 *   node scripts/deterministic-math/capture-scenario-inputs.ts <outDir>
 */

import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { register } from "node:module";
import { join, resolve } from "node:path";
import process from "node:process";

declare global {
  // Filled by scripts/deterministic-math/scenario-capture-loader.mjs while the
  // scenarios run; the capture script owns and clears this store.
  // eslint-disable-next-line no-var
  var __DMATH_SCENARIO_CAPTURE__: Record<string, number[]> | undefined;
}

/** Corpus columns: the scenario-reachable kernel entry points, in table order. */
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

type CorpusColumn = (typeof CORPUS_COLUMNS)[number];

/** The pinned pixel profile, same scene as the measurement harness. */
const PIXEL_PROFILE_SIZE = 256;
const PIXEL_PROFILE_SIGMA_PX = 28;
const PIXEL_PROFILE_AMPLITUDE = 1000;
const PIXEL_PROFILE_SEED = 0x0caf00b1;
const PIXEL_PROFILE_ROI_SIGMAS = 4.5;

// Shared views recycle one backing buffer instead of allocating a fresh
// DataView + ArrayBuffer for every recorded/emitted value. The corpus
// contains tens of millions of entries, so this matters a lot.
const BITS_VIEW_F64 = new Float64Array(1);
const BITS_VIEW_U64 = new BigUint64Array(BITS_VIEW_F64.buffer);

/** Unsigned float64 bit pattern of `value`. */
function bitsOf(value: number): bigint {
  BITS_VIEW_F64[0] = value;
  return BITS_VIEW_U64[0]!;
}

/** float64 reconstructed from an unsigned bit pattern. */
function numberFromBits(bits: bigint): number {
  BITS_VIEW_U64[0] = bits;
  return BITS_VIEW_F64[0]!;
}

function sha256Of(buffer: Uint8Array): string {
  return createHash("sha256").update(buffer).digest("hex");
}

/** Little-endian encoding of unsigned 64-bit values, 8 bytes each. */
function encodeU64(values: ArrayLike<bigint>): Buffer {
  const buffer = Buffer.allocUnsafe(values.length * 8);
  for (let index = 0; index < values.length; index += 1) {
    buffer.writeBigUInt64LE(values[index]!, index * 8);
  }
  return buffer;
}

/**
 * Densifies the flat per-function argument stream into strictly ascending,
 * duplicate-free bit patterns. Scalars go through the native typed-array
 * numeric sort plus an in-place dedupe; pairs are packed into one 128-bit
 * BigInt key whose numeric order equals the tuple lexicographic order. Both
 * avoid the per-entry string keys, tuple arrays and JavaScript-comparator
 * sorts that made multi-million-call streams exceed the run timeout.
 */
const MASK64 = (1n << 64n) - 1n;

function uniqueSortedUnary(flat: number[]): BigUint64Array {
  const bits = new BigUint64Array(flat.length);
  for (let index = 0; index < flat.length; index += 1) bits[index] = bitsOf(flat[index]!);
  bits.sort();
  let unique = 0;
  let previous: bigint | null = null;
  for (let index = 0; index < bits.length; index += 1) {
    const current = bits[index]!;
    if (current !== previous) {
      bits[unique] = current;
      unique += 1;
      previous = current;
    }
  }
  return bits.subarray(0, unique);
}

function uniqueSortedBinary(flat: number[]): bigint[] {
  const keys: bigint[] = new Array(flat.length / 2);
  for (let index = 0; index < flat.length; index += 2) {
    keys[index / 2] = (bitsOf(flat[index]!) << 64n) | bitsOf(flat[index + 1]!);
  }
  keys.sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));
  let unique = 0;
  let previous: bigint | null = null;
  for (let index = 0; index < keys.length; index += 1) {
    const current = keys[index]!;
    if (current !== previous) {
      keys[unique] = current;
      unique += 1;
      previous = current;
    }
  }
  keys.length = unique;
  return keys;
}

async function main(): Promise<void> {
  const outArg = process.argv[2];
  if (outArg === undefined) {
    console.error("usage: node scripts/deterministic-math/capture-scenario-inputs.ts <outDir>");
    process.exitCode = 2;
    return;
  }
  const outDir = resolve(outArg);

  // The loader hook must be registered before any module under packages/ is
  // loaded, otherwise some kernel consumers would link against the unwrapped
  // barrel and their calls could not be recorded.
  await register("./scenario-capture-loader.mjs", import.meta.url);
  globalThis.__DMATH_SCENARIO_CAPTURE__ = {};

  const { recoverySectionSample } = await import(
    new URL("../../tests/unit/recovery-section-fixture.ts", import.meta.url).href
  );
  const { clearSourceRecoveryMemo, verifySourceRecovery } = await import(
    new URL("../../packages/caustic/src/recovery-project.ts", import.meta.url).href
  );
  const { buildCausticFrameObservation } = await import(
    new URL("../../packages/image/src/caustic.ts", import.meta.url).href
  );
  const { mulberry32, uniformOpen01 } = await import(
    new URL("../../packages/core/src/prng.ts", import.meta.url).href
  );
  const { buildRecords } = await import(new URL("../../tests/engine-replay/cases.ts", import.meta.url).href);
  // The REAL kernel for output computation: the `?real` query bypasses the
  // recorder barrel, so these calls do not change the recorded input streams.
  const realKernelImport = await import(
    new URL("../../packages/core/src/deterministic-math/index.ts?real", import.meta.url).href
  );
  const realKernel = realKernelImport as unknown as Record<string, (first: number, second?: number) => number>;

  type ObservationInput = Parameters<typeof buildCausticFrameObservation>[0];

  // The same mulberry32 + Box-Muller stream and scene as the measurement
  // harness builds (outside the kernel wrappers, like the harness does).
  function makeProfileGaussStream(seed: number): () => number {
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

  function buildPixelProfileInput(): ObservationInput {
    const size = PIXEL_PROFILE_SIZE;
    const centre = (size - 1) / 2;
    const sigma = PIXEL_PROFILE_SIGMA_PX;
    const amplitude = PIXEL_PROFILE_AMPLITUDE;
    const sigmaB = amplitude / 50; // SNR 50
    const gauss = makeProfileGaussStream(PIXEL_PROFILE_SEED);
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

  // --- scenario 1: archive profile ----------------------------------------
  {
    const sample = recoverySectionSample({ draws: "archived" });
    clearSourceRecoveryMemo();
    const verification = verifySourceRecovery(sample.section, sample.measuredSource);
    if (!verification.ok) {
      throw new Error(`archive profile check failed: ${verification.errors.join("; ")}`);
    }
  }

  // --- scenario 2: pixel profile -------------------------------------------
  {
    const observation = buildCausticFrameObservation(buildPixelProfileInput());
    if (!observation.noise.available) {
      throw new Error(`pixel profile stayed unmeasurable: ${observation.planeReasons.join(", ")}`);
    }
  }

  // --- scenario 3: every engine-replay case ---------------------------------
  buildRecords();

  // --- corpus output --------------------------------------------------------
  mkdirSync(outDir, { recursive: true });
  const store = globalThis.__DMATH_SCENARIO_CAPTURE__ ?? {};
  const manifestFunctions: Record<string, { calls: number; unique: number; inSha256: string; outSha256: string }> = {};
  let totalCalls = 0;
  let totalUnique = 0;

  for (const column of CORPUS_COLUMNS) {
    const { name, arity } = column;
    const flat = store[name] ?? [];
    if (flat.length % arity !== 0) {
      throw new Error(`${name}: captured ${flat.length} values, which is not divisible by arity ${arity}`);
    }
    const calls = flat.length / arity;

    let unique: number;
    let inBuffer: Buffer;
    let outBuffer: Buffer;

    if (arity === 1) {
      const uniqueBits = uniqueSortedUnary(flat);
      // Release the raw captured stream before the real-kernel output pass:
      // the large unary columns hold millions of numbers each and the corpus
      // is emitted one function at a time.
      delete store[name];
      unique = uniqueBits.length;
      const outBits = new BigUint64Array(unique);
      for (let index = 0; index < unique; index += 1) {
        outBits[index] = bitsOf(realKernel[name]!(numberFromBits(uniqueBits[index]!)));
      }
      inBuffer = encodeU64([...uniqueBits]);
      outBuffer = encodeU64([...outBits]);
    } else {
      const keys = uniqueSortedBinary(flat);
      delete store[name];
      unique = keys.length;
      const inBits = new BigUint64Array(unique * 2);
      const outBits = new BigUint64Array(unique);
      for (let index = 0; index < unique; index += 1) {
        const packed = keys[index]!;
        const firstBits = packed >> 64n;
        const secondBits = packed & MASK64;
        inBits[index * 2] = firstBits;
        inBits[index * 2 + 1] = secondBits;
        outBits[index] = bitsOf(realKernel[name]!(numberFromBits(firstBits), numberFromBits(secondBits)));
      }
      inBuffer = encodeU64([...inBits]);
      outBuffer = encodeU64([...outBits]);
    }

    writeFileSync(join(outDir, `${name}.in.bin`), inBuffer);
    writeFileSync(join(outDir, `${name}.out.bin`), outBuffer);
    manifestFunctions[name] = {
      calls,
      unique,
      inSha256: sha256Of(inBuffer),
      outSha256: sha256Of(outBuffer),
    };
    totalCalls += calls;
    totalUnique += unique;
    console.log(`${name}: ${calls} calls, ${unique} unique inputs -> ${name}.in.bin`);
  }

  if (totalCalls === 0) {
    throw new Error("no kernel calls were recorded; the capture loader did not wrap the productive barrel");
  }

  const manifest = {
    version: 1,
    node: process.version,
    scenarios: ["archive-profile", "pixel-profile", "engine-replay-cases"],
    functions: manifestFunctions,
  };
  writeFileSync(join(outDir, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(
    `capture complete: ${totalCalls} calls, ${totalUnique} unique inputs across ${CORPUS_COLUMNS.length} functions`,
  );
  console.log(`manifest written to ${join(outDir, "manifest.json")}`);
}

try {
  await main();
} catch (error) {
  console.error("capture-scenario-inputs failed:", error);
  process.exitCode = 1;
}

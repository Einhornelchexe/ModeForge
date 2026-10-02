/**
 * Measurement of the coupling gate's false-alarm rate on the real product path.
 *
 * Every campaign is one uncoupled realisation of the C1 scene of the browser
 * suite (tests/e2e/fixtures/generate-fixtures.mjs): 12 z planes x 6 distinct
 * exposures, 256 x 256 uint16, a flat pedestal of 100 counts, read noise of 4
 * counts, a round axis-aligned beam. The pages come from the SAME synthesis
 * module the fixture generator uses (tests/e2e/fixtures/caustic-stack.mjs), so
 * a campaign here is the file the browser test uploads, up to its noise seed.
 *
 * Product path, in the order the web fit job runs it:
 *
 *   1. buildCausticFrameObservation per frame with the settings the interface
 *      uses for this stack (see OBSERVE_SETTINGS below),
 *   2. the campaign fit through runHeadlessJob({ kind: "caustic-fit" }) - the
 *      call of the worker's executeCausticFit - with the input the interface
 *      sends, minus `ensembleDraws` (no measured ensemble is built),
 *   3. buildRecoveryModelEvidence with the preserved fit order and the nominal
 *      groups the fit returned,
 *   4. assessRecoveryAxisModel with the axes declared "lab-decoupled".
 *
 * No cross moment is ever inserted by hand: the gate sees what the observation
 * of the noisy pixels produced.
 *
 * The TIFF container is skipped: the decoder returns the uint16 samples of the
 * file unchanged, and the synthesis module writes exactly those samples (the
 * same `toUint16Count` the TIFF writer uses), so the decoded frame is built
 * directly from them with the fields the decoder sets. The container's only
 * other influence on the observation, the PNG colour-chunk scan of the
 * radiometry statement, finds no chunk in a TIFF and is fed an empty buffer.
 *
 * Seed protocol: campaign i has the noise seed
 * (0x5c0c1 + imul(i, 0x9e3779b1)) >>> 0. Indices 0..999 serve diagnosis and
 * rule design; 1000..1999 stay untouched until the code is frozen. A seed is
 * never replaced or skipped because of its result.
 *
 *   node scripts/measure-recovery-coupling-null.ts --from 0 --to 31 --out run.jsonl [--workers n]
 *   node scripts/measure-recovery-coupling-null.ts --summary run.jsonl [--range 3000-3999]...
 *   node scripts/measure-recovery-coupling-null.ts --from 0 --to 31 --out run.jsonl --rho 0.02   (power control)
 *
 * `--to` is inclusive. A run resumes: indices already present in the out file
 * are skipped. The records are a function of the index alone (no timing, no
 * worker identity), and they are written in ascending index order.
 */

import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { cpus } from "node:os";
import { join, resolve } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";
import { dmath } from "../packages/core/src/index.ts";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import {
  CAUSTIC_C1_SYNTHESIS,
  CAUSTIC_STACK_HEIGHT,
  CAUSTIC_STACK_WIDTH,
  pageToUint16,
  synthesizeCausticStack,
} from "../tests/e2e/fixtures/caustic-stack.mjs";

// ---------------------------------------------------------------------------
// Protocol constants
// ---------------------------------------------------------------------------

export const MASTER_SEED = 0x5c0c1;
export const SEED_STRIDE = 0x9e3779b1;
export const HOLD_OUT_START = 1000;

/** JSON codec for gate inputs; finite doubles round-trip exactly through JSON. */
export function encodeGateInput(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) => {
    if (typeof item === "number") {
      if (Number.isNaN(item)) return { $num: "NaN" };
      if (item === Infinity) return { $num: "Infinity" };
      if (item === -Infinity) return { $num: "-Infinity" };
      if (Object.is(item, -0)) return { $num: "-0" };
    }
    if (item instanceof Float64Array || item instanceof Float32Array || item instanceof Int32Array || item instanceof Uint16Array || item instanceof Uint8Array) {
      return { $typed: item.constructor.name, values: Array.from(item) };
    }
    return item;
  });
}

export function decodeGateInput(text: string): unknown {
  return JSON.parse(text, (_key, item: unknown) => {
    if (item !== null && typeof item === "object" && "$num" in item) {
      const value = (item as { $num: string }).$num;
      if (value === "NaN") return Number.NaN;
      if (value === "Infinity") return Infinity;
      if (value === "-Infinity") return -Infinity;
      if (value === "-0") return -0;
    }
    if (item !== null && typeof item === "object" && "$typed" in item && "values" in item) {
      const values = (item as { values: number[] }).values;
      switch ((item as { $typed: string }).$typed) {
        case "Float64Array": return new Float64Array(values);
        case "Float32Array": return new Float32Array(values);
        case "Int32Array": return new Int32Array(values);
        case "Uint16Array": return new Uint16Array(values);
        case "Uint8Array": return new Uint8Array(values);
      }
    }
    return item;
  });
}

/** Noise seed of campaign `index`. */
export function campaignSeed(index: number): number {
  return (MASTER_SEED + Math.imul(index, SEED_STRIDE)) >>> 0;
}

/** The settings the interface sends for this stack (apps/web/src/main.ts, observeCausticCampaign). */
export const OBSERVE_SETTINGS = Object.freeze({
  calibration: { pixelPitchUmX: 3.45, pixelPitchUmY: 3.45 },
  // The mapping is confirmed, as the browser test does before it observes.
  mapping: { swapXY: false, flipX: false, flipY: false, offsetXmm: 0, offsetYmm: 0, confirmed: true },
  // The three capture statements the browser test ticks.
  radiometry: { cameraLutKnown: true, detectorLinearityConfirmed: true, flatFieldStatus: "verified-negligible" as const },
  background: { method: "auto" as const },
  roi: "auto" as const,
  wavelengthUm: 1.064,
});

/**
 * The name and byte size of the C1 fixture file. The interface derives the
 * source id and the frame ids (`<source id>:<ifd>`) from them; the size is
 * that of the file written by generate-fixtures.mjs.
 */
const C1_FILE_NAME = "caustic_campaign_stack_c1.tif";
const C1_FILE_BYTES = 9456573;
const SOURCE_FILE_ID = `${C1_FILE_NAME}:${C1_FILE_BYTES}:0`;

// ---------------------------------------------------------------------------
// Record
// ---------------------------------------------------------------------------

export type GateStatus = "coupled" | "compatible-assumption" | "undetermined";
/** `not-reached`: an earlier step stopped the run; `gate-error`: the gate itself threw. */
export type RecordStatus = GateStatus | "not-reached" | "gate-error";
export type PipelineStage = "observe" | "fit" | "evidence" | "gate";

type StatusCounts = { usable: number; review: number; blocked: number };

/**
 * Size of a synthesized campaign. The defaults are the C1 scene and are the
 * only configuration a measurement may use: the CLI does not expose a smaller
 * one, every record carries the configuration it was made with, and the
 * summary flags any record that is not the default. A smaller frame or fewer
 * repeats exist for tests of this tooling only (`RunOptions.campaign`,
 * `measureCampaign` third argument); the 12 planes are fixed. Keep
 * `repeats` at 6 or more, otherwise the gate is not reached.
 */
export type CampaignConfig = {
  width: number;
  height: number;
  repeats: number;
  /**
   * Power control (I-69, Sol 6.1): correlation of the beam profile, which injects
   * a known cross moment through the pixels. Absent in the default; a record of
   * a run with rho other than 0 carries it, so such runs never mix with others.
   */
  rho?: number;
};
export const DEFAULT_CAMPAIGN_CONFIG: Readonly<CampaignConfig> = Object.freeze({
  width: CAUSTIC_STACK_WIDTH,
  height: CAUSTIC_STACK_HEIGHT,
  repeats: CAUSTIC_C1_SYNTHESIS.repeats,
});

export function isDefaultConfig(config: CampaignConfig | undefined): boolean {
  return (
    config !== undefined &&
    config.width === DEFAULT_CAMPAIGN_CONFIG.width &&
    config.height === DEFAULT_CAMPAIGN_CONFIG.height &&
    config.repeats === DEFAULT_CAMPAIGN_CONFIG.repeats &&
    (config.rho === undefined || config.rho === 0)
  );
}

export type CampaignRecord = {
  index: number;
  /** The campaign size; anything but the C1 default is a tooling test, not a measurement. */
  config: CampaignConfig;
  seed: number;
  /** SHA-256 over the little-endian uint16 samples of all pages, in writing order. */
  inputDigest: string;
  frames: number;
  frameStatus: StatusCounts;
  groupStatus: StatusCounts;
  /** Plane groups the gate can evaluate: nominal groups that are not blocked. */
  evaluableGroups: number;
  fitPlaneStatus: string | null;
  evidenceReasons: string[];
  status: RecordStatus;
  reasons: string[];
  evidenceDigest: string | null;
  /** The stage that stopped the run (null: the gate returned a verdict). */
  stoppedAt: PipelineStage | null;
  stopDetail: string | null;
  /** True when an earlier step stopped the run or left a plane group blocked. */
  blockedEarlier: boolean;
};

// ---------------------------------------------------------------------------
// One campaign
// ---------------------------------------------------------------------------

type ProductApi = typeof import("../packages/api/src/index.ts");
type CausticApi = typeof import("../packages/caustic/src/index.ts");
let loaded: Promise<{ api: ProductApi; caustic: CausticApi }> | null = null;

// Loaded on first use: a caller that only summarises pays nothing for the physics.
function loadProduct(): Promise<{ api: ProductApi; caustic: CausticApi }> {
  loaded ??= Promise.all([
    import("../packages/api/src/index.ts"),
    import("../packages/caustic/src/index.ts"),
  ]).then(([api, caustic]) => ({ api, caustic }));
  return loaded;
}

/** SHA-256 over the little-endian uint16 samples of the pages, in writing order. */
export function digestPages(pages: readonly Uint16Array[]): string {
  const hash = createHash("sha256");
  for (const samples of pages) {
    const bytes = Buffer.alloc(samples.length * 2);
    for (let i = 0; i < samples.length; i += 1) bytes.writeUInt16LE(samples[i], i * 2);
    hash.update(bytes);
  }
  return hash.digest("hex");
}

/** The frame the decoder returns for one page of the C1 file (uint16, grayscale TIFF). */
export function decodedC1Frame(
  samples: Uint16Array,
  pageIndex: number,
  pageCount: number,
  width: number = CAUSTIC_STACK_WIDTH,
  height: number = CAUSTIC_STACK_HEIGHT,
) {
  return {
    width,
    height,
    dtype: "uint16" as const,
    pixels: samples,
    sourceFormat: "tiff" as const,
    pageCount,
    pageIndex,
    channelCount: 1,
    falseColorRisk: false,
  };
}

/** The C1 pages of campaign `index`, as the uint16 samples the decoder returns. */
export function synthesizeCampaignPixels(index: number, config: CampaignConfig = DEFAULT_CAMPAIGN_CONFIG): {
  zMm: number[];
  pages: Uint16Array[];
  inputDigest: string;
} {
  const stack = synthesizeCausticStack({
    ...CAUSTIC_C1_SYNTHESIS,
    repeats: config.repeats,
    width: config.width,
    height: config.height,
    noiseSeed: campaignSeed(index),
    rho: config.rho ?? 0,
    exp: dmath.exp,
  });
  const pages = stack.pages.map((page) => pageToUint16(page, stack.width, stack.height));
  return { zMm: stack.zMm, pages, inputDigest: digestPages(pages) };
}

/** The configuration as a record carries it: `rho` appears only when it is not 0. */
function recordConfigOf(config: CampaignConfig): CampaignConfig {
  return {
    width: config.width,
    height: config.height,
    repeats: config.repeats,
    ...(config.rho !== undefined && config.rho !== 0 ? { rho: config.rho } : {}),
  };
}

function emptyCounts(): StatusCounts {
  return { usable: 0, review: 0, blocked: 0 };
}

function messageOf(error: unknown): string {
  return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
}

/**
 * Run campaign `index` through the product path and report what the gate said.
 * A failure of any step is a record, never an exception: the seed is kept.
 */
export async function measureCampaign(
  index: number,
  /** Optional sink for the wall time of each step in milliseconds (never part of the record). */
  stageMs?: Record<string, number>,
  /** Test-only campaign size; the default is the C1 scene. See `CampaignConfig`. */
  config: CampaignConfig = DEFAULT_CAMPAIGN_CONFIG,
  /** Optional directory for the gate inputs (see replayGateDumps); never changes the record. */
  dumpDir?: string,
): Promise<CampaignRecord> {
  const { api, caustic } = await loadProduct();
  let lap = Date.now();
  const mark = (name: string): void => {
    const now = Date.now();
    if (stageMs !== undefined) stageMs[name] = now - lap;
    lap = now;
  };
  const seed = campaignSeed(index);
  const { zMm, pages, inputDigest } = synthesizeCampaignPixels(index, config);
  const repeats = config.repeats;
  mark("synthesis");

  const record: CampaignRecord = {
    index,
    config: recordConfigOf(config),
    seed,
    inputDigest,
    frames: pages.length,
    frameStatus: emptyCounts(),
    groupStatus: emptyCounts(),
    evaluableGroups: 0,
    fitPlaneStatus: null,
    evidenceReasons: [],
    status: "not-reached",
    reasons: [],
    evidenceDigest: null,
    stoppedAt: null,
    stopDetail: null,
    blockedEarlier: false,
  };
  const stop = (stage: PipelineStage, detail: string): CampaignRecord => {
    record.stoppedAt = stage;
    record.stopDetail = detail;
    record.blockedEarlier = true;
    return record;
  };

  // 1. Observations. The row table is what the interface builds from the OME
  //    plane list: z as the text of the parsed micrometre position, group
  //    `z<zIndex>`, frame id `<source id>:<ifd>`.
  const observations: import("../packages/api/src/index.ts").CausticFrameObservation[] = [];
  const rowZ: number[] = [];
  const rowGroup: string[] = [];
  try {
    for (let ifd = 0; ifd < pages.length; ifd += 1) {
      const zIndex = Math.floor(ifd / repeats);
      const zRow = Number(String(Number(String(zMm[zIndex] * 1000)) / 1000));
      rowZ.push(zRow);
      rowGroup.push(`z${zIndex}`);
      const decoded = decodedC1Frame(pages[ifd], ifd, pages.length, config.width, config.height);
      const radiometry = api.resolveRadiometryDescriptor(
        api.containerRadiometryDescriptor(
          {
            dtype: decoded.dtype,
            sourceFormat: decoded.sourceFormat,
            channel: undefined,
            channelCount: decoded.channelCount,
            falseColorRisk: decoded.falseColorRisk,
          },
          api.scanPngColorChunks(new Uint8Array(0)),
        ),
        OBSERVE_SETTINGS.radiometry,
      );
      const observation = api.buildCausticFrameObservation({
        decoded,
        frameId: `${SOURCE_FILE_ID}:${ifd}`,
        zMm: zRow,
        sourceFileId: SOURCE_FILE_ID,
        pageIndex: ifd,
        calibration: OBSERVE_SETTINGS.calibration,
        mapping: OBSERVE_SETTINGS.mapping,
        radiometry: radiometry.descriptor,
        radiometryConflict: radiometry.conflict,
        background: OBSERVE_SETTINGS.background,
        roi: OBSERVE_SETTINGS.roi,
      });
      observations.push(observation);
      record.frameStatus[observation.planeStatus] += 1;
    }
  } catch (error) {
    return stop("observe", messageOf(error));
  }

  mark("observe");
  // 2. The fit job, with the input the interface sends (without ensembleDraws).
  //    Groups are the drafts of groupRowsForAggregation: sorted by z, frames in
  //    row order, equal weighting.
  const groupIds = [...new Set(rowGroup)];
  const input: import("../packages/api/src/index.ts").CausticCampaignInput = {
    schemaVersion: "1",
    wavelengthUm: OBSERVE_SETTINGS.wavelengthUm,
    zRefMm: rowZ[rowZ.length - 1],
    groups: groupIds.map((groupId) => {
      const rows = rowGroup.flatMap((id, row) => (id === groupId ? [row] : []));
      return {
        groupId,
        zMm: rowZ[rows[0]],
        frames: rows.map((row) => observations[row]),
        weighting: "equal" as const,
      };
    }),
    source: "intrinsic",
    fitWeighting: "ols",
    calibration: {
      pitchX: { kind: "fixed" },
      pitchY: { kind: "fixed" },
      wavelength: { kind: "fixed" },
      zOrigin: { kind: "fixed" },
      zScale: { kind: "fixed" },
      prng: { name: "mulberry32-v1", seed: 1 },
    },
  };
  let fit: import("../packages/api/src/index.ts").CausticFitJobResult;
  try {
    const run = api.runHeadlessJob({ kind: "caustic-fit", input });
    if (!run.ok) return stop("fit", run.errors.join("; "));
    if (run.value.kind !== "caustic-fit") return stop("fit", "unexpected headless job result kind");
    fit = run.value.result;
  } catch (error) {
    return stop("fit", messageOf(error));
  }
  record.fitPlaneStatus = fit.campaignPlaneStatus;
  for (const group of fit.groups) record.groupStatus[group.planeStatus] += 1;
  record.evaluableGroups = fit.groups.filter((group) => group.planeStatus !== "blocked").length;
  if (record.groupStatus.blocked > 0) record.blockedEarlier = true;

  mark("fit");
  // 3. The model evidence from the preserved fit order.
  let evidence: import("../packages/caustic/src/recovery-contracts.ts").SourceRecoveryModelEvidence;
  try {
    const built = api.buildRecoveryModelEvidence({ fit, nominalGroups: fit.groups, fitInput: input });
    if (!built.ok) return stop("evidence", built.errors.map((error) => `${error.code} at ${error.path}`).join("; "));
    evidence = built.evidence;
    record.evidenceReasons = [...built.reasons];
  } catch (error) {
    return stop("evidence", messageOf(error));
  }

  mark("evidence");
  // 4. The gate. Preserve the exact arguments before the gate can mutate or reject them.
  if (dumpDir !== undefined) {
    mkdirSync(dumpDir, { recursive: true });
    writeFileSync(
      join(dumpDir, `${index}.json.gz`),
      gzipSync(Buffer.from(encodeGateInput({ index, fit, evidence, axesDeclared: "lab-decoupled" }))),
    );
  }
  try {
    const verdict = caustic.assessRecoveryAxisModel({ fit, evidence, axesDeclared: "lab-decoupled" });
    record.status = verdict.status;
    record.reasons = [...verdict.reasons];
    record.evidenceDigest = verdict.evidenceDigest;
  } catch (error) {
    record.status = "gate-error";
    record.stoppedAt = "gate";
    record.stopDetail = messageOf(error);
    record.blockedEarlier = true;
  }
  mark("gate");
  return record;
}

// ---------------------------------------------------------------------------
// Run: worker pool, resumable file, index-ordered output
// ---------------------------------------------------------------------------

export type RunOptions = {
  from: number;
  /** Inclusive. */
  to: number;
  out: string;
  workers: number;
  /** Optional directory for the gate inputs of every campaign that reaches the gate. */
  dumpDir?: string;
  /** Test-only campaign size (see `CampaignConfig`); omitted, the C1 scene is measured. */
  campaign?: CampaignConfig;
  /** Progress lines (index and wall time of the campaign); default is silent. */
  log?: (line: string) => void;
};

export type ReplaySummary = {
  counts: Record<GateStatus | "gate-error", number>;
  total: number;
  coupled: { successes: number; trials: number; rate: number; low: number; high: number };
  matching: number | null;
  mismatches: number[];
};

/** Replay saved gate inputs in campaign-index order using the current gate implementation. */
export async function replayGateDumps(dir: string, options?: { checkAgainst?: string }): Promise<ReplaySummary> {
  const { caustic } = await loadProduct();
  const files = readdirSync(dir).flatMap((name) => {
    const match = /^(\d+)\.json\.gz$/.exec(name);
    return match === null ? [] : [{ index: Number(match[1]), name }];
  }).sort((a, b) => a.index - b.index);
  const counts: ReplaySummary["counts"] = { coupled: 0, "compatible-assumption": 0, undetermined: 0, "gate-error": 0 };
  const results = new Map<number, { status: string; reasons: string[]; evidenceDigest: string | null }>();
  for (const file of files) {
    const input = decodeGateInput(gunzipSync(readFileSync(join(dir, file.name))).toString("utf8")) as {
      index: number; fit: never; evidence: never; axesDeclared: "lab-decoupled";
    };
    try {
      const verdict = caustic.assessRecoveryAxisModel({ fit: input.fit, evidence: input.evidence, axesDeclared: input.axesDeclared });
      counts[verdict.status] += 1;
      results.set(file.index, { status: verdict.status, reasons: [...verdict.reasons], evidenceDigest: verdict.evidenceDigest });
    } catch {
      counts["gate-error"] += 1;
      results.set(file.index, { status: "gate-error", reasons: [], evidenceDigest: null });
    }
  }
  const evaluable = counts.coupled + counts["compatible-assumption"];
  const interval = wilsonInterval(counts.coupled, evaluable);
  const mismatches: number[] = [];
  let matching: number | null = null;
  if (options?.checkAgainst !== undefined) {
    const records = readRecords(options.checkAgainst).records;
    const indices = new Set<number>(results.keys());
    for (const [index, record] of records) {
      if (record.status === "coupled" || record.status === "compatible-assumption" || record.status === "undetermined" || record.status === "gate-error") indices.add(index);
    }
    for (const index of [...indices].sort((a, b) => a - b)) {
      const replay = results.get(index);
      const record = records.get(index);
      if (replay === undefined || record === undefined || replay.status !== record.status ||
          JSON.stringify(replay.reasons) !== JSON.stringify(record.reasons) || replay.evidenceDigest !== record.evidenceDigest) {
        mismatches.push(index);
      }
    }
    matching = indices.size - mismatches.length;
  }
  return {
    counts,
    total: files.length,
    coupled: {
      successes: counts.coupled,
      trials: evaluable,
      rate: evaluable > 0 ? counts.coupled / evaluable : Number.NaN,
      low: interval.low,
      high: interval.high,
    },
    matching,
    mismatches,
  };
}

export type ParsedRecords = { records: Map<number, CampaignRecord>; invalidLines: number; duplicateIndices: number[] };

export function readRecords(file: string): ParsedRecords {
  const records = new Map<number, CampaignRecord>();
  const duplicateIndices: number[] = [];
  let invalidLines = 0;
  if (!existsSync(file)) return { records, invalidLines, duplicateIndices };
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (line.trim() === "") continue;
    try {
      const parsed = JSON.parse(line) as CampaignRecord;
      if (typeof parsed.index !== "number") throw new Error("no index");
      if (records.has(parsed.index)) duplicateIndices.push(parsed.index);
      else records.set(parsed.index, parsed);
    } catch {
      invalidLines += 1;
    }
  }
  return { records, invalidLines, duplicateIndices };
}

export function defaultWorkerCount(): number {
  return Math.max(1, cpus().length - 2);
}

const WORKER_ROLE = "mf-coupling-null-worker";

type WorkerReply = { index: number; record?: CampaignRecord; error?: string; ms: number };

/** Measure indices from..to (inclusive) that are not in the out file yet; returns the new records. */
export async function runMeasurement(options: RunOptions): Promise<CampaignRecord[]> {
  const { from, to, out } = options;
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to < from) {
    throw new RangeError(`invalid index range ${from}..${to}`);
  }
  const config = options.campaign ?? DEFAULT_CAMPAIGN_CONFIG;
  const done = readRecords(out).records;
  for (const existing of done.values()) {
    if (JSON.stringify(existing.config) !== JSON.stringify(recordConfigOf(config))) {
      throw new Error(`out file holds campaign ${existing.index} of another configuration; refusing to mix`);
    }
  }
  const pending: number[] = [];
  for (let index = from; index <= to; index += 1) if (!done.has(index)) pending.push(index);
  if (pending.length === 0) return [];
  // A file that ends inside a line (an interrupted write) must not swallow the next record.
  if (existsSync(out) && statSync(out).size > 0 && !readFileSync(out, "utf8").endsWith("\n")) appendFileSync(out, "\n");

  const workerCount = Math.max(1, Math.min(options.workers, pending.length));
  const script = fileURLToPath(import.meta.url);
  const finished = new Map<number, CampaignRecord>();
  const written: CampaignRecord[] = [];
  let nextToDispatch = 0;
  let nextToWrite = 0;

  const flush = (): void => {
    let chunk = "";
    while (nextToWrite < pending.length && finished.has(pending[nextToWrite])) {
      const record = finished.get(pending[nextToWrite])!;
      chunk += `${JSON.stringify(record)}\n`;
      written.push(record);
      finished.delete(pending[nextToWrite]);
      nextToWrite += 1;
    }
    if (chunk !== "") appendFileSync(out, chunk);
  };

  await new Promise<void>((resolveRun, rejectRun) => {
    let live = workerCount;
    let failed = false;
    const workers: Worker[] = [];
    const fail = (error: unknown): void => {
      if (failed) return;
      failed = true;
      for (const worker of workers) void worker.terminate();
      rejectRun(error instanceof Error ? error : new Error(String(error)));
    };
    const dispatch = (worker: Worker): void => {
      if (nextToDispatch < pending.length) {
        worker.postMessage({ index: pending[nextToDispatch], config, dumpDir: options.dumpDir });
        nextToDispatch += 1;
      } else {
        worker.postMessage({ stop: true });
      }
    };
    for (let w = 0; w < workerCount; w += 1) {
      const worker = new Worker(script, { workerData: { role: WORKER_ROLE } });
      workers.push(worker);
      worker.on("message", (reply: WorkerReply) => {
        if (reply.record === undefined) {
          fail(new Error(`campaign ${reply.index} failed: ${reply.error ?? "unknown error"}`));
          return;
        }
        options.log?.(`campaign ${reply.index} ${reply.record.status} ${(reply.ms / 1000).toFixed(1)} s`);
        finished.set(reply.index, reply.record);
        flush();
        dispatch(worker);
      });
      worker.on("error", fail);
      worker.on("exit", () => {
        live -= 1;
        if (live === 0 && !failed) resolveRun();
      });
      dispatch(worker);
    }
  });
  flush();
  return written;
}

function workerMain(): void {
  const port = parentPort;
  if (port === null) return;
  port.on("message", (message: { index?: number; stop?: boolean; config?: CampaignConfig; dumpDir?: string }) => {
    if (message.stop === true || message.index === undefined) {
      port.close();
      return;
    }
    const index = message.index;
    const started = Date.now();
    measureCampaign(index, undefined, message.config, message.dumpDir).then(
      (record) => port.postMessage({ index, record, ms: Date.now() - started } satisfies WorkerReply),
      (error: unknown) => port.postMessage({ index, error: messageOf(error), ms: Date.now() - started } satisfies WorkerReply),
    );
  });
}

// ---------------------------------------------------------------------------
// Summary
// ---------------------------------------------------------------------------

/** 95 % Wilson score interval of a binomial proportion. */
export function wilsonInterval(successes: number, trials: number, z = 1.959963984540054): { low: number; high: number } {
  if (trials <= 0) return { low: Number.NaN, high: Number.NaN };
  const p = successes / trials;
  const z2 = z * z;
  const denominator = 1 + z2 / trials;
  const centre = (p + z2 / (2 * trials)) / denominator;
  const half = (z * Math.sqrt((p * (1 - p)) / trials + z2 / (4 * trials * trials))) / denominator;
  return { low: Math.max(0, centre - half), high: Math.min(1, centre + half) };
}

export type RangeSummary = {
  label: string;
  from: number;
  to: number;
  present: number;
  missing: number;
  counts: Record<RecordStatus, number>;
  /** Campaigns whose gate returned coupled or compatible-assumption. */
  evaluable: number;
  /** Campaigns that reached the gate but ended undetermined, by reason. */
  undeterminedReasons: Record<string, number>;
  /** Campaigns that left a plane group blocked or stopped before the gate. */
  blockedEarlier: number;
  couple: { successes: number; trials: number; rate: number; low: number; high: number };
};

export function summarizeRange(records: ReadonlyMap<number, CampaignRecord>, from: number, to: number): RangeSummary {
  const counts: Record<RecordStatus, number> = {
    coupled: 0,
    "compatible-assumption": 0,
    undetermined: 0,
    "not-reached": 0,
    "gate-error": 0,
  };
  const undeterminedReasons: Record<string, number> = {};
  let present = 0;
  let blockedEarlier = 0;
  for (let index = from; index <= to; index += 1) {
    const record = records.get(index);
    if (record === undefined) continue;
    present += 1;
    counts[record.status] += 1;
    if (record.blockedEarlier) blockedEarlier += 1;
    if (record.status === "undetermined") {
      const key = record.reasons.join("+") || "(no reason)";
      undeterminedReasons[key] = (undeterminedReasons[key] ?? 0) + 1;
    }
  }
  const evaluable = counts.coupled + counts["compatible-assumption"];
  const interval = wilsonInterval(counts.coupled, evaluable);
  return {
    label: `${from}-${to}`,
    from,
    to,
    present,
    missing: to - from + 1 - present,
    counts,
    evaluable,
    undeterminedReasons,
    blockedEarlier,
    couple: {
      successes: counts.coupled,
      trials: evaluable,
      rate: evaluable > 0 ? counts.coupled / evaluable : Number.NaN,
      low: interval.low,
      high: interval.high,
    },
  };
}

export function formatSummary(summary: RangeSummary): string[] {
  const pct = (value: number): string => (Number.isFinite(value) ? `${(100 * value).toFixed(2)} %` : "n/a");
  const lines = [
    `range ${summary.label}: ${summary.present} of ${summary.to - summary.from + 1} campaigns present (${summary.missing} missing)`,
    `  coupled                ${summary.counts.coupled}`,
    `  compatible-assumption  ${summary.counts["compatible-assumption"]}`,
    `  undetermined           ${summary.counts.undetermined}`,
    `  not-reached (an earlier step stopped) ${summary.counts["not-reached"]}`,
    `  gate-error             ${summary.counts["gate-error"]}`,
    `  campaigns with a blocked plane group or an earlier stop: ${summary.blockedEarlier}`,
    `  evaluable (coupled + compatible-assumption): ${summary.evaluable}`,
    `  coupled rate among evaluable: ${summary.couple.successes}/${summary.couple.trials} = ${pct(summary.couple.rate)}, ` +
      `95 % Wilson interval [${pct(summary.couple.low)}, ${pct(summary.couple.high)}]`,
  ];
  for (const [reason, count] of Object.entries(summary.undeterminedReasons)) lines.push(`  undetermined by reason ${reason}: ${count}`);
  return lines;
}

/** Parse `<from>-<to>` (inclusive, non-negative integers). */
export function parseRange(text: string): { from: number; to: number } {
  const match = /^(\d+)-(\d+)$/.exec(text);
  if (match === null || Number(match[2]) < Number(match[1])) throw new RangeError(`invalid range "${text}", expected <from>-<to>`);
  return { from: Number(match[1]), to: Number(match[2]) };
}

/**
 * The ranges are reported separately and never pooled. Without explicit
 * ranges: one range per block of 1000 indices that holds records.
 */
export function summaryLines(file: string, ranges?: readonly { from: number; to: number }[]): string[] {
  const parsed = readRecords(file);
  const lines: string[] = [];
  if (parsed.invalidLines > 0) lines.push(`warning: ${parsed.invalidLines} unreadable line(s) ignored`);
  if (parsed.duplicateIndices.length > 0) lines.push(`warning: duplicate indices ignored after their first record: ${parsed.duplicateIndices.join(", ")}`);
  const configs = new Set([...parsed.records.values()].map((record) => JSON.stringify(record.config ?? null)));
  lines.push(`campaign configuration: ${[...configs].join(" | ") || "(no records)"}`);
  if ([...parsed.records.values()].some((record) => !isDefaultConfig(record.config))) {
    lines.push("warning: records with a configuration other than the C1 default (256x256, 6 repeats, rho 0) are NOT a measurement");
  }
  const chosen =
    ranges !== undefined && ranges.length > 0
      ? ranges
      : [...new Set([...parsed.records.keys()].map((index) => Math.floor(index / HOLD_OUT_START)))]
          .sort((a, b) => a - b)
          .map((block) => ({ from: block * HOLD_OUT_START, to: (block + 1) * HOLD_OUT_START - 1 }));
  for (const range of chosen) lines.push(...formatSummary(summarizeRange(parsed.records, range.from, range.to)));
  return lines;
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

function readIntegerFlag(args: readonly string[], name: string): number | undefined {
  const at = args.indexOf(name);
  if (at < 0) return undefined;
  const value = Number(args[at + 1]);
  if (!Number.isInteger(value)) throw new RangeError(`${name} needs an integer`);
  return value;
}

function readNumberFlag(args: readonly string[], name: string): number | undefined {
  const at = args.indexOf(name);
  if (at < 0) return undefined;
  const value = Number(args[at + 1]);
  if (args[at + 1] === undefined || !Number.isFinite(value)) throw new RangeError(`${name} needs a number`);
  return value;
}

function readStringFlag(args: readonly string[], name: string): string | undefined {
  const at = args.indexOf(name);
  if (at < 0) return undefined;
  const value = args[at + 1];
  if (value === undefined || value.startsWith("--")) throw new RangeError(`${name} needs a value`);
  return value;
}

async function main(args: readonly string[]): Promise<number> {
  const summaryFile = readStringFlag(args, "--summary");
  if (summaryFile !== undefined) {
    const ranges = args.flatMap((arg, at) => (arg === "--range" ? [parseRange(args[at + 1] ?? "")] : []));
    for (const line of summaryLines(summaryFile, ranges)) console.log(line);
    return 0;
  }
  const replayDir = readStringFlag(args, "--replay-gate");
  if (replayDir !== undefined) {
    const replay = await replayGateDumps(replayDir, { checkAgainst: readStringFlag(args, "--check-against") });
    const pct = (value: number): string => Number.isFinite(value) ? (100 * value).toFixed(2) : "n/a";
    console.log(`replayed ${replay.total} gate inputs`);
    console.log(`coupled ${replay.coupled.successes}/${replay.coupled.trials} = ${pct(replay.coupled.rate)} % (95 % Wilson ${pct(replay.coupled.low)}-${pct(replay.coupled.high)} %)`);
    console.log(`compatible-assumption ${replay.counts["compatible-assumption"]}`);
    console.log(`undetermined ${replay.counts.undetermined}`);
    console.log(`gate-error ${replay.counts["gate-error"]}`);
    if (replay.matching !== null) {
      const checked = replay.matching + replay.mismatches.length;
      if (replay.mismatches.length > 0) {
        console.log(`MISMATCH at ${replay.mismatches.slice(0, 10).join(", ")}`);
        return 1;
      }
      console.log(`replay matches recorded run: ${replay.matching}/${checked}`);
    }
    return 0;
  }
  const from = readIntegerFlag(args, "--from");
  const to = readIntegerFlag(args, "--to");
  const out = readStringFlag(args, "--out");
  if (from === undefined || to === undefined || out === undefined) {
    console.error(
      "usage: node scripts/measure-recovery-coupling-null.ts --from <i> --to <j> --out <file.jsonl> [--workers <n>] [--dump-gate <dir>] [--rho <r>]\n" +
        "       node scripts/measure-recovery-coupling-null.ts --summary <file.jsonl> [--range <from>-<to>]...\n" +
        "       node scripts/measure-recovery-coupling-null.ts --replay-gate <dir> [--check-against <file.jsonl>]",
    );
    return 2;
  }
  const workers = readIntegerFlag(args, "--workers") ?? defaultWorkerCount();
  const dumpDir = readStringFlag(args, "--dump-gate");
  const rho = readNumberFlag(args, "--rho");
  if (rho !== undefined && !(Math.abs(rho) < 1)) throw new RangeError("--rho needs |rho| < 1");
  // A power control departs from the C1 scene; the default run has no rho key.
  const campaign = rho !== undefined && rho !== 0 ? { ...DEFAULT_CAMPAIGN_CONFIG, rho } : undefined;
  const started = Date.now();
  const written = await runMeasurement({ from, to, out, workers, dumpDir, campaign, log: (line) => console.error(line) });
  const seconds = (Date.now() - started) / 1000;
  console.error(
    `${written.length} campaign(s) measured in ${seconds.toFixed(1)} s` +
      (written.length > 0 ? ` (${(seconds / written.length).toFixed(2)} s per campaign, ${workers} worker(s))` : ""),
  );
  return 0;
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

if (!isMainThread && (workerData as { role?: string } | null)?.role === WORKER_ROLE) {
  workerMain();
} else if (isMainThread && isMainModule()) {
  main(process.argv.slice(2)).then(
    (code) => {
      if (code !== 0) process.exitCode = code;
    },
    (error: unknown) => {
      console.error("measure-recovery-coupling-null failed:", error);
      process.exitCode = 1;
    },
  );
}

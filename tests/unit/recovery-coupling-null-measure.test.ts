import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { decodeImageFile } from "../../packages/image/src/decode.ts";
import { CAUSTIC_C1_SYNTHESIS, pageToUint16, synthesizeCausticStack } from "../e2e/fixtures/caustic-stack.mjs";
import {
  DEFAULT_CAMPAIGN_CONFIG,
  MASTER_SEED,
  campaignSeed,
  decodeGateInput,
  encodeGateInput,
  decodedC1Frame,
  digestPages,
  measureCampaign,
  readRecords,
  replayGateDumps,
  runMeasurement,
  synthesizeCampaignPixels,
  type CampaignConfig,
  summarizeRange,
  summaryLines,
  wilsonInterval,
  type CampaignRecord,
} from "../../scripts/measure-recovery-coupling-null.ts";

// Measurement of the coupling gate's false-alarm rate on the product path
// (release math cut, I-69). These probes pin the protocol - seed formula, the
// synthesized input, worker independence, the record layout, the summary
// arithmetic. They do not assert any false-alarm rate: the rate is the result
// of a measurement run, not of a test.

const scratch = mkdtempSync(join(tmpdir(), "mf-coupling-null-"));
const scratchFiles: string[] = [];
function scratchFile(name: string): string {
  const path = join(scratch, name);
  scratchFiles.push(path);
  return path;
}
test.after(() => {
  for (const file of scratchFiles) {
    try {
      unlinkSync(file);
    } catch {
      // never written
    }
  }
  rmdirSync(scratch);
});

// Test-only campaign size: a quarter of the linear size, the full 12 planes x 6
// repeats, so the gate is still reached. A measurement never uses it.
const SMALL: CampaignConfig = { width: 64, height: 64, repeats: 6 };

const RECORD_FIELDS = [
  "index",
  "config",
  "seed",
  "inputDigest",
  "frames",
  "frameStatus",
  "groupStatus",
  "evaluableGroups",
  "fitPlaneStatus",
  "evidenceReasons",
  "status",
  "reasons",
  "evidenceDigest",
  "stoppedAt",
  "stopDetail",
  "blockedEarlier",
] as const;

test("the noise seed of campaign i is (0x5c0c1 + imul(i, 0x9e3779b1)) >>> 0", () => {
  assert.equal(MASTER_SEED, 0x5c0c1);
  assert.equal(campaignSeed(0), 0x5c0c1);
  assert.equal(campaignSeed(1), 0x9e3d3a72);
  // Independent arithmetic: exact integers modulo 2^32.
  for (const index of [2, 31, 999, 1000, 1999]) {
    assert.equal(campaignSeed(index), Number((0x5c0c1n + BigInt(index) * 0x9e3779b1n) % 2n ** 32n), `index ${index}`);
  }
  assert.equal(new Set(Array.from({ length: 2000 }, (_, index) => campaignSeed(index))).size, 2000);
});

// The digest below was taken from the pages the fixture generator wrote to
// caustic_campaign_stack_c1.tif (noiseSeed: 1) BEFORE the synthesis moved into
// caustic-stack.mjs: the sha256 of the strip bytes of the 72 pages. The pixel
// samples are from the same file.
test("the extracted synthesis reproduces the pages of the C1 fixture (noiseSeed 1)", () => {
  const stack = synthesizeCausticStack({ ...CAUSTIC_C1_SYNTHESIS, noiseSeed: 1 });
  assert.equal(stack.pages.length, 72);
  assert.equal(stack.zMm.length, 12);
  assert.equal(stack.repeats, 6);
  const pages = stack.pages.map((page) => pageToUint16(page));
  assert.equal(digestPages(pages), "6f55a5833655c1f35e3bce52f9a81c5ac46e84da55e96f5a24584ae181e7df56");
  const sample = (page: number, x: number, y: number): number => pages[page][y * 256 + x];
  assert.deepEqual(
    [sample(0, 0, 0), sample(0, 128, 128), sample(5, 10, 200), sample(71, 255, 255), sample(30, 127, 128), sample(41, 100, 3)],
    [104, 55062, 103, 94, 54888, 96],
  );
});

test("the six exposures of a plane differ, and the pedestal and noise are on the pages", () => {
  const { pages } = synthesizeCausticStack({ ...CAUSTIC_C1_SYNTHESIS, noiseSeed: campaignSeed(0) });
  const first = pageToUint16(pages[0]);
  const second = pageToUint16(pages[1]);
  assert.notDeepEqual(first, second);
  let sum = 0;
  for (let y = 0; y < 16; y += 1) for (let x = 0; x < 16; x += 1) sum += first[y * 256 + x];
  assert.ok(Math.abs(sum / 256 - 100) < 2, "corner mean is the pedestal");
});

test("a decoded page has the fields the TIFF decoder sets and the samples the writer stored", async () => {
  const stack = synthesizeCausticStack({ ...CAUSTIC_C1_SYNTHESIS, noiseSeed: 1 });
  const samples = pageToUint16(stack.pages[7]);
  // A minimal single-page little-endian TIFF with the nine tags of the fixture writer.
  const stripOffset = 8 + (2 + 9 * 12 + 4);
  const file = Buffer.alloc(stripOffset + samples.length * 2);
  file.write("II", 0, "ascii");
  file.writeUInt16LE(42, 2);
  file.writeUInt32LE(8, 4);
  file.writeUInt16LE(9, 8);
  let p = 10;
  const entry = (tag: number, type: number, value: number): void => {
    file.writeUInt16LE(tag, p);
    file.writeUInt16LE(type, p + 2);
    file.writeUInt32LE(1, p + 4);
    if (type === 3) file.writeUInt16LE(value, p + 8);
    else file.writeUInt32LE(value, p + 8);
    p += 12;
  };
  entry(256, 3, 256);
  entry(257, 3, 256);
  entry(258, 3, 16);
  entry(259, 3, 1);
  entry(262, 3, 1);
  entry(273, 4, stripOffset);
  entry(277, 3, 1);
  entry(278, 3, 256);
  entry(279, 4, samples.length * 2);
  for (let i = 0; i < samples.length; i += 1) file.writeUInt16LE(samples[i], stripOffset + i * 2);
  const decoded = await decodeImageFile(file);
  assert.equal(decoded.ok, true);
  if (!decoded.ok) return;
  assert.deepEqual(decoded.value, decodedC1Frame(samples, 0, 1));
});

test("the Wilson interval matches known values", () => {
  const interval = wilsonInterval(19, 200);
  assert.ok(Math.abs(interval.low - 0.06166) < 1e-4);
  assert.ok(Math.abs(interval.high - 0.14360) < 1e-4);
  const empty = wilsonInterval(0, 10);
  assert.equal(empty.low, 0);
  assert.ok(Math.abs(empty.high - 0.27753) < 1e-4);
  assert.ok(Number.isNaN(wilsonInterval(0, 0).low));
});

function fakeRecord(index: number, status: CampaignRecord["status"], reasons: string[] = []): CampaignRecord {
  return {
    index,
    config: { ...DEFAULT_CAMPAIGN_CONFIG },
    seed: campaignSeed(index),
    inputDigest: "0".repeat(64),
    frames: 72,
    frameStatus: { usable: 72, review: 0, blocked: 0 },
    groupStatus: { usable: 12, review: 0, blocked: 0 },
    evaluableGroups: 12,
    fitPlaneStatus: "usable",
    evidenceReasons: [],
    status,
    reasons,
    evidenceDigest: null,
    stoppedAt: status === "not-reached" ? "observe" : null,
    stopDetail: null,
    blockedEarlier: status === "not-reached",
  };
}

test("the summary reports the two parts separately, with the rate among evaluable campaigns", () => {
  const file = scratchFile("summary.jsonl");
  const lines: string[] = [];
  // Part one: indices 0..99 present: 10 coupled, 70 compatible, 12 undetermined, 8 not reached.
  let index = 0;
  const add = (count: number, status: CampaignRecord["status"], reasons: string[] = []): void => {
    for (let k = 0; k < count; k += 1) lines.push(JSON.stringify(fakeRecord(index++, status, reasons)));
  };
  add(10, "coupled", ["coupled-source-unsupported"]);
  add(70, "compatible-assumption");
  add(12, "undetermined", ["insufficient-repeats"]);
  add(8, "not-reached");
  // Part two: two campaigns from index 1000 on.
  index = 1000;
  add(1, "coupled");
  add(1, "compatible-assumption");
  writeFileSync(file, `${lines.join("\n")}\nnot json\n`);
  const parsed = readRecords(file);
  assert.equal(parsed.records.size, 102);
  assert.equal(parsed.invalidLines, 1);

  const first = summarizeRange(parsed.records, 0, 999);
  assert.equal(first.present, 100);
  assert.equal(first.missing, 900);
  assert.deepEqual(first.counts, { coupled: 10, "compatible-assumption": 70, undetermined: 12, "not-reached": 8, "gate-error": 0 });
  assert.equal(first.evaluable, 80);
  assert.equal(first.blockedEarlier, 8);
  assert.equal(first.couple.rate, 10 / 80);
  assert.deepEqual(first.undeterminedReasons, { "insufficient-repeats": 12 });
  const second = summarizeRange(parsed.records, 1000, 1999);
  assert.equal(second.present, 2);
  assert.equal(second.couple.trials, 2);

  const text = summaryLines(file).join("\n");
  assert.match(text, /range 0-999: 100 of 1000 campaigns present/);
  assert.match(text, /range 1000-1999: 2 of 1000 campaigns present/);
  assert.match(text, /coupled rate among evaluable: 10\/80 = 12\.50 %/);
  assert.match(text, /95 % Wilson interval/);
  assert.match(text, /unreadable line/);
});

// A full-size campaign costs about half a minute (72 frame observations of
// 256 x 256), so the checks below run on the SMALL configuration and share
// their runs: indices 0..2 are computed once with one worker (in two steps,
// which is also the resume check), once with two workers, and index 0 once
// more in process. The full-size end-to-end record is not part of the suite; it
// is what `--from 0 --to 0` of the script writes (input digest checked below
// by synthesis alone).
const runs: { one: Promise<{ file: string; firstStep: CampaignRecord[]; secondStep: CampaignRecord[] }> | null; two: Promise<string> | null } = {
  one: null,
  two: null,
};

function oneWorkerRun(): Promise<{ file: string; firstStep: CampaignRecord[]; secondStep: CampaignRecord[] }> {
  runs.one ??= (async () => {
    const file = scratchFile("one-worker.jsonl");
    const firstStep = await runMeasurement({ from: 0, to: 0, out: file, workers: 1, campaign: SMALL });
    const secondStep = await runMeasurement({ from: 0, to: 2, out: file, workers: 1, campaign: SMALL });
    return { file, firstStep, secondStep };
  })();
  return runs.one;
}

function twoWorkerRun(): Promise<string> {
  runs.two ??= (async () => {
    const file = scratchFile("two-workers.jsonl");
    await runMeasurement({ from: 0, to: 2, out: file, workers: 2, campaign: SMALL });
    return file;
  })();
  return runs.two;
}

test("a campaign record carries every protocol field", { timeout: 900_000 }, async () => {
  const { file } = await oneWorkerRun();
  const records = [...readRecords(file).records.values()];
  assert.equal(records.length, 3);
  for (const record of records) {
    assert.deepEqual(Object.keys(record), [...RECORD_FIELDS]);
    assert.equal(record.seed, campaignSeed(record.index));
    assert.match(record.inputDigest, /^[0-9a-f]{64}$/);
    assert.deepEqual(record.config, SMALL);
    assert.equal(record.frames, 72);
    assert.ok(["coupled", "compatible-assumption", "undetermined", "not-reached", "gate-error"].includes(record.status));
    assert.ok(Array.isArray(record.reasons));
    assert.equal(record.evaluableGroups, record.groupStatus.usable + record.groupStatus.review);
    assert.equal(record.frameStatus.usable + record.frameStatus.review + record.frameStatus.blocked, 72);
  }
});

test("the full-size input of campaign 0 is the documented one, and a small run cannot be mixed into it", async () => {
  // Synthesis only (fast): seed -> pages of the C1 scene.
  assert.equal(
    synthesizeCampaignPixels(0).inputDigest,
    "2733d99fc5050e336c43e9f77d6c0adb4d1dd244c0449b5d8417fa7f5890f48b",
  );
  assert.notEqual(synthesizeCampaignPixels(0, SMALL).inputDigest, synthesizeCampaignPixels(0).inputDigest);
  // The default is the C1 scene.
  assert.deepEqual({ ...DEFAULT_CAMPAIGN_CONFIG }, { width: 256, height: 256, repeats: 6 });
  // An out file of one configuration refuses the other, and the summary names it.
  const { file } = await oneWorkerRun();
  await assert.rejects(runMeasurement({ from: 0, to: 0, out: file, workers: 1 }), /another configuration/);
  const text = summaryLines(file).join("\n");
  assert.match(text, /campaign configuration: \{"width":64,"height":64,"repeats":6\}/);
  assert.match(text, /NOT a measurement/);
});

test("resuming skips the indices already in the out file and writes in index order", { timeout: 900_000 }, async () => {
  const { file, firstStep, secondStep } = await oneWorkerRun();
  assert.deepEqual(firstStep.map((record) => record.index), [0]);
  assert.deepEqual(secondStep.map((record) => record.index), [1, 2]);
  const lines = readFileSync(file, "utf8").trim().split("\n");
  assert.deepEqual(lines.map((line) => (JSON.parse(line) as CampaignRecord).index), [0, 1, 2]);
  // Nothing left to do: the file does not change.
  const before = readFileSync(file, "utf8");
  assert.deepEqual(await runMeasurement({ from: 0, to: 2, out: file, workers: 1, campaign: SMALL }), []);
  assert.equal(readFileSync(file, "utf8"), before);
});

test("the same index gives the same record, on one worker, on two workers and in process", { timeout: 900_000 }, async () => {
  const { file: oneFile } = await oneWorkerRun();
  const twoFile = await twoWorkerRun();
  // The files are identical byte for byte: the worker count changes nothing.
  assert.equal(readFileSync(twoFile, "utf8"), readFileSync(oneFile, "utf8"));
  const inProcess = await measureCampaign(0, undefined, SMALL);
  assert.deepEqual(inProcess, readRecords(oneFile).records.get(0));
  // A line torn by an interrupted write is not a record: its index is measured again.
  const torn = scratchFile("torn.jsonl");
  writeFileSync(torn, JSON.stringify(readRecords(oneFile).records.get(0)).slice(0, 40));
  assert.equal(readRecords(torn).records.size, 0);
  assert.equal(readRecords(torn).invalidLines, 1);
});

test("the gate-input codec keeps NaN, infinities, negative zero and typed arrays", () => {
  const value = {
    a: Number.NaN,
    b: Infinity,
    c: -Infinity,
    d: -0,
    e: 0.1 + 0.2,
    f: new Float64Array([1.5, Number.NaN, -0]),
    g: [new Uint16Array([7, 65535])],
    h: { i: -0 },
  };
  const d = decodeGateInput(encodeGateInput(value)) as {
    a: number;
    b: number;
    c: number;
    d: number;
    e: number;
    f: Float64Array;
    g: Uint16Array[];
    h: { i: number };
  };
  assert.ok(Number.isNaN(d.a));
  assert.equal(d.b, Infinity);
  assert.equal(d.c, -Infinity);
  assert.ok(Object.is(d.d, -0));
  assert.equal(d.e, 0.1 + 0.2);
  assert.ok(d.f instanceof Float64Array);
  assert.equal(d.f[0], 1.5);
  assert.ok(Number.isNaN(d.f[1]));
  assert.ok(Object.is(d.f[2], -0));
  assert.ok(d.g[0] instanceof Uint16Array);
  assert.deepEqual(Array.from(d.g[0]), [7, 65535]);
  assert.ok(Object.is(d.h.i, -0));
});

test("dumped gate inputs replay to the recorded verdicts, and dumping leaves the records unchanged", { timeout: 900_000 }, async () => {
  const outDump = join(scratch, "dump-a.jsonl");
  const outPlain = join(scratch, "dump-b.jsonl");
  const dir = join(scratch, "gate-dumps");
  try {
    await runMeasurement({ from: 0, to: 1, out: outDump, workers: 1, campaign: SMALL, dumpDir: dir });
    await runMeasurement({ from: 0, to: 1, out: outPlain, workers: 1, campaign: SMALL });
    assert.equal(readFileSync(outDump, "utf8"), readFileSync(outPlain, "utf8"));
    const reached = [...readRecords(outDump).records.values()].filter((r) => r.status !== "not-reached").length;
    assert.ok(reached > 0, "at least one small campaign must reach the gate, or the replay proves nothing");
    const replay = await replayGateDumps(dir, { checkAgainst: outDump });
    assert.deepEqual(replay.mismatches, []);
    assert.equal(replay.matching, reached);
    assert.equal(
      replay.counts.coupled + replay.counts["compatible-assumption"] + replay.counts.undetermined + replay.counts["gate-error"],
      reached,
    );
  } finally {
    for (const file of [outDump, outPlain]) {
      try {
        unlinkSync(file);
      } catch {
        // The run may have failed before creating the file.
      }
    }
    try {
      for (const name of readdirSync(dir)) unlinkSync(join(dir, name));
      rmdirSync(dir);
    } catch {
      // The campaign may not have reached the gate.
    }
  }
});

// Power controls (I-69, Sol 6.1): a known cross moment through the pixels.

test("rho 0 leaves the pages bit-identical, rho 0.02 changes them by the analytic profile difference", () => {
  const base = synthesizeCampaignPixels(0, SMALL);
  assert.equal(synthesizeCampaignPixels(0, { ...SMALL, rho: 0 }).inputDigest, base.inputDigest);
  const shifted = synthesizeCampaignPixels(0, { ...SMALL, rho: 0.02 });
  assert.notEqual(shifted.inputDigest, base.inputDigest);

  // Same seed, same noise stream: the unrounded pixel difference is the profile difference alone.
  const options = { ...CAUSTIC_C1_SYNTHESIS, width: 64, height: 64, noiseSeed: campaignSeed(0) };
  const plain = synthesizeCausticStack(options);
  const tilted = synthesizeCausticStack({ ...options, rho: 0.02 });
  const cx = 31.5;
  const cy = 31.5;
  const sigma0 = (8 * 64) / 256;
  const page = 7; // z index 1, repeat 1
  const zMm = plain.zMm[Math.floor(page / 6)];
  const s = sigma0 * Math.sqrt(1 + (zMm / 6) ** 2) * (1 + 0.001 * (page % 6));
  for (const [x, y] of [[31, 31], [35, 28], [20, 40], [50, 12]]) {
    const u = (x - cx) / s;
    const w = (y - cy) / s;
    const rho = 0.02;
    const expected =
      55000 * (Math.exp(-(u * u - 2 * rho * u * w + w * w) / (2 * (1 - rho * rho))) - Math.exp(-0.5 * (u * u + w * w)));
    const actual = tilted.pages[page].pixelAt(x, y) - plain.pages[page].pixelAt(x, y);
    assert.ok(Math.abs(actual - expected) < 1e-9, `pixel ${x},${y}: ${actual} vs ${expected}`);
  }
  assert.throws(() => synthesizeCausticStack({ rho: 1 }), RangeError);
  assert.throws(() => synthesizeCausticStack({ rho: -1.5 }), RangeError);
});

test("the summary without --range gives one range per block that holds records", { timeout: 900_000 }, async () => {
  const out = join(scratch, "range-3000.jsonl");
  scratchFiles.push(out);
  await runMeasurement({ from: 3000, to: 3001, out, workers: 1, campaign: SMALL });
  const text = summaryLines(out).join("\n");
  assert.match(text, /range 3000-3999: 2 of 1000 campaigns present/);
  assert.doesNotMatch(text, /range 0-999/);
  const explicit = summaryLines(out, [{ from: 3000, to: 3000 }]).join("\n");
  assert.match(explicit, /range 3000-3000: 1 of 1 campaigns present/);
});

test("a small campaign with rho 0.02 runs through the pipeline to the gate, and its config carries rho", { timeout: 900_000 }, async () => {
  const record = await measureCampaign(0, undefined, { ...SMALL, rho: 0.02 });
  assert.equal(record.config.rho, 0.02);
  assert.notEqual(record.status, "not-reached", `stopped at ${record.stoppedAt}: ${record.stopDetail}`);
  assert.equal(record.stoppedAt, null);
  assert.equal("rho" in (await measureCampaign(0, undefined, SMALL)).config, false);
});

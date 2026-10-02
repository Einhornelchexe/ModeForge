/**
 * Measurement of the demo campaign on the product path, as the browser runs it.
 *
 *   node scripts/measure-caustic-demo.ts --in <file.tif>
 *
 * Steps (the web worker's own functions, apps/web/src/caustic-worker.ts):
 *   1. executeCausticPreflight on the file bytes, then the suggested campaign
 *      rows and their z groups (the card's own row builder and grouping),
 *   2. executeCausticObserve per row: decode, radiometry resolved from the
 *      container with LUT known, linearity confirmed and flat field
 *      "verified-negligible" stated, mapping confirmed, background `auto`,
 *      ROI `auto`,
 *   3. executeCausticFit with the input the interface sends (equal weighting,
 *      fixed calibration, the ensemble draw count of the interface),
 *   4. the model evidence of the preserved fit order and the coupling gate with
 *      the axes declared lab-decoupled, as scripts/measure-recovery-coupling-null.ts
 *      runs it.
 *
 * Nothing is tuned: frames that land on `review` are reported as they are.
 * The design values come from scripts/generate-caustic-demo.ts.
 */

import { readFileSync, statSync } from "node:fs";
import { basename } from "node:path";
import { executeCausticFit, executeCausticObserve, executeCausticPreflight } from "../apps/web/src/caustic-worker.ts";
import { causticObserveBackground, resolveCausticZRefMm } from "../apps/web/src/state.ts";
import { groupRowsForAggregation, suggestCampaignRowsFromPreflight } from "../apps/web/src/views/caustic.ts";
import { buildRecoveryModelEvidence, recoveryRepeatReport } from "../packages/api/src/index.ts";
import type { CausticCampaignInput, CausticFrameObservation } from "../packages/api/src/index.ts";
import { ENSEMBLE_DRAWS, assessRecoveryAxisModel } from "../packages/caustic/src/index.ts";
import { DEMO_DESIGN } from "./generate-caustic-demo.ts";

/** The settings the interface sends for a stack whose three capture statements are ticked. */
const SETTINGS = Object.freeze({
  calibration: { pixelPitchUmX: 3.45, pixelPitchUmY: 3.45 },
  mapping: { swapXY: false, flipX: false, flipY: false, offsetXmm: 0, offsetYmm: 0, confirmed: true },
  radiometry: { cameraLutKnown: true, detectorLinearityConfirmed: true, flatFieldStatus: "verified-negligible" as const },
  wavelengthUm: DEMO_DESIGN.wavelengthUm,
});

function count<T extends string>(values: readonly T[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const value of values) out[value] = (out[value] ?? 0) + 1;
  return out;
}

async function main(): Promise<number> {
  const at = process.argv.indexOf("--in");
  const file = at >= 0 ? process.argv[at + 1] : undefined;
  if (file === undefined || file.startsWith("--")) {
    console.error("usage: node scripts/measure-caustic-demo.ts --in <file.tif>");
    return 2;
  }
  const bytes = readFileSync(file);
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  const name = basename(file);
  const sourceFileId = `${name}:${statSync(file).size}:0`;

  // 1. preflight -> suggested rows
  const preflight = executeCausticPreflight(buffer, name);
  if (!preflight.ok) throw new Error(`preflight: ${preflight.errors.join("; ")}`);
  const rows = suggestCampaignRowsFromPreflight({ sourceFileId, fileName: name, preflight: preflight.result });
  console.log(`preflight: ${preflight.result.pageCount} pages, OME mapping ${preflight.result.ome.kind}, ${rows.length} rows`);

  // 2. observe every frame
  const observations: Record<string, CausticFrameObservation> = {};
  const started = Date.now();
  for (const row of rows) {
    const result = await executeCausticObserve({
      op: "observe",
      requestId: 0,
      sourceFileId,
      fileBytes: row.pageIndex === rows[0].pageIndex ? buffer : undefined,
      pageIndex: row.pageIndex,
      frameId: row.id,
      zMm: Number(row.zMm),
      calibration: SETTINGS.calibration,
      mapping: SETTINGS.mapping,
      radiometry: SETTINGS.radiometry,
      background: causticObserveBackground("auto"),
      roi: "auto",
      render: "none",
    } as Parameters<typeof executeCausticObserve>[0]);
    if (!result.ok) throw new Error(`observe ${row.id}: ${result.errors.join("; ")}`);
    observations[row.id] = result.result;
  }
  const observeSeconds = (Date.now() - started) / 1000;

  const frames = rows.map((row) => ({ row, obs: observations[row.id] }));
  const statusCounts = count(frames.map((f) => f.obs.planeStatus));
  const reviewFrames = frames.filter((f) => f.obs.planeStatus === "review");
  const blockedFrames = frames.filter((f) => f.obs.planeStatus === "blocked");
  console.log(`\nframes: ${frames.length}  status ${JSON.stringify(statusCounts)}  -> review ${reviewFrames.length}/${frames.length}, blocked ${blockedFrames.length}/${frames.length}`);
  const drafts = groupRowsForAggregation(rows);
  const affected = drafts.filter((g) => g.rowIds.some((id) => observations[id].planeStatus !== "usable"));
  console.log(`z groups with a frame off usable: ${affected.length}/${drafts.length}`);
  for (const g of affected) {
    const statuses = g.rowIds.map((id) => observations[id].planeStatus);
    const reasons = [...new Set(g.rowIds.flatMap((id) => observations[id].planeReasons))];
    console.log(`  ${g.groupId} (z ${g.zMm} mm): ${statuses.join("/")}  reasons ${reasons.join(", ")}`);
  }
  console.log(`reason histogram (frames): ${JSON.stringify(count(frames.flatMap((f) => f.obs.planeReasons)))}`);
  console.log(`warning histogram (frames): ${JSON.stringify(count(frames.flatMap((f) => f.obs.warnings.map((w) => w.code))))}`);

  // 3. campaign fit + ensemble, the interface's input
  const zRef = resolveCausticZRefMm("", drafts.at(-1)?.zMm ?? 0);
  const input: CausticCampaignInput = {
    schemaVersion: "1",
    wavelengthUm: SETTINGS.wavelengthUm,
    zRefMm: zRef,
    groups: drafts.map((draft) => ({
      groupId: draft.groupId,
      zMm: draft.zMm,
      frames: draft.rowIds.map((id) => observations[id]),
      weighting: "equal" as const,
    })),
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
    ensembleDraws: ENSEMBLE_DRAWS,
  };
  const fitRun = executeCausticFit(input);
  if (!fitRun.ok) throw new Error(`fit: ${fitRun.errors.join("; ")}`);
  const fit = fitRun.result;
  console.log(`\ngroups: ${JSON.stringify(count(fit.groups.map((g) => g.planeStatus)))}  campaign plane status ${fit.campaignPlaneStatus}`);
  for (const g of fit.groups) {
    if (g.planeStatus !== "usable") console.log(`  ${g.groupId} ${g.planeStatus}: ${g.planeReasons.join(", ")}`);
  }
  for (const axis of [fit.x, fit.y]) {
    console.log(
      `axis ${axis.axis}: fitStatus ${axis.fitStatus}  reasons [${axis.reasons.join(", ")}]  ` +
        `groups ${axis.gates.nGroups} (near ${axis.gates.nNear}, far ${axis.gates.nFar}, before ${axis.gates.nBefore}, after ${axis.gates.nAfter})  ` +
        `lack of fit ${axis.lackOfFit === null ? "n/a" : axis.lackOfFit.passed ? "passed" : "FAILED"}`,
    );
  }
  const ensemble = fit.ensemble;
  if (ensemble === undefined || ensemble === null) throw new Error("the fit returned no ensemble");
  console.log(`ensemble: ${ensemble.uncertaintyStatus}  reasons [${ensemble.reasons.join(", ")}]  valid ${ensemble.validCount}/${ensemble.nDraws}  boundary x/y ${ensemble.boundaryCountX}/${ensemble.boundaryCountY}`);

  // 4. coupling gate
  const built = buildRecoveryModelEvidence({ fit, nominalGroups: fit.groups, fitInput: input });
  if (!built.ok) {
    console.log(`coupling: model evidence refused: ${built.errors.map((e) => `${e.code} at ${e.path}`).slice(0, 5).join("; ")}`);
  } else {
    const included = fit.groups.filter((g) => g.planeStatus !== "blocked").map((g) => g.groupId);
    const repeats = recoveryRepeatReport(built.evidence, included);
    console.log(`coupling: repeats per plane (distinct/required) ${repeats.map((r) => `${r.distinctCount}/${r.required}`).join(" ")}  evidence reasons [${built.reasons.join(", ")}]`);
    const verdict = assessRecoveryAxisModel({ fit, evidence: built.evidence, axesDeclared: "lab-decoupled" });
    console.log(`coupling verdict: ${verdict.status}  reasons [${verdict.reasons.join(", ")}]`);
  }

  // Fitted parameters against the design (nominal fit and the 95 % interval of the ensemble)
  const design = DEMO_DESIGN;
  const rows2: { name: string; design: number; nominal: number; low: number; high: number; unit: string }[] = [];
  const tuple = (key: "w0x" | "w0y" | "z0x" | "z0y" | "m2x" | "m2y") => ensemble.intervals[key];
  rows2.push({ name: "w0x", design: design.x.w0Um, nominal: fit.x.w0Mm * 1000, low: tuple("w0x").q025 * 1000, high: tuple("w0x").q975 * 1000, unit: "um" });
  rows2.push({ name: "w0y", design: design.y.w0Um, nominal: fit.y.w0Mm * 1000, low: tuple("w0y").q025 * 1000, high: tuple("w0y").q975 * 1000, unit: "um" });
  rows2.push({ name: "z0x", design: design.x.z0Mm, nominal: fit.x.z0Mm, low: tuple("z0x").q025, high: tuple("z0x").q975, unit: "mm" });
  rows2.push({ name: "z0y", design: design.y.z0Mm, nominal: fit.y.z0Mm, low: tuple("z0y").q025, high: tuple("z0y").q975, unit: "mm" });
  rows2.push({ name: "M2x", design: design.x.m2, nominal: fit.x.m2, low: tuple("m2x").q025, high: tuple("m2x").q975, unit: "" });
  rows2.push({ name: "M2y", design: design.y.m2, nominal: fit.y.m2, low: tuple("m2y").q025, high: tuple("m2y").q975, unit: "" });
  console.log("\nparameter  design     nominal fit   95 % interval (ensemble)        design inside");
  for (const r of rows2) {
    const inside = r.design >= r.low && r.design <= r.high;
    console.log(
      `${r.name.padEnd(9)}  ${r.design.toFixed(3).padStart(8)}  ${r.nominal.toFixed(4).padStart(12)}   [${r.low.toFixed(4)}, ${r.high.toFixed(4)}] ${r.unit}`.padEnd(88) +
        (inside ? "yes" : "NO"),
    );
  }
  console.log(`\ntotal observe time: ${observeSeconds.toFixed(1)} s (${rows.length} frames, ${(observeSeconds / rows.length).toFixed(2)} s per frame)`);
  return 0;
}

main().then(
  (code) => {
    if (code !== 0) process.exitCode = code;
  },
  (error: unknown) => {
    console.error("measure-caustic-demo failed:", error);
    process.exitCode = 1;
  },
);

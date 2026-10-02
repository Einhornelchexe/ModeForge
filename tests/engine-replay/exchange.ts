// Cross-engine exchange logic shared between fresh Node processes and Chromium pages.
// Validates foreign records with empty memo before building own records and comparing bytes.

import type { CausticFrameObservation } from "../../packages/caustic/src/contracts.ts";
import {
  clearSourceRecoveryMemo,
  sourceRecoveryReplayCounts,
  validateSourceRecovery,
} from "../../packages/caustic/src/recovery-project.ts";
import {
  buildRecords,
  canonicalFullJson,
  findFirstDivergence,
  type Divergence,
  type ExchangedArchiveRecord,
  type ExchangedPixelRecord,
  type ExchangedRecord,
  type ReplayBoundary,
} from "./cases.ts";
import { recoverySectionSample } from "../unit/recovery-section-fixture.ts";

export type ReplayCounts = {
  model: number;
  ensemble: number;
  nominal: number;
  memoHits: number;
};

export type CaseCheckResult = {
  name: string;
  boundary: ReplayBoundary;
  covers: string;
  accepted: boolean;
  errors: string[];
  recalculated: ReplayCounts;
  identical: boolean;
  firstDivergence: Divergence | null;
  nominalBeam: Record<string, number> | null;
  // Diagnostics only: paths of NaN/Infinity values found in the in-memory
  // own record before the JSON round-trip. Does not affect the verdict.
  nonFiniteLocalPaths?: string[];
};

type Counts = ReturnType<typeof sourceRecoveryReplayCounts>;

function since(before: Counts): ReplayCounts {
  const now = sourceRecoveryReplayCounts();
  return {
    model: now.modelRuns - before.modelRuns,
    ensemble: now.ensembleRuns - before.ensembleRuns,
    nominal: now.nominalRuns - before.nominalRuns,
    memoHits: now.memoHits - before.memoHits,
  };
}

/** Collects up to five dot paths of non-finite numbers in an in-memory value. */
function collectNonFinitePaths(value: unknown, path = "", found: string[] = []): string[] {
  if (found.length >= 5) return found;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) found.push(path || "(root)");
    return found;
  }
  if (value === null || typeof value !== "object") return found;
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length && found.length < 5; i += 1) {
      collectNonFinitePaths(value[i], `${path}[${i}]`, found);
    }
    return found;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record)
    .filter((key) => record[key] !== undefined)
    .sort();
  for (const key of keys) {
    if (found.length >= 5) break;
    collectNonFinitePaths(record[key], path ? `${path}.${key}` : key, found);
  }
  return found;
}

/**
 * Checks foreign records received from the other runtime.
 * Order:
 * 1. For each record, clears the content memo (clearSourceRecoveryMemo) and checks the foreign record.
 * 2. Only after all foreign records are processed, builds own records in this runtime.
 * 3. Compares the complete canonical JSON byte-for-byte and locates the first divergence.
 */
export function checkForeignRecords(json: string): CaseCheckResult[] {
  const foreignRecords = JSON.parse(json) as ExchangedRecord[];

  // Step 1: Check foreign records with clean memo before anything is built locally.
  const checks: CaseCheckResult[] = foreignRecords.map((record) => {
    clearSourceRecoveryMemo();
    const before = sourceRecoveryReplayCounts();

    if (record.boundary === "archive") {
      const archiveRecord = record as ExchangedArchiveRecord;
      const result = validateSourceRecovery(archiveRecord.section, archiveRecord.measuredSource);
      const recalculated = since(before);

      const recovered = (
        archiveRecord.section as {
          recovered?: {
            status?: string;
            nominal?: { beam?: Record<string, number> };
          };
        }
      )?.recovered;
      const beam = recovered?.status === "calculated" ? recovered.nominal?.beam ?? null : null;

      return {
        name: record.name,
        boundary: "archive",
        covers: record.covers,
        accepted: result.ok,
        errors: result.ok ? [] : result.errors.slice(0, 5),
        recalculated,
        identical: false,
        firstDivergence: null,
        nominalBeam:
          beam === null
            ? null
            : {
                d4x: beam.d4SigmaDiameterXmm,
                d4y: beam.d4SigmaDiameterYmm,
                z0x: beam.waistPositionXmm,
                z0y: beam.waistPositionYmm,
                m2x: beam.m2x,
                m2y: beam.m2y,
              },
      };
    }

    // Boundary B: pixel observation. Cases may explicitly expect a blocked
    // plane, in which case only planeStatus === "blocked" counts as accepted.
    const pixelRecord = record as ExchangedPixelRecord;
    const obs = pixelRecord.observation as CausticFrameObservation | null;
    const isBlocked = obs !== null && typeof obs === "object" && obs.planeStatus === "blocked";
    const accepted =
      pixelRecord.expectBlocked === true
        ? isBlocked
        : obs !== null && typeof obs === "object" && obs.planeStatus !== "blocked";

    return {
      name: record.name,
      boundary: "pixel",
      covers: record.covers,
      accepted,
      errors: obs?.planeStatus === "blocked" ? obs.planeReasons : [],
      recalculated: { model: 0, ensemble: 0, nominal: 0, memoHits: 0 },
      identical: false,
      firstDivergence: null,
      nominalBeam: null,
    };
  });

  // Step 2: Build own records in this runtime.
  const ownRecords = buildRecords();
  const ownMap = new Map(ownRecords.map((record) => [record.name, record]));

  // The foreign records already passed through a JSON transport, which turned
  // every non-finite number (NaN/Infinity) into null. Round-trip the own
  // records through the same transport before comparing, so both sides carry
  // the same JSON-level representation instead of NaN vs null mismatches.
  const ownTransportedRecords = JSON.parse(JSON.stringify(ownRecords)) as ExchangedRecord[];
  const ownTransportedMap = new Map(ownTransportedRecords.map((record) => [record.name, record]));

  // Structural name-parity validation: record matching is by name alone, so a
  // foreign list that duplicates a case name or omits one of our own case
  // names could otherwise compare byte-identically on every matched record.
  // Pin those failures onto concrete checks so the runner shows them as a
  // divergence instead of accepting the probe silently.
  const foreignNameCounts = new Map<string, number>();
  for (const record of foreignRecords) {
    foreignNameCounts.set(record.name, (foreignNameCounts.get(record.name) ?? 0) + 1);
  }
  const duplicateForeignNames = [...foreignNameCounts.entries()]
    .filter(([, count]) => count > 1)
    .map(([name]) => name)
    .sort();
  const ownNames = ownRecords.map((record) => record.name).sort();
  const missingOwnNames = ownNames.filter((name) => !foreignNameCounts.has(name));
  const foreignNames = foreignRecords.map((record) => record.name);
  const structureDivergence =
    duplicateForeignNames.length > 0 || missingOwnNames.length > 0
      ? `foreign case-name parity broken: duplicates [${duplicateForeignNames.join(", ")}], missing own cases [${missingOwnNames.join(", ")}]`
      : null;

  // Step 3: Byte-for-byte comparison of canonical full JSON and divergence isolation.
  for (const check of checks) {
    // A wholly missing own case has no foreign record to attach to; pin the
    // structural failure onto the first check so it can never pass silently.
    const affectedByDuplicate = duplicateForeignNames.includes(check.name);
    const carriesMissingName = missingOwnNames.length > 0 && check === checks[0];
    if (structureDivergence !== null && (affectedByDuplicate || carriesMissingName)) {
      check.identical = false;
      check.firstDivergence = {
        path: "(record names)",
        expected: ownNames,
        actual: foreignNames,
        message: structureDivergence,
      };
      continue;
    }

    const foreignRecord = foreignRecords.find((r) => r.name === check.name);
    const ownRecord = ownMap.get(check.name);
    const ownTransportedRecord = ownTransportedMap.get(check.name);

    check.nonFiniteLocalPaths = ownRecord === undefined ? [] : collectNonFinitePaths(ownRecord);

    if (foreignRecord === undefined || ownRecord === undefined || ownTransportedRecord === undefined) {
      check.firstDivergence = {
        path: "(record)",
        expected: foreignRecord !== undefined ? check.name : undefined,
        actual: ownRecord !== undefined ? check.name : undefined,
        message: "record matching failure across runtimes",
      };
      continue;
    }

    const foreignCanonical = canonicalFullJson(foreignRecord);
    const ownCanonical = canonicalFullJson(ownTransportedRecord);

    if (foreignCanonical === ownCanonical) {
      check.identical = true;
      check.firstDivergence = null;
    } else {
      check.identical = false;
      check.firstDivergence = findFirstDivergence(foreignRecord, ownTransportedRecord);
    }
  }

  return checks;
}

export function buildRecordsJson(): string {
  return JSON.stringify(buildRecords());
}

export type ArchiveCheckTimings = {
  runMs: number[];
  medianMs: number;
  p95Ms: number;
  allAccepted: boolean;
};

/**
 * Measures the archive-profile reference check in the current runtime: builds
 * the archived sample once outside the timed region, then runs `runs` checks
 * with an empty content memo. Timings come from performance.now(), which
 * exists in both Node and Chromium, so the same helper powers both sides of
 * the replay gate. A failed run is recorded in allAccepted but never thrown;
 * the timings are diagnostics only.
 */
export function measureArchiveCheckTimings(runs: number): ArchiveCheckTimings {
  const sample = recoverySectionSample({ draws: "archived" });
  const runMs: number[] = [];
  let allAccepted = true;
  for (let index = 0; index < runs; index += 1) {
    clearSourceRecoveryMemo();
    const start = performance.now();
    const result = validateSourceRecovery(sample.section, sample.measuredSource);
    runMs.push(performance.now() - start);
    if (!result.ok) allAccepted = false;
  }
  const sorted = [...runMs].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const medianMs =
    sorted.length % 2 === 1 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
  const p95Ms =
    sorted.length === 0 ? 0 : sorted[Math.min(sorted.length - 1, Math.ceil(0.95 * sorted.length) - 1)]!;
  return { runMs, medianMs, p95Ms, allAccepted };
}

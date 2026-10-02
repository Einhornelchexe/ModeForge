import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import test from "node:test";
import {
  causticHandoffIdentity,
  runModeForgeProjectWithEnvelope,
  type BeamlineComponent,
  type ModeForgeProject,
} from "../../packages/api/src/index.ts";
import { computeSim } from "../../apps/web/src/compute.ts";
import { mutateProject, type AppState } from "../../apps/web/src/state.ts";
import { canonicalRecoveryEvidenceDigest } from "../../packages/caustic/src/recovery-coupling.ts";
import type { SourceRecoveryProjectSection, StoredRecoveryCalculated } from "../../packages/caustic/src/recovery-contracts.ts";
import { sourceRecoveryReplayCounts } from "../../packages/caustic/src/recovery-project.ts";
import { recoverySectionSample, restampRecovery } from "./recovery-section-fixture.ts";

// ============================================================================
// 5-B5 (Plan/MESSSTRECKE_RUECKRECHNUNG_STUFE5 v4, "Messbare Abnahme 5-B5"):
// the production edit path `mutateProject` with the adopted example source -
// its own 2048-draw archive - and one free space alternating 100/101 mm.
//
// The assertions are the COUNTS, read where the model gate, the ensemble run
// and the stand-alone nominal run are started (not where the memo answers):
// an unchanged JSON clone costs none of them, and a changed evidence body, fit
// stamp, sampling declaration or calculation version is never answered from
// the memo. Times are logged as diagnostics only - a unit suite on a shared
// machine is no place for a hard millisecond bound; the protocol records them.
// ============================================================================

type Counts = ReturnType<typeof sourceRecoveryReplayCounts>;

function delta(before: Counts): { model: number; ensemble: number; nominal: number; hits: number } {
  const now = sourceRecoveryReplayCounts();
  return {
    model: now.modelRuns - before.modelRuns,
    ensemble: now.ensembleRuns - before.ensembleRuns,
    nominal: now.nominalRuns - before.nominalRuns,
    hits: now.memoHits - before.memoHits,
  };
}

function percentile(sorted: readonly number[], p: number): number {
  return sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)];
}

function freeSpace(lengthMm: number): BeamlineComponent[] {
  return [{ id: "fs1", kind: "free-space", lengthMm }];
}

/** The adopted example source as the project holds it after the card's adoption. */
function adoptedProject(): ModeForgeProject {
  const sample = recoverySectionSample({ draws: "archived" });
  assert.ok(sample.beam !== null, `the example record has to release a source: ${sample.factoryReasons.join(", ")}`);
  return {
    version: "0.1",
    beam: sample.beam,
    beamline: freeSpace(100),
    measuredSource: sample.measuredSource,
    sourceRecovery: sample.section,
  } as ModeForgeProject;
}

function recoveredOf(project: ModeForgeProject): StoredRecoveryCalculated {
  const recovered = (project.sourceRecovery as SourceRecoveryProjectSection).recovered;
  if (recovered === null || recovered.status !== "calculated") throw new Error("expected a calculated record");
  return recovered;
}

/** Keeps the active beam the stored one, so only the recalculation can object. */
function adoptStoredBeam(project: ModeForgeProject): void {
  project.beam = structuredClone(recoveredOf(project).beam) as ModeForgeProject["beam"];
}

test("5-B5: unchanged JSON clones through mutateProject cost no model, ensemble or nominal run", (t) => {
  let project = adoptedProject();
  const archiveBytes = Buffer.byteLength(JSON.stringify(project));

  const coldStart = performance.now();
  project = mutateProject(project, (p) => {
    (p.beamline[0] as { lengthMm: number }).lengthMm = 101;
  }).project;
  const coldMs = performance.now() - coldStart;

  const edit = (index: number): number => {
    const start = performance.now();
    const next = mutateProject(project, (p) => {
      (p.beamline[0] as { lengthMm: number }).lengthMm = index % 2 === 0 ? 100 : 101;
    });
    const elapsed = performance.now() - start;
    assert.equal(next.provenanceDetached, false, "a free-space edit detached the adopted source");
    const provenance = (next.project.beam as { provenance?: { plane?: string } }).provenance;
    assert.equal(provenance?.plane, "recovered");
    project = next.project;
    return elapsed;
  };

  for (let index = 0; index < 5; index += 1) edit(index);
  const before = sourceRecoveryReplayCounts();
  const times: number[] = [];
  for (let index = 0; index < 30; index += 1) times.push(edit(index));
  const runs = delta(before);

  // Two identity checks per edit (previous and next project, a JSON clone),
  // each one memo hit - and not a single recalculation.
  assert.deepEqual(runs, { model: 0, ensemble: 0, nominal: 0, hits: 60 });

  times.sort((a, b) => a - b);
  t.diagnostic(
    `node ${process.version} ${process.platform} ${process.arch}: archive ${archiveBytes} bytes, cold ${coldMs.toFixed(1)} ms, ` +
      `warm median ${percentile(times, 0.5).toFixed(1)} ms, p95 ${percentile(times, 0.95).toFixed(1)} ms over ${times.length} edits`,
  );
});

test("5-B5: a changed evidence body, fit stamp, sampling or calculation version is never answered from the memo", () => {
  const base = adoptedProject();
  // Warm the unchanged content first, so a hit would be possible at all.
  assert.notEqual(causticHandoffIdentity(base), null, "the adopted example has to carry a coupled handoff");

  const cases: { name: string; edit: (p: ModeForgeProject) => void; recalculates: "model" | "ensemble" | "none" }[] = [
    {
      name: "evidence body (one frame moment, digests re-stamped)",
      recalculates: "model",
      edit: (p) => {
        const section = p.sourceRecovery as SourceRecoveryProjectSection;
        const evidence = section.model.evidence;
        const lab = evidence.groups[0].frames[0].lab as { covXxMm2: number };
        lab.covXxMm2 *= 1.05;
        evidence.evidenceDigest = canonicalRecoveryEvidenceDigest(evidence);
        section.model.evidenceDigest = evidence.evidenceDigest;
        restampRecovery(section);
        adoptStoredBeam(p);
      },
    },
    {
      name: "fit stamp",
      recalculates: "none",
      edit: (p) => {
        const campaign = (p.measuredSource as { campaign: { fingerprint: string } }).campaign;
        campaign.fingerprint = `${campaign.fingerprint.slice(1)}0`;
      },
    },
    {
      name: "fit verdict behind its stamp",
      recalculates: "none",
      edit: (p) => {
        (p.measuredSource as { campaign: { x: { fitStatus: string } } }).campaign.x.fitStatus = "review";
      },
    },
    {
      name: "sampling declaration (digests re-stamped)",
      recalculates: "ensemble",
      edit: (p) => {
        const section = p.sourceRecovery as SourceRecoveryProjectSection;
        section.sampling = { ...section.sampling, measurementIndependenceConfirmed: false };
        restampRecovery(section);
        adoptStoredBeam(p);
      },
    },
    {
      name: "calculation version (digests re-stamped)",
      recalculates: "none",
      edit: (p) => {
        recoveredOf(p).calculationVersion = "2";
        restampRecovery(p.sourceRecovery as SourceRecoveryProjectSection);
        adoptStoredBeam(p);
      },
    },
  ];

  for (const entry of cases) {
    const before = sourceRecoveryReplayCounts();
    const next = mutateProject(base, entry.edit);
    const runs = delta(before);
    // Exactly one hit: the unchanged previous project. The changed one is checked.
    assert.equal(runs.hits, 1, `${entry.name}: the changed content was answered from the memo`);
    if (entry.recalculates === "model") assert.ok(runs.model >= 1, `${entry.name}: no model gate ran (${JSON.stringify(runs)})`);
    if (entry.recalculates === "ensemble") {
      assert.ok(runs.ensemble >= 1, `${entry.name}: no ensemble run (${JSON.stringify(runs)})`);
    }
    // And the check refuses: the changed record carries no coupled handoff.
    assert.equal(causticHandoffIdentity(next.project), null, `${entry.name}: the changed record was accepted`);
  }
});

test("5-B5: the beamline view checks an edited project once, and trusts no object between its two runs", () => {
  const project = adoptedProject();
  assert.notEqual(causticHandoffIdentity(project), null);
  const state = (p: ModeForgeProject): AppState => ({ project: p, pulseOn: false }) as unknown as AppState;

  // A new layout: the canonical and the envelope run share ONE source check.
  const edited = { ...structuredClone(project), beamline: freeSpace(137) } as ModeForgeProject;
  const before = sourceRecoveryReplayCounts();
  const sim = computeSim(state(edited));
  assert.deepEqual(sim.errors, []);
  assert.ok(sim.canonical !== null && sim.dense !== null);
  assert.deepEqual(delta(before), { model: 0, ensemble: 0, nominal: 0, hits: 1 });

  // A callback that swaps the caller's beam between the two runs changes
  // nothing that is simulated: both runs use the copy taken at the check.
  const honest = runModeForgeProjectWithEnvelope(structuredClone(edited), () => freeSpace(40));
  const swapped = structuredClone(edited);
  const tampered = runModeForgeProjectWithEnvelope(swapped, () => {
    const beam = swapped.beam as { d4SigmaDiameterXmm: number };
    beam.d4SigmaDiameterXmm += 1;
    return freeSpace(40);
  });
  assert.ok(honest.ok && tampered.ok);
  if (!honest.ok || !tampered.ok) return;
  assert.deepEqual(tampered.dense, honest.dense, "the envelope run simulated a beam nobody checked");
});

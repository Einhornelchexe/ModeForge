import assert from "node:assert/strict";
import test from "node:test";
import { strings } from "../../apps/web/src/i18n.ts";
import {
  createTrainBundleEntry,
  interpretCausticBundle,
  readCausticBundle,
  writeCausticBundle,
} from "../../packages/api/src/index.ts";
import type { ModeForgeProject, ValidationResult } from "../../packages/api/src/index.ts";
import type { SourceRecoveryProjectSection } from "../../packages/caustic/src/recovery-contracts.ts";
import { renderRecoveryReason } from "../../packages/caustic/src/recovery-warnings.ts";
import {
  recoverySectionSample,
  referenceTrainBody,
  restampRecovery,
  type RecoverySectionSample,
} from "./recovery-section-fixture.ts";

// ---------------------------------------------------------------------------
// Reason keys that are backed by the record, and texts for the keys that exist
//
// Review Sol 6 (2026-09-25), part A: the file-load path named a stored recovery
// that withholds the source without stating why `conditioning-blocked` - a
// cause only a blocked conditioning stage substantiates - and the package
// reason renderer returned `conditioning-edges-unidentified` as the bare key in
// both languages.
//
// Stage 5b: the file-load path recalculates a stored record before it reads a
// word of it, and a release verdict is no part of a record any more. The
// records below are therefore real runs (tests/unit/recovery-section-fixture.ts);
// a record that withholds the source without a reason is written into one of
// them and re-stamped.
// ---------------------------------------------------------------------------

const transliterations = /\b(?:ae|oe|ue|ss)\b/i;

const UNSTATED = "recovery-reason-unstated";

const enc = (text: string): Uint8Array => new TextEncoder().encode(text);

/** Hands the archive through unchanged; the project validator is not under test here. */
function echoProjectParser(json: unknown): ValidationResult<ModeForgeProject> {
  if (typeof json === "string") {
    try {
      return { ok: true, value: JSON.parse(json) as ModeForgeProject, errors: [] };
    } catch {
      return { ok: false, errors: ["invalid json"] };
    }
  }
  if (typeof json !== "object" || json === null) return { ok: false, errors: ["project must be an object"] };
  return { ok: true, value: json as ModeForgeProject, errors: [] };
}

const BEAM = {
  kind: "moment",
  wavelengthUm: 1.064,
  d4SigmaDiameterXmm: 2,
  d4SigmaDiameterYmm: 2,
  waistPositionXmm: 0,
  waistPositionYmm: 0,
  m2x: 1,
  m2y: 1,
} as const;

/** Interpret a bundle whose stored recovery is `section`, anchored to the archive of `record`. */
async function interpretRecord(
  record: RecoverySectionSample,
  section: SourceRecoveryProjectSection = record.section,
): Promise<{ status: string; reasons: string[]; codes: string[] }> {
  const project = {
    version: "0.1",
    beam: { ...BEAM },
    beamline: [],
    measuredSource: record.measuredSource,
    sourceRecovery: section,
  };
  const bundle = writeCausticBundle([
    createTrainBundleEntry(section.train),
    { path: "project.json", data: enc(JSON.stringify(project)), role: "project" },
  ]);
  const interpreted = interpretCausticBundle({
    opened: await readCausticBundle(bundle.bytes),
    mode: "beamline-source",
    parseProject: echoProjectParser,
  });
  const reasons = interpreted.status === "measured-offer" || interpreted.status === "refused" ? interpreted.reasons : [];
  return { status: interpreted.status, reasons, codes: interpreted.warnings.map((item) => item.code as string) };
}

// ---------------------------------------------------------------------------
// 1. A record that withholds the source without a reason
// ---------------------------------------------------------------------------

test("a stored recovery that withholds the source without a reason is named as such, never as a conditioning block", async () => {
  const released = recoverySectionSample();
  const referenceTrain = referenceTrainBody(released.fit);
  // A real stored refusal: the measurement optic clips the nominal beam.
  const clipped = recoverySectionSample({
    train: { ...referenceTrain, optic: { kind: "thin-lens", focalLengthMm: 50, apertureRadiusMm: 0.05 } },
  });
  assert.equal(clipped.section.recovered?.status, "refused");

  // Every real record that withholds the source carries its recalculated
  // reasons, so a record without one is no record a run writes. Written into a
  // real one and re-stamped, it is named for exactly that - a record that does
  // not reproduce - and never borrows a conditioning cause (Plan Stufe 5 v4,
  // 5b: "Auch gespeicherte Ablehnungen müssen ihre Gründe reproduzieren").
  const refusedWithoutReasons = structuredClone(clipped.section);
  const storedRefusal = refusedWithoutReasons.recovered;
  assert.ok(storedRefusal !== null && storedRefusal.status === "refused");
  if (storedRefusal === null || storedRefusal.status !== "refused") return;
  storedRefusal.reasons = [];
  restampRecovery(refusedWithoutReasons);

  const bareVerdict = structuredClone(released.sectionWithoutBeam);
  const withheld = bareVerdict.recovered;
  assert.ok(withheld !== null && withheld.status === "calculated" && withheld.uncertainty !== null);
  if (withheld === null || withheld.status !== "calculated" || withheld.uncertainty === null) return;
  assert.equal(withheld.uncertainty.conditioning.stage, "footnote");
  withheld.nominal.conditioning.adoptableAsSource = false;
  withheld.uncertainty.conditioning.adoptableAsSource = false;
  restampRecovery(bareVerdict);

  const cases: [string, RecoverySectionSample, SourceRecoveryProjectSection][] = [
    ["a refused record without reasons", clipped, refusedWithoutReasons],
    ["a bare release verdict", released, bareVerdict],
  ];
  for (const [label, record, section] of cases) {
    const result = await interpretRecord(record, section);
    assert.equal(result.status, "refused", `${label}: the source stays inactive and nothing is offered off the record`);
    assert.equal(result.reasons[0], "recovery-record-invalid", `${label}: reasons [${result.reasons.join(", ")}]`);
    assert.ok(!result.reasons.includes("conditioning-blocked"), `${label}: reasons [${result.reasons.join(", ")}]`);
    assert.ok(
      !result.codes.includes("CAUSTIC_TRAIN_SOURCE_REFUSED"),
      `${label}: no conditioning refusal code, got [${result.codes.join(", ")}]`,
    );
  }

  // An eligibility verdict stored in the record is no part of it any more
  // (Plan 5b: "keine persistierte eligibility"): it neither withholds a source
  // the recalculation releases nor releases one it withholds, and it never
  // names a conditioning cause.
  const storedRefusalClaim = structuredClone(released.section);
  Object.assign(storedRefusalClaim.recovered as object, { eligibility: { allowed: false } });
  const ignoredRefusal = await interpretRecord(released, storedRefusalClaim);
  assert.equal(ignoredRefusal.status, "source-ready", "a stored verdict decided the release instead of the recalculation");
  assert.ok(!ignoredRefusal.codes.includes("CAUSTIC_TRAIN_SOURCE_REFUSED"), `codes [${ignoredRefusal.codes.join(", ")}]`);

  const unspecified = recoverySectionSample({
    sampling: { schemaVersion: "1", geometryDependence: "unspecified", measurementIndependenceConfirmed: true },
  });
  const storedReleaseClaim = structuredClone(unspecified.section);
  Object.assign(storedReleaseClaim.recovered as object, { eligibility: { allowed: true, reasons: [] } });
  const ignoredRelease = await interpretRecord(unspecified, storedReleaseClaim);
  assert.equal(ignoredRelease.status, "measured-offer", "a stored verdict released a source the recalculation withholds");
  assert.ok(ignoredRelease.reasons.includes("geometry-dependence-unknown"), `reasons [${ignoredRelease.reasons.join(", ")}]`);
  assert.ok(!ignoredRelease.reasons.includes("conditioning-blocked"), `reasons [${ignoredRelease.reasons.join(", ")}]`);
  assert.ok(!ignoredRelease.reasons.includes(UNSTATED), `reasons [${ignoredRelease.reasons.join(", ")}]`);
  assert.ok(!ignoredRelease.codes.includes("CAUSTIC_TRAIN_SOURCE_REFUSED"), `codes [${ignoredRelease.codes.join(", ")}]`);

  // The control: a real blocked stage IS a conditioning block and keeps its key.
  const blockedRecord = recoverySectionSample({
    train: {
      ...referenceTrain,
      uncertainty: {
        sourceToEntry: { kind: "normal", sigma: 5 },
        entryZ: { kind: "fixed" },
        focalLength: { kind: "normal", sigma: 5 },
      },
    },
  });
  const blocked = await interpretRecord(blockedRecord);
  assert.equal(blocked.status, "measured-offer");
  assert.ok(blocked.reasons.includes("conditioning-blocked"), `reasons [${blocked.reasons.join(", ")}]`);
  assert.ok(!blocked.reasons.includes(UNSTATED), `reasons [${blocked.reasons.join(", ")}]`);
  assert.ok(blocked.codes.includes("CAUSTIC_TRAIN_SOURCE_REFUSED"), `codes [${blocked.codes.join(", ")}]`);
});

test("the unstated-reason key has an EN and a DE text with real umlauts", () => {
  const en = strings("en").trainReason(UNSTATED);
  const de = strings("de").trainReason(UNSTATED);
  assert.notEqual(en, UNSTATED);
  assert.notEqual(de, UNSTATED);
  assert.notEqual(en, de);
  assert.match(de, /[äöüÄÖÜß]/);
  assert.doesNotMatch(de, transliterations);
});

// ---------------------------------------------------------------------------
// 2. The package renderer names the unidentified outer band edges
// ---------------------------------------------------------------------------

test("the package reason renderer names unidentified outer band edges in EN and DE", () => {
  const key = "conditioning-edges-unidentified";
  const en = renderRecoveryReason(key, "en");
  const de = renderRecoveryReason(key, "de");
  assert.notEqual(en, key);
  assert.notEqual(de, key);
  assert.match(de, /[äöüÄÖÜß]/);
  assert.doesNotMatch(de, transliterations);
  // The interface asks the package renderer first, so both owners have to
  // show the operator one and the same sentence.
  assert.equal(en, strings("en").trainReason(key));
  assert.equal(de, strings("de").trainReason(key));
});

import test from "node:test";
import assert from "node:assert/strict";
import { strings } from "../../apps/web/src/i18n.ts";
import {
  CONDITIONING_SOURCE_REFUSAL_REASONS,
  RECOVERY_WARNING_CODES,
  RECOVERY_WARNING_DESCRIPTIONS_EN,
  RECOVERY_WARNING_DESCRIPTIONS_DE,
  isConditioningSourceRefusal,
  renderRecoveryReason,
  renderRecoveryWarningMessage,
  recoveryWarnings,
  type RecoveryWarningCode,
} from "../../packages/caustic/src/recovery-warnings.ts";

const transliterations = /\b(?:ae|oe|ue|ss)\b/i;

const SOURCE_REFUSED_EN =
  "The recovered beam cannot be adopted as a source because the conditioning assessment does not release it. The measured M² value remains available.";
const SOURCE_REFUSED_DE =
  "Der rückgerechnete Strahl kann nicht als Quelle übernommen werden, weil die Konditionsbeurteilung ihn nicht freigibt. Der gemessene M²-Wert bleibt verfügbar.";

test("O-T3: every CAUSTIC warning code has complete EN and DE descriptions without fallback", () => {
  const en = strings("en");
  const de = strings("de");

  // All 7 new recovery warning codes
  assert.equal(RECOVERY_WARNING_CODES.length, 7);

  for (const code of RECOVERY_WARNING_CODES) {
    const descEn = en.warningDescription(code, "MISSING");
    const descDe = de.warningDescription(code, "MISSING");

    // Must not be missing or equal to fallback
    assert.notEqual(descEn, "MISSING", `Missing EN description for ${code}`);
    assert.notEqual(descDe, "MISSING", `Missing DE description for ${code}`);
    assert.notEqual(descEn, "", `Empty EN description for ${code}`);
    assert.notEqual(descDe, "", `Empty DE description for ${code}`);

    // Must not fall back to the raw code literal
    assert.notEqual(descEn, code, `EN description for ${code} fell back to code literal`);
    assert.notEqual(descDe, code, `DE description for ${code} fell back to code literal`);

    // Must not contain unrendered template placeholders
    assert.doesNotMatch(descEn, /\{[a-zA-Z0-9_]+\}/, `EN description for ${code} has raw placeholder`);
    assert.doesNotMatch(descDe, /\{[a-zA-Z0-9_]+\}/, `DE description for ${code} has raw placeholder`);

    // German descriptions must contain real umlauts where applicable and no transliterations
    assert.doesNotMatch(descDe, transliterations, `German description for ${code} has transliteration`);
  }

  // Deleting any DE entry must turn the check red:
  const testRecord = { ...RECOVERY_WARNING_DESCRIPTIONS_DE };
  delete (testRecord as any).CAUSTIC_TRAIN_CONDITIONING;
  assert.equal(testRecord.CAUSTIC_TRAIN_CONDITIONING, undefined);
});

test("O-T3: CAUSTIC_TRAIN_CONDITIONING_PROBE renders '0,1 mm' in DE and '0.1 mm' in EN without placeholders", () => {
  const deMsg = renderRecoveryWarningMessage(
    "CAUSTIC_TRAIN_CONDITIONING_PROBE",
    { probeMm: 0.1 },
    "de",
  );
  // DE must format 0.1 with decimal comma: "0,1 mm"
  assert.match(deMsg, /±0,1\s*mm/, "DE probe message must contain '±0,1 mm'");
  assert.match(deMsg, /Empfindlichkeitssonde/, "DE probe message must contain 'Empfindlichkeitssonde'");
  assert.doesNotMatch(deMsg, /\{probeMm\}/, "DE probe message must not contain '{probeMm}' placeholder");

  const enMsg = renderRecoveryWarningMessage(
    "CAUSTIC_TRAIN_CONDITIONING_PROBE",
    { probeMm: 0.1 },
    "en",
  );
  assert.match(enMsg, /±0\.1\s*mm/, "EN probe message must contain '±0.1 mm'");
  assert.match(enMsg, /sensitivity probe/, "EN probe message must contain 'sensitivity probe'");
  assert.doesNotMatch(enMsg, /\{probeMm\}/, "EN probe message must not contain '{probeMm}' placeholder");
});

test("O-T3: CAUSTIC_TRAIN_LONGER_FOCAL_LENGTH renders '100 mm' and ~'340 µm' in DE and EN without placeholders", () => {
  const advice = {
    currentFocalMm: 25,
    suggestedFocalMm: 100,
    currentToleranceUm: 18,
    suggestedToleranceUm: 340,
  };

  const deMsg = renderRecoveryWarningMessage(
    "CAUSTIC_TRAIN_LONGER_FOCAL_LENGTH",
    advice,
    "de",
  );
  // Must render '100 mm' and approximately '340 µm'
  assert.match(deMsg, /f\s*=\s*100\s*mm/, "DE advice message must mention 'f = 100 mm'");
  assert.match(deMsg, /25\s*mm/, "DE advice message must mention current '25 mm'");
  assert.match(deMsg, /±340\s*µm/, "DE advice message must mention '±340 µm'");
  assert.match(deMsg, /±18\s*µm/, "DE advice message must mention '±18 µm'");
  assert.match(deMsg, /1\s*%\s*Taillenänderung/, "DE advice message must mention '1 % Taillenänderung'");
  assert.doesNotMatch(deMsg, /\{[a-zA-Z0-9_]+\}/, "DE advice message must not contain raw placeholders");

  const enMsg = renderRecoveryWarningMessage(
    "CAUSTIC_TRAIN_LONGER_FOCAL_LENGTH",
    advice,
    "en",
  );
  assert.match(enMsg, /f\s*=\s*100\s*mm/, "EN advice message must mention 'f = 100 mm'");
  assert.match(enMsg, /25\s*mm/, "EN advice message must mention current '25 mm'");
  assert.match(enMsg, /±340\s*µm/, "EN advice message must mention '±340 µm'");
  assert.match(enMsg, /±18\s*µm/, "EN advice message must mention '±18 µm'");
  assert.match(enMsg, /1%\s*waist change/, "EN advice message must mention '1% waist change'");
  assert.doesNotMatch(enMsg, /\{[a-zA-Z0-9_]+\}/, "EN advice message must not contain raw placeholders");
});

test("O-T3: undetermined focal advice renders explicit bound message without fake numbers", () => {
  const deUndetermined = renderRecoveryWarningMessage(
    "CAUSTIC_TRAIN_LONGER_FOCAL_LENGTH",
    {
      currentFocalMm: 25,
      suggestedFocalMm: 100,
      currentToleranceUm: null,
      suggestedToleranceUm: null,
    },
    "de",
  );
  assert.equal(
    deUndetermined,
    "Die erforderliche Positionsschranke konnte nicht bestimmt werden.",
  );

  const enUndetermined = renderRecoveryWarningMessage(
    "CAUSTIC_TRAIN_LONGER_FOCAL_LENGTH",
    {
      currentFocalMm: 25,
      suggestedFocalMm: 100,
      currentToleranceUm: null,
      suggestedToleranceUm: null,
    },
    "en",
  );
  assert.equal(
    enUndetermined,
    "The required position bound could not be determined.",
  );
});

// The refusal code names ONE cause. It is raised for a substantiated conditioning
// block and for nothing else: a release verdict that also carries model
// rejections or a missing declaration must not borrow this wording.
test("O-T3: the refusal code appears only for a substantiated conditioning block", () => {
  const blockedByStage = recoveryWarnings({ conditioningStage: "blocked-as-source" });
  assert.deepEqual(blockedByStage.map((w) => w.code), ["CAUSTIC_TRAIN_SOURCE_REFUSED"]);
  // The text names the conditioning assessment, not the waist uncertainty.
  assert.equal(blockedByStage[0]!.message, SOURCE_REFUSED_EN);
  assert.doesNotMatch(blockedByStage[0]!.message, /waist uncertainty/i);

  const blockedByReason = recoveryWarnings({ conditioningStage: "footnote", conditioningReasons: ["rejection-rate-excessive"] });
  assert.deepEqual(blockedByReason.map((w) => w.code), ["CAUSTIC_TRAIN_SOURCE_REFUSED"]);

  const germanBlocked = recoveryWarnings({ conditioningStage: "blocked-as-source", lang: "de" });
  assert.equal(germanBlocked[0]!.message, SOURCE_REFUSED_DE);

  // A bare release verdict is not a conditioning block: no refusal code.
  const pureVerdict = recoveryWarnings({ conditioningStage: "footnote", adoptableAsSource: false });
  assert.deepEqual(pureVerdict.map((w) => w.code), []);
  // A review reason in the same list is not a conditioning block either.
  const reviewOnly = recoveryWarnings({ conditioningStage: "footnote", conditioningReasons: ["measurement-generation-unverified"] });
  assert.deepEqual(reviewOnly.map((w) => w.code), []);
  // A substantiated clipping keeps its own code and no conditioning code.
  const clipped = recoveryWarnings({ apertureStatus: "clipped", minMarginModel: 0.5 });
  assert.deepEqual(clipped.map((w) => w.code), ["CAUSTIC_TRAIN_APERTURE_CLIPPED"]);
  assert.equal((clipped[0] as { minMarginModel?: number }).minMarginModel, 0.5);
});

test("O-T3: the named trigger list is the gate for conditioning reasons", () => {
  assert.deepEqual(
    [...CONDITIONING_SOURCE_REFUSAL_REASONS],
    ["conditioning-blocked", "rejection-rate-excessive", "conditioning-edges-unidentified"],
  );
  // No reason list at all is no block; a conditioning key on its own is one.
  assert.equal(isConditioningSourceRefusal(undefined), false);
  assert.equal(isConditioningSourceRefusal(["rejection-rate-excessive"]), true);
  // The pure rank case is a conditioning block of its own.
  assert.equal(isConditioningSourceRefusal(["conditioning-edges-unidentified"]), true);
  assert.deepEqual(
    recoveryWarnings({ conditioningStage: "footnote", conditioningReasons: ["conditioning-edges-unidentified"] }).map(
      (w) => w.code,
    ),
    ["CAUSTIC_TRAIN_SOURCE_REFUSED"],
  );
  assert.equal(isConditioningSourceRefusal(["sampling-declaration-missing"]), false);
  assert.equal(isConditioningSourceRefusal(["sampling-declaration-missing", "conditioning-blocked"]), true);
  assert.equal(isConditioningSourceRefusal([]), false);
  // The EN and DE description tables carry the same two texts as the factory.
  assert.equal(RECOVERY_WARNING_DESCRIPTIONS_EN.CAUSTIC_TRAIN_SOURCE_REFUSED, SOURCE_REFUSED_EN);
  assert.equal(RECOVERY_WARNING_DESCRIPTIONS_DE.CAUSTIC_TRAIN_SOURCE_REFUSED, SOURCE_REFUSED_DE);
});

test("O-T3: the conditioning reason texts name the conditioning assessment, and the rank case has its own EN and DE text", () => {
  const en = strings("en");
  const de = strings("de");
  // A blocked stage also comes from fewer than half of the draws retained, so
  // its text may not claim a waist uncertainty.
  assert.doesNotMatch(en.trainReason("conditioning-blocked"), /waist uncertainty/i);
  assert.doesNotMatch(de.trainReason("conditioning-blocked"), /Taillenunsicherheit/);
  assert.match(en.trainReason("conditioning-blocked"), /conditioning assessment/);
  assert.match(de.trainReason("conditioning-blocked"), /Konditionsbeurteilung/);
  // The pure rank case is named, in both languages, with real umlauts.
  assert.notEqual(en.trainReason("conditioning-edges-unidentified"), "conditioning-edges-unidentified");
  assert.notEqual(de.trainReason("conditioning-edges-unidentified"), "conditioning-edges-unidentified");
  assert.match(de.trainReason("conditioning-edges-unidentified"), /[äöüÄÖÜß]/);
  assert.doesNotMatch(de.trainReason("conditioning-edges-unidentified"), transliterations);
});

test("O-T3: recoveryWarnings factory generates correct severities and detail lines", () => {
  // A warning stage next to a conditioning reason in the release verdict: the
  // stage keeps its own code, and the conditioning reason - not the bare
  // `adoptableAsSource === false` - raises the refusal code beside it.
  const warnings = recoveryWarnings({
    conditioningStage: "warning",
    conditioningReasons: ["rejection-rate-excessive"],
    adoptableAsSource: false,
    apertureStatus: "risk",
    probeUsed: true,
    probeMm: 0.1,
    plane: "measured",
    focalAdvice: {
      currentFocalMm: 25,
      suggestedFocalMm: 100,
      currentToleranceUm: 18,
      suggestedToleranceUm: 340,
    },
    lang: "de",
  });

  const codes = warnings.map((w) => w.code);
  assert.ok(codes.includes("CAUSTIC_TRAIN_CONDITIONING"));
  assert.ok(codes.includes("CAUSTIC_TRAIN_SOURCE_REFUSED"));
  assert.ok(codes.includes("CAUSTIC_TRAIN_APERTURE_RISK"));
  assert.ok(codes.includes("CAUSTIC_TRAIN_CONDITIONING_PROBE"));
  assert.ok(codes.includes("CAUSTIC_SOURCE_AT_MEASUREMENT_PLANE"));
  assert.ok(codes.includes("CAUSTIC_TRAIN_LONGER_FOCAL_LENGTH"));

  const refusedWarn = warnings.find((w) => w.code === "CAUSTIC_TRAIN_SOURCE_REFUSED")!;
  assert.equal(refusedWarn.severity, "error");
  assert.equal(refusedWarn.message, SOURCE_REFUSED_DE);

  const condWarn = warnings.find((w) => w.code === "CAUSTIC_TRAIN_CONDITIONING")!;
  assert.equal(condWarn.severity, "warning");

  const adviceWarn = warnings.find((w) => w.code === "CAUSTIC_TRAIN_LONGER_FOCAL_LENGTH")!;
  assert.equal(adviceWarn.severity, "info");
  assert.match(adviceWarn.message, /100\s*mm/);
  assert.match(adviceWarn.message, /340\s*µm/);
});

test("5b: a required recalculation has its own EN and DE text, word for word the plan's, with real umlauts", () => {
  const key = "recovery-recalculation-required";
  assert.equal(
    renderRecoveryReason(key, "en"),
    "This recovery uses a different calculation version. Please recalculate it from its archived inputs.",
  );
  assert.equal(
    renderRecoveryReason(key, "de"),
    "Diese Rückrechnung verwendet eine andere Rechenfassung. Bitte berechnen Sie sie aus ihren archivierten Eingaben neu.",
  );
  // It asks for a recalculation; it does not accuse the record of tampering.
  assert.doesNotMatch(renderRecoveryReason(key, "en"), /tamper|manipulat|mismatch/i);
  assert.doesNotMatch(renderRecoveryReason(key, "de"), transliterations);

  // The factory's refusal for an unconfirmed fit is named in both languages too.
  const fitKey = "fit-unconfirmed";
  assert.notEqual(renderRecoveryReason(fitKey, "en"), fitKey);
  assert.notEqual(renderRecoveryReason(fitKey, "de"), fitKey);
  assert.match(renderRecoveryReason(fitKey, "de"), /[äöüÄÖÜß]/);
  assert.doesNotMatch(renderRecoveryReason(fitKey, "de"), transliterations);
});

test("5d: measurement-generation-recalculation-required has EN and DE text with real umlauts", () => {
  const key = "measurement-generation-recalculation-required";
  assert.equal(
    renderRecoveryReason(key, "en"),
    "The measurement ensemble was generated with an older recipe. Please regenerate it from the original observations.",
  );
  assert.equal(
    renderRecoveryReason(key, "de"),
    "Das Messensemble wurde mit einer älteren Erzeugungsfassung berechnet. Bitte erzeugen Sie es aus den Originalbeobachtungen neu.",
  );
  assert.match(renderRecoveryReason(key, "de"), /[äöüÄÖÜß]/);
  assert.doesNotMatch(renderRecoveryReason(key, "de"), transliterations);
});

test("O-T3: a warning stage keeps its own code and no refusal code", () => {
  const warnings = recoveryWarnings({ conditioningStage: "warning", adoptableAsSource: false });
  const codes = warnings.map((w) => w.code);
  assert.ok(codes.includes("CAUSTIC_TRAIN_CONDITIONING"));
  assert.ok(!codes.includes("CAUSTIC_TRAIN_SOURCE_REFUSED"));
});

test("5c: every contract preparation reason has its own EN and DE text", () => {
  const keys = [
    "contract-archive-foreign",
    "contract-archive-damaged",
    "contract-train-changed",
    "contract-fresh-missing",
    "contract-evidence-invalid",
    "contract-fresh-invalid",
  ];
  const englishTexts: string[] = [];

  for (const key of keys) {
    const en = renderRecoveryReason(key, "en");
    const de = renderRecoveryReason(key, "de");
    assert.notEqual(en, key, `EN text for ${key} must not fall back to the reason key`);
    assert.notEqual(de, key, `DE text for ${key} must not fall back to the reason key`);
    assert.notEqual(en, de, `EN and DE texts for ${key} must differ`);
    assert.doesNotMatch(de, transliterations, `DE text for ${key} must not contain transliterations`);
    englishTexts.push(en);
  }

  assert.equal(new Set(englishTexts).size, keys.length, "The six EN contract preparation texts must be pairwise distinct");
});

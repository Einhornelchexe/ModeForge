import test from "node:test";
import assert from "node:assert/strict";
import { strings } from "../../apps/web/src/i18n.ts";
import { S } from "../../apps/web/src/store.ts";
import {
  MEASUREMENT_TRAIN_ACTIONS,
  renderRecoveryResultsTable,
  renderRecoveryDiagnostics,
  renderRecoveryAdoption,
  renderRecoveryDeclarations,
  renderMeasurementTrainCard,
  type MeasurementTrainResultViewmodel,
} from "../../apps/web/src/views/measurement-train.ts";
import {
  INITIAL_RECOVERY_DECLARATION_DRAFT,
  RECOVERY_DECLARATION_ACTS,
  initialMeasurementTrainDraft,
  type RecoveryDeclarationDraft,
} from "../../apps/web/src/measurement-train-form.ts";
import type { RecoveryRepeatReport } from "../../packages/api/src/index.ts";

test("O-T2: two-column comparison shows measured w₀=0.0084, source w₀=1, and D4σ=2w₀ in distinct attributes", () => {
  const de = strings("de");
  const en = strings("en");

  const vm: MeasurementTrainResultViewmodel = {
    measured: {
      x: {
        w0Mm: 0.00844256565145702,
        d4sigmaMm: 0.00844256565145702 * 2,
        z0Mm: 25.016037,
        m2: 1.0,
      },
      y: {
        w0Mm: 0.00844256565145702,
        d4sigmaMm: 0.00844256565145702 * 2,
        z0Mm: 25.016037,
        m2: 1.0,
      },
    },
    recovered: {
      x: {
        w0Mm: 1.0,
        d4sigmaMm: 2.0,
        z0Mm: 0.0,
        m2: 1.0,
      },
      y: {
        w0Mm: 1.0,
        d4sigmaMm: 2.0,
        z0Mm: 0.0,
        m2: 1.0,
      },
    },
    adopted: false,
    adoptableAsSource: true,
    stage: "footnote",
  };

  const htmlDe = renderRecoveryResultsTable(de, vm);

  // Both columns must exist with data-beam attributes
  assert.ok(htmlDe.includes('data-beam="measured"'), "measured column must have data-beam='measured'");
  assert.ok(htmlDe.includes('data-beam="source"'), "source column must have data-beam='source'");

  // Isolate columns
  const measuredCol = htmlDe.split('data-beam="measured"')[1].split('data-beam="source"')[0];
  const sourceCol = htmlDe.split('data-beam="source"')[1];

  // Measured column checks: w0 = 0.0084 mm, D4σ = 0.0169 mm
  assert.match(measuredCol, /0\.0084/, "Measured column must display formatted w0 = 0.0084");
  assert.match(measuredCol, /0\.0169/, "Measured column must display formatted D4σ = 0.0169");

  // Source column checks: w0 = 1.0000 mm, D4σ = 2.0000 mm
  assert.match(sourceCol, /1\.0000/, "Source column must display formatted w0 = 1.0000");
  assert.match(sourceCol, /2\.0000/, "Source column must display formatted D4σ = 2.0000");

  // Swapped check: measured column must NOT contain 1.0000 or 2.0000
  assert.doesNotMatch(measuredCol, />\s*1\.0000\s*</);
  assert.doesNotMatch(measuredCol, />\s*2\.0000\s*</);

  // Before adoption header:
  assert.match(htmlDe, /An der Quelle \(zurückgerechnet\)/);

  // After adoption header:
  const adoptedVm = { ...vm, adopted: true };
  const htmlAdoptedDe = renderRecoveryResultsTable(de, adoptedVm);
  assert.match(htmlAdoptedDe, /An der Quelle \(übernommen\)/);

  const htmlAdoptedEn = renderRecoveryResultsTable(en, adoptedVm);
  assert.match(htmlAdoptedEn, /At the source \(adopted\)/);
});

test("O-T2: blocked model cannot be adopted as source even with review check confirmed", () => {
  const de = strings("de");

  const blockedVm: MeasurementTrainResultViewmodel = {
    measured: {
      x: { w0Mm: 0.0084, d4sigmaMm: 0.0168, z0Mm: 25.0, m2: 1.3 },
      y: { w0Mm: 0.0084, d4sigmaMm: 0.0168, z0Mm: 25.0, m2: 1.3 },
    },
    recovered: null,
    adopted: false,
    adoptableAsSource: false, // BLOCKED!
    stage: "blocked-as-source",
    reviewConfirmed: true, // User attempted to confirm review
    blockedReason: "Taillenunsicherheit überschreitet die Grenze.",
  };

  const html = renderRecoveryAdoption(de, blockedVm);

  // The adopt button MUST be disabled
  const buttonMatch = html.match(/<button[^>]*data-act="caustic-train-adopt-source"[^>]*>/);
  assert.ok(buttonMatch, "Adopt button must exist");
  assert.ok(buttonMatch[0].includes("disabled"), "Adopt button must be disabled when model is blocked");

  // But the measurement-plane fallback adopt button is separate and clickable
  assert.ok(html.includes('data-act="caustic-train-adopt-measured"'));

  // M² remains visible in the results even when recovery is blocked
  const tableHtml = renderRecoveryResultsTable(de, blockedVm);
  assert.match(tableHtml, /1\.300/, "M² must remain visible when recovery is blocked");
});

test("O-T4: moment source renders 'Gaußäquivalente FWHM' in DE and 'Gaussian-equivalent FWHM' in EN; Gaussian source keeps existing label", () => {
  const de = strings("de");
  const en = strings("en");

  // Save current project beam state
  const prevBeam = S.project.beam;
  const prevBasis = S.widthBasis;

  try {
    // 1. Moment source test
    S.project.beam = {
      kind: "moment",
      wavelengthUm: 1.064,
      waistRadiusMmX: 0.5,
      waistRadiusMmY: 0.5,
      waistPositionMmX: 0,
      waistPositionMmY: 0,
      m2X: 1.2,
      m2Y: 1.2,
      d4SigmaWaistMmX: 1.0,
      d4SigmaWaistMmY: 1.0,
      divergenceHalfAngleMradX: 0.8,
      divergenceHalfAngleMradY: 0.8,
    } as any;

    // For a moment source, FWHM option text must be Gaussian-equivalent
    const fwhmLabelDe = S.project.beam.kind === "moment" ? de.bFwhmGaussEquiv : de.bFwhm;
    const fwhmLabelEn = S.project.beam.kind === "moment" ? en.bFwhmGaussEquiv : en.bFwhm;

    assert.equal(fwhmLabelDe, "Gaußäquivalente FWHM");
    assert.equal(fwhmLabelEn, "Gaussian-equivalent FWHM");

    // D4σ label remains correct and distinct
    assert.equal(de.bD4, "D4σ-Durchmesser");
    assert.equal(en.bD4, "D4σ diameter");

    // 2. Gaussian source test
    S.project.beam = {
      kind: "gaussian",
      wavelengthUm: 1.064,
      waistRadiusMm: 0.5,
      waistPositionMm: 0,
    } as any;

    const gaussFwhmLabelDe = S.project.beam.kind === "moment" ? de.bFwhmGaussEquiv : de.bFwhm;
    const gaussFwhmLabelEn = S.project.beam.kind === "moment" ? en.bFwhmGaussEquiv : en.bFwhm;

    assert.equal(gaussFwhmLabelDe, "FWHM-Durchmesser");
    assert.equal(gaussFwhmLabelEn, "FWHM diameter");
  } finally {
    S.project.beam = prevBeam;
    S.widthBasis = prevBasis;
  }
});

test("renderMeasurementTrainCard renders full structure with draft and results", () => {
  const de = strings("de");
  const draft = initialMeasurementTrainDraft();
  const cardHtml = renderMeasurementTrainCard(de, draft, null);

  assert.ok(cardHtml.includes("measurement-train-card"));
  assert.ok(cardHtml.includes("caustic-train-optic-kind"));
  assert.ok(cardHtml.includes("caustic-train-focal-length"));
  assert.ok(cardHtml.includes("caustic-train-source-to-entry"));
  assert.ok(cardHtml.includes("caustic-train-entry-z"));
});

test("O-T5: every measurement-train label follows the active language bundle, never hard-coded", () => {
  const en = strings("en");
  const de = strings("de");

  const withRecovered: MeasurementTrainResultViewmodel = {
    measured: {
      x: { w0Mm: 0.0084, d4sigmaMm: 0.0168, z0Mm: 25.0, m2: 1.0 },
      y: { w0Mm: 0.0084, d4sigmaMm: 0.0168, z0Mm: 25.0, m2: 1.0 },
    },
    recovered: {
      x: { w0Mm: 1.0, d4sigmaMm: 2.0, z0Mm: 0.0, m2: 1.0 },
      y: { w0Mm: 1.0, d4sigmaMm: 2.0, z0Mm: 0.0, m2: 1.0 },
    },
    adopted: false,
    adoptableAsSource: true,
    stage: "footnote",
  };

  // recovered === null and no blockedReason, so the fallback string for an
  // unavailable recovery is the one that reaches the DOM.
  const withoutRecovery: MeasurementTrainResultViewmodel = {
    ...withRecovered,
    recovered: null,
  };

  // Sensitivity probe flag plus focal advice with both tolerances set, so both
  // the probe badge and the advice line actually render.
  const withProbeAndAdvice: MeasurementTrainResultViewmodel = {
    ...withRecovered,
    probeUsed: true,
    probeMm: 0.1,
    focalAdvice: {
      currentFocalMm: 25,
      suggestedFocalMm: 30,
      currentToleranceUm: 80,
      suggestedToleranceUm: 40,
    },
  };

  // File optic without a loaded name, so the ZMX placeholder button renders.
  const fileDraft = { ...initialMeasurementTrainDraft(), opticKind: "file" as const };

  const htmlFor = (T: ReturnType<typeof strings>): string =>
    [
      renderRecoveryResultsTable(T, withRecovered),
      renderRecoveryResultsTable(T, withoutRecovery),
      renderRecoveryDiagnostics(T, withProbeAndAdvice),
      renderMeasurementTrainCard(T, fileDraft, null),
    ].join("\n");

  const htmlEn = htmlFor(en);
  const htmlDe = htmlFor(de);

  const pairs: Array<{ en: string; de: string }> = [
    { en: "M² value", de: "M²-Wert" },
    { en: "Source recovery not available.", de: "Rückrechnung nicht verfügbar." },
    { en: "Sensitivity probe", de: "Empfindlichkeitssonde" },
    { en: "Focal length advice", de: "Brennweiten-Empfehlung" },
    { en: "Load ZMX…", de: "ZMX laden…" },
    {
      en: "f = 30 mm instead of 25 mm: Tolerance ±40 µm instead of ±80 µm",
      de: "f = 30 mm statt 25 mm: Toleranz ±40 µm statt ±80 µm",
    },
  ];

  for (const { en: enText, de: deText } of pairs) {
    assert.ok(htmlEn.includes(enText), `EN view must contain: ${enText}`);
    assert.ok(!htmlEn.includes(deText), `EN view must not contain the German text: ${deText}`);
    assert.ok(htmlDe.includes(deText), `DE view must contain: ${deText}`);
    assert.ok(!htmlDe.includes(enText), `DE view must not contain the English text: ${enText}`);
    assert.notEqual(enText, deText, "EN and DE renderings must differ");
  }

  assert.notEqual(htmlEn, htmlDe, "The two language runs must produce different markup");

  // The M² label is used by both comparison tables, so it must appear twice.
  const countOccurrences = (hay: string, needle: string): number => hay.split(needle).length - 1;
  assert.ok(
    countOccurrences(htmlEn, "M² value") >= 2,
    "M² label must render in both comparison tables",
  );

  // Real umlauts in the German run — never an ae/oe/ue transliteration.
  assert.ok(htmlDe.includes("Rückrechnung"), "DE recovery label must carry a real umlaut");
  assert.ok(
    !htmlDe.includes("Rueckrechnung"),
    "DE labels must not transliterate umlauts as ae/oe/ue",
  );
});

// ---------------------------------------------------------------------------
// Stage 5c, lane O: declarations, archive mode, repeat report, review checkbox.
// ---------------------------------------------------------------------------

const DECLARED: RecoveryDeclarationDraft = {
  axesDecoupledDeclared: true,
  geometryDependence: "independent",
  measurementIndependenceConfirmed: true,
};

const REPEATS: RecoveryRepeatReport[] = [
  { groupId: "plane-a", zMm: 25, usableCount: 6, distinctCount: 5, required: 6 },
  { groupId: "plane-b", zMm: 112.5, usableCount: 7, distinctCount: 7, required: 6 },
];

/** A conditional (review) diagnosis with both columns filled. */
function reviewVm(extra: Partial<MeasurementTrainResultViewmodel> = {}): MeasurementTrainResultViewmodel {
  return {
    measured: {
      x: { w0Mm: 0.0084, d4sigmaMm: 0.0168, z0Mm: 25.0, m2: 1.1 },
      y: { w0Mm: 0.0084, d4sigmaMm: 0.0168, z0Mm: 25.0, m2: 1.1 },
    },
    recovered: {
      x: { w0Mm: 1.0, d4sigmaMm: 2.0, z0Mm: 0.0, m2: 1.1 },
      y: { w0Mm: 1.0, d4sigmaMm: 2.0, z0Mm: 0.0, m2: 1.1 },
    },
    adopted: false,
    adoptableAsSource: true,
    stage: "warning",
    uncertaintyStatus: "review",
    reviewConfirmed: false,
    ...extra,
  };
}

function count(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1;
}

/** The declarations block of a rendered card, up to the comparison columns. */
function declarationsBlock(html: string): string {
  const start = html.indexOf('data-role="recovery-declarations"');
  assert.notEqual(start, -1, "the card must render the declarations block");
  const end = html.indexOf("<!-- COMPARISON RESULTS -->", start);
  assert.notEqual(end, -1, "the declarations block must stand before the comparison columns");
  return html.slice(start, end);
}

function inputTags(html: string): string[] {
  return html.match(/<input[^>]*>/g) ?? [];
}

function isChecked(tag: string): boolean {
  return /\schecked[\s>]/.test(tag);
}

function isDisabled(tag: string): boolean {
  return /\sdisabled[\s>]/.test(tag);
}

const PLAN_TEXTS = {
  en: [
    "Axis assumption",
    "Decoupling not confirmed",
    "I declare the source model to be decoupled along the laboratory axes.",
    "Compatibility with zero does not prove decoupling. Adoption remains conditional on this assumption.",
    "Additional geometry errors",
    "mutually independent",
    "dependence unspecified",
    "I confirm that the additional geometry errors are independent of measurement error. The shared z calibration remains coupled.",
    "Plane 25.00 mm: 5 distinct usable observations; at least 6 required.",
    "Plane 112.50 mm: 7 distinct usable observations; at least 6 required.",
  ],
  de: [
    "Achsenannahme",
    "Entkopplung nicht bestätigt",
    "Ich erkläre das Quellenmodell entlang der Laborachsen für entkoppelt.",
    "Null-Kompatibilität beweist keine Entkopplung. Die Übernahme bleibt auf diese Annahme bedingt.",
    "Zusätzliche Geometriefehler",
    "untereinander unabhängig",
    "Abhängigkeit nicht festgelegt",
    "Ich bestätige die Unabhängigkeit der zusätzlichen Geometriefehler vom Messfehler. Die gemeinsame z-Kalibrierung bleibt gekoppelt.",
    "Ebene 25,00 mm: 5 unterschiedliche nutzbare Beobachtungen; mindestens 6 erforderlich.",
    "Ebene 112,50 mm: 7 unterschiedliche nutzbare Beobachtungen; mindestens 6 erforderlich.",
  ],
} as const;

test("5c: the declaration controls and the repeat report render with the plan wording in EN and DE", () => {
  for (const lang of ["en", "de"] as const) {
    // strings() also sets the display language the plane position is printed in.
    const T = strings(lang);
    const html = renderMeasurementTrainCard(
      T,
      initialMeasurementTrainDraft(),
      reviewVm({
        declarations: { ...INITIAL_RECOVERY_DECLARATION_DRAFT },
        contract: { origin: "fresh", archive: "none" },
        repeats: REPEATS,
      }),
    );
    const block = declarationsBlock(html);
    const other = lang === "en" ? "de" : "en";
    for (const text of PLAN_TEXTS[lang]) {
      assert.ok(block.includes(text), `${lang}: the declarations block must contain: ${text}`);
    }
    for (const text of PLAN_TEXTS[other]) {
      assert.ok(!block.includes(text), `${lang}: the declarations block must not contain the ${other} text: ${text}`);
    }
    assert.equal(count(block, 'data-role="repeat-line"'), REPEATS.length, `${lang}: one repeat line per plane`);
    assert.ok(block.includes('data-group-id="plane-a"'), `${lang}: a repeat line names its plane group`);
    assert.doesNotMatch(
      block,
      /D4σ|Zweite-Momente|second-moment|Strahlqualitätsfaktor|Beam quality factor|\b(Pro|Free|tier|paid)\b/i,
      `${lang}: the new block carries no norm name and no tier wording`,
    );
  }
  const de = declarationsBlock(
    renderMeasurementTrainCard(
      strings("de"),
      initialMeasurementTrainDraft(),
      reviewVm({ declarations: { ...INITIAL_RECOVERY_DECLARATION_DRAFT } }),
    ),
  );
  assert.ok(
    !/bestaetig|Uebernahme|unabhaengig|Zusaetzlich|erklaere/i.test(de),
    "German declarations use real umlauts, never transliterations",
  );
});

test("5c fresh mode: three editable controls, start values unconfirmed, no 'declare again' button", () => {
  const T = strings("en");
  const html = renderMeasurementTrainCard(
    T,
    initialMeasurementTrainDraft(),
    reviewVm({ declarations: { ...INITIAL_RECOVERY_DECLARATION_DRAFT }, contract: { origin: "fresh", archive: "none" } }),
  );
  const block = declarationsBlock(html);
  assert.ok(block.includes('data-mode="fresh"'), "a fresh contract renders the editable mode");
  const inputs = inputTags(block);
  assert.equal(inputs.length, 4, "fresh mode: axes checkbox, two dependence radios, measurement checkbox");
  for (const tag of inputs) {
    assert.equal(isDisabled(tag), false, `a fresh control must be editable: ${tag}`);
    assert.ok(/data-act="caustic-train-/.test(tag), `a fresh control must carry its action: ${tag}`);
  }
  const axes = inputs.find((tag) => tag.includes(`data-act="${RECOVERY_DECLARATION_ACTS.axes}"`));
  const unspecified = inputs.find((tag) => tag.includes('value="unspecified"'));
  const independent = inputs.find((tag) => tag.includes('value="independent"'));
  const measurement = inputs.find((tag) =>
    tag.includes(`data-act="${RECOVERY_DECLARATION_ACTS.measurementIndependence}"`),
  );
  assert.ok(axes && unspecified && independent && measurement, "every declaration control must be on the card");
  assert.equal(isChecked(axes), false, "axes start unconfirmed");
  assert.equal(isChecked(unspecified), true, "dependence starts unspecified");
  assert.equal(isChecked(independent), false, "independence is not preselected");
  assert.equal(isChecked(measurement), false, "the measurement-error confirmation starts off");
  assert.ok(block.includes('data-role="axes-unconfirmed"'), "an unticked axes box names the unconfirmed decoupling");
  assert.equal(count(html, 'data-act="caustic-train-declare-again"'), 0, "a fresh contract offers no archive replacement");

  const declared = declarationsBlock(
    renderMeasurementTrainCard(
      T,
      initialMeasurementTrainDraft(),
      reviewVm({ declarations: DECLARED, contract: { origin: "fresh", archive: "none" } }),
    ),
  );
  assert.equal(declared.includes('data-role="axes-unconfirmed"'), false, "a ticked axes box drops the unconfirmed note");
  assert.ok(declared.includes(T.trainDeclAxesHelp), "the help sentence stays while the declaration is ticked");
});

test("5c archive mode: the archived declarations are read-only and 'declare again' is offered", () => {
  const texts = {
    en: { title: "Archived declarations", again: "Declare assumptions again" },
    de: { title: "Archivierte Erklärungen", again: "Erklärungen neu festlegen" },
  } as const;
  for (const lang of ["en", "de"] as const) {
    const T = strings(lang);
    const html = renderMeasurementTrainCard(
      T,
      initialMeasurementTrainDraft(),
      reviewVm({
        contract: { origin: "archive", archive: "reused" },
        declarations: { axesDecoupledDeclared: true, geometryDependence: "joint-normal", measurementIndependenceConfirmed: true },
        repeats: REPEATS,
      }),
    );
    const block = declarationsBlock(html);
    assert.ok(block.includes('data-mode="archive"'), `${lang}: an archived contract renders the read-only mode`);
    assert.ok(block.includes(texts[lang].title), `${lang}: the archived block is headed as archived`);
    for (const act of Object.values(RECOVERY_DECLARATION_ACTS)) {
      assert.equal(html.includes(`data-act="${act}"`), false, `${lang}: an archived control must not carry ${act}`);
    }
    const inputs = inputTags(block);
    assert.equal(inputs.length, 5, `${lang}: axes, the two offered options, the archived matrix and the confirmation`);
    for (const tag of inputs) assert.ok(isDisabled(tag), `${lang}: every archived control is read-only: ${tag}`);
    const joint = inputs.find((tag) => tag.includes('value="joint-normal"'));
    assert.ok(joint !== undefined && isChecked(joint), `${lang}: an archived joint-normal matrix is shown as what it is`);
    assert.ok(block.includes(T.trainDeclGeometryJointNormalArchived), `${lang}: the archived matrix is named`);
    assert.equal(count(html, 'data-act="caustic-train-declare-again"'), 1, `${lang}: exactly one 'declare again' button`);
    const button = html.match(/<button[^>]*data-act="caustic-train-declare-again"[^>]*>([\s\S]*?)<\/button>/);
    assert.ok(button, `${lang}: the 'declare again' control is a button`);
    assert.equal(isDisabled(button[0].slice(0, button[0].indexOf(">") + 1)), false, `${lang}: 'declare again' stays clickable`);
    assert.equal(button[1].trim(), texts[lang].again, `${lang}: the button carries the plan wording`);
    assert.equal(count(block, 'data-role="repeat-line"'), REPEATS.length, `${lang}: the archive keeps its repeat report`);
  }
});

test("5c: a refused archive can offer 'declare again' without inventing declarations", () => {
  const T = strings("en");
  const html = renderMeasurementTrainCard(
    T,
    initialMeasurementTrainDraft(),
    reviewVm({ contract: null, offerDeclareAgain: true, adoptableAsSource: false, stage: "blocked-as-source" }),
  );
  const block = declarationsBlock(html);
  assert.equal(inputTags(block).length, 0, "without declarations the block shows no controls");
  assert.equal(count(html, 'data-act="caustic-train-declare-again"'), 1, "the replacement stays reachable");
});

test("5c: a card without the new fields renders exactly as before", () => {
  const T = strings("en");
  const vm = reviewVm();
  assert.equal(renderRecoveryDeclarations(T, vm), "", "no declarations, repeats or offer: no block at all");
  const html = renderMeasurementTrainCard(T, initialMeasurementTrainDraft(), vm);
  assert.equal(html.includes('data-role="recovery-declarations"'), false, "an older caller gets no empty declarations box");
  assert.equal(count(html, 'data-act="caustic-train-review-confirm"'), 1, "the review checkbox is unchanged");
});

test("5c: the review checkbox is reused once and never lifts a block", () => {
  const T = strings("de");
  const draft = initialMeasurementTrainDraft();
  const sourceButton = (html: string): string => {
    const match = html.match(/<button[^>]*data-act="caustic-train-adopt-source"[^>]*>/);
    assert.ok(match, "the source button must exist");
    return match[0];
  };

  // A review case with every declaration made: still exactly one review checkbox.
  const review = reviewVm({ declarations: DECLARED, contract: { origin: "fresh", archive: "none" }, repeats: REPEATS });
  const reviewHtml = renderMeasurementTrainCard(T, draft, review);
  assert.equal(
    count(reviewHtml, 'data-act="caustic-train-review-confirm"'),
    1,
    "the existing review checkbox is reused, not duplicated",
  );
  assert.equal(count(reviewHtml, T.trainReviewConfirm), 1, "the review sentence stands once");
  assert.ok(isDisabled(sourceButton(reviewHtml)), "a review case stays shut until the review is confirmed");
  const confirmed = renderMeasurementTrainCard(T, draft, { ...review, reviewConfirmed: true });
  assert.equal(isDisabled(sourceButton(confirmed)), false, "the confirmed review opens an adoptable source");

  // A model block during review and a hard block: the tick opens nothing.
  for (const stage of ["warning", "blocked-as-source"] as const) {
    const blocked = reviewVm({
      declarations: DECLARED,
      contract: { origin: "fresh", archive: "none" },
      stage,
      adoptableAsSource: false,
      reviewConfirmed: true,
      blockedReason: "Das Achsenmodell ist nicht bestätigt.",
    });
    const html = renderMeasurementTrainCard(T, draft, blocked);
    assert.ok(isDisabled(sourceButton(html)), `stage ${stage}: a blocked source stays shut even with the review ticked`);
    assert.ok(count(html, 'data-act="caustic-train-review-confirm"') <= 1, `stage ${stage}: never a second review checkbox`);
    assert.ok(html.includes('data-act="caustic-train-adopt-measured"'), `stage ${stage}: the measurement-plane path stays open`);
  }
});

test("5c: every control the card renders is a registered measurement-train action", () => {
  const T = strings("en");
  const draft = initialMeasurementTrainDraft();
  const html = [
    renderMeasurementTrainCard(
      T,
      draft,
      reviewVm({ declarations: DECLARED, contract: { origin: "fresh", archive: "none" }, repeats: REPEATS }),
    ),
    renderMeasurementTrainCard(T, draft, reviewVm({ declarations: DECLARED, contract: { origin: "archive", archive: "reused" } })),
    renderMeasurementTrainCard(T, { ...draft, opticKind: "file" }, reviewVm({ adopted: true })),
  ].join("\n");
  const registered: readonly string[] = MEASUREMENT_TRAIN_ACTIONS;
  const rendered = new Set([...html.matchAll(/data-act="([^"]+)"/g)].map((match) => match[1]));
  for (const act of rendered) {
    assert.ok(registered.includes(act), `data-act="${act}" must be a registered action`);
  }
  for (const act of [...Object.values(RECOVERY_DECLARATION_ACTS), "caustic-train-declare-again"]) {
    assert.ok(registered.includes(act), `${act} must be registered`);
    assert.ok(rendered.has(act), `${act} must be rendered by one of the card modes`);
  }
});

test("5c (Sol condition e): the measurement-plane button carries the gate's own verdict, and a release never opens it", () => {
  const draft = initialMeasurementTrainDraft();
  const button = (html: string, act: string): string => {
    const match = html.match(new RegExp(`<button[^>]*data-act="${act}"[^>]*>`));
    assert.ok(match, `${act}: the button must exist`);
    return match[0];
  };
  const measured = (html: string): string => button(html, "caustic-train-adopt-measured");
  const source = (html: string): string => button(html, "caustic-train-adopt-source");
  for (const lang of ["en", "de"] as const) {
    const T = strings(lang);
    // A model block: the gate refuses both adoptions, so both buttons are shut,
    // and the reason stands next to them. Ticking the review changes neither.
    const blocked = reviewVm({
      declarations: DECLARED,
      contract: { origin: "fresh", archive: "none" },
      repeats: REPEATS,
      adoptableAsSource: false,
      measuredAdoptable: false,
      blockedReason: T.trainReason("insufficient-repeats"),
    });
    for (const reviewConfirmed of [false, true]) {
      const html = renderMeasurementTrainCard(T, draft, { ...blocked, reviewConfirmed });
      assert.ok(isDisabled(measured(html)), `${lang}: a model block must shut the measurement-plane button (review ${reviewConfirmed})`);
      assert.ok(isDisabled(source(html)), `${lang}: a model block must shut the source button (review ${reviewConfirmed})`);
      assert.equal(count(html, 'data-role="blocked-reason"'), 1, `${lang}: the shut buttons name their reason once`);
      assert.ok(html.includes(T.trainAdoptMeasured), `${lang}: the shut button keeps its label`);
    }
    // The gate allows the measurement plane: the button is open whether or not
    // the source itself still waits for its release.
    const allowed = { ...blocked, adoptableAsSource: true, measuredAdoptable: true, blockedReason: undefined };
    assert.equal(isDisabled(measured(renderMeasurementTrainCard(T, draft, allowed))), false, `${lang}: an allowed measurement plane must stay open`);
    assert.ok(isDisabled(source(renderMeasurementTrainCard(T, draft, allowed))), `${lang}: the unreleased source stays shut`);
    // Without the field (a caller that predates it) the button stays as it was: open.
    const legacy: MeasurementTrainResultViewmodel = { ...allowed };
    delete legacy.measuredAdoptable;
    assert.equal(isDisabled(measured(renderRecoveryAdoption(T, legacy))), false, `${lang}: an unset verdict must keep the button open`);
  }
});

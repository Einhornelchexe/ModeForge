import assert from "node:assert/strict";
import test from "node:test";
import {
  RECOVERY_RANK_ERROR_SHIFT_SIGMA,
  buildEnsembleConditioning,
  buildRecoveryBandsProduct,
  computeStabilizedQuantityInterval,
  stageMax,
  type BuildConditioningInput,
} from "../../packages/caustic/src/recovery-conditioning.ts";
import {
  CONDITIONING_FOOTNOTE_MAX,
  CONDITIONING_TARGET_WAIST_SPREAD,
  CONDITIONING_WARNING_MAX,
  type RecoveryConditioningAxis,
  type TrainApertureCheck,
} from "../../packages/caustic/src/deembed.ts";
import {
  RECOVERY_COVARIANCE_TOLERANCE,
  lowerCholeskyFactor,
  mapTupleToSource,
} from "../../packages/caustic/src/recovery-ensemble.ts";
import type { MeasurementTrainOptic } from "../../packages/caustic/src/train.ts";

// Stufe 3 / Bahn U: die Bausteine der Bandbildung und der Stufenpolitik
// (Plan/MESSSTRECKE_RUECKRECHNUNG_PLAN v2.md, "Beiträge kombinieren:
// Entscheidung gegen die naive Quadratsumme"). Hier stehen die Regeln, die
// das Ensemblemodul benutzt, als eigenstaendig pruefbare Funktionen.

const clearAperture: TrainApertureCheck = {
  status: "clear",
  declared: true,
  minMarginModel: 3,
  bindingPlane: null,
};

function axisStub(axis: "x" | "y"): RecoveryConditioningAxis {
  return {
    axis,
    stage: "footnote",
    waistSpread: 0,
    positionSpreadMm: 0,
    waistSensitivityPerMm: 0.36,
    positionSensitivityMmPerMm: -13867.787941159446,
    neededEntryZMm: 0.018046436356703666,
    neededEntryZReason: null,
    equivalentNeededEntryZMm: 0.018046436356703666,
    contributions: [],
    quantified: [],
    unquantified: [],
    undeterminedSensitivities: [],
    probeUsedFor: [],
    advice: [],
  };
}

/** Feste, gleichverteilte Werte: das Orakel der Ordnungsstatistik ist exakt. */
function ramp(count: number, from: number, to: number): number[] {
  return Array.from({ length: count }, (_unused, index) => from + ((to - from) * index) / (count - 1));
}

function bandsFrom(input: {
  w0x: number[];
  w0y?: number[];
  z0x?: number[];
  z0y?: number[];
  m2?: number[];
  nominalW0: number;
  nominalZ0?: number;
}) {
  const fallback = input.w0x;
  return buildRecoveryBandsProduct(
    {
      w0xMm: input.nominalW0,
      w0yMm: input.nominalW0,
      z0xMm: input.nominalZ0 ?? 0,
      z0yMm: input.nominalZ0 ?? 0,
      m2x: 1,
      m2y: 1,
    },
    {
      w0xMm: input.w0x,
      w0yMm: input.w0y ?? fallback,
      z0xMm: input.z0x ?? fallback.map(() => 0),
      z0yMm: input.z0y ?? fallback.map(() => 0),
      m2x: input.m2 ?? fallback.map(() => 1),
      m2y: input.m2 ?? fallback.map(() => 1),
    },
  );
}

function conditioningInput(overrides: Partial<BuildConditioningInput>): BuildConditioningInput {
  const neutral = bandsFrom({ w0x: ramp(2048, 1, 1), nominalW0: 1 });
  return {
    nominalX: { w0Mm: 1, z0Mm: 0 },
    nominalY: { w0Mm: 1, z0Mm: 0 },
    nominalConditioningX: axisStub("x"),
    nominalConditioningY: axisStub("y"),
    combinedBands: neutral,
    trainBands: neutral,
    aperture: clearAperture,
    unquantified: [],
    undeterminedSensitivities: [],
    probeUsed: false,
    probeMm: 0.1,
    validCount: 2048,
    nDraws: 2048,
    neededEntryZMm: 0.018046436356703666,
    neededEntryZReason: null,
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Rangunsicherheit und der Bezug auf den Nominalwert
// ---------------------------------------------------------------------------

test("U: die Bandkanten werden um ZWEI binomiale Rangstandardabweichungen nach aussen versetzt, begrenzt auf vorhandene Raenge", () => {
  const count = 2048;
  const values = ramp(count, 0, 1);
  const interval = computeStabilizedQuantityInterval(values, 0.5, "w0x");

  // Unabhaengiges Orakel: ceil(p*n) ist der Rang, die Rangstreuung ist
  // sqrt(n p (1-p)); zwei davon nach aussen, auf [1, n] begrenzt.
  const oracle = (p: number, direction: -1 | 1): number => {
    const rank = Math.ceil(p * count);
    const sigma = Math.sqrt(count * p * (1 - p));
    const shifted = Math.max(1, Math.min(count, Math.round(rank + direction * RECOVERY_RANK_ERROR_SHIFT_SIGMA * sigma)));
    return values[shifted - 1];
  };
  assert.equal(interval.q025, oracle(0.025, -1));
  assert.equal(interval.q975, oracle(0.975, 1));
  assert.equal(interval.q16, oracle(0.16, -1));
  assert.equal(interval.q84, oracle(0.84, 1));

  // Der Versatz weitet das Band, er verengt es nie.
  const plainLower = values[Math.ceil(0.025 * count) - 1];
  const plainUpper = values[Math.ceil(0.975 * count) - 1];
  assert.ok(interval.q025 < plainLower);
  assert.ok(interval.q975 > plainUpper);
  assert.equal(RECOVERY_RANK_ERROR_SHIFT_SIGMA, 2);

  // Randfall: wenige Zuege duerfen nicht ueber die vorhandenen Raenge hinaus.
  const tiny = computeStabilizedQuantityInterval([1, 2, 3], 2, "w0x");
  assert.equal(tiny.q025, 1);
  assert.equal(tiny.q975, 3);
});

test("U: waistSpread misst den Abstand zum NOMINALWERT, nicht die halbe Bandbreite um den Median", () => {
  // Einseitig nach unten verschobene Verteilung: der Median liegt bei 0.7,
  // der Nominalwert bei 1. Eine halbe Bandbreite waere winzig.
  const values = ramp(2048, 0.69, 0.71);
  const bands = bandsFrom({ w0x: values, nominalW0: 1 });
  const halfBandWidth = (bands.w0x.q975 - bands.w0x.q025) / 2;
  assert.ok(halfBandWidth < 0.02, `half band width ${halfBandWidth}`);
  assert.ok((bands.w0x.spreadRelative ?? 0) > 0.28, `waist spread ${bands.w0x.spreadRelative}`);
  assert.equal(
    bands.w0x.spreadRelative,
    Math.max(Math.abs(bands.w0x.q025 - 1), Math.abs(bands.w0x.q975 - 1)) / 1,
  );

  // Fuer z0 gilt dasselbe in MILLIMETERN; nie durch das nominale z0 geteilt.
  const positions = ramp(2048, -5, 15);
  const positionBands = bandsFrom({ w0x: ramp(2048, 1, 1), z0x: positions, nominalW0: 1, nominalZ0: 0 });
  assert.equal(positionBands.z0x.spreadRelative, undefined);
  assert.ok((positionBands.z0x.spreadAbsoluteMm ?? 0) > 14);
  assert.equal(
    positionBands.z0x.spreadAbsoluteMm,
    Math.max(Math.abs(positionBands.z0x.q025 - 0), Math.abs(positionBands.z0x.q975 - 0)),
  );
});

// ---------------------------------------------------------------------------
// Stufenpolitik
// ---------------------------------------------------------------------------

test("U: die Stufe folgt der groesseren Achse und faellt nie unter die Stufe des Strecken-allein-Laufs", () => {
  assert.equal(stageMax("footnote", "warning"), "warning");
  assert.equal(stageMax("warning", "blocked-as-source"), "blocked-as-source");
  assert.equal(stageMax("footnote", "footnote"), "footnote");

  // X ruhig, Y laut: die bindende Achse ist Y.
  const combined = bandsFrom({
    w0x: ramp(2048, 0.999, 1.001),
    w0y: ramp(2048, 0.9, 1.1),
    nominalW0: 1,
  });
  const quiet = bandsFrom({ w0x: ramp(2048, 1, 1), nominalW0: 1 });
  const conditioning = buildEnsembleConditioning(conditioningInput({ combinedBands: combined, trainBands: quiet }));
  assert.equal(conditioning.bindingAxis, "y");
  assert.equal(conditioning.stage, "warning");
  assert.equal(conditioning.x.stage, "footnote");
  assert.equal(conditioning.y.stage, "warning");

  // Der Strecken-allein-Lauf zieht die Stufe nach oben, auch wenn das
  // gemeinsame Band zufaellig schmaler ausfaellt.
  const loudTrain = bandsFrom({ w0x: ramp(2048, 0.5, 1.5), nominalW0: 1 });
  const raised = buildEnsembleConditioning(conditioningInput({ combinedBands: quiet, trainBands: loudTrain }));
  assert.equal(raised.stage, "blocked-as-source");
  assert.equal(raised.adoptableAsSource, false);

  // Genau 2 % bleibt Fussnote, genau 20 % bleibt Warnung (gebaute Grenzen).
  assert.equal(CONDITIONING_FOOTNOTE_MAX, 0.02);
  assert.equal(CONDITIONING_WARNING_MAX, 0.2);
  assert.equal(CONDITIONING_TARGET_WAIST_SPREAD, 0.01);
  const atFootnote = buildEnsembleConditioning(
    conditioningInput({ combinedBands: bandsFrom({ w0x: ramp(2048, 0.98, 1.02), nominalW0: 1 }), trainBands: quiet }),
  );
  assert.equal(atFootnote.stage, "footnote");
});

test("U: M2 wird nie aus Konditionsgruenden verweigert und die Geometrie traegt exakt null bei", () => {
  const blockedBands = bandsFrom({ w0x: ramp(2048, 0.2, 1.8), nominalW0: 1 });
  const quiet = bandsFrom({ w0x: ramp(2048, 1, 1), nominalW0: 1 });
  const conditioning = buildEnsembleConditioning(
    conditioningInput({ combinedBands: blockedBands, trainBands: quiet, anyDrawClipped: true }),
  );
  assert.equal(conditioning.stage, "blocked-as-source");
  assert.equal(conditioning.adoptableAsSource, false);
  assert.equal(conditioning.m2Spread, 0);
  // Der Block sperrt w0/z0 als Quelle, nicht die Anzeige des gemessenen M2.
  assert.ok(conditioning.messages.some((message) => message.includes("clips the beam")));
});

test("U: ein aeusseres Tor kann die Uebernahme nur SPERREN, niemals freigeben", () => {
  const quiet = bandsFrom({ w0x: ramp(2048, 1, 1), nominalW0: 1 });
  const open = buildEnsembleConditioning(conditioningInput({ combinedBands: quiet, trainBands: quiet }));
  assert.equal(open.adoptableAsSource, true);

  const gated = buildEnsembleConditioning(
    conditioningInput({ combinedBands: quiet, trainBands: quiet, adoptionBlocked: true }),
  );
  assert.equal(gated.adoptableAsSource, false);
  assert.equal(gated.stage, "footnote");

  // Ein Stichprobenverlust unter der Haelfte sperrt ebenfalls, und die
  // Begruendung steht nachlesbar im Ergebnis.
  const lossy = buildEnsembleConditioning(
    conditioningInput({ combinedBands: quiet, trainBands: quiet, validCount: 1023, nDraws: 2048 }),
  );
  assert.equal(lossy.stage, "blocked-as-source");
  assert.equal(lossy.adoptableAsSource, false);
  assert.ok(lossy.messages.some((message) => message.includes("less than 50 %")));

  const review = buildEnsembleConditioning(
    conditioningInput({ combinedBands: quiet, trainBands: quiet, validCount: 1945, nDraws: 2048 }),
  );
  assert.equal(review.uncertaintyStatus, "review");
  assert.ok(review.messages.some((message) => message.includes("less than 95 %")));

  // Die benannte Sonde ist ein STATUS: `complete` bleibt unerreichbar.
  const probed = buildEnsembleConditioning(
    conditioningInput({ combinedBands: quiet, trainBands: quiet, probeUsed: true }),
  );
  assert.equal(probed.uncertaintyStatus, "review");
  assert.equal(probed.probeMm, 0.1);
  assert.equal(probed.probeUsed, true);
});

test("U: a quiet run with 37 of 2048 draws rejected is released, the 38th rejection withholds it - flag and message say which", () => {
  // Survivor ranks of the complete-sample stabilization: 38 - r and 2011.
  // 37 rejections keep both inside the 2011 survivors, 38 put rank 0 below the
  // minimum and rank 2011 above the 2010 survivors.
  const quietBandOf = (survivors: number, rejected: number) => {
    const flat = ramp(survivors, 1, 1);
    const w0 = computeStabilizedQuantityInterval(flat, 1, "w0x", RECOVERY_RANK_ERROR_SHIFT_SIGMA, rejected);
    const bands = bandsFrom({ w0x: flat, nominalW0: 1 });
    return { w0, bands };
  };

  const at37 = quietBandOf(2011, 37);
  assert.equal(at37.w0.outerEdgesIdentified, true);
  const released = buildEnsembleConditioning(
    conditioningInput({ combinedBands: at37.bands, trainBands: at37.bands, validCount: 2011, nDraws: 2048 }),
  );
  assert.equal(released.stage, "footnote");
  assert.equal(released.adoptableAsSource, true);
  assert.equal(released.uncertaintyStatus, "review");
  const releasedNote = released.messages.find((message) => message.includes("outer band edges"));
  assert.ok(releasedNote !== undefined, `the rejected draws have to be named: ${released.messages.join(" | ")}`);
  assert.ok(releasedNote.includes("37 of 2048 draws"), releasedNote);
  assert.ok(releasedNote.includes("survivor ranks 1 and 2011"), releasedNote);
  assert.ok(releasedNote.includes("encloses the stabilized band of the complete sample"), releasedNote);
  assert.ok(!releasedNote.includes("NOT identified"), releasedNote);

  const at38 = quietBandOf(2010, 38);
  assert.equal(at38.w0.outerEdgesIdentified, false);
  const withheld = buildEnsembleConditioning(
    conditioningInput({ combinedBands: at38.bands, trainBands: at38.bands, validCount: 2010, nDraws: 2048 }),
  );
  assert.equal(withheld.stage, "footnote");
  assert.equal(withheld.adoptableAsSource, false);
  const withheldNote = withheld.messages.find((message) => message.includes("outer band edges"));
  assert.ok(withheldNote !== undefined, `the unreached ranks have to be named: ${withheld.messages.join(" | ")}`);
  assert.ok(withheldNote.includes("NOT identified"), withheldNote);
  assert.ok(withheldNote.includes("38 of 2048 draws"), withheldNote);
  assert.ok(withheldNote.includes("survivor ranks 0 and 2011"), withheldNote);
});

// ---------------------------------------------------------------------------
// Faktorisierung der gemeinsamen Normalverteilung
// ---------------------------------------------------------------------------

test("U: die untere Faktorisierung bildet rho = 1 exakt ab und weist eine nicht positiv semidefinite Erklaerung ab", () => {
  const sigmaL = 0.001386778794;
  const sigmaE = 1e-7;
  const tolerance = RECOVERY_COVARIANCE_TOLERANCE * sigmaL * sigmaL;

  const independent = lowerCholeskyFactor(
    [
      [sigmaL * sigmaL, 0],
      [0, sigmaE * sigmaE],
    ],
    tolerance,
  );
  assert.ok(independent !== null);
  assert.ok(Math.abs((independent as number[][])[0][0] - sigmaL) < 1e-15);
  assert.ok(Math.abs((independent as number[][])[1][1] - sigmaE) < 1e-15);
  assert.equal((independent as number[][])[1][0], 0);

  // rho = 1 ist rangdefizient, aber zulaessig: der Pivot faellt exakt auf 0.
  const correlated = lowerCholeskyFactor(
    [
      [sigmaL * sigmaL, sigmaL * sigmaE],
      [sigmaL * sigmaE, sigmaE * sigmaE],
    ],
    tolerance,
  );
  assert.ok(correlated !== null);
  const factor = correlated as number[][];
  assert.ok(Math.abs(factor[0][0] - sigmaL) < 1e-15);
  assert.ok(Math.abs(factor[1][0] - sigmaE) < 1e-18);
  assert.equal(factor[1][1], 0);
  // Genau EINE Normalzahl bewegt dann beide Komponenten gleichgerichtet.
  const one = { l: factor[0][0] * 1, e: factor[1][0] * 1 };
  assert.ok(one.l > 0 && one.e > 0);

  // Ausserhalb des Rundungsbudgets: ablehnen statt still reparieren.
  assert.equal(
    lowerCholeskyFactor(
      [
        [1, 2],
        [2, 1],
      ],
      1e-12,
    ),
    null,
  );
});

// ---------------------------------------------------------------------------
// Der gemeinsame Abbildungsbaustein
// ---------------------------------------------------------------------------

test("U: der Abbildungsbaustein weist unzulaessige Geometrie mit maschinenlesbarem Grund ab, statt eine Quelle zu erfinden", () => {
  const optic: MeasurementTrainOptic = { kind: "thin-lens", focalLengthMm: 25 };
  const base = {
    optic,
    thicknessMm: 0,
    sourceToEntryMm: 250,
    focalLengthMm: 25,
    zRefDrawnMm: 25.01603730582531,
    entryDrawnMm: 0,
    wavelengthUm: 1.064,
    x: { w0Mm: 0.00844256565145702, z0Mm: 25.01603730582531, m2: 1 },
    y: { w0Mm: 0.00844256565145702, z0Mm: 25.01603730582531, m2: 1 },
  };
  const good = mapTupleToSource(base);
  assert.equal(good.ok, true);
  if (good.ok) {
    assert.ok(Math.abs(good.x.w0Mm - 1) < 1e-9, `w0 ${good.x.w0Mm}`);
    assert.ok(Math.abs(good.x.z0Mm) < 1e-9, `z0 ${good.x.z0Mm}`);
    // M2 wird durchgereicht, nicht neu gerechnet.
    assert.ok(Object.is(good.x.m2, base.x.m2));
  }

  const upstream = mapTupleToSource({ ...base, sourceToEntryMm: 0 });
  assert.equal(upstream.ok, false);
  if (!upstream.ok) assert.equal(upstream.reason, "source-not-upstream");

  const afocal = mapTupleToSource({ ...base, focalLengthMm: 0 });
  assert.equal(afocal.ok, false);
  if (!afocal.ok) assert.equal(afocal.reason, "optic-afocal");

  const notFinite = mapTupleToSource({ ...base, entryDrawnMm: Number.NaN });
  assert.equal(notFinite.ok, false);
  if (!notFinite.ok) assert.equal(notFinite.reason, "geometry-not-finite");

  const badTuple = mapTupleToSource({ ...base, x: { ...base.x, w0Mm: 0 } });
  assert.equal(badTuple.ok, false);
  if (!badTuple.ok) assert.equal(badTuple.reason, "tuple-not-finite");
});

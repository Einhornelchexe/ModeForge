import assert from "node:assert/strict";
import test from "node:test";
import {
  TRAIN_PROBE_ENTRY_Z_MM,
  TRAIN_SCHEMA_VERSION,
  measurementTrainDerived,
  measurementTrainFingerprint,
  measurementTrainFingerprintBody,
  measurementTrainOpticCard,
  measurementTrainThicknessMm,
  trainFocalProbe,
  trainUncertaintyHalfWidthMm,
  validateMeasurementTrain,
  type MeasurementTrain,
  type MeasurementTrainOptic,
} from "../../packages/caustic/src/train.ts";

// Messstrecke Stufe 1 (Plan/MESSSTRECKE_RUECKRECHNUNG_PLAN v1, "Vertraege und
// Daten" und Revision R-02, R-06, R-08): Typ, Validator, eigenes
// Fingerprint-Rezept und die abgeleiteten Groessen.

const fixedAll = {
  sourceToEntry: { kind: "fixed" as const },
  entryZ: { kind: "fixed" as const },
  focalLength: { kind: "fixed" as const },
};

const thinOptic: MeasurementTrainOptic = { kind: "thin-lens", focalLengthMm: 25 };

const stackOptic: MeasurementTrainOptic = {
  kind: "surface-stack",
  name: "LA1951-C",
  surfaces: [
    { radiusMm: 25.8, thicknessAfterMm: 5, refractiveIndexAfter: 1.51509, apertureRadiusMm: 6, materialAfter: "N-BK7" },
    { radiusMm: -25.8, thicknessAfterMm: 0, refractiveIndexAfter: 1 },
  ],
};

function stamp(train: MeasurementTrain): MeasurementTrain {
  return { ...train, fingerprint: measurementTrainFingerprint(train) };
}

function baseTrain(optical: MeasurementTrainOptic = thinOptic): MeasurementTrain {
  return stamp({
    schemaVersion: "1",
    wavelengthUm: 1.064,
    campaignZRefMm: 0,
    optic: optical,
    sourceToEntryMm: 250,
    entryZmm: -23.5,
    uncertainty: fixedAll,
    fingerprint: "",
  });
}

function relative(actual: number, expected: number): number {
  return Math.abs((actual - expected) / expected);
}

// ---------------------------------------------------------------------------
// Fingerprint-Rezept (R-02)
// ---------------------------------------------------------------------------

test("R-02: der Fingerprint haengt nicht an der Verschreibung — der ZMX-Text ist Akte, nicht Physik", () => {
  assert.equal(TRAIN_SCHEMA_VERSION, "1");
  const plain = baseTrain(stackOptic);
  const withPrescription = baseTrain({
    ...(stackOptic as Extract<MeasurementTrainOptic, { kind: "surface-stack" }>),
    prescription: { format: "zmx", text: "! Kommentar\nSURF 0\n", sha256: "deadbeef" },
  });
  assert.equal(measurementTrainFingerprint(plain), measurementTrainFingerprint(withPrescription));
  // Ein blankes fingerprintOf(train) waere hier falsch: die Verschreibung liegt
  // IM gefingerten Objekt und der Rezeptkoerper schliesst sie ausdruecklich aus.
  assert.equal(
    Object.hasOwn(measurementTrainFingerprintBody(withPrescription) as object, "prescription"),
    false,
  );
  assert.notEqual(JSON.stringify(measurementTrainFingerprintBody(plain)).includes("zmx"), true);
});

test("R-02: Physik und Fassung aendern den Fingerprint, Anzeige-Metadaten nicht", () => {
  const base = baseTrain(stackOptic);
  const movedEntry = stamp({ ...baseTrain(stackOptic), entryZmm: -23.4 });
  assert.notEqual(measurementTrainFingerprint(base), measurementTrainFingerprint(movedEntry));
  const otherFocal = stamp({ ...baseTrain(stackOptic), optic: { kind: "thin-lens", focalLengthMm: 50 } });
  assert.notEqual(measurementTrainFingerprint(baseTrain(thinOptic)), measurementTrainFingerprint(otherFocal));
  const widerAperture: MeasurementTrainOptic = {
    kind: "surface-stack",
    name: "LA1951-C",
    surfaces: [
      { radiusMm: 25.8, thicknessAfterMm: 5, refractiveIndexAfter: 1.51509, apertureRadiusMm: 12.7 },
      { radiusMm: -25.8, thicknessAfterMm: 0, refractiveIndexAfter: 1 },
    ],
  };
  assert.notEqual(measurementTrainFingerprint(base), measurementTrainFingerprint(baseTrain(widerAperture)));
  const otherUncertainty = stamp({
    ...baseTrain(thinOptic),
    uncertainty: { ...fixedAll, entryZ: { kind: "normal", sigma: 0.05 } },
  });
  assert.notEqual(measurementTrainFingerprint(baseTrain(thinOptic)), measurementTrainFingerprint(otherUncertainty));
  // `materialAfter` ist Anzeige (das n ist eingefroren) und bleibt draussen.
  const relabelled: MeasurementTrainOptic = {
    kind: "surface-stack",
    name: "LA1951-C",
    surfaces: [
      { radiusMm: 25.8, thicknessAfterMm: 5, refractiveIndexAfter: 1.51509, apertureRadiusMm: 6, materialAfter: "OTHER-GLASS" },
      { radiusMm: -25.8, thicknessAfterMm: 0, refractiveIndexAfter: 1 },
    ],
  };
  assert.equal(measurementTrainFingerprint(baseTrain(stackOptic)), measurementTrainFingerprint(baseTrain(relabelled)));
});

// ---------------------------------------------------------------------------
// Validator
// ---------------------------------------------------------------------------

test("Validator: eine ordentlich gestempelte Strecke geht durch, ein fremder Fingerprint und fremde Felder nicht", () => {
  for (const train of [baseTrain(thinOptic), baseTrain(stackOptic)]) {
    const result = validateMeasurementTrain(train);
    assert.equal(result.ok, true, result.ok ? "" : result.errors.join("; "));
  }
  const untrusted = { ...baseTrain(thinOptic), fingerprint: "fremd" };
  const mismatch = validateMeasurementTrain(untrusted);
  assert.equal(mismatch.ok, false);
  if (!mismatch.ok) assert.ok(mismatch.errors.some((error) => error.includes("fingerprint")));
  assert.equal(validateMeasurementTrain({ ...baseTrain(thinOptic), schemaVersion: "2" }).ok, false);
  assert.equal(validateMeasurementTrain({ ...baseTrain(thinOptic), sourceToEntryMm: 0 }).ok, false);
  assert.equal(validateMeasurementTrain({ ...baseTrain(thinOptic), sourceToEntryMm: -5 }).ok, false);
  assert.equal(validateMeasurementTrain({ ...baseTrain(thinOptic), entryZmm: Number.NaN }).ok, false);
  assert.equal(validateMeasurementTrain({ ...baseTrain(thinOptic), wavelengthUm: 0 }).ok, false);
  assert.equal(validateMeasurementTrain(undefined).ok, false);
  assert.equal(validateMeasurementTrain({}).ok, false);
});

test("Validator: R-06 — Zylinderoptik wird ausnahmslos abgewiesen, auch achsenparallel", () => {
  for (const axis of ["x", "y"] as const) {
    const cylinder = baseTrain({ kind: "cylindrical-lens", focalLengthMm: 25, axis });
    const result = validateMeasurementTrain(cylinder);
    assert.equal(result.ok, false, `axis ${axis}`);
    if (!result.ok) assert.ok(result.errors.some((error) => error.includes("cylindrical")), result.errors.join("; "));
  }
});

test("Validator: ein Stapel ohne Luftaustritt, ein leerer Stapel und eine fehlende Brennweiten-Unsicherheit fallen", () => {
  const trailingAir = baseTrain({
    kind: "surface-stack",
    surfaces: [
      { radiusMm: 25.8, thicknessAfterMm: 5, refractiveIndexAfter: 1.51509 },
      { radiusMm: -25.8, thicknessAfterMm: 2, refractiveIndexAfter: 1 },
    ],
  });
  const trailing = validateMeasurementTrain(trailingAir);
  assert.equal(trailing.ok, false);
  if (!trailing.ok) assert.ok(trailing.errors.some((error) => error.includes("trailing air")));

  const wrongExit = baseTrain({
    kind: "surface-stack",
    surfaces: [
      { radiusMm: 25.8, thicknessAfterMm: 5, refractiveIndexAfter: 1.51509 },
      { radiusMm: -25.8, thicknessAfterMm: 0, refractiveIndexAfter: 1.5 },
    ],
  });
  assert.equal(validateMeasurementTrain(wrongExit).ok, false);

  const empty = baseTrain({ kind: "surface-stack", surfaces: [] });
  assert.equal(validateMeasurementTrain(empty).ok, false);

  const thinWithoutFocal = stamp({
    ...baseTrain(thinOptic),
    uncertainty: { sourceToEntry: { kind: "fixed" }, entryZ: { kind: "fixed" } },
  });
  const result = validateMeasurementTrain(thinWithoutFocal);
  assert.equal(result.ok, false);
  if (!result.ok) assert.ok(result.errors.some((error) => error.includes("focalLength")));

  const badRadius = baseTrain({
    kind: "surface-stack",
    surfaces: [
      { radiusMm: 0, thicknessAfterMm: 5, refractiveIndexAfter: 1.51509 },
      { radiusMm: -25.8, thicknessAfterMm: 0, refractiveIndexAfter: 1 },
    ],
  });
  assert.equal(validateMeasurementTrain(badRadius).ok, false);
});

// ---------------------------------------------------------------------------
// Abgeleitete Groessen
// ---------------------------------------------------------------------------

test("Abgeleitet: Austrittsdatum, bildseitige Luecke und Brennpunktprobe (duenn und Stapel)", () => {
  const thin = baseTrain(thinOptic);
  const thinDerived = measurementTrainDerived(thin);
  assert.equal(measurementTrainThicknessMm(thin.optic), 0);
  assert.equal(thinDerived.exitZmm, -23.5);
  assert.equal(thinDerived.imageGapMm, 23.5);
  assert.equal(thinDerived.backFocalLengthMm, 25);
  assert.equal(thinDerived.card.effectiveFocalLengthMm, 25);
  assert.ok(Math.abs(thinDerived.determinant - 1) < 1e-15);

  const stack = baseTrain(stackOptic);
  const stackDerived = measurementTrainDerived(stack);
  assert.equal(measurementTrainThicknessMm(stack.optic), 5);
  assert.equal(stackDerived.exitZmm, -18.5);
  assert.equal(stackDerived.imageGapMm, 18.5);
  const card = measurementTrainOpticCard(stack.optic);
  // Die hintere Brennweite einer dicken Linse ist NICHT ihre Fernfeld-
  // Brennweite: sie liegt zwischen 90 % und 99 % des EFL, und die
  // Hauptebenen einer symmetrischen Linse liegen symmetrisch.
  assert.ok(card.effectiveFocalLengthMm !== undefined && card.backFocalLengthMm !== undefined);
  assert.ok((card.backFocalLengthMm ?? 0) < (card.effectiveFocalLengthMm ?? 0));
  assert.ok((card.backFocalLengthMm ?? 0) / (card.effectiveFocalLengthMm ?? 1) > 0.9);
  const h = (card.frontFocalLengthMm ?? 0) + (card.effectiveFocalLengthMm ?? 0);
  const hPrime = (card.backFocalLengthMm ?? 0) - (card.effectiveFocalLengthMm ?? 0);
  assert.ok(relative(Math.abs(h), Math.abs(hPrime)) < 1e-9, `H ${h} H' ${hPrime}`);
});

test("Brennpunktprobe: gleiche Lage ergibt delta 0, eine grosse Abweichung wird nur ANGEZEIGT, nie zum Tor", () => {
  const probe = trainFocalProbe({ waistFromExitMm: 23.3, backFocalLengthMm: 23.28 });
  assert.equal(probe.gate, false);
  assert.ok(relative(probe.deltaRelative, 0.000859) < 1e-2, `delta ${probe.deltaRelative}`);
  assert.ok(relative(probe.deltaMm, 0.02) < 1e-9);
  const far = trainFocalProbe({ waistFromExitMm: 25, backFocalLengthMm: 23.28 });
  assert.equal(far.gate, false);
  assert.ok(far.deltaRelative > 0.05);
  assert.throws(() => trainFocalProbe({ waistFromExitMm: Number.NaN, backFocalLengthMm: 23.28 }));
});

// ---------------------------------------------------------------------------
// R-08 — Einheiten und die Abbildung getippter Schranken
// ---------------------------------------------------------------------------

test("R-08: alle Streckengroessen stehen in Millimetern, `unknown` ist ein Status und keine stille Null", () => {
  assert.equal(TRAIN_PROBE_ENTRY_Z_MM, 0.1);
  assert.equal(trainUncertaintyHalfWidthMm(250, { kind: "fixed" }), 0);
  assert.equal(trainUncertaintyHalfWidthMm(250, { kind: "unknown" }), undefined);
  assert.equal(trainUncertaintyHalfWidthMm(250, undefined), undefined);
  assert.equal(trainUncertaintyHalfWidthMm(250, { kind: "normal", sigma: 0.05 }), 0.05);
  assert.equal(trainUncertaintyHalfWidthMm(250, { kind: "rectangular", halfWidth: 0.05 }), 0.05);
  assert.equal(trainUncertaintyHalfWidthMm(250, { kind: "triangular", halfWidth: 0.05 }), 0.05);
  // lognormal ist multiplikativ: 50 um relativ auf 250 mm sind 0,0125 mm.
  assert.ok(relative(trainUncertaintyHalfWidthMm(250, { kind: "lognormal", sigmaLog: 0.00005 }) ?? 0, 0.0125) < 1e-12);
  // Eine in der Oberflaeche getippte Unsicherheit von 50 um ist 0,05 mm — die
  // Umrechnung liegt in der Oberflaeche, der Vertrag kennt nur Millimeter.
  const train = baseTrain(thinOptic);
  assert.equal(train.sourceToEntryMm, 250);
  assert.equal(train.entryZmm, -23.5);
  assert.ok(train.sourceToEntryMm > Math.abs(train.entryZmm));
});

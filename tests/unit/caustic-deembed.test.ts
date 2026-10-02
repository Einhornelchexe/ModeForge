import assert from "node:assert/strict";
import test from "node:test";
import { umToMm } from "../../packages/core/src/index.ts";
import type {
  CausticAxisFit,
  CausticCampaignFit,
  CausticFrameObservation,
  CausticGroupInput,
} from "../../packages/caustic/src/contracts.ts";
import { observationFingerprint } from "../../packages/caustic/src/fingerprint.ts";
import { fitCausticCampaign } from "../../packages/caustic/src/fit.ts";
import {
  TRAIN_MARGIN_CLIPPED,
  TRAIN_MARGIN_RISK,
  checkTrainAgainstFit,
  classifyRecoveryStage,
  deembedCampaignFit,
} from "../../packages/caustic/src/deembed.ts";
import {
  TRAIN_ADVICE_FOCAL_MULTIPLIERS,
  measurementTrainFingerprint,
  measurementTrainOpticCard,
  trainUncertaintyHalfWidthMm,
  validateMeasurementTrain,
  type MeasurementTrain,
  type MeasurementTrainOptic,
  type MeasurementTrainSurface,
} from "../../packages/caustic/src/train.ts";
import { runHeadlessJob } from "../../packages/api/src/index.ts";
import { composeMatrices, freeSpaceMatrix, thinLensMatrix, type AbcdMatrix } from "../../packages/optics/src/matrix.ts";
import { qAtZ, radiusFromQ, transformQ, waistFromQ } from "../../packages/optics/src/gaussian.ts";
import { surfaceStackMatrix, thickSphericalLensStack } from "../../packages/optics/src/surface-stack.ts";

// Messstrecke Stufe 1 (Plan/MESSSTRECKE_RUECKRECHNUNG_PLAN v1, Abschnitt
// "Tests" T3 bis T8 und die Ablehnungstabelle). Die Tests laufen gegen die
// ECHTEN Funktionen: synthetische Kaustik -> fitCausticCampaign ->
// deembedCampaignFit. Keine zweite Formel im Testfile.

const wavelengthUm = 1.064;
const m2 = 1.3;
const w0SourceMm = 1;
const sourceToEntryMm = 250;
const focalLengthMm = 25;
const entryZmm = 0;

const sourceQ = qAtZ(0, w0SourceMm, wavelengthUm, m2);
const lambdaEffMm = m2 * umToMm(wavelengthUm);

type Sigma = [number, number, number];

function mapSigma(sigma: Sigma, matrix: AbcdMatrix): Sigma {
  const [s11, s22, s12] = sigma;
  const { a, b, c, d } = matrix;
  return [
    a * a * s11 + 2 * a * b * s12 + b * b * s22,
    c * c * s11 + 2 * c * d * s12 + d * d * s22,
    a * c * s11 + (a * d + b * c) * s12 + b * d * s22,
  ];
}

function sigmaDet(sigma: Sigma): number {
  return sigma[0] * sigma[1] - sigma[2] * sigma[2];
}

// Die Quellebene traegt die Taille. Mit zR = pi*w0^2/lambda_eff gilt
// Sigma11 = w0^2/4 und Sigma22 = Sigma11/zR^2 = (lambda_eff/(2*pi*w0))^2;
// damit ist det Sigma = (M2*lambda/(4*pi))^2, die Invariante der zweiten
// Momente — und zR = sqrt(det Sigma)/Sigma22 faellt auf pi*w0^2/lambda_eff
// zurueck, genau die Zahl, die deembedCampaignFit fuehrt.
const sourceSigma: Sigma = [
  (w0SourceMm * w0SourceMm) / 4,
  Math.pow(lambdaEffMm / (2 * Math.PI * w0SourceMm), 2),
  0,
];

function relative(actual: number, expected: number): number {
  return Math.abs((actual - expected) / expected);
}

// ---------------------------------------------------------------------------
// Synthetische Kaustik hinter der Messlinse
// ---------------------------------------------------------------------------

/** Matrix der wahren Kette: Quelle -> L -> Optik -> bildseitige Luecke. */
function trueChainMs(optic: AbcdMatrix, gapMm: number): AbcdMatrix {
  return composeMatrices([freeSpaceMatrix(sourceToEntryMm), optic, freeSpaceMatrix(gapMm)]);
}

/** q der Wahren Kette an der Kampagnenkoordinate zMm (Eintritt bei entryZmm = 0). */
function trueQAt(optic: AbcdMatrix, zMm: number): ReturnType<typeof qAtZ> {
  return transformQ(sourceQ, trueChainMs(optic, zMm - entryZmm));
}

function frame(frameId: string, zMm: number, sMm2: number): CausticFrameObservation {
  const observation: CausticFrameObservation = {
    schemaVersion: "1",
    frameId,
    zMm,
    widthPx: 512,
    heightPx: 512,
    dtype: "uint16",
    calibration: { pixelPitchUmX: 3.45, pixelPitchUmY: 3.45 },
    mapping: { swapXY: false, flipX: false, flipY: true, offsetXmm: 0, offsetYmm: 0, confirmed: true },
    radiometry: {
      status: "linear",
      channel: "gray",
      bitDepth: 16,
      iccPresent: false,
      cameraLutKnown: true,
      detectorLinearityConfirmed: true,
      flatFieldStatus: "verified-negligible",
      source: "user",
    },
    background: { method: "corner-median", degraded: false },
    roi: {
      rect: { x0: 0, y0: 0, width: 512, height: 512 },
      source: "suggested-union",
      coverageSigmaX: 5,
      coverageSigmaY: 5,
      clampedX: false,
      clampedY: false,
      unionComponentCount: 1,
    },
    lab: { frame: "beamline-xy", centroidXmm: 0, centroidYmm: 0, covXxMm2: sMm2 / 4, covYyMm2: sMm2 / 4, covXyMm2: 0 },
    widths: { wxMm: Math.sqrt(sMm2), wyMm: Math.sqrt(sMm2), sxMm2: sMm2, syMm2: sMm2, d4SigmaXmm: 2 * Math.sqrt(sMm2), d4SigmaYmm: 2 * Math.sqrt(sMm2) },
    signal: { sumCounts: 1e6, absSumCounts: 1e6, negativeFraction: 0, finiteFraction: 1 },
    noise: {
      sigmaBCounts: 4,
      scaleSource: "mad",
      available: true,
      mcRealizations: 64,
      decimationFactor: 1,
      centroidErrorCovMm2: [0, 0, 0],
      covBiasMm2: [0, 0, 0],
      widthScatterPercentX: 0.6,
      widthScatterPercentY: 0.6,
      sVarianceMm4X: (0.012 * sMm2) ** 2,
      sVarianceMm4Y: (0.012 * sMm2) ** 2,
      seed: 0x1234,
      prng: "mulberry32-v1",
    },
    sweep: {
      status: "usable",
      reasons: [],
      hadUnclampedExpansion: true,
      convergenceX: [],
      convergenceY: [],
      ringSignalCounts: 0,
      ringNullQ99Counts: 1,
      ringFarSignalCounts: 0,
      ringFarNullQ99Counts: 1,
      ringFarClamped: false,
      outerExcess: false,
      variants: [],
    },
    resolution: { sigmaPxX: 12, sigmaPxY: 12, sigmaMinorPx: 12 },
    truncation: { boundPercentX: -0.107, boundPercentY: -0.107 },
    diagnostics: {
      saturated: false,
      clipped: false,
      edgeTouch: false,
      nonFiniteFraction: 0,
      beamInBackgroundReference: false,
      hotPixelCount: 0,
      multiPeak: false,
    },
    planeStatus: "usable",
    planeReasons: [],
    fingerprint: "",
    warnings: [],
  };
  return { ...observation, fingerprint: observationFingerprint(observation) };
}

/**
 * Synthetische Kampagne mit 12 Ebenen um die gemessene Taille herum
 * (+-0.2/0.6/1.0/2.0/2.5/3.0 z_R) — dasselbe Referenzdesign wie
 * tests/unit/caustic-fit.test.ts, nur kommt s(z) hier aus der ECHTEN
 * Vorwaertsrechnung durch die Messlinse.
 */
function syntheticCampaign(optic: AbcdMatrix, measuredZRMm: number, measuredWaistZmm: number) {
  const zValues = [0.2, 0.6, 1.0, 2.0, 2.5, 3.0].flatMap((factor) => [
    measuredWaistZmm - factor * measuredZRMm,
    measuredWaistZmm + factor * measuredZRMm,
  ]);
  const groups: CausticGroupInput[] = zValues.map((zMm, index) => {
    const w = radiusFromQ(trueQAt(optic, zMm), wavelengthUm, m2);
    return { groupId: `g${index}`, zMm, frames: [frame(`f${index}`, zMm, w * w)], weighting: "equal" };
  });
  return {
    schemaVersion: "1" as const,
    wavelengthUm,
    zRefMm: measuredWaistZmm,
    source: "intrinsic" as const,
    fitWeighting: "ols" as const,
    calibration: {
      pitchX: { kind: "fixed" as const },
      pitchY: { kind: "fixed" as const },
      wavelength: { kind: "fixed" as const },
      zOrigin: { kind: "fixed" as const },
      zScale: { kind: "fixed" as const },
      prng: { name: "mulberry32-v1" as const, seed: 1 },
    },
    groups,
  };
}

function trainWith(
  optic: MeasurementTrainOptic,
  campaignZRefMm: number,
  uncertainty: MeasurementTrain["uncertainty"],
  overrides: Partial<Pick<MeasurementTrain, "wavelengthUm" | "entryZmm" | "sourceToEntryMm">> = {},
): MeasurementTrain {
  const train = {
    schemaVersion: "1" as const,
    wavelengthUm: overrides.wavelengthUm ?? wavelengthUm,
    campaignZRefMm,
    optic,
    sourceToEntryMm: overrides.sourceToEntryMm ?? sourceToEntryMm,
    entryZmm: overrides.entryZmm ?? entryZmm,
    uncertainty,
    fingerprint: "",
  } as MeasurementTrain;
  return { ...train, fingerprint: measurementTrainFingerprint(train) };
}

const fixedAll: MeasurementTrain["uncertainty"] = {
  sourceToEntry: { kind: "fixed" },
  entryZ: { kind: "fixed" },
  focalLength: { kind: "fixed" },
};

const thinOptic: MeasurementTrainOptic = { kind: "thin-lens", focalLengthMm };

/**
 * Fit-Datensatz, der GENAU zu einer bekannten Vorwaertsrechnung passt: die
 * zweiten Momente an der Bezugsebene sind die vorwaerts abgebildeten, die
 * gemessene Taille ist die Taille des vorwaerts gerechneten Strahls.
 */
function fitFromSigma(input: { sigmaRef: Sigma; m2Measured: number; measuredW0Mm: number; zRefMm: number }): CausticCampaignFit {
  const theta = (input.m2Measured * umToMm(wavelengthUm)) / (Math.PI * input.measuredW0Mm);
  const axis = (label: "x" | "y"): CausticAxisFit => ({
    axis: label,
    a: theta * theta,
    b: 0,
    c: input.measuredW0Mm * input.measuredW0Mm,
    // Die Bezugsebene liegt bei allen Aufrufern GENAU in der gemessenen
    // Taille; die gemessene Taillenlage ist deshalb z_ref in
    // Kampagnenkoordinaten. Eine 0 hier waere eine zweite, widersprechende
    // Wahrheit - und genau der Wert, an dem die Brennpunktprobe haengt (E-03).
    z0Mm: input.zRefMm,
    w0Mm: input.measuredW0Mm,
    thetaRad: theta,
    zRMm: input.measuredW0Mm / theta,
    m2: input.m2Measured,
    m2CanonicalizedNominal: false,
    scaling: { zcMm: 0, zsMm: 1 },
    kappaR: 1,
    rank: 3,
    lackOfFit: null,
    gates: {
      nGroups: 12,
      nNear: 6,
      nFar: 6,
      nBefore: 6,
      nAfter: 6,
      rankOk: true,
      conditionOk: true,
      physicalOk: true,
      lofOk: null,
      planesOk: true,
    },
    fitStatus: "ready",
    reasons: [],
  });
  return {
    schemaVersion: "1",
    x: axis("x"),
    y: axis("y"),
    xyDiagnostic: null,
    sigmaAtRef: { x: input.sigmaRef, y: input.sigmaRef },
    includedGroupIds: [],
    excludedGroups: [],
    campaignPlaneStatus: "usable",
    source: "intrinsic",
    wavelengthUm,
    zRefMm: input.zRefMm,
    campaignFingerprint: "synthetic-campaign",
    fingerprint: "synthetic-fit",
    warnings: [],
  };
}

// ---------------------------------------------------------------------------
// Rundlauf ohne Fit: bekannte Quelle vorwaerts, dann zurueck
// ---------------------------------------------------------------------------

test("Rundlauf ohne Fit: Quelle durch eine bekannte Strecke und zurueck findet w0 auf 1e-9 mm und z0 auf 1e-9 mm (T1/T2-Niveau)", () => {
  const stack = surfaceStackMatrix(
    thickSphericalLensStack({ id: "l", radius1Mm: 25.8, radius2Mm: -25.8, thicknessMm: 5, refractiveIndex: 1.51509 }),
  );
  const cases: Array<{ label: string; optic: AbcdMatrix; thicknessMm: number }> = [
    { label: "thin lens", optic: thinLensMatrix(focalLengthMm), thicknessMm: 0 },
    { label: "5 mm stack", optic: stack, thicknessMm: 5 },
  ];
  for (const entry of cases) {
    // Bezugsebene genau in die gemessene Taille legen: die Probe laeuft bis
    // zum Austritt der Optik (entryZmm + Dicke), die gemessene Taillenlage
    // wird von dort aus gezaehlt. Genau so zaehlt deembedCampaignFit die
    // bildseitige Luecke: gapMm = campaignZRefMm - (entryZmm + Dicke).
    const afterOptic = transformQ(sourceQ, trueChainMs(entry.optic, 0));
    const measured = waistFromQ(afterOptic, wavelengthUm, m2);
    const zRefMm = entryZmm + entry.thicknessMm + measured.waistOffsetMm;
    const fit = fitFromSigma({
      sigmaRef: mapSigma(sourceSigma, trueChainMs(entry.optic, zRefMm - entryZmm - entry.thicknessMm)),
      m2Measured: m2,
      measuredW0Mm: measured.waistRadiusMm,
      zRefMm,
    });
    const recovery = deembedCampaignFit(fit, trainWith(entry.optic === stack ? {
      kind: "surface-stack",
      surfaces: [
        { radiusMm: 25.8, thicknessAfterMm: 5, refractiveIndexAfter: 1.51509 },
        { radiusMm: -25.8, thicknessAfterMm: 0, refractiveIndexAfter: 1 },
      ],
    } : thinOptic, zRefMm, fixedAll));
    assert.equal(recovery.ok, true, `${entry.label}: ${recovery.ok ? "" : recovery.errors.join("; ")}`);
    if (!recovery.ok) continue;
    assert.ok(relative(recovery.value.x.w0Mm, w0SourceMm) < 1e-9, `${entry.label} w0 ${recovery.value.x.w0Mm}`);
    assert.ok(Math.abs(recovery.value.x.z0Mm) < 1e-9, `${entry.label} z0 ${recovery.value.x.z0Mm}`);
    assert.ok(relative(recovery.value.x.zRMm, sourceQ.im) < 1e-9, `${entry.label} zR`);
    // T5: M2 wird durchgereicht, nicht neu gerechnet.
    assert.ok(Object.is(recovery.value.x.m2, fit.x.m2));
    // Richtungsschranke: die wahre Quelle ist rund 100x groesser als die Messung.
    assert.ok(recovery.value.x.waistRatio > 50, `${entry.label} V ${recovery.value.x.waistRatio}`);
  }
});

// ---------------------------------------------------------------------------
// Rundlauf mit Fit: synthetische Kaustik, fitten, zurueckrechnen
// ---------------------------------------------------------------------------

test("Rundlauf mit Fit: synthetische Kaustik durch 250 mm + f = 25 mm, gefittet und zurueckgerechnet, findet die Quelle auf 1e-9 (T4)", () => {
  const afterOptic = transformQ(sourceQ, trueChainMs(thinLensMatrix(focalLengthMm), 0));
  const measured = waistFromQ(afterOptic, wavelengthUm, m2);
  const measuredWaistZmm = entryZmm + measured.waistOffsetMm;
  const fit = fitCausticCampaign(syntheticCampaign(thinLensMatrix(focalLengthMm), measured.waistRadiusMm / Math.sqrt(1), measuredWaistZmm));

  // Der Fit selbst muss die gemessene Taille und das M2 tragen.
  assert.ok(relative(fit.x.w0Mm, measured.waistRadiusMm) < 1e-9, `fit w0 ${fit.x.w0Mm} vs ${measured.waistRadiusMm}`);
  assert.ok(relative(fit.x.m2, m2) < 1e-9, `fit m2 ${fit.x.m2}`);

  const train = trainWith(thinOptic, measuredWaistZmm, fixedAll);
  const recovery = deembedCampaignFit(fit, train);
  assert.equal(recovery.ok, true, recovery.ok ? "" : recovery.errors.join("; "));
  if (!recovery.ok) return;
  assert.ok(relative(recovery.value.x.w0Mm, w0SourceMm) < 1e-9, `w0 ${recovery.value.x.w0Mm}`);
  assert.ok(Math.abs(recovery.value.x.z0Mm) < 1e-9, `z0 ${recovery.value.x.z0Mm}`);
  // M2 bitgleich (T5): das M2 wird durchgereicht, nicht aus dem Ergebnis gerechnet.
  assert.ok(Object.is(recovery.value.x.m2, fit.x.m2));
  assert.ok(Object.is(recovery.value.y.m2, fit.y.m2));
  assert.ok(recovery.value.x.amplification > 50, `V^2 ${recovery.value.x.amplification}`);
  // Ableitungen: Austritt = Eintritt (duenn), bildseitige Luecke bis z_ref.
  assert.equal(recovery.value.derived.exitZmm, entryZmm);
  assert.ok(relative(recovery.value.derived.imageGapMm, measuredWaistZmm) < 1e-12);
  assert.equal(recovery.value.derived.card.backFocalLengthMm, focalLengthMm);
  // Brennpunktprobe: Ausweis, nie ein Tor.
  assert.equal(recovery.value.x.focalProbe?.gate, false);
});

// ---------------------------------------------------------------------------
// T3 — die Richtung: M statt M^-1 muss fallen
// ---------------------------------------------------------------------------

test("T3: die Vorwaertsmatrix statt der Inversen liefert NICHT die Quelle, und die Richtungsschranke taeuscht keine Identitaet", () => {
  const afterOptic = transformQ(sourceQ, trueChainMs(thinLensMatrix(focalLengthMm), 0));
  const measured = waistFromQ(afterOptic, wavelengthUm, m2);
  const zRefMm = entryZmm + measured.waistOffsetMm;
  const chain = trueChainMs(thinLensMatrix(focalLengthMm), zRefMm - entryZmm);
  const sigmaRef = mapSigma(sourceSigma, chain);

  // Korrekt: M^-1. Falsch: M noch einmal vorwaerts.
  const correct = mapSigma(sigmaRef, { a: chain.d, b: -chain.b, c: -chain.c, d: chain.a });
  const wrong = mapSigma(sigmaRef, chain);
  const w0Of = (sigma: Sigma): number => (2 * Math.sqrt(sigmaDet(sigma))) / Math.sqrt(sigma[1]);

  assert.ok(relative(w0Of(correct), w0SourceMm) < 1e-12, `correct w0 ${w0Of(correct)}`);
  assert.ok(Math.abs(w0Of(correct) - w0Of(wrong)) / w0Of(correct) > 0.5, `wrong w0 ${w0Of(wrong)}`);
  // Richtungsschranke gegen eine zufaellig taeuschende Identitaet (f -> unendlich):
  // die korrekte Rueckrechnung vergroessert die Taille um mehr als 50x, die
  // Vorwaertsanwendung nicht.
  const vCorrect = w0Of(correct) / measured.waistRadiusMm;
  const vWrong = w0Of(wrong) / measured.waistRadiusMm;
  assert.ok(vCorrect > 50, `V ${vCorrect}`);
  assert.ok(vWrong < 50, `wrong V ${vWrong}`);
});

// ---------------------------------------------------------------------------
// T6 — die dicke Linse, faelschlich als duenne Linse am Scheitel
// ---------------------------------------------------------------------------

test("T6: eine 5-mm-Linse, faelschlich als duenne Linse am ersten Scheitel gerechnet, kommt grob falsch heraus", () => {
  const stackOptic: MeasurementTrainOptic = {
    kind: "surface-stack",
    surfaces: [
      { radiusMm: 25.8, thicknessAfterMm: 5, refractiveIndexAfter: 1.51509 },
      { radiusMm: -25.8, thicknessAfterMm: 0, refractiveIndexAfter: 1 },
    ],
  };
  const stackMatrix = surfaceStackMatrix(
    thickSphericalLensStack({ id: "l", radius1Mm: 25.8, radius2Mm: -25.8, thicknessMm: 5, refractiveIndex: 1.51509 }),
  );
  // Probe bis zum Austritt (5 mm hinter dem Eintritt), Taillenlage von dort;
  // die Bezugsebene liegt damit in der gemessenen Taille und der bildseitige
  // Spalt laeuft vom Austritt bis z_ref — genauso rechnet die Rueckrechnung.
  const afterStack = transformQ(sourceQ, trueChainMs(stackMatrix, 0));
  const measured = waistFromQ(afterStack, wavelengthUm, m2);
  const zRefMm = entryZmm + 5 + measured.waistOffsetMm;
  const fit = fitFromSigma({
    sigmaRef: mapSigma(sourceSigma, trueChainMs(stackMatrix, zRefMm - entryZmm - 5)),
    m2Measured: m2,
    measuredW0Mm: measured.waistRadiusMm,
    zRefMm,
  });

  // (1) Kontrollzweig mit der Stapelmatrix: wieder 1e-9.
  const correct = deembedCampaignFit(fit, trainWith(stackOptic, zRefMm, fixedAll));
  assert.equal(correct.ok, true, correct.ok ? "" : correct.errors.join("; "));
  if (correct.ok) {
    assert.ok(relative(correct.value.x.w0Mm, w0SourceMm) < 1e-9, `stack w0 ${correct.value.x.w0Mm}`);
    assert.ok(Math.abs(correct.value.x.z0Mm) < 1e-9, `stack z0 ${correct.value.x.z0Mm}`);
  }

  // (2) Dieselbe Linse als duenne Linse am ersten Scheitel: das MUSS grob
  // falsch herauskommen (Plan: w0 ~ 0,064 mm statt 1 mm, z0 ~ +36 mm).
  const stackEfl = measurementTrainOpticCard(stackOptic).effectiveFocalLengthMm;
  assert.ok(stackEfl !== undefined && stackEfl > 0);
  const falseThin = deembedCampaignFit(fit, trainWith({ kind: "thin-lens", focalLengthMm: stackEfl ?? 25 }, zRefMm, fixedAll));
  if (falseThin.ok) {
    assert.ok(
      Math.abs(falseThin.value.x.w0Mm - w0SourceMm) > 0.5 || Math.abs(falseThin.value.x.z0Mm) > 10,
      `false thin looked right: w0 ${falseThin.value.x.w0Mm}, z0 ${falseThin.value.x.z0Mm}`,
    );
  } else {
    assert.ok(falseThin.reasons.length > 0);
  }
});

// ---------------------------------------------------------------------------
// T7 — Verstaerkungsfaktor und Empfindlichkeit
// ---------------------------------------------------------------------------

test("T7: die numerische Empfindlichkeit der Taillenlage ist -V^2 und gleich dem zR-Verhaeltnis, auf 2 %", () => {
  const afterOptic = transformQ(sourceQ, trueChainMs(thinLensMatrix(focalLengthMm), 0));
  const measured = waistFromQ(afterOptic, wavelengthUm, m2);
  const zRefMm = entryZmm + measured.waistOffsetMm;
  const fit = fitFromSigma({
    sigmaRef: mapSigma(sourceSigma, trueChainMs(thinLensMatrix(focalLengthMm), zRefMm - entryZmm)),
    m2Measured: m2,
    measuredW0Mm: measured.waistRadiusMm,
    zRefMm,
  });
  const recovery = deembedCampaignFit(fit, trainWith(thinOptic, zRefMm, fixedAll));
  assert.equal(recovery.ok, true, recovery.ok ? "" : recovery.errors.join("; "));
  if (!recovery.ok) return;
  const v = recovery.value.x.waistRatio;
  const vSquared = v * v;
  // Die Empfindlichkeit ist negativ; der Betrag muss V^2 auf 2 % treffen.
  const positionSensitivity = recovery.value.x.conditioning.positionSensitivityMmPerMm;
  assert.ok(positionSensitivity !== null && positionSensitivity < 0);
  assert.ok(relative(Math.abs(positionSensitivity ?? 0), vSquared) < 0.02, `|dz0/dd| ${positionSensitivity} vs V^2 ${vSquared}`);
  // V^2 ist das Verhaeltnis der Rayleighlaengen Quelle:MESSUNG. Die MESSUNG
  // traegt der Fit (fit.x.zRMm = pi*w0,Mess^2/lambda_eff); recovery.zRMm ist
  // dagegen die QUELL-seitige Laenge und deshalb fuer diesen Vergleich die
  // falsche Bezugsgroesse.
  assert.ok(relative(vSquared, sourceQ.im / fit.x.zRMm) < 0.02, `V^2 ${vSquared} vs zR ratio ${sourceQ.im / fit.x.zRMm}`);
  // Die Verstaerkung wird angezeigt, nie verschwiegen.
  assert.equal(recovery.value.amplification, recovery.value.x.amplification);
  assert.ok(recovery.value.x.amplification > 50);
  // neededEntryZ fuer 1 % in der Taille ist eine positive Zahl deutlich unter 1 mm.
  assert.ok(recovery.value.conditioning.neededEntryZMm !== null);
  assert.ok((recovery.value.conditioning.neededEntryZMm ?? 0) > 0 && (recovery.value.conditioning.neededEntryZMm ?? 0) < 1);
});

// ---------------------------------------------------------------------------
// T8 / T9 — Konditionsstufen und die benannte Sonde
// ---------------------------------------------------------------------------

test("T8: classifyRecoveryStage ist eine reine Funktion mit den Grenzen 2 % und 20 %", () => {
  assert.equal(classifyRecoveryStage(0), "footnote");
  assert.equal(classifyRecoveryStage(0.01), "footnote");
  assert.equal(classifyRecoveryStage(0.02), "footnote");
  assert.equal(classifyRecoveryStage(0.021), "warning");
  assert.equal(classifyRecoveryStage(0.1), "warning");
  assert.equal(classifyRecoveryStage(0.2), "warning");
  assert.equal(classifyRecoveryStage(0.201), "blocked-as-source");
  assert.equal(classifyRecoveryStage(0.5), "blocked-as-source");
  assert.throws(() => classifyRecoveryStage(Number.NaN), /waistSpread/);
  assert.throws(() => classifyRecoveryStage(-0.1), /waistSpread/);
  assert.equal(TRAIN_MARGIN_CLIPPED, 1);
  assert.equal(TRAIN_MARGIN_RISK, 1.5);
});

test("T9: eine unbekannte bildseitige Unsicherheit laeuft mit der benannten Konditionssonde und macht `complete` unerreichbar", () => {
  const afterOptic = transformQ(sourceQ, trueChainMs(thinLensMatrix(focalLengthMm), 0));
  const measured = waistFromQ(afterOptic, wavelengthUm, m2);
  const zRefMm = entryZmm + measured.waistOffsetMm;
  const fit = fitFromSigma({
    sigmaRef: mapSigma(sourceSigma, trueChainMs(thinLensMatrix(focalLengthMm), zRefMm - entryZmm)),
    m2Measured: m2,
    measuredW0Mm: measured.waistRadiusMm,
    zRefMm,
  });
  const train = trainWith(thinOptic, zRefMm, {
    sourceToEntry: { kind: "fixed" },
    entryZ: { kind: "unknown" },
    focalLength: { kind: "fixed" },
  });
  const recovery = deembedCampaignFit(fit, train);
  assert.equal(recovery.ok, true, recovery.ok ? "" : recovery.errors.join("; "));
  if (!recovery.ok) return;
  const conditioning = recovery.value.conditioning;
  assert.equal(conditioning.probeMm, 0.1);
  assert.equal(conditioning.probeUsed, true);
  assert.ok(conditioning.unquantified.includes("train-entry-z"));
  assert.ok(conditioning.x.probeUsedFor.includes("train-entry-z"));
  assert.notEqual(conditioning.uncertaintyStatus, "complete");
  assert.ok(conditioning.waistSpread > 0);
  // Die Sonde ist ein Status, keine stille Annahme: `complete` bleibt unerreichbar.
  assert.equal(conditioning.uncertaintyStatus, "review");
  // Der handlungsfaehige Ratschlag nennt eine laengere Brennweite mit Zahl.
  assert.ok(conditioning.x.advice.length >= 1);
  assert.ok(conditioning.x.advice.every((entry) => entry.focalLengthMm > focalLengthMm));
  assert.ok(conditioning.x.advice.some((entry) => entry.neededEntryZMm !== null && entry.neededEntryZMm > (conditioning.neededEntryZMm ?? 0)));
});

test("Konditionsstufen aus der echten Rechnung: +-10 um ergibt Fussnote, +-200 um Warnung, ein unbekanntes M2-Argument bleibt benannt", () => {
  const afterOptic = transformQ(sourceQ, trueChainMs(thinLensMatrix(focalLengthMm), 0));
  const measured = waistFromQ(afterOptic, wavelengthUm, m2);
  const zRefMm = entryZmm + measured.waistOffsetMm;
  const fit = fitFromSigma({
    sigmaRef: mapSigma(sourceSigma, trueChainMs(thinLensMatrix(focalLengthMm), zRefMm - entryZmm)),
    m2Measured: m2,
    measuredW0Mm: measured.waistRadiusMm,
    zRefMm,
  });
  const at = (entryZ: MeasurementTrain["uncertainty"]["entryZ"]) => {
    const recovery = deembedCampaignFit(
      fit,
      trainWith(thinOptic, zRefMm, { sourceToEntry: { kind: "fixed" }, entryZ, focalLength: { kind: "fixed" } }),
    );
    assert.equal(recovery.ok, true, recovery.ok ? "" : recovery.errors.join("; "));
    return recovery.ok ? recovery.value.conditioning : undefined;
  };
  const tight = at({ kind: "normal", sigma: 0.01 });
  // Die Bezugsebene liegt in der gemessenen Taille, also nahe am bildseitigen
  // Fokus: dort ist die erste Ableitung von w0 nach dem Eintrittsdatum klein,
  // aber nicht null. Nachgerechnet ueber zR1 = delta/(eps'^2 + delta^2) ist die
  // relative Empfindlichkeit rund 0,36 je mm; +-50 um ergeben damit nur rund
  // 1,8 % (Fussnote, deshalb war die alte Erwartung zu streng). Erst deutlich
  // mehr ueberschreitet die 2-%-Schwelle: +-200 um ergeben rund 7 % (Warnung).
  const loose = at({ kind: "normal", sigma: 0.2 });
  assert.equal(tight?.stage, "footnote");
  assert.equal(loose?.stage, "warning");
  assert.ok((loose?.waistSpread ?? 0) > (tight?.waistSpread ?? 0));
  // M2 wird NIE aus Konditionsgruenden verweigert.
  assert.equal(tight?.m2Spread, 0);
  assert.equal(loose?.m2Spread, 0);
  assert.equal(loose?.adoptableAsSource, true);
  // R-08: die Abbildung getippter Schranken auf Halbbreiten in Millimetern.
  assert.equal(trainUncertaintyHalfWidthMm(250, { kind: "fixed" }), 0);
  assert.equal(trainUncertaintyHalfWidthMm(250, { kind: "normal", sigma: 5 }), 5);
  assert.equal(trainUncertaintyHalfWidthMm(250, { kind: "rectangular", halfWidth: 5 }), 5);
  assert.equal(trainUncertaintyHalfWidthMm(250, { kind: "triangular", halfWidth: 5 }), 5);
  assert.ok(relative(trainUncertaintyHalfWidthMm(100, { kind: "lognormal", sigmaLog: 0.02 }) ?? 0, 2) < 1e-12);
  assert.equal(trainUncertaintyHalfWidthMm(250, { kind: "unknown" }), undefined);
});

// ---------------------------------------------------------------------------
// Die harte Ablehnungstabelle
// ---------------------------------------------------------------------------

test("Ablehnungen: Zylinderoptik ausnahmslos (R-06), lambda, z_ref, Quelllage, afokal, Fassung, Stapel mit nachlaufender Luft", () => {
  const afterOptic = transformQ(sourceQ, trueChainMs(thinLensMatrix(focalLengthMm), 0));
  const measured = waistFromQ(afterOptic, wavelengthUm, m2);
  const zRefMm = entryZmm + measured.waistOffsetMm;
  const fit = fitFromSigma({
    sigmaRef: mapSigma(sourceSigma, trueChainMs(thinLensMatrix(focalLengthMm), zRefMm - entryZmm)),
    m2Measured: m2,
    measuredW0Mm: measured.waistRadiusMm,
    zRefMm,
  });
  const reasonsOf = (train: MeasurementTrain): string[] => {
    const result = deembedCampaignFit(fit, train);
    return result.ok ? [] : result.reasons;
  };

  // (1) Zylinderoptik — auch achsenparallel.
  const cylinder: MeasurementTrainOptic = { kind: "cylindrical-lens", focalLengthMm: 25, axis: "x" };
  const cylinderTrain = trainWith(cylinder, zRefMm, fixedAll);
  assert.ok(checkTrainAgainstFit(fit, cylinderTrain).reasons.includes("cylindrical-optic"));
  assert.ok(validateMeasurementTrain(cylinderTrain).ok === false);
  // Beide Wege weisen ab: der Validator als invalid-train, das Streckenurteil
  // als cylindrical-optic.
  assert.ok(reasonsOf(cylinderTrain).includes("invalid-train") || reasonsOf(cylinderTrain).includes("cylindrical-optic"));

  // (2) lambda und z_ref muessen zur Kampagne passen.
  assert.ok(reasonsOf(trainWith(thinOptic, zRefMm, fixedAll, { wavelengthUm: 1.0 })).includes("wavelength-mismatch"));
  assert.ok(reasonsOf(trainWith(thinOptic, zRefMm + 1, fixedAll)).includes("zref-mismatch"));

  // (3) Die Quelle muss stromauf liegen. Ein nicht-positives sourceToEntryMm
  //     faellt schon im Validator als `invalid-train` (0 ist dort keine positive
  //     Zahl); die typisierten Gruende `source-not-upstream`/`source-inside-optic`
  //     entstehen in checkTrainAgainstFit und werden hier direkt geprueft.
  assert.ok(reasonsOf(trainWith(thinOptic, zRefMm, fixedAll, { sourceToEntryMm: 0 })).includes("invalid-train"));
  assert.ok(checkTrainAgainstFit(fit, trainWith(thinOptic, zRefMm, fixedAll, { sourceToEntryMm: 0 })).reasons.includes("source-not-upstream"));
  assert.ok(checkTrainAgainstFit(fit, trainWith(thinOptic, zRefMm, fixedAll, { sourceToEntryMm: -10 })).reasons.includes("source-not-upstream"));
  const insideStack: MeasurementTrainOptic = {
    kind: "surface-stack",
    surfaces: [
      { radiusMm: 25.8, thicknessAfterMm: 5, refractiveIndexAfter: 1.51509 },
      { radiusMm: -25.8, thicknessAfterMm: 0, refractiveIndexAfter: 1 },
    ],
  };
  assert.ok(checkTrainAgainstFit(fit, trainWith(insideStack, zRefMm, fixedAll, { sourceToEntryMm: -3 })).reasons.includes("source-inside-optic"));

  // (4) Afokale Optik (alle Flaechen eben): keine endliche Brennweite.
  const afocalOptic: MeasurementTrainOptic = {
    kind: "surface-stack",
    surfaces: [
      { radiusMm: "Infinity", thicknessAfterMm: 5, refractiveIndexAfter: 1.51509 },
      { radiusMm: "Infinity", thicknessAfterMm: 0, refractiveIndexAfter: 1 },
    ],
  };
  assert.ok(measurementTrainOpticCard(afocalOptic).effectiveFocalLengthMm === undefined);
  assert.ok(reasonsOf(trainWith(afocalOptic, zRefMm, fixedAll)).includes("optic-afocal"));

  // (5) Stapel mit nachlaufender Luft / leerer Stapel: Ablehnung beim Anlegen.
  const trailingAir = trainWith(
    {
      kind: "surface-stack",
      surfaces: [
        { radiusMm: 25.8, thicknessAfterMm: 5, refractiveIndexAfter: 1.51509 },
        { radiusMm: -25.8, thicknessAfterMm: 5, refractiveIndexAfter: 1 },
      ],
    },
    zRefMm,
    fixedAll,
  );
  const trailingValidation = validateMeasurementTrain(trailingAir);
  assert.equal(trailingValidation.ok, false);
  if (!trailingValidation.ok) assert.ok(trailingValidation.errors.some((error) => error.includes("trailing air")));
  const empty = trainWith({ kind: "surface-stack", surfaces: [] as MeasurementTrainSurface[] }, zRefMm, fixedAll);
  assert.equal(validateMeasurementTrain(empty).ok, false);

  // (6) Fassung: 0,5 mm schneidet den rund 1 mm breiten Quellstrahl ab.
  const clipped = deembedCampaignFit(fit, trainWith({ kind: "thin-lens", focalLengthMm, apertureRadiusMm: 0.5 }, zRefMm, fixedAll));
  assert.equal(clipped.ok, false);
  if (!clipped.ok) assert.ok(clipped.reasons.includes("aperture-clipped"));
  const risky = deembedCampaignFit(fit, trainWith({ kind: "thin-lens", focalLengthMm, apertureRadiusMm: 1.35 }, zRefMm, fixedAll));
  assert.equal(risky.ok, true, risky.ok ? "" : risky.errors.join("; "));
  if (risky.ok) {
    assert.equal(risky.value.aperture.status, "risk");
    assert.equal(risky.value.conditioning.x.stage, "warning");
  }
  // Keine Fassung angegeben: Abschneiden konnte nicht geprueft werden, complete unerreichbar.
  const noAperture = deembedCampaignFit(fit, trainWith(thinOptic, zRefMm, fixedAll));
  assert.equal(noAperture.ok, true);
  if (noAperture.ok) {
    assert.equal(noAperture.value.aperture.status, "not-declared");
    assert.ok(noAperture.value.conditioning.unquantified.includes("optic-aperture"));
    assert.equal(noAperture.value.conditioning.uncertaintyStatus, "review");
  }

  // (7) Ein gesperrter Fit wird nie zur Quelle.
  const blocked = { ...fit, x: { ...fit.x, fitStatus: "blocked" as const } };
  const blockedResult = deembedCampaignFit(blocked, trainWith(thinOptic, zRefMm, fixedAll));
  assert.equal(blockedResult.ok, false);
  if (!blockedResult.ok) assert.ok(blockedResult.reasons.includes("fit-blocked"));
});

test("Ablehnung ohne neue Warncodes: das Ergebnis traegt leere warnings und typisierte Gruende", () => {
  const afterOptic = transformQ(sourceQ, trueChainMs(thinLensMatrix(focalLengthMm), 0));
  const measured = waistFromQ(afterOptic, wavelengthUm, m2);
  const zRefMm = entryZmm + measured.waistOffsetMm;
  const fit = fitFromSigma({
    sigmaRef: mapSigma(sourceSigma, trueChainMs(thinLensMatrix(focalLengthMm), zRefMm - entryZmm)),
    m2Measured: m2,
    measuredW0Mm: measured.waistRadiusMm,
    zRefMm,
  });
  const ok = deembedCampaignFit(fit, trainWith(thinOptic, zRefMm, fixedAll));
  assert.equal(ok.ok, true);
  if (ok.ok) assert.deepEqual(ok.value.warnings, []);
  const rejected = deembedCampaignFit(fit, trainWith(thinOptic, zRefMm + 1, fixedAll));
  assert.equal(rejected.ok, false);
  if (!rejected.ok) {
    assert.ok(rejected.reasons.length > 0);
    assert.ok(rejected.errors.length > 0);
  }
});

// ---------------------------------------------------------------------------
// Die beiden Kopf-Auftraege aus packages/api
// ---------------------------------------------------------------------------

test("Kopf-Auftraege: measurement-train-validate und measurement-train-recover laufen durch runHeadlessJob", () => {
  const afterOptic = transformQ(sourceQ, trueChainMs(thinLensMatrix(focalLengthMm), 0));
  const measured = waistFromQ(afterOptic, wavelengthUm, m2);
  const zRefMm = entryZmm + measured.waistOffsetMm;
  const fit = fitFromSigma({
    sigmaRef: mapSigma(sourceSigma, trueChainMs(thinLensMatrix(focalLengthMm), zRefMm - entryZmm)),
    m2Measured: m2,
    measuredW0Mm: measured.waistRadiusMm,
    zRefMm,
  });
  const train = trainWith(thinOptic, zRefMm, fixedAll);

  const validation = runHeadlessJob({ kind: "measurement-train-validate", input: { train, fit } });
  assert.equal(validation.ok, true, validation.ok ? "" : validation.errors.join("; "));
  if (validation.ok && validation.value.kind === "measurement-train-validate") {
    assert.equal(validation.value.result.fingerprint, measurementTrainFingerprint(train));
    assert.equal(validation.value.result.derived.exitZmm, entryZmm);
    assert.equal(validation.value.result.derived.backFocalDistanceMm, focalLengthMm);
    assert.deepEqual(validation.value.result.errors, []);
  }

  const recovery = runHeadlessJob({ kind: "measurement-train-recover", input: { fit, train } });
  assert.equal(recovery.ok, true, recovery.ok ? "" : recovery.errors.join("; "));
  if (recovery.ok && recovery.value.kind === "measurement-train-recover") {
    assert.equal(recovery.value.result.ok, true);
    if (recovery.value.result.ok) {
      assert.ok(relative(recovery.value.result.value.x.w0Mm, w0SourceMm) < 1e-9);
      assert.equal(recovery.value.result.value.trainFingerprint, measurementTrainFingerprint(train));
    }
  }

  // Eine malformte Strecke faellt, sie wird nicht stillschweigend gerechnet.
  const malformed = runHeadlessJob({ kind: "measurement-train-validate", input: { train: { schemaVersion: "1" }, fit } });
  assert.equal(malformed.ok, false);
  const mismatch = runHeadlessJob({
    kind: "measurement-train-validate",
    input: { train, fit: { ...fit, wavelengthUm: 1.0 } },
  });
  assert.equal(mismatch.ok, true);
  if (mismatch.ok && mismatch.value.kind === "measurement-train-validate") {
    assert.ok(mismatch.value.result.errors.length > 0);
  }
});

// ---------------------------------------------------------------------------
// Stufe 3 / Bahn U: E-01, E-03 und E-04 am nominalen Kern
// (Plan/MESSSTRECKE_RUECKRECHNUNG_PLAN v2.md, "Zusaetzliche Eigenbefunde an
// Stufe 1" und "Sonde, benoetigte Genauigkeit und Brennweitenrat";
// Tests U-T4 und U-T6).
// ---------------------------------------------------------------------------

/** Der Zahlenfall des Plans: M2 = 1, 1 mm Quelltaille, 250 mm, f = 25 mm. */
const planM2 = 1;
const planSourceQ = qAtZ(0, w0SourceMm, wavelengthUm, planM2);
const planSourceSigma: Sigma = [
  (w0SourceMm * w0SourceMm) / 4,
  Math.pow((planM2 * umToMm(wavelengthUm)) / (2 * Math.PI * w0SourceMm), 2),
  0,
];

function planScenario(focalLengthOfLensMm = focalLengthMm): {
  measuredW0Mm: number;
  zRefMm: number;
  fit: CausticCampaignFit;
} {
  const optic = thinLensMatrix(focalLengthOfLensMm);
  const measured = waistFromQ(transformQ(planSourceQ, trueChainMs(optic, 0)), wavelengthUm, planM2);
  const zRefMm = entryZmm + measured.waistOffsetMm;
  const fit = fitFromSigma({
    sigmaRef: mapSigma(planSourceSigma, trueChainMs(optic, zRefMm - entryZmm)),
    m2Measured: planM2,
    measuredW0Mm: measured.waistRadiusMm,
    zRefMm,
  });
  return { measuredW0Mm: measured.waistRadiusMm, zRefMm, fit };
}

/**
 * Astigmatischer Fit: x und y tragen VERSCHIEDENE Quellen und dieselbe
 * Bezugsebene. Genau daran faellt eine x-only-Ableitung auf.
 */
function astigmaticFit(input: {
  x: { w0Mm: number; m2: number; waistAtSourceZmm: number };
  y: { w0Mm: number; m2: number; waistAtSourceZmm: number };
  zRefMm: number;
}): { fit: CausticCampaignFit; measured: Record<"x" | "y", { w0Mm: number; z0Mm: number }> } {
  const optic = thinLensMatrix(focalLengthMm);
  const build = (axis: "x" | "y") => {
    const spec = input[axis];
    const lambdaEffMm = spec.m2 * umToMm(wavelengthUm);
    const sigmaSource: Sigma = [
      (spec.w0Mm * spec.w0Mm) / 4 + (spec.waistAtSourceZmm * spec.waistAtSourceZmm * Math.pow(lambdaEffMm / (Math.PI * spec.w0Mm), 2)) / 4,
      Math.pow(lambdaEffMm / (2 * Math.PI * spec.w0Mm), 2),
      (-spec.waistAtSourceZmm * Math.pow(lambdaEffMm / (Math.PI * spec.w0Mm), 2)) / 4,
    ];
    const sigmaRef = mapSigma(sigmaSource, trueChainMs(optic, input.zRefMm - entryZmm));
    const q = transformQ(qAtZ(-spec.waistAtSourceZmm, spec.w0Mm, wavelengthUm, spec.m2), trueChainMs(optic, input.zRefMm - entryZmm));
    const waist = waistFromQ(q, wavelengthUm, spec.m2);
    return { sigmaRef, measured: { w0Mm: waist.waistRadiusMm, z0Mm: input.zRefMm + waist.waistOffsetMm } };
  };
  const x = build("x");
  const y = build("y");
  const axisFit = (label: "x" | "y", spec: { w0Mm: number; m2: number }, measured: { w0Mm: number; z0Mm: number }): CausticAxisFit => {
    const theta = (spec.m2 * umToMm(wavelengthUm)) / (Math.PI * measured.w0Mm);
    return {
      axis: label,
      a: theta * theta,
      b: 0,
      c: measured.w0Mm * measured.w0Mm,
      z0Mm: measured.z0Mm,
      w0Mm: measured.w0Mm,
      thetaRad: theta,
      zRMm: measured.w0Mm / theta,
      m2: spec.m2,
      m2CanonicalizedNominal: false,
      scaling: { zcMm: 0, zsMm: 1 },
      kappaR: 1,
      rank: 3,
      lackOfFit: null,
      gates: {
        nGroups: 12,
        nNear: 6,
        nFar: 6,
        nBefore: 6,
        nAfter: 6,
        rankOk: true,
        conditionOk: true,
        physicalOk: true,
        lofOk: null,
        planesOk: true,
      },
      fitStatus: "ready",
      reasons: [],
    };
  };
  return {
    fit: {
      schemaVersion: "1",
      x: axisFit("x", input.x, x.measured),
      y: axisFit("y", input.y, y.measured),
      xyDiagnostic: null,
      sigmaAtRef: { x: x.sigmaRef, y: y.sigmaRef },
      includedGroupIds: [],
      excludedGroups: [],
      campaignPlaneStatus: "usable",
      source: "intrinsic",
      wavelengthUm,
      zRefMm: input.zRefMm,
      campaignFingerprint: "astigmatic-campaign",
      fingerprint: "astigmatic-fit",
      warnings: [],
    },
    measured: { x: x.measured, y: y.measured },
  };
}

test("U-T4 / E-01: die Kondition jeder Achse wird aus IHREN Daten gerechnet, nicht aus x", () => {
  // Quelle x: 1 mm, M2 = 1, Taille in der Quellebene.
  // Quelle y: 0,4 mm, M2 = 1,7, Taille 30 mm stromab der Quellebene.
  const xSpec = { w0Mm: 1, m2: 1, waistAtSourceZmm: 0 };
  const ySpec = { w0Mm: 0.4, m2: 1.7, waistAtSourceZmm: 30 };
  const reference = planScenario();
  const { fit, measured } = astigmaticFit({ x: xSpec, y: ySpec, zRefMm: reference.zRefMm });

  const recovery = deembedCampaignFit(fit, trainWith(thinOptic, reference.zRefMm, fixedAll));
  assert.equal(recovery.ok, true, recovery.ok ? "" : recovery.errors.join("; "));
  if (!recovery.ok) return;

  // Die nominalen Werte treffen beide Achsen.
  assert.ok(relative(recovery.value.x.w0Mm, xSpec.w0Mm) < 1e-9, `x w0 ${recovery.value.x.w0Mm}`);
  assert.ok(Math.abs(recovery.value.x.z0Mm - xSpec.waistAtSourceZmm) < 1e-9, `x z0 ${recovery.value.x.z0Mm}`);
  assert.ok(relative(recovery.value.y.w0Mm, ySpec.w0Mm) < 1e-9, `y w0 ${recovery.value.y.w0Mm}`);
  assert.ok(relative(recovery.value.y.z0Mm, ySpec.waistAtSourceZmm) < 1e-8, `y z0 ${recovery.value.y.z0Mm}`);
  assert.equal(recovery.value.y.m2, 1.7);

  // Eigene numerische Referenz je Achse aus der Vorwaerts-/q-Rechnung des
  // Testfiles: die Taillenlage gegen eine verschobene Eintrittsposition.
  const step = 1e-5;
  const backAxis = (axis: "x" | "y", entryShiftMm: number): { w0Mm: number; z0Mm: number } => {
    const chain = trueChainMs(thinLensMatrix(focalLengthMm), reference.zRefMm - (entryZmm + entryShiftMm));
    const determinant = chain.a * chain.d - chain.b * chain.c;
    const inverse: AbcdMatrix = {
      a: chain.d / determinant,
      b: -chain.b / determinant,
      c: -chain.c / determinant,
      d: chain.a / determinant,
    };
    const sigma = mapSigma(fit.sigmaAtRef[axis], inverse);
    const det = sigmaDet(sigma);
    return { w0Mm: (2 * Math.sqrt(det)) / Math.sqrt(sigma[1]), z0Mm: -sigma[2] / sigma[1] };
  };
  for (const axis of ["x", "y"] as const) {
    const oracle = (backAxis(axis, step).z0Mm - backAxis(axis, -step).z0Mm) / (2 * step);
    const reported: number | null = recovery.value[axis].conditioning.positionSensitivityMmPerMm;
    assert.ok(reported !== null);
    // Das Feld traegt das Vorzeichen der d-Ableitung, also -dz0/dentryZ.
    assert.ok(relative(Math.abs(reported ?? 0), Math.abs(oracle)) < 1e-4, `${axis}: ${reported} vs ${oracle}`);
  }

  // Y besitzt eine DEUTLICH andere Kondition als X. Eine x-only-Ableitung
  // haette beide Achsen identisch gemacht.
  const sensitivityX = Math.abs(recovery.value.x.conditioning.positionSensitivityMmPerMm ?? 0);
  const sensitivityY = Math.abs(recovery.value.y.conditioning.positionSensitivityMmPerMm ?? 0);
  assert.ok(sensitivityX > 0 && sensitivityY > 0);
  assert.ok(Math.max(sensitivityX, sensitivityY) / Math.min(sensitivityX, sensitivityY) > 2, `${sensitivityX} vs ${sensitivityY}`);
  assert.notEqual(recovery.value.x.conditioning.neededEntryZMm, recovery.value.y.conditioning.neededEntryZMm);
  assert.notEqual(recovery.value.x.conditioning.waistSensitivityPerMm, recovery.value.y.conditioning.waistSensitivityPerMm);

  // Und die Achsen bleiben an ihren eigenen Messwerten gebunden.
  assert.notEqual(measured.x.w0Mm, measured.y.w0Mm);
});

test("E-03: die Brennpunktprobe misst die GEMESSENE Taille hinter dem Optikaustritt, nicht die negative Strecke", () => {
  const scenario = planScenario();
  const recovery = deembedCampaignFit(scenario.fit, trainWith(thinOptic, scenario.zRefMm, fixedAll));
  assert.equal(recovery.ok, true, recovery.ok ? "" : recovery.errors.join("; "));
  if (!recovery.ok) return;

  const probe = recovery.value.x.focalProbe;
  assert.ok(probe !== null);
  if (probe === null) return;
  // Die nachgerechnete Zahl des Plans, in mm hinter dem Austrittsscheitel.
  assert.ok(Math.abs(probe.waistFromExitMm - 25.01603730582531) <= 1e-8, `probe ${probe.waistFromExitMm}`);
  assert.equal(probe.waistFromExitMm, scenario.fit.x.z0Mm - recovery.value.derived.exitZmm);
  assert.equal(probe.backFocalLengthMm, focalLengthMm);
  // Die alte Rechnung lieferte genau -L. Das darf nie wieder herauskommen.
  assert.notEqual(probe.waistFromExitMm, -sourceToEntryMm);
  assert.ok(probe.waistFromExitMm > 0, `the measured waist sits downstream of the exit (${probe.waistFromExitMm})`);
  assert.ok(Math.abs(probe.deltaRelative) < 1e-3, `delta ${probe.deltaRelative}`);
  // Die Probe bleibt Anzeige und sperrt nichts.
  assert.equal(probe.gate, false);

  // Gegenprobe mit einem STAPEL: das Datum ist der Austritt, nicht der Eintritt.
  const stackSurfaces: MeasurementTrainSurface[] = [
    { radiusMm: 25.8, thicknessAfterMm: 5, refractiveIndexAfter: 1.51509 },
    { radiusMm: -25.8, thicknessAfterMm: 0, refractiveIndexAfter: 1 },
  ];
  const stackOptic: MeasurementTrainOptic = { kind: "surface-stack", surfaces: stackSurfaces };
  const stackMatrix = surfaceStackMatrix(
    thickSphericalLensStack({ id: "l", radius1Mm: 25.8, radius2Mm: -25.8, thicknessMm: 5, refractiveIndex: 1.51509 }),
  );
  const stackMeasured = waistFromQ(transformQ(planSourceQ, trueChainMs(stackMatrix, 0)), wavelengthUm, planM2);
  const stackZRefMm = entryZmm + 5 + stackMeasured.waistOffsetMm;
  const stackFit = fitFromSigma({
    sigmaRef: mapSigma(planSourceSigma, trueChainMs(stackMatrix, stackZRefMm - entryZmm - 5)),
    m2Measured: planM2,
    measuredW0Mm: stackMeasured.waistRadiusMm,
    zRefMm: stackZRefMm,
  });
  const stackRecovery = deembedCampaignFit(stackFit, trainWith(stackOptic, stackZRefMm, fixedAll));
  assert.equal(stackRecovery.ok, true, stackRecovery.ok ? "" : stackRecovery.errors.join("; "));
  if (!stackRecovery.ok) return;
  const stackProbe = stackRecovery.value.x.focalProbe;
  assert.ok(stackProbe !== null);
  if (stackProbe === null) return;
  assert.equal(stackRecovery.value.derived.exitZmm, entryZmm + 5);
  assert.equal(stackProbe.waistFromExitMm, stackFit.x.z0Mm - (entryZmm + 5));
  assert.ok(stackProbe.waistFromExitMm > 0);
});

test("U-T6 / E-04: symmetrische Positionsschranke 18 um, und der Brennweitenrat rechnet eine NEUE Messung derselben Quelle", () => {
  const scenario = planScenario();
  const recovery = deembedCampaignFit(scenario.fit, trainWith(thinOptic, scenario.zRefMm, fixedAll));
  assert.equal(recovery.ok, true, recovery.ok ? "" : recovery.errors.join("; "));
  if (!recovery.ok) return;

  // Der nachgerechnete Zahlenfall: rund 18 um fuer 1 % Taillenabweichung.
  const bound = recovery.value.x.conditioning.neededEntryZMm;
  assert.ok(bound !== null);
  assert.ok(Math.abs((bound ?? 0) - 0.018046436356703666) <= 2e-6 + 1e-5 * 0.018046436356703666, `bound ${bound}`);
  assert.equal(recovery.value.x.conditioning.neededEntryZReason, null);

  // Die Schranke ist eine INTERVALLschranke: auf dem ganzen Intervall bleibt
  // die Abweichung unter 1 %, knapp ausserhalb nicht mehr. Reine
  // Endpunktproben wuerden diese Aussage nicht tragen.
  const waistAtEntryShift = (shiftMm: number): number => {
    const perturbed = trainWith(thinOptic, scenario.zRefMm, fixedAll, { entryZmm: entryZmm + shiftMm });
    const result = deembedCampaignFit(scenario.fit, perturbed);
    assert.equal(result.ok, true);
    return result.ok ? result.value.x.w0Mm : Number.NaN;
  };
  const inner = bound as number;
  for (let index = 0; index <= 20; index += 1) {
    const delta = -inner + (2 * inner * index) / 20;
    const relativeError: number = Math.abs(waistAtEntryShift(delta) - recovery.value.x.w0Mm) / recovery.value.x.w0Mm;
    assert.ok(relativeError <= 0.01 + 1e-9, `inside the bound at ${delta}: ${relativeError}`);
  }
  const outside = Math.abs(waistAtEntryShift(-inner * 1.05) - recovery.value.x.w0Mm) / recovery.value.x.w0Mm;
  assert.ok(outside > 0.01, `just outside the bound the error must exceed 1 %, got ${outside}`);

  // Der Rat: gleiche Quelle, gleiches L, NEUE Messkaustik hinter der laengeren
  // Linse, neue Referenz in deren Taille - und daraus die Schranke.
  const advice = recovery.value.x.conditioning.advice;
  assert.deepEqual(
    advice.map((entry) => entry.focalLengthMm),
    TRAIN_ADVICE_FOCAL_MULTIPLIERS.map((multiplier) => focalLengthMm * multiplier),
  );
  const longer = advice.find((entry) => entry.focalLengthMm === 100);
  assert.ok(longer !== undefined);
  if (longer === undefined) return;
  assert.ok(
    Math.abs((longer.neededEntryZMm ?? 0) - 0.34000046194282874) <= 2e-6 + 1e-5 * 0.34000046194282874,
    `advice bound ${longer.neededEntryZMm}`,
  );
  // Die alte, inkohaerente Rechnung lieferte hier rund 66,75 mm.
  assert.ok(Math.abs((longer.neededEntryZMm ?? 0) - 66.75035546155488) > 60);

  // Die neue Messgeometrie wird BENANNT: die Bildtaille wandert, es ist keine
  // Aussage ueber dieselbe Stelle.
  assert.ok(longer.imageWaistZMm !== undefined);
  assert.ok(Math.abs((longer.imageWaistZMm ?? 0) - 100.17161504405914) < 1e-6, `image waist ${longer.imageWaistZMm}`);
  assert.ok((longer.imageWaistZMm ?? 0) > scenario.zRefMm + 50);

  // Unabhaengige Gegenrechnung: dieselbe Quelle durch f = 100 mm gemessen,
  // dann die Schranke aus einem eigenen Fit - dasselbe Ergebnis.
  const independent = planScenario(100);
  const independentRecovery = deembedCampaignFit(
    independent.fit,
    trainWith({ kind: "thin-lens", focalLengthMm: 100 }, independent.zRefMm, fixedAll),
  );
  assert.equal(independentRecovery.ok, true, independentRecovery.ok ? "" : independentRecovery.errors.join("; "));
  if (!independentRecovery.ok) return;
  assert.ok(Math.abs(independent.zRefMm - (longer.imageWaistZMm ?? 0)) < 1e-6, `reference ${independent.zRefMm}`);
  assert.ok(
    Math.abs((independentRecovery.value.x.conditioning.neededEntryZMm ?? 0) - (longer.neededEntryZMm ?? 0)) <= 2e-6,
    `independent bound ${independentRecovery.value.x.conditioning.neededEntryZMm}`,
  );

  // Ein Stapel oder eine negative Brennweite bekommt KEINE erfundene Umrechnung.
  const negative = deembedCampaignFit(
    planScenario().fit,
    trainWith({ kind: "thin-lens", focalLengthMm: focalLengthMm }, scenario.zRefMm, fixedAll),
  );
  assert.equal(negative.ok, true);
  const stackSurfaces: MeasurementTrainSurface[] = [
    { radiusMm: 25.8, thicknessAfterMm: 5, refractiveIndexAfter: 1.51509 },
    { radiusMm: -25.8, thicknessAfterMm: 0, refractiveIndexAfter: 1 },
  ];
  const stackMatrix = surfaceStackMatrix(
    thickSphericalLensStack({ id: "l", radius1Mm: 25.8, radius2Mm: -25.8, thicknessMm: 5, refractiveIndex: 1.51509 }),
  );
  const stackMeasured = waistFromQ(transformQ(planSourceQ, trueChainMs(stackMatrix, 0)), wavelengthUm, planM2);
  const stackZRefMm = entryZmm + 5 + stackMeasured.waistOffsetMm;
  const stackFit = fitFromSigma({
    sigmaRef: mapSigma(planSourceSigma, trueChainMs(stackMatrix, stackZRefMm - entryZmm - 5)),
    m2Measured: planM2,
    measuredW0Mm: stackMeasured.waistRadiusMm,
    zRefMm: stackZRefMm,
  });
  const stackRecovery = deembedCampaignFit(
    stackFit,
    trainWith({ kind: "surface-stack", surfaces: stackSurfaces }, stackZRefMm, fixedAll),
  );
  assert.equal(stackRecovery.ok, true, stackRecovery.ok ? "" : stackRecovery.errors.join("; "));
  if (!stackRecovery.ok) return;
  assert.deepEqual(stackRecovery.value.x.conditioning.advice, []);
});

test("U: die benannte 0,1-mm-Sonde bleibt die BILDSEITIGE Diagnose; unbekanntes L oder f bekommt keine Ersatzzahl", () => {
  const scenario = planScenario();
  const unknownLength = deembedCampaignFit(
    scenario.fit,
    trainWith(thinOptic, scenario.zRefMm, {
      sourceToEntry: { kind: "unknown" },
      entryZ: { kind: "fixed" },
      focalLength: { kind: "fixed" },
    }),
  );
  assert.equal(unknownLength.ok, true, unknownLength.ok ? "" : unknownLength.errors.join("; "));
  if (!unknownLength.ok) return;
  const lengthConditioning = unknownLength.value.conditioning;
  assert.ok(lengthConditioning.unquantified.includes("train-source-to-entry"));
  // KEINE Sonde und KEIN Beitrag fuer die objektseitige Strecke.
  assert.deepEqual(lengthConditioning.x.probeUsedFor, []);
  assert.equal(lengthConditioning.probeUsed, false);
  assert.ok(!lengthConditioning.x.contributions.some((entry) => entry.source === "train-source-to-entry"));
  assert.notEqual(lengthConditioning.uncertaintyStatus, "complete");
  // Die Sonde steht trotzdem im Ergebnis, damit die Oberflaeche sie nennen kann.
  assert.equal(lengthConditioning.probeMm, 0.1);

  const unknownFocal = deembedCampaignFit(
    scenario.fit,
    trainWith(thinOptic, scenario.zRefMm, {
      sourceToEntry: { kind: "fixed" },
      entryZ: { kind: "fixed" },
      focalLength: { kind: "unknown" },
    }),
  );
  assert.equal(unknownFocal.ok, true);
  if (!unknownFocal.ok) return;
  assert.ok(unknownFocal.value.conditioning.unquantified.includes("train-focal-length"));
  assert.deepEqual(unknownFocal.value.conditioning.x.probeUsedFor, []);
  assert.ok(!unknownFocal.value.conditioning.x.contributions.some((entry) => entry.source === "train-focal-length"));

  // Die bildseitige Unbekannte dagegen laeuft weiterhin mit der benannten Sonde.
  const unknownEntry = deembedCampaignFit(
    scenario.fit,
    trainWith(thinOptic, scenario.zRefMm, {
      sourceToEntry: { kind: "fixed" },
      entryZ: { kind: "unknown" },
      focalLength: { kind: "fixed" },
    }),
  );
  assert.equal(unknownEntry.ok, true);
  if (!unknownEntry.ok) return;
  assert.deepEqual(unknownEntry.value.conditioning.x.probeUsedFor, ["train-entry-z"]);
  assert.equal(unknownEntry.value.conditioning.probeUsed, true);
  const entryContribution = unknownEntry.value.conditioning.x.contributions.find((entry) => entry.source === "train-entry-z");
  assert.ok(entryContribution !== undefined);
  assert.equal(entryContribution?.halfWidthMm, 0.1);
});

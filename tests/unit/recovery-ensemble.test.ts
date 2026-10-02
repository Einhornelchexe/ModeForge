import assert from "node:assert/strict";
import test from "node:test";
import { umToMm } from "../../packages/core/src/index.ts";
import type { CausticAxisFit, CausticCampaignFit, MeasuredSourceEnsemble } from "../../packages/caustic/src/contracts.ts";
import { createDrawStream } from "../../packages/caustic/src/calibration.ts";
import {
  bytesToBase64,
  decodeEnsembleTuples,
  ensembleCalibrationDigestOf,
  ensembleDigestOf,
} from "../../packages/caustic/src/ensemble.ts";
import {
  RECOVERY_METHOD_INDEPENDENCE_ASSUMED_V1,
  RECOVERY_METHOD_INDEPENDENCE_ASSUMED_V2,
  RECOVERY_METHOD_NONLINEAR_V1,
  RECOVERY_METHOD_NONLINEAR_V2,
  recoverSourceEnsemble,
  recoveryRunDigest,
} from "../../packages/caustic/src/recovery-ensemble.ts";
import {
  MEASURED_GENERATION_RECIPE_V1,
  MEASURED_GENERATION_RECIPE_V2,
  TRAIN_DRAW_SEED,
  type AssessRecoveryApertureFn,
  type AssessRecoveryAxisModelFn,
  type SourceRecoveryModelEvidence,
  type SourceRecoverySampling,
} from "../../packages/caustic/src/recovery-contracts.ts";
import {
  measurementTrainFingerprint,
  type MeasurementTrain,
  type MeasurementTrainOptic,
} from "../../packages/caustic/src/train.ts";
import { composeMatrices, freeSpaceMatrix, thinLensMatrix, type AbcdMatrix } from "../../packages/optics/src/matrix.ts";
import { qAtZ, transformQ, waistFromQ } from "../../packages/optics/src/gaussian.ts";
import { measurementTrainRecoveryWarnings } from "../../packages/api/src/index.ts";
import { ARCHIVE_CALIBRATION } from "./recovery-evidence-fixture.ts";

// Stufe 3 / Bahn U, Tests U-T1, U-T2, U-T3, U-T5 und U-T7
// (Plan/MESSSTRECKE_RUECKRECHNUNG_PLAN v2.md, Abschnitt "Stufe 3" und
// "Tests je Bahn"). Jede Behauptung laeuft gegen die ECHTE Funktion
// `recoverSourceEnsemble`; die Orakel im Testfile sind unabhaengige
// q-Rechnungen, keine Kopien der Implementierung.

const LAMBDA_NOMINAL_UM = 1.064;
const SOURCE_W0_MM = 1;
const SOURCE_TO_ENTRY_MM = 250;
const FOCAL_MM = 25;
const ENTRY_Z_MM = 0;

const thinOptic: MeasurementTrainOptic = { kind: "thin-lens", focalLengthMm: FOCAL_MM };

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

function chainMatrix(sourceToEntryMm: number, focalLengthMm: number, gapMm: number): AbcdMatrix {
  return composeMatrices([freeSpaceMatrix(sourceToEntryMm), thinLensMatrix(focalLengthMm), freeSpaceMatrix(gapMm)]);
}

/**
 * Unabhaengiges Orakel: die Rueckrechnung ueber die INVERSE der Kette,
 * geschrieben aus den q-/Momentenformeln des Testfiles heraus.
 */
function backCalculate(input: {
  sigmaRefMm: Sigma;
  sourceToEntryMm: number;
  focalLengthMm: number;
  gapMm: number;
}): { w0Mm: number; z0Mm: number } {
  const matrix = chainMatrix(input.sourceToEntryMm, input.focalLengthMm, input.gapMm);
  const determinant = matrix.a * matrix.d - matrix.b * matrix.c;
  const inverse: AbcdMatrix = {
    a: matrix.d / determinant,
    b: -matrix.b / determinant,
    c: -matrix.c / determinant,
    d: matrix.a / determinant,
  };
  const sigma = mapSigma(input.sigmaRefMm, inverse);
  const det = sigma[0] * sigma[1] - sigma[2] * sigma[2];
  const eps = Math.sqrt(det);
  return { w0Mm: (2 * eps) / Math.sqrt(sigma[1]), z0Mm: -sigma[2] / sigma[1] };
}

function sourceSigmaOf(w0Mm: number, m2: number, wavelengthUm: number): Sigma {
  const lambdaEffMm = m2 * umToMm(wavelengthUm);
  return [(w0Mm * w0Mm) / 4, Math.pow(lambdaEffMm / (2 * Math.PI * w0Mm), 2), 0];
}

// ---------------------------------------------------------------------------
// Fixtures: ein Messensemble, dessen Tupel die EXAKTE Vorwaertsabbildung einer
// bekannten Quelle unter der jeweils gezogenen Kalibrierung sind.
// ---------------------------------------------------------------------------

type SourceTuple = { w0Mm: number; z0Mm: number; m2: number };
type CalibrationTuple = { wavelengthUm: number; zScale: number; zOffsetMm: number };

type MeasuredTuple = { w0xMm: number; w0yMm: number; z0xMm: number; z0yMm: number; m2x: number; m2y: number };

/** Physische bildseitige Luecke unter der gezogenen z-Kalibrierung. */
function drawnGapMm(cal: CalibrationTuple, fitZRefMm: number, entryZmm: number): number {
  return cal.zScale * (fitZRefMm - entryZmm);
}

/** Vorwaertsabbildung EINER Achse: bekannte Quelle -> gemessenes Tupel. */
function forwardAxis(
  source: SourceTuple,
  cal: CalibrationTuple,
  fitZRefMm: number,
  train: { sourceToEntryMm: number; focalLengthMm: number; entryZmm: number },
): { w0Mm: number; z0Mm: number; m2: number } {
  const gapMm = drawnGapMm(cal, fitZRefMm, train.entryZmm);
  const qSource = qAtZ(-source.z0Mm, source.w0Mm, cal.wavelengthUm, source.m2);
  const qRef = transformQ(qSource, chainMatrix(train.sourceToEntryMm, train.focalLengthMm, gapMm));
  const waist = waistFromQ(qRef, cal.wavelengthUm, source.m2);
  const zRefDrawnMm = cal.zScale * fitZRefMm + cal.zOffsetMm;
  return { w0Mm: waist.waistRadiusMm, z0Mm: zRefDrawnMm + waist.waistOffsetMm, m2: source.m2 };
}

function encodeColumn(values: readonly number[]): string {
  const bytes = new Uint8Array(values.length * 8);
  const view = new DataView(bytes.buffer);
  values.forEach((value, index) => view.setFloat64(index * 8, value, true));
  return bytesToBase64(bytes);
}

type EnsembleFixture = {
  tuples: MeasuredTuple[];
  calibration: CalibrationTuple[];
  flags: number[];
  nDraws: number;
  withGenerationRecipe?: boolean;
};

function buildMeasuredEnsemble(fixture: EnsembleFixture): MeasuredSourceEnsemble {
  const count = fixture.tuples.length;
  const column = (pick: (tuple: MeasuredTuple) => number): string => encodeColumn(fixture.tuples.map(pick));
  const flagBytes = Uint8Array.from(fixture.flags);
  let boundaryCountX = 0;
  let boundaryCountY = 0;
  for (const flag of fixture.flags) {
    if ((flag & 1) !== 0) boundaryCountX += 1;
    if ((flag & 2) !== 0) boundaryCountY += 1;
  }
  const interval = (pick: (tuple: MeasuredTuple) => number) => {
    const sorted = fixture.tuples.map(pick).sort((left, right) => left - right);
    const at = (p: number): number => sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1))];
    return { q16: at(0.16), q84: at(0.84), q025: at(0.025), q975: at(0.975), oneSided: false, rankError: 0 };
  };
  const ensemble: MeasuredSourceEnsemble = {
    schemaVersion: "2",
    nDraws: fixture.nDraws,
    validCount: count,
    boundaryCountX,
    boundaryCountY,
    invalidCount: fixture.nDraws - count,
    tuples: {
      encoding: "f64le-base64",
      count,
      w0xMm: column((tuple) => tuple.w0xMm),
      w0yMm: column((tuple) => tuple.w0yMm),
      z0xMm: column((tuple) => tuple.z0xMm),
      z0yMm: column((tuple) => tuple.z0yMm),
      m2x: column((tuple) => tuple.m2x),
      m2y: column((tuple) => tuple.m2y),
      wavelengthUm: encodeColumn(fixture.calibration.map((cal) => cal.wavelengthUm)),
      zScale: encodeColumn(fixture.calibration.map((cal) => cal.zScale)),
      zOffsetMm: encodeColumn(fixture.calibration.map((cal) => cal.zOffsetMm)),
      flags: bytesToBase64(flagBytes),
    },
    intervals: {
      w0x: interval((tuple) => tuple.w0xMm),
      w0y: interval((tuple) => tuple.w0yMm),
      z0x: interval((tuple) => tuple.z0xMm),
      z0y: interval((tuple) => tuple.z0yMm),
      m2x: interval((tuple) => tuple.m2x),
      m2y: interval((tuple) => tuple.m2y),
    },
    uncertaintyStatus: "review",
    reasons: [],
    sources: { quantified: ["wavelength", "zScale"], unquantified: [] },
    prng: { name: "mulberry32-v1", seed: 1 },
    digest: "",
  };
  ensemble.digest = ensembleDigestOf(ensemble);
  ensemble.calibrationDigest = ensembleCalibrationDigestOf(ensemble);
  if (fixture.withGenerationRecipe !== false) {
    Object.assign(ensemble, { generationRecipe: MEASURED_GENERATION_RECIPE_V2 });
  }
  return ensemble;
}

function axisFit(input: { w0Mm: number; z0Mm: number; m2: number; wavelengthUm: number; axis: "x" | "y" }): CausticAxisFit {
  const theta = (input.m2 * umToMm(input.wavelengthUm)) / (Math.PI * input.w0Mm);
  return {
    axis: input.axis,
    a: theta * theta,
    b: 0,
    c: input.w0Mm * input.w0Mm,
    z0Mm: input.z0Mm,
    w0Mm: input.w0Mm,
    thetaRad: theta,
    zRMm: input.w0Mm / theta,
    m2: input.m2,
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
}

function buildFit(input: { measuredW0Mm: number; zRefMm: number; m2: number; sigmaRef: Sigma }): CausticCampaignFit {
  return {
    schemaVersion: "1",
    x: axisFit({ w0Mm: input.measuredW0Mm, z0Mm: input.zRefMm, m2: input.m2, wavelengthUm: LAMBDA_NOMINAL_UM, axis: "x" }),
    y: axisFit({ w0Mm: input.measuredW0Mm, z0Mm: input.zRefMm, m2: input.m2, wavelengthUm: LAMBDA_NOMINAL_UM, axis: "y" }),
    xyDiagnostic: null,
    sigmaAtRef: { x: input.sigmaRef, y: input.sigmaRef },
    includedGroupIds: [],
    excludedGroups: [],
    campaignPlaneStatus: "usable",
    source: "intrinsic",
    wavelengthUm: LAMBDA_NOMINAL_UM,
    zRefMm: input.zRefMm,
    campaignFingerprint: "recovery-ensemble-campaign",
    fingerprint: "recovery-ensemble-fit",
    warnings: [],
  };
}

function buildTrain(input: {
  zRefMm: number;
  entryZmm?: number;
  sourceToEntryMm?: number;
  uncertainty?: MeasurementTrain["uncertainty"];
  optic?: MeasurementTrainOptic;
}): MeasurementTrain {
  const train: MeasurementTrain = {
    schemaVersion: "1",
    wavelengthUm: LAMBDA_NOMINAL_UM,
    campaignZRefMm: input.zRefMm,
    optic: input.optic ?? thinOptic,
    sourceToEntryMm: input.sourceToEntryMm ?? SOURCE_TO_ENTRY_MM,
    entryZmm: input.entryZmm ?? ENTRY_Z_MM,
    uncertainty: input.uncertainty ?? {
      sourceToEntry: { kind: "fixed" },
      entryZ: { kind: "fixed" },
      focalLength: { kind: "fixed" },
    },
    fingerprint: "",
  };
  train.fingerprint = measurementTrainFingerprint(train);
  return train;
}

const evidence: SourceRecoveryModelEvidence = {
  schemaVersion: "1",
  source: "intrinsic",
  groups: [],
  nominalGroups: [],
  aggregationOptions: { calibration: ARCHIVE_CALIBRATION },
  evidenceDigest: "recovery-ensemble-evidence",
};

const independentSampling: SourceRecoverySampling = {
  schemaVersion: "1",
  geometryDependence: "independent",
  measurementIndependenceConfirmed: true,
};

/** Reines Fixture-Gate der Bahn H: der Vertrag steht, das Modul baut H. */
const compatibleModelGate: AssessRecoveryAxisModelFn = () => ({
  status: "compatible-assumption",
  reasons: [],
  evidenceDigest: evidence.evidenceDigest,
});

/** Nominale Messung der Planrechnung: 1 mm Quelltaille, M2 = 1, f = 25 mm. */
function nominalScenario(m2 = 1, w0SourceMm = SOURCE_W0_MM): {
  measuredW0Mm: number;
  zRefMm: number;
  sigmaRef: Sigma;
} {
  const sourceQ = qAtZ(0, w0SourceMm, LAMBDA_NOMINAL_UM, m2);
  const measured = waistFromQ(transformQ(sourceQ, chainMatrix(SOURCE_TO_ENTRY_MM, FOCAL_MM, 0)), LAMBDA_NOMINAL_UM, m2);
  const zRefMm = ENTRY_Z_MM + measured.waistOffsetMm;
  const sigmaRef = mapSigma(sourceSigmaOf(w0SourceMm, m2, LAMBDA_NOMINAL_UM), chainMatrix(SOURCE_TO_ENTRY_MM, FOCAL_MM, zRefMm - ENTRY_Z_MM));
  return { measuredW0Mm: measured.waistRadiusMm, zRefMm, sigmaRef };
}

function decoded(ensemble: MeasuredSourceEnsemble): ReturnType<typeof decodeEnsembleTuples> {
  return decodeEnsembleTuples(ensemble);
}

function standardDeviation(values: Float64Array, count: number): number {
  let mean = 0;
  for (let index = 0; index < count; index += 1) mean += values[index];
  mean /= count;
  let sum = 0;
  for (let index = 0; index < count; index += 1) sum += (values[index] - mean) * (values[index] - mean);
  return Math.sqrt(sum / count);
}

// ===========================================================================
// U-T1 — Nullpunktinvarianz und gezogene Kalibrierung
// ===========================================================================

test("U-T1: gemeinsamer Nullpunkt faellt heraus — Offset im Zug UND auf der Kampagnenachse lassen die Quelle bitgenau stehen", () => {
  const scenario = nominalScenario();
  const count = 24;
  // Bewusst NICHT nominal: andere Wellenlaenge je Zug, zScale != 1, wandernder
  // Offset. Genau diese drei Spalten muessen benutzt werden.
  const calibration: CalibrationTuple[] = Array.from({ length: count }, (_unused, index) => ({
    wavelengthUm: LAMBDA_NOMINAL_UM * (1 + 0.004 * Math.sin(index)),
    zScale: 1 + 0.002 * Math.cos(index),
    zOffsetMm: 0.25 * index - 3,
  }));
  const sources: SourceTuple[] = Array.from({ length: count }, (_unused, index) => ({
    w0Mm: SOURCE_W0_MM * (1 + 0.001 * index),
    z0Mm: 0,
    m2: 1 + 0.01 * index,
  }));
  const geometry = { sourceToEntryMm: SOURCE_TO_ENTRY_MM, focalLengthMm: FOCAL_MM, entryZmm: ENTRY_Z_MM };
  const tuples: MeasuredTuple[] = sources.map((source, index) => {
    const axis = forwardAxis(source, calibration[index], scenario.zRefMm, geometry);
    return { w0xMm: axis.w0Mm, w0yMm: axis.w0Mm, z0xMm: axis.z0Mm, z0yMm: axis.z0Mm, m2x: axis.m2, m2y: axis.m2 };
  });
  const flags = tuples.map((_unused, index) => (index % 5 === 0 ? 1 : 0));

  const base = buildMeasuredEnsemble({ tuples, calibration, flags, nDraws: count });
  const baseBytes = JSON.parse(JSON.stringify(base.tuples)) as Record<string, unknown>;
  const baseDigest = base.digest;
  const fit = buildFit({ measuredW0Mm: tuples[0].w0xMm, zRefMm: scenario.zRefMm, m2: 1, sigmaRef: scenario.sigmaRef });
  const train = buildTrain({ zRefMm: scenario.zRefMm });

  const plain = recoverSourceEnsemble(
    { fit, train, ensemble: base, modelEvidence: evidence, sampling: independentSampling },
    { assessAxisModel: compatibleModelGate },
  );
  assert.equal(plain.status, "calculated");
  if (plain.status !== "calculated" || plain.uncertainty === null) return;

  // Die Originalbytes des Messarchivs bleiben unberuehrt.
  assert.deepEqual(base.tuples, baseBytes);
  assert.equal(base.digest, baseDigest);

  // Ausgabe steht in Quellkoordinaten: zScale = 1, zOffset = 0, Herkunfts-zRef 0.
  const out = decoded(plain.uncertainty.ensemble);
  assert.equal(plain.uncertainty.coordinateFrame, "source");
  for (let index = 0; index < out.count; index += 1) {
    assert.equal((out.zScale as Float64Array)[index], 1);
    assert.equal((out.zOffsetMm as Float64Array)[index], 0);
  }
  // Jeder Zug findet die Quelle zurueck, aus der er vorwaerts gebaut wurde.
  for (let index = 0; index < out.count; index += 1) {
    const expected: SourceTuple = sources[plain.uncertainty.tupleIndices[index]];
    assert.ok(Math.abs(out.w0xMm[index] - expected.w0Mm) <= 1e-8 + 1e-9 * expected.w0Mm, `w0 ${out.w0xMm[index]}`);
    assert.ok(Math.abs(out.z0xMm[index] - expected.z0Mm) <= 1e-8, `z0 ${out.z0xMm[index]}`);
  }

  // (a) gemeinsamer Offset im gezogenen Zug: +100 mm auf zOffset UND auf die
  //     gemessene Taillenlage desselben Zuges.
  const shiftedDraw = buildMeasuredEnsemble({
    tuples: tuples.map((tuple) => ({ ...tuple, z0xMm: tuple.z0xMm + 100, z0yMm: tuple.z0yMm + 100 })),
    calibration: calibration.map((cal) => ({ ...cal, zOffsetMm: cal.zOffsetMm + 100 })),
    flags,
    nDraws: count,
  });
  const shiftedDrawResult = recoverSourceEnsemble(
    { fit, train, ensemble: shiftedDraw, modelEvidence: evidence, sampling: independentSampling },
    { assessAxisModel: compatibleModelGate },
  );
  assert.equal(shiftedDrawResult.status, "calculated");
  if (shiftedDrawResult.status !== "calculated" || shiftedDrawResult.uncertainty === null) return;
  const shiftedDrawOut = decoded(shiftedDrawResult.uncertainty.ensemble);
  for (let index = 0; index < out.count; index += 1) {
    assert.ok(Math.abs(shiftedDrawOut.w0xMm[index] - out.w0xMm[index]) <= 1e-8 + 1e-9 * Math.abs(out.w0xMm[index]));
    assert.ok(Math.abs(shiftedDrawOut.z0xMm[index] - out.z0xMm[index]) <= 1e-8);
  }

  // (b) gemeinsamer Nullpunkt der KAMPAGNENACHSE: Fit, Eintritt und die
  //     gezogene Taillenlage wandern zusammen (letztere mit ihrem zScale).
  const originShiftMm = 100;
  const shiftedFit: CausticCampaignFit = {
    ...fit,
    zRefMm: fit.zRefMm + originShiftMm,
    x: { ...fit.x, z0Mm: fit.x.z0Mm + originShiftMm },
    y: { ...fit.y, z0Mm: fit.y.z0Mm + originShiftMm },
  };
  const shiftedTrain = buildTrain({ zRefMm: shiftedFit.zRefMm, entryZmm: ENTRY_Z_MM + originShiftMm });
  const shiftedAxis = buildMeasuredEnsemble({
    tuples: tuples.map((tuple, index) => ({
      ...tuple,
      z0xMm: tuple.z0xMm + calibration[index].zScale * originShiftMm,
      z0yMm: tuple.z0yMm + calibration[index].zScale * originShiftMm,
    })),
    calibration,
    flags,
    nDraws: count,
  });
  const shiftedAxisResult = recoverSourceEnsemble(
    { fit: shiftedFit, train: shiftedTrain, ensemble: shiftedAxis, modelEvidence: evidence, sampling: independentSampling },
    { assessAxisModel: compatibleModelGate },
  );
  assert.equal(shiftedAxisResult.status, "calculated");
  if (shiftedAxisResult.status !== "calculated" || shiftedAxisResult.uncertainty === null) return;
  const shiftedAxisOut = decoded(shiftedAxisResult.uncertainty.ensemble);
  for (let index = 0; index < out.count; index += 1) {
    assert.ok(
      Math.abs(shiftedAxisOut.w0xMm[index] - out.w0xMm[index]) <= 1e-8 + 1e-9 * Math.abs(out.w0xMm[index]),
      `w0 ${shiftedAxisOut.w0xMm[index]} vs ${out.w0xMm[index]}`,
    );
    assert.ok(Math.abs(shiftedAxisOut.z0xMm[index] - out.z0xMm[index]) <= 1e-8, `z0 ${shiftedAxisOut.z0xMm[index]}`);
  }

  // Gegenprobe: wer die NOMINALE Wellenlaenge statt lambda_i benutzt, bekommt
  // eine andere Quelle. Das beweist, dass die gezogene Spalte wirkt.
  const nominalLambda = buildMeasuredEnsemble({
    tuples,
    calibration: calibration.map((cal) => ({ ...cal, wavelengthUm: LAMBDA_NOMINAL_UM })),
    flags,
    nDraws: count,
  });
  const nominalLambdaResult = recoverSourceEnsemble(
    { fit, train, ensemble: nominalLambda, modelEvidence: evidence, sampling: independentSampling },
    { assessAxisModel: compatibleModelGate },
  );
  assert.equal(nominalLambdaResult.status, "calculated");
  if (nominalLambdaResult.status !== "calculated" || nominalLambdaResult.uncertainty === null) return;
  const nominalLambdaOut = decoded(nominalLambdaResult.uncertainty.ensemble);
  let maximumDeviation = 0;
  for (let index = 0; index < out.count; index += 1) {
    maximumDeviation = Math.max(maximumDeviation, Math.abs(nominalLambdaOut.w0xMm[index] - out.w0xMm[index]));
  }
  assert.ok(maximumDeviation > 1e-4, `nominal lambda must move the source, deviation ${maximumDeviation}`);
});

// ===========================================================================
// U-T2 — 2048 Zuege, exakte Identitaeten, stabiler Seed
// ===========================================================================

test("U-T2: 2048 Zuege gegen die unabhaengige q-Rueckrechnung, M2/Flags bitgleich je Eingangsindex, Digest stabil", () => {
  const scenario = nominalScenario();
  const count = 2048;
  const calibration: CalibrationTuple[] = Array.from({ length: count }, (_unused, index) => ({
    wavelengthUm: LAMBDA_NOMINAL_UM * (1 + 1e-4 * Math.sin(index)),
    zScale: 1 + 1e-5 * Math.cos(index / 3),
    zOffsetMm: 1e-3 * (index % 17),
  }));
  const sources: SourceTuple[] = Array.from({ length: count }, (_unused, index) => ({
    w0Mm: SOURCE_W0_MM * (1 + 1e-4 * ((index % 31) - 15)),
    z0Mm: 0,
    m2: 1 + 1e-3 * (index % 7),
  }));
  const geometry = { sourceToEntryMm: SOURCE_TO_ENTRY_MM, focalLengthMm: FOCAL_MM, entryZmm: ENTRY_Z_MM };
  const tuples: MeasuredTuple[] = sources.map((source, index) => {
    const axis = forwardAxis(source, calibration[index], scenario.zRefMm, geometry);
    return { w0xMm: axis.w0Mm, w0yMm: axis.w0Mm, z0xMm: axis.z0Mm, z0yMm: axis.z0Mm, m2x: axis.m2, m2y: axis.m2 };
  });
  const flags = tuples.map((_unused, index) => (index % 11 === 0 ? 1 : index % 13 === 0 ? 2 : 0));
  const ensemble = buildMeasuredEnsemble({ tuples, calibration, flags, nDraws: count });
  const fit = buildFit({ measuredW0Mm: tuples[0].w0xMm, zRefMm: scenario.zRefMm, m2: 1, sigmaRef: scenario.sigmaRef });
  const train = buildTrain({ zRefMm: scenario.zRefMm });

  const first = recoverSourceEnsemble(
    { fit, train, ensemble, modelEvidence: evidence, sampling: independentSampling },
    { assessAxisModel: compatibleModelGate },
  );
  assert.equal(first.status, "calculated");
  if (first.status !== "calculated" || first.uncertainty === null) return;
  assert.equal(first.uncertainty.ensemble.tuples.count, count);
  assert.equal(first.uncertainty.ensemble.nDraws, count);
  assert.equal(first.uncertainty.ensemble.prng.seed, TRAIN_DRAW_SEED);
  assert.equal(first.uncertainty.method, RECOVERY_METHOD_NONLINEAR_V2);

  const out = decoded(first.uncertainty.ensemble);
  const input = decoded(ensemble);
  for (let index = 0; index < count; index += 1) {
    // Unabhaengiges Orakel: Sigma des Zuges an SEINER Bezugsebene, inverse Kette.
    const cal = calibration[index];
    const gapMm = drawnGapMm(cal, scenario.zRefMm, ENTRY_Z_MM);
    const zRefDrawnMm = cal.zScale * scenario.zRefMm + cal.zOffsetMm;
    const theta = (tuples[index].m2x * umToMm(cal.wavelengthUm)) / (Math.PI * tuples[index].w0xMm);
    const deltaZ = zRefDrawnMm - tuples[index].z0xMm;
    const sigmaRef: Sigma = [
      (tuples[index].w0xMm * tuples[index].w0xMm) / 4 + (deltaZ * deltaZ * theta * theta) / 4,
      (theta * theta) / 4,
      (deltaZ * theta * theta) / 4,
    ];
    const oracle = backCalculate({ sigmaRefMm: sigmaRef, sourceToEntryMm: SOURCE_TO_ENTRY_MM, focalLengthMm: FOCAL_MM, gapMm });
    assert.ok(
      Math.abs(out.w0xMm[index] - oracle.w0Mm) <= 1e-8 + 1e-9 * Math.abs(oracle.w0Mm),
      `draw ${index}: w0 ${out.w0xMm[index]} vs ${oracle.w0Mm}`,
    );
    assert.ok(Math.abs(out.z0xMm[index] - oracle.z0Mm) <= 1e-8 + 1e-9 * Math.abs(oracle.z0Mm), `draw ${index}: z0`);
    // M2 und Randflags gehoeren dem Eingangsindex, nicht der Geometrie.
    assert.ok(Object.is(out.m2x[index], input.m2x[index]), `draw ${index}: m2x not bit-identical`);
    assert.ok(Object.is(out.m2y[index], input.m2y[index]), `draw ${index}: m2y not bit-identical`);
    assert.equal(out.flags[index], input.flags[index], `draw ${index}: flags`);
    assert.equal(first.uncertainty.tupleIndices[index], index);
  }

  // Zwei Laeufe: exakt derselbe Recovery-Digest.
  const second = recoverSourceEnsemble(
    { fit, train, ensemble, modelEvidence: evidence, sampling: independentSampling },
    { assessAxisModel: compatibleModelGate },
  );
  assert.equal(second.status, "calculated");
  if (second.status !== "calculated" || second.uncertainty === null) return;
  assert.equal(second.uncertainty.ensemble.digest, first.uncertainty.ensemble.digest);
  assert.equal(second.uncertainty.ensemble.calibrationDigest, first.uncertainty.ensemble.calibrationDigest);

  // entryZ + 0.1 mm veraendert Strecke und Recovery, NIE den Messdigest.
  const movedTrain = buildTrain({ zRefMm: scenario.zRefMm, entryZmm: ENTRY_Z_MM + 0.1 });
  const moved = recoverSourceEnsemble(
    { fit, train: movedTrain, ensemble, modelEvidence: evidence, sampling: independentSampling },
    { assessAxisModel: compatibleModelGate },
  );
  assert.equal(moved.status, "calculated");
  if (moved.status !== "calculated" || moved.uncertainty === null) return;
  assert.notEqual(moved.uncertainty.ensemble.digest, first.uncertainty.ensemble.digest);
  assert.notEqual(movedTrain.fingerprint, train.fingerprint);
  assert.equal(ensemble.digest, ensembleDigestOf(ensemble));
  assert.equal(ensemble.calibrationDigest, ensembleCalibrationDigestOf(ensemble));

  // Die Laufidentitaet, die das Fach der Bahn P stempelt: stabil ueber zwei
  // Laeufe, verschieden nach jeder Streckenaenderung.
  const digestOf = (run: typeof first, runTrain: MeasurementTrain): string =>
    recoveryRunDigest({
      method: run.uncertainty?.method ?? "",
      trainFingerprint: runTrain.fingerprint,
      fitFingerprint: fit.fingerprint,
      measuredEnsembleDigest: ensemble.digest,
      measuredCalibrationDigest: ensemble.calibrationDigest ?? null,
      evidenceDigest: evidence.evidenceDigest,
      sampling: independentSampling,
      recoveredDigest: run.uncertainty?.ensemble.digest ?? "",
      recoveredCalibrationDigest: run.uncertainty?.ensemble.calibrationDigest ?? "",
    });
  assert.equal(digestOf(second, train), digestOf(first, train));
  assert.notEqual(digestOf(moved, movedTrain), digestOf(first, train));
});

// ===========================================================================
// U-T3 — die naive Quadratsumme faellt, die nichtlineare Auswertung sperrt
// ===========================================================================

test("U-T3: rechteckiges entryZ +-0.2 mm — nichtlineares Band sperrt die Quelle, die lokale Quadratsumme haette sie durchgelassen", () => {
  const scenario = nominalScenario();
  const count = 2048;
  // Die Messung selbst steht still: nur die Geometrie zieht.
  const calibration: CalibrationTuple[] = Array.from({ length: count }, () => ({
    wavelengthUm: LAMBDA_NOMINAL_UM,
    zScale: 1,
    zOffsetMm: 0,
  }));
  const source: SourceTuple = { w0Mm: SOURCE_W0_MM, z0Mm: 0, m2: 1 };
  const geometry = { sourceToEntryMm: SOURCE_TO_ENTRY_MM, focalLengthMm: FOCAL_MM, entryZmm: ENTRY_Z_MM };
  const measuredAxis = forwardAxis(source, calibration[0], scenario.zRefMm, geometry);
  const tuples: MeasuredTuple[] = Array.from({ length: count }, () => ({
    w0xMm: measuredAxis.w0Mm,
    w0yMm: measuredAxis.w0Mm,
    z0xMm: measuredAxis.z0Mm,
    z0yMm: measuredAxis.z0Mm,
    m2x: 1,
    m2y: 1,
  }));
  const ensemble = buildMeasuredEnsemble({ tuples, calibration, flags: tuples.map(() => 0), nDraws: count });
  const fit = buildFit({ measuredW0Mm: measuredAxis.w0Mm, zRefMm: scenario.zRefMm, m2: 1, sigmaRef: scenario.sigmaRef });
  const train = buildTrain({
    zRefMm: scenario.zRefMm,
    uncertainty: {
      sourceToEntry: { kind: "fixed" },
      entryZ: { kind: "rectangular", halfWidth: 0.2 },
      focalLength: { kind: "fixed" },
    },
  });

  const result = recoverSourceEnsemble(
    { fit, train, ensemble, modelEvidence: evidence, sampling: independentSampling },
    { assessAxisModel: compatibleModelGate },
  );
  assert.equal(result.status, "calculated");
  if (result.status !== "calculated" || result.uncertainty === null) return;

  // Die bisherige LOKALE Quadratsumme des nominalen Kerns: rund 0.072.
  const localSpread = result.nominal.conditioning.x.waistSpread;
  assert.ok(Math.abs(localSpread - 0.072) < 5e-4, `local quadratic sum ${localSpread}`);

  // Unabhaengiges dichtes eindimensionales Orakel ueber 131073 Punkte.
  const oraclePoints = 131073;
  const oracleValues = new Float64Array(oraclePoints);
  for (let index = 0; index < oraclePoints; index += 1) {
    const delta = -0.2 + (0.4 * index) / (oraclePoints - 1);
    oracleValues[index] = backCalculate({
      sigmaRefMm: scenario.sigmaRef,
      sourceToEntryMm: SOURCE_TO_ENTRY_MM,
      focalLengthMm: FOCAL_MM,
      gapMm: scenario.zRefMm - (ENTRY_Z_MM + delta),
    }).w0Mm;
  }
  oracleValues.sort();
  const oracleAt = (p: number): number => oracleValues[Math.min(oraclePoints - 1, Math.max(0, Math.ceil(p * oraclePoints) - 1))];
  const oracleQ025 = oracleAt(0.025);
  const oracleQ975 = oracleAt(0.975);

  // Die REINEN Ordnungsstatistiken der 2048 Zuege treffen das Orakel auf 1 %.
  const interval = result.uncertainty.ensemble.intervals.w0x;
  assert.ok(Math.abs(interval.q025 - oracleQ025) <= 0.01 * oracleQ025, `q025 ${interval.q025} vs ${oracleQ025}`);
  assert.ok(Math.abs(interval.q975 - oracleQ975) <= 0.01 * oracleQ975, `q975 ${interval.q975} vs ${oracleQ975}`);

  // Die freigabewirksamen Bandkanten sind die um zwei Rangstandard-
  // abweichungen nach AUSSEN versetzten: nie enger als die rohen Quantile.
  const band = result.uncertainty.combinedBands.w0x;
  assert.ok(band.q025 <= interval.q025 + 1e-12, `stabilized q025 ${band.q025} must not be narrower`);
  assert.ok(band.q975 >= interval.q975 - 1e-12, `stabilized q975 ${band.q975} must not be narrower`);

  // waistSpread bezieht sich auf den NOMINALWERT, nicht auf die halbe
  // Bandbreite um den Median: die Verschiebung zaehlt mit.
  const waistSpread = result.uncertainty.conditioning.waistSpread;
  assert.ok(waistSpread > 0.25, `non-linear waist spread ${waistSpread} must exceed 0.25`);
  assert.ok(waistSpread - localSpread > 0.17, `difference ${waistSpread - localSpread} is not Monte-Carlo rounding`);
  assert.equal(result.uncertainty.conditioning.stage, "blocked-as-source");
  assert.equal(result.uncertainty.conditioning.adoptableAsSource, false);
  assert.equal(result.eligibility.allowed, false);
  assert.ok(result.eligibility.reasons.includes("conditioning-blocked"));

  // M2 bleibt trotz Konditionsblock verfuegbar und die Geometrie traegt null bei.
  assert.equal(result.uncertainty.conditioning.m2Spread, 0);
  assert.equal(result.uncertainty.trainBands.m2x.spreadRelative, 0);
  assert.equal(result.nominal.x.m2, 1);
});

// ===========================================================================
// U-T5 — Kreuzterme: rho = 1 ergibt Faktor 2, nicht Wurzel 2
// ===========================================================================

test("U-T5: gleichgerichtete korrelierte Beitraege ergeben das Standardabweichungsverhaeltnis Wurzel 2, widerspruechliche Kovarianz faellt", () => {
  const scenario = nominalScenario();
  const count = 2048;
  const calibration: CalibrationTuple[] = Array.from({ length: count }, () => ({
    wavelengthUm: LAMBDA_NOMINAL_UM,
    zScale: 1,
    zOffsetMm: 0,
  }));
  const source: SourceTuple = { w0Mm: SOURCE_W0_MM, z0Mm: 0, m2: 1 };
  const geometry = { sourceToEntryMm: SOURCE_TO_ENTRY_MM, focalLengthMm: FOCAL_MM, entryZmm: ENTRY_Z_MM };
  const measuredAxis = forwardAxis(source, calibration[0], scenario.zRefMm, geometry);
  const tuples: MeasuredTuple[] = Array.from({ length: count }, () => ({
    w0xMm: measuredAxis.w0Mm,
    w0yMm: measuredAxis.w0Mm,
    z0xMm: measuredAxis.z0Mm,
    z0yMm: measuredAxis.z0Mm,
    m2x: 1,
    m2y: 1,
  }));
  const ensemble = buildMeasuredEnsemble({ tuples, calibration, flags: tuples.map(() => 0), nDraws: count });
  const fit = buildFit({ measuredW0Mm: measuredAxis.w0Mm, zRefMm: scenario.zRefMm, m2: 1, sigmaRef: scenario.sigmaRef });

  // Ortsableitungen aus der eigenen q-Rechnung, nicht aus der Implementierung.
  const step = 1e-6;
  const backAt = (sourceToEntryMm: number, entryZmm: number): number =>
    backCalculate({
      sigmaRefMm: scenario.sigmaRef,
      sourceToEntryMm,
      focalLengthMm: FOCAL_MM,
      gapMm: scenario.zRefMm - entryZmm,
    }).z0Mm;
  const jL = (backAt(SOURCE_TO_ENTRY_MM + step, ENTRY_Z_MM) - backAt(SOURCE_TO_ENTRY_MM - step, ENTRY_Z_MM)) / (2 * step);
  const jE = (backAt(SOURCE_TO_ENTRY_MM, ENTRY_Z_MM + step) - backAt(SOURCE_TO_ENTRY_MM, ENTRY_Z_MM - step)) / (2 * step);
  // Gleichgerichtet: rho = +1 addiert die Ortswirkungen.
  assert.ok(jL * jE > 0, `the position effects must point the same way (${jL}, ${jE})`);
  assert.ok(Math.abs(Math.abs(jE) - 13867.78794) < 1e-2, `Je ${jE}`);

  // GLEICHE PROPAGIERTE Beitraege, nicht gleiche Eingangsvarianzen (R-18).
  const sigmaEntryMm = 1e-7;
  const sigmaLengthMm = (Math.abs(jE) * sigmaEntryMm) / Math.abs(jL);
  assert.ok(Math.abs(sigmaLengthMm - 0.001386778794) < 1e-9, `sigma_L ${sigmaLengthMm}`);

  const train = buildTrain({
    zRefMm: scenario.zRefMm,
    uncertainty: {
      sourceToEntry: { kind: "normal", sigma: sigmaLengthMm },
      entryZ: { kind: "normal", sigma: sigmaEntryMm },
      focalLength: { kind: "fixed" },
    },
  });
  const covarianceFor = (rho: number): number[][] => [
    [sigmaLengthMm * sigmaLengthMm, rho * sigmaLengthMm * sigmaEntryMm, 0],
    [rho * sigmaLengthMm * sigmaEntryMm, sigmaEntryMm * sigmaEntryMm, 0],
    [0, 0, 0],
  ];
  const samplingFor = (rho: number): SourceRecoverySampling => ({
    schemaVersion: "1",
    geometryDependence: "joint-normal",
    covarianceMm2: covarianceFor(rho),
    measurementIndependenceConfirmed: true,
  });

  const spreadFor = (rho: number): number => {
    const result = recoverSourceEnsemble(
      { fit, train, ensemble, modelEvidence: evidence, sampling: samplingFor(rho) },
      { assessAxisModel: compatibleModelGate },
    );
    assert.equal(result.status, "calculated");
    if (result.status !== "calculated" || result.uncertainty === null) throw new Error("refused");
    const columns = decoded(result.uncertainty.ensemble);
    return standardDeviation(columns.z0xMm, columns.count);
  };

  const independentSpread = spreadFor(0);
  const correlatedSpread = spreadFor(1);
  const ratio = correlatedSpread / independentSpread;
  // Orakel des Plans: (|JL| sigma_L + |Je| sigma_e) / sqrt(JL^2 sigma_L^2 + Je^2 sigma_e^2).
  const oracleRatio =
    (Math.abs(jL) * sigmaLengthMm + Math.abs(jE) * sigmaEntryMm) /
    Math.sqrt(jL * jL * sigmaLengthMm * sigmaLengthMm + jE * jE * sigmaEntryMm * sigmaEntryMm);
  assert.ok(Math.abs(oracleRatio - Math.SQRT2) < 1e-9, `oracle ratio ${oracleRatio}`);
  assert.ok(Math.abs(ratio - oracleRatio) <= 0.03 * oracleRatio, `ratio ${ratio} vs oracle ${oracleRatio}`);
  // Die Marginalvarianzen selbst sind zwischen rho = 0 und rho = 1 unveraendert;
  // nur die KREUZTERME bewegen das Band. Eine Quadratsumme liefert Verhaeltnis 1.
  assert.ok(ratio > 1.3, `ignoring the cross terms would give ${ratio} close to 1`);

  // Widerspruechliche Kovarianzdiagonale: strikt abweisen, kein schmales Band.
  const contradictoryTrain = buildTrain({
    zRefMm: scenario.zRefMm,
    uncertainty: {
      sourceToEntry: { kind: "normal", sigma: sigmaLengthMm },
      entryZ: { kind: "normal", sigma: 0.2 },
      focalLength: { kind: "fixed" },
    },
  });
  const contradictory = recoverSourceEnsemble(
    {
      fit,
      train: contradictoryTrain,
      ensemble,
      modelEvidence: evidence,
      sampling: {
        schemaVersion: "1",
        geometryDependence: "joint-normal",
        covarianceMm2: [
          [sigmaLengthMm * sigmaLengthMm, 0, 0],
          [0, 1e-8, 0],
          [0, 0, 0],
        ],
        measurementIndependenceConfirmed: true,
      },
    },
    { assessAxisModel: compatibleModelGate },
  );
  assert.equal(contradictory.status, "refused");
  if (contradictory.status === "refused") {
    assert.ok(contradictory.reasons.includes("geometry-dependence-unknown"));
  }

  // Nichtnormale gemeinsame Verteilung: ebenso abweisen.
  const nonNormalTrain = buildTrain({
    zRefMm: scenario.zRefMm,
    uncertainty: {
      sourceToEntry: { kind: "rectangular", halfWidth: sigmaLengthMm },
      entryZ: { kind: "normal", sigma: sigmaEntryMm },
      focalLength: { kind: "fixed" },
    },
  });
  const nonNormal = recoverSourceEnsemble(
    { fit, train: nonNormalTrain, ensemble, modelEvidence: evidence, sampling: samplingFor(0) },
    { assessAxisModel: compatibleModelGate },
  );
  assert.equal(nonNormal.status, "refused");

  // Unspecified: Diagnose ja, Quelle nein — und ausdruecklich so benannt.
  const unspecified = recoverSourceEnsemble(
    {
      fit,
      train,
      ensemble,
      modelEvidence: evidence,
      sampling: { schemaVersion: "1", geometryDependence: "unspecified", measurementIndependenceConfirmed: true },
    },
    { assessAxisModel: compatibleModelGate },
  );
  assert.equal(unspecified.status, "calculated");
  if (unspecified.status !== "calculated" || unspecified.uncertainty === null) return;
  assert.equal(unspecified.uncertainty.method, RECOVERY_METHOD_INDEPENDENCE_ASSUMED_V2);
  assert.equal(unspecified.eligibility.allowed, false);
  assert.ok(unspecified.eligibility.reasons.includes("geometry-dependence-unknown"));
  assert.equal(unspecified.uncertainty.conditioning.adoptableAsSource, false);

  // Ein stilles Independent-Default gaebe es hier nicht: die erklaerte
  // Unabhaengigkeit ist eine eigene Aussage und liefert die Quelle.
  const declared = recoverSourceEnsemble(
    { fit, train, ensemble, modelEvidence: evidence, sampling: independentSampling },
    { assessAxisModel: compatibleModelGate },
  );
  assert.equal(declared.status, "calculated");
  if (declared.status !== "calculated" || declared.uncertainty === null) return;
  assert.equal(declared.uncertainty.method, RECOVERY_METHOD_NONLINEAR_V2);
  assert.equal(declared.eligibility.allowed, true);
});

// ===========================================================================
// U-T7 — Zaehlhuerden, keine Nachziehung, M2-Band bleibt unberuehrt
// ===========================================================================

test("U-T7: 1023 / 1024 / 1945 / 1946 gueltige Zuege entscheiden die Stufe, Verluste werden gezaehlt statt nachgezogen", () => {
  const scenario = nominalScenario();
  const nDraws = 2048;
  const source: SourceTuple = { w0Mm: SOURCE_W0_MM, z0Mm: 0, m2: 1 };
  const geometry = { sourceToEntryMm: SOURCE_TO_ENTRY_MM, focalLengthMm: FOCAL_MM, entryZmm: ENTRY_Z_MM };
  const nominalCalibration: CalibrationTuple = { wavelengthUm: LAMBDA_NOMINAL_UM, zScale: 1, zOffsetMm: 0 };
  const measuredAxis = forwardAxis(source, nominalCalibration, scenario.zRefMm, geometry);
  const fit = buildFit({ measuredW0Mm: measuredAxis.w0Mm, zRefMm: scenario.zRefMm, m2: 1, sigmaRef: scenario.sigmaRef });

  const ensembleWith = (storedCount: number): MeasuredSourceEnsemble =>
    buildMeasuredEnsemble({
      tuples: Array.from({ length: storedCount }, (_unused, index) => ({
        w0xMm: measuredAxis.w0Mm,
        w0yMm: measuredAxis.w0Mm,
        z0xMm: measuredAxis.z0Mm,
        z0yMm: measuredAxis.z0Mm,
        m2x: 1 + 1e-3 * (index % 9),
        m2y: 1 + 1e-3 * (index % 5),
      })),
      calibration: Array.from({ length: storedCount }, () => nominalCalibration),
      flags: Array.from({ length: storedCount }, () => 0),
      nDraws,
    });

  // (a) Der Nenner ist das urspruengliche measured.nDraws: bereits verlorene
  //     Messzuege sind Verluste und verschwinden nicht heimlich.
  const clean = buildTrain({ zRefMm: scenario.zRefMm });
  const ladder = (storedCount: number) => {
    const result = recoverSourceEnsemble(
      { fit, train: clean, ensemble: ensembleWith(storedCount), modelEvidence: evidence, sampling: independentSampling },
      { assessAxisModel: compatibleModelGate },
    );
    assert.equal(result.status, "calculated");
    if (result.status !== "calculated" || result.uncertainty === null) throw new Error("recovery refused");
    assert.equal(result.uncertainty.ensemble.nDraws, nDraws);
    assert.equal(result.uncertainty.ensemble.validCount, storedCount);
    assert.equal(result.uncertainty.ensemble.invalidCount, nDraws - storedCount);
    return result;
  };

  const blocked = ladder(1023);
  assert.equal(blocked.uncertainty?.ensemble.uncertaintyStatus, "blocked");
  assert.equal(blocked.uncertainty?.conditioning.stage, "blocked-as-source");
  assert.equal(blocked.eligibility.allowed, false);
  assert.ok(blocked.eligibility.reasons.includes("rejection-rate-excessive"));

  const halved = ladder(1024);
  assert.notEqual(halved.uncertainty?.ensemble.uncertaintyStatus, "blocked");
  assert.ok(halved.uncertainty?.ensemble.reasons.includes("draws-below-95-percent"));
  assert.notEqual(halved.uncertainty?.conditioning.stage, "blocked-as-source");

  const belowNinetyFive = ladder(1945);
  assert.ok(belowNinetyFive.uncertainty?.ensemble.reasons.includes("draws-below-95-percent"));
  assert.ok(belowNinetyFive.eligibility.reasons.includes("conditioning-review"));

  const atNinetyFive = ladder(1946);
  assert.ok(!atNinetyFive.uncertainty?.ensemble.reasons.includes("draws-below-95-percent"));

  // (b) Geometrieverluste: derselbe Nenner, gezaehlte Gruende, keine
  //     Nachziehung - und die ueberlebenden Eingangsindizes stehen in der
  //     unveraenderten Speicherreihenfolge.
  const full = ensembleWith(nDraws);
  const stream = createDrawStream(TRAIN_DRAW_SEED);
  const uniforms: number[] = [];
  for (let index = 0; index < nDraws; index += 1) uniforms.push(stream.uniform());
  const sorted = [...uniforms].sort((left, right) => left - right);
  const targetValid = 1500;
  // L_i = L + (2u - 1) h ist genau fuer u > (h - L) / (2h) zulaessig.
  const threshold = (sorted[nDraws - targetValid - 1] + sorted[nDraws - targetValid]) / 2;
  const halfWidthMm = SOURCE_TO_ENTRY_MM / (1 - 2 * threshold);
  const lossyTrain = buildTrain({
    zRefMm: scenario.zRefMm,
    uncertainty: {
      sourceToEntry: { kind: "rectangular", halfWidth: halfWidthMm },
      entryZ: { kind: "fixed" },
      focalLength: { kind: "fixed" },
    },
  });
  const lossy = recoverSourceEnsemble(
    { fit, train: lossyTrain, ensemble: full, modelEvidence: evidence, sampling: independentSampling },
    { assessAxisModel: compatibleModelGate },
  );
  assert.equal(lossy.status, "calculated");
  if (lossy.status !== "calculated" || lossy.uncertainty === null) return;
  assert.equal(lossy.uncertainty.ensemble.validCount, targetValid);
  assert.equal(lossy.uncertainty.rejectionsByReason["source-not-upstream"], nDraws - targetValid);
  assert.equal(lossy.uncertainty.tupleIndices.length, targetValid);
  const expectedIndices = uniforms
    .map((value, index) => ({ value, index }))
    .filter((entry) => entry.value > threshold)
    .map((entry) => entry.index);
  assert.deepEqual(lossy.uncertainty.tupleIndices, expectedIndices);
  assert.ok(lossy.uncertainty.ensemble.reasons.some((reason) => reason.startsWith("geometry-source-not-upstream:")));

  // (c) Das originale Mess-M2-Band bleibt bei Geometrieverlusten EXAKT stehen;
  //     die selektierte Verteilung der Ueberlebenden ersetzt es nicht.
  assert.deepEqual(lossy.uncertainty.ensemble.intervals.m2x, full.intervals.m2x);
  assert.deepEqual(lossy.uncertainty.ensemble.intervals.m2y, full.intervals.m2y);
  assert.deepEqual(lossy.uncertainty.combinedBands.m2x, lossy.uncertainty.measurementBands.m2x);
  assert.deepEqual(lossy.uncertainty.combinedBands.m2y, lossy.uncertainty.measurementBands.m2y);
  assert.equal(lossy.uncertainty.conditioning.m2Spread, 0);
  // Die Geometrie traegt zu M2 exakt null bei und wird nie verweigert.
  assert.equal(lossy.uncertainty.trainBands.m2x.spreadRelative, 0);

  // (d) Die Fassungsschranke der Bahn H unterdrueckt die uneingeschraenkte Huelle.
  const reservedAperture: AssessRecoveryApertureFn = () => ({
    status: "risk",
    minMarginModel: 0.8838834764831843,
    minMarginLower: 0.8838834764831843,
    sourceAllowed: false,
    reasons: ["aperture-coupling-unresolved"],
    bindingPlane: null,
  });
  const gated = recoverSourceEnsemble(
    { fit, train: clean, ensemble: full, modelEvidence: evidence, sampling: independentSampling },
    { assessAxisModel: compatibleModelGate, assessAperture: reservedAperture },
  );
  assert.equal(gated.status, "calculated");
  if (gated.status !== "calculated") return;
  assert.equal(gated.eligibility.allowed, false);
  assert.ok(gated.eligibility.reasons.includes("aperture-coupling-unresolved"));
  assert.equal(gated.uncertainty?.conditioning.adoptableAsSource, false);
});

// ===========================================================================
// The pure rank case names its own reason and raises the refusal code
// ===========================================================================

test("U: a quiet run with 38 of 2048 draws lost names conditioning-edges-unidentified and raises the refusal code; 37 lost raise neither", () => {
  const scenario = nominalScenario();
  const nDraws = 2048;
  const source: SourceTuple = { w0Mm: SOURCE_W0_MM, z0Mm: 0, m2: 1 };
  const geometry = { sourceToEntryMm: SOURCE_TO_ENTRY_MM, focalLengthMm: FOCAL_MM, entryZmm: ENTRY_Z_MM };
  const nominalCalibration: CalibrationTuple = { wavelengthUm: LAMBDA_NOMINAL_UM, zScale: 1, zOffsetMm: 0 };
  const measuredAxis = forwardAxis(source, nominalCalibration, scenario.zRefMm, geometry);
  const fit = buildFit({ measuredW0Mm: measuredAxis.w0Mm, zRefMm: scenario.zRefMm, m2: 1, sigmaRef: scenario.sigmaRef });
  const train = buildTrain({ zRefMm: scenario.zRefMm });

  // A quiet run: every stored draw is the same exact measurement and the
  // geometry is fixed, so the bands are points and the stage is a footnote.
  // The draws lost before storage are counted against the ORIGINAL nDraws.
  const run = (storedCount: number) => {
    const ensemble = buildMeasuredEnsemble({
      tuples: Array.from({ length: storedCount }, () => ({
        w0xMm: measuredAxis.w0Mm,
        w0yMm: measuredAxis.w0Mm,
        z0xMm: measuredAxis.z0Mm,
        z0yMm: measuredAxis.z0Mm,
        m2x: 1,
        m2y: 1,
      })),
      calibration: Array.from({ length: storedCount }, () => nominalCalibration),
      flags: Array.from({ length: storedCount }, () => 0),
      nDraws,
    });
    const result = recoverSourceEnsemble(
      { fit, train, ensemble, modelEvidence: evidence, sampling: independentSampling },
      { assessAxisModel: compatibleModelGate },
    );
    assert.equal(result.status, "calculated");
    if (result.status !== "calculated" || result.uncertainty === null) throw new Error("recovery refused");
    // The dispatcher of the productive job, on exactly the shape the job hands it.
    const warnings = measurementTrainRecoveryWarnings({
      ok: true,
      value: result.nominal,
      errors: [],
      uncertainty: result.uncertainty,
      eligibility: { allowed: result.eligibility.allowed, reasons: [...result.eligibility.reasons] },
    });
    return { result, codes: warnings.map((warning) => warning.code as string) };
  };

  const lost38 = run(nDraws - 38);
  assert.equal(lost38.result.uncertainty?.conditioning.stage, "footnote");
  assert.equal(lost38.result.uncertainty?.conditioning.adoptableAsSource, false);
  assert.equal(lost38.result.eligibility.allowed, false);
  assert.ok(
    lost38.result.eligibility.reasons.includes("conditioning-edges-unidentified"),
    `the pure rank case has to name its reason, got [${lost38.result.eligibility.reasons.join(", ")}]`,
  );
  assert.ok(!lost38.result.eligibility.reasons.includes("conditioning-blocked"), "the stage does not block here");
  assert.ok(lost38.codes.includes("CAUSTIC_TRAIN_SOURCE_REFUSED"), `codes [${lost38.codes.join(", ")}]`);

  const lost37 = run(nDraws - 37);
  assert.equal(lost37.result.uncertainty?.conditioning.stage, "footnote");
  assert.equal(lost37.result.uncertainty?.conditioning.adoptableAsSource, true);
  assert.equal(lost37.result.eligibility.allowed, true, `reasons [${lost37.result.eligibility.reasons.join(", ")}]`);
  assert.ok(!lost37.result.eligibility.reasons.includes("conditioning-edges-unidentified"));
  assert.ok(!lost37.codes.includes("CAUSTIC_TRAIN_SOURCE_REFUSED"), `codes [${lost37.codes.join(", ")}]`);
});

// ===========================================================================
// Eingangsschranken: Modell, Erzeugungsnachweis, unbezifferte Geometrie
// ===========================================================================

test("U: fehlendes Kopplungsurteil, fehlender Erzeugungsnachweis und unbezifferte Geometrie sperren die Quelle, ohne die Zahlen zu verstecken", () => {
  const scenario = nominalScenario();
  const count = 64;
  const calibration: CalibrationTuple[] = Array.from({ length: count }, () => ({
    wavelengthUm: LAMBDA_NOMINAL_UM,
    zScale: 1,
    zOffsetMm: 0,
  }));
  const source: SourceTuple = { w0Mm: SOURCE_W0_MM, z0Mm: 0, m2: 1 };
  const geometry = { sourceToEntryMm: SOURCE_TO_ENTRY_MM, focalLengthMm: FOCAL_MM, entryZmm: ENTRY_Z_MM };
  const measuredAxis = forwardAxis(source, calibration[0], scenario.zRefMm, geometry);
  const tuples: MeasuredTuple[] = Array.from({ length: count }, () => ({
    w0xMm: measuredAxis.w0Mm,
    w0yMm: measuredAxis.w0Mm,
    z0xMm: measuredAxis.z0Mm,
    z0yMm: measuredAxis.z0Mm,
    m2x: 1,
    m2y: 1,
  }));
  const fit = buildFit({ measuredW0Mm: measuredAxis.w0Mm, zRefMm: scenario.zRefMm, m2: 1, sigmaRef: scenario.sigmaRef });
  const train = buildTrain({ zRefMm: scenario.zRefMm });
  const ensemble = buildMeasuredEnsemble({ tuples, calibration, flags: tuples.map(() => 0), nDraws: count });

  // (1) Ohne das Gate der Bahn H gilt das Modell als NICHT festgestellt.
  const noGate = recoverSourceEnsemble({ fit, train, ensemble, modelEvidence: evidence, sampling: independentSampling });
  assert.equal(noGate.status, "calculated");
  if (noGate.status !== "calculated") return;
  assert.equal(noGate.eligibility.allowed, false);
  assert.ok(noGate.eligibility.reasons.includes("model-unconfirmed"));
  // Die Zahlen bleiben sichtbar; M2 wird nie verweigert.
  assert.ok((noGate.uncertainty?.ensemble.tuples.count ?? 0) > 0);
  assert.equal(noGate.nominal.x.m2, 1);

  // (2) Ein gekoppeltes Urteil sperrt die entkoppelte Quelle.
  const coupledGate: AssessRecoveryAxisModelFn = () => ({
    status: "coupled",
    reasons: ["coupled-source-unsupported"],
    evidenceDigest: evidence.evidenceDigest,
  });
  const coupled = recoverSourceEnsemble(
    { fit, train, ensemble, modelEvidence: evidence, sampling: independentSampling },
    { assessAxisModel: coupledGate },
  );
  assert.equal(coupled.status, "calculated");
  if (coupled.status !== "calculated") return;
  assert.equal(coupled.eligibility.allowed, false);
  assert.ok(coupled.eligibility.reasons.includes("coupled-source-unsupported"));

  // (3) Ein Altarchiv ohne Erzeugungsnachweis bleibt lesbar, aber gesperrt.
  const legacy = buildMeasuredEnsemble({
    tuples,
    calibration,
    flags: tuples.map(() => 0),
    nDraws: count,
    withGenerationRecipe: false,
  });
  const legacyResult = recoverSourceEnsemble(
    { fit, train, ensemble: legacy, modelEvidence: evidence, sampling: independentSampling },
    { assessAxisModel: compatibleModelGate },
  );
  assert.equal(legacyResult.status, "calculated");
  if (legacyResult.status !== "calculated") return;
  assert.equal(legacyResult.eligibility.allowed, false);
  assert.ok(legacyResult.eligibility.reasons.includes("measurement-generation-unverified"));

  // (4) Eine unbekannte bildseitige Unsicherheit ist ein STATUS: die Sonde ist
  //     ein Szenario und zieht nichts; die Quelle bleibt gesperrt.
  const probeTrain = buildTrain({
    zRefMm: scenario.zRefMm,
    uncertainty: {
      sourceToEntry: { kind: "fixed" },
      entryZ: { kind: "unknown" },
      focalLength: { kind: "fixed" },
    },
  });
  const probe = recoverSourceEnsemble(
    { fit, train: probeTrain, ensemble, modelEvidence: evidence, sampling: independentSampling },
    { assessAxisModel: compatibleModelGate },
  );
  assert.equal(probe.status, "calculated");
  if (probe.status !== "calculated" || probe.uncertainty === null) return;
  assert.equal(probe.eligibility.allowed, false);
  assert.ok(probe.eligibility.reasons.includes("geometry-uncertainty-unknown"));
  assert.equal(probe.uncertainty.conditioning.probeUsed, true);
  assert.equal(probe.uncertainty.conditioning.probeMm, 0.1);
  // Keine Vermischung: die Sonde erzeugt KEINE Geometriestreuung im Ensemble.
  assert.deepEqual(probe.uncertainty.samplingErrors.activeGeometryParameters, []);
  const probeColumns = decoded(probe.uncertainty.ensemble);
  for (let index = 1; index < probeColumns.count; index += 1) {
    assert.equal(probeColumns.w0xMm[index], probeColumns.w0xMm[0]);
  }

  // (5) Ueberlebt kein einziger Zug, gibt es kein Band und keine Behauptung.
  const unusable = buildMeasuredEnsemble({
    tuples: tuples.map((tuple) => ({ ...tuple, w0xMm: 0, w0yMm: 0 })),
    calibration,
    flags: tuples.map(() => 0),
    nDraws: count,
  });
  const unusableResult = recoverSourceEnsemble(
    { fit, train, ensemble: unusable, modelEvidence: evidence, sampling: independentSampling },
    { assessAxisModel: compatibleModelGate },
  );
  assert.equal(unusableResult.status, "refused");
  if (unusableResult.status === "refused") assert.ok(unusableResult.reasons.includes("rejection-rate-excessive"));

  // (6) Ein verfaelschtes Messarchiv wird atomar abgewiesen, nicht gerechnet.
  const tampered: MeasuredSourceEnsemble = { ...ensemble, digest: `${ensemble.digest.slice(0, -1)}0` };
  const tamperedResult = recoverSourceEnsemble(
    { fit, train, ensemble: tampered, modelEvidence: evidence, sampling: independentSampling },
    { assessAxisModel: compatibleModelGate },
  );
  assert.equal(tamperedResult.status, "refused");
  if (tamperedResult.status === "refused") assert.ok(tamperedResult.reasons.includes("ensemble-unverified"));
});

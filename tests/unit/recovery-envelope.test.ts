import assert from "node:assert/strict";
import test from "node:test";
import { umToMm } from "../../packages/core/src/index.ts";
import type { BeamInput, BeamlineComponent } from "../../packages/core/src/index.ts";
import type { CausticAxisFit, CausticCampaignFit, MeasuredSourceEnsemble } from "../../packages/caustic/src/contracts.ts";
import {
  bytesToBase64,
  decodeEnsembleTuples,
  ensembleCalibrationDigestOf,
  ensembleDigestOf,
} from "../../packages/caustic/src/ensemble.ts";
import { simulateMeasuredBeamEnsemble } from "../../packages/caustic/src/envelope.ts";
import { recoverSourceEnsemble } from "../../packages/caustic/src/recovery-ensemble.ts";
import {
  MEASURED_GENERATION_RECIPE_V2,
  type AssessRecoveryAxisModelFn,
  type RecoveryUncertainty,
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
import { ARCHIVE_CALIBRATION } from "./recovery-evidence-fixture.ts";

// Stufe 3 / Bahn U: die Huelle einer RUECKGERECHNETEN Quelle
// (Plan/MESSSTRECKE_RUECKRECHNUNG_PLAN v2.md, "Ensembleabbildung mit richtiger
// Geometrie", Punkt 5, und "API und Auswahl der aktiven Huelle").
//
// Die rueckgerechneten Spalten stehen in QUELLKOORDINATEN: Herkunfts-zRef ist
// 0, zScale ist 1 und zOffset ist 0. Der Huellenpfad darf deshalb kein zweites
// Mal einen gezogenen Offset abziehen - und er prueft die Kopplung hart statt
// nur zu warnen.

const LAMBDA_UM = 1.064;
const SOURCE_W0_MM = 1;
const SOURCE_TO_ENTRY_MM = 250;
const FOCAL_MM = 25;
const ENTRY_Z_MM = 0;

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

function encodeColumn(values: readonly number[]): string {
  const bytes = new Uint8Array(values.length * 8);
  const view = new DataView(bytes.buffer);
  values.forEach((value, index) => view.setFloat64(index * 8, value, true));
  return bytesToBase64(bytes);
}

type CalibrationTuple = { wavelengthUm: number; zScale: number; zOffsetMm: number };
type MeasuredTuple = { w0xMm: number; w0yMm: number; z0xMm: number; z0yMm: number; m2x: number; m2y: number };

function buildMeasuredEnsemble(input: { tuples: MeasuredTuple[]; calibration: CalibrationTuple[] }): MeasuredSourceEnsemble {
  const count = input.tuples.length;
  const column = (pick: (tuple: MeasuredTuple) => number): string => encodeColumn(input.tuples.map(pick));
  const interval = (pick: (tuple: MeasuredTuple) => number) => {
    const sorted = input.tuples.map(pick).sort((left, right) => left - right);
    const at = (p: number): number => sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1))];
    return { q16: at(0.16), q84: at(0.84), q025: at(0.025), q975: at(0.975), oneSided: false, rankError: 0 };
  };
  const ensemble: MeasuredSourceEnsemble = {
    schemaVersion: "2",
    nDraws: count,
    validCount: count,
    boundaryCountX: 0,
    boundaryCountY: 0,
    invalidCount: 0,
    tuples: {
      encoding: "f64le-base64",
      count,
      w0xMm: column((tuple) => tuple.w0xMm),
      w0yMm: column((tuple) => tuple.w0yMm),
      z0xMm: column((tuple) => tuple.z0xMm),
      z0yMm: column((tuple) => tuple.z0yMm),
      m2x: column((tuple) => tuple.m2x),
      m2y: column((tuple) => tuple.m2y),
      wavelengthUm: encodeColumn(input.calibration.map((cal) => cal.wavelengthUm)),
      zScale: encodeColumn(input.calibration.map((cal) => cal.zScale)),
      zOffsetMm: encodeColumn(input.calibration.map((cal) => cal.zOffsetMm)),
      flags: bytesToBase64(new Uint8Array(count)),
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
    sources: { quantified: [], unquantified: [] },
    prng: { name: "mulberry32-v1", seed: 1 },
    digest: "",
  };
  ensemble.digest = ensembleDigestOf(ensemble);
  ensemble.calibrationDigest = ensembleCalibrationDigestOf(ensemble);
  Object.assign(ensemble, { generationRecipe: MEASURED_GENERATION_RECIPE_V2 });
  return ensemble;
}

function axisFit(input: { w0Mm: number; z0Mm: number; m2: number; axis: "x" | "y" }): CausticAxisFit {
  const theta = (input.m2 * umToMm(LAMBDA_UM)) / (Math.PI * input.w0Mm);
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

const evidence: SourceRecoveryModelEvidence = {
  schemaVersion: "1",
  source: "intrinsic",
  groups: [],
  nominalGroups: [],
  aggregationOptions: { calibration: ARCHIVE_CALIBRATION },
  evidenceDigest: "recovery-envelope-evidence",
};

const sampling: SourceRecoverySampling = {
  schemaVersion: "1",
  geometryDependence: "independent",
  measurementIndependenceConfirmed: true,
};

const compatibleModelGate: AssessRecoveryAxisModelFn = () => ({
  status: "compatible-assumption",
  reasons: [],
  evidenceDigest: evidence.evidenceDigest,
});

const thinOptic: MeasurementTrainOptic = { kind: "thin-lens", focalLengthMm: FOCAL_MM };

/**
 * Baut eine Recovery-Unsicherheit aus einer bekannten Quelle. `originShiftMm`
 * verschiebt den gemeinsamen Nullpunkt der Kampagnenachse; `drawOffsetMm`
 * verschiebt den GEZOGENEN Offset jedes Zuges.
 */
function buildRecovered(options: { originShiftMm?: number; drawOffsetMm?: number; spread?: boolean } = {}): {
  uncertainty: RecoveryUncertainty;
  sourceW0Mm: number;
  drawnOffsetsMm: number[];
} {
  const originShiftMm = options.originShiftMm ?? 0;
  const drawOffsetMm = options.drawOffsetMm ?? 0;
  const spread = options.spread ?? true;
  const count = 32;
  const sourceQ = qAtZ(0, SOURCE_W0_MM, LAMBDA_UM, 1);
  const measured = waistFromQ(transformQ(sourceQ, chainMatrix(SOURCE_TO_ENTRY_MM, FOCAL_MM, 0)), LAMBDA_UM, 1);
  const zRefMm = ENTRY_Z_MM + measured.waistOffsetMm;
  const lambdaEffMm = umToMm(LAMBDA_UM);
  const sourceSigma: Sigma = [
    (SOURCE_W0_MM * SOURCE_W0_MM) / 4,
    Math.pow(lambdaEffMm / (2 * Math.PI * SOURCE_W0_MM), 2),
    0,
  ];
  const sigmaRef = mapSigma(sourceSigma, chainMatrix(SOURCE_TO_ENTRY_MM, FOCAL_MM, zRefMm - ENTRY_Z_MM));

  const calibration: CalibrationTuple[] = Array.from({ length: count }, (_unused, index) => ({
    wavelengthUm: LAMBDA_UM,
    zScale: 1,
    zOffsetMm: 100 * index + drawOffsetMm,
  }));
  // Jeder Zug streut die gemessene Taille leicht, damit die Huelle ein
  // sichtbares Band bekommt statt einer Linie.
  const tuples: MeasuredTuple[] = calibration.map((cal, index) => {
    const w0 = measured.waistRadiusMm * (spread ? 1 + 1e-6 * ((index % 7) - 3) : 1);
    const zRefDrawnMm = cal.zScale * (zRefMm + originShiftMm) + cal.zOffsetMm;
    return { w0xMm: w0, w0yMm: w0, z0xMm: zRefDrawnMm, z0yMm: zRefDrawnMm, m2x: 1, m2y: 1 };
  });
  const ensemble = buildMeasuredEnsemble({ tuples, calibration });

  const fit: CausticCampaignFit = {
    schemaVersion: "1",
    x: axisFit({ w0Mm: measured.waistRadiusMm, z0Mm: zRefMm + originShiftMm, m2: 1, axis: "x" }),
    y: axisFit({ w0Mm: measured.waistRadiusMm, z0Mm: zRefMm + originShiftMm, m2: 1, axis: "y" }),
    xyDiagnostic: null,
    sigmaAtRef: { x: sigmaRef, y: sigmaRef },
    includedGroupIds: [],
    excludedGroups: [],
    campaignPlaneStatus: "usable",
    source: "intrinsic",
    wavelengthUm: LAMBDA_UM,
    zRefMm: zRefMm + originShiftMm,
    campaignFingerprint: "recovery-envelope-campaign",
    fingerprint: "recovery-envelope-fit",
    warnings: [],
  };
  const train: MeasurementTrain = {
    schemaVersion: "1",
    wavelengthUm: LAMBDA_UM,
    campaignZRefMm: zRefMm + originShiftMm,
    optic: thinOptic,
    sourceToEntryMm: SOURCE_TO_ENTRY_MM,
    entryZmm: ENTRY_Z_MM + originShiftMm,
    uncertainty: { sourceToEntry: { kind: "fixed" }, entryZ: { kind: "fixed" }, focalLength: { kind: "fixed" } },
    fingerprint: "",
  };
  train.fingerprint = measurementTrainFingerprint(train);

  const result = recoverSourceEnsemble(
    { fit, train, ensemble, modelEvidence: evidence, sampling },
    { assessAxisModel: compatibleModelGate },
  );
  assert.equal(result.status, "calculated");
  if (result.status !== "calculated" || result.uncertainty === null) throw new Error("recovery refused");
  return {
    uncertainty: result.uncertainty,
    sourceW0Mm: result.nominal.x.w0Mm,
    drawnOffsetsMm: calibration.map((cal) => cal.zOffsetMm),
  };
}

type MomentBeamInput = Extract<BeamInput, { kind: "moment" }>;

function recoveredBeam(uncertainty: RecoveryUncertainty, sourceW0Mm: number): MomentBeamInput {
  return {
    kind: "moment",
    wavelengthUm: LAMBDA_UM,
    d4SigmaDiameterXmm: 2 * sourceW0Mm,
    d4SigmaDiameterYmm: 2 * sourceW0Mm,
    waistPositionXmm: 0,
    waistPositionYmm: 0,
    m2x: 1,
    m2y: 1,
    provenance: {
      schemaVersion: "1",
      campaignFingerprint: "recovery-envelope-campaign",
      fitFingerprint: "recovery-envelope-fit",
      ensembleDigest: uncertainty.ensemble.digest,
      zRefMm: 0,
      source: "intrinsic",
      fitStatusX: "ready",
      fitStatusY: "ready",
      uncertaintyStatus: "review",
      m2CanonicalizedX: false,
      m2CanonicalizedY: false,
      createdAt: "2026-09-22T00:00:00.000Z",
    },
  };
}

const components: BeamlineComponent[] = [
  { id: "drift", kind: "free-space", lengthMm: 400 },
  { id: "lens", kind: "thin-lens", focalLengthMm: 300 },
  { id: "tail", kind: "free-space", lengthMm: 400 },
];

// ---------------------------------------------------------------------------

test("U: die Huelle einer rueckgerechneten Quelle laeuft gegen die Quellebene z = 0 und zieht den gezogenen Offset NICHT ein zweites Mal ab", () => {
  // Alle Zuege tragen dieselbe Messung, aber einen WANDERNDEN gezogenen
  // Offset von 0 bis 3100 mm. Faellt der Offset richtig heraus, ist jede
  // rueckgerechnete Quelle dieselbe und das Band kollabiert auf die nominale
  // Kurve. Wird er ein zweites Mal abgezogen, wandern die Taillen der Zuege
  // um Millimeter auseinander.
  const { uncertainty, sourceW0Mm, drawnOffsetsMm } = buildRecovered({ spread: false });
  const beam = recoveredBeam(uncertainty, sourceW0Mm);

  const result = simulateMeasuredBeamEnsemble({ beam, source: { kind: "recovered", uncertainty }, components });
  assert.ok(result.bands !== null);
  if (result.bands === null) return;

  // Die gespeicherten Recovery-Spalten stehen in Quellkoordinaten.
  const columns = decodeEnsembleTuples(uncertainty.ensemble);
  assert.equal(columns.count, drawnOffsetsMm.length);
  for (let index = 0; index < columns.count; index += 1) {
    assert.equal((columns.zScale as Float64Array)[index], 1);
    assert.equal((columns.zOffsetMm as Float64Array)[index], 0);
    assert.ok(Math.abs(columns.z0xMm[index]) < 1e-6, `source waist position ${columns.z0xMm[index]}`);
    assert.ok(Math.abs(columns.w0xMm[index] - SOURCE_W0_MM) < 1e-9, `source waist ${columns.w0xMm[index]}`);
  }

  // Das Band liegt auf der nominalen Kurve, ueber das ganze Gitter.
  const nominalRadius = result.nominal.envelope.radiusXmm;
  assert.ok(Math.abs(nominalRadius[0] - sourceW0Mm) < 1e-9);
  let widest = 0;
  for (let index = 0; index < nominalRadius.length; index += 1) {
    widest = Math.max(widest, result.bands.x.q975[index] - result.bands.x.q025[index]);
    assert.ok(Math.abs(result.bands.x.q975[index] - nominalRadius[index]) < 1e-6, `grid ${index}`);
  }
  assert.ok(widest < 1e-6, `the band must collapse onto the nominal curve, widest ${widest}`);

  // Gegenprobe mit Zaehnen: dasselbe Ensemble, aber die gezogenen Offsets
  // stehen noch in der Kalibrierspalte. Genau das taete der Messpfad - und
  // genau dann zieht er sie ein zweites Mal ab.
  const reoffset: MeasuredSourceEnsemble = {
    ...uncertainty.ensemble,
    tuples: { ...uncertainty.ensemble.tuples, zOffsetMm: encodeColumn(drawnOffsetsMm) },
    digest: uncertainty.ensemble.digest,
  };
  reoffset.calibrationDigest = ensembleCalibrationDigestOf(reoffset);
  const counterfactual = simulateMeasuredBeamEnsemble({
    beam,
    source: { kind: "ensemble", ensemble: reoffset },
    components,
    zRefMm: 0,
  });
  assert.ok(counterfactual.bands !== null);
  if (counterfactual.bands === null) return;
  let counterfactualWidest = 0;
  for (let index = 0; index < nominalRadius.length; index += 1) {
    counterfactualWidest = Math.max(counterfactualWidest, counterfactual.bands.x.q975[index] - counterfactual.bands.x.q025[index]);
  }
  assert.ok(counterfactualWidest > 1e-3, `a second offset subtraction must be visible, widest ${counterfactualWidest}`);
});

test("U: ein gemeinsamer Nullpunkt — im gezogenen Zug wie auf der Kampagnenachse — laesst die Huelle unveraendert", () => {
  const base = buildRecovered();
  const shiftedOrigin = buildRecovered({ originShiftMm: 100 });
  const shiftedDraw = buildRecovered({ drawOffsetMm: 100 });

  const envelopeOf = (entry: { uncertainty: RecoveryUncertainty; sourceW0Mm: number }): number[] => {
    const result = simulateMeasuredBeamEnsemble({
      beam: recoveredBeam(entry.uncertainty, entry.sourceW0Mm),
      source: { kind: "recovered", uncertainty: entry.uncertainty },
      components,
    });
    assert.ok(result.bands !== null);
    return result.bands === null ? [] : result.bands.x.q975;
  };

  const reference = envelopeOf(base);
  for (const variant of [shiftedOrigin, shiftedDraw]) {
    const moved = envelopeOf(variant);
    assert.equal(moved.length, reference.length);
    for (let index = 0; index < reference.length; index += 1) {
      assert.ok(
        Math.abs(moved[index] - reference[index]) <= 1e-8 + 1e-9 * Math.abs(reference[index]),
        `grid ${index}: ${moved[index]} vs ${reference[index]}`,
      );
    }
  }
});

test("U: die Kopplung einer rueckgerechneten Quelle wird HART geprueft, nicht nur gewarnt", () => {
  const { uncertainty, sourceW0Mm } = buildRecovered();
  const beam = recoveredBeam(uncertainty, sourceW0Mm);

  // (1) Ein Beam, der auf ein anderes Ensemble zeigt: Abbruch statt Warnung.
  const detached: MomentBeamInput = {
    ...beam,
    provenance: { ...(beam.provenance as NonNullable<MomentBeamInput["provenance"]>), ensembleDigest: "0".repeat(64) },
  };
  assert.throws(
    () => simulateMeasuredBeamEnsemble({ beam: detached, source: { kind: "recovered", uncertainty }, components }),
    /digest mismatch/,
  );

  // (2) Verfaelschte Recovery-Spalten bei unveraendertem Digest: Abbruch.
  const tamperedColumns: RecoveryUncertainty = {
    ...uncertainty,
    ensemble: {
      ...uncertainty.ensemble,
      tuples: { ...uncertainty.ensemble.tuples, w0xMm: encodeColumn(Array.from({ length: uncertainty.ensemble.tuples.count }, () => 2)) },
    },
  };
  assert.throws(
    () => simulateMeasuredBeamEnsemble({ beam, source: { kind: "recovered", uncertainty: tamperedColumns }, components }),
    /does not match its tuple bytes/,
  );

  // (3) Ein Ensemble, das nicht in Quellkoordinaten steht, wird nicht
  //     propagiert: die Koordinatenangabe ist kein Etikett.
  const wrongFrame = { ...uncertainty, coordinateFrame: "measured" } as unknown as RecoveryUncertainty;
  assert.throws(
    () => simulateMeasuredBeamEnsemble({ beam, source: { kind: "recovered", uncertainty: wrongFrame }, components }),
    /source coordinates/,
  );

  // (4) Die archivierte Messkalibrierung bleibt gekoppelt: eine verfaelschte
  //     Kalibrierspalte faellt ebenfalls auf.
  const tamperedCalibration: RecoveryUncertainty = {
    ...uncertainty,
    ensemble: {
      ...uncertainty.ensemble,
      tuples: {
        ...uncertainty.ensemble.tuples,
        zOffsetMm: encodeColumn(Array.from({ length: uncertainty.ensemble.tuples.count }, () => 5)),
      },
    },
  };
  assert.throws(
    () => simulateMeasuredBeamEnsemble({ beam, source: { kind: "recovered", uncertainty: tamperedCalibration }, components }),
    /calibration digest does not match/,
  );
});

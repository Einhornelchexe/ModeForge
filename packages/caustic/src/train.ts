import { assertFiniteNumber, type ValidationResult } from '../../core/src/index.ts';
import type { UncertaintyDistribution } from './contracts.ts';
import { fingerprintOf } from './fingerprint.ts';
import {
  paraxialCard,
  surfaceStackMatrix,
  type ParaxialCard,
  type SurfaceStackOptic,
} from '../../optics/src/surface-stack.ts';
import { IDENTITY_MATRIX, determinant, thinLensMatrix, type AbcdMatrix } from '../../optics/src/matrix.ts';

// Messstrecke (EN: measurement train) — Stufe 1 der Rueckrechnung auf die
// Quelle (Plan/MESSSTRECKE_RUECKRECHNUNG_PLAN v1, Abschnitte 'Vertraege und
// Daten', 'Ehrlichkeits- und Ablehnungsregeln', 'Baustufen / Stufe 1').
//
// Einheitenvertrag (R-08): ALLE Streckengroessen dieses Vertrags stehen in
// Millimetern. Die Bedienkarte zeigt die bildseitige Position in Mikrometern;
// die Umrechnung geschieht in der Oberflaeche an genau einer Stelle.
//
// Was Stufe 1 bewusst NICHT enthaelt: kein Ensemble, kein Projektfach, keine
// Provenienz-Version, keine Oberflaeche, kein Buendel und KEINE neuen
// Warncodes. Ablehnungen und Konditionsstufen sind typisierte Gruende im
// Ergebnis, keine SimulationWarning.

/** Schema-Version dieses Fachs. */
export const TRAIN_SCHEMA_VERSION = '1';

/**
 * Benannte Konditionssonde fuer eine unbekannte bildseitige Unsicherheit:
 * 0,1 mm entspricht der Ablesegenauigkeit einer Schiebelehre. Der Wert ist eine
 * SETZUNG, keine Messung, und wird im Ergebnis mitgefuehrt, damit die
 * Oberflaeche ihn nennen kann (Plan, T9) — keine stille Ersatzzahl.
 */
export const TRAIN_PROBE_ENTRY_Z_MM = 0.1;

/** Brennweiten-Vielfache fuer den handlungsfaehigen Ratschlag (Betreiberentscheid 5). */
export const TRAIN_ADVICE_FOCAL_MULTIPLIERS = [2, 4] as const;

/**
 * Flaeche eines echten Linsenstapels. Lezte Flaeche: n = 1 und
 * thicknessAfterMm = 0 (nachlaufende Luft gehoert nicht in den Stapel,
 * packages/core/src/validation.ts:222-225).
 */
export type MeasurementTrainSurface = {
  radiusMm: number | 'Infinity';
  thicknessAfterMm: number;
  refractiveIndexAfter: number;
  apertureRadiusMm?: number;
  materialAfter?: string;
};

/** Akte, nicht Physik: der Originaltext als FELD, nicht als Buendeldatei (S8). */
export type MeasurementTrainPrescription = {
  format: 'zmx';
  text: string;
  sha256: string;
};

/**
 * Die Optik der Messstrecke.
 *
 * `cylindrical-lens` bleibt im Vertrag darstellbar, damit ein Artefakt mit
 * Zylinderoptik TYPISIERT abgewiesen werden kann — Betreiberentscheid 6 und
 * Revision R-06: Zylinderoptik wird in dieser Fassung ausnahmslos abgewiesen,
 * auch achsenparallel. Der Vertragsteil des Fliesstextes ist insoweit ueberholt.
 */
export type MeasurementTrainOptic =
  | { kind: 'thin-lens'; focalLengthMm: number; apertureRadiusMm?: number }
  | { kind: 'cylindrical-lens'; focalLengthMm: number; axis: 'x' | 'y'; apertureRadiusMm?: number }
  | {
      kind: 'surface-stack';
      name?: string;
      surfaces: MeasurementTrainSurface[];
      prescription?: MeasurementTrainPrescription;
    };

export type MeasurementTrainUncertainty = {
  sourceToEntry: UncertaintyDistribution;
  entryZ: UncertaintyDistribution;
  /** Pflicht bei duenn/zylindrisch; bei einem Stapel ist die Geometrie eingefroren. */
  focalLength?: UncertaintyDistribution;
};

export type MeasurementTrain = {
  schemaVersion: '1';
  wavelengthUm: number;
  campaignZRefMm: number;
  optic: MeasurementTrainOptic;
  /** Quelle -> Eintrittsdatum. Das Datum folgt aus optic.kind (S1). */
  sourceToEntryMm: number;
  /** Position DESSELBEN Eintrittsdatums auf der Kampagnenachse (S2). */
  entryZmm: number;
  uncertainty: MeasurementTrainUncertainty;
  fingerprint: string;
};

/** Abgeleitet, nie gespeichert. */
export type MeasurementTrainDerived = {
  entryZmm: number;
  exitZmm: number;
  thicknessMm: number;
  /** Freie Strecke vom Austrittsdatum bis zur Kampagnen-Bezugsebene; darf negativ sein. */
  imageGapMm: number;
  matrix: AbcdMatrix;
  card: ParaxialCard;
  determinant: number;
  backFocalLengthMm?: number;
};

/** Brennpunktprobe — Ausweis, nie ein Tor (Plan, 'Was keine Probe leisten kann'). */
export type TrainFocalProbe = {
  /** Lage der uebernommenen Taille hinter dem Austrittsscheitel, mm. */
  waistFromExitMm: number;
  backFocalLengthMm: number;
  deltaMm: number;
  deltaRelative: number;
  /** Immer false: die Probe ist Anzeige und sperrt nichts. */
  gate: false;
};

/** Optik des Vertrags als Flaechenstapel des Optikpakets. */
export function measurementTrainStackOptic(
  optic: Extract<MeasurementTrainOptic, { kind: 'surface-stack' }>,
): SurfaceStackOptic {
  return {
    id: 'measurement-train',
    name: optic.name,
    source: 'modeforge-json',
    surfaces: optic.surfaces.map((surface) => ({
      radiusMm: surface.radiusMm,
      thicknessAfterMm: surface.thicknessAfterMm,
      materialAfter: surface.materialAfter ?? (surface.refractiveIndexAfter === 1 ? 'AIR' : 'GLASS'),
      refractiveIndexAfter: surface.refractiveIndexAfter,
      apertureRadiusMm: surface.apertureRadiusMm,
      supportedInFastMode: true,
    })),
    warnings: [],
  };
}

/** Paraxiale Matrix der Messoptik fuer eine Laborachse. */
export function measurementTrainOpticMatrix(optic: MeasurementTrainOptic, axis: 'x' | 'y' = 'x'): AbcdMatrix {
  if (optic.kind === 'thin-lens') return thinLensMatrix(optic.focalLengthMm);
  if (optic.kind === 'cylindrical-lens') {
    // R-06: nicht rechnen, nur pruefbar abweisen. Die Matrix existiert, damit
    // ein Test die Ablehnung gegen ein definiertes Verhalten stellen kann.
    return optic.axis === axis ? thinLensMatrix(optic.focalLengthMm) : IDENTITY_MATRIX;
  }
  return surfaceStackMatrix(measurementTrainStackOptic(optic));
}

/**
 * Paraxiale Karte der Messoptik. Fuer einen Stapel ist das genau
 * `paraxialCard` (packages/optics/src/surface-stack.ts:79-87); ein duennes
 * Element hat keine Flaeche, seine Matrix IST die Karte — dieselben Formeln,
 * damit BFL/FFL/afokal identisch definiert bleiben.
 */
export function measurementTrainOpticCard(optic: MeasurementTrainOptic): ParaxialCard {
  if (optic.kind === 'surface-stack') return paraxialCard(measurementTrainStackOptic(optic));
  const matrix = measurementTrainOpticMatrix(optic, 'x');
  const det = determinant(matrix);
  if (Math.abs(matrix.c) < 1e-15) return { matrix, determinant: det, warnings: [] };
  return {
    matrix,
    determinant: det,
    effectiveFocalLengthMm: -1 / matrix.c,
    backFocalLengthMm: -matrix.a / matrix.c,
    frontFocalLengthMm: matrix.d / matrix.c,
    warnings: [],
  };
}

/** Physische Dicke der Messoptik: 0 fuer ein duennes Element, sonst die Stapelsumme. */
export function measurementTrainThicknessMm(optic: MeasurementTrainOptic): number {
  if (optic.kind !== 'surface-stack') return 0;
  return optic.surfaces.reduce((sum, surface) => sum + surface.thicknessAfterMm, 0);
}

/** Austrittsdatum, bildseitige Luecke, Karte, Brennweiten. Abgeleitet, nie gespeichert. */
export function measurementTrainDerived(train: MeasurementTrain): MeasurementTrainDerived {
  const card = measurementTrainOpticCard(train.optic);
  const thicknessMm = measurementTrainThicknessMm(train.optic);
  const exitZmm = train.entryZmm + thicknessMm;
  return {
    entryZmm: train.entryZmm,
    exitZmm,
    thicknessMm,
    imageGapMm: train.campaignZRefMm - exitZmm,
    matrix: card.matrix,
    card,
    determinant: card.determinant,
    backFocalLengthMm: card.backFocalLengthMm,
  };
}

/** Brennpunktprobe: abgeleitete bildseitige Luecke gegen die hintere Brennweite. */
export function trainFocalProbe(input: { waistFromExitMm: number; backFocalLengthMm: number }): TrainFocalProbe {
  assertFiniteNumber(input.waistFromExitMm, 'waistFromExitMm');
  assertFiniteNumber(input.backFocalLengthMm, 'backFocalLengthMm');
  const deltaMm = input.waistFromExitMm - input.backFocalLengthMm;
  const scale = Math.abs(input.backFocalLengthMm) > 0 ? Math.abs(input.backFocalLengthMm) : 1;
  return {
    waistFromExitMm: input.waistFromExitMm,
    backFocalLengthMm: input.backFocalLengthMm,
    deltaMm,
    deltaRelative: deltaMm / scale,
    gate: false,
  };
}

/**
 * R-08: die feste Abbildung einer getippten Schranke auf eine Halbbreite in
 * Millimetern. `fixed` ist 0, `normal` ist sigma, `rectangular`/`triangular`
 * ist halfWidth, `lognormal` ist eine MULTIPLIKATIVE Groesse (sigmaLog) und
 * wird mit dem Nennwert multipliziert. `unknown` ist ein STATUS und liefert
 * undefined — niemals eine stille Null.
 */
export function trainUncertaintyHalfWidthMm(
  nominalMm: number,
  distribution: UncertaintyDistribution | undefined,
): number | undefined {
  if (distribution === undefined) return undefined;
  if (distribution.kind === 'fixed') return 0;
  if (distribution.kind === 'normal') return distribution.sigma;
  if (distribution.kind === 'rectangular' || distribution.kind === 'triangular') return distribution.halfWidth;
  if (distribution.kind === 'lognormal') return Math.abs(nominalMm) * distribution.sigmaLog;
  return undefined;
}

// ---------------------------------------------------------------------------
// Fingerprint-Rezept (R-02)
// ---------------------------------------------------------------------------

/**
 * Rezeptkoerper des Streckenfingerprints. Er schliesst die VERSCHREIBUNG
 * ausdruecklich aus: der ZMX-Text ist Akte, kein Physik — Kommentare in einer
 * Verschreibung duerfen den Hash nicht bewegen. `materialAfter` ist ebenso
 * Anzeige (das n ist beim Anlegen eingefroren) und bleibt draussen; die
 * Fassung bleibt drin, weil sie ueber die Ablehnung entscheidet.
 */
export function measurementTrainFingerprintBody(train: MeasurementTrain): unknown {
  return {
    schemaVersion: train.schemaVersion,
    wavelengthUm: train.wavelengthUm,
    campaignZRefMm: train.campaignZRefMm,
    optic: opticFingerprintBody(train.optic),
    sourceToEntryMm: train.sourceToEntryMm,
    entryZmm: train.entryZmm,
    uncertainty: {
      sourceToEntry: train.uncertainty.sourceToEntry,
      entryZ: train.uncertainty.entryZ,
      focalLength: train.uncertainty.focalLength ?? null,
    },
  };
}

function opticFingerprintBody(optic: MeasurementTrainOptic): unknown {
  if (optic.kind === 'thin-lens') {
    return { kind: optic.kind, focalLengthMm: optic.focalLengthMm, apertureRadiusMm: optic.apertureRadiusMm ?? null };
  }
  if (optic.kind === 'cylindrical-lens') {
    return { kind: optic.kind, focalLengthMm: optic.focalLengthMm, axis: optic.axis, apertureRadiusMm: optic.apertureRadiusMm ?? null };
  }
  return {
    kind: optic.kind,
    name: optic.name ?? null,
    // NICHT fingerprintOf(train): das kanonische JSON streicht nur
    // `fingerprint` und `override`, ein Feld `prescription` wuerde mitgehasht.
    surfaces: optic.surfaces.map((surface) => ({
      radiusMm: surface.radiusMm,
      thicknessAfterMm: surface.thicknessAfterMm,
      refractiveIndexAfter: surface.refractiveIndexAfter,
      apertureRadiusMm: surface.apertureRadiusMm ?? null,
    })),
  };
}

export function measurementTrainFingerprint(train: MeasurementTrain): string {
  return fingerprintOf(measurementTrainFingerprintBody(train));
}

// ---------------------------------------------------------------------------
// Validator
// ---------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isPositiveFiniteNumber(value: unknown): value is number {
  return isFiniteNumber(value) && value > 0;
}

function isNonZeroFiniteNumber(value: unknown): value is number {
  return isFiniteNumber(value) && value !== 0;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

function validateDistribution(value: unknown, label: string, errors: string[]): void {
  if (!isRecord(value)) {
    errors.push(label + ' must be an object');
    return;
  }
  if (value.kind === 'fixed' || value.kind === 'unknown') return;
  if (value.kind === 'normal') {
    if (!isPositiveFiniteNumber(value.sigma)) errors.push(label + '.sigma must be a positive finite number');
    return;
  }
  if (value.kind === 'rectangular' || value.kind === 'triangular') {
    if (!isPositiveFiniteNumber(value.halfWidth)) errors.push(label + '.halfWidth must be a positive finite number');
    return;
  }
  if (value.kind === 'lognormal') {
    if (!isPositiveFiniteNumber(value.sigmaLog)) errors.push(label + '.sigmaLog must be a positive finite number');
    return;
  }
  errors.push(label + '.kind is invalid');
}

function validateOpticSurface(value: unknown, label: string, errors: string[]): void {
  if (!isRecord(value)) {
    errors.push(label + ' must be an object');
    return;
  }
  const radius = value.radiusMm;
  if (radius !== 'Infinity' && !isNonZeroFiniteNumber(radius)) {
    errors.push(label + '.radiusMm must be a non-zero finite number or Infinity');
  }
  if (!isFiniteNumber(value.thicknessAfterMm) || value.thicknessAfterMm < 0) {
    errors.push(label + '.thicknessAfterMm must be a finite number >= 0');
  }
  if (!isPositiveFiniteNumber(value.refractiveIndexAfter)) {
    errors.push(label + '.refractiveIndexAfter must be a positive finite number');
  }
  if (value.apertureRadiusMm !== undefined && !isPositiveFiniteNumber(value.apertureRadiusMm)) {
    errors.push(label + '.apertureRadiusMm must be a positive finite number when present');
  }
}

function validateOptic(value: unknown, errors: string[]): void {
  if (!isRecord(value)) {
    errors.push('train.optic must be an object');
    return;
  }
  if (value.kind === 'thin-lens') {
    if (!isNonZeroFiniteNumber(value.focalLengthMm)) errors.push('train.optic.focalLengthMm must be a non-zero finite number');
    if (value.apertureRadiusMm !== undefined && !isPositiveFiniteNumber(value.apertureRadiusMm)) {
      errors.push('train.optic.apertureRadiusMm must be a positive finite number when present');
    }
    return;
  }
  if (value.kind === 'cylindrical-lens') {
    errors.push('train.optic.kind cylindrical-lens is rejected: this version supports rotationally symmetric optics only (R-06)');
    return;
  }
  if (value.kind !== 'surface-stack') {
    errors.push('train.optic.kind is invalid');
    return;
  }
  const surfaces = value.surfaces;
  if (!Array.isArray(surfaces) || surfaces.length === 0) {
    errors.push('train.optic.surfaces must be a non-empty array');
    return;
  }
  surfaces.forEach((surface, index) => validateOpticSurface(surface, 'train.optic.surfaces[' + index + ']', errors));
  const last = surfaces[surfaces.length - 1];
  if (isRecord(last)) {
    if (last.refractiveIndexAfter !== 1) errors.push('train.optic.surfaces[last].refractiveIndexAfter must be 1: the stack exits into air');
    if (last.thicknessAfterMm !== 0) errors.push('train.optic.surfaces[last].thicknessAfterMm must be 0: trailing air belongs to the following free space');
  }
  if (value.prescription !== undefined) {
    const prescription = value.prescription;
    if (!isRecord(prescription)) errors.push('train.optic.prescription must be an object when present');
    else {
      if (prescription.format !== 'zmx') errors.push('train.optic.prescription.format must be zmx');
      if (!isNonEmptyString(prescription.text)) errors.push('train.optic.prescription.text is required');
      if (!isNonEmptyString(prescription.sha256)) errors.push('train.optic.prescription.sha256 is required');
    }
  }
}

function validateUncertainty(value: unknown, optic: unknown, errors: string[]): void {
  if (!isRecord(value)) {
    errors.push('train.uncertainty must be an object');
    return;
  }
  validateDistribution(value.sourceToEntry, 'train.uncertainty.sourceToEntry', errors);
  validateDistribution(value.entryZ, 'train.uncertainty.entryZ', errors);
  const needsFocal = isRecord(optic) && (optic.kind === 'thin-lens' || optic.kind === 'cylindrical-lens');
  if (value.focalLength === undefined) {
    if (needsFocal) errors.push('train.uncertainty.focalLength is required for a thin or cylindrical optic');
  } else {
    validateDistribution(value.focalLength, 'train.uncertainty.focalLength', errors);
  }
}

/**
 * Strukturelle Pruefung der Messstrecke, einschliesslich des Fingerprints
 * (Rezept R-02). Was die Strecke gegen einen Fit verletzen kann (Lambda,
 * z_ref, Fassung, afokal, singulaer) entscheidet `deembedCampaignFit`.
 */
export function validateMeasurementTrain(train: unknown): ValidationResult<MeasurementTrain> {
  const errors: string[] = [];
  if (!isRecord(train)) return { ok: false, errors: ['train must be an object'] };
  if (train.schemaVersion !== TRAIN_SCHEMA_VERSION) errors.push('train.schemaVersion must be ' + TRAIN_SCHEMA_VERSION);
  if (!isPositiveFiniteNumber(train.wavelengthUm)) errors.push('train.wavelengthUm must be a positive finite number');
  if (!isFiniteNumber(train.campaignZRefMm)) errors.push('train.campaignZRefMm must be a finite number');
  if (!isPositiveFiniteNumber(train.sourceToEntryMm)) errors.push('train.sourceToEntryMm must be a positive finite number');
  if (!isFiniteNumber(train.entryZmm)) errors.push('train.entryZmm must be a finite number');
  if (!isNonEmptyString(train.fingerprint)) errors.push('train.fingerprint is required');
  validateOptic(train.optic, errors);
  validateUncertainty(train.uncertainty, train.optic, errors);
  if (errors.length > 0) return { ok: false, errors };
  const value = train as unknown as MeasurementTrain;
  const expected = measurementTrainFingerprint(value);
  if (value.fingerprint !== expected) {
    errors.push('train.fingerprint does not match the train body (the prescription text is excluded by the recipe)');
  }
  return errors.length === 0 ? { ok: true, value, errors: [] } : { ok: false, errors };
}

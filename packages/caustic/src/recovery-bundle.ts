import { canonicalJson } from '../../core/src/canonical-json.ts';
import { sha256Hex } from '../../core/src/sha256.ts';
import type { BundleFileInput } from './bundle.ts';
import type { CausticBundleRole } from './manifest.ts';
import {
  type MeasurementTrain,
  measurementTrainFingerprint,
  validateMeasurementTrain,
} from './train.ts';

// ============================================================================
// Measurement Train Bundle Serialization & Verification (Stage 4 - Lane B)
//
// Plan reference: Plan/MESSSTRECKE_RUECKRECHNUNG_PLAN v2.md, Section "Stufe 4",
// "Gespeicherte Datei im Strahlengang laden — zwingendes Endprodukt".
//
// In caustic bundles, project.json is the primary source of truth for
// sourceRecovery; train.json is stored alongside it as a verified standalone copy.
// Comparison between the two copies enforces exact semantic agreement over the
// entire canonical body (including archive metadata and ZMX prescription text).
// ============================================================================

export const TRAIN_BUNDLE_PATH = 'train.json';
export const TRAIN_BUNDLE_ROLE: CausticBundleRole = 'train';

const textEncoder = new TextEncoder();

/**
 * Validate prescription text SHA-256 against its recorded hash.
 * Prescription text is an archival record (not physics), so it is excluded from
 * the physical train fingerprint recipe, but must remain strictly verifiable.
 */
export function validateTrainPrescription(train: MeasurementTrain): { ok: boolean; errors: string[] } {
  const errors: string[] = [];
  if (train.optic.kind === 'surface-stack' && train.optic.prescription !== undefined) {
    const prescription = train.optic.prescription;
    if (prescription.format !== 'zmx') {
      errors.push('train prescription format must be zmx');
    }
    if (typeof prescription.text !== 'string' || prescription.text.length === 0) {
      errors.push('train prescription text must be a non-empty string');
    } else {
      const actualSha = sha256Hex(textEncoder.encode(prescription.text));
      if (actualSha !== prescription.sha256) {
        errors.push(`train prescription SHA-256 mismatch: declared ${prescription.sha256} vs actual ${actualSha}`);
      }
    }
  }
  return { ok: errors.length === 0, errors };
}

/**
 * Construct a bundle file entry for `train.json` with role `"train"`.
 */
export function createTrainBundleEntry(train: MeasurementTrain): BundleFileInput {
  const validation = validateMeasurementTrain(train);
  if (!validation.ok) {
    throw new RangeError(`invalid measurement train cannot be serialized: ${validation.errors.join('; ')}`);
  }
  const prescriptionCheck = validateTrainPrescription(train);
  if (!prescriptionCheck.ok) {
    throw new RangeError(`invalid measurement train prescription: ${prescriptionCheck.errors.join('; ')}`);
  }
  const data = textEncoder.encode(JSON.stringify(train, null, 2));
  return {
    path: TRAIN_BUNDLE_PATH,
    data,
    role: TRAIN_BUNDLE_ROLE,
  };
}

/**
 * Compare standalone train.json against project.sourceRecovery.train.
 *
 * Verifies:
 * 1. Physical recipe fingerprints match on both objects.
 * 2. Fingerprints match their respective bodies.
 * 3. Prescription text SHA-256 is valid and text is identical (if present).
 * 4. Full canonical JSON representations are strictly identical.
 *
 * This prevents semantic divergence when comments or non-physics fields
 * are tampered with in one copy.
 */
export function verifyTrainBundleEquivalence(
  bundleTrain: MeasurementTrain,
  projectTrain: MeasurementTrain,
): { ok: boolean; reasons: string[] } {
  const reasons: string[] = [];

  // 1. Recipe fingerprint checks
  const bundleExpectedFp = measurementTrainFingerprint(bundleTrain);
  const projectExpectedFp = measurementTrainFingerprint(projectTrain);

  if (bundleTrain.fingerprint !== bundleExpectedFp) {
    reasons.push(`bundle train fingerprint mismatch: ${bundleTrain.fingerprint} vs computed ${bundleExpectedFp}`);
  }
  if (projectTrain.fingerprint !== projectExpectedFp) {
    reasons.push(`project train fingerprint mismatch: ${projectTrain.fingerprint} vs computed ${projectExpectedFp}`);
  }
  if (bundleTrain.fingerprint !== projectTrain.fingerprint) {
    reasons.push(
      `train.json fingerprint ${bundleTrain.fingerprint} does not match project.sourceRecovery.train fingerprint ${projectTrain.fingerprint}`,
    );
  }

  // 2. Prescription validation & text comparison
  const bundleRx = validateTrainPrescription(bundleTrain);
  if (!bundleRx.ok) {
    reasons.push(...bundleRx.errors.map((e) => `train.json: ${e}`));
  }
  const projectRx = validateTrainPrescription(projectTrain);
  if (!projectRx.ok) {
    reasons.push(...projectRx.errors.map((e) => `project sourceRecovery.train: ${e}`));
  }

  const bundleHasRx = bundleTrain.optic.kind === 'surface-stack' && bundleTrain.optic.prescription !== undefined;
  const projectHasRx = projectTrain.optic.kind === 'surface-stack' && projectTrain.optic.prescription !== undefined;

  if (bundleHasRx !== projectHasRx) {
    reasons.push('prescription presence differs between train.json and project.sourceRecovery.train');
  } else if (bundleHasRx && projectHasRx) {
    const rxBundle = (bundleTrain.optic as { prescription: { text: string; sha256: string } }).prescription;
    const rxProject = (projectTrain.optic as { prescription: { text: string; sha256: string } }).prescription;
    if (rxBundle.sha256 !== rxProject.sha256 || rxBundle.text !== rxProject.text) {
      reasons.push('prescription text or SHA-256 differs between train.json and project.sourceRecovery.train');
    }
  }

  // 3. Full canonical JSON comparison over complete object
  const bundleCanonical = canonicalJson(bundleTrain);
  const projectCanonical = canonicalJson(projectTrain);
  if (bundleCanonical !== projectCanonical) {
    reasons.push('train.json does not match project.sourceRecovery.train in full canonical body (semantic conflict)');
  }

  return { ok: reasons.length === 0, reasons };
}

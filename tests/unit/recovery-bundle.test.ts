import assert from 'node:assert/strict';
import test from 'node:test';
import { canonicalJson } from '../../packages/core/src/canonical-json.ts';
import type { ModeForgeProject, ValidationResult } from '../../packages/core/src/index.ts';
import { sha256Hex } from '../../packages/core/src/sha256.ts';
import {
  BundleError,
  readCausticBundle,
  writeCausticBundle,
} from '../../packages/caustic/src/bundle.ts';
import { interpretCausticBundle } from '../../packages/caustic/src/bundle-interpretation.ts';
import type { CausticCampaignFit, MeasuredSourceEnsemble } from '../../packages/caustic/src/contracts.ts';
import type {
  MomentBeam,
  SourceRecoveryProjectSection,
} from '../../packages/caustic/src/recovery-contracts.ts';
import {
  CAUSTIC_SOURCE_AT_MEASUREMENT_PLANE,
  CAUSTIC_TRAIN_SOURCE_REFUSED,
  RECOVERY_REASON_COUPLED_SOURCE_UNSUPPORTED,
  RECOVERY_REASON_COUPLING_EVIDENCE_UNAVAILABLE,
} from '../../packages/caustic/src/recovery-contracts.ts';
import type { MeasuredSourceProjectSection } from '../../packages/caustic/src/project.ts';
import { validateSourceRecovery } from '../../packages/caustic/src/recovery-project.ts';
import {
  createTrainBundleEntry,
  TRAIN_BUNDLE_PATH,
  verifyTrainBundleEquivalence,
} from '../../packages/caustic/src/recovery-bundle.ts';
import {
  type MeasurementTrain,
  measurementTrainFingerprint,
} from '../../packages/caustic/src/train.ts';
import { ARCHIVE_CALIBRATION, recoveryEvidenceSample } from './recovery-evidence-fixture.ts';
import {
  recoverySectionSample,
  referenceTrainBody,
  restampRecovery,
  type RecoverySectionSample,
} from './recovery-section-fixture.ts';

// ============================================================================
// Stage 4 / Lane B: Caustic Bundle Tests (B-T1 to B-T4)
//
// Plan reference: Plan/MESSSTRECKE_RUECKRECHNUNG_PLAN v2.md, Section "Tests je Bahn",
// rows B-T1 to B-T4.
//
// These tests verify:
// - B-T1: Exact semantic roundtrip with train.json including ZMX prescription text;
//         rejection of semantic divergence when comments are tampered with in one copy.
// - B-T2: Enforced size limits on role "train" in METADATA_ROLES; non-JSON binary
//         attachments load safely without premature JSON parse errors.
// - B-T3: 'beamline-source' mode returns NO beamline property; target beamline
//         components remain byte-identical before and after source adoption.
// - B-T4: R-04 safety gate: condition-blocked recovery yields confirmation-required
//         'measured-offer' with plane warning, never active source-ready;
//         H-03 model block refuses uncoupled source replacement.
// ============================================================================

const enc = (text: string): Uint8Array => new TextEncoder().encode(text);

function mockProjectParser(json: unknown): ValidationResult<ModeForgeProject> {
  if (typeof json === 'string') {
    try {
      json = JSON.parse(json);
    } catch (e) {
      return { ok: false, errors: ['invalid json'] };
    }
  }
  if (!json || typeof json !== 'object') {
    return { ok: false, errors: ['project must be an object'] };
  }
  const obj = json as Record<string, unknown>;
  if (obj.version !== '0.1') {
    return { ok: false, errors: ['project version must be 0.1'] };
  }
  if (!obj.beam) {
    return { ok: false, errors: ['project beam is required'] };
  }
  if (!Array.isArray(obj.beamline)) {
    return { ok: false, errors: ['project beamline must be an array'] };
  }
  return { ok: true, value: obj as ModeForgeProject, errors: [] };
}

/**
 * The measurement train of these bundles, carrying its prescription text.
 *
 * `anchor` is a parameter because a train is only a train FOR a campaign: the
 * section validator compares wavelength and reference plane against the
 * archived fit. The default belongs to the hand-written campaign fixture below,
 * which serves the tests that never reach that comparison.
 */
function createZmxTrainFixture(
  commentText = 'Nominal optical prescription',
  anchor: { wavelengthUm: number; campaignZRefMm: number } = { wavelengthUm: 1.064, campaignZRefMm: 120 },
): MeasurementTrain {
  const prescriptionText = `SUR 1\n# ${commentText}\nCURV 0.02\nDISP 5.0\n`;
  const prescriptionSha = sha256Hex(enc(prescriptionText));

  const train: MeasurementTrain = {
    schemaVersion: '1',
    wavelengthUm: anchor.wavelengthUm,
    campaignZRefMm: anchor.campaignZRefMm,
    optic: {
      kind: 'surface-stack',
      name: 'CoupledStack',
      surfaces: [
        { radiusMm: 50, thicknessAfterMm: 5, refractiveIndexAfter: 1.5, apertureRadiusMm: 12.5 },
        { radiusMm: -50, thicknessAfterMm: 0, refractiveIndexAfter: 1.0, apertureRadiusMm: 12.5 },
      ],
      prescription: {
        format: 'zmx',
        text: prescriptionText,
        sha256: prescriptionSha,
      },
    },
    sourceToEntryMm: 80,
    entryZmm: 20,
    uncertainty: {
      sourceToEntry: { kind: 'fixed' },
      entryZ: { kind: 'fixed' },
    },
    fingerprint: '',
  };
  train.fingerprint = measurementTrainFingerprint(train);
  return train;
}

/**
 * A campaign fit and, below it, an uncertainty ensemble for the paths that
 * never reach the measurement archive: the size limit and the campaign mode
 * are decided without reading a recovery record at all.
 *
 * Neither is an archive the software could have written - the ensemble's moment
 * columns are empty and both digests are placeholders - so wherever a stored
 * recovery is read (stage 5b: recalculated), a real run supplies the record.
 */
function createCampaignFitFixture(): CausticCampaignFit {
  const makeAxis = (axis: 'x' | 'y'): import('../../packages/caustic/src/contracts.ts').CausticAxisFit => ({
    axis,
    a: 0.0001,
    b: 0.001,
    c: 0.04,
    w0Mm: 0.25,
    z0Mm: 140,
    zRMm: 184.5,
    thetaRad: 0.001355,
    m2: 1.0,
    m2CanonicalizedNominal: false,
    scaling: { zcMm: 140, zsMm: 184.5 },
    kappaR: 1.0,
    rank: 3,
    lackOfFit: null,
    gates: {
      nGroups: 8,
      nNear: 4,
      nFar: 4,
      nBefore: 4,
      nAfter: 4,
      rankOk: true,
      conditionOk: true,
      physicalOk: true,
      lofOk: true,
      planesOk: true,
    },
    fitStatus: 'ready',
    reasons: [],
  });

  return {
    schemaVersion: '1',
    x: makeAxis('x'),
    y: makeAxis('y'),
    xyDiagnostic: null,
    sigmaAtRef: { x: [0.04, 0, 0], y: [0.04, 0, 0] },
    includedGroupIds: ['g1', 'g2'],
    excludedGroups: [],
    campaignPlaneStatus: 'usable',
    source: 'intrinsic',
    wavelengthUm: 1.064,
    zRefMm: 120,
    campaignFingerprint: 'camp-fp-0000000000000000000000000000000000000000000000000000000000000001',
    fingerprint: 'fit-fp-00000000000000000000000000000000000000000000000000000000000000001',
    warnings: [],
  };
}

/** The uncertainty ensemble of that same fixture archive; see above. */
function createEnsembleFixture(): MeasuredSourceEnsemble {
  return {
    schemaVersion: '2',
    digest: 'ens-digest-0000000000000000000000000000000000000000000000000000000000001',
    calibrationDigest: 'cal-digest-000000000000000000000000000000000000000000000000000000000001',
    nDraws: 128,
    validCount: 128,
    boundaryCountX: 0,
    boundaryCountY: 0,
    invalidCount: 0,
    tuples: {
      count: 128,
      encoding: 'f64le-base64',
      w0xMm: '',
      w0yMm: '',
      z0xMm: '',
      z0yMm: '',
      m2x: '',
      m2y: '',
      wavelengthUm: '',
      zScale: '',
      zOffsetMm: '',
      flags: '',
    },
    intervals: {
      w0x: { q16: 0.245, q84: 0.255, q025: 0.24, q975: 0.26, oneSided: false, rankError: 0 },
      w0y: { q16: 0.245, q84: 0.255, q025: 0.24, q975: 0.26, oneSided: false, rankError: 0 },
      z0x: { q16: 139, q84: 141, q025: 138, q975: 142, oneSided: false, rankError: 0 },
      z0y: { q16: 139, q84: 141, q025: 138, q975: 142, oneSided: false, rankError: 0 },
      m2x: { q16: 0.99, q84: 1.01, q025: 0.98, q975: 1.02, oneSided: false, rankError: 0 },
      m2y: { q16: 0.99, q84: 1.01, q025: 0.98, q975: 1.02, oneSided: false, rankError: 0 },
    },
    uncertaintyStatus: 'complete',
    reasons: [],
    sources: { quantified: ['measurement'], unquantified: [] },
    prng: { name: 'mulberry32-v1', seed: 12345 },
  };
}

// ----------------------------------------------------------------------------
// Records out of the package's own runs
//
// Every stored record the interpretation reads is recalculated from the
// measurement archive it is anchored to (stage 5b), so no hand-written record
// - a stated conditioning, a stated model verdict, placeholder digests - can be
// the one a source or an offer is read off. Every record below is a real run of
// the shipped campaign through `tests/unit/recovery-section-fixture.ts`: the
// back-calculation, the ensemble run with the production gates, the recorded
// verdicts and the factory's beam where it released one. Only the train, the
// sampling declaration and the axes declaration are chosen here, and the
// verdict a test needs (released, blocked) is checked as its premise.
// ----------------------------------------------------------------------------

/** The archived campaign every record below is anchored to. */
const ARCHIVED_CAMPAIGN = recoveryEvidenceSample().campaign;

type RealRecord = {
  archive: MeasuredSourceProjectSection;
  train: MeasurementTrain;
  section: SourceRecoveryProjectSection;
  sample: RecoverySectionSample;
};

function realRecord(sample: RecoverySectionSample): RealRecord {
  // The same check the file path will run. A record that fails it here was
  // never a saved file, and the tests below would be asserting about a shape
  // the software cannot produce.
  const verified = validateSourceRecovery(sample.section, sample.measuredSource);
  assert.ok(verified.ok, verified.ok ? '' : `the record failed its own validator: ${verified.errors.join('; ')}`);
  return {
    archive: sample.measuredSource as MeasuredSourceProjectSection,
    train: sample.train,
    section: sample.section,
    sample,
  };
}

/**
 * One released recovery record for a train carrying `commentText`, anchored to
 * the archived measurement source and verified against it.
 */
function releasedRecoveryRecord(commentText: string): RealRecord & { beam: MomentBeam } {
  const train = createZmxTrainFixture(commentText, {
    wavelengthUm: ARCHIVED_CAMPAIGN.wavelengthUm,
    campaignZRefMm: ARCHIVED_CAMPAIGN.zRefMm,
  });
  const sample = recoverySectionSample({ train });
  assert.ok(sample.beam !== null, `the source factory has to publish a beam: ${sample.factoryReasons.join(', ')}`);
  if (sample.beam === null) throw new Error('unreachable');
  assert.equal(sample.run.status, 'calculated');
  if (sample.run.status === 'calculated') {
    assert.equal(
      sample.run.eligibility.allowed,
      true,
      `a released run is the premise here: ${sample.run.eligibility.reasons.join(', ')}`,
    );
  }
  return { ...realRecord(sample), beam: sample.beam };
}

// ----------------------------------------------------------------------------
// B-T1 Tests: Roundtrip, Full Semantic Copy, and Discrepancy Gate
// ----------------------------------------------------------------------------

test('B-T1.1: writing and reading bundle with train.json including ZMX prescription text roundtrips exactly', async () => {
  // The file has to be one the software itself would have written: a stored
  // recovery is only activated after the section validator has held it against
  // the measurement archive it names, so a record whose identity names no
  // archive is not a saved file at all.
  const released = releasedRecoveryRecord('Nominal lens prescription');
  const trainEntry = createTrainBundleEntry(released.train);
  assert.equal(trainEntry.path, TRAIN_BUNDLE_PATH);
  assert.equal(trainEntry.role, 'train');

  const project: ModeForgeProject = {
    version: '0.1',
    beam: released.beam as ModeForgeProject['beam'],
    beamline: [],
    measuredSource: released.archive,
    sourceRecovery: released.section,
  };

  const bundle = writeCausticBundle([
    trainEntry,
    { path: 'project.json', data: enc(JSON.stringify(project)), role: 'project' },
  ]);

  const opened = await readCausticBundle(bundle.bytes);
  assert.equal(opened.manifest.version, '1');

  // "Exactly" is the claim of this test, so the stored member is compared byte
  // for byte against what was written - the prescription text included. A
  // presence check would pass on a train.json the archive re-encoded.
  const storedTrainBytes = opened.files.get(TRAIN_BUNDLE_PATH);
  assert.ok(storedTrainBytes !== undefined, 'the bundle has to carry the measurement train it was written with');
  assert.deepEqual(storedTrainBytes, trainEntry.data);
  assert.ok(
    new TextDecoder().decode(storedTrainBytes).includes('Nominal lens prescription'),
    'the prescription text has to survive the bundle unchanged',
  );
  assert.ok(opened.files.has('project.json'));

  const interpreted = interpretCausticBundle({
    opened,
    mode: 'beamline-source',
    parseProject: mockProjectParser,
  });

  assert.equal(interpreted.status, 'source-ready');
  if (interpreted.status === 'source-ready') {
    // Tolerance: exactly zero, and that is a claim. The source factory wrote
    // these doubles and the bundle carried them; JSON round-trips a double bit
    // for bit through its shortest representation, so a difference here would
    // be a different beam and never a rounding one.
    assert.equal(interpreted.beam.wavelengthUm, released.beam.wavelengthUm);
    assert.equal(interpreted.beam.d4SigmaDiameterXmm, released.beam.d4SigmaDiameterXmm);
    assert.equal(interpreted.beam.d4SigmaDiameterYmm, released.beam.d4SigmaDiameterYmm);
    assert.ok(
      released.beam.d4SigmaDiameterXmm > 0,
      'the back-calculation has to publish a real second-moment width',
    );
    assert.equal('beamline' in interpreted, false);
  }
});

test('B-T1.2: mutating a comment only in train.json preserves physics fingerprint and ZIP-SHA but is rejected as semantic conflict', async () => {
  const trainOriginal = createZmxTrainFixture('Original prescription note');
  const trainMutated = createZmxTrainFixture('Tampered comment text');

  // CRITICAL AUDIT PROOF:
  // The physical train fingerprint excludes prescription text comments by recipe design.
  // Both trains therefore produce the IDENTICAL physical fingerprint!
  assert.equal(
    trainMutated.fingerprint,
    trainOriginal.fingerprint,
    'Physical train fingerprint must remain unchanged by comment edits',
  );

  // Full canonical comparison detects the divergence
  const equivalence = verifyTrainBundleEquivalence(trainMutated, trainOriginal);
  assert.equal(equivalence.ok, false);
  assert.ok(equivalence.reasons.some((r) => r.includes('semantic conflict') || r.includes('prescription text')));

  // Package bundle with mutated train.json but original project.sourceRecovery.train
  const recoverySection: SourceRecoveryProjectSection = {
    schemaVersion: '1',
    train: trainOriginal,
    inputIdentity: {
      campaignFingerprint: 'camp-1',
      fitFingerprint: 'fit-1',
      measuredEnsembleDigest: 'ens-1',
      measuredCalibrationDigest: null,
      measuredGenerationRecipe: null,
    },
    model: {
      axes: 'lab-decoupled',
      status: 'compatible-assumption',
      reasons: [],
      evidence: {
        schemaVersion: '1',
        source: 'intrinsic',
        groups: [],
        nominalGroups: [],
        aggregationOptions: { calibration: ARCHIVE_CALIBRATION },
        evidenceDigest: 'ev-1',
      },
      evidenceDigest: 'ev-1',
    },
    sampling: {
      schemaVersion: '1',
      geometryDependence: 'independent',
      measurementIndependenceConfirmed: true,
    },
    recovered: null,
  };

  const project: ModeForgeProject = {
    version: '0.1',
    beam: {
      kind: 'moment',
      wavelengthUm: 1.064,
      d4SigmaDiameterXmm: 1.0,
      d4SigmaDiameterYmm: 1.0,
      waistPositionXmm: 0,
      waistPositionYmm: 0,
      m2x: 1.0,
      m2y: 1.0,
    },
    beamline: [],
  };
  (project as any).sourceRecovery = recoverySection;

  // The bundle carries the MUTATED train in train.json with a valid updated ZIP CRC/SHA
  const bundle = writeCausticBundle([
    createTrainBundleEntry(trainMutated),
    { path: 'project.json', data: enc(JSON.stringify(project)), role: 'project' },
  ]);

  const opened = await readCausticBundle(bundle.bytes);
  const interpreted = interpretCausticBundle({
    opened,
    mode: 'beamline-source',
    parseProject: mockProjectParser,
  });

  // Rejection is mandatory: semantic divergence between the two copies cannot be accepted
  assert.equal(interpreted.status, 'refused');
  assert.ok(
    interpreted.reasons.some((r) => r.includes('semantic conflict') || r.includes('inconsistent') || r.includes('prescription')),
  );
});

test('B-T1.3: missing train.json when project.json carries sourceRecovery is refused atomically', async () => {
  const train = createZmxTrainFixture();
  const project: ModeForgeProject = {
    version: '0.1',
    beam: {
      kind: 'moment',
      wavelengthUm: 1.064,
      d4SigmaDiameterXmm: 1,
      d4SigmaDiameterYmm: 1,
      waistPositionXmm: 0,
      waistPositionYmm: 0,
      m2x: 1,
      m2y: 1,
    },
    beamline: [],
  };
  (project as any).sourceRecovery = {
    schemaVersion: '1',
    train,
    inputIdentity: {} as any,
    model: {} as any,
    sampling: {} as any,
    recovered: null,
  };

  // Bundle contains project.json with sourceRecovery, but NO train.json
  const bundle = writeCausticBundle([
    { path: 'project.json', data: enc(JSON.stringify(project)), role: 'project' },
  ]);

  const opened = await readCausticBundle(bundle.bytes);
  const interpreted = interpretCausticBundle({
    opened,
    mode: 'beamline-source',
    parseProject: mockProjectParser,
  });

  assert.equal(interpreted.status, 'refused');
  assert.ok(interpreted.reasons.some((r) => r.includes('missing train.json')));
});

// ----------------------------------------------------------------------------
// B-T2 Tests: Size Limits on train Role & Binary Attachment Handling
// ----------------------------------------------------------------------------

test('B-T2.1: train role in METADATA_ROLES triggers bundle-size-limit when exceeding maxMetadataBytes', async () => {
  const train = createZmxTrainFixture();
  const trainEntry = createTrainBundleEntry(train);
  const exactLength = trainEntry.data.length;

  const bundle = writeCausticBundle([trainEntry]);

  // Set the metadata byte limit strictly 1 byte below the actual train.json size
  const limitStrict = exactLength - 1;
  await assert.rejects(
    () => readCausticBundle(bundle.bytes, { maxMetadataBytes: limitStrict }),
    (err: unknown) => {
      assert.ok(err instanceof BundleError);
      assert.equal(err.code, 'bundle-size-limit');
      return true;
    },
    'A train.json exceeding maxMetadataBytes must trigger bundle-size-limit',
  );

  // Exact threshold passes
  const readBack = await readCausticBundle(bundle.bytes, { maxMetadataBytes: exactLength });
  assert.ok(readBack.files.has(TRAIN_BUNDLE_PATH));
});

test('B-T2.2: declared non-JSON binary attachment loads without JSON parse errors in both modes', async () => {
  // A noted train whose recovery was never calculated, anchored to the real
  // archive: the source mode reads the record (recalculates it) and offers the
  // measurement plane, so a refusal here could only come from the attachments.
  const noted = realRecord(recoverySectionSample());
  const train = noted.train;
  const fit = noted.sample.fit;
  const rawBinaryData = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0xff, 0x00]);

  const project: ModeForgeProject = {
    version: '0.1',
    beam: {
      kind: 'moment',
      wavelengthUm: 1.064,
      d4SigmaDiameterXmm: 1,
      d4SigmaDiameterYmm: 1,
      waistPositionXmm: 0,
      waistPositionYmm: 0,
      m2x: 1,
      m2y: 1,
    },
    beamline: [],
    measuredSource: noted.archive,
  };
  (project as any).sourceRecovery = { ...noted.sample.sectionWithoutBeam, recovered: null };

  const bundle = writeCausticBundle([
    createTrainBundleEntry(train),
    { path: 'project.json', data: enc(JSON.stringify(project)), role: 'project' },
    { path: 'fit.json', data: enc(JSON.stringify(fit)), role: 'fit' },
    { path: 'attachments/sensor-overlay.raw', data: rawBinaryData, role: 'source' },
    { path: 'thumbnails/beam-spot.png', data: rawBinaryData, role: 'thumbnail' },
  ]);

  const opened = await readCausticBundle(bundle.bytes);
  assert.ok(opened.files.has('attachments/sensor-overlay.raw'));

  // Beamline-source mode: unknown binary files are not parsed as JSON
  const interpretedSource = interpretCausticBundle({
    opened,
    mode: 'beamline-source',
    parseProject: mockProjectParser,
  });
  // Should not throw or fail on binary attachments
  assert.notEqual(interpretedSource.status, 'refused');

  // Caustic-tab mode: unknown binary files are not parsed as JSON
  const interpretedTab = interpretCausticBundle({
    opened,
    mode: 'caustic-tab',
    parseProject: mockProjectParser,
  });
  assert.equal(interpretedTab.status, 'campaign');
});

test('B-T2.3: corrupted known JSON file fails with appropriate error', async () => {
  const bundle = writeCausticBundle([
    { path: 'project.json', data: enc('{"broken": true, non-valid json'), role: 'project' },
  ]);
  const opened = await readCausticBundle(bundle.bytes);

  const interpreted = interpretCausticBundle({
    opened,
    mode: 'beamline-source',
    parseProject: mockProjectParser,
  });
  assert.equal(interpreted.status, 'refused');
  assert.ok(interpreted.reasons.some((r) => r.includes('not valid JSON')));
});

// ----------------------------------------------------------------------------
// B-T3 Tests: Beamline-Source Mode Returns No Beamline & Leaves Target Intact
// ----------------------------------------------------------------------------

test('B-T3: beamline-source mode yields source without beamline; target beamline components remain byte-identical', async () => {
  // The file has to be one the software itself would have written: a stored
  // recovery is only activated after the section validator has held it against
  // the measurement archive it names, so a record whose identity names no
  // archive is not a saved file at all.
  const released = releasedRecoveryRecord('Archived campaign prescription');

  // Archive project carries a completely different lens in its archived beamline
  const archivedProject: ModeForgeProject = {
    version: '0.1',
    beam: released.beam as ModeForgeProject['beam'],
    beamline: [
      {
        id: 'archived-measuring-lens-99',
        label: 'Measurement Diagnostic Lens',
        type: 'lens',
        positionMm: 150,
        focalLengthMm: 75,
      } as never,
    ],
    measuredSource: released.archive,
    sourceRecovery: released.section,
  };

  const bundle = writeCausticBundle([
    createTrainBundleEntry(released.train),
    { path: 'project.json', data: enc(JSON.stringify(archivedProject)), role: 'project' },
  ]);

  const opened = await readCausticBundle(bundle.bytes);
  const interpreted = interpretCausticBundle({
    opened,
    mode: 'beamline-source',
    parseProject: mockProjectParser,
  });

  assert.equal(interpreted.status, 'source-ready');
  // CRITICAL AUDIT ASSERTION: 'beamline' field is strictly omitted
  assert.equal('beamline' in interpreted, false);
  assert.equal(
    JSON.stringify(interpreted).includes('archived-measuring-lens-99'),
    false,
    'the archived measurement lens must not travel into the source mode result',
  );

  // Existing target project with two distinct components
  const targetProject: ModeForgeProject = {
    version: '0.1',
    beam: {
      kind: 'moment',
      wavelengthUm: 1.064,
      d4SigmaDiameterXmm: 0.8,
      d4SigmaDiameterYmm: 0.8,
      waistPositionXmm: 0,
      waistPositionYmm: 0,
      m2x: 1.0,
      m2y: 1.0,
    },
    beamline: [
      {
        id: 'target-telescope-lens-1',
        label: 'Front Collimator',
        type: 'lens',
        positionMm: 50,
        focalLengthMm: 100,
      } as never,
      {
        id: 'target-telescope-lens-2',
        label: 'Rear Focusing Optic',
        type: 'lens',
        positionMm: 250,
        focalLengthMm: 50,
      } as never,
    ],
  };

  const targetBeamlineSnapshot = canonicalJson(targetProject.beamline);
  const targetWidthBeforeMm = (targetProject.beam as MomentBeam).d4SigmaDiameterXmm;

  // Adopt source: only the beam is updated; target beamline is untouched
  if (interpreted.status === 'source-ready') {
    targetProject.beam = interpreted.beam as ModeForgeProject['beam'];
  }

  // Target beamline must remain 100% byte-identical
  assert.equal(
    canonicalJson(targetProject.beamline),
    targetBeamlineSnapshot,
    'Target beamline components must remain completely unchanged and not adopt the archived measurement lens',
  );
  assert.equal(targetProject.beamline.length, 2);
  assert.equal(targetProject.beamline[0].id, 'target-telescope-lens-1');
  assert.equal(targetProject.beamline[1].id, 'target-telescope-lens-2');

  // Active beam is successfully updated. Tolerance: exactly zero, and that is a
  // claim. The source factory wrote these doubles and the bundle carried them;
  // JSON round-trips a double bit for bit through its shortest representation,
  // so a difference here would be a different beam and never a rounding one.
  assert.equal((targetProject.beam as MomentBeam).d4SigmaDiameterXmm, released.beam.d4SigmaDiameterXmm);
  assert.equal((targetProject.beam as MomentBeam).m2x, released.beam.m2x);
  assert.notEqual(
    released.beam.d4SigmaDiameterXmm,
    targetWidthBeforeMm,
    'the adoption has to move the beam at all, or the assertions above are vacuous',
  );
});

// ----------------------------------------------------------------------------
// B-T4 Tests: R-04 Safety Gate & H-03 Coupling Rejection
// ----------------------------------------------------------------------------

test('B-T4.1: ok:true recovery with blocked-as-source returns measured-offer, never activating the recovered beam (R-04)', async () => {
  // A real condition block: the reference train with a 5 mm spread on the
  // source distance and on the focal length. The nominal back-calculation
  // succeeds (ok:true), the record's own ensemble run blocks the stage, and the
  // factory stored no beam.
  const blocked = realRecord(
    recoverySectionSample({
      train: {
        ...referenceTrainBody(ARCHIVED_CAMPAIGN),
        uncertainty: {
          sourceToEntry: { kind: 'normal', sigma: 5 },
          entryZ: { kind: 'fixed' },
          focalLength: { kind: 'normal', sigma: 5 },
        },
      },
    }),
  );
  const recovered = blocked.section.recovered;
  assert.ok(recovered !== null && recovered.status === 'calculated', 'the nominal back-calculation has to succeed');
  if (recovered === null || recovered.status !== 'calculated') return;
  assert.equal(recovered.uncertainty?.conditioning.stage, 'blocked-as-source');
  assert.equal(recovered.uncertainty?.conditioning.adoptableAsSource, false);
  assert.equal(recovered.beam, null, 'a blocked conditioning stores no beam');

  const project: ModeForgeProject = {
    version: '0.1',
    beam: {
      kind: 'moment',
      wavelengthUm: 1.064,
      d4SigmaDiameterXmm: 0.5,
      d4SigmaDiameterYmm: 0.5,
      waistPositionXmm: 20,
      waistPositionYmm: 20,
      m2x: 1.0,
      m2y: 1.0,
      provenance: {
        schemaVersion: '1',
        campaignFingerprint: 'camp-1',
        fitFingerprint: 'fit-1',
        zRefMm: 120,
        source: 'intrinsic',
        fitStatusX: 'ready',
        fitStatusY: 'ready',
        uncertaintyStatus: 'complete',
        m2CanonicalizedX: false,
        m2CanonicalizedY: false,
        createdAt: '2026-09-22T10:00:00Z',
      },
    },
    beamline: [],
    measuredSource: blocked.archive,
  };
  (project as any).sourceRecovery = blocked.section;

  const bundle = writeCausticBundle([
    createTrainBundleEntry(blocked.train),
    { path: 'project.json', data: enc(JSON.stringify(project)), role: 'project' },
  ]);

  const opened = await readCausticBundle(bundle.bytes);
  const interpreted = interpretCausticBundle({
    opened,
    mode: 'beamline-source',
    parseProject: mockProjectParser,
  });

  // R-04: The interpreter must NEVER activate the source on condition block!
  assert.notEqual(interpreted.status, 'source-ready');
  assert.equal(interpreted.status, 'measured-offer');

  if (interpreted.status === 'measured-offer') {
    // Offers measured-plane source with plane warnings
    assert.ok(interpreted.warnings.some((w) => (w.code as string) === CAUSTIC_SOURCE_AT_MEASUREMENT_PLANE));
    assert.ok(interpreted.warnings.some((w) => (w.code as string) === CAUSTIC_TRAIN_SOURCE_REFUSED));
    assert.ok(interpreted.reasons.includes('conditioning-blocked') || interpreted.reasons.includes('beam-unavailable'));
    assert.equal(interpreted.beam.kind, 'moment');
  }

  // Prior active beam in consumer project remains unchanged until explicit operator confirmation
  const activeBeamBefore = canonicalJson(project.beam);
  // Simulating an application consuming the bundle interpretation:
  if ((interpreted.status as string) === 'source-ready') {
    project.beam = (interpreted as any).beam;
  }
  assert.equal(
    canonicalJson(project.beam),
    activeBeamBefore,
    'Active beam must remain strictly unchanged when status is measured-offer',
  );
});

test('B-T4.2: H-03 model coupling block refuses source adoption completely without uncoupled replacement', async () => {
  // A real model block: the archived evidence under an unconfirmed axes
  // declaration, recalculated to `undetermined`. The shipped campaign carries
  // no coupling, so a real `coupled` verdict cannot be drawn from it; the
  // coupled status is written into the same record below and refused as a
  // verdict the evidence does not reproduce.
  const unconfirmed = realRecord(recoverySectionSample({ axes: 'unconfirmed' }));
  assert.equal(unconfirmed.section.model.status, 'undetermined');

  const interpret = async (recoverySection: SourceRecoveryProjectSection) => {
    const project: ModeForgeProject = {
      version: '0.1',
      beam: {
        kind: 'moment',
        wavelengthUm: 1.064,
        d4SigmaDiameterXmm: 0.5,
        d4SigmaDiameterYmm: 0.5,
        waistPositionXmm: 0,
        waistPositionYmm: 0,
        m2x: 1.0,
        m2y: 1.0,
      },
      beamline: [],
      measuredSource: unconfirmed.archive,
    };
    (project as any).sourceRecovery = recoverySection;

    const bundle = writeCausticBundle([
      createTrainBundleEntry(unconfirmed.train),
      { path: 'project.json', data: enc(JSON.stringify(project)), role: 'project' },
    ]);

    const opened = await readCausticBundle(bundle.bytes);
    return interpretCausticBundle({
      opened,
      mode: 'beamline-source',
      parseProject: mockProjectParser,
    });
  };

  // H-03 model block refuses: no uncoupled replacement source is offered
  const interpreted = await interpret(unconfirmed.section);
  assert.equal(interpreted.status, 'refused');
  assert.equal('beam' in interpreted, false);
  assert.ok(interpreted.reasons.includes(RECOVERY_REASON_COUPLING_EVIDENCE_UNAVAILABLE), interpreted.reasons.join(', '));

  // The coupled status, re-stamped, is no verdict of this evidence: refused as
  // such, and still no replacement source.
  const coupled = structuredClone(unconfirmed.section);
  coupled.model.status = 'coupled';
  coupled.model.reasons = [RECOVERY_REASON_COUPLED_SOURCE_UNSUPPORTED];
  restampRecovery(coupled);
  const forged = await interpret(coupled);
  assert.equal(forged.status, 'refused');
  assert.equal('beam' in forged, false);
  assert.deepEqual(forged.reasons.slice(0, 2), ['recovery-record-invalid', 'model-recovery-mismatch']);
});

test('B-T4.3: legacy bundle without train and recovery offers measured source with plane warning', async () => {
  const project: ModeForgeProject = {
    version: '0.1',
    beam: {
      kind: 'moment',
      wavelengthUm: 1.064,
      d4SigmaDiameterXmm: 0.4,
      d4SigmaDiameterYmm: 0.4,
      waistPositionXmm: 10,
      waistPositionYmm: 10,
      m2x: 1.05,
      m2y: 1.05,
    },
    beamline: [],
  };

  const bundle = writeCausticBundle([
    { path: 'project.json', data: enc(JSON.stringify(project)), role: 'project' },
  ]);

  const opened = await readCausticBundle(bundle.bytes);
  const interpreted = interpretCausticBundle({
    opened,
    mode: 'beamline-source',
    parseProject: mockProjectParser,
  });

  assert.equal(interpreted.status, 'measured-offer');
  if (interpreted.status === 'measured-offer') {
    assert.ok(interpreted.warnings.some((w) => (w.code as string) === CAUSTIC_SOURCE_AT_MEASUREMENT_PLANE));
    assert.equal(interpreted.beam.d4SigmaDiameterXmm, 0.4);
    assert.equal(interpreted.beam.m2x, 1.05);
  }
});

test('B-T4.4: caustic-tab mode restores campaign and isolates project errors cleanly', async () => {
  const train = createZmxTrainFixture();
  const fit = createCampaignFitFixture();
  const ensemble = createEnsembleFixture();

  // project.json contains broken project values (version != 0.1)
  const invalidProjectJson = JSON.stringify({ version: '999.0', beam: null, beamline: 'not-array' });

  const bundle = writeCausticBundle([
    createTrainBundleEntry(train),
    { path: 'fit.json', data: enc(JSON.stringify(fit)), role: 'fit' },
    { path: 'ensemble.json', data: enc(JSON.stringify(ensemble)), role: 'ensemble' },
    { path: 'project.json', data: enc(invalidProjectJson), role: 'project' },
  ]);

  const opened = await readCausticBundle(bundle.bytes);
  const interpreted = interpretCausticBundle({
    opened,
    mode: 'caustic-tab',
    parseProject: mockProjectParser,
  });

  // Campaign restoration succeeds
  assert.equal(interpreted.status, 'campaign');
  if (interpreted.status === 'campaign') {
    assert.equal(interpreted.campaignFit.wavelengthUm, 1.064);
    assert.equal(interpreted.ensemble?.digest, ensemble.digest);
    assert.equal(interpreted.train?.fingerprint, train.fingerprint);
    // Project is not restored due to validation failure
    assert.equal(interpreted.project, undefined);
    assert.ok(interpreted.warnings.some((w) => (w.code as string) === 'CAUSTIC_PROJECT_INVALID'));
  }
});

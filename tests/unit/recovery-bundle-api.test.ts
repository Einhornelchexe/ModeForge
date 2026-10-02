import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MEASURED_GENERATION_RECIPE_V2,
  RECOVERY_WARNING_CODES,
  beamWidthBasisMeaning,
  createTrainBundleEntry,
  interpretCausticBundle,
  measurementTrainRecoveryWarnings,
  oneOverE2RadiusToBasisValueMm,
  oneOverE2RadiusToFwhmDiameterMm,
  parseProjectJson,
  readCausticBundle,
  validateSourceRecovery,
  writeCausticBundle,
} from '../../packages/api/src/index.ts';
import type {
  BeamInput,
  MeasuredSourceProjectSection,
  MeasurementTrain,
  ModeForgeProject,
  ValidationResult,
} from '../../packages/api/src/index.ts';
import { sha256Hex } from '../../packages/core/src/sha256.ts';
import { measurementTrainFingerprint } from '../../packages/caustic/src/train.ts';
import type { MomentBeam, SourceRecoveryProjectSection } from '../../packages/caustic/src/recovery-contracts.ts';
import { recoveryEvidenceSample } from './recovery-evidence-fixture.ts';
import {
  recoverySectionSample,
  referenceTrainBody,
  restampRecovery,
  type RecoverySectionSample,
} from './recovery-section-fixture.ts';

// ============================================================================
// Stage 4 / lane I4a: the bundle interpretation and the recovery warnings on
// their way through the API (Plan v2, "Stufe 4", "Gespeicherte Datei im
// Strahlengang laden" and "N-02 im neuen Quellenweg").
//
// The interface may only import from packages/api, so these tests exercise the
// API surface itself: the re-exported interpretation (no second physical
// interpretation), the warning generator wired where a recovery result leaves
// the API, the .json project validator and the display decision that an FWHM
// of a moment source is gaussian-equivalent.
// ============================================================================

const enc = (text: string): Uint8Array => new TextEncoder().encode(text);

/**
 * The injected project parser of the interpretation tests.
 *
 * It hands the archive through unchanged, which is what the leak test needs:
 * the parsed project really carries the archived measurement lens with its
 * label, so the search for that lens in the result searches for something that
 * was demonstrably in the input. The real `parseProjectJson` is exercised
 * separately below.
 */
function echoProjectParser(json: unknown): ValidationResult<ModeForgeProject> {
  if (typeof json === 'string') {
    try {
      return { ok: true, value: JSON.parse(json) as ModeForgeProject, errors: [] };
    } catch {
      return { ok: false, errors: ['invalid json'] };
    }
  }
  if (typeof json !== 'object' || json === null) return { ok: false, errors: ['project must be an object'] };
  return { ok: true, value: json as ModeForgeProject, errors: [] };
}

/**
 * A measurement train whose prescription text carries a marker.
 *
 * `anchor` is a parameter because a train is only a train FOR a campaign: the
 * section validator compares both values against the archived fit. The default
 * serves the refusal tests, which never reach that comparison; the released
 * case passes the archive's own wavelength and reference plane.
 */
function createTrainFixture(
  commentText: string,
  anchor: { wavelengthUm: number; campaignZRefMm: number } = { wavelengthUm: 1.064, campaignZRefMm: 120 },
): MeasurementTrain {
  const prescriptionText = `SUR 1\n# ${commentText}\nCURV 0.02\nDISP 5.0\n`;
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
      prescription: { format: 'zmx', text: prescriptionText, sha256: sha256Hex(enc(prescriptionText)) },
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

const RECOVERED_BEAM: BeamInput = {
  kind: 'moment',
  wavelengthUm: 1.064,
  d4SigmaDiameterXmm: 2.0,
  d4SigmaDiameterYmm: 2.0,
  waistPositionXmm: 0,
  waistPositionYmm: 0,
  m2x: 1.0,
  m2y: 1.0,
};

/**
 * A recovery section for the one case that ends BEFORE a stored record is
 * read: a tampered train copy is decided ahead of the section check.
 *
 * Its identity fields name no measurement archive, so it describes a file the
 * software would never have written and it may not stand in where a record is
 * read at all; every such case below takes a record out of the package's own
 * runs (`tests/unit/recovery-section-fixture.ts`).
 */
function createRecoverySection(train: MeasurementTrain): unknown {
  const stage = 'footnote';
  const adoptable = true;
  return {
    schemaVersion: '1',
    train,
    inputIdentity: {
      campaignFingerprint: 'camp-1',
      fitFingerprint: 'fit-1',
      measuredEnsembleDigest: 'ens-1',
      measuredCalibrationDigest: 'cal-1',
      measuredGenerationRecipe: MEASURED_GENERATION_RECIPE_V2,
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
        aggregationOptions: {},
        evidenceDigest: 'ev-1',
      },
      evidenceDigest: 'ev-1',
    },
    sampling: { schemaVersion: '1', geometryDependence: 'independent', measurementIndependenceConfirmed: true },
    recovered: {
      status: 'calculated',
      calculationVersion: '2',
      recoveryDigest: 'rec-1',
      nominal: {
        trainFingerprint: train.fingerprint,
        conditioning: { stage, adoptableAsSource: adoptable, probeUsed: false, probeMm: 0.1 },
        aperture: { status: 'clear', declared: true },
        warnings: [],
      },
      uncertainty: {
        coordinateFrame: 'source',
        conditioning: { stage, adoptableAsSource: adoptable, probeUsed: false, probeMm: 0.1 },
      },
      beam: { ...RECOVERED_BEAM },
    },
  };
}

/**
 * The saved campaign. The single lens of its beamline is the marker the leak
 * test searches for: the archive must describe WHERE the measurement was taken,
 * never contribute that lens to the target beamline again.
 *
 * `overrides` carries the measurement archive a real record is anchored to -
 * without it the record cannot be recalculated and is refused by name - and,
 * for the released case, the beam its own back-calculation produced.
 */
function createArchivedProject(
  recoverySection: unknown,
  overrides: { beam?: BeamInput; measuredSource?: MeasuredSourceProjectSection } = {},
): ModeForgeProject {
  const project: ModeForgeProject = {
    version: '0.1',
    beam: overrides.beam ?? { ...RECOVERED_BEAM },
    beamline: [
      {
        id: 'archived-measuring-lens-99',
        label: 'Measurement Diagnostic Lens',
        type: 'lens',
        positionMm: 150,
        focalLengthMm: 75,
      } as never,
    ],
  };
  if (overrides.measuredSource !== undefined) project.measuredSource = overrides.measuredSource;
  (project as { sourceRecovery?: unknown }).sourceRecovery = recoverySection;
  return project;
}

// ----------------------------------------------------------------------------
// Records out of the package's own runs
//
// Every stored record this interpretation reads is recalculated from the
// measurement archive it is anchored to (stage 5b), so a hand-written record -
// a 2 mm width, a stated conditioning, a stated model verdict - is not a record
// the software could have written, and an offer or a source read off it would
// be read off nothing. Every record below is therefore a real run of the
// shipped campaign through `tests/unit/recovery-section-fixture.ts`: the
// back-calculation, the ensemble run with the production gates, the recorded
// verdicts and the factory's beam where it released one. Only the train, the
// sampling declaration and the axes declaration are chosen here, and a verdict
// the tests need (released, blocked, withheld) is checked as a premise.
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
  const train = createTrainFixture(commentText, {
    wavelengthUm: ARCHIVED_CAMPAIGN.wavelengthUm,
    campaignZRefMm: ARCHIVED_CAMPAIGN.zRefMm,
  });
  const sample = recoverySectionSample({ train });
  assert.ok(sample.beam !== null, `the source factory has to publish a beam: ${sample.factoryReasons.join(', ')}`);
  if (sample.beam === null) throw new Error('unreachable');
  assert.equal(sample.run.status, 'calculated');
  if (sample.run.status === 'calculated') {
    assert.equal(sample.run.eligibility.allowed, true, `a released run is the premise here: ${sample.run.eligibility.reasons.join(', ')}`);
  }
  return { ...realRecord(sample), beam: sample.beam };
}

/** The measured-plane uncertainty the recovered records below read their verdict from. */
function storedUncertaintyOf(record: RealRecord) {
  const recovered = record.section.recovered;
  if (recovered === null || recovered.status !== 'calculated' || recovered.uncertainty === null) {
    throw new Error('the record is expected to carry a calculated uncertainty');
  }
  return recovered.uncertainty;
}

/** Bundle a project around `record` and interpret it in source mode. */
async function interpretRecord(record: RealRecord, section: unknown = record.section) {
  const project = createArchivedProject(section, { measuredSource: record.archive });
  const bundle = writeCausticBundle([
    createTrainBundleEntry(record.train),
    { path: 'project.json', data: enc(JSON.stringify(project)), role: 'project' },
  ]);
  return interpretCausticBundle({
    opened: await readCausticBundle(bundle.bytes),
    mode: 'beamline-source',
    parseProject: echoProjectParser,
  });
}

// ----------------------------------------------------------------------------
// 1. The source mode carries no beamline and never the measurement lens
// ----------------------------------------------------------------------------

test('I4a.1: API bundle interpretation in source mode returns no beamline and no archived measurement lens', async () => {
  const released = releasedRecoveryRecord('Nominal prescription');
  const project = createArchivedProject(released.section, {
    beam: released.beam,
    measuredSource: released.archive,
  });

  const bundle = writeCausticBundle([
    createTrainBundleEntry(released.train),
    { path: 'project.json', data: enc(JSON.stringify(project)), role: 'project' },
  ]);
  const opened = await readCausticBundle(bundle.bytes);

  const interpreted = interpretCausticBundle({
    opened,
    mode: 'beamline-source',
    parseProject: echoProjectParser,
  });

  assert.equal(interpreted.status, 'source-ready');
  // Behaviour, not a flag: the result shape itself carries no beamline to
  // adopt, so a caller cannot copy the archived optics into its beamline.
  assert.equal('beamline' in interpreted, false);
  assert.equal('project' in interpreted, false);
  const serialized = JSON.stringify(interpreted);
  assert.equal(
    serialized.includes('archived-measuring-lens-99'),
    false,
    'the archived measurement lens must not travel into the source mode result',
  );
  assert.equal(serialized.includes('Measurement Diagnostic Lens'), false);
  if (interpreted.status === 'source-ready') {
    // Tolerance: exactly zero. The width the source factory published and the
    // width that came back out of the bundle are the same double, and JSON
    // round-trips a double bit for bit through its shortest representation, so
    // any difference here would be a different beam, never a rounding one.
    assert.equal(interpreted.beam.d4SigmaDiameterXmm, released.beam.d4SigmaDiameterXmm);
    assert.equal(interpreted.beam.d4SigmaDiameterYmm, released.beam.d4SigmaDiameterYmm);
    assert.ok(
      released.beam.d4SigmaDiameterXmm > 0,
      'the back-calculation has to publish a real second-moment width',
    );
    assert.equal(interpreted.beam.kind, 'moment');
  }
});

// ----------------------------------------------------------------------------
// 2. A blocked result never becomes a source
// ----------------------------------------------------------------------------

test('I4a.2: a blocked model refuses the source mode without offering an uncoupled replacement', async () => {
  // A real blocked model: the archived evidence under an unconfirmed axes
  // declaration, recalculated to `undetermined`. The shipped campaign carries
  // no coupling, so a real `coupled` verdict cannot be drawn from it; the
  // coupled status is instead written into the same record below, where it is
  // refused as a verdict the evidence does not reproduce.
  const blocked = realRecord(recoverySectionSample({ axes: 'unconfirmed' }));
  assert.equal(blocked.section.model.status, 'undetermined');
  assert.deepEqual(blocked.section.model.reasons, ['coupling-evidence-unavailable']);

  const interpreted = await interpretRecord(blocked);

  assert.equal(interpreted.status, 'refused');
  // A refusal means no beam at all: nothing a caller could adopt by accident.
  assert.equal('beam' in interpreted, false);
  assert.equal('beamline' in interpreted, false);
  if (interpreted.status === 'refused') {
    assert.deepEqual(interpreted.reasons, ['coupling-evidence-unavailable']);
  }
  // A model rejection is no conditioning block: the conditioning's refusal
  // code would name a cause that is not there.
  assert.ok(
    !interpreted.warnings.some((item) => (item.code as string) === 'CAUSTIC_TRAIN_SOURCE_REFUSED'),
    `a model block must not carry the conditioning code, got [${interpreted.warnings.map((item) => item.code).join(', ')}]`,
  );

  // The coupled status, re-stamped: the record does not reproduce, and it still
  // offers no uncoupled replacement and names no conditioning cause.
  const coupled = structuredClone(blocked.section);
  coupled.model.status = 'coupled';
  coupled.model.reasons = ['coupled-source-unsupported'];
  restampRecovery(coupled);
  const forged = await interpretRecord(blocked, coupled);
  assert.equal(forged.status, 'refused');
  assert.equal('beam' in forged, false);
  assert.equal('beamline' in forged, false);
  if (forged.status === 'refused') {
    assert.deepEqual(forged.reasons.slice(0, 2), ['recovery-record-invalid', 'model-recovery-mismatch']);
  }
  assert.ok(!forged.warnings.some((item) => (item.code as string) === 'CAUSTIC_TRAIN_SOURCE_REFUSED'));
});

test('I4a.2b: a conditioning block and a not-calculated recovery stay offers at the measurement plane', async () => {
  // A real conditioning block: the reference train with a 5 mm spread on the
  // source distance and on the focal length. The record's own run blocks the
  // stage, so the factory stored no beam.
  const blockedRecord = realRecord(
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
  assert.equal(storedUncertaintyOf(blockedRecord).conditioning.stage, 'blocked-as-source');
  assert.equal(blockedRecord.sample.beam, null);

  const blocked = await interpretRecord(blockedRecord);
  assert.equal(blocked.status, 'measured-offer');
  assert.equal('beamline' in blocked, false);
  if (blocked.status === 'measured-offer') {
    assert.ok(blocked.reasons.includes('conditioning-blocked'), blocked.reasons.join(', '));
  }
  assert.ok(blocked.warnings.some((item) => (item.code as string) === 'CAUSTIC_TRAIN_SOURCE_REFUSED'));
  assert.ok(blocked.warnings.some((item) => (item.code as string) === 'CAUSTIC_SOURCE_AT_MEASUREMENT_PLANE'));

  // A noted train whose recovery was never calculated is the same case: usable
  // as a diagnosis, never as an adopted source.
  const notedRecord = realRecord(recoverySectionSample());
  const notedSection = { ...structuredClone(notedRecord.sample.sectionWithoutBeam), recovered: null };
  const noted = await interpretRecord(notedRecord, notedSection);
  assert.equal(noted.status, 'measured-offer');
  assert.equal('beamline' in noted, false);
  // A recovery that was never calculated was never assessed either: it keeps
  // its reason key and carries no conditioning code.
  if (noted.status === 'measured-offer') {
    assert.ok(noted.reasons.includes('recovery-not-calculated'), noted.reasons.join(', '));
  }
  assert.ok(
    !noted.warnings.some((item) => (item.code as string) === 'CAUSTIC_TRAIN_SOURCE_REFUSED'),
    `a recovery that was never calculated must not carry the conditioning code, got [${noted.warnings.map((item) => item.code).join(', ')}]`,
  );
  assert.ok(noted.warnings.some((item) => (item.code as string) === 'CAUSTIC_SOURCE_AT_MEASUREMENT_PLANE'));
});

test('I4a.2c: a withheld adoption without a blocked stage never carries the conditioning-blocked key', async () => {
  // Stored records the way the software writes one when the adoption is
  // withheld without a blocked stage: `adoptableAsSource: false`, no beam, and
  // the record's own draw counts decide which cause - if any - may be named.
  const interpret = async (record: RealRecord) => {
    const uncertainty = storedUncertaintyOf(record);
    assert.notEqual(uncertainty.conditioning.stage, 'blocked-as-source');
    assert.equal(uncertainty.conditioning.adoptableAsSource, false);
    assert.equal(record.sample.beam, null);
    const interpreted = await interpretRecord(record);
    assert.notEqual(interpreted.status, 'source-ready');
    const reasons = interpreted.status === 'measured-offer' || interpreted.status === 'refused' ? interpreted.reasons : [];
    return { reasons, codes: interpreted.warnings.map((item) => item.code as string) };
  };

  // All draws retained: the verdict comes from a gate outside the conditioning
  // (a sampling declaration that leaves the dependence open). Nothing may name
  // a conditioning cause, and the refusal code stays away.
  const outerGateRecord = realRecord(
    recoverySectionSample({
      sampling: { schemaVersion: '1', geometryDependence: 'unspecified', measurementIndependenceConfirmed: true },
    }),
  );
  const outerCounts = storedUncertaintyOf(outerGateRecord).samplingErrors;
  assert.equal(outerCounts.validCount, outerCounts.nDraws);
  const outerGate = await interpret(outerGateRecord);
  assert.ok(!outerGate.reasons.includes('conditioning-blocked'), `reasons [${outerGate.reasons.join(', ')}]`);
  assert.ok(!outerGate.reasons.includes('conditioning-edges-unidentified'), `reasons [${outerGate.reasons.join(', ')}]`);
  assert.ok(outerGate.reasons.includes('beam-unavailable'), `reasons [${outerGate.reasons.join(', ')}]`);
  assert.ok(!outerGate.codes.includes('CAUSTIC_TRAIN_SOURCE_REFUSED'), `codes [${outerGate.codes.join(', ')}]`);

  // 14 of 256 draws lost to a measurement optic of 0.23 mm clear radius: the
  // record's own counts put the outer edges outside the survivors. That IS a
  // conditioning refusal, named by its own key.
  const rankRecord = realRecord(
    recoverySectionSample({
      train: {
        ...referenceTrainBody(ARCHIVED_CAMPAIGN),
        optic: { kind: 'thin-lens', focalLengthMm: 50, apertureRadiusMm: 0.23 },
      },
    }),
  );
  const rankCounts = storedUncertaintyOf(rankRecord).samplingErrors;
  assert.deepEqual([rankCounts.nDraws, rankCounts.validCount], [256, 242]);
  const rankCase = await interpret(rankRecord);
  assert.ok(!rankCase.reasons.includes('conditioning-blocked'), `reasons [${rankCase.reasons.join(', ')}]`);
  assert.ok(rankCase.reasons.includes('conditioning-edges-unidentified'), `reasons [${rankCase.reasons.join(', ')}]`);
  assert.ok(rankCase.codes.includes('CAUSTIC_TRAIN_SOURCE_REFUSED'), `codes [${rankCase.codes.join(', ')}]`);
});

// ----------------------------------------------------------------------------
// 3. Atomic refusal on a tampered copy
// ----------------------------------------------------------------------------

test('I4a.3: a tampered train copy is refused atomically and changes nothing', async () => {
  const archivedTrain = createTrainFixture('Original prescription note');
  const tamperedTrain = createTrainFixture('Tampered comment text');
  // Same physics, different archival record - exactly what a comment edit does.
  assert.equal(tamperedTrain.fingerprint, archivedTrain.fingerprint);

  const project = createArchivedProject(createRecoverySection(archivedTrain));
  const beamlineBefore = JSON.stringify(project.beamline);
  const beamBefore = JSON.stringify(project.beam);

  const bundle = writeCausticBundle([
    createTrainBundleEntry(tamperedTrain),
    { path: 'project.json', data: enc(JSON.stringify(project)), role: 'project' },
  ]);
  const opened = await readCausticBundle(bundle.bytes);

  const interpreted = interpretCausticBundle({ opened, mode: 'beamline-source', parseProject: echoProjectParser });

  assert.equal(interpreted.status, 'refused');
  assert.ok(interpreted.reasons.length > 0);
  assert.equal('beam' in interpreted, false);
  // The consumer project is untouched: the refusal is all-or-nothing.
  assert.equal(JSON.stringify(project.beamline), beamlineBefore);
  assert.equal(JSON.stringify(project.beam), beamBefore);
});

// ----------------------------------------------------------------------------
// 4. The seven warning codes leave the API as structured codes
// ----------------------------------------------------------------------------

test('I4a.4: recovery warnings reach the caller as structured codes of the seven-code list', () => {
  const conditioning = {
    stage: 'warning',
    adoptableAsSource: true,
    probeUsed: true,
    probeMm: 0.1,
  };
  const result = {
    ok: true,
    value: { conditioning, aperture: { status: 'risk' } },
    uncertainty: { conditioning },
    eligibility: { allowed: true, reasons: [] },
  } as unknown as Parameters<typeof measurementTrainRecoveryWarnings>[0];

  const warnings = measurementTrainRecoveryWarnings(result);
  const codes = warnings.map((item) => item.code as string);
  assert.ok(codes.includes('CAUSTIC_TRAIN_CONDITIONING'));
  assert.ok(codes.includes('CAUSTIC_TRAIN_APERTURE_RISK'));
  assert.ok(codes.includes('CAUSTIC_TRAIN_CONDITIONING_PROBE'));
  for (const code of codes) {
    assert.ok(
      (RECOVERY_WARNING_CODES as readonly string[]).includes(code),
      `warning code ${code} must be one of the seven structured codes`,
    );
  }
  const risk = warnings.find((item) => (item.code as string) === 'CAUSTIC_TRAIN_APERTURE_RISK');
  assert.ok(risk !== undefined);
  // Structured, not prose: the caller switches on the code and severity, and
  // reads no English sentence to decide anything.
  assert.equal(risk.severity, 'warning');

  // A refusal before any nominal statement names its structured reason in
  // `reasons`, not in a warning: no conditioning was assessed, so none is
  // invented (decision 2026-09-24, decision 2). The reason and the error stay
  // readable on the result itself.
  const failedResult = { ok: false, reasons: ['matrix-singular'], errors: ['x'] } as unknown as Parameters<typeof measurementTrainRecoveryWarnings>[0];
  const failed = measurementTrainRecoveryWarnings(failedResult);
  assert.deepEqual(failed.map((item) => item.code as string), []);
  assert.equal(failedResult.ok, false);
  if (!failedResult.ok) {
    assert.deepEqual(failedResult.reasons, ['matrix-singular']);
    assert.deepEqual(failedResult.errors, ['x']);
  }
});

// ----------------------------------------------------------------------------
// 5. N-02: the FWHM of a moment source is gaussian-equivalent
// ----------------------------------------------------------------------------

test('I4a.5: a moment source is flagged as gaussian-equivalent for FWHM and the number is unchanged', () => {
  const momentBeam: BeamInput = { ...RECOVERED_BEAM };
  const gaussianBeam: BeamInput = {
    kind: 'gaussian',
    wavelengthUm: 1.064,
    waistRadiusMm: 0.5,
    waistPositionMm: 0,
  };

  assert.equal(beamWidthBasisMeaning('fwhm_diameter', momentBeam), 'gaussian-equivalent');
  assert.equal(beamWidthBasisMeaning('fwhm_diameter', gaussianBeam), 'exact');
  assert.equal(beamWidthBasisMeaning('d4sigma_diameter', momentBeam), 'exact');
  assert.equal(beamWidthBasisMeaning('one_over_e2_radius', momentBeam), 'exact');

  // The display decision must not touch the arithmetic: the two API paths are
  // the same function, and the factor stays sqrt(2 ln 2) = 1.1774100225154747.
  assert.equal(oneOverE2RadiusToBasisValueMm(0.25, 'fwhm_diameter'), oneOverE2RadiusToFwhmDiameterMm(0.25));
  assert.equal(oneOverE2RadiusToBasisValueMm(0.25, 'one_over_e2_radius'), 0.25);
  assert.equal(oneOverE2RadiusToBasisValueMm(0.25, 'd4sigma_diameter'), 0.5);
  // Tolerance 1e-15: the exact product 0.25*sqrt(2*ln2) is a double within a few
  // ulp of 0.294352505628869 (one ulp at 0.29 is ~5.6e-17), so the bound admits
  // float rounding only - any change of the conversion factor breaks it.
  assert.ok(Math.abs(oneOverE2RadiusToFwhmDiameterMm(0.25) - 0.294352505628869) <= 1e-15);
});

// ----------------------------------------------------------------------------
// 6. The project validator also guards the .json path
// ----------------------------------------------------------------------------

test('I4a.6: the API project validator already refuses a recovered provenance without its section', () => {
  const incomplete = {
    version: '0.1',
    beam: {
      ...RECOVERED_BEAM,
      provenance: {
        schemaVersion: '2',
        plane: 'recovered',
        campaignFingerprint: 'camp-1',
        fitFingerprint: 'fit-1',
        ensembleDigest: 'ens-1',
        ensembleCalibrationDigest: 'cal-1',
        zRefMm: 0,
        trainFingerprint: 'train-1',
        recoveryDigest: 'rec-1',
      },
    },
    beamline: [],
  };
  const parsed = parseProjectJson(JSON.stringify(incomplete));
  assert.equal(parsed.ok, false);
  if (!parsed.ok) {
    assert.ok(parsed.errors.length > 0);
    for (const error of parsed.errors) assert.equal(typeof error, 'string');
  }
});

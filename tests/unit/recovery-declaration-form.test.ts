// Stage 5c, 5-E2 at the form and card level (lane O).
//
// The fresh back-calculation path starts from three statements of the
// operator: the axes declaration, the dependence of the additional geometry
// errors and the measurement-error confirmation. Each missing statement has to
// be visible on the card and has to reach the package contract ON ITS OWN - a
// transport that folds two of them together, drops one, or hard-codes the axes
// would let a card show "unconfirmed" while the gate computes "declared". The
// last test hands the transported declarations to the real contract
// preparation (through packages/api, the path main.ts uses), so removing the
// axes transport in `declarationsFromDraft` fails here.

import test from "node:test";
import assert from "node:assert/strict";
import { strings } from "../../apps/web/src/i18n.ts";
import {
  INITIAL_RECOVERY_DECLARATION_DRAFT,
  RECOVERY_DECLARATION_ACTS,
  applyRecoveryDeclarationEdit,
  declarationsFromDraft,
  declarationsOfSection,
  initialMeasurementTrainDraft,
  type RecoveryDeclarationDraft,
} from "../../apps/web/src/measurement-train-form.ts";
import {
  renderMeasurementTrainCard,
  renderRecoveryDeclarations,
  type MeasurementTrainResultViewmodel,
} from "../../apps/web/src/views/measurement-train.ts";
import {
  prepareRecoveryContract,
  type BuildRecoveryModelEvidenceInput,
  type FreshRecoveryDeclarations,
  type MeasuredSourceProjectSection,
} from "../../packages/api/src/index.ts";
import { recoverySectionSample } from "./recovery-section-fixture.ts";
import { ARCHIVE_CALIBRATION, recoveryEvidenceSample } from "./recovery-evidence-fixture.ts";

/** Every statement made: the one draft that is not missing anything. */
const DECLARED: RecoveryDeclarationDraft = {
  axesDecoupledDeclared: true,
  geometryDependence: "independent",
  measurementIndependenceConfirmed: true,
};

/** Each gap on its own: exactly one statement missing, the other two made. */
const SINGLE_GAPS: ReadonlyArray<{
  name: string;
  draft: RecoveryDeclarationDraft;
  field: keyof FreshRecoveryDeclarations;
  transported: FreshRecoveryDeclarations[keyof FreshRecoveryDeclarations];
}> = [
  {
    name: "axes unconfirmed",
    draft: { ...DECLARED, axesDecoupledDeclared: false },
    field: "axesDeclared",
    transported: "unconfirmed",
  },
  {
    name: "dependence unspecified",
    draft: { ...DECLARED, geometryDependence: "unspecified" },
    field: "geometryDependence",
    transported: "unspecified",
  },
  {
    name: "measurement-error confirmation off",
    draft: { ...DECLARED, measurementIndependenceConfirmed: false },
    field: "measurementIndependenceConfirmed",
    transported: false,
  },
];

function freshCardVm(declarations: RecoveryDeclarationDraft): MeasurementTrainResultViewmodel {
  return {
    measured: {
      x: { w0Mm: 0.0084, d4sigmaMm: 0.0168, z0Mm: 25.0, m2: 1.1 },
      y: { w0Mm: 0.0084, d4sigmaMm: 0.0168, z0Mm: 25.0, m2: 1.1 },
    },
    recovered: null,
    adopted: false,
    adoptableAsSource: false,
    stage: "blocked-as-source",
    declarations,
    contract: { origin: "fresh", archive: "none" },
  };
}

/** The `<input>` of a declaration control, by its action and (for a radio) its value. */
function control(html: string, act: string, value?: string): string {
  const tags = html.match(/<input[^>]*>/g) ?? [];
  const found = tags.filter(
    (tag) => tag.includes(`data-act="${act}"`) && (value === undefined || tag.includes(`value="${value}"`)),
  );
  assert.equal(found.length, 1, `exactly one control for ${act}${value === undefined ? "" : ` = ${value}`}`);
  return found[0];
}

function isChecked(tag: string): boolean {
  return /\schecked[\s>]/.test(tag);
}

test("5-E2 form: the complete draft is transported as declared", () => {
  assert.deepEqual(
    declarationsFromDraft(DECLARED),
    { axesDeclared: "lab-decoupled", geometryDependence: "independent", measurementIndependenceConfirmed: true },
    "a draft with every statement made must reach the contract with every statement made",
  );
});

test("5-E2 form: each missing declaration is transported on its own", () => {
  const complete = declarationsFromDraft(DECLARED);
  for (const gap of SINGLE_GAPS) {
    const out = declarationsFromDraft(gap.draft);
    assert.equal(out[gap.field], gap.transported, `${gap.name}: the gap must reach the contract as ${String(gap.transported)}`);
    const changed = (Object.keys(complete) as Array<keyof FreshRecoveryDeclarations>).filter(
      (key) => out[key] !== complete[key],
    );
    assert.deepEqual(changed, [gap.field], `${gap.name}: exactly this one declaration differs from the complete draft`);
  }
  // The untouched start value carries all three gaps at once, never a declaration.
  assert.deepEqual(
    declarationsFromDraft(INITIAL_RECOVERY_DECLARATION_DRAFT),
    { axesDeclared: "unconfirmed", geometryDependence: "unspecified", measurementIndependenceConfirmed: false },
    "the start value is unconfirmed in all three statements",
  );
});

test("5-E2 card: each missing declaration is represented on its own, in EN and DE", () => {
  for (const lang of ["en", "de"] as const) {
    const T = strings(lang);
    const render = (draft: RecoveryDeclarationDraft): string => renderRecoveryDeclarations(T, freshCardVm(draft));

    const complete = render(DECLARED);
    assert.ok(isChecked(control(complete, RECOVERY_DECLARATION_ACTS.axes)), `${lang}: declared axes are ticked`);
    assert.ok(isChecked(control(complete, RECOVERY_DECLARATION_ACTS.geometryDependence, "independent")), `${lang}: independence is selected`);
    assert.ok(isChecked(control(complete, RECOVERY_DECLARATION_ACTS.measurementIndependence)), `${lang}: the confirmation is ticked`);
    assert.equal(complete.includes(T.trainDeclAxesUnconfirmed), false, `${lang}: declared axes carry no unconfirmed note`);

    const [axesGap, dependenceGap, measurementGap] = SINGLE_GAPS;

    const noAxes = render(axesGap.draft);
    assert.equal(isChecked(control(noAxes, RECOVERY_DECLARATION_ACTS.axes)), false, `${lang}: the axes gap is an unticked box`);
    assert.ok(noAxes.includes(T.trainDeclAxesUnconfirmed), `${lang}: the axes gap is named as unconfirmed decoupling`);
    assert.ok(isChecked(control(noAxes, RECOVERY_DECLARATION_ACTS.geometryDependence, "independent")), `${lang}: the axes gap leaves the dependence alone`);
    assert.ok(isChecked(control(noAxes, RECOVERY_DECLARATION_ACTS.measurementIndependence)), `${lang}: the axes gap leaves the confirmation alone`);

    const noDependence = render(dependenceGap.draft);
    assert.ok(isChecked(control(noDependence, RECOVERY_DECLARATION_ACTS.geometryDependence, "unspecified")), `${lang}: the dependence gap selects 'unspecified'`);
    assert.equal(isChecked(control(noDependence, RECOVERY_DECLARATION_ACTS.geometryDependence, "independent")), false, `${lang}: the dependence gap does not also select independence`);
    assert.ok(isChecked(control(noDependence, RECOVERY_DECLARATION_ACTS.axes)), `${lang}: the dependence gap leaves the axes alone`);
    assert.ok(isChecked(control(noDependence, RECOVERY_DECLARATION_ACTS.measurementIndependence)), `${lang}: the dependence gap leaves the confirmation alone`);

    const noConfirmation = render(measurementGap.draft);
    assert.equal(isChecked(control(noConfirmation, RECOVERY_DECLARATION_ACTS.measurementIndependence)), false, `${lang}: the confirmation gap is an unticked box`);
    assert.ok(isChecked(control(noConfirmation, RECOVERY_DECLARATION_ACTS.axes)), `${lang}: the confirmation gap leaves the axes alone`);
    assert.ok(isChecked(control(noConfirmation, RECOVERY_DECLARATION_ACTS.geometryDependence, "independent")), `${lang}: the confirmation gap leaves the dependence alone`);
  }
});

test("5-E2 controls: each card control changes exactly its own declaration", () => {
  const html = renderMeasurementTrainCard(
    strings("en"),
    initialMeasurementTrainDraft(),
    freshCardVm({ ...INITIAL_RECOVERY_DECLARATION_DRAFT }),
  );
  const declarationBlock = html.slice(html.indexOf('data-role="recovery-declarations"'), html.indexOf("<!-- COMPARISON RESULTS -->"));
  const renderedActs = new Set([...declarationBlock.matchAll(/data-act="([^"]+)"/g)].map((match) => match[1]));
  assert.deepEqual(
    [...renderedActs].sort(),
    Object.values(RECOVERY_DECLARATION_ACTS).sort(),
    "the fresh block renders exactly the three declaration controls and nothing else",
  );

  const start = { ...INITIAL_RECOVERY_DECLARATION_DRAFT };
  const steps = [
    { act: RECOVERY_DECLARATION_ACTS.axes, control: { checked: true, value: "on" }, field: "axesDeclared", to: "lab-decoupled" },
    {
      act: RECOVERY_DECLARATION_ACTS.geometryDependence,
      control: { checked: true, value: "independent" },
      field: "geometryDependence",
      to: "independent",
    },
    {
      act: RECOVERY_DECLARATION_ACTS.measurementIndependence,
      control: { checked: true, value: "on" },
      field: "measurementIndependenceConfirmed",
      to: true,
    },
  ] as const;
  for (const step of steps) {
    const edit = applyRecoveryDeclarationEdit(start, step.act, step.control);
    assert.equal(edit.kind, "changed", `${step.act}: a committed control changes the draft`);
    if (edit.kind !== "changed") continue;
    const before = declarationsFromDraft(start);
    const after = declarationsFromDraft(edit.draft);
    const changed = (Object.keys(before) as Array<keyof FreshRecoveryDeclarations>).filter((key) => after[key] !== before[key]);
    assert.deepEqual(changed, [step.field], `${step.act}: only ${step.field} moves`);
    assert.equal(after[step.field], step.to, `${step.act}: ${step.field} arrives as stated`);
  }
  assert.deepEqual(start, INITIAL_RECOVERY_DECLARATION_DRAFT, "an edit returns a new draft and leaves the old one alone");

  // Taking a statement back is transported just as individually.
  const unticked = applyRecoveryDeclarationEdit(DECLARED, RECOVERY_DECLARATION_ACTS.axes, { checked: false, value: "on" });
  assert.ok(unticked.kind === "changed", "unticking the axes box changes the draft");
  assert.equal(declarationsFromDraft(unticked.draft).axesDeclared, "unconfirmed", "an unticked box is unconfirmed again");
  assert.equal(declarationsFromDraft(unticked.draft).geometryDependence, "independent", "and nothing else moves");
});

test("5c: a fresh contract never offers or accepts joint-normal", () => {
  const T = strings("en");
  const block = renderRecoveryDeclarations(T, freshCardVm({ ...INITIAL_RECOVERY_DECLARATION_DRAFT }));
  const radios = (block.match(/<input[^>]*type="radio"[^>]*>/g) ?? []).map((tag) => /value="([^"]+)"/.exec(tag)?.[1]);
  assert.deepEqual(radios, ["independent", "unspecified"], "the fresh choice has exactly the two plan options");
  assert.equal(block.includes("joint-normal"), false, "the fresh block never mentions a joint-normal choice");
  assert.equal(block.includes(T.trainDeclGeometryJointNormalArchived), false, "the archived matrix label is archive-only");

  const forged = applyRecoveryDeclarationEdit(DECLARED, RECOVERY_DECLARATION_ACTS.geometryDependence, {
    checked: true,
    value: "joint-normal",
  });
  assert.equal(forged.kind, "ignored", "a forged joint-normal value never enters the fresh draft");
  const released = applyRecoveryDeclarationEdit(DECLARED, RECOVERY_DECLARATION_ACTS.geometryDependence, {
    checked: false,
    value: "unspecified",
  });
  assert.equal(released.kind, "ignored", "only the radio that becomes checked commits a value");
  for (const act of ["caustic-train-focal-length", "caustic-train-review-confirm", "caustic-train-declare-again"]) {
    assert.equal(
      applyRecoveryDeclarationEdit(DECLARED, act, { checked: false, value: "" }).kind,
      "ignored",
      `${act} is no declaration control and never edits a declaration`,
    );
  }
  assert.equal(
    applyRecoveryDeclarationEdit(DECLARED, RECOVERY_DECLARATION_ACTS.axes, { checked: true, value: "on" }).kind,
    "ignored",
    "a change that changes nothing is ignored",
  );
});

// ---------------------------------------------------------------------------
// The package contract, reached through packages/api the way main.ts reaches it.
// ---------------------------------------------------------------------------

const sample = recoverySectionSample();
// The fixture types the archive loosely (`schemaVersion: string`); its content is the real section-"1" archive.
const measuredSource = sample.measuredSource as MeasuredSourceProjectSection;

function freshEvidence(): BuildRecoveryModelEvidenceInput {
  const { campaign, nominalGroups, frameGroups, ensemble } = recoveryEvidenceSample();
  return {
    fit: structuredClone(campaign),
    nominalGroups: structuredClone(nominalGroups),
    fitInput: {
      schemaVersion: "1",
      wavelengthUm: campaign.wavelengthUm,
      zRefMm: campaign.zRefMm,
      groups: structuredClone(frameGroups),
      source: campaign.source,
      fitWeighting: "ols",
      calibration: structuredClone(ARCHIVE_CALIBRATION),
      ensembleDraws: ensemble.nDraws,
    },
  };
}

test("5-E2 contract: every declaration reaches the prepared contract unchanged; an unconfirmed axis claims no compatible assumption", () => {
  const cases = [{ name: "every statement made", draft: DECLARED }, ...SINGLE_GAPS];
  for (const { name, draft } of cases) {
    const result = prepareRecoveryContract({
      measuredSource,
      train: sample.train,
      fresh: { evidence: freshEvidence(), declarations: declarationsFromDraft(draft) },
      mode: "prefer-archive",
    });
    assert.equal(result.ok, true, `${name}: the fresh contract must prepare`);
    if (!result.ok) continue;
    assert.equal(result.origin, "fresh", `${name}: without an archive the contract is fresh`);
    assert.equal(
      result.section.model.axes,
      draft.axesDecoupledDeclared ? "lab-decoupled" : "unconfirmed",
      `${name}: the axes statement reaches the model gate as made`,
    );
    assert.equal(result.section.sampling.geometryDependence, draft.geometryDependence, `${name}: the dependence reaches the sampling as made`);
    assert.equal(
      result.section.sampling.measurementIndependenceConfirmed,
      draft.measurementIndependenceConfirmed,
      `${name}: the confirmation reaches the sampling as made`,
    );
    if (draft.axesDecoupledDeclared) {
      assert.equal(result.section.model.status, "compatible-assumption", `${name}: declared axes on compatible evidence`);
    } else {
      assert.notEqual(result.section.model.status, "compatible-assumption", `${name}: unconfirmed axes must not claim the assumption`);
    }
    assert.equal(result.section.recovered, null, `${name}: a fresh contract carries no result yet`);

    // The card prints the package's own count, one line per plane.
    const block = renderRecoveryDeclarations(strings("en"), { ...freshCardVm(draft), repeats: result.repeats });
    assert.ok(result.repeats.length > 0, `${name}: the package reports its planes`);
    assert.equal(
      block.split('data-role="repeat-line"').length - 1,
      result.repeats.length,
      `${name}: one repeat line per reported plane`,
    );
    for (const report of result.repeats) {
      assert.ok(block.includes(`data-group-id="${report.groupId}"`), `${name}: plane ${report.groupId} is on the card`);
      assert.ok(
        block.includes(`: ${report.distinctCount} distinct usable observations; at least ${report.required} required.`),
        `${name}: plane ${report.groupId} carries the package's count`,
      );
    }
  }
});

test("5c archive: a prepared archive contract is shown with its own declarations, read-only", () => {
  const result = prepareRecoveryContract({
    measuredSource,
    train: sample.train,
    archivedSection: structuredClone(sample.section),
    // A contradicting fresh draft must not show: the archive wins.
    fresh: { evidence: freshEvidence(), declarations: declarationsFromDraft(INITIAL_RECOVERY_DECLARATION_DRAFT) },
    mode: "prefer-archive",
  });
  assert.equal(result.ok, true, "the valid archive must be reused");
  if (!result.ok) return;
  assert.equal(result.origin, "archive", "the archive wins over the fresh draft");
  const shown = declarationsOfSection(result.section);
  assert.deepEqual(
    shown,
    {
      axesDecoupledDeclared: sample.section.model.axes === "lab-decoupled",
      geometryDependence: sample.section.sampling.geometryDependence,
      measurementIndependenceConfirmed: sample.section.sampling.measurementIndependenceConfirmed,
    },
    "the card shows what the archive states, not what the fresh draft holds",
  );
  const T = strings("de");
  const block = renderRecoveryDeclarations(T, {
    ...freshCardVm(DECLARED),
    declarations: shown,
    contract: { origin: result.origin, archive: result.archive },
    repeats: result.repeats,
  });
  assert.ok(block.includes('data-mode="archive"'), "an archive contract renders read-only");
  assert.ok(block.includes(T.trainDeclArchivedTitle), "headed as archived declarations");
  for (const act of Object.values(RECOVERY_DECLARATION_ACTS)) {
    assert.equal(block.includes(`data-act="${act}"`), false, `the archived block offers no ${act}`);
  }
  assert.ok(block.includes('data-act="caustic-train-declare-again"'), "the explicit replacement is offered");
  assert.ok(block.includes(T.trainDeclDeclareAgain), "under its plan wording");
});

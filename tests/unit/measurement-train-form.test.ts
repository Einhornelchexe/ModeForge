import test from "node:test";
import assert from "node:assert/strict";
import {
  parseEntryZUncertainty,
  formatEntryZUncertaintyForDisplay,
  parseFocalLengthUncertainty,
  formatFocalLengthUncertaintyForDisplay,
  parseMeasurementTrainForm,
  initialMeasurementTrainDraft,
  INITIAL_RECOVERY_DECLARATION_DRAFT,
  declarationsFromDraft,
  declarationsOfSection,
  type RecoveryDeclarationDraft,
} from "../../apps/web/src/measurement-train-form.ts";

test("O-T1: DE entryZ 50 µm parses to API sigma 0.05 mm and formats back to 50 µm", () => {
  // Input from DE form field: "50" (in µm) with normal distribution.
  const parsed = parseEntryZUncertainty("normal", "50");
  // Proves the exact 1/1000 factor (50 µm = 0.05 mm) in the API object.
  assert.deepEqual(parsed, { kind: "normal", sigma: 0.05 });

  // Reverse display: 0.05 mm in the API must format back to exactly "50" in µm.
  const formatted = formatEntryZUncertaintyForDisplay(parsed);
  assert.equal(formatted.valueUm, "50");
  assert.equal(formatted.unit, "µm");
  assert.equal(formatted.kind, "normal");

  // Also verify German decimal comma input "50,0" produces identical 0.05 mm.
  const parsedComma = parseEntryZUncertainty("normal", "50,0");
  assert.deepEqual(parsedComma, { kind: "normal", sigma: 0.05 });
});

test("O-T1: focal length f = 25 mm with ±1% parses to exactly 0.25 mm", () => {
  // f = 25 mm, ±1% specified as percent.
  const parsed = parseFocalLengthUncertainty("normal", "1", true, 25);
  // 1% of 25 mm = 0.25 mm.
  assert.deepEqual(parsed, { kind: "normal", sigma: 0.25 });

  // Reverse display with asPercent=true yields "1" back.
  const formatted = formatFocalLengthUncertaintyForDisplay(parsed, 25, true);
  assert.equal(formatted.value, "1");
  assert.equal(formatted.isPercent, true);

  // If specified as absolute mm "0.25" without percent:
  const parsedAbs = parseFocalLengthUncertainty("normal", "0.25", false, 25);
  assert.deepEqual(parsedAbs, { kind: "normal", sigma: 0.25 });
});

test("O-T1: rectangular and triangular entryZ uncertainties convert µm to mm correctly", () => {
  // Rectangular (half-width) 50 µm -> 0.05 mm
  const rect = parseEntryZUncertainty("rectangular", "50");
  assert.deepEqual(rect, { kind: "rectangular", halfWidth: 0.05 });
  const rectFmt = formatEntryZUncertaintyForDisplay(rect);
  assert.equal(rectFmt.valueUm, "50");
  assert.equal(rectFmt.kind, "rectangular");

  // Triangular (half-width) 50 µm -> 0.05 mm
  const tri = parseEntryZUncertainty("triangular", "50");
  assert.deepEqual(tri, { kind: "triangular", halfWidth: 0.05 });
  const triFmt = formatEntryZUncertaintyForDisplay(tri);
  assert.equal(triFmt.valueUm, "50");
  assert.equal(triFmt.kind, "triangular");
});

test("O-T1: empty input, 'fixed', and 'unknown' are three distinct states", () => {
  // 1. Empty input must yield state "empty", never fixed or unknown.
  const emptyKind = parseEntryZUncertainty("", "50");
  assert.deepEqual(emptyKind, { state: "empty" });

  const emptyVal = parseEntryZUncertainty("normal", "");
  assert.deepEqual(emptyVal, { state: "empty" });

  // 2. Fixed yields { kind: "fixed" } without numeric uncertainty.
  const fixed = parseEntryZUncertainty("fixed", "");
  assert.deepEqual(fixed, { kind: "fixed" });

  // 3. Unknown yields { kind: "unknown" }.
  const unknown = parseEntryZUncertainty("unknown", "");
  assert.deepEqual(unknown, { kind: "unknown" });

  // Distinct identity assertions:
  assert.notDeepEqual(emptyKind, fixed);
  assert.notDeepEqual(emptyKind, unknown);
  assert.notDeepEqual(fixed, unknown);
});

test("O-T1: parseMeasurementTrainForm builds typed API object and rejects invalid inputs", () => {
  const draft = initialMeasurementTrainDraft();
  draft.entryZUncertaintyValueUm = "50"; // 50 µm
  draft.focalLengthMm = "25";
  draft.focalLengthUncertaintyValue = "1";
  draft.focalLengthUncertaintyIsPercent = true;

  const campaign = { wavelengthUm: 1.064, campaignZRefMm: 100 };
  const res = parseMeasurementTrainForm(draft, campaign);
  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.value.schemaVersion, "1");
    assert.equal(res.value.optic.kind, "thin-lens");
    assert.equal(res.value.uncertainty.entryZ.kind, "normal");
    if (res.value.uncertainty.entryZ.kind === "normal") {
      assert.equal(res.value.uncertainty.entryZ.sigma, 0.05);
    }
  }

  // Reject invalid distance L
  const badDraft = { ...draft, sourceToEntryMm: "-5" };
  const badRes = parseMeasurementTrainForm(badDraft, campaign);
  assert.equal(badRes.ok, false);
  if (!badRes.ok) {
    assert.ok(badRes.errors.sourceToEntryMm);
  }
});

// Stage 5c, lane O: the declarations of the fresh back-calculation path.

test("5c: the declaration draft starts unconfirmed and is transported as unconfirmed", () => {
  assert.deepEqual(
    { ...INITIAL_RECOVERY_DECLARATION_DRAFT },
    { axesDecoupledDeclared: false, geometryDependence: "unspecified", measurementIndependenceConfirmed: false },
    "plan 5c start values: axes unconfirmed, dependence unspecified, confirmation off",
  );
  assert.ok(Object.isFrozen(INITIAL_RECOVERY_DECLARATION_DRAFT), "the shared start value must not be editable in place");
  assert.deepEqual(
    declarationsFromDraft(INITIAL_RECOVERY_DECLARATION_DRAFT),
    { axesDeclared: "unconfirmed", geometryDependence: "unspecified", measurementIndependenceConfirmed: false },
    "an untouched draft must reach the contract as unconfirmed, never as a declaration",
  );
});

test("5c: explicit declarations are transported unchanged", () => {
  const declared: RecoveryDeclarationDraft = {
    axesDecoupledDeclared: true,
    geometryDependence: "independent",
    measurementIndependenceConfirmed: true,
  };
  const before = structuredClone(declared);
  assert.deepEqual(
    declarationsFromDraft(declared),
    { axesDeclared: "lab-decoupled", geometryDependence: "independent", measurementIndependenceConfirmed: true },
    "a ticked axes box is the lab-decoupled declaration; the other two values pass through as stated",
  );
  assert.deepEqual(declared, before, "the transport must not edit the draft it reads");

  // Every combination keeps each value where the operator put it.
  for (const axes of [false, true]) {
    for (const dependence of ["independent", "unspecified"] as const) {
      for (const confirmed of [false, true]) {
        const out = declarationsFromDraft({
          axesDecoupledDeclared: axes,
          geometryDependence: dependence,
          measurementIndependenceConfirmed: confirmed,
        });
        const label = `axes=${axes} dependence=${dependence} confirmed=${confirmed}`;
        assert.equal(out.axesDeclared, axes ? "lab-decoupled" : "unconfirmed", `axes transport for ${label}`);
        assert.equal(out.geometryDependence, dependence, `dependence transport for ${label}`);
        assert.equal(out.measurementIndependenceConfirmed, confirmed, `confirmation transport for ${label}`);
        assert.deepEqual(
          Object.keys(out).sort(),
          ["axesDeclared", "geometryDependence", "measurementIndependenceConfirmed"],
          `the contract gets exactly the three declarations for ${label}`,
        );
      }
    }
  }
});

test("5c: the declarations stay apart from the train draft", () => {
  const trainDraft = initialMeasurementTrainDraft();
  for (const key of ["axesDecoupledDeclared", "geometryDependence", "measurementIndependenceConfirmed"]) {
    assert.equal(key in trainDraft, false, `the train draft must not carry the declaration field ${key}`);
  }
  const campaign = { wavelengthUm: 1.064, campaignZRefMm: 100 };
  const parsed = parseMeasurementTrainForm(trainDraft, campaign);
  assert.equal(parsed.ok, true, "the default train draft must still parse");
  if (parsed.ok) {
    assert.equal("axesDeclared" in parsed.value, false, "a train input must not carry an axes declaration");
    assert.equal("sampling" in parsed.value, false, "a train input must not carry a sampling declaration");
  }
});

test("5c: an archived section is shown with the declarations it states, joint-normal included", () => {
  assert.deepEqual(
    declarationsOfSection({
      model: { axes: "lab-decoupled" },
      sampling: { geometryDependence: "joint-normal", measurementIndependenceConfirmed: true },
    }),
    { axesDecoupledDeclared: true, geometryDependence: "joint-normal", measurementIndependenceConfirmed: true },
    "an archived joint-normal matrix stays readable as what it is",
  );
  assert.deepEqual(
    declarationsOfSection({
      model: { axes: "unconfirmed" },
      sampling: { geometryDependence: "unspecified", measurementIndependenceConfirmed: false },
    }),
    { axesDecoupledDeclared: false, geometryDependence: "unspecified", measurementIndependenceConfirmed: false },
    "an archived unconfirmed record must not be shown as declared",
  );
});

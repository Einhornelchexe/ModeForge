import test from "node:test";
import assert from "node:assert/strict";
import { strings } from "../../apps/web/src/i18n.ts";
import { renderMeasurementTrainCard, type MeasurementTrainResultViewmodel } from "../../apps/web/src/views/measurement-train.ts";
import { INITIAL_RECOVERY_DECLARATION_DRAFT, initialMeasurementTrainDraft } from "../../apps/web/src/measurement-train-form.ts";
import type { RecoveryRepeatReport } from "../../packages/api/src/index.ts";

const repeats: RecoveryRepeatReport[] = [
  { groupId: "plane-a", zMm: 25, usableCount: 6, distinctCount: 5, required: 6 },
];

const vm: MeasurementTrainResultViewmodel = {
  measured: {
    x: { w0Mm: 0.0084, d4sigmaMm: 0.0168, z0Mm: 25, m2: 1.1 },
    y: { w0Mm: 0.0084, d4sigmaMm: 0.0168, z0Mm: 25, m2: 1.1 },
  },
  recovered: {
    x: { w0Mm: 1, d4sigmaMm: 2, z0Mm: 0, m2: 1.1 },
    y: { w0Mm: 1, d4sigmaMm: 2, z0Mm: 0, m2: 1.1 },
  },
  adopted: false,
  adoptableAsSource: true,
  stage: "warning",
  uncertaintyStatus: "review",
  reviewConfirmed: false,
  declarations: { ...INITIAL_RECOVERY_DECLARATION_DRAFT },
  contract: { origin: "fresh", archive: "none" },
  repeats,
  offerDeclareAgain: true,
};

const keys = [
  "trainDeclAxes",
  "trainDeclGeometry",
  "trainDeclMeasurementIndependence",
  "trainReviewConfirm",
  "trainAdoptSource",
  "trainAdoptMeasured",
  "trainDeclDeclareAgain",
  "trainRepeat",
  "trainOptic",
  "trainFocal",
  "trainAperture",
  "trainDistanceL",
  "trainEntryZ",
  "trainUncertaintyKind",
] as const;

for (const lang of ["en", "de"] as const) {
  test(`measurement-train info glyphs are local to their controls (${lang})`, () => {
    const T = strings(lang);
    const html = renderMeasurementTrainCard(T, initialMeasurementTrainDraft(), vm);

    for (const key of keys) {
      assert.equal(
        html.split(`data-info="${key}"`).length - 1,
        1,
        `${lang}: ${key} must appear exactly once`,
      );
    }

    const geometry = html.indexOf('data-role="geometry-dependence"');
    const geometryEnd = html.indexOf("</div>", geometry);
    const geometryInfo = html.indexOf('data-info="trainDeclGeometry"');
    assert.ok(geometryInfo > geometry && geometryInfo < geometryEnd, "geometry info belongs to its radiogroup");

    const review = html.indexOf('data-act="caustic-train-review-confirm"');
    const reviewInfo = html.indexOf('data-info="trainReviewConfirm"');
    const source = html.indexOf('data-act="caustic-train-adopt-source"');
    const measured = html.indexOf('data-act="caustic-train-adopt-measured"');
    const sourceInfo = html.indexOf('data-info="trainAdoptSource"');
    assert.ok(reviewInfo > review && reviewInfo < source, "review info sits between review and adoption controls");
    assert.ok(sourceInfo > source && sourceInfo < measured, "source info sits between adoption buttons");

    const focalLabel = html.indexOf(`${T.trainFocalLength} (mm)`);
    const focalInfo = html.indexOf('data-info="trainFocal"');
    assert.ok(focalInfo > focalLabel && focalInfo - focalLabel < 300, "focal info is adjacent to its label");

    const repeatInfo = html.indexOf('data-info="trainRepeat"');
    const firstRepeat = html.indexOf('data-role="repeat-line"');
    assert.ok(repeatInfo !== -1 && repeatInfo < firstRepeat, "repeat info precedes repeat lines");

    for (const label of html.match(/<label\b[^>]*>[\s\S]*?<\/label>/g) ?? []) {
      if (label.includes("<input")) assert.ok(!label.includes("data-info="), "input labels must not contain info glyphs");
    }
    assert.equal(html.includes("measurement-train-info-icons"), false, "glyphs are not collected in a separate icon row");
    for (const act of [
      "caustic-train-review-confirm",
      "caustic-train-adopt-source",
      "caustic-train-adopt-measured",
      "caustic-train-declare-again",
    ]) {
      assert.ok(html.includes(`data-act="${act}"`), `${act} remains present`);
    }
  });
}

import assert from "node:assert/strict";
import test from "node:test";
import { CAUSTIC_INFO_KEYS, strings } from "../../apps/web/src/i18n.ts";

const requiredKeys = [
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
  "reviewConfirm",
  "setupMode",
  "tableGroupInclude",
  "acceptDerivedZ",
] as const;

test("caustic and measurement-train info texts exist in English and German", () => {
  const en = strings("en").causticInfo;
  const de = strings("de").causticInfo;

  for (const key of requiredKeys) {
    assert.ok(CAUSTIC_INFO_KEYS.includes(key), `${key} is listed in CAUSTIC_INFO_KEYS`);
    assert.ok(en[key].trim().length > 0, `${key} has English text`);
    assert.ok(de[key].trim().length > 0, `${key} has German text`);
    assert.notEqual(en[key], de[key], `${key} differs between locales`);

    assert.doesNotMatch(de[key], /(?:^|\s)Sie\s|\sdu\s/, `${key} avoids informal/formal address`);
    // Standards wording ("I-S-O" and friends) is gated repo-wide by check:scope.
    for (const forbidden of ["Strahlqualitätsfaktor", "beam quality factor"]) {
      assert.ok(!en[key].includes(forbidden), `${key} English text excludes ${forbidden}`);
      assert.ok(!de[key].includes(forbidden), `${key} German text excludes ${forbidden}`);
    }
  }
});

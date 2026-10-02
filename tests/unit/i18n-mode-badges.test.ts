import assert from "node:assert/strict";
import test from "node:test";
import { strings } from "../../apps/web/src/i18n.ts";

test("mode badges and German ZMX labels use the expected wording", () => {
  assert.equal(strings("en").modeBadgeField, "FIELD JOB · SCALAR DFT");
  assert.equal(strings("de").modeBadgeField, "FELD-JOB · SKALARE DFT");
  assert.equal(strings("en").modeBadgeImage, "IMG · RAW RENDER");
  assert.equal(strings("de").modeBadgeImage, "BILD · ROH-DARSTELLUNG");
  assert.equal(strings("en").modeBadgeFast, "FAST MODE · PARAXIAL");
  assert.equal(strings("de").modeBadgeFast, "FAST MODE · PARAXIAL");
  assert.equal(strings("de").zmxTitle, "ZMX-SYSTEMDATEN (SEQUENZIELL)");
  assert.equal(strings("de").parseRx, "Systemdaten einlesen");
});

import assert from "node:assert/strict";
import test from "node:test";
import { strings } from "../../apps/web/src/i18n.ts";

test("field empty hint is localized", () => {
  const en = strings("en").fieldEmptyHint;
  const de = strings("de").fieldEmptyHint;

  assert.notEqual(en, "");
  assert.notEqual(de, "");
  assert.notEqual(en, de);
  assert.ok(de.includes("„Feld-Job starten“"));
  assert.doesNotMatch(de, /(?:^|\s)Sie\s|\sdu\s/);
  assert.ok(en.includes("“Run field job”"));
});

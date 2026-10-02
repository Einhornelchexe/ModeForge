import assert from "node:assert/strict";
import test from "node:test";
import { componentKindLabel } from "../../apps/web/src/views/beamline.ts";
import { strings } from "../../apps/web/src/i18n.ts";

test("component kind labels are localized", () => {
  const de = strings("de");
  assert.equal(componentKindLabel(de, "thick-lens"), "DICKE SPHÄR. LINSE");
  assert.equal(componentKindLabel(de, "free-space"), "FREISTRECKE");
  assert.equal(componentKindLabel(de, "slab"), "PLATTE / FENSTER");
  assert.equal(componentKindLabel(strings("en"), "thick-lens"), strings("en").kindThick);
});

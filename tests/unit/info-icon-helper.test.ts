import assert from "node:assert/strict";
import test from "node:test";
import { infoIcon as causticInfoIcon } from "../../apps/web/src/views/caustic.ts";
import { infoIcon as uiInfoIcon } from "../../apps/web/src/views/ui.ts";
import { strings } from "../../apps/web/src/i18n.ts";

test("infoIcon is shared and renders localized English and German markup", () => {
  assert.equal(causticInfoIcon, uiInfoIcon);

  for (const lang of ["en", "de"] as const) {
    const T = strings(lang);
    const key = "fit";
    const markup = uiInfoIcon(T, key);
    assert.ok(markup.includes('class="mf-info-glyph"'));
    assert.ok(markup.includes(`data-info="${key}"`));
    assert.ok(markup.includes('class="mf-info-panel"'));
    assert.ok(markup.includes(T.causticInfo[key]));
  }
});

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("empty result hint styles are readable and footnote styles remain", async () => {
  const css = await readFile(new URL("../../apps/web/src/base.css", import.meta.url), "utf8");

  for (const rule of [
    ".mf-empty-hint {",
    "color: #8b94a3;",
    ".mf-note {",
    ".mf-note-faint {",
  ]) {
    assert.ok(css.includes(rule), `Expected base.css to contain ${rule}`);
  }
});

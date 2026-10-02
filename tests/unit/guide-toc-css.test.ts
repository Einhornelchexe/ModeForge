import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("guide table of contents CSS is present and legal page styles remain", async () => {
  const css = await readFile(new URL("../../apps/web/src/legal.css", import.meta.url), "utf8");

  for (const selector of [
    ".lg-toc",
    ".lg-part",
    ".lg-sections h3",
    "scroll-margin-top",
    ".lg-page",
    ".lg-wrap",
    ".lg-nav",
    ".lg-brand",
    ".lg-footer",
  ]) {
    assert.ok(css.includes(selector), `Expected legal.css to contain ${selector}`);
  }
});

test("guide chapter sub-structure styles are present", async () => {
  const css = await readFile(new URL("../../apps/web/src/legal.css", import.meta.url), "utf8");

  for (const selector of [
    ".lg-body h4",
    ".lg-body ol",
    ".lg-body li + li",
    ".lg-body p",
    ".lg-body code",
  ]) {
    assert.ok(css.includes(selector), `Expected legal.css to contain ${selector}`);
  }

  assert.ok(css.includes(".lg-body h4 { margin: 18px 0 6px; font-size: 15px;"));
  assert.ok(css.includes(".lg-sections h3 {"));
  assert.ok(css.includes(".lg-toc {"));
});

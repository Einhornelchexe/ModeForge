import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { germanRedirectTarget, readStoredLanguage } from "../../apps/web/src/language-redirect.ts";

test("germanRedirectTarget redirects only explicit English-to-German choices and preserves hashes", () => {
  assert.equal(germanRedirectTarget("en", "de", "de/", ""), "de/");
  assert.equal(germanRedirectTarget("en", "de", "de/", "#physics"), "de/#physics");
  assert.equal(germanRedirectTarget("en", "de", "de/guide.html", "#x"), "de/guide.html#x");
  assert.equal(germanRedirectTarget("de", "de", "de/", "#physics"), null);
  assert.equal(germanRedirectTarget("en", "en", "de/", "#physics"), null);
  assert.equal(germanRedirectTarget("en", null, "de/", "#physics"), null);
  assert.equal(germanRedirectTarget("en", "DE", "de/", "#physics"), null);
  assert.equal(germanRedirectTarget("en", "junk", "de/", "#physics"), null);
});

test("readStoredLanguage handles unavailable, throwing, and available storage", () => {
  assert.equal(readStoredLanguage(undefined), null);
  assert.equal(readStoredLanguage({ getItem() { throw new Error("storage unavailable"); } }), null);

  let requestedKey: string | null = null;
  const storage = {
    getItem(key: string) {
      requestedKey = key;
      return "de";
    },
  };
  assert.equal(readStoredLanguage(storage), "de");
  assert.equal(requestedKey, "modeforge-lang");
});

const landingPath = "apps/web/src/landing.ts";
const guidePath = "apps/web/src/guide.ts";
const languageFiles = [landingPath, guidePath];

for (const path of languageFiles) {
  test(`${path} uses the shared redirect and changes language only from its language-link click handler`, () => {
    const source = readFileSync(path, "utf8");
    assert.ok(source.includes('import { germanRedirectTarget, readStoredLanguage } from "./language-redirect.ts"'), "must import germanRedirectTarget from the shared module");
    assert.ok(source.includes('addEventListener("click"'), "must register a click handler");
    const saveLangLines = source.split(/\r?\n/).filter((line) => line.includes("saveLang("));
    assert.ok(saveLangLines.length > 0, "must call saveLang from the language-link handler");
    assert.ok(saveLangLines.every((line) => line.includes("link.hreflang")), "saveLang calls must be on the link.hreflang line");
    assert.equal((source.match(/location\.replace\(/g) ?? []).length, 1, "must call location.replace exactly once");
    assert.ok(!source.includes("navigator.language"), "must not use navigator.language");
  });
}

test("landing language buttons do not have underlined text", () => {
  const css = readFileSync("apps/web/src/landing.css", "utf8");
  const block = css.match(/\.ld-lang-btn\s*\{([^}]*)\}/);
  assert.ok(block, "must define the .ld-lang-btn block");
  assert.match(block[1], /text-decoration\s*:\s*none\s*;/);
});

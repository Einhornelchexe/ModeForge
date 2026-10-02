import assert from "node:assert/strict";
import test from "node:test";
import { LANDING_STRINGS, landingLinks, renderLandingMarkup } from "../../apps/web/src/landing-content.ts";

for (const lang of ["en", "de"] as const) {
  test(`renders ${lang} landing content with localized links`, () => {
    const markup = renderLandingMarkup(lang);
    const links = landingLinks(lang);
    const strings = LANDING_STRINGS[lang];

    assert.ok(markup.includes(strings.heroTitle1));
    assert.ok(markup.includes(strings.heroTitle2));
    assert.ok(markup.includes(`href="${links.guide}"`));
    assert.ok(markup.includes(`href="${links.workbench}"`));
    assert.ok(markup.includes(`href="${links.otherLang}"`));
    assert.ok(!markup.includes("undefined"));
    assert.ok(!markup.includes("[object"));

    const visibleText = markup.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
    assert.ok(visibleText.length > 800, `visible text is only ${visibleText.length} characters`);

    const heading = `${strings.heroTitle1} <span style="color: #5CE1A0;">${strings.heroTitle2}</span>`;
    assert.ok(markup.includes(heading), "localized hero heading is present");
  });
}

test("localized feature lists match and render the CAUSTIC feature", () => {
  const deFeatures = LANDING_STRINGS.de.features;
  const enFeatures = LANDING_STRINGS.en.features;
  const deTags = deFeatures.map(({ tag }) => tag);
  const enTags = enFeatures.map(({ tag }) => tag);

  assert.equal(deFeatures.length, enFeatures.length);
  assert.deepEqual(deTags, enTags);
  const causticIndices = deTags.flatMap((tag, index) => tag === "CAUSTIC" ? [index] : []);
  assert.equal(causticIndices.length, 1);
  assert.equal(deTags[causticIndices[0] - 1], "FIT");

  for (const lang of ["de", "en"] as const) {
    const causticFeature = LANDING_STRINGS[lang].features.find(({ tag }) => tag === "CAUSTIC");
    assert.ok(causticFeature);
    assert.ok(renderLandingMarkup(lang).includes(causticFeature.title));
  }
});

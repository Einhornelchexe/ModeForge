import assert from "node:assert/strict";
import test from "node:test";
import { GUIDE_STRINGS, guideLinks, renderGuideMarkup } from "../../apps/web/src/guide-content.ts";

const sectionIds = [
  "in-60-seconds",
  "beamline",
  "optimizer",
  "import",
  "field-mode",
  "beam-fit",
  "analyzer",
  "caustic",
  "back-calculation",
  "limits",
  "project-files",
];

for (const lang of ["en", "de"] as const) {
  test(`guide markup is complete and indexable in ${lang}`, () => {
    const markup = renderGuideMarkup(lang);
    const strings = GUIDE_STRINGS[lang];
    const links = guideLinks(lang);

    assert.ok(markup.includes(`<h1>${strings.title}</h1>`));
    assert.equal((markup.match(/<h1\b/g) ?? []).length, 1);
    assert.equal((markup.match(/<h2 class="lg-part"/g) ?? []).length, 4);
    for (const part of strings.parts) {
      assert.ok(markup.includes(`<h2 class="lg-part" id="${part.id}">${part.title}</h2>`));
      for (const id of part.sectionIds) {
        const expectedTitles: Record<string, { en: string; de: string }> = {
          "in-60-seconds": { en: "In 60 seconds", de: "In 60 Sekunden" },
          beamline: { en: "Beamline (fast mode)", de: "Strahlengang (Fast Mode)" },
          optimizer: { en: "Optimizer", de: "Optimierer" },
          import: { en: "Import (ZMX & AGF)", de: "Import (ZMX & AGF)" },
          "beam-fit": { en: "Beam fit (M²)", de: "Strahl-Fit (M²)" },
          "field-mode": { en: "Field mode (diffraction)", de: "Feld-Modus (Beugung)" },
          analyzer: { en: "Analyzer", de: "Bildanalyse" },
          caustic: { en: "Caustic (measured source)", de: "Kaustik (Messquelle)" },
          "back-calculation": { en: "Back-calculation through a measurement train", de: "Rückrechnung durch eine Messstrecke" },
          limits: { en: "Limits — honestly", de: "Grenzen — ehrlich" },
          "project-files": { en: "Project files", de: "Projektdateien" },
        };
        const title = expectedTitles[id]?.[lang];
        assert.ok(title, `missing expected title for ${id}`);
        assert.ok(markup.includes(`<h3 id="${id}">${title}</h3>`), `missing section heading: ${id}`);
        assert.equal((markup.match(new RegExp(`id="${id}"`, "g")) ?? []).length, 1, `id count: ${id}`);
        assert.equal((markup.match(new RegExp(`href="#${id}"`, "g")) ?? []).length, 1, `href count: ${id}`);
      }
    }
    const designing = markup.slice(markup.indexOf('<h2 class="lg-part" id="designing"'), markup.indexOf('<h2 class="lg-part" id="measuring"'));
    const measuring = markup.slice(markup.indexOf('<h2 class="lg-part" id="measuring"'), markup.indexOf('<h2 class="lg-part" id="reference"'));
    assert.ok(designing.includes(`<h3 id="field-mode">${lang === "en" ? "Field mode (diffraction)" : "Feld-Modus (Beugung)"}</h3>`));
    assert.ok(measuring.includes(`<h3 id="beam-fit">${lang === "en" ? "Beam fit (M²)" : "Strahl-Fit (M²)"}</h3>`));
    assert.ok(markup.includes(`<nav class="lg-toc" aria-label="${lang === "de" ? "Inhalt" : "Contents"}">`));
    assert.ok(markup.includes(`href="${links.workbench}"`));
    assert.ok(markup.includes(`href="${links.otherLang}"`));
    const backCalculation = strings.sections.find((section) =>
      section.title === (lang === "de" ? "Rückrechnung durch eine Messstrecke" : "Back-calculation through a measurement train"),
    );
    assert.ok(backCalculation, "missing back-calculation section");
    assert.ok(backCalculation.body.includes(lang === "de" ? "sechs" : "six"), "missing six-plane/repeat requirement");
    assert.doesNotMatch(markup, /undefined|\[object/);

    const visibleText = markup.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
    assert.ok(visibleText.length > 3000, `visible text is only ${visibleText.length} characters`);
  });
}

test("English and German guides share section IDs and part structure", () => {
  const en = GUIDE_STRINGS.en;
  const de = GUIDE_STRINGS.de;
  assert.deepEqual(en.parts.map(({ id, sectionIds }) => ({ id, sectionIds })), de.parts.map(({ id, sectionIds }) => ({ id, sectionIds })));
  assert.deepEqual(en.sections.map((section) => section.title).length, sectionIds.length);
  assert.deepEqual(de.sections.map((section) => section.title).length, sectionIds.length);
  assert.deepEqual(en.parts.flatMap((part) => part.sectionIds), sectionIds);
  assert.deepEqual(de.parts.flatMap((part) => part.sectionIds), sectionIds);
});

test("caustic and back-calculation chapters are structured and preserve key guidance", () => {
  for (const lang of ["en", "de"] as const) {
    const strings = GUIDE_STRINGS[lang];
    const caustic = strings.sections.find((section) =>
      section.title === (lang === "de" ? "Kaustik (Messquelle)" : "Caustic (measured source)"),
    );
    const backCalculation = strings.sections.find((section) =>
      section.title === (lang === "de" ? "Rückrechnung durch eine Messstrecke" : "Back-calculation through a measurement train"),
    );
    assert.ok(caustic, `missing caustic section in ${lang}`);
    assert.ok(backCalculation, `missing back-calculation section in ${lang}`);

    for (const body of [caustic.body, backCalculation.body]) {
      assert.ok((body.match(/<h4>/g) ?? []).length >= 4);
      assert.ok(body.includes("<ol>"));
      assert.doesNotMatch(body, /<h4 |<h1|<h2|<h3|`|\$\{/);
      assert.doesNotMatch(body, /<p>(?:(?!<\/p>)[\s\S])*<(?:h4|ol|ul)\b/);
      assert.doesNotMatch(body, /\bISO\b|beam quality factor|Strahlqualitätsfaktor/);
    }
    assert.doesNotMatch(caustic.body, /(?:^|\s)Sie\s|\sdu\s/);
    assert.doesNotMatch(backCalculation.body, /(?:^|\s)Sie\s|\sdu\s/);
    assert.ok(caustic.body.includes("beam_z-12.5mm_rep01.tif"));
    assert.ok(caustic.body.includes("z_012p5"));
    assert.ok(caustic.body.includes(lang === "de" ? "z-Folge füllen" : "Fill z sequence"));
    assert.ok(caustic.body.includes(lang === "de" ? "Typische Messkamera übernehmen" : "Use typical measurement camera"));
    assert.ok(backCalculation.body.includes(lang === "de"
      ? "Ich erkläre das Quellenmodell entlang der Laborachsen für entkoppelt."
      : "I declare the source model to be decoupled along the laboratory axes."));
    assert.ok(backCalculation.body.includes(lang === "de"
      ? "Ich bestätige die Unabhängigkeit der zusätzlichen Geometriefehler vom Messfehler. Die gemeinsame z-Kalibrierung bleibt gekoppelt."
      : "I confirm that the additional geometry errors are independent of measurement error. The shared z calibration remains coupled."));
    assert.ok(backCalculation.body.includes(lang === "de"
      ? "Ich bestätige die angezeigten Annahmen und Grenzen für diese Quellenübernahme."
      : "I acknowledge the displayed assumptions and limitations for this source adoption."));
    assert.ok(backCalculation.body.includes(lang === "de" ? "sechs" : "six"));
  }
});

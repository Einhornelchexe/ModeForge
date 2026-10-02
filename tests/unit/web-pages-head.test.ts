import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const pages = [
  {
    name: "English start page",
    url: new URL("../../apps/web/index.html", import.meta.url),
    lang: "en",
    canonical: "https://modeforge.rholabs.de/",
    script: "/src/landing.ts",
    alternates: [
      { hreflang: "en", href: "https://modeforge.rholabs.de/" },
      { hreflang: "de", href: "https://modeforge.rholabs.de/de/" },
      { hreflang: "x-default", href: "https://modeforge.rholabs.de/" },
    ],
  },
  {
    name: "German start page",
    url: new URL("../../apps/web/de/index.html", import.meta.url),
    lang: "de",
    canonical: "https://modeforge.rholabs.de/de/",
    script: "/src/landing.ts",
    german: true,
    alternates: [
      { hreflang: "en", href: "https://modeforge.rholabs.de/" },
      { hreflang: "de", href: "https://modeforge.rholabs.de/de/" },
      { hreflang: "x-default", href: "https://modeforge.rholabs.de/" },
    ],
  },
  {
    name: "English guide",
    url: new URL("../../apps/web/guide.html", import.meta.url),
    lang: "en",
    canonical: "https://modeforge.rholabs.de/guide.html",
    script: "/src/guide.ts",
    alternates: [
      { hreflang: "en", href: "https://modeforge.rholabs.de/guide.html" },
      { hreflang: "de", href: "https://modeforge.rholabs.de/de/guide.html" },
      { hreflang: "x-default", href: "https://modeforge.rholabs.de/guide.html" },
    ],
  },
  {
    name: "German guide",
    url: new URL("../../apps/web/de/guide.html", import.meta.url),
    lang: "de",
    canonical: "https://modeforge.rholabs.de/de/guide.html",
    script: "/src/guide.ts",
    german: true,
    alternates: [
      { hreflang: "en", href: "https://modeforge.rholabs.de/guide.html" },
      { hreflang: "de", href: "https://modeforge.rholabs.de/de/guide.html" },
      { hreflang: "x-default", href: "https://modeforge.rholabs.de/guide.html" },
    ],
  },
];

function attribute(tag: string, name: string): string {
  const match = tag.match(new RegExp(`\\b${name}="([^"]*)"`));
  assert.ok(match, `Expected ${name} attribute in ${tag}`);
  return match[1];
}

test("localized web pages have correct SEO heads", async () => {
  const loadedPages = await Promise.all(
    pages.map(async (page) => ({ ...page, html: await readFile(page.url, "utf8") })),
  );

  for (const page of loadedPages) {
    const { html } = page;
    assert.match(html, new RegExp(`<html lang="${page.lang}"`), page.name);

    const canonicalTag = html.match(/<link\b[^>]*rel="canonical"[^>]*>/);
    assert.ok(canonicalTag, `${page.name} needs a canonical link`);
    assert.equal(attribute(canonicalTag[0], "href"), page.canonical);

    const alternateTags = [...html.matchAll(/<link\b[^>]*rel="alternate"[^>]*>/g)];
    assert.equal(alternateTags.length, 3, `${page.name} needs exactly three hreflang links`);
    const alternates = alternateTags
      .map(([tag]) => ({ hreflang: attribute(tag, "hreflang"), href: attribute(tag, "href") }))
      .sort((a, b) => a.hreflang.localeCompare(b.hreflang));
    assert.deepEqual(
      alternates,
      [...page.alternates].sort((a, b) => a.hreflang.localeCompare(b.hreflang)),
    );

    assert.match(html, /<meta name="robots" content="index, follow"\s*\/>/);
    assert.match(html, /<div id="app">\s*<\/div>/, `${page.name} app mount must be empty`);
    assert.match(
      html,
      new RegExp(`<script type="module" src="${page.script.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"></script>`),
      `${page.name} needs its module script`,
    );
    if (page.german) {
      assert.match(html, /<link rel="icon" href="\.\.\/favicon\.svg"/);
    }
    assert.doesNotMatch(html, /D4σ/);
  }

  const titles = loadedPages.map(({ html }) => {
    const match = html.match(/<title>([^<]+)<\/title>/);
    assert.ok(match, "Each page needs a title");
    return match[1];
  });
  assert.equal(new Set(titles).size, pages.length, "Page titles must be pairwise different");
});

test("landing, guide, and workbench pages have concise unique descriptions", async () => {
  const pageUrls = [
    new URL("../../apps/web/index.html", import.meta.url),
    new URL("../../apps/web/de/index.html", import.meta.url),
    new URL("../../apps/web/guide.html", import.meta.url),
    new URL("../../apps/web/de/guide.html", import.meta.url),
    new URL("../../apps/web/workbench.html", import.meta.url),
  ];
  const htmlPages = await Promise.all(pageUrls.map((url) => readFile(url, "utf8")));
  const descriptions = htmlPages.map((html) => {
    const matches = [...html.matchAll(/<meta\s+name="description"\s+content="([^"]*)"\s*\/>/g)];
    assert.equal(matches.length, 1, "Each page must have exactly one description meta tag");
    const content = matches[0][1];
    assert.ok(content.trim().length > 0, "Description content must not be empty");
    assert.ok(content.length <= 160, `Description is ${content.length} characters; maximum is 160`);
    return content;
  });

  assert.equal(new Set(descriptions).size, descriptions.length, "Descriptions must be pairwise different");
});

import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { checkSeoBuild } from "../../scripts/check-seo-build.mjs";

const origin = "https://modeforge.rholabs.de";
const pageSpecs = [
  { file: "index.html", lang: "en", url: "/", pair: "start", chars: 900, title: "English start" },
  { file: "de/index.html", lang: "de", url: "/de/", pair: "start", chars: 900, title: "Deutscher Start" },
  { file: "guide.html", lang: "en", url: "/guide.html", pair: "guide", chars: 900, title: "English guide" },
  { file: "de/guide.html", lang: "de", url: "/de/guide.html", pair: "guide", chars: 900, title: "Deutscher Guide" },
  { file: "workbench.html", lang: "en", url: "/workbench.html", pair: "workbench", chars: 550, title: "English workbench" },
] as const;

function pageAlternates(pair: string): string {
  return pair === "start"
    ? `<link rel="alternate" hreflang="en" href="${origin}/"><link rel="alternate" hreflang="de" href="${origin}/de/"><link rel="alternate" hreflang="x-default" href="${origin}/">`
    : pair === "guide"
      ? `<link rel="alternate" hreflang="en" href="${origin}/guide.html"><link rel="alternate" hreflang="de" href="${origin}/de/guide.html"><link rel="alternate" hreflang="x-default" href="${origin}/guide.html">`
      : "";
}

function makePage(spec: (typeof pageSpecs)[number]): string {
  const canonical = `${origin}${spec.url}`;
  const links = spec.pair === "start"
    ? `<a href="${spec.lang === "de" ? "/de/guide.html" : "/guide.html"}">Guide</a><a href="/workbench.html">Workbench</a>`
    : "";
  const jsonLd = spec.pair === "start"
    ? `<script type="application/ld+json">{"@context":"https://schema.org","@type":"SoftwareApplication","softwareVersion":"1.0","license":["MIT","CC0"]}</script>`
    : "";
  const locale = spec.pair === "workbench" ? "" : `<meta property="og:locale" content="${spec.lang === "de" ? "de_DE" : "en_US"}">`;
  return `<!doctype html><html lang="${spec.lang}"><head><title>${spec.title}</title><meta name="description" content="Description for ${spec.title}"><meta name="robots" content="index, follow">${locale}<link rel="stylesheet" href="/assets/site.css"><script src="/assets/site.js"></script><link rel="canonical" href="${canonical}">${pageAlternates(spec.pair)}${jsonLd}</head><body><div id="app"><h1>Page heading</h1>${"Visible SEO page text ".repeat(60)}${links}</div></body></html>`;
}

function writeSite(root: string): void {
  for (const page of pageSpecs) {
    const path = join(root, page.file);
    mkdirSync(join(path, ".."), { recursive: true });
    writeFileSync(path, makePage(page));
  }
  mkdirSync(join(root, "assets"), { recursive: true });
  writeFileSync(join(root, "assets/site.css"), "body { color: black; }");
  writeFileSync(join(root, "assets/site.js"), "void 0;");
  writeFileSync(join(root, "robots.txt"), `User-agent: *\nAllow: /\nSitemap: ${origin}/sitemap.xml\n`);
  const sitemapEntries = pageSpecs.map((page) => {
    const alternates = page.pair === "start"
      ? `<xhtml:link rel="alternate" hreflang="en" href="${origin}/"/><xhtml:link rel="alternate" hreflang="de" href="${origin}/de/"/><xhtml:link rel="alternate" hreflang="x-default" href="${origin}/"/>`
      : page.pair === "guide"
        ? `<xhtml:link rel="alternate" hreflang="en" href="${origin}/guide.html"/><xhtml:link rel="alternate" hreflang="de" href="${origin}/de/guide.html"/><xhtml:link rel="alternate" hreflang="x-default" href="${origin}/guide.html"/>`
        : "";
    return `<url><loc>${origin}${page.url}</loc>${alternates}</url>`;
  }).join("");
  writeFileSync(join(root, "sitemap.xml"), `<urlset>${sitemapEntries}</urlset>`);
  writeFileSync(join(root, ".nojekyll"), "");
  writeFileSync(join(root, "404.html"), "<!doctype html><html><head><meta name=\"robots\" content=\"noindex, follow\"></head><body><h1>Not found</h1></body></html>");
}

function withSite(run: (root: string) => void): void {
  const root = mkdtempSync(join(tmpdir(), "seo-build-"));
  try {
    writeSite(root);
    run(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function requireText(path: string): string {
  return readFileSync(path, "utf8");
}

function expectFailure(root: string, message: string): void {
  const result = checkSeoBuild(root);
  assert.equal(result.ok, false, "expected SEO validation to fail");
  assert.ok(result.failures.some((failure) => failure.includes(message)), result.failures.join("\n"));
}

test("accepts a healthy SEO site with metadata, structured data, alternates, and assets", () => {
  withSite((root) => {
    const result = checkSeoBuild(root);
    assert.equal(result.ok, true, result.failures.join("\n"));
    assert.equal(result.pages.length, 5);
  });
});

test("rejects a page with two h1 headings", () => {
  withSite((root) => {
    const path = join(root, "index.html");
    writeFileSync(path, requireText(path).replace("<h1>Page heading</h1>", "<h1>One</h1><h1>Two</h1>"));
    expectFailure(root, "index.html: expected exactly one <h1>");
  });
});

test("rejects duplicate page titles", () => {
  withSite((root) => {
    const path = join(root, "guide.html");
    writeFileSync(path, requireText(path).replace("English guide", "English start"));
    expectFailure(root, "guide.html: <title> must be different");
  });
});

test("rejects two title tags on one page", () => {
  withSite((root) => {
    const path = join(root, "index.html");
    writeFileSync(path, requireText(path).replace("</title>", "</title><title>Second title</title>"));
    expectFailure(root, "index.html: expected exactly one <title>, found 2");
  });
});

test("rejects a missing meta description", () => {
  withSite((root) => {
    const path = join(root, "index.html");
    writeFileSync(path, requireText(path).replace('<meta name="description" content="Description for English start">', ""));
    expectFailure(root, "index.html: expected exactly one meta description");
  });
});

test("rejects an empty meta description", () => {
  withSite((root) => {
    const path = join(root, "index.html");
    writeFileSync(path, requireText(path).replace('content="Description for English start"', 'content="  "'));
    expectFailure(root, "index.html: meta description must have non-empty content");
  });
});

test("rejects duplicate descriptions across pages", () => {
  withSite((root) => {
    const path = join(root, "guide.html");
    writeFileSync(path, requireText(path).replace("Description for English guide", "Description for English start"));
    expectFailure(root, "guide.html: meta description must be different from index.html");
  });
});

test("rejects nofollow in meta robots", () => {
  withSite((root) => {
    const path = join(root, "index.html");
    writeFileSync(path, requireText(path).replace("index, follow", "index, nofollow"));
    expectFailure(root, "index.html: robots meta must not contain nofollow");
  });
});

test("rejects noindex in meta robots", () => {
  withSite((root) => {
    const path = join(root, "index.html");
    writeFileSync(path, requireText(path).replace("index, follow", "noindex, follow"));
    expectFailure(root, "index.html: robots meta must allow indexing and must not contain noindex");
  });
});

test("rejects none in robots meta", () => {
  withSite((root) => {
    const path = join(root, "index.html");
    writeFileSync(path, requireText(path).replace("index, follow", "index, none, follow"));
    expectFailure(root, "index.html: robots meta must not contain none");
  });
});

test("rejects noindex in googlebot meta", () => {
  withSite((root) => {
    const path = join(root, "index.html");
    writeFileSync(path, requireText(path).replace("</head>", '<meta name="googlebot" content="noindex"> </head>'));
    expectFailure(root, "index.html: googlebot meta must not contain noindex");
  });
});

test("rejects wildcard disallow rules blocking page assets", () => {
  withSite((root) => {
    const path = join(root, "robots.txt");
    writeFileSync(path, `User-agent: *\nDisallow: /assets/\nSitemap: ${origin}/sitemap.xml\n`);
    expectFailure(root, "robots.txt: Disallow: /assets/ blocks page assets for User-agent: *");
  });
});

test("accepts an empty wildcard disallow and words containing none outside robots metadata", () => {
  withSite((root) => {
    const robotsPath = join(root, "robots.txt");
    writeFileSync(robotsPath, `User-agent: *\nDisallow:\nAllow: /\nSitemap: ${origin}/sitemap.xml\n`);
    const pagePath = join(root, "index.html");
    writeFileSync(pagePath, requireText(pagePath).replace("</div></body>", "<p>Nonetheless</p></div></body>"));
    const result = checkSeoBuild(root);
    assert.equal(result.ok, true, result.failures.join("\n"));
  });
});

test("rejects a wrong canonical", () => {
  withSite((root) => {
    const path = join(root, "index.html");
    writeFileSync(path, requireText(path).replace(`${origin}/\"`, `${origin}/wrong\"`));
    expectFailure(root, `index.html: expected exactly one canonical link to ${origin}/`);
  });
});

test("rejects a wrong page hreflang href", () => {
  withSite((root) => {
    const path = join(root, "index.html");
    writeFileSync(path, requireText(path).replace(`hreflang="de" href="${origin}/de/"`, `hreflang="de" href="${origin}/wrong/"`));
    expectFailure(root, `index.html: hreflang de must point to ${origin}/de/`);
  });
});

test("rejects a wrong html lang", () => {
  withSite((root) => {
    const path = join(root, "index.html");
    writeFileSync(path, requireText(path).replace('<html lang="en">', '<html lang="de">'));
    expectFailure(root, 'index.html: expected <html lang="en">');
  });
});

test("rejects too little visible text", () => {
  withSite((root) => {
    const path = join(root, "index.html");
    writeFileSync(path, requireText(path).replace("Visible SEO page text ".repeat(60), "Short text"));
    expectFailure(root, "index.html: #app has");
  });
});

test("rejects invalid start-page JSON-LD", () => {
  withSite((root) => {
    const path = join(root, "index.html");
    const json = '{"@context":"https://schema.org","@type":"SoftwareApplication","softwareVersion":"1.0","license":["MIT","CC0"]}';
    writeFileSync(path, requireText(path).replace(json, "not-json"));
    expectFailure(root, "index.html: JSON-LD script contains invalid JSON");
  });
});

test("rejects a missing og:locale", () => {
  withSite((root) => {
    const path = join(root, "index.html");
    writeFileSync(path, requireText(path).replace('<meta property="og:locale" content="en_US">', ""));
    expectFailure(root, "index.html: og:locale must be en_US");
  });
});

test("rejects a sitemap loc set that differs from canonical page URLs", () => {
  withSite((root) => {
    const path = join(root, "sitemap.xml");
    writeFileSync(path, requireText(path).replace(`<loc>${origin}/guide.html</loc>`, `<loc>${origin}/wrong.html</loc>`));
    expectFailure(root, "sitemap.xml: <loc> set must match the canonical URLs of the indexable pages");
  });
});

test("rejects sitemap alternates that differ from the matching HTML page", () => {
  withSite((root) => {
    const path = join(root, "sitemap.xml");
    writeFileSync(path, requireText(path).replace(`hreflang="de" href="${origin}/de/guide.html"`, `hreflang="de" href="${origin}/wrong-guide.html"`));
    expectFailure(root, `sitemap.xml: hreflang alternates for ${origin}/guide.html must match guide.html`);
  });
});

test("rejects a missing robots.txt", () => {
  withSite((root) => {
    rmSync(join(root, "robots.txt"));
    expectFailure(root, "robots.txt: file is missing");
  });
});

test("rejects robots.txt without the Sitemap directive", () => {
  withSite((root) => {
    const path = join(root, "robots.txt");
    writeFileSync(path, "User-agent: *\nAllow: /\n");
    expectFailure(root, `robots.txt: missing Sitemap: ${origin}/sitemap.xml line`);
  });
});

test("rejects a wildcard robots rule disallowing the whole site", () => {
  withSite((root) => {
    const path = join(root, "robots.txt");
    writeFileSync(path, `User-agent: *\nDisallow: /\nSitemap: ${origin}/sitemap.xml\n`);
    expectFailure(root, "robots.txt: Disallow: / blocks the whole site for User-agent: *");
  });
});

test("rejects a missing 404 page", () => {
  withSite((root) => {
    rmSync(join(root, "404.html"));
    expectFailure(root, "404.html: file is missing");
  });
});

test("does not accept body text mentioning noindex instead of a 404 robots meta", () => {
  withSite((root) => {
    writeFileSync(join(root, "404.html"), "<!doctype html><html><body><p>The word noindex is not a robots directive.</p></body></html>");
    expectFailure(root, "404.html: page must contain noindex");
  });
});

test("rejects a broken relative link", () => {
  withSite((root) => {
    const path = join(root, "index.html");
    writeFileSync(path, requireText(path).replace("</div></body>", '<a href="missing.html">Missing</a></div></body>'));
    expectFailure(root, "index.html: local reference missing.html does not map to an existing site file");
  });
});

test("rejects a broken parent-relative asset from a German page", () => {
  withSite((root) => {
    const path = join(root, "de/index.html");
    writeFileSync(path, requireText(path).replace('/assets/site.css', '../assets/missing.css'));
    expectFailure(root, "de/index.html: local asset ../assets/missing.css does not map to an existing site file");
  });
});

test("rejects a start page without a link to its guide", () => {
  withSite((root) => {
    const path = join(root, "index.html");
    writeFileSync(path, requireText(path).replace('<a href="/guide.html">Guide</a>', ""));
    expectFailure(root, "index.html: missing an internal <a href> to the guide (/guide.html)");
  });
});

test("rejects a missing asset referenced by the German start page", () => {
  withSite((root) => {
    const path = join(root, "de/index.html");
    writeFileSync(path, requireText(path).replace("/assets/site.css", "/assets/missing.css"));
    expectFailure(root, "de/index.html: local asset /assets/missing.css");
  });
});

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const sitemap = readFileSync(new URL("../../apps/web/public/sitemap.xml", import.meta.url), "utf8");
const robots = readFileSync(new URL("../../apps/web/public/robots.txt", import.meta.url), "utf8");
const notFound = readFileSync(new URL("../../apps/web/public/404.html", import.meta.url), "utf8");

test("public SEO files provide sitemap, crawler rules, and a static 404 page", () => {
  const locations = [...sitemap.matchAll(/<loc>(.*?)<\/loc>/g)].map((match) => match[1]);
  assert.deepEqual(locations, [
    "https://modeforge.rholabs.de/",
    "https://modeforge.rholabs.de/de/",
    "https://modeforge.rholabs.de/workbench.html",
    "https://modeforge.rholabs.de/guide.html",
    "https://modeforge.rholabs.de/de/guide.html",
  ]);
  assert.match(sitemap, /xmlns:xhtml=/);
  assert.equal([...sitemap.matchAll(/hreflang="x-default"/g)].length, 4);
  assert.equal([...sitemap.matchAll(/hreflang="de"/g)].length, 4);

  assert.ok(robots.includes("Allow: /"));
  assert.ok(robots.includes("Sitemap: https://modeforge.rholabs.de/sitemap.xml"));
  assert.doesNotThrow(
    () => readFileSync(new URL("../../apps/web/public/.nojekyll", import.meta.url), "utf8"),
    ".nojekyll exists",
  );

  assert.match(notFound, /noindex/);
  assert.doesNotMatch(notFound, /<script\b/i);
  for (const href of [
    "https://modeforge.rholabs.de/",
    "https://modeforge.rholabs.de/de/",
    "https://modeforge.rholabs.de/guide.html",
    "https://modeforge.rholabs.de/workbench.html",
  ]) {
    assert.ok(notFound.includes(`href="${href}"`), `404 page links to ${href}`);
  }
});

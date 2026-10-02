import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

function extractAppInnerHtml(source: string): string | undefined {
  const openingTag = '<div id="app">';
  const appStart = source.indexOf(openingTag);
  if (appStart === -1) return undefined;

  const contentStart = appStart + openingTag.length;
  const divTags = /<\/?div\b[^>]*>/gi;
  divTags.lastIndex = contentStart;
  let depth = 1;
  let match: RegExpExecArray | null;
  while ((match = divTags.exec(source)) !== null) {
    if (match[0].startsWith("</")) {
      depth -= 1;
      if (depth === 0) return source.slice(contentStart, match.index);
    } else {
      depth += 1;
    }
  }
  return undefined;
}

const html = readFileSync(new URL("../../apps/web/workbench.html", import.meta.url), "utf8");

test("workbench has an indexable static introduction", () => {
  const appContent = extractAppInnerHtml(html);
  assert.ok(appContent, "the app mount contains static content");

  const visibleText = appContent
    .replace(/<[^>]*>/g, " ")
    .replace(/&(?:amp|lt|gt|quot|#39);/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  assert.ok(visibleText.length > 600, "static visible text exceeds 600 characters");
  assert.match(appContent, /<h1>\s*ModeForge Workbench\s*<\/h1>/);

  for (const link of [
    '<a href="./">Overview</a>',
    '<a href="guide.html">Guide</a>',
    '<a href="de/">Deutsch</a>',
    '<a href="impressum.html">Legal notice</a>',
    '<a href="datenschutz.html">Privacy</a>',
  ]) {
    assert.ok(appContent.includes(link), `static intro includes ${link}`);
  }
  assert.match(appContent, /<noscript>\s*<p>The workbench needs JavaScript; the guide explains every tool\.<\/p>\s*<\/noscript>/);

  const head = html.match(/<head>([\s\S]*?)<\/head>/)?.[1];
  assert.ok(head, "document has a head section");
  assert.match(head, /<link rel="canonical" href="https:\/\/modeforge\.rholabs\.de\/workbench\.html"\s*\/>/);
  assert.match(head, /<meta name="robots" content="index, follow"\s*\/>/);
});

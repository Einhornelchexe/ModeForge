import { renderGuideMarkup } from "./src/guide-content.ts";
import { renderLandingMarkup } from "./src/landing-content.ts";

export type PrerenderPage = "landing" | "guide";
export type PrerenderLang = "en" | "de";

export function pageForFile(file: string): { page: PrerenderPage; lang: PrerenderLang } | null {
  const normalized = file.replaceAll("\\", "/");
  const parts = normalized.split("/");
  const basename = parts.at(-1);
  // Only the page's own directory decides the language (/de/index.html, /de/guide.html).
  const lang: PrerenderLang = parts.at(-2) === "de" ? "de" : "en";

  if (basename === "index.html") return { page: "landing", lang };
  if (basename === "guide.html") return { page: "guide", lang };
  return null;
}

const missingAppDivMessage = 'no empty <div id="app"></div> found.';

export function injectAppMarkup(html: string, markup: string): string {
  const appDiv = /<div id="app">\s*<\/div>/;
  if (!appDiv.test(html)) {
    throw new Error(missingAppDivMessage);
  }
  return html.replace(appDiv, () => `<div id="app">${markup}</div>`);
}

export function prerenderHtml(html: string, page: PrerenderPage, lang: PrerenderLang): string {
  const markup = page === "landing" ? renderLandingMarkup(lang) : renderGuideMarkup(lang);
  try {
    return injectAppMarkup(html, markup);
  } catch (error) {
    if (error instanceof Error && error.message === missingAppDivMessage) {
      throw new Error(`Cannot pre-render ${page} page: ${error.message}`);
    }
    throw error;
  }
}

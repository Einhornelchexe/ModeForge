// Guide markup lives in guide-content.ts so the build can pre-render it.
// Store language only when a visitor clicks a language link. A previous explicit
// German choice redirects the English page to German; never redirect by browser
// language, so crawlers continue to see the English page.

import { saveLang, type Lang } from "./i18n.ts";
import { germanRedirectTarget, readStoredLanguage } from "./language-redirect.ts";
import { renderGuideMarkup } from "./guide-content.ts";
import "./base.css";
import "./legal.css";

function initializeGuide(): void {
  const app = document.querySelector<HTMLDivElement>("#app");
  if (!app) throw new Error("ModeForge guide root is missing");

  const lang: Lang = document.documentElement.lang === "de" ? "de" : "en";
  if (lang === "en") {
    let storage: Storage | undefined = undefined;
    try {
      storage = window.localStorage;
    } catch {
      storage = undefined;
    }
    const target = germanRedirectTarget(lang, readStoredLanguage(storage), "de/guide.html", location.hash);
    if (target !== null) {
      location.replace(target);
      return;
    }
  }

  app.innerHTML = renderGuideMarkup(lang);
  app.addEventListener("click", (event) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const link = target.closest<HTMLAnchorElement>("a[hreflang]");
    if (link) saveLang(link.hreflang === "de" ? "de" : "en");
  });
}

initializeGuide();

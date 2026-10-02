// ModeForge landing page client entry.
// The markup lives in landing-content.ts so the build can pre-render it for indexing.
// Store language only when a visitor clicks a language link. A previous explicit
// German choice redirects the English page to German; never redirect by browser
// language, so crawlers continue to see the English page.

import { saveLang, type Lang } from "./i18n.ts";
import { germanRedirectTarget, readStoredLanguage } from "./language-redirect.ts";
import { renderLandingMarkup } from "./landing-content.ts";
import "./base.css";
import "./landing.css";

function initializeLanding(): void {
  const appRoot = document.querySelector<HTMLDivElement>("#app");
  if (!appRoot) throw new Error("ModeForge landing root is missing");

  const lang: Lang = document.documentElement.lang === "de" ? "de" : "en";
  if (lang === "en") {
    let storage: Storage | undefined = undefined;
    try {
      storage = window.localStorage;
    } catch {
      storage = undefined;
    }
    const target = germanRedirectTarget(lang, readStoredLanguage(storage), "de/", location.hash);
    if (target !== null) {
      location.replace(target);
      return;
    }
  }

  appRoot.innerHTML = renderLandingMarkup(lang);
  appRoot.addEventListener("click", (event) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const link = target.closest<HTMLAnchorElement>("a[hreflang]");
    if (link) saveLang(link.hreflang === "de" ? "de" : "en");
  });
}

initializeLanding();

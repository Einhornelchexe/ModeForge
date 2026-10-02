import { existsSync, readFileSync, statSync } from "node:fs";
import { relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";

const SITE_ORIGIN = "https://modeforge.rholabs.de";
const PAGES = [
  { file: "index.html", lang: "en", url: "/", minChars: 800, kind: "start" },
  { file: "de/index.html", lang: "de", url: "/de/", minChars: 800, kind: "start" },
  { file: "guide.html", lang: "en", url: "/guide.html", minChars: 800, kind: "guide" },
  { file: "de/guide.html", lang: "de", url: "/de/guide.html", minChars: 800, kind: "guide" },
  { file: "workbench.html", lang: "en", url: "/workbench.html", minChars: 500, kind: "workbench" },
];

function attributes(tag) {
  const result = {};
  const attrs = /([\w:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
  let match;
  while ((match = attrs.exec(tag)) !== null) {
    const name = match[1].toLowerCase();
    if (!["link", "meta", "a", "html", "div"].includes(name)) {
      result[name] = match[2] ?? match[3] ?? match[4] ?? "";
    }
  }
  return result;
}

function tags(html, name) {
  return [...html.matchAll(new RegExp(`<${name}\\b[^>]*>`, "gi"))].map((match) => ({
    text: match[0],
    attrs: attributes(match[0]),
  }));
}

function headHtml(html) {
  return html.match(/<head\b[^>]*>([\s\S]*?)<\/head\s*>/i)?.[1] ?? html;
}

function appInnerHtml(html) {
  const divs = /<\/?div\b[^>]*>/gi;
  let opening;
  while ((opening = divs.exec(html)) !== null) {
    if (/^<\//.test(opening[0]) || attributes(opening[0]).id !== "app") continue;
    let depth = 1;
    let next;
    while ((next = divs.exec(html)) !== null) {
      if (/^<\//.test(next[0])) depth -= 1;
      else if (!/\/\s*>$/.test(next[0])) depth += 1;
      if (depth === 0) return html.slice(opening.index + opening[0].length, next.index);
    }
    return "";
  }
  return "";
}

function visibleTextChars(html) {
  return html
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "")
    .replace(/<[^>]*>/g, " ")
    .replace(/&(#(?:x[\da-f]+|\d+)|amp|lt|gt|quot|apos|nbsp);/gi, (entity, value) => {
      if (value[0] === "#") {
        const hex = value[1]?.toLowerCase() === "x";
        const number = Number.parseInt(value.slice(hex ? 2 : 1), hex ? 16 : 10);
        return Number.isFinite(number) ? String.fromCodePoint(number) : " ";
      }
      return ({ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " })[value.toLowerCase()] ?? " ";
    })
    .replace(/\s+/g, " ")
    .trim().length;
}

function normalizedPath(url) {
  return url.pathname;
}

function alternatePairs(html) {
  return tags(html, "link")
    .filter(({ attrs }) => attrs.rel?.toLowerCase().split(/\s+/).includes("alternate") && attrs.hreflang)
    .map(({ attrs }) => `${attrs.hreflang.toLowerCase()}\u0000${attrs.href ?? ""}`)
    .sort();
}

function localReferencePath(root, pageFile, reference) {
  const value = reference.trim();
  if (!value || value.startsWith("#") || value.startsWith("//") || /^[a-z][a-z\d+.-]*:/i.test(value)) {
    if (!value) return resolve(root, pageFile);
    return null;
  }

  let pathname = value.split(/[?#]/, 1)[0];
  let pageDirectory = pageFile.includes("/") ? pageFile.slice(0, pageFile.lastIndexOf("/")) : "";
  if (value.startsWith("/")) {
    pathname = pathname.replace(/^\/+/, "");
    pageDirectory = "";
  }
  try {
    pathname = decodeURIComponent(pathname);
  } catch {
    return resolve(root, "__invalid_encoded_reference__");
  }
  const trailingSlash = /\/$/.test(value.split(/[?#]/, 1)[0]);
  if (pathname === "" && !trailingSlash) pathname = pageFile.split("/").at(-1);
  let target = resolve(root, pageDirectory, pathname);
  if (trailingSlash) target = resolve(target, "index.html");
  return target;
}

function referenceIsLocal(reference) {
  const value = reference.trim();
  if (!value || value.startsWith("#") || value.startsWith("//") || /^[a-z][a-z\d+.-]*:/i.test(value)) return false;
  return true;
}

function checkReference(root, pageFile, reference, failures, label = "local reference") {
  const value = reference.trim();
  let shouldCheck = referenceIsLocal(value);
  if (/^https?:\/\//i.test(value)) {
    try {
      shouldCheck = new URL(value).origin === SITE_ORIGIN;
    } catch {
      shouldCheck = false;
    }
  }
  if (!shouldCheck) return;

  let checkedReference = value;
  if (/^https?:\/\//i.test(value)) {
    try {
      const url = new URL(value);
      if (url.origin !== SITE_ORIGIN) return;
      checkedReference = `${url.pathname}${url.search}${url.hash}`;
    } catch {
      return;
    }
  }
  const target = localReferencePath(root, pageFile, checkedReference);
  const relPath = target ? relative(root, target) : "..";
  if (!target || relPath.startsWith(`..${sep}`) || relPath === ".." || !existsSync(target) || !statSync(target).isFile()) {
    const assetPath = checkedReference.split(/[?#]/, 1)[0];
    if (/\.(?:js|css)$/i.test(assetPath)) {
      failures.push(`${pageFile}: local asset ${reference} does not map to an existing site file`);
    } else {
      failures.push(`${pageFile}: ${label} ${reference} does not map to an existing site file`);
    }
  }
}

function hasSitemapDirective(text) {
  return text.split(/\r?\n/).some((line) => {
    const match = line.trim().match(/^sitemap\s*:\s*(.*?)\s*$/i);
    return match?.[1] === `${SITE_ORIGIN}/sitemap.xml`;
  });
}

function wildcardDisallowValues(text) {
  let agents = [];
  let hasDirective = false;
  const values = [];
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.split("#", 1)[0].trim();
    if (!line) {
      agents = [];
      hasDirective = false;
      continue;
    }
    const agent = line.match(/^user-agent\s*:\s*(.*?)\s*$/i);
    if (agent) {
      if (hasDirective) {
        agents = [];
        hasDirective = false;
      }
      agents.push(agent[1].trim());
      continue;
    }
    hasDirective = true;
    const disallow = line.match(/^disallow\s*:\s*(.*?)\s*$/i);
    if (disallow && agents.includes("*")) values.push(disallow[1].trim());
  }
  return values;
}

function blocksWholeSiteForWildcardAgent(text) {
  return wildcardDisallowValues(text).includes("/");
}

/** Check the generated static site for the SEO invariants required for launch. */
export function checkSeoBuild(dir = "dist/web") {
  const root = resolve(dir);
  const failures = [];
  const pages = [];
  const titles = [];
  const descriptions = [];
  const pageHtmlByCanonical = new Map();
  const readPage = (page) => {
    const fullPath = resolve(root, page.file);
    if (!existsSync(fullPath) || !statSync(fullPath).isFile()) {
      failures.push(`${page.file}: file is missing`);
      pages.push({ file: page.file, lang: page.lang, textChars: 0 });
      return null;
    }
    return readFileSync(fullPath, "utf8");
  };

  for (const page of PAGES) {
    const html = readPage(page);
    if (html === null) continue;
    const expectedCanonical = `${SITE_ORIGIN}${page.url}`;
    pageHtmlByCanonical.set(expectedCanonical, html);
    const textChars = visibleTextChars(appInnerHtml(html));
    pages.push({ file: page.file, lang: page.lang, textChars });

    const htmlTag = tags(html, "html")[0];
    if (htmlTag?.attrs.lang !== page.lang) {
      failures.push(`${page.file}: expected <html lang="${page.lang}">`);
    }
    if (textChars < page.minChars) {
      failures.push(`${page.file}: #app has ${textChars} visible text characters; expected at least ${page.minChars}`);
    }

    const headingCount = tags(html, "h1").length;
    if (headingCount !== 1) failures.push(`${page.file}: expected exactly one <h1>, found ${headingCount}`);

    const titleMatches = [...html.matchAll(/<title\b[^>]*>([\s\S]*?)<\/title\s*>/gi)];
    if (titleMatches.length !== 1) {
      failures.push(`${page.file}: expected exactly one <title>, found ${titleMatches.length}`);
    }
    const title = titleMatches[0]?.[1].replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim() ?? "";
    if (!title) failures.push(`${page.file}: expected a non-empty <title>`);
    else titles.push({ file: page.file, value: title });

    const descriptionTags = tags(html, "meta").filter(({ attrs }) => attrs.name?.toLowerCase() === "description");
    if (descriptionTags.length !== 1) {
      failures.push(`${page.file}: expected exactly one meta description`);
    } else {
      const description = descriptionTags[0].attrs.content?.trim() ?? "";
      if (!description) failures.push(`${page.file}: meta description must have non-empty content`);
      else descriptions.push({ file: page.file, value: description });
    }

    const locales = tags(html, "meta")
      .filter(({ attrs }) => attrs.property?.toLowerCase() === "og:locale")
      .map(({ attrs }) => attrs.content ?? "");
    if ((page.kind !== "workbench" || locales.length > 0)
      && (locales.length !== 1 || locales[0] !== (page.lang === "de" ? "de_DE" : "en_US"))) {
      failures.push(`${page.file}: og:locale must be ${page.lang === "de" ? "de_DE" : "en_US"}`);
    }

    if (page.kind === "start") {
      const jsonLd = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script\s*>/gi)]
        .find((match) => attributes(match[0].slice(0, match[0].indexOf(">") + 1)).type?.toLowerCase() === "application/ld+json");
      if (!jsonLd) {
        failures.push(`${page.file}: missing JSON-LD script`);
      } else {
        try {
          const data = JSON.parse(jsonLd[1]);
          if (!data || typeof data !== "object" || Array.isArray(data) || !Object.hasOwn(data, "softwareVersion")
            || !Array.isArray(data.license) || data.license.length < 2) {
            failures.push(`${page.file}: JSON-LD must have softwareVersion and a license array of length at least 2`);
          }
        } catch {
          failures.push(`${page.file}: JSON-LD script contains invalid JSON`);
        }
      }
    }

    const canonicalTags = tags(headHtml(html), "link").filter(({ attrs }) => attrs.rel?.toLowerCase().split(/\s+/).includes("canonical"));
    if (canonicalTags.length !== 1 || canonicalTags[0].attrs.href !== expectedCanonical) {
      failures.push(`${page.file}: expected exactly one canonical link to ${expectedCanonical}`);
    }

    const robots = tags(headHtml(html), "meta")
      .filter(({ attrs }) => attrs.name?.toLowerCase() === "robots")
      .map(({ attrs }) => attrs.content ?? "")
      .join(" ")
      .toLowerCase();
    const hasRobotsToken = (content, directive) => new RegExp(`(?:^|[,\\s])${directive}(?:$|[,\\s])`, "i").test(content);
    if (!robots.includes("index") || robots.includes("noindex")) {
      failures.push(`${page.file}: robots meta must allow indexing and must not contain noindex`);
    }
    if (robots.includes("nofollow")) failures.push(`${page.file}: robots meta must not contain nofollow`);
    if (hasRobotsToken(robots, "none")) failures.push(`${page.file}: robots meta must not contain none`);

    const googlebotMetas = tags(headHtml(html), "meta")
      .filter(({ attrs }) => attrs.name?.toLowerCase() === "googlebot");
    for (const { attrs } of googlebotMetas) {
      const content = attrs.content ?? "";
      for (const directive of ["noindex", "nofollow", "none"]) {
        if (hasRobotsToken(content, directive)) {
          failures.push(`${page.file}: googlebot meta must not contain ${directive}`);
        }
      }
    }

    if (page.kind === "start" || page.kind === "guide") {
      const enUrl = page.kind === "start" ? `${SITE_ORIGIN}/` : `${SITE_ORIGIN}/guide.html`;
      const deUrl = page.kind === "start" ? `${SITE_ORIGIN}/de/` : `${SITE_ORIGIN}/de/guide.html`;
      const alternates = tags(headHtml(html), "link")
        .filter(({ attrs }) => attrs.rel?.toLowerCase().split(/\s+/).includes("alternate"))
        .reduce((result, { attrs }) => {
          if (attrs.hreflang) result[attrs.hreflang.toLowerCase()] = attrs.href;
          return result;
        }, {});
      for (const [lang, href] of [["en", enUrl], ["de", deUrl], ["x-default", enUrl]]) {
        if (alternates[lang] !== href) failures.push(`${page.file}: hreflang ${lang} must point to ${href}`);
      }
    }

    for (const { attrs } of ["a", "link", "script", "img"].flatMap((tagName) => tags(html, tagName))) {
      for (const attr of ["href", "src"]) {
        if (attrs[attr]) checkReference(root, page.file, attrs[attr], failures);
      }
    }
    for (const { attrs } of tags(headHtml(html), "meta")) {
      if (attrs.property?.toLowerCase() === "og:image" && attrs.content) {
        checkReference(root, page.file, attrs.content, failures, "og:image");
      }
    }

    if (page.kind === "start") {
      const links = tags(html, "a").map(({ attrs }) => attrs.href).filter(Boolean);
      const targets = links.map((href) => {
        try {
          return normalizedPath(new URL(href, `${SITE_ORIGIN}${page.url}`));
        } catch {
          return null;
        }
      });
      const expectedGuide = page.lang === "de" ? "/de/guide.html" : "/guide.html";
      for (const [label, target] of [["guide", expectedGuide], ["workbench", "/workbench.html"]]) {
        if (!targets.includes(target)) failures.push(`${page.file}: missing an internal <a href> to the ${label} (${target})`);
      }
    }
  }

  for (let left = 0; left < titles.length; left += 1) {
    for (let right = left + 1; right < titles.length; right += 1) {
      if (titles[left].value === titles[right].value) {
        failures.push(`${titles[right].file}: <title> must be different from ${titles[left].file}`);
      }
    }
  }
  for (let left = 0; left < descriptions.length; left += 1) {
    for (let right = left + 1; right < descriptions.length; right += 1) {
      if (descriptions[left].value === descriptions[right].value) {
        failures.push(`${descriptions[right].file}: meta description must be different from ${descriptions[left].file}`);
      }
    }
  }

  for (const file of ["robots.txt", "sitemap.xml", ".nojekyll", "404.html"]) {
    const fullPath = resolve(root, file);
    if (!existsSync(fullPath) || !statSync(fullPath).isFile()) failures.push(`${file}: file is missing`);
  }

  const robotsPath = resolve(root, "robots.txt");
  if (existsSync(robotsPath) && statSync(robotsPath).isFile()) {
    const robotsTxt = readFileSync(robotsPath, "utf8");
    if (!hasSitemapDirective(robotsTxt)) failures.push(`robots.txt: missing Sitemap: ${SITE_ORIGIN}/sitemap.xml line`);
    if (blocksWholeSiteForWildcardAgent(robotsTxt)) failures.push("robots.txt: Disallow: / blocks the whole site for User-agent: *");
    for (const value of wildcardDisallowValues(robotsTxt)) {
      if (value && "/assets/".startsWith(value)) {
        failures.push(`robots.txt: Disallow: ${value} blocks page assets for User-agent: *`);
      }
    }
  }

  const sitemapPath = resolve(root, "sitemap.xml");
  if (existsSync(sitemapPath) && statSync(sitemapPath).isFile()) {
    const sitemap = readFileSync(sitemapPath, "utf8");
    const urlBlocks = [...sitemap.matchAll(/<url\b[^>]*>([\s\S]*?)<\/url\s*>/gi)].map((match) => match[1]);
    const locations = urlBlocks.map((block) => block.match(/<loc>\s*([\s\S]*?)\s*<\/loc\s*>/i)?.[1].trim()).filter(Boolean);
    const locationSet = new Set(locations);
    if (locations.length !== PAGES.length) failures.push(`sitemap.xml: expected exactly ${PAGES.length} <loc> entries, found ${locations.length}`);
    const canonicalUrls = new Set(PAGES.map((page) => `${SITE_ORIGIN}${page.url}`));
    if (locationSet.size !== canonicalUrls.size || [...canonicalUrls].some((url) => !locationSet.has(url))) {
      failures.push("sitemap.xml: <loc> set must match the canonical URLs of the indexable pages");
    }

    for (const urlBlock of urlBlocks) {
      const alternates = tags(urlBlock, "xhtml:link")
        .filter(({ attrs }) => attrs.rel?.toLowerCase().split(/\s+/).includes("alternate"));
      if (alternates.length === 0) continue;
      const byLanguage = new Map(alternates.map(({ attrs }) => [attrs.hreflang?.toLowerCase(), attrs.href]));
      for (const lang of ["en", "de", "x-default"]) {
        if (!byLanguage.has(lang)) failures.push(`sitemap.xml: a <url> with alternates is missing hreflang ${lang}`);
      }
      for (const lang of ["en", "de"]) {
        const target = byLanguage.get(lang);
        if (target && !locationSet.has(target)) {
          failures.push(`sitemap.xml: hreflang ${lang} target ${target} is not a <loc> entry`);
        }
      }
    }

    for (let index = 0; index < urlBlocks.length; index += 1) {
      const urlBlock = urlBlocks[index];
      const location = urlBlock.match(/<loc>\s*([\s\S]*?)\s*<\/loc\s*>/i)?.[1].trim();
      const pageHtml = pageHtmlByCanonical.get(location);
      if (!pageHtml) continue;
      const page = PAGES.find((candidate) => `${SITE_ORIGIN}${candidate.url}` === location);
      if (!page || (page.kind !== "start" && page.kind !== "guide")) continue;
      const sitemapPairs = tags(urlBlock, "xhtml:link")
        .filter(({ attrs }) => attrs.rel?.toLowerCase().split(/\s+/).includes("alternate") && attrs.hreflang)
        .map(({ attrs }) => `${attrs.hreflang.toLowerCase()}\u0000${attrs.href ?? ""}`)
        .sort();
      if (JSON.stringify(sitemapPairs) !== JSON.stringify(alternatePairs(headHtml(pageHtml)))) {
        failures.push(`sitemap.xml: hreflang alternates for ${location} must match ${page.file}`);
      }
    }

    for (const location of locations) {
      let mappedFile;
      try {
        const url = new URL(location);
        if (url.origin !== SITE_ORIGIN) throw new Error("unexpected site origin");
        const pathname = decodeURIComponent(url.pathname);
        mappedFile = pathname === "/" ? "index.html" : pathname === "/de/" ? "de/index.html" : pathname.replace(/^\//, "");
        const fullPath = resolve(root, mappedFile);
        const relPath = relative(root, fullPath);
        if (relPath.startsWith(`..${sep}`) || relPath === ".." || !existsSync(fullPath) || !statSync(fullPath).isFile()) {
          failures.push(`sitemap.xml: <loc> ${location} does not map to an existing site file`);
        }
      } catch {
        failures.push(`sitemap.xml: invalid or unmappable <loc> ${location}`);
      }
    }
  }

  const notFoundPath = resolve(root, "404.html");
  if (existsSync(notFoundPath) && statSync(notFoundPath).isFile()) {
    const notFound = readFileSync(notFoundPath, "utf8");
    const hasNoindexMeta = tags(notFound, "meta").some(({ attrs }) =>
      attrs.name?.toLowerCase() === "robots" && (attrs.content ?? "").toLowerCase().includes("noindex"));
    if (!hasNoindexMeta) failures.push("404.html: page must contain noindex");
    for (const { attrs } of ["a", "link", "script", "img"].flatMap((tagName) => tags(notFound, tagName))) {
      for (const attr of ["href", "src"]) {
        if (attrs[attr]) checkReference(root, "404.html", attrs[attr], failures);
      }
    }
    for (const { attrs } of tags(headHtml(notFound), "meta")) {
      if (attrs.property?.toLowerCase() === "og:image" && attrs.content) {
        checkReference(root, "404.html", attrs.content, failures, "og:image");
      }
    }
  }

  return { ok: failures.length === 0, failures, pages };
}

function isMain() {
  const script = process.argv[1];
  return script !== undefined && import.meta.url === pathToFileURL(resolve(script)).href;
}

if (isMain()) {
  const result = checkSeoBuild(process.argv[2] ?? "dist/web");
  if (result.ok) {
    console.log(`SEO build check OK: ${result.pages.length} pages and public files checked.`);
  } else {
    console.error(`SEO build check failed (${result.failures.length} issue${result.failures.length === 1 ? "" : "s"}):`);
    for (const failure of result.failures) console.error(`- ${failure}`);
    process.exitCode = 1;
  }
}

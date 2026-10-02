// Indexable pages must show their text to a crawler that does not run JavaScript (release 2.2.0 indexing fix).
import { expect, test } from "@playwright/test";

test.describe("indexable pages without JavaScript", () => {
  test.use({ javaScriptEnabled: false });

  const pages = [
    { path: "/", lang: "en", canonical: "https://modeforge.rholabs.de/", alternates: true },
    { path: "/de/", lang: "de", canonical: "https://modeforge.rholabs.de/de/", alternates: true },
    { path: "/guide.html", lang: "en", canonical: "https://modeforge.rholabs.de/guide.html", alternates: true },
    { path: "/de/guide.html", lang: "de", canonical: "https://modeforge.rholabs.de/de/guide.html", alternates: true },
    { path: "/workbench.html", lang: "en", canonical: "https://modeforge.rholabs.de/workbench.html", alternates: false },
  ];

  for (const { path, lang, canonical, alternates } of pages) {
    test(`${path} is indexable`, async ({ page }) => {
      const response = await page.goto(path);
      expect(response?.status()).toBe(200);
      await expect(page.locator("html")).toHaveAttribute("lang", lang);

      const text = await page.locator("#app").innerText();
      expect(text.trim().length).toBeGreaterThan(path === "/workbench.html" ? 500 : 800);
      await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", canonical);

      if (alternates) {
        await expect(page.locator('link[rel="alternate"][hreflang="x-default"]')).toHaveCount(1);
        await expect(page.locator('link[rel="alternate"][hreflang="en"]')).toHaveCount(1);
        await expect(page.locator('link[rel="alternate"][hreflang="de"]')).toHaveCount(1);
      }
    });
  }

  test("homepage links and German heading are visible and localized", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator('a[href="guide.html"]').first()).toBeVisible();
    await expect(page.locator('a[href="de/"]').first()).toBeVisible();
    const englishHeading = await page.locator("h1").first().innerText();

    await page.goto("/de/");
    const germanHeading = page.locator("h1").first();
    await expect(germanHeading).toBeVisible();
    expect(await germanHeading.innerText()).not.toBe(englishHeading);
  });
});

// Phone layout (mobile-first indexing): no horizontal overflow on narrow viewports.
// /workbench.html is deliberately not tested here: it is a desktop tool
// (fixed shell, min-width 1080px, own scrolling); its static intro text for crawlers is checked elsewhere.
// The landing page clips overflow (overflow-x: clip), which scrollWidth does not report,
// so the check also looks at the bounding box of every visible element.
test.describe("no horizontal overflow on phones", () => {
  const viewports = [
    { width: 320, height: 700 },
    { width: 360, height: 800 },
    { width: 390, height: 844 },
  ];
  const paths = ["/", "/de/", "/guide.html", "/de/guide.html"];

  for (const viewport of viewports) {
    for (const path of paths) {
      test(`${path} fits ${viewport.width}px`, async ({ page }) => {
        await page.setViewportSize(viewport);
        await page.goto(path);
        await page.waitForLoadState("load");
        const { scrollWidth, innerWidth, offenders } = await page.evaluate(() => {
          const width = window.innerWidth;
          const offenders = [...document.querySelectorAll("body *")]
            .filter((element) => {
              const box = element.getBoundingClientRect();
              return box.width > 0 && (box.right > width + 1 || box.left < -1);
            })
            .map((element) => `${element.tagName.toLowerCase()}.${element.getAttribute("class") ?? ""}`)
            .slice(0, 5);
          return { scrollWidth: document.documentElement.scrollWidth, innerWidth: width, offenders };
        });
        expect(scrollWidth).toBeLessThanOrEqual(innerWidth);
        expect(offenders, `elements outside the viewport: ${offenders.join(", ")}`).toEqual([]);
      });
    }
  }
});

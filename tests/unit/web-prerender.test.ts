import assert from "node:assert/strict";
import test from "node:test";
import { injectAppMarkup, pageForFile, prerenderHtml } from "../../apps/web/prerender.ts";

const emptyPage = '<html lang="en"><body><div id="app"></div><script></script></body></html>';

test("pageForFile identifies supported pages and languages", () => {
  assert.deepEqual(pageForFile("C:\\x\\apps\\web\\index.html"), { page: "landing", lang: "en" });
  assert.deepEqual(pageForFile("/x/apps/web/de/index.html"), { page: "landing", lang: "de" });
  assert.deepEqual(pageForFile("/x/apps/web/guide.html"), { page: "guide", lang: "en" });
  assert.deepEqual(pageForFile("/x/apps/web/de/guide.html"), { page: "guide", lang: "de" });
  assert.equal(pageForFile("/x/apps/web/workbench.html"), null);
});

for (const lang of ["en", "de"] as const) {
  test(`prerenderHtml inserts indexable landing and guide content in ${lang}`, () => {
    const landing = prerenderHtml(emptyPage, "landing", lang);
    const landingText = landing.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
    assert.ok(landingText.length > 800, `landing visible text is only ${landingText.length} characters`);
    assert.ok(landing.includes("<script></script>"));

    const guide = prerenderHtml(emptyPage, "guide", lang);
    const guideText = guide.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
    assert.ok(guideText.length > 3000, `guide visible text is only ${guideText.length} characters`);
    assert.ok(guide.includes("<script></script>"));
  });
}

test("injectAppMarkup inserts replacement tokens literally and preserves surrounding html", () => {
  const markup = "a $& b $' c $` d $1 e $$ f";
  const result = injectAppMarkup(emptyPage, markup);
  assert.ok(result.includes(`<div id="app">${markup}</div>`));
  assert.ok(result.includes("<script></script>"));
});

test("injectAppMarkup rejects missing or non-empty app divs", () => {
  assert.throws(() => injectAppMarkup("<html><body><main>empty</main></body></html>", "markup"), /no empty <div id="app"><\/div> found/);
  assert.throws(() => injectAppMarkup('<div id="app">already populated</div>', "markup"), /no empty <div id="app"><\/div> found/);
});

test("prerenderHtml rejects pages without an empty app div", () => {
  assert.throws(() => prerenderHtml("<html><body><main>empty</main></body></html>", "landing", "en"), /no empty <div id="app"><\/div> found/);
});

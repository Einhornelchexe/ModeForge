# Google-Indexierung modeforge.rholabs.de — Prüfung 2026-10-01

**Anlass:** Laut Betreiber nimmt Google die Seite immer wieder nicht in den Index auf; der genaue Search-Console-Status liegt nicht vor.

**Vorgehen:**
- Der Manager hat den Live-Stand selbst abgerufen (HTTP-Kopfzeilen, `robots.txt`, `sitemap.xml`, HTML der Seiten).
- Drei Luna-6-Prüfagenten (`gpt-6-luna`, nur lesend) haben das Repo aus getrennten Blickwinkeln geprüft:
  - A — Metadaten und statische Verlinkung;
  - B — Rendering im Browser und Machbarkeit;
  - C — Auslieferung und Deploy.

Live läuft Version 2.1.1 aus dem öffentlichen Mirror auf GitHub Pages; die Seitenstruktur (`apps/web`) entspricht diesem Repo.

## Live-Befund (Manager)

| Prüfung | Ergebnis |
|---|---|
| `https://modeforge.rholabs.de/` | 200, `text/html`, 4008 B, `Cache-Control: max-age=600`, Server GitHub.com |
| `http://modeforge.rholabs.de/` | **ebenfalls 200, keine Weiterleitung auf https** |
| `/index.html` | 200, dasselbe Dokument wie `/` |
| `www.modeforge.rholabs.de` | löst nicht auf |
| unbekannter Pfad | 404 (GitHub-Standardseite) |
| `robots.txt` | `Allow: /` plus Sitemap-Zeile |
| `sitemap.xml` live | `/`, `/guide.html`, `/workbench.html`, `lastmod` 2026-08-25 (im Repo: 2026-09-05) |
| Kopf von Start, Guide und Workbench | Titel, Beschreibung, `robots index, follow`, eigenes Canonical, Open Graph, JSON-LD — in Ordnung |
| **Body von Start, Guide und Workbench** | **nur `<div id="app"></div>`, ohne JavaScript 6 Zeichen Text** |

## Befunde nach Priorität

### HOCH

1. **Kein indexierbarer Text im ausgelieferten HTML.**
   - Alle Inhalte entstehen erst per JavaScript: `apps/web/src/landing.ts`, Render-Aufruf am Ende (`:313`), und `apps/web/src/guide.ts` (`:226`).
   - Der Body der HTML-Dateien ist leer: `apps/web/index.html:62–67`, `apps/web/guide.html:23–28`, `apps/web/workbench.html:30–32`.
   - Google rendert JavaScript zwar, aber in einer späteren zweiten Welle mit knappen Ressourcen. Neue, wenig verlinkte Seiten mit leerem Ausgangs-HTML landen oft dauerhaft auf „Gecrawlt – zurzeit nicht indexiert“.
   - Das Rendering selbst ist harmlos: keine Physik, keine Worker, keine externen Abrufe, Speicherzugriffe abgefangen (B). Schlägt das Modul aber fehl oder kommt es zu spät, bleibt die Seite für den Crawler leer.
2. **http und https liefern beide 200.** Damit existieren zwei URL-Fassungen jeder Seite. Das Canonical zeigt auf https und mildert das, aber „Enforce HTTPS“ in den GitHub-Pages-Einstellungen ist offenbar aus (A, C). → **Betreiber-Einstellung.**
3. **Widersprüchliche Sprachsignale.**
   - Start und Workbench tragen `lang="en"`, der Guide trägt `lang="de"`: `apps/web/index.html:2`, `apps/web/workbench.html:2`, `apps/web/guide.html:2`.
   - Die eigentliche Sprache wählt erst das Skript, aus gespeicherter Wahl oder `navigator.language`: `apps/web/src/i18n.ts:3594–3628`, `guide.ts:175–178`. Der Crawler bekommt damit praktisch immer Englisch.
   - Es gibt kein `hreflang`, daher ist die deutsche Fassung für Suchmaschinen nicht als eigene Seite erreichbar.
   - Die Metadaten des Guides mischen die Sprachen: deutsche Beschreibung, englische Open-Graph-Texte, zweisprachiger Titel (`apps/web/guide.html:8–22`).

### MITTEL

4. **Interne Links gibt es nur nach dem Rendern.** Die Links auf Guide, Workbench, Impressum und Datenschutz sind echte `<a href>`, entstehen aber erst per JavaScript (`landing.ts`, etwa Zeilen 178–195 und 276–296). Im statischen HTML führt kein Weg zu den Unterseiten.
5. **Live-Stand älter als das Repo.** Die live ausgelieferte Sitemap trägt 2026-08-25, das Repo 2026-09-05. Ein Deploy steht also aus; das ist mit 2.2.0 ohnehin fällig. Der Deploy-Workflow `.github/workflows/deploy-pages.yml` hängt an einer Repository-Variable (`DEPLOY_PAGES`).

### NIEDRIG

6. **JSON-LD nennt nur MIT als Lizenz.** Seit `a6557ed` gilt MIT + AGPL (siehe `LICENSING.md`). Im Repo ist das angeglichen, live noch nicht.
7. **Weder `.nojekyll` noch eigene `404.html` im Build.** Derzeit keine `_`-Dateien betroffen, aber eine kleine Absicherung.
8. **Impressum und Datenschutz** fehlen in der Sitemap. Das ist so gewollt und kein Fehler.

## Korrekturplan (Teil des Releases 2.2.0, vor dem Deploy)

| # | Maßnahme | Ort | Aufwand |
|---|---|---|---|
| S1 | **Statischer Inhalt im HTML:** Pro Seite ein gepflegter Textabschnitt (Kernaussage, Hauptfunktionen, Links zu Guide/Workbench/Impressum/Datenschutz) direkt in `index.html`, `guide.html` und `workbench.html`. Das Skript ersetzt ihn beim Rendern gezielt, damit nichts doppelt erscheint. Vite nimmt die Dateien bereits als Einstiegspunkte auf (`apps/web/vite.config.ts:7–19`). | `apps/web/*.html`, `landing.ts`, `guide.ts` | S |
| S1+ | Alternativ volles Vorrendern beim Build (Vite-Hook `transformIndexHtml` oder Node-Skript nach `vite build`, verdrahtet in `build:web`). Risiko: veraltete oder doppelte Inhalte, EN/DE-Abgleich. | `apps/web/vite.config.ts`, `package.json` | M |
| S2 | **Sprache vereinheitlichen:** eine statische Hauptsprache je Seite, gleichsprachige Metadaten, `hreflang` nur bei echten getrennten Sprach-URLs. Optional später eigene `/de/`-Seiten. | `apps/web/*.html` | S (M mit `/de/`) |
| S3 | JSON-LD-Lizenz (MIT + AGPL), `lastmod` der Sitemap beim Release setzen, `.nojekyll` und eine eigene `404.html` ergänzen. | `apps/web/index.html`, `apps/web/public/` | S |
| B1 | **Betreiber:** in GitHub Pages „Enforce HTTPS“ einschalten. | GitHub-Einstellungen | – |
| B2 | **Betreiber:** nach dem Deploy in der Search Console die URL-Prüfung mit „Live-URL testen“ aufrufen (gerendertes HTML und Screenshot ansehen), die Sitemap neu einreichen und eine Indexierung beantragen. | Search Console | – |

### Search-Console-Status und ihre Bedeutung (zur Einordnung durch den Betreiber)

- **„Gecrawlt – zurzeit nicht indexiert“:** Google hat die Seite geholt, hält sie aber für zu dünn oder nicht wertvoll genug. Das passt zu Befund 1; hilft S1 (und Verlinkung von außen).
- **„Gefunden – zurzeit nicht indexiert“:** noch gar nicht gecrawlt (Crawl-Budget, neue Domain, fehlende Links). Hilft eine eingereichte Sitemap, interne Links im statischen HTML und Links von außen.
- **„Duplikat – vom Nutzer nicht als kanonisch festgelegt“ / „Alternative Seite mit richtigem kanonischen Tag“:** Die http-/https- oder `/index.html`-Varianten konkurrieren miteinander. Hilft B1; das Canonical ist bereits richtig gesetzt.
- **„Seite mit Weiterleitung“ / „Nicht gefunden (404)“:** Hier liegt ein Fehler bei Pfaden oder im Deploy vor; gerendertes HTML und Deploy-Artefakt prüfen.

## Umsetzungsstand im Release 2.2.0 (Stand 2026-10-02, Zweig `release-mathcut-2.2.0`)

Umgesetzt wurde die vollständige Variante S1+ mit S2 samt eigenen `/de/`-Seiten und S3.

| Punkt | Umsetzung | Absicherung |
|---|---|---|
| Inhalt ohne JavaScript | Startseite und Guide werden beim Build vorgerendert (`apps/web/prerender.ts`, Vite-Hook). Die Workbench trägt einen statischen Einleitungstext. Client und Vorrendern nutzen dieselbe Funktion, also gibt es keinen Inhaltssprung. | `check-seo-build` (Textmenge je Seite), E2E ohne JavaScript (`tests/e2e/seo.spec.ts`) |
| Sprache | eigene URLs `/`, `/de/`, `/guide.html`, `/de/guide.html`; je Seite `lang`, Titel, Beschreibung, Canonical, `hreflang` en/de/x-default, `og:locale` | `check-seo-build` (reziprok, gleich der Sitemap), Unit-Tests der Köpfe |
| Sprachwahl | Umleitung nur nach explizit gespeicherter Wahl, nie nach Browsersprache; Crawler sehen immer die angefragte Seite | Verhaltenstests `web-language-choice` |
| Sitemap, robots, 404 | Sitemap mit Sprach-Alternates und `lastmod`; `robots.txt` erlaubt alles und nennt die Sitemap; `404.html` mit `noindex`; `.nojekyll`; JSON-LD 2.2.0 mit MIT und AGPL | `check-seo-build` (Sitemap-URLs gleich den Canonicals, kein `Disallow` für `/` oder `/assets/`, kein `noindex`/`nofollow`/`none`, auch nicht für `googlebot`) |
| Links | jeder interne `href`/`src` und das `og:image` zeigen auf eine vorhandene Datei | `check-seo-build` |
| Mobil | Startseite und Guide ohne seitliches Scrollen bis 320 px | E2E mit Element-Rändern (findet auch geclippten Überlauf) |
| Snippets | eindeutige Meta-Beschreibungen mit 146–156 Zeichen | Unit-Test |

`npm run build:web` bricht ab, sobald eine dieser Bedingungen verletzt ist. Ein roter Build erreicht die Live-Seite nie (Deploy-Workflow). Sonnet 5.5 hat zweimal gegengelesen; Urteil: kein technischer Grund mehr, der eine der fünf Seiten von der Indexierung ausschließt.

## Was der Code nicht erzwingen kann: Prüfliste nach dem Deploy (Betreiber)

0. **Deploy freischalten:** Im öffentlichen Repo muss die Repository-Variable `DEPLOY_PAGES` auf `true` stehen (Settings → Secrets and variables → Actions → Variables). Ohne sie baut der Workflow `deploy-pages.yml` zwar, der Job `deploy` wird aber übersprungen und nichts geht live. Prüfen: Im Actions-Lauf steht `deploy` als ausgeführt, nicht als „skipped“.
1. **Deploy wirklich ausgeführt:** Die Live-Sitemap muss `2026-10-01` (oder das Releasedatum) tragen: `https://modeforge.rholabs.de/sitemap.xml`.
1a. **Domain und DNS:** Der Build legt `CNAME` mit `modeforge.rholabs.de` ab. Beim DNS-Anbieter muss für `modeforge.rholabs.de` ein CNAME-Eintrag auf `einhornelchexe.github.io` zeigen; GitHub Pages → Custom domain meldet dann „DNS check successful“. Eine `www.`-Variante braucht diese Subdomain nicht. Falls doch eine zweite Adresse eingerichtet wird, dann nur als 301-Weiterleitung auf `https://modeforge.rholabs.de/`, nie als zweite ausgelieferte Kopie. Die Canonical-Tags zeigen ohnehin auf diesen einen Host.
2. **HTTPS erzwingen (B1):** GitHub Pages → „Enforce HTTPS“. Danach muss `http://modeforge.rholabs.de/` mit 301 auf `https://` weiterleiten (im Browser oder mit `curl -sI http://modeforge.rholabs.de/`).
3. **Inhalt im Quelltext:** `view-source:https://modeforge.rholabs.de/` und `…/de/` zeigen die Überschrift und den Text, nicht nur `<div id="app"></div>`.
4. **Search Console (B2):**
   - URL-Prüfung → „Live-URL testen“ für `/`, `/de/`, `/guide.html`, `/de/guide.html` und `/workbench.html`; gerendertes HTML und Screenshot ansehen.
   - Sitemap `https://modeforge.rholabs.de/sitemap.xml` neu einreichen.
   - Indexierung für `/` und `/de/` beantragen.
5. **Geduld und Links:** Neue oder überarbeitete Seiten brauchen oft Tage bis Wochen. Bleibt eine Seite bei „Gecrawlt – zurzeit nicht indexiert“, helfen vor allem Links von außen, etwa aus dem GitHub-README, aus Foren oder Fachseiten. Technisch ist dann nichts mehr zu reparieren.
6. **Bei jedem späteren Release:** `lastmod` der Sitemap auf das Releasedatum setzen. Der Build prüft dabei nur das Format, nicht das Datum.

## Nachtrag 2026-12-15: Umzug auf modeforge.de

- Die Seite zieht von `modeforge.rholabs.de` auf die eigene Domain `modeforge.de` um (Betreiberentscheid). Umgestellt sind Canonical, `hreflang`, Open Graph, JSON-LD, Sitemap (`lastmod` 2026-12-15), `robots.txt`, `404.html`, `CNAME`, `SITE_ORIGIN` im SEO-Gate und die Tests. Die Abschnitte oben bleiben als Stand vom 2026-10-01 stehen.
- Punkt 1a der Prüfliste gilt ab jetzt so: `modeforge.de` ist eine Apex-Domain. Bei INWX braucht sie vier A-Einträge auf `185.199.108.153`, `185.199.109.153`, `185.199.110.153` und `185.199.111.153`, optional AAAA auf `2606:50c0:8000::153` bis `2606:50c0:8003::153`, dazu `www` als CNAME auf `einhornelchexe.github.io`. Keine Wildcard-Einträge.
- Der Deploy läuft über einen eigenen GitHub-Actions-Workflow. Dabei wertet GitHub die Datei `CNAME` nicht aus; maßgeblich ist Settings → Pages → Custom domain im öffentlichen Repo. Danach „Enforce HTTPS“ einschalten.
- Die alte Adresse `modeforge.rholabs.de` leitet per 301 auf `https://modeforge.de/` weiter und wird nicht als zweite Kopie ausgeliefert.
- Search Console: `modeforge.de` als eigene Property führen, Sitemap `https://modeforge.de/sitemap.xml` einreichen, Indexierung für `/` und `/de/` beantragen.

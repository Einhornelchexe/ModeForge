Hier ist das vollständige Sprach- und Übersetzungsreview (EN/DE) für die Website und Dokumentation von ModeForge.

### Festlegungen zur Terminologie & Rechtschreibung
* **Kopplungstor vs. Kopplungs-Gate:** Im Codebase und Handbuch ist **„Kopplungs-Gate“** (EN: *coupling gate*) bereits die dominierende Form (z.&nbsp;B. in `guide-content.ts` Z.&nbsp;54 und `caustic.md` Z.&nbsp;45). Wir wählen einheitlich **„Kopplungs-Gate“** und melden alle abweichenden/unspezifischen Nennungen.
* **Englische Rechtschreibung:** Dominant ist **US-Englisch** (*optimizer*, *analyze*, *analyzer*, *catalog*, *calibrated*). Abweichungen im britischen Englisch (*realisation*) werden gemeldet.
* **Feste Begriffe:** *delivered product* = „geliefertes Produkt“; *release* = „Freigabe“; *review* = „prüfen“/„review“; *measurement train* = „Messstrecke“; *back-calculation* = „Rückrechnung“; *repeat(s)* = „Wiederholung(en)“/„Wiederholaufnahmen“.

---

### Nummerierte Befundliste

1. **Datei:** `apps/web/src/landing-content.ts`  
   **Stelle:** Z. 78 (`principles`, Punkt `03`)  
   **Typ:** 4 (Deutsche Sprachqualität: Grammatik)  
   **Schweregrad:** MITTEL  
   **Aktueller Text:**  
   `"UI und Physik sind strikt getrennt: derselbe Core läuft im Browser, in der CLI und im CI — identische Zahlen überall."`  
   **Vorgeschlagener Ersatz:**  
   `"UI und Physik sind strikt getrennt: derselbe Core läuft im Browser, in der CLI und in der CI — identische Zahlen überall."`  
   *(Begründung: Continuous Integration ist im Deutschen feminin: „in der CI“).*

2. **Datei:** `apps/web/src/landing-content.ts`  
   **Stelle:** Z. 190 (`renderLandingMarkup`, Logo-Link)  
   **Typ:** 2 (Sprachmischung / unübersetzter Text)  
   **Schweregrad:** NIEDRIG  
   **Aktueller Text:**  
   `<a href="${links.home}" title="Home / Übersicht" style="...">`  
   **Vorgeschlagener Ersatz:**  
   `<a href="${links.home}" title="${lang === 'de' ? 'Übersicht' : 'Home'}" style="...">`  
   *(Begründung: Der Tooltip ist zweisprachig fest codiert und zeigt auf der englischen Seite deutsches Vokabular).*

3. **Datei:** `apps/web/src/landing-content.ts`  
   **Stelle:** Z. 314 (`renderLandingMarkup`, Fußzeile)  
   **Typ:** 2 (Unübersetztes Englisch im deutschen Text)  
   **Schweregrad:** MITTEL  
   **Aktueller Text:**  
   `<div style="font: 400 12px 'IBM Plex Mono'; color: #97A1B2;">MIT · AGPL-3.0 (analyzer, caustic)</div>`  
   **Vorgeschlagener Ersatz:**  
   `<div style="font: 400 12px 'IBM Plex Mono'; color: #97A1B2;">MIT · AGPL-3.0 (${lang === 'de' ? 'Analyzer, Kaustik' : 'analyzer, caustic'})</div>`  
   *(Begründung: „analyzer, caustic“ bleibt in der deutschen Fußzeile unübersetztes Klein-Englisch).*

4. **Datei:** `apps/web/src/guide-content.ts`  
   **Stelle:** Z. 16 (Abschnitt `Import (ZMX & AGF)`)  
   **Typ:** 6 (HTML-Entity-Fehler)  
   **Schweregrad:** MITTEL  
   **Aktueller Text:**  
   `Drag&nbsp;&&nbsp;Drop`  
   **Vorgeschlagener Ersatz:**  
   `Drag&nbsp;&amp;&nbsp;Drop`  
   *(Begründung: Das kaufmännische Und steht unescaped im sichtbaren HTML-String und rendert invalides HTML; vgl. Z. 70 im Englischen mit `drag &amp; drop`).*

5. **Datei:** `apps/web/src/guide-content.ts`  
   **Stelle:** Z. 56 (Abschnitt `Projektdateien`)  
   **Typ:** 6 (HTML-Entity-Fehler)  
   **Schweregrad:** MITTEL  
   **Aktueller Text:**  
   `(auch per Datei/Drag&nbsp;&&nbsp;Drop)`  
   **Vorgeschlagener Ersatz:**  
   `(auch per Datei/Drag&nbsp;&amp;&nbsp;Drop)`  
   *(Begründung: Wiederholung des unescaped `&` im HTML-String; vgl. Z. 110 mit `drag &amp; drop`).*

6. **Datei:** `apps/web/src/guide-content.ts`  
   **Stelle:** Z. 12, 15, 17, 18, 21, 22, 25, 31, 32, 33, 34, 35, 43, 56  
   **Typ:** 4 (Deutsche Typografie: falsche schließende Anführungszeichen)  
   **Schweregrad:** MITTEL  
   **Aktueller Text:**  
   Fast alle Anführungen öffnen typografisch mit `„`, schließen aber mit geradem ASCII-Quote `"`, z.&nbsp;B.:  
   - Z. 12: `(„Als Strahl-M² übernehmen")`  
   - Z. 15: `„In Strahlengang übernehmen"`  
   - Z. 17: `und „übernehmen")`  
   - Z. 18: `„Als Strahl übernehmen"`  
   - Z. 21: `„Ideal"` sowie `„Echte Flächen (TEA)"`  
   - Z. 22: `Amber „SAMPLING-GRENZE"`  
   - Z. 25: `Klick auf „Analyse starten"`  
   - Z. 31: `„Kampagnendateien wählen"`  
   - Z. 32: `„Frames beobachten"`  
   - Z. 33: `„Kampagne fitten"`  
   - Z. 34: `„Als Messquelle übernehmen"`  
   - Z. 35: `„Bundle exportieren" / „Bundle importieren"`  
   - Z. 43: `„Echte Flächen"`  
   - Z. 56: `„JSON exportieren"` und `„JSON importieren"`  
   **Vorgeschlagener Ersatz:**  
   Durchgehend korrekte deutsche schließende Anführungszeichen `“` (U+201C) verwenden:  
   `„Als Strahl-M² übernehmen“`, `„In Strahlengang übernehmen“`, `„übernehmen“)`, `„Als Strahl übernehmen“`, `„Ideal“`, `„Echte Flächen (TEA)“`, `„SAMPLING-GRENZE“`, `„Analyse starten“`, `„Kampagnendateien wählen“`, `„Frames beobachten“`, `„Kampagne fitten“`, `„Als Messquelle übernehmen“`, `„Bundle exportieren“ / „Bundle importieren“`, `„Echte Flächen“`, `„JSON exportieren“`, `„JSON importieren“`.

7. **Datei:** `apps/web/src/guide-content.ts`  
   **Stelle:** Z. 24 (Abschnitt `Bildanalyse`)  
   **Typ:** 4 (Deutsche Sprachqualität: Bruch des unpersönlichen Stils / direkte Anrede)  
   **Schweregrad:** MITTEL  
   **Aktueller Text:**  
   `aus euren Hintergrund-Referenzrechtecken, falls vorhanden, sonst aus einem schmalen Randrahmen um die ROI.`  
   **Vorgeschlagener Ersatz:**  
   `aus etwaigen Hintergrund-Referenzrechtecken, sonst aus einem schmalen Randrahmen um die ROI.`  
   *(Begründung: Die direkte Duz-Anrede „euren“ bricht den unpersönlichen technischen Stil des Produkts).*

8. **Datei:** `apps/web/src/guide-content.ts`  
   **Stelle:** Z. 40 (Abschnitt `Rückrechnung durch eine Messstrecke`)  
   **Typ:** 3 (Fester Fachbegriff verletzt) & 1 (Bedeutung verfälscht)  
   **Schweregrad:** HOCH  
   **Aktueller Text:**  
   `Für Ergebnisse mit Jitter lautet die Antwort „unbestimmt“, weil dieser Pfad noch nicht kalibriert ist.`  
   *(Vgl. EN Z. 94: `For delivered products that include jitter, it answers “undetermined” because that path is not calibrated yet.`)*  
   **Vorgeschlagener Ersatz:**  
   `Für gelieferte Produkte, die Jitter enthalten, lautet die Antwort „unbestimmt“, weil dieser Pfad noch nicht kalibriert ist.`  
   *(Begründung: Fester Produktbegriff: „delivered product“ = „geliefertes Produkt“ (nicht „Ergebnis“). Die deutsche Übersetzung unterschlägt die exakte Produktebene).*

9. **Datei:** `apps/web/src/guide-content.ts`  
   **Stelle:** Z. 40 (DE) & Z. 94 (EN) (Abschnitt `Rückrechnung durch eine Messstrecke` / `Back-calculation through a measurement train`)  
   **Typ:** 3 (Inkonsistente Fachbegriffe)  
   **Schweregrad:** MITTEL  
   **Aktueller Text:**  
   DE: `Das Gate prüft die Kreuzmomente aller Ebenen gemeinsam...`  
   EN: `The gate checks the cross moments of all planes jointly...`  
   **Vorgeschlagener Ersatz:**  
   DE: `Das Kopplungs-Gate prüft die Kreuzmomente aller Ebenen gemeinsam...`  
   EN: `The coupling gate checks the cross moments of all planes jointly...`  
   *(Begründung: Der gewählte Produktbegriff lautet „Kopplungs-Gate“ / „coupling gate“ (siehe Z. 54 & Z. 108 sowie `caustic.md`). Die unbestimmte Bezeichnung „Das Gate“ ist uneinheitlich).*

10. **Datei:** `apps/web/src/guide-content.ts`  
    **Stelle:** Z. 42 (Abschnitt `Grenzen — ehrlich`)  
    **Typ:** 4 (Deutsche Sprachqualität: wörtlicher Anglizismus & Zahlenformat)  
    **Schweregrad:** NIEDRIG  
    **Aktueller Text:**  
    `(hohe NA ≫ 0.1–0.2 ist außerhalb)`  
    **Vorgeschlagener Ersatz:**  
    `(hohe NA ≫ 0,1–0,2 liegt außerhalb des Gültigkeitsbereichs)`  
    *(Begründung: „ist außerhalb“ ist ein holpriges wörtliches Lehngut von „is out of scope“. Zudem Dezimalkomma im Deutschen).*

11. **Datei:** `apps/web/src/guide-content.ts`  
    **Stelle:** Z. 165 (`renderGuideMarkup`, Fußzeile)  
    **Typ:** 2 (Unübersetztes Deutsch auf englischer Seite)  
    **Schweregrad:** MITTEL  
    **Aktueller Text:**  
    `<a href="${links.impressum}" class="lg-foot-link">Impressum</a>`  
    **Vorgeschlagener Ersatz:**  
    `<a href="${links.impressum}" class="lg-foot-link">${lang === 'de' ? 'Impressum' : 'Legal notice'}</a>`  
    *(Begründung: In der englischen Guide-Ansicht steht im Footer fest codiert deutsches „Impressum“, während ModeForge sonst durchgehend „Legal notice“ nutzt).*

12. **Datei:** `apps/web/de/index.html`  
    **Stelle:** Z. 8–10 (`meta name="description"`)  
    **Typ:** 4 (Bruch des unpersönlichen Stils) & 3 (Inkonsistente Fachbegriffe)  
    **Schweregrad:** MITTEL  
    **Aktueller Text:**  
    `content="Entwerfen Sie Gaußsche Laser-Strahlengänge im Browser mit paraxialer ABCD-Ausbreitung, Pulsfluenz, Optimierer, ZMX/AGF-Import, M²-Fit und skalarer Feldbeugung. Analysieren Sie Kamerabilder von Strahlprofilen mit Momentenbreiten und Gauß- sowie Super-Gauß-Anpassungen; das Werkzeug zeigt Warnungen und seine Grenzen."`  
    **Vorgeschlagener Ersatz:**  
    `content="Gaußsche Laser-Strahlengänge im Browser entwerfen: mit paraxialer ABCD-Propagation, Pulsfluenz, Zweilinsen-Optimierer, ZMX/AGF-Import, M²-Fit und skalarer Feldbeugung. Kamerabilder von Strahlprofilen mit Momentenbreiten sowie Gauß- und Super-Gauß-Fits auswerten — das Werkzeug zeigt Warnungen und seine Grenzen."`  
    *(Begründung: „Entwerfen Sie...“ und „Analysieren Sie...“ verstoßen gegen den unpersönlichen Stil. Zudem fehlte „Zweilinsen-“ beim Optimierer, und „ABCD-Propagation“ ist der im Produkt etablierte Begriff).*

13. **Datei:** `apps/web/de/index.html`  
    **Stelle:** Z. 55 (JSON-LD `description`)  
    **Typ:** 1 (Fehlende Information / Bedeutungsunterschied) & 3 (Terminologie)  
    **Schweregrad:** HOCH  
    **Aktueller Text:**  
    `"description": "Kostenlose Open-Source-Arbeitsumgebung im Browser für Laser-Strahlengänge, Gaußstrahl-Ausbreitung, Pulsfluenz, gemessene Strahlprofile, skalare Feldpropagation und Kamera-Bildanalyse."`  
    *(Vgl. EN `index.html` Z. 56: `"Free open-source browser workbench for laser beamline calculations, Gaussian beam propagation, pulse fluence, measured beam fitting, gated caustic image-stack campaigns, scalar field propagation and camera beam-image analysis."`)*  
    **Vorgeschlagener Ersatz:**  
    `"description": "Kostenlose quelloffene Browser-Workbench für Laser-Strahlengänge, Gaußstrahl-Propagation, Pulsfluenz, Messstrahl-Fit, gated Kaustik-Kampagnen aus Bildstapeln, skalare Feldpropagation und Kamera-Strahlprofilanalyse."`  
    *(Begründung: Im deutschen JSON-LD fehlen die „gated Kaustik-Kampagnen aus Bildstapeln“ vollständig. Zudem wurde „measured beam fitting“ unzutreffend mit „gemessene Strahlprofile“ statt „Messstrahl-Fit“ übersetzt).*

14. **Datei:** `apps/web/de/guide.html`  
    **Stelle:** Z. 22 (`meta property="og:description"`)  
    **Typ:** 4 (Bruch des unpersönlichen Stils)  
    **Schweregrad:** MITTEL  
    **Aktueller Text:**  
    `content="So verwenden Sie den Strahlengang-Designer, Optimierer, ZMX-Import, M²-Fit, Feldmodus und die Bildanalyse – einschließlich ihrer Annahmen und Grenzen."`  
    **Vorgeschlagener Ersatz:**  
    `content="Anleitung für den ModeForge-Strahlengang-Designer, Optimierer, ZMX-Import, M²-Fit, Feldmodus und die Bildanalyse – einschließlich Annahmen und Grenzen."`  
    *(Begründung: „So verwenden Sie...“ verstößt gegen den unpersönlichen Produktstil).*

15. **Datei:** `apps/web/workbench.html`  
    **Stelle:** Z. 46 (Fußzeilen-Links)  
    **Typ:** 2 (Unübersetztes Deutsch im englischen Text)  
    **Schweregrad:** NIEDRIG  
    **Aktueller Text:**  
    `<p>Learn more: <a href="./">Overview</a>, <a href="guide.html">Guide</a>, <a href="de/">Deutsch</a>, <a href="impressum.html">Impressum</a>, <a href="datenschutz.html">Privacy</a>.</p>`  
    **Vorgeschlagener Ersatz:**  
    `<p>Learn more: <a href="./">Overview</a>, <a href="guide.html">Guide</a>, <a href="de/">Deutsch</a>, <a href="impressum.html">Legal notice</a>, <a href="datenschutz.html">Privacy</a>.</p>`  
    *(Begründung: In der rein englischen Navigationszeile muss der Link „Legal notice“ statt „Impressum“ heißen).*

16. **Datei:** `apps/web/public/404.html`  
    **Stelle:** Z. 46 (Navigation)  
    **Typ:** 2 (Sprachmischung in Navigation)  
    **Schweregrad:** NIEDRIG  
    **Aktueller Text:**  
    `<a href="https://modeforge.rholabs.de/">Start</a>`  
    **Vorgeschlagener Ersatz:**  
    `<a href="https://modeforge.rholabs.de/">Home</a>` *(oder: `Overview`)*  
    *(Begründung: Der Link führt zur englischen Hauptseite, trägt aber die deutsche Beschriftung „Start“, während daneben separat „Deutsch“ verlinkt ist).*

17. **Datei:** `docs/guide/caustic.md`  
    **Stelle:** Z. 7 (Abschnitt `What the Caustic tab does`)  
    **Typ:** 2 (Deutsche Typografie in englischem Text) / 5 (Englische Typografie)  
    **Schweregrad:** MITTEL  
    **Aktueller Text:**  
    `The **Caustic** workbench tab (mode badge „CAUSTIC · MEASURED“)`  
    **Vorgeschlagener Ersatz:**  
    `The **Caustic** workbench tab (mode badge “CAUSTIC · MEASURED”)`  
    *(Begründung: Im englischen Fließtext wurden deutsche öffnende Gänsefüßchen unten `„` verwendet).*

18. **Datei:** `docs/guide/caustic.md`  
    **Stelle:** Z. 19 (Abschnitt `Honest limits`, Punkt `Frame gates`)  
    **Typ:** 5 (Englische Sprachqualität: britisches Englisch statt dominantem US-Englisch)  
    **Schweregrad:** NIEDRIG  
    **Aktueller Text:**  
    `in every null realisation, the noise model refits the background`  
    **Vorgeschlagener Ersatz:**  
    `in every null realization, the noise model refits the background`  
    *(Begründung: Die dominierende Rechtschreibung des Produkts ist US-Englisch; „realisation“ mit „s“ weicht davon ab).*

19. **Datei:** `docs/guide/caustic.md`  
    **Stelle:** Z. 31 (Abschnitt `Was der Kaustik-Reiter tut`)  
    **Typ:** 4 (Deutsche Sprachqualität: falsches grammatikalisches Geschlecht)  
    **Schweregrad:** MITTEL  
    **Aktueller Text:**  
    `ein skaliertes quadratisches Fit liefert Taillenparameter und M² je Achse.`  
    **Vorgeschlagener Ersatz:**  
    `ein skalierter quadratischer Fit liefert Taillenparameter und M² je Achse.`  
    *(Begründung: „Fit“ ist im Deutschen maskulin („der Fit“), nicht neutral).*

20. **Datei:** `docs/guide/caustic.md`  
    **Stelle:** Z. 38 (Abschnitt `Ablauf`, Punkt 4 `Als Messquelle übernehmen`)  
    **Typ:** 3 (Fester Fachbegriff verletzt)  
    **Schweregrad:** HOCH  
    **Aktueller Text:**  
    `Für die Rückrechnung durch einen Messaufbau, bei dem die Quelle hinter einer später entfernten Optik liegt, ...`  
    *(Vgl. EN Z. 14: `For back-calculation through a measurement train...`)*  
    **Vorgeschlagener Ersatz:**  
    `Für die Rückrechnung durch eine Messstrecke, bei der die Quelle hinter einer später entfernten Optik liegt, ...`  
    *(Begründung: Vorgegebener fester Fachbegriff: „measurement train“ = „Messstrecke“ (NICHT „Messaufbau“)).*

21. **Datei:** `docs/guide/caustic.md`  
    **Stelle:** Z. 47 (Abschnitt `Grenzen — ehrlich`, Punkt `Browser-Budget`)  
    **Typ:** 4 (Deutsche Sprachqualität: wörtlicher Anglizismus / Calque)  
    **Schweregrad:** MITTEL  
    **Aktueller Text:**  
    `Gepinnte Performance-Umhüllungen stehen in [docs/theory/caustic.md](../theory/caustic.md).`  
    *(Vgl. EN Z. 23: `pinned performance envelopes`)*  
    **Vorgeschlagener Ersatz:**  
    `Festgelegte Performance-Grenzen stehen in [docs/theory/caustic.md](../theory/caustic.md).`  
    *(Begründung: „Gepinnte Performance-Umhüllungen“ ist eine unnatürliche wörtliche Lehnübersetzung von „pinned performance envelopes“).*

---

### Zusammenfassung der Befunde nach Dateien

| Datei | Anzahl Befunde | Betroffene Typen |
| :--- | :---: | :--- |
| `apps/web/src/landing-content.ts` | **3** | Typ 2 (2×), Typ 4 (1×) |
| `apps/web/src/guide-content.ts` | **8** | Typ 1 (1×), Typ 2 (1×), Typ 3 (2×), Typ 4 (3×), Typ 6 (2×) |
| `apps/web/index.html` | **0** | *(Referenzbasis für EN Landing-Page)* |
| `apps/web/de/index.html` | **2** | Typ 1 (1×), Typ 3 (2×), Typ 4 (1×) |
| `apps/web/guide.html` | **0** | *(Referenzbasis für EN Guide-Page)* |
| `apps/web/de/guide.html` | **1** | Typ 4 (1×) |
| `apps/web/workbench.html` | **1** | Typ 2 (1×) |
| `apps/web/public/404.html` | **1** | Typ 2 (1×) |
| `docs/guide/caustic.md` | **5** | Typ 2 (1×), Typ 3 (1×), Typ 4 (2×), Typ 5 (2×) |
| **Gesamt** | **21** | |

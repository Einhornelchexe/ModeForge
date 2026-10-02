# Bestätigungsrunde Stufe 5 v3, Abschnitt 5a — Opus 5.5, 2026-09-24

Geprüft: `Plan/MESSSTRECKE_RUECKRECHNUNG_STUFE5 v3.md`, nur `### 5a — Kampagnenwechsel`, auf `e067a6b` (abgelöster Worktree, lesend). Beauftragt vom Orchestrierung-Manager, weil Codex-Konto 2 (Sol 6) bis 2026-09-25 02:39 am Nutzungslimit war (Betreiber-Freigabe: Opus 5.5 oder Sol 6).

**Urteil: NEEDS-FIXES** (HIGH-1). Sols HIGH/MEDIUM der Vorrunde sind auf Planebene geschlossen; das Inventar der wartenden Schreiber ist vollständig und stimmt (jede Warte-, Timer- und Rückrufstelle in `main.ts` geprüft; `state.ts` ohne asynchrone Schreiber).

## Befunde

**HIGH-1 — Propagation an G gebunden, ohne neu geplant zu werden → falsches Envelope bleibt dauerhaft sichtbar.** Plan v3:71, :86, :90, :94. Code `main.ts:1646`–`:1648` (`syncCausticPropagation` setzt bei neuem Schlüssel nur `lastCausticPropagationKey` und plant; altes Envelope bleibt). Ablauf: Linse ändern → Lauf K2 → „Abbrechen" (`views/caustic.ts:1420` → `main.ts:3126`) → G steigt → AbortError-Antwort verworfen → E(K1) bleibt bei Schlüssel K2; jede weitere Synchronisierung endet an der Abkürzung `:1646`; die Aperturtabelle zeigt Kappungswerte von K1 für die neue Linse. Heute korrekt (`:1531`–`:1533`, `:1539`, `:1612`). Gleiche Wirkung bei Pitch-, Wellenlängen-, Zeilen-, Trainänderung, Dateiaufnahme, Kampagnenimport während eines Laufs; ein vor dem G-Wechsel geplanter Timer verfällt. 5-S3 würde den Fehler festschreiben. Behebung: Propagation hängt am Projekt, nicht an der Kampagne — nur an P, Eingangsidentität und Besitzer binden; jeder Übergang, der einen Lauf verwirft oder `envelope` leert (Abbruch, Kampagnenimport `:1910`, Rollback), setzt den Schlüssel auf null und synchronisiert neu. Probe: Abbruch bzw. Pitchänderung während K2 bei vorhandenem E(K1) → danach nie E(K1).

**MEDIUM-1 — Viewerphase bleibt auf „render".** v3:90–91 räumen nur Cache, Pins, Posted-ID; `main.ts:4123` setzt `viewerPhase:"render"`, Entwertung kehrt still zurück (`:4127`, `:4137`). Erreichbar über Fit-Start oder kontextlosen Import während des Renderns (Importknopf nie gesperrt, `views/caustic.ts:1860`). Behebung: entwertender Übergang setzt `viewerPhase:"idle"` und schließt den Viewer wie `state.ts:790`–`:797`.

**MEDIUM-2 — Ein globales G verwirft legitime Arbeit still (v3:86).** Nicht busy-gesperrte Auslöser: Dateiwahl/Drop (`views/caustic.ts:1838`–`:1842`, `main.ts:6136`–`:6143`) verwirft laufende Beobachtung/Aufnahme; „Quelle aus Datei" (`main.ts:3088`) und Optikimport (`views/measurement-train.ts:483`) verwerfen Beobachtung/Fit, obwohl sie beides nicht berühren; Trainfeld-Änderung (`main.ts:3121`) verwirft laufenden Fit; Wellenlänge/z_ref (`state.ts:845`–`:846`) verwerfen laufende Beobachtung, obwohl Beobachtungen davon unabhängig sind (`state.ts:759`–`:763`). Kein Hinweis an den Nutzer vorgesehen. Vorschlag: G-Starter auf Übergänge beschränken, die die betroffene Stufe wirklich ersetzen, oder konkurrierende Starts bei belegtem Busy benannt verweigern; verworfene Aufträge hinterlassen einen Hinweis.

**MEDIUM-3 — Reihenfolge und Testgeschirr.** (a) R12-Probe 5-S2-R braucht den Importstart aus R14; R05-Probe 5-S2 braucht R12, R14/R15, R16; R04-Probe braucht R16 → Importstart direkt hinter R02 ziehen, 5-S2 an R16 hängen. (b) Das Testgeschirr ist kein Bestandsmuster: Bestand lädt nur DOM-freie reine Helfer (`recovery-worker-identity.test.ts:109`–`:143`, `recovery-operator-path.test.ts:210`–`:242`); die 5a-Handler hängen an Modulvariablen, `S`, `rerender` (DOM), document, `window.confirm`, CSS, Worker, IntersectionObserver, setTimeout, Date und 28 Importen. Das Geschirr hat keine eigene Region, keinen Besitzer, kein Budget. „Scheitert auf `8c4e02b`" ist mit Markerextraktion nicht ausführbar (keine Marker) → ein Commit nur mit Marker-Kommentaren oder Extraktion per Funktionsname.

**LOW** — L1 neuere Propagation muss das Busy einer älteren übernehmen dürfen (`:1570`); L2 Fortschritt eines älteren Exports bei X-Wechsel ohne Aufräumer (`:1707`, `:1756`); L3 R09-Stellenliste unvollständig (`:1158`–`:1162`, `:4839`–`:4875`, `:4888`–`:4938`, `:5599`–`:5609`) oder in `invalidateCaustic`/`setCausticRowsIncluded` bündeln; L4 `applyCausticHandoff` (`:1370`–`:1396`) in keiner Region; L5 `openCausticFrameInAnalyzer` liest nach dem Warten aktuelle Kampagnenaussagen (`:4188`–`:4197`) → vor dem Warten fassen; L6 Kampagnenimport leert `envelope` (`:1910`) ohne Neuplanung (Teil von HIGH-1); L7 „gestartete Propagation B" in 5-S5 produktiv unerreichbar (`:1873`–`:1916` synchron) → als defensiv kennzeichnen, real ist der Timer-Fall; L8 „exakte C/M/R-Werte" verleitet zum Nachbau der Tupel → Entscheidungen und Folgezustände prüfen.

## Tests

5-S1, 5-S2-R, 5-S4, 5-S5 (Timer-Fall), 5-S6 scheitern vorher und bestehen nachher am beobachtbaren Zustand; Positivfälle in 5-S2 sind Regressionsschutz; 5-S3 zementiert in heutiger Form HIGH-1, MEDIUM-1, MEDIUM-2.

## Zuschnitt

Reihenfolge R01…R20 bis auf MEDIUM-3a stimmig; `state.ts`-Vorschritt und Testgeschirr sind nicht nummeriert und passen kaum in 24 Schritte. **Für `main.ts` ist DeepSeek nicht realistisch** (260 030 Bytes, ~65–75k Ausgabe-Tokens je Komplettschreibung, zwanzigmal; `Plan/PACK1_IMPL_TRAIL.md:319`: `main.ts` ging schon einmal an Opus). **Zurückstellbar ohne offenen Befund:** R19, R20 und der W-Teil von R02, sofern der gemeinsame Übergang V immer erhöht, Cache/Pins/Posted-ID leert und den Viewer schließt (vorhandene V-Wächter reichen; kein erreichbarer verspäteter Schreiber einer alten Workerinstanz belegt: Warteliste geleert `:1043`, Request-IDs monoton `:1060`); die Exportgeneration X aus R13. **Nicht zurückstellbar:** R09, R17, R18.

**Nicht geprüft (laut Reviewer):** Browser/E2E, ob `terminate()` noch Nachrichten zustellt, Werkzeug-Interna, volle Suite/Typprüfungen, 5b/5c.

## Adjudikation durch den Orchestrierung-Manager

Alle Befunde angenommen. Die Überarbeitung (5a v4) ist Planarbeit und geht an GPT-6 Astra, sobald Codex-Konto 2 wieder frei ist. Bauweg für `main.ts`: nicht über DeepSeek (bestätigt: Volltext-Schreiben, Dateigröße, Scanner); Vorschlag an den Betreiber: Opus-Agenten mit gezielten Edits, seriell je Region.

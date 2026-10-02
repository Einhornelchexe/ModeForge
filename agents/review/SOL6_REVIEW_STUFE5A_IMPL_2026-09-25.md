# Sol 6 (xhigh) — Implementierungsreview Stufe 5a und M1-Nachschärfung (2026-09-25)

Modell `gpt-6-sol`, Denkstufe xhigh, Codex-Konto 1, lesende Sandbox, Baum `9c82939` (detached Worktree). Auftrag: `scratchpad/sol6_5a_impl_review_brief.md`. Wörtliche Ausgabe:

---

**Urteil: NEEDS-FIXES.** Baumprüfung bestanden: `package.json` nennt `modeforge`, HEAD ist `9c82939`. Keine Datei geändert; `git status --short` ist leer.

1. **M1 — trägt mit LOW-Befund.** Die dateilose Gegenprobe ergab nach 5 % Frameänderung eine neue Gruppen-, Kampagnen- und Fitkennung. Die vorgegebene alte Kampagnenkennung blockiert beide Fitachsen; Evidenz ohne optionale Fitkennung bindet nicht (`campaign-fingerprint-mismatch`, Urteil `undetermined`). Beleg: `packages/caustic/src/fit.ts:665–680`, `packages/caustic/src/recovery-coupling.ts:508–516`; außerdem 6/6 Identitätstests grün. **LOW:** Ein vom Fit ausgeschlossener `blocked`-Nominalkörper wird nicht gegen Frames reaggregiert. Eine dateilose Probe ohne zugehörige Framegruppe ergab `bound:true`; er beeinflusst keine verwendeten Fitmomente. Beleg: `fit.ts:597–615`, `recovery-coupling.ts:470–478`.

2. **Ersetzungstabelle — trägt.** `apps/web/src/state.ts:987–1015` bildet die Ticket- und Verwerfungsregeln ab. `observation-commit` verwirft Fit/Recovery und setzt P zurück; `campaign-commit` ersetzt die anderen Aufträge und setzt P zurück. Strahlengangänderungen synchronisieren P bei erhaltenem Messzustand (`main.ts:5133–5146`). Der entschiedene Presetfall behält die Messkampagne und ersetzt die Aufträge (`main.ts:5178–5200`); das ist die benannte Abweichung vom Planwortlaut.

3. **Besitz und Tickets — trägt nicht. HIGH:** Beim Import liegt das erste `rerender()` *vor* dem `try` (`main.ts:2242–2252`). Eine ausgeführte dateilose Probe mit dem echten extrahierten Handler und einem Renderfehler zeigte: Promise verworfen, Import-Busy samt Besitzer bleibt stehen, R16 rollt nicht zurück. **MEDIUM, nur gelesen:** Derselbe Start-Renderpfad kann Busy bei Aufnahme, Beobachtung und Fit verwaisen lassen (`main.ts:1424–1429`, `1464–1481`, `1553–1596`). Die geprüften Fortsetzungen nach `await` in R10–R13 und R17–R18 prüfen sonst Tickets/Besitzer; eine fremde Busy-Freigabe fand ich dort nicht.

4. **Propagation — trägt für die geprüften Projektpfade.** Timer tragen P und Eingangsidentität; Rückgaben prüfen gesendete, zurückgegebene und aktuelle Identität (`main.ts:1865–1882`, `1906–1919`). Der Gleichheitskurzschluss verlangt eine passende Envelope-Zuordnung oder aktuelle Planung (`main.ts:1974–2017`). Projektänderungen laufen über `setProject`/`switchProject`; beim Rollback folgt auf die Wiederherstellung der P-Reset mit Sync (`main.ts:2487–2494`). Die Regionstests hierzu konnten nicht ausgeführt werden.

5. **Rollback — trägt nicht vollständig.** Für Fehler *im* `try` restauriert R16 nur den aktuellen Import, übernimmt keine Snapshot-Tickets oder Laufzeitbesitzer und setzt Viewer, Envelope, Fehler und `bundleNote` wie gefordert (`state.ts:1180–1205`, `main.ts:2476–2503`). Der unter Punkt 3 ausgeführte Start-Renderfehler erreicht diesen Rollback nicht.

6. **Tests — trägt nicht vollständig.** Der Harness extrahiert echte markierte Handler und ersetzt deren äußere Abhängigkeiten; er baut die Übergänge nicht nach (`tests/unit/campaign-transition-harness.ts:1252–1261`). Der geforderte Lauf von `recovery-campaign-transition.test.ts` scheiterte bereits beim Harness-Start an `mkdtemp`/`EPERM` in der lesenden Sandbox (`campaign-transition-harness.ts:1268`), also vor einer Verhaltensprobe. `campaign-state-transitions.test.ts` bestand **22/22**. Die Planprobe **5-S3** ist nicht als vollständige Wartepunktmatrix ausgewiesen; Regionsproben decken Teile ab, der Start-Renderpfad aus Punkt 3 bleibt offen (Plan: `…STUFE5 v4.md:176–177`).

7. **Frische Suche — trägt mit MEDIUM-Befund.** **MEDIUM:** Zwei gleichzeitige Bildanalyse-Übergaben können sich überholen: Der ältere Handler schreibt nach `await loadImageFile` seinen gefassten Patch auf das inzwischen geladene neuere Bild (`main.ts:5065–5070`). Die ausgeführte dateilose Probe mit dem echten R21-Handler ergab Bild **B** mit Patch **A**; der R21-Test prüft nur einen Kampagnenwechsel während eines einzelnen Ladevorgangs (`recovery-campaign-transition.test.ts:3137`). Determinismus-/Digest- und Reason-Text-Tests bestanden **8/8**; `git diff --check` ist leer. Keine neue Normbezeichnung oder beschädigte deutsche Anzeigezeichen gefunden; EN/DE-Texte enthalten echte Umlaute. Die geprüfte Oberfläche ruft die Paketfunktionen für Fachrechnungen auf.

**Nicht geprüft:** Die 79 Regionstests konnten wegen der Schreibsperre des Harness nicht laufen. Kein Server- oder Browsertest; übrige Tests außerhalb der genannten Stichproben wurden nicht ausgeführt.

---

## Einordnung durch den Manager

| Befund | Stufe | Urteil | Beleg |
|---|---|---|---|
| Start-Render vor dem `try` beim Bündelimport | HIGH | GÜLTIG | `main.ts:2251` (`rerender()` nach `startCausticJob("I")`, vor dem `try`) — am Code gelesen |
| Dasselbe Muster bei Aufnahme/Beobachtung/Fit | MEDIUM | GÜLTIG (Aufnahme gelesen: `main.ts:1428`), übrige Starts im Fixauftrag vollständig geprüft | |
| Zwei Bildanalyse-Übergaben überholen sich | MEDIUM | GÜLTIG | `main.ts:5065–5070`: nach `await loadImageFile` keine Prüfung, ob `S.img` noch das eigene Bild ist |
| `blocked`-Nominalkörper nicht reaggregiert | LOW | an 5b (Bahn E) übergeben | |
| 5-S3 nicht als Wartepunktmatrix ausgewiesen | — | angenommen: Nachweisdatei `agents/review/STUFE5A_SCHREIBERINVENTAR_NACHWEIS_2026-09-25.md` | |

Die 79 Regionstests liefen in Sols lesender Sandbox nicht (`mkdtemp` → `EPERM` im Geschirr); beim Manager laufen sie grün. Für die nächste Codex-Runde braucht das Geschirr ein beschreibbares Temp-Verzeichnis.

# Review der Nacharbeiten und Bestätigungsrunde 5a v4 — GPT-6 Sol (xhigh, Codex-Konto 1), 2026-09-25

Teil A auf `676b020` (Commits `3bad7d5`, `df30474`, `676b020`); Teil B: Abschnitt 5a v4 (jetzt in `Plan/MESSSTRECKE_RUECKRECHNUNG_STUFE5 v4.md`). Lesend, abgelöster Worktree. Die Dateilinks zeigen auf temporäre Worktree-/Scratchpad-Pfade; Zeilen gelten für `676b020` bzw. den 5a-v4-Text.

## Adjudikation durch den Orchestrierung-Manager

| Befund | Entscheidung | Folge |
|---|---|---|
| A-HIGH: `fitAggregatedCampaign` übernimmt vorgegebenen `campaignFingerprint` ungeprüft; `fitFingerprint` der Evidenz optional | **angenommen** | Opus-Nacharbeit: Fit rechnet die Kampagnenkennung stets selbst und verweigert eine abweichende Vorgabe; Gegenprobe als Test |
| A-1: Ersatzgrund `conditioning-blocked` ohne belegte Sperre im Dateiladepfad (`:479`, `:521`, `:537`) | **angenommen** | Opus-Nacharbeit |
| A-LOW: fremde `blocked`-Nominalgruppe still ignoriert | **angenommen** | Opus-Nacharbeit: Evidenz mit Nominalgruppen, die der Fit nicht kennt, benannt ablehnen |
| A-LOW: Paket-Reason-Renderer ohne EN/DE für `conditioning-edges-unidentified` | **angenommen** | Opus-Nacharbeit |
| A-2: Zusatzbedingung, vier Paare N = 204–207 | **bestätigt** | — |
| B-MEDIUM: R04 verlangt volle 5-S7 vor R09/R15 | **angenommen, vom Manager im Plan umgesetzt** | R04 prüft lokal P/Envelope (Linsenänderung, Abbruch); volle 5-S7 (Pitch, Kampagnenimport) nach R15 |
| B: kein HIGH | **5a baufreigegeben** | Bau nach Plan v4, Bauweg Opus gezielt je Region |

## Bericht (wörtlich)

## Teil A — **NEEDS-FIXES**

1. **Trägt nicht vollständig.** Die Rangregel verwendet Vollstichprobenränge und Überlebendenränge `L − r` und `U`; q16/q84 folgen derselben Regel. Der Warncode wird bei einer belegten Konditionssperre ausgelöst, und der API-Pfad erfindet bei `result.ok === false` keine Kondition. Im Dateiladepfad können jedoch Ersatzgründe `conditioning-blocked` ohne belegte Konditionssperre entstehen ([bundle-interpretation.ts](<packages/caustic/src/bundle-interpretation.ts:479>), nochmals in den Rückgaben bei Zeile 521 und 537).

2. **Trägt.** Die Zusatzbedingung ist sachgerecht: Bei `N = 2, r = 0` liegt der ungerundete untere Rang bei etwa `0,558`; erst die Rundung erzeugt Rang 1. Sie ändert die Freigabe bei 43 kleinen Vollstichprobenfällen ohne Verwurf, bei `N = 2048` nicht ([recovery-conditioning.ts](<packages/caustic/src/recovery-conditioning.ts:185>)). Die vier Paare `N = 204…207, r = 1` akzeptiere ich: Die dateilose Probe ergab jeweils Rang 1 unten; Entfernen des kleinsten oder größten Werts schließt die Vollstichprobenkanten **exakt, mit Toleranz 0**, ein. Bei `N = 2048` bleibt die Grenze `r = 37/38`.

3. **Trägt nicht vollständig.** Die 5-%- und ×1e9-Tests bestehen. Auch eine abweichende oberste `evidence.source` wird abgewiesen; ausgeschlossene beziehungsweise blockierte Gruppen steuern die verwendeten Fitgruppen nicht. **HIGH:** Der exportierte Fit-Aufruf übernimmt aber eine vorgegebene `campaignFingerprint` ungeprüft ([fit.ts](<packages/caustic/src/fit.ts:664>)); die optionale Evidenzangabe `fitFingerprint` darf fehlen ([recovery-coupling.ts](<packages/caustic/src/recovery-coupling.ts:397>)). Dateilose Gegenprobe: einen um 5 % veränderten Frame ehrlich neu aggregiert und gefittet, dem Fit die alte Kampagnenkennung vorgegeben und die optionale Fitkennung aus der unveränderten Evidenz entfernt. Ergebnis: andere tatsächliche Kampagne und anderer Fit, dennoch `bound:true` und `compatible-assumption`. Die regulären Fit- und Headless-Aufrufe übergeben diese Vorgabe nicht; eine vollständige Quellenaktivierung habe ich mit der Gegenprobe nicht nachgestellt.

4. **Trägt mit Befunden.** Deterministische Rang- und Digestproben sind grün; `git diff --check` ist leer. In den geprüften Änderungen fand ich keine neue Normbezeichnung und keinen fehlerhaften deutschen Testnamen. **LOW:** Ein zusätzliches fremdes, als `blocked` markiertes Nominalgroup-Objekt wird ignoriert und lässt das Urteil bestehen; es beeinflusst die verwendeten Gruppen nicht ([recovery-coupling.ts](<packages/caustic/src/recovery-coupling.ts:177>)). **LOW:** Der Paket-Reason-Renderer gibt `conditioning-edges-unidentified` in beiden Sprachen unverändert aus; die Web-Oberfläche hat eigene Übersetzungen ([recovery-warnings.ts](<packages/caustic/src/recovery-warnings.ts:73>)).

**Teststand:** 75 gezielte Tests bestanden. Ein weiterer CLI-Test brach vor seiner Aussage bei `mkdtemp` mit `EPERM` ab. Der Arbeitsbaum ist unverändert.

## Teil B — **NEEDS-FIXES**

HIGH-1, MEDIUM-1, MEDIUM-2 sowie L1–L8 sind im [Abschnitt 5a v4](<scratchpad/astra_5a_v4.md:8>) als Bauanforderungen geschlossen: Propagation hängt am Projekt, alte Envelopes werden synchron entfernt, der Viewer wird auf `idle` geräumt, und getrennte Tickets mit benannter Verweigerung ersetzen das globale G. Der Bauweg mit gezielten, seriellen Edits und eigenem Testgeschirr ist grundsätzlich ausführbar. Eine neue eigenständige HIGH sehe ich nicht.

**MEDIUM — MEDIUM-3 bleibt in der Probenreihenfolge offen:** R04 verlangt bereits die vollständige Probe 5-S7 ([v4:119](<scratchpad/astra_5a_v4.md:119>)). Deren Pitch- und Kampagnenimport-Übergänge kommen erst in R09 und R15; zugleich verbietet v4 Abhängigkeiten von späteren Regionen (Zeile 135). R04 sollte seine lokale P-/Envelope-Probe ausführen; die vollständige 5-S7 gehört hinter die benötigten Übergänge.

**Nicht geprüft:** vollständige Testsuite, Browserläufe, tatsächlicher CLI-Exit wegen `EPERM`, vollständige Quellenaktivierung der synthetischen Fit-Gegenprobe und eine Implementierung von 5a v4.
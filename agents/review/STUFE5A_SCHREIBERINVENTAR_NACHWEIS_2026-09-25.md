# Stufe 5a — Schreiberinventar: Nachweis je Warteposition (5-S3), 2026-09-25

Grundlage: Plan `Plan/MESSSTRECKE_RUECKRECHNUNG_STUFE5 v4.md`, Abschnitt 5a („Vollständiges Schreiberinventar", 5-S2-R, 5-S3, Abnahmesatz „Jede Inventarzeile erhält einen protokollierten Nachweis"). Anlass: Sol-6-Implementierungsreview `agents/review/SOL6_REVIEW_STUFE5A_IMPL_2026-09-25.md`, Punkt 6 („5-S3 ist nicht als vollständige Wartepunktmatrix ausgewiesen").

Stand: Zweig `pack1-evidence-strictness`, Basis `26150f3` plus F5a-Nacharbeit (Arbeitsbaum, nicht committet). Alle `main.ts`-Zeilen beziehen sich auf diesen Arbeitsbaum. Tests: `tests/unit/recovery-campaign-transition.test.ts`, Geschirr `tests/unit/campaign-transition-harness.ts` (echte markierte Handler, angehaltene Wartepunkte, keine Uhr).

Umfang: jedes `await` in den 5a-Regionen R10–R18 und R21, dazu die Timer- und Workerrückgaben von R03/R04 samt Dispatcher (`inv-dispatcher-*`, R02). Zusätzlich jede Startstelle, an der zwischen Busy-/Fortschrittsübernahme und dem schützenden `try` ein werfender Render lag (Tabelle B). Nicht Teil dieser Tabelle: die Viewer-Wartepunkte (`inv-viewer-thumbs`, `inv-viewer-frame`) mit ihren V-Wächtern (R19/R20 laut Plan zurückgestellt; V-Aufräumen belegt über `assertViewerClosed` in R01/R02/R10/R12/R16) und die Textdatei-Promises ohne Projektübernahme (`inv-text-drop`, `inv-text-import` außerhalb von R17).

## Testlegende

Bestand (vor diesem Auftrag):

| ID | Testname |
|---|---|
| T01 | `R10/a held file read: an import, a second capture or a running fit - a named refusal or a late return without effect` |
| T02 | `R10/the worker wait point: a late preflight answer of a replaced capture writes nothing and reads no further file` |
| T03 | `R10/a valid takeover is the capture-commit row: fit and recovery go, P is planned again, only replaced rows lose their frames` |
| T04 | `R00b/loads the marked handlers and runs one real observation round` |
| T05 | `R11/inclusion, override or pitch during a running observation: the replaced round posts no further frame and writes nothing` |
| T06 | `R11/wavelength and z_ref during a running observation: the round keeps its O ticket, busy and bar, and completes` |
| T07 | `R09/wavelength and z_ref during a running observation: it goes on and completes, fit and recovery go, P is planned again` |
| T08 | `R11/a start or an import during the observation names the observation, never another job` |
| T09 | `R12/5-S2-R: fit A held, bundle B imported - A's success, failure or abort leaves B exact; a fit B started meanwhile keeps busy and bar` |
| T10 | `R12/a current fit takes fit and ensemble as one pair and ends without an orphaned busy, also when its render fails` |
| T11 | `C5a/a fit that adopts nothing leaves the draft's owner as it was` |
| T12 | `R13/a second export while the first saves is refused by name and touches nothing; so is an export on a foreign bar` |
| T13 | `R13/a capture or an observation during the export takes its bar at once; the snapshot is saved, a late note or error writes nothing` |
| T14 | `R13/an old export clears no foreign bar: a fit or a propagation that took over keeps busy and bar` |
| T15 | `R13/a campaign power change is no transition: the export keeps its bar, saves its snapshot and reports it` |
| T16 | `R16/an export saving during a failed import gets no bar back; its save completes, its late note writes nothing, its run mark refuses a further export until then` |
| T17 | `R14/an overtaken import adopts nothing after its file read; the younger import stays exact` |
| T18 | `R14/a failed read of an overtaken import writes no error into the younger import` |
| T19 | `R14/an overtaking measurement commit leaves the waiting import nothing to adopt` |
| T20 | `R14/the current import runs as job I, adopts its bundle and gives busy back; a failed read rolls back` |
| T21 | `R16/5-S4: completed A with a running fit, import B fails at its read or its adoption - A comes back whole, the old fit answer writes nothing` |
| T22 | `R16/5-S5: import B plans P, then its render fails - B's held timer starts nothing, a started P(B) is refused even for A's inputs, only P(A) writes` |
| T23 | `R16/5-S6: two overlapping imports - the younger's rollback revives nothing of the older; the older's late answer, error or rollback writes nothing, also after an overtaking commit` |
| T24 | `R16/5-S2: a total refusal, or a readable campaign with a refused project part whose render fails - release, draft, source, confirmation and adoption of A come back` |
| T25 | `R17/a basis change while the decoding or the hash is out overtakes T; nothing of it is written` |
| T26 | `R17/a successful optic import replaces draft and recovery; observations and fit stay with their tickets` |
| T27 | `R18/JSON and bundle: a released source replaces project source and record; observations and fit stay, a foreign R goes, P follows` |
| T28 | `R18/a project commit while the file or the archive is read overtakes Q; nothing of it is written, a late failure neither` |
| T29 | `R18/a refusal, a declined question or a failed read ends Q with its own error; a yes adopts; busy always goes back` |
| T30 | `R21/a campaign change while the frame loads mixes nothing newer into the handoff` |
| T31 | `R03/an answer keeps a foreign bar; only the matching owner gives busy back` |
| T32 | `R03/an answer after P moved on or after a synced input change writes nothing` |
| T33 | `R03/an answer for inputs that changed without a sync is refused and the plan follows the screen` |
| T34 | `R04/a lens change removes E(K1) at once; abort re-plans and E(K1) never comes back` |
| T35 | `R04/an old answer after repeated syncs stays without effect; the newer run takes over the older run's busy` |
| T36 | `R04/a propagation never takes a foreign busy; a running fit keeps busy and bar through its answers` |
| T37 | `R04/a timer planned for K1 starts nothing once the project moved to K2 without a sync` |
| T38 | `R15/5-S7: after the K2 commit E(K1) never shows again - abort, pitch change and campaign import each plan P for K2 afresh` |
| T39 | `R02/a worker abort refuses the queue, frees its job's owner and moves V` |
| T40 | `R02/a worker abort leaves a job that never posts to the worker alone` |
| T41 | `R01/abort resets P and re-syncs it for the project on screen` |
| T42 | `R01/abort discards the running fit with its named notice, also while its request is queued` |
| T43 | `R11/the round's commit empties the envelope only through the P reset and its sync` |
| T44 | `R18/a source-ready interpretation handed over directly writes only under a current Q, and a current Q adopts it` |

Neu (dieser Auftrag, Präfixe `F5a/` und `S3/`):

| ID | Testname |
|---|---|
| N01 | `F5a/capture: a failing start render ends A with its own error - no busy, owner or bar is left, no file is read` |
| N02 | `F5a/observation: a failing start render ends O with its own error - no busy, owner or bar is left, no frame is posted or written` |
| N03 | `F5a/fit: a failing start render ends F with its own error - no busy, owner or bar is left, nothing is posted or taken over` |
| N04 | `F5a/bundle import: a failing start render rolls the current import back to its snapshot - A comes back, the fit its start replaced stays replaced, nothing is read` |
| N05 | `F5a/propagation: a failing start render is the run's own error under its P - the spinner goes back, nothing is posted, the next plan runs and writes` |
| N06 | `F5a/optic import: a failing start render ends T with its own error - no busy, owner or bar is left, the file is not read` |
| N07 | `F5a/source import: a failing start render ends Q with its own error - no busy, owner or bar is left, the file is not read, the project stays` |
| N08 | `F5a/export: a failing start render ends the export on its own bar with its error - bar and run mark are free, the next export saves` |
| N09 | `F5a/two overlapping analyzer handoffs: the older one puts no patch on the younger one's image, whichever load answers first` |
| N10 | `F5a/a drop or file pick in the analyzer during a handoff: the handoff's patch never lands on that image, neither at the load nor at the re-decode` |
| N11 | `S3/R10 file read: a current capture's failed read ends A with that error; a replaced capture's failed read writes nothing` |
| N12 | `S3/R10 between files: a capture replaced after its first file keeps that file's rows and posts no further file; a current one takes both files` |
| N13 | `S3/R10 R12 direct path: without a worker the job itself decides the core's answer under its ticket - a capture commits, a failing fit ends with its error` |
| N14 | `S3/dispatcher: a worker error message fails its own request's job with that error; a worker crash refuses the queue and frees the job that posted` |
| N15 | `S3/R10 R11 R12 worker wait: a current job whose worker answers with an error ends with that error and gives busy and the bar back` |
| N16 | `S3/R11 frame read: a round replaced while its frame is read posts and writes nothing, also when that read fails; a current round's failed read ends O with that error` |
| N17 | `S3/R13 save: a current export whose save fails reports that on its own bar and ends; the next export saves` |
| N18 | `S3/R14 archive read: an import overtaken while its archive is read adopts nothing, also when that read fails; a current one adopts after the held read` |
| N19 | `S3/R17 decoding and hash: a current optic import ends with its own error at either wait; an overtaken one's failure there writes nothing` |
| N20 | `S3/R18: a current source import whose JSON read fails ends Q with that error; an overtaken one's failed bundle or archive read writes nothing` |
| N21 | `S3/R21 load and re-decode: a failed load gets no patch, a failed re-decode starts no analysis; a first-page handoff completes without a re-decode` |

## Tabelle A — Wartepositionen

„Prüfung" nennt die Zeile, an der die Fortsetzung ihre Zuständigkeit prüft, bevor sie schreibt. „Erfolg" schließt die Pflicht-Positivkontrollen ein (gültige Arbeit schließt ab).

| Nr | Region | Warten (`main.ts`) | Prüfung danach | Zuständigkeit | Erfolg | Ablehnung / Überholung | Fehler | Stand |
|---|---|---|---|---|---|---|---|---|
| W01 | R10.1 | 1397 `await file.arrayBuffer()` (Dateilesen je Datei) | 1398 `causticOwnerCurrent(owner)` | Ticket A | T01 (zweite Aufnahme verweigert, erste schließt ab), T03 | T01 (Import ersetzt A während des Lesens; spätes Lesen ohne Wirkung) | N11 (aktuell: Fehler mit A-Besitzer, Freigabe; ersetzt: spätes Fehlschlagen schreibt nichts) | neu belegt |
| W02 | R10.1 | 1399 `await runCausticJob(preflight)` | 1400 `causticOwnerCurrent(owner)`; Übernahme erst danach (`capture-commit` 1405) | Ticket A | T03 | T02 (späte Antwort ok und fehlerhaft, keine weitere Datei) | N15 (aktuell: `ok:false` → Fehler, Freigabe, keine Datei registriert) | neu belegt |
| W03 | R10.1 | 1436 `await preflightCausticFile(...)` — Schleife zwischen Dateien (Kopf 1433) | 1398/1400 der nächsten Datei; `false` beendet die Schleife | Ticket A | N12 (zwei Dateien nacheinander, beide übernommen) | N12 (Abbruch nach der ersten Datei: deren Zeilen bleiben, zweite Datei wird nicht gepostet), T02 | N11 (gleicher `catch` 1440) | neu belegt |
| W04 | R11 | 1493 `await file.arrayBuffer()` (Framelesen) | 1494 `causticOwnerCurrent(owner)` | Ticket O | T04, T06 | N16 (Einschluss während des Lesens; Lesen gelingt oder scheitert — nichts gepostet, nichts geschrieben) | N16 (aktuell: Fehler mit O-Besitzer, Freigabe, keine Frames) | neu belegt |
| W05 | R11 | 1495 `await runCausticJob(observe)` | 1512 `causticOwnerCurrent(owner)`; Commit 1524 `observation-commit` mit eigenem Ticket | Ticket O | T04, T06; Positivkontrolle WL/z_ref: T06, T07 (O schließt ab) | T05 (späte Antwort ok und fehlerhaft), T08 | N15 (aktuell: `ok:false` → Fehler, Freigabe, kein weiterer Frame) | neu belegt |
| W06 | R11 | Schleife zwischen Frames (Kopf 1488) | 1494/1512 des nächsten Frames | Ticket O | T06 (drei Frames, WL/z_ref-Commits zwischen den Durchläufen), T07 | T05 („posts no further frame") | N15 (nach Fehlerantwort kein weiterer Frame) | neu belegt |
| W07 | R12 | 1603 `await runCausticJob(fit)` | 1604 `causticOwnerCurrent(owner)` | Ticket F | T10, T09 (Fit B) | T09 (Erfolg, Fehler, Abbruch spät) | T11 (Fehler angezeigt), N15 (zusätzlich Freigabe), T42 (Abbruch); Render nach Übernahme: T10 | belegt (Bestand), ergänzt |
| W08 | R13 | 2151 `await saveCausticBundle(...)` | 2172 `causticOwnerCurrent(owner)`; `catch` 2182 `showCausticError(message, owner)`; `finally` 2185 Laufmarke | eigener Fortschrittsbesitz `export` | T12, T15 | T13 (gespeichert/fehlgeschlagen nach Übernahme durch A/O), T14, T16 | N17 (aktuell: Fehler auf eigenem Balken, Balken frei, nächster Export speichert) | neu belegt |
| W09 | R13 | 2154 `picker`, 2155 `createWritable`, 2156 `write`, 2157 `close` im Speicher-Hook; 2168 Blob-Timer | keine eigene — schreiben keinen Zustand; Rückkehr über W08 | gefasster Snapshot | T12, T15 (alle vier laufen) | T13 (Snapshot gespeichert, späte Notiz ohne Wirkung) | über `write`: T13, N17; `picker`/`createWritable`/`close`/Timer nicht einzeln geprobt (derselbe `catch` 2182) | neu belegt (Fehler über `write`) |
| W10 | R14 | 2231 `await file.arrayBuffer()` | 2232 `isCurrent(ticket)`; `catch` 2236 | Ticket I | T20 | T17, T19, T23 | T21 (aktuell → Rollback), T18, T23 (überholt → nichts) | belegt (Bestand) |
| W11 | R14 | 2233 `await readCausticBundle(bytes)` | 2234 `isCurrent(ticket)`; `catch` 2236 | Ticket I | T20, N18 (nach angehaltenem Lesen) | N18 (Wellenlängen-Commit während des Archivlesens; lesbar und defekt) | T20 (defektes Archiv → Rollback), T16 | neu belegt |
| W12 | R14→R15/R16 | 2263 `await readCausticBundleForImport(...)` | 2264 `opened === null`; synchrone Übernahme R15 (Commit 2464 mit eigenem Ticket); R16 `catch` 2490 `isCurrent(importTicket)` | Ticket I | T20, T38 | T17, T23 | T21 (Übernahme-/Renderfehler → Rollback), T22, T24 | belegt (Bestand) |
| W13 | R17 | 3675 `await decodeImportFile(file)` (darunter `inv-text-import` 7193) | 3676 `trainOpticContinues` (Ticket + gefasste Grundlage) | Ticket T + Grundlage | T26 | T25 (Trainfeld, Wellenlänge während der Dekodierung) | N19 (aktuell: Fehler mit T-Besitzer; überholt: spätes Fehlschlagen schreibt nichts) | neu belegt |
| W14 | R17 | 3696 `await prescriptionSha256Hex(text)` (darunter `dep-prescription-hash` 3618) | 3697 `trainOpticContinues` | Ticket T + Grundlage | T26 | T25 (Trainfeld, Wellenlänge, Materialbibliothek → `optic-basis`) | N19 (aktuell und überholt; Geschirr `hash.fail`) | neu belegt |
| W15 | R18 | 3868 `await file.text()` (JSON) | 3869 `causticOwnerCurrent(owner)` | Ticket Q | T27 (JSON) | T28 (JSON gelesen/fehlgeschlagen) | N20 (aktuell: Lesefehler mit Q-Besitzer), T29 (unlesbares Projekt) | neu belegt |
| W16 | R18 | 3881 `await file.arrayBuffer()` (Bündel) | 3882 `causticOwnerCurrent(owner)` | Ticket Q | T27 (Bündel) | T28 (gelesen), N20 (fehlgeschlagen) | T29 (Lesefehler aktuell) | neu belegt |
| W17 | R18 | 3883 `await readCausticBundle(bytes)` | 3884 `causticOwnerCurrent(owner)`; Entscheidung und Bestätigungszweige 3795 ff. unter Q | Ticket Q | T27, T44 | T28 (gelesen), N20 (defektes Archiv) | T29 (defektes Archiv aktuell; abgelehnte Frage) | neu belegt |
| W18 | R21 | 5100 `await loading` (`loadImageFile`) | 5101 `analyzerShowsHandoffImage(handoff, loadJob)` | Übergabegeneration + Bildauftrag (`imageJobGeneration`) | T30, N10 (Positivkontrolle), N21 (erste Seite) | N09 (zwei Übergaben, beide Reihenfolgen), N10 (Drop beantwortet zuerst); Kampagnenwechsel ist keine Überholung (L5): T30 | N21 (fehlgeschlagenes Laden: kein Patch) | neu belegt |
| W19 | R21 | 5106 `await redecoding` (`reDecodeImage`) | 5107 `analyzerShowsHandoffImage(handoff, redecodeJob)` | Übergabegeneration + Bildauftrag | T30, N09, N10 | N10 (Drop während der Neudekodierung: keine Analyse) | N21 (fehlgeschlagene Neudekodierung: keine Analyse) | neu belegt |
| W20 | R04 | 1975 `setTimeout(...)` → `runCausticPropagation(plan)` | 1915 Plan-P und Eingangsidentität | P + Identität | T34, T43, T07 (P nach WL-Commit neu geplant, schreibt) | T37 (K1-Timer nach K2 ohne Sync), T22 (angehaltener Timer B nach Rollback), T38 | entfällt: der Timer hat keinen Fehlerausgang; Fehler des Laufs siehe W21 | belegt (Bestand) |
| W21 | R04→R03 | 1943 `await runCausticJob(propagate)` | 1959 `acceptCausticPropagationReturn` (1871: P, gesendete/zurückgegebene/aktuelle Identität, Besitzertoken) | P + Identität + Besitz | T31, T34; projektgültiges P: T38 (aktuelles P(K2) schreibt während des Imports), T07 | T32, T33, T35, T22 (gestartetes P(B)), T38 | T36 (`ok:false`, fremdes Busy bleibt), T41 (Abbruch) | belegt (Bestand) |
| W22 | Dispatcher | 1112 Workerpromise; Rückgabe 1053 `onmessage`, 1061 `onerror` → R02 1075 | beim geschützten Aufrufer (W02, W05, W07, W21) | Warteschlange je `requestId`; keine Generation W | T04 | T39, T40 (Abbruch verweigert die Warteschlange, gibt nur Workeraufträge frei) | N14 (`type:"error"` trifft nur den eigenen Auftrag; `onerror` bricht ab und gibt den postenden Auftrag frei) | neu belegt |
| W23 | Dispatcher | 1121 `await runCausticWorkerRequest(request)` (direkter Pfad ohne Worker) | beim geschützten Aufrufer (1400, 1604) | wie W22 | N13 (Aufnahme übernimmt die Kernantwort unter A) | **unerreichbar im Geschirr:** die echte Kernfunktion antwortet ohne Haltepunkt im nächsten Mikrotask; die Prüfung danach ist dieselbe Zeile wie beim Workerpfad (1400/1604), dort belegt durch T02/T09 | N13 (Fit: Kernfehler → Fehler mit F-Besitzer, Freigabe) | Zelle begründet unerreichbar |

Zählung Tabelle A: 23 Zeilen. Davon vor diesem Auftrag vollständig belegt 5 (W07, W10, W12, W20, W21; bei W20 entfällt die Fehlerspalte), durch neue Proben vervollständigt 17 (W01–W06, W08, W09, W11, W13–W19, W22), mit einer begründet unerreichbaren Zelle 1 (W23, Überholung am direkten Pfad). Einschränkung W09: Fehler von `picker`, `createWritable`, `close` sind nicht einzeln geprobt; sie laufen durch denselben `catch` wie `write`.

## Tabelle B — Startstellen mit Render zwischen Besitzübernahme und `try`

Jeder Auftrag wird mit einem werfenden ersten Render gestartet (Geschirr: `setRerenderHook` wirft, die Probe prüft, dass beim Wurf der Auftrag Busy bzw. seinen Balken hielt). Erwartet: nichts läuft mehr (Busy, Phase, Besitzer, Balken leer), eigener Fehler sichtbar, keine entweichende Zurückweisung, nichts gepostet; beim Import Rollback auf den Snapshot.

| Nr | Region | Start (`main.ts`) | Render (`main.ts`) | Stand `26150f3` | Nachweis | Ergebnis `26150f3` |
|---|---|---|---|---|---|---|
| S01 | R10.1 | 1424 `startCausticJob("A")` | 1431, jetzt im `try` | vor dem `try` | N01 | scheitert: Busy/Besitzer/Balken A bleiben |
| S02 | R11 | 1466 `startCausticJob("O")` | 1485, jetzt im `try` | vor dem `try` | N02 | scheitert: Busy/Besitzer/Balken O bleiben |
| S03 | R12 | 1557 `startCausticJob("F", …)` | 1602, jetzt im `try` | vor dem `try` | N03 | scheitert: Busy/Besitzer/Balken F bleiben |
| S04 | R14 | 2250 `startCausticJob("I", …)` | 2262, jetzt im `try` (Rollback R16) | vor dem `try` | N04 | scheitert: kein Rollback, Busy I bleibt |
| S05 | R04 | 1932 `claimCausticPropagationBusy` | 1938, jetzt im `try` (Fehler über 1959) | vor dem `try` | N05 | scheitert: Zurückweisung entweicht aus `void runCausticPropagation` |
| S06 | R17 | 3669 `startCausticJob("T")` | 3674 im `try` | bereits geschützt | N06 | besteht (Regressionsschutz) |
| S07 | R18 | 3862 `startCausticJob("Q")` | 3866 im `try` | bereits geschützt | N07 | besteht (Regressionsschutz) |
| S08 | R13 | 2114 `startCausticProgress(…, owner)` | 2124 im `try` | bereits geschützt | N08 | besteht (Regressionsschutz) |

Renderfehler nach der Übernahme: R12 (T10), R15/R16 (T21, T22, T24). Endrender nach eigener Freigabe (z. B. 1444, 1532) lassen nichts verwaist zurück.

## 5-S3 ergänzt

- Busy-Konflikte durch Dateiwahl/Drop, Quellen-/Optikimport und erneuten Start mit benanntem Hinweis: T01, T12, `R12/a fit start while the capture or the observation runs is refused by name and touches nothing`, `R17/an optic import while another job holds busy is refused by name, through the call and through the file picker`, `R18/a source import while another job holds busy is refused by name, through the call and through the file picker`.
- Trainänderung erhält F: `R09/a train field or the setup switch keeps a running fit and its data, drops the recovery and overtakes a waiting import`.
- Kontextloser Import oder Fitstart bei offenem Viewer hinterlässt geschlossen/idle, leere Pins/Cache/Posted-ID: T10 (`assertViewerClosed` beim Fitstart), T21 (Import), `R15/5-S1: a confirmed campaign A, then B without a train and without campaign.json - fresh draft, direct, nothing of A left`.

## Geschirr-Erweiterungen dieses Auftrags

- Bildreiter-Stand-ins (`loadImageFile`, `reDecodeImage`) führen `imageJobGeneration` wie die Produktion (`main.ts` `loadImageFile`, `reDecodeImage`, `applyDecodedImage`): Stempel beim Start, mindestens ein Warten, nur der aktuelle Auftrag übernimmt und erhöht dabei noch einmal; Fehlschlag übernimmt nichts. Der Drop-/Dateiwahl-Nachweis (N10) stützt sich auf dieses Modell von Code außerhalb der Marker; die Produktionsfunktionen selbst werden nicht geladen.
- `image.answer(index, ok)` beantwortet genau einen angehaltenen Bildauftrag; `image.drop(file)` ruft `loadImageFile(file)` wie die Drop- und Dateiwahl-Einträge der Produktion.
- `hash.fail(error)` lässt den angehaltenen Digest scheitern (W14).
- `worker.fail(requestId, message)` sendet eine `type:"error"`-Antwort; `worker.crash()` löst `onerror` aus (W22).
- Der werfende Start-Render nutzt den vorhandenen `setRerenderHook`; keine Erweiterung nötig.

Browserdarstellung ist durch dieses Geschirr nicht geprüft.

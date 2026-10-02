# Plan-Review Stufe 5 v1 — Opus 5.5, 2026-09-24

Geprüft: `Plan/MESSSTRECKE_RUECKRECHNUNG_STUFE5 v1.md` auf `cbf5fe1` (abgelöster Worktree, lesend). Beauftragt vom Orchestrierung-Manager, weil Codex-Konto 2 nach dem Astra-Entwurf sein Nutzungslimit erreicht hatte (Betreiber-Freigabe: Review durch Opus 5.5 oder Sol 6).

**Urteil: NEEDS-FIXES.** Alle zwölf Prämissen tragen (✓). Nominalpin und Fitkörper-Projektion bitgleich reproduziert. Befunde: H1, M1–M5, L1–L6. Zuschnittvorschlag 5a/5b/5c.

## Kernbefunde (Kurzfassung des Berichts)

- **H1 — Wiederverwendungsnachweis im UI-Pfad unerreichbar.** `mutateProject` klont bei jeder Projektänderung per JSON (`apps/web/src/state.ts:1603`) und ruft danach zweimal `causticHandoffIdentity` → `validateSourceRecovery` samt 2048-Zug-Gate (`state.ts:1605–1606`, `packages/api/src/index.ts:795`). Gemessen heute: 277 ms je Strahlengang-Änderung mit übernommener rückgerechneter Quelle; mit dem Plan ≥ ~440 ms. Nötig: Vertrauensgrenze (volle Prüfung nur an Eingängen) oder paketinternes, inhaltsadressiertes Memo (SHA-256 über kanonisches `{measuredSource, section}`, 10 ms).
- **M1 — Nominalgruppen der Evidenz nicht an den Fit gebunden.** `covXx` aller Frames einer Gruppe ×1,05, ehrlich neu aggregiert → `bind {bound:true}`, `compatible-assumption`; `campaignFingerprintFromGroups(...) == fit.campaignFingerprint` ist `false`. Fix: `calibration` in `aggregationOptions` archivieren, `perGroup` streichen (Seeds stehen schon im fingerprintgedeckten Gruppenkörper), Kampagnenbindung prüfen.
- **M2 — Toleranz null ohne Fassungsregel macht ehrliche Altakten zu Manipulationsverdacht.** Regel: jede Änderung der Kernausgabe erhöht `calculationVersion`; andere Fassung → `recovery-recalculation-required` mit nicht anklagender Meldung.
- **M3 — Kollisionen mit drei parallelen Arbeiten** (`deembed.ts`, `views/measurement-train.ts`, `api/index.ts`); Reihenfolge fehlte.
- **M4 — `recomputeRecoveryNominal` und Test 5-B4 überflüssig:** `deembedCampaignFit` reproduziert das ganze Nominalobjekt bitgleich in 2 ms; 5-B4 wäre tautologisch.
- **M5 — Bahnen unvollständig:** betroffene Bestandstests keiner Bahn zugewiesen; `packages/optimizer/src/two-lens.ts` ohne Bahn; O kann vor I keine API-Exporte nutzen (V muss sie einfrieren).
- **L1–L6:** Permutationsaussage für `perGroup` falsch (mit M1 erledigt); Lebensdauer des bewahrten Fit-Eingangs fehlt; 5-E4 braucht echten Refit mit fünf Frames; Laufzeiten für Ensemble-Parität unbenannt (Box-Muller, `Math.exp`); neue Factory muss `recovered.beam:null` vor der Übernahme annehmen; `sameBeamNumber` (`Object.is`) nicht für den Replay wiederverwenden.

Gemessene Kosten: `deembedCampaignFit` 2 ms, Achsen-Gate 51 ms, vollständiger Recover 81 ms, `validateSourceRecovery` 72 ms, `causticHandoffIdentity` 67 ms, `fingerprintOf(measuredSource)` 10 ms.

**Zuschnitt:** 5a Kampagnenwechsel (nur `main.ts`/`state.ts`), 5b Bindung durch Nachrechnen im bestehenden `validateSourceRecovery` (nach Positionsschranke und Warnweg), 5c frischer Weg C1 (nach der Sperrgrund-Anzeige). Streichen/verschieben: `recoveryContext` für Worker/Optimierer/Feld, `VerifiedRecovery`-Register, `recomputeRecoveryNominal`, `nominalDigest`, gespeicherte `eligibility`, doppelter v2/v3-Pfad, `joint-normal`-Matrix-UI, Test 5-B4.

## Adjudikation durch den Orchestrierung-Manager (2026-09-24)

| Befund | Entscheidung | Begründung |
|---|---|---|
| H1 | **angenommen** | Messung im Bericht; der Plan übersah `state.ts:1603`. Umsetzung als paketinternes Inhalts-Memo plus volle Prüfung an den Eingängen. |
| M1 | **angenommen, vorgezogen** | Das ist ein heute offener Rest von Sols HIGH 2 (Evidenz belegt eine fremde Kampagne), keine reine Planfrage. Gehört an den Anfang von 5b. |
| M2 | **angenommen** | Die Positionsschranke (`a246958`) ändert bereits Kernausgaben (`neededEntryZReason`). |
| M3 | **erledigt durch Reihenfolge** | Die drei parallelen Arbeiten sind gelandet: `a246958`, `5d15d85`, `8dc3462` (`pack1`). v2 plant auf `8dc3462`. |
| M4 | **angenommen** | Replay über `deembedCampaignFit`; 5-B4 entfällt. |
| M5 | **angenommen** | v2 weist jede betroffene Bestandstestdatei genau einer Bahn zu. |
| L1–L6 | **angenommen** | — |
| Zuschnitt 5a/5b/5c | **angenommen** | — |
| Offene Frage v2/v3 | **aus dem Repo beantwortet** | `main` (veröffentlicht, `38412a7`) enthält keinen Rückrechnungscode; kein ausgelieferter Build schreibt Fassung-„2"-Akten. Ein doppelter Prüfpfad ist unnötig; Entwicklungsakten der Fassung „2" ergeben `recovery-recalculation-required`. |

## Vollständiger Bericht (Einzelheiten)

### Prämissen (Anker auf `1ef2d16`, bis auf zwei Verschiebungen auch auf `cbf5fe1` gültig)

| Nr. | Urteil | Beleg des Reviewers |
|---|---|---|
| P5-01 | ✓ | main.ts:1309 `groups: drafts`, :1314 `weighting:"equal"`, :1317 `source:"intrinsic"`, :1319–1326 Kalibrierung komplett `fixed` mit Seed 1, :1343 `groups: fitted.result.groups` |
| P5-02 | ✓ | main.ts:2564 vergleicht nur `fitFingerprint`, :2566–2569 prüfen nur die Form, :2693 hängt die Erklärung an, :2784 Gate, :2794, :2833 Schreiben erst danach |
| P5-03 | ✓ | Plan v2:107/108 beschreibt nur den Inhalt; Stufe 4 (:249–259) hat kein Bedienelement für Erklärungen |
| P5-04 | ✓ | recovery-coupling.ts:242 (Reihenfolge), :293–315 (Fingerprint exakt), :77 (Identitätsfelder), :148 (6), :503–520 (Zählung nach Inhalt) |
| P5-05 | ✓ | recovery-project.ts:489 rechnet nur `compatible-assumption` nach; recovered-source.ts:231–233 liest den gespeicherten Status |
| P5-06 | ✓ | Auf HEAD recovery-ensemble.ts:713 (vorher :675) fest `'lab-decoupled'`; api:1231–1240 hat kein Feld dafür |
| P5-07 | ✓ | Probe: Breite in allen drei Kopien +1 mm → `validator true binding true`, `parseProjectJson ok true` (neue Breite 1.219823350860986) |
| P5-08 | ✓ | Auf HEAD fit.ts:673 (vorher :659), api:1185, fingerprint.ts:48 |
| P5-09 | ✓ | api:1338/1347/1855/1938; compute.ts:24–33 lässt `sourceRecovery` weg, :74–75 übergibt nur Strahl und Komponenten. Probe: Objekt-Runner `ok true`, JSON-Runner `ok false recovered beam binding: …` |
| P5-10 | ✓ | bundle-interpretation.ts:496/504; main.ts:2267–2300 übernimmt ein `source-ready` ohne erneute Prüfung |
| P5-11 | ✓ | main.ts:1339 und :1903 übernehmen per Spread; :2496 Modulvariable; state.ts:772–799 kennt keine Train-Felder; :4242 |
| P5-12 | ✓ | Plan v2:159/:214; Fixture :26/:86; Beispielakte :1927 `frameGroups`: 12 Ebenen × 6 Frames, `equal`, 0 ausgeschlossen |

### Nachgerechnet

- **Nominalpin bitgleich:** alle sechs Werte `Object.is`-gleich. Mit `independent`-Sampling, bestätigter Messfehler-Unabhängigkeit und der Beispiel-Evidenz: `{"allowed":true,"reasons":["model-review"]}`; ohne Sampling `sampling-declaration-missing`.
- **Toleranz null trägt in derselben Laufzeit:** `deembedCampaignFit` nach JSON-Rundlauf erneut: gesamtes Nominalobjekt kanonisch und roh gleich, fünf Geometrien (u. a. f = −40, entryZ = 12.345678). `deembed.ts` nutzt nur `+ − × ÷`, `sqrt`, `abs`, `min`, `max` (exakt gerundet, auch zwischen Engines sicher). Nicht sicher: Box-Muller (`Math.log/sin/cos`, lof.ts:68–71) und `Math.exp` (calibration.ts:80).
- **Fitkörper-Projektion exakt:** Beispiel-Fit `a11d3b70…` = Stempel (ganzes Objekt `561d0a2b…`); frischer API-Fit und nach JSON-Rundlauf `projection==stamp true`; Refit reproduziert Fit- und Ensemble-Digest; `m2CanonicalizedNominal` umgedreht → Factory `ok true`, Projektion `== stored false`.

### Einzelheiten zu den Befunden

- **H1:** Plan 5.3 :88–90, 5.6 :164. Worker-Transfer zusätzlich ~0,6 MB `postMessage` plus volle Prüfung.
- **M1:** recovery-coupling.ts:377–415. Probe `s.x 0.398… → 0.418…`, neuer Fingerprint, `bind {"bound":true}`, `gate compatible-assumption`. Mit archivierter `calibration` (`fixed`, Seed 1) ergibt die Kampagnenbindung am Beispiel `true`; Seeds dann als `prng.seed ^ Index` festgelegt.
- **M2:** Plan 5.3 :78, 5.4 :115, 5.5 :147.
- **M3:** Plan 5.10 :241–244; 5.9 :229.
- **M4:** Plan 5.2 :43, 5-B4 :205; Kostenargument :86 durch Messung nicht gedeckt.
- **M5:** Default `unconfirmed` bricht Freigabe-Asserts in recovery-binding-wiring, recovery-bundle-api, recovery-bundle-gaps, recovery-ensemble, recovery-operator-path; neuer Factory-Eingang und dreistellige Bindung betreffen recovered-source, recovery-beam-binding, recovery-integration. `two-lens.ts` (5.6 :166) ohne Bahn. O darf per check-scope.mjs:22 nur `packages/api` importieren.
- **L1:** 5.4 :104; `aggregationOptions` unsortiert gehasht (recovery-coupling.ts:117).
- **L2:** 5.2.1 :51; Bündelimport main.ts:1834–1915 stellt den Fit-Eingang nicht wieder her; Rekonstruktion über `includedFrameIds`/`excludedFrames` wäre sicher; Lebensdauer an den Fit binden (state.ts:772).
- **L3:** 5-E4 :200 braucht echten Refit mit fünf Frames; 5-B5 ohne Messgröße.
- **L4:** Laufzeiten für Ensemble-Parität unbenannt.
- **L5:** Rekordbau main.ts:2449–2480 baut den Strahl vor dem Fach.
- **L6:** `sameBeamNumber` (`Object.is`, recovery-project.ts:158) nicht für den Replay.

### Zuschnitt im Einzelnen

- **5a** (nur `main.ts`/`state.ts`): Kampagnenwechsel an main.ts:1339, :1903, in `applyImport` und `invalidateCaustic`; `trainResult`, `trainEligibility`, `reviewConfirmed` löschen; `lastTrainRecovery` in den Zustand; `trainDraft`/`setupMode` aus mitimportierter Strecke, sonst direkt. Tests 5-S1/S2. Generationstoken erst bei nachgewiesenem Wettlauf (`runTrainDiagnosis` synchron, main.ts:2687; Propagation hat Token, :1565).
- **5b:** im bestehenden `validateSourceRecovery` plus `checkRecoveredBeamBinding(beam, section, measuredSource)`: Fitkörper-Projektion, Nominal-Replay über `deembedCampaignFit`, Modell-Rerun bei jedem Status, Ensemble-Rerun, Kampagnenbindung über archivierte `calibration`; Parser prüft auch inaktive Fächer; `runHeadlessJob` für Projekt-Objekte durch denselben Validator; compute.ts reicht `sourceRecovery` weiter; Memo und Vertrauensgrenze wie H1. Keine neuen Module nötig, kein Importzyklus.
- **5c:** Evidenzbauer, Transport von `axesDeclared`, Erklärungen (Achsen, `independent`/`unspecified`, Messfehler-Bestätigung), `prepareRecoveryContract` mit Archivvorrang, bestehenden Review-Haken wiederverwenden.

### Nicht geprüft (laut Reviewer)

E2E und Browser-Laufzeiten; Replay für `surface-stack` und `joint-normal`; bestehende Unit-Suiten; Importsperre während eines Fits; i18n-Vollständigkeit; Archivgröße gegen 8 MiB; Inhalte der drei parallelen Arbeiten.

# Review der Evidenz-Welle `72a7196..8dc3462` — Opus 5.5, 2026-09-24

Geprüft: 11 Commits auf `8dc3462` (abgelöster Worktree, lesend; Proben dateilos per `node -e`). Beauftragt vom Orchestrierung-Manager; Sol 6 war wegen des Nutzungslimits von Codex-Konto 2 nicht verfügbar (Betreiber-Freigabe: Opus 5.5 oder Sol 6).

**Unit-Suite beim Reviewer:** `tests 1248 / pass 1248 / fail 0`. `verify-headless`: `4 projects and 9 jobs verified`.

**Urteil: NEEDS-FIXES** — HIGH-1, MEDIUM-1, MEDIUM-2.

## Sols Befunde vom 23.09. → Stand auf `8dc3462`

| Befund | Stand | Beleg (Reviewer) |
|---|---|---|
| HIGH Intrinsic über Delivered | behoben | `fit.ts:599`; Neu-Fit des Beispiels reproduziert den Fingerprint |
| HIGH Rohframes belegen fremde Nominalgruppen | **teilweise** | Frames ↔ Nominalgruppen gebunden (`0376a69`); **Nominalgruppen ↔ Fit nicht** (HIGH-1) |
| HIGH Ein Bild zählt sechsfach / doppelte frameId | behoben | Zählung nach Inhalt `recovery-coupling.ts:514`; Rest LOW-7 |
| HIGH Strahlbindung umgehbar | teilweise | Dateiweg zu (`72a7196`); `runHeadlessJobJson`-Projekt, Drei-Kopien, Fitflags → Stufe 5 |
| HIGH C1 frischer Reiterweg | offen, Stufe 5 | — |
| HIGH Projektstrahl ersetzt abgelehnte Messquelle | behoben (`72a7196`) | Test `recovery-bundle-gaps:275` |
| HIGH PSD 3×3 | behoben | 20 000 zufällige PSD-Matrizen (Skalen 1e-8…1e8): 0 veränderte Ergebnisse, bitgleiche Faktoren; Commit-Beispiel, Kopplung 1e-20 in `fixed`-Nullzeile und NaN jetzt abgewiesen |
| MEDIUM Zensur/Rangstabilisierung | **teilweise** | trägt nur bei bekanntem f (MEDIUM-1) |
| MEDIUM Positionsschranke | weitgehend behoben | Sols Repro → `undetermined`; Rest für echte ABCD-Antworten unerreichbar (427 Fälle, 0 Fehlschranken) |
| MEDIUM Bündeldeuter nicht atomar | behoben (`72a7196`) | — |
| MEDIUM Kampagnenimport behält Rückrechnung | offen, Stufe 5 | — |
| MEDIUM C2 Leistung | behoben, E2E mit `toBe` | — |
| MEDIUM C3 Sperrgrund | behoben, **aber falscher Grundtext** | MEDIUM-2 |
| MEDIUM Zwei Warncodes unerreichbar | behoben | Aperturradius 0,001 mm → `CAUSTIC_TRAIN_APERTURE_CLIPPED:0.004366992225152978` |
| LOW E2E-Anzeigerundung | behoben | rechnerisch geprüft |

## Befunde

**HIGH-1 — Nominalgruppen nicht an den Fit gebunden; schwerer als angenommen.** `recovery-coupling.ts:348–400`, `:407`. covXx ×1,05 (eine Gruppe), ×1,05 und ×2 (alle 12) → jeweils `bind {"bound":true} assess compatible-assumption []`. Verschärfung: die Cxy-Bindungstoleranz `1e-9·secondMomentScaleMm2` skaliert aus den **ungebundenen** Momenten der Evidenz. Ein ehrlich gefitteter gekoppelter Fit (ρ = 0,5, `xyDiagnostic.c = 0.0065`) wird mit sauberen Beispiel-Frames, deren covXx/covYy ×1e9 ehrlich neu aggregiert sind, freigegeben — auch vom Projektvalidator (`recovery-project.ts:489`: `VALID (compatible-assumption accepted)`). Öffnet Sols HIGH 2 wieder. Abhilfe: Kampagnenbindung über `campaignFingerprintFromGroups` (Plan Stufe 5, M1) und Toleranz aus dem Fit skalieren.

**MEDIUM-1 — `7540d62` behandelt den Verwurfsanteil f als bekannt.** `recovery-conditioning.ts:100`, `:165`. Ungünstigster Fall (alle Verwürfe unter q₀,₀₂₅), Wahrscheinlichkeit „freigegeben und untere Kante verfehlt":

| f | neue Regel | Sols Rang 38 − r, r ≤ 37 |
|---|---|---|
| 0 | 2,22 % | 2,22 % |
| 1 % | 4,87 % | 2,22 % |
| 2 % | 13,76 % | 2,22 % |
| 2,25 % | 19,46 % | 2,22 % |

Sols „höchstens 37" ist die verteilungsfreie Schranke; die im Commit genannten 0,55 % gelten nur bedingt auf f = r/N. Poisson gegen binomial ist vernachlässigbar (5,517e-3 / 5,479e-3 bei 46; 30,12 % / 30,11 % bei 50).

**MEDIUM-2 — `CAUSTIC_TRAIN_SOURCE_REFUSED` nennt einen falschen Grund.** `api:402` → `recovery-warnings.ts:204` mit festem Text („waist uncertainty exceeds the limit"). Stufe `footnote` + `eligibility sampling-declaration-missing` ergibt diesen Text; ebenso beim Abschneiden. Plan v2, Warncode-Tabelle: Auslöser ist „Übernahme wegen **Kondition** blockiert"; Modellablehnungsgründe haben eigene Reasontexte und werden nicht als Warnklasse versteckt. Ursache: der Auftrag des Managers an die Warnweg-Bahn verlangte diese Abbildung.

**LOW**
1. q16/q84 ohne Zensurbereinigung (`recovery-conditioning.ts:258`, vorbestehend; archiviert, nicht freigegeben).
2. Positionsschranke: Kreuzungen an den 8 Stützstellen werden ignoriert (`deembed.ts:594–614`); eine einseitig kreuzungsfreie Richtung braucht kein Zertifikat (`:696`). Nur theoretisch.
3. 3×3: gültige, fast parallele Rang-2-Deklarationen (δ = 1e-3) in 882/2000 Fällen abgewiesen (`recovery-ensemble.ts:276`), vorbestehend, alt = neu.
4. `run-headless.mjs:20`: abgeschnittener Recover-Job endet mit Exit-Code 0, andere Ablehnungen mit 1; `main.ts:2701` zeigt die Marge nicht.
5. Docstring `deriveFocalAdvice` behauptete Gleichheit mit der Factory-Regel — falsch bei `footnote` mit nicht übernehmbarer Quelle. **Korrigiert (Doku).**
6. `fit.ts:137`: für `intrinsic` nur das Label geprüft; im Beispiel gilt `s == 4·intrinsic.covMm2` bitgleich; ein manipuliertes s unter dem Label ergibt `ready`. Nur selbst gebaute Gruppen.
7. `recovery-coupling.ts:77/514`: Kopie mit geändertem `noise.seed` zählt als eigene Beobachtung (Wirkung begrenzt: macht das Tor strenger).
8. Commit `7540d62` nennt „47 to 77"; tatsächlich ändert sich die Freigabe nur bei r = 47 … 51.
9. `a246958`: „no fingerprint moves" gilt nur für Strecken, die nicht `insensitive` waren — der Grund geht über die Kondition in den Recovery-Digest ein (`recovery-project.ts:293`). `POSITION_BOUND_INSENSITIVE` (`recovery-contracts.ts:123`) ist produktiv unerreichbar. Kein ausgeliefertes Archiv betroffen.
10. Kosmetik: deutscher Testname „C3 Gegenprobe" (**korrigiert**), Leerzeile in `SOURCE_BEAM_FIELDS` (`recovery-binding-wiring.test.ts:77`), nachgestelltes Leerzeichen im Kopfkommentar von `measurement-train.ts`.

Gezielte Punkte, die tragen: Produktprüfung; 3×3-Budget; Rangregel **nur im Plug-in-Modell**; Positionsschranke praktisch; E2E-Breitentoleranz (Summe zweier halber Anzeigestellen, bei Aufrundung nur lockerer); Brennweitenrat mit denselben Quellen wie `main.ts:2655`; keine Behauptung in den Fixtures aufgeweicht (entfernte `planes.length` jeweils durch Stärkeres ersetzt; der falsche Digest-Stempel ist weg, die Eigenschaft wird in `recovery-operator-path.test.ts:886–888` weiter geprüft).

**Nicht geprüft (laut Reviewer):** E2E-Lauf; Typchecks/Scope (nur grep); Byte-Determinismus des Generators aus `b466285`; Fixes aus `72a7196` nicht neu geprobt; Laufzeit der Neu-Aggregation im Tor.

## Korrekturen an Commit-Nachrichten des Managers

- `7540d62` behauptete, die Regel sei „one draw on the cautious side of the coverage target". Das gilt nur bedingt auf den beobachteten Verwurfsanteil; verteilungsfrei ist sie **nicht** konservativ (MEDIUM-1). Außerdem ändert sich die Freigabe nur bei r = 47 … 51, nicht „47 to 77".
- `a246958` behauptete „no existing number or fingerprint field moves". Für Strecken, die zuvor `insensitive` meldeten, bewegt sich der Recovery-Digest über den Konditionsgrund (LOW-9).

## Weiteres Vorgehen (Manager)

- HIGH-1 = Plan Stufe 5, M1 (erster Schritt von 5b); die ×1e9-Probe wird Abnahmetest.
- MEDIUM-1 und MEDIUM-2 gehen als Statistik-/Vertragsentscheidung an Sol 6.
- LOW-5 und die Testnamen-Kosmetik sind korrigiert; LOW-4, LOW-6, LOW-7, LOW-9 gehen in die nächste Nacharbeit; LOW-1, LOW-2, LOW-3 sind vorbestehend oder theoretisch und werden dem Betreiber als bewusst zurückgestellt gemeldet.

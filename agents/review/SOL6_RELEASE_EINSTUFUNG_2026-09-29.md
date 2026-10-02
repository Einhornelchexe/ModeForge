# Release-Einstufung vor 2.2.0 — Sol 6 (gpt-6-sol, xhigh, Codex-Konto 1)

Auf `c4b3f00`, 2026-09-29. Auftrag: `scratchpad/sol6_release_triage_brief.md` (Manager). Lesend, keine Datei geändert; ~161 000 Token. Gegenstand: offene Befunde des Mathematik-Audits (`agents/review/CORE_MATH_AUDIT_2026-09-21.md`), die fünf offenen Betreiberfragen zum Ring-Gate (`agents/review/council/ENTSCHEIDUNGSVORLAGE_opus_2026-09-10.md`), Backlog I-69.

Baum-Prüfung bestanden: `modeforge` 2.2.0, HEAD `c4b3f00`. Lesende Nachprüfungen und gezielte Tests; keine Datei geändert. **Wichtiger Befund für B:** Das heutige Ring-Null zieht weiterhin nur Pixelrauschen aus `sigmaBCounts` (`frame-null.ts:796,895`); die Hintergrundfit-Unsicherheit ist in diesem Pfad nicht erkennbar.

### A. Mathematik-Audit

| Befund | Heute zutreffend? | 2.2.0 | Kleinste Behebung |
|---|---|---|---|
| M-01 | **Ja.** `caustic-sweep.ts:251–255` vergleicht echte Nah-Ring-Flügel mit einem Nullsignal. Lesende Probe: sauberes Gaußprofil **14 511 Counts > 3 896** Nullquantil. | **Blocker:** falscher `outer-signal-near`-Grund und `review`. | `evaluateCausticSweep` zuerst ändern: Ring A nach Einfluss auf die gemessene Breite beurteilen, Ring B als Signaltest behalten. Tests für sauberes Profil bei steigendem Signal und für Halo/Nebenkeule; Beobachtungs- und Folge-Pins neu. |
| M-02 | **Nein.** Positive Kalibrierziehungen werden in `calibration.ts:319–330` geprüft und in `ensemble.ts:424` verworfen; gezielte Tests **8/8** grün. | Erledigt | Keine. |
| M-03 | **Ja.** `caustic.ts:578–608` schätzt Residuenrauschen erneut, ohne die Korrektur aus `analyze.ts:1181–1192`. Lesend: **3,7065 statt 5,0543 Counts** bei neun zulässigen Referenzpixeln. | **Blocker:** Rauschzahlen, Nullquantile und daraus folgende Gründe können falsch sein. | `buildCausticFrameObservation` zuerst ändern: bei identischer Referenzpixelmenge dieselbe Korrektur wie `analyze.ts` anwenden; abweichende Referenz und Rausch-Floor getrennt testen. Beobachtungs- und Folge-Pins neu. |
| M-04 | **Nein.** `fit.ts:722–744` speichert die tatsächlich benutzte Gewichtung je Achse; `ensemble.ts:313–318` folgt ihr. OLS-Rückfall und gemischter Fall getestet. | Erledigt | Keine. |
| N-01 | **Ja.** `moments.ts:183–184` und `lab-mapping.ts:81–87` enthalten keine Pixelintegrationskorrektur. | Aufschiebbar | Detektormodell und Gültigkeitsbereich erst festlegen; ein pauschales Abziehen von 1/12 wäre nicht für jede Kamera korrekt. Den möglichen kleinen Bias dokumentieren. |
| N-02 | **Nur die Umrechnung bleibt.** `api/index.ts:406–431` kennzeichnet FWHM einer Momentquelle als gaußäquivalent; `beamline.ts:45–50` zeigt das an. Test grün. | Erledigt | Keine. |
| N-03 | **Ja.** `canonical-json.ts:13–19`: Zahl `NaN` und Text `"NaN"` haben denselben Fingerprint; lesend bestätigt. | Aufschiebbar | Später typisierte Sonderwerte mit versioniertem Fingerprint-Rezept; validierte Physikzahlen erreichen diese Kollision derzeit nicht. |

Für **M-01/M-03** müssen die betroffenen Beobachtungen und abhängigen Gruppen-, Fit- und Ensemble-Pins neu berechnet werden. Änderungen an der noch unveröffentlichten Recovery-Rechnung können in **Fassung „5“** aufgenommen werden; das Mess-Erzeugungsrezept ist bei einer geänderten Erzeugungsregel gesondert zu prüfen.

### B. Fünf Betreiberfragen

1. **Variante D:** Richtung „Nullmodell korrigieren“ **ja**, aber mit gemeinsamem Hintergrundfit und Überlappung statt bloß unabhängiger Zusatzziehung; sonst bleiben Ring-A-Fehlalarm und Teile von I-61 bestehen. **Vor 2.2.0: ja.**
2. **Neu-Pinnen und Demo:** **Ja**; alle betroffenen Pins neu berechnen und die Demo ohne Seed-Suche als gemessene Rate berichten, weil die bisherigen ausgewählten Seeds keine unverzerrte Fehlalarmrate zeigen. **Vor 2.2.0: ja, nach der Ring-Korrektur.**
3. **C-B-04/C-B-05:** Im selben Pin-Schnitt mitnehmen; insbesondere meldet `caustic-sweep.ts:331–334` einen fehlenden Ring derzeit als echte **0**, während C-B-04 einen bereits vorhandenen Sperrgrund zusätzlich als Warnung sichtbar macht. **Vor 2.2.0: C-B-05 ja; C-B-04 sinnvoll im selben Schnitt.**
4. **A-05:** `F(0)` ausdrücklich prüfen und bei leerer Konfidenzmenge kein geliefertes Produkt ausgeben; `group.ts:499–518` meldet derzeit selbst bei gleichen beobachteten Zentren `bracketed: true, scaleMm2: 0`. **Vor 2.2.0: ja.** Erste Änderung: `upperConfidenceJitterScale`; Randfall- und Produkt-Test, Gruppen-/Folge-Pins und Fassung „5“ mitnehmen.
5. **C-08:** Kollision dokumentieren und den globalen Fingerprint-Wechsel verschieben, da endliche Physikwerte an den relevanten neuen Eingängen geprüft werden. **Vor 2.2.0: nein.**

### C. I-69

**Nein:** Ein Fehlalarm gibt zwar keine Quelle fälschlich frei, bezeichnet aber einen tatsächlich entkoppelten Strahl als `coupled` mit „significant-cross-moments“ und verweigert die Freigabe; bei den berichteten **19/200** Fällen ist das vor 2.2.0 zu kalibrieren oder der Grund entsprechend zurückzunehmen.

**Gesamtempfehlung:** Vor 2.2.0 zuerst **M-03**, dann **I-61/I-68 zusammen mit M-01 und C-B-05** bauen; danach **A-05** und **I-69** korrigieren, anschließend einmal gemeinsam nachtesten, neu pinnen und die Demo ohne Seed-Suche messen. **M-02, M-04 und N-02** sind erledigt; **N-01, N-03/C-08 und C-B-04** können als dokumentierte Restpunkte folgen.
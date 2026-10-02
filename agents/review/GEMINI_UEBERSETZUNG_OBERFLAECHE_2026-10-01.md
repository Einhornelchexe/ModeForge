Hier ist die vollständige und detaillierte Sprach- und Übersetzungsprüfung (EN/DE) der Benutzeroberfläche von ModeForge auf Basis der Datei [`apps/web/src/i18n.ts`](file://<repo>/apps/web/src/i18n.ts).

---

### Vorabprüfung: Vollständigkeit der Schlüssel (Typ 1)
Ein Vergleich aller 10 Map-Paare ergab eine **vollständige Schlüssel-Symmetrie**:
1. `WARNING_DESCRIPTION_EN` ↔ `WARNING_DESCRIPTION_DE` (je 69 Schlüssel)
2. `IMAGE_WARNING_TITLE_EN` ↔ `IMAGE_WARNING_TITLE_DE` (je 30 Schlüssel)
3. `CAUSTIC_REASON_EN` ↔ `CAUSTIC_REASON_DE` (je 91 Schlüssel)
4. `CAUSTIC_FLOW_REASON_EN` ↔ `CAUSTIC_FLOW_REASON_DE` (je 21 Schlüssel)
5. `TRAIN_REASON_EN` ↔ `TRAIN_REASON_DE` (je 46 Schlüssel)
6. `TRAIN_FORM_ERROR_EN` ↔ `TRAIN_FORM_ERROR_DE` (je 8 Schlüssel)
7. `CAUSTIC_JOB_LABEL_EN` ↔ `CAUSTIC_JOB_LABEL_DE` (je 9 Schlüssel)
8. `CAUSTIC_JOB_REASON_EN` ↔ `CAUSTIC_JOB_REASON_DE` (je 20 Schlüssel)
9. `en` ↔ `de` (`Strings`, inkl. `causticInfo` mit 48 Schlüsseln, je 274 Schlüssel)
10. `CAUSTIC_STATUS_DE` (6 Status-Tokens `usable`, `review`, `blocked`, `ready`, `complete`, `unknown`): In `en` existiert absichtlich kein gesondertes Übersetzungsobjekt, sondern die Identitätsfunktion `causticStatus: (token) => token`.

Keine Schlüssel fehlen in einem der Zwillings-Maps (Typ-1-Fehler: 0).

---

## Befundliste nach Maps

### Gruppe 1: `WARNING_DESCRIPTION` (Zeilen 931–1095)

1. **Map:** `WARNING_DESCRIPTION_DE` | **Key:** `IMAGE_ROI_UNDETERMINABLE` (Zeile 1042)  
   - **Typ:** 2 (Bedeutung weicht ab / Auslassung)  
   - **Schweregrad:** NIEDRIG  
   - **AKTUELL:** `Die ROI-Stabilitätsprüfung konnte die Empfindlichkeit nicht bestimmen.`  
   - **ERSATZ:** `Die ROI-Stabilitätsprüfung konnte die Empfindlichkeits-Spannweite nicht bestimmen.`  
   *(EN: „could not determine the sensitivity spread“).*

2. **Map:** `WARNING_DESCRIPTION_DE` | **Key:** `IMAGE_ALPHA_GATE_WEAK` (Zeile 1051)  
   - **Typ:** 2 (Bedeutung weicht ab / Hinzufügung)  
   - **Schweregrad:** NIEDRIG  
   - **AKTUELL:** `Die Konsistenzprüfung der Blende hat bei diesem Bildrauschen keine Trennschärfe.`  
   - **ERSATZ:** `Die Konsistenzprüfung der Blende hat bei diesem Bild keine verlässliche Trennschärfe.`  
   *(EN: „cannot distinguish reliably for this image“ — EN schränkt nicht auf Bildrauschen ein).*

3. **Map:** `WARNING_DESCRIPTION_DE` | **Key:** `CAUSTIC_RADIOMETRY_UNKNOWN` (Zeile 1057)  
   - **Typ:** 5 (Typografische Anführungszeichen)  
   - **Schweregrad:** NIEDRIG  
   - **AKTUELL:** `...Unsicherheit bleibt auf ‚prüfen‘ begrenzt.`  
   - **ERSATZ:** `...Unsicherheit bleibt auf „prüfen“ begrenzt.`

4. **Map:** `WARNING_DESCRIPTION_DE` | **Key:** `CAUSTIC_ENSEMBLE_REVIEW` (Zeile 1074)  
   - **Typ:** 5 (Typografische Anführungszeichen)  
   - **Schweregrad:** NIEDRIG  
   - **AKTUELL:** `...erreicht keinen ‚vollständig‘-Unsicherheitsstatus.`  
   - **ERSATZ:** `...erreicht keinen „vollständig“-Unsicherheitsstatus.`

5. **Map:** `WARNING_DESCRIPTION_DE` | **Key:** `CAUSTIC_TRAIN_CONDITIONING` (Zeile 1082)  
   - **Typ:** 5 (Unpersönlicher Stil — Verbot von „Sie“)  
   - **Schweregrad:** MITTEL  
   - **AKTUELL:** `Prüfen Sie die ausgewiesenen Grenzen vor der Quellenübernahme.`  
   - **ERSATZ:** `Die ausgewiesenen Grenzen vor der Quellenübernahme prüfen.`

---

### Gruppe 2: `IMAGE_WARNING_TITLE` (Zeilen 1097–1167)

6. **Map:** `IMAGE_WARNING_TITLE_DE` | **Key:** `IMAGE_BACKGROUND_DEGENERATE` (Zeile 1136)  
   - **Typ:** 4 (Inkonsistenter Fachbegriff: „Untergrund“ vs. „Hintergrund“)  
   - **Schweregrad:** NIEDRIG  
   - **AKTUELL:** `Untergrundmodell entartet`  
   - **ERSATZ:** `Hintergrundmodell entartet`  
   *(Harmonisierung mit „Hintergrund-Modell“ in Z. 1028).*

7. **Map:** `IMAGE_WARNING_TITLE_DE` | **Key:** `IMAGE_PEDESTAL_HINT` (Zeile 1147)  
   - **Typ:** 4 (Inkonsistenter Fachbegriff: „Untergrund“ vs. „Hintergrund“)  
   - **Schweregrad:** NIEDRIG  
   - **AKTUELL:** `Untergrundsockel`  
   - **ERSATZ:** `Hintergrundsockel`

8. **Map:** `IMAGE_WARNING_TITLE_DE` | **Key:** `IMAGE_ABSORBED_POWER` (Zeile 1155)  
   - **Typ:** 2 (Bedeutung weicht ab / Grammatik)  
   - **Schweregrad:** NIEDRIG  
   - **AKTUELL:** `Absorbierte Leistungsflügel`  
   - **ERSATZ:** `Strahlflügel mit Leistungsverlust`  
   *(EN: „Absorbed-power wing“ beschreibt einen Flügel mit Verlustleistung; „Absorbierte Leistungsflügel“ ist missverständlich).*

9. **Map:** `IMAGE_WARNING_TITLE_DE` | **Key:** `IMAGE_BACKGROUND_GRADIENT_IN_REFERENCE` (Zeile 1165)  
   - **Typ:** 4 (Inkonsistenter Fachbegriff: „Untergrund“ vs. „Hintergrund“)  
   - **Schweregrad:** NIEDRIG  
   - **AKTUELL:** `Untergrundreferenz ist verkippt`  
   - **ERSATZ:** `Hintergrundreferenz ist verkippt`  
   *(In Z. 1166 direkt darunter wird bereits „Hintergrundreferenz“ verwendet).*

---

### Gruppe 3: `CAUSTIC_REASON` (Zeilen 1178–1390)

10. **Map:** `CAUSTIC_REASON_EN` | **Key:** `radiometry-false-color` (Zeile 1182)  
    - **Typ:** 6 (Englische Qualität: US-Schreibweise)  
    - **Schweregrad:** NIEDRIG  
    - **AKTUELL:** `False-colour encoding is not a linear radiometric channel.`  
    - **ERSATZ:** `False-color encoding is not a linear radiometric channel.`

11. **Map:** `CAUSTIC_REASON_DE` | **Key:** `mapping-unconfirmed` (Zeile 1298)  
    - **Typ:** 5 (Grammatik & typografische Anführungszeichen)  
    - **Schweregrad:** MITTEL  
    - **AKTUELL:** `Bildachsen entsprechen den Laborachsen nicht bestätigt — Aussage in ‚Kamera & Aufnahme‘ setzen.`  
    - **ERSATZ:** `Übereinstimmung der Bildachsen mit den Laborachsen nicht bestätigt — Aussage in „Kamera & Aufnahme“ setzen.`

12. **Map:** `CAUSTIC_REASON_DE` | **Key:** `radiometry-unknown` (Zeile 1299)  
    - **Typ:** 5 (Typografische Anführungszeichen)  
    - **Schweregrad:** NIEDRIG  
    - **AKTUELL:** `...Aussage in ‚Kamera & Aufnahme‘ setzen.`  
    - **ERSATZ:** `...Aussage in „Kamera & Aufnahme“ setzen.`

13. **Map:** `CAUSTIC_REASON_DE` | **Key:** `flat-field-unknown` (Zeile 1305)  
    - **Typ:** 5 (Typografische Anführungszeichen)  
    - **Schweregrad:** NIEDRIG  
    - **AKTUELL:** `...Aussage in ‚Kamera & Aufnahme‘ setzen.`  
    - **ERSATZ:** `...Aussage in „Kamera & Aufnahme“ setzen.`

14. **Map:** `CAUSTIC_REASON_EN` | **Key:** `noise-model-realizations-low` (Zeile 1208)  
    - **Typ:** 6 (Englische Qualität: US-Schreibweise)  
    - **Schweregrad:** NIEDRIG  
    - **AKTUELL:** `Too few noise realisations were usable to build the frame noise model.`  
    - **ERSATZ:** `Too few noise realizations were usable to build the frame noise model.`

15. **Map:** `CAUSTIC_REASON_DE` | **Key:** `resolution-low` (Zeile 1353)  
    - **Typ:** 2 (Bedeutung weicht ab / Verkürzung)  
    - **Schweregrad:** NIEDRIG  
    - **AKTUELL:** `Die Strahlbreite liegt nahe an der Pixelgrenze.`  
    - **ERSATZ:** `Die Strahlbreite liegt nahe an der Pixel-Abtastgrenze.`  
    *(EN: „pixel sampling limit“).*

16. **Map:** `CAUSTIC_REASON_DE` | **Key:** `delivered-population-frames-below-five` (Zeile 1381)  
    - **Typ:** 4 (Inkonsistenter Fachbegriff: „geliefertes Produkt“ / Kovarianz)  
    - **Schweregrad:** MITTEL  
    - **AKTUELL:** `Die Populations-Kovarianz braucht mindestens fünf Frames.`  
    - **ERSATZ:** `Die gelieferte Populations-Kovarianz braucht mindestens fünf Frames.`  
    *(EN: „Population delivered covariance“).*

17. **Map:** `CAUSTIC_REASON_DE` | **Key:** `coupling-evidence-unavailable` (Zeile 1383)  
    - **Typ:** 2 (Bedeutung weicht ab)  
    - **Schweregrad:** MITTEL  
    - **AKTUELL:** `Mit den vorhandenen Daten lässt sich die Verträglichkeit mit dem entkoppelten Quellenmodell nicht prüfen.`  
    - **ERSATZ:** `Mit den vorhandenen Daten lässt sich die Verträglichkeit mit dem entkoppelten Quellenmodell nicht belegen.`  
    *(EN: „cannot establish compatibility“ = nicht belegen/nachweisen, nicht „nicht prüfen“).*

18. **Map:** `CAUSTIC_REASON_DE` | **Key:** `measurement-generation-unverified` (Zeile 1386)  
    - **Typ:** 5 (Unpersönlicher Stil — Verbot von „Sie“)  
    - **Schweregrad:** MITTEL  
    - **AKTUELL:** `Erzeugen Sie das Messensemble mit seinen ursprünglichen Kampagneneingaben neu, bevor Sie eine rückgerechnete Quelle übernehmen.`  
    - **ERSATZ:** `Das Messensemble mit seinen ursprünglichen Kampagneneingaben neu erzeugen, bevor eine rückgerechnete Quelle übernommen wird.`

19. **Map:** `CAUSTIC_REASON_DE` | **Key:** `measurement-generation-recalculation-required` (Zeile 1388)  
    - **Typ:** 5 (Unpersönlicher Stil — Verbot von „Sie“)  
    - **Schweregrad:** MITTEL  
    - **AKTUELL:** `Bitte erzeugen Sie es aus den Originalbeobachtungen neu.`  
    - **ERSATZ:** `Bitte das Ensemble aus den Originalbeobachtungen neu erzeugen.`

---

### Gruppe 4: `CAUSTIC_FLOW_REASON` (Zeilen 1273–1414)

20. **Map:** `CAUSTIC_FLOW_REASON_DE` | **Key:** `mapping-unconfirmed` (Zeile 1398)  
    - **Typ:** 5 (Grammatik)  
    - **Schweregrad:** MITTEL  
    - **AKTUELL:** `Bildachsen entsprechen den Laborachsen nicht bestätigt.`  
    - **ERSATZ:** `Übereinstimmung der Bildachsen mit den Laborachsen ist nicht bestätigt.`

21. **Map:** `CAUSTIC_FLOW_REASON_DE` | **Key:** `no-observations` (Zeile 1407)  
    - **Typ:** 5 (Unpersönlicher Stil — Verbot von „du“)  
    - **Schweregrad:** MITTEL  
    - **AKTUELL:** `Beobachte zuerst die Frames.`  
    - **ERSATZ:** `Zuerst die Frames beobachten.`

22. **Map:** `CAUSTIC_FLOW_REASON_DE` | **Key:** `handoff-needs-review` (Zeile 1411)  
    - **Typ:** 4 (Inkonsistenter Fachbegriff: „Freigabe“) & Typ 2  
    - **Schweregrad:** MITTEL  
    - **AKTUELL:** `Die Übernahme-Bestätigung setzen.`  
    - **ERSATZ:** `Die Freigabebestätigung für „prüfen“ setzen.`  
    *(EN: „Confirm the review override“; vgl. Freigabe in Z. 2878).*

23. **Map:** `CAUSTIC_FLOW_REASON_DE` | **Key:** `statements-unconfirmed` (Zeile 1413)  
    - **Typ:** 5 (Typografische Anführungszeichen)  
    - **Schweregrad:** NIEDRIG  
    - **AKTUELL:** `...Ebenen bleiben auf prüfen.`  
    - **ERSATZ:** `...Ebenen bleiben auf „prüfen“.`

---

### Gruppe 5: `TRAIN_REASON` (Zeilen 1427–1539)

24. **Map:** `TRAIN_REASON_DE` | **Key:** `bundle-carries-no-source` (Zeile 1525)  
    - **Typ:** 5 (Unpersönlicher Stil — Verbot von „Sie“)  
    - **Schweregrad:** MITTEL  
    - **AKTUELL:** `Laden Sie es stattdessen im Kaustik-Reiter.`  
    - **ERSATZ:** `Stattdessen im Kaustik-Reiter laden.`

---

### Gruppe 6: `TRAIN_FORM_ERROR` (Zeilen 1541–1561)

25. **Map:** `TRAIN_FORM_ERROR_DE` | **Key:** `sourceToEntryUncertainty` (Zeile 1555)  
    - **Typ:** 5 (Unpersönlicher Stil — Verbot von „Sie“)  
    - **Schweregrad:** MITTEL  
    - **AKTUELL:** `Geben Sie die Unsicherheit des Abstands L an oder wählen Sie fest oder unbekannt.`  
    - **ERSATZ:** `Die Unsicherheit des Abstands L angeben oder fest bzw. unbekannt wählen.`

26. **Map:** `TRAIN_FORM_ERROR_DE` | **Key:** `entryZUncertainty` (Zeile 1556)  
    - **Typ:** 5 (Unpersönlicher Stil — Verbot von „Sie“)  
    - **Schweregrad:** MITTEL  
    - **AKTUELL:** `Geben Sie die Unsicherheit der Eintrittsposition in µm an oder wählen Sie fest oder unbekannt.`  
    - **ERSATZ:** `Die Unsicherheit der Eintrittsposition in µm angeben oder fest bzw. unbekannt wählen.`

27. **Map:** `TRAIN_FORM_ERROR_DE` | **Key:** `apertureRadiusMm` (Zeile 1558)  
    - **Typ:** 5 (Präzise Formulierung)  
    - **Schweregrad:** NIEDRIG  
    - **AKTUELL:** `Die freie Öffnung muss ein positiver Radius in mm sein.`  
    - **ERSATZ:** `Der Radius der freien Öffnung muss eine positive Zahl in mm sein.`  
    *(EN: „The clear aperture radius must be a positive number in mm“).*

28. **Map:** `TRAIN_FORM_ERROR_DE` | **Key:** `focalLengthUncertainty` (Zeile 1559)  
    - **Typ:** 5 (Unpersönlicher Stil — Verbot von „Sie“)  
    - **Schweregrad:** MITTEL  
    - **AKTUELL:** `Geben Sie die Unsicherheit der Brennweite an oder wählen Sie fest oder unbekannt.`  
    - **ERSATZ:** `Die Unsicherheit der Brennweite angeben oder fest bzw. unbekannt wählen.`

29. **Map:** `TRAIN_FORM_ERROR_DE` | **Key:** `fileOptic` (Zeile 1560)  
    - **Typ:** 5 (Unpersönlicher Stil — Verbot von „Sie“)  
    - **Schweregrad:** MITTEL  
    - **AKTUELL:** `Laden Sie eine Optik-Datei, bevor die Diagnose rechnet.`  
    - **ERSATZ:** `Vor der Diagnose ist eine Optik-Datei zu laden.`

---

### Gruppe 7: `en` / `de` (Strings) — Allgemeine & Beamline-Texte

30. **Map:** `de` | **Key:** `modeNote` (Zeile 2636)  
    - **Typ:** 3 (Nicht übersetzter Text)  
    - **Schweregrad:** NIEDRIG  
    - **AKTUELL:** `...setzt das Envelope-M². Für ECHTE Moden-Felder im Feld-Tab...`  
    - **ERSATZ:** `...setzt das Hüllkurven-M². Für ECHTE Moden-Felder im Feld-Modus...`

31. **Map:** `de` | **Key:** `plotTitle` (Zeile 2727)  
    - **Typ:** 3 (Nicht übersetzter Text)  
    - **Schweregrad:** NIEDRIG  
    - **AKTUELL:** `STRAHL-ENVELOPE — 1/e²-RADIUS über z`  
    - **ERSATZ:** `STRAHL-HÜLLKURVE — 1/e²-RADIUS über z`

---

### Gruppe 8: `en` / `de` (Strings) — Messstrecke (Measurement Train)

32. **Map:** `de` | **Key:** `trainAdoptMeasured` (Zeile 2677)  
    - **Typ:** 2 (Bedeutung weicht ab / irreführende UI-Aktion)  
    - **Schweregrad:** HOCH  
    - **AKTUELL:** `Als Messquelle übernehmen`  
    - **ERSATZ:** `An der Messebene übernehmen`  
    *(EN: „Use at measurement plane“. Der Button übernimmt den Strahl direkt am Messort ohne Rückrechnung, im Gegensatz zu `trainAdoptSource` [Rückgerechnete Quelle übernehmen]. Die aktuelle deutsche Übersetzung „Als Messquelle übernehmen“ stiftet gravierende Verwirrung mit der tatsächlichen Quellübernahme).*

33. **Map:** `de` | **Key:** `trainV2Label` (Zeile 2681)  
    - **Typ:** 2 (Optischer Fachbegriff)  
    - **Schweregrad:** MITTEL  
    - **AKTUELL:** `Verkleinerungsmaß V²`  
    - **ERSATZ:** `Abbildungsmaßstab V²`  
    *(EN: „Magnification V²“ — V² kann Vergrößerung oder Verkleinerung sein; der Standardbegriff ist „Abbildungsmaßstab V²“).*

34. **Map:** `de` | **Key:** `trainNeededEntryZLabel` (Zeile 2684)  
    - **Typ:** 2 (Falsche Bedeutung / Fehlübersetzung)  
    - **Schweregrad:** HOCH  
    - **AKTUELL:** `Bedingte Genauigkeit (1 % w₀)`  
    - **ERSATZ:** `Erforderliche Positionsschranke (1 % w₀)`  
    *(EN: „Required position bound (1% w₀)“ — „Position bound“ ist eine Positionsschranke [vgl. Z. 1094], keine „Genauigkeit“).*

35. **Map:** `de` | **Key:** `trainFocalAdviceLabel` (Zeile 2686)  
    - **Typ:** 5 (Unnatürlicher Wortlaut)  
    - **Schweregrad:** NIEDRIG  
    - **AKTUELL:** `Brennweitenrat`  
    - **ERSATZ:** `Brennweiten-Empfehlung`

36. **Map:** `de` | **Key:** `trainLoadZmx` (Zeile 2692)  
    - **Typ:** 5 (Typografie: Auslassungspunkte)  
    - **Schweregrad:** NIEDRIG  
    - **AKTUELL:** `ZMX laden...`  
    - **ERSATZ:** `ZMX laden…`  
    *(Typografische Ellipse `…` statt dreier Punkte `...`, vgl. EN Z. 1723).*

37. **Map:** `de` | **Key:** `trainDiagnoseInvalid` (Zeile 2695)  
    - **Typ:** 5 (Unpersönlicher Stil — Verbot von „Sie“)  
    - **Schweregrad:** MITTEL  
    - **AKTUELL:** `Korrigieren Sie die unten genannten Eingaben, bevor die Diagnose rechnet.`  
    - **ERSATZ:** `Die unten genannten Eingaben korrigieren, bevor die Diagnose rechnet.`

38. **Map:** `de` | **Key:** `trainNoFitYet` (Zeile 2696)  
    - **Typ:** 5 (Unpersönlicher Stil — Verbot von „Sie“) & Typ 2  
    - **Schweregrad:** MITTEL  
    - **AKTUELL:** `Werten Sie die Kampagne zuerst aus. Ohne Fit gibt es nichts zurückzurechnen.`  
    - **ERSATZ:** `Zuerst die Kampagne fitten. Ohne Fit gibt es nichts zurückzurechnen.`  
    *(EN: „Fit the campaign first“).*

39. **Map:** `de` | **Key:** `trainWavelengthChangeNotice` (Zeile 2703)  
    - **Typ:** 5 (Unpersönlicher Stil — Verbot von „Sie“)  
    - **Schweregrad:** MITTEL  
    - **AKTUELL:** `Prüfen Sie die im aktuellen Strahlengang gespeicherten Brechzahlen.`  
    - **ERSATZ:** `Die im aktuellen Strahlengang gespeicherten Brechzahlen prüfen.`

40. **Map:** `de` | **Key:** `trainLoadSourceFromFile` (Zeile 2707)  
    - **Typ:** 5 (Typografie: Auslassungspunkte)  
    - **Schweregrad:** NIEDRIG  
    - **AKTUELL:** `Quelle aus Datei laden...`  
    - **ERSATZ:** `Quelle aus Datei laden…`

41. **Map:** `de` | **Key:** `trainDeclAxesStatement` (Zeile 2714)  
    - **Typ:** 5 (Grammatik)  
    - **Schweregrad:** NIEDRIG  
    - **AKTUELL:** `Ich erkläre das Quellenmodell als entlang der Laborachsen entkoppelt.`  
    - **ERSATZ:** `Ich erkläre das Quellenmodell entlang der Laborachsen für entkoppelt.`

---

### Gruppe 9: `en` / `de` (Strings) — Kaustik-Reiter & `causticInfo`

42. **Map:** `de` | **Key:** `causticHandoffIdle` (Zeile 2877)  
    - **Typ:** 5 (Unpersönlicher Stil — Verbot von „Sie“)  
    - **Schweregrad:** MITTEL  
    - **AKTUELL:** `Nach dem Fit können Sie das Ergebnis als Messquelle in den Strahlengang übernehmen.`  
    - **ERSATZ:** `Nach dem Fit kann das Ergebnis als Messquelle in den Strahlengang übernommen werden.`

43. **Map:** `de` | **Key:** `causticReviewConfirm` (Zeile 2878)  
    - **Typ:** 5 (Typografische Anführungszeichen)  
    - **Schweregrad:** NIEDRIG  
    - **AKTUELL:** `...damit das Ergebnis trotz ‚prüfen‘ übernommen werden kann.`  
    - **ERSATZ:** `...damit das Ergebnis trotz „prüfen“ übernommen werden kann.`

44. **Map:** `de` | **Key:** `causticOverrideTitle` (Zeile 2893)  
    - **Typ:** 5 (Typografische Anführungszeichen)  
    - **Schweregrad:** NIEDRIG  
    - **AKTUELL:** `Gesperrte Ebene auf prüfen anheben`  
    - **ERSATZ:** `Gesperrte Ebene auf „prüfen“ anheben`

45. **Map:** `de` | **Key:** `causticViewerDisplayNote` (Zeile 2954)  
    - **Typ:** 2 (Gravierende Falschübersetzung / falsche Bedeutung)  
    - **Schweregrad:** HOCH  
    - **AKTUELL:** `...die Strecke zeigt trotzdem die schwächeren Flügel.`  
    - **ERSATZ:** `...die Kontrastspreizung macht die schwächeren Flügel trotzdem sichtbar.`  
    *(EN: „the stretch still shows the fainter tails“. „Strecke“ ist eine sinnentstellende Übersetzung von „stretch“ [Kontrastspreizung]; in Zeile 3452 wurde derselbe Satz korrekt mit „Kontrastspreizung“ übersetzt).*

46. **Map:** `de` | **Key:** `causticViewerNotObservedNote` (Zeile 2981)  
    - **Typ:** 5 (Typografische Anführungszeichen)  
    - **Schweregrad:** NIEDRIG  
    - **AKTUELL:** `...erscheinen nach ‚Frames beobachten‘.`  
    - **ERSATZ:** `...erscheinen nach „Frames beobachten“.`

47. **Map:** `de` | **Key:** `causticEnsembleAtBoundary` (Zeile 2990)  
    - **Typ:** 7 (Interpunktions-Diskrepanz gegenüber EN)  
    - **Schweregrad:** NIEDRIG  
    - **AKTUELL:** `(fraction) => Anteil an der Grenze M² = 1: ${fraction}`  
    - **ERSATZ:** `(fraction) => Anteil an der Grenze M² = 1 ${fraction}`  
    *(EN: „share at the M² = 1 boundary ${fraction}“ ohne Doppelpunkt).*

48. **Map:** `de` | **Key:** `causticRadiometryHint` (Zeile 3010)  
    - **Typ:** 5 (Typografische Anführungszeichen)  
    - **Schweregrad:** NIEDRIG  
    - **AKTUELL:** `...das Ergebnis bleibt dann auf ‚prüfen‘.`  
    - **ERSATZ:** `...das Ergebnis bleibt dann auf „prüfen“.`

49. **Map:** `de` | **Key:** `causticCameraStatementsMissing` (Zeile 3030)  
    - **Typ:** 5 (Typografische Anführungszeichen)  
    - **Schweregrad:** NIEDRIG  
    - **AKTUELL:** `...Ebenen bleiben auf ‚prüfen‘`  
    - **ERSATZ:** `...Ebenen bleiben auf „prüfen“`

50. **Map:** `de` | **Key:** `causticFlowJumpLut` (Zeile 3087)  
    - **Typ:** 5 (Typografische Anführungszeichen)  
    - **Schweregrad:** NIEDRIG  
    - **AKTUELL:** `Zu ‚Rohdaten ohne Anzeigekurve‘ springen`  
    - **ERSATZ:** `Zu „Rohdaten ohne Anzeigekurve“ springen`

51. **Map:** `de` | **Key:** `causticFlowJumpLinearity` (Zeile 3088)  
    - **Typ:** 5 (Typografische Anführungszeichen)  
    - **Schweregrad:** NIEDRIG  
    - **AKTUELL:** `Zu ‚Sensor linear und nirgends gesättigt‘ springen`  
    - **ERSATZ:** `Zu „Sensor linear und nirgends gesättigt“ springen`

52. **Map:** `de` | **Key:** `causticFlowJumpFlatField` (Zeile 3089)  
    - **Typ:** 5 (Typografische Anführungszeichen)  
    - **Schweregrad:** NIEDRIG  
    - **AKTUELL:** `Zu ‚Pixel-Empfindlichkeit über den Sensor‘ springen`  
    - **ERSATZ:** `Zu „Pixel-Empfindlichkeit über den Sensor“ springen`

53. **Map:** `de` | **Key:** `causticFlowJumpMapping` (Zeile 3090)  
    - **Typ:** 5 (Typografische Anführungszeichen)  
    - **Schweregrad:** NIEDRIG  
    - **AKTUELL:** `Zu ‚Bildachsen entsprechen den Laborachsen‘ springen`  
    - **ERSATZ:** `Zu „Bildachsen entsprechen den Laborachsen“ springen`

54. **Map:** `de` | **Key:** `causticFlowMissingBody` (Zeile 3097)  
    - **Typ:** 5 (Typografische Anführungszeichen)  
    - **Schweregrad:** NIEDRIG  
    - **AKTUELL:** `...bleibt jede beobachtete Ebene auf prüfen.`  
    - **ERSATZ:** `...bleibt jede beobachtete Ebene auf „prüfen“.`

55. **Map:** `de` | **Key:** `causticFlowMissingMapping` (Zeile 3101)  
    - **Typ:** 5 (Grammatik)  
    - **Schweregrad:** MITTEL  
    - **AKTUELL:** `Bildachsen entsprechen den Laborachsen nicht bestätigt`  
    - **ERSATZ:** `Übereinstimmung der Bildachsen mit den Laborachsen ist nicht bestätigt`

56. **Map:** `de` | **Key:** `causticFlowReviewTitleReview` (Zeile 3105)  
    - **Typ:** 5 (Typografische Anführungszeichen)  
    - **Schweregrad:** NIEDRIG  
    - **AKTUELL:** `(n) => ${n} Ebenen auf prüfen`  
    - **ERSATZ:** `(n) => ${n} Ebenen auf „prüfen“`

57. **Map:** `de` | **Key:** `causticFlowRadiometryWhyReview` (Zeilen 3111–3112)  
    - **Typ:** 5 (Unpersönlicher Stil — Verbot von „Ihre“ & typografische Anführungszeichen)  
    - **Schweregrad:** MITTEL  
    - **AKTUELL:** `Die drei Aussagen in ‚Kamera & Aufnahme‘ sind Ihre. Bis die Sensor-Linearität bestätigt ist und die Pixel-Empfindlichkeit nicht auf ‚nicht geprüft‘ steht, bleibt jede Ebene auf prüfen. Rohdaten ohne Anzeigekurve halten fest, dass Pixelwerte proportional zur Lichtmenge sind; sie heben die Linearitäts-Aussage nicht allein.`  
    - **ERSATZ:** `Die drei Aussagen in „Kamera & Aufnahme“ sind Nutzerangaben. Bis die Sensor-Linearität bestätigt ist und die Pixel-Empfindlichkeit nicht auf „nicht geprüft“ steht, bleibt jede Ebene auf „prüfen“. Rohdaten ohne Anzeigekurve halten fest, dass Pixelwerte proportional zur Lichtmenge sind; sie heben die Linearitäts-Aussage nicht allein.`

58. **Map:** `de` | **Key:** `causticInfo.backgroundMethod` (Zeile 3149)  
    - **Typ:** 2 (Bedeutung weicht ab / falscher Begriff)  
    - **Schweregrad:** NIEDRIG  
    - **AKTUELL:** `Eine Änderung verwirft alle beobachteten Ebenen.`  
    - **ERSATZ:** `Eine Änderung verwirft alle beobachteten Frames.`  
    *(EN: „discards all observed frames“).*

59. **Map:** `de` | **Key:** `causticInfo.reviewConfirm` (Zeile 3210)  
    - **Typ:** 5 (Unpersönlicher Stil — Verbot von „Sie“)  
    - **Schweregrad:** MITTEL  
    - **AKTUELL:** `...hält fest, dass Sie die Übernahme mit dokumentierter Freigabe akzeptieren.`  
    - **ERSATZ:** `...dokumentiert die Annahme der Übernahme mit Freigabe.`

60. **Map:** `de` | **Key:** `causticInfo.missingStatements` (Zeile 3220)  
    - **Typ:** 5 (Typografische Anführungszeichen)  
    - **Schweregrad:** NIEDRIG  
    - **AKTUELL:** `...bleibt das Ergebnis dann auf ‚prüfen‘. Vor dem Beobachten bestätigen, wenn die Ebenen wegen dieser Gründe nicht auf prüfen bleiben sollen.`  
    - **ERSATZ:** `...bleibt das Ergebnis dann auf „prüfen“. Vor dem Beobachten bestätigen, wenn die Ebenen aus diesen Gründen nicht auf „prüfen“ bleiben sollen.`

61. **Map:** `de` | **Key:** `causticInfo.apertureMarginModel` (Zeile 3222)  
    - **Typ:** 3 (Nicht übersetztes Wort „amber“)  
    - **Schweregrad:** NIEDRIG  
    - **AKTUELL:** `Unter 1,5 wird die Ebene amber markiert...`  
    - **ERSATZ:** `Unter 1,5 wird die Ebene gelb markiert...`

62. **Map:** `en` | **Key:** `causticInfo.viewerMetricCentroid` (Zeile 2222)  
    - **Typ:** 6 (Englische Qualität: US-Schreibweise)  
    - **Schweregrad:** NIEDRIG  
    - **AKTUELL:** `First-moment centre of the campaign observation...`  
    - **ERSATZ:** `First-moment center of the campaign observation...`

63. **Map:** `en` | **Key:** `causticInfo.apertureMarginModel` (Zeile 2243)  
    - **Typ:** 6 (Englische Qualität: US-Schreibweise)  
    - **Schweregrad:** NIEDRIG  
    - **AKTUELL:** `Aperture radius divided by the modelled beam radius at that plane.`  
    - **ERSATZ:** `Aperture radius divided by the modeled beam radius at that plane.`

---

### Gruppe 10: `en` / `de` (Strings) — Feld-Modus (Field Mode)

64. **Map:** `de` | **Key:** `propagating` (Zeile 3247)  
    - **Typ:** 5 (Unnatürlicher Wortlaut)  
    - **Schweregrad:** NIEDRIG  
    - **AKTUELL:** `Propagiere…`  
    - **ERSATZ:** `Ausbreitung wird berechnet…`  
    *(Unpersönlicher Zustand im Einklang mit „arbeitet…“ und „Hüllkurve wird propagiert“).*

65. **Map:** `de` | **Key:** `analyticNoteAp` (Zeile 3257)  
    - **Typ:** 3 (Nicht übersetzter Text)  
    - **Schweregrad:** NIEDRIG  
    - **AKTUELL:** `...zieht das Feld erwartungsgemäß von der paraxialen Envelope weg.`  
    - **ERSATZ:** `...zieht das Feld erwartungsgemäß von der paraxialen Hüllkurve weg.`

66. **Map:** `de` | **Key:** `analyticNoteOk` (Zeile 3258)  
    - **Typ:** 3 (Nicht übersetzter Text)  
    - **Schweregrad:** NIEDRIG  
    - **AKTUELL:** `...mit der Fast-Mode-Envelope überein...`  
    - **ERSATZ:** `...mit der Fast-Mode-Hüllkurve überein...`

---

### Gruppe 11: `en` / `de` (Strings) — Bildanalyse (Image Analyzer)

67. **Map:** `de` | **Key:** `imgBackground` (Zeile 3301)  
    - **Typ:** 4 (Inkonsistenter Fachbegriff: „Untergrund“ vs. „Hintergrund“)  
    - **Schweregrad:** NIEDRIG  
    - **AKTUELL:** `UNTERGRUND`  
    - **ERSATZ:** `HINTERGRUND`  
    *(Im Kaustik-Reiter konsistent „Hintergrund“).*

68. **Map:** `de` | **Key:** `imgDecoding` (Zeile 3317)  
    - **Typ:** 5 (Unpersönlicher Stil)  
    - **Schweregrad:** NIEDRIG  
    - **AKTUELL:** `Dekodiere…`  
    - **ERSATZ:** `Wird dekodiert…`  
    *(Vgl. Z. 2951: „Dieser Frame wird dekodiert…“).*

69. **Map:** `de` | **Key:** `imgBackgroundNoise` (Zeile 3330)  
    - **Typ:** 4 (Inkonsistenter Fachbegriff: „Untergrund“ vs. „Hintergrund“)  
    - **Schweregrad:** NIEDRIG  
    - **AKTUELL:** `UNTERGRUND / RAUSCHEN`  
    - **ERSATZ:** `HINTERGRUND / RAUSCHEN`

70. **Map:** `de` | **Key:** `imgFloorApplied` (Zeile 3338)  
    - **Typ:** 3 (Wörtliche/unvollständige Übersetzung) & Typ 5  
    - **Schweregrad:** NIEDRIG  
    - **AKTUELL:** `Boden angewandt`  
    - **ERSATZ:** `Rauschboden angewendet`  
    *(Harmonisierung mit Z. 3367 „angewandtem Rauschboden“).*

71. **Map:** `de` | **Key:** `imgFitBackground` (Zeile 3417)  
    - **Typ:** 4 (Inkonsistenter Fachbegriff: „Untergrund“ vs. „Hintergrund“)  
    - **Schweregrad:** NIEDRIG  
    - **AKTUELL:** `Fit-Untergrund`  
    - **ERSATZ:** `Fit-Hintergrund`

72. **Map:** `de` | **Key:** `imgGateClip` (Zeile 3437)  
    - **Typ:** 5 (Genus: „die ROI“)  
    - **Schweregrad:** NIEDRIG  
    - **AKTUELL:** `Prüfellipse im ROI`  
    - **ERSATZ:** `Prüfellipse in der ROI`  
    *(In ModeForge ist ROI primär feminin gebraucht: Z. 3185, 3187, 3311, 3452, 3465, 3543, 3567).*

73. **Map:** `de` | **Key:** `imgReasonApertureClipped` (Zeile 3499)  
    - **Typ:** 5 (Genus: „die ROI“)  
    - **Schweregrad:** NIEDRIG  
    - **AKTUELL:** `Ellipse durch das ROI beschnitten`  
    - **ERSATZ:** `Ellipse durch die ROI beschnitten`

74. **Map:** `de` | **Key:** `imgMomentBackgroundDominated` (Zeile 3513)  
    - **Typ:** 4 (Inkonsistenter Fachbegriff: „Untergrund“ vs. „Hintergrund“)  
    - **Schweregrad:** NIEDRIG  
    - **AKTUELL:** `untergrunddominiert`  
    - **ERSATZ:** `hintergrunddominiert`

75. **Map:** `de` | **Key:** `imgBgAutoRobustPlane` (Zeile 3541)  
    - **Typ:** 4 (Inkonsistenter Fachbegriff: „Untergrund“ vs. „Hintergrund“)  
    - **Schweregrad:** NIEDRIG  
    - **AKTUELL:** `Automatischer Untergrund: robuste Ebene über Eckreferenzen.`  
    - **ERSATZ:** `Automatischer Hintergrund: robuste Ebene über Eckreferenzen.`

76. **Map:** `de` | **Key:** `imgBgAutoNone` (Zeile 3542)  
    - **Typ:** 4 (Inkonsistenter Fachbegriff: „Untergrund“ vs. „Hintergrund“)  
    - **Schweregrad:** NIEDRIG  
    - **AKTUELL:** `Automatischer Untergrund: keine Untergrundkorrektur wurde angewendet.`  
    - **ERSATZ:** `Automatischer Hintergrund: keine Hintergrundkorrektur wurde angewendet.`

77. **Map:** `de` | **Key:** `imgProfileProjectionNote` (Zeile 3567)  
    - **Typ:** 4 (Inkonsistenter Fachbegriff: „Untergrund“ vs. „Hintergrund“)  
    - **Schweregrad:** NIEDRIG  
    - **AKTUELL:** `...plus dem aufsummierten Untergrund.`  
    - **ERSATZ:** `...plus dem aufsummierten Hintergrund.`

78. **Map:** `en` | **Key:** `imgProfileAxisNote` (Zeile 2590)  
    - **Typ:** 6 (Englische Qualität: US-Schreibweise)  
    - **Schweregrad:** NIEDRIG  
    - **AKTUELL:** `Position is the signed distance from the profile centre along the profile direction.`  
    - **ERSATZ:** `Position is the signed distance from the profile center along the profile direction.`

79. **Map:** `en` | **Key:** `imgSuggestionCalloutTighter` (Zeile 2591)  
    - **Typ:** 6 (Englische Qualität: US-Schreibweise)  
    - **Schweregrad:** NIEDRIG  
    - **AKTUELL:** `This run suggests a tighter ROI — apply it and analyse again.`  
    - **ERSATZ:** `This run suggests a tighter ROI — apply it and analyze again.`

80. **Map:** `en` | **Key:** `imgSuggestionCalloutWider` (Zeile 2592)  
    - **Typ:** 6 (Englische Qualität: US-Schreibweise)  
    - **Schweregrad:** NIEDRIG  
    - **AKTUELL:** `This run suggests a wider ROI — apply it and analyse again.`  
    - **ERSATZ:** `This run suggests a wider ROI — apply it and analyze again.`

81. **Map:** `en` | **Key:** `imgSuggestionCalloutShifted` (Zeile 2593)  
    - **Typ:** 6 (Englische Qualität: US-Schreibweise)  
    - **Schweregrad:** NIEDRIG  
    - **AKTUELL:** `This run suggests a differently placed ROI — apply it and analyse again.`  
    - **ERSATZ:** `This run suggests a differently placed ROI — apply it and analyze again.`

82. **Map:** `en` | **Key:** `imgSuggestionCalloutNumbers` (Zeile 2595)  
    - **Typ:** 6 (Englische Qualität: US-Schreibweise)  
    - **Schweregrad:** NIEDRIG  
    - **AKTUELL:** `...versus the analysed ${analyzedWidth}×${analyzedHeight} px.`  
    - **ERSATZ:** `...versus the analyzed ${analyzedWidth}×${analyzedHeight} px.`

83. **Map:** `en` | **Key:** `imgApplySuggestionRun` (Zeile 2598)  
    - **Typ:** 6 (Englische Qualität: US-Schreibweise)  
    - **Schweregrad:** NIEDRIG  
    - **AKTUELL:** `Apply and analyse again`  
    - **ERSATZ:** `Apply and analyze again`

84. **Map:** `de` | **Key:** `imgSuggestionCalloutTighter` / `imgSuggestionCalloutWider` / `imgSuggestionCalloutShifted` / `imgRoiFitNotNarrowed` (Zeilen 3569, 3570, 3571, 3577)  
    - **Typ:** 5 (Genus: „die ROI“)  
    - **Schweregrad:** NIEDRIG  
    - **AKTUELL:** `Dieser Lauf schlägt ein engeres ROI vor... / ein weiteres ROI / ein anders platziertes ROI / das ROI wird nicht weiter verengt.`  
    - **ERSATZ:** `Dieser Lauf schlägt eine engere ROI vor... / eine weitere ROI / eine anders platzierte ROI / die ROI wird nicht weiter verengt.`

---

## Zusammenfassung und Zählung nach Typen

| Typ | Beschreibung | Anzahl Befunde |
|---|---|---|
| **1** | Schlüssel fehlt im Zwillings-Map | **0** *(vollständige Symmetrie über alle 10 Map-Paare)* |
| **2** | Bedeutungsabweichung / Informationsverlust / Falschübersetzung | **10** *(davon 3 mit Schweregrad HOCH: Z. 2677, 2684, 2954)* |
| **3** | Nicht übersetzter Text (z. B. „Envelope“, „amber“) | **6** |
| **4** | Inkonsistente Fachbegriffe (insb. „Hintergrund“ vs. „Untergrund“, „gelieferte Kovarianz“) | **12** |
| **5** | Deutsche Sprachqualität (direkte Anrede „Sie/du/Ihre“, Grammatik, typografische Anführungszeichen, Genus) | **45** |
| **6** | Englische Sprachqualität (US-Schreibweise: *center*, *color*, *analyze*, *modeled*, *realizations*) | **10** |
| **7** | Platzhalter- & Formatierungsdiskrepanzen | **1** |
| **Gesamt** | | **84** |

---

## Bewertung durch den Manager (2026-10-01)

- Übernommen: 1–30, 32–64, 67–84, eingearbeitet von Sonnet 5.5 (high) in `apps/web/src/i18n.ts`. Betroffene Test-Literale wurden nachgezogen; das Verhalten ist unverändert.
- Entscheidungen:
  - 8: „Vom Hintergrund absorbierter Flügel“.
  - 22: „Die Freigabe trotz „prüfen“ bestätigen.“
  - 30: nur „Feld-Tab“ → „Feld-Modus“.
  - 57: „Angaben der Bedienperson“.
  - 61: „amber“ → „gelb“.
- Nicht übernommen: 31, 65 und 66. „Envelope“ bleibt als Fachwort der Feld-Ansicht.
- Nachbesserung durch den Manager: Der Hilfetext zur Freigabe-Bestätigung lautet jetzt „Nötig, wenn eine Achse oder das Ensemble nur auf „prüfen“ steht: hält fest, dass die Übernahme mit dokumentierter Freigabe angenommen wird.“
- Prüfung: Alle 19 Unit-Testdateien, die `i18n` importieren, sind grün (405/405). `typecheck:web` ist sauber.

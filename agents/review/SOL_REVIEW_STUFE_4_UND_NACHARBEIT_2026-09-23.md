# Review der Stufe 4 und der gesamten Nacharbeit — GPT-5.6 Sol, Denkstufe xhigh

Geprüfter Stand: `1902914` (Zweig `pack1`). Beauftragt vom Orchestrierung-Manager am 2026-09-23.
Vorgänger: `agents/review/SOL_REVIEW_STUFEN_2_3_2026-09-22.md` (Stand `f1cf414`).

**Gesamturteil: NEEDS-FIXES.** Von den zwölf alten Befunden sind sechs behoben, vier teilweise, zwei verschoben.
64 einschlägige Unit-Tests und der Wortlaut-Check liefen beim Prüfer; die Gegenbeispiele wurden zusätzlich dateilos ausgeführt.
E2E wurde nur lesend geprüft. Der Arbeitsbaum blieb unverändert.

---


[2026-09-23T10:50:39.058Z] Final output
| Alter Befund | Urteil auf `1902914` | Beleg |
|---|---|---|
| **HIGH 1 — Quellenprodukt** | **teilweise** | Fehlendes Delivered wird abgelehnt; `source:"intrinsic"` überspringt jedoch die Produktprüfung und akzeptiert Delivered-Aggregate samt gemischtem `xyDiagnostic` ([fit.ts:580](packages/caustic/src/fit.ts:580)). |
| **HIGH 2 — Evidenzbindung** | **teilweise** | Die neue Bindung prüft Nominalgruppen, aber nicht deren Entstehung aus den Bootstrap-Frames; Factory und Projektvalidator vertrauen weiterhin dem gespeicherten Modellurteil ([recovery-coupling.ts:273](packages/caustic/src/recovery-coupling.ts:273)). |
| **HIGH 3 — PSD-Prüfung** | **teilweise** | Die alte 2×2-Matrix wird abgewiesen, eine indefinite 3×3-Matrix wird am Nullpivot weiterhin still verändert ([recovery-ensemble.ts:236](packages/caustic/src/recovery-ensemble.ts:236)). |
| **HIGH 4 — Strahlbindung** | **verschoben** | Der Einzelvergleich ist exakt, wird aber beim Aktivieren eines bisher inaktiven Recovery-Datensatzes im Dateiweg umgangen ([bundle-interpretation.ts:416](packages/caustic/src/bundle-interpretation.ts:416)). |
| **MEDIUM 5 — Überlebendenbänder** | **teilweise** | Zensurformeln und 50-%-Sperre greifen; die Identifizierbarkeit der rangstabilisierten Kanten wird weiterhin falsch beurteilt ([recovery-conditioning.ts:159](packages/caustic/src/recovery-conditioning.ts:159)). |
| **MEDIUM 6 — Referenzebene** | **behoben** | Auftrag, Validator und Runner führen `zRefMm`; fehlende Messebene wird vor der Rechnung abgelehnt, die Quelle verlangt null ([API:1042](packages/api/src/index.ts:1042)). |
| **MEDIUM 7 — Gruppenordnung** | **behoben** | Doppelte `(zMm, groupId)` werden vom API-Validator abgelehnt und vom direkten Fit blockiert ([fit.ts:594](packages/caustic/src/fit.ts:594)). |
| **MEDIUM 8 — Digest-Rezepte** | **behoben** | Die bisherigen Einstiegspunkte delegieren an dieselbe kanonische Implementierung ([recovery-project.ts:220](packages/caustic/src/recovery-project.ts:220)). |
| **MEDIUM 9 — Positionsschranke** | **verschoben** | Das feinere Raster findet den alten Peak, übersieht aber weiterhin schmalere innere Überschreitungen ([deembed.ts:554](packages/caustic/src/deembed.ts:554)). |
| **LOW 10 — `rankError`** | **behoben** | Gemeldet wird nun die tatsächliche maximale Verschiebung der beiden äußeren Rangstatistiken ([recovery-conditioning.ts:180](packages/caustic/src/recovery-conditioning.ts:180)). |
| **LOW 11 — Positionsableitung** | **behoben** | Der Kommentar trennt das Rayleigh-Längen-Verhältnis ausdrücklich von der numerischen Positionsableitung ([deembed.ts:759](packages/caustic/src/deembed.ts:759)). |
| **LOW 12 — Normbezeichnungen** | **behoben** | Der Scope-Check läuft durch; die Ausnahmeliste enthält nur README und Impressum. |

**HIGH — Ein intrinsisch deklarierter Fit kann weiterhin Delivered-Werte verwenden.**  
[fit.ts:580](packages/caustic/src/fit.ts:580)

Ausgeführt mit den vorhandenen Produkt-Fixtures: Delivered-Aggregate an `fitAggregatedCampaign({... source:"intrinsic"})` übergeben.

```text
sSource aller Gruppen:       delivered-sample
deklarierte Fitquelle:       intrinsic
Fitstatus:                  ready
berechnetes w0:              0.22169047491190666 mm
tatsächliches intrinsic w0:  0.20000000000000015 mm
Differenz:                   0.02169047491190651 mm
xyDiagnostic.c:              0
Delivered-xyDiagnostic.c:    0.002286666666666667 mm²
```

Die Achsen verwenden Delivered, die Kreuzmomentdiagnostik Intrinsic. Die Produktprüfung muss für **jede** angeforderte Quelle gelten, einschließlich Intrinsic.

**HIGH — Die Rohframes können weiterhin fremde Nominalgruppen „belegen“.**  
[recovery-coupling.ts:221](packages/caustic/src/recovery-coupling.ts:221), [recovery-coupling.ts:388](packages/caustic/src/recovery-coupling.ts:388)

Ausgeführt: Fit und Nominalgruppen der gekoppelten Kampagne mit \(\rho=0{,}9\), dazu saubere Rohframes mit gleichen Gruppen-IDs und Positionen. Auch mit ausdrücklich gesetztem Kampagnen- und Fit-Fingerprint:

```text
Fit Cxy(0):                  0.9000000000000004 mm²
Rohframes Cxy:               0
bindRecoveryEvidenceToFit:   bound:true
assessRecoveryAxisModel:     compatible-assumption
```

Deine Vermutung trägt: Die Bindung liest die Nominalgruppen, der Bootstrap einen davon unabhängig austauschbaren Framekörper.

Zusätzlich bleiben die Persistenzgrenzen offen: Die bestehende Bindungsfixture enthält **null Nominalgruppen**. Eine Neuberechnung ergibt `undetermined / rank-deficient`; Factory, `validateSourceRecovery` und vollständiger API-Projektparser akzeptieren trotzdem ihr gespeichertes `compatible-assumption` ([recovery-project.ts:727](packages/caustic/src/recovery-project.ts:727)).

Erforderlich sind die reproduzierte Aggregation der echten Frames zum gewählten Produkt und die erneute Modellprüfung vor Quellenbildung beziehungsweise Import.

**HIGH — Ein einziges Bild zählt als sechs Wiederholungen.**  
[recovery-coupling.ts:312](packages/caustic/src/recovery-coupling.ts:312), [API:598](packages/api/src/index.ts:598)

Eigenständiger Repro ohne fremde Nominalgruppen: Pro Ebene denselben Frame sechsmal kopiert, anschließend daraus regulär aggregiert und gefittet.

```text
Arrayeinträge je Gruppe:     6
eindeutige frameIds:         1
assessRecoveryAxisModel:     compatible-assumption
Gründe:                     []
```

Gezählt wird die Arraylänge. Der Bootstrap behandelt Kopien eines Bildes als Wiederholungen und erzeugt künstlich verschwindende Streuung.

Dieselbe fehlende Eindeutigkeit beschädigt den kanonischen Digest: Zwei akzeptierte Frames namens `f0` mit `Cxy=0` beziehungsweise `0.0001 mm²` ergeben beim Vertauschen unterschiedliche Digests (`c666c720…` beziehungsweise `b0b8b325…`). Die einzige Digestfunktion sortiert nur nach `frameId` ([recovery-coupling.ts:54](packages/caustic/src/recovery-coupling.ts:54)). Doppelte Frameidentitäten müssen abgelehnt werden; die Wiederholungszahl muss unterschiedliche Beobachtungen zählen.

**HIGH — Die Strahlbindung lässt sich auf mehreren öffentlichen Wegen umgehen.**  
[API:666](packages/api/src/index.ts:666), [bundle-interpretation.ts:416](packages/caustic/src/bundle-interpretation.ts:416), [main.ts:2293](apps/web/src/main.ts:2293)

Der wichtigste Repro betrifft den vorgesehenen Dateiweg: Im Projekt bleibt der gemessene Strahl aktiv; daneben liegt ein Recovery-Datensatz. Nur dessen `recovered.beam.d4SigmaDiameterXmm` wird von 2 auf 3 mm geändert, der Nominalwert bleibt 2 mm.

```text
API-Projektparser:          ok:true
Bündeldeuter:               source-ready
applyBundleSourceToProject: applied
übernommene Breite:         3 mm
checkRecoveredBeamBinding: ok:false
```

Der Parser prüft die Recovery-Sektion nur bei bereits aktiver rückgerechneter Provenienz. Der Deuter aktiviert anschließend den bisher ungeprüften Datensatz.

Zwei weitere ausgeführte Gegenproben:

- `runHeadlessJobJson({kind:"modeforge-project", project})` propagiert eine allein am aktiven Strahl geänderte Breite von 3 mm: `ok:true`, Eingangsradius `1.5 mm`, keine Warnung. `runModeForgeProjectJson` lehnt dasselbe Projekt ab ([API:1841](packages/api/src/index.ts:1841)).
- Werden aktiver, gespeicherter und nominaler Strahl gemeinsam von 2 auf 3 mm geändert, akzeptieren Parser und Bindungsprüfung alles bei **unverändertem `recoveryDigest`**. Die drei Kopien bestätigen einander, ohne die inverse Rechnung zu bestätigen.

Auch die Fitflags bleiben nur an Kennungszeichenketten gebunden: `m2CanonicalizedNominal:false→true` bei unveränderten Fingerprints wird von der Factory übernommen ([recovered-source.ts:142](packages/caustic/src/recovered-source.ts:142)).

Jeder Aktivierungs- und Simulationsweg muss dieselben Prüfungen durchlaufen. Die Nominalwerte müssen gegen Fit und Train nachvollzogen werden; ein Vergleich untereinander veränderbarer Kopien genügt nicht.

**HIGH — C1 bestätigt: Der frische Reiterweg kann keine rückgerechnete Quelle erzeugen.**  
[main.ts:2554](apps/web/src/main.ts:2554), [main.ts:2693](apps/web/src/main.ts:2693), [main.ts:2833](apps/web/src/main.ts:2833)

Ohne vorhandenes `project.sourceRecovery` fehlen Evidenz und Sampling bereits beim Diagnoseauftrag. Ausgeführt mit gültigem Fit, Ensemble und Train:

```text
nominal:       footnote, adoptableAsSource:true
eligibility:   allowed:false
Grund:         sampling-declaration-missing
uncertainty:   null
warnings:      []
```

Die Checkbox hängt an `adoptableAsSource`; der Schreiber des erforderlichen Vertrags liegt hinter der gesperrten Übernahme. Der Vertrag muss aus den vorhandenen Messdaten und ausdrücklichen Erklärungen entstehen können, bevor eine Quellenübernahme versucht wird.

**HIGH — Eine abgelehnte Messquelle wird durch einen beliebigen Projektstrahl ersetzt.**  
[bundle-interpretation.ts:87](packages/caustic/src/bundle-interpretation.ts:87)

`extractMeasuredBeam()` verschluckt die Factory-Ablehnung und fällt auf `project.beam` zurück. Ausgeführter Repro mit realem API-Parser:

```text
Messarchiv:          λ = 1.064 µm, Fitstatus blocked
Projektstrahl:      Gaussian, λ = 0.532 µm, w0 = 9 mm, z0 = 77 mm
Parser:             ok:true
Bündelergebnis:     measured-offer
angebotene Quelle: D4σ = 18 mm, z0 = 77 mm, M² = 1
einziger Grund:    missing-train
```

Die Bestätigung nennt diesen unabhängigen Projektstrahl eine Quelle an der Messebene. Sie erklärt weder die Factory-Ablehnung noch den Ersatz. Ein vorhandenes, aber nicht übernehmbares Messarchiv muss benannt abgelehnt werden.

**MEDIUM — Die Zensurschwelle berücksichtigt die Rangstabilisierung nicht.**  
[recovery-conditioning.ts:159](packages/caustic/src/recovery-conditioning.ts:159), [recovery-conditioning.ts:328](packages/caustic/src/recovery-conditioning.ts:328)

Aus
\[
(1-f)F_S\leq F\leq(1-f)F_S+f
\]
folgen korrekt die Niveaus \((p-f)/(1-f)\) und \(p/(1-f)\). **Die Grenze \(f<0{,}025\) gilt aber nur für die unverschobenen äußeren Quantile.**

Bei 2048 Zügen und 50 Verwürfen:

```text
Überlebende:                  1998
zensiertes unteres Niveau:     0.000600600600600602
roher stabilisierter Rang:     0
roher oberer Rang:             1999
outerEdgesIdentified:          true
adoptableAsSource:             true
```

Der Code klemmt diese unbeobachtbaren Ränge auf Minimum und Maximum. Die Minimumskante hat hier eine Unterdeckungswahrscheinlichkeit von **30,1086 %**.

Beim bisherigen Rang-38/2011-Vertrag fehlen ab **38 unbekannten Extremzügen** äußere Rangstatistiken; höchstens 37 sind dafür unschädlich. Die Freigabe muss die Identifizierbarkeit der tatsächlich stabilisierten Ränge prüfen, statt ungültige Ränge still einzuklemmen.

**MEDIUM — Die Positionsschranke übersieht weiterhin innere Überschreitungen.**  
[deembed.ts:554](packages/caustic/src/deembed.ts:554)

Ausgeführt:

```js
const f = d => 1 + 0.02 * Math.exp(-(((d - 0.0153) / 0.00001) ** 2));
calculateSymmetricPositionBound(1, f);
```

Ergebnis: `{bound:null, reason:"insensitive"}`. Tatsächlich erreicht der Peak `1.02`; die erste 1-%-Überschreitung liegt bei **0.015291674453888422 mm**.

Das feste 16er-Raster und die nur nach erkannter Steigungsumkehr folgenden acht Punkte garantieren keine Intervallschranke. Ohne abgesicherte Extrema oder Intervallgrenzen muss das Ergebnis `undetermined` bleiben.

**MEDIUM — Der Bündeldeuter lehnt nicht in beiden Modi atomar ab.**  
[bundle-interpretation.ts:441](packages/caustic/src/bundle-interpretation.ts:441), [bundle-interpretation.ts:451](packages/caustic/src/bundle-interpretation.ts:451)

Ausgeführt mit zwei jeweils gültigen Strecken:

```text
project.sourceRecovery.train: f = 50 mm
train.json:                   f = 75 mm, korrekt neu gestempelt

beamline-source: refused
caustic-tab:     campaign
zurückgegeben:  Projekt mit 50 mm und Train mit 75 mm
warnings:       []
```

Ein syntaktisch kaputtes `ensemble.json` wird im Paketpfad ebenfalls still ausgelassen und `campaign` zurückgegeben. Die Äquivalenzprüfung und die Behandlung vorhandener ungültiger Mitglieder müssen vor jeder erfolgreichen Interpretation gelten.

**MEDIUM — Ein Kampagnenimport behält die Rückrechnung des vorherigen Fits.**  
[main.ts:1903](apps/web/src/main.ts:1903), [main.ts:2501](apps/web/src/main.ts:2501)

Der Import ersetzt Fit und Ensemble, erhält aber durch den Spread `trainResult`, `trainEligibility`, `trainDraft` und `setupMode`; auch `lastTrainRecovery` wird nicht gelöscht. `setProject()` invalidiert diese Felder ebenfalls nicht.

Der ausgeführte minimale Zustandsübergang ergibt:

```text
fit:               fit-new
trainResult:       result-old
trainEligibility:  allowed:true
trainDraft.f:      25 mm
lastTrainRecovery: train-old
```

Damit erscheint die alte Rückrechnung unter der neuen Kampagne. Beim Import müssen diese abgeleiteten Zustände invalidiert und die importierte Strecke konsistent restauriert werden.

**MEDIUM — C2 bestätigt: Der Messebenen-Dateiweg verliert die Leistung.**  
[bundle-interpretation.ts:95](packages/caustic/src/bundle-interpretation.ts:95)

Mit gespeicherten **7,25 W** liefert die Interpretation `measured-offer`, dessen Strahl `powerW:undefined` trägt. Die gespeicherte Leistung muss beim Wiederaufbau explizit übergeben werden. Der E2E-Test nimmt sie ausdrücklich aus dem Vergleich heraus ([measurement-train.spec.ts:386](tests/e2e/measurement-train.spec.ts:386)).

**MEDIUM — C3 bestätigt: Der gesperrte Knopf verschweigt seinen Grund.**  
[measurement-train.ts:192](apps/web/src/views/measurement-train.ts:192), [API:375](packages/api/src/index.ts:375)

Render-Repro mit gefüllter Rückrechnung und `blockedReason:"sampling-declaration-missing"`: **Grund nicht im HTML vorhanden**. Gleichzeitig erzeugt der API-Warnadapter beim frischen Fall keine Warnung, weil er `result.eligibility` ignoriert.

Der Sperrgrund muss unabhängig davon erscheinen, ob nominale Zahlen vorhanden sind. Der E2E-Test protokolliert das Fehlen lediglich, statt darauf zu prüfen ([measurement-train.spec.ts:514](tests/e2e/measurement-train.spec.ts:514)).

**MEDIUM — Zwei Warncodes sind im produktiven Recover-Weg unerreichbar.**  
[API:1913](packages/api/src/index.ts:1913), [deembed.ts:962](packages/caustic/src/deembed.ts:962), [recovery-warnings.ts:260](packages/caustic/src/recovery-warnings.ts:260)

- **`CAUSTIC_TRAIN_LONGER_FOCAL_LENGTH`:** Der Dispatcher übergibt niemals `focalAdvice`. Selbst ein direkter Factory-Aufruf mit 25→100 mm enthält anschließend nur `severity`, `code`, `message`, `detailEn`, `detailDe`; die vier Zahlenfelder fehlen.
- **`CAUSTIC_TRAIN_APERTURE_CLIPPED`:** Clipping beendet die Nominalrechnung vor der Warnfactory. Ausgeführt mit Aperturradius **0,01 mm**: Margin **0.04380417569301618**, Auftrag abgelehnt, kein Warncode.

Die anderen fünf Codes sind über die geprüften Wege erreichbar; EN/DE-Texte sind vorhanden. Brennweitenrat und Clippinggrund müssen durch den tatsächlichen Dispatcher transportiert werden, einschließlich der strukturierten Zahlen.

**LOW — Ein E2E-Vergleich kann ausschließlich an Anzeigerundung scheitern.**  
[measurement-train.spec.ts:437](tests/e2e/measurement-train.spec.ts:437)

D4σ wird zwischen vier Nachkommastellen und vier signifikanten Stellen mit `toBeCloseTo(...,6)` verglichen. Mit unveränderter physikalischer Breite **1.23456 mm**:

```text
Karte:                 1.2346
Strahlengangfeld:       1.235
Differenz:             0.0004 mm
tatsächlicher Matcher: fehlgeschlagen
```

Diesen Matcher habe ich ohne Browser ausgeführt. Der Vergleich muss die beiden Anzeigeauflösungen berücksichtigen oder die ungerundeten Daten vergleichen.

Zum übrigen Teil B: Im Quellmodus fand ich keinen Weg, der die archivierte Komponentenliste in die Ziel-Beamline übernimmt. Der normale Legacy-Zweig verlangt eine ausdrückliche Messebenenwahl und erzeugt keinen Identitäts-Train. In den geprüften neuen Bedienfunktionen fand ich keine eigene ABCD-Rückrechnung; die oben beschriebenen Vertrags- und Zustandslücken bleiben bestehen.

Zu **D1** trägt die behauptete Begründung im vorliegenden Code nicht: `recoveryDigestBody()` hasht `conditioning`, aber keine Bandobjekte ([recovery-project.ts:276](packages/caustic/src/recovery-project.ts:276)). Die vier neuen Bandfelder ändern daher **nicht automatisch jeden Recovery-Digest**. Bei identischen Digest-Eingaben ergab die ausgeführte Gegenprobe denselben Digest. Nominale Werte und Quantilkanten können ohne Verwürfe bitgleich bleiben; `rankError` wurde dagegen absichtlich numerisch geändert.

Zu **D2** ist die Toleranzänderung sachlich vertretbar. Nachgerechnet:

```text
f = 25 mm:  0.018046436356703666 mm, bitgleich
f = 100 mm: 0.3400004619428145 mm
Änderung:  −1.4210854715202004e−14 mm
```

`2e-6 mm` prüft den physikalischen Pin, ohne das ersetzte Suchverfahren auf seine letzten Bits festzulegen. Diese Toleranz beweist allerdings nicht die allgemeine Intervallsicherheit; der Gegenfall oben bleibt davon unberührt.

Die Fachteilprüfungen liefen mit **GPT‑5.6 Sol/xhigh**. **64 einschlägige Unit-Tests bestanden**, ebenso der Scope-Check; die Gegenbeispiele liefen zusätzlich dateilos. E2E wurde lesend geprüft, ohne Serverlauf. Der Arbeitsbaum blieb unverändert.

Zu **C1, der Evidenzdatenfrage**: **Ja, die Anwendung besitzt die Daten einer frisch beobachteten Kampagne.** `S.caustic.observations` enthält die echten Frame-Beobachtungen; dieselben Beobachtungen werden nach Gruppen zusammengeführt und gefittet. `S.caustic.groups` enthält die tatsächlich verwendeten Aggregate ([main.ts:1309](apps/web/src/main.ts:1309)). Der Webfit verwendet derzeit ausdrücklich `intrinsic`.

Der ehrliche Weg ist, daraus im Paket eine überprüfbar gebundene Evidenz zu bilden, ausreichende **unterschiedliche** Wiederholungen zu verlangen und `assessRecoveryAxisModel` tatsächlich auszuführen. Achsenannahme und Samplingabhängigkeit müssen ausdrücklich erklärt werden; sie lassen sich aus vorhandenen Frames nicht automatisch bestätigen. Erst danach dürfen Recovery, Factory und Archivierung die Quelle freigeben.

**In dieser Fassung liefert der frische Reiterweg deshalb nur Diagnose.** Der Dateiweg kann bereits vorhandene Recovery-Verträge übernehmen, besitzt aber die oben nachgewiesenen Prüflücken. Eine erfundene Evidenz wäre keine zulässige Auflösung des Henne-Ei-Problems.

Gesamturteil: **NEEDS-FIXES**.

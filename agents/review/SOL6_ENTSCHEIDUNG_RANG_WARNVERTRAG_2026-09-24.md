# Entscheidung Rangregel und Warnvertrag — GPT-6 Sol (xhigh), 2026-09-24

Auf `5b69cb7`, lesend. Anlass: Opus-Review der Evidenzwelle (`agents/review/OPUS_REVIEW_EVIDENZWELLE_2026-09-24.md`), MEDIUM-1, MEDIUM-2, LOW-1, LOW-4. Vom Orchestrierung-Manager als verbindlich übernommen.

**Umsetzung:** Entscheidung 2 (Warnvertrag, CLI-Exit) in der DeepSeek-Bahn `ws_f1bce87f`; Entscheidung 1 (Rangregel, q16/q84, strukturierter Konditionsgrund) folgt nach der M1-Bahn, weil beide `recovery-contracts.ts` brauchen.

**Planänderung:** Der feste Text von `CAUSTIC_TRAIN_SOURCE_REFUSED` in `Plan/MESSSTRECKE_RUECKRECHNUNG_PLAN v2.md` („…waist uncertainty exceeds the limit") wird durch einen allgemeinen Text zur Konditionsbeurteilung ersetzt (siehe dort).

## Bericht (wörtlich)

Der Baum ist der verlangte Stand: `package.json` nennt `modeforge`, HEAD ist `5b69cb7`. Ich habe keine Datei geändert; `git status --short` ist leer.

## Entscheidung 1 — Bandkanten

**Vertrag:** Die Stabilisierung wird zuerst auf den vollständigen \(N\) Ziehungen berechnet. Für \(p=0{,}025\), \(\sigma=2\) und die bestehende Rundung `Math.round` seien

\[
L=\operatorname{round}\!\left(\lceil pN\rceil-2\sqrt{Np(1-p)}\right),\qquad
U=\operatorname{round}\!\left(\lceil(1-p)N\rceil+2\sqrt{Np(1-p)}\right).
\]

Nach beliebiger Entfernung von \(r\) Werten sind die **Überlebendenränge** der unteren und oberen Kante \(L-r\) und \(U\). Beide sind genau dann identifiziert, wenn \(1\le L-r\) und \(U\le N-r\). Die Prüfung gilt für die *gerundeten ganzzahligen* Ränge; die heutige Prüfung eines ungerundeten, aus \(p'\) neu berechneten Rangs entfällt. Übergabe von ganzzahligen \(r,N\) vermeidet einen aus `rejectedFraction` zurückgerechneten Ziehungszähler.

Bei \(N=2048\) gilt \(L=38,\ U=2011\), also **\(r\le37\)**. Bei \(r=37\) werden Rang 1 und 2011 freigegeben; bei \(r=38\) keine äußere Kante. Außerhalb der Grenze dürfen Minimum und Maximum nur als gekennzeichnete Überlebenden-Diagnose erscheinen.

Das garantiert für **jede Verteilung der Verwürfe**, dass das freigegebene Band das stabilisierte Band der vollständigen Stichprobe umfasst. Ein endliches Stichprobenband kann eine Populationskante nicht ausnahmslos einschließen: Die Code-Zusage „nie schmaler als die Wahrheit“ muss deshalb diese deterministische Stichproben-Aussage und die verbleibende statistische Fehlwahrscheinlichkeit unterscheiden.

**Ausgeführte Zahlen, wörtliche Ausgabe der `node -e`-Rechnung** für den ungünstigen Fall „alle Verwürfe unter \(q_{0,025}\)“:

```text
{"N":2048,"p":0.025,"b":52,"u":1997,"s":14.130817386124555,"L":38,"U":2011,...}
{"f":0,"current":0.022176485586619745,"fixed":0.022176485586619745,"baseline":0.022176485586619745}
{"f":0.01,"current":0.04873905734278501,"fixed":0.022176485586621004,"baseline":0.022176485586619745}
{"f":0.02,"current":0.1376123232297027,"fixed":0.022176485586622177,"baseline":0.022176485586619745}
{"f":0.0225,"current":0.1945529117281329,"fixed":0.022176485586620418,"baseline":0.022176485586619745}
```

Die Wahrscheinlichkeit ist hier „freigegeben **und** untere Populationskante verfehlt“. Die obere Seite ist spiegelbildlich. Insbesondere wird aus 13,76 % bei 2 % Verwurf wieder 2,22 %.

**q16/q84:** Ja, sofern die archivierten `measurementBands`, `trainBands` und `combinedBands` als Bänder der vollständigen Ziehungen gelten. Dieselbe Rangregel ergibt \(L_{16}=295,\ U_{84}=1754\), identifiziert bis \(r=294\). Bei \(r=100\) stehen heute Überlebendenrang 280/1669, künftig 195/1754. Oberhalb der Grenze sind die inneren Kanten ausdrücklich bedingte Überlebenden-Diagnosen; sie steuern weiterhin keine Quellenfreigabe. Die gesonderten `recoveredEnsemble.intervals` müssen als empirische Überlebenden-Intervalle bezeichnet bleiben, wenn ihre Berechnung unverändert bleibt.

**Bewegung gegenüber `5b69cb7`:** Bei äußeren Kanten stimmen die Ränge für \(r=0…4\) überein. Sie ändern sich für \(r=5…45\); bei \(r=46…51\) sind die angezeigten Kanten bereits die Extrema. Ab \(r=52\) darf der heutige Rückfall auf unzensierte Niveaus keine Populationskante mehr behaupten; die angezeigten Ränge können erneut wechseln. `outerEdgesIdentified` kippt **nur für \(r=38…46\)** von wahr auf falsch. Ohne weiteren Blocker kippt dort auch `adoptableAsSource`; geänderte Breiten können zusätzlich eine Konditionsstufe verschieben. Bei \(r=0\) bleiben Zahlen und Flags gleich. Die Konditionsmeldung muss für **jedes \(r>0\)** die neue Rangregel zutreffend beschreiben.

Der berechnete **Recovery-Digest** hasht die Kondition einschließlich Meldung: Mit dieser Textkorrektur ändert er sich für jeden berechneten Fall mit \(r>0\); seine konkreten Hexwerte hängen vom Eingang ab. Verworfene Recovery-Digests und die Digests der unveränderten Ziehungsspalten ändern sich dadurch nicht. Änderungen an q16/q84 der `*Bands` allein gehen nicht direkt in den Recovery-Digest ein. Der gemessene Strahlqualitätsfaktor M² bleibt unberührt.

**Abnahmetests, vor dem Fix rot und danach grün:** In `recovery-stabilized-rank-identification.test.ts` die Grenze 46/47 durch 37/38 ersetzen und mit einer ganzzahligen Rampe erst die untersten, dann die obersten 37 Werte entfernen: Die neuen Kanten müssen die vollständigen Ränge 38/2011 exakt einschließen (**Toleranz 0**); die heutigen Ränge 7/2005 bei \(r=37\) verletzen das. Die binomialen Werte oben per Rekurrenz mit **absoluter Toleranz \(10^{-12}\)** prüfen. Dazu q16/q84 bei \(r=100\) auf 195/1754 und die Grenze 294/295 prüfen. `recovery-covariance-bands.test.ts`: Der bestehende Fall \(r=48\), Kanten 0/1 und „nicht identifiziert“, bleibt; ein Fall \(r=37\) belegt die neue Weitung. `recovery-conditioning.test.ts`: Fälle ohne Verwurf bleiben; ein ruhiger Fall 37/38 belegt Freigabe, Meldung und Flag.

## Entscheidung 2 — Warnvertrag

`CAUSTIC_TRAIN_SOURCE_REFUSED` erscheint **nur bei einer belegten Sperre durch die Konditionsbeurteilung**: gesperrte Konditionsstufe oder nicht identifizierte äußere Ränge. `conditioning.adoptableAsSource === false` genügt als Auslöser nicht, weil darin auch fremde Sperren stecken; `eligibility.allowed === false` genügt ebenfalls nicht. Der reine Rangfall braucht einen strukturierten Konditionsgrund in `eligibility.reasons`, das derzeit dabei leer sein kann. Der feste EN/DE-Text des Codes muss allgemein die fehlende Freigabefähigkeit durch die Konditionsbeurteilung nennen: „Taillenunsicherheit überschreitet den Grenzwert“ ist auch bei zu wenigen Ziehungen oder nicht identifizierten Rängen falsch.

Bei `sampling-declaration-missing`, fehlendem Ensemble, Modellablehnung und sonstiger reiner `eligibility`-Sperre erscheint **kein** `CAUSTIC_TRAIN_SOURCE_REFUSED`. Die Sperre erreicht den Aufrufer über `eligibility.allowed=false` und ihre Reason-Keys mit EN/DE-Reasontexten. Bei `result.ok === false` wird **keine Kondition erfunden**: `matrix-singular` und andere Gründe laufen über `result.reasons`/`errors`; der Headless-Dispatcher muss die Reason-Keys auch bei seinem äußeren `ok:false` weiterreichen. Beim belegten Abschneiden erscheint `CAUSTIC_TRAIN_APERTURE_CLIPPED` samt Modellmarge, aber kein Konditions-Sperrcode. Es bleiben sieben Warncodes. Der Dateiladepfad in `bundle-interpretation.ts` muss dieselbe Trennung anwenden und seine vorhandenen `reasons` weitergeben.

Damit wird in `recovery-bundle-api.test.ts` **I4a.4** für `matrix-singular` von `[CAUSTIC_TRAIN_SOURCE_REFUSED]` auf keine Recovery-Warnung geändert; Reason und Fehler bleiben prüfbar. Dort sind auch die Modell- und „nicht berechnet“-Fälle auf das Fehlen des falschen Codes zu prüfen. In `recovery-warnings-dispatch.test.ts` bleibt bei `sampling-declaration-missing` die Sperre samt Reason erhalten, die heutige Erwartung des Sperrcodes entfällt; echte Konditionssperre und belegtes Abschneiden erhalten getrennte Gegenproben.

**`run-headless.mjs`: ja, LOW-4 separat korrigieren.** Bei äußerem `ok:true`, aber innerem `measurement-train-recover.result.ok:false` wie beim Abschneiden muss Exit-Code 1 entstehen. Eine erfolgreich berechnete Diagnose mit `eligibility.allowed=false` bleibt ein erfolgreicher Job mit strukturierter Quellenverweigerung.

## Nicht geprüft

Es wurde kein Fix implementiert und daher kein Nachher-Digest oder Nachher-Testlauf gemessen. Vorhandene fünf Testdateien liefen lesend mit `node --test --test-isolation=none`: **30 bestanden**. Der gewöhnliche isolierte Aufruf scheiterte in dieser Umgebung vor den Tests an `spawn EPERM`. Gesamtsuite, E2E und CLI-Exit wurden nicht ausgeführt.
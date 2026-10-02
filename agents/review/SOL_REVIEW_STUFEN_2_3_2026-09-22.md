# Mathematisch-physikalisches Review der Stufen 2 und 3 — GPT-5.6 Sol, Denkstufe xhigh

Geprüfter Stand: `f1cf414` (Zweig `pack1`). Beauftragt vom Orchestrierung-Manager am 2026-09-22.
Gesamturteil des Prüfers: **NEEDS-FIXES** — 4 HIGH, 5 MEDIUM, 3 LOW.

Der Prüfer hat keine Datei geändert. Die während des Reviews entstandenen Arbeitsbaumänderungen (I4a/I4b) waren nicht Gegenstand.

---

## HIGH

### 1. Angefordertes Lieferprodukt fällt weiterhin still auf intrinsische Momente zurück

`packages/caustic/src/group.ts:619-624,1031-1032`  
`packages/caustic/src/fit.ts:425-527`  
`packages/api/src/index.ts:961-971`

Fehlt ein angefordertes `delivered-sample`/`delivered-population`, wählt `selectSCovariance()` intrinsische Momente. `fitAggregatedCampaign()` prüft die tatsächlichen `sSource`-Felder nicht, schreibt aber weiterhin `source: input.source` in den Fit.

Reproduktion mit `examples/caustic-fit.headless.json` und `source:"delivered-sample"`:

```text
deklarierte Fit-Quelle: delivered-sample
tatsächlich benutzte Gruppenquelle: intrinsic
Fitstatus: ready
w0x intrinsisch:           0.20000000000000015 mm
w0x behauptet delivered:   0.20000000000000015 mm
```

Alle zwölf Gruppen tragen `delivered-unavailable`; trotzdem entsteht ein `ready`-Fit. Der vorhandene Repro in `tests/unit/recovery-selection.test.ts:347-372` misst außerdem einen Lieferprodukt-Unterschied von mehr als `0.01 mm`.

Richtig wäre: Ist das verlangte Produkt nicht in jeder eingeschlossenen Gruppe als `estimate` vorhanden, muss der Fit benannt abgelehnt werden. `fitAggregatedCampaign()` muss zusätzlich `group.s.x/y.sSource === input.source` erzwingen.

Nebenstelle: `packages/caustic/src/fit.ts:323-331` berechnet `xyDiagnostic` selbst bei einem gültigen Lieferprodukt immer intrinsisch. Das H‑03-Tor verwendet es zwar richtigerweise nicht, der Fit ist damit aber weiterhin ein gemischtes Produkt.

### 2. H‑03 ist nicht an den geprüften Fit gebunden und kann umgestempelt werden

`packages/caustic/src/recovery-coupling.ts:66-82`  
`packages/caustic/src/recovery-ensemble.ts:581-593`  
`packages/caustic/src/recovered-source.ts:141-165`  
`packages/caustic/src/recovery-project.ts:296-375`

`assessRecoveryAxisModel()` liest `input.fit` nicht. Saubere Evidenz einer anderen Kampagne kann daher einen gekoppelten Fit als `compatible-assumption` freigeben. Factory und Projektvalidator rechnen das Urteil nicht neu, sondern vertrauen `model.status`, solange der Evidenzkörper seinen eigenen Digest reproduziert.

Mit dem H‑T1-Datensatz ergibt ein gekoppelter Fit mit \(\rho=0{,}9\), kombiniert mit der Evidenz der sauberen Kontrollkampagne, `compatible-assumption`.

Zusätzlich reaktivieren `recovery-coupling.ts:80-82` alle blockierten Nominalgruppen, falls keine aktive Gruppe existiert. Drei blockierte Null-\(C_{xy}\)-Gruppen können so kompatibel erscheinen, statt `undetermined` zu bleiben.

Richtig wäre: Evidenz an Kampagnen- und Fit-Fingerprint sowie die tatsächlich eingeschlossenen aggregierten Gruppen binden. Das Urteil muss an der Factory-/Persistenzgrenze reproduziert werden. Ausschließlich blockierte Evidenz muss zwingend `undetermined` ergeben.

### 3. Die Cholesky-Prüfung akzeptiert eine indefinite Kovarianz und repariert sie still

`packages/caustic/src/recovery-ensemble.ts:171-190,248-250,292-302`

Für

```text
C = [[1,     2e-8],
     [2e-8,  1e-16]]
det(C) = -3.0000000000000004e-16
```

liefert `buildGeometrySpec()` trotzdem `ok:true`. Die Faktorisierung ist:

```text
L = [[1,    0],
     [2e-8, 0]]
```

und rekonstruiert:

```text
L Lᵀ = [[1,     2e-8],
        [2e-8,  4e-16]]
```

Die kleine deklarierte Varianz wird also still vervierfacht. Ursache ist die absolute Pivottoleranz `1e-12 × größte Diagonalvarianz`.

Richtig wäre: PSD relativ zum jeweiligen Schur-Pivot beziehungsweise mit skalenbalancierter Korrelationsmatrix prüfen und nach der Faktorisierung `LLᵀ` gegen die deklarierte Kovarianz verifizieren. Eine indefinite Erklärung muss abgelehnt werden.

### 4. Der aktive rückgerechnete Strahl ist nicht an die geprüften Nominalwerte gebunden

`packages/caustic/src/recovered-source.ts:39-48,190-206`  
`packages/caustic/src/recovery-project.ts:640-664`  
`packages/api/src/index.ts:559-570`

Die Factory erlaubt unüberprüfte Overrides für `source`, Fitstatus und M²-Kanonisierung. Der Projektvalidator vergleicht weder `recovered.beam` mit `nominal.beam` noch den aktiven `project.beam` mit `recovered.beam`; geprüft werden hauptsächlich Herkunftskennungen.

Reproduzierbare Mutation eines sonst gültigen P‑T3-Projekts:

```text
project.beam.d4SigmaDiameterXmm: 2.0 -> 3.0
Provenienz und recoveryDigest: unverändert
```

Der Wert bleibt ein gültiger Momentenstrahl und wird nicht gegen die gespeicherte nominale Breite `2.0 mm` geprüft. Ebenso kann bei `evidence.source="intrinsic"` per `options.source="delivered-sample"` falsche Provenienz erzeugt werden.

Richtig wäre: Nur Leistung und Erstellungszeit dürfen frei übergeben werden. Quelle, Fitstatus und Kanonisierung müssen aus dem geprüften Fit/Evidenzkörper stammen. Aktiver Strahl, gespeicherter Recovery-Strahl und `nominal.beam` müssen physikalisch identisch sein.

## MEDIUM

### 5. Freigabebänder werden ausschließlich über Überlebende gerechnet

`packages/caustic/src/recovery-ensemble.ts:709-813`  
`packages/caustic/src/recovery-conditioning.ts:186-281`

Verworfene Geometriezüge fehlen vollständig in den Quantilen. Selbst bei genau 50 % Überlebenden blockiert die Bedingung `< 0.5` noch nicht; der Rest wird nur als Reviewgrund geführt und kann weiterhin `eligibility.allowed=true` ergeben.

Beispiel:

```text
2048 Züge
1024 Überlebende mit w0 = 1
1024 verworfene Randzüge

gemeldetes Überlebendenband: q025 = q975 = 1
```

Über die fehlende Hälfte der Verteilung ist damit überhaupt kein äußeres Quantil identifiziert. Bereits 102 fehlende Züge, also 4,98 %, können das wahre 97,5-%-Quantil vollständig bestimmen.

Richtig wäre: Solche Bänder ausdrücklich als überlebensbedingt behandeln und nicht zur Quellenfreigabe verwenden; alternativ die verworfene Masse zensiert/einseitig in die Schranke aufnehmen.

### 6. Der öffentliche Hüllkurvenauftrag kann seine erforderliche Referenzebene nicht angeben

`packages/api/src/index.ts:401-418,883-919,1125-1138`  
`packages/caustic/src/envelope.ts:249-259`

Ein Momentenstrahl ohne Provenienz und ein gültiges Ensemble passieren den Validator. Der Runner kann kein `zRefMm` weiterreichen und scheitert anschließend:

```text
validationOk = true
runOk = false
simulateMeasuredBeamEnsemble needs the reference plane of the campaign
```

Für `plane:"recovered"` ist die erzwungene Null korrekt. Für den gemessenen Pfad ist dies eine Vertragslücke und damit eine Zeitbombe.

Richtig wäre: `zRefMm` in Auftrag, Validator und Runner aufnehmen. Alternativ muss eine gemessene Provenienz mit endlichem `zRefMm` harte Voraussetzung sein.

### 7. Die kanonische Gruppenordnung ist bei erlaubten Doppel-IDs nicht vollständig

`packages/caustic/src/fit.ts:383-390,531-565`  
`packages/api/src/index.ts:923-943`

Sortiert wird nur nach `(zMm, groupId)`, aber der API-Validator verlangt keine eindeutigen `groupId`. Zwei verschiedene Gruppen mit identischem Schlüssel behalten daher ihre Eingabereihenfolge und tauschen beim Vertauschen ihre positionsabhängigen Seeds.

Reproduktion mit dem Beispielprojekt:

```text
beide Eingaben vom Validator akzeptiert
Fingerprint Reihenfolge A,B:
aa2e7f56e2dc372589090b3682f2dbcbefd18aeef200a5220241e46abd614040

Fingerprint Reihenfolge B,A:
535d8f752dcd4801b27fa52482282ec0802011df6311a9f76c601fdce6137ff0
```

Richtig wäre: doppelte `groupId` ablehnen; ersatzweise braucht die Ordnung einen seedunabhängigen eindeutigen Tie-Breaker.

### 8. Es existieren zwei widersprüchliche Evidenz-Digest-Rezepte

`packages/caustic/src/recovery-coupling.ts:35-51`  
`packages/caustic/src/recovery-project.ts:114-125`

`computeEvidenceDigest()` kanonisiert Gruppen und Frames. `recoveryEvidenceDigestOf()` hasht die Eingabereihenfolge unverändert. Dieselbe permutierte Evidenz ist dadurch für das Kopplungstor identisch, für Projektprüfung und Factory aber verschieden.

Reproduktion:

```text
Kopplungsdigest nach Umordnung gleich: true
Projektdigest nach Umordnung gleich:   false

Projekt A: adbb2760b390f6fc60c54313eb31f0e25679369ce7e468989a535a14bf886be1
Projekt B: 2f9dc72529fa7452e4cfbbe99996d8bc054d1c85798e3d9d36b25466d37e65c6
```

Richtig wäre: genau eine exportierte kanonische Digestfunktion für Tor, Factory und Validator.

### 9. Die Positionsschranke kann innere Überschreitungen übersehen

`packages/caustic/src/deembed.ts:471-512`

Die exponentielle Suche prüft nur `0.01, 0.02, 0.04, …` und binärsucht anschließend unter einer nicht geprüften Monotonieannahme.

Direkte Reproduktion:

```ts
const f = (d: number) => {
  const x = (d - 0.015) / 0.001;
  return 1 + 0.02 * Math.exp(-(x * x));
};
calculateSymmetricPositionBound(1, f);
```

Ergebnis:

```text
{ bound: null, reason: "insensitive" }

f(0.01)  = 1.0000000000002778
f(0.015) = 1.02
f(0.02)  = 1.0000000000002778
```

Die beiden produktiven Pin-Fälle sind korrekt. Die exportierte Funktion garantiert die behauptete Intervallschranke aber nicht; der Test mit nur 21 Innenpunkten beweist sie ebenfalls nicht.

Richtig wäre: jedes Bracketing-Intervall adaptiv unterteilen beziehungsweise innere Extrema analytisch oder über die Ableitung einschließen. Ein ungültiger Funktionswert vor Erreichen der Schwelle muss zudem `unreachable`/`undetermined`, nicht `insensitive`, ergeben.

## LOW

### 10. `rankError` ist die halbe gesamte 95-%-Bandbreite

`packages/caustic/src/recovery-conditioning.ts:95-98`

Berechnet wird:

```ts
abs(q975 - q025) / 2
```

Im U‑T3-Fall ergibt das `0.1433230382`, obwohl die tatsächlichen Verschiebungen durch die Rangstabilisierung nur ungefähr `0.0039150` beziehungsweise `0.00009215` betragen.

Richtig wäre: die physikalische Verschiebung zwischen unverschobener und verschobener Ordnungsstatistik ausweisen oder das Feld anders benennen.

### 11. Ein Kommentar behauptet weiterhin fälschlich die exakte Positionsableitung \( -V^2 \)

`packages/caustic/src/deembed.ts:624-629`

Gerechnet für den Pin-Fall:

```text
V²                         = 14029.787948851486
dz0,Quelle/dd              = -13867.787948851485
relative Betragsdifferenz  = 1.154686 %
```

Der numerisch berechnete Sensitivitätswert ist korrekt; falsch ist die weiterhin im Kommentar behauptete Identität. Richtig wäre, \(V^2\) ausschließlich als Rayleigh-Längen-Verhältnis zu bezeichnen.

### 12. Verbotene Normbezeichnungen stehen weiterhin in Code und Test

`packages/api/src/index.ts:327,383,1180,1289`  
`tests/unit/field-modes.test.ts:81,103`

Damit verletzt der Zielbaum die ausdrücklich vorgelegte Repo-Regel, einschließlich eines Testnamens. Die Treffer stammen bereits aus dem Vorbestand, sind in `f1cf414` aber weiterhin vorhanden.

Richtig wäre die normfreie Zweite-Momente-/D4σ-Terminologie.

## Nachgerechnete Kernwerte

- \(V=118{,}4474058341992\)
- \(V^2=14029{,}787948851486\)
- \(z_{R,\text{Quelle}}/z_{R,\text{Messung}}=14029{,}787948851488\)
- lokale U‑T3-Quadratsumme: `0.07199999999999686`
- stabilisiertes nichtlineares Band: `0.28791306626326973`
- dichtes 131073-Punkte-Orakel: ungefähr `0.2833673345`
- Hauptachsenradius: `2.756809750418044 mm`
- echte Blendenreserve: `0.9068453126375147`
- naive Achsenreserve: `1.25`
- Positionsschranke \(f=25\) mm: `0.018046436356703666 mm`
- Positionsschranke \(f=100\) mm: `0.34000046194282874 mm`

Die Rangverschiebung ist als marginale Stabilisierung sinnvoll, aber nicht simultan: Bei \(n=2048\) liegt die äußere Ranggrenze bei Rang 38/2011; eine einzelne Kante hat noch `2.21765 %` Unterdeckungswahrscheinlichkeit. Für vier unabhängige Taillenkanten beider Achsen beträgt die Wahrscheinlichkeit mindestens einer zu schmalen Kante rund `8.58 %`.

Zum gemeldeten Flake: Der M‑05-follow-up-Pfad verwendet feste Seeds, keine Uhr, kein I/O und keinen globalen Zufallszustand. Ein zusätzlicher Lauf von 50 isolierten Wiederholungen blieb grün. Die Doppel-ID-Kante ist deterministische Eingabereihenfolgeabhängigkeit, erklärt aber die eindeutige Testfixture nicht. Ohne den ursprünglichen Fehlertext ist ein unter Last beendeter Testprozess plausibel, aber nicht bewiesen; eine Quelle echten Nichtdeterminismus habe ich in diesem Testpfad nicht gefunden.

Die neuen Gewichtungstests messen kein bloßes Rundungsrauschen: Die maßgeblichen Fixtures erzwingen Trennungen von `0.0046589460 mm`, über `0.01 mm` und in einem weiteren Test über `0.05 mm`.

## Bewertung der acht Behauptungen

| Nr. | Urteil | Begründung |
|---:|---|---|
| 1 | **bestätigt** | Luftseitige Ketten haben theoretisch Determinante eins; beide Achsen und der validierte Stapel übernehmen M² unverändert. Konditionssperren entfernen M² nicht. |
| 2 | **bestätigt** | \(V^2\) trifft das Rayleigh-Längen-Verhältnis exakt und ist nicht die exakte Positionsableitung; nur ein alter Codekommentar behauptet noch das Gegenteil. |
| 3 | **widerlegt** | Drei getrennte Produkte und die Zahl `0.072` gegen rund `0.29` stimmen; indefinite Kovarianzen werden jedoch still repariert und Überlebendenbänder können die fehlende Randmasse ausblenden. |
| 4 | **widerlegt** | Formel, Bonferroni-Korrektur und vorsichtige Schlussrichtung stimmen; das Urteil ist jedoch nicht an den Fit gebunden und kann im Factory-/Projektpfad umgestempelt werden. |
| 5 | **bestätigt** | Beide Radien/Reserven und der Übergang `<1 → clipped`, `=1 → risk` stimmen. |
| 6 | **widerlegt** | Beide Pin-Zahlen stimmen; die allgemeine Endpunktsuche kann innere Extrema vollständig übersehen. |
| 7 | **widerlegt** | API und direkter Rohkampagnenpfad stimmen nur bei tatsächlich verfügbarem Lieferprodukt überein; Fallback- und aggregierter Pfad können weiterhin intrinsisch rechnen und geliefert etikettieren. |
| 8 | **widerlegt** | Bei eindeutigen Gruppenschlüsseln ist die Seedvergabe korrekt. Erlaubte doppelte Schlüssel und das zweite Evidenz-Digest-Rezept brechen die uneingeschränkte Reihenfolgeunabhängigkeit. |

## Gesamturteil

**NEEDS-FIXES**

Ich habe keine Datei geändert, nichts committet und keinen Server gestartet. Die während des Reviews extern entstandenen Arbeitsbaumänderungen wurden nicht einbezogen.

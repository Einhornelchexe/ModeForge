# I-69 — Kalibrierung des Kopplungstors (Release-Rechen-Schnitt 2.2.0)

Stand: 2026-09-30. Physik-Autorität: Sol 6 (Entscheidungen 1 und 2), Sol 6.1 (Freeze). Messung und Bau: Orchestrierung-Manager mit Luna 6.

## Frage

Das Kopplungstor `assessRecoveryAxisModel` (`packages/caustic/src/recovery-coupling.ts`) soll auf entkoppelten Kampagnen in etwa 5 % der Fälle „coupled“ melden. Sol hatte in der Abnahme von Stufe 5c per Emulation rund 10 % gefunden (Backlog I-69). Plan: `Plan/RELEASE_RECHEN_SCHNITT_2.2.0 v1.md`, Punkt 7 und Messprotokoll.

## Messwerkzeug

- `scripts/measure-recovery-coupling-null.ts` (B6 `77088e4`, B6b `0672846`) misst über den eingefrorenen Produktpfad:
  - Szene C1: 12 Ebenen × 6 Aufnahmen, runder achsparalleler Strahl, Hintergrund `auto`.
  - Seed je Kampagne: `(0x5c0c1 + imul(i, 0x9e3779b1)) >>> 0`.
- Aufteilung der Seeds:
  - 0–999: Diagnose und Regelentwurf.
  - 1000–1999: Halteteil, unberührt bis zum Einfrieren.
- `--dump-gate` zeichnet die exakten Gate-Eingaben auf, `--replay-gate` wertet jede Gate-Fassung darauf aus.
- Nachweise: Das Replay reproduziert das Protokoll 1000/1000 (Status, Gründe, Evidenz-Digest). Zwei getrennte Läufe lieferten byte-identische Datensätze.

## Regeln und Ergebnisse auf dem Diagnoseteil

| Fassung | Regel | coupled | Wilson 95 % |
|---|---|---|---|
| alt | drei Bonferroni-Perzentilintervalle (0,05/3) aus 2048 gemeinsamen Frame-Resamplings | 109/1000 = 10,90 % | 9,12–12,98 % |
| B7 `5d8a8e5` | Plan Punkt 7 wörtlich: gemeinsame Max-Statistik, feste RMS-Skala | 10/94 (nicht weiter verfolgt) | — |
| B7d `6254d75` | Sol 6, Entscheidung 1: Jackknife-Varianz je Ebenenwert, nichtparametrisches Bootstrap-t des Wald-Werts | 8/364 = 2,2 % | 1,1–4,3 % |
| **B7e `71d638a`** | Sol 6, Entscheidung 2: parametrisch unter der Nullhypothese, θ*_g = √v_g·Z_g, v*_g = v_g·χ²_{n_g−1}/(n_g−1), W* = p*ᵀΣ*⁻¹p* | **37/1000 = 3,70 %** | **2,70–5,06 %** |

## Diagnose der Ursache

- **Ursache des alten Überschusses:** Die feste Resampling-Skala unterschätzt die Varianz eines Mittels aus 6 Aufnahmen. Der Faktor (n−1)/n erklärt etwa zwei Drittel. Der Rest kommt daher, dass die Varianz selbst nur aus 6 Aufnahmen geschätzt ist.
- **Monte Carlo, reines Rauschen, 12 × 6:**
  - alt 10,4 %;
  - B7 11,1 %;
  - B7 mit √(n/(n−1)) 7,0 %;
  - Wald gegen χ² 8,3 %;
  - Bootstrap-t 3,0–3,9 %;
  - parametrisches t 5,1–5,35 %.
- **B7e mit exakt dem C1-Design und den gemessenen Ebenenstreuungen:** 4,78 % (4000 Kampagnen). Sol 6.1 bestätigt das mit dem echten Gate-Seed und 2048 Ziehungen: 4,63 %.
- **Varianzmodell auf den 1000 Null-Kampagnen geprüft:**
  - Empirische Varianz der Ebenenwerte zur mittleren Jackknife-Varianz: 0,89–1,10.
  - Ebenen unkorreliert: mittleres r = −0,003.
  - Aufnahme-Streuung gaußförmig: 4. Moment 1,486, gleich der Referenz.
  - Die gemessenen 3,70 % sind damit mit dem Erwartungswert verträglich (etwa −1,8σ).
- **Versatz der Null-Szene:** Die bias-korrigierten Ebenenwerte tragen einen kleinen, festen, in z symmetrischen Versatz: bis ±0,33 Standardabweichungen des Ebenenwerts, |ρ| ≤ 1,8·10⁻⁵, im quadratischen Fit etwa 4,4·10⁻⁷. Er stammt überwiegend aus dem abgezogenen `covBiasMm2`. Laut Sol 6.1 ist er zu dokumentieren und als eigener, nicht sperrender Backlog-Eintrag zu führen (Herkunft und Stabilität von `covBiasMm2` untersuchen). Jetzt wird keine Korrektur eingebaut.

## Entscheidungen

- **B7e wird unverändert eingefroren** (Sol 6.1). Der Halteteil 1000–1999 wird genau einmal vollständig über den Produktpfad gemessen, mit Aufzeichnung.
- **Abnahme:** mindestens 950 auswertbare Kampagnen, 38–62 `coupled` und ein Wilson-95-%-Intervall, das 5 % enthält.
- **Wenn die Abnahme scheitert, auch knapp (etwa 35–37):**
  - kein kalibriertes 5-%-Tor behaupten;
  - die Rate samt Unsicherheit ausweisen;
  - die Freigabe über dieses Tor verschieben;
  - eine neue Regel braucht einen neuen, unberührten Halteteil.
- **Geltungsbereich:** Die C1-Kalibrierung gilt für das `intrinsic`-Produkt. Für `delivered-sample` und `delivered-population` ist ν_g = n_g − 1 eine ungeprüfte Näherung; dafür sind eigene Null- und Kopplungskontrollen nötig. So steht es auch im Code-Kommentar.
- **Degeneration:** Eine nicht positiv definite Σ₀ oder Σ* ergibt `undetermined` mit den Gründen `coupling-variance-unavailable` und `coupling-evidence-unavailable`. Der neue Grund hat EN/DE-Texte und sperrt die Übernahme.

## Halteteil (1000–1999, eingefrorenes B7e `71d638a`, gemessen 2026-09-30)

Der Lauf ist einmal vollständig über den Produktpfad gegangen, auf einem sauberen Abbild von `71d638a`. Er wurde bei 812/1000 wegen Speichermangels vom System gestoppt und mit denselben Einstellungen fortgesetzt; keine Kampagne wurde doppelt gemessen.

| Regel | coupled | Wilson 95 % |
|---|---|---|
| **B7e (eingefroren)** | **36/1000 = 3,60 %** | **2,61–4,94 %** |
| alt (Replay derselben Gate-Eingaben) | 102/1000 = 10,20 % | 8,47–12,23 % |

- Alle 1000 Kampagnen sind auswertbar.
- Das Replay reproduziert das Protokoll 1000/1000.
- **Abnahme nicht bestanden:** 36 liegt unter dem Minimum 38, und das Wilson-Intervall enthält 5 % nicht.
- Diagnose- und Halteteil zusammen ergeben für B7e 73/2000 = 3,65 %. Die Regel ist im Produkt also systematisch konservativer, als die Gauß-Simulation desselben Designs erwartet (4,63–4,78 %).
- Die Ursache ist offen. Varianzmodell, Ebenenkorrelation und Verteilungsform wurden geprüft und sind unauffällig.
- Nach der vorab festgelegten Regel: kein kalibriertes 5-%-Tor behaupten, die Rate samt Unsicherheit ausweisen. Eine neue Regel bräuchte einen neuen, unberührten Halteteil.

## Regel (E): Ebenen-Vorzeichentor (B7f `1e18674`, eingefroren auf `b5e0dbf`)

Nach dem gescheiterten Halteteil hat der Betreiber 2.2.0 verschoben („erst kalibrieren“). Sol 6.1 hat eine neue Regel festgelegt. Sie ruht auf der Ursachenklärung oben: B7e nahm die Ebenenvarianzen mit nur fünf Freiheitsgraden als wahr. Dadurch wurde die Referenz zu schwer im Rand, und die Regel war schon im Gauß-Modell konservativ (4,50 % bei 20 000 Kampagnen).

**Regel** (`signFlipCouplingTest`, `packages/caustic/src/recovery-coupling.ts:628`; Aufruf in `assessRecoveryAxisModel`, `:695`):

- Ebenenwert m_g = Mittel von C_xy − bias über die n_g nutzbaren Aufnahmen; v_g = Jackknife-Varianz (= s_g²/n_g).
- H: 3×G-Abbildung des skalierten quadratischen Fits (Spalten aus Einheitsvektor-Fits); Σ = H·diag(v)·Hᵀ, LDLᵀ mit Pivotschranke 64·ε·diag.
- Vorzeichenmuster s je Block b(g) = g mod 12, Block 0 fest; a(s) = R(H(s⊙m)) mit Rundungsbudget R auf jedem Muster; W(s) = Σ (L⁻¹a)²/D.
- M = 2^(B−1), B = min(G, 12). `coupled` genau dann, wenn 20·#{s : W(s) ≥ W(1)} ≤ M (bei 12 Ebenen Niveau 102/2048 = 4,98 %).
- Grenzen:
  - Weniger als 6 Ebenengruppen ergibt `undetermined`.
  - Nicht positive oder nicht endliche Varianz oder singuläres Σ ergibt `coupling-variance-unavailable`.
  - Gelieferte Produkte (mit Jitter) ergeben `undetermined` mit `coupling-evidence-unavailable` (nicht kalibriert).
- Exaktes endliches Niveau unter Vorzeichensymmetrie der Ebenenwerte bei gegebenen Varianzen. Keine Zufallsziehungen mehr, also auch kein Gate-Seed.

**Abnahmeplan (Sol 6.1, vor dem Einfrieren festgelegt):** Entwurfscheck auf den Aufzeichnungen 0–1999 bei 80–120 `coupled`; Gauß-Simulation, 20 000 Kampagnen, 940–1060 `coupled` mit einem Wilson-Intervall, das 5 % enthält; Power über den Bildpfad bei ρ = ±5·10⁻⁵ mindestens 825/1000 und bei ρ = ±0,02 mindestens 990/1000. Erst danach wird der neue Halteteil 2000–2999 einmal gemessen: mindestens 950 auswertbar, 38–62 `coupled`, das Wilson-Intervall enthält 5 %. Scheitert er, braucht jede weitere Regel einen neuen, unberührten Halteteil.

| Prüfung | Ergebnis | Soll | Bewertung |
|---|---|---|---|
| Entwurfscheck, Replay 0–1999 | 91/2000 = 4,55 % | 80–120 | bestanden |
| Gauß-Simulation, 20 000 Kampagnen (Master-Seed 0x51a61) | 1012 = 5,06 %, Wilson 4,77–5,37 % | 940–1060, enthält 5 % | bestanden |
| Power ρ = +0,02 (Kampagnen 3000–3999) | 1000/1000 | ≥ 990 | bestanden |
| Power ρ = −0,02 | 1000/1000 | ≥ 990 | bestanden |
| Power ρ = +5·10⁻⁵ | 994/1000, Wilson 98,70–99,72 % | ≥ 825 | bestanden |
| Power ρ = −5·10⁻⁵ | 993/1000, Wilson 98,56–99,66 % | ≥ 825 | bestanden |
| **Halteteil 2000–2999** | **45/1000 = 4,50 %, Wilson 3,38–5,97 %, 1000/1000 auswertbar** | ≥ 950 auswertbar, 38–62, Wilson enthält 5 % | **bestanden** |

- Werkzeuge:
  - `scripts/measure-recovery-coupling-null.ts` mit `--rho` für die Power-Kontrollen: korreliertes Profil, derselbe Rauschstrom; bei ρ = 0 bitgleich zum C1-Fixture.
  - `scripts/simulate-coupling-gate-null.ts` für die Gauß-Simulation.
- Alle Läufe gingen über ein sauberes Abbild von `b5e0dbf`. Der Produktpfad (`packages`, Messskript, Stapel-Synthese) ist auf dem Arbeitszweig seitdem unverändert; geprüft per `git diff b5e0dbf..HEAD`.
- **C1-E2E-Fixture:** Seed 1 und der frühere Seed 0x5c0c1 lesen unter Regel (E) beide `compatible-assumption`. Der Fixture-Kommentar sagt das; Seed 1 bleibt, damit die Fixture-Bytes unverändert bleiben.

## Halteteil 2000–2999 (Regel E, eingefroren auf `b5e0dbf`, gemessen 2026-10-01/02)

Der Lauf ging einmal vollständig über den Produktpfad, auf einem sauberen Abbild von `b5e0dbf`: von 23:29 bis 02:32 Uhr, 6 Worker, ohne Unterbrechung.

| Regel | coupled | Wilson 95 % |
|---|---|---|
| **E (eingefroren)** | **45/1000 = 4,50 %** | **3,38–5,97 %** |
| alt (Replay derselben Gate-Eingaben, B6b) | 98/1000 = 9,80 % | 8,11–11,80 % |

- Alle 1000 Kampagnen sind auswertbar. Das Replay der Aufzeichnungen reproduziert den Lauf 1000/1000 (Status, Gründe, Evidenz-Digest).
- **Abnahme bestanden:** 45 liegt in 38–62, und das Wilson-Intervall enthält 5 %.

## Ring-Korrekturen nach Sols Schlussabnahme und Übertragungsnachweis

Sol 6.1 hat in der Schlussabnahme zwei Befunde in der Ringprüfung gemeldet (`scratchpad/sol61_final.md`). Die Korrekturen hat Sol festgelegt (`scratchpad/sol61_fixspec.md`), gebaut hat Luna 6:

- **HIGH, Ring-Gate D:** Das Nullmodell refittete auf der vollen Rechteckfläche. Jetzt refittet es auf der endlichen Referenzmenge der Beobachtung (D1 `c41e83f`, D2 `6d27e40`, D3 `d4b5451`).
- **MEDIUM, M-01:** Die gepaarte Nahring-Null war auf die beobachtete Breitenänderung zentriert. Jetzt rechnet sie mit einem sauberen Profil G0 und rechnet die Vorhersage je Ziehung neu (M1a `648e724`, M1b `5facecc`, M2 `9adc546`).

`packages/caustic` (das Kopplungstor) ist dabei unverändert geblieben. Laut Sol gilt der Halteteil weiter, wenn die Eingaben des Tors invariant bleiben. Der Nachweis dafür:

1. **Replay aller 1000 Halteteil-Gate-Eingaben auf `b1d7d2b`:** 45/1000, stimmt 1000/1000 mit dem Lauf überein.
2. **Kampagnen 0–99 auf dem korrigierten Stand neu gemessen** und mit den alten Aufzeichnungen verglichen:
   - Außerhalb der Nahring-Felder und der Frame-Fingerprints sind 99/100 Kampagnen bytegleich.
   - In Kampagne 31 wechselt ein Frame von `usable` auf `review`. Kovarianzen, Bias, z und Frameanzahlen sind identisch.
   - Die Torentscheidungen sind 100/100 identisch.
3. **Die Demo-Kampagne ist unverändert:** 4/42 `review`.

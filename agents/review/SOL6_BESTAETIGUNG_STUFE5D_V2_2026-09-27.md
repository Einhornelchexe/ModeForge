# Sol 6 (xhigh) — bestätigende Gegenlesung Abschnitt 5d v2 (2026-09-27)

Modell `gpt-6-sol`, Denkstufe xhigh, Codex-Konto 3, lesende Sandbox, Baum `5d0d0f4`. Auftrag: `scratchpad/sol6_5d_v2_confirm_brief.md`. Wörtliche Ausgabe:

---

**Urteil: PASS mit zurückstellbaren Befunden.** Die Gegenlesung des [Plans 5d v2](<Plan/MESSSTRECKE_RUECKRECHNUNG_STUFE5D v2.md>) ergibt keine neue HIGH. Das ist eine Bestätigung des Plans, keine Abnahme des noch zu bauenden Kerns. Die verlangten Baum-Pins stimmen; der Arbeitsbaum ist unverändert.

| Vorbefund | Stand im Plan | Beleg |
|---|---|---|
| R5d-01 Wurzel | **geschlossen** | §2 nimmt die Wurzel einschließlich interner `pow`-/`hypot`-Aufrufe auf; Normkorrektur siehe unten. |
| R5d-02 Orakel | **geschlossen** | §4 trennt reproduzierbare C-Bitparität Q1 von MPFR-Güte Q2 und verlangt die interne C-Wurzelbindung. |
| R5d-03 Inventar | **geschlossen** | §§1/3 trennen Archiv-A und Pixel-B. Die 111 syntaktischen Wurzelaufrufe in 28 Paketdateien stimmen: Eine rohe Textsuche findet 112 Treffer, darunter einen Kommentar in `reporting.ts:93`. |
| R5d-06 Laufzeit | **geschlossen** | §5 setzt G0 und einen echten Kaltlauf vor den breiten Umbau; 25 % bleiben Stopptor. |
| R5d-04 Basis/Rezept | **geschlossen** | `07111ae` ist Vorfahr von HEAD; §6 nennt Typ, Erzeuger, Exporte, Prüfung und Altakten. |
| R5d-05 Pins | **geschlossen** | §6 macht Node-Bitgleichheit ausdrücklich von gleichen Eingaben und bestätigten Wurzelbits abhängig; Nominalreferenzen behalten ihre Toleranzen. |
| R5d-07 Besitz/Tor/CI | **geschlossen** | §§3/7/8/10 geben Besitzer, AST-Regeln, Negativproben und einen eigenen privaten CI-Weg an. |
| R5d-08 NaN-Transport | **geschlossen** | §9 verlangt Pflichtzahlprüfung vor Export und nach Import, ohne aus `null` eine NaN-Herkunft zu behaupten. |
| R5d-09 Basis/Stopps/Quellen | **teilweise** | Basis und zusätzliche Stopps stehen in §§4/11. Die verlinkten externen Quellen habe ich wegen „keine Browser“ nicht selbst geöffnet. |

**2. Wurzel — trägt.** Zum Streitpunkt hat Astra recht: Die in §2 zitierte ECMAScript-2025-Formel `𝔽(√ℝ(n))` verlangt korrekte Rundung; meine frühere pauschale Aussage war falsch. Der zusätzlich geplante Zertifizierer ist mathematisch schlüssig, **sofern** Mittelpunkte, Quadrate und Vergleiche tatsächlich als verlustfreie Expansionen implementiert werden. Die Normalisierung deckt auch Subnormale ab; das Ergebnis ist stets normal und lässt sich durch eine Zweierpotenz exakt zurückskalieren. Die drei Rundungszellen für Startwert und Nachbarn erlauben keine falsche Zertifizierung. Ein Abbruch bei einem weiter entfernten Startwert ist die beabsichtigte Schrankenprüfung, kein grundloser Abbruch. Gleichstände werden korrekt behandelt.

**3. MPFR — trägt mit MEDIUM-Präzisierung.** Gerichtete Schranken mit Präzisionsverdopplung sind ein gültiger Rundungsnachweis; `pow(4,0.5)` liefert bereits exakte gleiche Schranken. Die Umwandlung der Schranken muss mit Rundung zur nächsten binary64-Zahl erfolgen, auch an Überlauf- und Subnormalgrenzen. Die Grenze von zwei ULP-Schritten ist als **separates Gütekriterium** neben C-Bitparität sinnvoll. **Änderungsvorschlag:** Q2 soll Sonderfälle (`NaN`, ±0, ±∞ und funktionsspezifische `pow`-Fälle) vor dem Intervallvergleich ausdrücklich nach ECMAScript-Vertrag behandeln und gleiche Ergebnisse **bitweise** vergleichen. Sonst kann „derselbe Wert“ etwa das Vorzeichen von Null übersehen. Der Abbruch bei 16 384 Bit ist ein ehrliches „ungeklärt“, kein falsches PASS.

**4. Leistung — trägt.** `12 × 6 × 2048 = 147 456`; `72 × (0,168 − 0,068) ms = 7,2 ms`. Auch die rund 80,8 ns verbleibender Wurzelmehrkosten pro Aufruf sind richtig gerechnet. G0 ist ausführbar und als frühes Ausschlusstor ausreichend; §5 fordert danach reale, uninstrumentierte Gesamtläufe. Die 7,2 ms sind ausdrücklich nur eine Hochrechnung ohne neue Wurzelkosten.

**5. Pins — trägt.** Für den geprüften Node-Box–Muller-Pfad folgt Bitgleichheit nur unter den in §6 genannten Bedingungen; eine allgemeine Zusage für alle Eingaben wäre unbelegt. Fassung `"4"` ist trotz möglicher stabiler Node-Ziehungen begründet, weil der verbindliche Algorithmus und erreichbare `atan2`-/`pow`-/`hypot`-Ergebnisse wechseln. Rezept `…-v2`, Methodennamen und lesbare, nicht umgestempelte Altakten sind berücksichtigt. Der Vorrang des Fassungsgrundes bei alten Recovery-Akten muss in den angekündigten Tests festgehalten werden.

**6. Statisches Tor und CI — trägt.** Der AST-Ansatz mit Symbolabschluss, begrenzter Positivliste und Positiv-/Negativproben kann gewöhnliche gleichnamige lokale Funktionen von `Math` unterscheiden. Die bekannten `Math.log2`-Stellen sind zur Umstellung benannt; `Math.random` erscheint im geprüften Bereich nur in einem Kommentar. Der separate Chromium/Node-Einstieg kann ohne Server laufen. Ein privater Workflow mit `contents: read` ohne Pages-Artefakt oder Deployjob ist passend; der vorhandene Deploy-Workflow wird dafür nicht erweitert.

**7. Bahnen — trägt.** Die zuvor fehlenden Bild-, Optik-, Transport- und Evidenzdateien haben in §§3/10 Besitzer. P1 liegt vor den breiten P-Aufträgen; Q/T/L können vorbereiten, während M die Wurzel baut. Die Grenze von ein bis drei Produktionsdateien je Bauauftrag ist praktikabel. Vor paralleler Vergabe bleibt die im Plan verlangte konkrete Dateiliste nötig.

**8. Widersprüche und Normen — trägt.** Die abweichende 5c-Fassung `"4"` und die pauschalen Pins aus v4 werden ausdrücklich überstimmt; der bereits gelandete 5c-Bauer wird nicht als abgenommen ausgegeben. Die verwendeten ECMAScript-Bezeichnungen und die Trennung von Spezifikationswert, C-Referenz und MPFR-Orakel sind stimmig.

**Befunde:** keine HIGH; **MEDIUM:** Q2-Sonderfallbehandlung und Bitvergleich ausdrücklich ergänzen; **LOW:** im Leistungstor den Vergleichsmedian sprachlich eindeutig als Median der vorherigen, auf demselben Rechner gemessenen Baseline bezeichnen.

**Nicht geprüft:** Externe Norm- und TC39-Seiten, M-Arbeitsstand, MPFR-/C-Bauten, neue Wurzelimplementierung, Browser, Server, CI und vollständige Laufzeittests. Es wurde keine Datei geändert.

---

## Übernahme durch den Manager

- **Plan 5d v2 bestätigt ohne HIGH — baufreigegeben.**
- MEDIUM (Q2-Sonderfälle nach ECMAScript-Vertrag vor dem Intervallvergleich, bitweiser Ergebnisvergleich einschließlich Vorzeichen der Null) ist als verbindlicher Zusatz in den Auftrag der Bahn Q übernommen.
- LOW (Leistungstor: Vergleichsmedian = Median der vorherigen Baseline auf demselben Rechner) gilt als Lesart von §5 und wird in den Auftrag der Bahn L geschrieben.
- Der Streitpunkt R5d-01 ist zugunsten von v2 entschieden (ECMAScript 2025 legt `Math.sqrt` korrekt gerundet fest; unabhängig bestätigt durch Grok 4.7 im Review der Bahn M). Die zertifizierte Wurzel bleibt als zusätzliche Absicherung Planbestandteil.

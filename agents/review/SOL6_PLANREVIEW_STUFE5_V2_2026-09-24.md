# Bestätigende Plan-Review-Runde Stufe 5 v2 — GPT-6 Sol (xhigh), 2026-09-24

Geprüft: `Plan/MESSSTRECKE_RUECKRECHNUNG_STUFE5 v2.md` auf `1c9b5ed` (abgelöster Worktree, lesend; Codex-Konto 2). Die Dateilinks im Bericht zeigen auf den temporären Review-Worktree; die Zeilen gelten für `1c9b5ed`.

## Adjudikation durch den Orchestrierung-Manager

| Befund | Entscheidung | Folge |
|---|---|---|
| HIGH — weitere verspätete Kampagnenschreiber (`main.ts:1167` Dateivorprüfung, `:1229–1266` Beobachtungsübernahme) außerhalb des Generationsschutzes | **angenommen** | 5a wird von Astra ergänzt (v3 des Abschnitts 5a) — alle wartenden Kampagnenschreiber unter die Generation, kontrollierter Importtest. |
| MEDIUM — Rollback stellt `busy:true` eines entwerteten Fits wieder her; Propagationstoken überlebt den Rollback | **angenommen** | Teil der 5a-Ergänzung und ihrer Abnahme. |
| LOW — 5-E4 muss `distinctCount:1` bzw. `insufficient-repeats` nach ehrlicher Neustempelung prüfen | **angenommen** | Teil der 5c-Abnahme. |
| 5b, 5c | **tragen** | M1-Probe, Fitkörper-Projektion, Fassungsregel „3"/„4", Memo-Schlüssel bestätigt. |

**Reihenfolge:** Weil der HIGH-Befund nur 5a betrifft und M1 der schwerste noch offene Befund im Code ist (Opus-Review der Evidenzwelle, HIGH-1), wird **M1 aus 5b vorgezogen** und sofort gebaut. M1 berührt keine 5a-Datei. Bewusste Abweichung von der Plan-Reihenfolge „5a vor 5b".

## Bericht (wörtlich)

**Schlussurteil: NEEDS-FIXES.** Die Baumprüfung bestand: `package.json` nennt `modeforge`, HEAD ist `1c9b5ed`. v2 übernimmt die zwölf Befunde des Opus-Reviews als Plananforderungen. In 5a bleibt jedoch ein weiterer, bereits im Code sichtbarer Importwettlauf außerhalb des beschriebenen Generationsschutzes. Keine Datei wurde geändert.

### Umsetzung des Opus-Reviews

Die Zeilen beziehen sich auf [Stufe 5 v2](<Plan/MESSSTRECKE_RUECKRECHNUNG_STUFE5 v2.md>). ✓ bewertet die **Planfestlegung**, keine bereits gebaute Funktion.

| Befund | Stand | Planzeile und Prüfung |
|---|---|---|
| H1 | ✓ | 120–131: vollständiger Inhaltsschlüssel, begrenztes Memo, erneute Strahlbindung und messbare Laufzeitabnahme. |
| M1 | ✓ | 94–101, 169: archivierte Kalibrierung, erneute Aggregation und Vergleich des Kampagnenfingerprints. Die Gegenprobe bestätigt die heutige Lücke. |
| M2 | ✓ | 133–137, 174: Fassungsregel und eigener Neuberechnungsgrund. |
| M3 | ✓ | 29, 35, 81, 191: die gelandeten Vorarbeiten sind Grundlage; die Teilstufen folgen nacheinander. |
| M4 | ✓ | 108, 175: Replay über `deembedCampaignFit`; 5-B4 entfällt. |
| M5 | ✓ | 31, 62–66, 139–165, 235–258: exklusive Dateibahnen, benannte Bestandstests und API-Exporte vor Oberflächenarbeit. |
| L1 | ✓ | 22, 96–97, 264: kein `perGroup`; Permutationsaussage auf die passenden Arrays begrenzt. |
| L2 | ✓ | 202–208: Fitauftrag, Invalidierung, Bündelarchiv und begrenzte Rekonstruktion geregelt. |
| L3 | ✓ | 129–131, 265: Millisekunden und Wiederverwendung messbar; Fünf-Frame-Fall mit echtem Refit. |
| L4 | ✓ | 177–181: Laufzeiten und Austauschprüfungen für Node und Chromium benannt. |
| L5 | ✓ | 114: vollständiges Fach mit `recovered.beam:null` vor der Factory. |
| L6 | ✓ | 177: eigener endlicher Replay-Vergleich mit `−0 = 0`. |

### Neue Behauptungen und Proben

**Fitwettlauf: real.** Der Fit wartet in [main.ts:1303](apps/web/src/main.ts:1303) und schreibt bei :1339 ohne Identitätsprüfung. Der Importknopf bleibt laut [caustic.ts:1860](apps/web/src/views/caustic.ts:1860) bedienbar; der Import wartet selbst bei `main.ts:1806`. Eine Antwort für A kann deshalb nach Import B dessen Fit überschreiben. Die Generationsidee ist richtig, ihr beschriebener Umfang reicht noch nicht aus.

**M1-Probe:** Eine Gruppe erhielt `lab.covXxMm2 × 1,05`; Beobachtungen wurden neu gestempelt und die Gruppe mit archiviertem Seed und Ziehwert erneut aggregiert. Wörtliche Ausgabe:

```json
{
  "bind": {"bound": true},
  "gate": "compatible-assumption",
  "oldCampaign": "167008048ebeba96244aa6a7a74b0fe8189c6d0bebf136fb0c4a65f65afadfc4",
  "newCampaign": "8885973d59de0ed4f721179d0335ace8fae1db0e2861be949bcc5c685a06c004",
  "campaignMatches": false
}
```

Der zusätzliche Vergleich aus v2:98 würde diese Probe abweisen. Die behauptete Fitkörper-Projektion wurde ebenfalls bestätigt: `projected` und gespeicherter Stempel sind beide `a11d3b70f66abf84c851ebd6bcf3e89bf05d2234f250edeb309e0ced4d029163`; der Hash des angereicherten Gesamtobjekts weicht ab.

**Fassung:** `a246958` ändert bei einer Suche ohne Überschreitung den fachlichen Grund. Die aktuelle Probe ergab wörtlich:

```json
{"withoutCertificate":{"bound":null,"reason":"undetermined"},"withCertificate":{"bound":null,"reason":"insensitive"}}
```

Die Konstante steht noch auf `"2"` in [recovery-contracts.ts:65](packages/caustic/src/recovery-contracts.ts:65). `"3"` für 5b ist damit begründet. `"4"` für 5c ist ebenfalls begründet, weil die ausdrückliche Achsenerklärung die Freigabe bei sonst gleichen Eingaben ändern kann.

**Memo-Schlüssel:** [canonical-json.ts:9](packages/core/src/canonical-json.ts:9) entfernt `fingerprint` und `override` rekursiv. Die Probe ergab wörtlich:

```json
{"fingerprintOfEqual":true,"fullContentEqual":false}
```

Die v2-Regel, beide Schlüssel im neuen Memo-JSON zu behalten, ist nötig. Für JSON-Eingaben ist der so beschriebene Schlüssel inhaltsvollständig; die geforderte Ablehnung nichtendlicher Zahlen schließt eine weitere Mehrdeutigkeit.

**Laufzeit:** Die angegebenen **113,8 ms Median / 130,6 ms p95** konnte ich nicht als identischen `mutateProject`-Lauf reproduzieren; hier lag keine bereits übernommene gültige Beispielquelle als fertiger Projekteingang vor. Eine lesende Näherungsprobe mit 791 765 Schlüsselbytes, der SHA-256-Implementierung des Repos und synthetisch ergänztem Inhalt ergab:

```json
{"bytes":791765,"medianMs":14.49879999999996,"p95Ms":16.068399999999997,"samples":35,"syntheticPaddingBytes":47480}
```

Für **JSON-Klon plus zwei solche Schlüsselbildungen**, ohne Validierung und Strahlbindung:

```json
{"projectJsonBytes":792728,"keyBytes":791765,"medianMs":33.069499999999834,"p95Ms":45.76609999999994,"samples":35,"scope":"clone + two full content keys, no validation or binding"}
```

Median ≤ 40 ms ist **plausibel, aber knapp**: Diese Näherung lässt rund 7 ms für die übrige Arbeit. Die verbindliche 5-B5-Messung am vollständigen Produktionspfad ist daher wesentlich; der Ausgangswert bleibt hier unbestätigt.

### Befunde

- **HIGH — 5a schützt weitere verspätete Kampagnenschreiber nicht.** [v2:60](<Plan/MESSSTRECKE_RUECKRECHNUNG_STUFE5 v2.md:60>) und :64/:74 behandeln den Fitwettlauf. Doch [main.ts:1167](apps/web/src/main.ts:1167) schreibt nach einer wartenden Vorprüfung alte Dateien und Zeilen; :1229–1266 schreibt nach wartender Beobachtung alte Beobachtungen und löscht dabei Fit und Ensemble. Der Importknopf ist auch während dieser Arbeiten bedienbar. Import B kann somit durch eine spätere Antwort für A beschädigt werden. Diese Handler und ein kontrollierter Importtest gehören ausdrücklich in 5a. Die Stop-and-report-Regel in v2:79 trifft bereits auf den heutigen Code zu.

- **MEDIUM — Rollback und Busy-Besitz brauchen einen konkreten Übergangstest.** [v2:56–60](<Plan/MESSSTRECKE_RUECKRECHNUNG_STUFE5 v2.md:56>) versprechen ihn, 5-S2-R in :74 prüft aber nur verspätete Fitantworten nach erfolgreichem Import. Der heutige [Import-Rollback in main.ts:1918](apps/web/src/main.ts:1918) stellt einen Snapshot wieder her, der `busy:true` eines inzwischen entwerteten Fits enthalten kann. Wird dessen Antwort korrekt verworfen, räumt kein Eigentümer dieses Busy mehr ab. Nach `setProject` kann zudem ein gestarteter Propagationsauftrag den Rollback überleben; die Projektwiederherstellung synchronisiert dessen Token nicht. Beide Fälle müssen Teil der Generations- und Rollbackabnahme sein.

- **LOW — 5-E4 muss den Ablehnungsgrund festnageln.** [v2:265](<Plan/MESSSTRECKE_RUECKRECHNUNG_STUFE5 v2.md:265>) verlangt sechs umbenannte Kopien. Nach dem Umbenennen müssen ihre Beobachtungsfingerprints ehrlich neu gebildet werden; der Test muss `distinctCount:1` beziehungsweise `insufficient-repeats` prüfen. Sonst könnte er schon wegen eines ungültigen Fingerprints grün werden.

5b und 5c sind in der vorgesehenen Reihenfolge als eigene Abnahmen zugeschnitten; E/P/O/I sind je Teilstufe dateidisjunkt, und die **zur Bearbeitung benannten** Bestandstestdateien haben jeweils eine Bahn. C1 und die Bindung der drei Strahlkopien einschließlich Fitflag und JSON-Dispatcher sind in v2 ohne erfundene Evidenz oder stillen Ersatz geplant. Der Kampagnenwechsel ist wegen des HIGH-Befunds noch nicht ehrlich geschlossen. Die benannten Tests prüfen überwiegend beobachtbares Verhalten und keine zweite Inversionsformel; die genannten Renn- und Kopienfälle brauchen die Ergänzungen oben.

**Nicht geprüft:** Browser- und E2E-Läufe, vollständige Unit-Suite, Typprüfungen sowie der echte 5-B5-Produktionsbenchmark. `node --test <Datei>` scheiterte hier zunächst am Sandbox-`spawn EPERM`; mit `--test-isolation=none` bestanden die gezielten Evidenz- und Positionsprüfungen **9/9**. Der Arbeitsbaum blieb sauber.
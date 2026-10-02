# Stufe 5d — abschließendes Leistungsprotokoll (Befund M2 der Endabnahme)

Stand 2026-09-28, Windows 11, Node 24.14.0, Chromium 151.0.7922.34 (Playwright). Plan: `Plan/MESSSTRECKE_RUECKRECHNUNG_STUFE5D v2.md` §5 Punkt 5 und der Absatz darunter („Kaltprüfung und warme Einzelprüfung dürfen ihren jeweils eigenen Median um höchstens 25 % überschreiten … Chromium erhält eine eigene erfolgreiche Referenzmessung").

## Verfahren

Skript `scratchpad/g0_final_protocol.mjs` (Manager-Messwerkzeug, nicht im Repo): 30 verschachtelte Runden Basis/Kandidat, **frischer Prozess je Probe**, je Prozess 36 uninstrumentierte Läufe mit jeweils leerem Inhalts-Memo über das Messgeschirr `scripts/measure-engine-replay.ts` (`measureColdChecks` bzw. `measurePixelColdChecks`). Lauf 1 = **Prozess-Erstlauf**, Läufe 2–6 = Warmläufe, Läufe 7–36 = **warme Einzelprüfungen** (30 je Prozess, 900 insgesamt).

- Kandidat: Endstand `83d8514` (unveränderter Worktree).
- Basis Archivprofil: `e3c0ba0` (Messgeschirr vorhanden, Archivpfad noch nativ — P1 folgte in `725536a`).
- Basis Pixelprofil: `43d1287` (Bildpfad nativ, vor B1).

## Archivprofil (Prüfung einer 2048er Akte)

| Größe | Basis nativ | Kern (Endstand) | Veränderung |
|---|---|---|---|
| Prozess-Erstlauf, Median (n = 30) | 83,1 ms | 90,8 ms | **+9,2 %** |
| Prozess-Erstlauf, p95 | 86,6 ms | 98,5 ms | |
| warme Einzelprüfung, Median (n = 900) | 60,2 ms | 68,2 ms | **+13,3 %** |
| warme Einzelprüfung, p95 | 65,7 ms | 72,5 ms | |

Beide Mediane innerhalb +25 %.

## Pixelprofil (`buildCausticFrameObservation`, 256×256) — gültige Messung auf ruhiger Maschine

| Größe | Basis nativ | Kern (Endstand) | Veränderung |
|---|---|---|---|
| Prozess-Erstlauf, Median (n = 30) | 161,9 ms | 192,6 ms | **+19,0 %** |
| Prozess-Erstlauf, p95 | 165,8 ms | 197,0 ms | |
| warme Einzelprüfung, Median (n = 900) | 117,4 ms | 144,3 ms | **+22,9 %** |
| warme Einzelprüfung, p95 | 130,9 ms | 156,7 ms | |

Je Laufindex 7–36 (Median über 30 Prozesse) liegt die Veränderung durchgehend zwischen **+19,3 % und +24,7 %**. Beide Mediane innerhalb +25 %.

### Korrektur: vermeintlicher „JIT-Absturz" war ein Umgebungseffekt

Zwei frühere Pixelmessungen (während paralleler Arbeiterläufe) zeigten innerhalb eines Prozesses einen abrupten Sprung auf etwa das Vierfache nach 17–23 Läufen — in Basis und Kern. Ich hatte das zunächst als vorbestehenden V8-Stufenabsturz im Bildpfad gedeutet. **Diese Deutung war falsch.** Nachprüfung:

- Eine unabhängige Diagnose (Sonnet 5.5, 36/60/200 Läufe, `--no-maglev`, `--no-use-osr`, `--no-turbofan`, `--trace-deopt`, 12 parallele Prozesse) konnte den Sprung **nicht reproduzieren**. Selbst ganz ohne optimierenden Compiler ist der Pfad nur etwa 1,8-mal langsamer — ein Faktor 4 ist mit V8 nicht erklärbar; die Deopt-Meldungen treten auch ohne Zeitsprung auf.
- Manager-Kontrolle mit fester Kontrollschleife (reine Ganzzahlarithmetik, 88 ms) vor jedem Lauf: 36 Läufe je Stand flach (nativ 112–160 ms, Kern 139–192 ms), Kontrollschleife konstant 88–89 ms.
- Zeitgleich zu den gestörten Messungen liefen die Szenario-Aufnahmen der Arbeiter (49 Mio. aufgezeichnete Aufrufe im Speicher) bei ohnehin knappem freiem Arbeitsspeicher. Speicherdruck ist die plausibelste Ursache; belegt ist nur, dass es ein Umgebungseffekt war, kein Codeverhalten.

Der zunächst angekündigte Backlog-Befund entfällt. Die gestörten Messdaten bleiben unter `scratchpad/g0_protocol_pixel.json` und `…pixel2.json` zur Nachvollziehbarkeit; gültig ist `…pixel3.json`.

## Chromium-Referenzmessung (Archivprüfung)

`verify:engine-replay` (seit `8a9656f`): 30 Prüfungen mit leerem Memo, alle angenommen — **Chromium 151: Median 231,6 ms, p95 261,6 ms**; Node im selben Lauf: Median 71,4 ms. Eine native Chromium-Basis gibt es nicht (die native Fassung brach in Chromium ab, Plan §5: „ein verfrühter Chromium-Abbruch ist keine Baseline"). Chromium ist etwa 3,2-mal langsamer als Node.

## Vollständige Bearbeitungen (unverändert belegt)

`tests/unit/recovery-edit-performance.test.ts`: Median 22,1–23,9 ms, p95 25,8–27,3 ms über 30 Bearbeitungen (Grenzen ≤ 40 / ≤ 60 ms, ≤ 50 % von 113,8 ms); unveränderte Klon-Edits: 0 Modell-, 0 Ensemble-, 0 Nominalläufe.

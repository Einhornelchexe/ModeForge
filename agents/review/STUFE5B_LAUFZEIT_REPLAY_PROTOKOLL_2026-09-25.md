# Stufe 5b — Laufzeit- und Replay-Protokoll (5-B5, Replay-Abnahme)

**Stand:** 2026-09-25, Worktree `stage5b-core` auf `831b40c` plus nicht committeter Integration (Phase 1 und 2).
**Ergebnis in einem Satz:** Die Laufzeitabnahme in Node ist erfüllt (Median 22–23 ms, p95 25–29 ms). **Die Replay-Abnahme in Chromium ist nicht erfüllt: alle 7 Fälle scheitern in beiden Richtungen. Das ist ein Stop-and-report.** Ursache sind Abweichungen der transzendenten Math-Funktionen zwischen den Engines in der letzten Binärstelle. Keine Toleranz wurde aufgeweitet.

## 1. Umgebung

| Größe | Wert |
|---|---|
| Rechner | Windows 11 Home 10.0.26200, x64, Intel Core i7-13620H (16 logische Kerne), 15,7 GiB RAM |
| Node | v24.14.0, V8 13.6.233.17-node.41 |
| Browser | Chromium 151.0.7922.34 („Chrome for Testing“, Playwright 1.62.1 aus dem Lockfile, Revision 1234); UA `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/151.0.7922.34 Safari/537.36` |
| Browserserver | Vite 8.1.3 aus dem Worktree, Port 5199, `reuseExistingServer:false` (lebt nur für den Playwright-Befehl) |
| Sonde | `_probe/` im Worktree (nicht committet): `cases.ts`, `exchange.ts` (identischer Prüf- und Messcode für beide Laufzeiten), `node-side.ts`, `browser-main.ts`, `fs-shim.ts`, `vite.config.ts`, `playwright.config.ts`, `probe.spec.ts`, `diagnose.spec.ts`; Rohdaten in `_probe/out/` |

Hinweis: Auf dem Rechner lief parallel Last (andere Agenten). Einzelne Läufe streuen darum um rund ±20 %.

## 2. 5-B5 — warmer Pfad `mutateProject`

Messaufbau: übernommene Beispielquelle (eigenes Archiv mit 2048 Ziehungen, als echte Akte über `tests/unit/recovery-section-fixture.ts` gebaut), ein Freiraum mit alternierender Länge 100/101 mm. Je Lauf: 1 kalter Erstlauf, 5 Warmläufe, 40 Messläufe. Eingeschlossen sind der JSON-Klon und beide Identitätsprüfungen.

| Stand | Laufzeit | Archivgröße | kalt | Median | p95 | Zählungen je 40 Messläufe |
|---|---|---|---|---|---|---|
| Plan-Ausgangsmessung `16ed9d4` (laut Plan) | Node 24.14.0 | 791 765 B | – | 113,8 ms | 130,6 ms | – |
| `831b40c` (Kern, vor Integration) | Node 24.14.0 | 792 463 B | 154,1 ms | 45,2 ms | 49,8 ms | 0 Modell / 0 Ensemble / 90 Treffer* |
| Phase 1 (SHA-256 in place, Schlüsselbau per Konkatenation) | Node 24.14.0 | 792 463 B | 130–169 ms | 32,2–39,8 ms | 38,2–46,0 ms | 0 / 0 / 0 Nominal, 2 Treffer je Edit |
| **Phase 2 (Base64-Tabelle)**, Einzelsonde, 3 Läufe | Node 24.14.0 | 792 463 B | 100–101 ms | **22,3 / 23,4 / 22,4 ms** | **24,6 / 29,0 / 24,7 ms** | 0 / 0 / 0, 80 Treffer |
| Phase 2, im Playwright-Lauf (Node-Prozess), 2 Läufe | Node 24.14.0 | 792 463 B | 101,6–102,7 ms | 22,6 / 23,0 ms | 27,6 / 25,3 ms | 0 / 0 / 0, 80 Treffer |
| Phase 2, Chromium | Chromium 151.0.7922.34 | – | – | **nicht messbar** | – | siehe 3.: im Browser gibt die Beispielakte keine Quelle frei |

\* Bei 45 Läufen inklusive Warmlauf.

Ergänzend wurde je Laufzeit das warme Prüfpaar gemessen: JSON-Klon plus zwei Validierungen derselben Akte. Das ist die Arbeit von `mutateProject` ohne aktive rückgerechnete Quelle, jeweils an der **eigenen** Akte der Laufzeit.

| Laufzeit | Archivgröße | kalt | Median | p95 | Zählungen |
|---|---|---|---|---|---|
| Node 24.14.0 | 791 364 B | 85,9 ms | 22,8 ms | 25,3 ms | 0 Modell, 0 Ensemble, 80 Treffer |
| Chromium 151 | 790 377 B | 46,7 ms** | 19,2 ms | 27,0 ms | 0 Modell, 0 Ensemble, 80 Treffer |

\*\* Nicht vergleichbar: In Chromium ist das Modellurteil der eigenen Akte `undetermined`. Das Tor bricht dann früh ab, und es entsteht keine Quelle.

Anteile einer warmen Prüfung in Node (Phase 2):
- gesamt 9,8 ms: Schlüssel 7,6 ms (davon SHA-256 2,9 ms, kanonisches JSON ~3,5 ms, UTF-8 0,8 ms), `validateMeasuredSource` 1,9 ms (vorher 6,6–9,2 ms; die Base64-Dekodierung fiel von 3,1 auf 0,6 ms je Durchgang);
- JSON-Klon 2,4 ms je Edit.

**Instrumentiert** (Unit-Test `recovery-edit-performance.test.ts`):
- 30 unveränderte Klon-Edits ergeben **0 Modell-, 0 Ensemble-, 0 Nominalläufe, 60 Memo-Treffer**.
- Ein geänderter Evidenzkörper (Frame-Moment ×1,05, Digests neu gestempelt) startet einen neuen Modelllauf ≥ 1 und hat 0 Treffer für den neuen Inhalt.
- Ein geänderter Fitstempel und ein Fiturteil hinter altem Stempel haben 0 Treffer und werden abgelehnt.
- Ein geändertes Sampling (neu gestempelt) startet einen Ensemblelauf ≥ 1 und wird abgelehnt.
- Rechenfassung „2“ (neu gestempelt) hat 0 Treffer und wird abgelehnt.
- `computeSim` prüft je geändertem Projekt einmal: 1 Treffer, 0 Läufe.

## 3. Replay-Austausch in beiden Richtungen (Toleranz 0)

Verfahren:
- **Node → Chromium:** Node baut alle Fälle. Eine frische Seite rechnet sie nach, **bevor** sie selbst etwas baut; kein Memo-Treffer ist möglich. Danach baut die Seite dieselben Fälle selbst und vergleicht das kanonische JSON Byte für Byte.
- **Chromium → Node:** Die Seite baut; ein frischer Node-Prozess rechnet nach und vergleicht mit dem eigenen Bau.

| Fall | deckt ab | Node → Chromium | Chromium → Node | bitgleich (Archiv / Fach / Strahl) |
|---|---|---|---|---|
| thin-lens | dünne Linse f = 50 mm, L = 100 mm, feste Unsicherheiten, `independent` | **abgelehnt**: model-, ensemble-, release-recovery-mismatch | **abgelehnt**: model-, ensemble-recovery-mismatch | nein / nein / nein |
| surface-stack | Zwei-Flächen-Stapel (R = ±50 mm, 5 mm, n = 1,5) | **abgelehnt** (wie oben) | **abgelehnt** (wie oben) | nein / nein / nein |
| asymmetric-axes | Beispielarchiv mit 2048 Ziehungen; x ≠ y in jeder Größe (Taillenlage x 49,98752 / y 50,00316 mm; Strahlqualität x 1,30355 / y 1,29464) | **abgelehnt** (wie oben) | **abgelehnt** (wie oben) | **ja** / nein / nein |
| virtual-waist | L = 20 mm: Taillenlage −30,0125 / −29,9968 mm (stromauf der Quellebene) | **abgelehnt** (wie oben) | **abgelehnt** (wie oben) | nein / nein / nein |
| independent-normal | normale Unsicherheiten auf L, entryZ, f; `independent` | **abgelehnt** (wie oben) | **abgelehnt** (wie oben) | nein / nein / nein |
| joint-normal | dieselben Unsicherheiten unter gültiger `joint-normal`-Kovarianz | **abgelehnt** (wie oben) | **abgelehnt** (wie oben) | nein / nein / nein |
| lognormal | logarithmisch normale Unsicherheiten auf L und f | **abgelehnt**: model-, ensemble-recovery-mismatch (Liste auf 4 Befunde gekürzt) | **abgelehnt** (wie oben) | nein / nein / nein |

In allen 14 Nachrechnungen liefen je 1 Modell- und 1 Ensemblelauf, bei 0 Memo-Treffern.

Was **übereinstimmt**, bitgleich in beiden Laufzeiten und in allen Fällen:
- der nominale Rückrechnungskörper (`deembedCampaignFit`);
- der archivierte Kampagnenfit einschließlich Neu-Fit auf den Stempel;
- der Evidenzkörper und sein Digest.

Was **abweicht**:
1. **Das Modellurteil.** Chromium urteilt `undetermined` [coupling-evidence-unavailable], Node `compatible-assumption`. Die Evidenzbindung scheitert in Chromium mit `frames-do-not-aggregate`: `aggregateCausticPlaneGroup` erzeugt aus denselben Frames nicht den archivierten, in Node gestempelten Gruppenkörper.
2. **Das in der Fixture erzeugte Messensemble** (256 Ziehungen, `generateMeasuredSourceEnsemble`). Nur der Archivfall ist gleich, weil er nicht neu erzeugt wird.
3. **Das Rückrechnungsensemble** (Ziehströme und die daraus folgende Freigabe).

Diagnose (`diagnose.spec.ts`: dieselben 20 000 Eingaben in beiden Engines, rohe Doubles):

| Funktion | abweichende Ergebnisse von 20 000 |
|---|---|
| `Math.log` | 1463 |
| `sqrt(−2·log u)` (Box–Muller-Radius) | 764 |
| `Math.sin(2πu)` | 699 |
| `Math.cos(2πu)` | 695 |
| `Math.exp` | 1971 |
| `Math.atan2` | 3886 |
| `Math.tan` | 907 |
| `Math.cbrt` | 1651 |
| `Math.log1p` | 1613 |
| `Math.expm1` | 2060 |
| `Math.pow`, `**`, `Math.hypot` | 0 |

Alle Abweichungen betragen genau 1 ulp, zum Beispiel `log(0x3fa830e171000000)`: Node `c0086b349cbd2b56`, Chromium `c0086b349cbd2b55`. Die Ziehströme nutzen Box–Muller (`lof.ts:58` `normalStream`: `Math.log`, `Math.sin`, `Math.cos`). Damit weicht jede Ziehung ab, die über eine Normalverteilung läuft, und mit ihr jede Aggregation, jedes Ensemble und jedes Modellurteil.

## 4. Einordnung und offene Entscheidung (Stop-and-report)

- Die Plananforderung „Archive in beiden Richtungen austauschen … bitgleich“ ist mit der heutigen Rechenweise **nicht erfüllbar**. Die Kerne rechnen korrekt, aber mit den plattformeigenen transzendenten Funktionen, und die sind zwischen Node 24.14.0 (V8 13.6) und Chromium 151 nicht bitgleich. Eine Toleranz wurde nicht eingeführt.
- **Vermutlich vorbestehend, nicht auf `26150f3` nachgemessen:** `recovery-coupling.ts` ist seit `26150f3` im Rechenweg unverändert (Kern-Commit: nicht angefasst; Integration: nur ein Kommentar). Damit dürfte auch im ausgelieferten 5a-Stand das Kopplungstor in Chrome 151 für die in Node gestempelte Beispielkampagne `undetermined` sagen. Folge: Im Browser ist für die Beispielkampagne keine rückgerechnete Quelle übernehmbar. Außerdem wird jede zwischen Browser und Headless ausgetauschte Akte mit einem Nachrechnungsbefund abgelehnt, obwohl niemand manipuliert hat.
- Mögliche Wege, Entscheidung beim Manager oder Betreiber:
  (a) eigene, engine-unabhängige Implementierungen von log/exp/sin/cos (und atan2) für alle Ziehströme und Aggregationen. Das bewegt Ziehungen, Gruppen- und Kampagnenstempel, Beispiele und Referenzen auch in Node und erfordert eine neue Rechenfassung.
  (b) Die Engine-Bindung ausdrücklich zum Vertrag machen, mit eigenem Befundschlüssel statt eines Manipulationsvorwurfs. Das widerspricht dem Plan.
  (c) Ziehströme ohne transzendente Funktionen, etwa eine tabellierte Inversionsmethode. Auch das bewegt alle Digests.
- Nicht betroffen, bitgleich über beide Engines: nominaler Rückrechnungskörper, Fit und Stempel, Evidenz-Digest, SHA-256 und Base64.

## 5. Abnahmeläufe dieses Stands (Phase 2)

- `node --test` über core-sha256, ensemble-base64, recovery-edit-performance, recovery-project-entrypoints, recovery-replay, recovery-content-memo, recovered-source, recovery-project: 71/71 grün.
- Beide `tsc`: Exit 0.
- `check-scope`, `verify-headless` und `verify-reference-cases` (82 bestanden, 0 fehlgeschlagen, 13 übersprungen): grün.
- Webbau: `dist/web`, grün (Hinweis zur Chunkgröße).
- Playwright-Sonde: 1 fehlgeschlagen. Das ist der Replay-Befund oben; die Messdaten sind trotzdem vollständig in `_probe/out/result.json` protokolliert.

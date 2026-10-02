# Sol 6 xhigh — Review der Bildbahnen B1–B4 und I2, Stufe 5d (2026-09-28)

Modell gpt-6-sol, Aufwand xhigh, Codex-Konto 3, Sandbox read-only, Baum `e93b78b`. Ersatz für das geplante Grok-4.7-Review (Grok: „usage balance exhausted“, HTTP 402). Auftrag: `scratchpad/sol6_5d_b_review_brief.md`.

## Antwort (wörtlich)

**Review auf `e93b78b`:** Baumprüfung bestanden; `package.json` heißt `modeforge`. Es wurde keine Datei geändert.

### Befunde

- **MEDIUM – Zweierpotenzstufen sind nicht für alle erreichbaren Werte zur Vorlage äquivalent.** In [frame-null.ts:195](packages/image/src/frame-null.ts:195) ergibt ein Verhältnis knapp unter `256` Faktor `128`; die alte `Math.floor(Math.log2(...))`-Folge ergibt `256`. Knapp über `256` ergibt [aperture.ts:482](packages/image/src/aperture.ts:482) `512` statt `256`. Beides ist mit den exportierten Funktionen ausgeführt. Genau auf `2^k`, bei den geprüften Subnormalen und für erreichbare ganzzahlige `pow2`-Exponenten stimmten die Ergebnisse; die Abweichung entsteht durch Rundung des nativen `log2` unmittelbar an der Grenze.

- **MEDIUM – Geteilter Sinus/Kosinus-Scratch kann bei Wiedereintritt überschrieben werden.** [frame-null.ts:173](packages/image/src/frame-null.ts:173) liest `out[1]` erst nach der Zuweisung an `out[0]`. Ein Setter, der dabei erneut `pair()` aufruft, änderte in der Inline-Probe das erste Paar von `[-0.9747324538269933, 2.6166681835397023]` zu `[-0.9747324538269933, -2.5417844890990606]`. Die internen gewöhnlichen Array-Aufrufe zeigen diesen Wiedereintritt nicht. Die übrigen geprüften `sincos`-Stellen lesen Sinus aus `[0]` und Kosinus aus `[1]` vor einem weiteren Aufruf.

- **MEDIUM – Der Austausch erkennt einen fehlenden Fall bei gleicher Fallzahl nicht.** [exchange.ts:169](tests/engine-replay/exchange.ts:169) vergleicht nach Namen; [engine-replay.spec.ts:77](tests/engine-replay/engine-replay.spec.ts:77) erzwingt nur die Anzahl. Inline-Probe: `pixel-pow2-boundary` entfernt, `pixel-linear` dupliziert → **16 Einträge, 15 eindeutige Namen, alle `accepted` und `identical`**. Für vorhandene Fälle vergleicht der Empfänger die vollständige exportierte JSON-Form nach gleichem NaN→`null`-Transport; fremde Archivakten prüft er mit geleertem Memo vor dem Eigenbau.

- **MEDIUM – Der angekündigte Zweierpotenz-Pixelfall trifft seine Stufe nicht.** [cases.ts:432](tests/engine-replay/cases.ts:432) nennt Faktor `2`; der ausgeführte Fall liefert `noise.decimationFactor: 1` bei `mcRealizations: 64`. [engine-replay-pixel-cases.test.ts:32](tests/unit/engine-replay-pixel-cases.test.ts:32) prüft den Faktor nicht.

- **LOW – Berichtstext des statischen Tors ist veraltet.** [check-deterministic-math.mjs:1120](scripts/check-deterministic-math.mjs:1120) meldet unter `--report` trotz null Treffern `Gate status: RED (expected before lanes P/E/B migration)`.

### Weitere Prüfungen und Gates

Der Bild-Diff über 17 Dateien bewahrt, abgesehen von den genannten Grenzabweichungen, Argumente und Ausdrucksklammerung der ersetzten Aufrufe. Die Kuben und vierten Potenzen in [reporting.ts:430](packages/image/src/reporting.ts:430) verwenden `dmath.pow`. Im gebundenen Pfad erreicht kein Fit mit Zeitbudget die Akte: [fit.ts:307](packages/image/src/fit.ts:307) setzt es nur auf ausdrückliche Option; [analyze.ts:1299](packages/image/src/analyze.ts:1299) übergibt keines; [caustic.ts:937](packages/image/src/caustic.ts:937) ruft diesen Analyzer auf.

Die Pins zählen null verbliebene Paket-Wurzeln; `PENDING_IMAGE_LANE_FILES` ist leer. Die synthetische Rotkontrolle läuft, die Fixture-basierten Rotkontrollen waren hier durch die Sandbox blockiert. Die S21-Pinbewegungen sind im Verlauf B4r→B3 mit `pow` als erster wertändernder Funktion dokumentiert; die fünf geprüften win32-Digests bestanden. sRGB, Gamma, Drehung, Vergleich, Frame-Nullmodell, Ausfälle und gesperrte Ebene wurden in den Pixelfällen tatsächlich ausgeführt; ihre Erzeuger nutzen keine native Näherungsfunktion. Der Runner wertet seit `e93b78b` auch einen fehlgeschlagenen Playwright-Status als RED.

**Gate-Ausgaben:**

```text
# tests 99
# pass 74
# fail 25
```

Alle 25 Fehlschläge stammen von `mkdtemp` → `EPERM` in den Fixture-Tests der schreibgeschützten Sandbox. Die übrigen angeforderten Tests liefen separat **69/69** grün.

```text
0 hits in 0 files (0 package sqrt in 0 files + 0 generator sqrt)
```

`tsc -p tsconfig.base.json --noEmit`: **Exit 0, keine Ausgabe**. `git status --short`: leer.

**Urteil je Bahn:** B1 **NEEDS-FIXES**; B2 **PASS**; B3 **NEEDS-FIXES**; B4 **PASS**; I2 **NEEDS-FIXES**.

**Nicht selbst geprüft:** Browserlauf und neue Laufzeitmessung. Die gemeldeten 16/16 Fälle in beiden Engine-Richtungen und G0 `+22,6 %` sind Manager-Evidenz, keine eigene Wiederholung.
## Manager-Einordnung

- MEDIUM Zweierpotenzgrenzen: nachgestellt (`causticDecimationFactor(10·256·(1−2^-52))` = 128, natives `Math.floor(Math.log2(…))` = 8 → 256). Der Kern ist exakt (floor(log2(255,99…)) = 7); die native Vorlage rundete an der Grenze auf. **Entscheidung:** gewollte Abweichung — der Plan verlangt die exakten Helfer gerade, damit die Stufe nicht von nativer Rundung abhängt (§3 „Weitere Funktionsregeln“). Wird im Code dokumentiert und mit Grenztests (knapp unter/auf/über 2^k, Vergleich zur nativen Rundung) festgehalten.
- MEDIUM Scratch-Wiedereintritt im Rauschstrom (`frame-null.ts` `pair(out)`): bestätigt (Schreiben in die Aufrufer-Ausgabe vor dem Lesen des zweiten Scratch-Werts); Behebung: beide Werte zuerst lokal lesen. `lof.ts`/`aperture.ts` schreiben in Closure-Variablen, nicht betroffen.
- MEDIUM Austausch prüft nur Fallzahl: bestätigt; Behebung: Namensmenge in beiden Richtungen gegen die Falllisten.
- MEDIUM `pixel-pow2-boundary` trifft seine Stufe nicht (Faktor 1): bestätigt; Behebung: Fall so wählen, dass die Dezimierung sicher aktiv ist, Faktor im Unit-Test prüfen; die exakte Grenze prüfen die Helfertests.
- LOW veralteter `--report`-Text: Behebung.

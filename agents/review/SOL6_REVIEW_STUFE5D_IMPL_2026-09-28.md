# Sol 6 xhigh — Implementierungsreview Stufe 5d (2026-09-28)

Modell gpt-6-sol, Aufwand xhigh, Codex-Konto 3, Sandbox read-only, Baum `b91f7ec` (sauberer Worktree). Auftrag: `scratchpad/sol6_5d_impl_review_brief.md` (Mathematik, Numerik, Determinismusvertrag; B3 und erweiterte Pixelfälle ausdrücklich nicht im Umfang).

## Antwort (wörtlich)

**Baumprüfung erfüllt:** `package.json` trägt `modeforge`, HEAD ist `b91f7ec`. Keine Datei wurde geändert.

### Befunde

- **MEDIUM – Argumentreduktion ist bei wieder eintretenden Aufrufen nicht sicher.** [`e_rem_pio2.ts:63`](packages/core/src/deterministic-math/e_rem_pio2.ts:63) erlaubt ein `number[]` als Ausgabe. Dessen Setter kann erneut `rem_pio2` aufrufen und die Puffer in [`k_rem_pio2.ts:73`](packages/core/src/deterministic-math/k_rem_pio2.ts:73) überschreiben, bevor der äußere Aufruf `fq` für `y[1]` liest. Ausgeführte Inline-Probe: Für `1e100` ist `y[1]` regulär `-7.163662539198314e-18`; ein Ausgabe-Proxy mit verschachteltem Aufruf für `1e200` liefert `-0.3091886849849089`. Die internen `sin`/`cos`-Aufrufe verwenden eigene typisierte Ausgaben und sind durch dieses Szenario nicht betroffen.

- **LOW – Eine Prämisse der Wurzelbegründung ist falsch.** [`sqrt.ts:108`](packages/core/src/deterministic-math/sqrt.ts:108) behauptet, alle Produkte des Splits lägen oberhalb `2^-1012`. Für den Kandidaten `s = 2^-480·(1+2^-52)` ergibt die Inline-Probe `splitLo² = 2^-1064`, also eine subnormale Zahl. Dieses Produkt ist hier dennoch exakt darstellbar; ich fand daraus keine falsche Annahme des schnellen Pfads. Die Begründung sollte diesen Fall ausdrücklich abdecken.

- **LOW – Der Engine-Test protokolliert Neuberechnung, erzwingt sie aber nicht als Testbedingung.** [`engine-replay.spec.ts:75`](tests/engine-replay/engine-replay.spec.ts:75) prüft Anzahl, Annahme und Gleichheit, nicht die Zähler. Eine künftige Abkürzung im Validator mit null Modell- und Ensembleläufen könnte daher bei gleichen Exporten durchgehen. Die heutige Node-Inline-Probe ergab für alle sieben Archivfälle jeweils `model=1`, `ensemble=1`, `memoHits=0`.

### Urteil je Teil

1. **Zertifizierte Wurzel – PASS mit LOW-Befund.** Split und Dekker-Rest folgen der angegebenen Auswertungsreihenfolge. Der Sterbenz-Schritt ist nur bei möglicher Annahme nötig; dann liegt `x` hinreichend nah an `p`. Die Sperre für ein leeres hohes Mantissenfeld schließt Binadenbasen konservativ aus, und der Abstand wird aus dem Kandidatenexponenten gebildet. Die Schrumpfung um `2^-48` überdeckt Zellkrümmung und Rundungsfehler auch am unteren Rand, wo ihr Produkt subnormal rundet. Normalisierung, exakter Mittelpunktsvergleich und Gleichstandsregel des langsamen Pfads sind stimmig. **Kein falsch angenommener Wert gefunden.** Ein Startwert außerhalb der Kandidaten samt Nachbarn wirft `DeterministicSqrtError` mit `DETERMINISTIC_SQRT_SEED_OUT_OF_RANGE`; die geprüften Catch-Stellen der Bahn E werfen ihn weiter.

2. **fdlibm-Portierung – PASS mit MEDIUM-Befund.** `sincos` nutzt eine Reduktion; eine Inline-Probe mit 200 011 Werten einschließlich ±0, NaN, Unendlich und großen Argumenten ergab null Bitabweichungen gegenüber den einzelnen Kernfunktionen. `pow` und `hypot` rufen die zertifizierte Wurzel auf; der C-Referenzbau bindet ebenfalls seine eigene Wurzel. Zweierpotenzgrenzen und Subnormale sowie die stichprobenartig geprüften vorzeichenbehafteten Wortzugriffe stimmen mit Tests und C-Korpus überein. Eine vollständige manuelle Prüfung **jedes** 32-Bit-Ausdrucks war das nicht.

3. **Physik, Statistik und Pins – PASS.** In den geprüften Archivbahnen dominieren Wurzel- und weitere Kernersetzungen; `hypot` verändert im Beispielgenerator tatsächlich Jitter-Bits: bei Offset `−0,6` liefern Kern und natives Node-`hypot` die Hex-Enden `…feaf` und `…feae`. Das begründet den verschobenen `EXAMPLE_FIT_STAMP`. `atan2` erreicht die Bildmomente (`moments.ts:217`) und die Berichterstattung (`reporting.ts:126`); dort erreicht `pow` insbesondere die Super-Gauss-Auswertung (`:247`) und begründet die S21-Digests. Quadrate werden als Produkte oder über `pow` berechnet; Kuben und vierte Potenzen in `reporting.ts:432–441` bleiben `pow`-Aufrufe. Die alten vollständigen Bildausgaben habe ich nicht erneut gegen den Vorcommit gerechnet.

4. **Vertrag und Altakten – PASS.** Fassung „4“ verhindert Vertrauen in gespeicherte Recovery-Zahlen der Fassung „3“; deren erster Grund ist `recovery-recalculation-required`. Eine Messakte mit Rezept v1 blieb in der Inline-Probe lesbar und mit derselben Rezeptkennung exportierbar. Ein Recovery-Versuch darauf liefert `measurement-generation-recalculation-required`; ein Import mit gespeicherter Recovery verweigert die Übernahme mit diesem Grund im Fehlertext, ohne stillen Erfolg oder Ausnahme. Der Beispielgenerator nutzt für seine Näherungsfunktionen den Kern; `Math.PI` und `Math.SQRT2` sind Konstanten.

5. **Determinismusnachweis – PASS mit LOW-Befund.** Der Empfänger leert vor jeder fremden Archivakte das Memo und validiert sie vor der eigenen Erzeugung. Danach vergleicht er alle Felder der vollständigen kanonisierten Exportform; die sieben Archivfälle und der vorhandene Pixelfall waren im Node-Selbstvergleich identisch. **Node↔Chromium habe ich gemäß Vorgabe nicht selbst gestartet**; die angegebenen 8/8 in beiden Richtungen sind Manager-Evidenz. Firefox und WebKit bleiben offen.

**Eigene Prüfungen:** 94/94 gezielte Unit-Tests sowie die genannten Inline-Proben; `git status --short` blieb leer. Nicht geprüft wurden die noch ausstehenden B3-Migrationen, erweiterten Pixelfälle, Browserläufe und eine neue Gesamtlaufzeitmessung.
## Manager-Einordnung

- MEDIUM `rem_pio2`-Wiedereintritt: am Code bestätigt (`__ieee754_rem_pio2`/`__kernel_rem_pio2` werden aus `packages/core/src/deterministic-math/index.ts` exportiert, Ausgabe `number[] | Float64Array`); intern nicht erreichbar (alle internen Aufrufe mit eigenen typisierten Puffern). Behebung an DeepSeek, mit Regressionstest.
- LOW Wurzel-Kommentar: bestätigt (`lo*lo = 2^-1064` subnormal, aber exakt); Kommentar vom Manager korrigiert.
- LOW Engine-Test erzwingt Zähler nicht: bestätigt; Behebung an DeepSeek zusammen mit einem vom Manager gefundenen Torfehler (Runner meldete GREEN trotz fehlgeschlagener Playwright-Spezifikation, feste Fallzahl 8 bei inzwischen 16 Fällen).

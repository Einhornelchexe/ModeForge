# Grok 4.7 (xhigh) — Review der Bahnen Q, T, L und der Wurzelkorrektheit, Stufe 5d (2026-09-27)

Modell `grok-4.7`, Denkstufe xhigh, native grok-CLI, sauberer abgetrennter Worktree auf `eced281`, 43 Durchgänge, Verbrauchsanzeige 2,57 $. Auftrag: `scratchpad/grok_5d_qtl_review_brief.md`. Wörtliche Ausgabe ab dem Urteil:

---

**Urteil:** Q **NEEDS-FIXES**. T **NEEDS-FIXES**. L **NEEDS-FIXES**. Wurzel **PASS**. Baum `eced281`.

## Befunde

**HIGH — Q, memcpy-Wortzugriffe sind nicht der Referenzbau.** `build_reference.sh:51` übersetzt die `.c`-Dateien mit `-I …/fdlibm`; die Quellen binden `#include "fdlibm.h"` (`e_pow.c:61`). `__HI(x)` ist dort `*(1+(int*)&x)` (`fdlibm.h:23`). `fdlibm_adapted.h` hängt an keiner Include-Kette. Die `memcpy`-Helfer (`fdlibm_adapted.h:34–74`) haben keinen Aufrufer; die tatsächlich definierten Makros `__HI`/`__LO` (`:87–89`) sind Union-Casts. `SOURCES.md:96` beschreibt `GET_HIGH_WORD`/`SET_HIGH_WORD`, die es in der Datei nicht gibt. Die Wurzelbindung selbst sitzt in den Flags: `-Dsqrt=__ieee754_sqrt` (`build_reference.sh:19`) trifft `return sqrt(x)` in `e_pow.c:162` und `sqrt(...)` in `e_hypot.c:99,108`. C-Neubau und `nm` habe ich nicht ausgeführt.

**HIGH — T, Modulinitialisierer außerhalb von Variablen- und Ausdrucksanweisungen.** `check-deterministic-math.mjs:551–554` und `:576–580` nehmen nur `VariableStatement` und `ExpressionStatement` auf. Ausgeführte Proben mit benanntem Einstieg `run`, jeweils 0 Treffer: `class Side { static v = Math.log(2); }`, `{ Math.log(1); }`, `if (true) Math.log(1);`. Die Kontrolle `return Math.log(x)` meldet `native-call`. Der Suite-Fall `const SCALE = Math.exp(-2)` bleibt der einzige abgedeckte Initialisierer.

**HIGH — L, zweites Argument um eine Stelle versetzt.** `pushFirst` erhöht `count`, `pushSecond` schreibt danach `argsB[count]` (`measure-engine-replay.ts:119–128`); die Wrapper rufen genau so auf (`:145–149`). Probe mit den extrahierten Funktionen: Aufrufe `(1.5, 2.5)` und `(3.5, 4.5)` liegen nach `slice(0, count)` als `(1.5, 0)` und `(3.5, 2.5)`; `4.5` steht auf Index 2 und fällt aus dem Schnitt. `atan2`/`pow`/`hypot` sind in dieser Archivakte 0, die G0-Tabelle unten verschiebt das nicht. Jede Messung mit diesen drei Funktionen trifft die falschen Paare.

**MEDIUM — T, drei weitere stille Wege** (Proben, benannter Einstieg):
- `(0, eval)("Math.log(...)")` und `(1).constructor.constructor("x","return Math.log(x)")(x)`: 0 Treffer. Direktes `eval`, `Function(...)` und `new Function` melden `forbidden-construct` (`check-deterministic-math.mjs:749–774`).
- `const m: any = await import("./evil.ts"); return m.work(x)`: 0 Treffer. Dieselbe Importzeile mit erkanntem Modultyp meldet `Math.log`. Literale `import()` werden nur bei Nicht-Literal abgelehnt (`:764–769`).
- `import { missing } from "./no-such-file.ts"` am benannten Einstieg: 0 Treffer. Dieselbe Datei mit `symbols: ["*"]`: `unresolved-import`. Einstieg `doesNotExist` bei exportiertem `real()` mit `Math.log`: 0 Treffer (`:571–589`). Die Manifest-Namen selbst sind vorhanden und exportiert; `validateSourceRecovery` ruft `verifySourceRecovery` (`recovery-project.ts:906`). Eine Dreifach-Reexportkette und ein Namespace-Import haben `Math.log` gemeldet.

**MEDIUM — L, nur Archivprofil A.** `captureArguments` misst eine `verifySourceRecovery`-Kaltprüfung. `Math.log2` in `frame-null.ts:190` und `Math.pow(2, Math.ceil(Math.log2(...)))` in `aperture.ts:476` kommen in der Aufnahme mit `log2=0`, `pow=0` nicht vor. `ceilLog2` und `pow2` haben keine Spalte; `log2` wird als `floorLog2` gegen `Math.log2` gelegt (`measure-engine-replay.ts:302–312`).

**LOW — Q.** Der Orakeltest läuft alle 37 181 Zeilen (Korpus und Orakel je Funktion gleich lang, Eingaben gleich, kein `unresolved`). Die ulp-Abbildung liefert Abstand 1 für `nextUp(1)`, `prev(1)` und die Subnormalgrenze; `+0`/`-0` fallen im Betrag zusammen, der Test vergleicht Null und Unendlich davor bitweise (`core-deterministic-math-oracle.test.ts:149–166`). Schwelle `dist <= 2n` ist zwei Schritte. Die 0-ulp-Wurzelprüfung ruft `Math.sqrt` (`:271`), nicht die Kernfunktion. `run_oracle.sh:47` sucht `unresolved: [1-9]`; das C-Programm schreibt `N unresolved` und bricht bei Fällen über 0 mit Status 2 ab (`mpfr_oracle.c:345–348`). Der Puffer fasst 10 000 Einträge (`:305`); die größte Datei hat 4200. Sonderfälle stehen vor der Leiter; RNDD/RNDU, Verdopplung bis 16 384 und `mpfr_get_d(..., MPFR_RNDN)` entsprechen §4. MPFR habe ich nicht ausgeführt.

**LOW — Wurzelanschluss.** `e_pow.ts:137` und `e_hypot.ts:89,96` rufen weiter `Math.sqrt`. Die Zertifizierung in `sqrt.ts` ist davon unabhängig.

**Keine Falschalarme im Abschluss.** 228 Treffer = 220 `native-call` (`sqrt` 115, `sin` 28, `cos` 27, `exp` 19, `pow` 13, `log` 9, `hypot` 5, `log2` 2, `atan2` 2) und 8 `**`. Kein Treffer auf `abs`/`min`/`floor` oder lokale Namen. Der Fingerabdruck von `function sqrt` ist `df6385a8a37d686d0af60dae5b27c71936a534d78ee6778cebfacddf802f63b2` und gleich dem Manifest. Die Ausnahme ist die ganze Funktion; ein abweichender Fingerabdruck fällt in der Suite durch.

**Wurzel.** Normalisierung `m·2^(2k)` mit `1 ≤ m < 4`, Subnormale über `·2^54` und Offset 27, Rückskalierung als reine Zweierpotenz. An `r = 1` und `r = 2` sind die Nachbarabstände Zweierpotenzen, die Hälften exakt; Gleichstand geht an die gerade Mantisse (`sqrt.ts:214–227`). Die Suite trifft alle Exponentenfelder, Subnormale, Zweierpotenzen samt Nachbarn, Quadratzahlen und Mittelpunktsquadrate bitgenau gegen die BigInt-Referenz, Seeds in einem ulp Abstand zertifizieren, zwei ulp werfen `DETERMINISTIC_SQRT_SEED_OUT_OF_RANGE`.

**L, übriger Messweg.** Fünf Warm- und fünf Messchargen, Median; Ergebnis in `benchSink` (native `log` 14,16 ns/Aufruf, kein weggerechneter Leerlauf). `clearSourceRecoveryMemo` vor jedem der 10 Kaltläufe (`:444`, geleert in `recovery-project.ts:645–648`). `finally` setzt alle zehn Slots zurück (`:189–191`). Nach erfolgreicher Aufnahme ist die Identität in der Suite gleich. Eine Probe, die `Math.log` innerhalb von `verifySourceRecovery` wirft, kommt als `ok=false` zurück; der Slot ist danach wieder die Funktion von vor der Aufnahme, nicht der Recorder.

**G0-Formel.** `Σ Aufrufe × (Kernel − nativ)` gegen `0,25 ×` Kaltmedian derselben Aufnahme. `2,678+2,460+2,611+557,411 = 565,160` ms (Anzeige 565,161). `71,259×0,25 = 17,815`. Ohne die Wurzel bleiben 7,749 ms, das liegt unter 17,815 ms. Die langsame BigInt-Zertifizierung (2537 ns gegen 5,94 ns nativ) ist die einzige Ursache des FAIL.

## G0, wörtlich

```text
node v24.14.0 win32 x64
capture: cold check ok
  counts: log=147456, exp=0, sin=147456, cos=147456, atan=0, atan2=0, pow=0, hypot=0, sqrt=220185, log2=0
function  calls      native ns/call  kernel ns/call  extra ns/call  projection ms
log           147456            14.16            32.33          18.16          2.678
exp                0             0.00             0.00           0.00          0.000
sin           147456            22.97            39.65          16.68          2.460
cos           147456            22.46            40.17          17.71          2.611
atan               0             0.00             0.00           0.00          0.000
atan2              0             0.00             0.00           0.00          0.000
pow                0             0.00             0.00           0.00          0.000
hypot              0             0.00             0.00           0.00          0.000
sqrt          220185             5.94          2537.49        2531.56        557.411
log2               0             0.00             0.00           0.00          0.000
total weighted projection: 565.161 ms
cold checks: 10 runs, median 71.259 ms, p95 91.274 ms
  runs [ms]: 91.3, 74.2, 81.3, 72.1, 69.2, 68.6, 70.4, 69.3, 74.6, 68.7
G0 projection 565.161 ms vs budget 17.815 ms (25 % of cold median 71.259 ms, p95 91.274 ms)
G0 FAIL
```

## Gates

`node --test` der vier Dateien: 37 bestanden, 0 fehlgeschlagen, `duration_ms 6911.6512`.

`check-deterministic-math.mjs --report`, Abschluss:

```text
Inventory Baseline (§3):
  - 111 direct Math.sqrt calls in 28 package files
  - 4 direct Math.sqrt calls in generator (scripts/regenerate-measured-examples.mjs)
  - Total direct Math.sqrt calls: 115
  - Other native math / operator hits: 113
  - Total closure violations: 228 hits in 30 files
Gate status: RED (expected before lanes P/E/B migration)
```

`tsc.js -p tsconfig.base.json --noEmit`: keine Diagnose, Exitcode 0.

## Nicht geprüft

C- und MPFR-Neubau, `nm`, zwei saubere Binärvergleiche. Externe Normseiten nicht neu geöffnet. Pixelprofil B nicht gemessen. Wurzeltempo. Die übrige Unit-Suite, Browser, CI.

---

## Einordnung durch den Manager

Alle drei HIGH und beide MEDIUM sind am Code nachvollziehbar belegt (Datei:Zeile, ausgeführte Proben) und werden als gültig angenommen; Fixaufträge: Q (memcpy-Header wirklich einbinden, Neubau, Orakelskript), T (alle Modulinitialisierer, indirektes eval, constructor.constructor, any-Import, unauflösbarer Einstieg), L (Versatz der zweiten Argumente, Pixelprofil B). G0-Folgerung: die zertifizierte Wurzel darf höchstens etwa 45 ns je Aufruf zusätzlich kosten; wertgleiche Einsparung nach §5 (Wurzel der Nullvarianz vor der Ziehschleife) wird gebaut.

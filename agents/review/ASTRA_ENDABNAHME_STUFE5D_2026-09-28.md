# Astra (gpt-6-astra, xhigh) — Endabnahme Stufe 5d, erster Durchgang (2026-09-28)

Codex-Konto 3, Sandbox read-only, Baum `83d8514`. Auftrag: `scratchpad/astra_5d_acceptance_brief.md`.

## Antwort (wörtlich)

**Gesamturteil: NICHT ABGENOMMEN.** Die geprüften Rechnungen bestehen; verbindliche Nachweise für Q1, die vollständige Q2-Abdeckung und das Gesamtleistungstor fehlen noch.

Baumprüfung bestanden: `package.json:2` = `modeforge`, HEAD `83d8514`. Arbeitsbaum abschließend unverändert. Keine Dateien geschrieben, keine Server oder Browser gestartet.

Fundstellenkürzel: **P** = `Plan/MESSSTRECKE_RUECKRECHNUNG_STUFE5D v2.md`, **T** = `Plan/PACK1_IMPL_TRAIL.md`.

| §11-Punkt | Status | Ergebnis / Fundstelle |
|---|---|---|
| Q1: Kern gegen C-Korpora | **belegt** | Eigener Vergleich: **37.181/37.181** über neun Funktionen; Prüfsummen ebenfalls grün. `tests/unit/core-deterministic-math-oracle.test.ts:72` |
| Q1: zwei reproduzierbare C-Bauten | **nur Manager-Evidenz** | Doppelbau gemeldet; Referenzanpassung entspricht noch nicht vollständig P:97, siehe M1. `scripts/deterministic-math/build_reference.sh:45` |
| Q2: vorhandene Orakelkorpora | **belegt** | Tests für ≤2 ULP und Wurzelabweichung null bestanden. `tests/unit/core-deterministic-math-oracle.test.ts:107`, `:298` |
| Q2: MPFR-Neuberechnung | **nur Manager-Evidenz** | Null ungelöste Fälle und bytegleiche Neuerzeugung gemeldet. T:450 |
| Q2: aufgezeichnete Szenarioeingaben | **nicht belegt** | Verbindliche Abdeckung aus P:103 fehlt; siehe H1. |
| G0, abschließende Profilwerte | **nur Manager-Evidenz** | Archiv ursprünglich +21,6 %, abschließend etwa +16 %; vollständiges Pixelprofil +22,6 %. T:429, T:450 |
| Gesamtleistung: kalt | **nur Manager-Evidenz** | Archivmedian 70,2–70,9 ms gegenüber 60,7 ms; Pixelmedian 157,6 gegenüber 128,6 ms. Innerhalb +25 %. |
| Gesamtleistung: warme Einzelprüfung | **nicht belegt** | Separater Vorher-/Nachher-Vergleich fehlt; Editzeiten ersetzen ihn nicht. P:127–129 |
| Gesamtleistung: vollständige Edits | **belegt** | Eigener Lauf: **22,1 ms Median, 25,8 ms p95**, 30 Edits nach fünf Warmläufen; Median 19,4 % von 113,8 ms. Alle drei Grenzen erfüllt. `recovery-edit-performance.test.ts:74` |
| Unveränderte Klon-Edits | **belegt** | **0 Modell-, 0 Ensemble-, 0 Nominalläufe; 60 Memo-Treffer**. `tests/unit/recovery-edit-performance.test.ts:105` |
| AST-Tor und Negativproben | **belegt** | Null Treffer; 22 Negativproben und zwei Positivkontrollen vollständig im Speicher bestanden; zusätzlich fünf lesende Tor-Tests. `scripts/check-deterministic-math.mjs:532` |
| Gesamte Unit-Suite | **nur Manager-Evidenz** | 1621/1621 gemeldet; selbst **206 gezielte Tests** bestanden. Dateischreibende Tests nicht ausgeführt. |
| Betroffene Bild-Repros | **belegt, mit Fixture-Ersatz im Speicher** | Regulär 47 bestanden; drei Fehler wegen fehlender `ramp_background.tif`. Alle drei anschließend im **15/15-Nachlauf** mit Originalgenerator-Bytes im Speicher bestanden. `s20-background-stats.test.ts:556`, `s21-auto-inputs.test.ts:118` |
| Beide Typprüfungen | **belegt** | `tsconfig.base.json` und `apps/web/tsconfig.json`, jeweils `--noEmit`, Exit 0. |
| Scope | **belegt** | `node scripts/check-scope.mjs`: grün. |
| Webbau | **nur Manager-Evidenz** | Endstand grün gemeldet; wegen Schreibverbot nicht wiederholt. T:450 und Abnahmeauftrag |
| `verify:cases` | **belegt** | Eigener Lauf: **82 bestanden, 0 fehlgeschlagen, 13 ohne Handler übersprungen**. `scripts/verify-reference-cases.mjs` |
| `verify:headless` | **belegt** | Eigener Lauf: **4 Projekte, 9 Aufträge**. `scripts/verify-headless.mjs:158` |
| Engineaustausch | **nur Manager-Evidenz** | 16 Fälle in beiden Richtungen angenommen und bytegleich; Node/Chromium-Versionen benannt. Fehlerweitergabe und Namensprüfung am Code bestätigt: `scripts/verify-engine-replay.mjs:92`, `engine-replay.spec.ts:80`. |

**Befunde**

- **HIGH H1 — Q2 deckt die Szenarioeingaben nicht vollständig ab.** P:103 verlangt deren Aufnahme. Eigene Instrumentierung ausschließlich im Speicher, direkt an `sqrt.ts:527`: erfolgreicher Archivlauf mit **220.185 Wurzelaufrufen**, **189.151 unterschiedlichen Eingaben**; **189.149 fehlen** im eingecheckten MPFR-Wurzelkorpus. Erstes Beispiel: `3e81bbda85780000`. `scripts/deterministic-math/run_oracle.sh:31` verarbeitet ausschließlich die festen Korpusdateien. Das belegt eine Nachweislücke, keinen gefundenen Rundungsfehler. Die fehlende Szenarioabdeckung muss vor Abschluss nachgewiesen werden.

- **MEDIUM M1 — Q1-Wortzugriffe bleiben hinter dem verbindlichen Plan zurück.** `tests/fixtures/deterministic-math/include/fdlibm.h:94` definiert weiterhin Union-Zeigerzugriffe; beispielsweise liest `fdlibm/e_hypot.c:58` darüber. Die Aussage über bereits verwendete `memcpy`-Lesezugriffe in `packages/core/src/deterministic-math/SOURCES.md:80` stimmt daher nicht. Der Headeranschluss wurde repariert; die in P:97 verlangte Umstellung ist damit nicht erledigt. Erforderlich sind Umsetzung oder ausdrückliche Planrevision samt korrektem Nachweis.

- **MEDIUM M2 — Gesamtleistungstor unvollständig dokumentiert.** P:129 verlangt getrennte warme Einzelprüfungen gegen ihre Vergleichsbasis und eine erfolgreiche Chromium-Leistungsreferenz. T:450 und die übergebenen Messwerte liefern hierfür keine separaten Zahlen. Diese Messungen fehlen; eine Budgetüberschreitung ist damit weder belegt noch ausgeschlossen.

- **LOW L1 — Historische Bahnenreihenfolge nicht durchgehend nachgewiesen.** P:121 und P:226 verlangen G0 vor breitem Umbau. Der Trail führt breite Archivbahnen unter T:423, den grünen G0-Nachweis erst unter T:429. Die heutigen Endmessungen belegen nicht rückwirkend die vorgeschriebene Reihenfolge; hierfür fehlt ein datierter Vorabnachweis beziehungsweise eine dokumentierte Abweichung.

**Pinprüfung und Stop-and-report**

- `EXAMPLE_FIT_STAMP`, `17cd5b7`: erklärt durch Generator-`hypot`; selbst bei Offset −0,6 bestätigt: nativ `…feae`, Kern `…feaf`. `scripts/regenerate-measured-examples.mjs:296`, `tests/unit/recovery-replay.test.ts:45`.
- S21: jeweils fünf Windows-/Linux-Pins in `b91f7ec` und `e2093fa`; erste veränderte Funktion jeweils `pow`, zunächst Reporting, anschließend Fitkerne. Dokumentiert in `tests/unit/image-analyze-auto.test.ts:445`; aktuelle Pins bestanden.
- Wurzelzählung vollständig nachvollziehbar: **111→105→102→71→53→41→24→21→10→0**, Generator **4→0**. Dateiverteilungen und Anschlussursachen stehen im Verlauf sowie `deterministic-math-gate.test.ts:644`.
- Native Archiv-Zählung **147.456→0** erklärt durch P1; Pixel-`log2`/`pow` und zugehörige Messspalten durch B1. Austauschfallzahl **8→16** erklärt durch I2 und die Runnerkorrektur. Keine weitere unerklärte Digest-, Stempel- oder Zählpinbewegung gefunden.
- Frühere Engineabweichungen und Laufzeitüberschreitungen gelten anhand der Manager-Endmessungen als aufgelöst. Kein aktueller C-Bitfehler, 2-ULP-Verstoß, Wurzelfehler, unaufgelöster dynamischer Zugriff oder verschluckter Vertragsfehler gefunden.
- Kein veränderter Ziehverbrauch, Verlust erforderlicher Originaleingaben oder abgeschwächte Manipulationsabwehr festgestellt. Pflichtbrowser Chromium ist gemeldet. **Fehlende Orakelabdeckung ist von einem ungelösten Orakelfall zu unterscheiden; das vollständige Laufzeitbudget bleibt unbestätigt.**

**Verbote:** In den geprüften Diffs keine Toleranzaufweitung, zusätzliche Rundung vor Digests, ungeprüfte native Notlösung oder automatische Umstempelung. Replay-Toleranzen bleiben null (`recovery-contracts.ts:245`). Die entfernten Mikrozeit-Assertions in `35b7db3` ändern die verbindlichen Gesamtbudgets nicht. Der gebundene Fit erhält weiterhin kein Zeitbudget.

**E-Bauer und ausdrücklich offene Punkte:** Die gezielte Wiederprüfung von `recovery-evidence-builder.test.ts` und `deterministic-evidence-e.test.ts` bestand **31/31**; sie prüft unter anderem Produktions-Refit, Wiederholungszählung, fehlende Eingaben und Transport. Das ist ein konkreter Nachweis; „Unit-Suite und cases grün“ allein wäre zu unspezifisch. Nach Schließen der obigen Pflichtnachweise ist der E-Abnahmeschritt gemäß P:226 ausdrücklich abzuschließen. Die separate **5c-Abnahme mit O** bleibt offen.

Private CI bleibt außerhalb dieser Abnahme: `b772b43` auf lokalem Zweig `stage5d-private-ci` bestätigt; fehlender Token-`workflow`-Scope und Nicht-Push sind Manager-Evidenz. Firefox/WebKit bleiben unbestätigt.

**Nicht selbst geprüft:** C-/MPFR-Neubauten, vollständige Unit-Suite, Browseraustausch, E2E, Webbau und vollständiger vergleichender Leistungslauf.
---

# Zweiter Durchgang (2026-09-28, Baum `29927d0`): ABGENOMMEN MIT AUFLAGEN

Auftrag: `scratchpad/astra_5d_acceptance2_brief.md`. Antwort wörtlich:

**Gesamturteil: ABGENOMMEN MIT AUFLAGEN.** Die Szenarioabdeckung ist nachgewiesen; zwei begrenzte Restpunkte betreffen das Prüftor und die Referenzdokumentation.

Baumprüfung bestanden: `modeforge`, HEAD `29927d0`, Arbeitsbaum unverändert. Keine Dateien geschrieben, keine Server oder Browser gestartet.

| Befund | Status | Nachweis |
|---|---|---|
| **H1 – Szenarioabdeckung** | **geschlossen** | Hook trifft den produktiven Kern-Barrel: `scenario-capture-loader.mjs:83`, `packages/core/src/index.ts:9`; Registrierung vor Paketimports: `capture-scenario-inputs.ts:157`. Archivprofil, Pixelprofil und sämtliche 16 Austauschfälle werden ausgeführt. Eigener Speicherlauf reproduziert **49.040.655 Aufrufe, 7.339.008 eindeutige Eingaben und alle Ein-/Ausgabe-SHA-256**. |
| **M1 – memcpy-Wortzugriffe** | **teilweise** | Lese-/Schreibhelfer umgesetzt: `tests/fixtures/deterministic-math/include/fdlibm.h:35`. Umschreiber selbst im Speicher ausgeführt: **38/38 Schreibzugriffe**, passende Ersetzungen. Doppelbau/Bitparität bleiben Manager-Evidenz. Der SHA-Nachweis des aktiven Headers fehlt weiterhin; siehe L2. |
| **M2 – Gesamtleistungstor** | **geschlossen** | `agents/review/STUFE5D_LEISTUNGSPROTOKOLL_2026-09-28.md:7`: getrennte Erstläufe und warme Prüfungen; Archiv **+9,2/+13,3 %**, Pixel **+19,0/+22,9 %**. Chromium-Referenz erfolgreich. Die Korrektur der gestörten Messung ist berücksichtigt; daraus bleibt kein Laufzeitbefund. |
| **L1 – Reihenfolge** | **geschlossen** | Abweichung ausdrücklich dokumentiert: `Plan/PACK1_IMPL_TRAIL.md:465`. Das schließt die Dokumentationslücke; die damalige Reihenfolge bleibt eine Abweichung. |

Neue beziehungsweise verbliebene Befunde:

- **MEDIUM M3 – Null-Sonderfall erhält unzulässig ULP-Spielraum.** `scripts/deterministic-math/mpfr_scenario_oracle.c:348` und `:378`: Nach gleicher Vorzeichenprüfung gilt auch bei erwartetem Nullwert die Zwei-ULP-Grenze. Konkret akzeptiert der Kontrollfluss `oracle=0x0000000000000000`, `core=0x0000000000000001`; per aus dem Quelltext abgeleiteter Speicherprobe bestätigt. Der bestehende Korpustest verlangt dagegen exakte Nullwerte (`tests/unit/core-deterministic-math-oracle.test.ts:150`). **Keine aktuelle Fehlrechnung nachgewiesen:** Die frisch aufgenommenen Ergebnisse enthalten keine Subnormalwerte.
- **LOW L2 – Referenzmanifest beschreibt weiterhin teilweise den alten Bauweg.** `packages/core/src/deterministic-math/SOURCES.md:98` und `tests/unit/core-deterministic-math-oracle.test.ts:76` pinnen den alten `fdlibm_adapted.h`, nicht den tatsächlich eingebundenen `include/fdlibm.h`. Das Bauskript hasht Umschreiber und C-Dateien, aber diesen Header nicht. Auch der dokumentierte Direktbefehl (`SOURCES.md:55`) bildet Kopieren und Umschreiben nicht ab.

**Auflagen:**

1. Erwartete Nullwerte im Szenariovergleich einschließlich Vorzeichen exakt prüfen, negative Gegenproben ergänzen und Q2 erneut grün nachweisen.
2. Den aktiven Referenzheader in den SHA-256-Nachweis aufnehmen; Manifest, Prüftest und Bauanleitung auf den tatsächlichen Referenzweg bringen.

§11 und Stop-and-report erneut geprüft:

- Gerichtete Orakelauswertung und Präzisionsverdopplung stimmen mit dem bisherigen Orakel überein; Wurzelabweichungen und ungelöste Fälle führen zum Fehler. Nullbehandlung siehe M3.
- **70 gezielte Tests plus Zusammenfassungsprüfung bestanden**, darunter E-Wiederprüfung **31/31**. Vollständige Bearbeitungen: Median **22,6 ms**, p95 **25,1 ms**; unveränderte Klon-Edits ohne neue Rechenläufe.
- AST-Tor **0 Treffer**, beide Typprüfungen und Scope grün; Referenzfälle **82 bestanden, 13 ohne Handler übersprungen**, Headless **4 Projekte/9 Aufträge**.
- Seit `83d8514` unter `packages/apps` ausschließlich `SOURCES.md` geändert: keine Produktänderung, keine neue Pinbewegung, Replay-Toleranzen weiterhin null. Kein weiterer Stopfall festgestellt.

**Nicht selbst geprüft:** C-Doppelbau, MPFR-Neuberechnung, vollständiger vergleichender Leistungslauf, Gesamt-Unit-Suite, Browseraustausch, E2E und Webbau. Dafür wurde die bezeichnete Manager-Evidenz übernommen; AST-Negativproben und Bild-Repros aus Durchgang 1 nicht wiederholt. Der reguläre Aufnahme-Test scheiterte an `mkdtemp`/`EPERM`; die vollständige Aufnahme samt Hashvergleich gelang anschließend ausschließlich im Speicher. Separate 5c/O-Abnahme bleibt offen.
---

# Dritter Durchgang — Auflagenprüfung (2026-09-28, Baum `bca68d9`): ABGENOMMEN

Auftrag: `scratchpad/astra_5d_acceptance3_brief.md`. Antwort wörtlich:

**Gesamturteil: ABGENOMMEN.** Beide Auflagen sind erfüllt.

Baumprüfung bestanden: `package.json` nennt `modeforge`, HEAD ist `bca68d9`. Seit `29927d0` unter `packages/apps` ausschließlich `SOURCES.md` geändert; keine Produktänderung.

- **M3 – erfüllt.** [C-Vergleich, Zeile 311](scripts/deterministic-math/mpfr_scenario_oracle.c:311): Reihenfolge korrekt: Bitgleichheit/beide NaN → NaN-Abweichung → Unendlich-Abweichung → erwarteter Nullwert → Vorzeichen → ULP-Abstand. Dadurch bestehen nur vorzeichengleiche Nullwerte; sonst `zero_mismatch`, ohne ULP-Spielraum.
  Die aus dem C-Quelltext abgeleitete Speicherprobe bestand **16/16 Fälle**, darunter Ablehnung von `0x1` und `−0` gegen `+0` sowie Annahme von `+0`. Die negativen C-Selbsttests und der Q2-Neulauf sind in `bca68d9` als Manager-Evidenz dokumentiert: **7.339.008 Eingaben, 0 Verstöße, 0 ungelöst, Zusammenfassung bytegleich**. Zusammenfassungsprüfung und unveränderten Git-Inhalt selbst bestätigt.

- **L2 – erfüllt.** [Manifest und Bauanleitung](packages/core/src/deterministic-math/SOURCES.md:14) pinnen den aktiven `include/fdlibm.h`, kennzeichnen alte Anpassungen als historisch und beschreiben Kopieren, Umschreiben und tatsächlichen Include-Pfad.
  [Prüftest, Zeile 76](tests/unit/core-deterministic-math-oracle.test.ts:76) erfasst den Header; [Bauskript, Zeile 25](scripts/deterministic-math/build_reference.sh:25) gibt dessen SHA-256 aus.

Header-Hashes selbst mit `node -e` und `crypto` bestätigt, beide manifestkonform:

```text
Roh: b947d76899048a63578aeb77ee08f81708b144d0c7922ef06fbc4410b4dd5560
LF:  f51bc27eae510bdaef369bd23c01f4c978a801caf2e3a5cb9430d285958668cf
```

Prüftest mit `--test-isolation=none`: **4/4 bestanden**; zusätzlich **1/1 Zusammenfassungsprüfung bestanden**. C-/MPFR-Neubauten bleiben Manager-Evidenz.

Keine Dateien geändert, keine Server oder Browser gestartet; Arbeitsbaum sauber.
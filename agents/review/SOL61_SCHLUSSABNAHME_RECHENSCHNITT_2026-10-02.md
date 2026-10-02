# Release 2.2.0 — Schlussabnahme des Rechen-Schnitts (Sol 6.1)

Stand: 2026-10-02.

**Rollen**

- Physik-Autorität: Sol 6.1 (`gpt-6.1-sol`, xhigh, read-only).
- Bau: Luna 6.
- Gegenlesen von Web, SEO und Doku: Sonnet 5.5 (high).

## Verlauf

1. **Schlussabnahme auf `c6e2954`: nicht abgenommen.**
   - Regel E des Kopplungstors: protokollgerecht umgesetzt, unter Vorbehalt des Halteteils abnahmefähig. Die Gauß-Simulation hat Sol unabhängig reproduziert (1012/20 000).
   - „Kein Digest-Pin bewegt“ ist bestätigt.
   - **HIGH, Ring-Gate D:** Bei nicht endlichen Referenzpixeln refittete das Nullmodell auf der vollen Rechteckfläche, die Beobachtung dagegen nur auf den endlichen Pixeln. Im Repro ergab das ein Fernring-q99 von 6956 statt 40199 Counts.
   - **MEDIUM, M-01:** Die gepaarte Nahring-Null war auf die beobachtete Breitenänderung zentriert, der Modellrest der Profilvorhersage fehlte. Dadurch meldete ein sauberer Strahl bei 10⁷ Counts fälschlich `outer-signal-near`.
   - **LOW:** Die Doku beschrieb die Fernring-Warnung zu allgemein.
2. **Festlegung der Korrekturen durch Sol** in den Bahnen D1–D3 und M1/M2.
   - Der Halteteil bleibt gültig, wenn die Eingaben des Tors invariant sind.
   - Nachweis dafür: Replay der Halteteil-Eingaben und ein C1-Vergleich.
3. **Umsetzung**

   | Bahn | Commit | Inhalt |
   |---|---|---|
   | D1 | `c41e83f` | `planBackgroundRefit` nimmt die endliche Referenzmenge der Beobachtung |
   | D2 | `6d27e40` | beide Nullfamilien bekommen `referencePixels` |
   | D3 | `d4b5451` | die Beobachtung reicht ihr Arbeitsfeld weiter; Sols Repro gepinnt (q99 40199,29, L 0,0797) |
   | M1a | `648e724` | gemeinsame Profilvorhersage |
   | M1b | `5facecc` | saubere Profilnull G0, Vorhersage je Ziehung; Sols Gegenbeispiel gepinnt; B3-Direktsimulation mit Toleranz 0 |
   | M2 | `9adc546` | Entscheidung und Null teilen eine Vorhersage |
   | Doku | `8f7b899`, `b1d7d2b` | Fernring-Wortlaut, Theorie |

4. **Halteteil 2000–2999** (Regel E, eingefroren auf `b5e0dbf`): 45/1000 = 4,50 %, Wilson 3,38–5,97 %, alle 1000 auswertbar. **Bestanden.**
5. **Übertragungsnachweis**
   - Replay aller 1000 Gate-Eingaben auf dem korrigierten Stand: 1000/1000 übereinstimmend.
   - Kampagnen 0–99 neu gemessen: Die Eingaben sind bis auf die Nahring-Felder bytegleich. Einzige Ausnahme ist eine Statusmarke in Kampagne 31.
   - Die Torentscheidungen sind in 100/100 Kampagnen gleich.
6. **Nachabnahme auf `b1d7d2b`: nicht abgenommen.**
   - Halteteil bestanden und übertragbar. Ebenenmittel, Jackknife-Varianzen, H und Rundungsbudget hat Sol selbst nachgeprüft.
   - **MEDIUM:** Ein NaN in der ROI machte die G0-Normierung NaN. Das war eine Regression aus M1b.
   - **LOW:** veraltete JSDoc.
7. **M1c `af021de`**
   - Die Normierung läuft über eine gemeinsame endliche Maske; die NaN bleiben in den Ziehungen erhalten.
   - Regressionstests decken die Fälle mit und ohne Dezimation ab.
   - Gegenprobe: Die alte Normierung scheitert in beiden Fällen.
8. **Nachprüfung auf `af021de`: ABGENOMMEN.** Keine Befunde, der Übertragungsnachweis bleibt gültig.

## Endstand der Tore auf `af021de`

- **Unit-Suite:** 1848/1848 unter Windows. Unter Linux (WSL, Node 24.14.0) 1846/1846 auf `5869880`; M1c betrifft nur Bilder mit NaN.
- **Statische Tore:** AST-Determinismustor 0 Treffer, `check:scope` ok, beide Typechecks grün.
- **Verifikation:**
  - `verify:engine-replay` GREEN, 40/40 bytegleich;
  - `verify:cases` und `verify:headless` grün;
  - `verify:s20repros` 50/50.
- **Browser:** E2E Chromium 51/51 auf `b1d7d2b`, Firefox-Smoke 22/22.
- **Pins:** Kein Digest-Pin bewegt. Beispiele, Fixtures und Szenario-Orakel sind unverändert, die Demo-Kampagne steht weiterhin bei 4/42 `review`.

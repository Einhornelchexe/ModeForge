# Unabhängige Prüfung der mathematisch-physikalischen Kernpunkte — 2026-09-21

**Prüfer:** externe Sitzung, höchste Denkstufe, nur lesend. **Gegenstand:** die Kaustik-Messkette in `packages/caustic`, `packages/image`, `packages/optics`, `packages/core` auf Zweig `pack1`, HEAD `c5dee75`.

**Vom Orchestrierung-Manager nachgeprüft:** H-02, H-03 und M-05 wurden am Code nachgeschlagen und bestätigt (siehe Fussnote am Ende). Die übrigen Befunde sind die Angaben des Prüfers mit seinen eigenen Reproduktionen.

---

## 1. Urteil in einem Satz

Nein: Die Kernalgebra des Kaustik-Fits und die entkoppelte ABCD-Propagation sind korrekt, aber die vollständige Messkette hält wegen verlorener Kalibrierungsziehungen, unberücksichtigter Querachsen-Kopplung, unvollständiger Hintergrundunsicherheit und mehrerer Randfehler noch nicht.

## 2. Befundtabelle

| ID | Schwere | Datei:Zeile | Befund | Warum es falsch ist | Vorschlag |
|---|---|---|---|---|---|
| H-01 | HOCH | [ensemble.ts:309](packages/caustic/src/ensemble.ts:309), [ensemble.ts:447](packages/caustic/src/ensemble.ts:447), [envelope.ts:273](packages/caustic/src/envelope.ts:273) | Gezogene Wellenlänge und gezogener z-Bezug gehen vor der Ensemble-Propagation verloren. | Der Draw fitttet mit \(\lambda^*,z^*=qz+d\), propagiert anschließend aber mit \(\lambda_\mathrm{nom}\) und festem `zRefMm`. Dadurch werden die Invarianten \(M^{2*}\lambda^*\) und \(z_0^*-z_\mathrm{ref}^*\) verletzt und reine Kalibrierunsicherheit wird zu falscher Hüllenbreite. | Je Tupel entweder \(\lambda^*\) und \(z_\mathrm{ref}^*\) speichern oder direkt \((w_0,\theta,z_\mathrm{waist,rel})\) bzw. die Zweite-Momente-Matrix an der Referenzebene. |
| H-02 | HOCH | [ome.ts:292](packages/image/src/ome.ts:292), [ome.ts:316](packages/image/src/ome.ts:316) | Fehlt `PositionZUnit`, wird ersatzweise die laterale Pixeleinheit benutzt. | `PositionZ=1000` ohne Einheit wird bei `PhysicalSizeXUnit="mm"` als 1000 mm statt über den axialen Default als 1 mm gelesen: stiller Faktor 1000 in z und damit im Strahlqualitätsfaktor M². | `convertLengthToMm(plane.positionZ, plane.positionZUnit)`; die laterale Einheit nie für z verwenden. |
| H-03 | HOCH | [fit.ts:315](packages/caustic/src/fit.ts:315), [source.ts:77](packages/caustic/src/source.ts:77), [aperture-planes.ts:118](packages/optics/src/aperture-planes.ts:118) | Der Kaustik-Fit berechnet \(C_{xy}(z)\), die Messquelle verwirft es aber; Blendenstatus benutzt nur `max(wx,wy)`. | Ein gedrehter elliptischer Strahl kann dadurch als nur „risk“ erscheinen, obwohl sein tatsächlicher Hauptachsenradius größer als die Blende ist. Auch gemeinsame X/Y-Unsicherheit wird nicht gespeichert. | Vollständige transversale Momentenbeschreibung propagieren; falls das nicht identifizierbar ist, gekoppelte Strahlen ausdrücklich auf `review` setzen und für den Blendenstatus die konservative Eigenwertgrenze verwenden. |
| H-04 | HOCH | [background.ts:105](packages/image/src/background.ts:105), [frame-null.ts:529](packages/image/src/frame-null.ts:529), [frame-null.ts:866](packages/image/src/frame-null.ts:866) | Die Parameterunsicherheit der Hintergrundebene fehlt sowohl im Ring-Nullmodell als auch im Frame-Nullmodell. | Ein Ebenenfehler wird über \(N_\mathrm{ring}\) verstärkt; bei Einzelbildern fehlen außerdem Beiträge zu Breitenstreuung, Kovarianzbias und X/Y-Korrelation. | Hintergrundanpassung je Nullrealisierung erneut ausführen oder eine gemeinsame analytische Kovarianz einschließlich Überlappung führen; nicht nur das Ringquantil verbreitern. |
| M-01 | MITTEL | [caustic-sweep.ts:251](packages/image/src/caustic-sweep.ts:251), [frame-null.ts:985](packages/image/src/frame-null.ts:985) | Ring A testet „Signal gegen null“, obwohl eine erlaubte 4σ-ROI echte Profilflügel im Bereich 4–4,8σ liegen lässt. | Ein unbegrenztes sauberes Gaußprofil wird bei wachsendem SNR zwangsläufig abgelehnt. Das erklärt den Kontrolllauf ohne Hintergrundkorrektur. | Ring A als Auswirkungstest auf die Zweite-Momente-Breite formulieren; den absoluten Signaltest primär im fernen Ring behalten. |
| M-02 | MITTEL | [calibration.ts:293](packages/caustic/src/calibration.ts:293), [ensemble.ts:369](packages/caustic/src/ensemble.ts:369), [ensemble.ts:544](packages/caustic/src/ensemble.ts:544) | Nichtpositive Wellenlängen- und Pixelmaßstabsziehungen werden nicht verworfen. | Negative \(\lambda^*\) erzeugt negatives M², das anschließend fälschlich als physikalischer Randfall auf 1 gesetzt wird; negative Pixelmaßstäbe verschwinden beim Quadrieren. | Je Draw `wavelengthUm>0`, `pitchScaleX>0`, `pitchScaleY>0`, `zScale>0` verlangen; sonst Draw ungültig. |
| M-03 | MITTEL | [background.ts:553](packages/image/src/background.ts:553), [analyze.ts:1159](packages/image/src/analyze.ts:1159), [caustic.ts:570](packages/image/src/caustic.ts:570) | Der Kaustikpfad verliert die Korrektur der auf Anpassungsresiduen geschätzten Rauschskala. | Bei neun Referenzpixeln wird \(\sigma_B\) um den Faktor \(9/(9-2{,}4)=1{,}363636\) unterschätzt; Quantile und Varianzen sind entsprechend zu klein. | Dieselbe Referenzidentitätsprüfung und Korrektur wie im Hauptanalysepfad verwenden oder direkt die korrigierte Rauschschätzung aus `applyBackground` übernehmen. |
| M-04 | MITTEL | [fit.ts:334](packages/caustic/src/fit.ts:334), [ensemble.ts:274](packages/caustic/src/ensemble.ts:274), [api/index.ts:552](packages/api/src/index.ts:552) | Der Nominalfit kann von WLS auf OLS zurückfallen, während das Ensemble weiterhin WLS benutzt. | Die API reicht die angeforderte statt der tatsächlich verwendeten Gewichtung weiter. Nominalwert und Unsicherheitsverteilung stammen dann aus verschiedenen Schätzern. | `fitWeightingUsed` im Fit speichern und ausschließlich dieses Feld an Nullmodell und Ensemble übergeben. |
| M-05 | MITTEL | [fingerprint.ts:27](packages/caustic/src/fingerprint.ts:27), [fit.ts:369](packages/caustic/src/fit.ts:369), [ensemble.ts:245](packages/caustic/src/ensemble.ts:245) | Die Kampagnenidentität sortiert Gruppen, Fit und Ziehreihenfolge jedoch nicht. | Dieselbe Gruppenmenge hat denselben Kampagnen-Fingerprint, aber je nach Eingabereihenfolge andere Rundungsreste, Fit-Fingerprints und Ensemble-Digests. | Gruppen vor Fit und Ziehung stabil nach z und `groupId` sortieren; reine Anzeigeordnung getrennt halten. |
| N-01 | NIEDRIG | [moments.ts:154](packages/image/src/moments.ts:154), [lab-mapping.ts:72](packages/image/src/lab-mapping.ts:72) | Keine Korrektur für endliche Pixelgröße. | Bei pixelintegrierten Gaußdaten gilt näherungsweise \(C_\mathrm{diskret}=C_\mathrm{wahr}+1/12\ \mathrm{px}^2\); bei σ=3 px sind Breite und M² rund 0,462 % zu groß. | Vor der Einheitenabbildung \(1/12\) von beiden Pixelraum-Diagonalen abziehen, mit Schutz für grenzaufgelöste Fälle. |
| N-02 | NIEDRIG | [api/index.ts:216](packages/api/src/index.ts:216) | Die Gauß-Umrechnung zur FWHM wird auch auf allgemeine gemessene Momentquellen angewendet. | Aus einer Zweite-Momente-Breite allein ist die wirkliche FWHM eines beliebigen Profils nicht bestimmbar. | FWHM nur für Gaußquellen anbieten oder ausdrücklich als gaußäquivalent ausweisen. |
| N-03 | NIEDRIG | [canonical-json.ts:13](packages/core/src/canonical-json.ts:13) | Numerisches `NaN` und die Zeichenkette `"NaN"` kanonisieren identisch. | `fingerprintOf({x:NaN}) === fingerprintOf({x:"NaN"})`; bei streng validierten Physikobjekten derzeit schwer erreichbar, aber keine injektive Kodierung. | Nichtendliche Zahlen mit einem typisierten Wrapper kodieren. |

## 3. Konkrete Reproduktionen

### H-01 – verlorene Kalibrierungsziehungen

Für \(w_0=0{,}2\) mm, \(\theta=0{,}003\), \(z=100\) mm, \(\lambda_\mathrm{nom}=0{,}001\) mm und \(\lambda^*=0{,}0005\) mm:

```powershell
node -e "import('./packages/optics/src/gaussian.ts').then(({gaussianRadiusAtZ})=>{const w=.2,t=.003,z=100,ln=.001,ld=.0005,m=Math.PI*w*t/ld;console.log({m2Draw:m,expected:Math.hypot(w,t*z),actual:gaussianRadiusAtZ(z,w,1000*ln,m),actualTheta:m*ln/(Math.PI*w)})})"
```

Tatsächlich:

```text
expected = 0.360555 mm
actual   = 0.632456 mm
theta    = 0.006 statt 0.003
```

Im vollständigen 2048-Draw-Lauf erzeugte reine Wellenlängenunsicherheit statt eines invarianten Radius von 1,00499 mm ein falsches 95-%-Band von 0,73257 bis 1,62551 mm. Reine z-Origin-Unsicherheit verbreiterte einen invarianten Radius 0,22361 mm auf 0,18258 bis 0,26736 mm.

### H-02 – axialer Faktor 1000

Minimales Metadatenbeispiel:

```text
PhysicalSizeX="0.00345" PhysicalSizeXUnit="mm"
Plane PositionZ="1000"                # PositionZUnit fehlt
```

Erwartet nach dem eigenen Default des Konverters: `zMm = 1`.

Tatsächlich durch `plane.positionZUnit ?? pixels.physicalSizeXUnit`: `zMm = 1000`.

### H-03 – gedrehte Ellipse wird nicht als abgeschnitten erkannt

Für

\[
C=\begin{pmatrix}1&0{,}9\\0{,}9&1\end{pmatrix}\ \mathrm{mm}^2
\]

meldet die Quelle \(w_x=w_y=2\) mm. Der tatsächliche Hauptachsenradius ist aber

\[
w_\max=2\sqrt{1{,}9}=2{,}75681\ \mathrm{mm}.
\]

Bei einer Blende von 2,5 mm:

```text
Code:       marginModel = 2.5 / 2 = 1.25       → risk
Tatsächlich:             2.5 / 2.75681 = 0.90685 → clipped
```

### H-04 – Hintergrundebene im Ring-Nullmodell

Mit \(N_R=168060\), \(n_\mathrm{bg}=14884\), \(\sigma_B=12{,}5\):

\[
\sigma_\mathrm{Pixel}=12{,}5\sqrt{168060}=5124,
\]

\[
\sigma_\mathrm{Ebene}=N_R\frac{12{,}5}{\sqrt{14884}}=17219,
\]

\[
\sigma_\mathrm{gesamt}=17966,
\]

also das 3,51-Fache des heutigen Ring-Nulls. Bei vierfacher Stützfläche sinkt der Faktor auf 1,94.

Überlappen Ring und Referenz, lautet die Varianz bereits im einfachen Offsetfall

\[
\sigma_B^2\left[N_R+\frac{N_R^2}{n_\mathrm{bg}}
-\frac{2N_Rn_\mathrm{overlap}}{n_\mathrm{bg}}\right].
\]

Der unabhängige Zusatzdraw lässt den letzten Term weg; bei vollständiger Ecküberlappung ist die Streuung rund 9,3 % zu groß.

### M-01 – zweiter Beitrag der 5/24

Für den Kontrollfall \(A=3000\), \(\sigma=26\) px, ROI-Seite 209 px, Außenfenster 251 px:

\[
f_\mathrm{Ring}
=\operatorname{erf}(4{,}8/\sqrt2)^2-\operatorname{erf}(4/\sqrt2)^2
=1{,}2356\cdot10^{-4}.
\]

Bei Gesamtleistung \(2\pi A\sigma^2=12\,742\,300\) Counts liegen damit etwa 1450–1575 echte Counts im Nah-Ring. Die gemessenen Nullschwellen lagen bei 1926–2483 Counts; normale Rauschschwankungen reichen daher für die beobachteten fünf Treffer.

### M-02 – negative Wellenlänge wird zum M²-Randfall

Kalibrierung `wavelength:{kind:"normal",sigma:10}`, nominal 1 µm, Seed 2, ein Draw:

```text
gezogene Wellenlänge = −2.568333 µm
erwartet: validCount = 0
tatsächlich: validCount = 1, boundaryCountX = 1, m2x = 1
```

### M-03 – verlorene Rauschskalenkorrektur

```powershell
node -e "import('./packages/image/src/background.ts').then(({applyBackground,estimateBackgroundNoise})=>{const p=[10,13,9,14,8,12,11,16,7],r=[{x0:0,y0:0,width:3,height:3}],b=applyBackground({pixels:p,width:3,height:3,dtype:'float32'},{method:'robust-plane',rects:r}),n=estimateBackgroundNoise({pixels:b.corrected,width:3,height:3,dtype:'float32'},r);console.log({correct:b.noise.sigmaCounts,caustic:n.sigmaCounts,ratio:b.noise.sigmaCounts/n.sigmaCounts})})"
```

Tatsächlich:

```text
korrekt  = 5.054318
Kaustik  = 3.706500
Faktor   = 1.363636
```

### M-04 – Nominal-OLS, Ensemble-WLS

Sechs Gruppen bei \(z=[-180,-120,-60,60,120,180]\) mm, je fünf Frames, stark unterschiedliche Varianzen:

```powershell
node -e "import('./packages/caustic/src/scaling.ts').then(({fitQuadratic})=>{const z=[-180,-120,-60,60,120,180],L=.001064,w=.2,m=1.3,a=(m*L/(Math.PI*w))**2,e=[.03,-.005,.003,-.003,.005,-.005],v=[1e-10,1e-5,1e-5,1e-5,1e-5,1e-5],s=z.map((q,i)=>w*w+a*q*q+e[i]),f=W=>{const r=fitQuadratic(z,s,W),q=Math.sqrt(r.c-r.b*r.b/(4*r.a));return {w0:q,m2:Math.PI*q*Math.sqrt(r.a)/L}};console.log({OLS:f(null),WLS:f(v.map(x=>1/x))})})"
```

```text
Nominaler Fallback OLS: w0=0.1905003, M²=1.2957592
Ensemble mit requested WLS: w0=0.1858413, M²=1.2889995
```

### M-05 – Reihenfolge ändert den Digest

Fünf identische Gruppenobjekte mit \(z=[-180,-90,0,90,180]\), gleicher Seed 123:

```text
campaignFingerprint vorwärts = 7b2486…9105
campaignFingerprint rückwärts = 7b2486…9105

ensembleDigest vorwärts = b6bd71…6300
ensembleDigest rückwärts = 060fcf…c69f
```

Damit ist der Lauf für eine feste Arrayreihenfolge reproduzierbar, aber nicht für die kanonisch gleiche Kampagne.

## 4. Urteil zu I-61

- Diagnose „Schätzfehler der Hintergrundebene“: **Ja**, für den Hintergrund-/Fernringanteil quantitativ überzeugend.
- Vorgeschlagene Parameterkovarianz im Ring-Nullmodell: **Ja, richtige Richtung.**
- Als vollständige Behebung: **Nein.**

Es fehlen drei Dinge:

1. Die Hintergrundunsicherheit muss auch in Breitenstreuung, Kovarianzbias, Konvergenz und X/Y-Korrelation eingehen.
2. Bei Überlappung von Referenzpixeln und Ring darf Ebenenfehler nicht unabhängig vom Ringrauschen gezogen werden. Statistisch sauber ist ein gemeinsamer Rauschframe mit erneutem Ebenenfit oder eine gemeinsame analytische Kovarianz.
3. Die 5/24 ohne Hintergrundkorrektur entstehen durch echte Gauß-Flügel im Nah-Ring, nicht durch die Ebene. Das heutige Nullmodell testet fälschlich gegen „kein Signal“.

Meine Empfehlung:

- Ring B: absolute Ringsumme beibehalten, aber mit vollständigem Hintergrundmodell-Null.
- Ring A: auf die Auswirkung auf die Zweite-Momente-Breite bzw. die bereits vorhandene Konvergenzprüfung umstellen.
- Median-Zentrierung weiterhin verwerfen.
- Das Konvergenz-Nullmodell nicht mit einem zusätzlichen \(\sqrt2\) aufblasen.

## M²-Randurteil

Das Band `[1−1e−9,1)` ist als reine Gleitkomma-Toleranz vertretbar, nicht als Unsicherheitsmodell. Im Ensemble wird es nicht erneut angewendet: dort wird jeder Draw mit M²<1 einmal auf 1 projiziert und einmal gezählt.

- Kein doppeltes Zählen: Boundary-Flags sind Metadaten derselben Tupel.
- Der Median bleibt unverändert, solange weniger als die Hälfte der ungeklemmten Draws unter 1 läge.
- Ab mindestens ungefähr 50 % entsteht ein Median exakt bei 1.
- Problematisch ist der harte Nominalblock unterhalb `1−1e−9`: Er entscheidet vor der Unsicherheitsauswertung. Noch klarer falsch ist M-02, wo eine negative Wellenlänge als M²-Randfall durchrutscht.

## 5. Was sauber ist

- \(s=4C=w^2\), D4σ \(=2w=4\sqrt C\) und die Quellübergabe sind faktorrichtig.
- \(z_0=-b/(2a)\), \(w_0^2=c-b^2/(4a)\), \(\theta=\sqrt a\) und \(M^2=\pi w_0\theta/\lambda\) sind korrekt.
- `sigmaAtRef = [s/4, a/4, s′/8]` ist die richtige optische 2×2-Matrix je Achse.
- Inverse-Varianz-Gewichtung ist bedingt auf korrekte Gruppenvarianzen richtig; Wiederholungen werden vorher gruppiert.
- Ungleichmäßige z-Abstände benötigen keine geometrischen Quadraturgewichte; einseitige Abdeckung wird korrekt auf `review` begrenzt.
- Radius/D4σ/rms und die Gauß-FWHM-Faktoren enthalten keinen verirrten Faktor 2 oder √2.
- Achsentausch, Vorzeichenwechsel, anisotrope Pixelmaße und µm→mm-Abbildung sind im eigentlichen Momentenpfad korrekt.
- Die ABCD-/q-Propagation mit M² und lokaler Brechzahl ist für entkoppelte Achsen mathematisch sauber.
- PRNG, Box-Muller-Reihenfolge, SHA-256 und Tupelbyte-Reihenfolge sind bei fester Eingabereihenfolge deterministisch.

## 6. Nicht vollständig geprüft

Die externe Demo-TIFF außerhalb des Workspace konnte ich nicht selbst erneut auswerten; den 24-Bilder-Befund habe ich deshalb durch die vorhandenen Repros und unabhängige Zahlenrechnung geprüft. Die komplette Testsuite wurde nicht erneut gestartet; die unabhängige Spur führte die relevanten Kaustik-, Optik-, Momentquellen-, PRNG-, Hash- und JSON-Tests grün aus.

Branch und Arbeitsbaum blieben unverändert: `pack1`, keine Änderungen in `packages/*`; die bereits vorhandenen unversionierten Dateien waren vor und nach der Prüfung identisch. Kein Commit, kein Server.



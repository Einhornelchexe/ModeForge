import type { Lang } from './i18n.ts';

type Section = { id: string; title: string; body: string };
type SectionContent = { title: string; body: string };
type GuidePart = { id: string; title: string; sectionIds: string[] };
type GuideStrings = { kicker: string; title: string; sub: string; parts: GuidePart[]; sections: SectionContent[] };

const de: GuideStrings = {
  kicker: 'ANLEITUNG',
  parts: [
    { id: 'getting-started', title: 'Erste Schritte', sectionIds: ['in-60-seconds'] },
    { id: 'designing', title: 'Strahlengang entwerfen', sectionIds: ['beamline', 'optimizer', 'import', 'field-mode'] },
    { id: 'measuring', title: 'Strahlen messen', sectionIds: ['beam-fit', 'analyzer', 'caustic', 'back-calculation'] },
    { id: 'reference', title: 'Grundlagen', sectionIds: ['limits', 'project-files'] },
  ],
  title: 'ModeForge benutzen',
  sub: 'Die Werkzeuge in Kurzform — und die ehrlichen Grenzen. Für die Theorie und alle Konventionen siehe docs/theory im Repository.',
  sections: [
    { title: 'In 60 Sekunden', body: `<p>Links eine <strong>Vorlage</strong> wählen (z.&nbsp;B. Dicklinsen-Fokus), dann Strahl- und Bauteilwerte ändern — jede Eingabe rechnet sofort neu. Der Plot zeigt die 1/e²-Envelope über z, rechts stehen Ausgangs-Taille, Puls-Kennzahlen und pro Bauteil die <strong>Apertur-Reserve</strong>. Gelbe/rote Hinweise unten sind keine Deko: ModeForge meldet ehrlich, wenn etwas klemmt oder eine Näherung ihre Grenze erreicht.</p>` },
    { title: 'Strahlengang (Fast Mode)', body: `<p><strong>Quelle:</strong> Gauß (w0, z0, M²), elliptisch/astigmatisch (x/y getrennt) oder Momenten-Strahl (D4σ + M²). Der Moden-Helfer rechnet HG/LG-Ordnungen in ein Envelope-M² um („Als Strahl-M² übernehmen“).
      <strong>Puls:</strong> Energie oder P̄+Rate plus FWHM-Dauer und Form — rechts erscheinen Spitzenleistung, Fluenz und Intensität an der Austrittsebene.
      <strong>Bauteile:</strong> über die +-Buttons anfügen, per Klick auswählen und editieren, mit ←/→ verschieben. Position z verschiebt die vorgelagerte Freistrecke. Die Rechnung ist paraxiale ABCD-Matrixoptik — exakt im Rahmen dieser Näherung, ohne Aberrationen.</p>` },
    { title: 'Optimierer', body: `<p>Zweilinsen-Gittersuche: Linsenkandidaten (f, Apertur) und Positionsraster definieren, Ziel setzen (Radius an Ebene z oder Ziel-Taille), Randbedingungen wie Mindestabstand und Apertur-Reserve wählen. Die Trefferliste zeigt Abweichung und optional die <strong>Sensitivität</strong> gegen Positions-/Brennweiten-/M²-Fehler — „In Strahlengang übernehmen“ baut die Lösung direkt ein.</p>` },
    { title: 'Import (ZMX & AGF)', body: `<p>Zemax-Sequenzdateien per <strong>DATEI LADEN</strong>, Drag&nbsp;&amp;&nbsp;Drop oder Einfügen laden (UTF-16-Exporte werden erkannt), λ für die Brechzahl setzen, parsen. Objekt-/Bildebenen echter Exporte werden automatisch abgetrennt. Einfache Singlets landen als Dicklinse, komplexere Systeme (Kittglieder, Mehrlinser) als <strong>Flächenstapel</strong> im Strahlengang — inklusive Glas-Glas-Kittflächen.
      <strong>Warum blockiert mein Import?</strong> Unbekannte Gläser (erst AGF-Katalog laden und „übernehmen“), Asphären/Spiegel/Tilts (CONI, XDAT, GLAS MIRROR …), unbekannte Einheiten oder Brechzahlen außerhalb des Sellmeier-Gültigkeitsbereichs. Das ist Absicht: lieber ein ehrliches Nein als eine falsche Linse.</p>` },
    { title: 'Strahl-Fit (M²)', body: `<p>Kaustik-Messungen als CSV einfügen: eine Zeile pro Messpunkt <code>z_mm, breite</code>, Breitenbasis oben wählen (1/e²-Radius, FWHM-/D4σ-Durchmesser, rms). Der Least-Squares-Fit liefert w0, z0, M² und Residuen; „Als Strahl übernehmen“ macht den Fit zur Projektquelle.</p>` },
    { title: 'Feld-Modus (Beugung)', body: `<p>Propagiert das skalare Feld durch den echten Strahlengang und liest es an einer frei wählbaren <strong>Auswerte-Ebene</strong> aus. Gitter N und dx bestimmen Auflösung und Ausdehnung — <strong>AUTO dx</strong> ist der richtige Start.
      <strong>Feld-Quelle:</strong> Gauß oder echte HG/LG-Moden (m,n bzw. p,l) — die Taille gilt als gemessene Second-Moment-Taille; fürs konsistente Kreuzchecken das Strahl-M² passend setzen (Hinweis erscheint).
      <strong>Flächen-Phase:</strong> „Ideal“ = paraxiale Phasenmaske; „Echte Flächen (TEA)“ prägt die exakte sphärische Flächenphase auf — sag-getriebene sphärische Aberration wird sichtbar.
      <strong>Ergebnisse lesen:</strong> Der Kreuzcheck vergleicht das Feld mit der paraxialen Envelope. Blau = Abweichung durch Beugung erwartbar (harte Blende). Gelb „SAMPLING-GRENZE“ = das Gitter kann das Ergebnis nicht auflösen (z.&nbsp;B. Fokus kleiner als eine Gitterzelle) — dann ist die Abweichung ein Gitter-Artefakt, keine Physik. Die Warnung nennt das nötige N.</p>` },
    { title: 'Bildanalyse', body: `<p><strong>Datei laden:</strong> im Reiter <strong>Bildanalyse</strong> (Pill: IMG) eine .tif/.tiff/.png-Datei ablegen oder auswählen (bis 128&nbsp;MB, dekodierte Bilder bis 4096&nbsp;×&nbsp;4096&nbsp;px). Mehrseitige TIFFs und mehrkanalige PNGs blenden Seiten-/Kanalwahl ein; die Pixelteilung (µm/px, x und y) setzen, um neben den Pixelbreiten auch physische Breiten zu sehen.
      <strong>Hintergrund:</strong> aktuell stehen „Keiner“ und ein manueller Offset (in Zählwerten) zur Wahl; unabhängig davon schätzt der Analyzer eine Rauschskala sigma_B — aus etwaigen Hintergrund-Referenzrechtecken, sonst aus einem schmalen Randrahmen um die ROI. Negative Werte nach der Korrektur werden nie abgeschnitten — eine systematische negative Schieflage ist genau das, was die Warnungen unten prüfen.
      <strong>ROI:</strong> Gesamtes Bild, ein auf dem Bild gezogenes Rechteck (innen verschieben, am Rand oder an einer Ecke die Größe ändern), getippte Pixelkoordinaten (x0, y0, Breite, Höhe) oder der gestrichelte ROI-Vorschlag mit „Vorschlag übernehmen“. Was beim Klick auf „Analyse starten“ eingestellt ist, wird zur bestätigten ROI — dem festen Bereich, auf dem alle Freigabe-Kriterien und beide Momenten-Stufen für diesen Lauf rechnen.
      <strong>Vorschau lesen:</strong> ein kompakter Spot wird mit etwa dem Dreifachen des D4sigma-Durchmessers ausgeschnitten; die Umschaltung „gesamtes Bild“ zeigt den ganzen Sensor, damit das blaue ROI-Rechteck sichtbar ist. Die durchgezogene grüne Linie ist die freigegebene D4sigma-Ellipse; die gestrichelte orange Linie ist die Fit-Breiten-Ellipse — nie die ROI. Eine 4sigma-Ellipse umschließt etwa 86 Prozent der Leistung eines Gauß-Strahls, daher bleiben unter der Kontrastspreizung schwächere Flügel außerhalb sichtbar.
      <strong>Drei Zahlen, mit Absicht:</strong> die Hauptkachel zeigt <strong>D4σ (Ellipse)</strong> — einen Durchmesser, gemessen innerhalb einer an den Strahl angepassten Blende; das ist die vertrauenswürdigste freigegebene Zahl des Analyzers. Daneben steht <strong>Fit-Breite 4sigma</strong>, die Breite, die das Gauß-Modell selbst vorhersagt — bei sauberen Strahlen schärfer, aber eine Modellzahl, keine Messung. Das Momente/Profile-Panel zeigt zusätzlich die rohen ROI-Momente — nützlich zum Nachsehen, aber nie als Hauptwert freigegeben.
      <strong>Unterdrückt?</strong> Wenn D4σ (Ellipse) nicht vertrauenswürdig ist, zeigt die Kachel statt einer Zahl einen Grund: <code>fit_not_converged</code> (die Modellanpassung ist nicht konvergiert), <code>nonpositive_amplitude</code> (der Fit fand keinen echten Peak), <code>residual_high</code> (der Fit passt gemessen am Rauschen nicht gut genug zu den Daten), <code>aperture_clipped</code> (die Prüfblende würde über die ROI hinausreichen), <code>alpha_inconsistent</code> (die Form ist nicht konsistent genug mit einem sauberen Gauß-Kern — Flügel, ein zweiter Lappen, ein flaches Plateau), <code>multi_peak</code> (mehr als ein signifikanter Peak wurde gefunden). Keiner dieser Gründe ist ein Fehlerbericht — der Analyzer verweigert hier bewusst eine Zahl, der er nicht traut.
      <strong>Warnungen, die sich zu lesen lohnen:</strong> <em>negative power</em> markiert eine Hintergrundkorrektur, die zu wenig (oder ungewöhnlich viel) negatives Signal für einen sauberen nullmittigen Hintergrund übrig lässt; <em>ROI sensitive</em> heißt, die freigegebene Breite reagiert stärker als erwartet auf kleine ROI-Verschiebungen; <em>residual high</em> und <em>multi peak</em> erklären, warum eine Freigabe unterdrückt wurde; <em>pedestal hint</em> warnt vor einem flachen Rest-Offset, der die Breite nach oben verzerrt; <em>width scatter</em> beziffert, wie stark die freigegebene Breite unter dem Rauschen dieses einen Bildes streut, und warnt oberhalb von 5 Prozent; <em>absorbed power</em> markiert einen schwachen, breiten Flügel jenseits der Apertur, der sonst spurlos im Hintergrund-Fit verschwindet — bei sehr niedrigem Signal-Rausch-Verhältnis kann ein schwacher Flügel diese Prüfung dennoch unbemerkt passieren; <em>clipping suspect</em> markiert ein Plateau von Pixeln unterhalb der Sättigungsgrenze des Dateiformats, ein möglicher Hinweis auf Sensor-Clipping; Hot-Pixel-, Sättigungs- und Float-Sonderwert-Warnungen beschreiben die Rohdatei selbst, bevor überhaupt etwas von alldem oben läuft. Jede Zahl hier stammt aus dem dokumentierten ModeForge-Auswerteweg (siehe docs/theory im Repository).</p>` },
    { title: 'Kaustik (Messquelle)', body: `<p>Der Reiter Kaustik wertet eine Kampagne mit Kamerabildern an mehreren z-Positionen aus. Jede Ebene wird zu einer Second-Moment-Beobachtung, Wiederholungen werden zusammengefasst und ein Fit liefert w0, z0 und M² je Achse. Das Ergebnis kann als Messquelle in den Strahlengang übernommen werden.</p>
      <h4>Der Ablauf in fünf Schritten</h4>
      <ol>
        <li><strong>Kampagnendateien wählen:</strong> „Kampagnendateien wählen“ öffnet ein mehrseitiges TIFF mit z-Serie oder mehrere Einzelbilder. Es gibt eine Tabellenzeile pro Frame. Bei einer Nachfrage die OME-Zuordnung zwischen Metadaten und Dateien bestätigen. Aus dem nominellen Ebenenabstand in einer Datei abgeleitete z-Werte sind Vorschläge, keine Messungen: prüfen und vor der Beobachtung bestätigen.</li>
        <li><strong>Kameraangaben bestätigen:</strong> Vor der Beobachtung die vier Aussagen in „Kamera &amp; Aufnahme“ prüfen und bestätigen. Der folgende Abschnitt erklärt, was jede Aussage bestätigt.</li>
        <li><strong>Frames beobachten:</strong> „Frames beobachten“ wertet jeden eingeschlossenen Frame aus: Hintergrund, ROI, zweite Momente und Ebenenstatus. Der Fortschrittsbalken zählt Frames und schätzt die verbleibende Zeit. Bei einem Abbruch bleiben bereits beobachtete Frames erhalten; die übrigen brauchen einen weiteren Lauf.</li>
        <li><strong>Kampagne fitten:</strong> „Kampagne fitten“ gruppiert beobachtete Frames anhand der Gruppen-ID zu Ebenen und fittet w(z) für beide Achsen mit einem Unsicherheits-Ensemble. Jede eingeschlossene Zeile braucht ein endliches z und eine Gruppe. Die Fit-Ansicht zeigt Ebenen mit Fehlerbalken, die Fit-Kurve und 68 % / 95 % Bänder; bei gesperrter Achse bleiben nur die Punkte sichtbar.</li>
        <li><strong>Als Messquelle übernehmen:</strong> „Als Messquelle übernehmen“ ist möglich, wenn beide Achsen bereit und die Unsicherheit vollständig ist. Bei „prüfen“ ist zusätzlich die Bestätigungs-Checkbox erforderlich; bei „gesperrt“ bleibt die Übernahme gesperrt. Danach wird das Ensemble durch den Strahlengang propagiert. Die Aperturtabelle zeigt je Ebene die Aperturreserve und das Clipping-Risiko.</li>
      </ol>
      <h4>Einzelbilder importieren und Dateien benennen</h4>
      <ul>
        <li>Alle Kampagnendateien in einem Durchgang wählen oder ablegen. Trägt jeder Name ein lesbares z, wird aufsteigend nach z sortiert; gleiche z folgen in natürlicher Namensordnung. Fehlt mindestens ein lesbares z, werden alle Dateien natürlich nach Namen sortiert, sodass img2 vor img10 steht. Spätere Durchgänge werden angehängt.</li>
        <li>Eine z-Marke mit Zahl wird erkannt: <code>z-12.5mm</code>, <code>z+3.0mm</code>, <code>z=3</code> oder <code>z_012p5</code> (p steht für den Dezimalpunkt). Die Einheit ist mm, außer cm, um oder µm steht dabei. Ohne Marke wird nur eine Zahl mit ausdrücklicher Einheit gelesen, etwa <code>-3.0mm</code> oder <code>250um</code>.</li>
        <li>Nicht gelesen werden Bildnummern wie img_0012, Datumsangaben, Zahlen mit anderen Einheiten wie 10m, Werte außerhalb ±10.000 mm und Namen mit zwei verschiedenen Werten. Empfohlen sind z-Marke und nummerierte Wiederholungen, zum Beispiel <code>beam_z-12.5mm_rep01.tif</code> und <code>beam_z-12.5mm_rep02.tif</code>.</li>
        <li>Ein erkanntes z erscheint grau mit der Marke „aus dem Dateinamen, bitte prüfen“. Dateinamen sind keine Messung: Werte prüfen und „z aus Dateinamen übernehmen“ bestätigen. Mit unbestätigtem Vorschlag wird nichts beobachtet. Mehrseitige Dateien ohne OME-Metadaten erhalten keinen Vorschlag.</li>
        <li>Ohne z im Namen „z-Folge füllen“ verwenden: „Start-z (mm)“, „Schritt (mm)“ und „Aufnahmen je Ebene“ ausfüllen und „z der eingeschlossenen Zeilen füllen“ wählen. Start −2 mm, Schritt 2 mm und 3 Aufnahmen je Ebene ergeben −2, −2, −2, 0, 0, 0, 2, 2, 2, … Vorhandene z-Werte der eingeschlossenen Zeilen werden überschrieben; jede Zeile bleibt danach bearbeitbar. Gefüllt wird in der Reihenfolge, in der die Dateien geladen wurden; von Hand gesetzte Gruppen-IDs bleiben erhalten. Bei ungleichmäßiger Aufteilung hat die letzte Ebene weniger Aufnahmen, worauf ein Hinweis aufmerksam macht.</li>
        <li>Frames mit gleichem z bilden eine Ebene; ihre Wiederholungen werden zusammengefasst.</li>
      </ul>
      <h4>Was die „Kamera &amp; Aufnahme“-Checkboxen bestätigen</h4>
      <ul>
        <li>„Bildachsen entsprechen den Laborachsen (kein Tausch, keine Spiegelung)“ bestätigt die Identitätsabbildung. Tausch oder Spiegelung würden die Fit-Achsen falschen Laborrichtungen zuordnen. Die Aussage gehört zu jeder Beobachtung; bei Änderung werden beobachtete Frames verworfen.</li>
        <li>„Die Bilder sind Rohdaten ohne Anzeigekurve“ bestätigt, dass Pixelwerte proportional zur Lichtmenge sind. Gamma oder eine andere Anzeigekurve würde die Strahlbreite verzerren. Bei Änderung werden beobachtete Frames verworfen.</li>
        <li>„Der Sensor arbeitet linear und ist nirgends gesättigt“ bestätigt Linearität ohne Sättigung; andernfalls ist die berechnete Breite nicht gültig. Ohne Bestätigung bleiben alle Ebenen auf „prüfen“. Bei Änderung werden beobachtete Frames verworfen.</li>
        <li>„Pixel-Empfindlichkeit über den Sensor“ wird als „nicht geprüft“, „geprüft, Abweichung vernachlässigbar“ oder „Korrektur der Pixel-Empfindlichkeit ist in den Dateien schon enthalten“ angegeben. Ungleichmäßige Empfindlichkeit, etwa Vignettierung oder Staub, verschiebt Schwerpunkt und Breite. „nicht geprüft“ lässt jede Ebene auf „prüfen“; Änderungen verwerfen beobachtete Frames.</li>
        <li>Ohne diese vier Aussagen kann die Software nicht sicherstellen, dass Pixelwerte proportional zur Intensität sind; das Ergebnis bleibt auf „prüfen“. „Typische Messkamera übernehmen“ setzt Rohdaten, linearen Sensor und vernachlässigbare Empfindlichkeitsabweichung. Die Bildachsen werden damit nicht gesetzt. Diese Vorgabe ist nicht für Webcams oder JPEG mit automatischem Gamma oder starker unkorrigierter Vignettierung gedacht.</li>
      </ul>
      <h4>Status lesen: bereit, prüfen, gesperrt</h4>
      <ul>
        <li>„nutzbar“ / „bereit“ wird weiterverwendet. „prüfen“ ist nutzbar, aber markiert. „gesperrt“ wird ausgeschlossen.</li>
        <li>Die Gründe erscheinen beim Zeigen auf das Statusfeld oder wenn es den Fokus hat. Die Gründeübersicht springt bei Bedienerangaben zum passenden Steuerelement.</li>
        <li>„Override…“ hebt eine gesperrte Ebene mit schriftlicher Begründung auf „prüfen“. Die Begründung wird mit der Ebene gespeichert; Messdaten und Prüfsumme bleiben unverändert.</li>
        <li>Die Bestätigungs-Checkbox für „prüfen“ hält fest, dass die aufgeführten Gründe gelesen und akzeptiert wurden, und ermöglicht die Übernahme. Ein gesperrtes Ergebnis bleibt gesperrt.</li>
      </ul>
      <h4>Mindestmengen</h4>
      <ul><li>Für einen Fit sind mindestens 5 Ebenen nötig.</li><li>Der Status „bereit“ erfordert mindestens 10 Ebenen.</li><li>Der Kopplungstest braucht mindestens 6 Ebenen mit jeweils 6 Wiederholungen.</li><li>Für die Rückrechnung sind mindestens sechs unterschiedliche nutzbare Wiederholungen je Ebene nötig.</li></ul>
      <h4>Was Änderungen verwerfen</h4>
      <ul>
        <li>Eine Änderung von Pixelmaßstab, Bildachsen, Kameraangaben, Hintergrundmethode, Seite oder z verwirft alle beobachteten Frames; danach erneut beobachten.</li>
        <li>Eine Änderung von Wellenlänge oder z-Referenz verwirft die Fit-Produkte einschließlich Ensemble und propagierter Hülle; beobachtete Frames bleiben gültig. Ist die z-Referenz leer, wird die letzte Messebene verwendet.</li>
        <li>Eine Änderung der Gruppen-ID verwirft nur die Fit-Produkte. Eine leere Gruppen-ID wird aus z abgeleitet. Eine andere Seite einer mehrseitigen Datei weist die Zeile einem anderen Frame zu und verwirft die Beobachtungen.</li>
        <li>Eine Änderung der Leistung verwirft nichts; sie geht weder in den Fit noch in die Prüfsumme ein.</li>
      </ul>
      <h4>Bundle</h4>
      <p>„Bundle exportieren“ und „Bundle importieren“ sichern beziehungsweise laden Beobachtungen, Gruppen, Fit, Ensemble und Kampagnentabelle in einem reproduzierbaren Archiv ohne Pixeldaten. Zwei Exporte desselben Zustands sind byte-identisch. Nach dem Import sind Zeilen als nicht geladen markiert; vor der nächsten Beobachtung die Quelldateien erneut wählen. Erneutes Öffnen einer Datei ersetzt deren frühere Zeilen; Pixel bleiben im Browser.</p>
      <p>Weitere Hinweise stehen in <code>docs/guide/caustic.md</code> und <code>docs/theory/caustic.md</code>.</p>` },
    { title: 'Rückrechnung durch eine Messstrecke', body: `<p>Wird der Strahl hinter einer Messoptik gemessen, die danach wieder entfernt wird, rechnet diese Karte von der Messebene zurück zur Quelle vor der Optik.</p>
      <h4>Aufbau wählen</h4>
      <p>„Aufbau“ bietet „Direkt gemessen“ oder „Messstrecke (Rückrechnung auf die Quelle)“. Direkt gemessen verwendet die Kaustik an der Kamera als Quelle. Die Messstrecke rechnet durch die angegebene Messoptik zurück und verlangt dazu Annahmen.</p>
      <h4>Messstrecke beschreiben</h4>
      <ul>
        <li>„Dünne Linse“ benötigt Brennweite und freie Öffnung; „Optik-Datei (ZMX)“ übernimmt die Flächen aus einer Datei.</li>
        <li>„Brennweite f“ geht direkt in die Rückrechnung ein; ihre Unsicherheit gehört zu den Geometriefehlern.</li>
        <li>„Freie Öffnung (Radius)“ wird mit dem Strahlradius an der Linse verglichen.</li>
        <li>„Abstand Quelle–Optik L“ ist der Abstand von der Quelle zum Optik-Eintritt. Zusammen mit der Eintrittsposition legt er fest, wo die Quelle vor der Optik liegt.</li>
        <li>„Bildseitige Eintrittsposition“ verwendet dieselbe z-Skala wie die Kampagnentabelle.</li>
        <li>Für jeden Wert „Unsicherheit“ festlegen: „Fest (keine Unsicherheit)“ setzt keinen Fehler an; „Normal (σ)“, „Rechteck (Halbbreite)“ und „Dreieck (Halbbreite)“ beschreiben Unsicherheitsverteilungen. „Unbekannt“ kennzeichnet eine nicht quantifizierte Quelle und hält die Übernahme auf „prüfen“ oder „gesperrt“.</li>
      </ul>
      <h4>Annahmen erklären: drei Bestätigungen</h4>
      <ol>
        <li>„Ich erkläre das Quellenmodell entlang der Laborachsen für entkoppelt.“ bestätigt, dass es keine x–y-Kopplung, Verdrehung oder astigmatische Rotation gibt. Ohne diese Achsenannahme ist keine Übernahme möglich. Ein deutlich signifikanter Kreuzterm in den Daten sperrt dennoch die Übernahme; andernfalls bleibt das Ergebnis wegen der Annahme auf „prüfen“.</li>
        <li>Bei „Zusätzliche Geometriefehler“ bedeutet „untereinander unabhängig“, dass die Fehler getrennt gezogen werden und diese Sperre entfällt; für die Übernahme ist zusätzlich die dritte Bestätigung nötig. „Abhängigkeit nicht festgelegt“ erlaubt nur einen Diagnose-Lauf und hält die Übernahme gesperrt.</li>
        <li>„Ich bestätige die Unabhängigkeit der zusätzlichen Geometriefehler vom Messfehler. Die gemeinsame z-Kalibrierung bleibt gekoppelt.“ bestätigt, dass die Fehler des Optikaufbaus und die der Kamerakampagne keine gemeinsame Ursache haben; eine gemeinsame Ursache wäre etwa dasselbe Lineal für beide. Ohne Bestätigung bleibt die Übernahme gesperrt; die gemeinsame z-Kalibrierung wird immer als gekoppelt behandelt.</li>
      </ol>
      <h4>Ergebnis lesen und freigeben</h4>
      <ul>
        <li>„Am Messort“ zeigt den Strahl an der Messebene; „An der Quelle (zurückgerechnet)“ zeigt das Ergebnis vor der Messoptik.</li>
        <li>Bei „prüfen“ hält „Ich bestätige die angezeigten Annahmen und Grenzen für diese Quellenübernahme.“ fest, dass Annahmen und Grenzen gelesen und akzeptiert wurden. Das ermöglicht die Übernahme, gibt aber ein gesperrtes Ergebnis nicht frei.</li>
        <li>Eine „Unbekannt“-Unsicherheit kann das Ergebnis auf „prüfen“ oder „gesperrt“ halten. Die Diagnose zeigt die Gründe; unzureichende Wiederholungen erlauben keine verlässliche Streuungsschätzung.</li>
      </ul>
      <h4>Übernehmen</h4>
      <ul>
        <li>„Rückgerechnete Quelle übernehmen“ übernimmt die Quelle vor der Messoptik. „An der Messebene übernehmen“ verwendet den an der Kamera gemessenen Strahl direkt und rechnet nicht zurück.</li>
        <li>Die übernommene Quelle bleibt nach Bundle-Export und erneutem Import erhalten.</li>
        <li>„Erklärungen neu festlegen“ entsperrt die archivierten Erklärungen. Das frühere Ergebnis ändert sich nicht; neue Erklärungen führen zu einem neuen Lauf.</li>
      </ul>
      <h4>Was die Übernahme sperrt</h4>
      <ul>
        <li>Zu wenige Wiederholungen: „Es gibt zu wenige Wiederholaufnahmen, um das Quellenmodell zu prüfen.“ Für diese Rückrechnung sind mindestens sechs unterschiedliche nutzbare Wiederholungen je Ebene nötig.</li>
        <li>Ein nicht belegtes Quellenmodell oder fehlende Achsenannahme verhindert die Übernahme.</li>
        <li>Ein deutlich signifikanter Kreuzterm sperrt die Übernahme auch bei bestätigter Achsenannahme.</li>
        <li>„Abhängigkeit nicht festgelegt“ erlaubt nur den Diagnose-Lauf. Eine nicht bestätigte Unabhängigkeit von Messfehlern sperrt ebenfalls.</li>
        <li>Eine Unsicherheit mit Auswahl „Unbekannt“ lässt das Ergebnis auf „prüfen“ oder „gesperrt“; eine gesperrte Achse oder ein gesperrtes Ensemble verhindert die Übernahme.</li>
      </ul>
      <h4>Kopplungstest</h4>
      <p>Das Kopplungs-Gate prüft gemeinsam die Kreuzmomente aller Ebenen mit einem exakten Vorzeichenwechseltest und benötigt mindestens sechs Ebenen sowie sechs Wiederholungen je Ebene. Ein kompatibles Ergebnis beweist keine Entkopplung; für die Übernahme muss das entkoppelte Quellenmodell ausdrücklich erklärt werden. Bei gelieferten Produkten mit Jitter lautet das Ergebnis „unbestimmt“, weil dieser Pfad noch nicht kalibriert ist.</p>` },
    { title: 'Grenzen — ehrlich', body: `<ul>
        <li><strong>Paraxial:</strong> Fast Mode ist ABCD-Optik — keine Aberrationen, keine großen Winkel (hohe NA ≫ 0,1–0,2 liegt außerhalb des Gültigkeitsbereichs).</li>
        <li><strong>TEA:</strong> „Echte Flächen“ ist eine Thin-Element-Näherung: Sag-Aberration ja, Einfallswinkel-Aberrationen nein.</li>
        <li><strong>Eine Wellenlänge pro Rechnung:</strong> Dispersion nur über n(λ); Chromatik durch λ-Wechsel vergleichen.</li>
        <li><strong>Gitter:</strong> Der Feld-Modus kann nur darstellen, was N·dx fasst und dx auflöst — die Sampling-Warnungen ernst nehmen.</li>
        <li><strong>Nicht unterstützt:</strong> Asphären, Spiegel/Faltungen, Tilts/Dezentrierungen, Vektorfelder/Polarisation.</li>
        <li><strong>Kein Laserschutz-Nachweis:</strong> Ergebnisse sind Näherungen für Design und Lehre, keine sicherheitstechnische Bewertung.</li>
        <li><strong>Analyzer-Rauschen:</strong> hohes Rauschen weitet die selbstkalibrierte Freigabe-Schwelle auf — schwache Flügelstrukturen an einem Strahl werden bei SNR 20 statistisch unsichtbar.</li>
        <li><strong>Analyzer-Satelliten:</strong> ein kleiner Zweitstrahl unter etwa einem Viertel des Hauptpeaks ist bei SNR 20 nicht zuverlässig nachweisbar.</li>
        <li><strong>Analyzer-Breitenstreuung:</strong> die freigegebene Breite liefert inzwischen eine Rauschstreuung pro Bild mit und warnt oberhalb von 5 Prozent — ein einzelnes Bild pinnt die Breite nicht enger als das.</li>
        <li><strong>Analyzer-Flügel:</strong> ein schwacher, breiter Flügel jenseits der Apertur wird über die Absorbed-Power-Prüfung markiert; bei sehr niedrigem Signal-Rausch-Verhältnis kann ein schwacher Flügel diese Prüfung trotzdem unbemerkt passieren.</li>
        <li><strong>Sensor-Clipping:</strong> ein Plateau unterhalb der Sättigungsgrenze des Dateiformats wird jetzt als möglicher Clipping-Hinweis markiert.</li>
        <li><strong>Analyzer-Determinismus:</strong> Ergebnisse sind pro Datei deterministisch — dieselbe Aufnahme mit denselben Einstellungen liefert immer dieselben freigegebenen Zahlen.</li>
        <li>Das Kopplungs-Gate beurteilt derzeit nur das intrinsische Produkt.</li>
      </ul>` },
    { title: 'Projektdateien', body: `<p>„JSON exportieren“ sichert das komplette Projekt als versionierte, diff-bare Datei; „JSON importieren“ (auch per Datei/Drag&nbsp;&amp;&nbsp;Drop) lädt sie zurück. Ideal für Versionskontrolle, Teilen und Reproduzierbarkeit.</p>` },
  ],
};

const en: GuideStrings = {
  kicker: 'GUIDE',
  parts: [
    { id: 'getting-started', title: 'Getting started', sectionIds: ['in-60-seconds'] },
    { id: 'designing', title: 'Designing a beamline', sectionIds: ['beamline', 'optimizer', 'import', 'field-mode'] },
    { id: 'measuring', title: 'Measuring beams', sectionIds: ['beam-fit', 'analyzer', 'caustic', 'back-calculation'] },
    { id: 'reference', title: 'Reference', sectionIds: ['limits', 'project-files'] },
  ],
  title: 'Using ModeForge',
  sub: 'The tools in short — and the honest limits. For theory and all conventions see docs/theory in the repository.',
  sections: [
    { title: 'In 60 seconds', body: `<p>Pick a <strong>preset</strong> on the left (e.g. thick-lens focus), then change beam and component values — everything recomputes instantly. The plot shows the 1/e² envelope along z; on the right you get the output waist, pulse numbers and each component's <strong>aperture margin</strong>. The amber/red notes at the bottom are not decoration: ModeForge tells you honestly when something clips or an approximation reaches its limit.</p>` },
    { title: 'Beamline (fast mode)', body: `<p><strong>Source:</strong> Gaussian (w0, z0, M²), elliptical/astigmatic (separate x/y) or a moment beam (D4σ + M²). The mode helper converts HG/LG orders into an envelope M² ("Apply as beam M²").
      <strong>Pulse:</strong> energy or average power + rate plus FWHM duration and shape — peak power, fluence and intensity at the exit plane appear on the right.
      <strong>Components:</strong> add via the + buttons, click to select and edit, reorder with ←/→. Position z adjusts the preceding free space. The computation is paraxial ABCD matrix optics — exact within that approximation, no aberrations.</p>` },
    { title: 'Optimizer', body: `<p>Two-lens grid search: define lens candidates (f, aperture) and position grids, set a target (radius at plane z or a target waist), choose constraints such as minimum separation and aperture margin. The result list shows the mismatch and optionally the <strong>sensitivity</strong> to position/focal/M² errors — "Send to beamline" installs a solution directly.</p>` },
    { title: 'Import (ZMX & AGF)', body: `<p>Load Zemax sequential files via <strong>LOAD FILE</strong>, drag &amp; drop or paste (UTF-16 exports are detected), set λ for the refractive index, parse. Object/image planes of real exports are trimmed automatically. Simple singlets become a thick lens; more complex prescriptions (cemented doublets, multi-element) become a <strong>surface stack</strong> in the beamline — glass-glass interfaces included.
      <strong>Why is my import blocked?</strong> Unknown glasses (load and adopt an AGF catalog first), aspheres/mirrors/tilts (CONI, XDAT, GLAS MIRROR …), unknown lens units, or indices outside the Sellmeier validity range. That is deliberate: an honest no beats a wrong lens.</p>` },
    { title: 'Beam fit (M²)', body: `<p>Paste caustic measurements as CSV: one row per point <code>z_mm, width</code>, pick the width basis (1/e² radius, FWHM/D4σ diameter, rms). The least-squares fit returns w0, z0, M² and residuals; "Use as beam" makes the fit your project source.</p>` },
    { title: 'Field mode (diffraction)', body: `<p>Propagates the scalar field through the actual beamline and reads it out at a freely chosen <strong>probe plane</strong>. Grid N and dx set resolution and extent — <strong>AUTO dx</strong> is the right starting point.
      <strong>Field source:</strong> Gaussian or true HG/LG modes (m,n or p,l) — the waist is read as the measured second-moment waist; set the beam M² to match for a consistent cross-check (a note reminds you).
      <strong>Surface phase:</strong> "Ideal" = paraxial phase mask; "Real sag (TEA)" imprints the exact spherical surface phase — sag-driven spherical aberration becomes visible.
      <strong>Reading results:</strong> the cross-check compares the field against the paraxial envelope. Blue = deviation expected from diffraction (hard aperture). Amber "SAMPLING LIMIT" = the grid cannot resolve the result (e.g. a focus smaller than one grid cell) — the deviation is then a grid artifact, not physics. The warning states the N you would need.</p>` },
    { title: 'Analyzer', body: `<p><strong>Load a file:</strong> in the <strong>Analyzer</strong> tab (pill: IMG), drop or pick a .tif/.tiff/.png file (up to 128&nbsp;MB, decoded images capped at 4096&nbsp;×&nbsp;4096&nbsp;px). Multi-page TIFF and multi-channel PNG add page/channel pickers; set the physical pixel pitch (µm/px, x and y) to see physical widths alongside pixel widths.
      <strong>Background:</strong> today's choices are None or a manual offset in counts; either way the analyzer estimates a noise scale sigma_B — from your background reference rectangles if you gave any, otherwise from a thin rim frame around the ROI. Negative values after correction are never clipped — a systematic negative bias is exactly what the warnings below are watching for.
      <strong>ROI:</strong> Full frame, a rectangle dragged on the image (drag inside to move, drag an edge or corner to resize), typed pixel coordinates (x0, y0, width, height), or the dashed suggested ROI with "Apply suggestion". Whichever is set when you click "Run analysis" becomes the confirmed ROI — the fixed domain every release gate and both moment stages read for that run.
      <strong>Reading the preview:</strong> a compact spot is framed at about 3× the D4sigma diameter; switch the view to full frame to see the blue ROI rectangle on the whole sensor. The solid green overlay is the released D4sigma ellipse; the dashed orange overlay is the fit-width ellipse — never the ROI. A 4sigma ellipse encloses about 86 percent of a Gaussian's power, so the display stretch still shows fainter tails outside it.
      <strong>Three numbers, on purpose:</strong> the headline tile is <strong>D4σ (ellipse)</strong> — a diameter measured inside an aperture fitted to the beam; it is the analyzer's most trustworthy released number. Next to it, <strong>fit width 4sigma</strong> is the width the Gaussian model itself predicts — sharper on clean beams, but a model number, not a measurement. The Moments/Profiles panel additionally shows the raw ROI moments — worth looking at, never released as the headline value.
      <strong>Suppressed?</strong> When D4σ (ellipse) cannot be trusted, the tile shows a reason instead of guessing: <code>fit_not_converged</code> (the model fit did not settle), <code>nonpositive_amplitude</code> (the fit found no real peak), <code>residual_high</code> (the fit does not match the data well enough, relative to the noise), <code>aperture_clipped</code> (the check aperture would reach outside your ROI), <code>alpha_inconsistent</code> (the shape is not consistent enough with a clean Gaussian core — wings, a second lobe, a flat top), <code>multi_peak</code> (more than one significant peak was found). None of these is a bug report — the analyzer is deliberately refusing to hand you a number it does not trust.
      <strong>Warnings worth reading:</strong> <em>negative power</em> flags a background correction that leaves too little (or unusually much) negative signal for a clean zero-mean background; <em>ROI sensitive</em> means the released width moves more than expected when the ROI is nudged; <em>residual high</em> and <em>multi peak</em> explain why a release was suppressed; <em>pedestal hint</em> warns of a flat residual offset biasing the width upward; <em>width scatter</em> reports how much the released width itself moves under this image's own noise and warns above 5 percent; <em>absorbed power</em> flags a faint wide wing beyond the aperture that would otherwise vanish into the background fit — though a weak enough wing at very low signal-to-noise can still slip past it; <em>clipping suspect</em> flags a plateau of pixels sitting below the file format's saturation limit, a possible sign of sensor clipping; hot-pixel, saturation and float-special warnings describe the raw file itself, before any of the analysis above runs. Every number here comes from the documented ModeForge analyzer method (see docs/theory in the repository).</p>` },
    { title: 'Caustic (measured source)', body: `<p>The Caustic tab runs a campaign of camera frames at several z positions. Each plane becomes a second-moment observation, repeats are aggregated, and a fit gives w0, z0 and M² per axis. The result can be adopted as a measured source in the beamline.</p>
      <h4>The workflow in five steps</h4>
      <ol>
        <li><strong>Pick campaign files:</strong> “Pick campaign files” loads a multipage TIFF z series or individual images, with one table row per frame. Confirm the OME-to-file mapping when asked. A z derived from nominal plane spacing in a file is a suggestion, not a measurement; check and confirm it before observing.</li>
        <li><strong>Confirm the camera statements:</strong> Before observing, review and confirm the four statements in “Camera &amp; capture”. The section below explains what each confirms.</li>
        <li><strong>Observe frames:</strong> “Observe frames” measures each included frame: background, region of interest, second moments and plane status. The progress bar counts frames and estimates time left. Aborting keeps frames already observed; the remaining frames need another run.</li>
        <li><strong>Fit campaign:</strong> “Fit campaign” groups observed frames by group id into planes and fits w(z) for both axes with an uncertainty ensemble. Every included row needs a finite z and a group. The fit view shows planes with error bars, the fitted curve and 68 % / 95 % bands; a blocked axis shows points only.</li>
        <li><strong>Use as measured source:</strong> “Use as measured source” is possible when both axes are ready and the uncertainty is complete. If on review, confirm the review checkbox; a blocked result locks the handoff. The ensemble is then propagated through the beamline. The aperture table shows the margin and clipping risk at each plane.</li>
      </ol>
      <h4>Importing single images and naming files</h4>
      <ul>
        <li>Pick or drop all campaign files in one pass. If every name has a readable z, files are sorted by z, then in natural name order for equal z. If any name has no readable z, all files are sorted naturally, so img2 comes before img10. Later passes are appended.</li>
        <li>A z marker followed by a number is read, for example <code>z-12.5mm</code>, <code>z+3.0mm</code>, <code>z=3</code> or <code>z_012p5</code>; p represents the decimal point. The unit is mm unless cm, um or µm is specified. Without a marker, only a number with an explicit unit is read, such as <code>-3.0mm</code> or <code>250um</code>.</li>
        <li>Image numbers, dates, values with other units such as 10m, values outside ±10,000 mm, and names with two different values are not read. Recommended names include the z marker and a repeat number, for example <code>beam_z-12.5mm_rep01.tif</code> and <code>beam_z-12.5mm_rep02.tif</code>.</li>
        <li>A z read from a file name appears as a grey suggestion marked “from file name, please check”. A file name is not a measurement: check each value, then confirm with “Adopt z from file names”. Nothing is observed with an unconfirmed suggestion. Multipage files without OME metadata get no suggestion.</li>
        <li>If names contain no z, use “Fill z sequence”: enter “Start z (mm)”, “Step (mm)” and “Frames per plane”, then use “Fill z of the included rows”. Start −2 mm, step 2 mm and 3 frames per plane produce −2, −2, −2, 0, 0, 0, 2, 2, 2, … Existing z values of included rows are overwritten, and each row remains editable. Rows are filled in the order the files were added; group ids set by hand stay as they are. If rows do not divide evenly, the last plane has fewer frames and a note explains this.</li>
        <li>Frames with the same z form one plane and their repeats are aggregated.</li>
      </ul>
      <h4>What the “Camera &amp; capture” checkboxes confirm</h4>
      <ul>
        <li>“Image axes match the laboratory axes (no swap, no mirroring)” confirms identity mapping. A swap or mirror would assign the fitted axes to the wrong laboratory directions. It is part of every observation; changing it discards observed frames.</li>
        <li>“The images are raw data without a display curve” confirms that pixel values are proportional to the amount of light. A display curve would distort the beam width. Changing this statement discards observed frames.</li>
        <li>“The sensor is linear and nowhere saturated” confirms linear response without saturation; otherwise the computed width is not valid. Until confirmed, every plane stays on review. Changing the statement discards observed frames.</li>
        <li>“Pixel sensitivity across the sensor” has three choices: “not checked”, “checked, deviation negligible” and “Pixel-sensitivity correction is already in the files”. Uneven sensitivity, such as vignetting or dust, shifts centroid and width. “not checked” keeps every plane on review; changing the choice discards observed frames.</li>
        <li>Without all four statements, the software cannot ensure that pixel values are proportional to intensity, so the result stays on review. “Use typical measurement camera” sets raw data, a linear sensor and negligible sensitivity spread. It does not set image axes and is not for webcams or JPEG with automatic gamma or strong uncorrected vignetting.</li>
      </ul>
      <h4>Reading status: ready, review, blocked</h4>
      <ul>
        <li>Usable / ready results carry through. Review is usable but flagged. Blocked results are excluded.</li>
        <li>Hover or focus the status pill to read its reasons. The reasons summary jumps to the matching control for operator statements.</li>
        <li>“Override…” lifts a blocked plane to review with a written reason stored with that plane. The measurement data and checksum do not change.</li>
        <li>The review confirmation checkbox records that the listed reasons were seen and accepted, and enables handoff. A blocked result stays blocked.</li>
      </ul>
      <h4>Minimum amounts</h4>
      <ul><li>A fit needs at least 5 planes.</li><li>Ready status needs at least 10 planes.</li><li>The coupling test needs at least 6 planes with 6 repeats each.</li><li>Back-calculation needs at least six distinct usable repeats per plane.</li></ul>
      <h4>What a change discards</h4>
      <ul>
        <li>Changing pixel pitch, image axes, camera statements, background method, page or z discards all observed frames; observe again.</li>
        <li>Changing wavelength or z reference discards fit products, including the ensemble and propagated envelope, but keeps observed frames. If z reference is empty, the last measurement plane is used.</li>
        <li>Changing a group discards only fit products. An empty group id is derived from z. Changing the page of a multipage file points the row at another frame and discards observations.</li>
        <li>Power enters neither fit nor checksum, so changing it discards nothing.</li>
      </ul>
      <h4>Bundle</h4>
      <p>“Export bundle” and “Import bundle” save and load observations, groups, fit, ensemble and the campaign table in a reproducible archive without pixel data. Two exports of the same state are byte-identical. After import, rows are marked as not loaded; pick the source files again before observing. Reopening a file replaces its earlier rows; pixels stay in the browser.</p>
      <p>See also <code>docs/guide/caustic.md</code> and <code>docs/theory/caustic.md</code>.</p>` },
    { title: 'Back-calculation through a measurement train', body: `<p>When the beam is measured behind an optic that is removed again, this card calculates back to the source in front of that optic.</p>
      <h4>Choosing the setup</h4>
      <p>“Setup” offers “Directly measured” or “Measurement train (back-calculate to source)”. Directly measured uses the caustic at the camera as the source. Measurement train calculates back through the specified measurement optic and requires assumptions.</p>
      <h4>Describing the measurement train</h4>
      <ul>
        <li>“Thin lens” needs focal length and clear aperture; “Optical file (ZMX)” takes the surfaces from a file.</li>
        <li>“Focal length f” enters the back-calculation directly; its uncertainty belongs to the geometry errors.</li>
        <li>“Clear aperture radius” is compared with the beam radius at the lens.</li>
        <li>“Source-to-optic distance L” is measured from the source to the optic entry. Together with the entry position, it fixes where the source sits in front of the optic.</li>
        <li>“Image-side entry position” uses the same z scale as the campaign table.</li>
        <li>Set “Uncertainty” for each value: “Fixed (no uncertainty)” assumes no error; “Normal (σ)”, “Rectangular (half-width)” and “Triangular (half-width)” describe uncertainty distributions. “Unknown” marks an unquantified source and keeps adoption on review or blocked.</li>
      </ul>
      <h4>Declaring assumptions: what the three statements confirm</h4>
      <ol>
        <li>“I declare the source model to be decoupled along the laboratory axes.” confirms no x–y coupling, twist or astigmatic rotation. Without the axis assumption the source cannot be adopted. A clearly significant cross term in the data still blocks adoption; otherwise the result remains on review because this is an assumption.</li>
        <li>For “Additional geometry errors”, “mutually independent” draws the errors separately and lifts this block; adoption also needs the third statement below. “dependence unspecified” allows a diagnostic run only and keeps adoption blocked.</li>
        <li>“I confirm that the additional geometry errors are independent of measurement error. The shared z calibration remains coupled.” confirms that optic-setup errors and camera-campaign errors do not share a cause, such as using the same ruler for both. Without confirmation, adoption is blocked; the shared z calibration is always treated as coupled.</li>
      </ol>
      <h4>Reading and releasing the result</h4>
      <ul>
        <li>“At measurement plane” shows the beam at the measurement plane; “At the source (back-calculated)” shows the result in front of the measurement optic.</li>
        <li>When the result is on review, “I acknowledge the displayed assumptions and limitations for this source adoption.” records that the shown assumptions and limits were read and accepted. It enables adoption, but does not release a blocked result.</li>
        <li>An “Unknown” uncertainty can leave the result on review or blocked. The diagnosis lists reasons; too few repeats do not allow a reliable scatter estimate.</li>
      </ul>
      <h4>Adopting</h4>
      <ul>
        <li>“Adopt back-calculated source” adopts the source in front of the measurement optic. “Use at measurement plane” uses the beam measured at the camera directly as the source, without back-calculating.</li>
        <li>The adopted source survives bundle export and import.</li>
        <li>“Declare assumptions again” unlocks the archived declarations. The earlier result does not change; new declarations lead to a new run.</li>
      </ul>
      <h4>What blocks adoption</h4>
      <ul>
        <li>Too few repeats: “There are too few repeated frames to check the source model.” Back-calculation needs at least six distinct usable repeats per plane.</li>
        <li>An unestablished source model or a missing axis statement prevents adoption.</li>
        <li>A clearly significant cross term blocks adoption even when the axis statement is confirmed.</li>
        <li>“dependence unspecified” allows a diagnostic run only. Measurement-error independence must also be confirmed.</li>
        <li>An uncertainty marked “Unknown” leaves the result on review or blocked; a blocked axis or ensemble prevents handoff.</li>
      </ul>
      <h4>The coupling test</h4>
      <p>The coupling gate checks the cross moments of all planes jointly with an exact sign-flip test, and needs at least six planes and six repeats per plane. A compatible result does not prove decoupling; adoption still needs the explicit declaration of the uncoupled model. For delivered products that include jitter, it answers “undetermined” because that path is not calibrated yet.</p>` },
    { title: 'Limits — honestly', body: `<ul>
        <li><strong>Paraxial:</strong> fast mode is ABCD optics — no aberrations, no large angles (high NA ≫ 0.1–0.2 is out of scope).</li>
        <li><strong>TEA:</strong> "real sag" is a thin-element approximation: sag aberration yes, incidence-angle aberrations no.</li>
        <li><strong>One wavelength per run:</strong> dispersion enters only via n(λ); compare chromatic behavior by switching λ.</li>
        <li><strong>Grid:</strong> the field mode can only represent what N·dx holds and dx resolves — take the sampling warnings seriously.</li>
        <li><strong>Not supported:</strong> aspheres, mirrors/folds, tilts/decenters, vector fields/polarization.</li>
        <li><strong>No laser-safety proof:</strong> results are approximations for design and teaching, not a safety assessment.</li>
        <li><strong>Analyzer noise:</strong> high noise widens the self-calibrated release ceiling — weak wing structure on a beam becomes statistically invisible around SNR 20.</li>
        <li><strong>Analyzer satellites:</strong> a small second beam below roughly a quarter of the main peak is not reliably detectable at SNR 20.</li>
        <li><strong>Analyzer width scatter:</strong> the released width now ships a per-image noise-scatter estimate and warns above 5 percent — a single frame does not pin the width tighter than that.</li>
        <li><strong>Analyzer wings:</strong> a faint wide wing beyond the aperture is flagged by the absorbed-power probe; a weak enough wing at very low signal-to-noise can still slip past it.</li>
        <li><strong>Sensor clipping:</strong> a plateau below the file format's saturation limit is now flagged as a possible sign of clipping.</li>
        <li><strong>Analyzer determinism:</strong> results are deterministic per file — the same image with the same settings always releases the same numbers.</li>
        <li>The coupling gate currently judges only the intrinsic product.</li>
      </ul>` },
    { title: 'Project files', body: `<p>"Export JSON" saves the whole project as a versioned, diffable file; "Import JSON" (also via file/drag &amp; drop) loads it back. Ideal for version control, sharing and reproducibility.</p>` },
  ],
};

export const GUIDE_STRINGS = { de, en };

export function guideLinks(lang: Lang): { home: string; workbench: string; impressum: string; datenschutz: string; otherLang: string } {
  return lang === 'de'
    ? { home: './', workbench: '../workbench.html', impressum: '../impressum.html', datenschutz: '../datenschutz.html', otherLang: '../guide.html' }
    : { home: './', workbench: 'workbench.html', impressum: 'impressum.html', datenschutz: 'datenschutz.html', otherLang: 'de/guide.html' };
}

export function renderGuideMarkup(lang: Lang): string {
  const T = GUIDE_STRINGS[lang];
  const links = guideLinks(lang);
  const enToggle = lang === 'en'
    ? '<span class="lg-nav-link" aria-current="true" style="color: #E7ECF4;">EN</span>'
    : `<a href="${links.otherLang}" hreflang="en" lang="en" class="lg-nav-link">EN</a>`;
  const deToggle = lang === 'de'
    ? '<span class="lg-nav-link" aria-current="true" style="color: #E7ECF4;">DE</span>'
    : `<a href="${links.otherLang}" hreflang="de" lang="de" class="lg-nav-link">DE</a>`;
  const sectionIdByTitle: Record<string, string> = lang === 'de'
    ? {
        'In 60 Sekunden': 'in-60-seconds',
        'Strahlengang (Fast Mode)': 'beamline',
        'Optimierer': 'optimizer',
        'Import (ZMX & AGF)': 'import',
        'Strahl-Fit (M²)': 'beam-fit',
        'Feld-Modus (Beugung)': 'field-mode',
        'Bildanalyse': 'analyzer',
        'Kaustik (Messquelle)': 'caustic',
        'Rückrechnung durch eine Messstrecke': 'back-calculation',
        'Grenzen — ehrlich': 'limits',
        'Projektdateien': 'project-files',
      }
    : {
        'In 60 seconds': 'in-60-seconds',
        'Beamline (fast mode)': 'beamline',
        'Optimizer': 'optimizer',
        'Import (ZMX & AGF)': 'import',
        'Beam fit (M²)': 'beam-fit',
        'Field mode (diffraction)': 'field-mode',
        'Analyzer': 'analyzer',
        'Caustic (measured source)': 'caustic',
        'Back-calculation through a measurement train': 'back-calculation',
        'Limits — honestly': 'limits',
        'Project files': 'project-files',
      };
  const sectionsById = new Map<string, Section>();
  for (const section of T.sections) {
    const id = sectionIdByTitle[section.title];
    if (!id) throw new Error(`Unknown guide section title: ${section.title}`);
    if (sectionsById.has(id)) throw new Error(`Duplicate guide section: ${id}`);
    sectionsById.set(id, { ...section, id });
  }
  const referenceCounts = new Map<string, number>();
  for (const part of T.parts) {
    for (const id of part.sectionIds) {
      if (!sectionsById.has(id)) throw new Error(`Unknown guide section id: ${id}`);
      referenceCounts.set(id, (referenceCounts.get(id) ?? 0) + 1);
    }
  }
  for (const id of sectionsById.keys()) {
    if (referenceCounts.get(id) !== 1) throw new Error(`Guide section ${id} must be referenced exactly once`);
  }
  const tocLabel = lang === 'de' ? 'Inhalt' : 'Contents';
  return `
    <div class="lg-page">
      <div class="lg-wrap lg-nav">
        <a href="${links.home}" class="lg-brand">
          <div class="lg-logo-box">
            <svg width="22" height="16" viewBox="0 0 26 18" fill="none">
              <path d="M1 3 C 10 3, 10.5 9, 13 9 C 15.5 9, 16 3, 25 3" stroke="#5CE1A0" stroke-width="1.6" fill="none"></path>
              <path d="M1 15 C 10 15, 10.5 9, 13 9 C 15.5 9, 16 15, 25 15" stroke="#5CE1A0" stroke-width="1.6" fill="none" opacity="0.55"></path>
              <circle cx="13" cy="9" r="1.8" fill="#F2B33D"></circle>
            </svg>
          </div>
          <span style="font-weight: 700; font-size: 15.5px;">ModeForge</span>
        </a>
        <div class="lg-spacer" style="flex: 1;"></div>
        ${enToggle}
        ${deToggle}
        <a href="${links.workbench}" class="lg-nav-link">Workbench →</a>
      </div>

      <div class="lg-wrap lg-content">
        <div class="lg-kicker">${T.kicker}</div>
        <h1>${T.title}</h1>
        <div class="lg-sub">${T.sub}</div>
        <nav class="lg-toc" aria-label="${tocLabel}">
          <ul>
            ${T.parts.map((part) => `<li><a href="#${part.id}">${part.title}</a><ul>${part.sectionIds.map((id) => `<li><a href="#${id}">${sectionsById.get(id)?.title ?? ''}</a></li>`).join('')}</ul></li>`).join('')}
          </ul>
        </nav>
        <div class="lg-sections">
          ${T.parts.map((part) => `<section><h2 class="lg-part" id="${part.id}">${part.title}</h2>${part.sectionIds.map((id) => { const section = sectionsById.get(id); return section ? `<div><h3 id="${id}">${section.title}</h3><div class="lg-body">${section.body}</div></div>` : ''; }).join('')}</section>`).join('')}
          <div class="lg-stand">ModeForge v2.2 · <a class="lg-link" href="https://github.com/Einhornelchexe/ModeForge" target="_blank" rel="noopener noreferrer">GitHub</a> · <a class="lg-link" href="https://github.com/Einhornelchexe/ModeForge/tree/main/docs/theory" target="_blank" rel="noopener noreferrer">docs/theory</a></div>
        </div>
      </div>

      <div class="lg-footer">
        <div class="lg-wrap lg-footer-inner">
          <span class="lg-copyright">© 2026 Rho-Labs · Patrick Feix</span>
          <div style="flex: 1;"></div>
          <a href="${links.home}" class="lg-foot-link">${lang === 'de' ? 'Übersicht' : 'Overview'}</a>
          <a href="${links.impressum}" class="lg-foot-link">${lang === "de" ? "Impressum" : "Legal notice"}</a>
          <a href="${links.datenschutz}" class="lg-foot-link">${lang === 'de' ? 'Datenschutz' : 'Privacy'}</a>
        </div>
      </div>
    </div>`;
}

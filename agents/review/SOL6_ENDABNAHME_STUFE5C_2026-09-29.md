# Endabnahme Stufe 5c + H-03 — Sol 6 (gpt-6-sol, xhigh, Codex-Konto 1)

Erster Durchgang auf `be4713c`, 2026-09-29. Auftrag: `scratchpad/sol6_5c_acceptance_brief.md` (Manager). Lesend, keine Datei geändert; ~109 000 Token.

## Erster Durchgang

**Gesamturteil: ABGENOMMEN MIT AUFLAGEN.** Repo-Identität (`modeforge`) und HEAD (`be4713c`) stimmen; Arbeitsbaum unverändert.

| Bahn | Plantreue |
|---|---|
| **P** | **Erfüllt.** Passendes Archiv gewinnt auch ohne Bilder; nur andere Kampagne oder anderer Fit gilt als fremd. Beschädigte Archive und geänderte Strecken werden verweigert, bis ausdrücklich neu festgelegt wird (`packages/caustic/src/recovery-contract-preparation.ts:75–126`; `apps/web/src/main.ts:3651`). Fehlende Achsenerklärung erreicht das Gate als `unconfirmed` (`packages/api/src/index.ts:1452,1504`; `packages/caustic/src/recovery-ensemble.ts:741`). |
| **O** | **Erfüllt.** Anfangswerte sind unbestätigt; frisches Sampling bietet nur `independent` und `unspecified`. Der vorhandene Reviewhaken hebt keinen Modellblock auf (`apps/web/src/measurement-train-form.ts:368–395`; `apps/web/src/views/measurement-train.ts:592–610,467`; `apps/web/src/main.ts:2829–2846`). |
| **I** | **Im Code erfüllt; geplanter Browser-Erfolgsnachweis offen.** Diagnose und Übernahme binden denselben vorbereiteten Vertrag über R (`apps/web/src/main.ts:3332,3466,3684`). Der vollständige Fitauftrag wird vor dem `await` gebildet, nur mit gültiger Generation übernommen, bei Fitinvalidierung gelöscht und beim Refit ersetzt; `fit.json` transportiert ihn beim Bündelrundlauf (`apps/web/src/main.ts:1582–1636,2158,2458`; `apps/web/src/state.ts:1107–1117,1698–1715`). |
| **H-03** | **Erfüllt.** Bei unbekanntem Kreuzmoment bedeutet `marginModel < 1` „clipped“; unter `marginLower = 1,5` wird nie „clear“ behauptet. Ein bekannter Eigenwert darf am passenden Quellplan einen Schnitt beweisen; er wird nicht auf spätere Ebenen übertragen. Runde und achsparallele *Designstrahlen* behalten ihre Grenzen (`packages/optics/src/aperture-planes.ts:123–134,156`; `packages/caustic/src/recovery-aperture.ts:150–205`; `tests/unit/aperture-h03.test.ts:37–115`). |
| **R** | **Erfüllt nach vorliegendem Manager-Lauf.** C1 und H-03 sind im Engine-Austausch; beim frischen Vertrag mit `recovered:null` wird das Ensemble nicht nachgerechnet (`tests/engine-replay/cases.ts:567–608`; `tests/engine-replay/engine-replay.spec.ts:117–122`). Die gemeldeten 20/20 bytegleichen Fälle konnte ich wegen des Browserverbots nicht selbst wiederholen. |

Fassung **„5“** deckt die geänderten Rechenausgaben und Gründe ab. Ältere Fassungen erhalten vor dem Zahlenvergleich allein den Neuberechnungsgrund; `recoveryDigestOf` hasht das Versionsfeld (`packages/caustic/src/recovery-contracts.ts:80`; `packages/caustic/src/recovery-project.ts:310–350,1193–1204`). Kein fest eingetragener Pin wurde geändert; der Fitpin `7dfaaf9e…2203bb` besteht die Prüfung (`tests/unit/recovery-replay.test.ts:49,118,165`).

**Tests:** In dieser lesenden Umgebung bestanden 98 gezielte Tests mit `--test-isolation=none`, darunter 5-E2 bis 5-E4 und H-03. Die Fail-before-Stichprobe ist belastbar: vor 5c setzte das Ensemble die Achsen fest auf `lab-decoupled`, und der Blendenstatus konnte trotz `marginLower < 1,5` „clear“ melden. 5-E1/5-E5 im UI-Harness starteten hier wegen dessen `mkdtemp` mit `EPERM` nicht; dafür liegt der Manager-Lauf mit 1696/1696 Unit- und 31/31 E2E-Tests vor. Der R08-Wechsel zur benannten Ablehnung eines veralteten Evidenzstempels ist richtig (`tests/unit/recovery-campaign-transition.test.ts:1338–1352`).

**Bewertung und Auflagen:** (a) Der produktiv ungenutzte Eigenwertzweig ist akzeptabel, weil die Spurschranke produktiv wirkt. (b) Die zusätzliche „risk“-Anzeige für bekannte achsparallele Momentstrahlen ist als konservative Anzeige akzeptabel; die genannten Fachprüfungen lesen weiter `marginModel`. (c) Der Abbruch bei defektem `preservedFitOrder` ist ein ehrliches Nein. (d) Der Modellblock für beide Kartenübernahmen ist folgerichtig; die direkte Übergabe bleibt erreichbar. **Nachzubessern sind (e)** der konkrete Sperrgrund „zu wenige Wiederholungen“ statt pauschal „Modell nicht etabliert“ samt passendem Knopfzustand und **(f)/(h)** ein positiver EN/DE-Browserlauf mit echten sechs Wiederholungen, Fitauftrag und Bündelrundlauf einschließlich der Kartennotiz. Die derzeitigen Browser-Fixtures mit drei Aufnahmen belegen nur Erklärungen und Ablehnungen.
## Zweiter Durchgang (Auflagenprüfung) auf `d5af6e1`

Auftrag `scratchpad/sol6_5c_acceptance2_brief.md`; lesend; ~117 000 Token.

**Baumprüfung bestanden:** `package.json` nennt `modeforge`, HEAD ist `d5af6e1`; der Arbeitsbaum ist sauber.

- **(e) erfüllt.** Bei erklärten Achsen übernimmt das Ensemble den konkreten Torgrund `insufficient-repeats` statt `model-unconfirmed` ([recovery-ensemble.ts:741](packages/caustic/src/recovery-ensemble.ts:741)). Das Urteil sperrt beide Übernahmen; der Messebenen-Knopf zeigt die Sperre als `disabled` ([measurement-train.ts:501](apps/web/src/views/measurement-train.ts:501)). Szenario 4 prüft Grund und beide Knöpfe vor und nach den Erklärungen, auch auf Deutsch.
- **(f) erfüllt.** Die deterministische Fixture erzeugt zwölf Ebenen mit je sechs unterschiedlichen Aufnahmen. Der EN/DE-Test lädt 72 Frames, beobachtet und fittet in der Oberfläche, erklärt die drei Annahmen und erreicht nach dem Reviewhaken die Quellenübernahme ([Generator:135](tests/e2e/fixtures/generate-fixtures.mjs:135), [Browser-Test:843](tests/e2e/measurement-train.spec.ts:843)).
- **(h) erfüllt.** Derselbe Test prüft die Messebenen-Kartennotiz, ihren Wegfall nach Quellenübernahme, echten Bündel-Download und beide Rückimporte einschließlich unveränderter fremder Optik ([Browser-Test:919](tests/e2e/measurement-train.spec.ts:919), [Browser-Test:960](tests/e2e/measurement-train.spec.ts:960)).

**Seed-Befund:** Seed 1 ist für den offengelegten, deterministischen Verdrahtungstest vertretbar. Das Tor prüft **einen** Fit über zwölf Ebenen und korrigiert für dessen **drei Koeffizienten** mit `0,05/3`; es führt keine zwölf separaten Ebenentests aus ([recovery-coupling.ts:816](packages/caustic/src/recovery-coupling.ts:816), [ebenda:834](packages/caustic/src/recovery-coupling.ts:834)). Die gemeldeten 19/200 sind nur eine Emulation, deuten aber auf zu häufige Sperren bei sechs Wiederholungen hin. **Backlog:** Fehlalarmrate am vollständigen Produktpfad kalibrieren. Eine bestätigte Rate um 10 % entspräche dem beabsichtigten 5-%-Niveau nicht; für diese 5c-Auflagenprüfung ist der unveränderte Toralgorithmus keine neue Auflage.

Eigene gezielte Tests: **7/7 und 13/13** bestanden. Der UI-Harness-Test scheiterte hier bereits beim Start an `mkdtemp`/`EPERM`; den gemeldeten Manager-Browserlauf **33/33** habe ich auftragsgemäß nicht wiederholt.

**Gesamturteil: ABGENOMMEN.**
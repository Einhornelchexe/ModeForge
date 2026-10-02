// E2E scenarios for the measurement train (I4c).
//
// The operator measures a caustic BEHIND a focusing optic and needs the beam AT
// THE SOURCE, because that optic is removed again before anything is simulated.
// These scenarios drive that path end to end, the way the operator does: the
// campaign, the back-calculation card, the two adoptions it offers, and the
// file that carries a finished source into a beamline that already exists.
//
// Conventions follow tests/e2e/caustic.spec.ts: Chromium only, the binary
// campaign stack comes from globalSetup, every compared number is read back out
// of the rendered DOM, nothing depends on wall-clock time or on a random draw.
// Selectors use `data-act` wherever the markup offers one, so the same helper
// drives the English and the German run.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Download, type Locator, type Page } from "@playwright/test";

const FIXTURES_DIR = fileURLToPath(new URL("./fixtures/", import.meta.url));
const STACK = "caustic_campaign_stack.tif";
/**
 * Stage 5c, fresh path C1: the same caustic with six distinct exposures per
 * plane and a measured noise scale (generate-fixtures.mjs, CAUSTIC_C1_STACK) -
 * the stack whose source the gate can release. 12 planes x 6 frames.
 */
const STACK_C1 = "caustic_campaign_stack_c1.tif";

type Lang = "en" | "de";

/**
 * The shipped wording of the few places where the operator reads a sentence
 * rather than presses a control. Everything else is addressed by `data-act`, so
 * these are the only strings the scenarios need in both languages — and the
 * German ones deliberately carry their real umlauts (i18n.ts).
 */
const WORDS = {
  en: {
    sourceColumn: "At the source (back-calculated)",
    measuredColumn: "At measurement plane",
    qualityFactorRow: "M² value",
    // Stage 5c: before 5c a fresh campaign had no contract and read this; it
    // must not come back now that the card prepares the fresh contract.
    samplingMissing:
      "The sampling declaration of the measurement train is missing, so only the nominal diagnosis exists.",
    dependenceUnspecified:
      "The dependence between the stated uncertainties is not specified. Only a diagnostic calculation is available.",
    modelUnconfirmed: "The uncoupled source model is not established for this measurement.",
    // Stage 5c, Sol condition (e): with the axes declared, a model the gate
    // cannot check names its own cause instead of "not established".
    insufficientRepeats: "There are too few repeated frames to check the source model.",
    // The two review reasons of the released C1 source.
    modelReview: "The source model is only conditionally established.",
    conditioningReview: "The back-calculated source is conditional and needs an explicit release.",
    repeatLinePrefix: "Plane ",
    repeatLineSuffix: " mm: 3 distinct usable observations; at least 6 required.",
    repeatLineSuffixSix: " mm: 6 distinct usable observations; at least 6 required.",
    handoffDone: "Measured source adopted — open the beamline",
    sourceColumnAdopted: "At the source (adopted)",
    sourceAdoptedNote: "The back-calculated source was adopted. The measurement optic is no part of the beamline.",
    measuredAdoptedNote:
      "The beam was adopted at the measurement plane. It has not been back-calculated through the measurement optic.",
    planeNotice: "This beam is defined at the measurement plane. It has not been back-calculated through the measurement optic.",
    archivedTitle: "Archived declarations",
    bundleImported: "Bundle imported.",
  },
  de: {
    sourceColumn: "An der Quelle (zurückgerechnet)",
    measuredColumn: "Am Messort",
    qualityFactorRow: "M²-Wert",
    samplingMissing: "Die Ziehungserklärung der Messstrecke fehlt; es existiert nur die nominale Diagnose.",
    dependenceUnspecified:
      "Die Abhängigkeit zwischen den angegebenen Unsicherheiten ist nicht festgelegt. Es ist nur eine Diagnoserechnung verfügbar.",
    modelUnconfirmed: "Das entkoppelte Quellenmodell ist für diese Messung nicht belegt.",
    insufficientRepeats: "Es gibt zu wenige Wiederholaufnahmen, um das Quellenmodell zu prüfen.",
    modelReview: "Das Quellenmodell ist nur bedingt belegt.",
    conditioningReview: "Die rückgerechnete Quelle ist bedingt und braucht eine ausdrückliche Freigabe.",
    repeatLinePrefix: "Ebene ",
    repeatLineSuffix: " mm: 3 unterschiedliche nutzbare Beobachtungen; mindestens 6 erforderlich.",
    repeatLineSuffixSix: " mm: 6 unterschiedliche nutzbare Beobachtungen; mindestens 6 erforderlich.",
    handoffDone: "Messquelle übernommen — Strahlengang öffnen",
    sourceColumnAdopted: "An der Quelle (übernommen)",
    sourceAdoptedNote: "Die rückgerechnete Quelle wurde übernommen. Die Messoptik ist kein Teil des Strahlengangs.",
    measuredAdoptedNote: "Der Strahl wurde an der Messebene übernommen. Er wurde nicht durch die Messoptik zurückgerechnet.",
    planeNotice: "Dieser Strahl ist an der Messebene definiert. Er wurde nicht durch die Messoptik zurückgerechnet.",
    archivedTitle: "Archivierte Erklärungen",
    bundleImported: "Bundle importiert.",
  },
} as const satisfies Record<Lang, Record<string, string>>;

/**
 * The two lenses that exist ONLY in the archived project (the telescope preset
 * of the producing run). The target beamline never had them, so finding either
 * of them in it afterwards would mean the loader carried an archived component
 * list along with the source.
 */
const ARCHIVED_ONLY_OPTICS = ["L1", "L2"] as const;

/** The row labels that are the same word in both languages. */
const ROW_WAIST_RADIUS = "w₀ (mm)";
const ROW_WAIST_WIDTH = "D4σ,₀ (2w₀, mm)";
const ROW_WAIST_POSITION = "z₀ (mm)";

/**
 * The tolerance for a comparison ACROSS the two renderers.
 *
 * Both of them round before they print: the comparison card to four decimal
 * places, the beam fields of the beamline to four significant digits. A value
 * read from one and held against the other can therefore differ by up to half a
 * unit in the fourth significant digit, and by nothing more.
 *
 * Within ONE renderer the tolerance is zero instead, which is why those
 * comparisons assert on the printed characters: the simulation is deterministic
 * and the inputs are identical, so a difference there is a real difference in
 * the source and not rounding.
 */
const DISPLAY_ROUNDING_REL = 5e-4;

/**
 * The two display resolutions a WIDTH is printed with across the renderers.
 *
 * They are not the same resolution, which is why a width cannot be compared
 * with the relative bound above: the comparison card prints four DECIMAL places
 * (half a unit in the fourth place is 5e-5 mm), the beamline field prints four
 * SIGNIFICANT digits (half a unit in its last digit is 5e-4 mm for a beam of
 * order 1 mm, 5e-6 mm for the 0.017 mm spot of this fixture). Each side rounds
 * on its own, so the possible disagreement is the sum of the two halves, and
 * the COARSER of the two displays dominates that bound.
 */
const WIDTH_CARD_DECIMALS = 4;
const WIDTH_FIELD_SIGNIFICANT_DIGITS = 4;

async function openWorkbench(page: Page): Promise<void> {
  // I-44 (tests/e2e/caustic.spec.ts): Playwright's Chromium exposes
  // window.showSaveFilePicker, so the bundle export takes that branch and waits
  // forever on a native dialog no test can drive. Removing it before the app
  // loads makes the export use its <a download> fallback, which is the path
  // that fires a "download" event. Test-harness accommodation, not an app change.
  await page.addInitScript(() => {
    delete (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker;
  });
  await page.goto("/workbench.html");
}

async function switchLanguage(page: Page, lang: Lang): Promise<void> {
  await page.locator(`button[data-act="lang"][data-arg="${lang}"]`).click();
  await expect(page.locator(`button[data-act="lang"][data-arg="${lang}"]`)).toHaveClass(/active/);
}

async function openTab(page: Page, tab: "beamline" | "caustic"): Promise<void> {
  // Scoped to the header strip: the caustic tab also offers a shortcut button
  // that carries the same data-act/data-arg pair.
  const header = page.locator(`.wb-tabs button[data-act="tab"][data-arg="${tab}"]`);
  await header.click();
  await expect(header).toHaveClass(/active/);
}

/** A campaign stack and the number of frames (table rows) it carries. */
type CampaignStack = { file: string; frames: number };
const STACK_THREE_REPEATS: CampaignStack = { file: STACK, frames: 36 };
const STACK_SIX_REPEATS: CampaignStack = { file: STACK_C1, frames: 72 };

async function uploadCampaignStack(page: Page, stack: CampaignStack = STACK_THREE_REPEATS): Promise<void> {
  const fileChooserPromise = page.waitForEvent("filechooser");
  await page.locator('button[data-act="caustic-pick-files"]').click();
  const fileChooser = await fileChooserPromise;
  await fileChooser.setFiles(join(FIXTURES_DIR, stack.file));
  await expect(page.locator(".caustic-table.ctable-campaign tbody tr.ctable-row")).toHaveCount(stack.frames, {
    timeout: 30_000,
  });
}

/**
 * The three capture statements plus the camera-to-lab mapping, stated the way
 * caustic.spec.ts states them: this fixture is a synthetic linear stack, so
 * saying so is the honest operator input and keeps the review reasons down to
 * the fixture's own noise-free rim (Plan v6 §6.3).
 */
async function confirmCaptureStatements(page: Page): Promise<void> {
  const mapping = page.locator('input[data-act="caustic-mapping-confirm"]');
  if (!(await mapping.isChecked())) await mapping.check();
  const lut = page.locator('input[data-act="caustic-lut-confirm"]');
  if (!(await lut.isChecked())) await lut.check();
  const linearity = page.locator('input[data-act="caustic-linearity-confirm"]');
  if (!(await linearity.isChecked())) await linearity.check();
  await page.locator('select[data-k="causticFlatField"]').selectOption("verified-negligible");
}

async function observeCampaign(page: Page): Promise<void> {
  await page.locator('button[data-act="caustic-observe"]').click();
  await expect(page.locator('button[data-act="caustic-fit"]')).toBeEnabled({ timeout: 300_000 });
  // Groups without findings are folded on purpose, so the rows themselves may
  // be hidden: wait for them to be rendered and for the z-group heads.
  await expect.poll(() => page.locator(".caustic-plane-row").count(), { timeout: 30_000 }).toBeGreaterThan(0);
  await expect(page.locator(".ctable-plane-group .ctable-group-toggle").first()).toBeVisible({ timeout: 30_000 });
}

async function fitCampaign(page: Page): Promise<void> {
  await page.locator('button[data-act="caustic-fit"]').click();
  await expect(page.locator(".caustic-fit-grid")).toBeVisible({ timeout: 300_000 });
  await expect(page.locator(".caustic-fit-svg")).toHaveCount(2, { timeout: 300_000 });
}

/** Campaign upload through fit — the state every scenario here starts from. */
async function campaignToFit(page: Page, stack: CampaignStack = STACK_THREE_REPEATS): Promise<void> {
  await openTab(page, "caustic");
  await uploadCampaignStack(page, stack);
  await confirmCaptureStatements(page);
  await observeCampaign(page);
  await fitCampaign(page);
}

/**
 * The laboratory setup every scenario here models, in millimetres.
 *
 * The beam runs roughly 25 cm from the source to a 25 mm lens with a 12.5 mm
 * clear radius, and the caustic is recorded BEHIND that lens; the entry datum
 * therefore sits 27.5 mm ahead of the campaign origin, upstream of all twelve
 * measured planes (the fixture spans ±13.2 mm). Stating these four numbers
 * instead of leaning on the form defaults is what makes every recovered value
 * in this file reproducible — and it is the setup the lens is removed from
 * again before anything is simulated.
 */
const TRAIN_SETUP: ReadonlyArray<readonly [string, string]> = [
  ["caustic-train-focal-length", "25"],
  ["caustic-train-aperture-radius", "12.5"],
  ["caustic-train-source-to-entry", "275"],
  ["caustic-train-entry-z", "-27.5"],
];

/**
 * Switch the handoff to the measurement train and state that setup.
 *
 * The radio and the four fields commit on `change`, and every valid commit
 * re-runs the back-calculation by itself — there is no compute button — so the
 * card carrying both comparison columns IS the evidence that the entries
 * reached the back-calculation.
 */
async function selectTrainSetup(page: Page): Promise<void> {
  await page.locator('input[data-act="caustic-setup-mode"][value="train"]').check();
  const card = page.locator(".measurement-train-card");
  await expect(card).toBeVisible({ timeout: 60_000 });
  for (const [act, value] of TRAIN_SETUP) {
    const field = card.locator(`[data-act="${act}"]`);
    // The commit is the `change` event, and the accepted value is what the card
    // renders back from its draft — so the entry is retried until the card
    // shows it. A value the form refuses never appears and fails here by
    // timeout, which is the honest outcome for a refused entry.
    await expect(async () => {
      await field.fill(value);
      await field.dispatchEvent("change");
      await expect(field).toHaveValue(value, { timeout: 2_000 });
    }).toPass({ timeout: 20_000 });
  }
  await expect(card.locator('[data-beam="source"] tbody tr')).not.toHaveCount(0, { timeout: 60_000 });
}

/**
 * The direct handoff of the campaign's measured source ("directly measured").
 *
 * Stage 5c: the card now prepares the fresh contract for this campaign, and
 * with its axes unconfirmed - and, once declared, with 3 exposures per plane
 * where 6 are required - the model gate shuts the card's measurement-plane
 * adoption as well (scenario 4). The direct setup writes the SAME project
 * (the one handoff function behind both buttons) without the train card's
 * model gate, so the scenarios that need this measured source in a project
 * take it here. The fit is on review, so its release is given first.
 */
async function adoptDirectly(page: Page, lang: Lang = "en"): Promise<void> {
  const direct = page.locator('input[data-act="caustic-setup-mode"][value="direct"]');
  if (!(await direct.isChecked())) await direct.check();
  await expect(page.locator(".measurement-train-card")).toHaveCount(0);
  const review = page.locator('input[data-act="caustic-review-confirm"]');
  if ((await review.count()) > 0 && (await review.isVisible()) && !(await review.isChecked())) await review.check();
  const adopt = page.locator('button[data-act="caustic-handoff"]');
  await expect(adopt).toBeEnabled({ timeout: 30_000 });
  await adopt.click();
  await expect(page.getByText(WORDS[lang].handoffDone, { exact: true })).toBeVisible({ timeout: 30_000 });
}

/**
 * The card's repeat report: one line per plane, as the package counted it -
 * 3 distinct usable observations where 6 are required for the three-repeat
 * stack, all 6 for the C1 stack.
 */
async function expectRepeatLines(card: Locator, lang: Lang, distinct: 3 | 6 = 3): Promise<void> {
  const suffix = distinct === 6 ? WORDS[lang].repeatLineSuffixSix : WORDS[lang].repeatLineSuffix;
  const lines = card.locator('[data-role="repeat-line"]');
  await expect(lines).toHaveCount(12, { timeout: 30_000 });
  for (const text of await lines.allInnerTexts()) {
    const line = text.replace(/\s+/g, " ").trim();
    expect(line.startsWith(WORDS[lang].repeatLinePrefix), `repeat line in ${lang}: ${line}`).toBe(true);
    expect(line.endsWith(suffix), `repeat line in ${lang}: ${line}`).toBe(true);
  }
}

/** The blocked-reason element as one line of text ("" when the card shows none). */
async function blockedReasonText(card: Locator): Promise<string> {
  const element = card.locator('[data-role="blocked-reason"]');
  if ((await element.count()) === 0) return "";
  return (await element.innerText()).replace(/\s+/g, " ").trim();
}

/** The codes of the recovery notices on the card, in their order. */
async function noticeCodes(card: Locator): Promise<string[]> {
  return card.locator(".recovery-warning").evaluateAll((els) => els.map((el) => el.getAttribute("data-code") ?? ""));
}

/** A result note of the caustic tab (the side column prints the latest one). */
function causticNote(page: Page, text: string): Locator {
  return page.locator(".caustic-side .mf-note").filter({ hasText: text });
}

/**
 * Save the campaign bundle through a real download.
 *
 * An adoption plans the propagation of the new source a moment later, and
 * while that run holds the progress bar the export refuses by name instead of
 * writing (main.ts R13). So the export waits for a free bar and tries again if
 * the run started in between; the file is the one the browser really saved.
 */
async function exportBundle(page: Page, path: string): Promise<Buffer> {
  const exportButton = page.locator('button[data-act="caustic-bundle-export"]');
  let saved: Download | null = null;
  await expect(async () => {
    await expect(page.locator(".caustic-progress")).toHaveCount(0, { timeout: 10_000 });
    const pending = page.waitForEvent("download", { timeout: 10_000 });
    await exportButton.click();
    saved = await pending;
  }).toPass({ timeout: 300_000 });
  const download = saved as Download | null;
  if (download === null) throw new Error("the bundle export produced no download");
  expect(download.suggestedFilename()).toMatch(/\.mfbundle$/);
  await download.saveAs(path);
  return readFileSync(path);
}

/**
 * The rows of one comparison column, keyed by their own label.
 *
 * The four physical labels (w₀, D4σ,₀, z₀, z_R) are identical in both
 * languages, so the same reader serves the English and the German run.
 */
async function columnRows(column: Locator): Promise<Record<string, [string, string]>> {
  return column.evaluate((el) => {
    const out: Record<string, [string, string]> = {};
    for (const row of el.querySelectorAll("tbody tr")) {
      const cells = row.querySelectorAll("td");
      if (cells.length < 3) continue;
      const label = (cells[0].textContent ?? "").replace(/\s+/g, " ").trim();
      out[label] = [(cells[1].textContent ?? "").trim(), (cells[2].textContent ?? "").trim()];
    }
    return out;
  });
}

/**
 * A number the interface printed.
 *
 * The views group digits with a narrow no-break space and put an em dash where
 * they have no value at all, so anything that is not part of a number is
 * dropped and an empty rest fails loudly instead of quietly reading as zero.
 */
function numeric(raw: string): number {
  const cleaned = raw.replace(/[^0-9.,eE+-]/g, "").replace(",", ".");
  const value = cleaned === "" ? Number.NaN : Number(cleaned);
  expect(Number.isFinite(value), `"${raw}" must be a number the card printed`).toBe(true);
  return value;
}

/**
 * How far two printings of one WIDTH may differ: the display rounding of BOTH
 * renderers, added because neither of them is the reference.
 */
function widthDisplayToleranceMm(value: number): number {
  const halfCard = 0.5 * 10 ** -WIDTH_CARD_DECIMALS;
  const halfField = 0.5 * 10 ** (Math.floor(Math.log10(Math.abs(value))) - (WIDTH_FIELD_SIGNIFICANT_DIGITS - 1));
  return halfCard + halfField;
}

/**
 * The claim of these scenarios is that both paths hand the SAME width to the
 * beamline, so the two printed values may differ by display rounding and by
 * nothing else. A tighter matcher (the old `toBeCloseTo(..., 6)`) demanded a
 * thousandth of the coarser display's last place and failed on rounding alone:
 * with an unrounded 1.23456 mm the card prints 1.2346 and the field 1.235.
 */
function expectSameWidth(printed: string, other: string, what: string): void {
  const a = numeric(printed);
  const b = numeric(other);
  const tolerance = widthDisplayToleranceMm(a);
  expect(
    Math.abs(a - b),
    `${what}: ${printed} vs ${other} must agree within the display rounding of both renderers (±${tolerance} mm)`,
  ).toBeLessThanOrEqual(tolerance);
}

/** The source-definition side of the beamline tab: the beam the simulation starts from. */
async function beamFields(page: Page): Promise<Record<string, string>> {
  return page.evaluate(() => {
    const out: Record<string, string> = {};
    for (const key of ["wl", "pw", "d4x", "d4y", "mzx", "mzy", "mm2x", "mm2y"]) {
      const el = document.querySelector(`input[data-k="${key}"]`);
      out[key] = el instanceof HTMLInputElement ? el.value : "";
    }
    return out;
  });
}

/**
 * What the target beamline IS — ids, order and the numbers that define each
 * element — read from the component strip and from the z column of the result
 * list. The aperture-margin cell of a result row is deliberately left out: it is
 * a function of the SOURCE, so it is allowed to change when a new source lands,
 * while everything read here is not.
 */
async function beamlineDefinition(page: Page): Promise<{ chips: string[]; rows: string[] }> {
  return page.evaluate(() => ({
    chips: [...document.querySelectorAll('.beamline-chip-strip button[data-act="comp-select"]')].map((el) =>
      `${el.getAttribute("data-arg") ?? ""} :: ${(el.textContent ?? "").replace(/\s+/g, " ").trim()}`,
    ),
    rows: [...document.querySelectorAll(".wb-results .mini-row")].map((el) =>
      [...(el.querySelector(":scope > div")?.querySelectorAll(":scope > span") ?? [])]
        .map((span) => (span.textContent ?? "").replace(/\s+/g, " ").trim())
        .join(" | "),
    ),
  }));
}

/**
 * The drawn envelope of the beamline run.
 *
 * The plot is generated from the same simulation as the result cards, so it is
 * the second half of "the same numbers": identical sources through an identical
 * beamline must draw identical path data, character for character.
 */
async function envelopePaths(page: Page): Promise<string[]> {
  return page.locator(".plot-svg path").evaluateAll((els) => els.map((el) => el.getAttribute("d") ?? ""));
}

/** The computed result of the beamline run: one entry per output waist. */
async function outputWaists(page: Page): Promise<string[]> {
  return page
    .locator(".wb-results .mini-card")
    .evaluateAll((els) => els.map((el) => (el.textContent ?? "").replace(/\s+/g, " ").trim()));
}

// ---------------------------------------------------------------------------
// Scenario 1 — the file round trip (the release gate)
// ---------------------------------------------------------------------------

test("a source survives a real download and re-upload without dragging the archived optic into the target beamline", async ({
  page,
}, testInfo) => {
  test.setTimeout(900_000);
  await openWorkbench(page);
  await campaignToFit(page);

  // The archive gets a beamline of its own, and it contains a lens that has
  // nothing to do with the target: the telescope preset's L1/L2. If the loader
  // ever carried an archived component list along, this is what would show up.
  await openTab(page, "beamline");
  await page.locator('button[data-act="preset"][data-arg="telescope"]').click();
  const archived = await beamlineDefinition(page);
  expect(archived.chips.map((chip) => chip.split(" :: ")[0])).toEqual(["drift-1", "L1", "drift-2", "L2", "drift-3"]);

  // Measurement → source at the measurement plane. Stage 5c: this campaign's
  // train card shuts both of its adoptions (scenario 4: the model gate), so
  // the measured source reaches the project through the direct setup - the
  // same handoff function and the same project write the card's measurement-
  // plane button uses. The claim under test is the file round trip of THAT
  // source, not which button put it into the project.
  await openTab(page, "caustic");
  await adoptDirectly(page);

  // Save the bundle — a real file, written by a real download event.
  const downloadPromise = page.waitForEvent("download");
  await page.locator('button[data-act="caustic-bundle-export"]').click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/\.mfbundle$/);
  const bundlePath = testInfo.outputPath("campaign.mfbundle");
  await download.saveAs(bundlePath);
  const bundleBytes = readFileSync(bundlePath);
  expect(bundleBytes.length).toBeGreaterThan(1000);
  // The archive writer stores its entries uncompressed (packages/caustic
  // bundle.ts, "STORE-only ZIP"), so the archived project is readable in the
  // bytes themselves. This is what makes the later absence assertion mean
  // something: the foreign lens demonstrably WAS in the file that was uploaded.
  const bundleText = bundleBytes.toString("utf8");
  for (const foreign of ARCHIVED_ONLY_OPTICS) {
    expect(bundleText, `${foreign} must be inside the archive`).toMatch(new RegExp(`"id":\\s*"${foreign}"`));
  }

  // The direct reference: the SAME source, adopted in the tab, standing in the
  // beamline the file will later be loaded into.
  await openTab(page, "beamline");
  await page.locator('button[data-act="preset"][data-arg="astig"]').click();
  await openTab(page, "caustic");
  await adoptDirectly(page);
  await openTab(page, "beamline");
  await expect(page.locator('input[data-k="d4x"]')).toBeVisible({ timeout: 30_000 });
  const directBeam = await beamFields(page);
  const directWaists = await outputWaists(page);
  const directEnvelope = await envelopePaths(page);
  expect(directWaists.length).toBeGreaterThan(0);
  expect(directEnvelope.length).toBeGreaterThan(0);
  // The direct adoption carries the campaign power into the source; the file
  // path is compared against this below.
  expect(directBeam.pw).not.toBe("");

  // ---- the round trip ----
  await page.reload();
  await openTab(page, "beamline");
  await page.locator('button[data-act="preset"][data-arg="astig"]').click();
  const targetBefore = await beamlineDefinition(page);
  expect(targetBefore.chips.map((chip) => chip.split(" :: ")[0])).toEqual(["drift-1", "CL1", "drift-2"]);

  // Both stops of the file path are `window.confirm`: which plane the file's
  // beam belongs to, and that the source wavelength is about to change under a
  // beamline whose refractive indices were frozen at the old one.
  const questions: string[] = [];
  page.on("dialog", async (dialog) => {
    questions.push(dialog.message());
    await dialog.accept();
  });

  const chooserPromise = page.waitForEvent("filechooser");
  await page.locator('button[data-act="caustic-source-from-file"]').click();
  const chooser = await chooserPromise;
  await chooser.setFiles(bundlePath);

  // The load is finished when the source kind has changed: the target preset
  // starts from an elliptical Gaussian, and only the loaded archive turns it
  // into a moment source. Waiting on that instead of on one of the numbers
  // being compared keeps the comparison below from waiting for its own answer.
  await expect(page.locator('button[data-act="kind"][data-arg="moment"]')).toHaveClass(/active/, { timeout: 60_000 });
  expect(questions.length, `the file path must ask both of its questions: ${JSON.stringify(questions)}`).toBe(2);
  expect(questions[0]).toContain("measurement plane");
  expect(questions[1]).toContain("wavelength");

  // The target beamline is untouched: same elements, same order, same ids, same
  // numbers — and the archived optic is nowhere in it.
  const targetAfter = await beamlineDefinition(page);
  expect(targetAfter.chips).toEqual(targetBefore.chips);
  expect(targetAfter.rows).toEqual(targetBefore.rows);
  const idsAfter = targetAfter.chips.map((chip) => chip.split(" :: ")[0]);
  for (const foreign of ARCHIVED_ONLY_OPTICS) {
    expect(idsAfter, `the archived optic ${foreign} must not reach the target beamline`).not.toContain(foreign);
  }
  // …and not under another name either: the element count is the one the target
  // had before the load.
  expect(idsAfter.length).toBe(targetBefore.chips.length);

  // The head job: the same source, once adopted directly and once loaded from
  // the file, computes the same beamline result. Both readings come out of the
  // same renderer over the same deterministic simulation, so the tolerance is
  // zero — any difference here is a difference in the source, not in rounding.
  const fileBeam = await beamFields(page);
  console.log(`[I4c] source adopted directly: ${JSON.stringify(directBeam)}`);
  console.log(`[I4c] source loaded from file:  ${JSON.stringify(fileBeam)}`);
  // The optical power is part of that claim now: the archive carries the power
  // the operator stated through interpretation and re-upload (the file path
  // used to drop it and left the field empty — that defect is fixed), so both
  // paths hand the SAME power into the same source field and the same renderer
  // prints the same characters. A difference here would mean the archive
  // silently dropped a number the operator typed.
  expect(fileBeam.pw).toBe(directBeam.pw);
  // The rest of the geometric source, one field at a time.
  expect(fileBeam.d4x).toBe(directBeam.d4x);
  expect(fileBeam.d4y).toBe(directBeam.d4y);
  expect(fileBeam.mzx).toBe(directBeam.mzx);
  expect(fileBeam.mzy).toBe(directBeam.mzy);
  expect(fileBeam.mm2x).toBe(directBeam.mm2x);
  expect(fileBeam.mm2y).toBe(directBeam.mm2y);
  expect(fileBeam.wl).toBe(directBeam.wl);
  const fileWaists = await outputWaists(page);
  expect(fileWaists).toEqual(directWaists);
  // …and the envelope drawn from that run, not only the numbers beside it.
  const fileEnvelope = await envelopePaths(page);
  console.log(`[I4c] envelope paths direct=${directEnvelope.length} fromFile=${fileEnvelope.length}`);
  expect(fileEnvelope).toEqual(directEnvelope);
});

// ---------------------------------------------------------------------------
// Scenario 2 — the direct path
// ---------------------------------------------------------------------------

test("the direct setup hands the campaign's own numbers to the beamline in one click", async ({ page }) => {
  test.setTimeout(600_000);
  await openWorkbench(page);
  await campaignToFit(page);

  // Read the campaign's measured numbers from the card that prints them, then
  // leave the train card again: the direct path is the one under test.
  await selectTrainSetup(page);
  const measured = await columnRows(page.locator('.measurement-train-card [data-beam="measured"]'));
  await page.locator('input[data-act="caustic-setup-mode"][value="direct"]').check();
  await expect(page.locator(".measurement-train-card")).toHaveCount(0);

  await openTab(page, "beamline");
  const before = await beamFields(page);
  expect(before.d4x, "the preset source is a plain Gaussian, so there is no moment field yet").toBe("");
  await openTab(page, "caustic");

  const review = page.locator('input[data-act="caustic-review-confirm"]');
  if ((await review.count()) > 0 && !(await review.isChecked())) await review.check();
  const adopt = page.locator('button[data-act="caustic-handoff"]');
  await expect(adopt).toBeEnabled({ timeout: 30_000 });
  await adopt.click();

  await openTab(page, "beamline");
  await expect(page.locator('button[data-act="kind"][data-arg="moment"]')).toHaveClass(/active/);
  const after = await beamFields(page);
  // One click later the beamline source IS the campaign result: the two
  // second-moment widths and the two beam quality factors the card printed.
  // The width crosses the two renderers, so it is compared with both display
  // resolutions (see expectSameWidth); the beam quality factor is printed by
  // both of them with four significant digits and is compared relatively.
  expectSameWidth(after.d4x, measured[ROW_WAIST_WIDTH][0], "second-moment width X at the target");
  expectSameWidth(after.d4y, measured[ROW_WAIST_WIDTH][1], "second-moment width Y at the target");
  const relM2x = Math.abs(numeric(after.mm2x) - numeric(measured[WORDS.en.qualityFactorRow][0])) / numeric(after.mm2x);
  expect(relM2x).toBeLessThanOrEqual(DISPLAY_ROUNDING_REL);
  await expect(page.locator(".wb-results .mini-card")).not.toHaveCount(0);
});

// ---------------------------------------------------------------------------
// Scenario 3 — the measurement train in English and in German
// ---------------------------------------------------------------------------

test("the measurement train says the same numbers in English and in German", async ({ page }) => {
  test.setTimeout(600_000);
  await openWorkbench(page);
  await campaignToFit(page);
  await selectTrainSetup(page);

  const card = page.locator(".measurement-train-card");
  await expect(card.locator('[data-beam="source"]')).toContainText(WORDS.en.sourceColumn);
  await expect(card.locator('[data-beam="measured"]')).toContainText(WORDS.en.measuredColumn);
  const englishSource = await columnRows(card.locator('[data-beam="source"]'));
  const englishMeasured = await columnRows(card.locator('[data-beam="measured"]'));
  expect(Object.keys(englishSource).length).toBeGreaterThan(0);

  // Stage 5c: the card prepares the fresh contract and says what it still
  // lacks, in English: the unconfirmed model and the package's repeat count
  // per plane. The measurement-plane adoption is shut by that model block, and
  // since Sol condition (e) the button says so itself: it is disabled, and the
  // beamline keeps its source.
  await expect(card.locator('[data-role="blocked-reason"]')).toContainText(WORDS.en.modelUnconfirmed);
  await expectRepeatLines(card, "en");
  await expect(card.locator('[data-act="caustic-train-adopt-measured"]')).toBeDisabled();
  await openTab(page, "beamline");
  expect((await beamFields(page)).d4x, "a shut adoption must leave the preset's Gaussian source").toBe("");
  await openTab(page, "caustic");

  await switchLanguage(page, "de");
  await expect(card.locator('[data-beam="source"]')).toContainText(WORDS.de.sourceColumn);
  await expect(card.locator('[data-beam="measured"]')).toContainText(WORDS.de.measuredColumn);
  const germanSource = await columnRows(card.locator('[data-beam="source"]'));
  const germanMeasured = await columnRows(card.locator('[data-beam="measured"]'));

  // The language changes the words, never the physics: the back-calculated
  // numbers must be character-for-character the ones the English run printed
  // (same renderer, same state — tolerance zero).
  for (const label of [ROW_WAIST_RADIUS, ROW_WAIST_WIDTH, ROW_WAIST_POSITION]) {
    expect(germanSource[label], `recovered ${label} must not depend on the language`).toEqual(englishSource[label]);
    expect(germanMeasured[label], `measured ${label} must not depend on the language`).toEqual(englishMeasured[label]);
  }

  // The same statements in German, with real umlauts and no English fallback;
  // the language changes no verdict, so the measurement-plane button stays shut.
  await expect(card.locator('[data-role="blocked-reason"]')).toContainText(WORDS.de.modelUnconfirmed);
  await expectRepeatLines(card, "de");
  await expect(card.locator('[data-act="caustic-train-adopt-measured"]')).toBeDisabled();

  // The German run finishes the core path in German - through the direct
  // setup, which the model gate of the card does not guard - and the beamline
  // source is the measured width the German card printed (the same characters
  // the English card printed, see above).
  await adoptDirectly(page, "de");
  await openTab(page, "beamline");
  const beam = await beamFields(page);
  expectSameWidth(beam.d4x, germanMeasured[ROW_WAIST_WIDTH][0], "adopted width, German run");
  expectSameWidth(beam.d4y, germanMeasured[ROW_WAIST_WIDTH][1], "adopted width Y, German run");
});

// ---------------------------------------------------------------------------
// Scenario 4 — a source that cannot be adopted
// ---------------------------------------------------------------------------

test("a source the gate refuses cannot be adopted: incomplete declarations and too few repeats shut both card adoptions, and the direct setup stays the named alternative", async ({
  page,
}) => {
  test.setTimeout(600_000);
  await openWorkbench(page);
  await campaignToFit(page);
  await selectTrainSetup(page);

  const card = page.locator(".measurement-train-card");
  const adoptSource = card.locator('[data-act="caustic-train-adopt-source"]');
  const adoptMeasured = card.locator('[data-act="caustic-train-adopt-measured"]');
  const blockedReason = card.locator('[data-role="blocked-reason"]');
  const reasonText = async (): Promise<string> => (await blockedReason.innerText()).replace(/\s+/g, " ").trim();

  // The recovered column is filled — the refusal is about the ADOPTION, not
  // about the calculation — and the button that would release it is shut.
  const source = await columnRows(card.locator('[data-beam="source"]'));
  expect(Object.keys(source).length).toBeGreaterThan(0);
  console.log(`[I4c] recovered column: ${JSON.stringify(source)}`);
  await expect(adoptSource).toBeDisabled();

  // The shut button names WHY (finding C3), next to the button. Stage 5c (plan
  // row I): the card prepares the fresh contract from the fit's own order, so
  // the refusal is no longer the missing sampling declaration but the
  // declarations the operator has not made yet - the dependence of the extra
  // geometry errors and the axis model - and, as the gate's own reason, the
  // three exposures per plane where six are required.
  await expect(blockedReason).toBeVisible({ timeout: 30_000 });
  const undeclared = await reasonText();
  console.log(`[I4c] blocked-reason text before the declarations: ${JSON.stringify(undeclared)}`);
  expect(undeclared).toContain(WORDS.en.dependenceUnspecified);
  expect(undeclared).toContain(WORDS.en.modelUnconfirmed);
  expect(undeclared).toContain(WORDS.en.insufficientRepeats);
  expect(undeclared).not.toContain(WORDS.en.samplingMissing);
  await expectRepeatLines(card, "en");
  // The notices are the other list, and they are not a substitute for it.
  console.log(`[I4c] notices while the source release is shut: ${JSON.stringify(await noticeCodes(card))}`);

  // An unconfirmed axis model is a model block (stage 4): it shuts the
  // measurement-plane adoption too, and since Sol condition (e) the button
  // shows it - disabled next to its reason - instead of refusing only on click.
  // The handler keeps its refusal as the second guard (unit tests).
  await openTab(page, "beamline");
  const before = await beamFields(page);
  expect(before.d4x, "the preset source is a plain Gaussian, so there is no moment field yet").toBe("");
  await openTab(page, "caustic");
  await expect(adoptSource).toBeDisabled();
  await expect(adoptMeasured).toBeDisabled();

  // The three declarations, each through its own control on the card.
  await card.locator('[data-act="caustic-train-declare-axes"]').check();
  await card.locator('[data-act="caustic-train-geometry-dependence"][value="independent"]').check();
  await card.locator('[data-act="caustic-train-measurement-independence"]').check();
  await expect(card.locator('[data-act="caustic-train-declare-axes"]')).toBeChecked();
  await expect(card.locator('[data-act="caustic-train-measurement-independence"]')).toBeChecked();
  // The dependence and the axes are stated now, so neither is named any more.
  // What stays is the concrete cause (Sol condition e): this stack has 3
  // exposures per plane where 6 distinct usable observations are required -
  // the reason says so, not "model not established", and the repeat report
  // says so plane by plane. It is still a model block: both card adoptions
  // stay shut.
  await expect(blockedReason).not.toContainText(WORDS.en.dependenceUnspecified, { timeout: 30_000 });
  const declared = await reasonText();
  console.log(`[I4c] blocked-reason text after the declarations: ${JSON.stringify(declared)}`);
  expect(declared).toContain(WORDS.en.insufficientRepeats);
  expect(declared).not.toContain(WORDS.en.modelUnconfirmed);
  await expectRepeatLines(card, "en");
  await expect(adoptSource).toBeDisabled();
  await expect(adoptMeasured).toBeDisabled();
  await openTab(page, "beamline");
  expect(await beamFields(page), "a shut measurement-plane adoption changed the beamline source").toEqual(before);
  await openTab(page, "caustic");

  // The same verdict in German: the concrete cause with its real umlauts,
  // never the blanket sentence, and the same two shut buttons.
  await switchLanguage(page, "de");
  await expect(blockedReason).toContainText(WORDS.de.insufficientRepeats, { timeout: 30_000 });
  const declaredDe = await reasonText();
  console.log(`[I4c] blocked-reason text after the declarations (de): ${JSON.stringify(declaredDe)}`);
  expect(declaredDe).not.toContain(WORDS.de.modelUnconfirmed);
  await expectRepeatLines(card, "de");
  await expect(adoptSource).toBeDisabled();
  await expect(adoptMeasured).toBeDisabled();
  await switchLanguage(page, "en");

  // The named alternative is the direct setup. It adopts a beam at the
  // MEASURED waist position, not at the back-calculated one — the two differ,
  // which is what makes this an alternative and not a quiet substitute.
  const measured = await columnRows(card.locator('[data-beam="measured"]'));
  console.log(`[I4c] measured column: ${JSON.stringify(measured)}`);
  expect(numeric(measured[ROW_WAIST_POSITION][0])).not.toBeCloseTo(numeric(source[ROW_WAIST_POSITION][0]), 3);
  await adoptDirectly(page);

  await openTab(page, "beamline");
  const beam = await beamFields(page);
  console.log(`[I4c] beam after the measurement-plane adoption: ${JSON.stringify(beam)}`);
  // The width settles which of the two beams landed: the adopted one is the
  // measured width within the display rounding of both renderers, and the
  // back-calculated source standing next to it is several times wider.
  expectSameWidth(beam.d4x, measured[ROW_WAIST_WIDTH][0], "adopted second-moment width X");
  expectSameWidth(beam.d4y, measured[ROW_WAIST_WIDTH][1], "adopted second-moment width Y");
  const widthRatio = numeric(source[ROW_WAIST_WIDTH][0]) / numeric(beam.d4x);
  expect(widthRatio, "the recovered source must be a visibly different beam").toBeGreaterThan(2);
  // Both axes are carried into the beamline frame by the SAME campaign
  // reference plane. That shared offset is the check, because the interface
  // prints the campaign z in the campaign frame and the beam z in the
  // beamline frame and never prints the plane itself.
  const offsetX = numeric(beam.mzx) - numeric(measured[ROW_WAIST_POSITION][0]);
  const offsetY = numeric(beam.mzy) - numeric(measured[ROW_WAIST_POSITION][1]);
  expect(offsetX).toBeCloseTo(offsetY, 4);
});

// ---------------------------------------------------------------------------
// Scenario 5 — a file that carries no source
// ---------------------------------------------------------------------------

test("a file that carries no source changes nothing in the beamline it was offered to", async ({ page }) => {
  test.setTimeout(120_000);
  await openWorkbench(page);
  await openTab(page, "beamline");
  await page.locator('button[data-act="preset"][data-arg="telescope"]').click();
  const before = await beamlineDefinition(page);
  const beamBefore = await beamFields(page);
  const waistsBefore = await outputWaists(page);
  expect(before.chips.map((chip) => chip.split(" :: ")[0])).toEqual(["drift-1", "L1", "drift-2", "L2", "drift-3"]);

  // The campaign stack is a perfectly good measurement file and a perfectly
  // useless source archive. Offering it here must fail BEFORE anything is
  // assigned — atomicity is the claim, so the check is that the beam, the
  // beamline and the computed result are the ones from a moment ago.
  const chooserPromise = page.waitForEvent("filechooser");
  await page.locator('button[data-act="caustic-source-from-file"]').click();
  const chooser = await chooserPromise;
  await chooser.setFiles(join(FIXTURES_DIR, STACK));

  await openTab(page, "caustic");
  await expect(page.locator(".caustic-side .warn-box-line, .warn-box-line").first()).toBeVisible({ timeout: 30_000 });
  await openTab(page, "beamline");
  expect(await beamFields(page)).toEqual(beamBefore);
  expect(await beamlineDefinition(page)).toEqual(before);
  expect(await outputWaists(page)).toEqual(waistsBefore);
});

// ---------------------------------------------------------------------------
// Scenario 6 — the fresh path C1 with a release, in English and in German
// ---------------------------------------------------------------------------
//
// Stage 5c, Sol conditions (f)/(h): the positive browser run. The C1 stack
// carries six distinct exposures per plane and a measured noise scale, so the
// model gate can decide - and with the axes declared on compatible evidence it
// decides "conditionally established" instead of refusing. Everything below
// is the operator's own path: the fit in the interface (so the card holds the
// fit order it was computed from), the train setup, the three declarations,
// the diagnosis, the existing review checkbox, the adoption, the file on disk
// and both ways of reading it back. Each language runs the whole path.

for (const lang of ["en", "de"] as const) {
  test(`C1 (${lang}): six real repeats and the stated assumptions release the back-calculated source after review, and it survives the bundle round trip`, async ({
    page,
  }, testInfo) => {
    test.setTimeout(1_200_000);
    const W = WORDS[lang];
    const started = Date.now();
    const lap = (): string => `${((Date.now() - started) / 1000).toFixed(1)} s`;
    await openWorkbench(page);
    await switchLanguage(page, lang);

    // Upload, observe and fit in the interface: 72 frames, 12 planes.
    await campaignToFit(page, STACK_SIX_REPEATS);
    console.log(`[C1 ${lang}] fit on screen after ${lap()}`);

    // The project gets a beamline of its own with two lenses the measurement
    // optic has nothing to do with (the telescope preset, as in scenario 1).
    // The measurement lens of the train must never join it.
    await openTab(page, "beamline");
    await page.locator('button[data-act="preset"][data-arg="telescope"]').click();
    const projectBeamline = await beamlineDefinition(page);
    expect(projectBeamline.chips.map((chip) => chip.split(" :: ")[0])).toEqual(["drift-1", "L1", "drift-2", "L2", "drift-3"]);
    await openTab(page, "caustic");
    await selectTrainSetup(page);

    const card = page.locator(".measurement-train-card");
    const adoptSource = card.locator('[data-act="caustic-train-adopt-source"]');
    const adoptMeasured = card.locator('[data-act="caustic-train-adopt-measured"]');
    const review = card.locator('[data-act="caustic-train-review-confirm"]');
    const declarationsBlock = card.locator('[data-role="recovery-declarations"]');
    const planeNotice = card.locator('.recovery-warning[data-code="CAUSTIC_SOURCE_AT_MEASUREMENT_PLANE"]');

    // Before the declarations: six distinct usable observations on every
    // plane, so the repeats are no reason any more - the missing statements
    // are, and the unconfirmed axes are a model block that shuts both buttons.
    await expect(declarationsBlock).toHaveAttribute("data-mode", "fresh");
    await expectRepeatLines(card, lang, 6);
    const undeclared = await blockedReasonText(card);
    console.log(`[C1 ${lang}] blocked-reason text before the declarations: ${JSON.stringify(undeclared)}`);
    expect(undeclared).toContain(W.dependenceUnspecified);
    expect(undeclared).toContain(W.modelUnconfirmed);
    expect(undeclared).not.toContain(W.insufficientRepeats);
    await expect(adoptSource).toBeDisabled();
    await expect(adoptMeasured).toBeDisabled();
    await expect(review).toHaveCount(0);

    // The three declarations, each through its own control on the card.
    await card.locator('[data-act="caustic-train-declare-axes"]').check();
    await card.locator('[data-act="caustic-train-geometry-dependence"][value="independent"]').check();
    await card.locator('[data-act="caustic-train-measurement-independence"]').check();
    await expect(card.locator('[data-act="caustic-train-declare-axes"]')).toBeChecked();
    await expect(card.locator('[data-act="caustic-train-geometry-dependence"][value="independent"]')).toBeChecked();
    await expect(card.locator('[data-act="caustic-train-measurement-independence"]')).toBeChecked();

    // The diagnosis of the declared contract: no refusal is left, only the two
    // review reasons - the conditionally established model and the
    // conditioning. The review checkbox appears, the source waits for it, and
    // the measurement plane is allowed now.
    await expect(card.locator('[data-role="blocked-reason"]')).not.toContainText(W.modelUnconfirmed, { timeout: 30_000 });
    const declared = await blockedReasonText(card);
    console.log(`[C1 ${lang}] blocked-reason text after the declarations: ${JSON.stringify(declared)}`);
    expect(declared).toContain(W.modelReview);
    expect(declared).toContain(W.conditioningReview);
    expect(declared).not.toContain(W.dependenceUnspecified);
    expect(declared).not.toContain(W.insufficientRepeats);
    await expectRepeatLines(card, lang, 6);
    await expect(review).toBeVisible();
    await expect(review).not.toBeChecked();
    await expect(adoptSource).toBeDisabled();
    await expect(adoptMeasured).toBeEnabled();
    const source = await columnRows(card.locator('[data-beam="source"]'));
    const measured = await columnRows(card.locator('[data-beam="measured"]'));
    console.log(`[C1 ${lang}] recovered column: ${JSON.stringify(source)}`);
    console.log(`[C1 ${lang}] measured column: ${JSON.stringify(measured)}`);
    console.log(`[C1 ${lang}] notices of the diagnosis: ${JSON.stringify(await noticeCodes(card))}`);

    // "Use at the measurement plane" on this campaign: allowed, noted, and the
    // card says where that beam stands.
    await adoptMeasured.click();
    await expect(causticNote(page, W.measuredAdoptedNote)).toBeVisible({ timeout: 30_000 });
    await expect(planeNotice).toHaveCount(1);
    await expect(planeNotice).toContainText(W.planeNotice);
    await openTab(page, "beamline");
    await expect(page.locator('button[data-act="kind"][data-arg="moment"]')).toHaveClass(/active/);
    const atPlane = await beamFields(page);
    console.log(`[C1 ${lang}] beam at the measurement plane: ${JSON.stringify(atPlane)}`);
    expectSameWidth(atPlane.d4x, measured[ROW_WAIST_WIDTH][0], "measurement-plane width X");
    expectSameWidth(atPlane.d4y, measured[ROW_WAIST_WIDTH][1], "measurement-plane width Y");
    await openTab(page, "caustic");

    // The existing review checkbox releases the source; adopting it writes
    // the back-calculated beam, and the card turns to the archived contract.
    await review.check();
    await expect(adoptSource).toBeEnabled({ timeout: 30_000 });
    await adoptSource.click();
    await expect(causticNote(page, W.sourceAdoptedNote)).toBeVisible({ timeout: 30_000 });
    await expect(card.locator('[data-beam="source"]')).toContainText(W.sourceColumnAdopted);
    await expect(adoptSource).toBeDisabled();
    await expect(declarationsBlock).toHaveAttribute("data-mode", "archive");
    await expect(card.locator('[data-role="archived-declarations-title"]')).toHaveText(W.archivedTitle);
    // The measurement-plane notice described the beam that was replaced.
    await expect(planeNotice).toHaveCount(0);
    console.log(`[C1 ${lang}] notices after the source adoption: ${JSON.stringify(await noticeCodes(card))}`);
    await openTab(page, "beamline");
    await expect(page.locator('button[data-act="kind"][data-arg="moment"]')).toHaveClass(/active/);
    const adoptedBeam = await beamFields(page);
    const adoptedBeamline = await beamlineDefinition(page);
    console.log(`[C1 ${lang}] adopted source: ${JSON.stringify(adoptedBeam)}`);
    expectSameWidth(adoptedBeam.d4x, source[ROW_WAIST_WIDTH][0], "adopted back-calculated width X");
    expectSameWidth(adoptedBeam.d4y, source[ROW_WAIST_WIDTH][1], "adopted back-calculated width Y");
    expect(numeric(adoptedBeam.d4x) / numeric(atPlane.d4x), "the source is not the measurement-plane beam").toBeGreaterThan(2);
    // The measurement optic is no part of the beamline: the project's own
    // beamline is exactly the one it had before the adoption.
    expect(adoptedBeamline.chips).toEqual(projectBeamline.chips);
    expect(adoptedBeamline.rows).toEqual(projectBeamline.rows);
    await openTab(page, "caustic");

    // The bundle, saved through a real download. Its entries are stored
    // uncompressed, so the archived declarations are readable in the bytes.
    const bundlePath = testInfo.outputPath(`c1-${lang}.mfbundle`);
    const bundleBytes = await exportBundle(page, bundlePath);
    const bundleText = bundleBytes.toString("utf8");
    console.log(`[C1 ${lang}] bundle ${bundleBytes.length} bytes after ${lap()}`);
    expect(bundleText).toMatch(/"axes":\s*"lab-decoupled"/);
    expect(bundleText).toMatch(/"geometryDependence":\s*"independent"/);
    expect(bundleText).toMatch(/"measurementIndependenceConfirmed":\s*true/);

    // ---- read back 1: the campaign bundle in a fresh session ----
    // The project and the campaign come back; the card returns in archive
    // mode with the archived declarations read-only, the source is the one
    // that was adopted, and the beamline is the project's own.
    await page.reload();
    await switchLanguage(page, lang);
    await openTab(page, "caustic");
    const importChooser = page.waitForEvent("filechooser");
    await page.locator('button[data-act="caustic-bundle-import"]').click();
    await (await importChooser).setFiles(bundlePath);
    await expect(causticNote(page, W.bundleImported)).toBeVisible({ timeout: 60_000 });
    await expect(card).toBeVisible({ timeout: 60_000 });
    await expect(declarationsBlock).toHaveAttribute("data-mode", "archive", { timeout: 30_000 });
    await expect(card.locator('[data-role="archived-declarations-title"]')).toHaveText(W.archivedTitle);
    const archivedAxes = card.locator('[data-role="declare-axes"] input[type="checkbox"]');
    const archivedIndependent = card.locator('[data-role="geometry-dependence"] input[type="radio"][value="independent"]');
    const archivedConfirmation = card.locator('[data-role="measurement-independence"] input[type="checkbox"]');
    for (const control of [archivedAxes, archivedIndependent, archivedConfirmation]) {
      await expect(control).toBeChecked();
      await expect(control).toBeDisabled();
    }
    await expect(card.locator('[data-act="caustic-train-declare-again"]')).toBeVisible();
    await expectRepeatLines(card, lang, 6);
    const reimported = await blockedReasonText(card);
    console.log(`[C1 ${lang}] blocked-reason text after the bundle import: ${JSON.stringify(reimported)}`);
    expect(reimported).toContain(W.modelReview);
    expect(reimported).not.toContain(W.modelUnconfirmed);
    await openTab(page, "beamline");
    await expect(page.locator('button[data-act="kind"][data-arg="moment"]')).toHaveClass(/active/, { timeout: 30_000 });
    expect(await beamFields(page), "the imported project changed the adopted source").toEqual(adoptedBeam);
    expect(await beamlineDefinition(page), "the imported project changed its beamline").toEqual(adoptedBeamline);

    // ---- read back 2: the file as a source for another beamline ----
    // The source lands in a beamline that never had the archive's lenses; the
    // target keeps its own elements and none of the archived ones joins it.
    await page.reload();
    await switchLanguage(page, lang);
    await openTab(page, "beamline");
    await page.locator('button[data-act="preset"][data-arg="astig"]').click();
    const targetBefore = await beamlineDefinition(page);
    expect(targetBefore.chips.map((chip) => chip.split(" :: ")[0])).toEqual(["drift-1", "CL1", "drift-2"]);
    const questions: string[] = [];
    page.on("dialog", async (dialog) => {
      questions.push(dialog.message());
      await dialog.accept();
    });
    const sourceChooser = page.waitForEvent("filechooser");
    await page.locator('button[data-act="caustic-source-from-file"]').click();
    await (await sourceChooser).setFiles(bundlePath);
    await expect(page.locator('button[data-act="kind"][data-arg="moment"]')).toHaveClass(/active/, { timeout: 60_000 });
    console.log(`[C1 ${lang}] questions of the source load: ${JSON.stringify(questions)}`);
    // A released source needs no "measurement plane?" choice; at most the
    // wavelength of the target beamline is asked about.
    expect(questions.length).toBeLessThanOrEqual(1);
    const fileBeam = await beamFields(page);
    console.log(`[C1 ${lang}] source loaded from file: ${JSON.stringify(fileBeam)}`);
    expect(fileBeam, "the file carried another source than the adopted one").toEqual(adoptedBeam);
    const targetAfter = await beamlineDefinition(page);
    expect(targetAfter.chips).toEqual(targetBefore.chips);
    expect(targetAfter.rows).toEqual(targetBefore.rows);
    const idsAfter = targetAfter.chips.map((chip) => chip.split(" :: ")[0]);
    for (const foreign of ARCHIVED_ONLY_OPTICS) {
      expect(idsAfter, `the archived optic ${foreign} reached the target beamline`).not.toContain(foreign);
    }
    console.log(`[C1 ${lang}] done after ${lap()}`);
  });
}

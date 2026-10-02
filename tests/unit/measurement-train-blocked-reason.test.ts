// The blocked-source reason on the measurement-train card (finding C3).
//
// The card prints two columns of numbers and one button that can be shut. The
// reason for a shut button used to live ONLY inside an EMPTY source column, so
// an operator looking at two filled columns saw numbers and a grey button and
// no reason at all. These tests pin the reason to one element next to the
// button, in English and in German, and keep the numbers beside it.

import test from "node:test";
import assert from "node:assert/strict";
import { strings } from "../../apps/web/src/i18n.ts";
import { renderMeasurementTrainCard, type MeasurementTrainResultViewmodel } from "../../apps/web/src/views/measurement-train.ts";
import { initialMeasurementTrainDraft } from "../../apps/web/src/measurement-train-form.ts";
import { RECOVERY_CONTRACT_ARCHIVE_DAMAGED, RECOVERY_CONTRACT_ARCHIVE_FOREIGN, renderRecoveryReason } from "../../packages/api/src/index.ts";

/** The stable selector the card offers for "why is the source button shut". */
const BLOCKED_REASON_ROLE = 'data-role="blocked-reason"';

/** The shipped sentence the gate produces for a campaign without a declaration. */
const REASON_EN =
  "The sampling declaration of the measurement train is missing, so only the nominal diagnosis exists.";
const REASON_DE = "Die Ziehungserklärung der Messstrecke fehlt; es existiert nur die nominale Diagnose.";

/**
 * The card's state around a refused source: both columns are filled — the
 * refusal is about the ADOPTION, not about the calculation — and the adoption
 * gate answered "blocked".
 */
function cardVm(reason: string | undefined): MeasurementTrainResultViewmodel {
  return {
    measured: {
      x: { w0Mm: 0.00844256565145702, d4sigmaMm: 0.01688513130291404, z0Mm: 25.016037, m2: 1.0 },
      y: { w0Mm: 0.00844256565145702, d4sigmaMm: 0.01688513130291404, z0Mm: 25.016037, m2: 1.0 },
    },
    recovered: {
      x: { w0Mm: 1.0, d4sigmaMm: 2.0, z0Mm: 0.0, m2: 1.0 },
      y: { w0Mm: 1.0, d4sigmaMm: 2.0, z0Mm: 0.0, m2: 1.0 },
    },
    adopted: false,
    adoptableAsSource: false,
    stage: "blocked-as-source",
    ...(reason === undefined ? {} : { blockedReason: reason }),
  };
}

function occurrences(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1;
}

/**
 * The markup window of the element that carries the reason.
 *
 * The window starts at the marker and has to hold the heading and the sentence;
 * it cannot reach into a neighbouring element, because no other element of the
 * card carries this marker.
 */
function reasonElement(html: string): string {
  const at = html.indexOf(BLOCKED_REASON_ROLE);
  if (at < 0) assert.fail(`the card must render ${BLOCKED_REASON_ROLE}`);
  return html.slice(at, at + 900);
}

test("C3 EN: a filled source column and a shut button still name the reason", () => {
  const T = strings("en");
  const html = renderMeasurementTrainCard(T, initialMeasurementTrainDraft(), cardVm(REASON_EN));

  const element = reasonElement(html);
  assert.ok(element.includes(REASON_EN), "the element must carry the reason the viewmodel hands over");
  assert.ok(element.includes(T.causticFlowReviewTitle), "the block must use the shipped EN heading");

  // The numbers stay where they were: the gate refuses the adoption, not the
  // calculation, and the operator has to be able to read both.
  assert.ok(html.includes("1.0000"), "the recovered waist radius must stay on screen");
  assert.ok(html.includes("2.0000"), "the recovered second-moment width must stay on screen");
  assert.equal(occurrences(html, REASON_EN), 1, "the reason must be rendered exactly once");
});

test("C3 DE: the same block speaks German, with real umlauts, never the English sentence", () => {
  const T = strings("de");
  const html = renderMeasurementTrainCard(T, initialMeasurementTrainDraft(), cardVm(REASON_DE));

  const element = reasonElement(html);
  assert.ok(element.includes(REASON_DE), "the element must carry the German reason");
  assert.ok(element.includes(T.causticFlowReviewTitle), "the block must use the shipped DE heading");
  assert.ok(element.includes("Ziehungserklärung"), "the German reason must carry a real umlaut");
  assert.ok(!element.includes("Ziehungserklaerung"), "umlauts must not be transliterated as ae/oe/ue");
  assert.ok(!element.includes("sampling declaration"), "the German block must not fall back to English");
  assert.equal(occurrences(html, REASON_DE), 1, "the German reason must be rendered exactly once");
});

test("C3 counter-check: a released source carries no blocked-reason element", () => {
  const T = strings("en");
  const released: MeasurementTrainResultViewmodel = {
    ...cardVm(undefined),
    adoptableAsSource: true,
    stage: "footnote",
  };
  const html = renderMeasurementTrainCard(T, initialMeasurementTrainDraft(), released);
  assert.equal(
    html.includes(BLOCKED_REASON_ROLE),
    false,
    "an adoptable source must not be dressed up as refused",
  );
  assert.ok(html.includes("1.0000"), "the released card still prints the recovered column");
});

test("C3 empty source column: the reason still stands there, exactly once", () => {
  const T = strings("en");
  const vm: MeasurementTrainResultViewmodel = { ...cardVm(REASON_EN), recovered: null };
  const html = renderMeasurementTrainCard(T, initialMeasurementTrainDraft(), vm);

  const element = reasonElement(html);
  assert.ok(element.includes(REASON_EN), "an empty source column keeps naming the reason");
  assert.equal(
    occurrences(html, REASON_EN),
    1,
    "the reason must not be duplicated into the column and the button row",
  );
  // The column itself keeps saying that there is no recovery to show, and the
  // measurement's beam quality factor stays readable beside it.
  assert.ok(html.includes(T.trainRecoveryUnavailable), "the empty column still names the missing recovery");
  assert.ok(html.includes("1.000"), "the measurement's beam quality factor stays visible");
});

// Stage 5c, lane O: the refusals of the contract preparation join the same
// element. The sentences are the package's own (renderRecoveryReason through
// packages/api, the way main.ts renders them).

/**
 * The markup between the blocked-reason marker and the source button: the
 * element that carries the reasons, and nothing else of the card.
 */
function besideTheButtons(html: string): string {
  const at = html.indexOf(BLOCKED_REASON_ROLE);
  if (at < 0) assert.fail(`the card must render ${BLOCKED_REASON_ROLE}`);
  const button = html.indexOf('data-act="caustic-train-adopt-source"', at);
  assert.ok(button > at, "the reason element must stand directly before the adoption buttons");
  assert.ok(html.lastIndexOf("recovery-adoption-card", at) >= 0, "the reason element belongs to the adoption controls");
  return html.slice(at, button);
}

test("5c EN/DE: a contract refusal stands in the blocked-reason element exactly once, next to the buttons", () => {
  const cases = [
    { lang: "en", gate: REASON_EN },
    { lang: "de", gate: REASON_DE },
  ] as const;
  for (const { lang, gate } of cases) {
    const T = strings(lang);
    const contract = renderRecoveryReason(RECOVERY_CONTRACT_ARCHIVE_DAMAGED, lang);
    assert.notEqual(contract, RECOVERY_CONTRACT_ARCHIVE_DAMAGED, `${lang}: the package must ship a sentence for the refusal`);
    const vm: MeasurementTrainResultViewmodel = {
      ...cardVm(gate),
      contract: null,
      contractReasons: [contract],
      offerDeclareAgain: true,
    };
    const html = renderMeasurementTrainCard(T, initialMeasurementTrainDraft(), vm);
    const element = besideTheButtons(html);
    assert.ok(element.includes(contract), `${lang}: the contract refusal must stand in the reason element`);
    assert.ok(element.includes(gate), `${lang}: the gate's own reason stays beside it`);
    assert.equal(occurrences(html, contract), 1, `${lang}: the contract refusal must be rendered exactly once`);
    assert.equal(occurrences(html, gate), 1, `${lang}: the gate's reason must still be rendered exactly once`);
    assert.equal(occurrences(html, BLOCKED_REASON_ROLE), 1, `${lang}: there is one reason element, not a second one`);
    assert.equal(
      occurrences(html, 'data-act="caustic-train-declare-again"'),
      1,
      `${lang}: the refusal's way out stays on the card`,
    );
  }
});

test("5c: a contract sentence the gate's reason already carries is not printed twice", () => {
  const T = strings("en");
  const contract = renderRecoveryReason(RECOVERY_CONTRACT_ARCHIVE_DAMAGED, "en");
  // main.ts joins several gate reasons with " · "; the refusal may already be one of them.
  const vm: MeasurementTrainResultViewmodel = {
    ...cardVm(`${REASON_EN} · ${contract}`),
    contractReasons: [contract, contract, "  "],
  };
  const html = renderMeasurementTrainCard(T, initialMeasurementTrainDraft(), vm);
  assert.equal(occurrences(html, contract), 1, "a refusal named by the gate must not be repeated from the contract list");
  assert.ok(besideTheButtons(html).includes(contract), "it still stands beside the buttons");
});

test("5c: a contract refusal alone opens the element (no gate reason)", () => {
  const T = strings("de");
  const contract = renderRecoveryReason(RECOVERY_CONTRACT_ARCHIVE_DAMAGED, "de");
  const vm: MeasurementTrainResultViewmodel = { ...cardVm(undefined), recovered: null, contract: null, contractReasons: [contract] };
  const html = renderMeasurementTrainCard(T, initialMeasurementTrainDraft(), vm);
  assert.ok(besideTheButtons(html).includes(contract), "a refused contract names its reason next to the shut button");
  assert.equal(occurrences(html, contract), 1, "and names it exactly once");
  assert.ok(besideTheButtons(html).includes(T.causticFlowReviewTitle), "under the shipped DE heading");
});

test("5c counter-check: a non-blocking contract note never dresses a released source up as refused", () => {
  const T = strings("en");
  const note = renderRecoveryReason(RECOVERY_CONTRACT_ARCHIVE_FOREIGN, "en");
  const released: MeasurementTrainResultViewmodel = {
    ...cardVm(undefined),
    adoptableAsSource: true,
    stage: "footnote",
    contract: { origin: "fresh", archive: "foreign" },
    contractNotes: [note],
  };
  const html = renderMeasurementTrainCard(T, initialMeasurementTrainDraft(), released);
  assert.equal(html.includes(BLOCKED_REASON_ROLE), false, "a note is not a refusal");
  assert.equal(occurrences(html, note), 1, "the foreign archive is named once");
  const declarations = html.indexOf('data-role="recovery-declarations"');
  assert.ok(declarations >= 0 && html.indexOf(note) > declarations, "the note stands in the declarations block");
});

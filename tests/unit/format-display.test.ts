// apps/web/src/format.ts — the single number-to-text anchor of the workbench.
//
// Two layers are under test and the boundary between them is the point:
//
//   * `sigRaw` is what goes into an input field, a `data-arg`, a placeholder
//     and the CSV export. It must stay ASCII whatever the interface language
//     is, because `Number(...)` and spreadsheets read it back.
//   * `sig` and everything built on it is what a person reads. Decimal mark,
//     minus sign, digit grouping and exponent follow the language.
//
// The first block pins the rounding defect this file was built to remove: the
// old trailing-zero trim (`/\.?0+$/`) only fired when the run of zeros started
// at the decimal mark, so very ordinary values were padded with digits nobody
// measured — and the padding reached the CSV export too.

import test from "node:test";
import assert from "node:assert/strict";
import {
  GROUP_SPACE,
  MINUS,
  UNIT_SPACE,
  currentDisplayLang,
  decimalMark,
  fmtAxisTick,
  fmtFractionPercent,
  fmtInt,
  fmtMm,
  fmtPercent,
  fmtUm,
  fmtW,
  localizeNumber,
  setDisplayLang,
  sig,
  sigRaw,
  withUnit,
} from "../../apps/web/src/format.ts";
import { strings } from "../../apps/web/src/i18n.ts";

test("sigRaw trims padding zeros that toFixed added and keeps digits the value has", () => {
  // The four cases measured against the old implementation. Every one of them
  // claimed a precision the number does not carry.
  assert.equal(sigRaw(0.632, 4), "0.632"); // was "0.6320"
  assert.equal(sigRaw(1.5, 4), "1.5"); // was "1.500"
  assert.equal(sigRaw(12.3, 4), "12.3"); // was "12.30"
  assert.equal(sigRaw(5.2, 4), "5.2"); // was "5.200"
  assert.equal(sigRaw(25.4, 4), "25.4"); // was "25.40"
  // The one case the old trim DID handle, unchanged.
  assert.equal(sigRaw(1, 4), "1");

  // Digits that are really there stay.
  assert.equal(sigRaw(0.6324, 4), "0.6324");
  assert.equal(sigRaw(1.005, 4), "1.005");
  assert.equal(sigRaw(100.5, 4), "100.5");
  assert.equal(sigRaw(1.0004, 5), "1.0004");
  // An interior zero is not a trailing zero.
  assert.equal(sigRaw(1.204, 4), "1.204");
  // Rounding that genuinely lands on a whole number still prints as one.
  assert.equal(sigRaw(0.999999, 3), "1");
});

test("sigRaw keeps its guards: no value, zero, and the exponent bands", () => {
  assert.equal(sigRaw(undefined, 4), "—");
  assert.equal(sigRaw(Number.NaN, 4), "—");
  assert.equal(sigRaw(Number.POSITIVE_INFINITY, 4), "—");
  assert.equal(sigRaw(0, 4), "0");
  assert.equal(sigRaw(123456, 4), "1.23e5");
  assert.equal(sigRaw(0.00001234, 4), "1.23e-5");
});

test("localizeNumber carries the decimal mark, the minus and the grouping", () => {
  assert.equal(localizeNumber("1.5", "en"), "1.5");
  assert.equal(localizeNumber("1.5", "de"), "1,5");
  assert.equal(localizeNumber("-19.2", "de"), `${MINUS}19,2`);
  assert.equal(localizeNumber("-19.2", "en"), `${MINUS}19.2`);
  // Grouping starts at five digits and uses a narrow hard space in both
  // languages — a comma would read as a decimal mark on German.
  assert.equal(localizeNumber("1234", "de"), "1234");
  assert.equal(localizeNumber("54816", "de"), `54${GROUP_SPACE}816`);
  assert.equal(localizeNumber("1234567", "en"), `1${GROUP_SPACE}234${GROUP_SPACE}567`);
  // U-77: the machine exponent becomes a readable power of ten.
  assert.equal(localizeNumber("1.23e12", "de"), "1,23·10¹²");
  assert.equal(localizeNumber("1.23e-5", "en"), "1.23·10⁻⁵");
  // Anything that is not a plain number is handed back untouched.
  assert.equal(localizeNumber("—", "de"), "—");
  assert.equal(localizeNumber("∞", "de"), "∞");
  assert.equal(localizeNumber("auto", "de"), "auto");
});

test("the display language follows strings(), and the machine layer ignores it", () => {
  const restore = currentDisplayLang();
  try {
    strings("de");
    assert.equal(currentDisplayLang(), "de");
    assert.equal(decimalMark(), ",");
    assert.equal(sig(1.297, 4), "1,297");
    assert.equal(sig(-19.2, 3), `${MINUS}19,2`);
    // The CSV / input-field layer must NOT move with the language.
    assert.equal(sigRaw(1.297, 4), "1.297");
    assert.equal(sigRaw(-19.2, 3), "-19.2");

    strings("en");
    assert.equal(currentDisplayLang(), "en");
    assert.equal(sig(1.297, 4), "1.297");
    assert.equal(sigRaw(1.297, 4), "1.297");
  } finally {
    setDisplayLang(restore);
  }
});

test("withUnit joins value and unit with a hard space so the pair cannot break", () => {
  assert.equal(withUnit("207", "mm"), `207${UNIT_SPACE}mm`);
  assert.equal(withUnit("12", ""), "12");
  assert.equal(fmtMm(207, "de"), `207${UNIT_SPACE}mm`);
  assert.equal(fmtMm(0.06008, "de"), `60,1${UNIT_SPACE}µm`);
  assert.equal(fmtMm(undefined, "de"), "—");
  assert.equal(fmtUm(80, 3, "de"), `80${UNIT_SPACE}µm`);
  assert.equal(fmtUm(1500, 3, "de"), `1,5${UNIT_SPACE}mm`);
  assert.equal(fmtW(1500, "de"), `1,5${UNIT_SPACE}kW`);
  assert.equal(fmtW(undefined, "de"), "—");
});

test("fmtInt groups whole counts and never flips into an exponent", () => {
  assert.equal(fmtInt(42), "42");
  assert.equal(fmtInt(696), "696");
  assert.equal(fmtInt(54816), `54${GROUP_SPACE}816`);
  // sig(54816, 4) used to answer "5.48e4" here.
  assert.equal(fmtInt(120.3), "120");
  assert.equal(fmtInt(-2), `${MINUS}2`);
  assert.equal(fmtInt(undefined), "—");
  assert.equal(fmtInt(Number.NaN), "—");
});

test("one percent convention: value, hard space, sign", () => {
  assert.equal(fmtPercent(12.5, 3, "de"), `12,5${UNIT_SPACE}%`);
  assert.equal(fmtFractionPercent(0.125, 3, "en"), `12.5${UNIT_SPACE}%`);
  assert.equal(fmtFractionPercent(undefined, 3, "en"), "—");
  assert.equal(fmtPercent(Number.NaN, 3, "en"), "—");
});

test("fmtAxisTick gives every tick on one axis the same number of decimals", () => {
  // The caustic fit axis: step 0.117 for the observed radii. The axis used to
  // print the raw data values, so one axis carried "0.35 / 0.23 / 0.12".
  const step = 0.117;
  assert.deepEqual(
    [0.117, 0.234, 0.351].map((value) => fmtAxisTick(value, step, "en")),
    ["0.12", "0.23", "0.35"],
  );
  assert.deepEqual(
    [0.117, 0.234].map((value) => fmtAxisTick(value, step, "de")),
    ["0,12", "0,23"],
  );
  // A mirrored tick carries its own sign; the axis used to repeat the positive
  // label on the negative side ("0.5 / 0 / 0.5").
  assert.equal(fmtAxisTick(-0.5, 0.25, "en"), `${MINUS}0.50`);
  assert.equal(fmtAxisTick(0, 0.25, "en"), "0.00");
  // A coarse step drops the decimals instead of inventing them.
  assert.equal(fmtAxisTick(22.3, 10, "en"), "22");
  assert.equal(fmtAxisTick(Number.NaN, 1, "en"), "—");
});

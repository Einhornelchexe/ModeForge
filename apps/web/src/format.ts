// Display-only number formatting — the single place where a number becomes text.
//
// Two layers, and the split is the whole point:
//
//   * `sigRaw()` is the MACHINE layer: ASCII digits, ASCII minus, a dot as the
//     decimal mark, no grouping. It is what goes into an input field, a
//     `data-arg`, a placeholder and the CSV export — anything that is read back
//     by `Number(...)` or by a spreadsheet.
//   * `sig()` and everything built on it are the DISPLAY layer: the decimal
//     mark, the minus sign, the digit grouping and the exponent follow the
//     interface language. Before this file became the anchor, exactly one view
//     (the caustic tab) localized its numbers and invented the mechanism three
//     times over, so the same value read "1,297" in one card and "1.297" two
//     centimetres further on.
//
// The display language is module state instead of a parameter on ~120 call
// sites. `strings(lang)` in i18n.ts sets it, and that runs at the top of every
// render path, so the two cannot drift apart. Every display function still
// takes an explicit `lang` for tests and for the rare caller that formats for a
// language other than the current one.

export type DisplayLang = "en" | "de";

/** U+2212. The typographic minus, so a negative value looks the same everywhere. */
export const MINUS = "\u2212";
/** U+00A0. Holds a value and its unit on one line ("207 mm" never breaks). */
export const UNIT_SPACE = "\u00a0";
/** U+202F. Groups long integers without inventing a second decimal mark. */
export const GROUP_SPACE = "\u202f";

let displayLang: DisplayLang = "en";

/** Called by `strings()` in i18n.ts on every render; also usable directly in tests. */
export function setDisplayLang(lang: DisplayLang): void {
  displayLang = lang;
}

export function currentDisplayLang(): DisplayLang {
  return displayLang;
}

export function decimalMark(lang: DisplayLang = displayLang): string {
  return lang === "de" ? "," : ".";
}

const SUPERSCRIPT: Readonly<Record<string, string>> = {
  "0": "\u2070",
  "1": "\u00b9",
  "2": "\u00b2",
  "3": "\u00b3",
  "4": "\u2074",
  "5": "\u2075",
  "6": "\u2076",
  "7": "\u2077",
  "8": "\u2078",
  "9": "\u2079",
  "-": "\u207b",
};

function superscript(exponent: string): string {
  return [...exponent].map((ch) => SUPERSCRIPT[ch] ?? ch).join("");
}

/** Digit grouping starts at five digits, the usual scientific threshold. */
function groupDigits(digits: string): string {
  if (digits.length <= 4) return digits;
  let out = "";
  for (let i = digits.length; i > 0; i -= 3) {
    const start = Math.max(0, i - 3);
    out = digits.slice(start, i) + (out === "" ? "" : GROUP_SPACE + out);
  }
  return out;
}

/**
 * Turn one ASCII number string into its display form. Anything that is not a
 * plain number — an em dash, "∞", a word — is handed back untouched, so this is
 * safe to wrap around a value that may already be a placeholder.
 */
export function localizeNumber(text: string, lang: DisplayLang = displayLang): string {
  const match = /^([+-]?)(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/.exec(text);
  if (match === null) return text;
  const [, sign, intPart, fracPart, expPart] = match;
  let out = sign === "-" ? MINUS : "";
  out += groupDigits(intPart);
  if (fracPart !== undefined) out += decimalMark(lang) + fracPart;
  if (expPart !== undefined) out += `\u00b710${superscript(expPart.replace("+", ""))}`;
  return out;
}

/**
 * MACHINE form: `n` significant digits, ASCII throughout.
 *
 * The trailing-zero trim used to be `/\.?0+$/` with a callback, which only
 * removes the run of zeros when it starts at the decimal mark — so
 * `sig(0.632, 4)` returned "0.6320" and `sig(1.5, 4)` returned "1.500". Those
 * digits were not measured; they were padding from `toFixed`, and they reached
 * the CSV export as well. The two-step trim below removes only zeros that
 * follow a decimal mark, and then the bare dot if nothing is left after it.
 */
export function sigRaw(v: number | undefined, n = 3): string {
  if (v === undefined || !Number.isFinite(v)) return "—";
  if (v === 0) return "0";
  const abs = Math.abs(v);
  if (abs >= 1e5 || abs < 1e-4) return v.toExponential(2).replace("e+", "e");
  const digits = Math.max(0, n - 1 - Math.floor(Math.log10(abs)));
  return v
    .toFixed(Math.min(digits, 6))
    .replace(/(\.\d*?)0+$/, "$1")
    .replace(/\.$/, "");
}

/** DISPLAY form of `sigRaw` — decimal mark, minus, grouping and exponent per language. */
export function sig(v: number | undefined, n = 3, lang: DisplayLang = displayLang): string {
  return localizeNumber(sigRaw(v, n), lang);
}

/** A value and its unit, joined so the pair never breaks across two lines. */
export function withUnit(text: string, unit: string): string {
  return unit === "" ? text : `${text}${UNIT_SPACE}${unit}`;
}

/**
 * One tick label for a plot axis. Every tick on an axis gets the SAME number of
 * decimals, derived from the tick step — the axes used to print raw data values
 * ("0.35 / 0.23 / 0.12" next to "-22.3 / -13.4 / -4.45"), so the digit count
 * changed from tick to tick on one axis.
 */
export function fmtAxisTick(value: number, step: number, lang: DisplayLang = displayLang): string {
  if (!Number.isFinite(value)) return "—";
  const decimals =
    Number.isFinite(step) && Math.abs(step) > 0
      ? Math.min(6, Math.max(0, 1 - Math.floor(Math.log10(Math.abs(step)))))
      : 3;
  const fixed = value.toFixed(decimals);
  return localizeNumber(Number(fixed) === 0 ? (0).toFixed(decimals) : fixed, lang);
}

/** Whole counts — frames, pixels, draws — with grouping and without exponent flips. */
export function fmtInt(v: number | undefined): string {
  if (v === undefined || !Number.isFinite(v)) return "—";
  const rounded = Math.round(v);
  const digits = Math.abs(rounded).toFixed(0);
  return (rounded < 0 ? MINUS : "") + groupDigits(digits);
}

/** One percent convention for the whole workbench: value, hard space, "%". */
export function fmtPercent(v: number | undefined, n = 3, lang: DisplayLang = displayLang): string {
  if (v === undefined || !Number.isFinite(v)) return "—";
  return withUnit(sig(v, n, lang), "%");
}

/** Percent from a 0…1 fraction, so no call site has to remember the ×100. */
export function fmtFractionPercent(v: number | undefined, n = 3, lang: DisplayLang = displayLang): string {
  return v === undefined || !Number.isFinite(v) ? "—" : fmtPercent(v * 100, n, lang);
}

export function fmtMm(mm: number | undefined, lang: DisplayLang = displayLang): string {
  if (mm === undefined || !Number.isFinite(mm)) return "—";
  const abs = Math.abs(mm);
  if (abs >= 1000) return withUnit(sig(mm / 1000, 3, lang), "m");
  if (abs >= 1) return withUnit(sig(mm, 3, lang), "mm");
  if (abs >= 1e-3) return withUnit(sig(mm * 1000, 3, lang), "µm");
  return withUnit(sig(mm * 1e6, 3, lang), "nm");
}

/**
 * The same ladder as `fmtMm`, entered in µm. `views/image.ts` and
 * `views/caustic.ts` each carried their own two-branch version of this; both
 * now call here, so one length is scaled by one rule.
 */
export function fmtUm(um: number | undefined, n = 3, lang: DisplayLang = displayLang): string {
  if (um === undefined || !Number.isFinite(um)) return "—";
  return Math.abs(um) < 1000 ? withUnit(sig(um, n, lang), "µm") : withUnit(sig(um / 1000, n, lang), "mm");
}

export function fmtJ(j: number, lang: DisplayLang = displayLang): string {
  const abs = Math.abs(j);
  if (abs >= 1) return withUnit(sig(j, 3, lang), "J");
  if (abs >= 1e-3) return withUnit(sig(j * 1e3, 3, lang), "mJ");
  if (abs >= 1e-6) return withUnit(sig(j * 1e6, 3, lang), "µJ");
  if (abs >= 1e-9) return withUnit(sig(j * 1e9, 3, lang), "nJ");
  return withUnit(sig(j * 1e12, 3, lang), "pJ");
}

export function fmtW(w: number | undefined, lang: DisplayLang = displayLang): string {
  if (w === undefined || !Number.isFinite(w)) return "—";
  const abs = Math.abs(w);
  if (abs >= 1e12) return withUnit(sig(w / 1e12, 3, lang), "TW");
  if (abs >= 1e9) return withUnit(sig(w / 1e9, 3, lang), "GW");
  if (abs >= 1e6) return withUnit(sig(w / 1e6, 3, lang), "MW");
  if (abs >= 1e3) return withUnit(sig(w / 1e3, 3, lang), "kW");
  return withUnit(sig(w, 3, lang), "W");
}

export function fmtPerCm2(v: number | undefined, unit: string, lang: DisplayLang = displayLang): string {
  if (v === undefined || !Number.isFinite(v)) return "—";
  if (Math.abs(v) >= 1e4) return withUnit(localizeNumber(v.toExponential(2).replace("e+", "e"), lang), unit);
  return withUnit(sig(v, 3, lang), unit);
}

export function esc(value: unknown): string {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

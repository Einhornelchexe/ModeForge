// Caustic import from single images: natural file order, a z suggestion read
// from the file name, and the arithmetic of the "fill z sequence" helper.
// Pure and DOM-free. Deterministic on every machine: no locale-aware
// comparison, no Intl, no randomness.

const KNOWN_EXTENSIONS = [".ome.tiff", ".ome.tif", ".tiff", ".tif", ".png", ".pgm"] as const;

/** The file name without any directory part. */
function baseName(name: string): string {
  const slash = Math.max(name.lastIndexOf("/"), name.lastIndexOf("\\"));
  return slash >= 0 ? name.slice(slash + 1) : name;
}

/** Base name without a known image extension (case-insensitive). */
function stemOf(name: string): string {
  const base = baseName(name);
  const lower = base.toLowerCase();
  for (const ext of KNOWN_EXTENSIONS) {
    if (lower.endsWith(ext)) return base.slice(0, base.length - ext.length);
  }
  return base;
}

/** Comparison by Unicode code point, independent of the locale. */
function compareCodePoints(a: string, b: string): number {
  const pa = Array.from(a);
  const pb = Array.from(b);
  const n = Math.min(pa.length, pb.length);
  for (let i = 0; i < n; i += 1) {
    const ca = pa[i].codePointAt(0) as number;
    const cb = pb[i].codePointAt(0) as number;
    if (ca !== cb) return ca < cb ? -1 : 1;
  }
  return pa.length === pb.length ? 0 : pa.length < pb.length ? -1 : 1;
}

type NameToken = { digits: boolean; text: string };

function tokenize(stem: string): NameToken[] {
  const tokens: NameToken[] = [];
  const re = /[0-9]+|[^0-9]+/g;
  for (const match of stem.matchAll(re)) {
    const text = match[0];
    tokens.push({ digits: text.charCodeAt(0) >= 48 && text.charCodeAt(0) <= 57, text });
  }
  return tokens;
}

function stripLeadingZeros(digits: string): string {
  const stripped = digits.replace(/^0+/, "");
  return stripped === "" ? "0" : stripped;
}

function leadingZeroCount(tokens: readonly NameToken[]): number {
  let count = 0;
  for (const token of tokens) {
    if (token.digits) count += token.text.length - stripLeadingZeros(token.text).length;
  }
  return count;
}

function compareTokens(a: readonly NameToken[], b: readonly NameToken[]): number {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i += 1) {
    const ta = a[i];
    const tb = b[i];
    if (ta.digits && tb.digits) {
      const da = stripLeadingZeros(ta.text);
      const db = stripLeadingZeros(tb.text);
      if (da.length !== db.length) return da.length < db.length ? -1 : 1;
      const c = compareCodePoints(da, db);
      if (c !== 0) return c;
    } else if (ta.digits !== tb.digits) {
      return ta.digits ? -1 : 1;
    } else {
      const c = compareCodePoints(ta.text.toLowerCase(), tb.text.toLowerCase());
      if (c !== 0) return c;
    }
  }
  return a.length === b.length ? 0 : a.length < b.length ? -1 : 1;
}

/**
 * Natural order of two file names: digit runs compare by value (any length),
 * text compares case-insensitively by code point. Ties fall back to fewer
 * leading zeros, then to the full original name.
 */
export function compareNatural(a: string, b: string): number {
  const ta = tokenize(stemOf(a));
  const tb = tokenize(stemOf(b));
  const c = compareTokens(ta, tb);
  if (c !== 0) return c;
  const za = leadingZeroCount(ta);
  const zb = leadingZeroCount(tb);
  if (za !== zb) return za < zb ? -1 : 1;
  return compareCodePoints(a, b);
}

/** A stable permutation of indexes: `names[order[0]]` is the first file. */
export function naturalFileOrder(names: readonly string[]): number[] {
  const indexes = names.map((_, i) => i);
  indexes.sort((i, j) => compareNatural(names[i], names[j]) || i - j);
  return indexes;
}

// ---------------------------------------------------------------------------
// z from the file name

const Z_LIMIT_MM = 10000;
const NUM = String.raw`(\d+p\d+|\d+(?:[.,]\d+)?)`;
const UNIT = String.raw`(mm|cm|[uµμ]m)`;
const SIGN = String.raw`([+\-−])`;
const NOT_WORD = String.raw`[^\p{L}\p{N}]`;

// R1: a z marker, then an optional separator, an optional sign, the number and
// an optional unit. Nothing alphanumeric may follow, and no date-like tail.
const Z_MARKER_RE = new RegExp(
  String.raw`(^|${NOT_WORD})z[\s_=:]*${SIGN}?${NUM}(?:\s*${UNIT}(?![\p{L}\p{N}])|(?![\p{L}\p{N}])(?![-./,]\d))`,
  "giu",
);
const Z_MARKER_ATTEMPT_RE = new RegExp(String.raw`(^|[^\p{L}\p{N}])z[\s_=:]*[+\-−]*\d`, "iu");
// R2: no marker, but an explicit unit.
const UNIT_ONLY_RE = new RegExp(
  String.raw`(^|[^\p{L}\p{N}.])${SIGN}?${NUM}\s*${UNIT}(?![\p{L}\p{N}])`,
  "giu",
);

function unitFactorDivisor(unit: string | undefined): { mul: number; div: number } {
  if (unit === undefined || unit === "") return { mul: 1, div: 1 };
  const u = unit.toLowerCase();
  if (u === "cm") return { mul: 10, div: 1 };
  if (u === "mm") return { mul: 1, div: 1 };
  return { mul: 1, div: 1000 };
}

function roundSix(value: number): number {
  const rounded = Math.round(value * 1e6) / 1e6;
  return rounded === 0 ? 0 : rounded;
}

/** The value in mm, or null when it is not finite or out of range. */
function valueMm(sign: string | undefined, num: string, unit: string | undefined): number | null {
  const magnitude = Number(num.replace(/p/i, ".").replace(",", "."));
  if (!Number.isFinite(magnitude)) return null;
  const { mul, div } = unitFactorDivisor(unit);
  let value = (magnitude * mul) / div;
  if (sign === "-" || sign === "−") value = -value;
  if (!Number.isFinite(value) || Math.abs(value) > Z_LIMIT_MM) return null;
  return roundSix(value);
}

/**
 * A z suggestion in mm from a file name, by fixed rules, or null. Reads a z
 * marker (z-12.5mm, z_012p5, z=+3) or an explicit unit (-3.0mm, 250um); bare
 * numbers, dates and conflicting values give null. A suggestion only, never a
 * measurement.
 */
export function zFromFileName(name: string): number | null {
  const stem = stemOf(name);
  const results: Array<number | null> = [];
  for (const m of stem.matchAll(Z_MARKER_RE)) results.push(valueMm(m[2], m[3], m[4]));
  if (results.length === 0) {
    if (Z_MARKER_ATTEMPT_RE.test(stem)) return null;
    for (const m of stem.matchAll(UNIT_ONLY_RE)) {
      // A sign counts only at the start or after "_", a space or "=";
      // anywhere else "-" or "+" is just a separator and the value is positive.
      const signCounts = m[1] === "" || /^[\s_=]$/u.test(m[1]);
      results.push(valueMm(signCounts ? m[2] : undefined, m[3], m[4]));
    }
  }
  if (results.length === 0) return null;
  if (results.some((value) => value === null)) return null;
  const first = results[0] as number;
  return results.every((value) => value === first) ? first : null;
}

/**
 * The order in which a pass of picked files enters the table: by the z read
 * from the names (ascending, ties in natural name order) when EVERY name
 * carries one, otherwise purely in natural name order. A stable permutation.
 */
export function campaignFileOrder(names: readonly string[]): number[] {
  const zs = names.map((name) => zFromFileName(name));
  if (names.length === 0 || zs.some((z) => z === null)) return naturalFileOrder(names);
  const indexes = names.map((_, i) => i);
  indexes.sort((i, j) => (zs[i] as number) - (zs[j] as number) || compareNatural(names[i], names[j]) || i - j);
  return indexes;
}

// ---------------------------------------------------------------------------
// z sequence

/** The three z-sequence helper fields; their texts survive a blur of any other field. */
export const Z_SEQ_DRAFT_KEYS = ["causticSeqStart", "causticSeqStep", "causticSeqPer"] as const;

/** The draft map after a blur: everything cleared except the z-sequence helper texts. */
export function draftsAfterBlur(drafts: Readonly<Record<string, string>>): Record<string, string> {
  const kept: Record<string, string> = {};
  for (const key of Z_SEQ_DRAFT_KEYS) {
    if (drafts[key] !== undefined) kept[key] = drafts[key];
  }
  return kept;
}

export type ZSequenceOptions = { startMm: number; stepMm: number; perPlane: number };
export type ZSequenceProblem = "start" | "step" | "per-plane" | "no-rows" | "per-plane-too-big";
export type ZSequenceResult =
  | { ok: true; zById: Map<string, string>; planeCount: number; partialLastPlane: boolean; filledRows: number }
  | { ok: false; reason: ZSequenceProblem };

/**
 * Raw field texts to numbers. Comma and point are both accepted; a field that
 * is empty or not a plain number becomes NaN, which fillZSequence reports.
 */
export function parseZSequenceFields(start: string, step: string, perPlane: string): ZSequenceOptions {
  const parse = (raw: string): number => {
    const text = raw.trim().replace(/−/g, "-").replace(",", ".");
    if (!/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(text)) return Number.NaN;
    return Number(text);
  };
  return { startMm: parse(start), stepMm: parse(step), perPlane: parse(perPlane) };
}

/** Fills the included rows in array order: k-th row gets start + floor(k / perPlane) * step. */
export function fillZSequence(
  rows: ReadonlyArray<{ id: string; included: boolean }>,
  options: ZSequenceOptions,
): ZSequenceResult {
  const { startMm, stepMm, perPlane } = options;
  if (!Number.isFinite(startMm) || Math.abs(startMm) > Z_LIMIT_MM) return { ok: false, reason: "start" };
  if (!Number.isFinite(stepMm) || stepMm === 0) return { ok: false, reason: "step" };
  if (!Number.isInteger(perPlane) || perPlane < 1 || perPlane > 1000) return { ok: false, reason: "per-plane" };
  const included = rows.filter((row) => row.included);
  if (included.length === 0) return { ok: false, reason: "no-rows" };
  if (perPlane > included.length) return { ok: false, reason: "per-plane-too-big" };
  const zById = new Map<string, string>();
  included.forEach((row, k) => {
    zById.set(row.id, String(roundSix(startMm + Math.floor(k / perPlane) * stepMm)));
  });
  return {
    ok: true,
    zById,
    planeCount: Math.ceil(included.length / perPlane),
    partialLastPlane: included.length % perPlane !== 0,
    filledRows: included.length,
  };
}

/** Compact z values for display without changing the stored input text. */
export function formatZDisplay(zMm: string | number | undefined): string {
  if (zMm === undefined) return "";
  if (typeof zMm === "string" && zMm.trim() === "") return zMm;
  const value = Number(zMm);
  if (!Number.isFinite(value)) return String(zMm);
  return String(Number(value.toPrecision(12)));
}

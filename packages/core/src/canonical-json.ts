import { sha256Hex } from "./sha256.ts";

/**
 * Keys that never take part in a fingerprint (Pack-1-Plan v6 §7.2): the
 * fingerprint identifies the analysis body, so the fingerprint field itself and
 * the manual override that is layered on top of it are dropped at every nesting
 * level.
 */
const excludedKeys = new Set(["fingerprint", "override"]);

const encoder = new TextEncoder();

function canonicalNumber(value: number): string {
  if (Number.isFinite(value)) {
    // JSON.stringify already normalizes -0 to "0" and uses the shortest
    // round-trip decimal form, which is stable across platforms.
    return JSON.stringify(value);
  }
  if (Number.isNaN(value)) return '"NaN"';
  return value > 0 ? '"Infinity"' : '"-Infinity"';
}

/**
 * Canonical JSON: object keys sorted, `undefined` members dropped, non-finite
 * numbers encoded as explicit tokens instead of the `null` that
 * `JSON.stringify` would emit. Deterministic and independent of key insertion
 * order.
 */
export function canonicalJson(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) {
    const parts: string[] = [];
    for (const entry of value) {
      parts.push(entry === undefined ? "null" : canonicalJson(entry));
    }
    return `[${parts.join(",")}]`;
  }
  switch (typeof value) {
    case "number":
      return canonicalNumber(value);
    case "boolean":
      return value ? "true" : "false";
    case "string":
      return JSON.stringify(value);
    case "object": {
      const record = value as Record<string, unknown>;
      const keys = Object.keys(record)
        .filter((key) => !excludedKeys.has(key) && record[key] !== undefined)
        .sort();
      const parts = keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`);
      return `{${parts.join(",")}}`;
    }
    default:
      throw new RangeError(`canonicalJson cannot serialize ${typeof value}`);
  }
}

/** SHA-256 (lowercase hex) over the canonical JSON of `value`. */
export function fingerprintOf(value: unknown): string {
  return sha256Hex(encoder.encode(canonicalJson(value)));
}

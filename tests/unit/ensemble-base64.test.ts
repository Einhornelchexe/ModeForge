import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import type { MeasuredSourceEnsemble } from "../../packages/caustic/src/contracts.ts";
import {
  base64ToBytes,
  bytesToBase64,
  decodeEnsembleTuples,
  ensembleCalibrationDigestOf,
  ensembleDigestOf,
} from "../../packages/caustic/src/ensemble.ts";
import { recoverySectionSample } from "./recovery-section-fixture.ts";

// ============================================================================
// Stage 5b: the column decoding runs on every validation of a measurement
// archive and was accelerated (table lookup, four characters per step). The
// acceleration is only allowed bit for bit: the decoder is held against the
// earlier character-by-character loop - kept here verbatim as the reference -
// and against `Buffer`, over real columns and over the edge cases.
// ============================================================================

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/** The decoder as it shipped before stage 5b, verbatim. */
function referenceBase64ToBytes(text: string): Uint8Array {
  const clean = text.endsWith("==") ? text.slice(0, -2) : text.endsWith("=") ? text.slice(0, -1) : text;
  const byteLength = Math.floor((clean.length * 6) / 8);
  const bytes = new Uint8Array(byteLength);
  let accumulator = 0;
  let bits = 0;
  let index = 0;
  for (const character of clean) {
    const value = ALPHABET.indexOf(character);
    if (value < 0) throw new RangeError("ensemble column is not valid base64");
    accumulator = (accumulator << 6) | value;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes[index] = (accumulator >> bits) & 0xff;
      index += 1;
    }
  }
  return bytes;
}

/** Either the bytes or the refusal message, so a throwing input can be compared too. */
function outcome(decode: (text: string) => Uint8Array, text: string): string {
  try {
    return `bytes:${Buffer.from(decode(text)).toString("hex")}`;
  } catch (error) {
    return `refused:${error instanceof RangeError ? "RangeError" : "other"}:${(error as Error).message}`;
  }
}

function assertSameAsReference(text: string, context: string): void {
  assert.equal(outcome(base64ToBytes, text), outcome(referenceBase64ToBytes, text), context);
}

const COLUMNS = ["w0xMm", "w0yMm", "z0xMm", "z0yMm", "m2x", "m2y", "wavelengthUm", "zScale", "zOffsetMm", "flags"] as const;

function columnsOf(ensemble: MeasuredSourceEnsemble): [string, string][] {
  const tuples = ensemble.tuples as unknown as Record<string, unknown>;
  return COLUMNS.filter((name) => typeof tuples[name] === "string").map((name) => [name, tuples[name] as string]);
}

test("base64 parity: every real column - archived measurement and recovered ensemble - decodes bit for bit as before and as Buffer", () => {
  const example = JSON.parse(readFileSync(new URL("../../examples/measured-source.modeforge.json", import.meta.url), "utf8")) as {
    measuredSource: { ensemble: MeasuredSourceEnsemble };
  };
  const recovered = recoverySectionSample().section.recovered;
  assert.ok(recovered !== null && recovered.status === "calculated" && recovered.uncertainty !== null);
  const ensembles: [string, MeasuredSourceEnsemble][] = [
    ["archived", example.measuredSource.ensemble],
    ["recovered", recovered.uncertainty.ensemble],
  ];
  let checked = 0;
  for (const [label, ensemble] of ensembles) {
    for (const [name, text] of columnsOf(ensemble)) {
      const decoded = base64ToBytes(text);
      assert.deepEqual(decoded, referenceBase64ToBytes(text), `${label}.${name} against the earlier loop`);
      assert.deepEqual(Buffer.from(decoded), Buffer.from(text, "base64"), `${label}.${name} against Buffer`);
      assert.equal(bytesToBase64(decoded), text, `${label}.${name} round trip`);
      checked += 1;
    }
    // And the digests formed over the decoded columns are the stored ones.
    assert.equal(ensembleDigestOf(ensemble), ensemble.digest, `${label} moment digest`);
    assert.equal(ensembleCalibrationDigestOf(ensemble), ensemble.calibrationDigest, `${label} calibration digest`);
    assert.equal(decodeEnsembleTuples(ensemble).count, ensemble.tuples.count);
  }
  assert.ok(checked >= 18, `expected every column of both ensembles, checked ${checked}`);
});

test("base64 parity: length 0, both paddings and every tail length decode as before and as Buffer", () => {
  assert.equal(base64ToBytes("").length, 0);
  assertSameAsReference("", "empty");
  let seed = 0x2545f491;
  const nextByte = (): number => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return (seed >>> 0) & 0xff;
  };
  for (let length = 0; length <= 64; length += 1) {
    const bytes = new Uint8Array(length);
    for (let index = 0; index < length; index += 1) bytes[index] = nextByte();
    const text = bytesToBase64(bytes);
    // Lengths 1 and 2 mod 3 carry "==" and "=" padding.
    assert.deepEqual(base64ToBytes(text), bytes, `length ${length}`);
    assert.deepEqual(Buffer.from(base64ToBytes(text)), Buffer.from(text, "base64"), `length ${length} against Buffer`);
    assertSameAsReference(text, `length ${length}`);
    // The same text without its padding decodes to the same bytes.
    assertSameAsReference(text.replace(/=+$/, ""), `length ${length} unpadded`);
  }
});

test("base64 parity: malformed input is decoded or refused exactly as before", () => {
  // Unpadded tails of every length, including the one no encoder writes (1 mod 4).
  for (const text of ["A", "AB", "ABC", "ABCDE", "ABCDEF", "ABCDEFG", "QUJD", "QUJDRA", "QUJDRA="]) {
    assertSameAsReference(text, `tail ${text}`);
  }
  // Characters outside the alphabet: refused, wherever they stand.
  const invalid = ["AB=C", "A===", "AB C", "AB-C", "AB_C", "ABC\n", "ÄBCD", "AB\u{1F600}", "AB\uD800C", "====", "=", "=="];
  for (const text of invalid) assertSameAsReference(text, `malformed ${JSON.stringify(text)}`);
  assert.throws(() => base64ToBytes("AB C"), /ensemble column is not valid base64/);
  // Random strings over the alphabet, with and without trailing padding.
  let seed = 0x6d2b79f5;
  const next = (bound: number): number => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return (seed >>> 0) % bound;
  };
  for (let round = 0; round < 400; round += 1) {
    let text = "";
    const length = next(41);
    for (let index = 0; index < length; index += 1) text += ALPHABET[next(64)];
    text += ["", "=", "=="][next(3)];
    assertSameAsReference(text, `random ${text}`);
  }
});

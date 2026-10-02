import assert from "node:assert/strict";
import test from "node:test";

import { canonicalJson, fingerprintOf } from "../../packages/core/src/canonical-json.ts";

test("canonicalJson sorts object keys and is independent of insertion order", () => {
  const a = canonicalJson({ z: 1, a: 2, m: 3 });
  const b = canonicalJson({ m: 3, a: 2, z: 1 });
  assert.equal(a, b);
  assert.equal(a, '{"a":2,"m":3,"z":1}');
});

test("canonicalJson drops undefined members and excludes fingerprint and override at every level", () => {
  const body = {
    schemaVersion: "1",
    fingerprint: "ignored",
    override: { from: "blocked", to: "review" },
    nested: { fingerprint: "also-ignored", value: 1, unset: undefined },
    kept: true,
  };
  const json = canonicalJson(body);
  assert.equal(json.includes("fingerprint"), false);
  assert.equal(json.includes("override"), false);
  assert.equal(json.includes("unset"), false);
  assert.equal(json, '{"kept":true,"nested":{"value":1},"schemaVersion":"1"}');
});

test("canonicalJson encodes non-finite numbers as explicit tokens", () => {
  assert.equal(canonicalJson(Number.NaN), '"NaN"');
  assert.equal(canonicalJson(Number.POSITIVE_INFINITY), '"Infinity"');
  assert.equal(canonicalJson(Number.NEGATIVE_INFINITY), '"-Infinity"');
  assert.equal(canonicalJson([1, Number.NaN, Number.POSITIVE_INFINITY]), '[1,"NaN","Infinity"]');
});

test("fingerprintOf is deterministic for the same value", () => {
  const value = { planeReasons: [], schemaVersion: "1", zMm: 12.5 };
  assert.equal(fingerprintOf(value), fingerprintOf({ zMm: 12.5, schemaVersion: "1", planeReasons: [] }));
  assert.match(fingerprintOf(value), /^[0-9a-f]{64}$/);
});

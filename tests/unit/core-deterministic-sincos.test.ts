import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { dmath, mulberry32, uniformOpen01 } from "../../packages/core/src/index.ts";
import { normalStream } from "../../packages/caustic/src/lof.ts";

const SINCOS_SOURCE = readFileSync(
  fileURLToPath(new URL("../../packages/core/src/deterministic-math/s_sincos.ts", import.meta.url)),
  "utf8",
);

function hexToNumber(hex: string): number {
  const buffer = new ArrayBuffer(8);
  const view = new DataView(buffer);
  view.setBigUint64(0, BigInt(`0x${hex}`), false);
  return view.getFloat64(0, false);
}

/** Canonical big-endian bit pattern of an IEEE 754 binary64 value. */
function float64Bits(value: number): bigint {
  const buffer = new ArrayBuffer(8);
  const view = new DataView(buffer);
  view.setFloat64(0, value, false);
  return view.getBigUint64(0, false);
}

function corpusInputs(relativePath: string): number[] {
  const path = fileURLToPath(new URL(relativePath, import.meta.url));
  const rows = JSON.parse(readFileSync(path, "utf8")) as [string, string][];
  return rows.map(([inputHex]) => hexToNumber(inputHex));
}

function assertSincosMatchesSeparate(x: number, where: string): void {
  const out = new Float64Array(2);
  dmath.sincos(x, out);
  const expectedSin = dmath.sin(x);
  const expectedCos = dmath.cos(x);
  assert.strictEqual(float64Bits(out[0]!), float64Bits(expectedSin), `${where}: sin bits differ`);
  assert.strictEqual(float64Bits(out[1]!), float64Bits(expectedCos), `${where}: cos bits differ`);
}

test("sincos matches separate sin/cos on the full sin and cos corpus inputs", () => {
  const inputs = [...corpusInputs("../fixtures/deterministic-math/corpus-sin.json"), ...corpusInputs("../fixtures/deterministic-math/corpus-cos.json")];
  for (let index = 0; index < inputs.length; index += 1) {
    assertSincosMatchesSeparate(inputs[index]!, `corpus input ${index}`);
  }
});

test("sincos matches separate sin/cos on 200 000 fixed xorshift angles in [0, 2pi)", () => {
  const TWO_PI = 6.283185307179586476925286766559;
  let state = 0x12345678 >>> 0;
  const out = new Float64Array(2);
  for (let draw = 0; draw < 200_000; draw += 1) {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    state >>>= 0;
    const angle = (state / 0x1_00000000) * TWO_PI;
    dmath.sincos(angle, out);
    const expectedSin = dmath.sin(angle);
    const expectedCos = dmath.cos(angle);
    assert.strictEqual(float64Bits(out[0]!), float64Bits(expectedSin), `xorshift draw ${draw}: sin bits differ`);
    assert.strictEqual(float64Bits(out[1]!), float64Bits(expectedCos), `xorshift draw ${draw}: cos bits differ`);
  }
});

test("sincos matches separate sin/cos on large angles, specials, subnormals and pi multiples", () => {
  const specials: { value: number; label: string }[] = [
    { value: 0, label: "+0" },
    { value: -0, label: "-0" },
    { value: Number.POSITIVE_INFINITY, label: "+Inf" },
    { value: Number.NEGATIVE_INFINITY, label: "-Inf" },
    { value: Number.NaN, label: "NaN" },
    { value: Number.MIN_VALUE, label: "Number.MIN_VALUE" },
    { value: 2 * Number.MIN_VALUE, label: "2 * Number.MIN_VALUE" },
    { value: 3 * Number.MIN_VALUE, label: "3 * Number.MIN_VALUE" },
    { value: -Number.MIN_VALUE, label: "-Number.MIN_VALUE" },
    { value: 1e100, label: "1e100" },
    { value: 1e200, label: "1e200" },
    { value: 1e300, label: "1e300" },
    { value: -1e100, label: "-1e100" },
    { value: -1e200, label: "-1e200" },
    { value: -1e300, label: "-1e300" },
  ];
  for (const sample of specials) {
    assertSincosMatchesSeparate(sample.value, sample.label);
  }

  const FOURTH_PI = Math.PI / 4;
  const HALF_PI = Math.PI / 2;
  for (let multiple = -12; multiple <= 12; multiple += 1) {
    assertSincosMatchesSeparate(multiple * FOURTH_PI, `pi/4 multiple ${multiple}`);
    assertSincosMatchesSeparate(multiple * HALF_PI, `pi/2 multiple ${multiple}`);
  }
});

/** Local copy of the pre-sincos normalStream formula using separate sin/cos. */
function referenceNormalStream(next: () => number): () => number {
  let pending: number | null = null;
  return () => {
    if (pending !== null) {
      const value = pending;
      pending = null;
      return value;
    }
    const u1 = uniformOpen01(next);
    const u2 = uniformOpen01(next);
    const radius = dmath.sqrt(-2 * dmath.log(u1));
    const angle = 2 * Math.PI * u2;
    pending = radius * dmath.sin(angle);
    return radius * dmath.cos(angle);
  };
}

test("lof.ts normalStream with sincos is bit-identical to the previous separate sin/cos formula", () => {
  const seeds = [1, 0x12345678, 0x87654321];
  const draws = 20_000;
  for (const seed of seeds) {
    const sharedReduction = normalStream(mulberry32(seed >>> 0));
    const separateReference = referenceNormalStream(mulberry32(seed >>> 0));
    for (let draw = 0; draw < draws; draw += 1) {
      const actual = sharedReduction();
      const expected = separateReference();
      assert.strictEqual(
        float64Bits(actual),
        float64Bits(expected),
        `seed ${seed}, draw ${draw}: normalStream bits differ`,
      );
    }
  }
});

test("s_sincos.ts has no native approximating Math call and no per-call array allocation", () => {
  assert.strictEqual(SINCOS_SOURCE.includes("Math."), false, "s_sincos.ts must not call native Math");
  const functionBody = SINCOS_SOURCE.slice(SINCOS_SOURCE.indexOf("export function sincos"));
  assert.strictEqual(functionBody.includes("new Float64Array"), false, "sincos must not allocate an array per call");
  assert.strictEqual(functionBody.includes("const y = Y_SCRATCH"), true, "sincos must use the module-level scratch buffer");
});

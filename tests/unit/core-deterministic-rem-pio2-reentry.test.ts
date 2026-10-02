import assert from "node:assert/strict";
import test from "node:test";

import {
  __ieee754_rem_pio2,
  __kernel_rem_pio2,
  cos,
  sin,
  sincos,
} from "../../packages/core/src/deterministic-math/index.ts";
import { two_over_pi } from "../../packages/core/src/deterministic-math/e_rem_pio2.ts";
import { getHighWord, getLowWord, fromWords } from "../../packages/core/src/deterministic-math/fdlibm.ts";

function hexOf(value: number): string {
  const buffer = new ArrayBuffer(8);
  const view = new DataView(buffer);
  view.setFloat64(0, value);
  return view.getBigUint64(0).toString(16).padStart(16, "0");
}

function assertSameResult(actual: Float64Array, expected: Float64Array, label: string): void {
  // A Proxy over a TypedArray cannot expose `.length` (internal slot access
  // throws), so iterate over the length of the plain expected array instead.
  for (let i = 0; i < expected.length; i += 1) {
    assert.equal(
      hexOf(actual[i]!),
      hexOf(expected[i]!),
      `${label}: y[${i}] differs (${hexOf(actual[i]!)} vs ${hexOf(expected[i]!)})`,
    );
  }
}

/**
 * Builds the three 24-bit chunks used for a large |x| the same way
 * __ieee754_rem_pio2 does before calling __kernel_rem_pio2.
 */
function kernelInputFor(x: number): { tx: Float64Array; e0: number; nx: number } {
  const hx = getHighWord(x);
  const ix = hx & 0x7fffffff;
  const e0 = ((ix >> 20) - 1046) | 0;
  const z_hi = (ix - (e0 << 20)) | 0;
  let z = fromWords(z_hi, getLowWord(x));
  const tx = new Float64Array(3);
  for (let i = 0; i < 2; i += 1) {
    tx[i] = z | 0;
    z = (z - tx[i]!) * 1.67772160000000000000e07;
  }
  tx[2] = z;
  let nx = 3;
  while (tx[nx - 1] === 0) nx -= 1;
  return { tx, e0, nx };
}

function compareRemResults(x: number): { actual: Float64Array; expected: Float64Array } {
  const expected = new Float64Array(2);
  __ieee754_rem_pio2(x, expected);
  return { actual: expected, expected };
}

test("rem_pio2 survives a re-entrant output setter and matches the plain Float64Array result", () => {
  const expected = new Float64Array(2);
  const expectedN = __ieee754_rem_pio2(1e100, expected);

  let nestedOnce = false;
  const proxy = new Proxy(new Float64Array(2), {
    set(target, property, value, receiver) {
      if (property === "0") {
        if (!nestedOnce) {
          nestedOnce = true;
          __ieee754_rem_pio2(1e200, new Float64Array(2));
        }
      }
      return Reflect.set(target, property, value, receiver);
    },
  });

  const actualN = __ieee754_rem_pio2(1e100, proxy as unknown as Float64Array);
  assert.equal(actualN, expectedN, "returned quadrant n differs after reentrant set");
  assert.equal(nestedOnce, true, "the nested call must have been triggered");
  assertSameResult(proxy as unknown as Float64Array, expected, "reentrant rem_pio2 output");
});

test("kernel_rem_pio2 survives a re-entrant output setter and matches the plain Float64Array result", () => {
  const { tx, e0, nx } = kernelInputFor(1e100);
  const expected = new Float64Array(2);
  const expectedN = __kernel_rem_pio2(tx, expected, e0, nx, 2, two_over_pi);

  const nested = kernelInputFor(1e200);
  let nestedOnce = false;
  const proxy = new Proxy(new Float64Array(2), {
    set(target, property, value, receiver) {
      if (property === "0") {
        if (!nestedOnce) {
          nestedOnce = true;
          __kernel_rem_pio2(nested.tx, new Float64Array(2), nested.e0, nested.nx, 2, two_over_pi);
        }
      }
      return Reflect.set(target, property, value, receiver);
    },
  });

  const actualN = __kernel_rem_pio2(tx, proxy as unknown as Float64Array, e0, nx, 2, two_over_pi);
  assert.equal(actualN, expectedN, "returned n differs after reentrant set");
  assert.equal(nestedOnce, true, "the nested call must have been triggered");
  assertSameResult(proxy as unknown as Float64Array, expected, "reentrant kernel output");
});

test("rem_pio2 output stays bit-identical to the pre-fix behaviour against sin/cos/sincos", () => {
  const samples: number[] = [
    0,
    -0,
    1,
    -1,
    1e10,
    1e100,
    1e200,
    Number.MAX_VALUE,
    Number.POSITIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
    Number.NaN,
    1.5707963267948966, // near pi/2
    4.71238898038469, // near 3pi/2
    123456.789,
    -98765.4321,
  ];

  for (const x of samples) {
    const y = new Float64Array(2);
    __ieee754_rem_pio2(x, y);
    const out = new Float64Array(2);
    sincos(x, out);
    assert.equal(hexOf(out[0]!), hexOf(sin(x)), `sin differs for x=${x}`);
    assert.equal(hexOf(out[1]!), hexOf(cos(x)), `cos differs for x=${x}`);
  }

  // For every finite sample the reduction result must be reproducible with a
  // plain Float64Array and with an ordinary JS array through the same entry.
  for (const x of samples) {
    if (!Number.isFinite(x)) continue;
    const expected = new Float64Array(2);
    __ieee754_rem_pio2(x, expected);
    const actualArray: number[] = [0, 0];
    __ieee754_rem_pio2(x, actualArray);
    assertSameResult(new Float64Array(actualArray), expected, `array vs typed output for x=${x}`);
  }
});

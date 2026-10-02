/*
 * Certified deterministic square root tests (stage 5d, lane M).
 *
 * The reference is an independent BigInt computation: every positive finite
 * input is scaled to a sufficiently large integer, its exact integer square
 * root is found via Newton iteration in BigInt, and the residue decides the
 * correctly rounded (ties-to-even) binary64 result. `sqrt` must match this
 * reference with zero bit-level deviations on every exercised category.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

import {
  DETERMINISTIC_SQRT_SEED_OUT_OF_RANGE,
  DeterministicSqrtError,
  certifiedSqrtWithSeed,
  sqrt,
} from "../../packages/core/src/deterministic-math/sqrt.ts";

const SIGN_MASK = 0x8000000000000000n;
const FRACTION_MASK = 0xfffffffffffffn;
const IMPLICIT_ONE = 0x10000000000000n;
const NAN_BITS = 0x7ff8000000000000n;

const wordBuffer = new ArrayBuffer(8);
const wordF64 = new Float64Array(wordBuffer);
const wordU32 = new Uint32Array(wordBuffer);
wordF64[0] = 1.0;
const HI = wordU32[1] === 0x3ff00000 ? 1 : 0;
const LO = 1 - HI;

function bitsOf(x: number): bigint {
  wordF64[0] = x;
  return (BigInt(wordU32[HI]! >>> 0) << 32n) | BigInt(wordU32[LO]! >>> 0);
}

function doubleFromBits(bits: bigint): number {
  wordU32[HI] = Number((bits >> 32n) & 0xffffffffn) >>> 0;
  wordU32[LO] = Number(bits & 0xffffffffn) >>> 0;
  return wordF64[0]!;
}

function nextUpDouble(x: number): number {
  return doubleFromBits(bitsOf(x) + 1n);
}

function nextDownDouble(x: number): number {
  return doubleFromBits(bitsOf(x) - 1n);
}

function isqrt(n: bigint): bigint {
  if (n < 2n) return n;
  const bitLength = BigInt(n.toString(2).length);
  let x = 1n << ((bitLength + 1n) >> 1n);
  let y = (x + n / x) >> 1n;
  while (y < x) {
    x = y;
    y = (x + n / x) >> 1n;
  }
  // Defensive guards make the floor-square-root property explicit.
  while (x * x > n) x -= 1n;
  while ((x + 1n) * (x + 1n) <= n) x += 1n;
  return x;
}

/**
 * Correctly rounded binary64 sqrt, computed independently with BigInt.
 *
 * x = N * 2^(2q) with 1 <= N < 2^54, where N already absorbs the parity of
 * the value exponent e0 (r = e0 & 1 folds into N). The result V = sqrt(N)*2^q
 * is always normal and lies in [2^t, 2^(t+1)) with
 * t = q + floor((bitLength(N) - 1)/2). Writing f = t - q puts f in [0, 26].
 * v = V * 2^(52 - t) = sqrt(N) * 2^(52 - f) lies in [2^52, 2^53), so the
 * correctly rounded binary64 significand is round(v). Since
 * v = sqrt(N << (104 - 2f)) and the shift 104 - 2f is in [52, 104], D =
 * floor(v) (BigInt integer square root) and rem = v^2 - D^2 are exact
 * integers. v is irrational unless x is a perfect square (then rem = 0), so
 * an exact half-way case cannot occur: round(v) = D exactly when rem <= D,
 * because v^2 <= D^2 + D < (D + 1/2)^2. This scales the significand in one
 * step of 52 fractional bits, avoiding the double rounding of an
 * intermediate 26-bit stage.
 */
function referenceSqrtBits(x: number): bigint {
  const bits = bitsOf(x);
  const sign = bits & SIGN_MASK;
  const exponentField = (bits >> 52n) & 0x7ffn;
  const fraction = bits & FRACTION_MASK;

  if (exponentField === 0n && fraction === 0n) return bits; // +-0 keeps its sign
  if (sign !== 0n) return NAN_BITS;
  if (exponentField === 0x7ffn) return fraction !== 0n ? NAN_BITS : bits;

  let mantissa: bigint;
  let e0: bigint;
  if (exponentField === 0n) {
    mantissa = fraction;
    e0 = -1074n;
  } else {
    mantissa = fraction | IMPLICIT_ONE;
    e0 = exponentField - 1075n;
  }

  const q = e0 >> 1n;
  const N = mantissa << (e0 & 1n);
  const f = (BigInt(N.toString(2).length) - 1n) >> 1n;
  const t = q + f;
  const C = N << (104n - 2n * f);
  const D = isqrt(C);
  const rem = C - D * D;
  const R = rem > D ? D + 1n : D;

  // R in [2^52, 2^53] is the rounded significand. The upper endpoint
  // R = 2^53 is the exact power of two 2^(t+1) with a zero fraction.
  if (R === 1n << 53n) {
    return BigInt(t + 1024n) << 52n;
  }
  return (BigInt(t + 1023n) << 52n) | (R - (1n << 52n));
}

/** Round the positive dyadic value M * 2^e to the nearest-even binary64 bits. */
function roundDyadicToNearestEven(M: bigint, e: bigint): bigint {
  const bitLength = BigInt(M.toString(2).length);
  const k = bitLength - 1n; // value in [2^k, 2^(k+1))
  let R: bigint;
  const shift = 52n - k;
  if (shift >= 0n) {
    R = M << shift;
  } else {
    const drop = -shift;
    const qPart = M >> drop;
    const rem = M & ((1n << drop) - 1n);
    const half = 1n << (drop - 1n);
    R = qPart + (rem > half || (rem === half && (qPart & 1n) === 1n) ? 1n : 0n);
  }
  let exponent = k + e;
  let fraction: bigint;
  if (R === (1n << 53n)) {
    exponent += 1n;
    fraction = 0n;
  } else {
    fraction = R - (1n << 52n);
  }
  const fieldExponent = exponent + 1023n;
  if (fieldExponent <= 0n || fieldExponent >= 0x7ffn) {
    throw new Error(`roundDyadicToNearestEven outside the normal range: M=${M}, e=${e}`);
  }
  return (fieldExponent << 52n) | fraction;
}

function powerOfTwoBits(k: number): bigint {
  if (k >= -1022) return BigInt(k + 1023) << 52n;
  return 1n << BigInt(k + 1074);
}

function createXorshift64(seed: number): { next: () => bigint } {
  let state = (BigInt(seed) ^ 0x9e3779b97f4a7c15n) & 0xffffffffffffffffn;
  if (state === 0n) state = 1n;
  return {
    next(): bigint {
      state ^= (state << 13n) & 0xffffffffffffffffn;
      state ^= state >> 7n;
      state ^= (state << 17n) & 0xffffffffffffffffn;
      state &= 0xffffffffffffffffn;
      return state;
    },
  };
}

function randomPositiveFiniteBits(rng: { next: () => bigint }): bigint {
  for (;;) {
    let bits = rng.next() & 0x7fffffffffffffffn;
    const exponentField = (bits >> 52n) & 0x7ffn;
    if (exponentField === 0x7ffn) bits = (bits & 0x800fffffffffffffn) | (0x5a0n << 52n);
    if ((bits & 0x7fffffffffffffffn) !== 0n) return bits;
  }
}

function expectBits(actual: number, expectedBits: bigint, context: string): void {
  const actualBits = bitsOf(actual);
  assert.equal(
    actualBits,
    expectedBits,
    `${context}: expected 0x${expectedBits.toString(16)} but got 0x${actualBits.toString(16)}`,
  );
}

test("5-DM-sqrt: special values — NaN and negatives are NaN, signed zero is kept, +Infinity is kept", () => {
  assert.ok(Number.isNaN(sqrt(NaN)));
  assert.ok(Number.isNaN(sqrt(-1)));
  assert.ok(Number.isNaN(sqrt(-Number.MAX_VALUE)));
  assert.ok(Number.isNaN(sqrt(-Infinity)));
  assert.equal(Object.is(sqrt(0), 0), true);
  assert.equal(Object.is(sqrt(-0), -0), true);
  assert.equal(sqrt(Infinity), Infinity);
});

test("5-DM-sqrt: special cases return immediately and never consult the seed", () => {
  const explosive = (_m: number): number => {
    throw new Error("seed must not be called for special cases");
  };
  assert.ok(Number.isNaN(certifiedSqrtWithSeed(NaN, explosive)));
  assert.ok(Number.isNaN(certifiedSqrtWithSeed(-1, explosive)));
  assert.ok(Number.isNaN(certifiedSqrtWithSeed(-Infinity, explosive)));
  assert.equal(Object.is(certifiedSqrtWithSeed(0, explosive), 0), true);
  assert.equal(Object.is(certifiedSqrtWithSeed(-0, explosive), -0), true);
  assert.equal(certifiedSqrtWithSeed(Infinity, explosive), Infinity);
});

test("5-DM-sqrt: Number.MAX_VALUE and Number.MIN_VALUE match the BigInt reference", () => {
  expectBits(sqrt(Number.MAX_VALUE), referenceSqrtBits(Number.MAX_VALUE), "Number.MAX_VALUE");
  expectBits(sqrt(Number.MIN_VALUE), referenceSqrtBits(Number.MIN_VALUE), "Number.MIN_VALUE");
});

test("5-DM-sqrt: every binary64 exponent class (fields 1..2046) with several mantissas matches the reference", () => {
  const staticFractions: bigint[] = [
    0n,
    1n,
    0x5555555555555n,
    0xaaaaaaaaaaaaan,
    0x7ffffffffffffn,
    0x8000000000000n,
    0x9249249249249n,
    0xfffffffffffffn,
    0x0010203040506n & FRACTION_MASK,
  ];
  let failures = 0;
  let first: string | null = null;
  for (let field = 1; field <= 2046; field++) {
    const expBits = BigInt(field) << 52n;
    const dynamic = (BigInt(field) * 0x9e3779b97f4a7c15n + 0x517cc1b727220a95n) & FRACTION_MASK;
    for (const frac of [...staticFractions, dynamic]) {
      const x = doubleFromBits(expBits | frac);
      const expected = referenceSqrtBits(x);
      const actual = bitsOf(sqrt(x));
      if (actual !== expected) {
        failures++;
        if (first === null) first = `field ${field} frac 0x${frac.toString(16)}`;
      }
    }
  }
  assert.equal(failures, 0, `sqrt diverged from the reference ${failures} times; first at ${first ?? "n/a"}`);
});

test("5-DM-sqrt: subnormal significands 1..1000 plus selected and 200 fixed random subnormals match the reference", () => {
  const rng = createXorshift64(0x51a7);
  const fractions: bigint[] = [];
  for (let i = 1n; i <= 1000n; i++) fractions.push(i);
  fractions.push(
    0x55555n,
    0xaaaaan,
    0x7ffffffffffffn,
    0x8000000000000n,
    0xfffffffffffffn,
    3n << 50n,
    (1n << 51n) | 1n,
  );
  for (let i = 0; i < 200; i++) {
    const f = rng.next() & FRACTION_MASK;
    fractions.push(f === 0n ? 1n : f);
  }
  let failures = 0;
  let first: string | null = null;
  for (const frac of fractions) {
    const x = doubleFromBits(frac);
    const expected = referenceSqrtBits(x);
    const actual = bitsOf(sqrt(x));
    if (actual !== expected) {
      failures++;
      if (first === null) first = `frac 0x${frac.toString(16)}`;
    }
  }
  assert.equal(failures, 0, `subnormal sqrt diverged ${failures} times; first at ${first ?? "n/a"}`);
});

test("5-DM-sqrt: exact powers of two from 2^-1074 to 2^1023 and both one-ulp neighbours match the reference", () => {
  let failures = 0;
  let first: string | null = null;
  for (let k = -1074; k <= 1023; k++) {
    const powBits = powerOfTwoBits(k);
    for (const candidateBits of [powBits - 1n, powBits, powBits + 1n]) {
      if ((candidateBits & 0x7fffffffffffffffn) === 0n) continue;
      const x = doubleFromBits(candidateBits);
      const expected = referenceSqrtBits(x);
      const actual = bitsOf(sqrt(x));
      if (actual !== expected) {
        failures++;
        if (first === null) first = `k ${k} candidateBits 0x${candidateBits.toString(16)}`;
      }
    }
  }
  assert.equal(failures, 0, `power-of-two neighbourhood diverged ${failures} times; first at ${first ?? "n/a"}`);
});

test("5-DM-sqrt: perfect squares and their +-1 ulp neighbours match the reference", () => {
  const indices: number[] = [];
  for (let i = 1; i <= 2000; i++) indices.push(i);
  for (let j = 1; j <= 26; j++) {
    const p = 1 << j;
    for (const v of [p - 2, p - 1, p, p + 1, p + 2]) if (v > 0) indices.push(v);
  }
  indices.push(94906263, 94906264, 94906265);

  let failures = 0;
  let first: string | null = null;
  for (const i of indices) {
    const square = i * i;
    const expected = referenceSqrtBits(square);
    const actual = bitsOf(sqrt(square));
    if (actual !== expected) {
      failures++;
      if (first === null) first = `perfect square ${square}`;
    }
    assert.equal(actual, bitsOf(i), `sqrt of the exact square ${square} must return the integer root ${i}`);
    const sqBits = bitsOf(square);
    for (const candidateBits of [sqBits - 1n, sqBits, sqBits + 1n]) {
      const x = doubleFromBits(candidateBits);
      const expectedNeighbour = referenceSqrtBits(x);
      const actualNeighbour = bitsOf(sqrt(x));
      if (actualNeighbour !== expectedNeighbour) {
        failures++;
        if (first === null) first = `i ${i} candidateBits 0x${candidateBits.toString(16)}`;
      }
    }
  }
  assert.equal(failures, 0, `perfect-square neighbourhood diverged ${failures} times; first at ${first ?? "n/a"}`);
});

test("5-DM-sqrt: values straddling the exact squares of midpoint dyadics match the reference", () => {
  const rng = createXorshift64(0x5a7f);
  const midpoints: { num: bigint; exp: bigint }[] = [];
  const dFractions: bigint[] = [
    0n,
    1n,
    2n,
    3n,
    0x5555555555555n,
    0xaaaaaaaaaaaaan,
    0x7ffffffffffffn,
    0x8000000000000n,
    0xfffffffffffffn,
    0x0010203040506n & FRACTION_MASK,
    0xdeadbeefn & FRACTION_MASK,
  ];
  for (const dFraction of dFractions) {
    midpoints.push({ num: ((IMPLICIT_ONE | dFraction) << 1n) | 1n, exp: -53n });
  }
  // d = 2: midpoint 2 + 2^-52
  midpoints.push({ num: (1n << 53n) | 1n, exp: -52n });
  for (let i = 0; i < 24; i++) {
    midpoints.push({ num: ((IMPLICIT_ONE | (rng.next() & FRACTION_MASK)) << 1n) | 1n, exp: -53n });
  }

  let failures = 0;
  let first: string | null = null;
  for (const { num, exp } of midpoints) {
    const sqBits = roundDyadicToNearestEven(num * num, exp * 2n);
    for (const candidateBits of [sqBits - 1n, sqBits, sqBits + 1n]) {
      if ((candidateBits & 0x7fffffffffffffffn) === 0n) continue;
      if (((candidateBits >> 52n) & 0x7ffn) === 0x7ffn) continue;
      const x = doubleFromBits(candidateBits);
      const expected = referenceSqrtBits(x);
      const actual = bitsOf(sqrt(x));
      if (actual !== expected) {
        failures++;
        if (first === null) {
          first = `mid num 0x${num.toString(16)} candidateBits 0x${candidateBits.toString(16)}`;
        }
      }
    }
  }
  assert.equal(failures, 0, `midpoint-neighbourhood diverged ${failures} times; first at ${first ?? "n/a"}`);
});

test("5-DM-sqrt: midpoint squares across the fast range fall back and match the BigInt reference bit-for-bit", () => {
  const dFractions: bigint[] = [
    0n,
    1n,
    0x5555555555555n,
    0xaaaaaaaaaaaaan,
    0x7ffffffffffffn,
    0x8000000000000n,
    0x9249249249249n,
    0xfffffffffffffn,
    0x0010203040506n & FRACTION_MASK,
    0xdeadbeefn & FRACTION_MASK,
  ];
  // Midpoint dyadic d = oddNum * 2^(t - 53) with d in [2^-480, 2^480),
  // so both d and the midpoint square d*d sit inside the certified fast
  // range; the square is rounded to the nearest-even binary64 x explicitly
  // and x-1ulp / x / x+1ulp are fed to the fast path first.
  const offsets: number[] = [];
  for (let t = -480; t <= 479; t += 16) offsets.push(t);
  offsets.push(-480, -479, -1, 0, 1, 478, 479);

  let failures = 0;
  let first: string | null = null;
  let searched = 0;
  for (const t of offsets) {
    for (const dFraction of dFractions) {
      const num = ((IMPLICIT_ONE | dFraction) << 1n) | 1n; // odd 54-bit midpoint significand
      const exp = BigInt(t - 53);
      const sqBits = roundDyadicToNearestEven(num * num, exp * 2n);
      for (const candidateBits of [sqBits - 1n, sqBits, sqBits + 1n]) {
        if ((candidateBits & 0x7fffffffffffffffn) === 0n) continue;
        const field = (candidateBits >> 52n) & 0x7ffn;
        if (field === 0n || field === 0x7ffn) continue;
        if (field < 63n || field > 1983n) continue; // input x outside [2^-960, 2^960]
        searched++;
        const x = doubleFromBits(candidateBits);
        const expected = referenceSqrtBits(x);
        const actual = bitsOf(sqrt(x));
        if (actual !== expected) {
          failures++;
          if (first === null) {
            first = `t ${t} dFraction 0x${dFraction.toString(16)} candidateBits 0x${candidateBits.toString(16)}`;
          }
        }
      }
    }
  }
  assert.ok(searched > 200, `expected many searched midpoint neighbours, got ${searched}`);
  assert.equal(
    failures,
    0,
    `fast-range midpoint-neighbourhood diverged ${failures} times; first at ${first ?? "n/a"}`,
  );
});

test("5-DM-sqrt: 20000 fixed xorshift64 random positive finite values match the BigInt reference bit-for-bit (tolerance zero)", () => {
  const rng = createXorshift64(0x9e3779b9);
  let failures = 0;
  let first: string | null = null;
  for (let i = 0; i < 20000; i++) {
    const inputBits = randomPositiveFiniteBits(rng);
    const x = doubleFromBits(inputBits);
    const expected = referenceSqrtBits(x);
    const actual = bitsOf(sqrt(x));
    if (actual !== expected) {
      failures++;
      if (first === null) {
        first = `index ${i} input 0x${inputBits.toString(16)} expected 0x${expected.toString(16)} actual 0x${actual.toString(16)}`;
      }
    }
  }
  assert.equal(failures, 0, `random sqrt deviations: ${failures}; first: ${first ?? "n/a"}`);
});

test("5-DM-sqrt: one-neighbour seeds in the fast range force the normalised fallback and still return the right bits", () => {
  const rng = createXorshift64(0x4f4b);
  const seedUp = (m: number): number => nextUpDouble(Math.sqrt(m));
  const seedDown = (m: number): number => nextDownDouble(Math.sqrt(m));
  let seedCalls = 0;
  const countingUp = (m: number): number => {
    seedCalls++;
    return seedUp(m);
  };
  const countingDown = (m: number): number => {
    seedCalls++;
    return seedDown(m);
  };

  let forcedFallbacks = 0;
  let failures = 0;
  let first: string | null = null;
  for (let i = 0; i < 2000; i++) {
    let inputBits = randomPositiveFiniteBits(rng);
    const field = (inputBits >> 52n) & 0x7ffn;
    if (field < 63n || field > 1983n) {
      // Keep the operand inside the direct certified range [2^-960, 2^960].
      inputBits = ((inputBits & 0x000fffffffffffffn) | 0x3ff0000000000000n) & 0x7fffffffffffffffn;
    }
    const x = doubleFromBits(inputBits);
    const expected = bitsOf(sqrt(x));

    const counter = ((i & 1) === 0) ? countingUp : countingDown;
    seedCalls = 0;
    const actual = certifiedSqrtWithSeed(x, counter);
    if (seedCalls > 1) forcedFallbacks++;
    const actualBits = bitsOf(actual);
    if (actualBits !== expected) {
      failures++;
      if (first === null) first = `index ${i} input 0x${inputBits.toString(16)}`;
    }
  }
  assert.ok(forcedFallbacks > 0, "one-neighbour seeds must exercise the normalised fallback re-evaluation");
  assert.equal(failures, 0, `fallback neighbour-seed deviations: ${failures}; first at ${first ?? "n/a"}`);
});

test("5-DM-sqrt: seeds one neighbour away still certify, seeds two neighbours away or NaN throw the contract error", () => {
  const rng = createXorshift64(0x51ed);
  const seedUp = (m: number): number => nextUpDouble(Math.sqrt(m));
  const seedDown = (m: number): number => nextDownDouble(Math.sqrt(m));
  const seedTwoUp = (m: number): number => nextUpDouble(nextUpDouble(Math.sqrt(m)));
  const seedTwoDown = (m: number): number => nextDownDouble(nextDownDouble(Math.sqrt(m)));
  const seedNaN = (_m: number): number => NaN;

  for (let i = 0; i < 1000; i++) {
    const x = doubleFromBits(randomPositiveFiniteBits(rng));
    const expected = bitsOf(sqrt(x));

    const viaUp = certifiedSqrtWithSeed(x, seedUp);
    assert.equal(bitsOf(viaUp), expected, `nextUp seed failed at sample ${i}`);

    const viaDown = certifiedSqrtWithSeed(x, seedDown);
    assert.equal(bitsOf(viaDown), expected, `nextDown seed failed at sample ${i}`);

    for (const badSeed of [seedTwoUp, seedTwoDown, seedNaN]) {
      assert.throws(
        () => certifiedSqrtWithSeed(x, badSeed),
        (err: unknown) => {
          assert.ok(err instanceof DeterministicSqrtError, `expected DeterministicSqrtError at sample ${i}`);
          assert.equal(
            (err as DeterministicSqrtError).code,
            DETERMINISTIC_SQRT_SEED_OUT_OF_RANGE,
            `contract code at sample ${i}`,
          );
          return true;
        },
        `bad seed must throw at sample ${i}`,
      );
    }
  }
});

test("5-DM-sqrt: zero bit differences against this Node version's native Math.sqrt on the 20000 fixed random patterns (Node evidence, the BigInt reference remains binding)", () => {
  const rng = createXorshift64(0x9e3779b9);
  let failures = 0;
  let first: string | null = null;
  for (let i = 0; i < 20000; i++) {
    const inputBits = randomPositiveFiniteBits(rng);
    const x = doubleFromBits(inputBits);
    const certifiedBits = bitsOf(sqrt(x));
    const nativeBits = bitsOf(Math.sqrt(x));
    if (certifiedBits !== nativeBits) {
      failures++;
      if (first === null) first = `index ${i} input 0x${inputBits.toString(16)}`;
    }
  }
  assert.equal(failures, 0, `native Math.sqrt bit differences on Node: ${failures}; first: ${first ?? "n/a"}`);
});

test("5-DM-sqrt: every MPFR oracle case matches bit-for-bit with zero deviations (NaN equals NaN)", () => {
  const fixtureText = readFileSync("tests/fixtures/deterministic-math/mpfr-oracle-sqrt.json", "utf8");
  const pairs = JSON.parse(fixtureText) as string[][];
  let deviations = 0;
  let firstDeviation: string | null = null;
  for (const [inputHex, outputHex] of pairs) {
    const inputBits = BigInt(`0x${inputHex}`);
    const expectedBits = BigInt(`0x${outputHex}`);
    const x = doubleFromBits(inputBits);
    const actual = sqrt(x);
    const expected = doubleFromBits(expectedBits);
    const expectedIsNan = ((expectedBits >> 52n) & 0x7ffn) === 0x7ffn && (expectedBits & 0xfffffffffffffn) !== 0n;
    if (expectedIsNan) {
      if (!Number.isNaN(actual)) {
        deviations++;
        if (firstDeviation === null) firstDeviation = `${inputHex} -> ${outputHex}`;
      }
      continue;
    }
    const actualBits = bitsOf(actual);
    if (actualBits !== expectedBits) {
      deviations++;
      if (firstDeviation === null) firstDeviation = `${inputHex} -> ${outputHex}`;
    }
  }
  assert.equal(deviations, 0, `MPFR oracle square root deviations: ${deviations}; first at ${firstDeviation ?? "n/a"}`);
});

test("5-DM-sqrt: the source stays free of BigInt, exponentiation and the other forbidden helpers", () => {
  const source = readFileSync("packages/core/src/deterministic-math/sqrt.ts", "utf8");
  for (const forbidden of ["BigInt", "**", "Math.pow", "Math.log", "Math.exp"]) {
    assert.equal(
      source.includes(forbidden),
      false,
      `sqrt.ts may not contain ${forbidden}`,
    );
  }
});

test("5-DM-sqrt: the direct fast lane leaves a small fallback fraction over 200000 fixed random inputs and prints it", () => {
  const rng = createXorshift64(0xca1c);
  let fallbacks = 0;
  let seedCalls = 0;
  const countingSeed = (m: number): number => {
    seedCalls++;
    return Math.sqrt(m);
  };
  let failures = 0;
  let first: string | null = null;
  for (let i = 0; i < 200000; i++) {
    const inputBits = randomPositiveFiniteBits(rng);
    const x = doubleFromBits(inputBits);
    seedCalls = 0;
    const actual = certifiedSqrtWithSeed(x, countingSeed);
    if (seedCalls > 1) fallbacks++;
    const expectedBits = referenceSqrtBits(x);
    if (bitsOf(actual) !== expectedBits) {
      failures++;
      if (first === null) {
        first = `index ${i} input 0x${inputBits.toString(16)} expected 0x${expectedBits.toString(16)} actual ${bitsOf(actual).toString(16)}`;
      }
    }
  }
  const fallbackFraction = fallbacks / 200000;
  console.log(
    `[fallback-fraction] fast-lane fallbacks: ${fallbacks}/200000 = ${fallbackFraction.toExponential(3)}`,
  );
  assert.equal(failures, 0, `fallback-counting run diverged ${failures} times; first at ${first ?? "n/a"}`);
  assert.ok(
    fallbackFraction < 0.01,
    `the certified fast lane must decide the overwhelming majority of random inputs, got fraction ${fallbackFraction}`,
  );
});

test("5-DM-sqrt: inputs whose roots sit a few ulp around midpoint dyadics still return the reference bits after the fast lane falls back", () => {
  const dFractions: bigint[] = [
    0n,
    1n,
    2n,
    0x5555555555555n,
    0xaaaaaaaaaaaaan,
    0x7ffffffffffffn,
    0x8000000000000n,
    0xfffffffffffffn,
    0xdeadbeefn & FRACTION_MASK,
  ];
  const offsets: number[] = [-480, -300, -64, -2, -1, 0, 1, 2, 64, 300, 479];
  let fallbackCases = 0;
  let failures = 0;
  let first: string | null = null;
  for (const t of offsets) {
    for (const dFraction of dFractions) {
      const num = ((IMPLICIT_ONE | dFraction) << 1n) | 1n; // odd 54-bit midpoint significand
      const exp = BigInt(t - 53);
      const sqBits = roundDyadicToNearestEven(num * num, exp * 2n);
      let seedCalls = 0;
      for (const candidateBits of [sqBits - 1n, sqBits, sqBits + 1n]) {
        if ((candidateBits & 0x7fffffffffffffffn) === 0n) continue;
        seedCalls = 0;
        const x = doubleFromBits(candidateBits);
        const countingSeed = (m: number): number => {
          seedCalls++;
          return Math.sqrt(m);
        };
        const actual = certifiedSqrtWithSeed(x, countingSeed);
        if (seedCalls > 1) fallbackCases++;
        const expectedBits = referenceSqrtBits(x);
        const actualBits = bitsOf(actual);
        if (actualBits !== expectedBits) {
          failures++;
          if (first === null) {
            first = `t ${t} dFraction 0x${dFraction.toString(16)} candidateBits 0x${candidateBits.toString(16)}`;
          }
        }
      }
    }
  }
  assert.ok(fallbackCases > 0, "root-neighbour cases around midpoints must exercise the exact fallback");
  assert.equal(failures, 0, `near-midpoint fallback diverged ${failures} times; first at ${first ?? "n/a"}`);
});

test("5-DM-sqrt: diagnostic timing over 220000 fixed pseudo-random positive doubles prints ns/call without asserting a bound", () => {
  const rng = createXorshift64(0x5eed);
  const sampleCount = 220000;
  const inputs: number[] = new Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    inputs[i] = doubleFromBits(randomPositiveFiniteBits(rng));
  }

  // Warm both code paths before measuring.
  let warmSink = 0;
  for (let i = 0; i < sampleCount; i++) warmSink += sqrt(inputs[i]!);
  for (let i = 0; i < sampleCount; i++) warmSink += Math.sqrt(inputs[i]!);
  assert.ok(Number.isFinite(warmSink));

  const certifiedStart = process.hrtime.bigint();
  let certifiedSum = 0;
  for (let i = 0; i < sampleCount; i++) certifiedSum += sqrt(inputs[i]!);
  const certifiedEnd = process.hrtime.bigint();

  const nativeStart = process.hrtime.bigint();
  let nativeSum = 0;
  for (let i = 0; i < sampleCount; i++) nativeSum += Math.sqrt(inputs[i]!);
  const nativeEnd = process.hrtime.bigint();

  const certifiedNsPerCall = Number(certifiedEnd - certifiedStart) / sampleCount;
  const nativeNsPerCall = Number(nativeEnd - nativeStart) / sampleCount;
  const deltaNsPerCall = certifiedNsPerCall - nativeNsPerCall;
  console.log(
    `[timing] certified sqrt: ${certifiedNsPerCall.toFixed(1)} ns/call, native sqrt: ${nativeNsPerCall.toFixed(1)} ns/call, delta: ${deltaNsPerCall.toFixed(1)} ns/call`,
  );

  // Timing is intentionally not asserted: wall-clock bounds are flaky under
  // the parallel test suite. The sums ground the loops so they cannot be
  // optimised away and must produce finite computed values.
  assert.ok(Number.isFinite(certifiedSum));
  assert.ok(Number.isFinite(nativeSum));
});

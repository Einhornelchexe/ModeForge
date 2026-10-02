import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import * as dmath from "../../packages/core/src/deterministic-math/index.ts";
import {
  fromWords,
  getHighWord,
  getLowWord,
} from "../../packages/core/src/deterministic-math/fdlibm.ts";
import { atanhi, atanlo, aT } from "../../packages/core/src/deterministic-math/s_atan.ts";
import { two_over_pi, npio2_hw } from "../../packages/core/src/deterministic-math/e_rem_pio2.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const fixturesDir = path.resolve(__dirname, "../fixtures/deterministic-math");

const buffer = new ArrayBuffer(8);
const f64 = new Float64Array(buffer);
const u32 = new Uint32Array(buffer);
const i32 = new Int32Array(buffer);
const b64 = new BigInt64Array(buffer);
f64[0] = 1.0;
const HI_IDX = u32[1] === 0x3ff00000 ? 1 : 0;
const LO_IDX = 1 - HI_IDX;

function hexToDouble(hex: string): number {
  i32[HI_IDX] = parseInt(hex.slice(0, 8), 16);
  u32[LO_IDX] = parseInt(hex.slice(8, 16), 16) >>> 0;
  return f64[0]!;
}

function doubleToHex(d: number): string {
  f64[0] = d;
  const hi = (u32[HI_IDX]! >>> 0).toString(16).padStart(8, "0");
  const lo = (u32[LO_IDX]! >>> 0).toString(16).padStart(8, "0");
  return hi + lo;
}

function nextUp(x: number): number {
  if (Number.isNaN(x) || x === Infinity) return x;
  if (x === 0) return fromWords(0, 1); // -0 -> min positive subnormal, +0 -> min positive subnormal
  const hx = getHighWord(x);
  const lx = getLowWord(x);
  if (x > 0) {
    if (lx === 0xffffffff) return fromWords((hx + 1) | 0, 0);
    return fromWords(hx, (lx + 1) >>> 0);
  }
  if (lx === 0) return fromWords((hx - 1) | 0, 0xffffffff);
  return fromWords(hx, (lx - 1) >>> 0);
}

function nextDown(x: number): number {
  if (Number.isNaN(x) || x === -Infinity) return x;
  if (x === 0) return fromWords(0x80000000 | 0, 1); // +0 -> min negative subnormal, -0 -> min negative subnormal
  const hx = getHighWord(x);
  const lx = getLowWord(x);
  if (x > 0) {
    if (lx === 0) return fromWords((hx - 1) | 0, 0xffffffff);
    return fromWords(hx, (lx - 1) >>> 0);
  }
  if (lx === 0xffffffff) return fromWords((hx + 1) | 0, 0);
  return fromWords(hx, (lx + 1) >>> 0);
}

function doubleToOrderedInteger(bits: bigint): bigint {
  // Monotonic signed 64-bit mapping: +0 and -0 both map to 0.
  return bits >= 0n ? bits : -(bits & 0x7fffffffffffffffn);
}

function ulpDistance(a: number, b: number): bigint | number {
  const aNaN = Number.isNaN(a);
  const bNaN = Number.isNaN(b);
  if (aNaN || bNaN) return aNaN && bNaN ? 0n : Infinity;

  f64[0] = a;
  const aBits = b64[0]!;
  f64[0] = b;
  const bBits = b64[0]!;

  const aOrdered = doubleToOrderedInteger(aBits);
  const bOrdered = doubleToOrderedInteger(bBits);
  const diff = aOrdered - bOrdered;
  return diff < 0n ? -diff : diff;
}

test("ulp distance handles sign changes, zeros and NaN", () => {
  const minSubnormal = fromWords(0, 1);
  const maxFinite = fromWords(0x7fefffff, 0xffffffff);

  assert.equal(ulpDistance(0.0, -0.0), 0n);
  assert.equal(ulpDistance(minSubnormal, -minSubnormal), 2n);
  assert.equal(ulpDistance(1.0, nextUp(1.0)), 1n);
  assert.equal(ulpDistance(-1.0, nextDown(-1.0)), 1n);
  assert.equal(ulpDistance(NaN, 1.0), Infinity);
  assert.equal(ulpDistance(NaN, NaN), 0n);
  assert.equal(ulpDistance(Infinity, maxFinite), 1n);
});

test("5-D1: Exact bit parity for unary functions against C fdlibm 5.3 corpus", () => {
  const unaryFns = [
    { name: "log", fn: dmath.log },
    { name: "exp", fn: dmath.exp },
    { name: "sin", fn: dmath.sin },
    { name: "cos", fn: dmath.cos },
    { name: "atan", fn: dmath.atan },
  ] as const;

  for (const { name, fn } of unaryFns) {
    const corpusPath = path.join(fixturesDir, `corpus-${name}.json`);
    const corpus: [string, string][] = JSON.parse(fs.readFileSync(corpusPath, "utf8"));
    assert.ok(corpus.length >= 4000, `${name} corpus must contain at least 4000 cases`);

    let mismatches = 0;
    let firstFailure: { inHex: string; expectedHex: string; actualHex: string } | null = null;

    for (const [inHex, expectedHex] of corpus) {
      const input = hexToDouble(inHex);
      const actual = fn(input);
      const actualHex = doubleToHex(actual);

      if (actualHex !== expectedHex) {
        if (Number.isNaN(actual) && Number.isNaN(hexToDouble(expectedHex))) {
          // Both are NaN, bit-payload differences in NaN do not constitute arithmetic divergence
          continue;
        }
        mismatches++;
        if (!firstFailure) {
          firstFailure = { inHex, expectedHex, actualHex };
        }
      }
    }

    assert.equal(
      mismatches,
      0,
      `${name} had ${mismatches} bit parity failures against C reference; first failure: ${JSON.stringify(firstFailure)}`,
    );
  }
});

test("5-D1: Exact bit parity for binary functions against C fdlibm 5.3 corpus", () => {
  // 1. atan2(y, x)
  {
    const corpusPath = path.join(fixturesDir, "corpus-atan2.json");
    const corpus: [string, string, string][] = JSON.parse(fs.readFileSync(corpusPath, "utf8"));
    assert.ok(corpus.length >= 4000, "atan2 corpus must contain at least 4000 cases");

    let mismatches = 0;
    let firstFailure: { yHex: string; xHex: string; expectedHex: string; actualHex: string } | null = null;

    for (const [yHex, xHex, expectedHex] of corpus) {
      const y = hexToDouble(yHex);
      const x = hexToDouble(xHex);
      const actual = dmath.atan2(y, x);
      const actualHex = doubleToHex(actual);

      if (actualHex !== expectedHex) {
        if (Number.isNaN(actual) && Number.isNaN(hexToDouble(expectedHex))) {
          continue;
        }
        mismatches++;
        if (!firstFailure) {
          firstFailure = { yHex, xHex, expectedHex, actualHex };
        }
      }
    }

    assert.equal(
      mismatches,
      0,
      `atan2 had ${mismatches} bit parity failures; first failure: ${JSON.stringify(firstFailure)}`,
    );
  }

  // 2. pow(x, y)
  {
    const corpusPath = path.join(fixturesDir, "corpus-pow.json");
    const corpus: [string, string, string][] = JSON.parse(fs.readFileSync(corpusPath, "utf8"));
    assert.ok(corpus.length >= 4000, "pow corpus must contain at least 4000 cases");

    let mismatches = 0;
    let firstFailure: { xHex: string; yHex: string; expectedHex: string; actualHex: string } | null = null;

    for (const [xHex, yHex, expectedHex] of corpus) {
      const x = hexToDouble(xHex);
      const y = hexToDouble(yHex);
      const actual = dmath.pow(x, y);
      const actualHex = doubleToHex(actual);

      if (actualHex !== expectedHex) {
        if (Number.isNaN(actual) && Number.isNaN(hexToDouble(expectedHex))) {
          continue;
        }
        mismatches++;
        if (!firstFailure) {
          firstFailure = { xHex, yHex, expectedHex, actualHex };
        }
      }
    }

    assert.equal(
      mismatches,
      0,
      `pow had ${mismatches} bit parity failures; first failure: ${JSON.stringify(firstFailure)}`,
    );
  }

  // 3. hypot(x, y)
  {
    const corpusPath = path.join(fixturesDir, "corpus-hypot.json");
    const corpus: [string, string, string][] = JSON.parse(fs.readFileSync(corpusPath, "utf8"));
    assert.ok(corpus.length >= 4000, "hypot corpus must contain at least 4000 cases");

    let mismatches = 0;
    let firstFailure: { xHex: string; yHex: string; expectedHex: string; actualHex: string } | null = null;

    for (const [xHex, yHex, expectedHex] of corpus) {
      const x = hexToDouble(xHex);
      const y = hexToDouble(yHex);
      const actual = dmath.hypot(x, y);
      const actualHex = doubleToHex(actual);

      if (actualHex !== expectedHex) {
        if (Number.isNaN(actual) && Number.isNaN(hexToDouble(expectedHex))) {
          continue;
        }
        mismatches++;
        if (!firstFailure) {
          firstFailure = { xHex, yHex, expectedHex, actualHex };
        }
      }
    }

    assert.equal(
      mismatches,
      0,
      `hypot had ${mismatches} bit parity failures; first failure: ${JSON.stringify(firstFailure)}`,
    );
  }
});

test("5-D1: High-precision verification within 2 ulp of mpmath 60-decimal reference", () => {
  const refPath = path.join(fixturesDir, "mpmath-reference.json");
  const ref = JSON.parse(fs.readFileSync(refPath, "utf8"));

  const fnMap: Record<string, Function> = {
    log: dmath.log,
    exp: dmath.exp,
    sin: dmath.sin,
    cos: dmath.cos,
    atan: dmath.atan,
    atan2: dmath.atan2,
    pow: dmath.pow,
    hypot: dmath.hypot,
  };

  for (const [fnName, cases] of Object.entries(ref)) {
    const fn = fnMap[fnName];
    assert.ok(fn, `Missing function mapping for ${fnName}`);
    assert.equal((cases as any[]).length, 500, `${fnName} must have 500 reference cases`);

    let maxUlp = 0n;
    let exceedCount = 0;

    for (const entry of cases as any[]) {
      let actual: number;
      let expected: number;

      if (entry.length === 2) {
        const [xHex, refHex] = entry;
        actual = fn(hexToDouble(xHex));
        expected = hexToDouble(refHex);
      } else {
        const [in1Hex, in2Hex, refHex] = entry;
        actual = fn(hexToDouble(in1Hex), hexToDouble(in2Hex));
        expected = hexToDouble(refHex);
      }

      const measured = ulpDistance(actual, expected);
      const dist = typeof measured === "bigint" ? measured : 1n << 64n; // NaN on one side counts as far beyond 2 ulp
      if (dist > maxUlp) maxUlp = dist;
      if (dist > 2n) exceedCount++;
    }

    assert.ok(
      maxUlp <= 2n,
      `${fnName} exceeded 2 ulp distance: max ulp = ${maxUlp}, count exceeding 2 ulp = ${exceedCount}`,
    );
    assert.equal(exceedCount, 0, `${fnName} has ${exceedCount} cases exceeding 2 ulp`);
  }
});

test("5-D1: Exact floorLog2, ceilLog2, and pow2 boundaries and special cases", () => {
  // 1. Powers of two for all integer exponents from -1074 to 1023
  for (let k = -1074; k <= 1023; k++) {
    const p = dmath.pow2(k);
    assert.equal(Number.isFinite(p), true, `pow2(${k}) must be finite`);
    assert.ok(p > 0, `pow2(${k}) must be strictly positive`);

    const fl = dmath.floorLog2(p);
    const cl = dmath.ceilLog2(p);
    assert.equal(fl, k, `floorLog2(pow2(${k})) must equal ${k}`);
    assert.equal(cl, k, `ceilLog2(pow2(${k})) must equal ${k}`);
  }

  // 2. Direct boundaries below and above powers of two
  for (const k of [-1000, -100, -10, -2, -1, 0, 1, 2, 10, 100, 1000]) {
    const p = dmath.pow2(k);
    const hx = getHighWord(p);
    const lx = getLowWord(p);

    // One bit below p
    let below: number;
    if (lx === 0) {
      below = fromWords((hx - 1) | 0, 0xffffffff);
    } else {
      below = fromWords(hx, (lx - 1) >>> 0);
    }

    // One bit above p
    let above: number;
    if (lx === 0xffffffff) {
      above = fromWords((hx + 1) | 0, 0);
    } else {
      above = fromWords(hx, (lx + 1) >>> 0);
    }

    assert.equal(dmath.floorLog2(below), k - 1, `floorLog2 directly below 2^${k} must be ${k - 1}`);
    assert.equal(dmath.ceilLog2(below), k, `ceilLog2 directly below 2^${k} must be ${k}`);

    assert.equal(dmath.floorLog2(above), k, `floorLog2 directly above 2^${k} must be ${k}`);
    assert.equal(dmath.ceilLog2(above), k + 1, `ceilLog2 directly above 2^${k} must be ${k + 1}`);
  }

  // 3. Subnormals
  const minSubnormal = fromWords(0, 1); // 2^-1074
  assert.equal(dmath.floorLog2(minSubnormal), -1074);
  assert.equal(dmath.ceilLog2(minSubnormal), -1074);

  const subnormalAboveMin = fromWords(0, 2); // 2^-1073
  assert.equal(dmath.floorLog2(subnormalAboveMin), -1073);
  assert.equal(dmath.ceilLog2(subnormalAboveMin), -1073);

  const subnormalBetween = fromWords(0, 3); // 2^-1074 * 3
  assert.equal(dmath.floorLog2(subnormalBetween), -1073);
  assert.equal(dmath.ceilLog2(subnormalBetween), -1072);

  const maxSubnormal = fromWords(0x000fffff, 0xffffffff);
  assert.equal(dmath.floorLog2(maxSubnormal), -1023);
  assert.equal(dmath.ceilLog2(maxSubnormal), -1022);

  const minNormal = fromWords(0x00100000, 0); // 2^-1022
  assert.equal(dmath.floorLog2(minNormal), -1022);
  assert.equal(dmath.ceilLog2(minNormal), -1022);

  // 4. Special values: 0, -0, negative, Inf, NaN
  assert.equal(dmath.floorLog2(0.0), -Infinity);
  assert.equal(dmath.ceilLog2(0.0), -Infinity);
  assert.equal(dmath.floorLog2(-0.0), -Infinity);
  assert.equal(dmath.ceilLog2(-0.0), -Infinity);

  assert.ok(Number.isNaN(dmath.floorLog2(-1.0)));
  assert.ok(Number.isNaN(dmath.ceilLog2(-1.0)));
  assert.ok(Number.isNaN(dmath.floorLog2(-1e-300)));
  assert.ok(Number.isNaN(dmath.ceilLog2(-1e-300)));

  assert.equal(dmath.floorLog2(Infinity), Infinity);
  assert.equal(dmath.ceilLog2(Infinity), Infinity);

  assert.ok(Number.isNaN(dmath.floorLog2(-Infinity)));
  assert.ok(Number.isNaN(dmath.ceilLog2(-Infinity)));

  assert.ok(Number.isNaN(dmath.floorLog2(NaN)));
  assert.ok(Number.isNaN(dmath.ceilLog2(NaN)));

  // 5. pow2 edge cases
  assert.equal(dmath.pow2(1024), Infinity);
  assert.equal(dmath.pow2(2000), Infinity);
  assert.equal(dmath.pow2(-1075), 0.0);
  assert.equal(dmath.pow2(-2000), 0.0);
  assert.equal(dmath.pow2(Infinity), Infinity);
  assert.equal(dmath.pow2(-Infinity), 0.0);
  assert.ok(Number.isNaN(dmath.pow2(NaN)));
  assert.ok(Number.isNaN(dmath.pow2(0.5)));
  assert.ok(Number.isNaN(dmath.pow2(2.3)));
});

test("5-D1: Exact constants bit pattern verification against C sources", () => {
  // s_atan constants
  assert.equal(doubleToHex(atanhi[0]!), "3fddac670561bb4f");
  assert.equal(doubleToHex(atanhi[1]!), "3fe921fb54442d18");
  assert.equal(doubleToHex(atanhi[2]!), "3fef730bd281f69b");
  assert.equal(doubleToHex(atanhi[3]!), "3ff921fb54442d18");

  assert.equal(doubleToHex(atanlo[0]!), "3c7a2b7f222f65e2");
  assert.equal(doubleToHex(atanlo[1]!), "3c81a62633145c07");
  assert.equal(doubleToHex(atanlo[2]!), "3c7007887af0cbbd");
  assert.equal(doubleToHex(atanlo[3]!), "3c91a62633145c07");

  assert.equal(doubleToHex(aT[0]!), "3fd555555555550d");
  assert.equal(doubleToHex(aT[1]!), "bfc999999998ebc4");
  assert.equal(doubleToHex(aT[2]!), "3fc24924920083ff");
  assert.equal(doubleToHex(aT[3]!), "bfbc71c6fe231671");
  assert.equal(doubleToHex(aT[4]!), "3fb745cdc54c206e");
  assert.equal(doubleToHex(aT[5]!), "bfb3b0f2af749a6d");
  assert.equal(doubleToHex(aT[6]!), "3fb10d66a0d03d51");
  assert.equal(doubleToHex(aT[7]!), "bfadde2d52defd9a");
  assert.equal(doubleToHex(aT[8]!), "3fa97b4b24760deb");
  assert.equal(doubleToHex(aT[9]!), "bfa2b4442c6a6c2f");
  assert.equal(doubleToHex(aT[10]!), "3f90ad3ae322da11");

  // e_rem_pio2 constants
  assert.equal(two_over_pi.length, 66);
  assert.equal(two_over_pi[0], 0xa2f983);
  assert.equal(two_over_pi[1], 0x6e4e44);
  assert.equal(two_over_pi[65], 0xc08c6b);
  assert.equal(npio2_hw.length, 32);
  assert.equal(npio2_hw[0], 0x3ff921fb);
  assert.equal(npio2_hw[31], 0x404921fb);
});

test("5-D1: Red control / Fail-before 5-D1: native Math divergence counting", () => {
  const fnsUnary = ["log", "exp", "sin", "cos", "atan"] as const;
  const nativeCounts: Record<string, { mismatches: number; total: number }> = {};

  for (const fn of fnsUnary) {
    const corpusPath = path.join(fixturesDir, `corpus-${fn}.json`);
    const corpus: [string, string][] = JSON.parse(fs.readFileSync(corpusPath, "utf8"));
    let mismatches = 0;
    for (const [inHex, expHex] of corpus) {
      const nat = (Math as any)[fn](hexToDouble(inHex));
      if (doubleToHex(nat) !== expHex) {
        if (Number.isNaN(nat) && Number.isNaN(hexToDouble(expHex))) continue;
        mismatches++;
      }
    }
    nativeCounts[fn] = { mismatches, total: corpus.length };
  }

  const corpusAtan2: [string, string, string][] = JSON.parse(
    fs.readFileSync(path.join(fixturesDir, "corpus-atan2.json"), "utf8"),
  );
  let nativeMismatchesAtan2 = 0;
  for (const [yHex, xHex, expHex] of corpusAtan2) {
    const nat = Math.atan2(hexToDouble(yHex), hexToDouble(xHex));
    if (doubleToHex(nat) !== expHex) {
      if (Number.isNaN(nat) && Number.isNaN(hexToDouble(expHex))) continue;
      nativeMismatchesAtan2++;
    }
  }
  nativeCounts["atan2"] = { mismatches: nativeMismatchesAtan2, total: corpusAtan2.length };

  const corpusPow: [string, string, string][] = JSON.parse(
    fs.readFileSync(path.join(fixturesDir, "corpus-pow.json"), "utf8"),
  );
  let nativeMismatchesPow = 0;
  for (const [xHex, yHex, expHex] of corpusPow) {
    const nat = Math.pow(hexToDouble(xHex), hexToDouble(yHex));
    if (doubleToHex(nat) !== expHex) {
      if (Number.isNaN(nat) && Number.isNaN(hexToDouble(expHex))) continue;
      nativeMismatchesPow++;
    }
  }
  nativeCounts["pow"] = { mismatches: nativeMismatchesPow, total: corpusPow.length };

  const corpusHypot: [string, string, string][] = JSON.parse(
    fs.readFileSync(path.join(fixturesDir, "corpus-hypot.json"), "utf8"),
  );
  let nativeMismatchesHypot = 0;
  for (const [xHex, yHex, expHex] of corpusHypot) {
    const nat = Math.hypot(hexToDouble(xHex), hexToDouble(yHex));
    if (doubleToHex(nat) !== expHex) {
      if (Number.isNaN(nat) && Number.isNaN(hexToDouble(expHex))) continue;
      nativeMismatchesHypot++;
    }
  }
  nativeCounts["hypot"] = { mismatches: nativeMismatchesHypot, total: corpusHypot.length };

  let totalNativeDeviations = 0;
  for (const info of Object.values(nativeCounts)) {
    totalNativeDeviations += info.mismatches;
  }

  // The red control mandates that native Math has deviations > 0 for at least one function
  assert.ok(
    totalNativeDeviations > 0,
    `Native Math functions must demonstrate bit divergence from reference (found: ${totalNativeDeviations})`,
  );
  assert.ok(nativeMismatchesAtan2 > 0, "Native Math.atan2 must demonstrate bit divergence");
  assert.ok(nativeMismatchesPow > 0, "Native Math.pow must demonstrate bit divergence");
  assert.ok(nativeMismatchesHypot > 0, "Native Math.hypot must demonstrate bit divergence");
});

test("5-D1: Runtime microbenchmark and Box-Muller projection", () => {
  const N = 100_000;
  const xs = new Float64Array(N);
  const ys = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    xs[i] = 0.1 + (i % 1000) * 0.001;
    ys[i] = 0.2 + (i % 500) * 0.002;
  }

  function bench(fn: (x: number, y: number) => number): number {
    for (let i = 0; i < 5000; i++) fn(xs[i]!, ys[i]!);
    const t0 = performance.now();
    for (let i = 0; i < N; i++) fn(xs[i]!, ys[i]!);
    const t1 = performance.now();
    return ((t1 - t0) * 1e6) / N; // ns per call
  }

  const nativeLog = bench((x) => Math.log(x));
  const dmathLog = bench((x) => dmath.log(x));

  const nativeExp = bench((x) => Math.exp(x));
  const dmathExp = bench((x) => dmath.exp(x));

  const nativeSin = bench((x) => Math.sin(x));
  const dmathSin = bench((x) => dmath.sin(x));

  const nativeCos = bench((x) => Math.cos(x));
  const dmathCos = bench((x) => dmath.cos(x));

  const nativePow = bench((x, y) => Math.pow(x, y));
  const dmathPow = bench((x, y) => dmath.pow(x, y));

  const nativeHypot = bench((x, y) => Math.hypot(x, y));
  const dmathHypot = bench((x, y) => dmath.hypot(x, y));

  const nativeSqrt = bench((x) => Math.sqrt(x));

  // 2048 Box-Muller pairs: 1 log, 1 sin, 1 cos, 1 sqrt per pair
  const bmNativeMs = (2048 * (nativeLog + nativeSin + nativeCos + nativeSqrt)) / 1e6;
  const bmDmathMs = (2048 * (dmathLog + dmathSin + dmathCos + nativeSqrt)) / 1e6;

  // Timings are diagnostics only: under the parallel unit suite they are not a
  // stable contract. The performance gate (plan 5d v2, section 5, lane L)
  // measures them on their own; here they must merely be finite.
  for (const [name, ns] of Object.entries({ dmathLog, dmathExp, dmathSin, dmathCos, dmathPow, dmathHypot })) {
    assert.ok(Number.isFinite(ns) && ns > 0, `${name} timing must be a positive finite number`);
  }
  assert.ok(Number.isFinite(bmDmathMs) && Number.isFinite(bmNativeMs), "Box-Muller projection must be finite");
  console.log(`diagnostic ns/call log ${dmathLog.toFixed(1)} exp ${dmathExp.toFixed(1)} sin ${dmathSin.toFixed(1)} cos ${dmathCos.toFixed(1)} pow ${dmathPow.toFixed(1)} hypot ${dmathHypot.toFixed(1)}; 2048 Box-Muller pairs ${bmDmathMs.toFixed(3)} ms vs native ${bmNativeMs.toFixed(3)} ms`);
});

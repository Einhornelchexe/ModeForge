import assert from "node:assert/strict";
import test from "node:test";
import { alphaMcDecimationFactor } from "../../packages/image/src/aperture.ts";
import { causticDecimationFactor, createNoisePairStream } from "../../packages/image/src/frame-null.ts";
import {
  ALPHA_MC_TARGET_DEC_SIGMA_PX,
  CAUSTIC_MC_TARGET_DEC_SIGMA_PX,
} from "../../packages/image/src/thresholds.ts";

// Stage 5d review fixes (Sol 6): re-entrancy of the Box-Muller pair stream
// and the exact power-of-two boundary semantics of both decimation helpers.

test("re-entrancy: pair() with a proxy output whose index-0 setter re-enters pair() on the same stream stays bit-identical to a fresh stream", () => {
  const seed = 20261007;

  // Reference: pair 0 and pair 1 of a fresh stream with the same seed.
  const fresh = createNoisePairStream(seed);
  const freshPair0: [number, number] = [0, 0];
  fresh.pair(freshPair0);
  const freshPair1: [number, number] = [0, 0];
  fresh.pair(freshPair1);

  // The outer call draws pair 0. Writing index 0 re-enters pair() on the SAME
  // stream, which draws pair 1 and therefore overwrites the shared trig
  // scratch. The outer pair must still be pair 0, bit for bit.
  const stream = createNoisePairStream(seed);
  const nestedOut: [number, number] = [0, 0];
  let nestedCalls = 0;
  const target: [number, number] = [0, 0];
  const proxy = new Proxy<[number, number]>(target, {
    set(setTarget, property, value) {
      if (typeof property === "string" && property === "0" && nestedCalls === 0) {
        nestedCalls += 1;
        stream.pair(nestedOut);
      }
      if (typeof property === "string") {
        const index = Number(property);
        if (index === 0) setTarget[0] = value;
        else if (index === 1) setTarget[1] = value;
      }
      return true;
    },
  });
  stream.pair(proxy);

  assert.equal(nestedCalls, 1, "the index-0 trap must re-enter pair() exactly once");

  const outer = Float64Array.from(target);
  const outerBits = new BigUint64Array(outer.buffer);
  const fresh0 = Float64Array.from(freshPair0);
  const fresh0Bits = new BigUint64Array(fresh0.buffer);
  assert.equal(outerBits[0], fresh0Bits[0], "outer pair member 0 must equal fresh pair 0 member 0 bitwise");
  assert.equal(outerBits[1], fresh0Bits[1], "outer pair member 1 must equal fresh pair 0 member 1 bitwise");

  const nested = Float64Array.from(nestedOut);
  const nestedBits = new BigUint64Array(nested.buffer);
  const fresh1 = Float64Array.from(freshPair1);
  const fresh1Bits = new BigUint64Array(fresh1.buffer);
  assert.equal(nestedBits[0], fresh1Bits[0], "nested pair member 0 must equal fresh pair 1 member 0 bitwise");
  assert.equal(nestedBits[1], fresh1Bits[1], "nested pair member 1 must equal fresh pair 1 member 1 bitwise");
});

// One double below / exactly on / one double above 2^k, for boundary probes.
function doubledRatio(k: number, side: "below" | "on" | "above"): number {
  const ulp = 2 ** -52;
  const base = 2 ** k;
  if (side === "below") return base * (1 - ulp);
  if (side === "on") return base;
  return base * (1 + ulp);
}

test("boundary: causticDecimationFactor uses the exact floor step directly below, on, and above powers of two", () => {
  const targetSigma = CAUSTIC_MC_TARGET_DEC_SIGMA_PX;
  for (const k of [0, 1, 2, 7, 8, 12, 13]) {
    const below = doubledRatio(k, "below");
    const on = doubledRatio(k, "on");
    const above = doubledRatio(k, "above");
    // Exact log2 of the just-below double is k - epsilon -> floor k - 1,
    // clamped to >= 0 by the no-decimation guard and to 2^12 by the cap.
    const exponentBelow = Math.max(0, k - 1);
    assert.equal(
      causticDecimationFactor(below * targetSigma),
      2 ** Math.min(12, exponentBelow),
      `k=${k}: ratio ${below} must decimate by 2^min(12, ${exponentBelow})`,
    );
    assert.equal(
      causticDecimationFactor(on * targetSigma),
      2 ** Math.min(12, k),
      `k=${k}: ratio ${on} must decimate by 2^min(12, ${k})`,
    );
    assert.equal(
      causticDecimationFactor(above * targetSigma),
      2 ** Math.min(12, k),
      `k=${k}: ratio ${above} must decimate by 2^min(12, ${k})`,
    );
  }
});

test("boundary: alphaMcDecimationFactor uses the exact ceiling step directly below, on, and above powers of two", () => {
  const targetSigma = ALPHA_MC_TARGET_DEC_SIGMA_PX;
  for (const k of [0, 1, 2, 7, 8, 10]) {
    const below = doubledRatio(k, "below");
    const on = doubledRatio(k, "on");
    const above = doubledRatio(k, "above");
    // Exact log2: the just-below double and 2^k itself ceil to k, the
    // just-above double ceils to k + 1. The minor request equals the major,
    // so the minor-axis guard never further reduces these factors.
    assert.equal(
      alphaMcDecimationFactor(below * targetSigma, below * targetSigma),
      2 ** k,
      `k=${k}: ratio ${below} must decimate by 2^${k}`,
    );
    assert.equal(
      alphaMcDecimationFactor(on * targetSigma, on * targetSigma),
      2 ** k,
      `k=${k}: ratio ${on} must decimate by 2^${k}`,
    );
    assert.equal(
      alphaMcDecimationFactor(above * targetSigma, above * targetSigma),
      2 ** (k + 1),
      `k=${k}: ratio ${above} must decimate by 2^${k + 1}`,
    );
  }
});

test("documentation spike: the native floor log2 template rounds the 255.99999999999994 boundary up while the exact kernel does not", (t) => {
  const boundaryRatio = 255.99999999999994;
  const exactFactor = causticDecimationFactor(boundaryRatio * CAUSTIC_MC_TARGET_DEC_SIGMA_PX);
  assert.equal(exactFactor, 128, "exact kernel must yield factor 128 at ratio 255.99999999999994");

  const nativeExponent = Math.floor(Math.log2(boundaryRatio));
  if (nativeExponent === 7) {
    t.skip(
      "native floor of log2(255.99999999999994) happens to be exact on this engine; " +
        "the native-vs-exact deviation documentation assertion is skipped",
    );
    return;
  }
  assert.equal(
    2 ** nativeExponent,
    256,
    "native template rounds the boundary ratio up to factor 256 - the exact kernel must not follow it",
  );
});

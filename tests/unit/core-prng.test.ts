import assert from "node:assert/strict";
import test from "node:test";
import { mulberry32, uniformOpen01 } from "../../packages/core/src/index.ts";

function imageMulberry32Uint32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return (t ^ (t >>> 14)) >>> 0;
  };
}

test("O-6.1: mulberry32 first 1024 uint32 values match image private copy", () => {
  const seed = 0xa1fa5eed;
  const coreNext = mulberry32(seed);
  const imageNext = imageMulberry32Uint32(seed);
  for (let index = 0; index < 1024; index += 1) {
    assert.equal(coreNext(), imageNext(), `draw ${index}`);
  }
});

test("O-6.1: uniformOpen01 stays in (0, 1) over 2^20 draws", () => {
  const next = mulberry32(0xdecafbad);
  let min = 1;
  let max = 0;
  for (let index = 0; index < 1 << 20; index += 1) {
    const value = uniformOpen01(next);
    if (value < min) min = value;
    if (value > max) max = value;
  }
  assert.ok(min > 0);
  assert.ok(max < 1);
});

test("O-6.1: mulberry32 and uniformOpen01 are deterministic", () => {
  const run = () => {
    const next = mulberry32(0xa1fa5eed);
    const uints = Array.from({ length: 16 }, () => next());
    const uniforms = Array.from({ length: 16 }, () => uniformOpen01(next));
    return { uints, uniforms };
  };
  assert.deepEqual(run(), run());
});

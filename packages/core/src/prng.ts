/** mulberry32-v1: deterministic uint32 PRNG (Plan §6.1). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return (t ^ (t >>> 14)) >>> 0;
  };
}

/** Map the next uint32 draw to an open-unit uniform in (0, 1). */
export function uniformOpen01(next: () => number): number {
  return (next() + 0.5) / 4294967296;
}

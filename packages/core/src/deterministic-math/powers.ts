/*
 * Exact power-of-two level extraction and reconstruction helpers.
 *
 * Designed for engine-independent binary64 calculations without approximation error.
 */

import { fromWords, getHighWord, getLowWord } from "./fdlibm.ts";

/**
 * Return floor(log2(x)) determined exactly via IEEE 754 exponent and mantissa bits.
 *
 * Defined behavior:
 * - x > 0: exact integer floor of base-2 logarithm
 * - x == 0 (+0 or -0): -Infinity
 * - x < 0 or NaN: NaN
 * - x == +Infinity: +Infinity
 */
export function floorLog2(x: number): number {
  if (Number.isNaN(x) || x < 0) return NaN;
  if (x === 0) return -Infinity;
  if (x === Infinity) return Infinity;

  const hx = getHighWord(x);
  const lx = getLowWord(x);
  const ix = hx & 0x7fffffff;

  /* Normal double */
  if (ix >= 0x00100000) {
    return ((ix >>> 20) - 1023) | 0;
  }

  /* Subnormal double */
  if (ix > 0) {
    const lz = (Math.clz32(ix) - 12) | 0;
    return (-1023 - lz) | 0;
  }

  const lz = Math.clz32(lx);
  return (-1043 - lz) | 0;
}

/**
 * Return ceil(log2(x)) determined exactly via IEEE 754 exponent and mantissa bits.
 *
 * Defined behavior:
 * - x > 0: exact integer ceiling of base-2 logarithm
 * - x == 0 (+0 or -0): -Infinity
 * - x < 0 or NaN: NaN
 * - x == +Infinity: +Infinity
 */
export function ceilLog2(x: number): number {
  if (Number.isNaN(x) || x < 0) return NaN;
  if (x === 0) return -Infinity;
  if (x === Infinity) return Infinity;

  const hx = getHighWord(x);
  const lx = getLowWord(x);
  const ix = hx & 0x7fffffff;

  /* Normal double */
  if (ix >= 0x00100000) {
    const e = ((ix >>> 20) - 1023) | 0;
    const hasFraction = ((ix & 0x000fffff) | lx) !== 0;
    return hasFraction ? (e + 1) | 0 : e;
  }

  /* Subnormal double */
  if (ix > 0) {
    const lz = (Math.clz32(ix) - 12) | 0;
    const bitPos = (31 - Math.clz32(ix)) | 0;
    const hasFraction = (ix & ~(1 << bitPos)) !== 0 || lx !== 0;
    const e = (-1023 - lz) | 0;
    return hasFraction ? (e + 1) | 0 : e;
  }

  const lz = Math.clz32(lx);
  const bitPos = (31 - lz) | 0;
  const hasFraction = (lx & ~(1 << bitPos)) !== 0;
  const e = (-1043 - lz) | 0;
  return hasFraction ? (e + 1) | 0 : e;
}

/**
 * Exact power of two 2^k for integer exponent k in binary64.
 *
 * Defined behavior:
 * - k in [-1022, 1023]: exact normal power of 2
 * - k in [-1074, -1023]: exact subnormal power of 2
 * - k > 1023: +Infinity (overflow)
 * - k < -1074: +0.0 (underflow)
 * - k == +Infinity: +Infinity
 * - k == -Infinity: +0.0
 * - non-integer or NaN: NaN
 */
export function pow2(k: number): number {
  if (Number.isNaN(k)) return NaN;
  if (k === Infinity) return Infinity;
  if (k === -Infinity) return 0.0;
  if (!Number.isInteger(k)) return NaN;

  if (k > 1023) return Infinity;
  if (k < -1074) return 0.0;

  if (k >= -1022) {
    return fromWords(((k + 1023) << 20) | 0, 0);
  }

  const bitOffset = (k + 1074) | 0;
  if (bitOffset < 32) {
    return fromWords(0, (1 << bitOffset) >>> 0);
  } else {
    return fromWords((1 << (bitOffset - 32)) | 0, 0);
  }
}

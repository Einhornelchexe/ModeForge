/*
 * ====================================================
 * Copyright (C) 2004 by Sun Microsystems, Inc. All rights reserved.
 *
 * Permission to use, copy, modify, and distribute this
 * software is freely granted, provided that this notice 
 * is preserved.
 * ====================================================
 *
 * From fdlibm 5.3: fdlibm.h
 */

/**
 * Low-level binary64 word access utilities with explicit little-endian handling.
 * In IEEE 754 double-precision binary64 format:
 * Little-endian layout:
 * - low 32 bits at index 0 (bytes 0..3)
 * - high 32 bits at index 1 (bytes 4..7)
 */

const buffer = new ArrayBuffer(8);
const f64 = new Float64Array(buffer);
const i32 = new Int32Array(buffer);
const u32 = new Uint32Array(buffer);

// Verify runtime endianness at module initialization
f64[0] = 1.0; // High word of 1.0 is 0x3ff00000, low word is 0
const isLittleEndian = u32[1] === 0x3ff00000;
const HI_INDEX = isLittleEndian ? 1 : 0;
const LO_INDEX = isLittleEndian ? 0 : 1;

/** Extract high 32 bits as a signed 32-bit integer (__HI in fdlibm). */
export function getHighWord(x: number): number {
  f64[0] = x;
  return i32[HI_INDEX] | 0;
}

/** Extract low 32 bits as an unsigned 32-bit integer (__LO in fdlibm). */
export function getLowWord(x: number): number {
  f64[0] = x;
  return u32[LO_INDEX] >>> 0;
}

/** Construct a double from high (signed) and low (unsigned) 32-bit words. */
export function fromWords(hi: number, lo: number): number {
  i32[HI_INDEX] = hi | 0;
  u32[LO_INDEX] = lo >>> 0;
  return f64[0];
}

/** Replace the high 32 bits of x while preserving low 32 bits. */
export function setHighWord(x: number, hi: number): number {
  f64[0] = x;
  i32[HI_INDEX] = hi | 0;
  return f64[0];
}

/** Replace the low 32 bits of x while preserving high 32 bits. */
export function setLowWord(x: number, lo: number): number {
  f64[0] = x;
  u32[LO_INDEX] = lo >>> 0;
  return f64[0];
}

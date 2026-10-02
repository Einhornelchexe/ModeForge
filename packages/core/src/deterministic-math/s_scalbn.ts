/*
 * ====================================================
 * Copyright (C) 1993 by Sun Microsystems, Inc. All rights reserved.
 *
 * Developed at SunSoft, a Sun Microsystems, Inc. business.
 * Permission to use, copy, modify, and distribute this
 * software is freely granted, provided that this notice 
 * is preserved.
 * ====================================================
 *
 * From fdlibm 5.3: s_scalbn.c
 */

import { getHighWord, getLowWord, setHighWord } from "./fdlibm.ts";
import { copysign } from "./s_copysign.ts";

const two54 = 1.80143985094819840000e16; /* 0x43500000, 0x00000000 */
const twom54 = 5.55111512312578270212e-17; /* 0x3C900000, 0x00000000 */
const hugeVal = 1.0e300;
const tinyVal = 1.0e-300;

/**
 * Compute x * 2^n by exponent manipulation rather than exponentiation or multiplication.
 */
export function scalbn(x: number, n: number): number {
  let hx = getHighWord(x);
  const lx = getLowWord(x);
  let k = (hx & 0x7ff00000) >> 20;

  if (k === 0) {
    if ((lx | (hx & 0x7fffffff)) === 0) return x; /* +-0 */
    x *= two54;
    hx = getHighWord(x);
    k = (((hx & 0x7ff00000) >> 20) - 54) | 0;
    if (n < -50000) return tinyVal * x; /* underflow */
  }

  if (k === 0x7ff) return x + x; /* NaN or Inf */

  k = (k + n) | 0;
  if (k > 0x7fe) return hugeVal * copysign(hugeVal, x); /* overflow */
  if (k > 0) {
    /* normal result */
    return setHighWord(x, (hx & (0x800fffff | 0)) | (k << 20));
  }
  if (k <= -54) {
    if (n > 50000) return hugeVal * copysign(hugeVal, x); /* overflow */
    else return tinyVal * copysign(tinyVal, x); /* underflow */
  }

  k = (k + 54) | 0; /* subnormal result */
  x = setHighWord(x, (hx & (0x800fffff | 0)) | (k << 20));
  return x * twom54;
}

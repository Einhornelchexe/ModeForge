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
 * From fdlibm 5.3: e_log.c
 */

import { fromWords, getHighWord, getLowWord } from "./fdlibm.ts";

const ln2_hi = 6.93147180369123816490e-01; /* 3fe62e42 fee00000 */
const ln2_lo = 1.90821492927058770002e-10; /* 3dea39ef 35793c76 */
const two54 = 1.80143985094819840000e16;   /* 43500000 00000000 */
const Lg1 = 6.666666666666735130e-01;       /* 3FE55555 55555593 */
const Lg2 = 3.999999999940941908e-01;       /* 3FD99999 9997FA04 */
const Lg3 = 2.857142874366239149e-01;       /* 3FD24924 94229359 */
const Lg4 = 2.222219843214978396e-01;       /* 3FCC71C5 1D8E78AF */
const Lg5 = 1.818357216161805012e-01;       /* 3FC74664 96CB03DE */
const Lg6 = 1.531383769920937332e-01;       /* 3FC39A09 D078C69F */
const Lg7 = 1.479819860511658591e-01;       /* 3FC2F112 DF3E5244 */
const zero = 0.0;

/**
 * Return the natural logarithm of x (__ieee754_log in fdlibm).
 */
export function __ieee754_log(x: number): number {
  let hfsq: number;
  let f: number;
  let s: number;
  let z: number;
  let R: number;
  let w: number;
  let t1: number;
  let t2: number;
  let dk: number;
  let k: number;
  let hx: number;
  let i: number;
  let j: number;
  let lx: number;

  hx = getHighWord(x);
  lx = getLowWord(x);

  k = 0;
  if (hx < 0x00100000) {
    /* x < 2**-1022 */
    if (((hx & 0x7fffffff) | lx) === 0) return -two54 / zero; /* log(+-0)=-inf */
    if (hx < 0) return (x - x) / zero; /* log(-#) = NaN */
    k -= 54;
    x *= two54; /* subnormal number, scale up x */
    hx = getHighWord(x);
  }
  if (hx >= 0x7ff00000) return x + x;
  k += ((hx >> 20) - 1023) | 0;
  hx &= 0x000fffff;
  i = (hx + 0x95f64) & 0x100000;
  x = fromWords(hx | (i ^ 0x3ff00000), getLowWord(x)); /* normalize x or x/2 */
  k += i >> 20;
  f = x - 1.0;
  if ((0x000fffff & (2 + hx)) < 3) {
    /* |f| < 2**-20 */
    if (f === zero) {
      if (k === 0) return zero;
      else {
        dk = k;
        return dk * ln2_hi + dk * ln2_lo;
      }
    }
    R = f * f * (0.5 - 0.33333333333333333 * f);
    if (k === 0) return f - R;
    else {
      dk = k;
      return dk * ln2_hi - ((R - dk * ln2_lo) - f);
    }
  }
  s = f / (2.0 + f);
  dk = k;
  z = s * s;
  i = (hx - 0x6147a) | 0;
  w = z * z;
  j = (0x6b851 - hx) | 0;
  t1 = w * (Lg2 + w * (Lg4 + w * Lg6));
  t2 = z * (Lg1 + w * (Lg3 + w * (Lg5 + w * Lg7)));
  i = (i | j) | 0;
  R = t2 + t1;
  if (i > 0) {
    hfsq = 0.5 * f * f;
    if (k === 0) return f - (hfsq - s * (hfsq + R));
    else return dk * ln2_hi - ((hfsq - (s * (hfsq + R) + dk * ln2_lo)) - f);
  } else {
    if (k === 0) return f - s * (f - R);
    else return dk * ln2_hi - ((s * (f - R) - dk * ln2_lo) - f);
  }
}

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
 * From fdlibm 5.3: s_floor.c
 */

import { fromWords, getHighWord, getLowWord } from "./fdlibm.ts";

const hugeVal = 1.0e300;

/**
 * Return x rounded toward -infinity to integral value.
 */
export function floor(x: number): number {
  let i0 = getHighWord(x);
  let i1 = getLowWord(x);
  const j0 = (((i0 >> 20) & 0x7ff) - 0x3ff) | 0;

  if (j0 < 20) {
    if (j0 < 0) {
      if (hugeVal + x > 0.0) {
        if (i0 >= 0) {
          i0 = 0;
          i1 = 0;
        } else if (((i0 & 0x7fffffff) | i1) !== 0) {
          i0 = 0xbff00000 | 0;
          i1 = 0;
        }
      }
    } else {
      const i = (0x000fffff >> j0) >>> 0;
      if (((i0 & i) | i1) === 0) return x; /* x is integral */
      if (hugeVal + x > 0.0) {
        if (i0 < 0) i0 = (i0 + ((0x00100000 >> j0) | 0)) | 0;
        i0 = (i0 & ~i) | 0;
        i1 = 0;
      }
    }
  } else if (j0 > 51) {
    if (j0 === 0x400) return x + x; /* inf or NaN */
    return x; /* x is integral */
  } else {
    const i = (0xffffffff >>> (j0 - 20)) >>> 0;
    if ((i1 & i) === 0) return x; /* x is integral */
    if (hugeVal + x > 0.0) {
      if (i0 < 0) {
        if (j0 === 20) {
          i0 = (i0 + 1) | 0;
        } else {
          const j = (i1 + (1 << (52 - j0))) >>> 0;
          if (j < i1) i0 = (i0 + 1) | 0; /* carry */
          i1 = j;
        }
      }
      i1 = (i1 & ~i) >>> 0;
    }
  }

  return fromWords(i0, i1);
}

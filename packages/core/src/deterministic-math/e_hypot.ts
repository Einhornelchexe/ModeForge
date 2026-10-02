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
 * From fdlibm 5.3: e_hypot.c
 */

import { fromWords, getHighWord, getLowWord, setHighWord } from "./fdlibm.ts";
import { sqrt } from "./sqrt.ts";

/**
 * Return sqrt(x^2 + y^2) (__ieee754_hypot in fdlibm).
 */
export function __ieee754_hypot(x: number, y: number): number {
  let a: number;
  let b: number;
  let t1: number;
  let t2: number;
  let y1: number;
  let y2: number;
  let w: number;
  let j: number;
  let k: number;
  let ha: number;
  let hb: number;

  ha = getHighWord(x) & 0x7fffffff; /* high word of x */
  hb = getHighWord(y) & 0x7fffffff; /* high word of y */
  if (hb > ha) {
    a = y;
    b = x;
    j = ha;
    ha = hb;
    hb = j;
  } else {
    a = x;
    b = y;
  }
  a = setHighWord(a, ha); /* a <- |a| */
  b = setHighWord(b, hb); /* b <- |b| */
  if (ha - hb > 0x3c00000) {
    return a + b; /* x/y > 2**60 */
  }
  k = 0;
  if (ha > 0x5f300000) {
    /* a > 2**500 */
    if (ha >= 0x7ff00000) {
      /* Inf or NaN */
      w = a + b; /* for sNaN */
      if (((ha & 0xfffff) | getLowWord(a)) === 0) w = a;
      if (((hb ^ 0x7ff00000) | getLowWord(b)) === 0) w = b;
      return w;
    }
    /* scale a and b by 2**-600 */
    ha = (ha - 0x25800000) | 0;
    hb = (hb - 0x25800000) | 0;
    k += 600;
    a = setHighWord(a, ha);
    b = setHighWord(b, hb);
  }
  if (hb < 0x20b00000) {
    /* b < 2**-500 */
    if (hb <= 0x000fffff) {
      /* subnormal b or 0 */
      if ((hb | getLowWord(b)) === 0) return a;
      t1 = fromWords(0x7fd00000, 0); /* t1 = 2^1022 */
      b *= t1;
      a *= t1;
      k -= 1022;
    } else {
      /* scale a and b by 2^600 */
      ha = (ha + 0x25800000) | 0; /* a *= 2^600 */
      hb = (hb + 0x25800000) | 0; /* b *= 2^600 */
      k -= 600;
      a = setHighWord(a, ha);
      b = setHighWord(b, hb);
    }
  }
  /* medium size a and b */
  w = a - b;
  if (w > b) {
    t1 = fromWords(ha, 0);
    t2 = a - t1;
    w = sqrt(t1 * t1 - (b * -b - t2 * (a + t1)));
  } else {
    a = a + a;
    y1 = fromWords(hb, 0);
    y2 = b - y1;
    t1 = fromWords((ha + 0x00100000) | 0, 0);
    t2 = a - t1;
    w = sqrt(t1 * y1 - (w * -w - (t1 * y2 + t2 * b)));
  }
  if (k !== 0) {
    t1 = fromWords((0x3ff00000 + (k << 20)) | 0, 0);
    return t1 * w;
  } else {
    return w;
  }
}

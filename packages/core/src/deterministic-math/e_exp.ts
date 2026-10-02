/*
 * ====================================================
 * Copyright (C) 2004 by Sun Microsystems, Inc. All rights reserved.
 *
 * Permission to use, copy, modify, and distribute this
 * software is freely granted, provided that this notice 
 * is preserved.
 * ====================================================
 *
 * From fdlibm 5.3: e_exp.c
 */

import { getHighWord, getLowWord, setHighWord } from "./fdlibm.ts";

const one = 1.0;
const halF = [0.5, -0.5];
const hugeVal = 1.0e300;
const twom1000 = 9.33263618503218878990e-302;    /* 2**-1000=0x01700000,0*/
const o_threshold = 7.09782712893383973096e02;  /* 0x40862E42, 0xFEFA39EF */
const u_threshold = -7.45133219101941108420e02; /* 0xc0874910, 0xD52D3051 */
const ln2HI = [
  6.93147180369123816490e-01,  /* 0x3fe62e42, 0xfee00000 */
  -6.93147180369123816490e-01, /* 0xbfe62e42, 0xfee00000 */
];
const ln2LO = [
  1.90821492927058770002e-10,  /* 0x3dea39ef, 0x35793c76 */
  -1.90821492927058770002e-10, /* 0xbdea39ef, 0x35793c76 */
];
const invln2 = 1.44269504088896338700e00;  /* 0x3ff71547, 0x652b82fe */
const P1 = 1.66666666666666019037e-01;     /* 0x3FC55555, 0x5555553E */
const P2 = -2.77777777770155933842e-03;    /* 0xBF66C16C, 0x16BEBD93 */
const P3 = 6.61375632143793436117e-05;     /* 0x3F11566A, 0xAF25DE2C */
const P4 = -1.65339022054652515390e-06;    /* 0xBEBBBD41, 0xC5D26BF1 */
const P5 = 4.13813679705723846039e-08;     /* 0x3E663769, 0x72BEA4D0 */

/**
 * Return exp(x) (__ieee754_exp in fdlibm).
 */
export function __ieee754_exp(x: number): number {
  let y: number;
  let hi: number;
  let lo: number;
  let c: number;
  let t: number;
  let k: number;
  let xsb: number;
  let hx: number;

  hx = getHighWord(x);
  xsb = (hx >> 31) & 1; /* sign bit of x */
  hx &= 0x7fffffff;     /* high word of |x| */

  /* filter out non-finite argument */
  if (hx >= 0x40862e42) {
    /* if |x|>=709.78... */
    if (hx >= 0x7ff00000) {
      if (((hx & 0xfffff) | getLowWord(x)) !== 0) return x + x; /* NaN */
      else return xsb === 0 ? x : 0.0; /* exp(+-inf)={inf,0} */
    }
    if (x > o_threshold) return hugeVal * hugeVal; /* overflow */
    if (x < u_threshold) return twom1000 * twom1000; /* underflow */
  }

  /* argument reduction */
  if (hx > 0x3fd62e42) {
    /* if |x| > 0.5 ln2 */
    if (hx < 0x3ff0a2b2) {
      /* and |x| < 1.5 ln2 */
      hi = x - ln2HI[xsb];
      lo = ln2LO[xsb];
      k = 1 - xsb - xsb;
    } else {
      k = (invln2 * x + halF[xsb]) | 0;
      t = k;
      hi = x - t * ln2HI[0]; /* t*ln2HI is exact here */
      lo = t * ln2LO[0];
    }
    x = hi - lo;
  } else if (hx < 0x3e300000) {
    /* when |x|<2**-28 */
    if (hugeVal + x > one) return one + x; /* trigger inexact */
    k = 0;
  } else {
    k = 0;
  }

  /* x is now in primary range */
  t = x * x;
  c = x - t * (P1 + t * (P2 + t * (P3 + t * (P4 + t * P5))));
  if (k === 0) return one - ((x * c) / (c - 2.0) - x);
  else y = one - ((lo! - (x * c) / (2.0 - c)) - hi!);

  if (k >= -1021) {
    const y_hi = (getHighWord(y) + (k << 20)) | 0;
    return setHighWord(y, y_hi);
  } else {
    const y_hi = (getHighWord(y) + ((k + 1000) << 20)) | 0;
    return setHighWord(y, y_hi) * twom1000;
  }
}

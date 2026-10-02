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
 * From fdlibm 5.3: k_sin.c
 */

import { getHighWord } from "./fdlibm.ts";

const half =  5.00000000000000000000e-01; /* 0x3FE00000, 0x00000000 */
const S1  = -1.66666666666666324348e-01; /* 0xBFC55555, 0x55555549 */
const S2  =  8.33333333332248946124e-03; /* 0x3F811111, 0x1110F8A6 */
const S3  = -1.98412698298579493134e-04; /* 0xBF2A01A0, 0x19C161D5 */
const S4  =  2.75573137070700676789e-06; /* 0x3EC71DE3, 0x57B1FE7D */
const S5  = -2.50507602534068634195e-08; /* 0xBE5AE5E6, 0x8A2B9CEB */
const S6  =  1.58969099521155010221e-10; /* 0x3DE5D93A, 0x5ACFD57C */

/**
 * Kernel sin function on [-pi/4, pi/4] (__kernel_sin in fdlibm).
 * @param x input bounded by ~pi/4
 * @param y tail of x
 * @param iy 0 if y is zero, 1 otherwise
 */
export function __kernel_sin(x: number, y: number, iy: number): number {
  let z: number;
  let r: number;
  let v: number;
  let ix: number;

  ix = getHighWord(x) & 0x7fffffff; /* high word of x */
  if (ix < 0x3e400000) {
    /* |x| < 2**-27 */
    if ((x | 0) === 0) return x; /* generate inexact */
  }
  z = x * x;
  v = z * x;
  r = S2 + z * (S3 + z * (S4 + z * (S5 + z * S6)));
  if (iy === 0) return x + v * (S1 + z * r);
  else return x - ((z * (half * y - v * r) - y) - v * S1);
}

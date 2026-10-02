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
 * From fdlibm 5.3: k_cos.c
 */

import { fromWords, getHighWord } from "./fdlibm.ts";

const one =  1.00000000000000000000e+00; /* 0x3FF00000, 0x00000000 */
const C1  =  4.16666666666666019037e-02; /* 0x3FA55555, 0x5555554C */
const C2  = -1.38888888888741095749e-03; /* 0xBF56C16C, 0x16C15177 */
const C3  =  2.48015872894767294178e-05; /* 0x3EFA01A0, 0x19CB1590 */
const C4  = -2.75573143513906633035e-07; /* 0xBE927E4F, 0x809C52AD */
const C5  =  2.08757232129817482790e-09; /* 0x3E21EE9E, 0xBDB4B1C4 */
const C6  = -1.13596475577881948265e-11; /* 0xBDA8FAE9, 0xBE8838D4 */

/**
 * Kernel cos function on [-pi/4, pi/4] (__kernel_cos in fdlibm).
 * @param x input bounded by ~pi/4
 * @param y tail of x
 */
export function __kernel_cos(x: number, y: number): number {
  let a: number;
  let hz: number;
  let z: number;
  let r: number;
  let qx: number;
  let ix: number;

  ix = getHighWord(x) & 0x7fffffff; /* ix = |x|'s high word */
  if (ix < 0x3e400000) {
    /* if |x| < 2**-27 */
    if ((x | 0) === 0) return one; /* generate inexact */
  }
  z = x * x;
  r = z * (C1 + z * (C2 + z * (C3 + z * (C4 + z * (C5 + z * C6)))));
  if (ix < 0x3fd33333) {
    /* if |x| < 0.3 */
    return one - (0.5 * z - (z * r - x * y));
  } else {
    if (ix > 0x3fe90000) {
      /* x > 0.78125 */
      qx = 0.28125;
    } else {
      qx = fromWords(ix - 0x00200000, 0); /* x/4 */
    }
    hz = 0.5 * z - qx;
    a = one - qx;
    return a - (hz - (z * r - x * y));
  }
}

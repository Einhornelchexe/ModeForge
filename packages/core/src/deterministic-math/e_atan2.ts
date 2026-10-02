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
 * From fdlibm 5.3: e_atan2.c
 */

import { getHighWord, getLowWord, setHighWord } from "./fdlibm.ts";
import { atan } from "./s_atan.ts";
import { fabs } from "./s_fabs.ts";

const tiny = 1.0e-300;
const zero = 0.0;
const pi_o_4 = 7.8539816339744827900e-01; /* 0x3FE921FB, 0x54442D18 */
const pi_o_2 = 1.5707963267948965580e00;  /* 0x3FF921FB, 0x54442D18 */
const pi     = 3.1415926535897931160e00;  /* 0x400921FB, 0x54442D18 */
const pi_lo  = 1.2246467991473531772e-16; /* 0x3CA1A626, 0x33145C07 */

/**
 * Return arctangent of y/x (__ieee754_atan2 in fdlibm).
 * @param y numerator
 * @param x denominator
 */
export function __ieee754_atan2(y: number, x: number): number {
  let z: number;
  let k: number;
  let m: number;
  let hx: number;
  let hy: number;
  let ix: number;
  let iy: number;
  let lx: number;
  let ly: number;

  hx = getHighWord(x);
  ix = hx & 0x7fffffff;
  lx = getLowWord(x);
  hy = getHighWord(y);
  iy = hy & 0x7fffffff;
  ly = getLowWord(y);

  if (
    (ix > 0x7ff00000 || (ix === 0x7ff00000 && lx !== 0)) ||
    (iy > 0x7ff00000 || (iy === 0x7ff00000 && ly !== 0))
  ) {
    /* x or y is NaN */
    return x + y;
  }

  if ((((hx - 0x3ff00000) | lx) === 0)) return atan(y); /* x=1.0 */
  m = ((hy >> 31) & 1) | ((hx >> 30) & 2); /* 2*sign(x)+sign(y) */

  /* when y = 0 */
  if ((iy | ly) === 0) {
    switch (m) {
      case 0:
      case 1:
        return y; /* atan(+-0,+anything)=+-0 */
      case 2:
        return pi + tiny; /* atan(+0,-anything) = pi */
      case 3:
        return -pi - tiny; /* atan(-0,-anything) =-pi */
    }
  }

  /* when x = 0 */
  if ((ix | lx) === 0) return hy < 0 ? -pi_o_2 - tiny : pi_o_2 + tiny;

  /* when x is INF */
  if (ix === 0x7ff00000) {
    if (iy === 0x7ff00000) {
      switch (m) {
        case 0:
          return pi_o_4 + tiny; /* atan(+INF,+INF) */
        case 1:
          return -pi_o_4 - tiny; /* atan(-INF,+INF) */
        case 2:
          return 3.0 * pi_o_4 + tiny; /* atan(+INF,-INF) */
        case 3:
          return -3.0 * pi_o_4 - tiny; /* atan(-INF,-INF) */
      }
    } else {
      switch (m) {
        case 0:
          return zero; /* atan(+...,+INF) */
        case 1:
          return -zero; /* atan(-...,+INF) */
        case 2:
          return pi + tiny; /* atan(+...,-INF) */
        case 3:
          return -pi - tiny; /* atan(-...,-INF) */
      }
    }
  }

  /* when y is INF */
  if (iy === 0x7ff00000) return hy < 0 ? -pi_o_2 - tiny : pi_o_2 + tiny;

  /* compute y/x */
  k = (iy - ix) >> 20;
  if (k > 60) z = pi_o_2 + 0.5 * pi_lo; /* |y/x| > 2**60 */
  else if (hx < 0 && k < -60) z = 0.0; /* |y|/x < -2**60 */
  else z = atan(fabs(y / x)); /* safe to do y/x */

  switch (m) {
    case 0:
      return z; /* atan(+,+) */
    case 1:
      return setHighWord(z, getHighWord(z) ^ (0x80000000 | 0)); /* atan(-,+) */
    case 2:
      return pi - (z - pi_lo); /* atan(+,-) */
    default:
      /* case 3 */
      return (z - pi_lo) - pi; /* atan(-,-) */
  }
}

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
 * From fdlibm 5.3: s_sin.c
 */

import { getHighWord } from "./fdlibm.ts";
import { __kernel_sin } from "./k_sin.ts";
import { __kernel_cos } from "./k_cos.ts";
import { __ieee754_rem_pio2 } from "./e_rem_pio2.ts";

// Shared scratch is safe: sin is non-recursive and JavaScript is single-threaded per realm.
const Y_SCRATCH = new Float64Array(2);

/**
 * Return sine of x (sin in fdlibm).
 */
export function sin(x: number): number {
  const y = Y_SCRATCH;
  y[0] = 0;
  y[1] = 0;
  const z = 0.0;
  let n: number;
  let ix: number;

  /* High word of x. */
  ix = getHighWord(x);

  /* |x| ~< pi/4 */
  ix &= 0x7fffffff;
  if (ix <= 0x3fe921fb) {
    return __kernel_sin(x, z, 0);
  } else if (ix >= 0x7ff00000) {
    /* sin(Inf or NaN) is NaN */
    return x - x;
  } else {
    /* argument reduction needed */
    n = __ieee754_rem_pio2(x, y);
    switch (n & 3) {
      case 0:
        return __kernel_sin(y[0]!, y[1]!, 1);
      case 1:
        return __kernel_cos(y[0]!, y[1]!);
      case 2:
        return -__kernel_sin(y[0]!, y[1]!, 1);
      default:
        return -__kernel_cos(y[0]!, y[1]!);
    }
  }
}

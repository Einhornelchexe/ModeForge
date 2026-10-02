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
 * From fdlibm 5.3: s_sin.c / s_cos.c
 */

import { getHighWord } from "./fdlibm.ts";
import { __kernel_sin } from "./k_sin.ts";
import { __kernel_cos } from "./k_cos.ts";
import { __ieee754_rem_pio2 } from "./e_rem_pio2.ts";

// Shared scratch is safe: sincos is non-recursive and JavaScript is
// single-threaded per realm.
const Y_SCRATCH = new Float64Array(2);

/**
 * Compute sine and cosine of x with one shared argument reduction.
 *
 * Writes out[0] = sin(x) and out[1] = cos(x). The small-|x| branch, the
 * Inf/NaN handling and the n & 3 selection mirror s_sin.ts and s_cos.ts
 * exactly, except __ieee754_rem_pio2 is called only once per input.
 */
export function sincos(x: number, out: Float64Array): void {
  const y = Y_SCRATCH;
  y[0] = 0;
  y[1] = 0;
  let n: number;
  let ix: number;

  /* High word of x. */
  ix = getHighWord(x);

  /* |x| ~< pi/4 */
  ix &= 0x7fffffff;
  if (ix <= 0x3fe921fb) {
    out[0] = __kernel_sin(x, 0.0, 0);
    out[1] = __kernel_cos(x, 0.0);
    return;
  }

  if (ix >= 0x7ff00000) {
    /* sin(Inf or NaN) and cos(Inf or NaN) are NaN */
    out[0] = x - x;
    out[1] = x - x;
    return;
  }

  n = __ieee754_rem_pio2(x, y);
  switch (n & 3) {
    case 0:
      out[0] = __kernel_sin(y[0]!, y[1]!, 1);
      out[1] = __kernel_cos(y[0]!, y[1]!);
      break;
    case 1:
      out[0] = __kernel_cos(y[0]!, y[1]!);
      out[1] = -__kernel_sin(y[0]!, y[1]!, 1);
      break;
    case 2:
      out[0] = -__kernel_sin(y[0]!, y[1]!, 1);
      out[1] = -__kernel_cos(y[0]!, y[1]!);
      break;
    default:
      out[0] = -__kernel_cos(y[0]!, y[1]!);
      out[1] = __kernel_sin(y[0]!, y[1]!, 1);
      break;
  }
}

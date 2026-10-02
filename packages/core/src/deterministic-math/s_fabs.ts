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
 * From fdlibm 5.3: s_fabs.c
 */

import { getHighWord, setHighWord } from "./fdlibm.ts";

/**
 * Return the absolute value of x by clearing the sign bit in the high word.
 */
export function fabs(x: number): number {
  return setHighWord(x, getHighWord(x) & 0x7fffffff);
}

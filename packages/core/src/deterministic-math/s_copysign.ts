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
 * From fdlibm 5.3: s_copysign.c
 */

import { getHighWord, setHighWord } from "./fdlibm.ts";

/**
 * Return a value with the magnitude of x and the sign bit of y.
 */
export function copysign(x: number, y: number): number {
  return setHighWord(
    x,
    (getHighWord(x) & 0x7fffffff) | (getHighWord(y) & (0x80000000 | 0)),
  );
}

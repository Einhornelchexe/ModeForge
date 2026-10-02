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
 * From fdlibm 5.3: k_rem_pio2.c
 */

import { scalbn } from "./s_scalbn.ts";

const init_jk = [2, 3, 4, 6];

const PIo2 = [
  1.57079625129699707031e00, /* 0x3FF921FB, 0x40000000 */
  7.54978941586159635335e-08, /* 0x3E74442D, 0x00000000 */
  5.39030252995776476554e-15, /* 0x3CF84698, 0x80000000 */
  3.28200341580791294123e-22, /* 0x3B78CC51, 0x60000000 */
  1.27065575308067607349e-29, /* 0x39F01B83, 0x80000000 */
  1.22933308981111328932e-36, /* 0x387A2520, 0x40000000 */
  2.73370053816464559624e-44, /* 0x36E38222, 0x80000000 */
  2.16741683877804819444e-51, /* 0x3569F31D, 0x00000000 */
];

const zero = 0.0;
const one = 1.0;
const two24 = 1.67772160000000000000e07;  /* 0x41700000, 0x00000000 */
const twon24 = 5.96046447753906250000e-08; /* 0x3E700000, 0x00000000 */

// Shared scratch buffers: __kernel_rem_pio2 is non-recursive and JavaScript is
// single-threaded per realm, so module-level storage is safe. The buffers are
// reset at the start of each call to match freshly allocated typed arrays.
const IQ_SCRATCH = new Int32Array(20);
const F_SCRATCH = new Float64Array(20);
const FQ_SCRATCH = new Float64Array(20);
const Q_SCRATCH = new Float64Array(20);

/**
 * Return last three digits of N with y = x - N*pi/2 so that |y| < pi/2 (__kernel_rem_pio2 in fdlibm).
 */
export function __kernel_rem_pio2(
  x: number[] | Float64Array,
  y: number[] | Float64Array,
  e0: number,
  nx: number,
  prec: number,
  ipio2: readonly number[],
): number {
  let jz: number;
  let jx: number;
  let jv: number;
  let jp: number;
  let jk: number;
  let carry: number;
  let n: number;
  const iq = IQ_SCRATCH;
  let i: number;
  let j: number;
  let k: number;
  let m: number;
  let q0: number;
  let ih: number;
  let z: number;
  let fw: number;
  const f = F_SCRATCH;
  const fq = FQ_SCRATCH;
  const q = Q_SCRATCH;

  // Preserve the zero-initialized semantics of the previous per-call typed arrays.
  IQ_SCRATCH.fill(0);
  F_SCRATCH.fill(0);
  FQ_SCRATCH.fill(0);
  Q_SCRATCH.fill(0);

  /* initialize jk */
  jk = init_jk[prec]!;
  jp = jk;

  /* determine jx, jv, q0, note that 3 > q0 */
  jx = (nx - 1) | 0;
  jv = (((e0 - 3) / 24) | 0);
  if (jv < 0) jv = 0;
  q0 = (e0 - 24 * (jv + 1)) | 0;

  /* set up f[0] to f[jx+jk] where f[jx+jk] = ipio2[jv+jk] */
  j = (jv - jx) | 0;
  m = (jx + jk) | 0;
  for (i = 0; i <= m; i++, j++) {
    f[i] = j < 0 ? zero : ipio2[j]!;
  }

  /* compute q[0], q[1], ... q[jk] */
  for (i = 0; i <= jk; i++) {
    for (j = 0, fw = 0.0; j <= jx; j++) {
      fw += x[j]! * f[jx + i - j]!;
    }
    q[i] = fw;
  }

  jz = jk;

  while (true) {
    /* distill q[] into iq[] reversingly */
    z = q[jz]!;
    for (i = 0, j = jz; j > 0; i++, j--) {
      fw = ((twon24 * z) | 0);
      iq[i] = ((z - two24 * fw) | 0);
      z = q[j - 1]! + fw;
    }

    /* compute n */
    z = scalbn(z, q0); /* actual value of z */
    z -= 8.0 * Math.floor(z * 0.125); /* trim off integer >= 8 */
    n = z | 0;
    z -= n;
    ih = 0;
    if (q0 > 0) {
      /* need iq[jz-1] to determine n */
      i = iq[jz - 1]! >> (24 - q0);
      n = (n + i) | 0;
      iq[jz - 1] = (iq[jz - 1]! - (i << (24 - q0))) | 0;
      ih = iq[jz - 1]! >> (23 - q0);
    } else if (q0 === 0) {
      ih = iq[jz - 1]! >> 23;
    } else if (z >= 0.5) {
      ih = 2;
    }

    if (ih > 0) {
      /* q > 0.5 */
      n = (n + 1) | 0;
      carry = 0;
      for (i = 0; i < jz; i++) {
        /* compute 1-q */
        j = iq[i]!;
        if (carry === 0) {
          if (j !== 0) {
            carry = 1;
            iq[i] = (0x1000000 - j) | 0;
          }
        } else {
          iq[i] = (0xffffff - j) | 0;
        }
      }
      if (q0 > 0) {
        /* rare case: chance is 1 in 12 */
        switch (q0) {
          case 1:
            iq[jz - 1] = (iq[jz - 1]! & 0x7fffff) | 0;
            break;
          case 2:
            iq[jz - 1] = (iq[jz - 1]! & 0x3fffff) | 0;
            break;
        }
      }
      if (ih === 2) {
        z = one - z;
        if (carry !== 0) z -= scalbn(one, q0);
      }
    }

    /* check if recomputation is needed */
    if (z === zero) {
      j = 0;
      for (i = jz - 1; i >= jk; i--) j |= iq[i]!;
      if (j === 0) {
        /* need recomputation */
        for (k = 1; iq[jk - k] === 0; k++); /* k = no. of terms needed */

        for (i = jz + 1; i <= jz + k; i++) {
          /* add q[jz+1] to q[jz+k] */
          f[jx + i] = ipio2[jv + i]!;
          for (j = 0, fw = 0.0; j <= jx; j++) {
            fw += x[j]! * f[jx + i - j]!;
          }
          q[i] = fw;
        }
        jz += k;
        continue;
      }
    }
    break;
  }

  /* chop off zero terms */
  if (z === 0.0) {
    jz -= 1;
    q0 = (q0 - 24) | 0;
    while (iq[jz] === 0) {
      jz--;
      q0 = (q0 - 24) | 0;
    }
  } else {
    /* break z into 24-bit if necessary */
    z = scalbn(z, -q0);
    if (z >= two24) {
      fw = ((twon24 * z) | 0);
      iq[jz] = ((z - two24 * fw) | 0);
      jz += 1;
      q0 = (q0 + 24) | 0;
      iq[jz] = fw | 0;
    } else {
      iq[jz] = z | 0;
    }
  }

  /* convert integer "bit" chunk to floating-point value */
  fw = scalbn(one, q0);
  for (i = jz; i >= 0; i--) {
    q[i] = fw * iq[i]!;
    fw *= twon24;
  }

  /* compute PIo2[0,...,jp]*q[jz,...,0] */
  for (i = jz; i >= 0; i--) {
    for (fw = 0.0, k = 0; k <= jp && k <= jz - i; k++) {
      fw += PIo2[k]! * q[i + k]!;
    }
    fq[jz - i] = fw;
  }

  /* compute y[0] and, where produced, y[1]/y[2] into locals first, and
   * write the caller's output only once at the very end so a re-entrant
   * output setter cannot observe half-written state or corrupt the scratch.
   */
  let y0 = 0;
  let y1 = 0;
  let y2 = 0;
  switch (prec) {
    case 0:
      fw = 0.0;
      for (i = jz; i >= 0; i--) fw += fq[i]!;
      y0 = ih === 0 ? fw : -fw;
      break;
    case 1:
    case 2:
      fw = 0.0;
      for (i = jz; i >= 0; i--) fw += fq[i]!;
      y0 = ih === 0 ? fw : -fw;
      fw = fq[0]! - fw;
      for (i = 1; i <= jz; i++) fw += fq[i]!;
      y1 = ih === 0 ? fw : -fw;
      break;
    case 3: /* quad precision */
      for (i = jz; i > 0; i--) {
        fw = fq[i - 1]! + fq[i]!;
        fq[i] = fq[i]! + (fq[i - 1]! - fw);
        fq[i - 1] = fw;
      }
      for (i = jz; i > 1; i--) {
        fw = fq[i - 1]! + fq[i]!;
        fq[i] = fq[i]! + (fq[i - 1]! - fw);
        fq[i - 1] = fw;
      }
      for (fw = 0.0, i = jz; i >= 2; i--) fw += fq[i]!;
      if (ih === 0) {
        y0 = fq[0]!;
        y1 = fq[1]!;
        y2 = fw;
      } else {
        y0 = -fq[0]!;
        y1 = -fq[1]!;
        y2 = -fw;
      }
      break;
  }
  y[0] = y0;
  if (prec !== 0) y[1] = y1;
  if (prec === 3) y[2] = y2;
  return n & 7;
}

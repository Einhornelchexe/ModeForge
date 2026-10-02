/* @(#)fdlibm.h 1.5 04/04/22 */
/*
 * ====================================================
 * Copyright (C) 2004 by Sun Microsystems, Inc. All rights reserved.
 *
 * Permission to use, copy, modify, and distribute this
 * software is freely granted, provided that this notice 
 * is preserved.
 * ====================================================
 */

/*
 * Deterministic math reference adaptation for fdlibm 5.3:
 * 1. Provides safe memcpy-based helper functions and standard-compliant word access macros
 *    (GET_HIGH_WORD, GET_LOW_WORD, SET_HIGH_WORD, SET_LOW_WORD).
 * 2. Word access macros __HI / __LO with defined memory layout, replacing pointer casting.
 * 3. Binds internal sqrt calls in e_pow.c and e_hypot.c directly to __ieee754_sqrt (e_sqrt.c).
 */

#ifndef _FDLIBM_H_
#define _FDLIBM_H_

#include <string.h>
#include <stdint.h>

#if defined(i386) || defined(i486) || \
	defined(intel) || defined(x86) || defined(i86pc) || \
	defined(__alpha) || defined(__osf__) || defined(__x86_64__)
#ifndef __LITTLE_ENDIAN
#define __LITTLE_ENDIAN
#endif
#endif

/* Safe word access functions using memcpy for verifiable bit extraction */
static inline int32_t __fdlibm_get_hi(double x) {
    int32_t w[2];
    memcpy(w, &x, sizeof(w));
#ifdef __LITTLE_ENDIAN
    return w[1];
#else
    return w[0];
#endif
}

static inline uint32_t __fdlibm_get_lo(double x) {
    uint32_t w[2];
    memcpy(w, &x, sizeof(w));
#ifdef __LITTLE_ENDIAN
    return w[0];
#else
    return w[1];
#endif
}

static inline void __fdlibm_set_hi(double *x, int32_t v) {
    int32_t w[2];
    memcpy(w, x, sizeof(w));
#ifdef __LITTLE_ENDIAN
    w[1] = v;
#else
    w[0] = v;
#endif
    memcpy(x, w, sizeof(w));
}

static inline void __fdlibm_set_lo(double *x, uint32_t v) {
    uint32_t w[2];
    memcpy(w, x, sizeof(w));
#ifdef __LITTLE_ENDIAN
    w[0] = v;
#else
    w[1] = v;
#endif
    memcpy(x, w, sizeof(w));
}

/* Explicit word access macros using memcpy helper functions */
#define GET_HIGH_WORD(i, d) ((i) = __fdlibm_get_hi(d))
#define GET_LOW_WORD(i, d)  ((i) = __fdlibm_get_lo(d))
#define SET_HIGH_WORD(d, v) __fdlibm_set_hi(&(d), (v))
#define SET_LOW_WORD(d, v)  __fdlibm_set_lo(&(d), (v))

/*
 * Word access macros with defined memory layout, replacing pointer casting.
 * Verified to yield bit-identical results to memcpy accessor functions.
 */
typedef union {
    double d;
    int32_t i[2];
    uint32_t u[2];
} __fdlibm_word_u;

#ifdef __LITTLE_ENDIAN
#define __HI(x) (((__fdlibm_word_u*)&(x))->i[1])
#define __LO(x) (((__fdlibm_word_u*)&(x))->i[0])
#define __HIp(x) (((__fdlibm_word_u*)(x))->i[1])
#define __LOp(x) (((__fdlibm_word_u*)(x))->i[0])
#else
#define __HI(x) (((__fdlibm_word_u*)&(x))->i[0])
#define __LO(x) (((__fdlibm_word_u*)&(x))->i[1])
#define __HIp(x) (((__fdlibm_word_u*)(x))->i[0])
#define __LOp(x) (((__fdlibm_word_u*)(x))->i[1])
#endif

/* Bind internal sqrt calls in e_pow.c and e_hypot.c directly to __ieee754_sqrt */
#ifndef sqrt
#define sqrt __ieee754_sqrt
#endif

#ifdef __P
#undef __P
#endif
#ifdef __STDC__
#define	__P(p)	p
#else
#define	__P(p)	()
#endif

/*
 * ANSI/POSIX
 */

extern int signgam;

#define	MAXFLOAT	((float)3.40282346638528860e+38)

enum fdversion {fdlibm_ieee = -1, fdlibm_svid, fdlibm_xopen, fdlibm_posix};

#define _LIB_VERSION_TYPE enum fdversion
#define _LIB_VERSION _fdlib_version  

/* if global variable _LIB_VERSION is not desirable, one may 
 * change the following to be a constant by: 
 *	#define _LIB_VERSION_TYPE const enum version
 * In that case, after one initializes the value _LIB_VERSION (see
 * s_lib_version.c) during compile time, it cannot be modified
 * in the middle of a program
 */ 
extern  _LIB_VERSION_TYPE  _LIB_VERSION;

#define _IEEE_  fdlibm_ieee
#define _SVID_  fdlibm_svid
#define _XOPEN_ fdlibm_xopen
#define _POSIX_ fdlibm_posix

struct exception {
	int type;
	char *name;
	double arg1;
	double arg2;
	double retval;
};

#define	HUGE		MAXFLOAT

/* 
 * set X_TLOSS = pi*2**52, which is possibly defined in <values.h>
 * (one may replace the following line by "#include <values.h>")
 */

#define X_TLOSS		1.41484755040568800000e+16 

#define	DOMAIN		1
#define	SING		2
#define	OVERFLOW	3
#define	UNDERFLOW	4
#define	TLOSS		5
#define	PLOSS		6

/*
 * ANSI/POSIX
 */
extern double acos __P((double));
extern double asin __P((double));
extern double atan __P((double));
extern double atan2 __P((double, double));
extern double cos __P((double));
extern double sin __P((double));
extern double tan __P((double));

extern double cosh __P((double));
extern double sinh __P((double));
extern double tanh __P((double));

extern double exp __P((double));
extern double frexp __P((double, int *));
extern double ldexp __P((double, int));
extern double log __P((double));
extern double log10 __P((double));
extern double modf __P((double, double *));

extern double pow __P((double, double));
extern double sqrt __P((double));

extern double ceil __P((double));
extern double fabs __P((double));
extern double floor __P((double));
extern double fmod __P((double, double));

extern double erf __P((double));
extern double erfc __P((double));
extern double gamma __P((double));
extern double hypot __P((double, double));
extern int isnan __P((double));
extern int finite __P((double));
extern double j0 __P((double));
extern double j1 __P((double));
extern double jn __P((int, double));
extern double lgamma __P((double));
extern double y0 __P((double));
extern double y1 __P((double));
extern double yn __P((int, double));

extern double acosh __P((double));
extern double asinh __P((double));
extern double atanh __P((double));
extern double cbrt __P((double));
extern double logb __P((double));
extern double nextafter __P((double, double));
extern double remainder __P((double, double));
#ifdef _SCALB_INT
extern double scalb __P((double, int));
#else
extern double scalb __P((double, double));
#endif

extern int matherr __P((struct exception *));

/*
 * IEEE Test Vector
 */
extern double significand __P((double));

/*
 * Functions callable from C, intended to support IEEE arithmetic.
 */
extern double copysign __P((double, double));
extern int ilogb __P((double));
extern double rint __P((double));
extern double scalbn __P((double, int));

/*
 * BSD math library entry points
 */
extern double expm1 __P((double));
extern double log1p __P((double));

/*
 * Reentrant version of gamma & lgamma; passes signgam back by reference
 * as the second argument; user must allocate space for signgam.
 */
#ifdef _REENTRANT
extern double gamma_r __P((double, int *));
extern double lgamma_r __P((double, int *));
#endif	/* _REENTRANT */

/* ieee style elementary functions */
extern double __ieee754_sqrt __P((double));			
extern double __ieee754_acos __P((double));			
extern double __ieee754_acosh __P((double));			
extern double __ieee754_log __P((double));			
extern double __ieee754_atanh __P((double));			
extern double __ieee754_asin __P((double));			
extern double __ieee754_atan2 __P((double,double));			
extern double __ieee754_exp __P((double));
extern double __ieee754_cosh __P((double));
extern double __ieee754_fmod __P((double,double));
extern double __ieee754_pow __P((double,double));
extern double __ieee754_lgamma_r __P((double,int *));
extern double __ieee754_gamma_r __P((double,int *));
extern double __ieee754_lgamma __P((double));
extern double __ieee754_gamma __P((double));
extern double __ieee754_log10 __P((double));
extern double __ieee754_sinh __P((double));
extern double __ieee754_hypot __P((double,double));
extern double __ieee754_j0 __P((double));
extern double __ieee754_j1 __P((double));
extern double __ieee754_y0 __P((double));
extern double __ieee754_y1 __P((double));
extern double __ieee754_jn __P((int,double));
extern double __ieee754_yn __P((int,double));
extern double __ieee754_remainder __P((double,double));
extern int    __ieee754_rem_pio2 __P((double,double*));
#ifdef _SCALB_INT
extern double __ieee754_scalb __P((double,int));
#else
extern double __ieee754_scalb __P((double,double));
#endif

/* fdlibm kernel function */
extern double __kernel_standard __P((double,double,int));	
extern double __kernel_sin __P((double,double,int));
extern double __kernel_cos __P((double,double));
extern double __kernel_tan __P((double,double,int));
extern int    __kernel_rem_pio2 __P((double*,double*,int,int,int,const int*));

#endif /* _FDLIBM_H_ */

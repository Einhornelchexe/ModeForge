/*
 * C Reference Corpus Generator for Deterministic Math (fdlibm 5.3)
 */
#include <stdio.h>
#include <stdlib.h>
#include <stdint.h>
#include <string.h>
#include <math.h>

#undef __P
#include "fdlibm.h"

static uint32_t rng_state = 0x5d4d6174;

static uint32_t xorshift32(void) {
    uint32_t x = rng_state;
    x ^= x << 13;
    x ^= x >> 17;
    x ^= x << 5;
    rng_state = x;
    return x;
}

static uint64_t rand_u64(void) {
    uint64_t hi = xorshift32();
    uint64_t lo = xorshift32();
    return (hi << 32) | lo;
}

static double u64_to_double(uint64_t u) {
    double d;
    memcpy(&d, &u, sizeof(d));
    return d;
}

static uint64_t double_to_u64(double d) {
    uint64_t u;
    memcpy(&u, &d, sizeof(u));
    return u;
}

static double rand_double_range(double min_val, double max_val) {
    uint64_t u = rand_u64() & 0x001fffffffffffffULL;
    double frac = (double)u / 9007199254740992.0;
    return min_val + frac * (max_val - min_val);
}

static double rand_finite_normal(int min_exp, int max_exp, int allow_negative) {
    int exp_range = max_exp - min_exp + 1;
    int exp = min_exp + (int)(xorshift32() % (uint32_t)exp_range);
    uint64_t mantissa = rand_u64() & 0x000fffffffffffffULL;
    uint64_t sign = (allow_negative && (xorshift32() & 1)) ? (1ULL << 63) : 0ULL;
    uint64_t biased_exp = (uint64_t)(exp + 1023) << 52;
    return u64_to_double(sign | biased_exp | mantissa);
}

/* Common IEEE 754 special values */
static const uint64_t common_specials[] = {
    0x0000000000000000ULL, /* +0.0 */
    0x8000000000000000ULL, /* -0.0 */
    0x7ff0000000000000ULL, /* +Inf */
    0xfff0000000000000ULL, /* -Inf */
    0x7ff8000000000000ULL, /* qNaN */
    0xfff8000000000000ULL, /* -qNaN */
    0x7ff0000000000001ULL, /* sNaN / payload 1 */
    0x7ff4000012345678ULL, /* NaN payload */
    0x0000000000000001ULL, /* Smallest positive subnormal */
    0x8000000000000001ULL, /* Smallest negative subnormal */
    0x000fffffffffffffULL, /* Largest positive subnormal */
    0x800fffffffffffffULL, /* Largest negative subnormal */
    0x0010000000000000ULL, /* Smallest positive normal */
    0x8010000000000000ULL, /* Smallest negative normal */
    0x7fefffffffffffffULL, /* Largest positive normal */
    0xffefffffffffffffULL  /* Largest negative normal */
};
static const int num_common_specials = sizeof(common_specials) / sizeof(common_specials[0]);

static char base_dir[1024] = "tests/fixtures/deterministic-math";

/* Write unary corpus */
static void write_corpus_1(const char *filename, double (*fn)(double), const double *inputs, int count) {
    FILE *f = fopen(filename, "wb");
    if (!f) {
        perror(filename);
        exit(1);
    }
    fprintf(f, "[\r\n");
    for (int i = 0; i < count; i++) {
        double in = inputs[i];
        double out = fn(in);
        uint64_t u_in = double_to_u64(in);
        uint64_t u_out = double_to_u64(out);
        fprintf(f, "  [\"%016llx\", \"%016llx\"]%s\r\n",
                (unsigned long long)u_in,
                (unsigned long long)u_out,
                (i + 1 < count) ? "," : "");
    }
    fprintf(f, "]\r\n");
    fclose(f);
    printf("Wrote %d cases to %s\n", count, filename);
}

/* Write binary corpus */
static void write_corpus_2(const char *filename, double (*fn)(double, double),
                           const double *in1, const double *in2, int count) {
    FILE *f = fopen(filename, "wb");
    if (!f) {
        perror(filename);
        exit(1);
    }
    fprintf(f, "[\r\n");
    for (int i = 0; i < count; i++) {
        double x1 = in1[i];
        double x2 = in2[i];
        double out = fn(x1, x2);
        uint64_t u1 = double_to_u64(x1);
        uint64_t u2 = double_to_u64(x2);
        uint64_t u_out = double_to_u64(out);
        fprintf(f, "  [\"%016llx\", \"%016llx\", \"%016llx\"]%s\r\n",
                (unsigned long long)u1,
                (unsigned long long)u2,
                (unsigned long long)u_out,
                (i + 1 < count) ? "," : "");
    }
    fprintf(f, "]\r\n");
    fclose(f);
    printf("Wrote %d cases to %s\n", count, filename);
}

static void write_corpus_unary(const char *name, double (*fn)(double), const double *inputs, int count) {
    char path[1024];
    snprintf(path, sizeof(path), "%s/corpus-%s.json", base_dir, name);
    write_corpus_1(path, fn, inputs, count);
}

static void write_corpus_binary(const char *name, double (*fn)(double, double),
                                const double *in1, const double *in2, int count) {
    char path[1024];
    snprintf(path, sizeof(path), "%s/corpus-%s.json", base_dir, name);
    write_corpus_2(path, fn, in1, in2, count);
}

#define MAX_CASES 6000

/* Generate log corpus */
static void generate_log(void) {
    double inputs[MAX_CASES];
    int count = 0;
    rng_state = 0x5d4d6101;

    /* 1. First 500 finite normal positive numbers for mpmath subset */
    for (int i = 0; i < 500; i++) {
        if (i < 200) {
            /* Near 1.0: (0.1, 10.0) */
            inputs[count++] = rand_double_range(0.1, 10.0);
        } else if (i < 350) {
            /* Wide normal positive */
            inputs[count++] = rand_finite_normal(-300, 300, 0);
        } else {
            /* Close to 1.0 */
            inputs[count++] = 1.0 + rand_double_range(-0.5, 0.5);
        }
    }

    /* 2. 3500 additional pseudorandom values */
    for (int i = 0; i < 3500; i++) {
        int r = (int)(xorshift32() % 5);
        if (r == 0) {
            inputs[count++] = rand_finite_normal(-1022, 1023, 0);
        } else if (r == 1) {
            inputs[count++] = rand_double_range(0.5, 2.0);
        } else if (r == 2) {
            inputs[count++] = rand_double_range(1e-15, 1e-1);
        } else if (r == 3) {
            inputs[count++] = rand_double_range(1.0, 1e15);
        } else {
            /* negative values to test NaN handling */
            inputs[count++] = -rand_double_range(1e-10, 1e10);
        }
    }

    /* 3. Special values */
    for (int i = 0; i < num_common_specials; i++) {
        inputs[count++] = u64_to_double(common_specials[i]);
    }

    /* 4. Values near 1.0 and sqrt(2)/2 */
    double near_one[] = {
        1.0, 1.0 + 1e-16, 1.0 - 1e-16, 1.0 + 1e-15, 1.0 - 1e-15,
        1.0 + 1e-10, 1.0 - 1e-10, 1.0 + 1e-5, 1.0 - 1e-5,
        0.7071067811865475, 0.7071067811865476, 0.7071067811865474,
        u64_to_double(0x3fe6a09e667f3bcdULL),
        u64_to_double(0x3fe6a09e667f3bceULL),
        u64_to_double(0x3fe6a09e667f3bccULL),
        u64_to_double(0x3ff0000000000000ULL), /* 1.0 */
        u64_to_double(0x3ff0000000000001ULL), /* 1.0 + eps */
        u64_to_double(0x3fefffffffffffffULL), /* 1.0 - eps */
        2.0, 4.0, 8.0, 0.5, 0.25, 0.125
    };
    for (size_t i = 0; i < sizeof(near_one)/sizeof(near_one[0]); i++) {
        inputs[count++] = near_one[i];
    }

    /* 5. Subnormals */
    for (int i = 1; i < 50; i++) {
        inputs[count++] = u64_to_double((uint64_t)i);
        inputs[count++] = u64_to_double((1ULL << 63) | (uint64_t)i);
    }

    write_corpus_unary("log", __ieee754_log, inputs, count);
}

/* Generate exp corpus */
static void generate_exp(void) {
    double inputs[MAX_CASES];
    int count = 0;
    rng_state = 0x5d4d6102;

    /* 1. First 500 finite normal inputs whose exp is normal */
    for (int i = 0; i < 500; i++) {
        if (i < 200) {
            inputs[count++] = rand_double_range(-50.0, 50.0);
        } else if (i < 350) {
            inputs[count++] = rand_double_range(-650.0, 650.0);
        } else {
            inputs[count++] = rand_double_range(-2.0, 2.0);
        }
    }

    /* 2. 3500 additional pseudorandom values */
    for (int i = 0; i < 3500; i++) {
        int r = (int)(xorshift32() % 4);
        if (r == 0) {
            inputs[count++] = rand_double_range(-750.0, 715.0);
        } else if (r == 1) {
            inputs[count++] = rand_double_range(-1.0, 1.0);
        } else if (r == 2) {
            inputs[count++] = rand_double_range(700.0, 715.0); /* near overflow */
        } else {
            inputs[count++] = rand_double_range(-750.0, -700.0); /* near underflow */
        }
    }

    /* 3. Special values */
    for (int i = 0; i < num_common_specials; i++) {
        inputs[count++] = u64_to_double(common_specials[i]);
    }

    /* 4. Exact threshold cases */
    double thresholds[] = {
        0.0, -0.0,
        0.5 * 0.69314718055994530942, 1.5 * 0.69314718055994530942,
        u64_to_double(0x3fd62e42fefa39efULL),
        u64_to_double(0x3ff0a2b23f3bab73ULL),
        709.78271289338397, 709.78271289338398, 709.782712893384, 709.79, 710.0, 800.0, 1000.0,
        -708.3964185322641, -745.1332191019411, -745.1332191019412, -745.5, -746.0, -800.0, -1000.0,
        1e-15, -1e-15, 1e-25, -1e-25,
        u64_to_double(0x3e30000000000000ULL), /* 2^-28 */
        u64_to_double(0x3e30000000000001ULL),
        u64_to_double(0x3e2fffffffffffffULL)
    };
    for (size_t i = 0; i < sizeof(thresholds)/sizeof(thresholds[0]); i++) {
        inputs[count++] = thresholds[i];
    }

    write_corpus_unary("exp", __ieee754_exp, inputs, count);
}

/* Generate sin and cos corpora */
static void generate_trig(void) {
    double inputs[MAX_CASES];
    int count = 0;
    rng_state = 0x5d4d6103;

    /* 1. First 500 finite normal inputs */
    for (int i = 0; i < 500; i++) {
        if (i < 200) {
            inputs[count++] = rand_double_range(-3.141592653589793, 3.141592653589793);
        } else if (i < 350) {
            inputs[count++] = rand_double_range(-1000.0, 1000.0);
        } else {
            inputs[count++] = rand_double_range(-1e6, 1e6);
        }
    }

    /* 2. 3500 additional pseudorandom values */
    for (int i = 0; i < 3500; i++) {
        int r = (int)(xorshift32() % 5);
        if (r == 0) {
            inputs[count++] = rand_double_range(-10.0, 10.0);
        } else if (r == 1) {
            inputs[count++] = rand_double_range(-1e5, 1e5);
        } else if (r == 2) {
            /* Medium reduction range (up to 2^19 * pi/2) */
            inputs[count++] = rand_double_range(1e5, 1e7);
        } else if (r == 3) {
            /* Large angle range (up to 1e300) */
            inputs[count++] = rand_finite_normal(20, 990, 1);
        } else {
            /* Small angle (< 2^-27) */
            inputs[count++] = rand_double_range(-1e-8, 1e-8);
        }
    }

    /* 3. Special values */
    for (int i = 0; i < num_common_specials; i++) {
        inputs[count++] = u64_to_double(common_specials[i]);
    }

    /* 4. Multiples of pi/4, pi/2 and transitions */
    double pi = 3.14159265358979323846;
    double pio4 = pi / 4.0;
    double pio2 = pi / 2.0;
    double trig_trans[] = {
        0.0, -0.0,
        pio4, -pio4, pio2, -pio2, 3.0*pio4, -3.0*pio4, pi, -pi, 2.0*pi, -2.0*pi,
        pio4 - 1e-16, pio4 + 1e-16, pio2 - 1e-16, pio2 + 1e-16,
        u64_to_double(0x3fe921fb54442d18ULL), /* ~ pi/4 */
        u64_to_double(0x3fe921fb54442d19ULL),
        u64_to_double(0x3fe921fb54442d17ULL),
        u64_to_double(0x3ff921fb54442d18ULL), /* ~ pi/2 */
        u64_to_double(0x3ff921fb54442d19ULL),
        u64_to_double(0x3ff921fb54442d17ULL),
        /* Medium threshold 2^19 * pi/2 = 823549.656 */
        u64_to_double(0x413921fb54442d18ULL),
        u64_to_double(0x413921fb54442d19ULL),
        u64_to_double(0x413921fb54442d17ULL),
        /* Huge angles */
        1e20, -1e20, 1e50, -1e50, 1e100, -1e100, 1e200, -1e200, 1e300, -1e300
    };
    for (size_t i = 0; i < sizeof(trig_trans)/sizeof(trig_trans[0]); i++) {
        inputs[count++] = trig_trans[i];
    }

    /* npio2_hw table multiples */
    for (int k = 1; k <= 32; k++) {
        double mult = k * pio2;
        inputs[count++] = mult;
        inputs[count++] = mult + 1e-15;
        inputs[count++] = mult - 1e-15;
    }

    write_corpus_unary("sin", sin, inputs, count);
    write_corpus_unary("cos", cos, inputs, count);
}

/* Generate atan corpus */
static void generate_atan(void) {
    double inputs[MAX_CASES];
    int count = 0;
    rng_state = 0x5d4d6104;

    /* 1. First 500 finite normal inputs */
    for (int i = 0; i < 500; i++) {
        if (i < 200) {
            inputs[count++] = rand_double_range(-2.0, 2.0);
        } else if (i < 350) {
            inputs[count++] = rand_double_range(-100.0, 100.0);
        } else {
            inputs[count++] = rand_finite_normal(-100, 100, 1);
        }
    }

    /* 2. 3500 additional pseudorandom values */
    for (int i = 0; i < 3500; i++) {
        int r = (int)(xorshift32() % 4);
        if (r == 0) {
            inputs[count++] = rand_double_range(-10.0, 10.0);
        } else if (r == 1) {
            inputs[count++] = rand_double_range(-1e10, 1e10);
        } else if (r == 2) {
            inputs[count++] = rand_finite_normal(-1022, 1023, 1);
        } else {
            inputs[count++] = rand_double_range(-1e-10, 1e-10);
        }
    }

    /* 3. Special values */
    for (int i = 0; i < num_common_specials; i++) {
        inputs[count++] = u64_to_double(common_specials[i]);
    }

    /* 4. Threshold values from s_atan.c */
    double thresholds[] = {
        7.0/16.0, 11.0/16.0, 19.0/16.0, 39.0/16.0,
        -7.0/16.0, -11.0/16.0, -19.0/16.0, -39.0/16.0,
        7.0/16.0 - 1e-16, 7.0/16.0 + 1e-16,
        11.0/16.0 - 1e-16, 11.0/16.0 + 1e-16,
        19.0/16.0 - 1e-16, 19.0/16.0 + 1e-16,
        39.0/16.0 - 1e-16, 39.0/16.0 + 1e-16,
        1.0, -1.0, 1.0 - 1e-16, 1.0 + 1e-16,
        u64_to_double(0x4410000000000000ULL), /* 2^66 */
        u64_to_double(0x4410000000000001ULL),
        u64_to_double(0x440fffffffffffffULL),
        u64_to_double(0x3e20000000000000ULL), /* 2^-29 */
        1e300, -1e300
    };
    for (size_t i = 0; i < sizeof(thresholds)/sizeof(thresholds[0]); i++) {
        inputs[count++] = thresholds[i];
    }

    write_corpus_unary("atan", atan, inputs, count);
}

/* Generate atan2 corpus */
static void generate_atan2(void) {
    double in_y[MAX_CASES];
    double in_x[MAX_CASES];
    int count = 0;
    rng_state = 0x5d4d6105;

    /* 1. First 500 finite normal input pairs */
    for (int i = 0; i < 500; i++) {
        in_y[count] = rand_double_range(-10.0, 10.0);
        in_x[count] = rand_double_range(-10.0, 10.0);
        if (in_x[count] == 0.0) in_x[count] = 1.0;
        count++;
    }

    /* 2. 3500 additional pseudorandom pairs across quadrants */
    for (int i = 0; i < 3500; i++) {
        int r = (int)(xorshift32() % 4);
        if (r == 0) {
            in_y[count] = rand_double_range(-100.0, 100.0);
            in_x[count] = rand_double_range(-100.0, 100.0);
        } else if (r == 1) {
            in_y[count] = rand_finite_normal(-100, 100, 1);
            in_x[count] = rand_finite_normal(-100, 100, 1);
        } else if (r == 2) {
            in_y[count] = rand_finite_normal(-1000, 1000, 1);
            in_x[count] = rand_finite_normal(-1000, 1000, 1);
        } else {
            /* extreme ratios |y/x| > 2^60 or < 2^-60 */
            in_y[count] = rand_double_range(1e-100, 1e100);
            in_x[count] = rand_double_range(1e-300, 1e-200);
        }
        count++;
    }

    /* 3. Special cases for atan2 */
    double zeros_and_infs[] = {
        0.0, -0.0,
        u64_to_double(0x7ff0000000000000ULL), /* +Inf */
        u64_to_double(0xfff0000000000000ULL), /* -Inf */
        u64_to_double(0x7ff8000000000000ULL), /* NaN */
        1.0, -1.0, 2.0, -2.0, 0.5, -0.5
    };
    int n_zi = sizeof(zeros_and_infs) / sizeof(zeros_and_infs[0]);
    for (int i = 0; i < n_zi; i++) {
        for (int j = 0; j < n_zi; j++) {
            in_y[count] = zeros_and_infs[i];
            in_x[count] = zeros_and_infs[j];
            count++;
        }
    }

    /* Extreme ratios */
    in_y[count] = 1.0; in_x[count] = u64_to_double(0x0000000000000001ULL); count++;
    in_y[count] = u64_to_double(0x0000000000000001ULL); in_x[count] = 1.0; count++;
    in_y[count] = 1e300; in_x[count] = 1e-300; count++;
    in_y[count] = 1e-300; in_x[count] = 1e300; count++;

    write_corpus_binary("atan2", __ieee754_atan2, in_y, in_x, count);
}

/* Generate pow corpus */
static void generate_pow(void) {
    double in_x[MAX_CASES];
    double in_y[MAX_CASES];
    int count = 0;
    rng_state = 0x5d4d6106;

    /* 1. First 500 finite normal pairs where x > 0 and output is normal */
    for (int i = 0; i < 500; i++) {
        if (i < 200) {
            in_x[count] = rand_double_range(0.1, 10.0);
            in_y[count] = rand_double_range(-5.0, 5.0);
        } else if (i < 350) {
            in_x[count] = rand_double_range(0.01, 100.0);
            in_y[count] = rand_double_range(-3.0, 3.0);
        } else {
            in_x[count] = rand_double_range(1.0, 2.0);
            in_y[count] = rand_double_range(-10.0, 10.0);
        }
        count++;
    }

    /* 2. 3500 additional pseudorandom pairs */
    for (int i = 0; i < 3500; i++) {
        int r = (int)(xorshift32() % 6);
        if (r == 0) {
            in_x[count] = rand_double_range(0.1, 100.0);
            in_y[count] = rand_double_range(-10.0, 10.0);
        } else if (r == 1) {
            /* Negative base with integer exponents */
            in_x[count] = -rand_double_range(0.1, 100.0);
            in_y[count] = (double)((int)(xorshift32() % 41) - 20);
        } else if (r == 2) {
            /* Negative base with non-integer exponents -> NaN */
            in_x[count] = -rand_double_range(0.1, 100.0);
            in_y[count] = rand_double_range(-10.0, 10.0);
        } else if (r == 3) {
            /* y = 0.5 (calls sqrt path) */
            in_x[count] = rand_double_range(0.0, 1e20);
            in_y[count] = 0.5;
        } else if (r == 4) {
            /* Base near 1.0 */
            in_x[count] = 1.0 + rand_double_range(-0.1, 0.1);
            in_y[count] = rand_double_range(-1000.0, 1000.0);
        } else {
            /* Potential overflow/underflow */
            in_x[count] = rand_double_range(0.01, 100.0);
            in_y[count] = rand_double_range(-500.0, 500.0);
        }
        count++;
    }

    /* 3. Special cases for pow */
    double test_bases[] = {
        0.0, -0.0, 1.0, -1.0, 2.0, -2.0, 0.5, -0.5,
        u64_to_double(0x7ff0000000000000ULL), /* +Inf */
        u64_to_double(0xfff0000000000000ULL), /* -Inf */
        u64_to_double(0x7ff8000000000000ULL)  /* NaN */
    };
    double test_exps[] = {
        0.0, -0.0, 1.0, -1.0, 2.0, -2.0, 3.0, -3.0, 0.5, -0.5, 1.5, -1.5,
        u64_to_double(0x7ff0000000000000ULL), /* +Inf */
        u64_to_double(0xfff0000000000000ULL), /* -Inf */
        u64_to_double(0x7ff8000000000000ULL)  /* NaN */
    };
    int n_tb = sizeof(test_bases)/sizeof(test_bases[0]);
    int n_te = sizeof(test_exps)/sizeof(test_exps[0]);
    for (int i = 0; i < n_tb; i++) {
        for (int j = 0; j < n_te; j++) {
            in_x[count] = test_bases[i];
            in_y[count] = test_exps[j];
            count++;
        }
    }

    /* Subnormal bases */
    in_x[count] = u64_to_double(0x0000000000000001ULL); in_y[count] = 2.0; count++;
    in_x[count] = u64_to_double(0x0000000000000001ULL); in_y[count] = 0.5; count++;
    in_x[count] = 2.0; in_y[count] = -1074.0; count++;
    in_x[count] = 2.0; in_y[count] = 1023.0; count++;
    in_x[count] = 2.0; in_y[count] = 1024.0; count++;

    write_corpus_binary("pow", __ieee754_pow, in_x, in_y, count);
}

/* Generate hypot corpus */
static void generate_hypot(void) {
    double in_x[MAX_CASES];
    double in_y[MAX_CASES];
    int count = 0;
    rng_state = 0x5d4d6107;

    /* 1. First 500 finite normal pairs */
    for (int i = 0; i < 500; i++) {
        if (i < 200) {
            in_x[count] = rand_double_range(-10.0, 10.0);
            in_y[count] = rand_double_range(-10.0, 10.0);
        } else if (i < 350) {
            in_x[count] = rand_double_range(1e-10, 1e10);
            in_y[count] = rand_double_range(1e-10, 1e10);
        } else {
            in_x[count] = rand_finite_normal(-100, 100, 1);
            in_y[count] = rand_finite_normal(-100, 100, 1);
        }
        count++;
    }

    /* 2. 3500 additional pseudorandom pairs */
    for (int i = 0; i < 3500; i++) {
        int r = (int)(xorshift32() % 5);
        if (r == 0) {
            /* Wide normal numbers */
            in_x[count] = rand_finite_normal(-1000, 1000, 1);
            in_y[count] = rand_finite_normal(-1000, 1000, 1);
        } else if (r == 1) {
            /* x > 2y branch */
            double y_val = rand_double_range(1.0, 1000.0);
            in_x[count] = y_val * rand_double_range(2.1, 50.0);
            in_y[count] = y_val;
        } else if (r == 2) {
            /* x <= 2y branch */
            double y_val = rand_double_range(1.0, 1000.0);
            in_x[count] = y_val * rand_double_range(1.0, 1.99);
            in_y[count] = y_val;
        } else if (r == 3) {
            /* Large numbers that would overflow x^2+y^2 without scaling */
            in_x[count] = rand_double_range(1e200, 1e300);
            in_y[count] = rand_double_range(1e200, 1e300);
        } else {
            /* Small numbers that would underflow x^2+y^2 without scaling */
            in_x[count] = rand_double_range(1e-300, 1e-200);
            in_y[count] = rand_double_range(1e-300, 1e-200);
        }
        count++;
    }

    /* 3. Special cases */
    double test_vals[] = {
        0.0, -0.0, 1.0, -1.0, 3.0, 4.0,
        u64_to_double(0x7ff0000000000000ULL), /* +Inf */
        u64_to_double(0xfff0000000000000ULL), /* -Inf */
        u64_to_double(0x7ff8000000000000ULL), /* NaN */
        u64_to_double(0x0000000000000001ULL), /* min subnormal */
        u64_to_double(0x000fffffffffffffULL), /* max subnormal */
        1e300, 1e-300
    };
    int n_tv = sizeof(test_vals)/sizeof(test_vals[0]);
    for (int i = 0; i < n_tv; i++) {
        for (int j = 0; j < n_tv; j++) {
            in_x[count] = test_vals[i];
            in_y[count] = test_vals[j];
            count++;
        }
    }

    write_corpus_binary("hypot", __ieee754_hypot, in_x, in_y, count);
}

/* Generate sqrt corpus */
static void generate_sqrt(void) {
    double inputs[10000];
    int count = 0;
    rng_state = 0x5d4d6108;

    /* 1. All exponent classes for normal positive numbers: exponents -1022 to 1023 */
    for (int exp = -1022; exp <= 1023; exp++) {
        uint64_t biased_exp = (uint64_t)(exp + 1023) << 52;
        /* Exact power of 2: 2^exp */
        inputs[count++] = u64_to_double(biased_exp);
        /* Sample intermediate mantissa */
        if ((exp % 3) == 0) {
            inputs[count++] = u64_to_double(biased_exp | 0x0008000000000000ULL);
        }
    }

    /* 2. Subnormals */
    inputs[count++] = u64_to_double(0x0000000000000001ULL); /* Smallest positive subnormal */
    inputs[count++] = u64_to_double(0x0000000000000002ULL);
    inputs[count++] = u64_to_double(0x0000000000000003ULL);
    inputs[count++] = u64_to_double(0x000fffffffffffffULL); /* Largest subnormal */
    inputs[count++] = u64_to_double(0x000ffffffffffffULL);
    for (int shift = 0; shift < 52; shift++) {
        inputs[count++] = u64_to_double(1ULL << shift);
        inputs[count++] = u64_to_double((1ULL << shift) | 1ULL);
    }
    for (int i = 0; i < 100; i++) {
        uint64_t sub_val = rand_u64() & 0x000fffffffffffffULL;
        if (sub_val == 0) sub_val = 1ULL;
        inputs[count++] = u64_to_double(sub_val);
    }

    /* 3. Power of two boundaries and neighbors (+-1 ulp) */
    for (int exp = -1022; exp <= 1023; exp += 23) {
        uint64_t biased = (uint64_t)(exp + 1023) << 52;
        inputs[count++] = u64_to_double(biased);
        inputs[count++] = u64_to_double(biased + 1ULL);
        if (biased > 1ULL) {
            inputs[count++] = u64_to_double(biased - 1ULL);
        }
    }

    /* 4. Square numbers and their neighbors (+-1 ulp, +-2 ulp) */
    for (int k = 1; k <= 60; k++) {
        double sq = (double)k * (double)k;
        uint64_t u_sq = double_to_u64(sq);
        inputs[count++] = sq;
        inputs[count++] = u64_to_double(u_sq + 1ULL);
        inputs[count++] = u64_to_double(u_sq - 1ULL);
        inputs[count++] = u64_to_double(u_sq + 2ULL);
        inputs[count++] = u64_to_double(u_sq - 2ULL);
    }
    for (int i = 0; i < 150; i++) {
        double r = rand_double_range(0.001, 1e150);
        double sq = r * r;
        if (sq > 0.0 && !isnan(sq) && !isinf(sq)) {
            uint64_t u_sq = double_to_u64(sq);
            inputs[count++] = sq;
            inputs[count++] = u64_to_double(u_sq + 1ULL);
            inputs[count++] = u64_to_double(u_sq - 1ULL);
        }
    }

    /* 5. Extreme and boundary values */
    inputs[count++] = u64_to_double(0x7fefffffffffffffULL); /* DBL_MAX */
    inputs[count++] = u64_to_double(0x7feffffffffffffeULL);
    inputs[count++] = u64_to_double(0x0010000000000000ULL); /* Smallest normal */
    inputs[count++] = u64_to_double(0x0010000000000001ULL);
    inputs[count++] = 1.0;
    inputs[count++] = 1.0 + 1e-16;
    inputs[count++] = 1.0 - 1e-16;
    inputs[count++] = 2.0;
    inputs[count++] = 4.0;
    inputs[count++] = 0.5;
    inputs[count++] = 0.25;

    /* 6. Special values: +-0, +-Inf, NaNs, negative values */
    inputs[count++] = u64_to_double(0x0000000000000000ULL); /* +0.0 */
    inputs[count++] = u64_to_double(0x8000000000000000ULL); /* -0.0 */
    inputs[count++] = u64_to_double(0x7ff0000000000000ULL); /* +Inf */
    inputs[count++] = u64_to_double(0xfff0000000000000ULL); /* -Inf */
    inputs[count++] = u64_to_double(0x7ff8000000000000ULL); /* qNaN */
    inputs[count++] = u64_to_double(0xfff8000000000000ULL); /* -qNaN */
    inputs[count++] = u64_to_double(0x7ff0000000000001ULL); /* sNaN */
    inputs[count++] = u64_to_double(0x7ff4000012345678ULL); /* NaN payload */

    // Negative values
    inputs[count++] = -1.0;
    inputs[count++] = -0.5;
    inputs[count++] = -2.0;
    inputs[count++] = -4.0;
    inputs[count++] = -1e-300;
    inputs[count++] = -1e300;
    inputs[count++] = u64_to_double(0x8000000000000001ULL); /* -min subnormal */
    inputs[count++] = u64_to_double(0x800fffffffffffffULL); /* -max subnormal */
    inputs[count++] = u64_to_double(0x8010000000000000ULL); /* -min normal */
    inputs[count++] = u64_to_double(0xffefffffffffffffULL); /* -max normal */
    for (int i = 0; i < 40; i++) {
        inputs[count++] = -rand_double_range(1e-10, 1e10);
    }

    /* 7. Pseudorandom binary64 bit patterns (positive and negative) */
    while (count < 4200) {
        int r = (int)(xorshift32() % 4);
        if (r == 0) {
            inputs[count++] = rand_finite_normal(-1022, 1023, 0);
        } else if (r == 1) {
            inputs[count++] = rand_double_range(0.0, 1e10);
        } else if (r == 2) {
            inputs[count++] = rand_double_range(1e-100, 1e100);
        } else {
            uint64_t bits = rand_u64();
            if ((xorshift32() % 5) != 0) {
                bits &= 0x7fffffffffffffffULL;
            }
            inputs[count++] = u64_to_double(bits);
        }
    }

    write_corpus_unary("sqrt", __ieee754_sqrt, inputs, count);
}

int main(int argc, char **argv) {
    if (argc > 1) {
        snprintf(base_dir, sizeof(base_dir), "%s", argv[1]);
    }
    printf("Generating reference corpora into %s...\n", base_dir);
    generate_log();
    generate_exp();
    generate_trig();
    generate_atan();
    generate_atan2();
    generate_pow();
    generate_hypot();
    generate_sqrt();
    printf("Done.\n");
    return 0;
}

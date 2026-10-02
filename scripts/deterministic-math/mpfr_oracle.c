/*
 * Deterministic Math MPFR Oracle with Directed Bounds (Stage 5d Q2)
 *
 * Implements rigorous IEEE 754 binary64 oracle using MPFR directed rounding (RNDD/RNDU)
 * and precision doubling ladder (128 -> 256 -> ... -> 16384 bits).
 *
 * Special cases (NaN, +-0, +-Inf, pow specials) are handled according to ECMAScript
 * Math specification before interval evaluation.
 *
 * Output format: JSON array mapping inputs to correctly rounded binary64 hex or "unresolved".
 */

#include <stdio.h>
#include <stdlib.h>
#include <stdint.h>
#include <stdbool.h>
#include <string.h>
#include <math.h>
#include <time.h>
#include <mpfr.h>

#define CANONICAL_QNAN 0x7ff8000000000000ULL
#define POS_INFINITY   0x7ff0000000000000ULL
#define NEG_INFINITY   0xfff0000000000000ULL
#define POS_ZERO       0x0000000000000000ULL
#define NEG_ZERO       0x8000000000000000ULL
#define ONE_FLOAT      0x3ff0000000000000ULL

static uint64_t d2u(double d) {
    uint64_t u;
    memcpy(&u, &d, sizeof(u));
    return u;
}

static double u2d(uint64_t u) {
    double d;
    memcpy(&d, &u, sizeof(d));
    return d;
}

static int is_integer_val(double y) {
    if (!isfinite(y)) return 0;
    return floor(y) == y;
}

static int is_odd_integer_val(double y) {
    if (!is_integer_val(y)) return 0;
    if (fabs(y) >= 9007199254740992.0) return 0; /* >= 2^53 is always an even integer */
    double half = y * 0.5;
    return floor(half) != half;
}

/*
 * Convert high-precision MPFR value to IEEE 754 binary64 using round-to-nearest-even (RNDN),
 * with exact support for subnormals, signed zeros, overflow, underflow, and NaNs.
 */
static double mpfr_to_binary64(mpfr_t val) {
    if (mpfr_nan_p(val)) {
        return u2d(CANONICAL_QNAN);
    }
    if (mpfr_inf_p(val)) {
        return mpfr_sgn(val) > 0 ? u2d(POS_INFINITY) : u2d(NEG_INFINITY);
    }
    if (mpfr_zero_p(val)) {
        return mpfr_signbit(val) ? u2d(NEG_ZERO) : u2d(POS_ZERO);
    }

    double d = mpfr_get_d(val, MPFR_RNDN);
    return d;
}

/* Unary oracle evaluation */
static bool eval_unary_oracle(const char *fn_name, double in, uint64_t *out_bits, mpfr_prec_t *out_prec) {
    /* 1. ECMAScript special cases prior to interval evaluation */
    if (strcmp(fn_name, "sqrt") == 0) {
        if (isnan(in)) { *out_bits = CANONICAL_QNAN; return true; }
        if (in == 0.0) { *out_bits = d2u(in); return true; } /* +0.0 or -0.0 */
        if (isinf(in) && in > 0.0) { *out_bits = POS_INFINITY; return true; }
        if (in < 0.0) { *out_bits = CANONICAL_QNAN; return true; }
    } else if (strcmp(fn_name, "log") == 0) {
        if (isnan(in)) { *out_bits = CANONICAL_QNAN; return true; }
        if (in < 0.0) { *out_bits = CANONICAL_QNAN; return true; }
        if (in == 0.0) { *out_bits = NEG_INFINITY; return true; }
        if (in == 1.0) { *out_bits = POS_ZERO; return true; }
        if (isinf(in)) { *out_bits = POS_INFINITY; return true; }
    } else if (strcmp(fn_name, "exp") == 0) {
        if (isnan(in)) { *out_bits = CANONICAL_QNAN; return true; }
        if (in == 0.0) { *out_bits = ONE_FLOAT; return true; }
        if (isinf(in)) { *out_bits = (in > 0.0) ? POS_INFINITY : POS_ZERO; return true; }
    } else if (strcmp(fn_name, "sin") == 0) {
        if (isnan(in)) { *out_bits = CANONICAL_QNAN; return true; }
        if (in == 0.0) { *out_bits = d2u(in); return true; } /* preserves +0.0 or -0.0 */
        if (isinf(in)) { *out_bits = CANONICAL_QNAN; return true; }
    } else if (strcmp(fn_name, "cos") == 0) {
        if (isnan(in)) { *out_bits = CANONICAL_QNAN; return true; }
        if (in == 0.0) { *out_bits = ONE_FLOAT; return true; }
        if (isinf(in)) { *out_bits = CANONICAL_QNAN; return true; }
    } else if (strcmp(fn_name, "atan") == 0) {
        if (isnan(in)) { *out_bits = CANONICAL_QNAN; return true; }
        if (in == 0.0) { *out_bits = d2u(in); return true; } /* preserves +0.0 or -0.0 */
        /* +-Inf will be evaluated as +-pi/2 in interval loop */
    }

    /* 2. Precision doubling ladder: 128 to 16384 bits */
    for (mpfr_prec_t prec = 128; prec <= 16384; prec *= 2) {
        if (out_prec && prec > *out_prec) *out_prec = prec;

        mpfr_t x, rl, ru;
        mpfr_inits2(prec, x, rl, ru, NULL);
        mpfr_set_d(x, in, MPFR_RNDN);

        if (strcmp(fn_name, "sqrt") == 0) {
            mpfr_sqrt(rl, x, MPFR_RNDD);
            mpfr_sqrt(ru, x, MPFR_RNDU);
        } else if (strcmp(fn_name, "log") == 0) {
            mpfr_log(rl, x, MPFR_RNDD);
            mpfr_log(ru, x, MPFR_RNDU);
        } else if (strcmp(fn_name, "exp") == 0) {
            mpfr_exp(rl, x, MPFR_RNDD);
            mpfr_exp(ru, x, MPFR_RNDU);
        } else if (strcmp(fn_name, "sin") == 0) {
            mpfr_sin(rl, x, MPFR_RNDD);
            mpfr_sin(ru, x, MPFR_RNDU);
        } else if (strcmp(fn_name, "cos") == 0) {
            mpfr_cos(rl, x, MPFR_RNDD);
            mpfr_cos(ru, x, MPFR_RNDU);
        } else if (strcmp(fn_name, "atan") == 0) {
            if (isinf(in)) {
                /* +-pi/2 */
                mpfr_const_pi(rl, in > 0 ? MPFR_RNDD : MPFR_RNDU);
                mpfr_div_2ui(rl, rl, 1, in > 0 ? MPFR_RNDD : MPFR_RNDU);
                if (in < 0) mpfr_neg(rl, rl, MPFR_RNDD);

                mpfr_const_pi(ru, in > 0 ? MPFR_RNDU : MPFR_RNDD);
                mpfr_div_2ui(ru, ru, 1, in > 0 ? MPFR_RNDU : MPFR_RNDD);
                if (in < 0) mpfr_neg(ru, ru, MPFR_RNDU);
            } else {
                mpfr_atan(rl, x, MPFR_RNDD);
                mpfr_atan(ru, x, MPFR_RNDU);
            }
        }

        double d_lo = mpfr_to_binary64(rl);
        double d_hi = mpfr_to_binary64(ru);

        mpfr_clears(x, rl, ru, NULL);

        if (isnan(d_lo) && isnan(d_hi)) {
            *out_bits = CANONICAL_QNAN;
            return true;
        }

        if (d2u(d_lo) == d2u(d_hi)) {
            *out_bits = d2u(d_lo);
            return true;
        }
    }

    return false; /* Unresolved after 16384 bits */
}

/* Binary oracle evaluation */
static bool eval_binary_oracle(const char *fn_name, double in1, double in2, uint64_t *out_bits, mpfr_prec_t *out_prec) {
    /* 1. ECMAScript special cases */
    if (strcmp(fn_name, "atan2") == 0) {
        /* in1 = y, in2 = x */
        double y = in1;
        double x = in2;

        if (isnan(y) || isnan(x)) { *out_bits = CANONICAL_QNAN; return true; }

        if (y == 0.0) {
            if (signbit(y) == 0) {
                /* y is +0 */
                if (signbit(x) == 0) { *out_bits = POS_ZERO; return true; }
                /* y is +0, x < 0 or x is -0 -> +pi */
            } else {
                /* y is -0 */
                if (signbit(x) == 0) { *out_bits = NEG_ZERO; return true; }
                /* y is -0, x < 0 or x is -0 -> -pi */
            }
        } else if (isinf(x) && !isinf(y)) {
            if (x > 0) {
                *out_bits = signbit(y) ? NEG_ZERO : POS_ZERO;
                return true;
            }
            /* x is -Inf -> signbit(y) ? -pi : +pi */
        }
    } else if (strcmp(fn_name, "hypot") == 0) {
        /* in1 = x, in2 = y */
        double x = in1;
        double y = in2;
        if (isinf(x) || isinf(y)) { *out_bits = POS_INFINITY; return true; }
        if (isnan(x) || isnan(y)) { *out_bits = CANONICAL_QNAN; return true; }
        if (x == 0.0 && y == 0.0) { *out_bits = POS_ZERO; return true; }
    } else if (strcmp(fn_name, "pow") == 0) {
        /* in1 = x (base), in2 = y (exponent) */
        double x = in1;
        double y = in2;

        if (y == 0.0) { *out_bits = ONE_FLOAT; return true; }
        if (isnan(y)) { *out_bits = CANONICAL_QNAN; return true; }
        if (isnan(x)) { *out_bits = CANONICAL_QNAN; return true; }

        if (isinf(y)) {
            if (fabs(x) == 1.0) { *out_bits = CANONICAL_QNAN; return true; }
            if (fabs(x) > 1.0) { *out_bits = (y > 0) ? POS_INFINITY : POS_ZERO; return true; }
            if (fabs(x) < 1.0) { *out_bits = (y > 0) ? POS_ZERO : POS_INFINITY; return true; }
        }

        if (isinf(x)) {
            if (x > 0) {
                *out_bits = (y > 0) ? POS_INFINITY : POS_ZERO;
                return true;
            } else {
                if (is_odd_integer_val(y)) {
                    *out_bits = (y > 0) ? NEG_INFINITY : NEG_ZERO;
                    return true;
                } else {
                    *out_bits = (y > 0) ? POS_INFINITY : POS_ZERO;
                    return true;
                }
            }
        }

        if (x == 0.0) {
            if (signbit(x) == 0) {
                *out_bits = (y > 0) ? POS_ZERO : POS_INFINITY;
                return true;
            } else {
                if (is_odd_integer_val(y)) {
                    *out_bits = (y > 0) ? NEG_ZERO : NEG_INFINITY;
                    return true;
                } else {
                    *out_bits = (y > 0) ? POS_ZERO : POS_INFINITY;
                    return true;
                }
            }
        }

        if (x < 0.0 && !is_integer_val(y)) {
            *out_bits = CANONICAL_QNAN;
            return true;
        }
    }

    /* 2. Precision doubling ladder */
    for (mpfr_prec_t prec = 128; prec <= 16384; prec *= 2) {
        if (out_prec && prec > *out_prec) *out_prec = prec;

        mpfr_t op1, op2, rl, ru;
        mpfr_inits2(prec, op1, op2, rl, ru, NULL);
        mpfr_set_d(op1, in1, MPFR_RNDN);
        mpfr_set_d(op2, in2, MPFR_RNDN);

        if (strcmp(fn_name, "atan2") == 0) {
            /* in1 = y, in2 = x */
            mpfr_atan2(rl, op1, op2, MPFR_RNDD);
            mpfr_atan2(ru, op1, op2, MPFR_RNDU);
        } else if (strcmp(fn_name, "hypot") == 0) {
            /* in1 = x, in2 = y */
            mpfr_hypot(rl, op1, op2, MPFR_RNDD);
            mpfr_hypot(ru, op1, op2, MPFR_RNDU);
        } else if (strcmp(fn_name, "pow") == 0) {
            /* in1 = x, in2 = y */
            mpfr_pow(rl, op1, op2, MPFR_RNDD);
            mpfr_pow(ru, op1, op2, MPFR_RNDU);
        }

        double d_lo = mpfr_to_binary64(rl);
        double d_hi = mpfr_to_binary64(ru);

        mpfr_clears(op1, op2, rl, ru, NULL);

        if (isnan(d_lo) && isnan(d_hi)) {
            *out_bits = CANONICAL_QNAN;
            return true;
        }

        if (d2u(d_lo) == d2u(d_hi)) {
            *out_bits = d2u(d_lo);
            return true;
        }
    }

    return false; /* Unresolved */
}

/* Process unary corpus file */
static void process_unary(const char *fn_name, const char *in_path, const char *out_path) {
    FILE *fin = fopen(in_path, "r");
    if (!fin) { perror(in_path); exit(1); }
    FILE *fout = fopen(out_path, "wb");
    if (!fout) { perror(out_path); exit(1); }

    printf("Processing %s: %s -> %s\n", fn_name, in_path, out_path);

    char line[1024];
    char in_hex[64], ref_hex[64];
    int total = 0, resolved = 0, unresolved = 0;
    mpfr_prec_t max_prec = 128;

    /* Temporary buffer to hold entries */
    typedef struct { char in_hex[32]; char out_str[32]; } Entry;
    Entry *entries = malloc(sizeof(Entry) * 10000);
    if (!entries) { perror("malloc"); exit(1); }

    while (fgets(line, sizeof(line), fin)) {
        if (sscanf(line, " [\"%63[^\"]\", \"%63[^\"]\"]", in_hex, ref_hex) == 2) {
            uint64_t u_in = strtoull(in_hex, NULL, 16);
            double in_val = u2d(u_in);
            uint64_t out_bits = 0;
            mpfr_prec_t prec = 128;

            bool ok = eval_unary_oracle(fn_name, in_val, &out_bits, &prec);
            if (prec > max_prec) max_prec = prec;

            strncpy(entries[total].in_hex, in_hex, sizeof(entries[total].in_hex) - 1);
            if (ok) {
                snprintf(entries[total].out_str, sizeof(entries[total].out_str), "%016llx", (unsigned long long)out_bits);
                resolved++;
            } else {
                snprintf(entries[total].out_str, sizeof(entries[total].out_str), "unresolved");
                unresolved++;
            }
            total++;
        }
    }
    fclose(fin);

    /* Write output JSON */
    fprintf(fout, "[\r\n");
    for (int i = 0; i < total; i++) {
        fprintf(fout, "  [\"%s\", \"%s\"]%s\r\n",
                entries[i].in_hex,
                entries[i].out_str,
                (i + 1 < total) ? "," : "");
    }
    fprintf(fout, "]\r\n");
    fclose(fout);
    free(entries);

    printf("  %s: %d total, %d resolved, %d unresolved, max_prec=%ld bits\n",
           fn_name, total, resolved, unresolved, (long)max_prec);
    if (unresolved > 0) {
        fprintf(stderr, "FATAL: %d unresolved cases in %s!\n", unresolved, fn_name);
        exit(2);
    }
}

/* Process binary corpus file */
static void process_binary(const char *fn_name, const char *in_path, const char *out_path) {
    FILE *fin = fopen(in_path, "r");
    if (!fin) { perror(in_path); exit(1); }
    FILE *fout = fopen(out_path, "wb");
    if (!fout) { perror(out_path); exit(1); }

    printf("Processing %s: %s -> %s\n", fn_name, in_path, out_path);

    char line[1024];
    char in1_hex[64], in2_hex[64], ref_hex[64];
    int total = 0, resolved = 0, unresolved = 0;
    mpfr_prec_t max_prec = 128;

    typedef struct { char in1_hex[32]; char in2_hex[32]; char out_str[32]; } Entry2;
    Entry2 *entries = malloc(sizeof(Entry2) * 10000);
    if (!entries) { perror("malloc"); exit(1); }

    while (fgets(line, sizeof(line), fin)) {
        if (sscanf(line, " [\"%63[^\"]\", \"%63[^\"]\", \"%63[^\"]\"]", in1_hex, in2_hex, ref_hex) == 3) {
            uint64_t u_in1 = strtoull(in1_hex, NULL, 16);
            uint64_t u_in2 = strtoull(in2_hex, NULL, 16);
            double in1_val = u2d(u_in1);
            double in2_val = u2d(u_in2);
            uint64_t out_bits = 0;
            mpfr_prec_t prec = 128;

            bool ok = eval_binary_oracle(fn_name, in1_val, in2_val, &out_bits, &prec);
            if (prec > max_prec) max_prec = prec;

            strncpy(entries[total].in1_hex, in1_hex, sizeof(entries[total].in1_hex) - 1);
            strncpy(entries[total].in2_hex, in2_hex, sizeof(entries[total].in2_hex) - 1);
            if (ok) {
                snprintf(entries[total].out_str, sizeof(entries[total].out_str), "%016llx", (unsigned long long)out_bits);
                resolved++;
            } else {
                snprintf(entries[total].out_str, sizeof(entries[total].out_str), "unresolved");
                unresolved++;
            }
            total++;
        }
    }
    fclose(fin);

    /* Write output JSON */
    fprintf(fout, "[\r\n");
    for (int i = 0; i < total; i++) {
        fprintf(fout, "  [\"%s\", \"%s\", \"%s\"]%s\r\n",
                entries[i].in1_hex,
                entries[i].in2_hex,
                entries[i].out_str,
                (i + 1 < total) ? "," : "");
    }
    fprintf(fout, "]\r\n");
    fclose(fout);
    free(entries);

    printf("  %s: %d total, %d resolved, %d unresolved, max_prec=%ld bits\n",
           fn_name, total, resolved, unresolved, (long)max_prec);
    if (unresolved > 0) {
        fprintf(stderr, "FATAL: %d unresolved cases in %s!\n", unresolved, fn_name);
        exit(2);
    }
}

int main(int argc, char **argv) {
    const char *fixtures_dir = "tests/fixtures/deterministic-math";
    if (argc > 1 && strcmp(argv[1], "--fixtures") == 0 && argc > 2) {
        fixtures_dir = argv[2];
    } else if (argc == 4) {
        /* Direct single-function execution: <fn> <in_file> <out_file> */
        const char *fn = argv[1];
        const char *in_file = argv[2];
        const char *out_file = argv[3];
        if (strcmp(fn, "atan2") == 0 || strcmp(fn, "pow") == 0 || strcmp(fn, "hypot") == 0) {
            process_binary(fn, in_file, out_file);
        } else {
            process_unary(fn, in_file, out_file);
        }
        return 0;
    }

    printf("Running MPFR Oracle across all 9 deterministic-math corpora in %s...\n", fixtures_dir);
    clock_t t0 = clock();

    const char *unary_fns[] = { "log", "exp", "sin", "cos", "atan", "sqrt" };
    for (size_t i = 0; i < sizeof(unary_fns)/sizeof(unary_fns[0]); i++) {
        char in_path[1024], out_path[1024];
        snprintf(in_path, sizeof(in_path), "%s/corpus-%s.json", fixtures_dir, unary_fns[i]);
        snprintf(out_path, sizeof(out_path), "%s/mpfr-oracle-%s.json", fixtures_dir, unary_fns[i]);
        process_unary(unary_fns[i], in_path, out_path);
    }

    const char *binary_fns[] = { "atan2", "pow", "hypot" };
    for (size_t i = 0; i < sizeof(binary_fns)/sizeof(binary_fns[0]); i++) {
        char in_path[1024], out_path[1024];
        snprintf(in_path, sizeof(in_path), "%s/corpus-%s.json", fixtures_dir, binary_fns[i]);
        snprintf(out_path, sizeof(out_path), "%s/mpfr-oracle-%s.json", fixtures_dir, binary_fns[i]);
        process_binary(binary_fns[i], in_path, out_path);
    }

    clock_t t1 = clock();
    double elapsed_sec = (double)(t1 - t0) / CLOCKS_PER_SEC;
    printf("Oracle completed successfully in %.2f seconds.\n", elapsed_sec);

    return 0;
}

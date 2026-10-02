/*
 * MPFR Scenario Oracle with Directed Bounds
 *
 * Implements binary64 oracle using MPFR directed rounding (RNDD/RNDU)
 * and precision doubling ladder (128 -> 256 -> ... -> 16384 bits).
 *
 * Special cases are handled according to the ECMAScript Math specification
 * prior to interval evaluation.
 *
 * Processes scenario capture binary files (<fn>.in.bin, <fn>.out.bin) and
 * compares them against correctly rounded oracle values within allowed ULP bounds.
 */

#include <stdio.h>
#include <stdlib.h>
#include <stdint.h>
#include <stdbool.h>
#include <string.h>
#include <math.h>
#include <time.h>
#include <errno.h>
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
 * Convert high-precision MPFR value to binary64 using round-to-nearest-even (RNDN),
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

/* Read 64-bit integer from little-endian byte array */
static inline uint64_t read_le64(const uint8_t *p) {
    return (uint64_t)p[0] |
           ((uint64_t)p[1] << 8) |
           ((uint64_t)p[2] << 16) |
           ((uint64_t)p[3] << 24) |
           ((uint64_t)p[4] << 32) |
           ((uint64_t)p[5] << 40) |
           ((uint64_t)p[6] << 48) |
           ((uint64_t)p[7] << 56);
}

typedef struct {
    bool is_violation;
    bool is_exact;
    uint64_t ulp_dist;
    bool has_ulp;
    const char *reason;
} CompareResult;

static CompareResult compare_bits(const char *fn, uint64_t oracle_bits, uint64_t core_bits) {
    CompareResult res;
    memset(&res, 0, sizeof(res));

    bool is_sqrt = (strcmp(fn, "sqrt") == 0);

    bool oracle_nan = (oracle_bits & 0x7fffffffffffffffULL) > 0x7ff0000000000000ULL;
    bool core_nan = (core_bits & 0x7fffffffffffffffULL) > 0x7ff0000000000000ULL;

    /* 1. Bitwise identical OR both NaN: 0 ulp (exact) */
    if (oracle_bits == core_bits || (oracle_nan && core_nan)) {
        res.is_exact = true;
        res.ulp_dist = 0;
        res.has_ulp = true;
        res.is_violation = false;
        res.reason = NULL;
        return res;
    }

    /* 2. One is NaN, other is not */
    if (oracle_nan != core_nan) {
        res.is_violation = true;
        res.has_ulp = false;
        res.reason = "nan_mismatch";
        return res;
    }

    /* 3. Check for Infinity */
    bool oracle_inf = (oracle_bits & 0x7fffffffffffffffULL) == 0x7ff0000000000000ULL;
    bool core_inf = (core_bits & 0x7fffffffffffffffULL) == 0x7ff0000000000000ULL;
    if (oracle_inf || core_inf) {
        res.is_violation = true;
        res.has_ulp = false;
        res.reason = "inf_mismatch";
        return res;
    }

    /* 4. Oracle is ±0: only bit-identical ±0 is allowed (already handled by step 1) */
    bool oracle_zero = (oracle_bits & 0x7fffffffffffffffULL) == 0ULL;
    if (oracle_zero) {
        res.is_violation = true;
        res.has_ulp = false;
        res.reason = "zero_mismatch";
        return res;
    }

    /* 5. Finite results: check sign */
    int oracle_sign = (int)(oracle_bits >> 63);
    int core_sign = (int)(core_bits >> 63);
    if (oracle_sign != core_sign) {
        res.is_violation = true;
        res.has_ulp = false;
        res.reason = "sign_mismatch";
        return res;
    }

    /* 6. Finite results of the same sign: calculate ULP distance */
    uint64_t mag_oracle = oracle_bits & 0x7fffffffffffffffULL;
    uint64_t mag_core = core_bits & 0x7fffffffffffffffULL;
    uint64_t dist = (mag_oracle > mag_core) ? (mag_oracle - mag_core) : (mag_core - mag_oracle);

    res.ulp_dist = dist;
    res.has_ulp = true;

    if (dist == 0) {
        res.is_exact = true;
        res.is_violation = false;
        res.reason = NULL;
        return res;
    }

    if (is_sqrt) {
        /* Sqrt: any deviation is a violation */
        res.is_violation = true;
        res.reason = "sqrt_deviation";
    } else {
        /* Other functions: > 2 ulp is a violation */
        if (dist > 2) {
            res.is_violation = true;
            res.reason = "ulp_exceeded";
        } else {
            res.is_violation = false;
            res.reason = NULL;
        }
    }

    return res;
}

typedef struct {
    uint64_t entries;
    uint64_t exact;
    uint64_t ulp1;
    uint64_t ulp2;
    uint64_t violations;
    uint64_t unresolved;
    uint64_t maxUlp;
    mpfr_prec_t maxPrecBits;

    /* First violation info */
    bool has_first_violation;
    uint64_t first_violation_index;
    uint64_t first_violation_in1;
    uint64_t first_violation_in2;
    bool first_violation_is_binary;
    uint64_t first_violation_oracle;
    uint64_t first_violation_core;
    bool first_violation_has_ulp;
    uint64_t first_violation_ulp;
    char first_violation_reason[32];
} FunctionStats;

static char *read_manifest_functions(const char *dir) {
    char manifest_path[1024];
    snprintf(manifest_path, sizeof(manifest_path), "%s/manifest.json", dir);
    FILE *f = fopen(manifest_path, "rb");
    if (!f) {
        return strdup("{}");
    }
    fseek(f, 0, SEEK_END);
    long sz = ftell(f);
    fseek(f, 0, SEEK_SET);
    if (sz <= 0) {
        fclose(f);
        return strdup("{}");
    }
    char *buf = malloc((size_t)sz + 1);
    if (!buf) {
        fclose(f);
        return strdup("{}");
    }
    size_t rd = fread(buf, 1, (size_t)sz, f);
    buf[rd] = '\0';
    fclose(f);

    /* Look for "functions" key */
    char *p = strstr(buf, "\"functions\"");
    if (!p) {
        free(buf);
        return strdup("{}");
    }
    p += strlen("\"functions\"");
    while (*p && (*p == ' ' || *p == '\t' || *p == '\r' || *p == '\n' || *p == ':')) {
        p++;
    }
    if (*p != '{') {
        free(buf);
        return strdup("{}");
    }

    char *start = p;
    int depth = 0;
    bool in_string = false;
    bool escape = false;

    while (*p) {
        char c = *p;
        if (in_string) {
            if (escape) {
                escape = false;
            } else if (c == '\\') {
                escape = true;
            } else if (c == '"') {
                in_string = false;
            }
        } else {
            if (c == '"') {
                in_string = true;
            } else if (c == '{') {
                depth++;
            } else if (c == '}') {
                depth--;
                if (depth == 0) {
                    p++;
                    break;
                }
            }
        }
        p++;
    }

    if (depth != 0) {
        free(buf);
        return strdup("{}");
    }

    size_t len = (size_t)(p - start);
    char *res = malloc(len + 1);
    if (!res) {
        free(buf);
        return strdup("{}");
    }
    memcpy(res, start, len);
    res[len] = '\0';
    free(buf);
    return res;
}

static void write_summary_json(const char *summary_path,
                               const char *functions[],
                               FunctionStats stats[],
                               size_t num_functions,
                               const char *capture_json) {
    FILE *f = fopen(summary_path, "wb");
    if (!f) {
        fprintf(stderr, "ERROR: Cannot open summary output file %s: %s\n", summary_path, strerror(errno));
        exit(1);
    }

    fprintf(f, "{\n");
    fprintf(f, "  \"version\": 1,\n");
    fprintf(f, "  \"functions\": {\n");

    for (size_t i = 0; i < num_functions; i++) {
        const char *fn = functions[i];
        FunctionStats *s = &stats[i];

        fprintf(f, "    \"%s\": {\n", fn);
        fprintf(f, "      \"entries\": %llu,\n", (unsigned long long)s->entries);
        fprintf(f, "      \"exact\": %llu,\n", (unsigned long long)s->exact);
        fprintf(f, "      \"ulp1\": %llu,\n", (unsigned long long)s->ulp1);
        fprintf(f, "      \"ulp2\": %llu,\n", (unsigned long long)s->ulp2);
        fprintf(f, "      \"violations\": %llu,\n", (unsigned long long)s->violations);
        fprintf(f, "      \"unresolved\": %llu,\n", (unsigned long long)s->unresolved);
        fprintf(f, "      \"maxUlp\": %llu,\n", (unsigned long long)s->maxUlp);
        fprintf(f, "      \"maxPrecBits\": %lu,\n", (unsigned long)s->maxPrecBits);

        if (s->has_first_violation) {
            fprintf(f, "      \"firstViolation\": {\n");
            fprintf(f, "        \"index\": %llu,\n", (unsigned long long)s->first_violation_index);
            if (s->first_violation_is_binary) {
                fprintf(f, "        \"in\": [\"%016llx\", \"%016llx\"],\n",
                        (unsigned long long)s->first_violation_in1,
                        (unsigned long long)s->first_violation_in2);
            } else {
                fprintf(f, "        \"in\": \"%016llx\",\n",
                        (unsigned long long)s->first_violation_in1);
            }
            fprintf(f, "        \"actual\": \"%016llx\",\n", (unsigned long long)s->first_violation_core);
            fprintf(f, "        \"core\": \"%016llx\",\n", (unsigned long long)s->first_violation_core);
            fprintf(f, "        \"oracle\": \"%016llx\",\n", (unsigned long long)s->first_violation_oracle);
            fprintf(f, "        \"expected\": \"%016llx\",\n", (unsigned long long)s->first_violation_oracle);
            if (s->first_violation_has_ulp) {
                fprintf(f, "        \"ulp\": %llu,\n", (unsigned long long)s->first_violation_ulp);
            } else {
                fprintf(f, "        \"ulp\": null,\n");
            }
            fprintf(f, "        \"reason\": \"%s\"\n", s->first_violation_reason);
            fprintf(f, "      }\n");
        } else {
            fprintf(f, "      \"firstViolation\": null\n");
        }

        fprintf(f, "    }%s\n", (i + 1 < num_functions) ? "," : "");
    }

    fprintf(f, "  },\n");
    fprintf(f, "  \"capture\": %s\n", capture_json);
    fprintf(f, "}\n");

    fclose(f);
}

int main(int argc, char **argv) {
    if (argc != 3) {
        fprintf(stderr, "Usage: %s <dir> <summary.json>\n", argv[0]);
        return 1;
    }

    const char *dir = argv[1];
    const char *summary_path = argv[2];

    const char *functions[] = {
        "log", "exp", "sin", "cos", "atan", "atan2", "pow", "hypot", "sqrt"
    };
    size_t num_functions = sizeof(functions) / sizeof(functions[0]);
    FunctionStats *stats = calloc(num_functions, sizeof(FunctionStats));
    if (!stats) {
        perror("calloc");
        return 1;
    }

    bool has_failure = false;

    for (size_t f_idx = 0; f_idx < num_functions; f_idx++) {
        const char *fn = functions[f_idx];
        bool is_binary = (strcmp(fn, "atan2") == 0 || strcmp(fn, "pow") == 0 || strcmp(fn, "hypot") == 0);

        char in_path[1024];
        char out_path[1024];
        snprintf(in_path, sizeof(in_path), "%s/%s.in.bin", dir, fn);
        snprintf(out_path, sizeof(out_path), "%s/%s.out.bin", dir, fn);

        FILE *fin = fopen(in_path, "rb");
        FILE *fout = fopen(out_path, "rb");

        if (!fin && !fout) {
            /* Neither file exists: treat as 0 entries */
            stats[f_idx].entries = 0;
            printf("%-6s: entries=0, exact=0, ulp1=0, ulp2=0, violations=0, unresolved=0, maxUlp=0, maxPrecBits=0\n", fn);
            continue;
        }

        if (!fin || !fout) {
            fprintf(stderr, "ERROR: Missing paired bin file for %s (in: %p, out: %p)\n", fn, (void*)fin, (void*)fout);
            if (fin) fclose(fin);
            if (fout) fclose(fout);
            free(stats);
            return 1;
        }

        fseek(fin, 0, SEEK_END);
        long in_size = ftell(fin);
        fseek(fin, 0, SEEK_SET);

        fseek(fout, 0, SEEK_END);
        long out_size = ftell(fout);
        fseek(fout, 0, SEEK_SET);

        if (in_size < 0 || out_size < 0) {
            fprintf(stderr, "ERROR: Failed to determine file size for %s\n", fn);
            fclose(fin);
            fclose(fout);
            free(stats);
            return 1;
        }

        if (is_binary) {
            if (in_size != 2 * out_size || (out_size % 8) != 0) {
                fprintf(stderr, "ERROR: Size mismatch for binary fn %s: in_size=%ld, out_size=%ld\n", fn, in_size, out_size);
                fclose(fin);
                fclose(fout);
                free(stats);
                return 1;
            }
            stats[f_idx].entries = (uint64_t)(out_size / 8);
        } else {
            if (in_size != out_size || (out_size % 8) != 0) {
                fprintf(stderr, "ERROR: Size mismatch for unary fn %s: in_size=%ld, out_size=%ld\n", fn, in_size, out_size);
                fclose(fin);
                fclose(fout);
                free(stats);
                return 1;
            }
            stats[f_idx].entries = (uint64_t)(out_size / 8);
        }

        if (stats[f_idx].entries == 0) {
            fclose(fin);
            fclose(fout);
            printf("%-6s: entries=0, exact=0, ulp1=0, ulp2=0, violations=0, unresolved=0, maxUlp=0, maxPrecBits=0\n", fn);
            continue;
        }

        uint8_t buf_in[16];
        uint8_t buf_out[8];

        for (uint64_t i = 0; i < stats[f_idx].entries; i++) {
            size_t in_bytes_to_read = is_binary ? 16 : 8;
            if (fread(buf_in, 1, in_bytes_to_read, fin) != in_bytes_to_read ||
                fread(buf_out, 1, 8, fout) != 8) {
                fprintf(stderr, "ERROR: Unexpected EOF or read error at entry %llu for %s\n", (unsigned long long)i, fn);
                fclose(fin);
                fclose(fout);
                free(stats);
                return 1;
            }

            uint64_t in1_bits = read_le64(buf_in);
            uint64_t in2_bits = is_binary ? read_le64(buf_in + 8) : 0;
            uint64_t core_bits = read_le64(buf_out);

            uint64_t oracle_bits = 0;
            mpfr_prec_t prec = 128;
            bool ok = false;

            if (is_binary) {
                ok = eval_binary_oracle(fn, u2d(in1_bits), u2d(in2_bits), &oracle_bits, &prec);
            } else {
                ok = eval_unary_oracle(fn, u2d(in1_bits), &oracle_bits, &prec);
            }

            if (prec > stats[f_idx].maxPrecBits) {
                stats[f_idx].maxPrecBits = prec;
            }

            if (!ok) {
                stats[f_idx].unresolved++;
                continue;
            }

            CompareResult cmp = compare_bits(fn, oracle_bits, core_bits);
            if (cmp.is_exact) {
                stats[f_idx].exact++;
            } else if (cmp.has_ulp) {
                if (cmp.ulp_dist == 1) {
                    stats[f_idx].ulp1++;
                } else if (cmp.ulp_dist == 2) {
                    stats[f_idx].ulp2++;
                }
                if (cmp.ulp_dist > stats[f_idx].maxUlp) {
                    stats[f_idx].maxUlp = cmp.ulp_dist;
                }
            }

            if (cmp.is_violation) {
                stats[f_idx].violations++;
                if (!stats[f_idx].has_first_violation) {
                    stats[f_idx].has_first_violation = true;
                    stats[f_idx].first_violation_index = i;
                    stats[f_idx].first_violation_in1 = in1_bits;
                    stats[f_idx].first_violation_in2 = in2_bits;
                    stats[f_idx].first_violation_is_binary = is_binary;
                    stats[f_idx].first_violation_oracle = oracle_bits;
                    stats[f_idx].first_violation_core = core_bits;
                    stats[f_idx].first_violation_has_ulp = cmp.has_ulp;
                    stats[f_idx].first_violation_ulp = cmp.ulp_dist;
                    strncpy(stats[f_idx].first_violation_reason, cmp.reason ? cmp.reason : "violation", sizeof(stats[f_idx].first_violation_reason) - 1);
                }
            }
        }

        fclose(fin);
        fclose(fout);

        if (stats[f_idx].violations > 0 || stats[f_idx].unresolved > 0) {
            has_failure = true;
        }

        if (stats[f_idx].has_first_violation) {
            printf("%-6s: entries=%llu, exact=%llu, ulp1=%llu, ulp2=%llu, violations=%llu, unresolved=%llu, maxUlp=%llu, maxPrecBits=%lu [firstViolation: index=%llu, reason=%s]\n",
                   fn,
                   (unsigned long long)stats[f_idx].entries,
                   (unsigned long long)stats[f_idx].exact,
                   (unsigned long long)stats[f_idx].ulp1,
                   (unsigned long long)stats[f_idx].ulp2,
                   (unsigned long long)stats[f_idx].violations,
                   (unsigned long long)stats[f_idx].unresolved,
                   (unsigned long long)stats[f_idx].maxUlp,
                   (unsigned long)stats[f_idx].maxPrecBits,
                   (unsigned long long)stats[f_idx].first_violation_index,
                   stats[f_idx].first_violation_reason);
        } else {
            printf("%-6s: entries=%llu, exact=%llu, ulp1=%llu, ulp2=%llu, violations=%llu, unresolved=%llu, maxUlp=%llu, maxPrecBits=%lu\n",
                   fn,
                   (unsigned long long)stats[f_idx].entries,
                   (unsigned long long)stats[f_idx].exact,
                   (unsigned long long)stats[f_idx].ulp1,
                   (unsigned long long)stats[f_idx].ulp2,
                   (unsigned long long)stats[f_idx].violations,
                   (unsigned long long)stats[f_idx].unresolved,
                   (unsigned long long)stats[f_idx].maxUlp,
                   (unsigned long)stats[f_idx].maxPrecBits);
        }
    }

    char *capture_json = read_manifest_functions(dir);
    write_summary_json(summary_path, functions, stats, num_functions, capture_json);
    free(capture_json);
    free(stats);

    return has_failure ? 1 : 0;
}

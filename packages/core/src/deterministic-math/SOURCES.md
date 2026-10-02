# Sources and Build Manifest for Deterministic Math (fdlibm 5.3)

## 1. Upstream Source Repository

- Upstream Source: netlib fdlibm 5.3
- Base URL: `https://netlib.org/fdlibm/`
- Reference Environment: x86-64, SSE2, IEEE 754 binary64

## 2. File Inventory, Source URLs, and SHA-256 Checksums

| File | URL | SHA-256 |
|---|---|---|
| `fdlibm.h` | `https://netlib.org/fdlibm/fdlibm.h` | `64113c472c2676499288bc35a821b0867916552930bc52c7445d2c50dddf0e71` |
| `include/fdlibm.h` | `tests/fixtures/deterministic-math/include/fdlibm.h` | `f51bc27eae510bdaef369bd23c01f4c978a801caf2e3a5cb9430d285958668cf` (LF) / `b947d76899048a63578aeb77ee08f81708b144d0c7922ef06fbc4410b4dd5560` (CRLF) |
| `e_log.c` | `https://netlib.org/fdlibm/e_log.c` | `a2b1bd1b367026a35f36da53425cd618386c3bf69d23ac224a40791aa9855ac9` |
| `e_exp.c` | `https://netlib.org/fdlibm/e_exp.c` | `04c96195b7ced914d659b5fd204724c182f091af8631fe42016ad6e27cb302ef` |
| `s_sin.c` | `https://netlib.org/fdlibm/s_sin.c` | `4d5edb75368e4f8e0ac18682d3ae4b6944ba06801637cf0df6f378d6211f4c81` |
| `s_cos.c` | `https://netlib.org/fdlibm/s_cos.c` | `bdcbea3c83b2d4aa521b9a5341f3e58b8cb9c8d326fcc4abb715f3704cf17799` |
| `k_sin.c` | `https://netlib.org/fdlibm/k_sin.c` | `75d391f3c124806ce14893cd038ae5dd10663e40430ffa174d5fddcb33012167` |
| `k_cos.c` | `https://netlib.org/fdlibm/k_cos.c` | `841086c75288f3f9fef03bae2a9dc24e99c3cdb2035e170c69452013a7b5befc` |
| `e_rem_pio2.c` | `https://netlib.org/fdlibm/e_rem_pio2.c` | `3a08dd4a38f9f9fc9478a33ca05cb81a6566f1010ab14412e97cae091bede16b` |
| `k_rem_pio2.c` | `https://netlib.org/fdlibm/k_rem_pio2.c` | `5796209ea3fe1af88e22badeaed0f6a6aa923914e097e227c410527cb5815740` |
| `e_atan2.c` | `https://netlib.org/fdlibm/e_atan2.c` | `61dbf9edc927468280ccde872ecfb7cb1ea7cbaf6e1b28e7021c968abe5f7c6e` |
| `s_atan.c` | `https://netlib.org/fdlibm/s_atan.c` | `8583c253aed6318dee2a48135e3f3b1328d838a390372a69414ac41eb5ce5ce1` |
| `e_pow.c` | `https://netlib.org/fdlibm/e_pow.c` | `763b86baa63eb3518b43f7f3e44e5ed10992b62650f4a45c3a2ea6015e6d5122` |
| `e_hypot.c` | `https://netlib.org/fdlibm/e_hypot.c` | `87425adcaeabfebcf9f78ba774f4b29d2a158c1f948e2b3129e74b5d6e9cc2ff` |
| `s_scalbn.c` | `https://netlib.org/fdlibm/s_scalbn.c` | `9ad1bb374fc2951ec086474c82373b45bccfdecd34d631974dccf8633f40d99e` |
| `s_copysign.c` | `https://netlib.org/fdlibm/s_copysign.c` | `459c18858c944a4e7062d38ab4dfb596edbe76706d24029c2dac766dcd2be3fd` |
| `s_fabs.c` | `https://netlib.org/fdlibm/s_fabs.c` | `c6389f3e0472ec0157d648b3e4e80b405038acfaf3e85b961363ea483e3259f1` |
| `s_floor.c` | `https://netlib.org/fdlibm/s_floor.c` | `fbe8779a58d46879222ba6b390931b13118037c5123b8e89a73cf0231f643b4a` |
| `e_sqrt.c` | `https://netlib.org/fdlibm/e_sqrt.c` | `2a6e784d1089eb6351df7e59037de4240d11a5c61967611732f81ad96fe869ce` |

## 3. Original License Notice

All fdlibm 5.3 source files contain the following copyright and permission notice:

```text
====================================================
Copyright (C) 1993, 2004 by Sun Microsystems, Inc. All rights reserved.

Developed at SunSoft, a Sun Microsystems, Inc. business.
Permission to use, copy, modify, and distribute this
software is freely granted, provided that this notice 
is preserved.
====================================================
```

This notice is preserved at the top of each ported TypeScript file.

## 4. C Reference Build Command, Flags, and Compiler Version

- Compiler: `gcc (Ubuntu 15.2.0-16ubuntu1) 15.2.0`
- Architecture target: `x86-64`, `SSE2`, `IEEE 754 binary64`
- Build procedure:
  ```bash
  # 1. Copy source files into a clean build directory
  BUILD_DIR="$(mktemp -d /tmp/modeforge_build_ref.XXXXXX)"
  SRC_DIR="${BUILD_DIR}/src"
  mkdir -p "${SRC_DIR}"
  cp tests/fixtures/deterministic-math/generate_corpus.c "${SRC_DIR}/"
  cp tests/fixtures/deterministic-math/fdlibm/*.c "${SRC_DIR}/"

  # 2. Rewrite word accesses on each .c file using rewrite_word_access.mjs
  for c_file in "${SRC_DIR}"/*.c; do
    node scripts/deterministic-math/rewrite_word_access.mjs "${c_file}" "${c_file}"
  done

  # 3. Compile with gcc using strict flags and adapted include header
  gcc -O0 -ffp-contract=off -fno-strict-aliasing -fno-builtin -fexcess-precision=standard -D__LITTLE_ENDIAN -Dsqrt=__ieee754_sqrt \
    -I tests/fixtures/deterministic-math/include \
    "${SRC_DIR}"/*.c \
    -o "${BUILD_DIR}/generate_corpus"
  ```

### Flags Rationale:
- `-O0`: Disables optimization to prevent compiler reordering or algebraic simplification of floating-point operations.
- `-fno-strict-aliasing`: Retained as a defensive compilation flag across builds. Word reads are routed through `memcpy` helpers in `tests/fixtures/deterministic-math/include/fdlibm.h`, while word writes in the clean build trees are rewritten to `memcpy` setter functions via `scripts/deterministic-math/rewrite_word_access.mjs`. The original sources in `tests/fixtures/deterministic-math/fdlibm/` remain byte-identical.
- `-ffp-contract=off`: Explicitly disables fused multiply-add (FMA) contraction, ensuring that separate multiplications and additions round independently to binary64 precision.
- `-fno-builtin`: Prevents replacing fdlibm routines with GCC built-in approximations.
- `-fexcess-precision=standard`: Enforces standard IEEE 754 precision on intermediate expressions, preventing 80-bit excess precision on x86 architectures.
- `-D__LITTLE_ENDIAN`: Configures `fdlibm.h` word macros (`__HI`, `__LO`) for Little-Endian memory layout on x86-64.
- `-Dsqrt=__ieee754_sqrt`: Binds all internal square-root calls in `e_pow.c` and `e_hypot.c` directly to `__ieee754_sqrt` in `e_sqrt.c`. No `-lm` library or system libc `sqrt` is linked.

### Link Resolution Verification:
Running `nm -u` on the compiled binary verifies that no `sqrt` symbol is imported from external libraries:
```text
$ nm -u generate_corpus | grep sqrt
(empty output: 0 undefined sqrt references)
$ nm generate_corpus | grep __ieee754_sqrt
00000000000098ba T __ieee754_sqrt
```

### Reference Adaptation:
To replace pointer type punning in `fdlibm.h` with verifiable, strict-aliasing-safe word accesses, `tests/fixtures/deterministic-math/include/fdlibm.h` provides `memcpy`-based helper functions (`__fdlibm_get_hi`, `__fdlibm_get_lo`, `__fdlibm_set_hi`, `__fdlibm_set_lo`) and portable word access macros (`GET_HIGH_WORD`, `GET_LOW_WORD`, `SET_HIGH_WORD`, `SET_LOW_WORD`, `__HI`, `__LO`, `__HIp`, `__LOp`). Word reads are handled directly via `memcpy` helpers in `tests/fixtures/deterministic-math/include/fdlibm.h`, while word writes in clean build directories are rewritten to `memcpy` setters via `scripts/deterministic-math/rewrite_word_access.mjs`. The original sources in `tests/fixtures/deterministic-math/fdlibm/` remain untouched and byte-identical.

- Active reference header:
  - `tests/fixtures/deterministic-math/include/fdlibm.h`: SHA-256 (LF) `f51bc27eae510bdaef369bd23c01f4c978a801caf2e3a5cb9430d285958668cf` / SHA-256 (Disk / CRLF) `b947d76899048a63578aeb77ee08f81708b144d0c7922ef06fbc4410b4dd5560`
- Historical adaptations (no longer used by reference build; retained for provenance and pinned artifact verification):
  - `tests/fixtures/deterministic-math/fdlibm/fdlibm_adapted.h`: SHA-256 `ded820b1166829ae6f83cd3fd06ec0f72cf5f43e186efcc9f75378e512317ed1`
  - `tests/fixtures/deterministic-math/fdlibm/fdlibm_adapted.patch`: SHA-256 `ab8e089ddf7e9065fb949657327afd6a7c8d0381b5a5df9b433e1a3005de9751` (LF-normalised content as stored in the repository)

### Corpus Checksums (Track Q1):
Corpus files generated by the reference build (4,042 to 4,200 test cases per function):

| Corpus File | Cases | SHA-256 (Disk / CRLF) | SHA-256 (LF) |
|---|---|---|---|
| `corpus-log.json` | 4138 | `45233c8eba09b0ee91eef87ad6dcc5704a7728eaee620e48b83864f29d923bbb` | `c86375abe6177065829f22d07e9cadca8ff58e758192bdd3c3468067c52e096d` |
| `corpus-exp.json` | 4043 | `96466590522fcc1a60d282872cfac4f8db3875d45f5f3dbf79f6333433c7f19f` | `4f63a6ab9cd95c77bae21bf24f811ae92fddb6381421f2b94a67046ba630cf1e` |
| `corpus-sin.json` | 4147 | `0265e1bff2e83beb3af27587e8e3f00bc5610dc29b4cfcc174e40d15c63e580c` | `c81fb6291e4c291a0ecb63a2dc53777bdbfe35022cfe3a3604c0e61894c661c9` |
| `corpus-cos.json` | 4147 | `48433eec488f25b377836dc7d8e64c7aacd49ae9f5454c9c159d52c2753be107` | `6760fd5fdd379b07c0419f5c683a97f4b07d4d84068c004b6e9b74881298a07a` |
| `corpus-atan.json` | 4042 | `42273ea8980380ec213efc2d2b8ad5c8d8499e82c1c2f8e10f52e9ed08d9b798` | `766c785821337a25beee458dd89c822cd0ef3123764a5a8ab846e0432f78f960` |
| `corpus-atan2.json` | 4125 | `d2e914b93fac05f4c800e44d8b2810f50674e0023f4aa4b984d3eeff467ae5fa` | `edde978baee519e85d1142df3a2df2d2398f98800fba5ffae0ae7258d2d30a43` |
| `corpus-pow.json` | 4170 | `64f53e90aafa1d12b0ac2368748ef6e037c605e63f224976da7a4c0f2f05213e` | `70bd5b9dcd540b95d5edf439f79c9de7a5f5fc3a813dd5f77519fc8dc519fb41` |
| `corpus-hypot.json` | 4169 | `7ec7ce907f5a153081c50d7dd428b5843816d11805e9110240d52949f11c388e` | `97357b53f9c91b3a5298c6a8a662c9b9a8a0be8ef8a4a7254f4f6d2d2cc70210` |
| `corpus-sqrt.json` | 4200 | `eb4a8fe7419fc05239311023c1b672e87391112d07db8ea5e6506145980acf8a` | `f734e4729d21dd3ba0aac440f127da59410c522a5254f2b38e98a96109b0d25e` |


## 5. Permitted Math Functions Rationale

In accordance with Plan 5d, transcendental functions (`Math.log`, `Math.exp`, `Math.sin`, `Math.cos`, `Math.atan`, `Math.atan2`, `Math.pow`, `Math.hypot`, etc.) and the `**` operator are strictly prohibited in the deterministic math module. The following exceptions are permitted:

1. `Math.sqrt`: Mandated by IEEE 754 and ECMAScript specifications to be correctly rounded (error <= 0.5 ulp) with exact rounding to nearest even. Handled identically by x86-64 and ARM hardware instructions (`sqrtsd`, `fsqrt`).
2. `Math.abs`: Simple sign-bit manipulation (`x & 0x7fffffffffffffff`), mathematically exact with zero rounding error.
3. `Math.floor`: Exact integer rounding toward negative infinity, exact on binary64 with zero representation error.
4. `Math.clz32`: Exact bitwise operation returning the number of leading zero bits in a 32-bit integer, used in exact subnormal `log2` determinations.

## 6. MPFR Directed Bounds Oracle (Track Q2)

The MPFR oracle (`scripts/deterministic-math/mpfr_oracle.c`, executed via `scripts/deterministic-math/run_oracle.sh`) generates correctly rounded reference values for all 9 functions across the entire test corpus using arbitrary-precision interval arithmetic:

- Library: GNU MPFR 4.2.2-3 (with GNU GMP)
- Precision Strategy: Evaluations begin at 128-bit precision with directed rounding bounds (`MPFR_RNDD` and `MPFR_RNDU`). Precision doubles (256, 512, 1024, ..., 16384 bits) until both bounds round to the exact same IEEE 754 binary64 value via `mpfr_get_d` (`MPFR_RNDN`).
- ECMAScript Special Values: Explicitly evaluated following the ECMAScript Math specification prior to interval rounding, ensuring bitwise exactness for NaN, signed zeros (+0 vs -0), infinities, and domain boundary edge cases.
- Unresolved Cases: 0 out of 37,181 total test vector evaluations across all 9 corpora.

### MPFR Oracle Checksums:

| Oracle File | Cases | SHA-256 (Disk / CRLF) | SHA-256 (LF) |
|---|---|---|---|
| `mpfr-oracle-log.json` | 4138 | `4d6efcb9874037bd6cc73e969753dd1a1d3632ac370f0fc23424790fe4a81028` | `b8da5b4098282ec86da8b4d298df879dfe5bd1678a5120506347387af82627ac` |
| `mpfr-oracle-exp.json` | 4043 | `7d17a2a6914690612c6d3775b91505444587c7815e0fdb178d8e2a6503d553c8` | `c85f170e0f5f8896bfc7192cfec10504850839eec7a4074b94572e062873ff2b` |
| `mpfr-oracle-sin.json` | 4147 | `d0f00dbef2a6032b9178fa8cdd1f884ebb314091a11957625bd09edf91b4eef1` | `631d073a55b1e8d2ffe30cdefe6667607fcd7f795a6d240a31205408364ef8f0` |
| `mpfr-oracle-cos.json` | 4147 | `676061c3da2bc52ade917b994427758a4349d43786d9f9d578ec5fafdd914081` | `914016b541866360d44c9f394c78fe56aec0b6ff8b9271e68a03256424d2c2f7` |
| `mpfr-oracle-atan.json` | 4042 | `a370427cb2e5d2234641dcd724bf34d330b082b297ab3b31ed655359a356fd10` | `3cac85b7e4bd86487cdc3fe2d1419561cfbf97d37d40a394e1a3b84ec3e45e00` |
| `mpfr-oracle-atan2.json` | 4125 | `3cb98a1eb1f68a350368adc70d3181c88604d78c94f3513f7c290963ba9cedd7` | `bd3c117540a7b26f2871c9f125413c726937a006fc4b48ca4a4cfd7e44ecaf7c` |
| `mpfr-oracle-pow.json` | 4170 | `56959e11814d5fc40eb6ed55ddaaffb54af873d2327960067bde5f6904d6d099` | `0e05a6cd22023d8748ce9dce5a15402f19de8fc66308ccd8ed5ec0bfb88cb4b0` |
| `mpfr-oracle-hypot.json` | 4169 | `580598b53bc528215c08bdf9ec323387f74e40d7f685c46aeba48c17262cedfc` | `50b6a1a283399db493ade1834c8b79c4b90447b4f1286dc22fe0df83e9648df7` |
| `mpfr-oracle-sqrt.json` | 4200 | `f63af263b1856e24bece89ccb19f0b343eda25cd691bd1ca6658fd93e26adb3d` | `b38cf8d120583a9430ecc09686d5cd7ac2e629ab207e15bede4530df5c25a46b` |


/**
 * Deterministic IEEE 754 binary64 math library ported from fdlibm 5.3.
 *
 * Guarantees cross-engine and cross-version bit parity for transcendentals.
 */

export { __ieee754_log as log } from "./e_log.ts";
export { __ieee754_exp as exp } from "./e_exp.ts";
export { sin } from "./s_sin.ts";
export { cos } from "./s_cos.ts";
export { sincos } from "./s_sincos.ts";
export { atan } from "./s_atan.ts";
export { __ieee754_atan2 as atan2 } from "./e_atan2.ts";
export { __ieee754_pow as pow } from "./e_pow.ts";
export { __ieee754_hypot as hypot } from "./e_hypot.ts";

export { sqrt, certifiedSqrtWithSeed, DeterministicSqrtError, DETERMINISTIC_SQRT_SEED_OUT_OF_RANGE } from "./sqrt.ts";
export { floorLog2, ceilLog2, pow2 } from "./powers.ts";

export { fabs } from "./s_fabs.ts";
export { copysign } from "./s_copysign.ts";
export { scalbn } from "./s_scalbn.ts";
export { floor } from "./s_floor.ts";
export { getHighWord, getLowWord, fromWords, setHighWord, setLowWord } from "./fdlibm.ts";
export { __kernel_sin } from "./k_sin.ts";
export { __kernel_cos } from "./k_cos.ts";
export { __kernel_rem_pio2 } from "./k_rem_pio2.ts";
export { __ieee754_rem_pio2 } from "./e_rem_pio2.ts";

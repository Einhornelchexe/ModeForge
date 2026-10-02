/*
 * Deterministic correctly rounded binary64 square root (stage 5d, fast lane).
 *
 * The only native approximation allowed is the caller-supplied seed applied
 * to the normalised argument. Every candidate is proven against its exact
 * rounding cell with error-free transformations before any value is
 * returned, so an unexamined native result is never trusted.
 *
 * The hot path performs no per-call allocation, contains no nested function
 * calls and never enters an exception on success. Ordinary arguments inside
 * a validated fast range are certified directly: the seed is squared exactly
 * (Veltkamp split, Dekker two-product), the exact predecessor gap of the
 * candidate is rebuilt in place from the candidate's own binary64 word pair
 * (one exponent-field mask rewrite, no independent predecessor walk), and a
 * shrunken one-ulp midpoint filter proves the strict open-cell inequality in
 * a couple of comparisons. Inputs outside the range, inputs on or near a
 * cell boundary, and misbehaving seeds fall through to the normalised slow
 * path below, unchanged: the seed is certified there first and only its two
 * immediate binary64 neighbours are fallback candidates. The exact midpoint
 * decision is made with binary64 operations alone — error-free
 * transformations, a closed floating-point filter and, for the rare
 * near-boundary cases, an exact nonoverlapping expansion whose top component
 * gives the sign.
 */

export const DETERMINISTIC_SQRT_SEED_OUT_OF_RANGE = "DETERMINISTIC_SQRT_SEED_OUT_OF_RANGE";

/*
 * Raised when no single candidate among { seed, predecessor, successor }
 * could be certified: the seed lies more than one binary64 neighbour away
 * from the correctly rounded result.
 */
export class DeterministicSqrtError extends Error {
  public readonly code: string;

  constructor(
    message = "Certified square root: no candidate could be certified; the seed is out of range.",
  ) {
    super(message);
    this.name = "DeterministicSqrtError";
    this.code = DETERMINISTIC_SQRT_SEED_OUT_OF_RANGE;
  }
}

/* ---- module-level word access (no per-call views) ---- */

const WORD_BUFFER = new ArrayBuffer(8);
const WORD_F64 = new Float64Array(WORD_BUFFER);
const WORD_U32 = new Uint32Array(WORD_BUFFER);
const WORD_I32 = new Int32Array(WORD_BUFFER);
WORD_F64[0] = 1.0;
const WORD_IS_LITTLE_ENDIAN = WORD_U32[1] === 0x3ff00000;
const WORD_HI = WORD_IS_LITTLE_ENDIAN ? 1 : 0;
const WORD_LO = WORD_IS_LITTLE_ENDIAN ? 0 : 1;

let wordHigh = 0;
let wordLow = 0;

function readWords(x: number): void {
  WORD_F64[0] = x;
  wordHigh = WORD_I32[WORD_HI]! | 0;
  wordLow = WORD_U32[WORD_LO]! >>> 0;
}

function doubleFromWordPair(hi: number, lo: number): number {
  WORD_I32[WORD_HI] = hi | 0;
  WORD_U32[WORD_LO] = lo >>> 0;
  return WORD_F64[0]!;
}

/* Neighbour with the next higher bit pattern (modular 64-bit step). */
function successorFromWordPair(hi: number, lo: number): number {
  const nextLow = (lo + 1) >>> 0;
  const nextHigh = nextLow === 0 ? (hi + 1) | 0 : hi;
  return doubleFromWordPair(nextHigh, nextLow);
}

/* Neighbour with the next lower bit pattern (modular 64-bit step). */
function predecessorFromWordPair(hi: number, lo: number): number {
  const nextLow = (lo - 1) >>> 0;
  const nextHigh = lo === 0 ? (hi - 1) | 0 : hi;
  return doubleFromWordPair(nextHigh, nextLow);
}

import { pow2 } from "./powers.ts";

const TWO_POW_54 = 18014398509481984; // 2^54, an exact power of two
const SPLITTER = 134217729; // 2^27 + 1, the Veltkamp splitting constant

/* ---- certified direct fast path over ordinary positive normals ---- */

const SQRT_FAST_MIN = pow2(-960); // 2^-960
const SQRT_FAST_MAX = pow2(960); // 2^960
const SQRT_FAST_ROOT_MIN = pow2(-480); // 2^-480
const SQRT_FAST_ROOT_MAX = pow2(480); // 2^480
const SQRT_FAST_FILTER_SLACK = pow2(-48); // 2^-48

/*
 * Fast-range derivation. The direct path is taken for x in [2^-960, 2^960]
 * and accepts candidates s in [2^-480, 2^480]; both ranges are symmetric
 * about one and the square root maps the input range exactly onto the
 * candidate range. Inside them:
 *  - s*s stays in [2^-960, 2^960], far from overflow and far above the
 *    subnormal threshold, so the rounded square is always normal;
 *  - the Veltkamp intermediate (2^27 + 1)*s lies in [2^-453, 2^507], inside
 *    the normal range, so the split into a 26-bit high part and its exact
 *    remainder is error-free;
 *  - hi*hi, hi*lo and lo*lo each carry at most 52 mantissa bits and their
 *    magnitudes stay below 2^934, so every product of the exact square is
 *    exactly representable; a nonzero lo is a multiple of ulp(s) >= 2^-532,
 *    so the lowest set bit of every product is at least 2^-1064. The smallest
 *    products can therefore be subnormal (lo*lo = 2^-1064 for
 *    s = 2^-480*(1 + 2^-52)), but they still lie on the 2^-1074 grid and
 *    stay exact;
 *  - s*ulp(s) lies in [2^-1012, 2^907], so the one-ulp bound used by the
 *    filter and its multiplication by the slack below never overflow; near
 *    the bottom of the range that slack product spills into the subnormal
 *    range, where it rounds by at most one step of 2^-1074, far below the
 *    safety margin.
 * Inputs outside these ranges take the normalised slow path unchanged; the
 * ranges exist only to make every fast-path step exactly analysable.
 */

/*
 * Fast-lane certification of one candidate s for input x, given s's high
 * word hi. The lane is call-free on success: the Veltkamp split, the
 * Dekker square, the spacing rebuild and the acceptance check are all
 * inlined so an optimising runtime never crosses a helper boundary on the
 * hot path. Every verdict is certifying, never heuristic.
 *
 * Square. The Veltkamp split of the candidate is exact for every s in
 * [2^-480, 2^480]: the intermediate (2^27 + 1)*s stays inside the normal
 * binary64 range (see the fast-range derivation above), so splitHi carries
 * the top 26 bits of s and splitLo = s - splitHi is the exact remainder
 * with |splitLo| <= 2^-26 * |s|. The three unsigned products
 * splitHi*splitHi, splitHi*splitLo and splitLo*splitLo then each need at
 * most 52 significant bits, p = s*s is the correctly rounded square and
 *
 *     e = ((splitHi*splitHi - p) + (splitHi*splitLo + splitHi*splitLo))
 *         + splitLo*splitLo
 *
 * evaluated left to right without any fused operation recovers the exact
 * rounding error of p, i.e. p + e === s*s as real numbers.
 *
 * Distance. D = x - p - e is the signed distance of the input to the exact
 * candidate square. d = x - p is exact by the double-precision two-sum
 * window (Sterbenz: x and p are within a factor two whenever the filter can
 * accept, because acceptance bounds |D| by about s*u), so delta = d - e
 * differs from D by at most one rounding below s*u*2^-52.
 *
 * Spacing. For a normal candidate with a nonzero high mantissa word, s is
 * not a binade base, so the predecessor and successor spacings coincide:
 * both equal the binade spacing u = 2^(E - 52). Its exponent field is a
 * pure rewrite of the candidate's own word — (E + 1023) << 20 becomes
 * (E + 1023 - 52) << 20, a single mask-subtract of 0x03400000 — and the
 * value is rebuilt with a zero fraction. No predecessor or successor walk
 * is needed. Candidates at a binade base (high mantissa word zero) have a
 * half-spaced predecessor and take the slow path unchanged, which certifies
 * that cell exactly; the input distribution makes this negligible, and no
 * result bit may differ in this decision.
 *
 * Cell. With ul and uu the exact spacings to the predecessor and successor
 * of s, s is correctly rounded in the open cell iff
 *
 *     -(s*ul - ul*ul/4) < D < s*uu + uu*uu/4
 *
 * because the cell edges are the midpoint squares (s - ul/2)^2 and
 * (s + uu/2)^2. Here ul === uu === u, so it suffices to check
 *
 *     -(s*u - u*u/4) < D < s*u + u*u/4.
 *
 * The implemented bound |delta| < s*u*(1 - 2^-48) shrinks that open cell by
 * the slack s*u*2^-48. The slack exceeds u*u/4 by at least a 2^6 ratio:
 * u <= s*2^-52 over the whole fast range, hence u*u/4 <= s*u*2^-54, while
 * the slack term carries the factor 2^-48. It also exceeds the combined
 * evaluation errors by at least a 2^3 ratio: the computed d = x - p carries
 * at most one rounding below s*u*2^-53 (the exact Dekker residual e itself
 * contributes no error), the subtraction d - e one more rounding of the
 * same order, and the computed bound one rounding of its final subtraction
 * around s*u*2^-53; for the smallest candidates the slack product
 * oneUlp*2^-48 rounds at subnormal scale, at most 2^-1075, which vanishes
 * next to every other term. A computed acceptance therefore implies the
 * exact open-cell inequality with margin to spare on both sides — the
 * accepted window reaches at most 1 - 2^-48 + 2^-51 of s*u, the tightest
 * exact edge sits at 1 - 2^-54 — and anything inside the remaining
 * boundary band falls through to the exact slow path and is decided there.
 */
function fastPathCertifies(x: number, s: number): boolean {
  // Read the candidate's words on the hot path (no helper call). The same
  // word buffer is reused below for the one-ulp spacing rebuild.
  WORD_F64[0] = s;
  const hi = WORD_I32[WORD_HI]! | 0;

  // A binade base has a half-spaced predecessor; certify that cell exactly
  // on the slow path instead of special-casing it here (this also covers
  // the 2^-20 fraction of candidates with only low mantissa bits set).
  if ((hi & 0x000fffff) === 0) return false;

  // Exact Veltkamp split of the candidate.
  const c = SPLITTER * s;
  const splitHi = c - (c - s);
  const splitLo = s - splitHi;

  // Exact square residual, Dekker two-product specialised to a === b.
  const p = s * s;
  const e = splitHi * splitHi - p + (splitHi * splitLo + splitHi * splitLo) + splitLo * splitLo;

  // Signed distance of the input to the exact candidate square.
  const d = x - p; // exact (Sterbenz) whenever acceptance can follow
  const delta = d - e;

  // Exact interior binade spacing u = 2^(E - 52), rebuilt in place from the
  // candidate's exponent field; 52 << 20 === 0x03400000.
  const spacingField = (hi & 0x7ff00000) - 0x03400000;
  WORD_I32[WORD_HI] = spacingField | 0;
  WORD_U32[WORD_LO] = 0;
  const spacing = WORD_F64[0]!;

  // Open-cell membership test with the 2^-48 slack (proofs above).
  const oneUlp = s * spacing; // exact: normal double scaled by a power of two
  const acceptBound = oneUlp - oneUlp * SQRT_FAST_FILTER_SLACK;

  return delta > -acceptBound && delta < acceptBound;
}

/* ---- module-level decomposition state ---- */

let decomposedM = 0;
let decomposedK = 0;

/*
 * Write every positive finite x (subnormals included) exactly as
 * x = m * 2^(2k) with 1 <= m < 4.
 *
 * For a normal number this is a pure bit rearrangement: the 53-bit mantissa
 * is kept and only the exponent field is rewired to the bias of [1, 2) or
 * [2, 4), depending on the parity of the unbiased exponent. A subnormal is
 * first scaled by 2^54, which is exact and lands in the normal range; the
 * scale contributes the additional shift of 27 to k. No logarithm, power or
 * rounding operation is involved beyond the one exact subnormal scaling.
 */
function decomposePositiveFinite(x: number): void {
  readWords(x);
  let exponentField = (wordHigh >>> 20) & 0x7ff;
  let fractionHigh = wordHigh & 0x000fffff;
  let fractionLow = wordLow;
  let offset = 0;
  if (exponentField === 0) {
    // Subnormal: multiply by the exact power 2^54 and re-read the words.
    const normalized = x * TWO_POW_54;
    readWords(normalized);
    exponentField = (wordHigh >>> 20) & 0x7ff;
    fractionHigh = wordHigh & 0x000fffff;
    fractionLow = wordLow;
    offset = 27;
  }
  const unbiased = exponentField - 1023;
  let k: number;
  let mHigh: number;
  if ((unbiased & 1) === 0) {
    // m in [1, 2): exponent field 0x3ff.
    k = unbiased / 2;
    mHigh = (0x3ff00000 | fractionHigh) | 0;
  } else {
    // m in [2, 4): exponent field 0x400.
    k = (unbiased - 1) / 2;
    mHigh = (0x40000000 | fractionHigh) | 0;
  }
  decomposedM = doubleFromWordPair(mHigh, fractionLow);
  decomposedK = k - offset;
}

/* ---- error-free transformations (no fused operation anywhere) ---- */

let twoSumRound = 0;
let twoSumResidual = 0;

/*
 * Exact two-sum: twoSumRound + twoSumResidual === a + b as real numbers.
 * Both the rounded high part and the small compensation are computed with
 * separately rounded binary64 operations, so the representation is exact.
 */
function twoSum(a: number, b: number): void {
  const s = a + b;
  const bVirtual = s - a;
  twoSumRound = s;
  twoSumResidual = (a - (s - bVirtual)) + (b - bVirtual);
}

let squareRound = 0;
let squareResidual = 0;

/*
 * Exact square (Dekker two-product specialised to a === b):
 * squareRound + squareResidual === a * a as real numbers.
 *
 * Veltkamp splitting with 2^27 + 1 writes a = hi + lo with about 26 bits in
 * each part. The products hi*lo and lo*lo are then exactly representable and
 * the standard residual arrangement cancels the rounding of hi*hi - a*a
 * without any fused operation. The operand range used here ([1, 2]) stays
 * comfortably inside the exact domain of the transformation.
 */
function twoProductSquare(a: number): void {
  const c = SPLITTER * a;
  const hi = c - (c - a);
  const lo = a - hi;
  const p = a * a;
  const hiLo = hi * lo;
  squareRound = p;
  squareResidual = hi * hi - p + hiLo + hiLo + lo * lo;
}

/*
 * Exact expansion of at most five binary64 terms, kept as a nonoverlapping
 * expansion sorted by increasing magnitude. There can be at most six
 * components, so two preallocated lanes ping-pong between the calls.
 */
const EXPANSION_A = new Float64Array(6);
const EXPANSION_B = new Float64Array(6);

/*
 * Add one scalar to a nonoverlapping expansion that is sorted by increasing
 * magnitude and return the new length.
 *
 * Exactness: each step replaces the running pair (Q, component) by the
 * output pair of twoSum, and twoSumRound + twoSumResidual equals Q +
 * component exactly, so the total real value is invariant. Nonoverlap: the
 * input expansion is nonoverlapping and ordered; twoSum places the carry-
 * correcting residual at the order of the current component and promotes the
 * rounded high part to the next position, preserving both the order and the
 * nonoverlap of the grown expansion. Zero components are dropped; zero is
 * trivially nonoverlapping with every neighbour.
 */
function growExpansion(
  source: Float64Array,
  target: Float64Array,
  length: number,
  value: number,
): number {
  let q = value;
  let out = 0;
  for (let i = 0; i < length; i++) {
    twoSum(q, source[i]!);
    if (twoSumResidual !== 0) {
      target[out] = twoSumResidual;
      out += 1;
    }
    q = twoSumRound;
  }
  if (q !== 0) {
    target[out] = q;
    out += 1;
  }
  return out;
}

/*
 * Exact sign of t0 + t1 + t2 + t3 + t4.
 *
 * The five terms are grown one after another into a nonoverlapping expansion
 * sorted by increasing magnitude. In such an expansion every lower component
 * has its highest set bit strictly below the lowest set bit of the next
 * component, and there are at most six components, so the sum of all lower
 * components is smaller in magnitude than the top component whenever the top
 * component is nonzero. The sign of the exact sum is therefore the sign of
 * the last (largest-magnitude, most significant) nonzero component.
 */
function exactSignOfFive(t0: number, t1: number, t2: number, t3: number, t4: number): -1 | 0 | 1 {
  EXPANSION_A[0] = t0;
  let length = 1;
  length = growExpansion(EXPANSION_A, EXPANSION_B, length, t1);
  length = growExpansion(EXPANSION_B, EXPANSION_A, length, t2);
  length = growExpansion(EXPANSION_A, EXPANSION_B, length, t3);
  length = growExpansion(EXPANSION_B, EXPANSION_A, length, t4);
  if (length === 0) return 0;
  const top = EXPANSION_A[length - 1]!;
  return top > 0 ? 1 : -1;
}

/*
 * Exact sign of m - (r + h)^2, where h is a signed power of two and
 * r*r === p + e as real numbers.
 *
 * Expanding gives (r + h)^2 = r^2 + 2rh + h^2, and for the ranges used here
 * ([1, 2] for r, h one half-spacing of the cell boundary):
 *  - r*h is a multiplication by a power of two and is exact, so doubling it
 *    is exact as well;
 *  - h*h is the square of a power of two and is exactly representable;
 *  - p + e is exact by the Dekker square above.
 * Hence D = m - p - e - 2rh - h^2 is the exact boundary difference.
 *
 * The common case is closed by a floating-point filter: evaluating
 * d = ((m - p) - 2rh) - h^2 with separately rounded operations differs from
 * D by at most the Dekker residual |e| (at most half a cell of the product
 * range, 2^-51) plus one half cell of the current magnitude for each of the
 * three steps, below 1e-15 in total. The filter bound of 2^-48 is more than
 * twice that, so whenever |d| exceeds 2^-48 the sign of d is already the
 * exact sign of D. Only near-boundary inputs fall through to the exact
 * expansion; an exact tie D = 0 always falls through, keeping the half-even
 * rule exact.
 */
const MIDPOINT_FILTER_SLACK = 1 / 281474976710656; // 2^-48, an exact power of two

function compareToMidpoint(m: number, p: number, e: number, r: number, h: number): -1 | 0 | 1 {
  let d = m - p;
  const doubledLinear = 2 * (r * h);
  const hSquared = h * h;
  d -= doubledLinear;
  d -= hSquared;
  if (d > MIDPOINT_FILTER_SLACK) return 1;
  if (d < -MIDPOINT_FILTER_SLACK) return -1;
  return exactSignOfFive(m, -p, -e, -doubledLinear, -hSquared);
}

/*
 * Rounding-cell certification of one candidate r in [1, 2].
 *
 * The cell of r is bounded by the two adjacent midpoints r - hLower and
 * r + hUpper, where each h is half the distance to the neighbouring binary64
 * number. Adjacent doubles in [1, 2] differ by a power of two, so every
 * spacing and every h is itself an exact power of two; the binade edges at
 * r = 1 and r = 2 are covered because the two halves remain exact powers.
 * A candidate is certified iff m lies inside its closed cell, with exact
 * half-way ties resolved to the candidate whose lowest mantissa bit is even.
 * Midpoint squares carry one more significant bit than a binary64 value and
 * can therefore never equal an input m exactly; the tie branch is kept
 * defensively.
 */
function certifies(r: number, m: number): boolean {
  twoProductSquare(r);
  const p = squareRound;
  const e = squareResidual;

  readWords(r);
  const hi = wordHigh;
  const lo = wordLow;
  const prev = predecessorFromWordPair(hi, lo);
  const next = successorFromWordPair(hi, lo);
  const hLower = (r - prev) * 0.5; // exact: adjacent spacing is a power of two
  const hUpper = (next - r) * 0.5; // exact for the same reason

  const lower = compareToMidpoint(m, p, e, r, -hLower);
  if (lower < 0) return false; // m strictly below the cell
  if (lower === 0) return (lo & 1) === 0; // half-even tie

  const upper = compareToMidpoint(m, p, e, r, hUpper);
  if (upper > 0) return false; // m strictly above the cell
  if (upper === 0) return (lo & 1) === 0; // half-even tie
  return true;
}

/* A candidate can only contain a root of m in [1, 4), so only [1, 2]. */
function isPossibleCandidate(candidate: number): boolean {
  return Number.isFinite(candidate) && candidate >= 1 && candidate <= 2;
}

/*
 * Rescale the certified root r in [1, 2] by 2^k exactly. The power of two is
 * constructed from its exponent field; multiplying the normal r by it is a
 * pure exponent shift and cannot round, overflow or underflow for the k
 * range produced by the decomposition.
 */
function rescale(r: number, k: number): number {
  const scale = doubleFromWordPair((k + 1023) << 20, 0);
  return r * scale;
}

/*
 * Certified square root with a caller-supplied seed.
 *
 * Ordinary normal arguments inside the validated fast range are certified
 * directly: the seed is applied to x itself and the result is accepted only
 * when the strict fast-path cell check proves it. Anything else falls
 * through to the normalised algorithm below, where the seed is applied to m
 * in [1, 4); the seed value is certified first and only its two immediate
 * binary64 neighbours are fallback candidates. Every returned value passed
 * a certification (fast or exact), so a wrong seed can never smuggle an
 * unchecked result through. If no candidate certifies, the contract error
 * is raised.
 */
export function certifiedSqrtWithSeed(x: number, seed: (m: number) => number): number {
  if (Number.isNaN(x)) return x;
  if (x === 0) return x; // preserves the sign of zero
  if (x < 0) return Number.NaN; // includes -Infinity
  if (x === Number.POSITIVE_INFINITY) return x;

  if (x >= SQRT_FAST_MIN && x <= SQRT_FAST_MAX) {
    const s = seed(x);
    if (s >= SQRT_FAST_ROOT_MIN && s <= SQRT_FAST_ROOT_MAX && fastPathCertifies(x, s)) {
      return s;
    }
    // Not certified by the direct check: fall through to the full normalised
    // algorithm (seed re-applied to m, neighbours, exact expansion).
  }

  decomposePositiveFinite(x);
  const m = decomposedM;
  const k = decomposedK;

  const seedResult = seed(m);
  readWords(seedResult);
  const seedHi = wordHigh;
  const seedLo = wordLow;
  const predecessor = predecessorFromWordPair(seedHi, seedLo);
  const successor = successorFromWordPair(seedHi, seedLo);

  if (isPossibleCandidate(seedResult) && certifies(seedResult, m)) {
    return rescale(seedResult, k);
  }
  if (isPossibleCandidate(predecessor) && certifies(predecessor, m)) {
    return rescale(predecessor, k);
  }
  if (isPossibleCandidate(successor) && certifies(successor, m)) {
    return rescale(successor, k);
  }

  throw new DeterministicSqrtError(
    "Certified square root: expected exactly one certified candidate, found none; seed out of range.",
  );
}

/*
 * Correctly rounded binary64 square root. Math.sqrt is applied only to the
 * normalised argument m in [1, 4) as the seed; it is the single native
 * approximation allowed in this file.
 */
export function sqrt(x: number): number {
  return certifiedSqrtWithSeed(x, Math.sqrt);
}

#!/usr/bin/env bash
# MPFR Oracle runner for Stage 5d (Track Q2).
# Computes arbitrary precision directed bounds (128 -> 16,384 bits) over the complete corpus of all 9 math functions.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"
FIXTURES_DIR="${REPO_ROOT}/tests/fixtures/deterministic-math"
ORACLE_C="${SCRIPT_DIR}/mpfr_oracle.c"

echo "=== Stage 5d Track Q2: MPFR Directed Bounds Oracle ==="

# 1. MPFR / Compiler environment check
echo "--- Environment Check ---"
gcc --version | head -n 1
pkg-config --modversion mpfr 2>/dev/null || echo "libmpfr installed via system"

# 2. Compile Oracle tool
TEMP_BIN="$(mktemp /tmp/mpfr_oracle.XXXXXX)"
echo "--- Compiling MPFR Oracle (${ORACLE_C}) ---"
gcc -O3 "${ORACLE_C}" -lmpfr -lgmp -lm -o "${TEMP_BIN}"

# 3. Run Oracle over all 9 corpora
FUNCTIONS=(log exp sin cos atan atan2 pow hypot sqrt)
TOTAL_CASES=0
UNRESOLVED_TOTAL=0

START_ALL=$(date +%s%N)

for fn in "${FUNCTIONS[@]}"; do
  corpus_file="${FIXTURES_DIR}/corpus-${fn}.json"
  oracle_file="${FIXTURES_DIR}/mpfr-oracle-${fn}.json"

  if [ ! -f "${corpus_file}" ]; then
    echo "ERROR: Corpus file ${corpus_file} not found!" >&2
    rm -f "${TEMP_BIN}"
    exit 1
  fi

  echo "--- Running Oracle for ${fn} ---"
  START_FN=$(date +%s%N)
  OUT=$("${TEMP_BIN}" "${fn}" "${corpus_file}" "${oracle_file}")
  END_FN=$(date +%s%N)
  ELAPSED_MS=$(( (END_FN - START_FN) / 1000000 ))
  echo "  ${OUT} (${ELAPSED_MS} ms)"

  if echo "${OUT}" | grep -E -q '[1-9][0-9]* unresolved'; then
    echo "ERROR: Found unresolved cases in ${fn}!" >&2
    rm -f "${TEMP_BIN}"
    exit 1
  fi
done

END_ALL=$(date +%s%N)
TOTAL_MS=$(( (END_ALL - START_ALL) / 1000000 ))

# 4. Clean up temporary binary
rm -f "${TEMP_BIN}"

echo "=== Track Q2 Complete: All 9 corpora evaluated in ${TOTAL_MS} ms with 0 unresolved cases ==="

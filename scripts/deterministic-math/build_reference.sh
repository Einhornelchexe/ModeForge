#!/usr/bin/env bash
# Reference C build and dual-rebuild bit-parity verification script for Stage 5d (Track Q1).
# Reproduces fdlibm 5.3 reference binaries in two clean directories and verifies bit-level identity.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"
FIXTURES_DIR="${REPO_ROOT}/tests/fixtures/deterministic-math"
FDLIBM_DIR="${FIXTURES_DIR}/fdlibm"
ADAPTED_INC="${FIXTURES_DIR}/include"
NODE_BIN="${NODE:-node}"
REWRITE_SCRIPT="${SCRIPT_DIR}/rewrite_word_access.mjs"

echo "=== Stage 5d Track Q1: Reproducible C Reference Build ==="

# 1. Compiler identification
echo "--- Compiler Identification ---"
gcc --version | head -n 1
echo "GCC Target: $(gcc -dumpmachine)"

# 2. Compilation flags & Rewrite script identification
CFLAGS="-O0 -ffp-contract=off -fno-strict-aliasing -fno-builtin -fexcess-precision=standard -D__LITTLE_ENDIAN -Dsqrt=__ieee754_sqrt"
echo "--- Compiler Flags ---"
echo "CFLAGS: ${CFLAGS}"
echo "--- Reference Header SHA-256 ---"
sha256sum "${ADAPTED_INC}/fdlibm.h"
echo "--- Word Access Rewrite Script ---"
echo "Node: $("${NODE_BIN}" --version)"
sha256sum "${REWRITE_SCRIPT}"

SOURCES=(
  "${FIXTURES_DIR}/generate_corpus.c"
  "${FDLIBM_DIR}/e_log.c"
  "${FDLIBM_DIR}/e_exp.c"
  "${FDLIBM_DIR}/s_sin.c"
  "${FDLIBM_DIR}/s_cos.c"
  "${FDLIBM_DIR}/k_sin.c"
  "${FDLIBM_DIR}/k_cos.c"
  "${FDLIBM_DIR}/e_rem_pio2.c"
  "${FDLIBM_DIR}/k_rem_pio2.c"
  "${FDLIBM_DIR}/e_atan2.c"
  "${FDLIBM_DIR}/s_atan.c"
  "${FDLIBM_DIR}/e_pow.c"
  "${FDLIBM_DIR}/e_hypot.c"
  "${FDLIBM_DIR}/s_scalbn.c"
  "${FDLIBM_DIR}/s_copysign.c"
  "${FDLIBM_DIR}/s_fabs.c"
  "${FDLIBM_DIR}/s_floor.c"
  "${FDLIBM_DIR}/e_sqrt.c"
)

# 3. Clean Rebuild 1
BUILD_DIR1="$(mktemp -d /tmp/modeforge_build_ref1.XXXXXX)"
SRC_DIR1="${BUILD_DIR1}/src"
mkdir -p "${SRC_DIR1}"
cp "${SOURCES[@]}" "${SRC_DIR1}/"
echo "--- Rewriting Word Accesses in Build 1 Sources ---"
for c_file in "${SRC_DIR1}"/*.c; do
  "${NODE_BIN}" "${REWRITE_SCRIPT}" "${c_file}" "${c_file}"
  sha256sum "${c_file}"
done
OUT_DIR1="${BUILD_DIR1}/corpus"
mkdir -p "${OUT_DIR1}"
BIN1="${BUILD_DIR1}/generate_corpus"

echo "--- Building Reference 1 in ${BUILD_DIR1} ---"
gcc ${CFLAGS} -I "${ADAPTED_INC}" "${SRC_DIR1}"/*.c -o "${BIN1}"

# Verify adapted header resolution
HEADER_INC=$(gcc -E -H -D__LITTLE_ENDIAN -I "${ADAPTED_INC}" "${SRC_DIR1}/e_hypot.c" 2>&1 | grep -F "include/fdlibm.h" | head -n 1 || true)
echo "Verified adapted header: ${HEADER_INC}"

# Check link resolution: verify no sqrt from libm
echo "--- Link Resolution Check (Build 1) ---"
UNDEFINED_SQRT=$(nm -u "${BIN1}" | grep -E '\bsqrt\b' || true)
if [ -n "${UNDEFINED_SQRT}" ]; then
  echo "ERROR: Undefined sqrt symbol found in binary: ${UNDEFINED_SQRT}" >&2
  exit 1
fi
echo "Verified: No undefined sqrt symbol. Symbol __ieee754_sqrt is bound directly:"
nm "${BIN1}" | grep -E '__ieee754_sqrt'

# Run Build 1
echo "--- Running Reference Build 1 ---"
START_TIME=$(date +%s%N)
"${BIN1}" "${OUT_DIR1}"
END_TIME=$(date +%s%N)
ELAPSED_MS1=$(( (END_TIME - START_TIME) / 1000000 ))
echo "Build 1 corpus generation finished in ${ELAPSED_MS1} ms."

# 4. Clean Rebuild 2
BUILD_DIR2="$(mktemp -d /tmp/modeforge_build_ref2.XXXXXX)"
SRC_DIR2="${BUILD_DIR2}/src"
mkdir -p "${SRC_DIR2}"
cp "${SOURCES[@]}" "${SRC_DIR2}/"
echo "--- Rewriting Word Accesses in Build 2 Sources ---"
for c_file in "${SRC_DIR2}"/*.c; do
  "${NODE_BIN}" "${REWRITE_SCRIPT}" "${c_file}" "${c_file}"
  sha256sum "${c_file}"
done
OUT_DIR2="${BUILD_DIR2}/corpus"
mkdir -p "${OUT_DIR2}"
BIN2="${BUILD_DIR2}/generate_corpus"

echo "--- Building Reference 2 in ${BUILD_DIR2} ---"
gcc ${CFLAGS} -I "${ADAPTED_INC}" "${SRC_DIR2}"/*.c -o "${BIN2}"

echo "--- Running Reference Build 2 ---"
START_TIME=$(date +%s%N)
"${BIN2}" "${OUT_DIR2}"
END_TIME=$(date +%s%N)
ELAPSED_MS2=$(( (END_TIME - START_TIME) / 1000000 ))
echo "Build 2 corpus generation finished in ${ELAPSED_MS2} ms."

# 5. Bit-parity comparison between Build 1 and Build 2
echo "--- Verifying Bit-Parity Between Build 1 and Build 2 ---"
CORPORA=(log exp sin cos atan atan2 pow hypot sqrt)
for fn in "${CORPORA[@]}"; do
  file="corpus-${fn}.json"
  if ! cmp -s "${OUT_DIR1}/${file}" "${OUT_DIR2}/${file}"; then
    echo "ERROR: Bit disparity between Build 1 and Build 2 for ${file}!" >&2
    exit 1
  fi
  echo "  OK (Build 1 == Build 2): ${file}"
done

# 6. Comparison against repository fixtures
echo "--- Verifying Bit-Parity Against Repository Fixtures ---"
for fn in "${CORPORA[@]}"; do
  file="corpus-${fn}.json"
  repo_file="${FIXTURES_DIR}/${file}"
  if [ ! -f "${repo_file}" ]; then
    echo "ERROR: Repository fixture ${repo_file} does not exist!" >&2
    exit 1
  fi
  if ! cmp -s "${OUT_DIR1}/${file}" "${repo_file}"; then
    echo "ERROR: Disparity against repository fixture ${file}!" >&2
    exit 1
  fi
  CASE_COUNT=$(grep -E -c '^\s*\["' "${repo_file}" || true)
  echo "  OK (Matches repository): ${file} (${CASE_COUNT} cases)"
done

# 7. Cleanup
rm -rf "${BUILD_DIR1}" "${BUILD_DIR2}"
echo "=== Track Q1 Verification Succeeded: 100% Bit Parity across all 9 corpora ==="

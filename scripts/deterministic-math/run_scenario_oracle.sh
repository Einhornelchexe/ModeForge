#!/usr/bin/env bash
# MPFR Scenario Oracle runner for Stage 5d (Track Q2 / H1).
# Evaluates captured binary inputs against correctly rounded MPFR oracle values.
set -euo pipefail

if [ "$#" -ne 1 ]; then
  echo "Usage: $0 <captureDir>" >&2
  exit 1
fi

CAPTURE_DIR="$1"
if [ ! -d "${CAPTURE_DIR}" ]; then
  echo "ERROR: Capture directory '${CAPTURE_DIR}' does not exist or is not a directory." >&2
  exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"
SUMMARY_JSON="${REPO_ROOT}/tests/fixtures/deterministic-math/scenario-oracle-summary.json"
ORACLE_C="${SCRIPT_DIR}/mpfr_scenario_oracle.c"

# Compile scenario oracle tool into a temporary binary
TEMP_BIN="$(mktemp /tmp/mpfr_scenario_oracle.XXXXXX)"
trap 'rm -f "${TEMP_BIN}"' EXIT

gcc -O2 "${ORACLE_C}" -lmpfr -lgmp -lm -o "${TEMP_BIN}"

# Run scenario oracle on capture directory
START_ALL=$(date +%s%N)

set +e
"${TEMP_BIN}" "${CAPTURE_DIR}" "${SUMMARY_JSON}"
EXIT_CODE=$?
set -e

END_ALL=$(date +%s%N)
TOTAL_MS=$(( (END_ALL - START_ALL) / 1000000 ))

echo "Scenario oracle finished in ${TOTAL_MS} ms (exit code: ${EXIT_CODE})"
exit "${EXIT_CODE}"

# Caustic Campaign Fit Verification

**Domain:** ModeForge `packages/caustic/src/*.ts`, headless job `caustic-fit` in `packages/api/src/index.ts`  
**Verification date:** 2026-09-05  
**Status:** Reference cases for stage 1A oracles O-5.1, O-5.2, O-5.3

## Claims

| Claim | Target | Verdict | Evidence |
|-------|--------|---------|----------|
| Noise-free 12-plane reference design recovers w0, z0, M² | `caustic-fit` / `reference-design` | VERIFIED | O-5.1 cases in `caustic_cases.json`, tolerance 1e-9 |
| Reference design κ_R matches scaled fit | `caustic-fit` / `reference-design` | VERIFIED | κ_R pinned 2.7110712378267565 |
| Collapsed z design blocks | `caustic-fit` / `collapsed-z` | VERIFIED | fitStatus `blocked` |
| Near-only and equidistant designs review with near/far counts | `caustic-fit` | VERIFIED | O-5.2 near-only / equidistant cases |
| One-sided, N=4, M² band, M²<1 gates | `caustic-fit` | VERIFIED | O-5.3 four cases |
| Unregistered target in `caustic_cases.json` fails the runner | `verify-reference-cases.mjs` | VERIFIED | O-7.3 fail-vor: skip→fail for this file only |

Executable cases: `agents/verification/caustic_cases.json`. Synthetic observations are generated inside the `caustic-fit` handler from compact generator parameters (no binary fixtures).

# Caustic reference cases (`caustic_cases.json`)

Independent oracles for the Pack 1 caustic pipeline. Run via `npm run verify:cases` (handler registration is mandatory — unregistered targets fail the caustic domain).

## Fit gates (O-5.x, stage 1A)

| ID | Observable | Tolerance |
|---|---|---|
| O-5.1-reference-w0 / z0 / m2 | Noise-free 12-plane design | 1e-9 |
| O-5.2-* | Conditioning and design reviews | exact status counts |
| O-5.3-* | Gate corner cases | exact |

## Repeat groups (O-4.x, stage 1B-A)

| ID | Observable | Expected |
|---|---|---|
| O-4.1-nuw-k3 | ν_w | 2/3 |
| O-4.1-nuw-k5 | ν_w | 4/5 |
| O-4.1-nuw-signal | ν_w | 0.66 |

Monte-Carlo oracles O-4.2–O-4.4 are pinned in `tests/unit/caustic-repeats.test.ts`.

## Ensemble status (O-6.2, stage 1B-A)

| ID | Observable | Expected |
|---|---|---|
| O-6.2-boundary-complete | boundaryFraction, uncertaintyStatus | 0.17 ± 2 %, `complete` |
| O-6.2-boundary-review | boundaryFraction, uncertaintyStatus | 0.50 ± 2 %, `review` |
| O-6.2-draws-review | uncertaintyStatus | `review` at V = 1848 |
| O-6.2-draws-blocked | uncertaintyStatus | `blocked` at V = 948 |

## Aperture and clipping (O-8.x, stage 1B-B/C)

| ID | Observable | Expected |
|---|---|---|
| O-8.1-round-aperture-risk | m_model, m_lower, status | 1.3, 0.919…, `risk` |
| O-8.2-slab-radii | behind / before slab surfaces | 0.050000 / 0.103232 mm |
| O-8.3-conditional-three-percent | propagationStatus | `conditional-no-clipping` |
| O-8.3-unmodeled-ten-percent | propagationStatus, suppressFromPlaneIndex | `clipping-unmodeled`, 1 |

Coverage and digest pins (O-6.3, O-6.4, O-8.2b) remain in unit tests.

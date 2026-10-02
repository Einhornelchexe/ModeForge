# Caustic Fit and Measured Moment Source Notes

**Status:** Pack 1 stage 1C shipped (v2.2.0): headless jobs, ensemble propagation, workbench Caustic tab with worker-local observation, measured-source handoff, and bundle roundtrip.
**Date:** 2026-09-05; release 2.2 sections 2026-10-01.

## Scope

Pack 1 adds a gated multi-plane caustic campaign: radiometry and laboratory mapping turn each frame into a physical second-moment observation; plane groups aggregate repeat frames; a scaled quadratic fit yields waist parameters and M² per axis; optional ensemble draws (stage 1B) and beamline propagation (stage 1C) sit on top. The legacy CSV kaustic tab and the single-image analyzer remain separate entry points.

Everything below is the documented ModeForge caustic method: independently defined gates and fits, with synthetic reference numbers pinned in `agents/verification/caustic_cases.json` and `tests/unit/caustic-*.test.ts`.

## Radiometry and Laboratory Frame
Each frame carries a `RadiometryDescriptor` (linear / linearized / unknown / nonlinear-display) and a `LabAxisMapping` (swap, flips, offsets, confirmed flag). Counts are converted to a physical lab covariance in millimetres using the declared pixel pitch. Anisotropic pitch, axis permutations and sign flips are applied before any fit point is formed; getting the mapping wrong moves the cross term and therefore the exported Σ matrix, not just the labels.

False-colour risk (`falseColorRisk` on an RGB(A) source) blocks the plane only when radiometry was not user-declared as linear or exactly linearized; a user-declared linear frame stays at most `review` with reason `radiometry-false-color`.

**Pins (1A-B):** per-axis sRGB encoding widens a 1D Gaussian stripe to 1.374689σ (pin 1.3747±2e-4); exact sRGB inversion recovers the profile to ~6e-15; a pure-power inversion without the linear foot leaves −1.385 % / −5.236 % residual error (gamma 2.2 / 2.4). Anisotropic pitch 3.45 / 1.15 µm with swap+flipY reproduces hand-computed C_lab to 1e-15; a single flip negates C_xy while a double flip restores it.

## Frame Null Model and Resolution
Background noise is estimated once per frame; a Monte Carlo null draws surrogate frames to populate centroid error, covariance bias and s-variance used downstream. The null obeys a total-pixel budget (`CAUSTIC_MC_MAX_TOTAL_PIXELS` = 8 388 608, `CAUSTIC_MC_MIN_VALID` = 32): oversized windows reduce the realization count down to the floor instead of running unbounded work, and falling below the floor yields `noise-model-budget` → `review`. When the null is unavailable, group aggregation falls back to repeat-bootstrap variance only where enough frames exist.

Rectangular ROI truncation bias is diagnosed per axis (`truncationBoundPercentX/Y`) from the Gaussian coverage factor; it is not subtracted automatically. Pins at k = 4 / 3 / 2.5σ: −0.107071 % / −2.666308 % / −8.874364 %. Mixed near/far coverage across z shifts M² and w0 at the percent level on the reference synthetic campaign.

For k ≥ 3 connected components with at least four pixels per component, the separable null uses τ_S = 0 analytically and skips the expensive component-null frames (end-to-end 2048² timing drops from 12.5 s to 6.0 s on the reference entry).

**O-2.6 (default ROI vs Pack-1 gates):** full-frame default at SNR 20 / 50 yields 93 % / 80 % invalid frames with bias up to +584…+2525 %; under Pack-1 ROI and coverage gates the invalid rate is 0 with median bias −1.1 % (SNR 20) / −0.4 % (SNR 50).

## Null model with background refit (2.2)
In every null realisation, one pixel-noise field is drawn. The background is refitted on that field using exactly the observation's method, its finite reference pixels (reference pixels that are not finite in the observation are left out of every draw, with the mask fixed) and sample type; the near ring, far ring and windows are then evaluated on that jointly corrected field, preserving correlation where they overlap. Background `none` keeps the previous stream bit-identical. A missing or singular reference makes the noise model unavailable with a `noise-model-reference-*` reason; it never triggers an independent extra draw.

## ROI, Sweep and Outer Signal
Caustic ROI suggestion unions connected components above a noise-scaled threshold, enforces minimum coverage in sigma units and reports clamping honestly. A stability sweep varies ROI size and centre on the statically background-corrected image; divergence or outer-ring excess forces `review`, never silent acceptance.

Ring A (1.0–1.2× ROI) and ring B (1.2–2.5× ROI, frame clamped) compare integrated signal against null quantiles. Reasons `outer-signal-near` and `outer-signal-far` are separate so a near halo does not mask a far one. **Detection limit (1A-B):** a 0.5 % halo at 10σ may sit below per-frame ring sensitivity even when it would inflate a full-frame moment; the released value is explicitly the second moment inside the caustic ROI, not the entire sensor. Halo sweep pins (core σ = 12 px, ROI half-edge 56 px, 8σ halo, SNR 50, 15 seeds): outer-signal-far counts 0 / 0 / 0 (2 near) / 14 of 15 for halo power 0.5 % / 1 % / 2 % / 5 %.

## Far-ring sensitivity (2.2)
L = max(0, q99) / S_ROI, where q99 is the 99 % quantile of the far-ring null statistic relative to the ROI signal. When the far ring is available and shows no excess and L ≥ `CAUSTIC_RING_SENSITIVITY_LOW_FRACTION` (0.05), the frame carries reason `far-ring-sensitivity-low` and warning `CAUSTIC_RING_SENSITIVITY_LOW`: this requests review, not a block. Even below 5 %, no halo detection limit after background fitting is certified. A missing ring statistic is NaN in memory and null in the archive.

## Near ring by width influence (2.2)
The near ring is judged by the paired change in profile width it would cause. With s_j = 4C_jj, base window B and outer window O, the residual is R_j(I) = s_j(O; I) − s_j(B; I) − E_j(M_B(I)), where E_j is the width change that a clean Gaussian-equivalent of the base moments predicts on the same pixel grid (three fixed-point steps undo the base-window truncation). The null signal is that clean profile G_0, built from the base moments only and normalised to the ROI signal; each draw adds the frame null's noise and background-refit error, and the prediction is recomputed on every draw, so its own model error is part of the null. a_j = √(mean R*²) (not centred), Z = max_j |R_j|/a_j, and the ring shows excess when Z exceeds the 95 % quantile of Z* (nearest rank).

## Plane Groups and the Plane→Fit Rule
Each group aggregates eligible frames (blocked frames excluded with a reason). Jitter detection, PSD removal and delivered/intrinsic covariances feed the s_j(z) fit points. A blocked plane never enters the fit; a `review` plane caps the axis `fitStatus` at `review`. Manual overrides lift `blocked`→`review` only when the override fingerprint matches the observation fingerprint; re-analysis invalidates stale overrides without moving the analysis fingerprint.

**Repeat weights (O-4.1):** ν_w = 2/3 for K = 3 equal frames, 4/5 for K = 5, and 0.66 for signal weights (0.4; 0.3; 0.3). **Measurement-error kernel (O-4.2):** Q_noise matches Monte Carlo within 1 % for K = 4 with a non-zero common centroid error. **Jitter population (O-4.3):** injected diag(0.01; 0.0025) mm² is recovered within 10 %; detection/PSD false-positive rates sit at 2.5 % ± 1.5 % at the 0.975 gate. **PSD projection (O-4.4):** under J = 0 and K = 5, P(T > 0) ≈ 0.94 and the mean projected trace is 0.55 V; undetected jitter is delivered as an upper bound, not a point estimate.

## Empty confidence set (2.2)
If neither zero nor any positive grid point of the upper jitter confidence set is accepted, the set is empty: no delivered sample/population product, scale NaN, reason `upper-confidence-set-empty`.

## Back-calculation and the coupling gate (2.2)
The source behind a later-removed optic is back-calculated from the campaign; adoption requires the declared uncoupled (lab-decoupled) model and passing the coupling gate. The intrinsic-product gate is `signFlipCouplingTest` in `packages/caustic/src/recovery-coupling.ts`. Plane values m_g are the mean over the n_g usable frames of C_xy − bias_xy; v_g is the jackknife variance of the plane value (= s_g²/n_g for the mean). H is the 3×G map of the scaled quadratic fit (columns from unit-vector fits); Σ = H diag(v) Hᵀ (LDLᵀ, pivot bound 64·ε·diag).

For sign vectors s with blocks b(g) = g mod 12 and the sign of block 0 fixed, a(s) = R(H(s⊙m)), where R zeroes components below the rounding budget, and W(s) = a(s)ᵀ Σ⁻¹ a(s). M = 2^(B−1), B = min(G, 12); coupled iff 20·#{s : W(s) ≥ W(1)} ≤ M (level 102/2048 = 4.98 % for 12 planes). This is an exact finite level under sign-symmetry of the plane values given their variances (Hemerik & Goeman). Fewer than six planes → undetermined; non-positive/non-finite variance or singular Σ → `coupling-variance-unavailable`; delivered (jitter-including) products → undetermined (not calibrated). A compatible verdict is not proof of decoupling.

Calibration (C1 scene, 12 planes × 6 frames, 256² frames): Gaussian simulation with the measured plane spreads, 20 000 campaigns: 1012 coupled = 5.06 % (95 % Wilson 4.77–5.37 %); replay of 2000 recorded image-path null campaigns: 91 = 4.55 %; image-path power controls (1000 paired campaigns each; the synthetic beam profile is exp(−(u² − 2ρuw + w²)/(2(1 − ρ²))) in normalised image coordinates u, w, so ρ = C_xy/√(C_xx·C_yy) of the beam, with the same noise stream as the null campaigns): correlation coefficient ρ = +0.02 and −0.02 → 1000/1000 and 1000/1000 detected, ρ = +5·10⁻⁵ and −5·10⁻⁵ → 994/1000 and 993/1000. Independent hold-out (1000 untouched campaigns, measured once on the frozen rule): 45 coupled = 4.50 % (95 % Wilson 3.38–5.97 %), all 1000 evaluable; the previous bootstrap gate read 98/1000 = 9.80 % on the same inputs.

## Quadratic Fit, Gates and Lack-of-Fit
Per axis the campaign fits s_j(z)=a z²+b z+c with pivoted scaling (κ_R on the scaled design). Physical gates require a>0, positive waist square, M²≥1 (with a documented canonicalization band within 1e-9 of unity), sufficient distinct z, near/far balance and lack-of-fit when n≥5 and variances exist. WLS activates only with repeat-bootstrap variances from at least six frames per group; otherwise the fit falls back to OLS and says so.

**Reference synthetic campaign (O-5.1):** λ=1.064 µm, w0=0.2 mm, M²=1.3, z0=50 mm, 12 noise-free planes at ±0.2/0.6/1.0/2.0/2.5/3.0 z_R → w0, z0, M² recovered to 1e-9, `fitStatus` `ready`. **Conditioning (O-5.2):** reference κ_R≈2.71; collapsed z blocks; near-only and equidistant designs land in `review` with `design-near-far`. **Gate corner cases (O-5.3):** one-sided design, N=4, M² canonicalization band, M²<1 block — pinned in verification JSON.

Lack-of-fit in stage 1A bootstraps from the raw per-frame ŝ variance (K = 1 calibrated against the reference design). A pooled frame-null bootstrap for K ≥ 2 is deferred to ; the K = 1 calibration rate is pinned in unit tests.

## Measured Moment Source and Provenance
`createMeasuredMomentBeam` maps a ready/review axis fit to `kind:"moment"` with second-moment diameter 2w0, waist positions relative to z_ref, and a `CausticProvenance` block. The fit record now carries `wavelengthUm`, `zRefMm` and `campaignFingerprint` separately from the fit fingerprint. M² inside [1−1e−9,1) is canonicalized before the strict core validator runs. Without an ensemble, `uncertaintyStatus` stays `review`; `complete` requires a quantified uncertainty ensemble (stage 1B). `createdAt` on provenance is display metadata only and never enters campaign, fit or ensemble fingerprints.

**Uncertainty ensemble (O-6.2):** 2048 deterministic draws with boundary truncation; M² = 1.05 and 11 % relative scatter on s yields ≈ 18 % boundary draws and `complete`; M² = 1.00 with 5 % scatter yields ≈ 52 % boundary and `review`; V = 1848 is `review`, V = 948 is `blocked`. Intervals are conditional on surviving draws; M² intervals turn one-sided above 5 % boundary fraction.

**Project persistence:** `measuredSource?: { schemaVersion: "1"; ensemble; campaign }` stores the Base64 tuple archive (≈ 131 KB text) separately from the beam. `parseProjectJson` caps input at 8 MiB. A mismatch between `beam.provenance.ensembleDigest` and `measuredSource.ensemble.digest` strips provenance on load.

## Headless Jobs
### `caustic-fit`

JSON shape: `{ "kind": "caustic-fit", "input": CausticCampaignInput }`. The API validates the full payload. Optional `ensembleDraws` (integer, default 2048, maximum 8192) runs `generateMeasuredSourceEnsemble` and returns the ensemble on the result. Example: `examples/caustic-fit.headless.json`.

### `measured-envelope-propagation`

JSON shape: `{ "kind": "measured-envelope-propagation", "input": { beam, components, zStepMm?, ensemble } }`. Propagates a stored ensemble through the beamline with 68/95 % radius bands (conditional on no clipping). Example: `examples/measured-envelope-propagation.headless.json` (reference campaign, `uncertaintyStatus: "complete"`). Project example with archived ensemble: `examples/measured-source.modeforge.json`.

## Aperture Planes and Ensemble Bands
Per-surface margins use m_model = r_ap / max(w_x, w_y); m_lower stays diagnostic only (O-8.1: r_ap = 1.3 w → `risk`, m_lower ≈ 0.919). Inside media, radii use the local refractive index (O-8.2: slab n = 1.5, t = 20 mm → 0.050000 mm behind entry, 0.103232 mm before exit). Ensemble propagation suppresses downstream bands when clipping risk exceeds 5 % or survivors drop below 512 (O-8.3: 3 % clipped → `conditional-no-clipping`, 10 % → `clipping-unmodeled`).

## Workbench Tab and Worker (stage 1C)

The **Caustic** tab (`apps/web/src/views/caustic.ts`, (mode badge „CAUSTIC · MEASURED“)) loads campaign files, runs preflight (OME z mapping, radiometry review), observes frames in `apps/web/src/caustic-worker.ts`, fits the campaign, renders the fit SVG with bands, hands off a ready ensemble to the Beamline measured-source slot, and exports/imports reproducible bundles. Abort mid-observe clears partial state and allows a clean restart. User-facing guide: `docs/guide/caustic.md`.

E2E coverage (Chromium): `tests/e2e/caustic.spec.ts` with a deterministic 12×3 multipage TIFF fixture (256², generated in `tests/e2e/fixtures/generate-fixtures.mjs`, not committed as binary).

## Fail-fast blocked frames

When a frame is already `blocked` before null-model work (saturation/clipping/edge-touch, nonlinear radiometry without linearization, missing calibration, invalid covariance), `buildCausticFrameObservation` skips the frame null model, ROI-union null, and stability sweep; `noise.available` is false with reason `skipped-blocked`. Plane reasons are unchanged; wall time for a blocked 1024² saturated frame drops from ~235 ms to ~96–137 ms (target < 100 ms, machine-dependent).

## Performance envelope O-9.2

Synthetic campaign: 30 z planes × 3 repeats × 2048² uint16 frames, observation-only loop. Node reference script: `scripts/measure-caustic-o92.mjs`. Budget: wall clock < 300 s, heap ≤ 400 MiB. Measured on the development machine with the Node script: 281.7 s (heap delta 209 MiB), 311.2 s (heap delta 110 MiB, RSS 315 MiB) and 300.4 s (heap delta 110 MiB, RSS 317 MiB) in three quiet runs; the Chromium worker path measured 300.4 s. Two of the three Node runs and the Chromium run exceed the 300 s wall-clock budget by 0.1–3.7 %, so the budget is not held on this machine; the heap budget (≤ 400 MiB) is held with margin. The budget stays a reference-machine target and is not raised; a run under parallel load (439.7 s) is not a valid reading. The script calls the observation function through the headless API without TIFF decoding or worker transfer, so it measures the analysis cost, not the full browser path. Optimising the Gaussian observation path is later work.

## Limits and Non-Goals

- The legacy CSV caustic tab and the single-image Analyzer remain separate entry points; caustic ROI moments are parallel physics, not a replacement headline width.
- Outer-halo sensitivity and full 30×3 performance envelopes remain honestly bounded; see the caustic reference cases in `agents/verification/caustic_cases.json` (documented in `agents/verification/caustic_cases.md`) for the pinned oracle set.
- Beamline aperture-band overlay from `measured-envelope-propagation` requires a stored ensemble on the project; the tab handoff sets the measured moment source, not automatic envelope propagation on every surface without an explicit propagate job.
- The coupling gate is calibrated for the intrinsic product only.

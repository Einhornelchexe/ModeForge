# ModeForge Headless API v1

**Status:** active through the v2.2.0 release (headless contract since S07; Pack 1 jobs `caustic-fit` and `measured-envelope-propagation` added).
**Datum:** 2026-09-05.

## Boundary

The headless API is the stable computation surface that the web UI calls. It must not import React, DOM globals, browser-only state, or UI components.

## Public Entry Points

- `projectToBeamlineInput(project)` converts `ModeForgeProject` to `BeamlineInput`.
- `runModeForgeProject(project)` returns `HeadlessRunResult`.
- `runModeForgeProjectJson(json)` parses, validates, runs, and returns `ValidationResult<HeadlessRunResult>`.
- `runHeadlessJob(input)` runs versioned headless jobs for beamline, optimizer, import, measured-beam, and field slices.
- `runHeadlessJobJson(json)` parses a headless job and returns `ValidationResult<HeadlessJobResult>`.

## Result Contract

`HeadlessRunResult` contains:

- `version`: currently `"0.1"`.
- `beamline`: a `BeamlineResult` produced by `packages/optics`.
- `warnings`: global warnings copied from `beamline.warnings`.

`HeadlessJobResult` is a discriminated result union; every variant carries the same envelope `{ version: "0.1", kind, result, warnings }`:

- `modeforge-project`
- `two-lens-optimizer`
- `zmx-import`
- `agf-import`
- `measured-beam-fit`
- `field-fresnel`
- `field-beamline`
- `image-analysis`
- `caustic-fit`
- `measured-envelope-propagation`

Field jobs accept `method: "fresnel" | "angular-spectrum"` and return power, moment radii, and typed warnings. The `field-beamline` job propagates the scalar field through the current project beamline (`probesZmm` evaluation planes) instead of the standalone `field-fresnel` playground.

The `image-analysis` job accepts `{ pixels, width, height, dtype, calib?, config? }` — raw decoded pixels only, no encoded file bytes cross the API boundary — and returns the browser-local beam-profile analysis result (background, ROI, stage-separated moments, fits, metrics) plus typed warnings.

The `caustic-fit` job accepts `{ kind: "caustic-fit", input: CausticCampaignInput, ensembleDraws?: number }` and returns the gated campaign fit (per-axis waist parameters, fit status, optional uncertainty ensemble). Example: `examples/caustic-fit.headless.json`.

The `measured-envelope-propagation` job accepts `{ kind: "measured-envelope-propagation", input: { beam, components, zStepMm?, ensemble } }` and propagates a stored measured-source ensemble through the beamline with 68/95 % radius bands (conditional on no clipping). Example: `examples/measured-envelope-propagation.headless.json`.

## CLI Contract

`scripts/run-headless.mjs <project.modeforge.json|job.headless.json> [output.json]` prints or writes a JSON `ValidationResult`.

Input dispatch:

- `.modeforge.json` or any JSON without `kind`: `runModeForgeProjectJson`.
- JSON with `kind`: `runHeadlessJobJson`.

Exit codes:

- `0`: project parsed and ran successfully.
- `1`: validation or simulation returned an error result.
- `2`: command usage error.

## Fixture Contract

`scripts/verify-headless.mjs` runs all `examples/*.modeforge.json` and `examples/*.headless.json`, then compares stable result summaries against `examples/expected-headless-summary.json`.

## UI Rule

The future UI may render `HeadlessRunResult` and `HeadlessJobResult`, but must not recompute physical quantities already present in the result.

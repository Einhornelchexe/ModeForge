# ModeForge Headless Examples

These JSON files are S07 headless fixtures. They are not UI data and do not require `apps/web`.

Run one example:

```powershell
node scripts/run-headless.mjs examples/basic-gaussian.modeforge.json
```

Job fixtures (`*.headless.json`) cover every headless job kind, including the browser-local image analyzer (`image-analysis`) and Pack 1 caustic jobs: `caustic-fit.headless.json` runs the gated campaign fit; `measured-envelope-propagation.headless.json` propagates a stored measured-source ensemble with radius bands.

Verify all examples:

```powershell
npm.cmd run verify:headless
```

The verifier compares stable result summaries against `examples/expected-headless-summary.json`.

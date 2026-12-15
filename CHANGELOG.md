# Changelog

Versions are listed newest first.

## Unreleased

### Changed

- The website moved to https://modeforge.de/. Canonical and language links, Open Graph data, the sitemap and robots.txt now use the new address.
- The social preview image shows the new address.
- Added citation metadata for GitHub (CITATION.cff) and Zenodo (.zenodo.json).
- The bundled fonts now ship with their license texts (SIL Open Font License 1.1); LICENSING.md lists third-party components.

## 2.2.0 — unreleased

### New

- Added a guided Caustic workflow for multi-plane TIFF campaigns, including OME z mapping, batch preflight, grouped planes, frame previews, ROI selection and stability checks.
- Added repeat-aware caustic fitting with uncertainty estimates, ensemble propagation through the beamline, and aperture margins using the local refractive index at each plane.
- Added back-calculation of a source through a measurement train when an optic is later removed, with supporting evidence and uncertainty.
- Added reproducible measurement bundle export and import, including campaign context and observations.
- Added a camera and capture card for image, sensor and laboratory-axis declarations, plus a report of repeat observations.
- Added a reproducible campaign demo generator.
- Added pre-rendered English and German start pages and guides, language-linked sitemap entries and a not-found page. The start page now presents caustic campaigns, and the start page and guide fit phone screens.
- The web build now fails unless every indexable page carries its text, one title and description, canonical and language links, and resolvable internal links, and unless robots.txt and the sitemap match the pages.

### Changed

- Caustic calculations now use a deterministic math kernel with certified square root, checked against an independent MPFR oracle; results match in Node and Chromium. The calculation version is 5.
- Campaign planes now use a canonical order and deterministic seeding; background method selection defaults to automatic, and number formatting is consistent.
- The coupling check now uses an exact plane sign-flip test instead of random draws.
- Campaign records now carry axis declarations, repeat reports and archive settings through export and import.
- Status and reason messages are presented in plain language, including in German.

### Fixed

- Worker results can no longer overwrite newer campaign state; progress and abort belong to the active run, and a failed import rolls back only that import.
- Observation and null-model analysis now share the same background refit routine, and the caustic noise scale includes the analyzer's plane-deflation correction.
- The ring check refits background in every null realisation, on exactly the finite reference pixels the observation used; the near ring is judged by its effect on width against a clean-profile null, so a very bright clean beam is no longer flagged; low far-ring sensitivity is reported as “ring sensitivity low.” Unavailable ring statistics are stored as null.
- Conservative bounds for unknown cross moments are used, and declared image-axis mapping now reaches the model gate.
- An unresolvable resolution is reported as an error; an empty tested confidence set no longer produces a jitter bound.
- The back-calculated source is stored with its evidence and recomputed rather than accepted from saved stamps.
- Reason codes previously exposed without explanation now have readable text.

### Known limits

- The coupling check judges only the intrinsic product. Results for delivered products that include jitter remain “undetermined” until that path is calibrated.
- Results are approximations and are not a laser-safety assessment.

### Licence

- `packages/caustic` is now **AGPL-3.0-or-later**, with a commercial licence available, like `packages/image`. Everything else remains MIT; see [LICENSING.md](LICENSING.md).

# Licensing map

ModeForge uses two licenses, deliberately:

| Part | License | Why |
|---|---|---|
| Everything except `packages/image` and `packages/caustic` — the web app, `packages/core`, the beamline/field/optimizer engines, the ZMX/AGF importers, docs, examples, tests outside the analyzer and the caustic physics | **[MIT](./LICENSE)** | Solid, reusable optics tooling. Take it, keep the copyright notice. |
| `packages/image` — the single-frame beam-profile analyzer (decode, background statistics, release-gated second-moment pipeline, self-calibrating gates) | **[AGPL-3.0-or-later](./packages/image/LICENSE)**, commercial licenses available ([details](./packages/image/COMMERCIAL-LICENSE.md)) | The analyzer embodies the project's original measurement method. AGPL keeps every public derivative open; commercial terms exist for closed integration. |
| `packages/caustic` — the caustic campaign physics (plane groups, fit, measured ensemble) and the back-calculation through a measurement train (evidence, coupling gate, recovered source) | **[AGPL-3.0-or-later](./packages/caustic/LICENSE)**, commercial licenses available ([details](./packages/caustic/COMMERCIAL-LICENSE.md)) | Same reasoning and same terms as the analyzer: the measurement method stays open for public derivatives, closed integration needs a commercial license. |

Practical consequences:

- Using only the MIT parts (for example the lens/beamline engine) puts you under plain MIT.
- Building or hosting anything that includes `packages/image` or `packages/caustic` puts
  that work under the AGPL — including the network-use clause — unless you obtain a
  commercial license.
- The ModeForge web application published by the author includes the analyzer and the
  caustic physics; the author is the licensor, so the published site itself is simply the
  reference deployment.

Every file's governing license is the `LICENSE` file of the nearest enclosing directory
listed above. Contributions are accepted under the license of the part they touch.

- `packages/caustic` — AGPL-3.0-or-later, commercial licenses available — caustic and ensemble physics and the back-calculation through a measurement train
- `packages/api` — aggregation layer: its source is MIT; every build that includes `packages/image` or `packages/caustic` is subject to the AGPL

## Third-party components

These keep their own licenses:

- `apps/web/public/fonts/`: IBM Plex Mono (© 2017 IBM Corp.) and Space Grotesk (© 2020 The Space Grotesk Project Authors), SIL Open Font License 1.1. The license texts sit next to the font files.
- `packages/core/src/deterministic-math/` and `tests/fixtures/deterministic-math/fdlibm/`: derived from fdlibm 5.3 (© 1993, 2004 Sun Microsystems, Inc.) under Sun's permissive notice, which is kept in the files and reproduced in `packages/core/src/deterministic-math/SOURCES.md`.

© 2026 Patrick Feix (Rho-Labs)

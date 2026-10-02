// Pack-1-Plan v6 §9.2 / v6.9 I-42 (1C-D fix): buildCausticFitPlot must never
// throw for an axis whose fit parameters are not finite (a blocked or
// badly-conditioned axis carries w0Mm/z0Mm/m2 = NaN by construction,
// packages/caustic/src/fit.ts blockedAxisFit) - it must fall back to
// points-only. Before this fix the same inputs reached
// packages/optics/src/gaussian.ts through gaussianRadiusAtZ and threw
// "waistRadiusMm must be finite", tearing down the whole caustic tab render
// (apps/web/src/main.ts fitCausticCampaignFromUi, reported as the UI staying
// on "Working (fit)").
import assert from "node:assert/strict";
import test from "node:test";
import { gaussianRadiusAtZ, type CausticCampaignFit, type CausticPlaneGroup, type MeasuredSourceEnsemble } from "../../packages/api/src/index.ts";
import { buildCausticFitPlot, CAUSTIC_PLOT_Z_SAMPLES, decodeAxisDraws, drawQuantile, resetCausticFitPlotMemo } from "../../apps/web/src/views/caustic.ts";

function group(groupId: string, zMm: number, valueMm2: number): CausticPlaneGroup {
  return {
    groupId,
    zMm,
    s: {
      x: { valueMm2, varianceMm4: 1e-8, varianceSource: "repeat-bootstrap", sSource: "intrinsic" },
      y: { valueMm2, varianceMm4: 1e-8, varianceSource: "repeat-bootstrap", sSource: "intrinsic" },
    },
  } as unknown as CausticPlaneGroup;
}

// A flat s(z) (every group carries the same valueMm2) is exactly the fixture
// bug this fix responds to (Plan v6 I-42): the quadratic fit degenerates
// (a <= 0) and packages/caustic/src/fit.ts returns blockedAxisFit's
// NaN w0Mm/z0Mm/zRMm/m2 with fitStatus "blocked".
const FLAT_GROUPS: CausticPlaneGroup[] = [
  group("g0", -10, 0.02),
  group("g1", -5, 0.02),
  group("g2", 0, 0.02),
  group("g3", 5, 0.02),
  group("g4", 10, 0.02),
];

const BLOCKED_FIT = {
  x: {
    axis: "x",
    fitStatus: "blocked",
    w0Mm: Number.NaN,
    z0Mm: Number.NaN,
    m2: Number.NaN,
    zRMm: Number.NaN,
    reasons: ["physical-a-nonpositive"],
  },
  y: {
    axis: "y",
    fitStatus: "blocked",
    w0Mm: Number.NaN,
    z0Mm: Number.NaN,
    m2: Number.NaN,
    zRMm: Number.NaN,
    reasons: ["physical-a-nonpositive"],
  },
  includedGroupIds: FLAT_GROUPS.map((g) => g.groupId),
  wavelengthUm: 1.064,
} as unknown as CausticCampaignFit;

test("I-42: buildCausticFitPlot never throws for a blocked axis and draws points only, no curve/bands", () => {
  assert.doesNotThrow(() => buildCausticFitPlot(FLAT_GROUPS, BLOCKED_FIT, null, "x"));
  const plot = buildCausticFitPlot(FLAT_GROUPS, BLOCKED_FIT, null, "x");
  assert.equal(plot.points.length, FLAT_GROUPS.length);
  assert.equal(plot.curve.length, 0);
  assert.equal(plot.bands.length, 0);
  // The measured points themselves are still drawn: d4SigmaMm derives from the
  // raw group moment, independent of the fit.
  for (const point of plot.points) {
    assert.ok(Number.isFinite(point.d4SigmaMm));
    assert.ok(Number.isFinite(point.errorMm));
  }
});

test("I-42: buildCausticFitPlot also skips the curve for a non-finite w0Mm even when fitStatus is not literally 'blocked'", () => {
  // Defense in depth (brief 1C-D task 2): the guard checks the parameters
  // themselves, not only the status label, in case a future fit contract
  // ever reports a non-blocked status alongside a non-finite parameter.
  const reviewButNonFinite = {
    x: { axis: "x", fitStatus: "review", w0Mm: Number.NaN, z0Mm: 0, m2: 1.3, zRMm: 5, reasons: [] },
    y: { axis: "y", fitStatus: "review", w0Mm: Number.NaN, z0Mm: 0, m2: 1.3, zRMm: 5, reasons: [] },
    includedGroupIds: FLAT_GROUPS.map((g) => g.groupId),
    wavelengthUm: 1.064,
  } as unknown as CausticCampaignFit;
  assert.doesNotThrow(() => buildCausticFitPlot(FLAT_GROUPS, reviewButNonFinite, null, "x"));
  const plot = buildCausticFitPlot(FLAT_GROUPS, reviewButNonFinite, null, "x");
  assert.equal(plot.curve.length, 0);
  assert.equal(plot.bands.length, 0);
});

test("I-42: buildCausticFitPlot draws the nominal curve for a plottable (finite, non-blocked) axis", () => {
  const readyFit = {
    x: { axis: "x", fitStatus: "review", w0Mm: 0.0552, z0Mm: 0, m2: 1.5, zRMm: 6, reasons: ["plane-status-review"] },
    y: { axis: "y", fitStatus: "review", w0Mm: 0.0552, z0Mm: 0, m2: 1.5, zRMm: 6, reasons: ["plane-status-review"] },
    includedGroupIds: FLAT_GROUPS.map((g) => g.groupId),
    wavelengthUm: 1.064,
  } as unknown as CausticCampaignFit;
  const plot = buildCausticFitPlot(FLAT_GROUPS, readyFit, null, "x");
  assert.equal(plot.points.length, FLAT_GROUPS.length);
  // 121 samples, i = 0..120 (apps/web/src/views/caustic.ts buildCausticFitPlot).
  assert.equal(plot.curve.length, 121);
  for (const sample of plot.curve) assert.ok(Number.isFinite(sample.d4SigmaMm));
});

// ── F-11: 68/95 % bands from the ensemble draws ────────────────────────
//
// Before this fix the bands were the w0 interval multiplied by the NOMINAL
// shape factor w(z)/w0. That assumes w0, z0 and M² are perfectly correlated
// and carries no z0/M² uncertainty at all, so the band was systematically too
// narrow in the far field. The bands are now quantiles of w(z) over the stored
// draws, with the same quantile convention the envelope propagation uses
// (packages/caustic/src/envelope.ts quantileAt).

const WAVELENGTH_UM = 1.064;

function f64Column(values: readonly number[]): string {
  const bytes = new Uint8Array(values.length * 8);
  const view = new DataView(bytes.buffer);
  values.forEach((value, index) => view.setFloat64(index * 8, value, true));
  return Buffer.from(bytes).toString("base64");
}

function flagColumn(values: readonly number[]): string {
  return Buffer.from(Uint8Array.from(values)).toString("base64");
}

type Draw = { w0: number; z0: number; m2: number; boundary?: boolean };

/**
 * A minimal but REAL MeasuredSourceEnsemble: the tuple columns are the exact
 * f64le/base64 encoding decodeEnsembleTuples reads (§7.2), so the test drives
 * the production decoder instead of a stand-in. `intervals` carries the
 * marginal w0 interval the OLD band formula used, which lets the far-field
 * test below compare the two directly.
 */
function ensembleOf(draws: readonly Draw[]): MeasuredSourceEnsemble {
  const w0 = draws.map((draw) => draw.w0);
  const z0 = draws.map((draw) => draw.z0);
  const m2 = draws.map((draw) => draw.m2);
  const interval = (values: readonly number[]) => ({
    q16: Math.min(...values),
    q84: Math.max(...values),
    q025: Math.min(...values),
    q975: Math.max(...values),
    oneSided: false,
    rankError: 0,
  });
  return {
    schemaVersion: "1",
    nDraws: draws.length,
    validCount: draws.length,
    boundaryCountX: draws.filter((draw) => draw.boundary).length,
    boundaryCountY: 0,
    invalidCount: 0,
    tuples: {
      encoding: "f64le-base64",
      count: draws.length,
      w0xMm: f64Column(w0),
      w0yMm: f64Column(w0),
      z0xMm: f64Column(z0),
      z0yMm: f64Column(z0),
      m2x: f64Column(m2),
      m2y: f64Column(m2),
      flags: flagColumn(draws.map((draw) => (draw.boundary ? 1 : 0))),
    },
    intervals: {
      w0x: interval(w0),
      w0y: interval(w0),
      z0x: interval(z0),
      z0y: interval(z0),
      m2x: interval(m2),
      m2y: interval(m2),
    },
    uncertaintyStatus: "complete",
    reasons: [],
    sources: { quantified: ["repeat-bootstrap"], unquantified: [] },
    prng: { name: "mulberry32-v1", seed: 1 },
    // A distinct identity per draw set, exactly as the real digest is: the band
    // memo keys on it, so two different ensembles must never share one.
    digest: `d-${JSON.stringify(draws)}`,
  };
}

const SPAN_GROUPS: CausticPlaneGroup[] = [
  group("g0", -40, 0.02),
  group("g1", -12, 0.005),
  group("g2", 0, 0.0025),
  group("g3", 12, 0.005),
  group("g4", 40, 0.02),
];

function readyFit(w0Mm: number, m2: number): CausticCampaignFit {
  const axis = { axis: "x", fitStatus: "ready", w0Mm, z0Mm: 0, m2, zRMm: 7.38, reasons: [] };
  return {
    x: axis,
    y: { ...axis, axis: "y" },
    includedGroupIds: SPAN_GROUPS.map((entry) => entry.groupId),
    wavelengthUm: WAVELENGTH_UM,
    // The band memo keys on the fit fingerprint too, so a fit with other
    // parameters must carry another identity.
    fingerprint: `fp-${w0Mm}-${m2}`,
  } as unknown as CausticCampaignFit;
}

test("F-11: with exactly two draws every band limit is the extreme of the two w(z) values", () => {
  const draws: Draw[] = [
    { w0: 0.05, z0: 0, m2: 1 },
    { w0: 0.06, z0: 0, m2: 1 },
  ];
  const plot = buildCausticFitPlot(SPAN_GROUPS, readyFit(0.055, 1), ensembleOf(draws), "x");
  assert.equal(plot.curve.length, CAUSTIC_PLOT_Z_SAMPLES + 1);
  assert.equal(plot.bands.length, CAUSTIC_PLOT_Z_SAMPLES + 1);
  for (const band of plot.bands) {
    const radii = draws.map((draw) => gaussianRadiusAtZ(band.zMm - draw.z0, draw.w0, WAVELENGTH_UM, draw.m2));
    const lo = 2 * Math.min(...radii);
    const hi = 2 * Math.max(...radii);
    // ceil(0.025 * 2) = 1 and ceil(0.975 * 2) = 2, so both the 68 % and the
    // 95 % band collapse onto the two draws themselves.
    assert.equal(band.innerLo, lo);
    assert.equal(band.outerLo, lo);
    assert.equal(band.innerHi, hi);
    assert.equal(band.outerHi, hi);
  }
});

test("F-11: an M²-only spread makes the far-field band wider than the w0 scaling ever could", () => {
  // Identical w0 in every draw: the marginal w0 interval has ZERO width, so
  // the old formula (w0 interval times the nominal shape factor) produced a
  // band of width 0 at every z. The M² spread is invisible to it and dominates
  // the far field.
  const draws: Draw[] = [
    { w0: 0.05, z0: 0, m2: 1 },
    { w0: 0.05, z0: 0, m2: 2, boundary: true },
  ];
  const ensemble = ensembleOf(draws);
  assert.equal(ensemble.intervals.w0x.q975 - ensemble.intervals.w0x.q025, 0, "the w0 interval must be degenerate for this oracle");
  const plot = buildCausticFitPlot(SPAN_GROUPS, readyFit(0.05, 1.5), ensemble, "x");
  const waistBand = plot.bands.reduce((best, band) => (Math.abs(band.zMm) < Math.abs(best.zMm) ? band : best));
  const farBand = plot.bands.reduce((best, band) => (Math.abs(band.zMm) > Math.abs(best.zMm) ? band : best));
  assert.ok(Math.abs(waistBand.zMm) < 1, `expected a near-waist sample, got z = ${waistBand.zMm}`);
  assert.ok(Math.abs(farBand.zMm) > 30, `expected a far-field sample, got z = ${farBand.zMm}`);
  // At the waist both draws share w0, so the band is (numerically) closed.
  assert.ok(waistBand.outerHi - waistBand.outerLo < 1e-9, `waist band width ${waistBand.outerHi - waistBand.outerLo}`);
  // In the far field it is open — the old scaling would still report 0.
  const farWidth = farBand.outerHi - farBand.outerLo;
  assert.ok(farWidth > 0.05, `far-field band width ${farWidth} mm must exceed the degenerate w0 scaling`);
  // The boundary-truncated draw (M² canonicalized at 1) is a VALID draw and
  // takes part in the band: the two draws bracket it exactly.
  const radii = draws.map((draw) => 2 * gaussianRadiusAtZ(farBand.zMm - draw.z0, draw.w0, WAVELENGTH_UM, draw.m2));
  assert.equal(farBand.outerLo, Math.min(...radii));
  assert.equal(farBand.outerHi, Math.max(...radii));
});

test("F-11: drawQuantile follows the envelope rank convention and decodeAxisDraws reads both axes", () => {
  const sorted = Float64Array.from([1, 2, 3, 4]);
  assert.equal(drawQuantile(sorted, 4, 0.025), 1);
  assert.equal(drawQuantile(sorted, 4, 0.16), 1);
  assert.equal(drawQuantile(sorted, 4, 0.84), 4);
  assert.equal(drawQuantile(sorted, 4, 0.975), 4);
  assert.ok(Number.isNaN(drawQuantile(sorted, 0, 0.5)));
  const draws = decodeAxisDraws(ensembleOf([{ w0: 0.05, z0: 1, m2: 1.2 }]), "y");
  assert.ok(draws !== null);
  assert.equal(draws?.count, 1);
  assert.equal(draws?.w0Mm[0], 0.05);
  assert.equal(draws?.z0Mm[0], 1);
  assert.equal(draws?.m2[0], 1.2);
  // A structurally broken ensemble never tears down the render.
  assert.equal(decodeAxisDraws({ tuples: { count: 2, flags: "AA==" } } as unknown as MeasuredSourceEnsemble, "x"), null);
});

// ── F-05: the plottability guard covers every rayleighRangeMm assertion ──

test("F-05: m2 = 0, m2 < 0 and a zero wavelength never reach gaussianRadiusAtZ", () => {
  for (const [label, fit] of [
    ["m2 = 0", readyFit(0.05, 0)],
    ["m2 < 0", readyFit(0.05, -5)],
  ] as const) {
    assert.doesNotThrow(() => buildCausticFitPlot(SPAN_GROUPS, fit, null, "x"), label);
    const plot = buildCausticFitPlot(SPAN_GROUPS, fit, null, "x");
    assert.equal(plot.curve.length, 0, label);
    assert.equal(plot.bands.length, 0, label);
    assert.equal(plot.points.length, SPAN_GROUPS.length, label);
  }
  const zeroLambda = { ...readyFit(0.05, 1.3), wavelengthUm: 0 } as unknown as CausticCampaignFit;
  assert.doesNotThrow(() => buildCausticFitPlot(SPAN_GROUPS, zeroLambda, ensembleOf([{ w0: 0.05, z0: 0, m2: 1 }]), "x"));
  assert.equal(buildCausticFitPlot(SPAN_GROUPS, zeroLambda, null, "x").curve.length, 0);
});

// ── Band memo (1C-E follow-up to the ~45 ms per render) ────────────────

test("F-11 memo: the same digest/fingerprint/axis/window returns the identical band array, a new digest recomputes", () => {
  resetCausticFitPlotMemo();
  const draws: Draw[] = [
    { w0: 0.05, z0: 0, m2: 1 },
    { w0: 0.06, z0: 0, m2: 1.2 },
  ];
  const ensemble = ensembleOf(draws);
  const fit = readyFit(0.055, 1.1);
  const first = buildCausticFitPlot(SPAN_GROUPS, fit, ensemble, "x");
  const second = buildCausticFitPlot(SPAN_GROUPS, fit, ensemble, "x");
  // Identity, not just deep equality: the second call did no work at all.
  assert.equal(second.bands, first.bands);
  // The curve is cheap and is always rebuilt, so it is a fresh array.
  assert.notEqual(second.curve, first.curve);
  // One entry per axis: the y axis has its own bands and does not evict x.
  const yPlot = buildCausticFitPlot(SPAN_GROUPS, fit, ensemble, "y");
  assert.notEqual(yPlot.bands, first.bands);
  assert.equal(buildCausticFitPlot(SPAN_GROUPS, fit, ensemble, "x").bands, first.bands);

  // A new ensemble (different digest) recomputes, and the numbers follow the
  // new draws — a stale hit would keep the old band.
  const wider = ensembleOf([
    { w0: 0.04, z0: 0, m2: 1 },
    { w0: 0.09, z0: 0, m2: 3 },
  ]);
  const recomputed = buildCausticFitPlot(SPAN_GROUPS, fit, wider, "x");
  assert.notEqual(recomputed.bands, first.bands);
  const far = recomputed.bands.reduce((best, band) => (Math.abs(band.zMm) > Math.abs(best.zMm) ? band : best));
  const farBefore = first.bands.reduce((best, band) => (Math.abs(band.zMm) > Math.abs(best.zMm) ? band : best));
  assert.ok(far.outerHi - far.outerLo > farBefore.outerHi - farBefore.outerLo);

  // A new fit on the same ensemble also recomputes.
  assert.notEqual(buildCausticFitPlot(SPAN_GROUPS, readyFit(0.07, 1.1), wider, "x").bands, recomputed.bands);
  resetCausticFitPlotMemo();
});

test("F-11 memo: a fit or ensemble without a stable identity is never cached", () => {
  resetCausticFitPlotMemo();
  const noDigest = { ...ensembleOf([{ w0: 0.05, z0: 0, m2: 1 }]), digest: "" } as unknown as MeasuredSourceEnsemble;
  const fit = readyFit(0.05, 1.2);
  const a = buildCausticFitPlot(SPAN_GROUPS, fit, noDigest, "x");
  const b = buildCausticFitPlot(SPAN_GROUPS, fit, noDigest, "x");
  assert.notEqual(b.bands, a.bands);
  assert.deepEqual(b.bands, a.bands);
  const noFingerprint = { ...readyFit(0.05, 1.2), fingerprint: undefined } as unknown as CausticCampaignFit;
  const ensemble = ensembleOf([{ w0: 0.05, z0: 0, m2: 1 }]);
  const c = buildCausticFitPlot(SPAN_GROUPS, noFingerprint, ensemble, "x");
  assert.notEqual(buildCausticFitPlot(SPAN_GROUPS, noFingerprint, ensemble, "x").bands, c.bands);
  resetCausticFitPlotMemo();
});

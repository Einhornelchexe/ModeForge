import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  CAUSTIC_FRAME_RENDER_CACHE_BYTES,
  causticFrameRenderCache,
  createCausticFrameRenderCache,
} from "../../apps/web/src/caustic-frame-cache.ts";
import {
  causticFrameOverlay,
  causticFrameOverlayGeometry,
  causticFrameOverlayWithBackgroundRects,
  labCentroidToPx,
} from "../../apps/web/src/caustic-frame-overlay.ts";
import { runCausticWorkerRequest, resetCausticWorkerSourceCache } from "../../apps/web/src/caustic-worker.ts";
import { strings } from "../../apps/web/src/i18n.ts";
import { finitePixelMax, imageDisplayView, stretchLimits } from "../../apps/web/src/image-preview.ts";
import { initialCausticTabState, invalidateCaustic, type CausticCampaignRow } from "../../apps/web/src/state.ts";
import { S } from "../../apps/web/src/store.ts";
import {
  adjacentViewerRowId,
  causticViewerFrameLabel,
  formatCausticBackgroundLine,
  formatCausticHgLabel,
  imageTabPatchFromCausticFrame,
  observedViewerOrder,
  renderCampaignTable,
  renderCausticFrameViewer,
  renderCausticTab,
  renderPlaneList,
} from "../../apps/web/src/views/caustic.ts";
import type { CausticFrameObservation } from "../../packages/api/src/index.ts";
import { deflateSync } from "node:zlib";

function tinyPng(): ArrayBuffer {
  const signature = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = new Uint8Array(13);
  const ihdrView = new DataView(ihdr.buffer);
  ihdrView.setUint32(0, 2, false);
  ihdrView.setUint32(4, 2, false);
  ihdr[8] = 8;
  ihdr[9] = 0;
  const idat = deflateSync(Uint8Array.from([0, 10, 20, 0, 30, 40]));
  const chunk = (type: string, data: Uint8Array): Uint8Array => {
    const out = new Uint8Array(12 + data.length);
    new DataView(out.buffer).setUint32(0, data.length, false);
    for (let i = 0; i < 4; i += 1) out[4 + i] = type.charCodeAt(i);
    out.set(data, 8);
    return out;
  };
  const parts = [signature, chunk("IHDR", ihdr), chunk("IDAT", idat), chunk("IEND", new Uint8Array(0))];
  const total = parts.reduce((n, part) => n + part.length, 0);
  const png = new Uint8Array(total);
  let at = 0;
  for (const part of parts) {
    png.set(part, at);
    at += part.length;
  }
  const buffer = new ArrayBuffer(png.byteLength);
  new Uint8Array(buffer).set(png);
  return buffer;
}

function rawPayload(bytes: number, kind: "raw" | "thumbnail" = "raw"): { kind: "raw" | "thumbnail"; pixels: Float32Array; width: number; height: number } {
  const pixels = new Float32Array(Math.ceil(bytes / 4));
  return { kind, pixels, width: pixels.length, height: 1 };
}

function grayPng(width: number, height: number, value: number): ArrayBuffer {
  const signature = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = new Uint8Array(13);
  const ihdrView = new DataView(ihdr.buffer);
  ihdrView.setUint32(0, width, false);
  ihdrView.setUint32(4, height, false);
  ihdr[8] = 8;
  ihdr[9] = 0;
  const raw = new Uint8Array(height * (1 + width));
  for (let y = 0; y < height; y += 1) {
    const row = y * (1 + width);
    raw[row] = 0;
    raw.fill(value, row + 1, row + 1 + width);
  }
  const idat = deflateSync(raw);
  const chunk = (type: string, data: Uint8Array): Uint8Array => {
    const out = new Uint8Array(12 + data.length);
    new DataView(out.buffer).setUint32(0, data.length, false);
    for (let i = 0; i < 4; i += 1) out[4 + i] = type.charCodeAt(i);
    out.set(data, 8);
    return out;
  };
  const parts = [signature, chunk("IHDR", ihdr), chunk("IDAT", idat), chunk("IEND", new Uint8Array(0))];
  const total = parts.reduce((n, part) => n + part.length, 0);
  const png = new Uint8Array(total);
  let at = 0;
  for (const part of parts) {
    png.set(part, at);
    at += part.length;
  }
  const buffer = new ArrayBuffer(png.byteLength);
  new Uint8Array(buffer).set(png);
  return buffer;
}

function dualPayload(
  tag: number,
  bytes = 20,
): {
  kind: "raw";
  pixels: Float32Array;
  width: number;
  height: number;
  corrected: Float32Array;
  background: {
    method: string;
    requestedMethod: string;
    levelCounts: number;
    sigmaCounts: number;
    degraded: boolean;
    referenceRects: [];
  };
} {
  const pixels = new Float32Array(Math.ceil(bytes / 4));
  const corrected = new Float32Array(pixels.length);
  pixels[0] = tag;
  corrected[0] = tag + 0.5;
  return {
    kind: "raw",
    pixels,
    width: pixels.length,
    height: 1,
    corrected,
    background: {
      method: "robust-plane",
      requestedMethod: "auto",
      levelCounts: 120.3,
      sigmaCounts: 6.1,
      degraded: false,
      referenceRects: [],
    },
  };
}

const IDENTITY_MAPPING = {
  swapXY: false,
  flipX: false,
  flipY: false,
  offsetXmm: 0,
  offsetYmm: 0,
  confirmed: true,
};

function overlayObservation(overrides: Partial<CausticFrameObservation> = {}): CausticFrameObservation {
  const pitch = 3.45;
  return {
    schemaVersion: "1",
    frameId: "f0",
    zMm: 0,
    widthPx: 200,
    heightPx: 120,
    dtype: "float32",
    calibration: { pixelPitchUmX: pitch, pixelPitchUmY: pitch },
    mapping: { ...IDENTITY_MAPPING },
    radiometry: {
      status: "linear",
      channel: "gray",
      bitDepth: 16,
      iccPresent: false,
      cameraLutKnown: true,
      detectorLinearityConfirmed: true,
      flatFieldStatus: "verified-negligible",
      source: "user",
    },
    background: { method: "auto", degraded: false },
    roi: {
      rect: { x0: 4, y0: 5, width: 40, height: 30 },
      source: "user",
      coverageSigmaX: 4,
      coverageSigmaY: 4,
      clampedX: false,
      clampedY: false,
      unionComponentCount: 1,
    },
    lab: {
      frame: "beamline-xy",
      centroidXmm: 100 * 1e-3 * pitch,
      centroidYmm: 40 * 1e-3 * pitch,
      covXxMm2: 0,
      covYyMm2: 0,
      covXyMm2: 0,
    },
    widths: {
      wxMm: 0,
      wyMm: 0,
      sxMm2: 0,
      syMm2: 0,
      d4SigmaXmm: 40 * 1e-3 * pitch,
      d4SigmaYmm: 20 * 1e-3 * pitch,
    },
    signal: { sumCounts: 0, absSumCounts: 0, negativeFraction: 0, finiteFraction: 1 },
    noise: {
      sigmaBCounts: 1,
      scaleSource: "mad",
      available: true,
      mcRealizations: 8,
      decimationFactor: 1,
      centroidErrorCovMm2: [0, 0, 0],
      covBiasMm2: [0, 0, 0],
      widthScatterPercentX: 0,
      widthScatterPercentY: 0,
      sVarianceMm4X: 0,
      sVarianceMm4Y: 0,
      seed: 1,
      prng: "mulberry32-v1",
    },
    sweep: {
      status: "usable",
      reasons: [],
      hadUnclampedExpansion: false,
      convergenceX: [],
      convergenceY: [],
      ringSignalCounts: 0,
      ringNullQ99Counts: 0,
      ringFarSignalCounts: 0,
      ringFarNullQ99Counts: 0,
      ringFarClamped: false,
      outerExcess: false,
      variants: [],
    },
    resolution: { sigmaPxX: 10, sigmaPxY: 5, sigmaMinorPx: 5 },
    truncation: { boundPercentX: 0, boundPercentY: 0 },
    diagnostics: {
      saturated: false,
      clipped: false,
      edgeTouch: false,
      nonFiniteFraction: 0,
      beamInBackgroundReference: false,
      hotPixelCount: 0,
      multiPeak: false,
    },
    planeStatus: "usable",
    planeReasons: [],
    fingerprint: "fp",
    warnings: [],
    ...overrides,
  } as CausticFrameObservation;
}

test("CAUSTIC_FRAME_RENDER_CACHE_BYTES is the named 64 MiB default", () => {
  assert.equal(CAUSTIC_FRAME_RENDER_CACHE_BYTES, 64 * 1024 * 1024);
});

test("frame render cache put/get keeps raw pixels and distinguishes thumbnail keys", () => {
  const cache = createCausticFrameRenderCache(1024);
  const raw = rawPayload(32, "raw");
  raw.pixels[0] = 7;
  const thumb = rawPayload(16, "thumbnail");
  thumb.pixels[0] = 3;
  cache.putFrameRender("src", 0, raw);
  cache.putFrameRender("src", 0, thumb);
  const gotRaw = cache.get("src", 0, "raw");
  const gotThumb = cache.get("src", 0, "thumbnail");
  assert.equal(gotRaw?.pixels[0], 7);
  assert.equal(gotThumb?.pixels[0], 3);
  assert.notEqual(gotRaw?.pixels, gotThumb?.pixels);
  assert.equal(cache.get("src", 1, "raw"), null);
});

test("frame render cache LRU evicts under budget except the entry just written", () => {
  const cache = createCausticFrameRenderCache(40);
  cache.putFrameRender("a", 0, rawPayload(32, "raw"));
  cache.putFrameRender("b", 0, rawPayload(32, "raw"));
  assert.equal(cache.get("a", 0, "raw"), null);
  assert.equal(cache.get("b", 0, "raw")?.width, 8);
  assert.equal(cache.size(), 1);
});

test("get() updates the LRU stamp so a touched entry outlives an untouched peer", () => {
  const cache = createCausticFrameRenderCache(48);
  cache.putFrameRender("a", 0, rawPayload(24, "raw"));
  cache.putFrameRender("b", 0, rawPayload(24, "raw"));
  cache.get("a", 0, "raw");
  cache.putFrameRender("c", 0, rawPayload(24, "raw"));
  assert.ok(cache.get("a", 0, "raw"));
  assert.equal(cache.get("b", 0, "raw"), null);
  assert.ok(cache.get("c", 0, "raw"));
});

test("pinned displayed raw is not evicted by prefetch thumbnails near the 64 MiB budget", () => {
  const budget = CAUSTIC_FRAME_RENDER_CACHE_BYTES;
  const cache = createCausticFrameRenderCache(budget);
  cache.putFrameRender("src", 0, rawPayload(budget, "raw"));
  cache.pin("src", 0, "raw");
  for (let i = 1; i <= 8; i += 1) {
    cache.putFrameRender("src", i, rawPayload(256 * 256 * 4, "thumbnail"));
  }
  assert.equal(cache.get("src", 0, "raw")?.pixels.byteLength, budget);
  assert.ok(cache.size() >= 1);
  cache.unpin();
  cache.putFrameRender("other", 0, rawPayload(budget, "raw"));
  assert.equal(cache.get("src", 0, "raw"), null);
});

test("a single frame render larger than the budget stays alone", () => {
  const cache = createCausticFrameRenderCache(16);
  cache.putFrameRender("huge", 0, rawPayload(64, "raw"));
  assert.equal(cache.size(), 1);
  assert.ok(cache.byteLength() > 16);
  assert.equal(cache.get("huge", 0, "raw")?.pixels.byteLength, 64);
});

test("frame render cache clear drops every entry", () => {
  const cache = createCausticFrameRenderCache(1024);
  cache.putFrameRender("src", 0, rawPayload(16, "raw"));
  cache.clear();
  assert.equal(cache.size(), 0);
  assert.equal(cache.get("src", 0, "raw"), null);
});

test("identity mapping places centroid (100, 40) px and D4 40/20; swapXY swaps diameters", () => {
  const observation = overlayObservation();
  const px = labCentroidToPx(observation.lab.centroidXmm, observation.lab.centroidYmm, observation.calibration, observation.mapping);
  assert.ok(px);
  assert.ok(Math.abs(px.x - 100) < 1e-9);
  assert.ok(Math.abs(px.y - 40) < 1e-9);
  const geometry = causticFrameOverlayGeometry(observation);
  assert.equal(geometry.ellipse?.majorPx, 40);
  assert.equal(geometry.ellipse?.minorPx, 20);
  assert.equal(geometry.ellipse?.thetaRad, 0);
  const swapped = overlayObservation({ mapping: { ...IDENTITY_MAPPING, swapXY: true } });
  const swappedGeom = causticFrameOverlayGeometry(swapped);
  assert.equal(swappedGeom.d4ImageXPx, 20);
  assert.equal(swappedGeom.d4ImageYPx, 40);
});

test("NaN widths drop the ellipse and centroid but keep the ROI; no fitEllipse or bgRects", () => {
  const observation = overlayObservation({
    lab: {
      frame: "beamline-xy",
      centroidXmm: Number.NaN,
      centroidYmm: Number.NaN,
      covXxMm2: Number.NaN,
      covYyMm2: Number.NaN,
      covXyMm2: Number.NaN,
    },
    resolution: { sigmaPxX: Number.NaN, sigmaPxY: Number.NaN, sigmaMinorPx: Number.NaN },
    widths: { wxMm: Number.NaN, wyMm: Number.NaN, sxMm2: Number.NaN, syMm2: Number.NaN, d4SigmaXmm: Number.NaN, d4SigmaYmm: Number.NaN },
  });
  const overlay = causticFrameOverlay(observation);
  assert.equal(overlay.ellipse, null);
  assert.equal(overlay.centroid, null);
  assert.equal(overlay.fitEllipse, null);
  assert.deepEqual(overlay.bgRects, []);
  assert.deepEqual(overlay.roi, observation.roi.rect);
});

test("caustic-frame-overlay does not import packages/image", () => {
  const source = readFileSync("apps/web/src/caustic-frame-overlay.ts", "utf8");
  assert.doesNotMatch(source, /from ["'][^"']*packages\/image/);
});

test("finitePixelMax is the raw maximum used as the shared viewer scale", () => {
  assert.equal(finitePixelMax(Float32Array.from([0, 120, 640, 20])), 640);
  assert.equal(finitePixelMax(Float32Array.from([Number.NaN, Number.NEGATIVE_INFINITY])), 1);
});

test("stretchLimits on a known series matches the 1–99.99 percent formula", () => {
  const samples = Float32Array.from({ length: 100 }, (_, i) => i);
  const { lo, hi } = stretchLimits(samples, 0.01, 0.9999);
  assert.equal(lo, 0);
  assert.equal(hi, 98);
  const empty = stretchLimits(new Float32Array(0), 0.01, 0.9999);
  assert.deepEqual(empty, { lo: 0, hi: 1 });
  const tight = stretchLimits(Float32Array.from([5, 5, 5]), 0.01, 0.9999);
  assert.equal(tight.lo, 5);
  assert.equal(tight.hi, 10);
});

test("imageDisplayView close-up pad is max(96, major*3) and skips when the pad fills the frame", () => {
  const overlay = {
    roi: null,
    suggestion: null,
    bgRects: [],
    activeBgRectIndex: null,
    centroid: { x: 50, y: 50 },
    ellipse: { cx: 50, cy: 50, majorPx: 20, minorPx: 10, thetaRad: 0, color: "#5CE1A0" },
    fitEllipse: null,
  };
  const closeup = imageDisplayView(400, 400, overlay, { previewView: "closeup" });
  assert.equal(closeup.width, 96);
  assert.equal(closeup.height, 96);
  const full = imageDisplayView(400, 400, overlay, { previewView: "full" });
  assert.equal(full.width, 400);
  const forced = imageDisplayView(400, 400, overlay, { previewView: "closeup", forceFull: true });
  assert.equal(forced.width, 400);
  const wide = imageDisplayView(
    200,
    200,
    { ...overlay, ellipse: { ...overlay.ellipse, majorPx: 80, minorPx: 80 } },
    { previewView: "closeup" },
  );
  assert.equal(wide.width, 200);
});

test("causticViewerFrameLabel never emits name:size:mtime and omits the file in single-file mode", () => {
  const T = strings("en");
  const row: CausticCampaignRow = {
    id: "stack.tif:123:456:0",
    sourceFileId: "stack.tif:123:456",
    fileName: "stack.tif",
    pageIndex: 7,
    zMm: "-18",
    groupId: "z:-18",
    included: true,
  };
  const label = causticViewerFrameLabel(row, T, "en", [row]);
  assert.match(label, /Page 8/);
  assert.match(label, /z \u221218\.00 mm/);
  assert.doesNotMatch(label, /:\d+:\d+/);
  assert.doesNotMatch(label, /stack\.tif/);
  const de = causticViewerFrameLabel(row, strings("de"), "de", [row, { ...row, id: "stack.tif:123:456:1", pageIndex: 8 }]);
  assert.match(de, /Seite 8/);
  assert.match(de, /Wiederholung 1\/2/);
});

test("observedViewerOrder skips rows without an observation; adjacentViewerRowId does not wrap", () => {
  const rows: CausticCampaignRow[] = [
    { id: "a", sourceFileId: "s", fileName: "a.tif", pageIndex: 0, zMm: "0", groupId: "g", included: true },
    { id: "b", sourceFileId: "s", fileName: "a.tif", pageIndex: 1, zMm: "1", groupId: "g", included: true },
    { id: "c", sourceFileId: "s", fileName: "a.tif", pageIndex: 2, zMm: "2", groupId: "g", included: false },
    { id: "d", sourceFileId: "s", fileName: "a.tif", pageIndex: 3, zMm: "3", groupId: "g", included: true },
  ];
  const observations = {
    a: overlayObservation({ frameId: "a" }),
    d: overlayObservation({ frameId: "d" }),
  };
  const order = observedViewerOrder(rows, observations);
  assert.deepEqual(order, ["a", "d"]);
  assert.equal(adjacentViewerRowId(order, "a", 1), "d");
  assert.equal(adjacentViewerRowId(order, "d", 1), null);
  assert.equal(adjacentViewerRowId(order, "a", -1), null);
});

test("viewer card renders the canvas when open and omits the technical id from the title", () => {
  const saved = { ...S.caustic };
  const row: CausticCampaignRow = {
    id: "src:0",
    sourceFileId: "src",
    fileName: "stack.tif",
    pageIndex: 0,
    zMm: "10",
    groupId: "g",
    included: true,
  };
  S.caustic = {
    ...initialCausticTabState(),
    rows: [row],
    files: [{ sourceFileId: "src", fileName: "stack.tif", pageCount: 1, omeKind: "unique", warnings: [], loaded: true }],
    observations: { "src:0": overlayObservation({ frameId: "src:0", zMm: 10 }) },
    viewerOpen: true,
    viewerRowId: "src:0",
    selectedRowId: "src:0",
  };
  const open = renderCausticTab(strings("en"));
  assert.match(open, /id="caustic-frame-canvas"/);
  assert.match(open, /class="mf-card cviewer"/);
  assert.match(open, /data-cviewer-mode="corrected"/);
  assert.match(open, /data-act="caustic-view-mode" data-arg="corrected"/);
  assert.match(open, /data-act="caustic-view-mode" data-arg="raw"/);
  assert.match(open, /cviewer-bg-line/);
  assert.match(open, /Background: — · not rendered yet/);
  assert.match(open, /data-info="viewerBackground"/);
  assert.match(open, /data-info="viewerMetricD4x"/);
  assert.match(open, /Page 1 · z 10\.00 mm/);
  assert.match(open, /cflow-status/);
  assert.match(open, /title="Page 1 \(IFD 0\)"/);
  assert.match(open, /cviewer-thumb is-pending/);
  assert.match(open, /title="not loaded yet"/);
  const title = open.match(/<div class="mf-card-title">([^<]*)<\/div>/);
  assert.ok(title);
  assert.doesNotMatch(title[1], /src:0/);
  S.caustic = { ...S.caustic, viewerOpen: false };
  const closed = renderCausticTab(strings("en"));
  assert.doesNotMatch(closed, /id="caustic-frame-canvas"/);
  S.caustic = saved;
});

test("imageTabPatchFromCausticFrame uses 1-based page, auto ROI and campaign overlay, not a hard rect", () => {
  const patch = imageTabPatchFromCausticFrame({
    pageIndex: 2,
    pitchX: "3.45",
    pitchY: "3.45",
    roi: { x0: 1, y0: 2, width: 10, height: 12 },
    d4SigmaXmm: 0.3106,
    d4SigmaYmm: 0.4164,
    colorMap: "turbo",
    handoff: {
      cameraLutKnown: true,
      detectorLinearityConfirmed: true,
      flatFieldStatus: "applied",
      zMm: -18,
      planeStatus: "review",
    },
  });
  assert.equal(patch.page, "3");
  assert.equal(patch.bgMethod, "auto");
  assert.equal(patch.roiMode, "auto");
  assert.equal(patch.roiX0, undefined);
  assert.equal(patch.colorMap, "turbo");
  assert.equal(patch.result, null);
  assert.equal(patch.causticHandoff?.planeStatus, "review");
  assert.deepEqual(patch.causticHandoff?.roi, { x0: 1, y0: 2, width: 10, height: 12 });
  assert.equal(patch.causticHandoff?.d4SigmaXmm, 0.3106);
  assert.equal(patch.causticHandoff?.d4SigmaYmm, 0.4164);
});

// Stage 5a (plan 5a, MEDIUM-1 and "Besitz und sichtbare Folgen"): every
// invalidating transition closes the viewer and sets it idle, the fit level
// (wavelength, z_ref, group) included. Only the frames survive the fit level.
test("invalidateCaustic closes the viewer on both levels; the fit level keeps the frames", () => {
  const open = {
    ...initialCausticTabState(),
    viewerOpen: true,
    viewerRowId: "src:0",
    viewerPhase: "render" as const,
    viewerErrs: ["x"],
    viewerPreviewView: "full" as const,
    viewerColorMap: "turbo" as const,
    observations: { "src:0": overlayObservation() },
  };
  const afterFit = invalidateCaustic(open, "fit");
  assert.equal(afterFit.viewerOpen, false);
  assert.equal(afterFit.viewerRowId, null);
  assert.equal(afterFit.viewerPhase, "idle");
  assert.deepEqual(afterFit.viewerErrs, []);
  assert.equal(afterFit.viewerPreviewView, "full");
  assert.equal(afterFit.observations, open.observations);
  const afterObs = invalidateCaustic(open, "observations");
  assert.equal(afterObs.viewerOpen, false);
  assert.equal(afterObs.viewerRowId, null);
  assert.equal(afterObs.viewerPhase, "idle");
  assert.deepEqual(afterObs.viewerErrs, []);
  assert.equal(afterObs.viewerPreviewView, "full");
  assert.equal(afterObs.viewerColorMap, "turbo");
  assert.equal(afterObs.viewerShowCorrected, true);
  assert.equal(afterObs.viewerShowBgRects, false);
  assert.equal(afterObs.selectedRowId, null);
});

test("worker render raw has no observation result or planeStatus", async () => {
  resetCausticWorkerSourceCache();
  const response = await runCausticWorkerRequest({
    op: "render",
    requestId: 11,
    sourceFileId: "src-render-b",
    fileBytes: tinyPng(),
    pageIndex: 0,
    render: "raw",
  });
  assert.equal(response.type, "done");
  if (response.type !== "done") return;
  assert.equal(response.result.op, "render");
  if (response.result.op !== "render" || !response.result.ok) {
    assert.fail("render raw should succeed");
    return;
  }
  assert.equal("result" in response.result, false);
  assert.equal("planeStatus" in response.result, false);
  assert.equal(response.result.render.kind, "raw");
  assert.equal(response.result.render.width, 2);
  assert.equal(response.result.render.height, 2);
});

test("worker render thumbnail stays at or below the 256 edge", async () => {
  resetCausticWorkerSourceCache();
  const response = await runCausticWorkerRequest({
    op: "render",
    requestId: 12,
    sourceFileId: "src-thumb-b",
    fileBytes: tinyPng(),
    pageIndex: 0,
    render: "thumbnail",
  });
  assert.equal(response.type, "done");
  if (response.type === "done" && response.result.op === "render" && response.result.ok) {
    assert.equal(response.result.render.kind, "thumbnail");
    assert.ok(response.result.render.width <= 256);
    assert.ok(response.result.render.height <= 256);
  } else {
    assert.fail("thumbnail render should succeed");
  }
});

test("worker render reuses the observe source cache and fails on a different id without bytes", async () => {
  resetCausticWorkerSourceCache();
  const first = await runCausticWorkerRequest({
    op: "render",
    requestId: 13,
    sourceFileId: "src-cache-b",
    fileBytes: tinyPng(),
    pageIndex: 0,
    render: "raw",
  });
  assert.equal(first.type, "done");
  const second = await runCausticWorkerRequest({
    op: "render",
    requestId: 14,
    sourceFileId: "src-cache-b",
    pageIndex: 0,
    render: "raw",
  });
  assert.equal(second.type, "done");
  if (second.type === "done" && second.result.op === "render") assert.equal(second.result.ok, true);
  const third = await runCausticWorkerRequest({
    op: "render",
    requestId: 15,
    sourceFileId: "src-other-b",
    pageIndex: 0,
    render: "raw",
  });
  assert.equal(third.type, "done");
  if (third.type === "done" && third.result.op === "render") {
    assert.equal(third.result.ok, false);
    assert.match(third.result.errors[0] ?? "", /src-other-b/);
    assert.match(third.result.errors[0] ?? "", /not in the worker cache/);
  }
});

test("worker render kind none is rejected and does not become unknown-op", async () => {
  const response = await runCausticWorkerRequest({
    op: "render",
    requestId: 16,
    sourceFileId: "src-none",
    pageIndex: 0,
    render: "none",
  } as never);
  assert.equal(response.type, "done");
  if (response.type === "done") {
    assert.equal(response.result.op, "render");
    if (response.result.op === "render") {
      assert.equal(response.result.ok, false);
      assert.match(response.result.errors[0] ?? "", /none/);
    }
  }
  const unknown = await runCausticWorkerRequest({ op: "export", requestId: 17 } as never);
  assert.equal(unknown.type, "error");
  if (unknown.type === "error") assert.match(unknown.message, /unknown caustic worker op/);
});

test("frame render cache drops the raw view first and keeps corrected plus HG numbers", () => {
  const cache = createCausticFrameRenderCache(72);
  cache.putFrameRender("a", 0, dualPayload(1, 20));
  cache.putFrameRender("b", 0, dualPayload(2, 20));
  const keptA = cache.get("a", 0, "raw");
  const keptB = cache.get("b", 0, "raw");
  assert.ok(keptA);
  assert.equal(keptA?.pixels.length, 0);
  assert.equal(keptA?.corrected?.[0], 1.5);
  assert.equal(cache.getBackground("a", 0)?.levelCounts, 120.3);
  assert.equal(keptB?.pixels[0], 2);
  assert.equal(keptB?.corrected?.[0], 2.5);
});

test("render op on a constant 120 pedestal returns levelCounts ≈ 120 and a near-zero corrected field", async () => {
  resetCausticWorkerSourceCache();
  const response = await runCausticWorkerRequest({
    op: "render",
    requestId: 40,
    sourceFileId: "src-pedestal-120",
    fileBytes: grayPng(32, 32, 120),
    pageIndex: 0,
    render: "raw",
    background: { method: "auto" },
  });
  assert.equal(response.type, "done");
  if (response.type !== "done" || response.result.op !== "render" || !response.result.ok) {
    assert.fail("render of a constant pedestal should succeed");
    return;
  }
  const { render } = response.result;
  assert.equal(render.kind, "raw");
  assert.ok(render.background);
  assert.ok(Math.abs((render.background?.levelCounts ?? 0) - 120) <= 1);
  assert.equal(render.background?.degraded, false);
  assert.equal(render.background?.requestedMethod, "auto");
  assert.equal(render.background?.method, "robust-plane");
  assert.equal(render.background?.referenceRects.length, 4);
  assert.ok(render.corrected);
  assert.equal(render.corrected?.length, 32 * 32);
  const mean =
    (render.corrected ?? new Float32Array(0)).reduce((sum, value) => sum + value, 0) / (32 * 32);
  assert.ok(Math.abs(mean) < 1);
  assert.equal("result" in response.result, false);
});

test("formatCausticHgLabel and the campaign table show the background from the render cache only", () => {
  const T = strings("en");
  // U-14: the cell used to read "HG 120" / "HG ' + EMD + '" — an abbreviation that is
  // introduced nowhere. The column header now names the quantity, so the cell
  // only carries the value.
  assert.equal(formatCausticHgLabel(undefined, T), "—");
  assert.equal(formatCausticHgLabel(0, T), "0");
  assert.equal(formatCausticHgLabel(120.3, T), "120");
  const deLine = formatCausticBackgroundLine(
    {
      method: "robust-plane",
      requestedMethod: "auto",
      levelCounts: 120.3,
      sigmaCounts: 6,
      degraded: false,
      referenceRects: [],
    },
    "de",
    strings("de"),
  );
  assert.match(deLine, /Hintergrund: 120,3 Zählwerte/);
  assert.match(deLine, /Rauschen σ 6 Zählwerte/);
  assert.match(deLine, /robuste Ebene aus den Bildecken/);
  assert.match(deLine, /abgezogen vor der Momentenrechnung/);

  const row: CausticCampaignRow = {
    id: "src:0",
    sourceFileId: "src-hg",
    fileName: "stack.tif",
    pageIndex: 0,
    zMm: "10",
    groupId: "g",
    included: true,
  };
  causticFrameRenderCache.clear();
  const pending = renderCampaignTable(T, "en", {
    rows: [row],
    files: [{ sourceFileId: "src-hg", fileName: "stack.tif", pageCount: 1, omeKind: "unique", warnings: [], loaded: true }],
    observations: { "src:0": overlayObservation({ frameId: "src:0" }) },
    selectedRowId: null,
    zGroupOpen: { "z:10": true },
    fieldValue: (_key, fallback) => fallback,
  });
  assert.match(pending, /class="cviewer-hg"/);
  assert.match(pending, /data-hg=""/);
  assert.match(pending, />—</);

  causticFrameRenderCache.putFrameRender("src-hg", 0, dualPayload(1, 16));
  const filled = renderCampaignTable(T, "en", {
    rows: [row],
    files: [{ sourceFileId: "src-hg", fileName: "stack.tif", pageCount: 1, omeKind: "unique", warnings: [], loaded: true }],
    observations: { "src:0": overlayObservation({ frameId: "src:0" }) },
    selectedRowId: null,
    zGroupOpen: { "z:10": true },
    fieldValue: (_key, fallback) => fallback,
  });
  assert.match(filled, /data-hg="120"/);
  assert.match(filled, />120</);
  assert.match(filled, /Background \(counts\)/);
  const planes = renderPlaneList(T, "en", {
    rows: [row],
    files: [{ sourceFileId: "src-hg", fileName: "stack.tif", pageCount: 1, omeKind: "unique", warnings: [], loaded: true }],
    observations: { "src:0": overlayObservation({ frameId: "src:0" }) },
    zGroupOpen: { "z:10": true },
  });
  assert.match(planes, />120</);
  causticFrameRenderCache.clear();
});

test("viewer toggle rendering defaults to corrected and lists raw as the other arm", () => {
  const T = strings("en");
  const row: CausticCampaignRow = {
    id: "src:0",
    sourceFileId: "src",
    fileName: "stack.tif",
    pageIndex: 0,
    zMm: "10",
    groupId: "g",
    included: true,
  };
  const observation = overlayObservation({ frameId: "src:0", zMm: 10 });
  const files = [{ sourceFileId: "src", fileName: "stack.tif", pageCount: 1, omeKind: "unique" as const, warnings: [], loaded: true }];
  const corrected = renderCausticFrameViewer(
    T,
    "en",
    {
      viewerPreviewView: "closeup",
      viewerColorMap: "gray",
      viewerPhase: "idle",
      viewerErrs: [],
      busy: false,
      files,
      viewerShowCorrected: true,
      viewerShowBgRects: false,
    },
    row,
    observation,
    [row],
    { "src:0": observation },
  );
  assert.match(corrected, /data-cviewer-mode="corrected"/);
  assert.match(corrected, /cviewer-scale-hint/);
  assert.match(corrected, /both with the same intensity scale/);
  assert.match(corrected, /data-act="caustic-view-mode" data-arg="corrected"[^>]*class="mf-seg-btn active"/);
  assert.match(corrected, /data-act="caustic-view-bg-rects"/);
  assert.match(corrected, /aria-pressed="false"/);
  const raw = renderCausticFrameViewer(
    T,
    "en",
    {
      viewerPreviewView: "closeup",
      viewerColorMap: "gray",
      viewerPhase: "idle",
      viewerErrs: [],
      busy: false,
      files,
      viewerShowCorrected: false,
      viewerShowBgRects: true,
    },
    row,
    observation,
    [row],
    { "src:0": observation },
  );
  assert.match(raw, /data-cviewer-mode="raw"/);
  assert.match(raw, /data-act="caustic-view-mode" data-arg="raw"[^>]*class="mf-seg-btn active"/);
  assert.match(raw, /aria-pressed="true"/);
});

test("background reference rectangles join the overlay only when asked", () => {
  const observation = overlayObservation();
  const rects = [{ x0: 0, y0: 0, width: 4, height: 4 }];
  const hidden = causticFrameOverlayWithBackgroundRects(observation, rects, false);
  assert.deepEqual(hidden.bgRects, []);
  const shown = causticFrameOverlayWithBackgroundRects(observation, rects, true);
  assert.deepEqual(shown.bgRects, rects);
  assert.equal(shown.fitEllipse, null);
});

// [UX-B] Display-only framing, contrast and overlay drawing extracted from
// main.ts so the caustic frame viewer and the image analyzer share one blit.
// Not physics: the UI never recomputes widths or fits.

import { fmtInt, sig, withUnit } from "./format.ts";
import type { ImageColorMap, ImagePreviewView, ImageRectHandle } from "./state.ts";

export type PixelView = { x0: number; y0: number; width: number; height: number };
export type OverlayRect = { x0: number; y0: number; width: number; height: number };

export type OverlayEllipse = {
  cx: number;
  cy: number;
  majorPx: number;
  minorPx: number;
  thetaRad: number;
  color: string;
};

export type ImageOverlay = {
  roi: OverlayRect | null;
  suggestion: OverlayRect | null;
  bgRects: OverlayRect[];
  activeBgRectIndex: number | null;
  centroid: { x: number; y: number } | null;
  ellipse: OverlayEllipse | null;
  fitEllipse: OverlayEllipse | null;
};

export type OverlayStroke = {
  paint: (ctx: CanvasRenderingContext2D) => void;
  width: number;
  dash: number[];
  color: string;
  alpha?: number;
};

export type OverlayLegendStrings = {
  d4Sigma: string;
  fit: string;
  centroid: string;
  roi: string;
  roiFullFrameNote?: string;
  bgRect: string;
  suggestion: string;
};

export type DrawOverlayOptions = {
  roiHandles?: boolean;
  showFullFrameRoiNote?: boolean;
  legend?: OverlayLegendStrings | false;
  caption?: string | readonly string[] | false;
  offViewBgChevrons?: boolean;
};

export type ColorBarElementIds = { wrap: string; strip: string; ticks: string };

export type ImageDisplayViewOpts = { previewView: ImagePreviewView; forceFull?: boolean };

type ImagePreviewCache = {
  pixels: Float32Array;
  srcW: number;
  srcH: number;
  view: PixelView;
  bitmap: ImageData;
  colorMap: ImageColorMap;
  lo: number;
  hi: number;
  whitePoint: number;
};

type RgbStop = readonly [number, number, number];
type RoiHandle = ImageRectHandle;
type LegendItem = { color: string; dash: number[]; lines: string[]; mark: "ellipse" | "cross" | "rect" };
type CanvasBox = { x: number; y: number; width: number; height: number };
type CanvasStrokeRect = CanvasBox & { lineX: number; lineY: number };

export const COLOR_BAR_STRIP_CSS = 12;
const COLOR_BAR_TICK_CSS = 78;
const COLOR_BAR_GAP_CSS = 8;
const COLOR_BAR_PAD_CSS = 4;
export const COLOR_BAR_LAYOUT_W = COLOR_BAR_GAP_CSS + COLOR_BAR_STRIP_CSS + COLOR_BAR_PAD_CSS + COLOR_BAR_TICK_CSS;
const COLOR_BAR_TICK_FRACS = [1, 0.75, 0.5, 0.25, 0] as const;

export const BG_RECT_OVERLAY_COLOR = "#C58BF2";
const OVERLAY_STROKE_HALO = "rgba(8,10,14,0.65)";
const OVERLAY_HALO_WIDTH = 1.5;

const TURBO_ANCHORS: readonly RgbStop[] = [
  [48, 18, 59],
  [70, 51, 147],
  [61, 87, 211],
  [47, 124, 224],
  [34, 155, 208],
  [28, 179, 172],
  [41, 196, 126],
  [73, 203, 81],
  [118, 198, 54],
  [160, 185, 47],
  [194, 166, 48],
  [217, 142, 54],
  [231, 114, 65],
  [238, 82, 76],
  [232, 48, 81],
  [122, 4, 3],
];
const VIRIDIS_ANCHORS: readonly RgbStop[] = [
  [68, 1, 84],
  [72, 22, 104],
  [71, 46, 124],
  [65, 68, 135],
  [57, 88, 140],
  [48, 106, 142],
  [40, 123, 142],
  [33, 140, 141],
  [31, 158, 137],
  [41, 175, 127],
  [66, 190, 113],
  [105, 201, 90],
  [152, 210, 62],
  [201, 218, 43],
  [243, 227, 38],
  [253, 231, 37],
];

function interpolateLut(anchors: readonly RgbStop[]): Uint8ClampedArray {
  const lut = new Uint8ClampedArray(256 * 3);
  const last = anchors.length - 1;
  for (let i = 0; i < 256; i += 1) {
    const pos = (i / 255) * last;
    const k = Math.min(last - 1, Math.floor(pos));
    const frac = pos - k;
    const a = anchors[k];
    const b = anchors[k + 1];
    const o = i * 3;
    lut[o] = a[0] + (b[0] - a[0]) * frac;
    lut[o + 1] = a[1] + (b[1] - a[1]) * frac;
    lut[o + 2] = a[2] + (b[2] - a[2]) * frac;
  }
  return lut;
}

const LUT_TURBO = interpolateLut(TURBO_ANCHORS);
const LUT_VIRIDIS = interpolateLut(VIRIDIS_ANCHORS);

export function resolveColorMap(value: string): ImageColorMap {
  return value === "turbo" || value === "viridis" ? value : "gray";
}

export function colorMapLut(map: ImageColorMap): Uint8ClampedArray | null {
  if (map === "turbo") return LUT_TURBO;
  if (map === "viridis") return LUT_VIRIDIS;
  return null;
}

export function mapGrayToRgb(map: ImageColorMap, gray: number): RgbStop {
  const g = Math.max(0, Math.min(255, gray));
  const lut = colorMapLut(map);
  if (!lut) return [g, g, g];
  const o = g * 3;
  return [lut[o], lut[o + 1], lut[o + 2]];
}

let imagePreviewCache: ImagePreviewCache | null = null;
let imagePreviewResizeObserver: ResizeObserver | null = null;
let imagePreviewResizeTimer = 0;
let imagePreviewLastLayout = { parentW: 0, w: 0, h: 0 };
let previewTab: () => string = () => "";
let previewPaint: () => void = () => undefined;

export function configureImagePreview(opts: { tab: () => string; paint: () => void }): void {
  previewTab = opts.tab;
  previewPaint = opts.paint;
}

export function fullView(width: number, height: number): PixelView {
  return { x0: 0, y0: 0, width, height };
}

export function clampedView(cx: number, cy: number, vw: number, vh: number, imgW: number, imgH: number): PixelView {
  const width = Math.max(1, Math.min(imgW, Math.round(vw)));
  const height = Math.max(1, Math.min(imgH, Math.round(vh)));
  let x0 = Math.round(cx - width / 2);
  let y0 = Math.round(cy - height / 2);
  if (x0 < 0) x0 = 0;
  if (y0 < 0) y0 = 0;
  if (x0 + width > imgW) x0 = imgW - width;
  if (y0 + height > imgH) y0 = imgH - height;
  return { x0, y0, width, height };
}

export function imageDisplayView(
  imgW: number,
  imgH: number,
  overlay: ImageOverlay,
  opts: ImageDisplayViewOpts,
): PixelView {
  const full = fullView(imgW, imgH);
  if (opts.previewView === "full" || opts.forceFull) return full;
  const frame = overlay.ellipse ?? overlay.fitEllipse;
  const cx = overlay.centroid?.x ?? frame?.cx;
  const cy = overlay.centroid?.y ?? frame?.cy;
  if (cx === undefined || cy === undefined || !Number.isFinite(cx) || !Number.isFinite(cy)) return full;
  const major = frame ? Math.max(frame.majorPx, frame.minorPx) : Math.min(imgW, imgH) * 0.2;
  if (!(major > 0) || !Number.isFinite(major)) return full;
  const pad = Math.max(96, major * 3);
  if (pad >= Math.min(imgW, imgH) * 0.85) return full;
  return clampedView(cx, cy, pad, pad, imgW, imgH);
}

export function sortedFiniteView(pixels: ArrayLike<number>, srcW: number, view: PixelView): Float32Array {
  const buf = new Float32Array(Math.max(0, view.width * view.height));
  let n = 0;
  for (let y = 0; y < view.height; y += 1) {
    const row = (view.y0 + y) * srcW + view.x0;
    for (let x = 0; x < view.width; x += 1) {
      const value = pixels[row + x];
      if (Number.isFinite(value)) {
        buf[n] = value;
        n += 1;
      }
    }
  }
  const samples = buf.subarray(0, n);
  samples.sort((a, b) => a - b);
  return samples;
}

function rankOf(samples: Float32Array, p: number): number {
  if (samples.length === 0) return 0;
  const idx = Math.min(samples.length - 1, Math.max(0, Math.floor(p * (samples.length - 1))));
  return samples[idx] ?? 0;
}

export function finitePixelMax(pixels: ArrayLike<number>): number {
  let hi = 0;
  for (let i = 0; i < pixels.length; i += 1) {
    const value = pixels[i];
    if (Number.isFinite(value) && value > hi) hi = value;
  }
  return hi > 0 ? hi : 1;
}

export function stretchLimits(samples: Float32Array, loP: number, hiP: number): { lo: number; hi: number } {
  if (samples.length === 0) return { lo: 0, hi: 1 };
  const lo = rankOf(samples, loP);
  const drop = Math.max(samples.length > 8 ? 1 : 0, Math.round((1 - hiP) * (samples.length - 1)));
  const hi = samples[Math.max(0, samples.length - 1 - drop)] ?? lo;
  if (!(hi > lo)) {
    const span = Math.abs(hi) > 0 ? Math.abs(hi) : 1;
    return { lo, hi: lo + span };
  }
  return { lo, hi };
}

// U-61: the colour-scale ticks were raw data values without grouping
// ("54816 counts"). Whole detector counts get the grouped integer form;
// anything else (percent, sigma) keeps significant digits.
export function colorBarTickLabel(value: number, unit: string): string {
  const body = Number.isInteger(value) || Math.abs(value) >= 1000 ? fmtInt(value) : sig(value, 4);
  return withUnit(body, unit);
}

export function paintVerticalLut(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  map: ImageColorMap,
): void {
  if (width <= 0 || height <= 0) return;
  const img = ctx.createImageData(width, height);
  let dst = 0;
  const denom = Math.max(1, height - 1);
  for (let row = 0; row < height; row += 1) {
    const gray = Math.round((1 - row / denom) * 255);
    const rgb = mapGrayToRgb(map, gray);
    for (let col = 0; col < width; col += 1) {
      img.data[dst] = rgb[0];
      img.data[dst + 1] = rgb[1];
      img.data[dst + 2] = rgb[2];
      img.data[dst + 3] = 255;
      dst += 4;
    }
  }
  ctx.putImageData(img, x, y);
}

export function drawColorBarBundle(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  height: number,
  pxScale: number,
  map: ImageColorMap,
  whitePoint: number,
  unit: string,
): void {
  const strip = Math.max(1, Math.round(COLOR_BAR_STRIP_CSS * pxScale));
  const gap = Math.max(1, Math.round(COLOR_BAR_GAP_CSS * pxScale));
  const pad = Math.max(1, Math.round(COLOR_BAR_PAD_CSS * pxScale));
  const ticks = Math.max(1, Math.round(COLOR_BAR_TICK_CSS * pxScale));
  ctx.fillStyle = "#070a0f";
  ctx.fillRect(x, y, gap + strip + pad + ticks, height);
  paintVerticalLut(ctx, x + gap, y, strip, height, map);
  const fontPx = Math.max(8, 9 * pxScale);
  ctx.font = `500 ${fontPx}px "IBM Plex Mono", ui-monospace, monospace`;
  ctx.fillStyle = "#97A1B2";
  ctx.textAlign = "left";
  const tx = x + gap + strip + pad;
  const denom = Math.max(1, height - 1);
  for (const frac of COLOR_BAR_TICK_FRACS) {
    const ty = y + (1 - frac) * denom;
    ctx.textBaseline = frac === 1 ? "top" : frac === 0 ? "bottom" : "middle";
    ctx.fillText(colorBarTickLabel(whitePoint * frac, unit), tx, ty);
  }
}

export function imagePreviewWhitePoint(): number {
  return imagePreviewCache?.whitePoint ?? 0;
}

export function paintSignedResidualLut(ctx: CanvasRenderingContext2D, width: number, height: number): void {
  const img = ctx.createImageData(width, height);
  let dst = 0;
  const denom = Math.max(1, height - 1);
  for (let row = 0; row < height; row += 1) {
    const signed = 1 - (2 * row) / denom;
    const mag = Math.abs(signed);
    const rgb =
      signed >= 0
        ? [Math.round(14 + (242 - 14) * mag), Math.round(16 + (179 - 16) * mag), Math.round(22 + (61 - 22) * mag)]
        : [Math.round(14 + (111 - 14) * mag), Math.round(16 + (168 - 16) * mag), Math.round(22 + (245 - 22) * mag)];
    for (let col = 0; col < width; col += 1) {
      img.data[dst] = rgb[0];
      img.data[dst + 1] = rgb[1];
      img.data[dst + 2] = rgb[2];
      img.data[dst + 3] = 255;
      dst += 4;
    }
  }
  ctx.putImageData(img, 0, 0);
}

export function layoutImageColorBar(
  imageCanvas: HTMLCanvasElement,
  map: ImageColorMap,
  scale: number,
  unit: string,
  ids: ColorBarElementIds,
  signed = false,
  extras?: { marker?: { value: number; label: string } },
): void {
  const wrap = document.querySelector<HTMLElement>(ids.wrap);
  const strip = document.querySelector<HTMLCanvasElement>(ids.strip);
  const ticks = document.querySelector<HTMLElement>(ids.ticks);
  if (!wrap || !strip || !ticks) return;
  const cssH = Math.max(1, imageCanvas.clientHeight);
  wrap.style.height = `${cssH}px`;
  const dpr = devicePixelRatioSafe();
  const bw = Math.max(1, Math.round(COLOR_BAR_STRIP_CSS * dpr));
  const bh = Math.max(1, Math.round(cssH * dpr));
  if (strip.width !== bw || strip.height !== bh) {
    strip.width = bw;
    strip.height = bh;
  }
  strip.style.width = `${COLOR_BAR_STRIP_CSS}px`;
  strip.style.height = `${cssH}px`;
  const ctx = strip.getContext("2d");
  if (ctx) {
    if (signed) paintSignedResidualLut(ctx, strip.width, strip.height);
    else paintVerticalLut(ctx, 0, 0, strip.width, strip.height, map);
  }
  ticks.replaceChildren();
  const tickValues = signed ? [scale, 0, -scale] : COLOR_BAR_TICK_FRACS.map((frac) => scale * frac);
  for (let index = 0; index < tickValues.length; index += 1) {
    const value = tickValues[index];
    const frac = signed ? 1 - index / Math.max(1, tickValues.length - 1) : COLOR_BAR_TICK_FRACS[index];
    const el = document.createElement("div");
    el.className = "img-colorbar-tick";
    el.textContent = colorBarTickLabel(value, unit);
    el.style.top = `${(1 - frac) * 100}%`;
    if (index === 0) el.dataset.align = "start";
    else if (index === tickValues.length - 1) el.dataset.align = "end";
    ticks.appendChild(el);
  }
  const marker = extras?.marker;
  if (!signed && marker && Number.isFinite(marker.value) && scale > 0) {
    const frac = Math.max(0, Math.min(1, marker.value / scale));
    const el = document.createElement("div");
    el.className = "img-colorbar-tick is-marker";
    el.textContent = marker.label;
    el.style.top = `${(1 - frac) * 100}%`;
    ticks.appendChild(el);
  }
}

export function previewLayoutWidth(canvas: HTMLCanvasElement): number {
  if (canvas.classList.contains("cviewer-thumb-canvas") || canvas.closest(".cviewer-thumb")) return 64;
  const residualPanel = canvas.closest(".img-residual-map-panel");
  const reserve =
    canvas.id === "img-canvas" || canvas.id === "caustic-frame-canvas" || canvas.closest(".img-residual-stack")
      ? COLOR_BAR_LAYOUT_W
      : 0;
  const container = residualPanel ?? canvas.closest(".img-frame-card") ?? canvas.closest(".mf-card");
  if (container instanceof HTMLElement && container.clientWidth > 0) {
    const style = getComputedStyle(container);
    const pad = (Number.parseFloat(style.paddingLeft) || 0) + (Number.parseFloat(style.paddingRight) || 0);
    return Math.max(1, container.clientWidth - pad - reserve);
  }
  const stack = canvas.closest(".img-preview-stack") ?? canvas.closest(".cviewer-stack");
  if (stack instanceof HTMLElement && stack.clientWidth > 0) return Math.max(1, stack.clientWidth - reserve);
  return Math.max(1, (canvas.parentElement?.clientWidth ?? 0) - reserve);
}

export function fitCanvasLayout(canvas: HTMLCanvasElement, bitmapW: number, bitmapH: number): number {
  const parentW = previewLayoutWidth(canvas);
  const maxH = Math.min(typeof window !== "undefined" ? window.innerHeight * 0.64 : 640, 640);
  const maxW = parentW > 0 ? parentW : bitmapW;
  const scale = Math.min(maxW / Math.max(1, bitmapW), maxH / Math.max(1, bitmapH));
  const cssW = Math.max(1, Math.round(bitmapW * scale));
  const cssH = Math.max(1, Math.round(bitmapH * scale));
  canvas.style.width = `${cssW}px`;
  canvas.style.height = `${cssH}px`;
  canvas.style.maxWidth = `${maxW}px`;
  canvas.style.maxHeight = `${maxH}px`;
  canvas.style.aspectRatio = `${bitmapW} / ${bitmapH}`;
  canvas.style.objectFit = "contain";
  canvas.style.objectPosition = "center";
  return cssW / Math.max(1, bitmapW);
}

export function devicePixelRatioSafe(): number {
  return typeof window !== "undefined" && Number.isFinite(window.devicePixelRatio) && window.devicePixelRatio > 0
    ? window.devicePixelRatio
    : 1;
}

export function sizeOverlayCanvas(
  overlay: HTMLCanvasElement,
  imageCanvas: HTMLCanvasElement,
): { dpr: number; cssW: number; cssH: number } {
  const dpr = devicePixelRatioSafe();
  const cssW = Math.max(1, imageCanvas.clientWidth);
  const cssH = Math.max(1, imageCanvas.clientHeight);
  overlay.style.maxWidth = imageCanvas.style.maxWidth || "100%";
  overlay.style.maxHeight =
    imageCanvas.style.maxHeight || `${Math.min(typeof window !== "undefined" ? window.innerHeight * 0.64 : 640, 640)}px`;
  overlay.style.width = `${cssW}px`;
  overlay.style.height = `${cssH}px`;
  overlay.style.left = `${imageCanvas.offsetLeft}px`;
  overlay.style.top = `${imageCanvas.offsetTop}px`;
  overlay.style.right = "auto";
  overlay.style.bottom = "auto";
  const bw = Math.max(1, Math.round(cssW * dpr));
  const bh = Math.max(1, Math.round(cssH * dpr));
  if (overlay.width !== bw || overlay.height !== bh) {
    overlay.width = bw;
    overlay.height = bh;
  }
  return { dpr, cssW, cssH };
}

function previewCanvasSelector(tab: string): string | null {
  if (tab === "image") return "#img-canvas";
  if (tab === "caustic") return "#caustic-frame-canvas";
  return null;
}

export function scheduleImagePreviewRelayout(): void {
  if (typeof window === "undefined") return;
  if (imagePreviewResizeTimer) window.clearTimeout(imagePreviewResizeTimer);
  imagePreviewResizeTimer = window.setTimeout(() => {
    imagePreviewResizeTimer = 0;
    const selector = previewCanvasSelector(previewTab());
    if (!selector) return;
    const el = document.querySelector<HTMLCanvasElement>(selector);
    if (!el) return;
    const parentW = previewLayoutWidth(el);
    const w = el.clientWidth;
    const h = el.clientHeight;
    if (parentW === imagePreviewLastLayout.parentW && w === imagePreviewLastLayout.w && h === imagePreviewLastLayout.h) {
      return;
    }
    previewPaint();
  }, 48);
}

export function ensureImagePreviewObserver(canvas: HTMLCanvasElement): void {
  if (typeof ResizeObserver === "undefined") return;
  if (!imagePreviewResizeObserver) {
    imagePreviewResizeObserver = new ResizeObserver(() => scheduleImagePreviewRelayout());
    if (typeof window !== "undefined") window.addEventListener("resize", () => scheduleImagePreviewRelayout());
  }
  imagePreviewResizeObserver.disconnect();
  imagePreviewResizeObserver.observe(canvas);
  const stack = canvas.closest(".img-preview-stack") ?? canvas.closest(".cviewer-stack");
  if (stack) imagePreviewResizeObserver.observe(stack);
  const host = canvas.closest(".img-frame-card") ?? canvas.closest(".cviewer") ?? canvas.parentElement;
  if (host) imagePreviewResizeObserver.observe(host);
}

export function rangesOverlap(a0: number, a1: number, b0: number, b1: number): boolean {
  return a0 < b1 && a1 > b0;
}

export function sameOverlayRect(a: OverlayRect, b: OverlayRect): boolean {
  return a.x0 === b.x0 && a.y0 === b.y0 && a.width === b.width && a.height === b.height;
}

export function integerRoiRect(
  x0: number,
  y0: number,
  width: number,
  height: number,
  imgW: number,
  imgH: number,
): OverlayRect | null {
  if (!(imgW > 0 && imgH > 0)) return null;
  if (![x0, y0, width, height].every((value) => Number.isFinite(value))) return null;
  const rx0 = Math.round(x0);
  const ry0 = Math.round(y0);
  const rw = Math.round(width);
  const rh = Math.round(height);
  if (rw < 1 || rh < 1 || rx0 < 0 || ry0 < 0 || rx0 + rw > imgW || ry0 + rh > imgH) return null;
  return { x0: rx0, y0: ry0, width: rw, height: rh };
}

export function boundsRoiRect(x0: number, y0: number, x1: number, y1: number, imgW: number, imgH: number): OverlayRect | null {
  if (!(imgW > 0 && imgH > 0) || ![x0, y0, x1, y1].every((value) => Number.isFinite(value))) return null;
  const left = Math.max(0, Math.min(x0, x1));
  const top = Math.max(0, Math.min(y0, y1));
  const right = Math.min(imgW, Math.max(x0, x1));
  const bottom = Math.min(imgH, Math.max(y0, y1));
  const rx0 = Math.round(left);
  const ry0 = Math.round(top);
  const rx1 = Math.max(rx0 + 1, Math.round(right));
  const ry1 = Math.max(ry0 + 1, Math.round(bottom));
  return integerRoiRect(rx0, ry0, Math.min(imgW - rx0, rx1 - rx0), Math.min(imgH - ry0, ry1 - ry0), imgW, imgH);
}

export function ellipseBoxRect(
  cx: number,
  cy: number,
  a: number,
  b: number,
  thetaRad: number,
  imgW: number,
  imgH: number,
  safetyMargin: number,
): OverlayRect | null {
  if (![cx, cy, a, b, thetaRad].every((value) => Number.isFinite(value))) return null;
  if (!(a > 0 && b > 0)) return null;
  const cos = Math.cos(thetaRad);
  const sin = Math.sin(thetaRad);
  const ex = Math.sqrt(a * cos * (a * cos) + b * sin * (b * sin)) * safetyMargin;
  const ey = Math.sqrt(a * sin * (a * sin) + b * cos * (b * cos)) * safetyMargin;
  if (!Number.isFinite(ex) || !Number.isFinite(ey) || !(ex > 0) || !(ey > 0)) return null;
  const x0 = Math.max(0, Math.min(imgW - 1, Math.round(cx - ex)));
  const y0 = Math.max(0, Math.min(imgH - 1, Math.round(cy - ey)));
  const x1 = Math.max(x0 + 1, Math.min(imgW, Math.round(cx + ex)));
  const y1 = Math.max(y0 + 1, Math.min(imgH, Math.round(cy + ey)));
  return { x0, y0, width: x1 - x0, height: y1 - y0 };
}

export function translateRoiRect(origin: OverlayRect, dx: number, dy: number, imgW: number, imgH: number): OverlayRect | null {
  const x0 = Math.max(0, Math.min(origin.x0 + dx, imgW - origin.width));
  const y0 = Math.max(0, Math.min(origin.y0 + dy, imgH - origin.height));
  return integerRoiRect(x0, y0, origin.width, origin.height, imgW, imgH);
}

export function resizeRoiRect(
  origin: OverlayRect,
  handle: RoiHandle,
  x: number,
  y: number,
  imgW: number,
  imgH: number,
): OverlayRect | null {
  let x0 = origin.x0;
  let y0 = origin.y0;
  let x1 = origin.x0 + origin.width;
  let y1 = origin.y0 + origin.height;
  if (handle === "w" || handle === "nw" || handle === "sw") x0 = x;
  if (handle === "e" || handle === "ne" || handle === "se") x1 = x;
  if (handle === "n" || handle === "nw" || handle === "ne") y0 = y;
  if (handle === "s" || handle === "sw" || handle === "se") y1 = y;
  return boundsRoiRect(x0, y0, x1, y1, imgW, imgH);
}

export function roiEditHitPx(canvas: HTMLCanvasElement, view: PixelView): number {
  const box = canvas.getBoundingClientRect();
  const clientW = Math.max(1, box.width);
  return Math.max(3, (8 * view.width) / clientW);
}

export function drawRoiHandles(strokes: OverlayStroke[], roi: OverlayRect, viewSpan: number, color = "#9CC1F5"): void {
  const arm = Math.max(4, viewSpan / 36);
  const width = Math.max(1.5, viewSpan / 120);
  const x0 = roi.x0 + 0.5;
  const y0 = roi.y0 + 0.5;
  const x1 = roi.x0 + roi.width - 0.5;
  const y1 = roi.y0 + roi.height - 0.5;
  strokes.push({
    color,
    width,
    dash: [],
    paint: (ctx) => {
      ctx.beginPath();
      ctx.moveTo(x0 + arm, y0);
      ctx.lineTo(x0, y0);
      ctx.lineTo(x0, y0 + arm);
      ctx.moveTo(x1 - arm, y0);
      ctx.lineTo(x1, y0);
      ctx.lineTo(x1, y0 + arm);
      ctx.moveTo(x0 + arm, y1);
      ctx.lineTo(x0, y1);
      ctx.lineTo(x0, y1 - arm);
      ctx.moveTo(x1 - arm, y1);
      ctx.lineTo(x1, y1);
      ctx.lineTo(x1, y1 - arm);
      ctx.stroke();
    },
  });
}

function offViewChevron(rect: OverlayRect, view: PixelView): { x: number; y: number; dx: number; dy: number } | null {
  const cx = rect.x0 + rect.width / 2;
  const cy = rect.y0 + rect.height / 2;
  if (!Number.isFinite(cx) || !Number.isFinite(cy)) return null;
  const pad = 8;
  const vx0 = view.x0 + pad;
  const vy0 = view.y0 + pad;
  const vx1 = view.x0 + view.width - pad;
  const vy1 = view.y0 + view.height - pad;
  if (vx1 <= vx0 || vy1 <= vy0) return null;
  const x = Math.max(vx0, Math.min(vx1, cx));
  const y = Math.max(vy0, Math.min(vy1, cy));
  const dx = cx - x;
  const dy = cy - y;
  if (dx === 0 && dy === 0) return null;
  return { x, y, dx, dy };
}

export function roiBoundaryVisible(roi: OverlayRect, view: PixelView): boolean {
  const rx0 = roi.x0;
  const ry0 = roi.y0;
  const rx1 = roi.x0 + roi.width;
  const ry1 = roi.y0 + roi.height;
  const vx0 = view.x0;
  const vy0 = view.y0;
  const vx1 = view.x0 + view.width;
  const vy1 = view.y0 + view.height;
  if (!rangesOverlap(rx0, rx1, vx0, vx1) || !rangesOverlap(ry0, ry1, vy0, vy1)) return false;
  const verticalEdgeVisible = (x: number): boolean => x >= vx0 && x <= vx1 && rangesOverlap(ry0, ry1, vy0, vy1);
  const horizontalEdgeVisible = (y: number): boolean => y >= vy0 && y <= vy1 && rangesOverlap(rx0, rx1, vx0, vx1);
  return verticalEdgeVisible(rx0) || verticalEdgeVisible(rx1) || horizontalEdgeVisible(ry0) || horizontalEdgeVisible(ry1);
}

export function wrapCanvasText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (ctx.measureText(next).width <= maxWidth) {
      line = next;
    } else {
      if (line) lines.push(line);
      line = word;
    }
  }
  if (line) lines.push(line);
  return lines.length > 0 ? lines : [text];
}

export function paintOverlayStrokes(ctx: CanvasRenderingContext2D, strokes: OverlayStroke[]): void {
  for (const stroke of strokes) {
    ctx.save();
    ctx.globalAlpha = 1;
    ctx.strokeStyle = OVERLAY_STROKE_HALO;
    ctx.lineWidth = stroke.width * OVERLAY_HALO_WIDTH;
    ctx.setLineDash(stroke.dash);
    stroke.paint(ctx);
    ctx.restore();
  }
  for (const stroke of strokes) {
    ctx.save();
    ctx.strokeStyle = stroke.color;
    ctx.lineWidth = stroke.width;
    ctx.setLineDash(stroke.dash);
    if (stroke.alpha !== undefined) ctx.globalAlpha = stroke.alpha;
    stroke.paint(ctx);
    ctx.restore();
  }
}

export function strokeOverlayEllipse(strokes: OverlayStroke[], ellipse: OverlayEllipse, dash: number[]): void {
  if (!(ellipse.majorPx > 0 && ellipse.minorPx > 0)) return;
  const width = Math.max(1, Math.min(2.25, Math.max(ellipse.majorPx, ellipse.minorPx) / 90));
  strokes.push({
    color: ellipse.color,
    width,
    dash,
    paint: (ctx) => {
      ctx.beginPath();
      ctx.ellipse(ellipse.cx, ellipse.cy, ellipse.majorPx / 2, ellipse.minorPx / 2, ellipse.thetaRad, 0, Math.PI * 2);
      ctx.stroke();
    },
  });
}

export function drawEllipseAxes(strokes: OverlayStroke[], ellipse: OverlayEllipse): void {
  if (!(ellipse.majorPx > 0 && ellipse.minorPx > 0)) return;
  const rx = ellipse.majorPx / 2;
  const ry = ellipse.minorPx / 2;
  const c = Math.cos(ellipse.thetaRad);
  const s = Math.sin(ellipse.thetaRad);
  const width = Math.max(1, Math.min(1.75, Math.max(ellipse.majorPx, ellipse.minorPx) / 120));
  strokes.push({
    color: ellipse.color,
    width,
    dash: [],
    alpha: 0.9,
    paint: (ctx) => {
      ctx.beginPath();
      ctx.moveTo(ellipse.cx - c * rx, ellipse.cy - s * rx);
      ctx.lineTo(ellipse.cx + c * rx, ellipse.cy + s * rx);
      ctx.stroke();
    },
  });
  strokes.push({
    color: ellipse.color,
    width,
    dash: [],
    alpha: 0.9,
    paint: (ctx) => {
      ctx.beginPath();
      ctx.moveTo(ellipse.cx + s * ry, ellipse.cy - c * ry);
      ctx.lineTo(ellipse.cx - s * ry, ellipse.cy + c * ry);
      ctx.stroke();
    },
  });
}

function strokeLegendMark(
  ctx: CanvasRenderingContext2D,
  item: LegendItem,
  mx: number,
  cy: number,
  swatch: number,
  lineWidth: number,
  pxScale: number,
): void {
  ctx.strokeStyle = item.color;
  ctx.lineWidth = lineWidth;
  ctx.setLineDash(item.dash.map((value) => value * pxScale));
  if (item.mark === "cross") {
    const arm = swatch * 0.28;
    ctx.beginPath();
    ctx.moveTo(mx - arm, cy);
    ctx.lineTo(mx + arm, cy);
    ctx.moveTo(mx, cy - arm);
    ctx.lineTo(mx, cy + arm);
    ctx.stroke();
  } else if (item.mark === "rect") {
    const rw = swatch * 0.82;
    const rh = swatch * 0.52;
    ctx.strokeRect(mx - rw / 2, cy - rh / 2, rw, rh);
  } else {
    ctx.beginPath();
    ctx.ellipse(mx, cy, swatch * 0.42, swatch * 0.26, -0.4, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.setLineDash([]);
}

function imageRectCanvasBox(rect: OverlayRect, view: PixelView, canvasW: number, canvasH: number): CanvasBox {
  const sx = canvasW / Math.max(1, view.width);
  const sy = canvasH / Math.max(1, view.height);
  const x0 = (rect.x0 - view.x0) * sx;
  const y0 = (rect.y0 - view.y0) * sy;
  return { x: x0, y: y0, width: rect.width * sx, height: rect.height * sy };
}

function ellipseBoundingRect(ellipse: OverlayEllipse): OverlayRect {
  const rx = ellipse.majorPx / 2;
  const ry = ellipse.minorPx / 2;
  const c = Math.cos(ellipse.thetaRad);
  const s = Math.sin(ellipse.thetaRad);
  const halfW = Math.hypot(rx * c, ry * s);
  const halfH = Math.hypot(rx * s, ry * c);
  return { x0: ellipse.cx - halfW, y0: ellipse.cy - halfH, width: halfW * 2, height: halfH * 2 };
}

function canvasStrokeRect(rect: OverlayRect, lineWidth: number, view: PixelView, canvasW: number, canvasH: number): CanvasStrokeRect {
  const box = imageRectCanvasBox(rect, view, canvasW, canvasH);
  return {
    ...box,
    lineX: Math.max(1, lineWidth * (canvasW / Math.max(1, view.width))),
    lineY: Math.max(1, lineWidth * (canvasH / Math.max(1, view.height))),
  };
}

function overlappingArea(a: CanvasBox, b: CanvasBox): number {
  const width = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x));
  const height = Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
  return width * height;
}

function strokeRectOccupancy(candidate: CanvasBox, stroke: CanvasStrokeRect): number {
  const lineX = Math.min(stroke.lineX, Math.max(1, stroke.width));
  const lineY = Math.min(stroke.lineY, Math.max(1, stroke.height));
  const bands: CanvasBox[] = [
    { x: stroke.x, y: stroke.y, width: stroke.width, height: lineY },
    { x: stroke.x, y: stroke.y + stroke.height - lineY, width: stroke.width, height: lineY },
    { x: stroke.x, y: stroke.y, width: lineX, height: stroke.height },
    { x: stroke.x + stroke.width - lineX, y: stroke.y, width: lineX, height: stroke.height },
  ];
  return bands.reduce((area, band) => area + overlappingArea(candidate, band), 0);
}

function legendCorner(
  overlay: ImageOverlay,
  view: PixelView,
  canvasW: number,
  canvasH: number,
  pad: number,
  boxW: number,
  boxH: number,
): CanvasBox {
  const x1 = Math.max(pad, canvasW - boxW - pad);
  const y1 = Math.max(pad, canvasH - boxH - pad);
  const candidates: CanvasBox[] = [
    { x: pad, y: pad, width: boxW, height: boxH },
    { x: x1, y: pad, width: boxW, height: boxH },
    { x: pad, y: y1, width: boxW, height: boxH },
    { x: x1, y: y1, width: boxW, height: boxH },
  ];
  const viewSpan = Math.min(view.width, view.height);
  const strokes: CanvasStrokeRect[] = [];
  const rectWidth = Math.max(1.25, viewSpan / 140);
  const suggestionWidth = Math.max(1.1, viewSpan / 160);
  const addRect = (rect: OverlayRect | null, width: number): void => {
    if (rect && roiBoundaryVisible(rect, view)) strokes.push(canvasStrokeRect(rect, width, view, canvasW, canvasH));
  };
  addRect(overlay.roi, rectWidth);
  overlay.bgRects.forEach((rect) => addRect(rect, rectWidth));
  addRect(overlay.suggestion, suggestionWidth);
  for (const ellipse of [overlay.ellipse, overlay.fitEllipse]) {
    if (!ellipse) continue;
    const width = Math.max(1, Math.min(2.25, Math.max(ellipse.majorPx, ellipse.minorPx) / 90));
    addRect(ellipseBoundingRect(ellipse), width);
  }
  let chosen = candidates[0];
  let lowestOccupancy = candidates[0] ? strokes.reduce((area, stroke) => area + strokeRectOccupancy(candidates[0], stroke), 0) : 0;
  for (const candidate of candidates.slice(1)) {
    const occupancy = strokes.reduce((area, stroke) => area + strokeRectOccupancy(candidate, stroke), 0);
    if (occupancy < lowestOccupancy) {
      chosen = candidate;
      lowestOccupancy = occupancy;
    }
  }
  return chosen;
}

function drawOverlayLegend(
  ctx: CanvasRenderingContext2D,
  overlay: ImageOverlay,
  view: PixelView,
  canvasW: number,
  canvasH: number,
  pxScale: number,
  strings: OverlayLegendStrings,
  showFullFrameRoiNote: boolean,
): void {
  const roiVisible = overlay.roi !== null && roiBoundaryVisible(overlay.roi, view);
  const suggestionVisible = overlay.suggestion !== null && roiBoundaryVisible(overlay.suggestion, view);
  const bgRectsVisible = overlay.bgRects.some((rect) => roiBoundaryVisible(rect, view));
  const items: LegendItem[] = [];
  if (overlay.ellipse) items.push({ color: overlay.ellipse.color, dash: [], lines: [strings.d4Sigma], mark: "ellipse" });
  if (overlay.fitEllipse) items.push({ color: overlay.fitEllipse.color, dash: [5, 3], lines: [strings.fit], mark: "ellipse" });
  if (overlay.centroid) items.push({ color: "#F2B33D", dash: [], lines: [strings.centroid], mark: "cross" });
  if (roiVisible) {
    const lines = [strings.roi];
    if (showFullFrameRoiNote && strings.roiFullFrameNote) lines.push(strings.roiFullFrameNote);
    items.push({ color: "#6FA8F5", dash: [], lines, mark: "rect" });
  }
  if (bgRectsVisible) items.push({ color: BG_RECT_OVERLAY_COLOR, dash: [], lines: [strings.bgRect], mark: "rect" });
  if (suggestionVisible) items.push({ color: "#8FD3FF", dash: [5, 3], lines: [strings.suggestion], mark: "rect" });
  if (items.length === 0) return;

  const fontDisplay = 12;
  const fontPx = fontDisplay * pxScale;
  const pad = Math.max(6, fontDisplay * 0.55) * pxScale;
  const lineGap = Math.max(2, fontDisplay * 0.2) * pxScale;
  const swatch = Math.max(16, fontDisplay * 1.7) * pxScale;
  const hairline = Math.max(1, pxScale);
  const markWidth = Math.max(1.25, fontDisplay / 8) * pxScale;
  const cssW = canvasW / Math.max(1e-6, pxScale);
  const cssH = canvasH / Math.max(1e-6, pxScale);
  const maxBoxW = Math.max(cssW * 0.42, 280) * pxScale;
  const maxBoxH = Math.max(cssH * 0.34, 120) * pxScale;
  ctx.save();
  ctx.font = `600 ${fontPx}px "IBM Plex Mono", ui-monospace, monospace`;
  ctx.textBaseline = "middle";
  const maxTextW = Math.max(fontPx * 4, maxBoxW - pad - swatch - pad * 2);
  const prepared = items.map((item) => {
    const wrapped: string[] = [];
    for (const line of item.lines) {
      const parts = wrapCanvasText(ctx, line, maxTextW);
      if (parts.length <= 2) wrapped.push(...parts);
      else wrapped.push(parts[0], parts.slice(1).join(" "));
    }
    return { ...item, lines: wrapped.length > 0 ? wrapped : item.lines };
  });
  let textW = 0;
  let rows = 0;
  for (const item of prepared) {
    rows += item.lines.length;
    for (const line of item.lines) textW = Math.max(textW, ctx.measureText(line).width);
  }
  const rowH = fontPx + lineGap;
  const labeledW = pad + swatch + pad + textW + pad;
  const labeledH = pad + rows * rowH + pad * 0.2;
  const compact = cssW < 420 && (labeledW > maxBoxW || labeledH > maxBoxH);
  const gap = pad * 0.6;
  let boxW = labeledW;
  let boxH = labeledH;
  let chipVertical = false;
  if (compact) {
    boxW = pad + items.length * swatch + (items.length - 1) * gap + pad;
    boxH = pad + swatch + pad;
    if (boxW > maxBoxW || boxH > maxBoxH) {
      chipVertical = true;
      boxW = pad + swatch + pad;
      boxH = pad + items.length * swatch + (items.length - 1) * gap + pad;
    }
  }
  const { x, y } = legendCorner(overlay, view, canvasW, canvasH, pad, boxW, boxH);
  ctx.fillStyle = "rgba(7, 10, 15, 0.72)";
  ctx.strokeStyle = "rgba(31, 40, 51, 0.9)";
  ctx.lineWidth = hairline;
  ctx.fillRect(x, y, boxW, boxH);
  ctx.strokeRect(x + hairline * 0.5, y + hairline * 0.5, boxW - hairline, boxH - hairline);

  let cy = y + pad;
  prepared.forEach((item, i) => {
    if (compact) {
      const mx = chipVertical ? x + pad + swatch / 2 : x + pad + i * (swatch + gap) + swatch / 2;
      const itemCy = chipVertical ? y + pad + i * (swatch + gap) + swatch / 2 : y + pad + swatch / 2;
      strokeLegendMark(ctx, item, mx, itemCy, swatch, markWidth, pxScale);
      return;
    }
    const lx = x + pad;
    item.lines.forEach((line, lineIndex) => {
      cy += rowH / 2;
      if (lineIndex === 0) strokeLegendMark(ctx, item, lx + swatch / 2, cy, swatch, markWidth, pxScale);
      ctx.fillStyle = "#E7ECF4";
      ctx.fillText(line, lx + swatch + pad, cy);
      cy += rowH / 2;
    });
  });
  ctx.restore();
}

function drawOverlayCaption(
  ctx: CanvasRenderingContext2D,
  view: PixelView,
  canvasW: number,
  canvasH: number,
  pxScale: number,
  notes: readonly string[],
): void {
  if (notes.length === 0) return;
  const fontDisplay = 11;
  const fontPx = fontDisplay * pxScale;
  ctx.save();
  ctx.font = `500 ${fontPx}px "IBM Plex Mono", ui-monospace, monospace`;
  ctx.textBaseline = "top";
  const pad = Math.max(6, fontDisplay * 0.5) * pxScale;
  const hairline = Math.max(1, pxScale);
  const maxText = Math.max(32 * pxScale, canvasW - pad * 4);
  const lines: string[] = [];
  for (const note of notes) lines.push(...wrapCanvasText(ctx, note, maxText));
  const lineH = fontPx + Math.max(3, fontDisplay * 0.28) * pxScale;
  let textW = 0;
  for (const line of lines) textW = Math.max(textW, ctx.measureText(line).width);
  const boxW = Math.min(canvasW - pad * 2, pad + textW + pad);
  const boxH = pad + lines.length * lineH + pad * 0.35;
  if (boxH > canvasH * 0.42) {
    ctx.restore();
    return;
  }
  const x = pad;
  const y = canvasH - boxH - pad;
  ctx.fillStyle = "rgba(7, 10, 15, 0.72)";
  ctx.strokeStyle = "rgba(31, 40, 51, 0.9)";
  ctx.lineWidth = hairline;
  ctx.fillRect(x, y, boxW, boxH);
  ctx.strokeRect(x + hairline * 0.5, y + hairline * 0.5, boxW - hairline, boxH - hairline);
  ctx.fillStyle = "#E7ECF4";
  lines.forEach((line, i) => {
    ctx.fillText(line, x + pad, y + pad + i * lineH);
  });
  ctx.restore();
}

export function drawOverlay(
  ctx: CanvasRenderingContext2D,
  overlay: ImageOverlay,
  view: PixelView,
  canvasW: number,
  canvasH: number,
  pxScale: number,
  opts: DrawOverlayOptions = {},
): void {
  ctx.save();
  ctx.clearRect(0, 0, canvasW, canvasH);
  ctx.beginPath();
  ctx.rect(0, 0, canvasW, canvasH);
  ctx.clip();
  const sx = canvasW / Math.max(1, view.width);
  const sy = canvasH / Math.max(1, view.height);
  ctx.setTransform(sx, 0, 0, sy, -view.x0 * sx, -view.y0 * sy);
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  const viewSpan = Math.min(view.width, view.height);
  const strokes: OverlayStroke[] = [];
  const suggestion = overlay.suggestion;
  if (suggestion && roiBoundaryVisible(suggestion, view)) {
    const dash = [Math.max(6, viewSpan / 28), Math.max(4, viewSpan / 40)];
    strokes.push({
      color: "#8FD3FF",
      width: Math.max(1.1, viewSpan / 160),
      dash,
      paint: (c) => {
        c.strokeRect(suggestion.x0 + 0.5, suggestion.y0 + 0.5, suggestion.width - 1, suggestion.height - 1);
      },
    });
  }
  const roi = overlay.roi;
  if (roi && roiBoundaryVisible(roi, view)) {
    strokes.push({
      color: "#6FA8F5",
      width: Math.max(1.25, viewSpan / 140),
      dash: [],
      paint: (c) => {
        c.strokeRect(roi.x0 + 0.5, roi.y0 + 0.5, roi.width - 1, roi.height - 1);
      },
    });
    if (opts.roiHandles) drawRoiHandles(strokes, roi, viewSpan);
  }
  overlay.bgRects.forEach((rect, index) => {
    if (roiBoundaryVisible(rect, view)) {
      strokes.push({
        color: BG_RECT_OVERLAY_COLOR,
        width: Math.max(1.25, viewSpan / 140),
        dash: [],
        paint: (c) => {
          c.strokeRect(rect.x0 + 0.5, rect.y0 + 0.5, rect.width - 1, rect.height - 1);
        },
      });
      if (overlay.activeBgRectIndex === index) {
        drawRoiHandles(strokes, rect, viewSpan, "#E2C6FF");
      }
      return;
    }
    if (opts.offViewBgChevrons !== true) return;
    const chevron = offViewChevron(rect, view);
    if (!chevron) return;
    const arm = Math.max(6, viewSpan / 28);
    strokes.push({
      color: BG_RECT_OVERLAY_COLOR,
      width: Math.max(1.5, viewSpan / 120),
      dash: [],
      paint: (c) => {
        const nx = chevron.dx;
        const ny = chevron.dy;
        const len = Math.hypot(nx, ny) || 1;
        const ux = nx / len;
        const uy = ny / len;
        const px = -uy;
        const py = ux;
        c.beginPath();
        c.moveTo(chevron.x + ux * arm, chevron.y + uy * arm);
        c.lineTo(chevron.x - ux * arm * 0.4 + px * arm * 0.55, chevron.y - uy * arm * 0.4 + py * arm * 0.55);
        c.lineTo(chevron.x - ux * arm * 0.4 - px * arm * 0.55, chevron.y - uy * arm * 0.4 - py * arm * 0.55);
        c.closePath();
        c.stroke();
      },
    });
  });
  if (overlay.ellipse) {
    strokeOverlayEllipse(strokes, overlay.ellipse, []);
    drawEllipseAxes(strokes, overlay.ellipse);
  }
  if (overlay.fitEllipse) {
    const dash = [Math.max(6, viewSpan / 28), Math.max(4, viewSpan / 40)];
    strokeOverlayEllipse(strokes, overlay.fitEllipse, dash);
    if (!overlay.ellipse) drawEllipseAxes(strokes, overlay.fitEllipse);
  }
  if (overlay.centroid) {
    const arm = Math.max(4, viewSpan / 40);
    const cx = overlay.centroid.x;
    const cy = overlay.centroid.y;
    strokes.push({
      color: "#F2B33D",
      width: Math.max(1, arm / 8),
      dash: [],
      paint: (c) => {
        c.beginPath();
        c.moveTo(cx - arm, cy);
        c.lineTo(cx + arm, cy);
        c.moveTo(cx, cy - arm);
        c.lineTo(cx, cy + arm);
        c.stroke();
      },
    });
  }
  paintOverlayStrokes(ctx, strokes);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.restore();
  if (opts.legend) {
    drawOverlayLegend(ctx, overlay, view, canvasW, canvasH, pxScale, opts.legend, opts.showFullFrameRoiNote === true);
  }
  if (opts.caption !== false && opts.caption !== undefined) {
    const notes = typeof opts.caption === "string" ? [opts.caption] : [...opts.caption];
    drawOverlayCaption(ctx, view, canvasW, canvasH, pxScale, notes);
  }
}

export function samePixelView(a: PixelView, b: PixelView): boolean {
  return a.x0 === b.x0 && a.y0 === b.y0 && a.width === b.width && a.height === b.height;
}

export function blitStretchedGray(
  ctx: CanvasRenderingContext2D,
  pixels: Float32Array,
  srcW: number,
  srcH: number,
  view: PixelView,
  colorMap: ImageColorMap,
  stretch?: { lo: number; hi: number },
): { whitePoint: number } {
  const lut = colorMapLut(colorMap);
  const limits =
    stretch && Number.isFinite(stretch.lo) && Number.isFinite(stretch.hi) && stretch.hi > stretch.lo
      ? stretch
      : stretchLimits(sortedFiniteView(pixels, srcW, view), 0.01, 0.9999);
  const lo = limits.lo;
  const hi = limits.hi;
  const cacheHit =
    imagePreviewCache !== null &&
    imagePreviewCache.pixels === pixels &&
    imagePreviewCache.srcW === srcW &&
    imagePreviewCache.srcH === srcH &&
    samePixelView(imagePreviewCache.view, view) &&
    imagePreviewCache.bitmap.width === view.width &&
    imagePreviewCache.bitmap.height === view.height &&
    imagePreviewCache.colorMap === colorMap &&
    imagePreviewCache.lo === lo &&
    imagePreviewCache.hi === hi;
  if (!cacheHit) {
    const span = hi - lo;
    const img = ctx.createImageData(view.width, view.height);
    let dst = 0;
    for (let y = 0; y < view.height; y += 1) {
      const row = (view.y0 + y) * srcW + view.x0;
      for (let x = 0; x < view.width; x += 1) {
        const t = (pixels[row + x] - lo) / span;
        const gray = Number.isFinite(t) ? Math.max(0, Math.min(255, Math.round(t * 255))) : 0;
        if (lut) {
          const o = gray * 3;
          img.data[dst] = lut[o];
          img.data[dst + 1] = lut[o + 1];
          img.data[dst + 2] = lut[o + 2];
        } else {
          img.data[dst] = gray;
          img.data[dst + 1] = gray;
          img.data[dst + 2] = gray;
        }
        img.data[dst + 3] = 255;
        dst += 4;
      }
    }
    imagePreviewCache = { pixels, srcW, srcH, view, bitmap: img, colorMap, lo, hi, whitePoint: hi };
  }
  if (!imagePreviewCache) return { whitePoint: 1 };
  ctx.putImageData(imagePreviewCache.bitmap, 0, 0);
  return { whitePoint: imagePreviewCache.whitePoint };
}

export type PaintGrayPreviewInput = {
  canvas: HTMLCanvasElement;
  pixels: Float32Array;
  width: number;
  height: number;
  view: PixelView;
  colorMap: ImageColorMap;
  layout?: "card" | "thumb";
  overlay?: ImageOverlay | null;
  overlayCanvas?: HTMLCanvasElement | null;
  colorBar?: {
    ids: ColorBarElementIds;
    unit: string;
    marker?: { value: number; label: string };
  } | null;
  overlayOpts?: DrawOverlayOptions;
  stretch?: { lo: number; hi: number };
};

export function paintGrayPreview(input: PaintGrayPreviewInput): void {
  const { canvas, pixels, width, height, view, colorMap } = input;
  if (width <= 0 || height <= 0 || pixels.length === 0 || view.width <= 0 || view.height <= 0) return;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  if (canvas.width !== view.width || canvas.height !== view.height) {
    canvas.width = view.width;
    canvas.height = view.height;
  }
  canvas.style.imageRendering = view.width >= 256 || view.height >= 256 ? "auto" : "pixelated";
  if (input.layout === "thumb") {
    canvas.style.width = "64px";
    canvas.style.height = "64px";
    canvas.style.maxWidth = "64px";
    canvas.style.maxHeight = "64px";
  } else {
    fitCanvasLayout(canvas, view.width, view.height);
    imagePreviewLastLayout = { parentW: previewLayoutWidth(canvas), w: canvas.clientWidth, h: canvas.clientHeight };
    ensureImagePreviewObserver(canvas);
  }
  const { whitePoint } = blitStretchedGray(ctx, pixels, width, height, view, colorMap, input.stretch);
  if (input.colorBar) {
    layoutImageColorBar(canvas, colorMap, whitePoint, input.colorBar.unit, input.colorBar.ids, false, {
      marker: input.colorBar.marker,
    });
  }
  const overlay = input.overlay;
  const overlayCanvas = input.overlayCanvas;
  if (!overlay || !overlayCanvas) return;
  const { dpr, cssW, cssH } = sizeOverlayCanvas(overlayCanvas, canvas);
  imagePreviewLastLayout = { parentW: previewLayoutWidth(canvas), w: cssW, h: cssH };
  const overlayCtx = overlayCanvas.getContext("2d");
  if (!overlayCtx) return;
  overlayCtx.imageSmoothingEnabled = true;
  overlayCtx.imageSmoothingQuality = "high";
  drawOverlay(overlayCtx, overlay, view, overlayCanvas.width, overlayCanvas.height, dpr, input.overlayOpts ?? {});
}

export function clearImagePreviewCache(): void {
  imagePreviewCache = null;
}

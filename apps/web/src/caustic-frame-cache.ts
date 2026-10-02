// [UX-B] On-demand frame-render LRU. Pixels live here, never in CausticTabState.
// Each slot holds the raw view, the background-corrected view and the display
// background numbers under one key. When the budget is tight the raw view is
// dropped first so the corrected picture and the HG figure can stay.

import type { CausticRenderBackground, CausticRenderPayload } from "./caustic-worker.ts";

/** LRU ceiling for on-demand frame renders (raw + thumbnails). Options rule: named default. */
export const CAUSTIC_FRAME_RENDER_CACHE_BYTES = 64 * 1024 * 1024;

export type CausticFrameRenderKind = "raw" | "thumbnail";

export type CausticFrameRenderEntry = {
  kind: CausticFrameRenderKind;
  pixels: Float32Array;
  width: number;
  height: number;
  corrected: Float32Array | null;
  background: CausticRenderBackground | null;
};

type CacheSlot = CausticFrameRenderEntry & {
  key: string;
  rawBytes: number;
  correctedBytes: number;
  bytes: number;
  at: number;
};

export type CausticFrameRenderCache = {
  get(sourceFileId: string, pageIndex: number, kind: CausticFrameRenderKind): CausticFrameRenderEntry | null;
  getBackground(sourceFileId: string, pageIndex: number): CausticRenderBackground | null;
  putFrameRender(
    sourceFileId: string,
    pageIndex: number,
    payload: Exclude<CausticRenderPayload, { kind: "none" }>,
  ): void;
  /** Pin the displayed frame so prefetch thumbnails cannot evict it. */
  pin(sourceFileId: string, pageIndex: number, kind: CausticFrameRenderKind): void;
  unpin(): void;
  clear(): void;
  byteLength(): number;
  size(): number;
};

function frameRenderKey(sourceFileId: string, pageIndex: number, kind: CausticFrameRenderKind): string {
  return `${sourceFileId}\0${pageIndex}\0${kind}`;
}

function toEntry(slot: CacheSlot): CausticFrameRenderEntry {
  return {
    kind: slot.kind,
    pixels: slot.pixels,
    width: slot.width,
    height: slot.height,
    corrected: slot.corrected,
    background: slot.background,
  };
}

export function causticRenderViewPixels(
  entry: CausticFrameRenderEntry | null | undefined,
  showCorrected: boolean,
): Float32Array | null {
  if (!entry) return null;
  if (showCorrected) {
    if (entry.corrected && entry.corrected.length > 0) return entry.corrected;
    return entry.pixels.length > 0 ? entry.pixels : null;
  }
  if (entry.pixels.length > 0) return entry.pixels;
  return entry.corrected && entry.corrected.length > 0 ? entry.corrected : null;
}

export function createCausticFrameRenderCache(
  budgetBytes: number = CAUSTIC_FRAME_RENDER_CACHE_BYTES,
): CausticFrameRenderCache {
  const slots = new Map<string, CacheSlot>();
  let stamp = 0;
  let bytes = 0;
  let pinnedKey: string | null = null;

  const get = (
    sourceFileId: string,
    pageIndex: number,
    kind: CausticFrameRenderKind,
  ): CausticFrameRenderEntry | null => {
    const slot = slots.get(frameRenderKey(sourceFileId, pageIndex, kind));
    if (!slot) return null;
    stamp += 1;
    slot.at = stamp;
    return toEntry(slot);
  };

  const getBackground = (sourceFileId: string, pageIndex: number): CausticRenderBackground | null => {
    const raw = slots.get(frameRenderKey(sourceFileId, pageIndex, "raw"));
    if (raw?.background) return raw.background;
    const thumb = slots.get(frameRenderKey(sourceFileId, pageIndex, "thumbnail"));
    return thumb?.background ?? null;
  };

  const putFrameRender = (
    sourceFileId: string,
    pageIndex: number,
    payload: Exclude<CausticRenderPayload, { kind: "none" }>,
  ): void => {
    const key = frameRenderKey(sourceFileId, pageIndex, payload.kind);
    const rawBytes = payload.pixels.byteLength;
    const corrected = payload.corrected && payload.corrected.length > 0 ? payload.corrected : null;
    const correctedBytes = corrected ? corrected.byteLength : 0;
    const nextBytes = rawBytes + correctedBytes;
    const existing = slots.get(key);
    if (existing) bytes -= existing.bytes;
    stamp += 1;
    slots.set(key, {
      key,
      kind: payload.kind,
      pixels: payload.pixels,
      width: payload.width,
      height: payload.height,
      corrected,
      background: payload.background ?? null,
      rawBytes,
      correctedBytes,
      bytes: nextBytes,
      at: stamp,
    });
    bytes += nextBytes;
    const writtenAt = stamp;
    const skip = (slot: CacheSlot): boolean => slot.at === writtenAt || (pinnedKey !== null && slot.key === pinnedKey);
    while (bytes > budgetBytes && slots.size > 0) {
      let oldestRaw: CacheSlot | null = null;
      for (const slot of slots.values()) {
        if (skip(slot) || slot.rawBytes <= 0 || slot.correctedBytes <= 0) continue;
        if (!oldestRaw || slot.at < oldestRaw.at) oldestRaw = slot;
      }
      if (oldestRaw) {
        bytes -= oldestRaw.rawBytes;
        oldestRaw.pixels = new Float32Array(0);
        oldestRaw.rawBytes = 0;
        oldestRaw.bytes = oldestRaw.correctedBytes;
        continue;
      }
      if (slots.size <= 1) break;
      let oldest: CacheSlot | null = null;
      for (const slot of slots.values()) {
        if (skip(slot)) continue;
        if (!oldest || slot.at < oldest.at) oldest = slot;
      }
      if (!oldest) break;
      slots.delete(oldest.key);
      bytes -= oldest.bytes;
    }
  };

  return {
    get,
    getBackground,
    putFrameRender,
    pin(sourceFileId: string, pageIndex: number, kind: CausticFrameRenderKind): void {
      pinnedKey = frameRenderKey(sourceFileId, pageIndex, kind);
    },
    unpin(): void {
      pinnedKey = null;
    },
    clear(): void {
      slots.clear();
      bytes = 0;
      pinnedKey = null;
    },
    byteLength(): number {
      return bytes;
    },
    size(): number {
      return slots.size;
    },
  };
}

/** Shared workbench cache. Views read HG numbers from here; main.ts owns puts. */
export const causticFrameRenderCache = createCausticFrameRenderCache();

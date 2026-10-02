#!/usr/bin/env node
// O-9.2 performance measurement: 30 groups x 3 frames x 2048² uint16 observe path.
// Measures the observation function through the headless API (no TIFF decode, no worker transfer):
// this is the analysis cost, not the full browser path. Run on a quiet machine only.
// Run: node scripts/measure-caustic-o92.mjs

import { performance } from "node:perf_hooks";
import { buildCausticFrameObservation } from "../packages/api/src/index.ts";

const SIZE = 2048;
const GROUPS = 30;
const FRAMES_PER_GROUP = 3;
const LINEAR = {
  status: "linear",
  channel: "gray",
  bitDepth: 16,
  iccPresent: false,
  cameraLutKnown: true,
  detectorLinearityConfirmed: true,
  flatFieldStatus: "verified-negligible",
  source: "user",
};
const MAPPING = { swapXY: false, flipX: false, flipY: false, offsetXmm: 0, offsetYmm: 0, confirmed: true };
const CALIBRATION = { pixelPitchUmX: 3.45, pixelPitchUmY: 3.45 };

function gaussianPage(zMm, frameIndex) {
  const pixels = new Uint16Array(SIZE * SIZE);
  const cx = (SIZE - 1) / 2;
  const cy = (SIZE - 1) / 2;
  const sigma = 18 + 0.25 * Math.abs(zMm) + 0.01 * frameIndex;
  for (let y = 0; y < SIZE; y += 1) {
    for (let x = 0; x < SIZE; x += 1) {
      const dx = (x - cx) / sigma;
      const dy = (y - cy) / sigma;
      const value = 600 + 20000 * Math.exp(-0.5 * (dx * dx + dy * dy));
      pixels[y * SIZE + x] = Math.max(0, Math.min(65535, Math.round(value)));
    }
  }
  return pixels;
}

const heapBefore = process.memoryUsage().heapUsed;
const t0 = performance.now();
let peakHeap = heapBefore;

for (let g = 0; g < GROUPS; g += 1) {
  const zMm = -30 + (60 * g) / (GROUPS - 1);
  for (let f = 0; f < FRAMES_PER_GROUP; f += 1) {
    buildCausticFrameObservation({
      decoded: { pixels: gaussianPage(zMm, f), width: SIZE, height: SIZE, dtype: "uint16" },
      frameId: `g${g}:f${f}`,
      zMm,
      calibration: CALIBRATION,
      mapping: MAPPING,
      radiometry: LINEAR,
      background: { method: "none" },
      roi: "auto",
    });
    peakHeap = Math.max(peakHeap, process.memoryUsage().heapUsed);
  }
}

const wallS = (performance.now() - t0) / 1000;
const heapPeakMiB = (peakHeap - heapBefore) / (1024 * 1024);
const rssMiB = process.memoryUsage().rss / (1024 * 1024);

console.log(
  JSON.stringify(
    {
      oracle: "O-9.2",
      groups: GROUPS,
      framesPerGroup: FRAMES_PER_GROUP,
      frameSize: `${SIZE}²`,
      wallSeconds: wallS,
      heapDeltaMiB: heapPeakMiB,
      rssMiB,
      budgetWallSeconds: 300,
      budgetHeapMiB: 400,
    },
    null,
    2,
  ),
);

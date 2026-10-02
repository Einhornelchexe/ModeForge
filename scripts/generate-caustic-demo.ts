/**
 * Reproducible generator of the "realistic" caustic demo campaign.
 *
 * 512 x 512 px, pixel pitch 3.45 um, wavelength 1.064 um, 14 z planes x 3
 * repeats = 42 pages of a slightly elliptical, astigmatic Gaussian beam,
 * written as a 16-bit multi-page OME-TIFF (PhysicalSizeX/Y, one Plane with
 * PositionZ and one TiffData per page, the layout of the E2E fixtures).
 *
 * THE NOISE STREAM. There is exactly ONE fixed pseudo-random stream: mulberry32
 * seeded with 0x5c0c1, consumed strictly sequentially. No frame gets its own
 * seed, no seed was searched for, and no seed was chosen because of how a frame
 * or the campaign came out under the analysis: the seed above is the master
 * seed of the coupling-gate protocol (scripts/measure-recovery-coupling-null.ts)
 * and was fixed before this generator existed. If frames land on `review`, that
 * is the documented result of this stream and stays.
 *
 * Consumption order (the file is a function of the seed alone):
 *   for each page in writing order (z ascending, then repeat 0, 1, 2):
 *     1. centroid jitter in x:  0.3 px * N          (12 uniforms)
 *     2. centroid jitter in y:  0.3 px * N          (12 uniforms)
 *     3. for each pixel in row-major order (y outer, x inner):
 *        a. photon noise: a Poisson draw with the mean counts of the pixel
 *           (below 20 counts: Knuth's product of uniforms, an integer number
 *           of uniforms; from 20 counts: round(mean + sqrt(mean) * N), 12
 *           uniforms; 1 photo-electron per count)
 *        b. read noise: 6 counts * N                (12 uniforms)
 *   N is the Irwin-Hall normal of the fixtures (sum of 12 uniforms minus 6).
 * The sample is toUint16Count(poisson + read noise), the expression the
 * fixture writer applies too.
 *
 * Scene (all lengths in um unless stated). Beam radius along an axis a:
 *   w_a(z) = w0_a * sqrt(1 + ((z - z0_a) / zR_a)^2),  zR_a = pi * w0_a^2 / (M2_a * lambda)
 *   x: w0 = 60 um, M2 = 1.30, waist at z0 = +0.50 mm   (zR = 8.18 mm)
 *   y: w0 = 45 um, M2 = 1.45, waist at z0 = -0.50 mm   (zR = 4.12 mm)
 * Mean counts of a pixel: background + flat * A0 * w0x*w0y/(wx*wy)
 *   * exp(-2 dx^2/wx^2) * exp(-2 dy^2/wy^2), with the peak A0 = 30000 counts at
 * the waist (energy is conserved along z, so the peak falls with the area), the
 * background 120 counts, and a flat-field tilt of 0.5 % across x and 0.4 % across
 * y (at most 0.9 % at a corner, below 1 %) that multiplies the light.
 * The peak of the noisy data stays near 30000 counts, far below 65535.
 *
 * z planes in mm (14, symmetric about 0, ascending; the pages carry them as
 * PositionZ in um):
 *   -22 -18 -10 -6 -3.5 -2 -1 1 2 3.5 6 10 18 22
 * They were laid out from the design minimums of the fit (at least 4 near, 4 far
 * and 3 per side of the waist on each axis; near: |z - z0| <= zR, far: |z - z0|
 * >= 2 zR). A first draft of the list had only 3 far planes on x and was
 * replaced for that design reason alone; the noise stream never entered the
 * choice. Near planes x: 8
 * (-6 .. 6), y: 6 (-3.5 .. 3.5); far planes x: 4 (+-18, +-22), y: 6 (+-10, +-18,
 * +-22). The widest beam (y at 22 mm, w = 250 um) has sigma = 36 px, so six
 * sigma on each side still fit the frame.
 *
 *   node scripts/generate-caustic-demo.ts --out <file.tif> [--noise-free]
 *
 * `--noise-free` is a diagnostic: no photon noise, no read noise, no jitter
 * (background, tilt and rounding to counts stay). It is not the demo file.
 *
 * The TIFF/OME writer of the fixtures (writeCausticCampaignStack in
 * tests/e2e/fixtures/generate-fixtures.mjs) cannot be imported: it is not
 * exported, it is bound to the fixture directory and to the fixture's own scene,
 * and importing that module runs generateAll(), which rewrites every E2E
 * fixture file. The primitives that can be shared (mulberry32, the Irwin-Hall
 * normal, toUint16Count) are imported from tests/e2e/fixtures/caustic-stack.mjs.
 * The container layout below therefore repeats the fixture writer's layout
 * (classic little-endian TIFF, one strip per page, 10 tags on the first page
 * and 9 on the others, the OME-XML in ImageDescription of the first page).
 */

import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { irwinHallNormal, mulberry32, toUint16Count } from "../tests/e2e/fixtures/caustic-stack.mjs";

export const DEMO_SEED = 0x5c0c1;

/** The design of the demo beam; the measurement compares its fit against these numbers. */
export const DEMO_DESIGN = Object.freeze({
  width: 512,
  height: 512,
  pitchUm: 3.45,
  wavelengthUm: 1.064,
  repeats: 3,
  zMm: Object.freeze([-22, -18, -10, -6, -3.5, -2, -1, 1, 2, 3.5, 6, 10, 18, 22]),
  backgroundCounts: 120,
  peakCounts: 30000,
  readNoiseCounts: 6,
  jitterPx: 0.3,
  tiltX: 0.005,
  tiltY: 0.004,
  x: Object.freeze({ w0Um: 60, m2: 1.3, z0Mm: 0.5 }),
  y: Object.freeze({ w0Um: 45, m2: 1.45, z0Mm: -0.5 }),
});

const POISSON_KNUTH_LIMIT = 20;

type Axis = { w0Um: number; m2: number; z0Mm: number };

/** Beam radius (um) of one axis at z (mm). */
export function beamRadiusUm(axis: Axis, zMm: number, wavelengthUm: number): number {
  const zRUm = (Math.PI * axis.w0Um * axis.w0Um) / (axis.m2 * wavelengthUm);
  const dzUm = (zMm - axis.z0Mm) * 1000;
  return axis.w0Um * Math.sqrt(1 + (dzUm / zRUm) ** 2);
}

export type DemoStream = {
  uniform: () => number;
  normal: () => number;
};

export function createDemoStream(seed: number = DEMO_SEED): DemoStream {
  const uniform = mulberry32(seed);
  return { uniform, normal: irwinHallNormal(uniform) };
}

function poisson(mean: number, stream: DemoStream): number {
  if (!(mean > 0)) return 0;
  if (mean < POISSON_KNUTH_LIMIT) {
    const limit = Math.exp(-mean);
    let product = stream.uniform();
    let k = 0;
    while (product > limit) {
      k += 1;
      product *= stream.uniform();
    }
    return k;
  }
  return Math.max(0, Math.round(mean + Math.sqrt(mean) * stream.normal()));
}

export type DemoPage = { zIndex: number; repeat: number; samples: Uint16Array };

/** All pages, in writing order, from the one stream. */
export function synthesizeDemoPages(seed: number = DEMO_SEED, noiseFree = false): DemoPage[] {
  const d = DEMO_DESIGN;
  const stream = createDemoStream(seed);
  const cx = (d.width - 1) / 2;
  const cy = (d.height - 1) / 2;
  const pages: DemoPage[] = [];
  const ex = new Float64Array(d.width);
  const ey = new Float64Array(d.height);
  for (let zIndex = 0; zIndex < d.zMm.length; zIndex += 1) {
    const z = d.zMm[zIndex];
    const wx = beamRadiusUm(d.x, z, d.wavelengthUm);
    const wy = beamRadiusUm(d.y, z, d.wavelengthUm);
    const amplitude = (d.peakCounts * d.x.w0Um * d.y.w0Um) / (wx * wy);
    for (let repeat = 0; repeat < d.repeats; repeat += 1) {
      const jitterX = noiseFree ? 0 : d.jitterPx * stream.normal();
      const jitterY = noiseFree ? 0 : d.jitterPx * stream.normal();
      for (let x = 0; x < d.width; x += 1) {
        const dx = (x - cx - jitterX) * d.pitchUm;
        ex[x] = Math.exp((-2 * dx * dx) / (wx * wx));
      }
      for (let y = 0; y < d.height; y += 1) {
        const dy = (y - cy - jitterY) * d.pitchUm;
        ey[y] = Math.exp((-2 * dy * dy) / (wy * wy));
      }
      const samples = new Uint16Array(d.width * d.height);
      for (let y = 0; y < d.height; y += 1) {
        const tiltY = d.tiltY * ((y - cy) / cy);
        for (let x = 0; x < d.width; x += 1) {
          const flat = 1 + d.tiltX * ((x - cx) / cx) + tiltY;
          const mean = flat * (d.backgroundCounts + amplitude * ex[x] * ey[y]);
          const photons = noiseFree ? mean : poisson(mean, stream);
          const read = noiseFree ? 0 : d.readNoiseCounts * stream.normal();
          samples[y * d.width + x] = toUint16Count(photons + read);
        }
      }
      pages.push({ zIndex, repeat, samples });
    }
  }
  return pages;
}

// ---------------------------------------------------------------------------
// Container
// ---------------------------------------------------------------------------

const TAG = {
  imageWidth: 256,
  imageLength: 257,
  bitsPerSample: 258,
  compression: 259,
  photometric: 262,
  imageDescription: 270,
  stripOffsets: 273,
  samplesPerPixel: 277,
  rowsPerStrip: 278,
  stripByteCounts: 279,
};

export function omeXml(pages: readonly DemoPage[]): string {
  const d = DEMO_DESIGN;
  const planes = pages
    .map((page) => `<Plane TheZ="${page.zIndex}" TheT="${page.repeat}" TheC="0" PositionZ="${d.zMm[page.zIndex] * 1000}" PositionZUnit="µm"/>`)
    .join("");
  const tiffData = pages
    .map((page, ifd) => `<TiffData IFD="${ifd}" FirstZ="${page.zIndex}" FirstT="${page.repeat}" FirstC="0" PlaneCount="1"/>`)
    .join("");
  return `<?xml version="1.0" encoding="UTF-8"?>
<OME xmlns="http://www.openmicroscopy.org/Schemas/OME/2016-06">
  <Image ID="Image:0">
    <Pixels SizeX="${d.width}" SizeY="${d.height}" SizeZ="${d.zMm.length}" SizeT="${d.repeats}" SizeC="1" DimensionOrder="XYZCT"
      PhysicalSizeX="${d.pitchUm}" PhysicalSizeXUnit="µm" PhysicalSizeY="${d.pitchUm}" PhysicalSizeYUnit="µm">
      ${planes}
      ${tiffData}
    </Pixels>
  </Image>
</OME>`;
}

export function encodeOmeTiff(pages: readonly DemoPage[]): Buffer {
  const { width, height } = DEMO_DESIGN;
  const description = Buffer.from(`${omeXml(pages)}\0`, "utf8");
  const stripBytes = width * height * 2;
  const firstIfdBytes = 2 + 10 * 12 + 4;
  const otherIfdBytes = 2 + 9 * 12 + 4;
  const ifdOffsets: number[] = [];
  const stripOffsets: number[] = [];
  let offset = 8;
  for (let i = 0; i < pages.length; i += 1) {
    ifdOffsets.push(offset);
    offset += i === 0 ? firstIfdBytes : otherIfdBytes;
  }
  const descriptionOffset = offset;
  offset += description.length;
  for (let i = 0; i < pages.length; i += 1) {
    stripOffsets.push(offset);
    offset += stripBytes;
  }
  const file = Buffer.alloc(offset);
  file.write("II", 0, "ascii");
  file.writeUInt16LE(42, 2);
  file.writeUInt32LE(ifdOffsets[0], 4);
  file.set(description, descriptionOffset);
  for (let i = 0; i < pages.length; i += 1) {
    const base = ifdOffsets[i];
    file.writeUInt16LE(i === 0 ? 10 : 9, base);
    let p = base + 2;
    const entry = (tag: number, type: number, count: number, value: number): void => {
      file.writeUInt16LE(tag, p);
      file.writeUInt16LE(type, p + 2);
      file.writeUInt32LE(count, p + 4);
      if (type === 3 && count === 1) file.writeUInt16LE(value & 0xffff, p + 8);
      else file.writeUInt32LE(value >>> 0, p + 8);
      p += 12;
    };
    entry(TAG.imageWidth, 3, 1, width);
    entry(TAG.imageLength, 3, 1, height);
    entry(TAG.bitsPerSample, 3, 1, 16);
    entry(TAG.compression, 3, 1, 1);
    entry(TAG.photometric, 3, 1, 1);
    if (i === 0) entry(TAG.imageDescription, 2, description.length, descriptionOffset);
    entry(TAG.stripOffsets, 4, 1, stripOffsets[i]);
    entry(TAG.samplesPerPixel, 3, 1, 1);
    entry(TAG.rowsPerStrip, 3, 1, height);
    entry(TAG.stripByteCounts, 4, 1, stripBytes);
    file.writeUInt32LE(i + 1 < pages.length ? ifdOffsets[i + 1] : 0, p);
    const samples = pages[i].samples;
    for (let k = 0; k < samples.length; k += 1) file.writeUInt16LE(samples[k], stripOffsets[i] + k * 2);
  }
  return file;
}

/** The whole demo file as bytes; a function of the seed alone. */
export function generateDemoCampaign(seed: number = DEMO_SEED, noiseFree = false): Buffer {
  return encodeOmeTiff(synthesizeDemoPages(seed, noiseFree));
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

function isMainModule(): boolean {
  const scriptArgument = process.argv[1];
  if (scriptArgument === undefined) return false;
  try {
    return resolve(scriptArgument).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase();
  } catch {
    return false;
  }
}

if (isMainModule()) {
  const at = process.argv.indexOf("--out");
  const out = at >= 0 ? process.argv[at + 1] : undefined;
  if (out === undefined || out.startsWith("--")) {
    console.error("usage: node scripts/generate-caustic-demo.ts --out <file.tif>");
    process.exitCode = 2;
  } else {
    const bytes = generateDemoCampaign(DEMO_SEED, process.argv.includes("--noise-free"));
    mkdirSync(dirname(resolve(out)), { recursive: true });
    writeFileSync(out, bytes);
    const sha = createHash("sha256").update(bytes).digest("hex");
    console.log(`${out}: ${bytes.length} bytes, ${DEMO_DESIGN.zMm.length * DEMO_DESIGN.repeats} pages, seed 0x${DEMO_SEED.toString(16)}, sha256 ${sha}`);
  }
}

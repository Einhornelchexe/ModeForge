// Deterministic fixture generator for the analyzer E2E suite (S18f).
//
// Writes small, uncompressed grayscale 16-bit TIFF files into this directory,
// matching exactly the little-endian classic-TIFF subset the repo decoder
// supports (packages/image/src/decode.ts): single strip, Compression=1,
// PhotometricInterpretation=1 (BlackIsZero), BitsPerSample=16,
// SamplesPerPixel=1, RowsPerStrip=height, minimal 9-tag IFD.
//
// Plain ESM with node builtins only (no dependencies). Playwright's
// globalSetup spawns this script on demand (`node generate-fixtures.mjs`),
// so no binary is ever committed.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  CAUSTIC_C1_SYNTHESIS,
  gaussianCounts,
  synthesizeCausticStack,
  toUint16Count,
} from "./caustic-stack.mjs";

const FIXTURES_DIR = fileURLToPath(new URL(".", import.meta.url));

const TAGS = {
  imageWidth: 256,
  imageLength: 257,
  bitsPerSample: 258,
  compression: 259,
  photometric: 262,
  stripOffsets: 273,
  samplesPerPixel: 277,
  rowsPerStrip: 278,
  stripByteCounts: 279,
};

// Classic TIFF header (8 bytes) + IFD (2-byte count, 9 entries x 12 bytes,
// 4-byte next-IFD offset) + single strip of raw little-endian uint16 pixels.
function writeGray16Tiff(fileName, width, height, pixelAt) {
  const valueCount = width * height;
  const stripOffset = 8 + (2 + 9 * 12 + 4);
  const byteCount = valueCount * 2;
  const file = Buffer.alloc(stripOffset + byteCount);

  file.write("II", 0, "ascii"); // little-endian byte order
  file.writeUInt16LE(42, 2); // classic TIFF magic number
  file.writeUInt32LE(8, 4); // first IFD offset

  file.writeUInt16LE(9, 8); // IFD entry count
  let p = 10;
  const entry = (tag, type, value) => {
    file.writeUInt16LE(tag, p);
    file.writeUInt16LE(type, p + 2);
    file.writeUInt32LE(1, p + 4); // count = 1, value stored inline
    if (type === 3) file.writeUInt16LE(value & 0xffff, p + 8);
    else file.writeUInt32LE(value >>> 0, p + 8);
    p += 12;
  };
  entry(TAGS.imageWidth, 3, width);
  entry(TAGS.imageLength, 3, height);
  entry(TAGS.bitsPerSample, 3, 16);
  entry(TAGS.compression, 3, 1); // uncompressed
  entry(TAGS.photometric, 3, 1); // BlackIsZero grayscale
  entry(TAGS.stripOffsets, 4, stripOffset);
  entry(TAGS.samplesPerPixel, 3, 1);
  entry(TAGS.rowsPerStrip, 3, height); // single strip holds every row
  entry(TAGS.stripByteCounts, 4, byteCount);
  file.writeUInt32LE(0, p); // no next IFD

  for (let i = 0; i < valueCount; i += 1) {
    const x = i % width;
    const y = Math.floor(i / width);
    const value = toUint16Count(pixelAt(x, y));
    file.writeUInt16LE(value, stripOffset + i * 2);
  }

  writeFileSync(join(FIXTURES_DIR, fileName), file);
}

// Ramp scene for the robust-plane E2E test (S18e-C part B): the beam sits on
// a perfectly planar background (600 counts at x=0, +8 counts per x pixel, no
// noise). The four corner rectangles sample only the ramp, the robust-plane
// fit recovers the gradient, and subtracting it leaves the centred Gaussian.
function rampPixelAt(x, y) {
  return 600 + 8 * x + gaussianCounts(x, y, 31.5, 23.5, 3.5, 2.5, 20000, 0);
}

function generateAll() {
  mkdirSync(FIXTURES_DIR, { recursive: true });

  // Released scene: centered elliptical Gaussian. The 6-sigma check ellipse
  // needs >= 12*sigmaMajor+1 px inside the frame (CW-01 lesson), so sigma
  // 3.5 x 2.5 on 64x48 releases with margin (~20k
  // counts) over a flat ~800-count background with zero noise.
  writeGray16Tiff("gauss_released.tif", 64, 48, (x, y) => gaussianCounts(x, y, 31.5, 23.5, 3.5, 2.5, 20000, 800));

  // Suppressed scene: two equal Gaussian lobes (sigma 4 px, separated 24 px,
  // ~20k counts each) over the same background - stage B suppresses it.
  writeGray16Tiff("two_lobe_suppressed.tif", 64, 48, (x, y) =>
    gaussianCounts(x, y, 20, 23.5, 4, 4, 20000, 800) + gaussianCounts(x, y, 44, 23.5, 4, 4, 20000, 800),
  );

  // Ramp scene: the beam plus a linear background ramp (no noise).
  writeGray16Tiff("ramp_background.tif", 64, 48, rampPixelAt);

  // Matching uint16 dark frame for gauss_released.tif (S20 stage C): same
  // 64x48 geometry, photometric 1, flat low counts. A wrong-size sibling
  // drives the dimensions darkError path in the analyzer E2E suite.
  writeGray16Tiff("dark_flat.tif", 64, 48, () => 100);
  // This matching pedestal removes gauss_released.tif's complete 800-count
  // background, so the dark-frame analysis has distinguishable symmetry
  // values from the method-none run.
  writeGray16Tiff("dark_pedestal.tif", 64, 48, () => 800);
  writeGray16Tiff("dark_small.tif", 16, 12, () => 100);

  // Flat zero noise scene: constant background (500) + Gaussian beam.
  writeGray16Tiff("flat_zero_noise.tif", 64, 48, (x, y) => gaussianCounts(x, y, 31.5, 23.5, 3.5, 2.5, 20000, 500));

  writeCausticCampaignStack();
  writeCausticCampaignStack(CAUSTIC_C1_STACK);

  console.log(
    `[fixtures] wrote gauss_released.tif + two_lobe_suppressed.tif + ramp_background.tif + dark_flat.tif + dark_pedestal.tif + dark_small.tif + flat_zero_noise.tif + caustic_campaign_stack.tif + ${CAUSTIC_C1_STACK.fileName} -> ${FIXTURES_DIR}`,
  );
}

// Stage 5c C1 E2E (the fresh back-calculation path with a release): the same
// caustic as caustic_campaign_stack.tif, but with the six distinct exposures
// per plane the source-model check requires (MIN_DISTINCT_REPEAT_OBSERVATIONS,
// packages/caustic/src/recovery-coupling.ts) and a measurable noise scale.
//
// Three repeats are too few for that check, and the zero-noise rim of the
// three-repeat stack is never a measured noise scale (see the comment above
// writeCausticCampaignStack), so its frames carry no noise model. Here every
// pixel carries a flat pedestal plus zero-mean read noise from one seeded
// stream: the corner reference of the auto background measures a real robust
// scale, so every frame gets its noise model (noise.available) and the six
// exposures of a plane differ by their own noise - six observations, not one
// image filed six times. The beam is round and axis-aligned (uncoupled), and
// a rectangular ROI keeps a separable profile separable, so the measured
// cross moments scatter around zero and nothing couples the two axes.
//
// Why seed 1, stated here rather than hidden: the seed was chosen under the
// earlier coupling check (a bootstrap over the six exposures per plane), which
// read "coupled" on pure, uncoupled noise in roughly one realisation of ten (an
// emulation on zero-mean noise, 12 planes x 6 frames, gave 19 of 200). Seed
// 0x5c0c1, tried first, was such a realisation; seeds 1 to 8 read compatible,
// and seed 1 was the first of them. The check was then replaced by the
// calibrated plane sign-flip test (packages/caustic/src/recovery-coupling.ts,
// about 5 % false alarms on uncoupled noise), under which seed 0x5c0c1 and
// seed 1 both read compatible. Seed 1 stays so the fixture bytes, and with
// them the pinned outputs, do not move; the fixture never depended on the
// check being tuned for it.
const CAUSTIC_C1_STACK = {
  fileName: "caustic_campaign_stack_c1.tif",
  ...CAUSTIC_C1_SYNTHESIS,
  noiseSeed: 1,
};

// Pack 1 caustic E2E: 12 z groups x 3 repeats, 256² uint16, OME-unique mapping.
//
// A genuine Gaussian caustic: sigma(z) = sigma0 * sqrt(1 + ((z - zWaist) /
// zR) ** 2) (1C-D fixture fix). The earlier version clamped every one of the
// twelve z groups to the same 16 px floor (a flat, non-physical "caustic"),
// so the quadratic fit degenerated (a <= 0, w0/z0/M2 not finite) and crashed
// the fit view - the fixture bug this generator now fixes.
//
// sigma0 = 8 px at the 3.45 um pitch below gives a waist radius w0 = 2 *
// sigma0 * pitch = 55.2 um = 0.0552 mm; z_R = 6 mm puts
// M2 = pi * w0^2 / (wavelength * z_R) at the caustic tab's default 1.064 um
// wavelength (apps/web/src/views/caustic.ts) at ~1.4995 - inside the
// 1.2..1.6 band this fixture targets. The twelve planes sit at
// +-{0.2, 0.5, 0.8} z_R (near, |z - z0| <= z_R) and +-{2.0, 2.1, 2.2} z_R
// (far, |z - z0| >= 2 z_R) around the waist z0 = 0 mm: 6 near, 6 far, 6 on
// each side of the waist, all comfortably past the ready-design minimums
// (>= 10 groups, >= 4 near, >= 4 far, >= 3 per side -
// packages/caustic/src/fit.ts READY_MIN_*). The farthest plane (2.2 z_R)
// reaches sigma = 19.33 px; 6 * sigma = 116 px and 12 * sigma + 1 = 233 px
// both clear the 256 px frame with margin (the CW-01 boundary rule already
// used by the other scenes in this file).
//
// The flat background level is 0, not the previous 80: with no injected
// pixel noise the background rim has zero scatter, so
// buildCausticFrameObservation's noise scale can never be a real measurement
// (scaleSource stays the dtype floor or "zero", never "mad"/"iqr" -
// packages/image/src/frame-null.ts noiseScaleIsMeasured), so its auto ROI
// always falls back to the full 256x256 frame and every plane's status caps
// at "review", never "usable" (Plan v6 §6.3) - independent of anything
// chosen above, and true regardless of the background level. A non-zero
// pedestal spread over that full-frame ROI would still carry weight in
// every group's second moment, and that weight is relatively far larger for
// the small near-waist frames than for the large far ones - exactly the
// curvature this fixture needs to recover would be biased away. A
// background of exactly 0 carries no weight in that moment regardless of
// ROI size, so the measured s(z) stays a clean hyperbola even off the full
// frame. (Injecting real per-pixel noise to let suggestCausticRoi measure a
// scale and stop falling back was tried and rolled back: at an amplitude
// small enough not to bias the quadratic fit, the beam's own Gaussian tail
// past the suggested ROI is still large enough to trip the outer-signal
// ring gate (§3.2) on every frame - an honest reading of a real,
// untruncated Gaussian profile, not a fixture defect - and at an amplitude
// large enough to swamp that tail, the same noise measurably biased s(z)
// and broke the design/lack-of-fit gates instead. "review", not "usable",
// is the ceiling this fixture can reach without either faking the
// profile's tail or degrading the fit; tests/e2e/caustic.spec.ts scopes its
// status-pill assertion to the two axis-fit pills accordingly. In short: a
// zero-variance rim can never be measured as a real noise scale, so the auto
// ROI stays full-frame and the campaign plane status is capped at "review"
// by design (Plan v6 §6.3) - accepted, not a defect - and the handoff specs
// in caustic.spec.ts deliberately drive the review path (the
// caustic-review-confirm override checkbox), not the auto path, to match.
//
// The same writer also produces the C1 stack (writeCausticCampaignStackC1
// below) from the same caustic: only the repeat count, a flat pedestal and a
// seeded read noise differ. With every option at its default it writes
// caustic_campaign_stack.tif exactly as before, byte for byte.
function writeCausticCampaignStack({
  fileName = "caustic_campaign_stack.tif",
  repeats = 3,
  pedestalCounts = 0,
  noiseSigmaCounts = 0,
  noiseSeed = 0,
} = {}) {
  // The page synthesis lives in caustic-stack.mjs, shared with the coupling-gate
  // measurement; this function only lays the pages out in a file.
  const { width, height, zMm, pages } = synthesizeCausticStack({ repeats, pedestalCounts, noiseSigmaCounts, noiseSeed });

  const planes = pages
    .map(
      (page) =>
        `<Plane TheZ="${page.zIndex}" TheT="${page.t}" TheC="0" PositionZ="${zMm[page.zIndex] * 1000}" PositionZUnit="µm"/>`,
    )
    .join("");
  const tiffData = pages
    .map((page, ifd) => `<TiffData IFD="${ifd}" FirstZ="${page.zIndex}" FirstT="${page.t}" FirstC="0" PlaneCount="1"/>`)
    .join("");
  const omeXml = `<?xml version="1.0" encoding="UTF-8"?>
<OME xmlns="http://www.openmicroscopy.org/Schemas/OME/2016-06">
  <Image ID="Image:0">
    <Pixels SizeX="${width}" SizeY="${height}" SizeZ="${zMm.length}" SizeT="${repeats}" SizeC="1" DimensionOrder="XYZCT"
      PhysicalSizeX="3.45" PhysicalSizeXUnit="µm" PhysicalSizeY="3.45" PhysicalSizeYUnit="µm">
      ${planes}
      ${tiffData}
    </Pixels>
  </Image>
</OME>`;

  const descBytes = Buffer.from(`${omeXml}\0`, "utf8");
  const stripBytes = width * height * 2;
  const ifdBytes = 2 + 10 * 12 + 4;
  const ifdOtherBytes = 2 + 9 * 12 + 4;
  const pageCount = pages.length;
  const ifdOffsets = [];
  const stripOffsets = [];
  let offset = 8;
  for (let i = 0; i < pageCount; i += 1) {
    ifdOffsets.push(offset);
    offset += i === 0 ? ifdBytes : ifdOtherBytes;
  }
  const descOffset = offset;
  offset += descBytes.length;
  for (let i = 0; i < pageCount; i += 1) {
    stripOffsets.push(offset);
    offset += stripBytes;
  }
  const file = Buffer.alloc(offset);

  file.write("II", 0, "ascii");
  file.writeUInt16LE(42, 2);
  file.writeUInt32LE(ifdOffsets[0], 4);

  const writeIfd = (ifdIndex) => {
    const base = ifdOffsets[ifdIndex];
    const entryCount = ifdIndex === 0 ? 10 : 9;
    file.writeUInt16LE(entryCount, base);
    let p = base + 2;
    const entry = (tag, type, count, value) => {
      file.writeUInt16LE(tag, p);
      file.writeUInt16LE(type, p + 2);
      file.writeUInt32LE(count, p + 4);
      if (type === 3 && count === 1) file.writeUInt16LE(value & 0xffff, p + 8);
      else file.writeUInt32LE(value >>> 0, p + 8);
      p += 12;
    };
    entry(TAGS.imageWidth, 3, 1, width);
    entry(TAGS.imageLength, 3, 1, height);
    entry(TAGS.bitsPerSample, 3, 1, 16);
    entry(TAGS.compression, 3, 1, 1);
    entry(TAGS.photometric, 3, 1, 1);
    if (ifdIndex === 0) {
      entry(270, 2, descBytes.length, descOffset);
    }
    entry(TAGS.stripOffsets, 4, 1, stripOffsets[ifdIndex]);
    entry(TAGS.samplesPerPixel, 3, 1, 1);
    entry(TAGS.rowsPerStrip, 3, 1, height);
    entry(TAGS.stripByteCounts, 4, 1, stripBytes);
    const next = ifdIndex + 1 < pages.length ? ifdOffsets[ifdIndex + 1] : 0;
    file.writeUInt32LE(next, p);
  };

  file.set(descBytes, descOffset);

  for (let i = 0; i < pages.length; i += 1) {
    writeIfd(i);
    const page = pages[i];
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const value = toUint16Count(page.pixelAt(x, y));
        file.writeUInt16LE(value, stripOffsets[i] + (y * width + x) * 2);
      }
    }
  }

  writeFileSync(join(FIXTURES_DIR, fileName), file);
}

generateAll();

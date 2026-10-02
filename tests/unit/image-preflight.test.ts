import assert from "node:assert/strict";
import test from "node:test";
import { preflightImageFile } from "../../packages/image/src/preflight.ts";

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

type TiffPageSpec = {
  width: number;
  height: number;
  compression: number;
  tiled?: boolean;
};

function buildMultipageTiff(pages: readonly TiffPageSpec[]): Uint8Array {
  const ifdSizes = pages.map((page) => 2 + (page.tiled ? 10 : 9) * 12 + 4);
  const ifdOffsets: number[] = [];
  let cursor = 8;
  for (const size of ifdSizes) {
    ifdOffsets.push(cursor);
    cursor += size;
  }
  const stripOffsets: number[] = [];
  for (const page of pages) {
    stripOffsets.push(cursor);
    cursor += page.width * page.height * 2;
  }
  const buffer = new Uint8Array(cursor);
  const view = new DataView(buffer.buffer);
  buffer[0] = 0x49;
  buffer[1] = 0x49;
  view.setUint16(2, 42, true);
  view.setUint32(4, ifdOffsets[0], true);

  pages.forEach((page, pageIndex) => {
    const ifdOffset = ifdOffsets[pageIndex];
    const entryCount = page.tiled ? 10 : 9;
    view.setUint16(ifdOffset, entryCount, true);
    let p = ifdOffset + 2;
    const entry = (tag: number, type: number, value: number) => {
      view.setUint16(p, tag, true);
      view.setUint16(p + 2, type, true);
      view.setUint32(p + 4, 1, true);
      if (type === 3) view.setUint16(p + 8, value, true);
      else view.setUint32(p + 8, value, true);
      p += 12;
    };
    entry(TAGS.imageWidth, 3, page.width);
    entry(TAGS.imageLength, 3, page.height);
    entry(TAGS.bitsPerSample, 3, 16);
    entry(TAGS.compression, 3, page.compression);
    entry(TAGS.photometric, 3, 1);
    entry(TAGS.stripOffsets, 4, stripOffsets[pageIndex]);
    entry(TAGS.samplesPerPixel, 3, 1);
    entry(TAGS.rowsPerStrip, 3, page.height);
    entry(TAGS.stripByteCounts, 4, page.width * page.height * 2);
    if (page.tiled) entry(322, 4, 256);
    const next = pageIndex + 1 < pages.length ? ifdOffsets[pageIndex + 1] : 0;
    view.setUint32(ifdOffset + 2 + entryCount * 12, next, true);
  });
  return buffer;
}

test("preflight reports multipage TIFF page count without retaining pixels", () => {
  const tiff = buildMultipageTiff([
    { width: 32, height: 24, compression: 1 },
    { width: 32, height: 24, compression: 1 },
    { width: 32, height: 24, compression: 1 },
  ]);
  const result = preflightImageFile(tiff, "stack.tif");
  assert.equal(result.format, "tiff");
  assert.equal(result.pageCount, 3);
  assert.equal(result.pages.length, 3);
  assert.ok(result.pages.every((page) => page.blockers.length === 0));
});

test("preflight collects compression and tile blockers per page", () => {
  const tiff = buildMultipageTiff([
    { width: 16, height: 16, compression: 1 },
    { width: 16, height: 16, compression: 5 },
    { width: 16, height: 16, compression: 1, tiled: true },
  ]);
  const result = preflightImageFile(tiff, "mixed.tif");
  assert.equal(result.pageCount, 3);
  assert.equal(result.pages[0].blockers.length, 0);
  assert.ok(result.pages[1].blockers.some((b) => b.includes("compressed")));
  assert.ok(result.pages[2].blockers.some((b) => b.includes("tiled")));
});

import { readOmeXml, type OmeMapping, type ReadOmeXmlOptions } from "./ome.ts";

export type ImagePreflightPage = {
  pageIndex: number;
  blockers: string[];
};

export type ImagePreflightResult = {
  fileName: string;
  format: "tiff" | "png" | "unknown";
  pageCount: number;
  pages: ImagePreflightPage[];
  ome: OmeMapping;
  warnings: string[];
};

type TiffEntry = { type: number; count: number; valueOffset: number };
type TiffIfd = Map<number, TiffEntry>;

// Header-only IFD walk duplicated from decode.ts (helpers there are not exported).
// decodeImageFile would decode every pixel; preflight only needs tag metadata.
function readIfd(view: DataView, offset: number, little: boolean): { ifd: TiffIfd; next: number } | null {
  if (offset + 2 > view.byteLength) return null;
  const count = view.getUint16(offset, little);
  if (offset + 2 + count * 12 + 4 > view.byteLength) return null;
  const ifd: TiffIfd = new Map();
  for (let i = 0; i < count; i += 1) {
    const base = offset + 2 + i * 12;
    ifd.set(view.getUint16(base, little), {
      type: view.getUint16(base + 2, little),
      count: view.getUint32(base + 4, little),
      valueOffset: base + 8,
    });
  }
  return { ifd, next: view.getUint32(offset + 2 + count * 12, little) };
}

function first(view: DataView, ifd: TiffIfd, tag: number, little: boolean, fallback?: number): number | undefined {
  const entry = ifd.get(tag);
  if (!entry || entry.count < 1) return fallback;
  const at = entry.count <= 4 && entry.type !== 2 ? entry.valueOffset : view.getUint32(entry.valueOffset, little);
  if (entry.type === 3) return view.getUint16(at, little);
  if (entry.type === 4) return view.getUint32(at, little);
  return fallback;
}

function collectTiffPageBlockers(view: DataView, ifd: TiffIfd, little: boolean): string[] {
  const blockers: string[] = [];
  const compression = first(view, ifd, 259, little, 1);
  if (compression !== 1) blockers.push(`TIFF: compressed data (Compression=${compression}) is not supported - export uncompressed`);
  if (ifd.has(322) || ifd.has(323)) blockers.push("TIFF: tiled layout is not supported - export with strips");
  const planar = first(view, ifd, 284, little, 1);
  if (planar !== 1) blockers.push(`TIFF: planar configuration ${planar} is not supported`);
  const orientationEntry = ifd.get(274);
  if (orientationEntry !== undefined) {
    const orientation = first(view, ifd, 274, little, 1);
    if (orientation !== 1) blockers.push(`TIFF: orientation ${orientation} is not supported - export with orientation 1 (top-left)`);
  }
  return blockers;
}

function preflightTiff(bytes: Uint8Array, fileName: string, omeOptions: ReadOmeXmlOptions): ImagePreflightResult {
  const warnings: string[] = [];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const little = bytes[0] === 0x49;
  if (view.getUint16(2, little) !== 42) {
    return {
      fileName,
      format: "unknown",
      pageCount: 0,
      pages: [],
      ome: { kind: "absent" },
      warnings: ["TIFF: bad magic number (expected 42)"],
    };
  }

  const pages: ImagePreflightPage[] = [];
  let offset = view.getUint32(4, little);
  let guard = 0;
  while (offset !== 0 && guard < 512) {
    const parsed = readIfd(view, offset, little);
    if (!parsed) break;
    pages.push({ pageIndex: pages.length, blockers: collectTiffPageBlockers(view, parsed.ifd, little) });
    offset = parsed.next;
    guard += 1;
  }

  // The header-only path uses the same OME reader as the decoder, so an
  // ImageDescription past the byte cap is REJECTED here too and never reaches
  // the campaign as a short, confident frame table (F-10).
  const ome = readOmeXml(bytes, omeOptions);
  if (ome.kind === "ambiguous" && ome.requiresChannelSelection) {
    warnings.push(ome.reason);
  }

  return {
    fileName,
    format: "tiff",
    pageCount: pages.length,
    pages,
    ome,
    warnings,
  };
}

function preflightPng(bytes: Uint8Array, fileName: string): ImagePreflightResult {
  return {
    fileName,
    format: "png",
    pageCount: 1,
    pages: [{ pageIndex: 0, blockers: [] }],
    ome: { kind: "absent" },
    warnings: [],
  };
}

/** Inspect image headers without decoding or retaining pixel data. */
export function preflightImageFile(
  bytes: Uint8Array | ArrayBuffer,
  fileName: string,
  omeOptions: ReadOmeXmlOptions = {},
): ImagePreflightResult {
  const data = bytes instanceof ArrayBuffer ? new Uint8Array(bytes) : bytes;
  if (data.length >= 4 && ((data[0] === 0x49 && data[1] === 0x49) || (data[0] === 0x4d && data[1] === 0x4d))) {
    return preflightTiff(data, fileName, omeOptions);
  }
  if (data.length >= 8 && data[0] === 0x89 && data[1] === 0x50 && data[2] === 0x4e && data[3] === 0x47) {
    return preflightPng(data, fileName);
  }
  return {
    fileName,
    format: "unknown",
    pageCount: 0,
    pages: [],
    ome: { kind: "absent" },
    warnings: ["unsupported file: neither a TIFF (II/MM) nor a PNG signature was found"],
  };
}

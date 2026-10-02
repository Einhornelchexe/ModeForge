/** Pinned default (named option; later stages may raise this ceiling on the same engine). */
export const OME_XML_MAX_BYTES_DEFAULT = 1024 * 1024;

export type ReadOmeXmlOptions = {
  maxBytes?: number;
};

export type OmeFrameMapping = {
  ifd: number;
  z: number;
  t: number;
  c: number;
  zMm: number;
  groupId?: string;
};

/**
 * `derived` carries a complete frame table like `unique`, but part of its z
 * column is a declaration rather than a measurement: either the z values were
 * computed from `Pixels/@PhysicalSizeZ` and the plane index instead of read
 * from `Plane/@PositionZ` (a nominal step, not a measured stage position), or
 * the planes carry a `PositionZ` without a unit and were read in micrometres
 * - the lateral unit is never the axial unit (H-02). Either way the UI must
 * present the suggestion as derived and have the operator confirm it before
 * the campaign runs (F-03); `reason` names which case applies.
 */
export type OmeMapping =
  | { kind: "absent" }
  | { kind: "unique"; frames: OmeFrameMapping[]; physicalSizeXmm?: number; physicalSizeYmm?: number }
  | {
      kind: "derived";
      frames: OmeFrameMapping[];
      physicalSizeXmm?: number;
      physicalSizeYmm?: number;
      /** Why the z column is derived, for the confirmation prompt. */
      reason: string;
    }
  | { kind: "ambiguous"; reason: string; requiresChannelSelection?: boolean };

type TiffEntry = { type: number; count: number; valueOffset: number };
type TiffIfd = Map<number, TiffEntry>;

const MAX_NESTING = 16;
const MAX_ATTR_VALUE_BYTES = 4096;
const ALLOWED_ENTITIES = new Set(["amp", "lt", "gt", "quot", "apos"]);

// Minimal IFD walk duplicated from decode.ts (helpers there are not exported).
function readIfd(view: DataView, offset: number, little: boolean): { ifd: TiffIfd; next: number } | null {
  if (offset + 2 > view.byteLength) return null;
  const count = view.getUint16(offset, little);
  if (offset + 2 + count * 12 + 4 > view.byteLength) return null;
  const ifd: TiffIfd = new Map();
  for (let i = 0; i < count; i += 1) {
    const base = offset + 2 + i * 12;
    const tag = view.getUint16(base, little);
    const type = view.getUint16(base + 2, little);
    const valueCount = view.getUint32(base + 4, little);
    ifd.set(tag, { type, count: valueCount, valueOffset: base + 8 });
  }
  const next = view.getUint32(offset + 2 + count * 12, little);
  return { ifd, next };
}

function tiffAscii(
  view: DataView,
  entry: TiffEntry,
  little: boolean,
  maxChars: number,
): { text: string; byteLength: number } {
  const readCount = Math.min(entry.count, maxChars);
  if (readCount === 0) return { text: "", byteLength: 0 };
  const start = entry.count <= 4 ? entry.valueOffset : view.getUint32(entry.valueOffset, little);
  if (start + readCount > view.byteLength) return { text: "", byteLength: 0 };
  const bytes = new Uint8Array(readCount);
  let length = 0;
  for (let i = 0; i < readCount; i += 1) {
    const code = view.getUint8(start + i);
    if (code === 0) break;
    bytes[length] = code;
    length += 1;
  }
  return { text: new TextDecoder().decode(bytes.subarray(0, length)), byteLength: length };
}

type ExtractedDescription = { xml: string } | { error: string } | null;

/**
 * Pull the OME-XML out of ImageDescription.
 *
 * The cap is a REJECTION, not a truncation: a description that runs past
 * `maxBytes` used to be cut mid-document, which produced a short Plane and
 * TiffData list and therefore a confident `unique` mapping over fewer frames
 * than the file actually holds (F-10). One byte past the cap is read on
 * purpose so the overflow can be told apart from an exactly-sized document.
 */
function extractImageDescription(bytes: Uint8Array, maxBytes: number): ExtractedDescription {
  if (bytes.length < 8) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const little = bytes[0] === 0x49;
  if (view.getUint16(2, little) !== 42) return null;
  let offset = view.getUint32(4, little);
  let guard = 0;
  while (offset !== 0 && guard < 512) {
    const parsed = readIfd(view, offset, little);
    if (!parsed) return null;
    const description = parsed.ifd.get(270);
    if (description && description.type === 2) {
      const read = tiffAscii(view, description, little, maxBytes + 1);
      if (!(read.text.startsWith("<?xml") && read.text.includes("OME"))) return null;
      if (read.byteLength > maxBytes) return { error: `OME XML exceeds ${maxBytes} bytes` };
      return { xml: read.text };
    }
    offset = parsed.next;
    guard += 1;
  }
  return null;
}

function scanRejections(xml: string): string | null {
  const upper = xml.toUpperCase();
  if (upper.includes("<!DOCTYPE")) return "OME XML: DOCTYPE is not allowed";
  if (upper.includes("<!ENTITY")) return "OME XML: ENTITY declarations are not allowed";
  for (let i = 0; i < xml.length; i += 1) {
    if (xml[i] !== "&") continue;
    const semi = xml.indexOf(";", i + 1);
    if (semi < 0) return "OME XML: malformed entity reference";
    const ref = xml.slice(i + 1, semi);
    if (ref.startsWith("#")) return "OME XML: numeric character references are not allowed";
    if (!ALLOWED_ENTITIES.has(ref)) return `OME XML: unsupported entity &${ref};`;
    i = semi;
  }
  return null;
}

type XmlAttrs = Record<string, string>;

function parseAttributes(source: string, start: number, end: number): { attrs: XmlAttrs; error?: string } {
  const attrs: XmlAttrs = {};
  let i = start;
  while (i < end) {
    while (i < end && /\s/.test(source[i])) i += 1;
    if (i >= end) break;
    const nameStart = i;
    while (i < end && /[^\s=/>]/.test(source[i])) i += 1;
    const name = source.slice(nameStart, i);
    while (i < end && /\s/.test(source[i])) i += 1;
    if (i >= end || source[i] !== "=") return { attrs, error: `OME XML: malformed attribute ${name}` };
    i += 1;
    while (i < end && /\s/.test(source[i])) i += 1;
    if (i >= end) return { attrs, error: "OME XML: truncated attribute value" };
    const quote = source[i];
    if (quote !== '"' && quote !== "'") return { attrs, error: "OME XML: attribute value must be quoted" };
    i += 1;
    const valueStart = i;
    while (i < end && source[i] !== quote) i += 1;
    if (i >= end) return { attrs, error: "OME XML: unterminated attribute value" };
    const rawValue = source.slice(valueStart, i);
    i += 1;
    const encoded = new TextEncoder().encode(rawValue);
    if (encoded.length > MAX_ATTR_VALUE_BYTES) {
      return { attrs, error: `OME XML: attribute value exceeds ${MAX_ATTR_VALUE_BYTES} bytes` };
    }
    attrs[name] = rawValue;
  }
  return { attrs };
}

/**
 * Read a numeric attribute, or `undefined` when it declares nothing.
 *
 * `Number("")` and `Number("   ")` are both a finite `0`, so an attribute that
 * is present but EMPTY used to invent a value where the file has a gap:
 * `PositionZ=""` was read as a MEASURED stage position of exactly zero and did
 * not even ask for the confirmation an assumption needs (H-02). The same trap
 * sat on every numeric attribute of this parser - an empty `PhysicalSizeX` was
 * a pixel pitch of zero millimetres, an empty `PlaneCount` a TiffData entry
 * mapping no IFD at all. An empty (or whitespace-only) spelling therefore
 * counts exactly like an absent attribute, so the call site's own default, or
 * its fallback path, speaks instead of a silently invented zero.
 */
function attributeNumber(attrs: XmlAttrs, ...names: string[]): number | undefined {
  for (const name of names) {
    const raw = attrs[name];
    if (raw === undefined) continue;
    const text = raw.trim();
    if (text.length === 0) continue;
    return Number(text);
  }
  return undefined;
}

type PixelsInfo = {
  sizeX: number;
  sizeY: number;
  sizeZ: number;
  sizeC: number;
  sizeT: number;
  physicalSizeX?: number;
  physicalSizeXUnit?: string;
  physicalSizeY?: number;
  physicalSizeYUnit?: string;
  physicalSizeZ?: number;
  physicalSizeZUnit?: string;
};

type PlaneInfo = { theZ: number; theC: number; theT: number; positionZ?: number; positionZUnit?: string };
type TiffDataInfo = { ifd: number; firstZ: number; firstT: number; firstC: number; planeCount: number };

function parseOmeXml(xml: string): { pixels?: PixelsInfo; planes: PlaneInfo[]; tiffData: TiffDataInfo[]; error?: string } {
  const rejection = scanRejections(xml);
  if (rejection) return { planes: [], tiffData: [], error: rejection };

  let pixels: PixelsInfo | undefined;
  const planes: PlaneInfo[] = [];
  const tiffData: TiffDataInfo[] = [];
  let pixelsCount = 0;
  let imageCount = 0;
  let depth = 0;
  let i = 0;
  while (i < xml.length) {
    const lt = xml.indexOf("<", i);
    if (lt < 0) break;
    if (xml[lt + 1] === "?") {
      const close = xml.indexOf("?>", lt + 2);
      if (close < 0) return { planes, tiffData, error: "OME XML: unterminated processing instruction" };
      i = close + 2;
      continue;
    }
    if (xml[lt + 1] === "!") {
      // A comment ends at "-->" and a CDATA section at "]]>", never at the
      // first ">" - commented-out markup that contained a ">" used to leak
      // back into the parse as if it were live (F-27). DOCTYPE and ENTITY are
      // already refused by scanRejections above.
      if (xml.startsWith("<!--", lt)) {
        const close = xml.indexOf("-->", lt + 4);
        if (close < 0) return { planes, tiffData, error: "OME XML: unterminated comment" };
        i = close + 3;
        continue;
      }
      if (xml.startsWith("<![CDATA[", lt)) {
        const close = xml.indexOf("]]>", lt + 9);
        if (close < 0) return { planes, tiffData, error: "OME XML: unterminated CDATA section" };
        i = close + 3;
        continue;
      }
      const close = xml.indexOf(">", lt + 2);
      if (close < 0) return { planes, tiffData, error: "OME XML: unterminated declaration" };
      i = close + 1;
      continue;
    }
    const close = xml.indexOf(">", lt + 1);
    if (close < 0) return { planes, tiffData, error: "OME XML: unterminated tag" };
    const tagBody = xml.slice(lt + 1, close).trim();
    const selfClosing = tagBody.endsWith("/");
    const body = selfClosing ? tagBody.slice(0, -1).trim() : tagBody;
    const isClose = body.startsWith("/");
    const nameEnd = isClose ? body.indexOf(" ", 1) : body.search(/\s/);
    const tagName = (nameEnd < 0 ? body.slice(isClose ? 1 : 0) : body.slice(isClose ? 1 : 0, nameEnd)).trim();
    if (!isClose && !selfClosing) {
      depth += 1;
      if (depth > MAX_NESTING) return { planes, tiffData, error: `OME XML: nesting exceeds ${MAX_NESTING}` };
    }
    if (!isClose) {
      const attrStart = tagName.length + (body.startsWith("/") ? 1 : 0);
      const parsed = parseAttributes(body, attrStart, body.length);
      if (parsed.error) return { planes, tiffData, error: parsed.error };
      const attrs = parsed.attrs;
      if (tagName === "Image") imageCount += 1;
      if (tagName === "Pixels") {
        // A second Pixels block used to overwrite the first while both sets of
        // TiffData were kept, so the mapping mixed two images (F-09).
        pixelsCount += 1;
        if (pixelsCount > 1) {
          return { planes, tiffData, error: "OME XML: multiple Pixels elements" };
        }
        pixels = {
          sizeX: attributeNumber(attrs, "SizeX", "sizeX") ?? 0,
          sizeY: attributeNumber(attrs, "SizeY", "sizeY") ?? 0,
          sizeZ: attributeNumber(attrs, "SizeZ", "sizeZ") ?? 1,
          sizeC: attributeNumber(attrs, "SizeC", "sizeC") ?? 1,
          sizeT: attributeNumber(attrs, "SizeT", "sizeT") ?? 1,
          physicalSizeX: attributeNumber(attrs, "PhysicalSizeX"),
          physicalSizeXUnit: attrs.PhysicalSizeXUnit,
          physicalSizeY: attributeNumber(attrs, "PhysicalSizeY"),
          physicalSizeYUnit: attrs.PhysicalSizeYUnit,
          physicalSizeZ: attributeNumber(attrs, "PhysicalSizeZ"),
          physicalSizeZUnit: attrs.PhysicalSizeZUnit,
        };
      } else if (tagName === "Plane") {
        planes.push({
          theZ: attributeNumber(attrs, "TheZ", "theZ") ?? 0,
          theC: attributeNumber(attrs, "TheC", "theC") ?? 0,
          theT: attributeNumber(attrs, "TheT", "theT") ?? 0,
          // An empty PositionZ is a MISSING position, never a measured zero:
          // it falls back to the nominal step, or to "no z position" (H-02).
          positionZ: attributeNumber(attrs, "PositionZ"),
          positionZUnit: attrs.PositionZUnit,
        });
      } else if (tagName === "TiffData") {
        tiffData.push({
          ifd: attributeNumber(attrs, "IFD", "ifd") ?? 0,
          firstZ: attributeNumber(attrs, "FirstZ", "firstZ") ?? 0,
          firstT: attributeNumber(attrs, "FirstT", "firstT") ?? 0,
          firstC: attributeNumber(attrs, "FirstC", "firstC") ?? 0,
          planeCount: attributeNumber(attrs, "PlaneCount", "planeCount") ?? 1,
        });
      }
    }
    // Only a real closer lowers the depth. A self-closing tag opens and closes
    // in one token and is neutral; decrementing for it let a document pay for
    // arbitrary nesting with `<x/>` siblings and slip past MAX_NESTING (F-08).
    if (isClose) depth = Math.max(0, depth - 1);
    i = close + 1;
  }
  if (imageCount > 1) {
    return { planes, tiffData, error: "OME XML: multiple Image elements" };
  }
  return { pixels, planes, tiffData };
}

/**
 * Fold the Greek small letter mu (U+03BC) onto the micro sign (U+00B5).
 *
 * The two code points render as the same glyph and writers of image metadata
 * use either one, so a length spelled with the Greek mu used to be refused as
 * an unsupported unit while the same file spelled with the micro sign parsed.
 * Normalising before the comparison keeps the list of accepted spellings
 * single instead of doubling it; lower-casing first also folds the Greek
 * capital mu (U+039C). Every length this module converts goes through here -
 * the axial position and step as well as the lateral pixel pitch.
 */
function normalizeLengthUnit(unit: string | undefined): string {
  return (unit ?? "µm").trim().toLowerCase().replace(/\u03bc/g, "\u00b5");
}

function convertLengthToMm(value: number, unit: string | undefined): number | null {
  if (!Number.isFinite(value)) return null;
  const normalized = normalizeLengthUnit(unit);
  if (normalized === "mm" || normalized === "millimeter" || normalized === "millimetre") return value;
  if (normalized === "µm" || normalized === "um" || normalized === "micron" || normalized === "micrometer") return value / 1000;
  if (normalized === "nm" || normalized === "nanometer" || normalized === "nanometre") return value / 1_000_000;
  return null;
}

type ZResolution =
  | { ok: true; zMm: number; derived: boolean; confirmationReason?: string }
  | { ok: false; reason: string };

const NO_Z_POSITION = "OME XML: no z position";
const Z_STEP_REASON = "OME XML: z derived from PhysicalSizeZ, not measured stage positions";
const ASSUMED_Z_UNIT_REASON = "OME XML: PositionZ has no unit, read as µm; confirm the z column before running";

/**
 * Resolve the axial position of one plane.
 *
 * Only `Plane/@PositionZ` is a measured stage position. When it is missing,
 * `Pixels/@PhysicalSizeZ` gives a NOMINAL step (`theZ x step`) and the whole
 * mapping is downgraded to `derived`. The lateral `PhysicalSizeX` is never a
 * z step - using it invented a z axis out of the pixel pitch and reported it
 * as `unique` (F-03).
 *
 * The same rule holds for the axial UNIT (H-02). `PhysicalSizeXUnit` describes
 * the pixel grid, never the stage, so it is no longer consulted: a `PositionZ`
 * next to a millimetre pixel pitch used to be read as millimetres - a silent
 * factor of 1000 in z that propagates into the beam quality factor M². A
 * `PositionZ` without a unit (or with an empty one) is read in micrometres
 * instead, the default convertLengthToMm already carries for a unit-less
 * length, and the mapping is downgraded to `derived` so the operator confirms
 * the column instead of trusting a guess. Refusing the plane was the rejected
 * alternative: a missing unit is sloppy metadata, not a broken measurement,
 * and an honest confirmation keeps such files usable without guessing silently.
 */
function planeZMm(plane: PlaneInfo | undefined, theZ: number, pixels: PixelsInfo): ZResolution {
  if (plane?.positionZ !== undefined) {
    const unitDeclared = plane.positionZUnit !== undefined && plane.positionZUnit.trim().length > 0;
    const zMm = convertLengthToMm(plane.positionZ, unitDeclared ? plane.positionZUnit : undefined);
    if (zMm === null) return { ok: false, reason: "OME XML: unsupported physical unit" };
    return unitDeclared
      ? { ok: true, zMm, derived: false }
      : { ok: true, zMm, derived: true, confirmationReason: ASSUMED_Z_UNIT_REASON };
  }
  if (pixels.physicalSizeZ !== undefined) {
    const step = convertLengthToMm(pixels.physicalSizeZ, pixels.physicalSizeZUnit);
    if (step === null) return { ok: false, reason: "OME XML: unsupported physical unit" };
    return { ok: true, zMm: theZ * step, derived: true, confirmationReason: Z_STEP_REASON };
  }
  return { ok: false, reason: NO_Z_POSITION };
}

function buildMapping(
  pixels: PixelsInfo | undefined,
  planes: PlaneInfo[],
  tiffData: TiffDataInfo[],
): OmeMapping {
  if (!pixels || tiffData.length === 0) {
    return { kind: "ambiguous", reason: "OME XML: missing Pixels or TiffData mapping" };
  }
  if (pixels.sizeC > 1) {
    return { kind: "ambiguous", reason: "OME XML: multiple channels require manual channel selection", requiresChannelSelection: true };
  }

  const planeByIndex = new Map<string, PlaneInfo>();
  for (const plane of planes) {
    planeByIndex.set(`${plane.theZ}:${plane.theC}:${plane.theT}`, plane);
  }

  const ifdAssignments = new Map<number, { z: number; t: number; c: number }>();
  for (const entry of tiffData) {
    for (let offset = 0; offset < entry.planeCount; offset += 1) {
      const z = entry.firstZ + offset;
      const t = entry.firstT;
      const c = entry.firstC;
      const ifd = entry.ifd + offset;
      const existing = ifdAssignments.get(ifd);
      if (existing && (existing.z !== z || existing.t !== t || existing.c !== c)) {
        return { kind: "ambiguous", reason: `OME XML: IFD ${ifd} mapped to conflicting (Z,T,C) indices` };
      }
      ifdAssignments.set(ifd, { z, t, c });
    }
  }

  const ifdKeys = [...ifdAssignments.keys()].sort((a, b) => a - b);
  const seenTriple = new Set<string>();
  for (const ifd of ifdKeys) {
    const triple = ifdAssignments.get(ifd);
    if (!triple) continue;
    const key = `${triple.z}:${triple.t}:${triple.c}`;
    if (seenTriple.has(key)) {
      return { kind: "ambiguous", reason: `OME XML: duplicate (Z,T,C) mapping for IFD ${ifd}` };
    }
    seenTriple.add(key);
  }

  const frames: OmeFrameMapping[] = [];
  // Every plane whose z is not a plainly measured position adds its reason
  // here, so the confirmation prompt names all of them (H-02 and F-03 can
  // occur on the same file).
  const derivedReasons = new Set<string>();
  for (const ifd of ifdKeys) {
    const triple = ifdAssignments.get(ifd);
    if (!triple) continue;
    const plane = planeByIndex.get(`${triple.z}:${triple.c}:${triple.t}`);
    const resolved = planeZMm(plane, triple.z, pixels);
    if (!resolved.ok) {
      return { kind: "ambiguous", reason: resolved.reason };
    }
    if (resolved.derived) derivedReasons.add(resolved.confirmationReason ?? Z_STEP_REASON);
    const frame: OmeFrameMapping = { ifd, z: triple.z, t: triple.t, c: triple.c, zMm: resolved.zMm };
    if (pixels.sizeT > 1) frame.groupId = `z${triple.z}`;
    frames.push(frame);
  }

  if (frames.length === 0) {
    return { kind: "ambiguous", reason: "OME XML: no IFD mappings found" };
  }

  const physicalSizeXmm = pixels.physicalSizeX !== undefined ? convertLengthToMm(pixels.physicalSizeX, pixels.physicalSizeXUnit) : undefined;
  const physicalSizeYmm = pixels.physicalSizeY !== undefined ? convertLengthToMm(pixels.physicalSizeY, pixels.physicalSizeYUnit) : undefined;
  if (physicalSizeXmm === null || physicalSizeYmm === null) {
    return { kind: "ambiguous", reason: "OME XML: unsupported physical size unit" };
  }

  if (derivedReasons.size > 0) {
    return {
      kind: "derived",
      frames,
      physicalSizeXmm: physicalSizeXmm ?? undefined,
      physicalSizeYmm: physicalSizeYmm ?? undefined,
      reason: [...derivedReasons].join("; "),
    };
  }

  return {
    kind: "unique",
    frames,
    physicalSizeXmm: physicalSizeXmm ?? undefined,
    physicalSizeYmm: physicalSizeYmm ?? undefined,
  };
}

/** Read OME metadata from a TIFF ImageDescription via a dedicated IFD walk (not decode.ts). */
export function readOmeXml(bytes: Uint8Array | ArrayBuffer, options: ReadOmeXmlOptions = {}): OmeMapping {
  const data = bytes instanceof ArrayBuffer ? new Uint8Array(bytes) : bytes;
  const maxBytes = options.maxBytes ?? OME_XML_MAX_BYTES_DEFAULT;
  const extracted = extractImageDescription(data, maxBytes);
  if (!extracted) return { kind: "absent" };
  if ("error" in extracted) return { kind: "ambiguous", reason: extracted.error };
  const parsed = parseOmeXml(extracted.xml);
  if (parsed.error) return { kind: "ambiguous", reason: parsed.error };
  return buildMapping(parsed.pixels, parsed.planes, parsed.tiffData);
}

/** Parse raw OME-XML text (for tests); production path uses readOmeXml on TIFF bytes. */
export function parseOmeXmlText(xml: string, options: ReadOmeXmlOptions = {}): OmeMapping {
  if (!xml.startsWith("<?xml") || !xml.includes("OME")) return { kind: "absent" };
  const maxBytes = options.maxBytes ?? OME_XML_MAX_BYTES_DEFAULT;
  // Same rejection as the TIFF path: an oversized document is refused, never
  // silently shortened (F-10).
  const byteLength = new TextEncoder().encode(xml).byteLength;
  if (byteLength > maxBytes) return { kind: "ambiguous", reason: `OME XML exceeds ${maxBytes} bytes` };
  const parsed = parseOmeXml(xml);
  if (parsed.error) return { kind: "ambiguous", reason: parsed.error };
  return buildMapping(parsed.pixels, parsed.planes, parsed.tiffData);
}

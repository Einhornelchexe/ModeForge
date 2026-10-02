// Hardening regressions for the OME-XML reader (cross-review 1C: F-03 z from
// PhysicalSizeZ instead of the lateral pitch, F-08 nesting guard, F-09 several
// Pixels blocks, F-10 the byte cap, F-27 comments and CDATA). The XML bodies
// are the reviewer's repros R1-R4.

import assert from "node:assert/strict";
import test from "node:test";
import { OME_XML_MAX_BYTES_DEFAULT, parseOmeXmlText, readOmeXml } from "../../packages/image/src/ome.ts";
import { preflightImageFile } from "../../packages/image/src/preflight.ts";

const HEAD = `<?xml version="1.0" encoding="UTF-8"?>\n<OME>`;

function tiffWithDescription(description: string): Uint8Array {
  const descBytes = new TextEncoder().encode(`${description}\0`);
  const width = 8;
  const height = 8;
  const ifdOffset = 8;
  const ifdBytes = 2 + 10 * 12 + 4;
  const descOffset = ifdOffset + ifdBytes;
  const stripOffset = descOffset + descBytes.length;
  const pixelBytes = width * height * 2;
  const file = new Uint8Array(stripOffset + pixelBytes);
  const view = new DataView(file.buffer);
  view.setUint8(0, 0x49);
  view.setUint8(1, 0x49);
  view.setUint16(2, 42, true);
  view.setUint32(4, ifdOffset, true);
  view.setUint16(ifdOffset, 10, true);
  let p = ifdOffset + 2;
  const entry = (tag: number, type: number, count: number, value: number): void => {
    view.setUint16(p, tag, true);
    view.setUint16(p + 2, type, true);
    view.setUint32(p + 4, count, true);
    if (type === 3 && count === 1) view.setUint16(p + 8, value, true);
    else view.setUint32(p + 8, value, true);
    p += 12;
  };
  entry(256, 3, 1, width);
  entry(257, 3, 1, height);
  entry(258, 3, 1, 16);
  entry(259, 3, 1, 1);
  entry(262, 3, 1, 1);
  entry(270, 2, descBytes.length, descOffset);
  entry(273, 4, 1, stripOffset);
  entry(277, 3, 1, 1);
  entry(278, 3, 1, height);
  entry(279, 4, 1, pixelBytes);
  view.setUint32(p, 0, true);
  file.set(descBytes, descOffset);
  return file;
}

/**
 * Three planes over one Pixels block, with the given Plane attributes.
 * `lateralUnit` is the PIXEL-GRID unit (`PhysicalSizeXUnit`); the H-02 cases
 * need it to differ from the axial unit, otherwise a borrowed unit is invisible.
 */
function threePlaneXml(planeAttrs: string, pixelsAttrs = "", lateralUnit = "µm"): string {
  const planes = [0, 1, 2].map((z) => `<Plane TheZ="${z}" TheC="0" TheT="0"${planeAttrs}/>`).join("");
  return (
    `${HEAD}<Image><Pixels SizeX="256" SizeY="256" SizeZ="3" SizeC="1" SizeT="1" ` +
    `PhysicalSizeX="3.45" PhysicalSizeXUnit="${lateralUnit}"${pixelsAttrs}>` +
    `${planes}<TiffData IFD="0" FirstZ="0" FirstT="0" FirstC="0" PlaneCount="3"/></Pixels></Image></OME>`
  );
}

test("F-03 repro R3: planes without PositionZ never take z from the lateral pixel pitch", () => {
  // Before the fix this returned kind "unique" with zMm 0 / 0.00345 / 0.0069,
  // i.e. a z axis invented out of PhysicalSizeX.
  const mapping = parseOmeXmlText(threePlaneXml(""));
  assert.equal(mapping.kind, "ambiguous");
  if (mapping.kind !== "ambiguous") return;
  assert.equal(mapping.reason, "OME XML: no z position");
});

test("F-03: PhysicalSizeZ yields a derived z column, flagged for confirmation", () => {
  const mapping = parseOmeXmlText(threePlaneXml("", ' PhysicalSizeZ="0.5" PhysicalSizeZUnit="mm"'));
  assert.equal(mapping.kind, "derived");
  if (mapping.kind !== "derived") return;
  assert.deepEqual(
    mapping.frames.map((frame) => frame.zMm),
    [0, 0.5, 1],
  );
  assert.match(mapping.reason, /PhysicalSizeZ/);
  // The lateral pitch is still reported as the lateral pitch.
  assert.ok(Math.abs((mapping.physicalSizeXmm ?? 0) - 0.00345) < 1e-15);
});

test("F-03: PhysicalSizeZ in micrometres converts like every other length", () => {
  const mapping = parseOmeXmlText(threePlaneXml("", ' PhysicalSizeZ="500" PhysicalSizeZUnit="µm"'));
  assert.equal(mapping.kind, "derived");
  if (mapping.kind !== "derived") return;
  assert.deepEqual(
    mapping.frames.map((frame) => frame.zMm),
    [0, 0.5, 1],
  );
});

test("F-03: a measured PositionZ still yields kind unique", () => {
  const mapping = parseOmeXmlText(threePlaneXml(' PositionZ="2" PositionZUnit="mm"'));
  assert.equal(mapping.kind, "unique");
  if (mapping.kind !== "unique") return;
  assert.deepEqual(
    mapping.frames.map((frame) => frame.zMm),
    [2, 2, 2],
  );
});

test("F-03: PositionZ wins over PhysicalSizeZ", () => {
  const mapping = parseOmeXmlText(
    threePlaneXml(' PositionZ="7" PositionZUnit="mm"', ' PhysicalSizeZ="0.5" PhysicalSizeZUnit="mm"'),
  );
  assert.equal(mapping.kind, "unique");
});

test("F-08 repro R1: self-closing siblings no longer pay for arbitrary nesting", () => {
  let deep = HEAD;
  for (let i = 0; i < 200; i += 1) deep += `<L${i}><x/>`;
  deep +=
    `<Pixels SizeX="4" SizeY="4" SizeZ="1" SizeC="1" SizeT="1" PhysicalSizeX="3.45" PhysicalSizeXUnit="µm">` +
    `<Plane TheZ="0" TheC="0" TheT="0" PositionZ="0" PositionZUnit="mm"/>` +
    `<TiffData IFD="0" FirstZ="0" FirstT="0" FirstC="0" PlaneCount="1"/></Pixels>`;
  for (let i = 199; i >= 0; i -= 1) deep += `</L${i}>`;
  deep += `</OME>`;
  const mapping = parseOmeXmlText(deep);
  assert.equal(mapping.kind, "ambiguous");
  if (mapping.kind !== "ambiguous") return;
  assert.match(mapping.reason, /nesting exceeds 16/);
});

test("F-08: legal documents keep their self-closing Plane and TiffData tags", () => {
  const planes = Array.from({ length: 90 }, (_, z) => `<Plane TheZ="${z}" TheC="0" TheT="0" PositionZ="${z}" PositionZUnit="µm"/>`).join("");
  const tiff = Array.from({ length: 90 }, (_, ifd) => `<TiffData IFD="${ifd}" FirstZ="${ifd}" FirstT="0" FirstC="0" PlaneCount="1"/>`).join("");
  const xml =
    `${HEAD}<Image><Pixels SizeX="64" SizeY="48" SizeZ="90" SizeC="1" SizeT="1" ` +
    `PhysicalSizeX="3.45" PhysicalSizeXUnit="µm">${planes}${tiff}</Pixels></Image></OME>`;
  const mapping = parseOmeXmlText(xml);
  assert.equal(mapping.kind, "unique");
});

test("F-09 repro R2: two Pixels blocks are ambiguous, never a merged mapping", () => {
  const dup =
    `${HEAD}<Image><Pixels SizeX="4" SizeY="4" SizeZ="1" SizeC="1" SizeT="1" PhysicalSizeX="1000" PhysicalSizeXUnit="µm">` +
    `<TiffData IFD="0" FirstZ="0" FirstT="0" FirstC="0" PlaneCount="1"/></Pixels></Image>` +
    `<Image><Pixels SizeX="8" SizeY="8" SizeZ="1" SizeC="1" SizeT="1" PhysicalSizeX="7" PhysicalSizeXUnit="µm">` +
    `<TiffData IFD="1" FirstZ="1" FirstT="0" FirstC="0" PlaneCount="1"/></Pixels></Image></OME>`;
  const mapping = parseOmeXmlText(dup);
  assert.equal(mapping.kind, "ambiguous");
  if (mapping.kind !== "ambiguous") return;
  assert.equal(mapping.reason, "OME XML: multiple Pixels elements");
});

test("F-09: two Image elements are ambiguous even without a second Pixels block", () => {
  const twoImages =
    `${HEAD}<Image ID="Image:0"></Image>` +
    `<Image ID="Image:1"><Pixels SizeX="4" SizeY="4" SizeZ="1" SizeC="1" SizeT="1" PhysicalSizeX="7" PhysicalSizeXUnit="µm">` +
    `<Plane TheZ="0" TheC="0" TheT="0" PositionZ="0" PositionZUnit="mm"/>` +
    `<TiffData IFD="0" FirstZ="0" FirstT="0" FirstC="0" PlaneCount="1"/></Pixels></Image></OME>`;
  const mapping = parseOmeXmlText(twoImages);
  assert.equal(mapping.kind, "ambiguous");
  if (mapping.kind !== "ambiguous") return;
  assert.equal(mapping.reason, "OME XML: multiple Image elements");
});

/**
 * One valid OME document padded with character data to exactly `bytes` UTF-8
 * bytes. The padding sits between elements, so only the SIZE varies - the
 * markup the parser sees is identical at and above the cap.
 */
function paddedOmeXml(bytes: number): string {
  const body =
    `${HEAD}<Image><Pixels SizeX="4" SizeY="4" SizeZ="1" SizeC="1" SizeT="1" ` +
    `PhysicalSizeX="3.45" PhysicalSizeXUnit="µm">` +
    `<Plane TheZ="0" TheC="0" TheT="0" PositionZ="0" PositionZUnit="mm"/>` +
    `<TiffData IFD="0" FirstZ="0" FirstT="0" FirstC="0" PlaneCount="1"/></Pixels></Image>`;
  const tail = `</OME>`;
  const overhead = new TextEncoder().encode(body + tail).byteLength;
  return `${body}${" ".repeat(bytes - overhead)}${tail}`;
}

test("F-10: OME-XML one byte past the cap is refused, not truncated", () => {
  const maxBytes = 4096;
  const oversized = paddedOmeXml(maxBytes + 1);
  assert.equal(new TextEncoder().encode(oversized).byteLength, maxBytes + 1);

  const fromText = parseOmeXmlText(oversized, { maxBytes });
  assert.equal(fromText.kind, "ambiguous");
  if (fromText.kind === "ambiguous") assert.equal(fromText.reason, `OME XML exceeds ${maxBytes} bytes`);

  const bytes = tiffWithDescription(oversized);
  const fromTiff = readOmeXml(bytes, { maxBytes });
  assert.equal(fromTiff.kind, "ambiguous");
  if (fromTiff.kind === "ambiguous") assert.equal(fromTiff.reason, `OME XML exceeds ${maxBytes} bytes`);

  // Header-only preflight path: same rejection, no short frame table.
  const preflight = preflightImageFile(bytes, "oversized.tif", { maxBytes });
  assert.equal(preflight.ome.kind, "ambiguous");
  if (preflight.ome.kind === "ambiguous") assert.equal(preflight.ome.reason, `OME XML exceeds ${maxBytes} bytes`);

  // One byte shorter, the very same markup parses: the cap is the only thing
  // under test.
  const atCap = paddedOmeXml(maxBytes);
  assert.equal(new TextEncoder().encode(atCap).byteLength, maxBytes);
  assert.equal(parseOmeXmlText(atCap, { maxBytes }).kind, "unique");
  assert.equal(readOmeXml(tiffWithDescription(atCap), { maxBytes }).kind, "unique");
});

test("F-10: a document at the default cap plus one byte is refused", () => {
  const oversized = paddedOmeXml(OME_XML_MAX_BYTES_DEFAULT + 1);
  assert.equal(new TextEncoder().encode(oversized).byteLength, OME_XML_MAX_BYTES_DEFAULT + 1);
  const mapping = readOmeXml(tiffWithDescription(oversized));
  assert.equal(mapping.kind, "ambiguous");
  if (mapping.kind === "ambiguous") {
    assert.equal(mapping.reason, `OME XML exceeds ${OME_XML_MAX_BYTES_DEFAULT} bytes`);
  }
  const atCap = paddedOmeXml(OME_XML_MAX_BYTES_DEFAULT);
  assert.equal(readOmeXml(tiffWithDescription(atCap)).kind, "unique");
});

test("F-27 repro R4: markup inside a comment or CDATA stays inert", () => {
  const commented =
    `${HEAD}<!-- disabled because 4 > 1: ` +
    `<Pixels SizeX="4" SizeY="4" SizeZ="1" SizeC="1" SizeT="1" PhysicalSizeX="99" PhysicalSizeXUnit="mm">` +
    `<TiffData IFD="0" FirstZ="0" FirstT="0" FirstC="0" PlaneCount="1"/></Pixels> --></OME>`;
  const fromComment = parseOmeXmlText(commented);
  assert.equal(fromComment.kind, "ambiguous");
  if (fromComment.kind === "ambiguous") {
    assert.equal(fromComment.reason, "OME XML: missing Pixels or TiffData mapping");
  }

  const cdata =
    `${HEAD}<![CDATA[ 4 > 1 ` +
    `<Pixels SizeX="4" SizeY="4" SizeZ="1" SizeC="1" SizeT="1" PhysicalSizeX="99" PhysicalSizeXUnit="mm">` +
    `<TiffData IFD="0" FirstZ="0" FirstT="0" FirstC="0" PlaneCount="1"/></Pixels> ]]></OME>`;
  const fromCdata = parseOmeXmlText(cdata);
  assert.equal(fromCdata.kind, "ambiguous");
  if (fromCdata.kind === "ambiguous") {
    assert.equal(fromCdata.reason, "OME XML: missing Pixels or TiffData mapping");
  }

  // An unterminated comment is an error, not a silent read to the end.
  const unterminated = `${HEAD}<!-- never closed`;
  const open = parseOmeXmlText(unterminated);
  assert.equal(open.kind, "ambiguous");
  if (open.kind === "ambiguous") assert.match(open.reason, /unterminated comment/);
});

test("F-27: DOCTYPE and ENTITY declarations stay refused", () => {
  const doctype = `${HEAD.replace("<OME", '<!DOCTYPE foo [<!ENTITY x "1">]><OME')}</OME>`;
  assert.equal(parseOmeXmlText(doctype).kind, "ambiguous");
  const entity = `${HEAD.replace("<OME", '<!ENTITY x "1"><OME')}</OME>`;
  assert.equal(parseOmeXmlText(entity).kind, "ambiguous");
});

// --- H-02: the axial unit is never the lateral unit -------------------------

test("H-02 repro: a PositionZ without a unit is read in µm, never in the lateral unit", () => {
  // Before the fix the lateral `PhysicalSizeXUnit="mm"` was borrowed as the
  // axial unit, so PositionZ=1000 became 1000 mm instead of 1000 µm: a silent
  // factor of 1000 in z that propagates into the beam quality factor M².
  // THE ERROR CATCHER (1 of 2): with the pre-fix handling reinstated this
  // test fails, because the lateral unit really was borrowed here. The
  // boundary and invariance cases further down are marked as such.
  const mapping = parseOmeXmlText(threePlaneXml(' PositionZ="1000"', "", "mm"));
  assert.equal(mapping.kind, "derived");
  if (mapping.kind !== "derived") return;
  assert.deepEqual(
    mapping.frames.map((frame) => frame.zMm),
    [1, 1, 1],
  );
  // The assumption is named in the reason, so the operator confirms it.
  assert.match(mapping.reason, /PositionZ/);
  // The lateral pitch keeps its own unit; only the axial unit was assumed.
  assert.ok(Math.abs((mapping.physicalSizeXmm ?? 0) - 3.45) < 1e-15);
});

test("H-02: an empty PositionZUnit counts as a missing one", () => {
  // THE ERROR CATCHER (2 of 2): this is the second test that fails when the
  // pre-fix handling is reinstated - an empty unit was not read as the
  // default micrometre back then.
  const mapping = parseOmeXmlText(threePlaneXml(' PositionZ="250" PositionZUnit=""', "", "mm"));
  assert.equal(mapping.kind, "derived");
  if (mapping.kind !== "derived") return;
  assert.deepEqual(
    mapping.frames.map((frame) => frame.zMm),
    [0.25, 0.25, 0.25],
  );
  assert.match(mapping.reason, /PositionZ/);
});

test("H-02: an explicit PositionZUnit keeps winning over the lateral unit", () => {
  // INVARIANCE, NOT A REPRO: an explicitly declared unit was honoured before
  // the fix as well, so this case still passes with the old lateral-unit
  // fallback reinstated. It pins the boundary - the new micrometre assumption
  // must never override a declared unit.
  const inMm = parseOmeXmlText(threePlaneXml(' PositionZ="2" PositionZUnit="mm"', "", "µm"));
  assert.equal(inMm.kind, "unique");
  if (inMm.kind === "unique") {
    assert.deepEqual(
      inMm.frames.map((frame) => frame.zMm),
      [2, 2, 2],
    );
  }
  const inUm = parseOmeXmlText(threePlaneXml(' PositionZ="500" PositionZUnit="µm"', "", "mm"));
  assert.equal(inUm.kind, "unique");
  if (inUm.kind === "unique") {
    assert.deepEqual(
      inUm.frames.map((frame) => frame.zMm),
      [0.5, 0.5, 0.5],
    );
  }
});

test("H-02: a declared but unsupported PositionZUnit is refused, never guessed", () => {
  // BOUNDARY, NOT A REPRO: the pre-fix code refused an unsupported declared
  // unit as well, so this case passes with the old fallback reinstated. It
  // pins that the assumed micrometre applies to a MISSING unit only, never to
  // a declared one the converter cannot handle.
  const mapping = parseOmeXmlText(threePlaneXml(' PositionZ="1" PositionZUnit="m"', "", "mm"));
  assert.equal(mapping.kind, "ambiguous");
  if (mapping.kind === "ambiguous") assert.equal(mapping.reason, "OME XML: unsupported physical unit");
});

test("H-02: the derived PhysicalSizeZ path is unaffected", () => {
  // INVARIANCE, NOT A REPRO: no plane carries a PositionZ here, so the old
  // lateral-unit fallback never applied and this case passes with it
  // reinstated. It pins that the physical-size step still downgrades to
  // `derived` with its own reason.
  const mapping = parseOmeXmlText(threePlaneXml("", ' PhysicalSizeZ="500" PhysicalSizeZUnit="µm"', "mm"));
  assert.equal(mapping.kind, "derived");
  if (mapping.kind !== "derived") return;
  assert.deepEqual(
    mapping.frames.map((frame) => frame.zMm),
    [0, 0.5, 1],
  );
  assert.match(mapping.reason, /PhysicalSizeZ/);
  assert.doesNotMatch(mapping.reason, /PositionZ/);
});

// --- H-02 follow-up: unit spellings, mixed planes and edge values ----------

test("H-02: the Greek mu (U+03BC) converts like the micro sign (U+00B5)", () => {
  // Both code points render as the micrometre sign and writers use either one.
  // The spelling must not change any value: the Greek one used to be refused
  // as an unsupported unit, and the lateral pitch and the derived step go
  // through the same conversion.
  const micro = "\u00b5m";
  const greek = "\u03bcm";
  assert.notEqual(micro, greek);

  const xmlMicro = threePlaneXml(` PositionZ="1000" PositionZUnit="${micro}"`, "", micro);
  const xmlGreek = threePlaneXml(` PositionZ="1000" PositionZUnit="${greek}"`, "", greek);
  const inMicro = parseOmeXmlText(xmlMicro);
  const inGreek = parseOmeXmlText(xmlGreek);
  assert.equal(inMicro.kind, "unique");
  assert.equal(inGreek.kind, "unique");
  assert.deepEqual(inGreek, inMicro);
  if (inGreek.kind === "unique") {
    assert.deepEqual(
      inGreek.frames.map((frame) => frame.zMm),
      [1, 1, 1],
    );
    assert.ok(Math.abs((inGreek.physicalSizeXmm ?? 0) - 0.00345) < 1e-15);
  }
  // Through TIFF bytes the two spellings are two different byte pairs (C2 B5
  // and CE BC); they must decode to the same unit as well.
  assert.deepEqual(readOmeXml(tiffWithDescription(xmlGreek)), inGreek);
  assert.deepEqual(readOmeXml(tiffWithDescription(xmlMicro)), inMicro);

  const stepMicro = parseOmeXmlText(threePlaneXml("", ` PhysicalSizeZ="250" PhysicalSizeZUnit="${micro}"`));
  const stepGreek = parseOmeXmlText(threePlaneXml("", ` PhysicalSizeZ="250" PhysicalSizeZUnit="${greek}"`));
  assert.equal(stepMicro.kind, "derived");
  assert.equal(stepGreek.kind, "derived");
  assert.deepEqual(stepGreek, stepMicro);
  if (stepGreek.kind === "derived") {
    assert.deepEqual(
      stepGreek.frames.map((frame) => frame.zMm),
      [0, 0.25, 0.5],
    );
  }
});

test("H-02: one unit-less plane downgrades the whole mapping, each plane keeps its own z", () => {
  // Mixed units in one file: two measured positions with an explicit unit next
  // to one without. A single uncertain plane is enough to require the
  // confirmation, and the other planes must still carry their measured z.
  const planes = [
    `<Plane TheZ="0" TheC="0" TheT="0" PositionZ="0" PositionZUnit="mm"/>`,
    `<Plane TheZ="1" TheC="0" TheT="0" PositionZ="500" PositionZUnit="µm"/>`,
    `<Plane TheZ="2" TheC="0" TheT="0" PositionZ="1500"/>`,
  ];
  const xml =
    `${HEAD}<Image><Pixels SizeX="256" SizeY="256" SizeZ="3" SizeC="1" SizeT="1" ` +
    `PhysicalSizeX="3.45" PhysicalSizeXUnit="mm">${planes.join("")}` +
    `<TiffData IFD="0" FirstZ="0" FirstT="0" FirstC="0" PlaneCount="3"/></Pixels></Image></OME>`;
  const mapping = parseOmeXmlText(xml);
  assert.equal(mapping.kind, "derived");
  if (mapping.kind !== "derived") return;
  assert.deepEqual(
    mapping.frames.map((frame) => frame.zMm),
    [0, 0.5, 1.5],
  );
  assert.match(mapping.reason, /PositionZ/);
});

test("H-02: a zero PositionZ without a unit is a position, not a missing value", () => {
  // A truthiness check on PositionZ would drop the plane to `no z position`;
  // zero is an ordinary stage position and has to take the µm assumption.
  const mapping = parseOmeXmlText(threePlaneXml(' PositionZ="0"'));
  assert.equal(mapping.kind, "derived");
  if (mapping.kind !== "derived") return;
  assert.deepEqual(
    mapping.frames.map((frame) => frame.zMm),
    [0, 0, 0],
  );
  assert.match(mapping.reason, /PositionZ/);
  assert.doesNotMatch(mapping.reason, /PhysicalSizeZ/);
});

test("H-02: negative z positions survive, with and without a unit", () => {
  // Positions below the focus are ordinary measurements; the sign must neither
  // be dropped nor turn the position into a missing one.
  const assumed = parseOmeXmlText(threePlaneXml(' PositionZ="-250"'));
  assert.equal(assumed.kind, "derived");
  if (assumed.kind === "derived") {
    assert.deepEqual(
      assumed.frames.map((frame) => frame.zMm),
      [-0.25, -0.25, -0.25],
    );
    assert.match(assumed.reason, /PositionZ/);
  }

  const measured = parseOmeXmlText(threePlaneXml(' PositionZ="-0.25" PositionZUnit="mm"'));
  assert.equal(measured.kind, "unique");
  if (measured.kind === "unique") {
    assert.deepEqual(
      measured.frames.map((frame) => frame.zMm),
      [-0.25, -0.25, -0.25],
    );
  }
});

test("H-02: a whitespace-only PositionZUnit counts as missing, not as a unit", () => {
  // `PositionZUnit="   "` is sloppy metadata, not a declaration: it takes the
  // µm assumption and the confirmation flag instead of being refused. The
  // millimetre lateral unit proves it is not silently borrowed either.
  const mapping = parseOmeXmlText(threePlaneXml(' PositionZ="250" PositionZUnit="   "', "", "mm"));
  assert.equal(mapping.kind, "derived");
  if (mapping.kind !== "derived") return;
  assert.deepEqual(
    mapping.frames.map((frame) => frame.zMm),
    [0.25, 0.25, 0.25],
  );
  assert.match(mapping.reason, /PositionZ/);
});

// --- H-02 late finding: an empty numeric attribute is never a zero --------
//
// `attrs.X !== undefined` is true for `X=""` and `Number("")` is a finite 0,
// so any numeric attribute of the parser could turn a gap in the metadata
// into a value. `Plane/@PositionZ` was the one that mattered most: an empty
// PositionZ became a MEASURED stage position of exactly zero and skipped the
// confirmation the derived paths ask for. The tests below keep the empty
// spelling, the whitespace-only spelling and the real zero apart; the same
// helper covers `Pixels/@Size*`, `Pixels/@PhysicalSizeX|Y|Z` and
// `TiffData/@IFD|FirstZ|FirstT|FirstC|PlaneCount` (see the last test).

test("H-02 late: an empty PositionZ attribute is a missing position, never a measured zero", () => {
  // With no nominal step to fall back on the plane has no z at all; before
  // the fix this was kind "derived" with zMm 0 / 0 / 0 and a reason about a
  // unit-less PositionZ, because the empty attribute was present and
  // `Number("")` is 0.
  const withoutStep = parseOmeXmlText(threePlaneXml(' PositionZ=""', "", "mm"));
  assert.equal(withoutStep.kind, "ambiguous");
  if (withoutStep.kind === "ambiguous") assert.equal(withoutStep.reason, "OME XML: no z position");

  // With a nominal step it takes the derived path, confirmation included.
  const withStep = parseOmeXmlText(
    threePlaneXml(' PositionZ=""', ' PhysicalSizeZ="0.5" PhysicalSizeZUnit="mm"', "mm"),
  );
  assert.equal(withStep.kind, "derived");
  if (withStep.kind !== "derived") return;
  assert.deepEqual(
    withStep.frames.map((frame) => frame.zMm),
    [0, 0.5, 1],
  );
  assert.match(withStep.reason, /PhysicalSizeZ/);
  assert.doesNotMatch(withStep.reason, /PositionZ/);
});

test("H-02 late: a whitespace-only PositionZ attribute counts as missing as well", () => {
  const spaces = parseOmeXmlText(threePlaneXml(' PositionZ="   "', "", "mm"));
  assert.equal(spaces.kind, "ambiguous");
  if (spaces.kind === "ambiguous") assert.equal(spaces.reason, "OME XML: no z position");

  // A tab is whitespace too: `Number("\t ")` is 0, the spelling declares
  // nothing and the nominal step applies.
  const tabbed = parseOmeXmlText(
    threePlaneXml(' PositionZ="\t "', ' PhysicalSizeZ="0.5" PhysicalSizeZUnit="mm"', "mm"),
  );
  assert.equal(tabbed.kind, "derived");
  if (tabbed.kind !== "derived") return;
  assert.deepEqual(
    tabbed.frames.map((frame) => frame.zMm),
    [0, 0.5, 1],
  );
  assert.match(tabbed.reason, /PhysicalSizeZ/);
  assert.doesNotMatch(tabbed.reason, /PositionZ/);
});

test("H-02 late: a measured PositionZ of zero with an explicit unit stays a measured zero", () => {
  // The counterpart of the two tests above: a real zero is a real measured
  // position and stays `unique`. The unit-less `PositionZ="0"` is the
  // pre-existing `derived` case, pinned further up.
  const mapping = parseOmeXmlText(threePlaneXml(' PositionZ="0" PositionZUnit="mm"'));
  assert.equal(mapping.kind, "unique");
  if (mapping.kind !== "unique") return;
  assert.deepEqual(
    mapping.frames.map((frame) => frame.zMm),
    [0, 0, 0],
  );
});

test("H-02 late: the other numeric attributes treat an empty spelling as missing too", () => {
  // PhysicalSizeZ="" used to be a nominal step of exactly 0 mm for every
  // plane; it is a missing step and falls through to `no z position`.
  const emptyStep = parseOmeXmlText(threePlaneXml("", ' PhysicalSizeZ="" PhysicalSizeZUnit="mm"'));
  assert.equal(emptyStep.kind, "ambiguous");
  if (emptyStep.kind === "ambiguous") assert.equal(emptyStep.reason, "OME XML: no z position");

  // PhysicalSizeX="" is a missing pixel pitch, not a pitch of zero
  // millimetres: the lateral size is left unreported instead of being wrong.
  const emptyPitch =
    `${HEAD}<Image><Pixels SizeX="4" SizeY="4" SizeZ="1" SizeC="1" SizeT="1" ` +
    `PhysicalSizeX="" PhysicalSizeXUnit="mm">` +
    `<Plane TheZ="0" TheC="0" TheT="0" PositionZ="0" PositionZUnit="mm"/>` +
    `<TiffData IFD="0" FirstZ="0" FirstT="0" FirstC="0" PlaneCount="1"/></Pixels></Image></OME>`;
  const noPitch = parseOmeXmlText(emptyPitch);
  assert.equal(noPitch.kind, "unique");
  if (noPitch.kind === "unique") assert.equal(noPitch.physicalSizeXmm, undefined);

  // PlaneCount="" used to be read as 0 - a TiffData entry that maps no IFD at
  // all; the declared default of an absent PlaneCount is one plane.
  const emptyCount =
    `${HEAD}<Image><Pixels SizeX="4" SizeY="4" SizeZ="1" SizeC="1" SizeT="1" ` +
    `PhysicalSizeX="3.45" PhysicalSizeXUnit="µm">` +
    `<Plane TheZ="0" TheC="0" TheT="0" PositionZ="0" PositionZUnit="mm"/>` +
    `<TiffData IFD="0" FirstZ="0" FirstT="0" FirstC="0" PlaneCount=""/></Pixels></Image></OME>`;
  const mapped = parseOmeXmlText(emptyCount);
  assert.equal(mapped.kind, "unique");
  if (mapped.kind === "unique") assert.equal(mapped.frames.length, 1);
});

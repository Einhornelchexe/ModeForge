import assert from "node:assert/strict";
import test from "node:test";
import { parseOmeXmlText, readOmeXml } from "../../packages/image/src/ome.ts";

function buildOmeXml90Layers(unit: "µm" | "mm" | "nm" = "µm", sizeT = 1, sizeC = 1, tiffDataOverride?: string): string {
  const planes = Array.from({ length: 90 }, (_, z) => {
    const position = unit === "mm" ? z * 0.001 : unit === "nm" ? z * 1000 : z;
    return `<Plane TheZ="${z}" TheC="0" TheT="0" PositionZ="${position}" PositionZUnit="${unit}"/>`;
  }).join("");
  const tiffData =
    tiffDataOverride ??
    Array.from({ length: 90 }, (_, ifd) => `<TiffData IFD="${ifd}" FirstZ="${ifd}" FirstT="0" FirstC="0" PlaneCount="1"/>`).join("");
  return `<?xml version="1.0" encoding="UTF-8"?>
<OME xmlns="http://www.openmicroscopy.org/Schemas/OME/2016-06">
  <Image ID="Image:0">
    <Pixels SizeX="64" SizeY="48" SizeZ="90" SizeC="${sizeC}" SizeT="${sizeT}" DimensionOrder="XYZCT"
      PhysicalSizeX="3.45" PhysicalSizeXUnit="µm" PhysicalSizeY="1.15" PhysicalSizeYUnit="µm">
      ${planes}
      ${tiffData}
    </Pixels>
  </Image>
</OME>`;
}

function minimalTiffWithDescription(description: string): Uint8Array {
  const descBytes = new TextEncoder().encode(`${description}\0`);
  const width = 8;
  const height = 8;
  const ifdOffset = 8;
  const ifdBytes = 2 + 10 * 12 + 4;
  const descOffset = ifdOffset + ifdBytes;
  const stripOffset = descOffset + descBytes.length;
  const pixelBytes = width * height * 2;
  const total = stripOffset + pixelBytes;
  const file = new Uint8Array(total);
  const view = new DataView(file.buffer);
  view.setUint8(0, 0x49);
  view.setUint8(1, 0x49);
  view.setUint16(2, 42, true);
  view.setUint32(4, ifdOffset, true);
  view.setUint16(ifdOffset, 10, true);
  let p = ifdOffset + 2;
  const entry = (tag: number, type: number, count: number, value: number) => {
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

test("O-9.1 OME 90-layer header (~12 KB) yields unique IFD mapping", () => {
  const xml = buildOmeXml90Layers();
  assert.ok(xml.length >= 10_000 && xml.length <= 14_000, `xml length ${xml.length}`);
  const mapping = parseOmeXmlText(xml);
  assert.equal(mapping.kind, "unique");
  if (mapping.kind !== "unique") return;
  assert.equal(mapping.frames.length, 90);
  assert.equal(mapping.frames[0].ifd, 0);
  assert.equal(mapping.frames[89].ifd, 89);
  assert.equal(mapping.frames[10].zMm, 10 / 1000);
  const fromTiff = readOmeXml(minimalTiffWithDescription(xml));
  assert.equal(fromTiff.kind, "unique");
});

test("O-9.1 DOCTYPE and ENTITY declarations are rejected", () => {
  const base = buildOmeXml90Layers();
  const doctype = base.replace("<OME", "<!DOCTYPE foo [<!ENTITY x \"1\">]><OME");
  assert.equal(parseOmeXmlText(doctype).kind, "ambiguous");
  const entity = base.replace("<OME", "<!ENTITY x \"1\"><OME");
  assert.equal(parseOmeXmlText(entity).kind, "ambiguous");
});

test("O-9.1 ambiguous TiffData requires manual table", () => {
  const conflict = buildOmeXml90Layers(
    "µm",
    1,
    1,
    `<TiffData IFD="0" FirstZ="0" FirstT="0" FirstC="0" PlaneCount="1"/>
     <TiffData IFD="0" FirstZ="1" FirstT="0" FirstC="0" PlaneCount="1"/>`,
  );
  const mapping = parseOmeXmlText(conflict);
  assert.equal(mapping.kind, "ambiguous");
  if (mapping.kind === "ambiguous") {
    assert.match(mapping.reason, /IFD 0/);
  }
});

test("O-9.1 physical units convert to millimetres", () => {
  const um = parseOmeXmlText(buildOmeXml90Layers("µm"));
  assert.equal(um.kind, "unique");
  if (um.kind === "unique") assert.equal(um.frames[1].zMm, 0.001);

  const mm = parseOmeXmlText(buildOmeXml90Layers("mm"));
  assert.equal(mm.kind, "unique");
  if (mm.kind === "unique") assert.equal(mm.frames[2].zMm, 0.002);

  const nm = parseOmeXmlText(buildOmeXml90Layers("nm"));
  assert.equal(nm.kind, "unique");
  if (nm.kind === "unique") assert.equal(nm.frames[3].zMm, 0.003);
});

test("O-9.1 SizeT > 1 emits groupId; SizeC > 1 requires channel selection", () => {
  const repeats = parseOmeXmlText(buildOmeXml90Layers("µm", 2, 1));
  assert.equal(repeats.kind, "unique");
  if (repeats.kind === "unique") {
    assert.ok(repeats.frames.every((frame) => frame.groupId === `z${frame.z}`));
  }
  const channels = parseOmeXmlText(buildOmeXml90Layers("µm", 1, 2));
  assert.equal(channels.kind, "ambiguous");
  if (channels.kind === "ambiguous") assert.equal(channels.requiresChannelSelection, true);
});

test("O-9.1 numeric character references are rejected", () => {
  const xml = buildOmeXml90Layers().replace('DimensionOrder="XYZCT"', 'DimensionOrder="XYZCT&#59;"');
  const mapping = parseOmeXmlText(xml);
  assert.equal(mapping.kind, "ambiguous");
});

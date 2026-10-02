import assert from "node:assert/strict";
import test from "node:test";
import { campaignFileOrder, zFromFileName } from "../../apps/web/src/caustic-z-assist.ts";

test("zFromFileName preserves signed z values before numeric filename suffixes", () => {
  for (const name of [
    "z-12.5mm-01.tif",
    "z-12.5mm-1.tif",
    "z-12.5mm.1.tif",
    "z-12.5mm,2.tif",
    "z-12.5mm_1.tif",
    "beam_z-12.5mm_rep01.tif",
  ]) {
    assert.equal(zFromFileName(name), -12.5, name);
  }
  assert.equal(zFromFileName("z-3mm-2.tif"), -3);
  assert.equal(zFromFileName("z+12.5mm-01.tif"), 12.5);
});

test("zFromFileName does not guess malformed or date-like z marker attempts", () => {
  for (const name of ["z--3mm.tif", "z2026-10-02.tif", "z3-2.tif"]) {
    assert.equal(zFromFileName(name), null, name);
  }
});

test("documented z filename examples retain their values", () => {
  const hits: Array<[string, number]> = [
    ["z-12.5mm", -12.5],
    ["z+3.0mm", 3],
    ["z=3", 3],
    ["z_012p5", 12.5],
    ["z_1cm", 10],
    ["z250um", 0.25],
    ["z250µm", 0.25],
    ["z250μm", 0.25],
    ["-3.0mm", -3],
    ["beam_250um", 0.25],
    ["beam_z-12.5mm_rep01.tif", -12.5],
    ["Z-5mm", -5],
  ];
  for (const [name, expected] of hits) assert.equal(zFromFileName(name), expected, name);

  const nulls = [
    "img_0012",
    "frame3",
    "2026-10-02_run",
    "20261002",
    "exp10ms",
    "10m",
    "z20000mm",
    "20000mm",
    "z1_z2",
    "5mm_lens_20mm",
    "z2026-10-02",
  ];
  for (const name of nulls) assert.equal(zFromFileName(name), null, name);
});

test("campaignFileOrder sorts signed z values before filename suffixes", () => {
  assert.deepEqual(campaignFileOrder(["z+2mm-01.tif", "z-2mm-01.tif", "z+0mm-01.tif"]), [1, 2, 0]);
});

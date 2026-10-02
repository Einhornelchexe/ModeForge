import assert from "node:assert/strict";
import test from "node:test";
import {
  campaignFileOrder,
  compareNatural,
  draftsAfterBlur,
  fillZSequence,
  naturalFileOrder,
  parseZSequenceFields,
  zFromFileName,
} from "../../apps/web/src/caustic-z-assist.ts";

function sorted(names: string[]): string[] {
  return naturalFileOrder(names).map((i) => names[i]);
}

test("zFromFileName: marker and unit examples read to the expected mm value", () => {
  const hits: Array<[string, number]> = [
    ["z-12.5mm.tif", -12.5],
    ["z=+3.png", 3],
    ["z_012p5.tif", 12.5],
    ["z12.5.tif", 12.5],
    ["scan_Z 7,25 mm.png", 7.25],
    ["-3.0mm.tif", -3],
    ["beam_250um.png", 0.25],
    ["beam_250µm.png", 0.25],
    ["beam_250μm.png", 0.25],
    ["z_1cm", 10],
    ["a_z-3_b.tif", -3],
    ["beam_z+0mm_rep01.png", 0],
    ["beam_z-2mm_rep01.png", -2],
    ["C:\\data\\run1\\z-4mm.TIF", -4],
    ["x/beam_Z+2MM.OME.TIF", 2],
    ["z\u22122.5mm.tif", -2.5],
  ];
  for (const [name, expected] of hits) assert.equal(zFromFileName(name), expected, name);
  assert.ok(Object.is(zFromFileName("z-0mm.tif"), 0), "negative zero is normalised");
});

test("zFromFileName: image numbers, dates, foreign units and conflicts give null", () => {
  const nulls = [
    "img_0012.tif",
    "frame3.png",
    "-3.0.tif",
    "12.5.tif",
    "2026-10-02_run.tif",
    "20261002.tif",
    "02.10.2026.png",
    "z2026-10-02.tif",
    "zoom3.tif",
    "size12.png",
    "exp10ms.tif",
    "gain12.tif",
    "10m.tif",
    "z1_z2.tif",
    "5mm_lens_20mm.tif",
    "z99999.tif",
    "z12.5abc.tif",
    "z.tif",
    "",
  ];
  for (const name of nulls) assert.equal(zFromFileName(name), null, name);
});

test("zFromFileName: a sign counts only at the start or after _, space or =", () => {
  assert.equal(zFromFileName("foo-3mm.tif"), 3);
  assert.equal(zFromFileName("foo_-3mm.tif"), -3);
  assert.equal(zFromFileName("foo -3mm.tif"), -3);
  assert.equal(zFromFileName("foo=-3mm.tif"), -3);
  assert.equal(zFromFileName("foo+3mm.tif"), 3);
});

test("zFromFileName: equal repeated values are not a conflict", () => {
  assert.equal(zFromFileName("z2mm_z2mm.tif"), 2);
  assert.equal(zFromFileName("z-1mm_check_z-1.tif"), -1);
});

test("naturalFileOrder: digit runs compare by value, case and extension do not matter", () => {
  assert.deepEqual(sorted(["img10.tif", "img2.tif", "img1.tif"]), ["img1.tif", "img2.tif", "img10.tif"]);
  assert.deepEqual(sorted(["B.png", "a.png", "C.png"]), ["a.png", "B.png", "C.png"]);
  assert.deepEqual(sorted(["run_z-2mm_rep10.png", "run_z-2mm_rep9.png"]), ["run_z-2mm_rep9.png", "run_z-2mm_rep10.png"]);
  // The directory part is ignored.
  assert.deepEqual(sorted(["b/img1.tif", "a/img2.tif"]), ["b/img1.tif", "a/img2.tif"]);
});

test("naturalFileOrder: 40-digit numbers compare exactly, without Number or BigInt", () => {
  const a = `scan${"1".repeat(39)}2.tif`;
  const b = `scan${"1".repeat(39)}3.tif`;
  const c = `scan${"1".repeat(41)}.tif`;
  assert.deepEqual(sorted([c, b, a]), [a, b, c]);
  const small = "x0000000000000000000000000000000000000009.tif";
  const big = "x10.tif";
  assert.deepEqual(sorted([big, small]), [small, big]);
});

test("naturalFileOrder: ties go to fewer leading zeros, then the full name, then the input position", () => {
  assert.deepEqual(sorted(["img02.tif", "img2.tif", "img002.tif"]), ["img2.tif", "img02.tif", "img002.tif"]);
  // Same stem, different extension: the full original name decides.
  assert.deepEqual(sorted(["img1.tiff", "img1.tif"]), ["img1.tif", "img1.tiff"]);
  // Fully identical names keep their input order (stable permutation).
  assert.deepEqual(naturalFileOrder(["a.tif", "a.tif", "a.tif"]), [0, 1, 2]);
  assert.deepEqual(naturalFileOrder(["b.tif", "a.tif", "b.tif", "a.tif"]), [1, 3, 0, 2]);
  assert.deepEqual(naturalFileOrder([]), []);
});

test("compareNatural is antisymmetric and does not depend on the locale", () => {
  const names = ["a1", "a01", "A1", "ä1", "a", "a_1", "a10", "a2"];
  for (const x of names) {
    for (const y of names) {
      assert.equal(Math.sign(compareNatural(x, y)) + 0, -Math.sign(compareNatural(y, x)) + 0, `${x} / ${y}`);
    }
  }
  // Non-ASCII letters sort by code point, after plain Latin letters.
  assert.ok(compareNatural("z1", "ä1") < 0);
});

test("fillZSequence: fills included rows in order, one plane per perPlane rows", () => {
  const rows = [
    { id: "a", included: true },
    { id: "skip", included: false },
    { id: "b", included: true },
    { id: "c", included: true },
    { id: "d", included: true },
  ];
  const result = fillZSequence(rows, { startMm: -2, stepMm: 2, perPlane: 2 });
  assert.ok(result.ok);
  if (!result.ok) return;
  assert.deepEqual([...result.zById.entries()], [["a", "-2"], ["b", "-2"], ["c", "0"], ["d", "0"]]);
  assert.equal(result.planeCount, 2);
  assert.equal(result.partialLastPlane, false);
  assert.equal(result.filledRows, 4);
});

test("fillZSequence: floating-point steps are rounded to six decimals (0, 0.1, 0.2, 0.3)", () => {
  const rows = [0, 1, 2, 3].map((i) => ({ id: `r${i}`, included: true }));
  const result = fillZSequence(rows, { startMm: 0, stepMm: 0.1, perPlane: 1 });
  assert.ok(result.ok);
  if (!result.ok) return;
  assert.deepEqual([...result.zById.values()], ["0", "0.1", "0.2", "0.3"]);
  const down = fillZSequence(rows, { startMm: 0, stepMm: -0.1, perPlane: 1 });
  assert.ok(down.ok);
  if (!down.ok) return;
  assert.deepEqual([...down.zById.values()], ["0", "-0.1", "-0.2", "-0.3"]);
});

test("fillZSequence: a last plane with fewer frames is reported", () => {
  const rows = [0, 1, 2, 3, 4].map((i) => ({ id: `r${i}`, included: true }));
  const result = fillZSequence(rows, { startMm: 1, stepMm: 1, perPlane: 2 });
  assert.ok(result.ok);
  if (!result.ok) return;
  assert.equal(result.planeCount, 3);
  assert.equal(result.partialLastPlane, true);
  assert.equal(result.zById.get("r4"), "3");
});

test("fillZSequence: every failure reason", () => {
  const rows = [{ id: "a", included: true }, { id: "b", included: true }];
  const ok = { startMm: 0, stepMm: 1, perPlane: 1 };
  const reason = (rs: typeof rows, o: typeof ok) => {
    const r = fillZSequence(rs, o);
    return r.ok ? "ok" : r.reason;
  };
  assert.equal(reason(rows, { ...ok, startMm: Number.NaN }), "start");
  assert.equal(reason(rows, { ...ok, startMm: Infinity }), "start");
  assert.equal(reason(rows, { ...ok, startMm: 10001 }), "start");
  assert.equal(reason(rows, { ...ok, stepMm: 0 }), "step");
  assert.equal(reason(rows, { ...ok, stepMm: Number.NaN }), "step");
  assert.equal(reason(rows, { ...ok, perPlane: 0 }), "per-plane");
  assert.equal(reason(rows, { ...ok, perPlane: 1.5 }), "per-plane");
  assert.equal(reason(rows, { ...ok, perPlane: 1001 }), "per-plane");
  assert.equal(reason(rows, { ...ok, perPlane: Number.NaN }), "per-plane");
  assert.equal(reason([], ok), "no-rows");
  assert.equal(reason([{ id: "a", included: false }], ok), "no-rows");
  assert.equal(reason(rows, { ...ok, perPlane: 3 }), "per-plane-too-big");
  assert.equal(reason(rows, { ...ok, startMm: -10000, stepMm: -3 }), "ok");
});

test("parseZSequenceFields: comma and point, trimmed; empty or malformed fields become NaN", () => {
  assert.deepEqual(parseZSequenceFields(" -2,5 ", "0.5", " 3 "), { startMm: -2.5, stepMm: 0.5, perPlane: 3 });
  assert.deepEqual(parseZSequenceFields("\u22122", "+1", "2"), { startMm: -2, stepMm: 1, perPlane: 2 });
  const bad = parseZSequenceFields("", "abc", "0x10");
  assert.ok(Number.isNaN(bad.startMm));
  assert.ok(Number.isNaN(bad.stepMm));
  assert.ok(Number.isNaN(bad.perPlane));
  const empty = parseZSequenceFields("0", "", "1");
  assert.equal(empty.startMm, 0);
  assert.ok(Number.isNaN(empty.stepMm));
});

function byCampaignOrder(names: string[]): string[] {
  return campaignFileOrder(names).map((i) => names[i]);
}

test("campaignFileOrder: every name with a z sorts by z, mixed signs ascending", () => {
  assert.deepEqual(
    byCampaignOrder(["beam_z+0mm.png", "beam_z+2mm.png", "beam_z-2mm.png"]),
    ["beam_z-2mm.png", "beam_z+0mm.png", "beam_z+2mm.png"],
  );
  assert.deepEqual(byCampaignOrder(["z10mm.tif", "z-5mm.tif", "z2.5mm.tif", "z_250um.tif"]), [
    "z-5mm.tif",
    "z_250um.tif",
    "z2.5mm.tif",
    "z10mm.tif",
  ]);
});

test("campaignFileOrder: equal z follows natural name order (rep01, rep02, rep10) and is stable", () => {
  assert.deepEqual(
    byCampaignOrder(["b_z1mm_rep10.png", "b_z0mm_rep02.png", "b_z1mm_rep02.png", "b_z0mm_rep01.png", "b_z1mm_rep01.png"]),
    ["b_z0mm_rep01.png", "b_z0mm_rep02.png", "b_z1mm_rep01.png", "b_z1mm_rep02.png", "b_z1mm_rep10.png"],
  );
  assert.deepEqual(campaignFileOrder(["z1mm.tif", "z1mm.tif"]), [0, 1]);
});

test("campaignFileOrder: one name without z gives the natural name order for all", () => {
  const names = ["beam_z+2mm.png", "beam_z-2mm.png", "img_0012.png", "beam_z+0mm.png"];
  assert.deepEqual(campaignFileOrder(names), naturalFileOrder(names));
  assert.deepEqual(campaignFileOrder([]), []);
});

test("draftsAfterBlur keeps the three z-sequence texts and drops everything else", () => {
  const kept = draftsAfterBlur({
    causticSeqStart: "-2",
    causticSeqStep: "2",
    causticSeqPer: "3",
    "causticZ-row": "1",
    wl: "1064",
  });
  assert.deepEqual(kept, { causticSeqStart: "-2", causticSeqStep: "2", causticSeqPer: "3" });
  assert.deepEqual(draftsAfterBlur({ wl: "1" }), {});
  assert.deepEqual(draftsAfterBlur({ causticSeqStep: "" }), { causticSeqStep: "" });
});

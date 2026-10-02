import assert from "node:assert/strict";
import test from "node:test";
import type { ImagePreflightResult } from "../../packages/api/src/index.ts";
import { CAUSTIC_INFO_KEYS, strings } from "../../apps/web/src/i18n.ts";
import {
  derivedZOrigin,
  fileEntryFromPreflight,
  renderCampaignTable,
  renderCausticTab,
  renderZAssist,
  suggestCampaignRowsFromPreflight,
} from "../../apps/web/src/views/caustic.ts";
import { initialCausticTabState } from "../../apps/web/src/state.ts";
import { S } from "../../apps/web/src/store.ts";

const T = strings("en");
const DE = strings("de");

function single(overrides: Partial<ImagePreflightResult> = {}): ImagePreflightResult {
  return {
    fileName: "x.png",
    format: "png",
    pageCount: 1,
    pages: [{ pageIndex: 0, blockers: [] }],
    ome: { kind: "absent" },
    warnings: [],
    ...overrides,
  };
}

function suggest(fileName: string, preflight: ImagePreflightResult) {
  return suggestCampaignRowsFromPreflight({ sourceFileId: "src", fileName, preflight });
}

test("a single image with z in its name gets a suggestion, never a filled z", () => {
  const rows = suggest("beam_z-2mm_rep01.png", single());
  assert.equal(rows.length, 1);
  assert.equal(rows[0].zMm, "");
  assert.equal(rows[0].groupId, "");
  assert.equal(rows[0].derivedZMm, "-2");
  assert.equal(suggest("beam_z+0mm_rep01.png", single())[0].derivedZMm, "0");
  assert.equal(suggest("beam_250um.png", single())[0].derivedZMm, "0.25");
});

test("no suggestion for a bare image number or for a multi-page file without OME", () => {
  assert.equal(suggest("img_0012.tif", single())[0].derivedZMm, undefined);
  const multi = single({
    fileName: "z-3mm.tif",
    pageCount: 2,
    pages: [{ pageIndex: 0, blockers: [] }, { pageIndex: 1, blockers: [] }],
  });
  const rows = suggest("z-3mm.tif", multi);
  assert.equal(rows.length, 2);
  assert.ok(rows.every((row) => row.derivedZMm === undefined && row.zMm === ""));
});

test("unique and derived OME maps are unchanged by the file name", () => {
  const unique = suggest(
    "z-9mm.tif",
    single({ ome: { kind: "unique", frames: [{ ifd: 0, z: 0, t: 0, c: 0, zMm: 4 }] } }),
  );
  assert.equal(unique[0].zMm, "4");
  assert.equal(unique[0].derivedZMm, undefined);
  const derived = suggest(
    "z-9mm.tif",
    single({ ome: { kind: "derived", reason: "r", frames: [{ ifd: 0, z: 0, t: 0, c: 0, zMm: 1.5 }] } }),
  );
  assert.equal(derived[0].zMm, "");
  assert.equal(derived[0].derivedZMm, "1.5");
});

test("derivedZOrigin tells the file name from the OME map", () => {
  const nameRows = suggest("z-2mm.png", single());
  const nameEntry = fileEntryFromPreflight("src", single());
  assert.equal(derivedZOrigin([nameEntry], nameRows[0]), "name");
  const omePre = single({ ome: { kind: "derived", reason: "r", frames: [{ ifd: 0, z: 0, t: 0, c: 0, zMm: 1 }] } });
  const omeRows = suggest("stack.tif", omePre);
  assert.equal(derivedZOrigin([fileEntryFromPreflight("src", omePre)], omeRows[0]), "ome");
  assert.equal(derivedZOrigin([], omeRows[0]), "ome");
  assert.equal(derivedZOrigin([nameEntry], { sourceFileId: "src" }), null);
});

test("the campaign card marks a name suggestion and offers the shared adopt action", () => {
  const rows = suggest("beam_z-2mm_rep01.png", single());
  const saved = { ...S.caustic };
  S.caustic = { ...initialCausticTabState(), files: [fileEntryFromPreflight("src", single())], rows };
  const html = renderCausticTab(T);
  assert.match(html, /from file name, please check/);
  assert.match(html, /Adopt z from file names/);
  assert.match(html, /data-act="caustic-accept-derived-z"/);
  assert.match(html, /placeholder="-2"/);
  assert.match(html, /New files are sorted by the z in their names/);
  assert.doesNotMatch(html, /derived, please check/);
  const de = renderCausticTab(DE);
  assert.match(de, /aus dem Dateinamen, bitte prüfen/);
  assert.match(de, /z aus Dateinamen übernehmen/);
  assert.match(de, /Neue Dateien werden nach dem z im Namen sortiert/);
  S.caustic = saved;
});

test("renderZAssist: three data-k fields without data-blur, the fill button, open while z is missing", () => {
  const rows = suggest("a.png", single());
  const html = renderZAssist(T, { rows, fieldValue: (_key, fallback) => fallback });
  for (const key of ["causticSeqStart", "causticSeqStep", "causticSeqPer"]) {
    assert.match(html, new RegExp(`data-k="${key}"`));
  }
  assert.doesNotMatch(html, /data-blur/);
  assert.match(html, /data-act="caustic-z-seq-fill"/);
  assert.match(html, /<details[^>]* open/);
  assert.match(html, /Fill z sequence/);
  const filled = renderZAssist(T, { rows: rows.map((row) => ({ ...row, zMm: "1" })), fieldValue: (_k, f) => f });
  assert.doesNotMatch(filled, /<details[^>]* open/);
  assert.equal(renderZAssist(T, { rows: [], fieldValue: (_k, f) => f }), "");
  const draft = renderZAssist(T, { rows, fieldValue: (key, f) => (key === "causticSeqStep" ? "0,5" : f) });
  assert.match(draft, /data-k="causticSeqStep"[^>]*value="0,5"/);
  assert.match(renderZAssist(DE, { rows, fieldValue: (_k, f) => f }), /z-Folge füllen/);
});

test("the table sits inside the same card as the helper and the group button names the source", () => {
  const rows = suggest("beam_z-2mm_rep01.png", single());
  const html = renderCampaignTable(T, "en", {
    rows,
    files: [fileEntryFromPreflight("src", single())],
    observations: {},
    selectedRowId: null,
    zGroupOpen: {},
    fieldValue: (_k, f) => f,
  });
  assert.match(html, /Adopt z from file names/);
  assert.doesNotMatch(html, /Adopt z from file metadata/);
});

test("new info keys and texts exist in both languages and use no standards names", () => {
  assert.ok(CAUSTIC_INFO_KEYS.includes("nameZ"));
  assert.ok(CAUSTIC_INFO_KEYS.includes("zSequence"));
  for (const t of [T, DE]) {
    assert.ok(t.causticInfo.nameZ.length > 20);
    assert.ok(t.causticInfo.zSequence.length > 20);
    for (const reason of ["start", "step", "per-plane", "no-rows", "per-plane-too-big"]) {
      assert.ok(t.causticZSeqProblem(reason).length > 5, reason);
    }
    assert.match(t.causticZSeqPartial(5, 2), /5/);
  }
});

import assert from "node:assert/strict";
import test from "node:test";
import {
  fillCausticRowZ,
  initialCausticTabState,
  type CampaignEffectLog,
  type CausticCampaignRow,
} from "../../apps/web/src/state.ts";

function row(id: string, over: Partial<CausticCampaignRow> = {}): CausticCampaignRow {
  return { id, sourceFileId: id, fileName: `${id}.png`, pageIndex: 0, zMm: "", groupId: "", included: true, ...over };
}

function stateWith(rows: CausticCampaignRow[]) {
  return { ...initialCausticTabState(), rows };
}

test("fillCausticRowZ: writes z, strips the suggestion, keeps an empty group empty; z moved is an observation input", () => {
  const log: CampaignEffectLog = [];
  const state = stateWith([row("a", { derivedZMm: "-2" }), row("b")]);
  const next = fillCausticRowZ(state, new Map([["a", "-2"], ["b", "0"]]), log);
  assert.notEqual(next, state);
  assert.equal(next.rows[0].zMm, "-2");
  assert.equal(next.rows[0].derivedZMm, undefined);
  assert.equal(next.rows[0].groupId, "");
  assert.equal(next.rows[1].zMm, "0");
  assert.equal(log.length, 1);
});

test("fillCausticRowZ: an automatic z:<old z> group is reset, an own group id stays", () => {
  const state = stateWith([
    row("auto", { zMm: "1", groupId: "z:1" }),
    row("own", { zMm: "1", groupId: "plane-A" }),
  ]);
  const next = fillCausticRowZ(state, new Map([["auto", "2"], ["own", "2"]]));
  assert.equal(next.rows[0].groupId, "");
  assert.equal(next.rows[1].groupId, "plane-A");
  assert.equal(next.rows[0].zMm, "2");
});

test("fillCausticRowZ: rows not in the map are untouched; nothing to change returns the identical state", () => {
  const state = stateWith([row("a", { zMm: "3", groupId: "z:3" }), row("b", { zMm: "7" })]);
  const same = fillCausticRowZ(state, new Map([["a", "3"]]));
  assert.equal(same, state);
  const log: CampaignEffectLog = [];
  const other = fillCausticRowZ(state, new Map([["x", "9"]]), log);
  assert.equal(other, state);
  assert.equal(log.length, 0);
  const moved = fillCausticRowZ(state, new Map([["a", "4"]]));
  assert.equal(moved.rows[1], state.rows[1]);
});

test("fillCausticRowZ: only a pending suggestion removed moves no input and logs no transition", () => {
  const log: CampaignEffectLog = [];
  const state = stateWith([row("a", { zMm: "5", derivedZMm: "5" })]);
  const next = fillCausticRowZ(state, new Map([["a", "5"]]), log);
  assert.notEqual(next, state);
  assert.equal(next.rows[0].derivedZMm, undefined);
  assert.equal(log.length, 0);
});

test("fillCausticRowZ: an unchanged z keeps its automatic group and returns the identical state", () => {
  const state = stateWith([row("a", { zMm: "1", groupId: "z:1" })]);
  const next = fillCausticRowZ(state, new Map([["a", "1"]]));
  assert.equal(next, state);
});

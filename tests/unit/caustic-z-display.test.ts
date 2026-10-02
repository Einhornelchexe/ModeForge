import assert from "node:assert/strict";
import test from "node:test";
import { formatZDisplay } from "../../apps/web/src/caustic-z-assist.ts";
import {
  applyCausticRowParam,
  initialCausticTabState,
  type CausticCampaignRow,
} from "../../apps/web/src/state.ts";

function row(id: string, over: Partial<CausticCampaignRow> = {}): CausticCampaignRow {
  return { id, sourceFileId: id, fileName: `${id}.png`, pageIndex: 0, zMm: "", groupId: "", included: true, ...over };
}

function stateWith(rows: CausticCampaignRow[]) {
  return { ...initialCausticTabState(), rows };
}

test("formatZDisplay removes float noise and preserves plain values", () => {
  assert.equal(formatZDisplay("-13.200000000000001"), "-13.2");
  assert.equal(formatZDisplay("-1.200000000000002"), "-1.2");
  assert.equal(formatZDisplay("-27.5"), "-27.5");
  assert.equal(formatZDisplay("3"), "3");
  assert.equal(formatZDisplay("0.25"), "0.25");
  assert.equal(formatZDisplay("-0"), "0");
  assert.equal(formatZDisplay("abc"), "abc");
  assert.equal(formatZDisplay(""), "");
  assert.equal(formatZDisplay(undefined), "");
});

test("applyCausticRowParam treats formatted z as unchanged", () => {
  const rowId = "a";
  const state = stateWith([row(rowId, { zMm: "-13.200000000000001" })]);
  const same = applyCausticRowParam(state, `causticZ-${rowId}`, "-13.2");
  assert.equal(same, state);

  const changed = applyCausticRowParam(state, `causticZ-${rowId}`, "-13.3");
  assert.notEqual(changed, state);
  assert.equal(changed?.rows[0].zMm, "-13.3");
});

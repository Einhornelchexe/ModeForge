import assert from "node:assert/strict";
import test from "node:test";
import { infoPanelAction, placeInfoPanel } from "../../apps/web/src/info-panel-position.ts";

test("prefers placement below when there is room", () => {
  assert.deepEqual(
    placeInfoPanel(
      { left: 40, top: 20, right: 60, bottom: 40 },
      { width: 100, height: 50 },
      { width: 500, height: 400 },
    ),
    { left: 40, top: 46, placement: "below" },
  );
});

test("places panel above near the bottom when there is more room above", () => {
  assert.deepEqual(
    placeInfoPanel(
      { left: 40, top: 300, right: 60, bottom: 320 },
      { width: 100, height: 100 },
      { width: 500, height: 400 },
    ),
    { left: 40, top: 194, placement: "above" },
  );
});

test("clamps horizontally near the right edge", () => {
  assert.deepEqual(
    placeInfoPanel(
      { left: 450, top: 20, right: 470, bottom: 40 },
      { width: 100, height: 50 },
      { width: 500, height: 400 },
    ),
    { left: 388, top: 46, placement: "below" },
  );
});

test("keeps the left edge at the margin when the panel is wider than the viewport", () => {
  assert.deepEqual(
    placeInfoPanel(
      { left: 30, top: 20, right: 50, bottom: 40 },
      { width: 600, height: 50 },
      { width: 500, height: 400 },
    ),
    { left: 12, top: 46, placement: "below" },
  );
});

test("clamps a panel taller than both sides to the top margin", () => {
  assert.deepEqual(
    placeInfoPanel(
      { left: 40, top: 250, right: 60, bottom: 270 },
      { width: 100, height: 500 },
      { width: 500, height: 400 },
    ),
    { left: 40, top: 12, placement: "above" },
  );
});

test("rounds computed coordinates to whole pixels", () => {
  const position = placeInfoPanel(
    { left: 20.4, top: 20, right: 40, bottom: 40.2 },
    { width: 90, height: 50 },
    { width: 300, height: 200 },
  );
  assert.deepEqual(position, { left: 20, top: 46, placement: "below" });
  assert.equal(Number.isInteger(position.left), true);
  assert.equal(Number.isInteger(position.top), true);
});

test("infoPanelAction keeps or resets a panel when leaving based on visibility", () => {
  assert.equal(infoPanelAction("leave", { hovered: false, focusWithin: false }), "reset");
  assert.equal(infoPanelAction("leave", { hovered: true, focusWithin: false }), "keep");
  assert.equal(infoPanelAction("leave", { hovered: false, focusWithin: true }), "keep");
  assert.equal(infoPanelAction("leave", { hovered: true, focusWithin: true }), "keep");
});

test("infoPanelAction repositions visible panels after viewport changes", () => {
  assert.equal(infoPanelAction("viewport", { hovered: false, focusWithin: false }), "reset");
  assert.equal(infoPanelAction("viewport", { hovered: true, focusWithin: false }), "reposition");
  assert.equal(infoPanelAction("viewport", { hovered: false, focusWithin: true }), "reposition");
  assert.equal(infoPanelAction("viewport", { hovered: true, focusWithin: true }), "reposition");
});

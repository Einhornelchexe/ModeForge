import assert from "node:assert/strict";
import test from "node:test";
import {
  BUNDLE_FIT_ORDER_KEY,
  clearCampaignRecovery,
  initialCausticTabState,
  invalidateCaustic,
  splitBundleFit,
} from "../../apps/web/src/state.ts";

const axis = {
  fitStatus: "ok",
  w0Mm: 1,
  z0Mm: 0,
  m2: 1,
  zRMm: 1,
  reasons: [],
};
const fitBody = {
  fingerprint: "f",
  wavelengthUm: 1.064,
  includedGroupIds: [],
  warnings: [],
  x: axis,
  y: axis,
};
const order = {
  schemaVersion: "1",
  groups: [],
  calibration: { pitchX: { kind: "fixed" } },
};

test("initial caustic state has no preserved fit order", () => {
  assert.equal(initialCausticTabState().fitOrder, null, "fit order starts unset");
});

test("splitBundleFit separates and preserves optional fit order", () => {
  const withOrder = splitBundleFit(
    { ...fitBody, [BUNDLE_FIT_ORDER_KEY]: order },
    "fit.json",
  );
  assert.deepEqual(withOrder.fitOrder, order, "the fit order is preserved");
  assert.equal(
    BUNDLE_FIT_ORDER_KEY in withOrder.fit,
    false,
    "the fit order is removed from the fit body",
  );

  const withoutOrder = splitBundleFit(fitBody, "fit.json");
  assert.equal(withoutOrder.fitOrder, null, "missing fit order becomes null");
  assert.deepEqual(withoutOrder.fit, fitBody, "the fit body remains unchanged");
});

test("splitBundleFit rejects invalid preserved fit orders", () => {
  assert.throws(
    () => splitBundleFit({ ...fitBody, [BUNDLE_FIT_ORDER_KEY]: 5 }, "fit.json"),
    "a non-object fit order is rejected",
  );
  assert.throws(
    () =>
      splitBundleFit(
        {
          ...fitBody,
          [BUNDLE_FIT_ORDER_KEY]: { ...order, schemaVersion: "2" },
        },
        "fit.json",
      ),
    "an unsupported fit-order schema version is rejected",
  );
  assert.throws(
    () =>
      splitBundleFit(
        {
          ...fitBody,
          [BUNDLE_FIT_ORDER_KEY]: { schemaVersion: "1", calibration: {} },
        },
        "fit.json",
      ),
    "a fit order without groups is rejected",
  );
});

test("fit-order lifecycle follows fit invalidation but survives recovery clearing", () => {
  const state = {
    ...initialCausticTabState(),
    fit: fitBody as never,
    fitOrder: order as never,
  };

  const fitInvalidated = invalidateCaustic(state, "fit");
  assert.equal(fitInvalidated.fitOrder, null, "fit invalidation clears fit order");
  assert.equal(fitInvalidated.fit, null, "fit invalidation clears the fit");

  const observationsInvalidated = invalidateCaustic(state, "observations");
  assert.equal(
    observationsInvalidated.fitOrder,
    null,
    "observation invalidation clears fit order",
  );

  assert.strictEqual(
    clearCampaignRecovery(state).fitOrder,
    state.fitOrder,
    "clearing recovery retains the same fit-order object",
  );
});

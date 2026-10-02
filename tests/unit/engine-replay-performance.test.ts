// Node-side unit check for the archive-check reference measurement used by
// the cross-engine replay gate. Keeps the CI selector minimal: three runs is
// enough to prove the helper records, aggregates and accepts correctly.

import assert from "node:assert/strict";
import { test } from "node:test";
import { measureArchiveCheckTimings } from "../engine-replay/exchange.ts";

test("measureArchiveCheckTimings records accepted finite runs with ordered quartiles", () => {
  const timings = measureArchiveCheckTimings(3);

  assert.equal(timings.runMs.length, 3);
  for (const runMs of timings.runMs) {
    assert.ok(Number.isFinite(runMs), `run time must be finite, got ${runMs}`);
    assert.ok(runMs > 0, `run time must be positive, got ${runMs}`);
  }
  assert.equal(timings.allAccepted, true);
  assert.ok(Number.isFinite(timings.medianMs));
  assert.ok(Number.isFinite(timings.p95Ms));
  assert.ok(timings.medianMs <= timings.p95Ms, `median ${timings.medianMs} must not exceed p95 ${timings.p95Ms}`);
});

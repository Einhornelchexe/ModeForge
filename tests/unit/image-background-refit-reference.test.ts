import assert from "node:assert/strict";
import test from "node:test";

import {
  applyBackground,
  planBackgroundRefit,
  type BackgroundRect,
} from "../../packages/image/src/background.ts";

const dtype = "float32" as const;

type Method = "rect-median" | "robust-plane";

function makeField(width: number, height: number): number[] {
  const values: number[] = [];
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      values.push(12 + 0.31 * x - 0.17 * y + ((7 * x + 11 * y) % 9) * 0.13);
    }
  }
  return values;
}

function planFor(
  width: number,
  height: number,
  method: Method,
  rects: BackgroundRect[],
  pixels?: ArrayLike<number>,
) {
  return planBackgroundRefit(width, height, { method, rects }, dtype, pixels);
}

function planValues(plan: Extract<ReturnType<typeof planFor>, { ok: true }>, pixels: ArrayLike<number>): Float64Array {
  return Float64Array.from(plan.referenceIndices, (index) => pixels[index]);
}

for (const method of ["rect-median", "robust-plane"] as const) {
  for (const rects of [
    [{ x0: 1, y0: 1, width: 7, height: 6 }],
    [
      { x0: 1, y0: 1, width: 7, height: 6 },
      { x0: 4, y0: 3, width: 5, height: 5 },
    ],
  ]) {
    test(`${method} refit plan matches observation finite samples (${rects.length} rect${rects.length === 1 ? "" : "s"})`, () => {
      const width = 11;
      const height = 10;
      const pixels = makeField(width, height);
      for (let i = 0; i < pixels.length; i += 1) {
        if ((i * 7 + 3) % 11 === 0) pixels[i] = Number.NaN;
      }

      const plan = planFor(width, height, method, rects, pixels);
      if (!plan.ok) assert.fail(`expected a plan, received ${plan.reason}`);
      const fitted = plan.fit(planValues(plan, pixels));
      if (!fitted.ok) assert.fail(`expected fit success, received ${fitted.reason}`);

      const observed = applyBackground(
        { pixels, width, height, dtype },
        { method, rects },
      );
      if (method === "rect-median") {
        assert.equal(fitted.parameters.kind, "offset");
        assert.equal(fitted.parameters.offsetCounts, observed.offsetCounts);
      } else {
        assert.equal(fitted.parameters.kind, "plane");
        assert.ok(observed.plane);
        assert.equal(fitted.parameters.b0Counts, observed.plane.b0Counts);
        assert.equal(fitted.parameters.bxCountsPerPx, observed.plane.bxCountsPerPx);
        assert.equal(fitted.parameters.byCountsPerPx, observed.plane.byCountsPerPx);
        assert.equal(fitted.parameters.xMeanPx, observed.plane.xMeanPx);
        assert.equal(fitted.parameters.yMeanPx, observed.plane.yMeanPx);
      }
    });
  }
}

test("finite reference sample thresholds count only the observation's finite pixels", () => {
  const width = 3;
  const height = 3;
  const rects = [{ x0: 0, y0: 0, width, height }];
  const nineFinite = Array.from({ length: 9 }, (_, i) => i + 1);
  const eightFinite = nineFinite.map((value, i) => (i === 8 ? Number.NaN : value));
  const allNonFinite = Array.from({ length: 9 }, () => Number.NaN);

  for (const method of ["rect-median", "robust-plane"] as const) {
    const nine = planFor(width, height, method, rects, nineFinite);
    if (!nine.ok) assert.fail(`expected nine-sample plan, received ${nine.reason}`);
    assert.equal(nine.referenceIndices.length, 9);

    assert.deepEqual(planFor(width, height, method, rects, eightFinite), {
      ok: false,
      reason: "insufficient-reference-samples",
    });
    assert.deepEqual(planFor(width, height, method, rects, allNonFinite), {
      ok: false,
      reason: "insufficient-reference-samples",
    });
  }
});

test("robust-plane finite reference samples confined to one row are singular", () => {
  const width = 8;
  const height = 5;
  const rects = [{ x0: 0, y0: 0, width, height }];
  const pixels = Array.from({ length: width * height }, (_, i) =>
    Math.floor(i / width) === 2 ? i + 1 : Number.NaN,
  );
  assert.deepEqual(planFor(width, height, "robust-plane", rects, pixels), {
    ok: false,
    reason: "reference-singular",
  });
});

test("fully finite plans match with and without observation pixels, including median subsampling", () => {
  const width = 1025;
  const height = 1024;
  const pixels = new Float64Array(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      pixels[y * width + x] = 10 + 0.01 * x + 0.02 * y;
    }
  }
  const rects = [{ x0: 0, y0: 0, width, height }];

  for (const method of ["rect-median", "robust-plane"] as const) {
    const withoutObservation = planFor(width, height, method, rects);
    const withObservation = planFor(width, height, method, rects, pixels);
    if (!withoutObservation.ok) assert.fail(`expected plan, received ${withoutObservation.reason}`);
    if (!withObservation.ok) assert.fail(`expected plan, received ${withObservation.reason}`);
    assert.deepEqual(withObservation.referenceIndices, withoutObservation.referenceIndices);
    const expected = withoutObservation.fit(planValues(withoutObservation, pixels));
    const actual = withObservation.fit(planValues(withObservation, pixels));
    assert.deepEqual(actual, expected);
  }
});

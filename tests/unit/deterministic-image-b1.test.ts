import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { scanSource } from "../../scripts/check-deterministic-math.mjs";
import { dmath, mulberry32, uniformOpen01 } from "../../packages/core/src/index.ts";
import type { LabAxisMapping, RadiometryDescriptor } from "../../packages/caustic/src/contracts.ts";
import type { BackgroundRect } from "../../packages/image/src/background.ts";
import { buildCausticFrameObservation, causticObservationFingerprint } from "../../packages/image/src/caustic.ts";
import type { ImageCalibration } from "../../packages/image/src/contracts.ts";
import { causticDecimationFactor, createNoisePairStream } from "../../packages/image/src/frame-null.ts";

const B1_TRACK_FILES = [
  "packages/image/src/caustic.ts",
  "packages/image/src/frame-null.ts",
  "packages/image/src/caustic-roi.ts",
  "packages/image/src/lab-mapping.ts",
  "packages/image/src/radiometry.ts",
  "packages/image/src/caustic-sweep.ts",
  "packages/image/src/stability.ts",
];

const FORBIDDEN_HIT_KINDS = new Set([
  "native-call",
  "power-operator",
  "alias",
  "destructure",
  "computed-access",
]);

test("track B1 structural determinism: no forbidden native math or alias patterns in product files", () => {
  for (const relativePath of B1_TRACK_FILES) {
    const fullPath = resolve(relativePath);
    const content = readFileSync(fullPath, "utf8");
    const hits = scanSource(content, relativePath);
    const violations = hits.filter((h) => FORBIDDEN_HIT_KINDS.has(h.kind));
    assert.deepEqual(
      violations,
      [],
      `expected 0 forbidden determinism hits in ${relativePath}, but found ${violations.length}`,
    );
  }
});

test("power-of-two helpers at boundaries: causticDecimationFactor directly below, on, and above thresholds", () => {
  const relEps = 1e-12;

  // Below target sigma (target = 10 px)
  assert.equal(causticDecimationFactor(0), 1, "zero sigma must yield decimation 1");
  assert.equal(causticDecimationFactor(-1), 1, "negative sigma must yield decimation 1");
  assert.equal(causticDecimationFactor(Number.NaN), 1, "NaN sigma must yield decimation 1");
  assert.equal(causticDecimationFactor(Number.POSITIVE_INFINITY), 1, "infinite sigma must yield decimation 1");
  assert.equal(causticDecimationFactor(10 * (1 - relEps)), 1, "sigma just below target must yield decimation 1");
  assert.equal(causticDecimationFactor(10), 1, "sigma exactly at target must yield decimation 1");
  assert.equal(causticDecimationFactor(10 * (1 + relEps)), 1, "sigma just above target must yield decimation 1");

  // Boundary to factor 2 at sigmaMinPx = 20 (ratio 20 / 10 = 2)
  assert.equal(causticDecimationFactor(20 * (1 - relEps)), 1, "sigma just below ratio 2 must yield decimation 1");
  assert.equal(causticDecimationFactor(20), 2, "sigma at ratio 2 must yield decimation 2");
  assert.equal(causticDecimationFactor(20 * (1 + relEps)), 2, "sigma just above ratio 2 must yield decimation 2");

  // Boundary to factor 4 at sigmaMinPx = 40 (ratio 40 / 10 = 4)
  assert.equal(causticDecimationFactor(40 * (1 - relEps)), 2, "sigma just below ratio 4 must yield decimation 2");
  assert.equal(causticDecimationFactor(40), 4, "sigma at ratio 4 must yield decimation 4");
  assert.equal(causticDecimationFactor(40 * (1 + relEps)), 4, "sigma just above ratio 4 must yield decimation 4");

  // Boundary to factor 8 at sigmaMinPx = 80 (ratio 80 / 10 = 8)
  assert.equal(causticDecimationFactor(80 * (1 - relEps)), 4, "sigma just below ratio 8 must yield decimation 4");
  assert.equal(causticDecimationFactor(80), 8, "sigma at ratio 8 must yield decimation 8");
  assert.equal(causticDecimationFactor(80 * (1 + relEps)), 8, "sigma just above ratio 8 must yield decimation 8");

  // Maximum decimation cap (2^12 = 4096 at sigmaMinPx = 40960)
  assert.equal(causticDecimationFactor(40960 * (1 - relEps)), 2048, "sigma just below 2^12 cap must yield decimation 2048");
  assert.equal(causticDecimationFactor(40960), 4096, "sigma at 2^12 cap must yield decimation 4096");
  assert.equal(causticDecimationFactor(40960 * (1 + relEps)), 4096, "sigma just above 2^12 cap must stay capped at 4096");
  assert.equal(causticDecimationFactor(81920), 4096, "sigma at ratio 2^13 must stay capped at 4096");
});

test("power-of-two helpers at boundaries: core dmath floorLog2, ceilLog2, and pow2", () => {
  const eps = 1e-15;

  // Powers of two boundaries for floorLog2 and ceilLog2
  for (let k = -10; k <= 10; k += 1) {
    const val = 2 ** k;
    assert.equal(dmath.floorLog2(val), k, `floorLog2(2^${k}) must equal ${k}`);
    assert.equal(dmath.ceilLog2(val), k, `ceilLog2(2^${k}) must equal ${k}`);
    assert.equal(dmath.pow2(k), val, `pow2(${k}) must equal 2^${k}`);

    if (k > -10) {
      assert.equal(dmath.floorLog2(val - eps * val), k - 1, `floorLog2 just below 2^${k} must equal ${k - 1}`);
      assert.equal(dmath.ceilLog2(val - eps * val), k, `ceilLog2 just below 2^${k} must equal ${k}`);
    }
    assert.equal(dmath.floorLog2(val + eps * val), k, `floorLog2 just above 2^${k} must equal ${k}`);
    assert.equal(dmath.ceilLog2(val + eps * val), k + 1, `ceilLog2 just above 2^${k} must equal ${k + 1}`);
  }

  // Edge cases
  assert.equal(dmath.floorLog2(0), -Infinity, "floorLog2(0) must be -Infinity");
  assert.equal(dmath.ceilLog2(0), -Infinity, "ceilLog2(0) must be -Infinity");
  assert.equal(Number.isNaN(dmath.floorLog2(-1)), true, "floorLog2(-1) must be NaN");
  assert.equal(Number.isNaN(dmath.ceilLog2(-1)), true, "ceilLog2(-1) must be NaN");
  assert.equal(dmath.pow2(0), 1, "pow2(0) must equal 1");
  assert.equal(dmath.pow2(12), 4096, "pow2(12) must equal 4096");
});

test("real frame execution: buildCausticFrameObservation produces complete observation record without exception", () => {
  const mapping: LabAxisMapping = {
    swapXY: false,
    flipX: false,
    flipY: true,
    offsetXmm: 0,
    offsetYmm: 0,
    confirmed: true,
  };

  const radiometry: RadiometryDescriptor = {
    status: "linear",
    channel: "gray",
    bitDepth: 32,
    iccPresent: false,
    cameraLutKnown: true,
    detectorLinearityConfirmed: true,
    flatFieldStatus: "verified-negligible",
    source: "user",
  };

  const calibration: ImageCalibration = {
    pixelPitchUmX: 3.45,
    pixelPitchUmY: 3.45,
  };

  const width = 240;
  const height = 240;
  const centre = 119.5;
  const sigma = 8;
  const amplitude = 1000;
  const sigmaB = amplitude / 50;

  // Synthesize standard normal noise using mulberry32 and deterministic Box-Muller
  const next = mulberry32(20260927);
  let spare: number | null = null;
  const gauss = (): number => {
    if (spare !== null) {
      const v = spare;
      spare = null;
      return v;
    }
    const u1 = 1 - uniformOpen01(next);
    const u2 = uniformOpen01(next);
    const radius = dmath.sqrt(-2 * dmath.log(u1));
    const angle = 2 * Math.PI * u2;
    spare = radius * dmath.sin(angle);
    return radius * dmath.cos(angle);
  };

  const pixels = new Float32Array(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const dx = x - centre;
      const dy = y - centre;
      const shape = amplitude * dmath.exp(-(dx * dx + dy * dy) / (2 * sigma * sigma));
      pixels[y * width + x] = shape + sigmaB * gauss();
    }
  }

  const roi: BackgroundRect = {
    x0: Math.round(centre) - 5 * sigma,
    y0: Math.round(centre) - 5 * sigma,
    width: 10 * sigma,
    height: 10 * sigma,
  };

  const observation = buildCausticFrameObservation({
    decoded: { pixels, width, height, dtype: "float32" },
    frameId: "b1-test-frame",
    zMm: 25.0,
    calibration,
    mapping,
    radiometry,
    background: { method: "none" },
    roi,
  });

  assert.ok(observation !== null, "observation must be returned");
  assert.equal(observation.schemaVersion, "1", "schemaVersion must be 1");
  assert.equal(observation.frameId, "b1-test-frame", "frameId must match input");
  assert.equal(observation.zMm, 25.0, "zMm must match input");
  assert.equal(observation.widthPx, width, "widthPx must match input width");
  assert.equal(observation.heightPx, height, "heightPx must match input height");
  assert.equal(observation.dtype, "float32", "dtype must match input");
  assert.equal(observation.planeStatus, "usable", "clean synthetic frame must be usable");
  assert.deepEqual(observation.planeReasons, [], "clean synthetic frame must have empty reasons");
  assert.ok(observation.widths.wxMm > 0, "wxMm must be positive");
  assert.ok(observation.widths.wyMm > 0, "wyMm must be positive");
  assert.ok(Number.isFinite(observation.widths.sxMm2), "sxMm2 must be finite");
  assert.ok(Number.isFinite(observation.widths.syMm2), "syMm2 must be finite");
  assert.equal(observation.noise.available, true, "noise model must be available");
  assert.equal(observation.noise.mcRealizations, 64, "noise model must report 64 realizations");
  assert.ok(observation.fingerprint.length === 64, "fingerprint must be a 64-char hex string");

  const { fingerprint, override, ...rest } = observation;
  assert.equal(fingerprint, causticObservationFingerprint(rest), "fingerprint must match canonical observation fingerprint");
});

test("noise pair stream determinism: sincos shared argument reduction matches separate sin and cos bit-identically across seeds", () => {
  const seeds = [42, 1337, 20260928, 0xcafe1234];
  const pairCount = 20_000;
  const skipAt = 10_000;
  const out: [number, number] = [0, 0];

  const f64Out = new Float64Array(2);
  const u64Out = new BigUint64Array(f64Out.buffer);
  const f64Ref = new Float64Array(2);
  const u64Ref = new BigUint64Array(f64Ref.buffer);

  for (const seed of seeds) {
    const stream = createNoisePairStream(seed);
    const nextRef = mulberry32(seed);
    let deviations = 0;

    for (let i = 0; i < pairCount; i += 1) {
      if (i === skipAt) {
        stream.skipPair();
        nextRef();
        nextRef();
      }

      stream.pair(out);

      // Reference draw using separate dmath transcendental calls (original formulation)
      const u1 = 1 - uniformOpen01(nextRef);
      const u2 = uniformOpen01(nextRef);
      const radius = dmath.sqrt(-2 * dmath.log(u1));
      const angle = 2 * Math.PI * u2;
      const ref0 = radius * dmath.cos(angle);
      const ref1 = radius * dmath.sin(angle);

      f64Out[0] = out[0];
      f64Out[1] = out[1];
      f64Ref[0] = ref0;
      f64Ref[1] = ref1;

      if (u64Out[0] !== u64Ref[0] || u64Out[1] !== u64Ref[1] || !Object.is(out[0], ref0) || !Object.is(out[1], ref1)) {
        deviations += 1;
      }
    }

    assert.equal(
      deviations,
      0,
      `seed ${seed}: expected 0 deviations between sincos stream and separate reference, got ${deviations}`,
    );
  }
});


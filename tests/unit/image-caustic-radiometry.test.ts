import assert from "node:assert/strict";
import test from "node:test";

import type { RadiometryDescriptor } from "../../packages/caustic/src/contracts.ts";
import { computeRectMoments } from "../../packages/image/src/moments.ts";
import {
  containerRadiometryDescriptor,
  linearizeFrame,
  resolveRadiometryDescriptor,
  radiometryPlaneVerdict,
  scanPngColorChunks,
  srgbDecode,
  srgbEncode,
  SRGB_LINEAR_FOOT_L,
  SRGB_LINEAR_FOOT_V,
} from "../../packages/image/src/radiometry.ts";

// Pack-1-Plan v6 section 2.1, oracles O-2.1a..e.
//
// FIXTURE NOTE (deviation, reported to the architect). The plan's pins are
// stated over "I(r) = exp(-r^2 / 2 sigma^2)" but their VALUES are the ONE-
// DIMENSIONAL (per-axis) second moments of the transformed profile: sRGB
// encoding widens a Gaussian profile to 1.3747 sigma per axis, while the same
// transform applied to a RADIAL 2D Gaussian gives 1.32649 sigma (measured), and
// the pure-power inversion errors are -1.385 / -5.236 percent per axis against
// -2.713 / -6.355 percent radially. The per-axis reading is the physically
// meaningful one - a caustic fits s_x(z) and s_y(z), never a radial average -
// so the fixture below is a 256x256 float frame carrying a STRIPE, constant
// along y, whose x moment IS the one-dimensional moment. The pure-power pins
// O-2.1a/b are dimension independent and are additionally verified on a radial
// 2D Gaussian of the same frame size and sigma.
//
// No quantization anywhere: values are float64 on a [0, 1] scale, so the pins
// measure the transfer function and nothing else.

const WIDTH = 256;
const HEIGHT = 256;
const SIGMA = 12;
const CENTRE = 127.5;

function stripeFrame(): Float64Array {
  const values = new Float64Array(WIDTH * HEIGHT);
  for (let y = 0; y < HEIGHT; y += 1) {
    for (let x = 0; x < WIDTH; x += 1) {
      const dx = x - CENTRE;
      values[y * WIDTH + x] = Math.exp(-(dx * dx) / (2 * SIGMA * SIGMA));
    }
  }
  return values;
}

function radialFrame(): Float64Array {
  const values = new Float64Array(WIDTH * HEIGHT);
  for (let y = 0; y < HEIGHT; y += 1) {
    const dy = y - CENTRE;
    for (let x = 0; x < WIDTH; x += 1) {
      const dx = x - CENTRE;
      values[y * WIDTH + x] = Math.exp(-(dx * dx + dy * dy) / (2 * SIGMA * SIGMA));
    }
  }
  return values;
}

function sigmaXOf(values: Float64Array): number {
  const moments = computeRectMoments(
    { values, width: WIDTH, height: HEIGHT },
    { x0: 0, y0: 0, width: WIDTH, height: HEIGHT },
  );
  assert.equal(moments.valid, true);
  return Math.sqrt(moments.covXxPx2 as number);
}

function mapFrame(source: Float64Array, transform: (value: number) => number): Float64Array {
  const values = new Float64Array(source.length);
  for (let index = 0; index < source.length; index += 1) values[index] = transform(source[index]);
  return values;
}

/** Frame linearization through the public entry, on a float [0, 1] scale. */
function linearize(source: Float64Array, radiometry: RadiometryDescriptor): Float64Array {
  const result = linearizeFrame(
    { pixels: source as unknown as number[], width: WIDTH, height: HEIGHT, dtype: "float32" },
    radiometry,
    { fullScaleCounts: 1 },
  );
  assert.equal(result.blocked, false);
  assert.equal(result.status, "linearized");
  return result.values;
}

const displayGamma = (gamma: number): RadiometryDescriptor => ({
  status: "nonlinear-display",
  channel: "gray",
  bitDepth: 32,
  transferFunction: "gamma",
  gamma,
  iccPresent: false,
  cameraLutKnown: false,
  detectorLinearityConfirmed: false,
  flatFieldStatus: "unknown",
  source: "container",
});

const displaySrgb: RadiometryDescriptor = {
  status: "nonlinear-display",
  channel: "gray",
  bitDepth: 32,
  transferFunction: "srgb",
  iccPresent: false,
  cameraLutKnown: false,
  detectorLinearityConfirmed: false,
  flatFieldStatus: "unknown",
  source: "container",
};

test("O-2.1a a display power law Y = I^gamma narrows the profile by exactly sqrt(gamma)", () => {
  const gamma = 2.2;
  const base = stripeFrame();
  const sigmaBase = sigmaXOf(base);
  const transformed = mapFrame(base, (value) => Math.pow(value, gamma));
  const ratio = sigmaXOf(transformed) / sigmaBase;
  const expected = 1 / Math.sqrt(gamma);
  assert.ok(Math.abs(ratio - expected) <= 1e-9 * expected, `ratio ${ratio} vs ${expected}`);
  // The pinned figure of the plan, to the digits it quotes.
  assert.equal(ratio.toFixed(6), "0.674200");

  // Dimension independent: the same ratio on a radial 2D Gaussian.
  const radial = radialFrame();
  const radialRatio = sigmaXOf(mapFrame(radial, (value) => Math.pow(value, gamma))) / sigmaXOf(radial);
  assert.ok(Math.abs(radialRatio - expected) <= 1e-9 * expected);

  // Caustic consequence: s_j(z) = w_j^2 scales by 1/gamma on every plane, so
  // a, b and c scale together. z0 is unchanged, w0^2 and theta^2 both scale by
  // 1/gamma, and M^2 = pi w0 theta / lambda therefore scales by 1/gamma.
  const a = 4.1e-4;
  const b = -0.031;
  const c = 0.72;
  const m2Of = (aa: number, bb: number, cc: number): number => {
    const w0 = Math.sqrt(cc - (bb * bb) / (4 * aa));
    return (Math.PI * w0 * Math.sqrt(aa)) / 1.064e-3;
  };
  const z0Of = (aa: number, bb: number): number => -bb / (2 * aa);
  assert.ok(Math.abs(z0Of(a / gamma, b / gamma) - z0Of(a, b)) <= 1e-9 * Math.abs(z0Of(a, b)));
  const scaled = m2Of(a / gamma, b / gamma, c / gamma);
  const nominal = m2Of(a, b, c);
  assert.ok(Math.abs(scaled - nominal / gamma) <= 1e-9 * (nominal / gamma), `${scaled} vs ${nominal / gamma}`);
});

test("O-2.1b the encoding direction V = I^(1/gamma) widens the profile by sqrt(gamma)", () => {
  const gamma = 2.2;
  const base = stripeFrame();
  const ratio = sigmaXOf(mapFrame(base, (value) => Math.pow(value, 1 / gamma))) / sigmaXOf(base);
  const expected = Math.sqrt(gamma);
  assert.ok(Math.abs(ratio - expected) <= 1e-9 * expected, `ratio ${ratio} vs ${expected}`);
  assert.equal(ratio.toFixed(6), "1.483240");

  const radial = radialFrame();
  const radialRatio = sigmaXOf(mapFrame(radial, (value) => Math.pow(value, 1 / gamma))) / sigmaXOf(radial);
  assert.ok(Math.abs(radialRatio - expected) <= 1e-9 * expected);
});

test("O-2.1c an exactly sRGB-encoded, NOT linearized profile reads 1.3747 sigma", () => {
  const base = stripeFrame();
  const encoded = mapFrame(base, srgbEncode);
  const ratio = sigmaXOf(encoded) / sigmaXOf(base);
  // Numerical-integration class: 2e-4 absolute, as the plan states.
  assert.ok(Math.abs(ratio - 1.3747) <= 2e-4, `ratio ${ratio}`);
});

test("O-2.1d inverting sRGB with a pure power law leaves the pinned residual error", () => {
  const base = stripeFrame();
  const sigmaBase = sigmaXOf(base);
  const encoded = mapFrame(base, srgbEncode);

  const errorPercent = (gamma: number): number => {
    const recovered = linearize(encoded, displayGamma(gamma));
    return (100 * (sigmaXOf(recovered) - sigmaBase)) / sigmaBase;
  };

  const at22 = errorPercent(2.2);
  const at24 = errorPercent(2.4);
  assert.ok(Math.abs(at22 - -1.39) <= 0.05, `gamma 2.2 error ${at22} percent`);
  assert.ok(Math.abs(at24 - -5.24) <= 0.05, `gamma 2.4 error ${at24} percent`);
  // Both are far outside anything the exact inversion leaves behind, which is
  // what makes O-2.1e's fail-before witness a real one and not a rounding
  // difference.
  assert.ok(Math.abs(at22) > 1);
  assert.ok(Math.abs(at24) > 5);
});

test("O-2.1e the exact sRGB inversion recovers the profile; dropping the linear foot reproduces O-2.1d", () => {
  const base = stripeFrame();
  const sigmaBase = sigmaXOf(base);
  const encoded = mapFrame(base, srgbEncode);

  const recovered = linearize(encoded, displaySrgb);
  const relativeError = (sigmaXOf(recovered) - sigmaBase) / sigmaBase;
  assert.ok(Math.abs(relativeError) < 1e-9, `relative sigma error ${relativeError}`);

  // FAIL-BEFORE. An implementation without the piecewise linear foot is a pure
  // power law with the sRGB exponent 2.4, and it reproduces O-2.1d's second
  // number: -5.24 percent. The foot is therefore not a cosmetic detail of the
  // curve, it is the whole difference between a recovered profile and a five
  // percent width error.
  const noFoot = linearize(encoded, displayGamma(2.4));
  const noFootPercent = (100 * (sigmaXOf(noFoot) - sigmaBase)) / sigmaBase;
  assert.ok(Math.abs(noFootPercent - -5.24) <= 0.05, `no-foot error ${noFootPercent} percent`);

  // The decode threshold is DERIVED from the linear foot (12.92 * 0.0031308),
  // not written as the rounded 0.04045: the rounded constant leaves a band of
  // encoded values routed through the wrong branch.
  assert.equal(SRGB_LINEAR_FOOT_V, 12.92 * SRGB_LINEAR_FOOT_L);
  for (const value of [0, 1e-6, 0.001, SRGB_LINEAR_FOOT_L, 0.01, 0.5, 1]) {
    const roundTrip = srgbDecode(srgbEncode(value));
    assert.ok(Math.abs(roundTrip - value) <= 1e-15 + 1e-14 * value, `round trip ${value} -> ${roundTrip}`);
  }
  // The published curve is itself very slightly discontinuous at its own
  // breakpoint (the linear foot and the power segment do not meet exactly), so
  // a band of about 4e-5 in encoded units cannot round trip to the last bit.
  // Stated here rather than hidden: it is a property of the transfer function,
  // it is four orders below the pins above, and no implementation choice
  // removes it.
  const footStep = Math.abs(12.92 * SRGB_LINEAR_FOOT_L - (1.055 * Math.pow(SRGB_LINEAR_FOOT_L, 1 / 2.4) - 0.055));
  assert.ok(footStep < 5e-5, `foot discontinuity ${footStep}`);
});

test("the linearized values are a fresh copy; the caller's frame is never mutated", () => {
  const base = stripeFrame();
  const encoded = mapFrame(base, srgbEncode);
  const before = encoded.slice();
  const result = linearizeFrame(
    { pixels: encoded as unknown as number[], width: WIDTH, height: HEIGHT, dtype: "float32" },
    displaySrgb,
    { fullScaleCounts: 1 },
  );
  assert.deepStrictEqual(Array.from(encoded), Array.from(before));
  assert.notEqual(result.values, encoded);
});

test("PNG colour chunks are read from the container bytes without touching the decoder", () => {
  const chunk = (type: string, data: number[]): number[] => {
    const length = data.length;
    return [
      (length >>> 24) & 0xff,
      (length >>> 16) & 0xff,
      (length >>> 8) & 0xff,
      length & 0xff,
      ...Array.from(type, (character) => character.charCodeAt(0)),
      ...data,
      0,
      0,
      0,
      0,
    ];
  };
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  const ihdr = chunk("IHDR", new Array(13).fill(0));

  // 45455 = sRGB's file gamma * 100000, so the DISPLAY exponent is 2.2000.
  const gamaBytes = [(45455 >>> 24) & 0xff, (45455 >>> 16) & 0xff, (45455 >>> 8) & 0xff, 45455 & 0xff];
  const withGama = new Uint8Array([...signature, ...ihdr, ...chunk("gAMA", gamaBytes), ...chunk("IDAT", [1, 2, 3])]);
  const gama = scanPngColorChunks(withGama);
  assert.equal(gama.isPng, true);
  assert.equal(gama.gAMA, true);
  assert.equal(gama.sRGB, false);
  assert.equal(gama.iCCP, false);
  assert.ok(Math.abs((gama.gamma as number) - 2.2) < 1e-3);

  const withSrgb = new Uint8Array([...signature, ...ihdr, ...chunk("sRGB", [0]), ...chunk("IDAT", [1])]);
  assert.equal(scanPngColorChunks(withSrgb).sRGB, true);

  const withIccp = new Uint8Array([...signature, ...ihdr, ...chunk("iCCP", [110, 0, 0, 1]), ...chunk("IDAT", [1])]);
  assert.equal(scanPngColorChunks(withIccp).iCCP, true);

  // A plain PNG without colour chunks, a non-PNG stream and a truncated one.
  const bare = new Uint8Array([...signature, ...ihdr, ...chunk("IDAT", [1])]);
  const bareScan = scanPngColorChunks(bare);
  assert.deepStrictEqual(
    { isPng: bareScan.isPng, gAMA: bareScan.gAMA, sRGB: bareScan.sRGB, iCCP: bareScan.iCCP },
    { isPng: true, gAMA: false, sRGB: false, iCCP: false },
  );
  assert.equal(scanPngColorChunks(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8])).isPng, false);
  // A partial chunk header is reported as truncated instead of silently
  // ending the walk; a stream that is exactly the signature is not.
  assert.equal(scanPngColorChunks(new Uint8Array([...signature, 0, 0, 0])).truncated, true);
  assert.equal(scanPngColorChunks(new Uint8Array(signature)).truncated, false);
  // A chunk claiming more bytes than the file holds stops the walk without
  // reading past the end.
  const oversized = new Uint8Array([...signature, 0x7f, 0xff, 0xff, 0xff, 0x67, 0x41, 0x4d, 0x41, 1, 2, 3]);
  assert.equal(scanPngColorChunks(oversized).truncated, true);
  assert.equal(scanPngColorChunks(oversized).gAMA, false);
});

test("section 2.1 defaults: a container never declares a frame linear", () => {
  const bare = containerRadiometryDescriptor({ dtype: "uint8", sourceFormat: "png" }, {
    isPng: true,
    gAMA: false,
    sRGB: false,
    iCCP: false,
    gamma: null,
    truncated: false,
  });
  assert.equal(bare.status, "unknown");
  assert.equal(bare.source, "default");
  assert.equal(bare.bitDepth, 8);

  const encoded = containerRadiometryDescriptor({ dtype: "uint8", sourceFormat: "png" }, {
    isPng: true,
    gAMA: true,
    sRGB: true,
    iCCP: false,
    gamma: 2.2,
    truncated: false,
  });
  assert.equal(encoded.status, "nonlinear-display");
  assert.equal(encoded.transferFunction, "srgb");
  assert.equal(encoded.source, "container");

  const icc = containerRadiometryDescriptor({ dtype: "uint16", sourceFormat: "png" }, {
    isPng: true,
    gAMA: false,
    sRGB: false,
    iCCP: true,
    gamma: null,
    truncated: false,
  });
  assert.equal(icc.status, "nonlinear-display");
  assert.equal(icc.iccPresent, true);
  const iccFrame = linearizeFrame({ pixels: [0, 1, 2, 3], width: 2, height: 2, dtype: "uint16" }, icc);
  assert.equal(iccFrame.blocked, true);
  assert.equal(iccFrame.reason, "radiometry-icc-not-invertible");

  for (const dtype of ["uint8", "uint16", "uint32", "float32"] as const) {
    const tiff = containerRadiometryDescriptor({ dtype, sourceFormat: "tiff" }, null);
    assert.equal(tiff.status, "unknown");
    assert.equal(tiff.source, "default");
  }
});

test("section 2.1 precedence: a declared display encoding outranks a user linear claim", () => {
  const encoded = containerRadiometryDescriptor({ dtype: "uint8", sourceFormat: "png" }, {
    isPng: true,
    gAMA: false,
    sRGB: true,
    iCCP: false,
    gamma: null,
    truncated: false,
  });
  const conflicting = resolveRadiometryDescriptor(encoded, { status: "linear" });
  assert.equal(conflicting.conflict, true);
  assert.equal(conflicting.descriptor.status, "nonlinear-display");

  // detectorLinearityConfirmed lifts `unknown` and nothing else.
  const unknown = containerRadiometryDescriptor({ dtype: "uint16", sourceFormat: "tiff" }, null);
  const confirmed = resolveRadiometryDescriptor(unknown, { detectorLinearityConfirmed: true });
  assert.equal(confirmed.conflict, false);
  assert.equal(confirmed.descriptor.status, "linear");
  assert.equal(confirmed.descriptor.source, "user");
  const stillEncoded = resolveRadiometryDescriptor(encoded, { detectorLinearityConfirmed: true });
  assert.equal(stillEncoded.descriptor.status, "nonlinear-display");

  // A user may state the curve a silent container did not carry; that makes the
  // frame linearizable rather than merely unknown.
  const declared = resolveRadiometryDescriptor(unknown, { transferFunction: "gamma", gamma: 2.2 });
  assert.equal(declared.descriptor.status, "nonlinear-display");
  assert.equal(declared.descriptor.transferFunction, "gamma");
  assert.equal(declared.descriptor.source, "user");
  const linearized = linearizeFrame(
    { pixels: [0, 1000, 2000, 65535], width: 2, height: 2, dtype: "uint16" },
    declared.descriptor,
  );
  assert.equal(linearized.status, "linearized");
  assert.equal(linearized.applied, "gamma");
});

test("an unknown or already linear frame passes through untransformed", () => {
  const source = [0, 10, 20, 30];
  for (const status of ["unknown", "linear", "linearized"] as const) {
    const result = linearizeFrame({ pixels: source, width: 2, height: 2, dtype: "uint8" }, {
      status,
      channel: "gray",
      bitDepth: 8,
      iccPresent: false,
      cameraLutKnown: false,
      detectorLinearityConfirmed: false,
      flatFieldStatus: "unknown",
      source: "default",
    });
    assert.equal(result.applied, null);
    assert.equal(result.blocked, false);
    assert.equal(result.status, status);
    assert.deepStrictEqual(Array.from(result.values), source);
  }
});

test("false-colour risk is blocked without user linear radiometry and only a notice when linear", () => {
  const linearUser = {
    status: "linear" as const,
    channel: "gray" as const,
    bitDepth: 32,
    iccPresent: false,
    cameraLutKnown: true,
    detectorLinearityConfirmed: true,
    flatFieldStatus: "verified-negligible" as const,
    source: "user" as const,
  };
  const withUserLinear = radiometryPlaneVerdict({
    radiometry: linearUser,
    conflict: false,
    linearizationBlocked: false,
    linearizationReason: null,
    falseColorRisk: true,
  });
  assert.equal(withUserLinear.status, "usable");
  assert.deepStrictEqual(withUserLinear.reasons, ["radiometry-false-color"]);

  const undeclared = radiometryPlaneVerdict({
    radiometry: { ...linearUser, status: "unknown", source: "container", detectorLinearityConfirmed: false },
    conflict: false,
    linearizationBlocked: false,
    linearizationReason: null,
    falseColorRisk: true,
  });
  assert.equal(undeclared.status, "blocked");
  assert.ok(undeclared.reasons.includes("radiometry-false-color"));
});

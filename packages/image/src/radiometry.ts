import { dmath } from "../../core/src/index.ts";
import type { RadiometryDescriptor, RadiometryStatus } from "../../caustic/src/contracts.ts";
import { dtypeSaturationLimit, type ImageChannel, type ImageDtype, type ImagePixelArray } from "./contracts.ts";

// Radiometry contract of the caustic measurement path (Pack-1-Plan v6
// section 2.1).
//
// The rule the whole module exists for: a container signal can never declare a
// frame LINEAR. Code words in a PNG or a TIFF carry no linearity proof, so the
// default is "unknown" and only a user statement (or a confirmed detector
// linearity) lifts it. The one thing a container CAN say is that the data is
// display-encoded, and that statement wins over a user's "linear" claim -
// conflicting declarations are a blocked frame, not a silent choice.
//
// Nothing here touches decode.ts. The PNG colour chunks the decoder ignores are
// read by scanPngColorChunks below, straight from the container bytes, so the
// decoder's byte-identical behaviour is untouched and the caustic path still
// sees the signals it needs.

export type PngColorChunks = {
  // True when the byte stream carries the PNG signature and the chunk walk ran.
  isPng: boolean;
  gAMA: boolean;
  sRGB: boolean;
  iCCP: boolean;
  // Display exponent implied by gAMA. PNG stores the FILE gamma times 100000,
  // i.e. the exponent of V = I^(fileGamma); the display exponent this module
  // works with is its reciprocal (sRGB's 45455 -> 2.2000).
  gamma: number | null;
  // True when the walk stopped on a malformed or truncated chunk header. The
  // signals collected before that point stay valid; the flag exists so a
  // caller can see that the scan was not complete.
  truncated: boolean;
};

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;

// A malformed file must not turn the scan into an unbounded loop. No real PNG
// carries anything like this many chunks before the first IDAT.
const PNG_MAX_CHUNKS = 4096;

function chunkTypeAt(bytes: Uint8Array, offset: number): string {
  return String.fromCharCode(bytes[offset], bytes[offset + 1], bytes[offset + 2], bytes[offset + 3]);
}

// Colour chunks of a PNG, read from the container bytes. Only the chunks ahead
// of the first IDAT are inspected - that is where PNG requires gAMA, sRGB and
// iCCP to live - and the scan never decompresses anything.
export function scanPngColorChunks(bytes: Uint8Array): PngColorChunks {
  const empty: PngColorChunks = { isPng: false, gAMA: false, sRGB: false, iCCP: false, gamma: null, truncated: false };
  if (bytes.length < PNG_SIGNATURE.length) return empty;
  for (let index = 0; index < PNG_SIGNATURE.length; index += 1) {
    if (bytes[index] !== PNG_SIGNATURE[index]) return empty;
  }

  const result: PngColorChunks = { isPng: true, gAMA: false, sRGB: false, iCCP: false, gamma: null, truncated: false };
  let offset = PNG_SIGNATURE.length;
  for (let chunk = 0; chunk < PNG_MAX_CHUNKS; chunk += 1) {
    // 4-byte big-endian length, 4-byte type, payload, 4-byte CRC.
    if (offset + 8 > bytes.length) {
      result.truncated = offset !== bytes.length;
      return result;
    }
    const length =
      bytes[offset] * 0x1000000 + (bytes[offset + 1] << 16) + (bytes[offset + 2] << 8) + bytes[offset + 3];
    const type = chunkTypeAt(bytes, offset + 4);
    const dataStart = offset + 8;
    if (!Number.isFinite(length) || length < 0 || dataStart + length + 4 > bytes.length) {
      result.truncated = true;
      return result;
    }
    if (type === "IDAT" || type === "IEND") return result;
    if (type === "gAMA" && length === 4) {
      result.gAMA = true;
      const stored =
        bytes[dataStart] * 0x1000000 +
        (bytes[dataStart + 1] << 16) +
        (bytes[dataStart + 2] << 8) +
        bytes[dataStart + 3];
      // stored = fileGamma * 100000, and fileGamma is the ENCODING exponent
      // 1/gamma. A zero or absurd value carries no curve, so it stays null and
      // the frame keeps the display-encoded status without a usable inverse.
      if (stored > 0) {
        const displayGamma = 100000 / stored;
        result.gamma = Number.isFinite(displayGamma) && displayGamma > 0 ? displayGamma : null;
      }
    } else if (type === "sRGB") {
      result.sRGB = true;
    } else if (type === "iCCP") {
      result.iCCP = true;
    }
    offset = dataStart + length + 4;
  }
  result.truncated = true;
  return result;
}

// --- Exact transfer functions ---------------------------------------------
//
// The piecewise form is part of the contract, not an optimisation. Inverting
// the encoding with a pure 2.2 power instead leaves a measured -1.385 percent
// residual on the second moment of a Gaussian profile, and with the 2.4
// exponent -5.236 percent (Pack-1-Plan v6 section 2.1, pins P-2.1d/e).

/** Linear intensity below which the encoding is the 1/12.92 linear foot. */
export const SRGB_LINEAR_FOOT_L = 0.0031308;
/**
 * Encoded value at the foot. Derived from SRGB_LINEAR_FOOT_L rather than
 * written as the rounded 0.04045, so decode is the EXACT inverse of encode -
 * the rounded constant leaves a thin band routed through the wrong branch.
 */
export const SRGB_LINEAR_FOOT_V = 12.92 * SRGB_LINEAR_FOOT_L;
const SRGB_POWER = 2.4;
const SRGB_SCALE = 1.055;
const SRGB_OFFSET = 0.055;

/** Display encoding of a normalized linear intensity. */
export function srgbEncode(linear: number): number {
  if (!Number.isFinite(linear)) return linear;
  if (linear <= SRGB_LINEAR_FOOT_L) return 12.92 * linear;
  return SRGB_SCALE * dmath.pow(linear, 1 / SRGB_POWER) - SRGB_OFFSET;
}

/** Exact inverse of srgbEncode on a normalized encoded value. */
export function srgbDecode(encoded: number): number {
  if (!Number.isFinite(encoded)) return encoded;
  if (encoded <= SRGB_LINEAR_FOOT_V) return encoded / 12.92;
  return dmath.pow((encoded + SRGB_OFFSET) / SRGB_SCALE, SRGB_POWER);
}

/** Inverse of a pure encoding power law V = I^(1/gamma). */
export function gammaDecode(encoded: number, gamma: number): number {
  if (!Number.isFinite(encoded)) return encoded;
  // Sign-preserving: a corrected or float frame can carry negative values and
  // a negative base has no real power. The magnitude is inverted and the sign
  // is kept, which is the only extension that stays monotone through zero.
  const magnitude = dmath.pow(Math.abs(encoded), gamma);
  return encoded < 0 ? -magnitude : magnitude;
}

// --- Container defaults and user statements -------------------------------

function bitDepthOf(dtype: ImageDtype): number {
  if (dtype === "uint8") return 8;
  if (dtype === "uint16") return 16;
  return 32;
}

function channelOf(channel: ImageChannel | undefined): RadiometryDescriptor["channel"] {
  if (channel === "r" || channel === "g" || channel === "b") return channel;
  // An alpha plane is not a colour channel; treated as a plain grey plane.
  return "gray";
}

/**
 * Full-scale code value the normalized transfer functions work against.
 * Integer dtypes use their own ceiling; float data has none, so a float frame
 * is taken to already live on the normalized [0, 1] scale unless the caller
 * states otherwise.
 */
export function radiometryFullScaleCounts(dtype: ImageDtype, fullScaleCounts?: number): number {
  if (fullScaleCounts !== undefined) {
    if (!Number.isFinite(fullScaleCounts) || fullScaleCounts <= 0) {
      throw new RangeError("fullScaleCounts must be a positive finite number");
    }
    return fullScaleCounts;
  }
  return dtypeSaturationLimit(dtype) ?? 1;
}

/**
 * Default descriptor implied by the container alone (Pack-1-Plan v6
 * section 2.1 table). Never `linear`, never `linearized`.
 */
export function containerRadiometryDescriptor(
  image: {
    dtype: ImageDtype;
    sourceFormat?: "tiff" | "png";
    channel?: ImageChannel;
    channelCount?: number;
    falseColorRisk?: boolean;
  },
  chunks?: PngColorChunks | null,
): RadiometryDescriptor {
  const png = chunks !== undefined && chunks !== null && chunks.isPng ? chunks : null;
  const declaresCurve = png !== null && (png.sRGB || png.gAMA);
  const iccPresent = png !== null && png.iCCP;
  const status: RadiometryStatus = declaresCurve || iccPresent ? "nonlinear-display" : "unknown";
  const descriptor: RadiometryDescriptor = {
    status,
    channel: channelOf(image.channel),
    bitDepth: bitDepthOf(image.dtype),
    iccPresent,
    cameraLutKnown: false,
    detectorLinearityConfirmed: false,
    flatFieldStatus: "unknown",
    source: declaresCurve || iccPresent ? "container" : "default",
  };
  if (png !== null && png.sRGB) {
    // sRGB names the curve outright and outranks a bare gAMA exponent.
    descriptor.transferFunction = "srgb";
  } else if (png !== null && png.gAMA && png.gamma !== null) {
    descriptor.transferFunction = "gamma";
    descriptor.gamma = png.gamma;
  }
  return descriptor;
}

/** What a user may state about a frame's radiometry. */
export type RadiometryUserStatement = {
  // Only `linear` and `unknown` are user-settable: `linearized` is EARNED by
  // an exact inversion and `nonlinear-display` is what a declared curve means.
  status?: "linear" | "unknown";
  transferFunction?: "srgb" | "gamma";
  gamma?: number;
  cameraLutKnown?: boolean;
  detectorLinearityConfirmed?: boolean;
  flatFieldStatus?: RadiometryDescriptor["flatFieldStatus"];
  exposureScale?: number;
  gainScale?: number;
  channel?: RadiometryDescriptor["channel"];
};

export type RadiometryResolution = {
  descriptor: RadiometryDescriptor;
  // True when the container declared a display encoding AND the user declared
  // the frame linear. The frame is blocked; the two statements cannot both
  // hold and the analyzer does not pick a winner silently.
  conflict: boolean;
};

/**
 * Merge a user statement onto the container default under the precedence of
 * Pack-1-Plan v6 section 2.1: `nonlinear-display` from the container beats a
 * user `linear`, and `detectorLinearityConfirmed` lifts only `unknown`.
 */
export function resolveRadiometryDescriptor(
  container: RadiometryDescriptor,
  user?: RadiometryUserStatement,
): RadiometryResolution {
  const descriptor: RadiometryDescriptor = { ...container };
  if (user === undefined) return { descriptor, conflict: false };

  if (user.channel !== undefined) descriptor.channel = user.channel;
  if (user.cameraLutKnown !== undefined) descriptor.cameraLutKnown = user.cameraLutKnown;
  if (user.flatFieldStatus !== undefined) descriptor.flatFieldStatus = user.flatFieldStatus;
  if (user.exposureScale !== undefined) descriptor.exposureScale = user.exposureScale;
  if (user.gainScale !== undefined) descriptor.gainScale = user.gainScale;

  // A user-declared curve on a container that said nothing turns the frame
  // into a declared display encoding - which is what makes it linearizable.
  if (user.transferFunction !== undefined && container.transferFunction === undefined) {
    descriptor.transferFunction = user.transferFunction;
    if (user.transferFunction === "gamma" && user.gamma !== undefined) descriptor.gamma = user.gamma;
    if (container.status === "unknown") {
      descriptor.status = "nonlinear-display";
      descriptor.source = "user";
    }
  } else if (user.gamma !== undefined && descriptor.transferFunction === "gamma") {
    descriptor.gamma = user.gamma;
  }

  const containerDeclaredDisplay = container.status === "nonlinear-display";
  let conflict = false;
  if (user.status === "linear") {
    if (containerDeclaredDisplay) {
      conflict = true;
    } else {
      descriptor.status = "linear";
      descriptor.source = "user";
    }
  } else if (user.status === "unknown" && !containerDeclaredDisplay) {
    descriptor.status = "unknown";
    descriptor.source = "user";
  }

  if (user.detectorLinearityConfirmed !== undefined) {
    descriptor.detectorLinearityConfirmed = user.detectorLinearityConfirmed;
    // Lifts `unknown` only. It is a statement about the detector, not a licence
    // to overrule a container that declared an encoding.
    if (user.detectorLinearityConfirmed && descriptor.status === "unknown") {
      descriptor.status = "linear";
      descriptor.source = "user";
    }
  }

  return { descriptor, conflict };
}

// --- Frame linearization ---------------------------------------------------

export type FrameLinearizationReason =
  | "radiometry-icc-not-invertible"
  | "radiometry-transfer-unsupported"
  | null;

export type FrameLinearization = {
  // Always a fresh Float64 copy; the input array is never mutated.
  values: Float64Array;
  applied: "srgb" | "gamma" | null;
  status: RadiometryStatus;
  // True when the declared encoding cannot be inverted exactly. The values are
  // then the untouched copy and the caustic path blocks the frame.
  blocked: boolean;
  reason: FrameLinearizationReason;
  fullScaleCounts: number;
};

/**
 * Invert the declared transfer function on a Float64 copy of the frame
 * (Pack-1-Plan v6 section 2.1). Supported: the exact sRGB piecewise function
 * and a pure power law with a declared exponent. Every other curve - an ICC
 * profile in particular - is refused rather than approximated.
 */
export function linearizeFrame(
  frame: {
    pixels: ImagePixelArray | number[] | Float64Array;
    width: number;
    height: number;
    dtype: ImageDtype;
  },
  radiometry: RadiometryDescriptor,
  options?: { fullScaleCounts?: number },
): FrameLinearization {
  const { pixels, width, height, dtype } = frame;
  if (!Number.isInteger(width) || width <= 0 || !Number.isInteger(height) || height <= 0) {
    throw new RangeError("frame width and height must be positive integers");
  }
  const pixelCount = width * height;
  if (pixels.length !== pixelCount) {
    throw new RangeError(`pixels.length ${pixels.length} does not match width*height ${pixelCount}`);
  }
  const fullScale = radiometryFullScaleCounts(dtype, options?.fullScaleCounts);

  const values = new Float64Array(pixelCount);
  for (let index = 0; index < pixelCount; index += 1) values[index] = pixels[index];

  const unchanged = (status: RadiometryStatus, blocked: boolean, reason: FrameLinearizationReason): FrameLinearization => ({
    values,
    applied: null,
    status,
    blocked,
    reason,
    fullScaleCounts: fullScale,
  });

  if (radiometry.status !== "nonlinear-display") {
    return unchanged(radiometry.status, false, null);
  }
  if (radiometry.iccPresent) {
    return unchanged("nonlinear-display", true, "radiometry-icc-not-invertible");
  }
  const curve = radiometry.transferFunction;
  if (curve === "srgb") {
    for (let index = 0; index < pixelCount; index += 1) {
      values[index] = srgbDecode(values[index] / fullScale) * fullScale;
    }
    return { values, applied: "srgb", status: "linearized", blocked: false, reason: null, fullScaleCounts: fullScale };
  }
  if (curve === "gamma") {
    const gamma = radiometry.gamma;
    if (gamma === undefined || !Number.isFinite(gamma) || gamma <= 0) {
      return unchanged("nonlinear-display", true, "radiometry-transfer-unsupported");
    }
    for (let index = 0; index < pixelCount; index += 1) {
      values[index] = gammaDecode(values[index] / fullScale, gamma) * fullScale;
    }
    return { values, applied: "gamma", status: "linearized", blocked: false, reason: null, fullScaleCounts: fullScale };
  }
  return unchanged("nonlinear-display", true, "radiometry-transfer-unsupported");
}

/**
 * Status axis of a resolved descriptor, as the plane classification reads it
 * (Pack-1-Plan v6 sections 2.1 and 3.3). `blocked` is a display encoding that
 * was not inverted, an ICC curve, an unrecoverable false-colour source or a
 * container/user conflict; `review` is `unknown` radiometry or an unknown
 * flat-field state; `usable` needs a linear or exactly linearized frame.
 */
export function radiometryPlaneVerdict(input: {
  radiometry: RadiometryDescriptor;
  conflict: boolean;
  linearizationBlocked: boolean;
  linearizationReason: FrameLinearizationReason;
  falseColorRisk: boolean;
}): { status: "usable" | "review" | "blocked"; reasons: string[] } {
  const reasons: string[] = [];
  let blocked = false;
  let review = false;

  if (input.conflict) {
    reasons.push("radiometry-conflict");
    blocked = true;
  }
  if (input.linearizationBlocked) {
    reasons.push(input.linearizationReason ?? "radiometry-transfer-unsupported");
    blocked = true;
  }
  if (input.radiometry.status === "nonlinear-display") {
    reasons.push("radiometry-nonlinear-display");
    blocked = true;
  }
  if (input.falseColorRisk) {
    // A rendered/false-colour source has no traceable radiometry at all. It is
    // blocked unless the user linearized it explicitly, in which case the
    // status above is `linearized` and only the notice remains.
    reasons.push("radiometry-false-color");
    if (input.radiometry.status !== "linear" && input.radiometry.status !== "linearized") blocked = true;
  }
  if (input.radiometry.status === "unknown") {
    reasons.push("radiometry-unknown");
    review = true;
  }
  if (input.radiometry.flatFieldStatus === "unknown") {
    reasons.push("flat-field-unknown");
    review = true;
  }

  if (blocked) return { status: "blocked", reasons };
  if (review) return { status: "review", reasons };
  return { status: "usable", reasons };
}

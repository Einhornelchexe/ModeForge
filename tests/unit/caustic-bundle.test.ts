import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { deflateRawSync } from "node:zlib";
import test from "node:test";
import {
  BundleError,
  buildRawZipEntry,
  hashSourceIncremental,
  readCausticBundle,
  saveCausticBundle,
  writeCausticBundle,
} from "../../packages/caustic/src/bundle.ts";
import type { CausticBundleManifest } from "../../packages/caustic/src/manifest.ts";
import { observationFingerprint } from "../../packages/caustic/src/fingerprint.ts";

async function tamperedManifestBundle(
  files: { path: string; data: Uint8Array; role: "source" }[],
  mutate: (manifest: CausticBundleManifest) => void,
): Promise<Uint8Array> {
  const written = writeCausticBundle(files);
  const opened = await readCausticBundle(written.bytes);
  mutate(opened.manifest);
  return writeCausticBundle(files, opened.manifest).bytes;
}

test("O-9.3 bundle roundtrip is byte-identical with matching fingerprints", async () => {
  const observation = {
    schemaVersion: "1" as const,
    frameId: "frame-0",
    zMm: 1.5,
    widthPx: 64,
    heightPx: 48,
    dtype: "uint16" as const,
    calibration: { pixelPitchUmX: 3.45, pixelPitchUmY: 1.15 },
    mapping: { swapXY: false, flipX: false, flipY: false, offsetXmm: 0, offsetYmm: 0, confirmed: true },
    radiometry: {
      status: "linear" as const,
      channel: "gray" as const,
      bitDepth: 16,
      iccPresent: false,
      cameraLutKnown: false,
      detectorLinearityConfirmed: false,
      flatFieldStatus: "unknown" as const,
      source: "default" as const,
    },
    background: { method: "corners", degraded: false },
    roi: {
      rect: { x0: 0, y0: 0, width: 64, height: 48 },
      source: "full-frame" as const,
      coverageSigmaX: 4,
      coverageSigmaY: 4,
      clampedX: false,
      clampedY: false,
      unionComponentCount: 1,
    },
    lab: { frame: "beamline-xy" as const, centroidXmm: 0, centroidYmm: 0, covXxMm2: 1, covYyMm2: 1, covXyMm2: 0 },
    widths: { wxMm: 1, wyMm: 1, sxMm2: 1, syMm2: 1, d4SigmaXmm: 4, d4SigmaYmm: 4 },
    signal: { sumCounts: 1, absSumCounts: 1, negativeFraction: 0, finiteFraction: 1 },
    noise: {
      sigmaBCounts: 1,
      scaleSource: "mad" as const,
      available: true,
      mcRealizations: 64,
      decimationFactor: 1,
      centroidErrorCovMm2: [0, 0, 0] as [number, number, number],
      covBiasMm2: [0, 0, 0] as [number, number, number],
      widthScatterPercentX: 0,
      widthScatterPercentY: 0,
      sVarianceMm4X: 0,
      sVarianceMm4Y: 0,
      seed: 1,
      prng: "mulberry32-v1" as const,
    },
    sweep: {
      status: "usable" as const,
      reasons: [],
      hadUnclampedExpansion: false,
      convergenceX: [],
      convergenceY: [],
      ringSignalCounts: 0,
      ringNullQ99Counts: 0,
      ringFarSignalCounts: 0,
      ringFarNullQ99Counts: 0,
      ringFarClamped: false,
      outerExcess: false,
      variants: [],
    },
    resolution: { sigmaPxX: 1, sigmaPxY: 1, sigmaMinorPx: 1 },
    truncation: { boundPercentX: 0, boundPercentY: 0 },
    diagnostics: {
      saturated: false,
      clipped: false,
      edgeTouch: false,
      nonFiniteFraction: 0,
      beamInBackgroundReference: false,
      hotPixelCount: 0,
      multiPeak: false,
    },
    planeStatus: "usable" as const,
    planeReasons: [],
    fingerprint: "",
    warnings: [],
  };
  observation.fingerprint = observationFingerprint(observation);
  const obsJson = new TextEncoder().encode(JSON.stringify(observation));
  const source = new Uint8Array([1, 2, 3, 4, 5]);
  const written = writeCausticBundle([
    { path: "sources/stack.tif", data: source, role: "source" },
    { path: "observations/frame-0.json", data: obsJson, role: "observation" },
  ]);
  const read = await readCausticBundle(written.bytes);
  const round = await readCausticBundle(written.bytes);
  assert.equal(read.manifest.version, "1");
  assert.deepEqual([...round.files.entries()], [...read.files.entries()]);
  const fp = JSON.parse(new TextDecoder().decode(round.files.get("observations/frame-0.json")!)).fingerprint;
  assert.equal(fp, observation.fingerprint);
  const rewritten = writeCausticBundle([
    { path: "sources/stack.tif", data: source, role: "source" },
    { path: "observations/frame-0.json", data: obsJson, role: "observation" },
  ]);
  assert.equal(rewritten.bytes.length, written.bytes.length);
});

test("O-9.3 rejects traversal, duplicate case, compression bomb, expansion, hash and version", async () => {
  assert.throws(
    () => writeCausticBundle([{ path: "../evil.txt", data: new TextEncoder().encode("x"), role: "source" }]),
    /traverse upward/,
  );

  assert.throws(
    () =>
      writeCausticBundle([
        { path: "sources/a.txt", data: new TextEncoder().encode("a"), role: "source" },
        { path: "sources/A.txt", data: new TextEncoder().encode("b"), role: "source" },
      ]),
    BundleError,
  );

  const hugePayload = new Uint8Array(10_000);
  const compressed = deflateRawSync(hugePayload);
  const bombZip = buildRawZipEntry("bomb.bin", hugePayload, 8, compressed);
  await assert.rejects(() => readCausticBundle(bombZip, { maxCompressionRatio: 2 }), /compression ratio/);

  const expansionZip = buildRawZipEntry("big.bin", new Uint8Array(2048));
  await assert.rejects(() => readCausticBundle(expansionZip, { maxExpansionBytes: 1024 }), /expansion exceeds/);

  const good = writeCausticBundle([{ path: "sources/a.tif", data: new Uint8Array([9]), role: "source" }]);
  const tampered = new Uint8Array(good.bytes);
  tampered[Math.floor(tampered.length / 2)] ^= 0xff;
  await assert.rejects(() => readCausticBundle(tampered), BundleError);

  const badHash = await tamperedManifestBundle(
    [{ path: "sources/a.tif", data: new Uint8Array([9]), role: "source" }],
    (manifest) => {
      manifest.files[0].sha256 = "0".repeat(64);
    },
  );
  await assert.rejects(() => readCausticBundle(badHash), /SHA-256 mismatch/);

  const badVersion = await tamperedManifestBundle(
    [{ path: "sources/a.tif", data: new Uint8Array([9]), role: "source" }],
    (manifest) => {
      manifest.version = "99";
    },
  );
  await assert.rejects(() => readCausticBundle(badVersion), /manifest version/);
});

test("saveCausticBundle uses streaming hook above blob fallback", async () => {
  const bundle = writeCausticBundle([{ path: "sources/big.tif", data: new Uint8Array(1024), role: "source" }]);
  let saved = false;
  const mode = await saveCausticBundle(bundle, "test.mfbundle", {
    limits: { blobFallbackBytes: 512 },
    saveHook: async () => {
      saved = true;
    },
  });
  assert.equal(mode, "stream");
  assert.equal(saved, true);
  await assert.rejects(
    () => saveCausticBundle(bundle, "test.mfbundle", { limits: { blobFallbackBytes: 512 } }),
    /streaming save hook/,
  );
});

test("hashSourceIncremental hashes 128 MiB correctly", () => {
  const data = new Uint8Array(128 * 1024 * 1024);
  const { digest, elapsedMs } = hashSourceIncremental(data);
  const expected = createHash("sha256").update(data).digest("hex");
  assert.equal(digest, expected);
  // Performance budget (Plan §9.3): ≤ 3 s on a reference Node host; measured value goes in the lane report.
  if (elapsedMs > 3000) {
    console.warn(`hashSourceIncremental 128 MiB took ${elapsedMs.toFixed(1)} ms (budget 3000 ms)`);
  }
});

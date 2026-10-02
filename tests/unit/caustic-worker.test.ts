import assert from "node:assert/strict";
import test from "node:test";
import { deflateSync } from "node:zlib";
import {
  CAUSTIC_WORKER_SOURCE_BUDGET_BYTES,
  CAUSTIC_WORKER_THUMBNAIL_MAX_EDGE,
  CausticAbortError,
  buildCausticThumbnail,
  causticWorkerCachedSourceId,
  executeCausticPreflight,
  isCausticWorkerGlobalScope,
  rejectPendingWithAbort,
  resetCausticWorkerSourceCache,
  resolveCausticRadiometry,
  runCausticWorkerRequest,
  unconfirmedCausticRadiometry,
  type CausticWorkerRequest,
} from "../../apps/web/src/caustic-worker.ts";

function tinyPng(): ArrayBuffer {
  const signature = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = new Uint8Array(13);
  const ihdrView = new DataView(ihdr.buffer);
  ihdrView.setUint32(0, 2, false);
  ihdrView.setUint32(4, 2, false);
  ihdr[8] = 8;
  ihdr[9] = 0;
  const raw = Uint8Array.from([0, 10, 20, 0, 30, 40]);
  const idat = deflateSync(raw);
  const chunk = (type: string, data: Uint8Array): Uint8Array => {
    const out = new Uint8Array(12 + data.length);
    const view = new DataView(out.buffer);
    view.setUint32(0, data.length, false);
    for (let i = 0; i < 4; i += 1) out[4 + i] = type.charCodeAt(i);
    out.set(data, 8);
    return out;
  };
  const concat = (parts: Uint8Array[]): Uint8Array => {
    const total = parts.reduce((n, part) => n + part.length, 0);
    const out = new Uint8Array(total);
    let at = 0;
    for (const part of parts) {
      out.set(part, at);
      at += part.length;
    }
    return out;
  };
  const png = concat([signature, chunk("IHDR", ihdr), chunk("IDAT", idat), chunk("IEND", new Uint8Array(0))]);
  const fileBytes = new ArrayBuffer(png.byteLength);
  new Uint8Array(fileBytes).set(png);
  return fileBytes;
}

/** The same container as tinyPng(), plus a gAMA chunk ahead of the IDAT. */
function pngWithGamma(): ArrayBuffer {
  const signature = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const chunk = (type: string, data: Uint8Array): Uint8Array => {
    const out = new Uint8Array(12 + data.length);
    new DataView(out.buffer).setUint32(0, data.length, false);
    for (let i = 0; i < 4; i += 1) out[4 + i] = type.charCodeAt(i);
    out.set(data, 8);
    return out;
  };
  const ihdr = new Uint8Array(13);
  const ihdrView = new DataView(ihdr.buffer);
  ihdrView.setUint32(0, 2, false);
  ihdrView.setUint32(4, 2, false);
  ihdr[8] = 8;
  ihdr[9] = 0;
  const gama = new Uint8Array(4);
  // 45455 = 1 / 2.2 * 100000, the sRGB-ish file gamma.
  new DataView(gama.buffer).setUint32(0, 45455, false);
  const idat = deflateSync(Uint8Array.from([0, 10, 20, 0, 30, 40]));
  const parts = [signature, chunk("IHDR", ihdr), chunk("gAMA", gama), chunk("IDAT", idat), chunk("IEND", new Uint8Array(0))];
  const total = parts.reduce((n, part) => n + part.length, 0);
  const png = new Uint8Array(total);
  let at = 0;
  for (const part of parts) {
    png.set(part, at);
    at += part.length;
  }
  const buffer = new ArrayBuffer(png.byteLength);
  new Uint8Array(buffer).set(png);
  return buffer;
}

// F-12: the observe op takes only the three operator confirmations; bit depth,
// channel, ICC presence and the linearization status come from the container.
const CONFIRMED = {
  cameraLutKnown: true,
  detectorLinearityConfirmed: true,
  flatFieldStatus: "verified-negligible" as const,
};

const MAPPING = {
  swapXY: false,
  flipX: false,
  flipY: false,
  offsetXmm: 0,
  offsetYmm: 0,
  confirmed: true,
};

function observeJob(sourceFileId: string, fileBytes?: ArrayBuffer): Extract<CausticWorkerRequest, { op: "observe" }> {
  return {
    op: "observe",
    requestId: 1,
    sourceFileId,
    fileBytes,
    pageIndex: 0,
    frameId: "f0",
    zMm: 0,
    calibration: { pixelPitchUmX: 3.45, pixelPitchUmY: 3.45 },
    mapping: MAPPING,
    radiometry: CONFIRMED,
    background: { method: "none" },
    roi: "auto",
    render: "none",
  };
}

test("O-9.2: module import under Node skips the worker envelope", () => {
  assert.equal(isCausticWorkerGlobalScope(globalThis), false);
  assert.equal(isCausticWorkerGlobalScope({ importScripts: () => undefined }), true);
});

test("O-9.2: source budget and thumbnail edge are the named defaults", () => {
  assert.equal(CAUSTIC_WORKER_SOURCE_BUDGET_BYTES, 256 * 1024 * 1024);
  assert.equal(CAUSTIC_WORKER_THUMBNAIL_MAX_EDGE, 256);
});

test("preflight on a tiny PNG reports one page and does not retain a source cache", () => {
  resetCausticWorkerSourceCache();
  const result = executeCausticPreflight(tinyPng(), "tiny.png");
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.result.format, "png");
    assert.equal(result.result.pageCount, 1);
  }
  assert.equal(causticWorkerCachedSourceId(), null);
});

test("preflight on garbage bytes returns an unsupported-file warning, never a throw", () => {
  const result = executeCausticPreflight(new Uint8Array([0, 1, 2, 3]).buffer, "x.bin");
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.result.format, "unknown");
    assert.ok(result.result.warnings.some((line) => /unsupported file/.test(line)));
  }
});

test("dispatcher correlates requestId for preflight and unknown ops", async () => {
  const preflight = await runCausticWorkerRequest({
    op: "preflight",
    requestId: 44,
    fileBytes: tinyPng(),
    fileName: "tiny.png",
  });
  assert.equal(preflight.type, "done");
  if (preflight.type === "done") {
    assert.equal(preflight.requestId, 44);
    assert.equal(preflight.result.op, "preflight");
  }
  const unknown = await runCausticWorkerRequest({ op: "export", requestId: 9 } as never);
  assert.equal(unknown.type, "error");
  if (unknown.type === "error") {
    assert.equal(unknown.requestId, 9);
    assert.match(unknown.message, /unknown caustic worker op/);
  }
});

test("observe without a cached source and without fileBytes fails honestly", async () => {
  resetCausticWorkerSourceCache();
  const response = await runCausticWorkerRequest(observeJob("missing-source"));
  assert.equal(response.type, "done");
  if (response.type === "done" && response.result.op === "observe") {
    assert.equal(response.result.ok, false);
    assert.match(response.result.errors[0] ?? "", /not in the worker cache/);
  }
});

test("source cache keeps one file and evicts the previous id", async () => {
  resetCausticWorkerSourceCache();
  const first = await runCausticWorkerRequest(observeJob("src-a", tinyPng()));
  assert.equal(first.type, "done");
  assert.equal(causticWorkerCachedSourceId(), "src-a");
  const cached = await runCausticWorkerRequest(observeJob("src-a"));
  assert.equal(cached.type, "done");
  if (cached.type === "done" && cached.result.op === "observe") assert.equal(cached.result.ok, true);
  const second = await runCausticWorkerRequest(observeJob("src-b", tinyPng()));
  assert.equal(second.type, "done");
  assert.equal(causticWorkerCachedSourceId(), "src-b");
  const stale = await runCausticWorkerRequest(observeJob("src-a"));
  assert.equal(stale.type, "done");
  if (stale.type === "done" && stale.result.op === "observe") {
    assert.equal(stale.result.ok, false);
    assert.match(stale.result.errors[0] ?? "", /src-a/);
  }
});

test("F-30: the worker contract carries no abort op", async () => {
  // The worker runs requests serially, so an "abort" message could only be
  // read once the job it was meant to stop had already finished. The op was a
  // dead contract; cancellation is abortCausticWorker() in main.ts, which
  // terminates the worker and rejects the pending requests.
  resetCausticWorkerSourceCache();
  await runCausticWorkerRequest(observeJob("src-abort", tinyPng()));
  assert.equal(causticWorkerCachedSourceId(), "src-abort");
  const unknown = await runCausticWorkerRequest({
    op: "abort",
    requestId: 3,
  } as unknown as Parameters<typeof runCausticWorkerRequest>[0]);
  assert.equal(unknown.type, "error");
  if (unknown.type === "error") assert.match(unknown.message, /unknown caustic worker op abort/);
  // The cache survives: only an explicit reset or a terminate clears it.
  assert.equal(causticWorkerCachedSourceId(), "src-abort");
});

test("O-9.2: rejectPendingWithAbort rejects with AbortError and a new request can run", async () => {
  const pending = new Map<number, { reject: (error: Error) => void }>();
  const first = new Promise<never>((_, reject) => pending.set(1, { reject }));
  rejectPendingWithAbort(pending);
  await assert.rejects(first, (error: unknown) => {
    assert.ok(error instanceof CausticAbortError);
    assert.equal((error as Error).name, "AbortError");
    return true;
  });
  assert.equal(pending.size, 0);
  resetCausticWorkerSourceCache();
  const restarted = await runCausticWorkerRequest({
    op: "preflight",
    requestId: 8,
    fileBytes: tinyPng(),
    fileName: "restart.png",
  });
  assert.equal(restarted.type, "done");
});

test("thumbnail edge is capped at the named default", () => {
  const width = 512;
  const height = 400;
  const pixels = new Float32Array(width * height);
  for (let i = 0; i < pixels.length; i += 1) pixels[i] = i % 17;
  const thumb = buildCausticThumbnail(pixels, width, height);
  assert.ok(thumb.width <= CAUSTIC_WORKER_THUMBNAIL_MAX_EDGE);
  assert.ok(thumb.height <= CAUSTIC_WORKER_THUMBNAIL_MAX_EDGE);
  assert.equal(thumb.pixels.length, thumb.width * thumb.height);
  assert.ok(Math.max(thumb.width, thumb.height) === CAUSTIC_WORKER_THUMBNAIL_MAX_EDGE);
});

test("observe render thumbnail stays at or below 256 and raw copies pixels", async () => {
  resetCausticWorkerSourceCache();
  const job = observeJob("src-render", tinyPng());
  job.render = "thumbnail";
  const thumb = await runCausticWorkerRequest(job);
  assert.equal(thumb.type, "done");
  if (thumb.type === "done" && thumb.result.op === "observe" && thumb.result.ok) {
    assert.equal(thumb.result.render.kind, "thumbnail");
    if (thumb.result.render.kind === "thumbnail") {
      assert.ok(thumb.result.render.width <= 256);
      assert.ok(thumb.result.render.height <= 256);
    }
  }
  const rawJob = observeJob("src-render");
  rawJob.render = "raw";
  const raw = await runCausticWorkerRequest(rawJob);
  assert.equal(raw.type, "done");
  if (raw.type === "done" && raw.result.op === "observe" && raw.result.ok) {
    assert.equal(raw.result.render.kind, "raw");
  }
});

test("UX-B: render op is a decode without an observation result", async () => {
  resetCausticWorkerSourceCache();
  const rendered = await runCausticWorkerRequest({
    op: "render",
    requestId: 21,
    sourceFileId: "src-ux-b-render",
    fileBytes: tinyPng(),
    pageIndex: 0,
    render: "raw",
  });
  assert.equal(rendered.type, "done");
  if (rendered.type === "done" && rendered.result.op === "render" && rendered.result.ok) {
    assert.equal("result" in rendered.result, false);
    assert.equal(rendered.result.render.kind, "raw");
    assert.ok(rendered.result.render.corrected);
    assert.equal(rendered.result.render.corrected?.length, 4);
    assert.ok(rendered.result.render.background);
    assert.equal(typeof rendered.result.render.background?.levelCounts, "number");
    assert.equal(typeof rendered.result.render.background?.sigmaCounts, "number");
  } else {
    assert.fail("render op should succeed");
  }
  const none = await runCausticWorkerRequest({
    op: "render",
    requestId: 22,
    sourceFileId: "src-ux-b-render",
    pageIndex: 0,
    render: "none",
  } as never);
  assert.equal(none.type, "done");
  if (none.type === "done" && none.result.op === "render") {
    assert.equal(none.result.ok, false);
    assert.match(none.result.errors[0] ?? "", /none/);
  }
});

// ── F-12: the observe op derives the descriptor, it does not accept one ──
//
// causticRadiometry() in apps/web/src/main.ts used to assert `linear`, 16 bit,
// LUT known, detector linearity confirmed and a negligible flat field for EVERY
// frame, with no user input and no relation to the container. The section-2
// radiometry gates were therefore satisfied by a constant.

test("F-12: an unconfirmed statement on a plain TIFF frame stays `unknown` and keeps the flat field open", () => {
  const resolution = resolveCausticRadiometry(
    new ArrayBuffer(0),
    { dtype: "uint16", sourceFormat: "tiff", channelCount: 1, falseColorRisk: false },
    unconfirmedCausticRadiometry(),
  );
  assert.equal(resolution.conflict, false);
  assert.equal(resolution.descriptor.status, "unknown");
  assert.equal(resolution.descriptor.bitDepth, 16);
  assert.equal(resolution.descriptor.channel, "gray");
  assert.equal(resolution.descriptor.iccPresent, false);
  assert.equal(resolution.descriptor.cameraLutKnown, false);
  assert.equal(resolution.descriptor.detectorLinearityConfirmed, false);
  assert.equal(resolution.descriptor.flatFieldStatus, "unknown");
});

test("F-12: confirming detector linearity lifts `unknown` to `linear`, and bit depth follows the container", () => {
  const confirmed = resolveCausticRadiometry(
    new ArrayBuffer(0),
    { dtype: "uint8", sourceFormat: "tiff", channelCount: 1, falseColorRisk: false },
    { cameraLutKnown: true, detectorLinearityConfirmed: true, flatFieldStatus: "verified-negligible" },
  );
  assert.equal(confirmed.descriptor.status, "linear");
  assert.equal(confirmed.descriptor.source, "user");
  // The old constant claimed 16 bit for every frame; this one is 8.
  assert.equal(confirmed.descriptor.bitDepth, 8);
  assert.equal(confirmed.descriptor.flatFieldStatus, "verified-negligible");
});

test("F-12: a PNG that declares a transfer curve stays nonlinear-display no matter what is ticked", () => {
  const png = new Uint8Array(pngWithGamma());
  const resolution = resolveCausticRadiometry(
    png.buffer.slice(0) as ArrayBuffer,
    { dtype: "uint8", sourceFormat: "png", channelCount: 1, falseColorRisk: false },
    { cameraLutKnown: true, detectorLinearityConfirmed: true, flatFieldStatus: "verified-negligible" },
  );
  assert.equal(resolution.descriptor.status, "nonlinear-display");
  assert.equal(resolution.descriptor.transferFunction, "gamma");
  assert.equal(resolution.descriptor.source, "container");
});

test("F-12: an observed frame carries the derived descriptor and the honest review reasons", async () => {
  resetCausticWorkerSourceCache();
  const unconfirmed = observeJob("src-radiometry", tinyPng());
  unconfirmed.radiometry = unconfirmedCausticRadiometry();
  const open = await runCausticWorkerRequest(unconfirmed);
  assert.equal(open.type, "done");
  if (open.type === "done" && open.result.op === "observe" && open.result.ok) {
    // The tiny fixture is an 8-bit PNG without a colour chunk.
    assert.equal(open.result.result.radiometry.bitDepth, 8);
    assert.equal(open.result.result.radiometry.status, "unknown");
    assert.ok(open.result.result.planeReasons.includes("radiometry-unknown"));
    assert.ok(open.result.result.planeReasons.includes("flat-field-unknown"));
    assert.notEqual(open.result.result.planeStatus, "usable");
  } else {
    assert.fail("observe with an unconfirmed statement did not return a result");
  }
  const confirmed = await runCausticWorkerRequest(observeJob("src-radiometry"));
  assert.equal(confirmed.type, "done");
  if (confirmed.type === "done" && confirmed.result.op === "observe" && confirmed.result.ok) {
    assert.equal(confirmed.result.result.radiometry.status, "linear");
    assert.ok(!confirmed.result.result.planeReasons.includes("radiometry-unknown"));
    assert.ok(!confirmed.result.result.planeReasons.includes("flat-field-unknown"));
  } else {
    assert.fail("observe with confirmed statements did not return a result");
  }
});

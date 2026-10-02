// Web Worker for Pack-1 caustic campaigns (Plan v6 §9.2). Physics stays
// behind packages/api (scope gate). The main thread keeps File handles; this
// module caches at most one source under CAUSTIC_WORKER_SOURCE_BUDGET_BYTES.

import {
  aggregateCausticPlaneGroup,
  applyBackground,
  autoBackgroundCornerRects,
  buildCausticFrameObservation,
  containerRadiometryDescriptor,
  decodeImageFile,
  estimateBackgroundNoise,
  preflightImageFile,
  resolveRadiometryDescriptor,
  runHeadlessJob,
  scanPngColorChunks,
  type BackgroundConfig,
  type BackgroundRect,
  type BackgroundResult,
  type CausticCampaignInput,
  type DecodedImage,
  type CausticFrameObservation,
  type CausticGroupInput,
  type ImageBackgroundInput,
  type ImageCalibration,
  type ImagePreflightResult,
  type LabAxisMapping,
  type MeasuredEnvelopeResult,
  type MeasuredSourceEnsemble,
  type RadiometryDescriptor,
  type RadiometryResolution,
  type RadiometryUserStatement,
} from "../../../packages/api/src/index.ts";
import type { BeamInput, BeamlineComponent } from "../../../packages/api/src/index.ts";
import type { CausticFitJobResult } from "../../../packages/api/src/index.ts";

/** Default source-cache ceiling (Plan v6 §9.2). Decoder cap 4096² float32 = 64 MiB. */
export const CAUSTIC_WORKER_SOURCE_BUDGET_BYTES = 256 * 1024 * 1024;
/** Batch thumbnails stay at or below this edge length (Plan v6 §9.2). */
export const CAUSTIC_WORKER_THUMBNAIL_MAX_EDGE = 256;

export type CausticRenderKind = "none" | "thumbnail" | "raw";

export type CausticObserveCalibration = ImageCalibration;
export type CausticObserveRoi = { x0: number; y0: number; width: number; height: number } | "auto";

/**
 * F-12 (1C-E): the observe op no longer accepts a ready-made
 * RadiometryDescriptor from the UI. `bitDepth`, `channel`, `iccPresent` and
 * `status` are container facts and are derived here, next to the decoded
 * frame, with exactly the rules the single-frame analyzer uses
 * (containerRadiometryDescriptor + resolveRadiometryDescriptor through
 * packages/api). The three confirmations below are the only radiometry
 * statements a user can make; their defaults (false / false / "unknown")
 * leave the frame on `review` by the section-2 gates, which is the honest
 * verdict for an unconfirmed camera.
 */
export type CausticRadiometryStatement = {
  cameraLutKnown: boolean;
  detectorLinearityConfirmed: boolean;
  flatFieldStatus: RadiometryDescriptor["flatFieldStatus"];
};

/** The three confirmations, all off — the honest default of a fresh campaign. */
export function unconfirmedCausticRadiometry(): CausticRadiometryStatement {
  return { cameraLutKnown: false, detectorLinearityConfirmed: false, flatFieldStatus: "unknown" };
}

/**
 * Container descriptor plus the user statement, resolved under the section-2.1
 * precedence. TIFF without a colour chunk stays `unknown` until the detector
 * linearity is confirmed; a PNG that declares iCCP/gAMA/sRGB stays
 * `nonlinear-display` no matter what the operator ticks.
 */
export function resolveCausticRadiometry(
  containerBytes: ArrayBuffer,
  image: DecodedFrameFacts,
  statement: CausticRadiometryStatement,
): RadiometryResolution {
  const chunks = scanPngColorChunks(new Uint8Array(containerBytes));
  const container = containerRadiometryDescriptor(image, chunks);
  const user: RadiometryUserStatement = {
    cameraLutKnown: statement.cameraLutKnown,
    detectorLinearityConfirmed: statement.detectorLinearityConfirmed,
    flatFieldStatus: statement.flatFieldStatus,
  };
  return resolveRadiometryDescriptor(container, user);
}

type DecodedFrameFacts = Parameters<typeof containerRadiometryDescriptor>[0];

export type MeasuredEnvelopePropagationInput = {
  beam: BeamInput;
  components: BeamlineComponent[];
  zStepMm?: number;
  ensemble: MeasuredSourceEnsemble;
};

/**
 * Identity of the propagation input a run was started for (I3b, Plan R-01).
 *
 * It rides ALONGSIDE the job input, never inside it: the input is what
 * `packages/api` validates and computes on, and a key the physics has no use
 * for has no business travelling inside it. The worker hands the same string
 * back unchanged, so the main thread can compare what a late answer was
 * computed for against what is on screen now instead of trusting the order in
 * which the answers happen to arrive.
 */
export type CausticPropagationIdentity = string;

export type CausticWorkerRequest =
  | { op: "preflight"; requestId: number; fileBytes: ArrayBuffer; fileName: string }
  | {
      op: "observe";
      requestId: number;
      sourceFileId: string;
      fileBytes?: ArrayBuffer;
      pageIndex: number;
      frameId: string;
      zMm: number;
      calibration: CausticObserveCalibration;
      mapping: LabAxisMapping;
      radiometry: CausticRadiometryStatement;
      background?: ImageBackgroundInput;
      roi?: CausticObserveRoi;
      render: CausticRenderKind;
    }
  | { op: "aggregate"; requestId: number; group: CausticGroupInput }
  | { op: "fit"; requestId: number; input: CausticCampaignInput }
  // NOTE: there is no "abort" op. Requests run serially, so an abort message
  // would only be read after the job it was meant to stop had finished. The
  // real cancellation is abortCausticWorker() in main.ts, which terminates the
  // worker and rejects the pending requests (F-30).
  | {
      op: "propagate";
      requestId: number;
      identity: CausticPropagationIdentity;
      input: MeasuredEnvelopePropagationInput;
    }
  // [UX-B] On-demand decode for the frame viewer. No observation, no radiometry.
  // Display-only background uses the same packages/api helpers as observe.
  | {
      op: "render";
      requestId: number;
      sourceFileId: string;
      fileBytes?: ArrayBuffer;
      pageIndex: number;
      render: "thumbnail" | "raw";
      background?: ImageBackgroundInput;
      centroidPx?: { x: number; y: number };
    };

export type CausticRenderBackgroundRect = { x0: number; y0: number; width: number; height: number };

/** Display-only background of a render op. Not part of CausticFrameObservation. */
export type CausticRenderBackground = {
  method: string;
  requestedMethod: string;
  levelCounts: number;
  planeTiltCountsPerPx?: { bx: number; by: number };
  sigmaCounts: number;
  degraded: boolean;
  referenceRects: CausticRenderBackgroundRect[];
};

export type CausticRenderPayload =
  | { kind: "none" }
  | {
      kind: "thumbnail";
      pixels: Float32Array;
      width: number;
      height: number;
      corrected?: Float32Array;
      background?: CausticRenderBackground;
    }
  | {
      kind: "raw";
      pixels: Float32Array;
      width: number;
      height: number;
      corrected?: Float32Array;
      background?: CausticRenderBackground;
    };

export type CausticWorkerOpResult =
  | { op: "preflight"; ok: true; result: ImagePreflightResult; errors: [] }
  | { op: "preflight"; ok: false; result?: undefined; errors: string[] }
  | { op: "observe"; ok: true; result: CausticFrameObservation; render: CausticRenderPayload; errors: [] }
  | { op: "observe"; ok: false; result?: undefined; render: CausticRenderPayload; errors: string[] }
  | { op: "aggregate"; ok: true; result: ReturnType<typeof aggregateCausticPlaneGroup>; errors: [] }
  | { op: "aggregate"; ok: false; result?: undefined; errors: string[] }
  | { op: "fit"; ok: true; result: CausticFitJobResult; warnings: CausticFitJobResult["warnings"]; errors: [] }
  | { op: "fit"; ok: false; result?: undefined; errors: string[] }
  // Both propagate outcomes carry the identity back. The failure carries it
  // too: an error from a superseded run must not be pinned on the run that is
  // on screen now.
  | {
      op: "propagate";
      ok: true;
      identity: CausticPropagationIdentity;
      result: MeasuredEnvelopeResult;
      warnings: MeasuredEnvelopeResult["warnings"];
      errors: [];
    }
  | { op: "propagate"; ok: false; identity: CausticPropagationIdentity; result?: undefined; errors: string[] }
  | { op: "render"; ok: true; render: Exclude<CausticRenderPayload, { kind: "none" }>; errors: [] }
  | { op: "render"; ok: false; render: { kind: "none" }; errors: string[] };

export type CausticWorkerResponse =
  | { type: "done"; requestId: number; result: CausticWorkerOpResult }
  | { type: "error"; requestId: number; message: string };

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
export type CausticWorkerJob = DistributiveOmit<CausticWorkerRequest, "requestId">;

export class CausticAbortError extends Error {
  constructor(message = "AbortError") {
    super(message);
    this.name = "AbortError";
  }
}

export function isCausticWorkerGlobalScope(scope: unknown): boolean {
  return typeof (scope as { importScripts?: unknown } | null | undefined)?.importScripts === "function";
}

type SourceCache = { sourceFileId: string; bytes: ArrayBuffer };

let sourceCache: SourceCache | null = null;
let serialTail: Promise<void> = Promise.resolve();

export function resetCausticWorkerSourceCache(): void {
  sourceCache = null;
}

export function causticWorkerCachedSourceId(): string | null {
  return sourceCache?.sourceFileId ?? null;
}

export function rejectPendingWithAbort(
  pending: Map<number, { reject: (error: Error) => void }>,
): void {
  const error = new CausticAbortError();
  for (const item of pending.values()) item.reject(error);
  pending.clear();
}

function asErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function emptyRender(): CausticRenderPayload {
  return { kind: "none" };
}

export function copyPixelsToFloat32(pixels: ArrayLike<number> | null | undefined): Float32Array {
  if (pixels == null) return new Float32Array(0);
  try {
    return Float32Array.from(pixels);
  } catch {
    return new Float32Array(0);
  }
}

export function buildCausticThumbnail(
  pixels: ArrayLike<number>,
  width: number,
  height: number,
  maxEdge = CAUSTIC_WORKER_THUMBNAIL_MAX_EDGE,
): { pixels: Float32Array; width: number; height: number } {
  if (!(width > 0) || !(height > 0) || pixels.length === 0) {
    return { pixels: new Float32Array(0), width: 0, height: 0 };
  }
  const edge = Math.max(width, height);
  if (edge <= maxEdge) {
    return { pixels: copyPixelsToFloat32(pixels), width, height };
  }
  const scale = edge / maxEdge;
  const outW = Math.max(1, Math.round(width / scale));
  const outH = Math.max(1, Math.round(height / scale));
  const out = new Float32Array(outW * outH);
  for (let y = 0; y < outH; y += 1) {
    const srcY = Math.min(height - 1, Math.floor(((y + 0.5) * height) / outH));
    for (let x = 0; x < outW; x += 1) {
      const srcX = Math.min(width - 1, Math.floor(((x + 0.5) * width) / outW));
      out[y * outW + x] = Number(pixels[srcY * width + srcX]);
    }
  }
  return { pixels: out, width: outW, height: outH };
}

function renderFromDecoded(
  render: CausticRenderKind,
  pixels: ArrayLike<number> | null | undefined,
  width: number,
  height: number,
): CausticRenderPayload {
  if (render === "none" || pixels == null) return emptyRender();
  if (render === "raw") {
    return { kind: "raw", pixels: copyPixelsToFloat32(pixels), width, height };
  }
  const thumb = buildCausticThumbnail(pixels, width, height);
  return { kind: "thumbnail", pixels: thumb.pixels, width: thumb.width, height: thumb.height };
}

function finitePoint(point: { x: number; y: number } | undefined): { x: number; y: number } | undefined {
  if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return undefined;
  return point;
}

function copyRects(rects: readonly BackgroundRect[]): CausticRenderBackgroundRect[] {
  return rects.map((rect) => ({ x0: rect.x0, y0: rect.y0, width: rect.width, height: rect.height }));
}

/**
 * Same resolution the observation uses for `{ method: "auto" }`: robust plane
 * over the four corner boxes. Display-only; never written into an observation.
 */
function resolveDisplayBackgroundConfig(
  background: ImageBackgroundInput | undefined,
  width: number,
  height: number,
): { config: BackgroundConfig; requestedMethod: string; referenceRects: BackgroundRect[] } {
  const input = background ?? { method: "auto" };
  if (input.method === "auto") {
    const rects = autoBackgroundCornerRects(width, height);
    return { config: { method: "robust-plane", rects }, requestedMethod: "auto", referenceRects: rects };
  }
  const rects = "rects" in input ? input.rects : [];
  return { config: input, requestedMethod: input.method, referenceRects: rects };
}

function levelCountsFromBackground(result: BackgroundResult, centroid: { x: number; y: number } | undefined): number {
  if (result.plane) {
    const x = centroid?.x ?? result.plane.xMeanPx;
    const y = centroid?.y ?? result.plane.yMeanPx;
    return (
      result.plane.b0Counts +
      result.plane.bxCountsPerPx * (x - result.plane.xMeanPx) +
      result.plane.byCountsPerPx * (y - result.plane.yMeanPx)
    );
  }
  if (result.offsetCounts !== undefined && Number.isFinite(result.offsetCounts)) return result.offsetCounts;
  const median = result.noise?.medianCounts;
  return median !== undefined && Number.isFinite(median) ? median : 0;
}

function sigmaRectsForDisplay(config: BackgroundConfig, fallback: readonly BackgroundRect[]): BackgroundRect[] {
  if ((config.method === "rect-median" || config.method === "robust-plane") && config.rects.length > 0) {
    return config.rects;
  }
  return [...fallback];
}

/** Display background + corrected field, same helpers and auto options as observe. */
export function buildCausticDisplayBackground(
  image: Pick<DecodedImage, "pixels" | "width" | "height" | "dtype">,
  background?: ImageBackgroundInput,
  centroidPx?: { x: number; y: number },
): { corrected: Float64Array; background: CausticRenderBackground } {
  const width = image.width;
  const height = image.height;
  const centroid = finitePoint(centroidPx);
  const { pixels, dtype } = image;
  let requestedMethod = "auto";
  let referenceRects: BackgroundRect[] = [];
  let config: BackgroundConfig = { method: "none" };
  try {
    const resolved = resolveDisplayBackgroundConfig(background, width, height);
    requestedMethod = resolved.requestedMethod;
    referenceRects = resolved.referenceRects;
    config = resolved.config;
  } catch {
    config = { method: "none" };
    requestedMethod = background?.method ?? "auto";
  }
  let applied: BackgroundResult;
  let degraded = false;
  try {
    applied = applyBackground({ pixels, width, height, dtype }, config);
  } catch {
    applied = applyBackground({ pixels, width, height, dtype }, { method: "none" });
    degraded = true;
  }
  if (applied.degradedReason !== undefined) degraded = true;
  const corrected = applied.corrected;
  const sigmaRects = sigmaRectsForDisplay(config, referenceRects);
  let sigmaCounts = applied.noise?.sigmaCounts ?? 0;
  if (sigmaRects.length > 0) {
    try {
      const noise = estimateBackgroundNoise(
        { pixels: corrected as unknown as number[], width, height, dtype },
        sigmaRects,
      );
      sigmaCounts = noise.sigmaCounts;
    } catch {
      // keep applyBackground's own noise, or 0
    }
  }
  const display: CausticRenderBackground = {
    method: applied.method,
    requestedMethod,
    levelCounts: levelCountsFromBackground(applied, centroid),
    sigmaCounts,
    degraded,
    referenceRects: copyRects(referenceRects),
  };
  if (applied.plane) {
    display.planeTiltCountsPerPx = { bx: applied.plane.bxCountsPerPx, by: applied.plane.byCountsPerPx };
  }
  return { corrected, background: display };
}

function rememberSource(sourceFileId: string, fileBytes: ArrayBuffer): string | null {
  if (fileBytes.byteLength > CAUSTIC_WORKER_SOURCE_BUDGET_BYTES) {
    return `source ${sourceFileId} exceeds CAUSTIC_WORKER_SOURCE_BUDGET_BYTES (${fileBytes.byteLength} > ${CAUSTIC_WORKER_SOURCE_BUDGET_BYTES})`;
  }
  sourceCache = { sourceFileId, bytes: fileBytes };
  return null;
}

function resolveSourceBytes(sourceFileId: string, fileBytes?: ArrayBuffer): { bytes: ArrayBuffer } | { error: string } {
  if (fileBytes) {
    const budgetError = rememberSource(sourceFileId, fileBytes);
    if (budgetError) return { error: budgetError };
    return { bytes: fileBytes };
  }
  if (sourceCache && sourceCache.sourceFileId === sourceFileId) {
    return { bytes: sourceCache.bytes };
  }
  return { error: `source ${sourceFileId} is not in the worker cache; transfer fileBytes` };
}

export function executeCausticPreflight(fileBytes: ArrayBuffer, fileName: string): Extract<CausticWorkerOpResult, { op: "preflight" }> {
  try {
    const result = preflightImageFile(fileBytes, fileName);
    return { op: "preflight", ok: true, result, errors: [] };
  } catch (error) {
    return { op: "preflight", ok: false, errors: [asErrorMessage(error)] };
  }
}

export async function executeCausticObserve(
  job: Extract<CausticWorkerRequest, { op: "observe" }>,
): Promise<Extract<CausticWorkerOpResult, { op: "observe" }>> {
  const resolved = resolveSourceBytes(job.sourceFileId, job.fileBytes);
  if ("error" in resolved) {
    return { op: "observe", ok: false, errors: [resolved.error], render: emptyRender() };
  }
  try {
    const decoded = await decodeImageFile(resolved.bytes, { pageIndex: job.pageIndex });
    if (!decoded.ok) {
      return { op: "observe", ok: false, errors: decoded.errors, render: emptyRender() };
    }
    const image = decoded.value;
    // F-12: the descriptor is built from the container next to the decoded
    // frame, never asserted by the caller.
    const radiometry = resolveCausticRadiometry(
      resolved.bytes,
      {
        dtype: image.dtype,
        sourceFormat: image.sourceFormat,
        channel: image.channel,
        channelCount: image.channelCount,
        falseColorRisk: image.falseColorRisk,
      },
      job.radiometry,
    );
    const observation = buildCausticFrameObservation({
      decoded: image,
      frameId: job.frameId,
      zMm: job.zMm,
      sourceFileId: job.sourceFileId,
      pageIndex: job.pageIndex,
      calibration: job.calibration,
      mapping: job.mapping,
      radiometry: radiometry.descriptor,
      radiometryConflict: radiometry.conflict,
      background: job.background,
      roi: job.roi,
    });
    return {
      op: "observe",
      ok: true,
      result: observation,
      render: renderFromDecoded(job.render, image.pixels, image.width, image.height),
      errors: [],
    };
  } catch (error) {
    return { op: "observe", ok: false, errors: [asErrorMessage(error)], render: emptyRender() };
  }
}

export function executeCausticAggregate(group: CausticGroupInput): Extract<CausticWorkerOpResult, { op: "aggregate" }> {
  try {
    const result = aggregateCausticPlaneGroup(group);
    return { op: "aggregate", ok: true, result, errors: [] };
  } catch (error) {
    return { op: "aggregate", ok: false, errors: [asErrorMessage(error)] };
  }
}

export function executeCausticFit(input: CausticCampaignInput): Extract<CausticWorkerOpResult, { op: "fit" }> {
  const run = runHeadlessJob({ kind: "caustic-fit", input });
  if (!run.ok) return { op: "fit", ok: false, errors: run.errors };
  if (run.value.kind !== "caustic-fit") {
    return { op: "fit", ok: false, errors: ["unexpected headless job result kind"] };
  }
  return { op: "fit", ok: true, result: run.value.result, warnings: run.value.warnings, errors: [] };
}

// [UX-B] Decode + blit payload only. Never buildCausticFrameObservation.
export async function executeCausticRender(
  job: Extract<CausticWorkerRequest, { op: "render" }>,
): Promise<Extract<CausticWorkerOpResult, { op: "render" }>> {
  if (job.render !== "thumbnail" && job.render !== "raw") {
    return {
      op: "render",
      ok: false,
      render: { kind: "none" },
      errors: [`render op does not accept kind ${String((job as { render?: unknown }).render)}`],
    };
  }
  const resolved = resolveSourceBytes(job.sourceFileId, job.fileBytes);
  if ("error" in resolved) {
    return { op: "render", ok: false, render: { kind: "none" }, errors: [resolved.error] };
  }
  try {
    const decoded = await decodeImageFile(resolved.bytes, { pageIndex: job.pageIndex });
    if (!decoded.ok) {
      return { op: "render", ok: false, render: { kind: "none" }, errors: decoded.errors };
    }
    const image = decoded.value;
    const display = buildCausticDisplayBackground(image, job.background ?? { method: "auto" }, job.centroidPx);
    if (job.render === "raw") {
      return {
        op: "render",
        ok: true,
        render: {
          kind: "raw",
          pixels: copyPixelsToFloat32(image.pixels),
          width: image.width,
          height: image.height,
          corrected: copyPixelsToFloat32(display.corrected),
          background: display.background,
        },
        errors: [],
      };
    }
    const rawThumb = buildCausticThumbnail(image.pixels, image.width, image.height);
    const correctedThumb = buildCausticThumbnail(display.corrected, image.width, image.height);
    return {
      op: "render",
      ok: true,
      render: {
        kind: "thumbnail",
        pixels: rawThumb.pixels,
        width: rawThumb.width,
        height: rawThumb.height,
        corrected: correctedThumb.pixels,
        background: display.background,
      },
      errors: [],
    };
  } catch (error) {
    return { op: "render", ok: false, render: { kind: "none" }, errors: [asErrorMessage(error)] };
  }
}

export function executeCausticPropagate(
  input: MeasuredEnvelopePropagationInput,
  identity: CausticPropagationIdentity,
): Extract<CausticWorkerOpResult, { op: "propagate" }> {
  const run = runHeadlessJob({ kind: "measured-envelope-propagation", input });
  if (!run.ok) return { op: "propagate", ok: false, identity, errors: run.errors };
  if (run.value.kind !== "measured-envelope-propagation") {
    return { op: "propagate", ok: false, identity, errors: ["unexpected headless job result kind"] };
  }
  return {
    op: "propagate",
    ok: true,
    identity,
    result: run.value.result,
    warnings: run.value.warnings,
    errors: [],
  };
}

export async function runCausticWorkerRequest(request: CausticWorkerRequest): Promise<CausticWorkerResponse> {
  const { requestId, op } = request;
  try {
    if (op === "preflight") {
      // Preflight inspects headers only and must not retain source bytes.
      const result = executeCausticPreflight(request.fileBytes, request.fileName);
      return { type: "done", requestId, result };
    }
    if (op === "observe") {
      const result = await executeCausticObserve(request);
      return { type: "done", requestId, result };
    }
    if (op === "aggregate") {
      return { type: "done", requestId, result: executeCausticAggregate(request.group) };
    }
    if (op === "fit") {
      return { type: "done", requestId, result: executeCausticFit(request.input) };
    }
    if (op === "propagate") {
      return { type: "done", requestId, result: executeCausticPropagate(request.input, request.identity) };
    }
    if (op === "render") {
      if (request.render !== "thumbnail" && request.render !== "raw") {
        return {
          type: "done",
          requestId,
          result: {
            op: "render",
            ok: false,
            render: { kind: "none" },
            errors: [`render op does not accept kind ${String((request as { render?: unknown }).render)}`],
          },
        };
      }
      const result = await executeCausticRender(request);
      return { type: "done", requestId, result };
    }
    return { type: "error", requestId, message: `unknown caustic worker op ${String(op)}` };
  } catch (error) {
    return { type: "error", requestId, message: asErrorMessage(error) };
  }
}

function enqueueSerial(request: CausticWorkerRequest): Promise<CausticWorkerResponse> {
  const run = serialTail.then(() => runCausticWorkerRequest(request));
  serialTail = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

if (isCausticWorkerGlobalScope(globalThis)) {
  const ctx = globalThis as unknown as {
    postMessage: (message: CausticWorkerResponse) => void;
    onmessage: ((event: MessageEvent<CausticWorkerRequest>) => void) | null;
  };
  ctx.onmessage = (event) => {
    void enqueueSerial(event.data).then(
      (response) => ctx.postMessage(response),
      (error) =>
        ctx.postMessage({
          type: "error",
          requestId: event.data.requestId,
          message: error instanceof Error ? error.message : String(error),
        }),
    );
  };
}

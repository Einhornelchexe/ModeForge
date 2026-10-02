import { createSha256, sha256Hex } from "../../core/src/sha256.ts";
import {
  BUNDLE_MANIFEST_VERSION,
  METADATA_ROLES,
  type CausticBundleFileEntry,
  type CausticBundleLimits,
  type CausticBundleManifest,
  type CausticBundleRole,
  resolveBundleLimits,
} from "./manifest.ts";

export type {
  BUNDLE_BLOB_FALLBACK_BYTES_DEFAULT,
  BUNDLE_MANIFEST_VERSION,
  BUNDLE_MAX_COMPRESSION_RATIO_DEFAULT,
  BUNDLE_MAX_ENTRIES_DEFAULT,
  BUNDLE_MAX_EXPANSION_BYTES_DEFAULT,
  BUNDLE_MAX_METADATA_BYTES_DEFAULT,
  BUNDLE_MAX_SOURCE_BYTES_DEFAULT,
  CausticBundleFileEntry,
  CausticBundleLimits,
  CausticBundleManifest,
  CausticBundleRole,
} from "./manifest.ts";
export { resolveBundleLimits } from "./manifest.ts";

export type BundleFileInput = {
  path: string;
  data: Uint8Array;
  role: CausticBundleRole;
};

export type BundleWriteResult = {
  bytes: Uint8Array;
  manifest: CausticBundleManifest;
};

export type BundleReadResult = {
  manifest: CausticBundleManifest;
  files: Map<string, Uint8Array>;
};

export type BundleSaveHook = (bytes: Uint8Array, suggestedName: string) => Promise<void>;

const LOCAL_SIG = 0x04034b50;
const CENTRAL_SIG = 0x02014b50;
const END_SIG = 0x06054b50;

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i += 1) {
    crc = CRC_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function writeUint32LE(view: DataView, offset: number, value: number): void {
  view.setUint32(offset, value >>> 0, true);
}

function readUint32LE(view: DataView, offset: number): number {
  return view.getUint32(offset, true);
}

function readUint16LE(view: DataView, offset: number): number {
  return view.getUint16(offset, true);
}

/**
 * Reserved device names on Windows. A ZIP entry called `com1.json` cannot be
 * written to disk there, so it never reaches a bundle in the first place.
 */
const DEVICE_NAMES = new Set([
  "con",
  "prn",
  "aux",
  "nul",
  "com1",
  "com2",
  "com3",
  "com4",
  "com5",
  "com6",
  "com7",
  "com8",
  "com9",
  "lpt1",
  "lpt2",
  "lpt3",
  "lpt4",
  "lpt5",
  "lpt6",
  "lpt7",
  "lpt8",
  "lpt9",
]);

function isDeviceSegment(segment: string): boolean {
  // "CON", "con.json" and "CoN.tar.gz" all resolve to the device on Windows.
  const stem = segment.split(".")[0]?.toLowerCase() ?? "";
  return DEVICE_NAMES.has(stem);
}

function hasControlCharacter(path: string): boolean {
  for (let i = 0; i < path.length; i += 1) {
    const code = path.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

function normalizeBundlePath(path: string): string {
  const replaced = path.replaceAll("\\", "/");
  if (replaced.includes("\0")) throw new BundleError("bundle path contains NUL", "bundle-path-invalid");
  // Control characters (including NUL, DEL and every C0 code) are rejected
  // before anything else looks at the path (F-26).
  if (hasControlCharacter(replaced)) {
    throw new BundleError(`bundle path contains a control character: ${JSON.stringify(path)}`, "bundle-path-invalid");
  }
  if (/^[a-zA-Z]:/.test(replaced)) throw new BundleError("bundle path must not include a drive letter", "bundle-path-invalid");
  // A colon anywhere is an alternate-data-stream separator on Windows and a
  // drive separator in the middle of a path; bundles never need one (F-26).
  if (replaced.includes(":")) {
    throw new BundleError(`bundle path must not contain a colon: ${path}`, "bundle-path-invalid");
  }
  if (replaced.startsWith("/")) throw new BundleError("bundle path must be relative", "bundle-path-invalid");
  const segments = replaced.split("/").filter((segment) => segment.length > 0);
  if (segments.some((segment) => segment === "..")) throw new BundleError("bundle path must not traverse upward", "bundle-path-invalid");
  // "." segments used to be dropped silently, so "a/./b.json" and "a/b.json"
  // normalised to the same entry from two different declarations (F-26).
  if (segments.some((segment) => segment === ".")) {
    throw new BundleError(`bundle path must not contain a "." segment: ${path}`, "bundle-path-invalid");
  }
  if (segments.some(isDeviceSegment)) {
    throw new BundleError(`bundle path uses a reserved device name: ${path}`, "bundle-path-invalid");
  }
  if (segments.length === 0) throw new BundleError("bundle path is empty", "bundle-path-invalid");
  return segments.join("/");
}

function nfcPath(path: string): string {
  return path.normalize("NFC");
}

function assertUniquePaths(paths: string[]): void {
  const seen = new Map<string, string>();
  for (const path of paths) {
    const key = nfcPath(path).toLowerCase();
    const prior = seen.get(key);
    if (prior !== undefined) {
      if (prior !== path) {
        throw new BundleError(`bundle path collision (case or NFC): ${prior} vs ${path}`, "bundle-duplicate-path");
      }
      // Two entries with the identical path used to overwrite each other
      // silently, so the importer saw the last one written (F-07).
      throw new BundleError(`bundle duplicate path: ${path}`, "bundle-duplicate-path");
    }
    seen.set(key, path);
  }
}

export type BundleErrorCode =
  | "bundle-error"
  | "bundle-path-invalid"
  | "bundle-duplicate-path"
  | "bundle-undeclared-entry"
  | "bundle-expansion-limit"
  | "bundle-compression-ratio"
  | "bundle-entry-limit"
  | "bundle-size-limit"
  | "bundle-zip64-unsupported"
  | "bundle-corrupt"
  | "bundle-manifest-invalid"
  | "bundle-integrity"
  | "bundle-unsupported-compression"
  | "bundle-save-hook-required";

export class BundleError extends Error {
  readonly code: BundleErrorCode;

  constructor(message: string, code: BundleErrorCode = "bundle-error") {
    super(message);
    this.name = "BundleError";
    this.code = code;
  }
}

function buildManifest(files: BundleFileInput[]): CausticBundleManifest {
  const entries: CausticBundleFileEntry[] = files.map((file) => ({
    path: normalizeBundlePath(file.path),
    bytes: file.data.length,
    sha256: sha256Hex(file.data),
    crc32: crc32(file.data),
    role: file.role,
  }));
  assertUniquePaths(entries.map((entry) => entry.path));
  return { version: BUNDLE_MANIFEST_VERSION, files: entries };
}

function encodeFileName(path: string): Uint8Array {
  return new TextEncoder().encode(path);
}

/** Write a STORE-only ZIP bundle with manifest.json and payload files. */
export function writeCausticBundle(
  files: BundleFileInput[],
  manifestOverride?: CausticBundleManifest,
): BundleWriteResult {
  const normalized = files.map((file) => ({
    ...file,
    path: normalizeBundlePath(file.path),
  }));
  const manifest = manifestOverride ?? buildManifest(normalized);
  const manifestBytes = new TextEncoder().encode(JSON.stringify(manifest, null, 2));
  const allFiles = [{ path: "manifest.json", data: manifestBytes, role: "project" as const }, ...normalized];
  assertUniquePaths(allFiles.map((file) => file.path));

  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const file of allFiles) {
    const nameBytes = encodeFileName(file.path);
    const fileCrc = crc32(file.data);
    const local = new Uint8Array(30 + nameBytes.length);
    const view = new DataView(local.buffer);
    writeUint32LE(view, 0, LOCAL_SIG);
    view.setUint16(4, 20, true);
    view.setUint16(8, 0, true);
    view.setUint16(10, 0, true);
    view.setUint16(12, 0, true);
    writeUint32LE(view, 14, fileCrc);
    writeUint32LE(view, 18, file.data.length);
    writeUint32LE(view, 22, file.data.length);
    view.setUint16(26, nameBytes.length, true);
    view.setUint16(28, 0, true);
    local.set(nameBytes, 30);
    parts.push(local, file.data);

    const centralEntry = new Uint8Array(46 + nameBytes.length);
    const cview = new DataView(centralEntry.buffer);
    writeUint32LE(cview, 0, CENTRAL_SIG);
    cview.setUint16(4, 20, true);
    cview.setUint16(6, 20, true);
    cview.setUint16(8, 0, true);
    cview.setUint16(10, 0, true);
    cview.setUint16(12, 0, true);
    cview.setUint16(14, 0, true);
    writeUint32LE(cview, 16, fileCrc);
    writeUint32LE(cview, 20, file.data.length);
    writeUint32LE(cview, 24, file.data.length);
    cview.setUint16(28, nameBytes.length, true);
    cview.setUint16(30, 0, true);
    cview.setUint16(32, 0, true);
    cview.setUint16(34, 0, true);
    cview.setUint16(36, 0, true);
    writeUint32LE(cview, 38, 0);
    writeUint32LE(cview, 42, offset);
    centralEntry.set(nameBytes, 46);
    central.push(centralEntry);
    offset += local.length + file.data.length;
  }

  const centralBytes = new Uint8Array(central.reduce((sum, part) => sum + part.length, 0));
  let cOffset = 0;
  for (const part of central) {
    centralBytes.set(part, cOffset);
    cOffset += part.length;
  }
  const end = new Uint8Array(22);
  const eview = new DataView(end.buffer);
  writeUint32LE(eview, 0, END_SIG);
  eview.setUint16(8, allFiles.length, true);
  eview.setUint16(10, allFiles.length, true);
  writeUint32LE(eview, 12, centralBytes.length);
  writeUint32LE(eview, 16, offset);
  eview.setUint16(20, 0, true);

  const total =
    parts.reduce((sum, part) => sum + part.length, 0) + centralBytes.length + end.length;
  const out = new Uint8Array(total);
  let writeOffset = 0;
  for (const part of parts) {
    out.set(part, writeOffset);
    writeOffset += part.length;
  }
  out.set(centralBytes, writeOffset);
  writeOffset += centralBytes.length;
  out.set(end, writeOffset);
  return { bytes: out, manifest };
}

const ZIP64_U32 = 0xffffffff;
const ZIP64_U16 = 0xffff;

/**
 * Inflate one deflate-raw entry under a hard output ceiling.
 *
 * The counting `TransformStream` sits BEHIND the decompressor and in front of
 * the collector, so the pipe stops at the first chunk that crosses the cap:
 * at most one chunk more than `cap` is ever allocated. Before this the whole
 * entry was materialised by `Response.arrayBuffer()` and only then measured,
 * which turned a 0.19 MiB archive into a 431 MiB allocation (F-02).
 */
async function inflateDeflateRawLimited(
  data: Uint8Array,
  caps: { expansionCap: number; ratioCap: number; maxExpansionBytes: number; maxCompressionRatio: number },
): Promise<Uint8Array> {
  if (typeof DecompressionStream === "undefined") {
    throw new BundleError(
      "bundle reader requires DecompressionStream for deflate entries",
      "bundle-unsupported-compression",
    );
  }
  const cap = Math.min(caps.expansionCap, caps.ratioCap);
  let produced = 0;
  const limiter = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      produced += chunk.byteLength;
      if (produced > cap) {
        controller.error(
          produced > caps.ratioCap
            ? new BundleError(
                `bundle compression ratio exceeds limit (${caps.maxCompressionRatio}:1)`,
                "bundle-compression-ratio",
              )
            : new BundleError(
                `bundle expansion exceeds limit (${caps.maxExpansionBytes} bytes)`,
                "bundle-expansion-limit",
              ),
        );
        return;
      }
      controller.enqueue(chunk);
    },
  });
  const stream = new Blob([data as BlobPart])
    .stream()
    .pipeThrough(new DecompressionStream("deflate-raw"))
    .pipeThrough(limiter);
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        total += value.byteLength;
      }
    }
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    throw error;
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

type ZipEntry = {
  path: string;
  compression: number;
  crc32: number;
  compressedSize: number;
  uncompressedSize: number;
  dataOffset: number;
};

function findEndOfCentralDirectory(data: Uint8Array): number {
  if (data.length < 22) return -1;
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  // The end record is followed by at most a 64 KiB comment.
  const lowest = Math.max(0, data.length - 22 - ZIP64_U16);
  for (let i = data.length - 22; i >= lowest; i -= 1) {
    if (readUint32LE(view, i) === END_SIG) return i;
  }
  return -1;
}

function assertInBounds(end: number, limit: number, what: string): void {
  if (!Number.isSafeInteger(end) || end < 0 || end > limit) {
    throw new BundleError(`bundle ${what} points past the end of the archive`, "bundle-corrupt");
  }
}

function parseCentralDirectory(data: Uint8Array, maxEntries: number): ZipEntry[] {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const endOffset = findEndOfCentralDirectory(data);
  if (endOffset < 0) throw new BundleError("bundle is not a valid ZIP archive", "bundle-corrupt");
  const entryCount = readUint16LE(view, endOffset + 10);
  const centralSize = readUint32LE(view, endOffset + 12);
  const centralOffset = readUint32LE(view, endOffset + 16);
  // ZIP64 writes the sentinel values into the 32/16-bit fields and puts the
  // real numbers in a separate record this reader does not parse (F-28).
  if (entryCount === ZIP64_U16 || centralSize === ZIP64_U32 || centralOffset === ZIP64_U32) {
    throw new BundleError("bundle uses ZIP64 records, which are not supported", "bundle-zip64-unsupported");
  }
  // The entry count is checked BEFORE the loop so a forged header cannot make
  // the reader walk 65 535 entries first and be rejected afterwards (F-28).
  if (entryCount > maxEntries) {
    throw new BundleError(`bundle exceeds entry limit (${maxEntries})`, "bundle-entry-limit");
  }
  assertInBounds(centralOffset + centralSize, data.length, "central directory");
  const entries: ZipEntry[] = [];
  let offset = centralOffset;
  for (let i = 0; i < entryCount; i += 1) {
    assertInBounds(offset + 46, data.length, "central directory entry");
    if (readUint32LE(view, offset) !== CENTRAL_SIG) throw new BundleError("bundle central directory is corrupt", "bundle-corrupt");
    const compression = readUint16LE(view, offset + 10);
    const fileCrc = readUint32LE(view, offset + 16);
    const compressedSize = readUint32LE(view, offset + 20);
    const uncompressedSize = readUint32LE(view, offset + 24);
    const nameLength = readUint16LE(view, offset + 28);
    const extraLength = readUint16LE(view, offset + 30);
    const commentLength = readUint16LE(view, offset + 32);
    const localOffset = readUint32LE(view, offset + 42);
    if (compressedSize === ZIP64_U32 || uncompressedSize === ZIP64_U32 || localOffset === ZIP64_U32) {
      throw new BundleError("bundle uses ZIP64 records, which are not supported", "bundle-zip64-unsupported");
    }
    assertInBounds(offset + 46 + nameLength + extraLength + commentLength, data.length, "central directory entry");
    const nameBytes = data.subarray(offset + 46, offset + 46 + nameLength);
    const path = new TextDecoder().decode(nameBytes);
    assertInBounds(localOffset + 30, data.length, `local header for ${path}`);
    const localNameLength = readUint16LE(view, localOffset + 26);
    const localExtraLength = readUint16LE(view, localOffset + 28);
    const dataOffset = localOffset + 30 + localNameLength + localExtraLength;
    assertInBounds(dataOffset + compressedSize, data.length, `payload for ${path}`);
    entries.push({ path, compression, crc32: fileCrc, compressedSize, uncompressedSize, dataOffset });
    offset += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

function validateManifestAgainstLimits(
  manifest: CausticBundleManifest,
  limits: Required<CausticBundleLimits>,
): void {
  if (manifest.version !== limits.manifestVersion) {
    throw new BundleError(`bundle manifest version ${manifest.version} is not supported`, "bundle-manifest-invalid");
  }
  if (manifest.files.length > limits.maxEntries) {
    throw new BundleError(`bundle exceeds entry limit (${limits.maxEntries})`, "bundle-entry-limit");
  }
  assertUniquePaths(manifest.files.map((file) => file.path));
  for (const file of manifest.files) {
    normalizeBundlePath(file.path);
    if (file.role === "source" && file.bytes > limits.maxSourceBytes) {
      throw new BundleError(`bundle source file exceeds size limit (${limits.maxSourceBytes} bytes)`, "bundle-size-limit");
    }
    if (METADATA_ROLES.has(file.role) && file.bytes > limits.maxMetadataBytes) {
      throw new BundleError(`bundle metadata entry exceeds size limit (${limits.maxMetadataBytes} bytes)`, "bundle-size-limit");
    }
  }
}

async function readCausticBundleUnwrapped(
  data: Uint8Array,
  resolved: Required<CausticBundleLimits>,
): Promise<BundleReadResult> {
  const entries = parseCentralDirectory(data, resolved.maxEntries);

  // Duplicate and case-colliding paths are rejected over the ACTUAL entries,
  // not just over the manifest declarations: a second `project.json` used to
  // overwrite the first one in the returned map without a word (F-07).
  assertUniquePaths(entries.map((entry) => normalizeBundlePath(entry.path)));

  let totalExpansion = 0;
  let totalCompressed = 0;
  const files = new Map<string, Uint8Array>();

  for (const entry of entries) {
    const path = normalizeBundlePath(entry.path);
    const compressed = data.subarray(entry.dataOffset, entry.dataOffset + entry.compressedSize);
    // A single stored entry can never legitimately be larger than the source
    // ceiling, so the archive is refused before any allocation happens (F-02).
    if (compressed.length > resolved.maxSourceBytes) {
      throw new BundleError(`bundle entry ${path} exceeds source size limit (${resolved.maxSourceBytes} bytes)`, "bundle-size-limit");
    }
    totalCompressed += compressed.length;

    const remainingExpansion = resolved.maxExpansionBytes - totalExpansion;
    const ratioCap = Math.max(1, compressed.length) * resolved.maxCompressionRatio;
    // The declared uncompressed size is checked FIRST: an honest bomb header
    // is rejected without inflating a single byte.
    if (entry.uncompressedSize > remainingExpansion) {
      throw new BundleError(`bundle expansion exceeds limit (${resolved.maxExpansionBytes} bytes)`, "bundle-expansion-limit");
    }
    if (entry.compression === 8 && entry.uncompressedSize > ratioCap) {
      throw new BundleError(`bundle compression ratio exceeds limit (${resolved.maxCompressionRatio}:1)`, "bundle-compression-ratio");
    }

    let payload: Uint8Array;
    if (entry.compression === 0) {
      payload = compressed;
    } else if (entry.compression === 8) {
      // A lying header is caught by the counting stream while inflating.
      payload = await inflateDeflateRawLimited(compressed, {
        expansionCap: remainingExpansion,
        ratioCap,
        maxExpansionBytes: resolved.maxExpansionBytes,
        maxCompressionRatio: resolved.maxCompressionRatio,
      });
    } else {
      throw new BundleError(`bundle compression method ${entry.compression} is not supported`, "bundle-unsupported-compression");
    }

    totalExpansion += payload.length;
    if (totalExpansion > resolved.maxExpansionBytes) {
      throw new BundleError(`bundle expansion exceeds limit (${resolved.maxExpansionBytes} bytes)`, "bundle-expansion-limit");
    }
    if (entry.compression === 8) {
      const ratio = payload.length / Math.max(1, compressed.length);
      if (ratio > resolved.maxCompressionRatio) {
        throw new BundleError(`bundle compression ratio exceeds limit (${resolved.maxCompressionRatio}:1)`, "bundle-compression-ratio");
      }
    }
    const actualCrc = crc32(payload);
    if (actualCrc !== entry.crc32) {
      throw new BundleError(`bundle CRC mismatch for ${path}`, "bundle-integrity");
    }
    if (payload.length !== entry.uncompressedSize) {
      throw new BundleError(`bundle size mismatch for ${path}`, "bundle-integrity");
    }
    files.set(path, payload);
  }

  if (totalCompressed > 0) {
    const overallRatio = totalExpansion / totalCompressed;
    if (overallRatio > resolved.maxCompressionRatio) {
      throw new BundleError(`bundle overall compression ratio exceeds limit (${resolved.maxCompressionRatio}:1)`, "bundle-compression-ratio");
    }
  }

  const manifestBytes = files.get("manifest.json");
  if (!manifestBytes) throw new BundleError("bundle is missing manifest.json", "bundle-manifest-invalid");
  let manifest: CausticBundleManifest;
  try {
    manifest = JSON.parse(new TextDecoder().decode(manifestBytes)) as CausticBundleManifest;
  } catch {
    throw new BundleError("bundle manifest.json is not valid JSON", "bundle-manifest-invalid");
  }
  validateManifestAgainstLimits(manifest, resolved);

  const declared = new Set(manifest.files.map((file) => normalizeBundlePath(file.path)));
  // An entry nobody declared is not "extra data", it is content the importer
  // would have consumed as if the manifest had covered it (F-07).
  for (const path of files.keys()) {
    if (path === "manifest.json" || declared.has(path)) continue;
    throw new BundleError(`bundle carries an undeclared entry: ${path}`, "bundle-undeclared-entry");
  }

  // The reader hands back exactly what the manifest declares, plus the
  // manifest itself.
  const result = new Map<string, Uint8Array>();
  const manifestEntry = files.get("manifest.json");
  if (manifestEntry) result.set("manifest.json", manifestEntry);

  for (const entry of manifest.files) {
    const path = normalizeBundlePath(entry.path);
    const payload = files.get(path);
    if (!payload) throw new BundleError(`bundle is missing declared file ${entry.path}`, "bundle-integrity");
    if (payload.length !== entry.bytes) {
      throw new BundleError(`bundle byte count mismatch for ${entry.path}`, "bundle-integrity");
    }
    const hasher = createSha256();
    hasher.update(payload);
    const digest = hasher.digestHex();
    if (digest !== entry.sha256) {
      throw new BundleError(`bundle SHA-256 mismatch for ${entry.path}`, "bundle-integrity");
    }
    if (crc32(payload) !== entry.crc32) {
      throw new BundleError(`bundle manifest CRC mismatch for ${entry.path}`, "bundle-integrity");
    }
    result.set(path, payload);
  }

  return { manifest, files: result };
}

/** Read and validate a caustic bundle ZIP (STORE or Deflate entries). */
export async function readCausticBundle(
  bytes: Uint8Array | ArrayBuffer,
  limits: CausticBundleLimits = {},
): Promise<BundleReadResult> {
  const data = bytes instanceof ArrayBuffer ? new Uint8Array(bytes) : bytes;
  const resolved = resolveBundleLimits(limits);
  try {
    return await readCausticBundleUnwrapped(data, resolved);
  } catch (error) {
    // Everything a truncated or forged archive can raise from the raw byte
    // arithmetic (RangeError, TypeError) leaves this function as a
    // BundleError, so callers only have one failure type to handle (F-28).
    if (error instanceof BundleError) throw error;
    const detail = error instanceof Error ? error.message : String(error);
    throw new BundleError(`bundle is corrupt: ${detail}`, "bundle-corrupt");
  }
}

/**
 * Hand bundle bytes to a `BufferSource` sink without a second full copy.
 *
 * A `Uint8Array` that owns its whole buffer (everything `writeCausticBundle`
 * produces) is passed through by reference; only a view into a larger buffer
 * is copied, and then only over its own range. A 512 MiB archive used to peak
 * at roughly 1 GB because the caller copied unconditionally (F-29).
 *
 * NOTE: this removes the duplicate allocation, it is not streaming. The
 * archive is still assembled in memory before any sink sees it; a chunked
 * writer that never materialises it is later work.
 */
export function bundleBytesAsArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  if (bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength) {
    return bytes.buffer as ArrayBuffer;
  }
  const out = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(out).set(bytes);
  return out;
}

/**
 * Save bundle bytes via Blob fallback or an injected save hook for large
 * archives.
 *
 * NOTE: the hook receives the finished byte array, so this is a large-file
 * escape hatch and not streaming - peak memory is still one full archive.
 * True chunked writing is later work (F-29).
 */
export async function saveCausticBundle(
  result: BundleWriteResult,
  suggestedName: string,
  options: { saveHook?: BundleSaveHook; limits?: CausticBundleLimits } = {},
): Promise<"blob" | "stream"> {
  const limits = resolveBundleLimits(options.limits ?? {});
  if (result.bytes.length > limits.blobFallbackBytes) {
    if (!options.saveHook) {
      throw new BundleError(
        `bundle size ${result.bytes.length} exceeds blob fallback (${limits.blobFallbackBytes} bytes); provide a streaming save hook`,
        "bundle-save-hook-required",
      );
    }
    await options.saveHook(result.bytes, suggestedName);
    return "stream";
  }
  if (options.saveHook) {
    await options.saveHook(result.bytes, suggestedName);
    return "stream";
  }
  return "blob";
}

/** Hash a large source buffer incrementally (for performance reporting). */
export function hashSourceIncremental(data: Uint8Array, chunkSize = 65536): { digest: string; elapsedMs: number } {
  const hasher = createSha256();
  const start = performance.now();
  for (let offset = 0; offset < data.length; offset += chunkSize) {
    hasher.update(data.subarray(offset, Math.min(offset + chunkSize, data.length)));
  }
  return { digest: hasher.digestHex(), elapsedMs: performance.now() - start };
}

/** Build a minimal ZIP with one STORE or Deflate entry (for negative tests). */
export function buildRawZipEntry(
  path: string,
  uncompressed: Uint8Array,
  compression = 0,
  compressed?: Uint8Array,
): Uint8Array {
  const payload = compression === 8 ? (compressed ?? uncompressed) : uncompressed;
  const nameBytes = encodeFileName(path);
  const fileCrc = crc32(uncompressed);
  const local = new Uint8Array(30 + nameBytes.length + payload.length);
  const view = new DataView(local.buffer);
  writeUint32LE(view, 0, LOCAL_SIG);
  view.setUint16(4, 20, true);
  view.setUint16(8, compression, true);
  writeUint32LE(view, 14, fileCrc);
  writeUint32LE(view, 18, payload.length);
  writeUint32LE(view, 22, uncompressed.length);
  view.setUint16(26, nameBytes.length, true);
  local.set(nameBytes, 30);
  local.set(payload, 30 + nameBytes.length);

  const central = new Uint8Array(46 + nameBytes.length);
  const cview = new DataView(central.buffer);
  writeUint32LE(cview, 0, CENTRAL_SIG);
  cview.setUint16(4, 20, true);
  cview.setUint16(6, 20, true);
  cview.setUint16(8, 0, true);
  cview.setUint16(10, compression, true);
  writeUint32LE(cview, 16, fileCrc);
  writeUint32LE(cview, 20, payload.length);
  writeUint32LE(cview, 24, uncompressed.length);
  cview.setUint16(28, nameBytes.length, true);
  writeUint32LE(cview, 42, 0);
  central.set(nameBytes, 46);

  const end = new Uint8Array(22);
  const eview = new DataView(end.buffer);
  writeUint32LE(eview, 0, END_SIG);
  eview.setUint16(8, 1, true);
  eview.setUint16(10, 1, true);
  writeUint32LE(eview, 12, central.length);
  writeUint32LE(eview, 16, local.length);

  const out = new Uint8Array(local.length + central.length + end.length);
  out.set(local, 0);
  out.set(central, local.length);
  out.set(end, local.length + central.length);
  return out;
}

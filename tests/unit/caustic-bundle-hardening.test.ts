// Hardening regressions for the caustic bundle reader (cross-review 1C:
// F-02 deflate bomb, F-07 undeclared/duplicate entries, F-26 path syntax,
// F-28 central-directory bounds, F-29 buffer handoff). The ZIP builder below
// is the reviewer's repro harness, kept so a fix cannot be tested against a
// friendlier archive than the one that broke the reader.

import assert from "node:assert/strict";
import test from "node:test";
import { deflateRawSync } from "node:zlib";
import {
  BundleError,
  bundleBytesAsArrayBuffer,
  crc32,
  readCausticBundle,
  writeCausticBundle,
} from "../../packages/caustic/src/bundle.ts";
import { sha256Hex } from "../../packages/core/src/sha256.ts";

const LOCAL_SIG = 0x04034b50;
const CENTRAL_SIG = 0x02014b50;
const END_SIG = 0x06054b50;

type RawEntry = {
  path: string;
  raw: Uint8Array;
  deflate?: boolean;
  /** Central-directory value; defaults to raw.length (a lying header sets it lower). */
  declaredUncompressed?: number;
  /** Central-directory value; defaults to crc32(raw). */
  declaredCrc?: number;
};

function concatBytes(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/** Build a ZIP by hand so paths, sizes and headers can be forged freely. */
function buildZip(entries: RawEntry[]): Uint8Array {
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = new TextEncoder().encode(entry.path);
    const payload = entry.deflate ? new Uint8Array(deflateRawSync(entry.raw)) : entry.raw;
    const compression = entry.deflate ? 8 : 0;
    const fileCrc = entry.declaredCrc ?? crc32(entry.raw);
    const uncompressed = entry.declaredUncompressed ?? entry.raw.length;

    const local = new Uint8Array(30 + name.length + payload.length);
    const view = new DataView(local.buffer);
    view.setUint32(0, LOCAL_SIG, true);
    view.setUint16(4, 20, true);
    view.setUint16(8, compression, true);
    view.setUint32(14, fileCrc, true);
    view.setUint32(18, payload.length, true);
    view.setUint32(22, uncompressed, true);
    view.setUint16(26, name.length, true);
    local.set(name, 30);
    local.set(payload, 30 + name.length);
    locals.push(local);

    const central = new Uint8Array(46 + name.length);
    const cview = new DataView(central.buffer);
    cview.setUint32(0, CENTRAL_SIG, true);
    cview.setUint16(4, 20, true);
    cview.setUint16(6, 20, true);
    cview.setUint16(10, compression, true);
    cview.setUint32(16, fileCrc, true);
    cview.setUint32(20, payload.length, true);
    cview.setUint32(24, uncompressed, true);
    cview.setUint16(28, name.length, true);
    cview.setUint32(42, offset, true);
    central.set(name, 46);
    centrals.push(central);
    offset += local.length;
  }

  const centralBytes = concatBytes(centrals);
  const end = new Uint8Array(22);
  const eview = new DataView(end.buffer);
  eview.setUint32(0, END_SIG, true);
  eview.setUint16(8, entries.length, true);
  eview.setUint16(10, entries.length, true);
  eview.setUint32(12, centralBytes.length, true);
  eview.setUint32(16, offset, true);
  return concatBytes([...locals, centralBytes, end]);
}

const enc = (text: string): Uint8Array => new TextEncoder().encode(text);

function manifestBytes(files: { path: string; raw: Uint8Array; role: string }[]): Uint8Array {
  return enc(
    JSON.stringify(
      {
        version: "1",
        files: files.map((file) => ({
          path: file.path,
          bytes: file.raw.length,
          sha256: sha256Hex(file.raw),
          crc32: crc32(file.raw),
          role: file.role,
        })),
      },
      null,
      2,
    ),
  );
}

async function rejectionOf(run: () => Promise<unknown>): Promise<BundleError> {
  try {
    await run();
  } catch (error) {
    assert.ok(error instanceof BundleError, `expected BundleError, got ${String(error)}`);
    return error;
  }
  assert.fail("expected the bundle reader to reject");
}

/** Peak RSS growth (MiB) while `run` executes. */
async function measureRss(run: () => Promise<void>): Promise<{ deltaMiB: number; elapsedMs: number }> {
  const before = process.memoryUsage().rss;
  let peak = before;
  const sampler = setInterval(() => {
    peak = Math.max(peak, process.memoryUsage().rss);
  }, 5);
  const started = performance.now();
  try {
    await run();
  } finally {
    clearInterval(sampler);
  }
  const elapsedMs = performance.now() - started;
  peak = Math.max(peak, process.memoryUsage().rss);
  return { deltaMiB: (peak - before) / 1048576, elapsedMs };
}

test("F-02 repro B1: an honest deflate bomb is refused before it is inflated", async () => {
  // 200 MiB of zeros in a 0.19 MiB archive. Before the fix the entry was fully
  // materialised and only then measured: +431.5 MiB RSS after 454 ms.
  const bomb = new Uint8Array(200 * 1024 * 1024);
  const declared = [{ path: "observations/a.json", raw: enc("{}"), role: "observation" }];
  const zip = buildZip([
    { path: "manifest.json", raw: manifestBytes(declared) },
    { path: "observations/a.json", raw: enc("{}") },
    { path: "bomb.bin", raw: bomb, deflate: true, declaredCrc: 0 },
  ]);
  assert.ok(zip.length < 1024 * 1024, `archive should stay small, got ${zip.length} bytes`);

  let failure: BundleError | null = null;
  const measured = await measureRss(async () => {
    failure = await rejectionOf(() => readCausticBundle(zip, { maxExpansionBytes: 1024, maxCompressionRatio: 2 }));
  });
  const error = failure as unknown as BundleError;
  assert.equal(error.code, "bundle-expansion-limit");
  assert.match(error.message, /expansion exceeds/);
  console.log(
    `F-02 B1: archive ${(zip.length / 1048576).toFixed(2)} MiB, rejected after ${measured.elapsedMs.toFixed(1)} ms, RSS delta ${measured.deltaMiB.toFixed(1)} MiB`,
  );
  assert.ok(measured.deltaMiB < 32, `RSS delta ${measured.deltaMiB.toFixed(1)} MiB must stay under 32 MiB`);
  assert.ok(measured.elapsedMs < 100, `rejection took ${measured.elapsedMs.toFixed(0)} ms, budget 100 ms`);
});

test("F-02: a lying header is stopped by the counting stream, not after the fact", async () => {
  // The central directory claims 100 bytes; the payload really inflates to
  // 64 MiB. Only the counter behind the decompressor can catch this.
  const payload = new Uint8Array(64 * 1024 * 1024);
  const declared = [{ path: "observations/a.json", raw: enc("{}"), role: "observation" }];
  const zip = buildZip([
    { path: "manifest.json", raw: manifestBytes(declared) },
    { path: "observations/a.json", raw: enc("{}") },
    { path: "liar.bin", raw: payload, deflate: true, declaredUncompressed: 100, declaredCrc: 0 },
  ]);

  let failure: BundleError | null = null;
  const measured = await measureRss(async () => {
    failure = await rejectionOf(() =>
      readCausticBundle(zip, { maxExpansionBytes: 1024 * 1024, maxCompressionRatio: 2 }),
    );
  });
  const error = failure as unknown as BundleError;
  assert.equal(error.code, "bundle-compression-ratio");
  console.log(
    `F-02 lying header: rejected after ${measured.elapsedMs.toFixed(1)} ms, RSS delta ${measured.deltaMiB.toFixed(1)} MiB`,
  );
  assert.ok(measured.deltaMiB < 32, `RSS delta ${measured.deltaMiB.toFixed(1)} MiB must stay under 32 MiB`);
  assert.ok(measured.elapsedMs < 1000, `rejection took ${measured.elapsedMs.toFixed(0)} ms, budget 1000 ms`);
});

test("F-02: a single entry above the source ceiling is refused", async () => {
  const declared = [{ path: "observations/a.json", raw: enc("{}"), role: "observation" }];
  const zip = buildZip([
    { path: "manifest.json", raw: manifestBytes(declared) },
    { path: "observations/a.json", raw: enc("{}") },
    { path: "sources/big.bin", raw: new Uint8Array(4096) },
  ]);
  const error = await rejectionOf(() => readCausticBundle(zip, { maxSourceBytes: 1024 }));
  assert.equal(error.code, "bundle-size-limit");
});

test("F-07 repro B2: an entry the manifest never declared is refused", async () => {
  const declared = [{ path: "observations/a.json", raw: enc('{"frameId":"declared"}'), role: "observation" }];
  const zip = buildZip([
    { path: "manifest.json", raw: manifestBytes(declared) },
    { path: "observations/a.json", raw: enc('{"frameId":"declared"}') },
    { path: "fit.json", raw: enc('{"undeclared":"never in manifest.json"}') },
  ]);
  const error = await rejectionOf(() => readCausticBundle(zip));
  assert.equal(error.code, "bundle-undeclared-entry");
  assert.match(error.message, /fit\.json/);
});

test("F-07 repro B3: two entries with the same path no longer overwrite each other", async () => {
  const real = enc('{"beam":"REAL"}');
  const declared = [{ path: "project.json", raw: real, role: "project" }];
  const zip = buildZip([
    { path: "manifest.json", raw: manifestBytes(declared) },
    { path: "project.json", raw: enc('{"beam":"SPOOFED"}'), declaredCrc: crc32(real) },
    { path: "project.json", raw: real },
  ]);
  const error = await rejectionOf(() => readCausticBundle(zip));
  assert.equal(error.code, "bundle-duplicate-path");
});

test("F-07: a case-only collision between actual entries is refused", async () => {
  const declared = [{ path: "observations/A.json", raw: enc('{"frameId":"declared"}'), role: "observation" }];
  const zip = buildZip([
    { path: "manifest.json", raw: manifestBytes(declared) },
    { path: "observations/A.json", raw: enc('{"frameId":"declared"}') },
    { path: "observations/a.json", raw: enc('{"frameId":"SHADOW"}') },
  ]);
  const error = await rejectionOf(() => readCausticBundle(zip));
  assert.equal(error.code, "bundle-duplicate-path");
});

test("F-07: the reader hands back the manifest and exactly what it declares", async () => {
  const written = writeCausticBundle([
    { path: "observations/frame-0.json", data: enc('{"frameId":"frame-0"}'), role: "observation" },
    { path: "project.json", data: enc("{}"), role: "project" },
  ]);
  const opened = await readCausticBundle(written.bytes);
  assert.deepEqual([...opened.files.keys()].sort(), ["manifest.json", "observations/frame-0.json", "project.json"]);
});

test("F-26: bundle paths reject dot segments, device names, control characters and colons", () => {
  const rejected = [
    "a/./b.json",
    "./b.json",
    "CON",
    "con.json",
    "sources/LPT9.tif",
    "sources/com1.tar.gz",
    "sources/nul.json",
    "observations/src-1:0.json",
    "C:/sources/a.tif",
    "sources/a\u0001b.json",
    "sources/a\u007fb.json",
    "../evil.txt",
  ];
  for (const path of rejected) {
    assert.throws(
      () => writeCausticBundle([{ path, data: enc("{}"), role: "project" }]),
      (error: unknown) => {
        assert.ok(error instanceof BundleError, `${path}: expected BundleError`);
        assert.equal((error as BundleError).code, "bundle-path-invalid", `${path}: wrong code`);
        return true;
      },
      `path ${JSON.stringify(path)} must be rejected`,
    );
  }
  // Names that merely start like a device stay legal.
  for (const path of ["sources/console.tif", "observations/com10.json", "groups/z_0.5.json"]) {
    assert.doesNotThrow(() => writeCausticBundle([{ path, data: enc("{}"), role: "project" }]), `path ${path}`);
  }
});

test("F-28: truncated, out-of-range and ZIP64 archives fail as BundleError", async () => {
  const good = writeCausticBundle([{ path: "sources/a.tif", data: new Uint8Array([9]), role: "source" }]);

  const truncated = good.bytes.subarray(0, Math.floor(good.bytes.length * 0.6));
  const truncatedError = await rejectionOf(() => readCausticBundle(truncated));
  assert.equal(truncatedError.code, "bundle-corrupt");

  // Central directory offset pushed past the end of the archive.
  const beyondEof = new Uint8Array(good.bytes);
  const eocd = beyondEof.length - 22;
  new DataView(beyondEof.buffer, beyondEof.byteOffset, beyondEof.byteLength).setUint32(
    eocd + 16,
    beyondEof.length + 4096,
    true,
  );
  const offsetError = await rejectionOf(() => readCausticBundle(beyondEof));
  assert.equal(offsetError.code, "bundle-corrupt");

  // ZIP64 sentinel in the end-of-central-directory record.
  const zip64 = new Uint8Array(good.bytes);
  new DataView(zip64.buffer, zip64.byteOffset, zip64.byteLength).setUint32(zip64.length - 22 + 16, 0xffffffff, true);
  const zip64Error = await rejectionOf(() => readCausticBundle(zip64));
  assert.equal(zip64Error.code, "bundle-zip64-unsupported");

  // ZIP64 sentinel in a central-directory entry size.
  const zip64Entry = new Uint8Array(good.bytes);
  const entryView = new DataView(zip64Entry.buffer, zip64Entry.byteOffset, zip64Entry.byteLength);
  const centralOffset = entryView.getUint32(zip64Entry.length - 22 + 16, true);
  entryView.setUint32(centralOffset + 24, 0xffffffff, true);
  const zip64EntryError = await rejectionOf(() => readCausticBundle(zip64Entry));
  assert.equal(zip64EntryError.code, "bundle-zip64-unsupported");
});

test("F-28: the entry count is checked before the central directory is walked", async () => {
  const written = writeCausticBundle([
    { path: "sources/a.tif", data: new Uint8Array([1]), role: "source" },
    { path: "sources/b.tif", data: new Uint8Array([2]), role: "source" },
  ]);
  const error = await rejectionOf(() => readCausticBundle(written.bytes, { maxEntries: 1 }));
  assert.equal(error.code, "bundle-entry-limit");
  assert.match(error.message, /entry limit \(1\)/);
});

test("F-29: a full-buffer view is handed on without a second copy", () => {
  const written = writeCausticBundle([{ path: "sources/a.tif", data: new Uint8Array([1, 2, 3]), role: "source" }]);
  assert.equal(written.bytes.byteOffset, 0);
  assert.equal(written.bytes.byteLength, written.bytes.buffer.byteLength);
  assert.equal(bundleBytesAsArrayBuffer(written.bytes), written.bytes.buffer);

  // A view into a larger buffer is copied, and only over its own range.
  const backing = new Uint8Array([9, 1, 2, 3, 9]);
  const view = backing.subarray(1, 4);
  const copied = bundleBytesAsArrayBuffer(view);
  assert.notEqual(copied, backing.buffer);
  assert.equal(copied.byteLength, 3);
  assert.deepEqual([...new Uint8Array(copied)], [1, 2, 3]);
});

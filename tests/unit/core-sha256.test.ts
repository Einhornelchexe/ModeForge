import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { createSha256, sha256Hex } from "../../packages/core/src/index.ts";
import { PROJECT_JSON_MAX_BYTES, utf8ByteLengthExceeds } from "../../packages/core/src/project.ts";

test("sha256Hex empty input", () => {
  assert.equal(sha256Hex(new Uint8Array()), "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
});

test("sha256Hex abc", () => {
  assert.equal(
    sha256Hex(new TextEncoder().encode("abc")),
    "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
  );
});

test("sha256Hex 1 MiB null buffer matches node:crypto", () => {
  const data = new Uint8Array(1024 * 1024);
  const expected = createHash("sha256").update(data).digest("hex");
  assert.equal(sha256Hex(data), expected);
});

test("createSha256 incremental matches one-shot for chunked updates", () => {
  const sizes = [0, 1, 63, 64, 65, 1000, 4096];
  for (const size of sizes) {
    const data = new Uint8Array(size);
    for (let i = 0; i < size; i += 1) data[i] = (i * 17 + 3) & 0xff;
    const expected = createHash("sha256").update(data).digest("hex");
    assert.equal(sha256Hex(data), expected, `one-shot size ${size}`);
    for (const chunk of [1, 63, 64, 65, 1000]) {
      const hasher = createSha256();
      for (let offset = 0; offset < data.length; offset += chunk) {
        hasher.update(data.subarray(offset, Math.min(offset + chunk, data.length)));
      }
      assert.equal(hasher.digestHex(), expected, `incremental size ${size} chunk ${chunk}`);
    }
  }
});

test("stage 5b: the in-place compression matches node:crypto bit for bit on varied bytes, sizes, views and chunkings", () => {
  // A deterministic byte stream (xorshift32) that exercises every bit of every
  // word, including the sign bit the signed 32-bit arithmetic has to wrap.
  let seed = 0x9e3779b9;
  const next = (): number => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return seed >>> 0;
  };
  const backing = new Uint8Array(800_003);
  for (let i = 0; i < backing.length; i += 1) backing[i] = next() & 0xff;

  for (const size of [0, 1, 55, 56, 57, 63, 64, 65, 119, 120, 127, 128, 129, 4099, 65_537, 791_357]) {
    for (const start of [0, 1, 3, 7]) {
      // Views at unaligned offsets: the words are read straight out of the caller's bytes.
      const view = backing.subarray(start, start + size);
      const expected = createHash("sha256").update(view).digest("hex");
      assert.equal(sha256Hex(view), expected, `one-shot size ${size} offset ${start}`);
    }
    const view = backing.subarray(0, size);
    const expected = createHash("sha256").update(view).digest("hex");
    const hasher = createSha256();
    let offset = 0;
    while (offset < view.length) {
      const length = Math.min(view.length - offset, 1 + (next() % 200));
      hasher.update(view.subarray(offset, offset + length));
      offset += length;
    }
    assert.equal(hasher.digestHex(), expected, `irregular chunks size ${size}`);
  }
});

test("F-35: digestHex is idempotent and leaves the hasher usable", () => {
  const first = new TextEncoder().encode("abc");
  const second = new TextEncoder().encode("defgh");
  const expectedFirst = createHash("sha256").update(first).digest("hex");
  const expectedBoth = createHash("sha256").update(first).update(second).digest("hex");

  const hasher = createSha256();
  hasher.update(first);
  // Finalising used to compress the padding into the live state, so the second
  // call hashed "abc" plus its own padding and returned a different digest.
  assert.equal(hasher.digestHex(), expectedFirst);
  assert.equal(hasher.digestHex(), expectedFirst, "second digestHex must repeat the first");
  assert.equal(hasher.digestHex(), expectedFirst, "third digestHex must repeat the first");

  // And an update after a digest continues the same byte stream.
  hasher.update(second);
  assert.equal(hasher.digestHex(), expectedBoth);
  assert.equal(hasher.digestHex(), expectedBoth);

  // Both padding branches: a buffer tail below and at/above 56 bytes.
  for (const size of [0, 1, 55, 56, 63, 64, 65, 120]) {
    const data = new Uint8Array(size);
    for (let i = 0; i < size; i += 1) data[i] = (i * 31 + 7) & 0xff;
    const expected = createHash("sha256").update(data).digest("hex");
    const incremental = createSha256();
    incremental.update(data);
    assert.equal(incremental.digestHex(), expected, `size ${size} first`);
    assert.equal(incremental.digestHex(), expected, `size ${size} repeated`);
  }
});

test("F-35: the project JSON byte cap gives up early instead of encoding everything", () => {
  // A 10 MiB string is over the 8 MiB cap on UTF-16 length alone, so the
  // answer needs no allocation at all.
  const oversized = "a".repeat(10 * 1024 * 1024);
  const started = performance.now();
  assert.equal(utf8ByteLengthExceeds(oversized, PROJECT_JSON_MAX_BYTES), true);
  const elapsed = performance.now() - started;
  assert.ok(elapsed < 50, `oversized check took ${elapsed.toFixed(1)} ms, budget 50 ms`);

  // Exactness is unchanged around the boundary, in both encodings.
  assert.equal(utf8ByteLengthExceeds("a".repeat(16), 16), false);
  assert.equal(utf8ByteLengthExceeds("a".repeat(17), 16), true);
  assert.equal(utf8ByteLengthExceeds("ä".repeat(8), 16), false);
  assert.equal(utf8ByteLengthExceeds("ä".repeat(9), 16), true);
  assert.equal(utf8ByteLengthExceeds("€".repeat(5), 16), false);
  assert.equal(utf8ByteLengthExceeds("€".repeat(6), 16), true);
  assert.equal(utf8ByteLengthExceeds("\u{1f600}".repeat(4), 16), false);
  assert.equal(utf8ByteLengthExceeds("\u{1f600}".repeat(5), 16), true);
  // A lone surrogate encodes as U+FFFD, three bytes: five of them are 15.
  const lone = "\ud800".repeat(5);
  assert.equal(new TextEncoder().encode(lone).byteLength, 15);
  assert.equal(utf8ByteLengthExceeds(lone, 15), false);
  assert.equal(utf8ByteLengthExceeds(lone, 14), true);

  // Cross-check against TextEncoder for a mixed payload.
  const mixed = `a ä € \u{1f600} b`.repeat(37);
  const exact = new TextEncoder().encode(mixed).byteLength;
  assert.equal(utf8ByteLengthExceeds(mixed, exact), false);
  assert.equal(utf8ByteLengthExceeds(mixed, exact - 1), true);
});

// SHA-256 (FIPS 180-4), synchronous, dependency-free and bit-identical to any
// conforming implementation (tests/unit/core-sha256.test.ts holds it against
// node:crypto).
//
// Stage 5b: the content memo of the recovery validator hashes the whole
// project archive - about 0.8 MB - on every call, twice per project edit. The
// compression therefore runs on 32-bit integers in place: one message schedule
// shared by the module (compression is synchronous and never re-entered), the
// eight working variables in locals, words read straight out of the caller's
// bytes, and no allocation per block. The arithmetic is the same modulo-2^32
// arithmetic as before; only where the intermediate values live has changed.

const K = new Int32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

const INITIAL_STATE = new Int32Array([
  0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
]);

/** The message schedule, shared: `compressBlocks` is synchronous and never re-entered. */
const SCHEDULE = new Int32Array(64);

/**
 * Compresses `blocks` consecutive 64-byte blocks of `bytes`, starting at
 * `offset`, into `state`.
 *
 * Every value is kept as a signed 32-bit integer: `| 0` reduces a sum modulo
 * 2^32 exactly (no sum here exceeds 2^35, far inside the exact range of a
 * double), `>>>` and `<<` form the rotations, and the bit operations are
 * indifferent to the sign interpretation. The hex digest re-reads each word
 * unsigned.
 */
function compressBlocks(state: Int32Array, bytes: Uint8Array, offset: number, blocks: number): void {
  const w = SCHEDULE;
  let h0 = state[0];
  let h1 = state[1];
  let h2 = state[2];
  let h3 = state[3];
  let h4 = state[4];
  let h5 = state[5];
  let h6 = state[6];
  let h7 = state[7];

  for (let block = 0; block < blocks; block += 1, offset += 64) {
    for (let index = 0; index < 16; index += 1) {
      const at = offset + (index << 2);
      w[index] = (bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3];
    }
    for (let index = 16; index < 64; index += 1) {
      const x = w[index - 15];
      const y = w[index - 2];
      const s0 = ((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3);
      const s1 = ((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10);
      w[index] = (w[index - 16] + s0 + w[index - 7] + s1) | 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let index = 0; index < 64; index += 1) {
      const s1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + s1 + ch + K[index] + w[index]) | 0;
      const s0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (s0 + maj) | 0;
      h = g;
      g = f;
      f = e;
      e = (d + temp1) | 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) | 0;
    }

    h0 = (h0 + a) | 0;
    h1 = (h1 + b) | 0;
    h2 = (h2 + c) | 0;
    h3 = (h3 + d) | 0;
    h4 = (h4 + e) | 0;
    h5 = (h5 + f) | 0;
    h6 = (h6 + g) | 0;
    h7 = (h7 + h) | 0;
  }

  state[0] = h0;
  state[1] = h1;
  state[2] = h2;
  state[3] = h3;
  state[4] = h4;
  state[5] = h5;
  state[6] = h6;
  state[7] = h7;
}

function stateToHex(state: Int32Array): string {
  let hex = "";
  for (let index = 0; index < state.length; index += 1) {
    hex += (state[index] >>> 0).toString(16).padStart(8, "0");
  }
  return hex;
}

export type Sha256Hasher = {
  update(chunk: Uint8Array): void;
  digestHex(): string;
};

/** Incremental SHA-256 hasher; chunk boundaries do not affect the final digest. */
export function createSha256(): Sha256Hasher {
  const state = INITIAL_STATE.slice();
  const buffer = new Uint8Array(64);
  let bufferLength = 0;
  // A byte count, exact as a double up to 2^53 bytes.
  let totalBytes = 0;

  return {
    update(chunk: Uint8Array): void {
      totalBytes += chunk.length;
      let offset = 0;
      if (bufferLength > 0) {
        const take = Math.min(64 - bufferLength, chunk.length);
        buffer.set(chunk.subarray(0, take), bufferLength);
        bufferLength += take;
        offset = take;
        if (bufferLength === 64) {
          compressBlocks(state, buffer, 0, 1);
          bufferLength = 0;
        }
      }
      const blocks = Math.floor((chunk.length - offset) / 64);
      if (blocks > 0) {
        compressBlocks(state, chunk, offset, blocks);
        offset += blocks * 64;
      }
      if (offset < chunk.length) {
        buffer.set(chunk.subarray(offset), 0);
        bufferLength = chunk.length - offset;
      }
    },
    /**
     * Finalise on a COPY of the state, so the hasher is unchanged afterwards.
     * Padding used to be compressed into the live state, which made a second
     * `digestHex()` (or an `update()` after one) return a different digest
     * from the same byte stream (F-35).
     */
    digestHex(): string {
      const finalState = state.slice();
      // The tail: the buffered bytes, the 0x80 marker and the 64-bit big-endian
      // bit length, in one block or - where the marker leaves no room for the
      // length - in two.
      const tail = new Uint8Array(bufferLength < 56 ? 64 : 128);
      tail.set(buffer.subarray(0, bufferLength));
      tail[bufferLength] = 0x80;
      const view = new DataView(tail.buffer);
      view.setUint32(tail.length - 8, Math.floor(totalBytes / 0x20000000));
      view.setUint32(tail.length - 4, (totalBytes * 8) >>> 0);
      compressBlocks(finalState, tail, 0, tail.length / 64);
      return stateToHex(finalState);
    },
  };
}

/** Synchronous SHA-256 over a single buffer, returning lowercase hex. */
export function sha256Hex(data: Uint8Array): string {
  const hasher = createSha256();
  hasher.update(data);
  return hasher.digestHex();
}

import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import * as dmath from "../../packages/core/src/deterministic-math/index.ts";
import { sqrt as kernelSqrt } from "../../packages/core/src/deterministic-math/sqrt.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "../..");
const fixturesDir = path.resolve(repoRoot, "tests/fixtures/deterministic-math");
const fdlibmDir = path.resolve(fixturesDir, "fdlibm");
const manifestPath = path.resolve(repoRoot, "packages/core/src/deterministic-math/SOURCES.md");

const buffer = new ArrayBuffer(8);
const f64 = new Float64Array(buffer);
const u32 = new Uint32Array(buffer);
f64[0] = 1.0;
const HI_IDX = u32[1] === 0x3ff00000 ? 1 : 0;
const LO_IDX = 1 - HI_IDX;

function hexToDouble(hex: string): number {
  u32[HI_IDX] = parseInt(hex.slice(0, 8), 16) >>> 0;
  u32[LO_IDX] = parseInt(hex.slice(8, 16), 16) >>> 0;
  return f64[0]!;
}

function doubleToHex(d: number): string {
  f64[0] = d;
  const hi = (u32[HI_IDX]! >>> 0).toString(16).padStart(8, "0");
  const lo = (u32[LO_IDX]! >>> 0).toString(16).padStart(8, "0");
  return hi + lo;
}

/**
 * Maps an IEEE 754 binary64 bit pattern to a sign-magnitude ordered integer.
 * +0.0 maps to 0n, -0.0 maps to 0n, preserving monotonic ordering across zero.
 */
function toOrderedInt(hex: string): bigint {
  const u = BigInt("0x" + hex);
  const sign = u >> 63n;
  const mag = u & 0x7fffffffffffffffn;
  return sign === 0n ? mag : -mag;
}

function isHexNaN(hex: string): boolean {
  const mag = BigInt("0x" + hex) & 0x7fffffffffffffffn;
  return mag > 0x7ff0000000000000n;
}

function isHexInf(hex: string): boolean {
  const mag = BigInt("0x" + hex) & 0x7fffffffffffffffn;
  return mag === 0x7ff0000000000000n;
}

function isHexZero(hex: string): boolean {
  const mag = BigInt("0x" + hex) & 0x7fffffffffffffffn;
  return mag === 0n;
}

function ulpDistance(hexA: string, hexB: string): bigint {
  if (isHexNaN(hexA) && isHexNaN(hexB)) return 0n;
  if (isHexNaN(hexA) || isHexNaN(hexB)) return 0x7fffffffffffffffn;
  const ordA = toOrderedInt(hexA);
  const ordB = toOrderedInt(hexB);
  const diff = ordA - ordB;
  return diff < 0n ? -diff : diff;
}

test("5-D2 (Track Q1): Reproducibility - Corpus and adapted reference files match SHA-256 checksums in SOURCES.md manifest", () => {
  const manifest = fs.readFileSync(manifestPath, "utf8");

  const filesToCheck = [
    { filePath: path.join(fixturesDir, "include", "fdlibm.h"), name: "include/fdlibm.h" },
    { filePath: path.join(fdlibmDir, "fdlibm_adapted.h"), name: "fdlibm_adapted.h" },
    { filePath: path.join(fdlibmDir, "fdlibm_adapted.patch"), name: "fdlibm_adapted.patch" },
    { filePath: path.join(fixturesDir, "corpus-log.json"), name: "corpus-log.json" },
    { filePath: path.join(fixturesDir, "corpus-exp.json"), name: "corpus-exp.json" },
    { filePath: path.join(fixturesDir, "corpus-sin.json"), name: "corpus-sin.json" },
    { filePath: path.join(fixturesDir, "corpus-cos.json"), name: "corpus-cos.json" },
    { filePath: path.join(fixturesDir, "corpus-atan.json"), name: "corpus-atan.json" },
    { filePath: path.join(fixturesDir, "corpus-atan2.json"), name: "corpus-atan2.json" },
    { filePath: path.join(fixturesDir, "corpus-pow.json"), name: "corpus-pow.json" },
    { filePath: path.join(fixturesDir, "corpus-hypot.json"), name: "corpus-hypot.json" },
    { filePath: path.join(fixturesDir, "corpus-sqrt.json"), name: "corpus-sqrt.json" },
  ];

  for (const { filePath, name } of filesToCheck) {
    assert.ok(fs.existsSync(filePath), `Required artifact ${name} must exist on disk`);
    const content = fs.readFileSync(filePath);
    const diskHash = crypto.createHash("sha256").update(content).digest("hex");
    const lfHash = crypto
      .createHash("sha256")
      .update(content.toString("utf8").replace(/\r\n/g, "\n"))
      .digest("hex");

    const diskHashInManifest = manifest.includes(diskHash);
    const lfHashInManifest = manifest.includes(lfHash);
    assert.ok(
      diskHashInManifest || lfHashInManifest,
      `Manifest SOURCES.md must contain SHA-256 for ${name} (disk: ${diskHash}, lf: ${lfHash})`,
    );
  }
});

test("5-D2 (Track Q2): MPFR Oracle accuracy - Deterministic math TS core matches MPFR oracle within <= 2 ulp (ordered integer mapping)", () => {
  type UnaryFn = (x: number) => number;
  type BinaryFn = (x: number, y: number) => number;

  const unaryFns: Array<{ name: string; fn: UnaryFn }> = [
    { name: "log", fn: dmath.log },
    { name: "exp", fn: dmath.exp },
    { name: "sin", fn: dmath.sin },
    { name: "cos", fn: dmath.cos },
    { name: "atan", fn: dmath.atan },
  ];

  const binaryFns: Array<{ name: string; fn: BinaryFn }> = [
    { name: "atan2", fn: dmath.atan2 },
    { name: "pow", fn: dmath.pow },
    { name: "hypot", fn: dmath.hypot },
  ];

  for (const { name, fn } of unaryFns) {
    const oraclePath = path.join(fixturesDir, `mpfr-oracle-${name}.json`);
    assert.ok(fs.existsSync(oraclePath), `Oracle fixture ${oraclePath} must exist`);
    const entries: Array<[string, string]> = JSON.parse(fs.readFileSync(oraclePath, "utf8"));

    let maxUlp = 0n;
    let countGt1 = 0;

    for (let i = 0; i < entries.length; i++) {
      const [inHex, expectedHex] = entries[i]!;
      assert.notEqual(expectedHex, "unresolved", `Oracle unresolved at ${name} test case ${i} (in=${inHex})`);

      const x = hexToDouble(inHex);
      const actualDouble = fn(x);
      const actualHex = doubleToHex(actualDouble);

      // Special values handling
      if (isHexNaN(expectedHex)) {
        assert.ok(
          Number.isNaN(actualDouble) && isHexNaN(actualHex),
          `${name}(${inHex}): Expected NaN, got ${actualHex}`,
        );
        continue;
      }

      if (isHexZero(expectedHex)) {
        // Zero sign must match bitwise (+0 vs -0)
        assert.equal(
          actualHex,
          expectedHex,
          `${name}(${inHex}): Zero sign mismatch, expected ${expectedHex}, got ${actualHex}`,
        );
        continue;
      }

      if (isHexInf(expectedHex)) {
        // Infinity sign must match bitwise (+Inf vs -Inf)
        assert.equal(
          actualHex,
          expectedHex,
          `${name}(${inHex}): Infinity mismatch, expected ${expectedHex}, got ${actualHex}`,
        );
        continue;
      }

      // Finite normal or subnormal numbers: test ordered integer ULP distance <= 2 ulp
      const dist = ulpDistance(actualHex, expectedHex);
      if (dist > maxUlp) maxUlp = dist;
      if (dist > 1n) countGt1++;

      assert.ok(
        dist <= 2n,
        `${name}(${inHex}): Exceeded 2 ulp threshold! oracle=${expectedHex}, actual=${actualHex}, dist=${dist} ulp`,
      );
    }

    assert.ok(
      maxUlp <= 2n,
      `${name}: Max ULP distance must be <= 2 ulp across entire corpus (got ${maxUlp}, count > 1 ulp: ${countGt1})`,
    );
  }

  for (const { name, fn } of binaryFns) {
    const oraclePath = path.join(fixturesDir, `mpfr-oracle-${name}.json`);
    assert.ok(fs.existsSync(oraclePath), `Oracle fixture ${oraclePath} must exist`);
    const entries: Array<[string, string, string]> = JSON.parse(fs.readFileSync(oraclePath, "utf8"));

    let maxUlp = 0n;
    let countGt1 = 0;

    for (let i = 0; i < entries.length; i++) {
      const [xHex, yHex, expectedHex] = entries[i]!;
      assert.notEqual(
        expectedHex,
        "unresolved",
        `Oracle unresolved at ${name} test case ${i} (x=${xHex}, y=${yHex})`,
      );

      const x = hexToDouble(xHex);
      const y = hexToDouble(yHex);
      const actualDouble = fn(x, y);
      const actualHex = doubleToHex(actualDouble);

      if (isHexNaN(expectedHex)) {
        assert.ok(
          Number.isNaN(actualDouble) && isHexNaN(actualHex),
          `${name}(${xHex}, ${yHex}): Expected NaN, got ${actualHex}`,
        );
        continue;
      }

      if (isHexZero(expectedHex)) {
        assert.equal(
          actualHex,
          expectedHex,
          `${name}(${xHex}, ${yHex}): Zero sign mismatch, expected ${expectedHex}, got ${actualHex}`,
        );
        continue;
      }

      if (isHexInf(expectedHex)) {
        assert.equal(
          actualHex,
          expectedHex,
          `${name}(${xHex}, ${yHex}): Infinity mismatch, expected ${expectedHex}, got ${actualHex}`,
        );
        continue;
      }

      const dist = ulpDistance(actualHex, expectedHex);
      if (dist > maxUlp) maxUlp = dist;
      if (dist > 1n) countGt1++;

      assert.ok(
        dist <= 2n,
        `${name}(${xHex}, ${yHex}): Exceeded 2 ulp threshold! oracle=${expectedHex}, actual=${actualHex}, dist=${dist} ulp`,
      );
    }

    assert.ok(
      maxUlp <= 2n,
      `${name}: Max ULP distance must be <= 2 ulp across entire corpus (got ${maxUlp}, count > 1 ulp: ${countGt1})`,
    );
  }
});

test("5-D2 (Track Q2): Sqrt runtime evidence - Node.js Math.sqrt matches corpus-sqrt.json and MPFR oracle with 0 deviations", () => {
  const corpusPath = path.join(fixturesDir, "corpus-sqrt.json");
  const oraclePath = path.join(fixturesDir, "mpfr-oracle-sqrt.json");

  assert.ok(fs.existsSync(corpusPath), "corpus-sqrt.json must exist");
  assert.ok(fs.existsSync(oraclePath), "mpfr-oracle-sqrt.json must exist");

  const corpusEntries: Array<[string, string]> = JSON.parse(fs.readFileSync(corpusPath, "utf8"));
  const oracleEntries: Array<[string, string]> = JSON.parse(fs.readFileSync(oraclePath, "utf8"));

  assert.equal(corpusEntries.length, 4200, "corpus-sqrt.json must contain 4200 test cases");
  assert.equal(oracleEntries.length, 4200, "mpfr-oracle-sqrt.json must contain 4200 test cases");

  let corpusDeviations = 0;
  let oracleDeviations = 0;

  for (let i = 0; i < corpusEntries.length; i++) {
    const [inHex, expectedCorpusHex] = corpusEntries[i]!;
    const [_, expectedOracleHex] = oracleEntries[i]!;

    const x = hexToDouble(inHex);
    const actualDouble = Math.sqrt(x);
    const actualHex = doubleToHex(actualDouble);

    if (Number.isNaN(actualDouble)) {
      assert.ok(
        isHexNaN(expectedCorpusHex),
        `sqrt(${inHex}): Expected NaN in corpus, got ${expectedCorpusHex}`,
      );
      assert.ok(
        isHexNaN(expectedOracleHex),
        `sqrt(${inHex}): Expected NaN in oracle, got ${expectedOracleHex}`,
      );
    } else {
      if (actualHex !== expectedCorpusHex) {
        corpusDeviations++;
      }
      if (actualHex !== expectedOracleHex) {
        oracleDeviations++;
      }
    }
  }

  assert.equal(corpusDeviations, 0, `Node.js Math.sqrt vs corpus-sqrt.json must have 0 deviations (found ${corpusDeviations})`);
  assert.equal(oracleDeviations, 0, `Node.js Math.sqrt vs mpfr-oracle-sqrt.json must have 0 deviations (found ${oracleDeviations})`);
});

test("5-D2 (Track Q2): Correctly rounded sqrt kernel - deterministic math core sqrt matches mpfr-oracle-sqrt.json with 0 deviations", () => {
  const oraclePath = path.join(fixturesDir, "mpfr-oracle-sqrt.json");
  assert.ok(fs.existsSync(oraclePath), "mpfr-oracle-sqrt.json must exist");

  const oracleEntries: Array<[string, string]> = JSON.parse(fs.readFileSync(oraclePath, "utf8"));
  assert.equal(oracleEntries.length, 4200, "mpfr-oracle-sqrt.json must contain 4200 test cases");

  let oracleDeviations = 0;

  for (let i = 0; i < oracleEntries.length; i++) {
    const [inHex, expectedOracleHex] = oracleEntries[i]!;

    const x = hexToDouble(inHex);
    const actualDouble = kernelSqrt(x);
    const actualHex = doubleToHex(actualDouble);

    if (Number.isNaN(actualDouble)) {
      assert.ok(
        isHexNaN(expectedOracleHex),
        `kernelSqrt(${inHex}): Expected NaN in oracle, got ${expectedOracleHex}`,
      );
    } else {
      if (actualHex !== expectedOracleHex) {
        oracleDeviations++;
      }
    }
  }

  assert.equal(
    oracleDeviations,
    0,
    `Deterministic math core sqrt vs mpfr-oracle-sqrt.json must have 0 deviations (found ${oracleDeviations})`,
  );
});


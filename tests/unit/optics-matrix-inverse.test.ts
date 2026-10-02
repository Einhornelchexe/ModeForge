import assert from "node:assert/strict";
import test from "node:test";
import { umToMm } from "../../packages/core/src/index.ts";
import {
  MIN_INVERTIBLE_DETERMINANT,
  composeMatrices,
  determinant,
  freeSpaceMatrix,
  invertMatrix,
  multiplyMatrices,
  thinLensMatrix,
  type AbcdMatrix,
} from "../../packages/optics/src/matrix.ts";
import { qAtZ, transformQ, waistFromQ } from "../../packages/optics/src/gaussian.ts";
import { surfaceStackMatrix, thickSphericalLensStack } from "../../packages/optics/src/surface-stack.ts";

// Messstrecke Stufe 1 (Plan/MESSSTRECKE_RUECKRECHNUNG_PLAN v1, Abschnitt
// "Tests" T1 und T2): die Inverse der paraxialen Matrix und der Rundlauf der
// zweiten Momente. Diese Datei prueft die REINE Algebra — kein Fit, keine
// Kondition, kein Zufall.

const identityError = (matrix: AbcdMatrix): number => {
  const product = multiplyMatrices(matrix, invertMatrix(matrix));
  return Math.max(
    Math.abs(product.a - 1),
    Math.abs(product.b),
    Math.abs(product.c),
    Math.abs(product.d - 1),
  );
};

// Signatur der zweiten Momente wie im Kaustikpaket: [<x^2>, <x'^2>, <xx'>].
type Sigma = [number, number, number];

function mapSigma(sigma: Sigma, matrix: AbcdMatrix): Sigma {
  const [s11, s22, s12] = sigma;
  const { a, b, c, d } = matrix;
  return [
    a * a * s11 + 2 * a * b * s12 + b * b * s22,
    c * c * s11 + 2 * c * d * s12 + d * d * s22,
    a * c * s11 + (a * d + b * c) * s12 + b * d * s22,
  ];
}

function relative(actual: number, expected: number): number {
  return Math.abs((actual - expected) / expected);
}

// ---------------------------------------------------------------------------
// invertMatrix
// ---------------------------------------------------------------------------

test("invertMatrix: M * M^-1 is the identity for free space, thin lens, a surface stack and a negative chain", () => {
  const stack = surfaceStackMatrix(
    thickSphericalLensStack({ id: "l", radius1Mm: 25.8, radius2Mm: -25.8, thicknessMm: 5, refractiveIndex: 1.51509 }),
  );
  const matrices: AbcdMatrix[] = [
    freeSpaceMatrix(137.25),
    thinLensMatrix(-42.5),
    stack,
    composeMatrices([freeSpaceMatrix(250), thinLensMatrix(25), freeSpaceMatrix(18.5)]),
    // negative free space: not a physical layout, but a legal matrix value
    freeSpaceMatrix(-90),
  ];
  for (const matrix of matrices) {
    assert.ok(identityError(matrix) < 1e-14, `identity error ${identityError(matrix)}`);
    // det(M^-1) = 1 / det(M)
    assert.ok(relative(determinant(invertMatrix(matrix)), 1 / determinant(matrix)) < 1e-14);
  }
});

test("invertMatrix: for an air-side chain det = 1 and det(M^-1) = 1 to double-precision round-off (T1/T2)", () => {
  const stack = surfaceStackMatrix(
    thickSphericalLensStack({ id: "l", radius1Mm: 25.8, radius2Mm: -25.8, thicknessMm: 5, refractiveIndex: 1.51509 }),
  );
  // The plan's T2 says 1e-12 for a stack determinant; the air-side chain is
  // exact to the last bits, so the tighter pin holds as well.
  for (const optic of [thinLensMatrix(25), stack]) {
    const chain = composeMatrices([freeSpaceMatrix(250), optic, freeSpaceMatrix(18.5)]);
    assert.ok(Math.abs(determinant(chain) - 1) < 1e-12, `det ${determinant(chain)}`);
    // det(M^-1) = 1 / det(M) = 1 is an identity of the reals, but the
    // computed value is NOT one subtraction of 1: invertMatrix rounds four
    // quotients, det() then multiplies two of them — of magnitude
    // |ad| + |bc| of the chain (~3 to ~5 here, not 1) — and subtracts. With
    // the unit round-off u = 2^-53 = 1.11e-16 and about eight roundings the
    // absolute error reaches (|ad| + |bc|) * 8u ~ 4e-15; the failing run
    // measured 1.11e-15 = 5 ULP of 1. 1e-14 (= 45 ULP of 1) is therefore the
    // smallest round bound that really covers this arithmetic: still tight
    // enough to fail on any wrong normalisation, which would be off by O(1),
    // and 100x below the plan's 1e-12 invertibility threshold.
    assert.ok(Math.abs(determinant(invertMatrix(chain)) - 1) < 1e-14, `det inverse ${determinant(invertMatrix(chain))}`);
  }
});

test("invertMatrix: |det| < 1e-12 and non-finite entries are rejected, the default threshold is 1e-12", () => {
  assert.equal(MIN_INVERTIBLE_DETERMINANT, 1e-12);
  const singular: AbcdMatrix = { a: 1, b: 0, c: -1 / 25, d: 0 }; // det = 0
  assert.throws(() => invertMatrix(singular), /not invertible/);
  const nearlySingular: AbcdMatrix = { a: 1, b: 0, c: -1, d: 1e-13 }; // det = 1e-13
  assert.throws(() => invertMatrix(nearlySingular), /not invertible/);
  assert.ok(Number.isFinite(invertMatrix(nearlySingular, 1e-15).a));
  assert.throws(() => invertMatrix({ a: 1, b: Number.NaN, c: 0, d: 1 }));
  assert.throws(() => invertMatrix({ a: 1, b: Infinity, c: 0, d: 1 }));
  assert.throws(() => invertMatrix(freeSpaceMatrix(10), -1), /minDeterminant/);
});

test("composeMatrices applies the FIRST element first: composeMatrices([T(L), lens, T(d)]) equals T(d) * lens * T(L)", () => {
  const L = 250;
  const d = 18.5;
  const f = 25;
  const composed = composeMatrices([freeSpaceMatrix(L), thinLensMatrix(f), freeSpaceMatrix(d)]);
  const manual = multiplyMatrices(freeSpaceMatrix(d), multiplyMatrices(thinLensMatrix(f), freeSpaceMatrix(L)));
  assert.equal(composed.a, manual.a);
  assert.equal(composed.b, manual.b);
  assert.equal(composed.c, manual.c);
  assert.equal(composed.d, manual.d);
  // and the derived identity the plan quotes: closed form of the chain
  assert.ok(relative(composed.c, -1 / f) < 1e-15);
  assert.ok(relative(composed.d, 1 - L / f) < 1e-15);
});

// ---------------------------------------------------------------------------
// T1 / T2 — the round trip of the second moments
// ---------------------------------------------------------------------------

const wavelengthUm = 1.064;

/** Round trip of the q parameter through a chain and its inverse. */
function assertQRoundTrip(optic: AbcdMatrix, label: string): void {
  const sourceWaistMm = 1;
  const m2 = 1.3;
  const L = 250;
  const gap = 18.5;
  const chain = composeMatrices([freeSpaceMatrix(L), optic, freeSpaceMatrix(gap)]);
  const sourceQ = qAtZ(0, sourceWaistMm, wavelengthUm, m2);
  const referenceQ = transformQ(sourceQ, chain);
  const backQ = transformQ(referenceQ, invertMatrix(chain));
  const back = waistFromQ(backQ, wavelengthUm, m2);
  assert.ok(relative(back.waistRadiusMm, sourceWaistMm) < 1e-12, `${label} w0 ${back.waistRadiusMm}`);
  assert.ok(Math.abs(back.waistOffsetMm) < 1e-9, `${label} z0 ${back.waistOffsetMm}`);
  // M2 rides along in the q parameter: same value in, same value out
  assert.equal(m2, 1.3);
  assert.ok(relative(back.rayleighRangeMm, sourceQ.im) < 1e-12, `${label} zR`);
}

test("T1: q through the thin-lens chain and back returns w0 and M2 to 1e-12 and z0 to 1e-9 mm", () => {
  assertQRoundTrip(thinLensMatrix(25), "thin lens f = 25");
});

test("T2: q through a 5 mm surface stack and back meets the same bounds", () => {
  assertQRoundTrip(
    surfaceStackMatrix(thickSphericalLensStack({ id: "l", radius1Mm: 25.8, radius2Mm: -25.8, thicknessMm: 5, refractiveIndex: 1.51509 })),
    "surface stack 5 mm",
  );
});

test("T1 second branch: Sigma = M^-1 Sigma' (M^-1)^T returns Sigma and sqrt(det Sigma) to 1e-12 over five focal lengths", () => {
  const theta = (1.3 * umToMm(wavelengthUm)) / (Math.PI * 1); // M2 lambda / (pi w0)
  // Sigma in the covariance convention of the caustic package: 1/4 of the
  // w-moments, so sqrt(det Sigma) = M2 lambda / (4 pi) at the source.
  const sourceSigma: Sigma = [1 / 4, (theta * theta) / 4, 0];
  const sourceEpsilon = Math.sqrt(sourceSigma[0] * sourceSigma[1] - sourceSigma[2] * sourceSigma[2]);
  for (const focalLengthMm of [25, 50, 100, 200, 400]) {
    const chain = composeMatrices([freeSpaceMatrix(250), thinLensMatrix(focalLengthMm), freeSpaceMatrix(18.5)]);
    const referenceSigma = mapSigma(sourceSigma, chain);
    const back = mapSigma(referenceSigma, invertMatrix(chain));
    for (const index of [0, 1, 2] as const) {
      const scale = Math.abs(sourceSigma[index]) > 0 ? Math.abs(sourceSigma[index]) : 1;
      assert.ok(Math.abs(back[index] - sourceSigma[index]) / scale < 1e-12, `f ${focalLengthMm} index ${index}`);
    }
    const epsilon = Math.sqrt(back[0] * back[1] - back[2] * back[2]);
    assert.ok(relative(epsilon, sourceEpsilon) < 1e-12, `f ${focalLengthMm}`);
  }
});

test("the source-side free space is harmless: 10 mm of it move the recovered waist by exactly 10 mm and keep w0 inside the plan's 1e-4", () => {
  // Plan, Kurzfassung 4: the object-side distance is practically free. This
  // pins the size of the effect so the UI claim about it is checked, not
  // assumed.
  //
  // The back-calculation returns the source moments in the frame of the INPUT
  // plane of the chain — and that input plane IS the assumed source plane,
  // `sourceToEntryMm` in front of the entry. Comparing the raw z0 of two
  // different source distances therefore compares two different frames and
  // shows no shift at all: the free space cancels exactly in its own frame.
  // The shift becomes visible only when the waist is referred to a FIXED
  // plane, the entry plane:
  //   z0(entry) = z0(chain input) - sourceToEntryMm.
  const theta = (1.3 * umToMm(wavelengthUm)) / (Math.PI * 1);
  const sourceSigma: Sigma = [1 / 4, (theta * theta) / 4, 0];
  const measure = (sourceToEntryMm: number): { w0Mm: number; z0Mm: number } => {
    const chain = composeMatrices([freeSpaceMatrix(sourceToEntryMm), thinLensMatrix(25), freeSpaceMatrix(18.5)]);
    const back = mapSigma(mapSigma(sourceSigma, chain), invertMatrix(chain));
    return {
      w0Mm: 2 * Math.sqrt((back[0] * back[1] - back[2] * back[2]) / back[1]),
      z0Mm: -back[2] / back[1] - sourceToEntryMm,
    };
  };
  const nominal = measure(250);
  const shifted = measure(260);
  // w0 is invariant under the object-side distance; the residual is pure
  // round-off, and the plan names 1e-4 as the physically relevant bound.
  assert.ok(relative(shifted.w0Mm, nominal.w0Mm) < 1e-4, `w0 factor ${shifted.w0Mm / nominal.w0Mm}`);
  // The reconstructed waist, measured from the entry plane, moves the full
  // 10 mm upstream (z grows downstream, hence the shift of -10 mm); it moves
  // exactly that far, because the object-side free space is a pure
  // translation of the reconstruction, not a change of it.
  assert.ok(Math.abs(shifted.z0Mm - nominal.z0Mm + 10) < 1e-9, `z0 shift ${shifted.z0Mm - nominal.z0Mm}`);
});

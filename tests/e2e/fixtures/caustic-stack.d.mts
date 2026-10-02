// Type declarations for caustic-stack.mjs (used by the coupling-gate measurement).

export const CAUSTIC_STACK_WIDTH: 256;
export const CAUSTIC_STACK_HEIGHT: 256;

export const CAUSTIC_C1_SYNTHESIS: Readonly<{
  repeats: 6;
  pedestalCounts: 100;
  noiseSigmaCounts: 4;
}>;

export function toUint16Count(value: number): number;

export function gaussianCounts(
  x: number,
  y: number,
  cx: number,
  cy: number,
  sigmaX: number,
  sigmaY: number,
  amplitude: number,
  background: number,
): number;

export function correlatedGaussianCounts(
  x: number,
  y: number,
  cx: number,
  cy: number,
  s: number,
  rho: number,
  amplitude: number,
  background: number,
  exp?: (value: number) => number,
): number;

export function mulberry32(seed: number): () => number;

export function irwinHallNormal(uniform: () => number): () => number;

export interface CausticStackPage {
  zIndex: number;
  t: number;
  pixelAt: (x: number, y: number) => number;
}

export interface CausticStack {
  width: number;
  height: number;
  /** Ascending z of the twelve planes, in millimetres. */
  zMm: number[];
  repeats: number;
  /** Pages in writing order: z-major, repeat-minor. */
  pages: CausticStackPage[];
}

export function synthesizeCausticStack(options?: {
  repeats?: number;
  pedestalCounts?: number;
  noiseSigmaCounts?: number;
  noiseSeed?: number;
  width?: number;
  height?: number;
  /** Correlation of the beam profile (power controls of the coupling gate); 0 keeps the round beam. */
  rho?: number;
  exp?: (value: number) => number;
}): CausticStack;

export function pageToUint16(page: CausticStackPage, width?: number, height?: number): Uint16Array;

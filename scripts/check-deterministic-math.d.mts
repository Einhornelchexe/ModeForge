// Type declarations for the Stage 5d determinism gate (check-deterministic-math.mjs).

export type DeterminismHitKind =
  | "native-call"
  | "computed-access"
  | "destructure"
  | "alias"
  | "power-operator"
  | "global-math-access"
  | "forbidden-construct"
  | "unresolved-import"
  | "unregistered-dependency"
  | "unknown-entry-symbol";

export interface DeterminismHit {
  file: string;
  line: number;
  column: number;
  kind: DeterminismHitKind;
  symbolPath: string;
  snippet: string;
}

export interface ClosureEntryPoint {
  file: string;
  symbols: readonly string[];
  owner?: string;
  boundary?: string;
}

export interface ClosureException {
  symbol: string;
  file: string;
  functionName?: string;
  reason: string;
  verifiedCallPath: string;
  astFingerprint: string;
}

export interface ClosureManifest {
  version: string;
  schema?: string;
  description?: string;
  entryPoints: readonly ClosureEntryPoint[];
  owners?: Record<string, { owner: string; boundary: string }>;
  allowedPackages?: readonly string[];
  allowedBuiltinModules?: readonly string[];
  allowedMathHelpers?: readonly string[];
  constants?: Record<string, string>;
  exceptions?: readonly ClosureException[];
}

export interface GateOptions {
  manifestPath?: string;
  manifest?: ClosureManifest;
  repoRoot?: string;
  rootFiles?: string[];
  compilerOptions?: unknown;
  program?: unknown;
}

export interface GateResult {
  hits: DeterminismHit[];
  packageSqrtCount: number;
  packageFilesCount: number;
  generatorSqrtCount: number;
  totalSqrtCount: number;
  totalHits: number;
  filesWithHitsCount: number;
  visitedFilesCount: number;
  durationMs: number;
  report: string;
}

export const BOUND_PATHS: readonly string[];

export function scanSource(text: string, file: string): DeterminismHit[];

export function checkDeterministicMath(options?: GateOptions): GateResult;

export function buildClosureReport(result: GateResult, manifest: ClosureManifest): string;

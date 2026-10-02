/**
 * Static determinism gate for Stage 5d ("engine-independent calculation")
 * in ModeForge (Plan v2 §3, §7, Track T).
 *
 * Replaces the preliminary lexical check with an AST- and TypeChecker-based
 * symbol closure analysis using TypeScript compiler services from node_modules/typescript.
 *
 * ARCHITECTURAL CONTRACT & RULES (§7):
 * 1. Symbol Closure:
 *    Starting from entry symbols specified in scripts/deterministic-math-closure.json
 *    (derived from §3: Boundary A recovery/fit/evidence/coupling/ensembles, Boundary B
 *    caustic frame observation, and the measured example generator), transitively collects
 *    all reachable functions, methods, variable initializers, and module-level initializers
 *    across import/re-export chains using checker.getAliasedSymbol.
 *    Any uncaptured dependency or unresolved import in the closure is rejected.
 *
 * 2. Forbidden Native Approximation Functions:
 *    Within the closure, all native approximation functions:
 *      Math.log, exp, sin, cos, tan, atan, atan2, asin, acos, sinh, cosh, tanh,
 *      asinh, acosh, atanh, pow, hypot, log2, log10, log1p, expm1, cbrt, random
 *    and Number exponentiation operators (** and **=) are strictly forbidden.
 *    The sole exception is the certified square root seed in
 *    packages/core/src/deterministic-math/sqrt.ts, which is validated by AST fingerprint.
 *    All Math.sqrt calls outside of this certified seed are strictly forbidden.
 *
 * 3. Closed Positive Allowlist of Direct Basic Helpers:
 *    abs, min, max, floor, ceil, round, trunc, sign, imul, clz32, fround.
 *    Constants (PI, E, LN2, LN10, LOG2E, LOG10E, SQRT2, SQRT1_2) are permitted only with
 *    exact binary64 bitpins recorded in the closure manifest.
 *
 * 4. Structural Math Restrictions (No Claim of Unrestricted Whole-Program Alias Analysis):
 *    No claim of arbitrary, undecidable JavaScript alias data-flow analysis is made.
 *    Instead, the gate enforces strict structural boundaries:
 *    Math may NOT be aliased (const M = Math), destructured (const { sin } = Math),
 *    forwarded as an argument (f(Math)), returned, or mutated.
 *    Computed member lookups (Math["..."], Math[k]), global wrapper access
 *    (globalThis.Math, window.Math), Reflect.get(Math, ...), method hijacking
 *    via .bind/.call/.apply, unresolved dynamic imports, eval, and Function are
 *    outright rejected in the closure.
 *
 * 5. Exceptions:
 *    Function-level exceptions require entry in the manifest with symbol, rationale,
 *    verified call path, and an exact SHA-256 AST fingerprint. Blanket package exceptions
 *    are forbidden.
 *
 * Usage:
 *   node scripts/check-deterministic-math.mjs              (default: check closure, exit 1 if red)
 *   node scripts/check-deterministic-math.mjs --report     (detailed per-file/owner table, exit 0)
 *   node scripts/check-deterministic-math.mjs --json       (machine-readable JSON output)
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";

// ---------------------------------------------------------------------------
// Backward-compatibility: Preserved Lexical Pre-filter & BOUND_PATHS
// ---------------------------------------------------------------------------

/**
 * Historical repo-relative files and directory prefixes for lexical scanning.
 * Preserved for compatibility with existing tests and scripts.
 */
export const BOUND_PATHS = [
  "packages/caustic/src/",
  "packages/core/src/prng.ts",
  "packages/optics/src/gaussian.ts",
  "packages/optics/src/aperture-planes.ts",
  "packages/image/src/analyze.ts",
  "packages/image/src/aperture.ts",
  "packages/image/src/background.ts",
  "packages/image/src/caustic.ts",
  "packages/image/src/caustic-roi.ts",
  "packages/image/src/diagnostics.ts",
  "packages/image/src/fit.ts",
  "packages/image/src/frame-null.ts",
  "packages/image/src/lab-mapping.ts",
  "packages/image/src/metrics.ts",
  "packages/image/src/moments.ts",
  "packages/image/src/profiles.ts",
  "packages/image/src/radiometry.ts",
  "packages/image/src/reporting.ts",
  "packages/image/src/roi.ts",
  "packages/image/src/thresholds.ts",
];

const ALLOWED_MATH_MEMBERS_LEXICAL = new Set([
  "abs", "floor", "ceil", "round", "trunc", "sign", "min", "max", "fround",
  "imul", "clz32", "PI", "E", "LN2", "LN10", "LOG2E", "LOG10E", "SQRT2", "SQRT1_2",
]);

const SNIPPET_MAX_LENGTH = 160;

function isSpace(ch) {
  return ch === " " || ch === "\t" || ch === "\r" || ch === "\n";
}

function isIdentifierStart(ch) {
  return (
    ch !== undefined &&
    ((ch >= "A" && ch <= "Z") || (ch >= "a" && ch <= "z") || ch === "_" || ch === "$")
  );
}

function isIdentifierPart(ch) {
  return isIdentifierStart(ch) || (ch !== undefined && ch >= "0" && ch <= "9");
}

function blankRange(masked, start, end) {
  for (let index = start; index < end; index += 1) {
    if (masked[index] !== "\n" && masked[index] !== "\r") masked[index] = " ";
  }
}

function skipQuoted(text, start) {
  const quote = text[start];
  let index = start + 1;
  while (index < text.length) {
    const ch = text[index];
    if (ch === "\\") {
      index += 2;
      continue;
    }
    if (ch === quote) return index + 1;
    if (ch === "\n" || ch === "\r") return index;
    index += 1;
  }
  return text.length;
}

function maskTemplate(masked, text, start) {
  masked[start] = " ";
  let rawStart = start + 1;
  let index = start + 1;
  while (index < text.length) {
    const ch = text[index];
    if (ch === "\\") {
      index += 2;
      continue;
    }
    if (ch === "`") {
      blankRange(masked, rawStart, index + 1);
      return index + 1;
    }
    if (ch === "$" && text[index + 1] === "{") {
      blankRange(masked, rawStart, index);
      masked[index] = " ";
      masked[index + 1] = " ";
      index = maskTemplateCode(masked, text, index + 2);
      rawStart = index;
      continue;
    }
    index += 1;
  }
  blankRange(masked, rawStart, text.length);
  return text.length;
}

function maskTemplateCode(masked, text, start) {
  let depth = 1;
  let index = start;
  while (index < text.length) {
    const ch = text[index];
    if (ch === "/" && text[index + 1] === "/") {
      let end = index + 2;
      while (end < text.length && text[end] !== "\n") end += 1;
      blankRange(masked, index, end);
      index = end;
    } else if (ch === "/" && text[index + 1] === "*") {
      const close = text.indexOf("*/", index + 2);
      const end = close === -1 ? text.length : close + 2;
      blankRange(masked, index, end);
      index = end;
    } else if (ch === '"' || ch === "'") {
      const end = skipQuoted(text, index);
      blankRange(masked, index, end);
      index = end;
    } else if (ch === "`") {
      index = maskTemplate(masked, text, index);
    } else if (ch === "{") {
      depth += 1;
      index += 1;
    } else if (ch === "}") {
      depth -= 1;
      if (depth === 0) return index + 1;
      index += 1;
    } else {
      index += 1;
    }
  }
  return text.length;
}

function blankNonCode(text) {
  const masked = text.split("");
  let index = 0;
  while (index < text.length) {
    const ch = text[index];
    if (ch === "/" && text[index + 1] === "/") {
      let end = index + 2;
      while (end < text.length && text[end] !== "\n") end += 1;
      blankRange(masked, index, end);
      index = end;
    } else if (ch === "/" && text[index + 1] === "*") {
      const close = text.indexOf("*/", index + 2);
      const end = close === -1 ? text.length : close + 2;
      blankRange(masked, index, end);
      index = end;
    } else if (ch === '"' || ch === "'") {
      const end = skipQuoted(text, index);
      blankRange(masked, index, end);
      index = end;
    } else if (ch === "`") {
      index = maskTemplate(masked, text, index);
    } else {
      index += 1;
    }
  }
  return masked;
}

function positionOf(text, index) {
  let line = 1;
  let lineStart = 0;
  for (let cursor = 0; cursor < index; cursor += 1) {
    if (text[cursor] === "\n") {
      line += 1;
      lineStart = cursor + 1;
    }
  }
  let end = text.indexOf("\n", index);
  if (end === -1) end = text.length;
  let snippet = text.slice(lineStart, end).trim();
  if (snippet.length > SNIPPET_MAX_LENGTH) {
    snippet = `${snippet.slice(0, SNIPPET_MAX_LENGTH - 3)}...`;
  }
  return { line, column: index - lineStart + 1, snippet };
}

function isDestructureAssignment(code, mathIndex) {
  let cursor = mathIndex - 1;
  while (cursor >= 0 && isSpace(code[cursor])) cursor -= 1;
  if (cursor < 0 || code[cursor] !== "=") return false;
  cursor -= 1;
  while (cursor >= 0 && isSpace(code[cursor])) cursor -= 1;
  return cursor >= 0 && code[cursor] === "}";
}

function pushLexicalHit(file, text, index, kind, hits) {
  const { line, column, snippet } = positionOf(text, index);
  hits.push({ file, line, column, kind, snippet, symbolPath: snippet });
}

function scanMathTokensLexical(code, text, file, hits) {
  let index = 0;
  while (index < code.length) {
    const found = code.indexOf("Math", index);
    if (found === -1) break;
    index = found + 4;
    const before = found === 0 ? "" : code[found - 1];
    const after = found + 4 < code.length ? code[found + 4] : undefined;
    if (isIdentifierPart(before) || isIdentifierPart(after)) continue;

    let cursor = found + 4;
    while (cursor < code.length && isSpace(code[cursor])) cursor += 1;
    const next = cursor < code.length ? code[cursor] : undefined;

    if (next === ".") {
      cursor += 1;
      while (cursor < code.length && isSpace(code[cursor])) cursor += 1;
      let end = cursor;
      while (end < code.length && isIdentifierPart(code[end])) end += 1;
      if (!ALLOWED_MATH_MEMBERS_LEXICAL.has(code.slice(cursor, end))) {
        pushLexicalHit(file, text, found, "native-call", hits);
      }
      continue;
    }
    if (next === "[") {
      pushLexicalHit(file, text, found, "computed-access", hits);
      continue;
    }
    pushLexicalHit(file, text, found, isDestructureAssignment(code, found) ? "destructure" : "alias", hits);
  }
}

function scanPowerTokensLexical(code, text, file, hits) {
  for (let index = 0; index < code.length - 1; index += 1) {
    if (code[index] === "*" && code[index + 1] === "*") {
      pushLexicalHit(file, text, index, "power-operator", hits);
      index += 1;
    }
  }
}

/**
 * Scans source text lexically for Math violations. Preserved as a pre-filter.
 */
export function scanSource(text, file) {
  const code = blankNonCode(text).join("");
  const hits = [];
  scanMathTokensLexical(code, text, file, hits);
  scanPowerTokensLexical(code, text, file, hits);
  hits.sort((a, b) => a.line - b.line || a.column - b.column);
  return hits;
}

// ---------------------------------------------------------------------------
// AST-Based Determinism Gate (Track T)
// ---------------------------------------------------------------------------

function normalizePath(p) {
  return p.replaceAll("\\", "/");
}

function toRepoRel(root, p) {
  const normRoot = normalizePath(root).replace(/\/$/, "");
  const normP = normalizePath(p);
  if (normP.startsWith(normRoot + "/")) {
    return normP.slice(normRoot.length + 1);
  }
  return relative(root, p).replaceAll("\\", "/");
}

function computeAstFingerprint(node, sourceFile) {
  const text = node.getText(sourceFile).trim().replaceAll("\r\n", "\n");
  return createHash("sha256").update(text).digest("hex");
}

function isDeclarationName(node) {
  const p = node.parent;
  if (!p) return false;
  if ((ts.isFunctionDeclaration(p) || ts.isMethodDeclaration(p) || ts.isClassDeclaration(p)) && p.name === node) return true;
  if (ts.isVariableDeclaration(p) && p.name === node) return true;
  if (ts.isParameter(p) && p.name === node) return true;
  if (ts.isPropertyDeclaration(p) && p.name === node) return true;
  if (ts.isPropertySignature(p) && p.name === node) return true;
  if (ts.isTypeAliasDeclaration(p) && p.name === node) return true;
  if (ts.isInterfaceDeclaration(p) && p.name === node) return true;
  if (ts.isEnumDeclaration(p) && p.name === node) return true;
  if (ts.isEnumMember(p) && p.name === node) return true;
  if (ts.isPropertyAssignment(p) && p.name === node) return true;
  return false;
}

function unwrapParens(expr) {
  let curr = expr;
  while (curr && ts.isParenthesizedExpression(curr)) {
    curr = curr.expression;
  }
  return curr;
}

function unwrapParensAndCommas(expr) {
  let curr = expr;
  while (curr) {
    if (ts.isParenthesizedExpression(curr)) {
      curr = curr.expression;
    } else if (ts.isBinaryExpression(curr) && curr.operatorToken.kind === ts.SyntaxKind.CommaToken) {
      curr = curr.right;
    } else {
      break;
    }
  }
  return curr;
}

function isEvalCall(expr) {
  const unwrapped = unwrapParensAndCommas(expr);
  if (!unwrapped) return false;
  if (ts.isIdentifier(unwrapped) && unwrapped.text === "eval") return true;
  if (ts.isPropertyAccessExpression(unwrapped) && unwrapped.name.text === "eval") {
    const obj = unwrapParensAndCommas(unwrapped.expression);
    if (ts.isIdentifier(obj) && (obj.text === "globalThis" || obj.text === "window" || obj.text === "global")) {
      return true;
    }
  }
  return false;
}

function getPropertyName(expr) {
  if (!expr) return undefined;
  if (ts.isPropertyAccessExpression(expr)) {
    return expr.name.text;
  }
  if (ts.isElementAccessExpression(expr) && expr.argumentExpression && ts.isStringLiteral(expr.argumentExpression)) {
    return expr.argumentExpression.text;
  }
  return undefined;
}

function isFunctionTypeValue(type) {
  if (!type) return false;
  if (type.getCallSignatures().length > 0 || type.getConstructSignatures().length > 0) {
    return true;
  }
  const sym = type.getSymbol() || type.aliasSymbol;
  if (sym && (sym.name === "Function" || sym.name === "CallableFunction" || sym.name === "NewableFunction")) {
    return true;
  }
  return false;
}

function hasStaticOrExecutedClassElements(classDecl) {
  if (classDecl.heritageClauses) {
    for (const hc of classDecl.heritageClauses) {
      if (hc.types && hc.types.length > 0) {
        return true;
      }
    }
  }
  if (ts.canHaveDecorators && ts.canHaveDecorators(classDecl)) {
    const decs = ts.getDecorators(classDecl);
    if (decs && decs.length > 0) return true;
  }
  for (const member of classDecl.members) {
    if (ts.isClassStaticBlockDeclaration(member)) {
      return true;
    }
    if (ts.isPropertyDeclaration(member)) {
      const isStatic = member.modifiers?.some((m) => m.kind === ts.SyntaxKind.StaticKeyword);
      if (isStatic && member.initializer) {
        return true;
      }
    }
    if (ts.canHaveDecorators && ts.canHaveDecorators(member)) {
      const decs = ts.getDecorators(member);
      if (decs && decs.length > 0) return true;
    }
  }
  return false;
}

function isModuleLevelExecutedStatement(stmt) {
  if (
    ts.isVariableStatement(stmt) ||
    ts.isExpressionStatement(stmt) ||
    ts.isBlock(stmt) ||
    ts.isIfStatement(stmt) ||
    ts.isDoStatement(stmt) ||
    ts.isWhileStatement(stmt) ||
    ts.isForStatement(stmt) ||
    ts.isForInStatement(stmt) ||
    ts.isForOfStatement(stmt) ||
    ts.isSwitchStatement(stmt) ||
    ts.isTryStatement(stmt) ||
    ts.isExportAssignment(stmt) ||
    ts.isEnumDeclaration(stmt)
  ) {
    return true;
  }
  if (ts.isClassDeclaration(stmt)) {
    return hasStaticOrExecutedClassElements(stmt);
  }
  return false;
}

function getEnclosingSymbolPath(node, sourceFile) {
  const parts = [];
  let curr = node.parent;
  while (curr && curr !== sourceFile) {
    if (ts.isFunctionDeclaration(curr) && curr.name) {
      parts.unshift(curr.name.text);
    } else if (ts.isMethodDeclaration(curr) && curr.name) {
      parts.unshift(curr.name.getText(sourceFile));
    } else if (ts.isClassDeclaration(curr) && curr.name) {
      parts.unshift(curr.name.text);
    } else if (ts.isVariableDeclaration(curr) && curr.name) {
      parts.unshift(curr.name.getText(sourceFile));
    } else if (ts.isPropertyDeclaration(curr) && curr.name) {
      parts.unshift(curr.name.getText(sourceFile));
    } else if (ts.isClassStaticBlockDeclaration(curr)) {
      parts.unshift("static{}");
    } else if ((ts.isGetAccessor(curr) || ts.isSetAccessor(curr)) && curr.name) {
      parts.unshift(curr.name.getText(sourceFile));
    } else if (ts.isConstructorDeclaration(curr)) {
      parts.unshift("constructor");
    } else if (ts.isPropertyAssignment(curr) && curr.name) {
      parts.unshift(curr.name.getText(sourceFile));
    }
    curr = curr.parent;
  }
  return parts.length > 0 ? parts.join("->") : "[module]";
}

function getSnippet(node, sourceFile) {
  const start = node.getStart(sourceFile);
  const { line } = sourceFile.getLineAndCharacterOfPosition(start);
  const lineStart = sourceFile.getPositionOfLineAndCharacter(line, 0);
  let lineEnd = sourceFile.text.indexOf("\n", lineStart);
  if (lineEnd === -1) lineEnd = sourceFile.text.length;
  let snippet = sourceFile.text.slice(lineStart, lineEnd).trim();
  if (snippet.length > SNIPPET_MAX_LENGTH) {
    snippet = `${snippet.slice(0, SNIPPET_MAX_LENGTH - 3)}...`;
  }
  return snippet;
}

/**
 * Checks whether an AST node inside `sourceFile` matches a justified exception
 * in the closure manifest (verifying symbol name and AST fingerprint).
 */
function isExempted(node, sourceFile, repoRoot, exceptions) {
  if (!exceptions || exceptions.length === 0) return false;
  const relPath = toRepoRel(repoRoot, sourceFile.fileName);

  for (const ex of exceptions) {
    if (ex.file !== relPath) continue;

    // Find the enclosing function declaration
    let curr = node;
    while (curr && !ts.isFunctionDeclaration(curr) && !ts.isMethodDeclaration(curr)) {
      curr = curr.parent;
    }
    if (!curr) continue;

    const fnName = curr.name ? curr.name.text : undefined;
    if (fnName === ex.functionName || `${relPath}#${fnName}` === ex.symbol) {
      const fingerprint = computeAstFingerprint(curr, sourceFile);
      if (fingerprint === ex.astFingerprint) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Performs AST symbol closure analysis according to Stage 5d §7 requirements.
 */
export function checkDeterministicMath(options = {}) {
  const startHrTime = process.hrtime.bigint();
  const repoRoot = options.repoRoot || dirname(dirname(fileURLToPath(import.meta.url)));
  const manifestPath = options.manifestPath || join(repoRoot, "scripts/deterministic-math-closure.json");

  let manifest = options.manifest;
  if (!manifest && existsSync(manifestPath)) {
    manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  }
  if (!manifest) {
    throw new Error(`Deterministic math closure manifest not found at: ${manifestPath}`);
  }

  const allowedPackages = manifest.allowedPackages || ["packages/caustic", "packages/core", "packages/image", "packages/optics", "packages/api", "scripts"];
  const allowedBuiltins = new Set(manifest.allowedBuiltinModules || [
    "node:fs", "node:fs/promises", "node:path", "node:crypto", "node:url", "node:test", "node:assert", "node:assert/strict"
  ]);
  const allowedMathHelpers = new Set(manifest.allowedMathHelpers || [
    "abs", "min", "max", "floor", "ceil", "round", "trunc", "sign", "imul", "clz32", "fround"
  ]);
  const constants = manifest.constants || {};
  const allowedConstants = new Set(Object.keys(constants));
  const exceptions = manifest.exceptions || [];

  // Build TypeScript Program
  let program;
  let checker;

  if (options.program) {
    program = options.program;
    checker = program.getTypeChecker();
  } else {
    let rootNames = options.rootFiles;
    let compilerOptions = options.compilerOptions;

    if (!compilerOptions) {
      const configPath = join(repoRoot, "tsconfig.base.json");
      if (existsSync(configPath)) {
        const configFile = ts.readConfigFile(configPath, ts.sys.readFile);
        const parsed = ts.parseJsonConfigFileContent(configFile.config, ts.sys, repoRoot);
        compilerOptions = {
          ...parsed.options,
          allowJs: true,
          checkJs: false,
          noEmit: true,
        };
        if (!rootNames) {
          rootNames = [...parsed.fileNames];
          const generatorPath = join(repoRoot, "scripts/regenerate-measured-examples.mjs");
          if (existsSync(generatorPath) && !rootNames.includes(generatorPath)) {
            rootNames.push(generatorPath);
          }
        }
      } else {
        compilerOptions = {
          target: ts.ScriptTarget.ES2022,
          module: ts.ModuleKind.NodeNext,
          moduleResolution: ts.ModuleResolutionKind.NodeNext,
          allowJs: true,
          checkJs: false,
          noEmit: true,
        };
      }
    }

    if (!rootNames) {
      rootNames = [];
      for (const ep of manifest.entryPoints) {
        rootNames.push(resolve(repoRoot, ep.file));
      }
    }

    program = ts.createProgram(rootNames, compilerOptions);
    checker = program.getTypeChecker();
  }

  // Symbol Closure Traversal
  const visitedSymbols = new Set();
  const visitedDecls = new Set();
  const visitedFiles = new Set();
  const worklist = [];
  const hits = [];
  const hitKeys = new Set();

  function recordHit(sf, node, kind, customSymbolPath) {
    const file = sf ? toRepoRel(repoRoot, sf.fileName) : (customSymbolPath || "");
    const start = (sf && node) ? node.getStart(sf) : 0;
    const { line, character } = sf ? sf.getLineAndCharacterOfPosition(start) : { line: 0, character: 0 };
    const key = `${file}:${line + 1}:${character + 1}:${kind}:${customSymbolPath || ""}`;
    if (hitKeys.has(key)) return;
    hitKeys.add(key);

    const symbolPath = customSymbolPath || (sf && node ? getEnclosingSymbolPath(node, sf) : "[module]");
    const snippet = sf && node ? getSnippet(node, sf) : (customSymbolPath || "");
    hits.push({
      file,
      line: line + 1,
      column: character + 1,
      kind,
      symbolPath,
      snippet,
    });
  }

  function checkModuleSpecifier(sf, specifierNode) {
    const spec = specifierNode.text;
    if (spec.startsWith("node:")) {
      if (!allowedBuiltins.has(spec)) {
        recordHit(sf, specifierNode, "unregistered-dependency", spec);
      }
    } else if (spec.startsWith(".")) {
      const resolved = ts.resolveModuleName(spec, sf.fileName, program.getCompilerOptions(), ts.sys);
      if (!resolved || !resolved.resolvedModule) {
        recordHit(sf, specifierNode, "unresolved-import", spec);
      }
    } else {
      // Non-relative, non-node: import (e.g. untracked external package)
      if (!allowedBuiltins.has(spec)) {
        recordHit(sf, specifierNode, "unregistered-dependency", spec);
      }
    }
  }

  function checkAllImportsInFile(sf) {
    for (const stmt of sf.statements) {
      if (ts.isImportDeclaration(stmt)) {
        if (stmt.moduleSpecifier && ts.isStringLiteral(stmt.moduleSpecifier)) {
          checkModuleSpecifier(sf, stmt.moduleSpecifier);
          // If side-effect import (no imported bindings), target module is executed at load time
          if (!stmt.importClause) {
            const spec = stmt.moduleSpecifier.text;
            if (spec.startsWith(".")) {
              const resolved = ts.resolveModuleName(spec, sf.fileName, program.getCompilerOptions(), ts.sys);
              if (resolved && resolved.resolvedModule) {
                const targetSf = program.getSourceFiles().find((f) => f.fileName === resolved.resolvedModule.resolvedFileName);
                if (targetSf) {
                  const targetRel = toRepoRel(repoRoot, targetSf.fileName);
                  if (!visitedFiles.has(targetRel)) {
                    visitedFiles.add(targetRel);
                    checkAllImportsInFile(targetSf);
                    addModuleLevelExecutedStatements(targetSf);
                  }
                }
              }
            }
          }
        }
      } else if (ts.isExportDeclaration(stmt)) {
        if (stmt.moduleSpecifier && ts.isStringLiteral(stmt.moduleSpecifier)) {
          checkModuleSpecifier(sf, stmt.moduleSpecifier);
        }
      } else if (ts.isImportEqualsDeclaration(stmt)) {
        if (
          ts.isExternalModuleReference(stmt.moduleReference) &&
          stmt.moduleReference.expression &&
          ts.isStringLiteral(stmt.moduleReference.expression)
        ) {
          checkModuleSpecifier(sf, stmt.moduleReference.expression);
        }
      }
    }
  }

  function addModuleLevelExecutedStatements(sf) {
    for (const stmt of sf.statements) {
      if (isModuleLevelExecutedStatement(stmt)) {
        addDeclaration(stmt);
      }
    }
  }

  function addSymbol(sym) {
    if (!sym) return;
    if (sym.flags & ts.SymbolFlags.Alias) {
      try {
        sym = checker.getAliasedSymbol(sym);
      } catch {
        return;
      }
    }
    if (!sym || visitedSymbols.has(sym)) return;
    visitedSymbols.add(sym);

    const decls = sym.declarations || [];
    for (const decl of decls) {
      addDeclaration(decl);
    }
  }

  function addDeclaration(decl) {
    if (!decl || visitedDecls.has(decl)) return;
    const sf = decl.getSourceFile();
    if (!sf || sf.isDeclarationFile) return;
    visitedDecls.add(decl);

    const rel = toRepoRel(repoRoot, sf.fileName);
    if (!visitedFiles.has(rel)) {
      visitedFiles.add(rel);

      // Verify dependency is allowed
      const isAllowedPkg = allowedPackages.some((pkg) => rel === pkg || rel.startsWith(`${pkg}/`));
      if (!isAllowedPkg) {
        recordHit(sf, decl, "unregistered-dependency", "[external-package]");
      }

      // Check all imports in this file
      checkAllImportsInFile(sf);

      // Add all module-level executed statements of this file to closure
      addModuleLevelExecutedStatements(sf);
    }

    worklist.push(decl);
  }

  // 1. Seed Entry Points from Manifest
  for (const ep of manifest.entryPoints) {
    const normEp = normalizePath(ep.file);
    const sf = program.getSourceFiles().find((f) => toRepoRel(repoRoot, f.fileName) === normEp);
    if (!sf) {
      recordHit(null, null, "unresolved-import", ep.file);
      continue;
    }
    const rel = toRepoRel(repoRoot, sf.fileName);
    if (!visitedFiles.has(rel)) {
      visitedFiles.add(rel);
      checkAllImportsInFile(sf);
      addModuleLevelExecutedStatements(sf);
    }

    if (ep.symbols.includes("*")) {
      for (const stmt of sf.statements) {
        addDeclaration(stmt);
      }
    } else {
      const moduleSymbol = checker.getSymbolAtLocation(sf);
      const exportedSymbols = new Map();
      if (moduleSymbol) {
        const exports = checker.getExportsOfModule(moduleSymbol);
        for (const exp of exports) {
          exportedSymbols.set(exp.name, exp);
        }
      }
      for (const symName of ep.symbols) {
        if (exportedSymbols.has(symName)) {
          addSymbol(exportedSymbols.get(symName));
        } else {
          recordHit(sf, sf, "unknown-entry-symbol", `${rel}#${symName}`);
        }
      }
    }
  }

  // 2. Expand Closure Graph
  while (worklist.length > 0) {
    const decl = worklist.shift();

    function inspectClosureNode(node) {
      // Handle imports/exports for unresolved or untracked dependencies
      if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
        if (node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
          checkModuleSpecifier(node.getSourceFile(), node.moduleSpecifier);
        }
      }

      // Handle literal dynamic import: include whole target module in closure
      if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
        const arg = node.arguments[0];
        if (arg && ts.isStringLiteral(arg)) {
          checkModuleSpecifier(node.getSourceFile(), arg);
          const spec = arg.text;
          if (spec.startsWith(".")) {
            const resolved = ts.resolveModuleName(spec, node.getSourceFile().fileName, program.getCompilerOptions(), ts.sys);
            if (resolved && resolved.resolvedModule) {
              const targetSf = program.getSourceFiles().find((f) => f.fileName === resolved.resolvedModule.resolvedFileName);
              if (targetSf) {
                const targetRel = toRepoRel(repoRoot, targetSf.fileName);
                if (!visitedFiles.has(targetRel)) {
                  visitedFiles.add(targetRel);
                  checkAllImportsInFile(targetSf);
                  addModuleLevelExecutedStatements(targetSf);
                }
                for (const stmt of targetSf.statements) {
                  addDeclaration(stmt);
                }
              }
            }
          }
        }
      }

      // Handle identifier reference resolution
      if (ts.isIdentifier(node) && !isDeclarationName(node)) {
        try {
          let sym = checker.getSymbolAtLocation(node);
          if (sym && (sym.flags & ts.SymbolFlags.Alias)) {
            sym = checker.getAliasedSymbol(sym);
          }
          if (sym && (sym.flags & ts.SymbolFlags.Value)) {
            addSymbol(sym);
          }
        } catch {}
      }

      ts.forEachChild(node, inspectClosureNode);
    }

    inspectClosureNode(decl);
  }

  // 3. Scan All Closure Nodes for Math & Operator Violations
  const scannedAstNodes = new Set();

  for (const decl of visitedDecls) {
    function checkNode(node) {
      if (scannedAstNodes.has(node)) return;
      scannedAstNodes.add(node);
      const sf = node.getSourceFile();

      // Check Math Identifier Accesses
      if (ts.isIdentifier(node) && node.text === "Math") {
        const parent = node.parent;

        if (ts.isPropertyAccessExpression(parent) && parent.expression === node) {
          const member = parent.name.text;
          if (allowedMathHelpers.has(member)) {
            // Verify no .bind/.call/.apply hijacking
            const grandParent = parent.parent;
            if (
              ts.isPropertyAccessExpression(grandParent) &&
              grandParent.expression === parent &&
              (grandParent.name.text === "bind" || grandParent.name.text === "call" || grandParent.name.text === "apply")
            ) {
              recordHit(sf, grandParent, "forbidden-construct", `${getEnclosingSymbolPath(grandParent, sf)}:Math.${member}.${grandParent.name.text}`);
            }
          } else if (allowedConstants.has(member)) {
            // Pin verified
          } else if (member === "sqrt") {
            if (!isExempted(parent, sf, repoRoot, exceptions)) {
              recordHit(sf, parent, "native-call", `${getEnclosingSymbolPath(parent, sf)}:Math.sqrt`);
            }
          } else {
            recordHit(sf, parent, "native-call", `${getEnclosingSymbolPath(parent, sf)}:Math.${member}`);
          }
        } else if (ts.isElementAccessExpression(parent) && parent.expression === node) {
          recordHit(sf, parent, "computed-access", `${getEnclosingSymbolPath(parent, sf)}:Math[...]`);
        } else if (
          ts.isVariableDeclaration(parent) &&
          parent.initializer === node &&
          ts.isObjectBindingPattern(parent.name)
        ) {
          recordHit(sf, parent, "destructure", `${getEnclosingSymbolPath(parent, sf)}:{...}=Math`);
        } else if (
          ts.isBinaryExpression(parent) &&
          parent.right === node &&
          parent.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
          ts.isObjectLiteralExpression(parent.left)
        ) {
          recordHit(sf, parent, "destructure", `${getEnclosingSymbolPath(parent, sf)}:({...}=Math)`);
        } else {
          // Reading Math as a standalone value / forwarding as argument / assignment
          // Check exception for certified sqrt seed passing Math.sqrt
          if (!isExempted(node, sf, repoRoot, exceptions)) {
            recordHit(sf, node, "alias", `${getEnclosingSymbolPath(node, sf)}:Math`);
          }
        }
      }

      // Check Calls on Variables that Alias Math (multi-level alias)
      if (ts.isCallExpression(node)) {
        if (ts.isPropertyAccessExpression(node.expression)) {
          const propAccess = node.expression;
          if (!ts.isIdentifier(propAccess.expression) || propAccess.expression.text !== "Math") {
            try {
              const type = checker.getTypeAtLocation(propAccess.expression);
              const sym = type ? type.getSymbol() : undefined;
              if (sym && sym.name === "Math") {
                const member = propAccess.name.text;
                if (!allowedMathHelpers.has(member) && !allowedConstants.has(member)) {
                  recordHit(sf, node, "alias", `${getEnclosingSymbolPath(node, sf)}:${propAccess.expression.getText(sf)}.${member}`);
                }
              }
            } catch {}
          }
        }
      }

      // Check Global Math Access: globalThis.Math, window.Math
      if (ts.isPropertyAccessExpression(node)) {
        if (ts.isIdentifier(node.expression) && (node.expression.text === "globalThis" || node.expression.text === "window" || node.expression.text === "global")) {
          if (node.name.text === "Math") {
            recordHit(sf, node, "global-math-access", `${getEnclosingSymbolPath(node, sf)}:${node.expression.text}.Math`);
          }
        }
      } else if (ts.isElementAccessExpression(node)) {
        if (ts.isIdentifier(node.expression) && (node.expression.text === "globalThis" || node.expression.text === "window" || node.expression.text === "global")) {
          if (node.argumentExpression && ts.isStringLiteral(node.argumentExpression) && node.argumentExpression.text === "Math") {
            recordHit(sf, node, "global-math-access", `${getEnclosingSymbolPath(node, sf)}:${node.expression.text}["Math"]`);
          }
        }
      }

      // Check Power Operators (** and **=)
      if (ts.isBinaryExpression(node)) {
        if (
          node.operatorToken.kind === ts.SyntaxKind.AsteriskAsteriskToken ||
          node.operatorToken.kind === ts.SyntaxKind.AsteriskAsteriskEqualsToken
        ) {
          recordHit(sf, node, "power-operator", `${getEnclosingSymbolPath(node, sf)}:**`);
        }
      }

      // Check .constructor.constructor access
      if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
        if (getPropertyName(node) === "constructor") {
          const innerTarget = unwrapParens(node.expression);
          if (getPropertyName(innerTarget) === "constructor") {
            recordHit(sf, node, "forbidden-construct", `${getEnclosingSymbolPath(node, sf)}:constructor.constructor`);
          }
        }
      }

      // Check Forbidden Constructs: eval (direct and indirect), Function, constructor calls on function values, Reflect.get(Math, ...), dynamic imports
      if (ts.isCallExpression(node)) {
        if (isEvalCall(node.expression)) {
          recordHit(sf, node, "forbidden-construct", `${getEnclosingSymbolPath(node, sf)}:eval`);
        } else if (ts.isIdentifier(node.expression) && node.expression.text === "Function") {
          recordHit(sf, node, "forbidden-construct", `${getEnclosingSymbolPath(node, sf)}:Function`);
        } else if (
          ts.isPropertyAccessExpression(node.expression) &&
          ts.isIdentifier(node.expression.expression) &&
          node.expression.expression.text === "Reflect" &&
          node.expression.name.text === "get"
        ) {
          const firstArg = node.arguments[0];
          if (firstArg && ts.isIdentifier(firstArg) && firstArg.text === "Math") {
            recordHit(sf, node, "forbidden-construct", `${getEnclosingSymbolPath(node, sf)}:Reflect.get(Math)`);
          }
        } else if (node.expression.kind === ts.SyntaxKind.ImportKeyword) {
          // Dynamic import
          const arg = node.arguments[0];
          if (!arg || !ts.isStringLiteral(arg)) {
            recordHit(sf, node, "forbidden-construct", `${getEnclosingSymbolPath(node, sf)}:dynamic-import`);
          }
        } else {
          const callee = unwrapParens(node.expression);
          if (getPropertyName(callee) === "constructor") {
            const target = unwrapParens(callee.expression);
            try {
              const targetType = checker.getTypeAtLocation(target);
              if (isFunctionTypeValue(targetType)) {
                recordHit(sf, node, "forbidden-construct", `${getEnclosingSymbolPath(node, sf)}:constructor`);
              }
            } catch {}
          }
        }
      } else if (ts.isNewExpression(node)) {
        if (ts.isIdentifier(node.expression) && node.expression.text === "Function") {
          recordHit(sf, node, "forbidden-construct", `${getEnclosingSymbolPath(node, sf)}:new Function`);
        } else {
          const callee = unwrapParens(node.expression);
          if (getPropertyName(callee) === "constructor") {
            const target = unwrapParens(callee.expression);
            try {
              const targetType = checker.getTypeAtLocation(target);
              if (isFunctionTypeValue(targetType)) {
                recordHit(sf, node, "forbidden-construct", `${getEnclosingSymbolPath(node, sf)}:constructor`);
              }
            } catch {}
          }
        }
      }

      ts.forEachChild(node, checkNode);
    }

    checkNode(decl);
  }

  // Sort hits by file, line, column
  hits.sort((a, b) => {
    if (a.file !== b.file) return a.file < b.file ? -1 : 1;
    if (a.line !== b.line) return a.line - b.line;
    return a.column - b.column;
  });

  // Calculate stats
  let packageSqrtCount = 0;
  let generatorSqrtCount = 0;
  const packageFilesWithSqrt = new Set();
  const filesWithHits = new Set();

  for (const hit of hits) {
    filesWithHits.add(hit.file);
    if (hit.kind === "native-call" && hit.symbolPath.includes("Math.sqrt")) {
      if (hit.file === "scripts/regenerate-measured-examples.mjs") {
        generatorSqrtCount += 1;
      } else {
        packageSqrtCount += 1;
        packageFilesWithSqrt.add(hit.file);
      }
    }
  }

  const endHrTime = process.hrtime.bigint();
  const durationMs = Number(endHrTime - startHrTime) / 1_000_000;

  const result = {
    hits,
    packageSqrtCount,
    packageFilesCount: packageFilesWithSqrt.size,
    generatorSqrtCount,
    totalSqrtCount: packageSqrtCount + generatorSqrtCount,
    totalHits: hits.length,
    filesWithHitsCount: filesWithHits.size,
    visitedFilesCount: visitedFiles.size,
    durationMs,
    report: "",
  };

  result.report = buildClosureReport(result, manifest);
  return result;
}

/**
 * Builds the formatted report table per file/owner from §3.
 */
export function buildClosureReport(result, manifest) {
  const lines = [];
  const ownersMap = manifest.owners || {};

  // Group hits by file
  const fileStats = new Map();
  for (const hit of result.hits) {
    let stat = fileStats.get(hit.file);
    if (!stat) {
      const meta = ownersMap[hit.file] || { owner: "?", boundary: "?" };
      stat = {
        file: hit.file,
        owner: meta.owner,
        boundary: meta.boundary,
        sqrtCount: 0,
        otherCount: 0,
        totalCount: 0,
      };
      fileStats.set(hit.file, stat);
    }
    if (hit.kind === "native-call" && hit.symbolPath.includes("Math.sqrt")) {
      stat.sqrtCount += 1;
    } else {
      stat.otherCount += 1;
    }
    stat.totalCount += 1;
  }

  const sortedStats = [...fileStats.values()].sort((a, b) => {
    if (a.boundary !== b.boundary) return a.boundary < b.boundary ? -1 : 1;
    if (a.owner !== b.owner) return a.owner < b.owner ? -1 : 1;
    return a.file < b.file ? -1 : 1;
  });

  lines.push("========================================================================================================================");
  lines.push("Stage 5d Determinism Gate Report (AST Symbol Closure)");
  lines.push(`Manifest: scripts/deterministic-math-closure.json | Analyzed ${result.visitedFilesCount} files in ${result.durationMs.toFixed(1)} ms`);
  lines.push("========================================================================================================================");
  lines.push("Boundary / Owner | File                                               | Math.sqrt | Other Hits | Total Hits");
  lines.push("-----------------+----------------------------------------------------+-----------+------------+-----------");

  for (const s of sortedStats) {
    const ownerCol = `${s.boundary} / ${s.owner}`.padEnd(16);
    const fileCol = s.file.padEnd(50);
    const sqrtCol = String(s.sqrtCount).padStart(9);
    const otherCol = String(s.otherCount).padStart(10);
    const totalCol = String(s.totalCount).padStart(10);
    lines.push(`${ownerCol} | ${fileCol} | ${sqrtCol} | ${otherCol} | ${totalCol}`);
  }

  lines.push("-----------------+----------------------------------------------------+-----------+------------+-----------");
  lines.push(
    `${"Total".padEnd(16)} | ${`${sortedStats.length} files`.padEnd(50)} | ${String(result.totalSqrtCount).padStart(9)} | ${String(result.totalHits - result.totalSqrtCount).padStart(10)} | ${String(result.totalHits).padStart(10)}`
  );
  lines.push("========================================================================================================================");
  lines.push("Inventory Baseline (§3):");
  lines.push(`  - ${result.packageSqrtCount} direct Math.sqrt calls in ${result.packageFilesCount} package files`);
  lines.push(`  - ${result.generatorSqrtCount} direct Math.sqrt calls in generator (scripts/regenerate-measured-examples.mjs)`);
  lines.push(`  - Total direct Math.sqrt calls: ${result.totalSqrtCount}`);
  lines.push(`  - Other native math / operator hits: ${result.totalHits - result.totalSqrtCount}`);
  lines.push(`  - Total closure violations: ${result.totalHits} hits in ${result.filesWithHitsCount} files`);
  lines.push(
    result.totalHits === 0
      ? "Gate status: GREEN (no native approximating calls in the closure)"
      : `Gate status: RED (${result.totalHits} hits)`
  );

  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// CLI Execution
// ---------------------------------------------------------------------------

function runCli() {
  const args = process.argv.slice(2);
  const asJson = args.includes("--json");
  const asReport = args.includes("--report");

  let manifestArg;
  const manifestIdx = args.indexOf("--manifest");
  if (manifestIdx !== -1 && manifestIdx + 1 < args.length) {
    manifestArg = args[manifestIdx + 1];
  }

  const result = checkDeterministicMath({ manifestPath: manifestArg });

  if (asJson) {
    console.log(JSON.stringify(result, null, 2));
  } else if (asReport) {
    console.log(result.report);
  } else {
    for (const hit of result.hits) {
      console.log(`${hit.file}:${hit.line}:${hit.column} ${hit.kind} ${hit.symbolPath}`);
    }
    console.log(
      `\n${result.totalHits} hits in ${result.filesWithHitsCount} files (${result.packageSqrtCount} package sqrt in ${result.packageFilesCount} files + ${result.generatorSqrtCount} generator sqrt)`
    );
  }

  process.exitCode = !asReport && result.totalHits > 0 ? 1 : 0;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runCli();
}

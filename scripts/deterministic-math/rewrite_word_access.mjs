#!/usr/bin/env node
/**
 * Deterministic word access rewriter for fdlibm reference builds (Track Q1).
 * Transforms write accesses __HI(expr) = val; and __LO(expr) = val;
 * (including compound assignments and pointer forms __HIp / __LOp)
 * into __fdlibm_set_hi and __fdlibm_set_lo calls using memcpy.
 * Preserves read accesses.
 * Exits with status 1 on ambiguous occurrences or chained assignments.
 */

import fs from 'node:fs';
import path from 'node:path';

if (process.argv.length < 4) {
  console.error('Usage: node rewrite_word_access.mjs <inFile> <outFile>');
  process.exit(1);
}

const inFile = process.argv[2];
const outFile = process.argv[3];

if (!fs.existsSync(inFile)) {
  console.error(`Error: input file does not exist: ${inFile}`);
  process.exit(1);
}

const macroRegex = /(__(HI|LO)(p)?)\s*\(\s*([^()]+)\s*\)/g;

function rewriteLine(line, filename, lineNum) {
  const matches = [...line.matchAll(macroRegex)];
  if (matches.length === 0) {
    return { newLine: line, count: 0 };
  }

  let count = 0;
  let result = line;

  // Process matches in reverse order so character offsets remain valid
  for (let i = matches.length - 1; i >= 0; i--) {
    const m = matches[i];
    const mIndex = m.index;
    const after = result.slice(mIndex + m[0].length);

    // Check if the macro call is immediately followed by an assignment operator
    const assignMatch = after.match(/^\s*([+\-*\/%&|^]|<<|>>)?=(?!=)/);
    if (!assignMatch) {
      // Check for illegal/ambiguous inc/dec operators on word access macros
      if (/^\s*(\+\+|--)/.test(after)) {
        console.error(`Error: Ambiguous increment/decrement after macro at ${filename}:${lineNum}`);
        process.exit(1);
      }
      const beforeMacro = result.slice(0, mIndex);
      if (/(\+\+|--)\s*$/.test(beforeMacro)) {
        console.error(`Error: Ambiguous increment/decrement before macro at ${filename}:${lineNum}`);
        process.exit(1);
      }
      // Pure read access, leave intact
      continue;
    }

    const compoundOp = assignMatch[1] || '';
    const afterOp = after.slice(assignMatch[0].length);
    const semiIndex = afterOp.indexOf(';');
    if (semiIndex === -1) {
      console.error(`Error: Missing semicolon in assignment statement at ${filename}:${lineNum}`);
      process.exit(1);
    }

    const rawWert = afterOp.slice(0, semiIndex);
    const restAfterSemi = afterOp.slice(semiIndex + 1);

    // Validate RHS for chained assignment / Mehrfachzuweisung
    if (/(?<![=!<>])=(?![=])/.test(rawWert)) {
      console.error(`Error: Chained assignment (Mehrfachzuweisung) in RHS at ${filename}:${lineNum}`);
      process.exit(1);
    }

    // Validate statement prefix before macro for chained assignment / conditions
    const beforeAll = result.slice(0, mIndex);
    const stmtStart = Math.max(
      beforeAll.lastIndexOf(';'),
      beforeAll.lastIndexOf('{'),
      beforeAll.lastIndexOf('}'),
      beforeAll.lastIndexOf(':')
    ) + 1;
    const stmtPrefix = beforeAll.slice(stmtStart);

    if (/(?<![=!<>])=(?![=])/.test(stmtPrefix)) {
      console.error(`Error: Chained assignment (Mehrfachzuweisung) in LHS at ${filename}:${lineNum}`);
      process.exit(1);
    }

    // Check if assignment is nested inside parenthesized condition/expression
    let parenDepth = 0;
    for (const ch of stmtPrefix) {
      if (ch === '(') parenDepth++;
      else if (ch === ')') parenDepth--;
    }
    if (parenDepth > 0) {
      console.error(`Error: Assignment inside parenthesized condition/expression at ${filename}:${lineNum}`);
      process.exit(1);
    }

    const isLo = m[2] === 'LO';
    const isPtr = m[3] === 'p';
    const expr = m[4].trim();

    if (!expr || /[=;]/.test(expr)) {
      console.error(`Error: Invalid expression in macro call at ${filename}:${lineNum}`);
      process.exit(1);
    }

    const fnName = isLo ? '__fdlibm_set_lo' : '__fdlibm_set_hi';
    const getFn = isLo ? '__fdlibm_get_lo' : '__fdlibm_get_hi';
    const targetExpr = isPtr ? expr : `&(${expr})`;
    const readExpr = isPtr ? `*(${expr})` : expr;
    const wert = rawWert.trim();

    let replacement;
    if (compoundOp) {
      replacement = `${fnName}(${targetExpr}, ${getFn}(${readExpr}) ${compoundOp} (${wert}));`;
    } else {
      replacement = `${fnName}(${targetExpr}, ${wert});`;
    }

    result = result.slice(0, mIndex) + replacement + restAfterSemi;
    count++;
  }

  return { newLine: result, count };
}

function processFile(inputPath, outputPath) {
  const content = fs.readFileSync(inputPath, 'utf8');
  const filename = path.basename(inputPath);
  const lines = content.split('\n');

  let totalWrites = 0;
  const newLines = lines.map((line, idx) => {
    const { newLine, count } = rewriteLine(line, filename, idx + 1);
    totalWrites += count;
    return newLine;
  });

  fs.writeFileSync(outputPath, newLines.join('\n'), 'utf8');
  return totalWrites;
}

processFile(inFile, outFile);

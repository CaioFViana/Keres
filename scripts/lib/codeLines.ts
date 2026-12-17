import { readFileSync } from 'node:fs';

/**
 * The one reading of "lines of code" the repository agrees on: lines carrying code, with
 * comments and blank lines excluded. `scripts/count-code-lines.ts` reports with it, and the
 * architecture tests that enforce the 600-line ceiling (client `layering.test.ts`, shared
 * `boundaries.test.ts`) count with it too, so the ceiling and the report can never drift apart
 * by reading the same file differently.
 */
export function countLines(content: string): number {
  let inBlockComment = false;
  let inString: string | null = null;
  let lines = 0;

  for (const line of content.split(/\r?\n/)) {
    let hasCode = false;

    for (let index = 0; index < line.length; index += 1) {
      const character = line[index];
      const next = line[index + 1];

      if (inBlockComment) {
        if (character === '*' && next === '/') {
          inBlockComment = false;
          index += 1;
        }
        continue;
      }

      if (inString) {
        hasCode = true;
        if (character === '\\') index += 1;
        else if (character === inString) inString = null;
        continue;
      }

      if (character === '/' && next === '/') break;
      if (character === '/' && next === '*') {
        inBlockComment = true;
        index += 1;
        continue;
      }
      if (character === "'" || character === '"' || character === '`') {
        inString = character;
        hasCode = true;
        continue;
      }
      if (!/\s/.test(character)) hasCode = true;
    }

    if (hasCode) lines += 1;
  }

  return lines;
}

export function countLinesInFile(filePath: string): number {
  return countLines(readFileSync(filePath, 'utf8'));
}

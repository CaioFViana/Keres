import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * What `@keres/shared` is allowed to know.
 *
 * It is imported by the client, the API and the admin panel (including the Showcase build under
 * `apps/web`) - anything it knows about one of those becomes a dependency of the other two.
 * `apps/site` does not depend on this package. Both rules here pass today; they are written so the
 * first violation fails in a test rather than becoming a habit.
 */

const ROOT = resolve(__dirname, '../..');
const SKIP = new Set(['node_modules', 'test', 'dist', 'coverage']);

function listSourceFiles(directory: string): string[] {
  return readdirSync(directory).flatMap((entry) => {
    if (SKIP.has(entry)) return [];
    const path = join(directory, entry);
    if (statSync(path).isDirectory()) return listSourceFiles(path);
    return /\.tsx?$/.test(entry) ? [path] : [];
  });
}

const IMPORT = /(?:from|import)\s+['"]([^'"]+)['"]/g;
const sourceFiles = listSourceFiles(ROOT);
const relativeOf = (path: string) => relative(ROOT, path).split('\\').join('/');

function importsOf(path: string): string[] {
  return Array.from(readFileSync(path, 'utf8').matchAll(IMPORT), (match) => match[1]);
}

function offenders(forbidden: RegExp, files = sourceFiles): string[] {
  return files
    .flatMap((path) =>
      importsOf(path)
        .filter((specifier) => forbidden.test(specifier))
        .map((specifier) => `${relativeOf(path)} -> ${specifier}`),
    )
    .sort();
}

describe('shared package boundaries', () => {
  /**
   * An upward dependency: the shared package knowing about an app stops it from being shared - and
   * drags the whole client into the API's build along with it.
   */
  it('imports from no app', () => {
    expect(offenders(/(^|\/)apps\//)).toEqual([]);
  });

  /**
   * `graphs/` computes positions and returns SVG as text. That is what lets the same modules draw on
   * the app's screen, in the image export and in a Node script. A React or React Native import in
   * there would tie all of that to a component tree.
   */
  it('keeps the graph modules free of React and React Native', () => {
    const graphFiles = sourceFiles.filter((path) => relativeOf(path).startsWith('graphs/'));

    expect(graphFiles.length).toBeGreaterThan(10);
    expect(
      offenders(/^(react|react-native|react-native-.*|expo|expo-.*|@expo\/.*)$/, graphFiles),
    ).toEqual([]);
  });

  /**
   * What `import { x } from '@keres/shared'` costs. A bundler that cannot prove a module is free of
   * side effects keeps everything the barrel re-exports, so a heavy library reachable from
   * `index.ts` is in every bundle that touches the package - the admin panel carried a word-processor
   * writer (`docx`, `jszip`) for a user form, and the PDF writers dragged the font parser
   * (`@pdf-lib/fontkit`) along the same way. The modules that need them are imported by path
   * instead: `manuscript/export` and `utils/storyZip`. (`pako` itself still arrives through the
   * sketch codec, which is core sketch persistence rather than a document writer.)
   */
  it('keeps the heavy libraries out of what the barrel reaches', () => {
    const resolveImport = (from: string, specifier: string): string | null => {
      const base = resolve(dirname(from), specifier);
      return (
        [`${base}.ts`, `${base}.tsx`, join(base, 'index.ts')].find((path) => existsSync(path)) ??
        null
      );
    };
    const reached = new Set<string>();
    const pending = [join(ROOT, 'index.ts')];
    while (pending.length) {
      const file = pending.pop()!;
      if (reached.has(file)) continue;
      reached.add(file);
      for (const specifier of importsOf(file)) {
        if (!specifier.startsWith('.')) continue;
        const next = resolveImport(file, specifier);
        if (next) pending.push(next);
      }
    }

    expect(reached.size).toBeGreaterThan(100);
    expect(offenders(/^(docx|jszip|@pdf-lib\/fontkit)$/, [...reached])).toEqual([]);
  });

  /**
   * The same 600-code-line ceiling the client architecture test enforces on its sources, Charon
   * and the repo scripts - this package was the gap (the reader page strings lived 667 lines in
   * one file). The list is today's debt and can only shrink: `toEqual` refuses both a new file
   * over the ceiling and a name that stays listed after having been broken up.
   */
  it('keeps every source file at or under the 600-code-line ceiling', () => {
    const FILES_OVER_THE_LIMIT: string[] = [];
    const over = sourceFiles
      .map((path) => ({ path: relativeOf(path), lines: codeLineCount(readFileSync(path, 'utf8')) }))
      .filter((entry) => entry.lines > 600)
      .map((entry) => entry.path)
      .sort();
    expect(over).toEqual(FILES_OVER_THE_LIMIT);
  });
});

/** Counts only meaningful source lines, leaving comments and visual spacing out of the ceiling. */
function codeLineCount(content: string): number {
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

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { countLines } from '@scripts/lib/codeLines';

/**
 * The verification hexagon, enforced over the source as text (the API panel's pattern):
 * `store/` is the only persistence surface, `crypto/` knows no store, `pages/` is presentation
 * over the `services.ts` port, and `routes.ts` is the protocol adapter. A new violation fails
 * here instead of becoming a review comment.
 */
const ROOT = resolve(__dirname, '../..');
const SRC = join(ROOT, 'src');

function listSourceFiles(directory: string): string[] {
  return readdirSync(directory).flatMap((entry) => {
    const path = join(directory, entry);
    if (statSync(path).isDirectory()) return listSourceFiles(path);
    return /\.tsx?$/.test(entry) && !entry.endsWith('.d.ts') ? [path] : [];
  });
}

const files = listSourceFiles(SRC);
const relativeOf = (path: string) => relative(SRC, path).split('\\').join('/');
const contentOf = (path: string) => readFileSync(path, 'utf8');

function specifiersOf(content: string): string[] {
  const specifiers: string[] = [];
  const pattern = /(?:\bfrom|\bimport|\brequire)\s*\(?\s*['"]([^'"]+)['"]/g;
  for (const match of content.matchAll(pattern)) specifiers.push(match[1]!);
  return specifiers;
}

function offenders(
  predicate: (file: string, content: string) => boolean,
  subset = files,
): string[] {
  return subset
    .filter((path) => predicate(relativeOf(path), contentOf(path)))
    .map(relativeOf)
    .sort();
}

function importOffenders(subset: string[], forbidden: (specifier: string) => boolean): string[] {
  return subset
    .flatMap((path) =>
      specifiersOf(contentOf(path))
        .filter(forbidden)
        .map((specifier) => `${relativeOf(path)} -> ${specifier}`),
    )
    .sort();
}

describe('verification layering', () => {
  it('found the source files it is supposed to check', () => {
    expect(files.length).toBeGreaterThan(25);
  });

  it('touches console only in the logger and the entrypoints', () => {
    // The CLI and startup entrypoints print to stdout as their interface (a generated password
    // shown once); every runtime path goes through the logger.
    const allowed = (file: string) =>
      file === 'logger.ts' || file === 'index.ts' || file.startsWith('cli/');
    expect(offenders((file, content) => /\bconsole\./.test(content) && !allowed(file))).toEqual([]);
  });

  it('opens databases only in store/sql.ts', () => {
    expect(
      offenders(
        (file, content) => specifiersOf(content).includes('bun:sqlite') && file !== 'store/sql.ts',
      ),
    ).toEqual([]);
  });

  it('keeps SQL out of the pages: they call the stores, never the SQL surface', () => {
    const pageFiles = files.filter((path) => relativeOf(path).startsWith('pages/'));
    expect(importOffenders(pageFiles, (s) => /(^|\/)store\/sql$/.test(s))).toEqual([]);
    // Naming the table is the SQL smell (a CSS `select { ... }` in a view is not).
    expect(
      offenders(
        (file, content) => /\bFROM\s+submissions\b/i.test(content) && file.startsWith('pages/'),
        pageFiles,
      ),
    ).toEqual([]);
  });

  it('keeps the pages off the protocol adapter: types come from the services port', () => {
    const pageFiles = files.filter((path) => relativeOf(path).startsWith('pages/'));
    expect(importOffenders(pageFiles, (s) => /(^|\/)routes$/.test(s))).toEqual([]);
  });

  it('keeps crypto free of the store: destruction orchestration lives above it', () => {
    const cryptoFiles = files.filter((path) => relativeOf(path).startsWith('crypto/'));
    expect(importOffenders(cryptoFiles, (s) => /(^|\/)store\//.test(s))).toEqual([]);
  });

  it('reads the environment only in config and the entrypoints', () => {
    const allowed = (file: string) =>
      file === 'config.ts' || file === 'index.ts' || file.startsWith('cli/');
    expect(
      offenders((file, content) => /\bprocess\.env\b/.test(content) && !allowed(file)),
    ).toEqual([]);
  });

  it('imports through the @ alias, never relative paths', () => {
    expect(importOffenders(files, (s) => s.startsWith('.'))).toEqual([]);
  });

  it('reaches no other app: only @keres/shared is shared', () => {
    expect(importOffenders(files, (s) => /(^|\/)apps\//.test(s))).toEqual([]);
  });

  it('keeps every source file at or under the 600-code-line ceiling', () => {
    const over = files
      .map((path) => ({ path: relativeOf(path), lines: countLines(contentOf(path)) }))
      .filter((entry) => entry.lines > 600)
      .map((entry) => entry.path)
      .sort();
    expect(over).toEqual([]);
  });
});

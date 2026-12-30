import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { countLines } from '@scripts/lib/codeLines';

/**
 * The payments hexagon, enforced over the source as text (the API panel's pattern):
 * `routes.ts` is HTTP and signing only, `checkouts.ts`/`services.ts` are the operations and the
 * port, and `providers/*.ts` are adapters behind `ProviderContext`. A new violation fails here
 * instead of becoming a review comment. The presentation debt (the mock provider rendering its
 * own page) is listed shrink-only: `toEqual` refuses a new file joining it and a stale name
 * staying after the debt is paid.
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

describe('payments layering', () => {
  it('found the source files it is supposed to check', () => {
    expect(files.length).toBeGreaterThan(15);
  });

  it('touches console only in the logger', () => {
    expect(
      offenders((file, content) => /\bconsole\./.test(content) && file !== 'logger.ts'),
    ).toEqual([]);
  });

  it('reads the environment only in config and the entrypoint', () => {
    const allowed = new Set(['config.ts', 'index.ts']);
    expect(
      offenders((file, content) => /\bprocess\.env\b/.test(content) && !allowed.has(file)),
    ).toEqual([]);
  });

  it('keeps providers behind their port: no routes, operations or services imports', () => {
    const providerFiles = files.filter((path) => relativeOf(path).startsWith('providers/'));
    const offendersByRule = providerFiles
      .flatMap((path) =>
        specifiersOf(contentOf(path))
          .filter((specifier) => /(^|\/)(routes|checkouts|services)$/.test(specifier))
          .map((specifier) => `${relativeOf(path)} -> ${specifier}`),
      )
      .sort();
    expect(offendersByRule).toEqual([]);
  });

  /**
   * Today's presentation debt, shrink-only: the mock provider builds its approval page (and
   * imports the storefront CSS for it) and the routes render that page. Moving the page to the
   * routes layer empties this list; a new coupling must not join it.
   */
  it('keeps the mock presentation coupling to the listed debt', () => {
    const debt = ['providers/mock.ts', 'routes.ts'];
    const coupled = offenders(
      (file, content) => debt.includes(file) && /mockPage|STORE_CSS/.test(content),
    );
    expect(coupled).toEqual(debt);
  });

  it('calls fetch only through the injected port (the storefront page script excepted)', () => {
    expect(
      offenders(
        (file, content) =>
          /\bfetch\(/.test(content) && file !== 'storefront.ts' && file !== 'keres.ts',
      ),
    ).toEqual([]);
  });

  it('imports through the @ alias, never relative paths', () => {
    const relative = files
      .flatMap((path) =>
        specifiersOf(contentOf(path))
          .filter((specifier) => specifier.startsWith('.'))
          .map((specifier) => `${relativeOf(path)} -> ${specifier}`),
      )
      .sort();
    expect(relative).toEqual([]);
  });

  it('reaches no other app: only @keres/shared is shared', () => {
    const offendersByRule = files
      .flatMap((path) =>
        specifiersOf(contentOf(path))
          .filter((specifier) => /(^|\/)apps\//.test(specifier))
          .map((specifier) => `${relativeOf(path)} -> ${specifier}`),
      )
      .sort();
    expect(offendersByRule).toEqual([]);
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

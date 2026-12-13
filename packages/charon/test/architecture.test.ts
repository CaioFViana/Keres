import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * The dependency rule from the plan, enforced: nothing under the library may import an app, the
 * shared Keres package, a database driver, a framework or a Node built-in. `core/` additionally may
 * not import `client/` or `server/`.
 *
 * The check reads the source as text, so it also catches an import that a later refactor would
 * otherwise sneak in at the bottom of a file.
 */
const packageRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const sourceDirectories = ['protocol', 'core', 'ports', 'codec', 'client', 'server', 'testing'];

function sourceFiles(directory: string): string[] {
  const absolute = join(packageRoot, directory);
  return readdirSync(absolute, { withFileTypes: true }).flatMap((entry) => {
    const path = join(absolute, entry.name);
    if (entry.isDirectory()) return sourceFiles(relative(packageRoot, path));
    return entry.name.endsWith('.ts') ? [path] : [];
  });
}

const files = sourceDirectories.flatMap((directory) => sourceFiles(directory));

const forbidden = [
  { pattern: /from\s+['"]@keres\/shared['"]/, label: '@keres/shared' },
  { pattern: /from\s+['"]drizzle-orm(?:\/|['"])/, label: 'drizzle-orm' },
  { pattern: /from\s+['"]zod['"]/, label: 'zod' },
  { pattern: /from\s+['"]react(?:-native)?['"]/, label: 'React' },
  { pattern: /from\s+['"]expo[^'"]*['"]/, label: 'Expo' },
  { pattern: /from\s+['"]node:/, label: 'a Node built-in' },
  { pattern: /from\s+['"]apps\//, label: 'an app' },
  {
    pattern: /from\s+['"](?:pg|mysql2|@libsql\/client|better-sqlite3)['"]/,
    label: 'a database driver',
  },
];

describe('library dependency rule', () => {
  it('found the source files it is supposed to check', () => {
    expect(files.length).toBeGreaterThan(10);
  });

  it.each(forbidden)('does not import $label', ({ pattern, label }) => {
    const offenders = files
      .filter((file) => pattern.test(readFileSync(file, 'utf8')))
      .map((file) => relative(packageRoot, file))
      // The one sanctioned exception (plan §9): the opt-in zod codec helper under codec/zod.
      .filter((file) => !(label === 'zod' && file.startsWith(join('codec', 'zod'))));
    expect(offenders, `${label} is not allowed under packages/charon`).toEqual([]);
  });

  it('keeps protocol and core free of client and server imports', () => {
    const offenders = files
      .filter((file) => /\\(protocol|core)\\/.test(relative(packageRoot, file)))
      .filter((file) => /from\s+['"]\.\.\/(?:client|server)\//.test(readFileSync(file, 'utf8')))
      .map((file) => relative(packageRoot, file));
    expect(offenders).toEqual([]);
  });
});

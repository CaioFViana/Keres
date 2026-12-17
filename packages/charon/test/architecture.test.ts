import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * The dependency rule from the plan, enforced over the whole package source: nothing under the
 * library may import an app, the shared Keres package, a database driver, a framework or a Node
 * built-in. `protocol/` and `core/` additionally may not import `client/` or `server/`.
 *
 * The check reads the source as text and captures every module specifier spelling - `from`,
 * side-effect `import`, dynamic `import()` and `require()` - across every directory (the
 * `adapters/` and `registry/` trees included; only tests and build output stay out), so a later
 * refactor cannot sneak a dependency past it in a form the scan did not think to look for.
 *
 * The last test is the vocabulary rule: the engine is generic, so Keres's own nouns (story,
 * character, favourite, manuscript, scene, chapter) must not appear in it, in code or comments.
 * The offenders list is today's debt and can only shrink; rank 37's renames empty it. ("Tier" is
 * not on the list: the protocol's wire tiers and compaction's retention tiers are the engine's
 * own generic terms, not the host's plan tiers.)
 */
const packageRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const skippedDirectories = new Set(['node_modules', 'coverage', 'dist', 'test']);

function sourceFiles(directory: string): string[] {
  const absolute = join(packageRoot, directory);
  return readdirSync(absolute, { withFileTypes: true }).flatMap((entry) => {
    const path = join(absolute, entry.name);
    if (entry.isDirectory()) {
      return skippedDirectories.has(entry.name) ? [] : sourceFiles(relative(packageRoot, path));
    }
    return entry.name.endsWith('.ts') ? [path] : [];
  });
}

const files = sourceFiles('.');

/** Every module specifier a file names, however it spells the import. */
function specifiersOf(content: string): string[] {
  const specifiers: string[] = [];
  const pattern = /(?:\bfrom|\bimport|\brequire)\s*\(?\s*['"]([^'"]+)['"]/g;
  for (const match of content.matchAll(pattern)) specifiers.push(match[1]!);
  return specifiers;
}

const specifiersByFile = new Map(
  files.map((file) => [file, specifiersOf(readFileSync(file, 'utf8'))]),
);

const forbidden: Array<{ test: (specifier: string) => boolean; label: string }> = [
  { test: (s) => s === '@keres/shared' || s.startsWith('@keres/shared/'), label: '@keres/shared' },
  { test: (s) => s === 'drizzle-orm' || s.startsWith('drizzle-orm/'), label: 'drizzle-orm' },
  { test: (s) => s === 'zod', label: 'zod' },
  {
    test: (s) => s === 'react' || s === 'react-native' || s.startsWith('react-native/'),
    label: 'React',
  },
  { test: (s) => s === 'expo' || s.startsWith('expo-') || s.startsWith('@expo/'), label: 'Expo' },
  { test: (s) => s.startsWith('node:'), label: 'a Node built-in' },
  { test: (s) => s.startsWith('apps/'), label: 'an app' },
  {
    test: (s) => ['pg', 'mysql2', '@libsql/client', 'better-sqlite3'].includes(s),
    label: 'a database driver',
  },
];

const HOST_VOCABULARY =
  /\b(story|stories|character|characters|favourite|favourites|favorite|favorites|manuscript|scene|scenes|chapter|chapters)\b/i;

describe('library dependency rule', () => {
  it('found the source files it is supposed to check', () => {
    expect(files.length).toBeGreaterThan(40);
  });

  it.each(forbidden)('does not import $label', ({ test, label }) => {
    const offenders = files
      .filter((file) => specifiersByFile.get(file)!.some(test))
      .map((file) => relative(packageRoot, file))
      // The one sanctioned exception (plan §9): the opt-in zod codec helper under codec/zod.
      .filter((file) => !(label === 'zod' && file.startsWith(join('codec', 'zod'))));
    expect(offenders, `${label} is not allowed under packages/charon`).toEqual([]);
  });

  it('keeps protocol and core free of client and server imports', () => {
    const offenders = files
      .filter((file) => /^(protocol|core)[\\\/]/.test(relative(packageRoot, file)))
      .filter((file) =>
        specifiersByFile
          .get(file)!
          .some((s) => s.startsWith('../client/') || s.startsWith('../server/')),
      )
      .map((file) => relative(packageRoot, file));
    expect(offenders).toEqual([]);
  });

  it('keeps host vocabulary out of the generic engine', () => {
    // Today's debt, shrink-only: a file leaves this list by being renamed to generic scope
    // terms, never by adding to it.
    const FILES_WITH_HOST_VOCABULARY = [
      'client/ConflictCoordinator.ts',
      'client/Pull.ts',
      'client/Push.ts',
      'core/compaction.ts',
      'examples/todo/example.ts',
      'protocol/SyncOperation.ts',
      'registry/EntityDefinition.ts',
      'testing/conformance.ts',
      'testing/referenceServer.ts',
    ];
    const offenders = files
      .filter((file) => HOST_VOCABULARY.test(readFileSync(file, 'utf8')))
      .map((file) => relative(packageRoot, file).split(/[\\/]/).join('/'))
      .sort();
    expect(offenders).toEqual(FILES_WITH_HOST_VOCABULARY);
  });
});

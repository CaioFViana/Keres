import { readdirSync, readFileSync } from 'node:fs';
import { extname, join, relative } from 'node:path';
import { repoRoot } from './lib/packages';

/**
 * Counts lines of code (comments and blank lines excluded) per category and reports the
 * largest files overall, keeping application code, tooling and content separate in the totals.
 * Test lines are a column beside their category's own lines, not a category of their own:
 * a test is attributed to the area it tests, and only the e2e app - tests end to end - has
 * no area, so its lines appear in the totals alone.
 *
 *   bun run code:lines
 *
 * A reading tool, not a check: nothing in CI depends on it.
 */

const applications: [name: string, path: string][] = [
  ['Shared', 'packages/shared'],
  ['API', 'apps/api'],
  ['Payments', 'apps/payments'],
  ['Web', 'apps/web'],
  ['Client', 'apps/client'],
  ['Site', 'apps/site'],
  ['Verification', 'apps/verification'],
  ['Desktop', 'apps/desktop'],
  ['Charon', 'packages/charon'],
];

/** The sync engine's database adapters are Charon too, not a category of their own. */
const charonAdapterPaths = [
  'packages/charon-drizzle-mysql',
  'packages/charon-drizzle-postgres',
  'packages/charon-drizzle-sqlite',
];

/** Every `scripts/` folder - each application's and the repository's - reads as one Scripts category. */
const scriptPaths = [
  'scripts',
  ...applications.map(([, path]) => `${path}/scripts`),
  ...charonAdapterPaths.map((path) => `${path}/scripts`),
];

const categories: [name: string, prefixes: string[]][] = [
  ...applications.map(([name, path]): [string, string[]] => [
    name,
    name === 'Charon' ? [path, ...charonAdapterPaths] : [path],
  ]),
  ['Scripts', scriptPaths],
  // Curated client content, counted together as data rather than application code.
  [
    'Client-Data',
    [
      'apps/client/src/content/help',
      'apps/client/src/content/story-devices',
      'apps/client/scripts/lib/narratives',
    ],
  ],
];
// The most specific directory owns the file; nested categories never count it twice.
const categoriesBySpecificity = categories
  .flatMap(([name, prefixes]) => prefixes.map((prefix) => [name, prefix] as const))
  .sort((left, right) => right[1].length - left[1].length);

// Dependency, build output, metadata or generated-code directories.
const ignoredDirectories = new Set([
  '.git',
  '.expo',
  '.turbo',
  'build',
  'coverage',
  'coverage-sync',
  'drizzle',
  'generated',
  'node_modules',
  'out',
  'lcov-report',
]);
/** Build output is named per target - `dist`, `dist-hosted`, `dist-electron`, … - so the prefix is the rule, not a list to keep extending. */
const isIgnoredDirectory = (name: string): boolean =>
  ignoredDirectories.has(name) || name === 'dist' || name.startsWith('dist-');
const codeExtensions = new Set(['.ts', '.tsx', '.js', '.jsx']);
const fileLineLimit = 600;
const nearLimitFileCount = 20;
const sourceRoots = ['apps', 'packages', 'scripts'];

interface FileLineCount {
  path: string;
  /** The owning category; `Tests` only for test files no category claims (the e2e app). */
  category: string;
  test: boolean;
  lines: number;
}

function countLines(filePath: string): number {
  const content = readFileSync(filePath, 'utf8');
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

/** A single inventory supplies both the category totals and the overall size reports. */
function sourceFileLineCounts(): FileLineCount[] {
  const files: FileLineCount[] = [];

  const visit = (directory: string, isTestDirectory = false): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const childPath = join(directory, entry.name);
      if (entry.isDirectory()) {
        if (!isIgnoredDirectory(entry.name))
          visit(childPath, isTestDirectory || ['test', 'tests', '__tests__'].includes(entry.name));
        continue;
      }
      if (!entry.isFile() || !codeExtensions.has(extname(entry.name))) continue;
      const path = relative(repoRoot, childPath).replaceAll('\\', '/');
      const owner = categoriesBySpecificity.find(([, prefix]) =>
        path.startsWith(`${prefix}/`),
      )?.[0];
      // The e2e app is test infrastructure end to end, config and servers included.
      const test =
        isTestDirectory ||
        /\.(test|spec)\.[jt]sx?$/.test(entry.name) ||
        path.startsWith('apps/e2e/');
      files.push({
        path,
        category: test ? (owner ?? 'Tests') : (owner ?? 'Other'),
        test,
        lines: countLines(childPath),
      });
    }
  };

  for (const root of sourceRoots) visit(join(repoRoot, root));
  return files;
}

const sourceFiles = sourceFileLineCounts();
const sumLines = (files: FileLineCount[]) => files.reduce((sum, file) => sum + file.lines, 0);
const results = [...categories.map(([name]) => name), 'Other']
  .map((name) => {
    const own = sourceFiles.filter((file) => !file.test && file.category === name);
    const ownTests = sourceFiles.filter((file) => file.test && file.category === name);
    return {
      name,
      files: own.length,
      lines: sumLines(own),
      testLines: sumLines(ownTests),
    };
  })
  // Other always shows, even at zero: a new area of the repo that no category claims
  // lands there first, and an empty Other is the proof that none did.
  .filter((result) => result.files > 0 || result.testLines > 0 || result.name === 'Other');
// Test files no category claims (the e2e app today) have no row; their lines are in the totals.
const unclaimedTests = sourceFiles.filter((file) => file.test && file.category === 'Tests');
const total = results.reduce(
  (sum, result) => ({
    files: sum.files + result.files,
    lines: sum.lines + result.lines,
    testLines: sum.testLines + result.testLines,
  }),
  { files: 0, lines: 0, testLines: sumLines(unclaimedTests) },
);
// Curated content, not hand-written application code.
const dataOnly = results.find((result) => result.name === 'Client-Data') ?? {
  files: 0,
  lines: 0,
  testLines: 0,
};
const totalWithoutData = {
  files: total.files - dataOnly.files,
  lines: total.lines - dataOnly.lines,
  testLines: total.testLines - dataOnly.testLines,
};
const tableRows = [
  ...results,
  { name: 'Total (no data)', ...totalWithoutData },
  { name: 'Total', ...total },
];

console.table(
  tableRows.map((result) => ({
    Category: result.name,
    Files: result.files,
    'Lines of code': result.lines,
    'Test lines': result.testLines,
  })),
);
if (unclaimedTests.length > 0) {
  console.log(
    `\nTest lines include ${unclaimedTests.length} files (${sumLines(unclaimedTests)} lines) with no category of their own: the e2e app.`,
  );
}

const bySizeDescending = (left: FileLineCount, right: FileLineCount) =>
  right.lines - left.lines || left.path.localeCompare(right.path);
const formatFile = (file: FileLineCount) => ({
  File: file.path,
  'Lines of code': file.lines,
});

const files = sourceFiles.filter((file) => !file.test).sort(bySizeDescending);
const oversizedFiles = files.filter((file) => file.lines > fileLineLimit);
const nearLimitFiles = files
  .filter((file) => file.lines <= fileLineLimit)
  .slice(0, nearLimitFileCount);

console.log(`\nFiles above ${fileLineLimit} lines of code (${oversizedFiles.length})`);
if (oversizedFiles.length === 0) {
  console.log(`All non-test source files are at or below ${fileLineLimit} lines of code.`);
} else {
  console.table(oversizedFiles.map(formatFile));
}
console.log(`\nTop ${nearLimitFileCount} files at or below ${fileLineLimit} lines of code`);
console.table(nearLimitFiles.map(formatFile));

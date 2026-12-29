import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  type CoverageKind,
  type CoverageTotals,
  coveragePercentage,
  mergeCoverage,
  parseLcov,
} from './lib/coverage';
import { repoRoot } from './lib/packages';

/**
 * Runs every suite in the monorepo and prints a table: suites, tests, and coverage against each
 * project's floor.
 *
 * One `test:coverage` per package, one coverage report and one floor per package. The packages
 * that need test databases (the API, the Charon Postgres/MySQL adapters) bring them up and down
 * themselves (see `scripts/test-api.ts` and `scripts/test-charon-databases.ts`), so this report
 * needs nothing running beforehand - only Docker installed.
 */
const projects: [name: string, path: string][] = [
  ['shared', 'packages/shared'],
  ['charon', 'packages/charon'],
  ['charon-drizzle-postgres', 'packages/charon-drizzle-postgres'],
  ['charon-drizzle-sqlite', 'packages/charon-drizzle-sqlite'],
  ['charon-drizzle-mysql', 'packages/charon-drizzle-mysql'],
  ['client', 'apps/client'],
  ['api', 'apps/api'],
  ['payments', 'apps/payments'],
  ['verification', 'apps/verification'],
  ['web', 'apps/web'],
  ['desktop', 'apps/desktop'],
  // No coverage floor: the Tauri shell's suite is cargo test, which emits no lcov here.
  ['desktop-nymph', 'apps/desktop-nymph'],
];

// Each floor mirrors the workspace's own coverage configuration, so the report shows the same
// thresholds the suites enforce themselves.
const configuredThresholds = JSON.parse(
  readFileSync(resolve(repoRoot, 'scripts/coverage-thresholds.json'), 'utf8'),
) as Record<string, Record<CoverageKind, number>>;
const ratchets: Record<string, Record<CoverageKind, number> | undefined> = {
  shared: configuredThresholds.shared,
  charon: configuredThresholds.charon,
  'charon-drizzle-postgres': configuredThresholds.charonDrizzlePostgres,
  'charon-drizzle-sqlite': configuredThresholds.charonDrizzleSqlite,
  'charon-drizzle-mysql': configuredThresholds.charonDrizzleMysql,
  client: configuredThresholds.client,
  api: configuredThresholds.api,
  payments: configuredThresholds.payments,
  verification: configuredThresholds.verification,
  web: configuredThresholds.web,
  desktop: configuredThresholds.desktop,
  'desktop-nymph': configuredThresholds.desktopNymph,
};

interface RunResult {
  code: number;
  output: string;
}

function run(command: string, args: string[], cwd = repoRoot): Promise<RunResult> {
  return new Promise((resolveRun) => {
    const child = spawn(command, args, { cwd });
    let output = '';
    child.stdout.on('data', (chunk) => {
      output += chunk;
    });
    child.stderr.on('data', (chunk) => {
      output += chunk;
    });
    child.on('close', (code) => resolveRun({ code: code ?? 1, output }));
  });
}

function parseTests(output: string): { suites: number; tests: number } {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: ANSI sequences from the runners' output
  const normalized = output.replace(/\x1B\[[0-?]*[ -/]*[@-~]/g, '');
  const suites = [...normalized.matchAll(/(?:Test Files|Test Suites):?\s*(\d+)\s+passed/gi)].map(
    (match) => Number(match[1]),
  );
  const tests = [...normalized.matchAll(/^\s*Tests:?\s*(\d+)\s+passed/gim)].map((match) =>
    Number(match[1]),
  );
  // Cargo's per-binary summaries (`test result: ok. 9 passed; ...`), for the Rust shell.
  const cargoTests = [...normalized.matchAll(/test result: ok\. (\d+) passed/gim)].map((match) =>
    Number(match[1]),
  );
  return {
    suites: suites.reduce((total, value) => total + value, 0),
    tests:
      tests.reduce((total, value) => total + value, 0) +
      cargoTests.reduce((total, value) => total + value, 0),
  };
}

function percent([found, hit]: [number, number]): string {
  return found === 0 ? '—' : `${((hit / found) * 100).toFixed(1)}%`;
}

function coverageWithRatchet(
  coverage: CoverageTotals | null,
  kind: CoverageKind,
  ratchet: Record<CoverageKind, number> | undefined,
): string {
  if (!coverage) return '—';
  const [found] = coverage[kind];
  if (found === 0) return '—';
  const value = coveragePercentage(coverage, kind) ?? 0;
  const minimum = ratchet?.[kind];
  if (minimum === undefined) return `${value.toFixed(1)}%`;
  const difference = value - minimum;
  const sign = difference >= 0 ? '+' : '';
  return `${percent(coverage[kind])} / ${minimum}% (${sign}${difference.toFixed(1)} pp)`;
}

function meetsRatchet(
  coverage: CoverageTotals,
  ratchet: Record<CoverageKind, number> | undefined,
): boolean {
  return (
    !ratchet ||
    Object.entries(ratchet).every(([kind, minimum]) => {
      const value = coveragePercentage(coverage, kind as CoverageKind);
      return value !== null && value >= minimum;
    })
  );
}

function printTable(rows: string[][]): void {
  const headers = ['Project', 'Status', 'Suites', 'Tests', 'Lines', 'Functions', 'Branches'];
  const widths = headers.map((header, index) =>
    Math.max(header.length, ...rows.map((row) => row[index].length)),
  );
  const border = `+-${widths.map((width) => '-'.repeat(width)).join('-+-')}-+`;
  const format = (row: string[]) =>
    `| ${row
      .map((cell, index) => (index < 2 ? cell.padEnd(widths[index]) : cell.padStart(widths[index])))
      .join(' | ')} |`;
  console.log(`\n${border}`);
  console.log(format(headers));
  console.log(border);
  rows.forEach((row) => console.log(format(row)));
  console.log(border);
}

interface ProjectResult {
  name: string;
  code: number;
  output: string;
  tests: { suites: number; tests: number };
  coverage: CoverageTotals | null;
  ratchetFailure: boolean;
}

const results: ProjectResult[] = [];
for (const [name, path] of projects) {
  process.stdout.write(`Running ${name}... `);
  // Running `bun run --cwd <path>` as a child can make Bun's Windows launcher close before the
  // test runner it started. Use the package itself as the child working directory so `close`
  // unequivocally means the suite and its coverage report have finished.
  const result = await run('bun', ['run', 'test:coverage'], resolve(repoRoot, path));
  const coverage =
    result.code === 0 ? mergeCoverage([parseLcov(repoRoot, path, 'coverage')]) : null;
  const ratchetFailure = Boolean(coverage && !meetsRatchet(coverage, ratchets[name]));
  const finalCode = result.code || ratchetFailure ? 1 : 0;

  results.push({
    name,
    code: finalCode,
    output: result.output,
    tests: parseTests(result.output),
    coverage,
    ratchetFailure,
  });
  console.log(finalCode === 0 ? 'ok' : ratchetFailure ? 'below the ratchet' : 'failed');
}

printTable(
  results.map((result) => [
    result.name,
    result.code === 0 ? '✓' : '✗',
    String(result.tests.suites || '—'),
    String(result.tests.tests || '—'),
    coverageWithRatchet(result.coverage, 'lines', ratchets[result.name]),
    coverageWithRatchet(result.coverage, 'functions', ratchets[result.name]),
    coverageWithRatchet(result.coverage, 'branches', ratchets[result.name]),
  ]),
);

const failed = results.filter((result) => result.code !== 0);

if (failed.length) {
  console.error('\nFailures (last lines of each output):');
  for (const result of failed) {
    const message = result.ratchetFailure
      ? `Coverage below the ratchet: ${JSON.stringify(ratchets[result.name])}`
      : result.output.trim().split(/\r?\n/).slice(-150).join('\n');
    console.error(`\n[${result.name}]\n${message}`);
  }
  process.exitCode = 1;
}

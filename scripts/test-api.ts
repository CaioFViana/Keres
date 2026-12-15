import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  type CoverageKind,
  coveragePercentage,
  mergeCoverage,
  mergeLcovReports,
  parseLcov,
  serializeLcov,
} from './lib/coverage';
import { repoRoot } from './lib/packages';
import { withComposeServices } from './lib/testInfra';

/**
 * The API's whole suite behind one command - unit, Postgres integration and SQLite integration
 * (the Vitest projects of `apps/api/vitest.config.ts`), run as three concurrent processes.
 *
 *   bun run test              apps/api's `test` script: the full suite, no coverage
 *   bun run test:coverage     the same run, with coverage
 *   bun scripts/test-api.ts --coverage -- <vitest args>
 *
 * In one Vitest process the projects execute one after another, so this wrapper spawns one
 * process per suite config and lets them overlap: each enforces its own floor over its own
 * report (`coverage-unit/`, `coverage-postgres/`, `coverage-sqlite/`), and with `--coverage` the
 * three reports are merged into `coverage/` and checked against the merged `api` floor - so no
 * suite can hide behind another's coverage, and the union still has a ratchet of its own. File
 * filters (anything after the script name) go to every project; a project a filter excludes
 * simply contributes nothing. The merged check only applies to an unfiltered run.
 *
 * The Postgres project needs `postgres-test` and its S3 suites need `s3-test`: brought up here
 * with docker compose and removed afterwards, unless `DATABASE_URL` already names the disposable
 * test database (a CI service), in which case compose is left alone.
 */

const apiDir = join(repoRoot, 'apps/api');
const rest = process.argv.slice(2);
const coverage = rest.includes('--coverage');
const passthrough = rest.filter((arg) => arg !== '--' && arg !== '--coverage');

const PROJECTS = [
  { name: 'unit', config: 'vitest.unit.config.ts', directory: 'coverage-unit' },
  { name: 'postgres', config: 'vitest.integration.config.ts', directory: 'coverage-postgres' },
  { name: 'sqlite', config: 'vitest.sqlite.config.ts', directory: 'coverage-sqlite' },
] as const;

function runProject(
  project: (typeof PROJECTS)[number],
): Promise<{ name: string; code: number; output: string }> {
  const { name } = project;
  return new Promise((resolveRun) => {
    // Each suite is its own config file, invoked directly: as `--project` runs of the root
    // config, Vitest would resolve one shared coverage directory for all three processes and
    // they would delete each other's temp reports. Separate invocations keep the per-project
    // reportsDirectory and thresholds of each config.
    const child = spawn(
      'bunx',
      [
        'vitest',
        'run',
        '--config',
        project.config,
        ...(coverage ? ['--coverage'] : []),
        ...passthrough,
      ],
      { cwd: apiDir },
    );
    let output = '';
    child.stdout?.on('data', (chunk) => {
      output += chunk;
      process.stdout.write(chunk);
    });
    child.stderr?.on('data', (chunk) => {
      output += chunk;
      process.stderr.write(chunk);
    });
    child.on('error', () => resolveRun({ name, code: 1, output }));
    child.on('close', (code) => resolveRun({ name, code: code ?? 1, output }));
  });
}

function mergeAndCheckMergedFloor(): number {
  const reports = PROJECTS.map((project) => parseLcov(repoRoot, 'apps/api', project.directory));
  if (reports.some((report) => report === null)) {
    console.error(
      'Merged coverage check needs every project report (coverage-unit, coverage-postgres, ' +
        'coverage-sqlite); a project produced none.',
    );
    return 1;
  }

  const merged = mergeLcovReports(reports);
  mkdirSync(resolve(apiDir, 'coverage'), { recursive: true });
  writeFileSync(resolve(apiDir, 'coverage', 'lcov.info'), serializeLcov(merged), 'utf8');

  const totals = mergeCoverage([merged]);
  const thresholds = (
    JSON.parse(readFileSync(resolve(repoRoot, 'scripts/coverage-thresholds.json'), 'utf8')) as {
      api: Record<CoverageKind, number>;
    }
  ).api;
  for (const kind of ['lines', 'functions', 'branches'] as const) {
    const value = coveragePercentage(totals, kind);
    if (value === null || value < thresholds[kind]) {
      console.error(
        `Merged ${kind} coverage ${value === null ? '—' : `${value.toFixed(1)}%`} is below the api floor ${thresholds[kind]}%.`,
      );
      return 1;
    }
  }
  return 0;
}

async function runAllProjects(): Promise<number> {
  const results = await Promise.all(PROJECTS.map((project) => runProject(project)));

  let exitCode = 0;
  for (const result of results) {
    // A filter that matches nothing in this project is not a failure (`vitest run <file>` in a
    // three-project world always excludes two of them).
    const excludedByFilter =
      passthrough.length > 0 && result.output.includes('No test files found');
    if (result.code !== 0 && !excludedByFilter) exitCode = 1;
  }

  if (exitCode === 0 && coverage && passthrough.length === 0) {
    exitCode = mergeAndCheckMergedFloor();
  }
  return exitCode;
}

// External only when the inherited URL is the disposable test database itself (a CI service):
// `bun run` loads the developer's `.env`, whose placeholder DATABASE_URL must not count - the
// suites replace it with the compose default anyway (see `apps/api/test/setup.ts`).
const external =
  process.env.DATABASE_URL !== undefined &&
  /^postgres(ql)?:\/\/[^/]+\/keres_test(\?|$)/.test(process.env.DATABASE_URL);

let exitCode: number;
try {
  exitCode = external
    ? await runAllProjects()
    : await withComposeServices(['postgres-test', 's3-test'], runAllProjects);
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  exitCode = 1;
}

process.exit(exitCode);

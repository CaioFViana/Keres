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
    child.on('error', (error) =>
      resolveRun({ name, code: 1, output: `${output}\n[spawn error] ${error.message}` }),
    );
    child.on('close', (code) => resolveRun({ name, code: code ?? 1, output }));
  });
}

function mergeAndCheckMergedFloor(): { code: number; detail: string } {
  const reports = PROJECTS.map((project) => parseLcov(repoRoot, 'apps/api', project.directory));
  if (reports.some((report) => report === null)) {
    const detail =
      'a project produced no coverage report (coverage-unit, coverage-postgres, coverage-sqlite)';
    console.error(`Merged coverage check needs every project report: ${detail}.`);
    return { code: 1, detail };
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
      const detail = `merged ${kind} coverage ${value === null ? '—' : `${value.toFixed(1)}%`} is below the api floor ${thresholds[kind]}%`;
      console.error(`${detail[0]!.toUpperCase()}${detail.slice(1)}.`);
      return { code: 1, detail };
    }
  }
  return { code: 0, detail: 'merged coverage above the api floor' };
}

interface ProjectResult {
  name: string;
  code: number;
  output: string;
}

interface ProjectSummary {
  name: string;
  status: 'passed' | 'failed' | 'excluded';
  code: number;
  counts: string | null;
  /** The exact lines worth searching for: which tests, files or coverage floors failed. */
  evidence: string[];
}

const EVIDENCE_LIMIT = 10;

function stripAnsi(text: string): string {
  return text.replace(/\x1b\[[0-9;]*m/g, '');
}

/**
 * One project's line in the final summary: its exit code, Vitest's own counts, and - when it
 * failed - the lines that say what failed. The three projects run concurrently into one log in
 * which a one-test failure scrolls minutes away; the summary at the end is the searchable part.
 */
function summarizeProject(result: ProjectResult, excludedByFilter: boolean): ProjectSummary {
  const text = stripAnsi(result.output);
  const countsLine = (label: string): string | null => {
    const matches = [...text.matchAll(new RegExp(`^\\s*${label}\\s+.*$`, 'gm'))];
    return matches.at(-1)?.[0].trim() ?? null;
  };
  const counts = [countsLine('Test Files'), countsLine('Tests')].filter(Boolean).join('; ');

  const evidence: string[] = [];
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (
      trimmed.includes('FAIL ') ||
      trimmed.includes('[spawn error]') ||
      /Coverage for .* does not meet/.test(trimmed)
    ) {
      evidence.push(trimmed);
    }
  }

  return {
    name: result.name,
    status: excludedByFilter ? 'excluded' : result.code === 0 ? 'passed' : 'failed',
    code: result.code,
    counts: counts || null,
    evidence: evidence.slice(0, EVIDENCE_LIMIT),
  };
}

function printSummary(
  summaries: ProjectSummary[],
  merged: { code: number; detail: string } | null,
): void {
  const width = Math.max(...PROJECTS.map((project) => project.name.length));
  console.log('\nAPI test summary');
  for (const summary of summaries) {
    const counts = summary.counts ? ` — ${summary.counts}` : '';
    if (summary.status === 'excluded') {
      console.log(`  ${summary.name.padEnd(width)}  no tests matched the filter${counts}`);
      continue;
    }
    const verdict = summary.status === 'passed' ? 'passed' : `FAILED (exit ${summary.code})`;
    console.log(`  ${summary.name.padEnd(width)}  ${verdict}${counts}`);
    for (const line of summary.evidence) console.log(`    ${line}`);
    if (summary.status === 'failed' && process.env.GITHUB_ACTIONS) {
      console.log(
        `::error title=API test project (${summary.name})::${summary.name} exited ${summary.code}${summary.counts ? `: ${summary.counts}` : ''}`,
      );
    }
  }
  if (merged) {
    console.log(
      `  ${'merged coverage'.padEnd(width)}  ${merged.code === 0 ? 'passed' : 'FAILED'} — ${merged.detail}`,
    );
    if (merged.code !== 0 && process.env.GITHUB_ACTIONS) {
      console.log(`::error title=API merged coverage::${merged.detail}`);
    }
  } else {
    console.log(
      `  ${'merged coverage'.padEnd(width)}  skipped (${passthrough.length > 0 ? 'filtered run' : 'a project failed'})`,
    );
  }
  const failed = summaries.filter((summary) => summary.status === 'failed');
  const failedCount = failed.length + (merged?.code === 1 ? 1 : 0);
  if (failedCount === 0) {
    console.log('Overall: PASSED');
  } else {
    const where = [
      ...failed.map((summary) => summary.name),
      ...(merged?.code === 1 ? ['merged coverage'] : []),
    ].join(', ');
    console.log(
      `Overall: FAILED — ${failedCount} of ${PROJECTS.length + 1} checks failed (${where})`,
    );
  }
}

async function runAllProjects(): Promise<number> {
  const results = await Promise.all(PROJECTS.map((project) => runProject(project)));

  const summaries = results.map((result) =>
    summarizeProject(
      result,
      // A filter that matches nothing in this project is not a failure (`vitest run <file>` in a
      // three-project world always excludes two of them).
      passthrough.length > 0 && result.output.includes('No test files found'),
    ),
  );

  let exitCode = summaries.some((summary) => summary.status === 'failed') ? 1 : 0;
  let merged: { code: number; detail: string } | null = null;
  if (exitCode === 0 && coverage && passthrough.length === 0) {
    merged = mergeAndCheckMergedFloor();
    exitCode = merged.code;
  }
  printSummary(summaries, merged);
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

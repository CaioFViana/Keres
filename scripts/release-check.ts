import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PACKAGES, repoRoot, run } from './lib/packages';
import {
  APP_JSON_FILE,
  APP_RELEASE_FILE,
  DESKTOP_NYMPH_CARGO_TOML_FILE,
  DESKTOP_NYMPH_TAURI_CONF_FILE,
  RELEASE_VERSIONS_FILE,
  assertSemver,
  readJson,
  readReleaseName,
  readReleasePhrase,
  readReleaseVersion,
  VERSIONED_JSON_FILES,
} from './lib/version';

/**
 * Everything that has to be in order before cutting a release.
 *
 *   bun run release:check        on your machine, before creating the tag
 *   bun run release:check --ci   in the release workflow, before any artifact is built
 *   bun run release:check --ci --only static|<package>
 *       one slice of that run, so the workflow can spread it over parallel jobs: `static` is what
 *       belongs to no package (translations, formatting, release versions, the repository's own
 *       scripts); a package name is that package's typecheck, lint and unit suites.
 *   bun run release:check --ci --only <package> --scripts typecheck,lint
 *       only those of the package's scripts, for the one package slow enough to be worth two jobs.
 *
 * The two modes differ in what makes sense where: on a machine formatting is applied and the
 * repository has to end up clean; in CI formatting is only checked (an automatic fix there
 * never becomes a commit) and the worktree is dirty on purpose, from the version the workflow
 * itself writes out of the tag. The suites are the same commands in both modes (each package's
 * `test:coverage`, databases included where a package needs them - its own command brings them
 * up); locally they run through the full report, in CI one package slice at a time.
 */
const ci = process.argv.includes('--ci');
const onlyIndex = process.argv.indexOf('--only');
const only = onlyIndex === -1 ? undefined : process.argv[onlyIndex + 1];
if (onlyIndex !== -1 && (!only || only.startsWith('--'))) {
  console.error('Usage: bun scripts/release-check.ts --ci --only <static|package>.');
  process.exit(1);
}
if (only && !ci) {
  console.error('--only is for the CI run: a local check runs everything.');
  process.exit(1);
}
if (only && only !== 'static' && !PACKAGES.some((pkg) => pkg.name === only)) {
  console.error(
    `Unknown slice "${only}": use "static" or a package (${PACKAGES.map((pkg) => pkg.name).join(', ')}).`,
  );
  process.exit(1);
}

const PACKAGE_SCRIPTS = ['typecheck', 'lint', 'test:coverage'];
const scriptsIndex = process.argv.indexOf('--scripts');
const scriptsArgument = scriptsIndex === -1 ? undefined : process.argv[scriptsIndex + 1];
const scripts = scriptsArgument ? scriptsArgument.split(',') : PACKAGE_SCRIPTS;
if (scriptsIndex !== -1 && (!only || only === 'static')) {
  console.error(
    '--scripts goes with a package: bun scripts/release-check.ts --ci --only <package>.',
  );
  process.exit(1);
}
const unknownScript = scripts.find((script) => !PACKAGE_SCRIPTS.includes(script));
if (unknownScript) {
  console.error(`Unknown script "${unknownScript}": use ${PACKAGE_SCRIPTS.join(', ')}.`);
  process.exit(1);
}

interface Step {
  title: string;
  execute: () => void;
}

function verifyReleaseVersions(): void {
  const rootVersion = readJson<{ version: string }>('package.json').version;
  assertSemver(rootVersion);
  const mismatches: string[] = [];

  for (const relativePath of VERSIONED_JSON_FILES) {
    const version = readJson<{ version?: string }>(relativePath).version;
    if (version !== rootVersion) mismatches.push(`${relativePath}: ${version ?? '<missing>'}`);
  }

  const expoVersion = readJson<{ expo?: { version?: string } }>(APP_JSON_FILE).expo?.version;
  if (expoVersion !== rootVersion)
    mismatches.push(`${APP_JSON_FILE}: ${expoVersion ?? '<missing>'}`);

  // The Tauri shell declares its version outside package.json too; `version:set` stamps both.
  const cargoToml = readFileSync(join(repoRoot, DESKTOP_NYMPH_CARGO_TOML_FILE), 'utf8');
  const cargoVersion = /^version\s*=\s*"([^"]+)"/m.exec(cargoToml)?.[1];
  if (cargoVersion !== rootVersion)
    mismatches.push(`${DESKTOP_NYMPH_CARGO_TOML_FILE}: ${cargoVersion ?? '<missing>'}`);

  const tauriConfVersion = readJson<{ version?: string }>(DESKTOP_NYMPH_TAURI_CONF_FILE).version;
  if (tauriConfVersion !== rootVersion)
    mismatches.push(`${DESKTOP_NYMPH_TAURI_CONF_FILE}: ${tauriConfVersion ?? '<missing>'}`);

  const releaseVersion = readReleaseVersion();
  if (releaseVersion !== rootVersion)
    mismatches.push(`${APP_RELEASE_FILE}: ${releaseVersion ?? '<missing>'}`);

  if (mismatches.length) {
    throw new Error(
      `Versions out of sync; package.json is the anchor (${rootVersion}):\n${mismatches
        .map((mismatch) => `- ${mismatch}`)
        .join('\n')}\nRun "bun run version:set ${rootVersion} <release name>" to align them.`,
    );
  }

  console.log(`Versions aligned at ${rootVersion}.`);
}

/**
 * The numbers a release bumps by hand.
 *
 * They cannot be checked *against* anything - only a person knows whether this release changed the
 * export format or the wire - so this step reads them out and asks. The failure it exists to catch
 * is the silent one: shipping a schema change without bumping the protocol leaves the version gate
 * refusing nobody, and shipping an export change without bumping the format leaves older Keres
 * importing a package it cannot read.
 */
function reportReleaseVersions(): void {
  const source = readFileSync(join(repoRoot, RELEASE_VERSIONS_FILE), 'utf8');
  const read = (name: string) =>
    new RegExp(`export const ${name} = (\\d+);`).exec(source)?.[1] ?? '<missing>';

  const phrase = readReleasePhrase()?.trim();
  if (!phrase) {
    throw new Error(
      `The release phrase is missing from ${APP_RELEASE_FILE}: the credits screen would ship an empty quote.`,
    );
  }
  console.log(`  Release: ${readReleaseName()} - "${phrase}"`);

  console.log(`  Story export format: ${read('CURRENT_STORY_FORMAT_VERSION')}`);
  console.log(
    `  Sync protocol: ${read('SYNC_PROTOCOL_VERSION')} (oldest served: ${read('MIN_SUPPORTED_SYNC_PROTOCOL')})`,
  );
  console.log(
    '  Bump these in `packages/shared/metadata/ReleaseVersions.ts` if this release changed the\n' +
      '  export package or what travels over sync. Nothing else will notice if you do not.',
  );
}

function verifyCleanWorktree(): void {
  const status = spawnSync('git', ['status', '--porcelain'], { cwd: repoRoot, encoding: 'utf8' });
  if (status.error) throw status.error;
  if (status.stdout.trim()) {
    throw new Error(`The repository is not clean after the checks:\n${status.stdout.trim()}`);
  }
  console.log('Clean worktree.');
}

function runScript(script: string, args: string[] = []): void {
  const code = run('bun', ['run', script, ...args]);
  if (code !== 0) throw new Error(`"${script}" failed (exit code ${code}).`);
}

function runFile(file: string, args: string[]): void {
  const code = run('bun', [file, ...args]);
  if (code !== 0) throw new Error(`"${file} ${args.join(' ')}" failed (exit code ${code}).`);
}

/** Checks that the release file exists and is readable before anything expensive runs. */
function verifyReleaseFileReadable(): void {
  readFileSync(join(repoRoot, APP_RELEASE_FILE), 'utf8');
}

const translations: Step = { title: 'Translations', execute: () => runScript('locales:audit') };
const formatting: Step = {
  title: ci ? 'Formatting (check only)' : 'Formatting',
  execute: () => runScript(ci ? 'format:check' : 'format'),
};
const releaseVersions: Step = {
  title: 'Release versions',
  execute: () => {
    verifyReleaseFileReadable();
    verifyReleaseVersions();
    reportReleaseVersions();
  },
};

const everything: Step[] = [
  translations,
  { title: 'Typecheck', execute: () => runScript('typecheck') },
  { title: 'Lint', execute: () => runScript('lint') },
  formatting,
  releaseVersions,
  ...(ci ? [] : [{ title: 'Worktree', execute: verifyCleanWorktree }]),
  {
    title: ci ? 'Unit tests and coverage' : 'Test and coverage report',
    execute: () => runScript(ci ? 'test:coverage' : 'test:report'),
  },
];

/** What belongs to no package, so it runs once however many packages there are. */
const staticSlice: Step[] = [
  translations,
  formatting,
  releaseVersions,
  { title: 'Repository scripts typecheck', execute: () => runScript('typecheck:scripts') },
];

/** One package's share of the CI run: the same scripts the full run goes through, filtered. */
const packageSlice = (name: string): Step[] =>
  scripts.map((script) => ({
    title: `${name}: ${script}`,
    execute: () => runFile('scripts/run-all.ts', [script, '--only', name]),
  }));

const steps: Step[] = !only ? everything : only === 'static' ? staticSlice : packageSlice(only);

try {
  steps.forEach((step, index) => {
    console.log(`\n[${index + 1}/${steps.length}] ${step.title}`);
    step.execute();
  });
  console.log('\nRelease check finished with nothing pending.');
} catch (error) {
  console.error(`\nRelease check failed: ${error instanceof Error ? error.message : error}`);
  process.exit(1);
}

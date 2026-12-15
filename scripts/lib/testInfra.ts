import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { repoRoot } from './packages';

/**
 * The disposable test infrastructure's lifecycle, shared by the suites that need real databases
 * (the API and the Charon Postgres/MySQL adapters): `apps/api/docker-compose.test.yml` up before
 * the run, down after it - the services this call started, and only those.
 *
 * A suite that already finds every service healthy (an operator's `up -d`, or an external mode
 * decided by the caller) leaves them alone: the lifecycle is only ours when we started it.
 */

export const TEST_COMPOSE_FILE = join(repoRoot, 'apps/api/docker-compose.test.yml');

function spawnAndCollect(
  command: string,
  args: string[],
  options: { cwd?: string; env?: NodeJS.ProcessEnv; inherit?: boolean } = {},
): Promise<{ code: number; output: string }> {
  return new Promise((resolveRun) => {
    const child = spawn(command, args, {
      cwd: options.cwd ?? repoRoot,
      env: options.env ?? process.env,
      stdio: options.inherit ? 'inherit' : ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    if (!options.inherit) {
      child.stdout?.on('data', (chunk) => {
        output += chunk;
      });
      child.stderr?.on('data', (chunk) => {
        output += chunk;
      });
    }
    child.on('error', () => resolveRun({ code: 1, output }));
    child.on('close', (code) => resolveRun({ code: code ?? 1, output }));
  });
}

/** Runs a command inheriting the terminal. Returns the exit code. */
export function runCommand(
  command: string,
  args: string[],
  cwd = repoRoot,
  env: NodeJS.ProcessEnv = process.env,
): Promise<number> {
  return spawnAndCollect(command, args, { cwd, env, inherit: true }).then((result) => result.code);
}

const compose = (args: string[]) =>
  spawnAndCollect('docker', ['compose', '-f', TEST_COMPOSE_FILE, ...args]);

/** Which of these compose services are already up and healthy (empty when Docker is unreachable). */
async function healthyServices(services: string[]): Promise<Set<string>> {
  const { code, output } = await compose(['ps', '--format', 'json']);
  const healthy = new Set<string>();
  if (code !== 0) return healthy;

  let rows: { Service?: string; State?: string; Health?: string }[];
  try {
    const text = output.trim();
    rows = text.startsWith('[')
      ? JSON.parse(text)
      : text
          .split(/\r?\n/)
          .filter(Boolean)
          .map((line) => JSON.parse(line));
  } catch {
    return healthy;
  }
  for (const row of rows) {
    if (
      row.Service &&
      services.includes(row.Service) &&
      row.State === 'running' &&
      row.Health === 'healthy'
    ) {
      healthy.add(row.Service);
    }
  }
  return healthy;
}

/**
 * Runs `run` with the given compose services healthy, starting the missing ones and removing
 * exactly those afterwards (services that were already up are left alone). Throws when Docker or
 * compose cannot bring them up.
 */
export async function withComposeServices(
  services: string[],
  run: () => Promise<number>,
): Promise<number> {
  const alreadyUp = await healthyServices(services);
  const started = services.filter((service) => !alreadyUp.has(service));

  if (started.length > 0) {
    const up = await compose(['up', '-d', '--wait', ...started]);
    if (up.code !== 0) {
      throw new Error(
        `Could not start the test services (${started.join(', ')}) with docker compose. ` +
          `Is Docker running? Start them by hand with:\n  docker compose -f apps/api/docker-compose.test.yml up -d ${started.join(' ')}`,
      );
    }
  }

  try {
    return await run();
  } finally {
    if (started.length > 0) {
      // `rm -f` alone refuses running containers (and exits 0), so stop first.
      await compose(['stop', ...started]);
      await compose(['rm', '-f', ...started]);
    }
  }
}

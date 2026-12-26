import { randomBytes } from 'node:crypto';
import { rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';

/**
 * The machinery under `scripts/age-verification-local.ts`: HTTP exchanges with the answers read
 * as data, process launching and stopping, and port picking. Nothing here knows about the
 * verification flow itself - the drive steps live in `./drive`.
 */

const FORBIDDEN_PORTS = [3000, 3101, 3300];
export const LOOPBACK_HOSTS = ['127.0.0.1', 'localhost', '[::1]'];

/** A 1x1 PNG: a real image by its bytes, which is all the service checks (JPEG, PNG or WebP are accepted). */
export const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);
/** What the reviewer types for the approval. The same triple is used twice, to prove the duplicate check. */
export const IDENTITY = { name: 'Maria Exemplo Teste', kind: 'rg', number: '12.345.678-9' };
export const ADULT_BIRTH_DATE = '1990-05-17';

/** The reviewer's login for this run; the password is random and only printed in the interactive mode. */
export const REVIEWER_NAME = `reviewer-${randomBytes(4).toString('hex')}`;
export const REVIEWER_PASSWORD = randomBytes(18).toString('base64url');
export const ROOT_USERNAME = 'root';

export const secret = (): string => randomBytes(32).toString('base64url');
export const ROOT_PASSWORD = secret();
export const suffix = (): string => randomBytes(4).toString('hex');
export const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

export type Json = Record<string, unknown>;
const isRecord = (value: unknown): value is Json => typeof value === 'object' && value !== null;
/** A field of a parsed answer, or undefined: the answers are read as data, never trusted to have a shape. */
export function dig(value: unknown, ...path: string[]): unknown {
  let current: unknown = value;
  for (const key of path) current = isRecord(current) ? current[key] : undefined;
  return current;
}

export function expect(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

export interface Options {
  token?: string;
  cookie?: string;
  json?: unknown;
  form?: Record<string, string>;
  multipart?: FormData;
  accept?: string;
}

export interface Answer {
  status: number;
  headers: Headers;
  bytes: Buffer;
  text: string;
  body: unknown;
}

/**
 * One HTTP exchange. Redirects are not followed: the reviewer pages answer a post with a redirect, and that answer is
 * what the drive checks.
 */
export async function send(method: string, url: string, options: Options = {}): Promise<Answer> {
  const headers = new Headers();
  if (options.token) headers.set('authorization', `Bearer ${options.token}`);
  if (options.cookie) headers.set('cookie', options.cookie);
  if (options.accept) headers.set('accept', options.accept);
  let body: string | FormData | undefined;
  if (options.json !== undefined) {
    headers.set('content-type', 'application/json');
    body = JSON.stringify(options.json);
  } else if (options.form) {
    headers.set('content-type', 'application/x-www-form-urlencoded');
    body = new URLSearchParams(options.form).toString();
  } else if (options.multipart) {
    body = options.multipart;
  }
  const response = await fetch(url, {
    method,
    headers,
    body,
    redirect: 'manual',
    signal: AbortSignal.timeout(15_000),
  });
  const bytes = Buffer.from(await response.arrayBuffer());
  const text = bytes.toString('utf8');
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = undefined;
  }
  return { status: response.status, headers: response.headers, bytes, text, body: parsed };
}

/** The `keres_review_session` cookie of an answer, ready to be sent back as a `Cookie` header. */
export function sessionCookieOf(answer: Answer): string | undefined {
  for (const line of answer.headers.getSetCookie()) {
    const pair = line.split(';')[0] ?? '';
    if (pair.startsWith('keres_review_session=')) return pair;
  }
  return undefined;
}

/** Polls until `attempt` returns a value. Fails when the time runs out. */
export async function poll<T>(
  what: string,
  attempt: () => Promise<T | undefined>,
  timeoutMs: number,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await attempt();
    if (value !== undefined) return value;
    if (Date.now() >= deadline) {
      throw new Error(`${what} did not happen within ${Math.round(timeoutMs / 1000)} s`);
    }
    await sleep(1000);
  }
}

// --- processes ---------------------------------------------------------------

export interface Child {
  name: string;
  proc: ReturnType<typeof Bun.spawn>;
  recent: string[];
  done: boolean;
}

export interface ProcessHost {
  launch(name: string, cwd: string, args: string[], env: Record<string, string>): Child;
  stopAll(code: number): Promise<never>;
  abort(message: string): Promise<never>;
  waitFor(url: string, what: string, child: Child): Promise<void>;
}

/**
 * Owns every child this script starts. Only handles returned by `launch` are ever stopped:
 * never a process by name. `verbose` keeps the children's logs on the console (interactive
 * mode); in a drive they stay quiet and are printed only when a step fails.
 */
export function createProcessHost(options: {
  repo: string;
  workDir: string;
  verbose: boolean;
}): ProcessHost {
  const children: Child[] = [];
  let stopping = false;

  async function stopAll(code: number): Promise<never> {
    if (stopping) return new Promise<never>(() => undefined);
    stopping = true;
    for (const child of children) if (!child.done) child.proc.kill();
    await Promise.race([
      Promise.allSettled(children.map((child) => child.proc.exited)),
      sleep(5000),
    ]);
    try {
      rmSync(options.workDir, { recursive: true, force: true });
    } catch {
      // A database file may still be closing; the OS temp folder is cleaned up later.
    }
    process.exit(code);
  }

  async function abort(message: string): Promise<never> {
    console.error(`ERROR: ${message}`);
    if (!options.verbose) {
      for (const child of children) {
        if (child.recent.length === 0) continue;
        console.error(`--- last lines of ${child.name} ---`);
        for (const line of child.recent.slice(-15)) console.error(`  ${line}`);
      }
    }
    return stopAll(1);
  }

  function launch(name: string, cwd: string, args: string[], env: Record<string, string>): Child {
    const proc = Bun.spawn(['bun', 'run', ...args], {
      cwd: join(options.repo, cwd),
      env: { ...process.env, ...env },
      stdin: 'ignore',
      stdout: 'pipe',
      stderr: 'pipe',
    });
    const child: Child = { name, proc, recent: [], done: false };
    children.push(child);
    const read = async (stream: ReadableStream<Uint8Array>) => {
      const decoder = new TextDecoder();
      for await (const chunk of stream) {
        for (const line of decoder.decode(chunk).split('\n')) {
          if (!line.trim()) continue;
          child.recent.push(line);
          if (child.recent.length > 40) child.recent.shift();
          if (options.verbose) console.log(`[${name}] ${line}`);
        }
      }
    };
    void read(proc.stdout as ReadableStream<Uint8Array>);
    void read(proc.stderr as ReadableStream<Uint8Array>);
    void proc.exited.then((code) => {
      child.done = true;
      if (!stopping) void abort(`${name} stopped on its own (exit ${code}).`);
    });
    return child;
  }

  async function waitFor(url: string, what: string, child: Child): Promise<void> {
    for (let attempt = 0; attempt < 90; attempt += 1) {
      if (child.done) await abort(`${what} stopped before it answered.`);
      try {
        const response = await fetch(url, { signal: AbortSignal.timeout(2000) });
        if (response.ok) return;
      } catch {
        // Not up yet.
      }
      await sleep(500);
    }
    await abort(`${what} did not answer at ${url}.`);
  }

  return { launch, stopAll, abort, waitFor };
}

/** Creates the reviewer through the service's own CLI, in the database the service will read. */
export async function createReviewer(
  host: ProcessHost,
  repo: string,
  env: Record<string, string>,
): Promise<void> {
  const proc = Bun.spawn(['bun', 'run', 'src/cli/addReviewer.ts', REVIEWER_NAME], {
    cwd: join(repo, 'apps/verification'),
    env: { ...process.env, ...env, REVIEWER_PASSWORD },
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const [out, err] = await Promise.all([
    new Response(proc.stdout as ReadableStream).text(),
    new Response(proc.stderr as ReadableStream).text(),
  ]);
  const code = await proc.exited;
  if (code !== 0)
    await host.abort(`the reviewer could not be created (exit ${code}): ${(err || out).trim()}`);
}

// --- ports -------------------------------------------------------------------

function portFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = createServer();
    server.once('error', () => resolve(false));
    server.listen({ port, host: '127.0.0.1' }, () => server.close(() => resolve(true)));
  });
}

/**
 * The port named by `variable` when it is set (and must be free), else the first free one from `first` on. Ports the
 * developer's own servers use are never taken.
 */
export async function pickPort(variable: string, first: number, taken: number[]): Promise<number> {
  const override = process.env[variable];
  const candidates = override
    ? [Number(override)]
    : Array.from({ length: 50 }, (_, index) => first + index);
  for (const port of candidates) {
    if (!Number.isInteger(port) || port < 1024 || port > 65535) {
      throw new Error(`${variable} must be a port number.`);
    }
    if (FORBIDDEN_PORTS.includes(port) || taken.includes(port)) {
      if (override) throw new Error(`${variable}=${port} is reserved for another server.`);
      continue;
    }
    if (await portFree(port)) return port;
    if (override) throw new Error(`${variable}=${port} is taken.`);
  }
  throw new Error(`No free port from ${first} for ${variable}.`);
}

export interface Urls {
  /** Empty in `manual` mode: there is no verification service to address. */
  verify: string;
  api: string;
}

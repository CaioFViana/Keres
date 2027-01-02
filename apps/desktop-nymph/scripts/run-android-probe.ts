/**
 * Runs the OPFS probe APK on a connected Android emulator or device, twice, and verifies the
 * capabilities the client's SQLite web driver depends on. Used by the `nymph-android-probe` CI
 * job; locally the emulator/device must already be connected to `adb`.
 *
 *   bun apps/desktop-nymph/scripts/run-android-probe.ts [path/to/app-universal-debug.apk]
 *
 * The probe is built with `--features spike-probe` and
 * `--config probe/tauri.probe.conf.json` (see probe/README.md). Debug builds are debuggable, so
 * the result file is read with `adb shell run-as` from the app's private data directory.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const probeDir = join(root, 'probe');
const resultFile = join(probeDir, 'android-result.json');
const defaultApk = join(
  root,
  'src-tauri',
  'gen',
  'android',
  'app',
  'build',
  'outputs',
  'apk',
  'universal',
  'debug',
  'app-universal-debug.apk',
);
const apk = resolve(process.argv[2] ?? defaultApk);
const APP_ID = 'me.keres.desktop';
const ACTIVITY = `${APP_ID}/me.keres.desktop.MainActivity`;
const PROBE_FILE = 'keres-opfs-probe.json';
const PROBE_TIMEOUT_MS = 180_000;

type ProbeResult = {
  href?: unknown;
  origin?: unknown;
  probeError?: unknown;
  probeTimeout?: unknown;
  probeDone?: unknown;
  probeProgress?: unknown;
  probeErrors?: unknown;
  probeDiagnostic?: unknown;
  crossOriginIsolated?: unknown;
  sharedArrayBufferType?: unknown;
  wasmCompile?: unknown;
  storageError?: unknown;
  bridgeError?: unknown;
  bridges?: Record<string, unknown>;
  deepRouteFetch?: {
    status?: unknown;
    contentType?: unknown;
    coop?: unknown;
    coep?: unknown;
    dip?: unknown;
  } | null;
  deepRouteError?: unknown;
  worker?: {
    getDirectoryType?: unknown;
    createSyncAccessHandleType?: unknown;
    previousRunCount?: number | null;
    wroteRunCount?: number;
    timeout?: boolean;
    error?: string;
    bigFile?:
      | {
          declaredSize?: number;
          actualSize?: number;
          firstBytes?: number[];
          lastBytes?: number[];
        }
      | null
      | undefined;
  };
};

function adb(
  args: string[],
  options: { allowFailure?: boolean } = {},
): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync('adb', args, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  if (result.error) throw result.error;
  if (result.status !== 0 && !options.allowFailure) {
    throw new Error(
      `adb ${args.join(' ')} failed (${result.status}): ${result.stderr || result.stdout}`,
    );
  }
  return { status: result.status, stdout: result.stdout ?? '', stderr: result.stderr ?? '' };
}

async function sleep(ms: number): Promise<void> {
  await new Promise((resolvePromise) => setTimeout(resolvePromise, ms));
}

async function waitForBoot(): Promise<void> {
  adb(['wait-for-device']);
  for (let attempt = 0; attempt < 120; attempt += 1) {
    const completed = adb(['shell', 'getprop', 'sys.boot_completed'], { allowFailure: true });
    if (completed.stdout.trim() === '1') return;
    await sleep(2000);
  }
  throw new Error('Android emulator did not finish booting.');
}

function readProbeResult(): ProbeResult | null {
  const result = adb(['shell', 'run-as', APP_ID, 'cat', PROBE_FILE], { allowFailure: true });
  if (result.status !== 0) return null;
  const text = result.stdout.trim();
  if (!text) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
    // Tolerate a legacy probe that wrote the JSON text as a JSON string.
    if (typeof parsed === 'string') parsed = JSON.parse(parsed) as unknown;
  } catch {
    throw new Error(`The probe wrote unreadable JSON: ${text.slice(0, 2000)}`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`The probe wrote unexpected JSON (expected an object): ${text.slice(0, 500)}`);
  }
  return parsed as ProbeResult;
}

function logcatTail(): string {
  return adb(['logcat', '-d', '-t', '200'], { allowFailure: true }).stdout;
}

async function runOnce(label: string): Promise<ProbeResult> {
  adb(['shell', 'run-as', APP_ID, 'rm', '-f', PROBE_FILE], { allowFailure: true });
  adb(['shell', 'am', 'force-stop', APP_ID], { allowFailure: true });
  const started = adb(['shell', 'am', 'start', '-W', '-n', ACTIVITY], { allowFailure: true });
  if (started.status !== 0) {
    throw new Error(`Could not launch ${ACTIVITY} (${label}): ${started.stderr || started.stdout}`);
  }
  const deadline = Date.now() + PROBE_TIMEOUT_MS;
  let missingPolls = 0;
  while (Date.now() < deadline) {
    const result = readProbeResult();
    if (result) return result;
    const pid = adb(['shell', 'pidof', APP_ID], { allowFailure: true }).stdout.trim();
    if (pid) {
      missingPolls = 0;
    } else {
      missingPolls += 1;
      if (missingPolls >= 3) {
        const late = readProbeResult();
        if (late) return late;
        throw new Error(
          `The probe process exited without writing ${PROBE_FILE} during the ${label}.\nLast logcat:\n${logcatTail()}`,
        );
      }
    }
    await sleep(2000);
  }
  throw new Error(
    `The probe did not write ${PROBE_FILE} during the ${label} within ${PROBE_TIMEOUT_MS / 1000}s.\nLast logcat:\n${logcatTail()}`,
  );
}

function bytesAre(values: unknown, expected: number): boolean {
  return Array.isArray(values) && values.length > 0 && values.every((value) => value === expected);
}

function validate(first: ProbeResult, second: ProbeResult): string[] {
  const failures: string[] = [];
  const check = (condition: boolean, message: string): void => {
    if (!condition) failures.push(message);
  };
  for (const [label, result] of [
    ['first launch', first],
    ['second launch', second],
  ] as const) {
    const diagnostic = JSON.stringify({
      probeError: result.probeError,
      probeTimeout: result.probeTimeout,
      probeProgress: result.probeProgress,
      probeErrors: result.probeErrors,
      probeDiagnostic: result.probeDiagnostic,
    });
    check(
      result.probeError === undefined && result.probeTimeout === undefined,
      `${label}: probe failed before completing (${diagnostic})`,
    );
    check(result.crossOriginIsolated === true, `${label}: crossOriginIsolated is not true`);
    check(
      result.sharedArrayBufferType === 'function',
      `${label}: SharedArrayBuffer is unavailable`,
    );
    check(result.wasmCompile === 'ok', `${label}: WebAssembly compilation failed`);
    for (const bridge of ['keresMedia', 'keresAuth', 'keresNotify']) {
      check(
        result.bridges?.[bridge] === 'object',
        `${label}: bridge ${bridge} is missing (${String(result.bridges?.[bridge])})`,
      );
    }
    check(
      result.deepRouteFetch?.status === 200,
      `${label}: deep route fetch failed (${String(result.deepRouteFetch?.status ?? result.deepRouteError)})`,
    );
    check(
      result.deepRouteFetch?.coop === 'same-origin' &&
        result.deepRouteFetch?.coep === 'require-corp',
      `${label}: COOP/COEP headers missing on the app origin`,
    );
    check(
      result.deepRouteFetch?.dip === 'isolate-and-require-corp',
      `${label}: Document-Isolation-Policy header missing on the app origin`,
    );
    const worker = result.worker;
    check(worker !== undefined, `${label}: worker result missing`);
    if (worker) {
      check(!worker.timeout, `${label}: OPFS worker timed out`);
      check(!worker.error, `${label}: OPFS worker error: ${worker.error}`);
      check(
        worker.getDirectoryType === 'function',
        `${label}: navigator.storage.getDirectory unavailable in the worker`,
      );
      check(
        worker.createSyncAccessHandleType === 'function',
        `${label}: createSyncAccessHandle unavailable in the worker`,
      );
      const big = worker.bigFile;
      const bigSize = 12 * 1024 * 1024;
      check(
        big?.actualSize === bigSize,
        `${label}: 12 MiB write reported size ${String(big?.actualSize)}`,
      );
      check(
        bytesAre(big?.firstBytes, 0xab) && bytesAre(big?.lastBytes, 0xab),
        `${label}: 12 MiB write bytes did not round-trip`,
      );
    }
  }
  check(
    typeof first.worker?.wroteRunCount === 'number' &&
      second.worker?.previousRunCount === first.worker.wroteRunCount,
    `relaunch persistence failed: first wrote ${String(first.worker?.wroteRunCount)}, second read ${String(second.worker?.previousRunCount)}`,
  );
  return failures;
}

async function main(): Promise<void> {
  await waitForBoot();
  adb(['install', '-r', apk]);
  adb(['logcat', '-c'], { allowFailure: true });
  const first = await runOnce('first launch');
  const second = await runOnce('second launch');
  const output = { platform: 'android', measuredAt: new Date().toISOString(), first, second };
  mkdirSync(probeDir, { recursive: true });
  writeFileSync(resultFile, `${JSON.stringify(output, null, 2)}\n`);
  console.log(`Wrote ${resultFile}`);
  const failures = validate(first, second);
  if (failures.length > 0) {
    console.error(`Android OPFS probe FAILED:\n- ${failures.join('\n- ')}`);
    process.exit(1);
  }
  console.log(
    'Android OPFS probe passed: crossOriginIsolated, SharedArrayBuffer, sync access handle, 12 MiB write and relaunch persistence.',
  );
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});

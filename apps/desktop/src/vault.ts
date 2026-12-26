import { app, safeStorage } from 'electron';
import * as fs from 'fs/promises';
import * as path from 'path';
import { logger } from './logger';
import { isTrustedRendererUrl } from './security';

export type TokenPair = { accessToken: string; refreshToken: string };
export type EncryptedTokenVault = Record<string, string>;

// Resolved per call, not at module load: `userData` follows the app name, which main.ts sets
// before anything here may run (see the setName comment there).
const authVaultFile = () => path.join(app.getPath('userData'), 'auth-vault.json');

export function isTrustedRenderer(event: Electron.IpcMainInvokeEvent): boolean {
  return isTrustedRendererUrl(event.senderFrame?.url);
}

export function assertTrustedRenderer(event: Electron.IpcMainInvokeEvent): void {
  if (!isTrustedRenderer(event)) throw new Error('Unauthorized IPC sender.');
}

export async function secureStorageAvailable(): Promise<boolean> {
  if (!(await safeStorage.isAsyncEncryptionAvailable())) return false;
  // Electron exposes the synchronous backend name for AppImage-style environments.
  // Flatpak uses the Secret portal through the asynchronous API instead.
  return (
    process.platform !== 'linux' ||
    Boolean(process.env.FLATPAK_ID) ||
    safeStorage.getSelectedStorageBackend() !== 'basic_text'
  );
}

export async function readAuthVault(): Promise<EncryptedTokenVault> {
  try {
    return JSON.parse(await fs.readFile(authVaultFile(), 'utf8')) as EncryptedTokenVault;
  } catch (error: unknown) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {};
    throw error;
  }
}

export async function writeAuthVault(vault: EncryptedTokenVault): Promise<void> {
  // A unique name per write: two concurrent calls (say, `saveTokens` for one server and
  // `auth:remove` for another, fired close enough together) sharing the same `.tmp` made the second
  // `rename` fail with ENOENT - the first one had already consumed (moved) the temporary file.
  const vaultFile = authVaultFile();
  const tempPath = `${vaultFile}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`;
  await fs.mkdir(path.dirname(vaultFile), { recursive: true });
  await fs.writeFile(tempPath, JSON.stringify(vault), { mode: 0o600 });
  await fs.rename(tempPath, vaultFile);
}

/**
 * Serialises every read-modify-write of the vault. Unique temporary file names (above) already
 * avoid the `rename` collision, but two concurrent calls could still step on each other another
 * way: each one reads the whole vault, changes only its own entry, and writes the whole vault
 * back - without this, the second write to finish overwrote the entire file with a copy that did
 * not have the first one's change (a silent "lost update", with no error in the log).
 */
let vaultQueue: Promise<unknown> = Promise.resolve();

export function withVaultLock<T>(task: () => Promise<T>): Promise<T> {
  const result = vaultQueue.then(task, task);
  vaultQueue = result.catch(() => undefined);
  return result;
}

/**
 * Every write to the vault still running. The app can be closed in the middle of one (the window shut right
 * after a login or a sign-out), and what the process had not yet written to the vault is gone with it: the
 * quit waits for these (see `handleBeforeQuit`).
 */
const pendingVaultWork = new Set<Promise<unknown>>();

export function trackVaultWork<T>(work: Promise<T>): Promise<T> {
  pendingVaultWork.add(work);
  const done = () => {
    pendingVaultWork.delete(work);
  };
  work.then(done, done);
  return work;
}

/** Resolves once the vault writes in flight have landed, or after `timeoutMs` - a quit must not hang on a disk. */
export async function flushVaultWrites(timeoutMs = 3000): Promise<void> {
  if (pendingVaultWork.size === 0) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, timeoutMs);
  });
  await Promise.race([Promise.allSettled([...pendingVaultWork]), timeout]);
  clearTimeout(timer);
}

let quitFlushed = false;

/**
 * Holds the first quit until the vault writes in flight have landed, then quits again. The second pass goes
 * straight through. Exported so the test can drive it without Electron's event loop.
 */
export function handleBeforeQuit(event: { preventDefault: () => void }): void {
  if (quitFlushed || pendingVaultWork.size === 0) return;
  event.preventDefault();
  quitFlushed = true;
  void flushVaultWrites().finally(() => app.quit());
}

/** Test seam: lets a quit be held again after one went through. */
export function resetQuitFlushForTests(): void {
  quitFlushed = false;
}

let signalQuitInitiated = false;

/**
 * Graceful shutdown for OS signals (Ctrl+C in a terminal, SIGTERM from systemd/Docker).
 *
 * Registering any `process.on('SIGINT')` listener replaces Node's default "die with the
 * signal" behavior, so without this the process never reaches `before-quit` and the vault
 * flush in `handleBeforeQuit` is skipped. Routing the first signal through `app.quit()`
 * keeps that flush: `before-quit` fires, pending vault writes land (up to 3s), then the app
 * exits normally. A second signal while the first is still being handled forces an
 * immediate exit instead of hanging on a stuck disk write. Exported so tests can drive it.
 */
export function handleProcessSignal(signal: 'SIGINT' | 'SIGTERM'): void {
  if (signalQuitInitiated) {
    logger.info(`[desktop] received a second ${signal}, exiting immediately.`);
    app.exit(1);
    return;
  }
  signalQuitInitiated = true;
  logger.info(`[desktop] received ${signal}, quitting gracefully.`);
  app.quit();
}

/** Named listeners so tests can assert the wiring and remove them from the real process. */
export function handleSigint(): void {
  handleProcessSignal('SIGINT');
}

/** Named listeners so tests can assert the wiring and remove them from the real process. */
export function handleSigterm(): void {
  handleProcessSignal('SIGTERM');
}

type SignalTarget = {
  on(event: 'SIGINT' | 'SIGTERM', listener: () => void): unknown;
};

/** Wires both signals to the graceful shutdown above. The target is injectable for tests. */
export function registerProcessSignalHandlers(target: SignalTarget = process): void {
  target.on('SIGINT', handleSigint);
  target.on('SIGTERM', handleSigterm);
}

/** Test seam: lets a signal quit be initiated again after one went through. */
export function resetSignalShutdownForTests(): void {
  signalQuitInitiated = false;
}

import { app, safeStorage } from 'electron';
import * as fs from 'fs/promises';
import * as path from 'path';

export type TokenPair = { accessToken: string; refreshToken: string };
export type EncryptedTokenVault = Record<string, string>;

// Resolved per call, not at module load: `userData` follows the app name, which main.ts sets
// before anything here may run (see the setName comment there).
const authVaultFile = () => path.join(app.getPath('userData'), 'auth-vault.json');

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

/** How many vault writes are still in flight - the quit hold in `lifecycle.ts` only waits when there are any. */
export function pendingVaultWorkCount(): number {
  return pendingVaultWork.size;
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

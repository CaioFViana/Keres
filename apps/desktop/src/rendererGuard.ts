import { isTrustedRendererUrl } from './security';

/**
 * The one guard every IPC channel runs first: only the app's own `app://app/...` page may talk
 * to the main process. Kept out of the vault modules so an IPC handler imports its guard from
 * the guard's module, not from a token store it otherwise has nothing to do with.
 */
export function isTrustedRenderer(event: Electron.IpcMainInvokeEvent): boolean {
  return isTrustedRendererUrl(event.senderFrame?.url);
}

export function assertTrustedRenderer(event: Electron.IpcMainInvokeEvent): void {
  if (!isTrustedRenderer(event)) throw new Error('Unauthorized IPC sender.');
}

import { Notification, ipcMain } from 'electron';
import { assertTrustedRenderer } from './rendererGuard';
import { focusRunningInstance } from './window';

/**
 * OS notifications for the digest the client center assembles, reached from the renderer through
 * preload.ts's `keresNotify` bridge. The main process owns the `Notification` because the click
 * must act on the window (focus it, restored if minimized) — the renderer cannot.
 *
 * Only trusted renderers may show one, like every other channel. An empty payload is a quiet
 * `false`, never an error the renderer would log: the center decides what is worth saying before
 * it asks, and a malformed ask is a programming slip, not a user-facing failure.
 */
export function registerNotifyIpcHandlers() {
  ipcMain.handle('notify:show', async (event, payload: { title?: unknown; body?: unknown }) => {
    assertTrustedRenderer(event);
    const title = typeof payload?.title === 'string' ? payload.title.trim() : '';
    const body = typeof payload?.body === 'string' ? payload.body.trim() : '';
    if (!title || !Notification.isSupported()) return false;
    const notification = new Notification({ title, body });
    notification.on('click', () => focusRunningInstance());
    notification.show();
    return true;
  });
}

import { app, BrowserWindow, dialog, net, shell } from 'electron';
import { existsSync } from 'fs';
import * as path from 'path';
import { pathToFileURL } from 'url';
import { attachRendererLog, captureScreens } from './capture';
import { logger } from './logger';
import { resolveClientFile } from './paths';
import { isExternalBrowserUrl, isInAppNavigation } from './security';
import {
  APP_NAME,
  CAPTURE_PLAN_PATH,
  CLIENT_DIST,
  HEADLESS,
  SCHEME,
  SQLITE_WEB_SMOKE_TEST,
  WINDOW_ICON,
} from './shellConfig';

export function withIsolationHeaders(response: Response): Response {
  const headers = new Headers(response.headers);
  headers.set('Cross-Origin-Opener-Policy', 'same-origin');
  headers.set('Cross-Origin-Embedder-Policy', 'require-corp');
  // Every rebuild of apps/client changes CLIENT_DIST's contents on disk under the same
  // app:// URLs (only the hashed JS filenames referenced *from* index.html change - index.html
  // itself doesn't). Without this, Chromium's HTTP cache can keep serving a stale index.html
  // (and whatever entry-<hash>.js it references) across reloads, silently hiding new builds.
  headers.set('Cache-Control', 'no-store');
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export async function handleAppRequest(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const relativePath = decodeURIComponent(url.pathname);
  const filePath = resolveClientFile(
    CLIENT_DIST,
    relativePath === '/' ? '/index.html' : relativePath,
    existsSync,
  );
  const response = await net.fetch(pathToFileURL(filePath).toString());
  return withIsolationHeaders(response);
}

/**
 * What the instance that is already running does when somebody tries to open another: shows its window -
 * restored if it was minimised, in front, with focus - or opens one if the app is running with none (on macOS
 * the app outlives its last window).
 */
export function focusRunningInstance(): void {
  const [window] = BrowserWindow.getAllWindows();
  if (!window || window.isDestroyed()) {
    void createWindow().catch((error: unknown) => {
      logger.error('[desktop] could not open a window for the second launch:', error);
    });
    return;
  }
  if (window.isMinimized()) window.restore();
  window.focus();
}

const MIN_WINDOW_WIDTH = 360;
const MIN_WINDOW_HEIGHT = 560;

export async function createWindow() {
  if (!existsSync(path.join(CLIENT_DIST, 'index.html'))) {
    throw new Error(
      `Client web export not found at ${CLIENT_DIST}. Run 'bun run client:build' first.`,
    );
  }

  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    // Below this the compact layouts (the sketch toolbar, the shared header) no longer fit their
    // rows: 360 is a phone's width, 560 leaves the sketch canvas about 400 px under its fixed chrome.
    minWidth: MIN_WINDOW_WIDTH,
    minHeight: MIN_WINDOW_HEIGHT,
    title: APP_NAME,
    show: !HEADLESS,
    icon: WINDOW_ICON, // Windows/Linux taskbar + title bar. No-op on macOS - see app.dock.setIcon below.
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      preload: path.join(__dirname, 'preload.js'),
    },
  });
  win.webContents.on('render-process-gone', (_e, details) => {
    logger.error('[desktop] renderer process gone:', details.reason);
  });

  // An outbound link (a story's public address, the documentation, a server) goes to the system
  // browser, not inside this window: the app has no address bar, no back button and none of the
  // sessions the person already has in their browser.
  //
  // Both paths need covering, because React Native Web's `Linking.openURL` can either become a
  // `window.open` or a navigation of the page itself, depending on platform and target:
  //   - setWindowOpenHandler: `window.open` / `target="_blank"`
  //   - will-navigate: `location.href = ...` / clicking an ordinary link
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isExternalBrowserUrl(url)) {
      void shell.openExternal(url);
    }
    // Always `deny`: not even a rejected scheme should open a new Electron window.
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, url) => {
    if (isInAppNavigation(url)) {
      return;
    }
    event.preventDefault();
    if (isExternalBrowserUrl(url)) {
      void shell.openExternal(url);
    }
  });
  if (SQLITE_WEB_SMOKE_TEST) {
    win.webContents.on('console-message', (_event, level, message, line, sourceId) => {
      logger.info(`[sqlite-web-smoke][renderer:${level}] ${sourceId}:${line} ${message}`);
    });
    win.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL) => {
      logger.error(
        `[sqlite-web-smoke] failed to load ${validatedURL}: ${errorCode} ${errorDescription}`,
      );
    });
  }

  // apps/client's DocumentTitleSync now keeps document.title in sync with whatever screen is
  // focused ("Keres: Character - Aragorn", "Keres: Story Settings", ...). Electron's default
  // behavior - mirroring the window title to page-title-updated - is exactly what's wanted
  // here, so nothing needs to be done beyond the `title` option above, which only covers the
  // brief window before that first render.
  if (process.env.KERES_CAPTURE_DEBUG) attachRendererLog(win);

  if (CAPTURE_PLAN_PATH) {
    // The window has to be visible: hidden it composes no frames and `capturePage()` returns a blank
    // image; moved off-screen, the Windows compositor refuses the capture (`UnknownVizError`).
    // `showInactive` at least does not steal focus from whoever is running the script.
    win.showInactive();
    await captureScreens(win, CAPTURE_PLAN_PATH);
    return;
  }

  try {
    await win.loadURL(`${SCHEME}://app/`);
  } catch (error) {
    // Closing the window while the first page is still loading aborts the load with ERR_FAILED
    // (-2) and Chromium logs a rejected blink.mojom.WidgetHost message for the torn-down widget.
    // Nothing failed to start: the person just closed it early, so let window-all-closed quit
    // the app instead of surfacing a startup error for a window that is already gone.
    if (win.isDestroyed()) return;
    throw error;
  }

  if (SQLITE_WEB_SMOKE_TEST) {
    try {
      const result = await win.webContents.executeJavaScript(`
        new Promise((resolve, reject) => {
          const deadline = Date.now() + 30000;
          const poll = () => {
            const serialized = document.documentElement.dataset.keresSqliteWebSmoke;
            const result = serialized ? JSON.parse(serialized) : undefined;
            if (result?.status === 'passed') return resolve(result);
            if (result?.status === 'failed') return reject(new Error(result.message));
            if (Date.now() >= deadline) return reject(new Error('Timed out waiting for the SQLite web smoke probe.'));
            setTimeout(poll, 50);
          };
          poll();
        });
      `);
      logger.info('[sqlite-web-smoke] passed:', result);
      app.exit(0);
    } catch (error) {
      logger.error('[sqlite-web-smoke] failed:', error);
      app.exit(1);
    }
  }
}

/**
 * Opens the main window and surfaces a startup failure instead of dropping it: a missing client
 * export or a failed first load used to become an unhandled rejection with no window and no
 * message. The capture run keeps its exit-code contract (no dialog to block automation on).
 */
export async function launchWindow() {
  try {
    await createWindow();
  } catch (error) {
    logger.error('[desktop] failed to start:', error);
    if (!CAPTURE_PLAN_PATH) {
      dialog.showErrorBox(APP_NAME, error instanceof Error ? error.message : String(error));
    }
    app.quit();
  }
}

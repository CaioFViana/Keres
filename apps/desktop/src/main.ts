import { app, BrowserWindow, Menu, protocol, session } from 'electron';
import { registerAuthIpcHandlers } from './authIpc';
import { registerMediaIpcHandlers } from './mediaIpc';
import { registerNotifyIpcHandlers } from './notifyIpc';
import { APP_ICON, SCHEME } from './shellConfig';
import { handleBeforeQuit, registerProcessSignalHandlers } from './lifecycle';
import { focusRunningInstance, handleAppRequest, launchWindow } from './window';

// The shell's responsibilities live in their own modules (window, capture, vault, authIpc,
// mediaIpc); this file is the composition root: it sets the app identity before anything reads
// the userData path, registers the privileged scheme, and wires the app lifecycle. The pieces
// the tests drive are re-exported below so they keep importing from here.
export { registerAuthIpcHandlers } from './authIpc';
export {
  capturePageWithRetry,
  captureScreens,
  isFullyPainted,
  pressControl,
  waitForShowcase,
} from './capture';
export { registerMediaIpcHandlers } from './mediaIpc';
export { registerNotifyIpcHandlers } from './notifyIpc';
export { flushVaultWrites } from './vault';
export {
  handleBeforeQuit,
  handleProcessSignal,
  handleSigint,
  handleSigterm,
  registerProcessSignalHandlers,
  resetQuitFlushForTests,
  resetSignalShutdownForTests,
} from './lifecycle';
export { focusRunningInstance } from './window';

// package.json's "name" is "@keres/desktop" (the workspace naming convention, "@keres/*"
// everywhere) - Electron otherwise derives the userData path directly from it, and the "/"
// splits it into two real directories on disk. That confused Chromium's OPFS/File System
// Access storage backend badly enough to corrupt its lock file (SandboxOriginDatabase
// "Access denied" on .../File System/Origins/LOCK). Must be set before app.whenReady().
app.setName('Keres');

// Windows taskbar/toast identity: the shell resolves both through the shortcut registered for
// the running process's AppUserModelId. Packaged, that is electron-builder's appId, which the
// NSIS shortcut stamps. Unpackaged, the Electron docs' dev bootstrap is the executable's own
// path (the implicit id of a shortcut to it), and `desktop:start` stamps the Keres icon and
// version strings into that executable (scripts/apply-dev-icon.ts), so the identity the shell
// resolves is Keres however it looks the binary up.
if (app.isPackaged) {
  app.setAppUserModelId('me.keres.desktop');
} else {
  app.setAppUserModelId(process.execPath);
}

/**
 * One running instance per profile. The profile (`userData`) holds the client's SQLite database (OPFS, in a
 * worker) and the token vault, and Chromium locks that storage for whoever opened it first: a second instance
 * on the same profile cannot use it and only fails with storage errors. So the second one does not start: it
 * leaves at once and the one already running comes to the front (see `focusRunningInstance`).
 *
 * After `setName` on purpose: the lock is taken per `userData` path, which comes from the name. Runs with their
 * own `--user-data-dir` (the screen capture, the smoke test) have a profile of their own, so they never
 * collide with the app the user has open.
 */
export const hasInstanceLock = app.requestSingleInstanceLock();
if (!hasInstanceLock) {
  app.quit();
}

// AppImages don't have Flatpak's Secret portal. Prefer the cross-desktop Secret
// Service there instead of Chromium silently selecting its plaintext backend.
app.commandLine.appendSwitch('password-store', 'gnome-libsecret');

// Every launch logs `Message 0 rejected by interface blink.mojom.WidgetHost` at ERROR level:
// serving the client with COOP `same-origin` (required beside COEP for cross-origin isolation,
// hence for the SharedArrayBuffer the OPFS sync driver needs) makes Chromium recreate the main
// widget under Electron 45 and the first WidgetHost message is rejected on the way. The page
// still loads isolated (crossOriginIsolated stays true), so this only silences Chromium's own
// ERROR-level logs; the shell's JS errors still reach the terminal via its logger as before.
app.commandLine.appendSwitch('log-level', '3');

/**
 * apps/client's data layer (drizzle-orm/expo-sqlite) uses expo-sqlite's *sync* driver
 * exclusively. On web, expo-sqlite backs that with wa-sqlite (WASM) + OPFS running in a
 * Worker, bridged to the main thread via `new SharedArrayBuffer()` + Atomics (see
 * node_modules/expo-sqlite/web/WorkerChannel.ts). Browsers only allow SharedArrayBuffer on
 * a crossOriginIsolated page, i.e. served with COOP/COEP response headers - something a
 * plain static file host (or opening the export via file://) does not provide. That is the
 * only reason this needs a host like Electron: apps/client's web export otherwise runs
 * completely unmodified, SQLite driver included. The COOP/COEP headers themselves are set in
 * `withIsolationHeaders` (window.ts); the paths and schemes are in shellConfig.ts.
 */
protocol.registerSchemesAsPrivileged([
  {
    scheme: SCHEME,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
]);

Menu.setApplicationMenu(null);

app.whenReady().then(async () => {
  // The second instance is already on its way out: it opens nothing and touches no storage.
  if (!hasInstanceLock) return;

  // `Cache-Control: no-store` (withIsolationHeaders in window.ts) stops *new* responses from being
  // cached, but doesn't touch whatever Chromium already cached in a previous run under this
  // same userData profile (HTTP cache and, separately, the V8 code cache) - during active
  // development that's exactly the "why am I still seeing the old build" trap. Only the
  // cache, not the profile itself: story data/settings (OPFS-backed SQLite) survive this.
  await session.defaultSession.clearCache();
  await session.defaultSession.clearCodeCaches({});

  protocol.handle(SCHEME, handleAppRequest);
  registerMediaIpcHandlers();
  registerAuthIpcHandlers();
  registerNotifyIpcHandlers();
  // BrowserWindow's `icon` option (set in createWindow) is a Windows/Linux-only concept -
  // macOS has one dock icon per app, not per window, and packaged .app icons come from
  // mac.icon in electron-builder.yml regardless. This only matters for `bun run start`'s
  // unpackaged dev run, which would otherwise show the generic Electron dock icon.
  if (process.platform === 'darwin') {
    app.dock?.setIcon(APP_ICON);
  }
  await launchWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      void launchWindow();
    }
  });
});

if (hasInstanceLock) {
  app.on('second-instance', focusRunningInstance);
  // Ctrl+C / SIGTERM must go through app.quit() (and therefore before-quit's vault flush)
  // instead of killing the process with the signal. Only the primary instance touches
  // storage, so only it needs these.
  registerProcessSignalHandlers();
}

app.on('before-quit', handleBeforeQuit);

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

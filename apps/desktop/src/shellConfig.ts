import { app } from 'electron';
import * as path from 'path';

/**
 * Paths and run-mode flags of the desktop shell, read once at startup.
 *
 * Dev: apps/desktop/dist-electron/main.js -> ../../client/dist.
 * Packaged: electron-builder's extraResources puts it at resourcesPath/dist-client
 * (see electron-builder.yml) since the source tree isn't shipped in the installer.
 */
export const CLIENT_DIST = app.isPackaged
  ? path.join(process.resourcesPath, 'dist-client')
  : path.join(__dirname, '..', '..', 'client', 'dist');

// Same reasoning as CLIENT_DIST above. This is only for the *runtime* window/dock icon
// (dev mode and title bar) - the packaged .exe/.app icon itself is handled separately by
// electron-builder.yml's win/mac/linux.icon, which converts this same source PNG to
// .ico/.icns automatically at package time.
export const APP_ICON = app.isPackaged
  ? path.join(process.resourcesPath, 'desktop_icon.png')
  : path.join(__dirname, '..', '..', 'client', 'assets', 'images', 'desktop_icon.png');

// The BrowserWindow icon on Windows: the multi-size .ico, not the PNG. Windows downscales a
// single 1024px PNG to the 16px title-bar size with a poor filter (pixelated), while an .ico
// lets it pick the entry rendered at exactly that size - the same treatment the packaged exe
// icon gets from electron-builder's conversion. macOS/Linux keep the PNG: the dock icon is
// scaled by AppKit and a window icon is a no-op there (see main.ts).
export const WINDOW_ICON =
  process.platform === 'win32'
    ? app.isPackaged
      ? path.join(process.resourcesPath, 'desktop_icon.ico')
      : path.join(__dirname, '..', 'assets', 'desktop_icon.ico')
    : APP_ICON;

export const SCHEME = 'app';

export const APP_NAME = 'Keres';
export const SQLITE_WEB_SMOKE_TEST = process.argv.includes('--sqlite-web-smoke-test');

/**
 * Screen capture for the website's showcase.
 *
 * Electron is already the host the web app needs (the `app://` protocol with COOP/COEP, see
 * `withIsolationHeaders`), so capturing here needs no automation browser: it is the same runtime
 * the desktop app ships to users, photographing itself.
 *
 * `--capture-screens=<file.json>` receives the list of images to take; each item becomes an
 * `app://app/?showcase=...` URL that the app's showcase mode understands (see `showcaseRequest.ts`).
 */
const CAPTURE_ARGUMENT = process.argv.find((argument) => argument.startsWith('--capture-screens='));
export const CAPTURE_PLAN_PATH = CAPTURE_ARGUMENT?.split('=').slice(1).join('=');
export const HEADLESS = SQLITE_WEB_SMOKE_TEST || !!CAPTURE_PLAN_PATH;

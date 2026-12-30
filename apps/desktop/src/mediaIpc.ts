import { app, ipcMain, shell } from 'electron';
import * as fs from 'fs/promises';
import * as path from 'path';
import { resolveMediaPath as resolveMediaPathIn } from './paths';
import { assertTrustedRenderer } from './rendererGuard';

/**
 * Real files on disk for imported media (photos/videos), reached from the renderer through
 * preload.ts's contextBridge - the renderer itself has no filesystem access. Unlike SQLite
 * (which stays on OPFS via expo-sqlite's own web implementation, already working), media
 * has no reason to live inside Chromium's sandboxed virtual filesystem on desktop: real
 * files are visible in Explorer/Finder and trivially backed up, which is exactly the kind
 * of native capability a browser tab can't offer but Electron can.
 *
 * Resolved per call, not at module load: `userData` follows the app name, which main.ts sets
 * before anything here may run (see the setName comment there).
 */
const mediaRoot = () => path.join(app.getPath('userData'), 'media-storage');

const resolveMediaPath = (relativePath: string) => resolveMediaPathIn(mediaRoot(), relativePath);

/** Exported so the test can register the channels without needing the app to be ready. */
export function registerMediaIpcHandlers() {
  ipcMain.handle('media:write', async (event, relativePath: string, bytes: Uint8Array) => {
    assertTrustedRenderer(event);
    const filePath = resolveMediaPath(relativePath);
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await fs.writeFile(filePath, bytes);
  });

  ipcMain.handle('media:read', async (event, relativePath: string) => {
    assertTrustedRenderer(event);
    const filePath = resolveMediaPath(relativePath);
    return fs.readFile(filePath);
  });

  ipcMain.handle('media:delete-file', async (event, relativePath: string) => {
    assertTrustedRenderer(event);
    await fs.rm(resolveMediaPath(relativePath), { force: true });
  });

  ipcMain.handle('media:delete-directory', async (event, relativePath: string) => {
    assertTrustedRenderer(event);
    await fs.rm(resolveMediaPath(relativePath), { recursive: true, force: true });
  });

  // Lists every file as a "media/<storyId>/<file>" relative path (matching the layout
  // webMediaRelativePath in MediaFileService.ts writes), for webMediaStore's boot-time
  // existence cache (see hydrate() in apps/client/src/services/platform-web/webMediaStore.ts).
  ipcMain.handle('media:list-all', async (event) => {
    assertTrustedRenderer(event);
    const results: string[] = [];
    const mediaDir = path.join(mediaRoot(), 'media');
    let storyDirs: string[];
    try {
      storyDirs = await fs.readdir(mediaDir);
    } catch {
      return results;
    }
    for (const storyId of storyDirs) {
      const entries = await fs
        .readdir(path.join(mediaDir, storyId), { withFileTypes: true })
        .catch(() => []);
      for (const entry of entries) {
        if (entry.isFile()) {
          results.push(`media/${storyId}/${entry.name}`);
        }
      }
    }
    return results;
  });

  // Hands the file to the OS (the PDF reader, Word, the browser) instead of opening it inside
  // this window. `openPath` is the local-file counterpart of `openExternal`; `file:` URLs are
  // refused by the outbound-link guard on purpose.
  ipcMain.handle('media:open', async (event, relativePath: string) => {
    assertTrustedRenderer(event);
    const filePath = resolveMediaPath(relativePath);
    const error = await shell.openPath(filePath);
    if (error) {
      throw new Error(error);
    }
  });
}

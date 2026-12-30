import { app, type WebContents } from 'electron';
import { logger } from './logger';

/**
 * The SQLite-web smoke probe: polls the page's `data-keres-sqlite-web-smoke` dataset until the
 * in-page probe reports, then exits with its verdict. Extracted from `window.ts` so creating
 * the window does not also own a polling loop with its own exit-code contract.
 */
export async function runSqliteWebSmokeProbe(webContents: WebContents): Promise<void> {
  try {
    const result = await webContents.executeJavaScript(`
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

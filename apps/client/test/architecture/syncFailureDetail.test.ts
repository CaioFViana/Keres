/**
 * @jest-environment node
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

/**
 * A bare "sync failed" tells the person nothing and the log nothing: which phase failed, on
 * which story, and why are exactly what the next report needs. The engine therefore always
 * passes a `SyncFailureDetail` to `syncFailed`/`pushFailed`, and these suites keep it that
 * way — a new call site that forgets the detail fails here, next to the change.
 */
const REPO_ROOT = resolve(__dirname, '../../../..');
const CHARON_CLIENT_ROOT = join(REPO_ROOT, 'packages/charon/client');
const CLIENT_SOURCE_ROOT = resolve(__dirname, '../../src');

// A notifier call to a failure method: `.syncFailed?(...)` / `.pushFailed(...)`. The argument
// capture is the detail argument — by convention the `detail` built at the catch site.
const FAILURE_CALL = /\.(syncFailed|pushFailed)\??\.\(([^)]*)\)/g;

function listSources(directory: string): string[] {
  if (!statSync(directory).isDirectory()) return [];
  return readdirSync(directory).flatMap((entry) => {
    const path = join(directory, entry);
    if (statSync(path).isDirectory()) return listSources(path);
    return /\.ts$/.test(entry) && !/\.test\.ts$/.test(entry) ? [path] : [];
  });
}

function findBareFailureCalls(root: string): { offenders: string[]; callSites: number } {
  const offenders: string[] = [];
  let callSites = 0;
  for (const path of listSources(root)) {
    const lines = readFileSync(path, 'utf8').split('\n');
    lines.forEach((line, index) => {
      for (const match of line.matchAll(FAILURE_CALL)) {
        callSites += 1;
        const [, , argument] = match;
        if (!argument.includes('detail')) {
          offenders.push(`${relative(REPO_ROOT, path).replace(/\\/g, '/')}:${index + 1}`);
        }
      }
    });
  }
  return { offenders: offenders.sort(), callSites };
}

describe('sync failure detail', () => {
  it('passes the failure detail at every engine failure call site', () => {
    const { offenders, callSites } = findBareFailureCalls(CHARON_CLIENT_ROOT);
    // The pull, push and outer-cycle catches at minimum: a scan that finds nothing is a
    // wrong path, not a pass.
    expect(callSites).toBeGreaterThanOrEqual(3);
    expect(offenders).toEqual([]);
  });

  it('passes the failure detail at every client failure call site', () => {
    const { offenders } = findBareFailureCalls(CLIENT_SOURCE_ROOT);
    expect(offenders).toEqual([]);
  });
});

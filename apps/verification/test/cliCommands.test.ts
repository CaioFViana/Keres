import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runAddReviewer } from '../src/cli/addReviewer';
import { runBackupNow } from '../src/cli/backupNow';
import { harness, testEnv } from './helpers/harness';

/**
 * The two operator commands as the shell sees them: the exit code is the contract, and a refusal
 * to start (a bad configuration, no backup directory) is a nonzero code with the reason on
 * stderr, never a stack trace or a silent zero.
 */
let root: string;
let dataDir: string;
let keyDir: string;
let backupDir: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'keres-verification-cli-'));
  dataDir = join(root, 'data');
  keyDir = join(root, 'keys');
  backupDir = join(root, 'backups');
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  rmSync(root, { recursive: true, force: true });
});

describe('runBackupNow', () => {
  it('refuses a configuration that does not load', async () => {
    expect(await runBackupNow({} as NodeJS.ProcessEnv)).toBe(1);
  });

  it('refuses to run without BACKUP_DIR', async () => {
    expect(await runBackupNow(testEnv(dataDir, keyDir))).toBe(1);
  });

  it('fails when there is no data store to back up, and still rotates', async () => {
    const env = { ...testEnv(dataDir, keyDir), BACKUP_DIR: backupDir };

    expect(await runBackupNow(env)).toBe(1);
    // The monthly expiry and the daily rotation ran on the empty folder without throwing.
    expect(existsSync(backupDir) ? readdirSync(backupDir) : []).toEqual([]);
  });

  it('writes one backup and exits zero', async () => {
    const h = harness({ env: { BACKUP_DIR: backupDir } });
    try {
      // The harness keeps its own root; point the command at the harness's data and keys.
      const harnessEnv = {
        ...testEnv(join(h.root, 'data'), join(h.root, 'keys')),
        BACKUP_DIR: backupDir,
      };
      expect(await runBackupNow(harnessEnv)).toBe(0);
      expect(readdirSync(backupDir).some((name) => name.startsWith('verification-'))).toBe(true);
    } finally {
      h.close();
    }
  });
});

describe('runAddReviewer', () => {
  it('asks for a name when none is given', async () => {
    expect(await runAddReviewer([], testEnv(dataDir, keyDir))).toBe(2);
    expect(await runAddReviewer(['  '], testEnv(dataDir, keyDir))).toBe(2);
  });

  it('refuses a configuration that does not load', async () => {
    expect(await runAddReviewer(['ana'], {} as NodeJS.ProcessEnv)).toBe(1);
  });

  it('creates the reviewer once and refuses the duplicate', async () => {
    const env = { ...testEnv(dataDir, keyDir), REVIEWER_PASSWORD: 'correct horse battery staple' };

    expect(await runAddReviewer(['ana'], env)).toBe(0);
    expect(await runAddReviewer(['ana'], env)).toBe(1);
  });

  it('generates the password when none is configured, and still creates the reviewer', async () => {
    expect(await runAddReviewer(['bea'], testEnv(dataDir, keyDir))).toBe(0);
    expect(
      vi
        .mocked(console.log)
        .mock.calls.some((call) => String(call[0]).includes('Generated password')),
    ).toBe(true);
  });
});

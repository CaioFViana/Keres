import { mkdtempSync } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  applyLauncherEnv,
  generatePassword,
  generateSecret,
  loadPublicConfig,
  loadSecrets,
  ROOT_ADMIN_PASSWORD_MIN_LENGTH,
  saveLauncherFiles,
  type LauncherPublicConfig,
  type LauncherSecrets,
} from '@/launcher/config';

const secrets: LauncherSecrets = {
  jwtSecret: generateSecret(),
  jwtSecretRefresh: generateSecret(),
  rootAdminPassword: 'adminpass1',
};

function sampleConfig(dataDir: string): LauncherPublicConfig {
  return {
    language: 'pt',
    databaseDriver: 'sqlite',
    databaseUrl: `file:${dataDir.replace(/\\/g, '/')}/keres.db`,
    mediaStorageDriver: 'local',
    mediaStoragePath: path.join(dataDir, 'media-storage'),
    host: '127.0.0.1',
    port: '3000',
    dataDir,
    rootAdminUsername: 'root',
  };
}

describe('launcher config', () => {
  const previous = { ...process.env };

  afterEach(() => {
    for (const key of Object.keys(process.env)) {
      if (!(key in previous)) {
        delete process.env[key];
      }
    }
    Object.assign(process.env, previous);
  });

  it('writes config and secrets, then injects env the API already understands', () => {
    const dataDir = mkdtempSync(path.join(os.tmpdir(), 'keres-cfg-'));
    const config = sampleConfig(dataDir);
    saveLauncherFiles(config, secrets);
    applyLauncherEnv(config, secrets);

    expect(process.env.DATABASE_DRIVER).toBe('sqlite');
    expect(process.env.DATABASE_URL).toContain('keres.db');
    expect(process.env.JWT_SECRET).toBe(secrets.jwtSecret);
    expect(process.env.HOST).toBe('127.0.0.1');
    expect(process.env.MEDIA_STORAGE_DRIVER).toBe('local');
    expect(process.env.ROOT_ADMIN_USERNAME).toBe('root');
    expect(process.env.ROOT_ADMIN_PASSWORD).toBe('adminpass1');
  });

  it('loads back what it saved, from the same data directory', () => {
    const dataDir = mkdtempSync(path.join(os.tmpdir(), 'keres-cfg-'));
    const config = sampleConfig(dataDir);
    const { configPath } = saveLauncherFiles(config, secrets);

    expect(loadPublicConfig(configPath).dataDir).toBe(dataDir);
    expect(loadSecrets(dataDir)).toEqual(secrets);
  });

  it('injects the S3 media settings, endpoint only when there is one', () => {
    delete process.env.MEDIA_STORAGE_PATH;
    delete process.env.MEDIA_S3_ENDPOINT;
    const dataDir = mkdtempSync(path.join(os.tmpdir(), 'keres-cfg-'));
    const config: LauncherPublicConfig = {
      ...sampleConfig(dataDir),
      mediaStorageDriver: 's3',
      mediaStoragePath: undefined,
      mediaS3: {
        endpoint: 'https://s3.example.test',
        region: 'auto',
        bucket: 'keres-media',
        accessKeyId: 'key-id',
        secretAccessKey: 'secret-key',
        prefix: 'media/',
        forcePathStyle: false,
      },
    };
    applyLauncherEnv(config, secrets);

    expect(process.env.MEDIA_STORAGE_DRIVER).toBe('s3');
    expect(process.env.MEDIA_STORAGE_PATH).toBeUndefined();
    expect(process.env.MEDIA_S3_BUCKET).toBe('keres-media');
    expect(process.env.MEDIA_S3_ACCESS_KEY_ID).toBe('key-id');
    expect(process.env.MEDIA_S3_SECRET_ACCESS_KEY).toBe('secret-key');
    expect(process.env.MEDIA_S3_REGION).toBe('auto');
    expect(process.env.MEDIA_S3_PREFIX).toBe('media/');
    expect(process.env.MEDIA_S3_FORCE_PATH_STYLE).toBe('false');
    expect(process.env.MEDIA_S3_ENDPOINT).toBe('https://s3.example.test');

    applyLauncherEnv(
      {
        ...config,
        mediaS3: { ...config.mediaS3!, endpoint: undefined, forcePathStyle: true },
      },
      secrets,
    );
    expect(process.env.MEDIA_S3_FORCE_PATH_STYLE).toBe('true');
    expect(process.env.MEDIA_S3_ENDPOINT).toBe('https://s3.example.test');
  });

  it('generates secrets and passwords of the shapes the boot expects', () => {
    expect(generateSecret()).toMatch(/^[0-9a-f]{64}$/);
    expect(generateSecret()).not.toBe(generateSecret());
    const password = generatePassword();
    expect(password).toMatch(/^[A-Za-z0-9_-]{16}$/);
    expect(password.length).toBeGreaterThanOrEqual(ROOT_ADMIN_PASSWORD_MIN_LENGTH);
  });
});

import { existsSync } from 'node:fs';
import { APP_RELEASE } from '@keres/shared';
import * as path from 'node:path';
import { parseLauncherArgs } from './args';
import {
  applyLauncherEnv,
  loadPublicConfig,
  loadSecrets,
  ROOT_ADMIN_PASSWORD_MIN_LENGTH,
  saveLauncherFiles,
  type LauncherPublicConfig,
  type LauncherSecrets,
} from './config';
import { describeLanAddresses, startLanAddressHeartbeat } from './heartbeat';
import { createTranslator } from './i18n';
import { createStdio, type LauncherIo } from './io';
import { detectSystemLanguage } from './language';
import { createDataBackup, describeBackupResult } from './backup';
import { configPathFor, defaultDataDir } from './paths';
import { assertDriverNotChanged, runSetupWizard } from './wizard';
function resolveConfigPath(configPath: string | undefined): string {
  return path.resolve(configPath ?? configPathFor(defaultDataDir()));
}

export async function runLauncher(
  argv: string[],
  options: {
    io?: LauncherIo;
    boot?: () => Promise<void>;
    version?: string;
  } = {},
): Promise<void> {
  const io = options.io ?? createStdio();
  const version = options.version ?? APP_RELEASE.version;

  let args;
  try {
    args = parseLauncherArgs(argv);
  } catch (error) {
    io.print(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
    return;
  }

  const systemLanguage = detectSystemLanguage();
  const t0 = createTranslator(systemLanguage);

  if (args.kind === 'help') {
    io.print(t0('help'));
    return;
  }
  if (args.kind === 'version') {
    io.print(t0('version', { version }));
    return;
  }

  const configFilePath = resolveConfigPath(args.configPath);
  const existing = existsSync(configFilePath) ? loadPublicConfig(configFilePath) : undefined;

  if (args.kind === 'backup') {
    if (!existing) {
      io.print(t0('missing_config'));
      process.exitCode = 1;
      return;
    }
    const t = createTranslator(existing.language);
    try {
      const result = await createDataBackup({
        config: existing,
        destinationParent: args.destinationParent,
      });
      for (const line of describeBackupResult(t, result, existing)) {
        io.print(line);
      }
    } catch (error) {
      io.print(t('fatal', { message: error instanceof Error ? error.message : String(error) }));
      process.exitCode = 1;
    }
    return;
  }
  let needsWizard = args.setup || !existing;
  if (!needsWizard && existing) {
    // A password saved by an older wizard can be shorter than the boot schema allows; sending
    // the operator through setup again (the JWT secrets stay) repairs it instead of failing
    // every boot with the same env error.
    const saved = loadSecrets(existing.dataDir);
    if (
      saved.rootAdminPassword &&
      saved.rootAdminPassword.length < ROOT_ADMIN_PASSWORD_MIN_LENGTH
    ) {
      needsWizard = true;
    }
  }

  if (needsWizard && (args.nonInteractive || !io.isInteractive())) {
    io.print(t0('missing_config'));
    process.exitCode = 1;
    return;
  }

  let publicConfig: LauncherPublicConfig;
  let secrets: LauncherSecrets;

  if (needsWizard) {
    const result = await runSetupWizard({
      io,
      translateFor: createTranslator,
      existing,
    });
    if (existing) {
      assertDriverNotChanged(existing, result.config, createTranslator(result.config.language));
      const previousSecrets = loadSecrets(existing.dataDir);
      result.secrets.jwtSecret = previousSecrets.jwtSecret;
      result.secrets.jwtSecretRefresh = previousSecrets.jwtSecretRefresh;
    }
    const saved = saveLauncherFiles(result.config, result.secrets);
    publicConfig = result.config;
    secrets = result.secrets;
    const t = createTranslator(publicConfig.language);
    io.print(t('saved', { path: saved.configPath }));
    if (result.generatedPassword) {
      io.print(t('generated_password', { password: result.generatedPassword }));
    }
  } else {
    if (!existing) {
      io.print(t0('missing_config'));
      process.exitCode = 1;
      return;
    }
    publicConfig = existing;
    secrets = loadSecrets(publicConfig.dataDir);
  }

  const t = createTranslator(publicConfig.language);
  applyLauncherEnv(publicConfig, secrets);
  io.print(t('starting'));

  const boot =
    options.boot ??
    (async () => {
      const { bootAndListen } = await import('@/boot');
      await bootAndListen({
        onListening: ({ port }) => {
          const localUrl = `http://127.0.0.1:${port}`;
          io.print(t('listening', { url: localUrl }));
          io.print(t('admin', { url: `${localUrl}/admin` }));
          io.print(t('swagger', { url: `${localUrl}/api/swagger` }));
          io.print(t('data_dir', { path: publicConfig.dataDir }));
          io.print(t('backup_hint'));
          for (const line of describeLanAddresses(publicConfig.port, publicConfig.host, t)) {
            io.print(line);
          }
          io.print(t('stop_hint'));
          startLanAddressHeartbeat({
            port: publicConfig.port,
            host: publicConfig.host,
            t,
            print: (message) => io.print(message),
          });
        },
      });
    });

  try {
    await boot();
  } catch (error) {
    io.print(t('fatal', { message: error instanceof Error ? error.message : String(error) }));
    process.exitCode = 1;
  }
}

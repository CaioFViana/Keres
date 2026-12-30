import { ipcMain, safeStorage } from 'electron';
import { assertTrustedRenderer } from './rendererGuard';
import { assertValidServerId } from './security';
import {
  readAuthVault,
  secureStorageAvailable,
  trackVaultWork,
  withVaultLock,
  writeAuthVault,
  type TokenPair,
} from './vault';

/** Exported so the test can register the channels without needing the app to be ready. */
export function registerAuthIpcHandlers() {
  ipcMain.handle('auth:status', async (event) => {
    assertTrustedRenderer(event);
    return { available: await secureStorageAvailable() };
  });

  ipcMain.handle('auth:read', async (event, serverId: string): Promise<TokenPair | null> => {
    assertTrustedRenderer(event);
    assertValidServerId(serverId);
    if (!(await secureStorageAvailable())) return null;
    const encrypted = (await readAuthVault())[serverId];
    if (!encrypted) return null;
    const { result, shouldReEncrypt } = await safeStorage.decryptStringAsync(
      Buffer.from(encrypted, 'base64'),
    );
    const tokens = JSON.parse(result) as TokenPair;
    if (shouldReEncrypt) await saveTokens(serverId, tokens);
    return tokens;
  });

  ipcMain.handle('auth:write', async (event, serverId: string, tokens: TokenPair) => {
    assertTrustedRenderer(event);
    assertValidServerId(serverId);
    if (!tokens?.accessToken || !tokens?.refreshToken) throw new Error('Invalid token payload.');
    await saveTokens(serverId, tokens);
  });

  ipcMain.handle('auth:remove', async (event, serverId: string) => {
    assertTrustedRenderer(event);
    assertValidServerId(serverId);
    await trackVaultWork(
      withVaultLock(async () => {
        const vault = await readAuthVault();
        if (serverId in vault) {
          delete vault[serverId];
          await writeAuthVault(vault);
        }
      }),
    );
  });
}

function saveTokens(serverId: string, tokens: TokenPair): Promise<void> {
  return trackVaultWork(saveTokensNow(serverId, tokens));
}

async function saveTokensNow(serverId: string, tokens: TokenPair): Promise<void> {
  if (!(await secureStorageAvailable())) {
    throw new Error('Secure credential storage is unavailable on this device.');
  }
  const encrypted = (await safeStorage.encryptStringAsync(JSON.stringify(tokens))).toString(
    'base64',
  );
  await withVaultLock(async () => {
    const vault = await readAuthVault();
    vault[serverId] = encrypted;
    await writeAuthVault(vault);
  });
}

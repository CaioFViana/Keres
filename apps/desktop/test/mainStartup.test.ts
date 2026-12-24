import { describe, expect, it, vi } from 'vitest';

const electronMocks = vi.hoisted(() => ({
  quit: vi.fn(),
  showErrorBox: vi.fn(),
}));

vi.mock('fs', () => ({ existsSync: vi.fn(() => false) }));
vi.mock('fs/promises', () => ({
  mkdir: vi.fn(async () => undefined),
  readFile: vi.fn(async () => ''),
  writeFile: vi.fn(async () => undefined),
}));
vi.mock('electron', () => ({
  app: {
    setName: vi.fn(),
    setAppUserModelId: vi.fn(),
    requestSingleInstanceLock: vi.fn(() => true),
    commandLine: { appendSwitch: vi.fn() },
    isPackaged: false,
    whenReady: vi.fn(async () => undefined),
    getPath: vi.fn(() => 'C:/Keres/user-data'),
    on: vi.fn(),
    exit: vi.fn(),
    quit: electronMocks.quit,
    dock: undefined,
  },
  BrowserWindow: Object.assign(vi.fn(), { getAllWindows: vi.fn(() => []) }),
  dialog: { showErrorBox: electronMocks.showErrorBox },
  ipcMain: { handle: vi.fn() },
  Menu: { setApplicationMenu: vi.fn() },
  net: { fetch: vi.fn() },
  protocol: { registerSchemesAsPrivileged: vi.fn(), handle: vi.fn() },
  safeStorage: {
    isAsyncEncryptionAvailable: vi.fn(async () => true),
    getSelectedStorageBackend: vi.fn(() => 'gnome_libsecret'),
    encryptStringAsync: vi.fn(),
    decryptStringAsync: vi.fn(),
  },
  session: {
    defaultSession: { clearCache: vi.fn(async () => undefined), clearCodeCaches: vi.fn() },
  },
  shell: { openExternal: vi.fn(), openPath: vi.fn(async () => '') },
}));

describe('desktop startup', () => {
  it('shows the failure and quits when the client export is missing', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await import('../src/main');
    await vi.waitFor(() => expect(electronMocks.showErrorBox).toHaveBeenCalled());
    expect(electronMocks.showErrorBox).toHaveBeenCalledWith(
      'Keres',
      expect.stringContaining("Run 'bun run client:build' first."),
    );
    expect(electronMocks.quit).toHaveBeenCalled();
    expect(console.error).toHaveBeenCalledWith('[desktop] failed to start:', expect.any(Error));
  });
});

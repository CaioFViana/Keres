import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';

const electronMocks = vi.hoisted(() => ({
  quit: vi.fn(),
  showErrorBox: vi.fn(),
  clientExists: false,
  loadFails: false,
  destroyed: false,
  lastWindow: null as { loadURL: Mock } | null,
}));

vi.mock('fs', () => ({ existsSync: vi.fn(() => electronMocks.clientExists) }));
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
  BrowserWindow: Object.assign(
    vi.fn(function () {
      const win = {
        loadURL: vi.fn(async () => {
          if (electronMocks.loadFails) {
            throw Object.assign(new Error("ERR_FAILED (-2) loading 'app://app/'"), {
              code: 'ERR_FAILED',
            });
          }
        }),
        isDestroyed: vi.fn(() => electronMocks.destroyed),
        webContents: { on: vi.fn(), setWindowOpenHandler: vi.fn() },
      };
      electronMocks.lastWindow = win;
      return win;
    }),
    { getAllWindows: vi.fn(() => []) },
  ),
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
  let errorSpy: Mock;

  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    electronMocks.clientExists = false;
    electronMocks.loadFails = false;
    electronMocks.destroyed = false;
    electronMocks.lastWindow = null;
    errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined) as Mock;
  });

  afterEach(() => {
    errorSpy.mockRestore();
  });

  it('shows the failure and quits when the client export is missing', async () => {
    await import('../src/main');
    await vi.waitFor(() => expect(electronMocks.showErrorBox).toHaveBeenCalled());
    expect(electronMocks.showErrorBox).toHaveBeenCalledWith(
      'Keres',
      expect.stringContaining("Run 'bun run client:build' first."),
    );
    expect(electronMocks.quit).toHaveBeenCalled();
    expect(console.error).toHaveBeenCalledWith('[desktop] failed to start:', expect.any(Error));
  });

  it('stays quiet when the window is closed while the first page is still loading', async () => {
    electronMocks.clientExists = true;
    electronMocks.loadFails = true;
    electronMocks.destroyed = true;

    await import('../src/main');

    await vi.waitFor(() => expect(electronMocks.lastWindow?.loadURL).toHaveBeenCalled());
    // Let launchWindow settle past the rejected load.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(electronMocks.showErrorBox).not.toHaveBeenCalled();
    expect(electronMocks.quit).not.toHaveBeenCalled();
    expect(console.error).not.toHaveBeenCalledWith('[desktop] failed to start:', expect.anything());
  });

  it('still surfaces a load failure when the window is alive', async () => {
    electronMocks.clientExists = true;
    electronMocks.loadFails = true;
    electronMocks.destroyed = false;

    await import('../src/main');

    await vi.waitFor(() => expect(electronMocks.showErrorBox).toHaveBeenCalled());
    expect(electronMocks.quit).toHaveBeenCalled();
    expect(console.error).toHaveBeenCalledWith('[desktop] failed to start:', expect.any(Error));
  });
});

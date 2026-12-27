import { afterEach, beforeAll, beforeEach, describe, expect, it, type Mock, vi } from 'vitest';
import * as electron from 'electron';
import { BrowserWindow } from 'electron';
import { existsSync } from 'fs';

const electronMocks = vi.hoisted(() => {
  const events = new Map<string, (...args: any[]) => unknown>();
  const windows: Array<{
    loadURL: ReturnType<typeof vi.fn>;
    webContents: {
      on: ReturnType<typeof vi.fn>;
      setWindowOpenHandler: ReturnType<typeof vi.fn>;
    };
  }> = [];
  const BrowserWindow = vi.fn(function () {
    const window = {
      loadURL: vi.fn(async () => {}),
      isDestroyed: vi.fn(() => false),
      // `setWindowOpenHandler` is part of routing links to the system browser (main.ts); without it in
      // the double, `createWindow` blows up before loading the page.
      webContents: { on: vi.fn(), setWindowOpenHandler: vi.fn() },
    };
    windows.push(window);
    return window;
  });

  return {
    BrowserWindow,
    clearCache: vi.fn(async () => {}),
    clearCodeCaches: vi.fn(async () => {}),
    events,
    openExternal: vi.fn(async () => {}),
    fetch: vi.fn(
      async () => new Response('client export', { headers: { 'content-type': 'text/html' } }),
    ),
    handle: vi.fn(),
    protocolHandle: vi.fn(),
    quit: vi.fn(),
    exit: vi.fn(),
    registerSchemesAsPrivileged: vi.fn(),
    windows,
  };
});

vi.mock('electron', () => ({
  app: {
    setName: vi.fn(),
    setAppUserModelId: vi.fn(),
    requestSingleInstanceLock: vi.fn(() => true),
    commandLine: { appendSwitch: vi.fn() },
    isPackaged: false,
    whenReady: vi.fn(async () => {}),
    getPath: vi.fn(() => 'C:/Keres/user-data'),
    on: vi.fn((event: string, handler: (...args: any[]) => unknown) =>
      electronMocks.events.set(event, handler),
    ),
    quit: electronMocks.quit,
    exit: electronMocks.exit,
  },
  BrowserWindow: Object.assign(electronMocks.BrowserWindow, { getAllWindows: vi.fn(() => []) }),
  ipcMain: { handle: electronMocks.handle },
  Menu: { setApplicationMenu: vi.fn() },
  shell: { openExternal: electronMocks.openExternal },
  net: { fetch: electronMocks.fetch },
  protocol: {
    registerSchemesAsPrivileged: electronMocks.registerSchemesAsPrivileged,
    handle: electronMocks.protocolHandle,
  },
  safeStorage: {
    isAsyncEncryptionAvailable: vi.fn(async () => true),
    getSelectedStorageBackend: vi.fn(() => 'gnome_libsecret'),
    encryptStringAsync: vi.fn(),
    decryptStringAsync: vi.fn(),
  },
  session: {
    defaultSession: {
      clearCache: electronMocks.clearCache,
      clearCodeCaches: electronMocks.clearCodeCaches,
    },
  },
}));

vi.mock('fs', () => ({ existsSync: vi.fn(() => true) }));

let main: typeof import('../src/main');

beforeAll(async () => {
  main = await import('../src/main');
  await vi.waitFor(() => expect(electronMocks.windows).toHaveLength(1));
});

describe('desktop startup', () => {
  it('claims the executable path as the Windows AppUserModelId unpackaged, per the Electron dev bootstrap', () => {
    expect(electron.app.setAppUserModelId as Mock).toHaveBeenCalledWith(process.execPath);
  });

  it('registers the secure app protocol and clears stale client caches before opening the window', () => {
    expect(electronMocks.registerSchemesAsPrivileged).toHaveBeenCalledWith([
      expect.objectContaining({
        scheme: 'app',
        privileges: expect.objectContaining({ secure: true, corsEnabled: true }),
      }),
    ]);
    expect(electronMocks.clearCache).toHaveBeenCalledOnce();
    expect(electronMocks.clearCodeCaches).toHaveBeenCalledWith({});
    expect(electronMocks.protocolHandle).toHaveBeenCalledWith('app', expect.any(Function));
    expect(electronMocks.handle).toHaveBeenCalledTimes(11);
    expect(electronMocks.BrowserWindow).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Keres',
        // The compact layouts stop fitting below a phone's width; the window never goes smaller.
        minWidth: 360,
        minHeight: 560,
        webPreferences: expect.objectContaining({ contextIsolation: true, nodeIntegration: false }),
      }),
    );
    expect(electronMocks.windows[0].loadURL).toHaveBeenCalledWith('app://app/');
  });

  it('serves client files with isolation and no-cache headers', async () => {
    const handler = electronMocks.protocolHandle.mock.calls[0][1] as (
      request: Request,
    ) => Promise<Response>;
    const response = await handler(new Request('app://app/story'));

    expect(electronMocks.fetch).toHaveBeenCalledWith(expect.stringMatching(/^file:/));
    expect(response.headers.get('Cross-Origin-Opener-Policy')).toBe('same-origin');
    expect(response.headers.get('Cross-Origin-Embedder-Policy')).toBe('require-corp');
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    await expect(response.text()).resolves.toBe('client export');
  });

  it('opens a new window when the app is reactivated without any open windows', async () => {
    await electronMocks.events.get('activate')?.();

    expect(electronMocks.BrowserWindow).toHaveBeenCalledTimes(2);
  });

  it('registers the hold that lets vault writes finish before quitting', () => {
    const event = { preventDefault: vi.fn() };

    electronMocks.events.get('before-quit')?.(event);

    expect(electronMocks.events.has('before-quit')).toBe(true);
    // Nothing is being written in this run, so the quit goes straight through.
    expect(event.preventDefault).not.toHaveBeenCalled();
  });

  it('quits when all windows close outside macOS', () => {
    electronMocks.events.get('window-all-closed')?.();

    expect(electronMocks.quit).toHaveBeenCalledOnce();
  });
});

describe('a second launch, from the instance that is running', () => {
  const window = (over: Record<string, unknown> = {}) => ({
    isMinimized: vi.fn(() => false),
    isDestroyed: vi.fn(() => false),
    restore: vi.fn(),
    focus: vi.fn(),
    ...over,
  });
  const getAllWindows = () => (BrowserWindow as unknown as { getAllWindows: Mock }).getAllWindows;

  it('holds the instance lock, and listens for the others that try', () => {
    expect(electron.app.requestSingleInstanceLock).toHaveBeenCalledOnce();
    expect(electronMocks.events.get('second-instance')).toBeTypeOf('function');
  });

  it('takes the lock after the app got its name and before it touched anything else', () => {
    const lock = electron.app.requestSingleInstanceLock as Mock;
    const name = electron.app.setName as Mock;
    expect(name.mock.invocationCallOrder[0]).toBeLessThan(lock.mock.invocationCallOrder[0]);
    expect(lock.mock.invocationCallOrder[0]).toBeLessThan(
      electronMocks.clearCache.mock.invocationCallOrder[0],
    );
  });

  it('brings the window it has to the front', () => {
    const open = window();
    getAllWindows().mockReturnValueOnce([open]);

    electronMocks.events.get('second-instance')?.();

    expect(open.focus).toHaveBeenCalledOnce();
    expect(open.restore).not.toHaveBeenCalled();
  });

  it('restores a window that was minimised before focusing it', () => {
    const open = window({ isMinimized: vi.fn(() => true) });
    getAllWindows().mockReturnValueOnce([open]);

    electronMocks.events.get('second-instance')?.();

    expect(open.restore).toHaveBeenCalledOnce();
    expect(open.focus).toHaveBeenCalledOnce();
  });

  it('silences Chromium ERROR logs, whose COOP WidgetHost rejection fires on every launch', () => {
    expect(electron.app.commandLine.appendSwitch).toHaveBeenCalledWith('log-level', '3');
  });

  it('opens a window when the one it has is already destroyed', async () => {
    const gone = window({ isDestroyed: vi.fn(() => true) });
    getAllWindows().mockReturnValueOnce([gone]);
    const before = electronMocks.BrowserWindow.mock.calls.length;

    electronMocks.events.get('second-instance')?.();

    await vi.waitFor(() =>
      expect(electronMocks.BrowserWindow.mock.calls.length).toBeGreaterThan(before),
    );
    expect(gone.focus).not.toHaveBeenCalled();
  });

  it('opens a window when it is running with none', async () => {
    getAllWindows().mockReturnValueOnce([]);
    const before = electronMocks.BrowserWindow.mock.calls.length;

    electronMocks.events.get('second-instance')?.();

    await vi.waitFor(() =>
      expect(electronMocks.BrowserWindow.mock.calls.length).toBeGreaterThan(before),
    );
  });

  it('logs when no window can be opened for the second launch', async () => {
    (existsSync as Mock).mockReturnValueOnce(false);
    getAllWindows().mockReturnValueOnce([]);
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});

    electronMocks.events.get('second-instance')?.();

    await vi.waitFor(() =>
      expect(error).toHaveBeenCalledWith(
        '[desktop] could not open a window for the second launch:',
        expect.any(Error),
      ),
    );
    error.mockRestore();
  });
});

describe('external links', () => {
  /** The handler `createWindow` registered for `window.open`. */
  function windowOpenHandler() {
    return electronMocks.windows[0].webContents.setWindowOpenHandler.mock.calls[0][0] as (details: {
      url: string;
    }) => { action: string };
  }

  /** The `will-navigate` handler, looked up among the registered listeners. */
  function willNavigateHandler() {
    const call = electronMocks.windows[0].webContents.on.mock.calls.find(
      (args: any[]) => args[0] === 'will-navigate',
    );
    return call?.[1] as (event: { preventDefault: () => void }, url: string) => void;
  }

  beforeEach(() => {
    electronMocks.openExternal.mockClear();
  });

  it('hands a story link to the system browser instead of opening it in the app', () => {
    const result = windowOpenHandler()({ url: 'https://keres.example/story/01ARZ3ND' });

    expect(electronMocks.openExternal).toHaveBeenCalledWith('https://keres.example/story/01ARZ3ND');
    // It never opens an Electron window, not even for the address it accepted.
    expect(result).toEqual({ action: 'deny' });
  });

  it('refuses to hand a dangerous scheme to the operating system', () => {
    const result = windowOpenHandler()({ url: 'javascript:alert(1)' });

    expect(electronMocks.openExternal).not.toHaveBeenCalled();
    expect(result).toEqual({ action: 'deny' });
  });

  it('diverts a same-window navigation to the browser', () => {
    const event = { preventDefault: vi.fn() };
    willNavigateHandler()(event, 'https://keres.example/');

    expect(event.preventDefault).toHaveBeenCalledOnce();
    expect(electronMocks.openExternal).toHaveBeenCalledWith('https://keres.example/');
  });

  // The app's own internal navigation must not be interrupted.
  it('lets the app navigate within itself', () => {
    const event = { preventDefault: vi.fn() };
    willNavigateHandler()(event, 'app://app/story');

    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(electronMocks.openExternal).not.toHaveBeenCalled();
  });
});

describe('graceful shutdown on OS signals', () => {
  beforeEach(() => {
    main.resetSignalShutdownForTests();
    electronMocks.quit.mockClear();
    electronMocks.exit.mockClear();
    vi.spyOn(console, 'log').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('wires SIGINT and SIGTERM to the graceful shutdown', () => {
    const target = { on: vi.fn() };

    main.registerProcessSignalHandlers(target);

    expect(target.on).toHaveBeenCalledWith('SIGINT', main.handleSigint);
    expect(target.on).toHaveBeenCalledWith('SIGTERM', main.handleSigterm);
  });

  it('routes the first signal through app.quit so before-quit can flush the vault', () => {
    main.handleProcessSignal('SIGINT');

    expect(electronMocks.quit).toHaveBeenCalledOnce();
    expect(electronMocks.exit).not.toHaveBeenCalled();
  });

  it('forces an immediate exit on a second signal instead of hanging', () => {
    main.handleProcessSignal('SIGTERM');
    main.handleProcessSignal('SIGINT');

    expect(electronMocks.quit).toHaveBeenCalledOnce();
    expect(electronMocks.exit).toHaveBeenCalledTimes(1);
    expect(electronMocks.exit).toHaveBeenCalledWith(1);
  });

  it('lets a quit be initiated again after the test seam resets it', () => {
    main.handleProcessSignal('SIGINT');
    main.resetSignalShutdownForTests();
    main.handleProcessSignal('SIGTERM');

    expect(electronMocks.quit).toHaveBeenCalledTimes(2);
    expect(electronMocks.exit).not.toHaveBeenCalled();
  });

  it('routes the named SIGINT and SIGTERM listeners through the graceful shutdown', () => {
    main.handleSigint();

    expect(electronMocks.quit).toHaveBeenCalledTimes(1);

    main.resetSignalShutdownForTests();
    main.handleSigterm();

    expect(electronMocks.quit).toHaveBeenCalledTimes(2);
    expect(electronMocks.exit).not.toHaveBeenCalled();
  });
});

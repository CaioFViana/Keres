import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { app } from 'electron';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The 11 IPC channels are the only door between the renderer (which has no disk access) and the
 * user's machine: the `auth:` ones keep tokens in the system vault, and the `media:` ones write
 * real files. Electron is mocked, but the file system is not - the media and vault tests operate
 * on a real temporary directory, which is where path-resolution errors actually show up.
 */
const USER_DATA = path.join(os.tmpdir(), `keres-ipc-test-${process.pid}`);
const MEDIA_ROOT = path.join(USER_DATA, 'media-storage');

type Handler = (event: unknown, ...args: any[]) => unknown;
const handlers = new Map<string, Handler>();

const electronMocks = vi.hoisted(() => ({
  isAsyncEncryptionAvailable: vi.fn(async () => true),
  getSelectedStorageBackend: vi.fn(() => 'gnome_libsecret'),
  encryptStringAsync: vi.fn(async (plain: string) => Buffer.from(`enc:${plain}`)),
  decryptStringAsync: vi.fn(async (buffer: Buffer) => ({
    result: buffer.toString().replace(/^enc:/, ''),
    shouldReEncrypt: false,
  })),
  handle: vi.fn(),
  openPath: vi.fn(async () => ''),
  notifications: [] as { title: string; body: string; clickHandler?: () => void; shown: boolean }[],
}));

vi.mock('electron', () => ({
  app: {
    setName: vi.fn(),
    setAppUserModelId: vi.fn(),
    requestSingleInstanceLock: vi.fn(() => true),
    commandLine: { appendSwitch: vi.fn() },
    isPackaged: false,
    // Never resolves: the `whenReady` callback brings up the window and the protocol, and none of
    // that is the target here. The IPC registrars are called directly by the test.
    whenReady: () => new Promise<void>(() => {}),
    getPath: () => USER_DATA,
    on: vi.fn(),
    quit: vi.fn(),
  },
  BrowserWindow: Object.assign(vi.fn(), { getAllWindows: vi.fn(() => []) }),
  Notification: class MockNotification {
    static isSupported() {
      return true;
    }
    shown = false;
    clickHandler?: () => void;
    constructor(public options: { title: string; body: string }) {
      electronMocks.notifications.push(
        Object.assign(this, { title: options.title, body: options.body }),
      );
    }
    on(_event: string, handler: () => void) {
      this.clickHandler = handler;
    }
    show() {
      this.shown = true;
    }
  },
  ipcMain: { handle: electronMocks.handle },
  Menu: { setApplicationMenu: vi.fn() },
  net: { fetch: vi.fn() },
  protocol: { registerSchemesAsPrivileged: vi.fn(), handle: vi.fn() },
  safeStorage: {
    isAsyncEncryptionAvailable: electronMocks.isAsyncEncryptionAvailable,
    getSelectedStorageBackend: electronMocks.getSelectedStorageBackend,
    encryptStringAsync: electronMocks.encryptStringAsync,
    decryptStringAsync: electronMocks.decryptStringAsync,
  },
  session: { defaultSession: { clearCache: vi.fn(), clearCodeCaches: vi.fn() } },
  shell: { openPath: electronMocks.openPath, openExternal: vi.fn() },
}));

/** A legitimate renderer: only `app://app/...` is accepted, see `isTrustedRendererUrl`. */
const trustedEvent = { senderFrame: { url: 'app://app/' } };
const untrustedEvent = { senderFrame: { url: 'https://exemplo.com/' } };

const invoke = (channel: string, event: unknown, ...args: any[]) => {
  const handler = handlers.get(channel);
  if (!handler) throw new Error(`Canal não registrado: ${channel}`);
  return handler(event, ...args);
};

const TOKENS = { accessToken: 'access-1', refreshToken: 'refresh-1' };

let main: typeof import('../src/main');

beforeAll(async () => {
  electronMocks.handle.mockImplementation((channel: string, handler: Handler) => {
    handlers.set(channel, handler);
  });

  main = await import('../src/main');
  main.registerAuthIpcHandlers();
  main.registerMediaIpcHandlers();
  main.registerNotifyIpcHandlers();
});

beforeEach(async () => {
  await fs.rm(USER_DATA, { recursive: true, force: true });
  await fs.mkdir(MEDIA_ROOT, { recursive: true });
  electronMocks.isAsyncEncryptionAvailable.mockResolvedValue(true);
  electronMocks.decryptStringAsync.mockImplementation(async (buffer: Buffer) => ({
    result: buffer.toString().replace(/^enc:/, ''),
    shouldReEncrypt: false,
  }));
});

afterEach(() => {
  vi.clearAllMocks();
  electronMocks.handle.mockImplementation((channel: string, handler: Handler) =>
    handlers.set(channel, handler),
  );
});

afterAll(async () => {
  await fs.rm(USER_DATA, { recursive: true, force: true });
});

describe('registered channels', () => {
  it.each([
    'auth:status',
    'auth:read',
    'auth:write',
    'auth:remove',
    'media:write',
    'media:read',
    'media:delete-file',
    'media:delete-directory',
    'media:list-all',
    'media:open',
    'notify:show',
  ])('registers %s', (channel) => {
    expect(handlers.has(channel)).toBe(true);
  });
});

describe('auth channels', () => {
  it.each(['auth:status', 'auth:read', 'auth:write', 'auth:remove'])(
    'rejects %s coming from an untrusted origin',
    async (channel) => {
      await expect(invoke(channel, untrustedEvent, 'server-1', TOKENS)).rejects.toThrow(
        'Unauthorized IPC sender.',
      );
    },
  );

  it('rejects an IPC call with no sender frame at all', async () => {
    await expect(invoke('auth:status', {})).rejects.toThrow('Unauthorized IPC sender.');
  });

  it('reports secure storage as available when the platform provides it', async () => {
    await expect(invoke('auth:status', trustedEvent)).resolves.toEqual({ available: true });
  });

  it('reports secure storage as unavailable when the platform does not provide it', async () => {
    electronMocks.isAsyncEncryptionAvailable.mockResolvedValue(false);

    await expect(invoke('auth:status', trustedEvent)).resolves.toEqual({ available: false });
  });

  it('round-trips a token pair through the vault', async () => {
    await invoke('auth:write', trustedEvent, 'server-1', TOKENS);

    await expect(invoke('auth:read', trustedEvent, 'server-1')).resolves.toEqual(TOKENS);
  });

  it('encrypts the tokens instead of writing them in the clear', async () => {
    await invoke('auth:write', trustedEvent, 'server-1', TOKENS);

    const raw = await fs.readFile(path.join(USER_DATA, 'auth-vault.json'), 'utf8');
    expect(electronMocks.encryptStringAsync).toHaveBeenCalledWith(JSON.stringify(TOKENS));
    expect(raw).not.toContain('access-1');
    expect(raw).not.toContain('refresh-1');
  });

  it('creates the userData directory on first write instead of failing with ENOENT', async () => {
    // beforeEach creates USER_DATA as a side effect of the MEDIA_ROOT mkdir (which is a subdirectory
    // of it) - remove USER_DATA again to reproduce the real first-run scenario, where Electron has
    // not created that directory yet.
    await fs.rm(USER_DATA, { recursive: true, force: true });

    await expect(invoke('auth:write', trustedEvent, 'server-1', TOKENS)).resolves.toBeUndefined();
    await expect(invoke('auth:read', trustedEvent, 'server-1')).resolves.toEqual(TOKENS);
  });

  it('keeps one entry per server', async () => {
    await invoke('auth:write', trustedEvent, 'server-1', TOKENS);
    await invoke('auth:write', trustedEvent, 'server-2', { accessToken: 'a2', refreshToken: 'r2' });

    await expect(invoke('auth:read', trustedEvent, 'server-1')).resolves.toEqual(TOKENS);
    await expect(invoke('auth:read', trustedEvent, 'server-2')).resolves.toEqual({
      accessToken: 'a2',
      refreshToken: 'r2',
    });
  });

  /**
   * Regression: two concurrent writes used the same temporary file name (`auth-vault.json.tmp`),
   * so the second `rename` to run hit ENOENT - the first had already moved (consumed) the file.
   * That took down the whole write with an unhandled error, and the token was never really saved -
   * exactly what made later authenticated requests fail with 401 even after a login that "worked".
   */
  it('survives concurrent writes to different servers without losing either one', async () => {
    await expect(
      Promise.all([
        invoke('auth:write', trustedEvent, 'server-1', TOKENS),
        invoke('auth:write', trustedEvent, 'server-2', { accessToken: 'a2', refreshToken: 'r2' }),
      ]),
    ).resolves.toBeDefined();

    await expect(invoke('auth:read', trustedEvent, 'server-1')).resolves.toEqual(TOKENS);
    await expect(invoke('auth:read', trustedEvent, 'server-2')).resolves.toEqual({
      accessToken: 'a2',
      refreshToken: 'r2',
    });
  });

  it('survives a write racing a remove for a different server', async () => {
    await invoke('auth:write', trustedEvent, 'server-2', { accessToken: 'a2', refreshToken: 'r2' });

    await expect(
      Promise.all([
        invoke('auth:write', trustedEvent, 'server-1', TOKENS),
        invoke('auth:remove', trustedEvent, 'server-2'),
      ]),
    ).resolves.toBeDefined();

    await expect(invoke('auth:read', trustedEvent, 'server-1')).resolves.toEqual(TOKENS);
    await expect(invoke('auth:read', trustedEvent, 'server-2')).resolves.toBeNull();
  });

  it('returns null for a server that was never stored', async () => {
    await expect(invoke('auth:read', trustedEvent, 'nunca-visto')).resolves.toBeNull();
  });

  it('returns null when the vault file does not exist yet', async () => {
    await fs.rm(path.join(USER_DATA, 'auth-vault.json'), { force: true });

    await expect(invoke('auth:read', trustedEvent, 'server-1')).resolves.toBeNull();
  });

  it('propagates a corrupt vault file instead of returning null', async () => {
    await fs.writeFile(path.join(USER_DATA, 'auth-vault.json'), 'not-json{{{');

    await expect(invoke('auth:read', trustedEvent, 'server-1')).rejects.toThrow();
  });

  it('keeps the vault queue usable after a failed write', async () => {
    await fs.writeFile(path.join(USER_DATA, 'auth-vault.json'), 'not-json{{{');

    await expect(invoke('auth:write', trustedEvent, 'server-1', TOKENS)).rejects.toThrow();
    await fs.rm(path.join(USER_DATA, 'auth-vault.json'), { force: true });

    await expect(invoke('auth:write', trustedEvent, 'server-1', TOKENS)).resolves.toBeUndefined();
    await expect(invoke('auth:read', trustedEvent, 'server-1')).resolves.toEqual(TOKENS);
  });

  it('returns null instead of decrypting when secure storage went away', async () => {
    await invoke('auth:write', trustedEvent, 'server-1', TOKENS);
    electronMocks.isAsyncEncryptionAvailable.mockResolvedValue(false);

    await expect(invoke('auth:read', trustedEvent, 'server-1')).resolves.toBeNull();
    expect(electronMocks.decryptStringAsync).not.toHaveBeenCalled();
  });

  it('refuses to store tokens when secure storage is unavailable, rather than falling back to plaintext', async () => {
    electronMocks.isAsyncEncryptionAvailable.mockResolvedValue(false);

    await expect(invoke('auth:write', trustedEvent, 'server-1', TOKENS)).rejects.toThrow(
      'Secure credential storage is unavailable on this device.',
    );
  });

  it('re-encrypts on read when the platform says the ciphertext is stale', async () => {
    await invoke('auth:write', trustedEvent, 'server-1', TOKENS);
    electronMocks.encryptStringAsync.mockClear();
    electronMocks.decryptStringAsync.mockResolvedValueOnce({
      result: JSON.stringify(TOKENS),
      shouldReEncrypt: true,
    });

    await expect(invoke('auth:read', trustedEvent, 'server-1')).resolves.toEqual(TOKENS);
    expect(electronMocks.encryptStringAsync).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['no tokens', undefined],
    ['no access token', { refreshToken: 'r' }],
    ['no refresh token', { accessToken: 'a' }],
    ['an empty access token', { accessToken: '', refreshToken: 'r' }],
  ])('rejects a write with %s', async (_label, tokens) => {
    await expect(invoke('auth:write', trustedEvent, 'server-1', tokens)).rejects.toThrow(
      'Invalid token payload.',
    );
  });

  it('removes only the entry it was asked to remove', async () => {
    await invoke('auth:write', trustedEvent, 'server-1', TOKENS);
    await invoke('auth:write', trustedEvent, 'server-2', { accessToken: 'a2', refreshToken: 'r2' });

    await invoke('auth:remove', trustedEvent, 'server-1');

    await expect(invoke('auth:read', trustedEvent, 'server-1')).resolves.toBeNull();
    await expect(invoke('auth:read', trustedEvent, 'server-2')).resolves.not.toBeNull();
  });

  it('is a no-op when removing a server that was never stored', async () => {
    await expect(invoke('auth:remove', trustedEvent, 'nunca-visto')).resolves.toBeUndefined();
  });

  it.each([
    ['a path traversal', '../../etc/passwd'],
    ['a path separator', 'server/1'],
    ['an empty id', ''],
    ['an id longer than the limit', 'a'.repeat(129)],
  ])('refuses %s as a vault key', async (_label, serverId) => {
    for (const channel of ['auth:read', 'auth:write', 'auth:remove']) {
      await expect(invoke(channel, trustedEvent, serverId, TOKENS)).rejects.toThrow(
        'Invalid server identifier.',
      );
    }
  });
});

describe('media channels', () => {
  const RELATIVE = 'media/story-1/abc123.png';
  const BYTES = new Uint8Array([1, 2, 3]);

  it.each([
    'media:write',
    'media:read',
    'media:delete-file',
    'media:delete-directory',
    'media:list-all',
    'media:open',
  ])('rejects %s coming from an untrusted origin', async (channel) => {
    await expect(invoke(channel, untrustedEvent, RELATIVE, BYTES)).rejects.toThrow(
      'Unauthorized IPC sender.',
    );
  });

  it('writes a file, creating the story directory on the way', async () => {
    await invoke('media:write', trustedEvent, RELATIVE, BYTES);

    const written = await fs.readFile(path.join(MEDIA_ROOT, 'media', 'story-1', 'abc123.png'));
    expect(Array.from(written)).toEqual([1, 2, 3]);
  });

  it('reads back exactly what it wrote', async () => {
    await invoke('media:write', trustedEvent, RELATIVE, BYTES);

    const read = (await invoke('media:read', trustedEvent, RELATIVE)) as Buffer;
    expect(Array.from(read)).toEqual([1, 2, 3]);
  });

  it('overwrites an existing file instead of failing', async () => {
    await invoke('media:write', trustedEvent, RELATIVE, BYTES);
    await invoke('media:write', trustedEvent, RELATIVE, new Uint8Array([9]));

    expect(Array.from((await invoke('media:read', trustedEvent, RELATIVE)) as Buffer)).toEqual([9]);
  });

  it('fails to read a file that does not exist', async () => {
    await expect(invoke('media:read', trustedEvent, 'media/story-1/sumiu.png')).rejects.toThrow();
  });

  it('deletes a file and stays quiet when it is already gone', async () => {
    await invoke('media:write', trustedEvent, RELATIVE, BYTES);

    await invoke('media:delete-file', trustedEvent, RELATIVE);
    await expect(invoke('media:delete-file', trustedEvent, RELATIVE)).resolves.toBeUndefined();
    await expect(invoke('media:read', trustedEvent, RELATIVE)).rejects.toThrow();
  });

  it('deletes a whole story directory', async () => {
    await invoke('media:write', trustedEvent, 'media/story-1/a.png', BYTES);
    await invoke('media:write', trustedEvent, 'media/story-1/b.png', BYTES);

    await invoke('media:delete-directory', trustedEvent, 'media/story-1');

    await expect(invoke('media:list-all', trustedEvent)).resolves.toEqual([]);
  });

  it('lists every file as the relative path the client cache expects', async () => {
    await invoke('media:write', trustedEvent, 'media/story-1/a.png', BYTES);
    await invoke('media:write', trustedEvent, 'media/story-2/b.png', BYTES);

    const listed = (await invoke('media:list-all', trustedEvent)) as string[];

    expect(listed.sort()).toEqual(['media/story-1/a.png', 'media/story-2/b.png']);
  });

  it('lists only files directly inside each story directory', async () => {
    await invoke('media:write', trustedEvent, 'media/story-1/a.png', BYTES);
    await fs.mkdir(path.join(MEDIA_ROOT, 'media', 'story-1', 'nested'));
    await fs.writeFile(path.join(MEDIA_ROOT, 'media', 'story-1', 'nested', 'ignored.png'), BYTES);

    await expect(invoke('media:list-all', trustedEvent)).resolves.toEqual(['media/story-1/a.png']);
  });

  it('returns an empty list when no media was ever written', async () => {
    await expect(invoke('media:list-all', trustedEvent)).resolves.toEqual([]);
  });

  it('skips a stray entry directly inside the media directory', async () => {
    await invoke('media:write', trustedEvent, 'media/story-1/a.png', BYTES);
    await fs.writeFile(path.join(MEDIA_ROOT, 'media', 'stray.txt'), BYTES);

    await expect(invoke('media:list-all', trustedEvent)).resolves.toEqual(['media/story-1/a.png']);
  });

  it('asks the OS to open a stored file at the resolved path', async () => {
    await invoke('media:write', trustedEvent, RELATIVE, BYTES);
    electronMocks.openPath.mockResolvedValueOnce('');

    await expect(invoke('media:open', trustedEvent, RELATIVE)).resolves.toBeUndefined();
    expect(electronMocks.openPath).toHaveBeenCalledWith(path.join(MEDIA_ROOT, RELATIVE));
  });

  it('surfaces an OS failure instead of pretending the file opened', async () => {
    await invoke('media:write', trustedEvent, RELATIVE, BYTES);
    electronMocks.openPath.mockResolvedValueOnce('Failed to open');

    await expect(invoke('media:open', trustedEvent, RELATIVE)).rejects.toThrow('Failed to open');
  });

  it.each([
    ['media:write', ['../escapou.png', new Uint8Array([1])]],
    ['media:read', ['../escapou.png']],
    ['media:delete-file', ['../escapou.png']],
    ['media:delete-directory', ['..']],
    ['media:open', ['../escapou.png']],
  ])('refuses %s outside the media root', async (channel, args) => {
    await expect(invoke(channel, trustedEvent, ...(args as any[]))).rejects.toThrow(
      /outside media storage/,
    );
  });

  it('does not create anything outside the root when a traversal is refused', async () => {
    await expect(invoke('media:write', trustedEvent, '../escapou.png', BYTES)).rejects.toThrow();

    await expect(fs.access(path.join(USER_DATA, 'escapou.png'))).rejects.toThrow();
  });
});

describe('notify channels', () => {
  beforeEach(() => {
    electronMocks.notifications.length = 0;
  });

  it('rejects notify:show coming from an untrusted origin', async () => {
    await expect(
      invoke('notify:show', untrustedEvent, { title: 'Keres', body: 'digest' }),
    ).rejects.toThrow('Unauthorized IPC sender.');
    expect(electronMocks.notifications).toHaveLength(0);
  });

  it('shows the notification the renderer asked for', async () => {
    await expect(
      invoke('notify:show', trustedEvent, { title: 'Keres updates', body: 'Stories: 2' }),
    ).resolves.toBe(true);

    expect(electronMocks.notifications).toHaveLength(1);
    expect(electronMocks.notifications[0]).toMatchObject({
      title: 'Keres updates',
      body: 'Stories: 2',
      shown: true,
    });
  });

  it('quietly refuses an empty payload instead of showing a blank notification', async () => {
    await expect(invoke('notify:show', trustedEvent, { title: '  ', body: 'x' })).resolves.toBe(
      false,
    );
    await expect(invoke('notify:show', trustedEvent, undefined)).resolves.toBe(false);
    expect(electronMocks.notifications).toHaveLength(0);
  });

  it('focuses the running window when the notification is clicked', async () => {
    const focus = vi.fn();
    const fakeWindow = {
      isMinimized: () => false,
      isDestroyed: () => false,
      restore: vi.fn(),
      focus,
    };
    const { BrowserWindow } = await import('electron');
    (BrowserWindow as unknown as { getAllWindows: () => unknown[] }).getAllWindows = () => [
      fakeWindow,
    ];
    await invoke('notify:show', trustedEvent, { title: 'Keres', body: 'digest' });

    electronMocks.notifications[0].clickHandler?.();

    expect(focus).toHaveBeenCalledOnce();
  });
});

describe('closing the app while the vault is being written', () => {
  const readVault = async () =>
    JSON.parse(await fs.readFile(path.join(USER_DATA, 'auth-vault.json'), 'utf8')) as Record<
      string,
      string
    >;
  /** An encryption that takes a while, as the system keychain does. */
  const slowEncryption = (ms: number) =>
    electronMocks.encryptStringAsync.mockImplementationOnce(async (plain: string) => {
      await new Promise((resolve) => setTimeout(resolve, ms));
      return Buffer.from(`enc:${plain}`);
    });

  beforeEach(() => main.resetQuitFlushForTests());

  it('waits for a write still in flight, so the token it carries is not lost', async () => {
    slowEncryption(150);
    const writing = invoke('auth:write', trustedEvent, 'server-1', TOKENS);

    await main.flushVaultWrites();

    expect(Object.keys(await readVault())).toEqual(['server-1']);
    await writing;
  });

  it('holds the first quit until the write has landed, then quits', async () => {
    slowEncryption(150);
    const writing = invoke('auth:write', trustedEvent, 'server-1', TOKENS);
    const event = { preventDefault: vi.fn() };

    main.handleBeforeQuit(event);

    expect(event.preventDefault).toHaveBeenCalledOnce();
    expect(app.quit).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(app.quit).toHaveBeenCalledOnce());
    expect(Object.keys(await readVault())).toEqual(['server-1']);
    await writing;

    // The quit that comes back through is not held again.
    const second = { preventDefault: vi.fn() };
    main.handleBeforeQuit(second);
    expect(second.preventDefault).not.toHaveBeenCalled();
  });

  it('holds a sign-out in flight too', async () => {
    await invoke('auth:write', trustedEvent, 'server-1', TOKENS);
    const removing = invoke('auth:remove', trustedEvent, 'server-1');
    const event = { preventDefault: vi.fn() };

    main.handleBeforeQuit(event);
    await removing;
    await vi.waitFor(() => expect(app.quit).toHaveBeenCalledOnce());

    expect(await readVault()).toEqual({});
  });

  it('lets the app quit at once when nothing is being written', () => {
    const event = { preventDefault: vi.fn() };

    main.handleBeforeQuit(event);

    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(app.quit).not.toHaveBeenCalled();
  });

  it('does not hang on a write that never finishes', async () => {
    electronMocks.encryptStringAsync.mockImplementationOnce(() => new Promise(() => undefined));
    void invoke('auth:write', trustedEvent, 'server-1', TOKENS);

    const started = Date.now();
    await main.flushVaultWrites(60);

    expect(Date.now() - started).toBeLessThan(1000);
  });
});

import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ClientSyncEngine,
  heldScopeSaveReport,
  type ClientSyncEngineOptions,
  type PullExtrasImportArgs,
  type SyncErrorCategory,
} from '../client/ClientSyncEngine';
import { createConflictCoordinator } from '../client/ConflictCoordinator';
import type { SyncOperation } from '../protocol/SyncOperation';
import {
  FakeDatabase,
  FakeEvents,
  FakeHandler,
  FakeNotifier,
  FakeTransport,
  fakeLogger,
} from './fakes';

interface TestExtras {
  role?: string;
  publicFavorites?: unknown[];
}

const categorize = (error: unknown): SyncErrorCategory => {
  const message = error instanceof Error ? error.message : '';
  if (message.includes('abort')) return 'abort';
  if (message.includes('offline')) return 'offline';
  if (message.includes('not_found')) return 'not_found';
  if (message.includes('protocol')) return 'protocol_mismatch';
  if (message.includes('verification')) return 'policy_hold';
  if (message.includes('transient')) return 'transient';
  return 'other';
};

describe('ClientSyncEngine', () => {
  let database: FakeDatabase;
  let transport: FakeTransport<TestExtras>;
  let notifier: FakeNotifier;
  let events: FakeEvents;
  let onSyncSucceeded: ReturnType<typeof vi.fn>;
  let mediaSync: ReturnType<typeof vi.fn>;
  let importPullExtras: ReturnType<typeof vi.fn>;
  let createSession: ReturnType<typeof vi.fn>;
  let options: ClientSyncEngineOptions<TestExtras, { id: string; url?: string }, { id: string }>;
  let engine: ClientSyncEngine<TestExtras, { id: string; url?: string }, { id: string }>;

  const appliedAll = (request: { operations: Array<{ clientOperationId?: string }> }) => ({
    processed: request.operations.length,
    maxOperationVersion: 60,
    applied: request.operations.map((op, i) => ({
      clientOperationId: op.clientOperationId,
      operationVersion: 50 + i,
      entity: 'Chapter',
      entityId: 'chapter-1',
    })),
    conflicts: [],
  });

  beforeEach(() => {
    database = new FakeDatabase();
    database.seedScope({ id: 'story-1', userId: 'user-1', myRole: 'owner' });
    database.seedEntity('Chapter', { id: 'chapter-1', title: 'Original', version: 2 });
    transport = new FakeTransport<TestExtras>();
    transport.onPull = vi.fn(async () => ({
      operations: [],
      maxOperationVersion: 0,
      nextCursor: 0,
      hasMore: false,
      extras: { role: 'writer', publicFavorites: [] },
    }));
    transport.onPush = vi.fn(appliedAll) as never;
    notifier = new FakeNotifier();
    events = new FakeEvents();
    onSyncSucceeded = vi.fn(async () => {});
    mediaSync = vi.fn(async () => false);
    importPullExtras = vi.fn(async () => {});
    const handler = new FakeHandler(database, 'Chapter');
    createSession = vi.fn(() => ({
      transport: () => transport,
      hasServer: true,
      handle: transport,
    }));
    options = {
      notifier,
      events,
      logger: fakeLogger,
      createSession: createSession as never,
      createEntityHandlers: () => new Map([['Chapter', handler]]),
      createConflictRecorder: () =>
        createConflictCoordinator({
          store: database,
          database: () => database,
          events,
          logger: fakeLogger,
          newId: () => 'conflict-1',
        }),
      createDatabase: () => database,
      classifyError: categorize,
      onSyncSucceeded: onSyncSucceeded as never,
      media: { sync: mediaSync as never },
      importPullExtras: importPullExtras as never,
      readRoleFromExtras: (extras) => extras?.role,
      scopeEntityName: 'Story',
    };
    engine = new ClientSyncEngine(options);
  });

  const bindAndActivate = async () => {
    await engine.bindDatabase(database);
    await engine.activateScope('story-1', { id: 'server-1', url: 'http://server.test' });
  };

  it('walks the lifecycle from unbound to running and back', async () => {
    expect(engine.lifecycle).toBe('unbound');
    await engine.bindDatabase(database);
    expect(engine.lifecycle).toBe('idle');
    await engine.bindDatabase(database); // idempotent rebind
    await engine.activateScope('story-1', { id: 'server-1', url: 'http://server.test' });
    expect(engine.lifecycle).toBe('active');
    engine.startSync();
    expect(engine.lifecycle).toBe('running');
    await vi.waitFor(() => expect(transport.pullRequests.length).toBeGreaterThan(0));
    engine.stopSync();
    await engine.deactivateScope();
    expect(engine.lifecycle).toBe('idle');
    await engine.reset();
    expect(engine.lifecycle).toBe('unbound');
  });

  it('rejects activation without a bound database, scope or target URL', async () => {
    await expect(
      engine.activateScope('story-1', { id: 's', url: 'http://x.test' }),
    ).rejects.toThrow(/bind the database/);
    await engine.bindDatabase(database);
    expect(() => engine.activateScope('', { id: 's', url: 'http://x.test' })).toThrow(
      /scope is required/,
    );
    expect(() => engine.activateScope('story-1', { id: 's' })).toThrow(/target URL is required/);
  });

  it('runs a full cycle: applies the pull, pushes, persists cursors and role', async () => {
    await bindAndActivate();
    database.seedOperation({
      id: 'local-1',
      operationType: 'update',
      payload: JSON.stringify({ version: 3, title: 'Mine' }),
    });
    transport.onPull = vi.fn(async () => ({
      operations: [
        {
          entity: 'Chapter',
          id: 'chapter-2',
          type: 'create',
          operationVersion: 44,
          originatingUser: 'user-2',
          version: 1,
          data: { title: 'From server', version: 1 },
        } as SyncOperation,
      ],
      maxOperationVersion: 44,
      nextCursor: 44,
      hasMore: false,
      extras: { role: 'writer', publicFavorites: [{ id: 'fav-1' }] },
    }));
    database.registerEntity('Chapter');

    const report = await engine.syncScopeNow('story-1');
    expect(report).toEqual({ conflicts: 0, refusals: [] });
    expect(database.entity('Chapter', 'chapter-2')).toMatchObject({ title: 'From server' });
    expect(database.journalRow('local-1')?.isSynced).toBe(true);
    const story = await database.scope('story-1');
    expect(story).toMatchObject({ lastServerSyncedLog: 44, myRole: 'writer' });
    expect(events.emitted).toContainEqual(['scope_role_changed', 'story-1']);
    expect(onSyncSucceeded).toHaveBeenCalled();
    expect(mediaSync).toHaveBeenCalled();
    expect(importPullExtras).toHaveBeenCalledWith(expect.objectContaining({ scopeId: 'story-1' }));
  });

  it('skips the push and the cursor when the pull is offline', async () => {
    await bindAndActivate();
    transport.onPull = vi.fn(async () => {
      throw new Error('offline');
    });
    const report = await engine.syncScopeNow('story-1');
    expect(report).toEqual({ conflicts: 0, refusals: [] });
    expect(transport.pushRequests).toHaveLength(0);
    const story = await database.scope('story-1');
    expect(story?.lastServerSyncedLog).toBe(0);
  });

  it('deactivates and notifies when the scope is gone on the server', async () => {
    await bindAndActivate();
    transport.onPull = vi.fn(async () => {
      throw new Error('not_found');
    });
    await engine.syncScopeNow('story-1');
    expect(notifier.calls).toContainEqual(['scopeNotFound']);
    expect(engine.lifecycle).toBe('idle');
  });

  it('notifies a protocol mismatch from the push phase', async () => {
    await bindAndActivate();
    database.seedOperation({
      id: 'local-1',
      operationType: 'update',
      payload: JSON.stringify({ version: 3, title: 'Mine' }),
    });
    transport.onPush = vi.fn(async () => {
      throw new Error('protocol mismatch');
    }) as never;
    await engine.syncScopeNow('story-1');
    expect(notifier.calls).toContainEqual(['protocolMismatch']);
  });

  it('reports a save held behind an open conflict on the scope record', async () => {
    await bindAndActivate();
    await database.insert({
      id: 'conflict-1',
      scopeId: 'story-1',
      entityType: 'Story',
      entityId: 'story-1',
      reason: 'concurrent_edit',
      localOperationType: 'update',
      localOperationIds: '[]',
      localValues: '{"title":"Mine"}',
      serverValues: '{"title":"Theirs"}',
      clientVersion: 1,
      serverVersion: 2,
      message: null,
      detectedAt: new Date(),
    });
    const report = await engine.syncScopeNow('story-1');
    expect(report.conflicts).toBe(1);
    expect(report.refusals[0]).toMatchObject({ entity: 'Story', entityId: 'story-1' });
  });

  it('does nothing for a scope that is not active', async () => {
    await bindAndActivate();
    const report = await engine.syncScopeNow('story-2');
    expect(report).toEqual({ conflicts: 0, refusals: [] });
    expect(transport.pullRequests).toHaveLength(0);
  });

  it('passes through transfer hooks and tolerates their absence', async () => {
    const target = { id: 'server-1', url: 'http://server.test' };
    expect(await engine.fetchScopePreviews(target)).toEqual([]);
    expect(await engine.fetchScopePreviewsOrNull(target)).toBeNull();
    await expect(
      engine.downloadAndImportScope('server-1', 'story-9', 'user-1', 'owner'),
    ).resolves.toBeUndefined();
    await expect(engine.uploadNewScope('story-9', target, 'user-1')).rejects.toThrow(
      /no scope upload/,
    );

    const hooked = new ClientSyncEngine({
      ...options,
      fetchScopePreviews: vi.fn(async () => [{ id: 'story-9' }]) as never,
      downloadAndImportScope: vi.fn(async () => {}) as never,
    });
    expect(await hooked.fetchScopePreviews(target)).toEqual([{ id: 'story-9' }]);
    await expect(
      hooked.downloadAndImportScope('server-1', 'story-9', 'user-1', 'owner'),
    ).resolves.toBeUndefined();
  });

  it('wires the realtime probe to the active target only', async () => {
    await bindAndActivate();
    const probe = vi.fn(() => true);
    engine.setRealtimeProbe(probe);
    engine.realtimeLinkChanged('server-1');
    engine.realtimeLinkChanged('other-server');
    engine.setRealtimeProbe(null);
    engine.realtimeLinkChanged('server-1');
  });

  it('requestSync runs a cycle on demand and the realtime probe relaxes the cadence', async () => {
    await bindAndActivate();
    engine.setRealtimeProbe(() => true);
    engine.startSync();
    await vi.waitFor(() => expect(transport.pullRequests.length).toBeGreaterThan(0));
    engine.stopSync();
    engine.setRealtimeProbe(null);
    engine.realtimeLinkChanged('server-1');
    await engine.activateScope('story-1', { id: 'server-1', url: 'http://server.test' });
    engine.requestSync();
    await vi.waitFor(() => expect(transport.pullRequests.length).toBeGreaterThan(1));
  });

  it('performSync guards return ok without a scope, server or database', async () => {
    const signal = new AbortController().signal;
    await expect(
      (engine as never as { performSync(s: AbortSignal): Promise<string> }).performSync(signal),
    ).resolves.toBe('ok');
    await bindAndActivate();
    (engine as unknown as { session: unknown }).session = {
      transport: () => transport,
      hasServer: false,
      handle: null,
    };
    await expect(
      (engine as never as { performSync(s: AbortSignal): Promise<string> }).performSync(signal),
    ).resolves.toBe('ok');
    expect(engine.lifecycle).toBe('idle');
    await bindAndActivate();
    (engine as unknown as { _db: unknown })._db = null;
    await expect(
      (engine as never as { performSync(s: AbortSignal): Promise<string> }).performSync(signal),
    ).resolves.toBe('ok');
  });

  it('performSync deactivates when the story is not stored locally', async () => {
    await engine.bindDatabase(database);
    await engine.activateScope('story-missing', { id: 'server-1', url: 'http://server.test' });
    const report = await engine.syncScopeNow('story-missing');
    expect(report).toEqual({ conflicts: 0, refusals: [] });
    expect(engine.lifecycle).toBe('idle');
  });

  it('advances the favourites cursor only for extras-entity operations', async () => {
    const favoriteHandler = new FakeHandler(database, 'Favorite');
    const favEngine = new ClientSyncEngine({
      ...options,
      pullHooks: { extrasCursorEntity: 'Favorite' },
      createEntityHandlers: () =>
        new Map([
          ['Chapter', new FakeHandler(database, 'Chapter')],
          ['Favorite', favoriteHandler],
        ]),
    });
    await favEngine.bindDatabase(database);
    await favEngine.activateScope('story-1', { id: 'server-1', url: 'http://server.test' });
    transport.onPull = vi.fn(async () => ({
      operations: [
        {
          entity: 'Favorite',
          id: 'fav-1',
          type: 'create',
          operationVersion: 33,
          originatingUser: 'user-2',
          version: 1,
          data: { entityType: 'Chapter', entityId: 'chapter-1', version: 1 },
        } as SyncOperation,
        {
          entity: 'Chapter',
          id: 'chapter-3',
          type: 'create',
          operationVersion: 40,
          originatingUser: 'user-2',
          version: 1,
          data: { title: 'New', version: 1 },
        } as SyncOperation,
      ],
      maxOperationVersion: 40,
      nextCursor: 40,
      hasMore: false,
      extras: { role: 'owner', publicFavorites: [] },
    }));
    await favEngine.syncScopeNow('story-1');
    const story = await database.scope('story-1');
    expect(story?.lastServerSyncedLog).toBe(40);
    expect(story?.extrasCursor).toBe(33);
  });

  it.each([
    ['protocol', 'protocolMismatch'],
    ['verification', null],
    ['transient', null],
    ['boom', 'syncFailed'],
  ])('pull phase %s error: notifies %s and still pushes', async (message, note) => {
    await bindAndActivate();
    database.seedOperation({
      id: 'local-1',
      operationType: 'update',
      payload: JSON.stringify({ version: 3, title: 'Mine' }),
    });
    transport.onPull = vi.fn(async () => {
      throw new Error(message);
    });
    await engine.syncScopeNow('story-1');
    if (note === 'syncFailed') {
      expect(notifier.calls).toContainEqual([
        'syncFailed',
        expect.objectContaining({
          phase: 'pull',
          scopeId: 'story-1',
          message: expect.stringContaining('boom'),
        }),
      ]);
    } else if (note) expect(notifier.calls).toContainEqual([note]);
    else
      expect(notifier.calls.map((call) => call[0])).not.toEqual(
        expect.arrayContaining(['protocolMismatch', 'syncFailed', 'pushFailed', 'scopeNotFound']),
      );
    expect(transport.pushRequests).toHaveLength(1);
  });

  it('aborts the cycle quietly when the pull is aborted', async () => {
    await bindAndActivate();
    transport.onPull = vi.fn(async () => {
      throw new Error('abort');
    });
    const report = await engine.syncScopeNow('story-1');
    expect(report).toEqual({ conflicts: 0, refusals: [] });
    expect(notifier.calls).toHaveLength(0);
  });

  it.each([
    ['offline', null],
    ['protocol', 'protocolMismatch'],
    ['verification', null],
    ['transient', null],
    ['boom', 'pushFailed'],
  ])('push phase %s error handling', async (message, note) => {
    await bindAndActivate();
    database.seedOperation({
      id: 'local-1',
      operationType: 'update',
      payload: JSON.stringify({ version: 3, title: 'Mine' }),
    });
    transport.onPull = vi.fn(async () => ({
      operations: [
        {
          entity: 'Chapter',
          id: 'chapter-5',
          type: 'create',
          operationVersion: 21,
          originatingUser: 'user-2',
          version: 1,
          data: { title: 'Pulled', version: 1 },
        } as SyncOperation,
      ],
      maxOperationVersion: 21,
      nextCursor: 21,
      hasMore: false,
      extras: { role: 'owner', publicFavorites: [] },
    }));
    transport.onPush = vi.fn(async () => {
      throw new Error(message);
    }) as never;
    await engine.syncScopeNow('story-1');
    if (note === 'pushFailed') {
      expect(notifier.calls).toContainEqual([
        'pushFailed',
        expect.objectContaining({
          phase: 'push',
          scopeId: 'story-1',
          message: expect.stringContaining('boom'),
        }),
      ]);
    } else if (note) expect(notifier.calls).toContainEqual([note]);
    else
      expect(notifier.calls.map((call) => call[0])).not.toEqual(
        expect.arrayContaining(['protocolMismatch', 'syncFailed', 'pushFailed', 'scopeNotFound']),
      );
    // The pull progress persists even when the push cannot complete.
    expect((await database.scope('story-1'))?.lastServerSyncedLog).toBe(21);
  });

  it('push not_found persists the pull progress, notifies and deactivates', async () => {
    await bindAndActivate();
    database.seedOperation({
      id: 'local-1',
      operationType: 'update',
      payload: JSON.stringify({ version: 3, title: 'Mine' }),
    });
    transport.onPush = vi.fn(async () => {
      throw new Error('not_found');
    }) as never;
    await engine.syncScopeNow('story-1');
    expect(notifier.calls).toContainEqual(['scopeNotFound']);
    expect(engine.lifecycle).toBe('idle');
  });

  it.each([
    ['protocol', 'protocolMismatch'],
    ['verification', null],
    ['offline', null],
    ['boom', 'syncFailed'],
  ])('outer phase %s error handling', async (message, note) => {
    const throwingDatabase = new FakeDatabase();
    throwingDatabase.seedScope({ id: 'story-1', userId: 'user-1' });
    throwingDatabase.scope = vi.fn(async () => {
      throw new Error(message);
    }) as never;
    const outer = new ClientSyncEngine({
      ...options,
      createDatabase: () => throwingDatabase as never,
      createConflictRecorder: () => options.createConflictRecorder(database),
    });
    await outer.bindDatabase(throwingDatabase);
    await outer.activateScope('story-1', { id: 'server-1', url: 'http://server.test' });
    await outer.syncScopeNow('story-1');
    if (note === 'syncFailed') {
      expect(notifier.calls).toContainEqual([
        'syncFailed',
        expect.objectContaining({
          phase: 'cycle',
          scopeId: 'story-1',
          message: expect.stringContaining('boom'),
        }),
      ]);
    } else if (note) expect(notifier.calls).toContainEqual([note]);
  });

  it('syncScopeNow returns empty when the cycle itself blows up', async () => {
    const broken = new ClientSyncEngine({
      ...options,
      createDatabase: () => {
        throw new Error('db gone');
      },
    });
    await broken.bindDatabase(database);
    await broken.activateScope('story-1', { id: 'server-1', url: 'http://server.test' });
    await expect(broken.syncScopeNow('story-1')).resolves.toEqual({ conflicts: 0, refusals: [] });
  });

  it('syncScopeNow notices the scope changed under it', async () => {
    await bindAndActivate();
    let release!: () => void;
    transport.onPull = vi.fn(
      () =>
        new Promise((resolve) => {
          release = () =>
            resolve({
              operations: [],
              maxOperationVersion: 0,
              nextCursor: 0,
              hasMore: false,
              extras: { role: 'owner', publicFavorites: [] },
            });
        }),
    ) as never;
    const cycling = engine.syncScopeNow('story-1');
    await vi.waitFor(() => expect(transport.pullRequests.length).toBe(1));
    (engine as unknown as { scopeId: string }).scopeId = 'other-story';
    release();
    await expect(cycling).resolves.toEqual({ conflicts: 0, refusals: [] });
    (engine as unknown as { scopeId: string }).scopeId = 'story-1';
  });

  it('conflict recorder and abort signal fail loudly outside a bound cycle', async () => {
    const fresh = new ClientSyncEngine(options);
    expect(() => (fresh as unknown as { conflictRecorder: unknown }).conflictRecorder).toThrow(
      /before bindDatabase/,
    );
    expect(() =>
      (
        engine as unknown as { push: { context: { abortSignal(): AbortSignal } } }
      ).push.context.abortSignal(),
    ).toThrow(/outside an active cycle/);
  });

  it('times out a context transition whose cycle never finishes, then leaves the new scope alone', async () => {
    vi.useFakeTimers();
    try {
      await bindAndActivate();
      let release!: () => void;
      transport.onPull = vi.fn(
        () =>
          new Promise((resolve) => {
            release = () =>
              resolve({
                operations: [],
                maxOperationVersion: 0,
                nextCursor: 0,
                hasMore: false,
                extras: { role: 'owner', publicFavorites: [] },
              });
          }),
      ) as never;
      engine.startSync();
      await vi.waitFor(() => expect(transport.pullRequests.length).toBe(1));
      const transitioning = engine.deactivateScope();
      const assertion = expect(transitioning).rejects.toThrow(/context transition timed out/);
      await vi.advanceTimersByTimeAsync(46_000);
      await assertion;
      // The abandoned cycle now ends for the old scope; the active one is untouched.
      (engine as unknown as { scopeId: string }).scopeId = 'story-2';
      release();
      await vi.waitFor(() => expect(transport.pullRequests.length).toBe(1));
      expect((engine as unknown as { scopeId: string }).scopeId).toBe('story-2');
    } finally {
      vi.useRealTimers();
    }
  });

  it('heldScopeSaveReport reads pending conflicts of the scope record only', async () => {
    await database.insert({
      id: 'conflict-1',
      scopeId: 'story-1',
      entityType: 'Story',
      entityId: 'story-1',
      reason: 'validation',
      localOperationType: 'update',
      localOperationIds: '[]',
      localValues: '{}',
      serverValues: null,
      clientVersion: null,
      serverVersion: null,
      message: 'bad',
      detectedAt: new Date(),
    });
    // A quarantine (validation without a snapshot) holds nothing new.
    expect(await heldScopeSaveReport(database, 'story-1', 'Story')).toEqual({
      conflicts: 0,
      refusals: [],
    });
  });

  it('syncScopeNow returns what the push refused in this very cycle', async () => {
    await bindAndActivate();
    database.seedOperation({ id: 'local-bad', operationType: 'update', payload: 'not json' });
    database.seedOperation({
      id: 'local-2',
      operationType: 'update',
      payload: JSON.stringify({ version: 2, title: 'Valid' }),
    });

    const report = await engine.syncScopeNow('story-1');

    // The quarantined op is answered for from this push, not read back as a held save (a
    // read-back would filter the validation quarantine out and report nothing). It counts as a
    // conflict but is no server refusal, so the refusals list stays empty.
    expect(report).toEqual({ conflicts: 1, refusals: [] });
    expect(database.conflicts).toHaveLength(1);
    expect(database.conflicts[0]).toMatchObject({ reason: 'validation', entityId: 'chapter-1' });
    expect(database.journalRow('local-2')?.isSynced).toBe(true);
  });

  it('classifies an AbortError by its name when the host gives no classifier', async () => {
    const bare = new ClientSyncEngine<TestExtras, { id: string; url?: string }, { id: string }>({
      ...options,
      classifyError: undefined,
    });
    await bare.bindDatabase(database);
    await bare.activateScope('story-1', { id: 'server-1', url: 'http://server.test' });
    transport.onPull = vi.fn(async () => {
      const error = new Error('The operation was aborted');
      error.name = 'AbortError';
      throw error;
    });

    const report = await bare.syncScopeNow('story-1');

    expect(report).toEqual({ conflicts: 0, refusals: [] });
    expect(notifier.calls).toHaveLength(0);
    await bare.reset();
  });

  it('hands the pull-extras import an applyRemoteCreate that writes through the handler', async () => {
    await bindAndActivate();
    database.registerEntity('Chapter');
    importPullExtras.mockImplementation((async (args: PullExtrasImportArgs<TestExtras>) => {
      const handler = args.handlers.get('Chapter');
      if (!handler) throw new Error('no Chapter handler handed over');
      await args.applyRemoteCreate(
        {
          entity: 'Chapter',
          id: 'chapter-9',
          type: 'create',
          operationVersion: 50,
          originatingUser: 'user-2',
          version: 1,
          data: { title: 'Via extras', version: 1 },
        } as SyncOperation,
        handler,
      );
    }) as never);

    await engine.syncScopeNow('story-1');

    expect(database.entity('Chapter', 'chapter-9')).toMatchObject({ title: 'Via extras' });
  });

  it('an abandoned cycle ending after a timed-out transition does not clear the new scope', async () => {
    vi.useFakeTimers();
    try {
      await bindAndActivate();
      let release!: (error: Error) => void;
      transport.onPull = vi.fn(
        () =>
          new Promise((_resolve, reject) => {
            release = reject;
          }),
      ) as never;
      engine.startSync();
      await vi.waitFor(() => expect(transport.pullRequests.length).toBe(1));
      const transitioning = engine.deactivateScope();
      const assertion = expect(transitioning).rejects.toThrow(/context transition timed out/);
      await vi.advanceTimersByTimeAsync(46_000);
      await assertion;
      // A new scope is active now; the abandoned cycle ends on the gone story and must leave it alone.
      (engine as unknown as { scopeId: string }).scopeId = 'story-2';
      release(new Error('not_found'));
      await vi.waitFor(() => expect(notifier.calls).toContainEqual(['scopeNotFound']));
      expect((engine as unknown as { scopeId: string }).scopeId).toBe('story-2');
    } finally {
      vi.useRealTimers();
    }
  });
});

import type { StoryCapabilities } from '@keres/shared';
import {
  appContextFromGenericContext,
  importKeresPublicFavorites,
} from '@/src/services/sync/clientSyncAdapters';

/**
 * The app-shaped context rebuilt for the fold strategies: every accessor must land on the
 * generic cycle context it was derived from, and the ones the folds must not use say so.
 */
describe('appContextFromGenericContext', () => {
  it('delegates transport, database, abort signal and the narrowed conflict recorder', async () => {
    const database = { handle: true };
    const transport = { push: jest.fn(), pull: jest.fn() };
    const recordConflict = jest.fn();
    const refreshServerSnapshot = jest.fn();
    const abort = new AbortController();
    const context = {
      databaseHandle: () => database,
      database: () => ({}),
      scopeId: () => 'story-1',
      transport: () => transport,
      conflictService: () => ({ recordConflict, refreshServerSnapshot }),
      notifier: () => {
        throw new Error('unreachable');
      },
      abortSignal: () => abort.signal,
      events: {},
      logger: console,
    } as never;

    const app = appContextFromGenericContext(context);

    expect(app.db()).toBe(database);
    expect(app.storyId()).toBe('story-1');
    expect(app.transport!()).toBe(transport);
    expect(app.abortSignal()).toBe(abort.signal);

    const recorder = app.conflictService()!;
    await recorder.recordConflict({
      storyId: 'story-1',
      entityType: 'Tag',
      entityId: 't1',
    } as never);
    expect(recordConflict).toHaveBeenCalledWith(
      expect.objectContaining({ scopeId: 'story-1', entityType: 'Tag' }),
    );
    await recorder.refreshServerSnapshot({
      storyId: 'story-1',
      entityType: 'Tag',
      entityId: 't1',
      serverValues: {},
      serverVersion: 2,
    } as never);
    expect(refreshServerSnapshot).toHaveBeenCalledWith(
      expect.objectContaining({ scopeId: 'story-1', serverVersion: 2 }),
    );

    expect(() => app.client()).toThrow('fold strategies do not use the HTTP client');
    expect(() => app.notifier()).toThrow(/notifier/i);
  });
});

describe('importKeresPublicFavorites capability handling', () => {
  it('persists the snapshot, purges newly hidden types and applies revealed rows', async () => {
    const previous: StoryCapabilities = {
      role: 'custom:r',
      epoch: 1,
      read: { Tag: 'all', Scene: 'none' },
      write: { Tag: true },
    };
    const next: StoryCapabilities = {
      role: 'custom:r',
      epoch: 2,
      read: { Tag: 'none', Scene: 'all' },
      write: { Tag: false },
    };
    const written = jest.fn(async () => undefined);
    const database = {
      scope: async () => ({ capabilities: previous, capabilityEpoch: 1 }),
      writeScopeSyncState: jest.fn(async () => undefined),
      writeEntityFields: written,
      listEntityIds: async (entityType: string) => (entityType === 'Tag' ? ['tag-1', 'tag-2'] : []),
    } as never;
    const applied: unknown[] = [];
    const handlers = new Map([
      [
        'Scene',
        {
          getById: async () => undefined,
        },
      ],
    ]) as never;

    await importKeresPublicFavorites({
      scopeId: 'story-1',
      extras: {
        capabilities: next,
        revealedRows: {
          Scene: [{ id: 'scene-1', storyId: 'story-1', version: 3, isDeleted: false }],
        },
      },
      handlers,
      database,
      applyRemoteCreate: async (operation) => {
        applied.push(operation);
      },
      events: { emit: jest.fn() } as never,
    });

    expect(
      (database as unknown as { writeScopeSyncState: jest.Mock }).writeScopeSyncState,
    ).toHaveBeenCalledWith('story-1', {
      capabilities: next,
      capabilityEpoch: 2,
    });
    expect(written).toHaveBeenCalledTimes(2);
    expect(written).toHaveBeenCalledWith(
      'Tag',
      'tag-1',
      expect.objectContaining({ isDeleted: true }),
    );
    expect(applied).toHaveLength(1);
    expect(applied[0]).toMatchObject({ entity: 'Scene', id: 'scene-1' });
  });

  it('skips revealed rows with no handler, and purges/reveals unmapped types without events', async () => {
    const previous: StoryCapabilities = {
      role: 'custom:r',
      epoch: 1,
      read: { FutureEntity: 'all', Tag: 'all' },
      write: {},
    };
    const next: StoryCapabilities = {
      role: 'custom:r',
      epoch: 2,
      read: { FutureEntity: 'none', Tag: 'all' },
      write: {},
    };
    const written = jest.fn(async () => undefined);
    const database = {
      scope: async () => ({ capabilities: previous, capabilityEpoch: 1 }),
      writeScopeSyncState: jest.fn(async () => undefined),
      writeEntityFields: written,
      listEntityIds: async (entityType: string) =>
        entityType === 'FutureEntity' ? ['stat-1'] : [],
    } as never;
    const applied: Array<{ entity: string; id: string; version: number }> = [];
    const handlers = new Map([['FutureEntity', { getById: async () => undefined }]]) as never;
    const emit = jest.fn();

    await importKeresPublicFavorites({
      scopeId: 'story-1',
      extras: {
        capabilities: next,
        revealedRows: {
          Tag: [{ id: 'tag-9', storyId: 'story-1', version: 2, isDeleted: false }],
          FutureEntity: [{ id: 'stat-2', storyId: 'story-1', isDeleted: false }],
        },
      },
      handlers,
      database,
      applyRemoteCreate: async (operation) => {
        applied.push(operation as never);
      },
      events: { emit } as never,
    });

    expect(written).toHaveBeenCalledWith(
      'FutureEntity',
      'stat-1',
      expect.objectContaining({ isDeleted: true }),
    );
    // Tag has no handler here, so its revealed row is skipped; FutureEntity's row carries no
    // version, so it applies as version 1.
    expect(applied).toEqual([
      expect.objectContaining({ entity: 'FutureEntity', id: 'stat-2', version: 1 }),
    ]);
    // FutureEntity has no UI change event: neither the purge nor the reveal emits one.
    expect(emit).not.toHaveBeenCalled();
  });

  it('does nothing without a database or snapshot', async () => {
    await expect(
      importKeresPublicFavorites({
        scopeId: 'story-1',
        extras: {},
        handlers: new Map() as never,
        applyRemoteCreate: async () => undefined,
        events: { emit: jest.fn() } as never,
      }),
    ).resolves.toBeUndefined();
  });
});

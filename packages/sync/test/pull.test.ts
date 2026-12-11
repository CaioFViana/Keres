import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SyncPull } from '../client/Pull.js';
import type { SyncOperation } from '../protocol/SyncOperation.js';
import { FakeDatabase, FakeHandler, FakeTransport, makeContext } from './fakes.js';

interface TestExtras {
  lastPublicFavoriteVersion?: number;
  favorites?: { count: number; maxVersion: number };
  role?: string;
  publicFavorites?: unknown[];
  favoritesFingerprint?: { count: number; maxVersion: number };
}

const update = (over: Record<string, unknown> = {}): SyncOperation =>
  ({
    entity: 'Chapter',
    id: 'chapter-1',
    type: 'update',
    operationVersion: 10,
    originatingUser: 'user-2',
    changes: { version: 3, title: 'Server title' },
    ...over,
  }) as SyncOperation;

describe('SyncPull', () => {
  let database: FakeDatabase;
  let transport: FakeTransport<TestExtras>;
  let handler: FakeHandler;
  let rebase: ReturnType<typeof vi.fn>;
  let pull: SyncPull<TestExtras>;
  let builtExtras: Array<{ cursor: number; extrasCursor: number; fingerprint: unknown }>;

  beforeEach(() => {
    database = new FakeDatabase();
    database.seedStory({ id: 'story-1', userId: 'user-1' });
    transport = new FakeTransport<TestExtras>();
    handler = new FakeHandler(database, 'Chapter');
    database.seedEntity('Chapter', { id: 'chapter-1', title: 'Original', version: 2 });
    rebase = vi.fn(async () => {});
    builtExtras = [];
    pull = new SyncPull<TestExtras>({
      context: makeContext<TestExtras>({ database, transport }),
      rebasePendingOperations: rebase as never,
      arranged: { Scene: { positionField: 'index', containerFields: ['chapterId'] } },
      extrasCursorEntity: 'Favorite',
      buildRequestExtras: (state) => {
        builtExtras.push({
          cursor: state.cursor,
          extrasCursor: state.extrasCursor,
          fingerprint: state.fingerprint,
        });
        return {
          lastPublicFavoriteVersion: state.extrasCursor,
          favorites: state.fingerprint ?? undefined,
        };
      },
      fingerprintFromExtras: (extras) => extras?.favoritesFingerprint,
      mergeExtras: (previous, next) => ({
        role: next?.role ?? previous?.role,
        publicFavorites: next?.publicFavorites ?? previous?.publicFavorites,
        favoritesFingerprint: next?.favoritesFingerprint ?? previous?.favoritesFingerprint,
      }),
    });
  });

  it('pages until a short page, advancing both cursors and adopting the fingerprint', async () => {
    const page = (from: number, count: number, extras: TestExtras) => ({
      operations: Array.from({ length: count }, (_, i) =>
        update({
          id: `chapter-${from + i}`,
          operationVersion: from + i,
          changes: { version: 1 },
        }),
      ),
      maxOperationVersion: from + count - 1,
      nextCursor: from + count - 1,
      hasMore: count > 0,
      extras,
    });
    transport.onPull = vi
      .fn()
      .mockResolvedValueOnce(
        page(1, 500, {
          role: 'writer',
          favoritesFingerprint: { count: 4, maxVersion: 9 },
        }),
      )
      .mockResolvedValueOnce(page(501, 2, { role: 'writer' }));

    const result = await pull.fetchRemoteUpdates({
      lastSyncedLog: 0,
      lastPublicFavoriteLog: 3,
      favoriteBehavior: 'individual_public',
      favoritesFingerprint: { count: 1, maxVersion: 1 },
    });

    expect(result.updates).toHaveLength(502);
    expect(result.extras.role).toBe('writer');
    expect(transport.pullRequests).toHaveLength(2);
    expect(transport.pullRequests[1].cursor).toBe(500);
    expect(builtExtras[1].fingerprint).toEqual({ count: 4, maxVersion: 9 });
    expect(builtExtras[0].extrasCursor).toBe(3);
  });

  it('advances the extras cursor only by delivered extras-entity operations', async () => {
    const fullPage = Array.from({ length: 500 }, (_, i) =>
      update({
        id: `chapter-${i + 1}`,
        operationVersion: i + 1,
        changes: { version: 1 },
        ...(i === 39 ? { entity: 'Favorite', id: 'fav-1' } : {}),
      }),
    );
    transport.onPull = vi
      .fn()
      .mockResolvedValueOnce({
        operations: fullPage,
        maxOperationVersion: 500,
        nextCursor: 500,
        hasMore: true,
        extras: {},
      })
      .mockResolvedValueOnce({
        operations: [],
        maxOperationVersion: 500,
        nextCursor: 500,
        hasMore: false,
        extras: {},
      });
    await pull.fetchRemoteUpdates({
      lastSyncedLog: 0,
      lastPublicFavoriteLog: 3,
      favoriteBehavior: 'individual',
      maxPages: 5,
    });
    expect(builtExtras[1].extrasCursor).toBe(40);
  });

  it('respects the page ceiling and propagates transport failures', async () => {
    transport.onPull = vi.fn(async (request) => ({
      operations: Array.from({ length: 500 }, (_, i) =>
        update({ operationVersion: request.cursor + i + 1, changes: { version: 1 } }),
      ),
      maxOperationVersion: request.cursor + 500,
      nextCursor: request.cursor + 500,
      hasMore: true,
      extras: {},
    }));
    const result = await pull.fetchRemoteUpdates({
      lastSyncedLog: 0,
      lastPublicFavoriteLog: 0,
      favoriteBehavior: 'individual',
      maxPages: 1,
    });
    expect(result.updates).toHaveLength(500);

    transport.onPull = vi.fn(async () => {
      throw new Error('offline');
    });
    await expect(
      pull.fetchRemoteUpdates({
        lastSyncedLog: 0,
        lastPublicFavoriteLog: 0,
        favoriteBehavior: 'individual',
      }),
    ).rejects.toThrow('offline');
  });

  it('records remote operations locally with the server id and local sequencing', async () => {
    await pull.recordRemoteOperationLocally(
      update({ operationId: 'server-op-1', operationVersion: 77 }),
    );
    const row = database.journalRow('server-op-1');
    expect(row).toMatchObject({
      storyId: 'story-1',
      userId: 'user-2',
      operationType: 'update',
      serverOperationVersion: 77,
      isSynced: true,
    });
    expect(JSON.parse(row!.payload)).toMatchObject({ title: 'Server title' });
  });

  it('recognizes an echo by server version and settles a lost ack', async () => {
    expect(await pull.isOwnEchoedOperation(update({ operationVersion: undefined }))).toBe(false);
    database.seedOperation({
      id: 'echo-1',
      isSynced: true,
      serverOperationVersion: 10,
      operationType: 'update',
    });
    expect(await pull.isOwnEchoedOperation(update())).toBe(true);

    database.seedOperation({ id: 'local-op-1', operationType: 'update' });
    const lostAck = update({ operationVersion: 25, clientOperationId: 'local-op-1' });
    expect(await pull.isOwnEchoedOperation(lostAck)).toBe(true);
    expect(database.journalRow('local-op-1')).toMatchObject({
      isSynced: true,
      serverOperationVersion: 25,
    });
  });

  it('aligns an echoed row with the server-recorded fields only', async () => {
    await pull.alignEchoedWholeRow(
      update({ changes: { version: 3, title: 'Normalized' } }),
      handler,
    );
    expect(database.entity('Chapter', 'chapter-1')).toMatchObject({ title: 'Normalized' });
  });

  it('applies a create with the scope id filled in, and as an update when the row exists', async () => {
    const create = {
      entity: 'Chapter',
      id: 'chapter-9',
      type: 'create',
      operationVersion: 20,
      originatingUser: 'user-2',
      version: 1,
      data: { title: 'Created', version: 1 },
    } as unknown as SyncOperation;
    await pull.applyRemoteCreate(create, handler);
    expect(database.entity('Chapter', 'chapter-9')).toMatchObject({
      title: 'Created',
      storyId: 'story-1',
    });

    await pull.applyRemoteCreate(
      { ...create, data: { title: 'Changed', version: 2 } } as SyncOperation,
      handler,
    );
    expect(database.entity('Chapter', 'chapter-9')).toMatchObject({ title: 'Changed' });
  });

  it('applies a remote delete bringing the tombstone to the server version', async () => {
    const tombstone = {
      entity: 'Chapter',
      id: 'chapter-1',
      type: 'delete',
      operationVersion: 30,
      originatingUser: 'user-2',
      version: 6,
      data: { title: 'Final', version: 6, isDeleted: true },
    } as unknown as SyncOperation;
    await pull.applyRemoteDelete(tombstone as never, handler);
    expect(database.entity('Chapter', 'chapter-1')).toMatchObject({
      title: 'Final',
      version: 6,
      isDeleted: true,
    });
  });

  it('folds a moved version into pending conflicts', async () => {
    database.seedStory({ id: 'story-1' });
    await database.insert({
      id: 'conflict-1',
      storyId: 'story-1',
      entityType: 'Chapter',
      entityId: 'chapter-1',
      reason: 'concurrent_edit',
      localOperationType: 'update',
      localOperationIds: '[]',
      localValues: '{}',
      serverValues: null,
      clientVersion: 2,
      serverVersion: 3,
      message: null,
      detectedAt: new Date(),
    });
    await pull.foldVersionIntoConflicts(update({ version: 8 }));
    expect(database.conflicts[0].serverVersion).toBe(8);
    await pull.foldVersionIntoConflicts(update({ id: undefined }));
  });

  const seedPending = (
    over: { operationType?: string; payload: object } = { payload: { version: 3, title: 'Mine' } },
  ) =>
    database.seedOperation({
      id: 'local-1',
      operationType: over.operationType ?? 'update',
      payload: JSON.stringify(over.payload),
    });

  const pendingOps = () => database.readPendingForEntity('story-1', 'Chapter', 'chapter-1');

  it('merges non-overlapping fields and rebases the local chain', async () => {
    seedPending();
    const outcome = await pull.reconcileRemoteUpdate(
      update({ version: 5, changes: { version: 5, name: 'Server name' } }),
      await pendingOps(),
      handler,
    );
    expect(outcome.conflicted).toBe(false);
    expect(database.entity('Chapter', 'chapter-1')).toMatchObject({ name: 'Server name' });
    expect(database.conflicts).toHaveLength(0);
    expect(rebase).toHaveBeenCalledWith(
      expect.arrayContaining([expect.objectContaining({ id: 'local-1' })]),
      5,
    );
  });

  it('records a concurrent_edit conflict on contested fields', async () => {
    seedPending();
    const outcome = await pull.reconcileRemoteUpdate(
      update({ version: 5, changes: { version: 5, title: 'Theirs' } }),
      await pendingOps(),
      handler,
    );
    expect(outcome.conflicted).toBe(true);
    expect(database.conflicts).toHaveLength(1);
    expect(database.conflicts[0]).toMatchObject({ reason: 'concurrent_edit' });
    expect(database.entity('Chapter', 'chapter-1')).toMatchObject({ title: 'Original' });
  });

  it('records deleted_on_server and does not apply the deletion', async () => {
    seedPending();
    const outcome = await pull.reconcileRemoteUpdate(
      {
        entity: 'Chapter',
        id: 'chapter-1',
        type: 'delete',
        operationVersion: 12,
        version: 6,
        data: { title: 'Original', version: 5 },
      } as unknown as SyncOperation,
      await pendingOps(),
      handler,
    );
    expect(outcome.conflicted).toBe(true);
    expect(database.conflicts[0].reason).toBe('deleted_on_server');
    expect(database.entity('Chapter', 'chapter-1')).toMatchObject({ title: 'Original' });
  });

  it('records edited_on_server when the local side deleted', async () => {
    seedPending({ operationType: 'delete', payload: { version: 3 } });
    const outcome = await pull.reconcileRemoteUpdate(
      update({ version: 5, changes: { version: 5, title: 'Theirs' } }),
      await pendingOps(),
      handler,
    );
    expect(outcome.conflicted).toBe(true);
    expect(database.conflicts[0].reason).toBe('edited_on_server');
  });

  it('lands a placement-only remote edit over a local delete', async () => {
    const sceneHandler = new FakeHandler(database, 'Scene');
    database.seedEntity('Scene', { id: 'scene-1', chapterId: 'chapter-0', version: 2 });
    database.seedOperation({
      id: 'local-del',
      entityType: 'Scene',
      entityId: 'scene-1',
      operationType: 'delete',
      payload: JSON.stringify({ version: 3 }),
    });
    const outcome = await pull.reconcileRemoteUpdate(
      {
        entity: 'Scene',
        id: 'scene-1',
        type: 'update',
        operationVersion: 15,
        version: 5,
        changes: { version: 5, chapterId: 'chapter-1' },
      } as unknown as SyncOperation,
      await database.readPendingForEntity('story-1', 'Scene', 'scene-1'),
      sceneHandler,
    );
    expect(outcome.conflicted).toBe(false);
    expect(database.entity('Scene', 'scene-1')).toMatchObject({ chapterId: 'chapter-1' });
  });

  it('ignores history at or below the local base without disputing it', async () => {
    seedPending();
    const outcome = await pull.reconcileRemoteUpdate(
      update({ version: 2, changes: { version: 2, title: 'Old server' } }),
      await pendingOps(),
      handler,
    );
    expect(outcome.conflicted).toBe(false);
    expect(database.entity('Chapter', 'chapter-1')).toMatchObject({ title: 'Original' });
    expect(database.conflicts).toHaveLength(0);
  });

  it('aligns an echoed delete only when it carries tombstone data', async () => {
    const tombstone = {
      entity: 'Chapter',
      id: 'chapter-1',
      type: 'delete',
      operationVersion: 31,
      version: 7,
      data: { title: 'Final', version: 7, isDeleted: true },
    } as unknown as SyncOperation;
    await pull.alignEchoedWholeRow(tombstone, handler);
    expect(database.entity('Chapter', 'chapter-1')).toMatchObject({ isDeleted: true, version: 7 });

    await pull.alignEchoedWholeRow(
      { ...tombstone, data: undefined } as unknown as SyncOperation,
      handler,
    );
    expect(database.entity('Chapter', 'chapter-1')).toMatchObject({ isDeleted: true });
  });

  it('settles a lost ack held in a conflict and resolves that conflict', async () => {
    database.seedOperation({
      id: 'local-held',
      operationType: 'update',
      conflictState: 'conflicted',
      payload: JSON.stringify({ version: 3, title: 'Mine' }),
    });
    await database.insert({
      id: 'conflict-held',
      storyId: 'story-1',
      entityType: 'Chapter',
      entityId: 'chapter-1',
      reason: 'concurrent_edit',
      localOperationType: 'update',
      localOperationIds: JSON.stringify(['local-held']),
      localValues: '{"title":"Mine"}',
      serverValues: '{"title":"Theirs"}',
      clientVersion: 2,
      serverVersion: 5,
      message: null,
      detectedAt: new Date(),
    });
    const echoed = update({ operationVersion: 25, clientOperationId: 'local-held' });
    expect(await pull.isOwnEchoedOperation(echoed)).toBe(true);
    expect(database.journalRow('local-held')).toMatchObject({
      isSynced: true,
      serverOperationVersion: 25,
      conflictState: null,
    });
    expect(database.conflicts[0]).toMatchObject({ status: 'resolved' });
  });

  it('lands a remote delete over a local delete without deciding', async () => {
    seedPending({ operationType: 'delete', payload: { version: 3 } });
    const outcome = await pull.reconcileRemoteUpdate(
      {
        entity: 'Chapter',
        id: 'chapter-1',
        type: 'delete',
        operationVersion: 14,
        version: 6,
        data: { title: 'Original', version: 5, isDeleted: true },
      } as unknown as SyncOperation,
      await pendingOps(),
      handler,
    );
    expect(outcome.conflicted).toBe(false);
    expect(database.conflicts).toHaveLength(0);
    expect(database.entity('Chapter', 'chapter-1')).toMatchObject({ isDeleted: true });
  });

  it('drops a move-only local edit under a remote deletion', async () => {
    const sceneHandler = new FakeHandler(database, 'Scene');
    database.seedEntity('Scene', { id: 'scene-1', chapterId: 'chapter-0', version: 2 });
    database.seedOperation({
      id: 'local-move',
      entityType: 'Scene',
      entityId: 'scene-1',
      operationType: 'update',
      payload: JSON.stringify({ version: 3, rank: 'b', chapterId: 'chapter-9' }),
    });
    const outcome = await pull.reconcileRemoteUpdate(
      {
        entity: 'Scene',
        id: 'scene-1',
        type: 'delete',
        operationVersion: 16,
        version: 6,
        data: { chapterId: 'chapter-0', version: 5, isDeleted: true },
      } as unknown as SyncOperation,
      await database.readPendingForEntity('story-1', 'Scene', 'scene-1'),
      sceneHandler,
    );
    expect(outcome.conflicted).toBe(false);
    expect(database.journalRow('local-move')).toMatchObject({ conflictState: 'abandoned' });
    expect(database.conflicts).toHaveLength(0);
  });

  it('refreshes an open conflict snapshot when a later merge lands', async () => {
    seedPending({ payload: { version: 3, title: 'Mine2' } });
    database.seedOperation({
      id: 'local-held',
      operationType: 'update',
      conflictState: 'conflicted',
      payload: JSON.stringify({ version: 2, title: 'Held' }),
    });
    await database.insert({
      id: 'conflict-open',
      storyId: 'story-1',
      entityType: 'Chapter',
      entityId: 'chapter-1',
      reason: 'concurrent_edit',
      localOperationType: 'update',
      localOperationIds: JSON.stringify(['local-held']),
      localValues: '{"title":"Held"}',
      serverValues: '{"title":"Theirs"}',
      clientVersion: 1,
      serverVersion: 5,
      message: null,
      detectedAt: new Date(),
    });
    const outcome = await pull.reconcileRemoteUpdate(
      update({ version: 6, changes: { version: 6, name: 'Server name' } }),
      await pendingOps(),
      handler,
    );
    expect(outcome.conflicted).toBe(false);
    expect(JSON.parse(database.conflicts[0].serverValues ?? '{}')).toMatchObject({
      name: 'Server name',
    });
  });

  it('falls back to the in-memory snapshot for the conflict client version', async () => {
    seedPending();
    const ops = await pendingOps();
    database.journal.splice(
      database.journal.findIndex((row) => row.id === 'local-1'),
      1,
    );
    const outcome = await pull.reconcileRemoteUpdate(
      update({ version: 5, changes: { version: 5, title: 'Theirs' } }),
      ops,
      handler,
    );
    expect(outcome.conflicted).toBe(true);
    expect(database.conflicts[0]).toMatchObject({ clientVersion: 2 });
  });

  it('records no client version when the payload cannot be parsed at all', async () => {
    seedPending({ operationType: 'update', payload: {} });
    (database.journalRow('local-1')! as unknown as { payload: string }).payload = 'broken';
    const ops = await pendingOps();
    database.journal.splice(
      database.journal.findIndex((row) => row.id === 'local-1'),
      1,
    );
    const outcome = await pull.reconcileRemoteUpdate(
      {
        entity: 'Chapter',
        id: 'chapter-1',
        type: 'delete',
        operationVersion: 21,
        version: 7,
        data: { title: 'Original', version: 6 },
      } as unknown as SyncOperation,
      ops,
      handler,
    );
    expect(outcome.conflicted).toBe(true);
    expect(database.conflicts[0]).toMatchObject({ clientVersion: null });
  });

  it('fails closed on an unknown remote type asked to reconcile directly', async () => {
    seedPending();
    await expect(
      pull.reconcileRemoteUpdate(
        update({ type: 'teleport' as never }),
        await pendingOps(),
        handler,
      ),
    ).rejects.toThrow(/cannot reconcile/);
  });

  it('tolerates a pull page without operations and version-less operations', async () => {
    transport.onPull = vi.fn(
      async () =>
        ({
          maxOperationVersion: 0,
          nextCursor: 0,
          hasMore: false,
          extras: {},
        }) as never,
    );
    const empty = await pull.fetchRemoteUpdates({
      lastSyncedLog: 0,
      lastPublicFavoriteLog: 0,
      favoriteBehavior: 'individual',
    });
    expect(empty.updates).toEqual([]);

    transport.onPull = vi.fn(async () => ({
      operations: [
        update({ operationVersion: undefined }),
        update({ entity: 'Favorite', id: 'fav-9', operationVersion: undefined }),
      ],
      maxOperationVersion: 0,
      nextCursor: 0,
      hasMore: false,
      extras: {},
    }));
    const result = await pull.fetchRemoteUpdates({
      lastSyncedLog: 5,
      lastPublicFavoriteLog: 7,
      favoriteBehavior: 'individual',
    });
    expect(result.updates).toHaveLength(2);
  });

  it('a bare pull without hooks fetches and applies creates without an arranged map', async () => {
    const bare = new SyncPull<TestExtras>({
      context: makeContext<TestExtras>({ database, transport }),
      rebasePendingOperations: rebase as never,
    });
    transport.onPull = vi.fn(async () => ({
      operations: [],
      maxOperationVersion: 0,
      nextCursor: 0,
      hasMore: false,
      extras: {},
    }));
    await expect(
      bare.fetchRemoteUpdates({
        lastSyncedLog: 0,
        lastPublicFavoriteLog: 0,
        favoriteBehavior: 'individual',
      }),
    ).resolves.toMatchObject({ updates: [] });

    const sceneHandler = new FakeHandler(database, 'Scene');
    database.seedEntity('Scene', { id: 'scene-1', index: 1, version: 2 });
    await bare.applyRemoteCreate(
      {
        entity: 'Scene',
        id: 'scene-1',
        type: 'create',
        operationVersion: 40,
        version: 3,
        data: { index: 9, version: 3 },
      } as unknown as SyncOperation,
      sceneHandler,
    );
    // No arranged map: the position field is written like any other.
    expect(database.entity('Scene', 'scene-1')).toMatchObject({ index: 9 });
  });

  it('lost-ack settlement declines unknown, foreign and already-synced operations', async () => {
    expect(
      await pull.isOwnEchoedOperation(update({ operationVersion: 41, clientOperationId: 'nope' })),
    ).toBe(false);
    database.seedOperation({ id: 'foreign-1', storyId: 'story-2', operationType: 'update' });
    expect(
      await pull.isOwnEchoedOperation(
        update({ operationVersion: 42, clientOperationId: 'foreign-1' }),
      ),
    ).toBe(false);
    database.seedOperation({ id: 'synced-1', isSynced: true, operationType: 'update' });
    expect(
      await pull.isOwnEchoedOperation(
        update({ operationVersion: 43, clientOperationId: 'synced-1' }),
      ),
    ).toBe(false);
    expect(await pull.isOwnEchoedOperation(update({ operationVersion: 44, id: undefined }))).toBe(
      false,
    );
  });

  it('settles a held lost ack even when no conflict detachment lands', async () => {
    database.seedOperation({
      id: 'local-held-2',
      operationType: 'update',
      conflictState: 'conflicted',
      payload: JSON.stringify({ version: 3, title: 'Mine' }),
    });
    expect(
      await pull.isOwnEchoedOperation(
        update({ operationVersion: 45, clientOperationId: 'local-held-2' }),
      ),
    ).toBe(true);
    expect(database.journalRow('local-held-2')).toMatchObject({ isSynced: true });
  });

  it('applyRemoteCreate tolerates a missing id and encodes the version fallbacks', async () => {
    const withoutId = {
      entity: 'Chapter',
      type: 'create',
      operationVersion: 50,
      version: 1,
      data: { title: 'No id', version: 1 },
    } as unknown as SyncOperation;
    await pull.applyRemoteCreate(withoutId, handler);
    expect(database.entities.get('Chapter')!.size).toBe(2);

    const existing = {
      entity: 'Chapter',
      id: 'chapter-1',
      type: 'create',
      operationVersion: 51,
      version: 7,
      data: { title: 'Retitled' },
    } as unknown as SyncOperation;
    await pull.applyRemoteCreate(existing, handler);
    expect(database.entity('Chapter', 'chapter-1')).toMatchObject({
      title: 'Retitled',
      version: 7,
    });

    await pull.applyRemoteCreate(
      {
        ...existing,
        version: undefined,
        data: { title: 'Again', version: 'x' },
      } as unknown as SyncOperation,
      handler,
    );
    expect(database.entity('Chapter', 'chapter-1')).toMatchObject({ title: 'Again', version: 0 });
  });

  it('only fills the scope id into creates of entities that have the column', async () => {
    const seen: Array<Record<string, unknown>> = [];
    const stub = {
      applyCreate: async (op: { data?: Record<string, unknown> }) => {
        seen.push(op.data ?? {});
      },
      applyUpdate: async () => {},
      applyDelete: async () => {},
      getById: async () => undefined,
      setDb: () => {},
      entityName: 'Note',
    };
    database.registerEntity('Note', false);
    const bare = new SyncPull<TestExtras>({
      context: makeContext<TestExtras>({ database, transport }),
      rebasePendingOperations: rebase as never,
    });
    await bare.applyRemoteCreate(
      {
        entity: 'Note',
        id: 'note-1',
        type: 'create',
        operationVersion: 52,
        data: { text: 'hi' },
      } as unknown as SyncOperation,
      stub as never,
    );
    expect(seen[0].storyId).toBeUndefined();

    database.registerEntity('Memo', true);
    await bare.applyRemoteCreate(
      {
        entity: 'Memo',
        id: 'memo-1',
        type: 'create',
        operationVersion: 53,
        data: { text: 'hi' },
      } as unknown as SyncOperation,
      stub as never,
    );
    expect(seen[1].storyId).toBe('story-1');
  });

  it('applyRemoteDelete skips the tombstone write for unknown entities, missing ids and empty tombstones', async () => {
    const base = {
      entity: 'Chapter',
      id: 'chapter-1',
      type: 'delete',
      operationVersion: 54,
    } as unknown as SyncOperation;
    const writes = vi.spyOn(database, 'writeEntityFields');
    const reseed = () =>
      database.seedEntity('Chapter', { id: 'chapter-1', title: 'Original', version: 2 });

    await pull.applyRemoteDelete(
      { ...base, entity: 'Ghost', version: 3, data: { title: 'x' } } as never,
      handler,
    );
    expect(writes).not.toHaveBeenCalled();

    reseed();
    await pull.applyRemoteDelete({ ...base, id: undefined, version: 3 } as never, handler);
    expect(writes).not.toHaveBeenCalled();
    expect(database.entity('Chapter', 'chapter-1')).toMatchObject({
      title: 'Original',
      version: 2,
    });

    reseed();
    await pull.applyRemoteDelete(base as never, handler);
    expect(writes).not.toHaveBeenCalled();

    reseed();
    await pull.applyRemoteDelete({ ...base, version: 8 } as never, handler);
    expect(writes).toHaveBeenCalledTimes(1);
    expect(writes).toHaveBeenCalledWith('Chapter', 'chapter-1', { version: 8 }, undefined);

    reseed();
    await pull.applyRemoteDelete({ ...base, data: { version: 'x' } } as never, handler);
    expect(writes).toHaveBeenCalledTimes(2);
    expect(database.entity('Chapter', 'chapter-1')).toMatchObject({ version: 'x' });
  });

  it('alignEchoedWholeRow ignores unknown types, missing rows and unchanged rows', async () => {
    await pull.alignEchoedWholeRow(update({ type: 'teleport' as never }), handler);
    await pull.alignEchoedWholeRow(update({ id: 'missing', changes: { title: 'X' } }), handler);
    await pull.alignEchoedWholeRow(update({ changes: { title: 'Original' } }), handler);
    await pull.alignEchoedWholeRow(
      {
        entity: 'Chapter',
        id: 'chapter-1',
        type: 'create',
        operationVersion: 60,
      } as unknown as SyncOperation,
      handler,
    );
    await pull.alignEchoedWholeRow(update({ changes: undefined }), handler);
    expect(database.entity('Chapter', 'chapter-1')).toMatchObject({
      title: 'Original',
      version: 2,
    });
  });

  it('alignEchoedWholeRow writes only differing fields the row actually has', async () => {
    database.seedEntity('Chapter', { id: 'chapter-1', title: 'Original', name: 'Old', version: 2 });
    await pull.alignEchoedWholeRow(
      update({
        changes: { version: 9, title: 'Original', unknownField: 'x', name: 'New' },
      }),
      handler,
    );
    expect(database.entity('Chapter', 'chapter-1')).toMatchObject({
      title: 'Original',
      version: 2,
      name: 'New',
    });
    expect(database.entity('Chapter', 'chapter-1')).not.toHaveProperty('unknownField');
  });

  it('records remote creates, deletes and fallbacks locally, with or without a caller transaction', async () => {
    await pull.recordRemoteOperationLocally(
      {
        entity: 'Chapter',
        id: 'chapter-7',
        type: 'create',
        operationVersion: 70,
        originatingUser: undefined,
        data: { title: 'Made' },
      } as unknown as SyncOperation,
      { tx: true } as never,
    );
    const created = database.journal.find((row) => row.entityId === 'chapter-7');
    expect(created).toMatchObject({ userId: 'unknown', operationType: 'create' });
    expect(JSON.parse(created!.payload)).toMatchObject({ title: 'Made' });

    await pull.recordRemoteOperationLocally({
      entity: 'Chapter',
      id: 'chapter-8',
      type: 'delete',
      operationVersion: undefined,
      originatingUser: 'user-9',
    } as unknown as SyncOperation);
    const deleted = database.journal.find((row) => row.entityId === 'chapter-8');
    expect(deleted).toMatchObject({ userId: 'user-9', serverOperationVersion: 0 });
    expect(JSON.parse(deleted!.payload)).toEqual({ id: 'chapter-8' });
  });

  it('merges a remote create against pending local edits', async () => {
    seedPending();
    const outcome = await pull.reconcileRemoteUpdate(
      {
        entity: 'Chapter',
        id: 'chapter-1',
        type: 'create',
        operationVersion: 61,
        version: 5,
        data: { version: 5, name: 'From create' },
      } as unknown as SyncOperation,
      await pendingOps(),
      handler,
    );
    expect(outcome.conflicted).toBe(false);
    expect(database.entity('Chapter', 'chapter-1')).toMatchObject({ name: 'From create' });
  });

  it('merges a version-less remote update without rebasing', async () => {
    seedPending();
    const outcome = await pull.reconcileRemoteUpdate(
      update({ version: undefined, changes: { name: 'No version' } }),
      await pendingOps(),
      handler,
    );
    expect(outcome.conflicted).toBe(false);
    expect(database.entity('Chapter', 'chapter-1')).toMatchObject({ name: 'No version' });
    expect(rebase).not.toHaveBeenCalled();
  });

  it('rebases when the local chain names no base version', async () => {
    seedPending({ payload: { title: 'Mine' } });
    const outcome = await pull.reconcileRemoteUpdate(
      update({ version: 4, changes: { version: 4, name: 'Based' } }),
      await pendingOps(),
      handler,
    );
    expect(outcome.conflicted).toBe(false);
    expect(rebase).toHaveBeenCalledWith(expect.anything(), 4);
  });

  it('records the local operation type of a pending create in the conflict', async () => {
    seedPending({ operationType: 'create', payload: { version: 3, title: 'Mine' } });
    const outcome = await pull.reconcileRemoteUpdate(
      update({ version: 5, changes: { version: 5, title: 'Theirs' } }),
      await pendingOps(),
      handler,
    );
    expect(outcome.conflicted).toBe(true);
    expect(database.conflicts[0]).toMatchObject({ localOperationType: 'create' });
  });

  it('records a version-less contested update without a server version', async () => {
    seedPending();
    const outcome = await pull.reconcileRemoteUpdate(
      update({ version: undefined, changes: { title: 'Theirs' } }),
      await pendingOps(),
      handler,
    );
    expect(outcome.conflicted).toBe(true);
    expect(database.conflicts[0]).toMatchObject({ serverVersion: null });
  });

  it('deletion over local edits without a server version conflicts the same way', async () => {
    seedPending();
    const outcome = await pull.reconcileRemoteUpdate(
      {
        entity: 'Chapter',
        id: 'chapter-1',
        type: 'delete',
        operationVersion: 62,
        data: { title: 'Original', version: 5 },
      } as unknown as SyncOperation,
      await pendingOps(),
      handler,
    );
    expect(outcome.conflicted).toBe(true);
    expect(database.conflicts[0]).toMatchObject({ reason: 'deleted_on_server' });
  });

  it('a rank moved on both sides is repositioned, never disputed', async () => {
    database.seedEntity('Chapter', { id: 'chapter-1', title: 'Original', rank: 'a', version: 2 });
    seedPending({ payload: { version: 3, rank: 'mine' } });
    const outcome = await pull.reconcileRemoteUpdate(
      update({ version: 5, changes: { version: 5, rank: 'theirs', name: 'Server name' } }),
      await pendingOps(),
      handler,
    );
    expect(outcome.conflicted).toBe(false);
    expect(database.entity('Chapter', 'chapter-1')).toMatchObject({
      rank: 'a',
      name: 'Server name',
    });
    expect(database.conflicts).toHaveLength(0);
  });

  it('a version-only remote edit over a local delete places nothing but still rebases', async () => {
    const sceneHandler = new FakeHandler(database, 'Scene');
    database.seedEntity('Scene', { id: 'scene-1', chapterId: 'chapter-0', version: 2 });
    database.seedOperation({
      id: 'local-del-2',
      entityType: 'Scene',
      entityId: 'scene-1',
      operationType: 'delete',
      payload: JSON.stringify({ version: 3 }),
    });
    const outcome = await pull.reconcileRemoteUpdate(
      {
        entity: 'Scene',
        id: 'scene-1',
        type: 'update',
        operationVersion: 63,
        version: 5,
        changes: { version: 5 },
      } as unknown as SyncOperation,
      await database.readPendingForEntity('story-1', 'Scene', 'scene-1'),
      sceneHandler,
    );
    expect(outcome.conflicted).toBe(false);
    expect(database.entity('Scene', 'scene-1')).toMatchObject({ chapterId: 'chapter-0' });
    expect(rebase).toHaveBeenCalledWith(expect.anything(), 5);
  });

  it('records conflicts without a client version for non-object and version-less payloads', async () => {
    database.seedOperation({
      id: 'local-scalar',
      operationType: 'update',
      payload: '42',
    });
    const scalar = await pull.reconcileRemoteUpdate(
      {
        entity: 'Chapter',
        id: 'chapter-1',
        type: 'delete',
        operationVersion: 71,
        version: 6,
        data: { title: 'Original', version: 5 },
      } as unknown as SyncOperation,
      await database.readPendingForEntity('story-1', 'Chapter', 'chapter-1'),
      handler,
    );
    expect(scalar.conflicted).toBe(true);
    expect(database.conflicts[0]).toMatchObject({ clientVersion: null });

    database.conflicts.length = 0;
    database.journal.splice(
      database.journal.findIndex((row) => row.id === 'local-scalar'),
      1,
    );
    seedPending({ payload: { title: 'Mine' } });
    const versionless = await pull.reconcileRemoteUpdate(
      update({ version: 5, changes: { version: 5, title: 'Theirs' } }),
      await pendingOps(),
      handler,
    );
    expect(versionless.conflicted).toBe(true);
    expect(database.conflicts[0]).toMatchObject({ clientVersion: null });
  });
});

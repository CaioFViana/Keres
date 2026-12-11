import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SyncPullApply, type RemoteOperationPort } from '../client/PullApply.js';
import type { SyncOperation } from '../protocol/SyncOperation.js';
import { FakeDatabase, FakeHandler, FakeNotifier, fakeLogger } from './fakes.js';

const update = (over: Partial<SyncOperation> = {}): SyncOperation =>
  ({
    entity: 'Chapter',
    id: 'chapter-1',
    type: 'update',
    operationVersion: 10,
    originatingUser: 'user-2',
    changes: { version: 3, title: 'Server title' },
    ...over,
  }) as SyncOperation;

const create = (over: Partial<SyncOperation> = {}): SyncOperation =>
  ({
    entity: 'Chapter',
    id: 'chapter-1',
    type: 'create',
    operationVersion: 10,
    originatingUser: 'user-2',
    version: 1,
    data: { title: 'Server chapter', version: 1 },
    ...over,
  }) as SyncOperation;

describe('SyncPullApply', () => {
  let database: FakeDatabase;
  let handler: FakeHandler;
  let pull: RemoteOperationPort;
  let notifier: FakeNotifier;
  let published: Array<{ scopeId: string; changed: string[] }>;
  let applier: SyncPullApply;
  let marked: SyncOperation[];

  beforeEach(() => {
    database = new FakeDatabase();
    database.seedStory({ id: 'story-1', userId: 'user-1' });
    handler = new FakeHandler(database, 'Chapter');
    notifier = new FakeNotifier();
    marked = [];
    published = [];
    pull = {
      reconcileRemoteUpdate: vi.fn(async () => ({ conflicted: false })),
      applyRemoteCreate: vi.fn(async (op: SyncOperation, h: FakeHandler) => {
        await h.applyCreate(op as never, 'story-1');
      }),
      applyRemoteDelete: vi.fn(async (op: SyncOperation, h: FakeHandler) => {
        await h.applyDelete(op as never);
      }),
      recordRemoteOperationLocally: vi.fn(async (op: SyncOperation) => {
        await database.appendRemote({
          storyId: 'story-1',
          userId: op.originatingUser ?? 'user-2',
          operationType: op.type,
          entityType: op.entity,
          entityId: op.id,
          payload: op.type === 'update' ? op.changes : op.data,
          operationTime: op.operationTime,
          serverOperationVersion: op.operationVersion ?? 0,
        });
      }),
      isOwnEchoedOperation: vi.fn(async () => false),
      alignEchoedWholeRow: vi.fn(async () => {}),
    } as unknown as RemoteOperationPort;
    applier = new SyncPullApply({
      pull,
      database: () => database,
      getUnsyncedOperationsForEntity: (entityType, entityId) =>
        database.readPendingForEntity('story-1', entityType, entityId),
      entityHandlers: new Map<string, FakeHandler>([
        ['Chapter', handler],
        ['Story', new FakeHandler(database, 'Story')],
      ]),
      notifier,
      logger: fakeLogger,
      scopeEntityName: 'Story',
      publishApplied: (info) => {
        published.push({
          scopeId: info.scopeId,
          changed: [...info.changedEntityIds.keys()],
        });
      },
    });
  });

  const apply = (remoteUpdates: SyncOperation[]) =>
    applier.applyBatch({
      db: database,
      scopeId: 'story-1',
      remoteUpdates,
      markApplied: (op) => marked.push(op),
    });

  it('applies an update through the handler, records it and marks it applied', async () => {
    database.seedEntity('Chapter', { id: 'chapter-1', title: 'Old', version: 2 });
    const outcome = await apply([update()]);
    expect(outcome.blocked).toBe(false);
    expect(database.entity('Chapter', 'chapter-1')).toMatchObject({ title: 'Server title' });
    expect(marked).toHaveLength(1);
    expect(database.journal.some((row) => row.serverOperationVersion === 10)).toBe(true);
    expect(published).toEqual([{ scopeId: 'story-1', changed: ['Chapter'] }]);
    expect(notifier.calls).toContainEqual(['remoteUpdatesReceived', 1, ['Chapter']]);
  });

  it('applies a create whole when the row does not exist locally', async () => {
    await apply([create()]);
    expect(database.entity('Chapter', 'chapter-1')).toMatchObject({ title: 'Server chapter' });
    expect(marked).toHaveLength(1);
  });

  it('ignores a scope-entity create for another scope but records it', async () => {
    const storyCreate = {
      entity: 'Story',
      id: 'story-2',
      type: 'create',
      operationVersion: 3,
      originatingUser: 'user-2',
      data: { title: 'Other' },
    } as unknown as SyncOperation;
    await apply([storyCreate]);
    expect(database.entity('Story', 'story-2')).toBeUndefined();
    expect(marked).toHaveLength(1);
    expect(database.journal.some((row) => row.serverOperationVersion === 3)).toBe(true);
  });

  it('stops the batch at the first handler failure and reports it once', async () => {
    database.seedEntity('Chapter', { id: 'chapter-1', title: 'Old', version: 2 });
    handler.failOn = 'chapter-1';
    const outcome = await apply([update(), update({ id: 'chapter-2', operationVersion: 11 })]);
    expect(outcome.blocked).toBe(true);
    expect(marked).toHaveLength(0);
    expect(notifier.calls).toContainEqual(['remoteUpdatesFailed', ['Chapter']]);
    expect(pull.recordRemoteOperationLocally).not.toHaveBeenCalled();
  });

  it('treats an entity with no handler as protocol mismatch and stops', async () => {
    const outcome = await apply([
      update({ entity: 'Widget', id: 'w-1' }),
      update({ id: 'chapter-2', operationVersion: 11 }),
    ]);
    expect(outcome.blocked).toBe(true);
    expect(notifier.calls).toContainEqual(['protocolMismatch']);
    expect(marked).toHaveLength(0);
  });

  it('records but does not apply an operation superseded by incorporated history', async () => {
    database.seedEntity('Chapter', { id: 'chapter-1', title: 'Newer', version: 5 });
    database.seedOperation({
      id: 'synced-1',
      operationType: 'update',
      isSynced: true,
      serverOperationVersion: 9,
      payload: JSON.stringify({ version: 5, title: 'Newer' }),
    });
    const applyUpdate = vi.spyOn(handler, 'applyUpdate');
    await apply([update({ operationVersion: 7 })]);
    expect(applyUpdate).not.toHaveBeenCalled();
    expect(marked).toHaveLength(1);
    expect(database.entity('Chapter', 'chapter-1')).toMatchObject({ title: 'Newer' });
  });

  it('short-circuits an echo of an operation this device sent', async () => {
    vi.mocked(pull.isOwnEchoedOperation).mockResolvedValue(true);
    await apply([update()]);
    expect(pull.alignEchoedWholeRow).toHaveBeenCalled();
    expect(pull.recordRemoteOperationLocally).not.toHaveBeenCalled();
    expect(marked).toHaveLength(1);
  });

  it('applies a remote delete with its tombstone data', async () => {
    database.seedEntity('Chapter', { id: 'chapter-1', title: 'Old', version: 2 });
    const tombstone = {
      entity: 'Chapter',
      id: 'chapter-1',
      type: 'delete',
      operationVersion: 12,
      originatingUser: 'user-2',
      version: 5,
      data: { title: 'Old', version: 5, isDeleted: true },
    } as unknown as SyncOperation;
    await apply([tombstone]);
    expect(database.entity('Chapter', 'chapter-1')).toMatchObject({ isDeleted: true });
  });

  it('reconciles against pending local work before applying', async () => {
    database.seedEntity('Chapter', { id: 'chapter-1', title: 'Old', version: 2 });
    database.seedOperation({
      id: 'local-1',
      operationType: 'update',
      payload: JSON.stringify({ version: 3, title: 'Mine' }),
    });
    await apply([update()]);
    // With pending local work the pull owns the apply (reconcile); the applier delegates.
    expect(pull.reconcileRemoteUpdate).toHaveBeenCalled();
    expect(pull.recordRemoteOperationLocally).toHaveBeenCalled();
    expect(marked).toHaveLength(1);
  });

  it('applies only the unmasked remainder of a partially superseded update', async () => {
    database.seedEntity('Chapter', { id: 'chapter-1', title: 'Newer', version: 5 });
    database.seedOperation({
      id: 'synced-1',
      operationType: 'update',
      isSynced: true,
      serverOperationVersion: 11,
      payload: JSON.stringify({ version: 7, title: 'Newer' }),
    });
    const applyUpdate = vi.spyOn(handler, 'applyUpdate');
    await apply([
      update({
        operationVersion: 10,
        changes: { version: 6, title: 'Old', name: 'Fresh' },
      }),
    ]);
    expect(applyUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ changes: expect.objectContaining({ name: 'Fresh' }) }),
      'story-1',
    );
    expect(database.entity('Chapter', 'chapter-1')).toMatchObject({
      title: 'Newer',
      name: 'Fresh',
    });
  });

  it('survives a failing echo alignment and still marks the operation applied', async () => {
    vi.mocked(pull.isOwnEchoedOperation).mockResolvedValue(true);
    vi.mocked(pull.alignEchoedWholeRow).mockRejectedValue(new Error('align failed'));
    const outcome = await apply([update()]);
    expect(outcome.blocked).toBe(false);
    expect(marked).toHaveLength(1);
  });

  it('blocks loudly on an operation type this build does not know', async () => {
    const outcome = await apply([
      update({ type: 'teleport' as never }),
      update({ id: 'chapter-2', operationVersion: 11 }),
    ]);
    expect(outcome.blocked).toBe(true);
    expect(notifier.calls).toContainEqual(['protocolMismatch']);
    expect(marked).toHaveLength(0);
  });

  it('retires a poisoned operation after repeated failures instead of stalling forever', async () => {
    database.seedEntity('Chapter', { id: 'chapter-1', title: 'Old', version: 2 });
    handler.failOn = 'chapter-1';
    await apply([update()]);
    await apply([update()]);
    const outcome = await apply([update()]);
    expect(outcome.blocked).toBe(false);
    expect(marked).toHaveLength(1);
    expect(pull.recordRemoteOperationLocally).toHaveBeenCalled();
  });

  it('reports conflicts detected during the batch', async () => {
    database.seedEntity('Chapter', { id: 'chapter-1', title: 'Old', version: 2 });
    database.seedOperation({
      id: 'local-1',
      operationType: 'update',
      payload: JSON.stringify({ version: 3, title: 'Mine' }),
    });
    vi.mocked(pull.reconcileRemoteUpdate).mockResolvedValue({ conflicted: true });
    await apply([update()]);
    expect(notifier.calls).toContainEqual(['conflictsDetected', 1]);
  });

  it('an empty batch applies nothing and blocks nothing', async () => {
    const outcome = await apply([]);
    expect(outcome.blocked).toBe(false);
    expect(marked).toHaveLength(0);
    expect(notifier.calls).toHaveLength(0);
  });

  it('retires version-less poisoned operations by server id, then by the zero key', async () => {
    database.seedEntity('Chapter', { id: 'chapter-1', title: 'Old', version: 2 });
    handler.failOn = 'chapter-1';
    const byServerId = update({ operationVersion: undefined, operationId: 'srv-1' });
    await apply([byServerId]);
    await apply([byServerId]);
    const retired = await apply([byServerId]);
    expect(retired.blocked).toBe(false);
    expect(marked).toHaveLength(1);

    const unversioned = update({ operationVersion: undefined, operationId: undefined });
    await apply([unversioned]);
    await apply([unversioned]);
    const retiredZero = await apply([unversioned]);
    expect(retiredZero.blocked).toBe(false);
    expect(marked).toHaveLength(2);
  });

  it('runs without a logger, a publisher or notifier methods', async () => {
    database.seedEntity('Chapter', { id: 'chapter-1', title: 'Old', version: 2 });
    const bare = new SyncPullApply({
      pull,
      database: () => database,
      getUnsyncedOperationsForEntity: (entityType, entityId) =>
        database.readPendingForEntity('story-1', entityType, entityId),
      entityHandlers: new Map<string, FakeHandler>([['Chapter', handler]]),
      notifier: {} as never,
    });
    const outcome = await bare.applyBatch({
      db: database,
      scopeId: 'story-1',
      remoteUpdates: [update()],
      markApplied: (op) => marked.push(op),
    });
    expect(outcome.blocked).toBe(false);
    expect(database.entity('Chapter', 'chapter-1')).toMatchObject({ title: 'Server title' });
  });

  it('does not align an echo while local work is pending on the entity', async () => {
    database.seedOperation({
      id: 'local-1',
      operationType: 'update',
      payload: JSON.stringify({ version: 3, title: 'Mine' }),
    });
    vi.mocked(pull.isOwnEchoedOperation).mockResolvedValue(true);
    await apply([update()]);
    expect(pull.alignEchoedWholeRow).not.toHaveBeenCalled();
    expect(marked).toHaveLength(1);
  });

  it('aligns only the unmasked remainder of an echo', async () => {
    database.seedEntity('Chapter', { id: 'chapter-1', title: 'Newer', version: 5 });
    database.seedOperation({
      id: 'synced-1',
      operationType: 'update',
      isSynced: true,
      serverOperationVersion: 11,
      payload: JSON.stringify({ version: 7, title: 'Newer' }),
    });
    vi.mocked(pull.isOwnEchoedOperation).mockResolvedValue(true);
    await apply([
      update({ operationVersion: 10, changes: { version: 6, title: 'Old', name: 'Fresh' } }),
    ]);
    expect(pull.alignEchoedWholeRow).toHaveBeenCalledWith(
      expect.objectContaining({ changes: expect.objectContaining({ name: 'Fresh' }) }),
      handler,
    );
    const aligned = vi.mocked(pull.alignEchoedWholeRow).mock.calls[0][0] as unknown as {
      changes?: Record<string, unknown>;
    };
    expect(aligned.changes).not.toHaveProperty('title');
  });

  it('skips alignment when the echo was fully superseded by incorporated history', async () => {
    database.seedEntity('Chapter', { id: 'chapter-1', title: 'Newer', version: 5 });
    database.seedOperation({
      id: 'synced-1',
      operationType: 'update',
      isSynced: true,
      serverOperationVersion: 11,
      payload: JSON.stringify({ version: 7, title: 'Newer' }),
    });
    vi.mocked(pull.isOwnEchoedOperation).mockResolvedValue(true);
    await apply([update({ operationVersion: 10, changes: { version: 6, title: 'Old' } })]);
    expect(pull.alignEchoedWholeRow).not.toHaveBeenCalled();
    expect(marked).toHaveLength(1);
  });

  it('masks against every incorporated row of the entity and ignores undescribable ones', async () => {
    database.seedEntity('Chapter', { id: 'chapter-1', title: 'Newer', version: 5 });
    database.seedOperation({
      id: 'synced-broken',
      operationType: 'update',
      isSynced: true,
      serverOperationVersion: 9,
      payload: 'broken',
    });
    database.seedOperation({
      id: 'synced-1',
      operationType: 'update',
      isSynced: true,
      serverOperationVersion: 11,
      payload: JSON.stringify({ version: 7, title: 'Newer' }),
    });
    database.seedOperation({
      id: 'synced-2',
      operationType: 'update',
      isSynced: true,
      serverOperationVersion: 12,
      payload: JSON.stringify({ version: 8, name: 'Incorporated' }),
    });
    const applyUpdate = vi.spyOn(handler, 'applyUpdate');
    await apply([
      update({
        operationVersion: 10,
        changes: { version: 6, title: 'Old', name: 'Fresh', extra: 'Kept' },
      }),
    ]);
    expect(applyUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        changes: expect.objectContaining({ extra: 'Kept' }),
      }),
      'story-1',
    );
    const appliedChanges = (
      applyUpdate.mock.calls[0][0] as unknown as { changes?: Record<string, unknown> }
    ).changes as Record<string, unknown>;
    expect(appliedChanges).not.toHaveProperty('title');
    expect(appliedChanges).not.toHaveProperty('name');
  });

  it('masks a create whose row exists, but applies one whose row is missing', async () => {
    database.seedEntity('Chapter', { id: 'chapter-1', title: 'Keep', version: 5 });
    database.seedOperation({
      id: 'synced-1',
      operationType: 'update',
      isSynced: true,
      serverOperationVersion: 9,
      payload: JSON.stringify({ version: 5, title: 'Keep' }),
    });
    await apply([create({ operationVersion: 7, data: { title: 'Old', version: 4 } })]);
    expect(pull.applyRemoteCreate).not.toHaveBeenCalled();
    expect(database.entity('Chapter', 'chapter-1')).toMatchObject({ title: 'Keep' });
    expect(marked).toHaveLength(1);

    database.seedOperation({
      id: 'synced-2',
      operationType: 'update',
      entityId: 'chapter-2',
      isSynced: true,
      serverOperationVersion: 9,
      payload: JSON.stringify({ version: 5, title: 'Theirs' }),
    });
    await apply([
      create({ id: 'chapter-2', operationVersion: 7, data: { title: 'Mine', version: 4 } }),
    ]);
    expect(database.entity('Chapter', 'chapter-2')).toMatchObject({ title: 'Mine' });
  });

  it('applies an id-less update past the incorporated history untouched', async () => {
    database.seedEntity('Chapter', { id: 'chapter-1', title: 'Newer', version: 5 });
    database.seedOperation({
      id: 'synced-1',
      operationType: 'update',
      isSynced: true,
      serverOperationVersion: 11,
      payload: JSON.stringify({ version: 7, title: 'Newer' }),
    });
    const outcome = await apply([update({ id: undefined })]);
    expect(outcome.blocked).toBe(false);
    expect(marked).toHaveLength(1);
  });

  it('reports a failing entity once even when a retired operation precedes another failure', async () => {
    database.seedEntity('Chapter', { id: 'chapter-1', title: 'Old', version: 2 });
    handler.failOn = 'chapter-1';
    const poisoned = update({ operationVersion: 10 });
    await apply([poisoned]);
    await apply([poisoned]);
    notifier.calls.length = 0;
    const outcome = await apply([poisoned, update({ operationVersion: 11 })]);
    expect(outcome.blocked).toBe(true);
    const failureReports = notifier.calls.filter(([name]) => name === 'remoteUpdatesFailed');
    expect(failureReports).toEqual([['remoteUpdatesFailed', ['Chapter']]]);
  });

  it('reset clears the failure memory', async () => {
    database.seedEntity('Chapter', { id: 'chapter-1', title: 'Old', version: 2 });
    handler.failOn = 'chapter-1';
    await apply([update()]);
    handler.failOn = undefined;
    applier.reset();
    const outcome = await apply([update()]);
    expect(outcome.blocked).toBe(false);
  });
});

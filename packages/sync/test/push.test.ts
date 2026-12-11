import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SyncPush, type SyncPushOptions } from '../client/Push.js';
import { FakeDatabase, FakeNotifier, FakeTransport, makeContext } from './fakes.js';

describe('SyncPush', () => {
  let database: FakeDatabase;
  let transport: FakeTransport;
  let notifier: FakeNotifier;
  let options: SyncPushOptions;
  let push: SyncPush;

  const seed = (
    over: {
      id?: string;
      operationType?: string;
      entityType?: string;
      entityId?: string;
      payload?: object | string;
      operationVersion?: number;
    } = {},
  ) =>
    database.seedOperation({
      id: over.id ?? 'op-1',
      operationType: over.operationType ?? 'create',
      entityType: over.entityType ?? 'Chapter',
      entityId: over.entityId ?? 'chapter-1',
      operationVersion: over.operationVersion ?? 1,
      payload:
        typeof over.payload === 'string'
          ? over.payload
          : JSON.stringify(over.payload ?? { version: 1, title: 'Mine', storyId: 'story-1' }),
    });

  const appliedAll = (request: { operations: Array<{ clientOperationId?: string }> }) => ({
    processed: request.operations.length,
    maxOperationVersion: 42,
    applied: request.operations.map((op, i) => ({
      clientOperationId: op.clientOperationId,
      operationVersion: 40 + i,
      entity: 'Chapter',
      entityId: 'chapter-1',
    })),
    conflicts: [],
  });

  beforeEach(() => {
    database = new FakeDatabase();
    database.seedStory({ id: 'story-1', userId: 'user-1' });
    database.seedEntity('Chapter', { id: 'chapter-1', title: 'Mine', version: 3 });
    transport = new FakeTransport();
    notifier = new FakeNotifier();
    options = {};
    push = new SyncPush(makeContext({ database, transport, notifier }), options);
    transport.onPush = vi.fn(appliedAll) as never;
  });

  const rebuild = () => {
    push = new SyncPush(makeContext({ database, transport, notifier }), options);
  };

  it('builds a create operation without bookkeeping fields and marks it applied', async () => {
    seed();
    await push.pushPendingOperations();
    const [request] = transport.pushRequests;
    expect(request.operations).toHaveLength(1);
    expect(request.operations[0]).toMatchObject({
      type: 'create',
      entity: 'Chapter',
      id: 'chapter-1',
      clientOperationId: 'op-1',
    });
    if (request.operations[0].type === 'create') {
      expect(request.operations[0].data).toMatchObject({ title: 'Mine' });
      expect(request.operations[0].data).not.toHaveProperty('storyId');
    }
    expect(database.journalRow('op-1')).toMatchObject({
      isSynced: true,
      serverOperationVersion: 40,
    });
    expect(notifier.calls).toContainEqual(['pushedUpdates', 1]);
    expect(push.lastOutcome).toEqual({ conflicts: 0, refusals: [] });
  });

  it('builds an update with the base version in changes', async () => {
    seed({ operationType: 'update', payload: { version: 3, title: 'Edited' } });
    await push.pushPendingOperations();
    const [op] = transport.pushRequests[0].operations;
    expect(op).toMatchObject({ type: 'update', version: 2 });
    if (op.type === 'update') expect(op.changes).toMatchObject({ title: 'Edited', version: 2 });
  });

  it('builds a delete without data', async () => {
    seed({ operationType: 'delete', payload: { version: 3 } });
    await push.pushPendingOperations();
    const [op] = transport.pushRequests[0].operations;
    expect(op).toMatchObject({ type: 'delete', version: 2 });
  });

  it('accepts a legacy all-or-nothing response counting versions back from the max', async () => {
    seed();
    seed({ id: 'op-2', entityId: 'chapter-2', operationVersion: 2 });
    transport.onPush = vi.fn(async () => ({
      processed: 2,
      maxOperationVersion: 42,
      applied: undefined,
      conflicts: undefined,
    })) as never;
    await push.pushPendingOperations();
    expect(database.journalRow('op-1')?.serverOperationVersion).toBe(41);
    expect(database.journalRow('op-2')?.serverOperationVersion).toBe(42);
  });

  it('quarantines a corrupted payload and still pushes the valid operations', async () => {
    seed({ id: 'bad-1', payload: 'not json' });
    seed({ id: 'op-2', entityId: 'chapter-2', operationVersion: 2 });
    await push.pushPendingOperations();
    expect(database.journalRow('bad-1')).toMatchObject({ conflictState: 'conflicted' });
    expect(database.conflicts).toHaveLength(1);
    expect(database.conflicts[0]).toMatchObject({ reason: 'validation', entityId: 'chapter-1' });
    expect(database.journalRow('op-2')?.isSynced).toBe(true);
    expect(push.lastOutcome.conflicts).toBeGreaterThan(0);
  });

  it('quarantines an update without a version and an unknown operation type', async () => {
    seed({ id: 'op-1', operationType: 'update', payload: { title: 'No version' } });
    seed({ id: 'op-2', operationType: 'teleport', entityId: 'chapter-2', operationVersion: 2 });
    await push.pushPendingOperations();
    expect(transport.pushRequests).toHaveLength(0);
    expect(database.conflicts).toHaveLength(2);
  });

  it('quarantines an operation the validator rejects', async () => {
    options = {
      validateOperation: (op) => (op.id === 'chapter-1' ? 'always refused' : null),
    };
    rebuild();
    seed();
    await push.pushPendingOperations();
    expect(transport.pushRequests).toHaveLength(0);
    expect(database.conflicts[0]).toMatchObject({ reason: 'validation' });
  });

  it('records a conflict for a refused operation and reports the refusal', async () => {
    seed({ operationType: 'update', payload: { version: 3, title: 'Mine' } });
    transport.onPush = vi.fn(async () => ({
      processed: 0,
      maxOperationVersion: 9,
      applied: [],
      conflicts: [
        {
          entity: 'Chapter',
          entityId: 'chapter-1',
          type: 'update',
          reason: 'version_conflict',
          clientOperationId: 'op-1',
          clientVersion: 2,
          serverVersion: 10,
          serverEntity: { title: 'Theirs', version: 10 },
          changedFields: ['title'],
          message: 'conflict',
        },
      ],
    })) as never;
    await push.pushPendingOperations();
    expect(database.journalRow('op-1')).toMatchObject({ conflictState: 'conflicted' });
    expect(database.conflicts).toHaveLength(1);
    expect(database.conflicts[0]).toMatchObject({ reason: 'version_conflict' });
    expect(push.lastOutcome).toMatchObject({ conflicts: 1 });
    expect(push.lastOutcome.refusals).toHaveLength(1);
    expect(notifier.calls).toContainEqual(['conflictsDetected', 1]);
  });

  it('folds a duplicate through the host hook instead of recording a conflict', async () => {
    seed();
    const foldDuplicate = vi.fn(async () => new Set(['op-1']));
    options = { foldDuplicate };
    rebuild();
    transport.onPush = vi.fn(async () => ({
      processed: 0,
      maxOperationVersion: 9,
      applied: [],
      conflicts: [
        {
          entity: 'Chapter',
          entityId: 'chapter-1',
          type: 'create',
          reason: 'duplicate',
          clientOperationId: 'op-1',
          serverEntity: { id: 'twin-1', title: 'Twin' },
          ownEntity: null,
        },
      ],
    })) as never;
    await push.pushPendingOperations();
    expect(foldDuplicate).toHaveBeenCalled();
    expect(database.conflicts).toHaveLength(0);
    expect(push.lastOutcome.conflicts).toBe(0);
  });

  it('continues with the next round when a batch only partially applied', async () => {
    seed();
    seed({ id: 'op-2', entityId: 'chapter-2', operationVersion: 2 });
    transport.onPush = vi
      .fn()
      .mockResolvedValueOnce({
        processed: 1,
        maxOperationVersion: 40,
        applied: [
          {
            clientOperationId: 'op-1',
            operationVersion: 40,
            entity: 'Chapter',
            entityId: 'chapter-1',
          },
        ],
        conflicts: [],
      })
      .mockResolvedValueOnce({
        processed: 1,
        maxOperationVersion: 41,
        applied: [
          {
            clientOperationId: 'op-2',
            operationVersion: 41,
            entity: 'Chapter',
            entityId: 'chapter-2',
          },
        ],
        conflicts: [],
      }) as never;
    await push.pushPendingOperations();
    expect(transport.pushRequests).toHaveLength(2);
    expect(database.journalRow('op-2')?.isSynced).toBe(true);
  });

  it('caps a batch at the ceiling and drains the rest next round', async () => {
    for (let i = 1; i <= 201; i += 1) {
      seed({ id: `op-${i}`, entityId: `chapter-${i}`, operationVersion: i });
    }
    await push.pushPendingOperations();
    expect(transport.pushRequests).toHaveLength(2);
    expect(transport.pushRequests[0].operations).toHaveLength(200);
    expect(transport.pushRequests[1].operations).toHaveLength(1);
  });

  it('stops at the round ceiling with work still queued', async () => {
    options = { maxRounds: 1 };
    rebuild();
    seed();
    seed({ id: 'op-2', entityId: 'chapter-2', operationVersion: 2 });
    transport.onPush = vi.fn(async () => ({
      processed: 1,
      maxOperationVersion: 40,
      applied: [
        {
          clientOperationId: 'op-1',
          operationVersion: 40,
          entity: 'Chapter',
          entityId: 'chapter-1',
        },
      ],
      conflicts: [],
    })) as never;
    await push.pushPendingOperations();
    expect(transport.pushRequests).toHaveLength(1);
    expect(database.journalRow('op-2')?.isSynced).toBe(false);
  });

  it('releases a failed quarantine back for the next push without aborting it', async () => {
    seed({ id: 'bad-1', payload: 'not json' });
    seed({ id: 'op-2', entityId: 'chapter-2', operationVersion: 2 });
    const throwingRecorder = {
      recordConflict: vi.fn(async () => {
        throw new Error('store down');
      }),
      refreshServerSnapshot: vi.fn(async () => {}),
    };
    push = new SyncPush(
      makeContext({ database, transport, notifier, conflictRecorder: throwingRecorder }),
      options,
    );
    await push.pushPendingOperations();
    expect(database.journalRow('bad-1')).toMatchObject({ conflictState: null });
    expect(database.journalRow('op-2')?.isSynced).toBe(true);
  });

  it('survives a trim failure after a successful push', async () => {
    seed();
    vi.spyOn(database, 'trim').mockRejectedValue(new Error('trim down'));
    const outcome = await push.pushPendingOperations();
    expect(outcome).toEqual({ offline: false });
    expect(database.journalRow('op-1')?.isSynced).toBe(true);
  });

  it('quarantines a create with no entity id and a non-object payload', async () => {
    seed({ id: 'op-1', entityId: '', payload: { version: 1, title: 'X' } });
    seed({ id: 'op-2', entityId: 'chapter-2', operationVersion: 2, payload: '42' });
    await push.pushPendingOperations();
    expect(transport.pushRequests).toHaveLength(0);
    expect(database.journalRow('op-1')).toMatchObject({ conflictState: 'conflicted' });
    expect(database.journalRow('op-2')).toMatchObject({ conflictState: 'conflicted' });
  });

  it('ignores applied entries without a client operation id', async () => {
    seed();
    transport.onPush = vi.fn(async () => ({
      processed: 0,
      maxOperationVersion: 41,
      applied: [
        { operationVersion: 41, entity: 'Chapter', entityId: 'chapter-9' },
        {
          clientOperationId: 'op-1',
          operationVersion: 42,
          entity: 'Chapter',
          entityId: 'chapter-1',
        },
      ],
      conflicts: [],
    })) as never;
    await push.pushPendingOperations();
    expect(database.journalRow('op-1')).toMatchObject({
      isSynced: true,
      serverOperationVersion: 42,
    });
  });

  it('settles route paths through the host hook as one decision', async () => {
    seed({ operationType: 'update', payload: { version: 3, title: 'Mine' } });
    options = {
      foldRoutePaths: vi.fn(async () => ({
        handled: new Set(['Chapter:chapter-1']),
        conflicts: 1,
      })),
    };
    rebuild();
    transport.onPush = vi.fn(async () => ({
      processed: 0,
      maxOperationVersion: 9,
      applied: [],
      conflicts: [
        {
          entity: 'Chapter',
          entityId: 'chapter-1',
          type: 'update',
          reason: 'referenced_entity_deleted',
          clientOperationId: 'op-1',
        },
      ],
    })) as never;
    await push.pushPendingOperations();
    expect(database.conflicts).toHaveLength(0);
    expect(push.lastOutcome.conflicts).toBe(1);
  });

  it('keeps a missing-reference refusal queued while its create is on its way', async () => {
    seed({ operationType: 'update', payload: { version: 3, title: 'Mine' } });
    seed({
      id: 'op-2',
      entityId: 'chapter-2',
      operationVersion: 2,
      payload: { version: 1, title: 'New' },
    });
    transport.onPush = vi.fn(async () => ({
      processed: 0,
      maxOperationVersion: 9,
      applied: [],
      conflicts: [
        {
          entity: 'Chapter',
          entityId: 'chapter-1',
          type: 'update',
          reason: 'referenced_entity_deleted',
          clientOperationId: 'op-1',
        },
      ],
    })) as never;
    await push.pushPendingOperations();
    expect(database.conflicts).toHaveLength(0);
    expect(database.journalRow('op-1')).toMatchObject({ conflictState: null });
  });

  it('silently accepts a deletion over a move-only local edit', async () => {
    options = { arranged: { Scene: { positionField: 'index', containerFields: ['chapterId'] } } };
    rebuild();
    database.seedEntity('Scene', { id: 'scene-1', chapterId: 'chapter-0', version: 2 });
    seed({
      entityType: 'Scene',
      entityId: 'scene-1',
      operationType: 'update',
      payload: { version: 3, rank: 'b' },
    });
    transport.onPush = vi.fn(async () => ({
      processed: 0,
      maxOperationVersion: 9,
      applied: [],
      conflicts: [
        {
          entity: 'Scene',
          entityId: 'scene-1',
          type: 'update',
          reason: 'deleted_on_server',
          clientOperationId: 'op-1',
          serverEntity: { chapterId: 'chapter-0', version: 6 },
          serverVersion: 6,
        },
      ],
    })) as never;
    await push.pushPendingOperations();
    expect(database.conflicts).toHaveLength(0);
    expect(database.journalRow('op-1')).toMatchObject({ conflictState: 'abandoned' });
    expect(database.entity('Scene', 'scene-1')).toMatchObject({ isDeleted: true, version: 6 });
  });

  it('silently merges a version conflict over disjoint fields, rebasing the chain', async () => {
    seed({ operationType: 'update', payload: { version: 3, title: 'Mine' } });
    transport.onPush = vi.fn(async () => ({
      processed: 0,
      maxOperationVersion: 9,
      applied: [],
      conflicts: [
        {
          entity: 'Chapter',
          entityId: 'chapter-1',
          type: 'update',
          reason: 'version_conflict',
          clientOperationId: 'op-1',
          clientVersion: 2,
          serverVersion: 6,
          serverEntity: { name: 'Server', version: 6 },
          changedFields: ['name'],
        },
      ],
    })) as never;
    await push.pushPendingOperations();
    expect(database.conflicts).toHaveLength(0);
    expect(database.entity('Chapter', 'chapter-1')).toMatchObject({
      title: 'Mine',
      name: 'Server',
    });
    expect(JSON.parse(database.journalRow('op-1')!.payload)).toMatchObject({ version: 7 });
  });

  it('skips a batch-skip refusal group without recording a conflict', async () => {
    seed({ operationType: 'update', payload: { version: 3, title: 'Mine' } });
    transport.onPush = vi.fn(async () => ({
      processed: 0,
      maxOperationVersion: 9,
      applied: [],
      conflicts: [
        {
          entity: 'Chapter',
          entityId: 'chapter-1',
          type: 'update',
          reason: 'version_conflict',
          clientOperationId: 'op-1',
        },
      ],
    })) as never;
    await push.pushPendingOperations();
    expect(database.conflicts).toHaveLength(0);
    expect(push.lastOutcome.conflicts).toBe(0);
  });

  it('accepts a legacy response carrying only the server max version, or none at all', async () => {
    seed();
    seed({ id: 'op-2', entityId: 'chapter-2', operationVersion: 2 });
    transport.onPush = vi.fn(async () => ({
      processed: 2,
      serverMaxOperationVersion: 42,
      applied: undefined,
      conflicts: undefined,
    })) as never;
    await push.pushPendingOperations();
    expect(database.journalRow('op-1')?.serverOperationVersion).toBe(41);
    expect(database.journalRow('op-2')?.serverOperationVersion).toBe(42);

    const bare = new FakeDatabase();
    bare.seedStory({ id: 'story-1', userId: 'user-1' });
    bare.seedEntity('Chapter', { id: 'chapter-1', title: 'Mine', version: 3 });
    bare.seedOperation({
      id: 'op-9',
      operationType: 'create',
      entityType: 'Chapter',
      entityId: 'chapter-1',
      payload: JSON.stringify({ version: 1, title: 'Mine' }),
    });
    const bareTransport = new FakeTransport();
    bareTransport.onPush = vi.fn(async () => ({
      processed: 1,
      applied: undefined,
      conflicts: undefined,
    })) as never;
    const barePush = new SyncPush(makeContext({ database: bare, transport: bareTransport }));
    await barePush.pushPendingOperations();
    expect(bare.journalRow('op-9')?.serverOperationVersion).toBe(0);
  });

  it('ignores applied entries that name no entity when folding versions into conflicts', async () => {
    seed();
    transport.onPush = vi.fn(async () => ({
      processed: 1,
      maxOperationVersion: 99,
      applied: [{ clientOperationId: 'op-1', operationVersion: 99 }],
      conflicts: [],
    })) as never;
    await push.pushPendingOperations();
    expect(database.journalRow('op-1')).toMatchObject({
      isSynced: true,
      serverOperationVersion: 99,
    });
  });

  it('groups refusals per entity, including one that names no local operation', async () => {
    seed({ operationType: 'update', payload: { version: 3, title: 'Mine' } });
    seed({
      id: 'op-2',
      operationType: 'update',
      operationVersion: 2,
      payload: { version: 4, title: 'Mine2' },
    });
    transport.onPush = vi.fn(async () => ({
      processed: 0,
      maxOperationVersion: 9,
      applied: [],
      conflicts: [
        {
          entity: 'Chapter',
          entityId: 'chapter-1',
          type: 'update',
          reason: 'version_conflict',
          clientOperationId: 'op-1',
          clientVersion: 2,
          serverVersion: 10,
          serverEntity: { title: 'Theirs', version: 10 },
          changedFields: ['title'],
          message: 'first',
        },
        {
          entity: 'Chapter',
          entityId: 'chapter-1',
          type: 'update',
          reason: 'version_conflict',
          clientOperationId: 'op-2',
          serverEntity: { title: 'Theirs', version: 10 },
          changedFields: ['title'],
          message: 'second',
        },
        {
          entity: 'Chapter',
          entityId: 'chapter-1',
          type: 'update',
          reason: 'version_conflict',
          serverEntity: { title: 'Theirs', version: 10 },
          changedFields: ['title'],
          message: 'third',
        },
      ],
    })) as never;
    await push.pushPendingOperations();
    expect(database.conflicts).toHaveLength(1);
    expect(database.conflicts[0].message).toContain('first | second');
    expect(database.conflicts[0].message).toContain('third');
  });

  it('skips settling an entity whose operations a fold already rewrote', async () => {
    seed();
    seed({
      id: 'op-2',
      operationType: 'update',
      operationVersion: 2,
      payload: { version: 3, title: 'Ref' },
    });
    options = { foldDuplicate: vi.fn(async () => new Set(['op-2'])) };
    rebuild();
    transport.onPush = vi.fn(async () => ({
      processed: 0,
      maxOperationVersion: 9,
      applied: [],
      conflicts: [
        {
          entity: 'Chapter',
          entityId: 'chapter-1',
          type: 'create',
          reason: 'duplicate',
          clientOperationId: 'op-1',
          serverEntity: { id: 'twin-1', title: 'Twin' },
        },
        {
          entity: 'Chapter',
          entityId: 'chapter-2',
          type: 'update',
          reason: 'version_conflict',
          clientOperationId: 'op-2',
          serverEntity: { title: 'Theirs', version: 5 },
          changedFields: ['title'],
        },
      ],
    })) as never;
    await push.pushPendingOperations();
    expect(database.journalRow('op-2')).toMatchObject({ conflictState: null });
    expect(database.conflicts).toHaveLength(0);
  });

  it('tolerates a missing conflicts array when a route hook still reports conflicts', async () => {
    seed({ operationType: 'update', payload: { version: 3, title: 'Mine' } });
    options = { foldRoutePaths: vi.fn(async () => ({ handled: new Set<string>(), conflicts: 2 })) };
    rebuild();
    transport.onPush = vi.fn(async () => ({
      processed: 0,
      maxOperationVersion: 9,
      applied: [],
      conflicts: undefined,
    })) as never;
    await push.pushPendingOperations();
    expect(push.lastOutcome).toEqual({ conflicts: 2, refusals: [] });
  });

  it('falls back to attempted changes when the refused op was also accepted', async () => {
    seed({ operationType: 'update', payload: { version: 3, title: 'Mine' } });
    transport.onPush = vi.fn(async () => ({
      processed: 1,
      maxOperationVersion: 40,
      applied: [
        {
          clientOperationId: 'op-1',
          operationVersion: 40,
          entity: 'Chapter',
          entityId: 'chapter-1',
        },
      ],
      conflicts: [
        {
          entity: 'Chapter',
          entityId: 'chapter-1',
          type: 'update',
          reason: 'version_conflict',
          clientOperationId: 'op-1',
          serverEntity: { title: 'Theirs', version: 9 },
          changedFields: ['title'],
          attemptedChanges: { title: 'Attempted' },
        },
      ],
    })) as never;
    await push.pushPendingOperations();
    expect(database.conflicts).toHaveLength(1);
    expect(JSON.parse(database.conflicts[0].localValues)).toMatchObject({ title: 'Attempted' });
  });

  it('merges a refusal over an accepted op with no attempted changes without writing columns', async () => {
    seed({ operationType: 'update', payload: { version: 3, title: 'Mine' } });
    transport.onPush = vi.fn(async () => ({
      processed: 1,
      maxOperationVersion: 40,
      applied: [
        {
          clientOperationId: 'op-1',
          operationVersion: 40,
          entity: 'Chapter',
          entityId: 'chapter-1',
        },
      ],
      conflicts: [
        {
          entity: 'Chapter',
          entityId: 'chapter-1',
          type: 'update',
          reason: 'version_conflict',
          clientOperationId: 'op-1',
          serverVersion: 9,
          serverEntity: { name: 'Server' },
          changedFields: ['name'],
        },
      ],
    })) as never;
    await push.pushPendingOperations();
    expect(database.conflicts).toHaveLength(0);
    expect(database.entity('Chapter', 'chapter-1')).toMatchObject({ name: 'Server' });
  });

  it('silently merges when this device already holds the last server change', async () => {
    seed({ operationType: 'update', payload: { version: 3, title: 'Mine' } });
    database.seedOperation({
      id: 'synced-1',
      operationType: 'update',
      entityId: 'chapter-1',
      isSynced: true,
      serverOperationVersion: 30,
      payload: JSON.stringify({ version: 2, title: 'Pulled' }),
    });
    transport.onPush = vi.fn(async () => ({
      processed: 0,
      maxOperationVersion: 9,
      applied: [],
      conflicts: [
        {
          entity: 'Chapter',
          entityId: 'chapter-1',
          type: 'update',
          reason: 'version_conflict',
          clientOperationId: 'op-1',
          serverVersion: 6,
          entityOperationVersion: 12,
          serverEntity: { name: 'Server', version: 6 },
        },
      ],
    })) as never;
    await push.pushPendingOperations();
    expect(database.conflicts).toHaveLength(0);
    expect(database.entity('Chapter', 'chapter-1')).toMatchObject({
      title: 'Mine',
      name: 'Server',
    });
    expect(JSON.parse(database.journalRow('op-1')!.payload)).toMatchObject({ version: 7 });
  });

  it('records a conflict when the device has not seen the last server change', async () => {
    seed({ operationType: 'update', payload: { version: 3, title: 'Mine' } });
    database.seedOperation({
      id: 'synced-2',
      operationType: 'update',
      entityId: 'chapter-1',
      isSynced: true,
      serverOperationVersion: 30,
      payload: JSON.stringify({ version: 2, title: 'Pulled' }),
    });
    transport.onPush = vi.fn(async () => ({
      processed: 0,
      maxOperationVersion: 9,
      applied: [],
      conflicts: [
        {
          entity: 'Chapter',
          entityId: 'chapter-1',
          type: 'update',
          reason: 'version_conflict',
          clientOperationId: 'op-1',
          serverVersion: 6,
          entityOperationVersion: 35,
          serverEntity: { name: 'Server', version: 6 },
        },
      ],
    })) as never;
    await push.pushPendingOperations();
    expect(database.conflicts).toHaveLength(1);
    expect(database.conflicts[0]).toMatchObject({ reason: 'version_conflict', serverVersion: 6 });
  });

  it('accepts a deletion over a move-only edit even without a server tombstone snapshot', async () => {
    options = { arranged: { Scene: { positionField: 'index', containerFields: ['chapterId'] } } };
    rebuild();
    database.seedEntity('Scene', { id: 'scene-1', chapterId: 'chapter-0', version: 2 });
    seed({
      entityType: 'Scene',
      entityId: 'scene-1',
      operationType: 'update',
      payload: { version: 3, rank: 'b' },
    });
    transport.onPush = vi.fn(async () => ({
      processed: 0,
      maxOperationVersion: 9,
      applied: [],
      conflicts: [
        {
          entity: 'Scene',
          entityId: 'scene-1',
          type: 'update',
          reason: 'deleted_on_server',
          clientOperationId: 'op-1',
        },
      ],
    })) as never;
    await push.pushPendingOperations();
    expect(database.conflicts).toHaveLength(0);
    expect(database.entity('Scene', 'scene-1')).toMatchObject({ isDeleted: true, version: 2 });
  });

  it('records delete and create local operation types in refusals', async () => {
    seed({ operationType: 'delete', payload: { version: 3, title: 'Mine' } });
    transport.onPush = vi.fn(async () => ({
      processed: 0,
      maxOperationVersion: 9,
      applied: [],
      conflicts: [
        {
          entity: 'Chapter',
          entityId: 'chapter-1',
          type: 'delete',
          reason: 'version_conflict',
          clientOperationId: 'op-1',
          serverVersion: 6,
          serverEntity: { title: 'Theirs', version: 6 },
          changedFields: ['title'],
        },
      ],
    })) as never;
    await push.pushPendingOperations();
    expect(database.conflicts[0]).toMatchObject({ localOperationType: 'delete' });

    const createDb = new FakeDatabase();
    createDb.seedStory({ id: 'story-1', userId: 'user-1' });
    createDb.seedEntity('Chapter', { id: 'chapter-1', title: 'Mine', version: 3 });
    createDb.seedOperation({
      id: 'op-c',
      operationType: 'create',
      entityType: 'Chapter',
      entityId: 'chapter-1',
      payload: JSON.stringify({ version: 1, title: 'Mine' }),
    });
    const createTransport = new FakeTransport();
    createTransport.onPush = vi.fn(async () => ({
      processed: 0,
      maxOperationVersion: 9,
      applied: [],
      conflicts: [
        {
          entity: 'Chapter',
          entityId: 'chapter-1',
          type: 'create',
          reason: 'version_conflict',
          clientOperationId: 'op-c',
          serverVersion: 6,
          serverEntity: { title: 'Theirs', version: 6 },
          changedFields: ['title'],
        },
      ],
    })) as never;
    const createPush = new SyncPush(
      makeContext({ database: createDb, transport: createTransport }),
    );
    await createPush.pushPendingOperations();
    expect(createDb.conflicts[0]).toMatchObject({ localOperationType: 'create' });
  });

  it('records a refusal without server snapshots or versions as nulls', async () => {
    seed({ operationType: 'update', payload: { version: 3, title: 'Mine' } });
    transport.onPush = vi.fn(async () => ({
      processed: 0,
      maxOperationVersion: 9,
      applied: [],
      conflicts: [
        {
          entity: 'Chapter',
          entityId: 'chapter-1',
          type: 'update',
          reason: 'deleted_on_server',
          clientOperationId: 'op-1',
        },
      ],
    })) as never;
    await push.pushPendingOperations();
    expect(database.conflicts).toHaveLength(1);
    expect(database.conflicts[0]).toMatchObject({
      reason: 'deleted_on_server',
      serverVersion: null,
      clientVersion: null,
      serverValues: null,
    });
  });

  it('applyPushResult tolerates absent applied or conflicts arrays and silent notification', async () => {
    const quiet = new SyncPush(makeContext({ database, transport, notifier: {} as never }));
    seed();
    const appliedOnly = await quiet.applyPushResult(
      {
        processed: 1,
        applied: [
          {
            clientOperationId: 'op-1',
            operationVersion: 40,
            entity: 'Chapter',
            entityId: 'chapter-1',
          },
        ],
        conflicts: undefined,
      } as never,
      [database.journalRow('op-1')!],
    );
    expect(appliedOnly).toEqual({ applied: 1, conflicts: 0 });

    const conflictOnly = await quiet.applyPushResult(
      {
        processed: 0,
        applied: undefined,
        conflicts: [
          {
            entity: 'Chapter',
            entityId: 'chapter-1',
            type: 'create',
            reason: 'deleted_on_server',
            clientOperationId: 'op-1',
          },
        ],
      } as never,
      [database.journalRow('op-1')!],
    );
    expect(conflictOnly.applied).toBe(0);
    expect(conflictOnly.conflicts).toBeGreaterThan(0);

    const silent = await quiet.applyPushResult(
      {
        processed: 0,
        applied: [],
        conflicts: [
          {
            entity: 'Chapter',
            entityId: 'chapter-1',
            type: 'create',
            reason: 'deleted_on_server',
            clientOperationId: 'op-1',
          },
        ],
      } as never,
      [database.journalRow('op-1')!],
      { silent: true },
    );
    expect(silent.conflicts).toBeGreaterThan(0);
  });

  it('rebasing an empty chain or a scalar payload changes nothing', async () => {
    await expect(push.rebasePendingOperations([], 5)).resolves.toBeUndefined();
    seed({ operationType: 'update', payload: '42' });
    const ops = await push.getUnsyncedOperationsForEntity('Chapter', 'chapter-1');
    await push.rebasePendingOperations(ops, 10);
    expect(database.journalRow('op-1')!.payload).toBe('42');
  });

  it('rebases pending operations onto a new version chaining bases', async () => {
    seed({ operationType: 'update', payload: { version: 2, title: 'A' } });
    seed({
      id: 'op-2',
      operationType: 'update',
      operationVersion: 2,
      payload: { version: 3, title: 'B' },
    });
    seed({ id: 'op-3', operationType: 'update', operationVersion: 3, payload: 'broken' });
    const ops = await push.getUnsyncedOperationsForEntity('Chapter', 'chapter-1');
    await push.rebasePendingOperations(ops, 10);
    expect(JSON.parse(database.journalRow('op-1')!.payload).version).toBe(11);
    expect(JSON.parse(database.journalRow('op-2')!.payload).version).toBe(12);
    expect(database.entity('Chapter', 'chapter-1')).toMatchObject({ version: 12 });
    await push.rebasePendingOperations(ops);
  });
});

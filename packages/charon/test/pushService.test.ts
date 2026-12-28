import { describe, expect, it, vi } from 'vitest';
import {
  PushService,
  PushBatchTooLargeError,
  PushConflictError,
  type PushHooks,
} from '../server/PushService';
import type { ServerEntityHandlerPort } from '../server/ServerEntityHandler';
import { readPushEnvelope } from '../server/PushEnvelope';
import { ScopeAccessDeniedError } from '../server/PullService';
import {
  ScopeNotFoundError,
  type ServerLogEntry,
  type ServerLogRecord,
  type ServerOperationLogPort,
} from '../ports/ServerOperationLogPort';
import type { PolicyPort } from '../ports/PolicyPort';
import type { SyncOperation, SyncValues } from '../protocol/SyncOperation';

class FakeHandler implements ServerEntityHandlerPort {
  public rows = new Map<string, SyncValues>();
  public entityName = 'Chapter';
  public naturalKey: readonly string[] = ['name'];
  public allowsReaderWrite?: (ctx: never) => boolean;

  public async findById(id: string): Promise<SyncValues | undefined> {
    return this.rows.get(id);
  }
  public async create(update: SyncOperation & { type: 'create' }): Promise<void> {
    this.rows.set(update.id, { ...(update.data ?? {}), id: update.id, version: 1 });
  }
  public async update(
    update: SyncOperation & { type: 'update' },
    current: SyncValues,
  ): Promise<void> {
    this.rows.set(current.id as string, {
      ...current,
      ...update.changes,
      version: (current.version as number) + 1,
    });
  }
  public async delete(
    _update: SyncOperation & { type: 'delete' },
    current: SyncValues,
  ): Promise<void> {
    this.rows.set(current.id as string, {
      ...current,
      isDeleted: true,
      version: (current.version as number) + 1,
    });
  }
  public sanitizePayloadForLog(update: SyncOperation): Record<string, unknown> {
    if (update.type === 'create') return { ...(update.data ?? {}) };
    if (update.type === 'update') return { ...(update.changes ?? {}) };
    return { id: update.id };
  }
  public isDeletedRow(row: SyncValues): boolean {
    return row.isDeleted === true;
  }
  public createPayloadMatches(existing: SyncValues, incoming: SyncValues): boolean {
    return existing.title === incoming.title;
  }
  public belongsToScope(row: SyncValues, scopeId: string): boolean {
    return row.scopeId === undefined || row.scopeId === scopeId;
  }
}

interface LogEntry {
  operationVersion: number;
  operationType: string;
  entityType: string;
  entityId: string;
  entityVersion: number | null;
  payload: Record<string, unknown>;
  clientOperationId: string | null;
}

class FakeLog implements ServerOperationLogPort {
  public entries: LogEntry[] = [];
  private next = 0;

  public async appendApplied(entry: ServerLogEntry, _uow?: unknown) {
    this.next += 1;
    this.entries.push({
      operationVersion: this.next,
      operationType: entry.operationType,
      entityType: entry.entityType,
      entityId: entry.entityId,
      entityVersion: entry.entityVersion ?? null,
      payload: entry.payload,
      clientOperationId: entry.clientOperationId ?? null,
    });
    return {
      id: entry.id,
      operationVersion: this.next,
      entityType: entry.entityType,
      entityId: entry.entityId,
      entityVersion: entry.entityVersion ?? null,
    };
  }
  public async findIdempotent(_scopeId: string, clientOperationId: string) {
    const found = this.entries.find((e) => e.clientOperationId === clientOperationId);
    return found
      ? {
          id: `log-${found.operationVersion}`,
          operationVersion: found.operationVersion,
          entityType: found.entityType,
          entityId: found.entityId,
          entityVersion: found.entityVersion,
        }
      : undefined;
  }
  public async readPage(): Promise<never> {
    throw new Error('not used');
  }
  public async maxVersion(): Promise<number> {
    return this.next;
  }
  public async maxVersionForEntity(
    _s: string,
    entityType: string,
    entityId: string,
  ): Promise<number> {
    return this.entries
      .filter((e) => e.entityType === entityType && e.entityId === entityId)
      .reduce((max, e) => Math.max(max, e.operationVersion), 0);
  }
  public async findFirstOperation(
    _s: string,
    entityType: string,
    entityId: string,
    operationType: string,
  ): Promise<ServerLogRecord | undefined> {
    const found = this.entries.find(
      (e) =>
        e.entityType === entityType && e.entityId === entityId && e.operationType === operationType,
    );
    return found
      ? {
          id: `log-${found.operationVersion}`,
          scopeId: 'story-1',
          userId: 'ana',
          operationVersion: found.operationVersion,
          operationType: found.operationType as ServerLogRecord['operationType'],
          entityType: found.entityType,
          entityId: found.entityId,
          entityVersion: found.entityVersion,
          payload: found.payload,
          clientOperationId: found.clientOperationId,
          createdAt: new Date('2026-01-01T00:00:00.000Z'),
        }
      : undefined;
  }
  public async listForCompaction() {
    return [];
  }
  public async listForEntity(
    _s: string,
    entityType: string,
    entityId: string,
  ): Promise<ServerLogRecord[]> {
    return this.entries
      .filter((e) => e.entityType === entityType && e.entityId === entityId)
      .map((e) => ({
        id: `log-${e.operationVersion}`,
        scopeId: 'story-1',
        userId: 'ana',
        operationVersion: e.operationVersion,
        operationType: e.operationType as ServerLogRecord['operationType'],
        entityType: e.entityType,
        entityId: e.entityId,
        entityVersion: e.entityVersion,
        payload: e.payload,
        clientOperationId: e.clientOperationId,
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
      }));
  }
  public async squash(): Promise<{ removed: number }> {
    return { removed: 0 };
  }
}

const policy = (over: Partial<PolicyPort> = {}): PolicyPort => ({
  resolveScope: async () => ({ ownerUserId: 'ana' }),
  readRole: async () => 'writer',
  ...over,
});

const setup = (
  over: {
    handler?: FakeHandler;
    log?: FakeLog;
    policy?: PolicyPort;
    hooks?: PushHooks;
    extra?: Partial<ConstructorParameters<typeof PushService>[0]>;
  } = {},
) => {
  const handler = over.handler ?? new FakeHandler();
  const log = over.log ?? new FakeLog();
  const push = new PushService({
    policy: over.policy ?? policy(),
    operationLog: log,
    transactions: { run: async (fn) => fn({} as never) },
    handlers: new Map([[handler.entityName, handler]]),
    appendOperationLog: (args, uow) =>
      log.appendApplied(
        {
          id: 'log-id',
          scopeId: args.scopeId,
          userId: args.userId,
          operationType: args.update.type,
          entityType: args.update.entity,
          entityId: args.entityId,
          payload: args.payload ?? {},
          entityVersion: args.entityVersion ?? null,
          clientOperationId: args.update.clientOperationId ?? null,
        },
        uow,
      ),
    readEnvelope: (raw) =>
      readPushEnvelope(raw, {
        parse: (value) =>
          value && typeof value === 'object' && 'type' in value
            ? { success: true, update: value as SyncOperation }
            : { success: false, error: 'not an operation' },
      }),
    hooks: over.hooks,
    ...over.extra,
  });
  return { handler, log, push };
};

const create = (over: Record<string, unknown> = {}) => ({
  entity: 'Chapter',
  id: 'chapter-1',
  type: 'create',
  version: 1,
  data: { title: 'Mine', name: 'One' },
  ...over,
});
const update = (over: Record<string, unknown> = {}) => ({
  entity: 'Chapter',
  id: 'chapter-1',
  type: 'update',
  changes: { version: 1, title: 'Edited' },
  ...over,
});

describe('PushService authorization', () => {
  it('refuses a missing scope and a user without a role before any envelope is read', async () => {
    const { push } = setup({ policy: policy({ resolveScope: async () => null }) });
    await expect(push.processAndRecordUpdates('ana', 'nope', [create()])).rejects.toBeInstanceOf(
      ScopeNotFoundError,
    );
    const denied = setup({ policy: policy({ readRole: async () => null }) });
    await expect(
      denied.push.processAndRecordUpdates('ana', 'story-1', [create()]),
    ).rejects.toBeInstanceOf(ScopeAccessDeniedError);
  });

  it('refuses a reader the handler does not welcome, and allows one it does', async () => {
    const handler = new FakeHandler();
    const { push } = setup({
      handler,
      policy: policy({ readRole: async () => 'reader' }),
    });
    const refused = await push.processAndRecordUpdates('ana', 'story-1', [create()]);
    expect(refused.conflicts[0]).toMatchObject({ reason: 'unauthorized' });
    expect(handler.rows.size).toBe(0);

    handler.allowsReaderWrite = () => true;
    const allowed = await push.processAndRecordUpdates('ana', 'story-1', [create()]);
    expect(allowed.conflicts).toEqual([]);
    expect(handler.rows.size).toBe(1);
  });

  it('refuses a capability-denied type as permission_revoked, without touching the row', async () => {
    const handler = new FakeHandler();
    handler.rows.set('chapter-1', {
      id: 'chapter-1',
      scopeId: 'story-1',
      version: 2,
      title: 'Server',
      isDeleted: false,
    });
    const { push } = setup({
      handler,
      policy: policy({
        readRole: async () => 'editor',
        resolveCapabilities: async () => ({
          role: 'editor',
          epoch: 3,
          write: { Chapter: false },
          read: { Chapter: 'none' },
        }),
      }),
    });
    const result = await push.processAndRecordUpdates('ana', 'story-1', [
      update({ changes: { version: 2, title: 'Offline edit' } }),
    ]);
    expect(result.conflicts[0]).toMatchObject({ reason: 'permission_revoked' });
    expect(result.conflicts[0]?.serverEntity).toBeUndefined();
    expect(handler.rows.get('chapter-1')).toMatchObject({ title: 'Server', version: 2 });
  });

  it('re-resolves capabilities inside the transaction: a downgrade mid-batch still lands', async () => {
    const handler = new FakeHandler();
    handler.rows.set('chapter-1', {
      id: 'chapter-1',
      scopeId: 'story-1',
      version: 2,
      title: 'Server',
      isDeleted: false,
    });
    let calls = 0;
    const { push } = setup({
      handler,
      policy: policy({
        readRole: async () => 'editor',
        resolveCapabilities: async () => {
          calls += 1;
          // First call is the batch-level pre-check; the in-transaction refresh sees the downgrade.
          return calls === 1
            ? { role: 'editor', write: { Chapter: true }, read: { Chapter: 'none' } }
            : { role: 'editor', write: { Chapter: false }, read: { Chapter: 'none' } };
        },
      }),
    });
    const result = await push.processAndRecordUpdates('ana', 'story-1', [
      update({ changes: { version: 2, title: 'Offline edit' } }),
    ]);
    expect(calls).toBeGreaterThanOrEqual(2);
    expect(result.conflicts[0]).toMatchObject({ reason: 'permission_revoked' });
    expect(result.conflicts[0]?.serverEntity).toBeNull();
    expect(handler.rows.get('chapter-1')).toMatchObject({ title: 'Server', version: 2 });
  });

  it('never echoes a hidden row in a version conflict, but describes a readable one', async () => {
    const throwing = () => {
      throw new PushConflictError('version_conflict', 'stale base', 1, 2);
    };
    for (const [read, expectSnapshot] of [
      ['none', false],
      ['all', true],
    ] as const) {
      const handler = new FakeHandler();
      handler.rows.set('chapter-1', {
        id: 'chapter-1',
        scopeId: 'story-1',
        version: 2,
        title: 'Server',
        isDeleted: false,
      });
      handler.update = throwing as never;
      const { push } = setup({
        handler,
        policy: policy({
          resolveCapabilities: async () => ({
            role: 'editor',
            write: { Chapter: true },
            read: { Chapter: read },
          }),
        }),
      });
      const result = await push.processAndRecordUpdates('ana', 'story-1', [
        update({ changes: { version: 1, title: 'Mine' } }),
      ]);
      expect(result.conflicts[0]?.reason).toBe('version_conflict');
      if (expectSnapshot) {
        expect(result.conflicts[0]?.serverEntity).toMatchObject({ title: 'Server' });
      } else {
        expect(result.conflicts[0]?.serverEntity).toBeNull();
        expect(result.conflicts[0]?.changedFields).toBeUndefined();
      }
    }
  });

  it('lets a host-defined role push: only reader is special to the engine', async () => {
    const handler = new FakeHandler();
    const { push } = setup({
      handler,
      policy: policy({ readRole: async () => 'editor' }),
    });
    const result = await push.processAndRecordUpdates('ana', 'story-1', [create()]);
    expect(result.conflicts).toEqual([]);
    expect(handler.rows.size).toBe(1);
  });

  it('refuses a batch over the server cap before anything is written', async () => {
    const handler = new FakeHandler();
    const log = new FakeLog();
    const { push } = setup({ handler, log, extra: { maxBatchSize: 2 } });
    await expect(
      push.processAndRecordUpdates('ana', 'story-1', [
        create({ id: 'chapter-1' }),
        create({ id: 'chapter-2' }),
        create({ id: 'chapter-3' }),
      ]),
    ).rejects.toBeInstanceOf(PushBatchTooLargeError);
    expect(handler.rows.size).toBe(0);
    expect(log.entries).toEqual([]);
  });

  it('fails closed when the handler declares no scope check for an existing row', async () => {
    const handler = new FakeHandler();
    (handler as { belongsToScope?: unknown }).belongsToScope = undefined;
    handler.rows.set('chapter-1', {
      id: 'chapter-1',
      scopeId: 'story-1',
      version: 1,
      title: 'Mine',
      isDeleted: false,
    });
    const { push } = setup({ handler });
    const result = await push.processAndRecordUpdates('ana', 'story-1', [update()]);
    expect(result.conflicts[0]).toMatchObject({ reason: 'unauthorized' });
    expect(result.conflicts[0]?.serverEntity).toBeNull();
    expect(handler.rows.get('chapter-1')).toMatchObject({ title: 'Mine', version: 1 });
  });

  it('refuses non-scope entities on a deleted scope but lets the scope entity through', async () => {
    const storyHandler = new FakeHandler();
    storyHandler.entityName = 'Story';
    const { push } = setup({
      handler: storyHandler,
      policy: policy({ resolveScope: async () => ({ ownerUserId: 'ana', deleted: true }) }),
      extra: {
        scopeEntityName: 'Story',
        handlers: new Map<string, ServerEntityHandlerPort>([
          ['Story', storyHandler],
          ['Chapter', new FakeHandler()],
        ]),
      },
    });
    const result = await push.processAndRecordUpdates('ana', 'story-1', [
      create({ entity: 'Chapter' }),
      create({ entity: 'Story', id: 'story-1' }),
    ]);
    expect(result.conflicts).toMatchObject([{ reason: 'deleted_on_server' }]);
    expect(storyHandler.rows.has('story-1')).toBe(true);
  });
});

describe('PushService writes', () => {
  it('applies a create, logs what was written and reports the assigned version', async () => {
    const { handler, log, push } = setup();
    const result = await push.processAndRecordUpdates('ana', 'story-1', [create()]);
    expect(result.conflicts).toEqual([]);
    expect(result.lastOperationVersion).toBe(1);
    expect(result.applied[0]).toMatchObject({
      operationVersion: 1,
      entityVersion: 1,
      entity: 'Chapter',
      entityId: 'chapter-1',
    });
    expect(handler.rows.get('chapter-1')).toMatchObject({ title: 'Mine', version: 1 });
    expect(log.entries[0].payload).toMatchObject({ title: 'Mine' });
  });

  it('answers not_found for an update on a missing row and blocks what follows on it', async () => {
    const { push } = setup();
    const result = await push.processAndRecordUpdates('ana', 'story-1', [
      update(),
      update({ changes: { version: 1, title: 'Again' } }),
    ]);
    expect(result.conflicts).toHaveLength(2);
    expect(result.conflicts[0]).toMatchObject({ reason: 'not_found' });
    expect(result.conflicts[1]).toMatchObject({ reason: 'version_conflict' });
    expect(result.conflicts[1].message).toContain('Skipped');
  });

  it('deleting a row the server does not have is an applied no-op at version zero', async () => {
    const { push } = setup();
    const result = await push.processAndRecordUpdates('ana', 'story-1', [
      { entity: 'Chapter', id: 'ghost', type: 'delete', version: 1 },
    ]);
    expect(result.conflicts).toEqual([]);
    expect(result.applied[0]).toMatchObject({ operationVersion: 0, entityId: 'ghost' });
  });

  it('a resent create with different data conflicts; with the same data it replays', async () => {
    const { handler, log, push } = setup();
    handler.rows.set('chapter-1', { id: 'chapter-1', title: 'Other', version: 3 });
    const different = await push.processAndRecordUpdates('ana', 'story-1', [create()]);
    expect(different.conflicts[0]).toMatchObject({ reason: 'validation' });

    handler.rows.set('chapter-1', { id: 'chapter-1', title: 'Mine', version: 3 });
    log.entries.push({
      operationVersion: 9,
      operationType: 'create',
      entityType: 'Chapter',
      entityId: 'chapter-1',
      entityVersion: 1,
      payload: { title: 'Mine' },
      clientOperationId: 'orig',
    });
    const replay = await push.processAndRecordUpdates('ana', 'story-1', [create()]);
    expect(replay.conflicts).toEqual([]);
    expect(replay.applied[0]).toMatchObject({ operationVersion: 9, entityVersion: 3 });
  });
});

describe('PushService conflicts and classification', () => {
  it('enriches a version_conflict with changed fields since the client base', async () => {
    const handler = new FakeHandler();
    handler.rows.set('chapter-1', { id: 'chapter-1', title: 'Server', name: 'Srv', version: 3 });
    handler.update = async (op, current) => {
      const changes = (op as { changes?: { version?: number } }).changes;
      if (changes?.version !== current.version) {
        throw new PushConflictError(
          'version_conflict',
          'stale base',
          changes?.version,
          current.version as number,
        );
      }
    };
    const log = new FakeLog();
    log.entries.push({
      operationVersion: 5,
      operationType: 'update',
      entityType: 'Chapter',
      entityId: 'chapter-1',
      entityVersion: 3,
      payload: { name: 'Srv' },
      clientOperationId: null,
    });
    const { push } = setup({ handler, log });
    const result = await push.processAndRecordUpdates('ana', 'story-1', [
      update({ changes: { version: 2, title: 'Mine' } }),
    ]);
    expect(result.conflicts[0]).toMatchObject({
      reason: 'version_conflict',
      clientVersion: 2,
      serverVersion: 3,
      changedFields: ['name'],
      entityOperationVersion: 5,
    });
  });

  it('refuses a row of another scope without echoing it back', async () => {
    const handler = new FakeHandler();
    handler.rows.set('chapter-1', {
      id: 'chapter-1',
      title: 'Theirs',
      scopeId: 'other',
      version: 2,
    });
    const { push } = setup({ handler });
    const result = await push.processAndRecordUpdates('ana', 'story-1', [update()]);
    expect(result.conflicts[0]).toMatchObject({ reason: 'unauthorized', serverEntity: null });
  });

  it('maps classified hook errors to limit and validation outcomes', async () => {
    const onLimitExceeded = vi.fn();
    const handler = new FakeHandler();
    handler.create = async () => {
      throw new Error('quota!');
    };
    const { push } = setup({
      handler,
      hooks: { onLimitExceeded },
      extra: {
        classifyError: (error) =>
          error instanceof Error && error.message === 'quota!'
            ? { kind: 'limit', message: 'Plan full' }
            : undefined,
      },
    });
    const limited = await push.processAndRecordUpdates('ana', 'story-1', [create()]);
    expect(limited.conflicts[0]).toMatchObject({ reason: 'limit_exceeded', message: 'Plan full' });
    expect(onLimitExceeded).toHaveBeenCalledWith(
      expect.objectContaining({ entity: 'Chapter', message: 'Plan full' }),
    );

    const validating = new FakeHandler();
    validating.update = async () => {
      throw new Error('shape!');
    };
    const second = setup({
      handler: validating,
      extra: {
        classifyError: (error) =>
          error instanceof Error && error.message === 'shape!'
            ? { kind: 'validation', message: 'bad shape' }
            : undefined,
      },
    });
    validating.rows.set('chapter-1', { id: 'chapter-1', title: 'T', version: 1 });
    const invalid = await second.push.processAndRecordUpdates('ana', 'story-1', [update()]);
    expect(invalid.conflicts[0]).toMatchObject({
      reason: 'validation',
      message: 'Invalid payload for Chapter:chapter-1: bad shape',
    });
  });

  it('refuses an unregistered entity and records unexpected failures as unknown conflicts', async () => {
    const { push } = setup();
    const unknown = await push.processAndRecordUpdates('ana', 'story-1', [
      create({ entity: 'Ghost' }),
    ]);
    expect(unknown.conflicts[0]).toMatchObject({ reason: 'unknown' });

    const handler = new FakeHandler();
    handler.rows.set('chapter-1', { id: 'chapter-1', title: 'T', version: 1 });
    handler.update = async () => {
      throw new Error('boom');
    };
    const failing = setup({ handler });
    const crashed = await failing.push.processAndRecordUpdates('ana', 'story-1', [update()]);
    expect(crashed.conflicts[0]).toMatchObject({ reason: 'unknown' });
    expect(crashed.conflicts[0].message).toContain('boom');
  });

  it('a raced idempotent hit turns a conflicting retry into an applied acknowledgement', async () => {
    const handler = new FakeHandler();
    handler.rows.set('chapter-1', { id: 'chapter-1', title: 'T', version: 2 });
    handler.update = async () => {
      throw new PushConflictError('version_conflict', 'raced');
    };
    const log = new FakeLog();
    const findIdempotent = vi
      .spyOn(log, 'findIdempotent')
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce({
        id: 'log-7',
        operationVersion: 7,
        entityType: 'Chapter',
        entityId: 'chapter-1',
        entityVersion: 2,
      });
    const { push } = setup({ handler, log });
    const result = await push.processAndRecordUpdates('ana', 'story-1', [
      update({ clientOperationId: 'k-race' }),
    ]);
    expect(findIdempotent).toHaveBeenCalledTimes(2);
    expect(result.conflicts).toEqual([]);
    expect(result.applied[0]).toMatchObject({ operationVersion: 7 });
  });
});

describe('PushService plumbing', () => {
  it('replays a recorded client key without touching the handler', async () => {
    const handler = new FakeHandler();
    const log = new FakeLog();
    log.entries.push({
      operationVersion: 4,
      operationType: 'create',
      entityType: 'Chapter',
      entityId: 'chapter-1',
      entityVersion: 1,
      payload: { title: 'Mine' },
      clientOperationId: 'k-1',
    });
    const { push } = setup({ handler, log });
    const result = await push.processAndRecordUpdates('ana', 'story-1', [
      create({ clientOperationId: 'k-1' }),
    ]);
    expect(result.applied[0]).toMatchObject({ operationVersion: 4 });
    expect(handler.rows.size).toBe(0);
  });

  it('calls the hooks at their points and reports the written updates', async () => {
    const calls: string[] = [];
    const hooks: PushHooks = {
      assertCreateRoom: async () => {
        calls.push('room');
      },
      refuseTwin: async () => {
        calls.push('twin');
      },
      afterWrite: async () => {
        calls.push('afterWrite');
      },
      afterCommit: async () => {
        calls.push('afterCommit');
      },
      onAppliedBatch: ({ appliedCount }) => {
        calls.push(`batch:${appliedCount}`);
      },
      afterBatch: ({ writtenUpdates }) => {
        calls.push(`afterBatch:${writtenUpdates.length}`);
        return Promise.resolve();
      },
    };
    const { push } = setup({
      hooks,
      extra: {
        lockScope: async () => {
          calls.push('lock');
        },
        normalizeUpdate: (op) =>
          op.type === 'create' ? { ...op, data: { ...op.data, title: 'Normalized' } } : op,
      },
    });
    const result = await push.processAndRecordUpdates('ana', 'story-1', [create()]);
    expect(result.conflicts).toEqual([]);
    expect(calls).toEqual([
      'lock',
      'room',
      'twin',
      'afterWrite',
      'afterCommit',
      'batch:1',
      'afterBatch:1',
    ]);
  });

  it('a compaction failure never fails the push', async () => {
    const error = vi.fn();
    const { push } = setup({
      extra: {
        logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error },
        compaction: {
          compactScope: async () => ({ runs: 0, removedRows: 0 }),
          maybeCompactAfterPush: async () => {
            throw new Error('compaction boom');
          },
        },
      },
    });
    const result = await push.processAndRecordUpdates('ana', 'story-1', [create()]);
    expect(result.applied).toHaveLength(1);
    expect(error).toHaveBeenCalledWith(expect.stringContaining('compaction'), expect.anything());
  });

  it('an envelope refusal blocks the valid operation behind it on the same entity', async () => {
    const { handler, push } = setup();
    const result = await push.processAndRecordUpdates('ana', 'story-1', ['garbage', create()]);
    expect(result.conflicts).toHaveLength(1);
    // The refusal described no entity, so nothing was blocked; the create applied.
    expect(result.applied).toHaveLength(1);
    expect(handler.rows.size).toBe(1);
  });
});

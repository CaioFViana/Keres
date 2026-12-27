import { describe, expect, it, vi } from 'vitest';
import { OperationLogService } from '../server/OperationLogService';
import { findIdempotentHit } from '../server/PushIdempotency';
import {
  describeInvalidUpdate,
  readPushEnvelope,
  wholeRowPayload,
  writtenPayload,
  type PayloadHandler,
} from '../server/PushEnvelope';
import {
  getChangedFieldsSinceVersion,
  getEntityLastOperationVersion,
  serializeSyncEntity,
} from '../server/ConflictDetails';
import { ScopeNotFoundError, type ServerOperationLogPort } from '../ports/ServerOperationLogPort';
import type { SyncOperation } from '../protocol/SyncOperation';

const update = (over: Record<string, unknown> = {}): SyncOperation =>
  ({
    entity: 'Chapter',
    id: 'chapter-1',
    type: 'update',
    operationVersion: 3,
    clientOperationId: 'client-op-1',
    changes: { version: 2, title: 'Mine' },
    ...over,
  }) as SyncOperation;

const portWith = (over: Partial<ServerOperationLogPort> = {}): ServerOperationLogPort =>
  ({
    appendApplied: vi.fn(async (entry: { id: string }) => ({
      id: entry.id,
      operationVersion: 42,
      entityType: 'Chapter',
      entityId: 'chapter-1',
      entityVersion: 3,
    })),
    findIdempotent: vi.fn(async () => undefined),
    listForEntity: vi.fn(async () => []),
    maxVersionForEntity: vi.fn(async () => 0),
    ...over,
  }) as unknown as ServerOperationLogPort;

describe('OperationLogService', () => {
  const ids = { next: () => 'log-id-1' };

  it('appends the handler-sanitized payload with the assigned id', async () => {
    const appendApplied = vi.fn(async (entry: Record<string, unknown>) => ({
      id: entry.id as string,
      operationVersion: 42,
      entityType: 'Chapter',
      entityId: 'chapter-1',
      entityVersion: 3,
    }));
    const service = new OperationLogService({
      handlers: new Map([['Chapter', { sanitizePayloadForLog: () => ({ title: 'Stored' }) }]]),
      operationLog: portWith({ appendApplied: appendApplied as never }),
      ids,
    });
    const outcome = await service.append({
      scopeId: 'story-1',
      userId: 'ana',
      update: update(),
      entityId: 'chapter-1',
      entityVersion: 2,
    });
    expect(outcome).toEqual({ id: 'log-id-1', operationVersion: 42 });
    expect(appendApplied).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'log-id-1',
        scopeId: 'story-1',
        userId: 'ana',
        operationType: 'update',
        entityType: 'Chapter',
        entityId: 'chapter-1',
        payload: { title: 'Stored' },
        entityVersion: 2,
        clientOperationId: 'client-op-1',
      }),
      undefined,
    );
  });

  it('prefers an explicit payload and falls back to handler-free payloads', async () => {
    const entries: Array<Record<string, unknown>> = [];
    const service = new OperationLogService({
      handlers: new Map(),
      operationLog: portWith({
        appendApplied: (async (entry: Record<string, unknown>) => {
          entries.push(entry);
          return {
            id: entry.id as string,
            operationVersion: 1,
            entityType: 'Chapter',
            entityId: 'chapter-1',
            entityVersion: null,
          };
        }) as never,
      }),
      ids,
    });

    await service.append({
      scopeId: 'story-1',
      userId: 'ana',
      update: update({ type: 'delete', changes: undefined }),
      entityId: 'chapter-9',
      payload: { whole: true },
    });
    expect(entries[0].payload).toEqual({ whole: true });

    await service.append({
      scopeId: 'story-1',
      userId: 'ana',
      update: update({ type: 'delete', changes: undefined }),
      entityId: 'chapter-9',
    });
    expect(entries[1].payload).toEqual({ id: 'chapter-9' });
    expect(entries[1].clientOperationId).toBe('client-op-1');

    await service.append({
      scopeId: 'story-1',
      userId: 'ana',
      update: update({ type: 'create', data: { title: 'New' }, clientOperationId: undefined }),
      entityId: 'chapter-9',
    });
    expect(entries[2].payload).toEqual({});
    expect(entries[2].operationType).toBe('create');
    expect(entries[2].clientOperationId).toBeNull();
  });

  it('records unknown operation types as updates and refuses a missing entity id', async () => {
    const entries: Array<Record<string, unknown>> = [];
    const service = new OperationLogService({
      handlers: new Map(),
      operationLog: portWith({
        appendApplied: (async (entry: Record<string, unknown>) => {
          entries.push(entry);
          return {
            id: entry.id as string,
            operationVersion: 1,
            entityType: 'Chapter',
            entityId: 'chapter-1',
            entityVersion: null,
          };
        }) as never,
      }),
      ids,
    });
    await service.append({
      scopeId: 'story-1',
      userId: 'ana',
      update: update({ type: 'teleport' }),
      entityId: 'chapter-1',
    });
    expect(entries[0].operationType).toBe('update');

    await expect(
      service.append({
        scopeId: 'story-1',
        userId: 'ana',
        update: update(),
        entityId: '',
      }),
    ).rejects.toThrow(/entity id/);
  });

  it('lets a missing scope surface as ScopeNotFoundError', async () => {
    const service = new OperationLogService({
      handlers: new Map(),
      operationLog: portWith({
        appendApplied: (async () => {
          throw new ScopeNotFoundError('story-1');
        }) as never,
      }),
      ids,
    });
    await expect(
      service.append({
        scopeId: 'story-1',
        userId: 'ana',
        update: update(),
        entityId: 'chapter-1',
      }),
    ).rejects.toBeInstanceOf(ScopeNotFoundError);
  });
});

describe('findIdempotentHit', () => {
  const recorded = {
    id: 'log-1',
    operationVersion: 17,
    entityType: 'Chapter',
    entityId: 'chapter-1',
    entityVersion: 4,
  };

  it('is null without a client operation id or a recorded row', async () => {
    const findIdempotent = vi.fn(async () => recorded);
    const port = portWith({ findIdempotent: findIdempotent as never });
    expect(
      await findIdempotentHit('story-1', { entity: 'Chapter' }, 'chapter-1', new Map(), port),
    ).toBeNull();
    expect(findIdempotent).not.toHaveBeenCalled();

    const missing = portWith({ findIdempotent: (async () => undefined) as never });
    expect(
      await findIdempotentHit(
        'story-1',
        { clientOperationId: 'k', entity: 'Chapter' },
        'chapter-1',
        new Map(),
        missing,
      ),
    ).toBeNull();
  });

  it('reports the recorded version, refreshed from the live row when readable', async () => {
    const port = portWith({ findIdempotent: (async () => recorded) as never });
    const noHandler = await findIdempotentHit(
      'story-1',
      { clientOperationId: 'k', entity: 'Chapter' },
      'chapter-1',
      new Map(),
      port,
    );
    expect(noHandler).toMatchObject({ operationVersion: 17, entityVersion: 4 });

    const handlers = new Map([['Chapter', { findById: vi.fn(async () => ({ version: 9 })) }]]);
    const refreshed = await findIdempotentHit(
      'story-1',
      { clientOperationId: 'k', entity: 'Chapter' },
      'chapter-1',
      handlers,
      port,
    );
    expect(refreshed).toMatchObject({ operationVersion: 17, entityVersion: 9 });

    const broken = new Map([
      [
        'Chapter',
        {
          findById: vi.fn(async () => {
            throw new Error('db gone');
          }),
        },
      ],
    ]);
    const kept = await findIdempotentHit(
      'story-1',
      { clientOperationId: 'k', entity: 'Chapter' },
      'chapter-1',
      broken,
      port,
    );
    expect(kept).toMatchObject({ entityVersion: 4 });
  });

  it('never consults a handler for a recorded row without an entity id', async () => {
    const port = portWith({
      findIdempotent: (async () => ({ ...recorded, entityId: '' })) as never,
    });
    const findById = vi.fn(async () => ({ version: 9 }));
    const outcome = await findIdempotentHit(
      'story-1',
      { clientOperationId: 'k', entity: 'Chapter' },
      'chapter-1',
      new Map([['Chapter', { findById }]]),
      port,
    );
    expect(findById).not.toHaveBeenCalled();
    expect(outcome?.entityVersion).toBe(4);
  });
});

describe('readPushEnvelope and describeInvalidUpdate', () => {
  const okParse = (raw: unknown) => ({
    success: true as const,
    update: raw as SyncOperation,
  });

  it('passes a parsed operation through, clamped when a clamp is bound', () => {
    const parsed = update();
    expect(readPushEnvelope(parsed, { parse: () => ({ success: true, update: parsed }) })).toEqual({
      update: parsed,
    });
    const clamped = readPushEnvelope(parsed, {
      parse: okParse,
      clampTime: (op) => ({ ...op, operationTime: 'clamped' }),
    });
    expect(clamped).toMatchObject({ update: { operationTime: 'clamped' } });
  });

  it('refuses an unparseable element as validation, describing it leniently', () => {
    const outcome = readPushEnvelope(
      { entity: 'Chapter', id: 'c-1', type: 'bogus', clientOperationId: 'k-1' },
      { parse: () => ({ success: false, error: 'bad type' }) },
    );
    expect(outcome).toEqual({
      refusal: {
        clientOperationId: 'k-1',
        entity: 'Chapter',
        entityId: 'c-1',
        type: 'update',
        reason: 'validation',
        message: 'Invalid operation: bad type',
      },
    });
  });

  it('maps a thrown refusal when the host recognizes it, and rethrows otherwise', () => {
    const boom = new Error('clamp refused');
    const mapped = readPushEnvelope(update(), {
      parse: okParse,
      clampTime: () => {
        throw boom;
      },
      refusalOf: (error) =>
        error === boom ? { reason: 'validation', message: 'time invalid' } : undefined,
    });
    expect(mapped).toMatchObject({ refusal: { reason: 'validation', message: 'time invalid' } });

    expect(() =>
      readPushEnvelope(update(), {
        parse: okParse,
        clampTime: () => {
          throw boom;
        },
      }),
    ).toThrow('clamp refused');
  });

  it('describeInvalidUpdate tolerates non-objects and empty fields', () => {
    expect(describeInvalidUpdate(42)).toEqual({
      clientOperationId: undefined,
      entity: 'unknown',
      entityId: '',
      type: 'update',
    });
    expect(describeInvalidUpdate({ entity: '', id: 7, type: 'delete' })).toMatchObject({
      entity: 'unknown',
      entityId: '',
      type: 'delete',
    });
  });
});

describe('writtenPayload and wholeRowPayload', () => {
  const handler: PayloadHandler = {
    isDeletedRow: (row) => row.isDeleted === true,
    sanitizePayloadForLog: () => ({ title: 'Sent', isDeleted: false, ghost: 'x' }),
  };

  it('records the whole tombstone row for a deletion', () => {
    const payload = writtenPayload(
      handler,
      update({ type: 'delete', changes: undefined }),
      { id: 'chapter-1', title: 'Old', version: 4 },
      { id: 'chapter-1', scopeId: 'story-1', title: 'Final', version: 5, isDeleted: true },
      'ana',
    );
    expect(payload).toEqual({ id: 'chapter-1', title: 'Final', isDeleted: true });
  });

  it('records the restored row when an update revives a deleted row', () => {
    const payload = wholeRowPayload(
      handler,
      update(),
      { id: 'chapter-1', isDeleted: true },
      { id: 'chapter-1', title: 'Back', version: 6, isDeleted: false, deletedAt: 'x' },
    );
    expect(payload).toEqual({ title: 'Back', isDeleted: false, deletedAt: null });
  });

  it('overlays stored values onto the sanitized payload for creates and updates', () => {
    const payload = writtenPayload(
      handler,
      update(),
      undefined,
      { id: 'chapter-1', title: 'Stored', deletedAt: 'when' },
      'ana',
    );
    // Stored values overlay the sanitized ones; bookkeeping fields and fields the stored row
    // does not carry keep their sanitized values.
    expect(payload).toEqual({ title: 'Stored', isDeleted: false, ghost: 'x' });
  });

  it('strips the host-named scope column from whole-row payloads', () => {
    const payload = writtenPayload(
      handler,
      update({ type: 'delete', changes: undefined }),
      { id: 'chapter-1', title: 'Old', version: 4 },
      { id: 'chapter-1', storyId: 'story-1', title: 'Final', version: 5, isDeleted: true },
      'ana',
      'storyId',
    );
    expect(payload).toEqual({ id: 'chapter-1', title: 'Final', isDeleted: true });
    expect(payload).not.toHaveProperty('storyId');
  });

  it('records nothing when rows are missing or the operation carries no content', () => {
    expect(writtenPayload(handler, update(), undefined, undefined, 'ana')).toBeUndefined();
    expect(
      writtenPayload(
        handler,
        update({ type: 'delete', changes: undefined }),
        { id: 'c' },
        { id: 'c' },
        'ana',
      ),
    ).toBeUndefined();
    expect(wholeRowPayload(handler, update(), undefined, { id: 'c' })).toBeUndefined();
    expect(wholeRowPayload(handler, update(), { id: 'c' }, undefined)).toBeUndefined();
  });
});

describe('ConflictDetails', () => {
  const rows = [
    { entityVersion: 1, payload: { title: 'One', id: 'x' } },
    { entityVersion: 2, payload: { title: 'Two', version: 2, name: 'N' } },
    { entityVersion: 3, payload: { title: 'Three' } },
  ];

  it('collects content fields changed since the base version', async () => {
    const port = portWith({ listForEntity: (async () => rows) as never });
    await expect(
      getChangedFieldsSinceVersion(port, 'story-1', 'Chapter', 'c-1', 1),
    ).resolves.toEqual(['title', 'name']);
  });

  it('answers undefined when any row lacks an entity version', async () => {
    const port = portWith({
      listForEntity: (async () => [{ entityVersion: null, payload: { title: 'X' } }]) as never,
    });
    await expect(
      getChangedFieldsSinceVersion(port, 'story-1', 'Chapter', 'c-1', 0),
    ).resolves.toBeUndefined();
  });

  it('reports the last operation version, or undefined at zero', async () => {
    const seven = portWith({ maxVersionForEntity: (async () => 7) as never });
    await expect(getEntityLastOperationVersion(seven, 's', 'Chapter', 'c')).resolves.toBe(7);
    const zero = portWith({ maxVersionForEntity: (async () => 0) as never });
    await expect(getEntityLastOperationVersion(zero, 's', 'Chapter', 'c')).resolves.toBeUndefined();
  });

  it('serializes dates to ISO and leaves other values untouched', () => {
    expect(
      serializeSyncEntity({ when: new Date('2026-01-01T00:00:00.000Z'), n: 1, s: 'x' }),
    ).toEqual({ when: '2026-01-01T00:00:00.000Z', n: 1, s: 'x' });
  });
});

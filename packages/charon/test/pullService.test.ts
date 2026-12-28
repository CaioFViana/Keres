import { describe, expect, it, vi } from 'vitest';
import { PullService, ScopeAccessDeniedError } from '../server/PullService';
import { ScopeNotFoundError, type ServerLogRecord } from '../ports/ServerOperationLogPort';
import type { PolicyPort } from '../ports/PolicyPort';
import type { ServerPullExtrasPort } from '../ports/ServerPullExtrasPort';

const policy = (over: Partial<PolicyPort> = {}): PolicyPort => ({
  resolveScope: async () => ({ ownerUserId: 'ana' }),
  readRole: async () => 'writer',
  ...over,
});

const record = (over: Partial<ServerLogRecord> & { id: string }): ServerLogRecord => ({
  scopeId: 'story-1',
  userId: 'ana',
  operationVersion: 1,
  operationType: 'update',
  entityType: 'Chapter',
  entityId: 'chapter-1',
  payload: { title: 'T' },
  entityVersion: 2,
  clientOperationId: null,
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
  ...over,
});

const portWith = (pages: ServerLogRecord[][]) => {
  const readPage = vi.fn(async () => {
    const entries = pages.shift() ?? [];
    return {
      entries,
      maxVersion: entries.reduce((max, row) => Math.max(max, row.operationVersion), 40),
    };
  });
  return { readPage, port: { readPage } as never };
};

describe('PullService', () => {
  it('refuses a missing scope and a user without a role', async () => {
    const { port } = portWith([]);
    const missing = new PullService({
      policy: policy({ resolveScope: async () => null }),
      operationLog: port,
    });
    await expect(
      missing.getUpdatesForScope({ userId: 'ana', scopeId: 'nope', lastOperationVersion: 0 }),
    ).rejects.toBeInstanceOf(ScopeNotFoundError);

    const denied = new PullService({
      policy: policy({ readRole: async () => null }),
      operationLog: port,
    });
    await expect(
      denied.getUpdatesForScope({ userId: 'ana', scopeId: 'story-1', lastOperationVersion: 0 }),
    ).rejects.toBeInstanceOf(ScopeAccessDeniedError);
  });

  it('narrows every page by resolved capabilities, merged with the extras plan', async () => {
    const seen: Array<Record<string, unknown>> = [];
    const port = {
      readPage: vi.fn(async (input: Record<string, unknown>) => {
        seen.push(input);
        return { entries: [], maxVersion: 40 };
      }),
    } as never;
    const service = new PullService({
      policy: policy({
        readRole: async () => 'editor',
        resolveCapabilities: async () => ({
          role: 'editor',
          epoch: 2,
          read: { Chapter: 'none', Note: ['note-1'], Favorite: 'own' },
        }),
      }),
      operationLog: port,
      extras: {
        prepare: async () => ({
          visibility: { rules: [{ entityType: 'Tag', onlyUserId: 'ana' }] },
          extraPages: [{ entityType: 'Favorite', afterVersion: 3 }],
        }),
      },
    });
    const result = await service.getUpdatesForScope({
      userId: 'ana',
      scopeId: 'story-1',
      lastOperationVersion: 0,
    });
    expect(result.capabilities).toMatchObject({ role: 'editor', epoch: 2 });
    // Main page and the extras page carry the same conjunctive narrowing.
    expect(seen).toHaveLength(2);
    for (const input of seen) {
      expect(input.visibility).toMatchObject({
        hiddenEntityTypes: ['Chapter'],
        restricted: [
          { entityType: 'Note', includeIds: ['note-1'] },
          { entityType: 'Favorite', onlyUserId: 'ana' },
        ],
        rules: [{ entityType: 'Tag', onlyUserId: 'ana' }],
      });
    }
  });

  it('converts create, update and delete records into wire operations', async () => {
    const { port } = portWith([
      [
        record({
          id: 'r1',
          operationType: 'create',
          operationVersion: 5,
          entityVersion: 1,
          clientOperationId: 'k-1',
          payload: { title: 'New', scopeId: 'story-1' },
        }),
        record({
          id: 'r2',
          operationType: 'update',
          operationVersion: 6,
          entityVersion: null,
          payload: { title: 'Edited', scopeId: 'story-1' },
        }),
        record({
          id: 'r3',
          operationType: 'delete',
          operationVersion: 7,
          entityVersion: 4,
          payload: { title: 'Final', id: 'chapter-1', scopeId: 'story-1' },
        }),
        record({
          id: 'r4',
          operationType: 'delete',
          operationVersion: 8,
          entityVersion: 5,
          entityId: 'chapter-2',
          payload: { id: 'chapter-2' },
        }),
      ],
    ]);
    const service = new PullService({ policy: policy(), operationLog: port });
    const result = await service.getUpdatesForScope({
      userId: 'ana',
      scopeId: 'story-1',
      lastOperationVersion: 0,
    });
    expect(result.role).toBe('writer');
    expect(result.serverMaxOperationVersion).toBe(40);
    expect(result.updates).toEqual([
      expect.objectContaining({
        type: 'create',
        entity: 'Chapter',
        id: 'chapter-1',
        operationId: 'r1',
        clientOperationId: 'k-1',
        originatingUser: 'ana',
        version: 1,
        data: expect.objectContaining({ title: 'New', isDeleted: false, deletedAt: null }),
      }),
      // Legacy row without entityVersion falls back to its operation version.
      expect.objectContaining({
        type: 'update',
        version: 6,
        changes: expect.objectContaining({ title: 'Edited', version: 6 }),
      }),
      expect.objectContaining({
        type: 'delete',
        data: { title: 'Final' },
      }),
      expect.objectContaining({ type: 'delete', id: 'chapter-2' }),
    ]);
    const legacyDelete = result.updates[3] as { data?: unknown };
    expect(legacyDelete.data).toBeUndefined();
    const created = result.updates[0] as { data: Record<string, unknown> };
    expect(created.data).not.toHaveProperty('scopeId');
  });

  it('skips unknown operation types with a warning and fails loudly on corrupt known rows', async () => {
    const warn = vi.fn();
    const { port } = portWith([
      [
        record({ id: 'r1', operationType: 'teleport' as never, operationVersion: 1 }),
        record({ id: 'r2', operationVersion: 2 }),
      ],
    ]);
    const service = new PullService({
      policy: policy(),
      operationLog: port,
      logger: { warn, debug: vi.fn(), info: vi.fn(), error: vi.fn() },
    });
    const result = await service.getUpdatesForScope({
      userId: 'ana',
      scopeId: 'story-1',
      lastOperationVersion: 0,
    });
    expect(result.updates).toHaveLength(1);
    expect(warn).toHaveBeenCalledWith(
      'SyncPullService: skipping unknown sync operation type',
      expect.objectContaining({ operationId: 'r1', operationType: 'teleport' }),
    );

    const corrupt = portWith([[record({ id: 'r9', createdAt: new Date(Number.NaN) })]]);
    const failing = new PullService({ policy: policy(), operationLog: corrupt.port });
    await expect(
      failing.getUpdatesForScope({ userId: 'ana', scopeId: 'story-1', lastOperationVersion: 0 }),
    ).rejects.toThrow();
  });

  it('merges extra cursor pages in version order, deduped and capped to the batch', async () => {
    const extras: ServerPullExtrasPort<string, { favCursor: number }> = {
      prepare: async () => ({
        visibility: { entityType: 'Favorite', onlyUserId: 'ana' },
        extraPages: [{ entityType: 'Favorite', afterVersion: 3 }],
        state: 'prepared',
      }),
      apply: async ({ state }) => `extras:${String(state)}`,
    };
    const { readPage, port } = portWith([
      [record({ id: 'r2', operationVersion: 2 }), record({ id: 'r5', operationVersion: 5 })],
      [record({ id: 'r5', operationVersion: 5 }), record({ id: 'r3', operationVersion: 3 })],
    ]);
    const service = new PullService({
      policy: policy(),
      operationLog: port,
      extras,
      batchSize: 3,
    });
    const result = await service.getUpdatesForScope({
      userId: 'ana',
      scopeId: 'story-1',
      lastOperationVersion: 0,
      input: { favCursor: 3 },
    });
    expect(result.updates.map((op) => op.operationId)).toEqual(['r2', 'r3', 'r5']);
    expect(result.extras).toBe('extras:prepared');
    expect(readPage).toHaveBeenCalledWith(
      expect.objectContaining({ visibility: { entityType: 'Favorite', onlyUserId: 'ana' } }),
    );
    expect(readPage).toHaveBeenCalledWith(
      expect.objectContaining({ entityType: 'Favorite', afterVersion: 3 }),
    );
  });

  it('runs extras preparation before paging and returns undefined extras without a port', async () => {
    const order: string[] = [];
    const extras: ServerPullExtrasPort<string> = {
      prepare: async () => {
        order.push('prepare');
        return undefined;
      },
    };
    const readPage = vi.fn(async () => {
      order.push('readPage');
      return { entries: [], maxVersion: 0 };
    });
    const service = new PullService({
      policy: policy(),
      operationLog: { readPage } as never,
      extras,
    });
    const result = await service.getUpdatesForScope({
      userId: 'ana',
      scopeId: 'story-1',
      lastOperationVersion: 0,
    });
    expect(order).toEqual(['prepare', 'readPage']);
    expect(result.extras).toBeUndefined();
    expect(result.updates).toEqual([]);
  });
});

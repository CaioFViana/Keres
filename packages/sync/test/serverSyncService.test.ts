import { describe, expect, it, vi } from 'vitest';
import { ServerSyncService } from '../server/ServerSyncService.js';
import { OperationLogService } from '../server/OperationLogService.js';
import type { ScopeDirectoryPort } from '../ports/RuntimePorts.js';
import type { SyncOperation } from '../protocol/SyncOperation.js';

const update = (over: Record<string, unknown> = {}): SyncOperation =>
  ({
    entity: 'Chapter',
    id: 'chapter-1',
    type: 'update',
    changes: { version: 1, title: 'Edited' },
    ...over,
  }) as SyncOperation;

const setup = () => {
  const appended: Array<Record<string, unknown>> = [];
  const operationLog = {
    appendApplied: vi.fn(async (entry: Record<string, unknown>) => {
      appended.push(entry);
      return {
        id: entry.id as string,
        operationVersion: 3,
        entityType: 'Chapter',
        entityId: 'chapter-1',
        entityVersion: 2,
      };
    }),
  };
  const service = new ServerSyncService({
    push: {
      processAndRecordUpdates: vi.fn(async () => ({
        lastOperationVersion: 9,
        applied: [],
        conflicts: [],
      })),
    },
    pull: {
      getUpdatesForScope: vi.fn(async () => ({
        updates: [],
        serverMaxOperationVersion: 9,
        role: 'writer' as const,
        extras: undefined,
      })),
    } as never,
    operationLog: new OperationLogService({
      handlers: new Map(),
      operationLog: operationLog as never,
      ids: { next: () => 'log-id' },
    }),
    scopes: {
      list: vi.fn(async () => []),
      listForUser: vi.fn(async () => [
        { scopeId: 'story-1', role: 'owner' as const, lastOperationVersion: 12 },
        { scopeId: 'story-2', role: 'reader' as const },
      ]),
    } satisfies ScopeDirectoryPort,
  });
  return { service, appended };
};

describe('ServerSyncService', () => {
  it('delegates batches, pages and appends to the wired services', async () => {
    const { service, appended } = setup();

    await expect(service.processBatch('ana', 'story-1', [update()])).resolves.toMatchObject({
      lastOperationVersion: 9,
    });
    await expect(
      service.pullPage({ userId: 'ana', scopeId: 'story-1', lastOperationVersion: 4 }),
    ).resolves.toMatchObject({ serverMaxOperationVersion: 9, role: 'writer' });

    const logged = await service.appendOperation({
      scopeId: 'story-1',
      userId: 'ana',
      update: update({ type: 'delete', changes: undefined }),
      entityId: 'chapter-1',
    });
    expect(logged).toEqual({ id: 'log-id', operationVersion: 3 });
    expect(appended[0]).toMatchObject({
      scopeId: 'story-1',
      userId: 'ana',
      operationType: 'delete',
      payload: { id: 'chapter-1' },
    });
  });

  it('maps the scope directory to preview entries, defaulting the counter to zero', async () => {
    const { service } = setup();
    await expect(service.listScopesForUser('ana')).resolves.toEqual([
      { scopeId: 'story-1', lastOperationVersion: 12, role: 'owner' },
      { scopeId: 'story-2', lastOperationVersion: 0, role: 'reader' },
    ]);
  });

  it('fails loudly when the host directory has no per-user listing', async () => {
    const { service } = setup();
    const broken = new ServerSyncService({
      push: {
        processAndRecordUpdates: vi.fn(async () => ({
          lastOperationVersion: 0,
          applied: [],
          conflicts: [],
        })),
      },
      pull: { getUpdatesForScope: vi.fn() } as never,
      operationLog: new OperationLogService({
        handlers: new Map(),
        operationLog: { appendApplied: vi.fn() } as never,
        ids: { next: () => 'x' },
      }),
      scopes: { list: vi.fn(async () => []) },
    });
    await expect(broken.listScopesForUser('ana')).rejects.toThrow(/listForUser/);
    void service;
  });
});

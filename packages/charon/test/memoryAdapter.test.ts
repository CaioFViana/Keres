import { describe, expect, it } from 'vitest';
import {
  MemoryClientDatabase,
  MemoryEntityStore,
  createMemoryServerOperationLog,
} from '../adapters/memory/index';
import { createConflictCoordinator } from '../client/ConflictCoordinator';
import { SyncPull } from '../client/Pull';
import { SyncPullApply } from '../client/PullApply';
import type { ClientEntityHandler } from '../ports/ClientEntityHandler';
import { SyncPush } from '../client/Push';
import type { ClientSyncContext } from '../client/ClientSyncContext';
import { StaleVersionError } from '../ports/EntityStore';
import type { PolicyPort } from '../ports/PolicyPort';
import type { SyncOperation } from '../protocol/SyncOperation';
import type { TransportPort } from '../ports/TransportPort';
import { createEntityMechanics } from '../server/EntityHandler';
import { OperationLogService } from '../server/OperationLogService';
import { PullService } from '../server/PullService';
import { PushService } from '../server/PushService';
import { readPushEnvelope } from '../server/PushEnvelope';
import { ServerSyncService } from '../server/ServerSyncService';
import type { ServerEntityHandlerPort } from '../server/ServerEntityHandler';
import { FakeEvents, FakeNotifier, fakeLogger } from './fakes';

/**
 * Toy host (Phase 6 exit): the generic client and server engines wired only with the in-memory
 * adapters, a one-entity handler and an in-process transport. No database, no codec, no HTTP —
 * the greenfield path of plan §4.3 in miniature.
 */

const SCOPE = 'scope-1';
const USER = 'user-1';

type TodoRow = { id: string; scopeId: string; title: string; version: number } & Record<
  string,
  unknown
>;

function createToyServer() {
  const operationLog = createMemoryServerOperationLog({ scopes: [SCOPE] });
  const store = new MemoryEntityStore<TodoRow>();
  const mechanics = createEntityMechanics(store);

  const todoHandler: ServerEntityHandlerPort = {
    entityName: 'Todo',
    belongsToScope: (row, scopeId) => row.scopeId === scopeId,
    findById: (id) => mechanics.findById(id) as Promise<Record<string, unknown> | undefined>,
    create: async (update, ctx) => {
      await store.insert({
        ...(update.data as TodoRow),
        id: update.id,
        scopeId: ctx.scopeId,
        version: 1,
      });
    },
    update: async (update) => {
      await mechanics.applyGuardedWrite({
        id: update.id,
        expectedVersion: update.changes.version,
        changes: update.changes,
      });
    },
    delete: async (update) => {
      await mechanics.applyTombstone({
        id: update.id,
        expectedVersion: update.version ?? 1,
        at: update.operationTime ?? new Date().toISOString(),
      });
    },
    sanitizePayloadForLog: (update) =>
      update.type === 'update' ? { ...update.changes } : { ...(update.data ?? {}) },
    isDeletedRow: (row) => mechanics.isDeletedRow(row),
  };

  let opCounter = 0;
  const logService = new OperationLogService({
    handlers: new Map([['Todo', todoHandler]]),
    operationLog,
    ids: { next: () => `srv-op-${++opCounter}` },
  });

  const policy: PolicyPort = {
    resolveScope: async () => ({ ownerUserId: USER }),
    readRole: async () => 'owner',
  };

  const server = new ServerSyncService({
    push: new PushService({
      policy,
      operationLog,
      transactions: { run: (fn) => fn(undefined as never) },
      handlers: new Map([['Todo', todoHandler]]),
      appendOperationLog: (args, uow) => logService.append(args, uow),
      readEnvelope: (raw) =>
        readPushEnvelope<SyncOperation>(raw, {
          parse: (value) => {
            const op = value as SyncOperation;
            const ok =
              typeof op?.entity === 'string' &&
              typeof op?.id === 'string' &&
              (op.type === 'create' || op.type === 'update' || op.type === 'delete');
            return ok
              ? { success: true, update: op }
              : { success: false, error: 'malformed operation' };
          },
        }),
      classifyError: (error) =>
        error instanceof StaleVersionError
          ? {
              kind: 'conflict',
              reason: 'version_conflict',
              message: error.message,
              clientVersion: error.expectedVersion,
              serverVersion: error.actualVersion,
            }
          : undefined,
    }),
    pull: new PullService({ policy, operationLog }),
    operationLog: logService,
    scopes: { list: async () => [{ scopeId: SCOPE }] },
  });

  const transport: TransportPort = {
    push: async (request) => {
      const result = await server.processBatch(USER, SCOPE, request.operations);
      return {
        processed: request.operations.length,
        maxOperationVersion: result.lastOperationVersion,
        applied: result.applied,
        conflicts: result.conflicts,
      };
    },
    pull: async (request) => {
      const page = await server.pullPage({
        userId: USER,
        scopeId: SCOPE,
        lastOperationVersion: request.cursor,
      });
      return {
        operations: page.updates,
        maxOperationVersion: page.serverMaxOperationVersion,
        nextCursor: page.serverMaxOperationVersion,
        hasMore: page.updates.length > 0,
      };
    },
  };

  return { server, store, operationLog, transport };
}

function createToyClient(transport: TransportPort) {
  const database = new MemoryClientDatabase({ entities: ['Todo'] });
  database.seedScope({ id: SCOPE, userId: USER });
  const events = new FakeEvents();
  const context: ClientSyncContext = {
    scopeId: () => SCOPE,
    database: () => database,
    databaseHandle: () => database,
    transport: () => transport,
    conflictService: () =>
      createConflictCoordinator({
        store: database,
        database: () => database,
        events,
        logger: fakeLogger,
        newId: () => `conflict-${Math.random()}`,
      }),
    notifier: () => new FakeNotifier(),
    events,
    abortSignal: () => new AbortController().signal,
    logger: fakeLogger,
  };

  const todoHandler: ClientEntityHandler = {
    entityName: 'Todo',
    setDb: () => {},
    applyCreate: async (update, scopeId) => {
      database.seedEntity('Todo', { ...update.data, scopeId: scopeId });
    },
    applyUpdate: async (update) => {
      await database.writeEntityFields('Todo', update.id, { ...update.changes });
    },
    applyDelete: async (update) => {
      await database.writeEntityFields('Todo', update.id, { isDeleted: true });
    },
    getById: (id) => database.readEntity('Todo', id),
  };

  return { database, context, todoHandler };
}

describe('toy host over the memory adapters', () => {
  it('pushes a create and an update, then pulls them on a second client', async () => {
    const { store, transport } = createToyServer();
    const alice = createToyClient(transport);
    const bob = createToyClient(transport);

    alice.database.seedEntity('Todo', {
      id: 'todo-1',
      scopeId: SCOPE,
      title: 'Write tests',
      version: 1,
    });
    await alice.database.appendLocalOperation({
      scopeId: SCOPE,
      operationType: 'create',
      entityType: 'Todo',
      entityId: 'todo-1',
      payload: { id: 'todo-1', scopeId: SCOPE, title: 'Write tests', version: 1 },
    });

    const push = new SyncPush(alice.context, {});
    await push.pushPendingOperations();

    const journalRow = alice.database.journal[0];
    expect(journalRow?.isSynced).toBe(true);
    expect(journalRow?.serverOperationVersion).toBe(1);
    expect(await store.get('todo-1')).toMatchObject({ title: 'Write tests', version: 1 });

    await alice.database.appendLocalOperation({
      scopeId: SCOPE,
      operationType: 'update',
      entityType: 'Todo',
      entityId: 'todo-1',
      // The journal payload carries the row version after the edit; the engine derives the
      // base (2 - 1) for the OCC check.
      payload: { title: 'Write better tests', version: 2 },
    });
    await push.pushPendingOperations();
    expect(await store.get('todo-1')).toMatchObject({ title: 'Write better tests', version: 2 });

    const pull = new SyncPull({
      context: bob.context,
      rebasePendingOperations: async () => {},
    });
    const fetched = await pull.fetchRemoteUpdates({
      lastSyncedLog: 0,
      extrasCursor: 0,
    });

    let highestApplied = 0;
    const apply = new SyncPullApply({
      pull,
      database: () => bob.database,
      getUnsyncedOperationsForEntity: (entityType, entityId) =>
        bob.database.readPendingForEntity(SCOPE, entityType, entityId),
      entityHandlers: new Map([['Todo', bob.todoHandler]]),
      notifier: new FakeNotifier(),
      logger: fakeLogger,
    });
    await apply.applyBatch({
      db: bob.database,
      scopeId: SCOPE,
      remoteUpdates: fetched.updates,
      markApplied: (update) => {
        highestApplied = Math.max(highestApplied, update.operationVersion ?? 0);
      },
    });
    await bob.database.writeScopeSyncState(SCOPE, { lastServerSyncedLog: highestApplied });

    expect(bob.database.journal).toHaveLength(2);
    expect(bob.database.journal.map((row) => row.operationType)).toEqual(['create', 'update']);
    expect((await bob.database.scope(SCOPE))?.lastServerSyncedLog).toBe(2);
  });
});

describe('memory server operation log visibility', () => {
  const entry = (over: Record<string, unknown> = {}) => ({
    id: 'op-1',
    scopeId: SCOPE,
    userId: 'user-1',
    operationType: 'create' as const,
    entityType: 'Chapter',
    entityId: 'chapter-1',
    payload: { title: 'One' },
    ...over,
  });

  it('applies every visibility rule, and still honours the legacy single pair', async () => {
    const log = createMemoryServerOperationLog({ scopes: [SCOPE] });
    await log.appendApplied(entry());
    await log.appendApplied(
      entry({ id: 'op-2', userId: 'user-2', entityType: 'Favorite', entityId: 'fav-1' }),
    );
    await log.appendApplied(entry({ id: 'op-3', entityType: 'Favorite', entityId: 'fav-2' }));
    await log.appendApplied(
      entry({ id: 'op-4', userId: 'user-2', entityType: 'Note', entityId: 'note-1' }),
    );
    await log.appendApplied(entry({ id: 'op-5', entityType: 'Note', entityId: 'note-2' }));

    const ruled = await log.readPage({
      scopeId: SCOPE,
      afterVersion: 0,
      limit: 10,
      visibility: {
        rules: [
          { entityType: 'Favorite', onlyUserId: 'user-1' },
          { entityType: 'Note', onlyUserId: 'user-1' },
        ],
      },
    });
    expect(ruled.entries.map((row) => row.id)).toEqual(['op-1', 'op-3', 'op-5']);
    expect(ruled.maxVersion).toBe(5);

    const legacy = await log.readPage({
      scopeId: SCOPE,
      afterVersion: 0,
      limit: 10,
      visibility: { entityType: 'Favorite', onlyUserId: 'user-1' },
    });
    expect(legacy.entries.map((row) => row.id)).toEqual(['op-1', 'op-3', 'op-4', 'op-5']);
  });
});

/**
 * A todo list with two devices syncing through `@keres/charon` — no database, no HTTP, no codec.
 *
 * Everything below is host code: a one-entity server handler, the composition of the shipped
 * engines over the in-memory adapters, and an in-process transport. A real host swaps the
 * memory adapters for a Drizzle adapter and the transport for HTTP; nothing else changes.
 *
 * Run it: `bun run example.ts` (from this directory, after installing `@keres/charon`).
 */
import {
  MemoryClientDatabase,
  MemoryEntityStore,
  createMemoryServerOperationLog,
} from '@keres/charon/adapters/memory';
import {
  SyncPull,
  SyncPullApply,
  SyncPush,
  createConflictCoordinator,
  type ClientEntityHandler,
  type ClientSyncContext,
  type TransportPort,
} from '@keres/charon/client';
import {
  OperationLogService,
  PullService,
  PushService,
  ServerSyncService,
  createEntityMechanics,
  readPushEnvelope,
  type ServerEntityHandlerPort,
} from '@keres/charon/server';
import { StaleVersionError, type SyncOperation } from '@keres/charon';

const SCOPE = 'todos';
const USER = 'user-1';

// --- The host's entity handler: one todo table behind the generic mechanics. ---
const todoStore = new MemoryEntityStore();
const mechanics = createEntityMechanics(todoStore);
const todoHandler: ServerEntityHandlerPort = {
  entityName: 'Todo',
  findById: (id) => mechanics.findById(id),
  create: async (update, ctx) => {
    await todoStore.insert({
      ...update.data,
      id: update.id,
      storyId: ctx.scopeId,
      version: 1,
      isDeleted: false,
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

// --- The server: shipped services over the in-memory operation log. ---
const operationLog = createMemoryServerOperationLog({ scopes: [SCOPE] });
let opCounter = 0;
const logService = new OperationLogService({
  handlers: new Map([['Todo', todoHandler]]),
  operationLog,
  ids: { next: () => `srv-${++opCounter}` },
});
const policy = {
  resolveScope: async () => ({ ownerUserId: USER }),
  readRole: async () => 'owner' as const,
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

/** The network: an in-process transport calling the server directly. */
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

// --- A device: the client engines over a memory database. ---
const silent = { debug: () => {}, warn: () => {}, error: () => {} };

function createDevice(name: string) {
  const database = new MemoryClientDatabase({ entities: ['Todo'] });
  database.seedScope({ id: SCOPE, userId: USER });
  const handler: ClientEntityHandler = {
    entityName: 'Todo',
    setDb: () => {},
    applyCreate: async (update, scopeId) => {
      database.seedEntity('Todo', { ...update.data, id: update.id, storyId: scopeId });
    },
    applyUpdate: async (update) => {
      await database.writeEntityFields('Todo', update.id, { ...update.changes });
    },
    applyDelete: async (update) => {
      await database.writeEntityFields('Todo', update.id, { isDeleted: true });
    },
    getById: (id) => database.readEntity('Todo', id),
  };
  const context: ClientSyncContext = {
    scopeId: () => SCOPE,
    database: () => database,
    databaseHandle: () => database,
    transport: () => transport,
    conflictService: () =>
      createConflictCoordinator({
        store: database,
        database: () => database,
        events: { emit: () => {} },
        logger: silent,
        newId: () => `${name}-conflict`,
      }),
    notifier: () => ({}),
    events: { emit: () => {} },
    abortSignal: () => new AbortController().signal,
    logger: silent,
  };
  const push = new SyncPush(context, {});
  const pull = new SyncPull({ context, rebasePendingOperations: async () => {} });
  const apply = new SyncPullApply({
    pull,
    database: () => database,
    getUnsyncedOperationsForEntity: (entityType, entityId) =>
      database.readPendingForEntity(SCOPE, entityType, entityId),
    entityHandlers: new Map([['Todo', handler]]),
    notifier: {},
    logger: silent,
  });

  return {
    database,
    async addTodo(id: string, title: string) {
      const row = { id, storyId: SCOPE, title, done: false, version: 1, isDeleted: false };
      database.seedEntity('Todo', row);
      await database.appendLocalOperation({
        scopeId: SCOPE,
        operationType: 'create',
        entityType: 'Todo',
        entityId: id,
        payload: row,
      });
    },
    async renameTodo(id: string, title: string) {
      const row = database.entity('Todo', id)!;
      const version = Number(row.version) + 1;
      await database.writeEntityFields('Todo', id, { title, version });
      await database.appendLocalOperation({
        scopeId: SCOPE,
        operationType: 'update',
        entityType: 'Todo',
        entityId: id,
        payload: { title, version },
      });
    },
    async sync() {
      await push.pushPendingOperations();
      const scope = await database.story(SCOPE);
      const fetched = await pull.fetchRemoteUpdates({
        lastSyncedLog: scope?.lastServerSyncedLog ?? 0,
        lastPublicFavoriteLog: 0,
        favoriteBehavior: 'individual',
      });
      let highest = scope?.lastServerSyncedLog ?? 0;
      await apply.applyBatch({
        db: database,
        scopeId: SCOPE,
        remoteUpdates: fetched.updates,
        markApplied: (update) => {
          highest = Math.max(highest, update.operationVersion ?? 0);
        },
      });
      await database.writeStorySyncState(SCOPE, { lastServerSyncedLog: highest });
    },
    todos() {
      return [...(database.entities.get('Todo')?.values() ?? [])]
        .filter((row) => row.isDeleted !== true)
        .sort((a, b) => String(a.id).localeCompare(String(b.id)))
        .map((row) => `${row.id}: ${row.title} (v${row.version})`);
    },
  };
}

// --- The story: two devices, made offline, meeting in the middle. ---
const alice = createDevice('alice');
const bob = createDevice('bob');

await alice.addTodo('todo-1', 'Buy milk');
await bob.addTodo('todo-2', 'Write the release notes');
await alice.sync();
await bob.sync();
await alice.sync(); // pick up bob's todo

await bob.renameTodo('todo-1', 'Buy oat milk');
await bob.sync();
await alice.sync();

console.log('alice:', alice.todos().join(' | '));
console.log('bob:  ', bob.todos().join(' | '));
console.log('match:', JSON.stringify(alice.todos()) === JSON.stringify(bob.todos()) ? 'yes' : 'NO');

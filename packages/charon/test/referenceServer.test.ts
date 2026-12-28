import { describe, expect, it } from 'vitest';
import {
  MemoryClientDatabase,
  MemoryEntityStore,
  MemoryServerOperationLog,
} from '../adapters/memory/index';
import { PushConflictError } from '../server/PushService';
import type { ServerEntityHandlerPort } from '../server/ServerEntityHandler';
import { ConvergenceHarness, ReferenceDevice } from '../testing/devices';
import {
  ReferenceDuplicateError,
  ReferenceSyncServer,
  createGenericServerEntityHandler,
  type ReferenceServerOptions,
} from '../testing/referenceServer';

/**
 * The reference harness against itself: seeding/placing/history reads, malformed envelopes,
 * and the host-hook refusal paths the generic server classifies into conflicts. The app
 * harnesses exercise the happy paths generically; these pin the harness's own branches.
 */

const USER = 'user-1';
const SCOPE = 'scope-1';

function makeServer(options: Partial<ReferenceServerOptions> = {}) {
  const stores = new Map<string, MemoryEntityStore>();
  const operationLog = new MemoryServerOperationLog({ scopes: [SCOPE] });
  const server = new ReferenceSyncServer({
    entities: ['Todo', 'Note'],
    operationLog,
    entityStoreFor: (name) => {
      let store = stores.get(name);
      if (!store) {
        store = new MemoryEntityStore();
        stores.set(name, store);
      }
      return store;
    },
    ...options,
  });
  return { server, stores, operationLog };
}

const createOp = (id: string, data: Record<string, unknown>) => ({
  entity: 'Todo',
  id,
  type: 'create',
  version: 1,
  data,
});

describe('generic handler scope check', () => {
  it('accepts the canonical scopeId stamp beside a blank host scope column, and scope identity', () => {
    const handler = createGenericServerEntityHandler('Todo', new MemoryEntityStore(), {
      scopeColumnName: 'storyId',
    });
    // A row the generic create wrote: the host column stayed blank-filled, the canonical
    // `scopeId` stamp carries the scope.
    expect(handler.belongsToScope({ id: 't1', storyId: null, scopeId: SCOPE }, SCOPE)).toBe(true);
    expect(handler.belongsToScope({ id: 't1', storyId: SCOPE }, SCOPE)).toBe(true);
    expect(handler.belongsToScope({ id: SCOPE }, SCOPE)).toBe(true);
    expect(handler.belongsToScope({ id: 't1', storyId: 'other', scopeId: 'other' }, SCOPE)).toBe(
      false,
    );
  });
});

describe('reference server reads', () => {
  it('seeds with blank columns, places without history, and reports rows and journal', async () => {
    const { server } = makeServer({ blankColumns: { Todo: ['note'] } });

    await server.seed('Todo', 't1', { title: 'A' });
    expect(await server.row('Todo', 't1')).toMatchObject({ title: 'A', note: null, version: 1 });

    await server.place('Todo', 't2', { title: 'B' });
    expect(await server.row('Todo', 't2')).toMatchObject({ title: 'B', note: null });

    const rows = await server.rows('Todo');
    expect(rows.map((row) => row.id)).toEqual(['t1', 't2']);

    const byKey = await server.rowsMap();
    expect(byKey.get('Todo:t1')).toMatchObject({ title: 'A' });
    expect(byKey.get('Todo:t2')).toMatchObject({ title: 'B' });

    const history = await server.history();
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({
      entityType: 'Todo',
      entityId: 't1',
      operationType: 'create',
    });
    expect(await server.lastOperationVersion).toBe(1);
  });

  it('rejects malformed operations one conflict at a time', async () => {
    const { server } = makeServer();

    const result = await server.push(USER, SCOPE, [
      42,
      {},
      { entity: 'Todo', id: 'x', type: 'rename' },
      { entity: 'Todo', id: 'x', type: 'update', changes: {} },
      { entity: 'Todo', id: 'x', type: 'create' },
    ]);

    expect(result.applied).toHaveLength(0);
    expect(result.conflicts).toHaveLength(5);
  });
});

describe('reference server hook refusals', () => {
  it('records a beforeApply refusal as a conflict', async () => {
    const { server } = makeServer({
      hooks: {
        beforeApply: async () => ({ reason: 'unauthorized', message: 'blocked by hook' }),
      },
    });

    const result = await server.push(USER, SCOPE, [createOp('t1', { title: 'A' })]);

    expect(result.applied).toHaveLength(0);
    expect(result.conflicts[0]).toMatchObject({
      reason: 'unauthorized',
      message: 'blocked by hook',
    });
  });

  it('carries the readable server row on a hook refusal of an update', async () => {
    const { server } = makeServer({
      hooks: {
        beforeApply: async () => ({ reason: 'validation', message: 'endpoint hidden' }),
      },
    });
    await server.seed('Todo', 't1', { title: 'A' });

    const result = await server.push(USER, SCOPE, [
      {
        type: 'update',
        entity: 'Todo',
        id: 't1',
        version: 1,
        changes: { title: 'B', version: 1 },
        clientOperationId: 'op-1',
      },
    ]);

    expect(result.applied).toHaveLength(0);
    expect(result.conflicts[0]).toMatchObject({
      reason: 'validation',
      serverVersion: 1,
      serverEntity: expect.objectContaining({ title: 'A' }),
    });
  });

  it('classifies an assertOperationAllowed refusal from a handler override', async () => {
    const store = new MemoryEntityStore();
    const generic = createGenericServerEntityHandler('Todo', store);
    const handler: ServerEntityHandlerPort = {
      ...generic,
      assertOperationAllowed: () => {
        throw new PushConflictError('unauthorized', 'policy says no');
      },
    };
    const { server } = makeServer({
      handlers: new Map([['Todo', handler]]),
      entityStoreFor: () => store,
    });

    const result = await server.push(USER, SCOPE, [createOp('t1', { title: 'A' })]);

    expect(result.applied).toHaveLength(0);
    expect(result.conflicts[0]).toMatchObject({
      reason: 'unauthorized',
      message: 'policy says no',
    });
  });

  it('surfaces a refuseTwin duplicate carrying the existing row', async () => {
    let server!: ReferenceSyncServer;
    const made = makeServer({
      naturalKeys: { Todo: ['title'] },
      hooks: {
        refuseTwin: async ({ candidate }) => {
          const existing = (await server.rows('Todo')).find(
            (row) => row.title === candidate.title && row.id !== candidate.id && !row.isDeleted,
          );
          if (existing) {
            throw new ReferenceDuplicateError(
              `title already held by ${String(existing.id)}`,
              existing,
            );
          }
        },
      },
    });
    server = made.server;

    await server.push(USER, SCOPE, [
      createOp('t1', { title: 'A' }),
      createOp('t2', { title: 'B' }),
    ]);
    const result = await server.push(USER, SCOPE, [
      { entity: 'Todo', id: 't2', type: 'update', changes: { version: 1, title: 'A' } },
    ]);

    expect(result.applied).toHaveLength(0);
    expect(result.conflicts[0]).toMatchObject({ reason: 'duplicate' });
    expect(result.conflicts[0]?.message).toContain('t1');
  });

  it('holds a restore to assertCreateRoom', async () => {
    const { server } = makeServer({
      hooks: {
        assertCreateRoom: async ({ update }) => {
          if (update.type === 'update') {
            throw new PushConflictError('unauthorized', 'plan full');
          }
        },
      },
    });

    await server.push(USER, SCOPE, [createOp('t1', { title: 'A' })]);
    const deleted = await server.push(USER, SCOPE, [
      { entity: 'Todo', id: 't1', type: 'delete', version: 1 },
    ]);
    expect(deleted.applied).toHaveLength(1);

    const restored = await server.push(USER, SCOPE, [
      { entity: 'Todo', id: 't1', type: 'update', changes: { version: 2, isDeleted: false } },
    ]);
    expect(restored.applied).toHaveLength(0);
    expect(restored.conflicts[0]).toMatchObject({ message: 'plan full' });
  });

  it('records an unexpected handler failure as a conflict (classify fallthrough)', async () => {
    const store = new MemoryEntityStore();
    const generic = createGenericServerEntityHandler('Todo', store);
    const handler: ServerEntityHandlerPort = {
      ...generic,
      create: async () => {
        throw new Error('boom');
      },
    };
    const { server } = makeServer({
      handlers: new Map([['Todo', handler]]),
      entityStoreFor: () => store,
    });

    const result = await server.push(USER, SCOPE, [createOp('t1', { title: 'A' })]);

    expect(result.applied).toHaveLength(0);
    expect(result.conflicts).toHaveLength(1);
  });

  it('acknowledges a raced idempotent resend instead of conflicting it', async () => {
    const store = new MemoryEntityStore();
    const operationLog = new MemoryServerOperationLog({ scopes: [SCOPE] });
    const generic = createGenericServerEntityHandler('Todo', store);
    const handler: ServerEntityHandlerPort = {
      ...generic,
      create: async (update) => {
        // The twin tab's entry lands while this apply runs, then the write fails.
        await operationLog.appendApplied({
          id: 'raced-1',
          scopeId: SCOPE,
          userId: USER,
          operationType: 'create',
          entityType: 'Todo',
          entityId: update.id,
          payload: { id: update.id, title: 'A' },
          entityVersion: 1,
          clientOperationId: update.clientOperationId,
          operationTime: new Date().toISOString(),
        });
        throw new Error('boom');
      },
    };
    const server = new ReferenceSyncServer({
      entities: ['Todo'],
      operationLog,
      entityStoreFor: () => store,
      handlers: new Map([['Todo', handler]]),
    });

    const result = await server.push(USER, SCOPE, [
      { ...createOp('t9', { title: 'A' }), clientOperationId: 'op-9' },
    ]);

    expect(result.conflicts).toHaveLength(0);
    expect(result.applied[0]).toMatchObject({ clientOperationId: 'op-9', entityId: 't9' });
  });
});

describe('convergence harness self-checks', () => {
  it('names divergent ids, versions, tombstones, and fields', async () => {
    const { server } = makeServer({ entities: ['Todo'] });
    const harness = new ConvergenceHarness({ server });
    const alice = harness.addDevice('alice');

    await alice.createLocal('Todo', 't1', { label: 'x' });
    await expect(harness.assertConverged()).rejects.toThrow(/diverge/);

    await harness.syncAll();
    await alice.updateLocal('Todo', 't1', { label: 'y' });
    await expect(harness.assertConverged()).rejects.toThrow(/version/);

    await harness.syncAll();
    await alice.database.seedEntity('Todo', {
      ...(alice.row('Todo', 't1') as object),
      label: 'local-only',
    });
    await expect(harness.assertConverged()).rejects.toThrow(/label/);

    await alice.database.seedEntity('Todo', {
      ...(alice.row('Todo', 't1') as object),
      isDeleted: true,
    });
    await expect(harness.assertConverged()).rejects.toThrow(/tombstone/);
  });

  it('applies a pulled entity the device never declared', async () => {
    const { server } = makeServer();
    await server.push(USER, SCOPE, [
      { entity: 'Note', id: 'n1', type: 'create', version: 1, data: { text: 'hi' } },
    ]);

    const database = new MemoryClientDatabase({ entities: ['Todo', 'Note'] });
    database.seedScope({ id: SCOPE, userId: USER });
    const device = new ReferenceDevice({
      name: 'alice',
      userId: USER,
      scopeId: SCOPE,
      database,
      transport: server.transportFor(USER, SCOPE),
      entities: ['Todo'],
    });

    await device.sync();
    expect(device.row('Note', 'n1')).toMatchObject({ text: 'hi' });
  });
});

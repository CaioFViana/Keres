import type { ClientDatabasePort } from '../ports/ClientDatabasePort';
import type { ConflictStorePort } from '../ports/ConflictStorePort';
import { StaleVersionError, type EntityStore } from '../ports/EntityStore';
import type { Row, ScopeId } from '../registry/EntityDefinition';
import {
  ScopeNotFoundError,
  type ServerLogEntry,
  type ServerOperationLogPort,
} from '../ports/ServerOperationLogPort';

/**
 * Shared conformance checks for sync adapters (plan §14.2): every adapter — in-memory, SQLite,
 * Postgres, MySQL — must pass the same scenarios against the same ports. The checks are
 * framework-free (they throw on the first mismatch, like `assertWireCodecContract`), so each
 * adapter package runs them inside its own test harness over its own real database.
 */

function fail(scenario: string, detail: string): never {
  throw new Error(`conformance/${scenario}: ${detail}`);
}

function assert(condition: boolean, scenario: string, detail: string): void {
  if (!condition) fail(scenario, detail);
}

function assertEqual(actual: unknown, expected: unknown, scenario: string, label: string): void {
  if (!Object.is(actual, expected)) {
    fail(scenario, `${label}: expected ${String(expected)}, received ${String(actual)}`);
  }
}

async function assertRejects(
  run: () => Promise<unknown>,
  scenario: string,
  label: string,
  check: (error: unknown) => boolean,
): Promise<void> {
  try {
    await run();
  } catch (error) {
    if (check(error)) return;
    fail(scenario, `${label}: rejected with the wrong error (${String(error)})`);
  }
  fail(scenario, `${label}: expected a rejection, but it resolved`);
}

const isScopeNotFound = (error: unknown): boolean => error instanceof ScopeNotFoundError;
const isStaleVersion = (error: unknown): boolean => error instanceof StaleVersionError;

/** One prepared adapter instance plus the factories its checks need. */
export interface OperationLogConformanceSubject {
  readonly log: ServerOperationLogPort;
  /** A scope that exists (registered row, seeded scope). */
  readonly scopeId: ScopeId;
  /** Builds a complete log entry with a fresh id; `over` wins field by field. */
  entry(over?: Partial<ServerLogEntry>): ServerLogEntry;
  cleanup?(): Promise<void>;
}

/** Runs every `ServerOperationLogPort` scenario against a fresh subject per scenario. */
export async function checkServerOperationLogConformance(
  make: () => Promise<OperationLogConformanceSubject>,
): Promise<void> {
  const run = async (
    scenario: string,
    body: (subject: OperationLogConformanceSubject) => Promise<void>,
  ) => {
    const subject = await make();
    try {
      await body(subject);
    } catch (error) {
      if (error instanceof Error && error.message.startsWith('conformance/')) throw error;
      fail(scenario, error instanceof Error ? error.message : String(error));
    } finally {
      await subject.cleanup?.();
    }
  };

  await run('append assigns per-scope versions', async ({ log, scopeId, entry }) => {
    const s = 'append assigns per-scope versions';
    const first = await log.appendApplied(entry({ clientOperationId: 'client-op-1' }));
    const second = await log.appendApplied(entry());
    const third = await log.appendApplied(entry());
    assertEqual(first.operationVersion, 1, s, 'first version');
    assertEqual(second.operationVersion, 2, s, 'second version');
    assertEqual(third.operationVersion, 3, s, 'third version');
    assertEqual(await log.maxVersion(scopeId), 3, s, 'maxVersion');
  });

  await run('append rejects an unknown scope', async ({ log, entry }) => {
    const s = 'append rejects an unknown scope';
    await assertRejects(
      () => log.appendApplied(entry({ scopeId: 'missing-scope' })),
      s,
      'appendApplied',
      isScopeNotFound,
    );
  });

  await run('findIdempotent finds by client operation id', async ({ log, scopeId, entry }) => {
    const s = 'findIdempotent finds by client operation id';
    const applied = await log.appendApplied(entry({ clientOperationId: 'client-op-9' }));
    const found = await log.findIdempotent(scopeId, 'client-op-9');
    assertEqual(found?.id, applied.id, s, 'idempotent id');
    assertEqual(found?.operationVersion, applied.operationVersion, s, 'idempotent version');
    assertEqual(await log.findIdempotent(scopeId, 'never-seen'), undefined, s, 'unknown key');
  });

  await run(
    'readPage orders, pages and reports the scope maximum',
    async ({ log, scopeId, entry }) => {
      const s = 'readPage orders, pages and reports the scope maximum';
      await log.appendApplied(entry({ entityType: 'Todo', entityId: 'todo-1' }));
      await log.appendApplied(entry({ entityType: 'Note', entityId: 'note-1' }));
      await log.appendApplied(entry({ entityType: 'Todo', entityId: 'todo-2' }));

      const page = await log.readPage({ scopeId, afterVersion: 0, limit: 2 });
      assertEqual(page.entries.map((e) => e.operationVersion).join(','), '1,2', s, 'first page');
      assertEqual(page.maxVersion, 3, s, 'page maximum ignores the limit');

      const rest = await log.readPage({ scopeId, afterVersion: 2, limit: 10 });
      assertEqual(rest.entries.map((e) => e.operationVersion).join(','), '3', s, 'afterVersion');

      const todos = await log.readPage({ scopeId, afterVersion: 0, limit: 10, entityType: 'Todo' });
      assertEqual(todos.entries.length, 2, s, 'entityType filter count');
      assertEqual(todos.maxVersion, 3, s, 'maximum ignores the entityType filter');
    },
  );

  await run('readPage applies per-entity visibility', async ({ log, scopeId, entry }) => {
    const s = 'readPage applies per-entity visibility';
    await log.appendApplied(entry({ entityType: 'Task', userId: 'owner-1' }));
    await log.appendApplied(entry({ entityType: 'Task', userId: 'other-2' }));
    await log.appendApplied(entry({ entityType: 'Milestone', userId: 'other-2' }));

    const page = await log.readPage({
      scopeId,
      afterVersion: 0,
      limit: 10,
      visibility: { entityType: 'Task', onlyUserId: 'owner-1' },
    });
    const visible = page.entries.map((e) => `${e.entityType}:${e.userId}`).join(',');
    assertEqual(visible, 'Task:owner-1,Milestone:other-2', s, 'visible rows');
  });

  await run('entity history reads', async ({ log, scopeId, entry }) => {
    const s = 'entity history reads';
    await log.appendApplied(
      entry({ operationType: 'create', entityType: 'Todo', entityId: 'todo-1' }),
    );
    await log.appendApplied(
      entry({ operationType: 'update', entityType: 'Todo', entityId: 'todo-1' }),
    );
    await log.appendApplied(
      entry({ operationType: 'update', entityType: 'Todo', entityId: 'todo-2' }),
    );

    const history = await log.listForEntity(scopeId, 'Todo', 'todo-1');
    assertEqual(history.map((r) => r.operationType).join(','), 'create,update', s, 'history order');
    assertEqual(await log.maxVersionForEntity(scopeId, 'Todo', 'todo-1'), 2, s, 'entity maximum');
    assertEqual(await log.maxVersionForEntity(scopeId, 'Todo', 'todo-9'), 0, s, 'unknown entity');

    const first = await log.findFirstOperation(scopeId, 'Todo', 'todo-1', 'create');
    assertEqual(first?.operationVersion, 1, s, 'first operation');
    assertEqual(
      await log.findFirstOperation(scopeId, 'Todo', 'todo-1', 'delete'),
      undefined,
      s,
      'missing operation type',
    );
  });

  await run('listForCompaction and squash', async ({ log, scopeId, entry }) => {
    const s = 'listForCompaction and squash';
    const first = await log.appendApplied(
      entry({ operationType: 'update', entityType: 'Todo', entityId: 'todo-1', payload: { v: 1 } }),
    );
    const second = await log.appendApplied(
      entry({ operationType: 'update', entityType: 'Todo', entityId: 'todo-1', payload: { v: 2 } }),
    );
    const third = await log.appendApplied(
      entry({ operationType: 'update', entityType: 'Todo', entityId: 'todo-1', payload: { v: 3 } }),
    );

    const metadata = await log.listForCompaction(scopeId);
    assertEqual(metadata.map((m) => m.operationVersion).join(','), '1,2,3', s, 'metadata order');
    assert(
      metadata.every((m) => m.entityType === 'Todo'),
      s,
      'metadata entity',
    );

    const { removed } = await log.squash({
      scopeId,
      runs: [
        {
          keepId: third.id,
          operationVersion: third.operationVersion,
          deleteIds: [first.id, second.id],
          mergedPayload: { v: 3, merged: true },
        },
      ],
    });
    assertEqual(removed, 2, s, 'removed count');

    const page = await log.readPage({ scopeId, afterVersion: 0, limit: 10 });
    assertEqual(page.entries.length, 1, s, 'survivor count');
    assertEqual(page.entries[0]?.id, third.id, s, 'kept row');
    assertEqual(page.entries[0]?.payload.merged, true, s, 'merged payload');
    assertEqual(page.maxVersion, 3, s, 'maximum survives squash');
    assertEqual(await log.maxVersion(scopeId), 3, s, 'scope maximum survives squash');
  });
}

/** One prepared entity store plus its row factory. */
export interface EntityStoreConformanceSubject {
  readonly store: EntityStore;
  readonly scopeId: ScopeId;
  /** Builds a complete row (every NOT NULL column of the test schema) for `id`. */
  row(over: Partial<Row> & { id: string }): Row;
  cleanup?(): Promise<void>;
}

/** Runs every `EntityStore` scenario against a fresh subject per scenario. */
export async function checkEntityStoreConformance(
  make: () => Promise<EntityStoreConformanceSubject>,
): Promise<void> {
  const run = async (
    scenario: string,
    body: (subject: EntityStoreConformanceSubject) => Promise<void>,
  ) => {
    const subject = await make();
    try {
      await body(subject);
    } catch (error) {
      if (error instanceof Error && error.message.startsWith('conformance/')) throw error;
      fail(scenario, error instanceof Error ? error.message : String(error));
    } finally {
      await subject.cleanup?.();
    }
  };

  await run('insert, get and duplicate rejection', async ({ store, row, scopeId }) => {
    const s = 'insert, get and duplicate rejection';
    await store.insert(row({ id: 'row-1', scopeId: scopeId, name: 'Ada' }));
    const stored = await store.get('row-1');
    assertEqual(String(stored?.name), 'Ada', s, 'stored name');
    await assertRejects(
      () => store.insert(row({ id: 'row-1', scopeId: scopeId, name: 'Ada' })),
      s,
      'duplicate insert',
      (error) => error instanceof Error,
    );
    assertEqual(await store.get('missing'), undefined, s, 'missing read');
  });

  await run('OCC update', async ({ store, row, scopeId }) => {
    const s = 'OCC update';
    await store.insert(row({ id: 'row-1', scopeId: scopeId, version: 1 }));

    await assertRejects(
      () => store.update('row-1', 9, { name: 'Nope' }),
      s,
      'stale base',
      isStaleVersion,
    );

    const updated = await store.update('row-1', 1, { name: 'Grace' });
    assertEqual(updated.version, 2, s, 'bumped version');
    const stored = await store.get('row-1');
    assertEqual(String(stored?.name), 'Grace', s, 'updated name');
    assertEqual(Number(stored?.version), 2, s, 'stored version');

    // The adapters' shared contract: a missing row reports the would-be version.
    const missing = await store.update('row-9', 4, { name: 'Ghost' });
    assertEqual(missing.version, 5, s, 'missing row version');
  });

  await run('softDelete tombstones idempotently', async ({ store, row, scopeId }) => {
    const s = 'softDelete tombstones idempotently';
    await store.insert(row({ id: 'row-1', scopeId: scopeId, version: 3 }));

    await assertRejects(
      () => store.softDelete('row-1', 1, '2026-12-11T10:00:00.000Z'),
      s,
      'stale delete',
      isStaleVersion,
    );

    await store.softDelete('row-1', 3, '2026-12-11T10:00:00.000Z');
    const tombstone = await store.get('row-1');
    assertEqual(tombstone?.isDeleted, true, s, 'tombstone flag');
    assertEqual(Number(tombstone?.version), 4, s, 'tombstone version');

    // Idempotent on the tombstone and on a missing row.
    await store.softDelete('row-1', 3, '2026-12-11T10:00:00.000Z');
    await store.softDelete('row-9', undefined, '2026-12-11T10:00:00.000Z');

    const deleted = await store.findDeleted(scopeId);
    assertEqual(deleted.map((r) => String(r.id)).join(','), 'row-1', s, 'findDeleted scoped');
  });

  await run('findLiveTwin, count and findDeleted', async ({ store, row, scopeId }) => {
    const s = 'findLiveTwin, count and findDeleted';
    await store.insert(row({ id: 'row-1', scopeId: scopeId, name: 'Ada', version: 1 }));
    await store.insert(row({ id: 'row-2', scopeId: scopeId, name: 'Ada', version: 1 }));
    await store.insert(row({ id: 'row-3', scopeId: 'other-scope', name: 'Ada', version: 1 }));

    const twin = await store.findLiveTwin(
      scopeId,
      row({ id: 'row-9', scopeId: scopeId, name: 'Ada' }),
    );
    assert(twin !== undefined, s, 'twin found');
    assert(String(twin?.id) !== 'row-9', s, 'twin is another row');

    assertEqual(await store.count([scopeId]), 2, s, 'scoped count');
    assertEqual(await store.count([]), 0, s, 'empty count');

    await store.softDelete('row-2', 1, '2026-12-11T10:00:00.000Z');
    assertEqual(await store.count([scopeId]), 1, s, 'count excludes tombstones');
    assertEqual((await store.findDeleted()).length, 1, s, 'findDeleted unscoped');
    assertEqual((await store.findDeleted('other-scope')).length, 0, s, 'findDeleted other scope');
  });
}

/** One prepared client database (both client ports) plus its seeding factories. */
export interface ClientDatabaseConformanceSubject {
  readonly database: ClientDatabasePort & ConflictStorePort;
  readonly scopeId: ScopeId;
  /** Creates the scope's sync-state row with zeroed cursors. */
  seedScope(): Promise<void>;
  /** Inserts one stored entity row, in the host's own column names. */
  seedEntity(entityType: string, row: Row): Promise<void>;
  /** Entity type the scope fingerprint counts, when the subject configures one. */
  readonly fingerprintEntityType?: string;
  /**
   * The subject configured host capability-snapshot columns on its scope table: the
   * snapshot scenario then round-trips `capabilities`/`capabilityEpoch` like the cursors.
   */
  readonly supportsCapabilities?: boolean;
  cleanup?(): Promise<void>;
}

/** Runs every client-database scenario against a fresh subject per scenario. */
export async function checkClientDatabaseConformance(
  make: () => Promise<ClientDatabaseConformanceSubject>,
): Promise<void> {
  const run = async (
    scenario: string,
    body: (subject: ClientDatabaseConformanceSubject) => Promise<void>,
  ) => {
    const subject = await make();
    try {
      await body(subject);
    } catch (error) {
      if (error instanceof Error && error.message.startsWith('conformance/')) throw error;
      fail(scenario, error instanceof Error ? error.message : String(error));
    } finally {
      await subject.cleanup?.();
    }
  };

  await run(
    'scope state round-trips cursors and role',
    async ({ database, scopeId, seedScope }) => {
      const s = 'scope state round-trips cursors and role';
      assertEqual(await database.scope('missing-scope'), undefined, s, 'missing scope');
      await seedScope();
      await database.writeScopeSyncState(scopeId, {
        lastServerSyncedLog: 7,
        extrasCursor: 3,
        myRole: 'writer',
      });
      const state = await database.scope(scopeId);
      assertEqual(state?.id, scopeId, s, 'scope id');
      assertEqual(state?.lastServerSyncedLog, 7, s, 'lastServerSyncedLog');
      assertEqual(state?.extrasCursor, 3, s, 'extrasCursor');
      assertEqual(state?.myRole, 'writer', s, 'myRole');
      await database.writeScopeSyncState(scopeId, { lastServerSyncedLog: 8 });
      const updated = await database.scope(scopeId);
      assertEqual(updated?.lastServerSyncedLog, 8, s, 'partial write');
      assertEqual(updated?.extrasCursor, 3, s, 'partial write keeps the other cursor');
    },
  );

  await run('capability snapshot round-trips when configured', async (subject) => {
    if (!subject.supportsCapabilities) return;
    const { database, scopeId, seedScope } = subject;
    const s = 'capability snapshot round-trips when configured';
    await seedScope();
    const capabilities = {
      role: 'custom:role-1',
      epoch: 42,
      read: { Note: 'none' },
      write: { Todo: true },
    };
    await database.writeScopeSyncState(scopeId, { capabilities, capabilityEpoch: 42 });
    const state = await database.scope(scopeId);
    assertEqual(
      JSON.stringify(state?.capabilities ?? null),
      JSON.stringify(capabilities),
      s,
      'capabilities payload',
    );
    assertEqual(state?.capabilityEpoch, 42, s, 'capability epoch');
    await database.writeScopeSyncState(scopeId, { lastServerSyncedLog: 9 });
    const updated = await database.scope(scopeId);
    assertEqual(updated?.capabilityEpoch, 42, s, 'partial write keeps the snapshot');
  });

  await run('journal appends, echoes and settles', async ({ database, scopeId, seedScope }) => {
    const s = 'journal appends, echoes and settles';
    await seedScope();
    await database.appendRemote({
      id: 'remote-1',
      scopeId,
      userId: 'user-1',
      operationType: 'create',
      entityType: 'Todo',
      entityId: 'todo-1',
      payload: { title: 'Remote' },
      operationTime: new Date().toISOString(),
      serverOperationVersion: 5,
    });
    const remote = await database.readById('remote-1');
    assertEqual(remote?.scopeId, scopeId, s, 'remote scope');
    assertEqual(JSON.parse(remote?.payload ?? 'null')?.title, 'Remote', s, 'remote payload');
    assertEqual(await database.hasServerEcho(scopeId, 5, 'Todo', 'todo-1'), true, s, 'server echo');
    assertEqual(
      (await database.readIncorporatedOperations(scopeId, 0)).length,
      1,
      s,
      'incorporated count',
    );
    assertEqual((await database.readPushable(scopeId)).length, 0, s, 'synced op is not pushable');

    await database.appendLocalOperation({
      scopeId,
      operationType: 'update',
      entityType: 'Todo',
      entityId: 'todo-1',
      payload: { title: 'Local' },
    });
    const pushable = await database.readPushable(scopeId);
    assertEqual(pushable.length, 1, s, 'local op is pushable');
    const localId = pushable[0]!.id;
    assertEqual(pushable[0]?.isSynced, false, s, 'local op unsynced');
    assertEqual(
      (await database.readPendingForEntity(scopeId, 'Todo', 'todo-1')).length,
      1,
      s,
      'pending for entity',
    );

    await database.setPayload(localId, { title: 'Local v2' });
    const rewritten = await database.readById(localId);
    assertEqual(
      JSON.parse(rewritten?.payload ?? 'null')?.title,
      'Local v2',
      s,
      'payload rewritten',
    );

    assertEqual(await database.anyOperationPending([localId]), true, s, 'pending detected');
    await database.setConflictState(localId, 'conflicted');
    assertEqual((await database.readPushable(scopeId)).length, 0, s, 'conflicted not pushable');
    assertEqual(await database.anyOperationPending([localId]), false, s, 'conflicted not pending');
    await database.setConflictState(localId, null);
    await database.markApplied(localId, 6);
    assertEqual((await database.readPushable(scopeId)).length, 0, s, 'applied settles');
    assertEqual(
      await database.maxServerVersionForEntity(scopeId, 'Todo', 'todo-1'),
      6,
      s,
      'entity max',
    );
  });

  await run(
    'entity reads, writes and column filtering',
    async ({ database, scopeId, seedEntity }) => {
      const s = 'entity reads, writes and column filtering';
      assertEqual(database.entityExists('Todo'), true, s, 'known entity');
      assertEqual(database.entityExists('Nope'), false, s, 'unknown entity');
      assertEqual(database.entityHasScopeColumn('Todo'), true, s, 'scope column present');
      assertEqual(database.entityHasScopeColumn('Nope'), false, s, 'scope column absent');

      await seedEntity('Todo', { id: 'todo-1', scopeId, title: 'Seeded', version: 1 });
      const row = await database.readEntity('Todo', 'todo-1');
      assertEqual(row?.title, 'Seeded', s, 'seeded row reads back');
      await database.writeEntityFields('Todo', 'todo-1', { title: 'Written', version: 2 });
      const written = await database.readEntity('Todo', 'todo-1');
      assertEqual(written?.title, 'Written', s, 'fields written');
      assertEqual(await database.readEntity('Todo', 'missing'), undefined, s, 'missing row');

      const columns = database.entityColumns('Todo', {
        id: 'todo-1',
        title: 'Kept',
        version: undefined,
        createdAt: '2026-12-11T10:00:00.000Z',
      });
      assertEqual(columns.title, 'Kept', s, 'known column kept');
      assertEqual('version' in columns, false, s, 'undefined dropped');
      assertEqual(columns.createdAt !== undefined, true, s, 'date field kept');
    },
  );

  await run(
    'conflicts insert, list, raise and detach',
    async ({ database, scopeId, seedScope }) => {
      const s = 'conflicts insert, list, raise and detach';
      await seedScope();
      const inserted = {
        id: 'conflict-1',
        scopeId,
        entityType: 'Todo',
        entityId: 'todo-1',
        reason: 'version_conflict',
        localOperationType: 'update',
        localOperationIds: JSON.stringify(['op-1', 'op-2']),
        localValues: JSON.stringify({ title: 'Local' }),
        serverValues: JSON.stringify({ title: 'Server' }),
        clientVersion: 1,
        serverVersion: 2,
        message: 'conflict',
        detectedAt: new Date(),
      };
      await database.insert(inserted);
      const found = await database.findPending(scopeId, 'Todo', 'todo-1');
      assertEqual(found?.id, 'conflict-1', s, 'findPending');
      assertEqual(found?.status, 'pending', s, 'inserted pending');
      assertEqual((await database.listPending(scopeId)).length, 1, s, 'listPending');
      assertEqual(await database.countPending(scopeId), 1, s, 'countPending');

      const pending = await database.readPendingConflicts(scopeId, 'Todo', 'todo-1');
      assertEqual(pending.length, 1, s, 'port pending view');
      assertEqual(pending[0]?.entityId, 'todo-1', s, 'port pending entity');

      await database.raiseConflictsServerVersion(scopeId, 'Todo', 'todo-1', 4);
      assertEqual((await database.getById('conflict-1'))?.serverVersion, 4, s, 'raised version');

      assertEqual(await database.detachLandedOperation(scopeId, 'op-1'), true, s, 'detach one');
      const afterFirst = await database.getById('conflict-1');
      assertEqual(afterFirst?.status, 'pending', s, 'still pending with one op left');
      assertEqual(JSON.parse(afterFirst?.localOperationIds ?? '[]').length, 1, s, 'one id left');
      assertEqual(await database.detachLandedOperation(scopeId, 'op-2'), true, s, 'detach last');
      assertEqual(
        (await database.getById('conflict-1'))?.status,
        'resolved',
        s,
        'resolved when empty',
      );
      assertEqual(await database.countPending(scopeId), 0, s, 'none pending');

      await database.insert({ ...inserted, id: 'conflict-2' });
      await database.update('conflict-2', {
        status: 'resolved',
        resolution: 'keep_local',
        resolvedAt: new Date(),
      });
      const resolved = await database.getById('conflict-2');
      assertEqual(resolved?.resolution, 'keep_local', s, 'update writes resolution');
      assert(resolved?.resolvedAt instanceof Date, s, 'update writes resolvedAt');
    },
  );

  await run(
    'fingerprint counts the extras entity',
    async ({ database, scopeId, seedEntity, fingerprintEntityType }) => {
      const s = 'fingerprint counts the extras entity';
      if (!fingerprintEntityType) return;
      await seedEntity(fingerprintEntityType, { id: 'fav-1', scopeId, version: 4 });
      await seedEntity(fingerprintEntityType, { id: 'fav-2', scopeId, version: 7 });
      await seedEntity(fingerprintEntityType, { id: 'fav-3', scopeId: 'other-scope', version: 9 });
      const fingerprint = await database.scopeFingerprint(scopeId);
      assertEqual(fingerprint.count, 2, s, 'count');
      assertEqual(fingerprint.maxVersion, 7, s, 'max version');
    },
  );
}

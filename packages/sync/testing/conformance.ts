import { StaleVersionError, type EntityStore } from '../ports/EntityStore.js';
import type { Row, ScopeId } from '../registry/EntityDefinition.js';
import {
  ScopeNotFoundError,
  type ServerLogEntry,
  type ServerOperationLogPort,
} from '../ports/ServerOperationLogPort.js';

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
  /** A scope that exists (registered row, seeded story). */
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
    await log.appendApplied(entry({ entityType: 'Character', userId: 'owner-1' }));
    await log.appendApplied(entry({ entityType: 'Character', userId: 'other-2' }));
    await log.appendApplied(entry({ entityType: 'Chapter', userId: 'other-2' }));

    const page = await log.readPage({
      scopeId,
      afterVersion: 0,
      limit: 10,
      visibility: { entityType: 'Character', onlyUserId: 'owner-1' },
    });
    const visible = page.entries.map((e) => `${e.entityType}:${e.userId}`).join(',');
    assertEqual(visible, 'Character:owner-1,Chapter:other-2', s, 'visible rows');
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
    await store.insert(row({ id: 'row-1', storyId: scopeId, name: 'Ada' }));
    const stored = await store.get('row-1');
    assertEqual(String(stored?.name), 'Ada', s, 'stored name');
    await assertRejects(
      () => store.insert(row({ id: 'row-1', storyId: scopeId, name: 'Ada' })),
      s,
      'duplicate insert',
      (error) => error instanceof Error,
    );
    assertEqual(await store.get('missing'), undefined, s, 'missing read');
  });

  await run('OCC update', async ({ store, row, scopeId }) => {
    const s = 'OCC update';
    await store.insert(row({ id: 'row-1', storyId: scopeId, version: 1 }));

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
    await store.insert(row({ id: 'row-1', storyId: scopeId, version: 3 }));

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
    await store.insert(row({ id: 'row-1', storyId: scopeId, name: 'Ada', version: 1 }));
    await store.insert(row({ id: 'row-2', storyId: scopeId, name: 'Ada', version: 1 }));
    await store.insert(row({ id: 'row-3', storyId: 'other-scope', name: 'Ada', version: 1 }));

    const twin = await store.findLiveTwin(
      scopeId,
      row({ id: 'row-9', storyId: scopeId, name: 'Ada' }),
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

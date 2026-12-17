import type { LocalOperation, Row } from '@keres/charon';
import {
  columnKey,
  createDrizzleSyncAdapter,
  createDrizzleSyncAdapterWithDatabase,
  type DrizzleDialectHooks,
} from '@keres/charon-drizzle-core';
import { eq, sql } from 'drizzle-orm';
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core';
import {
  SYNC_DRIZZLE_DIALECT,
  type PostgresSyncAdapter,
  type PostgresSyncAdapterConfig,
  type PostgresSyncDatabase,
} from './config';

export { SYNC_DRIZZLE_DIALECT } from './config';
export type {
  PostgresSyncDatabase,
  PostgresOperationLogColumns,
  PostgresOperationLogConfig,
  PostgresScopeConfig,
  PostgresCheckpointConfig,
  PostgresEntityConfig,
  EntityColumnNames,
  PostgresSyncAdapterConfig,
  PostgresSyncAdapter,
} from './config';

/**
 * Postgres Drizzle adapter for `@keres/charon`.
 *
 * The host owns the driver and declares every table: the entity tables, the operation journal and
 * (optionally) the scope/cursor columns. The adapter never defines a table, never creates a
 * connection and never imports a driver. Only `drizzle-orm` (a peer) and `@keres/charon` are
 * imported at runtime - the generic store and both journals live in
 * `@keres/charon-drizzle-core`; this package supplies the Postgres spellings (RETURNING-based
 * guarded writes, `ON CONFLICT DO NOTHING`, the atomic counter increment).
 */
const postgresHooks: DrizzleDialectHooks<PostgresSyncDatabase> = {
  label: 'PostgresSyncAdapter',

  async guardedUpdateCount(runner, table, values, where, idColumn) {
    const rows = await runner
      .update(table as PgTable)
      .set(values as never)
      .where(where)
      .returning({ id: idColumn as PgColumn });
    return rows.length;
  },

  async insertIgnoringConflict(runner, table, values: Row) {
    await runner
      .insert(table as PgTable)
      .values(values as never)
      .onConflictDoNothing();
  },

  async incrementScopeCounter(runner, scope, scopeId) {
    // Atomic increment: safe even when the caller holds no per-scope lock.
    const updated = (await runner
      .update(scope.table as PgTable)
      .set({
        [columnKey(scope.table as PgTable, scope.lastOperationVersion as PgColumn)]:
          sql`${scope.lastOperationVersion} + 1`,
      } as never)
      .where(eq(scope.id as PgColumn, scopeId))
      .returning({ value: scope.lastOperationVersion as PgColumn })) as unknown as Array<{
      value: number;
    }>;
    return updated[0] ? Number(updated[0].value) : null;
  },

  isTrueValue: (value) => value === true,
};

/**
 * Builds the adapter over a host-owned Drizzle handle. Nothing is executed at construction time.
 */
export function createPostgresSyncAdapter(config: PostgresSyncAdapterConfig): PostgresSyncAdapter {
  return createDrizzleSyncAdapter(config, SYNC_DRIZZLE_DIALECT, postgresHooks);
}

/** Variant for hosts that keep the database outside the config object. */
export function createPostgresSyncAdapterWithDatabase(
  database: unknown,
  config: PostgresSyncAdapterConfig,
): PostgresSyncAdapter {
  return createDrizzleSyncAdapterWithDatabase(
    database,
    config,
    SYNC_DRIZZLE_DIALECT,
    postgresHooks,
  );
}

export type PostgresSyncOperation = LocalOperation;

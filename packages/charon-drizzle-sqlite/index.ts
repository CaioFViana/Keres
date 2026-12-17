import type { LocalOperation, Row } from '@keres/charon';
import {
  columnKey,
  createDrizzleSyncAdapter,
  createDrizzleSyncAdapterWithDatabase,
  type DrizzleDialectHooks,
} from '@keres/charon-drizzle-core';
import { eq, sql } from 'drizzle-orm';
import type { SQLiteColumn, SQLiteTable } from 'drizzle-orm/sqlite-core';
import { createSqliteClientDatabaseWithAdapter } from './clientDatabase';
import {
  SYNC_DRIZZLE_DIALECT,
  type SqliteClientDatabaseConfig,
  type SqliteSyncAdapter,
  type SqliteSyncAdapterConfig,
  type SqliteSyncDatabase,
} from './config';

export { SYNC_DRIZZLE_DIALECT } from './config';
export type {
  SqliteSyncDatabase,
  SqliteOperationLogColumns,
  SqliteOperationLogConfig,
  SqliteScopeConfig,
  SqliteCheckpointConfig,
  SqliteEntityConfig,
  EntityColumnNames,
  SqliteScopeStateConfig,
  SqliteConflictsColumns,
  SqliteConflictsConfig,
  SqliteClientDatabaseConfig,
  SqliteSyncAdapterConfig,
  SqliteSyncAdapter,
} from './config';

/**
 * SQLite Drizzle adapter for `@keres/charon`.
 *
 * The host owns the driver and declares every table: the entity tables, the operation journal and
 * (optionally) the scope/cursor columns. The adapter never defines a table, never creates a
 * connection and never imports a driver, so the same code runs over `expo-sqlite`, `better-sqlite3`
 * or any other SQLite Drizzle binding. The generic store and both journals live in
 * `@keres/charon-drizzle-core`; this package supplies the SQLite spellings (the same
 * RETURNING-based guarded writes as Postgres) and the shipped client database on top.
 */
const sqliteHooks: DrizzleDialectHooks<SqliteSyncDatabase> = {
  label: 'SqliteSyncAdapter',

  async guardedUpdateCount(runner, table, values, where, idColumn) {
    const rows = await runner
      .update(table as SQLiteTable)
      .set(values as never)
      .where(where)
      .returning({ id: idColumn as SQLiteColumn });
    return rows.length;
  },

  async insertIgnoringConflict(runner, table, values: Row) {
    await runner
      .insert(table as SQLiteTable)
      .values(values as never)
      .onConflictDoNothing();
  },

  async incrementScopeCounter(runner, scope, scopeId) {
    const updated = (await runner
      .update(scope.table as SQLiteTable)
      .set({
        [columnKey(scope.table as SQLiteTable, scope.lastOperationVersion as SQLiteColumn)]:
          sql`${scope.lastOperationVersion} + 1`,
      } as never)
      .where(eq(scope.id as SQLiteColumn, scopeId))
      .returning({ value: scope.lastOperationVersion as SQLiteColumn })) as unknown as Array<{
      value: number;
    }>;
    return updated[0] ? Number(updated[0].value) : null;
  },

  isTrueValue: (value) => value === true,
};

/**
 * Builds the adapter over a host-owned Drizzle handle. Nothing is executed at construction time.
 */
export function createSqliteSyncAdapter(config: SqliteSyncAdapterConfig): SqliteSyncAdapter {
  return createDrizzleSyncAdapter(config, SYNC_DRIZZLE_DIALECT, sqliteHooks);
}

/** Variant for hosts that keep the database outside the config object. */
export function createSqliteSyncAdapterWithDatabase(
  database: unknown,
  config: SqliteSyncAdapterConfig,
): SqliteSyncAdapter {
  return createDrizzleSyncAdapterWithDatabase(database, config, SYNC_DRIZZLE_DIALECT, sqliteHooks);
}

export type SqliteSyncOperation = LocalOperation;

/**
 * The shipped client database over the host's tables: journal through this package's
 * operation-log port, scope state over the declared state row, entities over the declared
 * tables with their configured column names, conflicts over the declared conflicts table.
 * One object implements both client ports (`ClientDatabasePort` and `ConflictStorePort`).
 */
export function createSqliteClientDatabase(config: SqliteClientDatabaseConfig) {
  const adapter = createSqliteSyncAdapter({
    db: config.db,
    tables: config.tables,
    entities: config.entities,
    operationLog: config.operationLog,
    scope: config.scope,
  });
  return createSqliteClientDatabaseWithAdapter(
    {
      adapter,
      transaction: (fn) => adapter.transaction.run(fn),
    },
    config,
  );
}

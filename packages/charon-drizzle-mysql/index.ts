import type { LocalOperation, Row } from '@keres/charon';
import {
  affectedRows,
  columnKey,
  createDrizzleSyncAdapter,
  createDrizzleSyncAdapterWithDatabase,
  isDuplicateKeyError,
  type DrizzleDialectHooks,
} from '@keres/charon-drizzle-core';
import { eq, sql } from 'drizzle-orm';
import type { MySqlColumn, MySqlTable } from 'drizzle-orm/mysql-core';
import {
  SYNC_DRIZZLE_DIALECT,
  type MysqlSyncAdapter,
  type MysqlSyncAdapterConfig,
  type MysqlSyncDatabase,
} from './config';

export { SYNC_DRIZZLE_DIALECT } from './config';
export type {
  MysqlSyncDatabase,
  MysqlOperationLogColumns,
  MysqlOperationLogConfig,
  MysqlScopeConfig,
  MysqlCheckpointConfig,
  MysqlEntityConfig,
  EntityColumnNames,
  MysqlSyncAdapterConfig,
  MysqlSyncAdapter,
} from './config';

/**
 * MySQL/MariaDB Drizzle adapter for `@keres/charon`.
 *
 * The host owns the driver and declares every table: the entity tables, the operation journal and
 * (optionally) the scope/cursor columns. The adapter never defines a table, never creates a
 * connection and never imports a driver. Only `drizzle-orm` (a peer) and `@keres/charon` are
 * imported at runtime - the generic store and both journals live in
 * `@keres/charon-drizzle-core`; this package supplies the MySQL spellings.
 *
 * Dialect notes versus the SQLite/Postgres siblings: MySQL has no `RETURNING`, so guarded writes
 * read the affected-row count from the statement result (falling back to a read-back), conflict
 * inserts try-and-swallow the duplicate-key error, booleans come back as `1`, and the scope
 * counter increment is an `UPDATE ... counter = counter + 1` followed by a select inside the
 * same transaction (the row lock makes it atomic per scope).
 */
const mysqlHooks: DrizzleDialectHooks<MysqlSyncDatabase> = {
  label: 'MysqlSyncAdapter',

  async guardedUpdateCount(runner, table, values, where) {
    const result = await runner
      .update(table as MySqlTable)
      .set(values as never)
      .where(where);
    return affectedRows(result);
  },

  async insertIgnoringConflict(runner, table, values: Row) {
    try {
      await runner.insert(table as MySqlTable).values(values as never);
    } catch (error) {
      if (!isDuplicateKeyError(error)) throw error;
    }
  },

  async incrementScopeCounter(runner, scope, scopeId) {
    // Increment then read back inside the same transaction: the UPDATE locks the scope row,
    // so concurrent appends in other transactions serialize on it. MySQL has no RETURNING.
    const result = await runner
      .update(scope.table as MySqlTable)
      .set({
        [columnKey(scope.table as MySqlTable, scope.lastOperationVersion as MySqlColumn)]:
          sql`${scope.lastOperationVersion} + 1`,
      } as never)
      .where(eq(scope.id as MySqlColumn, scopeId));
    if (affectedRows(result) === 0) return null;
    const rows = (await runner
      .select({ value: scope.lastOperationVersion as MySqlColumn })
      .from(scope.table as MySqlTable)
      .where(eq(scope.id as MySqlColumn, scopeId))
      .limit(1)) as unknown as Array<{ value: number }>;
    // The UPDATE above matched this row inside this transaction (and holds its lock), so the
    // read-back always finds it; a missing scope already returned null on affectedRows === 0.
    const [row] = rows;
    return Number(row.value);
  },

  isTrueValue: (value) => value === true || value === 1,
};

/**
 * Builds the adapter over a host-owned Drizzle handle. Nothing is executed at construction time.
 */
export function createMysqlSyncAdapter(config: MysqlSyncAdapterConfig): MysqlSyncAdapter {
  return createDrizzleSyncAdapter(config, SYNC_DRIZZLE_DIALECT, mysqlHooks);
}

/** Variant for hosts that keep the database outside the config object. */
export function createMysqlSyncAdapterWithDatabase(
  database: unknown,
  config: MysqlSyncAdapterConfig,
): MysqlSyncAdapter {
  return createDrizzleSyncAdapterWithDatabase(database, config, SYNC_DRIZZLE_DIALECT, mysqlHooks);
}

export type MysqlSyncOperation = LocalOperation;

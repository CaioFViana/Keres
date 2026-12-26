import type {
  CheckpointConfig,
  DrizzleSyncAdapter,
  EntityColumnNames,
  OperationLogColumns,
  OperationLogConfig,
  ScopeConfig,
  SyncAdapterConfig,
  SyncEntityConfig,
} from '@keres/charon-drizzle-core';
import type { MySql2Database } from 'drizzle-orm/mysql2';
import type { MySqlColumn, MySqlTable } from 'drizzle-orm/mysql-core';

export const SYNC_DRIZZLE_DIALECT = 'mysql' as const;

/** The Drizzle handle the host already owns. Its driver is deliberately erased. */
export type MysqlSyncDatabase = MySql2Database<Record<string, unknown>>;

/**
 * The column map for the host's operation journal, over MySQL columns. Same shape as the
 * SQLite/Postgres siblings: client columns are required only by the client `OperationLogPort`,
 * server columns only by `ServerOperationLogPort`.
 */
export type MysqlOperationLogColumns = OperationLogColumns<MySqlColumn>;

export type MysqlOperationLogConfig = OperationLogConfig<MySqlTable, MySqlColumn>;

/** The scope row that holds the per-scope local operation counter. */
export type MysqlScopeConfig = ScopeConfig<MySqlTable, MySqlColumn>;

/** A checkpoint row: one scope key plus the columns that make up its cursor. */
export type MysqlCheckpointConfig = CheckpointConfig<MySqlTable, MySqlColumn>;

export type { EntityColumnNames };

/** Per-entity metadata the generic methods cannot infer from the table. */
export type MysqlEntityConfig = SyncEntityConfig;

export type MysqlSyncAdapterConfig = SyncAdapterConfig<MySqlTable, MySqlColumn>;

export type MysqlSyncAdapter = DrizzleSyncAdapter<typeof SYNC_DRIZZLE_DIALECT>;

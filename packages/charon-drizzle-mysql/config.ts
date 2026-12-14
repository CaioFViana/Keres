import type {
  CheckpointPort,
  EntityStore,
  OperationLogPort,
  ServerOperationLogPort,
  TransactionPort,
} from '@keres/charon';
import type { MySql2Database } from 'drizzle-orm/mysql2';
import type { MySqlColumn, MySqlTable } from 'drizzle-orm/mysql-core';

export const SYNC_DRIZZLE_DIALECT = 'mysql' as const;

/** The Drizzle handle the host already owns. Its driver is deliberately erased. */
export type MysqlSyncDatabase = MySql2Database<Record<string, unknown>>;

/**
 * The column map for the host's operation journal. Same shape as the SQLite/Postgres siblings:
 * client columns are required only by the client `OperationLogPort`, server columns only by
 * `ServerOperationLogPort`.
 */
export interface MysqlOperationLogColumns {
  readonly id: MySqlColumn;
  readonly scopeId: MySqlColumn;
  readonly userId: MySqlColumn;
  readonly operationVersion: MySqlColumn;
  readonly operationType: MySqlColumn;
  readonly entityType: MySqlColumn;
  readonly entityId: MySqlColumn;
  readonly payload: MySqlColumn;
  readonly createdAt: MySqlColumn;
  readonly isSynced?: MySqlColumn;
  readonly serverOperationVersion?: MySqlColumn;
  readonly conflictState?: MySqlColumn;
  readonly entityVersion?: MySqlColumn;
  readonly clientOperationId?: MySqlColumn;
}

export interface MysqlOperationLogConfig {
  readonly table: MySqlTable;
  readonly columns: MysqlOperationLogColumns;
}

/** The scope row that holds the per-scope local operation counter. */
export interface MysqlScopeConfig {
  readonly table: MySqlTable;
  readonly id: MySqlColumn;
  readonly lastOperationVersion: MySqlColumn;
}

/** A checkpoint row: one scope key plus the columns that make up its cursor. */
export interface MysqlCheckpointConfig {
  readonly table: MySqlTable;
  readonly key: MySqlColumn;
  readonly fields: Record<string, MySqlColumn>;
}

/**
 * The conventional column names on a host entity table, as JS keys. Every synchronized
 * table carries an id, a scope link, an OCC version and a tombstone flag; hosts whose
 * schema names them differently (for example `storyId` for the scope link) say so here.
 * Unset names fall back to `id`, `scopeId`, `version`, `isDeleted` and `deletedAt`.
 */
export interface EntityColumnNames {
  readonly id?: string;
  readonly scopeId?: string;
  readonly version?: string;
  readonly isDeleted?: string;
  readonly deletedAt?: string;
}
/** Per-entity metadata the generic methods cannot infer from the table. */
export interface MysqlEntityConfig {
  /** Columns that identify a duplicate row (duplicate fold). */
  readonly naturalKey?: readonly string[];
  /** Conventional column names when they differ from the defaults. */
  readonly columns?: EntityColumnNames;
}

export interface MysqlSyncAdapterConfig {
  /** The host's Drizzle handle. The adapter never creates a connection. */
  readonly db: unknown;
  /** Host-declared entity tables, keyed by logical entity name. */
  readonly tables: Record<string, MySqlTable>;
  /** Host-declared journal table and its columns. */
  readonly operationLog: MysqlOperationLogConfig;
  /** Optional per-entity metadata. */
  readonly entities?: Record<string, MysqlEntityConfig>;
  /** Optional scope table, used to keep the local version counter. */
  readonly scope?: MysqlScopeConfig;
  /** Optional checkpoints table. */
  readonly checkpoints?: MysqlCheckpointConfig;
}

export interface MysqlSyncAdapter {
  readonly dialect: typeof SYNC_DRIZZLE_DIALECT;
  entityStore(name: string): EntityStore;
  readonly operationLog: OperationLogPort;
  readonly serverOperationLog: ServerOperationLogPort;
  readonly checkpoints: CheckpointPort<Record<string, unknown>> | undefined;
  readonly transaction: TransactionPort;
}

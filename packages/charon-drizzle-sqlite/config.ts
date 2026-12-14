import type {
  CheckpointPort,
  EntityStore,
  OperationLogPort,
  ServerOperationLogPort,
  TransactionPort,
} from '@keres/charon';
import type { BaseSQLiteDatabase, SQLiteColumn, SQLiteTable } from 'drizzle-orm/sqlite-core';

export const SYNC_DRIZZLE_DIALECT = 'sqlite' as const;

/** The Drizzle handle the host already owns. Its driver is deliberately erased. */
export type SqliteSyncDatabase = BaseSQLiteDatabase<
  'sync' | 'async',
  unknown,
  Record<string, unknown>
>;

/**
 * The column map for the host's operation journal.
 *
 * The first block is shared by both journal ports. The client columns (`isSynced`,
 * `serverOperationVersion`, `conflictState`) are required only by the client `OperationLogPort`;
 * the server columns (`entityVersion`, `clientOperationId`) only by `ServerOperationLogPort`.
 * A host that serves one side (the API server's log has no sync flags) omits the other's.
 */
export interface SqliteOperationLogColumns {
  readonly id: SQLiteColumn;
  readonly scopeId: SQLiteColumn;
  readonly userId: SQLiteColumn;
  readonly operationVersion: SQLiteColumn;
  readonly operationType: SQLiteColumn;
  readonly entityType: SQLiteColumn;
  readonly entityId: SQLiteColumn;
  readonly payload: SQLiteColumn;
  readonly createdAt: SQLiteColumn;
  readonly isSynced?: SQLiteColumn;
  readonly serverOperationVersion?: SQLiteColumn;
  readonly conflictState?: SQLiteColumn;
  readonly entityVersion?: SQLiteColumn;
  readonly clientOperationId?: SQLiteColumn;
}

export interface SqliteOperationLogConfig {
  readonly table: SQLiteTable;
  readonly columns: SqliteOperationLogColumns;
}

/** The scope row that holds the per-scope local operation counter. */
export interface SqliteScopeConfig {
  readonly table: SQLiteTable;
  readonly id: SQLiteColumn;
  readonly lastOperationVersion: SQLiteColumn;
}

/** A checkpoint row: one scope key plus the columns that make up its cursor. */
export interface SqliteCheckpointConfig {
  readonly table: SQLiteTable;
  readonly key: SQLiteColumn;
  readonly fields: Record<string, SQLiteColumn>;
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
export interface SqliteEntityConfig {
  /** Columns that identify a duplicate row (duplicate fold). */
  readonly naturalKey?: readonly string[];
  /** Conventional column names when they differ from the defaults. */
  readonly columns?: EntityColumnNames;
}

export interface SqliteSyncAdapterConfig {
  /** The host's Drizzle handle. The adapter never creates a connection. */
  readonly db: unknown;
  /** Host-declared entity tables, keyed by logical entity name. */
  readonly tables: Record<string, SQLiteTable>;
  /** Host-declared journal table and its columns. */
  readonly operationLog: SqliteOperationLogConfig;
  /** Optional per-entity metadata. */
  readonly entities?: Record<string, SqliteEntityConfig>;
  /** Optional scope table, used to keep the local version counter. */
  readonly scope?: SqliteScopeConfig;
  /** Optional checkpoints table. */
  readonly checkpoints?: SqliteCheckpointConfig;
}

export interface SqliteSyncAdapter {
  readonly dialect: typeof SYNC_DRIZZLE_DIALECT;
  entityStore(name: string): EntityStore;
  readonly operationLog: OperationLogPort;
  readonly serverOperationLog: ServerOperationLogPort;
  readonly checkpoints: CheckpointPort<Record<string, unknown>> | undefined;
  readonly transaction: TransactionPort;
}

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
import type { BaseSQLiteDatabase, SQLiteColumn, SQLiteTable } from 'drizzle-orm/sqlite-core';

export const SYNC_DRIZZLE_DIALECT = 'sqlite' as const;

/** The Drizzle handle the host already owns. Its driver is deliberately erased. */
export type SqliteSyncDatabase = BaseSQLiteDatabase<
  'sync' | 'async',
  unknown,
  Record<string, unknown>
>;

/**
 * The column map for the host's operation journal, over SQLite columns. The shape itself is
 * defined once by the core (`@keres/charon-drizzle-core`).
 */
export type SqliteOperationLogColumns = OperationLogColumns<SQLiteColumn>;

export type SqliteOperationLogConfig = OperationLogConfig<SQLiteTable, SQLiteColumn>;

/** The scope row that holds the per-scope local operation counter. */
export type SqliteScopeConfig = ScopeConfig<SQLiteTable, SQLiteColumn>;

/** A checkpoint row: one scope key plus the columns that make up its cursor. */
export type SqliteCheckpointConfig = CheckpointConfig<SQLiteTable, SQLiteColumn>;

export type { EntityColumnNames };

/** Per-entity metadata the generic methods cannot infer from the table. */
export type SqliteEntityConfig = SyncEntityConfig;

/**
 * The scope row holding the client's sync state: the two pull cursors and the caller's role.
 * One row per scope, keyed by `key`; `extraFields` are read back merged onto the state for
 * hosts whose cycle reads more of the row (a sharing-behavior column, for example).
 */
export interface SqliteScopeStateConfig {
  readonly table: SQLiteTable;
  /** Column holding the scope id (the row's key). */
  readonly key: SQLiteColumn;
  /** Entity-version column on the row; omitted reads report version 1. */
  readonly version?: SQLiteColumn;
  readonly fields: {
    readonly lastServerSyncedLog: SQLiteColumn;
    readonly extrasCursor: SQLiteColumn;
    readonly myRole?: SQLiteColumn;
  };
  readonly extraFields?: Record<string, SQLiteColumn>;
  /**
   * Host fields `writeScopeSyncState` may persist beyond the cursors/role above (a capability
   * snapshot and its epoch, for example), keyed by the state field name they travel under.
   */
  readonly writableFields?: Record<string, SQLiteColumn>;
}

/** The column map for the host's pending-conflicts table (the reference DDL shape). */
export interface SqliteConflictsColumns {
  readonly id: SQLiteColumn;
  readonly scopeId: SQLiteColumn;
  readonly entityType: SQLiteColumn;
  readonly entityId: SQLiteColumn;
  readonly localOperationType: SQLiteColumn;
  readonly localOperationIds: SQLiteColumn;
  readonly localValues: SQLiteColumn;
  readonly serverValues: SQLiteColumn;
  readonly clientVersion: SQLiteColumn;
  readonly serverVersion: SQLiteColumn;
  readonly reason: SQLiteColumn;
  readonly message: SQLiteColumn;
  readonly status: SQLiteColumn;
  readonly resolution?: SQLiteColumn;
  readonly detectedAt: SQLiteColumn;
  readonly resolvedAt?: SQLiteColumn;
}

export interface SqliteConflictsConfig {
  readonly table: SQLiteTable;
  readonly columns: SqliteConflictsColumns;
}

/**
 * Everything the shipped client database needs beyond the server adapter config: the scope
 * state row, the conflicts table, and the host policies the port cannot guess (retention,
 * the fingerprint's extras entity, locally appended operation ids).
 */
export interface SqliteClientDatabaseConfig {
  /** The host's Drizzle handle. The factory never creates a connection. */
  readonly db: unknown;
  /** Host-declared entity tables, keyed by logical entity name. */
  readonly tables: Record<string, SQLiteTable>;
  /** Optional per-entity metadata (column names, protected fields). */
  readonly entities?: Record<string, SqliteEntityConfig>;
  /** Host-declared journal table and its columns (shared with the server adapter). */
  readonly operationLog: SqliteOperationLogConfig;
  /** Optional scope counter table, used to sequence local operations. */
  readonly scope?: SqliteScopeConfig;
  /** The scope row holding cursors and role. */
  readonly scopeState: SqliteScopeStateConfig;
  /** Host-declared pending-conflicts table. */
  readonly conflicts: SqliteConflictsConfig;
  /**
   * The host's JS key for the scope column on journal rows. When set, returned journal
   * rows also carry it (aliased to `scopeId`), for hosts whose row type names it so.
   */
  readonly scopeColumnName?: string;
  /** Entity type the scope fingerprint counts. Unset: the fingerprint is always empty. */
  readonly extrasEntityType?: string;
  /** Synced journal rows the default trim keeps. Default 500. */
  readonly keepSyncedOperations?: number;
  /** Host retention policy replacing the default trim (cursor-aware, for example). */
  readonly trim?: (scopeId: string) => Promise<void>;
  /** Id generator for locally appended operations. Default: `crypto.randomUUID()`. */
  readonly newId?: () => string;
}

export type SqliteSyncAdapterConfig = SyncAdapterConfig<SQLiteTable, SQLiteColumn>;

export type SqliteSyncAdapter = DrizzleSyncAdapter<typeof SYNC_DRIZZLE_DIALECT>;

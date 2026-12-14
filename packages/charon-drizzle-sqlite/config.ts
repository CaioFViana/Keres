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
  /** Fields the client entity-columns normalization always discards (host bookkeeping). */
  readonly protectedFields?: readonly string[];
}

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

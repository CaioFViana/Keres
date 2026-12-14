import type {
  CheckpointPort,
  EntityStore,
  OperationLogPort,
  ServerOperationLogPort,
  TransactionPort,
} from '@keres/charon';
import type { PgDatabase, PgQueryResultHKT, PgColumn, PgTable } from 'drizzle-orm/pg-core';

export const SYNC_DRIZZLE_DIALECT = 'postgres' as const;

/** The Drizzle handle the host already owns. Its driver is deliberately erased. */
export type PostgresSyncDatabase = PgDatabase<PgQueryResultHKT, Record<string, unknown>>;

/**
 * The column map for the host's operation journal.
 *
 * The first block is shared by both journal ports. The client columns (`isSynced`,
 * `serverOperationVersion`, `conflictState`) are required only by the client `OperationLogPort`;
 * the server columns (`entityVersion`, `clientOperationId`) only by `ServerOperationLogPort`.
 * A host that serves one side (the API server's log has no sync flags) omits the other's.
 */
export interface PostgresOperationLogColumns {
  readonly id: PgColumn;
  readonly scopeId: PgColumn;
  readonly userId: PgColumn;
  readonly operationVersion: PgColumn;
  readonly operationType: PgColumn;
  readonly entityType: PgColumn;
  readonly entityId: PgColumn;
  readonly payload: PgColumn;
  readonly createdAt: PgColumn;
  readonly isSynced?: PgColumn;
  readonly serverOperationVersion?: PgColumn;
  readonly conflictState?: PgColumn;
  readonly entityVersion?: PgColumn;
  readonly clientOperationId?: PgColumn;
}

export interface PostgresOperationLogConfig {
  readonly table: PgTable;
  readonly columns: PostgresOperationLogColumns;
}

/** The scope row that holds the per-scope local operation counter. */
export interface PostgresScopeConfig {
  readonly table: PgTable;
  readonly id: PgColumn;
  readonly lastOperationVersion: PgColumn;
}

/** A checkpoint row: one scope key plus the columns that make up its cursor. */
export interface PostgresCheckpointConfig {
  readonly table: PgTable;
  readonly key: PgColumn;
  readonly fields: Record<string, PgColumn>;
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
export interface PostgresEntityConfig {
  /** Columns that identify a duplicate row (duplicate fold). */
  readonly naturalKey?: readonly string[];
  /** Conventional column names when they differ from the defaults. */
  readonly columns?: EntityColumnNames;
}

export interface PostgresSyncAdapterConfig {
  /** The host's Drizzle handle. The adapter never creates a connection. */
  readonly db: unknown;
  /** Host-declared entity tables, keyed by logical entity name. */
  readonly tables: Record<string, PgTable>;
  /** Host-declared journal table and its columns. */
  readonly operationLog: PostgresOperationLogConfig;
  /** Optional per-entity metadata. */
  readonly entities?: Record<string, PostgresEntityConfig>;
  /** Optional scope table, used to keep the local version counter. */
  readonly scope?: PostgresScopeConfig;
  /** Optional checkpoints table. */
  readonly checkpoints?: PostgresCheckpointConfig;
}

export interface PostgresSyncAdapter {
  readonly dialect: typeof SYNC_DRIZZLE_DIALECT;
  entityStore(name: string): EntityStore;
  readonly operationLog: OperationLogPort;
  readonly serverOperationLog: ServerOperationLogPort;
  readonly checkpoints: CheckpointPort<Record<string, unknown>> | undefined;
  readonly transaction: TransactionPort;
}

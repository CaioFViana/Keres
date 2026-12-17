import type {
  CheckpointPort,
  EntityStore,
  OperationLogPort,
  ServerOperationLogPort,
  TransactionPort,
} from '@keres/charon';
import type { Column, Table } from 'drizzle-orm';

/**
 * The column map for the host's operation journal, over whatever column type the dialect uses.
 *
 * The first block is shared by both journal ports. The client columns (`isSynced`,
 * `serverOperationVersion`, `conflictState`) are required only by the client `OperationLogPort`;
 * the server columns (`entityVersion`, `clientOperationId`) only by `ServerOperationLogPort`.
 * A host that serves one side (the API server's log has no sync flags) omits the other's.
 */
export interface OperationLogColumns<C = Column> {
  readonly id: C;
  readonly scopeId: C;
  readonly userId: C;
  readonly operationVersion: C;
  readonly operationType: C;
  readonly entityType: C;
  readonly entityId: C;
  readonly payload: C;
  readonly createdAt: C;
  readonly isSynced?: C;
  readonly serverOperationVersion?: C;
  readonly conflictState?: C;
  readonly entityVersion?: C;
  readonly clientOperationId?: C;
}

export interface OperationLogConfig<T = Table, C = Column> {
  readonly table: T;
  readonly columns: OperationLogColumns<C>;
}

/** The scope row that holds the per-scope local operation counter. */
export interface ScopeConfig<T = Table, C = Column> {
  readonly table: T;
  readonly id: C;
  readonly lastOperationVersion: C;
}

/** A checkpoint row: one scope key plus the columns that make up its cursor. */
export interface CheckpointConfig<T = Table, C = Column> {
  readonly table: T;
  readonly key: C;
  readonly fields: Record<string, C>;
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
export interface SyncEntityConfig {
  /** Columns that identify a duplicate row (duplicate fold). */
  readonly naturalKey?: readonly string[];
  /** Conventional column names when they differ from the defaults. */
  readonly columns?: EntityColumnNames;
  /** Fields the client entity-columns normalization always discards (host bookkeeping). */
  readonly protectedFields?: readonly string[];
}

export interface SyncAdapterConfig<T = Table, C = Column> {
  /** The host's Drizzle handle. The adapter never creates a connection. */
  readonly db: unknown;
  /** Host-declared entity tables, keyed by logical entity name. */
  readonly tables: Record<string, T>;
  /** Host-declared journal table and its columns. */
  readonly operationLog: OperationLogConfig<T, C>;
  /** Optional per-entity metadata. */
  readonly entities?: Record<string, SyncEntityConfig>;
  /** Optional scope table, used to keep the local version counter. */
  readonly scope?: ScopeConfig<T, C>;
  /** Optional checkpoints table. */
  readonly checkpoints?: CheckpointConfig<T, C>;
}

export interface DrizzleSyncAdapter<Dialect extends string = string> {
  readonly dialect: Dialect;
  entityStore(name: string): EntityStore;
  readonly operationLog: OperationLogPort;
  readonly serverOperationLog: ServerOperationLogPort;
  readonly checkpoints: CheckpointPort<Record<string, unknown>> | undefined;
  readonly transaction: TransactionPort;
}

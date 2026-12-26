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
import type { PgDatabase, PgQueryResultHKT, PgColumn, PgTable } from 'drizzle-orm/pg-core';

export const SYNC_DRIZZLE_DIALECT = 'postgres' as const;

/** The Drizzle handle the host already owns. Its driver is deliberately erased. */
export type PostgresSyncDatabase = PgDatabase<PgQueryResultHKT, Record<string, unknown>>;

/**
 * The column map for the host's operation journal, over Postgres columns. The shape itself —
 * which columns are shared, which are client-only or server-only — is defined once by the core.
 */
export type PostgresOperationLogColumns = OperationLogColumns<PgColumn>;

export type PostgresOperationLogConfig = OperationLogConfig<PgTable, PgColumn>;

/** The scope row that holds the per-scope local operation counter. */
export type PostgresScopeConfig = ScopeConfig<PgTable, PgColumn>;

/** A checkpoint row: one scope key plus the columns that make up its cursor. */
export type PostgresCheckpointConfig = CheckpointConfig<PgTable, PgColumn>;

export type { EntityColumnNames };

/** Per-entity metadata the generic methods cannot infer from the table. */
export type PostgresEntityConfig = SyncEntityConfig;

export type PostgresSyncAdapterConfig = SyncAdapterConfig<PgTable, PgColumn>;

export type PostgresSyncAdapter = DrizzleSyncAdapter<typeof SYNC_DRIZZLE_DIALECT>;

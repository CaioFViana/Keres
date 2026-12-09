import type { SyncOperation } from '@keres/sync';
import type { PgTable } from 'drizzle-orm/pg-core';

/**
 * Phase 1 scaffold: the Postgres adapter is implemented in Phase 3.
 *
 * The contract this file pins is the important part: the host declares every table - with `jsonb`,
 * native enums, GIN/partial indexes, generated columns - and passes the map in. The adapter never
 * defines a table, never creates a connection and never imports a driver. `PgTable` is a type-only
 * import, erased at compile time.
 */
export const SYNC_DRIZZLE_DIALECT = 'postgres' as const;

export interface PostgresSyncAdapterConfig {
  /** Host-declared tables, keyed by logical entity name. */
  tables: Record<string, PgTable>;
}

export type PostgresSyncOperation = SyncOperation;

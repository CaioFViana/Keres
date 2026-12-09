import type { SyncOperation } from '@keres/sync';
import type { SQLiteTable } from 'drizzle-orm/sqlite-core';

/**
 * Phase 1 scaffold: the SQLite adapter is implemented in Phase 2.
 *
 * The host declares every table - with `text({ mode: 'json' })`, indexes, generated columns - and
 * passes the map in. The adapter never defines a table, never creates a connection and never
 * imports a driver. `SQLiteTable` is a type-only import, erased at compile time.
 */
export const SYNC_DRIZZLE_DIALECT = 'sqlite' as const;

export interface SqliteSyncAdapterConfig {
  /** Host-declared tables, keyed by logical entity name. */
  tables: Record<string, SQLiteTable>;
}

export type SqliteSyncOperation = SyncOperation;

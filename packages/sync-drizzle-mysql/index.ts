import type { SyncOperation } from '@keres/sync';
import type { MySqlTable } from 'drizzle-orm/mysql-core';

/**
 * Phase 1 scaffold: the MySQL/MariaDB adapter is implemented after Phase 3.
 *
 * The host declares every table and passes the map in. The adapter never defines a table, never
 * creates a connection and never imports a driver. `MySqlTable` is a type-only import, erased at
 * compile time.
 */
export const SYNC_DRIZZLE_DIALECT = 'mysql' as const;

export interface MysqlSyncAdapterConfig {
  /** Host-declared tables, keyed by logical entity name. */
  tables: Record<string, MySqlTable>;
}

export type MysqlSyncOperation = SyncOperation;

import type { SqliteSyncDatabase } from './config';

/**
 * The shared journal helpers live in `@keres/charon-drizzle-core` now; this module keeps the
 * sqlite-flavored `asDatabase` the client-database extras import, and re-exports the rest.
 */
export {
  columnKey,
  type RawJournalRow,
  type TransactionRunner,
} from '@keres/charon-drizzle-core';

export function asDatabase(db: unknown): SqliteSyncDatabase {
  return db as SqliteSyncDatabase;
}

/**
 * The dialect-parameterized core of the Drizzle adapters for `@keres/charon`: the generic
 * entity store, both operation journals and checkpoints, written once over a small set of
 * per-dialect hooks. The dialect packages (`charon-drizzle-postgres`, `-mysql`, `-sqlite`)
 * supply those hooks and the concrete config type aliases; hosts import them, not this.
 */
export * from './config';
export { createDrizzleSyncAdapter, createDrizzleSyncAdapterWithDatabase } from './createAdapter';
export type { DrizzleDialectHooks, ScopeCounterTarget, SyncDatabaseLike } from './dialect';
export {
  affectedRows,
  asDatabase,
  columnKey,
  isDuplicateKeyError,
  parsePayload,
  type RawJournalRow,
  type TransactionRunner,
} from './internal';

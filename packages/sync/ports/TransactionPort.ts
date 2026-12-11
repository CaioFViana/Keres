import type { UnitOfWork } from './EntityStore.js';

/**
 * Runs work as one unit. The adapter decides what a transaction means; the engine only needs the
 * callback and the opaque handle, so the same code works over SQLite, Postgres or memory.
 */
export interface TransactionPort {
  run<T>(fn: (uow: UnitOfWork) => Promise<T>): Promise<T>;
}

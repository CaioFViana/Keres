import type { UnitOfWork } from '@keres/charon';
import type { Column, Table } from 'drizzle-orm';
import { createCheckpoints } from './checkpoints';
import type { DrizzleSyncAdapter, SyncAdapterConfig } from './config';
import type { DrizzleDialectHooks, SyncDatabaseLike } from './dialect';
import { createEntityStore } from './entityStore';
import { asDatabase, type TransactionRunner } from './internal';
import { createOperationLog } from './operationLog';
import { createServerOperationLog } from './serverOperationLog';

/**
 * Assembles the adapter both journal ports and the entity store over one host database.
 * `database` arrives erased (`unknown`) because the dialect packages keep that public shape;
 * `hooks` supplies the few statements whose spelling differs per dialect.
 */
export function createDrizzleSyncAdapterWithDatabase<Db, Dialect extends string>(
  database: unknown,
  config: SyncAdapterConfig<Table, Column>,
  dialect: Dialect,
  hooks: DrizzleDialectHooks<Db>,
): DrizzleSyncAdapter<Dialect> {
  const db = asDatabase<SyncDatabaseLike>(database);
  const transaction: TransactionRunner = async (fn) => {
    const result = await db.transaction(async (tx: unknown) => {
      return fn(tx as unknown as UnitOfWork);
    });
    return result as never;
  };

  const operationLog = createOperationLog(
    db,
    config.operationLog,
    config.scope,
    transaction,
    hooks,
  );
  const serverOperationLog = createServerOperationLog(
    db,
    config.operationLog,
    config.scope,
    transaction,
    hooks,
  );

  return {
    dialect,
    entityStore: (name) => {
      const table = config.tables[name];
      if (!table) {
        throw new Error(`${hooks.label}: entity '${name}' has no table.`);
      }
      return createEntityStore(db, table, config.entities?.[name], hooks);
    },
    operationLog,
    serverOperationLog,
    checkpoints: config.checkpoints ? createCheckpoints(db, config.checkpoints) : undefined,
    transaction: {
      run: <T>(fn: (uow: UnitOfWork) => Promise<T>): Promise<T> => transaction(fn),
    },
  };
}

/** Variant for hosts that keep the database inside the config object, as usual. */
export function createDrizzleSyncAdapter<Db, Dialect extends string>(
  config: SyncAdapterConfig<Table, Column>,
  dialect: Dialect,
  hooks: DrizzleDialectHooks<Db>,
): DrizzleSyncAdapter<Dialect> {
  return createDrizzleSyncAdapterWithDatabase(config.db, config, dialect, hooks);
}

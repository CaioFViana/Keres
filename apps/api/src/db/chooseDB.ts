import {
  createPostgresSyncAdapter,
  type PostgresSyncAdapter,
  type PostgresSyncAdapterConfig,
} from '@keres/charon-drizzle-postgres';
import {
  createSqliteSyncAdapter,
  type SqliteSyncAdapter,
  type SqliteSyncAdapterConfig,
} from '@keres/charon-drizzle-sqlite';
import { getTableColumns } from 'drizzle-orm';
import { DATABASE_DRIVER } from './dialect';
import { API_ENTITY_TABLES } from './entityTables';
import { db, type CompatibleDb } from './index';
import * as schema from './schema';

/**
 * The one place that picks the sync dialect.
 *
 * The API's schema is dialect-parameterized (`db/schema/columns.ts`), so the same declared
 * tables serve both drivers; what changes with `DATABASE_DRIVER` is only which sync adapter is
 * bound to them. Everything dialect-aware about sync lives here — the rest of the sync code
 * receives ports (`EntityStore`, `ServerOperationLogPort`, transactions) and imports no adapter.
 *
 * Pointing the driver at the other dialect swaps the adapter; `test/db/chooseDB.test.ts` proves
 * both selections build.
 */

export const databaseDialect = DATABASE_DRIVER;

export type SyncAdapter = SqliteSyncAdapter | PostgresSyncAdapter;

const operationLogColumns = {
  id: schema.operationLog.id,
  scopeId: schema.operationLog.storyId,
  userId: schema.operationLog.userId,
  operationVersion: schema.operationLog.operationVersion,
  operationType: schema.operationLog.operationType,
  entityType: schema.operationLog.entityType,
  entityId: schema.operationLog.entityId,
  payload: schema.operationLog.payload,
  createdAt: schema.operationLog.createdAt,
  entityVersion: schema.operationLog.entityVersion,
  clientOperationId: schema.operationLog.clientOperationId,
};

const scope = {
  table: schema.stories,
  id: schema.stories.id,
  lastOperationVersion: schema.stories.lastOperationVersion,
};

/**
 * Builds the sync adapter for the configured dialect over `database` (the API's own handle by
 * default). `naturalKeys` names each entity's duplicate-fold columns, as the handlers declare
 * them; entities without one simply have no twin lookup.
 */
export function createSyncAdapter(
  naturalKeys: Readonly<Record<string, readonly string[]>>,
  database: CompatibleDb = db,
): SyncAdapter {
  // The API schema names the scope column `storyId`; the adapters' generic default is
  // `scopeId`, so tables carrying the former say so through the column-name mapping.
  const entities = Object.fromEntries(
    Object.entries(API_ENTITY_TABLES).map(([name, table]) => [
      name,
      {
        naturalKey: naturalKeys[name] ?? [],
        columns:
          'storyId' in getTableColumns(table as never) ? { scopeId: 'storyId' } : undefined,
      },
    ]),
  );
  if (DATABASE_DRIVER === 'sqlite') {
    return createSqliteSyncAdapter({
      db: database,
      tables: API_ENTITY_TABLES as unknown as SqliteSyncAdapterConfig['tables'],
      operationLog: {
        table: schema.operationLog as unknown as SqliteSyncAdapterConfig['operationLog']['table'],
        columns:
          operationLogColumns as unknown as SqliteSyncAdapterConfig['operationLog']['columns'],
      },
      entities,
      scope: scope as unknown as SqliteSyncAdapterConfig['scope'],
    });
  }
  return createPostgresSyncAdapter({
    db: database,
    tables: API_ENTITY_TABLES as unknown as PostgresSyncAdapterConfig['tables'],
    operationLog: {
      table: schema.operationLog as unknown as PostgresSyncAdapterConfig['operationLog']['table'],
      columns:
        operationLogColumns as unknown as PostgresSyncAdapterConfig['operationLog']['columns'],
    },
    entities,
    scope: scope as unknown as PostgresSyncAdapterConfig['scope'],
  });
}

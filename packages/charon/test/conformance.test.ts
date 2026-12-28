import { describe, it } from 'vitest';
import {
  MemoryClientDatabase,
  MemoryEntityStore,
  MemoryServerOperationLog,
} from '../adapters/memory/index';
import type { Row } from '../registry/EntityDefinition';
import type { ServerLogEntry } from '../ports/ServerOperationLogPort';
import {
  checkClientDatabaseConformance,
  checkEntityStoreConformance,
  checkServerOperationLogConformance,
} from '../testing/conformance';

/**
 * The shared conformance suite over the in-memory reference adapters (Phase 6). The Drizzle
 * packages run the identical checks over their real databases.
 */

let entryCounter = 0;
const entry = (over: Partial<ServerLogEntry> = {}): ServerLogEntry => {
  const n = ++entryCounter;
  return {
    id: `log-${n}`,
    scopeId: 'scope-1',
    userId: 'user-1',
    operationType: 'create',
    entityType: 'Todo',
    entityId: `todo-${n}`,
    payload: { title: `Todo ${n}` },
    ...over,
  };
};

describe('memory adapter conformance', () => {
  it('passes the server operation log suite', async () => {
    await checkServerOperationLogConformance(async () => ({
      log: new MemoryServerOperationLog({ scopes: ['scope-1'] }),
      scopeId: 'scope-1',
      entry,
    }));
  });

  it('passes the entity store suite', async () => {
    await checkEntityStoreConformance(async () => {
      const store = new MemoryEntityStore({ naturalKey: ['name'] });
      return {
        store,
        scopeId: 'scope-1',
        row: (over: Partial<Row> & { id: string }): Row => ({
          scopeId: 'scope-1',
          name: 'Ada',
          version: 1,
          isDeleted: false,
          ...over,
        }),
      };
    });
  });

  it('passes the client database suite', async () => {
    await checkClientDatabaseConformance(async () => {
      const database = new MemoryClientDatabase({
        entities: ['Todo'],
        extrasEntityType: 'Favorite',
      });
      database.registerEntity('Favorite');
      return {
        database,
        scopeId: 'scope-1',
        fingerprintEntityType: 'Favorite',
        supportsCapabilities: true,
        seedScope: async () => {
          database.seedScope({ id: 'scope-1', userId: 'user-1' });
        },
        seedEntity: async (entityType, row) => {
          database.seedEntity(entityType, row);
        },
      };
    });
  });

  it('passes a client database smoke over the memory implementation', async () => {
    const database = new MemoryClientDatabase({ entities: ['Todo'] });
    database.seedScope({ id: 'scope-1', userId: 'user-1' });
    await database.appendRemote({
      scopeId: 'scope-1',
      userId: 'user-2',
      operationType: 'create',
      entityType: 'Todo',
      entityId: 'todo-1',
      payload: { id: 'todo-1', title: 'Remote' },
      serverOperationVersion: 4,
    });
    const rows = await database.readIncorporatedOperations('scope-1', 0);
    if (rows.length !== 1 || rows[0]?.serverOperationVersion !== 4) {
      throw new Error('memory client database did not retain the remote operation');
    }
  });
});

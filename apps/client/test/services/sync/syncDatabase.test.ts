/**
 * @jest-environment node
 */
import * as schema from '@/src/db/schema';
import {
  createSyncDatabase,
  databaseOf,
  type SyncDatabase,
} from '@/src/services/sync/syncDatabase';
import { seedLocalStory, TEST_STORY_ID } from '@/test/helpers/storyTestData';
import { createTestDatabase, type TestDatabase } from '@/test/helpers/testDb';

const STORY_ID = '01ARZ3NDEKTSV4RRFFQ69G5FAV';
const NOW = new Date('2026-08-10T12:00:00.000Z');

let database: TestDatabase;
let syncDatabase: SyncDatabase;

async function seedCharacter() {
  await database.db.insert(schema.characters).values({
    id: 'char-1',
    storyId: STORY_ID,
    name: 'Ana',
    createdAt: NOW,
    updatedAt: NOW,
    version: 1,
    isDeleted: false,
  } as never);
}

async function seedConflict(id: string, entityType: string, status = 'pending') {
  await database.db.insert(schema.syncConflicts).values({
    id,
    storyId: STORY_ID,
    entityType,
    entityId: entityType === 'Story' ? STORY_ID : 'char-1',
    reason: 'concurrent_edit',
    localOperationType: 'update',
    localOperationIds: '[]',
    localValues: '{}',
    status,
    detectedAt: NOW,
  } as never);
}

beforeEach(async () => {
  database = await createTestDatabase();
  syncDatabase = createSyncDatabase(database.db);
});

afterEach(() => database.close());

describe('SyncDatabase.readEntity', () => {
  it('reads a known entity row with and without a transaction', async () => {
    await seedCharacter();

    const direct = await syncDatabase.readEntity('Character', 'char-1');
    expect(direct?.name).toBe('Ana');

    const inTransaction = await syncDatabase.transaction((tx) =>
      syncDatabase.readEntity('Character', 'char-1', tx),
    );
    expect(inTransaction?.name).toBe('Ana');
  });

  it('returns undefined for an entity type with no table', async () => {
    await expect(syncDatabase.readEntity('NoSuchEntity', 'char-1')).resolves.toBeUndefined();
  });
});

describe('SyncDatabase.readPendingConflicts', () => {
  it('returns every pending conflict of the story when unfiltered', async () => {
    await seedConflict('story-conflict', 'Story');
    await seedConflict('char-conflict', 'Character');
    await seedConflict('closed-conflict', 'Character', 'resolved');

    const pending = await syncDatabase.readPendingConflicts(STORY_ID);

    expect(pending.map((conflict) => conflict.id).sort()).toEqual([
      'char-conflict',
      'story-conflict',
    ]);
  });
});

describe('SyncDatabase.anyOperationPending', () => {
  it('is false for no ids and for ids that are not queued', async () => {
    await expect(syncDatabase.anyOperationPending([])).resolves.toBe(false);
    await expect(syncDatabase.anyOperationPending(['missing-id'])).resolves.toBe(false);
  });
});

describe('writeEntityFields tombstone', () => {
  it('applies a same-version tombstone (the permission_revoked discard shape)', async () => {
    await seedCharacter();
    await syncDatabase.writeEntityFields('Character', 'char-1', {
      isDeleted: true,
      deletedAt: NOW,
      version: 1,
      updatedAt: NOW,
    });
    const row = await syncDatabase.readEntity('Character', 'char-1');
    expect(row?.isDeleted).toBe(true);
  });
});

describe('capability snapshot persistence', () => {
  it('round-trips capabilities and epoch through writeScopeSyncState/scope', async () => {
    await seedLocalStory(database);
    const capabilities = {
      role: 'custom:role-1',
      epoch: 7,
      read: { Tag: 'none' as const },
      write: { Character: true },
    };
    await syncDatabase.writeScopeSyncState(TEST_STORY_ID, {
      capabilities,
      capabilityEpoch: 7,
    });

    const state = await syncDatabase.scope(TEST_STORY_ID);
    expect(state?.capabilities).toEqual(capabilities);
    expect(state?.capabilityEpoch).toBe(7);
  });
});

describe('databaseOf', () => {
  it('prefers the database the context provides', () => {
    const provided = { story: jest.fn() } as never;
    const context = { database: () => provided } as never;

    expect(databaseOf(context)).toBe(provided);
  });

  it('defaults to a view over the context client', async () => {
    const context = { db: () => database.db } as never;
    const fallback = databaseOf(context);

    await expect(fallback.readEntity('NoSuchEntity', 'char-1')).resolves.toBeUndefined();
  });
});

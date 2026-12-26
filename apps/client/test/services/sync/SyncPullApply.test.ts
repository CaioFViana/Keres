/**
 * @jest-environment node
 */
import * as schema from '@/src/db/schema';
import { SyncPullApply } from '@/src/services/sync/SyncPullApply';
import { createSyncDatabase } from '@/src/services/sync/syncDatabase';
import { createTestDatabase, type TestDatabase } from '@/test/helpers/testDb';

const STORY_ID = '01ARZ3NDEKTSV4RRFFQ69G5FAV';
const NOW = new Date('2026-08-10T12:00:00.000Z');

let database: TestDatabase;
let pull: {
  isOwnEchoedOperation: jest.Mock;
  recordRemoteOperationLocally: jest.Mock;
  applyRemoteCreate: jest.Mock;
  applyRemoteDelete: jest.Mock;
  reconcileRemoteUpdate: jest.Mock;
  alignEchoedWholeRow: jest.Mock;
};
let handler: {
  setDb: jest.Mock;
  getById: jest.Mock;
  applyUpdate: jest.Mock;
};
let notifier: {
  protocolMismatch: jest.Mock;
  remoteUpdatesReceived: jest.Mock;
  remoteUpdatesFailed: jest.Mock;
  conflictsDetected: jest.Mock;
};
let events: { emit: jest.Mock };

function makeApply() {
  return new SyncPullApply({
    pull: pull as never,
    database: () => createSyncDatabase(database.db),
    getUnsyncedOperationsForEntity: async () => [],
    entityHandlers: new Map([['Character', handler as never]]),
    notifier: notifier as never,
    events: events as never,
  });
}

async function seedSyncedOperation(over: {
  id: string;
  operationVersion: number;
  serverOperationVersion: number;
  payload: string;
}) {
  await database.db.insert(schema.operationLogs).values({
    id: over.id,
    storyId: STORY_ID,
    userId: 'user-1',
    operationVersion: over.operationVersion,
    operationType: 'update',
    entityType: 'Character',
    entityId: 'char-1',
    payload: over.payload,
    createdAt: NOW,
    isSynced: true,
    serverOperationVersion: over.serverOperationVersion,
    conflictState: null,
  } as never);
}

const remoteUpdate = (over: Record<string, unknown> = {}) =>
  ({
    entity: 'Character',
    type: 'update',
    id: 'char-1',
    changes: { name: 'New' },
    version: 2,
    operationVersion: 5,
    operationId: 'srv-5',
    ...over,
  }) as never;

beforeEach(async () => {
  database = await createTestDatabase();
  pull = {
    isOwnEchoedOperation: jest.fn(async () => false),
    recordRemoteOperationLocally: jest.fn(async () => {}),
    applyRemoteCreate: jest.fn(async () => {}),
    applyRemoteDelete: jest.fn(async () => {}),
    reconcileRemoteUpdate: jest.fn(async () => ({ conflicted: false })),
    alignEchoedWholeRow: jest.fn(async () => {}),
  };
  handler = {
    setDb: jest.fn(),
    getById: jest.fn(async () => undefined),
    applyUpdate: jest.fn(async () => {}),
  };
  notifier = {
    protocolMismatch: jest.fn(),
    remoteUpdatesReceived: jest.fn(),
    remoteUpdatesFailed: jest.fn(),
    conflictsDetected: jest.fn(),
  };
  events = { emit: jest.fn() };
});

afterEach(() => database.close());

describe('SyncPullApply.applyBatch', () => {
  it('accepts an empty batch without touching the database', async () => {
    const markApplied = jest.fn();

    const result = await makeApply().applyBatch({
      db: database.db,
      storyId: STORY_ID,
      remoteUpdates: [],
      markApplied,
    });

    expect(result).toEqual({ blocked: false });
    expect(markApplied).not.toHaveBeenCalled();
    expect(handler.applyUpdate).not.toHaveBeenCalled();
  });

  it('skips a synced journal row whose payload cannot be described', async () => {
    await seedSyncedOperation({
      id: 'corrupt-op',
      operationVersion: 6,
      serverOperationVersion: 6,
      payload: 'not-json',
    });

    const result = await makeApply().applyBatch({
      db: database.db,
      storyId: STORY_ID,
      remoteUpdates: [remoteUpdate()],
      markApplied: jest.fn(),
    });

    expect(result).toEqual({ blocked: false });
    expect(handler.applyUpdate).toHaveBeenCalledTimes(1);
    expect(handler.applyUpdate.mock.calls[0][0].changes).toMatchObject({ name: 'New' });
  });

  it('applies a create whole when the row does not exist locally yet', async () => {
    await seedSyncedOperation({
      id: 'later-op',
      operationVersion: 6,
      serverOperationVersion: 6,
      payload: JSON.stringify({ name: 'Later', version: 3 }),
    });
    handler.getById.mockResolvedValue(undefined);

    const result = await makeApply().applyBatch({
      db: database.db,
      storyId: STORY_ID,
      remoteUpdates: [
        remoteUpdate({ type: 'create', data: { name: 'Old', title: 'T' }, changes: undefined }),
      ],
      markApplied: jest.fn(),
    });

    expect(result).toEqual({ blocked: false });
    expect(handler.getById).toHaveBeenCalledWith('char-1');
    expect(pull.applyRemoteCreate).toHaveBeenCalledTimes(1);
    expect(handler.applyUpdate).not.toHaveBeenCalled();
  });

  it('masks a create over an existing row down to the fields not superseded', async () => {
    await seedSyncedOperation({
      id: 'later-op',
      operationVersion: 6,
      serverOperationVersion: 6,
      payload: JSON.stringify({ name: 'Later', version: 3 }),
    });
    handler.getById.mockResolvedValue({ id: 'char-1', name: 'Later' });

    const result = await makeApply().applyBatch({
      db: database.db,
      storyId: STORY_ID,
      remoteUpdates: [
        remoteUpdate({ type: 'create', data: { name: 'Old', title: 'T' }, changes: undefined }),
      ],
      markApplied: jest.fn(),
    });

    expect(result).toEqual({ blocked: false });
    expect(handler.applyUpdate).toHaveBeenCalledTimes(1);
    const applied = handler.applyUpdate.mock.calls[0][0];
    expect(applied.type).toBe('update');
    expect(applied.changes).toEqual({ title: 'T' });
    expect(pull.applyRemoteCreate).not.toHaveBeenCalled();
  });

  it('applies an update that carries no id', async () => {
    const result = await makeApply().applyBatch({
      db: database.db,
      storyId: STORY_ID,
      remoteUpdates: [remoteUpdate({ id: undefined })],
      markApplied: jest.fn(),
    });

    expect(result).toEqual({ blocked: false });
    expect(handler.applyUpdate).toHaveBeenCalledTimes(1);
  });

  it('aligns an echoed update with no id and no incorporated history', async () => {
    pull.isOwnEchoedOperation.mockResolvedValue(true);
    const markApplied = jest.fn();

    const result = await makeApply().applyBatch({
      db: database.db,
      storyId: STORY_ID,
      remoteUpdates: [remoteUpdate({ id: undefined })],
      markApplied,
    });

    expect(result).toEqual({ blocked: false });
    expect(pull.alignEchoedWholeRow).toHaveBeenCalledTimes(1);
    expect(markApplied).toHaveBeenCalledTimes(1);
    expect(handler.applyUpdate).not.toHaveBeenCalled();
  });

  it('applies a remote delete inside the apply transaction', async () => {
    const result = await makeApply().applyBatch({
      db: database.db,
      storyId: STORY_ID,
      remoteUpdates: [remoteUpdate({ type: 'delete', data: { version: 2 }, changes: undefined })],
      markApplied: jest.fn(),
    });

    expect(result).toEqual({ blocked: false });
    expect(pull.applyRemoteDelete).toHaveBeenCalledTimes(1);
    expect(pull.applyRemoteDelete.mock.calls[0][2]).toBeDefined();
    expect(pull.recordRemoteOperationLocally).toHaveBeenCalledTimes(1);
  });

  it('resets the generic apply state without throwing', () => {
    expect(() => makeApply().reset()).not.toThrow();
  });
});

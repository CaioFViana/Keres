import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createConflictCoordinator,
  type ConflictCoordinatorService,
} from '../client/ConflictCoordinator';
import { FakeDatabase, FakeEvents, fakeLogger } from './fakes';

describe('ConflictCoordinator', () => {
  let database: FakeDatabase;
  let events: FakeEvents;
  let coordinator: ConflictCoordinatorService;
  let landRoutePath: ReturnType<typeof vi.fn>;

  const seedOp = (id: string, over: { entityId?: string; operationType?: string } = {}) =>
    database.seedOperation({
      id,
      entityType: 'Chapter',
      entityId: over.entityId ?? 'chapter-1',
      operationType: over.operationType ?? 'update',
      payload: JSON.stringify({ version: 3, title: 'Mine' }),
    });

  beforeEach(() => {
    database = new FakeDatabase();
    database.seedScope({ id: 'story-1', userId: 'user-1' });
    database.seedEntity('Chapter', { id: 'chapter-1', title: 'Mine', version: 3 });
    database.seedEntity('Scene', { id: 'scene-1', title: 'Mine', rank: 'm', version: 3 });
    events = new FakeEvents();
    landRoutePath = vi.fn(async () => {});
    coordinator = createConflictCoordinator({
      store: database,
      database: () => database,
      events,
      logger: fakeLogger,
      newId: () => `conflict-${Math.random().toString(36).slice(2, 8)}`,
      arranged: { Scene: { positionField: 'index', containerFields: ['chapterId'] } },
      isRoutePathConflict: (conflict) =>
        conflict.entityType === 'Route' && Array.isArray(conflict.localValues.steps),
      landRoutePath: landRoutePath as never,
    });
  });

  const record = (
    over: Partial<Parameters<ConflictCoordinatorService['recordConflict']>[0]> = {},
  ) =>
    coordinator.recordConflict({
      scopeId: 'story-1',
      entityType: 'Chapter',
      entityId: 'chapter-1',
      reason: 'concurrent_edit',
      localOperationType: 'update',
      localOperationIds: ['op-1'],
      localValues: { title: 'Mine' },
      serverValues: { title: 'Theirs', version: 5 },
      clientVersion: 2,
      serverVersion: 5,
      ...over,
    });

  it('records a conflict blocking its operations and maps pending rows', async () => {
    seedOp('op-1');
    await record();
    expect(database.journalRow('op-1')).toMatchObject({ conflictState: 'conflicted' });
    const pending = await coordinator.getPendingConflicts('story-1');
    expect(pending).toHaveLength(1);
    expect(pending[0]).toMatchObject({
      scopeId: 'story-1',
      entityType: 'Chapter',
      reason: 'concurrent_edit',
      localOperationIds: ['op-1'],
      contestedFields: ['title'],
      isDeletedOnServer: false,
      isLocalDelete: false,
    });
    expect(await coordinator.countPendingConflicts()).toBe(1);
    expect(await coordinator.getConflict(pending[0].id)).toMatchObject({ id: pending[0].id });
    expect(await coordinator.getConflict('missing')).toBeUndefined();
  });

  it('folds a second refusal into the open conflict instead of duplicating it', async () => {
    seedOp('op-1');
    seedOp('op-2');
    await record();
    await record({
      localOperationIds: ['op-2'],
      localValues: { name: 'Also mine' },
      serverValues: { title: 'Theirs', name: 'Server name', version: 6 },
      serverVersion: 6,
    });
    const pending = await coordinator.getPendingConflicts();
    expect(pending).toHaveLength(1);
    expect(pending[0].localOperationIds).toEqual(['op-1', 'op-2']);
    expect(pending[0].localValues).toMatchObject({ title: 'Mine', name: 'Also mine' });
    expect(pending[0].serverVersion).toBe(6);
  });

  it('refreshes the snapshot from later remote operations, ignoring stale ones', async () => {
    seedOp('op-1');
    await record();
    await coordinator.refreshServerSnapshot({
      scopeId: 'story-1',
      entityType: 'Chapter',
      entityId: 'chapter-1',
      serverValues: { name: 'Fresh' },
      serverVersion: 8,
    });
    let pending = await coordinator.getPendingConflicts();
    expect(pending[0].serverValues).toMatchObject({ title: 'Theirs', name: 'Fresh' });
    expect(pending[0].serverVersion).toBe(8);

    await coordinator.refreshServerSnapshot({
      scopeId: 'story-1',
      entityType: 'Chapter',
      entityId: 'chapter-1',
      serverValues: { name: 'Stale' },
      serverVersion: 4,
    });
    pending = await coordinator.getPendingConflicts();
    expect(pending[0].serverValues).toMatchObject({ name: 'Fresh' });
  });

  it('keep-local rebases the diverged values onto the server version', async () => {
    seedOp('op-1');
    await record();
    const [conflict] = await coordinator.getPendingConflicts();
    await coordinator.resolveKeepLocal(conflict.id);

    expect(database.conflicts[0]).toMatchObject({ status: 'resolved', resolution: 'keep_local' });
    expect(database.journalRow('op-1')).toMatchObject({ conflictState: 'abandoned' });
    const rebased = database.journal.filter((row) => row.id !== 'op-1' && !row.isSynced);
    expect(rebased).toHaveLength(1);
    expect(rebased[0].operationType).toBe('update');
    expect(JSON.parse(rebased[0].payload)).toMatchObject({ title: 'Mine', version: 6 });
    expect(database.entity('Chapter', 'chapter-1')).toMatchObject({ title: 'Mine', version: 6 });
    expect(events.emitted).toContainEqual(['sync_conflicts_changed', 'story-1']);
  });

  it('permission_revoked settles as a discard on keep-local: nothing is resent', async () => {
    seedOp('op-1');
    await record({ reason: 'permission_revoked', serverValues: null, serverVersion: null });
    const [conflict] = await coordinator.getPendingConflicts();
    await coordinator.resolveKeepLocal(conflict.id);

    expect(database.conflicts[0]).toMatchObject({ status: 'resolved', resolution: 'discard' });
    expect(database.journalRow('op-1')).toMatchObject({ conflictState: 'abandoned' });
    // No rebased operation was recorded for a resend, and the hidden row is gone locally.
    expect(database.journal.filter((row) => row.id !== 'op-1' && !row.isSynced)).toHaveLength(0);
    expect(database.entity('Chapter', 'chapter-1')).toMatchObject({ isDeleted: true });
  });

  it('permission_revoked with a readable snapshot accepts the server row whole', async () => {
    seedOp('op-1');
    await record({ reason: 'permission_revoked' });
    const [conflict] = await coordinator.getPendingConflicts();
    await coordinator.resolveKeepServer(conflict.id);

    expect(database.journalRow('op-1')).toMatchObject({ conflictState: 'abandoned' });
    expect(database.journal.filter((row) => row.id !== 'op-1' && !row.isSynced)).toHaveLength(0);
    expect(database.entity('Chapter', 'chapter-1')).toMatchObject({ title: 'Theirs', version: 5 });
  });

  it('keep-local with chosen values closes as a merge', async () => {
    seedOp('op-1');
    await record();
    const [conflict] = await coordinator.getPendingConflicts();
    await coordinator.resolveKeepLocal(conflict.id, { title: 'Chosen' });
    expect(database.conflicts[0]).toMatchObject({ resolution: 'merge' });
    expect(database.entity('Chapter', 'chapter-1')).toMatchObject({ title: 'Chosen' });
  });

  it('keep-server writes the snapshot, abandons the operations and closes', async () => {
    seedOp('op-1');
    await record();
    const [conflict] = await coordinator.getPendingConflicts();
    await coordinator.resolveKeepServer(conflict.id);
    expect(database.conflicts[0]).toMatchObject({ status: 'resolved', resolution: 'keep_server' });
    expect(database.journalRow('op-1')).toMatchObject({ conflictState: 'abandoned' });
    expect(database.entity('Chapter', 'chapter-1')).toMatchObject({ title: 'Theirs', version: 5 });
  });

  it('keep-server on a deleted-on-server conflict removes the row content', async () => {
    seedOp('op-1');
    await record({
      reason: 'deleted_on_server',
      serverValues: { title: 'Theirs', version: 6, isDeleted: true },
      serverVersion: 6,
    });
    const [conflict] = await coordinator.getPendingConflicts();
    await coordinator.resolveKeepServer(conflict.id);
    expect(database.entity('Chapter', 'chapter-1')).toMatchObject({ isDeleted: true, version: 6 });
  });

  it('dismiss abandons the operations and restores the server row', async () => {
    seedOp('op-1');
    await record();
    const [conflict] = await coordinator.getPendingConflicts();
    await coordinator.dismissConflict(conflict.id);
    expect(database.conflicts[0]).toMatchObject({ status: 'dismissed' });
    expect(database.journalRow('op-1')).toMatchObject({ conflictState: 'abandoned' });
    expect(database.entity('Chapter', 'chapter-1')).toMatchObject({ title: 'Theirs' });
  });

  it('discards an unpushable create keeping local, forgetting the row', async () => {
    seedOp('op-create', { operationType: 'create', entityId: 'chapter-new' });
    database.seedEntity('Chapter', { id: 'chapter-new', title: 'New', version: 1 });
    await coordinator.recordConflict({
      scopeId: 'story-1',
      entityType: 'Chapter',
      entityId: 'chapter-new',
      reason: 'validation',
      localOperationType: 'create',
      localOperationIds: ['op-create'],
      localValues: { title: 'New' },
      serverValues: null,
      message: 'invalid',
    });
    const [conflict] = await coordinator.getPendingConflicts();
    await coordinator.resolveKeepLocal(conflict.id);
    expect(database.conflicts[0]).toMatchObject({ status: 'resolved', resolution: 'discard' });
    expect(database.entity('Chapter', 'chapter-new')).toMatchObject({ isDeleted: true });
  });

  it('a folded update refusal does not demote a create conflict: discarding still forgets the row', async () => {
    seedOp('op-create', { operationType: 'create', entityId: 'chapter-new' });
    seedOp('op-update', { entityId: 'chapter-new' });
    database.seedEntity('Chapter', { id: 'chapter-new', title: 'Newer', version: 2 });
    await coordinator.recordConflict({
      scopeId: 'story-1',
      entityType: 'Chapter',
      entityId: 'chapter-new',
      reason: 'validation',
      localOperationType: 'create',
      localOperationIds: ['op-create'],
      localValues: { title: 'New' },
      serverValues: null,
      message: 'invalid',
    });
    await coordinator.recordConflict({
      scopeId: 'story-1',
      entityType: 'Chapter',
      entityId: 'chapter-new',
      reason: 'validation',
      localOperationType: 'update',
      localOperationIds: ['op-update'],
      localValues: { title: 'Newer' },
      serverValues: null,
      message: 'invalid again',
    });
    const [conflict] = await coordinator.getPendingConflicts();
    expect(conflict.localOperationType).toBe('create');
    await coordinator.resolveKeepLocal(conflict.id);
    expect(database.entity('Chapter', 'chapter-new')).toMatchObject({ isDeleted: true });
  });

  it('resolves a route-path conflict through the landing hook', async () => {
    database.registerEntity('Route');
    database.seedEntity('Route', { id: 'route-1', version: 2 });
    seedOp('op-route', { entityId: 'route-1' });
    (database.journalRow('op-route')! as unknown as { entityType: string }).entityType = 'Route';
    await coordinator.recordConflict({
      scopeId: 'story-1',
      entityType: 'Route',
      entityId: 'route-1',
      reason: 'concurrent_edit',
      localOperationType: 'update',
      localOperationIds: ['op-route'],
      localValues: { steps: [{ sceneId: 's1' }] },
      serverValues: { steps: [] },
      serverVersion: 4,
    });
    const [conflict] = await coordinator.getPendingConflicts();
    await coordinator.resolveKeepLocal(conflict.id);
    expect(database.conflicts[0]).toMatchObject({ status: 'resolved', resolution: 'keep_local' });
    expect(landRoutePath).toHaveBeenCalledTimes(1);
  });

  it('keep-server on a snapshot-less stale-base refusal releases the operations untouched', async () => {
    seedOp('op-1');
    await coordinator.recordConflict({
      scopeId: 'story-1',
      entityType: 'Chapter',
      entityId: 'chapter-1',
      reason: 'version_conflict',
      localOperationType: 'update',
      localOperationIds: ['op-1'],
      localValues: { title: 'Mine' },
      serverValues: null,
      serverVersion: null,
    });
    const [conflict] = await coordinator.getPendingConflicts();
    await coordinator.resolveKeepServer(conflict.id);
    expect(database.journalRow('op-1')).toMatchObject({ conflictState: null });
    expect(database.entity('Chapter', 'chapter-1')).toMatchObject({ title: 'Mine', version: 3 });
    expect(database.conflicts[0]).toMatchObject({ status: 'resolved' });
  });

  it('keep-server without a server snapshot tombstones the row at the next version', async () => {
    seedOp('op-1');
    await coordinator.recordConflict({
      scopeId: 'story-1',
      entityType: 'Chapter',
      entityId: 'chapter-1',
      reason: 'deleted_on_server',
      localOperationType: 'update',
      localOperationIds: ['op-1'],
      localValues: { title: 'Mine' },
      serverValues: null,
      serverVersion: 7,
    });
    const [conflict] = await coordinator.getPendingConflicts();
    await coordinator.resolveKeepServer(conflict.id);
    expect(database.entity('Chapter', 'chapter-1')).toMatchObject({ isDeleted: true, version: 8 });
  });

  it('keep-server carries uncontested local work forward as a rebased edit', async () => {
    seedOp('op-1');
    await coordinator.recordConflict({
      scopeId: 'story-1',
      entityType: 'Chapter',
      entityId: 'chapter-1',
      reason: 'concurrent_edit',
      localOperationType: 'update',
      localOperationIds: ['op-1'],
      localValues: { title: 'Mine', name: 'LocalName' },
      serverValues: { title: 'Theirs', version: 5 },
      serverVersion: 5,
    });
    const [conflict] = await coordinator.getPendingConflicts();
    await coordinator.resolveKeepServer(conflict.id);
    // The carried field lives in the rebased operation, not yet on the row.
    expect(database.entity('Chapter', 'chapter-1')).toMatchObject({ title: 'Theirs', version: 6 });
    expect(database.entity('Chapter', 'chapter-1')).not.toHaveProperty('name');
    const rebased = database.journal.filter((row) => row.id !== 'op-1' && !row.isSynced);
    expect(rebased).toHaveLength(1);
    expect(JSON.parse(rebased[0].payload)).toMatchObject({ name: 'LocalName', version: 6 });
  });

  it('keep-server strips snapshot bookkeeping and the derived position when writing', async () => {
    seedOp('op-1');
    (database.journalRow('op-1')! as unknown as { entityType: string }).entityType = 'Scene';
    (database.journalRow('op-1')! as unknown as { entityId: string }).entityId = 'scene-1';
    await coordinator.recordConflict({
      scopeId: 'story-1',
      entityType: 'Scene',
      entityId: 'scene-1',
      reason: 'concurrent_edit',
      localOperationType: 'update',
      localOperationIds: ['op-1'],
      localValues: { title: 'Mine' },
      serverValues: { title: 'Theirs', version: 5, asOf: 'x', positionAsOf: 3, index: 9 },
      serverVersion: 5,
    });
    const [conflict] = await coordinator.getPendingConflicts();
    await coordinator.resolveKeepServer(conflict.id);
    expect(database.entity('Scene', 'scene-1')).toMatchObject({ title: 'Theirs', version: 5 });
    expect(database.entity('Scene', 'scene-1')).not.toHaveProperty('asOf');
    expect(database.entity('Scene', 'scene-1')).not.toHaveProperty('index');
  });

  it('keep-server tolerates an entity with no local table', async () => {
    seedOp('op-1');
    await coordinator.recordConflict({
      scopeId: 'story-1',
      entityType: 'Widget',
      entityId: 'widget-1',
      reason: 'concurrent_edit',
      localOperationType: 'update',
      localOperationIds: ['op-1'],
      localValues: { title: 'Mine' },
      serverValues: { title: 'Theirs', version: 5 },
      serverVersion: 5,
    });
    const [conflict] = await coordinator.getPendingConflicts();
    await coordinator.resolveKeepServer(conflict.id);
    expect(database.conflicts[0]).toMatchObject({ status: 'resolved' });
  });

  it('keep-local on a both-sides-deleted conflict only aligns the tombstone', async () => {
    seedOp('op-del', { operationType: 'delete' });
    database.seedEntity('Chapter', { id: 'chapter-1', title: 'Mine', version: 4, isDeleted: true });
    await coordinator.recordConflict({
      scopeId: 'story-1',
      entityType: 'Chapter',
      entityId: 'chapter-1',
      reason: 'deleted_on_server',
      localOperationType: 'delete',
      localOperationIds: ['op-del'],
      localValues: { title: 'Mine' },
      serverValues: { title: 'Theirs', version: 6, isDeleted: true },
      serverVersion: 6,
    });
    const before = database.journal.length;
    const [conflict] = await coordinator.getPendingConflicts();
    await coordinator.resolveKeepLocal(conflict.id);
    expect(database.journal).toHaveLength(before);
    expect(database.entity('Chapter', 'chapter-1')).toMatchObject({ isDeleted: true, version: 6 });
  });

  it('keep-local on a local delete resends the edits and then the deletion', async () => {
    seedOp('op-del', { operationType: 'delete' });
    await coordinator.recordConflict({
      scopeId: 'story-1',
      entityType: 'Chapter',
      entityId: 'chapter-1',
      reason: 'edited_on_server',
      localOperationType: 'delete',
      localOperationIds: ['op-del'],
      localValues: { title: 'Mine' },
      serverValues: { title: 'Theirs', version: 5 },
      serverVersion: 5,
    });
    const [conflict] = await coordinator.getPendingConflicts();
    await coordinator.resolveKeepLocal(conflict.id);
    const appended = database.journal.filter((row) => row.id !== 'op-del');
    expect(appended.map((row) => row.operationType)).toEqual(['update', 'delete']);
    expect(database.entity('Chapter', 'chapter-1')).toMatchObject({ isDeleted: true });
  });

  it('keep-local on a not-found conflict resends as a create', async () => {
    seedOp('op-1');
    await coordinator.recordConflict({
      scopeId: 'story-1',
      entityType: 'Chapter',
      entityId: 'chapter-1',
      reason: 'not_found',
      localOperationType: 'update',
      localOperationIds: ['op-1'],
      localValues: { title: 'Mine' },
      serverValues: null,
      serverVersion: null,
    });
    const [conflict] = await coordinator.getPendingConflicts();
    await coordinator.resolveKeepLocal(conflict.id);
    const appended = database.journal.filter((row) => row.id !== 'op-1' && !row.isSynced);
    expect(appended).toHaveLength(1);
    expect(appended[0].operationType).toBe('create');
    expect(JSON.parse(appended[0].payload)).toMatchObject({ title: 'Mine', isDeleted: false });
    expect(database.entity('Chapter', 'chapter-1')).toMatchObject({ isDeleted: false, version: 1 });
  });

  it('discarding an unpushable local delete restores the live row', async () => {
    seedOp('op-del', { operationType: 'delete' });
    database.seedEntity('Chapter', { id: 'chapter-1', title: 'Mine', version: 4, isDeleted: true });
    await coordinator.recordConflict({
      scopeId: 'story-1',
      entityType: 'Chapter',
      entityId: 'chapter-1',
      reason: 'validation',
      localOperationType: 'delete',
      localOperationIds: ['op-del'],
      localValues: {},
      serverValues: null,
      message: 'invalid',
    });
    const [conflict] = await coordinator.getPendingConflicts();
    await coordinator.resolveKeepLocal(conflict.id);
    expect(database.conflicts[0]).toMatchObject({ resolution: 'discard' });
    expect(database.entity('Chapter', 'chapter-1')).toMatchObject({ isDeleted: false });
  });

  it('dismissing a route-path conflict closes it without landing', async () => {
    database.registerEntity('Route');
    database.seedEntity('Route', { id: 'route-1', version: 2 });
    seedOp('op-route', { entityId: 'route-1' });
    (database.journalRow('op-route')! as unknown as { entityType: string }).entityType = 'Route';
    await coordinator.recordConflict({
      scopeId: 'story-1',
      entityType: 'Route',
      entityId: 'route-1',
      reason: 'concurrent_edit',
      localOperationType: 'update',
      localOperationIds: ['op-route'],
      localValues: { steps: [{ sceneId: 's1' }] },
      serverValues: { steps: [] },
      serverVersion: 4,
    });
    const [conflict] = await coordinator.getPendingConflicts();
    await coordinator.dismissConflict(conflict.id);
    expect(database.conflicts[0]).toMatchObject({ status: 'dismissed' });
    expect(landRoutePath).not.toHaveBeenCalled();
  });

  it('keep-server on a route-path conflict closes without landing', async () => {
    database.registerEntity('Route');
    database.seedEntity('Route', { id: 'route-1', version: 2 });
    seedOp('op-route', { entityId: 'route-1' });
    (database.journalRow('op-route')! as unknown as { entityType: string }).entityType = 'Route';
    await coordinator.recordConflict({
      scopeId: 'story-1',
      entityType: 'Route',
      entityId: 'route-1',
      reason: 'concurrent_edit',
      localOperationType: 'update',
      localOperationIds: ['op-route'],
      localValues: { steps: [{ sceneId: 's1' }] },
      serverValues: { steps: [] },
      serverVersion: 4,
    });
    const [conflict] = await coordinator.getPendingConflicts();
    await coordinator.resolveKeepServer(conflict.id);
    expect(database.conflicts[0]).toMatchObject({ status: 'resolved', resolution: 'keep_server' });
    expect(landRoutePath).not.toHaveBeenCalled();
  });

  it('dismissing an unpushable local delete restores the row', async () => {
    seedOp('op-del', { operationType: 'delete' });
    database.seedEntity('Chapter', { id: 'chapter-1', title: 'Mine', version: 4, isDeleted: true });
    await coordinator.recordConflict({
      scopeId: 'story-1',
      entityType: 'Chapter',
      entityId: 'chapter-1',
      reason: 'validation',
      localOperationType: 'delete',
      localOperationIds: ['op-del'],
      localValues: {},
      serverValues: null,
      message: 'invalid',
    });
    const [conflict] = await coordinator.getPendingConflicts();
    await coordinator.dismissConflict(conflict.id);
    expect(database.conflicts[0]).toMatchObject({ status: 'dismissed' });
    expect(database.entity('Chapter', 'chapter-1')).toMatchObject({ isDeleted: false });
  });

  it('runs with the silent defaults when no logger, clock or route hooks are given', async () => {
    const bare = createConflictCoordinator({
      store: database,
      database: () => database,
      events,
      newId: () => 'conflict-bare',
    });
    seedOp('op-1');
    await bare.recordConflict({
      scopeId: 'story-1',
      entityType: 'Chapter',
      entityId: 'chapter-1',
      reason: 'concurrent_edit',
      localOperationType: 'update',
      localOperationIds: ['op-1'],
      localValues: { title: 'Mine' },
      serverValues: { title: 'Theirs', version: 5 },
      serverVersion: 5,
    });
    const [conflict] = await bare.getPendingConflicts();
    await bare.resolveKeepLocal(conflict.id);
    expect(database.conflicts[0]).toMatchObject({ status: 'resolved' });
  });

  it('resolves a route path without a landing hook', async () => {
    const bare = createConflictCoordinator({
      store: database,
      database: () => database,
      events,
      logger: fakeLogger,
      newId: () => 'conflict-route',
      isRoutePathConflict: () => true,
    });
    seedOp('op-1');
    await bare.recordConflict({
      scopeId: 'story-1',
      entityType: 'Chapter',
      entityId: 'chapter-1',
      reason: 'concurrent_edit',
      localOperationType: 'update',
      localOperationIds: ['op-1'],
      localValues: { title: 'Mine' },
      serverValues: { title: 'Theirs', version: 5 },
      serverVersion: 5,
    });
    const [conflict] = await bare.getPendingConflicts();
    await expect(bare.resolveKeepLocal(conflict.id)).resolves.toBeUndefined();
    expect(database.conflicts[0]).toMatchObject({ status: 'resolved', resolution: 'keep_local' });
  });

  it('abandons the route-path decision silently when the conflict vanished inside the lock', async () => {
    database.registerEntity('Route');
    seedOp('op-route', { entityId: 'route-1' });
    (database.journalRow('op-route')! as unknown as { entityType: string }).entityType = 'Route';
    await coordinator.recordConflict({
      scopeId: 'story-1',
      entityType: 'Route',
      entityId: 'route-1',
      reason: 'concurrent_edit',
      localOperationType: 'update',
      localOperationIds: ['op-route'],
      localValues: { steps: [{ sceneId: 's1' }] },
      serverValues: { steps: [] },
      serverVersion: 4,
    });
    const [conflict] = await coordinator.getPendingConflicts();
    const original = database.getById.bind(database);
    let reads = 0;
    vi.spyOn(database, 'getById').mockImplementation(async (id: string) =>
      ++reads === 1 ? original(id) : undefined,
    );
    await expect(coordinator.resolveKeepLocal(conflict.id)).resolves.toBeUndefined();
    expect(landRoutePath).not.toHaveBeenCalled();
  });

  it('keep-server with no local operations and no server version falls back through the snapshot', async () => {
    await coordinator.recordConflict({
      scopeId: 'story-1',
      entityType: 'Chapter',
      entityId: 'chapter-1',
      reason: 'concurrent_edit',
      localOperationType: 'update',
      localOperationIds: [],
      localValues: { title: 'Mine' },
      serverValues: { title: 'Theirs', version: 4 },
      serverVersion: null,
    });
    const [conflict] = await coordinator.getPendingConflicts();
    await coordinator.resolveKeepServer(conflict.id);
    expect(database.entity('Chapter', 'chapter-1')).toMatchObject({ title: 'Theirs', version: 4 });

    seedOp('op-2');
    await coordinator.recordConflict({
      scopeId: 'story-1',
      entityType: 'Chapter',
      entityId: 'chapter-1',
      reason: 'concurrent_edit',
      localOperationType: 'update',
      localOperationIds: ['op-2'],
      localValues: { title: 'Mine' },
      serverValues: { title: 'Theirs2' },
      serverVersion: null,
    });
    const [second] = await coordinator.getPendingConflicts();
    await coordinator.resolveKeepServer(second.id);
    expect(database.entity('Chapter', 'chapter-1')).toMatchObject({ title: 'Theirs2', version: 1 });
  });

  it('keep-server tombstones at version one when neither version is known', async () => {
    seedOp('op-1');
    await coordinator.recordConflict({
      scopeId: 'story-1',
      entityType: 'Chapter',
      entityId: 'chapter-1',
      reason: 'deleted_on_server',
      localOperationType: 'update',
      localOperationIds: ['op-1'],
      localValues: { title: 'Mine' },
      serverValues: null,
      serverVersion: null,
    });
    const [conflict] = await coordinator.getPendingConflicts();
    await coordinator.resolveKeepServer(conflict.id);
    expect(database.entity('Chapter', 'chapter-1')).toMatchObject({ isDeleted: true, version: 1 });
  });

  it('keep-server revives a locally deleted row the server still holds', async () => {
    seedOp('op-del', { operationType: 'delete' });
    database.seedEntity('Chapter', { id: 'chapter-1', title: 'Mine', version: 4, isDeleted: true });
    await coordinator.recordConflict({
      scopeId: 'story-1',
      entityType: 'Chapter',
      entityId: 'chapter-1',
      reason: 'concurrent_edit',
      localOperationType: 'delete',
      localOperationIds: ['op-del'],
      localValues: {},
      serverValues: { title: 'Theirs', version: 5 },
      serverVersion: 5,
    });
    const [conflict] = await coordinator.getPendingConflicts();
    await coordinator.resolveKeepServer(conflict.id);
    expect(database.entity('Chapter', 'chapter-1')).toMatchObject({
      title: 'Theirs',
      isDeleted: false,
      deletedAt: null,
      version: 5,
    });
  });

  it('keep-local aligning a both-sides-deleted conflict without a snapshot writes only the tombstone', async () => {
    seedOp('op-del', { operationType: 'delete' });
    await coordinator.recordConflict({
      scopeId: 'story-1',
      entityType: 'Chapter',
      entityId: 'chapter-1',
      reason: 'deleted_on_server',
      localOperationType: 'delete',
      localOperationIds: ['op-del'],
      localValues: {},
      serverValues: null,
      serverVersion: 6,
    });
    const before = database.journal.length;
    const [conflict] = await coordinator.getPendingConflicts();
    await coordinator.resolveKeepLocal(conflict.id);
    expect(database.journal).toHaveLength(before);
    expect(database.entity('Chapter', 'chapter-1')).toMatchObject({ isDeleted: true, version: 6 });
  });

  it('keep-local on a local delete with only bookkeeping values resends just the deletion', async () => {
    seedOp('op-del', { operationType: 'delete' });
    await coordinator.recordConflict({
      scopeId: 'story-1',
      entityType: 'Chapter',
      entityId: 'chapter-1',
      reason: 'edited_on_server',
      localOperationType: 'delete',
      localOperationIds: ['op-del'],
      localValues: { version: 4 },
      serverValues: { title: 'Theirs', version: 5 },
      serverVersion: 5,
    });
    const [conflict] = await coordinator.getPendingConflicts();
    await coordinator.resolveKeepLocal(conflict.id);
    const appended = database.journal.filter((row) => row.id !== 'op-del' && !row.isSynced);
    expect(appended.map((row) => row.operationType)).toEqual(['delete']);
    expect(JSON.parse(appended[0].payload)).toMatchObject({ version: 6 });
  });

  it('keep-local recreating a missing row records only the chosen values', async () => {
    seedOp('op-1');
    database.entities.get('Chapter')!.delete('chapter-1');
    await coordinator.recordConflict({
      scopeId: 'story-1',
      entityType: 'Chapter',
      entityId: 'chapter-1',
      reason: 'not_found',
      localOperationType: 'update',
      localOperationIds: ['op-1'],
      localValues: { title: 'Mine' },
      serverValues: null,
      serverVersion: null,
    });
    const [conflict] = await coordinator.getPendingConflicts();
    await coordinator.resolveKeepLocal(conflict.id);
    const appended = database.journal.filter((row) => row.id !== 'op-1' && !row.isSynced);
    expect(appended).toHaveLength(1);
    expect(JSON.parse(appended[0].payload)).toMatchObject({ title: 'Mine', isDeleted: false });
  });

  it('keep-local with values already on the server records nothing and aligns the version', async () => {
    seedOp('op-1');
    await coordinator.recordConflict({
      scopeId: 'story-1',
      entityType: 'Chapter',
      entityId: 'chapter-1',
      reason: 'concurrent_edit',
      localOperationType: 'update',
      localOperationIds: ['op-1'],
      localValues: { title: 'Theirs' },
      serverValues: { title: 'Theirs', version: 5 },
      serverVersion: 5,
    });
    const before = database.journal.length;
    const [conflict] = await coordinator.getPendingConflicts();
    await coordinator.resolveKeepLocal(conflict.id);
    expect(database.journal).toHaveLength(before);
    expect(database.entity('Chapter', 'chapter-1')).toMatchObject({ title: 'Theirs', version: 5 });
  });

  it('a stale refusal folded into an open conflict contributes only its operations', async () => {
    seedOp('op-1');
    seedOp('op-2');
    await coordinator.recordConflict({
      scopeId: 'story-1',
      entityType: 'Chapter',
      entityId: 'chapter-1',
      reason: 'concurrent_edit',
      localOperationType: 'update',
      localOperationIds: ['op-1'],
      localValues: { title: 'Mine' },
      serverValues: { title: 'Theirs', version: 8 },
      clientVersion: 2,
      serverVersion: 8,
      message: 'original',
    });
    await coordinator.recordConflict({
      scopeId: 'story-1',
      entityType: 'Chapter',
      entityId: 'chapter-1',
      reason: 'edited_on_server',
      localOperationType: 'delete',
      localOperationIds: ['op-2'],
      localValues: { name: 'Mine too' },
      serverValues: { title: 'Old', version: 3 },
      clientVersion: 9,
      serverVersion: 3,
      message: 'stale',
    });
    const pending = await coordinator.getPendingConflicts();
    expect(pending).toHaveLength(1);
    expect(pending[0]).toMatchObject({
      reason: 'concurrent_edit',
      localOperationType: 'update',
      clientVersion: 2,
      serverVersion: 8,
      message: 'original',
    });
    expect(pending[0].serverValues).toMatchObject({ title: 'Theirs' });
    expect(pending[0].localOperationIds).toEqual(['op-1', 'op-2']);
    expect(pending[0].localValues).toMatchObject({ name: 'Mine too' });
  });

  it('a validation refusal folded into an open conflict keeps the open snapshot', async () => {
    seedOp('op-1');
    seedOp('op-2');
    await record();
    await coordinator.recordConflict({
      scopeId: 'story-1',
      entityType: 'Chapter',
      entityId: 'chapter-1',
      reason: 'validation',
      localOperationType: 'update',
      localOperationIds: ['op-2'],
      localValues: { name: 'Quarantined' },
      serverValues: null,
      clientVersion: null,
      serverVersion: null,
    });
    const pending = await coordinator.getPendingConflicts();
    expect(pending).toHaveLength(1);
    expect(pending[0]).toMatchObject({
      reason: 'concurrent_edit',
      clientVersion: 2,
      serverVersion: 5,
    });
    expect(pending[0].serverValues).toMatchObject({ title: 'Theirs' });
    expect(pending[0].localValues).toMatchObject({ name: 'Quarantined' });
  });

  it('a fresh fold without client version or message keeps the open ones', async () => {
    seedOp('op-1');
    seedOp('op-2');
    await coordinator.recordConflict({
      scopeId: 'story-1',
      entityType: 'Chapter',
      entityId: 'chapter-1',
      reason: 'concurrent_edit',
      localOperationType: 'update',
      localOperationIds: ['op-1'],
      localValues: { title: 'Mine' },
      serverValues: { title: 'Theirs', version: 5 },
      clientVersion: 2,
      serverVersion: 5,
      message: 'original',
    });
    await coordinator.recordConflict({
      scopeId: 'story-1',
      entityType: 'Chapter',
      entityId: 'chapter-1',
      reason: 'concurrent_edit',
      localOperationType: 'update',
      localOperationIds: ['op-2'],
      localValues: { name: 'Also mine' },
      serverValues: { title: 'Theirs', version: 6 },
      clientVersion: null,
      serverVersion: 6,
    });
    const pending = await coordinator.getPendingConflicts();
    expect(pending).toHaveLength(1);
    expect(pending[0]).toMatchObject({ clientVersion: 2, serverVersion: 6, message: 'original' });
  });

  it('refreshing a snapshot-less validation conflict leaves it untouched', async () => {
    seedOp('op-1');
    await coordinator.recordConflict({
      scopeId: 'story-1',
      entityType: 'Chapter',
      entityId: 'chapter-1',
      reason: 'validation',
      localOperationType: 'update',
      localOperationIds: ['op-1'],
      localValues: { title: 'Mine' },
      serverValues: null,
      serverVersion: null,
      message: 'invalid',
    });
    await coordinator.refreshServerSnapshot({
      scopeId: 'story-1',
      entityType: 'Chapter',
      entityId: 'chapter-1',
      serverValues: { title: 'Server' },
      serverVersion: 9,
    });
    const pending = await coordinator.getPendingConflicts();
    expect(pending[0].serverValues).toBeNull();
  });

  it('keep-server on an unpushable create discards it and forgets the row', async () => {
    seedOp('op-1', { operationType: 'create' });
    await coordinator.recordConflict({
      scopeId: 'story-1',
      entityType: 'Chapter',
      entityId: 'chapter-1',
      reason: 'validation',
      localOperationType: 'create',
      localOperationIds: ['op-1'],
      localValues: { title: 'Mine' },
      serverValues: null,
      serverVersion: null,
      message: 'invalid',
    });
    const [conflict] = await coordinator.getPendingConflicts();
    await coordinator.resolveKeepServer(conflict.id);
    expect(database.conflicts[0]).toMatchObject({ status: 'resolved', resolution: 'discard' });
    expect(database.entity('Chapter', 'chapter-1')).toMatchObject({ isDeleted: true, version: 1 });
    expect(database.journalRow('op-1')).toMatchObject({ conflictState: 'abandoned' });
  });

  it('dismissing an unpushable delete without a local row restores nothing and does not throw', async () => {
    seedOp('op-del', { operationType: 'delete' });
    database.entities.get('Chapter')!.delete('chapter-1');
    await coordinator.recordConflict({
      scopeId: 'story-1',
      entityType: 'Chapter',
      entityId: 'chapter-1',
      reason: 'validation',
      localOperationType: 'delete',
      localOperationIds: ['op-del'],
      localValues: {},
      serverValues: null,
      message: 'invalid',
    });
    const [conflict] = await coordinator.getPendingConflicts();
    await expect(coordinator.dismissConflict(conflict.id)).resolves.toBeUndefined();
    expect(database.conflicts[0]).toMatchObject({ status: 'dismissed' });
  });

  it('dismissing an unpushable update abandons it without touching the row', async () => {
    seedOp('op-1');
    await coordinator.recordConflict({
      scopeId: 'story-1',
      entityType: 'Chapter',
      entityId: 'chapter-1',
      reason: 'validation',
      localOperationType: 'update',
      localOperationIds: ['op-1'],
      localValues: { title: 'Mine' },
      serverValues: null,
      message: 'invalid',
    });
    const [conflict] = await coordinator.getPendingConflicts();
    await coordinator.dismissConflict(conflict.id);
    expect(database.journalRow('op-1')).toMatchObject({ conflictState: 'abandoned' });
    expect(database.entity('Chapter', 'chapter-1')).toMatchObject({ title: 'Mine', version: 3 });
  });

  it('ignores resolutions for a conflict that is no longer pending', async () => {
    seedOp('op-1');
    await record();
    const [conflict] = await coordinator.getPendingConflicts();
    await coordinator.resolveKeepServer(conflict.id);
    await coordinator.resolveKeepLocal(conflict.id);
    await coordinator.dismissConflict('missing');
    expect(database.conflicts).toHaveLength(1);
  });
});

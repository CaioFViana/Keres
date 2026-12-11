import { describe, expect, it } from 'vitest';
import {
  isFoldableDuplicate,
  onlyMoves,
  onlyPlaces,
  withRankProtocol,
  withoutDerivedPosition,
  type ArrangedMap,
} from '../index.js';
import { foldServerSnapshot, parseJson, SNAPSHOT_BOOKKEEPING } from '../core/conflictSnapshot.js';
import { silentClientSyncLogger } from '../client/ClientSyncContext.js';
import {
  createStillOnItsWay,
  inSettlingOrder,
  onlyMissingReference,
  waitingOperationIds,
} from '../client/PushRefusals.js';
import type { LocalOperationRow } from '../ports/ClientDatabasePort.js';
import type { SyncConflict } from '../protocol/SyncResults.js';

const arranged: ArrangedMap = {
  Scene: { positionField: 'index', containerFields: ['chapterId'] },
};

describe('arranged helpers', () => {
  it('strips the derived position only for arranged entities', () => {
    expect(withoutDerivedPosition('Scene', { index: 3, name: 'A' }, arranged)).toEqual({
      name: 'A',
    });
    expect(withoutDerivedPosition('Scene', { name: 'A' }, arranged)).toEqual({ name: 'A' });
    expect(withoutDerivedPosition('Note', { index: 3 }, arranged)).toEqual({ index: 3 });
    expect(withoutDerivedPosition('Scene', { index: 3 })).toEqual({ index: 3 });
  });

  it('classifies placement-only and move-only values', () => {
    expect(onlyPlaces('Scene', { rank: 'a', chapterId: 'c1', version: 2 }, arranged)).toBe(true);
    expect(onlyPlaces('Scene', { name: 'A' }, arranged)).toBe(false);
    expect(onlyMoves('Scene', { rank: 'a' }, arranged)).toBe(true);
    expect(onlyMoves('Scene', { rank: 'a', name: 'A' }, arranged)).toBe(false);
    expect(onlyMoves('Note', { rank: 'a' }, arranged)).toBe(false);
  });

  it('drops the derived position from an update of an arranged row', () => {
    const update = { entity: 'Scene', type: 'update', changes: { index: 1, name: 'B' } };
    expect(withRankProtocol(update, arranged).changes).toEqual({ name: 'B' });
    expect(withRankProtocol({ ...update, entity: 'Note' }, arranged)).toEqual({
      ...update,
      entity: 'Note',
    });
    expect(withRankProtocol({ ...update, type: 'create' }, arranged).changes).toEqual({
      index: 1,
      name: 'B',
    });
    expect(
      withRankProtocol({ entity: 'Scene', type: 'update', changes: undefined }, arranged).changes,
    ).toEqual({});
  });
});

describe('conflict snapshot helpers', () => {
  it('parses JSON with a fallback', () => {
    expect(parseJson('{"a":1}', {})).toEqual({ a: 1 });
    expect(parseJson(null, {})).toEqual({});
    expect(parseJson('broken', { x: 1 })).toEqual({ x: 1 });
  });

  it('keeps the snapshot bookkeeping set stable', () => {
    expect(SNAPSHOT_BOOKKEEPING.has('storyId')).toBe(true);
    expect(SNAPSHOT_BOOKKEEPING.has('title')).toBe(false);
  });

  it('folds newer snapshots over older and rejects stale ones', () => {
    const existing = { serverValues: '{"a":1,"b":2}', serverVersion: 5 };
    expect(foldServerSnapshot(existing, undefined, 9)).toEqual({
      serverValues: '{"a":1,"b":2}',
      serverVersion: 5,
      stale: false,
    });
    expect(foldServerSnapshot(existing, null, 6)).toEqual({
      serverValues: null,
      serverVersion: 6,
      stale: false,
    });
    expect(foldServerSnapshot(existing, { b: 3 }, 4).stale).toBe(true);
    expect(foldServerSnapshot(existing, { b: 3 }, 9)).toEqual({
      serverValues: '{"a":1,"b":3}',
      serverVersion: 9,
      stale: false,
    });
    expect(foldServerSnapshot(existing, { b: 3 }, undefined).serverVersion).toBe(5);
    expect(foldServerSnapshot({ serverValues: null, serverVersion: null }, { b: 3 }, 2)).toEqual({
      serverValues: '{"b":3}',
      serverVersion: 2,
      stale: false,
    });
  });
});

const conflict = (over: Partial<SyncConflict>): SyncConflict =>
  ({
    entity: 'Chapter',
    entityId: 'ch-1',
    type: 'update',
    reason: 'version_conflict',
    message: '',
    ...over,
  }) as SyncConflict;

const row = (over: Partial<LocalOperationRow>): LocalOperationRow =>
  ({
    id: 'op-1',
    storyId: 'story-1',
    userId: 'user-1',
    operationVersion: 1,
    operationType: 'create',
    entityType: 'Chapter',
    entityId: 'ch-1',
    payload: '{}',
    createdAt: new Date(),
    isSynced: false,
    serverOperationVersion: null,
    conflictState: null,
    ...over,
  }) as LocalOperationRow;

describe('push refusals', () => {
  it('detects foldable duplicates and missing references', () => {
    expect(
      isFoldableDuplicate(
        conflict({ reason: 'duplicate', serverEntity: { id: 'twin-1' }, entityId: 'ch-1' }),
      ),
    ).toBe(true);
    expect(isFoldableDuplicate(conflict({ reason: 'duplicate', entityId: 'ch-1' }))).toBe(false);
    expect(
      isFoldableDuplicate(
        conflict({ reason: 'duplicate', serverEntity: { id: 'ch-1' }, entityId: 'ch-1' }),
      ),
    ).toBe(false);
    expect(onlyMissingReference([conflict({ reason: 'referenced_entity_deleted' })])).toBe(true);
    expect(onlyMissingReference([conflict({})])).toBe(false);
  });

  it('settles duplicates first and missing references last', () => {
    const missing = {
      entityType: 'Note',
      entityId: 'n1',
      group: [conflict({ reason: 'referenced_entity_deleted' })],
    };
    const duplicate = {
      entityType: 'Tag',
      entityId: 't1',
      group: [conflict({ reason: 'duplicate', serverEntity: { id: 'twin' }, entityId: 't1' })],
    };
    const plain = { entityType: 'Chapter', entityId: 'c1', group: [conflict({})] };
    expect(inSettlingOrder([missing, plain, duplicate]).map((entry) => entry.entityType)).toEqual([
      'Tag',
      'Chapter',
      'Note',
    ]);
  });

  it('collects waiting operation ids only from missing-reference refusals', () => {
    const waiting = waitingOperationIds([
      conflict({ reason: 'referenced_entity_deleted', clientOperationId: 'op-9' }),
      conflict({ reason: 'referenced_entity_deleted' }),
      conflict({ reason: 'version_conflict', clientOperationId: 'op-1' }),
    ]);
    expect([...waiting]).toEqual(['op-9']);
  });

  it('sees a still-queued create from the same push', async () => {
    const database = {
      anyOperationPending: (ids: readonly string[]) => Promise.resolve(ids.includes('op-2')),
    };
    const pushed = [row({ id: 'op-1' }), row({ id: 'op-2', entityId: 'ch-2' })];
    expect(await createStillOnItsWay(database, pushed, 'Chapter', 'ch-1', new Set())).toBe(true);
    expect(await createStillOnItsWay(database, pushed, 'Chapter', 'ch-1', new Set(['op-2']))).toBe(
      false,
    );
    expect(await createStillOnItsWay(database, [], 'Chapter', 'ch-1', new Set())).toBe(false);
  });
});

describe('silent client logger', () => {
  it('swallows every level', () => {
    expect(() => {
      silentClientSyncLogger.debug('x');
      silentClientSyncLogger.warn('x');
      silentClientSyncLogger.error('x');
    }).not.toThrow();
  });
});

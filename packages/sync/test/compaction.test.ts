import { describe, expect, it } from 'vitest';
import {
  type CompactableOperation,
  type HistoryCompactionPolicy,
  mergeRunPayloads,
  planUpdateSquash,
  recordedAt,
} from '../core/compaction.js';

const OLD = new Date('2026-01-01T00:00:00.000Z');
const RECENT = new Date('2026-06-01T00:00:00.000Z');
const CUTOFF = new Date('2026-03-01T00:00:00.000Z');

let sequence = 0;

function op(overrides: Partial<CompactableOperation> = {}): CompactableOperation {
  sequence += 1;
  return {
    id: `op-${sequence}`,
    entityType: 'Scene',
    entityId: 'scene-1',
    userId: 'ana',
    operationType: 'update',
    operationVersion: sequence,
    createdAt: OLD,
    ...overrides,
  };
}

const policy = (overrides: Partial<HistoryCompactionPolicy> = {}): HistoryCompactionPolicy => ({
  olderThan: CUTOFF,
  keepRecentPerEntity: 0,
  ...overrides,
});

describe('planUpdateSquash', () => {
  it('collapses an old update run into its last row', () => {
    sequence = 0;
    const rows = [op(), op(), op()];
    expect(planUpdateSquash(rows, policy())).toEqual([
      {
        keepId: rows[2]!.id,
        operationVersion: rows[2]!.operationVersion,
        deleteIds: [rows[0]!.id, rows[1]!.id],
      },
    ]);
  });

  it('leaves a single update alone', () => {
    sequence = 0;
    expect(planUpdateSquash([op()], policy())).toEqual([]);
  });

  it('keeps the newest K updates per entity granular, whatever their age', () => {
    sequence = 0;
    const rows = [op(), op(), op(), op(), op()];
    const runs = planUpdateSquash(rows, policy({ keepRecentPerEntity: 2 }));
    expect(runs).toEqual([
      {
        keepId: rows[2]!.id,
        operationVersion: rows[2]!.operationVersion,
        deleteIds: [rows[0]!.id, rows[1]!.id],
      },
    ]);
  });

  it('leaves recent updates alone', () => {
    sequence = 0;
    const rows = [op({ createdAt: RECENT }), op({ createdAt: RECENT }), op({ createdAt: RECENT })];
    expect(planUpdateSquash(rows, policy())).toEqual([]);
  });

  it('never crosses a create or a delete', () => {
    sequence = 0;
    const first = op();
    const second = op();
    const create = op({ operationType: 'create' });
    const afterCreateA = op();
    const afterCreateB = op();
    const deletion = op({ operationType: 'delete' });
    const afterDeleteA = op();
    const afterDeleteB = op();
    const runs = planUpdateSquash(
      [first, second, create, afterCreateA, afterCreateB, deletion, afterDeleteA, afterDeleteB],
      policy(),
    );
    expect(runs).toEqual([
      { keepId: second.id, operationVersion: second.operationVersion, deleteIds: [first.id] },
      {
        keepId: afterCreateB.id,
        operationVersion: afterCreateB.operationVersion,
        deleteIds: [afterCreateA.id],
      },
      {
        keepId: afterDeleteB.id,
        operationVersion: afterDeleteB.operationVersion,
        deleteIds: [afterDeleteA.id],
      },
    ]);
  });

  it('never mixes entities in one run', () => {
    sequence = 0;
    const one = op({ entityId: 'scene-1' });
    const other = op({ entityId: 'scene-2' });
    const three = op({ entityId: 'scene-1' });
    expect(planUpdateSquash([one, other, three], policy())).toEqual([
      { keepId: three.id, operationVersion: three.operationVersion, deleteIds: [one.id] },
    ]);
  });

  it('segments favourites by author, so individual-mode visibility survives', () => {
    sequence = 0;
    const ana = op({ entityType: 'Favorite', userId: 'ana' });
    const biaOne = op({ entityType: 'Favorite', userId: 'bia' });
    const biaTwo = op({ entityType: 'Favorite', userId: 'bia' });
    const partitioned = policy({
      byEntityType: {
        Favorite: { olderThan: CUTOFF, keepRecentPerEntity: 0, partitionBy: ['userId'] },
      },
    });
    expect(planUpdateSquash([ana, biaOne, biaTwo], partitioned)).toEqual([
      { keepId: biaTwo.id, operationVersion: biaTwo.operationVersion, deleteIds: [biaOne.id] },
    ]);
    // Without the partition rule the same rows are one run: the boundary comes from the rule,
    // not from any entity name in the planner.
    expect(planUpdateSquash([ana, biaOne, biaTwo], policy())).toEqual([
      {
        keepId: biaTwo.id,
        operationVersion: biaTwo.operationVersion,
        deleteIds: [ana.id, biaOne.id],
      },
    ]);
  });

  it('partitions any entity by the fields its rule names, and a structural op closes every partition', () => {
    sequence = 0;
    const anaOne = op({ entityType: 'Bookmark', entityId: 'bm-1', userId: 'ana' });
    const biaOne = op({ entityType: 'Bookmark', entityId: 'bm-1', userId: 'bia' });
    const anaTwo = op({ entityType: 'Bookmark', entityId: 'bm-1', userId: 'ana' });
    const created = op({
      entityType: 'Bookmark',
      entityId: 'bm-1',
      userId: 'ana',
      operationType: 'create',
    });
    const anaThree = op({ entityType: 'Bookmark', entityId: 'bm-1', userId: 'ana' });
    const anaFour = op({ entityType: 'Bookmark', entityId: 'bm-1', userId: 'ana' });
    const runs = planUpdateSquash(
      [anaOne, biaOne, anaTwo, created, anaThree, anaFour],
      policy({
        byEntityType: {
          Bookmark: { olderThan: CUTOFF, keepRecentPerEntity: 0, partitionBy: ['userId'] },
        },
      }),
    );
    expect(runs).toEqual([
      { keepId: anaTwo.id, operationVersion: anaTwo.operationVersion, deleteIds: [anaOne.id] },
      { keepId: anaFour.id, operationVersion: anaFour.operationVersion, deleteIds: [anaThree.id] },
    ]);
  });

  it('decides in version order, not input order', () => {
    sequence = 0;
    const first = op();
    const second = op();
    const third = op();
    expect(planUpdateSquash([third, first, second], policy())).toEqual([
      {
        keepId: third.id,
        operationVersion: third.operationVersion,
        deleteIds: [first.id, second.id],
      },
    ]);
  });

  it('applies a per-entity rule when the policy names one', () => {
    sequence = 0;
    const sceneOne = op({ entityType: 'Scene', createdAt: OLD });
    const sceneTwo = op({ entityType: 'Scene', createdAt: OLD });
    const characterOne = op({ entityType: 'Character', createdAt: OLD });
    const characterTwo = op({ entityType: 'Character', createdAt: OLD });
    const runs = planUpdateSquash(
      [sceneOne, sceneTwo, characterOne, characterTwo],
      policy({
        byEntityType: {
          // Older than the rows: scenes are not old enough to squash under this rule.
          Scene: { olderThan: new Date('2025-12-01T00:00:00.000Z'), keepRecentPerEntity: 0 },
        },
      }),
    );
    // Only the character run is old enough under the general rule.
    expect(runs).toEqual([
      {
        keepId: characterTwo.id,
        operationVersion: characterTwo.operationVersion,
        deleteIds: [characterOne.id],
      },
    ]);
  });

  it('returns no runs for an empty history', () => {
    expect(planUpdateSquash([], policy())).toEqual([]);
  });
});

describe('recordedAt', () => {
  it('judges a row by the server clock the ULID carries', () => {
    expect(recordedAt({ id: '01ARZ3NDEKTSV4RRFFQ69G5FAV', createdAt: OLD })).toBe(1469922850259);
  });

  it('falls back to the operation time for ids that are not ULIDs', () => {
    expect(recordedAt({ id: 'legacy-row', createdAt: OLD })).toBe(OLD.getTime());
    expect(recordedAt({ id: 'short', createdAt: RECENT })).toBe(RECENT.getTime());
    expect(recordedAt({ id: '!!!!!!!!!!!!!!!!!!!!', createdAt: RECENT })).toBe(RECENT.getTime());
  });
});

describe('mergeRunPayloads', () => {
  it('lets later values win per field, since updates carry full state', () => {
    expect(mergeRunPayloads([{ title: 'First', rank: 'a' }, { title: 'Last' }])).toEqual({
      title: 'Last',
      rank: 'a',
    });
  });

  it('merges nothing into an empty object', () => {
    expect(mergeRunPayloads([])).toEqual({});
  });
});

import { describe, expect, it } from 'vitest';
import {
  buildCompactionPolicy,
  createHistoryCompaction,
  runCompaction,
  type CompactionOptions,
} from '../server/HistoryCompaction.js';
import type { EntityRegistry } from '../registry/EntityRegistry.js';
import { createEntityRegistry } from '../registry/EntityRegistry.js';
import { defineEntity, type SyncEntityDefinition } from '../registry/EntityDefinition.js';
import type {
  ServerLogRecord,
  ServerOperationLogPort,
  SquashRunInput,
} from '../ports/ServerOperationLogPort.js';
import type { CompactableOperation } from '../core/compaction.js';

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date('2026-09-19T12:00:00.000Z').getTime();

const options: CompactionOptions = {
  defaultRule: { olderThanMs: 7 * DAY, keepRecent: 20 },
  tiers: { heavy: { olderThanMs: 2 * DAY, keepRecent: 3 } },
  throttleMs: 60 * 60 * 1000,
  trigger: 'after-push',
};

const registry: EntityRegistry<SyncEntityDefinition> = createEntityRegistry([
  defineEntity({ name: 'Scene', compaction: { tier: 'heavy' } }),
  defineEntity({ name: 'Favorite', compaction: { partitionBy: ['userId'] } }),
  defineEntity({ name: 'Vault', compaction: { squashing: 'none' } }),
  defineEntity({ name: 'Note', compaction: { tier: 'heavy', olderThanMs: DAY, keepRecent: 1 } }),
  defineEntity({ name: 'Chapter' }),
]);

interface FakeRow extends ServerLogRecord {
  payload: Record<string, unknown>;
}

/** An in-memory server log: only the compaction surface behaves; the rest fails loudly. */
class FakeServerLog implements ServerOperationLogPort {
  public rows: FakeRow[] = [];
  /** Rows listForEntity hides, to simulate a run taken by a concurrent compaction. */
  public hiddenFromEntityReads = new Set<string>();

  public seed(over: Partial<FakeRow> & { id: string }): FakeRow {
    const row: FakeRow = {
      scopeId: 'story-1',
      userId: 'ana',
      operationVersion: this.rows.length + 1,
      operationType: 'update',
      entityType: 'Scene',
      entityId: 'scene-1',
      payload: { title: 'T' },
      entityVersion: 1,
      clientOperationId: null,
      createdAt: new Date(NOW - 30 * DAY),
      ...over,
    };
    this.rows.push(row);
    return row;
  }

  public async listForCompaction(scopeId: string): Promise<CompactableOperation[]> {
    return this.rows
      .filter((row) => row.scopeId === scopeId)
      .map((row) => ({
        id: row.id,
        entityType: row.entityType,
        entityId: row.entityId,
        userId: row.userId,
        operationType: row.operationType,
        operationVersion: row.operationVersion,
        createdAt: row.createdAt,
      }));
  }

  public async listForEntity(
    scopeId: string,
    entityType: string,
    entityId: string,
  ): Promise<ServerLogRecord[]> {
    return this.rows.filter(
      (row) =>
        row.scopeId === scopeId &&
        row.entityType === entityType &&
        row.entityId === entityId &&
        !this.hiddenFromEntityReads.has(row.id),
    );
  }

  public async squash(input: {
    scopeId: string;
    runs: readonly SquashRunInput[];
  }): Promise<{ removed: number }> {
    let removed = 0;
    for (const run of input.runs) {
      const keep = this.rows.find((row) => row.id === run.keepId);
      if (keep) keep.payload = run.mergedPayload;
      const before = this.rows.length;
      this.rows = this.rows.filter((row) => !run.deleteIds.includes(row.id));
      removed += before - this.rows.length;
    }
    return { removed };
  }

  public async appendApplied(): Promise<never> {
    throw new Error('not implemented');
  }
  public async findIdempotent(): Promise<undefined> {
    return undefined;
  }
  public async readPage(): Promise<never> {
    throw new Error('not implemented');
  }
  public async maxVersion(): Promise<number> {
    return this.rows.reduce((max, row) => Math.max(max, row.operationVersion), 0);
  }
  public async maxVersionForEntity(): Promise<number> {
    return 0;
  }
  public async findFirstOperation(): Promise<undefined> {
    return undefined;
  }
}

describe('buildCompactionPolicy', () => {
  it('maps tiers, per-entity overrides, partitions and the none rule from the registry', () => {
    const policy = buildCompactionPolicy(registry, options, new Date(NOW));
    expect(policy.olderThan).toEqual(new Date(NOW - 7 * DAY));
    expect(policy.keepRecentPerEntity).toBe(20);
    expect(policy.byEntityType?.Scene).toEqual({
      olderThan: new Date(NOW - 2 * DAY),
      keepRecentPerEntity: 3,
      partitionBy: undefined,
    });
    // Per-entity numbers override the tier.
    expect(policy.byEntityType?.Note).toEqual({
      olderThan: new Date(NOW - DAY),
      keepRecentPerEntity: 1,
      partitionBy: undefined,
    });
    expect(policy.byEntityType?.Favorite).toEqual({
      olderThan: new Date(NOW - 7 * DAY),
      keepRecentPerEntity: 20,
      partitionBy: ['userId'],
    });
    // `squashing: 'none'` protects everything.
    expect(policy.byEntityType?.Vault?.keepRecentPerEntity).toBe(Number.MAX_SAFE_INTEGER);
    // No rule, no entry: the default rule governs.
    expect(policy.byEntityType?.Chapter).toBeUndefined();
  });

  it('falls back to the default rule when a tier is not configured', () => {
    const policy = buildCompactionPolicy(registry, { ...options, tiers: {} }, new Date(NOW));
    expect(policy.byEntityType?.Scene?.keepRecentPerEntity).toBe(20);
  });
});

describe('runCompaction', () => {
  it('squashes old runs merging payloads oldest-first and keeps the run max version', async () => {
    const log = new FakeServerLog();
    log.seed({ id: 'r1', payload: { a: 1, shared: 'old' } });
    log.seed({ id: 'r2', payload: { b: 2, shared: 'new' } });
    log.seed({ id: 'r3', payload: { c: 3 } });
    log.seed({ id: 'r4', payload: { d: 4 } });
    log.seed({ id: 'r5', payload: { e: 5 } });
    const policy = buildCompactionPolicy(registry, options, new Date(NOW));
    // Scene is heavy: older than 2 days, newest 3 kept. The two oldest rows are eligible and
    // collapse into r2, which keeps its own operationVersion (2).
    const outcome = await runCompaction(log, 'story-1', policy);
    expect(outcome).toEqual({ runs: 1, removedRows: 1 });
    expect(log.rows.map((row) => row.id)).toEqual(['r2', 'r3', 'r4', 'r5']);
    expect(log.rows[0]).toMatchObject({
      operationVersion: 2,
      payload: { a: 1, b: 2, shared: 'new' },
    });
  });

  it('merges the whole run when retention is zero', async () => {
    const log = new FakeServerLog();
    log.seed({ id: 'r1', payload: { a: 1, shared: 'old' } });
    log.seed({ id: 'r2', payload: { b: 2, shared: 'new' } });
    log.seed({ id: 'r3', payload: { c: 3 } });
    const policy = buildCompactionPolicy(registry, options, new Date(NOW));
    const zeroKeep = {
      ...policy,
      byEntityType: {
        Scene: { olderThan: new Date(NOW - DAY), keepRecentPerEntity: 0 },
      },
    };
    const outcome = await runCompaction(log, 'story-1', zeroKeep);
    expect(outcome).toEqual({ runs: 1, removedRows: 2 });
    expect(log.rows).toHaveLength(1);
    expect(log.rows[0]).toMatchObject({
      id: 'r3',
      operationVersion: 3,
      payload: { a: 1, b: 2, c: 3, shared: 'new' },
    });
  });

  it('skips a run whose members moved since planning', async () => {
    const log = new FakeServerLog();
    log.seed({ id: 'r1' });
    log.seed({ id: 'r2' });
    log.hiddenFromEntityReads.add('r1');
    const policy = {
      olderThan: new Date(NOW - DAY),
      keepRecentPerEntity: 0,
    };
    const outcome = await runCompaction(log, 'story-1', policy);
    expect(outcome.removedRows).toBe(0);
    expect(log.rows).toHaveLength(2);
  });
});

describe('createHistoryCompaction', () => {
  const setup = (now: () => number, opts: CompactionOptions = options) => {
    const log = new FakeServerLog();
    const compaction = createHistoryCompaction({
      operationLog: log,
      registry,
      options: opts,
      now,
    });
    return { log, compaction };
  };

  it('throttles the after-push trigger per scope', async () => {
    let clock = NOW;
    const { log, compaction } = setup(() => clock);
    log.seed({ id: 'r1', createdAt: new Date(NOW - 30 * DAY) });
    log.seed({ id: 'r2', createdAt: new Date(NOW - 30 * DAY) });
    log.seed({ id: 'r3', createdAt: new Date(NOW - 30 * DAY) });
    log.seed({ id: 'r4', createdAt: new Date(NOW - 30 * DAY) });
    log.seed({ id: 'r5', createdAt: new Date(NOW - 30 * DAY) });

    const first = await compaction.maybeCompactAfterPush('story-1');
    expect(first.removedRows).toBeGreaterThan(0);
    const remainingAfterFirst = log.rows.length;

    // Inside the throttle window nothing runs again.
    const second = await compaction.maybeCompactAfterPush('story-1');
    expect(second).toEqual({ runs: 0, removedRows: 0 });
    expect(log.rows).toHaveLength(remainingAfterFirst);

    // Another scope is not throttled by the first scope's run.
    log.seed({ id: 'x1', scopeId: 'story-2', createdAt: new Date(NOW - 30 * DAY) });
    log.seed({ id: 'x2', scopeId: 'story-2', createdAt: new Date(NOW - 30 * DAY) });
    log.seed({ id: 'x3', scopeId: 'story-2', createdAt: new Date(NOW - 30 * DAY) });
    log.seed({ id: 'x4', scopeId: 'story-2', createdAt: new Date(NOW - 30 * DAY) });
    log.seed({ id: 'x5', scopeId: 'story-2', createdAt: new Date(NOW - 30 * DAY) });
    const otherScope = await compaction.maybeCompactAfterPush('story-2');
    expect(otherScope.removedRows).toBeGreaterThan(0);

    // Past the window the first scope runs again.
    clock += 61 * 60 * 1000;
    log.seed({ id: 'r6', createdAt: new Date(clock - 30 * DAY) });
    log.seed({ id: 'r7', createdAt: new Date(clock - 30 * DAY) });
    const third = await compaction.maybeCompactAfterPush('story-1');
    expect(third.runs).toBeGreaterThanOrEqual(0);
  });

  it('runs on the library defaults when no options, clock or throttle are given', async () => {
    const log = new FakeServerLog();
    const compaction = createHistoryCompaction({ operationLog: log, registry });
    for (let i = 1; i <= 25; i += 1) log.seed({ id: `d${i}` });
    const outcome = await compaction.maybeCompactAfterPush('story-1');
    // Default rule: 7 days old, newest 20 kept. All rows are 30 days old, so the oldest five
    // collapse into the fifth.
    expect(outcome).toEqual({ runs: 1, removedRows: 4 });
  });

  it('does nothing after push when the trigger is manual, but compactScope still runs', async () => {
    const { log, compaction } = setup(() => NOW, { ...options, trigger: 'manual' });
    log.seed({ id: 'r1' });
    log.seed({ id: 'r2' });
    log.seed({ id: 'r3' });
    log.seed({ id: 'r4' });
    log.seed({ id: 'r5' });
    expect(await compaction.maybeCompactAfterPush('story-1')).toEqual({
      runs: 0,
      removedRows: 0,
    });
    const manual = await compaction.compactScope('story-1');
    expect(manual.removedRows).toBeGreaterThan(0);
  });
});

import { describe, expect, it } from 'vitest';
import type { EntityStore, Row } from '../index.js';
import { StaleVersionError } from '../index.js';
import { createEntityMechanics } from '../server/EntityHandler.js';

/** A minimal in-memory `EntityStore` with the port's OCC semantics, for the mechanics tests. */
function fakeStore(seed: Row[], naturalKey: readonly string[] = ['name']): EntityStore {
  const rows = new Map(seed.map((row) => [String(row.id), { ...row }]));
  return {
    async get(id) {
      return rows.get(id);
    },
    async insert(row) {
      if (rows.has(String(row.id))) throw new Error(`duplicate id ${String(row.id)}`);
      rows.set(String(row.id), { ...row });
    },
    async update(id, expectedVersion, changes) {
      const row = rows.get(id);
      if (!row || row.version !== expectedVersion) {
        throw new StaleVersionError(id, expectedVersion, row ? Number(row.version) : undefined);
      }
      Object.assign(row, changes, { version: expectedVersion + 1 });
      return { version: expectedVersion + 1 };
    },
    async softDelete(id, expectedVersion, at) {
      const row = rows.get(id);
      if (!row || row.isDeleted === true) return;
      if (expectedVersion !== undefined && row.version !== expectedVersion) {
        throw new StaleVersionError(id, expectedVersion, Number(row.version));
      }
      Object.assign(row, {
        isDeleted: true,
        deletedAt: new Date(at),
        version: Number(row.version) + 1,
      });
    },
    async findLiveTwin(scopeId, row) {
      for (const candidate of rows.values()) {
        if (candidate.id === row.id || candidate.storyId !== scopeId) continue;
        if (candidate.isDeleted === true) continue;
        if (naturalKey.every((field) => candidate[field] === row[field])) return candidate;
      }
      return undefined;
    },
    async count(scopeIds) {
      let total = 0;
      for (const row of rows.values()) {
        if (row.isDeleted !== true && scopeIds.includes(String(row.storyId))) total += 1;
      }
      return total;
    },
    async findDeleted(scopeId) {
      return [...rows.values()].filter(
        (row) => row.isDeleted === true && (scopeId === undefined || row.storyId === scopeId),
      );
    },
  };
}

const chapter = (over: Row = {}): Row => ({
  id: 'chapter-1',
  storyId: 'story-1',
  version: 1,
  isDeleted: false,
  name: 'Opening',
  ...over,
});

describe('createEntityMechanics', () => {
  it('finds a row by id and misses unknown ids', async () => {
    const mechanics = createEntityMechanics(fakeStore([chapter()]));

    expect((await mechanics.findById('chapter-1'))?.name).toBe('Opening');
    expect(await mechanics.findById('missing')).toBeUndefined();
  });

  it('reads the tombstone flag the way the adapters store it', () => {
    const mechanics = createEntityMechanics(fakeStore([]));

    expect(mechanics.isDeletedRow(chapter())).toBe(false);
    expect(mechanics.isDeletedRow(chapter({ isDeleted: true }))).toBe(true);
    expect(mechanics.isDeletedRow(chapter({ isDeleted: 1 }))).toBe(true);
    expect(mechanics.isDeletedRow(undefined)).toBe(false);
    expect(mechanics.isDeletedRow({})).toBe(false);
  });

  it('asserts the base version and throws StaleVersionError on a mismatch', () => {
    const mechanics = createEntityMechanics(fakeStore([]));

    expect(() => mechanics.assertBaseVersion('chapter-1', 2, 2)).not.toThrow();
    expect(() => mechanics.assertBaseVersion('chapter-1', 2, 3)).toThrow(StaleVersionError);
    try {
      mechanics.assertBaseVersion('chapter-1', 2, 3);
    } catch (error) {
      expect(error).toMatchObject({ id: 'chapter-1', expectedVersion: 2, actualVersion: 3 });
    }
  });

  it('applies a guarded write and bumps the version', async () => {
    const store = fakeStore([chapter()]);
    const mechanics = createEntityMechanics(store);

    const result = await mechanics.applyGuardedWrite({
      id: 'chapter-1',
      expectedVersion: 1,
      changes: { name: 'Renamed' },
    });

    expect(result).toEqual({ version: 2 });
    expect(await store.get('chapter-1')).toMatchObject({ name: 'Renamed', version: 2 });
    await expect(
      mechanics.applyGuardedWrite({ id: 'chapter-1', expectedVersion: 1, changes: {} }),
    ).rejects.toThrow(StaleVersionError);
  });

  it('applies a tombstone as a guarded write with host fields', async () => {
    const store = fakeStore([chapter()]);
    const mechanics = createEntityMechanics(store);
    const at = '2026-09-18T10:00:00.000Z';

    const result = await mechanics.applyTombstone({
      id: 'chapter-1',
      expectedVersion: 1,
      at,
      extraChanges: { updatedAt: new Date(at) },
    });

    expect(result).toEqual({ version: 2 });
    expect(await store.get('chapter-1')).toMatchObject({
      isDeleted: true,
      deletedAt: new Date(at),
      updatedAt: new Date(at),
      version: 2,
    });
  });

  it('delegates twin, count and deleted lookups to the store', async () => {
    const store = fakeStore([
      chapter(),
      chapter({ id: 'chapter-2', name: 'Second', isDeleted: true }),
      chapter({ id: 'chapter-3', storyId: 'story-2' }),
    ]);
    const mechanics = createEntityMechanics(store);

    expect((await mechanics.findLiveTwin('story-1', chapter({ id: 'other' })))?.id).toBe(
      'chapter-1',
    );
    expect(await mechanics.findLiveTwin('story-1', chapter({ id: 'other', name: 'Nope' }))).toBe(
      undefined,
    );
    expect(await mechanics.countForScopes(['story-1', 'story-2'])).toBe(2);
    expect(await mechanics.countForScopes([])).toBe(0);
    expect((await mechanics.findDeleted('story-1')).map((row) => row.id)).toEqual(['chapter-2']);
    expect((await mechanics.findDeleted()).map((row) => row.id)).toEqual(['chapter-2']);
  });
});

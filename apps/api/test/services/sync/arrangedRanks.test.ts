import { rankAtPositionOf } from '@keres/shared';
import { describe, expect, it } from 'vitest';
import { db } from '@/db';
import {
  movesArrangedRows,
  normalizeArrangedUpdate,
  renumberArranged,
} from '@/services/sync/arrangedRanks';

/**
 * The pure half of the arranged-row protocol: a create may state a position instead of a rank and
 * is ranked from it, an update never writes the derived position, and a write "moves" rows only
 * when it can change a rank, a deletion flag or a container. The database half (renumbering after
 * bulk writes) is in `arrangedRanks.integration.test.ts`.
 */

const dataOf = (update: unknown) => (update as { data: Record<string, unknown> }).data;
const changesOf = (update: unknown) => (update as { changes: Record<string, unknown> }).changes;

describe('normalizeArrangedUpdate', () => {
  it('ranks a create that arrives without data from the entity base', () => {
    const update = normalizeArrangedUpdate({
      type: 'create',
      entity: 'Scene',
      id: 's-1',
      version: 1,
    } as never);

    expect(dataOf(update)).toEqual({ rank: rankAtPositionOf('Scene', 1) });
  });

  it('ranks a create whose rank is empty from its stated position', () => {
    const update = normalizeArrangedUpdate({
      type: 'create',
      entity: 'Scene',
      id: 's-1',
      version: 1,
      data: { rank: '', index: 3 },
    } as never);

    expect(dataOf(update).rank).toBe(rankAtPositionOf('Scene', 3));
  });

  it('falls back to the base when the stated position is not a number', () => {
    const update = normalizeArrangedUpdate({
      type: 'create',
      entity: 'Stat',
      id: 'st-1',
      version: 1,
      data: { order: 'soon' },
    } as never);

    expect(dataOf(update).rank).toBe(rankAtPositionOf('Stat', 0));
  });

  it('keeps a create that already carries a rank untouched', () => {
    const update = normalizeArrangedUpdate({
      type: 'create',
      entity: 'Scene',
      id: 's-1',
      version: 1,
      data: { rank: 'a0', index: 9 },
    } as never);

    expect(dataOf(update)).toEqual({ rank: 'a0', index: 9 });
  });

  it('reads an update without changes as an empty change set', () => {
    const update = normalizeArrangedUpdate({
      type: 'update',
      entity: 'Scene',
      id: 's-1',
      version: 1,
    } as never);

    expect(changesOf(update)).toEqual({});
  });

  it('leaves a delete and an unarranged entity alone', () => {
    const deletion = normalizeArrangedUpdate({
      type: 'delete',
      entity: 'Scene',
      id: 's-1',
      version: 2,
    } as never);
    const unarranged = normalizeArrangedUpdate({
      type: 'create',
      entity: 'Location',
      id: 'l-1',
      version: 1,
      data: {},
    } as never);

    expect(movesArrangedRows(deletion)).toBe(true);
    expect(dataOf(unarranged)).toEqual({});

    const creation = movesArrangedRows({
      type: 'create',
      entity: 'Scene',
      id: 's-1',
      version: 1,
      data: {},
    } as never);
    expect(creation).toBe(true);
  });
});

describe('movesArrangedRows', () => {
  it('reads an update without changes as moving nothing', () => {
    expect(
      movesArrangedRows({ type: 'update', entity: 'Scene', id: 's-1', version: 1 } as never),
    ).toBe(false);
  });

  it('moving a container field counts, an unrelated field does not', () => {
    const moved = movesArrangedRows({
      type: 'update',
      entity: 'Scene',
      id: 's-1',
      version: 1,
      changes: { chapterId: 'c-2' },
    } as never);
    const renamed = movesArrangedRows({
      type: 'update',
      entity: 'Scene',
      id: 's-1',
      version: 1,
      changes: { name: 'N' },
    } as never);

    expect(moved).toBe(true);
    expect(renamed).toBe(false);
  });
});

describe('renumberArranged', () => {
  it('does nothing for an entity that is not arranged', async () => {
    await expect(renumberArranged(db, 'story-1', 'Location')).resolves.toBeUndefined();
  });
});

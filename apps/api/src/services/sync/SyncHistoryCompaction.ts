import { mergeRunPayloads, planUpdateSquash } from '@keres/sync';
import type {
  CompactableOperation,
  EntityCompactionRule,
  HistoryCompactionPolicy,
} from '@keres/sync';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { env } from '@/config/env';
import { db, type CompatibleDb } from '@/db';
import { operationLog } from '@/db/schema';

/**
 * Server-side history compaction ("squash") for the sync operation log.
 *
 * The pure planner - policy shapes, `recordedAt`, `planUpdateSquash` and `mergeRunPayloads` -
 * lives in `@keres/sync`. This module keeps what is Keres-specific: the entity types whose
 * payloads are heavy, the policy read from the environment, and the database execution loop.
 * The re-exports below keep every existing import working.
 *
 * This is safe because updates are state-based, not deltas: `changes` carries each field's full
 * new value (last-writer-wins per field). A client pulling from inside a squashed range receives
 * the merged row and applies the final state; re-applying values it already knew is harmless.
 *
 * What is never squashed:
 * - `create` rows: they are the authoritative idempotency record for retried creates (see
 *   `SyncPushService`), and the full data a client pulling from zero needs first.
 * - `delete` rows: structural operations define existence. A squash run never crosses one, so
 *   entity-version ranges (used by `getChangedFieldsSinceVersion`) and the recovery narrative stay
 *   truthful.
 * - the newest K updates per entity and anything recent: granular history is what conflict
 *   review reads.
 * - across users for `Favorite`: pulls filter favourites by `userId` in individual mode, so a
 *   run mixing authors would hide one author's row under another's id.
 */
export {
  DEFAULT_KEEP_RECENT_PER_ENTITY,
  DEFAULT_SQUASH_AGE_MS,
  mergeRunPayloads,
  planUpdateSquash,
  recordedAt,
} from '@keres/sync';
export type { CompactableOperation, HistoryCompactionPolicy } from '@keres/sync';

/**
 * The entity types whose updates are big - a scene's body, a sketch's strokes, a board, a map, a song - so that
 * every kept update is a whole large copy. They squash sooner and keep fewer granular updates: the history of a
 * body edited fifty times is fifty bodies, and nobody reviews edit number thirty. Conflict detection is not
 * weakened by it: the merged row keeps every changed field and the run's last version (see the header).
 */
export const HEAVY_ENTITY_TYPES = ['Scene', 'Sketch', 'Board', 'LocationMap', 'Song'] as const;
export const DEFAULT_HEAVY_KEEP_RECENT_PER_ENTITY = 3;
export const DEFAULT_HEAVY_SQUASH_AGE_MS = 48 * 60 * 60 * 1000;

export function defaultCompactionPolicy(now: Date = new Date()): HistoryCompactionPolicy {
  const heavy: EntityCompactionRule = {
    olderThan: new Date(now.getTime() - env.SYNC_SQUASH_HEAVY_AGE_HOURS * HOUR_MS),
    keepRecentPerEntity: env.SYNC_SQUASH_HEAVY_KEEP_RECENT,
  };
  return {
    olderThan: new Date(now.getTime() - env.SYNC_SQUASH_AGE_DAYS * 24 * HOUR_MS),
    keepRecentPerEntity: env.SYNC_SQUASH_KEEP_RECENT,
    byEntityType: Object.fromEntries(HEAVY_ENTITY_TYPES.map((type) => [type, heavy])),
  };
}

const HOUR_MS = 60 * 60 * 1000;

/**
 * Squashes old update runs for one story. Crash-safe without a transaction: the kept row is
 * rewritten *before* the earlier rows are deleted, so an interruption leaves states that merely
 * apply twice (state-based: applying an early op and then the merged final state converges),
 * and the next compaction idempotently finishes the job.
 */
export async function compactStoryUpdateHistory(
  storyId: string,
  policy: HistoryCompactionPolicy = defaultCompactionPolicy(),
  database: CompatibleDb = db,
): Promise<{ runs: number; removedRows: number }> {
  const metas = (await database.query.operationLog.findMany({
    where: eq(operationLog.storyId, storyId),
    columns: {
      id: true,
      entityType: true,
      entityId: true,
      userId: true,
      operationType: true,
      operationVersion: true,
      createdAt: true,
    },
    orderBy: [asc(operationLog.operationVersion)],
  })) as CompactableOperation[];

  const runs = planUpdateSquash(metas, policy);
  let removedRows = 0;
  for (const run of runs) {
    const rows = await database.query.operationLog.findMany({
      where: and(
        eq(operationLog.storyId, storyId),
        inArray(operationLog.id, [...run.deleteIds, run.keepId]),
      ),
      columns: { id: true, payload: true, operationVersion: true },
      orderBy: [asc(operationLog.operationVersion)],
    });
    // A concurrent compaction (or admin restore rewriting history) may have taken the run first:
    // only squash when every member is still exactly where the plan left it.
    if (rows.length !== run.deleteIds.length + 1) continue;
    const merged = mergeRunPayloads(
      rows.map((row) => (row.payload ?? {}) as Record<string, unknown>),
    );
    await database
      .update(operationLog)
      .set({ payload: merged })
      .where(eq(operationLog.id, run.keepId));
    await database.delete(operationLog).where(inArray(operationLog.id, run.deleteIds));
    removedRows += run.deleteIds.length;
  }
  return { runs: runs.length, removedRows };
}

import { mergeRunPayloads, planUpdateSquash } from '@keres/sync';
import type {
  EntityCompactionRule,
  EntityRegistry,
  HistoryCompactionPolicy,
  UnitOfWork,
} from '@keres/sync';
import { env } from '@/config/env';
import { db, type CompatibleDb } from '@/db';
import { createSyncAdapter } from '@/db/chooseDB';
import type { ApiEntityDefinition } from '@/services/entity-sync-handlers/apiEntityRegistry';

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

export function defaultCompactionPolicy(
  now: Date = new Date(),
  registry?: EntityRegistry<ApiEntityDefinition>,
): HistoryCompactionPolicy {
  const heavy: EntityCompactionRule = {
    olderThan: new Date(now.getTime() - env.SYNC_SQUASH_HEAVY_AGE_HOURS * HOUR_MS),
    keepRecentPerEntity: env.SYNC_SQUASH_HEAVY_KEEP_RECENT,
  };
  // The heavy tier comes from the entity registry when one is supplied (the push service does);
  // the fallback list is the same set the registry itself was built from.
  const heavyTypes = registry
    ? registry
        .list()
        .filter((definition) => definition.compaction?.tier === 'heavy')
        .map((definition) => definition.name)
    : [...HEAVY_ENTITY_TYPES];
  return {
    olderThan: new Date(now.getTime() - env.SYNC_SQUASH_AGE_DAYS * 24 * HOUR_MS),
    keepRecentPerEntity: env.SYNC_SQUASH_KEEP_RECENT,
    byEntityType: Object.fromEntries(heavyTypes.map((type) => [type, heavy])),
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
  const serverOperationLog = createSyncAdapter({}, database).serverOperationLog;
  const uow = database as unknown as UnitOfWork;
  const metas = await serverOperationLog.listForCompaction(storyId, uow);
  const metaById = new Map(metas.map((meta) => [meta.id, meta]));

  const runs = planUpdateSquash(metas, policy);
  let removedRows = 0;
  for (const run of runs) {
    const keepMeta = metaById.get(run.keepId);
    if (!keepMeta) continue;
    const history = await serverOperationLog.listForEntity(
      storyId,
      keepMeta.entityType,
      keepMeta.entityId,
      uow,
    );
    const memberIds = new Set([...run.deleteIds, run.keepId]);
    const rows = history.filter((row) => memberIds.has(row.id));
    // A concurrent compaction (or admin restore rewriting history) may have taken the run first:
    // only squash when every member is still exactly where the plan left it.
    if (rows.length !== run.deleteIds.length + 1) continue;
    const merged = mergeRunPayloads(
      rows.map((row) => (row.payload ?? {}) as Record<string, unknown>),
    );
    const { removed } = await serverOperationLog.squash(
      { scopeId: storyId, runs: [{ ...run, mergedPayload: merged }] },
      uow,
    );
    removedRows += removed;
  }
  return { runs: runs.length, removedRows };
}

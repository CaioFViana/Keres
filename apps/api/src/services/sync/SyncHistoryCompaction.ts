import type {
  EntityRegistry,
  HistoryCompactionPolicy,
  SyncEntityDefinition,
  UnitOfWork,
} from '@keres/charon';
import { buildCompactionPolicy, runCompaction, type CompactionOptions } from '@keres/charon/server';
import { env } from '@/config/env';
import { db, type CompatibleDb } from '@/db';
import { createSyncAdapter } from '@/db/chooseDB';

/**
 * Host binding for server-side history compaction ("squash"). The planner, the policy shapes and
 * the database loop live in `@keres/charon` (`core/compaction.ts`, `server/HistoryCompaction.ts`);
 * this module keeps only what is Keres-specific: the numbers from the environment and the
 * adapter binding for the process's driver.
 *
 * Which entities squash sooner (the heavy tier) or never across authors (favourites) is registry
 * data — see `apiEntityRegistry` — so no entity name appears in the algorithm anymore. The
 * re-exports below keep every existing import working.
 */
export {
  DEFAULT_KEEP_RECENT_PER_ENTITY,
  DEFAULT_SQUASH_AGE_MS,
  mergeRunPayloads,
  planUpdateSquash,
  recordedAt,
} from '@keres/charon';
export type { CompactableOperation, HistoryCompactionPolicy } from '@keres/charon';
export type { CompactionOptions } from '@keres/charon/server';

const HOUR_MS = 60 * 60 * 1000;

/** The compaction numbers from the environment, in the package's option shape. */
export function compactionOptionsFromEnv(source: typeof env = env): CompactionOptions {
  return {
    defaultRule: {
      olderThanMs: source.SYNC_SQUASH_AGE_DAYS * 24 * HOUR_MS,
      keepRecent: source.SYNC_SQUASH_KEEP_RECENT,
    },
    tiers: {
      heavy: {
        olderThanMs: source.SYNC_SQUASH_HEAVY_AGE_HOURS * HOUR_MS,
        keepRecent: source.SYNC_SQUASH_HEAVY_KEEP_RECENT,
      },
    },
    throttleMs: (source.SYNC_COMPACTION_THROTTLE_MINUTES ?? 60) * 60 * 1000,
    trigger: source.SYNC_COMPACTION_TRIGGER ?? 'after-push',
  };
}

/**
 * The effective policy: registry rules over the environment numbers. Without a registry only the
 * general rule applies — the push service always passes one, so tiers and partitions resolve.
 */
export function defaultCompactionPolicy(
  now: Date = new Date(),
  registry?: EntityRegistry<SyncEntityDefinition>,
): HistoryCompactionPolicy {
  const options = compactionOptionsFromEnv();
  if (registry) return buildCompactionPolicy(registry, options, now);
  return {
    olderThan: new Date(now.getTime() - options.defaultRule.olderThanMs),
    keepRecentPerEntity: options.defaultRule.keepRecent,
  };
}

/**
 * Squashes old update runs for one story through the process driver's sync adapter. Crash-safe
 * without a transaction (see `runCompaction` in the package).
 */
export async function compactStoryUpdateHistory(
  storyId: string,
  policy: HistoryCompactionPolicy = defaultCompactionPolicy(),
  database: CompatibleDb = db,
): Promise<{ runs: number; removedRows: number }> {
  const serverOperationLog = createSyncAdapter({}, database).serverOperationLog;
  return runCompaction(serverOperationLog, storyId, policy, database as unknown as UnitOfWork);
}

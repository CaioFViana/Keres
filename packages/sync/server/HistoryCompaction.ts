import {
  DEFAULT_KEEP_RECENT_PER_ENTITY,
  DEFAULT_SQUASH_AGE_MS,
  mergeRunPayloads,
  planUpdateSquash,
  type EntityCompactionRule,
  type HistoryCompactionPolicy,
} from '../core/compaction.js';
import {
  DEFAULT_COMPACTION_MIN_INTERVAL_MS,
  createCompactionThrottle,
  type CompactionThrottle,
} from '../core/compactionTiming.js';
import type { UnitOfWork } from '../ports/EntityStore.js';
import type { ServerOperationLogPort } from '../ports/ServerOperationLogPort.js';
import type { SyncEntityDefinition } from '../registry/EntityDefinition.js';
import type { EntityRegistry } from '../registry/EntityRegistry.js';

/** One age/retention pair: how old updates must be, and how many newest per row stay granular. */
export interface CompactionTierRule {
  readonly olderThanMs: number;
  readonly keepRecent: number;
}

/**
 * The numbers the host supplies; the registry supplies which rule each entity follows. Nothing
 * entity-shaped is hardcoded here: a host that wants a heavy tier defines it and names the
 * entities in their registry definitions.
 */
export interface CompactionOptions {
  readonly defaultRule: CompactionTierRule;
  /** Named tiers by the name entity definitions use (`heavy` on Keres). */
  readonly tiers: Readonly<Record<string, CompactionTierRule>>;
  /** At most one automatic pass per scope in this window. Defaults to one hour. */
  readonly throttleMs: number;
  /** `after-push`: best-effort after a successful push. `manual`: the host calls `compactScope`. */
  readonly trigger: 'after-push' | 'manual';
}

export const DEFAULT_COMPACTION_OPTIONS: CompactionOptions = {
  defaultRule: { olderThanMs: DEFAULT_SQUASH_AGE_MS, keepRecent: DEFAULT_KEEP_RECENT_PER_ENTITY },
  tiers: {},
  throttleMs: DEFAULT_COMPACTION_MIN_INTERVAL_MS,
  trigger: 'after-push',
};

/**
 * The effective policy for one registry and one set of numbers. An entity's own
 * `olderThanMs`/`keepRecent` override its tier, which overrides the default rule;
 * `squashing: 'none'` protects the entity entirely; `partitionBy` is carried through so runs
 * never cross the named fields.
 */
export function buildCompactionPolicy(
  registry: EntityRegistry<SyncEntityDefinition>,
  options: CompactionOptions = DEFAULT_COMPACTION_OPTIONS,
  now: Date = new Date(),
): HistoryCompactionPolicy {
  const byEntityType: Record<string, EntityCompactionRule> = {};
  for (const definition of registry.list()) {
    const rule = definition.compaction;
    if (!rule) continue;
    if (rule.squashing === 'none') {
      byEntityType[definition.name] = {
        olderThan: new Date(now.getTime()),
        keepRecentPerEntity: Number.MAX_SAFE_INTEGER,
        partitionBy: rule.partitionBy,
      };
      continue;
    }
    const tier = rule.tier ? options.tiers[rule.tier] : undefined;
    const olderThanMs = rule.olderThanMs ?? tier?.olderThanMs ?? options.defaultRule.olderThanMs;
    const keepRecent = rule.keepRecent ?? tier?.keepRecent ?? options.defaultRule.keepRecent;
    byEntityType[definition.name] = {
      olderThan: new Date(now.getTime() - olderThanMs),
      keepRecentPerEntity: keepRecent,
      partitionBy: rule.partitionBy,
    };
  }
  return {
    olderThan: new Date(now.getTime() - options.defaultRule.olderThanMs),
    keepRecentPerEntity: options.defaultRule.keepRecent,
    byEntityType,
  };
}

/**
 * One compaction pass over a scope with a ready policy. Crash-safe without a transaction: the
 * kept row is rewritten with the merged payload *before* its run mates are deleted (the port's
 * `squash` does both writes), so an interruption leaves states that merely apply twice, and the
 * next pass finishes idempotently. Runs whose members moved since planning are skipped.
 */
export async function runCompaction(
  operationLog: ServerOperationLogPort,
  scopeId: string,
  policy: HistoryCompactionPolicy,
  uow?: UnitOfWork,
): Promise<{ runs: number; removedRows: number }> {
  const metas = await operationLog.listForCompaction(scopeId, uow);
  const metaById = new Map(metas.map((meta) => [meta.id, meta]));

  const runs = planUpdateSquash(metas, policy);
  let removedRows = 0;
  for (const run of runs) {
    const keepMeta = metaById.get(run.keepId);
    if (!keepMeta) continue;
    const history = await operationLog.listForEntity(
      scopeId,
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
    const { removed } = await operationLog.squash(
      { scopeId, runs: [{ ...run, mergedPayload: merged }] },
      uow,
    );
    removedRows += removed;
  }
  return { runs: runs.length, removedRows };
}

export interface HistoryCompactionDeps {
  readonly operationLog: ServerOperationLogPort;
  readonly registry: EntityRegistry<SyncEntityDefinition>;
  readonly options?: CompactionOptions;
  /** Injectable clock for tests; defaults to the wall clock. */
  readonly now?: () => number;
  /** Injectable throttle for tests; defaults to one pass per scope per `options.throttleMs`. */
  readonly throttle?: CompactionThrottle;
}

export interface HistoryCompaction {
  /** One pass now, policy rebuilt from the registry and options on every call. */
  compactScope(scopeId: string, uow?: UnitOfWork): Promise<{ runs: number; removedRows: number }>;
  /**
   * The after-push trigger: a throttled pass when `trigger` is `'after-push'`, nothing when the
   * host chose `'manual'` (it calls `compactScope` itself).
   */
  maybeCompactAfterPush(
    scopeId: string,
    uow?: UnitOfWork,
  ): Promise<{ runs: number; removedRows: number }>;
}

/** The compaction service the server facade wires behind its push path and any host cron. */
export function createHistoryCompaction(deps: HistoryCompactionDeps): HistoryCompaction {
  const options = deps.options ?? DEFAULT_COMPACTION_OPTIONS;
  const throttle = deps.throttle ?? createCompactionThrottle({ minIntervalMs: options.throttleMs });
  const now = deps.now ?? (() => Date.now());

  const compactScope = async (scopeId: string, uow?: UnitOfWork) => {
    const policy = buildCompactionPolicy(deps.registry, options, new Date(now()));
    return runCompaction(deps.operationLog, scopeId, policy, uow);
  };

  return {
    compactScope,
    async maybeCompactAfterPush(scopeId: string, uow?: UnitOfWork) {
      if (options.trigger !== 'after-push') return { runs: 0, removedRows: 0 };
      if (!throttle.shouldCompact(scopeId, now())) return { runs: 0, removedRows: 0 };
      return compactScope(scopeId, uow);
    },
  };
}

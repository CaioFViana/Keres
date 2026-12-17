/**
 * Server-side history compaction ("squash") planner. Pure: no database, no clock read.
 *
 * Every accepted push appends one history row, so an entity edited fifty times leaves fifty full
 * bodies behind. Compaction replaces a run of old `update` rows on one entity with a single row
 * carrying the merged final state - the row keeps the run's max `operationVersion`, so the scope's
 * version sequence stays valid and no cursor goes stale.
 *
 * This is safe because updates are state-based, not deltas: `changes` carries each field's full
 * new value (last-writer-wins per field). A client pulling from inside a squashed range receives
 * the merged row and applies the final state; re-applying values it already knew is harmless.
 *
 * What is never squashed:
 * - `create` rows: they are the authoritative idempotency record for retried creates, and the full
 *   data a client pulling from zero needs first.
 * - `delete` rows: structural operations define existence. A run never crosses one, so
 *   entity-version ranges and the recovery narrative stay truthful.
 * - the newest K updates per entity and anything recent: granular history is what conflict review
 *   reads.
 * - across a row's partition boundary: an entity whose pulls are filtered by a field (a
 *   per-owner collection) names it in its rule's `partitionBy`, and a run never crosses differing values.
 */

/** The metadata the planner needs; payloads are fetched only for runs that will squash. */
export interface CompactableOperation {
  id: string;
  entityType: string;
  entityId: string;
  userId: string;
  operationType: string;
  operationVersion: number;
  createdAt: Date;
}

export interface UpdateSquashRun {
  /** Last row of the run: kept, its payload replaced by the merged final state. */
  keepId: string;
  operationVersion: number;
  deleteIds: string[];
}

/** How long an entity's updates stay granular, and how many of its newest ones always do. */
export interface EntityCompactionRule {
  /** Only squash updates strictly older than this. */
  olderThan: Date;
  /** The newest N updates per entity are never squashed. */
  keepRecentPerEntity: number;
  /**
   * Fields a run must not cross: rows whose values differ on any of these fields never squash
   * together (records grouped by `userId`). Absent means the entity's history is one run space.
   */
  partitionBy?: readonly string[];
}

export interface HistoryCompactionPolicy extends EntityCompactionRule {
  /**
   * Rules of the entity types that differ from the general one: the heavy ones, whose every update
   * carries a large payload. A type not named here follows the general rule.
   */
  byEntityType?: Record<string, EntityCompactionRule>;
}

export const DEFAULT_KEEP_RECENT_PER_ENTITY = 20;
export const DEFAULT_SQUASH_AGE_MS = 7 * 24 * 60 * 60 * 1000;

const CROCKFORD_BASE32 = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/**
 * ULID timestamp: the first ten symbols are a 48-bit millisecond clock in Crockford base32.
 * Implemented here instead of taking a dependency, and tolerant of the lowercase form the ULID
 * spec allows. Throws for a string that is not a ULID, so callers can fall back.
 */
function decodeUlidTime(id: string): number {
  if (id.length < 10) throw new TypeError('Not a ULID.');
  let time = 0;
  for (let index = 0; index < 10; index += 1) {
    const digit = CROCKFORD_BASE32.indexOf(id[index]!.toUpperCase());
    if (digit === -1) throw new TypeError('Not a ULID.');
    time = time * 32 + digit;
  }
  return time;
}

const entityKey = (op: Pick<CompactableOperation, 'entityType' | 'entityId'>): string =>
  `${op.entityType}\n${op.entityId}`;

/**
 * When the SERVER recorded the row: its id is a ULID minted at append time, so it carries the
 * server's clock. `createdAt` is the client's operation time - a device whose clock ran days
 * behind made its history "old" the moment it landed, squashing edits other devices had not
 * pulled yet. Rows whose id is not a ULID fall back to `createdAt`.
 */
export function recordedAt(op: Pick<CompactableOperation, 'id' | 'createdAt'>): number {
  try {
    return decodeUlidTime(op.id);
  } catch {
    return op.createdAt.getTime();
  }
}

/** The rule an entity type follows: its own when the policy names it, the general one otherwise. */
function ruleFor(policy: HistoryCompactionPolicy, entityType: string): EntityCompactionRule {
  return policy.byEntityType?.[entityType] ?? policy;
}

/**
 * Plans which update runs collapse, without touching the database. Input order does not matter;
 * everything is decided in `operationVersion` order.
 */
export function planUpdateSquash(
  ops: CompactableOperation[],
  policy: HistoryCompactionPolicy,
): UpdateSquashRun[] {
  const sorted = [...ops].sort((left, right) => left.operationVersion - right.operationVersion);

  // The newest K updates per entity stay granular, whatever their age.
  const updatesByEntity = new Map<string, { entityType: string; ids: string[] }>();
  for (const op of sorted) {
    if (op.operationType !== 'update') continue;
    const bucket = updatesByEntity.get(entityKey(op));
    if (bucket) bucket.ids.push(op.id);
    else updatesByEntity.set(entityKey(op), { entityType: op.entityType, ids: [op.id] });
  }
  const protectedIds = new Set<string>();
  for (const { entityType, ids } of updatesByEntity.values()) {
    const keep = ruleFor(policy, entityType).keepRecentPerEntity;
    // `slice(-0)` is `slice(0)`: with no retention budget, nothing is protected.
    if (keep > 0) for (const id of ids.slice(-keep)) protectedIds.add(id);
  }

  // A run never crosses an entity, a structural op, or a partition boundary the entity's rule
  // names. Every write of a row is logged on that row - its place (`rank`) included - so its
  // history is its own. Retention above stays per row: partitioning splits runs, it does not
  // multiply the newest-K budget.
  const segmentKeyOf = (op: CompactableOperation): string => {
    const base = entityKey(op);
    const partitionBy = ruleFor(policy, op.entityType).partitionBy;
    if (!partitionBy || partitionBy.length === 0) return base;
    const values = partitionBy.map((field) =>
      String((op as unknown as Record<string, unknown>)[field] ?? ''),
    );
    return `${base}\n${values.join('\n')}`;
  };
  const segments: CompactableOperation[][] = [];
  const openBySegment = new Map<string, CompactableOperation[]>();
  for (const op of sorted) {
    if (op.operationType !== 'update') {
      const base = entityKey(op);
      for (const [key, open] of openBySegment) {
        if (key === base || key.startsWith(`${base}\n`)) {
          if (open.length > 0) segments.push(open);
          openBySegment.delete(key);
        }
      }
      continue;
    }
    const key = segmentKeyOf(op);
    const open = openBySegment.get(key);
    if (open) open.push(op);
    else openBySegment.set(key, [op]);
  }
  for (const open of openBySegment.values()) {
    if (open.length > 0) segments.push(open);
  }

  const runs: UpdateSquashRun[] = [];
  for (const segment of segments) {
    // Age comes from the server clock (`recordedAt`), but retention still protects the newest rows
    // per entity: squash maximal contiguous runs of eligible rows, whatever shape that is.
    let current: CompactableOperation[] = [];
    const flush = () => {
      if (current.length >= 2) {
        const keep = current[current.length - 1]!;
        runs.push({
          keepId: keep.id,
          operationVersion: keep.operationVersion,
          deleteIds: current.slice(0, -1).map((row) => row.id),
        });
      }
      current = [];
    };
    const olderThan = ruleFor(policy, segment[0]!.entityType).olderThan.getTime();
    for (const op of segment) {
      if (recordedAt(op) < olderThan && !protectedIds.has(op.id)) {
        current.push(op);
      } else {
        flush();
      }
    }
    flush();
  }
  return runs;
}

/** Merges run payloads oldest-first; updates are state-based, so later values win per field. */
export function mergeRunPayloads(payloads: Record<string, unknown>[]): Record<string, unknown> {
  return Object.assign({}, ...payloads);
}

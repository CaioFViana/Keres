import type { Row, ScopeId } from '@keres/charon';
import type { SQL } from 'drizzle-orm';

/**
 * The structural least common denominator of the three dialect database handles. The builders
 * share call shapes but no common type, so the core chains through this and casts results at the
 * boundary, as the dialect adapters always did. Dialect packages keep their concrete handle
 * types in their own config aliases.
 */
export interface SyncDatabaseLike {
  // biome-ignore lint/suspicious/noExplicitAny: see the interface note above.
  select(...args: any[]): any;
  // biome-ignore lint/suspicious/noExplicitAny: see the interface note above.
  insert(...args: any[]): any;
  // biome-ignore lint/suspicious/noExplicitAny: see the interface note above.
  update(...args: any[]): any;
  // biome-ignore lint/suspicious/noExplicitAny: see the interface note above.
  delete(...args: any[]): any;
  // biome-ignore lint/suspicious/noExplicitAny: see the interface note above.
  transaction(...args: any[]): Promise<any>;
}

/** The scope counter row a dialect increments, without naming its full config shape. */
export interface ScopeCounterTarget {
  readonly table: unknown;
  readonly id: unknown;
  readonly lastOperationVersion: unknown;
}

/**
 * The handful of statements whose spelling differs per dialect. Everything else — the OCC
 * guards, the tombstone fallbacks, the journal reads and writes — is written once in the core
 * over these. Each dialect package supplies one object.
 */
export interface DrizzleDialectHooks<Db> {
  /** Adapter name used in the configuration error messages, e.g. `PostgresSyncAdapter`. */
  readonly label: string;
  /**
   * Runs one guarded `UPDATE ... SET values WHERE where` and reports how many rows it changed,
   * or `undefined` when the dialect cannot say (MySQL without a readable statement result) and
   * the caller must verify by reading the row back.
   */
  guardedUpdateCount(
    runner: Db,
    table: unknown,
    values: Row,
    where: SQL,
    idColumn: unknown,
  ): Promise<number | undefined>;
  /** Inserts one journal row, silently doing nothing when its id is already there. */
  insertIgnoringConflict(runner: Db, table: unknown, values: Row): Promise<void>;
  /**
   * Atomically takes the next per-scope version: increments the scope counter and returns its
   * new value, or `null` when the scope row does not exist.
   */
  incrementScopeCounter(
    runner: Db,
    scope: ScopeCounterTarget,
    scopeId: ScopeId,
  ): Promise<number | null>;
  /** Whether a stored sync flag counts as true (MySQL drivers hand back `1` where others give `true`). */
  isTrueValue(value: unknown): boolean;
}

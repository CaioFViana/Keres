import type { Row, ScopeId } from '../registry/EntityDefinition.js';

/**
 * Opaque handle for the current transaction. The adapter decides what it really is; the engine
 * only passes it back to the port that produced it.
 */
export interface UnitOfWork {
  readonly __unitOfWork: unique symbol;
}

/**
 * Persistence methods for one synchronized entity, supplied by the chosen dialect adapter.
 *
 * The interface is expressed in domain language: no SQL, no Drizzle, no driver type. A host
 * implements it once per database/driver and hands each entity its own store.
 */
export interface EntityStore<TRow extends Row = Row> {
  get(id: string, uow?: UnitOfWork): Promise<TRow | undefined>;

  /** Insert a new row. Must reject if the id already exists. */
  insert(row: TRow, uow?: UnitOfWork): Promise<void>;

  /**
   * Apply a partial update guarded by OCC. Returns the new version.
   * Must reject with `StaleVersionError` when the stored version is not `expected`.
   */
  update(
    id: string,
    expectedVersion: number,
    changes: Row,
    uow?: UnitOfWork,
  ): Promise<{ version: number }>;

  /** Soft-delete guarded by OCC. Idempotent on an already-deleted row. */
  softDelete(
    id: string,
    expectedVersion: number | undefined,
    at: string,
    uow?: UnitOfWork,
  ): Promise<void>;

  /** The live row of another id that shares the entity's natural key (duplicate fold). */
  findLiveTwin(scopeId: ScopeId, row: TRow, uow?: UnitOfWork): Promise<TRow | undefined>;

  count(scopeIds: ScopeId[], uow?: UnitOfWork): Promise<number>;

  findDeleted(scopeId?: ScopeId, uow?: UnitOfWork): Promise<TRow[]>;
}

/** Thrown by `EntityStore.update` when the stored version is not the expected base. */
export class StaleVersionError extends Error {
  constructor(
    readonly id: string,
    readonly expectedVersion: number,
    readonly actualVersion: number | undefined,
  ) {
    super(
      `Stale version for row '${id}': expected ${expectedVersion}, found ${String(actualVersion)}.`,
    );
    this.name = 'StaleVersionError';
  }
}

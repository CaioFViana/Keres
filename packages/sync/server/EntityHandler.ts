import { StaleVersionError, type EntityStore, type UnitOfWork } from '../ports/EntityStore.js';
import type { Row, ScopeId } from '../registry/EntityDefinition.js';

/**
 * The generic mechanics every server entity handler shares, over an `EntityStore`: lookups by id
 * and by natural key, live counts, tombstone reads and version-guarded writes. The conventions
 * are the ones the adapters implement — `id`, `version` and the `isDeleted` tombstone flag.
 *
 * What stays with the host handler is policy: payload validation, immutable fields, fixed fields,
 * restore-on-recreate and the domain errors a refusal becomes. The mechanics signal a lost OCC
 * race with the store's `StaleVersionError`; the host translates it into its own conflict error.
 */
export interface EntityMechanics<TRow extends Row = Row> {
  findById(id: string, uow?: UnitOfWork): Promise<TRow | undefined>;

  /** The live row of another id sharing the row's natural key, when the store knows one. */
  findLiveTwin(scopeId: ScopeId, row: TRow, uow?: UnitOfWork): Promise<TRow | undefined>;

  countForScopes(scopeIds: readonly ScopeId[], uow?: UnitOfWork): Promise<number>;

  findDeleted(scopeId?: ScopeId, uow?: UnitOfWork): Promise<TRow[]>;

  isDeletedRow(row: Row | undefined | null): boolean;

  /**
   * Throws the store's `StaleVersionError` when the stored version is not the client's base.
   * A missing base version is the host's call and is not accepted here.
   */
  assertBaseVersion(id: string, clientVersion: number, actualVersion: number): void;

  /** A partial guarded write: rejects with `StaleVersionError` on a lost OCC race. */
  applyGuardedWrite(
    input: { id: string; expectedVersion: number; changes: Row },
    uow?: UnitOfWork,
  ): Promise<{ version: number }>;

  /**
   * A tombstone as a guarded write of `isDeleted`/`deletedAt` (plus any host fields, such as
   * `updatedAt`), so hosts keep control of every column the delete touches.
   */
  applyTombstone(
    input: {
      id: string;
      expectedVersion: number;
      at: string;
      extraChanges?: Row;
    },
    uow?: UnitOfWork,
  ): Promise<{ version: number }>;
}

export function createEntityMechanics<TRow extends Row = Row>(
  store: EntityStore<TRow>,
): EntityMechanics<TRow> {
  return {
    findById(id, uow) {
      return store.get(id, uow);
    },

    findLiveTwin(scopeId, row, uow) {
      return store.findLiveTwin(scopeId, row, uow);
    },

    countForScopes(scopeIds, uow) {
      return store.count([...scopeIds], uow);
    },

    findDeleted(scopeId, uow) {
      return store.findDeleted(scopeId, uow);
    },

    isDeletedRow(row) {
      return Boolean(row?.isDeleted);
    },

    assertBaseVersion(id, clientVersion, actualVersion) {
      if (actualVersion !== clientVersion) {
        throw new StaleVersionError(id, clientVersion, actualVersion);
      }
    },

    applyGuardedWrite(input, uow) {
      return store.update(input.id, input.expectedVersion, input.changes, uow);
    },

    applyTombstone(input, uow) {
      return store.update(
        input.id,
        input.expectedVersion,
        {
          isDeleted: true,
          deletedAt: new Date(input.at),
          ...(input.extraChanges ?? {}),
        },
        uow,
      );
    },
  };
}

import type { CompactableOperation, UpdateSquashRun } from '../core/compaction';
import type { EntityName, Row, ScopeId } from '../registry/EntityDefinition';
import type { UnitOfWork } from './EntityStore';

export type ServerOperationType = 'create' | 'update' | 'delete';

/** One accepted operation to append to a scope's log. The `operationVersion` is the adapter's to assign. */
export interface ServerLogEntry {
  readonly id: string;
  readonly scopeId: ScopeId;
  readonly userId: string;
  readonly operationType: ServerOperationType;
  readonly entityType: EntityName;
  readonly entityId: string;
  readonly payload: Row;
  /** The entity's version after this operation, when the host tracks it separately. */
  readonly entityVersion?: number | null;
  /** The originating client's operation id, when the client supplied one (idempotency). */
  readonly clientOperationId?: string | null;
  /** ISO timestamp for the row's creation time; the adapter defaults to now. */
  readonly operationTime?: string;
}

/** One row of a scope's log as the server reads it back. */
export interface ServerLogRecord {
  readonly id: string;
  readonly scopeId: ScopeId;
  readonly userId: string;
  readonly operationVersion: number;
  readonly operationType: ServerOperationType;
  readonly entityType: EntityName;
  readonly entityId: string;
  readonly payload: Row;
  readonly entityVersion: number | null;
  readonly clientOperationId: string | null;
  readonly createdAt: Date;
}

/** What an append (or an idempotent replay of one) reports back. */
export interface AppliedLogEntry {
  readonly id: string;
  readonly operationVersion: number;
  readonly entityType: EntityName;
  readonly entityId: string;
  readonly entityVersion: number | null;
}

/**
 * One per-entity visibility restriction inside a page. A row of `entityType` is visible only
 * when it satisfies every restriction declared for its type: authored by `onlyUserId`, listed
 * in `includeIds`, and absent from `excludeIds`. Every other row is visible.
 */
export interface PageVisibilityRule {
  readonly entityType: EntityName;
  readonly onlyUserId?: string;
  readonly includeIds?: readonly string[];
  readonly excludeIds?: readonly string[];
}

/**
 * Per-entity visibility inside a page, applied in SQL before the limit so a page never stalls on
 * rows the reader may not see. `hiddenEntityTypes` removes whole types; `rules`/`restricted`
 * restrict types per row (own-rows, allowlist, denylist), all conjunctively. The legacy
 * `entityType`/`onlyUserId` pair is the original single-rule spelling and still works.
 */
export interface PageVisibility {
  readonly rules?: readonly PageVisibilityRule[];
  readonly restricted?: readonly PageVisibilityRule[];
  readonly hiddenEntityTypes?: readonly EntityName[];
  readonly entityType?: EntityName;
  readonly onlyUserId?: string;
}

/** The effective per-row restrictions of a visibility plan: rules, restricted entries, legacy pair. */
export function pageVisibilityRules(
  visibility: PageVisibility | undefined,
): readonly PageVisibilityRule[] {
  if (!visibility) return [];
  const rules = [...(visibility.rules ?? []), ...(visibility.restricted ?? [])];
  if (visibility.entityType && visibility.onlyUserId) {
    rules.push({ entityType: visibility.entityType, onlyUserId: visibility.onlyUserId });
  }
  return rules;
}

/** The entity types a visibility plan removes from every page outright. */
export function pageVisibilityHiddenTypes(
  visibility: PageVisibility | undefined,
): readonly EntityName[] {
  return visibility?.hiddenEntityTypes ?? [];
}

export interface ServerLogPage {
  readonly entries: ServerLogRecord[];
  /** Highest `operationVersion` in the scope, ignoring the page's filters. */
  readonly maxVersion: number;
}

/** One compaction run to apply: the kept row takes the merged payload, the rest are deleted. */
export interface SquashRunInput extends UpdateSquashRun {
  readonly mergedPayload: Row;
}

/** Thrown by `appendApplied` when the adapter's scope table has no row for the scope. */
export class ScopeNotFoundError extends Error {
  constructor(readonly scopeId: ScopeId) {
    super(`No scope row for '${scopeId}'.`);
    this.name = 'ScopeNotFoundError';
  }
}

/**
 * The server's append-only operation journal, one ordered sequence per scope.
 *
 * `appendApplied` assigns the next `operationVersion` atomically with the scope's counter when
 * the adapter is configured with one, and rejects with `ScopeNotFoundError` when that row is
 * missing. `squash` rewrites each kept row before deleting its run, so a crash between the two
 * writes leaves a merged row beside the not-yet-deleted originals — safe to re-plan and retry.
 */
export interface ServerOperationLogPort {
  appendApplied(entry: ServerLogEntry, uow?: UnitOfWork): Promise<AppliedLogEntry>;

  /** The entry an earlier push already applied under this client operation id, if any. */
  findIdempotent(
    scopeId: ScopeId,
    clientOperationId: string,
    uow?: UnitOfWork,
  ): Promise<AppliedLogEntry | undefined>;

  readPage(
    input: {
      readonly scopeId: ScopeId;
      readonly afterVersion: number;
      readonly limit: number;
      readonly entityType?: EntityName;
      readonly visibility?: PageVisibility;
    },
    uow?: UnitOfWork,
  ): Promise<ServerLogPage>;

  maxVersion(scopeId: ScopeId, uow?: UnitOfWork): Promise<number>;

  /** Every recorded operation on one entity, in `operationVersion` order (conflict detail). */
  listForEntity(
    scopeId: ScopeId,
    entityType: EntityName,
    entityId: string,
    uow?: UnitOfWork,
  ): Promise<ServerLogRecord[]>;

  /** Highest `operationVersion` recorded on one entity, or 0 when none was. */
  maxVersionForEntity(
    scopeId: ScopeId,
    entityType: EntityName,
    entityId: string,
    uow?: UnitOfWork,
  ): Promise<number>;

  /** The earliest recorded operation of one type on one entity (for example its create). */
  findFirstOperation(
    scopeId: ScopeId,
    entityType: EntityName,
    entityId: string,
    operationType: ServerOperationType,
    uow?: UnitOfWork,
  ): Promise<ServerLogRecord | undefined>;

  /** The metadata compaction planning needs, in `operationVersion` order. */
  listForCompaction(scopeId: ScopeId, uow?: UnitOfWork): Promise<CompactableOperation[]>;

  squash(
    input: { readonly scopeId: ScopeId; readonly runs: readonly SquashRunInput[] },
    uow?: UnitOfWork,
  ): Promise<{ removed: number }>;
}

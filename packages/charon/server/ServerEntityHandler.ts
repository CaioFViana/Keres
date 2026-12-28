import type {
  SyncCreateOperation,
  SyncDeleteOperation,
  SyncOperation,
  SyncUpdateOperation,
  SyncValues,
} from '../protocol/SyncOperation';
import type { ScopeCapabilities, ScopeRole } from '../ports/PolicyPort';
import type { UnitOfWork } from '../ports/EntityStore';

/** Who is writing and into which scope, for the handler methods that write. */
export interface ServerEntityWriteContext {
  userId: string;
  scopeId: string;
  /** The transaction the push opened; handlers write through it when present. */
  database?: UnitOfWork;
}

/**
 * Policy context supplied by the push coordinator, not by the database-backed entity itself.
 * `scopeMeta` is whatever the host's `PolicyPort` resolved for the scope, opaquely.
 */
export interface ServerEntityPolicyContext<TCurrent = SyncValues> {
  userId: string;
  scopeId: string;
  role: ScopeRole;
  /** The host's per-entity grants for this user, when it resolves capabilities; absent on the legacy role-only path. */
  capabilities?: ScopeCapabilities;
  update: SyncOperation;
  scopeMeta?: Readonly<Record<string, unknown>>;
  currentEntity?: TCurrent;
}

/**
 * What the push engine needs from a host entity handler. This is the write-side subset of a
 * handler: the database mechanics (queries, twins, schemas) stay host-side behind it, and the
 * registry's generic operations (`applyCreate` and friends) remain available for hosts whose
 * handlers are thin. Methods a host does not need may be absent; the engine then applies its
 * safe default (a reader with no opinion is refused, a delete with no preparation deletes as
 * sent) — except `belongsToScope`, which is required: a handler without a scope check is
 * refused fail-closed rather than trusted with rows it may not prove it owns.
 */
export interface ServerEntityHandlerPort {
  readonly entityName: string;
  /** Fields naming what a row is; two live rows never share them (twin checks are a host hook). */
  readonly naturalKey?: readonly string[];
  findById(id: string, uow?: UnitOfWork): Promise<SyncValues | undefined>;
  create(update: SyncCreateOperation, ctx: ServerEntityWriteContext): Promise<void>;
  update(
    update: SyncUpdateOperation,
    currentEntity: SyncValues,
    ctx: ServerEntityWriteContext,
  ): Promise<void>;
  delete(
    update: SyncDeleteOperation,
    currentEntity: SyncValues,
    ctx: ServerEntityWriteContext,
  ): Promise<void>;
  /** The payload the log should relay: what was written, not the client's raw JSON. */
  sanitizePayloadForLog(update: SyncOperation, actingUserId: string): Record<string, unknown>;
  /** Whether this row is already a tombstone, so a retried delete reports idempotent success. */
  isDeletedRow(row: SyncValues): boolean;
  /** A resent create: does the sanitised payload describe the same row that already exists? */
  createPayloadMatches?(existing: SyncValues, incomingData: SyncValues): boolean;
  /**
   * Whether the row lives in this scope; rows of other scopes are refused and never echoed.
   * Required: the push refuses fail-closed (`unauthorized`, nothing echoed) when a handler
   * declares no scope check. A row whose table carries no scope column — the scope entity
   * itself — answers by identity (`row.id === scopeId`).
   */
  belongsToScope(row: SyncValues, scopeId: string): boolean;
  /** Whether a reader may write this entity at all. Absent means no. */
  allowsReaderWrite?(context: ServerEntityPolicyContext): boolean;
  /** Operation-level refusal (throws the host's conflict error, classified by the service). */
  assertOperationAllowed?(context: ServerEntityPolicyContext): void;
  /** Row-level refusal, checked once the current row is read inside the transaction. */
  assertEntityMutationAllowed?(
    context: ServerEntityPolicyContext<SyncValues> & { currentEntity: SyncValues },
  ): void;
  /** Rewrites a delete before it applies (e.g. to soften it into a field change). */
  prepareDelete?(
    context: ServerEntityPolicyContext<SyncValues> & { currentEntity: SyncValues },
    update: SyncDeleteOperation,
  ): SyncDeleteOperation;
}

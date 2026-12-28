import type { SyncOperation, SyncValues } from '../protocol/SyncOperation';
import type { SyncConflict } from '../protocol/SyncResults';
import type { UnitOfWork } from '../ports/EntityStore';
import type { ServerOperationLogPort } from '../ports/ServerOperationLogPort';
import { serializeSyncEntity } from './ConflictDetails';
import { writtenPayload } from './PushEnvelope';
import type { ServerEntityHandlerPort, ServerEntityPolicyContext } from './ServerEntityHandler';
import type { ScopeCapabilities } from '../ports/PolicyPort';

/**
 * Host policy the engine must not reinvent, called at the exact points the current protocol
 * checks them. Every hook is optional; an absent hook is a passed check.
 */
export interface PushHooks {
  /** Pre-transaction refusal (a host content/policy guard). Returned, becoming an `unauthorized`. */
  beforeApply?(args: {
    update: SyncOperation;
    userId: string;
    scopeId: string;
    /** The caller's resolved grants, when the host resolves capabilities. */
    capabilities?: import('../ports/PolicyPort').ScopeCapabilities;
  }): Promise<{ reason: SyncConflict['reason']; message: string } | undefined>;
  /** A create or restore must fit the caller's plan before it writes (inside the transaction). */
  assertCreateRoom?(args: {
    handler: ServerEntityHandlerPort;
    update: SyncOperation;
    userId: string;
    scopeId: string;
    uow?: UnitOfWork;
  }): Promise<void>;
  /** Storage-style quota over the written content (create and update, inside the transaction). */
  assertQuota?(args: {
    update: SyncOperation;
    currentEntity: SyncValues | undefined;
    userId: string;
    scopeId: string;
  }): Promise<void>;
  /** Refuses a row that would duplicate a live row of another id (inside the transaction). */
  refuseTwin?(args: {
    handler: ServerEntityHandlerPort;
    update: SyncOperation;
    scopeId: string;
    candidate: SyncValues;
    uow?: UnitOfWork;
  }): Promise<void>;
  /** Runs in the transaction after the write, before the log append (for example renumbering). */
  afterWrite?(args: { update: SyncOperation; scopeId: string; uow?: UnitOfWork }): Promise<void>;
  /** Runs after the operation committed (for example collecting replaced media bytes). */
  afterCommit?(args: {
    update: SyncOperation;
    currentEntity: SyncValues | undefined;
    scopeId: string;
    userId: string;
  }): Promise<void>;
  /** The batch wrote something: notify the world (for example a realtime broadcast). */
  onAppliedBatch?(args: {
    scopeId: string;
    userId: string;
    appliedCount: number;
    maxOperationVersion: number;
  }): void;
  /** After the batch, with the updates that actually wrote (for example derived-row repairs). */
  afterBatch?(args: {
    scopeId: string;
    userId: string;
    writtenUpdates: SyncOperation[];
  }): Promise<void>;
  /** A plan limit refused an operation; the host may audit it (throttled by the host). */
  onLimitExceeded?(args: {
    userId: string;
    scopeId: string;
    entity: string;
    message: string;
  }): void;
}

/**
 * The apply side of one pushed operation: the scope checks, the create/update/delete branches
 * and the operation-log append, all inside the caller's transaction. Split out of
 * `PushService.ts` so the batch loop and its outcome mapping stay readable on their own.
 */

/**
 * A refusal raised by the engine itself (ownership, stale base, duplicate id). Host handlers
 * throw their own conflict errors; `classifyError` maps those into the same shape.
 */
export class PushConflictError extends Error {
  constructor(
    readonly reason: SyncConflict['reason'],
    message: string,
    readonly clientVersion?: number,
    readonly serverVersion?: number,
  ) {
    super(message);
  }
}

export const versionOf = (row: SyncValues | undefined): number | undefined =>
  typeof row?.version === 'number' ? (row.version as number) : undefined;

/** The slice of `PushServiceDeps` the apply step reads. */
export interface PushApplyDeps {
  readonly operationLog: ServerOperationLogPort;
  readonly appendOperationLog: (
    args: {
      scopeId: string;
      userId: string;
      update: SyncOperation;
      entityId: string;
      entityVersion?: number;
      payload?: Record<string, unknown>;
    },
    uow?: UnitOfWork,
  ) => Promise<{ id: string; operationVersion: number }>;
  readonly scopeColumnName?: string;
  readonly lockScope?: (scopeId: string, uow: UnitOfWork) => Promise<void>;
}

export interface PushApplyArgs {
  deps: PushApplyDeps;
  handler: ServerEntityHandlerPort;
  hooks: PushHooks;
  policyContext: ServerEntityPolicyContext;
  update: SyncOperation;
  entityId: string;
  scopeId: string;
  userId: string;
  /** The row read inside the transaction, shared back so a refusal can describe it. */
  holder: { currentEntity: SyncValues | undefined };
  /**
   * Re-resolves the caller's capabilities inside the transaction (after the scope lock) and
   * refuses `permission_revoked` when the fresh grants deny this entity type. Runs before any
   * mutation hook, so a downgrade landing while the batch was in flight still stops the write;
   * the holder is forgotten first, so the refusal cannot echo a row the caller may not read.
   */
  refreshCapabilities?: (tx: UnitOfWork) => Promise<ScopeCapabilities | undefined>;
}

export interface PushApplyOutcome {
  /** Set when the operation was already applied: the version the client must be told. */
  alreadyAppliedVersion: number | null;
  logged?: { id: string; operationVersion: number };
  entityAfter?: SyncValues;
}

/**
 * Runs inside the push transaction (`tx` is the unit of work the caller opened): writing the
 * entity and recording it in the operation log run together - without that, a failure between
 * the two steps (say, the process dying) left the entity changed but invisible to other
 * clients, and a resend of the same operation by the very client that originated it hit a
 * false `version_conflict` against its own work. Handlers receive `tx` explicitly.
 */
export async function applyOperationInTransaction(
  args: PushApplyArgs,
  tx: UnitOfWork,
): Promise<PushApplyOutcome> {
  const { deps, handler, hooks, policyContext, update, entityId, scopeId, userId, holder } = args;

  // One operation of a scope at a time: a no-op write takes the scope row's lock, so two
  // pushes cannot both find no live twin and then both insert one - the second waits
  // and is refused as a duplicate.
  await deps.lockScope?.(scopeId, tx);

  // A read inside the transaction: the create-vs-alreadyApplied / not_found decision has to see the
  // same row the write is going to touch.
  let currentEntity = await handler.findById(entityId, tx);
  holder.currentEntity = currentEntity;

  if (currentEntity && typeof handler.belongsToScope !== 'function') {
    // Fail closed: a handler that cannot prove which scope its rows belong to is
    // refused, never trusted. Forgotten before refusing, like the refusal below, so
    // the conflict response cannot echo a row the caller may not read.
    holder.currentEntity = undefined;
    throw new PushConflictError(
      'unauthorized',
      `Sync handler for ${update.entity} declares no belongsToScope check; refusing to touch its rows.`,
    );
  }

  if (currentEntity && handler.belongsToScope && !handler.belongsToScope(currentEntity, scopeId)) {
    // Forgotten before refusing: the conflict response carries `serverEntity`, and a row
    // of a scope the caller may not read must never leave through it.
    holder.currentEntity = undefined;
    throw new PushConflictError(
      'unauthorized',
      `Entity ${entityId} does not belong to scope ${scopeId}.`,
    );
  }

  if (args.refreshCapabilities) {
    const fresh = await args.refreshCapabilities(tx);
    if (fresh) {
      policyContext.capabilities = fresh;
      if (fresh.write?.[update.entity] === false) {
        // Keep the holder when the row stays readable: the conflict carries it as the
        // snapshot to discard back to. Only a row the fresh grants hide is forgotten.
        const readGrant = fresh.read?.[update.entity];
        if (readGrant === 'none' || (Array.isArray(readGrant) && !readGrant.includes(entityId))) {
          holder.currentEntity = undefined;
        }
        throw new PushConflictError(
          'permission_revoked',
          `The caller's role does not permit changes to ${update.entity}.`,
        );
      }
    }
  }

  if (currentEntity) {
    handler.assertEntityMutationAllowed?.({ ...policyContext, currentEntity });
  }

  let alreadyAppliedVersion: number | null = null;

  if (update.type === 'create') {
    if (currentEntity) {
      const createData = update.data ?? {};
      // The entity may have changed since its creation, so its current row is not always
      // the correct reference for a retried create. The server's operation log preserves
      // the original accepted create payload and is the authoritative idempotency record.
      const recordedCreate = await deps.operationLog.findFirstOperation(
        scopeId,
        update.entity,
        entityId,
        'create',
        tx,
      );
      const matchesCurrent = handler.createPayloadMatches?.(currentEntity, createData) ?? false;
      const matchesRecordedCreate =
        !!recordedCreate &&
        (handler.createPayloadMatches?.((recordedCreate.payload ?? {}) as SyncValues, createData) ??
          false);
      if (!matchesCurrent && !matchesRecordedCreate) {
        throw new PushConflictError(
          'validation',
          `An entity with ID ${entityId} already exists with different data.`,
        );
      }
      // The recorded row's own version: the echo check on the client keys on it, and a
      // fresher number would mask whatever operation actually sits there. Zero when no
      // recorded row exists (the row came from outside sync): no pull ever carries 0.
      alreadyAppliedVersion = recordedCreate?.operationVersion ?? 0;
    } else {
      await hooks.assertCreateRoom?.({ handler, update, userId, scopeId, uow: tx });
      await hooks.assertQuota?.({ update, currentEntity, userId, scopeId });
      await hooks.refuseTwin?.({
        handler,
        update,
        scopeId,
        candidate: { ...(update.data ?? {}), id: entityId },
        uow: tx,
      });
      await handler.create(update, { userId, scopeId, database: tx });
    }
  } else if (update.type === 'update') {
    if (!currentEntity) {
      throw new PushConflictError(
        'not_found',
        `${update.entity} with ID ${entityId} does not exist on the server.`,
      );
    }
    const changes = (update.changes ?? {}) as Record<string, unknown>;
    // A restore brings a row back into every count a create is held to; skipping the
    // check let delete, create new, restore the old go past any plan ceiling.
    const restoring = handler.isDeletedRow(currentEntity) && changes.isDeleted === false;
    if (restoring) {
      await hooks.assertCreateRoom?.({ handler, update, userId, scopeId, uow: tx });
    }
    // Restored, or re-keyed, a row may become what a live row of another id already is.
    const stillDeleted = handler.isDeletedRow(currentEntity) && !restoring;
    if (
      !stillDeleted &&
      (restoring || (handler.naturalKey ?? []).some((field) => field in changes))
    ) {
      await hooks.refuseTwin?.({
        handler,
        update,
        scopeId,
        candidate: { ...serializeSyncEntity(currentEntity), ...changes, id: entityId },
        uow: tx,
      });
    }
    await hooks.assertQuota?.({ update, currentEntity, userId, scopeId });
    await handler.update(update, currentEntity, {
      userId,
      scopeId,
      database: tx,
    });
  } else if (update.type === 'delete') {
    if (!currentEntity || handler.isDeletedRow(currentEntity)) {
      // Deleting something the server does not have - or already tombstoned - is the
      // desired outcome, not an error, and logging it again would only churn versions.
      alreadyAppliedVersion = 0;
    } else {
      const deleteUpdate =
        handler.prepareDelete?.({ ...policyContext, currentEntity }, update) ?? update;
      await handler.delete(deleteUpdate, currentEntity, {
        userId,
        scopeId,
        database: tx,
      });
    }
  }

  if (alreadyAppliedVersion !== null) {
    return { alreadyAppliedVersion };
  }

  // Positions follow ranks: a row that arrived, left, moved or was re-ranked renumbers
  // its container here, in the same transaction, without touching any row's version.
  await hooks.afterWrite?.({ update, scopeId, uow: tx });

  // The entity's version *after* the operation, read back so the client knows which base its next
  // edits rest on.
  const entityAfter = await handler.findById(entityId, tx).catch(() => undefined);
  const logged = await deps.appendOperationLog(
    {
      scopeId,
      userId,
      update,
      entityId,
      entityVersion: versionOf(entityAfter),
      payload: writtenPayload(
        handler,
        update,
        currentEntity,
        entityAfter,
        userId,
        deps.scopeColumnName,
      ),
    },
    tx,
  );
  return { alreadyAppliedVersion: null, logged, entityAfter };
}

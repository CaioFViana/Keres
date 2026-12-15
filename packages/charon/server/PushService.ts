import { MAX_SYNC_BATCH_SIZE } from '../protocol/limits';
import type { SyncOperation, SyncValues } from '../protocol/SyncOperation';
import type { SyncAppliedOperation, SyncConflict } from '../protocol/SyncResults';
import type { PolicyPort } from '../ports/PolicyPort';
import type { LoggerPort } from '../ports/RuntimePorts';
import type { UnitOfWork } from '../ports/EntityStore';
import type { TransactionPort } from '../ports/TransactionPort';
import { ScopeNotFoundError, type ServerOperationLogPort } from '../ports/ServerOperationLogPort';
import {
  getChangedFieldsSinceVersion,
  getEntityLastOperationVersion,
  serializeSyncEntity,
} from './ConflictDetails';
import type { HistoryCompaction } from './HistoryCompaction';
import { findIdempotentHit } from './PushIdempotency';
import { writtenPayload } from './PushEnvelope';
import { ScopeAccessDeniedError } from './PullService';
import type { ServerEntityHandlerPort, ServerEntityPolicyContext } from './ServerEntityHandler';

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

/**
 * The batch exceeded the server's push cap, refused whole before any scope lookup or write.
 * The host maps this to its own request error (413 or 422); a conforming client never sends
 * more than the cap, so this only fires on a hostile or buggy caller.
 */
export class PushBatchTooLargeError extends Error {
  constructor(
    readonly limit: number,
    readonly received: number,
  ) {
    super(`Push batch of ${received} operations exceeds the server cap of ${limit}.`);
    this.name = 'PushBatchTooLargeError';
  }
}

/** How a thrown hook/handler error lands in the batch outcome. */
export type PushHookError =
  | {
      kind: 'conflict';
      reason: SyncConflict['reason'];
      message: string;
      clientVersion?: number;
      serverVersion?: number;
      /** The row a duplicate refusal names; relayed (serialized by the host) in the conflict. */
      existing?: SyncValues;
    }
  | { kind: 'limit'; message: string }
  | { kind: 'validation'; message: string };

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

export interface PushServiceDeps {
  readonly policy: PolicyPort;
  readonly operationLog: ServerOperationLogPort;
  readonly transactions: TransactionPort;
  readonly handlers: ReadonlyMap<string, ServerEntityHandlerPort>;
  /** Appends one accepted operation to the scope log (the package `OperationLogService`). */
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
  /** Validates one raw element (the package envelope, bound by the host's wire rules). */
  readonly readEnvelope: (raw: unknown) => { update: SyncOperation } | { refusal: SyncConflict };
  /** Brings an accepted operation to the host's write protocol (ordering/rank normalization). */
  readonly normalizeUpdate?: (update: SyncOperation) => SyncOperation;
  /** Maps host hook/handler errors into batch outcomes; `undefined` leaves them unexpected. */
  readonly classifyError?: (error: unknown) => PushHookError | undefined;
  readonly hooks?: PushHooks;
  /** The entity that is the scope itself; its operations pass even on a deleted scope. */
  readonly scopeEntityName?: string;
  /**
   * The host's name for the scope column on stored rows, stripped from whole-row log
   * payloads alongside the generic `scopeId`. Defaults to `scopeId` only.
   */
  readonly scopeColumnName?: string;
  /**
   * Serializes writers of one scope (locking the scope row). Called first inside the
   * transaction, before any read the write decision depends on.
   */
  readonly lockScope?: (scopeId: string, uow: UnitOfWork) => Promise<void>;
  /**
   * Server-side ceiling on one push batch, refused whole (`PushBatchTooLargeError`) before any
   * write. Defaults to `MAX_SYNC_BATCH_SIZE`; the client's own slice is a courtesy, not a guard.
   */
  readonly maxBatchSize?: number;
  /** Best-effort history compaction after a writing batch; failures never fail the push. */
  readonly compaction?: HistoryCompaction;
  readonly logger?: LoggerPort;
}

const versionOf = (row: SyncValues | undefined): number | undefined =>
  typeof row?.version === 'number' ? (row.version as number) : undefined;

/**
 * Write side of the sync protocol. For each pushed element, in order: validate it on its own,
 * replay-check its client key, authorize (scope, role, reader, host policy), then apply it and
 * record it in the operation log inside one transaction. A refused operation becomes a conflict
 * and blocks what follows on its entity; the rest of the batch still applies.
 */
export class PushService {
  constructor(private readonly deps: PushServiceDeps) {}

  private classify(error: unknown): PushHookError | undefined {
    if (error instanceof PushConflictError) {
      return {
        kind: 'conflict',
        reason: error.reason,
        message: error.message,
        clientVersion: error.clientVersion,
        serverVersion: error.serverVersion,
      };
    }
    return this.deps.classifyError?.(error);
  }

  async processAndRecordUpdates(
    userId: string,
    scopeId: string,
    rawUpdates: readonly unknown[],
  ): Promise<{
    lastOperationVersion: number;
    applied: SyncAppliedOperation[];
    conflicts: SyncConflict[];
  }> {
    const maxBatchSize = this.deps.maxBatchSize ?? MAX_SYNC_BATCH_SIZE;
    if (rawUpdates.length > maxBatchSize) {
      throw new PushBatchTooLargeError(maxBatchSize, rawUpdates.length);
    }

    const scope = await this.deps.policy.resolveScope(scopeId);
    if (!scope) throw new ScopeNotFoundError(scopeId);

    const role = await this.deps.policy.readRole(userId, scopeId);
    if (!role) throw new ScopeAccessDeniedError(scopeId, userId);

    const applied: SyncAppliedOperation[] = [];
    const conflicts: SyncConflict[] = [];
    const writtenUpdates: SyncOperation[] = [];
    /**
     * Entities that already conflicted in this batch. The following operations on them were built on
     * top of a base we have just refused, so applying them would corrupt the state - they are refused
     * along with it, and the conflict screen treats the entity as a single case.
     */
    const blockedEntities = new Set<string>();

    let lastOperationVersion = await this.deps.operationLog.maxVersion(scopeId);
    const hooks = this.deps.hooks ?? {};

    for (const rawUpdate of rawUpdates) {
      const envelope = this.deps.readEnvelope(rawUpdate);
      if ('refusal' in envelope) {
        blockedEntities.add(`${envelope.refusal.entity}:${envelope.refusal.entityId}`);
        conflicts.push(envelope.refusal);
        continue;
      }
      const update = this.deps.normalizeUpdate
        ? this.deps.normalizeUpdate(envelope.update)
        : envelope.update;
      const entityId = update.id || '';
      const entityKey = `${update.entity}:${entityId}`;

      // Idempotency: when a push response is lost the client resends the same batch, and without
      // this lookup the retry of an update hits a false `version_conflict` against its own
      // already-applied work. Ops without a clientOperationId (old clients) keep the previous
      // behaviour.
      if (update.clientOperationId) {
        const hit = await findIdempotentHit(
          scopeId,
          update,
          entityId,
          this.deps.handlers,
          this.deps.operationLog,
        );
        if (hit) {
          applied.push(hit);
          continue;
        }
      }

      const recordConflict = (
        reason: SyncConflict['reason'],
        message: string,
        extra?: Partial<SyncConflict>,
      ) => {
        blockedEntities.add(entityKey);
        conflicts.push({
          clientOperationId: update.clientOperationId,
          entity: update.entity,
          entityId,
          type: update.type,
          reason,
          message,
          ...extra,
        });
      };

      const handler = this.deps.handlers.get(update.entity);
      if (!handler) {
        recordConflict('unknown', `No sync handler registered for entity type: ${update.entity}`);
        continue;
      }

      // A deleted scope takes no new content - only operations on the scope entity itself (its
      // owner restoring it) go through. The pull delivers the deletion; these are held as
      // conflicts, resendable if the scope comes back.
      if (scope.deleted && update.entity !== this.deps.scopeEntityName) {
        recordConflict('deleted_on_server', `Scope ${scopeId} was deleted.`);
        continue;
      }

      const policyContext: ServerEntityPolicyContext = {
        userId,
        scopeId,
        role,
        update,
        scopeMeta: scope.meta,
      };

      if (role === 'reader' && handler.allowsReaderWrite?.(policyContext) !== true) {
        recordConflict(
          'unauthorized',
          `Reader access does not permit changes to ${update.entity}.`,
        );
        continue;
      }

      const hookRefusal = await hooks.beforeApply?.({ update, userId, scopeId });
      if (hookRefusal) {
        recordConflict(hookRefusal.reason, hookRefusal.message);
        continue;
      }

      try {
        handler.assertOperationAllowed?.(policyContext);
      } catch (error) {
        const classified = this.classify(error);
        if (classified?.kind !== 'conflict') throw error;
        recordConflict(classified.reason, classified.message);
        continue;
      }

      // A refused operation blocks what follows on its entity: those rest on the refused base.
      if (blockedEntities.has(entityKey)) {
        recordConflict(
          'version_conflict',
          `Skipped: an earlier operation on ${entityKey} in this batch conflicted.`,
        );
        continue;
      }

      let currentEntity: SyncValues | undefined;

      /** Context the conflict screen uses to build the side-by-side comparison. */
      const conflictContext = (): Partial<SyncConflict> => ({
        serverEntity: currentEntity ? serializeSyncEntity(currentEntity) : null,
        attemptedChanges:
          update.type === 'create'
            ? update.data
            : update.type === 'update'
              ? update.changes
              : undefined,
        serverVersion: versionOf(currentEntity),
        clientVersion:
          update.type === 'update'
            ? typeof update.changes?.version === 'number'
              ? update.changes.version
              : undefined
            : update.version,
      });

      /**
       * Already applied: nothing to write, but the client needs to know it went through - and
       * at WHICH server version. Reporting the batch's current max here (rather than the
       * version that actually holds the effect, or 0 when no row holds it) makes the client
       * mark its op with a version that belongs to somebody else's operation, and its echo
       * check then skips that operation on the next pull: a silent, permanent data loss.
       */
      let alreadyAppliedVersion: number | null = null;
      /** Filled in inside the transaction when the operation writes something new. */
      let writeResult: {
        logged: { id: string; operationVersion: number };
        entityAfter: SyncValues | undefined;
      } | null = null;

      try {
        // Writing the entity and recording it in the operation log run in the same transaction: without
        // that, a failure between the two steps (say, the process dying) left the entity changed but
        // invisible to other clients, and a resend of the same operation by the very client that originated
        // it hit a false `version_conflict` against its own work. Handlers receive this `tx` explicitly.
        await this.deps.transactions.run(async (tx) => {
          // One operation of a scope at a time: a no-op write takes the scope row's lock, so two
          // pushes cannot both find no live twin and then both insert one - the second waits
          // and is refused as a duplicate.
          await this.deps.lockScope?.(scopeId, tx);

          // A read inside the transaction: the create-vs-alreadyApplied / not_found decision has to see the
          // same row the write is going to touch.
          currentEntity = await handler.findById(entityId, tx);

          if (currentEntity && typeof handler.belongsToScope !== 'function') {
            // Fail closed: a handler that cannot prove which scope its rows belong to is
            // refused, never trusted. Forgotten before refusing, like the refusal below, so
            // the conflict response cannot echo a row the caller may not read.
            currentEntity = undefined;
            throw new PushConflictError(
              'unauthorized',
              `Sync handler for ${update.entity} declares no belongsToScope check; refusing to touch its rows.`,
            );
          }

          if (
            currentEntity &&
            handler.belongsToScope &&
            !handler.belongsToScope(currentEntity, scopeId)
          ) {
            // Forgotten before refusing: the conflict response carries `serverEntity`, and a row
            // of a scope the caller may not read must never leave through it.
            currentEntity = undefined;
            throw new PushConflictError(
              'unauthorized',
              `Entity ${entityId} does not belong to scope ${scopeId}.`,
            );
          }

          if (currentEntity) {
            handler.assertEntityMutationAllowed?.({ ...policyContext, currentEntity });
          }

          if (update.type === 'create') {
            if (currentEntity) {
              const createData = update.data ?? {};
              // The entity may have changed since its creation, so its current row is not always
              // the correct reference for a retried create. The server's operation log preserves
              // the original accepted create payload and is the authoritative idempotency record.
              const recordedCreate = await this.deps.operationLog.findFirstOperation(
                scopeId,
                update.entity,
                entityId,
                'create',
                tx,
              );
              const matchesCurrent =
                handler.createPayloadMatches?.(currentEntity, createData) ?? false;
              const matchesRecordedCreate =
                !!recordedCreate &&
                (handler.createPayloadMatches?.(
                  (recordedCreate.payload ?? {}) as SyncValues,
                  createData,
                ) ??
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

          if (alreadyAppliedVersion !== null) return;

          // Positions follow ranks: a row that arrived, left, moved or was re-ranked renumbers
          // its container here, in the same transaction, without touching any row's version.
          await hooks.afterWrite?.({ update, scopeId, uow: tx });

          // The entity's version *after* the operation, read back so the client knows which base its next
          // edits rest on.
          const entityAfter = await handler.findById(entityId, tx).catch(() => undefined);
          const logged = await this.deps.appendOperationLog(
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
                this.deps.scopeColumnName,
              ),
            },
            tx,
          );
          writeResult = { logged, entityAfter };
        });
      } catch (error) {
        const classified = this.classify(error);
        if (classified?.kind === 'limit') {
          recordConflict('limit_exceeded', classified.message, conflictContext());
          // A device that keeps pushing what the plan refuses would say so every few seconds: one line per
          // scope is enough for the administrators to see a user is up against their plan.
          hooks.onLimitExceeded?.({
            userId,
            scopeId,
            entity: update.entity,
            message: classified.message,
          });
          continue;
        }
        if (classified?.kind === 'conflict') {
          // A twin may have committed between this op's pre-check and its conflicting write
          // (two tabs pushing the same batch): the key proves the effect already landed, so a
          // `version_conflict` against it would be false. A genuine concurrent edit carries a
          // different key, misses the lookup, and still conflicts below.
          if (update.clientOperationId) {
            const raced = await findIdempotentHit(
              scopeId,
              update,
              entityId,
              this.deps.handlers,
              this.deps.operationLog,
            );
            if (raced) {
              applied.push(raced);
              continue;
            }
          }
          const context = conflictContext();
          const clientVersion = classified.clientVersion ?? context.clientVersion;
          // It only makes sense for a `version_conflict` on an `update` of an entity that still exists - the
          // other reasons (deletion, broken reference, validation...) are not "the base went stale", they have
          // no field delta to compute.
          const changedFields =
            classified.reason === 'version_conflict' &&
            update.type === 'update' &&
            currentEntity &&
            typeof clientVersion === 'number'
              ? await getChangedFieldsSinceVersion(
                  this.deps.operationLog,
                  scopeId,
                  update.entity,
                  entityId,
                  clientVersion,
                  this.deps.scopeColumnName,
                )
              : undefined;
          const entityOperationVersion =
            classified.reason === 'version_conflict' &&
            (update.type === 'update' || update.type === 'delete') &&
            currentEntity
              ? await getEntityLastOperationVersion(
                  this.deps.operationLog,
                  scopeId,
                  update.entity,
                  entityId,
                )
              : undefined;
          recordConflict(classified.reason, classified.message, {
            ...context,
            // A duplicate answers with the row it duplicates - the client folds its own into it -
            // and with its own row as held here, when the server has one.
            ...(classified.existing
              ? {
                  serverEntity: serializeSyncEntity(classified.existing),
                  ...(currentEntity ? { ownEntity: serializeSyncEntity(currentEntity) } : {}),
                }
              : {}),
            clientVersion,
            serverVersion: classified.serverVersion ?? context.serverVersion,
            changedFields,
            entityOperationVersion,
          });
          continue;
        }
        if (classified?.kind === 'validation') {
          recordConflict(
            'validation',
            `Invalid payload for ${entityKey}: ${classified.message}`,
            conflictContext(),
          );
          continue;
        }
        // An unexpected failure while applying this operation. Before calling it a conflict, check
        // whether the op actually landed: a concurrent duplicate push (two tabs, retried batch)
        // can lose the (scopeId, clientOperationId) unique race after the twin committed, and
        // reporting that as 'unknown' would manufacture a conflict for an applied op.
        if (update.clientOperationId) {
          const raced = await findIdempotentHit(
            scopeId,
            update,
            entityId,
            this.deps.handlers,
            this.deps.operationLog,
          );
          if (raced) {
            applied.push(raced);
            continue;
          }
        }
        // Recorded as a conflict rather than taking the batch down: the user's other operations
        // can still be saved, and the client stops resending in a loop an operation that will
        // never go through.
        this.deps.logger?.error(`Failed to apply ${update.type} on ${entityKey}`, error);
        recordConflict(
          'unknown',
          `Failed to apply ${update.type} on ${entityKey}: ${(error as Error)?.message}`,
          conflictContext(),
        );
        continue;
      }

      if (alreadyAppliedVersion !== null) {
        applied.push({
          clientOperationId: update.clientOperationId,
          operationVersion: alreadyAppliedVersion,
          entityVersion: versionOf(currentEntity),
          entity: update.entity,
          entityId,
        });
        continue;
      }

      const { logged, entityAfter } = writeResult!;
      // Only now that the operation committed: collecting inside the transaction both reads stale
      // state and risks deleting bytes a rollback would resurrect the reference of. `currentEntity`
      // is still the pre-operation row here.
      await hooks.afterCommit?.({ update, currentEntity, scopeId, userId });
      lastOperationVersion = logged.operationVersion;
      applied.push({
        clientOperationId: update.clientOperationId,
        operationId: logged.id,
        operationVersion: logged.operationVersion,
        entityVersion: versionOf(entityAfter),
        entity: update.entity,
        entityId,
      });
      writtenUpdates.push(update);
    }

    if (applied.length > 0) {
      hooks.onAppliedBatch?.({
        scopeId,
        userId,
        appliedCount: applied.length,
        maxOperationVersion: lastOperationVersion,
      });

      // Best-effort history compaction: old update runs collapse into their final state. A
      // compaction failure must never fail the push that just succeeded.
      if (this.deps.compaction) {
        try {
          await this.deps.compaction.maybeCompactAfterPush(scopeId);
        } catch (error) {
          this.deps.logger?.error(`History compaction failed for scope ${scopeId}`, error);
        }
      }
    }

    await hooks.afterBatch?.({ scopeId, userId, writtenUpdates });

    return { lastOperationVersion, applied, conflicts };
  }
}

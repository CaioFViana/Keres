import { MAX_SYNC_BATCH_SIZE } from '../protocol/limits';
import type { SyncOperation, SyncValues } from '../protocol/SyncOperation';
import type { SyncAppliedOperation, SyncConflict } from '../protocol/SyncResults';
import { isOwnRow, type PolicyPort } from '../ports/PolicyPort';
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
import {
  applyOperationInTransaction,
  PushConflictError,
  versionOf,
  type PushHooks,
} from './PushApply';
import { ScopeAccessDeniedError } from './PullService';
import type { ServerEntityHandlerPort, ServerEntityPolicyContext } from './ServerEntityHandler';

export { PushConflictError, type PushHooks } from './PushApply';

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

    // Per-entity grants, when the host defines roles finer than one string. Resolved once here
    // for the pre-transaction gate and re-resolved inside each write transaction (see the
    // refresh passed to the apply step), so a downgrade mid-batch still lands. Absent capability
    // resolution keeps the legacy role rule exactly.
    const capabilities =
      (await this.deps.policy.resolveCapabilities?.(userId, scopeId)) ?? undefined;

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
        capabilities,
        update,
        scopeMeta: scope.meta,
      };

      /** Whether a conflict built from this row may describe it: never echo a row the caller cannot read. */
      const rowReadable = (row: SyncValues | undefined, id: string): boolean => {
        if (!row) return false;
        const grant = policyContext.capabilities?.read?.[update.entity];
        if (grant === undefined || grant === 'all') return true;
        if (grant === 'none') return false;
        if (grant === 'own') return isOwnRow(row, userId);
        return grant.includes(id);
      };

      /**
       * The current server row as a conflict snapshot, when the caller may read it. A refusal
       * without one leaves the client unable to revert an update to the server state: keeping
       * server would tombstone a live row, and discarding the quarantine would leave the
       * local edit standing diverged forever. Same pre-transaction read the denial path uses.
       */
      const readableSnapshot = async (): Promise<Partial<SyncConflict> | undefined> => {
        const current = entityId ? await handler.findById?.(entityId) : undefined;
        return current && rowReadable(current, entityId)
          ? {
              serverEntity: serializeSyncEntity(current),
              serverVersion: Number(current.version),
            }
          : undefined;
      };

      // An explicit capability denial is authoritative (a handler opt-in never overrides it) and
      // settles on the client as `permission_revoked` — discard, never resend. Without a grant
      // for this type the legacy rule stands: readers refused unless the handler opts in.
      const writeGrant = capabilities?.write?.[update.entity];
      if (writeGrant === false) {
        // A reader never held the pen (`unauthorized`, as before capabilities existed); any
        // other role was trusted to push in general, so a type-level denial reads as a
        // revocation the client settles by discarding rather than resending. A readable
        // current row rides along as the snapshot to discard back to — without it the client
        // cannot distinguish "revert to the server row" from "forget this row", and a local
        // edit discarded blind would tombstone a row the server still has.
        recordConflict(
          role === 'reader' ? 'unauthorized' : 'permission_revoked',
          `The caller's role does not permit changes to ${update.entity}.`,
          await readableSnapshot(),
        );
        continue;
      }
      if (
        writeGrant === undefined &&
        role === 'reader' &&
        handler.allowsReaderWrite?.(policyContext) !== true
      ) {
        recordConflict(
          'unauthorized',
          `Reader access does not permit changes to ${update.entity}.`,
        );
        continue;
      }

      const hookRefusal = await hooks.beforeApply?.({
        update,
        userId,
        scopeId,
        capabilities: policyContext.capabilities,
      });
      if (hookRefusal) {
        recordConflict(hookRefusal.reason, hookRefusal.message, await readableSnapshot());
        continue;
      }

      try {
        handler.assertOperationAllowed?.(policyContext);
      } catch (error) {
        const classified = this.classify(error);
        if (classified?.kind !== 'conflict') throw error;
        recordConflict(classified.reason, classified.message, await readableSnapshot());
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

      const holder: { currentEntity: SyncValues | undefined } = { currentEntity: undefined };

      /** Context the conflict screen uses to build the side-by-side comparison. */
      const conflictContext = (): Partial<SyncConflict> => ({
        // A row the caller's grants hide is never echoed — not its content, and (via the gates
        // on changedFields below) not even the names of the fields that moved since their base.
        serverEntity:
          holder.currentEntity && rowReadable(holder.currentEntity, entityId)
            ? serializeSyncEntity(holder.currentEntity)
            : null,
        attemptedChanges:
          update.type === 'create'
            ? update.data
            : update.type === 'update'
              ? update.changes
              : undefined,
        serverVersion: versionOf(holder.currentEntity),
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
        const outcome = await this.deps.transactions.run(async (tx) =>
          applyOperationInTransaction(
            {
              deps: this.deps,
              handler,
              hooks,
              policyContext,
              update,
              entityId,
              scopeId,
              userId,
              holder,
              refreshCapabilities: this.deps.policy.resolveCapabilities
                ? async (tx) =>
                    (await this.deps.policy.resolveCapabilities?.(userId, scopeId, tx)) ?? undefined
                : undefined,
            },
            tx,
          ),
        );
        alreadyAppliedVersion = outcome.alreadyAppliedVersion;
        if (outcome.alreadyAppliedVersion === null) {
          writeResult = { logged: outcome.logged!, entityAfter: outcome.entityAfter };
        }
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
            holder.currentEntity &&
            rowReadable(holder.currentEntity, entityId) &&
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
            holder.currentEntity &&
            rowReadable(holder.currentEntity, entityId)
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
            ...(classified.existing &&
            rowReadable(
              classified.existing,
              typeof classified.existing.id === 'string' ? classified.existing.id : entityId,
            )
              ? {
                  serverEntity: serializeSyncEntity(classified.existing),
                  ...(holder.currentEntity && rowReadable(holder.currentEntity, entityId)
                    ? { ownEntity: serializeSyncEntity(holder.currentEntity) }
                    : {}),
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
          entityVersion: versionOf(holder.currentEntity),
          entity: update.entity,
          entityId,
        });
        continue;
      }

      const { logged, entityAfter } = writeResult!;
      // Only now that the operation committed: collecting inside the transaction both reads stale
      // state and risks deleting bytes a rollback would resurrect the reference of. `currentEntity`
      // is still the pre-operation row here (the holder's).
      await hooks.afterCommit?.({ update, currentEntity: holder.currentEntity, scopeId, userId });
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

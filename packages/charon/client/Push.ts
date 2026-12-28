import {
  EMPTY_ARRANGED,
  onlyMoves,
  withoutDerivedPosition as stripDerivedPositionValue,
  type ArrangedMap,
} from '../core/arranged';
import { isFoldableDuplicate } from '../core/conflict';
import { detailOf, syncEntityKey } from '../core/operationLog';
import type { ClientDatabasePort, LocalOperationRow } from '../ports/ClientDatabasePort';
import type { SyncOperation } from '../protocol/SyncOperation';
import { MAX_SYNC_BATCH_SIZE } from '../protocol/limits';
import { SYNC_PROTOCOL_VERSION } from '../protocol/SyncProtocol';
import type { SyncConflict } from '../protocol/SyncResults';
import type { PushResponse } from '../protocol/Transport';
import type { ClientSyncContext } from './ClientSyncContext';
import { withOpLogLock } from './OpLogMutex';
import {
  createStillOnItsWay,
  inSettlingOrder,
  onlyMissingReference,
  waitingOperationIds,
} from './PushRefusals';
import { tryBuildSyncOperation } from './PushEnvelope';
import { quarantineUnpushableOperation } from './PushQuarantine';
import { rebasePendingOperations } from './PushRebase';
import { settleRefusedEntity } from './PushRefusalSettlement';

/** Host hooks for the refusals whose mechanics are entity-specific. */
export interface SyncPushOptions {
  maxRounds?: number;
  /** Arranged entities (derived position + container fields), supplied by the host. */
  arranged?: ArrangedMap;
  /**
   * The host's name for the scope column on its rows/payloads, stripped from wire data
   * alongside the generic `scopeId`. Defaults to `scopeId` only.
   */
  scopeColumnName?: string;
  /**
   * Validates one built operation before it is sent. Returns the quarantine reason, or
   * `null` when the operation may go. Default: accept every built operation.
   */
  validateOperation?: (operation: SyncOperation) => string | null;
  /** Folds a refused duplicate into its live twin. Default: record a conflict instead. */
  foldDuplicate?: (args: {
    context: ClientSyncContext;
    entityType: string;
    entityId: string;
    twin: Record<string, unknown>;
    relatedOps: readonly LocalOperationRow[];
    own: Record<string, unknown> | null;
  }) => Promise<Set<string>>;
  /** Settles refused route paths as one decision. Default: judge steps one by one. */
  foldRoutePaths?: (args: {
    context: ClientSyncContext;
    refused: readonly { entityType: string; entityId: string; group: readonly SyncConflict[] }[];
    pushedOperations: readonly LocalOperationRow[];
  }) => Promise<{ handled: Set<string>; conflicts?: number }>;
}

/**
 * A decoded push response; the legacy field name is tolerated for pre-per-operation servers,
 * and counters/results may be absent on those. `applied`/`conflicts` absence is the legacy
 * signal `applyPushResult` detects itself.
 */
export interface PushResultInput {
  readonly processed?: number;
  readonly maxOperationVersion?: number;
  readonly serverMaxOperationVersion?: number;
  readonly applied?: PushResponse['applied'];
  readonly conflicts?: PushResponse['conflicts'];
}

/** Rounds of push batches per cycle; a larger backlog continues on the next cycle. */
export const PUSH_MAX_ROUNDS = 50;

/**
 * What the server refused in a push. `conflicts` counts the changes the person has to decide on (quarantined ones
 * included); `refusals` are the server's conflicts that carry their reason, for the message to list. Automatic
 * cycles never show it; a save made by hand reads it to say what did not reach the server.
 */
export interface PushOutcomeReport {
  conflicts: number;
  refusals: SyncConflict[];
}

/** Builds and pushes local batches, then records the server's per-operation result. */
export class SyncPush {
  private readonly maxRounds: number;
  private outcome: PushOutcomeReport = { conflicts: 0, refusals: [] };

  public constructor(
    protected readonly context: ClientSyncContext,
    private readonly options: SyncPushOptions = {},
  ) {
    this.maxRounds = options.maxRounds ?? PUSH_MAX_ROUNDS;
  }

  /** The engine's dialect-free view of the local database. */
  private get database(): ClientDatabasePort {
    return this.context.database();
  }

  private get arranged(): ArrangedMap {
    return this.options.arranged ?? EMPTY_ARRANGED;
  }

  private withoutDerivedPosition(
    entityType: string,
    values: Record<string, unknown>,
  ): Record<string, unknown> {
    return stripDerivedPositionValue(entityType, values, this.arranged);
  }

  private isMoveOnly(entityType: string, values: Record<string, unknown>): boolean {
    return onlyMoves(entityType, values, this.arranged);
  }

  /** What the last push refused: read after `pushPendingOperations` by a save the person made by hand. */
  public get lastOutcome(): PushOutcomeReport {
    return this.outcome;
  }

  public async pushPendingOperations(): Promise<{ offline: boolean }> {
    const notifier = this.context.notifier();
    this.outcome = { conflicts: 0, refusals: [] };
    let totalApplied = 0;
    let totalConflicts = 0;
    // The conflicts the server returned in this push, for a save the person made by hand (see `PushOutcomeReport`).
    const refusals: SyncConflict[] = [];
    const quarantinedEntities = new Set<string>();
    let roundsRun = 0;
    let lastRemaining = 0;

    for (let chunk = 0; chunk < this.maxRounds; chunk += 1) {
      roundsRun = chunk + 1;
      const pending = await this.getPushableOperations();
      const mapped: { op: LocalOperationRow; update: SyncOperation }[] = [];
      for (const op of pending) {
        const built = tryBuildSyncOperation(op, this.options, this.context.logger);
        if (built.update) {
          mapped.push({ op, update: built.update });
        } else {
          // Visible quarantine: an op the server could never accept becomes a conflict the user
          // can discard, instead of sitting unsynced forever in silence. Leaving the queue counts
          // as progress, so the loop below keeps draining the remaining valid ops.
          try {
            await quarantineUnpushableOperation(this.context, op, built.reason);
          } catch (quarantineError) {
            // The conflicted mark may already have committed while the conflict row did not: the
            // op would sit out of every future queue with no conflict to resolve it, so release
            // it back and retry the quarantine on the next push instead of aborting this one.
            this.context.logger.debug(
              `Quarantine failed for operation ${op.id}, retrying on the next push:`,
              detailOf(quarantineError),
            );
            await this.database.setConflictState(op.id, null);
            continue;
          }
          quarantinedEntities.add(syncEntityKey(op.entityType, op.entityId));
        }
      }
      const prepared = mapped.slice(0, MAX_SYNC_BATCH_SIZE);
      if (mapped.length > prepared.length) {
        this.context.logger.debug(
          `Push batch capped at ${MAX_SYNC_BATCH_SIZE} for scope ${this.context.scopeId()}: ` +
            `sending ${prepared.length} of ${mapped.length} ready operations, ` +
            `${mapped.length - prepared.length} deferred to the next round.`,
        );
      }
      if (prepared.length === 0) break;

      if (chunk === 0) {
        this.context.logger.debug(
          `Pushing local operations for scope ${this.context.scopeId()} to server...`,
        );
      }

      const transport = this.context.transport();
      const pushResponse = await transport.push({
        scopeId: this.context.scopeId(),
        operations: prepared.map((entry) => entry.update) as unknown as SyncOperation[],
        clientId: '',
        protocolVersion: SYNC_PROTOCOL_VERSION,
        signal: this.context.abortSignal(),
      });
      const pushResult = pushResponse;
      const summary = await this.applyPushResult(
        pushResult,
        prepared.map((entry) => entry.op),
        {
          silent: true,
        },
      );
      totalApplied += summary.applied;
      totalConflicts += summary.conflicts;
      if (summary.conflicts > 0) refusals.push(...(pushResponse.conflicts ?? []));

      const remaining = await this.getPushableOperations();
      lastRemaining = remaining.length;
      if (remaining.length >= pending.length) {
        break;
      }
    }

    if (roundsRun >= this.maxRounds && lastRemaining > 0) {
      this.context.logger.debug(
        `Push hit the ${this.maxRounds}-round ceiling for scope ${this.context.scopeId()} with ` +
          `${lastRemaining} operations still queued; they continue on the next cycle.`,
      );
    }
    totalConflicts += quarantinedEntities.size;

    if (totalApplied > 0) {
      notifier.pushedUpdates?.(totalApplied);
    }
    if (totalConflicts > 0) {
      notifier.conflictsDetected?.(totalConflicts);
    }
    // Retention: synchronized history beyond the newest 100 is display-only weight. Best effort -
    // a trim failure must never fail the push that just succeeded.
    try {
      await this.database.trim(this.context.scopeId()!);
    } catch (trimError) {
      this.context.logger.debug(
        `Error trimming synchronized operations for scope ${this.context.scopeId()}:`,
        detailOf(trimError),
      );
    }
    this.outcome = { conflicts: totalConflicts, refusals };
    return { offline: false };
  }

  /**
   * Local operations that can go to the server: not yet synchronized and with no pending conflict.
   * Excluding the conflicted ones is what stops the cycle from resending forever an operation the server
   * has already refused.
   */
  private async getPushableOperations(): Promise<LocalOperationRow[]> {
    return this.database.readPushable(this.context.scopeId()!);
  }

  /**
   * Every local operation of one entity the server has not accepted yet - pushable AND parked in a
   * pending conflict - in the order they were made. Read under the op-log lock by its callers, so
   * an edit recorded a moment ago is never missed by a decision about the same entity.
   */
  public async getUnsyncedOperationsForEntity(
    entityType: string,
    entityId: string,
  ): Promise<LocalOperationRow[]> {
    return this.database.readPendingForEntity(this.context.scopeId()!, entityType, entityId);
  }

  public async rebasePendingOperations(
    pendingLocalOps: LocalOperationRow[],
    newEntityVersion?: number,
  ): Promise<void> {
    await rebasePendingOperations(this.context, pendingLocalOps, newEntityVersion);
  }

  /**
   * Processes the push's response: it marks as synchronized only the operations the server accepted and
   * turns the refused ones into pending conflicts.
   *
   * Before, any 2xx response marked *every* operation as synchronized, so a refused operation was silently
   * discarded - the user's edit simply disappeared.
   */
  public async applyPushResult(
    result: PushResultInput,
    pushedOperations: LocalOperationRow[],
    options: { silent?: boolean } = {},
  ): Promise<{ applied: number; conflicts: number }> {
    const notifier = this.context.notifier();

    if (!Array.isArray(result?.applied) && !Array.isArray(result?.conflicts)) {
      // A server predating per-operation results: all-or-nothing, versions assigned in batch
      // order. Stamping every op with the batch max would miss every echo (each op's real
      // version sits lower); counting back from the max restores the exact versions, since the
      // server bumps once per applied op. A concurrent interleaving may still shift one, but
      // that degrades to a bounded re-apply rather than missing every op of the batch.
      this.context.logger.debug(
        'SyncEngineService: server did not report per-operation results, assuming the whole batch was applied.',
      );
      const firstVersion =
        ((result?.maxOperationVersion ?? result?.serverMaxOperationVersion) || 0) -
        pushedOperations.length +
        1;
      await this.database.markBatchApplied(
        pushedOperations.map((op) => op.id),
        firstVersion,
      );
      this.context.events.emit('operation_log_updated', this.context.scopeId());
      return { applied: pushedOperations.length, conflicts: 0 };
    }

    const acceptedOperationIds = new Set<string>();
    for (const entry of result.applied || []) {
      if (!entry.clientOperationId) {
        continue;
      }
      acceptedOperationIds.add(entry.clientOperationId);
      await this.database.markApplied(entry.clientOperationId, entry.operationVersion);
    }

    // An accepted operation moved its entity on the server; a conflict still pending on it must
    // know, or its resolution would align the row to a version the server has left.
    for (const entry of result.applied || []) {
      if (!entry.entity || !entry.entityId) continue;
      await this.database.raiseConflictsServerVersion(
        this.context.scopeId()!,
        entry.entity,
        entry.entityId,
        entry.entityVersion,
      );
    }

    const pushedById = new Map(pushedOperations.map((op) => [op.id, op]));

    // Conflicts come per operation, but the decision is per entity: five refused edits on the same record
    // are one choice for the user, not five. The entity is read from the refused local operation when the
    // server echoed its id: a refusal of an envelope the server could not even parse may not name it.
    const conflictsByEntity = new Map<
      string,
      { entityType: string; entityId: string; group: SyncConflict[] }
    >();
    for (const conflict of result.conflicts || []) {
      const refusedOp = conflict.clientOperationId
        ? pushedById.get(conflict.clientOperationId)
        : undefined;
      const entityType = refusedOp?.entityType ?? conflict.entity;
      const entityId = refusedOp?.entityId ?? conflict.entityId;
      const key = syncEntityKey(entityType, entityId);
      const bucket = conflictsByEntity.get(key);
      if (bucket) {
        bucket.group.push(conflict);
      } else {
        conflictsByEntity.set(key, { entityType, entityId, group: [conflict] });
      }
    }

    let autoMergedCount = 0;
    // Duplicates fold first, missing references last (`pushRefusals.ts`).
    const refusedEntities = inSettlingOrder([...conflictsByEntity.values()]);
    const rewrittenByFolds = new Set<string>();
    const waiting = waitingOperationIds(result.conflicts || []);
    // A route's path is one decision, never step by step (`routePaths.ts`).
    const routePaths = await withOpLogLock(
      this.context.scopeId()!,
      () =>
        this.options.foldRoutePaths?.({
          context: this.context,
          refused: refusedEntities,
          pushedOperations,
        }) ?? Promise.resolve({ handled: new Set<string>(), conflicts: 0 }),
    );
    for (const { entityType, entityId, group } of refusedEntities) {
      if (routePaths.handled.has(syncEntityKey(entityType, entityId))) {
        autoMergedCount++;
        continue;
      }
      // Decided under the op-log lock against the entity's operations as they are NOW: the user may
      // have kept editing while the request was in flight, and those newer operations rest on the same
      // refused base - a merge must overlay and rebase them too, a conflict must hold them too.
      const merged = await withOpLogLock(this.context.scopeId()!, async () => {
        const duplicate = group.find(isFoldableDuplicate);
        if (duplicate && this.options.foldDuplicate) {
          const relatedOps = (
            await this.getUnsyncedOperationsForEntity(entityType, entityId)
          ).filter((op) => op.conflictState === null);
          const rewritten = await this.options.foldDuplicate({
            context: this.context,
            entityType,
            entityId,
            twin: duplicate.serverEntity!,
            relatedOps,
            own: duplicate.ownEntity ?? null,
          });
          for (const id of rewritten) rewrittenByFolds.add(id);
          return true;
        }
        if (
          group.every(
            (conflict) =>
              !!conflict.clientOperationId && rewrittenByFolds.has(conflict.clientOperationId),
          )
        ) {
          return true;
        }
        // What it points at may be a create of this same push that did not land yet (refused and
        // folded, rewritten, skipped): it stays queued and is judged again once that one lands. A
        // reference truly gone is refused again with nothing left on its way, and asks then.
        if (
          onlyMissingReference(group) &&
          (await createStillOnItsWay(
            this.database,
            pushedOperations,
            entityType,
            entityId,
            waiting,
          ))
        ) {
          return true;
        }
        return this.settleRefusedEntity(entityType, entityId, group);
      });
      if (merged) autoMergedCount++;
    }

    this.context.events.emit('operation_log_updated', this.context.scopeId());

    const appliedCount = (result.applied || []).length;
    const realConflictCount =
      conflictsByEntity.size - autoMergedCount + (routePaths.conflicts ?? 0);
    if (appliedCount > 0) {
      this.context.logger.debug(
        `Successfully pushed ${appliedCount} operations for scope ${this.context.scopeId()}.`,
      );
      if (!options.silent) {
        notifier.pushedUpdates?.(appliedCount);
      }
    }
    if (realConflictCount > 0 && !options.silent) {
      notifier.conflictsDetected?.(realConflictCount);
    }
    return { applied: appliedCount, conflicts: realConflictCount };
  }

  /**
   * Turns the server's refusals of one entity into a silent merge (returns true) or a pending
   * conflict. Runs under the op-log lock (see `applyPushResult`). The settlement itself lives
   * in `PushRefusalSettlement.ts`.
   */
  private async settleRefusedEntity(
    entityType: string,
    entityId: string,
    group: SyncConflict[],
  ): Promise<boolean> {
    return settleRefusedEntity(
      {
        context: this.context,
        isMoveOnly: (type, values) => this.isMoveOnly(type, values),
        withoutDerivedPosition: (type, values) => this.withoutDerivedPosition(type, values),
        getUnsyncedOperationsForEntity: (type, id) => this.getUnsyncedOperationsForEntity(type, id),
      },
      entityType,
      entityId,
      group,
    );
  }
}

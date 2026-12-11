import {
  findContestedFields,
  mergeLocalOperationPayloads,
  syncConflictValuesDiffer,
} from '../core/conflict.js';
import {
  EMPTY_ARRANGED,
  onlyMoves,
  onlyPlaces,
  withoutDerivedPosition as stripDerivedPositionValue,
  type ArrangedMap,
} from '../core/arranged.js';
import { deriveBaseVersion, throwIfSyncAborted } from '../core/operationLog.js';
import type { ScopeFingerprint } from '../ports/ClientDatabasePort.js';
import type { ClientEntityHandler } from '../ports/ClientEntityHandler.js';
import type { LocalOperationRow } from '../ports/ClientDatabasePort.js';
import type { ClientDatabasePort } from '../ports/ClientDatabasePort.js';
import type {
  SyncCreateOperation,
  SyncDeleteOperation,
  SyncOperation,
  SyncUpdateOperation,
} from '../protocol/SyncOperation.js';
import { MAX_SYNC_PULL_BATCH } from '../protocol/limits.js';
import type { ClientSyncContext } from './ClientSyncContext.js';
import { withOpLogLock } from './OpLogMutex.js';

/** The per-page state a host's pull-extras builder maps to its request extras. */
export interface PullPageState {
  readonly cursor: number;
  readonly extrasCursor: number;
  readonly fingerprint: ScopeFingerprint | null;
}

export interface SyncPullOptions<TExtras = unknown> {
  context: ClientSyncContext<TExtras>;
  rebasePendingOperations: (
    operations: LocalOperationRow[],
    newEntityVersion?: number,
  ) => Promise<void>;
  /** Arranged entities (derived position + container fields), supplied by the host. */
  arranged?: ArrangedMap;
  /** Entity whose delivered operations advance the second (extras) cursor within a cycle. */
  extrasCursorEntity?: string;
  /** Builds one page's request extras from the loop state. Default: no extras. */
  buildRequestExtras?: (state: PullPageState) => TExtras;
  /** Reads the fingerprint a page's response extras carry, for the following pages. */
  fingerprintFromExtras?: (extras: TExtras | undefined) => ScopeFingerprint | undefined;
  /** Combines consecutive pages' response extras. Default: the latest page wins. */
  mergeExtras?: (previous: TExtras | undefined, next: TExtras | undefined) => TExtras | undefined;
}

/** Pages of pull batches per cycle; a larger backlog continues on the next cycle. */
export const PULL_MAX_PAGES = 20;

export interface FetchRemoteUpdatesInput {
  /** Highest server operation already applied; pages start after it. */
  lastSyncedLog: number;
  lastPublicFavoriteLog: number;
  /**
   * Host tag describing the scope's sharing behavior. The generic loop never interprets it:
   * whether a fingerprint is computed/sent is the host's decision, made before the call
   * (see `favoritesFingerprint` below); the tag rides along for logging/hooks.
   */
  favoriteBehavior: string;
  /** Fingerprint to send with the first page, or `null` to send none. */
  favoritesFingerprint?: ScopeFingerprint | null;
  /** Page ceiling for this fetch; defaults to PULL_MAX_PAGES. */
  maxPages?: number;
}

export interface FetchRemoteUpdatesResult<TExtras = unknown> {
  updates: SyncOperation[];
  extras: TExtras;
}

/** Parses a local op payload without ever throwing; null means corrupted or not an object. */
function parseLocalOpPayload(payload: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(payload);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Applies remote operations while preserving and surfacing unsent local edits. */
export class SyncPull<TExtras = unknown> {
  protected readonly context: ClientSyncContext<TExtras>;
  private readonly rebasePendingOperations: SyncPullOptions<TExtras>['rebasePendingOperations'];
  private readonly options: SyncPullOptions<TExtras>;

  public constructor(options: SyncPullOptions<TExtras>) {
    this.context = options.context;
    this.options = options;
    this.rebasePendingOperations = options.rebasePendingOperations;
  }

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

  private isPlacementOnly(entityType: string, values: Record<string, unknown>): boolean {
    return onlyPlaces(entityType, values, this.arranged);
  }

  /**
   * Fetches every remote update since `lastSyncedLog`, following pages until one comes back
   * incomplete so as not to leave a large backlog for the next cycle.
   */
  public async fetchRemoteUpdates(
    input: FetchRemoteUpdatesInput,
  ): Promise<FetchRemoteUpdatesResult<TExtras>> {
    const scopeId = this.context.scopeId();
    const transport = this.context.transport();
    const signal = this.context.abortSignal();
    const { lastSyncedLog, lastPublicFavoriteLog } = input;

    // The roster checksum lets a public story's server skip re-sending every favorite on
    // every pull. The host computes it (see the input) and each page's response extras may
    // replace it for the following pages, so a large backlog does not repeat the snapshot.
    let pageFingerprint: ScopeFingerprint | null = input.favoritesFingerprint ?? null;

    this.context.logger.debug(
      `Pulling remote updates for scope ${scopeId} since version ${lastSyncedLog}...`,
    );
    const remoteUpdates: SyncOperation[] = [];
    let accumulatedExtras: TExtras | undefined;
    let pullCursor = lastSyncedLog;
    let pageFavoriteCursor = lastPublicFavoriteLog;
    const maxPages = input.maxPages ?? PULL_MAX_PAGES;
    let pagesFetched = 0;
    let backlogExhausted = false;
    for (let page = 0; page < maxPages; page += 1) {
      pagesFetched = page + 1;
      throwIfSyncAborted(signal);
      const pullResponse = await transport.pull({
        scopeId,
        cursor: pullCursor,
        limit: MAX_SYNC_PULL_BATCH,
        clientId: '',
        protocolVersion: 0,
        signal,
        extras: this.options.buildRequestExtras?.({
          cursor: pullCursor,
          extrasCursor: pageFavoriteCursor,
          fingerprint: pageFingerprint,
        }),
      });
      const pageUpdates = pullResponse.operations ?? [];
      const pageFingerprintFromExtras = this.options.fingerprintFromExtras?.(pullResponse.extras);
      if (pageFingerprintFromExtras) {
        pageFingerprint = pageFingerprintFromExtras;
      }
      accumulatedExtras =
        this.options.mergeExtras?.(accumulatedExtras, pullResponse.extras) ?? pullResponse.extras;
      remoteUpdates.push(...pageUpdates);
      if (pageUpdates.length === 0) {
        backlogExhausted = true;
        break;
      }
      pullCursor = Math.max(
        pullCursor,
        ...pageUpdates.map((update) => update.operationVersion || 0),
      );
      // The extras cursor advances within the cycle too: without this every page re-fetches
      // the same extras rows until the page ceiling. It tracks delivered rows of the host's
      // extras entity only - the page max may belong to a main row sitting above undelivered
      // extras, and adopting it would skip them.
      if (this.options.extrasCursorEntity) {
        const deliveredExtrasVersions = pageUpdates
          .filter((update) => update.entity === this.options.extrasCursorEntity)
          .map((update) => update.operationVersion || 0);
        if (deliveredExtrasVersions.length > 0) {
          pageFavoriteCursor = Math.max(pageFavoriteCursor, ...deliveredExtrasVersions);
        }
      }
      if (pageUpdates.length < MAX_SYNC_PULL_BATCH) {
        backlogExhausted = true;
        break;
      }
    }
    // The ceiling warning only fires when paging stopped for running out of pages: a short
    // final page proves the backlog is drained, even on the last allowed page.
    if (pagesFetched >= maxPages && !backlogExhausted) {
      this.context.logger.debug(
        `Pull reached the ${maxPages}-page ceiling for scope ${scopeId} with ` +
          `${remoteUpdates.length} updates collected; any remaining backlog continues on the next cycle.`,
      );
    }
    return { updates: remoteUpdates, extras: accumulatedExtras as TExtras };
  }

  /**
   * A remote operation moved the entity's version: conflicts still pending on the entity must
   * know, or resolving them would align the row to a version the server has left.
   */
  public async foldVersionIntoConflicts(update: SyncOperation): Promise<void> {
    if (!update.id) return;
    await this.database.raiseConflictsServerVersion(
      this.context.scopeId()!,
      update.entity,
      update.id,
      update.version,
    );
  }

  public async isOwnEchoedOperation(update: SyncOperation): Promise<boolean> {
    if (!update.operationVersion) {
      return false;
    }
    if (update.clientOperationId && (await this.settleLostAck(update))) return true;
    // Entity-scoped, not version-only: a synced op carrying a stale or foreign version must
    // never mask a concurrent operation that happens to sit at that version - versions are
    // unique per story, so a true echo always matches the entity too.
    return this.database.hasServerEcho(
      this.context.scopeId()!,
      update.operationVersion,
      update.entity,
      update.id ?? '',
    );
  }

  /**
   * An operation of this device the server applied although its push answer never arrived: the
   * pull carries the device's own id for it. It is settled as its ack would have (synced, with
   * the server's version) and then skipped as an echo - reconciled as someone else's edit, it
   * would rebase the very operation it is, one version past the server.
   */
  private async settleLostAck(update: SyncOperation): Promise<boolean> {
    const op = await this.database.readById(update.clientOperationId!);
    if (!op || op.storyId !== this.context.scopeId() || op.isSynced) return false;
    await this.database.markApplied(op.id, update.operationVersion!);
    await this.database.setConflictState(op.id, null);
    // Held in a conflict meanwhile: that conflict was about whether it could land, and it did.
    if (
      op.conflictState !== null &&
      (await this.database.detachLandedOperation(this.context.scopeId()!, op.id))
    ) {
      this.context.events.emit('sync_conflicts_changed', this.context.scopeId());
    }
    // As its ack would have: whatever still waits on the entity learns the server's version.
    await this.foldVersionIntoConflicts(update);
    return true;
  }

  /**
   * Applies a remote create tolerating that the entity may already exist.
   *
   * A raw `insert` would fail when repeating the operation (for instance if an earlier push's response
   * was lost and the server returned the create in the next pull), and the failure was counted as "error
   * applying a remote update" without anything actually having gone wrong.
   */
  public async applyRemoteCreate(
    update: SyncOperation,
    handler: ClientEntityHandler,
  ): Promise<void> {
    const createUpdate = update as SyncCreateOperation;
    const existing = update.id ? await handler.getById(update.id) : undefined;

    if (!existing) {
      // The pull never carries `storyId` (the server strips it, and so does
      // `protectRemoteUpdate`), and a dozen handlers insert `data` as it comes: every remote
      // create of a scene, choice, item, route... failed its NOT NULL `story_id` - three
      // failures, then retired, so another device's new scenes never appeared here. The story
      // is known: the one being synchronized.
      const table = this.database.entityHasStoryColumn(update.entity);
      const scoped = table
        ? ({
            ...createUpdate,
            data: { ...createUpdate.data, storyId: this.context.scopeId() },
          } as SyncCreateOperation)
        : createUpdate;
      await handler.applyCreate(scoped, this.context.scopeId()!);
      return;
    }

    await handler.applyUpdate(
      {
        ...createUpdate,
        type: 'update',
        id: update.id!,
        changes: {
          // An arranged row's position follows its rank here; the create's copy is not written.
          ...this.withoutDerivedPosition(update.entity, createUpdate.data ?? {}),
          version:
            typeof createUpdate.data?.version === 'number'
              ? createUpdate.data.version
              : (createUpdate.version ?? 0),
        },
      } as SyncUpdateOperation,
      this.context.scopeId()!,
    );
  }

  /**
   * Applies a remote deletion and brings the tombstone up to the server's: its content, when the
   * deletion carries it, and its version. The entity handlers only flip the flags - without this
   * the local row stayed one version behind the server's after every remote delete (a later
   * restore or edit rested on a stale base), and its fields kept whatever this device last had.
   * The version only ever moves up (`max`), so replaying an older deletion cannot drag it back.
   */
  public async applyRemoteDelete(
    update: SyncDeleteOperation,
    handler: ClientEntityHandler,
    tx?: unknown,
  ): Promise<void> {
    await handler.applyDelete(update, this.context.scopeId());
    if (!this.database.entityExists(update.entity) || !update.id) return;
    const tombstone = this.database.entityColumns(update.entity, update.data ?? {});
    delete tombstone.isDeleted;
    delete tombstone.deletedAt;
    // Exactly the server's (an older deletion replayed after a restore never reaches here -
    // `maskSupersededUpdate` drops it).
    const version = typeof update.version === 'number' ? { version: update.version } : {};
    if (Object.keys(tombstone).length === 0 && !('version' in version)) return;
    await this.database.writeEntityFields(
      update.entity,
      update.id,
      { ...tombstone, ...version },
      tx,
    );
  }

  /**
   * Brings a row's content in line with this device's own operation as the server recorded it.
   * Its version already holds - this device made the operation - but its fields may not: the
   * server records what it stored, which it may have normalized (a pair of ids sorted), a
   * keep-local deletion abandons the edits made before it, and a tombstone keeps whatever it had
   * while deleted. Only fields that differ are written. Only called with no local operation
   * pending on the entity, and with fields later history rewrote already masked out.
   */
  public async alignEchoedWholeRow(
    update: SyncOperation,
    handler: ClientEntityHandler,
  ): Promise<void> {
    if (update.type === 'delete') {
      if ((update as SyncDeleteOperation).data) {
        await this.applyRemoteDelete(update as SyncDeleteOperation, handler);
      }
      return;
    }
    if (update.type !== 'update' && update.type !== 'create') return;
    const written = this.withoutDerivedPosition(
      update.entity,
      update.type === 'create'
        ? { ...((update as SyncCreateOperation).data ?? {}) }
        : { ...((update as SyncUpdateOperation).changes ?? {}) },
    );
    const local = (await handler.getById(update.id ?? '')) as Record<string, unknown> | undefined;
    if (!local) return;
    const changes = Object.fromEntries(
      Object.entries(written).filter(
        ([field, value]) =>
          !['version', 'updatedAt', 'createdAt', 'id', 'storyId'].includes(field) &&
          field in local &&
          syncConflictValuesDiffer(value, local[field]),
      ),
    );
    if (Object.keys(changes).length === 0) return;
    await handler.applyUpdate(
      {
        ...update,
        type: 'update',
        changes,
      } as SyncUpdateOperation,
      this.context.scopeId(),
    );
  }

  /**
   * Records an operation coming from the server in the local log.
   *
   * The id used is the operation's id *on the server*. It used to be the entity's id, which made the
   * second operation on the same entity collide on the primary key - the failure was swallowed and
   * reported to the user as "failed to apply remote updates".
   *
   * The local `operationVersion` comes from the story's own counter (same lock as local writers),
   * NOT from the server: the column holds a single per-story sequence, while the server's number
   * lives in `serverOperationVersion`. Numbering recorded rows with server versions would collide
   * with local rows once both counters advance past the import point (same base, independent
   * increments) and trip the unique index. A re-recorded op (same server id) is still skipped by
   * `onConflictDoNothing`, at the cost of a harmless gap in the counter.
   */
  public async recordRemoteOperationLocally(update: SyncOperation, tx?: unknown): Promise<void> {
    const payloadToStore =
      update.type === 'create'
        ? update.data
        : update.type === 'update'
          ? update.changes
          : { id: update.id }; // For delete, just store the ID

    const storyId = this.context.scopeId()!;
    // The insert and the counter bump commit together: a crash between them re-issues a taken
    // version on the next record. A caller holding the op-log lock and its own transaction (the
    // pull applier, covering apply+record) passes the transaction in; standalone callers take
    // the lock and a transaction of their own. The lock is NOT reentrant, so the two paths
    // never mix: a transaction given means the caller already holds the lock.
    const record = {
      id: update.operationId || undefined,
      storyId,
      userId: update.originatingUser || 'unknown',
      operationType: update.type,
      entityType: update.entity,
      entityId: update.id!,
      payload: payloadToStore,
      operationTime: update.operationTime,
      serverOperationVersion: update.operationVersion || 0,
    };
    if (tx) {
      await this.database.appendRemote(record, tx);
      return;
    }
    await withOpLogLock(storyId, async () => {
      await this.database.appendRemote(record);
    });
  }

  /**
   * Reconciles a remote update with local edits on the same entity that have not been accepted yet.
   *
   * The rule is to preserve what the person did: fields only the server changed are applied, fields the
   * person also changed keep their value and become a conflict for them to decide. Before, the remote
   * update was written on top and the offline edit disappeared with no warning.
   *
   * `pendingLocalOps` holds every unsynchronized operation of the entity, including the ones already
   * parked in a pending conflict: a remote operation arriving while that conflict is open must fold
   * into it (`refreshServerSnapshot`), or resolving later would write back the snapshot taken when
   * the conflict opened - a server state that no longer exists.
   */
  public async reconcileRemoteUpdate(
    update: SyncOperation,
    pendingLocalOps: LocalOperationRow[],
    handler: ClientEntityHandler,
  ): Promise<{ conflicted: boolean }> {
    const entityId = update.id!;
    const fieldOps = pendingLocalOps;
    const pushableOps = fieldOps.filter((op) => op.conflictState === null);
    const hasOpenConflict = pushableOps.length < fieldOps.length;
    const refreshOpenConflict = async (serverValues: Record<string, unknown>) => {
      if (!hasOpenConflict) return;
      await this.context.conflictService().refreshServerSnapshot({
        scopeId: this.context.scopeId()!,
        entityType: update.entity,
        entityId,
        serverValues: this.withoutDerivedPosition(update.entity, serverValues),
        serverVersion: update.version ?? null,
      });
    };

    // The pending chain rests on the server version its first operation names, and every path that
    // sets that base (a pull, a silent merge, a resolution) brought the row to the server's state at
    // it. A remote operation at or below the base is history this row already holds - typically one a
    // lagging pull delivers after a silent merge absorbed it from the server's row. Reconciling it
    // again would dispute the user's own newer edits with a value they already saw and replaced.
    // Deletions excepted: a deletion skipped as history is lost for good (its tombstone never lands,
    // or the row stays alive), while held here already it settles harmlessly below.
    const pushableBase = pushableOps[0]
      ? deriveBaseVersion(parseLocalOpPayload(pushableOps[0].payload) ?? {})
      : undefined;
    if (
      !hasOpenConflict &&
      update.type !== 'delete' &&
      typeof update.version === 'number' &&
      typeof pushableBase === 'number' &&
      update.version <= pushableBase
    ) {
      return { conflicted: false };
    }
    const rebaseOnto = async (version: number | undefined) => {
      // The rebase only ever moves forward: a remote operation older than the local base (history
      // the device already absorbed, see `maskSupersededUpdate`) must not drag the chain back.
      // Operations parked in a conflict are not rebased - the resolution rebases what it keeps.
      if (typeof version === 'number' && (pushableBase === undefined || version > pushableBase)) {
        await this.rebasePendingOperations(pushableOps, version);
      }
    };

    const localWantsDelete = fieldOps.some((op) => op.operationType === 'delete');
    const localValues = mergeLocalOperationPayloads(fieldOps);
    const localOperationIds = fieldOps.map((op) => op.id);
    const localOperationType = localWantsDelete
      ? 'delete'
      : fieldOps.some((op) => op.operationType === 'create')
        ? 'create'
        : 'update';

    const firstOpSnapshot = fieldOps[0] ? parseLocalOpPayload(fieldOps[0].payload) : null;
    const recordConflict = async (
      reason: 'deleted_on_server' | 'edited_on_server' | 'concurrent_edit',
      serverValues: Record<string, unknown> | null,
    ) =>
      this.context.conflictService().recordConflict({
        scopeId: this.context.scopeId()!,
        entityType: update.entity,
        entityId,
        reason,
        localOperationType,
        localOperationIds,
        localValues,
        serverValues: serverValues
          ? this.withoutDerivedPosition(update.entity, serverValues)
          : null,
        clientVersion: fieldOps[0]
          ? await this.deriveFreshClientVersion(fieldOps[0], firstOpSnapshot)
          : null,
        serverVersion: update.version ?? null,
        message:
          update.type === 'delete'
            ? `Server deleted ${update.entity} ${entityId} while it had unsynced local edits.`
            : `Server and local changes overlap on ${update.entity} ${entityId}.`,
      });

    if (update.type === 'delete') {
      if (localWantsDelete) {
        // Both sides deleted: the same intent, nothing to decide.
        await this.applyRemoteDelete(update as SyncDeleteOperation, handler);
        await refreshOpenConflict({ ...(update as SyncDeleteOperation).data, isDeleted: true });
        return { conflicted: false };
      }
      if (!hasOpenConflict && this.isMoveOnly(update.entity, localValues)) {
        // Only a move of the row waited here: the deletion loses nothing of it, so it lands and
        // the move is dropped - asking about the place of something gone would decide nothing.
        await this.database.markAbandoned(localOperationIds);
        await this.applyRemoteDelete(update as SyncDeleteOperation, handler);
        return { conflicted: false };
      }
      // The remote deletion is deliberately not applied: discarding what the person wrote here would take
      // away their chance to recover the entity.
      // The tombstone the deletion carries is the snapshot: accepting the deletion then leaves
      // this row equal to the server's, not holding the abandoned local values.
      await recordConflict('deleted_on_server', {
        ...(update as SyncDeleteOperation).data,
        isDeleted: true,
        version: update.version,
      });
      return { conflicted: true };
    }

    // Only scalar types reach the merge below: delete is handled above. An unknown type carries no
    // interpretable values - rebasing onto nothing would silently advance past it, so fail closed
    // instead. Unreachable through the batch applier (it stops unknown types before dispatch);
    // this guards future direct callers.
    // (Hoisted: after the checks below, the type union narrows `update` to `never` - which is
    // exactly the point, since only foreign runtime data can arrive here.)
    const remoteType: string = update.type;
    const remoteEntity: string = update.entity;
    if (update.type !== 'create' && update.type !== 'update') {
      throw new Error(
        `SyncPull: cannot reconcile remote operation type '${remoteType}' for ${remoteEntity} ${entityId}.`,
      );
    }
    const remoteValues: Record<string, unknown> =
      update.type === 'create'
        ? { ...(update as SyncCreateOperation).data }
        : { ...(update as SyncUpdateOperation).changes };

    if (localWantsDelete) {
      // A remote edit that only moved the row changes nothing the deletion would lose. The row
      // still takes the new place: should the deletion be given up later, it comes back where the
      // server has it.
      if (this.isPlacementOnly(update.entity, remoteValues)) {
        const placement = Object.fromEntries(
          Object.entries(remoteValues).filter(([key]) => key !== 'version'),
        );
        if (Object.keys(placement).length > 0) {
          await handler.applyUpdate(
            {
              ...update,
              type: 'update',
              id: entityId,
              changes: placement,
            } as SyncUpdateOperation,
            this.context.scopeId()!,
          );
        }
        await rebaseOnto(update.version);
        await refreshOpenConflict(remoteValues);
        return { conflicted: false };
      }
      await recordConflict('edited_on_server', remoteValues);
      return { conflicted: true };
    }

    // A place is never a dispute: this device's rank reaches the server after the remote one, and
    // the last move to land is the row's place everywhere - so a pending local rank stays.
    const contestedFields = findContestedFields(localValues, remoteValues).filter(
      (field) => field !== 'rank',
    );
    // `version` is not merged as a field: with local work pending, the row's version belongs to the
    // local chain, and the rebase below is what moves it (to the remote version plus the chain).
    // Writing the remote version here regressed the row whenever the rebase rightly did not run.
    const mergeableEntries = Object.entries(remoteValues).filter(
      ([key]) =>
        key !== 'version' &&
        !contestedFields.includes(key) &&
        !(key === 'rank' && 'rank' in localValues),
    );

    if (mergeableEntries.length > 0) {
      await handler.applyUpdate(
        {
          ...update,
          type: 'update',
          id: entityId,
          changes: Object.fromEntries(mergeableEntries),
        } as SyncUpdateOperation,
        this.context.scopeId()!,
      );
    }

    if (contestedFields.length === 0) {
      // The two edits fit together. The local one only has to be rebased onto the new version, and then it
      // goes through on the next push without bothering the user with a decision.
      await rebaseOnto(update.version);
      await refreshOpenConflict(remoteValues);
      return { conflicted: false };
    }

    await recordConflict('concurrent_edit', remoteValues);
    return { conflicted: true };
  }

  /**
   * The base the conflicted edit rests on, re-read from the database: an earlier remote update in
   * the same batch may have rebased these ops already (the rebase writes only to the DB), leaving
   * the in-memory snapshot stale. Falls back to the snapshot when the row is gone, and to null when
   * the payload cannot be parsed at all - never throws. Only the version is re-read; the merge above
   * is untouched, since version is bookkeeping the merge already ignores.
   */
  private async deriveFreshClientVersion(
    op: LocalOperationRow,
    snapshot: Record<string, unknown> | null,
  ): Promise<number | null> {
    try {
      const row = await this.database.readById(op.id);
      const fresh = row ? parseLocalOpPayload(row.payload) : null;
      const version = fresh ? deriveBaseVersion(fresh) : undefined;
      if (typeof version === 'number') return version;
    } catch {
      // Fall through to the in-memory snapshot below.
    }
    if (!snapshot) {
      this.context.logger.warn(
        `Local operation ${op.id} has a payload that cannot be parsed; recording the conflict without a client version.`,
      );
      return null;
    }
    return deriveBaseVersion(snapshot) ?? null;
  }
}

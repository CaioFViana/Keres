import { syncConflictValuesDiffer } from '../core/conflict';
import {
  EMPTY_ARRANGED,
  onlyMoves,
  onlyPlaces,
  withoutDerivedPosition as stripDerivedPositionValue,
  type ArrangedMap,
} from '../core/arranged';
import { throwIfSyncAborted } from '../core/operationLog';
import type { ScopeFingerprint } from '../ports/ClientDatabasePort';
import type { ClientEntityHandler } from '../ports/ClientEntityHandler';
import type { LocalOperationRow } from '../ports/ClientDatabasePort';
import type { ClientDatabasePort } from '../ports/ClientDatabasePort';
import type {
  SyncCreateOperation,
  SyncDeleteOperation,
  SyncOperation,
  SyncUpdateOperation,
} from '../protocol/SyncOperation';
import { MAX_SYNC_PULL_BATCH } from '../protocol/limits';
import { SYNC_PROTOCOL_VERSION } from '../protocol/SyncProtocol';
import type { ClientSyncContext } from './ClientSyncContext';
import { withOpLogLock } from './OpLogMutex';
import { reconcileRemoteUpdate as reconcileRemoteUpdateOp } from './PullReconcile';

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
  /**
   * The host's name for the scope column on its entity rows, written into a remote
   * create's data when the row is applied. Defaults to `scopeId`.
   */
  scopeColumnName?: string;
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

export interface FetchRemoteUpdatesInput<TExtras = unknown> {
  /** Highest server operation already applied; pages start after it. */
  lastSyncedLog: number;
  /** Cursor of the host's extras entity: where the extras stream was left last cycle. */
  extrasCursor: number;
  /** Fingerprint to send with the first page, or `null` to send none. */
  fingerprint?: ScopeFingerprint | null;
  /** Page ceiling for this fetch; defaults to PULL_MAX_PAGES. */
  maxPages?: number;
  /**
   * Host request-extras overrides merged over `buildRequestExtras` on every page (undefined
   * entries never override): how a host tells the server what it already applied — a
   * capability epoch, a hidden-types list — without a second channel.
   */
  requestExtras?: Partial<TExtras>;
}

export interface FetchRemoteUpdatesResult<TExtras = unknown> {
  updates: SyncOperation[];
  extras: TExtras;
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
    const { lastSyncedLog, extrasCursor } = input;

    // The host fingerprint lets the server skip re-sending extras rows the client already
    // holds. The host computes it (see the input) and each page's response extras may
    // replace it for the following pages, so a large backlog does not repeat the snapshot.
    let pageFingerprint: ScopeFingerprint | null = input.fingerprint ?? null;

    this.context.logger.debug(
      `Pulling remote updates for scope ${scopeId} since version ${lastSyncedLog}...`,
    );
    const remoteUpdates: SyncOperation[] = [];
    let accumulatedExtras: TExtras | undefined;
    let pullCursor = lastSyncedLog;
    let pageExtrasCursor = extrasCursor;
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
        protocolVersion: SYNC_PROTOCOL_VERSION,
        signal,
        extras: (() => {
          const built = this.options.buildRequestExtras?.({
            cursor: pullCursor,
            extrasCursor: pageExtrasCursor,
            fingerprint: pageFingerprint,
          });
          if (!input.requestExtras) return built;
          const merged: Record<string, unknown> = { ...(built as Record<string, unknown>) };
          for (const [key, value] of Object.entries(input.requestExtras)) {
            if (value !== undefined) merged[key] = value;
          }
          return merged as TExtras;
        })(),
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
          pageExtrasCursor = Math.max(pageExtrasCursor, ...deliveredExtrasVersions);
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
    // unique per scope, so a true echo always matches the entity too.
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
    if (!op || op.scopeId !== this.context.scopeId() || op.isSynced) return false;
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
      // The pull never carries `scopeId` (the server strips it, and so does
      // `protectRemoteUpdate`), and a dozen handlers insert `data` as it comes: every remote
      // create of a record failed its NOT NULL `scope_id` - three
      // failures, then retired, so another device's new records never appeared here. The scope
      // is known: the one being synchronized.
      const table = this.database.entityHasScopeColumn(update.entity);
      const scoped = table
        ? ({
            ...createUpdate,
            data: {
              ...createUpdate.data,
              [this.options.scopeColumnName ?? 'scopeId']: this.context.scopeId(),
            },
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
          !['version', 'updatedAt', 'createdAt', 'id', 'scopeId'].includes(field) &&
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
   * The local `operationVersion` comes from the scope's own counter (same lock as local writers),
   * NOT from the server: the column holds a single per-scope sequence, while the server's number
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

    const scopeId = this.context.scopeId()!;
    // The insert and the counter bump commit together: a crash between them re-issues a taken
    // version on the next record. A caller holding the op-log lock and its own transaction (the
    // pull applier, covering apply+record) passes the transaction in; standalone callers take
    // the lock and a transaction of their own. The lock is NOT reentrant, so the two paths
    // never mix: a transaction given means the caller already holds the lock.
    const record = {
      id: update.operationId || undefined,
      scopeId,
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
    await withOpLogLock(scopeId, async () => {
      await this.database.appendRemote(record);
    });
  }

  /**
   * Reconciles one remote update against the entity's pending local operations; the rule and
   * its branches live in `PullReconcile.ts`.
   */
  public async reconcileRemoteUpdate(
    update: SyncOperation,
    pendingLocalOps: LocalOperationRow[],
    handler: ClientEntityHandler,
  ): Promise<{ conflicted: boolean }> {
    return reconcileRemoteUpdateOp(
      {
        context: this.context,
        database: this.database,
        rebasePendingOperations: this.rebasePendingOperations,
        withoutDerivedPosition: (entityType, values) =>
          this.withoutDerivedPosition(entityType, values),
        isMoveOnly: (entityType, values) => this.isMoveOnly(entityType, values),
        isPlacementOnly: (entityType, values) => this.isPlacementOnly(entityType, values),
        applyRemoteDelete: (remoteUpdate, remoteHandler) =>
          this.applyRemoteDelete(remoteUpdate, remoteHandler),
      },
      update,
      pendingLocalOps,
      handler,
    );
  }
}

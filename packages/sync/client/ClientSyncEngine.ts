import { detailOf, throwIfSyncAborted } from '../core/operationLog.js';
import type { ClientDatabasePort } from '../ports/ClientDatabasePort.js';
import type { ClientEntityHandler } from '../ports/ClientEntityHandler.js';
import type { ConflictRecorderPort } from '../ports/ConflictRecorderPort.js';
import type { TransportPort } from '../ports/TransportPort.js';
import type { SyncOperation } from '../protocol/SyncOperation.js';
import type { SyncConflict } from '../protocol/SyncResults.js';
import {
  silentClientSyncLogger,
  type ClientNotifierPort,
  type ClientSyncContext,
  type ClientSyncLogger,
} from './ClientSyncContext.js';
import { SyncPull, type SyncPullOptions } from './Pull.js';
import { SyncPullApply } from './PullApply.js';
import { SyncPush, type PushOutcomeReport, type SyncPushOptions } from './Push.js';
import { SyncScheduler, type SyncCycleOutcome } from './Scheduler.js';

/** The target a scope is activated against: a host server record (id + base URL). */
export interface SyncScopeTarget {
  readonly id: string;
  readonly url?: string;
}

/** One activation's transport session. `handle` is host state (its HTTP client). */
export interface SyncEngineSession<TExtras = unknown> {
  readonly transport: () => TransportPort<TExtras>;
  readonly hasServer: boolean;
  readonly handle?: unknown;
}

/** How a cycle error is classified for the engine's recovery decisions. */
export type SyncErrorCategory =
  | 'abort'
  | 'offline'
  | 'not_found'
  | 'protocol_mismatch'
  | 'verification_pending'
  | 'transient'
  | 'other';

/** The media hook: reconciles files after the metadata cycle. */
export interface SyncMediaHook<TTarget extends SyncScopeTarget = SyncScopeTarget> {
  sync(args: {
    scopeId: string;
    target: TTarget | null;
    handle: unknown;
    db: unknown;
  }): Promise<boolean>;
  reset?(): void;
}

/** What a host's pull-extras import receives: the decoded extras plus the engine's applier. */
export interface PullExtrasImportArgs<TExtras = unknown> {
  readonly scopeId: string;
  readonly extras: TExtras;
  readonly handlers: ReadonlyMap<string, ClientEntityHandler>;
  readonly applyRemoteCreate: (
    operation: import('../protocol/SyncOperation').SyncOperation,
    handler: ClientEntityHandler,
  ) => Promise<void>;
  readonly events: import('./ClientSyncContext').ClientEventPort;
}

export interface ClientSyncEngineOptions<
  TExtras = unknown,
  TTarget extends SyncScopeTarget = SyncScopeTarget,
  TPreview = unknown,
> {
  readonly notifier: ClientNotifierPort;
  readonly events: import('./ClientSyncContext').ClientEventPort;
  readonly logger?: ClientSyncLogger;
  /** Creates the transport session for a target (or the initial, target-less session). */
  readonly createSession: (target?: TTarget) => SyncEngineSession<TExtras>;
  readonly createEntityHandlers: () => Map<string, ClientEntityHandler>;
  readonly createConflictRecorder: (db: unknown) => ConflictRecorderPort;
  readonly createDatabase: (db: unknown) => ClientDatabasePort;
  /** Database-bound host wiring (auth token resolution), run on every (re)bind. */
  readonly onBindDatabase?: (db: unknown) => void;
  /** Activation wiring on the session (token provider, active server), on every activation. */
  readonly onActivate?: (target: TTarget, session: SyncEngineSession<TExtras>) => void;
  /** After a cycle reached the server: stamps the target's last-sync marker. */
  readonly onSyncSucceeded?: (db: unknown, target: TTarget) => Promise<void> | void;
  /** Classifies a cycle error. Default: `AbortError` name is abort, anything else other. */
  readonly classifyError?: (error: unknown) => SyncErrorCategory;
  readonly media?: SyncMediaHook<TTarget>;
  readonly fetchScopePreviews?: (target: TTarget) => Promise<TPreview[]>;
  /** `null` when the target could not be asked. */
  readonly fetchScopePreviewsOrNull?: (target: TTarget) => Promise<TPreview[] | null>;
  readonly downloadAndImportScope?: (
    db: unknown,
    queriedTargetId: string,
    scopeId: string,
    userId: string,
    role: string,
  ) => Promise<void>;
  readonly uploadNewScope?: (
    db: unknown,
    scopeId: string,
    target: TTarget,
    userId: string,
    options?: { replaceOldCopy?: boolean },
  ) => Promise<unknown>;
  /** Imports what a pull carried beside the operations (a public snapshot on Keres). */
  readonly importPullExtras?: (args: PullExtrasImportArgs<TExtras>) => Promise<void>;
  /** Whether a pull sends its roster fingerprint for this behavior tag. Default: never. */
  readonly shouldSendFingerprint?: (behavior: string) => boolean;
  /** Reads the caller's role from a pull's response extras, to persist with the cursors. */
  readonly readRoleFromExtras?: (extras: TExtras) => string | undefined;
  /** The entity that is the scope itself, for its create guard and held-save report. */
  readonly scopeEntityName?: string;
  /** Push hooks (validation, folds), forwarded to `SyncPush`. */
  readonly pushOptions?: Omit<SyncPushOptions, 'maxRounds' | 'arranged'> & {
    arranged?: SyncPushOptions['arranged'];
  };
  /** Pull loop hooks (extras cursor/build/merge), forwarded to `SyncPull`. */
  readonly pullHooks?: Omit<SyncPullOptions<TExtras>, 'context' | 'rebasePendingOperations'>;
  /** Remote-operation preparation + batch publication, forwarded to `SyncPullApply`. */
  readonly prepareRemoteOperation?: (
    update: import('../protocol/SyncOperation').SyncOperation,
  ) => import('../protocol/SyncOperation').SyncOperation;
  readonly publishApplied?: (info: import('./PullApply').AppliedBatchInfo) => Promise<void> | void;
}

export type ClientSyncEngineLifecycle = 'unbound' | 'idle' | 'active' | 'running';

/** Alias kept for hosts that used the old engine/lifecycle names. */
export type SyncEngineLifecycle = ClientSyncEngineLifecycle;

/**
 * What a save of the scope's own record reports when the server did not get it because the
 * save waits in a pending conflict: the conflict held it instead of pushing it, so a silent
 * success would lie. Only the scope record itself is asked about.
 */
export async function heldScopeSaveReport(
  database: ClientDatabasePort,
  scopeId: string,
  scopeEntityName: string,
): Promise<PushOutcomeReport> {
  const pending = await database.readPendingConflicts(scopeId, scopeEntityName, scopeId);
  const refusals: SyncConflict[] = pending
    .filter((conflict) => !(conflict.reason === 'validation' && !conflict.serverValues))
    .map((conflict) => ({
      entity: conflict.entityType,
      entityId: conflict.entityId,
      type: conflict.localOperationType as SyncConflict['type'],
      reason: conflict.reason as SyncConflict['reason'],
      message: conflict.message ?? conflict.reason,
    }));
  return { conflicts: refusals.length, refusals };
}

const defaultClassifyError = (error: unknown): SyncErrorCategory =>
  error instanceof Error && error.name === 'AbortError' ? 'abort' : 'other';

export class ClientSyncEngine<
  TExtras = unknown,
  TTarget extends SyncScopeTarget = SyncScopeTarget,
  TPreview = unknown,
> {
  private scopeId: string | null = null;
  /**
   * Held because media transfer does not go through the transport and needs the server
   * to build its authentication on its own (the session handle carries it).
   */
  private activeTarget: TTarget | null = null;
  private session: SyncEngineSession<TExtras>;
  private scheduler: SyncScheduler;
  /** Whether the realtime socket of a target is alive: asked of the host, which owns the sockets. */
  private realtimeProbe: ((targetId: string) => boolean) | null = null;
  private pull: SyncPull<TExtras>;
  private push: SyncPush;
  private _db: unknown = null;
  private _conflictRecorder: ConflictRecorderPort | null = null;
  private entityHandlers: Map<string, ClientEntityHandler>;
  private pullApply: SyncPullApply;
  private contextTransition: Promise<void> = Promise.resolve();
  private pendingContextTransitions = 0;
  /** What the server refused in the last push cycle; read only by a save made by hand (`syncScopeNow`). */
  private lastPushReport: PushOutcomeReport = { conflicts: 0, refusals: [] };
  /**
   * Bindings captured at the start of an active cycle. Context switches after a
   * `stopAndWait` timeout must not redirect an in-flight cycle onto another scope.
   */
  private cycleBinding: {
    scopeId: string;
    db: unknown;
    session: SyncEngineSession<TExtras>;
    activeTarget: TTarget | null;
    signal: AbortSignal;
  } | null = null;

  private get logger(): ClientSyncLogger {
    return this.deps.logger ?? silentClientSyncLogger;
  }

  private classifySyncError(error: unknown): SyncErrorCategory {
    return this.deps.classifyError?.(error) ?? defaultClassifyError(error);
  }

  private isAbortError(error: unknown): boolean {
    return this.classifySyncError(error) === 'abort';
  }

  private isOfflineError(error: unknown): boolean {
    return this.classifySyncError(error) === 'offline';
  }

  private isNotFoundError(error: unknown): boolean {
    return this.classifySyncError(error) === 'not_found';
  }

  private isProtocolMismatchError(error: unknown): boolean {
    return this.classifySyncError(error) === 'protocol_mismatch';
  }

  private isVerificationPendingError(error: unknown): boolean {
    return this.classifySyncError(error) === 'verification_pending';
  }

  private isTransientServerError(error: unknown): boolean {
    return this.classifySyncError(error) === 'transient';
  }

  public constructor(private readonly deps: ClientSyncEngineOptions<TExtras, TTarget, TPreview>) {
    this.session = deps.createSession();
    this.scheduler = new SyncScheduler({
      readiness: () => ({
        scopeId: this.scopeId,
        hasServer: this.session.hasServer,
        hasDatabase: Boolean(this._db),
      }),
      performSync: (signal) => this.performSync(signal),
      isRealtimeLive: () =>
        Boolean(this.activeTarget && this.realtimeProbe?.(this.activeTarget.id)),
      classifyError: (error) => {
        const category = this.classifySyncError(error);
        return category === 'abort' ? 'aborted' : category === 'offline' ? 'offline' : 'failed';
      },
      logger: this.logger,
    });
    this.entityHandlers = deps.createEntityHandlers();
    const genericContext: ClientSyncContext<TExtras> = {
      scopeId: () => this.resolveCycleScopeId(),
      database: () => deps.createDatabase(this.resolveCycleDb()),
      databaseHandle: () => this.resolveCycleDb(),
      transport: () => this.resolveCycleSession().transport(),
      conflictService: () => this.conflictRecorder,
      notifier: () => deps.notifier,
      events: deps.events,
      abortSignal: () => {
        if (!this.cycleBinding) {
          throw new Error('Sync abort signal is not available outside an active cycle.');
        }
        return this.cycleBinding.signal;
      },
      logger: this.logger,
    };
    this.push = new SyncPush(genericContext, this.deps.pushOptions);
    this.pull = new SyncPull<TExtras>({
      context: genericContext,
      rebasePendingOperations: (operations, version) =>
        this.push.rebasePendingOperations(operations, version),
      arranged: this.deps.pullHooks?.arranged,
      extrasCursorEntity: this.deps.pullHooks?.extrasCursorEntity,
      buildRequestExtras: this.deps.pullHooks?.buildRequestExtras,
      fingerprintFromExtras: this.deps.pullHooks?.fingerprintFromExtras,
      mergeExtras: this.deps.pullHooks?.mergeExtras,
    });
    this.pullApply = new SyncPullApply({
      pull: this.pull,
      database: () => deps.createDatabase(this.resolveCycleDb()),
      getUnsyncedOperationsForEntity: (entityType, entityId) =>
        this.push.getUnsyncedOperationsForEntity(entityType, entityId),
      entityHandlers: this.entityHandlers,
      notifier: deps.notifier,
      logger: this.logger,
      prepareRemoteOperation: deps.prepareRemoteOperation,
      publishApplied: deps.publishApplied,
      scopeEntityName: deps.scopeEntityName,
    });
  }

  private resolveCycleDb(): unknown {
    const db = this.cycleBinding?.db ?? this._db;
    if (!db) throw new Error('Sync database is not configured.');
    return db;
  }

  private resolveCycleScopeId(): string {
    const scopeId = this.cycleBinding?.scopeId ?? this.scopeId;
    if (!scopeId) throw new Error('Sync scope is not configured.');
    return scopeId;
  }

  private resolveCycleSession(): SyncEngineSession<TExtras> {
    return this.cycleBinding?.session ?? this.session;
  }

  public get lifecycle(): SyncEngineLifecycle {
    if (!this._db) return 'unbound';
    if (!this.scopeId || !this.activeTarget) return 'idle';
    return this.scheduler.isRunning ? 'running' : 'active';
  }

  public bindDatabase(dbInstance: unknown): Promise<void> {
    if (this._db === dbInstance && this.pendingContextTransitions === 0) {
      return Promise.resolve();
    }
    return this.applyContextTransition(() => {
      this._db = dbInstance;
      this._conflictRecorder = null; // Recreated on demand, already bound to the new database.
      // Propagate the db instance to all registered handlers
      this.entityHandlers.forEach((handler) => handler.setDb(dbInstance));

      // Authentication resolves the server through the database bound to this engine instance.
      this.deps.onBindDatabase?.(dbInstance);
    });
  }

  public activateScope(scopeId: string, target: TTarget): Promise<void> {
    if (!scopeId) throw new Error('ClientSyncEngine: a scope is required for activation.');
    if (!target.url) throw new Error('ClientSyncEngine: a target URL is required for activation.');

    return this.applyContextTransition(() => {
      if (!this._db) {
        throw new Error('ClientSyncEngine: bind the database before activating a scope.');
      }
      this.scopeId = scopeId;
      this.activeTarget = target;
      this.session = this.deps.createSession(target);
      this.deps.onActivate?.(target, this.session);
      // Per-scope state must not leak across scopes: failure counts are keyed by per-scope
      // operation versions and the backoff streak belongs to the previous scope's target.
      this.pullApply.reset();
      this.scheduler.resetBackoff();
      this.scheduler.resume();
      this.logger.debug(
        `ClientSyncEngine activated for scope ${scopeId} with target: ${target.url}`,
      );
    });
  }

  public startSync(intervalTimeMs?: number): void {
    this.scheduler.start(intervalTimeMs);
  }

  public requestSync(_reason: 'websocket' | 'initial' | 'local-change' = 'websocket'): void {
    this.scheduler.request();
  }

  /**
   * Lets the timer-driven cycle relax while the active server's socket is alive (the socket nudges, the timer
   * is only the net under a lost nudge). Without a probe the cadence stays the plain interval.
   */
  public setRealtimeProbe(probe: ((serverId: string) => boolean) | null): void {
    this.realtimeProbe = probe;
  }

  /** A server's socket came or went: when it is the active one, a relaxed timer is pulled back in. */
  public realtimeLinkChanged(serverId: string): void {
    if (this.activeTarget?.id === serverId) this.scheduler.realtimeLinkChanged();
  }

  public stopSync(): void {
    this.scheduler.stop();
  }

  public deactivateScope(): Promise<void> {
    return this.applyContextTransition(() => this.clearScopeContext());
  }

  public reset(): Promise<void> {
    return this.applyContextTransition(() => {
      this.clearScopeContext();
      this._db = null;
      this._conflictRecorder = null;
      this.deps.media?.reset?.();
      this.logger.debug('Sync engine has been reset, database instance cleared.');
    });
  }

  public fetchScopePreviews(target: TTarget): Promise<TPreview[]> {
    return this.deps.fetchScopePreviews?.(target) ?? Promise.resolve([]);
  }

  public async fetchScopePreviewsOrNull(target: TTarget): Promise<TPreview[] | null> {
    return this.deps.fetchScopePreviewsOrNull?.(target) ?? null;
  }

  public downloadAndImportScope(
    queriedTargetId: string,
    scopeId: string,
    userId: string,
    role: string,
  ): Promise<void> {
    return (
      this.deps.downloadAndImportScope?.(this._db, queriedTargetId, scopeId, userId, role) ??
      Promise.resolve()
    );
  }

  public uploadNewScope(
    scopeId: string,
    target: TTarget,
    userId: string,
    options?: { replaceOldCopy?: boolean },
  ): Promise<unknown> {
    return (
      this.deps.uploadNewScope?.(this._db, scopeId, target, userId, options) ??
      Promise.reject(new Error('ClientSyncEngine: no scope upload is configured.'))
    );
  }

  /**
   * Runs a cycle for a save the person just made by hand, and reports what the server refused of it, so the save
   * does not claim success over a change that never reached the server. Automatic cycles do not call this and stay
   * quiet. Only the active scope has a cycle to run: any other (unlinked, or not the one in use) reports nothing.
   */
  public async syncScopeNow(scopeId: string): Promise<PushOutcomeReport> {
    if (this.scopeId !== scopeId) return { conflicts: 0, refusals: [] };
    // Cleared first: a report left by an earlier cycle must not answer for this save.
    this.lastPushReport = { conflicts: 0, refusals: [] };
    try {
      await this.scheduler.runAndWait();
    } catch (error) {
      this.logger.debug(`Sync for scope ${scopeId} after a manual save failed:`, error);
      return { conflicts: 0, refusals: [] };
    }
    if (this.scopeId !== scopeId) return { conflicts: 0, refusals: [] };
    if (this.lastPushReport.conflicts > 0 || !this._db || !this.deps.scopeEntityName) {
      return this.lastPushReport;
    }
    // Nothing refused in this push, but the save may have been held behind an open conflict of the scope instead of
    // being sent: that is not a success either (see `heldScopeSaveReport`).
    return heldScopeSaveReport(
      this.deps.createDatabase(this._db),
      scopeId,
      this.deps.scopeEntityName,
    );
  }

  private get conflictRecorder(): ConflictRecorderPort {
    if (!this._conflictRecorder) {
      if (!this._db) {
        throw new Error(
          'ClientSyncEngine: cannot use the conflict recorder before bindDatabase().',
        );
      }
      this._conflictRecorder = this.deps.createConflictRecorder(this._db);
    }
    return this._conflictRecorder;
  }

  /**
   * Serializes context mutations and keeps the active cycle on one stable set of dependencies.
   * Returns false when `stopAndWait` times out: live pointers stay put so an abandoned cycle
   * cannot observe a newer story/server/database. Callers can retry after the cycle ends.
   */
  private transitionContext(change: () => void): Promise<boolean> {
    this.scheduler.stop();
    this.pendingContextTransitions += 1;
    const run = (async () => {
      await this.contextTransition.catch(() => undefined);
      const stopResult = await this.scheduler.stopAndWait();
      if (stopResult === 'timed_out') {
        this.scheduler.resume();
        return false;
      }
      change();
      return true;
    })();
    this.contextTransition = run.then(
      () => undefined,
      () => undefined,
    );
    return run.finally(() => {
      this.pendingContextTransitions -= 1;
    });
  }

  private applyContextTransition(change: () => void): Promise<void> {
    return this.transitionContext(change).then((applied) => {
      if (!applied) {
        throw new Error(
          'SyncEngineService: context transition timed out while a sync cycle was still running.',
        );
      }
    });
  }

  private clearScopeContext(): void {
    this.scopeId = null;
    this.activeTarget = null;
    this.session = this.deps.createSession();
    this.pullApply.reset();
  }

  /**
   * Used only by the active cycle itself; awaiting its own idle state would deadlock.
   * When an abandoned cycle (still bound to an older story after a timed-out context
   * switch) decides to stop, it must not clear the newly activated story.
   */
  private deactivateScopeFromActiveCycle(cycleScopeId?: string): void {
    if (cycleScopeId && this.scopeId && this.scopeId !== cycleScopeId) {
      this.logger.debug(
        `Sync cycle for ${cycleScopeId} ending without clearing active scope ${this.scopeId}.`,
      );
      return;
    }
    this.scheduler.stop();
    this.clearScopeContext();
  }

  /**
   * Runs one full pull/push cycle: 'offline' when the server was unreachable, 'failed' when the
   * pull or the push failed, 'ok' when both phases ran (even with conflicts or skipped operations).
   *
   * Versioning note: every local service increments `version` by exactly 1 and writes the
   * *resulting* version into the operation's payload. The server needs the base, not the
   * result: it is by comparing the base with the version it holds now that it discovers
   * whether somebody wrote in between (see `deriveBaseVersion` in `syncPure.ts`).
   */
  private async performSync(signal: AbortSignal): Promise<SyncCycleOutcome> {
    if (!this.scopeId) {
      this.logger.debug('No scopeId set for sync operation.');
      return 'ok';
    }

    if (!this.session.hasServer) {
      this.logger.debug('No server URL set for sync operation.');
      this.deactivateScopeFromActiveCycle(this.scopeId);
      return 'ok';
    }

    if (!this._db) {
      this.logger.debug('Database is not initialized. Cannot perform sync.');
      this.deactivateScopeFromActiveCycle(this.scopeId);
      return 'ok';
    }

    const binding = {
      scopeId: this.scopeId,
      db: this._db,
      session: this.session,
      activeTarget: this.activeTarget,
      signal,
    };
    this.cycleBinding = binding;
    const { scopeId: storyId, db } = binding;
    const database = this.deps.createDatabase(db);

    try {
      throwIfSyncAborted(signal);
      // 1. Get local story details and initial server max operation version
      const localStory = await database.story(storyId);

      if (!localStory) {
        this.logger.debug(`Story with ID ${storyId} not found locally.`);
        this.deactivateScopeFromActiveCycle(storyId);
        return 'ok';
      }

      const lastSyncedLog = localStory.lastServerSyncedLog || 0;
      const lastPublicFavoriteLog = localStory.lastPublicFavoriteLog || 0;

      /**
       * We move the marker only up to the highest operation that actually arrived, and not up to the
       * response's `serverMaxOperationVersion`. The two are read in separate queries on the server: an
       * operation written between them makes it into the maximum but not into the list, and trusting the
       * maximum would skip it forever.
       */
      let highestAppliedRemoteVersion = lastSyncedLog;
      let highestAppliedPublicFavoriteVersion = lastPublicFavoriteLog;
      let myRole: string | undefined;
      // A broken pull must not veto the push: the failure is contained and reported, then the push runs.
      let pullFailed = false;
      const markRemoteOperationApplied = (update: SyncOperation) => {
        highestAppliedRemoteVersion = Math.max(
          highestAppliedRemoteVersion,
          update.operationVersion || 0,
        );
        if (update.entity === this.deps.pullHooks?.extrasCursorEntity) {
          highestAppliedPublicFavoriteVersion = Math.max(
            highestAppliedPublicFavoriteVersion,
            update.operationVersion || 0,
          );
        }
      };
      // The cursors persist even when the pull or the push failed: what the pull applied is
      // durable regardless of the push outcome.
      const persistPullProgress = async (): Promise<void> => {
        const roleChanged = myRole && myRole !== localStory.myRole;
        await database.writeStorySyncState(storyId, {
          lastServerSyncedLog: highestAppliedRemoteVersion,
          lastPublicFavoriteLog: highestAppliedPublicFavoriteVersion,
          ...(myRole ? { myRole } : {}),
        });
        if (roleChanged) {
          this.deps.events.emit('story_role_changed', storyId);
        }
      };

      // 2. Pull remote updates first (since the latest known server version).
      try {
        const { updates: remoteUpdates, extras } = await this.pull.fetchRemoteUpdates({
          lastSyncedLog,
          lastPublicFavoriteLog,
          favoriteBehavior: localStory.favoriteBehavior ?? '',
          favoritesFingerprint: this.deps.shouldSendFingerprint?.(localStory.favoriteBehavior ?? '')
            ? await database.favoritesFingerprint(storyId)
            : null,
        });
        myRole = this.deps.readRoleFromExtras?.(extras) ?? localStory.myRole ?? 'reader';

        if (remoteUpdates && remoteUpdates.length > 0) {
          const batchOutcome = await this.pullApply.applyBatch({
            db,
            scopeId: storyId,
            remoteUpdates,
            markApplied: markRemoteOperationApplied,
          });
          // A batch that stopped on a poisoned operation or an unknown entity is not a
          // success: reporting 'ok' would let a permanently stuck pull look healthy.
          if (batchOutcome.blocked) pullFailed = true;
        } else {
          this.logger.debug(
            `No new remote updates for story ${storyId} since version ${lastSyncedLog}`,
          );
        }

        await this.deps.importPullExtras?.({
          scopeId: storyId,
          extras,
          handlers: this.entityHandlers,
          applyRemoteCreate: (operation, handler) =>
            this.pull.applyRemoteCreate(operation, handler),
          events: this.deps.events,
        });
      } catch (pullError) {
        if (this.isAbortError(pullError)) throw pullError;
        if (this.isOfflineError(pullError)) {
          // Offline-first: an unreachable server is expected, not a failure worth
          // interrupting the user for. Retried on a shorter delay, without pushing.
          this.logger.debug(`Sync skipped for story ${storyId}: server unreachable.`);
          return 'offline';
        }
        if (this.isNotFoundError(pullError)) {
          // The story is gone server-side: pushing cannot succeed either, and retrying
          // next cycle changes nothing. Tell the user once and deactivate instead of
          // hammering a settled fact forever.
          this.logger.debug(`Sync stopped for story ${storyId}: not found on the server.`);
          this.deps.notifier.storyNotFound?.();
          this.deactivateScopeFromActiveCycle(storyId);
          return 'failed';
        }
        if (this.isProtocolMismatchError(pullError)) {
          this.logger.debug(
            `Sync refused for story ${storyId}: the server needs a newer sync protocol.`,
          );
          this.deps.notifier.protocolMismatch?.();
        } else if (this.isVerificationPendingError(pullError)) {
          // The app sends a pending account to its age check; that is not a sync failure to report.
          this.logger.debug(`Pull held for story ${storyId}: the account awaits age verification.`);
        } else if (this.isTransientServerError(pullError)) {
          // Rate limited or restarting: the backoff retries, and there is nothing to tell the user.
          this.logger.debug(
            `Pull deferred for story ${storyId}: ${detailOf(pullError) ?? pullError}`,
          );
        } else {
          this.logger.debug('Error during sync pull phase:', detailOf(pullError) ?? pullError);
          this.deps.notifier.syncFailed?.();
        }
        pullFailed = true;
      }

      // 3-4. Push pending local operations in batches the server will accept.
      throwIfSyncAborted(signal);
      let pushFailed = false;
      try {
        await this.push.pushPendingOperations();
        this.lastPushReport = this.push.lastOutcome;
      } catch (pushError) {
        if (this.isAbortError(pushError)) throw pushError;
        if (this.isOfflineError(pushError)) {
          // The pull already applied above; its progress must not be lost to the re-fetch.
          await persistPullProgress();
          this.logger.debug(`Push skipped for story ${storyId}: server unreachable.`);
          return 'offline';
        }
        if (this.isNotFoundError(pushError)) {
          // Deleted between the pull and the push: keep what the pull applied, then stop
          // hammering the gone story like the pull phase does.
          await persistPullProgress();
          this.logger.debug(`Sync stopped for story ${storyId}: not found on the server.`);
          this.deps.notifier.storyNotFound?.();
          this.deactivateScopeFromActiveCycle(storyId);
          return 'failed';
        }
        pushFailed = true;
        if (this.isProtocolMismatchError(pushError)) {
          this.logger.debug(
            `Push refused for story ${storyId}: the server needs a newer sync protocol.`,
          );
          this.deps.notifier.protocolMismatch?.();
        } else if (this.isVerificationPendingError(pushError)) {
          this.logger.debug(`Push held for story ${storyId}: the account awaits age verification.`);
        } else if (this.isTransientServerError(pushError)) {
          // Rate limited or restarting: the operations stay queued and the backoff retries them.
          this.logger.debug(
            `Push deferred for story ${storyId}: ${detailOf(pushError) ?? pushError}`,
          );
        } else {
          this.logger.debug(
            `Error pushing local operations for story ${storyId}:`,
            detailOf(pushError) ?? pushError,
          );
          this.deps.notifier.pushFailed?.();
        }
      }

      throwIfSyncAborted(signal);
      // 5. Update local story's lastServerSyncedLog and cached role.
      await persistPullProgress();

      // Reaching here means a server round-trip succeeded this cycle (offline paths return
      // earlier), so this is a real "last synced" timestamp - not just when the server was
      // registered (which is all `servers.lastSyncDate` ever reflected before).
      if (binding.activeTarget) {
        await this.deps.onSyncSucceeded?.(db, binding.activeTarget);
      }

      throwIfSyncAborted(signal);
      // 6. Reconcile media files. It runs after the metadata on purpose: a media file can only be downloaded
      // after the row describing it has arrived, and can only be uploaded after the server has accepted that
      // same row.
      const mediaOffline =
        (await this.deps.media?.sync({
          scopeId: storyId,
          target: binding.activeTarget,
          handle: binding.session.handle,
          db,
        })) ?? false;
      if (mediaOffline) return 'offline';
      return pullFailed || pushFailed ? 'failed' : 'ok';
    } catch (error) {
      if (this.isAbortError(error)) {
        this.logger.debug(`Sync cycle for story ${storyId} aborted.`);
        return 'ok';
      }
      if (this.isOfflineError(error)) {
        // Offline-first: an unreachable server is expected, not a failure worth
        // interrupting the user for. Retried on a shorter delay.
        this.logger.debug(`Sync skipped for story ${storyId}: server unreachable.`);
        return 'offline';
      }
      if (this.isProtocolMismatchError(error)) {
        this.logger.debug(
          `Sync refused for story ${storyId}: the server needs a newer sync protocol.`,
        );
        this.deps.notifier.protocolMismatch?.();
        return 'failed';
      }
      if (this.isVerificationPendingError(error)) {
        this.logger.debug(`Sync held for story ${storyId}: the account awaits age verification.`);
        return 'failed';
      }
      this.logger.debug('Error during sync operation:', detailOf(error) ?? error);
      this.deps.notifier.syncFailed?.();
      return 'failed';
    } finally {
      if (this.cycleBinding === binding) {
        this.cycleBinding = null;
      }
    }
  }
}

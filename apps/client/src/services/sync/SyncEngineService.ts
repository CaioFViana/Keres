import type { CreateStoryUpdate, EffectiveStoryRole, Favorite, StoryUpdate } from '@keres/shared';
import type { PullExtrasPort } from '@keres/sync';
import type { AppDrizzleClient } from '@/src/db';
import type { ServerSelect } from '@/src/db/schema';
import type { KeresAxiosInstance, TokenProvider } from '@/src/services/api/apiClient';
import {
  isAbortError,
  isNotFoundError,
  isOfflineError,
  isProtocolMismatchError,
  isTransientServerError,
  isVerificationPendingError,
} from '@/src/services/api/apiClient';
import type { ClientSyncEntityHandler } from '@/src/services/entity-sync-handlers/ClientSyncEntityHandler';
import type { ServerService } from '@/src/services/servers/ServerService';
import type { SyncConflictService } from './SyncConflictService';
import { type ServerStoryPreview, type StoryUploadResult } from './StoryTransfer';
import { SyncScheduler, type SyncCycleOutcome } from './SyncScheduler';
import type { SyncContext } from './SyncContext';
import { SyncPull, type SyncPullRole } from './SyncPull';
import { SyncPullApply } from './SyncPullApply';
import { SyncPush, type PushOutcomeReport } from './SyncPush';
import { SyncMedia } from './SyncMedia';
import type { SyncNotifier } from './SyncNotifier';
import { heldStorySaveReport } from './heldStorySave';
import { createSyncDatabase, databaseOf } from './syncDatabase';
import { protectRemoteUpdate, throwIfSyncAborted } from './syncPure';
import { FAVORITE_TARGET_EVENTS, type SyncEventPublisher } from './syncEvents';
import { logger } from '@/src/utils/logging/logger';
import { errorMessageOf } from '@/src/utils/errors/errorInfo';

export type { ServerStoryPreview } from './StoryTransfer';
export { OFFLINE_RETRY_MS, SYNC_INTERVAL_MS } from './SyncScheduler';

export type SyncEngineLifecycle = 'unbound' | 'idle' | 'active' | 'running';

/**
 * The pull's side-channel data: what a pull carries beside the operations themselves. The role
 * is not part of this shape: it is persisted with the pull cursors (`persistPullProgress`),
 * because the two commit atomically. The favourites snapshot goes through the `PullExtrasPort`
 * below.
 */
interface SyncPullExtras {
  publicFavorites: Favorite[];
}

export type { SyncEventPublisher };

export interface SyncTokenProvider extends TokenProvider {
  setGetServerById(getServerById: ServerService['getServerById']): void;
}

export interface SyncEngineDependencies {
  notifier: SyncNotifier;
  events: SyncEventPublisher;
  tokenProvider: SyncTokenProvider;
  createClient(baseURL?: string): KeresAxiosInstance;
  createEntityHandlers(): Map<string, ClientSyncEntityHandler>;
  createConflictService(db: AppDrizzleClient): SyncConflictService;
  createServerService(db: AppDrizzleClient): ServerService;
  fetchServerStoryPreviews(server: ServerSelect): Promise<ServerStoryPreview[]>;
  /** `null` when the server could not be asked (see `StoryTransfer.fetchServerStoryPreviewsOrNull`). */
  fetchServerStoryPreviewsOrNull?(server: ServerSelect): Promise<ServerStoryPreview[] | null>;
  downloadAndImportStory(
    db: AppDrizzleClient | null,
    queriedServerId: string,
    storyId: string,
    userId: string,
    role: EffectiveStoryRole,
  ): Promise<void>;
  uploadNewStoryToServer(
    db: AppDrizzleClient | null,
    storyId: string,
    server: ServerSelect,
    userId: string,
    options?: { replaceOldCopy?: boolean },
  ): Promise<StoryUploadResult>;
}

export class SyncEngineService {
  private storyId: string | null = null;
  /**
   * Held because media transfer does not go through Axios (see `MediaSyncService`) and needs the server
   * to build its authentication on its own.
   */
  private activeServer: ServerSelect | null = null;
  private client: KeresAxiosInstance;
  private scheduler: SyncScheduler;
  /** Whether the realtime socket of a server is alive: asked of the app, which owns the sockets. */
  private realtimeProbe: ((serverId: string) => boolean) | null = null;
  private pull: SyncPull;
  private push: SyncPush;
  private media: SyncMedia;
  private _db: AppDrizzleClient | null = null;
  private _conflictService: SyncConflictService | null = null;
  private entityHandlers: Map<string, ClientSyncEntityHandler>;
  private pullApply: SyncPullApply;
  /** Applies a pull's side-channel data (the public favourites snapshot) after the operations. */
  private readonly pullExtras: PullExtrasPort<SyncPullExtras> = {
    apply: ({ scopeId, extras }) => this.importPublicFavorites(scopeId, extras.publicFavorites),
  };
  private contextTransition: Promise<void> = Promise.resolve();
  private pendingContextTransitions = 0;
  /** What the server refused in the last push cycle; read only by a save made by hand (`syncStoryNow`). */
  private lastPushReport: PushOutcomeReport = { conflicts: 0, refusals: [] };
  /**
   * Bindings captured at the start of an active cycle. Context switches after a
   * `stopAndWait` timeout must not redirect an in-flight cycle onto another story.
   */
  private cycleBinding: {
    storyId: string;
    db: AppDrizzleClient;
    client: KeresAxiosInstance;
    activeServer: ServerSelect | null;
    signal: AbortSignal;
  } | null = null;

  public constructor(private readonly dependencies: SyncEngineDependencies) {
    this.client = dependencies.createClient();
    this.scheduler = new SyncScheduler({
      readiness: () => ({
        storyId: this.storyId,
        hasServer: Boolean(this.client.defaults.baseURL),
        hasDatabase: Boolean(this._db),
      }),
      performSync: (signal) => this.performSync(signal),
      isRealtimeLive: () =>
        Boolean(this.activeServer && this.realtimeProbe?.(this.activeServer.id)),
    });
    this.entityHandlers = dependencies.createEntityHandlers();
    const syncContext: SyncContext = {
      db: () => this.resolveCycleDb(),
      storyId: () => this.resolveCycleStoryId(),
      client: () => this.resolveCycleClient(),
      conflictService: () => this.conflictService,
      notifier: () => this.dependencies.notifier,
      abortSignal: () => {
        if (!this.cycleBinding) {
          throw new Error('Sync abort signal is not available outside an active cycle.');
        }
        return this.cycleBinding.signal;
      },
    };
    this.push = new SyncPush(syncContext);
    this.pull = new SyncPull({
      context: syncContext,
      rebasePendingOperations: (operations, version) =>
        this.push.rebasePendingOperations(operations, version),
    });
    this.pullApply = new SyncPullApply({
      pull: this.pull,
      database: () => databaseOf(syncContext),
      getUnsyncedOperationsForEntity: (entityType, entityId) =>
        this.push.getUnsyncedOperationsForEntity(entityType, entityId),
      entityHandlers: this.entityHandlers,
      notifier: dependencies.notifier,
      events: dependencies.events,
    });
    this.media = new SyncMedia({
      db: () => this.cycleBinding?.db ?? this._db,
      storyId: () => this.cycleBinding?.storyId ?? this.storyId,
      server: () => this.cycleBinding?.activeServer ?? this.activeServer,
      client: () => this.resolveCycleClient(),
    });
  }

  private resolveCycleDb(): AppDrizzleClient {
    const db = this.cycleBinding?.db ?? this._db;
    if (!db) throw new Error('Sync database is not configured.');
    return db;
  }

  private resolveCycleStoryId(): string {
    const storyId = this.cycleBinding?.storyId ?? this.storyId;
    if (!storyId) throw new Error('Sync story is not configured.');
    return storyId;
  }

  private resolveCycleClient(): KeresAxiosInstance {
    return this.cycleBinding?.client ?? this.client;
  }

  public get lifecycle(): SyncEngineLifecycle {
    if (!this._db) return 'unbound';
    if (!this.storyId || !this.activeServer) return 'idle';
    return this.scheduler.isRunning ? 'running' : 'active';
  }

  public bindDatabase(dbInstance: AppDrizzleClient): Promise<void> {
    if (this._db === dbInstance && this.pendingContextTransitions === 0) {
      return Promise.resolve();
    }
    return this.applyContextTransition(() => {
      this._db = dbInstance;
      this._conflictService = null; // Recreated on demand, already bound to the new database.
      // Propagate the db instance to all registered handlers
      this.entityHandlers.forEach((handler) => handler.setDb(dbInstance));

      // Authentication resolves the server through the database bound to this engine instance.
      const serverService = this.dependencies.createServerService(dbInstance);
      this.dependencies.tokenProvider.setGetServerById(serverService.getServerById);
    });
  }

  public activateStory(storyId: string, server: ServerSelect): Promise<void> {
    if (!storyId) throw new Error('SyncEngineService: a story is required for activation.');
    if (!server.url) throw new Error('SyncEngineService: a server URL is required for activation.');

    return this.applyContextTransition(() => {
      if (!this._db) {
        throw new Error('SyncEngineService: bind the database before activating a story.');
      }
      this.storyId = storyId;
      this.activeServer = server;
      this.client = this.dependencies.createClient(server.url);
      this.client.setTokenProvider(this.dependencies.tokenProvider);
      this.client.setActiveServer(server);
      // Per-story state must not leak across stories: failure counts are keyed by per-story
      // operation versions and the backoff streak belongs to the previous story's server.
      this.pullApply.reset();
      this.scheduler.resetBackoff();
      this.scheduler.resume();
      logger.debug(`SyncEngineService activated for story ${storyId} with server: ${server.url}`);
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
    if (this.activeServer?.id === serverId) this.scheduler.realtimeLinkChanged();
  }

  public stopSync(): void {
    this.scheduler.stop();
  }

  public deactivateStory(): Promise<void> {
    return this.applyContextTransition(() => this.clearStoryContext());
  }

  public reset(): Promise<void> {
    return this.applyContextTransition(() => {
      this.clearStoryContext();
      this._db = null;
      this._conflictService = null;
      this.media.reset();
      logger.debug('Sync engine has been reset, database instance cleared.');
    });
  }

  public fetchServerStoryPreviews(server: ServerSelect): Promise<ServerStoryPreview[]> {
    return this.dependencies.fetchServerStoryPreviews(server);
  }

  public async fetchServerStoryPreviewsOrNull(
    server: ServerSelect,
  ): Promise<ServerStoryPreview[] | null> {
    return this.dependencies.fetchServerStoryPreviewsOrNull?.(server) ?? null;
  }

  public downloadAndImportStory(
    queriedServerId: string,
    storyId: string,
    userId: string,
    role: EffectiveStoryRole,
  ): Promise<void> {
    return this.dependencies.downloadAndImportStory(
      this._db,
      queriedServerId,
      storyId,
      userId,
      role,
    );
  }

  public uploadNewStoryToServer(
    storyId: string,
    server: ServerSelect,
    userId: string,
    options?: { replaceOldCopy?: boolean },
  ): Promise<StoryUploadResult> {
    return this.dependencies.uploadNewStoryToServer(this._db, storyId, server, userId, options);
  }

  /**
   * Runs a cycle for a save the person just made by hand, and reports what the server refused of it, so the save
   * does not claim success over a change that never reached the server. Automatic cycles do not call this and stay
   * quiet. Only the active story has a cycle to run: any other (unlinked, or not the one in use) reports nothing.
   */
  public async syncStoryNow(storyId: string): Promise<PushOutcomeReport> {
    if (this.storyId !== storyId) return { conflicts: 0, refusals: [] };
    // Cleared first: a report left by an earlier cycle must not answer for this save.
    this.lastPushReport = { conflicts: 0, refusals: [] };
    try {
      await this.scheduler.runAndWait();
    } catch (error) {
      logger.debug(`Sync for story ${storyId} after a manual save failed:`, error);
      return { conflicts: 0, refusals: [] };
    }
    if (this.storyId !== storyId) return { conflicts: 0, refusals: [] };
    if (this.lastPushReport.conflicts > 0 || !this._db) return this.lastPushReport;
    // Nothing refused in this push, but the save may have been held behind an open conflict of the story instead of
    // being sent: that is not a success either (see `heldStorySaveReport`).
    return heldStorySaveReport(createSyncDatabase(this._db), storyId);
  }

  private get conflictService(): SyncConflictService {
    if (!this._conflictService) {
      if (!this._db) {
        throw new Error(
          'SyncEngineService: cannot use the conflict service before bindDatabase().',
        );
      }
      this._conflictService = this.dependencies.createConflictService(this._db);
    }
    return this._conflictService;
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

  private clearStoryContext(): void {
    this.storyId = null;
    this.activeServer = null;
    this.client.defaults.baseURL = undefined;
    this.pullApply.reset();
  }

  /**
   * Used only by the active cycle itself; awaiting its own idle state would deadlock.
   * When an abandoned cycle (still bound to an older story after a timed-out context
   * switch) decides to stop, it must not clear the newly activated story.
   */
  private deactivateStoryFromActiveCycle(cycleStoryId?: string): void {
    if (cycleStoryId && this.storyId && this.storyId !== cycleStoryId) {
      logger.debug(
        `Sync cycle for ${cycleStoryId} ending without clearing active story ${this.storyId}.`,
      );
      return;
    }
    this.scheduler.stop();
    this.clearStoryContext();
  }

  /**
   * Imports the public favourites snapshot a pull carried beside the operations.
   *
   * The snapshot is the authoritative source for collaborators' favourites: it closes gaps left
   * by stories imported without old logs and by cursors of clients that had already moved on
   * before public visibility was enabled. The server excludes the current user's rows so as not
   * to overwrite a local change of theirs that is still to be sent in the next step of the same
   * cycle.
   */
  private async importPublicFavorites(storyId: string, publicFavorites: Favorite[]): Promise<void> {
    if (publicFavorites.length === 0) return;
    const favoriteHandler = this.entityHandlers.get('Favorite');
    if (!favoriteHandler) {
      throw new Error('Favorite sync handler is not registered.');
    }
    for (const favorite of publicFavorites) {
      const localFavorite = (await favoriteHandler.getById(favorite.id)) as Favorite | undefined;
      const changed =
        !localFavorite ||
        localFavorite.version !== favorite.version ||
        localFavorite.isDeleted !== favorite.isDeleted ||
        localFavorite.entityId !== favorite.entityId ||
        localFavorite.entityType !== favorite.entityType ||
        localFavorite.userId !== favorite.userId;
      if (!changed) continue;

      await this.pull.applyRemoteCreate(
        protectRemoteUpdate({
          type: 'create',
          entity: 'Favorite',
          id: favorite.id,
          data: favorite,
          version: favorite.version,
        } as CreateStoryUpdate) as CreateStoryUpdate,
        favoriteHandler,
      );

      this.dependencies.events.emit(
        'favorite_changed',
        storyId,
        favorite.entityType,
        favorite.entityId,
        favorite.userId,
      );
      const targetEvent = FAVORITE_TARGET_EVENTS[favorite.entityType];
      if (targetEvent) this.dependencies.events.emit(targetEvent, storyId, favorite.entityId);
    }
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
    if (!this.storyId) {
      logger.debug('No storyId set for sync operation.');
      return 'ok';
    }

    if (!this.client.defaults.baseURL) {
      logger.debug('No server URL set for sync operation.');
      this.deactivateStoryFromActiveCycle(this.storyId);
      return 'ok';
    }

    if (!this._db) {
      logger.debug('Drizzle client (db) is not initialized. Cannot perform sync.');
      this.deactivateStoryFromActiveCycle(this.storyId);
      return 'ok';
    }

    const binding = {
      storyId: this.storyId,
      db: this._db,
      client: this.client,
      activeServer: this.activeServer,
      signal,
    };
    this.cycleBinding = binding;
    const { storyId, db } = binding;
    const database = createSyncDatabase(db);

    try {
      throwIfSyncAborted(signal);
      // 1. Get local story details and initial server max operation version
      const localStory = await database.story(storyId);

      if (!localStory) {
        logger.debug(`Story with ID ${storyId} not found locally.`);
        this.deactivateStoryFromActiveCycle(storyId);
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
      let myRole: SyncPullRole | undefined;
      // A broken pull must not veto the push: the failure is contained and reported, then the push runs.
      let pullFailed = false;
      const markRemoteOperationApplied = (update: StoryUpdate) => {
        highestAppliedRemoteVersion = Math.max(
          highestAppliedRemoteVersion,
          update.operationVersion || 0,
        );
        if (update.entity === 'Favorite') {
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
          this.dependencies.events.emit('story_role_changed', storyId);
        }
      };

      // 2. Pull remote updates first (since the latest known server version).
      try {
        const {
          updates: remoteUpdates,
          publicFavorites,
          role,
        } = await this.pull.fetchRemoteUpdates({
          lastSyncedLog,
          lastPublicFavoriteLog,
          favoriteBehavior: localStory.favoriteBehavior,
          fallbackRole: localStory.myRole || 'reader',
        });
        myRole = role;

        if (remoteUpdates && remoteUpdates.length > 0) {
          const batchOutcome = await this.pullApply.applyBatch({
            db,
            storyId,
            remoteUpdates,
            markApplied: markRemoteOperationApplied,
          });
          // A batch that stopped on a poisoned operation or an unknown entity is not a
          // success: reporting 'ok' would let a permanently stuck pull look healthy.
          if (batchOutcome.blocked) pullFailed = true;
        } else {
          logger.debug(`No new remote updates for story ${storyId} since version ${lastSyncedLog}`);
        }

        await this.pullExtras.apply({ scopeId: storyId, extras: { publicFavorites } });
      } catch (pullError) {
        if (isAbortError(pullError)) throw pullError;
        if (isOfflineError(pullError)) {
          // Offline-first: an unreachable server is expected, not a failure worth
          // interrupting the user for. Retried on a shorter delay, without pushing.
          logger.debug(`Sync skipped for story ${storyId}: server unreachable.`);
          return 'offline';
        }
        if (isNotFoundError(pullError)) {
          // The story is gone server-side: pushing cannot succeed either, and retrying
          // next cycle changes nothing. Tell the user once and deactivate instead of
          // hammering a settled fact forever.
          logger.debug(`Sync stopped for story ${storyId}: not found on the server.`);
          this.dependencies.notifier.storyNotFound();
          this.deactivateStoryFromActiveCycle(storyId);
          return 'failed';
        }
        if (isProtocolMismatchError(pullError)) {
          logger.debug(
            `Sync refused for story ${storyId}: the server needs a newer sync protocol.`,
          );
          this.dependencies.notifier.protocolMismatch();
        } else if (isVerificationPendingError(pullError)) {
          // The app sends a pending account to its age check; that is not a sync failure to report.
          logger.debug(`Pull held for story ${storyId}: the account awaits age verification.`);
        } else if (isTransientServerError(pullError)) {
          // Rate limited or restarting: the backoff retries, and there is nothing to tell the user.
          logger.debug(
            `Pull deferred for story ${storyId}: ${errorMessageOf(pullError) ?? pullError}`,
          );
        } else {
          logger.debug('Error during sync pull phase:', errorMessageOf(pullError) ?? pullError);
          this.dependencies.notifier.syncFailed();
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
        if (isAbortError(pushError)) throw pushError;
        if (isOfflineError(pushError)) {
          // The pull already applied above; its progress must not be lost to the re-fetch.
          await persistPullProgress();
          logger.debug(`Push skipped for story ${storyId}: server unreachable.`);
          return 'offline';
        }
        if (isNotFoundError(pushError)) {
          // Deleted between the pull and the push: keep what the pull applied, then stop
          // hammering the gone story like the pull phase does.
          await persistPullProgress();
          logger.debug(`Sync stopped for story ${storyId}: not found on the server.`);
          this.dependencies.notifier.storyNotFound();
          this.deactivateStoryFromActiveCycle(storyId);
          return 'failed';
        }
        pushFailed = true;
        if (isProtocolMismatchError(pushError)) {
          logger.debug(
            `Push refused for story ${storyId}: the server needs a newer sync protocol.`,
          );
          this.dependencies.notifier.protocolMismatch();
        } else if (isVerificationPendingError(pushError)) {
          logger.debug(`Push held for story ${storyId}: the account awaits age verification.`);
        } else if (isTransientServerError(pushError)) {
          // Rate limited or restarting: the operations stay queued and the backoff retries them.
          logger.debug(
            `Push deferred for story ${storyId}: ${errorMessageOf(pushError) ?? pushError}`,
          );
        } else {
          logger.debug(
            `Error pushing local operations for story ${storyId}:`,
            errorMessageOf(pushError) ?? pushError,
          );
          this.dependencies.notifier.pushFailed();
        }
      }

      throwIfSyncAborted(signal);
      // 5. Update local story's lastServerSyncedLog and cached role.
      await persistPullProgress();

      // Reaching here means a server round-trip succeeded this cycle (offline paths return
      // earlier), so this is a real "last synced" timestamp - not just when the server was
      // registered (which is all `servers.lastSyncDate` ever reflected before).
      if (binding.activeServer) {
        const serverService = this.dependencies.createServerService(db);
        await serverService.updateServer(binding.activeServer.id, { lastSyncDate: new Date() });
      }

      throwIfSyncAborted(signal);
      // 6. Reconcile media files. It runs after the metadata on purpose: a media file can only be downloaded
      // after the row describing it has arrived, and can only be uploaded after the server has accepted that
      // same row.
      const mediaOffline = await this.media.sync();
      if (mediaOffline) return 'offline';
      return pullFailed || pushFailed ? 'failed' : 'ok';
    } catch (error) {
      if (isAbortError(error)) {
        logger.debug(`Sync cycle for story ${storyId} aborted.`);
        return 'ok';
      }
      if (isOfflineError(error)) {
        // Offline-first: an unreachable server is expected, not a failure worth
        // interrupting the user for. Retried on a shorter delay.
        logger.debug(`Sync skipped for story ${storyId}: server unreachable.`);
        return 'offline';
      }
      if (isProtocolMismatchError(error)) {
        logger.debug(`Sync refused for story ${storyId}: the server needs a newer sync protocol.`);
        this.dependencies.notifier.protocolMismatch();
        return 'failed';
      }
      if (isVerificationPendingError(error)) {
        logger.debug(`Sync held for story ${storyId}: the account awaits age verification.`);
        return 'failed';
      }
      logger.debug('Error during sync operation:', errorMessageOf(error) ?? error);
      this.dependencies.notifier.syncFailed();
      return 'failed';
    } finally {
      if (this.cycleBinding === binding) {
        this.cycleBinding = null;
      }
    }
  }
}

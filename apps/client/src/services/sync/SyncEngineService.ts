import type { EffectiveStoryRole } from '@keres/shared';
import { ClientSyncEngine, type PushOutcomeReport } from '@keres/charon/client';
import type { AppDrizzleClient } from '@/src/db';
import type { ServerSelect } from '@/src/db/schema';
import {
  isAbortError,
  isNotFoundError,
  isOfflineError,
  isProtocolMismatchError,
  isTransientServerError,
  isVerificationPendingError,
  type KeresAxiosInstance,
  type TokenProvider,
} from '@/src/services/api/apiClient';
import type { ClientSyncEntityHandler } from '@/src/services/entity-sync-handlers/ClientSyncEntityHandler';
import type { ServerService } from '@/src/services/servers/ServerService';
import { logger } from '@/src/utils/logging/logger';
import {
  conflictRecorderFor,
  foldKeresDuplicate,
  foldKeresRoutePaths,
  importKeresPublicFavorites,
  KERES_ARRANGED,
  KERES_SCOPE_ENTITY,
  keresPullHooks,
  prepareKeresRemoteOperation,
  publishKeresAppliedBatch,
  validateKeresOperation,
} from './clientSyncAdapters';
import type { KeresPullExtras } from './keresWireCodec';
import { createSyncConflictService, type SyncConflictService } from './SyncConflictService';
import { SyncMedia } from './SyncMedia';
import type { SyncNotifier } from './SyncNotifier';
import type { SyncEventPublisher } from './syncEvents';
import { createSyncDatabase, type SyncDatabase } from './syncDatabase';
import type { ServerStoryPreview, StoryUploadResult } from './StoryTransfer';
import { createKeresCharonTransport } from './syncTransport';

/**
 * Compatibility shim: the engine lives in `@keres/charon/client` as `ClientSyncEngine`
 * (phase 4). This subclass binds the Keres session factory (Axios client + token provider +
 * active server), the error classifier, the media adapter and the story-transfer hooks that
 * existing callers and tests construct it with.
 */
export type { ServerStoryPreview };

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

export class SyncEngineService extends ClientSyncEngine<
  KeresPullExtras,
  ServerSelect,
  ServerStoryPreview
> {
  private readonly mediaInstance: SyncMedia;

  public constructor(dependencies: SyncEngineDependencies) {
    // The legacy media surface resolves its bindings at call time, like the old engine did.
    const selfRef: { engine?: SyncEngineService } = {};
    const legacy = () => selfRef.engine as unknown as Record<string, unknown>;
    const media = new SyncMedia({
      db: () =>
        (legacy().cycleBinding as { db?: AppDrizzleClient } | null)?.db ??
        (legacy()._db as AppDrizzleClient | null) ??
        null,
      storyId: () =>
        (legacy().cycleBinding as { scopeId?: string } | null)?.scopeId ??
        (legacy().storyId as string | null) ??
        null,
      server: () =>
        (legacy().cycleBinding as { activeTarget?: ServerSelect | null } | null)?.activeTarget ??
        (legacy().activeServer as ServerSelect | null) ??
        null,
      client: () => legacy().client as KeresAxiosInstance,
    });
    super({
      notifier: dependencies.notifier,
      events: dependencies.events as never,
      logger,
      createSession: (target) => {
        const client = dependencies.createClient(target?.url);
        return {
          transport: () => createKeresCharonTransport(() => client),
          // Live: clearing the client's base URL is how a cycle notices the server went away.
          get hasServer() {
            return Boolean(client.defaults.baseURL);
          },
          handle: client,
        };
      },
      createEntityHandlers: () => dependencies.createEntityHandlers() as never,
      createConflictRecorder: (db) =>
        conflictRecorderFor(createSyncConflictService(db as AppDrizzleClient)),
      createDatabase: (db) => createSyncDatabase(db as AppDrizzleClient),
      onBindDatabase: (db) => {
        dependencies.tokenProvider.setGetServerById(
          dependencies.createServerService(db as AppDrizzleClient).getServerById,
        );
      },
      onActivate: (target, session) => {
        const client = session.handle as KeresAxiosInstance;
        client.setTokenProvider(dependencies.tokenProvider);
        client.setActiveServer(target);
      },
      onSyncSucceeded: async (db, target) => {
        await dependencies
          .createServerService(db as AppDrizzleClient)
          .updateServer(target.id, { lastSyncDate: new Date() });
      },
      classifyError: (error) =>
        isAbortError(error)
          ? 'abort'
          : isOfflineError(error)
            ? 'offline'
            : isNotFoundError(error)
              ? 'not_found'
              : isProtocolMismatchError(error)
                ? 'protocol_mismatch'
                : isVerificationPendingError(error)
                  ? 'policy_hold'
                  : isTransientServerError(error)
                    ? 'transient'
                    : 'other',
      media: {
        sync: ({ scopeId, target, handle, db }) =>
          media.syncWith(
            db as AppDrizzleClient | null,
            scopeId,
            target,
            handle as KeresAxiosInstance,
          ),
        reset: () => media.reset(),
      },
      fetchScopePreviews: (server) => dependencies.fetchServerStoryPreviews(server),
      fetchScopePreviewsOrNull: dependencies.fetchServerStoryPreviewsOrNull
        ? (server) => dependencies.fetchServerStoryPreviewsOrNull!(server)
        : undefined,
      downloadAndImportScope: (db, queriedServerId, storyId, userId, role) =>
        dependencies.downloadAndImportStory(
          db as AppDrizzleClient | null,
          queriedServerId,
          storyId,
          userId,
          role as EffectiveStoryRole,
        ),
      uploadNewScope: (db, storyId, server, userId, options) =>
        dependencies.uploadNewStoryToServer(
          db as AppDrizzleClient | null,
          storyId,
          server,
          userId,
          options,
        ),
      importPullExtras: importKeresPublicFavorites,
      // Protocol 7 opt-in: every pull asks for the capability snapshot and reports the
      // epoch/hidden types this device last applied, so the server can reveal on change.
      requestExtrasForScope: async (_scopeId, database) => {
        const state = await database.scope(_scopeId);
        const capabilities = state?.capabilities as
          | import('@keres/shared').StoryCapabilities
          | null
          | undefined;
        return {
          capabilitiesVersion: 1,
          lastCapabilityEpoch:
            typeof state?.capabilityEpoch === 'number' ? state.capabilityEpoch : undefined,
          hiddenTypes: capabilities
            ? Object.entries(capabilities.read)
                .filter(([, grant]) => grant === 'none')
                .map(([entityType]) => entityType)
            : undefined,
        };
      },
      // Only a public-individual story's roster is worth fingerprinting; the behavior
      // lives on the story row, read through the bound database at pull time.
      extrasFingerprint: async (scopeId, database) => {
        const story = await (database as unknown as SyncDatabase).scope(scopeId);
        return story?.favoriteBehavior === 'individual_public'
          ? database.scopeFingerprint(scopeId)
          : null;
      },
      readRoleFromExtras: (extras) => extras?.role,
      scopeEntityName: KERES_SCOPE_ENTITY,
      pushOptions: {
        arranged: KERES_ARRANGED,
        scopeColumnName: 'storyId',
        validateOperation: validateKeresOperation,
        foldDuplicate: (args) => foldKeresDuplicate(args.context)(args),
        foldRoutePaths: (args) => foldKeresRoutePaths(args.context)(args),
      },
      pullHooks: keresPullHooks(),
      prepareRemoteOperation: prepareKeresRemoteOperation,
      publishApplied: (info) =>
        publishKeresAppliedBatch(dependencies.events, () => info.database as never)(info),
    });
    this.appDependencies = dependencies;
    this.mediaInstance = media;
    selfRef.engine = this;
  }

  /** The media reconciler, as the old engine exposed it to its own cycle and tests. */
  public get media(): SyncMedia {
    return this.mediaInstance;
  }

  public deactivateStoryFromActiveCycle(cycleStoryId?: string): void {
    (
      this as unknown as {
        deactivateScopeFromActiveCycle(scopeId?: string): void;
      }
    ).deactivateScopeFromActiveCycle(cycleStoryId);
  }

  // --- Legacy private surface kept for callers/tests that reach the old spellings. ---

  private readonly appDependencies: SyncEngineDependencies;
  public get storyId(): string | null {
    return (this as unknown as { scopeId: string | null }).scopeId;
  }

  public set storyId(value: string | null) {
    (this as unknown as { scopeId: string | null }).scopeId = value;
  }

  public get activeServer(): ServerSelect | null {
    return (this as unknown as { activeTarget: ServerSelect | null }).activeTarget;
  }

  public set activeServer(value: ServerSelect | null) {
    (this as unknown as { activeTarget: ServerSelect | null }).activeTarget = value;
  }

  public get client(): KeresAxiosInstance {
    return (this as unknown as { session: { handle: KeresAxiosInstance } }).session.handle;
  }

  public resolveCycleStoryId(): string {
    try {
      return (this as unknown as { resolveCycleScopeId(): string }).resolveCycleScopeId();
    } catch {
      throw new Error('Sync story is not configured.');
    }
  }

  public resolveCycleClient(): KeresAxiosInstance {
    return (
      this as unknown as { resolveCycleSession(): { handle: KeresAxiosInstance } }
    ).resolveCycleSession().handle;
  }

  public get conflictService(): SyncConflictService {
    const db = (this as unknown as { _db: AppDrizzleClient | null })._db;
    if (!db) {
      throw new Error('SyncEngineService: cannot use the conflict service before bindDatabase().');
    }
    return this.appDependencies.createConflictService(db);
  }

  public activateStory(storyId: string, server: ServerSelect): Promise<void> {
    if (!storyId) throw new Error('SyncEngineService: a story is required for activation.');
    if (!server.url) {
      throw new Error('SyncEngineService: a server URL is required for activation.');
    }
    return this.activateScope(storyId, server).catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(
        message.includes('bind the database before activating a scope')
          ? 'SyncEngineService: bind the database before activating a story.'
          : message,
      );
    });
  }

  public deactivateStory(): Promise<void> {
    return this.deactivateScope();
  }

  public syncStoryNow(storyId: string): Promise<PushOutcomeReport> {
    return this.syncScopeNow(storyId);
  }

  public fetchServerStoryPreviews(server: ServerSelect): Promise<ServerStoryPreview[]> {
    return this.fetchScopePreviews(server);
  }

  public async fetchServerStoryPreviewsOrNull(
    server: ServerSelect,
  ): Promise<ServerStoryPreview[] | null> {
    return this.fetchScopePreviewsOrNull(server);
  }

  public downloadAndImportStory(
    queriedServerId: string,
    storyId: string,
    userId: string,
    role: EffectiveStoryRole,
  ): Promise<void> {
    return this.downloadAndImportScope(queriedServerId, storyId, userId, role);
  }

  public uploadNewStoryToServer(
    storyId: string,
    server: ServerSelect,
    userId: string,
    options?: { replaceOldCopy?: boolean },
  ): Promise<StoryUploadResult> {
    return this.uploadNewScope(storyId, server, userId, options) as Promise<StoryUploadResult>;
  }
}

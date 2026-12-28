import type { DeleteStoryUpdate, Favorite, StoryCapabilities, StoryUpdate } from '@keres/shared';
import {
  SyncPull as GenericSyncPull,
  type LocalOperationRow,
  type ScopeRole,
} from '@keres/charon/client';
import type { AppDrizzleTransaction } from '@/src/db';
import type { ClientSyncEntityHandler } from '@/src/services/entity-sync-handlers/ClientSyncEntityHandler';
import type { SyncContext } from './SyncContext';
import { keresPullHooks, toGenericClientContext } from './clientSyncAdapters';
import type { KeresPullExtras } from './keresWireCodec';
import type { OperationLogSelect } from '@/src/db/schema';

/**
 * Compatibility wrapper: the pull lives in `@keres/charon/client` (phase 4). This class binds
 * the Keres context and extras hooks once, then delegates with the app-shaped types
 * (`StoryUpdate`, handlers, fallback role, public favourites) existing callers use.
 */
export type SyncPullRole = ScopeRole;

export interface FetchRemoteUpdatesInput {
  /** Highest server operation already applied; pages start after it. */
  lastSyncedLog: number;
  /** Where the public-favourites stream was left last cycle (the extras cursor). */
  lastPublicFavoriteLog: number;
  /** The story's sharing behavior; only `individual_public` sends a fingerprint. */
  favoriteBehavior: string;
  /** Page ceiling for this fetch. */
  maxPages?: number;
  /** Reported when no page carries a role (the local row's offline-first default). */
  fallbackRole: SyncPullRole;
}

export interface FetchRemoteUpdatesResult {
  updates: StoryUpdate[];
  publicFavorites: Favorite[];
  role: SyncPullRole;
  capabilities?: StoryCapabilities;
}

export class SyncPull {
  /** The generic pull this wrapper delegates to. */
  public readonly generic: GenericSyncPull<KeresPullExtras>;
  private readonly genericContext: ReturnType<typeof toGenericClientContext>;

  public constructor(options: {
    context: SyncContext;
    rebasePendingOperations: (
      operations: LocalOperationRow[],
      newEntityVersion?: number,
    ) => Promise<void>;
  }) {
    this.genericContext = toGenericClientContext(options.context);
    this.generic = new GenericSyncPull({
      context: this.genericContext,
      rebasePendingOperations: options.rebasePendingOperations,
      ...keresPullHooks(),
    });
  }

  public async fetchRemoteUpdates(
    input: FetchRemoteUpdatesInput,
  ): Promise<FetchRemoteUpdatesResult> {
    const fingerprint =
      input.favoriteBehavior === 'individual_public'
        ? await this.genericContext.database().scopeFingerprint(this.genericContext.scopeId())
        : null;
    const state = await this.genericContext.database().scope(this.genericContext.scopeId());
    const stored = state?.capabilities as StoryCapabilities | null | undefined;
    const result = await this.generic.fetchRemoteUpdates({
      lastSyncedLog: input.lastSyncedLog,
      extrasCursor: input.lastPublicFavoriteLog,
      fingerprint,
      maxPages: input.maxPages,
      requestExtras: {
        capabilitiesVersion: 1,
        lastCapabilityEpoch:
          typeof state?.capabilityEpoch === 'number' ? state.capabilityEpoch : undefined,
        hiddenTypes: stored
          ? Object.entries(stored.read)
              .filter(([, grant]) => grant === 'none')
              .map(([entityType]) => entityType)
          : undefined,
      },
    });
    return {
      updates: result.updates as StoryUpdate[],
      publicFavorites: result.extras?.publicFavorites ?? [],
      role: result.extras?.role ?? input.fallbackRole,
      capabilities: result.extras?.capabilities,
    };
  }

  public foldVersionIntoConflicts(update: StoryUpdate): Promise<void> {
    return this.generic.foldVersionIntoConflicts(update as never);
  }

  public isOwnEchoedOperation(update: StoryUpdate): Promise<boolean> {
    return this.generic.isOwnEchoedOperation(update as never);
  }

  public applyRemoteCreate(update: StoryUpdate, handler: ClientSyncEntityHandler): Promise<void> {
    return this.generic.applyRemoteCreate(update as never, handler as never);
  }

  public applyRemoteDelete(
    update: DeleteStoryUpdate,
    handler: ClientSyncEntityHandler,
    tx?: AppDrizzleTransaction,
  ): Promise<void> {
    return this.generic.applyRemoteDelete(update as never, handler as never, tx);
  }

  public alignEchoedWholeRow(update: StoryUpdate, handler: ClientSyncEntityHandler): Promise<void> {
    return this.generic.alignEchoedWholeRow(update as never, handler as never);
  }

  public recordRemoteOperationLocally(
    update: StoryUpdate,
    tx?: AppDrizzleTransaction,
  ): Promise<void> {
    return this.generic.recordRemoteOperationLocally(update as never, tx);
  }

  public reconcileRemoteUpdate(
    update: StoryUpdate,
    pendingLocalOps: OperationLogSelect[],
    handler: ClientSyncEntityHandler,
  ): Promise<{ conflicted: boolean }> {
    return this.generic.reconcileRemoteUpdate(
      update as never,
      pendingLocalOps as never,
      handler as never,
    );
  }
}

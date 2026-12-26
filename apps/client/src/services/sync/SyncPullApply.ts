import type { StoryUpdate } from '@keres/shared';
import { SyncPullApply as GenericSyncPullApply } from '@keres/charon/client';
import type { AppDrizzleClient } from '@/src/db';
import type { ClientSyncEntityHandler } from '@/src/services/entity-sync-handlers/ClientSyncEntityHandler';
import { logger } from '@/src/utils/logging/logger';
import {
  KERES_SCOPE_ENTITY,
  prepareKeresRemoteOperation,
  publishKeresAppliedBatch,
} from './clientSyncAdapters';
import type { SyncNotifier } from './SyncNotifier';
import type { SyncPull } from './SyncPull';
import type { SyncEventPublisher } from './syncEvents';
import type { OperationLogRow, SyncDatabase } from './syncDatabase';

/**
 * Compatibility wrapper: the batch applier lives in `@keres/charon/client` (phase 4). This class
 * binds the Keres preparation (protected columns, rank protocol), the UI publication and the
 * scope-entity guard, then delegates with the app-shaped input existing callers use.
 */
export interface SyncPullApplyInput {
  db: AppDrizzleClient;
  storyId: string;
  remoteUpdates: StoryUpdate[];
  markApplied: (update: StoryUpdate) => void;
}

export interface SyncPullApplyDependencies {
  pull: SyncPull;
  database: () => SyncDatabase;
  getUnsyncedOperationsForEntity: (
    entityType: string,
    entityId: string,
  ) => Promise<OperationLogRow[]>;
  entityHandlers: Map<string, ClientSyncEntityHandler>;
  notifier: SyncNotifier;
  events: SyncEventPublisher;
}

export class SyncPullApply {
  /** The generic applier this wrapper delegates to. */
  public readonly generic: GenericSyncPullApply;

  public constructor(dependencies: SyncPullApplyDependencies) {
    this.generic = new GenericSyncPullApply({
      // A hand-built pull (tests) may already speak the port directly.
      pull: dependencies.pull.generic ?? (dependencies.pull as never),
      database: dependencies.database,
      getUnsyncedOperationsForEntity: dependencies.getUnsyncedOperationsForEntity,
      entityHandlers: dependencies.entityHandlers,
      notifier: dependencies.notifier,
      logger,
      prepareRemoteOperation: prepareKeresRemoteOperation,
      publishApplied: publishKeresAppliedBatch(dependencies.events, dependencies.database),
      scopeEntityName: KERES_SCOPE_ENTITY,
    });
  }

  public reset(): void {
    this.generic.reset();
  }

  public applyBatch(input: SyncPullApplyInput): Promise<{ blocked: boolean }> {
    return this.generic.applyBatch({
      db: input.db,
      scopeId: input.storyId,
      remoteUpdates: input.remoteUpdates as never,
      markApplied: input.markApplied as never,
    });
  }
}

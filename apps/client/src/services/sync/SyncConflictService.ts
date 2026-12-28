import type { SyncConflictReason } from '@keres/shared';
import {
  createConflictCoordinator,
  type ConflictCoordinatorService,
  type PendingConflict as GenericPendingConflict,
} from '@keres/charon/client';
import type { AppDrizzleClient } from '@/src/db';
import { createULID } from '@/src/utils/entity/entityUtils';
import { entityEventEmitter } from '@/src/state/events/EventEmitter';
import { logger } from '@/src/utils/logging/logger';
import { cloneConflictBoard } from './boardConflictClone';
import { cloneConflictSketch } from './sketchConflictClone';
import { KERES_ARRANGED } from './clientSyncAdapters';
import { SYNC_ENTITY_EVENTS } from './syncEvents';
import { isRoutePathConflict, landRoutePath } from './routePathDecision';
import { createSyncDatabase } from './syncDatabase';
import type { WireValues } from '@/src/types/wireValues';

/**
 * Keres-facing conflict service: the generic coordinator from `@keres/charon/client` bound to
 * the Drizzle conflict store, the app event bus and logger, and the Keres-only decisions
 * (board/sketch clones, route-path landing). The record/fold/resolve logic lives in the
 * package; this wrapper only adapts vocabulary (`storyId`) and delegates.
 */
/** A conflict with the JSONs already unpacked, as the screen consumes it. */
export interface PendingConflict extends Omit<GenericPendingConflict, 'scopeId'> {
  storyId: string;
}

export interface RecordConflictInput {
  storyId: string;
  entityType: string;
  entityId: string;
  reason: SyncConflictReason;
  localOperationType: 'create' | 'update' | 'delete';
  localOperationIds: string[];
  localValues: WireValues;
  serverValues?: WireValues | null;
  clientVersion?: number | null;
  serverVersion?: number | null;
  message?: string | null;
}

export interface RefreshServerSnapshotInput {
  storyId: string;
  entityType: string;
  entityId: string;
  /** What a remote operation arriving after the conflict opened set on the server. */
  serverValues: WireValues;
  serverVersion: number | null;
}

export interface SyncConflictService {
  recordConflict(input: RecordConflictInput): Promise<void>;
  /**
   * Folds a remote operation that arrived while the entity's conflict was pending into its
   * server snapshot, so resolving later accepts the server as it is now - not as it was when the
   * conflict opened. No-op without a pending conflict, for a quarantine, or for an older snapshot.
   */
  refreshServerSnapshot(input: RefreshServerSnapshotInput): Promise<void>;
  getPendingConflicts(storyId?: string): Promise<PendingConflict[]>;
  countPendingConflicts(storyId?: string): Promise<number>;
  /** Preserves the user's work, rebased onto the server's current version. */
  resolveKeepLocal(conflictId: string, chosenValues?: WireValues): Promise<void>;
  /** Accepts what the server has and discards the pending local operations. */
  resolveKeepServer(conflictId: string): Promise<void>;
  /**
   * Saves the local Board drawing as a new board, then accepts the server's on the original.
   * The create happens first: if it fails, the local work is still there.
   */
  resolveKeepServerAndCloneBoard(
    conflictId: string,
    currentUserId: string,
    cloneName: string,
  ): Promise<void>;
  /**
   * Saves the local Sketch drawing as a new sketch, then accepts the server's on the original.
   * The create happens first: if it fails, the local work is still there.
   */
  resolveKeepServerAndCloneSketch(
    conflictId: string,
    currentUserId: string,
    cloneName: string,
  ): Promise<void>;
  /**
   * Gets the conflict out of the way without resolving it: the local operations are abandoned
   * (not left blocked - there would be no way back to them), and the row reverts to the
   * server's copy so it stops showing values that will never sync.
   */
  dismissConflict(conflictId: string): Promise<void>;
}

const toAppPendingConflict = (conflict: GenericPendingConflict): PendingConflict => {
  const { scopeId, ...rest } = conflict;
  return { ...rest, storyId: scopeId };
};

export const createSyncConflictService = (db: AppDrizzleClient): SyncConflictService => {
  const coordinator: ConflictCoordinatorService = createConflictCoordinator({
    store: createSyncDatabase(db),
    database: () => createSyncDatabase(db),
    events: entityEventEmitter as never,
    logger,
    newId: createULID,
    arranged: KERES_ARRANGED,
    isRoutePathConflict: (conflict) =>
      isRoutePathConflict({ entityType: conflict.entityType, localValues: conflict.localValues }),
    landRoutePath: (conflict) =>
      landRoutePath(db, {
        storyId: conflict.scopeId,
        entityId: conflict.entityId,
        localValues: conflict.localValues,
      }),
  });

  /**
   * Resolutions rewrite the local row through the generic coordinator, which announces only
   * conflict/log events. Entity lists refresh on their per-entity event, so after a resolution
   * the host re-emits it — without it a discarded or reverted row stays on screen stale.
   */
  const emitResolvedEntity = async (conflictId: string, resolve: () => Promise<void>) => {
    const conflict = await coordinator.getConflict(conflictId).catch(() => undefined);
    await resolve();
    const eventName = conflict ? SYNC_ENTITY_EVENTS[conflict.entityType] : undefined;
    if (conflict && eventName) {
      entityEventEmitter.emit(eventName, conflict.scopeId, conflict.entityId);
    }
  };

  const api: SyncConflictService = {
    recordConflict: (input) =>
      coordinator.recordConflict({
        scopeId: input.storyId,
        entityType: input.entityType,
        entityId: input.entityId,
        reason: input.reason,
        localOperationType: input.localOperationType,
        localOperationIds: input.localOperationIds,
        localValues: input.localValues,
        serverValues: input.serverValues,
        clientVersion: input.clientVersion,
        serverVersion: input.serverVersion,
        message: input.message,
      }),

    refreshServerSnapshot: (input) =>
      coordinator.refreshServerSnapshot({
        scopeId: input.storyId,
        entityType: input.entityType,
        entityId: input.entityId,
        serverValues: input.serverValues,
        serverVersion: input.serverVersion,
      }),

    getPendingConflicts: async (storyId) =>
      (await coordinator.getPendingConflicts(storyId)).map(toAppPendingConflict),

    countPendingConflicts: (storyId) => coordinator.countPendingConflicts(storyId),

    resolveKeepLocal: (conflictId, chosenValues) =>
      emitResolvedEntity(conflictId, () => coordinator.resolveKeepLocal(conflictId, chosenValues)),

    resolveKeepServer: (conflictId) =>
      emitResolvedEntity(conflictId, () => coordinator.resolveKeepServer(conflictId)),

    async resolveKeepServerAndCloneBoard(conflictId, currentUserId, cloneName) {
      const conflict = await coordinator.getConflict(conflictId);
      if (!conflict || conflict.entityType !== 'Board') {
        throw new Error('Board clone is only available for a Board content conflict.');
      }
      await cloneConflictBoard(db, toAppPendingConflict(conflict), currentUserId, cloneName);
      await emitResolvedEntity(conflictId, () => coordinator.resolveKeepServer(conflictId));
    },

    async resolveKeepServerAndCloneSketch(conflictId, currentUserId, cloneName) {
      const conflict = await coordinator.getConflict(conflictId);
      if (!conflict || conflict.entityType !== 'Sketch') {
        throw new Error('Sketch clone is only available for a Sketch content conflict.');
      }
      await cloneConflictSketch(db, toAppPendingConflict(conflict), currentUserId, cloneName);
      await emitResolvedEntity(conflictId, () => coordinator.resolveKeepServer(conflictId));
    },

    dismissConflict: (conflictId) =>
      emitResolvedEntity(conflictId, () => coordinator.dismissConflict(conflictId)),
  };
  return api;
};

import {
  ARRANGED,
  safeParseStoryUpdate,
  type CreateStoryUpdate,
  type Favorite,
  type FavoriteEntityType,
  type StoryUpdate,
} from '@keres/shared';
import type {
  ArrangedMap,
  ClientSyncContext,
  ConflictRecorderPort,
  SyncOperation,
  SyncPullOptions,
} from '@keres/charon/client';
import type { OperationLogSelect } from '@/src/db/schema';
import { entityEventEmitter } from '@/src/state/events/EventEmitter';
import { logger } from '@/src/utils/logging/logger';
import { foldIntoTwin } from './duplicateFold';
import { type KeresPullExtras } from './keresWireCodec';
import { foldRoutePaths } from './routePaths';
import type { SyncConflictService } from './SyncConflictService';
import type { SyncContext } from './SyncContext';
import { databaseOf, type SyncDatabase } from './syncDatabase';
import { protectRemoteUpdate, withRankProtocol } from './syncPure';
import { createKeresCharonTransport } from './syncTransport';
import { FAVORITE_TARGET_EVENTS, SYNC_ENTITY_EVENTS, type SyncEventPublisher } from './syncEvents';

/**
 * The Keres bindings of the generic client cycle in `@keres/charon/client`: context adaptation,
 * the conflict-recorder port, operation validation (the shared zod schema the server applies),
 * the duplicate/route-path folds, remote-operation preparation (protected columns, rank
 * protocol) and the UI event publication after a pull batch. The engine and the compatibility
 * shims both compose the generic modules through these adapters.
 */

export const KERES_ARRANGED: ArrangedMap = ARRANGED;

/** The entity that is the scope itself on Keres. */
export const KERES_SCOPE_ENTITY = 'Story';

/**
 * The pull-loop hooks for Keres extras: the favourites cursor/fingerprint ride in request
 * extras, delivered Favorite rows advance the second cursor, and consecutive pages' extras
 * keep the latest role/snapshot/fingerprint a page actually carried.
 */
export function keresPullHooks(): Omit<
  SyncPullOptions<KeresPullExtras>,
  'context' | 'rebasePendingOperations'
> {
  return {
    arranged: KERES_ARRANGED,
    scopeColumnName: 'storyId',
    extrasCursorEntity: 'Favorite',
    buildRequestExtras: ({ extrasCursor, fingerprint }) => ({
      lastPublicFavoriteVersion: extrasCursor,
      favorites: fingerprint ?? undefined,
    }),
    fingerprintFromExtras: (extras) => extras?.favoritesFingerprint,
    mergeExtras: (previous, next) => ({
      role: next?.role ?? previous?.role,
      publicFavorites: next?.publicFavorites ?? previous?.publicFavorites,
      favoritesFingerprint: next?.favoritesFingerprint ?? previous?.favoritesFingerprint,
      capabilities: next?.capabilities ?? previous?.capabilities,
      revealedRows: next?.revealedRows ?? previous?.revealedRows,
    }),
  };
}

/** Narrows the app conflict service to the slice the cycle drives, renaming `storyId`. */
export function conflictRecorderFor(service: SyncConflictService): ConflictRecorderPort {
  return {
    recordConflict: (input) =>
      service.recordConflict({
        ...input,
        storyId: input.scopeId,
        localOperationIds: [...input.localOperationIds],
      }),
    refreshServerSnapshot: (input) =>
      service.refreshServerSnapshot({ ...input, storyId: input.scopeId }),
  };
}

/** The app context as the generic cycle consumes it. Events default to the app event bus. */
export function toGenericClientContext(
  context: SyncContext,
  events: SyncEventPublisher = entityEventEmitter as unknown as SyncEventPublisher,
): ClientSyncContext<KeresPullExtras> {
  return {
    scopeId: () => context.storyId(),
    database: () => databaseOf(context),
    databaseHandle: () => context.db(),
    transport: () => context.transport?.() ?? createKeresCharonTransport(() => context.client()),
    conflictService: () => conflictRecorderFor(context.conflictService()),
    notifier: () => context.notifier(),
    events: events as unknown as ClientSyncContext<KeresPullExtras>['events'],
    abortSignal: () => context.abortSignal(),
    logger,
  };
}

/** Strips local-only columns and the derived position before a handler sees a remote operation. */
export function prepareKeresRemoteOperation(operation: SyncOperation): SyncOperation {
  return withRankProtocol(
    protectRemoteUpdate(operation as unknown as StoryUpdate),
  ) as unknown as SyncOperation;
}

/**
 * Validates a built operation against the same shared schema the server applies. Returns the
 * quarantine reason, or `null` when the operation may be sent.
 */
export function validateKeresOperation(operation: SyncOperation): string | null {
  const checked = safeParseStoryUpdate(operation as unknown as StoryUpdate);
  if (checked.success) return null;
  return (
    `Local ${operation.type} of ${operation.entity} ${operation.id} is not a valid sync operation ` +
    `(${checked.error}), so the server would refuse it.`
  );
}

/**
 * Rebuilds the app-shaped `SyncContext` the fold strategies consume from the generic cycle
 * context: raw database handle, scope id as story id, and the conflict recorder narrowed
 * back to the app service's `storyId` vocabulary.
 */
export function appContextFromGenericContext(context: ClientSyncContext<unknown>): SyncContext {
  const recorder = () => context.conflictService();
  return {
    db: () => context.databaseHandle?.() as never,
    storyId: () => context.scopeId(),
    client: () => {
      throw new Error('The fold strategies do not use the HTTP client.');
    },
    transport: () => context.transport() as never,
    conflictService: () =>
      ({
        recordConflict: (input: {
          storyId: string;
          entityType: string;
          entityId: string;
          reason: never;
          localOperationType: 'create' | 'update' | 'delete';
          localOperationIds: string[];
          localValues: Record<string, unknown>;
          serverValues?: Record<string, unknown> | null;
          clientVersion?: number | null;
          serverVersion?: number | null;
          message?: string | null;
        }) => recorder().recordConflict({ ...input, scopeId: input.storyId }),
        refreshServerSnapshot: (input: {
          storyId: string;
          entityType: string;
          entityId: string;
          serverValues: Record<string, unknown>;
          serverVersion: number | null;
        }) => recorder().refreshServerSnapshot({ ...input, scopeId: input.storyId }),
      }) as unknown as SyncConflictService,
    notifier: () => {
      throw new Error('The fold strategies do not use the notifier.');
    },
    abortSignal: () => context.abortSignal(),
  };
}

export function foldKeresDuplicate(context: ClientSyncContext<unknown>) {
  return (args: {
    entityType: string;
    entityId: string;
    twin: Record<string, unknown>;
    relatedOps: readonly unknown[];
    own: Record<string, unknown> | null;
  }): Promise<Set<string>> =>
    foldIntoTwin(
      appContextFromGenericContext(context),
      args.entityType,
      args.entityId,
      args.twin,
      args.relatedOps as OperationLogSelect[],
      args.own,
    );
}

export function foldKeresRoutePaths(context: ClientSyncContext<unknown>) {
  return (args: {
    refused: readonly {
      entityType: string;
      entityId: string;
      group: readonly {
        reason: string;
        serverEntity?: Record<string, unknown> | null;
        entityId?: string;
      }[];
    }[];
    pushedOperations: readonly unknown[];
  }): Promise<{ handled: Set<string>; conflicts: number }> =>
    foldRoutePaths(
      appContextFromGenericContext(context),
      args.refused as never,
      args.pushedOperations as OperationLogSelect[],
    );
}

/** What the applier reports after a batch: the entities (and ids) it changed, per scope. */
export interface AppliedBatchInfo {
  scopeId: string;
  changedEntityIds: ReadonlyMap<string, ReadonlySet<string>>;
}

/**
 * The Keres UI publication after a pull batch: one refresh per affected entity type, the
 * favourite target events, the chapter→scene reach, and the consolidated story/operation-log
 * events. Runs after the whole pull, exactly as the inline block did.
 */
/**
 * Imports the public favourites snapshot a pull carried beside the operations, through the
 * generic engine's pull-extras hook. The snapshot is authoritative for collaborators'
 * favourites: it closes gaps left by stories imported without old logs and by cursors of
 * clients that had already moved on before public visibility was enabled. The server excludes
 * the current user's rows so as not to overwrite a local change still to be sent.
 */
export async function importKeresPublicFavorites(args: {
  scopeId: string;
  extras: KeresPullExtras;
  handlers: ReadonlyMap<string, import('@keres/charon/client').ClientEntityHandler>;
  applyRemoteCreate: (
    operation: SyncOperation,
    handler: import('@keres/charon/client').ClientEntityHandler,
  ) => Promise<void>;
  events: import('@keres/charon/client').ClientEventPort;
  database?: import('@keres/charon/client').ClientDatabasePort;
}): Promise<void> {
  // Capability snapshot first: persist it, purge what stopped being visible, then reveal
  // what an epoch change exposed — all before the favourites roster below. The server's
  // filter already kept newly-hidden rows out of this pull; these local rows predate it.
  const database = args.database as unknown as SyncDatabase | undefined;
  const nextCapabilities = args.extras.capabilities;
  if (nextCapabilities && database) {
    const state = await database.scope(args.scopeId);
    const previous = state?.capabilities ?? undefined;
    const epochChanged = !previous || previous.epoch !== nextCapabilities.epoch;
    if (epochChanged && database.listEntityIds) {
      for (const [entityType, grant] of Object.entries(nextCapabilities.read)) {
        if (grant !== 'none') continue;
        if (previous && previous.read[entityType] === 'none') continue;
        const ids = await database.listEntityIds(entityType, args.scopeId);
        for (const id of ids) {
          await database.writeEntityFields(entityType, id, {
            isDeleted: true,
            deletedAt: new Date(),
          });
          const eventName = SYNC_ENTITY_EVENTS[entityType];
          if (eventName) args.events.emit(eventName, args.scopeId, id);
        }
      }
    }
    await database.writeScopeSyncState(args.scopeId, {
      capabilities: nextCapabilities,
      capabilityEpoch: nextCapabilities.epoch,
    });

    for (const [entityType, rows] of Object.entries(args.extras.revealedRows ?? {})) {
      const handler = args.handlers.get(entityType);
      if (!handler) continue;
      for (const row of rows) {
        const local = (await handler.getById(String(row.id))) as
          | Record<string, unknown>
          | undefined;
        if (local && local.version === row.version && local.isDeleted === row.isDeleted) {
          continue;
        }
        await args.applyRemoteCreate(
          protectRemoteUpdate({
            type: 'create',
            entity: entityType,
            id: String(row.id),
            data: row,
            version: Number(row.version ?? 1),
          } as CreateStoryUpdate) as unknown as SyncOperation,
          handler,
        );
        const eventName = SYNC_ENTITY_EVENTS[entityType];
        if (eventName) args.events.emit(eventName, args.scopeId, String(row.id));
      }
    }
  }
  const publicFavorites = args.extras.publicFavorites ?? [];
  if (publicFavorites.length === 0) return;
  const favoriteHandler = args.handlers.get('Favorite');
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

    await args.applyRemoteCreate(
      protectRemoteUpdate({
        type: 'create',
        entity: 'Favorite',
        id: favorite.id,
        data: favorite,
        version: favorite.version,
      } as CreateStoryUpdate) as unknown as SyncOperation,
      favoriteHandler,
    );

    args.events.emit(
      'favorite_changed',
      args.scopeId,
      favorite.entityType,
      favorite.entityId,
      favorite.userId,
    );
    const targetEvent = FAVORITE_TARGET_EVENTS[favorite.entityType];
    if (targetEvent) args.events.emit(targetEvent, args.scopeId, favorite.entityId);
  }
}

export function publishKeresAppliedBatch(events: SyncEventPublisher, database: () => SyncDatabase) {
  return async ({ scopeId, changedEntityIds }: AppliedBatchInfo): Promise<void> => {
    for (const [entity, ids] of changedEntityIds) {
      const eventName = SYNC_ENTITY_EVENTS[entity];
      if (!eventName) continue;
      for (const entityId of ids) {
        if (entity === 'Favorite') {
          const favorite = await database().favoriteTarget(entityId);
          if (favorite) {
            events.emit(
              'favorite_changed',
              scopeId,
              favorite.entityType as FavoriteEntityType,
              favorite.entityId,
              favorite.userId,
            );
          }
          const targetEvent = favorite && FAVORITE_TARGET_EVENTS[favorite.entityType];
          if (targetEvent) events.emit(targetEvent, scopeId, favorite.entityId);
        } else {
          events.emit(eventName, scopeId, entityId);
        }
      }
    }
    if (changedEntityIds.has('Chapter') && !changedEntityIds.has('Scene')) {
      events.emit('scene_changed', scopeId);
    }
    events.emit('story_data_changed', {
      storyId: scopeId,
      entityTypes: Array.from(changedEntityIds.keys()),
      entityIds: Object.fromEntries(
        Array.from(changedEntityIds.entries()).map(([entity, ids]) => [entity, Array.from(ids)]),
      ),
      source: 'sync',
    });
    events.emit('operation_log_updated', scopeId);
  };
}

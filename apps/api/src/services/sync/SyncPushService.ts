import type {
  CreateStoryUpdate,
  DeleteStoryUpdate,
  SyncAppliedOperation,
  SyncConflict,
  StoryUpdate,
  UpdateStoryUpdate,
} from '@keres/shared';
import type { EntityRegistry, PolicyPort, ServerOperationLogPort, SyncValues } from '@keres/sync';
import {
  PushService,
  ScopeAccessDeniedError,
  ScopeNotFoundError,
  createHistoryCompaction,
  serializeSyncEntity,
  type PushHookError,
  type ServerEntityHandlerPort,
  type ServerEntityPolicyContext,
} from '@keres/sync/server';
import { eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { withWriteTransaction, type CompatibleDb } from '@/db';
import { stories } from '@/db/schema';
import { AppError } from '@/utils/errors';
import { eventManager } from '@/utils/EventManager';
import { logger } from '@/utils/logger';
import type {
  SyncEntityMutationPolicyContext,
  SyncEntityRow,
  SyncOperationPolicyContext,
  SyncWriteContext,
} from '@/services/entity-sync-handlers/BaseSyncEntityHandler';
import {
  SyncConflictError,
  type SyncEntityHandler,
} from '@/services/entity-sync-handlers/BaseSyncEntityHandler';
import type { ApiEntityDefinition } from '@/services/entity-sync-handlers/apiEntityRegistry';
import { TierLimitExceededError } from '@/services/tiers/TierEnforcementService';
import { auditService } from '@/services/compliance/AuditService';
import { readPushEnvelope } from './pushEnvelope';
import { assertPlanRoomFor } from './pushPlanRoom';
import { storyNsfwRefusal } from './storyNsfwGuard';
import { refuseTwin } from './pushTwins';
import { movesArrangedRows, normalizeArrangedUpdate, renumberArranged } from './arrangedRanks';
import { assertGalleryStorageQuota } from './pushGalleryQuota';
import { collectPushMediaGarbage } from './pushMediaGc';
import { compactionOptionsFromEnv } from './SyncHistoryCompaction';
import {
  compactionThrottle,
  storyUpdateFlipsFavorites,
  storyUpdateTouchesNsfw,
} from './pushPolicy';
import type { SyncOperationLogService } from './SyncOperationLogService';
import {
  enforceNsfwCollaboratorsAfterStoryChange,
  repairPublicFavoritesAfterStoryChange,
} from './storyChangeRepairs';

/** Generic policy context -> the host handler vocabulary (story id, reader-comments flag). */
function toHostPolicyContext(context: ServerEntityPolicyContext): SyncOperationPolicyContext {
  return {
    userId: context.userId,
    storyId: context.scopeId,
    role: context.role,
    allowReaderComments: context.scopeMeta?.allowReaderComments === true,
    update: context.update as StoryUpdate,
  };
}

function toHostMutationContext(
  context: ServerEntityPolicyContext<SyncValues> & { currentEntity: SyncValues },
): SyncEntityMutationPolicyContext {
  return {
    ...toHostPolicyContext(context),
    currentEntity: context.currentEntity as SyncEntityRow,
  };
}

function toHostWriteContext(ctx: {
  userId: string;
  scopeId: string;
  database?: unknown;
}): SyncWriteContext {
  return {
    userId: ctx.userId,
    storyId: ctx.scopeId,
    database: ctx.database as CompatibleDb | undefined,
  };
}

/** Adapts one host handler to the generic push port; every method forwards with translation. */
function adaptHandler(handler: SyncEntityHandler): ServerEntityHandlerPort {
  return {
    entityName: handler.entityName,
    naturalKey: handler.naturalKey,
    findById: (id, uow) => handler.findById(id, uow as CompatibleDb | undefined),
    create: (update, ctx) => handler.create(update as CreateStoryUpdate, toHostWriteContext(ctx)),
    update: (update, current, ctx) =>
      handler.update(
        update as UpdateStoryUpdate,
        current as SyncEntityRow,
        toHostWriteContext(ctx),
      ),
    prepareDelete: (context, update) =>
      handler.prepareDelete(toHostMutationContext(context), update as DeleteStoryUpdate) as never,
    delete: (update, current, ctx) =>
      handler.delete(
        update as DeleteStoryUpdate,
        current as SyncEntityRow,
        toHostWriteContext(ctx),
      ),
    sanitizePayloadForLog: (update, acting) =>
      handler.sanitizePayloadForLog(update as StoryUpdate, acting),
    isDeletedRow: (row) => handler.isDeletedRow(row as SyncEntityRow),
    createPayloadMatches: (existing, incoming) => handler.createPayloadMatches(existing, incoming),
    belongsToScope: (row, scopeId) => handler.checkBelongsToStory(row as SyncEntityRow, scopeId),
    allowsReaderWrite: (context) => handler.allowsReaderWrite(toHostPolicyContext(context)),
    assertOperationAllowed: (context) =>
      handler.assertOperationAllowed(toHostPolicyContext(context)),
    assertEntityMutationAllowed: (context) =>
      handler.assertEntityMutationAllowed(toHostMutationContext(context)),
  };
}

/**
 * A live view of the service-owned handler map in generic-port terms: deleting a handler from
 * the host map (the defensive containment path) is visible here immediately, and each read
 * adapts the current host handler.
 */
class LiveHandlerMap extends Map<string, ServerEntityHandlerPort> {
  constructor(private readonly live: ReadonlyMap<string, SyncEntityHandler>) {
    super();
  }

  override get(name: string): ServerEntityHandlerPort | undefined {
    const handler = this.live.get(name);
    return handler ? adaptHandler(handler) : undefined;
  }

  override has(name: string): boolean {
    return this.live.has(name);
  }
}

/**
 * Transactional write side of the API sync protocol, bound to the generic `PushService` in
 * `@keres/sync/server`. This binding owns everything Keres-specific around the batch: the
 * handler adaptation, the story-row lock under a write transaction, the plan/NSFW/media
 * policies as hooks, the realtime broadcast, and the error vocabulary (404/403, tier limits,
 * handler conflict errors, zod validation).
 */
export class SyncPushService {
  private readonly push: PushService;

  constructor(
    registry: EntityRegistry<ApiEntityDefinition>,
    policy: PolicyPort,
    serverOperationLog: ServerOperationLogPort,
    appendOperationLog: SyncOperationLogService['append'],
    // The service-owned live handler map: SyncService exposes this same instance, so an entity
    // losing its handler here is the containment boundary the defensive conflict path relies on.
    entityHandlers: ReadonlyMap<string, SyncEntityHandler>,
  ) {
    this.push = new PushService({
      policy,
      operationLog: serverOperationLog,
      transactions: {
        run: (fn) => withWriteTransaction((tx) => fn(tx as never)),
      },
      handlers: new LiveHandlerMap(entityHandlers),
      appendOperationLog: (args, uow) =>
        appendOperationLog(
          {
            storyId: args.scopeId,
            userId: args.userId,
            update: args.update as StoryUpdate,
            entityId: args.entityId,
            entityVersion: args.entityVersion,
            payload: args.payload,
          },
          uow as unknown as CompatibleDb,
        ),
      readEnvelope: (raw) => readPushEnvelope(raw) as never,
      normalizeUpdate: (update) => normalizeArrangedUpdate(update as StoryUpdate) as never,
      classifyError: (error): PushHookError | undefined => {
        if (error instanceof TierLimitExceededError) {
          return { kind: 'limit', message: error.message };
        }
        if (error instanceof SyncConflictError) {
          return {
            kind: 'conflict',
            reason: error.reason,
            message: error.message,
            clientVersion: error.clientVersion,
            serverVersion: error.serverVersion,
            existing: error.existing
              ? (serializeSyncEntity(error.existing) as SyncValues)
              : undefined,
          };
        }
        if (error instanceof z.ZodError) {
          return { kind: 'validation', message: error.message };
        }
        return undefined;
      },
      scopeEntityName: 'Story',
      lockScope: async (scopeId, tx) => {
        // One operation of a story at a time: a no-op write takes the story row's lock
        // (Postgres; SQLite's write transaction already serializes), so two pushes cannot both
        // find no live twin and then both insert one - the second waits and is refused as a
        // duplicate. A *write* transaction (immediate on SQLite) also keeps the
        // read-then-maybe-write shape from deadlocking on lock upgrade.
        await (tx as unknown as CompatibleDb)
          .update(stories)
          .set({ lastOperationVersion: sql`${stories.lastOperationVersion}` })
          .where(eq(stories.id, scopeId));
      },
      compaction: createHistoryCompaction({
        operationLog: serverOperationLog,
        registry,
        options: compactionOptionsFromEnv(),
        throttle: compactionThrottle,
      }),
      logger: {
        debug: () => {},
        info: (message, meta) => logger.info(message, meta as Record<string, unknown>),
        warn: (message, meta) => logger.warn(message, meta as Record<string, unknown>),
        error: (message, meta) =>
          logger.error(
            message,
            meta instanceof Error ? meta : undefined,
            meta instanceof Error ? undefined : (meta as Record<string, unknown>),
          ),
      },
      hooks: {
        beforeApply: async ({ update, userId }) => {
          const refusal = await storyNsfwRefusal(update as StoryUpdate, userId);
          return refusal ? { reason: 'unauthorized', message: refusal } : undefined;
        },
        assertCreateRoom: async ({ update, userId, scopeId }) => {
          const handler = entityHandlers.get(update.entity);
          if (handler) await assertPlanRoomFor(handler, update.entity, userId, scopeId);
        },
        assertQuota: async ({ update, currentEntity, userId, scopeId }) => {
          await assertGalleryStorageQuota(
            update as StoryUpdate,
            currentEntity as SyncEntityRow | undefined,
            userId,
            scopeId,
          );
        },
        refuseTwin: async ({ update, scopeId, candidate, uow }) => {
          const handler = entityHandlers.get(update.entity);
          if (handler) {
            await refuseTwin(handler, scopeId, candidate, uow as unknown as CompatibleDb);
          }
        },
        afterWrite: async ({ update, scopeId, uow }) => {
          if (movesArrangedRows(update as StoryUpdate)) {
            await renumberArranged(uow as unknown as CompatibleDb, scopeId, update.entity);
          }
        },
        afterCommit: async ({ update, currentEntity }) => {
          await collectPushMediaGarbage(
            update as StoryUpdate,
            currentEntity as SyncEntityRow | undefined,
          );
        },
        onAppliedBatch: ({ scopeId, userId, appliedCount, maxOperationVersion }) => {
          // Broadcast the updates to WebSocket clients subscribed to this storyId
          eventManager.emit(`storyUpdate:${scopeId}`, {
            type: 'story_update',
            storyId: scopeId,
            updates: appliedCount,
            maxOperationVersion,
            originatingUser: userId,
          });
        },
        onLimitExceeded: ({ userId, scopeId, entity, message }) => {
          // A device that keeps pushing what the plan refuses would say so every few seconds:
          // one line per story is enough for the administrators to see a user is up against
          // their plan.
          auditService.recordThrottled(`sync-limit:${userId}:${scopeId}`, 10 * 60_000, {
            category: 'limits',
            action: 'limits.exceeded',
            outcome: 'denied',
            actorUserId: userId,
            targetType: 'story',
            targetId: scopeId,
            meta: { route: 'sync', entity, reason: message },
          });
        },
        afterBatch: async ({ scopeId, writtenUpdates }) => {
          const updates = writtenUpdates as StoryUpdate[];
          if (updates.some(storyUpdateFlipsFavorites)) {
            await repairPublicFavoritesAfterStoryChange(scopeId);
          }
          if (updates.some(storyUpdateTouchesNsfw)) {
            await enforceNsfwCollaboratorsAfterStoryChange(scopeId);
          }
        },
      },
    });
  }

  /**
   * Applies a batch of operations coming from a client, one at a time. See `PushService` in
   * `@keres/sync/server` for the per-operation sequence; this binding only translates the
   * package's scope errors back to the HTTP vocabulary.
   */
  async processAndRecordUpdates(
    userId: string,
    storyId: string,
    rawUpdates: readonly unknown[],
  ): Promise<{
    lastOperationVersion: number;
    applied: SyncAppliedOperation[];
    conflicts: SyncConflict[];
  }> {
    try {
      const result = await this.push.processAndRecordUpdates(userId, storyId, rawUpdates);
      return {
        lastOperationVersion: result.lastOperationVersion,
        applied: result.applied as SyncAppliedOperation[],
        conflicts: result.conflicts as SyncConflict[],
      };
    } catch (error) {
      // 404, not 500: a deleted story is a settled fact, not a broken server. The client
      // deactivates instead of retrying forever.
      if (error instanceof ScopeNotFoundError) throw new AppError(404, 'Story not found.');
      if (error instanceof ScopeAccessDeniedError) {
        throw new AppError(403, 'Unauthorized: User does not have access to this story.');
      }
      throw error;
    }
  }
}

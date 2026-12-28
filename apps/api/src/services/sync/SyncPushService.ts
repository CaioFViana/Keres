import type {
  CreateStoryUpdate,
  DeleteStoryUpdate,
  StoryUpdate,
  UpdateStoryUpdate,
} from '@keres/shared';
import {
  classifyStoryEntity,
  getStoryEntityVisibilityReferences,
  OperationLogEntityType,
} from '@keres/shared';
import type {
  EntityRegistry,
  PolicyPort,
  ScopeCapabilities,
  ServerOperationLogPort,
  SyncValues,
} from '@keres/charon';
import {
  PushService,
  createHistoryCompaction,
  serializeSyncEntity,
  type PushHookError,
  type ServerEntityHandlerPort,
  type ServerEntityPolicyContext,
} from '@keres/charon/server';
import { eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { withWriteTransaction, type CompatibleDb } from '@/db';
import { stories } from '@/db/schema';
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
    // The Charon role vocabulary is open to host-defined strings; the Keres policy port only
    // ever resolves the three built-in roles, which is all the host handlers understand.
    role: context.role as SyncOperationPolicyContext['role'],
    capabilities: context.capabilities,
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
 * `@keres/charon/server`. This binding owns everything Keres-specific around the batch: the
 * handler adaptation, the story-row lock under a write transaction, the plan/NSFW/media
 * policies as hooks, the realtime broadcast, and the error vocabulary (404/403, tier limits,
 * handler conflict errors, zod validation).
 */
/**
 * Whether one referenced row may be seen by this caller, walking part/link/value chains:
 * a link to a hidden scene is refused even when the link type itself is writable, and a part
 * whose parent vanished from view is refused with it. Missing rows return true — the
 * handlers' own existence guards produce the referenced-entity refusal for those.
 */
async function endpointVisible(args: {
  entityType: string;
  entityId: string;
  userId: string;
  capabilities: ScopeCapabilities;
  handlers: ReadonlyMap<string, SyncEntityHandler>;
  depth: number;
}): Promise<boolean> {
  const { entityType, entityId, userId, capabilities, handlers, depth } = args;
  const grant = capabilities.read?.[entityType];
  if (grant === 'none') return false;
  if (Array.isArray(grant) && !grant.includes(entityId)) return false;
  const classification = Object.values(OperationLogEntityType).includes(
    entityType as OperationLogEntityType,
  )
    ? classifyStoryEntity(entityType as OperationLogEntityType)
    : undefined;
  if (!classification || classification.kind === 'root') return true;
  if (classification.kind === 'personal' && entityType !== OperationLogEntityType.Comment) {
    return true;
  }
  const row = (await handlers.get(entityType)?.findById(entityId)) as
    | Record<string, unknown>
    | undefined;
  if (!row) return true;
  if (grant === 'own' && row.userId !== userId && row.authorUserId !== userId) return false;
  if (depth <= 0) return true;
  for (const reference of getStoryEntityVisibilityReferences(
    entityType as OperationLogEntityType,
  )) {
    const targets =
      reference.kind === 'fixed'
        ? [{ type: reference.entityType, id: row[reference.field] }]
        : [{ type: row[reference.typeField], id: row[reference.idField] }];
    for (const target of targets) {
      if (typeof target.type !== 'string' || typeof target.id !== 'string') continue;
      if (
        !(await endpointVisible({
          entityType: target.type,
          entityId: target.id,
          userId,
          capabilities,
          handlers,
          depth: depth - 1,
        }))
      ) {
        return false;
      }
    }
  }
  return true;
}

/**
 * The reference-visibility refusal for a push: creating or editing a part/link/value (or a
 * comment) whose endpoints the caller's role hides. Roots stand on their own grants, and a
 * delete never needs endpoint access.
 */
async function referenceVisibilityRefusal(args: {
  update: StoryUpdate;
  userId: string;
  capabilities: ScopeCapabilities | undefined;
  handlers: ReadonlyMap<string, SyncEntityHandler>;
}): Promise<string | undefined> {
  const { update, userId, capabilities, handlers } = args;
  if (!capabilities?.read || update.type === 'delete') return undefined;
  const entityType = update.entity as OperationLogEntityType;
  if (!Object.values(OperationLogEntityType).includes(entityType)) return undefined;
  const kind = classifyStoryEntity(entityType).kind;
  if (kind === 'root') return undefined;
  if (kind === 'personal' && entityType !== OperationLogEntityType.Comment) return undefined;

  let values: Record<string, unknown>;
  if (update.type === 'create') {
    values = update.data as Record<string, unknown>;
  } else {
    const current = (await handlers.get(update.entity)?.findById(update.id)) as
      | Record<string, unknown>
      | undefined;
    values = { ...(current ?? {}), ...(update.changes as Record<string, unknown>) };
  }
  for (const reference of getStoryEntityVisibilityReferences(entityType)) {
    const targets =
      reference.kind === 'fixed'
        ? [{ type: reference.entityType, id: values[reference.field] }]
        : [{ type: values[reference.typeField], id: values[reference.idField] }];
    for (const target of targets) {
      if (typeof target.type !== 'string' || typeof target.id !== 'string') continue;
      const visible = await endpointVisible({
        entityType: target.type,
        entityId: target.id,
        userId,
        capabilities,
        handlers,
        depth: 4,
      });
      if (!visible) {
        return `The caller's role does not permit access to the referenced ${target.type}.`;
      }
    }
  }
  return undefined;
}

/** Builds the generic push service with every Keres wiring decision applied. */
export function createApiPushService(
  registry: EntityRegistry<ApiEntityDefinition>,
  policy: PolicyPort,
  serverOperationLog: ServerOperationLogPort,
  appendOperationLog: SyncOperationLogService['append'],
  // The service-owned live handler map: SyncService exposes this same instance, so an entity
  // losing its handler here is the containment boundary the defensive conflict path relies on.
  entityHandlers: ReadonlyMap<string, SyncEntityHandler>,
): PushService {
  return new PushService({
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
    scopeColumnName: 'storyId',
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
      beforeApply: async ({ update, userId, capabilities }) => {
        const refusal = await storyNsfwRefusal(update as StoryUpdate, userId);
        if (refusal) return { reason: 'unauthorized', message: refusal };
        const referenceRefusal = await referenceVisibilityRefusal({
          update: update as StoryUpdate,
          userId,
          capabilities,
          handlers: entityHandlers,
        });
        return referenceRefusal ? { reason: 'unauthorized', message: referenceRefusal } : undefined;
      },
      assertCreateRoom: async ({ update, userId, scopeId, uow }) => {
        const handler = entityHandlers.get(update.entity);
        if (handler) {
          await assertPlanRoomFor(
            handler,
            update.entity,
            userId,
            scopeId,
            uow as unknown as CompatibleDb | undefined,
          );
        }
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

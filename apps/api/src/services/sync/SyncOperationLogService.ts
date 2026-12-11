import type { StoryUpdate } from '@keres/shared';
import {
  ScopeNotFoundError,
  type Row,
  type ServerOperationLogPort,
  type ServerOperationType,
  type UnitOfWork,
} from '@keres/sync';
import { ulid } from 'ulid';
import { db, type CompatibleDb } from '@/db';
import type { SyncEntityHandler } from '@/services/entity-sync-handlers/BaseSyncEntityHandler';

const OPERATION_TYPES: readonly ServerOperationType[] = ['create', 'update', 'delete'];

/**
 * API persistence for sync operation history. Sanitizing the payload (what was written, never
 * the client's raw JSON) stays here with the handlers; assigning the story-local version and
 * writing the row is the `ServerOperationLogPort`'s job, in the caller's transaction.
 */
export class SyncOperationLogService {
  constructor(
    private readonly entityHandlers: ReadonlyMap<string, SyncEntityHandler>,
    private readonly serverOperationLog: ServerOperationLogPort,
  ) {}

  async append(
    args: {
      storyId: string;
      userId: string;
      update: StoryUpdate;
      entityId: string;
      entityVersion?: number;
      /** Replaces the handler's sanitised payload (a restore records the whole restored row). */
      payload?: Record<string, unknown>;
    },
    database: CompatibleDb = db,
  ): Promise<{ id: string; operationVersion: number }> {
    const { storyId, userId, update, entityId, entityVersion } = args;
    if (!entityId) {
      // A log row with an invented entity id would never match an echo or twin check downstream;
      // refuse instead of recording an operation nobody can correlate.
      throw new Error('SyncService: cannot append an operation log without an entity id.');
    }
    const handler = this.entityHandlers.get(update.entity);
    // The log row must carry enough to rebuild the operation on pull even when no handler is
    // registered for the entity: a delete needs only its id.
    // With a handler, the payload is what was written, never the client's raw JSON.
    let payload: Record<string, unknown> = {};
    if (args.payload) {
      payload = args.payload;
    } else if (handler) {
      payload = handler.sanitizePayloadForLog(update, userId);
    } else if (update.type === 'delete') {
      payload = { id: entityId };
    }

    try {
      const applied = await this.serverOperationLog.appendApplied(
        {
          id: ulid(),
          scopeId: storyId,
          userId,
          operationType: (OPERATION_TYPES as readonly string[]).includes(update.type)
            ? (update.type as ServerOperationType)
            : 'update',
          entityType: update.entity,
          entityId,
          payload: payload as Row,
          entityVersion: entityVersion ?? null,
          clientOperationId: update.clientOperationId || null,
          operationTime: update.operationTime,
        },
        database as unknown as UnitOfWork,
      );
      return { id: applied.id, operationVersion: applied.operationVersion };
    } catch (error) {
      if (error instanceof ScopeNotFoundError) {
        throw new Error(
          `SyncService: story ${storyId} not found while appending an operation log.`,
        );
      }
      throw error;
    }
  }
}

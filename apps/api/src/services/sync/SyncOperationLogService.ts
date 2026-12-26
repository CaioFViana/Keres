import type { StoryUpdate } from '@keres/shared';
import {
  OperationLogService,
  ScopeNotFoundError,
  type ServerOperationLogPort,
} from '@keres/charon/server';
import { ulid } from 'ulid';
import { db, type CompatibleDb } from '@/db';
import type { SyncEntityHandler } from '@/services/entity-sync-handlers/BaseSyncEntityHandler';

/**
 * API persistence for sync operation history, bound to the generic `OperationLogService` in
 * `@keres/charon/server`. Sanitizing the payload (what was written, never the client's raw JSON)
 * stays here with the handlers; assigning the story-local version and writing the row is the
 * `ServerOperationLogPort`'s job, in the caller's transaction.
 */
export class SyncOperationLogService {
  private readonly delegate: OperationLogService;

  constructor(
    entityHandlers: ReadonlyMap<string, SyncEntityHandler>,
    serverOperationLog: ServerOperationLogPort,
  ) {
    this.delegate = new OperationLogService({
      handlers: entityHandlers,
      operationLog: serverOperationLog,
      ids: { next: () => ulid() },
    });
  }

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

    try {
      return await this.delegate.append(
        {
          scopeId: storyId,
          userId,
          update: update as never,
          entityId,
          entityVersion,
          payload: args.payload,
        },
        database as never,
      );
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

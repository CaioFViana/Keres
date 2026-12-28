import type { BoardContentType } from '@keres/shared';
import { validateBoardContent } from '@keres/shared';
import { and, asc, eq, sql } from 'drizzle-orm';
import type { AppDrizzleClient } from '@/src/db';
import type { BoardInsert, BoardSelect } from '@/src/db/schema';
import { boards } from '@/src/db/schema';
import type { Create } from '@/src/utils/entity/entityUtils';
import { getChangedFields, prepareNewEntityData } from '@/src/utils/entity/entityUtils';
import { entityEventEmitter } from '@/src/state/events/EventEmitter';
import {
  assertStoryIsWritable,
  getUserIdForOperation,
  recordLocalOperationSync,
  runLocalWrite,
} from '@/src/services/sync/syncUtils';
import { createServerService } from '@/src/services/servers/ServerService';
import { logger } from '@/src/utils/logging/logger';

export interface BoardService {
  getBoardsForStory(storyId: string): Promise<BoardSelect[]>;
  getById(boardId: string): Promise<BoardSelect | undefined>;
  createBoard(currentUserId: string, data: Create<BoardInsert>): Promise<BoardSelect>;
  updateBoard(
    currentUserId: string,
    boardId: string,
    changes: Partial<{
      name: string;
      description: string | null;
      content: BoardContentType;
    }>,
  ): Promise<BoardSelect>;
  deleteBoard(currentUserId: string, boardId: string): Promise<void>;
}

export const createBoardService = (db: AppDrizzleClient): BoardService => {
  const serverService = createServerService(db);

  const liveInStory = (storyId: string) =>
    and(eq(boards.storyId, storyId), eq(boards.isDeleted, false));

  const userIdFor = (currentUserId: string, storyId: string) =>
    getUserIdForOperation(db, serverService, storyId, currentUserId);

  /** Inside a unit. */
  const logOperation = (
    userIdToLog: string,
    storyId: string,
    type: 'create' | 'update' | 'delete',
    boardId: string,
    payload: Record<string, unknown>,
  ) => {
    recordLocalOperationSync(db, storyId, userIdToLog, type, 'Board', boardId, payload);
  };

  return {
    async getBoardsForStory(storyId) {
      return db.select().from(boards).where(liveInStory(storyId)).orderBy(asc(boards.name)).all();
    },

    async getById(boardId) {
      return db.query.boards.findFirst({ where: eq(boards.id, boardId) });
    },

    async createBoard(currentUserId, data) {
      await assertStoryIsWritable(db, data.storyId, 'Board');
      const content = validateBoardContent(data.content ?? { nodes: [], edges: [] });
      const board = prepareNewEntityData<BoardInsert>({ ...data, content });
      const userIdToLog = await userIdFor(currentUserId, board.storyId);
      const result = await runLocalWrite(db, board.storyId, () => {
        const inserted = db.insert(boards).values(board).returning().get();
        logOperation(userIdToLog, board.storyId, 'create', board.id, { ...inserted });
        return inserted;
      });
      entityEventEmitter.emit('board_changed', board.storyId, board.id);
      return result;
    },

    async updateBoard(currentUserId, boardId, changes) {
      const original = await db.query.boards.findFirst({ where: eq(boards.id, boardId) });
      if (!original) throw new Error(`Board with ID ${boardId} not found for update.`);
      await assertStoryIsWritable(db, original.storyId, 'Board');

      const nextContent =
        changes.content !== undefined ? validateBoardContent(changes.content) : undefined;
      const normalised = {
        ...changes,
        ...(nextContent !== undefined ? { content: nextContent } : {}),
      };
      const changed = getChangedFields(original, { ...original, ...normalised });
      delete changed.version;
      delete changed.updatedAt;
      if (Object.keys(changed).length === 0) return original;

      const userIdToLog = await userIdFor(currentUserId, original.storyId);
      const updated = await runLocalWrite(db, original.storyId, () => {
        db.update(boards)
          .set({ ...normalised, updatedAt: new Date(), version: sql`${boards.version} + 1` })
          .where(eq(boards.id, boardId))
          .run();

        const row = db.select().from(boards).where(eq(boards.id, boardId)).get();
        if (!row) throw new Error(`Failed to retrieve updated Board ${boardId}.`);

        const operationChanges = getChangedFields(original, row);
        // `content` is one validated document on the wire, not a patchable object. The generic
        // diff descends into objects and would turn a change to it into a fragment such as
        // `{ content: { nodes: [...] } }`, omitting the required `edges` array. Besides being
        // rejected by the server, that left the original create queued beside the refused update.
        // Always record the complete document when it changed.
        if (operationChanges.content !== undefined) {
          operationChanges.content = row.content;
        }

        logOperation(userIdToLog, row.storyId, 'update', boardId, operationChanges);
        return row;
      });
      entityEventEmitter.emit('board_changed', updated.storyId, boardId);
      return updated;
    },

    async deleteBoard(currentUserId, boardId) {
      const original = await db.query.boards.findFirst({ where: eq(boards.id, boardId) });
      if (!original) {
        logger.warn(`Attempted to delete non-existent board ${boardId}.`);
        return;
      }
      await assertStoryIsWritable(db, original.storyId, 'Board');

      const userIdToLog = await userIdFor(currentUserId, original.storyId);
      const updated = await runLocalWrite(db, original.storyId, () => {
        const deleted = db
          .update(boards)
          .set({
            isDeleted: true,
            deletedAt: new Date(),
            updatedAt: new Date(),
            version: sql`${boards.version} + 1`,
          })
          .where(eq(boards.id, boardId))
          .returning({
            id: boards.id,
            storyId: boards.storyId,
            isDeleted: boards.isDeleted,
            version: boards.version,
          })
          .get();

        if (!deleted) throw new Error(`Failed to delete board ${boardId}.`);

        logOperation(userIdToLog, deleted.storyId, 'delete', boardId, {
          id: deleted.id,
          isDeleted: deleted.isDeleted,
          version: deleted.version,
        });
        return deleted;
      });
      entityEventEmitter.emit('board_changed', updated.storyId, boardId);
    },
  };
};

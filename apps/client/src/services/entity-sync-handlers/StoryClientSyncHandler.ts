import type { CreateStoryUpdate, DeleteStoryUpdate, Story, UpdateStoryUpdate } from '@keres/shared';
import { eq } from 'drizzle-orm';
import type { AppDrizzleClient, AppDrizzleTransaction } from '@/src/db';
import {
  CLIENT_COMMON_PROTECTED_FIELDS,
  normalizeEntityColumns,
  omitProtectedFields,
} from '@/src/db/entityColumns';
import * as schema from '@/src/db/schema';
import type { ClientSyncEntityHandler } from './ClientSyncEntityHandler';
import { logger } from '@/src/utils/logging/logger';

const PROTECTED_FIELD_LIST: readonly string[] = [
  ...CLIENT_COMMON_PROTECTED_FIELDS,
  // `userId` records who owns the local story; a payload never reassigns it.
  'userId',
];
const PROTECTED_FIELDS: ReadonlySet<string> = new Set(PROTECTED_FIELD_LIST);

export class StoryClientSyncHandler implements ClientSyncEntityHandler {
  entityName: string = 'Story';
  readonly protectedFields = PROTECTED_FIELD_LIST;
  private dbInstance: AppDrizzleClient | AppDrizzleTransaction | null = null;

  setDb(dbInstance: AppDrizzleClient | AppDrizzleTransaction): void {
    this.dbInstance = dbInstance;
  }

  private get db(): AppDrizzleClient | AppDrizzleTransaction {
    if (!this.dbInstance) {
      throw new Error('StoryClientSyncHandler: Drizzle client (db) not set.');
    }
    return this.dbInstance;
  }

  async applyCreate(update: CreateStoryUpdate): Promise<void> {
    if (update.entity !== this.entityName) return;

    if (!update.id) {
      logger.error(`Missing ID for create operation on ${this.entityName}`);
      return;
    }

    const storyData = omitProtectedFields(PROTECTED_FIELDS, update.data as Story);

    await this.db.insert(schema.stories).values({
      ...normalizeEntityColumns(schema.stories, PROTECTED_FIELDS, storyData),
      id: update.id,
      userId: update.originatingUser || (update.data as Story)?.userId,
      title: storyData.title,
      type: storyData.type,
      createdAt: new Date(storyData.createdAt),
      updatedAt: new Date(storyData.updatedAt),
      deletedAt: storyData.deletedAt ? new Date(storyData.deletedAt) : null,
      version: storyData.version ?? 1,
      isDeleted: storyData.isDeleted ?? false,
      // A remotely created story arrives without local sync state; cursors start at zero and
      // the role/server link is resolved later by the engine, never trusted from the payload.
      lastOperationLog: 0,
      lastServerSyncedLog: 0,
      lastPublicFavoriteLog: 0,
      myRole: null,
      serverId: null,
    });
    logger.debug(`Applied create for Story ${update.id}`);
  }

  async applyUpdate(update: UpdateStoryUpdate): Promise<void> {
    if (update.entity !== this.entityName) return;

    if (!update.id || !update.changes) {
      logger.error(`Missing ID or changes for update operation on ${this.entityName}`);
      return;
    }

    // `changes` carries a partial entity; keys outside the table are dropped by `normalizeEntityColumns`.
    const storyChanges = normalizeEntityColumns(
      schema.stories,
      PROTECTED_FIELDS,
      omitProtectedFields(PROTECTED_FIELDS, update.changes as Partial<Story>),
    );

    await this.db
      .update(schema.stories)
      .set({
        ...storyChanges,
        updatedAt: new Date(),
      })
      .where(eq(schema.stories.id, update.id));
    logger.debug(`Applied update for Story ${update.id}`);
  }

  async applyDelete(update: DeleteStoryUpdate): Promise<void> {
    if (update.entity !== this.entityName) return;

    if (!update.id) {
      logger.error(`Missing ID for delete operation on ${this.entityName}`);
      return;
    }

    // Mark the story as deleted locally (tombstone pattern)
    await this.db
      .update(schema.stories)
      .set({
        isDeleted: true,
        deletedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(schema.stories.id, update.id));
    logger.debug(`Applied delete for Story ${update.id}`);
  }

  async getById(id: string): Promise<Story | undefined> {
    const story = await this.db.query.stories.findFirst({
      where: eq(schema.stories.id, id),
    });
    // `stat_notation` is a text column in the local SQLite (the dialect has no ENUM), so the
    // inferred type is `string`; the union comes from the shared entity.
    return story as Story | undefined;
  }
}

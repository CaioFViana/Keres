import type { CreateStoryUpdate } from '@keres/shared';
import { CreateStoryArcDataSchema, PartialStoryArcSchema } from '@keres/shared';
import { and, eq, ne } from 'drizzle-orm';
import { db, type CompatibleDb } from '@/db';
import { storyArcs } from '@/db/schema';
import {
  BaseSyncEntityHandler,
  type SyncEntityRow,
  type SyncWriteContext,
} from './BaseSyncEntityHandler';

export class StoryArcSyncHandler extends BaseSyncEntityHandler<
  typeof CreateStoryArcDataSchema,
  typeof PartialStoryArcSchema
> {
  entityName = 'StoryArc';
  /**
   * A story has one default arc. Two devices that each made the story's first arc offline both
   * made it the default; the second is the first's twin (`findLiveTwin`) - any other arc is its own.
   */
  readonly naturalKey = ['isDefault'] as const;

  constructor() {
    super('id', 'version', CreateStoryArcDataSchema, PartialStoryArcSchema, {
      storyIdColumnName: 'storyId',
      isDeletedColumnName: 'isDeleted',
      deletedAtColumnName: 'deletedAt',
    });
  }

  async create(update: CreateStoryUpdate, ctx: SyncWriteContext): Promise<void> {
    await this.insertCreatedRow(update, ctx, {
      values: async (data) => {
        const database = ctx.database ?? db;
        const siblings = await database.query.storyArcs.findMany({
          where: (table, { and, eq }) =>
            and(eq(table.storyId, ctx.storyId), eq(table.isDeleted, false)),
        });
        return {
          storyId: ctx.storyId,
          title: data.title,
          description: data.description ?? null,
          sortOrder: data.sortOrder ?? siblings.length,
          color: data.color ?? null,
          icon: data.icon ?? null,
          themeOverride: data.themeOverride ?? null,
          medium: data.medium,
          pageFormat: data.pageFormat ?? null,
          vocabulary: data.vocabulary ?? null,
          author: data.author ?? null,
          coverGalleryId: data.coverGalleryId ?? null,
          isDefault: siblings.length === 0 ? true : data.isDefault,
        };
      },
    });
  }

  override async findLiveTwin(
    storyId: string,
    row: SyncEntityRow,
    database: CompatibleDb = db,
  ): Promise<SyncEntityRow | undefined> {
    const fields = row as Record<string, unknown>;
    if (fields.isDefault !== true) return undefined;
    return (await database.query.storyArcs.findFirst({
      where: and(
        eq(storyArcs.storyId, storyId),
        eq(storyArcs.isDefault, true),
        eq(storyArcs.isDeleted, false),
        ne(storyArcs.id, String(fields.id ?? '')),
      ),
    })) as SyncEntityRow | undefined;
  }
}

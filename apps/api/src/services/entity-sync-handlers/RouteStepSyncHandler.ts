import type { SyncStoredEntityFor, SyncWriteContext } from './BaseSyncEntityHandler';
import type { CreateStoryUpdate, UpdateStoryUpdate } from '@keres/shared';
import { CreateRouteStepDataSchema, PartialRouteStepSchema } from '@keres/shared';
import { and, eq } from 'drizzle-orm';
import { db, type CompatibleDb } from '@/db';
import { choices, routes, scenes } from '@/db/schema';
import { BaseSyncEntityHandler, SyncConflictError } from './BaseSyncEntityHandler';

export class RouteStepSyncHandler extends BaseSyncEntityHandler<
  typeof CreateRouteStepDataSchema,
  typeof PartialRouteStepSchema
> {
  entityName = 'RouteStep';
  /**
   * A route is one path: two devices replacing it offline both write position 1, 2, ... The
   * second is refused as a `duplicate` of the first, so the path stays whole and the device is
   * asked only where its step differs - never a union of both paths with every position twice.
   */
  readonly naturalKey = ['routeId', 'position'] as const;
  constructor() {
    super('id', 'version', CreateRouteStepDataSchema, PartialRouteStepSchema, {
      storyIdColumnName: 'storyId',
      isDeletedColumnName: 'isDeleted',
      deletedAtColumnName: 'deletedAt',
    });
  }
  private async validate(
    storyId: string,
    routeId: string,
    sceneId: string,
    choiceId: string | null,
    database: CompatibleDb = db,
  ) {
    const [route, scene, choice] = await Promise.all([
      database.query.routes.findFirst({
        where: and(
          eq(routes.id, routeId),
          eq(routes.storyId, storyId),
          eq(routes.isDeleted, false),
        ),
      }),
      database.query.scenes.findFirst({
        where: and(
          eq(scenes.id, sceneId),
          eq(scenes.storyId, storyId),
          eq(scenes.isDeleted, false),
        ),
      }),
      choiceId
        ? database.query.choices.findFirst({
            where: and(
              eq(choices.id, choiceId),
              eq(choices.storyId, storyId),
              eq(choices.isDeleted, false),
            ),
          })
        : Promise.resolve(undefined),
    ]);
    if (!route || !scene || (choiceId && !choice))
      throw new SyncConflictError(
        'referenced_entity_deleted',
        'Route, scene or selected choice is no longer active.',
      );
    if (choice && choice.sceneId !== sceneId)
      throw new SyncConflictError('validation', 'A RouteStep choice must leave the step scene.');
  }
  async create(update: CreateStoryUpdate, ctx: SyncWriteContext): Promise<void> {
    await this.insertCreatedRow(update, ctx, {
      validate: async (data, { storyId, database = db }) => {
        await this.validate(storyId, data.routeId, data.sceneId, data.selectedChoiceId, database);
      },
      values: (data) => ({ storyId: ctx.storyId, ...data }),
    });
  }
  async update(
    update: UpdateStoryUpdate,
    current: SyncStoredEntityFor<typeof this.createSchema>,
    ctx: SyncWriteContext,
  ): Promise<void> {
    await this.updateWithReferenceCheck(
      update,
      current,
      ctx,
      async (changes, { storyId, database = db }) => {
        await this.validate(
          storyId,
          changes.routeId ?? current.routeId,
          changes.sceneId ?? current.sceneId,
          changes.selectedChoiceId ?? current.selectedChoiceId,
          database,
        );
      },
    );
  }
}

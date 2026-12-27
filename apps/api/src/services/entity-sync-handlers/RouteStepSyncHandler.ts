import type { SyncStoredEntityFor, SyncWriteContext } from './BaseSyncEntityHandler';
import type {
  CreateRouteStepDataType,
  CreateStoryUpdate,
  DeleteStoryUpdate,
  UpdateStoryUpdate,
} from '@keres/shared';
import { CreateRouteStepDataSchema, PartialRouteStepSchema } from '@keres/shared';
import { and, eq } from 'drizzle-orm';
import { db, type CompatibleDb } from '@/db';
import { choices, routeSteps, routes, scenes } from '@/db/schema';
import { BaseSyncEntityHandler, duplicateOf, SyncConflictError } from './BaseSyncEntityHandler';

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
  async create(update: CreateStoryUpdate, { storyId, database = db }: SyncWriteContext) {
    const data: CreateRouteStepDataType = this.createSchema.parse(update.data);
    await this.validate(storyId, data.routeId, data.sceneId, data.selectedChoiceId, database);
    const existing = await this.findById(update.id!, database);
    if (existing)
      throw duplicateOf(existing, `Conflict: RouteStep with ID ${update.id} already exists.`);
    await database.insert(routeSteps).values({
      id: update.id!,
      storyId,
      ...data,
      version: 1,
      createdAt: new Date(),
      updatedAt: new Date(),
      isDeleted: false,
      deletedAt: null,
    });
  }
  async update(
    update: UpdateStoryUpdate,
    current: SyncStoredEntityFor<typeof this.createSchema>,
    ctx: SyncWriteContext,
  ) {
    const { storyId, database = db } = ctx;
    const changes = this.updateSchema.parse(update.changes);
    await this.validate(
      storyId,
      changes.routeId ?? current.routeId,
      changes.sceneId ?? current.sceneId,
      changes.selectedChoiceId ?? current.selectedChoiceId,
      database,
    );
    await super.update(update, current, ctx);
  }
  async delete(
    update: DeleteStoryUpdate,
    current: SyncStoredEntityFor<typeof this.createSchema>,
    ctx: SyncWriteContext,
  ) {
    await super.delete(update, current, ctx);
  }
}

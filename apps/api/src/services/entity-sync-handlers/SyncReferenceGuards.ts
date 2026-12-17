import { and, eq } from 'drizzle-orm';
import type { CompatibleDb } from '@/db';
import { getApiEntityTable } from '@/services/entity-sync-handlers/ApiEntityTableRegistry';
import { SyncConflictError } from './SyncConflictError';

/**
 * Reference guards for the polymorphic and plain-column links entity handlers cannot express as
 * foreign keys. Every lookup goes through the entity-table registry (`ApiEntityTableRegistry`),
 * never a hardcoded table import, so the dialect-parameterized mapping stays the single source.
 */

/**
 * Refuses unless a live row of `entityType` with id `entityId` exists in `storyId` (the Story
 * itself matches on its own id). `refusalMessage` is the caller-facing text when it does not.
 */
export async function assertEntityAliveInStory(
  entityType: string,
  entityId: string,
  storyId: string,
  database: CompatibleDb,
  refusalMessage: string,
): Promise<void> {
  const table = getApiEntityTable(entityType);
  const storyColumn = entityType === 'Story' ? table?.id : table?.storyId;
  const found =
    table && storyColumn
      ? await database
          .select({ id: table.id })
          .from(table)
          .where(
            and(
              eq(table.id, entityId),
              eq(storyColumn, storyId),
              ...(table.isDeleted ? [eq(table.isDeleted, false)] : []),
            ),
          )
          .limit(1)
      : [];
  if (found.length === 0) {
    throw new SyncConflictError('referenced_entity_deleted', refusalMessage);
  }
}

/**
 * Refuses a reference to an entity outside this story (or deleted). For the polymorphic links
 * (`entityType` + `entityId`) the handlers cannot express as a foreign key: without it, a writer
 * of one story could attach rows to - and learn about - entities of stories they cannot read.
 */
export async function assertEntityInStory(
  entityType: string,
  entityId: string,
  storyId: string,
  database: CompatibleDb,
): Promise<void> {
  await assertEntityAliveInStory(
    entityType,
    entityId,
    storyId,
    database,
    `${entityType} ${entityId} not found, is deleted, or does not belong to story ${storyId}.`,
  );
}

/**
 * Refuses an item reference that is deleted or belongs to another story. ChoiceCheck and Effect
 * both link to items by a plain column, so the check lives here instead of in each handler.
 */
export async function assertItemInStory(
  storyId: string,
  itemId: string,
  database: CompatibleDb,
): Promise<void> {
  await assertEntityAliveInStory(
    'Item',
    itemId,
    storyId,
    database,
    `Validation Error: Item with ID ${itemId} not found, is deleted, or does not belong to story ${storyId}.`,
  );
}

/**
 * Refuses a link to a scene that is deleted or belongs to another story. `linkName` names the
 * linking entity in the message. The link's own target is not checked: a link outlives its scene.
 */
export async function assertSceneAlive(
  storyId: string,
  sceneId: string,
  database: CompatibleDb,
  linkName: string,
): Promise<void> {
  await assertEntityAliveInStory(
    'Scene',
    sceneId,
    storyId,
    database,
    `The scene this ${linkName} belongs to is no longer active.`,
  );
}

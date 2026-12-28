import {
  CURRENT_STORY_FORMAT_VERSION,
  FullStoryExportSchema,
  getStoryExportCollections,
  pruneDanglingStoryExportRows,
  resolveVisibleEntityIds,
  type FullStoryExportType,
  type StoryCapabilities,
} from '@keres/shared';
import { and, eq } from 'drizzle-orm';
import type { AppDrizzleClient } from '@/src/db';
import { stories } from '@/src/db/schema';
import { columnsOf, getEntityTable } from '@/src/db/entityTableRegistry';

/**
 * SQLite read adapter for portable story packages. Shared entity handlers declare every collection
 * in the package; this adapter reads their local tables, removes dangling references to soft-deleted
 * rows, and validates the result before it leaves the device.
 */
/**
 * Drops rows the story's capability snapshot does not let this user read — a type hidden
 * outright, an allowlist exclusion, or a part/link whose endpoints are hidden. Rows sit in
 * the local database until a sync purges them, so without this an export (or a send to a
 * server) would carry content the member is no longer granted. No snapshot (owner, or no
 * protocol-7 pull yet) leaves every row in place.
 */
export function filterExportRowsByVisibility(
  capabilities: StoryCapabilities | null | undefined,
  userId: string,
  rowsByType: Readonly<Record<string, readonly { id: string }[]>>,
): Record<string, { id: string }[]> {
  if (!capabilities) return rowsByType as Record<string, { id: string }[]>;
  const visible = resolveVisibleEntityIds({
    capabilities: { read: capabilities.read ?? {} },
    userId,
    rowsByType,
  });
  const filtered: Record<string, { id: string }[]> = {};
  for (const [entityType, rows] of Object.entries(rowsByType)) {
    const visibleIds = visible.get(entityType);
    filtered[entityType] = visibleIds ? rows.filter((row) => visibleIds.has(row.id)) : [...rows];
  }
  return filtered;
}

export class SQLiteStoryPackageExporter {
  constructor(private readonly db: AppDrizzleClient) {}

  async exportStory(storyId: string): Promise<FullStoryExportType> {
    const story = await this.db.select().from(stories).where(eq(stories.id, storyId)).get();
    if (!story) {
      throw new Error(`Story with ID ${storyId} not found for export.`);
    }

    const collections = getStoryExportCollections();
    const loaded = await Promise.all(
      collections.map(async ({ entityType, collection }) => {
        const table = getEntityTable(entityType);
        if (!table || !('storyId' in table) || !('isDeleted' in table)) {
          throw new Error(`No portable SQLite table configured for ${entityType}.`);
        }
        const columns = columnsOf(table);
        const rows = await this.db
          .select()
          .from(table)
          .where(and(eq(columns.storyId, storyId), eq(columns.isDeleted, false)));
        return { entityType, collection, rows } as const;
      }),
    );

    const visibleRows = filterExportRowsByVisibility(
      (story as { capabilities?: StoryCapabilities | null }).capabilities,
      story.userId,
      Object.fromEntries(
        loaded.map(({ entityType, rows }) => [entityType, rows]),
      ) as unknown as Record<string, readonly { id: string }[]>,
    );
    const collectionRows = loaded.map(({ entityType, collection }) => [
      collection,
      visibleRows[entityType] ?? [],
    ]);

    const portable = {
      story,
      ...Object.fromEntries(collectionRows),
      serverLastOperationVersion: story.lastServerSyncedLog || 0,
      formatVersion: CURRENT_STORY_FORMAT_VERSION,
    } as unknown as FullStoryExportType;

    return FullStoryExportSchema.parse(pruneDanglingStoryExportRows(portable));
  }
}

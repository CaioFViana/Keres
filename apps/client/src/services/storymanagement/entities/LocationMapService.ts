import type { LocationMapContentType } from '@keres/shared';
import { validateLocationMapContent } from '@keres/shared';
import { and, asc, eq, sql } from 'drizzle-orm';
import type { AppDrizzleClient } from '@/src/db';
import type { LocationMapInsert, LocationMapSelect } from '@/src/db/schema';
import { locationMaps } from '@/src/db/schema';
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

export interface LocationMapService {
  getMapsForStory(storyId: string): Promise<LocationMapSelect[]>;
  getById(mapId: string): Promise<LocationMapSelect | undefined>;
  createMap(currentUserId: string, data: Create<LocationMapInsert>): Promise<LocationMapSelect>;
  updateMap(
    currentUserId: string,
    mapId: string,
    changes: Partial<{
      name: string;
      description: string | null;
      content: LocationMapContentType;
    }>,
  ): Promise<LocationMapSelect>;
  deleteMap(currentUserId: string, mapId: string): Promise<void>;
}

export const createLocationMapService = (db: AppDrizzleClient): LocationMapService => {
  const serverService = createServerService(db);

  const liveInStory = (storyId: string) =>
    and(eq(locationMaps.storyId, storyId), eq(locationMaps.isDeleted, false));

  const userIdFor = (currentUserId: string, storyId: string) =>
    getUserIdForOperation(db, serverService, storyId, currentUserId);

  /** Inside a unit. */
  const logOperation = (
    userIdToLog: string,
    storyId: string,
    type: 'create' | 'update' | 'delete',
    mapId: string,
    payload: Record<string, unknown>,
  ) => {
    recordLocalOperationSync(db, storyId, userIdToLog, type, 'LocationMap', mapId, payload);
  };

  return {
    async getMapsForStory(storyId) {
      return db
        .select()
        .from(locationMaps)
        .where(liveInStory(storyId))
        .orderBy(asc(locationMaps.name))
        .all();
    },

    async getById(mapId) {
      return db.query.locationMaps.findFirst({ where: eq(locationMaps.id, mapId) });
    },

    async createMap(currentUserId, data) {
      await assertStoryIsWritable(db, data.storyId, 'LocationMap');
      const content = validateLocationMapContent(data.content ?? { images: [], nodes: [] });
      const map = prepareNewEntityData<LocationMapInsert>({ ...data, content });
      const userIdToLog = await userIdFor(currentUserId, map.storyId);
      const result = await runLocalWrite(db, map.storyId, () => {
        const inserted = db.insert(locationMaps).values(map).returning().get();
        logOperation(userIdToLog, map.storyId, 'create', map.id, { ...inserted });
        return inserted;
      });
      entityEventEmitter.emit('location_map_changed', map.storyId, map.id);
      return result;
    },

    async updateMap(currentUserId, mapId, changes) {
      const original = await db.query.locationMaps.findFirst({ where: eq(locationMaps.id, mapId) });
      if (!original) throw new Error(`Location map with ID ${mapId} not found for update.`);
      await assertStoryIsWritable(db, original.storyId, 'LocationMap');

      const nextContent =
        changes.content !== undefined ? validateLocationMapContent(changes.content) : undefined;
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
        db.update(locationMaps)
          .set({ ...normalised, updatedAt: new Date(), version: sql`${locationMaps.version} + 1` })
          .where(eq(locationMaps.id, mapId))
          .run();

        const row = db.select().from(locationMaps).where(eq(locationMaps.id, mapId)).get();
        if (!row) throw new Error(`Failed to retrieve updated LocationMap ${mapId}.`);

        const operationChanges = getChangedFields(original, row);
        // The map content is a single validated JSON document. It must travel whole: the generic
        // object diff would otherwise omit an unchanged required collection (`images` or `nodes`).
        if (operationChanges.content !== undefined) {
          operationChanges.content = row.content;
        }

        logOperation(userIdToLog, row.storyId, 'update', mapId, operationChanges);
        return row;
      });
      entityEventEmitter.emit('location_map_changed', updated.storyId, mapId);
      return updated;
    },

    async deleteMap(currentUserId, mapId) {
      const original = await db.query.locationMaps.findFirst({ where: eq(locationMaps.id, mapId) });
      if (!original) {
        logger.warn(`Attempted to delete non-existent location map ${mapId}.`);
        return;
      }
      await assertStoryIsWritable(db, original.storyId, 'LocationMap');

      const userIdToLog = await userIdFor(currentUserId, original.storyId);
      const updated = await runLocalWrite(db, original.storyId, () => {
        const deleted = db
          .update(locationMaps)
          .set({
            isDeleted: true,
            deletedAt: new Date(),
            updatedAt: new Date(),
            version: sql`${locationMaps.version} + 1`,
          })
          .where(eq(locationMaps.id, mapId))
          .returning({
            id: locationMaps.id,
            storyId: locationMaps.storyId,
            isDeleted: locationMaps.isDeleted,
            version: locationMaps.version,
          })
          .get();

        if (!deleted) throw new Error(`Failed to delete location map ${mapId}.`);

        logOperation(userIdToLog, deleted.storyId, 'delete', mapId, {
          id: deleted.id,
          isDeleted: deleted.isDeleted,
          version: deleted.version,
        });
        return deleted;
      });
      entityEventEmitter.emit('location_map_changed', updated.storyId, mapId);
    },
  };
};

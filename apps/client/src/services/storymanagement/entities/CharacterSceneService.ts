import type { CharacterScene as CharacterSceneInterface } from '@keres/shared/entities/narrative/CharacterScene';
import { and, eq, sql } from 'drizzle-orm';
import type { AppDrizzleClient } from '@/src/db';
import * as schema from '@/src/db/schema';
import { createULID, getChangedFields } from '@/src/utils/entity/entityUtils';
import {
  assertStoryIsWritable,
  getUserIdForOperation,
  recordLocalOperationSync,
  runLocalWrite,
} from '@/src/services/sync/syncUtils';
import { createServerService } from '@/src/services/servers/ServerService';
import { logger } from '@/src/utils/logging/logger';

export type NewCharacterScene = Omit<
  CharacterSceneInterface,
  'id' | 'createdAt' | 'updatedAt' | 'version' | 'isDeleted' | 'deletedAt'
>;
export type SaveCharacterScene = NewCharacterScene & { id?: string };

export interface CharacterSceneServiceInterface {
  getRelationsForScene(storyId: string, sceneId: string): Promise<CharacterSceneInterface[]>;
  getRelationsForCharacter(
    storyId: string,
    characterId: string,
  ): Promise<CharacterSceneInterface[]>;
  getRelationsByStoryId(storyId: string): Promise<CharacterSceneInterface[]>; // New method
  saveCharacterScene(
    userId: string,
    relation: SaveCharacterScene,
  ): Promise<CharacterSceneInterface>;
  deleteCharacterScene(userId: string, relationId: string): Promise<boolean>;
}

const getExistingCharacterSceneForPair = async (
  drizzleDb: AppDrizzleClient,
  storyId: string,
  characterId: string,
  sceneId: string,
  excludeRelationId?: string,
): Promise<CharacterSceneInterface | undefined> => {
  const conditions = [
    eq(schema.characterScenes.storyId, storyId),
    eq(schema.characterScenes.characterId, characterId),
    eq(schema.characterScenes.sceneId, sceneId),
    eq(schema.characterScenes.isDeleted, false),
  ];

  if (excludeRelationId) {
    conditions.push(sql`${schema.characterScenes.id} != ${excludeRelationId}`);
  }

  return drizzleDb.query.characterScenes.findFirst({
    where: and(...conditions),
  });
};

export function createCharacterSceneService(
  drizzleDb: AppDrizzleClient,
): CharacterSceneServiceInterface {
  const serverService = createServerService(drizzleDb);

  return {
    async getRelationsForScene(
      storyId: string,
      sceneId: string,
    ): Promise<CharacterSceneInterface[]> {
      try {
        const relations = await drizzleDb.query.characterScenes.findMany({
          where: and(
            eq(schema.characterScenes.storyId, storyId),
            eq(schema.characterScenes.sceneId, sceneId),
            eq(schema.characterScenes.isDeleted, false),
          ),
        });
        return relations;
      } catch (error) {
        logger.error('Error fetching character-scene relations for scene:', error);
        throw error;
      }
    },

    async getRelationsForCharacter(
      storyId: string,
      characterId: string,
    ): Promise<CharacterSceneInterface[]> {
      try {
        const relations = await drizzleDb.query.characterScenes.findMany({
          where: and(
            eq(schema.characterScenes.storyId, storyId),
            eq(schema.characterScenes.characterId, characterId),
            eq(schema.characterScenes.isDeleted, false),
          ),
        });
        return relations;
      } catch (error) {
        logger.error('Error fetching character-scene relations for character:', error);
        throw error;
      }
    },

    async getRelationsByStoryId(storyId: string): Promise<CharacterSceneInterface[]> {
      try {
        const relations = await drizzleDb.query.characterScenes.findMany({
          where: and(
            eq(schema.characterScenes.storyId, storyId),
            eq(schema.characterScenes.isDeleted, false),
          ),
        });
        return relations;
      } catch (error) {
        logger.error('Error fetching all character-scene relations for story:', error);
        throw error;
      }
    },

    async saveCharacterScene(
      userId: string,
      relation: SaveCharacterScene,
    ): Promise<CharacterSceneInterface> {
      await assertStoryIsWritable(drizzleDb, relation.storyId, 'CharacterScene');
      try {
        let resultRelation: CharacterSceneInterface;

        if (relation.id && relation.id !== '') {
          const existingRelation = await drizzleDb.query.characterScenes.findFirst({
            where: eq(schema.characterScenes.id, relation.id),
          });

          if (existingRelation && !existingRelation.isDeleted) {
            const duplicateExisting = await getExistingCharacterSceneForPair(
              drizzleDb,
              relation.storyId,
              relation.characterId,
              relation.sceneId,
              relation.id,
            );
            if (duplicateExisting) {
              throw new Error(
                `A character-scene relation for character ${relation.characterId} and scene ${relation.sceneId} already exists with ID ${duplicateExisting.id}.`,
              );
            }

            const potentialNewState = { ...existingRelation, ...relation };
            const changes = getChangedFields(existingRelation, potentialNewState);
            delete changes.version;
            delete changes.updatedAt;

            if (Object.keys(changes).length === 0) {
              logger.debug(
                `CharacterScene ${relation.id}: No significant changes detected. Skipping update and operation log.`,
              );
              return existingRelation;
            }

            const userIdToLog = await getUserIdForOperation(
              drizzleDb,
              serverService,
              existingRelation.storyId,
              userId,
            );
            resultRelation = await runLocalWrite(drizzleDb, existingRelation.storyId, () => {
              const updatedRelation = drizzleDb
                .update(schema.characterScenes)
                .set({
                  characterId: relation.characterId,
                  sceneId: relation.sceneId,
                  updatedAt: new Date(),
                  version: sql`${schema.characterScenes.version} + 1`,
                })
                .where(eq(schema.characterScenes.id, existingRelation.id))
                .returning()
                .get();

              if (!updatedRelation) {
                throw new Error(
                  'Failed to retrieve updated character-scene relation after update operation.',
                );
              }
              recordLocalOperationSync(
                drizzleDb,
                updatedRelation.storyId,
                userIdToLog,
                'update',
                'CharacterScene',
                updatedRelation.id,
                getChangedFields(existingRelation, updatedRelation),
              );
              return updatedRelation;
            });
            return resultRelation;
          }
        }

        const duplicateExisting = await getExistingCharacterSceneForPair(
          drizzleDb,
          relation.storyId,
          relation.characterId,
          relation.sceneId,
        );
        if (duplicateExisting) {
          throw new Error(
            `A character-scene relation for character ${relation.characterId} and scene ${relation.sceneId} already exists with ID ${duplicateExisting.id}.`,
          );
        }

        const newId = createULID();
        const now = new Date();
        const characterSceneToInsert: CharacterSceneInterface = {
          ...(relation as NewCharacterScene),
          id: newId,
          createdAt: now,
          updatedAt: now,
          version: 1,
          isDeleted: false,
          deletedAt: null,
        };

        const userIdToLog = await getUserIdForOperation(
          drizzleDb,
          serverService,
          relation.storyId,
          userId,
        );
        resultRelation = await runLocalWrite(drizzleDb, relation.storyId, () => {
          const insertedRelation = drizzleDb
            .insert(schema.characterScenes)
            .values(characterSceneToInsert)
            .returning()
            .get();
          if (!insertedRelation) {
            throw new Error(
              'Failed to retrieve inserted character-scene relation after insert operation.',
            );
          }
          recordLocalOperationSync(
            drizzleDb,
            insertedRelation.storyId,
            userIdToLog,
            'create',
            'CharacterScene',
            insertedRelation.id,
            insertedRelation,
          );
          return insertedRelation;
        });

        return resultRelation;
      } catch (error) {
        logger.error('Error saving character-scene relation:', error);
        throw error;
      }
    },

    async deleteCharacterScene(userId: string, relationId: string): Promise<boolean> {
      try {
        const existingRelation = await drizzleDb.query.characterScenes.findFirst({
          where: eq(schema.characterScenes.id, relationId),
        });

        if (!existingRelation) {
          logger.warn(`CharacterScene with ID ${relationId} not found for deletion.`);
          return false;
        }
        await assertStoryIsWritable(drizzleDb, existingRelation.storyId, 'CharacterScene');

        const userIdToLog = await getUserIdForOperation(
          drizzleDb,
          serverService,
          existingRelation.storyId,
          userId,
        );
        const now = new Date();
        await runLocalWrite(drizzleDb, existingRelation.storyId, () => {
          const updatedRelation = drizzleDb
            .update(schema.characterScenes)
            .set({
              isDeleted: true,
              deletedAt: now,
              updatedAt: now,
              version: existingRelation.version + 1,
            })
            .where(eq(schema.characterScenes.id, relationId))
            .returning()
            .get();

          if (!updatedRelation) {
            throw new Error(
              `Failed to delete character-scene relation ${relationId} or relation not found.`,
            );
          }
          recordLocalOperationSync(
            drizzleDb,
            updatedRelation.storyId,
            userIdToLog,
            'delete',
            'CharacterScene',
            relationId,
            { id: relationId, isDeleted: true, version: updatedRelation.version },
          );
        });

        return true;
      } catch (error) {
        logger.error('Error deleting character-scene relation:', error);
        throw error;
      }
    },
  };
}

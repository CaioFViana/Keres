import type {
  NoteRelationEntities,
  NoteRelation as NoteRelationInterface,
} from '@keres/shared/entities/narrative/Note';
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

export type NewNoteRelation = Omit<
  NoteRelationInterface,
  'id' | 'createdAt' | 'updatedAt' | 'version' | 'isDeleted' | 'deletedAt'
>;
export type SaveNoteRelation = NewNoteRelation & { id?: string };

export interface NoteRelationServiceInterface {
  getRelationsForEntity(
    storyId: string,
    entityId: string,
    entityType: NoteRelationEntities,
  ): Promise<NoteRelationInterface[]>;
  getRelationsForNote(storyId: string, noteId: string): Promise<NoteRelationInterface[]>;
  saveNoteRelation(userId: string, relation: SaveNoteRelation): Promise<NoteRelationInterface>;
  deleteNoteRelation(userId: string, relationId: string): Promise<boolean>;
}

const getExistingNoteRelationForPair = async (
  drizzleDb: AppDrizzleClient,
  storyId: string,
  noteId: string,
  relationId: string,
  relationType: NoteRelationEntities,
  excludeRelationId?: string,
): Promise<NoteRelationInterface | undefined> => {
  const conditions = [
    eq(schema.noteRelations.storyId, storyId),
    eq(schema.noteRelations.noteId, noteId),
    eq(schema.noteRelations.relationId, relationId),
    eq(schema.noteRelations.relationType, relationType),
    eq(schema.noteRelations.isDeleted, false),
  ];

  if (excludeRelationId) {
    conditions.push(sql`${schema.noteRelations.id} != ${excludeRelationId}`);
  }

  return drizzleDb.query.noteRelations.findFirst({
    where: and(...conditions),
  });
};

export function createNoteRelationService(
  drizzleDb: AppDrizzleClient,
): NoteRelationServiceInterface {
  const serverService = createServerService(drizzleDb);

  return {
    async getRelationsForEntity(
      storyId: string,
      entityId: string,
      entityType: NoteRelationEntities,
    ): Promise<NoteRelationInterface[]> {
      try {
        const relations = await drizzleDb.query.noteRelations.findMany({
          where: and(
            eq(schema.noteRelations.storyId, storyId),
            eq(schema.noteRelations.relationId, entityId),
            eq(schema.noteRelations.relationType, entityType),
            eq(schema.noteRelations.isDeleted, false),
          ),
        });
        return relations;
      } catch (error) {
        logger.error('Error fetching note relations for entity:', error);
        throw error;
      }
    },

    async getRelationsForNote(storyId: string, noteId: string): Promise<NoteRelationInterface[]> {
      try {
        const relations = await drizzleDb.query.noteRelations.findMany({
          where: and(
            eq(schema.noteRelations.storyId, storyId),
            eq(schema.noteRelations.noteId, noteId),
            eq(schema.noteRelations.isDeleted, false),
          ),
        });
        return relations;
      } catch (error) {
        logger.error('Error fetching note relations for note:', error);
        throw error;
      }
    },

    async saveNoteRelation(
      userId: string,
      relation: SaveNoteRelation,
    ): Promise<NoteRelationInterface> {
      await assertStoryIsWritable(drizzleDb, relation.storyId, 'NoteRelation');
      try {
        let resultRelation: NoteRelationInterface;

        if (relation.id && relation.id !== '') {
          const existingRelation = await drizzleDb.query.noteRelations.findFirst({
            where: eq(schema.noteRelations.id, relation.id),
          });

          if (existingRelation && !existingRelation.isDeleted) {
            const duplicateExisting = await getExistingNoteRelationForPair(
              drizzleDb,
              relation.storyId,
              relation.noteId,
              relation.relationId,
              relation.relationType as NoteRelationEntities,
              relation.id,
            );
            if (duplicateExisting) {
              throw new Error(
                `A note relation for note ${relation.noteId} and entity ${relation.relationId} (${relation.relationType}) already exists with ID ${duplicateExisting.id}.`,
              );
            }

            const potentialNewState = { ...existingRelation, ...relation };
            const changes = getChangedFields(existingRelation, potentialNewState);
            delete changes.version;
            delete changes.updatedAt;

            if (Object.keys(changes).length === 0) {
              logger.debug(
                `NoteRelation ${relation.id}: No significant changes detected. Skipping update and operation log.`,
              );
              return existingRelation;
            }

            const relationRowId = relation.id;
            const userIdToLog = await getUserIdForOperation(
              drizzleDb,
              serverService,
              existingRelation.storyId,
              userId,
            );
            resultRelation = await runLocalWrite(drizzleDb, existingRelation.storyId, () => {
              const updatedRelation = drizzleDb
                .update(schema.noteRelations)
                .set({
                  noteId: relation.noteId,
                  relationId: relation.relationId,
                  relationType: relation.relationType,
                  updatedAt: new Date(),
                  version: sql`${schema.noteRelations.version} + 1`,
                })
                .where(eq(schema.noteRelations.id, relationRowId))
                .returning()
                .get();

              if (!updatedRelation) {
                throw new Error('Failed to retrieve updated note relation after update operation.');
              }

              recordLocalOperationSync(
                drizzleDb,
                updatedRelation.storyId,
                userIdToLog,
                'update',
                'NoteRelation',
                updatedRelation.id,
                getChangedFields(existingRelation, updatedRelation),
              );
              return updatedRelation;
            });
            return resultRelation;
          }
        }

        const duplicateExisting = await getExistingNoteRelationForPair(
          drizzleDb,
          relation.storyId,
          relation.noteId,
          relation.relationId,
          relation.relationType as NoteRelationEntities,
        );
        if (duplicateExisting) {
          throw new Error(
            `A note relation for note ${relation.noteId} and entity ${relation.relationId} (${relation.relationType}) already exists with ID ${duplicateExisting.id}.`,
          );
        }

        const newId = createULID();
        const now = new Date();
        const noteRelationToInsert: NoteRelationInterface = {
          ...(relation as NewNoteRelation),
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
          noteRelationToInsert.storyId,
          userId,
        );
        resultRelation = await runLocalWrite(drizzleDb, noteRelationToInsert.storyId, () => {
          const insertedRelation = drizzleDb
            .insert(schema.noteRelations)
            .values(noteRelationToInsert)
            .returning()
            .get();
          if (!insertedRelation) {
            throw new Error('Failed to retrieve inserted note relation after insert operation.');
          }

          recordLocalOperationSync(
            drizzleDb,
            insertedRelation.storyId,
            userIdToLog,
            'create',
            'NoteRelation',
            insertedRelation.id,
            insertedRelation,
          );
          return insertedRelation;
        });

        return resultRelation;
      } catch (error) {
        logger.error('Error saving note relation:', error);
        throw error;
      }
    },

    async deleteNoteRelation(userId: string, relationId: string): Promise<boolean> {
      try {
        const existingRelation = await drizzleDb.query.noteRelations.findFirst({
          where: eq(schema.noteRelations.id, relationId),
        });

        if (!existingRelation) {
          logger.warn(`NoteRelation with ID ${relationId} not found for deletion.`);
          return false;
        }
        await assertStoryIsWritable(drizzleDb, existingRelation.storyId, 'NoteRelation');

        const userIdToLog = await getUserIdForOperation(
          drizzleDb,
          serverService,
          existingRelation.storyId,
          userId,
        );
        const now = new Date();
        await runLocalWrite(drizzleDb, existingRelation.storyId, () => {
          const updatedRelation = drizzleDb
            .update(schema.noteRelations)
            .set({
              isDeleted: true,
              deletedAt: now,
              updatedAt: now,
              version: existingRelation.version + 1,
            })
            .where(eq(schema.noteRelations.id, relationId))
            .returning()
            .get();

          if (!updatedRelation) {
            throw new Error(`Failed to delete note relation ${relationId} or relation not found.`);
          }

          recordLocalOperationSync(
            drizzleDb,
            updatedRelation.storyId,
            userIdToLog,
            'delete',
            'NoteRelation',
            relationId,
            { id: relationId, isDeleted: true, version: updatedRelation.version },
          );
        });

        return true;
      } catch (error) {
        logger.error('Error deleting note relation:', error);
        throw error;
      }
    },
  };
}

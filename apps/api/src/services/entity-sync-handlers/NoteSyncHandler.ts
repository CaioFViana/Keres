import type { CreateNoteDataType, CreateStoryUpdate } from '@keres/shared';
import { CreateNoteDataSchema, PartialNoteSchema } from '@keres/shared';
import { db } from '@/db';
import { notes } from '@/db/schema';
import { BaseSyncEntityHandler, type SyncWriteContext, duplicateOf } from './BaseSyncEntityHandler';

export class NoteSyncHandler extends BaseSyncEntityHandler<
  typeof CreateNoteDataSchema,
  typeof PartialNoteSchema
> {
  entityName = 'Note';

  constructor() {
    super('id', 'version', CreateNoteDataSchema, PartialNoteSchema, {
      storyIdColumnName: 'storyId',
      isDeletedColumnName: 'isDeleted',
      deletedAtColumnName: 'deletedAt',
    });
  }

  private async validateRelatedEntities(): Promise<void> {
    // Currently no related entities to validate for Note
  }

  async create(update: CreateStoryUpdate, ctx: SyncWriteContext): Promise<void> {
    const { storyId, database = db } = ctx;
    // Validate incoming data against the create schema
    const validatedData: CreateNoteDataType = this.createSchema.parse(update.data);

    const currentNote = await this.findById(update.id!, database);
    if (currentNote) {
      throw duplicateOf(currentNote, `Conflict: Note with ID ${update.id} already exists.`);
    }

    await this.validateRelatedEntities();

    await database.insert(notes).values({
      id: update.id!,
      storyId: storyId,
      ...validatedData,
      version: 1,
      createdAt: new Date(),
      updatedAt: new Date(),
      isDeleted: false,
      deletedAt: null,
    });
  }

  // `update` and `delete` come from the base class on purpose. There used to be an override here that
  // only repeated what the base does, but without `checkVersionConflict`, without the
  // `deleted_on_server` check and without honouring the client's `operationTime` - the result was that
  // a concurrent edit on this entity produced no conflict at all and, when the `where version = ...`
  // clause did not match, the user's edit vanished with no error and no warning.
}

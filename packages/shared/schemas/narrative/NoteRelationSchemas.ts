import type { NoteRelationEntities } from '../../entities/narrative/Note';
import { z } from 'zod';
import { ROW_ENVELOPE_OMIT } from '../rowEnvelope';

export const NoteRelationSchema = z.object({
  id: z.string(),
  storyId: z.string(),
  noteId: z.string(),
  relationId: z.string(),
  relationType: z.enum([
    'Character',
    'WorldRule',
    'Location',
    'Scene',
    'Chapter',
    'Choice',
  ] as const) satisfies z.ZodType<NoteRelationEntities>,
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
  version: z.number(),
  isDeleted: z.boolean(),
  deletedAt: z.coerce.date().nullable(),
});

export const CreateNoteRelationDataSchema = NoteRelationSchema.omit(ROW_ENVELOPE_OMIT);

export const PartialNoteRelationSchema = CreateNoteRelationDataSchema.partial();

export type NoteRelationType = z.infer<typeof NoteRelationSchema>;
export type CreateNoteRelationDataType = z.infer<typeof CreateNoteRelationDataSchema>;
export type PartialNoteRelationType = z.infer<typeof PartialNoteRelationSchema>;

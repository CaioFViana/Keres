import type { NoteRelationEntities } from '../../entities/narrative/Note';
import { z } from 'zod';
import { ROW_ENVELOPE_OMIT } from '../rowEnvelope';
import { UlidSchema } from '../sync/SyncSchemas';

export const NoteRelationSchema = z.object({
  id: UlidSchema,
  storyId: UlidSchema,
  noteId: UlidSchema,
  relationId: UlidSchema,
  relationType: z.enum([
    'Character',
    'WorldRule',
    'Location',
    'Scene',
    'Chapter',
    'Choice',
  ] as const) satisfies z.ZodType<NoteRelationEntities>,
  createdAt: z.coerce.date().default(() => new Date()),
  updatedAt: z.coerce.date().default(() => new Date()),
  version: z.number().int().min(1).default(1),
  isDeleted: z.boolean().default(false),
  deletedAt: z.coerce.date().nullable().optional(),
});

export const CreateNoteRelationDataSchema = NoteRelationSchema.omit(ROW_ENVELOPE_OMIT);

export const PartialNoteRelationSchema = CreateNoteRelationDataSchema.partial();

export type NoteRelationType = z.infer<typeof NoteRelationSchema>;
export type CreateNoteRelationDataType = z.infer<typeof CreateNoteRelationDataSchema>;
export type PartialNoteRelationType = z.infer<typeof PartialNoteRelationSchema>;

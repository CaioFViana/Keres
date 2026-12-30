import { z } from 'zod';
import { ROW_ENVELOPE_OMIT } from '../rowEnvelope';
import { UlidSchema } from '../sync/SyncSchemas';

export const NoteSchema = z.object({
  id: UlidSchema,
  storyId: UlidSchema,
  title: z.string(),
  body: z.string().nullable(),
  isFavorite: z.boolean(),
  extraNotes: z.string().nullable(),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
  version: z.number(),
  isDeleted: z.boolean(),
  deletedAt: z.coerce.date().nullable(),
});

export const CreateNoteDataSchema = NoteSchema.omit(ROW_ENVELOPE_OMIT).extend({
  title: z.string().min(1, 'Note title cannot be empty'),
  isFavorite: z.boolean().default(false),
});

export const PartialNoteSchema = CreateNoteDataSchema.partial();

export type CreateNoteDataType = z.infer<typeof CreateNoteDataSchema>;
export type NoteType = z.infer<typeof NoteSchema>;
export type PartialNoteType = z.infer<typeof PartialNoteSchema>;

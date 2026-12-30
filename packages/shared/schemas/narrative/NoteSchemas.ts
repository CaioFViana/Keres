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
  createdAt: z.coerce.date().default(() => new Date()),
  updatedAt: z.coerce.date().default(() => new Date()),
  version: z.number().int().min(1).default(1),
  isDeleted: z.boolean().default(false),
  deletedAt: z.coerce.date().nullable().optional(),
});

export const CreateNoteDataSchema = NoteSchema.omit(ROW_ENVELOPE_OMIT).extend({
  title: z.string().min(1, 'Note title cannot be empty'),
  isFavorite: z.boolean().default(false),
});

export const PartialNoteSchema = CreateNoteDataSchema.partial();

export type CreateNoteDataType = z.infer<typeof CreateNoteDataSchema>;
export type NoteType = z.infer<typeof NoteSchema>;
export type PartialNoteType = z.infer<typeof PartialNoteSchema>;

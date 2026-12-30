import { z } from 'zod';
import { ROW_ENVELOPE_OMIT } from '../rowEnvelope';
import { UlidSchema } from '../sync/SyncSchemas';

export const TagSchema = z.object({
  id: UlidSchema,
  storyId: UlidSchema,
  name: z.string().min(1, 'Tag name cannot be empty'),
  color: z.string().nullable(),
  isFavorite: z.boolean(),
  extraNotes: z.string().nullable(),
  createdAt: z.coerce.date().default(() => new Date()),
  updatedAt: z.coerce.date().default(() => new Date()),
  version: z.number().int().min(1).default(1),
  isDeleted: z.boolean().default(false),
  deletedAt: z.coerce.date().nullable().optional(),
});

export const CreateTagDataSchema = TagSchema.omit(ROW_ENVELOPE_OMIT).extend({
  name: z.string().min(1, 'Tag name cannot be empty'),
  color: z.string().nullable().default(null),
  isFavorite: z.boolean().default(false),
  extraNotes: z.string().nullable().default(null),
});

export const PartialTagSchema = CreateTagDataSchema.partial();

export type CreateTagDataType = z.infer<typeof CreateTagDataSchema>;
export type TagType = z.infer<typeof TagSchema>;
export type PartialTagType = z.infer<typeof PartialTagSchema>;

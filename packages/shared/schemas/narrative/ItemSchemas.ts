import { z } from 'zod';
import { ROW_ENVELOPE_OMIT } from '../rowEnvelope';
import { UlidSchema } from '../sync/SyncSchemas';

export const ItemSchema = z.object({
  id: UlidSchema,
  storyId: UlidSchema,
  characterOwnerId: UlidSchema.nullable(),
  name: z.string().min(1, 'Item name cannot be empty'),
  category: z.string().nullable(),
  description: z.string().nullable(),
  initialState: z.string().nullable(),
  isFavorite: z.boolean(),
  extraNotes: z.string().nullable(),
  createdAt: z.coerce.date().default(() => new Date()),
  updatedAt: z.coerce.date().default(() => new Date()),
  version: z.number().int().min(1).default(1),
  isDeleted: z.boolean().default(false),
  deletedAt: z.coerce.date().nullable().optional(),
});

export const CreateItemDataSchema = ItemSchema.omit(ROW_ENVELOPE_OMIT).extend({
  name: z.string().min(1, 'Item name cannot be empty'),
  characterOwnerId: UlidSchema.nullable().default(null),
  category: z.string().nullable().default(null),
  description: z.string().nullable().default(null),
  initialState: z.string().nullable().default(null),
  isFavorite: z.boolean().default(false),
  extraNotes: z.string().nullable().default(null),
});

export const PartialItemSchema = CreateItemDataSchema.partial();

export type CreateItemDataType = z.infer<typeof CreateItemDataSchema>;
export type ItemType = z.infer<typeof ItemSchema>;
export type PartialItemType = z.infer<typeof PartialItemSchema>;

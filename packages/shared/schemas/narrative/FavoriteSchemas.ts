import { z } from 'zod';
import { UlidSchema } from '../sync/SyncSchemas';
import { ROW_ENVELOPE_OMIT } from '../rowEnvelope';

export const FavoriteEntityTypeSchema = z.enum([
  'Story',
  'Character',
  'Chapter',
  'Location',
  'Scene',
  'Note',
  'WorldRule',
  'Item',
  'Gallery',
  'Tag',
]);

export const FavoriteSchema = z.object({
  id: UlidSchema,
  storyId: UlidSchema,
  entityId: UlidSchema,
  entityType: FavoriteEntityTypeSchema,
  userId: UlidSchema,
  createdAt: z.coerce.date().default(() => new Date()),
  updatedAt: z.coerce.date().default(() => new Date()),
  version: z.number().int().min(1).default(1),
  isDeleted: z.boolean().default(false),
  deletedAt: z.coerce.date().nullable().optional(),
});

export const CreateFavoriteDataSchema = FavoriteSchema.omit(ROW_ENVELOPE_OMIT);

export const PartialFavoriteSchema = CreateFavoriteDataSchema.omit({ userId: true }).partial();

export type FavoriteType = z.infer<typeof FavoriteSchema>;
export type CreateFavoriteDataType = z.infer<typeof CreateFavoriteDataSchema>;

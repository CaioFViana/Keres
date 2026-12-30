import { z } from 'zod';
import { ROW_ENVELOPE_OMIT } from '../rowEnvelope';
import { UlidSchema } from '../sync/SyncSchemas';

export const ItemJourneySchema = z.object({
  id: UlidSchema,
  storyId: UlidSchema,
  itemId: UlidSchema,
  sceneId: UlidSchema,
  newCharacterOwnerId: UlidSchema.nullable(),
  newState: z.string(),
  extraNotes: z.string().nullable(),
  createdAt: z.coerce.date().default(() => new Date()),
  updatedAt: z.coerce.date().default(() => new Date()),
  version: z.number().int().min(1).default(1),
  isDeleted: z.boolean().default(false),
  deletedAt: z.coerce.date().nullable().optional(),
});

export const CreateItemJourneyDataSchema = ItemJourneySchema.omit(ROW_ENVELOPE_OMIT).extend({
  itemId: UlidSchema.min(1, 'Item ID cannot be empty'),
  sceneId: UlidSchema.min(1, 'Scene ID cannot be empty'),
  newCharacterOwnerId: UlidSchema.nullable().default(null),
  newState: z.string().min(1, 'New state cannot be empty'),
  extraNotes: z.string().nullable().default(null),
});

export const PartialItemJourneySchema = CreateItemJourneyDataSchema.partial();

export type CreateItemJourneyDataType = z.infer<typeof CreateItemJourneyDataSchema>;
export type ItemJourneyType = z.infer<typeof ItemJourneySchema>;
export type PartialItemJourneyType = z.infer<typeof PartialItemJourneySchema>;

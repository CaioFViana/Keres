import { z } from 'zod';
import { ROW_ENVELOPE_OMIT } from '../rowEnvelope';
import { UlidSchema } from '../sync/SyncSchemas';

export const ModeSchema = z.object({
  id: UlidSchema,
  storyId: UlidSchema,
  characterId: UlidSchema.min(1, 'Character ID cannot be empty'),
  name: z.string().min(1, 'Mode name cannot be empty'),
  modeChanges: z.string().nullable(),
  order: z.number().int(),
  createdAt: z.coerce.date().default(() => new Date()),
  updatedAt: z.coerce.date().default(() => new Date()),
  version: z.number().int().min(1).default(1),
  isDeleted: z.boolean().default(false),
  deletedAt: z.coerce.date().nullable().optional(),
});

export const CreateModeDataSchema = ModeSchema.omit(ROW_ENVELOPE_OMIT).extend({
  modeChanges: z.string().nullable().default(null),
  order: z.number().int().default(0),
});

export const PartialModeSchema = CreateModeDataSchema.partial();

export type CreateModeDataType = z.infer<typeof CreateModeDataSchema>;
export type ModeType = z.infer<typeof ModeSchema>;
export type PartialModeType = z.infer<typeof PartialModeSchema>;

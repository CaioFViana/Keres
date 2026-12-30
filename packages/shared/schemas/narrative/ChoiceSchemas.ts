import { z } from 'zod';
import { ROW_ENVELOPE_OMIT } from '../rowEnvelope';
import { UlidSchema } from '../sync/SyncSchemas';

export const ChoiceSchema = z.object({
  id: UlidSchema,
  storyId: UlidSchema,
  sceneId: UlidSchema,
  nextSceneId: UlidSchema,
  text: z.string(),
  notes: z.string().nullable().default(null),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
  version: z.number(),
  isDeleted: z.boolean(),
  deletedAt: z.coerce.date().nullable(),
});

export const CreateChoiceDataSchema = ChoiceSchema.omit(ROW_ENVELOPE_OMIT).extend({
  sceneId: UlidSchema.min(1, 'Scene ID cannot be empty'),
  nextSceneId: UlidSchema.min(1, 'Next Scene ID cannot be empty'),
  text: z.string().min(1, 'Choice text cannot be empty'),
  notes: z.string().nullable().default(null),
});

export const PartialChoiceSchema = CreateChoiceDataSchema.partial();

export type CreateChoiceDataType = z.infer<typeof CreateChoiceDataSchema>;
export type ChoiceType = z.infer<typeof ChoiceSchema>;
export type PartialChoiceType = z.infer<typeof PartialChoiceSchema>;

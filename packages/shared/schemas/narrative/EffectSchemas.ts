import { z } from 'zod';
import { ROW_ENVELOPE_OMIT } from '../rowEnvelope';
import { UlidSchema } from '../sync/SyncSchemas';

export const EffectSchema = z.object({
  id: UlidSchema,
  storyId: UlidSchema,
  entityType: z.enum(['Scene', 'Choice']),
  entityId: UlidSchema,
  effectType: z.enum(['itemGrant', 'itemTake', 'triggerSet', 'triggerUnset']),
  itemId: UlidSchema.nullable(),
  triggerName: z.string().nullable(),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
  version: z.number(),
  isDeleted: z.boolean(),
  deletedAt: z.coerce.date().nullable(),
});

export const CreateEffectDataSchema = EffectSchema.omit(ROW_ENVELOPE_OMIT).extend({
  entityType: z.enum(['Scene', 'Choice']),
  entityId: UlidSchema.min(1, 'Entity ID cannot be empty'),
  effectType: z.enum(['itemGrant', 'itemTake', 'triggerSet', 'triggerUnset']),
  itemId: UlidSchema.nullable().default(null),
  triggerName: z.string().nullable().default(null),
});

export const PartialEffectSchema = CreateEffectDataSchema.partial();

export type CreateEffectDataType = z.infer<typeof CreateEffectDataSchema>;
export type EffectType = z.infer<typeof EffectSchema>;
export type PartialEffectType = z.infer<typeof PartialEffectSchema>;

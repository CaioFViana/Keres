import { z } from 'zod';
import { ROW_ENVELOPE_OMIT } from '../rowEnvelope';
import { UlidSchema } from '../sync/SyncSchemas';

export const ChoiceCheckSchema = z.object({
  id: UlidSchema,
  storyId: UlidSchema,
  groupId: UlidSchema,
  mode: z.enum(['block', 'enable']),
  type: z.enum(['sceneCount', 'inventory', 'trigger']),
  order: z.number(),
  sceneId: UlidSchema.nullable(),
  minVisits: z.number().nullable(),
  itemId: UlidSchema.nullable(),
  itemPresence: z.enum(['has', 'lacks']).nullable(),
  triggerName: z.string().nullable(),
  triggerState: z.enum(['set', 'unset']).nullable(),
  createdAt: z.coerce.date().default(() => new Date()),
  updatedAt: z.coerce.date().default(() => new Date()),
  version: z.number().int().min(1).default(1),
  isDeleted: z.boolean().default(false),
  deletedAt: z.coerce.date().nullable().optional(),
});

export const CreateChoiceCheckDataSchema = ChoiceCheckSchema.omit(ROW_ENVELOPE_OMIT).extend({
  groupId: UlidSchema.min(1, 'Group ID cannot be empty'),
  mode: z.enum(['block', 'enable']).default('block'),
  type: z.enum(['sceneCount', 'inventory', 'trigger']),
  order: z.number().default(0),
  sceneId: UlidSchema.nullable().default(null),
  minVisits: z.number().nullable().default(null),
  itemId: UlidSchema.nullable().default(null),
  itemPresence: z.enum(['has', 'lacks']).nullable().default(null),
  triggerName: z.string().nullable().default(null),
  triggerState: z.enum(['set', 'unset']).nullable().default(null),
});

export const PartialChoiceCheckSchema = CreateChoiceCheckDataSchema.partial();

export type CreateChoiceCheckDataType = z.infer<typeof CreateChoiceCheckDataSchema>;
export type ChoiceCheckType = z.infer<typeof ChoiceCheckSchema>;
export type PartialChoiceCheckType = z.infer<typeof PartialChoiceCheckSchema>;

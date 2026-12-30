import { z } from 'zod';
import { RANK_FIELD_MAX, RankFieldSchema } from './RankSchemas';
import { ROW_ENVELOPE_OMIT } from '../rowEnvelope';
import { UlidSchema } from '../sync/SyncSchemas';

// --- Stat ---------------------------------------------------------------------------------

export const StatSchema = z.object({
  id: UlidSchema,
  storyId: UlidSchema,
  name: z.string().min(1, 'Stat name cannot be empty'),
  isPrimary: z.boolean(),
  order: z.number().int(),
  /** The stat's place in the story's list (see `SceneSchema.rank`); `order` is derived from it. */
  rank: z.string().max(RANK_FIELD_MAX).default(''),
  createdAt: z.coerce.date().default(() => new Date()),
  updatedAt: z.coerce.date().default(() => new Date()),
  version: z.number().int().min(1).default(1),
  isDeleted: z.boolean().default(false),
  deletedAt: z.coerce.date().nullable().optional(),
});

export const CreateStatDataSchema = StatSchema.omit(ROW_ENVELOPE_OMIT).extend({
  isPrimary: z.boolean().default(true),
  order: z.number().int().default(0),
  // Optional with no default, like `CreateSceneDataSchema.rank`.
  rank: RankFieldSchema.optional(),
});

export const PartialStatSchema = CreateStatDataSchema.partial();

export type CreateStatDataType = z.infer<typeof CreateStatDataSchema>;
export type StatType = z.infer<typeof StatSchema>;
export type PartialStatType = z.infer<typeof PartialStatSchema>;

// --- StatStrength -------------------------------------------------------------------------

export const StatStrengthSchema = z.object({
  id: UlidSchema,
  storyId: UlidSchema,
  statId: UlidSchema.nullable(),
  label: z.string().min(1, 'Tier label cannot be empty'),
  // The rung's floor. A negative value makes no sense on a ladder that always opens at zero.
  minValue: z.number().min(0, 'Tier value cannot be negative'),
  createdAt: z.coerce.date().default(() => new Date()),
  updatedAt: z.coerce.date().default(() => new Date()),
  version: z.number().int().min(1).default(1),
  isDeleted: z.boolean().default(false),
  deletedAt: z.coerce.date().nullable().optional(),
});

export const CreateStatStrengthDataSchema = StatStrengthSchema.omit(ROW_ENVELOPE_OMIT).extend({
  statId: UlidSchema.nullable().default(null),
});

export const PartialStatStrengthSchema = CreateStatStrengthDataSchema.partial().extend({
  statId: UlidSchema.nullable().optional(),
});

export type CreateStatStrengthDataType = z.infer<typeof CreateStatStrengthDataSchema>;
export type StatStrengthType = z.infer<typeof StatStrengthSchema>;
export type PartialStatStrengthType = z.infer<typeof PartialStatStrengthSchema>;

// --- StatRelation -------------------------------------------------------------------------

export const StatRelationSchema = z.object({
  id: UlidSchema,
  storyId: UlidSchema,
  characterId: UlidSchema.min(1, 'Character ID cannot be empty'),
  modeId: UlidSchema.nullable(),
  statId: UlidSchema.min(1, 'Stat ID cannot be empty'),
  value: z.number(),
  createdAt: z.coerce.date().default(() => new Date()),
  updatedAt: z.coerce.date().default(() => new Date()),
  version: z.number().int().min(1).default(1),
  isDeleted: z.boolean().default(false),
  deletedAt: z.coerce.date().nullable().optional(),
});

export const CreateStatRelationDataSchema = StatRelationSchema.omit(ROW_ENVELOPE_OMIT).extend({
  modeId: UlidSchema.nullable().default(null),
});

export const PartialStatRelationSchema = CreateStatRelationDataSchema.partial().extend({
  modeId: UlidSchema.nullable().optional(),
});

export type CreateStatRelationDataType = z.infer<typeof CreateStatRelationDataSchema>;
export type StatRelationType = z.infer<typeof StatRelationSchema>;
export type PartialStatRelationType = z.infer<typeof PartialStatRelationSchema>;

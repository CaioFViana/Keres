import { z } from 'zod';
import { WORLD_PIECE_SECTIONS } from '../../entities/narrative/WorldRule';
import { ROW_ENVELOPE_OMIT } from '../rowEnvelope';
import { UlidSchema } from '../sync/SyncSchemas';

export const WorldRuleSchema = z.object({
  id: UlidSchema,
  storyId: UlidSchema,
  title: z.string(),
  description: z.string().nullable(),
  // Defaults retain import compatibility for packages exported before World Pieces existed.
  section: z.enum(WORLD_PIECE_SECTIONS).default('rule'),
  type: z.string().nullable().default(null),
  category: z.string().nullable().default(null),
  behavior: z.string().nullable().default(null),
  usability: z.string().nullable().default(null),
  danger: z.string().nullable().default(null),
  isFavorite: z.boolean(),
  extraNotes: z.string().nullable(),
  createdAt: z.coerce.date().default(() => new Date()),
  updatedAt: z.coerce.date().default(() => new Date()),
  version: z.number().int().min(1).default(1),
  isDeleted: z.boolean().default(false),
  deletedAt: z.coerce.date().nullable().optional(),
});

export const CreateWorldRuleDataSchema = WorldRuleSchema.omit(ROW_ENVELOPE_OMIT).extend({
  title: z.string().min(1, 'World Rule title cannot be empty'),
  section: z.enum(WORLD_PIECE_SECTIONS).default('rule'),
  type: z.string().nullable().default(null),
  category: z.string().nullable().default(null),
  behavior: z.string().nullable().default(null),
  usability: z.string().nullable().default(null),
  danger: z.string().nullable().default(null),
  isFavorite: z.boolean().default(false),
});

export const PartialWorldRuleSchema = CreateWorldRuleDataSchema.partial();

export type CreateWorldRuleDataType = z.infer<typeof CreateWorldRuleDataSchema>;
export type WorldRuleType = z.infer<typeof WorldRuleSchema>;
export type PartialWorldRuleType = z.infer<typeof PartialWorldRuleSchema>;

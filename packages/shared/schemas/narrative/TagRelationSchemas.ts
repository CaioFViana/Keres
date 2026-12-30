import { z } from 'zod';
import { ROW_ENVELOPE_OMIT } from '../rowEnvelope';
import { UlidSchema } from '../sync/SyncSchemas';

export const TagRelationSchema = z.object({
  id: UlidSchema,
  storyId: UlidSchema,
  tagId: UlidSchema.min(1, 'Tag ID cannot be empty'),
  relationId: UlidSchema.min(1, 'Relation ID cannot be empty'),
  relationType: z.string().min(1, 'Relation type cannot be empty'), // e.g., 'Character', 'Location', 'Scene'
  createdAt: z.coerce.date().default(() => new Date()),
  updatedAt: z.coerce.date().default(() => new Date()),
  version: z.number().int().min(1).default(1),
  isDeleted: z.boolean().default(false),
  deletedAt: z.coerce.date().nullable().optional(),
});

export const CreateTagRelationDataSchema = TagRelationSchema.omit(ROW_ENVELOPE_OMIT).extend({
  tagId: UlidSchema.min(1, 'Tag ID cannot be empty'),
  relationId: UlidSchema.min(1, 'Relation ID cannot be empty'),
  relationType: z.string().min(1, 'Relation type cannot be empty'),
});

export const PartialTagRelationSchema = CreateTagRelationDataSchema.partial();

export type CreateTagRelationDataType = z.infer<typeof CreateTagRelationDataSchema>;
export type TagRelationType = z.infer<typeof TagRelationSchema>;
export type PartialTagRelationType = z.infer<typeof PartialTagRelationSchema>;

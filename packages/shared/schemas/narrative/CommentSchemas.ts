import { z } from 'zod';
import { COMMENT_ENTITY_TYPES } from '../../metadata/CommentEntityType';
import { ROW_ENVELOPE_OMIT } from '../rowEnvelope';
import { UlidSchema } from '../sync/SyncSchemas';

export const CommentEntityTypeSchema = z.enum(COMMENT_ENTITY_TYPES);
export const CommentCriticalitySchema = z.number().int().min(1).max(5);

export const CommentSchema = z.object({
  id: UlidSchema,
  storyId: UlidSchema,
  entityType: CommentEntityTypeSchema,
  entityId: UlidSchema,
  fieldId: UlidSchema.nullable(),
  fieldKey: z.string().nullable(),
  contentSnapshot: z.string().nullable(),
  excerptText: z.string().nullable(),
  authorUserId: UlidSchema,
  commentText: z.string().min(1, 'Comment text cannot be empty'),
  criticality: CommentCriticalitySchema,
  createdAt: z.coerce.date().default(() => new Date()),
  updatedAt: z.coerce.date().default(() => new Date()),
  version: z.number().int().min(1).default(1),
  isDeleted: z.boolean().default(false),
  deletedAt: z.coerce.date().nullable().optional(),
});

export const CreateCommentDataSchema = CommentSchema.omit(ROW_ENVELOPE_OMIT).refine(
  (data) => (data.fieldId === null) !== (data.fieldKey === null),
  {
    message: 'Exactly one of fieldId or fieldKey must be set.',
    path: ['fieldKey'],
  },
);

export const PartialCommentSchema = CommentSchema.omit({
  id: true,
  storyId: true,
  authorUserId: true,
  entityType: true,
  entityId: true,
  fieldId: true,
  fieldKey: true,
  contentSnapshot: true,
  createdAt: true,
  updatedAt: true,
  version: true,
  isDeleted: true,
  deletedAt: true,
}).partial();

export type CreateCommentDataType = z.infer<typeof CreateCommentDataSchema>;
export type CommentSchemaType = z.infer<typeof CommentSchema>;
export type PartialCommentType = z.infer<typeof PartialCommentSchema>;

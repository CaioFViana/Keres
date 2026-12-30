import { z } from 'zod';
import { ROW_ENVELOPE_OMIT } from '../rowEnvelope';
import { UlidSchema } from '../sync/SyncSchemas';

export const SuggestionSchema = z.object({
  id: UlidSchema,
  storyId: UlidSchema,
  type: z.string().min(1, 'Suggestion type cannot be empty'),
  value: z.string().min(1, 'Suggestion value cannot be empty'),
  createdAt: z.coerce.date().default(() => new Date()),
  updatedAt: z.coerce.date().default(() => new Date()),
  version: z.number().int().min(1).default(1),
  isDeleted: z.boolean().default(false),
  deletedAt: z.coerce.date().nullable().optional(),
});

export const CreateSuggestionDataSchema = SuggestionSchema.omit(ROW_ENVELOPE_OMIT).extend({
  type: z.string().min(1, 'Suggestion type cannot be empty'),
  value: z.string().min(1, 'Suggestion value cannot be empty'),
});

export const PartialSuggestionSchema = CreateSuggestionDataSchema.partial();

export type CreateSuggestionDataType = z.infer<typeof CreateSuggestionDataSchema>;
export type SuggestionType = z.infer<typeof SuggestionSchema>;
export type PartialSuggestionType = z.infer<typeof PartialSuggestionSchema>;

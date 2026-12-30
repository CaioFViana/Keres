import { z } from 'zod';
import { ROW_ENVELOPE_OMIT } from '../rowEnvelope';
import { UlidSchema } from '../sync/SyncSchemas';

export const SuggestionSchema = z.object({
  id: UlidSchema,
  storyId: UlidSchema,
  type: z.string().min(1, 'Suggestion type cannot be empty'),
  value: z.string().min(1, 'Suggestion value cannot be empty'),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
  version: z.number(),
  isDeleted: z.boolean(),
  deletedAt: z.coerce.date().nullable(),
});

export const CreateSuggestionDataSchema = SuggestionSchema.omit(ROW_ENVELOPE_OMIT).extend({
  type: z.string().min(1, 'Suggestion type cannot be empty'),
  value: z.string().min(1, 'Suggestion value cannot be empty'),
});

export const PartialSuggestionSchema = CreateSuggestionDataSchema.partial();

export type CreateSuggestionDataType = z.infer<typeof CreateSuggestionDataSchema>;
export type SuggestionType = z.infer<typeof SuggestionSchema>;
export type PartialSuggestionType = z.infer<typeof PartialSuggestionSchema>;
